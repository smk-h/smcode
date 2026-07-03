# 斜杠命令系统 Plan

## 架构概览

本章在 smcode 的 TUI 层新增三个职责单元，并把它们接入现有 `app.tsx` 的输入链路。所有改动集中在 `src/tui/`，**不触碰** Provider / Agent / 工具层。

```
┌─────────────────────────────────────────────────────────────┐
│  app.tsx（主应用，改造 useInput + 接入命令执行）              │
│    │                                                         │
│    │  输入以 / 开头？                                          │
│    ├─ 是 → commands/registry.generateCommandSuggestions()    │
│    │        → CommandSuggestionList 渲染菜单                  │
│    │        → ↑↓/Tab/Enter/Esc 拦截（菜单态）                 │
│    │        → executeCommand(cmd, args, ctx)                  │
│    │             ├─ 本地命令 → handler(ctx)（清屏/列命令/状态）│
│    │             └─ 提示注入 → sendMessage(prompt)            │
│    └─ 否 → 原有 sendMessage 链路（不变）                       │
│                                                              │
│  新增模块：                                                   │
│    ① commands/types.ts       — SlashCommand / Suggestion 类型 │
│    ② commands/registry.ts    — 注册表 + 6 级匹配 + 解析        │
│    ③ components/CommandSuggestionList.tsx — 菜单 UI（双列+整行染色）│
│    ④ commands/builtin.ts     — 内置命令定义（clear/help/status…）│
└─────────────────────────────────────────────────────────────┘
```

四个新增单元的职责一句话：
- **类型层**（`commands/types.ts`）：定义命令联合类型与建议项，区分本地/提示注入两类。
- **注册表**（`commands/registry.ts`）：声明式命令数组 + 查询/匹配/解析三件套，移植并扩展 agent-demo 蓝本。
- **菜单 UI**（`components/CommandSuggestionList.tsx`）：双列布局，选中行蓝紫整行染色 + 加粗，非选中行暗淡，移植 agent-demo 的 `CommandSuggestionList` 并按 Claude Code 原版去掉字符级高亮。
- **内置命令**（`commands/builtin.ts`）：本地命令的 handler 实现 + 提示注入命令的 prompt 文本。

## 核心数据结构

### SlashCommand（命令联合类型）

判别联合，对应 spec F4 的两类命令。借鉴 Claude Code `Command` 联合但大幅简化（无 fork/JSX/MCP 等变体）：

```ts
// commands/types.ts

/** 两类命令共享的基类字段（对齐 Claude Code CommandBase） */
interface CommandBase {
  /** 命令唯一标识（不含 /），如 "clear" */
  name: string;
  /** 别名列表（可选），如 ["cls"]；查询/补全时别名命中会展示 (别名) */
  aliases?: string[];
  /** 一句话描述，显示在菜单右列 */
  description: string;
  /** 是否从菜单隐藏（本章内置命令均不隐藏，预留扩展） */
  isHidden?: boolean;
}

/** 本地命令：带副作用，不经过模型 */
interface LocalCommand extends CommandBase {
  type: 'local';
  /** 执行体，接收命令上下文，可读写展示与会话状态 */
  handler: (ctx: CommandContext) => void | string;
}

/** 提示注入命令：把 prompt 当用户消息发给模型 */
interface PromptCommand extends CommandBase {
  type: 'prompt';
  /** 注入的用户消息文本 */
  prompt: string;
}

/** 斜杠命令 = 本地命令 | 提示注入命令 */
export type SlashCommand = LocalCommand | PromptCommand;
```

### CommandSuggestion（建议项）

匹配引擎的输出，对应 Claude Code `SuggestionItem` 的简化版：

```ts
// commands/types.ts

/** 一条命中建议，携带命令对象与命中别名（用于展示 "(别名)"） */
export interface CommandSuggestion {
  /** 命中的命令对象 */
  command: SlashCommand;
  /** 命中的别名（仅当用户输入匹配的是别名时填，用于菜单展示） */
  matchedAlias?: string;
}
```

