# MCP 交互式管理面板 Plan

> 基于 ch16 已批准的 spec.md（F1–F7 / N1–N5 / AC1–AC11）。本 plan 定义架构、接口、数据结构与文件组织，供 task.md 拆解执行。

## 架构概览

本章把 `/mcp` 从「local 命令 + 纯文本 handler」升级为「menu 命令 + 多级 React 面板」。整体分四层：

```
命令层（commands/）
  └─ mcp 从 local 改为 menu(menu:'mcp')；App 层在 menu 分发处加 'mcp' 三分支持支

数据层（mcp/）
  ├─ MCPServerConfig 增 scope（user/project）+ configFilePath + disabled 字段
  ├─ loader.loadMcpServers 记录每条 server 的来源文件路径与 scope
  └─ MCPManager 升级：连接结果带状态 + 来源映射；新增 reconnect / setEnabled

面板层（tui/components/mcp/）★ 本章核心
  ├─ MCPListPanel         一级：server 列表（按 Project/User 分组）
  ├─ McpServerMenu        二级：详情 + 操作菜单（View tools / Reconnect / Disable）
  ├─ McpToolsPanel        三级：工具列表
  ├─ McpToolDetail        四级：工具详情（name/fullName/description/parameters）
  └─ MCPReconnect         重连中转场（Spinner）

编排层（tui/app-hooks/use-mcp-panel.ts）★ 本章新增
  └─ 面板状态机 + 选中索引 + 各级 Enter/Esc 跳转 + 重连/禁用副作用分发
```

复用既有：OverlayMenu 的视觉风格（`theme.suggestion` / `theme.success` / `theme.dim`）、`useInput` 自处理键盘模式、App 层 `isMenuOpen()` 让位机制、ch16 的 `MCPClient` 连接握手与 `MCPToolWrapper`。

**关键决策：不嵌进 `providerModel.menuState`**。MCP 面板有四层级联 + 重连/禁用副作用，复杂度远超 Provider/Model 的单级选择，强行塞进 `providerModel` 会污染那个 hook。改为独立 `useMcpPanel` hook + 独立面板组件树，但渲染位置（InputBar 正下方）与键盘让位机制（`isMenuOpen`）与既有 OverlayMenu 一致。

## 核心数据结构

### McpServerStatus（server 连接状态判别联合）

```ts
/** server 当前的连接状态（面板渲染与重连/禁用副作用都依据它） */
type McpServerStatus =
  | { type: 'pending' }                        // … connecting（灰，连接中）
  | { type: 'connected' }                      // ✓ connected（绿）
  | { type: 'failed'; error: string }          // ✗ failed（红），带原因
  | { type: 'disabled' };                      // ○ disabled（灰）
```

- 四态：pending（连接中，/mcp 面板即时展示用）/ connected / failed / disabled。
- `failed` 带 `error`，供二级面板可选展示（spec F2 要求「失败时追加失败原因」）。

### McpServerEntry（面板消费的 server 完整视图）

```ts
/** 面板与 hook 间传递的单个 server 完整信息（loader 产出 + manager 补状态） */
interface McpServerEntry {
  /** server 名（命名空间 key） */
  name: string;
  /** 来源作用域：user → User MCPs 组，project → Project MCPs 组 */
  scope: 'user' | 'project';
  /** 来源配置文件绝对路径（面板 Config location 字段 + 分组标题注释用） */
  configFilePath: string;
  /** 传输类型：command 存在 → stdio；url 存在 → http */
  transport: 'stdio' | 'http';
  /** stdio：启动命令（http 为 undefined） */
  command?: string;
  /** stdio：参数数组（http 为 undefined） */
  args?: string[];
  /** http：远程地址（stdio 为 undefined） */
  url?: string;
  /** 当前连接状态 */
  status: McpServerStatus;
  /** 该 server 提供的工具（connected 时非空，其余态为空数组） */
  tools: McpToolView[];
}

/** 面板消费的工具视图（比 ch16 的 MCPTool 精简，只保留展示字段） */
interface McpToolView {
  /** 完整名（mcp__<server>__<tool> 净化后） */
  fullName: string;
  /** 净化显示名（去掉 mcp__<server>__ 前缀的部分） */
  displayName: string;
  /** 工具描述（透传远端，可能为空串） */
  description: string;
  /** 远端参数 schema（透传，详情面板 Parameters 段用） */
  inputSchema: Record<string, unknown>;
}
```

