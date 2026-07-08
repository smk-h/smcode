# MCP 客户端 Tasks

> 模块路径：`src/mcp/*.ts`、`src/tools/tool-search.ts`、`src/tools/registry.ts`、`src/tools/types.ts`、`src/tools/descriptions.ts`、`src/config/{loader,types}.ts`、`src/commands/{types,index}.ts`、`src/commands/status/status.ts`、`src/commands/mcp/*`、`src/tui/app.tsx`、`src/tui/app-hooks/use-mcp.ts`、`src/index.tsx`；运行时 Node.js + TypeScript；MCP 协议层 `@modelcontextprotocol/sdk`。

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 改   | `package.json` | 添加 `@modelcontextprotocol/sdk ^1.29.0` 依赖 |
| 改   | `src/config/types.ts` | 新增 `MCPServerConfig` 接口；`AppConfig` 加 `mcpServers?` 字段 |
| 改   | `src/config/loader.ts` | `loadConfig` 提取 `mcp_servers`；新增 `loadMcpServers` 三层合并 + `mergeMcpServers` + `parseMcpServers` |
| 改   | `src/tools/types.ts` | `Tool` 接口加 `deferred?` / `system?` 可选字段 |
| 改   | `src/tools/descriptions.ts` | 加 `TOOL_SEARCH_DESCRIPTION` 常量 |
| 改   | `src/tools/registry.ts` | 加 `_discovered` Set；`getToolsForOpenAI` 跳过 deferred 未激活；新增检索 API |
| 新建 | `src/tools/tool-search.ts` | `ToolSearchTool`（`system: true`、`category: 'read'`）；`select:` 精确激活 / 关键词检索 |
| 新建 | `src/mcp/client.ts` | `MCPClient` + `expandEnv` + `expandMap` + `MCPTool` + `AnyTransport` |
| 新建 | `src/mcp/manager.ts` | `MCPManager` + `ConnectResult`；串行 + 失败隔离 |
| 新建 | `src/mcp/tool-wrapper.ts` | `MCPToolWrapper` + `sanitizeName` |
| 改   | `src/commands/types.ts` | `CommandContext` 加 `mcpInfo` 字段 |
| 新建 | `src/commands/mcp/index.ts` | `/mcp` 命令元数据（`type: 'local'`） |
| 新建 | `src/commands/mcp/mcp.ts` | `/mcp` handler（懒加载） |
| 改   | `src/commands/index.ts` | `BUILTIN_COMMANDS` 追加 `mcp` |
| 改   | `src/commands/status/status.ts` | `lines` 加 MCP 概览行 |
| 新建 | `src/tui/app-hooks/use-mcp.ts` | `useMcp` Hook（封装 MCP 启动连接 + 注册 + 注入） |
| 改   | `src/tui/app.tsx` | `AppProps.mcpServers`；`createToolRegistry` 注册 `ToolSearchTool`；接入 `useMcp`；`commandContext.mcpInfo` |
| 改   | `src/index.tsx` | `loadMcpServers` 调用 + `<App mcpServers=...>` |

---

## T1: 安装 MCP SDK 依赖

**文件：** `package.json`
**依赖：** 无
**步骤：**
1. 在 `dependencies` 中加 `"@modelcontextprotocol/sdk": "^1.29.0"`。
2. `npm install` 拉依赖。
3. 确认 `node_modules/@modelcontextprotocol/sdk/dist/esm/client/` 下存在 `index.js`、`stdio.js`、`streamableHttp.js` 三个入口（版本不同路径可能是 `cjs` / `esm`，以实际为准）。
4. 写一个最小试编（临时文件，验证后删除）：
   ```ts
   import { Client } from '@modelcontextprotocol/sdk/client/index.js';
   import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
   import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
   const c = new Client({ name: 'smoke', version: '0.0.0' }, { capabilities: {} });
   const _: typeof StdioClientTransport | typeof StreamableHTTPClientTransport = StdioClientTransport;
   void c; void _;
   ```
   `npm run build`（tsc）通过。

**验证：** `npm install` 成功；`npm run build` 无错误；三个 transport 子模块可正常导入。

---

## T2: 配置类型定义

