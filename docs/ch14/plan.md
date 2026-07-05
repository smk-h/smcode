# 系统提示工程化 Plan

> 技术栈：Node.js + TypeScript 6.x（`tsc --noEmit` 类型检查、`bun test` 单测）。TUI：`@smai-kit/smink` + React 19。LLM SDK：`openai` ^6.45.0（OpenAI 兼容协议，唯一协议）。

## 技术栈

- 运行时：Node.js（`node bin/smcode.js`、`bun test`）
- 语言：TypeScript 6.x，`tsc --noEmit` 类型检查
- 模块系统：ESM（`"type": "module"`），import 时显式带 `.js` 后缀
- 协议层：`openai` SDK（OpenAI 兼容 Chat Completions），唯一协议 `src/provider/openai.ts`
- TUI：`@smai-kit/smink`、`react`
- 工具：内置 7 个（ReadFile/WriteFile/EditFile/Bash/Glob/Grep/ExitPlanMode）

## 架构概览

ch14 在三层叠加，**不改 ch04–ch13 的 Agent Loop 控制流**：

- **prompt 层（`src/prompt/`）**：
  - `sections.ts`（新增）——定义 `Section` 接口、`EnvironmentContext` 接口；八个固定 Section 工厂（`identitySection` … `environmentSection`），priority 依次 0/10/20/30/40/50/60/70。
  - `builder.ts`（新增）——`PromptBuilder` 类（add/build）、`detectEnvironment(workDir)`、`BuildOptions` 接口、`buildSystemPrompt(env, opts?)` 主入口。
  - `plan-mode.ts`（改造）——ch13 既有逻辑零改动，**仅新增** `buildPlanModeReentryReminder(planPath, planFileExists)` 一个导出函数 + 对应模板常量。
  - `default-prompt.ts`（保留）——`DEFAULT_SYSTEM_PROMPT` 常量保留供 `/clear` 重建 session 与测试兼容；正式装配改走 `buildSystemPrompt`。
  - prompt 层只依赖 `node:child_process` / `node:os` / `node:fs`，不依赖 provider 层。

- **provider 层（`src/provider/`）**：
  - `types.ts`（改造）——`TokenUsage` 增加 `cachedTokens: number` 字段；`INITIAL_TOKEN_USAGE` 同步加该字段（值 0）。
  - `openai.ts`（改造）——usage chunk 解析处读 `chunk.usage.prompt_tokens_details?.cached_tokens ?? 0` 填入 `cachedTokens`；`promptTokens` 减除 `cachedTokens` 避免双计（`Math.max(0, prompt_tokens - cachedTokens)`）。
  - **`OpenAIProvider` 构造器签名不变**——systemPrompt 不经 provider 注入，而是经 `ConversationSession` 构造时作为首条 `role: system` 消息进入 `getMessagesForModel()` 序列，provider 只负责把 messages 原样序列化。

- **装配触发点（`src/tui/app.tsx`）**：
  - `new ConversationSession(DEFAULT_SYSTEM_PROMPT)` 改为 `new ConversationSession(buildSystemPrompt(detectEnvironment(workDir), { model: providerModel.modelName 对应的 model value }))`。
  - `/clear` 重建 session 处同样改装配调用。
  - Shift+Tab 重新进入 plan 的分支，新增 `buildPlanModeReentryReminder` 注入。

数据流：

```
App 初始化
  │
  ├─ env = detectEnvironment(process.cwd())
  ├─ env.model = <当前 provider 的 model value>
  ├─ systemPrompt = buildSystemPrompt(env)        ← PromptBuilder 按 priority 拼 8 个 Section
  └─ session = new ConversationSession(systemPrompt)
          │
          └─ getMessagesForModel() 首条 = { role: 'system', content: systemPrompt }
                                          ↑ 稳定前缀，置于全部对话历史之前

Agent.run() 每轮 iteration++ 后（ch13 既有，零改动）:
  ├─ if (permissionMode === 'plan'):
  │     session.addSystemReminder(buildPlanModeReminder(planPath, isExists, iteration))
  └─ provider.stream({ messages: session.getMessagesForModel(), tools }, signal)
          │
          └─→ usage chunk: { prompt_tokens, completion_tokens, prompt_tokens_details.cached_tokens }
                  ↓ 解析
                TokenUsage { promptTokens(已减 cached), completionTokens, totalTokens, cachedTokens }
```

