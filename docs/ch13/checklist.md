# 第 13 章 Plan Mode 完整闭环 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为。plan mode 是新功能闭环，验收以"状态机正确 + 拦截准确 + 审批完整 + default 零退化"为主线。

## 实现完整性

### PermissionMode 状态机（F1）

- [ ] **AC1 session 持有三态状态**：含 `permissionMode`（default/acceptEdits/plan）+ `prePlanMode` + `planSlug`（验证：`grep -n "permissionMode\|prePlanMode\|planSlug" src/conversation/session.ts` 命中）
- [ ] **AC1a 状态默认 default**：新建 session `permissionMode === 'default'`；`/clear` 重建后重置（验证：单测）
- [ ] **AC1b enterPlanMode/exitPlanMode 状态正确**：enter 缓存原模式到 prePlanMode；exit 恢复 prePlanMode 或用 target；prePlanMode 用后清空（验证：单测）
- [ ] **AC1c planSlug 会话内固定**：同一 session 实例多次读 planSlug 返回相同值；`/clear` 生成新 slug（验证：单测）

### Shift+Tab 循环（F2）

- [ ] **AC2 循环顺序正确**：default→acceptEdits→plan→default（验证：`tests/permission-mode.test.ts` getNextPermissionMode 断言）
- [ ] **AC2a shift+tab 绑定就位**：defaultBindings Chat context 含 `'shift+tab': 'chat:cycleMode'`（验证：`grep -n "shift+tab" src/tui/keybindings/defaultBindings.ts` 命中）
- [ ] **AC2b cycleMode handler 注册**：useKeyboardInput 含 `useKeybinding('chat:cycleMode', ...)`（验证：`grep -n "cycleMode" src/tui/app-hooks/useKeyboardInput.ts` 命中）
- [ ] **AC2c 切换时注入提醒**：进 plan 注入 enter 提醒、出 plan 注入 exit 提醒、进 acceptEdits 注入 acceptEdits 提醒（验证：手动走查 + 单测）

### /plan 命令（F3）

- [ ] **AC3 plan 命令存在**：`commands/plan/` 含 index.ts + plan.ts；聚合到 BUILTIN_COMMANDS（验证：`ls src/commands/plan/` + `grep -n "plan" src/commands/index.ts`）
- [ ] **AC3a CommandContext 扩展**：含 `permissionMode` / `enterPlanMode` / `addSystemReminder` 三字段（验证：`grep -n "permissionMode\|enterPlanMode\|addSystemReminder" src/commands/types.ts`）

### ExitPlanMode 工具（F4）

- [ ] **AC4 工具注册**：ExitPlanModeTool 注册到 registry；getToolsForOpenAI 返回列表含 ExitPlanMode（验证：`grep -n "ExitPlanMode" src/tools/registry.ts` + 手动走查模型可见）
- [ ] **AC4a 工具 category=read**：不被 plan 模式写拦截（验证：审查 exit-plan-mode.ts）

### 工具拦截（F5）

- [ ] **AC5 plan 模式拦截准确**：plan 下 WriteFile/EditFile/Bash（非 .smcode/plans/ 路径）返回错误；ReadFile/Glob/Grep 正常；`.smcode/plans/` 路径的 WriteFile/EditFile 放行（验证：`tests/agent-plan-mode.test.ts`）
- [ ] **AC5a ExitPlanMode 不被拦截**：plan 下模型调 ExitPlanMode 触发 plan_exit_request 事件（不返回错误）（验证：单测 + 手动走查）
- [ ] **AC5b default 零拦截**：default 模式所有工具正常执行（验证：既有 tests/tools/ 全绿）

### 审批对话框（F7）

- [ ] **AC6 对话框渲染**：plan_exit_request 事件触发后，PlanApprovalDialog 渲染；含标题"Ready to code?" + plan 内容（首版按行 `<Text>` 渲染——项目当前无独立 Markdown 组件，plan 是纯文本 markdown 简单渲染即可，保留后续接入完整 Markdown 的升级空间）+ 3 选项 + 拒绝（验证：手动走查）
- [ ] **AC6a Shift+Tab 快速批准**：对话框内按 Shift+Tab 直接选"accept-edits"（验证：手动走查）
- [ ] **AC6b Ctrl+G 编辑**：Ctrl+G 在 $EDITOR 打开 plan 文件，编辑后对话框更新（验证：手动走查）
- [ ] **AC6c 选择后正确切换模式**：accept-edits→exitPlanMode('acceptEdits')、default→exitPlanMode('default')、reject→留 plan（验证：手动走查 + 审查 onSelect 回调）

### ModeIndicator（F8）

- [ ] **AC7 非=default 时显示**：plan 显示 `⏸ plan mode on (shift+tab to cycle)`（planMode 色）；acceptEdits 显示 `⏵⏵ accept edits on (shift+tab to cycle)`（autoAccept 色）；default 不显示；位置在 InputBar footer 左侧，与快捷键提示用 ` · ` 串联（验证：手动走查）
- [ ] **AC7a 颜色配置就位**：theme.ts 含 `planMode` 与 `autoAccept` 字段（验证：`grep -n "planMode\|autoAccept" src/tui/theme.ts`）

