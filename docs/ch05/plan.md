# smcode 第 5 章：Agent Loop Plan

> 基于已批准的 spec.md。本文档与语言相关（TypeScript，运行时 Node.js，编译用 `tsc --noEmit`）。类型已对 smcode 现有的 `Provider`、`ConversationSession`、`ToolRegistry`、`Agent`、`AgentEvent`、`ChatStreamChunk` 核对。

## 技术栈

- **运行时**：Node.js（`bin/smcode.js` → `out/`，业务代码不依赖 bun 运行）
- **语言**：TypeScript，ES module（`"type": "module"`），编译用 `tsc --noEmit`
- **TUI**：@smai-kit/smink（React 渲染到终端）、沿用 ch01–ch04 的消息气泡 / 工具行 / 状态指示器
- **LLM SDK**：`openai` ^6.45.0（仅 OpenAI 兼容 Chat Completions 协议）
- **配置**：js-yaml（读 `.smcode/config.yaml`）
- **测试**：`bun test`（Agent / Provider 单测沿用 ch04 的 FakeProvider 模式）

## 架构概览

ch05 不新增包，在 ch04「agent / provider / tools / conversation / tui」之上**扩展**：

- **src/agent/**（扩展）：`Agent.run()` 从「单轮收口」改造成 `while (looping)` 的 ReAct 多轮循环；`AgentEvent` 联合类型新增 `loop_complete` 事件；`StreamingExecutor` 增加「保序分批」串/并行模式。
- **src/provider/**（扩展）：`Provider.stream()` 形参 `signal` 已存在（ch04 透传给 SDK），本章确认其一路传播到工具执行器的可中断等待；`OpenAIProvider` 无需改动（流式解析与 usage 已完备）。
- **src/tools/**（扩展）：`Tool` 接口新增 `category: 'read' | 'write' | 'command'` 字段（分批依据）；6 个工具按语义打 category；`ToolRegistry.get()` 已存在，本章依赖它做未知工具判定。
- **src/conversation/**（扩展）：`ConversationSession` 新增 `addSystemReminder(content)` 写 `<system-reminder>` 包裹的 user 消息（为后续 Plan Mode 预留接口、本章默认场景下不调用，但取消路径需要确认历史合法性方法已覆盖）。
- **src/tui/**（扩展）：`App` 组件引入 `AbortController`、`useInput` 区分流式态/空闲态的 Esc / Ctrl+C 语义、状态栏 / 动态区展示迭代轮次；事件分派新增 `loop_complete` / `iteration` 处理。

依赖方向：`tools → provider`（共享类型）、`agent → { provider, tools, conversation }`、`tui → { agent, tools, conversation, provider }`、`provider → config`。

## 数据流

```
用户输入 (InputBar)
  └─ session.addUserMessage(text)
  └─ abortController = new AbortController()
  └─ const agent = new Agent({ provider, registry, session, workDir, abortSignal, maxIterations? })
  └─ for await (const ev of agent.run()):       # AsyncGenerator
       ├─ stream_text   → 累积当前助手正文
       ├─ thinking_text → 累积思考
       ├─ tool_use      → 追加 loading 工具行
       ├─ tool_result   → 工具行更新为结束态 + 结果摘要
       ├─ usage         → 状态栏 token 累加
       ├─ turn_complete → iteration++（动态区轮次递增）
       ├─ loop_complete → 结束流式态、回空闲
       └─ error         → 错误提示块

# 流式态按 Esc 或 Ctrl+C
abortController.abort() → abortSignal.aborted 为真
  → provider.stream() 内 SDK fetch 抛 AbortError
  → Agent 在 catch 捕获、检测 aborted → 把已收集文本写入历史 → yield { type: 'loop_complete', stopReason: 'interrupted' } → return

# 空闲态按 Ctrl+C
useInput → exit()（退应用）
```

## 核心数据结构与接口

### `src/agent/events.ts`（扩展）

```ts
import type { ToolCall, TokenUsage } from '../provider/types.js';
import type { ToolResult } from '../tools/types.js';

/** 循环结束的原因 */
export type LoopStopReason =
  | 'end_turn'        // 自然完成（模型给出无工具调用的纯文本）
  | 'max_iterations'  // 触及迭代上限
  | 'interrupted'     // 用户取消
  | 'unknown_tools'   // 连续未知工具达阈值
  | 'error';          // 流出错

