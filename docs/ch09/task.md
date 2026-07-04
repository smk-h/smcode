# 第 9 章 系统架构优化 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 新建 | `src/tui/types.ts` | `DisplayMessage` 类型族（外迁自 app.tsx） |
| 新建 | `src/tui/constants/app.ts` | 展示常量归集（DEFAULT_SYSTEM_PROMPT 等） |
| 修改 | `src/tools/registry.ts` | 新增 `createToolRegistry` 工厂导出 |
| 新建 | `src/tui/hooks/useChatMessages.ts` | 会话 + 展示消息 + 流式精准写入（F1.1+F2） |
| 新建 | `src/tui/hooks/useTurnProgress.ts` | 计时器/思考状态机/完成式/轮次（F1.6） |
| 新建 | `src/tui/hooks/useProviderModel.ts` | Provider/Model 状态与切换（F1.4） |
| 新建 | `src/tui/hooks/useAgentRunner.ts` | Agent 构造/事件流消费（F1.2） |
| 新建 | `src/tui/hooks/useCommandMenu.ts` | 命令建议/选中/补全/分发（F1.3） |
| 新建 | `src/tui/hooks/useKeyboardInput.ts` | 键盘路由（F1.5） |
| 重写 | `src/tui/app.tsx` | 薄组件：组合 Hook + 渲染（F4，936→<200 行） |
| 新建 | `tests/tui/useChatMessages.test.ts` | 流式精准更新逻辑单测（N4） |
| 新建 | `tests/tui/` 目录 | 承载新增测试 |

> 总计：新建 9 个文件 + 修改 1 个文件 + 重写 1 个文件。`src/` 下其余模块（agent/tools/provider/commands/config/conversation/debug）不动。

---

## T1: 新建 `src/tui/types.ts`，外迁 DisplayMessage 类型

**文件：** `src/tui/types.ts`
**依赖：** 无
**前置：** 阅读 `src/tui/app.tsx:81-111`（现有 DisplayMessage 定义）与 `src/tui/ToolBlock.tsx:23-38`（ToolBlockInfo 定义）

**步骤：**
1. 创建文件，写入标准版权注释头（`Copyright © sumu. ...`，file name `tui/types.ts`，date `2026/07/04`，description `展示层共享类型定义（外迁自 app.tsx）`）
2. 从 `./ToolBlock.js` import `ToolBlockInfo` 类型
3. 定义三个变体接口并导出（字段与 app.tsx 现有定义逐字一致）：
   - `UserDisplayMessage`（`kind: 'user'`、`content: string`）
   - `AssistantDisplayMessage`（`kind: 'assistant'`、`content: string`、`thinking?: string`、`streaming?: boolean`）
   - `ToolDisplayMessage`（`kind: 'tool'`、`toolCallId: string`、`toolBlock: ToolBlockInfo`）
4. 导出联合类型 `export type DisplayMessage = UserDisplayMessage | AssistantDisplayMessage | ToolDisplayMessage`
5. 每个接口加 JSDoc 注释（从 app.tsx 现有注释搬）

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过（此时 app.tsx 仍用本地定义，新文件未被引用，仅编译无报错即可）

---

## T2: 新建 `src/tui/constants/app.ts`，归集展示常量

**文件：** `src/tui/constants/app.ts`
**依赖：** 无
**前置：** 阅读 `src/tui/app.tsx:63-78`（现有常量定义）

**步骤：**
1. 创建文件，写入标准版权注释头（file name `tui/constants/app.ts`，description `应用层展示常量（归集自 app.tsx）`）
2. 从 `../../provider/types.js` import `TokenUsage` 类型
3. 导出三个常量（值与 app.tsx 现有定义逐字一致）：
   - `THINKING_MIN_DISPLAY_MS = 2000`（JSDoc：思考显示时长常量）
   - `DEFAULT_SYSTEM_PROMPT`（完整字符串，从 app.tsx:66-69 搬，注意 `+` 拼接保持原样）
   - `INITIAL_TOKEN_USAGE: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }`
4. 每个常量加 JSDoc 注释

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过

---

## T3: 在 `src/tools/registry.ts` 新增 createToolRegistry 工厂

**文件：** `src/tools/registry.ts`
**依赖：** 无
**前置：** 阅读 `src/tui/app.tsx:135-144`（现有 createToolRegistry）与 `src/tools/registry.ts` 全文

**步骤：**
1. 在文件顶部 import 区新增 6 个工具的 import（注意是 value import，非 type）：
   ```ts
   import { BashTool } from './bash.js';
   import { EditFileTool } from './edit-file.js';
   import { GlobTool } from './glob.js';
   import { GrepTool } from './grep.js';
   import { ReadFileTool } from './read-file.js';
   import { WriteFileTool } from './write-file.js';
   ```
