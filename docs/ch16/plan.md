# MCP 客户端 Plan

> 技术栈：Node.js + TypeScript（ESM，ES2022，NodeNext）；MCP 协议层使用官方 SDK `@modelcontextprotocol/sdk`（含 `Client`、`StdioClientTransport`、`StreamableHTTPClientTransport`）；TUI 基于 `@smai-kit/smink`；YAML 解析用 `js-yaml`（已在依赖中）。本章新增 `src/mcp/` 三个文件 + `src/tools/tool-search.ts` + `src/commands/mcp/`，并在 `src/config/loader.ts`、`src/tools/types.ts`、`src/tools/registry.ts`、`src/commands/types.ts`、`src/commands/status/status.ts`、`src/tui/app.tsx`、`src/index.tsx` 上接线，**不改** provider 协议适配层、agent 执行循环、permission 引擎本体、prompt section 框架。

## 技术栈

- 运行时：Node.js（`node bin/smcode.js`），**非 Bun**。
- 语言：TypeScript（`"type": "module"`，ES2022，NodeNext；相对导入全部带 `.js` 后缀）。
- 构建：`tsc -p tsconfig.json`（产物到 `out/`）。
- 测试：`bun test`（仅单元测试，目录镜像 `src/`）。
- TUI：`@smai-kit/smink`（Ink 风格）。
- MCP SDK：`@modelcontextprotocol/sdk ^1.29.0`（`client/index.js`、`client/stdio.js`、`client/streamableHttp.js` 三个子模块）。
- YAML：`js-yaml`（既有依赖，`load()` 解析）。
- 类型检查：`npm run build`（tsc）。

## 架构概览

分层（自下而上）：

- **传输层（SDK 内置，零自研）**：`StdioClientTransport` / `StreamableHTTPClientTransport` 直接吃 server 配置。
- **会话层（`src/mcp/client.ts`）**：`MCPClient` 是单个 server 的"连接 + 三步会话"门面，持有一个 `Client` 与 `AnyTransport` 实例，对外暴露 `connect()` / `listTools()` / `callTool()` / `getInstructions()` / `disconnect()`。
- **管理层（`src/mcp/manager.ts`）**：`MCPManager` 持有 `Map<string, MCPClient>`，提供 `connectAll(configs)` 串行尝试连接所有 server 并收集 `{ tools, servers, errors, instructions }` 四个数组，提供 `getClient(name)` 让 wrapper 持有具体 client。
- **工具包装层（`src/mcp/tool-wrapper.ts`）**：`MCPToolWrapper implements Tool`，把单个 `MCPTool` 包成 deferred 工具，注册进 `ToolRegistry`。
- **注册表与延迟加载（`src/tools/registry.ts` + `src/tools/tool-search.ts`）**：`ToolRegistry.getToolsForOpenAI()` 在 `tool.deferred && !discovered` 时跳过；`ToolSearchTool` 提供 `select:` 与关键词检索两种激活方式。
- **接线层（`src/tui/app.tsx`）**：新增 `useMcp` Hook 封装 MCP 启动连接逻辑，fire-and-forget 调 `MCPManager.connectAll`，回调中注册 wrapper、注入 instructions、推 `system` 消息、更新 `mcpInfo`。

数据流（启动 + 单次调用）：

```
启动：
loadConfig() ──→ AppConfig.mcp_servers
                       │
                       ▼
              <App mcpServers={...}>
                       │
                 useMcp(registry, session, mcpServers)
                       │
                       ▼
            new MCPManager().connectAll(cfgs)
                       │
        ┌──────────────┴──────────────┐
        │              │              │
   stdio server   http server      失败
        │              │              │
   client.connect (SDK initialize) → result.servers/tools/instructions/errors
                       │
        ┌──────────────┴──────────────┐
        ▼                             ▼
 registry.register                 chat.appendSystemText("MCP errors...")
 (MCPToolWrapper, deferred=true)   setMcpInfo({servers, toolCount, tools})
                                  session.addSystemReminder("# MCP Server: name...")

单次调用：
模型 → ToolSearch(query="github") → registry.searchDeferred → list
模型 → ToolSearch(query="select:mcp__github__create_issue") → registry.markDiscovered + 返回 schema JSON
模型 → mcp__github__create_issue 出现在下一轮 getToolsForOpenAI → 模型发起 tool_call
Agent._executeTools → registry.get(name).execute(args, ctx)
   └ MCPToolWrapper.execute → MCPClient.callTool → SDK tools/call
                              ↓
        result.content[] → text 取 .text，其余 JSON.stringify，\n 拼接
                              ↓
        { output, isError } → 回灌 conversation
```

