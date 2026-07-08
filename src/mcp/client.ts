/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : mcp/client.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ch16 MCP 单 server 会话门面——连接 + 三步会话（握手/列工具/调用）
 * ======================================================
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import type { MCPServerConfig } from '../config/types.js';

/** 匹配 ${VAR} 与 $VAR 两种环境变量引用语法 */
const ENV_VAR_PATTERN = /\$\{(\w+)\}|\$(\w+)/g;

/** 客户端在 initialize 握手中向 server 报告的身份信息 */
const CLIENT_INFO = { name: 'smcode', version: '0.0.0' };

/**
 * 从一个远端 server 发现到的单个工具的描述
 */
export interface MCPTool {
  /** 远端原始工具名（未净化的，调用时用它） */
  name: string;
  /** 远端描述（透传，空则原样保留为空） */
  description: string;
  /** 远端参数 schema（透传，不裁剪） */
  inputSchema: Record<string, unknown>;
}

/** SDK 提供的三种传输方式联合类型（本章用 stdio + Streamable HTTP） */
type AnyTransport = StdioClientTransport | StreamableHTTPClientTransport;

/**
 * 把字符串中的 ${VAR} 与 $VAR 引用展开为宿主环境变量值
 *
 * 未定义的变量展开为空串（不告警、不阻断，由 server 自行决定无凭据时如何处理）。
 * 仅用于 env / headers 的值；command / args / server 名不做展开。
 *
 * @param value - 可能含环境变量引用的字符串
 * @returns 展开后的字符串
 */
export function expandEnv(value: string): string {
  return value.replace(ENV_VAR_PATTERN, (_match, braced?: string, bare?: string) => {
    const varName = braced ?? bare;
    return varName !== undefined ? (process.env[varName] ?? '') : '';
  });
}

/**
 * 展开一个 record 中所有值的 ${VAR} / $VAR 引用
 *
 * @param record - 原始键值表（可能为 undefined）
 * @returns 展开后的新对象（undefined 返回空对象）
 */
function expandMap(record?: Record<string, string>): Record<string, string> {
  if (record === undefined) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    result[key] = expandEnv(value);
  }
  return result;
}

/**
 * 构建 stdio 子进程的环境变量表
 *
 * process.env 的值类型是 string | undefined（NodeJS.ProcessEnv），
 * 而 SDK StdioServerParameters.env 要求 Record<string, string>。
 * 这里先过滤掉 undefined 值，再与展开后的 config.env 合并（配置覆盖宿主同名）。
 *
 * @param configEnv - 配置中的 env（值可能含 ${VAR} 引用）
 * @returns 合并后的环境变量表
 */
function buildStdioEnv(configEnv?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  // 先放宿主环境变量（过滤掉 undefined）
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  // 再放配置 env（值展开后覆盖宿主同名）
  const expanded = expandMap(configEnv);
  for (const [key, value] of Object.entries(expanded)) {
    env[key] = value;
  }
  return env;
}

/**
 * MCP 单 server 会话门面
 *
 * 持有一个 SDK Client 与一个 Transport 实例，封装"连接握手 / 列工具 / 调用工具 /
 * 取使用说明"四步。构造时不连接，调 connect() 后才进入可用状态。
 *
 * 设计要点：
 * - 协议层（JSON-RPC 编解码、请求/响应配对、initialize 握手细节）完全由 SDK 承载，
 *   本章不自研协议栈；
 * - command/url 二选一判别传输方式，二者全无时 connect() 抛错；
 * - 调用结果按顺序拼接 content 数组（text 取文本，其它 JSON 序列化）。
 */
export class MCPClient {
  /** server 名（来自 config.name，作为命名空间 key） */
  public readonly name: string;
  private readonly _config: MCPServerConfig;
  private _client: Client | null = null;
  private _transport: AnyTransport | null = null;

  /**
   * @param config - server 配置条目
   */
  public constructor(config: MCPServerConfig) {
    this.name = config.name;
    this._config = config;
  }

