# 第 12 章 Keybinding 引擎 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 新建 | `src/tui/keybindings/types.ts` | 类型定义（ParsedKeystroke / ResolveResult 等） |
| 新建 | `src/tui/keybindings/parser.ts` | 按键字符串解析与格式化 |
| 新建 | `src/tui/keybindings/match.ts` | Ink Key 与 ParsedKeystroke 匹配 |
| 新建 | `src/tui/keybindings/resolver.ts` | chord 状态机 + context 优先级解析 |
| 新建 | `src/tui/keybindings/defaultBindings.ts` | 默认绑定表 |
| 新建 | `src/tui/keybindings/KeybindingProvider.tsx` | Provider 组件 + useKeybinding hook |
| 重写 | `src/tui/app-hooks/useKeyboardInput.ts` | if 分支 → action handler 注册 |
| 修改 | `src/index.tsx` | App 外层包 KeybindingProvider |
| 新建 | `tests/keybindings/parser.test.ts` | parseKeystroke 单测 |
| 新建 | `tests/keybindings/match.test.ts` | matchKeystroke 单测 |
| 新建 | `tests/keybindings/resolver.test.ts` | resolveKey chord + context 单测 |
| 新建 | `tests/keybindings/defaultBindings.test.ts` | 绑定表断言单测 |

---

## T1: 新建 types.ts

**文件：** `src/tui/keybindings/types.ts`
**依赖：** 无
**步骤：**
1. 创建文件，带统一文件头（`File name: tui/keybindings/types.ts`，`Description: keybinding 引擎类型定义`）
2. 定义并导出 `ParsedKeystroke`：`{ key: string; ctrl: boolean; shift: boolean; alt: boolean }`，每个字段带 `//` 行尾注释
3. 定义并导出 `Chord = ParsedKeystroke[]`
4. 定义并导出 `ResolveResult` 联合类型（5 个变体：match/chord_started/chord_cancelled/unbound/none），match 变体含 `action: string`
5. 定义并导出 `KeybindingBlock`：`{ context: string; bindings: Record<string, string> }`
6. 定义并导出 `ChordState`：`{ pending: Chord | null }`

**验证：** `tsc --noEmit`（或 build）通过；`grep -c "export" src/tui/keybindings/types.ts` ≥ 5

---

## T2: 新建 parser.ts

**文件：** `src/tui/keybindings/parser.ts`
**依赖：** T1
**步骤：**
1. 创建文件，带统一文件头（`File name: tui/keybindings/parser.ts`，`Description: 按键字符串解析与格式化`）
2. `import type { ParsedKeystroke } from './types.js';`
3. 定义修饰符别名表 `const MODIFIER_ALIASES: Record<string, 'ctrl' | 'shift' | 'alt'>`：`ctrl`/`control`→`ctrl`、`shift`→`shift`、`alt`/`opt`/`option`/`meta`→`alt`
4. 定义键名别名表 `const KEY_ALIASES: Record<string, string>`：`esc`→`escape`、`return`→`enter`、`up`/`down`/`left`/`right`（原样保留）、`backspace`/`delete`→`backspace`
5. 实现 `export function parseKeystroke(str: string): ParsedKeystroke`：
   - 按 `+` 分割，最后一段为键名、其余为修饰符
   - 修饰符逐个查 MODIFIER_ALIASES（不命中则忽略）
   - 键名 toLowerCase 后查 KEY_ALIASES（不命中则原样用 toLowerCase 结果）
   - 返回 `{ key, ctrl, shift, alt }`（修饰符默认 false）
6. 实现 `export function formatKeystroke(ks: ParsedKeystroke): string`：
   - 拼接：`(ctrl?'ctrl+':'')+(shift?'shift+':'')+(alt?'alt+':'')+ks.key`

**验证：** `tests/keybindings/parser.test.ts` 全绿（T9）

---

## T3: 新建 match.ts

