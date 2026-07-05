# 第 13 章 Plan Mode 完整闭环 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 修改 | `src/conversation/session.ts` | PermissionMode 状态 + prePlanMode + planSlug（F1） |
| 迁移 | `src/prompt/default-prompt.ts` | 从 `conversation/prompts.ts` 迁入 DEFAULT_SYSTEM_PROMPT（建立统一提示词目录） |
| 新建 | `src/prompt/plan-mode.ts` | 提醒构造 + plan 文件路径 + slug 生成（F9/F10） |
| 新建 | `src/commands/plan/index.ts` | plan 命令元数据 + 懒加载（F3） |
| 新建 | `src/commands/plan/plan.ts` | plan 命令 handler（F3） |
| 修改 | `src/commands/types.ts` | CommandContext 加 setPermissionMode（F3） |
| 修改 | `src/commands/index.ts` | 聚合 plan 命令（F3） |
| 新建 | `src/tools/exit-plan-mode.ts` | ExitPlanMode 工具（F4） |
| 修改 | `src/tools/registry.ts` | 注册 ExitPlanMode（F4） |
| 修改 | `src/agent/events.ts` | 加 plan_exit_request 事件（F11） |
| 修改 | `src/agent/agent.ts` | 提醒注入 + 拦截 + ExitPlanMode 检测（F5/F9/F11） |
| 新建 | `src/tui/constants/modes.ts` | 模式配置表（F8） |
| 修改 | `src/tui/theme.ts` | 加 planMode/autoAccept 颜色（F8） |
| 新建 | `src/tui/components/PlanApprovalDialog.tsx` | 审批对话框（F7） |
| 新建 | `src/tui/components/ModeIndicator.tsx` | 模式指示器，内联文本片段（F8） |
| 修改 | `src/tui/components/InputBar.tsx` | footer 内联渲染 ModeIndicator（新增 permissionMode prop，F8） |
| 修改 | `src/tui/keybindings/defaultBindings.ts` | 加 shift+tab 绑定（F2） |
| 修改 | `src/tui/app-hooks/useKeyboardInput.ts` | 加 chat:cycleMode handler（F2） |
| 修改 | `src/tui/app.tsx` | planApproval state + 对话框 + 向 InputBar 传 permissionMode + commandContext（F7 接线） |
| 新建 | `tests/plan-mode.test.ts` | 提醒 + slug + 路径单测 |
| 新建 | `tests/permission-mode.test.ts` | 模式循环 + 状态单测 |
| 新建 | `tests/agent-plan-mode.test.ts` | 拦截 + ExitPlanMode + 注入单测 |

---

## T1: session.ts 加 PermissionMode 状态（F1）

**文件：** `src/conversation/session.ts`
**依赖：** 无
**步骤：**
1. 在文件顶部（import 之后）定义并导出 `export type PermissionMode = 'default' | 'acceptEdits' | 'plan';`
2. 在 `_messages` 字段后新增三个私有字段：
   - `private _permissionMode: PermissionMode = 'default';`
   - `private _prePlanMode: PermissionMode | null = null;`
   - `private _planSlug: string = generatePlanSlug();`
3. 新增 getter：`get permissionMode()` / `get prePlanMode()` / `get planSlug()`
4. 新增 `setPermissionMode(mode: PermissionMode): void`——仅设 `_permissionMode`，不碰 prePlanMode
5. 新增 `enterPlanMode(): void`——`this._prePlanMode = this._permissionMode; this._permissionMode = 'plan';`
6. 新增 `exitPlanMode(target?: PermissionMode): void`——`this._permissionMode = target ?? this._prePlanMode ?? 'default'; this._prePlanMode = null;`
7. slug 生成：**在 session.ts 内定义私有函数 `generatePlanSlug(): string`（不导出）**，返回 `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`。**注意**：slug 生成器内联在 session.ts，不放在 prompt/plan-mode.ts——因 plan-mode.ts 需 import PermissionMode type，若它再导出 slug 给 session 用就成循环依赖