  /**
   * 建立连接并完成 initialize 握手
   *
   * 按 config.command / config.url 二选一构造 transport：
   * - stdio：合并 process.env 与 config.env（配置覆盖宿主同名）后注入子进程；
   * - http：校验 url 格式，headers 注入每次请求。
   *
   * @throws {Error} 当 command 与 url 都缺失、或 url 非法、或 SDK 握手失败时
   */
  public async connect(): Promise<void> {
    this._transport = this._buildTransport();
    this._client = new Client(CLIENT_INFO, { capabilities: {} });
    await this._client.connect(this._transport);
  }

  /**
   * 取 server 在握手阶段提供的使用说明文本
   *
   * 必须在 connect() 之后调用（initialize 已完成）。无说明时返回空串。
   * @returns 使用说明文本，无则空串
   */
  public getInstructions(): string {
    return this._client?.getInstructions() ?? '';
  }

  /**
   * 列出该 server 提供的所有工具
   * @returns MCP 工具描述数组
   * @throws {Error} 未连接时抛错
   */
  public async listTools(): Promise<MCPTool[]> {
    this._assertConnected('listTools');
    const result = await this._client!.listTools();
    return result.tools.map((t) => ({
      name: t.name,
      description: t.description ?? '',
      inputSchema: (t.inputSchema as Record<string, unknown> | undefined) ?? {},
    }));
  }

  /**
   * 调用指定工具，返回拼接后的字符串
   *
   * content 数组按顺序处理：text 块取 .text，其它块 JSON.stringify，块间 \n 分隔。
   * 无 content 时退化为整个结果的 JSON 序列化。
   *
   * @param name - 远端原始工具名（未净化的）
   * @param args - 工具参数
   * @returns 拼接后的字符串结果
   * @throws {Error} 未连接时抛错，或远端调用失败时抛远端错误
   */
  public async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    this._assertConnected('callTool');
    const result = await this._client!.callTool({ name, arguments: args });
    const content = (result as { content?: unknown }).content;
    if (!Array.isArray(content) || content.length === 0) {
      return JSON.stringify(result);
    }
    return content
      .map((c) => {
        const block = c as { type?: string; text?: string };
        if (block.type === 'text') {
          return block.text ?? '';
        }
        return JSON.stringify(c);
      })
      .join('\n');
  }

  /**
   * 关闭连接，吞掉所有异常
   *
   * 不主动在 App 退出时调用——子进程随 Node 主进程退出由 OS 终止。
   */
  public async disconnect(): Promise<void> {
    try {
      await this._client?.close();
    } catch {
      // 断开连接时的异常不影响其它流程，静默吞掉
    }
    this._client = null;
    this._transport = null;
  }

  /**
   * 按 config 构造传输层实例
   * @returns stdio 或 http 的 transport 实例
   * @throws {Error} 当 command 与 url 都缺失、或 url 非法时
   */
  private _buildTransport(): AnyTransport {
    // stdio：本地子进程
    if (this._config.command !== undefined) {
      // 配置 env 覆盖宿主同名变量（便于按 server 注入凭据）
      const env = buildStdioEnv(this._config.env);
      return new StdioClientTransport({
        command: this._config.command,
        args: this._config.args ?? [],
        env,
        // stderr 用 pipe 由 SDK 内部消费，不污染 TUI 的 stderr 通道
        stderr: 'pipe',
      });
    }

    // http：远程流式 HTTP
    if (this._config.url !== undefined) {
      const url = this._parseUrl(this._config.url);
      const headers = expandMap(this._config.headers);
      return new StreamableHTTPClientTransport(url, {
        requestInit: { headers },
      });
    }

    throw new Error(
      `MCP server '${this.name}': needs either 'command' (stdio) or 'url' (http)`,
    );
  }

  /**
   * 校验并解析 URL，非法时抛包装过的错误
   * @param urlRaw - 原始 url 字符串
   * @returns URL 对象
   * @throws {Error} url 非法时
   */
  private _parseUrl(urlRaw: string): URL {
    try {
      return new URL(urlRaw);
    } catch {
      throw new Error(
        `MCP server '${this.name}': invalid url '${urlRaw}'`,
      );
    }
  }

  /**
   * 断言已连接，否则抛错
   * @param method - 调用方法名（用于错误信息）
   * @throws {Error} 未连接时
   */
  private _assertConnected(method: string): void {
    if (this._client === null) {
      throw new Error(`MCPClient.${method}: client not connected`);
    }
  }
}