**关键架构契合点**：`Agent.run()` 在每次进入循环前重新调用 `this._registry.getToolsForOpenAI()`（`agent.ts:131`）。因此 MCP 工具在启动时被异步注册、或被 `ToolSearch` 激活后，**下一轮 Agent 循环自然就能看到**——无需改动 Agent 层、无需触发重渲染。

## 核心数据结构与接口

### `MCPServerConfig`（新增到 `src/config/types.ts`）

```ts
export interface MCPServerConfig {
  /** server 名（命名空间 key，不参与环境变量展开） */
  name: string;
  /** stdio：启动命令本体（如 "npx"） */
  command?: string;
  /** stdio：命令参数数组（如 ["-y", "@modelcontextprotocol/server-everything"]） */
  args?: string[];
  /** http：远程地址（如 "https://api.example.com/mcp"） */
  url?: string;
  /** http：自定义请求头，值支持 ${VAR} / $VAR 展开 */
  headers?: Record<string, string>;
  /** stdio：注入子进程的环境变量，值支持 ${VAR} / $VAR 展开 */
  env?: Record<string, string>;
}
```

> 不引入 `transport` 类型字段——看 `command` / `url` 二选一即可判别传输方式，字段名本身已表达意图。

### `AppConfig.mcpServers`（扩展 `src/config/types.ts`）

```ts
export interface AppConfig {
  providers?: ProviderItemConfig[];
  debug?: boolean;
  /** MCP server 列表（三层配置合并后的最终数组，缺失为空数组） */
  mcpServers?: MCPServerConfig[];
  // 旧版兼容字段保持不变
  protocol?: 'openai';
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  thinking?: boolean;
}
```

### `MCPTool`（`src/mcp/client.ts`）

```ts
export interface MCPTool {
  /** 远端原始工具名（未净化的） */
  name: string;
  /** 远端描述（透传） */
  description: string;
  /** 远端参数 schema（透传，不裁剪） */
  inputSchema: Record<string, unknown>;
}
```

### `AnyTransport`（`src/mcp/client.ts`）

```ts
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

type AnyTransport = StdioClientTransport | StreamableHTTPClientTransport;
```

### `MCPClient`（`src/mcp/client.ts`）

```ts
export class MCPClient {
  /** server 名（来自 config.name） */
  readonly name: string;
  constructor(config: MCPServerConfig);
  /** 建立连接 + SDK 自动完成 initialize 握手 */
  connect(): Promise<void>;
  /** 取 server 在握手阶段提供的使用说明，无则空串 */
  getInstructions(): string;
  /** 列出该 server 提供的所有工具 */
  listTools(): Promise<MCPTool[]>;
  /** 调用指定工具，返回拼接后的字符串 */
  callTool(name: string, args: Record<string, unknown>): Promise<string>;
  /** 关闭连接，吞掉所有异常 */
  disconnect(): Promise<void>;
}
```

### `ConnectResult` 与 `MCPManager`（`src/mcp/manager.ts`）

```ts
export interface ConnectResult {
  /** 所有成功 server 提供的工具，附来源 server 名 */
  tools: { serverName: string; tool: MCPTool }[];
  /** 成功连接的 server 名列表 */
  servers: string[];
  /** 失败的 server 与原因 */
  errors: { serverName: string; error: string }[];
  /** server 提供的使用说明（仅非空） */
  instructions: { serverName: string; text: string }[];
}

export class MCPManager {
  connectAll(configs: MCPServerConfig[]): Promise<ConnectResult>;
  getClient(name: string): MCPClient | undefined;
  disconnectAll(): Promise<void>;
}
```

### `MCPToolWrapper`（`src/mcp/tool-wrapper.ts`）

```ts
export class MCPToolWrapper implements Tool {
  /** 净化后的 mcp__<server>__<tool> */
  readonly name: string;
  /** 远端 description 透传 */
  readonly description: string;
  /** 固定 command（保守按有副作用对待） */
  readonly category: 'command';
  /** 固定 true（默认不进提示词，见 F9） */
  readonly deferred: true;

  constructor(client: MCPClient, serverName: string, tool: MCPTool);
  schema(): Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}
```

### `Tool` 接口扩展（`src/tools/types.ts`）

```ts
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly category: ToolCategory;
  /** ch16 新增：是否延迟加载（默认不进提示词，激活后才可见）。内置工具不设此字段 */
  readonly deferred?: boolean;
  /** ch16 新增：是否系统内置工具（不进 deferred 检索池）。内置工具可显式标记 */
  readonly system?: boolean;
  schema(): Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}
```

