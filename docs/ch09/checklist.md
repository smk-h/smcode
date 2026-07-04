# 第 9 章 系统架构优化 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为与结构。重构章节，"行为不变"是核心守护线。

## 实现完整性（F1/F3/F4 结构落地）

- [ ] **AC1 Hook 拆分**——`src/tui/hooks/` 目录下存在 6 个 Hook 文件：`useChatMessages.ts`/`useAgentRunner.ts`/`useCommandMenu.ts`/`useProviderModel.ts`/`useTurnProgress.ts`/`useKeyboardInput.ts`，每个文件头部注释说明职责边界（验证：`ls src/tui/hooks/` 列出 6 文件 + 逐个查看头部 description）
- [ ] **AC3 边界梳理**——`src/tui/app.tsx` 不再定义 `createToolRegistry`（已迁至 `src/tools/registry.ts`）、不再定义 `DisplayMessage` 类型族（已迁至 `src/tui/types.ts`）、不再内联 `DEFAULT_SYSTEM_PROMPT`/`THINKING_MIN_DISPLAY_MS`/`INITIAL_TOKEN_USAGE`（已迁至 `src/tui/constants/app.ts`）（验证：`grep -n 'createToolRegistry\|interface.*DisplayMessage\|DEFAULT_SYSTEM_PROMPT =' src/tui/app.tsx` 无定义命中，仅可能有 import）
- [ ] **AC4 薄组件**——`src/tui/app.tsx` 单文件行数 < 200（重构前 936 行）（验证：`wc -l src/tui/app.tsx`）
- [ ] **AC4 薄组件（结构）**——`App` 函数体内不含 `useInput` 业务分支、不含 Agent 事件的大 `switch`、不含 `new Agent()`、不含 `new ConversationSession()`、不含 `setDisplayMessages`（验证：`grep -n 'useInput\|new Agent\|new ConversationSession\|setDisplayMessages' src/tui/app.tsx` 应无命中；审查 App 主体仅是 Hook 调用 + JSX 渲染）
- [ ] **F3.1 工厂迁移**——`src/tools/registry.ts` 导出 `createToolRegistry` 函数，登记 6 个工具（验证：`grep -n 'export function createToolRegistry' src/tools/registry.ts` 命中 + 审查函数体含 6 个 register 调用）

## F2 流式精准更新（核心性能优化）

- [ ] **AC2 无全量遍历**——`useChatMessages` 的流式追加方法（`appendAssistantContent`/`appendAssistantThinking`/`updateToolResult`）中不含对整个消息数组的 `.map` 或 `prev =>` 全量重建；改为按索引/引用的局部 mutate（验证：审查 `src/tui/hooks/useChatMessages.ts` 中三个方法的实现，确认是 `messagesRef.current[idx].field += delta` 形态）
- [ ] **AC9 引用不变证据**——新增单测断言：对某 assistant 段多次 appendDelta 后，非目标消息的对象引用 `===` 操作前引用（证明 O(1) 精准更新，非全量重建）（验证：`bun test tests/tui/useChatMessages.test.ts` 通过，且测试用例含引用相等断言）

## 集成（模块协作）

- [ ] **数据流完整**——App 中 Hook 声明顺序合法、无循环依赖：chat → turn → providerModel → registry/logger → agentRunner → commandContext → commandMenu → useKeyboardInput（验证：审查 `src/tui/app.tsx` 的 Hook 调用顺序，确认 agentRunner 在 commandContext 之前、commandMenu 在 useKeyboardInput 之前）
- [ ] **回调链路通**——prompt 类命令经 commandMenu.onSendMessage → agentRunner.sendMessage；menu 类命令经 commandMenu → providerModel.open*Menu → onAnnounce → chat.appendAssistantText（验证：审查 useCommandMenu 与 useProviderModel 的回调注入点）
- [ ] **F2 顺带收益**——`useAgentRunner.sendMessage` 的 useCallback 依赖数组不含 `displayMessages.length`（验证：`grep -n 'useCallback' src/tui/hooks/useAgentRunner.ts` 定位 sendMessage，审查其依赖数组）

## 编译与测试

