# 第 11 章 TUI 职责归位重构 Plan

## 架构概览

本章是"行为不变的结构重构"——不新增模块、不改运行时行为，只把 6 处职责越界的代码归位。重构分四条主线，各自独立：

| 主线 | 动作 | 涉及目录 |
|------|------|----------|
| 常量归位（P0） | 2 个业务常量从 `tui/constants/` 搬到各自领域目录 | `conversation/` `provider/` `tui/` |
| 编排职责归位（P1） | `ConversationSession` 实例化上提到 `app.tsx`；`tui/hooks/` 改名 `tui/app-hooks/` | `tui/` |
| 文件清理（P2） | `constants/app.ts` 改名 `timing.ts`；删 `theme.ts` 死字段 | `tui/` |
| 展示适配归位（P3） | `formatArgs` 从 `ToolBlock.tsx` 搬到 `tools/format.ts` | `tools/` `tui/` |

重构后 `tui/` 边界变干净：展示层只持有 UI 用的常量/类型/组件/Hook，不再定义业务常量、不再实例化领域对象、不再承担工具参数的领域格式化。

```
重构前 tui/constants/app.ts        重构后
├── THINKING_MIN_DISPLAY_MS  ──→  tui/constants/timing.ts（改名）
├── DEFAULT_SYSTEM_PROMPT    ──→  conversation/prompts.ts（新建）
└── INITIAL_TOKEN_USAGE      ──→  provider/types.ts（并入，紧邻 TokenUsage）

重构前 useChatMessages               重构后
├── 内部 new ConversationSession ──→  app.tsx 实例化，传入 Hook
├── resetSession(systemPrompt)   ──→  replaceSession(session)（接新实例）
└── 展示消息 F2 精准更新          ──→  保留不动

重构前 tui/hooks/                重构后 tui/app-hooks/（整目录改名）
└── 6 个 Hook 文件              ──→  内容不变，路径变

重构前 ToolBlock.tsx             重构后
├── formatArgs（导出）         ──→  tools/format.ts（新建，自包含）
└── truncate（私有，渲染用）   ──→  保留（output 截断仍需要）
```

## 核心数据结构

本次重构不改任何数据结构定义。`TokenUsage` / `ConversationSession` / `DisplayMessage` / `ToolBlockInfo` 等类型与类的签名全部保持不变。仅 `useChatMessages` 的**入参形态**变化：

### useChatMessages 入参（变更点）

```typescript
// 重构前
function useChatMessages(initialSystemPrompt: string): ChatMessagesApi

// 重构后
function useChatMessages(session: ConversationSession): ChatMessagesApi
```

`ChatMessagesApi` 接口的 `resetSession` 方法签名也调整：

```typescript
// 重构前
resetSession(systemPrompt: string): void;

// 重构后
replaceSession(session: ConversationSession): void;
```

## 模块设计

### conversation/prompts.ts（新建，F1）

**职责：** 承载 smcode 的默认系统提示词，归位对话语义常量。
**对外接口：** 导出 `DEFAULT_SYSTEM_PROMPT` 常量（字符串）。
**依赖：** 无。
**理由：** 系统提示词是会话语义，`ConversationSession` 构造时消费它。独立文件而非并入 `types.ts`——为将来扩展（多角色提示词、多语言提示词）留位置，且 `types.ts` 只放类型不放运行时常量更内聚。

### provider/types.ts（修改，F2）

**职责：** 在既有 `TokenUsage` 接口定义**之后**追加 `INITIAL_TOKEN_USAGE` 常量。
**对外接口：** 新增导出 `INITIAL_TOKEN_USAGE: TokenUsage`（全零值）。
**依赖：** 无新依赖。
**理由：** `INITIAL_TOKEN_USAGE` 是 `TokenUsage` 协议的零值初值，紧邻接口定义最内聚。不开新文件——它只是个三字段零值对象，不值得独立文件。

### tools/format.ts（新建，F7）

**职责：** 工具调用参数 → 可读摘要的展示适配器。
**对外接口：**
```typescript
/** 参数摘要最大长度 */
export const ARGS_MAX_LENGTH = 80;
/** 把工具调用参数格式化为单行摘要 */
export function formatArgs(args: Record<string, unknown>): string;
```
**依赖：** 无（自包含，内联截断逻辑）。
**理由：** `formatArgs` 知道 `command`/`file_path`/`pattern` 等 tools 层字段名，是工具调用的展示适配，归属 `tools/`。`ToolBlock.tsx` 保留自己的 `truncate`（私有，给 output 渲染用）；`tools/format.ts` 自带截断，两处独立，避免展示层与适配层跨文件耦合。

### useChatMessages（修改，F3）

