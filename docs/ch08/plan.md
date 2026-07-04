# DEBUG 日志系统 Plan

## 架构概览

新增一个独立的 `debug` 模块作为日志系统的核心，以「旁路记录者」身份接入现有的 Agent ReAct 循环，**不改变 Provider 协议层的行为语义**，仅在数据流经的关键点做镜像记录。

整体数据流（DEBUG=1 时）：

```
App.sendMessage
   │  ┌─ DebugLogger.logUserMessage(text)        ← 用户消息分隔
   ▼  │
Agent.run（ReAct 循环，每轮）
   │  │
   │  ├─ DebugLogger.beginRequest(iter, url, model, body, messages)  ← send json（含增量策略）
   │  │
   │  ├─ for await chunk of provider.stream(...)
   │  │     ├─ DebugLogger.logChunk(chunk.raw)   ← 原始 SSE chunk JSON
   │  │     └─ 原有 ChatStreamChunk 处理逻辑不变
   │  │
   └─ └─ DebugLogger.endRequest() / endRequestInterrupted()  ← chunk count / 中断标注
```

组件划分：

- **DebugLogger（`src/debug/logger.ts`）**：日志系统的全部状态与 I/O。负责会话文件创建/追加写、send/receive 记录、messages 增量基线维护、chunk 计数。所有方法内部自捕获异常，失败静默（N4 错误隔离）。
- **Provider 接口扩展（`src/provider/types.ts` + `openai.ts`）**：让 `ChatStreamChunk` 携带可选的原始 chunk 引用（`raw`），使 Agent 层能拿到「接收的完整 json」用于记录，而 Provider 自身不做任何日志 I/O。
- **配置层扩展（`src/config/types.ts` + `loader.ts`）**：解析顶层 `DEBUG` 字段为布尔开关。
- **Agent 接入（`src/agent/agent.ts`）**：可选注入 DebugLogger，在 stream 前后调用记录方法。
- **App 装配（`src/tui/app.tsx` + `index.tsx`）**：读取 debug 开关，按需创建 DebugLogger 并注入。

## 核心数据结构

### ChatStreamChunk 扩展（修改 provider/types.ts）

在现有 `ChatStreamChunk` 上新增一个可选字段，携带原始 chunk 引用，供日志记录使用。Provider 之外的业务逻辑（Agent 的 switch 分支）不读取该字段，因此对现有行为零影响。

```typescript
export interface ChatStreamChunk {
  type: 'content' | 'thinking' | 'usage' | 'tool_call';
  delta?: string;
  usage?: TokenUsage;
  toolCall?: ToolCall;
  /** 原始流式 chunk 引用（DEBUG 日志专用，业务逻辑不读） */
  raw?: unknown;
}
```

### DebugLogger（新增 src/debug/logger.ts）