**文件：** `src/config/types.ts`
**依赖：** 无（可与 T1 并行）
**步骤：**
1. 新增 `MCPServerConfig` 接口（见 plan.md「核心数据结构」），字段：`name`（必填 string）、`command?`、`args?: string[]`、`url?`、`headers?: Record<string, string>`、`env?: Record<string, string>`。每个字段带 JSDoc 中文注释。
2. 在 `AppConfig` 接口中加 `mcpServers?: MCPServerConfig[]`（可选，缺失视为空数组）。
3. 在接口上方加块注释说明：YAML 里用 snake_case `mcp_servers`，loader 解析时转成 camelCase。

**验证：** `npm run build` 通过；`MCPServerConfig` 与 `AppConfig` 类型可被 loader 正确引用。

---

## T3: 配置加载与三层合并

**文件：** `src/config/loader.ts`
**依赖：** T2
**步骤：**
1. 新增 `parseMcpServers(record: Record<string, unknown>, filePath: string): MCPServerConfig[] | undefined`：
   - 取 `record['mcp_servers']`（snake_case）；为 `undefined` → 返回 `undefined`。
   - 不是数组 → 抛 `ConfigError('mcp_servers 必须是数组', filePath)`。
   - 遍历每项：必须是对象、必须有 `name` 字符串字段；否则抛 `ConfigError('mcp_servers 每项必须有 name 字段', filePath)`。
   - 映射为 `MCPServerConfig[]`（透传 `command` / `args` / `url` / `headers` / `env`）。**不做** command/url 二选一校验（留到连接阶段）。
2. 在 `loadConfig` 中调用：解析后 `const mcpServers = parseMcpServers(record, filePath);`，把非 `undefined` 的值加入返回的 `AppConfig`（两个返回分支——providers 与 legacyProvider——都要处理）。
3. 新增 `mergeMcpServers(base: MCPServerConfig[], override: MCPServerConfig[]): MCPServerConfig[]`：
   - `const byName = new Map<string, number>();` 索引 base 数组。
   - 遍历 override：`byName.has(name)` → `result[idx] = item`（完整覆盖）；否则 `result.push(item)` 并 `byName.set(name, result.length - 1)`。
4. 新增 `loadMcpServers(filePath?: string): MCPServerConfig[]`：
   - 若 `filePath` 显式传入（用户用 `--config`）：读取该文件的 `mcpServers ?? []`，直接返回（单文件，不合并）。
   - 否则三层候选：`path.join(os.homedir(), '.smcode', 'config.yaml')` → `path.join(process.cwd(), '.smcode', 'config.yaml')` → `path.join(process.cwd(), '.smcode', 'config.local.yaml')`。
   - 每层 `existsSync` 跳过缺失；存在则 `loadConfig(p).mcpServers ?? []`。
   - 用 `mergeMcpServers` 依次累积合并。
   - 三层都不存在 → 返回 `[]`（不抛错）。
5. 顶部 `import { existsSync } from 'node:fs'; import * as path from 'node:path'; import * as os from 'node:os';`。

**验证：** 新增 `tests/config/mcp-servers.test.ts`（或并入既有 config 测试目录）：
- 仅用户层存在 → 返回用户层的 mcpServers；
- 仅项目层存在 → 返回项目层的；
- 三层都有同名 server → 最终值来自最后存在的那层（本地覆盖 > 项目级 > 用户级）；
- 三层都不存在 → 返回 `[]`；
- `mergeMcpServers` 对同名完整覆盖、新名追加；
- `parseMcpServers` 对非数组 / 缺 name 抛 ConfigError。

---

## T4: Tool 接口扩展

**文件：** `src/tools/types.ts`
**依赖：** 无（可与 T2/T3 并行）
**步骤：**
1. 在 `Tool` 接口的 `category` 字段后加：
   ```ts
   /** ch16：是否延迟加载（默认不进系统提示词，激活后才可见）。内置工具不设此字段 */
   readonly deferred?: boolean;
   /** ch16：是否系统内置工具（用于 ToolSearch 过滤，避免检索到自身）。内置工具可显式标记 */
   readonly system?: boolean;
   ```
2. 两字段均带 JSDoc 注释说明语义与向后兼容性。

**验证：** `npm run build` 通过；既有 7 个内置工具不声明这两字段，行为不变（`getToolsForOpenAI` 当前实现不变，T5 才改）。

---

## T5: ToolRegistry 延迟加载与检索 API

