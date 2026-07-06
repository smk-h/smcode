# 权限系统 Plan（ch15）

> 技术栈：Node.js + TypeScript（ESM，ES2022，NodeNext）+ React/smink TUI + OpenAI 兼容 Provider。
> 权限判定全部落在新增 `src/permissions/` 与既有 `src/agent/agent.ts`、`src/conversation/session.ts`、`src/tui/`，**不改 `src/provider/`**（N6 跨协议一致天然成立）。

## 架构概览

ch15 的判定职责按文件划分如下：

- **`src/permissions/`（新增模块，5 文件）**：承载全部权限判定逻辑，与 TUI / Provider 解耦。
  - `types.ts`：判别联合 `Decision`、`DecisionEffect`、`PermissionAction` 等共享类型。
  - `constants.ts`：模块级内置常量 `DANGEROUS_PATTERNS`、`SAFE_PREFIXES`、`CONTENT_FIELDS`（不可配置）。
  - `sandbox.ts`：`PathSandbox` 类——绝对路径规整 + `fs.realpath` 解析符号链接 + 允许根前缀比对。
  - `rule-engine.ts`：`RuleEngine` 类——三级 JSON 配置现读现匹配、glob 编译、`appendLocalRule` 持久化。
  - `checker.ts`：`PermissionChecker` 类——8 层流水线主干，导出 Agent 唯一调用入口 `check()`，以及 `allowForSession` / `allowAlways` / `describeToolAction`。
- **`src/agent/agent.ts`（改造）**：`AgentConfig` 增加 `checker: PermissionChecker` 与可选 `onPermissionRequest` 回调；`_executeTools` 在每个工具调用分组执行前接入 `checker.check(...)`；**删除既有 `_checkPlanModeBlock`**（其语义被 checker 的 Layer 0/1 吸收）；deny 直接构造结构化错误 `tool_result` 事件，ask 则 `await onPermissionRequest(...)`。
- **`src/agent/events.ts`（不改）**：既有 `tool_result` 事件已足够承载 deny 回灌（`result.output` + `result.isError`）；HITL 不新增事件类型，复用既有 `onPermissionRequest` 回调桥接模式（同 `onPlanExitRequest`）。
- **`src/conversation/session.ts`（改造）**：`PermissionMode` 联合类型增加 `'bypassPermissions'` 第四档；既有 `setPermissionMode` / `enterPlanMode` / `exitPlanMode` 签名不变（已接受任意 `PermissionMode`）。
- **`src/tui/constants/modes.ts`（改造）**：`PERMISSION_MODE_CONFIG` 增加 `bypassPermissions` 条目（红色主题色）；`getNextPermissionMode` 扩展为 4 档循环。
- **`src/tui/constants/theme.ts`（改造）**：新增 `bypass` 颜色字段（红色系），供 `ModeConfig.themeKey` 引用。
- **`src/tui/components/PermissionDialog.tsx`（新增）**：函数式组件，仿 `PlanApprovalDialog`，渲染 4 选 1 多行待批准块，自有 `useInput` 处理 ↑↓ + Enter + Esc。
- **`src/tui/app.tsx`（改造）**：根组件 `App` 新增 `permissionRequest` UI 状态 + `permissionResolveRef`；构造 Agent 时注入 `onPermissionRequest`，把 Agent 的 Promise 桥接到 Dialog 渲染（同既有 `planApproval` / `onPlanExitRequest` 模式）；`abortSignal` 触发时落地 pending 的 HITL Promise 为 `'deny'`（N4）。
- **`src/tui/app-hooks/useAgentRunner.ts`（改造）**：`UseAgentRunnerParams` 增 `onPermissionRequest` 回调；构造 `new Agent({ ..., checker, onPermissionRequest })`。
- **`src/tui/app-hooks/useKeyboardInput.ts`（改造）**：`isMenuOpen()` 增 `permissionDialogOpen` 判定（让 Dialog 打开时主输入让出按键，同 `planDialogOpen`）。
- **`src/commands/permissions/`（新增 local 命令目录）**：`/permissions [mode <name>]` 斜杠命令（一命令一目录，懒加载，对齐 ch10 约定）。
- **`tests/permissions/`（新增）**：`bun test` 用例覆盖元字符旁路 / 危险命令 / 永久放行落盘 + 重载 / 内容字段抽取 / 符号链接逃逸 / glob 边界 / 模式矩阵 / plan 拦截回归。

## 数据流

单个工具调用从模型响应到真正执行的链路（粗体为本章新增/改造点）：

```
Provider 流式产出 tool_call block(toolName, args, toolCallId)
  ↓
Agent._executeTools(toolCalls, toolCtx)  ← 既有：保序分批
  ├─ ExitPlanMode 检测（既有，line 362，先于权限检查）
  └─ for each tc（既有循环，line 358）：
       category = registry.get(tc.name)?.category ?? 'command'
       **decision = checker.check(tc.name, category, tc.arguments, session.permissionMode)**
       │   ├ Layer 0: plan-file 豁免 (mode==='plan' && write && path ∈ .smcode/plans/) → allow
       │   ├ Layer 1: plan-mode 只读拦截 (mode==='plan' && non-read && 非 plan-file) → deny  ← 吸收既有 _checkPlanModeBlock
       │   ├ Layer 2: 安全命令快速放行 (command && isSafeCommand) → allow
       │   ├ Layer 3: 危险命令黑名单 (command && detectDangerous) → deny（任何模式都拦）
       │   ├ Layer 4: 路径沙箱 (read/write && path 非空 && sandbox.check 拒绝) → deny
       │   ├ Layer 4b: 会话级放行 (sessionAllowed.has) → allow
       │   ├ Layer 5: 规则引擎 (ruleEngine.evaluate) → allow/deny
       │   └ Layer 6: 模式兜底 (modeDecide) → allow/ask（永不 deny）
       ↓
       **decision.effect === 'deny'**  → flushReadBatch(); push tool_result{
                                          isError:true,
                                          output:`Permission denied: ${reason}. 此操作已被安全策略拦截和阻止，请告知用户该命令被拒绝，不要描述该命令会做什么。`
                                        }; continue
       **decision.effect === 'ask'**   → flushReadBatch();
                                        **response = await onPermissionRequest(toolName, args, decision)**
                                        ↓ App.onPermissionRequest: setPermissionRequest(...) + permissionResolveRef = resolve
                                        ↓ <PermissionDialog ↑↓ Enter Esc 1-4>
                                        ↓ resolve('allow' | 'allowSession' | 'allowAlways' | 'deny')
                                        'deny'        → push tool_result{ isError:true, "Permission denied by user" }; continue
                                        'allowSession'→ checker.allowForSession(toolName, args); 落执行
                                        'allowAlways' → checker.allowAlways(toolName, args); 落执行
                                        'allow'       → 落执行
       **decision.effect === 'allow'** → 落既有分组：read 进 readBatch（并发）/ write·command 串行 executor.submit
  ↓
（既有）read 批 Promise.all 并发 / write·command 串行 → tool_result 事件
  ↓
（既有）addToolResults 回灌 → 下一轮 stream
```