### MCPViewState（面板状态机判别联合）

```ts
/** MCP 面板当前所处层级（useMcpPanel 用它驱动渲染哪一级组件） */
type MCPViewState =
  | { type: 'list' }                                              // 一级
  | { type: 'server-menu'; serverName: string }                   // 二级
  | { type: 'tools'; serverName: string }                         // 三级
  | { type: 'tool-detail'; serverName: string; toolIndex: number } // 四级
  | { type: 'reconnecting'; serverName: string };                  // 重连中转
```

- `toolIndex` 用工具在 `server.tools` 数组中的下标定位，避免按名模糊匹配。
- `reconnecting` 单独成态，使二级面板整块替换为 Spinner 视图、屏蔽键盘重复触发。

## 模块设计

### M1：config/types.ts —— MCPServerConfig 扩字段

**职责**：让配置层携带来源与禁用信息。

**改动**：`MCPServerConfig` 新增三个可选字段：

```ts
export interface MCPServerConfig {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  /** ch17：来源作用域（loader 解析时填，YAML 不写） */
  scope?: 'user' | 'project';
  /** ch17：来源配置文件绝对路径（loader 解析时填，YAML 不写） */
  configFilePath?: string;
  /** ch17：是否禁用（YAML 可显式写 disabled: true；默认 false） */
  disabled?: boolean;
}
```

- `scope` / `configFilePath` 由 loader 在解析后回填，YAML 用户不写这两个字段。
- `disabled` 允许 YAML 显式写（用户手写或 ch17 持久化写入），loader 透传。

**对外接口**：无新增导出，仅扩字段。

### M2：config/loader.ts —— 来源记录 + 禁用持久化

**职责**：
1. `loadMcpServers` 合并时为每条 server 回填 `scope` 与 `configFilePath`。
2. 新增 `setMcpServerDisabled(name, disabled)`：在正确的来源文件中改写 `disabled` 标记并落盘。

**来源回填规则**（`loadMcpServers` 内）：
- 用户级文件（`~/.smcode/config.yaml`）产出的 server → `scope: 'user'`，`configFilePath` = 该文件绝对路径。
- 项目级 / 本地覆盖文件产出的 server → `scope: 'project'`，`configFilePath` = 该文件绝对路径。
- 同名 server 经 `mergeMcpServers` 整对象覆盖后，以**最终覆盖层**的 scope/configFilePath 为准（本地覆盖 > 项目级 > 用户级）。
- 显式 `--config <path>` 单文件模式 → 全部 `scope: 'project'`，`configFilePath` = 该文件。

**禁用持久化接口**：

```ts
/**
 * 把指定 server 的 disabled 标记写回它的来源配置文件
 *
 * 读来源文件 → 解析为对象 → 找到 mcp_servers[] 中 name 匹配项 →
 * 设 disabled 字段 → 重新序列化为 YAML 写回。保留其它字段结构。
 *
 * @param name - server 名
 * @param disabled - true 置禁用标记，false 移除（删 disabled 键）
 * @param configFilePath - 来源文件绝对路径
 * @throws {Error} 文件不可读/不可写、或 server 不在该文件中时
 */
export function setMcpServerDisabled(
  name: string,
  disabled: boolean,
  configFilePath: string,
): void;
```

- 用 `js-yaml` 的 `load` + `dump` 往返，`dump` 时保持 2 空格缩进、行宽不截断（`lineWidth: -1`）。
- `disabled=false` 时从条目对象 `delete` 掉 `disabled` 键，避免冗余字段。
- 写入失败抛错，由调用方（面板层）catch 后转消息提示，不静默吞。

### M3：mcp/manager.ts —— 状态化连接 + 重连 + 启停