> `deferred` / `system` 均为**可选**字段——所有既有 7 个内置工具不声明这两字段，行为完全不变（`deferred` 未声明时按 `falsy` 处理，`getToolsForOpenAI` 照常包含）。

### `ToolRegistry`（`src/tools/registry.ts`，本章扩展点）

```ts
export class ToolRegistry {
  private readonly _tools: Map<string, Tool>;
  /** ch16：已激活的 deferred 工具名集合 */
  private readonly _discovered: Set<string>;

  register(tool: Tool): void;
  get(name: string): Tool | undefined;
  listTools(): Tool[];

  /**
   * ch16 改造：导出 OpenAI 形态工具列表，跳过 deferred 且未激活的工具
   */
  getToolsForOpenAI(): OpenAIToolDefinition[];

  // ch16 新增能力
  /** 所有 deferred 工具名（未激活 + 已激活） */
  getDeferredToolNames(): string[];
  /** 所有 deferred 工具实例 */
  getDeferredTools(): Tool[];
  /** 关键词子串检索未激活的 deferred 工具 */
  searchDeferred(query: string, maxResults?: number): Tool[];
  /** 按精确名取 deferred 工具（仅未激活的有意义，但实现上不限制） */
  findDeferredByNames(names: string[]): Tool[];
  /** 标记一个 deferred 工具为已激活 */
  markDiscovered(name: string): void;
  /** 查询是否已激活 */
  isDiscovered(name: string): boolean;
}
```

### `ToolSearchTool`（`src/tools/tool-search.ts`）

```ts
export class ToolSearchTool implements Tool {
  readonly name = 'ToolSearch';
  readonly description = TOOL_SEARCH_DESCRIPTION;
  readonly category = 'read';
  readonly system = true;

  constructor(registry: ToolRegistry);
  schema(): Record<string, unknown>;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}
```

### `CommandContext` 扩展（`src/commands/types.ts`）

```ts
export interface CommandContext {
  // ...既有字段保持不变...

  /** ch16：MCP 概览信息（/mcp、/status 用），无连接时为 null */
  mcpInfo:
    | {
        servers: string[];
        toolCount: number;
        /** 工具清单（/mcp 按 server 分组展示用；旧调用方可不填，命令层兜底为空） */
        tools?: { serverName: string; name: string; description: string }[];
      }
    | null;
}
```

> `tools` 设为**可选**——`/status` 等旧调用方只读 `servers.length` + `toolCount`，不填 `tools` 也能正常工作；`/mcp` handler 读 `info.tools ?? []` 兜底为空数组，仅当透传了工具清单时才展开工具列表。

### `McpInfo`（`src/tui/app-hooks/use-mcp.ts`）

```ts
/** 一条 MCP 工具摘要（/mcp 命令展示用，仅保留可读字段） */
export interface McpToolEntry {
  serverName: string;
  /** 远端原始工具名（未净化的，对用户最友好） */
  name: string;
  description: string;
}

export interface McpInfo {
  servers: string[];
  toolCount: number;
  /** 工具清单（按发现顺序，/mcp 命令按 server 分组展示） */
  tools: McpToolEntry[];
}
```

> `McpInfo.tools` 是 `McpToolEntry[]`（只保留 `serverName` / `name` / `description` 三个可读字段，丢弃 `inputSchema`），由 `useMcp` 在 `setMcpInfo` 时从 `ConnectResult.tools` 映射得到——数据本就在 `ConnectResult` 里（每个工具有 `serverName` + `tool.name` + `tool.description`），本章实现只是把这份数据透传到命令层，不在 handler 里重新查 registry。

## 模块设计

### `src/mcp/client.ts`

**职责：** 单个 server 的连接 + 三步会话门面。

**关键点：**
- `expandEnv(value: string): string`：用正则 `/\$\{(\w+)\}|\$(\w+)/g` 同时支持 `${VAR}` 与 `$VAR`，回调用 `process.env[m[1] ?? m[2]] ?? ''`。未定义变量替换为空串。仅用于 `env` / `headers` 的值；`command` / `args` / `name` 不调它。
- `connect()` 内按 `config.command` / `config.url` 二选一构造 transport：
  - **stdio**：`const env = { ...process.env, ...expandMap(config.env) }`（配置覆盖宿主同名变量，便于按 server 注入凭据）；构造 `new StdioClientTransport({ command, args, env, stderr: 'pipe' })`（`stderr` 用 `pipe` 由 SDK 内部消费，不污染 TUI）。
  - **http**：先 `new URL(config.url)` 校验，失败抛 `Error("MCP server '<name>': invalid url '<url>'")`；`const headers = expandMap(config.headers)`；`new StreamableHTTPClientTransport(url, { requestInit: { headers } })`。
  - 两者全无 → 抛 `Error("MCP server '<name>': needs either 'command' (stdio) or 'url' (http)")`。
