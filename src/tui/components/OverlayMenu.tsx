/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/OverlayMenu.tsx
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 通用双列选择菜单组件（严格对齐 Claude Code /model 菜单视觉）
 *              视觉元素：行号索引 + ❯焦点指针 + ✓已选对勾 + success/suggestion
 *              双色 + 动态对齐双列 + ↑↓滚动箭头
 * ======================================================
 */

import React, { useContext, useState } from 'react';
import { Box, Text, useInput, TerminalSizeContext } from '@smai-kit/smink';

import {
  ARROW_DOWN,
  ARROW_UP,
  CHECKMARK,
  USER_POINTER,
} from '../constants/figures.js';
import { theme } from '../theme.js';
import {
  getScrollWindow,
  measureTextWidth,
  truncateToWidth,
} from '../utils/menu.js';

/** 菜单单行最多同时显示的条目数 */
const MAX_VISIBLE = 5;

/** 菜单条目（双列：label + description） */
export interface MenuItem {
  /** 唯一键（用于 React key；对 models 命令即 model value，对 providers 命令即 provider name） */
  key: string;
  /** 左列：主显示文本 */
  label: string;
  /** 右列：辅助描述（可空） */
  description?: string;
}

/** OverlayMenu 组件属性 */
export interface OverlayMenuProps {
  /** 标题（如 "选择 Model"） */
  title: string;
  /** 顶部 dim 提示语（标题下方一行） */
  hint?: string;
  /** 菜单条目 */
  items: MenuItem[];
  /** 初始焦点项索引（光标起始位置，默认 0） */
  initialFocusedIndex?: number;
  /** 当前已生效项的 key（用于显示 ✓ 选中标记 + success 色）；缺省则无项标记为已选 */
  selectedKey?: string;
  /** 确认回调（传获焦项，即光标所在项） */
  onSelect: (item: MenuItem, index: number) => void;
  /** 取消回调（Esc / Ctrl+C） */
  onCancel: () => void;
}

/**
 * 按当前可见项的最长前缀段计算左列对齐宽度
 *
 * 前缀段 = 指针+间距(2) + 行号 padEnd 宽度 + label 显示宽度 + 对勾宽度(已选 2，否则 0)
 * @param visibleItems - 可见项数组
 * @param maxIndexWidth - 行号位数
 * @param selectedKey - 当前已选 key
 * @returns 所有可见项的最大前缀段宽度
 */
function computeMaxLabelWidth(
  visibleItems: readonly MenuItem[],
  maxIndexWidth: number,
  selectedKey: string | undefined,
): number {
  const indexWidth = maxIndexWidth + 2; // 行号 padEnd 宽度
  return Math.max(
    ...visibleItems.map((item) => {
      const checkmarkWidth = item.key === selectedKey ? 2 : 0;
      return 2 + indexWidth + measureTextWidth(item.label) + checkmarkWidth;
    }),
  );
}

/**
 * 通用双列选择菜单
 *
 * 视觉对齐 Claude Code /model 菜单：
 * - 获焦行：❯ 指针（suggestion 色）
 * - 已选行：✓ 对勾（success 色）+ label success 色
 * - 行号索引：`1.`/`2.` dim 色，按总项数位数对齐
 * - 双列：左列 label + 右列 description，按最长前缀段动态对齐
 * - 滚动：可见窗口顶部/底部项用 ↑/↓ 替代指针位
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function OverlayMenu({
  title,
  hint,
  items,
  initialFocusedIndex,
  selectedKey,
  onSelect,
  onCancel,
}: OverlayMenuProps): React.JSX.Element {
  const { columns } = useContext(TerminalSizeContext);
  const [focusedIndex, setFocusedIndex] = useState(initialFocusedIndex ?? 0);

  useInput((input, key) => {
    if (key.upArrow) {
      setFocusedIndex((prev) => (prev <= 0 ? items.length - 1 : prev - 1));
      return;
    }

    if (key.downArrow) {
      setFocusedIndex((prev) => (prev >= items.length - 1 ? 0 : prev + 1));
      return;
    }

    if (key.return) {
      const focused = items[focusedIndex];
      if (focused) {
        onSelect(focused, focusedIndex);
      }
      return;
    }

    // Esc 或 Ctrl+C 取消（不退出程序，交由外层 onCancel 处理）
    if (key.escape || (key.ctrl && input === 'c')) {
      onCancel();
    }
  });

  // 行号位数（总项数的位数），用于序号 padEnd 对齐
  const maxIndexWidth = String(items.length).length;
  // 滚动窗口（焦点居中）
  const { startIndex, endIndex } = getScrollWindow(
    focusedIndex,
    items.length,
    MAX_VISIBLE,
  );
  const visibleItems = items.slice(startIndex, endIndex);
  // 左列动态对齐宽度
  const maxLabelWidth = computeMaxLabelWidth(visibleItems, maxIndexWidth, selectedKey);
  // 描述列可用宽度
  const descWidth = Math.max(0, columns - maxLabelWidth - 2);
  // 是否还有更多项在窗口外（用于显示滚动箭头）
  const areMoreAbove = startIndex > 0;
  const areMoreBelow = endIndex < items.length;

  return (
    <Box flexDirection="column" paddingX={1}>
      {/* 标题 + 提示 */}
      <Box marginBottom={1} flexDirection="column">
        <Text color={theme.primary} bold>{title}</Text>
        {hint ? <Text color={theme.dim}>{hint}</Text> : null}
      </Box>

      {/* 菜单条目 */}
      {visibleItems.map((item, i) => {
        const absoluteIndex = startIndex + i;
        const isFocused = absoluteIndex === focusedIndex;
        const isSelected = item.key === selectedKey;
        const isFirstVisible = absoluteIndex === startIndex;
        const isLastVisible = absoluteIndex === endIndex - 1;

        // 当前项的前缀段宽度（用于计算对齐填充空格数）
        const indexWidth = maxIndexWidth + 2;
        const checkmarkWidth = isSelected ? 2 : 0;
        const currentPrefixWidth = 2 + indexWidth
          + measureTextWidth(item.label) + checkmarkWidth;
        const padding = Math.max(0, maxLabelWidth - currentPrefixWidth);

        // 行号文本（从 1 开始，padEnd 对齐）
        const indexText = `${absoluteIndex + 1}.`.padEnd(maxIndexWidth + 2);

        // 项颜色：已选优先 success，其次焦点 suggestion，其余默认
        const itemColor = isSelected
          ? theme.success
          : isFocused
            ? theme.suggestion
            : undefined;

        // 描述列颜色：已选/焦点跟随主色，其余 dim
        const descColor = isSelected
          ? theme.success
          : isFocused
            ? theme.suggestion
            : theme.dim;

        const truncatedDesc = item.description
          ? truncateToWidth(item.description.replace(/\s+/g, ' '), descWidth)
          : '';

        return (
          <Box key={item.key} flexDirection="row">
            {/* 指针列：焦点 ❯ / 顶部 ↑ / 底部 ↓ / 空格 */}
            <Box width={1}>
              {isFocused ? (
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
            {/* 行号 + label + 对勾 + 对齐填充 */}
            <Text color={theme.dim}>{indexText}</Text>
            <Text color={itemColor}>{item.label}</Text>
            {isSelected ? (
              <Text color={theme.success}> {CHECKMARK}</Text>
            ) : null}
            {padding > 0 ? <Text>{' '.repeat(padding)}</Text> : null}
            {/* 描述列 */}
            <Box flexGrow={1} marginLeft={2}>
              <Text color={descColor}>{truncatedDesc}</Text>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
