# 第 12 章 Keybinding 引擎 Plan

## 架构概览

本章引入一个独立的 keybinding 引擎模块（`src/tui/keybindings/`），并把 `useKeyboardInput` 的硬编码分支迁移到引擎。**不改 ReAct 循环、不改命令系统、不改组件渲染**。

引擎分五层，全部位于 `src/tui/keybindings/`：

| 层 | 文件 | 职责 |
|----|------|------|
| 类型层 | `types.ts` | ParsedKeystroke / ResolveResult / KeybindingBlock 等类型定义 |
| 解析层 | `parser.ts` | 按键字符串 ↔ ParsedKeystroke 互转 |
| 匹配层 | `match.ts` | Ink 的 (input, Key) 与 ParsedKeystroke 匹配 |
| 解析器层 | `resolver.ts` | chord 状态机 + context 优先级解析 |
| 绑定表层 | `defaultBindings.ts` | 默认绑定定义 |
| React 集成层 | `KeybindingProvider.tsx` | Provider 组件 + useKeybinding / useRegisterKeybindingContext hook |

迁移层：`useKeyboardInput.ts` 重写为 action handler 注册。

数据流：

```
用户按键
    │
    ▼
smink useInput（KeybindingProvider 内全局拦截）
    │
    ├─ resolveKey(input, key, chordState, bindings, contexts)
    │     │
    │     ├─ match: 找到 action → 查 handlerRegistry → 调 handler（消费按键）
    │     ├─ chord_started: 设 pending（消费按键）
    │     ├─ chord_cancelled/unbound: 清 pending（消费按键）
    │     └─ none: 若可见字符 → 触发 chat:type 兜底；否则放行
    │
    ▼
handler 执行业务逻辑（与迁移前 if 分支一致）
```

## 核心数据结构与接口

### types.ts

```typescript
/** 解析后的单个按键 */
export interface ParsedKeystroke {
  key: string;       // 规范化键名，如 'c' / 'tab' / 'up' / 'escape'
  ctrl: boolean;
  shift: boolean;
  alt: boolean;      // alt 与 meta 合并
}

/** 按键序列（chord） */
export type Chord = ParsedKeystroke[];

/** resolver 返回结果 */
export type ResolveResult =
  | { type: 'match'; action: string }
  | { type: 'chord_started' }
  | { type: 'chord_cancelled' }
  | { type: 'unbound' }
  | { type: 'none' };

/** 绑定块：一个 context 下的全部绑定 */
export interface KeybindingBlock {
  context: string;
  bindings: Record<string /*按键描述*/, string /*action*/>;
}

/** chord 状态 */
export interface ChordState {
  pending: Chord | null;
}
```

### parser.ts

```typescript
/** 把按键描述字符串解析为 ParsedKeystroke */
export function parseKeystroke(str: string): ParsedKeystroke;

/** 反向格式化（调试/显示用） */
export function formatKeystroke(ks: ParsedKeystroke): string;
```

解析规则：
- 分割符 `+`，左侧为修饰符（可多个），右侧为键名
- 修饰符别名：`ctrl`/`control`→ctrl、`shift`→shift、`alt`/`opt`/`option`/`meta`→alt
- 键名别名：`esc`→`escape`、`return`→`enter`、`up/down/left/right`→方向键规范名、`backspace`/`delete`→`backspace`
- 键名大小写不敏感，单字母转小写

### match.ts

```typescript
/** Ink 的 (input, key) 是否匹配 target 按键 */
export function matchKeystroke(
  input: string,
  key: Key,
  target: ParsedKeystroke,
): boolean;
```

匹配规则：
- `ctrl`/`shift` 精确比对
- `alt` 比对 `key.meta`（终端 alt 与 meta 合一）
- 键名映射：`up`→`key.upArrow`、`down`→`key.downArrow`、`escape`→`key.escape`、`enter`→`key.return`、`tab`→`key.tab`、`backspace`→`key.backspace||key.delete`、普通字符→`input === target.key`

