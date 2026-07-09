/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/registry.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 工具注册中心，集中登记、按名查找、导出 OpenAI 形态工具列表
 * ======================================================
 */

import { BashTool } from './bash.js';
import { EditFileTool } from './edit-file.js';
import { ExitPlanModeTool } from './exit-plan-mode.js';
import { GlobTool } from './glob.js';
import { GrepTool } from './grep.js';
import { ReadFileTool } from './read-file.js';
import { ToolSearchTool } from './tool-search.js';
import type { Tool } from './types.js';
import { WriteFileTool } from './write-file.js';

/** OpenAI Chat Completions tools 形态的单项定义 */
export interface OpenAIToolDefinition {
  /** 固定为 function */
  readonly type: 'function';
  /** 函数定义 */
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;
  };
}

/**
 * 工具注册中心
 *
 * 集中登记所有工具实例，支持按名查找，并能把全部工具导出为
 * OpenAI Chat Completions 认得的 tools 形态。ch16 扩展：
 * - 延迟加载（deferred）工具默认不进 tools 形态，经激活后才可见；
 * - 提供按关键词 / 精确名检索 deferred 工具的 API（供 ToolSearch 使用）。
 */
export class ToolRegistry {
  /** 内部按工具名索引 */
  private readonly _tools: Map<string, Tool> = new Map();
  /** ch16：已激活的 deferred 工具名集合（激活后在 getToolsForOpenAI 中可见） */
  private readonly _discovered: Set<string> = new Set();

  /**
   * 登记一个工具
   * @param tool - 工具实例
   */
  public register(tool: Tool): void {
    this._tools.set(tool.name, tool);
  }

  /**
   * 按名注销一个工具（ch17：MCP 禁用 server 时注销其工具）
   *
   * 同时清理 _discovered 中的激活标记，确保下次启用重新注册后仍需经 ToolSearch 激活。
   * @param name - 工具名
   * @returns 之前存在该工具返回 true，否则 false
   */
  public unregister(name: string): boolean {
    this._discovered.delete(name);
    return this._tools.delete(name);
  }

  /**
   * 按名查找工具
   * @param name - 工具名
   * @returns 工具实例，未登记时返回 undefined
   */
  public get(name: string): Tool | undefined {
    return this._tools.get(name);
  }

  /**
   * 列出全部已登记工具
   * @returns 工具实例数组
   */
  public listTools(): Tool[] {
    return [...this._tools.values()];
  }

  /**
   * 导出为 OpenAI Chat Completions tools 形态
   *
   * 每个工具包成 { type: 'function', function: { name, description, parameters } }。
   * ch16：跳过 `deferred === true` 且未激活（不在 _discovered）的工具——避免远端
   * schema 撑爆上下文。Agent.run() 每轮重新调用本方法，故激活后下一轮自然可见。
   *
   * @returns OpenAI tools 定义数组
   */
  public getToolsForOpenAI(): OpenAIToolDefinition[] {
    return [...this._tools.values()]
      .filter(
        (tool) =>
          !(tool.deferred === true && !this._discovered.has(tool.name)),
      )
      .map((tool) => ({
        type: 'function' as const,
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.schema(),
        },
      }));
  }

  /**
   * 列出所有 deferred 工具名（含已激活与未激活）
   * @returns deferred 工具名数组
   */
  public getDeferredToolNames(): string[] {
    return [...this._tools.values()]
      .filter((t) => t.deferred === true)
      .map((t) => t.name);
  }

  /**
   * 列出所有 deferred 工具实例（含已激活与未激活）
   * @returns deferred 工具实例数组
   */
  public getDeferredTools(): Tool[] {
    return [...this._tools.values()].filter((t) => t.deferred === true);
  }

  /**
   * 在未激活的 deferred 工具上做关键词子串检索
   *
   * 匹配工具的 name 或 description（大小写不敏感），只检索尚未激活的工具
   * （已激活的模型已能直接看到，无需重复检索）。
   *
   * @param query - 关键词
   * @param maxResults - 返回上限，默认 5
   * @returns 命中的工具实例数组
   */
  public searchDeferred(query: string, maxResults = 5): Tool[] {
    const q = query.toLowerCase();
    const matched: Tool[] = [];
    for (const tool of this._tools.values()) {
      if (tool.deferred !== true) {
        continue;
      }
      // 已激活的不进检索结果（模型已可见）
      if (this._discovered.has(tool.name)) {
        continue;
      }
      if (
        tool.name.toLowerCase().includes(q)
        || tool.description.toLowerCase().includes(q)
      ) {
        matched.push(tool);
        if (matched.length >= maxResults) {
          break;
        }
      }
    }
    return matched;
  }

  /**
   * 按精确名批量取 deferred 工具
   *
   * 用于 ToolSearch 的 select: 前缀——按名精确加载并激活。过滤掉非 deferred
   * 与不存在的名字（避免误激活内置工具）。
   *
   * @param names - 工具名列表
   * @returns 命中的 deferred 工具实例数组
   */
  public findDeferredByNames(names: string[]): Tool[] {
    const result: Tool[] = [];
    for (const name of names) {
      const tool = this._tools.get(name);
      if (tool !== undefined && tool.deferred === true) {
        result.push(tool);
      }
    }
    return result;
  }

  /**
   * 标记一个 deferred 工具为已激活
   *
   * 激活后该工具在 getToolsForOpenAI 中可见。幂等：重复激活同一工具无副作用。
   * @param name - 工具名
   */
  public markDiscovered(name: string): void {
    this._discovered.add(name);
  }

  /**
   * 查询一个工具是否已激活
   * @param name - 工具名
   * @returns 已激活返回 true
   */
  public isDiscovered(name: string): boolean {
    return this._discovered.has(name);
  }
}

/**
 * 创建并返回一个登记了全部内置工具的注册中心
 *
 * 集中登记 ReadFile/WriteFile/EditFile/Bash/Glob/Grep/ExitPlanMode 七个工具，
 * 外加 ch16 的 ToolSearch（工具检索，用于激活 MCP 工具），供 App 层一次性获取
 * 可用工具集（外迁自 app.tsx，F3.1）。
 *
 * ExitPlanMode 注册到工具表让模型在 plan 模式下可见可调用；实际执行由
 * Agent 层拦截（检测到工具名即产出 plan_exit_request 事件，不调 execute）。
 * @returns 已登记全部内置工具的 ToolRegistry 实例
 */
export function createToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(new ReadFileTool());
  registry.register(new WriteFileTool());
  registry.register(new EditFileTool());
  registry.register(new BashTool());
  registry.register(new GlobTool());
  registry.register(new GrepTool());
  registry.register(new ExitPlanModeTool());
  // ch16：ToolSearch 是内置只读工具，启动即对模型可见，用于检索/激活 MCP 工具
  registry.register(new ToolSearchTool(registry));
  return registry;
}
