# DEBUG 日志系统 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 修改 | `src/config/types.ts` | AppConfig 加 `debug?: boolean` 字段 |
| 修改 | `src/config/loader.ts` | 解析顶层 `DEBUG` 字段为布尔开关 |
| 修改 | `src/provider/types.ts` | ChatStreamChunk 加 `raw?: unknown`；Provider 接口加 `baseUrl`/`model` 只读属性 |
| 修改 | `src/provider/openai.ts` | OpenAIProvider 实现 `baseUrl`/`model` 属性；yield 附 `raw` |
| 新建 | `src/debug/logger.ts` | DebugLogger 类——会话级日志文件管理与全部记录写入 |
| 修改 | `src/agent/agent.ts` | AgentConfig 加 `logger?`；run() 接入日志调用 |
| 修改 | `src/tui/app.tsx` | AppProps 加 `debug`；创建 logger；sendMessage 调 logUserMessage；注入 Agent |
| 修改 | `src/index.tsx` | 传 `config.debug` 到 App |

## 依赖关系

```
T1(config) ──┐
T2(provider)─┤
             ├→ T4(agent) → T5(app装配)
T3(logger)───┘                ↑
                              T5 也依赖 T1(debug 开关)
```

T1、T2、T3 之间无依赖，可并行；T4 依赖 T2（Provider 接口）+ T3（DebugLogger）；T5 依赖 T1 + T3 + T4。按 T1 → T2 → T3 → T4 → T5 线性执行。

---

## T1: 配置层 DEBUG 字段解析

**文件：** `src/config/types.ts`、`src/config/loader.ts`
**依赖：** 无
**步骤：**
1. 在 `src/config/types.ts` 的 `AppConfig` 接口中，于 `providers?` 字段后新增：
   ```typescript
   /** DEBUG 日志开关：顶层 DEBUG 字段为 1 时 true，缺失或其它值时 false */
   debug?: boolean;
   ```
2. 在 `src/config/loader.ts` 的 `loadConfig` 函数中，`parseProviders` / `parseLegacyProvider` 得到 providers 后、`return` 之前，新增 DEBUG 字段解析逻辑：
   - 从 `record.DEBUG` 读取值
   - 仅当值为数字 `1` 或字符串 `'1'` 时 `debug = true`，其余（含 `undefined`/`null`/`0`/`'0'`/对象/数组等）一律 `debug = false`
   - 不对非法类型抛错（N2 向后兼容）
3. 将 `debug` 合入返回对象：`debug` 为 true 时写入 `{ providers, debug: true }`，为 false 时不写入该字段（保持缺省即关闭语义）。
4. 加一个本地辅助函数 `parseDebugFlag(record)` 返回 boolean，并在 JSDoc 中说明解析规则。

**验证：** `npx tsc --noEmit` 编译通过；现有 `loadConfig` 对无 DEBUG 字段的配置仍返回不含 debug 字段的对象。

---

## T2: Provider 接口扩展（raw 透传 + baseUrl/model 属性）

**文件：** `src/provider/types.ts`、`src/provider/openai.ts`
**依赖：** 无
**步骤：**
1. 在 `src/provider/types.ts` 的 `ChatStreamChunk` 接口末尾新增可选字段：
   ```typescript
   /** 原始流式 chunk 引用（DEBUG 日志专用，业务逻辑不读） */
   raw?: unknown;
   ```
2. 在 `src/provider/types.ts` 的 `Provider` 接口中，于 `readonly protocol: string` 之后新增两个只读属性：
   ```typescript
   /** 请求基础链接（DEBUG 日志记录用，不含 apiKey） */
   readonly baseUrl: string;
   /** 当前模型名（DEBUG 日志记录用） */
   readonly model: string;
   ```
3. 在 `src/provider/openai.ts` 的 `OpenAIProvider` 类中：
   - 新增两个 public 只读属性声明并赋值：
     ```typescript
     public readonly baseUrl: string;
     public readonly model: string;
     ```
   - 在 constructor 中从 `config` 赋值：`this.baseUrl = config.baseUrl;` `this.model = config.model;`
4. 在 `stream()` 方法的 `for await (const chunk of stream)` 循环内，给**每个 yield** 都附上 `raw: chunk`：
   - `yield { type: 'thinking', delta: reasoningContent, raw: chunk };`
   - `yield { type: 'content', delta: delta.content, raw: chunk };`
   - `yield { type: 'tool_call', toolCall, raw: chunk };`
   - `yield { type: 'usage', usage: {...}, raw: chunk };`