/** Agent 运行过程中产出的事件 */
export type AgentEvent =
  | { type: 'stream_text'; text: string }
  | { type: 'thinking_text'; text: string }
  | { type: 'tool_use'; toolCall: ToolCall }
  | {
      type: 'tool_result';
      toolCallId: string;
      toolName: string;
      result: ToolResult;
      elapsed: number;
    }
  | { type: 'usage'; usage: TokenUsage }
  /** 一轮（一次 stream 调用）完成——驱动 TUI 迭代计数 +1 */
  | { type: 'turn_complete' }
  /** 整个 ReAct 循环结束——驱动 TUI 回空闲态 */
  | { type: 'loop_complete'; stopReason: LoopStopReason }
  | { type: 'error'; error: Error };
```

> 说明：相比 ch04，仅**新增** `loop_complete`（携带 `stopReason`）。`turn_complete` 语义从「本轮对话完成」收窄为「一次 stream 调用（一轮迭代）完成」——多轮循环里每轮结束都 yield 一次。其余事件形态不变，向后兼容。

### `src/agent/agent.ts`（扩展）

```ts
import type { Provider } from '../provider/types.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ConversationSession } from '../conversation/session.js';

/** Agent 构造配置 */
export interface AgentConfig {
  /** Provider 实例（协议适配层） */
  provider: Provider;
  /** 工具注册中心 */
  registry: ToolRegistry;
  /** 会话历史管理 */
  session: ConversationSession;
  /** 工作目录（工具执行 cwd 基准） */
  workDir: string;
  /** 可选的取消信号——流式态中断时由 TUI abort() */
  abortSignal?: AbortSignal;
  /** 迭代上限兜底（0 表示不限，默认 0） */
  maxIterations?: number;
}

export class Agent {
  constructor(config: AgentConfig);
  /** 运行 ReAct 多轮循环，按事件驱动 UI */
  async *run(): AsyncGenerator<AgentEvent>;
}
```

### `src/agent/streaming-executor.ts`（扩展）

```ts
/** 收集结果选项：并发批或串行 */
export interface CollectOptions {
  /** true：本批 submit 后用 Promise.all 一次性并发收；false：每次 submit 后立即收（串行） */
  parallel: boolean;
}

export class StreamingExecutor {
  constructor(registry: ToolRegistry, ctx: ToolContext);
  /** 入队一个工具调用 */
  submit(toolCall: ToolCall): void;
  /**
   * 收集结果
   * - parallel=true：把已入队的全部 Promise.all 一次性收（并发批）
   * - parallel=false：每次 submit 后立即收（保证一个一个跑）
   * 始终 resolve，未注册工具与 execute 抛异常均转成结构化错误
   */
  collectResults(options?: CollectOptions): Promise<ExecutedToolCall[]>;
  /** 是否还有待执行调用 */
  hasPending(): boolean;
}
```

> 说明：ch04 的 `collectResults()` 无参、内部固定 `Promise.all`。本章加可选 `options.parallel`（默认 `true` 保持向后兼容）；Agent 在「写入/命令」串行批里以 `parallel=false` + 每次 submit 后立即 collect 的方式跑。

### `src/tools/types.ts`（扩展）

```ts
/** 工具安全分类——保序分批的依据 */
export type ToolCategory = 'read' | 'write' | 'command';

export interface Tool {
  readonly name: string;
  readonly description: string;
  /** ch05 新增：安全分类（read 并发 / write·command 串行） */
  readonly category: ToolCategory;
  schema(): Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}
```

### `src/conversation/conversation.ts`（即 `session.ts`，扩展）

```ts
export class ConversationSession {
  // ... ch04 既有方法保留
  addUserMessage(content: string): void;
  addAssistantFull(text: string, thinking: string, toolCalls: ToolCall[]): void;
  addToolResults(results: ToolResultBlock[]): void;
  getMessagesForModel(): ChatMessage[];
  getMessages(): readonly ConversationMessage[];

