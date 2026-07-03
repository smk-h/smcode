# 斜杠命令系统 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 新建 | `src/commands/types.ts` | SlashCommand / CommandSuggestion / CommandContext 类型定义 |
| 新建 | `src/commands/registry.ts` | 命令注册表 + 6 级匹配 + 解析 + 工具函数（isCommandInput/hasCommandArgs/getCommandQuery） |
| 新建 | `src/commands/builtin.ts` | 内置命令定义（clear/help/status/hello/review）+ 本地 handler |
| 新建 | `src/tui/components/CommandSuggestionList.tsx` | 命令菜单 UI（双列 + 整行染色 + 无匹配提示 + 滚动窗口） |
| 修改 | `src/tui/components/InputBar.tsx` | 接收 suggestions/selectedSuggestion props，在输入框下方渲染菜单（有建议时替换快捷提示行） |
| 新建 | `tests/commands/registry.test.ts` | registry 匹配/解析/工具函数单测 |
| 修改 | `src/tui/theme.ts` | 新增 suggestion 色（蓝紫 rgb(177,185,249)） |
| 修改 | `src/tui/app.tsx` | 接入命令系统：菜单状态 + updateSuggestions + executeCommand + CommandContext + 改造 useInput + 渲染菜单 |

## T1: 新增 suggestion 主题色

**文件：** `src/tui/theme.ts`
**依赖：** 无
**步骤：**
1. 在 `theme` 对象内（`statusText` 附近）新增字段：
   ```ts
   /** 斜杠命令菜单选中行高亮色（对齐 Claude Code darkTheme.suggestion 浅蓝紫） */
   suggestion: 'rgb(177,185,249)',
   ```
2. 保持 `as const` 与既有字段顺序风格不变，注释格式与现有字段一致。

**验证：** `npm run build` 编译通过（tsc 无报错）。

## T2: 定义命令类型

**文件：** `src/commands/types.ts`
**依赖：** 无
**步骤：**
1. 添加文件头版权注释块（复制 `session.ts`/`theme.ts` 格式，改 File name/Description）。
2. 从 `../app`（或独立类型处）import `DisplayMessage` 类型；从 `../../provider/types` import `TokenUsage`。
   - 若 `DisplayMessage` 当前未从 app 导出，先在 app.tsx 把它的类型声明 `export type DisplayMessage = ...` 暴露出来（仅类型导出，不影响运行时）。
3. 定义 `CommandBase`（name/aliases?/description/isHidden?）。
4. 定义 `LocalCommand`（type:'local' + handler）与 `PromptCommand`（type:'prompt' + prompt），导出联合 `SlashCommand = LocalCommand | PromptCommand`。
5. 定义 `CommandSuggestion`（command + matchedAlias?）。
6. 定义 `CommandContext`（addDisplayMessage/clearDisplayMessages/resetSession/tokenUsage/providerName/modelName/iteration/sendMessage/commands）。

**验证：** `npm run build` 编译通过；类型可在 IDE 中被正确导入与窄化（`cmd.type === 'local'` 后能访问 `cmd.handler`）。

## T3: 实现命令注册表与匹配引擎

**文件：** `src/commands/registry.ts`
**依赖：** T2
**步骤：**
1. 文件头版权注释块。
2. import `./builtin.js` 的 `BUILTIN_COMMANDS`（T4 才创建，本任务先写 import，T4 完成后一起编译）。
3. 实现 `getCommands()`：返回 `BUILTIN_COMMANDS`（readonly）。
4. 实现 `isCommandInput(input)`：`input.startsWith('/')`。
5. 实现 `hasCommandArgs(input)`：以 / 开头、含空格、且空格后有非空内容。
6. 实现 `getCommandQuery(input)`：去 / 后取首个空格前部分，转小写。
7. 实现 `findCommand(name)`：先精确名匹配（小写），再精确别名匹配（小写），返回首个命中。
8. 实现 `generateCommandSuggestions(input)`：
   - 非 / 开头或有参数 → 返回 `[]`。
   - 仅 /（query 为空）→ 返回全部命令（过滤 isHidden）的建议项。
   - 否则按 6 级优先级链扫描，用 `seen` Set 去重，别名命中填 `matchedAlias`：
     ① 精确名 == query ② 精确别名 == query ③ 名前缀（多条短名优先）④ 别名前缀 ⑤ 名包含 ⑥ 描述包含。
9. 实现 `parseSlashCommand(input)`：去 / 拆命令名与参数，`findCommand` 命中返回 `{command, args}`，否则 `null`。

**验证：** T4 完成后 `npm run build` 编译通过。