**职责变化：** 不再实例化 `ConversationSession`，改为持有上层传入的 session 引用。展示消息数组的 F2 精准更新职责（`appendContentDelta` / `appendThinkingDelta` / `updateToolBlock` 三个纯函数 + Hook 内部的 mutate 逻辑）完全保留不动。
**对外接口变化：**
- 入参：`initialSystemPrompt: string` → `session: ConversationSession`
- `ChatMessagesApi.resetSession(systemPrompt)` → `replaceSession(session)`
**内部变化：**
- 删除 `sessionRef = useRef(new ConversationSession(initialSystemPrompt))`，改为 `sessionRef = useRef(session)`
- `replaceSession` 实现：`sessionRef.current = session`（不再内部 new）
**依赖变化：** 不再 `import { ConversationSession }`（改用 type-only import 标注入参类型，或保留 import 因为 useRef 类型推断需要）。实测：入参类型标注需要 `ConversationSession` 类型，保留 `import type { ConversationSession }`。

### app.tsx（修改，F3 + F1 + F2）

**职责变化：** 承接 session 实例化。
**新增逻辑：**
```typescript
// 实例化 session（从 conversation/ 引用提示词）
const session = useMemo(
  () => new ConversationSession(DEFAULT_SYSTEM_PROMPT),
  [],
);
const chat = useChatMessages(session);
```
**`/clear` 适配：** commandContext 的 `resetSession` 改为重建实例并调 `replaceSession`：
```typescript
resetSession: () => chat.replaceSession(
  new ConversationSession(DEFAULT_SYSTEM_PROMPT),
),
```
**import 变化：**
- 新增 `import { ConversationSession } from '../conversation/session.js'`
- 新增 `import { DEFAULT_SYSTEM_PROMPT } from '../conversation/prompts.js'`
- 删除 `import { DEFAULT_SYSTEM_PROMPT } from './constants/app.js'`
- hooks 目录改名后，6 个 hook 的 import 路径 `./hooks/useXxx` → `./app-hooks/useXxx`

### tui/hooks/ → tui/app-hooks/（F4 整目录改名）

**动作：** `git mv src/tui/hooks src/tui/app-hooks`，文件内容零改动。
**影响面：**
- hooks 间相互引用均为同目录相对路径（`./useChatMessages`、`./useTurnProgress` 等），**目录改名不影响这些**
- `app.tsx` 的 6 个 import 路径需更新：`./hooks/` → `./app-hooks/`
- `tests/tui/useChatMessages.test.ts` 的 1 个 import 路径需更新：`src/tui/hooks/` → `src/tui/app-hooks/`
**理由：** 该目录实际承载 `useAgentRunner`（`new Agent()` + 消费 AgentEvent 流）这类应用编排 Hook，命名 `hooks` 过于泛化，`app-hooks` 与 `app.tsx` 呼应，名实相符。纯展示子组件 `tui/components/` 不跟随改名。

### tui/constants/app.ts → tui/constants/timing.ts（F5 改名）

**动作：** P0 两项搬走后，`app.ts` 仅剩 `THINKING_MIN_DISPLAY_MS`。`git mv src/tui/constants/app.ts src/tui/constants/timing.ts`，更新文件头注释的 `File name` 字段。
**引用更新：** `useTurnProgress.ts` 的 `import { THINKING_MIN_DISPLAY_MS } from '../constants/app.js'` → `'../constants/timing.js'`
**理由：** 剩下的常量是 UI 时序参数（思考最小展示时长），`timing.ts` 准确描述内容，且为将来放置更多时序常量留位置。不并入 `spinner.ts`——spinner 专指"处理中动态提示行"的动画，思考展示时长是更广的时序概念。

### theme.ts（修改，F6）

**动作：** 删除两个零引用字段：
```typescript
// 删除这两段（含注释）
/** 兼容旧引用：用户消息标签颜色（保留，避免破坏既有引用） */
user: 'ansi:green',
/** 兼容旧引用：助手消息标签颜色（保留，避免破坏既有引用） */
assistant: 'ansi:magenta',
```
**验证前置：** 已 grep 确认 `theme.user` / `theme.assistant` 全局零引用。

### ToolBlock.tsx（修改，F7）

**动作：**
- 删除 `formatArgs` 函数定义（第 55-64 行）及其 JSDoc
- 删除 `formatArgs` 专用的 `ARGS_MAX_LENGTH` 常量（第 41 行）——但保留 `truncate` 函数和 `OUTPUT_MAX_LENGTH`（组件渲染 output 仍需要）
- `truncate` 仍保留为私有（output 渲染用）
**理由：** ToolBlock 只负责渲染工具行，不再承担参数摘要的领域格式化。formatArgs 搬到 tools/ 后，ToolBlock 的导出项只剩 `ToolBlockInfo` 接口和 `ToolBlock` 组件。

### useAgentRunner.ts（修改，F2 + F7 + F4）

**import 变化：**
- `import { INITIAL_TOKEN_USAGE } from '../constants/app.js'` → `from '../../provider/types.js'`
- `import { formatArgs } from '../ToolBlock.js'` → `from '../../tools/format.js'`
- 同目录引用不变（hooks 改名不影响同目录相对路径）

## 模块交互

重构后的组合链（app.tsx 为组合根）：

