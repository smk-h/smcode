/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/prompt/plan-mode.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: Plan Mode 提醒构造与计划文件管理单测
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import {
  REMINDER_INTERVAL,
  buildAcceptEditsReminder,
  buildPlanModeEnterReminder,
  buildPlanModeExitReminder,
  buildPlanModeReminder,
  buildPlanModeReentryReminder,
  getPlanFilePath,
  planFileExists,
} from '../../src/prompt/plan-mode.js';

describe('plan-mode 路径与 slug', () => {
  it('getPlanFilePath 拼出 .smcode/plans/<slug>.md 路径', () => {
    const path = getPlanFilePath('/work', 'plan-abc');
    // 不同平台分隔符不同，用 includes 断言关键段
    expect(path.includes('.smcode')).toBe(true);
    expect(path.includes('plans')).toBe(true);
    expect(path.includes('plan-abc.md')).toBe(true);
  });

  it('planFileExists 对不存在路径返回 false', () => {
    expect(planFileExists('/nonexistent-dir-xyz', 'plan-abc')).toBe(false);
  });
});

describe('buildPlanModeReminder 频率与详略', () => {
  const planPath = '/work/.smcode/plans/plan-abc.md';

  it('iteration=1 返回完整版（含 5 阶段工作流）', () => {
    const reminder = buildPlanModeReminder(planPath, false, 1);
    // 完整版特征：含激活声明 + 5 阶段 + ExitPlanMode 退出指引
    expect(reminder).toContain('Plan mode is active');
    expect(reminder).toContain('Workflow');
    expect(reminder).toContain('ExitPlanMode');
  });

  it('iteration=2 返回精简版（不含 5 阶段工作流标题）', () => {
    const reminder = buildPlanModeReminder(planPath, false, 2);
    // 精简版特征：一句话提示 + plan 路径
    expect(reminder).toContain('Plan mode still active');
    expect(reminder).toContain(planPath);
    // 精简版不含完整版的 Workflow 标题
    expect(reminder).not.toContain('Workflow');
  });

  it(`iteration=${1 + REMINDER_INTERVAL} 再次返回完整版`, () => {
    const reminder = buildPlanModeReminder(planPath, false, 1 + REMINDER_INTERVAL);
    expect(reminder).toContain('Plan mode is active');
    expect(reminder).toContain('Workflow');
  });

  it('planExists 切换影响完整版的 plan 文件信息措辞', () => {
    const notExists = buildPlanModeReminder(planPath, false, 1);
    const exists = buildPlanModeReminder(planPath, true, 1);
    expect(notExists).toContain('No plan file exists yet');
    expect(exists).toContain('already exists');
  });
});

describe('切换提醒构造器', () => {
  const planPath = '/work/.smcode/plans/plan-abc.md';

  it('buildPlanModeEnterReminder 含激活声明与 plan 路径', () => {
    const enter = buildPlanModeEnterReminder(planPath, false);
    expect(enter).toContain('Plan mode is now active');
    expect(enter).toContain(planPath);
  });

  it('buildPlanModeExitReminder 含退出声明；planExists 时附 plan 路径', () => {
    const withFile = buildPlanModeExitReminder(planPath, true);
    const withoutFile = buildPlanModeExitReminder(planPath, false);
    expect(withFile).toContain('exited plan mode');
    expect(withFile).toContain(planPath);
    expect(withoutFile).toContain('exited plan mode');
    expect(withoutFile).not.toContain(planPath);
  });

  it('buildAcceptEditsReminder 含 accept-edits 声明', () => {
    const reminder = buildAcceptEditsReminder();
    expect(reminder).toContain('accept-edits mode');
  });
});

describe('buildPlanModeReentryReminder（ch14 重新进入 plan 模式）', () => {
  const planPath = '/work/.smcode/plans/plan-abc.md';

  it('plan 文件存在时返回含 re-entered 声明与 plan 路径的文本', () => {
    const reentry = buildPlanModeReentryReminder(planPath, true);
    expect(reentry).toContain('re-entered plan mode');
    expect(reentry).toContain(planPath);
    // 提示继续上次未完的工作
    expect(reentry).toContain('continue');
  });

  it('plan 文件不存在时返回空串（不注入）', () => {
    const reentry = buildPlanModeReentryReminder(planPath, false);
    expect(reentry).toBe('');
  });
});
