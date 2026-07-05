/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/keybindings/resolver.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: chord 状态机 + context 优先级按键解析
 *
 *              核心：resolveKey 把当前按键与 chord 状态结合，在绑定表
 *              里按 context 优先级查找匹配，返回 match / chord_started /
 *              chord_cancelled / unbound / none 五种结果。
 * ======================================================
 */

import type { Key } from '@smai-kit/smink';

import { buildKeystrokeFromInk } from './match.js';
import { parseKeystroke } from './parser.js';
import type {
  Chord,
  ChordState,
  KeybindingBlock,
  ParsedKeystroke,
  ResolveResult,
} from './types.js';

/**
 * 一条展开后的绑定：按键序列 → action
 *
 * 单键绑定的 chord 长度为 1；chord 绑定（如 'ctrl+x ctrl+k'）长度为 2+。
 */
interface ExpandedBinding {
  /** 按键序列 */
  readonly chord: Chord;
  /** action 名；null 表示显式解绑（shadow 默认绑定） */
  readonly action: string | null;
  /** 所属 context（用于优先级判定） */
  readonly context: string;
}

/**
 * 展开绑定表：把每个 block 的按键描述字符串解析为 ParsedKeystroke 序列
 *
 * 按键描述用空格分隔多段 chord，如 'ctrl+x ctrl+k' → [{ctrl,x},{ctrl,k}]。
 * @param blocks - 绑定块数组
 * @returns 展开后的绑定列表
 */
function expandBindings(blocks: readonly KeybindingBlock[]): ExpandedBinding[] {
  const result: ExpandedBinding[] = [];
  for (const block of blocks) {
    for (const [desc, action] of Object.entries(block.bindings)) {
      // 空格分隔多段 chord
      const segments = desc.split(/\s+/).filter((s) => s !== '');
      const chord: ParsedKeystroke[] = segments.map((seg) => parseKeystroke(seg));
      result.push({ chord, action, context: block.context });
    }
  }
  return result;
}

/**
 * 判断 candidate 是否以 prefix 开头且更长（prefix 是 candidate 的真前缀）
 * @param prefix - 前缀序列
 * @param candidate - 待测序列
 * @returns candidate 严格长于 prefix 且前 N 段相等
 */
function isStrictPrefix(
  prefix: Chord,
  candidate: Chord,
): boolean {
  if (candidate.length <= prefix.length) {
    return false;
  }
  for (let i = 0; i < prefix.length; i++) {
    if (!chordEquals(prefix[i]!, candidate[i]!)) {
      return false;
    }
  }
  return true;
}

/**
 * 判断两个 ParsedKeystroke 是否完全相等
 * @param a - 按键 A
 * @param b - 按键 B
 * @returns 全字段相等
 */
function chordEquals(a: ParsedKeystroke, b: ParsedKeystroke): boolean {
  return (
    a.key === b.key && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt
  );
}

/**
 * 判断两个 Chord 是否完全相等（逐段比对）
 * @param a - 序列 A
 * @param b - 序列 B
 * @returns 长度与逐段全等
 */
function chordFullEquals(a: Chord, b: Chord): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (!chordEquals(a[i]!, b[i]!)) {
      return false;
    }
  }
  return true;
}

/**
 * chord 状态机 + context 优先级按键解析
 *
 * 流程：
 * 1. 从 Ink 的 (input, key) 反推当前 ParsedKeystroke
 * 2. 与 pending 组合成 testChord
 * 3. 按 contexts 优先级（激活在前、'Global' 兜底）在绑定表里查找：
 *    - 若 testChord 是某更长 chord 的真前缀 → chord_started（等待后续）
 *    - 若 testChord 精确匹配某绑定 → match（last-wins，后注册优先）
 *    - 有 pending 但无任何匹配 → chord_cancelled
 *    - 无 pending 无匹配 → none
 *
 * 注意：本函数会就地修改 chordState（chord_started 时设 pending，其余清 pending）。
 *
 * @param input - useInput 回调的 input 参数
 * @param key - useInput 回调的 key 对象
 * @param chordState - chord 状态（可变，函数内就地更新）
 * @param blocks - 绑定块数组
 * @param contexts - 当前激活的上下文列表（按优先级，'Global' 由调用方补在末尾或本函数补）
 * @returns 解析结果
 */
export function resolveKey(
  input: string,
  key: Key,
  chordState: ChordState,
  blocks: readonly KeybindingBlock[],
  contexts: readonly string[],
): ResolveResult {
  const current = buildKeystrokeFromInk(input, key);
  const pending = chordState.pending;
  const testChord: ParsedKeystroke[] = pending
    ? [...pending, current]
    : [current];

  // 展开绑定表
  const expanded = expandBindings(blocks);

  // 构造 context 优先级序列：激活 contexts 在前 + Global 兜底（去重保序）
  const orderedContexts = [...contexts];
  if (!orderedContexts.includes('Global')) {
    orderedContexts.push('Global');
  }

  // 按优先级过滤绑定：只保留 context 命中的（orderedContexts 顺序）
  const contextSet = new Set(orderedContexts);
  const candidates = expanded.filter((b) => contextSet.has(b.context));

  // 1. 前缀检测：若 testChord 是某候选的真前缀 → chord_started
  for (const candidate of candidates) {
    if (isStrictPrefix(testChord, candidate.chord)) {
      chordState.pending = testChord;
      return { type: 'chord_started' };
    }
  }

  // 2. 精确匹配：last-wins（candidates 后面的优先，对应"后注册覆盖先注册"）
  for (let i = candidates.length - 1; i >= 0; i--) {
    const candidate = candidates[i]!;
    if (chordFullEquals(testChord, candidate.chord)) {
      chordState.pending = null;
      if (candidate.action === null) {
        return { type: 'unbound' };
      }
      return { type: 'match', action: candidate.action };
    }
  }

  // 3. 有 pending 但无匹配 → chord_cancelled
  if (pending !== null) {
    chordState.pending = null;
    return { type: 'chord_cancelled' };
  }

  // 4. 无 pending 无匹配 → none
  return { type: 'none' };
}

/** chord 超时（毫秒）：pending 状态超过此时长自动清空 */
export const CHORD_TIMEOUT_MS = 1000;
