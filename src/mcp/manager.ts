/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : mcp/manager.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ch16 MCP 连接管理器——串行连接所有 server + 失败隔离 + 缓存 client
 *              ch17：ConnectResult 状态化（三态）+ reconnect/disable/enable
 * ======================================================
 */

import type { MCPServerConfig } from '../config/types.js';
import { MCPClient } from './client.js';
import type { MCPTool } from './client.js';
import { sanitizeName } from './tool-wrapper.js';
import type { McpServerEntry, McpServerStatus, McpToolView } from './types.js';

/**
 * 一次 connectAll 的汇总结果
 *
 * ch17：servers 改为 McpServerEntry[]（全量含三态 connected/failed/disabled），
 * 取代 ch16 的 servers:string[] + errors。
 */
export interface ConnectResult {
  /** 所有 server 的连接结果（成功/失败/disabled 都进此列表，按配置顺序） */
  servers: McpServerEntry[];
  /** 所有成功 server 提供的工具，附来源 server 名（供 registry 注册） */
  tools: { serverName: string; tool: MCPTool }[];
  /** server 提供的使用说明（仅非空字符串入列） */
  instructions: { serverName: string; text: string }[];
}

/** reconnect/disable/enable 的返回——状态 + 工具（成功时非空） */
export interface ReconnectResult {
  /** 重连后的状态 */
  status: McpServerStatus;
  /** 重连成功时取到的工具（失败时为空数组） */
  tools: MCPTool[];
}

/**
 * MCP 连接管理器
 *
 * 持有所有成功连接的 MCPClient 实例，提供：
 * - connectAll：串行尝试连接所有 server 并收集 ConnectResult（任一失败只跳过自身）；
 * - getClient：按名取具体 client（供 MCPToolWrapper 持有）；
 * - reconnect：重连单个 server（ch17）；
 * - disable / enable：运行时禁用与启用（ch17）；
 * - disconnectAll：关闭所有连接。
 *
 * N5 失败隔离契约：任一 server 的连接/重连失败只影响它自己，不中断后续、
 * 不波及其它已连接 server。串行（非 Promise.all）让错误隔离单点清晰。
 */
export class MCPManager {
  /** 已连接的 server 名 → MCPClient 实例 */
  private readonly _clients: Map<string, MCPClient> = new Map();

  /**
   * 串行连接所有 server，任一失败只跳过自身（N5 失败隔离）
   *
   * 对每个 server 依次：
   * - disabled（config.disabled === true）→ 构造 disabled 态 entry，不连接；
   * - 否则 connect → listTools → getInstructions，成功构造 connected 态 entry；
   * - 任一步骤抛错进 failed 态 entry，不中断后续。
   *
   * @param configs - server 配置列表
   * @returns 汇总结果（servers 全量含三态 / tools 仅成功 server 的 / instructions）
   */
  public async connectAll(configs: MCPServerConfig[]): Promise<ConnectResult> {
    const result: ConnectResult = {
      servers: [],
      tools: [],
      instructions: [],
    };

    for (const cfg of configs) {
      // disabled：跳过连接，构造 disabled 态 entry
      if (cfg.disabled === true) {
        result.servers.push(this._buildEntry(cfg, { type: 'disabled' }, []));
        continue;
      }

      try {
        const client = new MCPClient(cfg);
        await client.connect();
        this._clients.set(cfg.name, client);

        const tools = await client.listTools();
        const toolViews = this._toToolViews(cfg.name, tools);
        result.servers.push(this._buildEntry(cfg, { type: 'connected' }, toolViews));

        for (const tool of tools) {
          result.tools.push({ serverName: cfg.name, tool });
        }

        const instr = client.getInstructions();
        if (instr !== '') {
          result.instructions.push({ serverName: cfg.name, text: instr });
        }
      } catch (err) {
        // N5：单点失败只标 failed，不中断后续 server
        result.servers.push(
          this._buildEntry(cfg, { type: 'failed', error: (err as Error).message }, []),
        );
      }
    }

    return result;
  }

  /**
   * 按名取已连接的 MCPClient
   * @param name - server 名
   * @returns client 实例，未连接时返回 undefined
   */
  public getClient(name: string): MCPClient | undefined {
    return this._clients.get(name);
  }

  /**
   * 重连指定 server：先断开旧连接（若有），再重新 connect + listTools
   *
   * 失败隔离：只影响目标 server，不触碰其它 client。失败不抛，包成 failed 态返回。
   *
   * @param name - server 名
   * @param config - server 配置（连接用）
   * @returns 重连结果（status + tools）
   */
  public async reconnect(name: string, config: MCPServerConfig): Promise<ReconnectResult> {
    // 先清理旧连接（若存在）
    const oldClient = this._clients.get(name);
    if (oldClient !== undefined) {
      await oldClient.disconnect();
      this._clients.delete(name);
    }

    try {
      const client = new MCPClient(config);
      await client.connect();
      this._clients.set(name, client);
      const tools = await client.listTools();
      return { status: { type: 'connected' }, tools };
    } catch (err) {
      return { status: { type: 'failed', error: (err as Error).message }, tools: [] };
    }
  }

  /**
   * 运行时禁用：断开指定 server 的连接并从缓存移除
   *
   * 仅做运行时断开；持久化（写 disabled 标记）由调用方负责。
   * @param name - server 名
   */
  public async disable(name: string): Promise<void> {
    const client = this._clients.get(name);
    if (client !== undefined) {
      await client.disconnect();
      this._clients.delete(name);
    }
  }

  /**
   * 运行时启用：重新连接指定 server（内部复用 reconnect）
   *
   * 持久化（删 disabled 标记）由调用方负责。
   * @param name - server 名
   * @param config - server 配置
   * @returns 重连结果（status + tools）
   */
  public async enable(name: string, config: MCPServerConfig): Promise<ReconnectResult> {
    return this.reconnect(name, config);
  }

  /**
   * 关闭所有连接并清空缓存
   */
  public async disconnectAll(): Promise<void> {
    for (const client of this._clients.values()) {
      await client.disconnect();
    }
    this._clients.clear();
  }

  /**
   * 由 config + status + toolViews 构造一个面板 server 视图
   * @param cfg - server 配置（取 transport/command/args/url/scope/configFilePath）
   * @param status - 连接状态
   * @param toolViews - 工具视图列表（仅 connected 时非空）
   * @returns McpServerEntry
   */
  private _buildEntry(
    cfg: MCPServerConfig,
    status: McpServerStatus,
    toolViews: McpToolView[],
  ): McpServerEntry {
    // 传输类型按 command/url 判别（与 MCPClient._buildTransport 一致）
    const transport: 'stdio' | 'http' = cfg.command !== undefined ? 'stdio' : 'http';
    return {
      name: cfg.name,
      scope: cfg.scope ?? 'project',
      configFilePath: cfg.configFilePath ?? '',
      transport,
      command: transport === 'stdio' ? cfg.command : undefined,
      args: transport === 'stdio' ? cfg.args : undefined,
      url: transport === 'http' ? cfg.url : undefined,
      status,
      tools: toolViews,
    };
  }

  /**
   * 把 MCPTool[] 转为面板消费的 McpToolView[]
   *
   * fullName 用 sanitizeName 净化（与 MCPToolWrapper.name 一致）；
   * displayName 取原始工具名（对用户最友好）。
   * @param serverName - server 名
   * @param tools - 远端工具列表
   * @returns 工具视图列表
   */
  private _toToolViews(serverName: string, tools: MCPTool[]): McpToolView[] {
    return tools.map((tool) => ({
      fullName: sanitizeName(serverName, tool.name),
      displayName: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
  }
}
