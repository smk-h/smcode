/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/tool-search.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ch16 工具检索工具——按关键词或精确名激活延迟加载的工具（MCP 工具）
 * ======================================================
 */

import { TOOL_SEARCH_DESCRIPTION } from './descriptions.js';
import type { ToolRegistry } from './registry.js';
import { intArg, strArg } from './types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

/** select: 前缀长度，用于截取后面的工具名列表 */
const SELECT_PREFIX_LENGTH = 'select:'.length;

/** 关键词检索时返回的描述最大字符数（避免单行过长） */
const DESCRIPTION_TRUNCATE = 100;

/**
 * ch16 工具检索工具
 *
 * 让模型按关键词或精确名把 deferred 工具（如 MCP 工具）激活进系统提示词。
 * 两种模式：
 * - 关键词检索（默认）：返回匹配的 deferred 工具名与简短描述列表，不激活；
 * - 精确激活（"select:" 前缀）：按名拿到工具并标记为已激活，返回其 schema JSON。
 *
 * 激活后的工具在下一轮 Agent.run() 调 getToolsForOpenAI() 时自然可见。
 */
export class ToolSearchTool implements Tool {
  public readonly name = 'ToolSearch';
  public readonly description = TOOL_SEARCH_DESCRIPTION;
  public readonly category = 'read' as const;
  /** 系统内置工具标记——ToolSearch 自身不是 deferred，显式标记 system */
  public readonly system = true;

  /**
   * @param registry - 工具注册中心（用于检索与激活 deferred 工具）
   */
  public constructor(private readonly registry: ToolRegistry) {}

  /**
   * 返回工具的参数 schema
   * @returns OpenAI function parameters 形态的 JSON Schema
   */
  public schema(): Record<string, unknown> {
    return {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Search keyword (e.g. "github"), or "select:mcp__server__tool1,mcp__server__tool2" to activate specific deferred tools.',
        },
        max_results: {
          type: 'integer',
          default: 5,
          description: 'Maximum number of results to return for keyword search (default 5).',
        },
      },
      required: ['query'],
    };
  }

  /**
   * 执行检索或激活
   * @param args - 参数对象，含 query 与可选 max_results
   * @param _ctx - 工具执行上下文（未使用）
   * @returns 检索结果文本或激活的 schema JSON
   */
  public async execute(
    args: Record<string, unknown>,
    _ctx: ToolContext,
  ): Promise<ToolResult> {
    const query = strArg(args, 'query');
    const maxResults = intArg(args, 'max_results', 5);

    if (query === '') {
      return { output: 'Error: query is required', isError: true };
    }

    // select: 前缀 → 精确激活模式
    if (query.startsWith('select:')) {
      return this._activateBySelect(query, maxResults);
    }

    // 默认 → 关键词检索模式
    return this._searchByKeyword(query, maxResults);
  }

  /**
   * 处理 "select:name1,name2" 形式的精确激活
   * @param query - 原始 query（以 "select:" 开头）
   * @param _maxResults - 未使用（select 模式不限制数量）
   * @returns 激活的 schema JSON 或无命中文案
   */
  private _activateBySelect(
    query: string,
    _maxResults: number,
  ): ToolResult {
    const namesRaw = query.slice(SELECT_PREFIX_LENGTH);
    const names = namesRaw
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n !== '');

    if (names.length === 0) {
      return { output: 'Error: select: requires at least one tool name', isError: true };
    }

    const tools = this.registry.findDeferredByNames(names);
    if (tools.length === 0) {
      return {
        output: `No deferred tools found matching: ${names.join(', ')}`,
        isError: false,
      };
    }

    // 标记为已激活——下一轮 getToolsForOpenAI 自然包含它们
    for (const tool of tools) {
      this.registry.markDiscovered(tool.name);
    }

    // 返回每个工具的完整 schema（序列化为 JSON），供模型理解如何调用
    const schemas = tools.map((t) =>
      JSON.stringify(
        { name: t.name, description: t.description, input_schema: t.schema() },
        null,
        2,
      ),
    );
    return { output: schemas.join('\n\n'), isError: false };
  }

  /**
   * 处理关键词检索：返回匹配工具的名称与简短描述（不激活）
   * @param query - 关键词
   * @param maxResults - 返回上限
   * @returns 匹配工具列表文本
   */
  private _searchByKeyword(query: string, maxResults: number): ToolResult {
    const tools = this.registry.searchDeferred(query, maxResults);
    if (tools.length === 0) {
      return { output: 'No deferred tools matched the query.', isError: false };
    }
    const lines = tools.map(
      (t) => `- ${t.name}: ${t.description.slice(0, DESCRIPTION_TRUNCATE)}`,
    );
    return { output: lines.join('\n'), isError: false };
  }
}
