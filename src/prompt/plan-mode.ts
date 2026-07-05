/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : prompt/plan-mode.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: Plan Mode 提醒构造与计划文件管理（纯函数模块）
 * ======================================================
 */

import { existsSync } from 'node:fs';

import { join } from 'node:path';

/** 完整提醒重复间隔（轮）——首轮完整、之后每 N 轮重复完整，其余精简 */
export const REMINDER_INTERVAL = 5;

/** plan 文件所在目录名（位于工作目录下） */
const PLAN_DIR = '.smcode/plans';

/** 占位符：完整版 plan 文件信息段（按 planExists 切换措辞） */
const PLAN_FILE_INFO_PLACEHOLDER = '%PLAN_FILE_INFO%';

/** 占位符：精简版 plan 文件路径 */
const PLAN_PATH_PLACEHOLDER = '%PLAN_PATH%';

/** 占位符：退出版附带的额外说明 */
const EXTRA_PLACEHOLDER = '%EXTRA%';

/**
 * 完整版 plan mode 提醒模板（5 段结构）
 *
 * ①激活声明 + 禁止非只读操作；②可用工具清单；③plan 文件信息；
 * ④5 阶段工作流；⑤退出指引（调 ExitPlanMode 触发用户审批）。
 */
const planModeFullReminder = `Plan mode is active. You are in a read-only planning phase — you MUST NOT make any edits, run any non-readonly tools, or execute commands that modify state.

## Available tools (read-only)
- ReadFile / Glob / Grep — investigate the codebase freely
- WriteFile / EditFile — only allowed when the target path is inside the plan directory (\`.smcode/plans/\`), to write your plan
- ExitPlanMode — call this when your plan is ready for user approval

${PLAN_FILE_INFO_PLACEHOLDER}

## Workflow (5 phases)
1. Initial Understanding — read the relevant code, ask clarifying questions if needed
2. Design — propose an approach with alternatives considered
3. Review — check edge cases, risks, and how it satisfies the request
4. Final Plan — write the plan into the plan file (using WriteFile/EditFile to the plan path above)
5. Call ExitPlanMode — this presents the plan to the user for approval

Do NOT reply with the plan in chat. Write it to the plan file and call ExitPlanMode.`;

/**
 * 精简版 plan mode 提醒模板
 *
 * 在非首轮、非重复轮注入，一句话提示只读 + plan 路径 + 收尾方式。
 */
const planModeSparseReminder = `Plan mode still active (read-only). Plan file: ${PLAN_PATH_PLACEHOLDER}. Write your plan there, then call ExitPlanMode for user approval.`;

/** 进入 plan 模式的提醒模板 */
const planModeEnterTemplate = `Plan mode is now active. You are in a read-only planning phase — investigate the codebase with ReadFile / Glob / Grep, then write a plan to the file below and call ExitPlanMode for user approval. Do NOT make any edits or run non-readonly tools.

${PLAN_FILE_INFO_PLACEHOLDER}`;

/** 退出 plan 模式的提醒模板（批准后注入） */
const planModeExitTemplate = `You have exited plan mode. The user approved your plan. Proceed to implement it now using your normal tools.
${EXTRA_PLACEHOLDER}`;

/** 切到 acceptEdits 模式的提醒模板 */
const acceptEditsReminder = `accept-edits mode is now active. Edits within the working directory will be applied without per-action confirmation. Continue executing the plan.`;

/**
 * 计算 plan 文件的绝对路径
 * @param workDir - 工作目录
 * @param slug - 会话 plan slug
 * @returns 形如 `<workDir>/.smcode/plans/<slug>.md` 的绝对路径
 */
export function getPlanFilePath(workDir: string, slug: string): string {
  return join(workDir, PLAN_DIR, `${slug}.md`);
}

/**
 * 检测 plan 文件是否已存在
 * @param workDir - 工作目录
 * @param slug - 会话 plan slug
 * @returns 存在返回 true
 */
export function planFileExists(workDir: string, slug: string): boolean {
  return existsSync(getPlanFilePath(workDir, slug));
}