## 数据流

```
TUI App 初始化（useMemo 一次性）
    │
    ├─ env = detectEnvironment(workDir);  env.model = providerModel.modelValue
    ├─ systemPrompt = buildSystemPrompt(env, opts?)    ← 8 个固定 Section + 可选空槽
    └─ session = new ConversationSession(systemPrompt)
            │
            └─→ messages 首条 = { role:'system', content: systemPrompt }   ← 稳定可缓存前缀

/clear 重建 session：
    └─ chat.replaceSession(new ConversationSession(buildSystemPrompt(env)))

Agent.run() 每轮 iteration++ 后：
    ├─ (ch13 既有，零改动) if plan mode: session.addSystemReminder(buildPlanModeReminder(...))
    └─ provider.stream({ messages: session.getMessagesForModel(), tools }, signal)
            │
            └─→ for await chunk of stream:
                    case 'usage': {
                      promptTokens: max(0, prompt_tokens - cached_tokens),
                      completionTokens,
                      totalTokens,
                      cachedTokens: prompt_tokens_details?.cached_tokens ?? 0,
                    }

Shift+Tab 重新进入 plan（ch14 新增）：
    └─ if (hasExitedPlan && planFileExists):
           session.addSystemReminder(buildPlanModeReentryReminder(planPath, true))
```

## 核心数据结构与接口

### Section 与 EnvironmentContext（`src/prompt/sections.ts` 新增）

```ts
/** 系统提示模块——按 priority 升序拼装，模块间以空行分隔 */
export interface Section {
  /** 模块名（用于调试标识，不进入最终字符串） */
  name: string;
  /** 优先级（数值越小越靠前；固定模块 0/10/20/30/40/50/60/70，可选模块 90/95/100） */
  priority: number;
  /** 模块正文 */
  content: string;
}

/** 环境上下文——detectEnvironment 的返回值，environmentSection 的入参 */
export interface EnvironmentContext {
  /** 工作目录（绝对路径） */
  workDir: string;
  /** 操作系统平台（process.platform，如 'win32' / 'linux' / 'darwin'） */
  os: string;
  /** CPU 架构（process.arch，如 'x64' / 'arm64'） */
  arch: string;
  /** Shell 标识（process.env.SHELL ?? 'bash'；Windows 下通常回退 bash） */
  shell: string;
  /** 是否 Git 仓库 */
  isGitRepo: boolean;
  /** Git 分支名（非仓库时为空串） */
  gitBranch: string;
  /** 当前模型标识（来自 provider 配置） */
  model: string;
  /** 当前日期（ISO yyyy-mm-dd） */
  date: string;
}

/** 八个固定 Section 工厂，各自返回带 priority 的 Section */
export function identitySection(): Section;          // priority=0
export function systemSection(): Section;            // priority=10
export function doingTasksSection(): Section;        // priority=20
export function executingActionsSection(): Section;  // priority=30
export function usingToolsSection(): Section;        // priority=40  ← F5 双重强化
export function toneStyleSection(): Section;         // priority=50
export function outputEfficiencySection(): Section;  // priority=60
export function environmentSection(env: EnvironmentContext): Section;  // priority=70
```

### PromptBuilder 与 buildSystemPrompt（`src/prompt/builder.ts` 新增）

```ts
/** 模块化系统提示装配器 */
export class PromptBuilder {
  private sections: Section[];
  /** 追加一个模块，返回 this 支持链式 */
  add(s: Section): this;
  /** 按 priority 升序排序 → 各 content.trim() → 过滤空 → 以 '\n\n' 拼接 */
  build(): string;
}

/** 可选模块的入参——三个槽位本章不接入真实数据源，传入则装配 */
export interface BuildOptions {
  /** 已激活 Skill 段（priority=90） */
  skillSection?: string;
  /** 自定义指令段（priority=95） */
  customInstructions?: string;
  /** 长期记忆段（priority=100） */
  memorySection?: string;
}

/**
 * 探测运行环境（含 git 状态外调）
 * 注意：本函数有副作用（execSync 调 git、new Date 取当日），不是纯函数；
 *       但 buildSystemPrompt 本身是纯函数（只依赖入参 env/opts）。
 */
export function detectEnvironment(workDir: string): EnvironmentContext;

/**
 * 装配完整系统提示（纯函数：同一 env+opts 跨调用结果逐字节相等）
 * 固定装配 8 个 Section；opts 的三个字段非空时分别 add priority=90/95/100 的可选 Section。
 */
export function buildSystemPrompt(env: EnvironmentContext, opts?: BuildOptions): string;
```