### CommandContext（本地命令执行上下文）

本地命令 handler 需要读写 app 状态。把所需能力收敛成一个 context，避免 handler 直接耦合整个 App：

```ts
// commands/types.ts

/** 本地命令执行上下文：app.tsx 注入的最小能力集 */
export interface CommandContext {
  /** 追加一条展示消息（本地命令用它输出结果，如 /help / /status） */
  addDisplayMessage: (message: DisplayMessage) => void;
  /** 清空展示消息列表（/clear 用） */
  clearDisplayMessages: () => void;
  /** 重置会话历史（/clear 用，内部重建 ConversationSession） */
  resetSession: () => void;
  /** 当前 token 用量（/status 用） */
  tokenUsage: TokenUsage;
  /** 当前 Provider 显示名与模型名（/status 用） */
  providerName: string;
  modelName: string;
  /** 当前 ReAct 循环迭代轮次（/status 用） */
  iteration: number;
  /** 把文本作为用户消息发给模型（供极少数本地命令回退到对话，本章内置命令不直接用） */
  sendMessage: (text: string) => void;
  /** 全部命令列表（/help 用） */
  commands: readonly SlashCommand[];
}
```

> `DisplayMessage` 复用 app.tsx 现有类型（kind: 'user' | 'assistant' | 'tool'）。本地命令主要追加 `{ kind: 'assistant', content: '...' }` 形式的纯文本结果行。

## 模块设计

### 模块 A：commands/types.ts
**职责：** 定义 `SlashCommand` / `CommandSuggestion` / `CommandContext` 类型。
**对外接口：** 上述三个类型导出。
**依赖：** 仅类型依赖 `DisplayMessage`（从 app 或独立 types 引入）、`TokenUsage`（从 provider/types 引入）。

### 模块 B：commands/registry.ts
**职责：** 命令注册表 + 查询/匹配/解析三件套。移植 agent-demo 蓝本的 6 级匹配，扩展为支持 `SlashCommand` 联合类型与别名补全。
**对外接口：**

```ts
// commands/registry.ts

/** 内置命令注册表（从 builtin.ts 注入，registry 只持引用，便于测试替换） */
export function getCommands(): readonly SlashCommand[];

/** 按精确名/精确别名查找命令（Enter 执行 / Tab 补全定位用） */
export function findCommand(name: string): SlashCommand | undefined;

/** 按输入生成建议列表（菜单展示用），实现 spec F2 六级优先级 */
export function generateCommandSuggestions(input: string): CommandSuggestion[];

/** 解析输入为 { 命令对象, 参数 }，未命中返回 null（Enter 执行用） */
export function parseSlashCommand(input: string): { command: SlashCommand; args: string } | null;

/** 输入是否以 / 开头（spec F1 触发判定） */
export function isCommandInput(input: string): boolean;

/** 输入是否已含实际参数（spec F1：有参数则隐藏菜单） */
export function hasCommandArgs(input: string): boolean;

/** 从输入提取查询词（去 / 与参数，转小写） */
export function getCommandQuery(input: string): string;
```

**匹配优先级实现**（generateCommandSuggestions 内部，对齐 spec F2 与 Claude Code 排序链）：
1. 精确名 == query
2. 精确别名 == query
3. 名前缀 startsWith(query)，多条时短名优先
4. 别名前缀 startsWith(query)
5. 名包含 includes(query)
6. 描述包含 includes(query)

每级用 `seen` Set 去重（同一命令只取最高优先级命中），别名命中时填充 `matchedAlias`。

**依赖：** types.ts、builtin.ts（命令数组来源）。

### 模块 C：commands/builtin.ts
**职责：** 声明并导出内置命令数组，实现本地命令 handler。
**对外接口：** `export const BUILTIN_COMMANDS: SlashCommand[]`
**内置命令清单：**

