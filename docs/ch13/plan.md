# 第 13 章 Plan Mode 完整闭环 Plan

## 架构概览

本章在六层叠加 plan mode 闭环，**不改 ReAct 循环控制流、不改 ch12 keybinding 引擎主逻辑**：

| 层 | 目录/文件 | 改动 |
|----|----------|------|
| 会话层 | `conversation/session.ts` | 加 PermissionMode 状态 + prePlanMode + slug |
| 提示层 | `prompt/plan-mode.ts`（新建） | 提醒构造 + plan 文件路径 |
| 命令层 | `commands/plan/`（新建） | /plan 命令单向进入 |
| 工具层 | `tools/exit-plan-mode.ts`（新建） | ExitPlanMode 真工具 |
| Agent 层 | `agent/agent.ts` + `agent/events.ts` | 模式感知 + 工具拦截 + ExitPlanMode 检测 + 提醒注入 |
| UI 层 | `tui/components/PlanApprovalDialog.tsx`（新建）+ `tui/constants/modes.ts`（新建）+ ModeIndicator | 审批对话框 + 模式指示器 |
| 接线层 | `app.tsx` + `useKeyboardInput.ts` + `defaultBindings.ts` + `theme.ts` | Shift+Tab 绑定 + 对话框渲染 + 状态切换 |

数据流：

```
用户 Shift+Tab 或 /plan
    │
    ├─ session.setPermissionMode('plan')     ← 缓存 prePlanMode
    ├─ session.addSystemReminder(进入提醒)
    └─ ModeIndicator 更新（⏸ plan mode on，InputBar footer 内联）
    │
    ▼
Agent.run() 每轮 iteration++:
    ┌─ if (session.permissionMode === 'plan'):
    │    session.addSystemReminder(buildPlanModeReminder(planPath, exists, iteration))
    ├─ provider.stream(...)
    └─ _executeTools:
         └─ for each toolCall:
              ├─ if (plan && category !== 'read' && name !== 'ExitPlanMode'
              │       && 非 .smcode/plans/ 路径): 返回错误（拦截）
              ├─ if (name === 'ExitPlanMode'): 产出 plan_exit_request 事件（不执行工具）
              └─ else: 正常执行
    │
    ▼ （模型调了 ExitPlanMode）
plan_exit_request 事件 → TUI 渲染 PlanApprovalDialog
    │
    ├─ 用户选"Yes, auto-accept edits" → session.setPermissionMode('acceptEdits')
    ├─ 用户选"Yes, manually approve"  → session.setPermissionMode(prePlanMode ?? 'default')
    ├─ 用户选"No, keep planning"      → 留在 plan，反馈回灌给模型
    └─ Ctrl+G → 外部编辑器编辑 plan 文件
```

关键设计：
- PermissionMode 状态存 session（跨 Agent 存活）
- ExitPlanMode 是真工具但 **Agent 拦截其 execute**——检测到工具名即产出 `plan_exit_request` 事件，不调 execute
- 审批对话框是独立的 UI 状态（`planApproval` state 在 app.tsx），不走命令系统

## 核心数据结构与接口

### PermissionMode 与 session 扩展

```typescript
// src/conversation/session.ts
export type PermissionMode = 'default' | 'acceptEdits' | 'plan';

export class ConversationSession {
  private _permissionMode: PermissionMode = 'default';  // 新增
  private _prePlanMode: PermissionMode | null = null;   // 新增
  private _planSlug: string;                             // 新增

  get permissionMode(): PermissionMode;
  get prePlanMode(): PermissionMode | null;
  get planSlug(): string;
  setPermissionMode(mode: PermissionMode): void;  // 设置 mode，不碰 prePlanMode
  enterPlanMode(): void;                          // 缓存当前 mode 到 prePlanMode，再设 'plan'
  exitPlanMode(target?: PermissionMode): void;    // 恢复 prePlanMode 或用 target，清 prePlanMode
}
```

### plan-mode 提醒构造器

```typescript
// src/prompt/plan-mode.ts 新建
export const REMINDER_INTERVAL = 5;

export function getPlanFilePath(workDir: string, slug: string): string;
export function planFileExists(workDir: string, slug: string): boolean;
export function generatePlanSlug(): string;

export function buildPlanModeReminder(planPath: string, planExists: boolean, iteration: number): string;
export function buildPlanModeEnterReminder(planPath: string, planExists: boolean): string;
export function buildPlanModeExitReminder(planPath: string, planExists: boolean): string;
export function buildAcceptEditsReminder(): string;
```

