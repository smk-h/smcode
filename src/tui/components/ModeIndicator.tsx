/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/ModeIndicator.tsx
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 底部权限模式指示器——非 default 模式时显示
 * ======================================================
 */

import React from 'react';

import { Box, Text } from '@smai-kit/smink';

import type { PermissionMode } from '../../conversation/session.js';
import { PERMISSION_MODE_CONFIG } from '../constants/modes.js';
import { theme } from '../theme.js';

/** ModeIndicator 组件属性 */
export interface ModeIndicatorProps {
  /** 当前权限模式 */
  mode: PermissionMode;
}

/**
 * 权限模式指示器
 *
 * 渲染规则：
 * - default 模式不显示（返回 null）
 * - acceptEdits 显示 `⏵⏵ accept edits on (shift+tab cycle)`（autoAccept 色）
 * - plan 显示 `⏸ plan mode on (shift+tab cycle)`（planMode 色）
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
    <Box flexDirection="row">
      <Text color={color}>{config.symbol} {config.title} on</Text>
      <Text color={theme.dim}> (shift+tab cycle)</Text>
    </Box>
  );
}
