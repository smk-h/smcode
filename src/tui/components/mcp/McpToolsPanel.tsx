/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/mcp/McpToolsPanel.tsx
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: ch17 /mcp 三级面板——某 server 的工具列表
 *              优化：工具多时按 MAX_VISIBLE 滚动窗口展示 + ↑/↓ 箭头
 * ======================================================
 */

import React from 'react';
import { Box, Text, useInput } from '@smai-kit/smink';

import { ARROW_DOWN, ARROW_UP, USER_POINTER } from '../../constants/figures.js';
import { theme } from '../../theme.js';
import type { McpServerEntry } from '../../../mcp/types.js';
import { getScrollWindow } from '../../utils/menu.js';

/** 描述压成一行后的最大保留长度（超长截断加省略号） */
const DESC_MAX_WIDTH = 80;

/** 工具列表单页最多同时显示的条目数（超出走滚动窗口） */
const MAX_VISIBLE = 5;

/**
 * 把远端工具的多行/多段落 description 压成单行摘要
 *
 * MCP server 常把使用说明写成多段带换行的长文本，直接拼进列表会刷屏。
 * 这里折叠所有空白为单空格，再按 DESC_MAX_WIDTH 截断加省略号。
 * @param raw - 远端原始描述（可能含 \n / 多段）
 * @returns 单行摘要（可能为空串）
 */
function summarizeDescription(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (collapsed === '') {
    return '';
  }
  if (collapsed.length <= DESC_MAX_WIDTH) {
    return collapsed;
  }
  return collapsed.slice(0, DESC_MAX_WIDTH - 1) + '…';
}

/** McpToolsPanel 组件属性 */
export interface McpToolsPanelProps {
  /** 目标 server 视图（取 name 与 tools） */
  server: McpServerEntry;
  /** 当前选中的工具索引 */
  selectedIndex: number;
  /** 上下移动选中（-1/+1，hook 负责循环） */
  onMove: (delta: number) => void;
  /** 确认进入四级（传工具索引） */
  onSelect: (toolIndex: number) => void;
  /** 返回二级 server 菜单（Esc） */
  onBack: () => void;
}

/**
 * 三级面板：工具列表
 *
 * 顶部标题「Tools for <name>」+ 副标题「N tools」；
 * 每项工具净化名 + dim 描述摘要；空列表显示「No tools available」。
 * 工具数超过 MAX_VISIBLE 时按选中项居中取滚动窗口，窗口上方/下方显示 ↑/↓。
 * 键盘：↑↓ 循环、Enter 进入四级、Esc 返回二级。
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function McpToolsPanel({
  server,
  selectedIndex,
  onMove,
  onSelect,
  onBack,
}: McpToolsPanelProps): React.JSX.Element {
  useInput((input, key) => {
    if (key.upArrow) {
      onMove(-1);
      return;
    }
    if (key.downArrow) {
      onMove(1);
      return;
    }
    if (key.return) {
      onSelect(selectedIndex);
      return;
    }
    if (key.escape || (key.ctrl && input === 'c')) {
      onBack();
    }
  });

  const toolCount = server.tools.length;
  // 滚动窗口（选中项居中），仅渲染窗口内条目
  const { startIndex, endIndex } = getScrollWindow(
    selectedIndex,
    toolCount,
    MAX_VISIBLE,
  );
  const visibleTools = server.tools.slice(startIndex, endIndex);
  const areMoreAbove = startIndex > 0;
  const areMoreBelow = endIndex < toolCount;

  return (
    <Box flexDirection="column">
      {/* 标题 + 副标题 */}
      <Box marginBottom={1} flexDirection="column">
        <Text color={theme.primary} bold>Tools for {server.name}</Text>
        <Text color={theme.dim}>
          {toolCount} {toolCount === 1 ? 'tool' : 'tools'}
        </Text>
      </Box>

      {/* 工具列表 / 空态 */}
      {toolCount === 0 ? (
        <Text color={theme.dim}>No tools available</Text>
      ) : (
        visibleTools.map((tool, i) => {
          const absoluteIndex = startIndex + i;
          const isSelected = absoluteIndex === selectedIndex;
          const isFirstVisible = absoluteIndex === startIndex;
          const isLastVisible = absoluteIndex === endIndex - 1;
          const desc = summarizeDescription(tool.description);
          return (
            <Box key={tool.fullName} flexDirection="column">
              <Box>
                {/* 指针列：选中 ❯ / 窗口顶部 ↑ / 窗口底部 ↓ / 空格 */}
                <Box width={1}>
                  {isSelected ? (
                    <Text color={theme.suggestion}>{USER_POINTER}</Text>
                  ) : isFirstVisible && areMoreAbove ? (
                    <Text color={theme.dim}>{ARROW_UP}</Text>
                  ) : isLastVisible && areMoreBelow ? (
                    <Text color={theme.dim}>{ARROW_DOWN}</Text>
                  ) : (
                    <Text> </Text>
                  )}
                </Box>
                <Text> </Text>
                <Text color={isSelected ? theme.suggestion : undefined}>
                  {tool.displayName}
                </Text>
                {desc !== '' && (
                  <Text color={isSelected ? undefined : theme.dim}> — {desc}</Text>
                )}
              </Box>
            </Box>
          );
        })
      )}

      {/* 键盘提示行 */}
      <Box marginTop={1} paddingX={1}>
        <Text color={theme.dim} italic>
          ↑↓ navigate · Enter select · Esc back
        </Text>
      </Box>
    </Box>
  );
}
