# 第 10 章 命令目录化 + 懒加载 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 修改 | `src/commands/types.ts` | LocalCommand 加 `load` 去 `handler`、新增 LocalCommandHandler 类型 |
| 新建 | `src/commands/clear/index.ts` | clear 元数据 + load 入口 |
| 新建 | `src/commands/clear/clear.ts` | clear handler 实现 |
| 新建 | `src/commands/help/index.ts` | help 元数据 + load 入口 |
| 新建 | `src/commands/help/help.ts` | help handler 实现 |
| 新建 | `src/commands/status/index.ts` | status 元数据 + load 入口 |
| 新建 | `src/commands/status/status.ts` | status handler 实现 |
| 新建 | `src/commands/hello/index.ts` | hello 完整 prompt 定义 |
| 新建 | `src/commands/review/index.ts` | review 完整 prompt 定义 |
| 新建 | `src/commands/providers/index.ts` | providers 完整 menu 定义 |
| 新建 | `src/commands/models/index.ts` | models 完整 menu 定义 |
| 新建 | `src/commands/index.ts` | 汇总聚合（替代 builtin.ts） |
| 修改 | `src/commands/registry.ts` | getCommands 改读 ./index.js |
| 修改 | `src/tui/hooks/useCommandMenu.ts` | executeFromInput local 分支异步加载 |
| 删除 | `src/commands/builtin.ts` | 职责已拆分 |

> 总计：新建 11 个文件 + 修改 3 个文件 + 删除 1 个文件。`registry.ts` 仅改 import 路径，逻辑不变。

---

## T1: 修改 `src/commands/types.ts`，LocalCommand 引入 load 字段

**文件：** `src/commands/types.ts`
**依赖：** 无
**前置：** 阅读 `src/commands/types.ts:26-55`（现有 LocalCommand/PromptCommand/MenuCommand 定义）

**步骤：**
1. 在 `CommandBase` 接口定义之前，新增 handler 函数签名类型别名：
   ```ts
   /** 本地命令 handler 的函数签名（从 LocalCommand 抽出，供 load 返回值复用） */
   export type LocalCommandHandler = (ctx: CommandContext) => void | string;
   ```
2. 修改 `LocalCommand` 接口：
   - **移除** `handler: (ctx: CommandContext) => void | string;` 字段及其 JSDoc
   - **新增** `load` 字段：
     ```ts
     /**
      * 懒加载入口：动态 import 实现模块，返回 handler
      *
      * 元数据加载时不触发；仅在实际执行命令时调用（F2）。
      * @returns 含 handler 的模块对象
      */
     load: () => Promise<{ handler: LocalCommandHandler }>;
     ```
3. `PromptCommand`、`MenuCommand`、`SlashCommand`、`CommandSuggestion`、`CommandContext` 均**不变**
4. 保留文件内所有既有注释

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过（此时 builtin.ts 的 handler 字段会报错——预期内，T2-T8 会修正；先不改 builtin.ts，统一在 T12 删除）

> 注：T1 完成后会有编译错误（builtin.ts 仍用 handler）。这是预期的中间态，T2-T9 完成后自然消除。

---

## T2: 新建 clear 命令目录（local）

**文件：** `src/commands/clear/index.ts` + `src/commands/clear/clear.ts`
**依赖：** T1
**前置：** 阅读 `src/commands/builtin.ts:23-33`（现有 clear 定义）

**步骤：**
1. 新建 `src/commands/clear/` 目录
2. 创建 `clear/clear.ts`，写入版权注释头（file name `commands/clear/clear.ts`，description `clear 命令 handler 实现——清空对话与重置会话`）：
   ```ts
   import type { LocalCommandHandler } from '../types.js';

   /**
    * clear 命令 handler：清空展示消息、重建会话、返回提示
    * @param ctx - 命令执行上下文
    * @returns 提示文本
    */
   export const handler: LocalCommandHandler = (ctx) => {
     ctx.clearDisplayMessages();
     ctx.resetSession();
     return '对话已清空';
   };
   ```
3. 创建 `clear/index.ts`，写入版权注释头（file name `commands/clear/index.ts`，description `clear 命令元数据 + 懒加载入口`）：
   ```ts
   import type { SlashCommand } from '../types.js';

   /** clear 命令元数据（handler 懒加载自 ./clear.js） */
   const clear: SlashCommand = {
     type: 'local',
     name: 'clear',
     aliases: ['cls'],
     description: '清空当前对话并重置会话历史',
     load: () => import('./clear.js').then((m) => ({ handler: m.handler })),
   };

   export default clear;
   ```