2. 在 `ToolRegistry` 类定义**之后**新增工厂函数（不破坏既有类定义顺序）：
   ```ts
   /**
    * 创建并返回一个登记了全部内置工具的注册中心
    *
    * 集中登记 ReadFile/WriteFile/EditFile/Bash/Glob/Grep 六个工具，
    * 供 App 层一次性获取可用工具集。
    * @returns 已登记全部内置工具的 ToolRegistry 实例
    */
   export function createToolRegistry(): ToolRegistry {
     const registry = new ToolRegistry();
     registry.register(new ReadFileTool());
     registry.register(new WriteFileTool());
     registry.register(new EditFileTool());
     registry.register(new BashTool());
     registry.register(new GlobTool());
     registry.register(new GrepTool());
     return registry;
   }
   ```
3. 登记顺序与 app.tsx 现有顺序一致（Read/Write/Edit/Bash/Glob/Grep）
4. **保留文件内所有既有注释**，不修改 `ToolRegistry` 类与 `OpenAIToolDefinition` 接口

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；`bun test tests/tools/registry.test.ts` 既有测试仍通过

---

## T4: 新建 `src/tui/hooks/useChatMessages.ts`（F1.1 + F2 核心）

**文件：** `src/tui/hooks/useChatMessages.ts`
**依赖：** T1（types.ts）、T2（constants/app.ts）
**前置：** 阅读 `src/tui/app.tsx` 全文（尤其 179-324 流式追加逻辑、408-427 工具行更新、478-507 finalizeTurn、540-548 commandContext reset）、`src/conversation/session.ts` 全文

**步骤：**
1. 创建文件，写入标准版权注释头（file name `tui/hooks/useChatMessages.ts`，description `会话与展示消息管理 Hook——流式精准写入（F2）`）
2. import：`React` 的 `useCallback`/`useRef`/`useReducer`；`ConversationSession`（from `../../conversation/session.js`）；`DisplayMessage`（from `../types.js`）；`ToolBlockInfo`（from `../ToolBlock.js`）
3. 定义对外接口 `ChatMessagesApi`（方法签名见 plan.md 模块设计），所有方法加 JSDoc
4. 实现 `useChatMessages(initialSystemPrompt: string): ChatMessagesApi`：
   - `messagesRef = useRef<DisplayMessage[]>([])`（可变真源）
   - `versionRef = useRef(0)`
   - `const [, bump] = useReducer((v: number) => v + 1, 0)`（触发重渲染）
   - `currentAssistantIndexRef = useRef<number>(-1)`
   - `toolIndexRef = useRef<Map<string, number>>(new Map())`（toolCallId → index）
   - `sessionRef = useRef<ConversationSession>(new ConversationSession(initialSystemPrompt))`
   - `commit` 内部函数：`versionRef.current++; bump();`
   - `get messages()`：在 Api 对象里以 getter 形式 `get messages() { return messagesRef.current; }`（返回同一引用，因 bump 触发渲染）
   - `addUserMessage(content)`：`sessionRef.current.addUserMessage(content)`；`messagesRef.current.push({kind:'user',content})`；`commit()`
   - `ensureAssistantSegment()`：若 `currentAssistantIndexRef.current === -1`，push 一条 `{kind:'assistant',content:'',thinking:'',streaming:true}`，记下 index 到 `currentAssistantIndexRef.current`，`commit()`；返回该 index
   - **F2 核心**——`appendAssistantContent(index, delta)`：`const target = messagesRef.current[index]; if (target && target.kind === 'assistant') { target.content += delta; }` **不重建数组**，`commit()`。注意：直接 mutate 引用对象——因 React 读取的是 messagesRef.current，bump 后会重渲染，可行
   - `appendAssistantThinking(index, delta)`：同上，`target.thinking = (target.thinking ?? '') + delta`
   - `closeAssistantSegment(index)`：`const target = ...; if (target?.kind === 'assistant') target.streaming = false;`；若 index === currentAssistantIndexRef.current 则置 -1；`commit()`
   - `addToolUse(toolCallId, toolBlock)`：先若 currentAssistantIndexRef.current !== -1 则 closeAssistantSegment 它；push `{kind:'tool',toolCallId,toolBlock}`；`toolIndexRef.current.set(toolCallId, messagesRef.current.length-1)`；`commit()`
   - **F2 核心**——`updateToolResult(toolCallId, patch)`：`const idx = toolIndexRef.current.get(toolCallId); if (idx === undefined) return; const target = messagesRef.current[idx]; if (target?.kind === 'tool') { target.toolBlock = {...target.toolBlock, ...patch}; }` `commit()`
   - `appendAssistantText(content)`：push `{kind:'assistant',content}`；`commit()`
   - `clearMessages()`：`messagesRef.current = []`；`toolIndexRef.current.clear()`；`currentAssistantIndexRef.current = -1`；`commit()`
   - `finalizeTurn()`：遍历 messagesRef.current——所有 assistant 设 `streaming=false`；过滤掉既无 content 又无 thinking 的 assistant 段，重建数组（**此处允许一次 O(n) 遍历**，因只在循环结束调一次，非高频）；同步重建 toolIndexRef（按 toolCallId 重新映射）；`currentAssistantIndexRef.current = -1`；`commit()`
   - `resetSession(systemPrompt)`：`sessionRef.current = new ConversationSession(systemPrompt)`（不清展示列表，/clear 由调用方先 clearMessages）
   - `get session()`：getter 返回 `sessionRef.current`