**验证：** `grep -n "permissionMode\|prePlanMode\|planSlug\|enterPlanMode\|exitPlanMode" src/conversation/session.ts` 命中各定义

---

## T2: 建立 prompt/ 目录 + 新建 plan-mode.ts（F9/F10）

**文件：** `src/prompt/default-prompt.ts`（迁移）+ `src/prompt/plan-mode.ts`（新建）
**依赖：** T1（PermissionMode type）
**步骤：**
1. **建立统一提示词目录**：把 `src/conversation/prompts.ts` 迁移为 `src/prompt/default-prompt.ts`——内容逐字不变（DEFAULT_SYSTEM_PROMPT），仅更新文件头的 `File name` 与 `Description`；同步更新 `src/tui/app.tsx` 的 import 路径（`../conversation/prompts.js` → `../prompt/default-prompt.js`），删除原文件。理由：后续章节会专门设计提示词（模块化装配、Section 工厂等），提前把 `src/prompt/` 建为统一归集目录，与 `conversation/`（对话语义）、`tools/`（工具）、`agent/`（循环编排）平级
2. 创建 `src/prompt/plan-mode.ts`，带统一文件头（`File name: prompt/plan-mode.ts`，`Description: Plan Mode 提醒构造与计划文件管理`）
3. import：`existsSync` from node:fs、`join` from node:path、`type { PermissionMode }` from ../conversation/session.js
4. 定义 `export const REMINDER_INTERVAL = 5;`
5. 实现 `getPlanFilePath(workDir: string, slug: string): string`——`return join(workDir, '.smcode', 'plans', `${slug}.md`);`
6. 实现 `planFileExists(workDir: string, slug: string): boolean`——`return existsSync(getPlanFilePath(workDir, slug));`
7. 定义 5 个模板字符串常量：完整版 / 精简版 / 进入版 / 退出版 / acceptEdits 版（含各自占位符 `%PLAN_FILE_INFO%` / `%PLAN_PATH%` / `%EXTRA%`）
8. **完整版提醒（`planModeFullReminder`）由 5 段组成**（对齐 reference 第 5 章结构）：①plan mode 激活声明 + 禁止非只读操作；②可用工具清单（ReadFile/Glob/Grep + 写 plan 文件到指定路径）；③plan 文件信息（`%PLAN_FILE_INFO%` 占位符，按 planExists 切换"已存在"/"待创建"措辞）；④5 阶段工作流（Initial Understanding 调研 / Design 设计 / Review 审查 / Final Plan 产出 / Call ExitPlanMode 退出）；⑤退出指引（调 ExitPlanMode 触发用户审批）
9. 实现 `buildPlanModeReminder(planPath, planExists, iteration): string`——`iteration === 1 || (iteration - 1) % REMINDER_INTERVAL === 0` 返回完整版（替换 `%PLAN_FILE_INFO%`），否则精简版（替换 `%PLAN_PATH%`）
10. 实现 `buildPlanModeEnterReminder(planPath, planExists): string`——进入时提醒
11. 实现 `buildPlanModeExitReminder(planPath, planExists): string`——退出时提醒（附 plan 路径）
12. 实现 `buildAcceptEditsReminder(): string`——切到 acceptEdits 的提醒

**验证：** `grep -n "export function\|export const REMINDER" src/prompt/plan-mode.ts` 命中 7 处

---

## T3: 新建 commands/plan/（F3）

**文件：** `src/commands/plan/index.ts` + `src/commands/plan/plan.ts`
**依赖：** T1、T2、T4（CommandContext 类型）
**步骤：**
1. 新建 `src/commands/plan/index.ts`，结构对齐 clear/index.ts：
   - 元数据：type=`local`、name=`plan`、description=`进入规划模式（只读调研 + 产出计划）`、懒加载