**验证：** 单独编译两文件无语法错误（`npx tsc --noEmit src/commands/clear/*.ts` 可能因依赖链报错，以 T13 全量编译为准）

---

## T3: 新建 help 命令目录（local）

**文件：** `src/commands/help/index.ts` + `src/commands/help/help.ts`
**依赖：** T1
**前置：** 阅读 `src/commands/builtin.ts:34-48`（现有 help 定义）

**步骤：**
1. 新建 `src/commands/help/` 目录
2. 创建 `help/help.ts`，handler 实现从 builtin.ts:39-47 **原样搬入**：
   ```ts
   import type { LocalCommandHandler } from '../types.js';

   /**
    * help 命令 handler：列出全部可用命令
    * @param ctx - 命令执行上下文
    * @returns 命令列表文本
    */
   export const handler: LocalCommandHandler = (ctx) => {
     const lines = ctx.commands.map((cmd) => {
       const aliasText = cmd.aliases && cmd.aliases.length > 0
         ? ` (别名: ${cmd.aliases.join(', ')})`
         : '';
       return `/${cmd.name}${aliasText} — ${cmd.description}`;
     });
     return ['可用命令：', ...lines].join('\n');
   };
   ```
3. 创建 `help/index.ts`：
   ```ts
   import type { SlashCommand } from '../types.js';

   const help: SlashCommand = {
     type: 'local',
     name: 'help',
     aliases: ['?', 'h'],
     description: '列出全部可用命令',
     load: () => import('./help.js').then((m) => ({ handler: m.handler })),
   };

   export default help;
   ```

**验证：** 同 T2

---

## T4: 新建 status 命令目录（local）

**文件：** `src/commands/status/index.ts` + `src/commands/status/status.ts`
**依赖：** T1
**前置：** 阅读 `src/commands/builtin.ts:49-62`（现有 status 定义）

**步骤：**
1. 新建 `src/commands/status/` 目录
2. 创建 `status/status.ts`，handler 实现从 builtin.ts:53-60 **原样搬入**：
   ```ts
   import type { LocalCommandHandler } from '../types.js';

   /**
    * status 命令 handler：显示当前 Provider、模型与 token 用量
    * @param ctx - 命令执行上下文
    * @returns 状态信息文本
    */
   export const handler: LocalCommandHandler = (ctx) => {
     const lines = [
       `Provider: ${ctx.providerName}`,
       `Model: ${ctx.modelName}`,
       `Token 用量: prompt=${ctx.tokenUsage.promptTokens}, completion=${ctx.tokenUsage.completionTokens}, total=${ctx.tokenUsage.totalTokens}`,
       `当前迭代轮次: ${ctx.iteration}`,
     ];
     return lines.join('\n');
   };
   ```
3. 创建 `status/index.ts`：
   ```ts
   import type { SlashCommand } from '../types.js';

   const status: SlashCommand = {
     type: 'local',
     name: 'status',
     description: '显示当前 Provider、模型与 token 用量',
     load: () => import('./status.js').then((m) => ({ handler: m.handler })),
   };

   export default status;
   ```

**验证：** 同 T2

---

## T5: 新建 hello 命令目录（prompt）

**文件：** `src/commands/hello/index.ts`
**依赖：** T1
**前置：** 阅读 `src/commands/builtin.ts:65-70`（现有 hello 定义）

**步骤：**
1. 新建 `src/commands/hello/` 目录
2. 创建 `hello/index.ts`，完整 prompt 定义（逐字对照 builtin.ts）：
   ```ts
   import type { SlashCommand } from '../types.js';

   /** hello 命令：向助手打个招呼（prompt 注入） */
   const hello: SlashCommand = {
     type: 'prompt',
     name: 'hello',
     description: '向助手打个招呼',
     prompt: '你好',
   };

   export default hello;
   ```

**验证：** 同 T2

---

## T6: 新建 review 命令目录（prompt）

**文件：** `src/commands/review/index.ts`
**依赖：** T1
**前置：** 阅读 `src/commands/builtin.ts:71-76`（现有 review 定义）

**步骤：**
1. 新建 `src/commands/review/` 目录
2. 创建 `review/index.ts`，完整 prompt 定义（逐字对照 builtin.ts）：
   ```ts
   import type { SlashCommand } from '../types.js';

   /** review 命令：请助手审查当前项目的代码（prompt 注入） */
   const review: SlashCommand = {
     type: 'prompt',
     name: 'review',
     description: '请助手审查当前项目的代码',
     prompt: '请审查当前项目的代码，指出可改进之处',
   };

   export default review;
   ```

