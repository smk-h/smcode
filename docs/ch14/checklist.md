# 系统提示工程化 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为；括号内为验证方式与对应需求。

## 实现完整性

- [ ] **模块化装配**——`buildSystemPrompt(env)` 输出按 Identity(0) → System(10) → DoingTasks(20) → ExecutingActions(30) → UsingTools(40) → ToneStyle(50) → TextOutput(60) → Environment(70) 顺序拼接，以 `\n\n` 分隔（验证：`tests/prompt/builder.test.ts` 断言 Identity 段（含 'smcode'）出现在 UsingTools 段（含 'ReadFile'）之前、各段以空行分隔）。（AC1/F1）

- [ ] **挂载即扩展**——`new PromptBuilder().add(usingToolsSection()).add(identitySection()).build()` 中 identity 出现在 usingTools 之前（priority 升序排序生效），不改 `PromptBuilder.build` 主逻辑（验证：`tests/prompt/builder.test.ts` 传入逆序 Section 断言排序结果）。（AC1/F1）

- [ ] **可选空槽**——`buildSystemPrompt(env)`（无 opts）输出不含 Skills / CustomInstructions / Memory 段、无连续空行；传入 `opts.skillSection='S' / opts.customInstructions='C' / opts.memorySection='M'` 之一才出现对应段，按 priority=90/95/100 排在固定模块之后（验证：`tests/prompt/builder.test.ts` 断言顺序与存在性）。（AC2/F1）

- [ ] **缓存确定性**——连续两次 `buildSystemPrompt(sameEnv)` 字符串严格相等（`===`）；`buildSystemPrompt` 函数体无 `Date.now` / 无 `Math.random` / 无全局可变状态（验证：`tests/prompt/builder.test.ts` 双调用断言 `===`；人工 grep `buildSystemPrompt` 函数体确认无副作用源）。（AC5/F3/F8/N1）

- [ ] **环境信息呈现**——`environmentSection(envFull)`（isGitRepo=true, gitBranch='main', model='glm-5.2'）输出 `# Environment` 段含工作目录、`Platform: linux/x64`、`Shell`、`Is git repo: true`、`Git branch: main`、`Model: glm-5.2`、`Date`；`environmentSection(envMinimal)`（isGitRepo=false, gitBranch='', model=''）不含 Git branch 行、不含 Model 行（验证：`tests/prompt/sections.test.ts` 断言条件行渲染）。（AC3/F2）

- [ ] **双重强化**——`usingToolsSection().content`（priority=40）含「Never use Bash when a dedicated tool exists」+ ReadFile/EditFile/WriteFile/Glob/Grep 对应表（"Read files with ReadFile, not cat/head/tail/sed" 等）；`BASH_DESCRIPTION`（`src/tools/descriptions.ts`，ch04 既有）含「Do NOT use cat / head / tail / sed / echo to read or edit files — use ReadFile / WriteFile / EditFile instead」；`EDIT_FILE_DESCRIPTION` 含「Read the file first (with ReadFile) to get the exact text before editing」。两处文本均出现（验证：`tests/prompt/sections.test.ts` 断言 usingTools 含关键字；`tests/tools/` 既有用例或直接 import descriptions 断言子串）。（AC7/F5）

- [ ] **F6 元提示**——`systemSection().content`（priority=10）含「<system-reminder>」字样与「Do not respond to them directly」语义，告知模型工具结果与用户消息中的 system-reminder 是系统信息（验证：`tests/prompt/sections.test.ts` 断言 systemSection 含 '<system-reminder>'）。（AC8/F6）

- [ ] **补充消息注入机制**——`addSystemReminder("X")` 后 `getMessages()` 末条 role='user'、content === `<system-reminder>\nX\n</system-reminder>`（验证：`tests/conversation/permission-mode.test.ts` 已有相关断言；新增精确字符串匹配用例或确认既有覆盖）。（AC8/F6/N3）

- [ ] **缓存命中字段解析**——`TokenUsage` 含 `cachedTokens: number` 字段；`INITIAL_TOKEN_USAGE.cachedTokens === 0`；OpenAI 兼容端点返回 `usage.prompt_tokens_details.cached_tokens` 时填入 `cachedTokens`、`promptTokens` 减除避免双计（`promptTokens === max(0, prompt_tokens - cached_tokens)`）；字段缺失时 `cachedTokens === 0` 且不抛错（验证：`tests/provider/openai-usage.test.ts` 断言三场景：含 cached_tokens、无 prompt_tokens_details、无 prompt_tokens）。（AC6/F4/N6）

- [ ] **Reentry 补齐**——`buildPlanModeReentryReminder('/path/plan.md', true)` 含 're-entered plan mode' 与 '/path/plan.md'；`buildPlanModeReentryReminder('/path/plan.md', false)` === ''（空串，不注入）（验证：`tests/prompt/plan-mode.test.ts` 新增 Reentry 用例）。（AC9/F7）

