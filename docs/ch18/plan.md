# 会话持久化 Plan

## 技术栈

- 运行时：Node.js（`package.json` `"type": "module"`，bin 入口 `bin/smcode.js` → `out/index.js`）
- 语言：TypeScript 5.x（ESM，ES2022，NodeNext；`tsc -p tsconfig.json` 产物到 `out/`）
- LLM SDK：`openai`（OpenAI 兼容协议）
- TUI：React + `@smai-kit/smink`（Ink 风格终端渲染）
- 配置：`js-yaml`
- 测试：`bun test`（仅单测，无渲染测试）
- 文件 I/O：`node:fs`（`appendFileSync` 用在落盘路径、`readFileSync` 用在恢复路径、`mkdirSync` 用在目录创建）、`node:crypto`（`randomBytes` 用在 sessionId 随机段）、`node:path`、`node:os`

## 架构概览

ch18 的会话持久化由一个独立目录 `src/session/` 承担，对外暴露窄接口，不侵入 ConversationSession 核心、不侵入 Agent 主循环、不侵入 Provider 层。

```
src/
├── session/                    ★ ch18 新增：会话持久化
│   ├── types.ts                存储层类型：SessionMessage（JSONL 行）、SessionMeta（元信息）、SessionSummary（列表项）
│   ├── store.ts                存储读写：newSessionId / appendMessage / readSession / readMeta / updateMeta / listSessions / resolveSessionId
│   ├── serialize.ts            ConversationMessage ↔ SessionMessage 双向转换
│   ├── restore.ts              从 SessionMessage[] 重建 ConversationSession（含 system prompt 注入）
│   └── manager.ts              SessionManager 类：协调 id + store + 实时落盘回调
├── conversation/
│   └── session.ts              ConversationSession（不改动核心；新增 importMessages 批量导入方法）
├── agent/
│   └── agent.ts                Agent（不改动；落盘由 useAgentRunner 在事件流消费侧驱动）
├── commands/
│   ├── index.ts                BUILTIN_COMMANDS 注册（新增 sessions / resume / new）
│   ├── sessions/               ★ 新增 /sessions 命令
│   ├── resume/                 ★ 新增 /resume 命令
│   └── new/                    ★ 新增 /new 命令
├── tui/
│   ├── app.tsx                 组合根：创建 SessionManager、启动时不自动恢复、--resume 时恢复
│   └── app-hooks/
│       ├── useAgentRunner.ts   事件流消费侧：每个落盘时机触发 manager.appendXxx
│       └── useChatMessages.ts  replaceSession 扩展为「替换 session + 同步重建展示消息」
├── commands/
│   └── types.ts                CommandContext 扩展：sessionManager / resumeSession / newSession
└── index.tsx                   main()：解析 --resume 参数、传入 App
```

依赖方向（严格单向）：

- `src/session/store.ts` 仅依赖 `node:fs` / `node:path` / `node:crypto` 与 `./types.js`。不依赖任何 src/ 业务模块。
- `src/session/serialize.ts` 依赖 `../conversation/types.js`（仅类型）与 `./types.js`。纯函数。
- `src/session/restore.ts` 依赖 `../conversation/session.js`（实例化 ConversationSession）与 `./serialize.js`。
- `src/session/manager.ts` 依赖 `./store.js`、`./serialize.js`、`../conversation/session.js`（类型）。
- `src/tui/app.tsx` 是唯一持有 `SessionManager` 实例的组合根；它把 manager 注入 `useAgentRunner`（落盘）与 `CommandContext`（命令）。
- `src/agent/agent.ts` **不改动**——落盘完全由 `useAgentRunner` 在消费 AgentEvent 的 switch 中触发，Agent 对持久化无感知。

## 数据流

### 写入流（实时落盘）

```
用户发送消息 / Agent 事件流到达落盘点
    │
    ▼
useAgentRunner.ts 事件 switch：
  ├─ addUserMessage(text)            → manager.appendUserMessage(text)
  ├─ stream_end → addAssistantFull   → manager.appendAssistantFull(text, thinking, toolCalls)
  └─ tool_result → addToolResults    → manager.appendToolResults(toolResults)
    │
    ▼
SessionManager.appendXxx(message)
  ├─ serialize.toSessionMessage(message)   → SessionMessage（JSONL 行对象）
  └─ store.appendMessage(workDir, sessionId, sessionMessage)
       ├─ path = .smcode/sessions/<sessionId>.jsonl
       ├─ mkdirSync(.smcode/sessions, { recursive: true })
       └─ appendFileSync(path, JSON.stringify(line) + "\n", 'utf-8')
            └─ 失败 → 静默吞掉（不中断主流程）
```

### 读取流（恢复）

