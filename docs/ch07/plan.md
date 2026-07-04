# 模型与供应商运行时切换 Plan

## 架构概览

本章在「配置层 / 命令层 / TUI 层」三处扩展，不改动 Provider 协议层与 Agent 核心循环：

| 组件 | 职责 | 本章变化 |
|------|------|---------|
| **配置层**（`config/`） | 解析 `config.yaml`，产出 `AppConfig` | 新增对每个 Provider 内 `model:` 块的解析，产出「可选模型列表 + 默认模型」 |
| **命令层**（`commands/`） | 定义斜杠命令、生成菜单建议、分发执行 | 新增第三类命令 `menu`（菜单型），注册 `/providers` 与 `/models` |
| **TUI 层**（`tui/`） | 渲染对话与输入、处理按键 | 新增 `OverlayMenu` 通用菜单组件；App 持有可变的 provider/model 状态，移除启动选择流程 |

设计原则：
- **Provider 协议层零改动**——`OpenAIProvider` 仍按构造配置发请求。运行时切换通过「在 App 中重建 Provider 实例并替换状态」实现，避免给 Provider 接口加可变字段。
- **Agent 零改动**——Agent 每次 turn 由 `sendMessage` 用当前 provider 状态构造，状态一换下次 turn 自动用新 provider。
- **菜单组件复用**——`/providers` 与 `/models` 共用一个双列菜单组件，仅数据源不同（对齐 Claude Code `ModelPicker` 复用 `Select`）。

## 核心数据结构

### `ModelOption`（新增，config/types.ts）

一个 Provider 下的一个可选模型条目。

```ts
/** 一个 Provider 下可切换的模型条目 */
export interface ModelOption {
  /** 模型实际标识（发给 API 的值），如 "glm-5.2[1M]" */
  value: string;
  /** 显示名（*_NAME 字段值；缺省回退到 value） */
  label: string;
}
```

### `ProviderItemConfig`（扩展，config/types.ts）

在现有字段基础上增加可选模型列表。

```ts
export interface ProviderItemConfig {
  name: string;
  protocol: 'openai';
  model: string;          // 默认/当前模型（向后兼容，仍为必填）
  baseUrl: string;
  apiKey: string;
  thinking: boolean;
  // ↓ 新增
  /** 该 Provider 下所有可切换的模型列表（至少 1 项） */
  models?: ModelOption[];
}
```

约定：`models` 缺省时，运行时按 `[ { value: model, label: model } ]` 兜底构造单元素列表。`model` 字段始终代表「默认模型」，`models` 中必有一项的 `value === model`。

### `MenuCommand`（新增，commands/types.ts）

第三类斜杠命令——打开一个内嵌选择菜单。

```ts
/** 菜单型命令：回车后打开一个选择菜单 */
export interface MenuCommand extends CommandBase {
  type: 'menu';
  /** 命令种类判别，决定 App 层弹哪种菜单 */
  menu: 'providers' | 'models';
}
```

`SlashCommand` 联合类型扩展为 `LocalCommand | PromptCommand | MenuCommand`。

### `MenuItem`（新增，tui/components/OverlayMenu.tsx）

通用菜单组件的数据条目。

```ts
/** 菜单条目（双列：名称 + 描述） */
export interface MenuItem {
  /** 唯一键（用于 React key；对 models 命令即 model value，对 providers 命令即 provider name） */
  key: string;
  /** 左列：主显示文本 */
  label: string;
  /** 右列：辅助描述（可空） */
  description?: string;
}
```

### `OverlayMenuProps`（新增，tui/components/OverlayMenu.tsx）

```ts
export interface OverlayMenuProps {
  /** 标题（如 "选择 Model"） */
  title: string;
  /** 顶部 dim 提示语（标题下方一行） */
  hint?: string;
  /** 菜单条目 */
  items: MenuItem[];
  /** 初始焦点项索引（光标起始位置，默认 0） */
  initialFocusedIndex?: number;
  /** 当前已生效项的 key（用于显示 ✓ 选中标记 + success 色）；缺省则无项标记为已选 */
  selectedKey?: string;
  /** 确认回调（传获焦项，即光标所在项） */
  onSelect: (item: MenuItem, index: number) => void;
  /** 取消回调（Esc） */
  onCancel: () => void;
}
```

> **焦点 vs 已选 的区别（对齐 Claude Code Select 的 focusedValue / value）：**
> - `focusedIndex`（光标）——随 ↑/↓ 移动，所在行显示 `❯` 指针 + `suggestion` 色。
> - `selectedKey`（当前生效项）——打开菜单时的当前 provider/model，所在行显示 `✓` 对勾 + `success` 色，打开后不随光标移动。
> - 一行可同时既获焦又已选（光标停在当前项）：此时取 `success` 色（已选优先），`❯` 与 `✓` 同时显示。

