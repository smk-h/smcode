# 第 9 章 系统架构优化 Plan

## 架构概览

本章对呈现层（`tui/`）做结构化重构，把 936 行的"上帝组件" `app.tsx` 拆解为"薄 App + 6 个职责 Hook + 边界外迁"。重构后系统的分层如下：

```
┌─────────────────────────────────────────────────────────┐
│  index.tsx（入口：加载配置 → 渲染 App）                  │  不变
├─────────────────────────────────────────────────────────┤
│  tui/app.tsx（薄组件）                                   │  本章瘦身
│   └─ 仅：调用各 Hook 取状态 → 把状态传入子组件渲染        │  ≈ 150 行
├─────────────────────────────────────────────────────────┤
│  tui/hooks/（6 个职责 Hook，本章新增目录）               │  本章新增
│   ├─ useChatMessages   会话 + 展示消息 + 流式精准写入    │
│   ├─ useAgentRunner    构造 Agent / 消费事件流          │
│   ├─ useCommandMenu    斜杠命令建议 / 选中 / 补全        │
│   ├─ useProviderModel  Provider/Model 状态与切换         │
│   ├─ useTurnProgress   计时器 / 思考状态机 / 完成式      │
│   └─ useKeyboardInput  键盘路由（汇聚各能力的快捷键）    │
├─────────────────────────────────────────────────────────┤
│  tui/types.ts（DisplayMessage 等展示类型，外迁自 app）   │  本章新增
│  tui/constants/app.ts（展示常量，归集自 app）            │  本章新增
│  tui/components/（既有展示组件，基本不动）               │  不变
├─────────────────────────────────────────────────────────┤
│  tools/registry.ts（新增 createToolRegistry 工厂）       │  本章新增导出
├─────────────────────────────────────────────────────────┤
│  agent/ tools/ provider/ commands/ config/ ...          │  不动
└─────────────────────────────────────────────────────────┘
```

### 组件职责一句话

| 组件 / Hook | 职责 |
|---|---|
| `App`（薄组件） | 组合各 Hook 的返回值，把它们作为 props 传入展示子组件；自身不含业务逻辑、不含 `useInput` 分支 |
| `useChatMessages` | 持有 `ConversationSession`；管理展示消息列表；提供流式增量**精准写入**、用户消息追加、工具行新增/更新、清空、空段过滤 |
| `useAgentRunner` | 构造 `Agent`；消费 `AgentEvent` 流；把事件映射为对 `useChatMessages` / `useTurnProgress` / token / iteration 的状态变更 |
| `useCommandMenu` | 命令建议生成、选中态、Tab 补全、命令分发（local/prompt/menu 三类） |
| `useProviderModel` | Provider/Model 可变 state、Provider 实例派生、OverlayMenu 条目构造与切换回调 |
| `useTurnProgress` | 计时器、思考阶段时长、完成式文案、迭代轮次、流式信号 |
| `useKeyboardInput` | 汇聚键盘事件：流式中断、菜单导航、命令补全、verbose 切换、文本输入；把按键分发给上述各能力的操作函数 |

### spec 覆盖映射

| spec 需求 | 归属 |
|---|---|
| F1.1 会话与展示消息 | `useChatMessages` |
| F1.2 Agent 编排 | `useAgentRunner` |
| F1.3 命令菜单 | `useCommandMenu` |
| F1.4 Provider/Model | `useProviderModel` |
| F1.5 键盘路由 | `useKeyboardInput` |
| F1.6 计时/状态 | `useTurnProgress` |
| F2 流式精准更新 | `useChatMessages` 内部实现（ref + version） |
| F3.1 toolRegistry 工厂 | `tools/registry.ts` 新增 `createToolRegistry` |
| F3.2 DisplayMessage 迁移 | `tui/types.ts` |
| F3.3 常量归集 | `tui/constants/app.ts` |
| F4 薄组件 | `App` 重写 |

## 核心数据结构

### DisplayMessage（从 app.tsx 外迁至 `tui/types.ts`）

```ts
/** 展示消息：用户文本 */
export interface UserDisplayMessage {
  kind: 'user';
  content: string;
}

/** 展示消息：助手文本（含思考） */
export interface AssistantDisplayMessage {
  kind: 'assistant';
  content: string;
  thinking?: string;
  streaming?: boolean;
}

/** 展示消息：工具行（loading / 结束态） */
export interface ToolDisplayMessage {
  kind: 'tool';
  toolCallId: string;
  toolBlock: ToolBlockInfo;
}

/** TUI 展示消息联合类型（与 session 历史分离，不污染模型上下文） */
export type DisplayMessage =
  | UserDisplayMessage
  | AssistantDisplayMessage
  | ToolDisplayMessage;
```