### plan-mode 新增（`src/prompt/plan-mode.ts` 改造）

```ts
/** ch14 新增：重新进入 plan 模式的提醒（plan 文件存在时注入，否则返回空串） */
export function buildPlanModeReentryReminder(
  planPath: string,
  planFileExists: boolean,
): string;
```

> 其余 `buildPlanModeReminder / buildPlanModeEnterReminder / buildPlanModeExitReminder / buildAcceptEditsReminder / getPlanFilePath / planFileExists / REMINDER_INTERVAL` 全部沿用 ch13，签名与实现零改动。

### TokenUsage 扩展（`src/provider/types.ts` 改造）

```ts
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;  // ← 新增：OpenAI 兼容端点 prompt_tokens_details.cached_tokens，缺失为 0
}

export const INITIAL_TOKEN_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  cachedTokens: 0,  // ← 同步新增
};
```

### Provider 接口（签名不变）

```ts
// src/provider/types.ts
export interface Provider {
  readonly protocol: string;
  readonly baseUrl: string;
  readonly model: string;
  stream(
    request: { messages: ChatMessage[]; tools?: unknown[] },
    signal?: AbortSignal,
  ): AsyncIterable<ChatStreamChunk>;
}
```

> **systemPrompt 不进 Provider 构造器**——smcode 的 systemPrompt 经 `ConversationSession` 构造时作为首条 `role: 'system'` 消息进入 `messages` 序列；`OpenAIProvider.stream` 只把 `request.messages` 原样序列化。这是 smcode 与 reference（MewCode 把 systemPrompt 注入 LLMClient 构造器）的关键架构差异，本章沿用 smcode 既有路径，不改 Provider 签名。

### ConversationSession 构造（签名沿用）

```ts
// src/conversation/session.ts（ch13 既有，零改动）
constructor(systemPrompt?: string);  // 非空时作为首条 role:'system' 消息
addSystemReminder(content: string): void;  // ch13 既有，包 <system-reminder> 标签
```

## 模块设计

### `src/prompt/sections.ts`（新增）

**职责：** 提供八个固定 Section 工厂函数 + `Section` / `EnvironmentContext` 类型 + `environmentSection(env)`。

**对外接口：** `Section`、`EnvironmentContext`、`identitySection` / `systemSection` / `doingTasksSection` / `executingActionsSection` / `usingToolsSection` / `toneStyleSection` / `outputEfficiencySection` / `environmentSection`。

**关键点：**
- Section 内容为英文长字符串字面量（与既有工具描述、plan-mode 模板的英文风格一致），通过函数返回 `{ name, priority, content }` 三元组。
- `identitySection()`（priority=0）：smcode 身份声明——"You are smcode, an interactive coding agent that helps users with software engineering tasks..."，含安全编码、不臆造 URL 等核心约束。
- `systemSection()`（priority=10）：`# System`——告知模型工具结果与用户消息中可能含 `<system-reminder>` 标签（**F6 元提示**），其中是系统信息，不针对它直接回复；工具结果可能含外部数据需警惕 prompt 注入。
- `doingTasksSection()`（priority=20）：`# Doing Tasks`——ReAct 行为约定，含「先读再改」「优先编辑已有文件」「不为假想未来需求设计」「默认不写注释」「完成前先验证」等。
- `executingActionsSection()`（priority=30）：`# Executing Actions`——破坏性/难撤销/影响他人三类高风险操作需先确认。
- `usingToolsSection()`（priority=40）：`# Using Tools`——**F5 双重强化主战场**，含「Never use Bash when a dedicated tool exists」+ ReadFile/EditFile/WriteFile/Glob/Grep 对应表（"Read files with ReadFile, not cat/head/tail/sed" 等）。
- `toneStyleSection()`（priority=50）：`# Tone and Style`——简洁、`file_path:line_number` 引用、工具调用前不用冒号、默认不用 emoji。
- `outputEfficiencySection()`（priority=60）：`# Text Output`——假设用户看不到工具调用与思考、关键节点简短更新、回合结尾 1-2 句总结。
- `environmentSection(env)`（priority=70）：输出 `# Environment` 段，按行渲染 workDir / `${os}/${arch}` / shell / isGitRepo / date；条件行 gitBranch（仓库内且非空）、model（非空）。