```
App 启动（--resume <id>）或 /resume <id> 命令
    │
    ▼
store.resolveSessionId(workDir, input)   → 完整 sessionId（前缀匹配）
    │
    ▼
store.readSession(workDir, sessionId)    → SessionMessage[]（逐行 JSON.parse，损坏行跳过+计数）
    │
    ▼
restore.restoreFromMessages(sessionMessages, systemPrompt)
  ├─ serialize.fromSessionMessage(msg)   → ConversationMessage（逐行）
  ├─ new ConversationSession(systemPrompt)
  ├─ session.importMessages(convMessages)  ← 新增批量导入方法
  └─ return { session, skippedCount }
    │
    ▼
useChatMessages.replaceSession(newSession)
  ├─ sessionRef.current = newSession
  └─ rebuildDisplayMessages(newSession)   ← 新增：从 session.getMessages() 重建 DisplayMessage[]
    │
    ▼
SessionManager 切换：manager.switchTo(resumedSessionId)  ← 后续追加写入恢复的会话文件
```

### 元信息流

```
进程启动创建新会话：
  manager = new SessionManager(workDir, { provider, model })
    ├─ sessionId = newSessionId()
    └─ store.updateMeta(workDir, sessionId, { provider, model })  ← 写/覆盖 .smcode/sessions/<id>.meta.json

/sessions 列表：
  store.listSessions(workDir)
    ├─ readdirSync(.smcode/sessions, '*.jsonl')
    ├─ 对每个文件 statSync 取 mtime
    ├─ readMeta 取元信息（无元信息则用首行推断）
    └─ 按 mtime 倒序返回 SessionSummary[]

provider/model 切换：
  manager.updateMeta({ provider, model }) → store.updateMeta(...)
```

## 核心数据结构与接口

```typescript
// src/session/types.ts

/** JSONL 行的 kind 判别字段（对应 ConversationMessage 的 role + 特征） */
type SessionMessageKind = 'user' | 'assistant' | 'system-reminder' | 'tool';

/** 一条持久化的消息（JSONL 的一行） */
interface SessionMessage {
  /** 消息种类（注意：ConversationMessage 的 'system' 不落盘，system-reminder 的 user 消息用 'system-reminder' 标记） */
  kind: SessionMessageKind;
  /** 消息文本内容 */
  content: string;
  /** 思考过程（仅 assistant） */
  thinking?: string;
  /** 工具调用（仅 assistant，对应 provider ToolCall） */
  toolCalls?: { id: string; name: string; arguments: Record<string, unknown> }[];
  /** 工具结果（仅 tool） */
  toolResults?: { toolCallId: string; content: string; isError: boolean }[];
  /** 写入时间戳（ISO 字符串，调试/排序用，恢复时忽略） */
  ts?: string;
}

/** 会话元信息（.smcode/sessions/<id>.meta.json） */
interface SessionMeta {
  /** 会话 id */
  sessionId: string;
  /** 启动时间（ISO 字符串） */
  startedAt: string;
  /** 最近一次使用的 provider 显示名 */
  provider: string;
  /** 最近一次使用的 model 名 */
  model: string;
}

/** /sessions 列表项（元信息 + 运行时统计） */
interface SessionSummary {
  /** 会话 id */
  sessionId: string;
  /** 启动时间（ISO 字符串） */
  startedAt: string;
  /** provider 显示名 */
  provider: string;
  /** model 名 */
  model: string;
  /** 消息条数（从 jsonl 文件行数统计，不含 meta） */
  messageCount: number;
  /** 文件最后修改时间（mtime 的 ms） */
  mtimeMs: number;
}

/** 恢复结果 */
interface RestoreResult {
  /** 重建的会话实例 */
  session: ConversationSession;
  /** 跳过的损坏行数 */
  skipped: number;
}
```

```typescript
// src/session/store.ts

/** 生成新会话 id：<base36 时间戳>-<6 位 hex 随机> */
function newSessionId(): string;

/** 拼接会话文件路径 */
function getSessionFilePath(workDir: string, sessionId: string): string;

/** 拼接元信息文件路径 */
function getMetaFilePath(workDir: string, sessionId: string): string;

/** 追加一条消息到会话文件（append-only） */
function appendMessage(workDir: string, sessionId: string, msg: SessionMessage): void;

/** 读取会话全部消息（逐行 parse，损坏行跳过并计入 skipped） */
function readSession(workDir: string, sessionId: string): { messages: SessionMessage[]; skipped: number };

/** 读取元信息（文件不存在返回 null） */
function readMeta(workDir: string, sessionId: string): SessionMeta | null;

/** 写/覆盖元信息（整体写，非 append） */
function updateMeta(workDir: string, sessionId: string, meta: SessionMeta): void;

/** 列出全部会话摘要（按 mtime 倒序） */
function listSessions(workDir: string): SessionSummary[];

/** 用输入（完整 id 或前缀）解析出唯一匹配的 sessionId；无匹配返回 null，多匹配返回 null */
function resolveSessionId(workDir: string, input: string): string | null;
```

