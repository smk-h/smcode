/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/exit-plan-mode.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: ExitPlanMode 工具——模型完成计划后自驱调用，触发用户审批对话框
 * ======================================================
 */

import type { Tool, ToolContext, ToolResult } from './types.js';

/** ExitPlanMode 工具描述（告知模型何时、如何使用） */
const EXIT_PLAN_MODE_DESCRIPTION = `Call this tool when you have finished planning and are ready for the user to approve your plan. The plan content is read from disk (do not pass it as a parameter). After calling this tool, the user will see an approval dialog with your plan and can choose to accept (and switch to coding mode) or reject (and keep planning).`;

/**
 * ExitPlanMode 工具
 *
 * 设计意图：注册到工具表让模型可见可调用；但实际执行逻辑在 Agent 层拦截——
 * Agent._executeTools 检测到工具名 \`ExitPlanMode\` 即从磁盘读 plan 文件、
 * 产出 \`plan_exit_request\` 事件、跳过 execute 调用。本类的 execute 方法
 * 仅为满足 Tool 接口契约而存在，正常运行路径不会被调用到。
 *
 * category='read' 是为了即便不被 Agent 提前拦截，也不会触发 plan 模式的
 * 写工具硬拦截（双层防御）。
 */
export class ExitPlanModeTool implements Tool {
  /** 工具名 */
  public readonly name = 'ExitPlanMode';
  /** 给模型看的描述 */
  public readonly description = EXIT_PLAN_MODE_DESCRIPTION;
  /** 安全分类：只读——Agent 层会拦截，但即便漏拦也不会触发写拦截 */
  public readonly category = 'read' as const;

  /**
   * 返回 OpenAI function parameters 形态的 JSON Schema
   *
   * 无参数——plan 内容从磁盘读，不存工具参数。
   * @returns 空参数 schema
   */
  public schema(): Record<string, unknown> {
    return {
      type: 'object',
      properties: {},
    };
  }

  /**
   * 占位执行——正常路径 Agent 会拦截、不会调到这里
   *
   * 仅为满足 Tool 接口契约。若被直接调用（非 plan 模式或绕过 Agent），
   * 返回提示信息，让模型知道当前不在 plan 模式。
   * @param _args - 参数对象（本工具无参数）
   * @param _ctx - 工具上下文（本工具未使用）
   * @returns 占位工具结果
   */
  public async execute(
    _args: Record<string, unknown>,
    _ctx: ToolContext,
  ): Promise<ToolResult> {
    return {
      output: 'ExitPlanMode requested. This tool is only effective in plan mode.',
      isError: false,
    };
  }
}
