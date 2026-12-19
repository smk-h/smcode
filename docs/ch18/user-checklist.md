<!-- more -->

> 本文档面向手动测试者。按顺序执行以下场景，每个场景列出**操作步骤**、**预期结果**、**验证方式**。
>
> 测试前请确保已执行 `npm run build`。

## 一、 准备

### 1. 构建与配置检查

```bash
# 1. 确保已构建最新代码
npm run build

# 2. 确保配置文件就绪（含可用的 provider + apiKey）
cat .smcode/config.yaml

# 3. 清理旧会话（可选，确保干净环境）
rm -rf .smcode/sessions/
```

### 2. 启动命令说明

本章新增 `--resume` 参数，支持以下启动方式：

| 命令 | 含义 |
|------|------|
| `npm start` | 启动新会话（默认行为） |
| `npm start -- <id>` | 启动并恢复指定会话（推荐，裸位置参数） |
| `npm start -- <id前缀>` | 启动并恢复会话（前缀匹配，需唯一） |
| `node bin/smcode.js --resume <id>` | 直接用 node 启动并恢复（`--resume` 形式） |

【**注意**】npm v7+ 会把 `--resume` 当作自身配置项剥离，因此 `npm start -- --resume <id>` **不可用**。请用裸位置参数 `npm start -- <id>`，或直接用 `node bin/smcode.js --resume <id>`。

## 二、 落盘与恢复测试

### 1. 正常对话实时落盘

**目的**：验证每条消息在完成时即写入 `.smcode/sessions/` 下的 JSONL 文件。

#### 1.1 步骤

1. 启动 smcode：
   ```bash
   npm start
   ```
2. 在 TUI 中输入并发送：
   ```
   你好，简单介绍一下你自己
   ```
3. 等待助手回复完成。
4. 再发送一条触发工具调用的消息：
   ```
   读一下 package.json
   ```
5. 等待工具执行 + 助手回复完成。
6. 不退出 TUI，另开一个终端窗口，检查文件：
   ```bash
   ls .smcode/sessions/
   ```
   记下文件名中的 `<sessionId>`（形如 `lr1abc-3f9d2e.jsonl`）。
   ```bash
   cat .smcode/sessions/<sessionId>.jsonl
   ```

#### 1.2 预期

- `.smcode/sessions/` 目录存在，内有一个 `<sessionId>.jsonl` 文件和一个 `<sessionId>.meta.json` 文件。
- JSONL 文件中每行是一条合法 JSON，按时间顺序包含：
  - `{"kind":"user","content":"你好，简单介绍一下你自己",...}`
  - `{"kind":"assistant","content":"...助手回复...",...}`
  - `{"kind":"user","content":"读一下 package.json",...}`
  - `{"kind":"assistant","content":"","toolCalls":[{"id":"...","name":"ReadFile",...}],...}`
  - `{"kind":"tool","content":"","toolResults":[{"toolCallId":"...","content":"...package.json 内容...",...}],...}`
  - `{"kind":"assistant","content":"...助手对文件的分析...",...}`

#### 1.3 验证

- `wc -l .smcode/sessions/<sessionId>.jsonl` 行数与对话轮次匹配（至少 6 行）。
- 每行能被 `JSON.parse` 正确解析（无损坏行）。
- `.meta.json` 文件含 `sessionId`、`startedAt`、`provider`、`model` 四个字段。

### 2. 启动恢复（--resume / 裸 id）

**目的**：验证退出后用 `--resume` 重启能恢复完整对话历史。

#### 2.1 步骤

1. 完成场景 1 后，在 TUI 中按 `Ctrl+C` 或输入 `/clear` 后退出进程。
2. 用场景 1 记下的 `<sessionId>` 重启：
   ```bash
   npm start -- <sessionId>
   ```
3. 观察 TUI 显示的内容。
4. 在恢复的对话中继续发送：
   ```
   再读一下 tsconfig.json
   ```
