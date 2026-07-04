# 第 10 章 命令目录化 + 懒加载 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦结构正确性与行为不变。重构章节，"行为不变"是核心守护线。

## 实现完整性（F1/F2/F3 结构落地）

- [ ] **AC1 一命令一目录**——`src/commands/` 下存在 7 个命令子目录（clear / help / status / hello / review / providers / models），每个含 `index.ts`，且无 `builtin.ts`（验证：`ls src/commands/` 列出 7 目录 + index.ts + registry.ts + types.ts）
- [ ] **AC2 local 实现分离**——clear / help / status 三目录各含独立实现文件（`<name>.ts`），其 `index.ts` 不内联 handler 函数体；hello / review / providers / models 四目录仅 `index.ts`（验证：`ls src/commands/clear/ src/commands/help/ src/commands/status/` 各见 2 文件；`ls src/commands/hello/ src/commands/review/ src/commands/providers/ src/commands/models/` 各见 1 文件）
- [ ] **AC3 懒加载类型**——`commands/types.ts` 中 `LocalCommand` 含 `load: () => Promise<{ handler: ... }>` 字段、不含静态 `handler` 字段；`PromptCommand` / `MenuCommand` 不含 `load`（验证：`grep -n 'load\|handler' src/commands/types.ts` 审查 LocalCommand 段）
- [ ] **AC4 汇总点**——`src/commands/index.ts` 存在并聚合 7 个命令；`registry.ts` 的 import 指向 `./index.js`（验证：`grep -n 'BUILTIN_COMMANDS' src/commands/index.ts` 命中 + `grep -n "from './index" src/commands/registry.ts` 命中）
- [ ] **F3 命令数量**——`getCommands()` 仍返回 7 个命令（验证：在测试或临时脚本中断言 `getCommands().length === 7`，或依赖既有测试覆盖）

## F2 懒加载正确性

- [ ] **AC3 load 函数形态**——clear / help / status 的 `index.ts` 中 `load` 为 `() => import('./<name>.js').then(...)` 形态，动态 import 路径带 `.js` 后缀（验证：`grep -n "import('./" src/commands/*/index.ts` 命中 3 处，路径均带 `.js`）
- [ ] **AC5 执行链路异步加载**——`useCommandMenu.ts` 的 `executeFromInput` local 分支含 `command.load()` 调用，handler 执行在 `.then` 内；`executeFromInput` 仍同步返回 `ExecuteResult`（验证：`grep -n 'command.load\|return.*handled' src/tui/hooks/useCommandMenu.ts` 审查 local 分支）

## 字段保真（行为不变的核心）

- [ ] **命令字段逐字一致**——7 个命令的 name / aliases / description / prompt / menu 字段与重构前 `builtin.ts`（git 历史可查）完全一致（验证：逐一核对——clear 的 aliases 含 'cls'、help 的 aliases 含 '?','h'、status 无 aliases、hello/review 的 prompt 文本、providers/models 的 menu 值）
- [ ] **handler 实现逐字一致**——clear / help / status 的 handler 逻辑与原 builtin.ts 一致（验证：审查 3 个实现文件，对照原 builtin.ts 的 handler 函数体）

## 集成

- [ ] **无悬空引用**——`src/` 与 `tests/` 中无任何对 `builtin.ts` / `./builtin.js` 的 import（验证：`grep -rn 'builtin' src/ tests/` 无命中或仅注释提及）
- [ ] **registry 逻辑不变**——`registry.ts` 除 import 路径外，isCommandInput/hasCommandArgs/getCommandQuery/findCommand/generateCommandSuggestions/parseSlashCommand 函数体均未改动（验证：`git diff src/commands/registry.ts` 仅显示 import 行变更）

## 编译与测试

- [ ] **AC7 编译通过**——`npm run build`（即 `tsc -p tsconfig.json`）编译无错误（验证：执行 `npm run build`，退出码 0）
- [ ] **AC6 行为不变（测试守护）**——`tests/commands/` 下既有测试全部通过（验证：`bun test tests/commands/`，registry.test.ts + menu-command.test.ts 全绿）
- [ ] **全量测试**——`bun test` 全量通过，无回归（验证：执行 `bun test`，全部用例 pass）

## 端到端场景（AC8 人工走查）

> 启动应用 `npm start`，按下列场景逐项走查，确认与重构前行为完全一致。每项记录实际观察结果。

- [ ] **场景 1：/clear**——输入 `/clear` → Enter → 展示区出现"对话已清空"提示 + 会话重置（展示消息清空、token 归零）+ 输入框清空（验证：观察提示出现与状态重置）
- [ ] **场景 2：/help**——输入 `/help` → Enter → 展示区列出全部可用命令（含命令名、别名、描述）+ 输入框清空（验证：观察命令列表完整、含 clear/help/status/hello/review/providers/models 七条）
- [ ] **场景 3：/status**——输入 `/status` → Enter → 展示区显示当前 Provider、Model、token 用量、迭代轮次 + 输入框清空（验证：观察信息正确反映当前状态）
- [ ] **场景 4：/hello**——输入 `/hello` → Enter → 触发模型对话（发送"你好"给模型）+ 输入框清空（验证：观察模型开始流式回复）
- [ ] **场景 5：/review**——输入 `/review` → Enter → 触发模型对话（发送代码审查请求）+ 输入框清空（验证：观察模型开始流式回复）
- [ ] **场景 6：/providers**——输入 `/providers` → Enter → 弹出 Provider 选择菜单 → 选中或取消后菜单关闭、输入框清空（验证：观察菜单弹出与切换生效）
- [ ] **场景 7：/models**——输入 `/models` → Enter → 弹出 Model 选择菜单 → 选中或取消后菜单关闭、输入框清空（验证：观察菜单弹出与切换生效）
- [ ] **场景 8：别名命中**——输入 `/cls` → 命令建议菜单出现 clear（命中别名）→ Enter 执行清空（验证：观察别名匹配与执行）
- [ ] **场景 9：未命中命令**——输入 `/unknown` → 不命中命令 → 当普通文本发送给模型（验证：观察文本被发送而非报错）
