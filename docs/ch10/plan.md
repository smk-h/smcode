# 第 10 章 命令目录化 + 懒加载 Plan

## 架构概览

本章把 `commands/builtin.ts`（单文件 7 命令集中定义）重构为「一命令一目录 + 懒加载」结构。重构前后分层不变，仅 `commands/` 内部结构重组：

```
重构前                              重构后
┌─────────────────────┐            ┌──────────────────────────────┐
│ commands/           │            │ commands/                    │
│  ├─ builtin.ts  ←───┼─ 拆分 →    │  ├─ clear/                   │
│  │  (7 命令集中)    │            │  │   ├─ index.ts  元数据+load│
│  ├─ registry.ts     │            │  │   └─ clear.ts  handler实现│
│  └─ types.ts        │            │  ├─ help/                    │
└─────────────────────┘            │  │   ├─ index.ts             │
                                   │  │   └─ help.ts              │
                                   │  ├─ status/                  │
                                   │  │   ├─ index.ts             │
                                   │  │   └─ status.ts            │
                                   │  ├─ hello/index.ts  (prompt) │
                                   │  ├─ review/index.ts (prompt) │
                                   │  ├─ providers/index.ts(menu) │
                                   │  ├─ models/index.ts  (menu)  │
                                   │  ├─ index.ts       汇总聚合  │ ← 替代 builtin.ts
                                   │  ├─ registry.ts    (不变)    │
                                   │  └─ types.ts       (改 load) │
                                   └──────────────────────────────┘
```

### 组件职责一句话

| 组件 | 职责 |
|---|---|
| `<name>/index.ts`（local） | 导出命令元数据对象（含 `load` 懒加载入口），不含 handler 实现 |
| `<name>/<name>.ts`（local） | 导出 handler 实现，由 index.ts 的 `load` 动态 import |
| `<name>/index.ts`（prompt/menu） | 导出完整命令定义（元数据即全部，无独立实现文件） |
| `commands/index.ts`（汇总） | 静态 import 全部 7 命令的 index.ts，聚合为 readonly 数组（替代 `BUILTIN_COMMANDS`） |
| `commands/types.ts` | `LocalCommand` 新增 `load` 字段、移除 `handler` 字段 |
| `commands/registry.ts` | `getCommands()` 改从汇总文件读取（其余逻辑不变） |
| `useCommandMenu` | `executeFromInput` 的 local 分支改为同步标记 handled + 异步 load 执行 handler |

### spec 覆盖映射

| spec 需求 | 归属 |
|---|---|
| F1.1 元数据 index.ts | 每命令的 `index.ts` |
| F1.2 local 实现分离 | clear/help/status 的 `<name>.ts` |
| F1.3 prompt/menu 完整定义 | hello/review/providers/models 的 `index.ts` |
| F2.1-2.3 懒加载 | `types.ts`（load 字段）+ `index.ts`（load 函数）+ useCommandMenu（异步执行） |
| F3.1-3.2 汇总点 | `commands/index.ts` + `registry.ts` 改读汇总 |
| F4.1-4.2 执行链路 | `useCommandMenu.executeFromInput` |

## 核心数据结构

### SlashCommand 类型变更（commands/types.ts）

```ts
/** local 命令 handler 的函数签名（从 LocalCommand 抽出，供 load 返回值复用） */
export type LocalCommandHandler = (ctx: CommandContext) => void | string;

/** 本地命令：带副作用，handler 懒加载 */
export interface LocalCommand extends CommandBase {
  type: 'local';
  /**
   * 懒加载入口：动态 import 实现模块，返回 handler
   * 元数据加载时不触发；仅在实际执行命令时调用
   */
  load: () => Promise<{ handler: LocalCommandHandler }>;
}
```

> 关键变更：`handler` 静态字段 → `load` 懒加载字段。prompt / menu 变体**不变**。

### 命令元数据对象（每命令 index.ts）

local 命令（以 clear 为例）：
```ts
// clear/index.ts
import type { SlashCommand } from '../types.js';

const clear: SlashCommand = {
  type: 'local',
  name: 'clear',
  aliases: ['cls'],
  description: '清空当前对话并重置会话历史',
  load: () => import('./clear.js').then((m) => ({ handler: m.handler })),
};

export default clear;
```

prompt 命令（以 hello 为例）：
```ts
// hello/index.ts
import type { SlashCommand } from '../types.js';

const hello: SlashCommand = {
  type: 'prompt',
  name: 'hello',
  description: '向助手打个招呼',
  prompt: '你好',
};

export default hello;
```

