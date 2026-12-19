# 会话持久化 Tasks

> 本章会话持久化逻辑落在 `src/session/`（store / serialize / restore / manager 四文件 + types），ConversationSession 仅加一个 `importMessages` 方法，落盘由 `useAgentRunner` 消费侧驱动，命令入口在 `src/commands/sessions|resume|new/`。运行时 Node + TypeScript 5.x（ESM，NodeNext），类型检查用 `tsc -p tsconfig.json`，测试用 `bun test`。

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 新建 | `src/session/types.ts` | SessionMessage / SessionMeta / SessionSummary / RestoreResult 类型 |
| 新建 | `src/session/store.ts` | newSessionId / appendMessage / readSession / readMeta / updateMeta / listSessions / resolveSessionId / getSessionFilePath / getMetaFilePath |
| 新建 | `src/session/serialize.ts` | toSessionMessage / fromSessionMessage 双向转换 |
| 新建 | `src/session/restore.ts` | restoreFromMessages 从 SessionMessage[] 重建 ConversationSession |
| 新建 | `src/session/manager.ts` | SessionManager 类：协调 sessionId + 落盘 + 元信息 |
| 修改 | `src/conversation/session.ts` | 新增 `importMessages(messages)` 批量导入方法 |
| 修改 | `src/commands/types.ts` | CommandContext 新增 `sessionManager` / `resumeSession` / `newSession` |
| 修改 | `src/commands/index.ts` | BUILTIN_COMMANDS 新增 sessions / resume / new |
| 新建 | `src/commands/sessions/index.ts` | /sessions 命令元数据 + 懒加载入口 |
| 新建 | `src/commands/sessions/sessions.ts` | /sessions handler：列出历史会话 |
| 新建 | `src/commands/resume/index.ts` | /resume 命令元数据 + 懒加载入口 |
| 新建 | `src/commands/resume/resume.ts` | /resume handler：恢复指定会话 |
| 新建 | `src/commands/new/index.ts` | /new 命令元数据 + 懒加载入口 |
| 新建 | `src/commands/new/new.ts` | /new handler：新建空白会话 |
| 修改 | `src/tui/app-hooks/useChatMessages.ts` | 新增 `replaceSessionAndRebuild(session)` |
| 修改 | `src/tui/app-hooks/useAgentRunner.ts` | 事件流消费侧：三个落盘时机触发 SessionManager |
| 修改 | `src/tui/app.tsx` | AppProps 加 resumeSessionId；组合根创建 SessionManager；commandContext 扩展；resume/new 闭包；provider/model 切换刷新 meta |
| 修改 | `src/index.tsx` | parseArgs 解析 --resume；透传 App |
| 新建 | `tests/session/store.test.ts` | store 层：append/read round-trip、损坏行跳过、listSessions 排序、resolveSessionId 前缀匹配 |
| 新建 | `tests/session/serialize.test.ts` | serialize 双向转换、system 返回 null、system-reminder 标记 |
| 新建 | `tests/session/restore.test.ts` | 恢复后配对完整、importMessages 跳过 system |
| 新建 | `tests/session/manager.test.ts` | SessionManager 落盘、switchTo、updateMeta |
| 新建 | `tests/conversation/import-messages.test.ts` | importMessages 批量导入 |

---

## T1 - session/types.ts 类型定义

- **文件**：`src/session/types.ts`
- **依赖**：无
- **步骤**：
  1. 新建文件，写标准文件头注释块（Copyright / File name / Author / Date / Version / Description）。
  2. 导出 `SessionMessageKind` 类型：`'user' | 'assistant' | 'system-reminder' | 'tool'`。
  3. 导出 `SessionMessage` 接口：字段 `kind: SessionMessageKind`、`content: string`、`thinking?: string`、`toolCalls?: { id: string; name: string; arguments: Record<string, unknown> }[]`、`toolResults?: { toolCallId: string; content: string; isError: boolean }[]`、`ts?: string`。每个字段加 JSDoc 中文注释。
  4. 导出 `SessionMeta` 接口：`sessionId: string`、`startedAt: string`、`provider: string`、`model: string`。
  5. 导出 `SessionSummary` 接口：`sessionId: string`、`startedAt: string`、`provider: string`、`model: string`、`messageCount: number`、`mtimeMs: number`。
  6. 导出 `RestoreResult` 接口：`session: ConversationSession`（import type from `../conversation/session.js`）、`skipped: number`。
- **验证**：`npx tsc -p tsconfig.json --noEmit` 通过，无类型错误。

## T2 - session/store.ts 存储读写