```typescript
// src/session/serialize.ts

/** ConversationMessage → SessionMessage（system 角色返回 null 表示不落盘） */
function toSessionMessage(msg: ConversationMessage): SessionMessage | null;

/** SessionMessage → ConversationMessage（恢复时用） */
function fromSessionMessage(msg: SessionMessage): ConversationMessage;
```

```typescript
// src/session/restore.ts

/** 从 SessionMessage[] 重建 ConversationSession */
function restoreFromMessages(
  messages: SessionMessage[],
  systemPrompt: string,
): RestoreResult;
```

```typescript
// src/session/manager.ts

/**
 * 会话管理器：协调 sessionId + 落盘 + 元信息
 *
 * 单进程单实例，由 app.tsx 持有 ref。所有写入都是同步 appendFileSync，
 * 错误静默吞掉（N6 错误隔离）。
 */
class SessionManager {
  constructor(workDir: string, meta: { provider: string; model: string });

  /** 当前会话 id（只读） */
  readonly sessionId: string;

  /** 落盘一条用户消息 */
  appendUserMessage(content: string): void;

  /** 落盘一条完整助手消息（含 thinking / toolCalls） */
  appendAssistantFull(text: string, thinking: string, toolCalls: ToolCall[]): void;

  /** 落盘一轮工具结果 */
  appendToolResults(results: ToolResultBlock[]): void;

  /** 切换到指定会话 id（恢复后调，后续追加写入新 id 的文件） */
  switchTo(sessionId: string, meta: { provider: string; model: string }): void;

  /** 更新元信息（provider/model 切换后调） */
  updateMeta(meta: { provider: string; model: string }): void;
}
```

```typescript
// src/conversation/session.ts（新增方法）

class ConversationSession {
  // ... 既有方法不变 ...

  /**
   * 批量导入消息（恢复时用）
   * 直接替换内部 _messages 数组为 [systemPrompt 消息（若有）, ...导入的消息]。
   * 跳过导入消息中的 system 角色（system 由构造器/当前进程提供）。
   */
  importMessages(messages: ConversationMessage[]): void;
}
```

```typescript
// src/commands/types.ts（CommandContext 扩展）

interface CommandContext {
  // ... 既有字段不变 ...

  /** ch18：会话管理器（/sessions、/resume、/new 用） */
  sessionManager: SessionManager;
  /** ch18：恢复指定会话（/resume 用），返回提示文本 */
  resumeSession: (sessionId: string) => string;
  /** ch18：新建空白会话（/new 用），返回提示文本 */
  newSession: () => string;
}
```

```typescript
// src/index.tsx（main 参数扩展）

interface SmcodeCliArgs {
  /** 配置文件路径 */
  configPath: string;
  /** ch18：启动时恢复的会话 id（完整或前缀），无则 undefined */
  resume?: string;
}

function parseArgs(args: readonly string[]): SmcodeCliArgs;
```

## 模块设计

### `src/session/store.ts`

**职责**：纯存储读写——会话 id 生成、JSONL 追加读、元信息 JSON 读写、会话列表枚举与排序、id 前缀解析。不含任何业务语义。

**对外接口**：`newSessionId / getSessionFilePath / getMetaFilePath / appendMessage / readSession / readMeta / updateMeta / listSessions / resolveSessionId`。

**内部分工**：
- `newSessionId()`：`Date.now().toString(36) + '-' + randomBytes(3).toString('hex')`（6 位 hex 随机段）。
- `appendMessage`：`mkdirSync(sessionsDir, { recursive: true })`（幂等）→ `appendFileSync(path, JSON.stringify(msg) + '\n', 'utf-8')`。try/catch 静默吞掉（N6）。
- `readSession`：`readFileSync(path, 'utf-8')` → 按 `\n` split → 逐行 `JSON.parse`（try/catch，失败 skipped++，继续下一行）→ 过滤空行。文件不存在返回 `{ messages: [], skipped: 0 }`。
- `readMeta`：`readFileSync(metaPath, 'utf-8')` → `JSON.parse`；文件不存在或解析失败返回 null。
- `updateMeta`：`mkdirSync` 确保目录 → `writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8')`（整体覆盖写，非 append）。
- `listSessions`：`readdirSync(sessionsDir)` → 过滤 `.jsonl` → 对每个去后缀得 sessionId → `statSync(jsonlPath).mtimeMs` → `readMeta` 取元信息（null 时 provider/model 填 `'unknown'`，startedAt 填 mtime ISO）→ `readSession` 数 messages.length → 按 mtimeMs 倒序排序。目录不存在返回 `[]`。
- `resolveSessionId`：先试完整 id（`existsSync(jsonlPath)`）；不中则 `listSessions` 过滤 `startsWith(input)`；唯一返回该 id，零或多返回 null。

