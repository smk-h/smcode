# 第 11 章 TUI 职责归位重构 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 新建 | `src/conversation/prompts.ts` | `DEFAULT_SYSTEM_PROMPT`（F1） |
| 修改 | `src/provider/types.ts` | 追加 `INITIAL_TOKEN_USAGE`（F2） |
| 新建 | `src/tools/format.ts` | `formatArgs` + `ARGS_MAX_LENGTH`（F7） |
| 修改 | `src/tui/app.tsx` | session 实例化承接 + import 路径（F1/F3/F4） |
| 改名 | `src/tui/hooks/` → `src/tui/app-hooks/` | 整目录改名（F4） |
| 修改 | `src/tui/app-hooks/useChatMessages.ts` | 入参改 session、`replaceSession`（F3） |
| 修改 | `src/tui/app-hooks/useAgentRunner.ts` | import 路径（F2/F7） |
| 修改 | `src/tui/app-hooks/useTurnProgress.ts` | import 路径（F5） |
| 改名 | `src/tui/constants/app.ts` → `src/tui/constants/timing.ts` | 文件改名（F5） |
| 修改 | `src/tui/theme.ts` | 删 user/assistant 死字段（F6） |
| 修改 | `src/tui/ToolBlock.tsx` | 删 formatArgs（F7） |
| 修改 | `tests/tui/useChatMessages.test.ts` | import 路径（F4） |

---

## T1: 新建 conversation/prompts.ts（F1）

**文件：** `src/conversation/prompts.ts`
**依赖：** 无
**步骤：**
1. 创建文件，带项目统一文件头版权注释块（参考 `conversation/session.ts` 格式，`File name` 写 `conversation/prompts.ts`，`Description` 写 `默认系统提示词等对话语义常量`）
2. 从 `tui/constants/app.ts` 第 17-21 行复制 `DEFAULT_SYSTEM_PROMPT` 定义及其上方 JSDoc 注释（`/** 默认系统提示 */`），原样粘贴
3. 文件末尾留一个空行收尾

**验证：** `grep -n "DEFAULT_SYSTEM_PROMPT" src/conversation/prompts.ts` 命中一行 export

---

## T2: 追加 INITIAL_TOKEN_USAGE 到 provider/types.ts（F2）

**文件：** `src/provider/types.ts`
**依赖：** 无
**步骤：**
1. 找到 `TokenUsage` 接口定义（第 38 行起，到 `}` 结束，约第 45 行）
2. 在该接口的 `}` 之后、下一个顶层声明之前，插入空行 + 以下内容：
```typescript
/** Token 用量零值（会话起点、/clear 重置时复用） */
export const INITIAL_TOKEN_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
};
```
3. 保持文件头注释不动

**验证：** `grep -n "INITIAL_TOKEN_USAGE" src/provider/types.ts` 命中一行 export

---

## T3: 新建 tools/format.ts（F7）

**文件：** `src/tools/format.ts`
**依赖：** 无
**步骤：**
1. 创建文件，带统一文件头（`File name: tools/format.ts`，`Description: 工具调用参数 → 可读摘要的展示适配器`）
2. 从 `tui/ToolBlock.tsx` 第 41 行复制 `const ARGS_MAX_LENGTH = 80;`，改为 `export const ARGS_MAX_LENGTH = 80;`
3. 从 `tui/ToolBlock.tsx` 第 46-64 行复制 `formatArgs` 函数及其 JSDoc，原样粘贴（导出已是 `export`）
4. 复制 `tui/ToolBlock.tsx` 第 72-77 行的 `truncate` 函数（保持私有，不带 export），因为 `formatArgs` 内部调用 `truncate`——`tools/format.ts` 需自包含这个截断函数
5. 注意：`truncate` 在 ToolBlock.tsx 中也用于 output 渲染，**那里保留不删**；本文件内的 `truncate` 是独立副本

**验证：** `grep -n "formatArgs\|ARGS_MAX_LENGTH\|truncate" src/tools/format.ts` 命中 3 处

---

## T4: 改名 tui/hooks/ → tui/app-hooks/（F4）

