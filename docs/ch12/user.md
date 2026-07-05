# 我的初步想法

这一步的目标：为 smcode 引入一套可配置的按键绑定（keybinding）引擎，替代当前散落在 `useKeyboardInput` 里的硬编码按键分支。这是后续 plan mode（Shift+Tab 循环切换模式）、命令面板、多上下文输入等交互能力的基础设施。

参考 Claude Code 的 keybinding 引擎设计（`claude-code/claude-code-source/src/keybindings/`），但做适度简化——保留核心的 chord（按键序列）支持、context 优先级、修饰符处理，去掉用户自定义配置文件加载、平台自适应等高级特性。

## 核心机制

- **按键序列（chord）支持**：支持 `ctrl+x ctrl+k` 这类两段式快捷键（先按 ctrl+x，再按 ctrl+k 触发动作）
- **上下文（context）优先级**：按键绑定按上下文分组（如 Chat / Confirmation / Autocomplete），当前激活的上下文优先匹配，Global 兜底
- **修饰符处理**：支持 ctrl / shift / alt(meta) 组合，alt 与 meta 合并处理（终端无法区分）
- **动作（action）映射**：按键绑定到具名动作（如 `chat:cycleMode`、`chat:submit`），而非直接绑定到 handler——便于后续重配置
- **provider + hook 模式**：`KeybindingProvider` 持有绑定表与 chord 状态，`useKeybinding(action, handler)` 注册 handler

## 迁移既有按键

把 `useKeyboardInput`（`src/tui/app-hooks/useKeyboardInput.ts`）里现有的按键分支迁移到 keybinding 引擎：
- 当前硬编码的 Ctrl+C / Esc / Ctrl+O / Tab / ↑↓ / Enter / Backspace / 字符输入，全部改为 action 映射
- 迁移后行为完全不变——同样的按键触发同样的效果

## 这一章不做的事

- 不做 plan mode / Shift+Tab 模式切换（ch13）
- 不做用户自定义配置文件加载（`~/.smcode/keybindings.json`）
- 不做平台自适应（Windows meta+m 替代 shift+tab 等）
- 不做 keybinding 校验/冲突检测工具
- 不做 keybinding 帮助菜单 UI