**文件：** `src/tui/keybindings/match.ts`
**依赖：** T1
**步骤：**
1. 创建文件，带统一文件头（`File name: tui/keybindings/match.ts`，`Description: Ink Key 与 ParsedKeystroke 匹配`）
2. `import type { Key } from '@smai-kit/smink';` `import type { ParsedKeystroke } from './types.js';`
3. 定义键名→Ink Key 字段映射表 `const KEY_TO_INK: Record<string, (key: Key) => boolean>`：`up`→`k.upArrow`、`down`→`k.downArrow`、`escape`→`k.escape`、`enter`→`k.return`、`tab`→`k.tab`、`backspace`→`k.backspace||k.delete`
4. 实现 `export function matchKeystroke(input: string, key: Key, target: ParsedKeystroke): boolean`：
   - 修饰符：`key.ctrl === target.ctrl && key.shift === target.shift && (key.meta === target.alt)`（alt 比对 meta）
   - 键名：若 target.key 在 KEY_TO_INK 中 → 用映射函数判定；否则 `input.toLowerCase() === target.key`
   - 两者都满足才返回 true

**验证：** `tests/keybindings/match.test.ts` 全绿（T10）

---

## T4: 新建 resolver.ts

**文件：** `src/tui/keybindings/resolver.ts`
**依赖：** T1、T2、T3
**步骤：**
1. 创建文件，带统一文件头（`File name: tui/keybindings/resolver.ts`，`Description: chord 状态机 + context 优先级按键解析`）
2. import types、parser 的 parseKeystroke、match 的 matchKeystroke
3. 实现 `export function buildKeystrokeFromInk(input: string, key: Key): ParsedKeystroke`：
   - 优先识别特殊键：`key.upArrow`→`{key:'up',...}`、`downArrow`→down、`escape`→escape、`return`→enter、`tab`→tab、`backspace||delete`→backspace
   - 否则取 `input`：`{ key: input.toLowerCase(), ctrl: key.ctrl, shift: key.shift, alt: key.meta }`
   - escape 时强制 `alt: false`（Ink quirk）
4. 实现 `export function resolveKey(input, key, chordState, blocks, contexts): ResolveResult`：
   - `const current = buildKeystrokeFromInk(input, key)`
   - `const testChord = chordState.pending ? [...chordState.pending, current] : [current]`
   - 把 blocks 按 context 顺序展开为绑定列表（contexts 在前、'Global' 兜底；同 context last-wins）。每条绑定为 `{ chord: ParsedKeystroke[], action: string | null }`（parseKeystroke 解析按键描述；支持 `+` 分隔的 chord 如 `'ctrl+x ctrl+k'` 按 ` ` 分割多段）
   - **前缀检测**：遍历全部绑定，若有任一 chord 长度 > testChord 且 testChord 是其前缀 → 设 pending、返回 `{ type: 'chord_started' }`
   - **精确匹配**：遍历绑定（last-wins），若 testChord 严格等于某 chord → 若 action 为 null 返回 `{ type: 'unbound' }`，否则清 pending 返回 `{ type: 'match', action }`
   - **有 pending 无匹配** → 清 pending、返回 `{ type: 'chord_cancelled' }`
   - **无 pending 无匹配** → 返回 `{ type: 'none' }`
   - 注意：resolveKey **不直接修改 chordState**，而是返回结果后由调用方（Provider）按 result.type 决定是否 set pending。但为简化，可在 chord_started 时就地 `chordState.pending = testChord`，cancelled/match/unbound 时 `chordState.pending = null`

**验证：** `tests/keybindings/resolver.test.ts` 全绿（T11）

---

## T5: 新建 defaultBindings.ts

**文件：** `src/tui/keybindings/defaultBindings.ts`
**依赖：** T1
**步骤：**
1. 创建文件，带统一文件头（`File name: tui/keybindings/defaultBindings.ts`，`Description: 默认按键绑定表`）
2. `import type { KeybindingBlock } from './types.js';`
3. 定义并导出：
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

**验证：** `grep -c "':" src/tui/keybindings/defaultBindings.ts` ≥ 8（8 个绑定）

---

## T6: 新建 KeybindingProvider.tsx