5. 等待回复完成，另开终端检查文件：
   ```bash
   wc -l .smcode/sessions/<sessionId>.jsonl
   ```

#### 2.2 预期

- TUI 启动后显示之前的全部对话历史（用户消息 + 助手消息 + 工具块），无空白。
- 继续对话后，新消息**追加**到同一个 `<sessionId>.jsonl` 文件末尾。
- 文件行数比场景 1 结束时增加了（新增了 user + assistant + 可能的 tool 行）。
- 已有的旧行内容不变（未被覆盖或修改）。

#### 2.3 验证

- TUI 中可见场景 1 的 "你好" 和 "读一下 package.json" 消息。
- `diff` 对比：恢复前的文件内容仍是恢复后文件的前 N 行。

### 3. 前缀匹配

**目的**：验证 `--resume` 支持会话 id 前缀输入。

#### 3.1 步骤

1. 确认 `.smcode/sessions/` 下有至少一个会话文件，记下完整 id 的前 4~6 个字符。
2. 用前缀启动：
   ```bash
   npm start -- <前缀>
   ```

#### 3.2 预期

- 前缀唯一匹配时，恢复成功，行为与场景 2 一致。
- 前缀匹配多个会话时，启动报错退出，提示类似：`未找到会话 <前缀>`。
- 前缀无匹配时，同样报错退出。

#### 3.3 验证

- 控制台输出错误信息，进程退出码非 0，不进入 TUI 界面。

### 4. 无效 id 报错退出

**目的**：验证无效会话 id 不会静默进入空白会话，而是明确报错。

#### 4.1 步骤

1. 执行：
   ```bash
   npm start -- nonexistent
   ```
2. 观察终端输出。
3. 检查退出码：
   ```bash
   echo $?
   ```

#### 4.2 预期

- 控制台输出：`启动失败: 未找到会话 nonexistent，用 /sessions 查看历史会话列表`
- 进程退出码为 1。
- 不进入 TUI 界面。

### 5. 默认启动创建新会话

**目的**：验证不带 `--resume` 时总是创建新会话（不自动恢复历史）。

#### 5.1 步骤

1. 确认 `.smcode/sessions/` 下已有会话文件。
2. 普通启动（不带 `--resume`）：
   ```bash
   npm start
   ```
3. 发送一条消息：
   ```
   测试新会话
   ```
4. 另开终端检查：
   ```bash
   ls -lt .smcode/sessions/
   ```

#### 5.2 预期

- TUI 启动后是**空白**对话（不显示任何历史消息）。
- `.smcode/sessions/` 下新增一个**新的** `<新id>.jsonl` 文件（与旧文件 id 不同）。
- 旧会话文件不受影响。

#### 5.3 验证

- `ls -lt` 最新文件的时间戳是刚才创建的。
- TUI 中无历史消息显示。

## 三、 命令测试

### 1. /sessions 列出历史会话

**目的**：验证 `/sessions` 命令正确列出所有会话。

#### 1.1 步骤

1. 确认 `.smcode/sessions/` 下有 2~3 个会话文件（通过前面场景积累）。
2. 启动 smcode（`npm start`）。
3. 在 TUI 中输入：
   ```
   /sessions
   ```

#### 1.2 预期

- TUI 显示一条助手消息，内容为会话列表，格式类似：
  ```
  历史会话（按最近排序）：
  1. lr1abc-3f9d…  2026-07-11 22:30:00  deepseek/deepseek-v4  (6 条)
  2. k9x2yz-1a2b…  2026-07-11 22:00:00  deepseek/deepseek-v4  (2 条)
  ```
- 每条含：序号、截断 id、时间、provider/model、消息条数。
- 按 mtime 倒序排列（最近在最上面）。
- 不触发任何 LLM 请求（瞬时返回）。

#### 1.3 验证

- 也可以用别名 `/history` 达到同样效果。

### 2. /resume 运行时切换会话

