# 第 11 章 TUI 职责归位重构 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为。重构是"行为不变的结构调整"，因此验收以"边界归位 + 回归全绿"为主线。

## 实现完整性

### 常量归位（P0）

- [ ] **AC1（F1）`DEFAULT_SYSTEM_PROMPT` 已搬到 conversation/**：定义点在 `src/conversation/prompts.ts`，`src/tui/` 内不再定义该常量（验证：`grep -rn "DEFAULT_SYSTEM_PROMPT" src/` —— 定义点仅在 `src/conversation/prompts.ts`，引用点在 `src/tui/app.tsx`）
- [ ] **AC2（F2）`INITIAL_TOKEN_USAGE` 已搬到 provider/**：定义点紧邻 `TokenUsage` 接口，`src/tui/` 内不再定义该常量（验证：`grep -rn "INITIAL_TOKEN_USAGE" src/` —— 定义点仅在 `src/provider/types.ts`，引用点在 `src/tui/app-hooks/useAgentRunner.ts`）
- [ ] **AC3（F1）`tui/constants/` 内无业务常量残留**：原 `app.ts` 已改名 `timing.ts`，仅剩 UI 时序常量（验证：`cat src/tui/constants/timing.ts` —— 仅含 `THINKING_MIN_DISPLAY_MS`，无 `DEFAULT_SYSTEM_PROMPT` / `INITIAL_TOKEN_USAGE`）

### 编排职责归位（P1）

- [ ] **AC4（F3）`ConversationSession` 实例化已上提到 app.tsx**：`useChatMessages` 入参为 session 实例，`app.tsx` 出现 `new ConversationSession`（验证：`grep -rn "new ConversationSession" src/` —— 命中 `src/tui/app.tsx`，`src/tui/app-hooks/useChatMessages.ts` 零命中）
- [ ] **AC5（F3）`useChatMessages` 不再接收 systemPrompt 字符串**：函数签名入参类型为 `ConversationSession`（验证：`grep -n "useChatMessages(" src/tui/app-hooks/useChatMessages.ts` —— 签名为 `session: ConversationSession`）
- [ ] **AC6（F3）`replaceSession` 替代 `resetSession`**：`ChatMessagesApi` 接口方法名为 `replaceSession(session)`（验证：`grep -n "replaceSession\|resetSession" src/tui/app-hooks/useChatMessages.ts` —— `replaceSession` 命中 3 处，`resetSession` 零命中）
- [ ] **AC7（F4）`tui/hooks/` 目录已改名为 `tui/app-hooks/`**：旧目录不存在，新目录含全部 6 个 Hook 文件（验证：`ls src/tui/app-hooks/` 列出 6 个 .ts；`ls src/tui/hooks/` 报 No such file）
- [ ] **AC8（F4）无悬空的 `tui/hooks` 引用路径**：全代码库无 `./hooks/` 或 `tui/hooks` 的 import（验证：`grep -rn "tui/hooks\|from './hooks" src/ tests/` —— 零命中；`app.tsx` 的 6 个 hook 引用均走 `./app-hooks/`）

### 文件清理（P2）

- [ ] **AC9（F5）`constants/app.ts` 已改名 `timing.ts`**：旧文件不存在，新文件存在且含 `THINKING_MIN_DISPLAY_MS`（验证：`ls src/tui/constants/timing.ts` 成功；`ls src/tui/constants/app.ts` 报 No such file；`grep -n "THINKING_MIN_DISPLAY_MS" src/tui/constants/timing.ts` 命中）
- [ ] **AC10（F5）`useTurnProgress` 从 timing.js 引用**：import 路径已更新（验证：`grep -n "THINKING_MIN_DISPLAY_MS" src/tui/app-hooks/useTurnProgress.ts` —— 来源为 `../constants/timing.js`）
- [ ] **AC11（F6）`theme.ts` 死字段已删**：不再含 `user` / `assistant` / `statusText` 三个零引用字段（验证：`grep -nE "^\s+(user|assistant|statusText):" src/tui/theme.ts` —— 零命中；被引用的 14 个字段如 `userMessageBackground` / `primary` / `dim` 等不受影响）

### 展示适配归位（P3）

- [ ] **AC12（F7）`formatArgs` 已搬到 tools/**：定义点在 `src/tools/format.ts`，`ToolBlock.tsx` 不再导出它（验证：`grep -rn "formatArgs" src/` —— 定义仅在 `src/tools/format.ts`，引用在 `src/tui/app-hooks/useAgentRunner.ts`，`src/tui/ToolBlock.tsx` 零命中）
- [ ] **AC13（F7）`ToolBlock.tsx` 仍保留 output 渲染能力**：`truncate` / `OUTPUT_MAX_LENGTH` 未被误删（验证：`grep -n "truncate\|OUTPUT_MAX_LENGTH" src/tui/ToolBlock.tsx` —— 仍命中，组件 output 渲染不受影响）

## 集成

- [ ] **AC14 `app.tsx` 正确组合 session 生命周期**：实例化 + 传入 Hook + `/clear` 重建链路完整（验证：审查 `src/tui/app.tsx` —— 含 `new ConversationSession` 实例化、`useChatMessages(session)` 调用、`replaceSession(new ConversationSession(...))` 重置）
- [ ] **AC15 所有搬迁符号的引用点 import 路径同步更新**：无悬空 import、无重复定义（验证：`npm run build` 编译通过即证明 import 解析全部正确）
- [ ] **AC16 测试 import 路径同步更新**：`tests/tui/useChatMessages.test.ts` 从新路径引用纯函数（验证：`grep -n "app-hooks" tests/tui/useChatMessages.test.ts` 命中 1 处）
- [ ] **AC16a `/clear` 命令链路契约不变**：`commands/clear/clear.ts` 和 `commands/types.ts` 零改动，`CommandContext.resetSession` 字段名保留，clear handler 仍调 `ctx.resetSession()`（验证：`grep -rn "ctx.resetSession" src/commands/` 命中 clear.ts；`git diff src/commands/` 应为空——commands 层是消费者，不参与本次重构）

## 编译与测试

- [ ] **AC17（N2）项目编译无错误**（验证：`npm run build` exit 0，无 TypeScript 报错）
- [ ] **AC18（N1）`tests/tui/` 既有用例全绿**：F2 精准更新逻辑未受影响（验证：`npm test` 中 useChatMessages 相关用例全过）
- [ ] **AC19（N1）`tests/commands/` 既有用例全绿**：命令系统未受影响（验证：`npm test` 中 registry.test.ts + menu-command.test.ts 全过）
- [ ] **AC20（N1）`tests/tools/` 既有用例全绿**：工具层未受 formatArgs 搬迁影响（验证：`npm test` 中 tools/ 全部用例全过）
- [ ] **AC21（N1）`tests/agent/` 既有用例全绿**：Agent 编排未受影响（验证：`npm test` 中 agent.test.ts 全过）
- [ ] **AC22（N5）代码符合 ts-lang-spec**：命名、注释、JSDoc、文件头版权块规范（验证：人工抽查新建的 3 个文件 + 改名的 2 个文件，文件头版权块完整、JSDoc 风格一致）

## 端到端场景

- [ ] **AC23（端到端，手动）对话流式回复正常**：启动应用，输入一条普通消息，观察到助手流式回复、思考动画（若有思考过程）、token 统计正常累计（验证：人工走查，行为与重构前一致）
- [ ] **AC24（端到端，手动）`/clear` 正确重建会话**：发几条消息后输入 `/clear`，观察到展示区清空、token 归零；再发新消息，助手不记得清空前内容（验证：session 真正重建，系统提示词仍生效）
- [ ] **AC25（端到端，手动）斜杠命令与菜单正常**：`/status` 显示状态、`/providers` `/models` 弹出菜单并可切换、`/help` 列出命令（验证：人工走查，行为与重构前一致）
- [ ] **AC26（端到端，手动）工具调用渲染正常**：触发一次需要工具调用的对话（如让助手读文件），观察到工具行 loading → 结束态、参数摘要正确显示、ctrl+o 展开 output 正常（验证：formatArgs 搬迁后参数摘要与重构前一致）
