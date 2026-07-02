# smcode 第 4 章：工具系统 Plan

> 基于已批准的 spec.md。运行时 Node.js 22（`bin/smcode.js` → 编译产物 `out/`），语言 TypeScript（`tsc` strict 严格模式，`npm run build`）。测试用 `bun test`（系统已装 bun 1.3.14）。SDK 实测 `openai@^6.45.0`。

## 技术栈

- 运行时：Node.js 22（`#!/usr/bin/env node`，业务代码编译为 `out/` 下 JS，由 `bin/smcode.js` 薄壳转发）。
- 语言：TypeScript，`tsconfig.json` strict + `noUnusedLocals` + `noUnusedParameters`，`npm run build` = `tsc -p tsconfig.json`。
- TUI：`@smai-kit/smink`（React 19 渲染到终端，沿用 ch01–ch03 的 `Box` / `Text` / `ScrollBox` / `useInput` / `useApp`）。
- LLM SDK：`openai`（`chat.completions.create` 流式，沿用现有 `OpenAIProvider`）。
- 文件 / 进程：Node 内置 `node:fs`（`existsSync` / `statSync` / `readFileSync` / `writeFileSync` / `mkdirSync` / `readdirSync`）、`node:path`、`node:child_process`（`execSync`）。
- Glob / Grep：手写遍历（`readdirSync` + `statSync` 递归），不引入 `Bun.Glob` 或第三方 glob 库（N6）。
- 测试：`bun test`（仅用于工具层 / Agent 单测；业务运行时仍为 Node.js，测试不进入编译产物）。

## 架构概览（分层）

在 ch01–ch03「config → provider → conversation → tui」之上，新增两个目录并扩展三处：

- **`src/tools/`（新建）**：统一 `Tool` 接口、`ToolResult`、`ToolContext`、`ToolRegistry`、6 个工具实现、`descriptions.ts` 模型可见的工具说明。零外部依赖，不感知 LLM 协议。
- **`src/agent/`（新建）**：`Agent.run()` 是 `AsyncGenerator<AgentEvent>`，承载单轮闭环；`StreamingExecutor` 把已完成的工具调用通过 `Promise.all` 并发跑出来；`events.ts` 定义协议无关的 `AgentEvent` 联合类型。
- **`src/provider/`（扩展）**：`ChatStreamChunk` 增加 `tool_call` 块类型；`Provider.stream` 增加可选的 `tools` 参数；`OpenAIProvider` 注入工具定义、解析流式工具调用（按 index 拼接 `delta.tool_calls`）、按 OpenAI Chat Completions 格式回灌工具结果。
- **`src/conversation/`（扩展）**：`ConversationMessage` 增加 `toolCalls?` 与 `toolResults?`；`ConversationSession` 新增 `addAssistantFull` 与 `addToolResults` 方法，`getMessagesForModel` 能产出带 `tool_calls` / `tool` 角色的消息。
- **`src/tui/`（扩展）**：新建 `ToolBlock.tsx` 渲染 Claude Code 风格工具行；`app.tsx` 在 `for await` 循环里把 `AgentEvent` 翻译成展示消息并渲染工具行。

依赖方向（无环）：`tools`（不导入 `provider`）；`conversation → provider`（共享 `ChatStreamChunk` 类型）；`agent → { provider, tools, conversation }`；`tui → { agent, provider, conversation }`。

## 数据流

```
用户输入 (smink useInput)
  └─ app.tsx submit:
       session.addUserMessage(text)
       agent = new Agent({ provider, registry, session, workDir })
       for await (const ev of agent.run()) { setMessages 渲染 ev }

  Agent.run (AsyncGenerator):
    1) 第一轮 stream：
       toolSchemas = registry.getToolsForOpenAI()
       for await (chunk of provider.stream({ messages, tools: toolSchemas })):
         case "content":    累计 fullText → yield { type: "stream_text" }
         case "thinking":   累计 thinking → yield { type: "thinking_text" }
         case "tool_call":  toolCalls.push → yield { type: "tool_use" }
         case "usage":      记 tokenUsage → yield { type: "usage" }
       session.addAssistantFull(fullText, thinking, toolCalls)
    2) 若 toolCalls 为空：yield { type: "turn_complete" }; return（纯文本答复）
    3) 否则执行工具（F5）：
       executor = new StreamingExecutor(registry, { workDir })
       for tc of toolCalls: executor.submit(tc)
       results = await executor.collectResults()    // Promise.all 并发
       for r of results: yield { type: "tool_result" }
       session.addToolResults(results)              // F6 回灌
    4) 续答（单轮闭环）：第二轮 stream（不再执行新工具）
       for await (chunk of provider.stream({ messages, tools: toolSchemas })):
         content/thinking 累计并 yield
       session.addAssistantFull(fullText2, thinking2, [])  // 无新工具调用
    5) yield { type: "turn_complete" }; return
       // 即使第二轮里模型又请求工具，本章也不执行（单轮收口，spec F6 / AC9）
```