| name | type | aliases | 行为 |
|------|------|---------|------|
| `clear` | local | `cls` | 清空 displayMessages、重建 session（保留 systemPrompt）、重置 tokenUsage 与 iteration |
| `help` | local | `?`、`h` | 追加一条 assistant 文本，列出全部命令的 `/name — description` |
| `status` | local | — | 追加一条 assistant 文本，显示 Provider、模型、token 用量、当前迭代轮次 |
| `hello` | prompt | — | 注入「你好」（沿用蓝本示例，便于验收提示注入链路） |
| `review` | prompt | — | 注入「请审查当前项目的代码」类指令 |

> 本地命令 handler 返回 `void`（直接通过 ctx 改状态）或 `string`（返回文本则由执行器追加为 assistant 消息）。本章 `/help` `/status` 用返回 string 的简洁写法，`/clear` 用 ctx.clearDisplayMessages + ctx.resetSession 的副作用写法。

**依赖：** types.ts。

### 模块 D：components/CommandSuggestionList.tsx
**职责：** 渲染命令菜单。移植 agent-demo 的 `CommandSuggestionList`，按 spec F6 调整为「整行染色、无字符级高亮」。
**对外接口：**

```tsx
// components/CommandSuggestionList.tsx
export function CommandSuggestionList(props: {
  suggestions: CommandSuggestion[];
  selectedIndex: number;
  /** 当前查询词（仅用于无匹配提示展示，不用于字符高亮） */
  query: string;
}): React.JSX.Element | null;
```

**渲染规则（对齐 Claude Code 原版 + spec F6）：**
- 选中行：`<Text color={theme.suggestion} bold>`，命令名与描述整行蓝紫染色。
- 非选中行：`<Text dimColor>`，暗淡。
- 左列命令名 `/<name>`，固定宽度（`maxColumnWidth`，上限 `columns * 0.4`，对齐 Claude Code `maxNameWidth`）。
- 右列描述，剩余宽度按 `truncateToWidth` 截断。
- 命中别名时名称后追加 ` (别名)`。
- 列表超过 `MAX_VISIBLE`（=5）时按选中项居中滚动窗口（对齐 Claude Code `startIndex`/`endIndex` 计算）。
- 无匹配且有查询词时，渲染 `No commands match "/query"`（对齐 Claude Code）。
- **不做**字符级命中高亮（删除蓝本里的 `HighlightText` 逐字符分色逻辑）。
- **不画分隔线**：菜单顶部/底部均不渲染 border——输入框的 `borderBottom` 已是输入区与菜单之间的唯一分隔，菜单再画分隔线会与之叠加产生重复横线。

**依赖：** smink `Box`/`Text`、theme.ts、types.ts。

### 模块 E：theme.ts（扩展）
**职责：** 新增 `suggestion` 色与可能的 `matchDim`（非选中行暗淡复用现有 `dim`）。
**改动：** 在现有 theme 对象新增：
```ts
/** 斜杠命令菜单选中行高亮色（对齐 Claude Code darkTheme.suggestion 浅蓝紫） */
suggestion: 'rgb(177,185,249)',
```
**依赖：** 无。

