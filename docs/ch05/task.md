# smcode 第 5 章：Agent Loop Tasks

> 模块路径 `src/agent/*`、`src/provider/*`、`src/tools/*`、`src/conversation/*`、`src/tui/*`，运行时 Node.js + TypeScript。任务有序，每步留绿 `tsc --noEmit`。验证一律「先跑命令看输出，再下结论」。

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 修改 | `src/agent/events.ts` | `AgentEvent` 新增 `loop_complete`；新增 `LoopStopReason` 类型 |
| 修改 | `src/agent/streaming-executor.ts` | `collectResults(options?: { parallel })` 支持串行/并发 |
| 修改 | `src/agent/agent.ts` | `Agent.run()` 改 `while (looping)` ReAct 循环；`executeTools` 保序分批；`maxIterations`/`abortSignal`/截断 |
| 修改 | `src/agent/agent.ts`（`AgentConfig`） | 新增 `maxIterations?: number` 字段 |
| 修改 | `src/tools/types.ts` | `Tool` 接口加 `category`；新增 `ToolCategory` |
| 修改 | `src/tools/read-file.ts` | `category = 'read'` |
| 修改 | `src/tools/glob.ts` | `category = 'read'` |
| 修改 | `src/tools/grep.ts` | `category = 'read'` |
| 修改 | `src/tools/write-file.ts` | `category = 'write'` |
| 修改 | `src/tools/edit-file.ts` | `category = 'write'` |
| 修改 | `src/tools/bash.ts` | `category = 'command'` |
| 修改 | `src/conversation/session.ts` | 新增 `addSystemReminder(content)`（接口预留） |
| 修改 | `src/tui/app.tsx` | `AbortController` + Esc/Ctrl+C 取消 + ctrl+o 折叠切换 + 按需建段 + `iteration`/`verbose` 展示 + `loop_complete` 分派 + 空段清理 |
| 修改 | `src/tui/ToolBlock.tsx` | `ToolBlockInfo` 加 `expanded`；结果正文默认折叠、按 `expanded` 展开 |
| 扩展 | `tests/agent/agent.test.ts` | 多轮连环 / 上限 / 未知工具 / 保序分批 / 取消 / 历史一致性 场景 |

> 备注：`src/provider/*` 无需改动——`Provider.stream(signal)` 形参与流式解析（含 usage）在 ch04 已完备，本章直接复用。

---

## T1: 扩展 `AgentEvent` 与新增 `LoopStopReason`（纯类型，向后兼容）

**文件：** `src/agent/events.ts`
**依赖：** 无
**步骤：**
1. 在文件顶部（import 之后）新增 `LoopStopReason` 联合类型：`'end_turn' | 'max_iterations' | 'interrupted' | 'unknown_tools' | 'error'`，每个分支加 JSDoc 注释说明触发场景。
2. 在 `AgentEvent` 联合类型中**新增**一个成员：`{ type: 'loop_complete'; stopReason: LoopStopReason }`，附 JSDoc「整个 ReAct 循环结束——驱动 TUI 回空闲态」。
3. **保留** ch04 既有的全部事件成员（`stream_text` / `thinking_text` / `tool_use` / `tool_result` / `usage` / `turn_complete` / `error`），不改动它们的字段形态。
4. `turn_complete` 的 JSDoc 注释从「本轮对话完成」更新为「一次 stream 调用（一轮迭代）完成——多轮循环里每轮结束 yield 一次」。

**验证：** `npx tsc --noEmit` 通过（纯新增类型，不破坏现有消费方；TUI 的 `switch` 暂无 `loop_complete` 分支会走 `default`，编译不报错）。

---

## T2: 工具 `category` 分类（类型驱动，编译器强制补全）

