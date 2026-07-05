/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/keybindings/KeybindingProvider.tsx
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: keybinding React 集成层——Provider 组件与 useKeybinding hook
 *
 *              Provider 持有绑定表、chord 状态、激活上下文集合、handler 注册表，
 *              用全局 useInput 拦截按键 → resolveKey 解析 → 分发到对应 handler。
 *              子组件用 useKeybinding(action, handler) 注册 handler。
 * ======================================================
 */

import { createContext, useContext, useEffect, useRef } from 'react';
import type { Key } from '@smai-kit/smink';
import { useInput } from '@smai-kit/smink';

import { DEFAULT_BINDINGS } from './defaultBindings.js';
import { CHORD_TIMEOUT_MS, resolveKey } from './resolver.js';
import type { ChordState, KeybindingBlock } from './types.js';

/** action handler 注册项 */
interface HandlerEntry {
  /** 按键匹配到 action 时调用 */
  readonly handler: (input: string, key: Key) => void;
  /** 该 handler 所属上下文（用于 match 时过滤） */
  readonly context: string;
}

/** Provider 通过 Context 下发的内部状态集 */
interface KeybindingContextValue {
  /** 绑定表（默认 DEFAULT_BINDINGS，未来可扩展为外部传入） */
  readonly bindingsRef: React.RefObject<readonly KeybindingBlock[]>;
  /** chord 状态（pending 序列 + 超时 timer） */
  readonly chordStateRef: React.RefObject<ChordState>;
  readonly chordTimeoutRef: React.RefObject<ReturnType<typeof setTimeout> | null>;
  /** 激活的上下文集合（组件 mount/unmount 时增删） */
  readonly activeContextsRef: React.RefObject<Set<string>>;
  /** handler 注册表：action → handler 集合 */
  readonly handlerRegistryRef: React.RefObject<Map<string, Set<HandlerEntry>>>;
}

/** @internal 默认值仅用于 createContext 必填参数；Provider 包裹后不会用到 */
const KeybindingContext = createContext<KeybindingContextValue | null>(null);

/**
 * keybinding Provider 组件
 *
 * 持有引擎全部可变状态（用 ref，不触发重渲染），在根节点包裹一次。
 * 内部用全局 useInput 拦截所有按键，按 resolveKey 结果分发。
 * @param props - children 为子组件树
 * @returns Provider 元素
 */