### 模块 F：app.tsx（改造）
**职责：** 接入命令系统，改造 `useInput`，渲染菜单，提供 CommandContext。
**改动点（对齐现有结构）：**
1. 新增状态：`commandSuggestions`（CommandSuggestion[]）、`selectedSuggestion`（number，-1 表无选中）。
2. 新增 `updateSuggestions(value)`：输入变化时调用 `generateCommandSuggestions`，更新列表与默认选中（列表非空 → 0）。
3. 新增 `executeCommand(cmd, args)`：按 `cmd.type` 分发——local 调 `handler(ctx)` 或追加其返回文本；prompt 调 `sendMessage(prompt)`。执行后 `setInput('')` + 清空建议。
4. 构造 `CommandContext`（用现有 `setDisplayMessages` / `sessionRef` / `tokenUsage` 等），其中 `resetSession` 实现为 `sessionRef.current = new ConversationSession(DEFAULT_SYSTEM_PROMPT)`（重建而非加 reset 方法，符合 N2 不改非 TUI 层）。
5. 改造 `useInput` 回调（在现有 Ctrl+C/Esc/Ctrl+O/Enter/Backspace/字符分支基础上）：
   - `loading` 态 Ctrl+C/Esc 仍优先中断（保留 ch05 语义）。
   - 菜单存在时拦截 `↑/↓`（循环）、`Tab`（补全不执行）、`Enter`（执行选中/精确命中）、`Esc`（关闭菜单）。
   - `Enter`（无菜单）+ 输入以 `/` 开头：`parseSlashCommand` 命中则执行，未命中当普通文本发送。
   - 字符/Backspace 分支：更新 input 后调 `updateSuggestions(newVal)`。
   - 渲染区：菜单不单独渲染，而是通过 InputBar 的 `suggestions`/`selectedSuggestion` props 传入，由 InputBar 在输入框**下方**渲染（有建议时替换快捷提示行为菜单，对齐 Claude Code PromptInputFooter 替换语义）。
6. `loading` 态：菜单可浏览（↑/↓/Tab 补全可用），但 `Enter` 执行被禁用（与现有 `loading` 禁 sendMessage 一致）。

### 模块 G：components/InputBar.tsx（改造）
**职责：** 接收命令建议 props，在输入框下方渲染菜单（对齐 Claude Code PromptInputFooter 替换语义）。
**改动点：**
1. InputBarProps 新增 `suggestions?: CommandSuggestion[]`、`selectedSuggestion?: number`。
2. 底部区域改为二选一渲染：`suggestions` 非空 → 渲染 `<CommandSuggestionList>`；为空 → 渲染原快捷提示行。
3. InputBar 内部 import `CommandSuggestionList` 与 `getCommandQuery`（菜单的 query 由 InputBar 用自身 value 计算，app.tsx 不再直接引用这两个）。
4. `CommandSuggestionList` 复用模块 D 的实现（双列、整行染色、滚动窗口、无匹配提示）。

## 模块交互

**按键 → 建议更新（每次输入变化）：**
```
用户按键 → useInput 字符分支 → setInput(newVal) → updateSuggestions(newVal)
  → registry.generateCommandSuggestions(newVal) → setCommandSuggestions + setSelectedSuggestion(0)
  → CommandSuggestionList 重渲染
```

**Enter 执行（菜单存在）：**
```
Enter（菜单存在，selectedSuggestion≥0）
  → executeCommand(suggestions[selected].command, '')
    → cmd.type === 'local' ? handler(ctx) : sendMessage(cmd.prompt)
  → setInput('') + 清空建议
```

**Enter 执行（无菜单，/ 开头）：**
```
Enter（无菜单，input 以 / 开头）
  → registry.parseSlashCommand(input)
    → 命中 → executeCommand(cmd, args)
    → 未命中 → sendMessage(input)（当普通文本）
```

**Tab 补全：**
```
Tab（菜单存在）→ applyCompletion(suggestions[selected||0])
  → setInput(`/${cmd.name} `) + 清空建议（不执行）
```

## 文件组织