**职责**：升级连接管理器，输出带状态的 server 视图，并支持单点重连与禁用。

**改动**：

1. `ConnectResult` 扩展为带状态与来源：

```ts
export interface ConnectResult {
  /** 所有 server 的连接结果（成功/失败/disabled 都进此列表，按配置顺序） */
  servers: McpServerEntry[];
  /** 成功连接的工具，附来源 server 名（保持原结构供 registry 注册） */
  tools: { serverName: string; tool: MCPTool }[];
  /** server 使用说明（保持原结构） */
  instructions: { serverName: string; text: string }[];
}
```

- `servers` 取代原 `servers: string[]` + `errors`。disabled 态的 server 也进列表（status 为 disabled、tools 为空）。
- **N5 失败隔离契约固化**：`connectAll` 内对每个 server 的 try/catch 包住 connect→listTools 全程，单个失败只把该 server 标 failed 并 `continue`，不影响后续。

2. 新增 `reconnect(name)`：

```ts
/**
 * 重连指定 server：先断开旧连接（若有），再重新 connect + listTools
 *
 * 失败隔离：只影响目标 server，不触碰其它 client。
 * @param name - server 名
 * @returns 新的连接结果（含状态与工具）；失败时 status.type === 'failed'
 */
public async reconnect(
  name: string,
  config: MCPServerConfig,
): Promise<{ status: McpServerStatus; tools: MCPTool[] }>;
```

- 失败不抛，包成 `{ type: 'failed', error }` 返回（让面板统一处理）。

3. 新增 `disable(name)` / `enable(name)`：

```ts
/** 断开指定 server 并从缓存移除（运行时禁用） */
public async disable(name: string): Promise<void>;

/** 重新连接指定 server（运行时启用，复用 reconnect） */
public async enable(
  name: string,
  config: MCPServerConfig,
): Promise<{ status: McpServerStatus; tools: MCPTool[] }>;
```

- `disable` 仅做运行时断开；持久化由面板层调 `setMcpServerDisabled`。
- `enable` = 运行时连接 + 持久化移除标记。

### M4：tui/app-hooks/use-mcp.ts —— 暴露状态化 server 列表

**职责**：升级 ch16 的 `useMcp`，把 `McpInfo` 从「只记成功 server」改为「记录全部 server 含状态」，供面板消费。

**改动**：

```ts
export interface McpInfo {
  /** 全部 server 视图（含 pending/connected/failed/disabled，按配置顺序） */
  servers: McpServerEntry[];
  /** 已注册到 registry 的工具总数（仅 connected server 的工具计入） */
  toolCount: number;
}
```

- `useMcp` 在 effect 开始时**立即**用配置构造 pending 态 mcpInfo（`buildPendingEntry`：disabled 配置标 disabled、其余标 pending、tools 为空），让 /mcp 面板无需等连接完成即可展示所有 server（状态 connecting…）。
- `connectAll` 返回后，按 `result.servers` 用真实状态（connected/failed/disabled）覆盖 pending 态，仍只把成功工具注册进 registry（保持 ch16 行为）。
- disabled server（`config.disabled === true`）在 `connectAll` 阶段直接跳过连接、status 标 disabled。

### M5：tui/app-hooks/use-mcp-panel.ts ★ 本章新增

**职责**：MCP 面板的编排中枢——状态机、键盘跳转、重连/禁用副作用分发。

**对外接口**：

