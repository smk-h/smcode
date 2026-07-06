/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/constants/modes.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 权限模式配置表（符号 / 标题 / 主题色键）与循环切换
 * ======================================================
 */

import type { PermissionMode } from '../../conversation/session.js';

/** theme.ts 中可被模式指示器使用的颜色字段键 */
type ThemeKey = 'dim' | 'autoAccept' | 'planMode' | 'bypass';

/** 单个权限模式的展示配置 */
export interface ModeConfig {
  /** 前缀符号（default 为空串表示不显示） */
  symbol: string;
  /** 模式标题文本 */
  title: string;
  /** theme.ts 中的颜色字段键 */
  themeKey: ThemeKey;
}

/**
 * 权限模式 → 展示配置映射
 *
 * default 不显示指示器（symbol 为空串）；acceptEdits 用 ⏵⏵ 双箭头表示
 * "自动接受"；plan 用 ⏸ 暂停符号表示 "只读规划"；bypassPermissions 用 ⚡
 * 闪电符号表示 "全部放行"（红色，醒目提示危险）。
 */
export const PERMISSION_MODE_CONFIG: Record<PermissionMode, ModeConfig> = {
  default: {
    symbol: '',
    title: 'Default',
    themeKey: 'dim',
  },
  acceptEdits: {
    symbol: '⏵⏵',
    title: 'accept edits',
    themeKey: 'autoAccept',
  },
  plan: {
    symbol: '⏸',
    title: 'plan mode',
    themeKey: 'planMode',
  },
  bypassPermissions: {
    symbol: '⚡',
    title: 'bypass permissions',
    themeKey: 'bypass',
  },
};

/**
 * Shift+Tab 循环切换：default → acceptEdits → plan → bypassPermissions → default
 *
 * ch15 扩展为 4 档循环（新增 bypassPermissions「全部放行」）。
 * @param current - 当前权限模式
 * @returns 循环序列中的下一模式
 */
export function getNextPermissionMode(current: PermissionMode): PermissionMode {
  switch (current) {
    case 'default':
      return 'acceptEdits';
    case 'acceptEdits':
      return 'plan';
    case 'plan':
      return 'bypassPermissions';
    case 'bypassPermissions':
      return 'default';
  }
}