```typescript
/**
 * DEBUG 日志记录器
 *
 * 会话级单例：一个会话对应一个 .smcode/log/YYYY-MM-DD-HHMMSS.md 文件。
 * 所有写入采用追加写（appendFileSync），每条记录即落盘。
 * 所有公开方法内部自捕获异常，失败静默——绝不影响主对话流程（N4）。
 */
export class DebugLogger {
  /** 日志根目录（.smcode/log） */
  private readonly _logDir: string;
  /** 当前会话日志文件完整路径（startSession 后赋值） */
  private _filePath: string | null;
  /** 会话级 messages 长度基线：上次记录 send 时的 messages 总长，用于增量计算 */
  private _lastMessagesLength: number;
  /** 当前 receive 的 chunk 计数（beginRequest 时重置为 0） */
  private _chunkCount: number;

  /**
   * @param logDir - 日志目录绝对或相对路径（如 .smcode/log）
   */
  constructor(logDir: string);

  /**
   * 创建会话日志文件
   *
   * 确保 logDir 存在（mkdirSync recursive），生成 YYYY-MM-DD-HHMMSS.md 文件名，
   * 写入会话标题头部。失败时设 _filePath=null，后续所有记录静默跳过。
   */
  public startSession(): void;

  /**
   * 记录一条用户消息
   *
   * 写入「## 用户输入的消息」二级标题 + 消息正文。
   * 不重置 _lastMessagesLength（基线会话级持续，见增量策略）。
   * @param text - 用户输入原文
   */
  public logUserMessage(text: string): void;

  /**
   * 记录一条斜杠命令的执行事件（标题）
   *
   * 写入「## 命令: /xxx」二级标题，后接命令原始输入（含参数）与类型标注。
   * 不同类型命令在此只写「事件标题」：
   * - local：正文标注 `type: local`，之后无 send/receive 段
   * - menu：正文标注 `type: menu`；选中/取消由后续 logMenuSelect / logMenuCancel 补记
   * - prompt：正文标注 `type: prompt`，之后由 Agent 的 beginRequest/endRequest 写 send/receive
   *
   * @param commandName - 命令名（不含 /），如 "clear"
   * @param rawInput - 用户原始输入（含 / 与参数），如 "/read a.txt"
   * @param type - 命令类型 'local' | 'prompt' | 'menu'
   */
  public logCommand(
    commandName: string,
    rawInput: string,
    type: 'local' | 'prompt' | 'menu',
  ): void;

  /**
   * 记录 menu 类命令的菜单选中项
   *
   * 在最近一条 menu 命令标题下追加 `selected: <label>`。
   * @param label - 选中的菜单项显示文本
   */
  public logMenuSelect(label: string): void;

  /**
   * 记录 menu 类命令的菜单取消
   *
   * 在最近一条 menu 命令标题下追加 `cancelled`。
   */
  public logMenuCancel(): void;

  /**
   * 开始记录一次 API 请求（发送侧）
   *
   * 执行 messages 增量策略：
   * - 基线为 0（会话首次）：完整展开 messages
   * - 基线非 0：messages 仅含 slice(_lastMessagesLength) 的新增条目，
   *   并在 send json 块上方标注「messages: 同上次共 K 条，本轮新增 M 条」
   *
   * 写入格式：
   *   ### [迭代 N] send json
   *   - link: <baseUrl>
   *   - model: <model>
   *   - messages: 同上次共 K 条，本轮新增 M 条（仅增量时）
   *   ```json
   *   <请求体，messages 已按策略处理>
   *   ```
   *
   * 写完后更新 _lastMessagesLength = messages.length，重置 _chunkCount = 0。
   *
   * @param iteration - 当前 ReAct 迭代号（从 1 开始）
   * @param baseUrl - 请求基础链接（来自配置，不含 apiKey）
   * @param model - 模型名
   * @param body - 实际请求体对象（含 messages/stream/stream_options/tools 等）
   * @param messages - 本次请求的完整 messages 数组（用于增量计算）
   */
  public beginRequest(
    iteration: number,
    baseUrl: string,
    model: string,
    body: Record<string, unknown>,
    messages: ChatMessage[],
  ): void;

  /**
   * 记录一个接收到的原始 chunk
   *
   * _chunkCount++，写入：
   *   #### chunk<N>
   *   ```json
   *   <rawChunk JSON，美化缩进>
   *   ```
   *
   * @param rawChunk - Provider 透传的原始流式 chunk（OpenAI ChatCompletionChunk）
   */
  public logChunk(rawChunk: unknown): void;

  /**
   * 结束当前请求的 receive 记录
   *
   * 写入「#### chunk count: <_chunkCount>」。
   */
  public endRequest(): void;

  /**
   * 标记当前请求被中断
   *
   * 先写 chunk count，再追加中断标注「> ⚠ interrupted」。
   */
  public endRequestInterrupted(): void;
}
```

### AppConfig 扩展（修改 config/types.ts）

```typescript
export interface AppConfig {
  providers?: ProviderItemConfig[];
  /** DEBUG 日志开关：顶层 DEBUG 字段为 1 时 true，否则 false/undefined */
  debug?: boolean;
  // ... 遗留字段不变
}
```

