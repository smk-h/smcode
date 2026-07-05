# 第 12 章 Keybinding 引擎 Spec

## 背景

smcode 当前的键盘输入全部硬编码在 `useKeyboardInput`（`src/tui/app-hooks/useKeyboardInput.ts`）的一个 `useInput` 回调里——10 个 if 分支按顺序匹配按键（Ctrl+C / Esc / Ctrl+O / Tab / ↑↓ / Enter / Backspace / 字符）。这种方式有两个问题：

- **不可扩展**：新增一个按键交互（如 ch13 的 Shift+Tab 模式切换）只能在 if 链里插分支，分支越多越难维护，且无法处理按键冲突（不同场景下同一按键应有不同行为）
- **无上下文隔离**：当前靠 `if (providerModel.menuState !== null) return` 这种前置守卫做"菜单打开时让出按键"，但无法表达"Confirmation 对话框打开时 ↑↓ 用于选项导航而非命令菜单导航"这类上下文优先级

Claude Code（`claude-code/claude-code-source/src/keybindings/`）用一套 keybinding 引擎解决这些问题：按键绑定到具名 action、action 按 context 分组、context 按优先级匹配、支持 chord（按键序列）。本章为 smcode 引入同款引擎，并把既有按键迁移过去。

## 目标

- G1：引入 keybinding 引擎——按键序列（chord）解析、context 优先级匹配、修饰符处理
- G2：把 `useKeyboardInput` 的 10 个硬编码分支迁移到 keybinding 引擎，迁移后行为逐字一致
- G3：引擎以 Provider + Hook 模式提供：`KeybindingProvider` 持有绑定表与状态，`useKeybinding(action, handler)` 注册 handler
- G4：默认绑定表集中定义（`defaultBindings.ts`），新增按键只需加一行绑定 + 注册一个 handler，不改输入路由主逻辑
- G5：所有既有行为完全不变——同样的按键触发同样的效果，既有测试全绿

## 功能需求

- **F1：按键解析（parser）**——把按键描述字符串解析为结构化按键对象
  - F1.1：定义 `ParsedKeystroke` 类型：`{ key: string; ctrl: boolean; shift: boolean; alt: boolean }`（alt 与 meta 合并）
  - F1.2：实现 `parseKeystroke(str: string): ParsedKeystroke`：解析形如 `ctrl+c` / `shift+tab` / `enter` / `up` 的字符串；支持修饰符 `ctrl`/`control`、`shift`、`alt`/`opt`/`meta`/`option`；键名大小写不敏感；支持别名（`esc`→`escape`→转 Ink 的 escape、`return`→`enter`、`up/down/left/right`→方向键）
  - F1.3：实现 `formatKeystroke(ks: ParsedKeystroke): string`：反向格式化为规范字符串（供调试与未来 UI 显示）

- **F2：按键匹配（match）**——把 Ink 的 `useInput(input, key)` 参数匹配到 `ParsedKeystroke`
  - F2.1：实现 `matchKeystroke(input: string, key: InkKey, target: ParsedKeystroke): boolean`
  - F2.2：修饰符匹配规则：`ctrl` 与 `shift` 精确比对；`alt` 与 `meta` 合并比对（终端无法区分，Ink 的 `key.meta` 涵盖两者）
  - F2.3：键名匹配规则：方向键匹配 Ink 的 `key.upArrow/downArrow`；`escape` 匹配 `key.escape`；`return` 匹配 `key.return`；`tab` 匹配 `key.tab`；`backspace` 匹配 `key.backspace/delete`；普通字符匹配 `input` 参数

- **F3：chord 状态机（resolver）**——支持两段式按键序列
  - F3.1：定义 `ChordState`：`{ pending: ParsedKeystroke[] | null }`
  - F3.2：实现 `resolveKey(input, key, chordState, bindings, contexts): ResolveResult`：
    - 构建当前 keystroke，与 pending 组合成 testChord
    - 在激活的 context 列表（按优先级）中查找匹配的绑定
    - 若 testChord 是某个更长 chord 的前缀 → 返回 `{ type: 'chord_started' }`，更新 chordState.pending
    - 若 testChord 精确匹配某绑定 → 返回 `{ type: 'match', action }`，清空 pending
    - 若有 pending 但无匹配 → 返回 `{ type: 'chord_cancelled' }`，清空 pending
    - 若无 pending 且无匹配 → 返回 `{ type: 'none' }`
  - F3.3：chord 超时：pending 状态超过 1 秒自动清空（防止用户按了一半放弃后状态残留）