5. 用 `useCallback` 包裹所有写操作（依赖数组为空，因全用 ref）；getter 在返回的 Api 对象上定义
6. 返回 Api 对象（含 getter 与方法）

**验证：**
- `npx tsc -p tsconfig.json --noEmit` 编译通过
- 人工核对：`appendAssistantContent`/`updateToolResult` 中**无 `.map`**、**无 `prev =>` 全量重建**，确认是按索引精准 mutate

---

## T5: 新建 `src/tui/hooks/useTurnProgress.ts`（F1.6）

**文件：** `src/tui/hooks/useTurnProgress.ts`
**依赖：** 无（仅依赖现有常量与类型）
**前置：** 阅读 `src/tui/app.tsx:213-301`（现有计时/思考状态）、`src/tui/constants/spinner.ts`、`src/tui/components/StatusIndicator.tsx:29`（ThinkingStatus 定义）

**步骤：**
1. 创建文件，写入标准版权注释头（file name `tui/hooks/useTurnProgress.ts`，description `轮次计时与思考状态机 Hook（F1.6）`）
2. import：`React` 的 `useCallback`/`useRef`/`useState`；`SPINNER_VERBS`/`TURN_COMPLETION_VERBS`（from `../constants/spinner.js`）；`ThinkingStatus`（from `../components/StatusIndicator.js`，type import）
3. 定义对外接口 `TurnProgressApi`（方法签名见 plan.md）
4. 在模块顶层搬入 `sampleVerb()` / `sampleCompletionVerb()` 两个私有函数（从 app.tsx:117-129 原样搬）
5. 实现 `useTurnProgress(): TurnProgressApi`，搬入并重组 app.tsx 的状态：
   - state：`loading`/`elapsedSeconds`/`statusVerb`/`thinkingStatus`/`completionText`/`iteration`/`streamingSignal`（均 useState）
   - ref：`timerRef`/`thinkingStartRef`/`turnStartRef`
   - `beginTurn()`：`setStatusVerb(sampleVerb()); setElapsedSeconds(0); setThinkingStatus(null); setCompletionText(undefined); setStreamingSignal(false); setIteration(0); turnStartRef.current = Date.now(); clearTimer(); timerRef.current = setInterval(() => setElapsedSeconds(Math.floor((Date.now()-turnStartRef.current)/1000)), 1000); setLoading(true)`
   - `enterThinking()`：若未曾 thinking 则 `thinkingStartRef.current = Date.now(); setThinkingStatus('thinking')`（注意：原 app.tsx 用闭包局部变量 `sawThinking`/`currentlyThinking` 跟踪，这里改用 ref 持有 `sawThinkingRef`/`currentlyThinkingRef` 避免闭包过期）
   - `leaveThinking()`：若 currentlyThinkingRef 为真，计算 `duration = Date.now() - thinkingStartRef.current`；`setThinkingStatus(Math.max(duration, THINKING_MIN_DISPLAY_MS))`；置 currentlyThinkingRef=false
   - `pulseStreaming()`：`setStreamingSignal(true)`
   - `onTurnComplete()`：`setIteration(i => i+1)`
   - `endTurn()`：`clearTimer(); const totalSeconds = Math.max(1, Math.floor((Date.now()-turnStartRef.current)/1000)); setCompletionText(`${sampleCompletionVerb()} for ${totalSeconds}s`); setThinkingStatus(null); setIteration(0); setLoading(false)`
   - `endTurnInterrupted()`：同 endTurn 但保留 interrupted 语义（实际状态变更相同，独立方法便于可读性）
   - `clearTimer()`：私有 useCallback，清 timerRef
   - 注：`THINKING_MIN_DISPLAY_MS` 从 `../constants/app.js` import（依赖 T2）
