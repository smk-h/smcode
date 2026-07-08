# MCP 交互式管理面板 Tasks

> 基于 ch17 已批准的 spec.md（F1–F7 / N1–N5 / AC1–AC11）+ plan.md（M1–M10）。
> 本文档按依赖顺序拆为 12 个任务（T1–T12），每个 2–5 分钟可完成。

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 修改 | `src/config/types.ts` | MCPServerConfig 加 scope/configFilePath/disabled 字段 |
| 修改 | `src/config/loader.ts` | loadMcpServers 回填来源；新增 setMcpServerDisabled |
| 新建 | `src/mcp/types.ts` | McpServerStatus / McpServerEntry / McpToolView 共享类型 |
| 修改 | `src/mcp/manager.ts` | ConnectResult 状态化；新增 reconnect/disable/enable |
| 修改 | `src/tui/app-hooks/use-mcp.ts` | McpInfo.servers 改 McpServerEntry[]；按状态构造 |
| 新建 | `src/tui/app-hooks/use-mcp-panel.ts` | 面板状态机 + 重连/禁用副作用分发（M5） |
| 新建 | `src/tui/components/mcp/MCPListPanel.tsx` | 一级 server 列表（M6） |
| 新建 | `src/tui/components/mcp/McpServerMenu.tsx` | 二级 server 详情 + 操作菜单（M7） |
| 新建 | `src/tui/components/mcp/MCPReconnect.tsx` | 重连中转视图（M8） |
| 新建 | `src/tui/components/mcp/McpToolsPanel.tsx` | 三级工具列表（M9） |
| 新建 | `src/tui/components/mcp/McpToolDetail.tsx` | 四级工具详情（M10） |
| 修改 | `src/commands/mcp/index.ts` | type local → menu(menu:'mcp')，删 mcp.ts |
| 删除 | `src/commands/mcp/mcp.ts` | local handler 不再需要 |
| 修改 | `src/commands/types.ts` | MenuCommand.menu 加 'mcp' |
| 修改 | `src/tui/app-hooks/useCommandMenu.ts` | menu 分发加 'mcp' 分支 + onMcpMenuOpen |
| 修改 | `src/tui/app-hooks/useKeyboardInput.ts` | isMenuOpen 加 mcpPanel 判定 |
| 修改 | `src/tui/app.tsx` | 接入 useMcpPanel；渲染面板紧随 InputBar |
| 新建 | `tests/config/mcp-disabled.test.ts` | setMcpServerDisabled 单测 |
| 新建 | `tests/mcp/manager-reconnect.test.ts` | reconnect/disable/enable 单测 |

---

## T1: 扩展 MCPServerConfig 类型（M1）

**文件：** `src/config/types.ts`
**依赖：** 无
**步骤：**
1. 在 `MCPServerConfig` 接口的 `env?` 字段后追加三个可选字段：
   - `scope?: 'user' | 'project'`（注释：来源作用域，loader 回填，YAML 不写）
   - `configFilePath?: string`（注释：来源配置文件绝对路径，loader 回填）
   - `disabled?: boolean`（注释：是否禁用，YAML 可显式写，默认 false）
2. 更新接口顶部的 JSDoc，说明这三个字段的语义与来源（scope/configFilePath 非 YAML 字段，disabled 可 YAML 显式写）。

**验证：** `npm run build` 编译通过（纯类型扩展，不影响现有代码）。

---

## T2: loadMcpServers 回填来源（M2 上半）

**文件：** `src/config/loader.ts`
**依赖：** T1
**步骤：**
1. 定位 `loadMcpServers` 函数（约 `:385`）。当前三层循环 `for (const candidate of buildMcpConfigCandidates())` 里读 `loadConfig(candidate).mcpServers ?? []` 后 `mergeMcpServers(merged, servers)`。
2. 在每次取到 `servers` 后、调 `mergeMcpServers` 前，对 `servers` 数组每条 server 回填来源：
   - 用户级文件（`candidate === buildMcpConfigCandidates()[0]`，即 `~/.smcode/config.yaml`）→ `scope: 'user'`
   - 其余（项目级 / 本地覆盖）→ `scope: 'project'`
   - 所有层：`configFilePath = path.resolve(candidate)`（绝对路径）
