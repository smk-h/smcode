/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/PermissionDialog.tsx
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: 人在回路权限审批对话框（ch15）——4 选 1 多行待批准块
 *
 *              当权限流水线判定为 Ask 时，由 Agent 通过 onPermissionRequest
 *              回调触发 App 渲染本组件。视觉仿 PlanApprovalDialog：
 *              warning 色圆角边框 + 工具名 + 参数预览 + 触发原因 + 4 选菜单。
 *              用户四选一：允许本次 / 本会话允许 / 永久允许 / 拒绝本次。
 * ======================================================
 */

import React, { useState } from 'react';

import { Box, Text, useInput } from '@smai-kit/smink';

import { USER_POINTER } from '../constants/figures.js';
import { theme } from '../theme.js';
import type { PermissionAction } from '../../permissions/types.js';

/** PermissionDialog 组件属性 */
export interface PermissionDialogProps {
  /** 工具名（PascalCase，如 Bash / WriteFile） */
  toolName: string;
  /** 工具参数的可读摘要（checker.describeToolAction 产出） */
  argsSummary: string;
  /** 触发审批的原因（Decision.reason） */
  reason: string;
  /** 用户选择后的回调 */
  onSelect: (action: PermissionAction) => void;
}

/** 参数预览的最大字符数（超出截断 + 省略号） */
const MAX_ARGS_LEN = 120;

/** 固定选项（顺序即渲染顺序） */
const OPTIONS: { action: PermissionAction; label: string }[] = [
  { action: 'allow', label: 'Yes' },
  { action: 'allowSession', label: "Yes, and don't ask again this session" },
  { action: 'allowAlways', label: "Yes, and don't ask again" },
  { action: 'deny', label: 'No' },
];

/**
 * 人在回路权限审批对话框
 *
 * 由 Agent 的权限判定 Ask 分支触发渲染（App 通过 onPermissionRequest 桥接
 * Promise 与本组件）。视觉：
 * - warning 色圆角边框
 * - 标题：⚠ <toolName>（醒目黄字）
 * - 参数预览（灰字，超 120 字符截断）
 * - 触发原因（灰字）
 * - 4 选菜单（光标项 ❯ 指针 + suggestion 色高亮）
 * - 底部快捷键提示
 *
 * 按键（对话框内原始 useInput 处理，不走 keybinding 引擎，与
 * PlanApprovalDialog / OverlayMenu 一致）：
 * - ↑ / ↓：选项导航（循环）
 * - Enter：选择当前项
 * - Esc：等同选择 No（deny）
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function PermissionDialog({
  toolName,
  argsSummary,
  reason,
  onSelect,
}: PermissionDialogProps): React.JSX.Element {
  const [selectedIndex, setSelectedIndex] = useState(0);

  useInput((_input, key) => {
    // ↑ 导航（环绕）
    if (key.upArrow) {
      setSelectedIndex((prev) => (prev <= 0 ? OPTIONS.length - 1 : prev - 1));
      return;
    }
    // ↓ 导航（环绕）
    if (key.downArrow) {
      setSelectedIndex((prev) => (prev >= OPTIONS.length - 1 ? 0 : prev + 1));
      return;
    }
    // Enter 选择当前项
    if (key.return) {
      const opt = OPTIONS[selectedIndex];
      if (opt !== undefined) {
        onSelect(opt.action);
      }
      return;
    }
    // Esc：等同拒绝（deny）
    if (key.escape) {
      onSelect('deny');
    }
  });

  // 参数预览超长截断
  const truncatedArgs =
    argsSummary.length > MAX_ARGS_LEN
      ? argsSummary.slice(0, MAX_ARGS_LEN) + '…'
      : argsSummary;

  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      {/* 标题：工具名（亮黄加粗，无 emoji） */}
      <Box marginBottom={1}>
        <Text color="ansi:yellowBright" bold>{toolName}</Text>
      </Box>

      {/* 参数预览（灰字） */}
      {truncatedArgs !== '' ? (
        <Box>
          <Text color={theme.dim}>{truncatedArgs}</Text>
        </Box>
      ) : null}

      {/* 触发原因（灰字） */}
      <Box>
        <Text color={theme.dim}>Reason: {reason}</Text>
      </Box>

      {/* 选项列表（光标项用 suggestion 浅蓝紫高亮） */}
      <Box marginTop={1} flexDirection="column">
        {OPTIONS.map((opt, i) => {
          const isFocused = i === selectedIndex;
          return (
            <Box key={opt.action} flexDirection="row">
              <Box width={1}>
                {isFocused ? (
                  <Text color={theme.suggestion}>{USER_POINTER}</Text>
                ) : (
                  <Text> </Text>
                )}
              </Box>
              <Text color={isFocused ? theme.suggestion : undefined}>
                {opt.label}
              </Text>
            </Box>
          );
        })}
      </Box>

      {/* 底部快捷键提示 */}
      <Box marginTop={1}>
        <Text color={theme.dim}>↑↓ select · enter confirm · esc reject</Text>
      </Box>
    </Box>
  );
}