**依赖**：`node:fs` / `node:path` / `node:crypto`。

### `src/session/serialize.ts`

**职责**：ConversationMessage（展示级）与 SessionMessage（存储级）之间的双向纯函数转换。

**关键规则**：
- `toSessionMessage`：
  - `role === 'system'` → 返回 **null**（system prompt 不落盘，恢复时由当前进程重新生成，F13）。
  - `role === 'user'` → `kind: 'user', content`；若 content 含 `<system-reminder>` 包裹 → `kind: 'system-reminder'`（F8，区分普通 user 与注入提醒，恢复时重建为 user 角色）。
  - `role === 'assistant'` → `kind: 'assistant', content, thinking, toolCalls`（thinking / toolCalls 为空则省略）。
  - `role === 'tool'` → `kind: 'tool', toolResults`（content 为空串）。
  - `streaming` 字段不落盘（流式态是瞬态，恢复后一律非流式）。
- `fromSessionMessage`：
  - `kind === 'user'` → `{ role: 'user', content }`。
  - `kind === 'system-reminder'` → `{ role: 'user', content }`（恢复为 user 角色，content 含 `<system-reminder>` 标签）。
  - `kind === 'assistant'` → `{ role: 'assistant', content, thinking, toolCalls }`（无 streaming 字段，即非流式）。
  - `kind === 'tool'` → `{ role: 'tool', content: '', toolResults }`。

**依赖**：`../conversation/types.js`（仅类型）、`./types.js`。

### `src/session/restore.ts`

**职责**：从 SessionMessage[] 重建一个可用的 ConversationSession 实例。

**流程**：
1. `new ConversationSession(systemPrompt)`（systemPrompt 由调用方——app.tsx——用 `buildSystemPrompt(env)` 现算传入）。
2. 遍历 SessionMessage[]：`fromSessionMessage(msg)` → 收集 ConversationMessage[]。
3. `session.importMessages(convMessages)`（跳过 system 角色——已被构造器注入）。
4. 返回 `{ session, skipped: readSession 的 skipped }`。

**依赖**：`../conversation/session.js`、`./serialize.js`。

### `src/session/manager.ts`

**职责**：会话级协调器——持有当前 sessionId、把业务消息转化为 SessionMessage 并委托 store 落盘、元信息维护。

**设计要点**：
- 构造时 `newSessionId()` 生成新 id，写 meta（provider/model/startAt）。
- `appendUserMessage / appendAssistantFull / appendToolResults` 三方法分别构造 SessionMessage 并调 `store.appendMessage`。错误在 store 层静默，manager 不再 catch（保持调用方代码干净）。
- `switchTo(sessionId, meta)`：把内部 sessionId 换成恢复的 id，写 meta（更新 provider/model）。后续 append 写入恢复的文件。
- `updateMeta(meta)`：调 `store.updateMeta` 更新当前 id 的元信息。

### `src/conversation/session.ts`（改动）

**唯一新增**：`importMessages(messages: ConversationMessage[]): void`。
- 直接 `this._messages = [...this._messages, ...messages.filter(m => m.role !== 'system')]`。
- 保留构造器注入的 system 首条（因为 filter 掉了导入中的 system）。
- 不触发权限模式、planSlug 等状态变化（那些是会话级配置，不属于消息历史）。

**不改动**：`addUserMessage / addAssistantFull / addToolResults / addSystemReminder / getMessagesForModel / getMessages` 等既有方法签名与行为完全不变（G5 非破坏式）。

### `src/tui/app.tsx`（改动）

**改动点**：
1. `AppProps` 新增可选 `resumeSessionId?: string`（来自 `--resume` 参数）。
2. 组合根新增 `sessionManagerRef = useRef<SessionManager | null>(null)`，首次渲染时初始化。
3. 启动逻辑：
   - `resumeSessionId` 存在 → `resolveSessionId` 解析 → `readSession` + `restoreFromMessages` 重建 session → `sessionManager.switchTo(resumedId, { provider, model })`。
   - `resumeSessionId` 不存在 → 正常 `new ConversationSession(buildSystemPrompt(env))` + `new SessionManager(workDir, { provider, model })`。
   - 解析失败 / 恢复失败 → 抛错（main 层 catch 报错退出）或降级空白会话（由错误类型决定）。
4. `commandContext` 新增 `sessionManager`、`resumeSession`、`newSession` 三个字段。
5. provider/model 切换回调（`useProviderModel` 的切换成功后）新增 `sessionManager.updateMeta({ provider, model })`。

