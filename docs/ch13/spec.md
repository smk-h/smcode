# 第 13 章 Plan Mode 完整闭环 Spec

## 背景

ch12 为 smcode 引入了 keybinding 引擎，把硬编码按键分支迁移到了 action 映射体系。但当前 smcode 面对任务时仍是"边想边改"——模型拿到指令就直接调写工具改代码，没有"先调研、再规划、审批后执行"的阶段划分。对于不熟悉的代码库或风险较高的改动，这种方式容易产生低质量初次尝试，用户也无法在执行前审查计划。

Claude Code 用一套完整的 Plan Mode 机制解决这个问题：多种权限模式（default/acceptEdits/plan）+ Shift+Tab 循环切换 + ExitPlanMode 真工具（模型自驱申请退出）+ 审批对话框（用户确认）+ ModeIndicator（视觉反馈）。本章在 ch12 keybinding 引擎基础上，为 smcode 实现同款 Plan Mode 完整闭环。

smcode 当前（ch12 后）的相关基础：
- keybinding 引擎已就位，新增按键只需加绑定 + 注册 handler
- `ConversationSession.addSystemReminder(content)` 已预留，能注入 `<system-reminder>` 包裹的 user 消息
- Agent 的 ReAct 循环每轮有 `iteration` 计数与清晰的 stream 调用点
- 工具有 `ToolCategory`（read/write/command）分类，是天然的只读/写入分界
- 命令系统是「一命令一目录 + 懒加载」结构

## 目标

- G1：引入 PermissionMode 三态（default / acceptEdits / plan），状态生命周期与会话一致，跨 Agent 实例存活
- G2：Shift+Tab 循环切换模式（default → acceptEdits → plan → default），复用 ch12 keybinding 引擎
- G3：`/plan` 命令单向进入 plan 模式；ExitPlanMode 真工具让模型自驱申请退出并弹审批对话框
- G4：plan 模式下双层防御——系统提示软约束 + Agent 硬拦截（非只读工具返回错误，豁免 plan 文件目录写入）
- G5：acceptEdits 模式下工作目录内的写入工具与文件系统命令自动放行
- G6：审批对话框——Markdown 渲染 plan 内容 + 多选项（批准切 acceptEdits / 批准切 default / 拒绝）+ Shift+Tab 快速批准 + Ctrl+G 编辑
- G7：ModeIndicator——底部状态栏显示当前模式（符号 + 标题 + 颜色），非 default 模式时可见
- G8：plan 模式下每轮按详略注入 system-reminder 提醒（首轮完整、间隔重复、其余精简）
- G9：default 模式行为完全不变——普通对话、命令、流式渲染、工具执行逐字一致

## 功能需求

### PermissionMode 状态机（F1）

- **F1：PermissionMode 三态**——引入权限模式枚举与状态管理
  - F1.1：定义 `PermissionMode = 'default' | 'acceptEdits' | 'plan'`
  - F1.2：状态存储于 `ConversationSession`（会话级，跨 Agent 实例存活），提供 `get permissionMode()` 与 `setPermissionMode(mode)` 方法
  - F1.3：新增 `prePlanMode: PermissionMode | null` 字段——进入 plan 时缓存原模式，ExitPlanMode 退出时恢复
  - F1.4：状态默认为 `'default'`；`/clear` 重建 session 时重置

### Shift+Tab 循环切换（F2）

- **F2：模式循环**——Shift+Tab 按默认顺序循环切换
  - F2.1：循环顺序 `default → acceptEdits → plan → default`
  - F2.2：在 ch12 的 `defaultBindings.ts` 的 Chat context 加 `shift+tab` → `chat:cycleMode` 绑定
  - F2.3：`useKeyboardInput` 注册 `chat:cycleMode` handler，调 `getNextPermissionMode(current)` 算下一模式并 `setPermissionMode` 切换
  - F2.4：切换时通过 `addSystemReminder` 注入模式变更通知（进入 plan / 退出 plan / 切到 acceptEdits 各有专属提醒文本）