```
app.tsx（组合根）
  │
  ├── new ConversationSession(DEFAULT_SYSTEM_PROMPT)   ← 从 conversation/prompts.ts
  │        ↓ 传入
  ├── useChatMessages(session)                          ← 持有 session + 展示消息
  │        ↓ chat.session 暴露
  ├── useAgentRunner({ session: chat.session, ... })
  │        ↓ new Agent({ session, ... })
  │              ↓ Agent 消费 session.getMessagesForModel()
  │
  │   常量引用链：
  ├── INITIAL_TOKEN_USAGE                               ← 从 provider/types.ts（useAgentRunner 内）
  ├── THINKING_MIN_DISPLAY_MS                           ← 从 tui/constants/timing.ts（useTurnProgress 内）
  └── formatArgs                                        ← 从 tools/format.ts（useAgentRunner 内）
```

关键变化点：session 的生命周期管理从 `useChatMessages` 内部移到 `app.tsx`，使 `useChatMessages` 回归"展示消息管理"单一职责。

## 文件组织

```
src/
├── conversation/
│   ├── prompts.ts        ★ 新建：DEFAULT_SYSTEM_PROMPT（F1）
│   ├── session.ts        （不变）
│   └── types.ts          （不变）
├── provider/
│   ├── factory.ts        （不变）
│   ├── openai.ts         （不变）
│   └── types.ts          ★ 修改：追加 INITIAL_TOKEN_USAGE（F2）
├── tools/
│   ├── format.ts         ★ 新建：formatArgs + ARGS_MAX_LENGTH（F7）
│   ├── bash.ts ...       （不变）
│   └── types.ts          （不变）
└── tui/
    ├── app.tsx           ★ 修改：承接 session 实例化 + import 路径（F1/F2/F3/F4）
    ├── app-hooks/        ★ 改名自 hooks/（F4）
    │   ├── useAgentRunner.ts    ★ 修改：import 路径（F2/F7）
    │   ├── useChatMessages.ts   ★ 修改：入参改 session（F3）
    │   ├── useCommandMenu.ts    （内容不变，随目录改名）
    │   ├── useKeyboardInput.ts  （内容不变，随目录改名）
    │   ├── useProviderModel.ts  （内容不变，随目录改名）
    │   └── useTurnProgress.ts   ★ 修改：import 路径（F5）
    ├── components/        （全部不变）
    ├── constants/
    │   ├── timing.ts     ★ 改名自 app.ts（F5）
    │   ├── figures.ts    （不变）
    │   └── spinner.ts    （不变）
    ├── utils/            （不变）
    ├── theme.ts          ★ 修改：删 user/assistant 死字段（F6）
    ├── ToolBlock.tsx     ★ 修改：删 formatArgs（F7）
    └── types.ts          （不变）

tests/
└── tui/
    └── useChatMessages.test.ts  ★ 修改：import 路径（F4，仅路径不改断言）
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| DEFAULT_SYSTEM_PROMPT 归位 | 新建 `conversation/prompts.ts`（独立文件） | 系统提示词是会话语义；独立文件为多角色/多语言扩展留位置；`types.ts` 只放类型不放运行时常量更内聚 |
| INITIAL_TOKEN_USAGE 归位 | 并入 `provider/types.ts`（紧邻 TokenUsage） | 它是 TokenUsage 协议的零值，三字段零值不值得独立文件；紧邻接口定义最内聚 |
| /clear 的 session 重建 | app.tsx 重建实例 + `replaceSession(session)` | 保持 session 生命周期在组合层；`replaceSession` 只做赋值不 new，职责单一；对外 `/clear` 行为不变 |
| hooks 目录新名 | `app-hooks` | 与 `app.tsx` 呼应；表明这些是"应用层组合单元"而非泛化的 hooks；`components/` 不跟随改名（它们是纯展示） |
| constants/app.ts 去向 | 改名 `timing.ts`（不并入 spinner.ts） | 剩余常量是 UI 时序参数；timing 比 spinner 语义更广，为将来更多时序常量留位置 |
| formatArgs 的截断逻辑 | tools/format.ts 自带，不与 ToolBlock 共享 | ToolBlock 的 truncate 服务 output 渲染，formatArgs 的截断服务参数摘要，两者用途不同；独立避免跨层耦合 |
| useChatMessages 是否保留 import ConversationSession | 保留为 `import type` | 入参类型标注需要该类型；但不再用于 `new`（运行时值由上层传入） |

## 编码规范

**编程语言：** TypeScript

**适用的语言规范技能：** ts-lang-spec

开发阶段编写代码时，必须遵循 ts-lang-spec 中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前调用该技能。本次重构特别注意：
- 搬迁的常量/函数，其 JSDoc 注释原样保留（spec 阶段五规则：未修改代码块的注释原样保留）
- 新建文件须带项目统一的文件头版权注释块（参考既有 `conversation/session.ts` 格式）
- 改名文件的 `File name` 字段同步更新
- import 排序遵循既有风格（外层包 → `../../` → `../` → `./`，按字母序）