**文件：** `src/tools/types.ts`、`src/tools/{read-file,glob,grep,write-file,edit-file,bash}.ts`
**依赖：** 无
**步骤：**
1. `src/tools/types.ts`：新增 `export type ToolCategory = 'read' | 'write' | 'command';`（附 JSDoc「工具安全分类——保序分批依据」）。
2. `src/tools/types.ts`：`Tool` 接口新增 `readonly category: ToolCategory;` 字段（必填，附 JSDoc「ch05 新增：read 并发 / write·command 串行」）。保留其余字段不变。
3. 6 个工具实现各加一行 `public readonly category`：
   - `read-file.ts` `ReadFileTool` → `public readonly category = 'read' as const;`
   - `glob.ts` `GlobTool` → `public readonly category = 'read' as const;`
   - `grep.ts` `GrepTool` → `public readonly category = 'read' as const;`
   - `write-file.ts` `WriteFileTool` → `public readonly category = 'write' as const;`
   - `edit-file.ts` `EditFileTool` → `public readonly category = 'write' as const;`
   - `bash.ts` `BashTool` → `public readonly category = 'command' as const;`
   位置：放在 `name` / `description` 字段附近，与既有字段风格一致。

**验证：**
- `npx tsc --noEmit` 通过——`category` 必填后，6 个工具实现都补上即编译通过；若有遗漏，编译器会报 `Property 'category' is missing`。
- `bun test tests/tools` 全通过（工具实现逻辑未变，仅加字段）。

---

## T3: `StreamingExecutor` 支持串行/并发

**文件：** `src/agent/streaming-executor.ts`
**依赖：** 无
**步骤：**
1. 新增 `export interface CollectOptions { parallel: boolean; }`（附 JSDoc）。
2. `collectResults(options?: CollectOptions)`：
   - 保留 swap 队列逻辑：`const calls = this._pending; this._pending = [];`。
   - `const parallel = options?.parallel ?? true;`（默认 `true`，向后兼容 ch04）。
   - `parallel === true`：沿用 ch04 的 `Promise.all(calls.map(...))` 路径（不改动）。
   - `parallel === false`：改成**顺序 await**——用一个普通 `for` 循环逐个 `await` 执行每个 `call`（与并发版用同一个内部处理函数：未注册工具返回 unknown 错误、execute 抛异常包成结构化错误、记录 elapsed）。
   - 抽出一个私有方法 `_runOne(call: PendingCall): Promise<ExecutedToolCall>` 复用并发与串行两条路径的单条执行逻辑，避免重复代码。
3. 新增 `hasPending(): boolean`（返回 `this._pending.length > 0`），供 Agent 判断队列状态（可选，便于调试/未来扩展）。
4. 更新 `collectResults` 的 JSDoc，说明 `parallel` 默认值与两种模式的语义。

**验证：** `npx tsc --noEmit` 通过；`bun test tests/agent`（ch04 既有用例）仍通过——因为默认 `parallel=true`，ch04 调用点 `collectResults()` 无参，行为不变。

---

## T4: `ConversationSession.addSystemReminder`（接口预留）

**文件：** `src/conversation/session.ts`
**依赖：** 无
**步骤：**
1. 新增公共方法 `addSystemReminder(content: string): void`：把 content 包成 `<system-reminder>\n${content}\n</system-reminder>`，push `{ role: 'user', content: wrapped }` 进 `_messages`。
2. 附 JSDoc：「写入 `<system-reminder>` 包裹的 user 消息；本章默认路径不调用，为后续 Plan Mode 预留」。
3. 位置：放在 `addToolResults` 方法之后，与既有 push 风格一致（`this._messages = [...this._messages, { ... }]`）。

> 说明：本章**不调用** `addSystemReminder`（Plan Mode 推迟）。此任务仅为接口先就位，避免后续章节返工。`tests/conversation` 若有快照/结构断言，确认不被破坏。

**验证：** `npx tsc --noEmit` 通过；`bun test`（全量）通过——新增方法不影响既有调用。

---

## T5: `Agent.run()` ReAct 循环主体（核心）

**文件：** `src/agent/agent.ts`、`tests/agent/agent.test.ts`
**依赖：** T1（事件类型）、T2（category）、T3（executor 串/并）、T4（session 不强制依赖，但已就位）
**步骤：**

### 5.1 `AgentConfig` 扩展
1. `src/agent/agent.ts` 的 `AgentConfig` 接口新增 `maxIterations?: number;`（附 JSDoc「迭代上限兜底，0 表示不限，默认 0」）。
2. `Agent` 类构造器读取 `this._maxIterations = config.maxIterations ?? 0;`，新增私有字段 `private readonly _maxIterations: number;`。

### 5.2 常量
3. 文件顶部（import 之后）新增常量：
   - `const MAX_OUTPUT_CHARS = 10000;`（工具输出截断上限）
   - `const MAX_UNKNOWN_TOOL_RUNS = 3;`（连续未知工具轮数阈值）
   - JSDoc 注释各自说明用途。

