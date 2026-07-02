# smcode 第 4 章：工具系统 Tasks

> 基于已批准的 spec.md + plan.md。业务源码以 `src/` 为根，编译为 `out/`（`npm run build` = `tsc`）；测试以 `tests/` 为根，用 `bun test` 跑（不进编译产物）。每步留绿：未触达的代码改动须保证 `npm run build`（`tsc`）通过、`bun test` 已有用例不回归。

> 模块解析约定（沿用 ch01–ch03）：`NodeNext` 模式，业务代码内部导入用 `.js` 后缀；类型导入用 `import type`。测试文件由 bun 直接执行 `.ts`，导入业务源码时也用 `.js` 后缀（bun 兼容 NodeNext 解析）。

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 新建 | `src/tools/types.ts` | `Tool` / `ToolResult` / `ToolContext` / `SKIP_DIRS` / `strArg` / `intArg` / `boolArg` / `globToRegex` / `matchGlob` |
| 新建 | `src/tools/registry.ts` | `ToolRegistry`，`register` / `get` / `listTools` / `getToolsForOpenAI` |
| 新建 | `src/tools/descriptions.ts` | 6 个工具的 description 常量（给模型看） |
| 新建 | `src/tools/read-file.ts` | `ReadFileTool` |
| 新建 | `src/tools/write-file.ts` | `WriteFileTool` |
| 新建 | `src/tools/edit-file.ts` | `EditFileTool` |
| 新建 | `src/tools/bash.ts` | `BashTool` + `interpretExitCode` |
| 新建 | `src/tools/glob.ts` | `GlobTool`（手写 `walk` + `globToRegex`） |
| 新建 | `src/tools/grep.ts` | `GrepTool`（手写 `walk`） |
| 新建 | `src/agent/events.ts` | `AgentEvent` 联合类型 |
| 新建 | `src/agent/streaming-executor.ts` | `StreamingExecutor.submit` / `collectResults` |
| 新建 | `src/agent/agent.ts` | `Agent.run()` AsyncGenerator（单轮闭环） |
| 修改 | `src/provider/types.ts` | `ChatStreamChunk` 增 `tool_call`；`Provider.stream` 增 `tools` 参数；新增 `ToolCall` |
| 修改 | `src/provider/openai.ts` | 注入 `params.tools`、流式解析 `delta.tool_calls`（按 index 拼）、续答带 tools |
| 修改 | `src/conversation/types.ts` | `ConversationMessage` 增 `toolCalls?` / `toolResults?` / `role` 增 `'tool'`；新增 `ToolResultBlock` |
| 修改 | `src/conversation/session.ts` | `addAssistantFull` / `addToolResults`；`getMessagesForModel` 支持 `tool_calls` / `tool` 角色 |
| 新建 | `src/tui/ToolBlock.tsx` | `ToolBlock` / `formatArgs` |
| 修改 | `src/tui/app.tsx` | 装配 `ToolRegistry` + `Agent`；`for await (ev of agent.run())` 映射展示消息 + 工具行 |
| 修改 | `package.json` | `scripts.test` 从占位改为 `bun test` |
| 新建 | `tests/tools/registry.test.ts` | 注册中心导出形态与按名查找 |
| 新建 | `tests/tools/read-file.test.ts` | 存在 / 不存在 / 目录三情形 |
| 新建 | `tests/tools/write-file.test.ts` | 嵌套路径自动建目录 |
| 新建 | `tests/tools/edit-file.test.ts` | 0 / 1 / N / replace_all 四情形 |
| 新建 | `tests/tools/bash.test.ts` | echo / 超时 / grep 退出 1 不报错 |
| 新建 | `tests/tools/glob.test.ts` | `**/*.ts` 命中 |
| 新建 | `tests/tools/grep.test.ts` | 关键字命中 / 上限截断 |

---

## T1: 工具类型与工具函数