2. 新建 `src/commands/plan/plan.ts`：
   - import buildPlanModeEnterReminder / getPlanFilePath / planFileExists from ../../prompt/plan-mode.js
   - import type { LocalCommandHandler } from ../types.js
   - handler 逻辑：
     - 若已在 plan 模式（`ctx.permissionMode === 'plan'`——需 CommandContext 新增 permissionMode 读取，或 handler 不判断直接进入）：调 `ctx.setPermissionMode('plan')`（enterPlanMode 语义——但 CommandContext 只暴露 setPermissionMode，需在 app.tsx 接线时调 session.enterPlanMode）+ `ctx.addSystemReminder(enter 提醒)` + 返回"已进入规划模式..."
     - 简化：handler 调 `ctx.enterPlanMode()` + `ctx.addSystemReminder(enter 提醒)` + 返回提示文本
3. CommandContext 需新增 `enterPlanMode: () => void` 与 `addSystemReminder: (content: string) => void`（T4 处理）

**验证：** `ls src/commands/plan/` 列出 index.ts + plan.ts

---

## T4: CommandContext 扩展（F3）

**文件：** `src/commands/types.ts`
**依赖：** T1（PermissionMode type）
**步骤：**
1. import `type { PermissionMode }` from ../conversation/session.js
2. 在 CommandContext 接口新增：
   - `permissionMode: PermissionMode;`（供 plan handler 判断当前模式）
   - `enterPlanMode: () => void;`（缓存 prePlanMode + 切 plan）
   - `addSystemReminder: (content: string) => void;`

**验证：** `grep -n "permissionMode\|enterPlanMode\|addSystemReminder" src/commands/types.ts` 命中

---

## T5: 新建 ExitPlanMode 工具（F4）

**文件：** `src/tools/exit-plan-mode.ts`
**依赖：** T1
**步骤：**
1. 创建文件，带统一文件头
2. import type { Tool, ToolResult, ToolContext } from ./types.js
3. 实现 `export class ExitPlanModeTool implements Tool`：
   - `readonly name = 'ExitPlanMode';`
   - `readonly description` = 一段文本：告知模型"完成计划后调用此工具申请退出 plan 模式，用户将审批你的计划。从磁盘读 plan 文件，不需传 plan 内容参数。"
   - `readonly category = 'read' as const;`（避免被 plan 模式拦截）
   - `schema()`：返回 `{ type:'object', properties:{} }`（无参数）
   - `async execute(): Promise<ToolResult>`：返回占位 `{ output: 'ExitPlanMode requested', isError: false }`（Agent 层拦截，不实际执行）

**验证：** `grep -n "ExitPlanMode\|class ExitPlanModeTool" src/tools/exit-plan-mode.ts` 命中

---

## T6: 注册 ExitPlanMode 到 registry（F4）

**文件：** `src/tools/registry.ts`
**依赖：** T5
**步骤：**
1. import ExitPlanModeTool from ./exit-plan-mode.js
2. 在 `createToolRegistry()` 内 `register(new ExitPlanModeTool())`
3. 注意：getToolsForOpenAI 会自动把它暴露给模型——plan 模式下模型能看到并调用

**验证：** `grep -n "ExitPlanMode" src/tools/registry.ts` 命中

---

## T7: agent/events.ts 加事件（F11）

**文件：** `src/agent/events.ts`
**依赖：** 无
**步骤：**
1. 在 AgentEvent 联合类型末尾新增：
```typescript
/** 模型调用了 ExitPlanMode，请求用户审批计划 */
| { type: 'plan_exit_request'; planContent: string; planPath: string }
```

**验证：** `grep -n "plan_exit_request" src/agent/events.ts` 命中

---

## T8: agent.ts 提醒注入 + 拦截 + ExitPlanMode 检测（F5/F9/F11）