### 提醒注入（F9）

- [ ] **AC8 plan 模式每轮注入**：plan 下 Agent 每轮注入 system-reminder；iteration=1 完整、=2 精简、=6 完整（验证：`tests/plan-mode.test.ts` + `tests/agent-plan-mode.test.ts`）

### plan 文件（F10）

- [ ] **AC9 文件路径正确**：`getPlanFilePath(workDir, slug)` 返回 `<workDir>/.smcode/plans/<slug>.md`（验证：单测）

## 集成

- [ ] **AC14 app.tsx planApproval state**：事件消费含 plan_exit_request 分支；对话框 onSelect 正确调 exitPlanMode + addSystemReminder（验证：审查 app.tsx）
- [ ] **AC15 ModeIndicator 渲染**：InputBar 接收 permissionMode prop，footer 左侧内联渲染 ModeIndicator（与快捷键提示同行、` · ` 串联），读 session.permissionMode；app.tsx 不再独立渲染 `<ModeIndicator>`（验证：审查 InputBar.tsx + app.tsx）
- [ ] **AC16 useKeyboardInput 持有 session**：cycleMode handler 能读 session.permissionMode 并切换（验证：审查 useKeyboardInput 入参含 session）
- [ ] **AC17 Provider 层零改动**：`src/provider/` 下 factory.ts / openai.ts / types.ts 无改动；Provider 接口、ChatStreamChunk、TokenUsage 字段（promptTokens/completionTokens/totalTokens）保持不变；plan mode 完全在 session 层 + agent 层实现（验证：`git diff src/provider/` 无输出 + `npm run build` 通过）

## 编译与测试

- [ ] **AC10 编译通过**：`npm run build` exit 0（验证：构建输出）
- [ ] **AC10a 既有回归全绿**：`npm test` 既有全部用例通过（验证：测试输出）
- [ ] **AC10b 新增单测全绿**：tests/plan-mode.test.ts + tests/permission-mode.test.ts + tests/agent-plan-mode.test.ts 全部通过（验证：测试输出）
- [ ] **AC10c ch12 keybinding 不退化**：Shift+Tab 绑定为 `chat:cycleMode` 正常触发（ch12 之前 shift+tab 未绑定，本章新增）；ch12 既有按键（escape/ctrl+c/ctrl+o/tab/up/down/enter/backspace）行为不变（验证：手动走查 + ch12 既有测试全绿）

## 端到端场景（手动走查）

- [ ] **AC11 完整 plan 闭环**：`/plan` 进入（ModeIndicator 显示 plan）→ 发任务 → 模型只读调研（写工具被拦截）→ 产出 plan 到 `.smcode/plans/` → 模型调 ExitPlanMode → 审批对话框显示 plan 内容 → 选"Yes, auto-accept edits" → 切 acceptEdits + 按 plan 执行（验证：人工走查）
- [ ] **AC11a Shift+Tab 循环**：Shift+Tab 依次切换 default→acceptEdits→plan→default，ModeIndicator 同步变化（验证：人工走查）
- [ ] **AC11b 审批拒绝**：ExitPlanMode 对话框选"No, keep planning" + 反馈 → 留 plan 模式，模型据反馈修改 plan（验证：人工走查）
- [ ] **AC11c Ctrl+G 编辑**：审批对话框内 Ctrl+G → 外部编辑器打开 plan → 编辑保存 → 对话框更新内容（验证：人工走查）
- [ ] **AC11d 反复切换**：/plan → ExitPlanMode 批准 → /plan 再进入 → 再 ExitPlanMode，prePlanMode 正确恢复（验证：人工走查）
- [ ] **AC11e 非 plan 命令不受影响**：plan 模式下 /clear（重置 default）、/status、/help 正常（验证：人工走查）
- [ ] **AC11f acceptEdits 视觉区分**：acceptEdits 模式下 ModeIndicator 显示 `⏵⏵`（验证：人工走查）

## 代码规范

- [ ] **AC12 文件头版权块完整**：新建 7 文件（plan-mode.ts / commands/plan/* / exit-plan-mode.ts / modes.ts / PlanApprovalDialog.tsx / ModeIndicator.tsx）均带版权块（验证：`head -10` 各文件）
- [ ] **AC12a ExitPlanMode 工具 JSDOc 标注拦截意图**：description 或注释说明"Agent 层拦截 execute，触发审批对话框"（验证：审查 exit-plan-mode.ts）
- [ ] **AC12b PlanApprovalDialog 按键处理注释**：Shift+Tab / Ctrl+G / ↑↓ / Enter 各按键语义有注释（验证：审查 PlanApprovalDialog.tsx）