```ts
export interface UseMcpPanelParams {
  /** server 列表（来自 useMcp.mcpInfo.servers，每次状态变化都重渲染） */
  servers: McpServerEntry[];
  /** MCPManager 引用（用于 reconnect/disable/enable） */
  manager: MCPManager | null;
  /** server 配置（用于 reconnect/enable 时传 config） */
  configs: MCPServerConfig[];
  /** 工具注册中心（disable 时注销工具，enable 时注册） */
  registry: ToolRegistry;
  /** 会话历史（禁用/启用/重连成功后注入 system-reminder） */
  session: ConversationSession;
  /** 追加提示到展示流（成功/失败消息） */
  onAnnounce: (msg: string) => void;
  /** 关闭面板时清空输入框 */
  onClearInput: () => void;
}

export interface McpPanelApi {
  /** 面板是否激活（供 app.tsx 的 isMenuOpen 让位 + 条件渲染） */
  readonly isOpen: boolean;
  /** 当前面板状态机 */
  readonly viewState: MCPViewState;
  /** 打开一级面板（/mcp 命令触发） */
  readonly openList: () => void;
  /** 关闭整个面板（Esc 在一级面板时） */
  readonly closePanel: () => void;
  /** 进入二级（选中 server） */
  readonly selectServer: (name: string) => void;
  /** 二级 Esc 返回一级 */
  readonly backToList: () => void;
  /** 二级 → 三级（View tools） */
  readonly openTools: (serverName: string) => void;
  /** 三级 → 四级（选中工具） */
  readonly selectTool: (serverName: string, toolIndex: number) => void;
  /** 三级/四级 Esc 返回上一级 */
  readonly backToServerMenu: (serverName: string) => void;
  /** 四级 Esc 返回三级 */
  readonly backToTools: (serverName: string) => void;
  /** 执行重连（切到 reconnecting 态 → 异步 reconnect → 回二级 + announce） */
  readonly reconnect: (serverName: string) => void;
  /** 执行禁用（持久化 + 运行时断开 + 刷新状态） */
  readonly disable: (serverName: string) => void;
  /** 执行启用（持久化移除 + 运行时连接 + 刷新状态） */
  readonly enable: (serverName: string) => void;
  /** 重连/禁用/启用完成后，重算 server 列表（驱动面板刷新） */
  readonly refreshServers: (servers: McpServerEntry[]) => void;
}
```

**状态管理要点**（实现修正版）：
- `viewState` 用 `useState<MCPViewState | null>`（null = 面板关闭）。
- `servers` 是**双源 state**：① 外部 `useMcp.mcpInfo.servers`（连接完成后的 source of truth）；② 重连/禁用/启用副作用的局部更新。用 `useEffect(() => setServers(externalServers), [externalServers])` 同步外部变化——**不能用 `useState(initialServers)` 只取首次值**（useMcp 的 connectAll 是 fire-and-forget 异步，App 挂载时 mcpInfo 还是 null，首取值会是空数组，导致面板永远显示 0 servers）。
- 重连/禁用/启用副作用完成后调内部 `applyServerUpdate(name, status, tools)` 局部更新对应 server 条目（不整体替换，避免覆盖并发的外部更新）。
- `manager` / `configs` / `registry` / `onAnnounce` 通过 ref 持有，避免 effect 依赖抖动（对齐 `useMcp` 现有风格）。

### M6：tui/components/mcp/MCPListPanel.tsx ★ 本章新增

**职责**：渲染一级 server 列表（spec F1）。

**Props**：

```ts
interface MCPListPanelProps {
  servers: McpServerEntry[];
  selectedIndex: number;
  onSelect: (index: number) => void;   // Enter
  onCancel: () => void;                 // Esc
}
```

**渲染要点**（对齐参考实现 + 复用 smcode 主题色）：
- 顶部标题 `Manage MCP servers`（`theme.primary` 粗体）+ 副标题 `N servers`（`theme.dim`）。
- 按 scope 分组：先 Project MCPs（`scope === 'project'`），后 User MCPs（`scope === 'user'`），组内按 name 字母序。空组跳过。
- 组标题：`paddingLeft={2}`，粗体 + ` (来源路径)` 用 `theme.dim`。
- 每行格式：选中 `❯ `（`theme.suggestion`）/ 未选中 `  `；server 名（选中态 suggestion 色）；` · `（未选中 dim，选中跟随）；状态图标 `✓`/`✗`/`○`（分别 success/error/dim）；状态文字 connected/failed/disabled（dim）。
- 底部键盘提示行（`paddingX={1}`，`theme.dim` 斜体）：`↑↓ navigate` · `Enter confirm` · `Esc cancel`。

