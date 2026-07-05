# 第 11 章 TUI 职责归位重构 Spec

## 背景

ch09 把 `app.tsx` 拆为 6 个职责 Hook，ch10 把命令系统目录化。但 `src/tui/` 目录在两轮重构后仍残留若干"职责越界"问题——本应属于业务层（conversation / provider / tools）的常量、对象实例化、编排逻辑被夹带进了展示层。审查发现 6 处：

| 编号 | 位置 | 问题 | 实质归属 |
|------|------|------|----------|
| P0-a | `tui/constants/app.ts` 的 `DEFAULT_SYSTEM_PROMPT` | 对话语义常量塞进展示层常量集 | `conversation/` |
| P0-b | `tui/constants/app.ts` 的 `INITIAL_TOKEN_USAGE` | Provider 协议零值塞进展示层 | `provider/` |
| P1-a | `useChatMessages` 内部 `new ConversationSession(...)` | 核心领域对象的实例化夹在展示消息 Hook 里 | 应上提到组合层 |
| P1-b | `tui/hooks/` 目录命名 | 实际承载 Agent 编排（`new Agent()` + 事件流消费），目录名 understates 职责 | 应改名体现真实职责 |
| P2 | `constants/app.ts` 文件定位 + `theme.ts` 两个遗留字段 | P0 搬走后 `app.ts` 只剩 1 个 UI 时序常量，文件定位模糊；`theme.user`/`theme.assistant` 注释自承"兼容旧引用"但全局零引用 | 文件改名 + 死字段删除 |
| P3 | `ToolBlock.tsx` 的 `formatArgs` | 知道 `command`/`file_path`/`pattern` 等 tools 层协议字段名，是工具调用的展示适配 | `tools/` |

这些问题不影响运行正确性，但污染了展示层的边界——读 `tui/` 代码时会误以为这些常量/对象/逻辑是"UI 用的"，实际它们是业务语义。本章做一次彻底的"职责归位"。

## 目标

- G1：把业务语义常量（`DEFAULT_SYSTEM_PROMPT` / `INITIAL_TOKEN_USAGE`）搬出 `tui/`，归位到各自领域目录
- G2：把 `ConversationSession` 的实例化从 `useChatMessages` 内部上提到组合层，Hook 只持有上层传入的 session 引用；展示消息数组的精准更新职责（F2）保留
- G3：把 `tui/hooks/` 改名为体现真实职责的目录名，使其名实相符
- G4：清理 `constants/app.ts`（P0 搬走后改名或合并）与 `theme.ts` 的死字段
- G5：把 `formatArgs` 搬到 `tools/` 作为工具调用的展示适配器
- G6：所有外部可观测行为完全不变——对话、命令、流式渲染、token 统计、思考动画、菜单全部逐字一致

## 功能需求

### 常量搬迁（P0）

- **F1：`DEFAULT_SYSTEM_PROMPT` 归位**——从 `tui/constants/app.ts` 搬到 `conversation/` 目录；展示层不得再定义该常量，改为从 `conversation/` 引用
  - F1.1：新增 `conversation/prompts.ts`（或并入既有 `conversation/types.ts`，由 plan 决定）承载默认系统提示词
  - F1.2：`app.tsx` 的两处引用（初始化 chat / `/clear` 重置 session）改从 `conversation/` 引用
- **F2：`INITIAL_TOKEN_USAGE` 归位**——从 `tui/constants/app.ts` 搬到 `provider/`；展示层改为从 `provider/` 引用
  - F2.1：承载位置紧邻 `TokenUsage` 接口定义（`provider/types.ts` 内或同目录新文件，由 plan 决定）
  - F2.2：`useAgentRunner` 的唯一引用点改从 `provider/` 引用

### 编排职责归位（P1）

- **F3：`ConversationSession` 上提**——把 session 实例化从 `useChatMessages` 内部移到组合层（`app.tsx`），Hook 只接收并持有上层传入的 session
  - F3.1：`useChatMessages` 的入参从"接收 systemPrompt 字符串、内部 new session"改为"接收已构造的 session 实例"
  - F3.2：`app.tsx` 负责 `new ConversationSession(DEFAULT_SYSTEM_PROMPT)`，传给 `useChatMessages`
  - F3.3：`/clear` 的 session 重建：`resetSession(systemPrompt)` 的调用方（`app.tsx` 的 commandContext）改为重建 session 实例并传回 Hook，或保留 Hook 内重建但入参仍是 session——具体形态由 plan 决定，**对外可见的 `/clear` 行为不变**
  - F3.4：展示消息数组的 F2 精准更新（`appendContentDelta` / `updateToolBlock` 等）职责保留在 `useChatMessages`，不受影响
- **F4：`tui/hooks/` 目录改名**——改为体现"应用编排 + 展示状态"真实职责的目录名
  - F4.1：新目录名候选：`app-hooks`（与 `app.tsx` 呼应，表明这些 Hook 是应用层组合单元）——最终命名由 plan 确认
  - F4.2：所有 import 路径同步更新（`app.tsx` + Hook 间相互引用）
  - F4.3：纯展示子组件（`tui/components/`）不跟随改名，它们仍属于 `tui/`

### 文件重命名与清理（P2）