6. 所有方法用 `useCallback` 包裹，依赖为对应的常量与 clearTimer
7. getter（loading/elapsedSeconds/...）直接在返回对象上以普通属性读取 state 值

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过

---

## T6: 新建 `src/tui/hooks/useProviderModel.ts`（F1.4）

**文件：** `src/tui/hooks/useProviderModel.ts`
**依赖：** T2（constants/app.ts 无直接依赖，但 import 链相关）
**前置：** 阅读 `src/tui/app.tsx:162-174`（provider/model state）、`654-691`（菜单回调）、`578-595`（菜单条目构造）、`src/provider/factory.ts`、`src/tui/components/OverlayMenu.tsx`（MenuItem 类型）

**步骤：**
1. 创建文件，写入标准版权注释头（file name `tui/hooks/useProviderModel.ts`，description `Provider/Model 状态与运行时切换 Hook（F1.4）`）
2. import：React 的 `useCallback`/`useMemo`/`useState`；`createProvider`（from `../../provider/factory.js`）；`ProviderItemConfig`（from `../../config/types.js`，type）；`Provider`（from `../../provider/types.js`，type）；`MenuItem`（from `../components/OverlayMenu.js`，type）；`DebugLogger`（from `../../debug/logger.js`，type）
3. 定义对外接口 `ProviderModelApi` 与 `UseProviderModelParams`（见 plan.md）
4. 实现 `useProviderModel(params): ProviderModelApi`：
   - state：`providerConfig`（init = params.initialProvider）、`modelValue`（init = params.initialProvider.model）、`menuState`
   - `provider = useMemo(() => createProvider({...providerConfig, model: modelValue}), [providerConfig, modelValue])`
   - `providerName = providerConfig.name`、`modelName = modelValue`（派生）
   - `openProvidersMenu()`：构造 providers 菜单条目（从 allProviders map），`setMenuState({type:'providers', items})`，记 logger
   - `openModelsMenu()`：构造 models 菜单条目（从 providerConfig.models ?? 兜底单元素），`setMenuState({type:'models', items})`，记 logger
   - `onMenuSelect(item)`：providers 切 providerConfig+重置 modelValue；models 切 modelValue；构造提示消息调 `params.onAnnounce(msg)`；记 `params.logger?.logMenuSelect(item.label)`；`setMenuState(null)`
   - `onMenuCancel()`：记 `params.logger?.logMenuCancel()`；`setMenuState(null)`
5. menu 条目构造逻辑从 app.tsx:578-590 原样搬（providers 走 `p.protocol · p.model`，models 走 `m.value`）
6. 所有方法 useCallback 包裹

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过

---

## T7: 新建 `src/tui/hooks/useAgentRunner.ts`（F1.2，本章最大块）

**文件：** `src/tui/hooks/useAgentRunner.ts`
**依赖：** T4（ChatMessagesApi）、T5（TurnProgressApi）、T6（ProviderModelApi）
**前置：** 精读 `src/tui/app.tsx:263-512`（现有 sendMessage 全貌）、`src/agent/agent.ts`、`src/agent/events.ts`、`src/debug/logger.ts`（logUserMessage/beginRequest/logChunk/endRequest/endRequestInterrupted 签名）