### ExitPlanMode 工具

```typescript
// src/tools/exit-plan-mode.ts 新建
export class ExitPlanModeTool implements Tool {
  readonly name = 'ExitPlanMode';
  readonly description = '...完成计划后调用此工具申请退出 plan 模式...';
  readonly category = 'read' as const;  // 不触发 plan 模式写拦截
  schema(): Record<string, unknown>;
  execute(): Promise<ToolResult>;  // Agent 层会拦截，不实际调到这里
}
```

### AgentEvent 扩展

```typescript
// src/agent/events.ts 改
export type AgentEvent =
  | ... 既有 ...
  | { type: 'plan_exit_request'; planContent: string; planPath: string };  // 新增
```

### 模式配置表

```typescript
// src/tui/constants/modes.ts 新建
export interface ModeConfig {
  symbol: string;
  title: string;
  themeKey: 'autoAccept' | 'planMode' | 'text';
}
export const PERMISSION_MODE_CONFIG: Record<PermissionMode, ModeConfig>;
```

### 审批对话框组件

```typescript
// src/tui/components/PlanApprovalDialog.tsx 新建
export interface PlanApprovalDialogProps {
  planContent: string;
  planPath: string;
  onSelect: (choice: 'accept-edits' | 'default' | 'reject', feedback?: string) => void;
}
export function PlanApprovalDialog(props: PlanApprovalDialogProps): React.JSX.Element;
```

## 模块设计

### src/conversation/session.ts（修改，F1）

**改动：**
- 新增 `_permissionMode` / `_prePlanMode` / `_planSlug` 三个私有字段
- 构造器初始化 `_planSlug = generatePlanSlug()`
- **slug 生成函数 `generatePlanSlug` 内联在 session.ts**（私有函数，不导出）：避免与 `prompt/plan-mode.ts` 产生循环依赖（plan-mode.ts 需 import PermissionMode type，若它再导出 slug 给 session 用就成环）
- 新增 4 个方法（permissionMode getter / prePlanMode getter / planSlug getter / setPermissionMode / enterPlanMode / exitPlanMode）
- `enterPlanMode`：`this._prePlanMode = this._permissionMode; this._permissionMode = 'plan';`
- `exitPlanMode(target?)`：`this._permissionMode = target ?? this._prePlanMode ?? 'default'; this._prePlanMode = null;`
- **沿用 ch05 已实现的 `addSystemReminder(content)`**（session.ts:148-156，已包裹 `<system-reminder>` 标签写入 user 消息），本章不新增该 API

### src/prompt/plan-mode.ts（新建，F9/F10）

**职责：** 提醒文本构造 + plan 文件路径计算 + 文件存在检测。纯函数模块。
**对外接口：** 见上方接口定义。
**内部：**
- 4 个 plan 提醒模板（完整/精简/进入/退出）+ 1 个 acceptEdits 提醒模板
- **完整版提醒（`planModeFullReminder`）由 5 段组成**（对齐 reference 第 5 章结构）：①plan mode 激活声明 + 禁止非只读操作；②可用工具清单（ReadFile/Glob/Grep + 写 plan 文件到指定路径）；③plan 文件信息（`%PLAN_FILE_INFO%` 占位符，按 planExists 切换"已存在"/"待创建"措辞）；④5 阶段工作流（Initial Understanding 调研 / Design 设计 / Review 审查 / Final Plan 产出 / Call ExitPlanMode 退出）；⑤退出指引（调 ExitPlanMode 触发用户审批）
- `REMINDER_INTERVAL = 5`；`buildPlanModeReminder` 频率判定：`iteration === 1 || (iteration - 1) % REMINDER_INTERVAL === 0` 返回完整版，否则精简版
- `getPlanFilePath(workDir, slug)` / `planFileExists(workDir, slug)` 用 node:path + node:fs
**依赖：** node:path、node:fs、PermissionMode type（type-only import）。

### src/commands/plan/（新建，F3）

**文件：**
- `index.ts`：元数据，type=`local`、name=`plan`、description=`进入规划模式（只读调研 + 产出计划）`、懒加载
- `plan.ts`：handler——若已 plan 模式则读 plan 文件返回内容摘要；否则 `ctx.setPermissionMode('plan')`（经 enterPlanMode）+ `ctx.addSystemReminder(enter 提醒)` + 返回提示
**CommandContext 扩展：** `setPermissionMode: (mode: PermissionMode) => void`（新增）

