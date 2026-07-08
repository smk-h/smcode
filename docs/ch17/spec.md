# MCP 交互式管理面板 Spec

## 背景

ch16 已让 smcode 具备 MCP（Model Context Protocol）连接能力：启动时按三层配置文件（用户级 / 项目级 / 本地覆盖）加载并合并 `mcp_servers`，串行连接所有 server，把发现的工具包装后注册进工具中心。

当前 `/mcp` 命令的行为是**纯文本输出**：打印一段 "MCP servers (N):" + 每个 server 名下缩进列出工具名，最后给工具总数。这是一次性快照，无法交互、无法操作。

本章把 `/mcp` 升级为**多级交互式管理面板**：在输入框下方渲染一个可上下导航、可回车进入、可逐层返回的面板体系，让用户能查看每个 MCP server 的连接状态与配置、展开查看其提供的工具、进入工具查看详细参数 schema，并能在面板内对 server 执行**重连**与**禁用/启用**。

视觉风格（颜色、高亮、指示符、分隔、圆角边框）对齐参考实现。

## 目标

- `/mcp` 打开一个可导航的 server 列表面板，替代原纯文本输出
- 面板以四层级联展开：server 列表 → server 详情与操作菜单 → 工具列表 → 工具详情
- 每个 server 显示连接状态图标与状态文字、按来源分组（项目 / 全局）
- 支持在面板内重连某个 server、禁用/启用某个 server（禁用持久化到配置，下次启动自动跳过连接）
- 所有面板渲染在输入框下方，与现有 Provider/Model 菜单同位
- 视觉细节（对号颜色、连接符 `·`、选中高亮色、dimColor、圆角边框、键盘提示行）与参考实现一致
- 非破坏式增量：复用 ch16 的连接管理器与工具包装器，不改变既有连接协议层

## 功能需求

### F1：Server 列表面板（一级面板）

输入 `/mcp` 并回车后，在输入框下方渲染 server 列表面板：

- 顶部标题栏：标题为「Manage MCP servers」，副标题为「N servers」（N 为 server 总数，复数化）。
- 列表按**来源分组**，每组一个粗体标题 + 灰色括号注释的来源文件路径：
  - **Project MCPs**（路径指向 `<cwd>/.smcode/config.yaml` 或 `<cwd>/.smcode/config.local.yaml`）—— server 来自项目级或本地覆盖文件归入此组。
  - **User MCPs**（路径指向 `~/.smcode/config.yaml`）—— server 来自用户级文件归入此组。
  - 空组不渲染。
- 每组内 server 按名字字母序排列。
- 每个 server 一行，格式自左向右为：
  - 选中指示：选中行首显示 `❯ ` 且整行用「suggestion」高亮色；未选中行首显示 `  `（两空格）。
  - server 名（选中时同样用 suggestion 色）。
  - 分隔符 ` · `。
  - 状态图标：pending 显示灰色省略号 `…`，connected 显示绿色对号 `✓`，failed 显示红色叉号 `✗`，disabled 显示灰色空心圆 `○`。
  - 状态文字：pending 显示「connecting…」，connected 显示「connected」，failed 显示「failed」，disabled 显示「disabled」。状态图标与文字在未选中行使用 dimColor。
  - **即时展示**：`/mcp` 打开面板时立即按配置文件展示所有 server（状态为 connecting…），不等异步连接完成；连接结果回来后逐个更新为 connected/failed/disabled。
- 底部键盘提示行（dimColor 斜体）：`↑↓ navigate`、`Enter confirm`、`Esc cancel`，用连接符并排。
- 当没有任何 server 时，面板不弹出，改为在消息流追加一条提示文本（如「No MCP servers configured. ...」）。

### F2：Server 详情与操作菜单（二级面板）

在一级面板选中某个 server 并按 Enter，进入该 server 的详情面板：

- 外层为圆角边框（round border）+ 左右各 1 内边距。
- 顶部一行粗体标题：「<ServerName> MCP Server」（server 名首字母大写）。
- 中部为键值对清单，每行「标签: 」粗体 + 「值」灰色（dimColor）：
  - **Status:** 后跟状态图标 + 状态文字（图标颜色规则同 F1）。
  - **Command:** 后跟配置中的启动命令（仅 stdio server）。
  - **Args:** 后跟参数数组空格拼接（仅当 args 非空且为 stdio server）。
  - **URL:** 后跟远程地址（仅 http server）。
  - **Config location:** 后跟该 server 配置来源文件的路径。
  - **Tools:** 后跟「N tools」（仅当 connected 且工具数 > 0）。