**`resumeSession(sessionId: string): string` 实现**（app.tsx 内闭包）：
- `resolveSessionId(workDir, sessionId)` → null 时返回提示「未找到会话，用 /sessions 查看列表」。
- `readSession` + `restoreFromMessages` → 新 session。
- `chat.replaceSessionAndRebuild(newSession)`（useChatMessages 新增方法，替换 session + 重建展示消息）。
- `sessionManager.switchTo(resolvedId, { provider, model })`。
- 返回 `已恢复会话 <截断id>，共 N 条消息（跳过 M 行损坏）`。

**`newSession(): string` 实现**：
- `chat.clearMessages()`。
- `const fresh = new ConversationSession(buildSystemPrompt(env)); chat.replaceSessionAndRebuild(fresh)`。
- `sessionManagerRef.current = new SessionManager(workDir, { provider, model })`。
- 返回 `已开始新会话`。

### `src/tui/app-hooks/useAgentRunner.ts`（改动）

**改动点**：事件流 switch 中新增三个落盘触发点：
1. `chat.addUserMessage(text)` 之后（用户消息发出瞬间）→ `sessionManager.appendUserMessage(text)`。
2. Agent 一轮 `addAssistantFull` 之后 → 需要从 AgentEvent 获知「助手消息完成」时刻。**关键**：Agent 在 `loop_complete` 或 `turn_complete` 时，useAgentRunner 已通过流式累积了 fullText/thinking/toolCalls。落盘点选在 `finally` 块（循环结束时，已有完整 fullText）以及每轮工具执行后。具体见模块交互。
3. `tool_result` 事件处理后 → 此时工具结果已被 Agent 写入 session（`addToolResults`），useAgentRunner 从事件拿到 toolCallId/output/isError → `sessionManager.appendToolResults`。

**关键约束**：落盘从 useAgentRunner（消费侧）驱动，不从 Agent（生产侧）驱动。这保证 Agent 零改动、可独立测试。落盘所需的数据（fullText/thinking/toolCalls/toolResults）在事件流中均可获得。

### `src/tui/app-hooks/useChatMessages.ts`（改动）

**新增方法**：`replaceSessionAndRebuild(session: ConversationSession): void`。
- `sessionRef.current = session`（同既有 `replaceSession`）。
- 额外：从 `session.getMessages()` 重建 `messagesRef.current`（DisplayMessage[]），清空 `currentAssistantIndexRef` / `toolIndexRef`，`commit()` 触发渲染。

**新增初始化逻辑**：`useChatMessages` 首次渲染时检测传入的 session 是否已有历史消息（`--resume` 启动恢复场景）。若 session 的 messages 非空（且非仅 system 首条），则用 `rebuildDisplayFromSession` 纯函数重建 `messagesRef` 与 `toolIndexRef`，使恢复的历史问答立即显示在 TUI。重建逻辑提取为纯函数 `rebuildDisplayFromSession`，供初始化与 `replaceSessionAndRebuild` 共用。
- 重建映射：system → 跳过；user → `{ kind: 'user', content }`；assistant → `{ kind: 'assistant', content, thinking, streaming: false }`；tool → 每个 toolResult 产出 `{ kind: 'tool', toolCallId, toolName: '', argsSummary: '', output, isError, elapsed: 0, loading: false }`（恢复时无工具名/参数摘要等展示元数据，填空串）。

### `src/index.tsx`（改动）

**`parseArgs`**：扩展为解析 `--config`、`--resume` 与裸位置参数。
```typescript
function parseArgs(args: readonly string[]): SmcodeCliArgs {
  let configPath = DEFAULT_CONFIG_PATH;
  let resume: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (arg === '--config' && args[i + 1]) { configPath = args[i + 1]; i++; }
    else if (arg === '--resume' && args[i + 1]) { resume = args[i + 1]; i++; }
    else if (!arg.startsWith('--') && arg.length > 0) { resume = arg; }
  }
  return { configPath, resume };
}
```
> **裸位置参数兼容**：npm v7+ 的 `npm start -- --resume <id>` 会把 `--resume` 当作 npm 自身配置项剥离，导致脚本只收到 `<id>`。兼容裸位置参数后 `npm start -- <id>` 也能恢复。`main()` 把 `resume` 透传给 `<App resumeSessionId={resume} />`。

### `src/commands/sessions/`、`resume/`、`new/`（新增）

三个 local 命令，各一目录，遵循既有「一命令一目录 + 懒加载」模式：

- **`/sessions`**：`ctx.sessionManager` 无直接列表方法，由 handler 调 `listSessions(ctx.workDir)`（从 store 直接导出）→ 格式化为多行文本返回。展示：序号、截断 id、时间、provider/model、消息数。
- **`/resume <id>`**：取 `args`（命令名后的参数串）→ trim → 空 则返回用法提示 → `ctx.resumeSession(args)` → 返回提示文本。
- **`/new`**：`ctx.newSession()` → 返回提示文本。