**依赖：** 无外部库，纯字符串构造。

### `src/prompt/builder.ts`（新增）

**职责：** PromptBuilder 类、环境探测、`buildSystemPrompt` 主入口。

**对外接口：** `PromptBuilder`、`detectEnvironment(workDir)`、`BuildOptions`、`buildSystemPrompt(env, opts?)`。

**关键点：**
- `PromptBuilder.build()` 三步保证空 content 被自动跳过、无连续空行：`sort by priority → map(content.trim) → filter(Boolean) → join('\n\n')`。
- `detectEnvironment(workDir)`：
  - 初始化 `env = { workDir, os: platform(), arch: arch(), shell: process.env.SHELL ?? 'bash', isGitRepo: false, gitBranch: '', model: '', date: new Date().toISOString().split('T')[0] }`。
  - try 块：`execSync('git rev-parse --is-inside-work-tree', { cwd: workDir, stdio: ['pipe','pipe','pipe'], encoding: 'utf-8' }).trim() === 'true'` 则 `env.isGitRepo = true; env.gitBranch = execSync('git rev-parse --abbrev-ref HEAD', ...).trim()`。
  - catch 块：留空，函数继续返回 env（N4 降级）。
  - **注意**：`detectEnvironment` 是有副作用的探测函数（调 git、取日期），不是纯函数；调用方应在会话初始化时调一次、缓存结果，不在每轮重复调用。
- `buildSystemPrompt(env, opts = {})`（**纯函数**）：
  - `new PromptBuilder()`；依次 `add` 八个固定 Section（identitySection() … environmentSection(env)）。
  - `opts.skillSection` 非空 → `b.add({ name:'Skills', priority:90, content: opts.skillSection })`。
  - `opts.customInstructions` 非空 → `b.add({ name:'CustomInstructions', priority:95, content: opts.customInstructions })`。
  - `opts.memorySection` 非空 → `b.add({ name:'Memory', priority:100, content: opts.memorySection })`。
  - `return b.build()`。
  - **N1/F8 不变性**：函数体只读入参 `env / opts`，无 `Date.now` / 无随机源 / 无全局可变状态；同一 env+opts 跨调用结果 `===`。

**依赖：** `node:child_process`（execSync）、`node:os`（platform/arch）、`./sections.js`（类型与工厂）。

### `src/prompt/plan-mode.ts`（改造——仅追加）

**职责：** 规划模式 reminder 文本构造（ch13 既有 + ch14 补 Reentry）。

**对外接口：** 新增 `buildPlanModeReentryReminder(planPath, planFileExists)`；其余导出零改动。

**关键点：**
- 新增模板常量 `planModeReentryTemplate`（英文）：`You have re-entered plan mode. Your previous plan file is at ${PLAN_PATH_PLACEHOLDER}. Review it and continue from where you left off. You can update, refine, or restart the plan as needed. Follow the same 5-phase workflow as before.`
- 新增 `buildPlanModeReentryReminder(planPath, planFileExists)`：`planFileExists === false` 返回 `''`（不注入）；否则 `planModeReentryTemplate.replace(PLAN_PATH_PLACEHOLDER, planPath)`。
- **不改** ch13 既有的 `planModeFullReminder / planModeSparseReminder / planModeEnterTemplate / planModeExitTemplate / acceptEditsReminder / REMINDER_INTERVAL / buildPlanModeReminder / buildPlanModeEnterReminder / buildPlanModeExitReminder / buildAcceptEditsReminder / getPlanFilePath / planFileExists`——保证 `tests/prompt/plan-mode.test.ts`、`tests/agent/agent-plan-mode.test.ts` 不退化。

**依赖：** `node:fs`（existsSync）、`node:path`（join）——沿用 ch13。

### `src/prompt/default-prompt.ts`（保留）

**职责：** 保留 `DEFAULT_SYSTEM_PROMPT` 常量。