### 5.3 `run()` 改造为 ReAct 循环
4. 把 ch04 的「第一轮 stream → 工具 → 第二轮 stream 续答」整体替换为 `while (looping)` 循环。结构（按 plan.md「`run()` 算法」）：
   - `const toolSchemas = this._registry.getToolsForOpenAI();`
   - `let iteration = 0; let consecutiveUnknown = 0; let looping = true;`
   - `while (looping)`：
     - `iteration++;`
     - **迭代上限检查**：`if (this._maxIterations > 0 && iteration > this._maxIterations)` → `yield { type: 'error', error: new Error(\`达到迭代上限 ${this._maxIterations}，已停止\`) }; return;`
     - `let fullText = ''; let thinking = ''; const toolCalls: ToolCall[] = [];`
     - **流式收集**（`try`）：`for await (const chunk of this._provider.stream({ messages: this._session.getMessagesForModel(), tools: toolSchemas }, this._abortSignal))` 按 `chunk.type` 分派——`content` 累加 fullText 并 `yield stream_text`；`thinking` 累加并 `yield thinking_text`；`tool_call` push 进 toolCalls 并 `yield tool_use`；`usage` `yield usage`。
     - **catch 错误**：`if (this._abortSignal?.aborted)` → 走取消路径（见下）；否则 `yield { type: 'error', error }`（流出错，F2-5），`return`。
     - **取消检测**（流自然结束但已 abort）：`if (this._abortSignal?.aborted)` → `if (fullText !== '') this._session.addAssistantFull(fullText, '', '');` → `yield { type: 'loop_complete', stopReason: 'interrupted' };` `return;`。
     - **本轮 assistant 落库**：`this._session.addAssistantFull(fullText, thinking, toolCalls);`
     - **无工具调用（自然完成）**：`if (toolCalls.length === 0)` → `looping = false; yield { type: 'loop_complete', stopReason: 'end_turn' };`（while 自然退出）。
     - **有工具调用**：
       1. `const events = await this._executeTools(toolCalls);`（保序分批，见 5.4）
       2. `for (const ev of events) yield ev;`（按顺序 yield tool_result）
       3. **未知工具统计**：遍历 `toolCalls`，`this._registry.get(tc.name)` 判定；任一已注册 → `consecutiveUnknown = 0`，否则（本轮全部未注册）→ `consecutiveUnknown++`。`if (consecutiveUnknown >= MAX_UNKNOWN_TOOL_RUNS)` → `yield { type: 'loop_complete', stopReason: 'unknown_tools' };` `return;`。
       4. **结果截断 + 回灌**：把 `events` 里的 result 转成 `ToolResultBlock[]`（`content = this._truncateOutput(result.output)`，`isError = result.isError`），`this._session.addToolResults(toolResultBlocks);`。
       5. `yield { type: 'turn_complete' };`（本轮结束，进入下一轮）。

### 5.4 `executeTools`（保序分批）
5. 新增私有方法 `private async _executeTools(toolCalls: ToolCall[]): Promise<AgentEvent[]>`：
   - `const events: AgentEvent[] = [];`
   - `const toolCtx: ToolContext = { workDir: this._workDir };`
   - `let readBatch: ToolCall[] = [];`
   - 定义内联 helper `const flushReadBatch = async (): Promise<void> => { if (readBatch.length === 0) return; const executor = new StreamingExecutor(this._registry, toolCtx); for (const tc of readBatch) executor.submit(tc); const executed = await executor.collectResults({ parallel: true }); for (const exec of executed) events.push(this._toToolResultEvent(exec)); readBatch = []; };`
   - `for (const tc of toolCalls)`：
     - `const category = this._registry.get(tc.name)?.category ?? 'command';`（未知工具按 command 串行跑，但其实会走 StreamingExecutor 的 unknown 错误路径）
     - `if (category === 'read')` → `readBatch.push(tc);`
     - `else` → `await flushReadBatch();` 然后 `const executor = new StreamingExecutor(...); executor.submit(tc); const [exec] = await executor.collectResults({ parallel: false }); events.push(this._toToolResultEvent(exec));`
   - `await flushReadBatch();`（尾部只读批）
   - `return events;`
