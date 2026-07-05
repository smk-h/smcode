/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/ModeIndicator.tsx
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 权限模式指示器——对齐 Claude Code PromptInputFooterLeftSide
 *
 *              渲染内联文本片段（无外层 Box），便于调用方把它与其他
 *              footer 状态项用 ` · ` 串联在同一行：
 *                ⏵⏵ accept edits on (shift+tab to cycle) · ctrl+o to expand
 *              对齐 claude-code/.../PromptInputFooterLeftSide.tsx 的 modePart。
 * ======================================================
 */

import React from 'react';

import { Text } from '@smai-kit/smink';

import type { PermissionMode } from '../../conversation/session.js';
import { PERMISSION_MODE_CONFIG } from '../constants/modes.js';
import { theme } from '../theme.js';

/** ModeIndicator 组件属性 */
export interface ModeIndicatorProps {
  /** 当前权限模式 */
  mode: PermissionMode;
}

/**
 * 权限模式指示器（内联文本片段）
 *
 * 渲染规则（对齐 Claude Code）：
 * - default 模式不显示（返回 null）
 * - acceptEdits 显示 `⏵⏵ accept edits on (shift+tab to cycle)`（autoAccept 色）
 * - plan 显示 `⏸ plan mode on (shift+tab to cycle)`（planMode 色）
 *
 * 返回单个 <Text>，调用方可在其左右用 ` · ` 与其他 footer 项串联。
 *
 * @param props - 组件属性
 * @returns React 元素；default 模式返回 null
 */
export function ModeIndicator({ mode }: ModeIndicatorProps): React.JSX.Element | null {
  // default 不显示指示器
  if (mode === 'default') {
    return null;
  }

  const config = PERMISSION_MODE_CONFIG[mode];
  const color = theme[config.themeKey];

  return (
    <Text color={color}>
      {config.symbol} {config.title} on{' '}
      <Text color={theme.dim}>(shift+tab to cycle)</Text>
    </Text>
  );
}