### /plan 命令（F3）

- **F3：plan 命令**——单向进入 plan 模式
  - F3.1：命令目录 `commands/plan/`，含 `index.ts`（元数据）+ `plan.ts`（handler）
  - F3.2：handler 执行：`setPermissionMode('plan')`（同时缓存 prePlanMode）+ `addSystemReminder(进入 plan 提醒)` + 返回提示文本
  - F3.3：若已在 plan 模式：显示当前 plan 文件内容（若存在）或提示"已在 plan 模式"
  - F3.4：CommandContext 扩展 `setPermissionMode` 与 `addSystemReminder` 能力

### ExitPlanMode 真工具（F4）

- **F4：ExitPlanMode 工具**——模型自驱申请退出 plan 模式
  - F4.1：新增工具 `src/tools/exit-plan-mode.ts`，实现 `Tool` 接口，name=`ExitPlanMode`，category=`read`（不触发写拦截）
  - F4.2：工具 schema：无必填参数（plan 内容从磁盘读，不存参数）；description 告知模型"完成计划后调用此工具申请退出"
  - F4.3：工具 execute：检查当前是否 plan 模式（非 plan 返回错误）；读 plan 文件内容；产出特殊的 tool_result，由 Agent 层检测并触发审批对话框
  - F4.4：注册到 `ToolRegistry`（plan 模式下也可见——它是 plan 模式的"退出通道"）

### 工具拦截（F5）

- **F5：plan 模式工具硬拦截**——Agent._executeTools 内检查
  - F5.1：plan 模式下，`category === 'read'` 的工具（ReadFile/Glob/Grep）+ ExitPlanMode 正常执行
  - F5.2：plan 模式下，`category === 'write'` 或 `'command'` 的工具，**除非目标路径含 `.smcode/plans/`**（让模型能写 plan 文件），否则返回错误结果不执行
  - F5.3：拦截结果走正常 tool_result 事件回灌，不抛异常、不中断循环
  - F5.4：default 与 acceptEdits 模式下不拦截（acceptEdits 的自动放行见 F7）

### acceptEdits 自动放行（F6）

- **F6：acceptEdits 模式自动放行**——工作目录内的写入自动通过
  - F6.1：acceptEdits 模式下，`category === 'write'` 的工具若目标 `file_path` 在工作目录内（`path.resolve(file_path).startsWith(workDir)`）→ 自动放行
  - F6.2：acceptEdits 模式下，Bash 工具的文件系统命令（mkdir/touch/rm/rmdir/mv/cp/sed 等基础命令）→ 自动放行；其他命令仍按 default 行为
  - F6.3：工作目录外的写入、非文件系统命令 → 按 default 模式行为（当前 smcode 无 HITL 弹窗，直接执行——acceptEdits 的差异仅在 plan 模式对比时有意义；smcode 简化：acceptEdits 与 default 行为一致，仅作为"模式循环的中间态"存在，视觉指示器区分）
  - F6.4：注——smcode 当前无权限审批弹窗系统，acceptEdits 的"自动放行"相对 default 无实质差异（default 也是直接执行）。acceptEdits 的价值在于：① 模式循环的中间过渡态；② ModeIndicator 视觉提示"自动接受编辑"；③ 为未来引入 HITL 权限系统预留

### 审批对话框（F7）