- 底部为操作选项菜单（编号列表样式，选中项前显示 `❯ `，未选中显示两空格）：
  - 「1. View tools」—— 仅当 server 已连接且工具数 > 0 时出现。
  - 「2. Reconnect」—— 仅当 server 为 connected 或 failed 时出现（pending 正在连接不重复触发，disabled 用 Enable）。
  - 「3. Disable」或「3. Enable」—— disabled 态显示「Enable」，其它态显示「Disable」。
- 重连进行中时，面板内容替换为「Reconnecting to <ServerName>」+ 旋转指示器 + 「Restarting MCP server process」+ dimColor「This may take a few moments.」。
- 底部键盘提示行（dimColor 斜体）：`↑↓ navigate`、`Enter select`、`Esc back`。
- 按 Esc 返回一级 server 列表。

### F3：工具列表面板（三级面板）

在二级面板选择「View tools」后进入：

- 顶部标题栏：标题「Tools for <ServerName>」，副标题「N tools」。
- 列出该 server 提供的所有工具，每个工具一项：
  - 工具显示名（去掉 `mcp__<server>__` 前缀的净化名）。
  - 选中项前显示 `❯ `，未选中两空格。
  - 工具描述摘要（若有）以 description 字段附在名后或次行（dimColor）。
- 选中态用 suggestion 高亮色。
- **分页展示**：单页最多显示 5 个工具（工具多时不刷屏）；以选中项居中取滚动窗口，窗口上方还有更多项时第一行指针位显示 `↑`，下方还有更多时最后一行显示 `↓`；↑↓ 移动时窗口随之滑动。
- 底部键盘提示行：`↑↓ navigate`、`Enter select`、`Esc back`。
- 按 Esc 返回二级 server 详情。
- server 无工具时显示 dimColor「No tools available」。

### F4：工具详情面板（四级面板）

在三级面板选中某个工具后进入：

- 顶部标题栏：标题为工具净化名（可附权限标注：read-only 绿色、destructive 红色、open-world dimColor），副标题为 server 名。
- 主体为字段清单（「标签: 」粗体 + 值）：
  - **Tool name:** 后跟工具净化名（dimColor）。
  - **Full name:** 后跟工具完整名（含 server 前缀，dimColor）。
  - **Description:** 后跟工具描述全文（自动换行 wrap）。
  - **Parameters:** 后跟参数列表，每项格式「• <key>(required): <type> - <description>」；required 标记为 dimColor「(required)」，type 与 description 为 dimColor；无参数时不显示该段。
- 底部键盘提示行：`Esc go back`。
- 按 Esc 返回三级工具列表。

### F5：重连操作

在二级面板选择「Reconnect」：

- 立即把二级面板切换为「重连中」态（F2 中描述的旋转指示器视图）。
- 对目标 server 重新执行连接握手 + 重新列工具。
- 成功后：更新该 server 的状态为 connected，刷新其工具清单，关闭面板并在消息流追加一条成功提示。
- 失败后：更新状态为 failed，关闭面板并追加失败原因提示。
- 重连过程中面板捕获键盘（不可重复触发）。

### F6：禁用 / 启用操作（持久化）

在二级面板选择「Disable」（或对已禁用 server 选择「Enable」）：

- **Disable**：把该 server 在其来源配置文件中标记为 disabled（持久化写入），运行时断开其连接、从工具中心注销其工具，刷新面板状态为 disabled。关闭面板回到一级列表。
- **Enable**：移除配置中的 disabled 标记（持久化写入），重新发起连接，刷新状态。关闭面板回到一级列表。
- 操作失败时（如配置文件不可写、重连失败）在消息流追加错误提示，面板状态保持不变。
- 禁用状态在下次启动 smcode 时生效：连接阶段跳过被禁用的 server，不发起连接、不注册工具。

### F7：分组来源映射

- 启动加载 MCP 配置时，记录每个 server 来自哪个配置文件路径（用户级 / 项目级 / 本地覆盖）。
- 用户级文件（`~/.smcode/config.yaml`）来源的 server → 面板「User MCPs」组。
- 项目级（`<cwd>/.smcode/config.yaml`）与本地覆盖（`<cwd>/.smcode/config.local.yaml`）来源的 server → 面板「Project MCPs」组。
- 当同名 server 在多个文件出现（合并去重），以最终合并生效的来源文件为准（本地覆盖 > 项目级 > 用户级）。
- 显式 `--config <path>` 启动时（单文件模式），所有 server 归入「Project MCPs」组，来源路径为该文件。

## 非功能需求

