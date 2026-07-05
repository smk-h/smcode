# 系统提示工程化 Spec

## 背景

smcode 经过 ch01–ch13 的迭代，已具备完整的 Agent ReAct 循环、流式响应、保序分批工具执行、Plan Mode 闭环、键绑定引擎、DEBUG 日志等能力。但「**驱动模型干活的指令**」仍是原始形态：系统提示是 `default-prompt.ts` 里一段三行英文常量（`DEFAULT_SYSTEM_PROMPT`），把身份、工具用法、简洁性揉在一起，没有结构、没有优先级、没有环境感知；想加一类新指令只能往字符串里塞。

具体短板：

- **无结构**：全局指令是一整段散文，新增指令无处安放，改一处容易牵连整段。
- **无环境感知**：模型对当前工作目录、平台、Shell、是否 Git 仓库、当前日期、当前模型**一无所知**，只能靠用户每轮口述或工具探测，浪费轮次。
- **无优先级**：身份、安全约束、工具用法、输出风格混在一起，模型难以区分轻重。
- **关键约定遵守率不稳**：「优先用专用工具而非 Bash 拼凑」「编辑前必先读」这类约定，只在工具描述里出现一次，模型容易违反。
- **缓存浪费**：稳定不变的指令每轮与变化的历史混在同一 messages 序列里原样重发，端点前缀缓存难以稳定命中；用量里也没有缓存命中间隔字段可供验证。

本次（ch14）做**系统提示工程化**：把全局指令拆成按职责划分、按优先级拼装的模块；区分稳定与变化内容，让稳定指令走可缓存前缀、动态指令走补充消息通道；对关键约定在工具描述与系统提示模块两处双重强化；确认 `<system-reminder>` 补充消息注入机制承载运行时动态指令；解析 OpenAI 兼容端点的缓存命中间隔字段，验证策略是否真生效；为 plan-mode 补齐「重新进入」语义。这是 smcode 从「能干活」到「干得好」的一步。

## 目标

- G1：把全局指令按职责拆成若干模块，每个模块带名称、优先级、内容；装配时按优先级从高到低拼接成完整系统提示，模块间以空行分隔；新增一类指令只需挂载新模块，不改装配主逻辑。
- G2：收集运行环境信息（工作目录、平台/架构、Shell、是否 Git 仓库、Git 分支、当前模型、当前日期），作为系统提示的独立段落呈现；取不到的项自动省略。
- G3：区分稳定与变化内容——稳定的系统模块与工具定义归入可缓存前缀（置于 messages 首条 system 消息），环境信息虽每会话变化但在会话内稳定；运行时动态指令（Plan Mode 提醒等）走 `<system-reminder>` 补充消息通道，不污染缓存前缀。
- G4：对关键约定（优先用专用工具、编辑前必先读）在工具描述与系统提示模块两处明确表述，提高遵守率。
- G5：提供 `<system-reminder>` 包裹的补充消息注入形式：以用户角色追加到历史尾部，但用标签语义让模型理解这是系统补充上下文而非用户提问——不针对它直接回复。（注：smcode 的 `addSystemReminder` 已在 ch13 落地，本次确认其在新架构下的归属与一致性。）
- G6：规划模式提醒沿用 ch13 既有实现（按轮次注入完整/精简），本次不重写主体逻辑；仅补齐「重新进入 plan 模式」的提醒（参考 mewcode-typescript 的 `buildPlanModeReentryReminder`）。
- G7：从 OpenAI 兼容端点返回的用量中解析缓存命中间隔（`prompt_tokens_details.cached_tokens`），随用量对外暴露，供 DEBUG 日志打印验证缓存策略真实生效。
- G8：稳定块（系统提示 + 工具定义）跨轮、会话内多轮之间逐字节稳定，不混入任何随轮次/时间变化的成分，保证端点前缀缓存可命中。

## 功能需求

- **F1：模块化系统提示拼装**
  把全局指令按职责拆成模块，每个模块带名称、优先级、内容。装配时按优先级从高到低拼接成完整系统提示，模块间以空行分隔。固定模块按优先级排：**身份 → 系统约束 → 任务模式 → 动作执行 → 工具使用 → 语气风格 → 文本输出 → 环境信息**（共 8 个）。其后预留三个可选模块位置：**已激活 Skill、自定义指令、长期记忆**——本章这三个**不接入真实内容来源**，装配时内容为空则跳过、不留多余空行。新增一类指令只需定义新模块挂到对应优先级，不改装配主逻辑。