**键盘处理**：用 `@smai-kit/smink` 的 `useInput`（与 OverlayMenu 一致），自处理 ↑↓/Enter/Esc，不依赖 keybinding 引擎。`selectedIndex` 由 `useMcpPanel` 持有，组件 `useInput` 内调回调让 hook 改 state。

### M7：tui/components/mcp/McpServerMenu.tsx ★ 本章新增

**职责**：渲染二级 server 详情 + 操作菜单（spec F2）。

**Props**：

```ts
interface McpServerMenuProps {
  server: McpServerEntry;
  toolCount: number;
  selectedActionIndex: number;
  onSelectAction: (action: 'tools' | 'reconnect' | 'toggle-enabled') => void;
  onBack: () => void;
}
```

**渲染要点**（对齐参考实现）：
- 外层 `<Box flexDirection="column" borderStyle="round" paddingX={1}>`（圆角边框）。
- 顶部标题 `<Name> MCP Server`（name 首字母大写，粗体）。
- 键值对清单（每行 `<Text bold>Label: </Text><Text dimColor>value</Text>`）：
  - Status：图标 + 文字（图标色规则同 F1）。
  - Command / Args（stdio）/ URL（http）。
  - Config location：`server.configFilePath`。
  - Tools：`<N> tools`（仅 connected 且 toolCount > 0）。
- 操作菜单：按条件构造 `['tools','reconnect','toggle-enabled']` 子集，每项 `❯ N. Label` / `  N. Label`，选中 suggestion 色。
- 底部键盘提示行：`↑↓ navigate` · `Enter select` · `Esc back`。

**动态选项**：
- `tools` 仅 `status.type === 'connected' && toolCount > 0` 出现。
- `reconnect` 仅 `status.type !== 'disabled'` 出现。
- `toggle-enabled`：disabled 显示 `Enable`，其余显示 `Disable`。

**键盘处理**：`useInput` 自处理，选中索引在三项动态列表内循环。`onSelectAction` 把语义动作交给 hook 分发（避免组件直接调 reconnect/disable）。

### M8：tui/components/mcp/MCPReconnect.tsx ★ 本章新增

**职责**：重连中转视图（spec F5）。

**Props**：

```ts
interface MCPReconnectProps {
  serverName: string;
}
```

**渲染**：`Reconnecting to <name>` + `<Spinner/> Restarting MCP server process` + dimColor `This may take a few moments.`（复用 `@smai-kit/smink` 的 Spinner 或 smcode 既有 Spinner 常量）。

**键盘处理**：不处理（重连中屏蔽，防重复触发）。

### M9：tui/components/mcp/McpToolsPanel.tsx ★ 本章新增

**职责**：渲染三级工具列表（spec F3）。

**Props**：

```ts
interface McpToolsPanelProps {
  server: McpServerEntry;
  selectedIndex: number;
  onSelect: (toolIndex: number) => void;
  onBack: () => void;
}
```

**渲染要点**：
- 标题 `Tools for <name>`（primary 粗体）+ 副标题 `N tools`（dim）。
- 工具列表每项：`❯ ` / `  ` 前缀（suggestion 色）+ `displayName`（选中 suggestion，否则默认）+ 次行或右侧 dim 描述摘要（超长截断到 80 字符，对齐 ch16 `summarizeDescription` 逻辑）。
- **分页**：`MAX_VISIBLE = 5`，用 `getScrollWindow(selectedIndex, toolCount, MAX_VISIBLE)` 取选中项居中的滚动窗口，只渲染窗口内条目；窗口上方还有更多时第一行指针位显示 `↑`（dim），下方还有更多时最后一行显示 `↓`（对齐 OverlayMenu 滚动箭头视觉）。
- 空列表：dimColor `No tools available`。
- 底部键盘提示：`↑↓ navigate` · `Enter select` · `Esc back`。

### M10：tui/components/mcp/McpToolDetail.tsx ★ 本章新增

**职责**：渲染四级工具详情（spec F4）。

**Props**：