**文件：** `src/tools/types.ts`
**依赖：** 无
**步骤：**
1. 顶部加统一版权注释块（沿用 ch01–ch03 格式：`Copyright © sumu. 2026-present...`，含 `File name` / `Author` / `Date` / `Version` / `Description`）。
2. 定义 `interface ToolResult { output: string; isError: boolean }`。
3. 定义 `interface ToolContext { workDir: string }`。
4. 定义 `interface Tool { readonly name: string; readonly description: string; schema(): Record<string, unknown>; execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> }`。
5. 导出 `SKIP_DIRS = new Set<string>(['.git','node_modules','__pycache__','.next','.nuxt','dist','build','.smcode','out','vendor','.venv','venv'])`。
6. 导出 `strArg(args, key, fallback = '')`：`typeof args[key] === 'string' ? args[key] : fallback`。
7. 导出 `intArg(args, key, fallback)`：取值；若为 `number` 直接用，若为数字字符串 `parseInt`，否则 `fallback`。
8. 导出 `boolArg(args, key, fallback = false)`：取值；`=== true` 为真，否则 fallback。
9. 导出 `globToRegex(pattern: string): RegExp`：逐字符扫描（`**`→`.*` 且吃后随 `/`、`*`→`[^/]*`、`?`→`[^/]`、正则元字符转义），头加 `^` 尾加 `$`。
10. 导出 `matchGlob(relPath: string, pattern: string): boolean`：`return globToRegex(pattern).test(relPath)`。

**验证：** `npm run build` 通过（`tsc` 无错误）。

---

## T2: 工具描述常量

**文件：** `src/tools/descriptions.ts`
**依赖：** T1
**步骤：**
1. 导出 6 个 `string` 常量：`BASH_DESCRIPTION` / `READ_FILE_DESCRIPTION` / `WRITE_FILE_DESCRIPTION` / `EDIT_FILE_DESCRIPTION` / `GLOB_DESCRIPTION` / `GREP_DESCRIPTION`。
2. 每个描述用「用途 + 注意事项」给模型看：
   - `READ_FILE_DESCRIPTION`：读取文件文本并带行号返回；优先用绝对路径；目录请改用 Glob。
   - `WRITE_FILE_DESCRIPTION`：覆盖写入文件；父目录不存在自动创建。
   - `EDIT_FILE_DESCRIPTION`：对原文片段做唯一匹配替换；多次匹配须加上下文或设 `replace_all`。
   - `BASH_DESCRIPTION`：在工作目录执行 shell 命令；不要用 `cat`/`head`/`tail`/`sed`（用 ReadFile）；破坏性 git 操作须谨慎。
   - `GLOB_DESCRIPTION`：按通配模式（`*` 单层、`**` 跨层）找文件名。
   - `GREP_DESCRIPTION`：按正则在文件内容中检索，返回 `file:line:content`。

**验证：** `npm run build` 通过。

---

## T3: ToolRegistry 骨架

**文件：** `src/tools/registry.ts`
**依赖：** T1
**步骤：**
1. `import type { Tool } from './types.js'`。
2. `class ToolRegistry`：私有 `private readonly _tools = new Map<string, Tool>()`。
3. `register(tool: Tool): void` → `this._tools.set(tool.name, tool)`。
4. `get(name: string): Tool | undefined`。
5. `listTools(): Tool[]` → `[...this._tools.values()]`。
6. `getToolsForOpenAI()`：遍历 `_tools.values()`，每个包成 `{ type: 'function' as const, function: { name: tool.name, description: tool.description, parameters: tool.schema() } }`，返回数组。

**验证：** `npm run build` 通过；T11 后用 `bun test tests/tools/registry.test.ts` 验形态。

---

## T4: ReadFile 工具

**文件：** `src/tools/read-file.ts`
**依赖：** T1, T2
**步骤：**
1. `import { existsSync, statSync, readFileSync } from 'node:fs'`；`import { strArg } from './types.js'`；`import { READ_FILE_DESCRIPTION } from './descriptions.js'`。
2. `export class ReadFileTool implements Tool`：`readonly name = 'ReadFile'`、`readonly description = READ_FILE_DESCRIPTION`。
3. `schema()` 返回 `{ type: 'object', properties: { file_path: { type: 'string', description: '...' }, offset: { type: 'integer', default: 0 }, limit: { type: 'integer', default: 2000 } }, required: ['file_path'] }`。
4. `async execute(args, ctx)`：
   - `filePath = strArg(args, 'file_path')`；空 → `{ output: 'Error: file_path is required', isError: true }`。
   - `!existsSync(filePath)` → `{ output: \`Error: file not found: ${filePath}\`, isError: true }`。
   - `statSync(filePath).isDirectory()` → `{ output: \`Error: ${filePath} is a directory. Use Glob to list files.\`, isError: true }`。
   - 读 `readFileSync(filePath, 'utf-8')`、`split('\n')`、`slice(offset, offset + limit)`。
   - `numbered = slice.map((line, i) => \`${offset + i + 1}\t${line}\`).join('\n')`。
   - 整体 try/catch：失败 → `{ output: \`Error reading file: ${msg}\`, isError: true }`。
   - 成功 → `{ output: numbered, isError: false }`。