## 模块设计

### 模块 A：DebugLogger（src/debug/logger.ts）

**职责：** 日志文件的全生命周期管理与所有记录写入。
**对外接口：** 上述公开方法（startSession / logUserMessage / beginRequest / logChunk / endRequest / endRequestInterrupted）。
**依赖：** Node 内置 `fs`（mkdirSync/appendFileSync）、`path`（join）；`ChatMessage` 类型（来自 provider/types）。无第三方依赖。
**关键内部实现：**
- `_append(text)`：私有方法，统一封装 `appendFileSync(this._filePath, text)`，外层 try/catch 静默吞异常；`_filePath === null` 时直接 return（startSession 失败后所有写入自动短路）。
- 文件名时间戳：用 `Date` 拼 `YYYY-MM-DD-HHMMSS`（padStart 补零），不依赖第三方日期库。
- JSON 美化：`JSON.stringify(obj, null, 2)`。

### 模块 B：Provider 原始 chunk 透传（provider/types.ts + openai.ts）

**职责：** 让流式 chunk 携带原始 JSON 引用，供 Agent 层记录。
**改动：**
- `ChatStreamChunk` 加可选 `raw?: unknown`。
- `OpenAIProvider.stream` 在 `for await (const chunk of stream)` 内，每个 yield 都附上 `raw: chunk`（chunk 是 OpenAI SDK 解析的 `ChatCompletionChunk` 对象，stringify 即得接收 JSON）。
- 注意：一个原始 `chunk` 可能同时含 content + reasoning + tool_calls，Provider 当前会拆成多个 yield（thinking / content / tool_call）。日志记录的是**原始 chunk 维度**，所以同一个 raw chunk 若被拆成多次 yield，会触发多次 logChunk。为避免重复记录同一原始 chunk，DebugLogger 内部维护 `_lastLoggedRaw` 引用，仅在 raw 引用变化时记录一次（即按「原始 chunk 到达」计数，而非「业务 yield」计数）。这样 chunk count 准确反映 SSE 帧数。

### 模块 C：配置层 DEBUG 解析（config/types.ts + loader.ts）

**职责：** 把顶层 `DEBUG` 字段解析为 `AppConfig.debug: boolean`。
**改动：**
- `loadConfig` 在解析完 providers 后，读取 `record.DEBUG`：严格等于数字 `1` 或字符串 `'1'` 时 `debug = true`，其余（含缺失、0、其它值）`debug = false`。不在 `AppConfig` 返回对象里写入 `debug: false` 以保持向后兼容可选字段（缺省即关闭）。
- DEBUG 字段类型不合法（如对象、数组）不报错——按关闭处理（N2 向后兼容，避免因 DEBUG 字段格式拒绝整个配置）。

### 模块 D：Agent 接入（agent/agent.ts）

**职责：** 在 ReAct 循环的 stream 前后调用 DebugLogger。
**改动：**
- `AgentConfig` 新增可选字段 `logger?: DebugLogger`。
- `run()` 中 stream 调用前后插入日志调用（仅当 logger 存在）：
  - stream 前：`logger.beginRequest(iteration, baseUrl, model, createBody, messages)`——其中 baseUrl/model 从 provider config 取（Agent 需要能拿到，见模块 E），createBody 是构造的请求体对象，messages 是 `session.getMessagesForModel()` 的结果。
  - stream 循环内：每个 chunk 若 `chunk.raw !== undefined` 则 `logger.logChunk(chunk.raw)`。
  - stream 正常结束：`logger.endRequest()`。
  - stream 中断（abortSignal.aborted）：`logger.endRequestInterrupted()`。
- **难点：Agent 当前不持有 baseUrl/model**。Provider 接口只暴露 `protocol`。解决：扩展 `Provider` 接口加一个只读属性 `baseUrl: string` 和 `model: string`（或加一个 `getDebugMeta()` 方法），OpenAIProvider 实现之。Agent 从 `this._provider` 读取。这是最小侵入方式。
- 日志逻辑用 `if (this._logger)` 守卫，DEBUG 关闭时 logger 为 undefined，零开销（N1）。

