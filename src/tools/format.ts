/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/format.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 工具调用参数 → 可读摘要的展示适配器
 * ======================================================
 */

/** 参数摘要最大长度 */
export const ARGS_MAX_LENGTH = 80;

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
