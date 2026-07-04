# 模型与供应商运行时切换 Checklist

> 每一项通过运行代码或观察行为来验证，聚焦系统行为。验证方式写在括号内。

## 实现完整性

- [ ] 每个 Provider 可声明多个可选模型（验证：在 `config.yaml` 写 `model:` 块含 ≥2 个 `SMCODE_DEFAULT_*_MODEL`，启动不报错）
- [ ] `ModelOption` 类型已定义且被 loader 产出（验证：`npx tsc --noEmit` 通过 + 单测 `tests/config-loader.test.ts` 断言 `providers[0].models` 非空）
- [ ] `MenuCommand` 类型已加入 `SlashCommand` 联合（验证：`npx tsc --noEmit` 通过）
- [ ] `/providers` 与 `/models` 已注册进 `BUILTIN_COMMANDS`（验证：单测 `tests/menu-command.test.ts` 断言 `getCommands()` 含两条 menu 命令）
- [ ] `OverlayMenu` 组件可渲染并响应 ↑/↓/Enter/Esc（验证：端到端手动操作，菜单正常弹出与关闭）
- [ ] `OverlayMenu` 视觉对齐 Claude Code `/model`（验证：对照参考图 `docs/ch07/user/img/image-20260704070813396.png` 手查——行号索引 `1.`/`2.`、焦点指针 `❯`（suggestion 色）、已选对勾 `✓`（success 色）、双列动态对齐、顶部/底部滚动箭头 `↑`/`↓`）
- [ ] `figures.ts` 新增 `CHECKMARK`/`ARROW_UP`/`ARROW_DOWN`，`theme.ts` 新增 `success` 色（验证：`npx tsc --noEmit` 通过 + 渲染时颜色/字符正确）
- [ ] `tui/utils/menu.ts` 提供 `truncateToWidth` / `getScrollWindow` / `getCommandColWidth`（验证：`npx tsc --noEmit` 通过 + CommandSuggestionList 重构后行为不变）

## 集成

- [ ] 启动流程不再调用 `selectProvider` / `ProviderSelector`（验证：`grep -n "selectProvider\|ProviderSelector" src/index.tsx` 无命中）
- [ ] App 把 provider/model 作为可变 state，切换后下一条消息用新配置（验证：切换后发消息，回复符合新 provider/model）
- [ ] Provider 实例随 providerConfig/modelValue 变化自动重建（验证：`useMemo` 依赖正确，切换后 `/status` 显示新值）
- [ ] `menu` 型命令在 `executeCommand` 中正确分发为打开 OverlayMenu（验证：`/providers` + Enter 弹出 Provider 菜单；`/models` + Enter 弹出 Model 菜单）
- [ ] OverlayMenu 打开时 App 的 `useInput` 不重复处理 ↑/↓/Enter/Esc（验证：菜单内按键无双重触发、无错误切换）
- [ ] 切换 Provider 时模型重置为该 Provider 的默认（验证：切到 deepseek 后 modelName 变为 deepseek 的 `SMCODE_MODEL` 或 `model` 字段值）
- [ ] 现有 `/clear`、`/help`、`/status`、`/hello`、`/review` 命令行为不变（验证：依次执行，行为与改前一致）
- [ ] 现有 `/` 命令建议菜单（边输入边显示）行为不变（验证：输入 `/c` 仍正常建议 clear/cls）

## 编译与测试

- [ ] 项目编译无错误（验证：`npm run build` 成功）
- [ ] TypeScript 类型检查通过（验证：`npx tsc -p tsconfig.json --noEmit` 无错误）
- [ ] config 解析单测全部通过（验证：`bun test tests/config-loader.test.ts` 通过，覆盖新块/旧字符串/缺 NAME/错误格式）
- [ ] menu 命令注册单测全部通过（验证：`bun test tests/menu-command.test.ts` 通过）
- [ ] 既有测试未被破坏（验证：`bun test` 全套通过，无回归）
- [ ] 代码符合 plan.md 声明的 `ts-lang-spec` 要求（验证：检查文件头部版权注释齐全、JSDoc 完整、`import type` 用于纯类型、命名风格一致）

## 端到端场景

- [ ] **场景 1（AC1 启动直入）**：多 Provider 配置启动 → 直接进入主界面，无全屏选择框，欢迎页显示首个 Provider 名与默认模型名（验证：观察启动后首屏）

- [ ] **场景 2（AC2 + AC4 /providers 切换）**：输入 `/providers` + Enter → 弹出双列 Provider 列表 → ↑/↓ 移动焦点指针 `❯`（suggestion 色）；当前生效 Provider 行显示 `✓`（success 色）；行号索引 `1.`/`2.` dim 色 → Enter 选中 → 菜单消失、展示区出现「已切换到 Provider: xxx」系统提示（验证：对照参考图观察指针/对勾/行号/双色）

- [ ] **场景 3（AC2 + AC5 /models 切换）**：给某 Provider 配置 model 块（≥2 模型）→ 输入 `/models` + Enter → 弹出当前 Provider 的模型列表（双列动态对齐：左 label、右 value）；当前生效模型行带 `✓`，焦点行带 `❯` → ↑/↓ + Enter 选中 → 菜单消失、展示区出现「已切换到 Model: xxx」系统提示（验证：对照参考图观察渲染）

- [ ] **场景 4（AC6 切换立即生效）**：用 `/models` 切到另一个模型后，发送「你是哪个模型/报告你的模型名」→ 回复与新模型一致（验证：对比回复内容或 `/status` 输出的 Model 字段）

- [ ] **场景 5（AC7 Esc 取消）**：打开 `/providers` 或 `/models` 菜单后按 Esc → 菜单关闭、不做切换、输入框清空回普通态（验证：观察菜单消失且 provider/model 未变）

- [ ] **场景 6（AC3 旧格式兼容）**：使用旧的单字符串 `model:` 配置启动 → 应用正常 → `/models` + Enter → 菜单列出且仅列出一个模型（验证：观察菜单只有 1 项）

- [ ] **场景 7（AC9 命令系统集成）**：输入 `/help` → 输出含 `/providers` 与 `/models` 两行；仅输入 `/` → 下拉建议列表含这两项（验证：观察 /help 输出与 / 菜单）

- [ ] **场景 8（AC10 既有功能不回归）**：不修改旧格式 config，依次执行对话（发消息收回复）、`/clear`、`/status`、`/help`、`/hello`、`/review` → 全部行为与改前一致（验证：逐项观察）

- [ ] **场景 9（AC11 完整链路）**：从默认 Provider 用 `/providers` 切到另一个 Provider → 再用 `/models` 切到该 Provider 的另一个模型 → 发送「你是哪个模型」→ 回复与最终切换配置一致（验证：端到端观察整条链路）