## 模块设计

### config/loader.ts（修改）

**职责：** 解析每个 Provider 条目内的 `model:` 子块，产出 `models` 列表。

**model 块解析规则：**
- `model` 字段在 YAML 中可能是：
  - **字符串**（旧格式）：`model: deepseek-v4-flash` → 旧行为，`models` 不产出（运行时兜底）。
  - **对象**（新格式）：`model:` 块，内含 `SMCODE_*_MODEL` 系列键。
- 块内键约定（对齐 user.md 示例，不强制三档齐全）：
  - `SMCODE_DEFAULT_*_MODEL`：模型实际标识（value）。`*` 为任意大写标签（如 `HAIKU`/`OPUS`/`SONNET` 或自定义）。
  - `SMCODE_DEFAULT_*_MODEL_NAME`：对应显示名（label）。与 `*_MODEL` 通过去掉 `_NAME` 后缀的键名配对。
  - `SMCODE_MODEL`：默认模型标识，决定 `ProviderItemConfig.model` 的值。
- 配对逻辑：遍历块内所有键，凡匹配 `SMCODE_DEFAULT_(.+)_MODEL` 正则的键产出一条 `ModelOption`；其 label 从 `SMCODE_DEFAULT_<group>_MODEL_NAME` 取，缺省回退到 value。`SMCODE_MODEL` 不计入列表（它只决定默认值）。
- 默认值：若块内有 `SMCODE_MODEL`，`ProviderItemConfig.model` 取它；否则取列表第一项的 value；若列表为空则回退旧的字符串语义报错。

**对外接口：** `validateProviderItem` 与 `parseLegacyProvider` 内部增加 model 块分支；`loadConfig` 签名不变。

**依赖：** 无新增。

### commands/builtin.ts（修改）

**职责：** 注册 `/providers` 与 `/models` 两个 `menu` 型命令。

**对外接口：** 在 `BUILTIN_COMMANDS` 数组追加两条 `MenuCommand`：
```ts
{ type: 'menu', menu: 'providers', name: 'providers', description: '选择供应商' },
{ type: 'menu', menu: 'models', name: 'models', description: '选择模型' },
```

**依赖：** commands/types.ts 的新类型。

### tui/components/OverlayMenu.tsx（新建）

**职责：** 通用的双列选择菜单，**严格对齐 Claude Code `/model` 菜单视觉**。

**对外接口：** 见上节 `OverlayMenuProps`。

**参考实现（Claude Code Select 组件含描述行的渲染片段，作为对照基准）：**

```tsx
// 每项前缀段宽度计算（用于左列动态对齐）
const labelPrefixWidth = (data) => {
  const indexWidth = hideIndexes ? 0 : maxIndexWidth + 2;  // 行号 padEnd 宽度
  const checkmarkWidth = data.isSelected ? 2 : 0;          // 对勾 " ✓" 占 2 列
  return 2 + indexWidth + stringWidth(data.label) + checkmarkWidth;
  //     ↑ 指针+间距固定 2 列
};
const maxLabelWidth = Math.max(...visibleOptions.map(labelPrefixWidth));

// 单行渲染（指针 + 行号 + label + 对勾 + 描述）
<Box flexDirection="row">
  {/* 指针列：焦点 ❯ / 顶部 ↑ / 底部 ↓ / 空格 */}
  {isFocused ? <Text color="suggestion">❯</Text>
    : shouldShowDownArrow ? <Text dimColor>↓</Text>
    : shouldShowUpArrow ? <Text dimColor>↑</Text>
    : <Text> </Text>}
  <Text> </Text>  {/* 间距 */}
  {/* 行号 + label + 对勾 */}
  <Text dimColor>{`${i}.`.padEnd(maxIndexWidth + 2)}</Text>  {/* 行号，dim */}
  <Text color={isSelected ? "success" : isFocused ? "suggestion" : undefined}>
    {label}
  </Text>
  {isSelected && <Text color="success"> ✓</Text>}  {/* 对勾，success */}
  <Text>{' '.repeat(maxLabelWidth - currentPrefixWidth)}</Text>  {/* 对齐填充 */}
  {/* 描述列 */}
  <Box flexGrow={1} marginLeft={2}>
    <Text dimColor={!(isSelected || isFocused)}
          color={isSelected ? "success" : isFocused ? "suggestion" : undefined}>
      {description}
    </Text>
  </Box>
</Box>
```