## 核心数据结构与接口

### `src/tools/types.ts`

```ts
/** 工具结果：成功内容或错误信息，永不抛异常 */
export interface ToolResult {
  /** 输出文本（成功内容或错误描述） */
  output: string;
  /** 是否为错误 */
  isError: boolean;
}

/** 工具执行上下文 */
export interface ToolContext {
  /** 工作目录（命令执行 cwd、相对路径基准） */
  workDir: string;
}

/** 工具统一抽象 */
export interface Tool {
  /** 工具名（PascalCase，如 ReadFile） */
  readonly name: string;
  /** 给模型看的描述 */
  readonly description: string;
  /** OpenAI function parameters 形态的 JSON Schema */
  schema(): Record<string, unknown>;
  /** 执行入口，永远 resolve ToolResult，不 reject */
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/** 常见无关目录集合（glob/grep 遍历时跳过） */
export const SKIP_DIRS: Set<string>;
/** 从 args 安全取字符串，缺失/类型错误回退 fallback */
export function strArg(args: Record<string, unknown>, key: string, fallback?: string): string;
/** 从 args 安全取整数，接受字符串数字 */
export function intArg(args: Record<string, unknown>, key: string, fallback: number): number;
/** 从 args 安全取布尔 */
export function boolArg(args: Record<string, unknown>, key: string, fallback?: boolean): boolean;
```

### `src/tools/registry.ts`

```ts
export class ToolRegistry {
  register(tool: Tool): void;
  get(name: string): Tool | undefined;
  listTools(): Tool[];
  /** 导出为 OpenAI Chat Completions tools 形态 */
  getToolsForOpenAI(): { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }[];
}
```

### `src/provider/types.ts`（扩展）

```ts
/** 工具调用块（模型请求调用工具） */
export interface ToolCall {
  /** 工具调用 ID（OpenAI 的 tool_call_id，回灌时配对） */
  id: string;
  /** 工具名 */
  name: string;
  /** 参数对象（已 JSON.parse） */
  arguments: Record<string, unknown>;
}

/** Provider 流式返回的最小单元（扩展：增 tool_call） */
export interface ChatStreamChunk {
  type: 'content' | 'thinking' | 'usage' | 'tool_call';
  delta?: string;          // content / thinking
  usage?: TokenUsage;      // usage
  toolCall?: ToolCall;     // tool_call（一条工具调用拼接完成时发出一次）
}

export interface Provider {
  readonly protocol: string;
  stream(
    request: { messages: ChatMessage[]; tools?: unknown[] },
    signal?: AbortSignal,
  ): AsyncIterable<ChatStreamChunk>;
}
```

> `ChatMessage` 扩展见下方 `conversation/types.ts`：新增可选 `toolCalls` 与 `toolResults`，使回灌历史能在 `messages` 中表达 `assistant.tool_calls` 与 `tool` 角色消息。

### `src/conversation/types.ts`（扩展）

```ts
/** 工具结果块（回灌给模型） */
export interface ToolResultBlock {
  /** 对应的工具调用 ID */
  toolCallId: string;
  /** 结果文本 */
  content: string;
  /** 是否为错误 */
  isError: boolean;
}

export interface ConversationMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  thinking?: string;
  streaming?: boolean;
  /** assistant 消息携带的工具调用（对应 OpenAI assistant.tool_calls） */
  toolCalls?: ToolCall[];
  /** tool 角色消息携带的工具结果 */
  toolResults?: ToolResultBlock[];
}
```

### `src/agent/events.ts`

```ts
export type AgentEvent =
  | { type: 'stream_text'; text: string }
  | { type: 'thinking_text'; text: string }
  | { type: 'tool_use'; toolCall: ToolCall }
  | { type: 'tool_result'; toolCallId: string; toolName: string; result: ToolResult; elapsed: number }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'turn_complete' }
  | { type: 'error'; error: Error };
```

### `src/agent/agent.ts`

```ts
export interface AgentConfig {
  provider: Provider;
  registry: ToolRegistry;
  session: ConversationSession;
  workDir: string;
  abortSignal?: AbortSignal;
}

export class Agent {
  constructor(config: AgentConfig);
  run(): AsyncGenerator<AgentEvent>;
}
```

