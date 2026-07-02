# smcode 第 4 章：工具系统 Checklist

> 每一项通过 `npm run build`（`tsc`）+ `bun test` + 真实跑 `npm start`（`bin/smcode.js` → `out/`）来验证，聚焦系统行为；括号内为验证方式与对应需求。代码重构但行为不变时，本清单依然适用。

## 实现完整性

- [ ] `ToolRegistry` 导出 6 条工具定义且按名可查（验证：`bun test tests/tools/registry.test.ts`，断言 `getToolsForOpenAI().length === 6`、每项形如 `{ type: 'function', function: { name, description, parameters } }`、`get('Bash')` 命中、`get('Nope')` 为 `undefined`）。(AC1/F1)
- [ ] `ReadFile` 带行号读出内容；读不存在 / 目录返回结构化错误（验证：`bun test tests/tools/read-file.test.ts` 三情形 + 手测读 `docs/ch04/user.md` 见 `1\t...`）。(AC2/F2)
- [ ] `WriteFile` 创建 / 覆盖文件，父目录自动创建（验证：`bun test tests/tools/write-file.test.ts` 写 `mkdtempSync/a/b/c.txt` 后 `existsSync` true、`readFileSync` 内容一致、输出含 `(N lines)`）。(AC3/F2)
- [ ] `EditFile` 唯一匹配替换成功；0 处与 >1 处返回**可区分**错误（含匹配数）；`replace_all: true` 时多次匹配也成功（验证：`bun test tests/tools/edit-file.test.ts` 四情形）。(AC4/F2)
- [ ] `Bash` 返回 stdout/stderr/退出码；超时命令被终止并返回含 `timed out` 的结果；`grep` / `diff` 退出 1 不被标 `isError`（验证：`bun test tests/tools/bash.test.ts` 三情形）。(AC5/F2/N1)
- [ ] `Glob` 列出匹配文件、按 mtime 倒序；`Grep` 返回 `file:line:content`（验证：`bun test tests/tools/{glob,grep}.test.ts` 命中已知关键字与 `**/*.ts`）。(AC6/F2)
- [ ] 流式工具调用解析正确：OpenAI Chat Completions 的 `delta.tool_calls` 分片按 `index` 拼齐后 `JSON.parse` 成完整对象，`tool_call` 块的 `toolCall.arguments` 字段非空（验证：端到端发「读 X 文件」，观察工具行参数与请求一致；或 `FakeProvider` 单测断言 Agent 收到的 args 是完整 JSON 对象）。(AC7/F4)
- [ ] 单轮闭环端到端：问「读 X 并总结」→ 模型调用 `ReadFile` → 结果回灌 → 给出最终文本总结（验证：`npm start` 跑通，答复体现文件内容）。(AC8/F5/F6)
- [ ] 单轮上限：本章 `Agent.run` 拿到工具结果后续答一轮即 `yield turn_complete` 退出；续答阶段若模型仍请求工具，不再执行（验证：`bun test tests/agent/agent.test.ts`（若存在）脚本断言 `FakeProvider.stream` 第二次被调用但 tool_call 被丢弃；或端到端给需连续两步工具的任务，观察只执行一轮）。(AC9/F6)
- [ ] 工具行 Claude Code 风格：执行中 `● ToolName args`（`theme.assistantBullet`），结束 `✻`/`✗ ToolName args (Ns)` + 缩进结果摘要，过长截断为 `…`（验证：端到端跑一次工具任务，肉眼比对终端输出 + 回滚查看顺序）。(AC10/F7)
- [ ] 工具行装订线对齐：工具行前缀（`●`/`✻`/`✗`）与用户消息 `❯`、助手消息 `●`、完成态 `✻` 落在同一垂直列（共用 `ICON_GUTTER_WIDTH`）（验证：端到端后肉眼比对左边缘齐平）。(AC10/F7)
- [ ] 工具失败结构化回灌且 UI 可区分、程序不退出（验证：读不存在文件 / EditFile 匹配不到 / Bash 非零退出，各触发后再正常发一条对话继续）。(AC11/F8/N3)

## 集成