### resolver.ts

```typescript
/** chord 状态机 + context 优先级解析 */
export function resolveKey(
  input: string,
  key: Key,
  chordState: ChordState,
  blocks: readonly KeybindingBlock[],
  contexts: readonly string[],
): ResolveResult;
```

核心流程：
1. 构建 current keystroke（从 input+key 反推 ParsedKeystroke）
2. testChord = pending ? [...pending, current] : [current]
3. 收集所有 context 命中（按 contexts 优先级 + 'Global' 兜底）
4. 若 testChord 是某 chord 的前缀（存在以它开头但更长的绑定）→ `chord_started`
5. 若 testChord 精确匹配 → `match`（last-wins，后注册优先）
6. 有 pending 无匹配 → `chord_cancelled`
7. 无 pending 无匹配 → `none`

### defaultBindings.ts

```typescript
export const DEFAULT_BINDINGS: readonly KeybindingBlock[] = [
  {
    context: 'Global',
    bindings: {
      'ctrl+c': 'app:interrupt',
    },
  },
  {
    context: 'Chat',
    bindings: {
      'escape': 'chat:cancel',
      'ctrl+o': 'chat:toggleVerbose',
      'tab': 'chat:complete',
      'up': 'chat:navigateUp',
      'down': 'chat:navigateDown',
      'enter': 'chat:submit',
      'backspace': 'chat:backspace',
    },
  },
];
```

### KeybindingProvider.tsx

```typescript
/** Provider 组件：包裹 App 根节点，持有绑定表与状态 */
export function KeybindingProvider({ children }: { children: React.ReactNode }): React.JSX.Element;

/** 注册一个 action handler */
export function useKeybinding(
  action: string,
  handler: (input: string, key: Key) => void,
  opts?: { context?: string },
): void;

/** 注册/注销一个激活上下文（组件 mount 加入、unmount 移除） */
export function useRegisterKeybindingContext(name: string): void;
```

Provider 内部状态（全用 ref，不触发重渲染）：
- `bindingsRef`：`KeybindingBlock[]`（默认 DEFAULT_BINDINGS）
- `pendingChordRef`：`ChordState`
- `activeContextsRef`：`Set<string>`
- `handlerRegistryRef`：`Map<string, Set<{ handler, context }>>`
- `chordTimeoutRef`：`ReturnType<setTimeout> | null`（1 秒超时清 pending）

## 模块设计

### src/tui/keybindings/types.ts（新建）
**职责：** 引擎全部类型定义。
**对外接口：** ParsedKeystroke / Chord / ResolveResult / KeybindingBlock / ChordState。
**依赖：** 无。

### src/tui/keybindings/parser.ts（新建）
**职责：** 按键字符串解析与反向格式化。
**对外接口：** `parseKeystroke` / `formatKeystroke`。
**关键点：**
- 修饰符别名表与键名别名表用 const Record 定义
- 解析失败的键名原样保留（不抛错，让 match 阶段自然不匹配）
**依赖：** types.ts。

### src/tui/keybindings/match.ts（新建）
**职责：** Ink Key 与 ParsedKeystroke 匹配。
**对外接口：** `matchKeystroke`。
**关键点：**
- 键名到 Ink Key 字段的映射表
- alt 与 meta 合并比对（`target.alt === key.meta`）
- 普通字符的 input 比对注意大小写（规范化的 key 与 Ink input 都转小写）
**依赖：** types.ts、smink Key 类型。

