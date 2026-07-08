/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : mcp/manager.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ch16 MCP 连接管理器——串行连接所有 server + 失败隔离 + 缓存 client
 * ======================================================
 */

import type { MCPServerConfig } from '../config/types.js';
import { MCPClient } from './client.js';
import type { MCPTool } from './client.js';

/**
 * 一次 connectAll 的汇总结果
 */
export interface ConnectResult {
  /** 所有成功 server 提供的工具，附来源 server 名 */
  tools: { serverName: string; tool: MCPTool }[];
  /** 成功连接的 server 名列表 */
  servers: string[];
  /** 失败的 server 与原因 */
  errors: { serverName: string; error: string }[];
  /** server 提供的使用说明（仅非空字符串入列） */
  instructions: { serverName: string; text: string }[];
}

/**
 * MCP 连接管理器
 *
 * 持有所有成功连接的 MCPClient 实例，提供：
 * - connectAll：串行尝试连接所有 server 并收集 ConnectResult（任一失败只跳过自身）；
 * - getClient：按名取具体 client（供 MCPToolWrapper 持有）；
 * - disconnectAll：关闭所有连接。
 *
 * 串行（非 Promise.all）的原因：错误隔离单点清晰，与 smink 的异步 then 链路简单；
 * MCP server 数量通常很少（< 5），串行总时延可接受。
 */
export class MCPManager {
  /** 已连接的 server 名 → MCPClient 实例 */
  private readonly _clients: Map<string, MCPClient> = new Map();

  /**
   * 串行连接所有 server，任一失败只跳过自身
   *
   * 对每个 server 依次：connect → listTools → getInstructions，
   * 全部成功才把 client 入缓存、工具入结果。任一步骤抛错进 errors。
   *
   * @param configs - server 配置列表
   * @returns 汇总结果（tools / servers / errors / instructions）
   */
  public async connectAll(configs: MCPServerConfig[]): Promise<ConnectResult> {
    const result: ConnectResult = {
      tools: [],
      servers: [],
      errors: [],
      instructions: [],
    };

    for (const cfg of configs) {
      const client = new MCPClient(cfg);
      try {
        await client.connect();
        this._clients.set(cfg.name, client);
        result.servers.push(cfg.name);

        const tools = await client.listTools();
        for (const tool of tools) {
          result.tools.push({ serverName: cfg.name, tool });
        }

        const instr = client.getInstructions();
        if (instr !== '') {
          result.instructions.push({ serverName: cfg.name, text: instr });
        }
      } catch (err) {
        result.errors.push({
          serverName: cfg.name,
          error: (err as Error).message,
        });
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
   * 关闭所有连接并清空缓存
   */
  public async disconnectAll(): Promise<void> {
    for (const client of this._clients.values()) {
      await client.disconnect();
    }
    this._clients.clear();
  }
}