**验证：** `npm run build` 通过；T11 后 `bun test tests/tools/read-file.test.ts`。

---

## T5: WriteFile 工具

**文件：** `src/tools/write-file.ts`
**依赖：** T1, T2
**步骤：**
1. `import { mkdirSync, writeFileSync } from 'node:fs'`；`import { dirname } from 'node:path'`；`import { strArg } from './types.js'`；`import { WRITE_FILE_DESCRIPTION } from './descriptions.js'`。
2. `export class WriteFileTool implements Tool`：`name = 'WriteFile'`、`description = WRITE_FILE_DESCRIPTION`。
3. `schema()`：`file_path` + `content` 均 `required`。
4. `async execute`：
   - 取 `filePath` / `content`；任一空 → 错误。
   - `mkdirSync(dirname(filePath), { recursive: true })`。
   - `writeFileSync(filePath, content, 'utf-8')`。
   - `lines = content.split('\n').length`；成功 → `{ output: \`File written: ${filePath} (${lines} lines)\`, isError: false }`。
   - try/catch 包错。

**验证：** `npm run build`；T11 后单测写嵌套路径 `tmp/a/b/c.txt` 验 `existsSync` + 内容。

---

## T6: EditFile 工具

**文件：** `src/tools/edit-file.ts`
**依赖：** T1, T2
**步骤：**
1. `import { readFileSync, writeFileSync } from 'node:fs'`；`import { strArg, boolArg } from './types.js'`；`import { EDIT_FILE_DESCRIPTION } from './descriptions.js'`。
2. `export class EditFileTool implements Tool`：`name = 'EditFile'`、`description = EDIT_FILE_DESCRIPTION`。
3. `schema()`：`file_path` / `old_string` / `new_string` required；`replace_all` 可选默认 false。
4. `async execute`：
   - 取三必填字段；任一空 → 错误。
   - `oldString === newString` → `{ output: 'Error: old_string equals new_string', isError: true }`。
   - 读 `content`（失败包错）。
   - `count = content.split(oldString).length - 1`。
   - `count === 0` → `Error: old_string not found in file`。
   - `!replaceAll && count > 1` → `Error: old_string found ${count} times in file. It must be unique. Add more surrounding context, or set replace_all to true.`。
   - 否则 `updated = replaceAll ? content.split(oldString).join(newString) : content.replace(oldString, newString)`；`writeFileSync`。
   - 成功 → `File edited: ${filePath}`（`replaceAll && count > 1` 时附 `(count replacements)`）。

**验证：** `npm run build`；T11 后单测覆盖 0/1/多/replace_all 四情形。

---

## T7: Bash 工具

**文件：** `src/tools/bash.ts`
**依赖：** T1, T2
**步骤：**
1. `import { execSync } from 'node:child_process'`；`import { strArg, intArg } from './types.js'`；`import { BASH_DESCRIPTION } from './descriptions.js'`。
2. `const MAX_TIMEOUT = 600`。
3. `const commandErrorThresholds = new Map<string, number>([['grep',2],['egrep',2],['fgrep',2],['rg',2],['diff',2],['test',2],['[',2],['find',2]])`。
4. `function interpretExitCode(command: string, exitCode: number | null): boolean`（返回是否视为错误）：
   - 取 `command.split('|').pop()?.trim() ?? ''`（管道取最后段）。
   - 按空格切 tokens；跳过形如 `VAR=value` 的前缀；取首个真命令 token。
   - basename 去路径前缀（`'/'` 与 `'\\'` 都切）。
   - 查表得 threshold；`exitCode !== null && exitCode >= threshold` 为 error；未命中表按 `exitCode !== 0` 判定。
5. `export class BashTool implements Tool`：`name = 'Bash'`、`description = BASH_DESCRIPTION`。
6. `schema()`：`command` required，`timeout`（integer，默认 120）可选。
7. `async execute`：
   - `command = strArg(args, 'command')`；空 → 错误。
   - `timeout = Math.min(intArg(args, 'timeout', 120), MAX_TIMEOUT)`。
   - `shell = process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : 'bash'`。
   - try `execSync(command, { shell, cwd: ctx.workDir, timeout: timeout * 1000, encoding: 'utf-8', stdio: ['pipe','pipe','pipe'], maxBuffer: 10 * 1024 * 1024 })`。
   - 成功 → `{ output: \`$ ${command}\n${stdout}(exit code 0)\`, isError: false }`。
   - catch `(e: any)`：`e.killed === true || e.signal === 'SIGTERM'` → 超时错误 `\`$ ${command}\nError: command timed out after ${timeout}s\``；否则拼 stdout + stderr + exit code，`isError = interpretExitCode(command, e.status ?? null)`。