- **F2：环境信息构造与呈现**
  收集运行环境信息（工作目录、操作系统/平台、架构、Shell、是否 Git 仓库、Git 分支、当前模型、当前日期），构造成一段供模型感知环境的文本。环境信息作为系统提示的独立段落呈现，按行罗列各项；非 Git 仓库或某项取不到时，对应行自动省略而非留空。

- **F3：稳定内容走可缓存前缀（OpenAI 兼容协议适配）**
  稳定不变的内容（拼装好的系统模块 + 工具定义）置于请求 messages 序列首条 `role: system` 消息，置于全部对话历史之前——形成稳定前缀，自动受益于 OpenAI 兼容端点的前缀缓存。会话内 systemPrompt 跨轮逐字节一致（不含随轮次变化的成分），保证缓存可命中。变化内容（每轮新增的补充消息、本轮新工具结果）作为后续 user/tool 消息追加，不污染稳定前缀。
  > 注：smcode 当前仅有 OpenAI 兼容协议，不引入 Anthropic 三层 ephemeral 断点机制（无对应协议层）；该机制作为未来协议扩展的预留位在「不做的事」中标注。

- **F4：缓存命中字段解析**
  从大模型响应用量中解析缓存命中间隔字段——OpenAI 兼容端点的 `usage.prompt_tokens_details.cached_tokens`（命中复用的 token 数），随用量一并对外暴露，供 DEBUG 日志打印验证缓存是否真生效。字段缺失时按零处理，不抛错、不中断本轮；为避免与原始 prompt token 双计，从 `prompt_tokens` 中扣除已命中部分（`anchor = prompt - cached + completion`）。

- **F5：关键约定双重强化**
  对模型最易违反的关键约定（「有专用工具时绝不用通用命令拼凑」「编辑文件前必先读取」），在**工具描述**与**系统提示模块**两处都明确表述。通用命令工具（Bash）的描述里列出常见误用与对应的专用工具替代关系；文件编辑工具（EditFile）的描述里强制「编辑前必先读」。

- **F6：补充消息注入机制（system-reminder）**
  提供一种带特殊标签（形如 `<system-reminder>`）的补充消息注入形式：构造请求时把补充指令注入**消息通道**，以用户角色追加到历史尾部，但用标签语义让模型理解这是系统补充上下文而非用户提问——不针对它直接回复。此类消息每轮动态构造（如 Plan Mode 提醒）。机制沿用 ch13 已落地的 `ConversationSession.addSystemReminder`，本章确认其在新架构下的归属与一致性，不重写。
  > 注：本章 plan-mode 提醒不拼入系统提示模块（保持系统提示稳定），继续走 addSystemReminder 通道。

- **F7：规划模式按轮次注入（沿用 ch13 主体 + 补齐 Reentry）**
  规划模式提醒沿用 ch13 既有实现：`buildPlanModeReminder(planPath, isExists, iteration)` 按轮次切换完整/精简，首轮完整、之后每 `REMINDER_INTERVAL=5` 轮重复完整、其余精简；agent 每轮 `addSystemReminder` 注入；进入/退出/拒绝/acceptEdits 的提醒也走同一通道。本章**不重写** plan-mode 主体逻辑。
  新增补齐：参考 mewcode-typescript，实现 `buildPlanModeReentryReminder(planPath, planFileExists)`——用户经 Shift+Tab 重新进入 plan 模式时，若 plan 文件已存在，注入一条「You have re-entered plan mode. Your previous plan file is at <path>. Review it and continue from where you left off...」提醒；plan 文件不存在时返回空串不注入。此提醒只在「重新进入」这一离散事件触发时注入一次，不影响 agent 每轮的注入频率。

- **F8：跨会话确定性**
  系统提示装配纯函数化：同一 `EnvironmentContext + BuildOptions` 输入，跨调用结果逐字节相等；不依赖 `Date.now()`、不依赖随机源、不依赖全局可变状态。保证可缓存前缀在会话内多轮、多次重启会话的同一环境输入下都稳定。

## 非功能需求

- **N1：缓存确定性**——可缓存块（系统提示 system 消息 + 工具定义）在跨轮、会话内多轮之间**逐字节稳定**：模块装配顺序固定、工具顺序固定、装配函数纯依赖入参（无 `Date.now`、无随机源、无全局可变状态），同一环境输入跨调用结果严格相等。否则端点前缀缓存永不命中，本章核心目标落空。

- **N2：不破坏 ch04–ch13 行为**——Agent ReAct 多轮循环、流式收集（content/thinking/tool_call/usage）、保序分批并发执行、用户取消（abortSignal）、连续未知工具检测、迭代上限、历史角色合法、自动压缩预留位、Plan Mode 闭环（进入/退出/审批/工具拦截）、键绑定引擎、DEBUG 日志等既有能力**不退化**。系统提示重构与消息注入是叠加，不改这些既有路径的语义；现有测试全部通过。