**验证：** `npx tsc --noEmit` 编译通过；`OpenAIProvider` 实例的 `.baseUrl`/`.model`/`.protocol` 可访问。

---

## T3: DebugLogger 核心实现

**文件：** `src/debug/logger.ts`（新建）
**依赖：** 无（仅依赖 `ChatMessage` 类型，已在 provider/types.ts 中定义）
**步骤：**
1. 创建 `src/debug/` 目录与 `logger.ts` 文件，写入文件头版权注释块（沿用项目格式：Copyright © sumu. 2026-present...，file name、author、date、version、description）。
2. 导入：`import { appendFileSync, mkdirSync } from 'node:fs';`、`import { join } from 'node:path';`、`import type { ChatMessage } from '../provider/types.js';`。
3. 定义 `DebugLogger` 类，含以下私有字段：
   - `_logDir: string`（构造器入参）
   - `_filePath: string | null = null`（startSession 后赋值，失败时保持 null）
   - `_lastMessagesLength: number = 0`（会话级 messages 增量基线）
   - `_chunkCount: number = 0`（当前 receive 的 chunk 计数）
   - `_lastLoggedRaw: unknown = undefined`（chunk 去重引用——仅当 raw 引用变化时记录）
4. 实现 constructor：`constructor(logDir: string) { this._logDir = logDir; }`
5. 实现私有 `_append(text: string): void`：
   - `if (this._filePath === null) return;`
   - `try { appendFileSync(this._filePath, text, 'utf-8'); } catch { /* 静默 */ }`
6. 实现私有 `_formatTimestamp(date: Date): string`：
   - 用 `getFullYear()`/`getMonth()+1`/`getDate()`/`getHours()`/`getMinutes()`/`getSeconds()` 拼接
   - 月/日/时/分/秒用 `String(n).padStart(2, '0')` 补零
   - 返回 `YYYY-MM-DD-HHMMSS` 格式
7. 实现 `startSession(): void`：
   - try/catch 包裹：`mkdirSync(this._logDir, { recursive: true });`
   - 生成文件名：`const ts = this._formatTimestamp(new Date());` `this._filePath = join(this._logDir, `${ts}.md`);`
   - 写入头部标题：`this._append(`# smcode DEBUG 日志\n\n> 会话开始: ${ts}\n\n`);`
   - catch 块：`this._filePath = null;`（失败后所有写入短路）
8. 实现 `logUserMessage(text: string): void`：
   - `this._append(`\n## 用户输入的消息\n\n${text}\n`);`
   - **不重置** `_lastMessagesLength`（基线会话级持续）
9. 实现 `beginRequest(iteration, baseUrl, model, body, messages): void`：
   - 计算 `const baseline = this._lastMessagesLength;`
   - 计算 `const currentLength = messages.length;`
   - 构造记录用 body 副本：`const bodyCopy = { ...body };`
   - 增量策略：
     - 若 `baseline === 0`：bodyCopy.messages 保持完整（`body.messages` 原样）
     - 若 `baseline > 0`：`const newMessages = messages.slice(baseline);` `bodyCopy.messages = newMessages;`
   - 拼接 send json 文本块：
     ```
     \n### [迭代 {iteration}] send json\n
     - link: {baseUrl}\n
     - model: {model}\n
     ```
     - 若 `baseline > 0`，追加一行：`- messages: 同上次共 {baseline} 条，本轮新增 {newMessages.length} 条\n`
   - 追加请求体：` ``` json\n${JSON.stringify(bodyCopy, null, 2)}\n```\n`（注意代码围栏是三个反引号）
   - 更新基线：`this._lastMessagesLength = currentLength;`
   - 重置 chunk 计数与去重引用：`this._chunkCount = 0; this._lastLoggedRaw = undefined;`
10. 实现 `logChunk(rawChunk: unknown): void`：
    - 去重：`if (rawChunk === this._lastLoggedRaw) return;`（同一原始 chunk 被多次 yield 时只记一次）
    - `this._lastLoggedRaw = rawChunk;`
    - `this._chunkCount++;`
    - 写入：`\n#### chunk{this._chunkCount}\n\`\`\`json\n${JSON.stringify(rawChunk, null, 2)}\n\`\`\`\n`
11. 实现 `endRequest(): void`：
    - `this._append(`\n#### chunk count: ${this._chunkCount}\n`);`
12. 实现 `endRequestInterrupted(): void`：
    - 先调 `this.endRequest()` 的计数写入逻辑（或直接写 chunk count）
    - 再追加：`this._append(`\n> ⚠ interrupted\n`);`
