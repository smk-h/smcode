# AGENTS.md

> 给智能体（与人类）的项目指南。先读这一份，再动代码；不要每次都全量重读 `src/`。

## 这是什么项目

**smcode** (`@smai-kit/smcode`) —— 一个运行在终端的 AI 编码助手。

- **技术栈**：Node.js + TypeScript（ESM，ES2022，NodeNext）+ React（Ink 风格 TUI，依赖本地包 `@smai-kit/smink`）+ OpenAI SDK。
- **形态**：交互式终端 TUI，多轮流式对话 + 工具调用 + Agent ReAct 循环。
- **驱动方式**：按章节（`docs/ch01`..`docs/ch17`）逐步构建，每一章都是独立的 spec→plan→task→checklist 开发单元。
- **源代码托管**：CNB（cnb.cool）是 source of truth，push 到 main 时单向镜像到 GitHub（`github.com/smk-h/smcode`）。

## 快速命令

```bash
npm run build      # tsc -p tsconfig.json，产物到 out/
npm start          # node bin/smcode.js（运行 TUI）
npm test           # bun test（仅单测，无渲染测试）
npm run clean      # rimraf out
node bin/smcode.js --config path/to/config.yaml   # 指定配置
```

- 运行需要 `.smcode/config.yaml`（YAML，含 provider/model/apiKey 或 env 引用），见下方"配置"。
- **运行时是 Node（不是 Bun）**；只有单元测试用 Bun。

## 目录地图（只看该看的）

```
bin/smcode.js              入口转发：import main() from ../out/index.js
src/
├── index.tsx              main()：解析 --config → loadConfig → resolveProviderSelection → render(<App/>)
├── tui/                   ★ TUI 表现层（React/smink）
│   ├── app.tsx            组合根：拼装 app-hooks + 渲染组件
│   ├── app-hooks/         职责 Hook（useAgentRunner / useChatMessages / useCommandMenu / useKeyboardInput / useProviderModel / useTurnProgress / useMcp / useMcpPanel）
│   ├── components/        纯展示组件（消息气泡、输入框、状态、菜单等）
│   │   └── mcp/           ★ ch17 /mcp 交互面板（4 层级联 + 重连中转）
│   ├── constants/         图标/模式/Spinner/时序常量
│   ├── keybindings/       ★ 键绑定引擎（ch12，chord + context 优先级）
│   └── utils/             color / theme(Claude 暗色) / menu / types(DisplayMessage)
├── agent/                 ★ Agent ReAct 循环 + 事件流 + 工具批量执行器
├── commands/              ★ 斜杠命令系统（一命令一目录，懒加载）
├── config/                YAML 配置加载与 provider 选择（ch17：MCP server 记来源 + 禁用持久化）
├── conversation/          ConversationSession：喂给模型的消息历史 + 权限模式
├── debug/                 DEBUG=1 时的 markdown 会话日志
├── mcp/                   ★ MCP 客户端门面 + 连接管理器 + 工具包装器 + 面板共享类型
├── prompt/                ★ 系统提示工程化：按 priority 组装的 section 框架
├── provider/              LLM Provider 抽象（仅 OpenAI 兼容协议）
└── tools/                 ★ 7 个内置工具 + 注册中心（ch17：支持 unregister）
smink/                     @smai-kit/smink 源码仓库（TUI 运行时，通过 npm 安装到 node_modules，不直接引用）
claude-code/               Claude Code 反编译参考源码（设计蓝本，不构建）
docs/chXX/                 每章开发文档（user→spec→plan→task→checklist）
scripts/                   provider 调研脚本 + sync-force.mjs
tests/                     bun test，目录结构镜像 src/
out/                       tsc 产物（gitignored）
.smcode/                   运行时工件：config.yaml / log/ / plans/（均 gitignored）
```

**默认跳过，仅当用户明确要求参考时再读**：`claude-code/`（参考蓝本，体量巨大）、`smink/`（独立包，已发布到 npm）、`out/`（tsc 产物）、`node_modules/`。开发时按需查 `docs/chXX/`。

## 核心运行时契约（最重要的部分）

整条链路是一个 **事件流**，理解了它就理解了大半个项目：