**渲染规则（基于上述参考，逐元素落地到 smink + theme）：**

每行结构：`[指针][行号][label][对勾] [描述]`。

1. **行号索引**：
   - 每行前显示 `${i}.`（从 1 开始的序号），`theme.dim` 色。
   - `maxIndexWidth = String(items.length).length`（总项数的位数）；序号文本 `padEnd(maxIndexWidth + 2)`，使单位/十位项左对齐。

2. **焦点指针**：
   - 获焦行最左显示 `❯`（U+276F），`theme.suggestion` 色。
   - 非获焦行：可见窗口顶部项（上方还有更多）显示 `↑`（U+2191）`theme.dim` 色；底部项（下方还有更多）显示 `↓`（U+2193）`theme.dim` 色；其余显示一个空格。
   - 指针占固定 1 列 + 1 列空格间距。

3. **label 文本**：
   - 已选（`item.key === selectedKey`）：`theme.success` 色（绿）。
   - 获焦但非已选：`theme.suggestion` 色（蓝紫）。
   - 其余：默认前景色（不染色）。
   - **不**加 bold（参考实现未对 label 加 bold）。

4. **选中对勾**：
   - 已选项 label 后追加 ` ✓`（空格 + U+2713），`theme.success` 色。
   - 非已选项无对勾。

5. **双列动态对齐**：
   - **左列宽度不固定**，按当前可见项的最长「前缀段」动态对齐：
     - 每项前缀段宽度 = `2（指针+间距）+ indexWidth（行号 padEnd 宽度）+ measureTextWidth(label) + (已选 ? 2 : 0)（对勾宽度）`。
     - `maxLabelWidth = max(可见项前缀段宽度)`。
   - 每行 label 段后用空格 `repeat(maxLabelWidth - currentPrefixWidth)` 填充，使描述列左边界对齐。
   - 右列 description 在剩余宽度（`columns - maxLabelWidth - 2`）内截断，`marginLeft={2}`。
   - description 色：已选 `success`，获焦 `suggestion`，其余 `dim`。
   - **注意**：smink 暂无 `stringWidth`，`measureTextWidth` 用「CJK 字符算 2 列，其余 1 列」近似估算：`[...str].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x1100 ? 2 : 1), 0)`，与 CommandSuggestionList 一致的近似策略。

6. **可见窗口滚动**：
   - `MAX_VISIBLE = 5`；用 `getScrollWindow(focusedIndex, items.length, MAX_VISIBLE)` 算 `{startIndex, endIndex}`。
   - 顶部有更多项时首项显示 `↑`；底部有更多项时末项显示 `↓`（替代焦点指针位，见规则 2）。

7. **标题与提示行**：
   - 标题：`<Text color={theme.primary} bold>{title}</Text>`（Claude Code 用 `remember` 色，smcode 无此色，映射到 `primary`）。
   - 提示（可选）：`<Text color={theme.dim}>{hint}</Text>`，整组 `<Box marginBottom={1}>`。

8. **外层布局**：
   - `<Box flexDirection="column" paddingX={1}>`，无外层边框（对齐现有 `/` 命令菜单——渲染在输入框下方，分隔由输入框 borderBottom 承担）。

**依赖：** smink 的 `Box/Text/useInput`、theme.ts（需新增 `success` 色）、`tui/utils/menu.ts`、`tui/constants/figures.ts`（复用 `USER_POINTER`；新增 ARROW_UP/ARROW_DOWN/CHECKMARK 常量）。

> **配色新增**：Claude Code 用 `success`（绿）标记已选项、`suggestion`（蓝紫）标记焦点项。smcode `theme.ts` 当前只有 `suggestion`，需新增 `success: 'ansi:green'`（对齐 Claude Code darkTheme.success）。

> **figures 新增**：`tui/constants/figures.ts` 当前只有 `USER_POINTER`（`❯`）。需新增 `CHECKMARK = '✓'`（U+2713）、`ARROW_UP = '↑'`（U+2191）、`ARROW_DOWN = '↓'`（U+2193）。

### tui/app.tsx（修改）

**职责：** 把 provider/model 从「一次性 props」改为「可变 state」；处理 `menu` 型命令的菜单打开/选择/取消。

**关键改动：**