- **F7：ExitPlanMode 审批对话框**——用户确认计划
  - F7.1：新建组件 `src/tui/components/PlanApprovalDialog.tsx`
  - F7.2：Agent 检测到 ExitPlanMode 工具调用时，产出特殊事件（`plan_exit_request`），TUI 层收到后渲染审批对话框
  - F7.3：对话框内容：标题"Ready to code?" + plan 内容渲染（首版按行文本渲染——项目当前无独立 Markdown 渲染组件，保留后续接入完整 Markdown 的升级空间）dashed 边框包裹 + 选项列表
  - F7.4：选项（3 个固定 + 1 个拒绝）：
    - `Yes, auto-accept edits` → 批准并切 acceptEdits 模式（Shift+Tab 快捷选中此项）
    - `Yes, manually approve` → 批准并切 default 模式
    - `No, keep planning` → 拒绝，附反馈文本让模型修改 plan
  - F7.5：Ctrl+G 在外部编辑器打开 plan 文件，编辑后对话框更新内容
  - F7.6：用户选择后，通过 AgentEvent 回灌结果给模型（批准→"User approved, start coding" / 拒绝→"User rejected: <反馈>"）

### ModeIndicator（F8）

- **F8：底部模式指示器**——非 default 模式时显示
  - F8.1：模式配置表 `src/tui/constants/modes.ts`：每个模式的 symbol / title / themeKey
    - default：symbol=''（不显示）、title='Default'
    - acceptEdits：symbol='⏵⏵'、title='accept edits'、themeKey='autoAccept'
    - plan：symbol='⏸'、title='plan mode'、themeKey='planMode'
  - F8.2：theme.ts 新增 `autoAccept` 与 `planMode` 两个颜色字段
  - F8.3：ModeIndicator 作为内联文本片段嵌入 InputBar footer 行——非 default 时在 footer 左侧显示 `{symbol} {title} on (shift+tab to cycle)`（颜色按 themeKey），与快捷键提示用 ` · ` 串联：`⏸ plan mode on (shift+tab to cycle) · ctrl+o to expand`（对齐 Claude Code PromptInputFooterLeftSide 的 modePart 布局）；default 模式不显示

### system-reminder 提醒注入（F9）

- **F9：plan 模式提醒**——每轮按详略注入
  - F9.1：新建 `src/prompt/plan-mode.ts`：4 个提醒构造函数 + plan 文件路径管理。**同时建立 `src/prompt/` 目录作为统一的提示词归集位置**——把原 `conversation/prompts.ts`（DEFAULT_SYSTEM_PROMPT）迁入为 `prompt/default-prompt.ts`，后续章节的模块化提示词装配也归入此目录
  - F9.2：`buildPlanModeReminder(planPath, planExists, iteration)`：`iteration === 1 || (iteration - 1) % REMINDER_INTERVAL === 0`（REMINDER_INTERVAL=5）返回完整版，否则精简版
  - F9.3：完整版：plan mode 激活、禁止非只读操作、可用工具、plan 文件信息、5 阶段工作流、调 ExitPlanMode 退出
  - F9.4：精简版：一句话提示 + plan 路径
  - F9.5：`buildPlanModeEnterReminder`（进入时）/ `buildPlanModeExitReminder`（退出时）/ `buildAcceptEditsReminder`（切到 acceptEdits 时）三个切换提醒
  - F9.6：Agent `run()` 每轮 stream 前，若 `session.permissionMode === 'plan'`，调**既有** `session.addSystemReminder(buildPlanModeReminder(...))`（该方法在 ch05 已预留并已包裹 `<system-reminder>` 标签，本章沿用、不新增）

### plan 文件管理（F10）

- **F10：plan 文件**——基于 session slug 的文件路径
  - F10.1：plan 文件目录 `.smcode/plans/`，文件名 `<slug>.md`（slug 基于时间戳或随机生成，会话内固定）
  - F10.2：`getPlanFilePath(workDir, slug): string` 返回绝对路径
  - F10.3：`planFileExists(workDir, slug): boolean`
  - F10.4：session 持有当前 slug（`/clear` 重建 session 时生成新 slug）
  - F10.5：`/clear` 不删除 plan 文件（工作产物跨会话保留）

### Agent 接线（F11）