### src/tui/keybindings/resolver.ts（新建）
**职责：** chord 状态机 + context 优先级解析的纯函数。
**对外接口：** `resolveKey` + 辅助 `buildKeystrokeFromInk(input, key): ParsedKeystroke`。
**关键点：**
- `buildKeystrokeFromInk`：从 Ink 的 input+key 反推 ParsedKeystroke（方向键/escape/return/tab/backspace 优先识别，否则取 input 字符）
- chord 前缀检测：遍历全部绑定，若任一 chord 以 testChord 开头且更长 → chord_started
- context 优先级：按 contexts 数组顺序（activeContexts 在前、'Global' 兜底），同 context last-wins
- escape 时强制 alt=false（Ink 对 escape 误设 meta 的 quirk）
**依赖：** types.ts、parser.ts、match.ts。

### src/tui/keybindings/defaultBindings.ts（新建）
**职责：** 默认绑定表。
**对外接口：** `DEFAULT_BINDINGS`。
**依赖：** types.ts。

### src/tui/keybindings/KeybindingProvider.tsx（新建）
**职责：** React 集成层——Provider + hook。
**对外接口：** `KeybindingProvider` / `useKeybinding` / `useRegisterKeybindingContext`。
**关键点：**
- 全局 `useInput` 拦截：调 resolveKey → 按 result.type 分发
- **contexts 列表必须含 'Chat'**：`[...activeContextsRef.current, 'Chat', 'Global']`。'Chat' 是对话态默认主上下文（useKeybinding 不传 opts 时 context 默认 'Chat'），**必须始终在 contexts 列表里**，否则 Chat context 下注册的 handler 全部被过滤掉、永不执行（开发中踩过的坑：只写 `[...active, 'Global']` 导致字符输入完全无反应）
- `match` 时查 handlerRegistry，过滤出 context 命中 contexts 的 handler 调用（last-wins）
- `none` 时若 input 是可见字符（非 ctrl/meta、长度 1）→ 触发 `chat:type`（查 registry 有无该 action 的 handler，同样需 context 命中）
- **handler 注册用转发器**：registry 里存的 entry.handler 是 `(input, key) => handlerRef.current(input, key)` 转发器，每次调用读最新 handlerRef.current，确保拿到最新渲染的 handler 闭包（捕获最新 props/state）。**不能直接存 handlerRef.current 快照**——那会冻结在首次渲染的闭包上
- handler 注册用 useEffect + cleanup（mount 注册、unmount 注销）
- activeContexts 用 ref（同步读最新值，不等重渲染）
**依赖：** react、@smai-kit/smink（useInput）、types.ts、resolver.ts、defaultBindings.ts。

### src/tui/app-hooks/useKeyboardInput.ts（重写）
**职责变化：** 从 if 分支路由改为 action handler 注册。
**改动：**
- 删除全部 `if (key.xxx)` 分支与 `useInput` 调用
- 改为用 `useKeybinding` 注册 8 个 action 的 handler：
  - `useKeybinding('app:interrupt', handler)` — Ctrl+C 逻辑（loading→abort / idle→exit）
  - `useKeybinding('chat:cancel', handler)` — Esc 逻辑（loading→abort / 菜单→close）
  - `useKeybinding('chat:toggleVerbose', handler)` — Ctrl+O 逻辑
  - `useKeybinding('chat:complete', handler)` — Tab 补全逻辑
  - `useKeybinding('chat:navigateUp'/'chat:navigateDown', handler)` — ↑↓ 逻辑
  - `useKeybinding('chat:submit', handler)` — Enter 逻辑
  - `useKeybinding('chat:backspace', handler)` — Backspace 逻辑
  - `useKeybinding('chat:type', handler)` — 字符追加逻辑（由 Provider 兜底触发）
- handler 内部逻辑与原 if 分支**逐字一致**，只是触发入口变了
**OverlayMenu 让出：** 保留原 `if (providerModel.menuState !== null) return` 守卫——在每个 handler 开头检查（或统一在一个 wrapper 里检查）。不引入 OverlayMenu context 注册（行为不变优先，复杂度后置）。