**文件：** `src/agent/agent.ts`
**依赖：** T1、T2、T5、T7
**步骤：**
1. import：buildPlanModeReminder / getPlanFilePath / planFileExists from ../prompt/plan-mode.js；readFileSync from node:fs
2. **提醒注入（F9）**：`run()` 每轮 iteration++ 后、messagesForModel 前：
```typescript
if (this._session.permissionMode === 'plan') {
  const planPath = getPlanFilePath(this._workDir, this._session.planSlug);
  this._session.addSystemReminder(
    buildPlanModeReminder(planPath, planFileExists(this._workDir, this._session.planSlug), iteration),
  );
}
```
3. **ExitPlanMode 检测（F11）——置于 `_executeTools` for-of 循环顶部最早处**：现有 `_executeTools`（agent.ts:289-332）对连续 `category==='read'` 工具做 `Promise.all` 并发批处理（agent.ts:299-312）。ExitPlanMode 的 category 是 `'read'`，若不在分组前拦截会落入并发批、无法产出 `plan_exit_request` 事件。故在 for-of 循环体第一行（先于 category 反查、先于批处理分组）优先检测：
```typescript
// ExitPlanMode 检测：不执行工具，产出审批请求事件（必须在 read 批处理分组之前）
if (tc.name === 'ExitPlanMode') {
  const planPath = getPlanFilePath(this._workDir, this._session.planSlug);
  let planContent = '';
  try { planContent = readFileSync(planPath, 'utf-8'); } catch { /* 文件不存在 */ }
  events.push({ type: 'plan_exit_request', planContent, planPath });
  continue;  // 不执行工具、不回灌 tool_result、不进批处理
}
```
4. **plan 模式工具拦截（F5）**——在 ExitPlanMode 检测之后、批处理分组之前：
```typescript
// category 反查：ToolCall 对象无 category 字段，沿用 agent.ts:315 既有写法
const category = this._registry.get(tc.name)?.category ?? 'command';
const blockReason = this._checkPlanModeBlock(tc.name, category, tc.arguments);
if (blockReason !== '') {
  events.push({ type: 'tool_result', toolCallId: tc.id, toolName: tc.name, result: { output: `Error: ${blockReason}`, isError: true }, elapsed: 0 });
  continue;
}
```
5. **新增私有方法 `_checkPlanModeBlock(name, category, args)`**：逻辑同 ch12 草稿，但豁免路径改为 `.smcode/plans/`；category 参数由调用方在步骤 4 通过 registry 反查后传入
6. 注意：ExitPlanMode 显式检测（步骤 3）在拦截（步骤 4）之前——即使没有步骤 3，ExitPlanMode 的 category='read' 也不会被拦截，但步骤 3 让它产出审批事件而非走正常工具执行

**验证：** `grep -n "plan_exit_request\|ExitPlanMode\|_checkPlanModeBlock\|buildPlanModeReminder" src/agent/agent.ts` 命中

---

## T9: 模式配置表 + theme 颜色（F8）

**文件：** `src/tui/constants/modes.ts`（新建）+ `src/tui/theme.ts`（修改）
**依赖：** T1
**步骤：**
1. 新建 `src/tui/constants/modes.ts`：
   - import type { PermissionMode } from ../../conversation/session.js
   - 定义 ModeConfig 接口：`{ symbol: string; title: string; themeKey: 'autoAccept' | 'planMode' | 'text' }`
   - 定义 `export const PERMISSION_MODE_CONFIG: Record<PermissionMode, ModeConfig>`：
     - default: `{ symbol:'', title:'Default', themeKey:'text' }`
     - acceptEdits: `{ symbol:'⏵⏵', title:'accept edits', themeKey:'autoAccept' }`
     - plan: `{ symbol:'⏸', title:'plan mode', themeKey:'planMode' }`
   - 实现 `getNextPermissionMode(current: PermissionMode): PermissionMode`：default→acceptEdits→plan→default
