# smcode 第 5 章：Agent Loop Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为；括号内为验证方式与对应需求。

## 实现完整性

- [ ] **多轮自动连环（AC1/F1）**：需要连续两步工具的任务，Agent 无需中途催促即自动多轮执行工具直到给出最终答复（验证：`node bin/smcode.js` 跑「读 A 文件 → 据内容新建 B 文件」，观察 ReadFile 与 WriteFile 跨多轮依次出现、最终答复；`bun test tests/agent` 场景 A 断言 `callCount === 3` 且事件序列含 `tool_use`×2 + `loop_complete{end_turn}`）。
- [ ] **自然完成停止（AC2/F2）**：模型给出无工具调用的纯文本即停，`yield loop_complete{end_turn}` 后 AsyncGenerator 结束（验证：`bun test tests/agent` 场景 B 断言收到 `loop_complete{stopReason:'end_turn'}`、`callCount === 1`）。
- [ ] **迭代上限兜底（AC3/F2）**：`AgentConfig.maxIterations = 5` 时第 5 轮后停止并提示，不无限循环（验证：`bun test tests/agent` 场景 C 用恒返工具调用的 fakeProvider、断言收到 `error` 或 `loop_complete` 且 `callCount === 5`）。
- [ ] **连续未知工具停止（AC4/F2）**：连续 3 轮只产生未注册工具调用即停；混入已注册工具则计数重置（验证：`bun test tests/agent` 场景 D 两路断言——纯未知 3 轮停、第 2 轮混入 ReadFile 则需 4 轮才停）。
- [ ] **流出错恢复（AC5/F2）**：`provider.stream()` throw 非 abort 异常时 `yield { type: 'error' }`、smink 应用不退出（验证：`bun test tests/agent` 场景 G 注入 throw 脚本断言收到 `error` 后 generator 结束；端到端临时改坏 `baseUrl` 发一条，观察错误块 + 仍可继续）。
- [ ] **事件流完备（AC6/F3/N6）**：`AgentEvent` 联合类型覆盖 `stream_text` / `thinking_text` / `tool_use` / `tool_result` / `usage` / `turn_complete` / `loop_complete` / `error`（验证：`bun test tests/agent` 收集多轮事件后断言 `new Set(events.map(e => e.type))` 包含上述类型；TypeScript `switch (ev.type)` 全分支编译期穷尽性检查——`tsc --noEmit` 通过）。
- [ ] **流式收集（AC7/F4）**：`content` 实时显示的同时，`tool_call`（含拼齐的参数）被正确收集用于下一轮（验证：`bun test tests/agent` 场景 A 断言 `tool_use` 事件的 `toolCall.arguments` 是 JS Object 且字段完整；端到端工具行参数与请求体一致）。
- [ ] **保序分批并发（AC8/F5）**：一次回复含多个工具时，`category === 'read'` 的工具并发执行、`'write'` / `'command'` 串行，结果按调用顺序回灌（验证：`bun test tests/agent` 场景 E 用插桩工具断言两只读时间窗重叠 `startA < endB && startB < endA`、写入工具 `startTime` 晚于两只读 `endTime`、`tool_result` 顺序匹配调用序）。
- [ ] **取消历史一致（AC9/F6）**：`abortController.abort()` 后 generator 在下一个 `await` 点退出、`fullText` 写入历史保证 assistant 文本回合存在、无悬空 `tool_use`（验证：`bun test tests/agent` 场景 F 断言 `loop_complete{stopReason:'interrupted'}`、`session.getMessages()` 最后一条是 assistant 且无残留 `toolCalls`；端到端取消后再发一条不报 400）。
- [ ] **用户取消（AC10/F7）**：流式态 Esc 或 Ctrl+C 触发 `AbortController.abort()`、Agent 收尾、smink 应用不退出；空闲态 Ctrl+C 走 `exit()` 退应用（验证：端到端各按一次观察行为；流式中断后 `loading` 回 false、可继续输入）。
- [ ] **用量展示（AC11/F8）**：状态栏显示会话累计 token，随 `usage` 事件递增（验证：端到端跑多轮观察状态栏数值递增；`bun test tests/agent` 断言每轮 yield 一次 `usage` 事件）。
- [ ] **进度展示（AC12/F9）**：流式态动态区显示当前迭代轮次（验证：端到端跑多轮任务观察「iteration N」递增；TUI 状态由 `turn_complete` 事件驱动 `iteration++`）。
- [ ] **结果截断（AC13/N4）**：大文件 / 长输出被 `Agent.run()` 内 `MAX_OUTPUT_CHARS = 10000` 截断标注 `'\n… (output truncated)'`，多轮累积不撑爆（验证：多轮中读大文件 / 跑长输出命令观察截断提示）。
- [ ] **折叠/展开（AC14/F10）**：工具结束后默认只显示工具行标题（无结果正文）、思考只显示提示行；按 ctrl+o 一次，本次问答**所有**工具结果正文与所有思考正文一并展开；再按一次全部折叠；助手正文始终显示（验证：跑一个含多步工具与思考的任务，默认观察标题行、ctrl+o 后观察全部正文展开、再按折叠；`verbose` 为单一全局布尔，`<ToolBlock expanded={verbose}>` 与 `<AssistantMessage expanded={verbose}>` 同源）。
- [ ] **空段无残留**：模型直接请求工具不说话的轮次不留下孤零零 `●` 圆点空行（验证：`finally` 块 filter 掉「既无正文又无思考」的 assistant 段；端到端构造第一轮直接 tool_call 的场景观察无空圆点行）。