**文件：** `src/tools/registry.ts`
**依赖：** T4
**步骤：**
1. 加私有字段 `private readonly _discovered: Set<string> = new Set();`，带注释说明用途。
2. 改造 `getToolsForOpenAI()`：在 `.map` 前加 `.filter`——
   ```ts
   return [...this._tools.values()]
     .filter((tool) => !(tool.deferred === true && !this._discovered.has(tool.name)))
     .map((tool) => ({ type: 'function' as const, function: { name: tool.name, description: tool.description, parameters: tool.schema() } }));
   ```
3. 新增 6 个公共方法（每个带 JSDoc）：
   - `getDeferredToolNames(): string[]` → `[...this._tools.values()].filter(t => t.deferred === true).map(t => t.name)`。
   - `getDeferredTools(): Tool[]` → `[...this._tools.values()].filter(t => t.deferred === true)`。
   - `searchDeferred(query: string, maxResults = 5): Tool[]`：`const q = query.toLowerCase();` 遍历 `_tools.values()`，条件 `t.deferred === true && !this._discovered.has(t.name) && (t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q))`，最多 `maxResults` 条。
   - `findDeferredByNames(names: string[]): Tool[]`：`names.map(n => this._tools.get(n)).filter((t): t is Tool => t !== undefined && t.deferred === true)`。
   - `markDiscovered(name: string): void` → `this._discovered.add(name)`。
   - `isDiscovered(name: string): boolean` → `this._discovered.has(name)`。

**验证：** 新增 `tests/tools/registry-deferred.test.ts`：
- 注册一个 `deferred: true` 的假工具 → `getToolsForOpenAI()` 不含它；`listTools()` 含它；
- `markDiscovered(name)` 后 `getToolsForOpenAI()` 含它；
- 注册一个普通工具（无 deferred）→ 始终出现在 `getToolsForOpenAI()`；
- `searchDeferred("hub")` 返回名/描述含 "hub" 的 deferred 工具，且**不**包含已 discovered 的；
- `findDeferredByNames(["a", "b"])` 过滤掉非 deferred 与不存在的名字；
- `getDeferredToolNames()` 与 `getDeferredTools()` 一致。

---

## T6: ToolSearch 工具

**文件：** `src/tools/descriptions.ts`、`src/tools/tool-search.ts`
**依赖：** T4、T5
**步骤：**
1. 在 `descriptions.ts` 加 `export const TOOL_SEARCH_DESCRIPTION = '搜索并按需加载延迟注册的工具（如 MCP 工具）。支持关键词检索或 "select:工具名1,工具名2" 精确激活。';`（中文，符合 smcode 描述风格）。
2. 新建 `src/tools/tool-search.ts`：
   - 标准文件头注释块。
   - import：`import type { Tool, ToolResult, ToolContext } from './types.js';`、`import { strArg, intArg } from './types.js';`、`import type { ToolRegistry } from './registry.js';`、`import { TOOL_SEARCH_DESCRIPTION } from './descriptions.js';`。
   - 类 `ToolSearchTool implements Tool`：
     - `public readonly name = 'ToolSearch';`
     - `public readonly description = TOOL_SEARCH_DESCRIPTION;`
     - `public readonly category = 'read' as const;`
     - `public readonly system = true;`
     - 私有 `constructor(private readonly _registry: ToolRegistry) {}`（或 `private readonly _registry;` + 构造函数赋值）。
     - `schema()`：返回 `{ type: 'object', properties: { query: { type: 'string', description: '...' }, max_results: { type: 'integer', default: 5, description: '...' } }, required: ['query'] }`。
     - `async execute(args, _ctx)`：
       ```ts
       const query = strArg(args, 'query');
       const maxResults = intArg(args, 'max_results', 5);
       if (query === '') return { output: 'Error: query is required', isError: true };
       if (query.startsWith('select:')) {
         const names = query.slice(7).split(',').map(n => n.trim()).filter(n => n !== '');
         const tools = this._registry.findDeferredByNames(names);
         if (tools.length === 0) {
           return { output: `No deferred tools found matching: ${names.join(', ')}`, isError: false };
         }
         for (const t of tools) this._registry.markDiscovered(t.name);
         const schemas = tools.map(t => JSON.stringify({ name: t.name, description: t.description, input_schema: t.schema() }, null, 2));
         return { output: schemas.join('\n\n'), isError: false };
       }
       const tools = this._registry.searchDeferred(query, maxResults);
       if (tools.length === 0) return { output: 'No deferred tools matched the query.', isError: false };
       const lines = tools.map(t => `- ${t.name}: ${t.description.slice(0, 100)}`);
       return { output: lines.join('\n'), isError: false };
       ```