- **文件**：`src/session/store.ts`
- **依赖**：T1
- **步骤**：
  1. 新建文件，写标准文件头注释块。
  2. 顶部 import：`appendFileSync, readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, statSync` from `node:fs`；`join` from `node:path`；`randomBytes` from `node:crypto`；`SessionMessage, SessionMeta, SessionSummary` type from `./types.js`。
  3. 定义目录常量：`const SESSIONS_DIRNAME = '.smcode'`、`const SESSIONS_SUBDIR = 'sessions'`。
  4. 实现 `newSessionId(): string`：`Date.now().toString(36) + '-' + randomBytes(3).toString('hex')`。
  5. 实现 `getSessionFilePath(workDir, sessionId): string`：`join(workDir, SESSIONS_DIRNAME, SESSIONS_SUBDIR, sessionId + '.jsonl')`。
  6. 实现 `getMetaFilePath(workDir, sessionId): string`：同上但后缀 `.meta.json`。
  7. 实现 `appendMessage(workDir, sessionId, msg): void`：
     - `const dir = join(workDir, SESSIONS_DIRNAME, SESSIONS_SUBDIR)`。
     - `mkdirSync(dir, { recursive: true })`（幂等）。
     - `appendFileSync(getSessionFilePath(workDir, sessionId), JSON.stringify(msg) + '\n', 'utf-8')`。
     - 整体 try/catch，catch 块空（静默吞掉，N6 错误隔离）。JSDoc 注明「写入失败静默，不中断主流程」。
  8. 实现 `readSession(workDir, sessionId): { messages: SessionMessage[]; skipped: number }`：
     - `const path = getSessionFilePath(workDir, sessionId)`。
     - `existsSync(path)` 为 false → return `{ messages: [], skipped: 0 }`。
     - `const raw = readFileSync(path, 'utf-8')`。
     - `const lines = raw.split('\n')`；逐行遍历：空行跳过；`try JSON.parse(line)` 成功 push 到 messages，失败 `skipped++`。
     - return `{ messages, skipped }`。
     - 整体 try/catch：读文件本身失败（如权限）也 return `{ messages: [], skipped: 0 }`。
  9. 实现 `readMeta(workDir, sessionId): SessionMeta | null`：
     - `existsSync(metaPath)` false → null。
     - `try { return JSON.parse(readFileSync(metaPath, 'utf-8')) as SessionMeta } catch { return null }`。
  10. 实现 `updateMeta(workDir, sessionId, meta): void`：
      - `mkdirSync(dir, { recursive: true })`。
      - `writeFileSync(getMetaFilePath(workDir, sessionId), JSON.stringify(meta, null, 2), 'utf-8')`。
      - try/catch 静默。
  11. 实现 `listSessions(workDir): SessionSummary[]`：
      - `const dir = join(workDir, SESSIONS_DIRNAME, SESSIONS_SUBDIR)`。
      - `existsSync(dir)` false → return `[]`。
      - `const files = readdirSync(dir).filter(f => f.endsWith('.jsonl'))`。
      - 对每个文件：去 `.jsonl` 后缀得 sessionId；`statSync(jsonlPath).mtimeMs`；`readMeta` 取 meta（null 时 provider/model 填 `'unknown'`，startedAt 填 `new Date(mtimeMs).toISOString()`）；`readSession` 取 `messages.length` 作 messageCount。
      - 按 mtimeMs 倒序排序返回。
      - 整体 try/catch：readdir 失败 return `[]`。
  12. 实现 `resolveSessionId(workDir, input): string | null`：
      - 先 `existsSync(getSessionFilePath(workDir, input))` → true 则 return input（完整 id 直命中）。
      - 否则 `listSessions` 过滤 `s.sessionId.startsWith(input)`。
      - 唯一匹配 return 该 sessionId；零或多匹配 return null。
- **验证**：`tsc --noEmit` 通过。

## T3 - session/serialize.ts 双向转换

- **文件**：`src/session/serialize.ts`
- **依赖**：T1
- **步骤**：
  1. 新建文件，写标准文件头注释块。
  2. import type：`ConversationMessage` from `../conversation/types.js`；`SessionMessage` from `./types.js`。
  3. 定义辅助常量：`const SYSTEM_REMINDER_OPEN = '<system-reminder>'`。
  4. 实现 `toSessionMessage(msg: ConversationMessage): SessionMessage | null`：
     - `msg.role === 'system'` → return **null**（system prompt 不落盘，F13）。
     - `msg.role === 'user'`：
       - 若 `msg.content.startsWith('<system-reminder>')` → return `{ kind: 'system-reminder', content: msg.content, ts: new Date().toISOString() }`。
       - 否则 return `{ kind: 'user', content: msg.content, ts: new Date().toISOString() }`。
     - `msg.role === 'assistant'`：构造 `{ kind: 'assistant', content: msg.content, ts: ... }`；`thinking` 非空则加 `thinking` 字段；`toolCalls` 非空数组则加 `toolCalls`（直接引用，结构相同）。
     - `msg.role === 'tool'`：return `{ kind: 'tool', content: '', toolResults: msg.toolResults ?? [], ts: ... }`。
  5. 实现 `fromSessionMessage(msg: SessionMessage): ConversationMessage`：
     - `kind === 'user'` → `{ role: 'user', content: msg.content }`。
     - `kind === 'system-reminder'` → `{ role: 'user', content: msg.content }`（恢复为 user 角色，content 含标签）。
     - `kind === 'assistant'` → `{ role: 'assistant', content: msg.content }`，加可选 `thinking`、`toolCalls`（非空时）。
     - `kind === 'tool'` → `{ role: 'tool', content: '', toolResults: msg.toolResults ?? [] }`。
