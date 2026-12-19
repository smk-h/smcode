/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/utils/input-buffer.ts
 * Author     : sumu
 * Date       : 2026/12/19
 * Version    : 0.0.0
 * Description: 输入框缓冲区纯函数——按光标位置插入/删除/移动光标
 *
 *              光标索引按 Unicode 码点（Array.from）计数，避免把 emoji 等
 *              代理对从中间截断；所有函数纯函数，返回新状态不改入参。
 * ======================================================
 */

/** 输入框缓冲区状态 */
export interface InputBufferState {
  /** 当前输入文本 */
  readonly value: string;
  /** 光标位置（0..码点长度，位于该索引的字符之前） */
  readonly cursor: number;
}

/**
 * 把光标裁剪到合法范围 [0, 码点数]
 * @param value - 输入文本
 * @param cursor - 光标位置
 * @returns 裁剪后的光标位置
 */
export function clampCursor(value: string, cursor: number): number {
  const length = Array.from(value).length;
  if (!Number.isFinite(cursor) || cursor < 0) {
    return 0;
  }
  return cursor > length ? length : Math.floor(cursor);
}

/**
 * 在光标处插入文本，光标移动到插入文本之后
 * @param state - 当前缓冲状态
 * @param text - 待插入文本
 * @returns 新缓冲状态
 */
export function insertText(
  state: InputBufferState,
  text: string,
): InputBufferState {
  const chars = Array.from(state.value);
  const cursor = clampCursor(state.value, state.cursor);
  const inserted = Array.from(text);
  chars.splice(cursor, 0, ...inserted);
  return { value: chars.join(''), cursor: cursor + inserted.length };
}

/**
 * 删除光标前一个字符（光标左移一位）
 * @param state - 当前缓冲状态
 * @returns 新缓冲状态（光标在 0 时原样返回）
 */
export function deleteBefore(state: InputBufferState): InputBufferState {
  const chars = Array.from(state.value);
  const cursor = clampCursor(state.value, state.cursor);
  if (cursor <= 0) {
    return { value: state.value, cursor: 0 };
  }
  chars.splice(cursor - 1, 1);
  return { value: chars.join(''), cursor: cursor - 1 };
}

/**
 * 水平移动光标（按码点，自动裁剪到边界）
 * @param state - 当前缓冲状态
 * @param delta - 位移（负数向左，正数向右）
 * @returns 新缓冲状态
 */
export function moveCursor(
  state: InputBufferState,
  delta: number,
): InputBufferState {
  const cursor = clampCursor(state.value, state.cursor + delta);
  if (cursor === state.cursor) {
    return state;
  }
  return { value: state.value, cursor };
}

/**
 * 把输入值整体替换为 text，并把光标置于末尾
 * @param text - 新的输入文本
 * @returns 新缓冲状态
 */
export function setBufferValue(text: string): InputBufferState {
  return { value: text, cursor: Array.from(text).length };
}