**验证：** `npm run build`；T11 后单测 `echo hi` / 超时（`timeout:1` 跑 `sleep 5`）/ `grep nothing somefile` 退出 1 不报 error。

---

## T8: Glob 工具

**文件：** `src/tools/glob.ts`
**依赖：** T1, T2
**步骤：**
1. `import { readdirSync, statSync } from 'node:fs'`；`import { join, relative, sep } from 'node:path'`；`import { SKIP_DIRS, strArg, matchGlob } from './types.js'`；`import { GLOB_DESCRIPTION } from './descriptions.js'`。
2. `const MAX_GLOB = 1000`。
3. `function walk(dir, basePath, pattern, matches: string[])`：递归遍历（见 plan.md glob.ts 模块设计代码）：`readdirSync` try/catch 静默跳过；`matches.length >= MAX_GLOB` 提前 return；`SKIP_DIRS.has(entry)` 跳过；`rel = relative(basePath, full).split(sep).join('/')`；目录递归，文件 `matchGlob(rel, pattern)` 命中则 push。
4. `function tryMtime(fullPath): number | null`：`try { return statSync(fullPath).mtimeMs } catch { return null }`。
5. `export class GlobTool implements Tool`：`name = 'Glob'`、`description = GLOB_DESCRIPTION`。
6. `schema()`：`pattern` required，`path` 可选默认工作目录。
7. `async execute`：
   - `pattern = strArg(args, 'pattern')`；空 → 错误。
   - `basePath = strArg(args, 'path', ctx.workDir)`。
   - 起点 stat：文件 → 单文件判定；目录 → `walk`；不存在 → 错误。
   - 按 `tryMtime` 倒序（mtime 为 null 的 fallback `localeCompare`）。
   - 空 → `{ output: 'No files matched the pattern.', isError: false }`；非空 → `{ output: matches.join('\n'), isError: false }`。

**验证：** `npm run build`；T11 后单测 `{ pattern: '**/*.ts', path: <src 绝对路径> }` 命中 `tools/read-file.ts` 等。

---

## T9: Grep 工具

**文件：** `src/tools/grep.ts`
**依赖：** T1, T2
**步骤：**
1. `import { readdirSync, readFileSync, statSync } from 'node:fs'`；`import { join, relative, sep } from 'node:path'`；`import { SKIP_DIRS, strArg, globToRegex } from './types.js'`；`import { GREP_DESCRIPTION } from './descriptions.js'`。
2. `const MAX_RESULTS = 500`。
3. `function searchFile(filePath, regex, results: string[], relPath)`：`readFileSync(filePath,'utf-8').split('\n')`，逐行 `regex.test`，push `${relPath}:${i+1}:${line}`；try/catch 跳过二进制/不可读。
4. `function walk(dir, basePath, regex, results, includeRe)`：递归遍历；`results.length >= MAX_RESULTS` 早返回；`SKIP_DIRS.has(entry)` 跳过；目录递归；文件 `includeRe && !includeRe.test(relEntry)` 跳过，否则 `searchFile`。
5. `export class GrepTool implements Tool`：`name = 'Grep'`、`description = GREP_DESCRIPTION`。
6. `schema()`：`pattern` required（正则源串）、`path` 可选默认 `.`、`include` 可选（文件名 glob）。
7. `async execute`：
   - 取 `pattern`；空 → 错误。
   - `try { regex = new RegExp(pattern, 'i') } catch { return 错误 }`。
   - `include = strArg(args, 'include', '')`；`includeRe = include ? globToRegex(include) : null`。
   - `searchPath = strArg(args, 'path', ctx.workDir)`；起点 stat 为文件 → `searchFile`，目录 → `walk`。
   - 空 → `{ output: 'No matches found.', isError: false }`；非空 → `results.join('\n')`，若 `results.length >= MAX_RESULTS` 尾部加 `\n(results truncated at 500 matches)`。