- **验证**：`tsc --noEmit` 通过。

## T4 - ConversationSession.importMessages

- **文件**：`src/conversation/session.ts`
- **依赖**：无
- **步骤**：
  1. 在 ConversationSession 类内（`getMessages` 方法之后）新增 `importMessages` 方法。
  2. JSDoc 注明：「批量导入消息（恢复时用）。直接扩展内部 _messages 数组。跳过 system 角色——system 由构造器注入。」
  3. 实现：
     ```typescript
     public importMessages(messages: ConversationMessage[]): void {
       const filtered = messages.filter((m) => m.role !== 'system');
       this._messages = [...this._messages, ...filtered];
     }
     ```
  4. 不触发权限模式、planSlug 变化（那些是会话级配置，不属于消息历史）。
- **验证**：`tsc --noEmit` 通过。

## T5 - session/restore.ts 恢复重建

- **文件**：`src/session/restore.ts`
- **依赖**：T3、T4
- **步骤**：
  1. 新建文件，写标准文件头注释块。
  2. import：`ConversationSession` from `../conversation/session.js`；`SessionMessage, RestoreResult` type from `./types.js`；`fromSessionMessage` from `./serialize.js`。
  3. 实现 `restoreFromMessages(messages: SessionMessage[], systemPrompt: string): RestoreResult`：
     - `const session = new ConversationSession(systemPrompt)`（systemPrompt 由调用方现算传入）。
     - `const convMessages = messages.map(fromSessionMessage)`。
     - `session.importMessages(convMessages)`（importMessages 内部 filter 掉 system，但 SessionMessage 里本来就没有 system kind，所以全量导入）。
     - 注意：skipped 值不在此函数内计算（由 readSession 产生），此函数不接收 skipped 参数。返回的 `RestoreResult.skipped` 填 0——调用方用 readSession 的 skipped 覆盖展示。
     - **修正**：为让 skipped 正确传递，改为 `restoreFromMessages(messages, systemPrompt, skipped = 0)`，返回 `{ session, skipped }`。
- **验证**：`tsc --noEmit` 通过。

## T6 - session/manager.ts 会话管理器

- **文件**：`src/session/manager.ts`
- **依赖**：T2、T3
- **步骤**：
  1. 新建文件，写标准文件头注释块。
  2. import：`appendMessage, updateMeta as storeUpdateMeta, newSessionId` from `./store.js`；`toSessionMessage` from `./serialize.js`；`ToolCall` type from `../provider/types.js`；`ToolResultBlock` type from `../conversation/types.js`。
  3. 实现 `SessionManager` 类：
     - 私有字段：`private readonly _workDir: string`、`private _sessionId: string`、`private _provider: string`、`private _model: string`。
     - 构造器 `constructor(workDir: string, meta: { provider: string; model: string })`：
       - `this._workDir = workDir`。
       - `this._sessionId = newSessionId()`。
       - `this._provider = meta.provider`；`this._model = meta.model`。
       - 调 `storeUpdateMeta(workDir, this._sessionId, { sessionId: this._sessionId, startedAt: new Date().toISOString(), provider, model })`。
     - getter `get sessionId(): string { return this._sessionId }`。
     - `appendUserMessage(content: string): void`：`this._append({ kind: 'user', content })`。
     - `appendAssistantFull(text: string, thinking: string, toolCalls: ToolCall[]): void`：
       - 构造 SessionMessage `{ kind: 'assistant', content: text }`；thinking 非空加 `thinking`；toolCalls 非空数组加 `toolCalls`（结构相同直接赋值）。
       - `this._append(msg)`。
     - `appendToolResults(results: ToolResultBlock[]): void`：
       - `this._append({ kind: 'tool', content: '', toolResults: results })`。
     - `switchTo(sessionId: string, meta: { provider: string; model: string }): void`：
       - `this._sessionId = sessionId`；`this._provider = meta.provider`；`this._model = meta.model`。
       - `storeUpdateMeta(this._workDir, sessionId, { sessionId, startedAt: new Date().toISOString(), provider: meta.provider, model: meta.model })`。
     - `updateMeta(meta: { provider: string; model: string }): void`：
       - `this._provider = meta.provider`；`this._model = meta.model`。
       - `storeUpdateMeta(this._workDir, this._sessionId, { sessionId: this._sessionId, startedAt: ..., provider, model })`。
       - **注意**：startedAt 应保留原值。改为：`updateMeta` 只改 provider/model，保留既有 startedAt。实现上先 `readMeta` 取原 startedAt，再 `storeUpdateMeta`。
     - 私有 `_append(msg: SessionMessage): void`：`appendMessage(this._workDir, this._sessionId, { ...msg, ts: new Date().toISOString() })`。
