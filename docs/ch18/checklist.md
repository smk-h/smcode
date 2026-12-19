# 会话持久化 Checklist

> 每一项通过运行 bun 测试、类型检查或手测真实运行来验证，聚焦系统行为而非实现细节。

## 实现完整性

### 包与目录结构

- [ ] **C1**：`src/session/` 目录存在，文件齐全。
  - 验证：`ls src/session/` 列出 `types.ts` / `store.ts` / `serialize.ts` / `restore.ts` / `manager.ts`。
  - 验证：`npx tsc -p tsconfig.json --noEmit` 退出码 0，无未解析符号。

- [ ] **C2**：三个新命令目录存在，各含 index.ts + 实现文件。
  - 验证：`ls src/commands/sessions/` 列出 `index.ts` / `sessions.ts`；`resume/` 与 `new/` 同理。

### 类型定义

- [ ] **C3**：`SessionMessage` 接口含 kind/content/thinking?/toolCalls?/toolResults?/ts? 字段，kind 为判别联合 `'user' | 'assistant' | 'system-reminder' | 'tool'`。
  - 验证：`grep -n "kind" src/session/types.ts` 命中类型定义。

- [ ] **C4**：`SessionMeta` 含 sessionId/startedAt/provider/model；`SessionSummary` 在此基础上加 messageCount/mtimeMs。
  - 验证：`grep -n "SessionMeta\|SessionSummary" src/session/types.ts` 命中。

### 会话标识与文件布局

- [ ] **C5**：`newSessionId()` 格式为 `<base36 时间戳>-<6 位 hex 随机>`；两次调用返回不同值。
  - 验证：单测 `expect(newSessionId()).toMatch(/^[0-9a-z]+-[0-9a-f]{6}$/)`；`expect(newSessionId()).not.toBe(newSessionId())`。

- [ ] **C6**：会话文件存于 `.smcode/sessions/<sessionId>.jsonl`；元信息存于 `.smcode/sessions/<sessionId>.meta.json`。
  - 验证：单测 append 一条消息后 `existsSync(getSessionFilePath(workDir, id))` 为 true；updateMeta 后 `existsSync(getMetaFilePath(workDir, id))` 为 true。

- [ ] **C7**：目录不存在时自动创建，不报错。
  - 验证：单测用空临时目录，appendMessage 后 `.smcode/sessions/` 自动出现。

### 消息序列化

- [ ] **C8**：`toSessionMessage` 对 system 角色返回 null（不落盘）。
  - 验证：单测 `expect(toSessionMessage({ role: 'system', content: 'SYS' })).toBeNull()`。

- [ ] **C9**：`toSessionMessage` 对含 `<system-reminder>` 的 user 消息标记 kind 为 `'system-reminder'`。
  - 验证：单测转换后 `result.kind === 'system-reminder'`。

- [ ] **C10**：`toSessionMessage` 完整保留 assistant 的 thinking 与 toolCalls。
  - 验证：单测构造 assistant 带 thinking='T' 与 toolCalls=[{id,name,args}]，转换后字段逐项相等。

- [ ] **C11**：`fromSessionMessage` 对每种 kind 正确还原 role 与字段；双向转换后与原消息（除 system）字段一致。
  - 验证：单测对 user/assistant/tool 三种构造 round-trip `fromSessionMessage(toSessionMessage(msg))` 与原 msg 相等。

### 消息落盘

- [ ] **C12**：`appendMessage` 是 append-only——连续两次 append 在文件末尾产生两行 JSON，不改写已有行。
  - 验证：单测 append 两条 → readFileSync 按 `\n` split 后有 2 个非空行。

- [ ] **C13**：`appendMessage` 落盘失败不抛异常（静默吞掉）。
  - 验证：单测构造只读目录（`chmodSync(dir, 0o444)` on non-win32）→ appendMessage 不 throw；平台相关时按 win32 跳过。

- [ ] **C14**：`readSession` 跳过损坏行（无法 JSON.parse 的行），返回的 skipped 计数正确。
  - 验证：单测手写 jsonl 含 2 合法行 + 1 损坏行 → `readSession().messages.length === 2 && readSession().skipped === 1`。

- [ ] **C15**：`readSession` 文件不存在时返回 `{ messages: [], skipped: 0 }`，不抛错。
  - 验证：单测对不存在的 id 调 readSession 不 throw。

### 元信息

- [ ] **C16**：`updateMeta` 整体覆盖写（非 append）；`readMeta` 读回字段相等。
  - 验证：单测 updateMeta → readMeta → 各字段相等。