**步骤：**
1. 创建文件，写入标准版权注释头（file name `tui/hooks/useAgentRunner.ts`，description `Agent 构造与事件流消费 Hook（F1.2）`）
2. import：React 的 `useCallback`/`useRef`/`useState`；`Agent`（from `../../agent/agent.js`）；`AgentEvent`（from `../../agent/events.js`，type）；`Provider`/`TokenUsage`（from `../../provider/types.js`，type）；`ToolRegistry`（from `../../tools/registry.js`，type）；`DebugLogger`（from `../../debug/logger.js`，type）；`ChatMessagesApi`/`TurnProgressApi`（from 本目录相关 hook，type）；`INITIAL_TOKEN_USAGE`（from `../constants/app.js`）
3. 定义对外接口 `AgentRunnerApi` 与 `UseAgentRunnerParams`（见 plan.md）
4. 实现 `useAgentRunner(params): AgentRunnerApi`：
   - state：`loading`（useState，初始 false）、`tokenUsage`（useState，初始 INITIAL_TOKEN_USAGE）
   - ref：`abortRef = useRef<AbortController | null>(null)`
   - `sendMessage(text, logTitle = 'user')` useCallback：
     - 从 params 解构 `provider, registry, chat, turn, logger, workDir`
     - trimmed/空/loading 早退（loading 从 turn.loading 读 或 本 state 读——用本 state）
     - `turn.beginTurn()`
     - `abortRef.current = new AbortController()`
     - `chat.addUserMessage(trimmed)`；logTitle==='user' 时 `logger?.logUserMessage(trimmed)`
     - `new Agent({provider, registry, session: chat.session, workDir, abortSignal: abortRef.current.signal, logger: logger ?? undefined})`
     - `for await (const ev of agent.run())` 大 switch——把 app.tsx:336-467 原样重组，但所有 setDisplayMessages 改调 chat 方法：
       - `thinking_text`：`turn.enterThinking()`（首次）/`turn.pulseStreaming()`；`const idx = chat.ensureAssistantSegment(); chat.appendAssistantThinking(idx, ev.text)`
       - `stream_text`：`turn.leaveThinking()`/`turn.pulseStreaming()`；`const idx = chat.ensureAssistantSegment(); chat.appendAssistantContent(idx, ev.text)`
       - `tool_use`：`chat.addToolUse(ev.toolCall.id, {toolName: ev.toolCall.name, argsSummary: formatArgs(ev.toolCall.arguments), loading: true})`（formatArgs 从 `../ToolBlock.js` import）
       - `tool_result`：`chat.updateToolResult(ev.toolCallId, {output: ev.result.output, isError: ev.result.isError, elapsed: ev.elapsed, loading: false})`
       - `usage`：`setTokenUsage(prev => ({...累计...}))`
       - `error`：`const idx = chat.ensureAssistantSegment(); chat.appendAssistantContent(idx, '\n请求失败: ' + ev.error.message)`
       - `turn_complete`：`turn.onTurnComplete()`
       - `loop_complete`：无操作（finally 收尾）
     - 每个 ev 处理后保留 `await new Promise(r => setTimeout(r, 0))`（spec 明确不动）
     - catch 块：`const idx = chat.ensureAssistantSegment(); chat.appendAssistantContent(idx, '\n请求失败: ' + message)`
     - finally：`turn.endTurn(); chat.finalizeTurn(); abortRef.current = null`
   - **关键修复**：`sendMessage` 的 useCallback 依赖数组 = `[provider, registry, chat, turn, logger, workDir]`——**不含 displayMessages.length**（消除闭包重建，F2 顺带收益）
   - `abort()` useCallback：`abortRef.current?.abort()`，依赖 `[]`
5. getter：`loading`/`tokenUsage` 在返回对象上以普通属性暴露

**验证：**
- `npx tsc -p tsconfig.json --noEmit` 编译通过
- 人工核对：sendMessage 体内**无任何 `setDisplayMessages`**、**无 `prev.map`**；依赖数组无 `displayMessages.length`
- `bun test tests/agent/agent.test.ts` 既有 Agent 测试仍通过（Agent 本身未动）

---

## T8: 新建 `src/tui/hooks/useCommandMenu.ts`（F1.3）

**文件：** `src/tui/hooks/useCommandMenu.ts`
**依赖：** T7（AgentRunnerApi，用于 prompt 类命令调 sendMessage）、T6（ProviderModelApi，用于 menu 类命令）
**前置：** 精读 `src/tui/app.tsx:514-643`（现有命令菜单逻辑）、`src/commands/registry.ts`、`src/commands/types.ts`

**步骤：**
1. 创建文件，写入标准版权注释头（file name `tui/hooks/useCommandMenu.ts`，description `斜杠命令菜单与分发 Hook（F1.3）`）
2. import：React 的 `useCallback`/`useState`/`useMemo`；`generateCommandSuggestions`/`parseSlashCommand`/`getCommands`（from `../../commands/registry.js`）；`CommandContext`/`CommandSuggestion`/`SlashCommand`（from `../../commands/types.js`，type）；`ProviderItemConfig`（from `../../config/types.js`，type）；`DebugLogger`（from `../../debug/logger.js`，type）
3. 定义对外接口 `CommandMenuApi` 与 `UseCommandMenuParams`（见 plan.md）
4. 实现 `useCommandMenu(params): CommandMenuApi`：
   - state：`suggestions`/`selectedIndex`
   - `onInputChange(value)`：`setSuggestions(generateCommandSuggestions(value)); setSelectedIndex(结果.length > 0 ? 0 : -1)`
   - `clear()`：`setSuggestions([]); setSelectedIndex(-1)`
   - `applyCompletion()`：取当前选中（无则第一项）；返回 `{ input: '/' + suggestion.command.name + ' ' }`；调 `params.onClearInput` 侧效由调用方处理；无选中项返回 null
   - `moveSelection(direction)`：循环移动 selectedIndex（上到顶回到底，下到底回到顶）
   - `executeFromInput(input)`：核心分发——
     - 若 suggestions 非空且 selectedIndex>=0：取选中 suggestion.command；否则 `parseSlashCommand(input)`，命中取 parsed.command，未命中返回 `{handled:false}`（调用方当普通文本发送）
     - 命中后按 command.type：
       - `menu`：`logger?.logCommand(name, '/'+name, 'menu')`；providers→`params.onProviderMenuOpen()`，models→`params.onModelMenuOpen()`；`clear()`；返回 `{handled:true}`
       - `local`：`logger?.logCommand(...,'local')`；`const result = command.handler(params.commandContext)`；返回字符串则通过 `params.onLocalResult(result)` 注入展示（App 传 `chat.appendAssistantText`）；`clear()`；返回 `{handled:true}`
       - `prompt`：`logger?.logCommand(...,'prompt')`；`params.onSendMessage(command.prompt)`（传 'none' 跳过双标题——需扩展 onSendMessage 支持第二参，见下）；`clear()`；返回 `{handled:true}`
   - **接口微调**：`onSendMessage` 签名设为 `(text: string, logTitle?: 'user' | 'none') => void`，App 传入时绑定 `agentRunner.sendMessage`