### 汇总文件（commands/index.ts）

```ts
import clear from './clear/index.js';
import help from './help/index.js';
// ... 其余 5 个
import models from './models/index.js';

import type { SlashCommand } from './types.js';

/** 全部内置命令（元数据静态聚合，local 实现按需懒加载） */
export const BUILTIN_COMMANDS: readonly SlashCommand[] = [
  clear, help, status, hello, review, providers, models,
];
```

> 保留 `BUILTIN_COMMANDS` 名称，使 `registry.ts` 的改动最小（仅改 import 路径）。

## 模块设计

### commands/types.ts（修改）

**职责：** 新增 `load` 字段定义，移除 local 的静态 `handler`。

**变更：**
- 新增 `LocalCommandHandler` 类型别名（handler 签名抽出）
- `LocalCommand.handler` → `LocalCommand.load`
- `PromptCommand` / `MenuCommand` 不变
- `CommandContext` 不变

**依赖：** 无新增。

---

### 每命令目录（7 个）

#### clear/（local）

**文件：** `clear/index.ts` + `clear/clear.ts`

`clear/index.ts`：导出元数据对象（type/name/aliases/description/load）。`load` 指向 `./clear.js`。

`clear/clear.ts`：导出 `handler` 函数，实现从 builtin.ts:28-32 原样搬入：
```ts
export const handler: LocalCommandHandler = (ctx) => {
  ctx.clearDisplayMessages();
  ctx.resetSession();
  return '对话已清空';
};
```

#### help/（local）

**文件：** `help/index.ts` + `help/help.ts`

`help/help.ts`：导出 `handler`，实现从 builtin.ts:39-47 原样搬入（拼命令列表）。

#### status/（local）

**文件：** `status/index.ts` + `status/status.ts`

`status/status.ts`：导出 `handler`，实现从 builtin.ts:53-60 原样搬入（拼 Provider/Model/token/iteration 信息）。

#### hello/（prompt）

**文件：** `hello/index.ts`（仅此一个文件）

完整定义：`{ type:'prompt', name:'hello', description:'向助手打个招呼', prompt:'你好' }`。

#### review/（prompt）

**文件：** `review/index.ts`

完整定义：`{ type:'prompt', name:'review', description:'请助手审查当前项目的代码', prompt:'请审查当前项目的代码，指出可改进之处' }`。

#### providers/（menu）

**文件：** `providers/index.ts`

完整定义：`{ type:'menu', menu:'providers', name:'providers', description:'选择供应商' }`。

#### models/（menu）

**文件：** `models/index.ts`

完整定义：`{ type:'menu', menu:'models', name:'models', description:'选择模型' }`。

> 所有命令的 name/aliases/description/prompt/menu 字段逐字与现有 builtin.ts 一致，不得改动。

---

### commands/index.ts（新建，汇总文件）

**职责：** 静态聚合 7 个命令的元数据，替代 `builtin.ts` 的角色。

**对外接口：** `export const BUILTIN_COMMANDS: readonly SlashCommand[]`

**依赖：** 7 个命令的 index.ts + types.ts。

---

### commands/registry.ts（修改）

**职责：** `getCommands()` 改从汇总文件读取。

**变更（最小）：**
- import 路径：`from './builtin.js'` → `from './index.js'`
- 其余匹配/解析/建议逻辑**完全不变**

---

### useCommandMenu.ts（修改，F4 执行链路适配）

**职责：** `executeFromInput` 的 local 分支改为异步加载执行。

**关键设计（路径 B）：** `executeFromInput` **保持同步签名** `ExecuteResult`，不返回 Promise。理由：
- `useInput` 回调是同步事件处理，不宜 async
- local handler 的结果通过 `onLocalResult` 回调注入（本身就是异步副作用）
- "命中命令即标记 handled=true"与"handler 实际执行完成"可解耦

**local 分支改造：**
```ts
if (command.type === 'local') {
  logger?.logCommand(command.name, rawInput, 'local');
  // 同步标记 handled（命令已命中），异步加载执行 handler（路径 B）
  void command.load()
    .then((mod) => {
      try {
        const result = mod.handler(commandContext);
        if (typeof result === 'string') {
          onLocalResult(result);
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        onLocalResult(`命令执行出错: ${errMsg}`);
      }
    });
  return { handled: true };
}
```