13. 实现 `logCommand(commandName, rawInput, type): void`：
    - 拼接并写入：
      ```
      \n## 命令: /{commandName}\n\n
      - input: `{rawInput}`\n
      - type: `{type}`\n
      ```
    - 用反引号包裹 rawInput（命令输入常含空格/参数，反引号界定清晰）。
    - 不重置 `_lastMessagesLength`（与 logUserMessage 一致，基线会话级持续）。
14. 实现 `logMenuSelect(label: string): void`：
    - `this._append(`\n- selected: \`${label}\`\n`);`
15. 实现 `logMenuCancel(): void`：
    - `this._append(`\n- cancelled\n`);`
16. 所有公开方法内部不抛异常（_append 已自捕获；beginRequest 的 JSON.stringify 也 try/catch 包裹，失败静默 return）。

**验证：** `npx tsc --noEmit` 编译通过；`noUnusedLocals`/`noUnusedParameters` 不报错（无未用字段）。

---

## T4: Agent 接入日志

**文件：** `src/agent/agent.ts`
**依赖：** T2（Provider 接口的 baseUrl/model）、T3（DebugLogger 类）
**步骤：**
1. 顶部新增导入：`import type { DebugLogger } from '../debug/logger.js';`
2. 在 `AgentConfig` 接口中新增可选字段：
   ```typescript
   /** DEBUG 日志记录器（DEBUG=1 时注入，缺省为 undefined 零开销） */
   logger?: DebugLogger;
   ```
3. 在 `Agent` 类中新增私有字段 `private readonly _logger: DebugLogger | undefined;`，constructor 中赋值 `this._logger = config.logger;`。
4. 在 `run()` 方法中，定位到 `for await (const chunk of this._provider.stream(...))` 调用处。在 **stream 调用之前**（即 `try {` 之后、`for await` 之前）插入日志：
   - 取出 messages：`const messagesForModel = this._session.getMessagesForModel();`（注意：当前代码是直接内联在 stream 参数里，需提取为变量以便复用）
   - 构造请求体 body 对象（与 OpenAIProvider.stream 内部构造的 createParams 对应，供日志记录）：
     ```typescript
     const logBody: Record<string, unknown> = {
       model: this._provider.model,
       messages: messagesForModel,
       stream: true,
       stream_options: { include_usage: true },
     };
     if (toolSchemas.length > 0) { logBody.tools = toolSchemas; }
     ```
   - 调用：`this._logger?.beginRequest(iteration, this._provider.baseUrl, this._provider.model, logBody, messagesForModel);`
   - 注意：需把 stream 参数改为使用 `messagesForModel` 变量，保持与日志记录的 messages 一致。
5. 在 `for await (const chunk of ...)` 循环内，**switch 之前**插入原始 chunk 日志：
   - `if (chunk.raw !== undefined) { this._logger?.logChunk(chunk.raw); }`
6. 在 stream **正常结束**后（`for await` 循环退出后、取消检测之前）插入：
   - `this._logger?.endRequest();`
7. 在 stream **中断路径**插入中断标注——有两处取消路径：
   - catch 块内 `if (this._abortSignal?.aborted)` 分支：在 `yield { type: 'loop_complete', stopReason: 'interrupted' };` **之前**插入 `this._logger?.endRequestInterrupted();`
   - `for await` 后的取消检测分支（`if (this._abortSignal?.aborted)`）：同样在 interrupted yield 之前插入 `this._logger?.endRequestInterrupted();`
   - 注意：endRequest/endRequestInterrupted 只应在每轮 stream 结束时调用一次，避免重复。catch 块的中断路径意味着 stream 抛异常退出，for await 后的 endRequest 不会执行，所以两处互斥。

**验证：** `npx tsc --noEmit` 编译通过；logger 为 undefined 时所有 `?.` 调用短路，无副作用。

---

## T5: App 装配与端到端接入（含斜杠命令记录）

**文件：** `src/tui/app.tsx`、`src/index.tsx`
**依赖：** T1（debug 开关）、T3（DebugLogger）、T4（Agent.logger）
**步骤：**
1. 在 `src/index.tsx` 的 `main()` 中，`loadConfig` 后获取 debug 标志：
   - `const debug = config.debug === true;`
   - 在 `<App ... />` 调用中传入 `debug={debug}`。
2. 在 `src/tui/app.tsx` 顶部新增导入：`import { DebugLogger } from '../debug/logger.js';`
3. 在 `AppProps` 接口中新增字段：
   ```typescript
   /** DEBUG 日志开关（来自 config.yaml 顶层 DEBUG 字段） */
   debug: boolean;
   ```
4. 在 `App` 函数签名解构中加入 `debug`。
5. 用 `useMemo` 创建 logger 实例（依赖 debug）：
   ```typescript
   const logger = useMemo<DebugLogger | null>(() => {
     if (!debug) { return null; }
     const instance = new DebugLogger('.smcode/log');
     instance.startSession();
     return instance;
   }, [debug]);
   ```
   - 注意：startSession 在 useMemo 中执行（首次渲染时），等价于「应用启动即创建文件」。
6. **给 sendMessage 加可选参数 `logTitle?: 'user' | 'none'`（默认 `'user'`）**：
   - 函数签名改为 `async (text: string, logTitle: 'user' | 'none' = 'user'): Promise<void>`
   - 在 `sessionRef.current.addUserMessage(trimmed);` 之后插入条件记录：
     ```typescript
     if (logTitle === 'user') { logger?.logUserMessage(trimmed); }
     ```
   - `'none'` 分支不写用户消息标题（供 prompt 类命令复用）。
7. 在 `sendMessage` 中创建 Agent 的地方，传入 logger：
   - `new Agent({ ..., logger: logger ?? undefined });`
8. **在 executeCommand 中记录斜杠命令**（三类命令统一处理）。当前 executeCommand 的分发结构：menu 分支（最前）→ setInput/clearSuggestions → local 分支 → prompt 分支。在**每个分支的命令执行处**插入 logCommand（确保只记一次，且在执行前记录事件）：
   - **menu 分支**（现有 `if (command.type === 'menu')` 内，构造 items 之前）：
     - `logger?.logCommand(command.name, '/'.concat(command.name), 'menu');`
     - （菜单选中/取消在步骤 9 的回调里补记）
   - **local 分支**（现有 `if (command.type === 'local')` 内，try 调 handler 之前）：
     - `logger?.logCommand(command.name, '/'.concat(command.name), 'local');`
   - **prompt 分支**（现有 `void sendMessage(command.prompt);` 处）：
     - `logger?.logCommand(command.name, '/'.concat(command.name), 'prompt');`
     - 改为 `void sendMessage(command.prompt, 'none');`（传 'none' 跳过用户消息标题，避免双标题）
   - 注意：命令原始输入当前 executeCommand 拿不到完整原始串（args 形参是参数部分），用 `'/'.concat(command.name)` 作为 rawInput（命令名已足够标识；若需含参数，executeCommand 的调用方 useInput 已有 input，但传入 executeCommand 较繁琐，暂用命令名）。
9. **在菜单回调中补记选中/取消**：
   - `handleMenuSelect` 中（menuState?.type 分支处理之后、`setMenuState(null)` 之前）：
     - `logger?.logMenuSelect(item.label);`
   - `handleMenuCancel` 中（setMenuState(null) 之前）：
     - `logger?.logMenuCancel();`
10. 检查 `sendMessage` 与 `executeCommand` 的依赖数组：若 logger 不在依赖中，加入 `logger`（logger 是 useMemo 派生，debug 固定时稳定）。handleMenuSelect/handleMenuCancel 同样检查并补 logger 依赖。

**验证：**
- `npx tsc --noEmit` 编译通过
- 手动端到端（见下方端到端验证）：
  - DEBUG=1 发普通文本消息 → `## 用户输入的消息`
  - DEBUG=1 执行 `/clear` → `## 命令: /clear`（type: local，无 send/receive）
  - DEBUG=1 执行 `/review` → `## 命令: /review`（type: prompt，下含 send/receive，无重复「用户输入的消息」标题）
  - DEBUG=1 执行 `/providers` 选中 → `## 命令: /providers`（type: menu，含 selected）；Esc 取消 → 含 cancelled

---

## 执行顺序

```
T1 (config)  ─┐
T2 (provider)─┼─→ T3 (logger) ──→ T4 (agent) ──→ T5 (app装配)
              ↑
        T1/T2/T3 互相独立，但为线性简单依次执行
```

线性执行：**T1 → T2 → T3 → T4 → T5**

每个任务完成后运行 `npx tsc --noEmit` 验证编译；T5 完成后执行端到端验证（DEBUG=1 启动，发一条消息，检查 `.smcode/log/` 下生成的 .md 文件内容是否符合 spec F6 格式）。