- **验证**：`tsc --noEmit` 通过。

## T7 - useChatMessages.replaceSessionAndRebuild

- **文件**：`src/tui/app-hooks/useChatMessages.ts`
- **依赖**：T4
- **步骤**：
  1. import：`ConversationMessage` type（若未导入则 from `../../conversation/types.js`）；`DisplayMessage` 相关类型（已在文件内）。
  2. 在 `ChatMessagesApi` 接口新增方法签名：`replaceSessionAndRebuild(session: ConversationSession): void`。
  3. 实现 `replaceSessionAndRebuild`（useCallback）：
     - `sessionRef.current = session`。
     - 从 `session.getMessages()` 重建 `messagesRef.current`（DisplayMessage[]）：
       - 遍历 ConversationMessage[]：
         - `role === 'system'` → 跳过。
         - `role === 'user'` → push `{ kind: 'user', content: msg.content }`。
         - `role === 'assistant'` → push `{ kind: 'assistant', content: msg.content, thinking: msg.thinking ?? '', streaming: false }`。
         - `role === 'tool'` → 对每个 `msg.toolResults[i]` push `{ kind: 'tool', toolCallId: tr.toolCallId, toolName: '', argsSummary: '', output: tr.content, isError: tr.isError, elapsed: 0, loading: false }`。
     - 重置 `currentAssistantIndexRef.current = -1`。
     - 重建 `toolIndexRef.current`（遍历新 messages，tool 类记录 toolCallId → index）。
     - `commit()`。
  4. 在 api 对象的 return 里加入 `replaceSessionAndRebuild`。
- **验证**：`tsc --noEmit` 通过。

## T8 - useAgentRunner 落盘触发

- **文件**：`src/tui/app-hooks/useAgentRunner.ts`
- **依赖**：T6
- **步骤**：
  1. import `SessionManager` type from `../../session/manager.js`。
  2. `UseAgentRunnerParams` 新增可选字段 `sessionManager?: SessionManager | null`。
  3. 在 `sendMessage` 函数体内：
     - **落盘点 1（用户消息）**：`chat.addUserMessage(trimmed)` 之后，加 `sessionManager?.appendUserMessage(trimmed)`。
     - **落盘点 3（工具结果）**：在 `case 'tool_result':` 分支的 `chat.updateToolResult(...)` 之后，收集 `pendingToolResults.push({ toolCallId: ev.toolCallId, content: ev.result.output, isError: ev.result.isError })`。
     - **落盘点 2a（turn_complete）**：在 `case 'turn_complete':` 分支，从 `chat.session.getMessages()` 取尾条 assistant 消息（若有 toolCalls 说明这轮有工具调用），调 `sessionManager?.appendAssistantFull(...)` + flush pendingToolResults（`sessionManager?.appendToolResults(pendingToolResults); pendingToolResults = []`）。注意要判断尾条是否是 assistant 且尚未落盘（用一个 `lastAppendedAssistantContent` 变量去重，避免同一 assistant 消息重复落盘）。
     - **落盘点 2b（loop_complete / finally）**：在 finally 块，从 `chat.session.getMessages()` 取最后一条 `role === 'assistant'` 的消息，若其 content/thinking/toolCalls 与上次 append 的不同（用 `lastAppendedKey` 字符串比对），则 append。
  4. **简化实现**（推荐用增量 diff 方案替代逐事件状态追踪）：
     - 在 `useAgentRunner` 内维护 `lastPersistedCount` ref（已落盘的 session 消息条数），初始为 `chat.session.getMessages().length`（恢复后从已有条数起算）。
     - 新增私有 `flushPersist()` 函数：`const msgs = chat.session.getMessages(); for (let i = lastPersistedCount; i < msgs.length; i++) { const sm = toSessionMessage(msgs[i]); if (sm) sessionManager?.appendXxxBasedOnKind(sm) }`。但 SessionManager 的 append 方法接收的是业务参数而非 SessionMessage。**最终方案**：给 SessionManager 加一个 `appendConversationMessage(msg: ConversationMessage): void` 方法，内部调 `toSessionMessage` + `appendMessage`。`flushPersist` 遍历增量调它。
     - 在 `case 'turn_complete'` 和 finally 块各调一次 `flushPersist()`。
     - 落盘点 1（用户消息）也可统一走 flushPersist：在 `chat.addUserMessage` 后立即 `flushPersist()`。
