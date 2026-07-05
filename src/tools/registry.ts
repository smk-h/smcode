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
 * OpenAI Chat Completions 认得的 tools 形态。
 */
export class ToolRegistry {
  /** 内部按工具名索引 */
  private readonly _tools: Map<string, Tool> = new Map();

  /**
   * 登记一个工具
   * @param tool - 工具实例
   */
  public register(tool: Tool): void {
    this._tools.set(tool.name, tool);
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
   *
   * @returns OpenAI tools 定义数组
   */
  public getToolsForOpenAI(): OpenAIToolDefinition[] {
    return [...this._tools.values()].map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.schema(),
      },
    }));
  }
}

/**
 * 创建并返回一个登记了全部内置工具的注册中心
 *
 * 集中登记 ReadFile/WriteFile/EditFile/Bash/Glob/Grep/ExitPlanMode 七个工具，
 * 供 App 层一次性获取可用工具集（外迁自 app.tsx，F3.1）。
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
  return registry;
}
