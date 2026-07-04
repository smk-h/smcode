/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/utils/menu.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 菜单共用工具——文本宽度估算、滚动窗口、左列宽度计算
 * ======================================================
 */

/**
 * 估算字符串在终端的显示宽度（CJK/全角字符约占 2 列，其余 1 列）
 *
 * 用于双列菜单的左列对齐计算。与 truncateToWidth 一致的近似策略。
 * @param text - 原始文本
 * @returns 估算的显示列数
 */
export function measureTextWidth(text: string): number {
  return [...text].reduce(
    (width, char) => width + (char.charCodeAt(0) > 0x1100 ? 2 : 1),
    0,
  );
}

/**
 * 按显示宽度截断字符串（中文字符占 2 列近似处理）
 *
 * 终端列宽计算下，超出部分直接截断（不补省略号，保持与 Claude Code 一致的截断风格）。
 * @param text - 原始文本
 * @param maxWidth - 最大显示宽度（列数）
 * @returns 截断后的文本
 */
export function truncateToWidth(text: string, maxWidth: number): string {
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
 * 计算选中项居中的滚动窗口
 *
 * 当条目数超过最大可见数时，以 selectedIndex 为中心取一个窗口；
 * 保证窗口不越界（startIndex >= 0，endIndex <= total）。
 * @param selectedIndex - 当前焦点项索引
 * @param total - 总条目数
 * @param maxVisible - 最大可见条目数
 * @returns 滚动窗口的起止索引（含 startIndex，不含 endIndex）
 */
export function getScrollWindow(
  selectedIndex: number,
  total: number,
  maxVisible: number,
): { startIndex: number; endIndex: number } {
  const startIndex = Math.max(
    0,
    Math.min(
      selectedIndex - Math.floor(maxVisible / 2),
      total - maxVisible,
    ),
  );
  const endIndex = Math.min(startIndex + maxVisible, total);
  return { startIndex, endIndex };
}

/**
 * 计算命令建议菜单左列（命令名）的固定宽度
 *
 * 取终端宽度的 40%，下限 12 列、上限 30 列（对齐 Claude Code maxNameWidth 思路）。
 * @param columns - 终端总列数
 * @returns 左列宽度
 */
export function getCommandColWidth(columns: number): number {
  return Math.min(30, Math.max(12, Math.floor(columns * 0.4)));
}