- [ ] **C17**：`readMeta` 文件不存在时返回 null。
  - 验证：单测无 meta 文件 → `readMeta(...) === null`。

- [ ] **C18**：`listSessions` 按 mtime 倒序返回；空目录返回 `[]`。
  - 验证：单测创建 3 个会话文件用 `utimesSync` 设不同 mtime → listSessions[0].mtimeMs > listSessions[1].mtimeMs > listSessions[2].mtimeMs。

- [ ] **C19**：`resolveSessionId` 完整 id 直命中；前缀唯一匹配返回 id；前缀多匹配或无匹配返回 null。
  - 验证：单测 4 个子用例（完整/前缀唯一/前缀多/无匹配）。

### 会话管理器

- [ ] **C20**：`SessionManager` 构造时生成新 sessionId 并写 meta。
  - 验证：单测 `new SessionManager(tmpdir, {...})` 后 `readMeta(workDir, manager.sessionId)` 非 null。

- [ ] **C21**：`appendUserMessage` / `appendAssistantFull` / `appendToolResults` 各自正确落盘对应 kind。
  - 验证：单测三个方法分别调 → readSession 含对应 kind 的消息，字段正确。

- [ ] **C22**：`switchTo` 切换 sessionId 后，后续 append 写入新文件而非旧文件。
  - 验证：单测 switchTo('B') 后 appendUserMessage → readSession(workDir, 'B') 有消息、readSession(workDir, 原 id) 无新消息。

- [ ] **C23**：`updateMeta` 更新 provider/model 后 readMeta 反映新值。
  - 验证：单测 updateMeta({provider:'newP',model:'newM'}) → readMeta.provider === 'newP'。

### ConversationSession 扩展

- [ ] **C24**：`importMessages` 追加到现有 _messages 之后（含构造器注入的 system 首条）。
  - 验证：单测 new ConversationSession('SYS') → importMessages([{role:'user',content:'hi'}]) → getMessages() 长度 2，首条 system。

- [ ] **C25**：`importMessages` 跳过导入消息中的 system 角色。
  - 验证：单测 importMessages([{role:'system',content:'X'},{role:'user',content:'Y'}]) → getMessages() 不含 content:'X'。

- [ ] **C26**：`importMessages` 保留 toolCalls/toolResults 结构，恢复后 getMessagesForModel() 配对完整。
  - 验证：单测 import assistant(toolCalls=[{id:'t1'}]) + tool(toolResults=[{toolCallId:'t1'}]) → getMessagesForModel() 序列中 tool_calls.id === 't1' 与 tool_call_id === 't1' 配对。

### 恢复重建

- [ ] **C27**：`restoreFromMessages` 恢复后 system prompt 在首条。
  - 验证：单测 restoreFromMessages([], 'SYS').session.getMessages()[0].role === 'system'。

- [ ] **C28**：`restoreFromMessages` 恢复混合消息后 getMessages() 长度 = 1(system) + 导入消息数（非 system）。
  - 验证：单测构造 [user, assistant, tool, user] → restoreFromMessages → getMessages() 长度 5。

- [ ] **C29**：`restoreFromMessages` 恢复后工具调用与结果配对完整。
  - 验证：单测构造 SessionMessage[] 含 assistant(toolCalls) + tool(toolResults) → 恢复后 getMessagesForModel() 产出配对序列。

---

## 集成

### 命令系统

- [ ] **I1**：`/sessions`、`/resume`、`/new` 三个命令已注册在 BUILTIN_COMMANDS。
  - 验证：`grep -n "sessions\|resume\|newCmd" src/commands/index.ts` 命中三处。
  - 验证：单测 `findCommand('sessions')?.name === 'sessions'`、`findCommand('resume')?.name === 'resume'`、`findCommand('new')?.name === 'new'`。

- [ ] **I2**：`/sessions` 列出历史会话，含 id/时间/provider/model/消息数，按最近排序，不调用 LLM。
  - 验证：`grep -n "type: 'local'" src/commands/sessions/index.ts` 命中（local 类型不走模型）。
  - 验证：手测预先写 2 个会话文件 → 输入 /sessions → 看到两条列表项。

- [ ] **I3**：`/resume <id>` 恢复指定会话；不带 id 给用法提示。
  - 验证：手测 `/resume <已存在id>` → 展示消息重建、显示恢复提示；`/resume` → 看到「用法: /resume <id>」。

- [ ] **I4**：`/new` 新建空白会话。
  - 验证：手测 `/new` → 展示消息清空、后续消息写入新会话文件。

