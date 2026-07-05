/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/keybindings/resolver.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: resolveKey 单测——chord 状态机 + context 优先级
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';
import type { Key } from '@smai-kit/smink';

import { resolveKey } from '../../src/tui/keybindings/resolver.js';
import type { ChordState, KeybindingBlock } from '../../src/tui/keybindings/types.js';

/** 构造全 false 的 mock Key */
function makeKey(overrides: Partial<Key> = {}): Key {
  return {
    upArrow: false,
    downArrow: false,
    leftArrow: false,
    rightArrow: false,
    pageDown: false,
    pageUp: false,
    wheelUp: false,
    wheelDown: false,
    home: false,
    end: false,
    return: false,
    escape: false,
    ctrl: false,
    shift: false,
    fn: false,
    tab: false,
    backspace: false,
    delete: false,
    meta: false,
    super: false,
    ...overrides,
  };
}

describe('resolveKey 单键匹配', () => {
  it('enter 精确匹配 chat:submit', () => {
    const blocks: KeybindingBlock[] = [
      { context: 'Chat', bindings: { enter: 'chat:submit' } },
    ];
    const state: ChordState = { pending: null };
    const result = resolveKey('', makeKey({ return: true }), state, blocks, ['Chat']);
    expect(result).toEqual({ type: 'match', action: 'chat:submit' });
    expect(state.pending).toBeNull();
  });

  it('无绑定的按键返回 none', () => {
    const blocks: KeybindingBlock[] = [
      { context: 'Chat', bindings: { enter: 'chat:submit' } },
    ];
    const state: ChordState = { pending: null };
    const result = resolveKey('x', makeKey(), state, blocks, ['Chat']);
    expect(result.type).toBe('none');
  });
});

describe('resolveKey context 优先级', () => {
  const blocks: KeybindingBlock[] = [
    { context: 'Global', bindings: { tab: 'global:tab' } },
    { context: 'Chat', bindings: { tab: 'chat:complete' } },
  ];

  it('Chat 优先于 Global（contexts 数组顺序）', () => {
    const state: ChordState = { pending: null };
    const result = resolveKey('', makeKey({ tab: true }), state, blocks, ['Chat']);
    expect(result).toEqual({ type: 'match', action: 'chat:complete' });
  });

  it('仅 Global 时命中 global:tab', () => {
    const state: ChordState = { pending: null };
    const result = resolveKey('', makeKey({ tab: true }), state, blocks, []);
    expect(result).toEqual({ type: 'match', action: 'global:tab' });
  });
});

describe('resolveKey chord 状态机', () => {
  const blocks: KeybindingBlock[] = [
    { context: 'Chat', bindings: { 'ctrl+x ctrl+k': 'chat:kill' } },
  ];

  it('第一段 ctrl+x 返回 chord_started 并设 pending', () => {
    const state: ChordState = { pending: null };
    const result = resolveKey('x', makeKey({ ctrl: true }), state, blocks, ['Chat']);
    expect(result.type).toBe('chord_started');
    expect(state.pending).not.toBeNull();
    expect(state.pending).toHaveLength(1);
  });

  it('第二段 ctrl+k 精确匹配 chat:kill 并清 pending', () => {
    const state: ChordState = { pending: null };
    // 第一段
    resolveKey('x', makeKey({ ctrl: true }), state, blocks, ['Chat']);
    // 第二段
    const result = resolveKey('k', makeKey({ ctrl: true }), state, blocks, ['Chat']);
    expect(result).toEqual({ type: 'match', action: 'chat:kill' });
    expect(state.pending).toBeNull();
  });

  it('第一段后按其他键返回 chord_cancelled 并清 pending', () => {
    const state: ChordState = { pending: null };
    // 第一段
    resolveKey('x', makeKey({ ctrl: true }), state, blocks, ['Chat']);
    // 无关键
    const result = resolveKey('a', makeKey(), state, blocks, ['Chat']);
    expect(result.type).toBe('chord_cancelled');
    expect(state.pending).toBeNull();
  });
});

describe('resolveKey chord 前缀检测', () => {
  // 同时有单键 ctrl+x 和 chord ctrl+x ctrl+k
  const blocks: KeybindingBlock[] = [
    {
      context: 'Chat',
      bindings: {
        'ctrl+x': 'chat:cut',
        'ctrl+x ctrl+k': 'chat:kill',
      },
    },
  ];

  it('按 ctrl+x 优先等待 chord（因为有更长 chord 存在）', () => {
    const state: ChordState = { pending: null };
    const result = resolveKey('x', makeKey({ ctrl: true }), state, blocks, ['Chat']);
    expect(result.type).toBe('chord_started');
    expect(state.pending).not.toBeNull();
  });
});