- **验证**：`tsc --noEmit` 通过。

## T9 - CommandContext 扩展

- **文件**：`src/commands/types.ts`
- **依赖**：T6
- **步骤**：
  1. import type `SessionManager` from `../session/manager.js`。
  2. 在 `CommandContext` 接口末尾新增三个字段：
     - `sessionManager: SessionManager`（JSDoc：「ch18：会话管理器（/sessions、/resume、/new 用）」）。
     - `resumeSession: (sessionId: string) => string`（JSDoc：「ch18：恢复指定会话，返回提示文本」）。
     - `newSession: () => string`（JSDoc：「ch18：新建空白会话，返回提示文本」）。
- **验证**：`tsc --noEmit` 通过。

## T10 - /sessions 命令

- **文件**：`src/commands/sessions/index.ts` + `src/commands/sessions/sessions.ts`
- **依赖**：T2、T9
- **步骤**：
  1. 新建 `src/commands/sessions/index.ts`，写标准文件头注释块。
  2. 定义命令元数据：
     ```typescript
     import type { SlashCommand } from '../types.js';
     const sessions: SlashCommand = {
       type: 'local',
       name: 'sessions',
       aliases: ['history'],
       description: '列出历史会话',
       load: () => import('./sessions.js').then((m) => ({ handler: m.handler })),
     };
     export default sessions;
     ```
  3. 新建 `src/commands/sessions/sessions.ts`，写标准文件头注释块。
  4. import `listSessions` from `../../session/store.js`；`LocalCommandHandler` type from `../types.js`。
  5. 实现 handler：
     ```typescript
     export const handler: LocalCommandHandler = (ctx) => {
       const sessions = listSessions(ctx.workDir);
       if (sessions.length === 0) {
         return '暂无历史会话';
       }
       const lines = sessions.map((s, i) => {
         const shortId = s.sessionId.length > 12 ? s.sessionId.slice(0, 12) + '…' : s.sessionId;
         const time = s.startedAt.replace('T', ' ').slice(0, 19);
         return `${i + 1}. ${shortId}  ${time}  ${s.provider}/${s.model}  (${s.messageCount} 条)`;
       });
       return '历史会话（按最近排序）：\n' + lines.join('\n');
     };
     ```
- **验证**：`tsc --noEmit` 通过。

## T11 - /resume 命令

- **文件**：`src/commands/resume/index.ts` + `src/commands/resume/resume.ts`
- **依赖**：T9
- **步骤**：
  1. 新建 `src/commands/resume/index.ts`，写标准文件头注释块。
  2. 定义命令元数据：
     ```typescript
     const resume: SlashCommand = {
       type: 'local',
       name: 'resume',
       description: '恢复指定会话（/resume <id>）',
       load: () => import('./resume.js').then((m) => ({ handler: m.handler })),
     };
     export default resume;
     ```
  3. 新建 `src/commands/resume/resume.ts`，写标准文件头注释块。
  4. import `LocalCommandHandler` type。
  5. 实现 handler：
     ```typescript
     export const handler: LocalCommandHandler = (ctx, args) => {
       const id = (args ?? '').trim();
       if (!id) {
         return '用法: /resume <id>\n用 /sessions 查看历史会话列表';
       }
       return ctx.resumeSession(id);
     };
     ```
- **验证**：`tsc --noEmit` 通过。

## T12 - /new 命令

- **文件**：`src/commands/new/index.ts` + `src/commands/new/new.ts`
- **依赖**：T9
- **步骤**：
  1. 新建 `src/commands/new/index.ts`，写标准文件头注释块。
  2. 定义命令元数据：
     ```typescript
     const newCmd: SlashCommand = {
       type: 'local',
       name: 'new',
       description: '开始新会话',
       load: () => import('./new.js').then((m) => ({ handler: m.handler })),
     };
     export default newCmd;
     ```
     注意：变量名不能用 `new`（保留字），用 `newCmd`。
  3. 新建 `src/commands/new/new.ts`，写标准文件头注释块。
  4. import `LocalCommandHandler` type。
  5. 实现 handler：
     ```typescript
     export const handler: LocalCommandHandler = (ctx) => {
       return ctx.newSession();
     };
     ```
- **验证**：`tsc --noEmit` 通过。

## T13 - commands/index.ts 注册新命令

- **文件**：`src/commands/index.ts`
- **依赖**：T10、T11、T12
- **步骤**：
  1. 顶部新增三个 import：`import sessions from './sessions/index.js'`、`import resume from './resume/index.js'`、`import newCmd from './new/index.js'`。
  2. 在 `BUILTIN_COMMANDS` 数组末尾追加 `sessions, resume, newCmd`。
  3. 不破坏既有命令顺序。
