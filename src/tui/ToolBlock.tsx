/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/ToolBlock.tsx
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: Claude Code 风格工具行渲染（loading / 成功 / 失败）
 * ======================================================
 */

import React, { memo } from 'react';
import { Box, Text } from '@smai-kit/smink';

import {
  ASSISTANT_BULLET,
  COMPLETION_ASTERISK,
  ICON_GUTTER_WIDTH,
} from './constants/figures.js';
import { theme } from './theme.js';

/** UI 显示的工具行信息（来自 Agent 的 tool_use / tool_result 事件） */
export interface ToolBlockInfo {
  /** 工具名（如 ReadFile） */
  toolName: string;
  /** 关键参数摘要（如 file_path 或 command） */
  argsSummary: string;
  /** 结果输出（结束后才有） */
  output?: string;
  /** 是否为错误 */
  isError?: boolean;
  /** 耗时（秒，结束后才有） */
  elapsed?: number;
  /** 是否仍在执行中 */
  loading?: boolean;
  /** 结果输出是否展开（默认 false 折叠，ctrl+o 切换）；loading 态忽略此字段 */
  expanded?: boolean;
}

/** 参数摘要最大长度 */
const ARGS_MAX_LENGTH = 80;

/** UI 显示的输出摘要最大长度 */
const OUTPUT_MAX_LENGTH = 500;

/**
 * 把工具调用参数对象格式化为单行摘要
 *
 * 优先取 command（Bash）/ file_path（ReadFile/WriteFile/EditFile）/
 * pattern（Glob/Grep），截断到 80 字符。
 *
 * @param args - 参数对象
 * @returns 参数摘要字符串
 */
export function formatArgs(args: Record<string, unknown>): string {
  const candidates = ['command', 'file_path', 'pattern'];
  for (const key of candidates) {
    const value = args[key];
    if (typeof value === 'string' && value !== '') {
      return truncate(value, ARGS_MAX_LENGTH);
    }
  }
  return '';
}

/**
 * 截断字符串到最大长度，超出加省略号
 * @param s - 原始字符串
 * @param maxLen - 最大长度
 * @returns 截断后的字符串
 */
function truncate(s: string, maxLen: number): string {
  if (s.length <= maxLen) {
    return s;
  }
  return s.slice(0, maxLen) + '…';
}

/**
 * 单个工具行渲染
 *
 * loading 态：`● ToolName args`（● 与助手圆点同列）
 * 结束态（默认折叠）：`✻ ToolName args (Ns)` 或 `✗ ToolName args (Ns)`（错误），
 *   不显示结果正文——结果默认折叠，按 ctrl+o 展开最近一回合后才显示。
 * 结束态（展开）：其下缩进一行 dim 色显示结果摘要（截断到 500 字符）。
 *
 * @param props - 组件属性
 * @returns React 元素
 */
function ToolBlockComponent({
  toolName,
  argsSummary,
  output,
  isError,
  elapsed,
  loading,
  expanded,
}: ToolBlockInfo): React.JSX.Element {
  // loading：品牌橙 ●（与助手圆点共用装订线列）
  if (loading) {
    return (
      <Box flexDirection="column" width="100%">
        <Box flexDirection="row" alignItems="flex-start" width="100%">
          <Box width={ICON_GUTTER_WIDTH} flexShrink={0}>
            <Text color={theme.assistantBullet}>{ASSISTANT_BULLET}</Text>
          </Box>
          <Box flexGrow={1} paddingRight={1}>
            <Text>
              {toolName}
              {argsSummary ? ` ${argsSummary}` : ''}
            </Text>
          </Box>
        </Box>
      </Box>
    );
  }

  // 结束态：成功用 ✻（dim），失败用 ✗（error 色）
  const icon = isError ? '✗' : COMPLETION_ASTERISK;
  const iconColor = isError ? theme.error : theme.dim;
  const elapsedText = elapsed !== undefined ? ` (${elapsed}s)` : '';

  return (
    <Box flexDirection="column" width="100%">
      <Box flexDirection="row" alignItems="flex-start" width="100%">
        <Box width={ICON_GUTTER_WIDTH} flexShrink={0}>
          <Text color={iconColor}>{icon}</Text>
        </Box>
        <Box flexGrow={1} paddingRight={1}>
          <Text color={isError ? theme.error : undefined}>
            {`${toolName}${argsSummary ? ` ${argsSummary}` : ''}${elapsedText}`}
          </Text>
        </Box>
      </Box>
      {/* 结果正文：仅展开时显示（默认折叠，ctrl+o 切换） */}
      {expanded && output && (
        <Box flexDirection="row" width="100%">
          <Box width={ICON_GUTTER_WIDTH} flexShrink={0} />
          <Box flexGrow={1} paddingRight={1}>
            <Text color={theme.dim}>{truncate(output, OUTPUT_MAX_LENGTH)}</Text>
          </Box>
        </Box>
      )}
    </Box>
  );
}

/** 工具行（记忆化） */
export const ToolBlock = memo(ToolBlockComponent);