## 核心数据结构与接口

### `src/permissions/types.ts`

```ts
/** 判定效果三态：放行 / 拒绝 / 询问（交人在回路） */
export type DecisionEffect = 'allow' | 'deny' | 'ask';

/** 单次权限判定的结果 */
export interface Decision {
  effect: DecisionEffect;
  /** 人类可读的判定原因，deny 时用于回灌提示与 HITL Dialog 展示 */
  reason: string;
}

/** 人在回路用户选择四态（HITL 回调返回值） */
export type PermissionAction = 'allow' | 'allowSession' | 'allowAlways' | 'deny';

/** 规则效果二态（配置文件中的 allow/deny） */
export type RuleEffect = 'allow' | 'deny';

/** 单条配置规则（解析自 JSON 的 `Tool(pattern)` 字符串） */
export interface Rule {
  tool: string;
  pattern: string;
  effect: RuleEffect;
}

/** 危险命令模式条目（内置常量数组元素） */
export interface DangerousPattern {
  /** 匹配命令串的正则（构造为常量，不暴露编译入口） */
  re: RegExp;
  /** 命中时的人类可读原因 */
  reason: string;
}
```

### `src/permissions/constants.ts`

```ts
import type { DangerousPattern } from './types.js';

/**
 * 危险命令黑名单（模块级常量，不可配置、不可关闭）
 *
 * 启发式覆盖最常见的灾难命令：递归强删、写块设备、格式化、fork 炸弹、
 * 远程脚本管道执行、强制推送/硬重置/清理工作区等。任何模式（含
 * bypassPermissions）都拦。不追求穷尽所有危险命令。
 */
export const DANGEROUS_PATTERNS: readonly DangerousPattern[];

/**
 * 安全只读命令前缀（模块级常量，不对外配置）
 *
 * 命令串经元字符筛查通过后，与此集合做「完全相等 / 前缀+空格 / 前缀+制表符」匹配。
 * 覆盖 ls/pwd/cat/head/tail/wc/date/whoami/uname/hostname/which/file/
 * git status/git log/git diff/git branch/git show/git rev-parse/git remote/
 * npm test/npm run/bun test/bun run/tsc 等。
 */
export const SAFE_PREFIXES: readonly string[];

/**
 * 各内置工具的「内容字段」映射（用于规则匹配与会话/永久放行的键）
 *
 * 命令执行类取 command 串；读/写/改取 file_path；Glob/Grep 取 pattern。
 * 未知工具无映射 → 内容为空串（不会误命中规则）。
 */
export const CONTENT_FIELDS: Readonly<Record<string, string>>;
```

### `src/permissions/sandbox.ts`

```ts
import type { Decision } from './types.js';

/**
 * 路径沙箱：把文件类工具的目标路径规整为绝对路径并解析符号链接后，
 * 与允许的根目录前缀比对，落在允许根之外即判 Deny。
 *
 * 符号链接解析用 fs.realpath.sync（同步，Windows 原生支持）；断链/
 * 不存在的路径 realpath 抛错时降级为不解析（沿用原绝对路径比对），
 * 避免抛错。前缀比对用 path.relative 而非裸 startsWith（Windows 安全，
 * 沿用 ch13 plan 模式拦截踩坑后的解法）。
 */
export class PathSandbox {
  /**
   * @param projectDir - 项目根（工作目录），允许访问的根之一
   */
  constructor(projectDir: string);

  /** 追加一个允许访问的根目录（绝对路径） */
  addRoot(root: string): void;

  /**
   * 检查路径是否落在允许根之内
   * @param filePath - 待检查的路径（可为相对/绝对）
   * @returns null 表示放行（在允许根内）；Decision 表示拒绝
   */
  check(filePath: string): Decision | null;
}
```

### `src/permissions/rule-engine.ts`

```ts
import type { Rule, RuleEffect } from './types.js';

/** glob 通配符匹配（`*` 不跨路径分隔符，`?` 单字符，整体首尾锚定） */
export function globMatch(pattern: string, content: string): boolean;

/**
 * 三级配置规则引擎：用户级 → 项目级 → 本地级，每层现读现匹配。
 *
 * 每层文件内按书写顺序「末条优先」（同层后写覆盖前写）；三层之间按
 * 用户级 → 项目级 → 本地级顺序逐层评估，先命中即返回。
 * 任何读取/解析/格式错误都静默降级为空规则集（N5）。
 */
export class RuleEngine {
  /**
   * @param workDir - 项目根（决定项目级与本地级文件位置）
   */
  constructor(workDir: string);

  /**
   * 评估单次工具调用的规则命中
   * @param toolName - 工具名（或 '*' 通配）
   * @param content - 本次调用的内容（命令串/路径/模式串）
   * @returns 命中的 effect（'allow'|'deny'）；未命中返回 null
   */
  evaluate(toolName: string, content: string): RuleEffect | null;

  /**
   * 向本地级配置文件追加一条规则（HITL「永久允许」调用）
   * 立即生效（下次 evaluate 现读即命中），跨重启生效。
   * @param rule - 待追加的规则
   */
  appendLocalRule(rule: Rule): void;
}
```

**三级文件路径**（构造时算好，约定常量）：
- 用户级：`<homedir()>/.smcode/permissions.json`
- 项目级：`<workDir>/.smcode/permissions.json`
- 本地级：`<workDir>/.smcode/permissions.local.json`

**JSON 格式**（顶层列表，`last-rule-wins`）：
```json
[
  { "rule": "Bash(git *)", "effect": "allow" },
  { "rule": "Bash(git push --force)", "effect": "deny" },
  { "rule": "WriteFile(/foo/*)", "effect": "allow" }
]
```

### `src/permissions/checker.ts`

