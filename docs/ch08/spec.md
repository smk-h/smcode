# DEBUG 日志系统 Spec

## 背景

smcode 是一个流式 CLI agent，用户消息经 `App.sendMessage → Agent.run（ReAct 多轮循环）→ Provider.stream（OpenAI 兼容协议）` 完成请求与回复。当前请求与响应过程对用户完全透明（不可见），一旦出现模型行为异常、协议兼容问题（如思考字段命名差异）、请求体构造错误等情况，**事后无法复盘**——没有完整的请求体和逐 chunk 响应可供排查。

需要一个 DEBUG 日志系统：当 `.smcode/config.yaml` 顶层 `DEBUG` 字段为 `1` 时，把每一次 API 请求的完整发送数据（含请求链接与模型名）与流式响应的每个 chunk 完整记录到 `.smcode/log/` 下的 Markdown 文件中。

## 目标

- 提供事后可读的、覆盖「请求→流式响应」全链路的调试日志。
- 日志粒度精确到**单个流式 chunk**，并带 chunk 计数，能还原模型分块输出的真实过程。
- 覆盖 ReAct 多轮：一次用户消息触发的多轮请求/响应全部记录，按迭代号区分。
- 控制文件膨胀：ReAct 多轮中 messages 会累积历史，采用「首轮完整 + 后续仅增量」策略，避免大量重复内容。
- 记录斜杠命令的执行事件（与用户消息、API 请求/响应并列），便于复盘命令触发的行为。
- DEBUG 关闭时零开销、零文件，对正常运行完全无感。

## 功能需求

- F1：DEBUG 开关解析
  - `.smcode/config.yaml` 顶层支持 `DEBUG` 字段；当 `DEBUG: 1` 时开启日志记录，其它值或缺失时关闭。
  - DEBUG 是**全局应用级**开关（与 `providers` 同级），影响整个会话，不区分 Provider。
  - 缺失该字段时按关闭处理，应用照常运行。

- F2：会话级日志文件
  - 当 DEBUG 开启时，应用启动即创建一个 `.smcode/log/YYYY-MM-DD-HHMMSS.md` 文件（时间戳取**会话启动时刻**）。
  - 该文件在**整个会话期间持续追加**，会话内所有用户消息与对应的请求/响应都写入此文件。
  - 启动时确保 `.smcode/log/` 目录存在（不存在则创建）。
  - 文件首部写入一个会话标题（如会话开始时间），便于人工查阅。
  - DEBUG 关闭时不创建任何文件与目录。

- F3：用户消息分隔记录
  - 每条**普通文本**用户输入消息在日志文件中以一个二级标题 `## 用户输入的消息` 起始，后接消息正文。
  - 该标题下随后记录本次用户消息触发的所有 API 请求/响应（一个或多个，对应 ReAct 多轮）。
  - 多条用户消息在同一文件中按发生顺序累积。

- F3b：斜杠命令记录
  - 每条斜杠命令（不论类型：local / prompt / menu）在日志文件中以一个二级标题 `## 命令: /xxx` 起始（xxx 为命令名，如 `## 命令: /clear`），后接命令的原始输入文本（含参数，如 `/read a.txt`）。
  - 不同类型命令在该标题下记录的内容不同：
    - **local 类**（如 `/clear`、`/help`、`/status`）：仅记命令被执行这一事件；标题下正文标注命令类型为 `local`，不涉及 API 请求。
    - **menu 类**（如 `/providers`、`/models`）：标题下正文标注命令类型为 `menu`；菜单最终选中项（若有）一并记录（如 `selected: deepseek`）；菜单取消则标注 `cancelled`。不涉及 API 请求。
    - **prompt 类**（如 `/review`）：命令标题下**直接含其触发的 API 请求/响应**（与 F3 普通文本消息同一套 send/receive 记录规则），**不再**额外起 `## 用户输入的消息` 标题——避免双标题重复。标题下正文标注命令类型为 `prompt`，并附注入的 prompt 文本摘要。

- F4：每次 API 请求记录（发送侧）
  - 每次 `Provider.stream` 调用都记录一个发送条目，含：
    - 请求的链接（base_url，来自配置；不含 apiKey）
    - 模型名称（model）
    - **send json**：完整的请求体（即实际发给 API 的 JSON 对象：model / messages / stream / stream_options / tools 等），美化缩进输出。
  - 多轮场景下，每次发送条目标注**迭代编号**（如第 1 轮、第 2 轮），区分同一用户消息触发的多次请求。
  - **messages 字段增量策略**：ReAct 多轮中 messages 会累积全部历史，逐字记录会产生大量重复。采用以下策略：
    - 首轮（迭代 1）的 send json 中，`messages` 字段**完整展开**全部消息条目。
    - 后续迭代（迭代 2+）的 send json 中，`messages` 字段**仅记录相比上一轮新增的消息条目**（即上一轮请求之后追加进历史的消息：上一轮的 assistant 回合 + 工具结果 + 本轮无），并在原 messages 位置标注「同上一轮共 N 条，本轮新增 M 条」。
    - 增量仅针对 `messages` 字段；`model`、`stream`、`stream_options`、`tools` 等其它字段每轮照常完整记录。