### CommandContext 扩展

- [ ] **I5**：CommandContext 含 sessionManager / resumeSession / newSession 三个新字段。
  - 验证：`grep -n "sessionManager\|resumeSession\|newSession" src/commands/types.ts` 命中三处。

### 落盘触发

- [ ] **I6**：用户消息发出后立即落盘（落盘点 1）。
  - 验证：手测发送一条消息 → `.smcode/sessions/<id>.jsonl` 末行立即出现该消息（无需等 Agent 响应）。

- [ ] **I7**：助手消息流结束后落盘（落盘点 2）。
  - 验证：手测对话一轮 → jsonl 末行追加 assistant 消息，含正文/thinking/toolCalls。

- [ ] **I8**：工具结果执行完成后落盘（落盘点 3）。
  - 验证：手测触发一次工具调用（如读文件）→ jsonl 末行追加 tool 消息，含 toolCallId/content/isError。

- [ ] **I9**：恢复会话后继续追加到同一文件（不新建、不覆盖）。
  - 验证：手测 `--resume <id>` 恢复 → 发新消息 → 新消息追加到同一 `<id>.jsonl` 末尾；已有行不变。

### 展示同步

- [ ] **I10**：`replaceSessionAndRebuild` 恢复后展示消息与历史一致。
  - 验证：手测 `/resume <id>` → 用户看到的展示消息（DisplayMessage）与 session 历史一致，无残留旧消息。

- [ ] **I11**：恢复的消息无流式态（streaming 全为 false）。
  - 验证：代码检查 replaceSessionAndRebuild 构造的 AssistantDisplayMessage 的 `streaming: false`。

### CLI 参数

- [ ] **I12**：`smcode --resume <id>` 启动时恢复指定会话。
  - 验证：`grep -n "resume" src/index.tsx` 命中 parseArgs 与 App props 传递。
  - 验证：手测 `npm start -- --resume <id>` → 恢复历史对话。

- [ ] **I13**：`smcode --resume <无效id>` 报错退出。
  - 验证：手测 → 控制台输出「未找到会话」类错误，进程退出码 1。

- [ ] **I14**：不带 `--resume` 启动时创建新会话。
  - 验证：手测 `npm start` → `.smcode/sessions/` 出现新 id 的文件，不读旧会话。

### provider/model 切换刷新元信息

- [ ] **I15**：用 `/providers` 或 `/models` 切换后，会话元信息更新。
  - 验证：手测切换 model → `readMeta(workDir, sessionId).model` 反映新值 → `/sessions` 列表显示新 model。

### Agent 零改动

- [ ] **I16**：`src/agent/agent.ts` 无任何改动（落盘完全由消费侧驱动）。
  - 验证：`git diff src/agent/agent.ts` 输出为空（或仅 import 行无变化）。

### ConversationSession 非破坏式

- [ ] **I17**：`ConversationSession` 既有方法签名与行为不变，仅新增 `importMessages`。
  - 验证：`grep -n "public " src/conversation/session.ts` 既有方法仍在，新增 `importMessages` 在列。
  - 验证：既有 conversation 测试仍通过。

---

## 编译与测试

- [ ] **B1**：`npx tsc -p tsconfig.json --noEmit` 退出码 0，无类型错误。

- [ ] **B2**：`npm test`（即 `bun test`）全部测试通过。

- [ ] **B3**：`bun test tests/session/store.test.ts` 通过。覆盖：append/read round-trip、损坏行跳过、listSessions 排序、resolveSessionId 四场景。

- [ ] **B4**：`bun test tests/session/serialize.test.ts` 通过。覆盖：system→null、system-reminder 标记、assistant thinking/toolCalls 保留、双向 round-trip。

- [ ] **B5**：`bun test tests/session/restore.test.ts` 通过。覆盖：配对完整、system prompt 首条、混合消息长度、skipped 透传。

- [ ] **B6**：`bun test tests/session/manager.test.ts` 通过。覆盖：三种 append 落盘、switchTo 切文件、updateMeta、sessionId 唯一。

- [ ] **B7**：`bun test tests/conversation/import-messages.test.ts` 通过。覆盖：追加到 system 后、跳过 system 角色、保留 toolCalls/toolResults。

- [ ] **B8**：既有测试不受影响。
  - 验证：`bun test tests/conversation/permission-mode.test.ts` 仍通过；`bun test tests/agent/` 仍通过。