```
bin/smcode.js → src/index.tsx main()
  → loadConfig(.smcode/config.yaml) → resolveProviderSelection
  → render(<KeybindingProvider><App/></KeybindingProvider>)

App (src/tui/app.tsx)
  ├─ useChatMessages(session)      → ChatMessagesApi：ref 持有可变 DisplayMessage[]，O(1) 精确更新
  ├─ useTurnProgress()             → 倒计时/Spinner/思考态
  ├─ useProviderModel(...)         → Provider 实例 + /providers、/models 菜单
  ├─ useMcp({registry, session, mcpServers})  → ch16/17：MCP 启动连接 + 概览（含三态 server）
  ├─ useMcpPanel({servers, manager, ...})     → ch17：/mcp 面板状态机 + 重连/禁用副作用
  ├─ useAgentRunner({provider, registry, chat, turn, session, ...})
  │     └─ for await (event of Agent.run(...))  ← ★ 在这里消费事件流
  ├─ useCommandMenu(...)           → 斜杠命令建议 + 分发（menu 型含 /providers、/models、/mcp）
  └─ useKeyboardInput(...)         → 9 个 keybinding 动作处理（isMenuOpen 含 mcpPanel）

Agent.run() (src/agent/agent.ts)  —— AsyncGenerator<AgentEvent>
  循环：maxIterations 守卫
    → 注入 plan-mode reminder（若在 plan 模式）
    → provider.stream(request)     ← OpenAIProvider：SSE → ChatStreamChunk
    → 逐 chunk 产出 stream_text / thinking_text / tool_use / usage 事件
    → session.addAssistantFull(...)
    → 无 tool_calls → loop_complete(end_turn)
    → 有 tool_calls → _executeTools()（有序批量：read 并行，write/command 串行）
                       → addToolResults()
                       → turn_complete
```

- **Agent 事件类型**定义在 `src/agent/events.ts`（`AgentEvent` 判别联合，含 `plan_exit_request`）。
- **显示历史 vs 模型历史分离**：`useChatMessages` 的 `DisplayMessage[]`（用户看到的）与 `ConversationSession` 的 `ConversationMessage[]`（喂模型的）是两套类型，session 是 source of truth。改其中一套时**不要**污染另一套。
- **工具执行不抛异常**：Tool / StreamingExecutor 永远 resolve，错误包成 `{output, isError}`。DebugLogger 吞掉所有错误。

## 模块职责速查

| 模块 | 职责 | 关键文件 |
|------|------|----------|
| `tui/app-hooks/` | 6 个职责 Hook：useAgentRunner、useChatMessages、useCommandMenu、useKeyboardInput、useProviderModel、useTurnProgress | 各 `.ts` |
| `tui/keybindings/` | 键绑定引擎：chord、context 优先级、Global 兜底、可见字符回退到 `chat:type`（处理 IME） | `KeybindingProvider.tsx`、`defaultBindings.ts`、`resolver.ts` |
| `tui/components/` | 纯展示：UserMessage / AssistantMessage / ToolBlock / InputBar / StatusIndicator / OverlayMenu / PlanApprovalDialog / ModeIndicator 等 | `*.tsx` |
| `agent/` | ReAct 循环；plan 模式只读拦截；`ExitPlanMode` 工具拦截（发 `plan_exit_request`，不执行） | `agent.ts`、`events.ts`、`streaming-executor.ts` |
| `commands/` | 斜杠命令；`type: local\|prompt\|menu`（menu 含 providers/models/mcp）；`local` 用 `load: () => import()` 懒加载 | `registry.ts`、`index.ts`、`<name>/index.ts` |
| `config/` | YAML 加载；支持 `providers[]` 数组与旧的单 provider 字段；`model` 可为字符串或"model 块"；MCP server 记来源 + 禁用持久化 | `loader.ts`、`resolver.ts`、`types.ts` |
| `conversation/` | 消息历史（不可变式重建）；权限模式状态机 `default→acceptEdits→plan` | `session.ts` |
| `mcp/` | MCP 客户端门面（stdio/http 连接）+ 连接管理器（三态 + reconnect/disable/enable）+ 工具包装器（deferred 注册）+ 面板共享类型 | `client.ts`、`manager.ts`、`tool-wrapper.ts`、`types.ts` |
| `prompt/` | 系统提示按 `priority` 排序组装的 section 框架；plan-mode 提醒模板 | `sections.ts`、`builder.ts`、`plan-mode.ts` |
| `provider/` | `Provider` 接口（`stream()` 返回 `AsyncIterable<ChatStreamChunk>`）；OpenAIProvider 处理 reasoning/thinking 归一化、cached_tokens 去重 | `openai.ts`、`types.ts`、`factory.ts` |
| `tools/` | 7 个工具：ReadFile/WriteFile/EditFile/Bash/Glob/Grep/ExitPlanMode；注册中心支持 unregister（ch17 禁用 MCP 用） | `registry.ts`、`types.ts`、`<name>.ts` |
| `debug/` | `DEBUG=1` 时写 `.smcode/log/YYYY-MM-DD-HHMMSS.md`；`debug=false` 时 logger 为 null，调用点全用 `?.` | `logger.ts` |