6. 新增私有方法 `private _toToolResultEvent(exec: ExecutedToolCall): AgentEvent`：返回 `{ type: 'tool_result', toolCallId: exec.toolCall.id, toolName: exec.toolCall.name, result: exec.result, elapsed: exec.elapsed }`（沿用 ch04 的字段形态）。
7. 新增私有方法 `private _truncateOutput(output: string): string`：`output.length > MAX_OUTPUT_CHARS ? output.slice(0, MAX_OUTPUT_CHARS) + '\n… (output truncated)' : output`。

### 5.5 测试（扩展 `tests/agent/agent.test.ts`）
8. 沿用 ch04 的 `FakeProvider`（按 `scripts: ChatStreamChunk[][]` 顺序消耗、记录 `callCount`）与 `collectEvents` helper。新增以下场景：
   - **场景 A（多轮连环 AC1）**：`fakeProvider` scripts 三轮——第 1 轮 `tool_call`(ReadFile) + usage；第 2 轮 `tool_call`(WriteFile) + usage；第 3 轮 `content` 文本 + usage。断言：事件序列含 `tool_use`×2、`tool_result`×2、`turn_complete`×2、`stream_text`、`loop_complete{stopReason:'end_turn'}`；`fakeProvider.callCount === 3`；`session.getMessages()` 末尾是 assistant 纯文本。
   - **场景 B（自然完成 AC2）**：scripts 一轮纯 `content` 文本。断言：`loop_complete{stopReason:'end_turn'}`；`callCount === 1`。
   - **场景 C（迭代上限 AC3）**：`fakeProvider` 恒返 `tool_call`；`new Agent({ maxIterations: 5, ... })`。断言：收到 `{ type: 'error' }`（或 `loop_complete{stopReason:'max_iterations'}`，按实现）；`callCount === 5`（或上限轮数）。
   - **场景 D（连续未知工具 AC4）**：`fakeProvider` 连续 3 轮返回未注册工具名。断言：第 3 轮后 `loop_complete{stopReason:'unknown_tools'}`。另写一用例：第 2 轮混入一个 ReadFile 调用，断言计数重置、不提前停（需 4 轮才停）。
   - **场景 E（保序分批 AC8）**：自定义注册两个插桩工具——`SlowRead`（`category:'read'`，execute 内记录开始/结束时间戳、`await sleep(50)`）、`SlowWrite`（`category:'write'`，同样记录时间戳、`await sleep(50)`）。`fakeProvider` 一轮返回 `[SlowRead, SlowRead, SlowWrite]`。断言：两个 SlowRead 的执行时间窗重叠（`startA < endB && startB < endA`）、SlowWrite 的 `startTime` 晚于两个 SlowRead 的 `endTime`、`tool_result` 事件顺序匹配调用序。
   - **场景 F（取消 AC9/AC10）**：插桩工具 execute 内 `await sleep(1000)`；构造 `AbortController`，`new Agent({ abortSignal: controller.signal, ... })`；启动 `collectEvents` 后 100ms `controller.abort()`。断言：generator 最终 yield `loop_complete{stopReason:'interrupted'}`；`session.getMessages()` 末尾是 assistant（无悬空 tool_use）。
   - **场景 G（流出错 AC5）**：`fakeProvider` 第一轮 stream 内 throw 一个 `Error('network')`。断言：收到 `{ type: 'error' }`；generator 结束；程序不崩。
9. **保留** ch04 既有 4 个用例（纯文本答复 / 工具闭环 / 单轮收口 / 未知工具）。注意「单轮收口」用例的语义变化——ch04 那个「续答又请求工具被丢弃」的用例需要调整为「续答又请求工具会触发下一轮」（因为本章改为多轮）。具体：把原「单轮收口」用例改写为「多轮：第一轮请求 ReadFile → 第二轮又请求 ReadFile → 第三轮纯文本」，断言 `callCount === 3`、有两个 `tool_use`。

**验证：** `bun test tests/agent` 全通过（场景 A–G + 改写后的 ch04 用例）；`npx tsc --noEmit` 无错误。

---

## T6: TUI 接入取消语义、迭代进度与折叠展示

**文件：** `src/tui/app.tsx`、`src/tui/ToolBlock.tsx`
**依赖：** T5
**步骤：**

