# DEBUG 日志系统 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为。验证方式写在括号内。
> 与 spec.md 的验收标准 AC1–AC11 一一对照。

## 实现完整性

- [ ] **AC1（F1 开关解析·开启）** config.yaml 顶层设 `DEBUG: 1`，应用正常启动进入主界面（验证：`npm run dev` 或打包后 `node bin/...`，观察到主界面渲染，无报错退出）

- [ ] **AC2（F1 关闭默认）** config.yaml 不含 DEBUG 字段（或 `DEBUG: 0`），`.smcode/log/` 目录下不产生任何文件（验证：启动前清空/确认无该目录，启动并发一条消息后 `ls .smcode/log/` 无输出或目录不存在）

- [ ] **AC3（F2 会话文件创建）** DEBUG=1 启动后，`.smcode/log/` 下出现 `YYYY-MM-DD-HHMMSS.md` 文件（验证：启动后 `ls .smcode/log/*.md`，文件名时间戳与启动时刻一致；目录原本不存在时被自动创建——可先 `rm -rf .smcode/log` 再启动验证）

- [ ] **AC4（F3 用户消息分隔）** 发送一条**普通文本**用户消息后，日志文件中出现 `## 用户输入的消息` 二级标题 + 消息正文（验证：`cat .smcode/log/*.md | grep -A2 "用户输入的消息"`，能看到标题与正文）；发送第二条后出现第二个该标题（验证：`grep -c "用户输入的消息" .smcode/log/*.md` 返回 2）

- [ ] **AC4b（F3b 斜杠命令·local）** 执行 `/clear` 后，日志出现 `## 命令: /clear` 标题，正文标注 `type: \`local\``（验证：`grep -A3 "命令: /clear" .smcode/log/*.md`，能看到 type 行）；该标题下不出现 `### [迭代` send/receive 段（验证：标题段下方无 send json）

- [ ] **AC4c（F3b 斜杠命令·menu）** 执行 `/providers` 选中某项后，日志出现 `## 命令: /providers` 标题，标注 `type: \`menu\`` 并含 `- selected: \`<名称>\``（验证：`grep -A4 "命令: /providers" .smcode/log/*.md`）；菜单 Esc 取消时含 `- cancelled`（验证：取消一次后 grep 到 cancelled）

- [ ] **AC4d（F3b 斜杠命令·prompt）** 执行 `/review` 后，日志出现 `## 命令: /review` 标题，标注 `type: \`prompt\``，该标题下**直接含** `### [迭代 1] send json` 等段（验证：`grep -A6 "命令: /review"` 看到 send json）；且该标题段范围内**不出现** `## 用户输入的消息`（验证：命令标题与下一个二级标题之间无「用户输入的消息」——避免双标题）

- [ ] **AC5（F4 发送侧完整）** 日志中每次 send json 条目含 link（base_url）、model、美化缩进的请求体 JSON（含 model/stream/stream_options，有工具时含 tools）（验证：打开日志文件人工核对 send json 段）；**全文件无 `api_key`/`sk-` 字样**（验证：`grep -i "api_key\|sk-" .smcode/log/*.md` 无输出）

- [ ] **AC6（F5 逐 chunk + 计数）** 日志 receive json 部分按到达顺序列出 `chunk1`、`chunk2`…，每个为完整 JSON（验证：人工核对每个 `#### chunkN` 下有 ```json 块）；回复末尾有 `#### chunk count: N`，且 N 与实际 chunk 条数一致（验证：数一下 `#### chunk` 出现次数，与 count 值比对）

- [ ] **AC7（F4/F5 多轮迭代）** 触发工具调用的对话后，日志在同一用户消息下出现多个带迭代号的 send/receive 配对（验证：发「读取某文件内容」类消息，`grep "迭代" .smcode/log/*.md` 出现「迭代 1」「迭代 2」，数量与 ReAct 轮数一致）

- [ ] **AC8（F4 messages 增量·会话级）** 会话首次记录的 send json 中 messages 完整展开；之后所有记录（含新用户消息的迭代1）messages 仅含增量条目并标注「同上次共 K 条，本轮新增 M 条」（验证：日志文件中第 1 个 send json 的 messages 数组条目数 = 当时历史长度；第 2 个起 messages 数组条目数 = 新增条目数，且上方有「同上次共…本轮新增…」标注行；新增 M = 上一轮 assistant 回合 + 工具结果条数）

