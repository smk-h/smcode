# 第 12 章 Keybinding 引擎 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为。keybinding 引擎是基础设施重构，验收以"解析正确 + chord 状态机 + 迁移后行为零退化"为主线。

## 实现完整性

### 引擎核心（F1~F5）

- [ ] **AC1（F1）parser 解析正确**：`parseKeystroke('ctrl+c')` → `{ key:'c', ctrl:true, shift:false, alt:false }`；`shift+tab` / `esc`→escape / `return`→enter / `up` / `backspace` 各别名解析正确；`control`/`opt`/`meta`/`option` 修饰符别名生效；大写不敏感（验证：`tests/keybindings/parser.test.ts` 全绿）
- [ ] **AC1a formatKeystroke 反向格式化**：`formatKeystroke({ key:'c', ctrl:true, ... })` → `'ctrl+c'`（验证：`tests/keybindings/parser.test.ts`）
- [ ] **AC2（F2）match 匹配正确**：Ink 的 `{ctrl:true}`+input='c' 匹配 `ctrl+c`；`{shift:true,tab:true}` 匹配 `shift+tab`；`{meta:true}`+input='x' 匹配 `alt+x`（alt 比对 meta）；方向键/escape/return/tab/backspace 各自匹配；修饰符不匹配时返回 false（验证：`tests/keybindings/match.test.ts` 全绿）
- [ ] **AC3（F3）chord 状态机**：两段 chord（如测试用 `ctrl+x ctrl+k`）→ 第一段返回 `chord_started`、第二段返回 `match`；第一段后按其他键返回 `chord_cancelled`；chord 前缀检测（同时有单键与 chord 时优先等待）（验证：`tests/keybindings/resolver.test.ts` chord 组全绿）
- [ ] **AC3a context 优先级**：同按键在不同 context 有不同绑定时，按 contexts 数组顺序（激活在前、Global 兜底）匹配；last-wins（验证：`tests/keybindings/resolver.test.ts` context 组全绿）
- [ ] **AC4（F4）绑定表完整**：`DEFAULT_BINDINGS` 含 Global（ctrl+c→app:interrupt）与 Chat（escape/ctrl+o/tab/up/down/enter/backspace 共 7 个）两个 context（验证：`tests/keybindings/defaultBindings.test.ts` 全绿）
- [ ] **AC5（F5）Provider + hook 可用**：`KeybindingProvider` 包裹 App 根节点；`useKeybinding(action, handler)` 注册的 handler 能被对应按键触发（验证：`grep -n "KeybindingProvider" src/index.tsx` 命中 + T13 手动走查）
- [ ] **AC5a contexts 列表含 'Chat'（陷阱 1 防护）**：Provider 的 useInput 回调里 `contexts` 必须是 `[...activeContextsRef.current, 'Chat', 'Global']`——遗漏 'Chat' 会导致所有 Chat handler 被过滤、按键完全无反应（验证：`grep -n "'Chat', 'Global'" src/tui/keybindings/KeybindingProvider.tsx` 命中）
- [ ] **AC5b handler 用转发器注册（陷阱 2 防护）**：useKeybinding 的 entry.handler 必须是 `(input, key) => handlerRef.current(input, key)` 转发器，不可直接存 handlerRef.current 快照（验证：审查 useKeybinding 的 entry 构造代码）

### 迁移完整性（F6）

- [ ] **AC6（F6）useKeyboardInput 零硬编码分支**：内部不再有 `if (key.xxx)` 按键判断，全部走 useKeybinding 注册（验证：`grep -nE "key\.(ctrl|escape|tab|return|upArrow|downArrow|backspace)" src/tui/app-hooks/useKeyboardInput.ts` 零命中）
- [ ] **AC6a 8 个 action 全注册**：app:interrupt / chat:cancel / chat:toggleVerbose / chat:complete / chat:navigateUp / chat:navigateDown / chat:submit / chat:backspace / chat:type 共 9 个 useKeybinding 调用（验证：`grep -c "useKeybinding" src/tui/app-hooks/useKeyboardInput.ts` ≥ 9）

## 集成

- [ ] **AC14 Provider 挂载正确**：index.tsx 的 render 内 App 外层包 KeybindingProvider（验证：`grep -n "KeybindingProvider" src/index.tsx` 命中 import + JSX 包裹）
- [ ] **AC15 chat:type 兜底正确**：普通可见字符（非 ctrl/meta、长度 1）触发 chat:type handler，handler 收到单字符 input（验证：T13 手动走查——输入字符能追加到输入框）
- [ ] **AC16 OverlayMenu 让出保留**：菜单打开时各 handler 的 menuOpen() 守卫生效，按键交给 OverlayMenu 自身处理（验证：T13 手动走查——打开 /providers 菜单后 ↑↓ 控制菜单而非命令建议）

## 编译与测试

- [ ] **AC7（N1）编译通过**：`npm run build` exit 0，无 TypeScript 报错（验证：构建输出）
- [ ] **AC7a 既有用例回归全绿**：`npm test` 既有全部用例通过——tests/agent/、tests/commands/、tests/tools/、tests/tui/、tests/config/ 零失败（验证：测试输出全绿）
- [ ] **AC7b 新增单测全绿**：tests/keybindings/ 下 4 个测试文件全部通过（验证：测试输出含 keybindings 组且全绿）
- [ ] **AC7c 类型严格**：ParsedKeystroke / ResolveResult / KeybindingBlock 等类型完整导出，无 any（验证：`grep -rn "any" src/tui/keybindings/` 零命中或仅注释）

## 端到端场景（手动走查）

- [ ] **AC8（AC8）发消息**：输入文本 + Enter → 消息发送、模型流式回复（验证：人工走查）
- [ ] **AC8a 中断**：流式态按 Ctrl+C 或 Esc → 中断当前循环、回空闲态（验证：人工走查）
- **AC8b 退出**：空闲态按 Ctrl+C → 退出程序（验证：人工走查）
- [ ] **AC8c 切换 verbose**：Ctrl+O → 详情展开模式切换（验证：人工走查——底部提示文字变化）
- [ ] **AC8d 命令补全**：输入 `/` + Tab → 补全到 `/命令名 `（验证：人工走查）
- [ ] **AC8e 菜单导航**：输入 `/` 出建议后 ↑↓ → 选中项移动（验证：人工走查）
- [ ] **AC8f 删除与字符输入**：Backspace 删字符、可见字符追加——输入框内容正确变化、命令建议同步刷新（验证：人工走查）
- [ ] **AC8g OverlayMenu 隔离**：`/providers` 打开菜单后，↑↓ 控制菜单选中项（而非命令建议），Esc 关闭菜单（验证：人工走查）
- [ ] **AC8h 命令执行**：输入 `/status` + Enter → 命令执行、显示状态（验证：人工走查）

## 代码规范

- [ ] **AC9 文件头版权块完整**：keybindings/ 下 6 个新文件均带统一文件头（验证：`head -10` 各文件检查版权块）
- [ ] **AC9a JSDoc 完整**：纯函数（parseKeystroke / formatKeystroke / matchKeystroke / resolveKey / buildKeystrokeFromInk）全部带 JSDoc + @param + @returns（验证：审查各文件）
- [ ] **AC9b useKeyboardInput 注释标明原按键**：每个 action handler 加注释标明对应的原按键（如 `/** chat:submit — 原 Enter 逻辑 */`）（验证：审查 useKeyboardInput.ts）
- [ ] **AC9c 无 useInput 残留**：useKeyboardInput.ts 不再直接 import 或调用 useInput（验证：`grep -n "useInput" src/tui/app-hooks/useKeyboardInput.ts` 零命中）