2. 修改 `src/tui/theme.ts`：新增 `planMode: 'ansi:cyan'` 与 `autoAccept: 'ansi:magentaBright'`

**验证：** `grep -n "planMode\|autoAccept" src/tui/theme.ts src/tui/constants/modes.ts` 命中

---

## T10: 新建 PlanApprovalDialog（F7）

**文件：** `src/tui/components/PlanApprovalDialog.tsx`
**依赖：** T9
**步骤：**
1. 创建文件，带统一文件头
2. import：React、Box/Text/useInput from @smai-kit/smink、theme、figures constants
3. 定义 Props：`{ planContent: string; planPath: string; onSelect: (choice, feedback?) => void }`
4. 定义选项数组（3 固定 + 1 拒绝）：
   - `{ value:'accept-edits', label:'Yes, auto-accept edits' }`
   - `{ value:'default', label:'Yes, manually approve' }`
   - `{ value:'reject', label:'No, keep planning' }`
5. 实现 `export function PlanApprovalDialog(props)`：
   - 用 useState 管理 selectedIndex、反馈输入模式
   - useInput 处理 ↑↓（导航）、Enter（选择）、Shift+Tab（快速选 accept-edits）、Ctrl+G（编辑 plan 文件，用 child_process.spawn 调 $EDITOR）
   - 渲染：planMode 色圆角边框 + 标题"Ready to code?" + dashed 边框包裹 plan 内容（按行 Text 渲染）+ 选项列表（选中项高亮）+ 底部提示
   - onSelect 回调：accept-edits→`onSelect('accept-edits')`、default→`onSelect('default')`、reject→`onSelect('reject', feedback)`
6. Ctrl+G 编辑：`spawn(process.env.EDITOR ?? 'vi', [planPath], { stdio: 'inherit' })`——编辑后重读文件内容更新 planContent state

**验证：** `grep -n "PlanApprovalDialog\|onSelect" src/tui/components/PlanApprovalDialog.tsx` 命中

---

## T11: 新建 ModeIndicator（F8）

**文件：** `src/tui/components/ModeIndicator.tsx`
**依赖：** T9
**步骤：**
1. 创建文件，带统一文件头
2. import：Text from @smai-kit/smink、PERMISSION_MODE_CONFIG from ../constants/modes.js、theme from ../theme.js
3. 定义 Props：`{ mode: PermissionMode }`
4. 实现 `export function ModeIndicator({ mode })`：
   - 若 mode === 'default' 返回 null（不显示）
   - 取 config = PERMISSION_MODE_CONFIG[mode]
   - 渲染（返回单个内联 `<Text>` 片段，无外层 Box，供 InputBar footer 用 ` · ` 串联）：`<Text color={theme[config.themeKey]}>{config.symbol} {config.title} on <Text color={theme.dim}>(shift+tab to cycle)</Text></Text>`

**验证：** `grep -n "ModeIndicator" src/tui/components/ModeIndicator.tsx` 命中

---

## T12: Shift+Tab 绑定 + cycleMode handler（F2）

**文件：** `src/tui/keybindings/defaultBindings.ts` + `src/tui/app-hooks/useKeyboardInput.ts`
**依赖：** T1、T9、ch12 keybinding 引擎
**步骤：**
1. `defaultBindings.ts`：Chat context 的 bindings 加 `'shift+tab': 'chat:cycleMode'`
2. `useKeyboardInput.ts`：新增 `useKeybinding('chat:cycleMode', () => { if (menuOpen()) return; const next = getNextPermissionMode(session.permissionMode); session.setPermissionMode(next); session.addSystemReminder(对应切换提醒); })`
   - 切换提醒：进 plan 用 buildPlanModeEnterReminder、出 plan 用 buildPlanModeExitReminder、进 acceptEdits 用 buildAcceptEditsReminder
   - 注意：useKeyboardInput 需拿到 session 引用（目前它不直接持有 session——需通过入参传入或从 chat 获取）

