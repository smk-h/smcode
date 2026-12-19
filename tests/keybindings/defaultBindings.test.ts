/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/keybindings/defaultBindings.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: DEFAULT_BINDINGS 绑定表断言单测
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { DEFAULT_BINDINGS } from '../../src/tui/keybindings/defaultBindings.js';

describe('DEFAULT_BINDINGS', () => {
  it('含 Global 与 Chat 两个 context', () => {
    expect(DEFAULT_BINDINGS).toHaveLength(2);
    const contexts = DEFAULT_BINDINGS.map((b) => b.context);
    expect(contexts).toContain('Global');
    expect(contexts).toContain('Chat');
  });

  it('Global 含 ctrl+c → app:interrupt', () => {
    const global = DEFAULT_BINDINGS.find((b) => b.context === 'Global');
    expect(global).toBeDefined();
    expect(global!.bindings['ctrl+c']).toBe('app:interrupt');
  });

  it('Chat 含 10 个绑定', () => {
    const chat = DEFAULT_BINDINGS.find((b) => b.context === 'Chat');
    expect(chat).toBeDefined();
    expect(Object.keys(chat!.bindings)).toHaveLength(10);
  });

  it('Chat 含 escape/ctrl+o/tab/shift+tab/up/down/left/right/enter/backspace', () => {
    const chat = DEFAULT_BINDINGS.find((b) => b.context === 'Chat');
    const keys = Object.keys(chat!.bindings);
    expect(keys).toContain('escape');
    expect(keys).toContain('ctrl+o');
    expect(keys).toContain('tab');
    expect(keys).toContain('shift+tab');
    expect(keys).toContain('up');
    expect(keys).toContain('down');
    expect(keys).toContain('left');
    expect(keys).toContain('right');
    expect(keys).toContain('enter');
    expect(keys).toContain('backspace');
  });

  it('Chat shift+tab → chat:cycleMode（ch13 权限模式循环）', () => {
    const chat = DEFAULT_BINDINGS.find((b) => b.context === 'Chat');
    expect(chat).toBeDefined();
    expect(chat!.bindings['shift+tab']).toBe('chat:cycleMode');
  });

  it('所有 action 以 app: 或 chat: 开头', () => {
    for (const block of DEFAULT_BINDINGS) {
      for (const action of Object.values(block.bindings)) {
        expect(action.startsWith('app:') || action.startsWith('chat:')).toBe(true);
      }
    }
  });
});