  /** ch05 新增：写入 <system-reminder> 包裹的 user 消息（为后续 Plan Mode 预留；本章默认路径不调用） */
  addSystemReminder(content: string): void;
}
```

> 说明：`addSystemReminder` 本章是「接口预留」——Plan Mode 推迟到后续章节，但接口先就位，避免后续返工。取消路径不依赖它（取消靠 `addAssistantFull(fullText, '', [])` 保证历史合法）。

## 模块设计

### src/agent/agent.ts（核心：`Agent.run()` ReAct 循环）

**职责：** ReAct 循环编排（F1/F2）、保序分批并发执行（F5）、事件流（F3/F8/F9）、终止历史一致性（F6）、用户取消传播（F7）。

**对外接口：** `Agent`、`AgentConfig`。

**依赖：** `Provider`、`ToolRegistry`、`ConversationSession`、`StreamingExecutor`。

**常量：**
- `MAX_OUTPUT_CHARS = 10000`——单条工具输出写历史前的字符截断上限。
- `MAX_UNKNOWN_TOOL_RUNS = 3`——连续未知工具轮数阈值。
- `DEFAULT_MAX_ITERATIONS = 0`——默认不限。

**`run()` 算法（AsyncGenerator）：**

```
1. toolSchemas = registry.getToolsForOpenAI()
2. iteration = 0, consecutiveUnknown = 0, looping = true
3. while (looping):
   a. iteration++
   b. if maxIterations > 0 && iteration > maxIterations:
        yield { type: 'error', error: new Error(`达到迭代上限 ${maxIterations}，已停止`) }
        return
   c. fullText = '', thinking = '', toolCalls = []
   d. try:
        for await (chunk of provider.stream({ messages, tools: toolSchemas }, abortSignal)):
          switch chunk.type:
            content → fullText += delta; yield stream_text
            thinking → thinking += delta; yield thinking_text
            tool_call → toolCalls.push(toolCall); yield tool_use
            usage → yield usage
      catch error:
        if abortSignal?.aborted:                      # 取消路径（见步骤 f）
          if fullText !== '': session.addAssistantFull(fullText, '', [])
          yield { type: 'loop_complete', stopReason: 'interrupted' }; return
        else:
          yield { type: 'error', error }; return      # 流出错（F2-5）
   e. 取消检测：if abortSignal?.aborted（流自然结束但用户已 abort）:
        if fullText !== '': session.addAssistantFull(fullText, '', [])
        yield { type: 'loop_complete', stopReason: 'interrupted' }; return
   f. 本轮 assistant 回合落库：session.addAssistantFull(fullText, thinking, toolCalls)
   g. if toolCalls.length === 0:                      # 自然完成（F2-1）
        looping = false
        yield { type: 'loop_complete', stopReason: 'end_turn' }
        continue（while 退出）
   h. 有工具调用：执行 + 回灌（见 executeTools）
   i. 未知工具统计：
        本轮任一 toolCall 已注册 → consecutiveUnknown = 0
        本轮全部未注册 → consecutiveUnknown++
        if consecutiveUnknown >= MAX_UNKNOWN_TOOL_RUNS:
          yield { type: 'loop_complete', stopReason: 'unknown_tools' }; return   # F2-4
   j. yield { type: 'turn_complete' }（本轮结束，进入下一轮 iteration）