3. 在 `registry.ts` 的 `createToolRegistry()` 中加 `registry.register(new ToolSearchTool(registry));`（放在 ExitPlanModeTool 之后）。

**验证：** 新增 `tests/tools/tool-search.test.ts`：
- 空 query → `{ output: 'Error: query is required', isError: true }`；
- 关键词命中 deferred 工具 → 输出含 `- <name>: <desc>` 行 + `isDiscovered` 仍为 false；
- `select:name1,name2` → 返回 schema JSON 串 + `isDiscovered(name1) === true`；
- `select:not-exist` → 返回 `No deferred tools found matching: not-exist`，`isError: false`；
- 关键词无命中 → `No deferred tools matched the query.`。

---

## T7: MCP 客户端（MCPClient）

**文件：** `src/mcp/client.ts`
**依赖：** T1、T2
**步骤：**
1. 标准文件头注释块。
2. import：
   ```ts
   import { Client } from '@modelcontextprotocol/sdk/client/index.js';
   import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
   import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
   import type { MCPServerConfig } from '../config/types.js';
   ```
3. 导出 `MCPTool` 接口、`AnyTransport` 联合类型。
4. 导出 `expandEnv(value: string): string`：正则 `/\$\{(\w+)\}|\$(\w+)/g`，回调 `process.env[m[1] ?? m[2]] ?? ''`。
5. 私有辅助 `expandMap(record?: Record<string, string>): Record<string, string>`：`record` 为空返回 `{}`；否则 `{ ...record }` 后遍历值调 `expandEnv`。
6. `MCPClient` 类：
   - 字段：`public readonly name: string;`（来自 `config.name`）、`private readonly _config: MCPServerConfig;`、`private _client: Client | null = null;`、`private _transport: AnyTransport | null = null;`。
   - `constructor(config: MCPServerConfig)`：`this.name = config.name; this._config = config;`。
   - `async connect(): Promise<void>`：
     - 有 `this._config.command`：`const env = { ...process.env, ...expandMap(this._config.env) };` → `this._transport = new StdioClientTransport({ command: this._config.command, args: this._config.args ?? [], env, stderr: 'pipe' });`
     - 否则有 `this._config.url`：先 `new URL(this._config.url)`（捕获异常包装成 `Error("MCP server '<name>': invalid url '<url>'")`）；`const headers = expandMap(this._config.headers);` → `this._transport = new StreamableHTTPClientTransport(url, { requestInit: { headers } });`
     - 否则抛 `Error("MCP server '<name>': needs either 'command' (stdio) or 'url' (http)")`。
     - `this._client = new Client({ name: 'smcode', version: '0.0.0' }, { capabilities: {} });`
     - `await this._client.connect(this._transport);`
   - `getInstructions(): string`：`return this._client?.getInstructions() ?? '';`
   - `async listTools(): Promise<MCPTool[]>`：未连接（`this._client === null`）抛 `Error('MCP client not connected')`；`const result = await this._client.listTools();` → `return result.tools.map(t => ({ name: t.name, description: t.description ?? '', inputSchema: (t.inputSchema as Record<string, unknown>) ?? {} }));`
   - `async callTool(name: string, args: Record<string, unknown>): Promise<string>`：未连接抛错；`const result = await this._client.callTool({ name, arguments: args });`；`const content = (result as { content?: unknown }).content;` 若非数组或为空 → `return JSON.stringify(result);`；否则 `return (content as Array<{ type: string; text?: string }>).map(c => c.type === 'text' ? (c.text ?? '') : JSON.stringify(c)).join('\n');`
   - `async disconnect(): Promise<void>`：`try { await this._client?.close(); } catch { /* 吞掉 */ }`；`this._client = null; this._transport = null;`

**验证：**
- `npm run build` 无错误；
- 单测 `tests/mcp/client.test.ts`：
  - `expandEnv('${HOME}')` 与 `expandEnv('$HOME')` 都返回 `process.env.HOME`；未定义变量返回 `''`；
  - `expandMap({ A: '${X}', B: 'literal' })` 在 `X=1` 时为 `{ A: '1', B: 'literal' }`；
  - 构造 `new MCPClient({ name: 'x' })`（无 command 也无 url）→ `connect()` reject 且 message 含 `needs either 'command'`；
  - 构造 `new MCPClient({ name: 'x', url: 'not-a-url' })` → `connect()` reject 且 message 含 `invalid url`；
  - 未连接时 `listTools()` / `callTool()` 抛 `'MCP client not connected'`。