### src/index.tsx（修改，挂载 Provider）
**改动：** App 外层包 `KeybindingProvider`：
```tsx
await render(
  <KeybindingProvider>
    <App ... />
  </KeybindingProvider>,
);
```

## 模块交互

```
index.tsx
  └─ <KeybindingProvider>          ← 持有 bindings/chordState/handlerRegistry
       └─ <App>
            └─ useKeyboardInput    ← 用 useKeybinding 注册 8 个 action handler
                 ├─ app:interrupt  → agentRunner.abort / onExit
                 ├─ chat:cancel    → abort / commandMenu.clear
                 ├─ chat:toggleVerbose → onToggleVerbose
                 ├─ chat:complete  → commandMenu.applyCompletion
                 ├─ chat:navigateUp/Down → commandMenu.moveSelection
                 ├─ chat:submit    → commandMenu.executeFromInput / onSendText
                 ├─ chat:backspace → setInput(slice) + onInputChange
                 └─ chat:type      → setInput(append) + onInputChange

按键流：
  smink useInput → resolveKey → match → handlerRegistry[action] → handler 执行
```

依赖方向（无环）：`keybindings/` 内部 `types ← parser ← match ← resolver ← KeybindingProvider`；`useKeyboardInput → KeybindingProvider(hook)`；`index.tsx → KeybindingProvider(组件)`。

## 文件组织

```
src/tui/
├── keybindings/               ★ 新目录
│   ├── types.ts               ★ 新建：类型定义
│   ├── parser.ts              ★ 新建：按键字符串解析
│   ├── match.ts               ★ 新建：Ink Key 匹配
│   ├── resolver.ts            ★ 新建：chord 状态机 + context 解析
│   ├── defaultBindings.ts     ★ 新建：默认绑定表
│   └── KeybindingProvider.tsx ★ 新建：Provider + useKeybinding hook
├── app-hooks/
│   └── useKeyboardInput.ts    ★ 重写：if 分支 → action handler 注册
└── （其余不变）

src/
└── index.tsx                  ★ 修改：App 外层包 KeybindingProvider

tests/
└── keybindings/               ★ 新目录
    ├── parser.test.ts         ★ 新建：parseKeystroke 各用例
    ├── match.test.ts          ★ 新建：matchKeystroke 各用例
    ├── resolver.test.ts       ★ 新建：resolveKey chord + context
    └── defaultBindings.test.ts ★ 新建：绑定表断言
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 引擎模块位置 | `src/tui/keybindings/`（tui 子目录） | 引擎服务 TUI 输入，且依赖 smink 的 Key 类型；不提升到 src 顶层（非跨层共享） |
| 修饰符范围 | ctrl / shift / alt（不做 super） | smink Key 有 super 字段，但终端通常无法送达且当前无需求；YAGNI |
| alt/meta 合并 | target.alt 比对 key.meta | 终端无法区分 alt 与 meta（Claude Code 同款处理） |
| chord 超时 | 固定 1 秒，setTimeout 实现 | 防止 pending 状态残留；ref 存 timeoutId，新 pending 清旧 timer |
| chord 前缀检测 | 遍历全部绑定做前缀匹配 | 绑定表规模 <20，O(n) 可接受；不建 trie 树（过度工程） |
| context 优先级实现 | ref 持 Set + 数组展开 | 同步读最新值（不等重渲染）；`[...activeContextsRef, 'Chat', 'Global']`——**'Chat' 必须始终在列表里**（useKeybinding 默认 context='Chat'），否则 Chat 下的 handler 全部被过滤掉 |
| handler 注册机制 | Map<action, Set<{handler, context}>>，useEffect+cleanup；**entry.handler 用转发器** `(i,k)=>handlerRef.current(i,k)` | 支持同 action 多 handler；context 用于 match 时过滤。转发器确保每次调用读最新 handlerRef.current——若直接存 handlerRef.current 快照，会冻结在首次渲染的闭包上，handler 拿不到最新 props/state |
| 字符输入兜底 | Provider 在 resolveKey 返回 none 时检查可见字符 → 触发 chat:type（同样需 context 命中） | 字符输入无法穷举绑定；兜底保证既有行为。**注意 chat:type 的 handler 也注册在 Chat context**，contexts 列表必须含 'Chat' 否则兜底也失效 |
| OverlayMenu 让出 | 保留 menuState !== null 守卫（handler 内检查） | 行为不变优先；不引入 OverlayMenu context（ch13 视需要再加） |
| 迁移策略 | 整体重写 useKeyboardInput，handler 逻辑逐字搬运 | 避免半迁移的混合态；一次性切换便于验证 |
| Provider 挂载点 | index.tsx 的 render 内，App 外层 | 根节点包裹，所有子组件共享同一 Provider 实例 |

## 编码规范

**编程语言：** TypeScript

**适用的语言规范技能：** ts-lang-spec

开发阶段编写代码时，必须遵循 ts-lang-spec 中定义的编码风格、命名约定、注释规范等要求。本次特别注意：
- keybindings/ 下 6 个新文件均带完整文件头版权块
- resolver.ts 的 chord 状态机逻辑加充分行内注释（解释前缀检测、context 优先级、escape quirk）
- useKeyboardInput 重写后，每个 action handler 加注释标明对应的原按键
- 纯函数（parser/match/resolver）全部带 JSDoc + @param + @returns
- import 顺序：外层包 → `../../` → `../` → `./`，组间空行

## 已知陷阱（开发实战踩坑记录）

> 以下两个陷阱在 ch12 开发中实际触发过，导致"按键完全无反应"的严重故障。后续按本文档开发时**必须**规避。

### 陷阱 1：contexts 列表遗漏 'Chat'（最致命）

**现象**：应用启动正常、按键事件进入 useInput 回调、handler 注册成功（registry 有 9 个 action），但**所有 Chat context 的 handler 都不执行**——字符不输入、Enter 无反应、Esc 无反应。

**根因**：Provider 的 useInput 回调里构造 contexts 列表时，若只写 `[...activeContextsRef.current, 'Global']`，则 contexts = `['Global']`（activeContexts 默认空集）。而 `useKeybinding` 不传 opts 时 context 默认 `'Chat'`——handler 过滤条件 `contexts.includes(entry.context)` 即 `['Global'].includes('Chat')` = **false**，所有 Chat handler 被跳过。

**正确写法**：
```typescript
// ❌ 错误：遗漏 Chat
const contexts = [...activeContextsRef.current, 'Global'];