### `src/agent/streaming-executor.ts`

```ts
export class StreamingExecutor {
  constructor(registry: ToolRegistry, ctx: ToolContext);
  submit(toolCall: ToolCall): void;
  collectResults(): Promise<{ toolCall: ToolCall; result: ToolResult; elapsed: number }[]>;
}
```

## 模块设计

### `src/tools/types.ts`
**职责：** 类型定义 + 安全取参函数 + 忽略目录集合 + glob 模式转正则工具函数。
**对外接口：** `Tool`、`ToolResult`、`ToolContext`、`SKIP_DIRS`、`strArg` / `intArg` / `boolArg`、`globToRegex` / `matchGlob`。
**依赖：** 无（纯类型与纯函数）。
**关键点：**
- `strArg` / `intArg` / `boolArg` 在 args 中字段缺失或类型错误时回退 fallback；`intArg` 接受字符串数字并 `parseInt`。
- `SKIP_DIRS` 包含 `.git`、`node_modules`、`__pycache__`、`.next`、`.nuxt`、`dist`、`build`、`.smcode`、`out`、`vendor`、`.venv`、`venv`（含 smcode 自身的产物目录 `out`）。

**`globToRegex` / `matchGlob`（替代 `Bun.Glob` 的核心）：**

smcode 运行时是 Node.js，没有 `Bun.Glob` 内置 API；这里把 glob 模式编译成一个正则，供 `GlobTool`（匹配文件路径）和 `GrepTool`（用 `include` 参数过滤文件名）共用。算法逐字符扫描模式串，分四类处理：

| 模式片段 | 编译结果 | 语义 |
|----------|----------|------|
| `**` | `.*` | 跨任意层目录（贪婪，含 `/`） |
| `*` | `[^/]*` | 单层任意字符（**不含** `/`，不跨目录） |
| `?` | `[^/]` | 单个字符（不含 `/`） |
| 其他字符 | `escapeRegExp(ch)` | 字面量（`.` → `\. `、`(` → `\(` 等） |

```ts
/**
 * 将 glob 通配符模式编译为正则（替代 Bun.Glob）
 *
 * @param pattern - glob 模式，如 "**/*.ts"、"src/**/*.test.ts"
 * @returns 锚定整条路径的正则（^...$）
 */
function globToRegex(pattern: string): RegExp {
  let re = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    // 优先消费双星 **（须结合后随字符判断是否为"跨目录通配"）
    if (ch === '*' && pattern[i + 1] === '*') {
      // "**/" → ".*"（跨任意层目录）；末尾裸 "**" 同理
      re += '.*';
      i++; // 跳过第二个 *
      // 若紧跟 /，吃掉它（.* 已能覆盖）
      if (pattern[i + 1] === '/') i++;
      continue;
    }
    if (ch === '*') { re += '[^/]*'; continue; }   // 单层通配
    if (ch === '?') { re += '[^/]';  continue; }   // 单字符通配
    if (/[.+^${}()|[\]\\]/.test(ch)) { re += '\\' + ch; continue; } // 正则元字符转义
    re += ch;
  }
  return new RegExp(re + '$');
}

/**
 * 判断单条相对路径是否匹配 glob 模式
 * @param relPath - 相对于搜索根的路径（用 / 分隔）
 * @param pattern - glob 模式
 */
function matchGlob(relPath: string, pattern: string): boolean {
  return globToRegex(pattern).test(relPath);
}
```