- [ ] **plan-mode 主体不破坏**——`buildPlanModeReminder(planPath, isExists, iteration)` 按既有频率切换：iteration=1 完整、iteration=2-5 精简、iteration=6 完整；`buildPlanModeEnterReminder / buildPlanModeExitReminder / buildAcceptEditsReminder` 行为不变（验证：`tests/prompt/plan-mode.test.ts` 既有用例全绿、`tests/agent/agent-plan-mode.test.ts` 全绿）。（AC9/F7/N2）

## 集成

- [ ] **稳定前缀**——`buildSystemPrompt(env)` 输出经 `new ConversationSession(systemPrompt)` 后，`getMessagesForModel()` 首条为 `{ role: 'system', content: <装配好的系统提示> }`，置于全部对话历史之前；同一会话多轮请求中该 system 消息逐字节不变（验证：`tests/conversation/` 新增或既有用例断言首条 system；手工 console.log 多轮 messages[0] 相等）。（AC4/F3/N1）

- [ ] **Plan Mode 主体集成**——进入 `/plan` 后，agent 每轮 `addSystemReminder(buildPlanModeReminder(...))`（ch13 既有路径）与新的结构化系统提示并存：首轮注入完整提醒、第 6 轮重复完整、其余精简；plan 模式仅放开只读工具（ch13 既有）；`/do` 切回全工具并按 plan 文件执行（验证：`tests/agent/agent-plan-mode.test.ts` 既有用例通过 + tmux 端到端场景 C）。（AC9/F7）

- [ ] **Reentry 集成**——Shift+Tab 重新进入 plan（`next === 'plan' && current !== 'plan' && hasExitedPlan`）且 plan 文件存在时，`session.addSystemReminder(buildPlanModeReentryReminder(planPath, true))` 注入；从 plan 切出（`current === 'plan' && next !== 'plan'`）时 `hasExitedPlanRef.current = true`；审批批准退出 plan 时同样设 `hasExitedPlanRef.current = true`（验证：tmux 端到端场景 D；可选 React Testing Library 断言 ref 状态）。（AC9/F7）

- [ ] **/clear 重建装配**——`/clear` 重建 session 时调 `new ConversationSession(buildSystemPrompt(env))`，新 session 首条 system 消息为结构化系统提示（验证：`tests/commands/` 既有或新增用例；tmux 内 `/clear` 后问环境信息，模型仍能回答）。（AC4/F3）

- [ ] **历史合法**——注入 `<system-reminder>` user 消息后请求不返回 400；Plan Mode 多轮 + 中途取消（Esc）后再发一条仍可继续（assistant tool_call 与 tool 结果配对合法）（验证：tmux 端到端场景：plan 多轮后 Esc，再发消息观察是否正常响应、无 400）。（AC11/N3）

- [ ] **usage 累加**——`useAgentRunner` 的 `case 'usage'` 累加 `cachedTokens`（`previous.cachedTokens + ev.usage.cachedTokens`），多轮后 `tokenUsage.cachedTokens` 反映累计缓存命中（验证：`tests/tui/` 既有或新增；tmux 内连发多条后 tokenUsage 状态非零——端点支持时）。（AC6/F4）

- [ ] **不破坏 ch04–ch13**——Agent 多轮连环、用户取消（abortSignal）、连续未知工具检测、迭代上限、Plan Mode 闭环、键绑定、DEBUG 日志等关键行为仍成立（验证：`bun test` 全量通过，含 `tests/agent/`、`tests/conversation/`、`tests/tools/`、`tests/commands/`、`tests/keybindings/`、`tests/config/`、`tests/tui/`）。（AC10/N2）

- [ ] **环境采集降级**——在非 git 临时目录 `detectEnvironment(tmpDir)` catch 分支生效，返回 `isGitRepo=false / gitBranch=''`，函数返回正常 EnvironmentContext 不抛（验证：`tests/prompt/builder.test.ts` 或人工在 `/tmp` 调用 detectEnvironment）。（AC12/F2/N4）

- [ ] **界面不阻塞**——`detectEnvironment` 通过 `execSync` 同步跑 `git rev-parse` 两条短命令，会话初始化只调一次（useMemo 缓存），不阻塞 TUI 渲染（验证：tmux 内正常 git 仓库启动观察启动延迟无异常）。（N4）

## 编译与测试

- [ ] `tsc --noEmit` 无错误。（N7）

- [ ] `bun test` 全部通过——含 `tests/prompt/sections.test.ts`、`tests/prompt/builder.test.ts`、`tests/prompt/plan-mode.test.ts`（既有 + 新增 Reentry）、`tests/provider/openai-usage.test.ts`、以及 ch04–ch13 既有全部用例不退化。（AC10/N2/N7）

