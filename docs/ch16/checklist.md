# MCP 客户端 Checklist

> 通过运行代码与观察 chat / `/mcp` / `/status` 输出来验证；类型 / 函数名仅作定位提示，断言本身不依赖具体命名（重命名实现而行为不变时本清单仍适用）。

## 实现完整性

- [ ] 三层 yaml 合并：`~/.smcode/config.yaml`、`<cwd>/.smcode/config.yaml`、`<cwd>/.smcode/config.local.yaml` 三层都存在时按 `mcp_servers[].name` 合并，同名后层完整覆盖前层；任一文件缺失被 `existsSync` 跳过（验证：单测构造三层临时文件断言合并结果与字段来源）。(AC1)
- [ ] `MCPServerConfig` 字段：`name` 必填；`command + args + env` 配置 stdio；`url + headers` 配置 http；二者全无时 `MCPClient.connect()` 抛错并进 `ConnectResult.errors`（验证：单测覆盖两种 transport 选择，外加一个空配置抛错）。(AC2)
- [ ] 环境变量展开：`env` / `headers` 的值在 `MCPClient.connect()` 中通过 `expandEnv` 同时支持 `${VAR}` 与 `$VAR`；未定义变量替换为空串（验证：单测设置 `process.env.TOKEN` 后断言 `${TOKEN}` 与 `$TOKEN` 都被替换为该值；删除后变成 `''`）。(AC3)
- [ ] stdio transport：`StdioClientTransport` 用 `command + args` 启动子进程；`env` 与 `process.env` 浅合并后注入（配置覆盖宿主同名变量）；stderr 不污染 TUI（验证：实跑用 `npx -y @modelcontextprotocol/server-everything` 起 stdio server，断言 `connect` + `listTools` 成功；TUI 输出无被子进程 stderr 污染）。(AC2)
- [ ] HTTP transport：`config.url` + 默认走 `StreamableHTTPClientTransport`；`headers` 通过 `{ requestInit: { headers } }` 注入每次 HTTP 请求；`url` 非法时早期失败（验证：单测 `new URL` 对非法 url 抛错被包装；有条件时起最小 HTTP 服务断言 `Authorization` 头到达 server 端）。(AC2)
- [ ] 工具命名与 sanitize：`sanitizeName(serverName, toolName)` 把非 `[a-zA-Z0-9_-]` 字符替换为 `_`，最终拼成 `mcp__<a>__<b>`（验证：单测 `sanitizeName('git.hub', 'create.issue')` → `'mcp__git_hub__create_issue'`；`sanitizeName('a-b', 'c_d')` → `'mcp__a-b__c_d'`）。(AC4)
- [ ] schema 透传：`MCPToolWrapper.schema()` 直接返回远端 `inputSchema`（透传不裁剪）；在 `ToolRegistry.getToolsForOpenAI()` 中被包成 `{ type: 'function', function: { name, description, parameters } }`（验证：单测断言 wrapper.schema() === 传入的 inputSchema 对象）。(AC5)
- [ ] deferred 默认不进提示词：`MCPToolWrapper` 字段 `deferred = true`；`ToolRegistry.getToolsForOpenAI()` 跳过 `deferred && !discovered`；`markDiscovered(name)` 后再调一次 `getToolsForOpenAI` 包含该工具（验证：单测构造一个 deferred 工具，断言注册后立即 schemas 不含它，调 `markDiscovered` 后含它；内置工具不受影响始终可见）。(AC6)
- [ ] ToolSearch 关键词检索：`query: "github"` → 返回 `- mcp__github__*: <desc>` 行，**不**激活工具（验证：单测断言检索后 `isDiscovered("mcp__github__create_issue") === false`）。(AC7)
- [ ] ToolSearch 精确激活：`query: "select:mcp__github__create_issue"` → 返回该工具的 schema JSON 串 + 把它 `markDiscovered`；`select:not-exist` → 返回 `No deferred tools found matching: not-exist`，`isError: false`（验证：单测断言 `isDiscovered === true` 与无命中文案）。(AC7)
- [ ] 调用结果聚合：`MCPClient.callTool` 把 `content` 数组按顺序处理：`type === "text"` 取 `.text ?? ''`，其它 `JSON.stringify(c)`，用 `\n` 连接；无 `content` 时退化为 `JSON.stringify(result)`（验证：单测注入 stub `Client.callTool` 返回 `[text, image, text]` 三块 content，断言输出含两段 text 与一段 JSON 字符串，用 `\n` 分隔）。(AC8)
- [ ] 异常包装：`MCPToolWrapper.execute` 在 `client.callTool` 抛错时返回 `{ output: "MCP tool error: <msg>", isError: true }`；Agent loop 不中断（验证：单测注入 throw 的 stub client，断言返回结构；既有 agent 测试不退化）。(AC8)
- [ ] 失败隔离：`MCPManager.connectAll` 对每个 server 独立 `try/catch`，失败进 `result.errors`，不影响其它 server 与启动（验证：单测配置两个 server 其一 `command: "no-such-binary"`，断言 errors 含该 server 且可用 server 的工具正常入 tools 数组）。(AC9)
- [ ] server instructions 注入：`MCPClient.getInstructions()` 在 initialize 成功后返回非空字符串时，App 调用 `session.addSystemReminder("# MCP Server: <name>\n<text>")` 注入会话历史（验证：单测/实跑起一个返回 instructions 的 server，发送一条用户消息后观察 `session.getMessages()` 包含该 `<system-reminder>` 包裹的 user 消息）。(AC10)
- [ ] `/mcp` 命令：无连接时输出 `未连接任何 MCP server`；有连接时**按 server 分组**输出 `MCP servers (N):` + 每个 server 下分组列出工具名（附单行描述摘要）+ 末行 `工具总数: M`；`tools` 缺省时退化为只显示 server 名 + 总数（验证：单测覆盖三种状态——无连接 / 有连接带 tools / 有连接缺省 tools）。(AC11)
- [ ] `/mcp` 描述摘要截断：远端多段带换行的长描述（如 context7）被 `summarizeDescription` 折叠空白为单行、超 80 字符截断加省略号；空描述只显示工具名（验证：单测构造含 `\n` 的长描述断言输出为单行且以 `…` 收尾，长度 < 130）。(AC11)
- [ ] `/status` 命令含 MCP 行：`MCP: <N> server(s), <M> tool(s)`（单行紧凑，**不**展开工具清单）（验证：实跑 `/status`）。(AC11)
- [ ] 权限链路无变化：既有 `PermissionChecker` 对 `mcp__*` 名按 `category: 'command'` 的常规分支处理（default/acceptEdits 触发人在回路确认）；用户用规则放行后命中；`bypassPermissions` 模式下直接放行（验证：实跑覆盖三种模式；权限组件源码零修改）。(AC12)