## T4: 定义内置命令

**文件：** `src/commands/builtin.ts`
**依赖：** T2
**步骤：**
1. 文件头版权注释块。
2. import 类型 `SlashCommand`、`CommandContext`。
3. 实现 `/clear`（local，alias `cls`）：handler 调 `ctx.clearDisplayMessages()` + `ctx.resetSession()`，返回 `'对话已清空'`。
4. 实现 `/help`（local，alias `?`、`h`）：handler 遍历 `ctx.commands`，拼成 `/name — description` 多行文本返回。
5. 实现 `/status`（local）：handler 返回多行文本，含 Provider 名、模型名、token 用量（prompt/completion/total）、当前迭代轮次。
6. 实现 `/hello`（prompt）：prompt = `'你好'`。
7. 实现 `/review`（prompt）：prompt = `'请审查当前项目的代码，指出可改进之处'`。
8. 导出 `BUILTIN_COMMANDS: SlashCommand[]`（上述 5 条）。

**验证：** `npm run build` 编译通过（与 T3 一起）。

## T5: 编写 registry 单测

**文件：** `tests/commands/registry.test.ts`
**依赖：** T3、T4
**步骤：**
1. import `bun:test` 的 `describe/it/expect`。
2. import registry 的所有导出函数。
3. 测 `isCommandInput`：`/x` → true，`x` → false，`` → false。
4. 测 `hasCommandArgs`：`/clear` → false，`/clear ` → false，`/clear x` → true。
5. 测 `getCommandQuery`：`/clear` → `'clear'`，`/CLEAR` → `'clear'`，`/clear x` → `'clear'`。
6. 测 `findCommand`：`'clear'` 命中 clear，`'cls'`（别名）命中 clear，`'nope'` → undefined。
7. 测 `generateCommandSuggestions`：
   - `'/'` → 返回全部命令。
   - `'/clear'` → 首项是 clear（精确名匹配）。
   - `'/c'` → clear 等名前缀在前，描述含 c 的在后。
   - `'/cls'` → clear 命中且 matchedAlias='cls'。
   - `'/zzz'` → 空数组。
   - `'/clear x'`（有参数）→ 空数组。
8. 测 `parseSlashCommand`：`'/clear'` → {command:clear, args:''}；`'/clear x y'` → {args:'x y'}；`'/nope'` → null。

**验证：** `bun test tests/commands/registry.test.ts` 全部通过。

## T6: 实现命令菜单 UI 组件

**文件：** `src/tui/components/CommandSuggestionList.tsx`
**依赖：** T1（theme.suggestion）、T2（CommandSuggestion 类型）
**步骤：**
1. 文件头版权注释块。
2. import smink `Box`/`Text`、`../theme`、`../commands/types`、`../commands/registry`（getCommandQuery/isCommandInput/hasCommandArgs，用于无匹配判定）。
3. 定义常量 `MAX_VISIBLE = 5`、`COMMAND_COL_WIDTH`（取 `Math.floor(columns * 0.4)` 或固定值，对齐 Claude Code maxNameWidth）。
4. 实现内部工具 `truncateToWidth(text, width)`（可从 agent-demo 移植；若已有则复用）。
5. 实现组件主体：
   - props：`{ suggestions, selectedIndex, query }`。
   - 无匹配（suggestions 为空）且有 query：渲染 `No commands match "/query"`（query 用 suggestion 色，其余 dim）。
   - 无匹配且无 query：返回 null。
   - 有匹配：按选中项居中计算 startIndex/endIndex 滚动窗口（对齐 Claude Code `startIndex = max(0, min(selected - floor(max/2), len - max))`）。
   - 每行：选中 → `<Text color={theme.suggestion} bold>`，非选中 → `<Text dimColor>`；左列 `/<name>` + 可选 ` (别名)` 固定宽，右列描述截断。**不做字符级高亮**。
   - **不画任何分隔线**（顶部/底部均无 border）：输入框的 borderBottom 已是输入区与菜单的唯一分隔，菜单自带分隔线会与之叠加产生重复横线。
6. 导出 `CommandSuggestionList`。

**验证：** `npm run build` 编译通过；组件可在 app 中被引用（T7 接入后实际渲染验证）。

## T7: app.tsx 接入命令系统