**关键点：**
- 正式装配路径（`app.tsx` 的 `new ConversationSession(...)`）改走 `buildSystemPrompt`。
- `DEFAULT_SYSTEM_PROMPT` 保留作向后兼容（测试 mock、未来 fallback）；不删除以避免破坏潜在引用。

### `src/provider/types.ts`（改造）

**职责：** `TokenUsage` 类型与零值常量。

**关键点：**
- `TokenUsage` 增加 `cachedTokens: number`。
- `INITIAL_TOKEN_USAGE` 同步加 `cachedTokens: 0`。
- `ChatStreamChunk` 的 `usage?: TokenUsage` 自动跟随更新。

### `src/provider/openai.ts`（改造）

**职责：** OpenAI 兼容协议 Provider，解析 usage 含 cached_tokens。

**关键点：**
- usage chunk 解析处（`if (chunk.usage)` 分支）扩展：
  ```ts
  const cachedTokens = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
  yield {
    type: 'usage',
    usage: {
      promptTokens: Math.max(0, (chunk.usage.prompt_tokens ?? 0) - cachedTokens),
      completionTokens: chunk.usage.completion_tokens ?? 0,
      totalTokens: chunk.usage.total_tokens ?? 0,
      cachedTokens,
    },
    raw: chunk,
  };
  ```
- `promptTokens` 减除 `cachedTokens` 避免双计（OpenAI 的 `prompt_tokens` 已含缓存命中部分）。
- `?? 0` 兜底保证字段缺失时不抛（N6）。
- **构造器、`_serializeMessages`、`stream` 主体签名零改动**。

### `src/tui/app.tsx`（改造）

**职责：** 启动时装配 systemPrompt、`/clear` 重建 session、Shift+Tab 重新进入 plan 注入 Reentry。

**关键点：**
- import 新增：`import { detectEnvironment, buildSystemPrompt } from '../prompt/builder.js';`、`import { buildPlanModeReentryReminder } from '../prompt/plan-mode.js';`。
- 会话初始化（`useMemo(() => new ConversationSession(...), [])`）改为：
  ```ts
  const env = useMemo(() => {
    const e = detectEnvironment(workDir);
    e.model = providerModel.modelValue;  // 当前模型标识
    return e;
  }, [workDir, providerModel.modelValue]);
  const session = useMemo(
    () => new ConversationSession(buildSystemPrompt(env)),
    [env],  // env 变化（workDir 或 model 切换）时重建 session
  );
  ```
  > **注意**：`providerModel.modelValue` 是当前 provider 配置的 `model` 字段值（非显示名）。需确认 `useProviderModel` 是否暴露此值；若未暴露，需补一个 getter 或从 `providerModel.providerConfig.model` 取。
- `commandContext.resetSession`（`/clear` 重建）改为：`chat.replaceSession(new ConversationSession(buildSystemPrompt(env)))`。
- Shift+Tab 切换（`handleCycleMode`）的「重新进入 plan」分支：需追踪 `hasExitedPlan` 标志（`useRef<boolean>`）。当 `next === 'plan' && hasExitedPlan && planFileExists(workDir, planSlug)` 时，`session.addSystemReminder(buildPlanModeReentryReminder(planPath, true))`；当从 plan 切出（`current === 'plan'`）时设 `hasExitedPlan = true`。
  > **边界**：smcode 当前的 Shift+Tab 是 `default → acceptEdits → plan → default` 循环。从 plan 切到 default 即「退出」，再切回 plan 即「重入」。`hasExitedPlan` 标志只在「曾处于 plan 且 plan 文件已存在」时为 true，避免首次进入 plan 也注入 Reentry。
- `handlePlanApproval` 的批准分支（退出 plan）同样设 `hasExitedPlan = true`；拒绝分支（留 plan）不动该标志。

### `src/tui/app-hooks/useAgentRunner.ts`（改造）

**职责：** 消费 usage 事件累加 token。

**关键点：**
- `case 'usage'` 的 `setTokenUsage` 累加逻辑加 `cachedTokens`：
  ```ts
  setTokenUsage((previous) => ({
    promptTokens: previous.promptTokens + ev.usage.promptTokens,
    completionTokens: previous.completionTokens + ev.usage.completionTokens,
    totalTokens: previous.totalTokens + ev.usage.totalTokens,
    cachedTokens: previous.cachedTokens + ev.usage.cachedTokens,
  }));
  ```