> `ToolBlockInfo` 已存在于 `tui/ToolBlock.tsx`，外迁时 `tui/types.ts` 从那里 import，不重复定义。

### 展示常量（从 app.tsx 归集至 `tui/constants/app.ts`）

```ts
/** 思考显示时长常量（research.md §5） */
export const THINKING_MIN_DISPLAY_MS = 2000;

/** 默认系统提示 */
export const DEFAULT_SYSTEM_PROMPT =
  'You are smcode, a helpful coding agent. ...';

/** 初始 token 用量 */
export const INITIAL_TOKEN_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
};
```

### 流式精准更新的状态模型（F2 核心）

`useChatMessages` 内部用"可变 ref 数组 + version 计数器"替代当前的 `useState<DisplayMessage[]> + map`：

```ts
// 内部实现（不对外暴露）
const messagesRef = useRef<DisplayMessage[]>([]);   // 可变真源
const versionRef = useRef(0);                         // 自增版本号
const [, bump] = useReducer((v: number) => v + 1, 0); // 触发重渲染
const currentAssistantIndexRef = useRef<number>(-1);   // 当前流式写入目标

// 每次变更后调用，统一收口：version++ 并 bump 触发渲染
const commit = useCallback(() => {
  versionRef.current++;
  bump();
}, []);
```

各操作的复杂度对比：

| 操作 | 现状（O(n) map） | 重构后（精准更新） |
|---|---|---|
| 流式追加 content/thinking | `prev.map` 全量遍历找目标索引 | 直接 `messagesRef.current[idx].content += delta`，O(1) |
| 工具行 loading→结果 | `prev.map` 全量找 toolCallId | 按 id 索引表直取索引，O(1) |
| 关闭流式段 / 过滤空段 | 多次 map + filter | 单次遍历，批量处理 |

**对外接口仍返回 `readonly DisplayMessage[]`**（渲染层无感知），只是内部不再每次重建数组。具体见模块设计。

## 模块设计

### tools/registry.ts（新增工厂导出，F3.1）

**职责：** 在既有 `ToolRegistry` 类基础上新增一个工厂函数，集中登记全部 6 个工具，供 App 层调用。

**对外接口：**
```ts
/**
 * 创建并返回一个登记了全部内置工具的注册中心
 * @returns ToolRegistry 实例（已登记 ReadFile/WriteFile/EditFile/Bash/Glob/Grep）
 */
export function createToolRegistry(): ToolRegistry;
```

**实现：** 把当前 `app.tsx` 中 `createToolRegistry` 的 6 行 `registry.register(...)` 原样搬入。`ToolRegistry` 类本身不动。

**依赖：** 6 个工具实现类（已有）。

---

### tui/types.ts（新增，F3.2）

**职责：** 承载展示层跨模块共享的类型定义。

**对外接口：** 导出 `DisplayMessage` 联合类型及其三个变体（见上"核心数据结构"）。

**依赖：** 从 `./ToolBlock.js` import `ToolBlockInfo`。

---

### tui/constants/app.ts（新增，F3.3）

**职责：** 归集 app 层的展示常量。

**对外接口：** 导出 `THINKING_MIN_DISPLAY_MS`、`DEFAULT_SYSTEM_PROMPT`、`INITIAL_TOKEN_USAGE`。

**依赖：** 从 `../../provider/types.js` import `TokenUsage` 类型。

---

### tui/hooks/useChatMessages.ts（新增，F1.1 + F2）

**职责：** 持有 `ConversationSession`；管理展示消息列表（精准更新）；提供消息生命周期操作。

