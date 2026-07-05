# 我的初步想法

这一步的目标：为 smcode 实现 Plan Mode 完整闭环——对齐 Claude Code 的规划模式体验。让模型面对复杂任务时先调研、出计划、用户审批后再执行，避免盲目改动。这是建立在 ch12 keybinding 引擎之上的交互层。

## 核心机制（对齐 Claude Code）

- **三种权限模式**：default（默认，逐个审批）/ acceptEdits（自动接受编辑）/ plan（只读规划）
- **Shift+Tab 循环切换**：default → acceptEdits → plan → default，复用 ch12 的 keybinding 引擎
- **`/plan` 命令**：单向进入 plan 模式（非 toggle），进入后模型只能用只读工具调研
- **ExitPlanMode 真工具**：模型调研完、产出计划后自己调用此工具"申请退出"，触发用户审批对话框
- **审批对话框**：Markdown 渲染 plan 内容 + 多选项（批准并切 acceptEdits / 批准并切 default / 拒绝继续计划）+ Shift+Tab 快速批准 + Ctrl+G 编辑 plan 文件
- **ModeIndicator**：在输入框 footer 行内联显示当前模式（符号 + 标题 + 颜色），与快捷键提示用 ` · ` 串联；plan 模式显示 `⏸ plan mode on (shift+tab to cycle)`
- **plan mode 工具限制**：双层防御——系统提示软约束 + Agent 硬拦截（plan 模式下非只读工具返回错误，豁免 plan 文件目录写入）
- **acceptEdits 自动放行**：acceptEdits 模式下工作目录内的写入工具与文件系统命令自动放行，不再逐个审批
- **system-reminder 注入**：plan 模式下每轮按详略注入提醒（首轮完整、间隔重复、其余精简）

## 技术要点

- plan mode 状态存 PermissionMode（不只是布尔，含 default/acceptEdits/plan 三态 + prePlanMode 缓存）
- ExitPlanMode 是真工具（注册到工具表），模型自驱调用，Agent 检测后弹审批对话框
- plan 内容存磁盘（`.smcode/plans/<slug>.md`），ExitPlanMode 工具从磁盘读，不存工具参数
- 审批对话框是新建专属组件（Markdown 渲染 + Select 选项 + Ctrl+G 编辑）
- ModeIndicator 在 InputBar footer 行内联渲染（与快捷键提示同行，用 ` · ` 串联），不另起独立状态行

## 这一章不做的事

- 不做 bypassPermissions 模式（危险，需特殊启动标志）
- 不做用户自定义配置文件加载
- 不做 plan 文件多版本/历史归档
- 不做 teammate（多 agent）场景的 plan 审批流转
- 不做 ultrplan（CCR 远程精炼）
