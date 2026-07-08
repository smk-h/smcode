/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : mcp/tool-wrapper.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ch16 MCP 工具包装器——把远端 MCPTool 包成 smcode 的 Tool 抽象
 * ======================================================
 */

import type { Tool, ToolContext, ToolResult } from '../tools/types.js';
import type { MCPClient } from './client.js';
import type { MCPTool } from './client.js';

/**
 * 净化 server 名与工具名，拼成统一的 MCP 工具命名空间
 *
 * 把不属于 [a-zA-Z0-9_-] 的字符替换为下划线，最终形如 mcp__<server>__<tool>。
 * 用途三重：避免与内置工具重名、多 server 间同名工具隔离、单看名字可追溯来源。
 *
 * @param serverName - server 名
 * @param toolName - 远端原始工具名
 * @returns 净化后的 mcp__<a>__<b> 形态
 */
export function sanitizeName(serverName: string, toolName: string): string {
  const clean = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `mcp__${clean(serverName)}__${clean(toolName)}`;
}

/**
 * MCP 工具包装器
 *
 * 把一个远端 MCPTool 包装成 smcode 的 Tool 接口，让 registry / agent / provider
 * 适配层完全无感（不感知它来自远端 MCP server）。
 *
 * 关键约定：
 * - name：sanitizeName 净化后的 mcp__<server>__<tool>；
 * - category 固定 command（保守按有副作用对待，复用 ch15 权限链路）；
 * - deferred 固定 true（默认不进提示词，经 ToolSearch 激活后才可见）；
 * - schema 透传远端原始 inputSchema，不裁剪；
 * - execute 调用通过持有 MCPClient 发起，异常包装成 isError 结果（不抛给 Agent Loop）。
 */
export class MCPToolWrapper implements Tool {
  public readonly name: string;
  public readonly description: string;
  public readonly category = 'command' as const;
  /** 固定延迟加载——默认不进提示词 */
  public readonly deferred = true;

  private readonly _client: MCPClient;
  /** 远端原始工具名（未净化的，调用时用它而非净化后的 name） */
  private readonly _originalName: string;
  private readonly _inputSchema: Record<string, unknown>;

  /**
   * @param client - 该工具所属 server 的 MCPClient 实例
   * @param serverName - server 名（用于净化 name）
   * @param tool - 远端工具描述
   */
  public constructor(client: MCPClient, serverName: string, tool: MCPTool) {
    this._client = client;
    this._originalName = tool.name;
    this.name = sanitizeName(serverName, tool.name);
    this.description = tool.description;
    this._inputSchema = tool.inputSchema;
  }

  /**
   * 返回工具参数 schema（透传远端原始 schema）
   *
   * 注意：smcode 的 Tool.schema() 返回的是 parameters 部分，由 registry 包成
   * { type:'function', function:{ name, description, parameters } }，故直接透传。
   * @returns 远端原始 inputSchema
   */
  public schema(): Record<string, unknown> {
    return this._inputSchema;
  }

  /**
   * 执行工具调用——通过 MCPClient 发起远端调用
   *
   * 异常被捕获并转成 isError 结果回灌给模型（与既有"工具永远 resolve、
   * 不中断 Agent Loop"的契约一致）。
   * @param args - 工具参数
   * @param _ctx - 工具执行上下文（未使用）
   * @returns 调用结果或错误包装
   */
  public async execute(
    args: Record<string, unknown>,
    _ctx: ToolContext,
  ): Promise<ToolResult> {
    try {
      const output = await this._client.callTool(this._originalName, args);
      return { output, isError: false };
    } catch (err) {
      return {
        output: 'MCP tool error: ' + (err as Error).message,
        isError: true,
      };
    }
  }
}