- `new Client({ name: 'smcode', version }, { capabilities: {} })` 后 `await this.client.connect(this.transport)`（SDK 内部完成 initialize 握手 + 能力协商）。
- `getInstructions(): string`：`return this._client?.getInstructions() ?? ''`。
- `listTools(): Promise<MCPTool[]>`：未连接抛 `Error('MCP client not connected')`；`const result = await this._client.listTools()`；映射 `result.tools` 为 `MCPTool[]`（`name` / `description` / `inputSchema: tool.inputSchema ?? {}`）。
- `callTool(name, args): Promise<string>`：未连接抛错；`const result = await this._client.callTool({ name, arguments: args })`；对 `result.content` 数组：若为空退化为 `JSON.stringify(result)`；否则 `result.content.map(c => c.type === 'text' ? (c.text ?? '') : JSON.stringify(c)).join('\n')`。
- `disconnect()`：`try { await this._client?.close() } catch { /* 吞掉 */ }`；置空 `_client` / `_transport`。
- `expandMap(record)` 辅助：遍历键值对，对值调 `expandEnv`，返回新对象。

### `src/mcp/manager.ts`

**职责：** 串行连接所有 server、缓存 `MCPClient`、收集 `ConnectResult`。

**关键点：**
- `connectAll(configs)` 用 `for...of` 串行（不是 `Promise.all`）遍历 configs。串行的代价是总时延等于各 server 之和；好处是错误隔离单点清晰，且与 smink 的异步 then 链路简单。
- 每个 server：
  ```ts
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
  ```
- `getClient(name)` 直接 `this._clients.get(name)`，给 `MCPToolWrapper` 拿。
- `disconnectAll()` 对每个 client `await disconnect()`，清空 map。

### `src/mcp/tool-wrapper.ts`

**职责：** 把 `MCPTool` 包成 `Tool`，让 registry / agent / provider 适配层无感。

**关键点：**
- `sanitizeName(serverName: string, toolName: string): string`：
  ```ts
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `mcp__${clean(serverName)}__${clean(toolName)}`;
  ```
- 字段：`name`（`sanitizeName` 结果）、`description`（远端 `tool.description`）、`category = 'command' as const`、`deferred = true`、`system` 不声明（留 undefined）。
- 私有 `originalName` 保留远端原始 tool 名，`callTool` 时用它而非净化后的 `name`。
- `schema()`：返回 `this._inputSchema`（远端原始 schema 透传）。注意：smcode 的 `Tool.schema()` 返回的是 **parameters 部分**（由 registry 包成 `{ type:'function', function:{ name, description, parameters } }`），故直接透传 `inputSchema` 即可，**不**自行拼 name/description 外壳。
- `execute(args, _ctx)`：
  ```ts
  try {
    const output = await this._client.callTool(this._originalName, args);
    return { output, isError: false };
  } catch (err) {
    return { output: 'MCP tool error: ' + (err as Error).message, isError: true };
  }
  ```

### `src/tools/tool-search.ts`

**职责：** 让模型按名或关键词把 deferred 工具激活进提示词。

**关键点：**
- 字段：`name = 'ToolSearch'`、`description`（抽到 `descriptions.ts` 的 `TOOL_SEARCH_DESCRIPTION`）、`category = 'read' as const`、`system = true`；私有 `_registry`。
- `schema()`：`input_schema` 含 `query: string`（required）与 `max_results: integer`（default 5）。
- `execute(args, _ctx)`：
  - `const query = strArg(args, 'query');`
  - 空 query → `{ output: 'Error: query is required', isError: true }`；
  - `"select:"` 前缀 → `const names = query.slice(7).split(',').map(n => n.trim()).filter(Boolean);` → `const tools = this._registry.findDeferredByNames(names);` → 逐个 `markDiscovered(t.name)` → 把每个 tool 的 schema 用 `JSON.stringify({ name: t.name, description: t.description, input_schema: t.schema() }, null, 2)` 序列化，块间 `\n\n` 拼接；无命中时返回 `No deferred tools found matching: <names>`，`isError: false`；
  - 否则关键词检索 `const tools = this._registry.searchDeferred(query, maxResults)`；空集返回 `No deferred tools matched the query.`；非空返回 `- <name>: <desc 截断 100 字>` 多行，**不**激活。

