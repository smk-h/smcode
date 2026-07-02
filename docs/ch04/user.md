# 我的初步想法

这一步的目标是给 smcode 装上**工具系统**，让它从一个「只能动嘴」的聊天机器人，变成「能干活」的 Coding Agent。

## 想要达到的效果

ch01–ch03 已经打通了「人 ↔ LLM」的对话闭环：多 Provider 切换、流式输出、思考过程展示、Claude Code 风格 TUI。但模型现在只能「说」，不能「做」——读不了文件、写不了代码、跑不了命令。

ch04 要做的事：用户提问后，模型能**自己判断该用哪个工具**（读文件 / 写文件 / 改文件 / 执行命令 / 找文件 / 搜代码），由 smcode 在本地执行，把结果**回灌**给模型，模型再据此给出最终答复。这一步是从「聊天助手」到「Agent」的关键一跃。

## 核心需求

- **六个核心工具**：读文件（带行号）、写文件（自动建父目录）、改文件（唯一匹配替换，可全量替换）、执行命令（超时保护）、按 glob 模式找文件、按内容搜代码。
- **单轮闭环**：模型请求工具 → 本地执行 → 结果回灌 → 模型给出最终答复 → 停。本章**不做连环调用 / Agent Loop**（留待下一章）。
- **TUI 工具行**：以 Claude Code 风格在对话区展示每次工具调用，如 `● ReadFile(path)`，执行中与结束（成功 / 失败）用不同标记区分，后面跟结果摘要。
- **错误结构化**：工具失败（文件不存在、命令超时、匹配不到等）不崩溃、不中断会话，而是把错误包成结果回灌给模型，让它自己调整。
- **结果体量受控**：大文件 / 长输出有上限或截断，不撑爆上下文或界面。

## 适配 smcode 现状（与参考文档的差异）

参考文档 [`参考.md`](./参考.md) 描述的是一个名为 MewCode 的项目，技术栈是 **bun + Ink 5 + 三协议（Anthropic / OpenAI Responses / OpenAI Compat）**。smcode 的现状不同，本章要在这些约束下实现同等能力：

| 维度 | 参考文档（MewCode） | smcode 现状 → 本章做法 |
|------|---------------------|------------------------|
| 运行时 | bun 直接执行 `.ts` | **Node.js + tsc 编译**（`bin/smcode.js` → `out/`），不依赖 bun 运行业务代码 |
| TUI 库 | Ink 5 | **@smai-kit/smink**（沿用 ch01–ch03） |
| Provider 协议 | Anthropic + OpenAI Responses + Compat 三种 | **仅 OpenAI 兼容**（Chat Completions），本章只让这一种协议支持 tool use |
| 会话类 | `ConversationManager` | **`ConversationSession`**（现有类，扩展 tool_use / tool_result） |
| 流块事件 | 9 种 | 现有 3 种（content / thinking / usage），本章扩展工具调用相关事件 |
| Glob 实现 | `Bun.Glob` | **无 bun 业务依赖**，用 Node `fs` 手写遍历（或轻量库） |
| 测试 | bun test | **引入 bun test**（系统已装 bun 1.3.14）做工具层 / Agent 单测 |

> 一句话：**能力照齐 MewCode，实现贴齐 smcode**。

## 技术约束

- 继续用 TypeScript / React / @smai-kit/smink，与 ch01–ch03 构建流程（`npm run build` = `tsc`）一致。
- Provider 层保持统一接口（`Provider.stream`），本章在其上扩展工具调用参数；不破坏现有 OpenAI 兼容对话。
- 工具调用必须流式解析（OpenAI Chat Completions 的 `delta.tool_calls` 分片要按 `index` 拼接）。
- 单轮收口：拿到工具结果并回灌后，只再生成一次最终答复即停；即使模型在最终答复阶段又想调用工具，本章也不再发起新一轮工具执行。