1. **provider/model 提升为 state：**
   - 现状：`App` 接收 `provider`/`modelName`/`providerName` 三个 props（来自 `main` 的一次性构造）。
   - 改为：App 内部用 `useState` 持有「当前 Provider 配置（`ProviderItemConfig`）」「当前模型 value」；`provider`（Provider 实例）用 `useState` 或 `useRef` 派生。
   - 新增 props：`initialProvider: ProviderItemConfig`（启动默认）、`allProviders: readonly ProviderItemConfig[]`（全部配置，供 `/providers` 菜单）。
   - 切换 Provider：`setProviderConfig(newConfig)` + 把 model 重置为该 Provider 的默认（`newConfig.model`）+ 重建 Provider 实例。
   - 切换 Model：仅 `setModelValue(newValue)`；Provider 实例需用新 model 重建（因为 `OpenAIProvider` 构造时固化 model）。

2. **Provider 实例重建策略：**
   - 用 `useMemo` 从「当前 providerConfig + 当前 modelValue」派生 Provider 实例：`const provider = useMemo(() => createProvider({ ...providerConfig, model: modelValue }), [providerConfig, modelValue])`。
   - 这样切换任一者都会自动重建实例，`sendMessage` 闭包里用到的 `provider` 在下次渲染即更新（sendMessage 的 useCallback 依赖含 provider 即可）。

3. **菜单状态：**
   - 新增 state：`menuState: { type: 'providers' | 'models'; items: MenuItem[] } | null`。
   - 非空时 `useInput` 把 ↑/↓/Enter/Esc 路由给菜单（覆盖现有命令菜单的同类按键逻辑——优先级：OverlayMenu > 命令建议菜单）。

4. **`menu` 型命令的执行分发：**
   - `executeCommand` 增加 `menu` 分支：根据 `command.menu` 构造 `MenuItem[]`（providers → 全部 Provider；models → 当前 Provider 的 models 列表），`setMenuState` 打开菜单。

5. **菜单回调：**
   - `onSelect`：按 menu 类型切换 provider/model，追加系统提示消息，`setMenuState(null)`，清空 input。
   - `onCancel`：仅 `setMenuState(null)`、清空 input。

**对外接口：** `App` props 变更如上；其余不变。

**依赖：** config/types、commands/types、OverlayMenu、provider/factory。

### src/index.tsx（修改）

**职责：** 移除启动选择流程；把全部 Provider 列表与默认 Provider 传给 App。

**关键改动：**
- 移除 `selectProvider` 函数与 `ProviderSelector` 的 import。
- `main` 中不再判断 `selection.needsSelection`，直接取 `selection.items[0]`（首个 Provider）作为初始。
- 渲染 `<App initialProvider={first} allProviders={selection.items} version={...} />`。
- 兼容空配置：若 `selection.items` 为空（理论上 loadConfig 已保证非空），打印错误退出。

**依赖：** resolver（仍用 `resolveProviderSelection` 取 items，忽略 needsSelection）。

## 模块交互

### 启动流程（F1）
```
main() 
  → loadConfig(path) 
  → resolveProviderSelection(config).items[0]   （取首个，不再弹选择）
  → render(<App initialProvider={first} allProviders={items} />)
```

### `/providers` 切换（F3 + F5）
```
用户输入 /providers + Enter
  → parseSlashCommand 命中 MenuCommand(menu='providers')
  → executeCommand 走 menu 分支
  → App 构造 MenuItem[]（每个 Provider 一项，label=name, description=`${protocol} · ${model}`）
  → setMenuState({ type:'providers', items })
  → 渲染 OverlayMenu（输入框下方）
  → 用户 ↑/↓ + Enter
  → onSelect(item) 
     → setProviderConfig(targetProvider)
     → setModelValue(targetProvider.model)   （切 Provider 时模型重置为该 Provider 默认）
     → useMemo 重建 provider 实例
     → 追加系统提示消息
     → setMenuState(null) + setInput('')
```

### `/models` 切换（F4 + F5）
```
用户输入 /models + Enter
  → 命中 MenuCommand(menu='models')
  → executeCommand 走 menu 分支
  → App 取当前 providerConfig.models（缺省兜底单元素列表）构造 MenuItem[]
     （label=ModelOption.label, description=ModelOption.value）
  → setMenuState({ type:'models', items })
  → 渲染 OverlayMenu
  → 用户 ↑/↓ + Enter
  → onSelect(item)
     → setModelValue(targetModelValue)
     → useMemo 重建 provider 实例（同 providerConfig + 新 model）
     → 追加系统提示消息
     → setMenuState(null) + setInput('')
```

### 下一轮对话使用新配置（F5）
```
用户发消息 → sendMessage(text)
  → new Agent({ provider })   （provider 是 useMemo 派生的最新实例）
  → Agent.run() → provider.stream(...)   （已用新 model/provider 配置）
```

## 文件组织