### `src/tools/registry.ts`（本章扩展点）

**职责：** 内置工具与 MCP 工具统一注册；按 `deferred` 决定是否进提示词；提供 `ToolSearch` 所需的检索 API。

**关键点：**
- 新增私有 `_discovered = new Set<string>()`。
- `getToolsForOpenAI()` 改造：迭代 `_tools.values()`，若 `tool.deferred === true && !this._discovered.has(tool.name)` 则 `continue`（跳过 deferred 未激活工具）；其余走原有逻辑包成 `{ type: 'function', function: { name, description, parameters: tool.schema() } }`。
- `getDeferredToolNames()`：`filter(t => t.deferred === true).map(t => t.name)`。
- `getDeferredTools()`：`filter(t => t.deferred === true)`。
- `searchDeferred(query, maxResults = 5)`：`q = query.toLowerCase()`；对 `_tools.values()` 中 `deferred === true && !_discovered.has(name)` 的，判断 `name.toLowerCase().includes(q) || description.toLowerCase().includes(q)`；最多 `maxResults` 条。
- `findDeferredByNames(names)`：`names.map(n => this._tools.get(n)).filter((t): t is Tool => t !== undefined && t.deferred === true)`。
- `markDiscovered(name)`：`this._discovered.add(name)`。
- `isDiscovered(name)`：`this._discovered.has(name)`。

### `src/config/loader.ts` + `types.ts`（本章扩展点）

**职责：** 支持 `mcpServers` 字段的三层 YAML 合并 + 环境变量展开的配置基础。

**关键点：**
- `types.ts`：新增 `MCPServerConfig` 接口；`AppConfig` 加 `mcpServers?: MCPServerConfig[]`。
- `loader.ts` 的 `loadConfig` **签名保持不变** `(filePath: string): AppConfig`——但内部行为扩展：
  - 解析后取 `const mcpServers = parseMcpServers(record, filePath)`（缺失为 `undefined`，加入返回的 AppConfig）。
  - `--config` 显式指定路径时：行为不变，单文件加载，`mcpServers` 直接来自该文件。
- 新增 `loadMcpServers(filePath?: string): MCPServerConfig[]` 函数（供 index.tsx 在未指定 `--config` 时做三层合并）：
  - 三层候选路径（按优先级递增）：
    1. 用户级：`~/.smcode/config.yaml`（用 `os.homedir()` 拼接）
    2. 项目级：`<cwd>/.smcode/config.yaml`
    3. 本地覆盖：`<cwd>/.smcode/config.local.yaml`
  - 用 `existsSync` 跳过缺失层；存在则 `loadConfig(path).mcpServers ?? []`。
  - `mergeMcpServers(base, override)`：按 `name` 字段做"同名完整覆盖、新名追加"。用 `Map<string, number>` 索引化 base 数组，遍历 override：同名覆盖、不同名 push。
  - 三层都不存在 → 返回 `[]`（不抛错，与 provider 的"必须有"语义不同）。
- `parseMcpServers(record, filePath)`：从 yaml 解析结果取 `mcp_servers`（注意 yaml 里用 snake_case `mcp_servers`，TS 里用 camelCase `mcpServers`）；校验为数组、每项必须有 `name` 字符串；非法时抛 `ConfigError('mcp_servers 配置无效...', filePath)`。`command`/`url` 的二选一校验**留到连接阶段**（F2），配置层只校验 `name`。

### `src/commands/types.ts` + `status.ts` + `mcp/`（本章扩展点）

**职责：** `/mcp` 专用命令 + `/status` 加 MCP 概览行。

**关键点：**
- `CommandContext` 加 `mcpInfo`（见上方「核心数据结构与接口」，含可选 `tools` 工具清单）。
- 新增 `src/commands/mcp/index.ts`（元数据，`type: 'local'`）+ `src/commands/mcp/mcp.ts`（handler，懒加载）：
  - handler 读 `ctx.mcpInfo`：
    - `null` 或 `servers.length === 0` → 返回 `'未连接任何 MCP server'`；
    - 否则**按 server 分组展开工具清单**：外层遍历 `info.servers`（保持连接顺序），每个 server 名后列出其工具（`tools.filter(t => t.serverName === name)`），工具名后附单行描述摘要；末行追加 `工具总数: M`。
    - `tools` 缺省时退化为只列 server 名 + 总数（向后兼容旧调用方）。
  - **描述摘要截断**：MCP server（如 context7）的 `description` 常是多段带换行的长文本（含使用约定、调用次数限制等），直接拼接会刷屏。handler 内 `summarizeDescription(raw)` 先把所有空白折叠为单空格、再按固定宽度（80 字符）截断加省略号；空描述只显示工具名。固定宽度而非按终端列宽自适应——避免把 `TerminalSizeContext.columns` 透传进 `CommandContext`（改动面更大），80 字符在大多数终端下都能单行显示。