**对外接口：**
```ts
export interface ChatMessagesApi {
  /** 当前展示消息列表（只读视图，渲染用） */
  readonly messages: readonly DisplayMessage[];
  /** session 实例（供 useAgentRunner 读取/写入历史） */
  readonly session: ConversationSession;
  /** 追加用户消息（同时进 session 历史与展示列表） */
  addUserMessage(content: string): void;
  /** 确保存在一个活跃的 assistant 段，返回其索引（按需建段） */
  ensureAssistantSegment(): number;
  /** 向指定 assistant 段追加正文（精准更新，不重建数组） */
  appendAssistantContent(index: number, delta: string): void;
  /** 向指定 assistant 段追加思考（精准更新） */
  appendAssistantThinking(index: number, delta: string): void;
  /** 标记指定 assistant 段的流式态结束 */
  closeAssistantSegment(index: number): void;
  /** 新增一个 loading 工具行，并关闭当前活跃 assistant 段 */
  addToolUse(toolCallId: string, toolBlock: ToolBlockInfo): void;
  /** 按 toolCallId 把工具行更新为结束态（含结果/错误/耗时） */
  updateToolResult(toolCallId: string, patch: Partial<ToolBlockInfo>): void;
  /** 追加一条助手系统提示文本（命令切换 Provider/Model 时用） */
  appendAssistantText(content: string): void;
  /** 清空展示消息（/clear 用） */
  clearMessages(): void;
  /** 收尾：关闭所有流式段并剔除空段（循环结束时调） */
  finalizeTurn(): void;
  /** 重置会话历史（/clear 用：重建 session） */
  resetSession(systemPrompt: string): void;
}

export function useChatMessages(initialSystemPrompt: string): ChatMessagesApi;
```

**实现要点（F2）：**
- `messagesRef` 持有可变 `DisplayMessage[]`
- 维护一个 `Map<string, number>`（toolCallId → index）加速工具行更新；assistant 段追加直接用传入 index，O(1)
- 每次变更后 `commit()`：`versionRef.current++` + `bump()` 触发渲染
- `messages` getter 返回 `messagesRef.current`（同一引用，因 bump 触发渲染，React 会重新读取）
- `appendAssistantContent/Thinking`：`messagesRef.current[index].content += delta`——**不重建数组、不 map**

**依赖：** `ConversationSession`、`DisplayMessage`、`ToolBlockInfo`。

---

### tui/hooks/useAgentRunner.ts（新增，F1.2）

**职责：** 构造 Agent，消费事件流，把事件映射为 `ChatMessagesApi` / `TurnProgressApi` / token / iteration 的状态变更。

**对外接口：**
```ts
export interface AgentRunnerApi {
  /** 是否正在运行（loading） */
  readonly loading: boolean;
  /** 当前 token 用量（累计） */
  readonly tokenUsage: TokenUsage;
  /** 发送用户文本，启动 ReAct 循环 */
  sendMessage(text: string, logTitle?: 'user' | 'none'): Promise<void>;
  /** 中断当前循环（Esc/Ctrl+C 调） */
  abort(): void;
}

export interface UseAgentRunnerParams {
  provider: Provider;
  registry: ToolRegistry;
  chat: ChatMessagesApi;
  turn: TurnProgressApi;
  logger: DebugLogger | null;
  workDir: string;
}

export function useAgentRunner(params: UseAgentRunnerParams): AgentRunnerApi;
```

**实现要点：**
- 内部持有 `loading`（useState）、`tokenUsage`（useState）、`abortRef`（AbortController）
- `sendMessage` 把当前 `app.tsx` 的 `for await (ev of agent.run())` 大 switch 原样搬入，但所有 `setDisplayMessages(...)` 改调 `chat.appendAssistantContent/Thinking/addToolUse/updateToolResult`，所有计时/思考状态改调 `turn.*`
- **修复点**：`sendMessage` 的 `useCallback` 依赖数组里移除 `displayMessages.length`（因消息长度现在从 `chat` ref 读，不再闭包捕获），消除输入变化导致的 `sendMessage` 重建
- 保留 `await new Promise(r => setTimeout(r, 0))` 让出事件循环的机制（spec 明确不动）

**依赖：** `Agent`、`AgentEvent`、`Provider`、`ToolRegistry`、`ChatMessagesApi`、`TurnProgressApi`、`DebugLogger`。

---

### tui/hooks/useCommandMenu.ts（新增，F1.3）

**职责：** 命令建议生成、选中态、Tab 补全、命令分发。

**对外接口：**
```ts
export interface CommandMenuApi {
  readonly suggestions: CommandSuggestion[];
  readonly selectedIndex: number;
  /** 输入变化时刷新建议 */
  onInputChange(value: string): void;
  /** 清空建议（失焦/关闭菜单） */
  clear(): void;
  /** Tab 补全：把输入补为 /<命令名> （带尾随空格） */
  applyCompletion(): { input: string } | null;
  /** 上下方向键移动选中 */
  moveSelection(direction: 'up' | 'down'): void;
  /** 执行当前选中或解析的命令 */
  executeFromInput(input: string): { handled: boolean; newInput?: string };
}

export interface UseCommandMenuParams {
  commandContext: CommandContext;
  allProviders: readonly ProviderItemConfig[];
  providerConfig: ProviderItemConfig;
  onSendMessage: (text: string) => void;
  onProviderMenuOpen: () => void;
  onModelMenuOpen: () => void;
  onClearInput: () => void;
  logger: DebugLogger | null;
}

export function useCommandMenu(params: UseCommandMenuParams): CommandMenuApi;
```