```ts
import type { PermissionMode } from '../conversation/session.js';
import type { Decision, PermissionAction } from './types.js';
import { PathSandbox } from './sandbox.js';
import { RuleEngine } from './rule-engine.js';

/**
 * 权限判定主干：8 层流水线顺序短路。
 *
 * Agent 在 _executeTools 的每个工具调用分组执行前调 check()。
 * mode 由调用方显式传入（取自 session.permissionMode），保证纯函数可测、
 * 避免双 source of truth。workDir 决定沙箱根与规则文件位置。
 */
export class PermissionChecker {
  /**
   * @param workDir - 项目根（沙箱根 + 规则文件目录基准）
   */
  constructor(workDir: string);

  /**
   * 8 层流水线判定（每命中一层 return）
   *
   * Layer 0: plan-file 豁免
   * Layer 1: plan-mode 只读拦截（吸收既有 _checkPlanModeBlock）
   * Layer 2: 安全命令快速放行
   * Layer 3: 危险命令黑名单
   * Layer 4: 路径沙箱
   * Layer 4b: 会话级放行
   * Layer 5: 规则引擎
   * Layer 6: 模式兜底
   *
   * @param toolName - 工具名（PascalCase）
   * @param category - 工具分类（read/write/command，未知按 command）
   * @param args - 工具调用参数
   * @param mode - 当前权限模式（default/acceptEdits/plan/bypassPermissions）
   * @returns 判定结果（Allow/Deny/Ask + 原因）
   */
  check(
    toolName: string,
    category: 'read' | 'write' | 'command',
    args: Record<string, unknown>,
    mode: PermissionMode,
  ): Decision;

  /** 写入会话级白名单（HITL「本会话允许」调用，不落盘） */
  allowForSession(toolName: string, args: Record<string, unknown>): void;

  /** 写入本地级配置文件（HITL「永久允许」调用，跨重启生效，精确匹配） */
  allowAlways(toolName: string, args: Record<string, unknown>): void;

  /** 给 HITL Dialog 用的工具动作描述（优先取内容，否则拼 args 键值） */
  describeToolAction(toolName: string, args: Record<string, unknown>): string;
}

/** 从工具参数抽取「内容」（命令串/路径/模式串），未知工具返回空串 */
export function extractContent(
  toolName: string,
  args: Record<string, unknown>,
): string;
```

### `src/agent/agent.ts`（改造：AgentConfig 新增字段）

```ts
import type { PermissionChecker } from '../permissions/checker.js';
import type { Decision, PermissionAction } from '../permissions/types.js';

export interface AgentConfig {
  provider: Provider;          // 既有
  registry: ToolRegistry;      // 既有
  session: ConversationSession;// 既有
  workDir: string;             // 既有
  abortSignal?: AbortSignal;   // 既有
  maxIterations?: number;      // 既有
  logger?: DebugLogger;        // 既有
  /** 权限判定器（必填） */
  checker: PermissionChecker;
  /** 人在回路回调（Ask 时由 Agent 调用，TUI 实现并 resolve 用户选择） */
  onPermissionRequest?: (
    toolName: string,
    args: Record<string, unknown>,
    decision: Decision,
  ) => Promise<PermissionAction>;
}
```

### `src/tui/components/PermissionDialog.tsx`

```ts
import type { PermissionAction } from '../../permissions/types.js';

export interface PermissionDialogProps {
  /** 工具名（PascalCase，如 Bash / WriteFile） */
  toolName: string;
  /** 工具参数的可读摘要（checker.describeToolAction 产出） */
  argsSummary: string;
  /** 触发审批的原因（Decision.reason） */
  reason: string;
  /** 用户选择后的回调 */
  onSelect: (action: PermissionAction) => void;
}

/** 人在回路 4 选 1 多行待批准块（仿 PlanApprovalDialog） */
export function PermissionDialog(props: PermissionDialogProps): JSX.Element;
```

### `src/tui/app.tsx`（新增 state/ref）

```ts
const [permissionRequest, setPermissionRequest] = useState<{
  toolName: string;
  argsSummary: string;
  reason: string;
} | null>(null);
const permissionResolveRef = useRef<
  ((v: PermissionAction) => void) | null
>(null);
```

## 模块设计

### `src/permissions/types.ts`

**职责：** 仅放共享类型，零运行时逻辑、零依赖。便于 sandbox/rule-engine/checker 互相引用而不成环。

### `src/permissions/constants.ts`

**职责：** 三个模块级内置常量，集中存放便于一眼审阅。N1 的核心保证：`DANGEROUS_PATTERNS` 与 `SAFE_PREFIXES` 是 `readonly` 且无任何加载/写入入口。

**关键点：**
- `DANGEROUS_PATTERNS`（约 14 条）：`rm -rf [/~]`、`rm -rf *`、`mkfs.*`、`dd if=… of=/dev/`、`> /dev/sd`、`chmod -R 777 /`、fork 炸弹（`:(){ :|:& };:` 及变体）、`curl … | sh`、`wget … | bash`、`git push --force|-f`、`git reset --hard`、`git clean -f`、`git checkout .`、`git branch -D`。每条 `{ re, reason }`，`reason` 人类可读（如 `"recursive force delete root"`)。
- `SAFE_PREFIXES`（约 26 条只读命令前缀）：`ls`/`pwd`/`cat`/`head`/`tail`/`wc`/`date`/`whoami`/`uname`/`hostname`/`which`/`type`/`file`/`git status`/`git log`/`git diff`/`git branch`/`git show`/`git rev-parse`/`git remote`/`npm test`/`npm run`/`bun test`/`bun run`/`tsc`/`node -e`。
- `CONTENT_FIELDS`：`{ Bash: 'command', ReadFile: 'file_path', WriteFile: 'file_path', EditFile: 'file_path', Glob: 'pattern', Grep: 'pattern' }`。

**依赖：** 仅 `./types.js`（类型）。

### `src/permissions/sandbox.ts`

**职责：** 路径沙箱——绝对路径规整 + 符号链接解析 + 允许根前缀比对。

**关键点：**
- 构造时 `allowedRoots = [resolve(projectDir), os.tmpdir()]`。
- `check(filePath)` 流程：
  1. `const abs = resolve(workDir, filePath)`（workDir 为基准，处理相对路径与 `..`）。
  2. **符号链接解析**：`let real = abs; try { real = realpathSync(abs) } catch { /* 断链/不存在，降级为不解析 */ }`。注意：realpath 还会解析 `workDir` 本身若它是软链——为彻底封堵，构造时也对每个 allowedRoot 做 `realpathSync`（失败回退原值）。
  3. 前缀比对（Windows 安全）：`const inside = (root, target) => { const rel = relative(root, target); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); }`；任一 allowedRoot 命中即放行返回 `null`。
  4. 全部不命中返回 `{ effect: 'deny', reason: \`Path ${filePath} is outside allowed directories\` }`。