### 模块 E：App 装配（tui/app.tsx + index.tsx）

**职责：** 根据 config.debug 决定是否创建 DebugLogger，注入 Agent，并在 sendMessage 时记录用户消息；在命令执行处记录斜杠命令。
**改动：**
- `index.tsx`：`loadConfig` 后取 `config.debug`，传入 `App`（AppProps 加 `debug: boolean` 与 `logDir`）。
- `app.tsx`：
  - AppProps 加 `debug: boolean`。
  - 用 `useMemo` 按 debug 创建 DebugLogger（debug=false 时为 null，所有调用处 `?.` 可选链）。
  - debug=true 时 `useMemo` 内即 `logger.startSession()`（首次渲染创建文件）。
  - **sendMessage 加可选参数 `logTitle?: 'user' | 'none'`**（默认 `'user'`）：
    - `'user'`：在 addUserMessage 后调 `logger?.logUserMessage(text)`（普通文本消息走此路径）。
    - `'none'`：跳过 logUserMessage（prompt 类命令走此路径——标题已在 executeCommand 里写过 `## 命令: /xxx`，避免双标题）。
  - 创建 Agent 时传入 `logger`。
  - **executeCommand 中按命令类型记录斜杠命令**（在执行命令逻辑之前调 `logger?.logCommand(...)`）：
    - local 类：`logger?.logCommand(name, rawInput, 'local')`
    - menu 类：`logger?.logCommand(name, rawInput, 'menu')`；菜单选中回调 handleMenuSelect 里调 `logger?.logMenuSelect(label)`；取消回调 handleMenuCancel 里调 `logger?.logMenuCancel()`。
    - prompt 类：`logger?.logCommand(name, rawInput, 'prompt')`，随后调 `sendMessage(command.prompt, 'none')`（传 'none' 跳过用户消息标题）。

## 模块交互

调用链（DEBUG=1，一次带工具调用的对话）：

```
1. main() → loadConfig() 返回 { providers, debug: true }
2. main() → <App debug={true} ... />
3. App mount → useEffect → DebugLogger.startSession()
   → 创建 .smcode/log/2026-07-04-103015.md，写头部标题
4. 用户输入「读 a.txt」→ sendMessage()
   → logger.logUserMessage('读 a.txt')        写 ## 用户输入的消息
   → new Agent({ ..., logger })
5. Agent.run() 迭代1：
   → logger.beginRequest(1, baseUrl, model, body, messages)
     messages 基线=0 → 完整展开，写 ### [迭代 1] send json
   → for await chunk of provider.stream():
       chunk.raw 存在 → logger.logChunk(chunk.raw)  写 #### chunk1...
       原有 switch 处理不变（content/tool_call...）
   → logger.endRequest()                        写 #### chunk count: N
6. Agent 检测到 tool_call → 执行工具 → addToolResults → 迭代2：
   → logger.beginRequest(2, baseUrl, model, body, messages)
     messages 基线=2(上轮长度) → 增量 slice(2)，写 ### [迭代 2] send json
   → for await ... logger.logChunk ...
   → logger.endRequest()
7. 模型给出纯文本 → loop_complete → sendMessage 收尾
```

## 文件组织