**实现要点：** 把 `app.tsx` 的 `updateSuggestions`/`clearSuggestions`/`applyCompletion`/`executeCommand` 四个函数及其依赖收拢。`executeFromInput` 内部按 type 分发 local/prompt/menu，对 menu 调 `onProviderMenuOpen`/`onModelMenuOpen` 由 `useProviderModel` 接管。

**依赖：** `generateCommandSuggestions`、`parseSlashCommand`、`getCommands`、`CommandContext`、`CommandSuggestion`、`SlashCommand`。

---

### tui/hooks/useProviderModel.ts（新增，F1.4）

**职责：** Provider/Model 可变 state、Provider 实例派生、OverlayMenu 条目与切换回调。

**对外接口：**
```ts
export interface ProviderModelApi {
  readonly providerConfig: ProviderItemConfig;
  readonly modelName: string;
  readonly providerName: string;
  readonly provider: Provider;
  readonly menuState: { type: 'providers' | 'models'; items: MenuItem[] } | null;
  /** 打开 providers 菜单 */
  openProvidersMenu(): void;
  /** 打开 models 菜单 */
  openModelsMenu(): void;
  /** 菜单确认选中 */
  onMenuSelect(item: MenuItem): void;
  /** 菜单取消 */
  onMenuCancel(): void;
}

export interface UseProviderModelParams {
  initialProvider: ProviderItemConfig;
  allProviders: readonly ProviderItemConfig[];
  onAnnounce: (msg: string) => void;
  logger: DebugLogger | null;
}

export function useProviderModel(params: UseProviderModelParams): ProviderModelApi;
```

**实现要点：** 把 `app.tsx` 的 `providerConfig/modelValue/menuState` state、`provider` useMemo、`handleMenuSelect/handleMenuCancel` 收拢。`onAnnounce` 回调用于把"已切换到 Provider: X"这类提示追加进展示区（由 App 传 `chat.appendAssistantText`）。

**依赖：** `createProvider`、`ProviderItemConfig`、`Provider`、`MenuItem`、`DebugLogger`。

---

### tui/hooks/useTurnProgress.ts（新增，F1.6）

**职责：** 计时器、思考阶段时长、完成式文案、迭代轮次、流式信号。

**对外接口：**
```ts
export interface TurnProgressApi {
  readonly loading: boolean;
  readonly elapsedSeconds: number;
  readonly statusVerb: string;
  readonly thinkingStatus: ThinkingStatus;
  readonly completionText: string | undefined;
  readonly iteration: number;
  readonly streamingSignal: boolean;
  readonly turnStartMs: number;
  /** 循环开始：重置状态、启动计时器、建 AbortController 由 runner 管 */
  beginTurn(): void;
  /** 进入思考阶段 */
  enterThinking(): void;
  /** 离开思考阶段（计算时长，至少 2s） */
  leaveThinking(): void;
  /** 标记收到流式 chunk（复位卡顿） */
  pulseStreaming(): void;
  /** 一轮迭代完成（iteration+1） */
  onTurnComplete(): void;
  /** 整个循环结束（收尾完成式文案、清计时器） */
  endTurn(): void;
  /** 中断态收尾 */
  endTurnInterrupted(): void;
}

export function useTurnProgress(): TurnProgressApi;
```

**实现要点：** 把 `app.tsx` 的 `statusVerb/elapsedSeconds/thinkingStatus/completionText/iteration/streamingSignal` state、`timerRef/thinkingStartRef/turnStartRef`、`sampleVerb/sampleCompletionVerb/clearTimer` 收拢。`beginTurn/endTurn` 由 `useAgentRunner` 在 sendMessage 开头/finally 调用。

**依赖：** `SPINNER_VERBS`、`TURN_COMPLETION_VERBS`、`ThinkingStatus`。

---

### tui/hooks/useKeyboardInput.ts（新增，F1.5）

**职责：** 汇聚键盘事件并分发到各能力。