```

**`executeTools(toolCalls)` 算法（F5 保序分批）：**

```ts
private async *executeTools(toolCalls: ToolCall[]): AsyncGenerator<AgentEvent> {
  // 按模型给出的顺序扫描，切出「连续只读批」与「单个写入/命令批」
  let readBatch: ToolCall[] = [];
  const flushReadBatch = async (): Promise<void> => {
    if (readBatch.length === 0) return;
    const executor = new StreamingExecutor(this._registry, this._ctx);
    for (const tc of readBatch) executor.submit(tc);
    const executed = await executor.collectResults({ parallel: true });   // 并发
    for (const exec of executed) {
      yield this._toToolResultEvent(exec);   // 按调用顺序回灌
    }
    readBatch = [];
  };

  for (const tc of toolCalls) {
    const category = this._registry.get(tc.name)?.category ?? 'command';
    if (category === 'read') {
      readBatch.push(tc);                    // 攒连续只读
    } else {
      // 遇到写入/命令：先冲掉已攒的只读批（保序），再串行跑这一个
      yield* flushReadBatch();
      const executor = new StreamingExecutor(this._registry, this._ctx);
      executor.submit(tc);
      const [exec] = await executor.collectResults({ parallel: false });  // 串行
      yield this._toToolResultEvent(exec);
    }
  }
  yield* flushReadBatch();   // 尾部只读批
}
```

> 注：上述为伪代码示意用 `yield*`，实际 `executeTools` 返回 `AgentEvent[]`（先收集再由 `run()` 逐个 yield），避免 generator-of-generator 的类型复杂度。每个 result 经 `_toToolResultEvent` 转成 `{ type: 'tool_result', ... }`，同时累积 `ToolResultBlock`（含截断）供回灌。

**结果截断（N4）：** `_truncateOutput(output)`——`output.length > MAX_OUTPUT_CHARS` 时 `output.slice(0, MAX_OUTPUT_CHARS) + '\n… (output truncated)'`，在转 `ToolResultBlock.content` 前执行。

**回灌（F6）：** 所有工具结果收集完后，`session.addToolResults(toolResultBlocks)` 一次性写入（沿用 ch04，多结果合并为一条 tool 角色消息）。

### src/agent/streaming-executor.ts（扩展）

**职责：** 提交工具调用、按 parallel 标志并发或串行跑、捕获 throw、记录 elapsed（秒）。

**改动：**
- `collectResults(options?: CollectOptions)`：`options.parallel` 默认 `true`（向后兼容 ch04）。
- `parallel === false` 时：把 `_pending` swap 出来后**逐个** `await` 执行（而非 `Promise.all`），保证串行。
- `parallel === true` 时：沿用 ch04 的 `Promise.all`。
- 未注册工具 / execute 抛异常的兜底逻辑不变。

### src/tools/types.ts、6 个工具实现（扩展）

**改动：**
- `types.ts`：新增 `export type ToolCategory = 'read' | 'write' | 'command'`；`Tool` 接口加 `readonly category: ToolCategory`（必填）。
- 6 个工具各加一行 `category`：
  - `read-file.ts` / `glob.ts` / `grep.ts` → `'read'`
  - `write-file.ts` / `edit-file.ts` → `'write'`
  - `bash.ts` → `'command'`

> 因为 `category` 是必填字段，TypeScript 编译器会强制每个 `implements Tool` 的类补上，遗漏即编译错——这是类型安全的天然保障。

### src/conversation/session.ts（扩展）

**改动：** 新增 `addSystemReminder(content: string)`——push `{ role: 'user', content: \`<system-reminder>\n${content}\n</system-reminder>\` }`。本章默认路径不调用（Plan Mode 推迟），但接口先就位。

### src/tui/app.tsx（扩展）

**职责：** 消费 `agent.run()` 事件流、维护流式态/空闲态、Esc/Ctrl+C 取消语义、迭代轮次与用量展示、工具结果与思考的折叠/展开。

**改动：**
1. 新增状态：
   - `iteration: number`（当前迭代轮次，`turn_complete` 事件 +1）。
   - `abortRef = useRef<AbortController | null>(null)`（本轮取消控制器）。
   - `verbose: boolean`（详情展开模式，ctrl+o 切换，默认 `false`；对标 Claude Code 的 transcript/verbose）。
   - `displayMessagesRef`（`displayMessages` 的 ref 镜像，供异步事件循环读最新长度，避免闭包过期）。
2. `sendMessage(text)` 改造（**按需建段**——多轮渲染顺序）：
   - **不再**像 ch04 那样循环前就 append 一条空 assistant 段作为流式追加目标。多轮循环里若所有轮文本都累加进同一段、而工具行 push 到末尾，会导致工具行跑到所有文本之后。
   - 改为「按需建段」：`currentAssistantIndexRef.current = -1`（无活跃段）；新增 `ensureAssistantSegment()`——写 assistant 文本（`stream_text`/`thinking_text`/`error`）前若 `currentAssistantIndexRef.current === -1` 则 append 一条新 assistant 段并记录索引。
   - `tool_use` 分支：先把当前活跃段标记 `streaming=false`、把 `currentAssistantIndexRef.current = -1`，再 push loading 工具行——使下一段 assistant 文本自然落在工具行之后，保证「preamble → 工具行 → 结果 → 下一轮 preamble」严格按发生顺序交错。
   - 新建 `AbortController`，`abortRef.current = new AbortController()`；`new Agent({ ..., abortSignal: abortRef.current.signal, maxIterations })`（`maxIterations` 默认不传 = 不限）。
   - 事件分派新增：
     - `turn_complete` → `setIteration(i => i + 1)`。
     - `loop_complete` → 进入收尾（最终答复落定、清空流式态），不 `return`（让 generator 自然结束）。
   - `finally` 块：关闭所有 assistant 段 `streaming=false` 并**剔除既无正文又无思考的空段**（「按需建段」机制下，模型直接请求工具不说话的轮次会留下占位空段，只剩孤零零 `●` 圆点，必须过滤掉）；`setLoading(false)`、`abortRef.current = null`、`setIteration(0)`。
3. `useInput` 改造：
   - 取消语义（F7）：`key.ctrl && inputKey === 'c'`，`loading` 为真则 `abortRef.current?.abort()`（中断本轮、不退应用），否则 `exit()`；`key.escape && loading` → `abortRef.current?.abort()`。
   - 折叠/展开（F10）：`key.ctrl && inputKey === 'o'` → `setVerbose(v => !v)`（全局切换详情展开模式）。
4. 迭代进度展示（F9）：动态区渲染一行 `Text`，流式态显示「↻ iteration N」（仅多轮 `iteration > 1` 时显示，第 1 轮不显示避免噪音）。
5. 渲染分派：
   - 工具行 `<ToolBlock ... expanded={verbose} />`——结果正文是否展开随全局 `verbose`。
   - 助手段 `<AssistantMessage ... expanded={verbose} onToggleThinking={toggleVerbose} />`——思考正文是否展开随全局 `verbose`。
   - `InputBar` 的 `shortcutHint` 接入 verbose 状态：空闲时显示 `ctrl+o to expand` / `ctrl+o to collapse`。

### src/tui/ToolBlock.tsx（扩展）

**职责：** 工具行渲染，结果正文默认折叠、按 `expanded` prop 展开。

**改动：** `ToolBlockInfo` 新增 `expanded?: boolean` 字段；结束态的结果正文渲染条件从 `output &&` 改为 `expanded && output &&`——默认折叠（`expanded` falsy）只显示标题行 `✻ ToolName args (Ns)`，`expanded=true` 才在其下显示 dim 色结果摘要（截断 500 字符）。loading 态忽略 `expanded`。

### src/tui/components/StatusIndicator.tsx（不变）

迭代轮次在 `App` 动态区直接渲染一行 `Text` 显示，不改动 StatusIndicator 既有签名。

## 模块交互

```
用户提交文本
  └─ App.sendMessage:
       ├─ session.addUserMessage(text)
       ├─ abortController = new AbortController()
       ├─ agent = new Agent({ provider, registry, session, workDir, abortSignal, maxIterations? })
       └─ for await (ev of agent.run()):
            └─ Agent.run (AsyncGenerator, ReAct 循环):
                 while looping:
                   ├─ iteration++; (若超 maxIterations) yield error; return
                   ├─ stream = provider.stream({ messages, tools }, abortSignal)
                   │    └─ OpenAIProvider: 翻译 SDK 流式 chunk → ChatStreamChunk
                   │         content / thinking / tool_call / usage
                   │    → Agent 转发 stream_text / thinking_text / tool_use / usage、累积 toolCalls
                   ├─ catch / abortSignal.aborted:
                   │    session.addAssistantFull(fullText, '', [])
                   │    yield loop_complete{ stopReason: 'interrupted' }; return
                   ├─ session.addAssistantFull(fullText, thinking, toolCalls)
                   ├─ 有 toolCalls:
                   │    ├─ executeTools:
                   │    │     连续 read 批 → StreamingExecutor.collectResults({ parallel: true })
                   │    │     write/command 单个 → StreamingExecutor.collectResults({ parallel: false })
                   │    │     截断 output → 累积 ToolResultBlock
                   │    ├─ yield tool_result × N（按调用顺序）
                   │    ├─ 未知工具计数 ≥ 3 → yield loop_complete{ stopReason: 'unknown_tools' }; return
                   │    ├─ session.addToolResults(toolResults)
                   │    └─ yield turn_complete（下一轮）
                   └─ 无 toolCalls:
                        looping = false
                        yield loop_complete{ stopReason: 'end_turn' }
  └─ App: 按事件 setState，smink 自动重渲染

# Esc / Ctrl+C(流式态) → abortController.abort()
#   → OpenAI SDK fetch 抛 AbortError → Agent catch 检测 aborted → 收尾历史 → yield loop_complete{ 'interrupted' }
# Ctrl+C(空闲态) → exit()
```

并发模型：`session` 在 `Agent.run()` 的单 AsyncGenerator 内串行操作；`Promise.all` 跑的只读批由 `StreamingExecutor` 各自调用独立 `Tool.execute()`，互不写 `session`；result 收集回主流程后再批量 `addToolResults`。满足 N2/N6。

## 文件组织

```text
smcode/
├── src/
│   ├── agent/
│   │   ├── agent.ts                  — 扩展：Agent.run() 改为 while(looping) ReAct 循环；executeTools 保序分批；maxIterations/abort
│   │   ├── events.ts                 — 扩展：AgentEvent 新增 loop_complete{ stopReason }；新增 LoopStopReason 类型
│   │   └── streaming-executor.ts     — 扩展：collectResults(options?: { parallel })，支持串行/并发
│   ├── provider/
│   │   ├── types.ts                  — 不变（Provider.stream 已含 signal 形参）
│   │   ├── openai.ts                 — 不变（流式解析 + usage 已完备，signal 已透传 SDK）
│   │   └── factory.ts                — 不变
│   ├── tools/
│   │   ├── types.ts                  — 扩展：Tool 接口加 category；新增 ToolCategory
│   │   ├── registry.ts               — 不变（get/getToolsForOpenAI 已足够）
│   │   ├── read-file.ts              — 修改：category = 'read'
│   │   ├── glob.ts                   — 修改：category = 'read'
│   │   ├── grep.ts                   — 修改：category = 'read'
│   │   ├── write-file.ts             — 修改：category = 'write'
│   │   ├── edit-file.ts              — 修改：category = 'write'
│   │   └── bash.ts                   — 修改：category = 'command'
│   ├── conversation/
│   │   ├── session.ts                — 扩展：addSystemReminder（接口预留，本章默认路径不调用）
│   │   └── types.ts                  — 不变
│   └── tui/
│       ├── app.tsx                   — 扩展：AbortController + useInput 取消/折叠语义 + 按需建段 + iteration/verbose 展示 + loop_complete 分派
│       ├── ToolBlock.tsx             — 扩展：ToolBlockInfo 加 expanded；结果正文默认折叠、按 expanded 展开
│       └── components/
│           └── StatusIndicator.tsx   — 不变（迭代轮次在 App 动态区直接渲染）
├── tests/
│   └── agent/
│       └── agent.test.ts             — 扩展：多轮连环 / 上限 / 未知工具 / 保序分批 / 取消 / 历史一致性 场景
├── package.json                      — 不变
└── tsconfig.json                     — 不变（strict: true）
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| Loop 放哪 | `Agent.run()` 返回 `AsyncGenerator<AgentEvent>`（沿用 ch04） | AsyncGenerator 天然把「事件流 + 取消传播」收敛在一个抽象里，TUI 端 `for await` 就能消费；ch04 已是此结构，本章只把内部「单轮收口」改成 `while (looping)`，对 TUI 透明。 |
| 事件分派类型 | `AgentEvent` 用 discriminated union（按 `type` 字段） | TS 编译器对 `switch (ev.type)` 做穷尽性检查，新增 `loop_complete` 时所有 `default` 分支编译报错，避免漏处理（N6）。 |
| 循环结束信号 | 新增 `loop_complete { stopReason }`，`turn_complete` 语义收窄为「一轮迭代完成」 | ch04 的 `turn_complete` 含义是「整个对话回合结束」；多轮循环里每轮都要给 TUI 一个递增轮次的钩子（`turn_complete`），而整个循环的终态单独用 `loop_complete` 携带 stopReason 表达。两者职责分明。 |
| 取消机制 | 标准 `AbortController` / `AbortSignal`（沿用 ch04 已透传的 `Provider.stream(signal)`） | OpenAI SDK 原生支持 `signal`，Esc/Ctrl+C 调 `controller.abort()` 即可一路传播到 SDK 内部 fetch；无需自造 token。 |
| 工具批结构 | 一次回复内：连续 `category === 'read'` 并发一批、`'write'`/`'command'` 逐个串行 | 用户选定的「保序分批」：read 之后的 write 不会被提前；只读才并发加速。`bash` 归 `'command'`，可执行任意副作用，按串行处理。 |
| 并发实现 | `StreamingExecutor.collectResults({ parallel })`：`true` 用 `Promise.all`、`false` 逐个 await | 标准 JS 并发原语；ch04 已有 `Promise.all` 路径，本章只加串行分支，向后兼容。每个 `Tool.execute()` 返回 `Promise<ToolResult>`，错误用 try/catch 包成 `{ isError: true }`，不会让批整体 reject。 |
| 用量统计 | 沿用 ch04：Provider 在 `usage` chunk 携带 `TokenUsage`，Agent `yield { type: 'usage' }` 透传 | OpenAI 流式 usage 在 `stream_options.include_usage` 后随末尾 chunk 到达（ch04 已实现）；多轮循环每轮 yield 一次，TUI 累加。 |
| 工具结果截断 | `Agent.run()` 写入历史前对 `output` 做 10000 字符截断 + `'\n… (output truncated)'` | 兜底安全网：工具内部已截行/截字符，但 `bash` 可能产出未截过的大输出；多轮累积下二次截断防上下文炸掉（N4）。 |
| 未知工具阈值 | 内置 `MAX_UNKNOWN_TOOL_RUNS = 3` | 单次未知工具靠 `StreamingExecutor` 的 `"Error: unknown tool '...'"` 结构化错误回灌即可让模型纠偏；只有连续多轮全部未知才说明在对幻觉工具空转。混入任一已注册即重置。 |
| `maxIterations` 配置化 | `AgentConfig.maxIterations` 可传，默认 0（不限） | TUI 默认放开，自动化场景可传上限当兜底；默认 0 与 ch04「单轮闭环」语义平滑过渡（多轮任务不会因上限提前停）。 |
| `category` 必填 | `Tool` 接口加 `readonly category: ToolCategory`（必填） | 编译器强制 6 个工具实现都补上，遗漏即编译错；类型安全的天然保障，无需运行时校验。 |
| 迭代进度展示 | `turn_complete` 事件驱动 `iteration++`，TUI 动态区渲染轮次 | 无需新事件类型；复用 `turn_complete` 的语义（一轮迭代完成）即可，TUI 端 `useState` 累加。 |
| 工具结果/思考折叠模型 | 单一全局 `verbose: boolean`，ctrl+o 切换；所有工具结果与思考统一展开/折叠 | 对标 Claude Code 的 transcript/verbose 模式（查其源码：`useGlobalKeybindings` 的 `toggleTranscript` 切 `screen`，transcript 屏 `verbose={true}` 一开全开）。曾尝试「按回合索引 `Record<turnStart, boolean>`」只切最近一个回合，导致只展开最后一个思考——全局布尔才符合「本次问答全部展开」的语义。 |
| 多轮渲染顺序 | 「按需建段」：写助手文本前 `ensureAssistantSegment()`，工具行插入时关闭当前段 | 不像 ch04 预先建固定段，否则多轮所有文本合并进同一段、工具行 push 到末尾导致顺序错乱。按需建段让每轮 preamble 与工具行按发生顺序交错（N3）。 |
| 空段清理 | `finally` 块剔除「既无正文又无思考」的 assistant 段 | 「按需建段」下，模型直接请求工具不说话的轮次会留下空段（只剩孤零零 `●` 圆点），必须过滤掉。 |
| Plan Mode | 本章不做 | 用户决策：推迟到后续章节；`addSystemReminder` 接口先预留避免返工，但默认路径不调用。 |
| 文件后缀 | 全部 `.ts` / `.tsx`，import 写 `.js`（Node ESM 规则，沿用 ch04） | ch04 既有约定；`tsc` 编译后 `out/` 下是 `.js`，源码 import 必须写 `.js` 后缀。 |

## 编码规范

**编程语言：** TypeScript（运行时 Node.js，编译 `tsc`）

**适用的语言规范技能：** ts-lang-spec

开发阶段编写代码时，必须遵循 `ts-lang-spec` 技能中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。

**项目既有约定（须沿用）：**
- 文件头版权注释块（`Copyright © sumu. 2026-present...` + `Description`），与 ch04 各文件一致。
- ES module import 路径一律写 `.js` 后缀（源码 `.ts`，import `.js`）。
- `strict: true`，无 `any`，公共 API 用 JSDoc 注释。
- 工具类用 `class XxxTool implements Tool` 形态；类成员私有字段用 `_` 前缀。