> `onClearInput()` / `clear()` 仍同步调用（清输入框/清建议菜单不等 handler）。try/catch 结构化错误处理移入 `.then` 内部，语义不变。

**依赖数组：** 不变（仍是现有那组回调 + state）。

---

## 模块交互

### 命令注册（启动时）

```
registry.getCommands()
  └─ import { BUILTIN_COMMANDS } from './index.js'
       └─ 静态 import 7 个 <name>/index.ts
            ├─ 每个只提供元数据（含 load 函数引用，但未执行）
            └─ local 的 handler 实现未被加载
```

### local 命令执行（用户触发时）

```
用户 Enter "/clear"
  └─ useKeyboardInput → commandMenu.executeFromInput('/clear')
       ├─ parseSlashCommand 命中 clear（同步，读元数据）
       ├─ onClearInput() + clear()（同步清空）
       ├─ command.load()  ← 此刻动态 import clear/clear.js
       │    └─ .then(mod => mod.handler(ctx))
       │         └─ onLocalResult('对话已清空')  ← 异步注入展示区
       └─ return { handled: true }  ← 同步返回，键盘路由继续
```

### prompt / menu 命令执行（不变）

与重构前完全一致——prompt 调 `onSendMessage`，menu 调 `onProviderMenuOpen`/`onModelMenuOpen`，无 load 参与。

## 文件组织

```
smcode/src/commands/
├── clear/                    【新建目录】
│   ├── index.ts              元数据 + load
│   └── clear.ts              handler 实现
├── help/                     【新建目录】
│   ├── index.ts
│   └── help.ts
├── status/                   【新建目录】
│   ├── index.ts
│   └── status.ts
├── hello/                    【新建目录】
│   └── index.ts              完整 prompt 定义
├── review/                   【新建目录】
│   └── index.ts
├── providers/                【新建目录】
│   └── index.ts
├── models/                   【新建目录】
│   └── index.ts
├── index.ts                  【新建】汇总聚合（替代 builtin.ts）
├── registry.ts               【修改】getCommands 改读 ./index.js
├── types.ts                  【修改】LocalCommand 加 load 去 handler
└── builtin.ts                【删除】职责已拆分到各命令目录 + index.ts
```

```
smcode/src/tui/hooks/
└── useCommandMenu.ts         【修改】executeFromInput local 分支异步加载
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 命令组织粒度 | 一命令一目录 | 参考 Claude Code；后续命令变复杂时（加参数/辅助函数）有扩展空间；目录即文档 |
| 懒加载范围 | 仅 local 命令的 handler | prompt 是字符串、menu 无实现，无需延迟；元数据必须静态（registry 同步消费） |
| load 返回形态 | `Promise<{ handler }>` | 与 Claude Code 的 `Promise<模块>` 思路一致；smcode 简化为只回 handler |
| executeFromInput 签名 | 保持同步 `ExecuteResult`（路径 B） | useInput 回调不宜 async；命中即 handled + 异步执行 handler，不冲击调用链 |
| 汇总文件命名 | `commands/index.ts` | 模块入口惯例；`BUILTIN_COMMANDS` 名称保留以最小化 registry 改动 |
| 动态 import 路径 | 带 `.js` 后缀 | NodeNext 解析要求；构建产物 out/ 下对应文件可解析（N5） |
| handler 实现文件命名 | `<name>/<name>.ts` | 与 Claude Code 的 `<name>.tsx` 对齐；smcode 用 .ts（无 JSX） |

## 编码规范

**编程语言：** TypeScript（`.ts`）

**构建/测试：** `tsc -p tsconfig.json` 编译；`bun test` 运行测试（`bun:test`）。`tsconfig` 开启 `strict` + `noUnusedLocals` + `noUnusedParameters` + `noFallthroughCasesInSwitch`，所有新代码须满足。

**适用的语言规范技能：** `ts-lang-spec`

开发阶段编写代码时，必须遵循 `ts-lang-spec` 技能中定义的编码风格、命名约定、注释规范等要求。具体在本章须遵守的既有约定：
- 文件头部版权注释块（`Copyright © sumu. ...`，含 file name / author / date / version / description）
- 命令元数据对象用 `const` + 默认导出（对齐 Claude Code 风格）
- 公开类型与函数用 JSDoc 注释
- ESM 显式 `.js` 后缀 import（NodeNext 解析要求）
- 命令字段（name/aliases/description/prompt/menu）逐字与现有 builtin.ts 一致，不得改动