- **F5：`constants/app.ts` 重命名**——P0 两项搬走后，该文件仅剩 `THINKING_MIN_DISPLAY_MS` 一个 UI 时序常量
  - F5.1：文件改名为体现"UI 时序"的名称（如 `timing.ts`），或并入 `spinner.ts`（同为 UI 时序参数）——具体由 plan 决定
  - F5.2：引用点（`useTurnProgress`）同步更新
- **F6：`theme.ts` 死字段删除**——删除全局零引用的死字段及其注释。耦合复查阶段对 theme.ts 定义字段 vs 实际 `theme.X` 引用做了全量对照，确认 3 个字段零引用：
  - `user` / `assistant`（注释自承"兼容旧引用"，全局零引用）
  - `statusText`（无注释但 `StatusIndicator` 实际用的是 `theme.primary` / `theme.dim`，此字段从未被引用）

### formatArgs 归位（P3）

- **F7：`formatArgs` 搬到 `tools/`**——作为"工具调用 → 可读摘要"的展示适配器
  - F7.1：承载位置：`tools/` 下新文件（如 `tools/format.ts`）或并入既有 `tools/types.ts`——由 plan 决定
  - F7.2：`useAgentRunner` 的引用点改从 `tools/` 引用
  - F7.3：`ToolBlock.tsx` 不再导出 `formatArgs`（它只负责渲染，不再承担参数摘要的领域格式化）

## 非功能需求

- **N1：行为不变（回归守护）**——`tests/` 下既有测试全部继续通过；启动应用后对话、命令、流式渲染、token 统计、思考动画、Provider/Model 菜单、`/clear` 全部与重构前逐字一致
- **N2：类型严格**——`tsc -p tsconfig.json`（或等价构建命令）编译通过
- **N3：零新依赖**——纯结构调整，不引入新库
- **N4：import 路径完整**——所有搬迁的符号，其全部引用点的 import 路径同步更新，无悬空引用、无重复定义
- **N5：代码符合 TypeScript 语言规范**——遵循 plan.md 声明的 ts-lang-spec 要求（命名、注释、JSDoc 风格）

## 不做的事

- **不做**任何功能新增——纯结构重构，无新行为
- **不做**对 `Agent` / `Provider` / `ConversationSession` / 工具实现的内部逻辑改动——只动它们的"被实例化位置"和"被引用路径"
- **不做**对展示子组件（`tui/components/*`）的改动——它们已是纯展示，不在本次范围
- **不做**状态管理库引入（Redux / Zustand 等）——F3 的 session 上提仅在既有 React Hook 模式内完成
- **不做**对 `useAgentRunner` 内部 `new Agent()` + 事件流消费逻辑的拆分——它作为"应用编排 Hook"留在新目录，内部逻辑不动（仅目录名变）
- **不做**对 `constants/figures.ts` / `constants/spinner.ts` / `utils/*` / `theme.ts`（除 F6 三个死字段外）的改动——它们合规
- **不做**测试重写——既有测试是回归守护，必须全绿；如因 import 路径变化需调整测试的 import，仅限路径调整不改断言

## 验收标准

- **AC1（F1）**：`tui/` 内不再定义 `DEFAULT_SYSTEM_PROMPT`；`conversation/` 内存在其定义；`app.tsx` 从 `conversation/` 引用（验证：`grep -rn DEFAULT_SYSTEM_PROMPT src/` 的定义点在 conversation/）
- **AC2（F2）**：`tui/` 内不再定义 `INITIAL_TOKEN_USAGE`；`provider/` 内存在其定义；`useAgentRunner` 从 `provider/` 引用（验证：`grep -rn INITIAL_TOKEN_USAGE src/` 的定义点在 provider/）
- **AC3（F3）**：`useChatMessages` 入参为 session 实例而非 systemPrompt 字符串；`app.tsx` 出现 `new ConversationSession(...)`（验证：审查两文件签名 + grep `new ConversationSession` 命中 app.tsx）
- **AC4（F4）**：`tui/hooks/` 目录已改名（如 `app-hooks/`），无残留旧目录；所有 import 路径更新（验证：`ls src/tui/` + `grep -rn 'tui/hooks' src/` 零命中）
- **AC5（F5）**：`constants/app.ts` 已改名或合并，旧文件名不存在；`THINKING_MIN_DISPLAY_MS` 仍可被引用（验证：`grep -rn THINKING_MIN_DISPLAY_MS src/` 定义点在新位置）
- **AC6（F6）**：`theme.ts` 不再含 `user` / `assistant` / `statusText` 三个零引用死字段（验证：`grep -nE "^\s+(user|assistant|statusText):" src/tui/theme.ts` 零命中）
- **AC7（F7）**：`formatArgs` 定义在 `tools/`；`ToolBlock.tsx` 不再导出它；`useAgentRunner` 从 `tools/` 引用（验证：`grep -rn formatArgs src/` 定义点在 tools/、ToolBlock.tsx 零命中）
- **AC8（N1 回归）**：`npm test`（或项目既有测试命令）全部通过（验证：测试输出全绿）
- **AC9（N2 编译）**：`npm run build` 编译通过（验证：构建 exit 0）
- **AC10（端到端，手动）**：启动应用，走查与重构前一致——发消息触发流式回复、`/clear` 清空并重建 session、`/status` 显示 token、`/providers` `/models` 弹菜单、思考动画与工具行渲染正常（验证：人工走查）