## 集成

- [ ] 内置工具不受影响：7 个内置工具（ReadFile/WriteFile/EditFile/Bash/Glob/Grep/ExitPlanMode）+ 新增 ToolSearch 在 chat 中正常调用与列出；`ToolSearch` 注册后不影响这些（验证：实跑触发 ReadFile、Bash 等；`getToolsForOpenAI()` 始终含 8 个内置工具）。
- [ ] Agent 事件流不退化：`useAgentRunner` 对 `tool_use` / `tool_result` / `turn_complete` / `loop_complete` 等事件的处理不变；MCP 工具的 tool_call 走同一条事件流（验证：实跑调用一个 MCP 工具，观察 TUI 工具块正常显示 loading → 结果）。
- [ ] 斜杠命令系统不退化：既有 9 个命令（clear/help/status/hello/review/plan/permissions/providers/models）+ 新增 `/mcp` 正常工作；`BUILTIN_COMMANDS` 匹配引擎不受影响（验证：实跑 `/clear`、`/help`、`/mcp`）。
- [ ] Plan Mode 不退化：plan 模式只读拦截、ExitPlanMode 拦截、审批对话框、`addSystemReminder` 注入路径均正常（验证：实跑 `/plan` 进入 → 模型调 ReadFile（允许）→ ExitPlanMode → 审批）。
- [ ] 键绑定不退化：Shift+Tab 模式循环、chord、context 优先级等不受影响（验证：实跑 Shift+Tab 切换模式）。
- [ ] hooks / skills / memory 不退化（若项目有）：`npm test` 整套通过（验证：`npm test`）。
- [ ] 凭据不落盘：示例 yaml 全用 `${VAR}` / `$VAR`；`git grep -nE '(Bearer|sk-|ghp_|github_pat_)[A-Za-z0-9_-]{16,}' -- src/ docs/ch16/` 在 ch16 期间无命中（验证：本章结束时 git grep）。(AC14)

