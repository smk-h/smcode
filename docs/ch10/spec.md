# 第 10 章 命令目录化 + 懒加载 Spec

## 背景

smcode 当前 7 个内置斜杠命令（clear / help / status / hello / review / providers / models）全部集中定义在单个文件 `src/commands/builtin.ts`（91 行）里，以一个 `BUILTIN_COMMANDS` 常量数组导出。`registry.ts` 通过 `getCommands()` 读取该数组，提供匹配/解析/建议生成能力；`useCommandMenu`（ch09 重构产物）作为命令执行入口。

随着后续章节会持续新增命令，单文件集中的方式存在三个问题：
- **可读性**：新增命令需在一个不断膨胀的数组里插入，命令定义与实现混在一起，难以快速定位单个命令
- **可扩展性**：命令实现变复杂时（如 future 的命令需要辅助函数、常量、类型），单文件会迅速臃肿
- **加载效率**：所有命令的实现代码在启动时即全量加载，即使用户从未调用过

Claude Code（`claude-code/claude-code-source/src/commands/`）采用「一命令一目录」组织：每命令一个 `<name>/index.ts` 导出元数据 + 懒加载入口，实现分离到 `<name>.tsx`。启动只加载元数据，执行时才加载实现。

本章将 smcode 的命令系统重构为同样的「一命令一目录 + 懒加载」结构。

## 目标

- G1：把 7 个命令从单文件 `builtin.ts` 拆分为「一命令一目录」结构，每个命令独立成 `commands/<name>/` 目录
- G2：引入懒加载机制——命令元数据（name/description/type/aliases 等用于菜单展示与匹配）启动时静态加载；命令实现（local 的 handler）按需懒加载
- G3：保留一个汇总点（聚合所有命令元数据），供 registry 的匹配/解析/建议生成同步消费
- G4：对外可见行为完全不变——所有命令的触发、执行、菜单展示、建议匹配与重构前一致

## 功能需求

- **F1：一命令一目录**——每个命令独占 `src/commands/<name>/` 目录，目录内：
  - F1.1：`index.ts` 导出该命令的**元数据定义对象**（含 name / type / description / aliases / menu / prompt 等字段，不含 local 的 handler 实现）
  - F1.2：local 类型命令的 handler 实现分离到独立文件（如 `<name>/<name>.ts`），`index.ts` 通过懒加载入口引用
  - F1.3：prompt / menu 类型命令无独立实现，`index.ts` 直接包含完整定义（含 prompt 字段或 menu 字段）
- **F2：懒加载机制**——对 local 类型命令引入 `load` 字段：
  - F2.1：`SlashCommand` 的 local 变体新增 `load: () => Promise<{ handler: ... }>` 字段，移除静态 `handler` 字段（实现延迟到调用时加载）
  - F2.2：prompt / menu 变体不含 `load`（它们无实现代码需延迟）
  - F2.3：命令执行时（用户实际触发 local 命令），调用 `load()` 动态 import 实现模块，取回 handler 后执行
- **F3：汇总点**——保留一个聚合所有命令元数据的导出（替代原 `BUILTIN_COMMANDS`）：
  - F3.1：汇总文件静态 import 全部 7 个命令的 `index.ts`，聚合为 readonly 数组
  - F3.2：`registry.ts` 的 `getCommands()` / `findCommand()` / `generateCommandSuggestions()` / `parseSlashCommand()` 继续同步工作（它们只消费元数据，不触发懒加载）
- **F4：执行链路适配**——local 命令的执行路径改为异步：
  - F4.1：`useCommandMenu` 的 `executeFromInput` 在执行 local 命令时先 `await command.load()` 取 handler，再执行
  - F4.2：执行出错处理（try/catch 结构化错误）保持不变

## 非功能需求

- **N1：行为不变（回归守护）**——`tests/commands/` 下既有测试（registry.test.ts + menu-command.test.ts）重构后须全部继续通过；这些测试覆盖 6 级匹配链、menu 命令解析等核心行为
- **N2：零新依赖**——懒加载使用 ES Module 原生动态 `import()`，不引入新库
- **N3：代码可读性**——目录结构从 `commands/` 顶层即可看出全部命令；每命令目录自包含（元数据 + 实现同处）
- **N4：类型严格**——`tsc -p tsconfig.json` 编译通过，遵循 plan.md 声明的 TypeScript 语言规范技能要求
- **N5：加载正确性**——懒加载的动态 import 路径须带 `.js` 后缀（NodeNext 解析要求），且构建产物（`out/`）中对应的命令实现文件可被正确解析

## 不做的事

- **不做**新增命令——仅重组现有 7 个命令的结构，不新增任何命令
- **不做**修改任何命令的行为/文案/别名/描述——clear 仍是 clear、help 仍是 help，逐字不变
- **不做**对 prompt / menu 类型命令引入懒加载——它们无实现代码（prompt 是字符串、menu 无 handler），无需延迟
- **不做**对 `registry.ts` 的匹配/解析/建议逻辑做任何改动——这些只消费元数据，重构后元数据形态对它们透明
- **不做**对 commands 模块以外的业务逻辑改动——仅 `commands/` 目录内部 + `useCommandMenu` 的执行链路适配
- **不做**插件化/磁盘加载命令等扩展机制——本章仅做结构化与懒加载，不引入动态命令源

## 验收标准

- **AC1（F1 一命令一目录）**：`src/commands/` 下存在 7 个命令子目录（clear / help / status / hello / review / providers / models），每个目录含 `index.ts`（验证：`ls src/commands/` 列出 7 个目录 + types.ts/registry.ts）
- **AC2（F1.2 实现分离）**：local 类型命令（clear / help / status）的目录内含独立实现文件，`index.ts` 不内联 handler 函数体（验证：审查 3 个 local 命令目录的文件组成）
- **AC3（F2 懒加载）**：`SlashCommand` 的 local 变体含 `load` 字段、不含静态 `handler` 字段；prompt / menu 变体不含 `load`（验证：审查 `commands/types.ts` 类型定义）
- **AC4（F3 汇总点）**：存在汇总文件聚合 7 个命令元数据；`registry.ts` 的 `getCommands()` 仍返回全部 7 个命令且字段完整（验证：审查汇总文件 + `getCommands()` 返回长度为 7）
- **AC5（F4 执行链路）**：`useCommandMenu` 的 local 命令执行路径含 `await command.load()`（验证：审查 useCommandMenu.ts 的 executeFromInput）
- **AC6（N1 行为不变）**：`bun test tests/commands/` 全部既有用例通过（验证：测试输出全绿）
- **AC7（N4 编译）**：`npm run build` 编译通过（验证：构建命令 exit 0）
- **AC8（端到端，手动）**：启动应用，走查命令流程与重构前一致：`/clear` 清空对话、`/help` 列出命令、`/status` 显示状态、`/hello` 与 `/review` 触发模型对话、`/providers` 与 `/models` 弹出菜单（验证：人工走查）