### src/tools/exit-plan-mode.ts（新建，F4）

**职责：** ExitPlanMode 真工具。注册到工具表让模型可见，但 Agent 层拦截其执行。
**schema：** `type:'object', properties:{}`（无参数）；description 告知"plan 完成后调用此工具申请退出，用户将审批你的计划"
**execute：** 返回占位结果（Agent 拦截不实际调到，但实现完整以满足 Tool 接口）
**category：** `'read'`（避免被 plan 模式写拦截）

### src/agent/events.ts（修改，F11）

**改动：** AgentEvent 联合类型新增 `plan_exit_request` 变体（含 planContent + planPath）

### src/agent/agent.ts（修改，F5/F9/F11）

**改动点 1（F9 提醒注入）：** `run()` 每轮 iteration++ 后，若 `session.permissionMode === 'plan'`，调 `session.addSystemReminder(buildPlanModeReminder(...))`

**改动点 2（F5 工具拦截 + F11 ExitPlanMode 检测）：** `_executeTools` 的 for-of 循环（agent.ts:314）内：
- **ExitPlanMode 检测置于批处理分组最早处**——`_executeTools` 现对连续 `category==='read'` 工具做 `Promise.all` 并发（agent.ts:299-312）；ExitPlanMode 的 category 是 `'read'`，若不在分组前拦截会落入并发批，无法产出 `plan_exit_request` 事件。故在 for-of 循环顶部、category 反查与批处理之前优先检测 `tc.name === 'ExitPlanMode'` → 读 plan 文件、产出事件、`continue` 跳过执行
- **plan 模式拦截**：`category !== 'read' && 非 .smcode/plans/ 路径` → 返回错误结果（走正常 tool_result 事件回灌）
- category 反查方式：`ToolCall` 对象本身**无** category 字段，用 `this._registry.get(tc.name)?.category ?? 'command'`（沿用 agent.ts:315 既有写法）
- 否则正常执行（read 攒批并发 / write+command 串行）

**新增私有方法 `_checkPlanModeBlock`：** 同 ch12 草稿的逻辑，但豁免路径改为 `.smcode/plans/`；category 参数由调用方通过 registry 反查后传入

**import 新增：** buildPlanModeReminder / getPlanFilePath / planFileExists from ../prompt/plan-mode.js；readFileSync from node:fs

### src/tui/constants/modes.ts（新建，F8）

**内容：** PermissionModeConfig 配置表 + 导出
```typescript
default:     { symbol:'', title:'Default', themeKey:'text' }
acceptEdits: { symbol:'⏵⏵', title:'accept edits', themeKey:'autoAccept' }
plan:        { symbol:'⏸', title:'plan mode', themeKey:'planMode' }
```

### src/tui/theme.ts（修改，F8）

**改动：** 新增两个颜色字段
- `planMode: 'ansi:cyan'`（对齐 Claude Code darkTheme）
- `autoAccept: 'ansi:magentaBright'`

### src/tui/components/PlanApprovalDialog.tsx（新建，F7）

**职责：** ExitPlanMode 审批对话框。
**视觉：** planMode 色圆角边框 + 标题"Ready to code?" + dashed 边框包裹 Markdown plan 内容 + Select 选项列表 + 底部 Ctrl+G 编辑提示
**Markdown 渲染：** 复用项目既有 Markdown 能力（若有）或简单文本渲染（plan 是 markdown 纯文本，首版用 `<Text>` 按行渲染，不引 marked 等库）
**选项：** 3 个固定选项 + 拒绝选项（含输入框收集反馈）
**按键：** ↑↓ 导航、Enter 选择、Shift+Tab 快速选"accept-edits"、Ctrl+G 编辑 plan 文件

### src/tui/components/ModeIndicator.tsx（新建，F8）

**职责：** 模式指示器（内联文本片段，无外层 Box）。
**渲染：** 非 default 时返回单个 `<Text>` 片段 `{symbol} {title} on (shift+tab to cycle)`（颜色按 themeKey），供调用方在 footer 同一行用 ` · ` 与其他状态项串联；default 返回 null
**位置：** 嵌入 InputBar footer 行左侧（与快捷键提示同行），不再作为输入框上方独立行