**文件：** `src/tui/app.tsx`
**依赖：** T1–T6 全部
**步骤：**
1. 在文件顶部 import：`CommandSuggestionList`、registry 函数（`generateCommandSuggestions`/`parseSlashCommand`/`isCommandInput`/`hasCommandArgs`）、types（`CommandContext`/`SlashCommand`/`CommandSuggestion`）。
2. 确保 `DisplayMessage` 类型已 `export type` 暴露（供 T2 import；若未导出则补导出）。
3. 在 App 组件内新增状态：`const [commandSuggestions, setCommandSuggestions] = useState<CommandSuggestion[]>([])`、`const [selectedSuggestion, setSelectedSuggestion] = useState(-1)`。
4. 实现 `updateSuggestions(value: string)`（useCallback）：非命令输入或有参数 → 清空建议与选中；否则 `setCommandSuggestions(generateCommandSuggestions(value))` + 选中默认置 0（列表非空时）。
5. 实现 `clearSuggestions()`：清空两个状态。
6. 构造 `CommandContext`（useMemo 或内联对象），字段：
   - `addDisplayMessage`：包 `setDisplayMessages(prev => [...prev, msg])`。
   - `clearDisplayMessages`：`setDisplayMessages([])`。
   - `resetSession`：`sessionRef.current = new ConversationSession(DEFAULT_SYSTEM_PROMPT)` + 重置 `setTokenUsage(INITIAL_TOKEN_USAGE)` + `setIteration(0)`。
   - `tokenUsage`/`providerName`/`modelName`/`iteration`：取现有状态。
   - `sendMessage`：引用现有 `sendMessage`。
   - `commands`：`getCommands()`。
7. 实现 `executeCommand(cmd: SlashCommand, args: string)`：`cmd.type === 'local'` → 调 `cmd.handler(ctx)`，返回 string 则 `addDisplayMessage({kind:'assistant', content: 返回值})`，出错 catch 后追加错误 assistant 消息；`cmd.type === 'prompt'` → `sendMessage(cmd.prompt)`。执行后 `setInput('')` + `clearSuggestions()`。
8. 改造 `useInput` 回调（在现有分支基础上，顺序按 ch05 → 菜单 → 普通）：
   - `Ctrl+C`/`Esc`（loading 态）：保留中断逻辑不变（最高优先）。
   - `Ctrl+O`：保留不变。
   - `key.tab` 且菜单存在：补全为 `/${suggestions[selected||0].command.name} `，`updateSuggestions` 后清空（补全不执行）。
   - `key.upArrow` 且菜单存在：循环上移选中（不 return 时回退到默认行为可省，菜单存在即拦截）。
   - `key.downArrow` 且菜单存在：循环下移选中。
   - `key.escape` 且菜单存在且非 loading：`clearSuggestions()`（关闭菜单）。
   - `key.return`：
     - 菜单存在且 selectedSuggestion≥0 且非 loading：`executeCommand(suggestions[selected].command, '')`。
     - 无菜单（或无选中）且 input 以 / 开头：`parseSlashCommand(input)` 命中 → `executeCommand`；未命中 → `sendMessage(input)`。
     - 否则：原有 `sendMessage(input)`。
   - `key.backspace/delete`：`setInput(prev => prev.slice(0,-1))` 后 `updateSuggestions(newVal)`。
   - 字符分支：`setInput(prev => prev + inputKey)` 后 `updateSuggestions(newVal)`。
9. 渲染区：菜单不独立插入，而是通过 `<InputBar>` 的 `suggestions={commandSuggestions}` 与 `selectedSuggestion={selectedSuggestion}` props 传入；由 InputBar 在输入框**下方**渲染菜单（有建议时替换快捷提示行，对齐 Claude Code PromptInputFooter）。app.tsx 不再直接引用 `CommandSuggestionList`/`getCommandQuery`（已移入 InputBar）。

**验证：**
- `npm run build` 编译通过。
- `npm start` 手动验证：键入 `/` 弹出菜单；`↑↓` 移动选中（整行蓝紫染色）；`/clear` 回车清空；`/help` 列出命令；`/status` 显示信息；`/hello` 触发模型回复；未知 `/xxx` 当普通文本发送；`Esc` 关菜单；loading 态 Ctrl+C 仍中断。

## 执行顺序

```
T1 (theme) ─────────────────────────────────┐
T2 (types) ─────┬───────────────────────────┤
                ├→ T4 (builtin) ─┐          │
                │                ├→ T3 (registry) ─→ T5 (test) ─┐
                └────────────────┘                              ├→ T7 (app 接入)
T1 → T6 (UI, 依赖 theme.suggestion + types) ────────────────────┘
```

- T1、T2 无依赖，可并行起步。
- T3 依赖 T2（类型）且 import T4（builtin），故 T2→T4→T3 串行，T3 编译需 T4 已就位。
- T5 依赖 T3+T4。
- T6 依赖 T1（色）+ T2（类型）。
- T7 依赖全部，最后做。