3. 回填后再 `mergeMcpServers(merged, serversWithSource)`。`mergeMcpServers` 的同名整对象覆盖语义天然保留最终覆盖层的 scope/configFilePath。
4. 显式 `--config <path>` 单文件分支（`if (filePath !== undefined)`）：从该文件读出的 server 全部回填 `scope: 'project'`、`configFilePath = path.resolve(filePath)`。
5. `mergeMcpServers` 函数本身不改（它做浅整对象覆盖，新字段会随对象一起带过去）。

**验证：** `npm run build` 通过。临时在 `loadMcpServers` 末尾 `console.log(JSON.stringify(merged, null, 2))` 跑一次 `node bin/smcode.js`，确认每条 server 带 scope 与 configFilePath（验证后删掉 console.log）。

---

## T3: 新增 setMcpServerDisabled 持久化（M2 下半）

**文件：** `src/config/loader.ts`
**依赖：** T1
**步骤：**
1. 在文件顶部已有的 `import { load } from 'js-yaml'` 旁补充 `import { dump } from 'js-yamp'`（合并为 `import { load, dump } from 'js-yamp'`）；补 `import { readFileSync, writeFileSync, existsSync } from 'node:fs'`（readFileSync/existsSync 已有，加 writeFileSync）。
2. 在 `loadMcpServers` 函数下方新增导出函数 `setMcpServerDisabled(name: string, disabled: boolean, configFilePath: string): void`：
   - 读文件：`const raw = readFileSync(configFilePath, 'utf-8')`；文件不存在抛 `new Error('config file not found: ' + configFilePath)`。
   - 解析：`const doc = load(raw) as Record<string, unknown>`；非对象抛错。
   - 取 `const arr = doc.mcp_servers`；非数组抛错。
   - 找 `name` 匹配项：`const idx = arr.findIndex((s) => s?.name === name)`；找不到抛 `new Error(\`server "${name}" not found in ${configFilePath}\`)`。
   - 改标记：`disabled === true` 时 `arr[idx].disabled = true`；`false` 时 `delete arr[idx].disabled`。
   - 写回：`writeFileSync(configFilePath, dump(doc, { lineWidth: -1, indent: 2 }), 'utf-8')`。
3. 写完整 JSDoc（对齐 plan M2 的接口注释）。

**验证：** `npm run build` 通过。写临时脚本：在 `tests/config/mcp-disabled.test.ts` 用 `mkdtempSync` 建临时目录，造一个含 2 个 server 的 YAML 文件，调 `setMcpServerDisabled('a', true, path)` 后重读文件，确认 a 有 `disabled: true` 且 b 不变；再调 `setMcpServerDisabled('a', false, path)`，确认 disabled 键被删除。跑 `bun test tests/config/mcp-disabled.test.ts` 通过。

---

## T4: 新建 mcp/types.ts 共享类型（plan 数据结构）

**文件：** `src/mcp/types.ts`
**依赖：** 无（纯类型）
**步骤：**
1. 新建文件，顶部标准化注释块（对齐项目模板）。
2. 定义 `McpServerStatus` 判别联合：
   ```ts
   export type McpServerStatus =
     | { type: 'connected' }
     | { type: 'failed'; error: string }
     | { type: 'disabled' };
   ```
3. 定义 `McpToolView` 接口：`fullName: string` / `displayName: string` / `description: string` / `inputSchema: Record<string, unknown>`。
4. 定义 `McpServerEntry` 接口：`name` / `scope: 'user'|'project'` / `configFilePath` / `transport: 'stdio'|'http'` / `command?` / `args?` / `url?` / `status: McpServerStatus` / `tools: McpToolView[]`。
5. 每个类型附 JSDoc 说明字段语义。