### `src/tools/descriptions.ts`（确认——F5 双重强化已在 ch04 落地）

**职责：** 工具描述常量。

**关键点：**
- `BASH_DESCRIPTION` 已含「Do NOT use cat / head / tail / sed / echo to read or edit files — use ReadFile / WriteFile / EditFile instead」（ch04 既有）。
- `EDIT_FILE_DESCRIPTION` 已含「Read the file first (with ReadFile) to get the exact text before editing」（ch04 既有）。
- **本章不改 descriptions.ts**——F5 的「工具描述侧」已就位；本章只补「系统提示模块侧」（`usingToolsSection`）。两处文本对照即双重强化。

## 模块交互

```
App 初始化
  └─ env = detectEnvironment(workDir); env.model = provider.model
     systemPrompt = buildSystemPrompt(env, opts?)
     session = new ConversationSession(systemPrompt)
        │
        └─ messages[0] = { role:'system', content: systemPrompt }   ← 稳定前缀

/clear：
  └─ chat.replaceSession(new ConversationSession(buildSystemPrompt(env)))

Agent.run() 每轮（ch13 既有，零改动）:
  ┌─ if plan mode: session.addSystemReminder(buildPlanModeReminder(...))
  └─ provider.stream({ messages: session.getMessagesForModel(), tools }, signal)
         │
         └─→ usage chunk → TokenUsage { ..., cachedTokens }

Shift+Tab 重新进入 plan（ch14 新增）:
  └─ if (hasExitedPlan && planFileExists):
        session.addSystemReminder(buildPlanModeReentryReminder(planPath, true))
```

依赖方向（无环）：
- `app.tsx → { prompt/builder, prompt/plan-mode, conversation/session, provider, tools, agent }`
- `agent.ts → { prompt/plan-mode, conversation/session, provider, tools }`（零改动）
- `prompt/builder → prompt/sections + node:os + node:child_process`
- `prompt/sections → （无外部依赖）`
- `prompt/plan-mode → node:fs + node:path`
- `provider/openai → openai SDK + provider/types`
- `prompt ↔ provider`：**无依赖**（systemPrompt 字符串经 session 注入，provider 不 import prompt）——打破潜在环依赖。

## 文件组织