### 6.1 状态与引用
1. 新增 `const [iteration, setIteration] = useState(0);`（当前迭代轮次）。
2. 新增 `const abortRef = useRef<AbortController | null>(null);`（本轮取消控制器）。
3. 新增 `const [verbose, setVerbose] = useState(false);`（详情展开模式，ctrl+o 切换，默认 `false`）。
4. 新增 `const displayMessagesRef = useRef(displayMessages); displayMessagesRef.current = displayMessages;`（state 的 ref 镜像，供异步事件循环读最新长度，避免闭包过期）。
5. 把原来的 `thinkingExpanded` state（ch04 按消息索引切思考）整体替换为上面的 `verbose`（全局布尔）。

### 6.2 `sendMessage` 改造（按需建段——多轮渲染顺序）
6. 进入 `sendMessage`（`setLoading(true)` 附近）：`abortRef.current = new AbortController();` `setIteration(0);`。
7. **不再预先创建固定的 assistant 段**（ch04 是循环前就 append 一条空 assistant 消息作为流式追加目标）。多轮循环里若所有轮文本都累加进同一段、而工具行 push 到末尾，会导致工具行跑到所有文本之后。改为「按需建段」：
   - `currentAssistantIndexRef.current = -1`（无活跃段）。
   - 新增 `ensureAssistantSegment()`：当 `currentAssistantIndexRef.current === -1` 时 append 一条新 assistant 段（用 `displayMessagesRef.current.length` 取新索引）、记录索引；否则不动。
   - `thinking_text` / `stream_text` / `error` 分支：写文本前先调 `ensureAssistantSegment()`，使每轮 preamble 落成独立段。
   - `tool_use` 分支：先把当前活跃段（`currentAssistantIndexRef.current !== -1` 时）标记 `streaming=false`、把 `currentAssistantIndexRef.current = -1`，再 push loading 工具行——这样下一段 assistant 文本会新建在工具行之后，保证「preamble → 工具行 → 结果 → 下一轮 preamble」严格按发生顺序交错。
8. 构造 Agent 时传入 abortSignal：`const agent = new Agent({ provider, registry, session: sessionRef.current, workDir: process.cwd(), abortSignal: abortRef.current.signal });`（`maxIterations` 默认不传 = 不限）。
9. 事件分派 `switch (ev.type)` 新增：
   - `case 'turn_complete':` → `setIteration((i) => i + 1);` `break;`（替换 ch04 原本的空 `break`）。
   - `case 'loop_complete':` → `break;`（循环结束，无需额外动作——`finally` 块统一收尾）。
10. `finally` 块改造（**含空段清理**）：
    ```ts
    setDisplayMessages((prev) =>
      prev
        .map((msg) => (msg.kind === 'assistant' ? { ...msg, streaming: false } : msg))
        .filter((msg) => {
          if (msg.kind !== 'assistant') return true;
          return msg.content.trim().length > 0 || (msg.thinking ?? '').length > 0;
        }),
    );
    setIteration(0);
    abortRef.current = null;
    setLoading(false);
    ```
    关键：先关闭所有 assistant 段流式态，再**剔除既无正文又无思考的空段**——「按需建段」下模型直接请求工具不说话的轮次会留下占位空段（只剩孤零零 `●` 圆点），必须过滤掉。

### 6.3 `useInput` 取消语义与折叠切换
11. 把现有的 `if (key.ctrl && inputKey === 'c') { exit(); return; }` 改为：
    ```ts
    if (key.ctrl && inputKey === 'c') {
      if (loading) {
        abortRef.current?.abort();   // 流式态：中断本轮，不退应用
      } else {
        exit();                       // 空闲态：退应用
      }
      return;
    }
    ```
12. 新增 Esc 取消：`if (key.escape && loading) { abortRef.current?.abort(); return; }`。
13. 把现有 `ctrl+o` 处理（ch04 的 `toggleLastThinking`）改为 `if (key.ctrl && inputKey === 'o') { setVerbose((v) => !v); return; }`（全局切换详情展开模式）。

### 6.4 ToolBlock 加 expanded（默认折叠结果正文）
14. `src/tui/ToolBlock.tsx`：`ToolBlockInfo` 接口新增 `expanded?: boolean;` 字段。
15. `ToolBlockComponent` 解构加入 `expanded`；结束态的结果正文渲染条件从 `{output && (...)` 改为 `{expanded && output && (...)`——默认折叠（`expanded` falsy）只显示标题行 `✻ ToolName args (Ns)`，`expanded=true` 才在其下显示 dim 色结果摘要（截断 500 字符）。loading 态忽略 `expanded`（无结果可展开）。