**目的**：验证在运行中用 `/resume` 命令切换到另一个会话。

#### 2.1 步骤

1. 启动 smcode（`npm start`），先发一条消息创建当前会话。
2. 输入 `/sessions` 查看列表，记下另一个会话的 id（前 12 字符即可）。
3. 输入：
   ```
   /resume <另一个会话的id或前缀>
   ```

#### 2.2 预期

- TUI 显示一条提示消息：`已恢复会话 <截断id>…，共 N 条消息`
- 屏幕上的对话内容被**替换**为目标会话的历史消息（当前会话的消息消失）。
- 继续发送消息时，新内容追加到目标会话的文件（而非当前会话）。

#### 2.3 验证

- 另开终端：`ls -lt .smcode/sessions/`，目标会话文件的 mtime 更新。
- `/resume` 不带 id 时显示用法提示：`用法: /resume <id>`。
- `/resume <不存在的id>` 时显示：`未找到会话 ...`。

### 3. /new 新建空白会话

**目的**：验证 `/new` 命令清空当前对话并开始新会话。

#### 3.1 步骤

1. 在有对话历史的状态下输入：
   ```
   /new
   ```

#### 3.2 预期

- TUI 显示提示：`已开始新会话`
- 屏幕对话内容清空（回到空白状态）。
- 后续消息写入一个**新的**会话文件。

#### 3.3 验证

- 发一条测试消息后，`ls .smcode/sessions/` 多了一个新文件。
- `/sessions` 列表新增一条。

### 4. /clear 行为不变

**目的**：验证 `/clear`（既有命令）行为未被 ch18 破坏。

#### 4.1 步骤

1. 在有对话历史的状态下输入：
   ```
   /clear
   ```
   或用别名：
   ```
   /cls
   ```

#### 4.2 预期

- 屏幕对话内容清空（与 ch18 之前行为一致）。
- **不**新建会话文件（后续消息仍写入当前会话 id 的文件）。

#### 4.3 验证

- `/clear` 后 `ls .smcode/sessions/` 文件数不增加。
- `/clear` 后发一条消息，`wc -l` 当前的 `<sessionId>.jsonl` 行数增加（追加到同一文件）。

## 四、 边界与集成测试

### 1. 损坏行跳过恢复

**目的**：验证 JSONL 文件中间有损坏行时，恢复不崩溃且跳过损坏行。

#### 1.1 步骤

1. 先正常对话积累一个会话文件，记下 `<sessionId>`。
2. 退出 smcode。
3. 手动编辑会话文件，在中间插入一行损坏 JSON：
   ```bash
   # 找到文件路径
   ls .smcode/sessions/
   # 用编辑器打开，在中间任意位置插入一行：
   {this is broken json
   ```
   或用命令：
   ```bash
   echo '{this is broken json' >> .smcode/sessions/<sessionId>.jsonl
   # 再补一行正常的，测试"损坏行后面的合法行也能恢复"
   echo '{"kind":"user","content":"after-corruption"}' >> .smcode/sessions/<sessionId>.jsonl
   ```
4. 启动恢复：
   ```bash
   npm start -- <sessionId>
   ```

#### 1.2 预期

- TUI 正常启动，不崩溃。
- 损坏行被跳过，损坏行之前和之后的消息正常恢复。
- TUI 显示提示消息含 `跳过 1 行损坏`（如果插入了 1 行损坏）。

#### 1.3 验证

- 损坏行之前的历史消息可见。
- 损坏行之后的 `after-corruption` 消息也可见。

### 2. 工具配对完整性

**目的**：验证含工具调用的对话恢复后，工具调用与结果配对不被破坏。

#### 2.1 步骤

1. 启动 smcode，对话并触发工具调用（如 "读一下 package.json"）。
2. 等待完整响应结束。
3. 退出进程。
4. 用 `--resume` 恢复同一会话。
5. 在恢复后的对话中再次触发工具调用（如 "读一下 tsconfig.json"）。