**验证：** `npm run build` 通过。

---

## T5: MCPManager 状态化 + reconnect/disable/enable（M3）

**文件：** `src/mcp/manager.ts`
**依赖：** T2, T4
**步骤：**
1. 从 `src/mcp/types.ts` `import type { McpServerEntry, McpServerStatus }`；从 `./client.js` 已有 `MCPTool` 导入。
2. 改造 `ConnectResult` 接口：
   - 删 `servers: string[]` 与 `errors: { serverName, error }[]`。
   - 加 `servers: McpServerEntry[]`（全量 server，含三态）。
   - 保留 `tools: { serverName, tool }[]` 与 `instructions`。
3. 改造 `connectAll(configs)`：
   - 对每个 cfg：
     - 若 `cfg.disabled === true`：构造 disabled 态 entry（status disabled、tools 空），push 进 `result.servers`，`continue`（不连接）。
     - 否则 try：connect → listTools → getInstructions，成功则构造 connected 态 entry（含 tools 映射成 McpToolView：`fullName = sanitizeName(name, tool.name)`、`displayName = tool.name`、透传 description/inputSchema）；client 入缓存；工具 push 进 result.tools。
     - catch：构造 failed 态 entry（status failed、error = err.message、tools 空），**不中断后续**（N5 契约）。
4. 新增 `public async reconnect(name, config): Promise<{ status: McpServerStatus; tools: MCPTool[] }>`：
   - 先 `await this._clients.get(name)?.disconnect()`（若有旧连接），从缓存删。
   - 再 `const client = new MCPClient(config); await client.connect(); const tools = await client.listTools()`，成功则入缓存、返回 `{ status: { type:'connected' }, tools }`。
   - catch：返回 `{ status: { type:'failed', error: err.message }, tools: [] }`（**不抛**）。
5. 新增 `public async disable(name): Promise<void>`：取缓存 client、disconnect、从缓存删。
6. 新增 `public async enable(name, config): Promise<{status, tools}>`：内部调 `this.reconnect(name, config)` 返回。
7. 补一个私有辅助 `buildEntry` 或内联构造，避免重复。

**验证：** `npm run build` 通过。写 `tests/mcp/manager-reconnect.test.ts`：用 `FakeProvider` 风格的手写假 MCPClient（或对真实 stdio server「echo」做连接-失败-重连），验证：① connectAll 三个 server（其中 1 个故意 command 错误必失败）→ result.servers 三个 entry、失败的 status.type==='failed'、其余 connected；② reconnect 失败 server 后 status 更新。跑 `bun test tests/mcp/manager-reconnect.test.ts` 通过。

---

## T6: use-mcp 暴露状态化 server 列表（M4）

**文件：** `src/tui/app-hooks/use-mcp.ts`
**依赖：** T5
**步骤：**
1. 改 `McpInfo` 接口（约 `:34`）：
   - `servers: string[]` → `servers: McpServerEntry[]`（从 `mcp/types.js` 导入类型）。
   - 保留 `toolCount: number`。
   - 删 `tools: McpToolEntry[]`（面板改从 server.tools 取，不再需要扁平工具列表）。
2. 改 `connectAll` 的 then 回调（约 `:89`）：
   - 不再 `if (result.servers.length > 0)` 判断，改为 `setMcpInfo({ servers: result.servers, toolCount: result.tools.length })`（即使全是 failed/disabled 也展示）。
   - 工具注册逻辑（`registry.register(new MCPToolWrapper(...))`）保留不变——只注册 connected server 的工具。
   - 失败提示逻辑（`session.addSystemReminder` for errors）删掉（面板会显示 failed 态，不再用 system-reminder 告知连接错误）。