- [ ] **ESM 后缀检查**——所有 import 在 TS 源码中带 `.js` 后缀（验证：`grep -rn "from '\\./" src/prompt/ src/provider/ | grep -v "\\.js'"` 无命中；`grep -rn "from '\\.\\./" src/prompt/ src/provider/ | grep -v "\\.js'"` 无命中）。（N7）

- [ ] **文件头版权注释**——新增文件（`sections.ts`、`builder.ts`）与改动文件含 `Copyright © sumu. 2026-present...` 注释块（验证：人工通读新增文件头）。（N7）

- [ ] **密钥不回显**——对话区、`# Environment` 段、DEBUG 日志均不出现 api_key 明文；`detectEnvironment` 不读取 `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` 等敏感环境变量（只读 `SHELL`）（验证：通读 `detectEnvironment` 函数体确认仅读 `process.env.SHELL`；tmux 实跑后通读输出与 `.smcode/log/*.md` 无 apiKey 明文；`grep -i "api[_-]key" .smcode/log/` 无明文）。（AC13/N5）

## 端到端场景（tmux 内 `node bin/smcode.js` 实跑）

- [ ] **场景 A（环境感知）**——问「我现在在哪个目录、什么平台、今天几号、用的什么模型」→ 模型据 `# Environment` 段正确回答工作目录（如 `/path/to/smcode`）、`Platform: win32/x64`（或实际平台）、ISO 日期、当前模型名。证明环境信息被模型感知并使用。（AC3/F2）

- [ ] **场景 B（缓存命中验证）**——同一会话连发两条简单消息（如「hi」「hello」）→ 在 DEBUG 日志（`.smcode/log/YYYY-MM-DD-HHMMSS.md`）的 receive 段观察 `cached_tokens`：首轮可能为 0（首次创建缓存）、次轮 `cached_tokens > 0`（端点支持前缀缓存时），证明稳定前缀（system + tools）被复用。端点不支持前缀缓存时 `cached_tokens` 恒 0，此时断言「字段被正确解析为 0、不报错」即可。（AC6/F3/F4）

- [ ] **场景 C（Plan Mode 主体沿用）**——`/plan` 后发一个需多步只读调研的任务（如「分析这个项目的入口文件」）→ 模型仅用只读工具（ReadFile/Glob/Grep）产出计划；首轮注入完整提醒（DEBUG 日志或历史可见「Plan mode is active」+ 5 阶段工作流）、第二轮注入精简提醒（「Plan mode still active」）、第六轮再次完整；`/do` 切回全工具并按 plan 文件执行。（AC9/F7）

- [ ] **场景 D（Reentry 补齐）**——`/plan` 调研几轮 → 写 plan 文件 → `/do` 退出 → Shift+Tab 切回 plan（plan 文件已存在）→ 历史里多一条「You have re-entered plan mode. Your previous plan file is at <path>. Review it and continue...」提醒；模型行为上继续编辑现有 plan 而非从头规划。若 plan 文件不存在（会话刚 /clear 未写过 plan），Shift+Tab 切回 plan 时不注入 Reentry（行为与 ch13 一致）。（AC9/F7）

- [ ] **场景 E（reminder 不被当用户输入）**——Plan Mode 下模型不复述、不直接回应 `<system-reminder>` 内容，而是按其约束行事（只读、5 阶段工作流）。证明 F6 元提示（systemSection 的 system-reminder 说明）生效。（AC8/F6）

- [ ] **场景 F（取消后可继续）**——Plan Mode 多轮调研中途按 Esc 取消 → 回空闲态、再发一条继续对话 → 模型正常响应、Anthropic 请求不返回 400（tool_call 与 tool 配对合法）。（AC11/N3）

- [ ] **场景 G（非 git 目录降级）**——在非 git 目录（如 `cd /tmp && node <smcode bin>`）启动 → 启动正常、`# Environment` 段不含 `Git branch` 行、`Is git repo: false`、对话可正常进行、不报错。（AC12/F2/N4）

- [ ] **场景 H（/clear 后环境重建）**——会话中 `/clear` → 重建 session → 问环境信息，模型仍能正确回答工作目录、平台、日期（证明 /clear 走 buildSystemPrompt 而非旧常量）。（AC4/F3）

- [ ] **场景 I（双重强化行为）**——观察模型在多次会话中对「读文件」任务：是否倾向直接调 ReadFile 而非 `cat`/`head`；对「编辑文件」任务：是否先调 ReadFile 再调 EditFile。定性观察遵守率（不要求量化）。（AC7/F5）

---

## 验收报告模板

```markdown
## 验收报告

### 通过（N/M）
- [x] 条目 1 — 证据：<命令输出或观察>
- [x] 条目 2 — 证据：...

### 未通过（如有）
- [ ] 条目 K — 预期：X，实际：Y，修复方案：...

### 端到端
- [x] 场景 A — 结果：<观察>
- [x] 场景 B — 结果：<DEBUG 日志片段>
...
```
