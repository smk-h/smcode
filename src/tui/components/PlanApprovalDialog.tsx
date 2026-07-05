/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/PlanApprovalDialog.tsx
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: ExitPlanMode 审批对话框——展示 plan 内容并让用户选择处置方式
 * ======================================================
 */

import React, { useState } from 'react';

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { Box, Text, useInput } from '@smai-kit/smink';

import { USER_POINTER } from '../constants/figures.js';
import { theme } from '../theme.js';

/** 用户的选择结果 */
export type PlanApprovalChoice = 'accept-edits' | 'default' | 'reject';

/** PlanApprovalDialog 组件属性 */
export interface PlanApprovalDialogProps {
  /** plan 文件内容（从磁盘读出的 markdown 纯文本） */
  planContent: string;
  /** plan 文件绝对路径（Ctrl+G 编辑用） */
  planPath: string;
  /** 选择回调；reject 时 feedback 可选 */
  onSelect: (choice: PlanApprovalChoice, feedback?: string) => void;
}

/** 固定选项（顺序即渲染顺序，Shift+Tab 快速选中第一项 accept-edits） */
const OPTIONS: { value: PlanApprovalChoice; label: string }[] = [
  { value: 'accept-edits', label: 'Yes, auto-accept edits' },
  { value: 'default', label: 'Yes, manually approve' },
  { value: 'reject', label: 'No, keep planning' },
];

/** plan 内容区显示行数上限（防超长 plan 撑爆屏幕） */
const MAX_PLAN_LINES = 30;

/**
 * ExitPlanMode 审批对话框
 *
 * 由 Agent 的 plan_exit_request 事件触发渲染。视觉：
 * - planMode 色圆角边框
 * - 标题 "Ready to code?"
 * - dashed 边框包裹 plan 内容（首版按行 Text 渲染，项目无独立 Markdown 组件）
 * - 选项列表（选中项 ❯ 指针 + suggestion 色高亮）
 * - 底部快捷键提示（Shift+Tab 快速批准 / Ctrl+G 编辑 plan 文件）
 *
 * 按键（对话框内原始 useInput 处理，不走 keybinding 引擎）：
 * - ↑ / ↓：选项导航
 * - Enter：选择当前项
 * - Shift+Tab：快速选 accept-edits（第一项）
 * - Ctrl+G：外部编辑器打开 plan 文件，编辑后重读内容
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function PlanApprovalDialog({
  planContent,
  planPath,
  onSelect,
}: PlanApprovalDialogProps): React.JSX.Element {
  const [selectedIndex, setSelectedIndex] = useState(0);
  // plan 内容存本地态，Ctrl+G 编辑后可刷新
  const [content, setContent] = useState(planContent);

  /**
   * 在外部编辑器（$EDITOR）中打开 plan 文件
   *
   * 用 spawnSync 阻塞式调用（stdio: inherit 让编辑器接管 TTY），编辑器退出后
   * 重读文件内容更新本地态，对话框随之刷新。编辑器缺省 vi。
   */
  const openInEditor = (): void => {
    const editor = process.env.EDITOR ?? 'vi';
    spawnSync(editor, [planPath], { stdio: 'inherit' });
    // 编辑器退出后重读内容
    try {
      setContent(readFileSync(planPath, 'utf-8'));
    } catch {
      // 读失败保持原内容
    }
  };

  useInput((input, key) => {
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
      onSelect(opt.value, opt.value === 'reject' ? '' : undefined);
      return;
    }
    // Shift+Tab：快速选 accept-edits（对齐 Claude Code）
    if (key.shift && key.tab) {
      onSelect('accept-edits');
      return;
    }
    // Ctrl+G：外部编辑器编辑 plan 文件
    if (key.ctrl && input === 'g') {
      openInEditor();
      return;
    }
  });

  // plan 内容按行截断渲染
  const allLines = content.split('\n');
  const lines = allLines.slice(0, MAX_PLAN_LINES);
  const truncated = allLines.length > MAX_PLAN_LINES;

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={theme.planMode}
      paddingX={1}
      paddingY={0}
      marginY={1}
    >
      {/* 标题 */}
      <Box marginBottom={1}>
        <Text color={theme.planMode} bold>Ready to code?</Text>
      </Box>

      {/* plan 内容区（dashed 边框包裹） */}
      <Box
        flexDirection="column"
        borderStyle="single"
        borderColor={theme.border}
        paddingX={1}
        marginBottom={1}
      >
        {lines.length === 0 ? (
          <Text color={theme.dim}>(plan 文件为空)</Text>
        ) : (
          lines.map((line, i) => (
            <Text key={i} wrap="truncate">{line}</Text>
          ))
        )}
        {truncated ? (
          <Text color={theme.dim}>… (仅显示前 {MAX_PLAN_LINES} 行)</Text>
        ) : null}
      </Box>

      {/* 选项列表 */}
      {OPTIONS.map((opt, i) => {
        const isFocused = i === selectedIndex;
        return (
          <Box key={opt.value} flexDirection="row">
            <Box width={1}>
              {isFocused ? (
                <Text color={theme.suggestion}>{USER_POINTER}</Text>
              ) : (
                <Text> </Text>
              )}
            </Box>
            <Text color={isFocused ? theme.suggestion : undefined}>{opt.label}</Text>
          </Box>
        );
      })}

      {/* 底部快捷键提示 */}
      <Box marginTop={1}>
        <Text color={theme.dim}>
          enter 选择 · shift+tab 快速批准 · ctrl+g 编辑 plan
        </Text>
      </Box>
    </Box>
  );
}