**验证：** `npm run build`；T11 后单测搜已知关键字命中 + 上限截断提示。

---

## T10: Provider / Conversation 类型扩展

**文件：** `src/provider/types.ts`、`src/conversation/types.ts`
**依赖：** 无
**步骤：**
1. `src/provider/types.ts`：
   - 新增 `export interface ToolCall { id: string; name: string; arguments: Record<string, unknown> }`。
   - `ChatStreamChunk` 的 `type` 增 `'tool_call'`；新增可选字段 `toolCall?: ToolCall`。
   - `Provider.stream` 第一参数类型改为 `{ messages: ChatMessage[]; tools?: unknown[] }`。
2. `src/conversation/types.ts`：
   - `import type { ToolCall } from '../provider/types.js'`。
   - 新增 `export interface ToolResultBlock { toolCallId: string; content: string; isError: boolean }`。
   - `ConversationMessage.role` 扩展为 `'user' | 'assistant' | 'system' | 'tool'`。
   - `ConversationMessage` 增可选字段 `toolCalls?: ToolCall[]`、`toolResults?: ToolResultBlock[]`。

**验证：** `npm run build` 通过（旧调用点暂未传 `tools`，因第二参数可选能编译；`ChatMessage` 保持 `role`/`content` 不变，向后兼容）。

---

## T11: 工具单测

**文件：** `tests/tools/registry.test.ts` 等 7 个
**依赖：** T3–T9
**步骤：**
1. 先改 `package.json`：`scripts.test` 从 `"echo \"Error: no test specified\" && exit 1"` 改为 `"bun test"`。
2. `registry.test.ts`：注册 6 个工具后 `getToolsForOpenAI().length === 6`；每项形如 `{ type: 'function', function: { name, description, parameters } }`；`get('Bash')` 命中、`get('Nope')` 为 `undefined`。
3. `read-file.test.ts`：用 `fs.mkdtempSync` 造临时文件验存在 + 行号（`1\t...`）；不存在 / 目录两种错误断言 `isError === true`。
4. `write-file.test.ts`：临时目录下写嵌套 `a/b/c.txt`，断言 `existsSync` true、`readFileSync` 内容一致、输出含 `(N lines)`。
5. `edit-file.test.ts`：四情形（0 / 1 / N 不带 replace_all / N 带 replace_all）；断言 `output` 文案各异、`>1` 时含数字 N。
6. `bash.test.ts`：`echo hi` 输出含 `hi` + `(exit code 0)`；`{ command: 'sleep 5', timeout: 1 }` 触发超时返回含 `timed out` 且 `isError: true`；`grep nothing <unique-tmpfile>` 退出 1 不被标 error（`isError === false`）。
7. `glob.test.ts`：`{ pattern: '**/*.ts', path: <src 绝对路径> }` 命中 `tools/read-file.ts`。
8. `grep.test.ts`：`{ pattern: 'ReadFile', path: 'src/tools' }` 至少命中一条 `read-file.ts:N:`。

**验证：** `bun test` 全部通过。

---

## T12: OpenAIProvider 工具支持

**文件：** `src/provider/openai.ts`
**依赖：** T10
**步骤：**
1. `stream` 函数体内取 `request.tools`；非空且长度 > 0 时赋给 create 参数的 `tools` 字段。
2. 流循环对每个 `chunk.choices[0]?.delta` 处理：
   - `delta.reasoning_content ?? delta.reasoning` → `yield { type: 'thinking', delta }`（沿用现有兼容写法）。
   - `delta.content` → `yield { type: 'content', delta }`。
   - `delta.tool_calls`（数组）：用 `Map<number, { id: string; name: string; args: string }>` 按 `tc.index` 累积；首次见 index 时记 `tc.id` / `tc.function?.name`，后续 `tc.function?.arguments` 字符串拼接到 `args`。
3. `finish_reason` 到来时（`chunk.choices[0]?.finish_reason` 非空）：遍历 Map，每个 entry `try { JSON.parse(args) } catch { {} }` → `yield { type: 'tool_call', toolCall: { id, name, arguments } }`；清空 Map。
4. `chunk.usage` → `yield { type: 'usage', usage }`（沿用现有写法）。
5. 注意：单次 stream 内若没有工具调用，行为与 ch01–ch03 完全一致（`delta.tool_calls` 为 undefined 跳过）。

**验证：** `npm run build` 通过；启动 `npm start` 用现有 `.smcode/config.yaml`（deepseek 等）发一条纯文本，对话仍正常（回归验证）。