## 集成

- [ ] **工具 category 落地**：6 个工具均带 `category` 字段（ReadFile/Glob/Grep='read'、WriteFile/EditFile='write'、Bash='command'），且 `category` 必填由编译器强制（验证：`tsc --noEmit` 通过即证明 6 个工具都补上了字段；若有遗漏编译报 `Property 'category' is missing`）。
- [ ] **StreamingExecutor 串/并模式**：`collectResults({ parallel: true })` 并发、`{ parallel: false })` 串行，默认 `true` 向后兼容 ch04（验证：`bun test tests/agent` 场景 E 验证两种模式；ch04 既有无参 `collectResults()` 调用点行为不变）。
- [ ] **多轮历史正确携带**：每轮 `addAssistantFull`（含 `toolCalls`） + `addToolResults` 按序入历史并被下一轮 `provider.stream()` 读到（验证：`bun test tests/agent` 场景 A 断言 `session.getMessages()` 序列含配对的 assistant(toolCalls) + tool 结果；fakeProvider 可记录每轮收到的 messages 数组并断言增长）。
- [ ] **界面不阻塞（N2）**：多轮循环与工具执行（含并发批）期间 smink spinner / 轮次 / 计时持续刷新（验证：跑含稍慢 Bash 的任务，观察界面不冻结；`Agent.run()` 是 AsyncGenerator，每个 `yield` 让出事件循环）。
- [ ] **scrollback 顺序正确（N3）**：跨多轮 preamble → 工具行 → 结果摘要 → 最终答复按序提交到消息区不交错，并发批的工具行按模型调用序排列（验证：跑一个含并发只读批 + 后续写的多轮任务，回滚消息区肉眼核对各块严格按发生顺序连续；「按需建段」保证每轮 preamble 与工具行交错，不出现所有文本合并、工具行掉到末尾）。
- [ ] **取消无泄漏（N5）**：取消后无挂起 Promise / 无残留 AsyncGenerator（验证：`bun test tests/agent` 取消用例（场景 F）通过、不报未退出告警；端到端反复触发取消后继续对话多次，进程稳定不卡死）。
- [ ] **类型安全（N6）**：所有 `switch (ev.type)` 经穷尽性检查（验证：`tsc --noEmit` 通过；新增 `loop_complete` 后 TUI 的 switch 已补对应分支或走 default）。
- [ ] **无回归（N9）**：ch01–ch04 既有功能保持正常——多 Provider 选择、流式输出、token 统计、Claude Code 风格 TUI、六个工具的单轮任务行为（验证：跑一遍普通纯文本对话、一个单步工具任务）。注：ctrl+o 语义从 ch04 的「切最近一条思考展开」改为本章的「全局详情展开模式」，属预期变更。