## 内置工具（src/tools/）

| 工具名 | category | 说明 |
|--------|----------|------|
| `ReadFile` | read | 带行号、offset/limit |
| `WriteFile` | write | 覆盖写 + mkdir -p |
| `EditFile` | write | 唯一匹配字符串替换（或 `replace_all`） |
| `Bash` | command | shell 执行；grep/diff/test 非零退出 ≠ 错误 |
| `Glob` | read | 递归遍历，mtime 倒序 |
| `Grep` | read | 行级正则（忽略大小写），`include` 过滤 |
| `ExitPlanMode` | read | **空操作桩**；Agent 拦截后发 `plan_exit_request` |

工具分类决定了执行方式：连续 `read` 并行，`write`/`command` 会先 flush 读批次再串行（保持模型给定顺序）。

## 斜杠命令（src/commands/）

每命令一目录，`index.ts` 默认导出一个 `SlashCommand` 字面量。三种类型：

- **`local`**（本地执行）：metadata 与实现分离，`load: () => import('./<name>.js')` 懒加载。例：`clear`、`help`、`status`、`plan`。
- **`prompt`**（注入提示词）：内联，不懒加载。例：`hello`、`review`。
- **`menu`**（打开菜单/面板）：内联。例：`providers`、`models`（走 OverlayMenu）、`mcp`（ch17 走独立 `useMcpPanel` + `components/mcp/` 四层面板）。

匹配链（6 级优先级）在 `registry.ts` 的 `generateCommandSuggestions()`：精确名 → 精确别名 → 名前缀 → 别名前缀 → 名包含 → 描述包含。

## 编码与约定（务必遵守）

- **ESM `.js` 导入**：所有相对导入必须带 `.js` 后缀（即便源码是 `.ts`），NodeNext 要求。类型用 `import type`。
- **文件头注释块**：每个源文件顶部是标准化中文块（Copyright / File name / Author / Date / Version / Description）。新建文件沿用。
- **命名**：工具文件 `read-file.ts`（kebab），工具类 `ReadFileTool`（Pascal，`name = 'ReadFile'`）；Hook `useXxx`；常量 `UPPER_SNAKE`。
- **注释密度**：中文、JSDoc 风格、相对密集——新代码请匹配周围文件的注释密度，不要写光秃秃的函数。
- **缩进/换行**：JS/TS/JSON/YAML 用 2 空格；LF 行尾；UTF-8；文件末尾留空行（见 `.editorconfig`）。
- **绝不硬编码密钥**：API key 只走 `.smcode/config.yaml` 或环境变量。
- **不破坏既有行为**：重构类章节通常带"G4: 行为不变"目标；新增能力做成非破坏式增量。

## 测试约定

- 框架：`bun test`（`import { describe, expect, it } from 'bun:test'`，部分文件用 `test`）。
- 目录 `tests/<area>/` 镜像 `src/`；`*.test.ts`。
- **无 mock 框架**：手写假实现（`FakeProvider implements Provider`）或用 `as unknown as` 替换私有字段；文件系统用真临时目录（`mkdtempSync`），不 mock fs。
- 测的是契约与纯函数（解析、状态机、精确更新证明），**不测 Ink 渲染**。
- 平台相关断言按 `process.platform` 条件跳过（如 win32 下的 grep）。

## 配置（.smcode/config.yaml，gitignored）

```yaml
# 示例结构（不要提交真实 key）
providers:
  - name: deepseek
    protocol: openai          # 目前仅支持 openai
    baseURL: https://api.deepseek.com
    apiKey: ${DEEPSEEK_API_KEY}
    model:                    # 字符串 或 model 块（产生可切换的 models[]）
      SMCODE_MODEL: deepseek-v4-flash
DEBUG: 1                      # 可选，开启会话日志
```

- `--config <path>` 覆盖默认路径 `.smcode/config.yaml`。
- 运行时工件目录：`.smcode/log/`（会话日志）、`.smcode/plans/<slug>.md`（plan 模式的计划文件）。

## 章节路线图（docs/）