3. 删 `McpToolEntry` 接口（不再用）。
4. 更新 `CommandContext` 里 `mcpInfo` 的类型（`src/commands/types.ts:114`）同步：servers 改 `McpServerEntry[]`、删 tools——但 `/status` 命令可能用旧字段，需检查 `commands/status/status.ts` 是否引用 `mcpInfo.servers`/`mcpInfo.toolCount`，保持其兼容（仍展示总数）。

**验证：** `npm run build` 通过。`grep -rn "mcpInfo" src/` 检查所有引用点已更新。`npm start` 启动，若配了 MCP server 看不到报错即说明数据流通。

---

## T7: 新建 MCPListPanel 一级面板（M6）

**文件：** `src/tui/components/mcp/MCPListPanel.tsx`
**依赖：** T4（类型）
**步骤：**
1. 新建目录 `src/tui/components/mcp/`。
2. 新建 `MCPListPanel.tsx`，顶部标准化注释块。
3. import：`React`、`{ Box, Text, useInput } from '@smai-kit/smink'`、`{ theme } from '../../theme.js'`、`{ USER_POINTER, CHECKMARK, CROSS_MARK, RADIO_OFF } from '../constants/figures.js'`（先 grep `constants/figures.ts` 确认叉号/空心圆的常量名，若无则用 `figures` 包或 Unicode 字符 `✗`/`◯` 内联）、`type { McpServerEntry } from '../../../mcp/types.js'`。
4. 定义 Props 接口 `{ servers, selectedIndex, onSelect, onCancel }`。
5. 渲染：
   - 外层 `<Box flexDirection="column">`。
   - 标题 `<Text color={theme.primary} bold>Manage MCP servers</Text>` + 副标题 `<Text color={theme.dim}>{servers.length} {servers.length===1?'server':'servers'}</Text>`，`<Box marginBottom={1}>`。
   - 分组：先 `scope==='project'` 后 `scope==='user'`；组内 `servers.filter(s=>s.scope===X).sort((a,b)=>a.name.localeCompare(b.name))`。
   - 每组：`<Box paddingLeft={2}><Text bold>Project MCPs</Text><Text dimColor> ({path})</Text></Box>`（组标题），空组跳过。
   - 每行 server：`❯ ` 或 `  `（selectedIndex 匹配全局索引）+ name（selectedIndex 匹配则 suggestion 色）+ ` · ` + 状态图标（connected→`<Text color={theme.success}>{CHECKMARK}</Text>`，failed→`<Text color={theme.error}>✗</Text>`，disabled→`<Text color={theme.dim}>○</Text>`）+ 状态文字（dim，非选中；选中跟随 suggestion）。整行未选中时 `·` 之后部分用 dim。
   - 底部键盘提示 `<Box paddingX={1}><Text dimColor italic>↑↓ navigate · Enter confirm · Esc cancel</Text></Box>`。
6. `useInput`：↑ 改 selectedIndex 循环上移（调 hook 提供的回调）、↓ 下移、Enter 调 onSelect(全局索引)、Esc/Ctrl+C 调 onCancel。selectedIndex 由父层（useMcpPanel）传入并通过回调改，组件内不持有。

**验证：** `npm run build` 通过。暂无法独立渲染（需父层接线），T12 集成时端到端验证视觉。

---

## T8: 新建 McpServerMenu 二级面板（M7）

**文件：** `src/tui/components/mcp/McpServerMenu.tsx`
**依赖：** T4
**步骤：**
1. 新建文件，注释块。
2. import：React、`{ Box, Text, useInput } from '@smai-kit/smink'`、`{ theme }`、figures 常量、`McpServerEntry` 类型。
3. Props：`{ server: McpServerEntry; toolCount: number; selectedActionIndex: number; onSelectAction: (action) => void; onBack: () => void }`。
4. 计算 `capitalizedName = server.name.charAt(0).toUpperCase() + server.name.slice(1)`。
5. 动态构造 actions 数组（`{key,label}[]`）：
   - `server.status.type === 'connected' && toolCount > 0` → push `{key:'tools', label:'View tools'}`。
   - `server.status.type !== 'disabled'` → push `{key:'reconnect', label:'Reconnect'}`。
   - `server.status.type === 'disabled'` → push `{key:'toggle-enabled', label:'Enable'}`；否则 push `{key:'toggle-enabled', label:'Disable'}`。
