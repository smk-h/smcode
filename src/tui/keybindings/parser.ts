/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/keybindings/parser.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 按键字符串解析与格式化——'ctrl+c' ↔ ParsedKeystroke 互转
 * ======================================================
 */

import type { ParsedKeystroke } from './types.js';

/** 修饰符别名 → 规范修饰符名（ctrl/shift/alt 三选一） */
const MODIFIER_ALIASES: Readonly<Record<string, 'ctrl' | 'shift' | 'alt'>> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  shift: 'shift',
  alt: 'alt',
  opt: 'alt',
  option: 'alt',
  meta: 'alt',
};

/** 键名别名 → 规范键名 */
const KEY_ALIASES: Readonly<Record<string, string>> = {
  esc: 'escape',
  return: 'enter',
  backspace: 'backspace',
  delete: 'backspace',
};

/**
 * 把按键描述字符串解析为 ParsedKeystroke
 *
 * 输入形如 'ctrl+c' / 'shift+tab' / 'enter' / 'esc'。
 * 多个修饰符用 + 连接；最后一段为键名，其余为修饰符。
 * 修饰符与键名均大小写不敏感；不命中的修饰符或键名原样保留。
 *
 * @param str - 按键描述字符串
 * @returns 解析后的按键对象
 */
export function parseKeystroke(str: string): ParsedKeystroke {
  const parts = str.toLowerCase().split('+');
  let ctrl = false;
  let shift = false;
  let alt = false;
  // 最后一段为键名，其余为修饰符
  for (let i = 0; i < parts.length - 1; i++) {
    const mod = MODIFIER_ALIASES[parts[i]!];
    if (mod === 'ctrl') {
      ctrl = true;
    } else if (mod === 'shift') {
      shift = true;
    } else if (mod === 'alt') {
      alt = true;
    }
    // 不命中的修饰符段忽略（不报错，让 match 阶段自然不匹配）
  }
  const rawKey = parts[parts.length - 1] ?? '';
  const key = KEY_ALIASES[rawKey] ?? rawKey;
  return { key, ctrl, shift, alt };
}

/**
 * 把 ParsedKeystroke 反向格式化为规范字符串
 *
 * 修饰符按 ctrl → shift → alt 顺序拼接，如 'ctrl+shift+c'。
 * 用于调试显示与未来 UI 展示。
 * @param ks - 按键对象
 * @returns 规范化的按键描述字符串
 */
export function formatKeystroke(ks: ParsedKeystroke): string {
  let result = '';
  if (ks.ctrl) {
    result += 'ctrl+';
  }
  if (ks.shift) {
    result += 'shift+';
  }
  if (ks.alt) {
    result += 'alt+';
  }
  return result + ks.key;
}