- [ ] **AC7 编译通过**——`npm run build`（即 `tsc -p tsconfig.json`）编译无错误，无类型错误（验证：执行 `npm run build`，退出码 0）
- [ ] **AC5 行为不变（测试守护）**——现有全部测试通过：`tests/agent/agent.test.ts`、`tests/commands/menu-command.test.ts`、`tests/commands/registry.test.ts`、`tests/config/loader.test.ts`、`tests/tools/{bash,edit-file,glob,grep,read-file,registry,write-file}.test.ts`（验证：执行 `bun test`，全部用例 pass）
- [ ] **AC9 新增测试通过**——`tests/tui/useChatMessages.test.ts` 全部用例通过（验证：执行 `bun test tests/tui/`，pass）
- [ ] **AC6 零新依赖**——`package.json` 的 `dependencies` 与 `devDependencies` 无新增条目（验证：`git diff package.json` 无 dependencies 区块变更，或变更仅为版本号微调且无新包名）
- [ ] **N3 代码规范**——新增 6 个 Hook 文件与 types.ts/constants/app.ts 均含标准版权注释头；类私用成员 `_` 前缀；接口 PascalCase；公开 API 有 JSDoc（验证：人工抽查 3 个文件 + 对照 ts-lang-spec 规范）

## 端到端场景（行为不变，AC8 人工走查）

> 启动应用 `npm start`，按下列场景逐项走查，确认与重构前行为完全一致。每项记录实际观察结果。

- [ ] **场景 1：普通文本对话**——输入一条普通消息 → 看到流式逐字回复（content 增量） → 回复完成显示完成式文案（如 "Brewed for Ns"）→ 输入栏恢复可用（验证：观察流式字符逐个出现、完成后状态行消失、输入栏可再次输入）
- [ ] **场景 2：思考过程展示**——若模型返回 thinking → 看到 "Thinking…" 提示至少持续 2 秒 → 思考结束后正文开始流式（验证：观察思考提示出现与计时）
- [ ] **场景 3：工具调用回路**——发送需要读文件的任务（如 "读取 README.md 的内容"）→ 看到 loading 工具行（`● ReadFile ...`）→ 工具行转为结束态（`✻ ReadFile ... (Ns)`）→ 助手基于工具结果继续回复（验证：观察工具行 loading→完成态切换、结果被用于后续回复）
- [ ] **场景 4：详情展开**——按 Ctrl+O → 所有工具结果正文与思考正文展开显示 → 再按 Ctrl+O 折叠；底部提示在 "ctrl+o to expand"/"ctrl+o to collapse" 间切换（验证：观察展开/折叠与提示文案）
- [ ] **场景 5：斜杠命令菜单**——输入 `/` → 看到命令建议菜单（列出全部命令）→ ↑↓ 导航选中项高亮移动 → Tab 补全为 `/命令名 ` → 输入 `/cl` 仅匹配 clear（验证：观察菜单出现、导航、补全、过滤）
- [ ] **场景 6：/clear 命令**——产生若干对话后输入 `/clear` → 展示区清空、token 计数归零、轮次归零、可重新开始对话（验证：观察清空与计数重置）
- [ ] **场景 7：/status 命令**——输入 `/status` → 显示当前 Provider 名、Model 名、token 用量、迭代轮次（验证：观察输出信息正确反映当前状态）
- [ ] **场景 8：/providers 与 /models 切换**——`/providers` → 弹出 Provider 选择菜单 → 选中切换 → 显示 "已切换到 Provider: X"；`/models` → 弹出 Model 菜单 → 选中切换 → 显示 "已切换到 Model: Y"，后续对话使用新模型（验证：观察菜单弹出、切换提示、切换后实际生效）
- [ ] **场景 9：流式中断**——发送一条长任务，回复流式中按 Esc 或 Ctrl+C → 中断当前循环、回到空闲态、输入栏恢复；空闲态按 Ctrl+C → 退出程序（验证：观察中断后状态恢复、退出行为）
- [ ] **场景 10：DEBUG 日志**——以 `DEBUG=1` 配置启动 → 走查一次对话 + 一条斜杠命令 → `.smcode/log/` 下生成会话日志文件，含请求/响应/chunk/命令事件记录（验证：检查 `.smcode/log/*.md` 文件存在且内容含 API 请求与命令记录）
