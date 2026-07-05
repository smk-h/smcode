/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/plan/plan.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: plan 命令 handler 实现——单向进入规划模式
 * ======================================================
 */

import type { PermissionMode } from '../../conversation/session.js';
import {
  buildPlanModeEnterReminder,
  getPlanFilePath,
  planFileExists,
} from '../../prompt/plan-mode.js';
import type { LocalCommandHandler } from '../types.js';

/**
 * plan 命令 handler：单向进入 plan 模式
 *
 * 行为：
 * - 已在 plan 模式：读取并返回现有 plan 文件内容摘要（若有）或提示已在 plan
 * - 否则：enterPlanMode（缓存原模式 + 切 plan）+ 注入进入提醒 + 返回提示
 * @param ctx - 命令执行上下文
 * @returns 提示文本
 */
export const handler: LocalCommandHandler = (ctx) => {
  const mode: PermissionMode = ctx.permissionMode;
  if (mode === 'plan') {
    // 已在 plan 模式：展示当前 plan 文件内容（若存在）
    const planPath = getPlanFilePath(ctx.workDir, ctx.planSlug);
    if (planFileExists(ctx.workDir, ctx.planSlug)) {
      return `已在规划模式。当前计划文件：${planPath}`;
    }
    return `已在规划模式，尚未产出计划文件。计划文件路径：${planPath}`;
  }

  // 进入 plan 模式：缓存原模式 + 切换 + 注入进入提醒
  ctx.enterPlanMode();
  const planPath = getPlanFilePath(ctx.workDir, ctx.planSlug);
  const isExists = planFileExists(ctx.workDir, ctx.planSlug);
  ctx.addSystemReminder(buildPlanModeEnterReminder(planPath, isExists));
  return '已进入规划模式（只读调研 + 产出计划）';
};