- **N3：历史合法性**——每轮动态注入的补充消息（`<system-reminder>` 包裹的 user 消息）拼进请求后，消息序列仍**角色交替合法**（连续同角色按需合并）、**工具调用与结果配对不破坏**，不致请求返回 400；补充消息不写入持久对话历史的中间态错位。沿用 ch13 既有 `addSystemReminder` 的 user 消息路径。

- **N4：环境采集不阻塞、可降级**——环境信息采集（含可能外调 shell 的 git 状态探测）**快速且有界**，只在会话初始化时调用一次，不阻塞界面、不显著拖慢请求发起；任一项取不到（非 Git 目录、git 不可用、shell 标识缺失）时降级（留空/省略该项），不中断会话、不抛错。

- **N5：密钥与敏感信息不泄漏**——沿用既有约定，对话区与任何输出均不出现 api_key；环境信息构造**不带入密钥或敏感环境变量**，仅读必要的 Shell 标识、平台、架构等无敏感字段；DEBUG 日志记录请求体时已脱敏（baseUrl 不含 apiKey）。

- **N6：缓存字段解析健壮**——大模型或兼容端点未返回缓存字段（`prompt_tokens_details` 缺失或 `cached_tokens` 不存在）时按零处理，不抛错、不因缺字段中断本轮或会话；`?? 0` 兜底。

- **N7：代码规范**——遵循项目既有约定：ESM（`"type": "module"`）、import 显式带 `.js` 后缀、`tsc --noEmit` 类型检查通过、文件头版权注释块、`bun test` 测试通过。

- **N8：可扩展性**——新增一类系统提示模块或一类补充消息提醒时，改动局部：不触及装配主逻辑（`PromptBuilder.build`），不改协议适配层对外签名的语义稳定性。

## 不做的事

- **Anthropic 协议层与三层 ephemeral 断点**——smcode 当前仅有 OpenAI 兼容协议（`src/provider/openai.ts`），不引入 Anthropic SDK、不实现 `cache_control: { type: "ephemeral" }` 的 system/tools/末条 user 三层断点。缓存仅靠 OpenAI 兼容端点的前缀缓存（自动）+ `prompt_tokens_details.cached_tokens` 字段验证。Anthropic 适配作为未来协议扩展预留。

- **项目指令文件加载**——「自定义指令」为预留空槽（`BuildOptions.customInstructions`），本章不从项目级指令文件（如 `AGENTS.md`、`.smcode/instructions.md`）读取内容，留待后续章节。

- **自动记忆 / 长期记忆作为系统提示模块**——「长期记忆」槽位预留（`BuildOptions.memorySection`），本章即便接入也只走补充消息通道注入，不进系统提示模块，且不做记忆写入与召回。

- **真实 MCP / Skill 接入**——「已激活 Skill」为预留空槽（`BuildOptions.skillSection`），不接入真实 MCP 工具/资源/Skill SOP。

- **Plan Mode 主体重写**——ch13 已完整实现 plan-mode.ts（提醒模板、iteration 切换、进入/退出/拒绝/acceptEdits 提醒）、agent 每轮注入、TUI 审批闭环。本章**不重写** plan-mode 主体逻辑，仅补齐 Reentry 提醒这一处。

- **mewcode-typescript 模板内容照搬**——mewcode-typescript 的完整版 plan-mode 模板引用了 Agent（explore/plan 子 agent）、AskUserQuestion、TeamCreate、ToolSearch 等 smcode 当前未实现的工具，本章**不照搬**这些工具引用，避免让模型调用不存在的工具。

- **自动化评估 / 评测框架**——本章只做缓存字段解析验证 + 一组典型场景人工对比的定性评估，不建评测流水线。

- **历史增量缓存 / 多断点**——OpenAI 兼容端点靠前缀自动缓存，不手动对历史中间断点做处理；只保证 system 前缀 + 工具定义稳定。

- **缓存 TTL / 配置化**——TTL 用端点默认值、断点位置由前缀位置隐式决定，本章不通过配置调整。

- **状态栏展示缓存命中**——缓存信息只走 DEBUG 日志输出，不进 TUI 状态栏。

- **提示词运行时热加载 / 外部模板文件**——模块内容内置于代码（TS 字符串字面量），不做外部模板文件、不做热加载。

- **子 agent / teammate 场景**——smcode 当前无 `spawn.ts`/`teammate.ts`，本章不为不存在的子 agent 通路做适配。

- **多模态、流式工具结果**——沿用既有架构，不做。

## 验收标准