**验证：** 同 T2

---

## T7: 新建 providers 命令目录（menu）

**文件：** `src/commands/providers/index.ts`
**依赖：** T1
**前置：** 阅读 `src/commands/builtin.ts:79-84`（现有 providers 定义）

**步骤：**
1. 新建 `src/commands/providers/` 目录
2. 创建 `providers/index.ts`，完整 menu 定义（逐字对照 builtin.ts）：
   ```ts
   import type { SlashCommand } from '../types.js';

   /** providers 命令：打开供应商选择菜单 */
   const providers: SlashCommand = {
     type: 'menu',
     menu: 'providers',
     name: 'providers',
     description: '选择供应商',
   };

   export default providers;
   ```

**验证：** 同 T2

---

## T8: 新建 models 命令目录（menu）

**文件：** `src/commands/models/index.ts`
**依赖：** T1
**前置：** 阅读 `src/commands/builtin.ts:85-90`（现有 models 定义）

**步骤：**
1. 新建 `src/commands/models/` 目录
2. 创建 `models/index.ts`，完整 menu 定义（逐字对照 builtin.ts）：
   ```ts
   import type { SlashCommand } from '../types.js';

   /** models 命令：打开模型选择菜单 */
   const models: SlashCommand = {
     type: 'menu',
     menu: 'models',
     name: 'models',
     description: '选择模型',
   };

   export default models;
   ```

**验证：** 同 T2

---

## T9: 新建汇总文件 `src/commands/index.ts`

**文件：** `src/commands/index.ts`
**依赖：** T2-T8（全部 7 个命令目录）

**步骤：**
1. 创建文件，写入版权注释头（file name `commands/index.ts`，description `内置命令汇总聚合——静态 import 各命令元数据，替代 builtin.ts`）
2. 按"local → prompt → menu"顺序 import 7 个命令的默认导出（与原 builtin.ts 顺序一致）：
   ```ts
   import type { SlashCommand } from './types.js';

   import clear from './clear/index.js';
   import help from './help/index.js';
   import status from './status/index.js';
   import hello from './hello/index.js';
   import review from './review/index.js';
   import providers from './providers/index.js';
   import models from './models/index.js';
   ```
3. 导出聚合数组：
   ```ts
   /**
    * 全部内置命令元数据
    *
    * 静态聚合各命令目录的 index.ts；local 命令的 handler 实现按需懒加载
    * （load 字段在执行时才触发动态 import）。
    */
   export const BUILTIN_COMMANDS: readonly SlashCommand[] = [
     clear,
     help,
     status,
     hello,
     review,
     providers,
     models,
   ];
   ```
4. 顺序与原 builtin.ts 一致：clear, help, status, hello, review, providers, models

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过（此时 builtin.ts 仍在但已不被引用；汇总文件独立可编译）

---

## T10: 修改 `src/commands/registry.ts`，getCommands 改读汇总文件

**文件：** `src/commands/registry.ts`
**依赖：** T9
**前置：** 阅读 `src/commands/registry.ts:12-24`（现有 import 与 getCommands）

**步骤：**
1. 修改 import 语句（第 12 行）：
   - **原：** `import { BUILTIN_COMMANDS } from './builtin.js';`
   - **改：** `import { BUILTIN_COMMANDS } from './index.js';`
2. `getCommands()` 函数体**不变**（仍 `return BUILTIN_COMMANDS;`）
3. 其余匹配/解析/建议逻辑（isCommandInput/hasCommandArgs/getCommandQuery/findCommand/generateCommandSuggestions/parseSlashCommand）**全部不变**
4. 保留所有既有注释

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；`bun test tests/commands/registry.test.ts` 既有测试通过

---

## T11: 修改 `src/tui/hooks/useCommandMenu.ts`，local 分支异步加载

**文件：** `src/tui/hooks/useCommandMenu.ts`
**依赖：** T1（LocalCommand 已有 load 字段）
**前置：** 精读 `src/tui/hooks/useCommandMenu.ts:195-208`（现有 local 执行分支）