- [ ] 工具定义随请求发送：发「读 X 文件」时，OpenAI Chat Completions 请求体含 `tools` 字段，6 个工具定义形态正确（验证：若可抓包/打日志则检查请求体；否则靠端到端模型能正确触发工具间接证明）。(F3)
- [ ] 结果回灌进历史并被续答请求携带：`ConversationSession.addAssistantFull` + `addToolResults` 落库；`getMessagesForModel()` 输出含 `assistant.tool_calls` 与 `role: 'tool'` 消息且 `tool_call_id` 配对（验证：`bun test` 断言 `getMessagesForModel()` 末尾序列；或抓请求体）。(F6)
- [ ] 带 `toolCalls` 的空 assistant 不被过滤：`getMessagesForModel()` 对 content 为空但带 `toolCalls` 的 assistant 消息予以保留（OpenAI 要求 `tool_calls` 后跟配对 `tool` 消息）（验证：构造该 session 调 `getMessagesForModel()`，断言 assistant 项存在且含 `tool_calls`）。(F6)
- [ ] 工具执行不阻塞界面：执行期间工具行 `loading` 态 `● ToolName args` 在动态区渲染，思考状态行 / Spinner 持续响应，键盘可响应（验证：跑一个稍慢的 Bash 命令观察界面不冻结）。(N2)
- [ ] scrollback 顺序正确：用户消息 → 工具行（loading → 结束态）→ 结果摘要 → 最终答复 按序展示不交错（验证：多工具任务后回滚查看顺序）。(F7)
- [ ] 结果体量受控：`ReadFile` 默认 2000 行截断；`Bash` `maxBuffer: 10MB`；`Glob` 上限 1000；`Grep` 上限 500 条尾部带 `(results truncated at 500 matches)`（验证：构造大文件 + 大量命中的 grep 跑一遍）。(AC12/N4)
- [ ] 续答请求携带 tools：续答（第二轮 stream）仍带 `tools` 参数（不靠不传 tools 收口单轮）（验证：抓续答请求体含 `tools`；或读 OpenAIProvider 源码确认续答分支传 tools）。(F6)

## 编译与测试

- [ ] `npm run build`（`tsc -p tsconfig.json`）无错误（strict + `noUnusedLocals` + `noUnusedParameters` 严格类型检查通过）。(N6)
- [ ] `bun test` 通过（`tests/tools/*.test.ts` 覆盖注册中心、6 个工具；`tests/agent/*.test.ts` 若有则覆盖单轮闭环）。(N6)
- [ ] `package.json` 的 `scripts.test` 已从占位改为 `bun test`（验证：`cat package.json` 见 `"test": "bun test"`）。
- [ ] `npm start`（`node bin/smcode.js`）能启动并进入 Claude Code 风格对话界面，无 React/smink 报错。(N6)
- [ ] 密钥不回显 / 不打印：终端输出与 scrollback 均不出现 `api_key` 或具体密钥值（验证：跑完整对话流程后通读输出，无明文密钥）。(N5)
- [ ] 代码符合 `ts-lang-spec` 语言规范技能要求（验证：人工检查命名/风格/JSDoc 注释/版权头与 ch01–ch03 一致）。(N6)

## 无回归

- [ ] 多 Provider 选择：`.smcode/config.yaml` 多 Provider 时启动仍进选择界面，上下键 + Enter 正常（验证：切到多 Provider 配置启动）。(AC13/N7)
- [ ] 流式纯文本对话：发一条普通问题，答复逐字流式出现（验证：端到端发「你好」）。(AC13/N7)
- [ ] 思考过程展示：带 `thinking: true` 的 Provider，思考过程仍正确展示，`ctrl+o` 可展开/折叠（验证：用 deepseek 配置发一条触发思考的问题）。(AC13/N7)
- [ ] Token 统计：一次对话后底部/状态行仍体现 token 累计（验证：跑一轮对话观察 token 计数变化）。(AC13/N7)
- [ ] Claude Code 风格 TUI：欢迎页常驻、消息气泡、处理中动态提示行、底部输入框、快捷键（Ctrl+C 退出、Enter 发送、ctrl+o 展开思考）均正常（验证：肉眼比对与 ch03 一致）。(AC13/N7)

## 端到端场景

- [ ] 场景 1（读文件并总结）：用 `.smcode/config.yaml` 中任一 Provider → 问「读 `docs/ch04/user.md` 用一句话总结」→ `● ReadFile docs/ch04/user.md` 工具行（loading）→ 结束态 `✻ ReadFile docs/ch04/user.md (Ns)` + 缩进结果摘要 → 最终 markdown 答复体现文件内容 → 对话可继续。
- [ ] 场景 2（写 / 改 / 执行链路）：让模型「新建一个临时文件写入 `hello`，再用命令查看它」→ 观察 `WriteFile` 与 `Bash` 工具行依次出现、`✻` 结束、命令输出含 `hello`（单轮内多工具顺序执行 + 续答）。
- [ ] 场景 3（错误恢复）：让模型 `EditFile` 一段不存在的文本 → 工具返回 `Error: old_string not found in file` 结构化错误、工具行 `✗` 标记、程序不退出 → 用户再正常发一条继续对话。
- [ ] 场景 4（单轮收口）：给一个需连续两步工具才能完成的任务（如「读 A 文件，再根据内容改 B 文件」）→ 观察模型只执行一轮工具调用并给出（可能不完整的）答复，**不**自动连环调用第二轮工具。
- [ ] 场景 5（结果截断）：构造一个超过 2000 行的文件让模型 `ReadFile`（不带 `limit`），观察工具结果在 2000 行处截断；构造高密度命中让模型 `Grep`，观察尾部 `(results truncated at 500 matches)`。