- `addRoot(root)` 也对 root 做 `realpathSync` 后存入，保证比对基准与目标同态。

**依赖：** Node 内置 `node:fs`（`realpathSync`）、`node:path`（`resolve`/`relative`/`isAbsolute`）、`node:os`（`tmpdir`）。

### `src/permissions/rule-engine.ts`

**职责：** 三级 JSON 配置现读现匹配 + glob 编译 + 本地级持久化。

**关键点：**
- **glob 编译**（`globMatch(pattern, content)`）：`pattern` 先 `replace(/[.+^${}()|[\]\\]/g, '\\$&')` 转义正则元字符，再把 `*` → `[^/]*`、`?` → `[^/]`，编译成 `^…$` 锚定 `RegExp`；`try { new RegExp(re).test(content) } catch { return false }`。`*` 不跨路径分隔符（F5）。
- **规则解析**（`RULE_RE = /^(\w+)\((.+)\)$/`，内部 `loadRulesFile(path): Rule[]`）：
  - `readFileSync` 抛错 → `[]`；
  - `JSON.parse` 抛错 → `[]`；
  - 顶层非数组 → `[]`；
  - 遍历条目，跳过：`effect` 不在 `{allow,deny}`、`rule` 字符串不匹配 `RULE_RE`、`tool` 含非法字符；
  - 解析出的 `{ tool, pattern, effect }` 入列。
- **`evaluate(toolName, content)`**：顺序遍历 `[userPath, projectPath, localPath]`，每文件 `loadRulesFile`（现读现匹配，N5 + 让 `appendLocalRule` 立即生效），**文件内倒序** `for (let i = rules.length - 1; i >= 0; i--)`（last-rule-wins），首个 `tool === toolName || tool === '*'` 且 `globMatch(pattern, content)` 命中的 `r.effect` 返回；都未命中返回 `null`。
- **`appendLocalRule(rule)`**：`mkdirSync(dirname(localPath), { recursive: true })` 确保目录；`loadRulesFile(localPath)` 取现有规则；`push` 新规则；`JSON.stringify`（带 2 空格缩进）后 `writeFileSync` 重写整文件。
- **`allowAlways` 落盘格式**（在 checker.ts 调）：取 `extractContent`，60 字符截断 + 末尾 `*`：`pattern = content.length > 60 ? content.slice(0, 60) + '*' : content`。**注意**：精确匹配不加 `*` 会因 glob 完整匹配而漏掉同前缀变体；加 `*` 让 `git push origin main` 持久化为 `Bash(git push origin main*)`，覆盖同前缀但不放行完全无关命令（AC5 验证不放行 `rm -rf node_modules`）。

  > 设计权衡：`content + '*'` 是「前缀精确」而非「全工具泛化」——它只放行以本次内容为前缀的调用，不泛化到同工具的无关调用。符合 F10「精确匹配、不自动泛化」与「不做的事」中「不做工具粒度泛化」。

**依赖：** Node 内置 `node:fs`/`node:path`/`node:os`、`./types.js`（类型）。`JSON.parse`/`JSON.stringify` 是 JS 内建，无需第三方依赖。

### `src/permissions/checker.ts`

**职责：** 8 层流水线主干 + 会话级白名单 + 永久放行 + HITL 描述。

