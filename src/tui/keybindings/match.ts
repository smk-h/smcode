/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/keybindings/match.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: Ink Key 与 ParsedKeystroke 匹配——把 useInput 回调参数匹配到绑定按键
 * ======================================================
 */

import type { Key } from '@smai-kit/smink';

import type { ParsedKeystroke } from './types.js';

/**
 * 特殊键名 → Ink Key 字段的读取函数
 *
 * 普通字符键不走此表，直接比对 input 参数。
 */
const KEY_TO_INK: Readonly<Record<string, (key: Key) => boolean>> = {
  up: (k) => k.upArrow,
  down: (k) => k.downArrow,
  left: (k) => k.leftArrow,
  right: (k) => k.rightArrow,
  escape: (k) => k.escape,
  enter: (k) => k.return,
  tab: (k) => k.tab,
  backspace: (k) => k.backspace || k.delete,
};

/**
 * 判断 Ink 的 (input, key) 是否匹配目标按键
 *
 * 修饰符规则：
 * - ctrl / shift 精确比对
 * - alt 比对 key.meta（终端无法区分 alt 与 meta，Ink 的 meta 涵盖两者）
 *
 * 键名规则：
 * - 方向键 / escape / enter / tab / backspace 走 KEY_TO_INK 映射
 * - 普通字符键比对 input 参数（大小写不敏感）
 *
 * @param input - useInput 回调的 input 参数（按键字符）
 * @param key - useInput 回调的 key 对象
 * @param target - 目标按键（解析后的绑定按键）
 * @returns 是否匹配
 */
export function matchKeystroke(
  input: string,
  key: Key,
  target: ParsedKeystroke,
): boolean {
  // 修饰符匹配
  const modifiersOk =
    key.ctrl === target.ctrl
    && key.shift === target.shift
    && key.meta === target.alt;
  if (!modifiersOk) {
    return false;
  }

  // 键名匹配
  const inkChecker = KEY_TO_INK[target.key];
  if (inkChecker !== undefined) {
    return inkChecker(key);
  }
  // 普通字符键：比对 input（大小写不敏感）
  return input.toLowerCase() === target.key;
}

/**
 * 从 Ink 的 (input, key) 反推 ParsedKeystroke
 *
 * 优先识别特殊键（方向键/escape/return/tab/backspace），
 * 否则取 input 字符。escape 时强制 alt=false（Ink 对 escape 误设 meta 的 quirk）。
 * @param input - useInput 回调的 input 参数
 * @param key - useInput 回调的 key 对象
 * @returns 反推的按键对象
 */
export function buildKeystrokeFromInk(input: string, key: Key): ParsedKeystroke {
  if (key.upArrow) {
    return { key: 'up', ctrl: key.ctrl, shift: key.shift, alt: key.meta };
  }
  if (key.downArrow) {
    return { key: 'down', ctrl: key.ctrl, shift: key.shift, alt: key.meta };
  }
  if (key.leftArrow) {
    return { key: 'left', ctrl: key.ctrl, shift: key.shift, alt: key.meta };
  }
  if (key.rightArrow) {
    return { key: 'right', ctrl: key.ctrl, shift: key.shift, alt: key.meta };
  }
  if (key.escape) {
    // Ink quirk：escape 时 meta 可能被误设为 true，强制清零
    return { key: 'escape', ctrl: key.ctrl, shift: key.shift, alt: false };
  }
  if (key.return) {
    return { key: 'enter', ctrl: key.ctrl, shift: key.shift, alt: key.meta };
  }
  if (key.tab) {
    return { key: 'tab', ctrl: key.ctrl, shift: key.shift, alt: key.meta };
  }
  if (key.backspace || key.delete) {
    return { key: 'backspace', ctrl: key.ctrl, shift: key.shift, alt: key.meta };
  }
  // 普通可见字符
  return {
    key: input.toLowerCase(),
    ctrl: key.ctrl,
    shift: key.shift,
    alt: key.meta,
  };
}