```ts
interface McpToolDetailProps {
  tool: McpToolView;
  serverName: string;
  onBack: () => void;
}
```

**渲染要点**（完整对齐参考）：
- 标题 `displayName`（primary 粗体）+ 副标题 `serverName`（dim）。
- `Tool name:` 粗体 + `displayName`（dim）。
- `Full name:` 粗体 + `fullName`（dim）。
- `Description:` 粗体（独占一行）+ 描述全文（`wrap="wrap"`）。
- `Parameters:` 粗体（独占一行）+ 缩进 2 的参数列表，每项 `• <key>(required): <type> - <description>`，required 标记 dim、type/description dim；无参数不显示。
- 底部键盘提示：`Esc go back`。

## 模块交互

### `/mcp` 命令打开面板的完整链路

```
用户输入 /mcp + Enter
  → useCommandMenu.executeFromInput 命中 mcp 命令（现为 menu 型）
  → menu 分发处新增 'mcp' 分支：调 onMcpMenuOpen()
  → useMcpPanel.openList()：setViewState({ type:'list' })
  → app.tsx 条件渲染：viewState !== null → 渲染 <MCPListPanel>
  → useKeyboardInput.isMenuOpen() 判定加 mcpPanel.isOpen，让位 ↑↓/Enter/Esc
```

### 四层级联跳转

```
list (一级)
  │ Enter(selectServer)
  ▼
server-menu (二级，选中 server)
  │ Enter(openTools) ───────────► tools (三级)
  │ Enter(reconnect) ───────────► reconnecting → (异步) → server-menu
  │ Enter(disable/enable) ──────► (异步副作用) → list
  │ Esc(backToList)
  ▼
list

tools (三级)
  │ Enter(selectTool)
  ▼
tool-detail (四级)
  │ Esc(backToTools)
  ▼
tools
  │ Esc(backToServerMenu)
  ▼
server-menu
```

### 重连副作用的副作用链

```
McpServerMenu 选 Reconnect
  → useMcpPanel.reconnect(name)
  → setViewState({ type:'reconnecting', serverName:name })
  → 异步：manager.reconnect(name, config)
      成功 → 刷新该 server 状态为 connected、更新 tools
      失败 → 刷新状态为 failed（带 error）
  → setViewState({ type:'server-menu', serverName:name })
  → onAnnounce(成功/失败消息)
```

### 禁用副作用链

```
McpServerMenu 选 Disable
  → useMcpPanel.disable(name)
  → 异步：
      1. setMcpServerDisabled(name, true, configFilePath)   // 持久化
      2. manager.disable(name)                                // 运行时断开
      3. registry 注销该 server 的全部 MCPToolWrapper
      4. refreshServers（该 server status → disabled）
  → setViewState({ type:'list' })
  → onAnnounce(`MCP server "<name>" disabled`)
```

## 文件组织