```
src/
├── commands/                            — 【新建目录】命令业务逻辑层（不依赖 tui）
│   ├── types.ts                         — SlashCommand / CommandSuggestion / CommandContext
│   ├── registry.ts                      — 注册表 + 6 级匹配 + 解析 + 工具函数
│   └── builtin.ts                       — 内置命令定义与 handler
└── tui/
    ├── app.tsx                          — 改造：useInput + 菜单状态 + CommandContext + 渲染
    ├── theme.ts                         — 扩展：新增 suggestion 色
    └── components/
        ├── CommandSuggestionList.tsx    — 【新建】命令菜单 UI（双列 + 整行染色）
        └── InputBar.tsx                 — 改造：接收 suggestions/selectedSuggestion，在输入框下方渲染菜单（有建议时替换快捷提示行）
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 模糊匹配引擎 | **手写 6 级匹配**（移植蓝本），不引入 Fuse.js | spec N1 不引入新依赖；内置命令 ≤ 数十条，Fuse.js 的位运算评分是过度设计；蓝本的 6 级优先级链已覆盖 Claude Code 的排序语义 |
| 高亮方式 | **整行染色**（选中蓝紫+加粗，非选中 dimColor），无字符级命中高亮 | 用户已确认对齐 Claude Code 原版；蓝本的 HighlightText 字符级高亮删除 |
| 高亮颜色 | **新增 theme.suggestion = `rgb(177,185,249)`**（蓝紫，对齐 Claude darkTheme） | 用户已确认对齐 Claude 原版色值；集中管理便于后续主题切换 |
| /clear 实现 | **app 层重建 session**（`new ConversationSession(DEFAULT_SYSTEM_PROMPT)`），不给 session 加 reset 方法 | N2 约束不改非 TUI 层；session 的 `_messages` 是 private，重建比加公开 reset 更内聚 |
| 命令类型建模 | **判别联合** `LocalCommand | PromptCommand`（type 字段区分） | 对齐 Claude Code Command 联合；handler 与 prompt 互斥，联合比单一类型加可选字段更安全（TS 窄化） |
| 菜单渲染位置 | **输入框下方**（InputBar 内部，有建议时替换快捷提示行） | 对齐 Claude Code 源码实证：PromptInputFooter（含 Suggestions）渲染在输入框（textInputElement）之后；有建议时 Footer 整体替换为 Suggestions 列表，无建议时显示快捷键行。把 suggestions 作为 InputBar 的 props 传入，由 InputBar 在内部切换两种形态，自然实现「输入框 → 下方菜单」的布局 |
| 命令执行入口 | **单一 executeCommand(cmd, args, ctx)**，按 type 分发 | 收敛执行逻辑，便于后续加错误处理与日志；本地/提示注入的差异隔离在 handler 与 sendMessage 之间 |
| loading 态行为 | **菜单可浏览、Tab 可补全、Enter 禁执行** | 与现有 loading 禁 sendMessage 一致；保留浏览能力，用户可在 Agent 运行时预选下一命令 |
| 别名命中展示 | **名称后追加 ` (别名)`** | 对齐 Claude Code `createCommandSuggestionItem`；让用户知道命中的是哪个别名 |
| 注册表与内置命令分离 | **registry.ts 持引用，builtin.ts 提供数据** | registry 可被测试替换；后续磁盘命令只需追加来源合并进 getCommands |
| 命令层目录归属 | **`src/commands/` 独立于 `src/tui/`** | 命令定义/匹配/执行是业务逻辑，不属于 UI 层；CommandContext 只暴露最小能力（清屏/重置/查询），不反向依赖 tui 的 DisplayMessage，保持 commands 层可独立测试 |
| 菜单分隔线归属 | **菜单不自带分隔线**，由输入框 borderBottom 唯一承担 | 菜单渲染在输入框正下方，若菜单内部再画「列头分隔线」会与输入框 borderBottom 叠加，导致输入框下方出现重复横线。CommandSuggestionList 不渲染任何 border，顶部与底部均无分隔线 |

## 编码规范

**编程语言：** TypeScript

**适用的语言规范技能：** ts-lang-spec

开发阶段编写代码时，必须遵循 ts-lang-spec 中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。同时遵循 smcode 既有约定：
- 文件头版权注释块（与现有 `session.ts`/`theme.ts` 一致格式）。
- smink 的 `Box`/`Text`/`useInput` 等 API 用法与现有 `app.tsx`、`InputBar.tsx` 保持一致。
- 颜色一律走 `theme` 对象，不内联色值（对齐现有组件做法）。