**步骤：**
1. 定位 `executeFromInput` 内的 `if (command.type === 'local')` 分支（约 195 行）
2. 把同步执行 handler 改为异步加载执行（路径 B）：
   ```ts
   if (command.type === 'local') {
     logger?.logCommand(command.name, rawInput, 'local');
     // F2：同步标记 handled（命令已命中），异步加载执行 handler（路径 B）
     // handler 结果通过 onLocalResult 回调注入，与重构前行为等价
     void command.load()
       .then((mod) => {
         try {
           const result = mod.handler(commandContext);
           if (typeof result === 'string') {
             onLocalResult(result);
           }
         } catch (err) {
           // 本地命令出错：结构化错误消息，不崩溃
           const errMsg = err instanceof Error ? err.message : String(err);
           onLocalResult(`命令执行出错: ${errMsg}`);
         }
       });
     return { handled: true };
   }
   ```
3. 关键点：
   - `onClearInput()` / `clear()` 仍在 `if (command.type === 'local')` 之前同步调用（保持现有顺序，不动）
   - try/catch 结构化错误处理移入 `.then` 内部
   - `return { handled: true }` 同步返回（executeFromInput 签名不变）
4. `executeFromInput` 的 useCallback 依赖数组**不变**
5. 保留既有注释，新增的异步加载逻辑加注释说明路径 B

**验证：**
- `npx tsc -p tsconfig.json --noEmit` 编译通过
- 人工核对：`executeFromInput` 仍返回 `ExecuteResult`（非 Promise）；local 分支含 `command.load()`；handler 执行在 `.then` 内

---

## T12: 删除 `src/commands/builtin.ts`

**文件：** `src/commands/builtin.ts`
**依赖：** T9（汇总文件已替代）+ T10（registry 已改读汇总）
**前置：** 确认 builtin.ts 已无任何引用

**步骤：**
1. 验证无引用：`grep -rn "builtin" src/ tests/` 应仅剩 builtin.ts 自身（或无命中）
2. 删除 `src/commands/builtin.ts`

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；`grep -rn "from.*builtin" src/ tests/` 无命中

---

## T13: 全量编译 + 全量测试 + 结构核对

**文件：** 无（验证任务）
**依赖：** T1-T12

**步骤：**
1. `npm run build`——全量编译，无类型错误（AC7/N4）
2. `bun test`——全量测试通过，含 tests/commands/ 的既有用例（AC6/N1）
3. 结构核对：
   - `ls src/commands/` 列出 7 个命令目录 + index.ts + registry.ts + types.ts（AC1）
   - `ls src/commands/{clear,help,status}/` 各含 index.ts + 实现.ts（AC2）
   - `ls src/commands/{hello,review,providers,models}/` 各仅 index.ts（AC2）
   - `grep -n 'load' src/commands/types.ts` 确认 LocalCommand 含 load（AC3）
   - `grep -n 'handler' src/commands/types.ts` 确认 LocalCommand 不含静态 handler（AC3）
4. 命令字段逐字核对：对比 builtin.ts（git 历史）与新各 index.ts 的 name/aliases/description/prompt/menu 字段一致

**验证：** 上述 4 项全部通过

---

## 执行顺序

```
T1 (types.ts 改造)
 │
 ├── T2 (clear) ──┐
 ├── T3 (help) ───┤
 ├── T4 (status) ─┤
 ├── T5 (hello) ──┼── T9 (汇总 index.ts) ── T10 (registry 改读) ──┐
 ├── T6 (review) ─┤                                                ├── T12 (删 builtin.ts) ── T13 (全量验证)
 ├── T7 (providers)┤                                               │
 └── T8 (models) ──┘                                                │
                                                                    │
 T11 (useCommandMenu 异步加载，仅依赖 T1) ───────────────────────────┘
```

**关键依赖约束：**
- T1 是基础（types 改造），T2-T8、T11 都依赖它
- T2-T8 互不依赖，可并行（各命令目录独立）
- T9 依赖 T2-T8 全部完成（汇总所有命令）
- T10 依赖 T9（改 import 指向汇总）
- T11 仅依赖 T1（LocalCommand 已有 load），可与 T2-T9 并行
- T12 依赖 T9 + T10（确认 builtin.ts 已无引用）
- T13 依赖全部

**建议执行批次（每批结束后 `tsc --noEmit` 验证）：**
- 批次 A：T1（types 改造，编译会有预期中间错误）
- 批次 B：T2-T8（7 个命令目录并行创建）
- 批次 C：T9 → T10（汇总 + registry 改向）→ 此时编译应全绿
- 批次 D：T11（useCommandMenu 异步加载）
- 批次 E：T12 → T13（删除 builtin + 全量验证）