## 模块交互

### 正常对话 + 实时落盘

```
用户输入 "帮我读一下这个文件"
    │
    ▼
useKeyboardInput chat:submit → useCommandMenu.executeFromInput
    │ 非 / 开头 → { handled: false }
    ▼
useAgentRunner.sendMessage("帮我读一下这个文件")
    ├─ chat.addUserMessage(text)
    ├─ sessionManager.appendUserMessage(text)         ★ 落盘点 1：用户消息
    ├─ new Agent({...}).run()
    │   for await ev:
    │     case stream_text → chat.appendAssistantContent(idx, ev.text)
    │     case tool_use    → chat.addToolUse(...)
    │     case tool_result → chat.updateToolResult(...)
    │                        sessionManager.appendToolResults([{toolCallId, content, isError}])  ★ 落盘点 3
    │   finally:
    │     turn.endTurn() + chat.finalizeTurn()
    │     ★ 落盘点 2：助手消息完成（从 chat.session.getMessages() 尾条取 assistant 消息）
    │     sessionManager.appendAssistantFull(lastAssistant.content, lastAssistant.thinking ?? '', lastAssistant.toolCalls ?? [])
```

> **落盘点 2 的实现细节**：useAgentRunner 在 `finally` 块中，从 `chat.session.getMessages()` 取最后一条 `role === 'assistant'` 的消息，调 `sessionManager.appendAssistantFull`。这保证无论 Agent 这一轮是自然结束还是工具循环多轮，最后一条完整的 assistant 消息都被持久化。工具循环中间的 assistant 消息（带 toolCalls 的）在落盘点 2 之前的 `turn_complete` 也会触发一次追加（见下文「多轮工具循环」）。

### 多轮工具循环的落盘时序

Agent 一轮可能多次 `turn_complete`（多轮 ReAct）。每个 `turn_complete` 标志一轮 assistant + tools 结束。落盘策略：

```
iteration 1: assistant(带 toolCalls) → tool_result
  ├─ turn_complete 触发：
  │   ├─ sessionManager.appendAssistantFull(本轮 assistant 的 text/thinking/toolCalls)
  │   └─ sessionManager.appendToolResults(本轮的 toolResults)
  ▼
iteration 2: assistant(纯文本，无 toolCalls)
  ├─ loop_complete 触发（finally）：
  │   └─ sessionManager.appendAssistantFull(最后一条 assistant)
```

**具体实现**：useAgentRunner 维护一个 `pendingToolResults: ToolResultBlock[]`，在 `tool_result` 事件时收集。在 `turn_complete` 时 flush：先 append 当前轮的 assistant 消息，再 append 收集的 toolResults，然后清空 pending。在 `loop_complete`（finally）时 append 最后一条 assistant（如果它还没被 turn_complete flush 过——用「最后 append 的消息是否等于当前尾条」判定，或简单地在 finally 追加尾条 assistant 但跳过已 append 的）。

> **简化方案**（推荐）：不在事件流逐事件落盘，而是在**每个 session 写入点**挂钩。即让 `SessionManager` 提供 `appendFromSession(session)` 方法，由 useAgentRunner 在 `turn_complete` 与 `finally` 时调，内部 diff session 当前长度与已落盘长度，追加增量。这样无需在事件流中维护复杂的 pending 状态。

### `--resume` 启动恢复

```
smcode --resume abc123
    │
    ▼
index.tsx main(): parseArgs → { configPath, resume: "abc123" }
    │
    ▼
<App resumeSessionId="abc123" ...>
    │
    ▼
app.tsx 首次渲染：
    ├─ resolvedId = store.resolveSessionId(workDir, "abc123")
    │   ├─ null → 抛 Error("未找到会话 abc123，用 /sessions 查看")
    │   └─ "abc123de" → 继续
    ├─ { messages, skipped } = store.readSession(workDir, resolvedId)
    ├─ { session, skipped } = restoreFromMessages(messages, buildSystemPrompt(env))
    ├─ sessionManager = new SessionManager(workDir, { provider, model })
    │   sessionManager.switchTo(resolvedId, { provider, model })
    ├─ useChatMessages(session)   ← 用恢复的 session 初始化
    └─ 渲染时展示恢复的历史消息
```

### 运行时 `/resume <id>`