- `/status` handler（`src/commands/status/status.ts`）的 `lines` 数组追加一行：`MCP: ${mcpInfo ? mcpInfo.servers.length : 0} server(s), ${mcpInfo ? mcpInfo.toolCount : 0} tool(s)`（**不**展开工具清单，保持单行紧凑概览）。
- `src/commands/index.ts` 的 `BUILTIN_COMMANDS` 追加 `mcp` 命令。

### `src/tui/app.tsx`（本章接线）

**职责：** 在 chat 启动时异步连 MCP、注册 wrapper、注入 instructions、推 system 消息、暴露 mcpInfo 给命令层。

**关键点：**
- `AppProps` 加 `mcpServers: MCPServerConfig[]`。
- `createToolRegistry()` 中追加 `registry.register(new ToolSearchTool(registry))`（ToolSearch 是内置工具，启动即可见）。
- 新增 `useMcp` Hook（可放 `src/tui/app-hooks/use-mcp.ts`，遵循 ch9 的 Hook 拆分风格）：
  - 入参：`{ registry, session, addSystemReminder, mcpServers }`。
  - 内部 `useRef<MCPManager | null>(null)` + `useState<McpInfo | null>(null)`。
  - `useEffect` 依赖 `[mcpServers]`：若 `mcpServers.length === 0` 直接 return；否则 `const mgr = new MCPManager(); ref.current = mgr;`，fire-and-forget：
    ```ts
    mgr.connectAll(mcpServers).then((result) => {
      for (const { serverName, tool } of result.tools) {
        const client = mgr.getClient(serverName);
        if (client) registry.register(new MCPToolWrapper(client, serverName, tool));
      }
      if (result.errors.length > 0) {
        addSystemReminder(`MCP errors: ${result.errors.map(e => `${e.serverName}: ${e.error}`).join('; ')}`);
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
        addSystemReminder(`# MCP Server: ${serverName}\n${text}`);
      }
    });
    ```
  - 返回 `{ mcpInfo }`。
- `commandContext` 的 useMemo 依赖数组加 `mcp.mcpInfo`，并把 `mcpInfo: mcp.mcpInfo` 填入。

### `src/index.tsx`（本章接线）

**职责：** 把合并后的 `mcpServers` 透传给 `<App>`。

**关键点：**
- `main()` 中：若用户用 `--config` 显式指定路径，`mcpServers = config.mcpServers ?? []`（单文件）；否则 `mcpServers = loadMcpServers()`（三层合并）。
- `<App>` 加 `mcpServers={mcpServers}` prop。

## 模块交互

```
index.tsx main()
  └─ loadConfig(path) ──→ AppConfig{ providers, mcpServers?, debug }
  └─ loadMcpServers()（未指定 --config 时三层合并）──→ MCPServerConfig[]
                                 │
                                 ▼
                        <App mcpServers={...}>
                                 │
                  ┌──────────────┴──────────────┐
                  ▼                             ▼
        createToolRegistry()           useMcp(registry, session, ...)
          (内置 7 + ToolSearch)                      │
                  │                              ▼
                  │             new MCPManager().connectAll(cfgs)
                  │                              │
                  │                  for cfg of cfgs (串行)
                  │                   ├─ new MCPClient(cfg)
                  │                   ├─ client.connect()  ─ SDK initialize
                  │                   ├─ client.listTools() ─ tools/list
                  │                   └─ client.getInstructions()
                  ▼                              │
        registryRef ◄──── register(MCPToolWrapper)
                  │                              │
                  ▼                              ▼
   getToolsForOpenAI()              session.addSystemReminder
   (deferred 且未激活 → 跳过)        ("MCP errors..." / "# MCP Server...")
                  │
                  ▼
            provider stream tools[]
                  │
   ┌──────────────┴──────────────┐
   ▼                             ▼
  Agent 循环中模型用           Agent 循环中模型用具体
  ToolSearch 检索/激活          mcp__server__tool 调用
                                 │
                                 ▼
                       MCPToolWrapper.execute
                            │
                            ▼
                    MCPClient.callTool ─ tools/call
                            │
                            ▼
                       text content 拼接 / 异常包装
                            │
                            ▼
                    { output, isError } 回灌 conversation