**对外接口：**
```ts
export interface KeyboardInputParams {
  loading: boolean;
  input: string;
  setInput: (updater: string | ((prev: string) => string)) => void;
  verbose: boolean;
  commandMenu: CommandMenuApi;
  agentRunner: AgentRunnerApi;
  providerModel: ProviderModelApi;
  onToggleVerbose: () => void;
  onExit: () => void;
  onSendText: (text: string) => void;
}

export function useKeyboardInput(params: KeyboardInputParams): void;
```

**实现要点：** 把 `app.tsx` 的 `useInput((inputKey, key) => {...})` 整块搬入（110+ 行键盘路由），内部改为调用传入的 `commandMenu.*` / `agentRunner.abort()` / `providerModel.*` / `onToggleVerbose` / `onExit` / `onSendText`。保留所有快捷键语义不变：Ctrl+C（流式中断/空闲退出）、Esc（中断/关菜单）、Ctrl+O（verbose）、Tab（补全）、↑↓（菜单）、Enter（命令执行/普通发送）、Backspace、可见字符。

**依赖：** `useInput`（smink）、各 Api 接口类型。

---

### tui/app.tsx（重写为薄组件，F4）

**职责：** 组合各 Hook，渲染 JSX。

**结构：**
```tsx
export function App({ initialProvider, allProviders, version, debug }: AppProps) {
  const { exit } = useApp();
  const terminalSize = useContext(TerminalSizeContext);

  const chat = useChatMessages(DEFAULT_SYSTEM_PROMPT);
  const turn = useTurnProgress();
  const providerModel = useProviderModel({
    initialProvider, allProviders,
    onAnnounce: (msg) => chat.appendAssistantText(msg),
    logger,
  });
  const registry = useMemo(() => createToolRegistry(), []);
  const logger = useMemo<DebugLogger | null>(() => debug ? new DebugLogger('.smcode/log').tap(startSession) : null, [debug]);
  const commandContext = useMemo(() => ({ /* 从 chat/turn/providerModel/tokenUsage 派生 */ }), [...]);
  const commandMenu = useCommandMenu({ commandContext, ..., onSendMessage: (t) => agentRunner.sendMessage(t), ... });
  const agentRunner = useAgentRunner({ provider: providerModel.provider, registry, chat, turn, logger, workDir });
  const [input, setInput] = useState('');
  const [verbose, setVerbose] = useState(false);

  useKeyboardInput({ loading: agentRunner.loading, input, setInput, verbose, commandMenu, agentRunner, providerModel, ... });

  return ( /* 纯渲染：WelcomeScreen + 消息列表 + InputBar + OverlayMenu */ );
}
```

**目标：** 单文件 < 200 行（重构前 936 行），主体为 Hook 调用 + JSX。

---

## 模块交互

### 发送一条消息的完整数据流

```
用户按 Enter
  └─ useKeyboardInput: 识别为普通文本 → agentRunner.sendMessage(text)
       └─ useAgentRunner.sendMessage:
            ├─ turn.beginTurn()              [启动计时器/重置状态]
            ├─ chat.addUserMessage(text)     [session + 展示列表]
            ├─ new Agent({...}).run()
            └─ for await (ev of run):
                 ├─ 'thinking_text' → turn.enterThinking()/pulseStreaming() + chat.appendAssistantThinking()
                 ├─ 'stream_text'   → turn.leaveThinking()/pulseStreaming() + chat.appendAssistantContent()  [O(1) 精准写入]
                 ├─ 'tool_use'      → chat.addToolUse()       [新增 loading 行]
                 ├─ 'tool_result'   → chat.updateToolResult() [O(1) 更新该行]
                 ├─ 'usage'         → setTokenUsage()
                 ├─ 'turn_complete' → turn.onTurnComplete()
                 └─ 'loop_complete' → (finally) turn.endTurn() + chat.finalizeTurn()
```

### 命令执行的交互

```
用户输入 /xxx + Enter
  └─ useKeyboardInput → commandMenu.executeFromInput(input)
       ├─ type='local'  → handler(commandContext) → 返回字符串则 chat.appendAssistantText()
       ├─ type='prompt' → agentRunner.sendMessage(command.prompt, 'none')
       └─ type='menu'   → providerModel.openProvidersMenu()/openModelsMenu()
            └─ OverlayMenu 渲染 → onMenuSelect → providerModel.onMenuSelect() → onAnnounce → chat.appendAssistantText()
```

### 模块依赖图（无环）