```
src/
├── debug/
│   └── logger.ts          — DebugLogger 类（新增）
├── config/
│   ├── types.ts           — 修改：AppConfig 加 debug?: boolean
│   └── loader.ts          — 修改：解析顶层 DEBUG 字段
├── provider/
│   ├── types.ts           — 修改：ChatStreamChunk 加 raw?: unknown；Provider 加 baseUrl/model 只读属性
│   └── openai.ts          — 修改：yield 附 raw；实现 baseUrl/model 属性
├── agent/
│   └── agent.ts           — 修改：AgentConfig 加 logger?；run() 接入日志
├── tui/
│   └── app.tsx            — 修改：AppProps 加 debug；创建 logger；sendMessage 调 logUserMessage
└── index.tsx              — 修改：传 debug 到 App
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 日志接入层 | Agent 层（非 Provider 层） | Agent 天然持有 session，能跨 ReAct 轮维护 messages 增量基线；Provider 保持无状态、不做 I/O。但 Agent 拿不到原始 chunk，需 Provider 透传 raw。 |
| 原始 chunk 传递 | ChatStreamChunk 加可选 `raw?: unknown` | 最小侵入：业务逻辑不读 raw，零影响；仅日志路径使用。OpenAIProvider 在 yield 时附 `raw: chunk`。 |
| chunk 计数维度 | 按原始 SSE 帧计数（非业务 yield） | 一个原始 chunk 可能被 Provider 拆成多个业务 yield（content+thinking+tool_call），按业务 yield 计数会重复记录同一原始 JSON。DebugLogger 内部按 raw 引用去重，仅在引用变化时记录一次。 |
| messages 增量基线 | **会话级持续**（不按用户消息重置） | spec F4 写「迭代1完整」，但跨用户消息时第二个用户消息的迭代1仍会重复全部历史，违背「减少重复」初衷。改为：会话首次完整，之后所有记录（含新用户消息的迭代1）一律增量。这才能真正消除重复。基线 `_lastMessagesLength` 会话级持续。 |
| baseUrl/model 获取 | 扩展 Provider 接口加只读 `baseUrl`/`model` 属性 | Agent 需这两个值写 send json 的 link/model 行；Provider 接口当前只暴露 protocol。加两个只读属性最小侵入。 |
| DEBUG 关闭时 | logger 为 null，所有调用处用 `?.` 可选链 | 零开销：不构造字符串、不开文件、不进入日志方法体（N1）。 |
| 日志写入失败 | 私有 `_append` 统一 try/catch 静默吞 | N4 错误隔离：日志异常绝不影响对话。startSession 失败设 _filePath=null，后续写入自动短路。 |
| 文件写入方式 | `appendFileSync`（同步追加，每条即落盘） | N1：不缓存整轮，避免大响应耗内存；同步写保证顺序与即时可读。日志 I/O 量小，同步阻塞可接受。 |
| 时间戳生成 | 手写 Date 拼接 padStart | 不引入 dayjs 等日期库（N5 不加依赖）。 |
| DEBUG 字段解析 | 仅 `1`/`'1'` 为 true，其余 false；非法类型不报错 | N2 向后兼容；DEBUG 是开发辅助字段，宽松解析优于严格校验。 |
| prompt 类命令双标题去重 | sendMessage 加 `logTitle?: 'user'\|'none'` 参数 | prompt 命令会调 sendMessage，若 sendMessage 无条件写「用户输入的消息」会与命令标题重复。让 executeCommand 调 sendMessage(prompt, 'none') 跳过用户消息标题，命令标题由 logCommand 写。最小侵入：仅加一个可选参数，默认值保持现有调用方行为不变。 |
| 斜杠命令记录位置 | executeCommand 入口统一记录（local/menu/prompt 三类都在此分支） | executeCommand 是三类命令的唯一汇聚点，在此记录最完整；menu 的选中/取消在各自回调补记。 |

## 编码规范

**编程语言：** TypeScript（target ES2022，module NodeNext，strict + noUnusedLocals + noUnusedParameters）

**适用的语言规范技能：** ts-lang-spec

开发阶段编写代码时，必须遵循 ts-lang-spec 中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。项目既有约定（须沿用）：

- 文件头版权注释块（Copyright © sumu. 2026-present...）。
- JSDoc 注释所有公开类/方法/接口。
- `import type` 分离类型导入，相对路径带 `.js` 后缀。
- 私有成员 `_camelCase`，公开 `camelCase`。
- 类/接口/method 均带中文 Description 注释。