**文件：** `src/tui/keybindings/KeybindingProvider.tsx`
**依赖：** T1、T4、T5
**步骤：**
1. 创建文件，带统一文件头（`File name: tui/keybindings/KeybindingProvider.tsx`，`Description: keybinding React 集成层——Provider 与 useKeybinding hook`）
2. import：`react`（useRef/useCallback/useEffect）、`@smai-kit/smink`（useInput + Key type）、types、resolver、defaultBindings
3. 定义 `HandlerEntry`：`{ handler: (input: string, key: Key) => void; context: string }`
4. 实现 `export function KeybindingProvider({ children })`：
   - `bindingsRef = useRef(DEFAULT_BINDINGS)`
   - `chordStateRef = useRef<ChordState>({ pending: null })`
   - `chordTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)`
   - `activeContextsRef = useRef<Set<string>>(new Set())`
   - `handlerRegistryRef = useRef<Map<string, Set<HandlerEntry>>>(new Map())`
   - 用 Context（React.createContext）把后四个 ref 下发给子组件的 hook
   - 全局 `useInput((input, key) => { ... })`：
     - `const contexts = [...activeContextsRef.current, 'Chat', 'Global']`（**⚠️ 'Chat' 必须在列表里**——useKeybinding 默认 context='Chat'，遗漏会导致所有 Chat handler 被过滤、按键无反应。见 plan.md「已知陷阱 1」）
     - `const result = resolveKey(input, key, chordStateRef.current, bindingsRef.current, contexts)`
     - `switch(result.type)`：
       - `match`：查 handlerRegistry.get(result.action)，过滤出 context 命中 contexts 的 handler（last-wins），逐个调用；清 chord timeout
       - `chord_started`：设 chordTimeout（1 秒后清 pending）；不调 handler
       - `chord_cancelled`/`unbound`：清 timeout + pending；不调 handler
       - `none`：清 timeout（若有 pending）；若 input 是可见字符（`input.length===1 && !key.ctrl && !key.meta && !key.return && !key.escape && !key.tab`）→ 查 handlerRegistry.get('chat:type')，同样按 context 过滤后调用；否则放行
5. 实现 `export function useKeybinding(action, handler, opts?)`：
   - 从 Context 拿 handlerRegistryRef
   - `handlerRef = useRef(handler); handlerRef.current = handler;`（每次渲染更新 ref）
   - useEffect：构造 HandlerEntry，**entry.handler 必须是转发器** `(input, key) => handlerRef.current(input, key)`（**⚠️ 不可直接存 handlerRef.current 快照**——那会冻结在首次渲染闭包上，handler 拿不到最新 state。见 plan.md「已知陷阱 2」）；context 默认 'Chat'；add 到 registry；cleanup 时 delete
   - 依赖数组 `[action, context, ctx]`
6. 实现 `export function useRegisterKeybindingContext(name)`：
   - 从 Context 拿 activeContextsRef
   - useEffect：mount 时 `activeContextsRef.current.add(name)`；cleanup 时 `delete`
   - 依赖数组 `[name]`
7. 创建并导出 `KeybindingContext = createContext<...>(null)`

**验证：** `grep -n "export function\|export const" src/tui/keybindings/KeybindingProvider.tsx` 命中 4 处（Provider + useKeybinding + useRegisterKeybindingContext + Context）

---

## T7: 重写 useKeyboardInput.ts