/**
 * 构造 plan 文件信息段文本（按 planExists 切换措辞）
 * @param planPath - plan 文件绝对路径
 * @param isExists - plan 文件是否已存在
 * @returns plan 文件信息段文本
 */
function buildPlanFileInfo(planPath: string, isExists: boolean): string {
  const head = `## Plan file\n${planPath}`;
  if (isExists) {
    return `${head}\nA plan file already exists at this path. Read it first, then update or replace its content as needed.`;
  }
  return `${head}\nNo plan file exists yet. Use WriteFile to create it at this path.`;
}

/**
 * 构造 plan mode 每轮提醒（按 iteration 切换完整/精简）
 *
 * 频率：`iteration === 1 || (iteration - 1) % REMINDER_INTERVAL === 0`
 * 返回完整版（iteration = 1, 6, 11, ...），其余返回精简版。
 * @param planPath - plan 文件绝对路径
 * @param isPlanExists - plan 文件是否已存在
 * @param iteration - 当前 ReAct 循环迭代轮次（从 1 起）
 * @returns 当前轮次应注入的提醒文本
 */
export function buildPlanModeReminder(
  planPath: string,
  isPlanExists: boolean,
  iteration: number,
): string {
  const isFull = iteration === 1 || (iteration - 1) % REMINDER_INTERVAL === 0;
  if (isFull) {
    return planModeFullReminder.replace(
      PLAN_FILE_INFO_PLACEHOLDER,
      buildPlanFileInfo(planPath, isPlanExists),
    );
  }
  return planModeSparseReminder.replace(PLAN_PATH_PLACEHOLDER, planPath);
}

/**
 * 构造进入 plan 模式的提醒（/plan 命令或重新进入时注入）
 * @param planPath - plan 文件绝对路径
 * @param isPlanExists - plan 文件是否已存在
 * @returns 进入提醒文本
 */
export function buildPlanModeEnterReminder(
  planPath: string,
  isPlanExists: boolean,
): string {
  return planModeEnterTemplate.replace(
    PLAN_FILE_INFO_PLACEHOLDER,
    buildPlanFileInfo(planPath, isPlanExists),
  );
}

/**
 * 构造退出 plan 模式的提醒（ExitPlanMode 批准后注入）
 * @param planPath - plan 文件绝对路径
 * @param isPlanExists - plan 文件是否已存在（决定是否附 plan 路径说明）
 * @returns 退出提醒文本
 */
export function buildPlanModeExitReminder(
  planPath: string,
  isPlanExists: boolean,
): string {
  const extra = isPlanExists
    ? `The plan file is located at ${planPath}.`
    : '';
  return planModeExitTemplate.replace(EXTRA_PLACEHOLDER, extra);
}

/**
 * 构造切到 acceptEdits 模式的提醒
 * @returns acceptEdits 提醒文本
 */
export function buildAcceptEditsReminder(): string {
  return acceptEditsReminder;
}

/** 重新进入 plan 模式的提醒模板（plan 文件已存在时注入，提醒模型继续上次未完的工作） */
const planModeReentryTemplate = `You have re-entered plan mode. Your previous plan file is at ${PLAN_PATH_PLACEHOLDER}. Review it and continue from where you left off. You can update, refine, or restart the plan as needed. Follow the same 5-phase workflow as before.`;

/**
 * 构造重新进入 plan 模式的提醒（ch14 新增）
 *
 * 触发时机：用户经 Shift+Tab 重新进入 plan，且 plan 文件已存在。
 * plan 文件不存在时返回空串（不注入）——首次进入或会话 /clear 后无旧 plan，
 * 此时重新进入等同首次进入，由首轮 buildPlanModeReminder 承载完整提醒。
 * @param planPath - plan 文件绝对路径
 * @param isPlanExists - plan 文件是否已存在
 * @returns 重入提醒文本；plan 文件不存在时返回空串
 */
export function buildPlanModeReentryReminder(
  planPath: string,
  isPlanExists: boolean,
): string {
  if (!isPlanExists) {
    return '';
  }
  return planModeReentryTemplate.replace(PLAN_PATH_PLACEHOLDER, planPath);
}