### 6.5 渲染分派接入 verbose
16. 工具行渲染：`<ToolBlock ... expanded={verbose} />`。
17. 助手段渲染：`<AssistantMessage ... expanded={verbose} onToggleThinking={() => setVerbose((v) => !v)} />`（思考正文是否展开随全局 `verbose`；助手正文 `content` 始终显示，不受折叠影响）。
18. `InputBar` 的 `shortcutHint` 接入 verbose：`shortcutHint={loading ? 'esc to interrupt' : verbose ? 'ctrl+o to collapse' : 'ctrl+o to expand'}`。

### 6.6 迭代进度展示（F9）
19. 在动态区（`loading &&` 渲染 `StatusIndicator` 的同一 `<Box>` 区域内），追加一行显示当前轮次：
    ```tsx
    {loading && iteration > 1 && (
      <Box flexDirection="row" width="100%">
        <Box width={ICON_GUTTER_WIDTH} flexShrink={0} />
        <Box flexGrow={1} paddingRight={1}>
          <Text color={theme.dim}>↻ iteration {iteration}</Text>
        </Box>
      </Box>
    )}
    ```
    （仅多轮 `iteration > 1` 时显示，第 1 轮不显示避免噪音；`ICON_GUTTER_WIDTH` 需在 app.tsx import `./constants/figures.js`。）

**验证：** `npx tsc --noEmit` 无错误；`npm run build`（`tsc`）编译到 `out/` 成功；`node bin/smcode.js`（需 `.smcode/config.yaml` 配好 provider）启动 smink 应用、跑一条多轮任务——观察工具行只显示标题（无正文）、迭代轮次递增、Esc 中断、按 ctrl+o 所有工具结果与思考一并展开、再按折叠回去、再发一条继续。

---

## T7: 全量验证与端到端冒烟

**文件：** 无（验证）
**依赖：** T1–T6
**步骤：**
1. `npx tsc --noEmit`（编译期类型检查）。
2. `bun test`（全量单测，含 agent / tools / conversation）。
3. 端到端（OpenAI 兼容端点，用 `.smcode/config.yaml`）：
   - **多轮连环（AC1）**：问「读 `docs/ch04/spec.md`，再据其内容新建 `docs/ch04/summary.txt` 写一句话摘要」→ 观察 ReadFile → WriteFile 跨多轮自动连环、状态栏用量增长、动态区轮次递增、最终答复；工具行只显示标题（无结果正文）、preamble 与工具行按发生顺序交错。
   - **折叠/展开（AC14）**：跑一个含多步工具与思考的任务 → 默认所有工具行只显示标题、思考只显示提示行；按 ctrl+o → 本次问答**所有**工具结果正文与所有思考正文一并展开；再按 ctrl+o → 全部折叠回去；助手正文始终显示。
   - **用户取消（AC10）**：发一个会跑多步的任务，中途按 Esc（再试 Ctrl+C）→ 回空闲态不退出 → 再正常发一条继续对话（验证历史未坏、下一轮请求不报 400）。
   - **流出错（AC5）**：临时改坏 `baseUrl` 或断网发一条 → 错误提示、smink 应用不退出、改回后继续。
   - **空闲态退出**：不发任务时按 Ctrl+C → 应用退出。
   - **空段清理**：构造模型第一轮直接请求工具（不说话）的场景 → 观察无孤零零 `●` 圆点空行。
4. （可选）迭代上限手动复现：临时把 `new Agent({ maxIterations: 3, ... })` 跑一个会多步调工具的任务，观察第 3 轮后停止并提示。

**验证：** 全部命令通过、端到端各场景符合预期；密钥不回显（通读输出，N7）。

---

## 执行顺序

```text
T1 ─┐
T2 ─┼─ T5 ─ T6 ─ T7
T3 ─┤
T4 ─┘
```

（T1–T4 互相独立可并行；T5 依赖 T1/T2/T3；T4 不阻塞 T5 但建议先做以保接口完整；T6 依赖 T5；T7 收尾全部。）