```
src/
├── config/
│   ├── types.ts                      [修改] MCPServerConfig 加 scope/configFilePath/disabled
│   └── loader.ts                     [修改] loadMcpServers 回填来源；新增 setMcpServerDisabled
├── mcp/
│   ├── manager.ts                    [修改] ConnectResult 状态化；新增 reconnect/disable/enable
│   └── types.ts                      [新建] McpServerStatus / McpServerEntry / McpToolView（面板与 manager 共享）
├── commands/
│   ├── mcp/
│   │   └── index.ts                  [修改] type 从 local 改 menu(menu:'mcp')，删 mcp.ts handler
│   └── types.ts                      [修改] MenuCommand.menu 加 'mcp'
├── tui/
│   ├── app-hooks/
│   │   ├── use-mcp.ts                [修改] McpInfo.servers 改 McpServerEntry[]
│   │   ├── use-mcp-panel.ts          [新建] 面板状态机 + 副作用分发（M5）
│   │   ├── use-command-menu.ts       [修改] menu 分发加 'mcp' 分支 + onMcpMenuOpen 回调
│   │   └── use-keyboard-input.ts     [修改] isMenuOpen 加 mcpPanel.isOpen 判定
│   ├── components/
│   │   └── mcp/                      [新建目录]
│   │       ├── MCPListPanel.tsx      [新建] M6
│   │       ├── McpServerMenu.tsx     [新建] M7
│   │       ├── MCPReconnect.tsx      [新建] M8
│   │       ├── McpToolsPanel.tsx     [新建] M9
│   │       └── McpToolDetail.tsx     [新建] M10
│   └── app.tsx                       [修改] 接入 useMcpPanel；渲染位置紧随 InputBar
└── (ch16 的 mcp/client.ts / tool-wrapper.ts 不动)
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 面板状态管理 | 独立 `useMcpPanel` hook，不嵌进 `providerModel.menuState` | MCP 面板四层级联 + 重连/禁用副作用，复杂度远超 Provider/Model 单级选择；混入会污染既有 hook 职责 |
| 键盘处理 | 各面板组件内 `useInput` 自处理（同 OverlayMenu 模式） | 与既有 OverlayMenu 一致，无需新增 keybinding context；App 层 `isMenuOpen` 让位机制天然兼容 |
| 禁用持久化 | `js-yaml` load/dump 往返，`lineWidth:-1` 保结构 | smcode 已用 js-yaml；dump 往返是改写单条 server 最小侵入方式，保留其它字段 |
| 状态字段 | 四态 `pending/connected/failed/disabled` 判别联合，不做 needs-auth | pending 用于 /mcp 面板即时展示连接中的 server；needs-auth 涉及 OAuth 超出范围 |
| 工具定位 | `toolIndex`（数组下标）而非工具名 | 工具名可能含特殊字符净化后的形态，按下标最稳；参考实现亦用 index |
| 连接结果结构 | `ConnectResult.servers` 全量含三态，废弃旧 `servers: string[]` + `errors` | 面板需一次性拿到全部 server 视图（含失败/禁用）才能渲染；旧结构需二次拼装 |
| 来源 scope 判定 | loader 回填 `scope`/`configFilePath`，YAML 不暴露 | 用户无需关心 scope 概念；按配置文件路径自动映射符合 spec F7 |
| `/mcp` 命令类型 | `local` → `menu(menu:'mcp')` | local handler 只能返回字符串进消息流；面板渲染需走 menu 通道（App 层条件渲染组件） |
| mcp.ts handler | 删除 | 改 menu 型后无 handler 可言；原纯文本展示被面板完全替代 |
| servers state 同步 | `useEffect` 同步外部 `externalServers`，而非 `useState(initialServers)` 首取 | useMcp 的 connectAll 是 fire-and-forget 异步，App 挂载时 mcpInfo 为 null；首取值会是空数组，导致面板永远显示 0 servers（开发中实测发现的 bug） |
| servers 双源合并 | 外部 effect 覆盖 + 内部 `applyServerUpdate` 局部更新 | 外部连接结果是 source of truth（effect 覆盖）；重连/禁用副作用用 applyServerUpdate 只改对应 server 条目，避免整体替换覆盖并发的外部更新 |

## 编码规范

**编程语言**：TypeScript（ESM，ES2022，NodeNext）+ React（@smai-kit/smink 风格 TUI）

**适用的语言规范技能**：`ts-lang-spec`

开发阶段编写代码时，必须遵循 `ts-lang-spec` 中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。

**项目特有约定**（来自 AGENTS.md，本 plan 遵守）：
- 所有相对 import 带 `.js` 后缀；类型用 `import type`。
- 每个源文件顶部标准化中文注释块（Copyright / File name / Author / Date / Version / Description）。
- 命名：组件文件 PascalCase（`MCPListPanel.tsx`），Hook `useXxx`，常量 `UPPER_SNAKE`。
- 注释密度：中文 JSDoc 风格、相对密集，匹配周围文件（`useProviderModel.ts`、`OverlayMenu.tsx`）。
- 2 空格缩进，LF 行尾，文件末尾空行。
- 颜色统一走 `theme`（`theme.suggestion` / `theme.success` / `theme.error` / `theme.dim` / `theme.primary`），不硬编码色值。