6. 渲染：
   - 外层 `<Box flexDirection="column" borderStyle="round" paddingX={1}>`。
   - 标题 `<Box marginBottom={1}><Text bold>{capitalizedName} MCP Server</Text></Box>`。
   - 键值对清单（每行 `<Box>`）：
     - Status：`<Text bold>Status: </Text>` + 图标+文字（图标色规则同 T7）。
     - stdio（`server.transport==='stdio'`）：Command 行 `<Text bold>Command: </Text><Text dimColor>{server.command}</Text>`；Args 行（仅 `server.args?.length>0`）。
     - http（`server.transport==='http'`）：URL 行 `<Text bold>URL: </Text><Text dimColor>{server.url}</Text>`。
     - Config location：`<Text bold>Config location: </Text><Text dimColor>{server.configFilePath}</Text>`。
     - Tools 行（仅 connected 且 toolCount>0）：`<Text bold>Tools: </Text><Text dimColor>{toolCount} tools</Text>`。
   - 操作菜单（`<Box marginTop={1}>`）：遍历 actions，每项 `❯ ` / `  `（selectedActionIndex 匹配）+ `N. ` + label，选中 suggestion 色。
   - 关闭外层 Box。
   - 底部键盘提示 `<Box marginTop={1}><Text dimColor italic>↑↓ navigate · Enter select · Esc back</Text></Box>`。
7. `useInput`：↑↓ 在 actions 数组内循环（调父层回调改 selectedActionIndex）、Enter 调 `onSelectAction(actions[selectedActionIndex].key)`、Esc 调 onBack。

**验证：** `npm run build` 通过。

---

## T9: 新建 MCPReconnect 重连中转（M8）

**文件：** `src/tui/components/mcp/MCPReconnect.tsx`
**依赖：** 无
**步骤：**
1. 新建文件，注释块。
2. import React、`{ Box, Text } from '@smai-kit/smink'`、`{ theme }`。先 grep 项目里现有 Spinner 用法（`useTurnProgress` 或 smink 的 Spinner）——若 smink 导出 `Spinner` 直接用，否则用 `<Text color={theme.suggestion}>⠋</Text>` 静态字符（或从 useTurnProgress 取 currentSpinner）。
3. Props：`{ serverName: string }`。
4. 渲染：
   ```
   <Box flexDirection="column" gap={1} padding={1}>
     <Text>Reconnecting to <Text bold>{serverName}</Text></Text>
     <Box><Spinner/><Text> Restarting MCP server process</Text></Box>
     <Text dimColor>This may take a few moments.</Text>
   </Box>
   ```
5. 不处理键盘（重连中屏蔽）。

**验证：** `npm run build` 通过。

---

## T10: 新建 McpToolsPanel 三级 + McpToolDetail 四级（M9 + M10）

**文件：** `src/tui/components/mcp/McpToolsPanel.tsx`、`src/tui/components/mcp/McpToolDetail.tsx`
**依赖：** T4
**步骤：**

**McpToolsPanel.tsx（三级）：**
1. 新建，注释块。import React、smink、theme、figures、McpServerEntry 类型。
2. Props：`{ server, selectedIndex, onSelect, onBack }`。
3. 渲染：
   - 标题 `<Text primary bold>Tools for {server.name}</Text>` + 副标题 `<Text dim>{server.tools.length} tools</Text>`。
   - 若 `server.tools.length === 0`：`<Text dimColor>No tools available</Text>`。
   - 否则遍历 `server.tools`：每项 `❯ `/`  ` + `displayName`（选中 suggestion）+ 右侧或次行 dim 描述摘要（超 80 字符截断加 `…`，复用 ch16 `summarizeDescription` 逻辑——把那段函数从 mcp.ts 拿过来或内联）。
   - 底部键盘提示 `↑↓ navigate · Enter select · Esc back`。