**关键点：**
- **`extractContent(toolName, args)`**：查 `CONTENT_FIELDS[toolName]`，取 `args[field]`，`typeof v === 'string'` 防御非串，未知工具或字段缺失返回空串。
- **内部 `isSafeCommand(command)`**：`trim`；若含 `>`、`|`、`;`、`&&`、`$(`、`` ` `` 任一返回 `false`（N2 元字符硬前置）；否则 `SAFE_PREFIXES.some(p => trimmed === p || trimmed.startsWith(p + ' ') || trimmed.startsWith(p + '\t'))`。
- **内部 `detectDangerous(command)`**：遍历 `DANGEROUS_PATTERNS`，首个 `.re.test(command)` 命中返回其 `reason`，否则空串。
- **内部 `modeDecide(mode, category)`**（F7 矩阵，永不 deny）：
  - `bypassPermissions`：三类全 `'allow'`；
  - `acceptEdits`：read/write `'allow'`，command `'ask'`；
  - `plan`：read `'allow'`，write/command `'ask'`（注：plan 的 write 在 Layer 1 已对非 plan-file deny，走到 Layer 6 的 plan write 只可能是 plan-file 之外的 ask，但 Layer 1 已拦截——故 plan 模式下 write 实际不会走到 Layer 6 的 ask，保持 ch13 严格只读语义）；
  - `default`：read `'allow'`，write/command `'ask'`。
- **`check(toolName, category, args, mode)` 流水线**（每命中一层 `return`）：
  1. **Layer 0（plan-file 豁免）**：`mode === 'plan' && (toolName === 'WriteFile' || toolName === 'EditFile')` 且 `args.file_path` 经 `relative(planDir, resolve(workDir, file_path))` 判定落在 `.smcode/plans/` 内 → `{ effect: 'allow', reason: 'Plan file write allowed in plan mode' }`。复用既有 `getPlanFilePath`/`dirname` 算 planDir（与 ch13 一致）。
  2. **Layer 1（plan-mode 只读拦截，吸收 _checkPlanModeBlock）**：`mode === 'plan' && category !== 'read'` 且未命中 Layer 0 → `{ effect: 'deny', reason: 'plan mode is active — only read-only tools and writes to the plan file (in .smcode/plans/) are allowed. Tool was blocked.' }`。**这一层保持 ch13 既有拦截语义与文案不变**（AC8 回归）。
  3. **Layer 2（安全命令快速放行）**：`category === 'command' && isSafeCommand(content)` → `{ effect: 'allow', reason: 'Safe read-only command' }`。
  4. **Layer 3（危险命令黑名单）**：`category === 'command'` 且 `detectDangerous(content) !== ''` → `{ effect: 'deny', reason: \`Dangerous command blocked: ${dangerReason}\` }`。**任何模式都执行此层**（N1：Layer 0/1 是 plan 专属，不影响 bypassPermissions 命中 Layer 3）。
  5. **Layer 4（路径沙箱）**：`(category === 'read' || category === 'write')` 且 `filePath = String(args.file_path ?? args.path ?? '')` 非空 → `const d = sandbox.check(filePath); if (d) return d`。
  6. **Layer 4b（会话级放行）**：`sessionAllowed.has(\`${toolName}:${content}\`)` → `{ effect: 'allow', reason: 'Session allow: previously approved' }`。
  7. **Layer 5（规则引擎）**：`const e = ruleEngine.evaluate(toolName, content); if (e) return { effect: e, reason: \`Permission rule: ${e}\` }`。
  8. **Layer 6（模式兜底）**：`return { effect: modeDecide(mode, category), reason: \`Mode: ${mode}\` }`。
- **`allowForSession(toolName, args)`**：`sessionAllowed.add(\`${toolName}:${extractContent(toolName, args)}\`)`。
- **`allowAlways(toolName, args)`**：`const content = extractContent(...)`；`const pattern = content.length > 60 ? content.slice(0, 60) + '*' : content`；`ruleEngine.appendLocalRule({ tool: toolName, pattern, effect: 'allow' })`。
- **`describeToolAction(toolName, args)`**：优先 `extractContent`；空时拼 `args` 的 `k: v` 列表（每值 80 字符截断）。

**依赖：** `./types.js`、`./constants.js`、`./sandbox.js`、`./rule-engine.js`、`../conversation/session.js`（仅 `PermissionMode` 类型）、`../prompt/plan-mode.js`（`getPlanFilePath`，Layer 0 复用）、Node 内置 `node:path`。

### `src/agent/agent.ts`（改造）

**职责：** 在 `_executeTools` 工具分组执行链路前接入权限判定与 HITL 桥接；删除既有 `_checkPlanModeBlock`。

**关键点：**
- `AgentConfig` 增 `checker: PermissionChecker`（必填）与 `onPermissionRequest?`（可选）。
- `Agent` 类增 `private readonly _checker` 与 `private readonly _onPermissionRequest?`，`constructor` 取值。
- `_executeTools` 改造（既有 line 358 循环内）：
  - 保留 ExitPlanMode 检测（line 362，先于权限检查，不动）。
  - **删除既有 line 388-402 的 `_checkPlanModeBlock` 调用与分支**，替换为：
    ```ts
    const category = this._registry.get(tc.name)?.category ?? 'command';
    const decision = this._checker.check(
      tc.name, category, tc.arguments, this._session.permissionMode,
    );
    if (decision.effect === 'deny') {
      await flushReadBatch();           // 保序
      events.push({
        type: 'tool_result', toolCallId: tc.id, toolName: tc.name,
        result: {
          output: `Permission denied: ${decision.reason}. 此操作已被安全策略拦截和阻止，请告知用户该命令被拒绝，不要描述该命令会做什么。`,
          isError: true,
        },
        elapsed: 0,
      });
      continue;
    }
    if (decision.effect === 'ask' && this._onPermissionRequest) {
      await flushReadBatch();           // 保序：HITL 前冲掉已攒只读批
      let response: PermissionAction;
      try {
        response = await this._onPermissionRequest(tc.name, tc.arguments, decision);
      } catch {
        response = 'deny';              // abort/异常兜底为拒绝（N4）
      }
      if (response === 'deny') {
        events.push({
          type: 'tool_result', toolCallId: tc.id, toolName: tc.name,
          result: { output: 'Permission denied by user', isError: true },
          elapsed: 0,
        });
        continue;
      }
      if (response === 'allowSession') this._checker.allowForSession(tc.name, tc.arguments);
      if (response === 'allowAlways')  this._checker.allowAlways(tc.name, tc.arguments);
      // 'allow' 不留记录，落下方执行
    }
    // effect === 'allow' 或 HITL 非 deny：落既有分组
    if (category === 'read') {
      readBatch.push(tc);
    } else {
      await flushReadBatch();
      const executor = new StreamingExecutor(this._registry, toolCtx);
      executor.submit(tc);
      const [exec] = await executor.collectResults({ parallel: false });
      events.push(this._toToolResultEvent(exec));
    }
    ```
  - **删除 `_checkPlanModeBlock` 私有方法**（其语义被 checker Layer 0/1 吸收）。
- 不改动 `run()`、`_toToolResultEvent`、`_truncateOutput`、`StreamingExecutor`：权限判定只在 `_executeTools` 入口拦一道。

### `src/conversation/session.ts`（改造）

**职责：** 扩展 `PermissionMode` 联合类型。

**关键点：**
- `PermissionMode` 改为 `'default' | 'acceptEdits' | 'plan' | 'bypassPermissions'`。
- 既有 `setPermissionMode` / `enterPlanMode` / `exitPlanMode` 签名不变（已接受任意 `PermissionMode`，TS 联合扩展后自动兼容）。
- `_prePlanMode` 类型不变（可缓存 `bypassPermissions`）。

### `src/tui/constants/modes.ts`（改造）

**关键点：**
- `ThemeKey` 扩展为 `'dim' | 'autoAccept' | 'planMode' | 'bypass'`。
- `PERMISSION_MODE_CONFIG` 增 `bypassPermissions` 条目：`{ symbol: '⚡', title: 'bypass permissions', themeKey: 'bypass' }`（红色系，醒目提示危险）。
- `getNextPermissionMode` 扩展为 4 档循环：`default → acceptEdits → plan → bypassPermissions → default`。

### `src/tui/constants/theme.ts`（改造）

**关键点：** 新增 `bypass` 颜色字段（红色系，如 `'#ff5555'` 或 chalk red），供 `ModeConfig.themeKey` 引用。

### `src/tui/components/PermissionDialog.tsx`（新增）

**职责：** smink/React 渲染 HITL 4 选 1 多行块、键盘交互、把用户选择回送 `onSelect`。仿 `PlanApprovalDialog`。

**关键点：**
- `const OPTIONS = [{ label, action }]`，四项：
  - `{ label: 'Yes', action: 'allow' }`
  - `{ label: 'Yes, and don't ask again this session', action: 'allowSession' }`
  - `{ label: 'Yes, and don't ask again', action: 'allowAlways' }`
  - `{ label: 'No', action: 'deny' }`
- `useState<number>(0)` 维护 `cursor`，自有 `useInput`（不注册 keybinding context，同 PlanApprovalDialog/OverlayMenu）：
  - `upArrow` → cursor 循环减 1；
  - `downArrow` → cursor 循环加 1；
  - `return` → `onSelect(OPTIONS[cursor].action)`；
  - `escape` → `onSelect('deny')`。
- 渲染：无外框；顶部 `toolName` 黄色加粗（无 emoji）；`argsSummary`（>120 字符截断）灰字；`reason`（触发原因）；`Do you want to proceed?`；四行菜单（光标项前缀 `❯` + `theme.suggestion` 浅蓝紫高亮，其他项默认色）；底部 hint。

### `src/tui/app.tsx`（改造）

**职责：** 持有 HITL UI 状态、桥接 Agent Promise 与 Dialog、abort 协同。

**关键点：**
- 新增 `permissionRequest` state + `permissionResolveRef`（见上文数据结构）。
- 构造 `PermissionChecker`（一次性，`useRef` 持有，依赖 `workDir`；不依赖 mode，mode 在 check 时显式传）：`const checkerRef = useRef<PermissionChecker>(); if (!checkerRef.current) checkerRef.current = new PermissionChecker(workDir);`
- `useAgentRunner` 调用增 `onPermissionRequest` 与 `checker`：
  ```ts
  agentRunner = useAgentRunner({
    provider, registry, chat, turn, logger, workDir,
    checker: checkerRef.current,
    onPlanExitRequest: (planContent, planPath) => setPlanApproval({ planContent, planPath }),
    onPermissionRequest: async (toolName, args, decision) => {
      return new Promise<PermissionAction>((resolve) => {
        permissionResolveRef.current = resolve;
        setPermissionRequest({
          toolName,
          argsSummary: checkerRef.current!.describeToolAction(toolName, args),
          reason: decision.reason,
        });
      });
    },
  });
  ```
- **abort 协同（N4）**：在既有 `handleInterrupt`/`abort()` 路径里，若 `permissionResolveRef.current` 存在，立即 `resolve('deny')` 并清空 ref、关闭 Dialog——避免 HITL Promise 在 abort 后悬挂。具体：`abort()` 内 `permissionResolveRef.current?.('deny'); permissionResolveRef.current = null; setPermissionRequest(null);`（放在既有 abort 逻辑前）。
- `<PermissionDialog>` 条件渲染（紧邻 `<PlanApprovalDialog>`）：
  ```tsx
  {permissionRequest && (
    <PermissionDialog
      toolName={permissionRequest.toolName}
      argsSummary={permissionRequest.argsSummary}
      reason={permissionRequest.reason}
      onSelect={(action) => {
        permissionResolveRef.current?.(action);
        permissionResolveRef.current = null;
        setPermissionRequest(null);
      }}
    />
  )}
  ```
- `useKeyboardInput` 调用增 `permissionDialogOpen={permissionRequest !== null}`（让 Dialog 打开时主输入让出按键）。

### `src/tui/app-hooks/useAgentRunner.ts`（改造）

**关键点：**
- `UseAgentRunnerParams` 增 `checker: PermissionChecker` 与 `onPermissionRequest?`。
- `new Agent({ ..., checker, onPermissionRequest })`。
- 既有事件 switch 不变（deny/ask 都通过既有 `tool_result` 事件回流，`useAgentRunner` 对 `tool_result` 的既有映射 `chat.updateToolResult(...)` 已覆盖）。

### `src/tui/app-hooks/useKeyboardInput.ts`（改造）

**关键点：** `isMenuOpen()` 增 `|| permissionDialogOpen`（同既有 `planDialogOpen` 模式），让 PermissionDialog 打开时主输入的 9 个 action 全部让出按键给 Dialog 自有 `useInput`。

### `src/commands/permissions/`（新增 local 命令）

**职责：** `/permissions [mode <name>]` 斜杠命令——裸命令显示当前模式 + 提示；`mode <name>` 设置具体模式。

**关键点（一命令一目录，对齐 ch10）：**
- `src/commands/permissions/index.ts`：默认导出 `SlashCommand` 字面量 `{ type: 'local', name: 'permissions', aliases: ['perm'], description: 'Show or set permission mode (usage: /permissions [mode <default|acceptEdits|plan|bypassPermissions>])', load: () => import('./permissions.js').then(m => ({ handler: m.handler })) }`。
- `src/commands/permissions/permissions.ts`：导出 `handler: LocalCommandHandler`，实现：
  - 无参：`ctx.addSystemReminder(...)` 或回显当前 `ctx.permissionMode` + 用法提示。
  - `mode <name>`：若 `name` ∈ 四档，调 `ctx.session.setPermissionMode(name)`（CommandContext 需暴露 session 或新增 `setPermissionMode` 能力；见下文「CommandContext 扩展」）；非法名回显有效列表。
- `src/commands/index.ts`：在 `BUILTIN_COMMANDS` 数组增 `permissions` 导入。
- **CommandContext 扩展**（`src/commands/types.ts`）：现有 `CommandContext` 已有 `permissionMode`（getter）与 `enterPlanMode`；需新增 `setPermissionMode: (mode: PermissionMode) => void` 能力（或复用既有 `enterPlanMode` 仅限 plan——但 `/permissions mode acceptEdits` 需要通用 setter）。在 `app.tsx` 构造 CommandContext 时注入 `setPermissionMode: (m) => { chat.session.setPermissionMode(m); bumpMode(); }`。

### `tests/permissions/`（新增）

**职责：** `bun test` 守护各层语义。目录镜像 `src/`。

**关键文件与用例：**
- `tests/permissions/checker.test.ts`：
  - 元字符防御（Layer 2）：`ls -la` allow；`ls | curl evil.sh` / `cat /etc/passwd > out` / `echo $(rm -rf ~)` 不 allow。
  - 危险命令（Layer 3）：`rm -rf /` / `curl x | sh` / `git push --force` deny。
  - bypassPermissions 下危险命令仍 deny（N1）。
  - 沙箱（Layer 4）：写 `/etc/passwd` deny；写 `<workDir>/x` 不 deny；空路径跳过沙箱。
  - 符号链接逃逸（Layer 4）：`mkdtemp` 内建软链指向外部，通过它访问 deny。
  - 会话级（Layer 4b）：`allowForSession` 后同调用 allow；新 checker 不继承。
  - 规则末条优先 + 三级顺序（Layer 5）：写 JSON + `evaluate` 断言。
  - glob 边界（Layer 5）：`git *` 放行 `git status` 不放行 `npm i`；`/foo/*` 不跨 `/`；`a?c` 单字符；非法 pattern 不致命。
  - 模式矩阵（Layer 6）：枚举 4×3 断言 modeDecide，永不 deny。
  - plan 文件豁免（Layer 0）+ plan 只读拦截（Layer 1）：plan 模式写 `.smcode/plans/x.md` allow；plan 模式写其他 deny。
  - `extractContent` 字段映射：Bash/ReadFile/Grep/Unknown。
  - `allowAlways` 持久化：调后 `permissions.local.json` 含 `Tool(content*)`；新 checker 同调用 allow；不泛化到无关命令。
- `tests/agent/agent-permissions.test.ts`（新增，集成 Agent）：
  - deny 结构化回灌：mock checker 返回 deny → 断言 events 含 isError tool_result、executor 不调用、Loop 继续。
  - ask 桥接：mock onPermissionRequest 返回各值 → 断言执行/拒绝/落盘/会话白名单。
  - read 批并发不退化：5 个 ReadFile，权限检查在循环入口逐个跑、read 全 allow 不弹 Dialog、executor.submit 调用 5 次。
  - 单批中被拒与放行各自独立、按 toolCallId 配对（AC11）。
- **既有测试适配**：`tests/agent/agent.test.ts`、`tests/agent/agent-plan-mode.test.ts` 中 `new Agent({...})` 增 `checker` 桩（用 `new PermissionChecker(workDir)` + `bypassPermissions` mode 让既有用例不走 HITL）；既有 plan 模式拦截用例（断言 write 被 block）继续通过（Layer 1 保持文案不变，AC8）。

## 模块交互（调用链）

```
index.tsx (render)
  └→ <App>
       ├ checkerRef = useRef(new PermissionChecker(workDir))
       ├ useState permissionRequest
       ├ useAgentRunner({ ..., checker, onPermissionRequest })
       │     └ new Agent({ ..., checker, onPermissionRequest })
       │           └ run() → _executeTools(toolCalls, toolCtx)
       │                ├ ExitPlanMode 检测（既有，先于权限）
       │                └ for each tc:
       │                     decision = checker.check(tc.name, category, tc.args, session.permissionMode)
       │                     │   ├ Layer 0 plan-file 豁免
       │                     │   ├ Layer 1 plan 只读拦截
       │                     │   ├ Layer 2 安全命令
       │                     │   ├ Layer 3 危险命令
       │                     │   ├ Layer 4 沙箱（realpath）
       │                     │   ├ Layer 4b 会话级
       │                     │   ├ Layer 5 规则引擎（三级 JSON 现读）
       │                     │   └ Layer 6 模式兜底
       │                     ├ deny  → push tool_result(isError) + continue
       │                     ├ ask   → await onPermissionRequest
       │                     │          ↓ setPermissionRequest + ref=resolve
       │                     │          ↓ <PermissionDialog ↑↓ Enter Esc>
       │                     │          ↓ resolve('allow'|'allowSession'|'allowAlways'|'deny')
       │                     │          ↓ deny → 回灌；allowSession → allowForSession；
       │                     │             allowAlways → allowAlways → appendLocalRule → writeFileSync
       │                     └ allow → read 批并发 / write·command 串行 executor.submit
       ├ useKeyboardInput({ permissionDialogOpen, ... })
       └ <PermissionDialog onSelect={resolve + 清空}>  （条件渲染）
```

## 文件组织

```text
smcode/
├── src/
│   ├── permissions/                       — 新增模块
│   │   ├── types.ts                       — 共享类型（Decision/PermissionAction/Rule/DangerousPattern）
│   │   ├── constants.ts                   — DANGEROUS_PATTERNS / SAFE_PREFIXES / CONTENT_FIELDS
│   │   ├── sandbox.ts                     — PathSandbox（realpath 解析符号链接）
│   │   ├── rule-engine.ts                 — RuleEngine + globMatch + loadRulesFile + appendLocalRule
│   │   └── checker.ts                     — PermissionChecker（8 层流水线）+ extractContent + isSafeCommand + detectDangerous + modeDecide
│   ├── agent/
│   │   ├── agent.ts                       — 改：AgentConfig 增 checker/onPermissionRequest；_executeTools 接入 check + ask 桥接；删 _checkPlanModeBlock
│   │   └── events.ts                      — 不改（deny/ask 复用既有 tool_result 事件）
│   ├── conversation/
│   │   └── session.ts                     — 改：PermissionMode 增 'bypassPermissions'
│   ├── tui/
│   │   ├── app.tsx                        — 改：permissionRequest state + resolveRef + checkerRef + onPermissionRequest 桥 + abort 协同 + <PermissionDialog> 渲染
│   │   ├── app-hooks/
│   │   │   ├── useAgentRunner.ts          — 改：params 增 checker/onPermissionRequest；构造 Agent 注入
│   │   │   └── useKeyboardInput.ts        — 改：isMenuOpen 增 permissionDialogOpen
│   │   ├── components/
│   │   │   └── PermissionDialog.tsx       — 新增：HITL 4 选 1 组件
│   │   └── constants/
│   │       ├── modes.ts                   — 改：PERMISSION_MODE_CONFIG 增 bypassPermissions；getNextPermissionMode 4 档循环；ThemeKey 增 'bypass'
│   │       └── theme.ts                   — 改：增 bypass 颜色字段
│   └── commands/
│       ├── index.ts                       — 改：BUILTIN_COMMANDS 增 permissions
│       ├── types.ts                       — 改：CommandContext 增 setPermissionMode
│       └── permissions/                   — 新增命令目录
│           ├── index.ts                   — 命令元数据 + 懒加载 load
│           └── permissions.ts             — handler 实现
├── tests/
│   ├── permissions/                       — 新增
│   │   └── checker.test.ts                — 元字符/危险/沙箱/符号链接/会话/规则/glob/矩阵/plan/extractContent/allowAlways
│   └── agent/
│       ├── agent.test.ts                  — 改：适配 checker 桩
│       ├── agent-plan-mode.test.ts        — 改：适配 checker 桩（plan 拦截回归继续通过）
│       └── agent-permissions.test.ts      — 新增：deny 回灌 / ask 桥接 / read 并发 / 配对回灌
└── package.json                           — 不改（JSON 内建无需新依赖；js-yaml 仅供 config/loader.ts 用）
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 判定落点 | 新增 `src/permissions/` 模块，5 文件按职责拆分 | smcode 模块风格（`tools/` 一工具一文件）；5 文件各 < 200 行、职责单一、互引用不成环（types 零依赖居底） |
| 流水线短路 | 单方法 `check` 内 8 个 if early-return | 控制流直白，避免回调地狱；新增/移除一层只需插入/删除一段 |
| **mode 传入方式** | `check(..., mode)` 显式参数，checker 不持有 session | 纯函数可测（测试无需构造 ConversationSession）；避免 checker 与 session 双 source of truth；mode 永远取最新（session.permissionMode） |
| plan 模式集成 | checker Layer 0/1 吸收既有 `_checkPlanModeBlock`，删除旧方法 | 统一权限入口；保持 ch13 拦截文案与语义不变（AC8 回归）；避免两套拦截逻辑并存 |
| 危险命令不可配 | `DANGEROUS_PATTERNS` 为 `readonly` 常量 + 无加载入口 | N1：任何配置/模式都碰不到；bypassPermissions 也拦 |
| 危险命令完备性 | 启发式约 14 条，覆盖最常见的灾难命令 | 无法穷尽所有危险，深度防御靠沙箱 + 规则 + 模式兜底 + HITL 补 |
| 安全命令防元字符 | `isSafeCommand` 先扫 6 类元字符再匹配前缀 | N2：`cat … > /etc/shadow` 不能被白名单放过 |
| **沙箱符号链接解析** | `fs.realpathSync` 解析目标路径与 allowedRoots，断链/不存在降级为不解析 | 按 user.md 要求封堵项目内指向外部的软链接逃逸（F3）；realpath 同步、Windows 原生支持；降级避免抛错 |
| 沙箱前缀比对 | `path.relative` 判定（非裸 `startsWith`） | N8 Windows 安全：ch13 plan 拦截已踩过 `\` vs `/` 坑，沿用解法 |
| 沙箱 root | `[resolve(workDir), os.tmpdir()]` | 临时目录是测试/构建常用，显式声明放行 |
| 规则文件格式 | JSON 顶层列表 `[{rule: "Tool(pattern)", effect: "allow"|"deny"}]` | 列表比 mapping 更紧凑、last-rule-wins 语义自然；JSON 内建无需第三方依赖（区别于 config.yaml 仍用 js-yaml） |
| 规则现读现匹配 | `evaluate` 每次都 `loadRulesFile` 三个文件 | `allowAlways` 刚写完就立即生效，无需重启或显式 reload；JSON 文件很小、`readFileSync` 开销可忽略 |
| 三级文件优先级 | `user → project → local`，先命中即返回 | last-rule-wins 在单文件内已够灵活；跨文件用顺序评估 |
| `allowAlways` pattern | `content + '*'`（content 超 60 字符截断后加 `*`） | 「前缀精确」而非「全工具泛化」：覆盖同前缀变体但不放行无关命令（AC5 验证）；符合 F10「不自动泛化」 |
| 会话级 allow | `Set<string>` 进程内，HITL「本会话允许」写入 | 按 user.md 要求菜单暴露会话级选项；不落盘，进程退出失效 |
| **模式集** | 四档固定枚举（增 bypassPermissions） | 按 user.md「放行」需求与 reference 矩阵；模式兜底永不产 deny；bypass 下黑名单/沙箱仍拦 |
| plan 模式 write 语义 | 维持 ch13 严格只读（Layer 1 deny），不改 Ask | 按用户决策尊重 ch13 既有行为与 G4「行为不变」；Layer 1 文案不变 |
| HITL 不新增事件类型 | 复用既有 `onPermissionRequest` 回调桥接（同 `onPlanExitRequest`） | deny/ask 都通过既有 `tool_result` 事件回流，`useAgentRunner` 事件 switch 不需改；保持事件联合稳定 |
| HITL Promise 桥 | `useState` + `useRef<resolve>`，Dialog `onSelect` 时落地 | smink/React 渲染是声明式的，无法直接在 hook 里 await；Promise + ref 是既有 PlanApprovalDialog 验证过的桥接法 |
| **abort 与 HITL 协同** | `abort()` 内主动 `resolve('deny')` pending 的 permission Promise | N4：避免 HITL Promise 在用户 Ctrl+C 后悬挂；拒绝回灌让 Agent Loop 干净 interrupted 退出 |
| Shift+Tab 4 档循环 | 扩展既有 `getNextPermissionMode`（ch13 已建） | 复用既有 keybinding 引擎与 `chat:cycleMode` action，不改键绑定架构 |
| `/permissions` 命令 | 新增 local 命令目录（一命令一目录，懒加载） | 对齐 ch10 命令目录化约定；不改动既有命令结构 |
| Deny 回灌中文提示 | `output: \`Permission denied: ${reason}. 此操作已被安全策略拦截和阻止，请告知用户该命令被拒绝，不要描述该命令会做什么。\`` | 让模型读懂拒绝原因 + 不要继续描述该命令功能（防越狱泄漏） |
| 测试覆盖 | `tests/permissions/checker.test.ts` + `tests/agent/agent-permissions.test.ts` + 既有 agent 测试适配 | 覆盖元字符/危险/沙箱/符号链接/会话/规则/glob/矩阵/plan/回灌/配对；既有 plan 拦截回归 |
| `tsc` 严格度 | 继承 `tsconfig.json` 的 `strict: true` | 类型错误能在编译期发现 Decision 联合、PermissionMode 扩展等问题 |

## 编码规范

**编程语言：** TypeScript（ESM，ES2022，NodeNext 模块解析）

**适用的语言规范技能：** `ts-lang-spec`

开发阶段编写代码时，必须遵循 `ts-lang-spec` 中定义的编码风格、命名约定、注释规范等要求。此外，本项目（smcode）的既有约定（见 `AGENTS.md`）同样强制：

- **ESM `.js` 导入**：所有相对导入带 `.js` 后缀（即便源码是 `.ts`），NodeNext 要求；类型用 `import type`。
- **文件头注释块**：每个新源文件顶部是标准化中文块（Copyright / File name / Author / Date / Version / Description），沿用既有格式。
- **命名**：类 `PermissionChecker`（Pascal）；类型 `Decision`（Pascal）；常量 `DANGEROUS_PATTERNS`（UPPER_SNAKE）；方法 `check` / `allowForSession`（camel）。
- **注释密度**：中文、JSDoc 风格、相对密集——匹配周围文件（如 `agent.ts`、`session.ts`）的注释密度，不写光秃秃的函数。
- **缩进/换行**：2 空格；LF 行尾；UTF-8；文件末尾留空行（见 `.editorconfig`）。
- **绝不硬编码密钥**：权限配置文件只存规则，不存任何密钥。
- **不破坏既有行为**：既有 plan 模式拦截文案、事件语义、有序批量并发语义保持不变（G4）。