export function KeybindingProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const bindingsRef = useRef<readonly KeybindingBlock[]>(DEFAULT_BINDINGS);
  const chordStateRef = useRef<ChordState>({ pending: null });
  const chordTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeContextsRef = useRef<Set<string>>(new Set());
  const handlerRegistryRef = useRef<Map<string, Set<HandlerEntry>>>(
    new Map(),
  );

  /**
   * 清 chord pending 状态与超时 timer
   */
  const clearChord = (): void => {
    chordStateRef.current.pending = null;
    if (chordTimeoutRef.current !== null) {
      clearTimeout(chordTimeoutRef.current);
      chordTimeoutRef.current = null;
    }
  };

  /**
   * 设 chord pending 并启动超时 timer（1 秒后自动清空）
   */
  const startChordTimer = (): void => {
    if (chordTimeoutRef.current !== null) {
      clearTimeout(chordTimeoutRef.current);
    }
    chordTimeoutRef.current = setTimeout(() => {
      chordStateRef.current.pending = null;
      chordTimeoutRef.current = null;
    }, CHORD_TIMEOUT_MS);
  };

  // 全局按键拦截
  useInput((input, key) => {
    // Chat 是默认主上下文，Global 是兜底，激活的上下文优先级最高
    const contexts = [...activeContextsRef.current, 'Chat', 'Global'];
    const result = resolveKey(
      input,
      key,
      chordStateRef.current,
      bindingsRef.current,
      contexts,
    );

    switch (result.type) {
      case 'match': {
        clearChord();
        // 查找该 action 在当前激活 context 下的 handler 并调用
        const entries = handlerRegistryRef.current.get(result.action);
        if (entries !== undefined) {
          // 命中激活 context 的 handler（last-wins，取最后一个匹配的）
          let lastHit: HandlerEntry | null = null;
          for (const entry of entries) {
            if (contexts.includes(entry.context)) {
              lastHit = entry;
            }
          }
          if (lastHit !== null) {
            lastHit.handler(input, key);
          }
        }
        break;
      }
      case 'chord_started':
        startChordTimer();
        break;
      case 'chord_cancelled':
      case 'unbound':
        clearChord();
        break;
      case 'none': {
        // 清超时（若之前有 pending 但本次未续上）
        if (chordTimeoutRef.current !== null) {
          clearChord();
        }
        // 字符输入兜底：可见字符 → 触发 chat:type
        //
        // 注意 length >= 1 而非 === 1：IME（中文输入法）确认候选词后产出的
        // 是 UTF-8 多字节字符（如「你」长度为 1 码点但 input 字符串可能含
        // 多字节序列），用 === 1 会把中文字符挡掉导致输入丢失。只要非空串、
        // 非修饰键/功能键，就当可见字符交由 chat:type 追加（对齐 ch11 行为）。
        const isVisibleChar =
          input.length >= 1
          && !key.ctrl
          && !key.meta
          && !key.return
          && !key.escape
          && !key.tab;
        if (isVisibleChar) {
          const typeHandlers = handlerRegistryRef.current.get('chat:type');
          if (typeHandlers !== undefined) {
            for (const entry of typeHandlers) {
              if (contexts.includes(entry.context)) {
                entry.handler(input, key);
                break;
              }
            }
          }
        }
        break;
      }
      default:
        break;
    }
  });

  const value: KeybindingContextValue = {
    bindingsRef,
    chordStateRef,
    chordTimeoutRef,
    activeContextsRef,
    handlerRegistryRef,
  };

  return (
    <KeybindingContext.Provider value={value}>
      {children}
    </KeybindingContext.Provider>
  );
}

/**
 * 注册一个 action handler
 *
 * 当按键解析到 action 时调用 handler。多个组件可注册同一 action，
 * 按 context 优先级（激活上下文优先、Global 兜底）与注册顺序（last-wins）调用。
 * 组件卸载时自动注销。
 * @param action - 具名动作（如 'chat:submit'）
 * @param handler - 按键回调
 * @param opts - 可选 context（默认 'Chat'）
 */
export function useKeybinding(
  action: string,
  handler: (input: string, key: Key) => void,
  opts?: { readonly context?: string },
): void {
  const ctx = useContext(KeybindingContext);
  const context = opts?.context ?? 'Chat';
  // 用 ref 持有最新 handler，避免依赖变化频繁注销重注册
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (ctx === null) {
      return;
    }
    // 注册一个转发 handler：每次调用读 handlerRef.current，
    // 确保 Provider 分发时拿到的是最新渲染的 handler（闭包捕获最新 props/state）
    const entry: HandlerEntry = {
      handler: (input, key) => handlerRef.current(input, key),
      context,
    };
    const registry = ctx.handlerRegistryRef.current;
    let set = registry.get(action);
    if (set === undefined) {
      set = new Set();
      registry.set(action, set);
    }
    set.add(entry);
    return () => {
      set!.delete(entry);
      if (set!.size === 0) {
        registry.delete(action);
      }
    };
  }, [action, context, ctx]);
}

/**
 * 注册一个激活上下文（组件 mount 加入、unmount 移除）
 *
 * 激活的上下文优先级高于 Global，用于让特定组件的按键绑定覆盖默认。
 * @param name - 上下文名（如 'OverlayMenu'）
 */
export function useRegisterKeybindingContext(name: string): void {
  const ctx = useContext(KeybindingContext);

  useEffect(() => {
    if (ctx === null) {
      return;
    }
    ctx.activeContextsRef.current.add(name);
    return () => {
      ctx.activeContextsRef.current.delete(name);
    };
  }, [name, ctx]);
}
