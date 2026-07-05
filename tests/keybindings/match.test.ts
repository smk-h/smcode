/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/keybindings/match.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: matchKeystroke 单测——Ink Key 与 ParsedKeystroke 匹配
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';
import type { Key } from '@smai-kit/smink';

import { matchKeystroke } from '../../src/tui/keybindings/match.js';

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

describe('matchKeystroke', () => {
  it('ctrl+c：ctrl 修饰符 + 字符 c 匹配', () => {
    const key = makeKey({ ctrl: true });
    expect(matchKeystroke('c', key, { key: 'c', ctrl: true, shift: false, alt: false })).toBe(true);
  });

  it('shift+tab：shift 修饰符 + tab 匹配', () => {
    const key = makeKey({ shift: true, tab: true });
    expect(matchKeystroke('', key, { key: 'tab', ctrl: false, shift: true, alt: false })).toBe(true);
  });

  it('alt+x：alt 比对 key.meta', () => {
    const key = makeKey({ meta: true });
    expect(matchKeystroke('x', key, { key: 'x', ctrl: false, shift: false, alt: true })).toBe(true);
  });

  it('up：方向键匹配 key.upArrow', () => {
    const key = makeKey({ upArrow: true });
    expect(matchKeystroke('', key, { key: 'up', ctrl: false, shift: false, alt: false })).toBe(true);
  });

  it('escape：匹配 key.escape', () => {
    const key = makeKey({ escape: true });
    expect(matchKeystroke('', key, { key: 'escape', ctrl: false, shift: false, alt: false })).toBe(true);
  });

  it('enter：匹配 key.return', () => {
    const key = makeKey({ return: true });
    expect(matchKeystroke('', key, { key: 'enter', ctrl: false, shift: false, alt: false })).toBe(true);
  });

  it('修饰符不匹配时返回 false', () => {
    const key = makeKey({ ctrl: false });
    expect(matchKeystroke('c', key, { key: 'c', ctrl: true, shift: false, alt: false })).toBe(false);
  });

  it('键名不匹配时返回 false', () => {
    const key = makeKey({});
    expect(matchKeystroke('x', key, { key: 'y', ctrl: false, shift: false, alt: false })).toBe(false);
  });
});