- **AC1：模块化装配**——系统提示由按优先级排列的 8 个固定模块（Identity=0 → System=10 → DoingTasks=20 → ExecutingActions=30 → UsingTools=40 → ToneStyle=50 → TextOutput=60 → Environment=70）拼成，模块间以空行分隔。新增一个模块只需 `builder.add({...})` 挂载、不改 `PromptBuilder.build` 主逻辑。（F1）

- **AC2：可选空槽**——`buildSystemPrompt(env)`（无 opts）输出不含 Skills / CustomInstructions / Memory 段、无连续空行；传入 `opts.skillSection` / `opts.customInstructions` / `opts.memorySection` 之一才出现对应段，按 priority=90/95/100 排在固定模块之后。（F1）

- **AC3：环境信息呈现**——`environmentSection(env)` 在系统提示尾部输出独立环境段，行项含工作目录、平台/架构、Shell、是否 Git 仓库、当前日期；Git 仓库下额外含 Git 分支行；model 非空时含模型行。非 Git 目录或某项取不到时对应行自动省略。（F2）

- **AC4：稳定前缀**——`buildSystemPrompt(env)` 的输出经 `new ConversationSession(systemPrompt)` 后，`getMessagesForModel()` 首条为 `role: system` 消息，内容为装配好的系统提示，置于全部对话历史之前；同一会话多轮请求中该 system 消息逐字节不变。（F3/N1）

- **AC5：缓存确定性**——连续两次 `buildSystemPrompt(sameEnv)` 字符串严格相等（`===`）；装配函数纯依赖入参，无 `Date.now`/无随机源/无全局可变状态。两次调用结果可观察一致。（F3/F8/N1）

- **AC6：缓存命中字段解析**——`TokenUsage` 扩展含 `cachedTokens` 字段；OpenAI 兼容端点返回 `usage.prompt_tokens_details.cached_tokens` 时填入，缺失时为 `0` 且不报错；DEBUG 日志的 receive 段打印该字段供验证；`promptTokens` 已扣除 `cachedTokens` 避免双计。（F4/N6）

- **AC7：双重强化**——`usingToolsSection().content`（priority=40）含关键约定表述（优先用专用工具、编辑前必先读 + ReadFile/EditFile/WriteFile/Glob/Grep 对应表）；`BASH_DESCRIPTION` 含「Do NOT use cat/head/tail/sed/echo to read or edit files — use ReadFile/WriteFile/EditFile instead」；`EDIT_FILE_DESCRIPTION` 含「Read the file first (with ReadFile) to get the exact text before editing」。两处文本均出现。（F5）

- **AC8：补充消息注入**——`addSystemReminder("X")` 后 `getMessages()` 末条 role=user、content === `<system-reminder>\nX\n</system-reminder>`；模型不复述/不直接回应 `<system-reminder>` 内容，而是按其约束行事。（F6/N3）

- **AC9：Plan Mode 主体沿用 + Reentry 补齐**——进入 `/plan` 后，agent 每轮注入 plan-mode reminder（ch13 既有路径），与新的结构化系统提示并存；首轮注入完整提醒、第 6 轮重复完整、其余精简（沿用 ch13 测试 `tests/prompt/plan-mode.test.ts`、`tests/agent/agent-plan-mode.test.ts`）。新增 `buildPlanModeReentryReminder(path, exists)`：exists=true 返回含「re-entered plan mode」与 plan 路径的文本，exists=false 返回空串；Shift+Tab 重新进入 plan 时在 plan 文件存在的情况下注入该提醒。本章不重写 plan-mode 主体，相关既有测试继续通过。（F7）

- **AC10：不破坏既有**——Agent 多轮连环、用户取消（abortSignal）、连续未知工具检测、迭代上限、Plan Mode 闭环、键绑定、DEBUG 日志等 ch04–ch13 关键行为仍成立；`bun test` 全部通过。（N2）

- **AC11：历史合法**——注入 `<system-reminder>` user 消息后请求不返回 400；Plan Mode 多轮 + 中途取消后再发一条仍可继续（assistant tool_call 与 tool 结果配对合法）。（N3）

- **AC12：环境采集降级**——在非 git 目录或 git 不可用时，`detectEnvironment` catch 分支生效，`isGitRepo=false / gitBranch=""`，函数返回正常 EnvironmentContext 不抛、不阻塞界面、请求正常发起。（F2/N4）

- **AC13：代码规范**——`tsc --noEmit` 无错误；所有 import 在 TS 源码中带 `.js` 后缀；文件头含版权注释块；对话区、环境段、DEBUG 日志均不出现 api_key 明文；`detectEnvironment` 不读取 `OPENAI_API_KEY` 等敏感环境变量。（N5/N7）