## 编译与测试

- [ ] `npm run build` 无错误（tsc 编译通过）。
- [ ] `npm test` 通过（含本章新增的 config / registry / tool-search / mcp 相关单测）。
- [ ] 重点单测通过：`tests/config/mcp-servers.test.ts`（三层合并）、`tests/tools/registry-deferred.test.ts`（deferred 检索）、`tests/tools/tool-search.test.ts`、`tests/mcp/client.test.ts`、`tests/mcp/manager.test.ts`、`tests/mcp/tool-wrapper.test.ts`。
- [ ] `npm install` 拉到的 `@modelcontextprotocol/sdk` 版本 ≥ `1.29.0`，且 SDK 的 client 子模块（`index.js` / `stdio.js` / `streamableHttp.js`）均可正常导入。
- [ ] `node bin/smcode.js` 在 `mcp_servers: []`（或无该字段）配置下正常进 chat；`getToolsForOpenAI()` 返回内置 8 个工具（7 + ToolSearch），不含任何 `mcp__*` 工具。
- [ ] 代码符合 plan.md 中声明的 `ts-lang-spec` 语言规范技能要求（验证：人工检查命名 kebab-case 文件 / PascalCase 类 / JSDoc 中文注释密度 / `.js` 导入后缀 / 2 空格缩进）。

## 端到端场景（实跑）

- [ ] 场景 1（无 MCP 配置）：三层 yaml 都不含 `mcp_servers` 字段时，smcode 正常进 chat；`/mcp` 输出 `未连接任何 MCP server`；`/status` MCP 行显示 `0 server(s), 0 tool(s)`。(AC1)
- [ ] 场景 2（stdio server 接入）：在 `.smcode/config.local.yaml` 配 `@modelcontextprotocol/server-everything` 一类真实 server，chat 第一屏无错误消息；`/mcp` 按 server 分组列出该 server 提供的工具名（附单行描述摘要）+ 工具总数；让模型先 `ToolSearch` 检索 `echo` → 再 `select:mcp__everything__echo` 激活 → 再发起 tool_call 调用 → 拿到结果回灌后续答。(AC2/AC6/AC7)
- [ ] 场景 3（失败隔离）：配两个 server，一个 `command: "no-such-binary"` + 一个能跑的；启动后第一屏出现 `MCP errors: <name>: ...` 系统提醒消息；能跑的 server 工具仍可正常被 `ToolSearch` 检索到并调用。(AC9)
- [ ] 场景 4（凭据展开）：配 `env: { API_TOKEN: "${API_TOKEN}" }`；未设 `API_TOKEN` 时启动 server 仍尝试启动（无凭据由 server 自决报错）；`export API_TOKEN=xxx` 后正常工作（验证：单测已覆盖，实跑可选）。(AC3)
- [ ] 场景 5（HTTP server，可选）：起一个最小 HTTP MCP server（或 SDK 的示例 echo server），配 `url` + `headers: { Authorization: "Bearer ${TOKEN}" }`；启动后工具被注册；调用时 server 端收到带 `Authorization` 头的请求。(AC2)
- [ ] 场景 6（权限确认）：不写任何 MCP 放行规则时，调用一个 MCP 工具触发人在回路确认对话框（default 模式）；用规则放行 `mcp__*` 后跳过确认；`/permissions mode bypassPermissions` 后直接放行。(AC12)
- [ ] 场景 7（退出干净）：退出 smcode 后 `ps -ef | grep server-everything`（或 `tasklist` on win32）确认 stdio server 子进程随主 Node 进程退出而被 OS 终止，无残留。(AC9)
