/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/keybindings/types.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: keybinding 引擎类型定义——按键对象、chord、解析结果、绑定块
 * ======================================================
 */

/** 解析后的单个按键（修饰符 + 规范化键名） */
export interface ParsedKeystroke {
  /** 规范化键名，如 'c' / 'tab' / 'up' / 'escape' */
  readonly key: string;
  /** 是否按住 Ctrl */
  readonly ctrl: boolean;
  /** 是否按住 Shift */
  readonly shift: boolean;
  /** 是否按住 Alt（与 Meta 合并，终端无法区分） */
  readonly alt: boolean;
}

/** 按键序列（chord），如 [ctrl+x, ctrl+k] 表示先按 ctrl+x 再按 ctrl+k */
export type Chord = readonly ParsedKeystroke[];

/** chord 状态机：pending 为 null 表示无待续序列 */
export interface ChordState {
  /** 待续的按键序列（null 表示不在 chord 中间态） */
  pending: Chord | null;
}

/** resolver 返回结果 */
export type ResolveResult =
  /** 精确匹配到某绑定，携带具名 action */
  | { readonly type: 'match'; readonly action: string }
  /** 当前按键是某 chord 的前缀，等待后续按键 */
  | { readonly type: 'chord_started' }
  /** chord 状态被取消（后续按键不匹配） */
  | { readonly type: 'chord_cancelled' }
  /** 精确匹配但 action 为 null（解绑） */
  | { readonly type: 'unbound' }
  /** 无任何匹配，按键未被消费 */
  | { readonly type: 'none' };

/** 绑定块：一个 context 下的全部按键绑定 */
export interface KeybindingBlock {
  /** 上下文名（如 'Global' / 'Chat'） */
  readonly context: string;
  /** 按键描述 → action 名映射；按键描述如 'ctrl+c' / 'shift+tab' / 'ctrl+x ctrl+k'（chord 用空格分隔） */
  readonly bindings: Readonly<Record<string, string>>;
}