- [ ] **AC9（F5 中断标注）** 流式回复中按 Esc/Ctrl+C 中断后，日志该次 receive 的已到达 chunk 仍被记录，末尾出现 `> ⚠ interrupted`（验证：DEBUG=1 启动 → 发消息触发流式 → 流式中按 Esc → 查日志，该 receive 段末尾有 interrupted 标注，且中断前到达的 chunk 已记录）

- [ ] **AC10（N4 错误隔离）** 日志目录不可写时，对话仍能正常完成（验证：`chmod -w .smcode/log` 或 Windows 设只读后发消息，对话正常返回；应用不崩溃、不抛未捕获异常。注意：本项验证后恢复目录可写权限）

## 集成

- [ ] Provider 接口扩展未破坏现有行为：ChatStreamChunk 加 `raw?` 后，Agent 的 switch 分支处理 content/thinking/tool_call/usage 与改动前一致（验证：DEBUG=0 跑一次普通对话，回复内容/思考/工具调用渲染正常）

- [ ] Provider 新增只读属性可被访问：`OpenAIProvider` 实例的 `.baseUrl`/`.model`/`.protocol` 均有值（验证：DEBUG=1 跑一次对话，日志 send json 的 link/model 行有正确值）

- [ ] Agent 注入 logger 为 null（DEBUG=0）时所有 `?.` 调用短路，零副作用（验证：DEBUG=0 跑一次带工具调用的对话，行为与改动前完全一致）

- [ ] sendMessage 新增 `logTitle` 可选参数默认 'user'，未传参的现有调用方行为不变（验证：DEBUG=0 时所有触发 sendMessage 的路径——普通文本、prompt 命令——回复内容与改动前一致；DEBUG=1 时仅 prompt 命令走 'none'，其余走 'user'）

- [ ] 三类斜杠命令在 DEBUG=0 时行为不变（命令本身的功能不受日志影响）（验证：DEBUG=0 下 /clear 仍清屏、/providers 仍弹菜单、/review 仍触发回复）

- [ ] 所有改动文件遵循项目既有 TypeScript 风格：文件头版权注释块、JSDoc、`import type`、`.js` 后缀相对导入、私有成员 `_camelCase`（验证：人工抽查新增/修改文件）

## 编译与测试

- [ ] 项目编译无错误（验证：`npx tsc --noEmit` 退出码 0）

- [ ] 无未使用变量/参数（验证：`npx tsc --noEmit` 在 noUnusedLocals/noUnusedParameters 下无警告）

- [ ] 代码符合 plan.md 声明的 ts-lang-spec 规范要求（验证：lint 通过或人工检查命名/风格/注释——文件头版权块、JSDoc、命名约定）

## 端到端场景

- [ ] **AC11（端到端·完整链路）** DEBUG=1 启动 → 发「读取某文件内容」（如 `读 README.md 第一行`）触发一次工具调用 → 回复完成后，打开当次会话 `.md` 文件，能看到：① 用户消息正文 ② 至少两组 `### [迭代 N] send json`（含 link/model/请求体，迭代 2 的 messages 为增量且有标注）③ 对应的 `### [迭代 N] receive json`（每组含逐 chunk JSON 与 `chunk count: N`）④ 全程无 api_key 泄漏

- [ ] **AC12（F3b 端到端·命令与消息混合）** DEBUG=1 下依次执行：`/clear`（local）→ `/review`（prompt）→ 发一条普通文本消息，日志中三类标题按发生顺序累积：`## 命令: /clear`（local，无 send/receive）→ `## 命令: /review`（prompt，含 send/receive）→ `## 用户输入的消息`（含 send/receive）；三类标题各司其职，无重复标题（验证：`grep "^## " .smcode/log/*.md` 按顺序看到三个不同标题）

- [ ] **边界场景：纯文本对话** DEBUG=1 发一条无需工具的普通问题（如「你好」），日志出现一组 send/receive 配对（仅迭代 1，无工具调用，无后续迭代）（验证：`grep -c "迭代" .smcode/log/*.md` = 1）

- [ ] **边界场景：连续多轮用户消息** DEBUG=1 连续发两条消息，日志文件中出现两个 `## 用户输入的消息` 标题，且第二条消息的迭代1 send json 的 messages 也是增量（验证会话级基线持续，非按用户消息重置）

- [ ] **边界场景：menu 命令取消** DEBUG=1 执行 `/providers` 后按 Esc 取消，日志 `## 命令: /providers` 标题下含 `- cancelled`，无 selected 行，无 send/receive 段（验证：grep cancelled 命中，该段无 send json）