```

依赖方向（无环）：

- `index.tsx` → `config/loader.js`、`config/types.js`、`tui/app.js`；
- `tui/app.tsx` → `mcp/manager.js`、`mcp/tool-wrapper.js`、`tools/registry.js`、`tools/tool-search.js`；
- `tui/app-hooks/use-mcp.ts` → `mcp/manager.js`、`mcp/tool-wrapper.js`、`conversation/session.js`（仅类型）、`tools/registry.js`；
- `mcp/manager.ts` → `mcp/client.js`；
- `mcp/tool-wrapper.ts` → `mcp/client.js`、`tools/types.js`；
- `mcp/client.ts` → `@modelcontextprotocol/sdk` + `config/types.js`（仅类型）；
- `tools/tool-search.ts` → `tools/registry.js`、`tools/types.js`、`tools/descriptions.js`；
- `tools/registry.ts` 完全独立，不反向依赖任何 mcp 模块；
- `commands/mcp/` → `commands/types.js`（仅类型）。

## 文件组织

```text
smcode/
├── src/
│   ├── mcp/
│   │   ├── client.ts          ─ 新：MCPClient + expandEnv + AnyTransport + MCPTool
│   │   ├── manager.ts         ─ 新：MCPManager + ConnectResult
│   │   └── tool-wrapper.ts    ─ 新：MCPToolWrapper + sanitizeName
│   ├── tools/
│   │   ├── registry.ts        ─ 改：deferred / discovered / searchDeferred 等 API + getToolsForOpenAI 跳过逻辑
│   │   ├── tool-search.ts     ─ 新：ToolSearchTool
│   │   ├── types.ts           ─ 改：Tool 加 deferred? / system? 字段
│   │   └── descriptions.ts    ─ 改：加 TOOL_SEARCH_DESCRIPTION 常量
│   ├── config/
│   │   ├── types.ts           ─ 改：MCPServerConfig + AppConfig.mcpServers
│   │   └── loader.ts          ─ 改：parseMcpServers + loadMcpServers + mergeMcpServers
│   ├── commands/
│   │   ├── types.ts           ─ 改：CommandContext 加 mcpInfo
│   │   ├── index.ts           ─ 改：BUILTIN_COMMANDS 追加 mcp
│   │   ├── status/status.ts   ─ 改：lines 加 MCP 概览行
│   │   └── mcp/
│   │       ├── index.ts       ─ 新：/mcp 命令元数据（type: local）
│   │       └── mcp.ts         ─ 新：/mcp handler（懒加载）
│   ├── tui/
│   │   ├── app.tsx            ─ 改：AppProps.mcpServers + createToolRegistry 注册 ToolSearch + 接入 useMcp + commandContext.mcpInfo
│   │   └── app-hooks/
│   │       └── use-mcp.ts     ─ 新：useMcp Hook（封装 MCP 启动连接 + 注册 + 注入）
│   └── index.tsx              ─ 改：loadMcpServers 调用 + <App mcpServers=...>
├── package.json               ─ 改：dependencies 加 "@modelcontextprotocol/sdk"
├── tsconfig.json
└── docs/ch16/
    ├── spec.md
    ├── plan.md
    ├── task.md
    └── checklist.md