```
useKeyboardInput ──→ commandMenu, agentRunner, providerModel (调用方)
agentRunner ──→ chat, turn, providerModel.provider, registry
commandMenu ──→ agentRunner.sendMessage (prompt 类), providerModel (menu 类)
providerModel ──→ chat.appendAssistantText (announce)
turn ──→ (无依赖，纯状态)
chat ──→ ConversationSession (无依赖)
```

所有依赖单向，无循环。

## 文件组织

```
smcode/
├── src/
│   ├── tools/
│   │   └── registry.ts          【修改】新增 createToolRegistry 工厂导出
│   ├── tui/
│   │   ├── app.tsx              【重写】936 行 → < 200 行薄组件
│   │   ├── types.ts             【新建】DisplayMessage 类型族（外迁自 app）
│   │   ├── constants/
│   │   │   ├── figures.ts       （不变）
│   │   │   ├── spinner.ts       （不变）
│   │   │   └── app.ts           【新建】展示常量归集（DEFAULT_SYSTEM_PROMPT 等）
│   │   ├── hooks/               【新建目录】
│   │   │   ├── useChatMessages.ts
│   │   │   ├── useAgentRunner.ts
│   │   │   ├── useCommandMenu.ts
│   │   │   ├── useProviderModel.ts
│   │   │   ├── useTurnProgress.ts
│   │   │   └── useKeyboardInput.ts
│   │   ├── components/          （既有，不动）
│   │   ├── ToolBlock.tsx        （不动，仍导出 ToolBlockInfo）
│   │   ├── theme.ts             （不动）
│   │   └── utils/               （不动）
│   └── ...（其余模块不动）
└── tests/
    ├── agent/commands/config/tools/   （既有 11 文件，行为守护网，不动）
    └── tui/                           【新建目录】本章新增少量单测
        └── useChatMessages.test.ts    【新建】精准更新逻辑单测
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 架构机制 | 自定义 Hook 拆分 | 与现有 React + smink 栈零冲突、零新依赖（N2）；可读性提升最直接；渐进式、可逐 Hook 验证 |
| 流式精准更新实现 | ref 可变数组 + version 计数器 + useReducer bump | 彻底消除 O(n) map（F2）；对外仍返回只读数组，渲染层无感；比immer/不可变更新更轻 |
| 工具行索引 | Map<toolCallId, index> | 工具结果更新按 id 查找，O(1)；维护成本低（addToolUse 时写入，finalize 时不需清理） |
| sendMessage 依赖数组 | 移除 displayMessages.length | 流式状态改从 chat ref 读，不再闭包捕获长度，顺带消除闭包重建（spec 允许自然消除） |
| Hook 间通信 | App 层注入 + 接口回调 | 各 Hook 对外暴露 Api 对象，App 做组合；agentRunner 需要的 chat/turn 由 App 注入；providerModel 的 announce 通过回调注入 chat |
| 跨模块迁移落点 | toolRegistry→tools/、DisplayMessage→tui/types.ts、常量→tui/constants/app.ts | 各归其位，目录即文档（G2）；tui 内新建 types.ts 与 constants/app.ts 与既有 components/constants 并列 |
| 测试策略 | 现有 11 文件守护 + 新增 useChatMessages 单测 | N4 要求新分离纯逻辑有覆盖；useChatMessages 的精准更新是 F2 核心、最值得单测；其余 Hook 强依赖 React 渲染环境，不强制单测 |
| 键盘路由归属 | 独立 useKeyboardInput Hook | app.tsx 的 useInput 是纯事件分发，抽出后 App 不再含分支逻辑（F4） |

## 编码规范

**编程语言：** TypeScript（`.ts` / `.tsx`）

**构建/测试：** `tsc -p tsconfig.json` 编译；`bun test` 运行测试（`bun:test`）。`tsconfig` 开启 `strict` + `noUnusedLocals` + `noUnusedParameters` + `noFallthroughCasesInSwitch`，所有新代码须满足。

**适用的语言规范技能：** `ts-lang-spec`

开发阶段编写代码时，必须遵循 `ts-lang-spec` 技能中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。具体在本章须遵守的既有约定：
- 文件头部版权注释块（`Copyright © sumu. ...`，含 file name / author / date / version / description）
- 类私用成员 `_` 前缀；接口/类型 PascalCase；常量 UPPER_SNAKE_CASE
- 公开 API 用 JSDoc 注释（`/** ... */`），参数与返回值逐项说明
- ESM 显式 `.js` 后缀 import（NodeNext 解析要求）
- Hook 命名 `useXxx`，对外暴露 `XxxApi` 接口