---

## T13: ConversationSession 扩展

**文件：** `src/conversation/session.ts`
**依赖：** T10
**步骤：**
1. 新增 `addAssistantFull(text: string, thinking: string, toolCalls: ToolCall[]): void`：push `{ role: 'assistant', content: text, thinking: thinking || undefined, toolCalls: toolCalls.length > 0 ? toolCalls : undefined }`。
2. 新增 `addToolResults(results: ToolResultBlock[]): void`：push `{ role: 'tool', content: '', toolResults: results }`。
3. 重写 `getMessagesForModel(): ChatMessage[]`（注意现有返回 `ChatMessage[]`，现需返回带 `tool_calls` 的扩展形态——把 `ChatMessage` 在 `provider/types.ts` 也扩展可选 `toolCalls?`，或新增 `getMessagesForOpenAI()` 返回 `any[]`；**推荐**：在 `ChatMessage` 增可选 `toolCalls?: ToolCall[]` 字段，OpenAI 序列化时识别）：
   - assistant 带 `toolCalls` 且 content 为空 → 仍保留（OpenAI 要求 tool_calls 后跟配对 tool 消息），序列化为 `{ role:'assistant', content: m.content || null, tool_calls: m.toolCalls.map(tc => ({ id: tc.id, type:'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments) }})) }`。
   - `role: 'tool'` → 每个 `toolResults` 项产出 `{ role: 'tool', tool_call_id, content }`。
   - 其余 user/assistant 文本沿用现有（过滤空 assistant 的规则要放宽：带 toolCalls 的不过滤）。
4. 保留现有 `startAssistantResponse` / `appendToAssistant` / `finalizeAssistant`（app.tsx 在 T17 重构前仍可能引用；T17 重构后若无人用再清理，但本章保留以降低风险）。

**验证：** `npm run build` 通过；可临时构造一个带 toolCalls 的 session，`getMessagesForModel()` 输出含 `tool_calls` 与 `role:'tool'`（T15 单测覆盖）。

---

## T14: AgentEvent + StreamingExecutor

**文件：** `src/agent/events.ts`、`src/agent/streaming-executor.ts`
**依赖：** T1, T3
**步骤：**
1. `events.ts`：`import type { ToolCall } from '../provider/types.js'`、`import type { ToolResult } from '../tools/types.js'`、`import type { TokenUsage } from '../provider/types.js'`。定义 `AgentEvent` 联合（7 个 type：`stream_text` / `thinking_text` / `tool_use` / `tool_result` / `usage` / `turn_complete` / `error`）。
2. `streaming-executor.ts`：
   - `import type { Tool, ToolResult, ToolContext, } from '../tools/types.js'`；`import type { ToolRegistry } from '../tools/registry.js'`；`import type { ToolCall } from '../provider/types.js'`。
   - `interface PendingCall { toolCall: ToolCall }`。
   - `class StreamingExecutor`：构造接 `registry: ToolRegistry` + `ctx: ToolContext`；私有 `pending: PendingCall[] = []`。
   - `submit(toolCall: ToolCall): void` → `this.pending.push({ toolCall })`。
   - `async collectResults()`：把 `pending` swap 到局部；`Promise.all` 跑每个 call：
     - `tool = registry.get(call.toolCall.name)`；未命中 → `{ toolCall, result: { output: \`Error: unknown tool '${call.toolCall.name}'\`, isError: true }, elapsed }`。
     - `try { result = await tool.execute(call.toolCall.arguments, ctx) } catch(e) { result = { output: \`Error executing ${name}: ${msg}\`, isError: true } }`。
     - `elapsed = (Date.now() - start) / 1000`。
     - 返回数组。

**验证：** `npm run build` 通过。

---

## T15: Agent.run（单轮闭环）

**文件：** `src/agent/agent.ts`
**依赖：** T11, T12, T13, T14
**步骤：**
1. `agent.ts`：
   - `import type { Provider, ToolCall } from '../provider/types.js'`；`import type { ToolRegistry } from '../tools/registry.js'`；`import type { ConversationSession } from '../conversation/session.js'`；`import type { ToolResultBlock } from '../conversation/types.js'`；`import { StreamingExecutor } from './streaming-executor.js'`；`import type { AgentEvent } from './events.js'`。
   - `interface AgentConfig { provider: Provider; registry: ToolRegistry; session: ConversationSession; workDir: string; abortSignal?: AbortSignal }`。
   - `class Agent { constructor(config); async *run(): AsyncGenerator<AgentEvent> }`。