边界处理：
- 模式以 `/` 开头（如 `/src`）：当相对路径理解，`^` 锚定即可；无需特殊处理。
- 双星后随斜杠 `**/`：在编译时一并吃掉斜杠（`.*` 已覆盖目录分隔），避免 `[^/]*` 误匹配不到深层文件。
- Windows 路径分隔符 `\`：`walk` 产出路径时统一用 `path.posix.join` 或手动 `replace(/\\/g, '/')` 归一化为 `/`，保证 `globToRegex` 的 `[^/]` 判定跨平台一致。
- 空 / 非法模式：`new RegExp` 编译失败时抛 `SyntaxError`，由调用方（`GlobTool.execute` / `GrepTool.execute`）的 try/catch 包成结构化错误返回。

### `src/tools/registry.ts`
**职责：** 集中登记、按名查找、导出 OpenAI 形态工具列表。
**对外接口：** `ToolRegistry` 类。
**依赖：** `./types.ts`。
**关键点：**
- 内部 `Map<string, Tool>`。
- `getToolsForOpenAI()` 遍历工具，包成 `{ type: 'function', function: { name, description, parameters: tool.schema() } }`。

### `src/tools/read-file.ts`
**职责：** 读文件 + 行号。
**关键点：**
- `existsSync` 检查；`statSync` 区分目录；`readFileSync(path, 'utf-8')` 读取。
- `lines.slice(offset, offset + limit)` 切片；`numbered = slice.map((line, i) => \`${offset + i + 1}\t${line}\`).join('\n')`。
- 默认 `offset = 0` / `limit = 2000`。

### `src/tools/write-file.ts`
**职责：** 写文件 + 自动建父目录。
**关键点：**
- `mkdirSync(dirname(filePath), { recursive: true })` 先建父目录。
- `writeFileSync(filePath, content, 'utf-8')` 覆盖写。
- 成功返回 `File written: <path> (N lines)`，N = `content.split('\n').length`。

### `src/tools/edit-file.ts`
**职责：** 唯一匹配替换。
**关键点：**
- `count = content.split(oldString).length - 1` 算匹配数。
- `count === 0` → `Error: old_string not found in file`。
- `!replaceAll && count > 1` → `Error: old_string found ${count} times in file. It must be unique. Add more surrounding context, or set replace_all to true.`。
- `count === 1` 或 `replaceAll`：用 `content.split(oldString).join(newString)`（replaceAll 时）或 `content.replace(oldString, newString)`（唯一时）写回。
- `oldString === newString` 直接报错。

### `src/tools/bash.ts`
**职责：** 执行 shell 命令，超时杀进程，按命令语义判定错误。
**关键点：**
- 平台分支：Windows 用 `cmd.exe`（`shell: process.env.ComSpec || 'cmd.exe'`），其他用 `bash`；统一通过 `execSync(command, { shell, cwd: ctx.workDir, timeout, encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 })`。
- 默认 `timeout = 120`，上限 `MAX_TIMEOUT = 600`。
- catch 块判断 `e.killed === true`（或 `e.signal === 'SIGTERM'`）→ 返回超时错误；否则按 `interpretExitCode(command, exitCode)` 决定 `isError`。
- `interpretExitCode` 维护 `commandErrorThresholds: Map<string, number>`（`grep`/`egrep`/`fgrep`/`rg`/`diff`/`test`/`[`/`find` → 阈值 2，退出 1 不算错）；解析管道最后一段命令、跳过 `VAR=value` 前缀、basename 去路径前缀。

### `src/tools/glob.ts`
**职责：** 手写遍历按 glob 模式找文件，按 mtime 倒序，结果受上限约束。

> **与参考文档（MewCode，bun 运行时）的对照：** MewCode 用 `new Bun.Glob(pattern).scanSync({ cwd, dot: false })` 一行完成「递归遍历 + 模式匹配」。smcode 运行时是 Node.js，没有 `Bun.Glob`，这里拆成两步手写实现等价能力：① `walk` 负责递归遍历目录树并产出相对路径；② `matchGlob`（来自 `types.ts`）负责模式匹配。两者解耦，`walk` 还可被 `GrepTool` 复用。

**关键点：**

- **`walk(dir, basePath)` —— 递归遍历目录树：**
  ```ts
  function walk(dir: string, basePath: string, pattern: string, matches: string[]): void {
    let entries: string[];
    try { entries = readdirSync(dir); }
    catch { return; }                        // 无权限/不存在 → 静默跳过
    for (const entry of entries) {
      if (matches.length >= MAX_GLOB) return; // 上限保护，提前剪枝
      if (SKIP_DIRS.has(entry)) continue;     // 跳过 node_modules/.git/out 等整棵子树
      const full = path.join(dir, entry);
      const rel = path.relative(basePath, full).split(path.sep).join('/'); // 归一化为 /
      let st: Stats;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        walk(full, basePath, pattern, matches);   // 递归
      } else if (st.isFile() && matchGlob(rel, pattern)) {
        matches.push(rel);
      }
    }
  }
  ```
  - 起点判定：若 `statSync(basePath)` 是文件，直接 `matchGlob` 判定该单文件；否则 `walk`。
  - 隐藏文件：`dot: false` 语义——遍历本身不主动过滤点开头文件，但 `SKIP_DIRS` 已挡住 `.git`/`.smcode` 等；如需严格隐藏点文件，在 `walk` 里加 `if (entry.startsWith('.') && entry !== '.') continue`（本章按 `SKIP_DIRS` 足够，参考文档的 `dot:false` 主要也是挡 `.git`）。

- **`globToRegex` / `matchGlob` —— 模式匹配：** 见 `types.ts` 模块设计。`*` → `[^/]*`（单层）、`**` → `.*`（跨层）、`?` → `[^/]`、其余转义；匹配**完整相对路径**。

- **结果排序：** 按 `statSync(fullPath).mtimeMs` **倒序**（最近修改的在前）。stat 失败（权限/符号链接断裂）时 fallback 到 `localeCompare` 升序，保证排序稳定不抛错。
  ```ts
  matches.sort((a, b) => {
    const ta = tryMtime(path.join(basePath, a));
    const tb = tryMtime(path.join(basePath, b));
    if (ta !== null && tb !== null) return tb - ta;   // mtime 倒序
    return a.localeCompare(b);                          // fallback
  });
  ```

- **上限与截断：** `MAX_GLOB = 1000`；遍历中 `matches.length >= MAX_GLOB` 即 `return` 提前剪枝（不继续递归）。不追加截断提示（路径列表本身够简洁；超过 1000 说明用法该收敛）。

- **空结果：** 返回 `{ output: 'No files matched the pattern.', isError: false }`（`isError: false`——「没匹配到」对模型是正常信息，不是错误）。

- **路径参数：** `path`（搜索根）默认 `ctx.workDir`；`pattern` 缺失 → `{ output: 'Error: pattern is required', isError: true }`。

### `src/tools/grep.ts`
**职责：** 正则按行搜，自实现目录遍历。
**关键点：**
- `new RegExp(pattern, 'i')` 大小写不敏感；编译失败返回错误。
- `walk(dir)` 递归 `readdirSync` + `statSync`；命中 `SKIP_DIRS` 跳过。
- `include` 参数：若提供，用 `globToRegex(include).test(entry)` 过滤文件名。
- `MAX_RESULTS = 500`，每收集一条检查上限提前返回；超出时尾部加 `(results truncated at 500 matches)`。
- 起点 stat 若为文件直接 `searchFile`，否则 `walk(searchPath)`。

### `src/agent/streaming-executor.ts`
**职责：** 把已完成的工具调用入队并并发执行。
**关键点：**
- `submit(toolCall)` 进 `pending`。
- `collectResults()` 把 `pending` swap 出来，`Promise.all` 跑每个调用：未知工具返回 `unknown tool` 错误；`tool.execute` 抛异常被 catch 转 `isError`；用 `Date.now()` 算 `elapsed`（秒）。

### `src/agent/agent.ts`
**职责：** 单轮闭环编排，把 `ChatStreamChunk` 翻译成 `AgentEvent`。
**Run 算法（本章版）：**
1. `toolSchemas = registry.getToolsForOpenAI()`。
2. 第一轮 `for await (chunk of provider.stream({ messages: session.getMessagesForModel(), tools: toolSchemas }))`：
   - `content` → 累计 `fullText`，`yield { type: 'stream_text', text }`。
   - `thinking` → 累计 `thinking`，`yield { type: 'thinking_text', text }`。
   - `tool_call` → `toolCalls.push(chunk.toolCall)`，`yield { type: 'tool_use', toolCall }`。
   - `usage` → `yield { type: 'usage' }`。
3. `session.addAssistantFull(fullText, thinking, toolCalls)`。
4. 若 `toolCalls.length === 0`：`yield { type: 'turn_complete' }`；`return`（纯文本答复）。
5. 否则执行工具：
   - `executor = new StreamingExecutor(registry, { workDir })`。
   - `for (const tc of toolCalls) executor.submit(tc)`。
   - `results = await executor.collectResults()`。
   - 每个 result → `yield { type: 'tool_result', ... }`。
   - `session.addToolResults(results.map(...))`。
6. 续答（单轮闭环）：第二轮 stream（参数同第一轮）；累计 `fullText2` / `thinking2` 并 `yield`。**即使第二轮收到 `tool_call`，本章也不执行**，仅累计其文本，`session.addAssistantFull(fullText2, thinking2, [])`。
7. `yield { type: 'turn_complete' }`；`return`。

### `src/provider/openai.ts`（扩展）
**职责：** 注入工具定义、解析流式工具调用、按 OpenAI 格式回灌历史。
**关键点：**
- `stream` 第二参数 `tools`（非空时）赋给 `params.tools`。
- 流循环对每个 `chunk.choices[0]?.delta` 处理：
  - `delta.content` → `yield { type: 'content', delta }`。
  - `delta.reasoning_content ?? delta.reasoning` → `yield { type: 'thinking', delta }`（沿用 ch01–ch03 兼容写法）。
  - `delta.tool_calls`：用 `Map<number, { id, name, args }>` 按 `tc.index` 拼；首次见到 `index` 时记 `id` / `name`，累计 `tc.function.arguments` 字符串。
  - `finish_reason` 到来（或流结束）时，遍历 Map 每个 entry `JSON.parse(args)`（失败 fallback `{}`）→ `yield { type: 'tool_call', toolCall: { id, name, arguments } }`。
  - `chunk.usage` → `yield { type: 'usage' }`。
- `getMessagesForModel`（实现在 `ConversationSession`，但 OpenAI 形态由 session 产出）：
  - assistant 带 `toolCalls` → `{ role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map(tc => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })) }`。
  - `tool` 角色 → 每个 `{ role: 'tool', tool_call_id, content }`。

### `src/conversation/session.ts`（扩展）
**职责：** 持有 `ConversationMessage[]`，扩展 tool_use / tool_result 回合的追加方法。
**关键点：**
- `addAssistantFull(text, thinking, toolCalls)`：push `{ role: 'assistant', content: text, thinking, toolCalls: toolCalls.length > 0 ? toolCalls : undefined }`（替代现有的 `startAssistantResponse` + 多次 `appendToAssistant` 的流式拼接；流式拼接逻辑上移到 Agent/TUI，session 只负责落库最终态）。
- `addToolResults(results)`：push `{ role: 'tool', content: '', toolResults: results }`。
- `getMessagesForModel()`：把 `ConversationMessage[]` 映射为 `ChatMessage[]`（含 `tool_calls` / `tool` 角色）；`tool` 角色消息在 OpenAI 协议下会展开为多条 `role: 'tool'`。
  - 注意：现有实现过滤掉空 assistant；扩展后带 `toolCalls` 的 assistant 即使 content 为空也必须保留（OpenAI 要求 `tool_calls` 后跟配对的 `tool` 消息）。

### `src/tui/ToolBlock.tsx`（新建）
**职责：** 渲染单个工具行（Claude Code 风格）。
**关键点：**
- `ToolBlockInfo { toolName, argsSummary, output?, isError?, elapsed?, loading? }`。
- 复用 ch03 装订线：`loading` → `<Box width={ICON_GUTTER_WIDTH}><Text color={theme.assistantBullet}>{ASSISTANT_BULLET}</Text></Box>` + `<Text>{toolName} {argsSummary}</Text>`。
- 结束态 → 前缀改用 `COMPLETION_ASTERISK`（成功，`theme.dim`）或 `✗`（失败，`theme.error`）；行文 `{icon} {toolName} {argsSummary} ({N}s)`；下方缩进一行 `theme.dim` 显示 output 截断（500 字符）。
- `formatArgs(args)` 优先取 `file_path` / `command` / `pattern`，截 80 字符。

### `src/tui/app.tsx`（扩展）
**职责：** 装配 `ToolRegistry` + `Agent`，在 `for await (ev of agent.run())` 里把 `AgentEvent` 翻译成展示消息并渲染。
**关键点：**
- 新增 `createToolRegistry(workDir)`：顺序注册 `ReadFile`、`WriteFile`、`EditFile`、`Bash`、`Glob`、`Grep`。
- 工具事件映射到 `ConversationMessage` 的扩展形态：工具行作为独立的展示消息插入消息列表（不污染 session 历史，session 历史只存 assistant 文本 + toolCalls/toolResults）。
- 收到 `tool_use` → 插入一条 `{ role: 'assistant', content: '', loading tool block info }` 展示消息；收到对应 `tool_result`（按 toolCallId）→ 更新该展示消息为结束态。
- 现有的 `sendMessage` 重构为：构造 `Agent`、`for await (ev of agent.run())` 消费事件；ch03 的思考状态机（`StatusIndicator`）、计时器、完成态动词逻辑保留并接到 `stream_text` / `thinking_text` / `tool_use` / `tool_result` 事件。

## 文件组织

```text
smcode/
├── src/
│   ├── tools/                         — 新建
│   │   ├── types.ts                   — Tool / ToolResult / ToolContext / SKIP_DIRS / strArg / intArg / boolArg / globToRegex
│   │   ├── registry.ts                — ToolRegistry，getToolsForOpenAI()
│   │   ├── descriptions.ts            — 6 个工具的 description 常量（给模型看）
│   │   ├── read-file.ts               — ReadFileTool
│   │   ├── write-file.ts              — WriteFileTool
│   │   ├── edit-file.ts               — EditFileTool
│   │   ├── bash.ts                    — BashTool + interpretExitCode
│   │   ├── glob.ts                    — GlobTool（手写 walk）
│   │   └── grep.ts                    — GrepTool（手写 walk）
│   ├── agent/                         — 新建
│   │   ├── events.ts                  — AgentEvent 联合类型
│   │   ├── agent.ts                   — Agent.run() AsyncGenerator（单轮闭环）
│   │   └── streaming-executor.ts      — StreamingExecutor.submit / collectResults
│   ├── provider/
│   │   ├── types.ts                   — 修改：ChatStreamChunk 增 tool_call；Provider.stream 增 tools 参数；新增 ToolCall
│   │   ├── openai.ts                  — 修改：注入 tools、流式解析 delta.tool_calls、回灌支持
│   │   └── factory.ts                 — 维持现状
│   ├── conversation/
│   │   ├── types.ts                   — 修改：ConversationMessage 增 toolCalls/toolResults；新增 ToolResultBlock
│   │   └── session.ts                 — 修改：addAssistantFull / addToolResults；getMessagesForModel 支持 tool_calls/tool 角色
│   ├── tui/
│   │   ├── app.tsx                    — 修改：装配 registry + Agent；事件循环映射展示消息 + 工具行
│   │   └── ToolBlock.tsx              — 新建：ToolBlock / formatArgs
│   └── index.tsx                      — 维持现状（registry 在 app.tsx 内部构造）
├── tests/                             — 新建（bun test，不进编译产物）
│   └── tools/
│       ├── registry.test.ts           — getToolsForOpenAI 长度 / 形态
│       ├── read-file.test.ts          — 存在 / 不存在 / 目录三情形
│       ├── write-file.test.ts         — 嵌套路径自动建目录
│       ├── edit-file.test.ts          — 0 / 1 / N / replace_all 四情形
│       ├── bash.test.ts               — echo / 超时 / grep 退出 1 不报错
│       ├── glob.test.ts               — **/*.ts 命中
│       └── grep.test.ts               — 关键字命中 / 上限截断
└── (package.json)                     — 修改：scripts.test 改为 "bun test"
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 工具调用循环放哪 | 新建 `src/agent/`，TUI 退化为渲染器 | 单轮闭环（stream → 工具执行 → stream 续答）的状态机不该塞进 React 组件；`AsyncGenerator<AgentEvent>` 让 TUI 用 `for await` 直接消费、可独立单测、不依赖 smink。 |
| `Agent.run` 的产物形式 | `AsyncGenerator<AgentEvent>` | TS 异步生成器天然契合「按事件驱动 UI」；与现有 `app.tsx` 的 `for await (chunk of stream)` 消费模式无缝衔接。 |
| 工具定义传哪一层 | `Provider.stream` 的 `request.tools` 字段 | OpenAI Chat Completions 在 per-request params 上挂 `tools`；让 provider 自身完成「OpenAI 形态包装」的翻译，注册中心只输出语义化 schema。 |
| 工具参数 Schema 生成 | 每个工具 `schema()` 手写返回 JSON Schema | 6 个固定工具手写最直白；OpenAI 兼容端点直接吃整个 `parameters`；无需 JSON Schema 反射库。 |
| 流式工具参数拼接 | `Map<number, { id, name, args }>` 按 `tc.index` 拼 | OpenAI Chat Completions 的 `delta.tool_calls` 按 index 区分多个并发调用、`function.arguments` 字符串被切成多段；用 index 拼接是最直接的 SDK 字段对应方式。 |
| Glob 实现 | 手写 `readdirSync` + `statSync` + `globToRegex`（替代 `Bun.Glob`） | 参考文档用 `Bun.Glob.scanSync`，但那是 **bun 运行时内置 API，Node.js 没有**（`Bun is not defined`）；smcode 业务代码跑在 Node（N6），不能引 bun 做运行时依赖。备选方案有 `glob`/`fast-glob` 第三方库，但 6 个固定工具仅需 `**` / `*` / `?` 三种基础通配，手写 `globToRegex`（~20 行）+ `walk` 递归即可覆盖，不值得为此新增运行时依赖；且 `walk` 能与 `GrepTool` 复用同一套目录遍历逻辑。`SKIP_DIRS` 共享集合避免重复定义；Windows 路径归一化为 `/` 保证 `[^/]` 判定跨平台一致。 |
| Grep 实现 | 手写 `readdirSync` + `statSync` + `new RegExp(pattern, 'i')` | 与 glob 共用 walk 逻辑；按行扫内容需手撸；目录跳过用 `SKIP_DIRS`。 |
| Bash 实现 | Node `execSync({ shell, timeout, maxBuffer })` 同步 | 同步阻塞在 `tool.execute` 这一 promise 里，对 smink 渲染线程没影响（Promise 在事件循环中 await，不阻塞 React 重渲染）；`timeout` 由 child_process 直接杀；Windows 下用 `cmd.exe`、其他用 `bash`。 |
| 退出码语义 | `interpretExitCode` 维护命令 → 阈值表 | `grep` / `diff` / `test` / `find` 退出 1 是「正常的没匹配 / 有差异 / 假」，盲目当 error 会误导模型；管道命令取最后一段 basename 判定。 |
| 工具失败的表达 | `Tool.execute` 永远 resolve `ToolResult`，不抛异常 | `StreamingExecutor` 再加一层 try/catch 兜底；F8 / N3 要求所有失败结构化回灌、程序不退；上层无需区分 throw / result。 |
| 工具结果在消息历史的形态 | `ConversationMessage.toolCalls?` + `ConversationMessage.toolResults?`，`role` 扩展 `'tool'` | OpenAI Chat Completions 的工具语义本就是 assistant 一回合可含多个 `tool_calls`、后续每个 `tool` 角色消息带 `tool_call_id`；可选字段保持向后兼容 ch01–ch03 的纯文本消息。 |
| 会话流式拼接位置 | 流式累计上移到 Agent/TUI，session 只存最终态（`addAssistantFull`） | 现有 `startAssistantResponse` + `appendToAssistant` 的逐块拼接耦合了展示与历史；Agent 产出完整 assistant 文本后一次性落库更清晰，TUI 侧仍可逐块渲染展示。 |
| UI 截断 vs 回灌截断 | 分两层：UI 取 `output.slice(0, 500)`；工具自身另有上限（read 2000 行 / bash 10MB / glob 1000 / grep 500） | 界面要省屏，模型要细节；工具自身上限已足够控制上下文体量，回灌时不再二次截断（保持结果完整供模型决策）。 |
| 续答请求是否带 tools | 带 | 续答带上 `tools` 更稳；本章靠「第二轮 stream 收到 tool_call 也不执行」收口单轮，不靠不传 tools。 |
| 空 arguments 归一 | `JSON.parse` 失败 fallback `{}` | OpenAI 兼容端点对无参工具可能发空字符串；强行 parse 会扔异常，fallback `{}` 让工具 `execute` 按缺省参数走默认错误处理（如 `file_path is required`）。 |
| 工具命名 | `ReadFile` / `WriteFile` / `EditFile` / `Bash` / `Glob` / `Grep` | PascalCase 与 Claude Code 习惯一致；OpenAI 函数命名规则（`[a-zA-Z0-9_-]+`）允许；TUI 工具行直接显示工具名。 |
| 工具行视觉 | 复用 ch03 装订线（`ICON_GUTTER_WIDTH`）与图标（`ASSISTANT_BULLET` / `COMPLETION_ASTERISK`） | 工具行与用户消息 `❯`、助手 `●`、完成态 `✻` 落在同一垂直列（AC10）；失败用 `✗`（`theme.error`）与 ch03 卡顿变红的错误色一致。 |
| 测试策略 | `bun test` 仅测工具层与 Agent | 系统已装 bun 1.3.14；TUI/Provider 涉及 smink 渲染与真实 API，靠端到端手测；package.json 的 `test` 脚本从占位改为 `bun test`。 |

## 编码规范

**编程语言：** TypeScript（strict 模式，`tsc --noEmit` 级类型检查由 `npm run build` 保证）

**适用的语言规范技能：** ts-lang-spec

开发阶段编写代码时，必须遵循 `ts-lang-spec` 技能中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。

**与现有代码一致的约定（从 ch01–ch03 源码归纳）：**
- 每个文件顶部带统一版权注释块（`Copyright © sumu. 2026-present...`，含 `File name` / `Author` / `Date` / `Version` / `Description`）。
- 公开类/函数/接口用 JSDoc 注释（`/** ... */`），参数与返回值标注 `@param` / `@returns`。
- 导入路径用 `.js` 后缀（`NodeNext` 模块解析要求），类型导入用 `import type`。
- 颜色/常量集中管理（`theme.ts` / `constants/figures.ts`），不在组件内硬编码。
- React 组件用 `memo` 包裹导出，props 定义为 `interface XxxProps`。