| 章 | 主题 |
|----|------|
| ch01 | 交互式聊天 TUI：多轮流式、OpenAI 兼容 provider、YAML 配置、token 统计、thinking 显示 |
| ch02 | 多 Provider 配置与启动选择菜单 |
| ch03 | Claude Code 风格 TUI 视觉重做（欢迎页、消息气泡、处理状态指示） |
| ch04 | 工具系统：6 个核心工具 + 单轮工具循环 |
| ch05 | Agent Loop：ReAct 多轮自主循环、有序批量并发、可取消、迭代显示 |
| ch06 | 斜杠命令系统：`/` 菜单、6 级模糊匹配、local + prompt 类型 |
| ch07 | 运行时 Provider/Model 切换（/providers、/models），移除启动选择器 |
| ch08 | DEBUG 日志系统（按 chunk 写 JSON 到 .smcode/log） |
| ch09 | 架构重构：拆分 936 行的 god component app.tsx 为 6 个 Hook |
| ch10 | 命令目录化 + 懒加载（一命令一目录，对齐 Claude Code） |
| ch11 | TUI 职责归位：把 DEFAULT_SYSTEM_PROMPT / INITIAL_TOKEN_USAGE 等迁出 tui |
| ch12 | 键绑定引擎：chord、context 优先级、动作映射 |
| ch13 | Plan Mode 完整闭环：三态权限、Shift+Tab、ExitPlanMode、审批对话框 |
| ch14 | 系统提示工程化：按 priority 的 section 框架、环境信息注入、`<system-reminder>` 通道 |
| ch15 | 五层防御权限系统：dangerous 拦截、安全命令白名单、路径沙箱、会话/本地规则、模式矩阵 |
| ch16 | MCP 客户端：stdio/http 连接、工具包装器（deferred 注册）、启动连接管理 |
| ch17 | /mcp 交互式管理面板：四层级联（列表→详情→工具→详情）、重连、禁用持久化 |

每章遵循 spec 驱动流程：`user.md → spec.md → plan.md → task.md → checklist.md`（对应 `code-spec` skill）。开始一章前先读对应 `docs/chXX/`。

## 开发工作流

- **新功能/新章节**：用 `code-spec` skill 走 spec→plan→task→checklist，文档放 `docs/chXX/`。
- **提交规范**：用 Conventional Commits（`feat(chXX):` / `fix(chXX):` / `docs(chXX):` / `refactor(chXX):`），参考 git log 既有风格。
- **smink 调试**：不要 `npm install ../smink`（会双 react 实例）；用 `npm pack` 出 tgz 再装。
- **同步远端**：`npm run git-sync-force`（即 `scripts/sync-force.mjs`，硬重置到 `origin/<branch>`）。

## 跨切面注意事项

- 改 `agent/` 或 `events.ts` 时，注意 `useAgentRunner` 对每个事件的精确映射——这是热路径。
- 改系统提示时，走 `src/prompt/sections.ts` + `builder.ts` 的 section 框架，**不要**回退到 `default-prompt.ts`（ch14 已工程化）。
- plan 模式相关改动分散在三处：`session.ts`（状态机）、`agent.ts`（只读拦截 + ExitPlanMode 拦截）、`prompt/plan-mode.ts`（提醒模板）。三处要保持一致。
- `<system-reminder>` 注入约定：模式切换、plan 提醒、审批结果都以 user 角色、`<system-reminder>` 包裹注入；该机制在系统提示的 System section 里向模型解释。
- MCP 链路（ch16/ch17）涉及四处：`mcp/client.ts`（单 server 连接握手）、`mcp/manager.ts`（连接管理 + 三态 + reconnect/disable/enable）、`tui/app-hooks/use-mcp.ts`（启动连接 + 概览）、`tui/app-hooks/use-mcp-panel.ts`（/mcp 面板状态机）。连接层（client）不要耦合面板层（use-mcp-panel）。
- MCP server 状态分三态（connected/failed/disabled），定义在 `mcp/types.ts` 的 `McpServerStatus`。`MCPManager.connectAll` 保证失败隔离（N5）：任一 server 失败只标 failed，不中断后续。
- MCP server 配置来源（scope/configFilePath）由 `config/loader.ts` 的 `loadMcpServers` 回填，**不要**在 YAML 手写这两个字段；`disabled` 可 YAML 显式写。禁用持久化走 `setMcpServerDisabled`（js-yaml 往返，保留其它字段）。
- `/mcp` 命令是 `type: 'menu'`（非 local），面板渲染走 `useMcpPanel` + `components/mcp/` 组件树，**不**走 OverlayMenu。面板激活时 `useKeyboardInput.isMenuOpen()` 让位（加 `mcpPanelOpen` 判定）。