**文件：** `src/tui/app-hooks/useKeyboardInput.ts`
**依赖：** T6
**步骤：**
1. 更新文件头 Description 为 `键盘输入路由 Hook——基于 keybinding 引擎的 action handler 注册`
2. 删除 `import { useInput } from '@smai-kit/smink';`，新增 `import { useKeybinding } from '../keybindings/KeybindingProvider.js';`
3. 删除 `KeyboardInputParams` 里的 `verbose` 字段（之前就注明"本 Hook 不直接用"，迁移后确认无引用）——**若 app.tsx 仍传 verbose 则保留字段**，避免破坏入参契约（保守起见保留）
4. 删除整个 `useInput((inputKey, key) => { ... })` 回调
5. 把原回调里的 10 个分支提取为 8 个 handler，每个用 `useKeybinding` 注册：
   - `useKeybinding('app:interrupt', () => { if (menuOpen()) return; if (loading) agentRunner.abort(); else onExit(); })`
   - `useKeybinding('chat:cancel', () => { if (menuOpen()) return; if (loading) agentRunner.abort(); else if (hasSuggestions) commandMenu.clear(); })`
   - `useKeybinding('chat:toggleVerbose', () => { if (menuOpen()) return; onToggleVerbose(); })`
   - `useKeybinding('chat:complete', () => { if (menuOpen() || !hasSuggestions) return; const r = commandMenu.applyCompletion(); if (r) { setInput(r.input); commandMenu.clear(); } })`
   - `useKeybinding('chat:navigateUp', () => { if (menuOpen() || !hasSuggestions) return; commandMenu.moveSelection('up'); })`
   - `useKeybinding('chat:navigateDown', () => { if (menuOpen() || !hasSuggestions) return; commandMenu.moveSelection('down'); })`
   - `useKeybinding('chat:submit', () => { if (menuOpen()) return; if (!input.trim() || loading) return; ...原 Enter 逻辑... })`
   - `useKeybinding('chat:backspace', () => { if (menuOpen()) return; ...原 Backspace 逻辑... })`
   - `useKeybinding('chat:type', (inputChar) => { if (menuOpen()) return; ...原字符追加逻辑，用 inputChar 替代 inputKey... })`
   - 其中 `menuOpen()` = `() => providerModel.menuState !== null`；`hasSuggestions` = `commandMenu.suggestions.length > 0`
6. 注意 `chat:type` 的 handler 收到的 input 参数是单字符（Provider 兜底传入），用它替代原 `inputKey`
7. 函数签名保持 `export function useKeyboardInput(params: KeyboardInputParams): void`

**验证：** `grep -n "key\.\(ctrl\|escape\|tab\|return\|upArrow\|downArrow\|backspace\)" src/tui/app-hooks/useKeyboardInput.ts` 零命中；`grep -c "useKeybinding" src/tui/app-hooks/useKeyboardInput.ts` ≥ 8

---

## T8: index.tsx 挂载 Provider

**文件：** `src/index.tsx`
**依赖：** T6
**步骤：**
1. `import { KeybindingProvider } from './tui/keybindings/KeybindingProvider.js';`
2. 在 render 调用处包裹：
```tsx
const instance = await render(
  <KeybindingProvider>
    <App ... />
  </KeybindingProvider>,
);
```

**验证：** `grep -n "KeybindingProvider" src/index.tsx` 命中 2 处（import + 包裹）

---

## T9: parser 单测

**文件：** `tests/keybindings/parser.test.ts`
**依赖：** T2
**步骤：**
1. `import { describe, expect, it } from 'bun:test'; import { parseKeystroke, formatKeystroke } from '../../src/tui/keybindings/parser.js';`
2. 测试组 `parseKeystroke`：
   - `'ctrl+c'` → `{ key:'c', ctrl:true, shift:false, alt:false }`
   - `'shift+tab'` → `{ key:'tab', ctrl:false, shift:true, alt:false }`
   - `'control+c'`（control 别名）→ ctrl:true
   - `'alt+x'` / `'meta+x'` / `'opt+x'`（alt 别名）→ alt:true
   - `'esc'` → `{ key:'escape', ... }`
   - `'return'` → `{ key:'enter', ... }`
   - `'up'` → `{ key:'up', ... }`
   - `'backspace'` / `'delete'` → `{ key:'backspace', ... }`
   - 大写 `'CTRL+C'` → ctrl:true, key:'c'
3. 测试组 `formatKeystroke`：
   - `{ key:'c', ctrl:true, shift:false, alt:false }` → `'ctrl+c'`
   - `{ key:'tab', ctrl:false, shift:true, alt:false }` → `'shift+tab'`

**验证：** `npm test` parser.test.ts 全绿

---

## T10: match 单测