2. `run()` 算法（plan.md「Run 算法」）：
   - `toolSchemas = registry.getToolsForOpenAI()`。
   - 第一轮：`for await (chunk of provider.stream({ messages: session.getMessagesForModel(), tools: toolSchemas }, abortSignal))`：`content`→累计 `fullText`+`yield stream_text`；`thinking`→累计 `thinking`+`yield thinking_text`；`tool_call`→`toolCalls.push`+`yield tool_use`；`usage`→`yield usage`。
   - `session.addAssistantFull(fullText, thinking, toolCalls)`。
   - 若 `toolCalls.length === 0` → `yield turn_complete; return`。
   - 否则执行工具：`executor = new StreamingExecutor(registry, { workDir })`；`for (tc of toolCalls) executor.submit(tc)`；`results = await executor.collectResults()`；每个 `yield tool_result`；收集 `ToolResultBlock[]` → `session.addToolResults(blocks)`。
   - 续答（单轮闭环）：第二轮 `for await (chunk of provider.stream({ messages: session.getMessagesForModel(), tools: toolSchemas }, abortSignal))`：仅累计 `fullText2` / `thinking2` 并 `yield`（**收到 `tool_call` 也不执行**，丢弃）。
   - `session.addAssistantFull(fullText2, thinking2, [])`。
   - `yield turn_complete; return`。
   - 整个 `run()` 包 try/catch：异常 → `yield { type: 'error', error }` 后 return（N3 兜底）。
3. （可选）单测 `tests/agent/agent.test.ts`：实现 `FakeProvider implements Provider`，可配置两次 stream 各吐什么 chunk；脚本 (a) 验单轮闭环（第一次吐 tool_call → 第二次应被调用但 tool_call 被丢弃，只产 turn_complete）；脚本 (b) 验纯文本（第一次无 tool_call → 只调一次 stream）。依赖 bun test。

**验证：** `npm run build` 通过；若写了 agent 单测则 `bun test tests/agent/agent.test.ts` 通过。

---

## T16: TUI 工具行渲染

**文件：** `src/tui/ToolBlock.tsx`
**依赖：** T15
**步骤：**
1. `import React, { memo } from 'react'`；`import { Box, Text } from '@smai-kit/smink'`；`import { ASSISTANT_BULLET, COMPLETION_ASTERISK, ICON_GUTTER_WIDTH } from './constants/figures.js'`；`import { theme } from './theme.js'`。
2. `export interface ToolBlockInfo { toolName: string; argsSummary: string; output?: string; isError?: boolean; elapsed?: number; loading?: boolean }`。
3. `export function formatArgs(args: Record<string, unknown>): string`：优先取 `command` / `file_path` / `pattern`，截 80 字符（超长加 `…`）；无则 `''`。
4. `function ToolBlockComponent({ toolName, argsSummary, output, isError, elapsed, loading }: ToolBlockInfo)`：
   - loading → `<Box flexDirection="row"><Box width={ICON_GUTTER_WIDTH} flexShrink={0}><Text color={theme.assistantBullet}>{ASSISTANT_BULLET}</Text></Box><Text>{toolName} {argsSummary}</Text></Box>`。
   - 结束态：`icon = isError ? '✗' : COMPLETION_ASTERISK`；`color = isError ? theme.error : theme.dim`；行 `{icon} {toolName} {argsSummary} ({elapsed}s)`；下方 `<Box paddingLeft={ICON_GUTTER_WIDTH}><Text color={theme.dim}>{output.slice(0, 500)}{output.length>500?'…':''}</Text></Box>`。
5. `export const ToolBlock = memo(ToolBlockComponent)`。

**验证：** `npm run build` 通过（无运行时渲染验证，T17 接入后整体验）。

---

## T17: App.tsx 装配 + 事件循环