### src/tui/keybindings/defaultBindings.ts（修改，F2）

**改动：** Chat context 加 `'shift+tab': 'chat:cycleMode'`

### src/tui/app-hooks/useKeyboardInput.ts（修改，F2）

**改动：** 新增 `useKeybinding('chat:cycleMode', handler)` —— 调 `getNextPermissionMode(session.permissionMode)` → `session.setPermissionMode(next)` → `addSystemReminder(对应切换提醒)`

### src/tui/app.tsx（修改，F7 接线）

**改动：**
- 新增 `planApproval` state：`{ planContent: string; planPath: string } | null`
- useAgentRunner 的事件消费新增 `plan_exit_request` 分支：设 planApproval state
- 渲染区：planApproval 非空时渲染 PlanApprovalDialog
- PlanApprovalDialog 的 onSelect 回调：根据选择调 `session.exitPlanMode(target)` / 留 plan + 反馈、清 planApproval state
- commandContext 新增 `setPermissionMode` 字段
- 向 InputBar 传 `permissionMode={chat.session.permissionMode}` prop（ModeIndicator 由 InputBar footer 内联渲染，app.tsx 不再独立渲染 `<ModeIndicator>`）

## 模块交互

```
app.tsx（组合根）
  │
  ├─ session = new ConversationSession(DEFAULT_SYSTEM_PROMPT)  ← 含 permissionMode='default'
  ├─ useChatMessages(session)
  ├─ useAgentRunner({ session, ... })
  │     └─ Agent 事件流含 plan_exit_request → 设 planApproval state
  │
  ├─ planApproval state ─→ <PlanApprovalDialog onSelect=... />
  │     └─ onSelect → session.exitPlanMode / addSystemReminder
  │
  ├─ <InputBar permissionMode={session.permissionMode} ... />  ← footer 内联渲染 ModeIndicator
  │
  ├─ useKeyboardInput
  │     └─ chat:cycleMode handler → getNextPermissionMode → session.setPermissionMode
  │
  └─ commandContext.setPermissionMode → session.setPermissionMode

Agent.run() 每轮:
  ├─ if plan mode: session.addSystemReminder(reminder)
  └─ _executeTools:
       ├─ ExitPlanMode → plan_exit_request 事件
       ├─ plan 拦截（非只读 + 非 plans/ 路径）→ 错误结果
       └─ 正常执行
```

依赖方向（无环）：`agent → { prompt, conversation, tools }`；`prompt → node:fs/path`；`commands → { conversation(type), prompt }`；`tui → conversation(type), prompt`。

## 文件组织

