/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/keybindings/parser.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: parseKeystroke / formatKeystroke 单测
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { formatKeystroke, parseKeystroke } from '../../src/tui/keybindings/parser.js';

describe('parseKeystroke', () => {
  it('ctrl+c 解析为 ctrl+c 键', () => {
    expect(parseKeystroke('ctrl+c')).toEqual({
      key: 'c',
      ctrl: true,
      shift: false,
      alt: false,
    });
  });

  it('shift+tab 解析为 shift+tab 键', () => {
    expect(parseKeystroke('shift+tab')).toEqual({
      key: 'tab',
      ctrl: false,
      shift: true,
      alt: false,
    });
  });

  it('control 别名等价于 ctrl', () => {
    const result = parseKeystroke('control+c');
    expect(result.ctrl).toBe(true);
  });

  it('alt/opt/meta/option 别名都映射到 alt', () => {
    expect(parseKeystroke('alt+x').alt).toBe(true);
    expect(parseKeystroke('opt+x').alt).toBe(true);
    expect(parseKeystroke('meta+x').alt).toBe(true);
    expect(parseKeystroke('option+x').alt).toBe(true);
  });

  it('esc 别名映射到 escape', () => {
    expect(parseKeystroke('esc').key).toBe('escape');
  });

  it('return 别名映射到 enter', () => {
    expect(parseKeystroke('return').key).toBe('enter');
  });

  it('up/down 方向键名保留', () => {
    expect(parseKeystroke('up').key).toBe('up');
    expect(parseKeystroke('down').key).toBe('down');
  });

  it('backspace/delete 都映射到 backspace', () => {
    expect(parseKeystroke('backspace').key).toBe('backspace');
    expect(parseKeystroke('delete').key).toBe('backspace');
  });

  it('大小写不敏感：CTRL+C 等价于 ctrl+c', () => {
    const result = parseKeystroke('CTRL+C');
    expect(result.ctrl).toBe(true);
    expect(result.key).toBe('c');
  });

  it('多修饰符组合：ctrl+shift+tab', () => {
    expect(parseKeystroke('ctrl+shift+tab')).toEqual({
      key: 'tab',
      ctrl: true,
      shift: true,
      alt: false,
    });
  });
});

describe('formatKeystroke', () => {
  it('ctrl+c 反向格式化', () => {
    expect(
      formatKeystroke({ key: 'c', ctrl: true, shift: false, alt: false }),
    ).toBe('ctrl+c');
  });

  it('shift+tab 反向格式化', () => {
    expect(
      formatKeystroke({ key: 'tab', ctrl: false, shift: true, alt: false }),
    ).toBe('shift+tab');
  });

  it('多修饰符按 ctrl→shift→alt 顺序', () => {
    expect(
      formatKeystroke({ key: 'x', ctrl: true, shift: true, alt: true }),
    ).toBe('ctrl+shift+alt+x');
  });
});
