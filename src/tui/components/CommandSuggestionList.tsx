/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/CommandSuggestionList.tsx
 * Author     : sumu
 * Date       : 2026/07/03
 * Version    : 0.0.0
 * Description: 斜杠命令建议菜单（双列 + 整行染色，对齐 Claude Code 原版风格）
 * ======================================================
 */

import React, { useContext } from 'react';
import { Box, TerminalSizeContext, Text } from '@smai-kit/smink';

import type { CommandSuggestion } from '../../commands/types.js';
import { theme } from '../theme.js';

/** 菜单最多同时显示的条目数（对齐 Claude Code OVERLAY_MAX_ITEMS） */
const MAX_VISIBLE = 5;

/**
 * 按显示宽度截断字符串（中文字符占 2 列近似处理）
 *
 * 终端列宽计算下，超出部分直接截断（不补省略号，保持与 Claude Code 一致的截断风格）。
 * @param text - 原始文本
 * @param maxWidth - 最大显示宽度（列数）
 * @returns 截断后的文本
 */
function truncateToWidth(text: string, maxWidth: number): string {
  if (maxWidth <= 0) {
    return '';
  }
  let width = 0;
  let result = '';
  for (const char of text) {
    // 简易宽度估算：CJK/全角字符约占 2 列，其余占 1 列
    const charWidth = char.charCodeAt(0) > 0x1100 ? 2 : 1;
    if (width + charWidth > maxWidth) {
      break;
    }
    width += charWidth;
    result += char;
  }
  return result;
}

/**
 * 命令建议菜单组件
 *
 * 渲染规则（对齐 spec F6 + Claude Code 原版）：
 * - 选中行：命令名 + 描述整行用 suggestion 蓝紫色染色 + 加粗
 * - 非选中行：命令名 + 描述用 dim 暗淡色
 * - 左列命令名固定宽度（终端宽度 40%，对齐 Claude Code maxNameWidth）
 * - 右列描述在剩余宽度内截断
 * - 命中别名时名称后追加 " (别名)"
 * - 超过 MAX_VISIBLE 条时按选中项居中滚动窗口
 * - 无匹配且有查询词时显示 "No commands match" 提示
 * - 不做字符级命中高亮（命令名完整显示）
 */
export function CommandSuggestionList(props: {
  /** 建议列表 */
  suggestions: CommandSuggestion[];
  /** 当前选中项索引（-1 表示无选中） */
  selectedIndex: number;
  /** 当前查询词（仅用于无匹配提示展示，不用于字符高亮） */
  query: string;
}): React.JSX.Element | null {
  const { suggestions, selectedIndex, query } = props;
  const { columns } = useContext(TerminalSizeContext);

  // 无匹配且有查询词 → 显示 "No commands match" 提示（分隔由输入框 borderBottom 统一承担）
  if (suggestions.length === 0) {
    if (query.length > 0) {
      return (
        <Box paddingX={2}>
          <Text color={theme.dim}>
            {'No commands match '}
            <Text color={theme.suggestion}>{`"/${query}"`}</Text>
          </Text>
        </Box>
      );
    }
    return null;
  }

  // 左列命令名宽度：终端宽度的 40%，上限 30 列（对齐 Claude Code maxNameWidth 思路）
  const commandColWidth = Math.min(30, Math.max(12, Math.floor(columns * 0.4)));
  // 右列描述宽度：终端宽度 - 命令名列 - 边沟(2) - 间距(2)
  const descWidth = Math.max(0, columns - commandColWidth - 4);

  // 滚动窗口：选中项居中（对齐 Claude Code startIndex/endIndex 计算）
  const startIndex = Math.max(
    0,
    Math.min(
      selectedIndex - Math.floor(MAX_VISIBLE / 2),
      suggestions.length - MAX_VISIBLE,
    ),
  );
  const endIndex = Math.min(startIndex + MAX_VISIBLE, suggestions.length);
  const visibleSuggestions = suggestions.slice(startIndex, endIndex);

  return (
    <Box flexDirection="column" paddingX={1}>
      {visibleSuggestions.map((suggestion, i) => {
        const absoluteIndex = startIndex + i;
        const isSelected = absoluteIndex === selectedIndex;
        const { command, matchedAlias } = suggestion;
        const aliasText = matchedAlias ? ` (${matchedAlias})` : '';
        const displayName = `/${command.name}${aliasText}`;
        const truncatedName = truncateToWidth(displayName, commandColWidth);
        const paddedName = truncatedName + ' '.repeat(Math.max(0, commandColWidth - truncateToWidth(displayName, commandColWidth).length));

        const truncatedDesc = command.description
          ? truncateToWidth(command.description.replace(/\s+/g, ' '), descWidth)
          : '';

        return (
          <Box key={command.name} flexDirection="row">
            {/* 左列：命令名（固定宽度）— 选中时整行高亮 */}
            <Box width={commandColWidth}>
              <Text
                color={isSelected ? theme.suggestion : theme.dim}
                bold={isSelected}
              >
                {paddedName}
              </Text>
            </Box>
            {/* 右列：描述 — 选中时同样高亮 */}
            <Text
              color={isSelected ? theme.suggestion : theme.dim}
              bold={isSelected}
            >
              {truncatedDesc}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}