- **F4：绑定表（defaultBindings）**——集中定义默认按键绑定
  - F4.1：定义 `KeybindingBlock`：`{ context: string; bindings: Record<string, string> }`（键为按键描述字符串，值为 action 名）
  - F4.2：定义 `DEFAULT_BINDINGS: KeybindingBlock[]`，含两个 context：
    - `Global`：`ctrl+c` → `app:interrupt`（承载"中断或退出"语义，handler 内部按 loading 分流）
    - `Chat`：`escape` → `chat:cancel`、`ctrl+o` → `chat:toggleVerbose`、`tab` → `chat:complete`、`up` → `chat:navigateUp`、`down` → `chat:navigateDown`、`enter` → `chat:submit`、`backspace` → `chat:backspace`
  - F4.3：字符输入（非修饰符可见字符）不走绑定表——作为兜底的 `chat:type` action，在 resolver 返回 `none` 时由 Provider 兜底处理

- **F5：Provider 与 Hook**——React 集成层
  - F5.1：`KeybindingProvider` 组件：持 `bindings`（默认绑定表）、`pendingChordRef`（chord 状态 ref）、`activeContextsRef`（激活上下文集合 ref）、`handlerRegistryRef`（action → handler 集合的 Map）；内部用一个 `useInput` 做全局拦截与分发
  - F5.2：`useKeybinding(action: string, handler: (input: string, key: InkKey) => void, opts?: { context?: string })`：注册 handler 到 handlerRegistry；组件卸载时自动注销
  - F5.3：Provider 的全局 `useInput` 流程：收到按键 → 调 `resolveKey` → 按 result.type 分发：
    - `match` → 找到 action 的所有 handler 调用，消费按键（不向下传递）
    - `chord_started` → 设 pending，消费按键
    - `chord_cancelled` / `unbound` → 清 pending，消费按键
    - `none` → 若是可见字符，触发 `chat:type` 兜底；否则放行（不消费）
  - F5.4：context 优先级：`[...activeContexts, 'Chat', 'Global']`——**'Chat' 是默认主上下文，必须始终在列表里**（useKeybinding 不传 opts 时 context 默认 'Chat'）；activeContexts 通过 `useRegisterKeybindingContext(name)` 注册（组件 mount 加入、unmount 移除）；同 context 内 last-wins（后注册的 handler 优先）。handler 过滤条件为 `contexts.includes(entry.context)`——若 'Chat' 不在 contexts 列表，所有 Chat handler 被跳过
  - F5.5：handler 注册必须用**转发器模式**——registry 里存的 entry.handler 是 `(input, key) => handlerRef.current(input, key)`，每次调用读最新 handlerRef.current；不可直接存 handlerRef.current 快照（会冻结在首次渲染闭包上）
  - F5.6：Provider 包裹在 App 根节点（`src/index.tsx` 的渲染树顶层），所有子组件的 `useKeybinding` 都注册到同一个 Provider

- **F6：迁移 useKeyboardInput**——把既有 10 个分支改为 action handler 注册
  - F6.1：`useKeyboardInput` 改为用 `useKeybinding` 注册各 action 的 handler，handler 内部逻辑与当前 if 分支逐字一致
  - F6.2：action 映射（详见 G2 的表）：
    - `app:interrupt`：loading 时 abort、否则 exit（原 Ctrl+C 逻辑）
    - `chat:cancel`：loading 时 abort、菜单打开时 close（原 Esc 逻辑）
    - `chat:toggleVerbose`：原 Ctrl+O 逻辑
    - `chat:complete`：原 Tab 补全逻辑
    - `chat:navigateUp` / `chat:navigateDown`：原 ↑↓ 逻辑
    - `chat:submit`：原 Enter 逻辑（命令执行优先、回退普通发送）
    - `chat:backspace`：原 Backspace 逻辑
    - `chat:type`：原字符追加逻辑（Provider 兜底触发）
  - F6.3：OverlayMenu 打开时的按键让出：菜单组件用 `useRegisterKeybindingContext('OverlayMenu')` 注册上下文，且 OverlayMenu 自身的 `useInput` 优先级更高（或保留当前 `menuState !== null` 守卫——由 plan 决定，行为不变即可）
  - F6.4：迁移完成后，`useKeyboardInput` 内部不再有任何 `if (key.xxx)` 分支——全部走 action handler