```
src/
├── conversation/session.ts        ★ 修改：PermissionMode 状态 + slug
├── prompt/                         ★ 新目录（统一提示词归集，见技术决策）
│   ├── default-prompt.ts          ★ 迁移自 conversation/prompts.ts：DEFAULT_SYSTEM_PROMPT
│   └── plan-mode.ts               ★ 新建：提醒构造 + plan 文件
├── commands/plan/                  ★ 新建
│   ├── index.ts
│   └── plan.ts
├── commands/types.ts               ★ 修改：CommandContext 加 setPermissionMode
├── commands/index.ts               ★ 修改：聚合 plan 命令
├── tools/exit-plan-mode.ts         ★ 新建：ExitPlanMode 工具
├── tools/registry.ts               ★ 修改：注册 ExitPlanMode
├── agent/events.ts                 ★ 修改：加 plan_exit_request 事件
├── agent/agent.ts                  ★ 修改：提醒注入 + 拦截 + ExitPlanMode 检测
├── tui/
│   ├── constants/modes.ts          ★ 新建：模式配置表
│   ├── theme.ts                    ★ 修改：加 planMode/autoAccept 颜色
│   ├── components/
│   │   ├── PlanApprovalDialog.tsx  ★ 新建：审批对话框
│   │   ├── ModeIndicator.tsx       ★ 新建：模式指示器（内联文本片段）
│   │   └── InputBar.tsx            ★ 修改：footer 内联渲染 ModeIndicator（新增 permissionMode prop）
│   ├── keybindings/defaultBindings.ts ★ 修改：加 shift+tab 绑定
│   ├── app-hooks/useKeyboardInput.ts  ★ 修改：加 chat:cycleMode handler
│   └── app.tsx                     ★ 修改：planApproval state + 对话框渲染 + 向 InputBar 传 permissionMode
└── （其余不变）

tests/
├── plan-mode.test.ts               ★ 新建：提醒构造 + slug + 文件路径
├── permission-mode.test.ts         ★ 新建：模式循环 + session 状态
└── agent-plan-mode.test.ts         ★ 新建：工具拦截 + ExitPlanMode 检测 + 提醒注入
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| PermissionMode 状态存储 | ConversationSession（permissionMode + prePlanMode + planSlug） | 跨 Agent 存活；`/clear` 自然重置 |
| 提示词目录归集 | 新建 `src/prompt/`，把原 `conversation/prompts.ts`（DEFAULT_SYSTEM_PROMPT）迁入为 `prompt/default-prompt.ts`，与本章新建的 `prompt/plan-mode.ts` 同居一目录 | 后续章节会专门设计提示词（模块化装配、Section 工厂等），提前建立统一目录避免散落；`prompt/` 与 `conversation/`（对话语义）、`tools/`（工具）、`agent/`（循环编排）平级，职责清晰。文件名用 `default-prompt.ts` 而非 `prompts.ts`，避免 `prompt/prompts.ts` 语义重复 |
| slug 生成位置 | 内联私有函数在 session.ts，不导出 | 避免与 prompt/plan-mode.ts 循环依赖（后者需 import PermissionMode type） |
| ExitPlanMode 工具实现 | 真工具注册 + Agent 拦截 execute | 模型可见可调用；但实际退出逻辑在 Agent 层（需读磁盘 plan + 产出事件），工具 execute 只为满足 Tool 接口 |
| ExitPlanMode 拦截时机 | `_executeTools` for-of 循环顶部最早处，先于批处理分组 | ExitPlanMode 的 category='read'，若不提前拦截会落入连续 read 工具的 `Promise.all` 并发批（agent.ts:299-312），无法产出 plan_exit_request 事件 |
| category 来源 | `ToolCall` 无 category 字段，用 `registry.get(name)?.category ?? 'command'` 反查 | 沿用 agent.ts:315 既有写法；不污染 ToolCall 类型 |
| Provider / TokenUsage | **不动**——plan mode 全部走 session 层 + agent 层 | ch13 不涉及缓存（reference 第 5 章 F3/F4 缓存内容明确不做）；Provider 接口、ChatStreamChunk、TokenUsage 字段保持不变，零回归风险 |
| plan 内容读取 | 从磁盘 `.smcode/plans/<slug>.md` 读 | 对齐 Claude Code V2；plan 可能很大，不存工具参数 |
| plan slug 生成 | Date.now().toString(36) + 随机后缀 | 简单、会话内固定、跨会话不冲突 |
| 审批对话框渲染 | 独立组件 + app.tsx 的 planApproval state | 不走命令系统（它是工具触发的异步交互）；state 驱动渲染 |
| Markdown 渲染 | 首版用 Text 按行渲染（不引 marked） | plan 是纯文本 markdown，终端简单渲染即可；避免新依赖 |
| acceptEdits 行为 | 与 default 一致（无 HITL 弹窗），仅视觉区分 | smcode 当前无权限审批系统；acceptEdits 作为循环中间态 + 视觉提示 + 未来预留 |
| Shift+Tab 在对话框内 | 原始 onKeyDown 处理（不走 keybinding 引擎） | 对齐 Claude Code；对话框内按键语义特殊 |
| ModeIndicator 位置 | InputBar footer 行内联（与快捷键提示同行，用 ` · ` 串联） | 对齐 Claude Code PromptInputFooterLeftSide 的 modePart 布局；不挤占输入框、不另起一行；ModeIndicator 组件返回内联 `<Text>` 片段（无外层 Box），由 InputBar 在 footer 组装 |
| Ctrl+G 编辑 | 调用 $EDITOR 打开 plan 文件 | 对齐 Claude Code；用 child_process.spawn |

## 编码规范

**编程语言：** TypeScript

**适用的语言规范技能：** ts-lang-spec

本次特别注意：
- 新建 7 个文件（plan-mode.ts / commands/plan/* / exit-plan-mode.ts / modes.ts / PlanApprovalDialog.tsx / ModeIndicator.tsx）均带完整文件头版权块
- ExitPlanMode 工具的 JSDoc 标注"Agent 层拦截 execute"的设计意图
- PlanApprovalDialog 的选项与按键处理加充分注释
- import 顺序规范