**文件：** `src/tui/app.tsx`
**依赖：** T15, T16
**步骤：**
1. 顶部新增导入：`import { Agent } from '../agent/agent.js'`；`import { ToolRegistry } from '../tools/registry.js'`；`import { ReadFileTool } from '../tools/read-file.js'`（等 6 个工具）；`import { ToolBlock, formatArgs, type ToolBlockInfo } from './ToolBlock.js'`；`import type { ToolCall } from '../provider/types.js'`。
2. 新增 `function createToolRegistry(workDir: string): ToolRegistry`：顺序注册 `ReadFile`、`WriteFile`、`EditFile`、`Bash`、`Glob`、`Grep`（`workDir` 通过 `ToolContext` 传入，注册只登记实例）。
3. 在 `App` 组件内用 `useRef` 持有 `session`（沿用现有 `ConversationSession` 实例化方式）与 `registry`（`useMemo(() => createToolRegistry(cwd), [])`）。
4. 重构 `sendMessage`：移除现有直接 `for await (chunk of provider.stream(...))` 的逻辑，改为：
   - `session.addUserMessage(trimmed)`。
   - `const agent = new Agent({ provider, registry, session, workDir: cwd })`。
   - 在消息列表先 push 一条 user 展示消息 + 一条 loading assistant 占位（沿用现有 UI 流式渲染思路）。
   - `for await (const ev of agent.run())`：
     - `stream_text` → 追加到当前 assistant 展示消息 content。
     - `thinking_text` → 追加到 thinking。
     - `tool_use` → push 一条工具行展示消息（`{ kind: 'tool', toolCallId, toolBlock: { loading: true } }`）。
     - `tool_result` → 按 `toolCallId` 找回那条工具行，更新为结束态（`output`/`isError`/`elapsed`/`loading:false`）。
     - `usage` → 更新 `tokenUsage`。
     - `turn_complete` → 结束当前轮次（finalize assistant、切完成态动词、`setLoading(false)`）。
     - `error` → 追加错误文本到 assistant 展示消息，结束轮次。
5. 展示消息模型扩展：现有 `ConversationMessage` 用于 session 历史（给模型），TUI 展示用单独的本地 `DisplayMessage` 联合类型（`{ kind: 'user' | 'assistant', ... } | { kind: 'tool', toolCallId, toolBlock: ToolBlockInfo }`）——避免工具行污染 session 历史（session 只存 assistant 文本 + toolCalls/toolResults）。
6. 渲染：在现有消息 map 里，`kind === 'tool'` 时渲染 `<ToolBlock {...toolBlock} />`；其余沿用 `UserMessage` / `AssistantMessage`。
7. 保留 ch03 的思考状态机（`StatusIndicator`）、计时器、完成态动词逻辑，接到 `stream_text` / `thinking_text` 事件（`streamingSignal` 在这两个事件时置 true）。
8. 保留 `useInput`：Ctrl+C 退出、Enter 发送、ctrl+o 展开思考不变。

**验证：** `npm run build` 通过；`npm start` 启动正常进入对话，发一条纯文本仍能流式回复（回归）。

---

## T18: 全量验证与端到端冒烟

**文件：** 无（验证）
**依赖：** T1–T17
**步骤：**
1. `npm run build`（`tsc`）无错误；`bun test` 全部通过。
2. 用现有 `.smcode/config.yaml`（如 deepseek）跑：问「读 `docs/ch04/user.md` 并用一句话总结」→ 观察工具行 `● ReadFile docs/ch04/user.md` + 结束态 `✻ ReadFile ... (Ns)` + 缩进结果摘要 + 最终 markdown 答复。
3. 触发各类错误：读不存在文件、EditFile 匹配不到、Bash 非零退出 → 结构化错误回灌、工具行 `✗` 标记、程序不退出 → 再正常发一条对话继续。
4. 验证结果截断：构造/找一个较大文件让 ReadFile 不带 limit（观察 2000 行截断）；Grep 构造大量命中（观察 `(results truncated at 500 matches)`）。
5. 验证无回归：多 Provider 选择、思考过程展示（ctrl+o 展开）、token 统计、Claude Code 风格 TUI 均正常。

**验证：** 全部命令通过；端到端链路与错误恢复符合 spec AC1–AC13。

---

## 执行顺序

```text
T1 ──┬─ T2 ─┬─ T3 ──────────────────┐
     │      ├─ T4 ─┐                │
     │      ├─ T5 ─┤                │
     │      ├─ T6 ─┼─ T11 ──┐       │
     │      ├─ T7 ─┤        │       │
     │      ├─ T8 ─┤        │       │
     │      └─ T9 ─┘        │       │
     │                      │       │
     └─ T10 ──┬─ T12 ───────┤       │
              └─ T13 ───────┤       │
                             │       │
                           T14 ──┬───┘
                                 │
                  T11,T12,T13,T14 ─→ T15 ─→ T16 ─→ T17 ─→ T18
```