## 非功能需求

- **N1：行为不变（回归守护）**——迁移后所有按键行为与迁移前逐字一致；既有测试全绿；手动走查每个按键场景效果不变
- **N2：性能**——keybinding 解析是纯函数 + ref 状态，不触发 React 重渲染；每次按键的解析开销可忽略（绑定表规模 < 20 条）
- **N3：类型严格**——`tsc -p tsconfig.json` 编译通过；ParsedKeystroke / ResolveResult 等类型完整
- **N4：代码规范**——遵循 ts-lang-spec；新建模块带完整文件头版权块与 JSDoc
- **N5：可扩展性**——新增按键只需：① 在 defaultBindings 加一行绑定；② 用 useKeybinding 注册 handler。不改 Provider 主逻辑、不改 resolver

## 不做的事

- **不做** plan mode / Shift+Tab 模式切换——ch13 的范围
- **不做**用户自定义配置文件加载（`~/.smcode/keybindings.json`）——绑定表内置于代码
- **不做**平台自适应（Windows meta+m 替代 shift+tab 等）——后续按需加
- **不做** keybinding 校验/冲突检测工具
- **不做** keybinding 帮助菜单 UI
- **不做** `super`/`cmd`/`win` 修饰符——终端通常无法送达，且当前无需求
- **不做** chord 超时的可配置化——固定 1 秒
- **不改** OverlayMenu / InputBar 等组件的内部按键处理——它们各自的 useInput 保留（只迁移 useKeyboardInput）

## 验收标准

- **AC1（F1）parser**：`parseKeystroke('ctrl+c')` 返回 `{ key:'c', ctrl:true, shift:false, alt:false }`；`parseKeystroke('shift+tab')` 解析正确；`parseKeystroke('return')` 等价于 `enter`（验证：单测）
- **AC2（F2）match**：Ink 的 `key.ctrl && input==='c'` 匹配到 `parseKeystroke('ctrl+c')`；方向键/escape/return/tab/backspace 各自匹配正确（验证：单测）
- **AC3（F3）chord**：定义两段 chord 绑定（如测试用 `ctrl+x ctrl+k`），按 ctrl+x 后 1 秒内按 ctrl+k 触发 action；超时或按其他键取消 chord（验证：单测模拟按键序列）
- **AC4（F4）绑定表**：`DEFAULT_BINDINGS` 含 Global 与 Chat 两个 context；Chat context 含 escape/ctrl+o/tab/up/down/enter/backspace 七个绑定（验证：审查 defaultBindings.ts）
- **AC5（F5）Provider+Hook**：`KeybindingProvider` 包裹 App 根节点；`useKeybinding(action, handler)` 可注册并触发（验证：审查 index.tsx + 单测 mock provider）
- **AC6（F6）迁移完整**：`useKeyboardInput` 内部零 `if (key.xxx)` 分支，全部走 useKeybinding 注册的 handler（验证：`grep -n "key\.\(ctrl\|escape\|tab\|return\|upArrow\|downArrow\|backspace\)" src/tui/app-hooks/useKeyboardInput.ts` 零命中）
- **AC7（N1）回归**：`npm run build` 编译通过；`npm test` 既有全部用例通过（验证：构建 + 测试输出）
- **AC8（端到端，手动）**：启动应用，逐个走查按键——发消息（Enter）、中断（Ctrl+C/Esc）、切换 verbose（Ctrl+O）、命令补全（Tab）、菜单导航（↑↓）、删除（Backspace）、字符输入——全部与迁移前一致（验证：人工走查）