5. 所有方法 useCallback 包裹

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；`bun test tests/commands/` 既有命令测试仍通过（命令系统未动）

---

## T9: 新建 `src/tui/hooks/useKeyboardInput.ts`（F1.5）

**文件：** `src/tui/hooks/useKeyboardInput.ts`
**依赖：** T6/T7/T8（所有 Api）
**前置：** 精读 `src/tui/app.tsx:693-806`（现有 useInput 全貌）

**步骤：**
1. 创建文件，写入标准版权注释头（file name `tui/hooks/useKeyboardInput.ts`，description `键盘输入路由 Hook（F1.5）`）
2. import：`useInput`（from `@smai-kit/smink`）；各 Api 类型（type import）
3. 定义 `KeyboardInputParams` 接口（见 plan.md）
4. 实现 `useKeyboardInput(params: KeyboardInputParams): void`：
   - `useInput((inputKey, key) => {...})`，把 app.tsx:693-806 整块逻辑搬入，改为调用注入的能力：
     - menuState 非空判断 → 改读 `params.providerModel.menuState !== null` 时 return（交给 OverlayMenu 自身处理）
     - Ctrl+C：`params.loading` 真 → `params.agentRunner.abort()`；假 → `params.onExit()`
     - Esc+loading：`params.agentRunner.abort()`
     - Ctrl+O：`params.onToggleVerbose()`
     - Tab+suggestions：`const r = params.commandMenu.applyCompletion(); if (r) params.setInput(r.input)`
     - ↑↓+suggestions：`params.commandMenu.moveSelection('up'|'down')`
     - Esc+!loading+suggestions：`params.commandMenu.clear()`
     - Enter：空/loading 早退；suggestions 非空+选中 → `const r = commandMenu.executeFromInput(input); if (!r.handled) onSendText(input)`；input 以 `/` 开头 → `executeFromInput`；否则 `onSendText(input)`
     - Backspace：`params.setInput(prev => { const v = prev.slice(0,-1); commandMenu.onInputChange(v); return v; })`
     - 可见字符：`params.setInput(prev => { const v = prev + inputKey; commandMenu.onInputChange(v); return v; })`
   - **保留所有快捷键语义与边界判断**，逐分支对照原 app.tsx，不得遗漏
5. 函数无返回值

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；人工核对所有原 useInput 分支都已迁移、语义未变

---

## T10: 重写 `src/tui/app.tsx` 为薄组件（F4，汇聚全部）

**文件：** `src/tui/app.tsx`
**依赖：** T1-T9 全部
**前置：** 确认 T1-T9 全部编译通过

**步骤：**
1. **保留文件头版权注释**，更新 description 为 `smink TUI 主应用组件（薄组件：组合 Hook + 渲染）`
2. 重写 import 区——移除所有内联的业务 import（Agent/ConversationSession/DebugLogger 实例化/6 个工具类/DisplayMessage 定义/常量），改为：
   - `useChatMessages`/`useTurnProgress`/`useProviderModel`/`useAgentRunner`/`useCommandMenu`/`useKeyboardInput`（from `./hooks/...`）
   - `createToolRegistry`（from `../tools/registry.js`）
   - `DisplayMessage`（from `./types.js`，type）
   - `DEFAULT_SYSTEM_PROMPT`/`INITIAL_TOKEN_USAGE`（from `./constants/app.js`）
   - 既有展示组件（WelcomeScreen/InputBar/OverlayMenu/StatusIndicator/UserMessage/AssistantMessage/ToolBlock）保留
   - `formatArgs`/`ToolBlockInfo`（from `./ToolBlock.js`）
   - theme/figures/spinner 常量保留