**验证：** `grep -n "shift+tab\|cycleMode" src/tui/keybindings/defaultBindings.ts src/tui/app-hooks/useKeyboardInput.ts` 命中

---

## T13: app.tsx 接线（F7 + F3 + F8）

**文件：** `src/tui/app.tsx`
**依赖：** T1~T12
**步骤：**
1. import PlanApprovalDialog / ModeIndicator / 相关提醒构造函数
2. 新增 state：`const [planApproval, setPlanApproval] = useState<{ planContent: string; planPath: string } | null>(null);`
3. useAgentRunner 事件消费新增 `plan_exit_request` 分支：`setPlanApproval({ planContent: ev.planContent, planPath: ev.planPath })`
4. commandContext 新增字段：
   - `permissionMode: chat.session.permissionMode`
   - `enterPlanMode: () => chat.session.enterPlanMode()`
   - `addSystemReminder: (c) => chat.session.addSystemReminder(c)`
5. 渲染区：
   - planApproval 非空时渲染 `<PlanApprovalDialog planContent={...} planPath={...} onSelect={handlePlanApprovalSelect} />`
   - handlePlanApprovalSelect：accept-edits → `chat.session.exitPlanMode('acceptEdits')` + addSystemReminder(exit 提醒)；default → `chat.session.exitPlanMode('default')` + addSystemReminder(exit 提醒)；reject → 留 plan + addSystemReminder(反馈)；最后 `setPlanApproval(null)`
6. 向 InputBar 传 `permissionMode={chat.session.permissionMode}` prop（ModeIndicator 由 InputBar footer 内联渲染；app.tsx 不再独立渲染 `<ModeIndicator>`，import 也相应移除）
7. useKeyboardInput 入参补 `session: chat.session`（供 cycleMode handler 用）

**验证：** `grep -n "planApproval\|PlanApprovalDialog\|ModeIndicator\|enterPlanMode" src/tui/app.tsx` 命中

---

## T14: 单测（3 个文件）

**文件：** `tests/plan-mode.test.ts` + `tests/permission-mode.test.ts` + `tests/agent-plan-mode.test.ts`
**依赖：** T1~T8
**步骤：**
1. `plan-mode.test.ts`：buildPlanModeReminder 各 iteration（1/2/6）+ planExists 切换 + 路径 + slug 格式
2. `permission-mode.test.ts`：getNextPermissionMode 循环（default→acceptEdits→plan→default）+ session.enterPlanMode/exitPlanMode 状态 + prePlanMode 缓存恢复
3. `agent-plan-mode.test.ts`：plan 模式工具拦截（只读放行/写拦截/plans 豁免）+ ExitPlanMode 触发 plan_exit_request + default 零影响

**验证：** `npm test` 三个新测试文件全绿

---

## T15: 编译与全量测试

**文件：** 无
**依赖：** T1~T14
**步骤：**
1. `npm run build`——零错误
2. `npm test`——既有全绿 + 三个新测试全绿
3. 手动走查（AC11）：/plan 进入 → 调研 → 产出 plan → ExitPlanMode → 审批 → 执行

**验证：** build exit 0；test 全绿

---

## 执行顺序

```
T1(session)──┬─ T2(plan-mode)─┬─ T3(plan 命令)─ T4(ctx)─ T6(registry)
             │                ├─ T8(agent)     ─ T7(events)─ T5(exit tool)
             │                └─ T14(单测)
             └─ T9(modes+theme)─ T10(Dialog) ─ T11(ModeIndicator)
                              ─ T12(shift+tab) ─ T13(app.tsx) ─ T15(收尾)
```

批次：
- **批次 1**（基础）：T1、T2、T4、T5、T7、T9
- **批次 2**（核心）：T3、T6、T8、T10、T11
- **批次 3**（接线）：T12、T13
- **批次 4**（测试+收尾）：T14、T15
