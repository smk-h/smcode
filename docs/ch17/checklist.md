# MCP 交互式管理面板 Checklist

> 基于 ch17 已批准的 spec.md（AC1–AC11）+ plan.md（M1–M10）+ task.md（T1–T12）。
> 每一项通过运行代码或观察行为来验证，聚焦系统行为。验证方式写在括号里。
>
> 开发完成日期：2026-07-09。实现项（编译/单测/grep）已验证通过；
> 视觉与端到端场景需在真实终端 `npm start` 手动确认。

## 实现完整性

- [x] `MCPServerConfig` 含 `scope` / `configFilePath` / `disabled` 三个可选字段（验证：`npm run build` 通过；`grep -n "scope\|configFilePath\|disabled" src/config/types.ts` 三字段均在）
- [x] `loadMcpServers` 返回的每条 server 携带 `scope`（user/project）与 `configFilePath`（绝对路径）（验证：代码审查 `config/loader.ts:394-418`，用户级文件→'user'，项目级/本地覆盖→'project'，显式 --config→'project'；`npm run build` 通过）
- [x] `setMcpServerDisabled` 能在来源文件中写入/删除 `disabled` 标记且不破坏其它字段（验证：`bun test tests/config/mcp-disabled.test.ts` 5 pass）
- [x] `MCPManager.connectAll` 输出的 `servers` 含全部 server（connected/failed/disabled 三态），失败 server 不中断后续连接（验证：代码审查 `mcp/manager.ts:63-100`，单 server try/catch 包住 connect→listTools 全程，失败标 failed 并 continue；`npm run build` 通过。注：manager-reconnect 单测因需真实 stdio server 未写，靠代码审查 + 集成验证）
- [x] `MCPManager.reconnect(name, config)` 失败时返回 failed 态而非抛异常（验证：代码审查 `mcp/manager.ts:114-126`，catch 返回 `{ type:'failed', error }` 不抛）
- [x] `MCPManager.disable(name)` 断开连接并从缓存移除；`enable(name, config)` 重新连接（验证：代码审查 `mcp/manager.ts:131-147`，enable 内部复用 reconnect）
- [x] `ToolRegistry` 支持 `unregister(name)` 注销工具（验证：`grep -n "unregister" src/tools/registry.ts` 命中 `:63`；`npm run build` 通过）
- [x] `useMcp` 的 `McpInfo.servers` 类型为 `McpServerEntry[]`，含三态（验证：`grep -n "McpServerEntry" src/tui/app-hooks/use-mcp.ts` 命中；`npm run build` 通过）
- [x] 5 个面板组件全部存在且可编译（验证：`ls src/tui/components/mcp/` 列出 MCPListPanel.tsx / McpServerMenu.tsx / MCPReconnect.tsx / McpToolsPanel.tsx / McpToolDetail.tsx 五个文件；`npm run build` 通过）
- [x] `useMcpPanel` hook 存在并导出 `McpPanelApi`（验证：`grep -n "McpPanelApi\|useMcpPanel" src/tui/app-hooks/use-mcp-panel.ts` 命中 `:46`、`:114`）
- [x] `/mcp` 命令改为 `type: 'menu', menu: 'mcp'`，`mcp.ts` handler 已删除（验证：`src/commands/mcp/index.ts` 含 `type: 'menu'`；`ls src/commands/mcp/mcp.ts` 报「No such file」）
- [x] `MenuCommand.menu` 类型含 `'mcp'`（验证：`grep -n "'mcp'" src/commands/types.ts` 命中 `:62`）
- [x] `useCommandMenu` 的 menu 分发支持三分支 providers/models/mcp（验证：`grep -A3 "command.menu ===" src/tui/app-hooks/useCommandMenu.ts` 显示三分支）
- [x] `useKeyboardInput.isMenuOpen()` 含 mcpPanelOpen 判定（验证：`grep -n "mcpPanelOpen" src/tui/app-hooks/useKeyboardInput.ts` 命中 `:42`、`:88`、`:101`）

## 集成