3. 保留 `AppProps` 接口（字段不变）
4. 重写 `App` 函数体：
   - `const { exit } = useApp(); const terminalSize = useContext(TerminalSizeContext);`
   - `const chat = useChatMessages(DEFAULT_SYSTEM_PROMPT);`
   - `const turn = useTurnProgress();`
   - `const [input, setInput] = useState('');`
   - `const [verbose, setVerbose] = useState(false);`
   - `const registry = useMemo(() => createToolRegistry(), []);`
   - `const logger = useMemo<DebugLogger | null>(() => { if (!debug) return null; const inst = new DebugLogger('.smcode/log'); inst.startSession(); return inst; }, [debug]);`（注意 DebugLogger 仍在此实例化，仅类型从 debug 模块 import）
   - `const providerModel = useProviderModel({initialProvider, allProviders, onAnnounce: (msg) => chat.appendAssistantText(msg), logger});`
   - `const commandContext = useMemo(() => ({ clearDisplayMessages: () => chat.clearMessages(), resetSession: () => chat.resetSession(DEFAULT_SYSTEM_PROMPT), tokenUsage: agentRunner.tokenUsage, providerName: providerModel.providerName, modelName: providerModel.modelName, iteration: turn.iteration, commands: getCommands() }), [chat, providerModel, turn.iteration, agentRunner.tokenUsage]);`
     - **注意循环依赖**：commandContext 依赖 agentRunner.tokenUsage，而 agentRunner 不依赖 commandContext（agentRunner 只在内部用）。需调整声明顺序：先 agentRunner 后 commandMenu。但 commandMenu 的 onSendMessage 绑 agentRunner.sendMessage，而 agentRunner 不依赖 commandMenu——顺序为 chat→turn→providerModel→registry→logger→agentRunner→commandContext→commandMenu→useKeyboardInput
   - `const agentRunner = useAgentRunner({provider: providerModel.provider, registry, chat, turn, logger, workDir: process.cwd()});`
   - `const commandMenu = useCommandMenu({commandContext, allProviders, providerConfig: providerModel.providerConfig, onSendMessage: (t, logTitle?) => agentRunner.sendMessage(t, logTitle), onProviderMenuOpen: () => providerModel.openProvidersMenu(), onModelMenuOpen: () => providerModel.openModelsMenu(), onClearInput: () => setInput(''), onLocalResult: (r) => chat.appendAssistantText(r), logger});`
   - `useKeyboardInput({loading: agentRunner.loading, input, setInput, verbose, commandMenu, agentRunner, providerModel, onToggleVerbose: () => setVerbose(v=>!v), onExit: exit, onSendText: (t) => agentRunner.sendMessage(t)});`
   - `useEffect(() => () => turn 退出清理, ...)`——退出清理计时器：因 timer 在 turn 内部，需 turn 暴露清理或在此 useEffect 调 `turn.endTurn()`（不理想）。**改为**：useTurnProgress 内部自带 `useEffect(() => () => clearTimer(), [clearTimer])` 退出清理，App 不再管
   - JSX 渲染块：从 app.tsx:816-935 原样搬，但变量来源改为各 Api：
     - `modelName`→`providerModel.modelName`、`providerName`→`providerModel.providerName`
     - `displayMessages`→`chat.messages`
     - `loading`→`agentRunner.loading`
     - `tokenUsage.totalTokens`→`agentRunner.tokenUsage.totalTokens`
     - `iteration`→`turn.iteration`
     - `statusVerb/elapsedSeconds/thinkingStatus/streamingSignal`→`turn.*`
     - `completionText`→`turn.completionText`
     - `menuState`→`providerModel.menuState`
     - OverlayMenu 的 onSelect/onCancel/selectedKey→`providerModel.*`
     - InputBar 的 suggestions/selectedSuggestion→`commandMenu.*`
     - turnStartRef.current→`turn.turnStartMs`（expose 为数值）
5. 删除所有已外迁的本地定义（`UserDisplayMessage`/`AssistantDisplayMessage`/`ToolDisplayMessage`/`DisplayMessage`/`createToolRegistry`/`sampleVerb`/`sampleCompletionVerb`/`DEFAULT_SYSTEM_PROMPT`/`APP_VERSION`/`INITIAL_TOKEN_USAGE`/`THINKING_MIN_DISPLAY_MS`）
6. 目标：单文件 < 200 行

**验证：**
- `npx tsc -p tsconfig.json --noEmit` 编译通过
- `wc -l src/tui/app.tsx` 确认 < 200 行
- 人工核对：App 函数体内**无 useInput**、**无业务 switch**、**无 setDisplayMessages**、**无 new Agent**、**无 new ConversationSession**、**无 createToolRegistry 定义**

---