- （可选烟雾）用 `npx -y @modelcontextprotocol/server-everything` 起 stdio server，断言 `connect` + `listTools` 返回非空数组；`callTool` 返回字符串。

---

## T8: 连接管理器（MCPManager）

**文件：** `src/mcp/manager.ts`
**依赖：** T7
**步骤：**
1. 标准文件头注释块。
2. import：`import type { MCPServerConfig } from '../config/types.js';`、`import { MCPClient } from './client.js';`、`import type { MCPTool } from './client.js';`。
3. 导出 `ConnectResult` 接口（`tools` / `servers` / `errors` / `instructions` 四个数组，字段见 plan.md）。
4. `MCPManager` 类：
   - 私有 `private readonly _clients: Map<string, MCPClient> = new Map();`。
   - `async connectAll(configs: MCPServerConfig[]): Promise<ConnectResult>`：
     ```ts
     const result: ConnectResult = { tools: [], servers: [], errors: [], instructions: [] };
     for (const cfg of configs) {
       const client = new MCPClient(cfg);
       try {
         await client.connect();
         this._clients.set(cfg.name, client);
         result.servers.push(cfg.name);
         const tools = await client.listTools();
         for (const tool of tools) result.tools.push({ serverName: cfg.name, tool });
         const instr = client.getInstructions();
         if (instr !== '') result.instructions.push({ serverName: cfg.name, text: instr });
       } catch (err) {
         result.errors.push({ serverName: cfg.name, error: (err as Error).message });
       }
     }
     return result;
     ```
   - `getClient(name: string): MCPClient | undefined` → `return this._clients.get(name);`。
   - `async disconnectAll(): Promise<void>` → `for (const c of this._clients.values()) await c.disconnect(); this._clients.clear();`。

**验证：** 单测 `tests/mcp/manager.test.ts`：
- 构造两个 stub 配置：一个 `command: 'no-such-binary-xyz'`、一个可用的（用真实 server-everything 或 mock MCPClient）→ `connectAll` 返回 `errors.length === 1 && tools.length > 0`（若用真实 server）；
- 用 `as unknown as` 替换 `MCPClient` 的 `connect` 为 reject → 进 errors；
- `disconnectAll()` 后 `getClient('any')` 返回 `undefined`。

---

## T9: 工具包装（MCPToolWrapper）

**文件：** `src/mcp/tool-wrapper.ts`
**依赖：** T4、T7
**步骤：**
1. 标准文件头注释块。
2. import：`import type { Tool, ToolResult, ToolContext } from '../tools/types.js';`、`import type { MCPClient, MCPTool } from './client.js';`。
3. 导出 `sanitizeName(serverName: string, toolName: string): string`：
   ```ts
   const clean = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, '_');
   return `mcp__${clean(serverName)}__${clean(toolName)}`;
   ```
4. `MCPToolWrapper implements Tool`：
   - 字段：`public readonly name: string;`（`sanitizeName` 结果）、`public readonly description: string;`、`public readonly category = 'command' as const;`、`public readonly deferred = true;`、`private readonly _client: MCPClient;`、`private readonly _originalName: string;`（远端原始名）、`private readonly _inputSchema: Record<string, unknown>;`。
   - `constructor(client: MCPClient, serverName: string, tool: MCPTool)`：`this._client = client; this._originalName = tool.name; this.name = sanitizeName(serverName, tool.name); this.description = tool.description; this._inputSchema = tool.inputSchema;`。
   - `schema(): Record<string, unknown>` → `return this._inputSchema;`（透传远端原始 schema）。
   - `async execute(args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult>`：
     ```ts
     try {
       const output = await this._client.callTool(this._originalName, args);
       return { output, isError: false };
     } catch (err) {
       return { output: 'MCP tool error: ' + (err as Error).message, isError: true };
     }
     ```