4. `useInput`：↑↓ 循环、Enter 调 onSelect(工具在数组中的下标)、Esc 调 onBack。

**McpToolDetail.tsx（四级）：**
1. 新建，注释块。import React、smink、theme、McpToolView 类型。
2. Props：`{ tool: McpToolView; serverName: string; onBack: () => void }`。
3. 渲染：
   - 标题 `<Text primary bold>{tool.displayName}</Text>` + 副标题 `<Text dim>{serverName}</Text>`。
   - `<Box><Text bold>Tool name: </Text><Text dimColor>{tool.displayName}</Text></Box>`。
   - `<Box><Text bold>Full name: </Text><Text dimColor>{tool.fullName}</Text></Box>`。
   - 若 description 非空：`<Box flexDirection="column" marginTop={1}><Text bold>Description:</Text><Text wrap="wrap">{tool.description}</Text></Box>`。
   - 若 inputSchema 有 properties 且非空：`<Box flexDirection="column" marginTop={1}><Text bold>Parameters:</Text><Box marginLeft={2} flexDirection="column">{...}</Box></Box>`，每个属性一行：`• key` + required 时 `<Text dimColor> (required)</Text>` + `: ` + `<Text dimColor>{type}</Text>` + description 时 `<Text dimColor> - {desc}</Text>`。required 数组从 `inputSchema.required` 取。
   - 底部键盘提示 `<Text dimColor italic>Esc go back</Text>`。
4. `useInput`：仅 Esc/Ctrl+C 调 onBack（无选项导航）。

**验证：** `npm run build` 通过。

---

## T11: 新建 useMcpPanel 面板编排 hook（M5）

**文件：** `src/tui/app-hooks/use-mcp-panel.ts`
**依赖：** T2, T3, T5, T6, T7–T10（组件）
**步骤：**
1. 新建文件，注释块。
2. import：React `{ useCallback, useRef, useState }`、types（MCPViewState/McpServerEntry）、`MCPManager`、`MCPServerConfig`、`ToolRegistry`、`ConversationSession`、`setMcpServerDisabled`、`MCPToolWrapper`、`sanitizeName`。
3. 定义 `UseMcpPanelParams` 与 `McpPanelApi`（对齐 plan M5 接口）。
4. 定义 `MCPViewState` 判别联合（list / server-menu / tools / tool-detail / reconnecting）。
5. 实现：
   - `const [viewState, setViewState] = useState<MCPViewState | null>(null)`。
   - `const [selectedServerIndex, setSelectedServerIndex] = useState(0)`。
   - `const [selectedActionIndex, setSelectedActionIndex] = useState(0)`。
   - `const [selectedToolIndex, setSelectedToolIndex] = useState(0)`。
   - `const [servers, setServers] = useState<McpServerEntry[]>(initialServers)`（initialServers 来自 useMcp，props 传入；变化时同步——用 useEffect 或直接 derived）。
   - 用 ref 持有 manager/configs/registry/session/onAnnounce/onClearInput（避免 effect 抖动）。
   - `openList`：setViewState({type:'list'})；重置各 selectedIndex 为 0。
   - `closePanel`：setViewState(null)；onClearInput()。
   - `selectServer(name)`：setViewState({type:'server-menu', serverName:name})；setSelectedActionIndex(0)。
   - `openTools(serverName)`：setViewState({type:'tools', serverName})；setSelectedToolIndex(0)。
   - `selectTool(serverName, toolIndex)`：setViewState({type:'tool-detail', serverName, toolIndex})。
   - `backToList/backToServerMenu/backToTools`：setViewState 对应回退态。
   - `reconnect(serverName)`：
     - setViewState({type:'reconnecting', serverName})。
     - 异步：取 config（configs.find(c=>c.name===serverName)）；`const res = await managerRef.current.reconnect(serverName, config)`。
     - 更新 servers：把该 server 的 status 与 tools 刷新（success 时重注册工具到 registry）。
     - setServers(newServers)；setViewState({type:'server-menu', serverName})；onAnnounce(成功/失败消息)。
   - `disable(serverName)`：
     - 异步：取 configFilePath；`setMcpServerDisabled(serverName, true, configFilePath)`（try/catch，失败 onAnnounce 错误并 return）。
     - `await managerRef.current.disable(serverName)`。
     - 从 registry 注销该 server 的工具（遍历 `registry.listTools()` 过滤 `name.startsWith('mcp__'+sanitize(serverName)+'__')`——需 registry 支持 unregister，若无则看下一步备注）。
     - 更新 servers（该 server status→disabled、tools→[]）；setServers；setViewState({type:'list'})；onAnnounce(`MCP server "<name>" disabled`)。
   - `enable(serverName)`：对称——`setMcpServerDisabled(name,false,path)` → `manager.enable(name,config)` → 成功则注册工具 → 更新 servers → setViewState list → onAnnounce。
   - `refreshServers(newServers)`：setServers(newServers)（供 useMcp 数据变化时回灌）。