```
smcode/
├── src/
│   ├── config/
│   │   ├── types.ts          — 修改：新增 ModelOption；ProviderItemConfig 加 models?
│   │   └── loader.ts         — 修改：validateProviderItem 增加 model 块解析分支
│   ├── commands/
│   │   ├── types.ts          — 修改：新增 MenuCommand；扩展 SlashCommand 联合
│   │   └── builtin.ts        — 修改：注册 /providers、/models
│   ├── tui/
│   │   ├── utils/
│   │   │   └── menu.ts       — 新建：truncateToWidth + getScrollWindow + getCommandColWidth（从 CommandSuggestionList 抽取）
│   │   ├── constants/
│   │   │   └── figures.ts    — 修改：新增 CHECKMARK / ARROW_UP / ARROW_DOWN 常量
│   │   ├── components/
│   │   │   ├── OverlayMenu.tsx     — 新建：通用双列菜单组件（严格对齐 Claude Code Select 视觉）
│   │   │   └── CommandSuggestionList.tsx — 修改：改用 utils/menu.ts
│   │   ├── theme.ts          — 修改：新增 success 色（对齐 Claude Code darkTheme.success）
│   │   └── app.tsx           — 修改：provider/model 提升为 state；接入 menu 命令；菜单路由
│   └── index.tsx             — 修改：移除启动选择；传 allProviders + initialProvider
└── tests/                    — 新增：config 解析、命令注册、菜单组件的单元测试（见 task）
```

## 技术决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 模型切换实现方式 | **重建 Provider 实例**（useMemo 派生），而非给 Provider 接口加可变 model 字段 | Provider 协议层零改动，OpenAIProvider 已固化 model；重建成本可忽略（一次 OpenAI client 构造）。符合「YAGNI + 最小侵入」。 |
| model 块键名风格 | 沿用 `SMCODE_DEFAULT_*_MODEL` / `*_NAME` / `SMCODE_MODEL` | 用户明确指定（对齐 Claude Code 的 `ANTHROPIC_DEFAULT_*_MODEL` 语义）。`*` 不限三档，支持任意大写标签。 |
| model 块位置 | 每个 Provider 内部 | 不同 Provider 支持的模型不同（如 deepseek 不能跑 glm）；全局列表会导致跨供应商无效组合。 |
| 启动选择流程 | 完全移除（用首个 Provider） | 用户明确要求；/providers 命令承担运行时切换职责。 |
| 菜单组件 | 新建通用 `OverlayMenu`，严格对齐 Claude Code `/model` 菜单视觉 | 参考实现明确：行号索引 + ❯焦点指针 + ✓选中对勾 + success/suggestion 双色 + 动态对齐双列 + ↑↓滚动箭头。不复用 smcode 现有 CommandSuggestionList（其固定百分比宽度、无索引/指针/对勾风格与 Claude Code 不同），但复用底层宽度/滚动算法（抽 utils）。 |
| 焦点色 vs 已选色 | 焦点用 `suggestion`（蓝紫），已选用 `success`（绿，theme 新增） | 对齐 Claude Code：焦点行 `suggestion` 色，已选行 `success` 色；smcode 现有 theme 只有 suggestion，需补 success。 |
| 双列对齐方式 | 按「最长可见项前缀段」动态对齐 | 对齐 Claude Code 的 maxLabelWidth 计算（指针+间距+行号+label+对勾的最大宽度）；固定百分比宽度（CommandSuggestionList 风格）会导致 label 长短不一时描述列错位。 |
| 切换不持久化 | 仅内存 state 变更 | spec「不做的事」明确；重启回退配置默认，简单可预测。 |
| ProviderSelector 源码 | 保留不删 | spec「不做的事」明确；避免破坏性删除，留待后续可能的复用。 |
| `menu` 型命令的菜单弹出时机 | 命令完整 + Enter 后弹（区别于 `/` 建议菜单的边输入边显示） | spec F3/F4 明确；避免输入 `/mod` 时就抢占展示区。 |

## 编码规范

**编程语言：** TypeScript（项目既有语言，ESM + `.js` 导入后缀）

**适用的语言规范技能：** `ts-lang-spec`

开发阶段编写代码时，必须遵循 `ts-lang-spec` 中定义的编码风格、命名约定、注释规范等要求。开发执行者应在开始编码前自动调用该技能。具体要点（与现有代码一致）：
- 每个源文件保留头部版权注释块。
- 公开函数/类/接口配 JSDoc。
- 导入排序：Node 内建 → 第三方 → 项目内部（`../../`）。
- 使用 `import type` 导入纯类型。
- 文件内常量用 `UPPER_SNAKE_CASE`，类型/接口用 `PascalCase`。