**验证：** 单测 `tests/mcp/tool-wrapper.test.ts`：
- `sanitizeName('git.hub', 'create.issue')` → `'mcp__git_hub__create_issue'`；
- `sanitizeName('a-b', 'c_d')` → `'mcp__a-b__c_d'`（合法字符不变形）；
- 构造一个 `MCPTool { name: 'create.issue', description: '...', inputSchema: {...} }` + 一个 stub `MCPClient`（手写假对象 `{ callTool: async () => 'result-text' }`）→ `wrapper.name` 为 `'mcp__<server>__create_issue'`；`execute({ title: 'x' }, ctx)` 返回 `{ output: 'result-text', isError: false }`；
- stub 的 `callTool` 改为 `async () => { throw new Error('boom'); }` → `execute` 返回 `{ output: /^MCP tool error: boom$/, isError: true }`；
- `wrapper.schema()` 严格等于传入的 `inputSchema`（透传不裁剪）。

---

## T10: useMcp Hook

**文件：** `src/tui/app-hooks/use-mcp.ts`
**依赖：** T8、T9
**步骤：**
1. 标准文件头注释块。
2. import：`import { useEffect, useRef, useState } from 'react';`、`import type { MCPServerConfig } from '../../config/types.js';`、`import type { ToolRegistry } from '../../tools/registry.js';`、`import { MCPManager } from '../../mcp/manager.js';`、`import { MCPToolWrapper } from '../../mcp/tool-wrapper.js';`、`import type { ConversationSession } from '../../conversation/session.js';`。
3. 定义 `McpInfo` 与 `McpToolEntry` 类型：
   ```ts
   /** 一条 MCP 工具摘要（/mcp 命令展示用，仅保留可读字段） */
   export interface McpToolEntry {
     serverName: string;
     /** 远端原始工具名（未净化的，对用户最友好） */
     name: string;
     description: string;
   }
   /** MCP 概览信息（供 /mcp、/status 命令读取） */
   export interface McpInfo {
     servers: string[];
     toolCount: number;
     /** 工具清单（按发现顺序，/mcp 命令按 server 分组展示） */
     tools: McpToolEntry[];
   }
   ```