6. 返回 api 对象含 isOpen = viewState !== null。

**备注（registry.unregister）**：检查 `ToolRegistry` 是否有 unregister 方法（grep 显示无）。若没有，T11 前需在 `src/tools/registry.ts` 加 `public unregister(name: string): boolean { return this._tools.delete(name); }`（同时清理 `_discovered`）。此为隐含子步骤。

**验证：** `npm run build` 通过。单测可选（hook 测需 React Testing Library，项目约定不测渲染，可跳过，T12 端到端验证）。

---

## T12: 命令接线 + App 接入 + 键盘让位（集成）

**文件：** `src/commands/mcp/index.ts`、`src/commands/types.ts`、`src/tui/app-hooks/useCommandMenu.ts`、`src/tui/app-hooks/useKeyboardInput.ts`、`src/tui/app.tsx`
**依赖：** T6, T11, T7–T10
**步骤：**

**12a. 命令元数据改型：**
1. `src/commands/mcp/index.ts`：把 `type: 'local'` + `load` 改为 `type: 'menu', menu: 'mcp'`。删 `load` 字段。更新 description 为「管理 MCP server（查看 / 重连 / 禁用）」。
2. `src/commands/mcp/mcp.ts`：删除整个文件（local handler 不再用）。若 `src/commands/index.ts` 有 `import './mcp/mcp.js'` 之类引用则清理（grep 确认无）。
3. `src/commands/types.ts`：`MenuCommand.menu` 字段类型从 `'providers' | 'models'` 改为 `'providers' | 'models' | 'mcp'`。

**12b. 命令分发加 mcp 分支：**
4. `src/tui/app-hooks/useCommandMenu.ts`：
   - `UseCommandMenuParams` 加 `onMcpMenuOpen: () => void`（约 `:57` 后加）。
   - 解构处（`:94` 附近）加 `onMcpMenuOpen`。
   - menu 分发处（`:181-190`）：把 `if (command.menu === 'providers') {...} else {...}` 改为三分支：`if providers → onProviderMenuOpen; else if models → onModelMenuOpen; else if mcp → onMcpMenuOpen`。
   - useCallback 依赖数组加 `onMcpMenuOpen`（`:224` 附近）。