- F5：流式响应逐 chunk 记录（接收侧）
  - 每次 `Provider.stream` 的流式响应中，**每一个到达的 SSE chunk** 都记录其完整 JSON。
  - chunk 按**到达顺序计数**（chunk1、chunk2、…），以子标题形式标注。
  - 一次完整回复内体现 chunk 计数总数（如「chunk count: N」）。
  - 流式中途被用户取消（abort）时，已到达的 chunk 仍如实记录，并标注本次回复被中断。

- F6：日志格式（对齐需求示例）
  - 文件为 Markdown，按以下结构组织（每次 API 请求一次 send/receive 配对）：

    ```
    ## 用户输入的消息
    <消息正文>

    ### [迭代 1] send json
    - link: <base_url>
    - model: <model>
    ```json
    <完整请求体 JSON，messages 完整展开>
    ```

    ### [迭代 1] receive json
    #### chunk1
    ```json
    <chunk JSON>
    ```
    #### chunk2
    ```json
    <chunk JSON>
    ```
    ...
    #### chunk count: N

    ### [迭代 2] send json
    - link: <base_url>
    - model: <model>
    - messages: 同上一轮共 K 条，本轮新增 M 条（见下方）
    ```json
    <请求体 JSON，messages 仅含本轮新增条目；其余字段完整>
    ```

    ### [迭代 2] receive json
    #### chunk1
    ```json
    <chunk JSON>
    ```
    ...
    #### chunk count: N
    ```

  - 流式中断时在该回复末尾追加中断标注（如 `> ⚠ interrupted`）。

## 非功能需求

- N1：性能影响
  - DEBUG 关闭时，日志路径相关代码不执行任何 I/O、不构造任何字符串、不开任何文件句柄——对正常会话零开销。
  - DEBUG 开启时，文件写入采用**追加写**（每个记录项写入即 flush），不一次性缓存整轮；避免大响应耗尽内存。

- N2：向后兼容
  - 现有无 `DEBUG` 字段的 `config.yaml` 必须继续正常工作（按关闭处理），不报错、不改变现有对话/工具/命令行为。
  - 现有 `loadConfig` 的解析逻辑不应因新增 `DEBUG` 字段而拒绝任何合法配置。

- N3：不泄漏敏感信息
  - 日志中**不写入 `api_key`**；send json 记录的是请求体对象（不含密钥，密钥在 SDK client 构造时注入 header），base_url 仅记录配置中的链接。
  - 日志文件路径固定在 `.smcode/log/` 下，不写入项目其它位置。

- N4：错误隔离
  - 日志写入失败（磁盘满、权限不足等）**不得中断主对话流程**：捕获异常后静默忽略，或仅在 stderr 输出一行警告，对话继续。
  - 日志系统自身的异常绝不让 Provider.stream 或 Agent.run 抛错。

- N5：编码规范
  - 新增代码遵循项目既有 TypeScript 风格：文件头版权注释块、JSDoc 注释、`import type` 用法、`.js` 后缀的相对导入等。
  - 不引入新的运行时依赖（仅用 Node 内置 `fs`/`path` 及已有依赖）。

- N6：日志文件可读性
  - JSON 一律美化缩进（2 空格）输出，便于人工阅读。
  - 文件以 UTF-8 编码写入，换行使用平台默认或统一 `\n`。

## 不做的事

- **不记录工具调用执行过程本身**（工具名、参数、返回值、耗时）。本章只记「模型 API 请求/响应」这一层；工具调用结果作为消息内容会自然出现在下一轮的 send json 的 messages 里，但不单独为工具执行建日志条目。
- **不在日志里写 api_key 或鉴权 header**。
- **不做日志轮转 / 文件大小上限 / 自动清理**。会话级文件可大可小，超长回复产生的文件由用户自行管理。
- **不做运行时开关切换**（如 `/debug on|off` 斜杠命令）。DEBUG 仅由 config.yaml 顶层字段决定，读取时机为应用启动；运行中改 config 不热加载。
- **不记录非流式请求**（本项目当前只有流式路径，不存在非流式分支；若未来新增非流式，日志策略另行设计）。
- **不修改 Provider 协议层的行为语义**（stream 仍按现状产出 content/thinking/tool_call/usage chunk；日志只是「旁路记录」原始 SSE chunk，不改变对 Agent 暴露的 ChatStreamChunk 流）。
- **不把日志能力暴露成斜杠命令或 TUI 入口**（无 `/log`、无界面切换）。日志纯后台行为。
- **不记录会话启动之外的运行时元事件**——本章 F3b 例外：仅记录「斜杠命令被执行」这一事件（命令名/类型/选中项），其余元事件（如内部状态变更）不记。
- **不并发写多个日志文件**：一个会话始终对应一个文件，所有写入串行追加到同一文件。