```

## 技术决策

| 决策点 | 选择 | 理由 |
|---|---|---|
| 协议层实现 | 官方 `@modelcontextprotocol/sdk` | 避免自研 JSON-RPC / 握手 / 帧；SDK 已含 stdio + Streamable HTTP 两套 transport |
| 配置文件位置 | 三层 yaml：`~/.smcode/config.yaml`、`<cwd>/.smcode/config.yaml`、`<cwd>/.smcode/config.local.yaml` | 与 providers 共享配置文件；`.local.yaml` 走 gitignore 放本地覆盖；用户级放跨项目共享的 server |
| 合并语义 | `mcpServers` 按 `name` 字段，同名后层完整覆盖前层；新名追加 | 避免字段级半合并出畸形 server；保留新增能力 |
| server 类型判定 | 看 `command` / `url` 字段；二者都无 → 抛错 | 不引入额外 `type` 字段；字段名本身已表达意图 |
| 变量展开范围 | `env` / `headers` 的值；同时支持 `${VAR}` 与 `$VAR` | 凭据走环境变量；两种语法兼顾 shell 习惯 |
| 未定义变量 | 静默替换为空串 | 不替 server 拍板；server 自行决定如何处理无凭据 |
| 工具命名 | `mcp__<sanitize(server)>__<sanitize(tool)>`，非 `[a-zA-Z0-9_-]` → `_` | LLM 工具名安全字符；一眼识别来源 |
| deferred 默认值 | MCP 工具 `deferred = true` | 远端工具数量 / schema 长度不可控，默认不进提示词避免污染上下文 |
| ToolSearch 检索策略 | 子串关键词 + `select:` 精确加载 | 简单可控；子串匹配对工具 `name` / `description` 即可覆盖大多数场景；无需引入 fuse.js |
| 启动连接方式 | `useEffect` 内 fire-and-forget `connectAll().then(...)` | 不阻塞 chat 进入；result 回来时再注册 + 推 system 消息提示用户 |
| 连接并行度 | 串行（`for...of`） | 实现简单 + 错误隔离单点清晰；MCP server 数量通常很少（< 5），串行总时延可接受 |
| 启动超时 | 不主动加 timeout 包装 | SDK transport 自身的连接 promise 在传输错误时会 reject；不引入额外的超时复杂度 |
| 调用错误 | catch 后转 `{ output: 'MCP tool error: <msg>', isError: true }` | 与既有"工具永远 resolve、不中断 Agent loop"的契约一致 |
| 非 text 内容块 | `JSON.stringify(c)` 拼入 output | 不丢信息；让模型自行决定如何理解；不引入额外抽象 |
| stderr | `stderr: 'pipe'`（SDK 默认） | 避免 stdio server 的子进程 stderr 污染 TUI 输出；SDK 内部消费不外泄 |
| disconnect 时机 | 不在 App 退出时显式调用 | 子进程随 Node 主进程退出由 OS 终止；HTTP 会话由 SDK 自身在 Node teardown 时清理 |
| provider 适配方式 | `ToolRegistry.getToolsForOpenAI()` 统一 OpenAI function 形态 | smcode 仅 openai 协议，无需按协议分发；MCP 工具与内置工具复用同一 `schema()` |
| instructions 注入 | `session.addSystemReminder("# MCP Server: <name>\n<text>")` | 与 plan 模式提醒、权限切换提醒的注入方式一致，统一走 `<system-reminder>` |
| 失败展示 | `session.addSystemReminder("MCP errors: ...")` | 让用户在会话中看到失败，不在 stderr |
| `/mcp` 命令 | 读 `mcpInfo` state 渲染纯文本 | 与 `/status` 风格一致；无需独立面板 |
| `/mcp` 工具清单展示 | 按 server 分组展开工具名 + 描述摘要 | 用户最关心"每个 server 提供了哪些工具"；分组比平铺更易扫读；数据本就在 `ConnectResult.tools`，透传即可，无需 handler 重新查 registry |
| `/mcp` 描述截断 | `summarizeDescription` 折叠空白为单行 + 固定 80 字符截断加省略号 | context7 等 server 的 description 是多段长文本（含调用约定、次数限制），直接拼接刷屏；固定宽度避免把终端列宽透传进 `CommandContext`（改动面更大），80 字符多数终端单行可显示 |
| Hook 拆分 | 独立 `useMcp` Hook | 遵循 ch9 的 6 Hook 拆分风格，职责单一；不进一步膨胀 app.tsx |
| Tool 接口扩展方式 | 加可选字段 `deferred?` / `system?` | 向后兼容：既有 7 个内置工具不声明这两字段，行为完全不变 |

## 编码规范

**编程语言：** TypeScript（ESM，ES2022，NodeNext）

**适用的语言规范技能：** `ts-lang-spec`

**项目特有约定（来自 AGENTS.md）：**
- 所有相对导入必须带 `.js` 后缀（即便源码是 `.ts`），NodeNext 要求；类型用 `import type`。
- 每个源文件顶部是标准化中文注释块（Copyright / File name / Author / Date / Version / Description）。
- 工具文件 `kebab-case.ts`（如 `tool-search.ts`、`tool-wrapper.ts`），工具类 PascalCase（如 `ToolSearchTool`、`MCPToolWrapper`）；Hook `useXxx`；常量 `UPPER_SNAKE`。
- 注释密度：中文、JSDoc 风格、相对密集——新代码匹配周围文件的注释密度。
- 缩进 2 空格；LF 行尾；UTF-8；文件末尾留空行。
- 工具的 `description` 抽到 `src/tools/descriptions.ts` 常量；工具 `execute` 永远 resolve、不抛异常。
- 配置 YAML 用 snake_case（`mcp_servers`），TS 用 camelCase（`mcpServers`）——与既有 `base_url` → `baseUrl` 一致。

开发阶段编写代码时，必须遵循上述语言规范技能中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。