#### 2.2 预期

- 恢复后 TUI 显示之前的工具块。
- 继续对话时模型正常工作，**不报** `tool call id mismatch` 或类似错误。
- 新一轮工具调用正常执行并返回结果。

#### 2.3 验证

- 对话无中断、无异常报错。
- 如果开启了 `DEBUG: 1`，检查 `.smcode/log/` 下的会话日志，确认 `getMessagesForModel()` 产出的消息序列中 assistant 的 `tool_calls` 与 tool 消息的 `tool_call_id` 一一对应。

### 3. provider/model 切换刷新元信息

**目的**：验证切换 model 后，`/sessions` 列表反映最新值。

#### 3.1 前提

配置文件中有多个可切换的 model（`models` 字段）。

#### 3.2 步骤

1. 启动 smcode，正常对话一两轮。
2. 用 `/models` 命令切换到另一个 model。
3. 输入 `/sessions`。

#### 3.3 预期

- `/sessions` 列表中当前会话的 model 显示为**切换后的新值**。

#### 3.4 验证

- 对比切换前后 `/sessions` 的输出，model 字段已变化。
- `cat .smcode/sessions/<sessionId>.meta.json` 中 `model` 字段为新值。

## 五、 速查表

| 场景 | 命令 | 核心验证点 |
|------|------|-----------|
| 实时落盘 | `npm start` → 对话 | `.jsonl` 文件出现且每行合法 |
| 恢复 | `npm start -- <id>` | TUI 恢复历史 + 追加到同一文件 |
| 前缀匹配 | `npm start -- <前缀>` | 唯一则恢复，多匹配则报错 |
| 无效 id | `npm start -- nonexistent` | 报错退出码 1 |
| 默认新会话 | `npm start` | 空白启动 + 新文件 |
| 列表 | `/sessions` | 列表含 id/时间/model/条数 |
| 运行时切换 | `/resume <id>` | 替换展示 + 切换写入目标 |
| 新建 | `/new` | 清空 + 新文件 |
| 清空不变 | `/clear` | 清空但不新建文件 |
| 损坏行 | 手动破坏 + `/resume` | 跳过损坏不崩溃 |
| 工具配对 | 恢复后再调工具 | 无 mismatch 报错 |
| 切 model | `/models` → `/sessions` | 列表 model 字段更新 |

## 六、 文件位置速查

| 路径 | 内容 |
|------|------|
| `.smcode/sessions/<id>.jsonl` | 会话消息（每行一条 JSON，append-only） |
| `.smcode/sessions/<id>.meta.json` | 会话元信息（id/时间/provider/model） |
| `.smcode/log/` | DEBUG 日志（与 sessions 独立，人可读 Markdown） |
| `.smcode/config.yaml` | 运行配置（provider/model/apiKey） |

## 七、 常见问题

### 1. 为什么用 npm start -- <id> 而不是 npm start -- --resume <id>

npm v7+ 会把 `--resume` 当作 npm 自身的配置项剥离掉，导致脚本收不到。用裸位置参数 `npm start -- <id>` 可以绕过这个问题。直接用 `node bin/smcode.js --resume <id>` 也行，此时 `--resume` 形式正常生效。

### 2. .smcode/sessions/ 下的文件会自动清理吗

不会。ch18 不做自动清理，文件随使用累积，由用户手动删除。

### 3. 落盘失败会怎样

落盘失败（如磁盘满、权限不足）会被静默吞掉，不中断对话。但该消息可能未持久化，下次恢复时看不到。可用 `/sessions` 检查会话文件是否正常。

### 4. /clear 和 /new 有什么区别

`/clear` 清空展示消息但**不新建会话文件**（后续消息仍追加到当前会话）；`/new` 清空展示**并新建会话文件**（生成新 id，旧文件保留）。

---
*本文档由 markdowncli 技能辅助生成*