- **F11：Agent 感知模式**——读取 session.permissionMode 做拦截与注入
  - F11.1：Agent 从 `session.permissionMode` 读取当前模式
  - F11.2：ExitPlanMode 工具调用检测：`_executeTools` 内若 `tc.name === 'ExitPlanMode'`，不执行工具的 execute，而是产出 `plan_exit_request` 事件
  - F11.3：`plan_exit_request` 事件携带 plan 文件内容（从磁盘读）

## 非功能需求

- **N1：default 模式零影响**——`permissionMode === 'default'` 时所有行为与 ch12 完全一致；无额外开销
- **N2：拦截确定性**——同一工具调用在 plan 模式下结果确定
- **N3：历史合法性**——注入的 system-reminder 不破坏消息角色交替、不破坏工具调用配对
- **N4：状态一致性**——模式状态唯一定义在 session；`/clear` 重置为 default；Shift+Tab 与 /plan 与 ExitPlanMode 三路切换均更新同一状态
- **N5：plan 文件安全**——plan 文件路径限定在 `.smcode/plans/` 目录内，防止路径遍历
- **N6：代码规范**——遵循 ts-lang-spec；命令/工具/组件结构与既有一致
- **N7：可扩展性**——新增权限模式或提醒类型改动局部

## 不做的事

- **不做** bypassPermissions 模式——需特殊启动标志，危险
- **不做** HITL 权限审批弹窗系统（default 模式下写工具仍直接执行，不弹窗询问）——acceptEdits 与 default 行为一致，仅视觉区分
- **不做** teammate（多 agent）场景的 plan 审批流转
- **不做** ultrplan（CCR 远程精炼）
- **不做** plan 文件多版本/历史归档
- **不做** /plan open（在 $EDITOR 中打开 plan 文件）——Ctrl+G 已覆盖编辑需求
- **不做** plan mode 下的特殊工具表过滤（ExitPlanMode 注册到工具表，plan 模式下模型能看到它；其他写工具靠 F5 拦截而非过滤）

## 验收标准

- **AC1（F1）PermissionMode 状态**：session 含 permissionMode（default/acceptEdits/plan）+ prePlanMode；`/clear` 重置为 default（验证：单测）
- **AC2（F2）Shift+Tab 循环**：default→acceptEdits→plan→default 三步循环；切换时注入对应提醒（验证：手动走查 + 单测 getNextPermissionMode）
- **AC3（F3）/plan 命令**：单向进入 plan；已在 plan 时显示 plan 文件内容（验证：手动走查）
- **AC4（F4）ExitPlanMode 工具**：注册到工具表；plan 模式下模型可调用；调用后触发审批对话框（验证：手动走查 + 审查工具注册）
- **AC5（F5）plan 模式拦截**：plan 下 WriteFile/EditFile/Bash（非 .smcode/plans/ 路径）返回错误；ReadFile/Glob/Grep 正常；ExitPlanMode 触发审批（验证：单测 + 手动走查）
- **AC6（F7）审批对话框**：Markdown 渲染 plan；3 选项 + 拒绝；Shift+Tab 快速批准；Ctrl+G 编辑（验证：手动走查）
- **AC7（F8）ModeIndicator**：非 default 时在 InputBar footer 左侧内联显示模式符号+标题+颜色，与快捷键提示用 ` · ` 串联；plan 显示 `⏸ plan mode on`；acceptEdits 显示 `⏵⏵ accept edits on`（验证：手动走查）
- **AC8（F9）提醒注入**：plan 模式每轮注入 system-reminder；iteration=1 完整、=2 精简、=6 完整（验证：单测）
- **AC9（F10）plan 文件**：`.smcode/plans/<slug>.md`；session 持有 slug；`/clear` 生成新 slug（验证：单测）
- **AC10（N1）default 回归**：`npm run build` 通过；`npm test` 既有全绿（验证：构建+测试）
- **AC11（端到端，手动）**：`/plan` 进入 → 模型只读调研 → 产出 plan 到 `.smcode/plans/` → 模型调 ExitPlanMode → 审批对话框 → 批准 → 按 plan 执行（验证：人工走查）