- [ ] **B9**：代码符合 ts-lang-spec 要求。
  - 验证：文件头注释块齐全（每个新文件含 Copyright/File name/Author/Date/Version/Description）；ESM `.js` 导入后缀；`import type` 用于类型；2 空格缩进。

- [ ] **B10**：文件编码未被破坏。
  - 验证：新建文件为 UTF-8 无 BOM + LF；修改的既有文件保持原编码（src/ 文件为 UTF-8 无 BOM + LF）。

---

## 端到端场景

### 场景 E1：正常对话实时落盘

- [ ] **触发**：`npm start` → 发送 "你好" → 助手响应完成 → 触发一次工具调用（如 "读一下 package.json"）→ 工具结果返回。
- [ ] **预期**：`.smcode/sessions/<sessionId>.jsonl` 文件出现，按顺序含：user("你好")、assistant(响应)、assistant(带 toolCalls)、tool(toolResults)、assistant(最终响应) 等行；每行可 JSON.parse。
- [ ] **观察方式**：`cat .smcode/sessions/<sessionId>.jsonl | head` 目测；`wc -l` 数行数与对话轮次匹配。

### 场景 E2：--resume 恢复后继续

- [ ] **触发**：E1 完成后退出进程 → `npm start -- --resume <sessionId>`。
- [ ] **预期**：TUI 恢复之前的全部对话历史（用户消息 + 助手消息 + 工具块）；继续发送 "再读一下 tsconfig" → 新消息追加到同一 jsonl 文件末尾，已有行不变。
- [ ] **观察方式**：目测 TUI 显示历史消息；`wc -l .smcode/sessions/<id>.jsonl` 行数增加。

### 场景 E3：/sessions 列表

- [ ] **触发**：多个会话存在后 → 输入 `/sessions`。
- [ ] **预期**：展示列表，每条含截断 id、时间、provider/model、消息数；按最近排序（最近在最上）；不触发任何 LLM 请求。
- [ ] **观察方式**：目测 TUI 输出。

### 场景 E4：/resume 切换会话

- [ ] **触发**：输入 `/resume <另一个会话的id>`。
- [ ] **预期**：展示消息被替换为目标会话的历史；显示一条系统提示「已恢复会话 <id>，共 N 条消息」；后续消息写入目标会话文件。
- [ ] **观察方式**：目测 TUI；检查 jsonl 文件追加目标。

### 场景 E5：/new 新建会话

- [ ] **触发**：输入 `/new`。
- [ ] **预期**：展示消息清空；生成新会话 id；后续消息写入新文件；`/sessions` 列表新增一条。
- [ ] **观察方式**：目测 TUI；`ls .smcode/sessions/` 多一个新文件。

### 场景 E6：/clear 行为不变

- [ ] **触发**：输入 `/clear`（或别名 `cls`）。
- [ ] **预期**：展示消息清空、session 重建（与本章前行为一致）；**不**新建会话文件（仍写入当前 sessionId 的文件）。
- [ ] **观察方式**：目测 TUI；`ls .smcode/sessions/` 文件数不增加。

### 场景 E7：损坏行跳过恢复

- [ ] **触发**：手动在一个 jsonl 文件中间插入一行 `{broken json` → `/resume <该id>`。
- [ ] **预期**：损坏行被跳过，其余行正常恢复；显示提示「跳过 N 行损坏」；不崩溃。
- [ ] **观察方式**：目测 TUI 提示与恢复内容。

### 场景 E8：--resume 无效 id

- [ ] **触发**：`npm start -- --resume nonexistent`。
- [ ] **预期**：控制台输出「未找到会话 nonexistent」类错误；进程退出码 1；不进入 TUI。
- [ ] **观察方式**：终端输出与退出码。

### 场景 E9：工具配对完整性

- [ ] **触发**：E1 对话含工具调用 → `--resume` 恢复 → 继续对话让模型再次调用工具。
- [ ] **预期**：恢复后 `getMessagesForModel()` 产出的消息序列中，历史工具调用的 assistant.tool_calls 与 tool 消息 tool_call_id 配对完整；新一轮工具调用正常（模型不因历史断裂报错）。
- [ ] **观察方式**：手测对话正常进行（模型不报 "tool call id mismatch" 类错误）；DEBUG 日志（DEBUG=1）可见配对序列。

### 场景 E10：provider/model 切换刷新元信息

- [ ] **触发**：对话中用 `/models` 切换 model → `/sessions`。
- [ ] **预期**：`/sessions` 列表中该会话的 model 显示为切换后的新值。
- [ ] **观察方式**：目测 TUI 列表。