## 编译与测试

- [ ] `npx tsc --noEmit` 无错误。
- [ ] `npm run build`（`tsc -p tsconfig.json`）编译到 `out/` 成功。
- [ ] `bun test` 全部通过（agent、tools 单测）。
- [ ] `bun test tests/agent` 通过——含 7 个场景（A 多轮连环 / B 自然完成 / C 上限 / D 未知工具 / E 保序分批 / F 取消 / G 流出错）+ 改写后的 ch04 用例。
- [ ] `node bin/smcode.js` 能正常启动 smink 应用、提示输入。
- [ ] 密钥不回显：对话区与任何输出均不出现 api_key（验证：通读运行输出、`.smcode/config.yaml` 中 key 不出现在 TUI）。（N7）
- [ ] ES module 导入路径全部以 `.js` 后缀写（Node ESM 规则，源码是 `.ts` 但 import 时写 `.js`）；`tsc --noEmit` 不报模块解析错。（N8）

## 端到端场景

- [ ] **场景 1（多轮连环）**：OpenAI 兼容端点 → 「读 `docs/ch04/spec.md`，再据内容新建 `docs/ch04/summary.txt` 写一句话摘要」→ ReadFile → WriteFile 跨多轮自动出现 → 状态栏 `usage` 增长、动态区轮次递增 → 最终答复；preamble 与工具行按发生顺序交错（不出现所有文本在上、工具行掉到末尾）→ Ctrl+C（空闲态）退应用无残留进程。
- [ ] **场景 2（折叠/展开）**：发一个含多步工具与思考的任务 → 默认所有工具行只显示标题（`✻ ReadFile path (Ns)`，无结果正文）、思考只显示提示行 → 按 ctrl+o → 本次问答**所有**工具结果正文与所有思考正文一并展开 → 再按 ctrl+o → 全部折叠回去；助手正文始终显示。
- [ ] **场景 3（用户取消）**：发一个多步任务，中途按 Esc（再试 Ctrl+C）→ 回空闲态不退出 → 再正常发一条继续对话（`session` 末尾配对合法、下一轮 API 请求不报 400）。
- [ ] **场景 4（流出错恢复）**：临时改坏 `baseUrl` 发一条 → 错误块 + smink 应用不退出 → 改回 `.smcode/config.yaml` 后继续正常对话。
- [ ] **场景 5（保序分批）**：构造一个让模型一次回复里同时读多个文件再写的任务（如「读 A 和 B，把两者摘要合并写到 C」）→ 观察多个 ReadFile 并发出现、WriteFile 在其后串行出现、结果按调用序排列。
- [ ] **场景 6（空段清理）**：构造模型第一轮直接请求工具（不说话）的场景 → 观察无孤零零 `●` 圆点空行。
- [ ] **场景 7（连续未知工具，可选手动）**：主要由 `bun test tests/agent` 场景 D 确定性验证；可选手动复现——在系统提示临时引导模型调用一个不存在的工具名，观察连续 3 轮后 `loop_complete{unknown_tools}`、应用仍可继续。
- [ ] **场景 8（迭代上限，可选手动）**：主要由 `bun test tests/agent` 场景 C 确定性验证；可选手动复现——临时 `new Agent({ maxIterations: 3, ... })` 跑一个会多步调工具的任务，观察第 3 轮后停止并提示。
- [ ] **场景 9（无回归）**：跑一个纯文本对话（无工具）+ 一个单步工具任务（如「读 README.md 并总结」），均正常。注：ctrl+o 语义本章改为全局详情展开，不再只切最近一条思考。