## 验收标准

- AC1（F1 开关解析）：`config.yaml` 顶层设置 `DEBUG: 1` 时，应用启动后正常进入主界面，行为与未设 DEBUG 时一致（对话、工具、命令均正常）。

- AC2（F1 关闭默认）：`config.yaml` 不含 `DEBUG` 字段或值为 `0`/非 `1` 时，`.smcode/log/` 目录下不产生任何文件，对话行为与现状完全一致。

- AC3（F2 会话文件创建）：DEBUG=1 启动应用后，`.smcode/log/` 目录下出现一个 `YYYY-MM-DD-HHMMSS.md` 文件，文件名时间戳与启动时刻一致；目录原本不存在时被自动创建。

- AC4（F3 用户消息分隔）：发送一条**普通文本**用户消息后，日志文件中出现一个 `## 用户输入的消息` 二级标题，其下紧接消息正文；发送第二条后出现第二个该标题（同文件累积）。

- AC4b（F3b 斜杠命令记录·local）：执行 `/clear` 等 local 类命令后，日志出现 `## 命令: /clear` 标题，正文标注命令类型为 `local`；该标题下不出现 send/receive 段（无 API 请求）。

- AC4c（F3b 斜杠命令记录·menu）：执行 `/providers` 并选中某项后，日志出现 `## 命令: /providers` 标题，正文标注命令类型为 `menu` 并记录 `selected: <名称>`；菜单按 Esc 取消时标注 `cancelled`。

- AC4d（F3b 斜杠命令记录·prompt）：执行 `/review` 等 prompt 类命令后，日志出现 `## 命令: /review` 标题，正文标注命令类型为 `prompt`；该标题下**直接含**触发的 send/receive 段（迭代1、迭代2…），且**不额外出现** `## 用户输入的消息` 标题（避免双标题）。

- AC5（F4 发送侧完整）：日志中每次请求的 send json 条目包含：`link`（base_url）、`model`（模型名）、美化缩进的完整请求体 JSON（含 model/stream/stream_options，有工具时含 tools）；**不出现 api_key**。

- AC6（F5 逐 chunk + 计数）：日志中 receive json 部分按 chunk 到达顺序列出 `chunk1`、`chunk2`…，每个 chunk 为完整 JSON；回复末尾有 chunk 总数（如「chunk count: N」），N 与实际列出的 chunk 数一致。

- AC7（F4/F5 多轮迭代）：触发工具调用的对话（如让 agent 读一个文件）后，日志在同一 `## 用户输入的消息` 下出现**多个**带迭代编号的 send/receive 配对（迭代 1、迭代 2…），数量与实际 ReAct 轮数一致。

- AC8（F4 messages 增量）：在多轮对话的日志中，迭代 1 的 send json 中 `messages` 字段完整展开全部消息条目；迭代 2+ 的 send json 中 `messages` 仅含相比上一轮新增的消息条目，并标注「同上一轮共 N 条，本轮新增 M 条」；新增条目数 M 与「上一轮 assistant 回合 + 工具结果」的实际条数一致。

- AC9（F5 中断标注）：在流式回复过程中按 Esc/Ctrl+C 中断，日志中该次 receive 的已到达 chunk 仍被记录，末尾出现中断标注（如 `> ⚠ interrupted`）。

- AC10（N4 错误隔离）：当日志目录不可写（如手动设为只读）时，发送消息仍能正常完成对话，应用不崩溃（日志写入失败被静默吞掉或仅 stderr 警告）。

- AC11（端到端）：从 `DEBUG: 1` 启动 → 发送「读取某文件内容」类消息触发一次工具调用 → 回复完成后，打开 `.smcode/log/` 下当次会话文件，能看到：用户消息正文、至少两组 send json（含 link/model/请求体，迭代 2 的 messages 为增量）、对应的多组 receive json（每组含逐 chunk JSON 与计数），全程无 api_key 泄漏。

- AC12（F3b 端到端·命令与消息混合）：DEBUG=1 下先执行一条 local 命令（如 `/clear`）、再执行一条 prompt 命令（如 `/review`）、最后发一条普通文本消息，日志文件中三类标题按发生顺序累积：`## 命令: /clear`（local，无 send/receive）→ `## 命令: /review`（prompt，含 send/receive）→ `## 用户输入的消息`（含 send/receive）；三类标题各司其职，无重复标题。