4. 定义 `UseMcpParams` 接口：`{ registry: ToolRegistry; session: ConversationSession; mcpServers: MCPServerConfig[]; }`。
5. 导出 `useMcp({ registry, session, mcpServers }: UseMcpParams): { mcpInfo: McpInfo | null }`：
   ```ts
   const managerRef = useRef<MCPManager | null>(null);
   const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);

   useEffect(() => {
     if (mcpServers.length === 0) return;
     const mgr = new MCPManager();
     managerRef.current = mgr;
     let cancelled = false;
     mgr.connectAll(mcpServers).then((result) => {
       if (cancelled) return;
       for (const { serverName, tool } of result.tools) {
         const client = mgr.getClient(serverName);
         if (client) registry.register(new MCPToolWrapper(client, serverName, tool));
       }
       if (result.errors.length > 0) {
         session.addSystemReminder(
           `MCP errors: ${result.errors.map((e) => `${e.serverName}: ${e.error}`).join('; ')}`,
         );
       }
      if (result.servers.length > 0) {
        setMcpInfo({
          servers: result.servers,
          toolCount: result.tools.length,
          // 把 ConnectResult.tools 透传成可读的 McpToolEntry[]
          // （丢弃 inputSchema，只留 serverName / name / description）
          tools: result.tools.map(({ serverName, tool }) => ({
            serverName,
            name: tool.name,
            description: tool.description,
          })),
        });
      }
       for (const { serverName, text } of result.instructions) {
         session.addSystemReminder(`# MCP Server: ${serverName}\n${text}`);
       }
     });
     return () => { cancelled = true; };
   }, [mcpServers, registry, session]);

   return { mcpInfo };
   ```
   - 注意 `cancelled` 标志：React 严格模式下 useEffect 会跑两次，避免重复注册 / 重复注入。registry 的 `register` 是幂等的（Map.set 覆盖同名），但 `addSystemReminder` 不是幂等的，必须用 cancelled 守卫。

**验证：** `npm run build` 无错误；`mcpServers` 为空数组时 Hook 不触发连接（`useEffect` 早 return）。

---

## T11: CommandContext 扩展 + /mcp 命令 + /status 行

**文件：** `src/commands/types.ts`、`src/commands/mcp/index.ts`、`src/commands/mcp/mcp.ts`、`src/commands/index.ts`、`src/commands/status/status.ts`
**依赖：** 无（可与 T10 并行，但 status handler 需先有字段定义）
**步骤：**
1. `src/commands/types.ts` 的 `CommandContext` 加：
   ```ts
   /** ch16：MCP 概览（/mcp、/status 用），无连接时为 null */
   mcpInfo:
     | {
         servers: string[];
         toolCount: number;
         /** 工具清单（/mcp 分组展示用；旧调用方可不填，命令层兜底为空） */
         tools?: { serverName: string; name: string; description: string }[];
       }
     | null;
   ```
   > `tools` 设为**可选**——`/status` 只读 `servers.length` + `toolCount`，不填也能用；`/mcp` handler 读 `info.tools ?? []` 兜底。
2. 新建 `src/commands/mcp/index.ts`（元数据）：
   ```ts
   import type { SlashCommand } from '../types.js';
   const mcp: SlashCommand = {
     type: 'local',
     name: 'mcp',
     description: '查看已连接的 MCP server 与各 server 提供的工具',
     load: () => import('./mcp.js').then((m) => ({ handler: m.handler })),
   };
   export default mcp;
   ```
3. 新建 `src/commands/mcp/mcp.ts`（handler，懒加载）：
   - 标准文件头注释块。
   - `import type { LocalCommandHandler } from '../types.js';`
   - 定义描述摘要常量与辅助函数：
     ```ts
     /** 描述压成一行后的最大保留长度（超长截断加省略号） */
     const DESC_MAX_WIDTH = 80;
     /**
      * 把远端工具的多行/多段落 description 压成单行摘要
      * MCP server（如 context7）常把使用说明写成多段带换行的长文本，
      * 直接拼进列表会刷屏。折叠空白为单空格取首段，再按 DESC_MAX_WIDTH 截断。
      */
     function summarizeDescription(raw: string): string {
       const collapsed = raw.trim().replace(/\s+/g, ' ');
       if (collapsed === '') return '';
       if (collapsed.length <= DESC_MAX_WIDTH) return collapsed;
       return collapsed.slice(0, DESC_MAX_WIDTH - 1) + '…';
     }
     ```
   - `export const handler: LocalCommandHandler = (ctx) => { ... }`：
     - `const info = ctx.mcpInfo;`
     - `info === null || info.servers.length === 0` → 返回 `'未连接任何 MCP server'`；
     - 否则**按 server 分组展开工具**：
       ```ts
       const lines = [`MCP servers (${info.servers.length}):`];
       const tools = info.tools ?? [];
       for (const serverName of info.servers) {
         lines.push(`  · ${serverName}`);
         for (const tool of tools.filter((t) => t.serverName === serverName)) {
           const desc = summarizeDescription(tool.description);
           lines.push(desc !== '' ? `      - ${tool.name} — ${desc}` : `      - ${tool.name}`);
         }
       }
       lines.push(`工具总数: ${info.toolCount}`);
       return lines.join('\n');
       ```
     - `tools` 缺省时外层循环只 push server 名，内层 filter 为空，退化为只显示 server 名 + 总数（向后兼容）。
4. `src/commands/index.ts`：在 `BUILTIN_COMMANDS` 数组追加 `mcp`（import + 加入数组，放 `models` 之后）。
5. `src/commands/status/status.ts`：在 `lines` 数组追加一行（**不**展开工具清单，保持单行紧凑）：
   ```ts
   `MCP: ${ctx.mcpInfo ? ctx.mcpInfo.servers.length : 0} server(s), ${ctx.mcpInfo ? ctx.mcpInfo.toolCount : 0} tool(s)`,
   ```

**验证：** `npm run build` 无错误；`/mcp` 在 `mcpInfo === null` 时返回 `'未连接任何 MCP server'`；`/mcp` 在 `tools` 缺省时退化为只显示 server 名 + 总数；`/mcp` 在透传 `tools` 时按 server 分组展示工具名 + 单行描述摘要（多行长描述被折叠截断）；`/status` 输出含单行 `MCP:` 概览（不展开工具清单）。

---

## T12: TUI 接线（app.tsx + index.tsx）

**文件：** `src/tui/app.tsx`、`src/index.tsx`
**依赖：** T3、T10、T11
**步骤：**
1. `src/tui/app.tsx`：
   - `AppProps` 加 `mcpServers: MCPServerConfig[];`（import 类型）。
   - 在组件内调用 `const mcp = useMcp({ registry, session, mcpServers });`（放在 `session` 创建之后、`commandContext` 之前）。
   - `commandContext` 的 useMemo 中加 `mcpInfo: mcp.mcpInfo`，并把 `mcp.mcpInfo` 加入依赖数组。
2. `src/index.tsx`：
   - import `loadMcpServers` from `./config/loader.js`。
   - 在 `main()` 中：若 `configPath !== DEFAULT_CONFIG_PATH`（用户用了 `--config`）→ `const mcpServers = config.mcpServers ?? [];`；否则 `const mcpServers = loadMcpServers();`。
   - `<App>` 加 `mcpServers={mcpServers}` prop。
3. 运行一次 `npm run build` 确认全部接线无误。

**验证：** `npm run build` 无错误；`npm test` 不退化（既有用例全过）；`node bin/smcode.js` 在无 `mcp_servers` 配置时正常进 chat。

---

## T13: 端到端实跑

**文件：** —
**依赖：** T1–T12
**步骤：**
1. 在 `.smcode/config.yaml`（或 `.smcode/config.local.yaml`）追加：
   ```yaml
   mcp_servers:
     - name: everything
       command: npx
       args: ["-y", "@modelcontextprotocol/server-everything"]
   ```
2. `node bin/smcode.js` 启动：
   - chat 第一屏没有 `MCP errors:` 消息；
   - `/status` 输出含 `MCP: 1 server(s), N tool(s)`；
   - `/mcp` 输出 `MCP servers (1):` + `  · everything` + 每个 server 下分组列出工具名（附单行描述摘要）+ 末行 `工具总数: N`；
   - 输入 `请用 ToolSearch 查 echo 工具并调用它`：模型应先发起 `ToolSearch(query="echo")` → 拿到列表 → `ToolSearch(query="select:mcp__everything__echo")` → 拿到 schema → 下一轮发起 tool_call → 拿到 echo 结果回灌。
3. 把 `command: "npx"` 改成 `command: "no-such-binary"` 再起一次：chat 第一屏出现 system 消息 `MCP errors: everything: ...`，其它功能正常；`/mcp` 输出 `未连接任何 MCP server`。
4. 配两个 server（一个 stdio 一个不存在）：成功 server 的工具被注册，失败 server 进 errors。
5. （可选）配 HTTP server（起一个最小 HTTP MCP server），验证 `url` + `headers` 路径。

**验证：** 上述步骤全部观察通过。

---

## T14: 全量检查

**文件：** —
**依赖：** T1–T13
**步骤：**
1. `npm run build` 无错误。
2. `npm test` 通过（含本章新增单测）。
3. 重点回归：`npm test` 中 config 测试（三层合并）、registry 测试（deferred）、tool-search 测试、mcp/* 测试。
4. `git grep -nE '(Bearer|sk-|ghp_|github_pat_)[A-Za-z0-9_-]{16,}' -- src/ docs/ch16/` 无命中（凭据不落盘）。
5. 确认 `.smcode/config.local.yaml` 在 `.gitignore` 中（若不在则补上）。

**验证：** 全部通过。

---

## 执行顺序

```text
T1(SDK 依赖) ──┬──→ T7(client) ──→ T8(manager) ──┐
               │                                  ├──→ T10(useMcp) ──┐
T2(config 类型) ─┼──→ T3(loader 合并) ─────────────┤                  ├──→ T12(app+main 接线) ──→ T13(e2e 实跑) ──→ T14(全量检查)
               │                                  │                  │
T4(Tool 接口) ──┴──→ T5(registry) ──→ T6(tool-search) ───────────────┤
                                                                     │
T11(命令) ──────────────────────────────────────────────────────────┘
```

依赖关系：
- T1（SDK）独立；T2（config 类型）独立；T4（Tool 接口）独立；T11（命令，仅依赖类型定义）独立。
- T3（loader）← T2。
- T5（registry）← T4。
- T6（tool-search）← T4、T5。
- T7（client）← T1、T2。
- T8（manager）← T7。
- T9（wrapper）← T4、T7。
- T10（useMcp）← T8、T9（+ 类型依赖 T3）。
- T12（接线）← T3、T10、T11。
- T13（e2e）← T1–T12。
- T14（全量）← 全部。

可并行组：{T1, T2, T4, T11} 可同时开工；T5/T6 串在 T4 后；T7 串在 {T1,T2} 后。