```
TUI 输入 "/resume abc123"
    │
    ▼
useCommandMenu.executeFromInput → parseSlashCommand → { command: resume, args: "abc123" }
    │
    ▼
command.load() → handler(ctx, "abc123")
    ├─ resolvedId = store.resolveSessionId(ctx.workDir, "abc123")
    │   ├─ null → return "未找到会话，用 /sessions 查看列表"
    │   └─ "abc123de"
    ├─ { messages, skipped } = store.readSession(...)
    ├─ { session } = restoreFromMessages(messages, buildSystemPrompt(env))
    ├─ chat.replaceSessionAndRebuild(session)
    ├─ ctx.sessionManager.switchTo(resolvedId, { provider, model })
    └─ return `已恢复会话 ${resolvedId.slice(0,8)}…，共 ${messages.length} 条消息（跳过 ${skipped} 行损坏）`
```

### `/new` 新建会话

```
TUI 输入 "/new"
    │
    ▼
handler(ctx)
    ├─ chat.clearMessages()
    ├─ fresh = new ConversationSession(buildSystemPrompt(env))
    ├─ chat.replaceSessionAndRebuild(fresh)
    ├─ ctx.sessionManager = new SessionManager(workDir, { provider, model })  ← 新 id
    └─ return "已开始新会话"
```

## 文件组织