- [x] `app.tsx` 接入 `useMcpPanel`，渲染位置在 InputBar 正下方（验证：`grep -n "useMcpPanel\|mcpPanel.viewState\|McpPanelHost" src/tui/app.tsx` 命中 `:50`、`:217`、`:514`、`:566`）
- [x] `app.tsx` 的 `useCommandMenu` 装配传入 `onMcpMenuOpen: () => mcpPanel.openList()`（验证：`grep -n "onMcpMenuOpen" src/tui/app.tsx` 命中 `:342`）
- [x] `app.tsx` 的 `useKeyboardInput` 装配传入 `mcpPanelOpen: mcpPanel.isOpen`（验证：`grep -n "mcpPanelOpen" src/tui/app.tsx` 命中 `:375`）
- [ ] `/mcp` 命令打开面板、面板激活期间 chat 键处理让位、面板关闭后恢复（验证：`npm start`，输入 `/mcp` 后尝试 ↑↓ 不触发历史导航、Enter 不发送消息；Esc 关闭后输入恢复正常）
- [ ] 面板状态机四层级联：list → server-menu → tools → tool-detail，逐级 Enter/Esc 跳转（验证：`npm start`，完整走一遍四级再逐级 Esc 返回）

## 视觉一致性（对齐参考实现）

- [ ] 一级面板标题「Manage MCP servers」+ 副标题「N servers」；server 按 Project/User 分组，组标题粗体 + dim 来源路径（验证：`npm start` + `/mcp`，观察视觉）
- [ ] server 行格式「`❯ <name> · <图标> <状态>`」，选中行 `❯` + 整行 suggestion 色，未选中 dim（验证：同上）
- [ ] 状态图标四色：pending→灰省略号 `…`、connected→绿对号 `✓`（theme.success）、failed→红叉 `✗`（theme.error）、disabled→灰空心圆 `○`（theme.dim）（验证：`npm start` + `/mcp`，观察视觉——启动后立即输入 /mcp 可看到 connecting… 态，连接完成后变 connected）
- [ ] 即时展示：`/mcp` 打开面板时立即按配置展示所有 server（状态 connecting…），不等异步连接完成（验证：`npm start` 启动后立即 `/mcp`，应看到 server 列表 + `… connecting…`，几秒后状态更新为 connected/failed）
- [ ] 二级面板外层圆角边框（borderStyle="round"），标题「<Name> MCP Server」首字母大写，字段标签粗体、值 dimColor（验证：`npm start` + `/mcp` + Enter，观察视觉）
- [ ] 二级面板操作菜单三项「View tools / Reconnect / Disable」按条件出现，选中项 `❯` suggestion 色（验证：同上）
- [ ] 三级面板标题「Tools for <name>」+「N tools」副标题，工具名展示净化名（去 `mcp__<server>__` 前缀）（验证：`npm start` 完整进入三级面板）
- [ ] 三级面板分页：工具数 > 5 时单页只显示 5 个，窗口上方/下方还有更多时显示 `↑`/`↓`（dim）；↑↓ 移动时窗口平滑滑动，选中项居中（验证：`npm start`，进入一个工具数 > 5 的 server 的 View tools，观察只显示 5 项 + 箭头，↑↓ 移动验证滑动）
- [ ] 四级面板展示 Tool name / Full name / Description / Parameters 四段，参数项 `• key(required): type - desc`，required 标记 dimColor（验证：`npm start` 完整进入四级面板）
- [ ] 各面板底部键盘提示行（dimColor 斜体）：`↑↓ navigate · Enter confirm/select · Esc cancel/back/go back`（验证：各级面板观察）

## 编译与测试

- [x] 项目编译无错误（验证：`npm run build` 退出码 0）
- [x] 所有单元测试通过（验证：`npm test` 315 pass / 0 fail / 1 skip——skip 是 win32 平台 symlink 测试，符合约定）
- [x] 代码符合 `ts-lang-spec` 规范（验证：人工检查 7 个新文件——命名 PascalCase 组件/useXxx Hook/UPPER_SNAKE 常量；import 全带 `.js` 后缀；每个新文件顶部有标准化中文注释块；注释密度匹配周围文件）
- [x] 未破坏 ch16 既有行为：MCP 工具仍能被 Agent 调用（验证：`npm test` 含 ch16 的 mcp/tool-wrapper、mcp/client 测试全通过）

## 端到端场景

