/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/AssistantMessage.tsx
 * Author     : sumu
 * Date       : 2026/07/01
 * Version    : 0.0.0
 * Description: 助手消息（思考过程 + ● 圆点 + 内容，对齐 Claude Code）
 * ======================================================
 */

import React, { memo } from 'react';
import { Box, Text } from '@smai-kit/smink';

import {
  ASSISTANT_BULLET,
  COMPLETION_ASTERISK,
  ICON_GUTTER_WIDTH,
} from '../constants/figures.js';
import { theme } from '../theme.js';
import { ThinkingIndicator, type ThinkingIndicatorProps } from './ThinkingIndicator.js';

/** AssistantMessage 组件属性 */
export interface AssistantMessageProps {
  /** 助手回复正文 */
  content: string;
  /** 思考过程文本（可选） */
  thinking?: string;
  /** 思考是否展开 */
  expanded?: boolean;
  /** 切换思考展开/折叠的回调 */
  onToggleThinking?: () => void;
  /** 是否仍在流式接收中 */
  streaming?: boolean;
  /** 完成态文本（轮次结束时，如 "Brewed for 7s"） */
  completionText?: string;
  /** 思考耗时（秒），用于折叠态「Thinking/Thought for Xs」展示 */
  thinkingElapsedSeconds?: number;
}

/**
 * 对正文做基础 Markdown 格化（列表前加 -、代码块反引号包裹并换行）
 * @param content - 原始正文
 * @returns 行数组
 */
function formatContent(content: string): readonly string[] {
  if (!content) {
    return [];
  }
  return content.split('\n');
}

/**
 * 助手消息组件
 *
 * 若存在 thinking，先在顶部独立渲染一行 ThinkingIndicator（顶格、与下方
 * ● 圆点左对齐，思考行前不重复 ●）。其下是 ● 圆点行（2 字符边沟）+ 内容区。
 * 轮次结束时由 completionText 渲染完成态行（✻ 前缀，与 ❯/● 同列）。
 *
 * 渲染规则：
 * - 无正文、非流式、无思考 → 整个组件返回 null（不渲染空白圆点）
 * - 仅有思考、无正文、非流式 → 只渲染思考指示器，不画 ● 圆点行
 *   （多轮工具调用中，模型先思考再直接调工具的轮次会留下空白圆点）
 * - 有正文或流式中 → 渲染 ● 圆点行
 * - 思考展示策略（对齐 Claude Code）：思考进行中折叠态显示
 *   「Thinking for Xs…」+ 末行预览（└ 前缀）；正文开始输出后自动收为单行
 *   「Thought for Xs」；按 ctrl+o（expanded=true）可展开完整思考文本
 *
 * @param props - 组件属性
 * @returns React 元素
 */
function AssistantMessageComponent({
  content,
  thinking,
  expanded,
  onToggleThinking,
  streaming,
  completionText,
  thinkingElapsedSeconds,
}: AssistantMessageProps): React.JSX.Element | null {
  const hasThinking = thinking !== undefined && thinking.length > 0;
  const hasContent = content.trim().length > 0;
  // 思考进行中：仍在流式接收、尚未输出正文——折叠态展示「Thinking for Xs…」+ 末行预览
  const thinkingInProgress = streaming === true && !hasContent && hasThinking;
  const indicatorProps: ThinkingIndicatorProps | null =
    hasThinking && onToggleThinking
      ? {
          elapsedSeconds: thinkingElapsedSeconds ?? 0,
          expanded: expanded ?? false,
          thinking,
          thinkingInProgress,
          onToggle: onToggleThinking,
        }
      : null;

  // 无正文、非流式、无思考时整个组件不渲染——避免留下只有 ● 圆点的空行
  // （多轮工具调用中，模型直接请求工具不说话的轮次会产出这样的空段）
  if (!hasContent && !streaming && !indicatorProps) {
    return null;
  }

  // ● 圆点行仅在「有正文」或「流式接收中」时渲染——仅有思考而无正文时
  // 只显示思考指示器，不画空圆点行（避免思考后紧跟工具行的轮次留下空白圆点）
  const showBulletRow = hasContent || streaming;

  return (
    <Box flexDirection="column" width="100%">
      {/* 思考指示器：独立成行，渲染在 ● 圆点行之前 */}
      {indicatorProps && <ThinkingIndicator {...indicatorProps} />}

      {/* ● 圆点行：2 字符边沟 + 内容区（无正文且非流式时不渲染） */}
      {showBulletRow && (
        <Box
          flexDirection="row"
          alignItems="flex-start"
          width="100%"
          marginTop={indicatorProps ? 1 : 0}
        >
          <Box width={ICON_GUTTER_WIDTH} flexShrink={0}>
            <Text color={theme.assistantBullet}>{ASSISTANT_BULLET}</Text>
          </Box>
          <Box flexDirection="column" flexGrow={1} paddingRight={1}>
            {hasContent ? (
              formatContent(content).map((line, index) => (
                <Text key={index}>{line}</Text>
              ))
            ) : streaming ? (
              <Text color={theme.dim}>...</Text>
            ) : null}
          </Box>
        </Box>
      )}

      {/* 完成态行：✻ 前缀与 ❯/● 同列，与上方正文留一行空行 */}
      {completionText && (
        <Box
          flexDirection="row"
          alignItems="flex-start"
          width="100%"
          marginTop={hasContent || indicatorProps ? 1 : 0}
        >
          <Box width={ICON_GUTTER_WIDTH} flexShrink={0}>
            <Text color={theme.dim}>{COMPLETION_ASTERISK}</Text>
          </Box>
          <Text color={theme.dim}>{completionText}</Text>
        </Box>
      )}
    </Box>
  );
}

/** 助手消息（记忆化） */
export const AssistantMessage = memo(AssistantMessageComponent);
