/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useInputBuffer.ts
 * Author     : sumu
 * Date       : 2026/12/19
 * Version    : 0.0.0
 * Description: 输入框缓冲区 Hook——文本值与光标位置统一管理
 *
 *              内部用 ref 同步持有最新状态，方法可直接读取 ref 计算新值
 *              并同步返回（供命令建议刷新用），避免同一批次连续按键下
 *              闭包读取到过期的 state。
 * ======================================================
 */

import { useCallback, useRef, useState } from 'react';

import {
  deleteBefore as deleteBeforePure,
  insertText,
  moveCursor as moveCursorPure,
  setBufferValue,
  type InputBufferState,
} from '../utils/input-buffer.js';

/** useInputBuffer 对外暴露的能力集 */
export interface InputBufferApi {
  /** 当前输入文本 */
  readonly value: string;
  /** 当前光标位置（按码点计数） */
  readonly cursor: number;
  /** 整体替换/变换输入值（光标移到末尾，兼容旧 setInput 用法） */
  setValue(updater: string | ((prev: string) => string)): void;
  /**
   * 在光标处插入文本
   * @param text - 待插入文本
   * @returns 插入后的完整输入值
   */
  insert(text: string): string;
  /**
   * 删除光标前一个字符
   * @returns 删除后的完整输入值
   */
  deleteBefore(): string;
  /**
   * 移动光标（按码点，自动裁剪到边界）
   * @param delta - 位移（负数向左，正数向右）
   */
  moveCursor(delta: number): void;
  /** 清空输入并把光标归零 */
  clear(): void;
}

/**
 * 输入框缓冲区 Hook
 * @returns 输入缓冲区能力集
 */
export function useInputBuffer(): InputBufferApi {
  const [state, setState] = useState<InputBufferState>({ value: '', cursor: 0 });
  // 与 state 同步的最新值（方法内同步读取，避免闭包过期）
  const stateRef = useRef<InputBufferState>(state);

  /** 提交新状态：同步更新 ref 并触发重渲染 */
  const commit = useCallback((next: InputBufferState): void => {
    stateRef.current = next;
    setState(next);
  }, []);

  /** 整体替换/变换输入值（光标移到末尾） */
  const setValue = useCallback(
    (updater: string | ((prev: string) => string)): void => {
      const prev = stateRef.current.value;
      const nextValue = typeof updater === 'function' ? updater(prev) : updater;
      commit(setBufferValue(nextValue));
    },
    [commit],
  );

  /** 光标处插入文本，返回新值 */
  const insert = useCallback(
    (text: string): string => {
      const next = insertText(stateRef.current, text);
      if (next.value !== stateRef.current.value || next.cursor !== stateRef.current.cursor) {
        commit(next);
      }
      return next.value;
    },
    [commit],
  );

  /** 删除光标前一个字符，返回新值 */
  const deleteBefore = useCallback((): string => {
    const next = deleteBeforePure(stateRef.current);
    if (next !== stateRef.current) {
      commit(next);
    }
    return next.value;
  }, [commit]);

  /** 水平移动光标 */
  const moveCursor = useCallback(
    (delta: number): void => {
      const next = moveCursorPure(stateRef.current, delta);
      if (next !== stateRef.current) {
        commit(next);
      }
    },
    [commit],
  );

  /** 清空输入 */
  const clear = useCallback((): void => {
    commit({ value: '', cursor: 0 });
  }, [commit]);

  // 渲染期间保证 ref 与 state 一致（外部状态更新后）
  stateRef.current = state;

  return {
    get value(): string {
      return state.value;
    },
    get cursor(): number {
      return state.cursor;
    },
    setValue,
    insert,
    deleteBefore,
    moveCursor,
    clear,
  };
}