- **N1 视觉一致性**：状态图标颜色（success/error/inactive 三档语义色）、选中高亮色（suggestion）、dimColor（次级信息）、圆角边框、键盘提示行的连接符样式，全部对齐参考实现，并复用 smcode 既有主题色体系（Claude 暗色主题）。
- **N2 非破坏式增量**：不改动 ch16 的 MCP 连接协议层（client / manager / tool-wrapper），在其之上新增交互层与禁用持久化层。原 `/mcp` 的纯文本 handler 行为被面板替代，但命令名、命令元数据加载方式保持兼容。
- **N3 键盘隔离**：面板激活时，App 层的 chat 输入键处理（上下导航、回车提交、Esc 取消、Ctrl+C 中断）全部让位，避免与面板自身的方向键 / 回车 / Esc 冲突。机制对齐现有 OverlayMenu 的让位方案。
- **N4 配置文件写入安全**：持久化 disabled 标记时保留原文件其余字段与注释格式（YAML 结构化重写，不破坏用户手写的其它配置项）；写入失败给出明确错误而非静默吞掉。
- **N5 连接失败隔离**：多个 MCP server 之间的连接互不影响——任一 server 连接失败（握手异常、子进程崩溃、远端不可达等）只跳过自身（标记 failed 并记录原因），**不中断后续 server 的连接尝试**，也不影响已成功连接的 server。本章新增的「重连单个 server」操作同样遵守此隔离：重连目标 server 的失败只影响它自己，不波及其它 server 的连接状态与已注册工具。

## 不做的事

- 远程 server 的 OAuth 认证流程：不实现 needs-auth 状态、不实现 ElicitationDialog、不实现 token 管理。
- SSE 传输方式：仅支持 stdio 与 http（Streamable HTTP）两种。
- MCP prompts 与 MCP resources 的展示（CapabilitiesSection 等）：本章 server 详情面板只展示 tools 计数，不展示 prompts/resources。
- 添加 / 编辑 / 删除 server 的配置管理功能：不在面板内编辑配置，仅支持对既有 server 的查看 / 重连 / 禁用。
- 传输类型 `claudeai-proxy` 的特殊处理。
- 「Run with --debug to see error logs」类调试提示。
- 多 server 批量启停（参考实现的 `enable all` / `disable all`）。

## 验收标准

- **AC1**：在配置了至少 2 个 MCP server（1 个用户级、1 个项目级）的环境下输入 `/mcp`，输入框下方弹出面板，标题「Manage MCP servers」，副标题「N servers」，server 按 Project / User 两组分别列出，组标题粗体带来源路径，server 行格式为「`❯ <name> · <图标> <状态>`」，选中行 suggestion 高亮。（覆盖 F1、F7）
- **AC2**：方向键 ↑↓ 可在所有 server 间循环移动选中指示符 `❯`；Enter 进入二级面板；Esc 关闭整个面板回到输入态。（覆盖 F1）
- **AC3**：二级面板标题为「<Name> MCP Server」（首字母大写），展示 Status / Command / Args / Config location / Tools 字段，字段标签粗体、值 dimColor，外层圆角边框；操作菜单按条件出现 View tools / Reconnect / Disable 三项。（覆盖 F2）
- **AC4**：在二级面板选 Reconnect，面板切换为「Reconnecting to <Name>」+ 旋转指示器；连接成功后状态图标变绿对号、消息流出现成功提示；连接失败变红叉、消息流出现失败原因。（覆盖 F5）
- **AC5**：在二级面板选 Disable，来源配置文件被写入 disabled 标记，面板状态变为 `○ disabled`；重启 smcode 后该 server 不再自动连接；再次 `/mcp` 进入二级面板操作项变为 Enable，选择后恢复连接。（覆盖 F6）
- **AC6**：在二级面板选 View tools，三级面板列出该 server 所有工具（净化名），副标题「N tools」；选中某工具 Enter 进入四级面板，展示 Tool name / Full name / Description / Parameters 四段；Esc 逐级返回。（覆盖 F3、F4）
- **AC7**：面板激活期间，在输入框无法触发消息发送、历史导航、程序中断；面板关闭后输入恢复正常。（覆盖 N3）
- **AC8**：无任何 MCP server 配置时，`/mcp` 不弹面板，消息流追加「No MCP servers configured. ...」提示。（覆盖 F1 末段）
- **AC9**：对 stdio server 展示 Command / Args，对 http server 展示 URL（不展示 Command / Args）。（覆盖 F2）
- **AC10**：YAML 配置文件经 Disable 写入后，其它字段（providers / DEBUG / 其它 server 条目）保持原样不被破坏。（覆盖 N4）
- **AC11**：配置 3 个 server（其中 1 个故意配置错误必连失败），`/mcp` 面板中失败者显示 `✗ failed`，另外两个正常显示 `✓ connected` 且工具可用；在面板内对失败者执行 Reconnect，即便再次失败，另外两个 server 的状态与已注册工具不受影响。（覆盖 N5）