**文件：** 整目录改名
**依赖：** 无（先改名，后续任务的 import 路径更新在各对应任务里）
**步骤：**
1. 执行 `git mv src/tui/hooks src/tui/app-hooks`
2. 确认目录已移动：`ls src/tui/app-hooks/` 应列出 6 个 .ts 文件
3. 确认旧目录已不存在：`ls src/tui/hooks/` 应报错（No such file）

**验证：** `ls src/tui/app-hooks/` 列出 useAgentRunner.ts / useChatMessages.ts / useCommandMenu.ts / useKeyboardInput.ts / useProviderModel.ts / useTurnProgress.ts

---

## T5: 改名 tui/constants/app.ts → tui/constants/timing.ts（F5）

**文件：** 文件改名
**依赖：** 无
**步骤：**
1. 执行 `git mv src/tui/constants/app.ts src/tui/constants/timing.ts`
2. 打开 `src/tui/constants/timing.ts`，把文件头注释的 `File name  : tui/constants/app.ts` 改为 `File name  : tui/constants/timing.ts`
3. 把文件头 `Description` 字段从 `应用层展示常量（归集自 app.tsx，供 hooks 复用）` 改为 `UI 时序常量（思考展示时长等）`

**验证：** `ls src/tui/constants/` 列出 figures.ts / spinner.ts / timing.ts；旧名 app.ts 不存在

---

## T6: 更新 useTurnProgress 的 import（F5 落地）

**文件：** `src/tui/app-hooks/useTurnProgress.ts`
**依赖：** T4（目录改名）、T5（timing 改名）
**步骤：**
1. 第 18 行：`import { THINKING_MIN_DISPLAY_MS } from '../constants/app.js';` 改为 `from '../constants/timing.js'`
2. 其余不动

**验证：** `grep -n "constants/" src/tui/app-hooks/useTurnProgress.ts` 命中 `timing.js` 而非 `app.js`

---

## T7: 修改 useChatMessages——session 上提（F3）

**文件：** `src/tui/app-hooks/useChatMessages.ts`
**依赖：** T4
**步骤：**
1. **第 18 行 import 改为 type-only：** `import { ConversationSession } from '../../conversation/session.js';` → `import type { ConversationSession } from '../../conversation/session.js';`（不再用于 `new`，仅类型标注）
2. **第 113 行接口方法改名：** `resetSession(systemPrompt: string): void;` → `replaceSession(session: ConversationSession): void;`，并更新其上方 JSDoc 为 `/** 替换当前会话实例（/clear 重建 session 后由组合层调用） */`
3. **第 121 行入参 JSDoc：** `@param initialSystemPrompt - 会话系统提示词` → `@param session - 由组合层实例化的会话`
4. **第 124 行函数签名：** `export function useChatMessages(initialSystemPrompt: string): ChatMessagesApi {` → `export function useChatMessages(session: ConversationSession): ChatMessagesApi {`
5. **第 136-138 行 sessionRef 初始化：** 把
```typescript
const sessionRef = useRef<ConversationSession>(
  new ConversationSession(initialSystemPrompt),
);
```
改为
```typescript
const sessionRef = useRef<ConversationSession>(session);
```
6. **第 298-301 行 resetSession 实现：** 把
```typescript
/** 重置会话历史（/clear 用：重建 session，调用方应先 clearMessages） */
const resetSession = useCallback((systemPrompt: string): void => {
  sessionRef.current = new ConversationSession(systemPrompt);
}, []);
```
改为
```typescript
/** 替换当前会话实例（组合层在 /clear 时传入新 session） */
const replaceSession = useCallback((session: ConversationSession): void => {
  sessionRef.current = session;
}, []);
```
7. **第 321 行 Api 组装：** `resetSession,` → `replaceSession,`

**验证：** `grep -n "resetSession\|initialSystemPrompt\|new ConversationSession" src/tui/app-hooks/useChatMessages.ts` 应零命中（无残留旧符号）；`grep -n "replaceSession" src/tui/app-hooks/useChatMessages.ts` 命中 3 处（接口 + 实现 + Api）

---

## T8: 更新 useAgentRunner 的 import（F2/F7 落地）