- **验证**：`tsc --noEmit` 通过；`registry.find('sessions')?.name === 'sessions'`、`registry.find('resume')?.name === 'resume'`、`registry.find('new')?.name === 'new'`。

## T14 - index.tsx parseArgs 扩展

- **文件**：`src/index.tsx`
- **依赖**：无
- **步骤**：
  1. 新增接口 `interface SmcodeCliArgs { configPath: string; resume?: string }`（或内联）。
  2. 重写 `parseConfigPath` 为 `parseArgs`（兼容裸位置参数，绕过 npm v7+ 剥离 `--resume` 的问题）：
     ```typescript
     function parseArgs(args: readonly string[]): SmcodeCliArgs {
       let configPath = DEFAULT_CONFIG_PATH;
       let resume: string | undefined;
       for (let i = 0; i < args.length; i++) {
         const arg = args[i] ?? '';
         if (arg === '--config' && args[i + 1]) {
           configPath = args[i + 1]; i++;
         } else if (arg === '--resume' && args[i + 1]) {
           resume = args[i + 1]; i++;
         } else if (!arg.startsWith('--') && arg.length > 0) {
           // 裸位置参数：视为 resume 目标（npm start -- <id> 兼容路径）
           resume = arg;
         }
       }
       return { configPath, resume };
     }
     ```
  3. `main()` 内：`const { configPath, resume } = parseArgs(args)`。
  4. `<App>` 新增 `resumeSessionId={resume}` prop。
  5. 保留既有 `configPath !== DEFAULT_CONFIG_PATH` 的 MCP 逻辑不变。
- **验证**：`tsc --noEmit` 通过。

## T15 - app.tsx SessionManager 集成

- **文件**：`src/tui/app.tsx`
- **依赖**：T6、T7、T8、T9、T14
- **步骤**：
  1. import：`SessionManager` from `../session/manager.js`；`resolveSessionId, readSession` from `../session/store.js`；`restoreFromMessages` from `../session/restore.js`；`ConversationSession`（若未导入）。
  2. `AppProps` 新增 `resumeSessionId?: string`。
  3. 组件内新增 ref：`const sessionManagerRef = useRef<SessionManager | null>(null)`。
  4. 在 `session = useMemo(...)` 附近，改为根据 `resumeSessionId` 决定初始化方式：
     - 若 `resumeSessionId` 存在：
       - `const resolved = resolveSessionId(workDir, resumeSessionId)`。
       - `resolved === null` → 抛 `Error('未找到会话 ' + resumeSessionId + '，用 /sessions 查看列表')`（让 main catch 报错退出）。
       - `const { messages, skipped } = readSession(workDir, resolved)`。
       - 用恢复的 messages 构造初始 session（通过 `restoreFromMessages`）。
     - 若不存在：正常 `new ConversationSession(buildSystemPrompt(env))`。
     - **注意**：`useMemo` 不能直接做异步/抛错恢复。改用「初始化函数 + useRef」模式：`const initRef = useRef<{ session: ConversationSession; sessionId: string | null; skipped: number } | null>(null); if (initRef.current === null) { initRef.current = initializeSession(...) }`。initializeSession 是普通函数（同步，因为 store 都是同步 I/O），返回 session 和（若恢复）sessionId。
  5. 初始化后：
     - `sessionManagerRef.current = new SessionManager(workDir, { provider: providerModel.providerName, model: providerModel.modelName })`。
     - 若 `initRef.current.sessionId` 非 null（恢复场景）：`sessionManagerRef.current.switchTo(initRef.current.sessionId, { provider, model })`。
  6. `commandContext` useMemo 新增字段：
     - `sessionManager: sessionManagerRef.current`。
     - `resumeSession: (id: string) => { ... }` 闭包（见 plan 模块交互）：
       - `const resolved = resolveSessionId(workDir, id)`；null → return 提示。
       - `const { messages, skipped } = readSession(workDir, resolved)`。
       - `const { session } = restoreFromMessages(messages, buildSystemPrompt(env), skipped)`。
       - `chat.replaceSessionAndRebuild(session)`。
       - `sessionManagerRef.current?.switchTo(resolved, { provider: providerModel.providerName, model: providerModel.modelName })`。
       - return 提示文本。
     - `newSession: () => { ... }` 闭包：
       - `chat.clearMessages()`。
       - `const fresh = new ConversationSession(buildSystemPrompt(env))`。
       - `chat.replaceSessionAndRebuild(fresh)`。
       - `sessionManagerRef.current = new SessionManager(workDir, { provider: providerModel.providerName, model: providerModel.modelName })`。
       - return '已开始新会话'。
  7. provider/model 切换回调：在 `useProviderModel` 的切换成功后的回调里，加 `sessionManagerRef.current?.updateMeta({ provider, model })`。
  8. 把 `sessionManagerRef.current` 传给 `useAgentRunner({ ..., sessionManager: sessionManagerRef.current })`。