// ✅ 正确：Chat 是默认主上下文，必须始终包含
const contexts = [...activeContextsRef.current, 'Chat', 'Global'];
```

**防御**：在 Provider 的 useInput 回调与 useKeybinding 的默认 context 两处加注释互相引用，标明"Chat 必须在 contexts 列表"。

### 陷阱 2：handler 注册存快照而非转发器（闭包冻结）

**现象**：contexts 修正后，handler 被调用了，但 handler 内部的 `setInput` / `input` / `commandMenu` 等闭包变量是**首次渲染的过期值**——setState 不生效或读到旧 state。

**根因**：`useEffect` 注册时若写 `entry.handler = handlerRef.current`，存的是注册那一刻的函数对象快照。虽然 `handlerRef.current = handler` 每次渲染更新 ref，但 registry 里的 entry.handler 不会跟着更新——它锁在首次渲染的闭包上。

**正确写法**：
```typescript
// ❌ 错误：存快照，冻结在首次渲染
const entry = { handler: handlerRef.current, context };

// ✅ 正确：存转发器，每次调用读最新 ref
const entry = {
  handler: (input, key) => handlerRef.current(input, key),
  context,
};
```

**防御**：useKeybinding 的 entry 构造处加注释标明"转发器模式，不可改为直接存 handlerRef.current"。