```text
smcode/
├── src/
│   ├── prompt/
│   │   ├── sections.ts          ─ 新增：Section/EnvironmentContext 类型 + 8 个固定工厂 + environmentSection
│   │   ├── builder.ts           ─ 新增：PromptBuilder、detectEnvironment、BuildOptions、buildSystemPrompt
│   │   ├── plan-mode.ts         ─ 改（仅追加）：新增 buildPlanModeReentryReminder + planModeReentryTemplate
│   │   └── default-prompt.ts    ─ 保留：DEFAULT_SYSTEM_PROMPT 向后兼容
│   ├── provider/
│   │   ├── types.ts             ─ 改：TokenUsage 加 cachedTokens；INITIAL_TOKEN_USAGE 同步
│   │   ├── openai.ts            ─ 改：usage 解析填 cachedTokens；promptTokens 减除避免双计
│   │   └── factory.ts           ─ 沿用
│   ├── conversation/
│   │   ├── session.ts           ─ 沿用（ch13 既有，零改动）
│   │   └── types.ts             ─ 沿用
│   ├── agent/
│   │   ├── agent.ts             ─ 沿用（ch13 既有，零改动）
│   │   └── events.ts            ─ 沿用（TokenUsage 改动通过 provider/types 传导）
│   ├── tools/
│   │   ├── descriptions.ts      ─ 沿用（F5 工具描述侧已在 ch04 落地）
│   │   └── ...                  ─ 沿用
│   └── tui/
│       ├── app.tsx              ─ 改：装配 buildSystemPrompt；Shift+Tab 重入注入 Reentry
│       └── app-hooks/
│           └── useAgentRunner.ts ─ 改：usage 累加 cachedTokens
└── tests/
    ├── prompt/
    │   ├── builder.test.ts        ─ 新增：PromptBuilder 排序/跳空/N1 稳定性/F5 双重强化/可选空槽
    │   ├── sections.test.ts       ─ 新增：8 工厂 priority/name；environmentSection 条件行
    │   └── plan-mode.test.ts      ─ 改（仅追加）：新增 Reentry 用例
    └── provider/
        └── openai-usage.test.ts   ─ 新增：cached_tokens 解析、缺失兜底、promptTokens 减除
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 系统提示组织 | Section 工厂 + PromptBuilder 类 + priority 排序 | F1「挂载即扩展」；优先级数值化保证排序稳定（N1）；函数返回值便于单测单 Section |
| 环境信息归属 | 作为 priority=70 的固定 Section 嵌入 systemPrompt 字符串 | smcode 的 systemPrompt 经 ConversationSession 构造时一次性进入首条 system 消息，整个会话复用；会话内跨轮稳定即满足 N1 |
| systemPrompt 注入路径 | 经 `new ConversationSession(systemPrompt)` 进入 messages 首条 system 消息 | 沿用 smcode 既有架构（session 持有 systemPrompt），不改 Provider 构造器签名；与 reference 的「systemPrompt 注入 LLMClient 构造器」不同，但效果等价——都形成稳定前缀 |
| 缓存机制 | OpenAI 兼容端点前缀缓存（自动）+ 解析 `prompt_tokens_details.cached_tokens` | smcode 仅有 OpenAI 兼容协议，无 Anthropic；前缀缓存对「system + tools 稳定」自动生效，无需手动断点；cached_tokens 字段供验证 |
| 缓存用量字段 | TokenUsage 加 `cachedTokens`（单字段） | OpenAI 兼容端点只暴露 `cached_tokens`（命中读取），无「缓存写入」概念；不像 Anthropic 有 cache_creation/cache_read 双字段。单字段足够 |
| OpenAI promptTokens 减除 | `Math.max(0, prompt_tokens - cachedTokens)` | `prompt_tokens` 已含缓存命中部分；减除后避免与 cachedTokens 双计；`Math.max(0)` 兜底负值（端点返回不一致时） |
| Provider 签名 | 维持 `stream({messages, tools}, signal)`，systemPrompt 不进构造器 | smcode 的 systemPrompt 是 messages 序列的一部分（首条 system），不需要 Provider 单独持有；改动最小，N8 可扩展性最好 |
| `<system-reminder>` 注入 | 沿用 `ConversationSession.addSystemReminder`（ch13 既有） | 已落地、已有测试覆盖（`tests/conversation/permission-mode.test.ts`）；本章不重写 |
| plan-mode 主体 | ch13 既有逻辑零改动 | 已完整实现且有测试；本章只补 Reentry 一处，避免破坏既有 |
| Reentry 触发条件 | `hasExitedPlan && planFileExists` 双条件 | 参考 mewcode-typescript 的 `hasExitedPlanModeRef.current && planExists(workDir)`；避免首次进入 plan 也注入；plan 文件不存在时 Reentry 无意义（返回空串） |
| 模块正文语言 | 英文 | 与既有工具描述（BASH_DESCRIPTION 等）、plan-mode 模板的英文风格一致；模型对英文指令遵守率经验上更稳 |
| `detectEnvironment` 副作用 | 接受其为有副作用探测函数，不强行纯化 | git 探测与取日期本质有副作用；调用方在会话初始化调一次缓存结果即可；`buildSystemPrompt` 本身保持纯函数（N1/F8 的核心约束） |
| `default-prompt.ts` 去留 | 保留 `DEFAULT_SYSTEM_PROMPT` | 避免破坏潜在引用（测试 mock、未来 fallback）；正式装配改走 buildSystemPrompt |
| prompt ↔ provider 依赖 | 无依赖（systemPrompt 经 session 注入） | 打破潜在环依赖；prompt 只依赖 node 标准库，易于单测 |

## 编码规范

**编程语言：** TypeScript 6.x（ESM）

**适用的语言规范技能：** `ts-lang-spec`（TypeScript 语言编程规范）

开发阶段编写代码时，必须遵循 `ts-lang-spec` 技能中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。具体到本项目 additionally 遵循：

- 文件头版权注释块（`Copyright © sumu. 2026-present...` 格式，见既有文件）
- ESM import 显式带 `.js` 后缀（即使源码是 `.ts`）
- `tsc --noEmit` 类型检查零错误
- `bun test` 全部通过
- 不出现 api_key 明文（`detectEnvironment` 不读 `OPENAI_API_KEY` 等敏感环境变量）