- **验证**：`tsc --noEmit` 通过。

## T16 - store 测试

- **文件**：`tests/session/store.test.ts`
- **依赖**：T2
- **步骤**：
  1. `import { describe, it, expect, beforeEach, afterEach } from 'bun:test'`。
  2. `import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'`；`import { tmpdir } from 'node:os'`；`import { join } from 'node:path'`。
  3. import 测试目标：`appendMessage, readSession, readMeta, updateMeta, listSessions, resolveSessionId, newSessionId, getSessionFilePath` from `../../src/session/store.js`。
  4. beforeEach 创建临时目录，afterEach 清理。
  5. 测试用例：
     - `appendMessage + readSession round-trip`：append 三条不同 kind 的 SessionMessage → readSession 返回 3 条，kind/content 逐项相等。
     - `损坏行跳过`：手动往 jsonl 文件写两行合法 JSON + 一行 `{broken` → readSession 返回 2 条 messages，skipped === 1。
     - `readSession 文件不存在`：返回 `{ messages: [], skipped: 0 }`。
     - `updateMeta + readMeta round-trip`：写 meta → 读回字段相等。
     - `readMeta 文件不存在`：返回 null。
     - `listSessions 排序`：创建 3 个会话文件，手动 touch 不同 mtime（用 `utimesSync`）→ listSessions 按 mtime 倒序。
     - `listSessions 空目录`：返回 `[]`。
     - `resolveSessionId 完整匹配`：创建会话 id `abc123def` → resolve(`abc123def`) 返回 `abc123def`。
     - `resolveSessionId 前缀唯一匹配`：只有 `abc123def` → resolve(`abc`) 返回 `abc123def`。
     - `resolveSessionId 前缀多匹配`：有 `abc123` 和 `abc456` → resolve(`abc`) 返回 null。
     - `resolveSessionId 无匹配`：resolve(`xyz`) 返回 null。
     - `newSessionId 格式`：匹配正则 `/^[0-9a-z]+-[0-9a-f]{6}$/`；两次调用不等。
- **验证**：`bun test tests/session/store.test.ts` 通过。

## T17 - serialize 测试

- **文件**：`tests/session/serialize.test.ts`
- **依赖**：T3
- **步骤**：
  1. import `toSessionMessage, fromSessionMessage` from `../../src/session/serialize.js`。
  2. import `ConversationMessage` type。
  3. 测试用例：
     - `system 角色 → null`：`toSessionMessage({ role: 'system', content: 'sys' })` === null。
     - `user → kind: 'user'`：转换后 kind/content 正确。
     - `user with system-reminder → kind: 'system-reminder'`：content 以 `<system-reminder>` 开头 → kind 为 `'system-reminder'`。
     - `assistant with thinking + toolCalls`：转换后 thinking/toolCalls 保留，结构相等。
     - `assistant 无 thinking/toolCalls`：可选字段省略（undefined）。
     - `tool → kind: 'tool'`：toolResults 保留。
     - `fromSessionMessage 双向还原`：对每种 kind，`fromSessionMessage(toSessionMessage(msg))` 与原 msg 的 role/content/thinking/toolCalls/toolResults 相等（注意 system 不测双向，因 toSessionMessage 返回 null）。
- **验证**：`bun test tests/session/serialize.test.ts` 通过。

## T18 - restore 测试

- **文件**：`tests/session/restore.test.ts`
- **依赖**：T5
- **步骤**：
  1. import `restoreFromMessages` from `../../src/session/restore.js`；`SessionMessage` type。
  2. 测试用例：
     - `恢复后 getMessagesForModel 配对完整`：构造 SessionMessage[] 含 assistant(带 toolCalls=[{id:'t1',...}]) + tool(toolResults=[{toolCallId:'t1',...}]) → restoreFromMessages → session.getMessagesForModel() 产出的序列中 assistant.tool_calls[0].id === 't1' 且后续 tool 消息 tool_call_id === 't1'。
     - `恢复后 system prompt 在首条`：restoreFromMessages([], 'SYS') → getMessages()[0].role === 'system' && content === 'SYS'。
     - `恢复多条混合消息`：user + assistant + tool + user → getMessages() 长度 = 1(system) + 4。
     - `skipped 透传`：restoreFromMessages([], 'SYS', 3).skipped === 3。
- **验证**：`bun test tests/session/restore.test.ts` 通过。

## T19 - manager 测试