**文件：** `src/tui/app-hooks/useAgentRunner.ts`
**依赖：** T2（INITIAL_TOKEN_USAGE 在 provider）、T3（formatArgs 在 tools）、T4
**步骤：**
1. **第 21 行：** `import { formatArgs } from '../ToolBlock.js';` → `import { formatArgs } from '../../tools/format.js';`
2. **第 22 行：** `import { INITIAL_TOKEN_USAGE } from '../constants/app.js';` → `import { INITIAL_TOKEN_USAGE } from '../../provider/types.js';`
3. 第 19 行已有 `import type { Provider, TokenUsage } from '../../provider/types.js';`——把 `INITIAL_TOKEN_USAGE` 的 import 合并进去会破坏"值导入与类型导入分离"的既有风格，保持独立一行即可（`INITIAL_TOKEN_USAGE` 是值不是类型）

**验证：** `grep -n "from '\.\./\.\./tools/format\|from '\.\./\.\./provider/types" src/tui/app-hooks/useAgentRunner.ts` 命中 2 处；`grep -n "constants/app\|ToolBlock" src/tui/app-hooks/useAgentRunner.ts` 零命中

---

## T9: 删除 ToolBlock.tsx 的 formatArgs（F7 落地）

**文件：** `src/tui/ToolBlock.tsx`
**依赖：** T3（formatArgs 已搬到 tools/format.ts）
**步骤：**
1. **删除第 40-41 行：** `/** 参数摘要最大长度 */` 注释 + `const ARGS_MAX_LENGTH = 80;`（formatArgs 专用，已搬走）
2. **删除第 46-64 行：** `formatArgs` 函数及其上方整段 JSDoc（`/** 把工具调用参数对象格式化为单行摘要 ... */`）
3. **保留第 44 行 `OUTPUT_MAX_LENGTH`**（output 渲染仍需要）
4. **保留第 72-77 行 `truncate` 函数**（第 140 行 output 渲染仍调用它）
5. 检查删除后无悬空 import（`formatArgs` 删除后，ToolBlock.tsx 不再需要任何因它而引入的依赖）

**验证：** `grep -n "formatArgs\|ARGS_MAX_LENGTH" src/tui/ToolBlock.tsx` 零命中；`grep -n "truncate\|OUTPUT_MAX_LENGTH" src/tui/ToolBlock.tsx` 仍命中（保留项）

---

## T10: 删除 theme.ts 死字段（F6）

**文件：** `src/tui/theme.ts`
**依赖：** 无
**前置扫描结论：** 耦合复查阶段对 theme.ts 定义字段 vs 实际 `theme.X` 引用做了全量对照，确认 3 个字段零引用：`user`、`assistant`（注释自承"兼容旧引用"）、`statusText`（无注释但 `StatusIndicator` 用的是 `theme.primary`/`theme.dim` 而非它）。
**步骤：**
1. 删除 `/** 兼容旧引用：用户消息标签颜色（保留，避免破坏既有引用） */` + `user: 'ansi:green',`（原第 42-43 行）
2. 删除 `/** 兼容旧引用：助手消息标签颜色（保留，避免破坏既有引用） */` + `assistant: 'ansi:magenta',`（原第 44-45 行）
3. 删除 `/** 处理中状态行文本色 */` + `statusText: 'ansi:blueBright',`（原第 32-33 行）—— 复查发现 StatusIndicator 实际用 primary/dim，此字段从未被引用
4. 确认 `theme` 对象的 `as const` 收尾仍在；其余 14 个被引用字段不动

**验证：** `grep -nE "^\s+(user|assistant|statusText):" src/tui/theme.ts` 零命中；`grep -rn "theme\.statusText\|theme\.user[^M]\|theme\.assistant[^B]" src/` 零命中（确认无任何引用点受影响）

---

## T11: 修改 app.tsx——承接 session + import 路径（F1/F3/F4）

**文件：** `src/tui/app.tsx`
**依赖：** T1（prompts.ts）、T4（app-hooks）、T7（useChatMessages 新签名）
**步骤：**
1. **import 区调整（第 17-36 行附近）：**
   - 新增 `import { ConversationSession } from '../conversation/session.js';`
   - 新增 `import { DEFAULT_SYSTEM_PROMPT } from '../conversation/prompts.js';`
   - 删除 `import { DEFAULT_SYSTEM_PROMPT } from './constants/app.js';`（第 29 行）
   - 6 个 hook 的 import 路径：`./hooks/useXxx.js` → `./app-hooks/useXxx.js`（第 31-36 行）