## T11: 新建 `tests/tui/useChatMessages.test.ts`（N4）

**文件：** `tests/tui/useChatMessages.test.ts`
**依赖：** T4
**前置：** 阅读 `tests/agent/agent.test.ts`（测试风格参考）、确认 bun:test 渲染 hook 的方式

**步骤：**
1. 创建 `tests/tui/` 目录与文件，写入版权注释头
2. import：`describe`/`expect`/`it`（from `bun:test`）；如需渲染 hook，import `renderHook`/`act`（来自 React Testing Library 或 React 自带的 `react-dom/test-utils`——**先确认项目无 RTL 依赖**；若无，则改为**直接测试底层逻辑函数**而非渲染 hook）
   - **降级方案（无 RTL 时采用）**：把 useChatMessages 的核心数组操作逻辑（精准 mutate 规则）抽成一个纯函数模块 `applyContentDelta(messages, index, delta): void` 供测试，Hook 内部调用它。这样单测无需渲染环境
   - **决策**：检查 package.json 确认无 RTL → 采用降级方案，在 useChatMessages.ts 内导出纯函数 `appendDelta`/`updateToolBlock` 供测试（不破坏封装，导出是 internal 标注）
3. 编写测试用例：
   - 流式追加 content：建一个含若干消息的数组，对某 assistant 段 appendDelta 多次，断言该段 content 正确累加、**数组长度不变**、**其他消息引用不变**（精准更新证据）
   - 流式追加 thinking：同上
   - 工具行更新：按 toolCallId updateToolBlock，断言目标行 loading→false、output 写入、**其他行引用不变**
   - 空段过滤：finalizeTurn 移除无 content 无 thinking 的 assistant 段
4. 每个用例断言"非目标消息的引用 === 操作前引用"（证明 O(1) 精准更新，非全量重建）

**验证：** `bun test tests/tui/useChatMessages.test.ts` 全部通过

---

## T12: 全量编译 + 全量测试 + 行数核对

**文件：** 无（验证任务）
**依赖：** T1-T11

**步骤：**
1. `npx tsc -p tsconfig.json --noEmit`——全量编译，无类型错误（AC7/N5）
2. `bun test`——全量测试，含既有 11 文件 + 新增 useChatMessages 测试，全部通过（AC5/AC9）
3. `wc -l src/tui/app.tsx`——确认 < 200 行（AC4）
4. `git diff --stat`——确认改动文件范围与文件清单一致：仅 `src/tui/types.ts`/`src/tui/constants/app.ts`/`src/tools/registry.ts`/`src/tui/hooks/*.ts`(6)/`src/tui/app.tsx`/`tests/tui/useChatMessages.test.ts`，未触碰其他模块（AC3 范围）
5. 对照 package.json——dependencies/devDependencies 无新增条目（AC6）

**验证：** 上述 5 项全部通过

---

## 执行顺序

```
T1 ──┐
T2 ──┼── (并行) ──┐
T3 ──┘            │
                  ├── T4 (useChatMessages) ──┐
                  │                          ├── T7 (useAgentRunner) ──┐
                  ├── T5 (useTurnProgress) ──┤                          ├── T8 (useCommandMenu) ──┐
                  │                          │                          │                          ├── T9 (useKeyboardInput) ──┐
                  └── T6 (useProviderModel) ─┘                          │                          │                          ├── T10 (app.tsx 重写) ── T11 (单测) ── T12 (全量验证)
                                             (T6 仅依赖常量，可与 T4/T5 并行)                       │                          │
                                                                                                  (T8 依赖 T6/T7)             (T9 依赖全部 Api)
```

**关键依赖约束：**
- T1/T2/T3 无相互依赖，可并行
- T4 依赖 T1（DisplayMessage 类型）；T5 依赖 T2（THINKING_MIN_DISPLAY_MS）；T6 无强依赖（可与 T4/T5 并行）
- T7 依赖 T4（ChatMessagesApi）+ T5（TurnProgressApi）
- T8 依赖 T6 + T7（onSendMessage 绑 agentRunner）
- T9 依赖 T6/T7/T8 全部 Api
- T10 依赖 T1-T9 全部
- T11 依赖 T4
- T12 依赖 T1-T11

**建议执行批次（每批结束后 `tsc --noEmit` 编译验证）：**
- 批次 A：T1 → T2 → T3（基础外迁）
- 批次 B：T4 + T5 + T6（并行，三个独立 Hook）
- 批次 C：T7（Agent 编排，最大块，单独）
- 批次 D：T8 → T9（命令菜单 + 键盘路由）
- 批次 E：T10（app.tsx 重写，汇聚）
- 批次 F：T11 → T12（测试 + 全量验证）