```text
src/
├── session/                          ★ ch18 新增
│   ├── types.ts                      — SessionMessage / SessionMeta / SessionSummary / RestoreResult
│   ├── store.ts                      — newSessionId / appendMessage / readSession / readMeta / updateMeta / listSessions / resolveSessionId / getSessionFilePath / getMetaFilePath
│   ├── serialize.ts                  — toSessionMessage / fromSessionMessage
│   ├── restore.ts                    — restoreFromMessages
│   └── manager.ts                    — SessionManager 类
├── conversation/
│   └── session.ts                    — 修改：新增 importMessages 方法
├── commands/
│   ├── types.ts                      — 修改：CommandContext 新增 sessionManager / resumeSession / newSession
│   ├── index.ts                      — 修改：BUILTIN_COMMANDS 新增 sessions / resume / new
│   ├── sessions/                     ★ 新增
│   │   ├── index.ts                  — 命令元数据 + 懒加载入口
│   │   └── sessions.ts               — handler 实现
│   ├── resume/                       ★ 新增
│   │   ├── index.ts
│   │   └── resume.ts
│   └── new/                          ★ 新增
│       ├── index.ts
│       └── new.ts
├── tui/
│   ├── app.tsx                       — 修改：AppProps 加 resumeSessionId；组合根创建 SessionManager；commandContext 扩展；resume/new 闭包
│   └── app-hooks/
│       ├── useAgentRunner.ts         — 修改：事件流消费侧触发落盘
│       └── useChatMessages.ts        — 修改：新增 replaceSessionAndRebuild
└── index.tsx                         — 修改：parseArgs 解析 --resume；透传 App

tests/
├── session/                          ★ 新增
│   ├── store.test.ts                 — appendMessage/readSession round-trip；损坏行跳过；listSessions 排序；resolveSessionId 前缀匹配
│   ├── serialize.test.ts             — ConversationMessage ↔ SessionMessage 双向；system 返回 null；system-reminder 标记
│   ├── restore.test.ts               — 恢复后 getMessagesForModel 配对完整；importMessages 跳过 system
│   └── manager.test.ts              — appendUserMessage/appendAssistantFull/appendToolResults 落盘；switchTo 切文件；updateMeta
└── conversation/
    └── import-messages.test.ts       — 新增：importMessages 批量导入 + 跳过 system
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 存储格式 JSONL（行式 JSON） | 每行一条消息，append-only | append 写性能最优（无需读改写）；单行损坏不毁全文（跳过该行）；与 reference.md 的会话存储方案一致；恢复时逐行 parse 即可 |
| 元信息用独立 `<id>.meta.json` | 与 `<id>.jsonl` 并列，整体覆盖写 | `/sessions` 列表不需读消息正文即可取摘要（F3）；provider/model 切换时整体覆盖而非 append（避免元信息行膨胀）；meta 丢失时可从 jsonl 首行时间戳降级推断 |
| 会话 id 格式 `<base36 ts>-<6 hex>` | 时间戳在前 + 随机段 | 时间戳段人类可读（可推断大致时间）；6 位 hex（3 字节随机）冲突概率极低；base36 压缩时间戳长度 |
| 落盘由 useAgentRunner（消费侧）驱动，非 Agent（生产侧） | 事件流 switch 中触发 SessionManager | Agent 零改动（G5 非破坏式）；落盘数据在事件流中均可获得；Agent 可保持无 I/O 副作用的纯计算语义，便于独立测试 |
| system prompt 不落盘 | `toSessionMessage` 对 system 角色返回 null | 环境信息（工作目录、时间、git 状态）会变，恢复时用当前环境重新生成更合理（F13）；避免落盘的 system 与新环境不符导致模型困惑 |
| system-reminder 用独立 kind 标记 | `kind: 'system-reminder'`（恢复为 user 角色） | 虽然恢复后都是 user 角色，但标记 kind 便于将来区分「真实用户输入」与「注入提醒」（调试/过滤用）；不影响 getMessagesForModel 输出（二者都映射为 role: user） |
| 恢复时 `importMessages` 直接替换 `_messages` | 而非逐条调 addUserMessage/addAssistantFull | 逐条调会触发多次不可变数组重建（O(n²)）；直接赋值 O(n)；importMessages 是恢复专用快路径，不走正常增量写入 |
| `replaceSessionAndRebuild` 重建展示消息 | 从 session.getMessages() 映射 DisplayMessage[] | 恢复后用户看到的必须与历史一致（F19）；恢复的消息无 streaming 态（一律 false）、无工具展示元数据（toolName/argsSummary 填空串，这些是运行时瞬态信息） |
| `--resume` 启动恢复时展示消息初始化 | useChatMessages 首次渲染检测 session 是否有历史，有则用 rebuildDisplayFromSession 重建 messagesRef | useChatMessages 的 messagesRef 初始为空数组，不会自动从 session 重建；若不补这步，`--resume` 恢复后 session 有历史但屏幕空白；同一重建纯函数被启动恢复与运行时 /resume 共用 |
| `/sessions` 列表消息条数从 jsonl 行数统计 | `readSession().messages.length` | 不在 meta 里存 messageCount（避免每次 append 都改 meta，与 append-only 原则冲突）；列表时读一次 jsonl 数行可接受（非热路径） |
| `--resume` 解析失败抛错退出 | main() catch 报错，return 1 | 启动时恢复失败是硬错误（用户明确指定了 id 却找不到），不应静默降级；与既有 config 加载失败的处理一致 |
| parseArgs 兼容裸位置参数 | 不以 `--` 开头的参数视为 resume 目标 | npm v7+ 的 `npm start -- --resume <id>` 会把 `--resume` 当 npm 配置项剥离，脚本只收到裸 `<id>`；兼容裸位置参数后 `npm start -- <id>` 也能恢复 |
| 运行时 `/resume` 失败返回提示文本 | handler return 字符串 | 运行时恢复失败不是硬错误（用户在 TUI 里可重试）；返回提示由 onLocalResult 展示为助手消息 |
| store 层方法全部同步 | appendFileSync / readFileSync / statSync / readdirSync | smcode 运行时是 Node（非 Bun），落盘是单行 KB 级，同步写延迟 < 1ms；与既有 DebugLogger（同步 appendFileSync）风格一致；避免引入 async 调用链复杂度 |
| store.appendMessage 错误静默吞掉 | try/catch 不 rethrow | 落盘失败不应中断主对话（F9/N6）；用户通过 `/sessions` 感知文件可能不完整；与 DebugLogger 的错误隔离策略一致 |
| SessionManager 由 app.tsx 用 useRef 持有 | `useRef<SessionManager | null>` 首次渲染初始化 | SessionManager 是有状态的单例（持有 sessionId）；useRef 保证跨渲染稳定引用；/new 时替换 ref.current 为新实例 |
| `/clear` 不触发新建会话文件 | `/clear` 仍只重建 session + 清展示，不动 SessionManager | spec F18 默认 `/clear` 语义不变；`/clear` 是「会话内操作」（清空当前对话），`/new` 才是「开新会话」；二者职责分明 |

## 编码规范

**编程语言：** TypeScript（ESM，ES2022，NodeNext）

**适用的语言规范技能：** ts-lang-spec

**文件编码规则（语言规范技能优先，以下为兜底）：**
- **新建文件**：UTF-8 无 BOM、LF 换行。
- **修改已有文件**（硬规则，不得覆盖）：必须保持原文件编码与换行符不变。经检查，本项目 src/ 文件均为 UTF-8 无 BOM + LF（部分文档文件如 docs/ 为 CRLF，需逐一确认）；修改时保持与原文件一致。

开发阶段编写代码时，必须遵循 ts-lang-spec 中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能，并严格遵守上述文件编码规则。

**项目特有约定（来自 AGENTS.md）：**
- ESM `.js` 导入：所有相对导入必须带 `.js` 后缀（即便源码是 `.ts`），NodeNext 要求；类型用 `import type`。
- 文件头注释块：每个源文件顶部是标准化中文块（Copyright / File name / Author / Date / Version / Description），新建文件沿用。
- 命名：工具文件 kebab-case（`session/store.ts`），类 PascalCase（`SessionManager`），Hook `useXxx`，常量 UPPER_SNAKE。
- 注释密度：中文、JSDoc 风格、相对密集——新代码匹配周围文件的注释密度。
- 缩进/换行：2 空格；LF 行尾（源文件）；UTF-8；文件末尾留空行。
- 绝不硬编码密钥。