2. **session 实例化（在 `const chat = useChatMessages(...)` 之前插入）：**
```typescript
// ─── 会话历史（喂给 Agent / 模型）───
const session = useMemo(
  () => new ConversationSession(DEFAULT_SYSTEM_PROMPT),
  [],
);
```
3. **第 72 行改 chat 初始化：** `const chat = useChatMessages(DEFAULT_SYSTEM_PROMPT);` → `const chat = useChatMessages(session);`
4. **第 117 行改 /clear 重置：** `resetSession: () => chat.resetSession(DEFAULT_SYSTEM_PROMPT),` → `resetSession: () => chat.replaceSession(new ConversationSession(DEFAULT_SYSTEM_PROMPT)),`
   - **关键耦合点说明（耦合复查确认）：** `/clear` 的完整调用链是 `commands/clear/clear.ts:21` 的 `ctx.resetSession()` → `CommandContext.resetSession` 字段（`commands/types.ts:79`）→ app.tsx 注入的实现。`CommandContext.resetSession` 这个**字段名是 commands 层的对外契约，不能改**——`clear.ts` 调的是 `ctx.resetSession()`，与 `ChatMessagesApi` 的方法名是两个独立的东西。因此 **`src/commands/clear/clear.ts` 和 `src/commands/types.ts` 均无需任何改动**，只在 app.tsx 这一处把方法体内部从 `chat.resetSession(prompt)` 改为 `chat.replaceSession(new ConversationSession(prompt))`
5. 确认 `useMemo` 已在 react import 中（第 14 行 `import React, { useContext, useMemo, useState } from 'react';`——已存在，无需新增）

**验证：** `grep -n "new ConversationSession" src/tui/app.tsx` 命中 2 处（useMemo + replaceSession）；`grep -n "from './app-hooks/" src/tui/app.tsx` 命中 6 处；`grep -n "constants/app" src/tui/app.tsx` 零命中；`grep -n "ctx.resetSession" src/commands/clear/clear.ts` 仍命中 1 处（commands 层契约不变）

---

## T12: 更新测试 import 路径（F4 落地）

**文件：** `tests/tui/useChatMessages.test.ts`
**依赖：** T4
**步骤：**
1. 第 19 行：`from '../../src/tui/hooks/useChatMessages.js';` → `from '../../src/tui/app-hooks/useChatMessages.js';`
2. 其余测试断言不动（spec N1：仅路径调整不改断言）

**验证：** `grep -n "app-hooks" tests/tui/useChatMessages.test.ts` 命中 1 处

---

## T13: 编译与测试验证（全章收尾）

**文件：** 无（验证任务）
**依赖：** T1~T12 全部完成
**步骤：**
1. 执行 `npm run build`（即 `tsc -p tsconfig.json`）
2. 若编译报错，根据报错定位悬空 import / 类型不匹配，回到对应任务修复
3. 编译通过后执行 `npm test`（即 `bun test`）
4. 确认 `tests/tui/useChatMessages.test.ts` 的 3 个纯函数测试全绿（F2 精准更新逻辑未受影响）
5. 确认 `tests/commands/` 的既有用例全绿（命令系统未受影响）
6. 确认 `tests/tools/` 的既有用例全绿
7. 确认 `tests/agent/` 的既有用例全绿

**验证：** `npm run build` exit 0；`npm test` 全部用例通过、零失败

---

## 执行顺序

```
T1 ─┐
T2 ─┼─（并行，互不依赖）────────────┐
T3 ─┘                                │
                                     │
T4（目录改名）─┬── T6（useTurnProgress import）
              ├── T7（useChatMessages session 上提）
              ├── T8（useAgentRunner import，依赖 T2+T3）
              └── T12（测试 import）
T5（timing 改名）── T6（同上，依赖 T5）
T9（ToolBlock 删 formatArgs，依赖 T3）
T10（theme 死字段，独立）
T11（app.tsx，依赖 T1+T4+T7）── T13（编译测试收尾）
```

推荐执行批次：
- **批次 1**（可并行）：T1、T2、T3、T5、T10
- **批次 2**（目录改名后）：T4
- **批次 3**（依赖批次 1+2）：T6、T7、T8、T9、T11、T12
- **批次 4**（收尾）：T13