**12c. 键盘让位：**
5. `src/tui/app-hooks/useKeyboardInput.ts`：
   - `UseKeyboardInputParams` 加 `mcpPanelOpen: boolean`（约 `:80` params 列表）。
   - `isMenuOpen()`（`:94`）改为 `providerModel.menuState !== null || planDialogOpen || permissionDialogOpen || mcpPanelOpen`。

**12d. App 接入：**
6. `src/tui/app.tsx`：
   - import `useMcpPanel`、面板组件（MCPListPanel/McpServerMenu/MCPReconnect/McpToolsPanel/McpToolDetail）。
   - 在 `useMcp` 调用后（grep 定位）加 `const mcpPanel = useMcpPanel({ servers: mcp.mcpInfo?.servers ?? [], manager, configs: mcpServers, registry, session: chat.session, onAnnounce: (msg)=>chat.appendAssistantText(msg), onClearInput: ()=>setInput('') })`（manager 从 useMcp 暴露——需确认 use-mcp 是否 return managerRef，若无则 T6 顺带 export）。
   - `useCommandMenu` 装配（`:316`）加 `onMcpMenuOpen: () => mcpPanel.openList()`。
   - `useKeyboardInput` 装配（`:347`）加 `mcpPanelOpen: mcpPanel.isOpen`。
   - 渲染区（`:477` providerModel.menuState 条件渲染旁）：加 `mcpPanel.viewState &&` 条件渲染块，switch viewState.type 渲染对应面板组件，position 紧随 InputBar、在 providerModel OverlayMenu 之前或之后均可（建议之后，MCP 是主操作场景）。
   - 传参：MCPListPanel 传 servers/selectedServerIndex/onSelect(调 mcpPanel.selectServer)/onCancel(mcpPanel.closePanel)；McpServerMenu 传 server(按 serverName 查)/toolCount/selectedActionIndex/onSelectAction（'tools'→openTools; 'reconnect'→reconnect; 'toggle-enabled'→disable/enable）/onBack(backToList)；MCPReconnect 传 serverName；McpToolsPanel 传 server/selectedToolIndex/onSelect(selectTool)/onBack(backToServerMenu)；McpToolDetail 传 tool(按 toolIndex 查)/serverName/onBack(backToTools)。

**验证：** `npm run build` 通过。`npm start` 启动，输入 `/mcp`：
- 一级面板弹出，server 按 Project/User 分组，状态图标颜色正确（AC1）。
- ↑↓ 移动 ❯、Enter 进二级、Esc 关闭（AC2）。
- 二级面板字段齐全、操作菜单三项（AC3）。
- 配置一个错误 server，验证 failed 三态隔离（AC11）。
- Disable 后查看配置文件已写 disabled: true，重启后该 server 不连接（AC5）。

---

## 执行顺序

```
T1 (types) ─┬─► T2 (loader 回填) ─┬─► T5 (manager) ─► T6 (use-mcp) ─┐
            └─► T3 (disabled 持久化) ──────────────────────────────┤
                                                                    ├─► T11 (useMcpPanel) ─┐
T4 (mcp/types) ─► T7 (ListPanel)                                    │                      │
              ─► T8 (ServerMenu)                                    │                      │
              ─► T9 (Reconnect)                                     │                      ├─► T12 (集成) ─► checklist
              ─► T10 (Tools+Detail) ────────────────────────────────┘                      │
                                                                                          │
            (T11 隐含：registry.unregister 子步骤) ────────────────────────────────────────┘
```

- **T1–T4 可并行**（纯类型/无相互依赖）。
- **T7–T10 可并行**（组件只依赖 T4 类型）。
- **T5 依赖 T2+T4**；**T6 依赖 T5**；**T11 依赖全部前置**；**T12 依赖 T6+T11+T7–T10**。
- T3 与 T5 都用到 T1，但 T3（持久化）与 T5（连接）相互独立，可并行。
- 建议执行序：T1 → (T2‖T3‖T4) → (T5‖T7‖T8‖T9‖T10) → T6 → T11 → T12。
