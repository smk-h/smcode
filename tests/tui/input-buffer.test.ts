/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tui/input-buffer.test.ts
 * Author     : sumu
 * Date       : 2026/12/19
 * Version    : 0.0.0
 * Description: 输入框缓冲区纯函数单测（插入/删除/光标移动/emoji）
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import {
  clampCursor,
  deleteBefore,
  insertText,
  moveCursor,
  setBufferValue,
} from '../../src/tui/utils/input-buffer.js';

describe('input-buffer 纯函数', () => {
  it('insertText：光标在末尾时追加', () => {
    const next = insertText({ value: 'abc', cursor: 3 }, 'd');
    expect(next).toEqual({ value: 'abcd', cursor: 4 });
  });

  it('insertText：光标在中间时插入并移动光标', () => {
    const next = insertText({ value: 'ac', cursor: 1 }, 'b');
    expect(next).toEqual({ value: 'abc', cursor: 2 });
  });

  it('insertText：支持多码点文本（IME 词组）', () => {
    const next = insertText({ value: '你好', cursor: 1 }, '世界');
    expect(next).toEqual({ value: '你世界好', cursor: 3 });
  });

  it('insertText：emoji 代理对按码点插入不拆断', () => {
    const next = insertText({ value: 'a😀b', cursor: 1 }, 'x');
    expect(next).toEqual({ value: 'ax😀b', cursor: 2 });
  });

  it('deleteBefore：删除光标前一个字符', () => {
    const next = deleteBefore({ value: 'abc', cursor: 2 });
    expect(next).toEqual({ value: 'ac', cursor: 1 });
  });

  it('deleteBefore：光标在 0 时原样返回', () => {
    const state = { value: 'abc', cursor: 0 };
    const next = deleteBefore(state);
    expect(next).toEqual({ value: 'abc', cursor: 0 });
  });

  it('moveCursor：左右移动并裁剪到边界', () => {
    const state = { value: 'abc', cursor: 1 };
    expect(moveCursor(state, -1)).toEqual({ value: 'abc', cursor: 0 });
    expect(moveCursor(state, -5)).toEqual({ value: 'abc', cursor: 0 });
    expect(moveCursor(state, 5)).toEqual({ value: 'abc', cursor: 3 });
  });

  it('clampCursor：非法值归零或裁剪', () => {
    expect(clampCursor('abc', -1)).toBe(0);
    expect(clampCursor('abc', Number.NaN)).toBe(0);
    expect(clampCursor('abc', 99)).toBe(3);
  });

  it('setBufferValue：光标置于末尾（按码点计）', () => {
    expect(setBufferValue('/clear ')).toEqual({ value: '/clear ', cursor: 7 });
    expect(setBufferValue('😀')).toEqual({ value: '😀', cursor: 1 });
    expect(setBufferValue('')).toEqual({ value: '', cursor: 0 });
  });
});