- **文件**：`tests/session/manager.test.ts`
- **依赖**：T6
- **步骤**：
  1. import `SessionManager` from `../../src/session/manager.js`；`readSession, readMeta` from `../../src/session/store.js`。
  2. 测试用例：
     - `appendUserMessage 落盘`：new SessionManager(tmpdir, {provider:'p', model:'m'}) → appendUserMessage('hello') → readSession 文件含一条 kind:'user' content:'hello'。
     - `appendAssistantFull 落盘`：appendAssistantFull('text', 'think', [{id,name,arguments}]) → readSession 含 kind:'assistant' 且 thinking/toolCalls 保留。
     - `appendToolResults 落盘`：appendToolResults([{toolCallId:'t1',content:'out',isError:false}]) → readSession 含 kind:'tool' toolResults。
     - `switchTo 切文件`：manager 初始 id A → switchTo('B', {provider,model}) → sessionId === 'B' → appendUserMessage 后 readSession(workDir,'B') 有消息，readSession(workDir,A) 无新消息。
     - `updateMeta 更新 provider/model`：manager.updateMeta({provider:'newP', model:'newM'}) → readMeta(workDir, sessionId).provider === 'newP'。
     - `newSessionId 唯一`：两个 SessionManager 实例的 sessionId 不等。
- **验证**：`bun test tests/session/manager.test.ts` 通过。

## T20 - importMessages 测试

- **文件**：`tests/conversation/import-messages.test.ts`
- **依赖**：T4
- **步骤**：
  1. import `ConversationSession` from `../../src/conversation/session.js`；`ConversationMessage` type。
  2. 测试用例：
     - `importMessages 追加到 system 后`：new ConversationSession('SYS') → importMessages([{role:'user',content:'hi'}]) → getMessages() 长度 2，首条 system，次条 user。
     - `importMessages 跳过 system 角色`：importMessages([{role:'system',content:'X'},{role:'user',content:'Y'}]) → getMessages() 不含 content:'X' 的 system（只有构造器的 'SYS'）。
     - `importMessages 保留 toolCalls/toolResults`：import assistant 带 toolCalls + tool 带 toolResults → getMessagesForModel() 配对完整。
- **验证**：`bun test tests/conversation/import-messages.test.ts` 通过。

## T21 - 端到端冒烟（手测）

- **文件**：无（手测）
- **依赖**：T15、T14
- **步骤**：
  1. `npm run build && npm start`。
  2. 正常对话几轮（含一次工具调用，如读取文件）→ 观察 `.smcode/sessions/<id>.jsonl` 文件出现，每条消息一行 JSON。
  3. 退出进程，`npm start -- <id>` 重启 → 看到之前的对话历史恢复（TUI 显示历史问答），继续对话追加到同一文件。
  4. 输入 `/sessions` → 看到历史会话列表，含 id/时间/provider/model/消息数。
  5. 输入 `/resume <其他id>` → 切换到该会话。
  6. 输入 `/new` → 进入空白新会话。
  7. 输入 `/clear` → 行为不变（只清展示，不新建会话文件）。
  8. 构造一个损坏的 jsonl 行 → `/resume` 该会话 → 跳过损坏行，其余恢复，提示跳过条数。
- **验证**：以上 8 步全部观察到预期行为，无未捕获异常。

---

## 执行顺序

```text
T1 types.ts
  └─ T2 store.ts
      ├─ T3 serialize.ts
      │   └─ T5 restore.ts ← T4
      │       └─ T6 manager.ts ← T2,T3
      │           ├─ T8 useAgentRunner 落盘
      │           └─ T15 app.tsx 集成 ← T6,T7,T9,T14
      └─ T16 store 测试

T4 session.importMessages（独立）
  └─ T5 restore.ts
  └─ T20 importMessages 测试

T7 useChatMessages.replaceSessionAndRebuild（依赖 T4 类型）
  └─ T15 app.tsx

T9 CommandContext 扩展（依赖 T6 类型）
  ├─ T10 /sessions ← T2,T9
  ├─ T11 /resume ← T9
  └─ T12 /new ← T9
      └─ T13 commands/index.ts 注册 ← T10,T11,T12

T14 index.tsx parseArgs（独立）
  └─ T15 app.tsx

T17 serialize 测试 ← T3
T18 restore 测试 ← T5
T19 manager 测试 ← T6

T21 端到端冒烟 ← T15,T14
```

并行机会：
- T4（importMessages）独立，可与 T1~T3 并行。
- T14（parseArgs）独立。
- T9（CommandContext）只需 T6 的类型，可早做。
- T10/T11/T12 三个命令互不依赖，可并行（各依赖 T9）。
- T16~T20 五份测试可在对应实现完成后分别并行写。

关键路径：T1 → T2 → T3 → T5 → T6 → T15 → T21。