**文件：** `tests/keybindings/match.test.ts`
**依赖：** T3
**步骤：**
1. import matchKeystroke + 构造 mock Key（全字段 false 的对象 + 覆盖单项为 true）
2. 测试组：
   - ctrl+c：`{ ctrl:true }` + input='c' → 匹配 `{ key:'c', ctrl:true }`
   - shift+tab：`{ shift:true, tab:true }` + input='' → 匹配 `{ key:'tab', shift:true }`
   - alt+x：`{ meta:true }` + input='x' → 匹配 `{ key:'x', alt:true }`（alt 比对 meta）
   - up：`{ upArrow:true }` → 匹配 `{ key:'up' }`
   - escape：`{ escape:true }` → 匹配 `{ key:'escape' }`
   - 修饰符不匹配：`{ ctrl:false }` vs target `{ ctrl:true }` → false

**验证：** `npm test` match.test.ts 全绿

---

## T11: resolver 单测

**文件：** `tests/keybindings/resolver.test.ts`
**依赖：** T4
**步骤：**
1. import resolveKey + 构造 mock Key + mock blocks/contexts
2. 测试组 `单键匹配`：
   - blocks=`[{context:'Chat', bindings:{'enter':'chat:submit'}}]`，按 enter → `{ type:'match', action:'chat:submit' }`
   - 按 'x'（无绑定）→ `{ type:'none' }`
3. 测试组 `context 优先级`：
   - blocks=`[{context:'Global', bindings:{'tab':'global'}}, {context:'Chat', bindings:{'tab':'chat'}}]`
   - contexts=`['Chat','Global']` → tab 命中 'chat'（Chat 在前）
   - contexts=`['Global']` → tab 命中 'global'
4. 测试组 `chord`：
   - blocks 含 `'ctrl+x ctrl+k':'kill'`（chord 两段）
   - 第一次按 ctrl+x → `{ type:'chord_started' }`，pending=[ctrl+x]
   - 第二次按 ctrl+k → `{ type:'match', action:'kill' }`，pending=null
   - 第一次 ctrl+x 后按其他键 → `{ type:'chord_cancelled' }`，pending=null
5. 测试组 `chord 前缀检测`：
   - blocks 同时含 `'ctrl+x':'single'` 和 `'ctrl+x ctrl+k':'kill'`
   - 按 ctrl+x → `{ type:'chord_started' }`（因为有更长 chord，优先等待）

**验证：** `npm test` resolver.test.ts 全绿

---

## T12: defaultBindings 单测

**文件：** `tests/keybindings/defaultBindings.test.ts`
**依赖：** T5
**步骤：**
1. import DEFAULT_BINDINGS
2. 断言：
   - 长度为 2（Global + Chat）
   - Global context 含 `ctrl+c` → `app:interrupt`
   - Chat context 含 7 个绑定（escape/ctrl+o/tab/up/down/enter/backspace）
   - 每个 action 名以 `app:` 或 `chat:` 开头

**验证：** `npm test` defaultBindings.test.ts 全绿

---

## T13: 编译与全量测试

**文件：** 无（验证任务）
**依赖：** T1~T12 全部完成
**步骤：**
1. `npm run build`——零错误（重点检查 Key 类型 import、JSX 语法、ref 类型）
2. `npm test`——全部用例通过：
   - 既有 tests/ 全绿（行为不变回归）
   - tests/keybindings/ 4 个新测试文件全绿
3. 手动走查（AC8）：启动应用，逐个验证按键——Enter 发送、Ctrl+C/Esc 中断、Ctrl+O 切换、Tab 补全、↑↓ 导航、Backspace 删除、字符输入

**验证：** `npm run build` exit 0；`npm test` 全绿

---

## 执行顺序

```
T1(types)──┬─ T2(parser) ── T9(parser 单测)
           ├─ T3(match) ─── T10(match 单测)
           ├─ T5(bindings)─ T12(bindings 单测)
           └─ T4(resolver)─ T11(resolver 单测，依赖 T2+T3)
                           │
                           └─ T6(Provider)─┬─ T7(重写 useKeyboardInput)─ T8(index.tsx)
                                           │
                                           └─ T13(全量编译+测试+走查)
```

推荐执行批次：
- **批次 1**（引擎核心，可并行）：T1、T2、T3、T5
- **批次 2**（依赖批次 1）：T4、T9、T10、T12
- **批次 3**（集成）：T6
- **批次 4**（迁移+挂载）：T7、T8
- **批次 5**（收尾）：T11、T13