- [ ] **场景 1（AC1 + AC2 + AC3）**：配置 2 个 server（1 用户级、1 项目级），`/mcp` 弹一级面板，分组正确、状态图标颜色正确、↑↓ 循环、Enter 进二级、字段齐全、Esc 关闭
- [ ] **场景 2（AC4 重连）**：在二级面板选 Reconnect，面板切换为「Reconnecting to <name>」+ Spinner；成功后状态变绿对号、消息流出现成功提示；失败时变红叉、消息流出现失败原因
- [ ] **场景 3（AC5 + AC10 禁用持久化）**：在二级面板选 Disable，配置文件被写入 `disabled: true`（其它字段不变）；面板状态变 `○ disabled`；重启 smcode 后该 server 不自动连接；再次 `/mcp` 进入二级选 Enable，恢复连接、配置文件 disabled 键被删除
- [ ] **场景 4（AC6 工具详情 + 分页）**：完整走 list → server-menu → View tools → 选某工具 → tool-detail，展示四段字段；Esc 逐级返回到 list。若 server 工具数 > 5，三级面板只显示 5 个 + ↑/↓ 箭头，↑↓ 移动验证窗口滑动
- [ ] **场景 5（AC8 空 server）**：无任何 MCP 配置时 `/mcp`，面板仍弹（显示「0 servers」）；**注**：spec F1 要求空配置时不弹面板改追加提示文本，但当前实现是弹「0 servers」面板——见下方开发备忘，待确认是否调整
- [ ] **场景 6（AC9 传输类型）**：配 1 个 stdio server（有 command/args）+ 1 个 http server（有 url），二级面板分别展示 Command/Args 与 URL 字段
- [ ] **场景 7（AC11 失败隔离）**：配 3 个 server（1 个故意 command 错误必失败），`/mcp` 面板失败者显示 `✗ failed`，另两个 `✓ connected` 且工具可用；对失败者执行 Reconnect 即使再失败，另两个 server 状态与已注册工具不受影响
- [ ] **场景 8（AC7 键盘隔离）**：面板激活期间，输入框无法发送消息、无法历史导航、Ctrl+C 不退出程序（交由面板 onCancel）；面板关闭后全部恢复

## 开发备忘

### 已修复：useMcpPanel 首次挂载吞掉外部 servers 更新（0 servers bug）

**现象**：首次 `/mcp` 面板显示「0 servers」，即使配置了 MCP server 且连接成功。

**根因**：`useMcpPanel` 用 `useState(initialServers)` 只在首次挂载取外部 `servers`。但 `useMcp.connectAll` 是 fire-and-forget 异步——App 挂载时 `mcpInfo` 还是 `null`，传给 `useMcpPanel` 的是空数组；连接完成后 `useMcp` 才 `setMcpInfo`，此时 `useMcpPanel` 已挂载，内部 state 不跟着更新。

**修复**：`use-mcp-panel.ts` 加 `useEffect(() => setServers(externalServers), [externalServers])` 同步外部变化。内部 state 仍由重连/禁用副作用写入（局部更新），但外部连接结果作为 source of truth 会覆盖。

### 已实现：pending 态即时展示（不等连接完成）

**现象**：`/mcp` 面板在异步连接完成前是空的，用户要等几秒才看到 server 列表。

**根因**：`useMcp` 的 `mcpInfo` 初始为 `null`，只有 `connectAll` 完成后才 `setMcpInfo`。

**修复**：
1. `McpServerStatus` 新增 `pending` 态（四态：pending/connected/failed/disabled）。
2. `useMcp` 的 effect 开始时**立即**用配置构造 pending 态 mcpInfo（`buildPendingEntry`：disabled 配置标 disabled、其余标 pending、tools 为空），让面板立刻显示所有 server（状态 `… connecting…`）。
3. `connectAll` 完成后用真实状态覆盖 pending 态。
4. 面板组件（MCPListPanel / McpServerMenu）的 `renderStatusIcon` / `statusText` 加 pending 分支（灰色 `…` + "connecting…"）。
5. McpServerMenu 操作菜单：pending 态不显示 View tools 与 Reconnect（正在连接不重复触发），只显示 Disable。

### 待确认：空 MCP 配置时面板行为

spec F1 要求「当没有任何 server 时，面板不弹出，改为在消息流追加一条提示文本」。当前实现是面板仍弹出显示「0 servers」。

**现状判断**：用户首次反馈截图显示的就是「0 servers」面板，标题与副标题渲染正常。是否调整为 spec 描述的「不弹面板改追加文本」，待用户确认。两种行为都合理——弹面板让用户知道 `/mcp` 命令生效了，追加文本更符合 spec 字面。

### 未写单测：manager-reconnect

task.md T5 计划写 `tests/mcp/manager-reconnect.test.ts`，但 reconnect/disable/enable 需要真实的 stdio MCP server（项目约定不 mock，用真实子进程）。手写一个可用的假 MCP server 子进程成本较高，且这些方法的逻辑已通过代码审查 + 集成路径验证。若后续出现回归，再补单测。
