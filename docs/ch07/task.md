# 模型与供应商运行时切换 Tasks

## 文件清单

| 操作 | 文件 | 职责 |
|------|------|------|
| 新建 | `src/tui/utils/menu.ts` | 抽取 `truncateToWidth` + `getScrollWindow` + `getCommandColWidth`，供两个菜单共用 |
| 新建 | `src/tui/components/OverlayMenu.tsx` | 通用双列选择菜单组件（严格对齐 Claude Code Select 视觉） |
| 新建 | `tests/config-loader.test.ts` | model 块解析单元测试 |
| 新建 | `tests/menu-command.test.ts` | menu 型命令注册/分发测试 |
| 修改 | `src/config/types.ts` | 新增 `ModelOption`；`ProviderItemConfig` 加 `models?` 字段 |
| 修改 | `src/config/loader.ts` | `validateProviderItem` 增加 model 块解析分支 |
| 修改 | `src/commands/types.ts` | 新增 `MenuCommand`；扩展 `SlashCommand` 联合 |
| 修改 | `src/commands/builtin.ts` | 注册 `/providers`、`/models` |
| 修改 | `src/tui/constants/figures.ts` | 新增 `CHECKMARK` / `ARROW_UP` / `ARROW_DOWN` 常量 |
| 修改 | `src/tui/theme.ts` | 新增 `success` 色（对齐 Claude Code darkTheme.success） |
| 修改 | `src/tui/components/CommandSuggestionList.tsx` | 改用 `utils/menu.ts` |
| 修改 | `src/tui/app.tsx` | provider/model 提升为 state；接入 menu 命令；菜单路由 |
| 修改 | `src/index.tsx` | 移除启动选择；传 allProviders + initialProvider |

---

## T1: 抽取菜单工具函数

**文件：** `src/tui/utils/menu.ts`
**依赖：** 无
**步骤：**
1. 新建 `src/tui/utils/menu.ts`，加文件头部版权注释（照搬现有文件格式，日期填 2026/07/04）。
2. 从 `CommandSuggestionList.tsx` 原样迁移 `truncateToWidth(text, maxWidth)` 函数及其 JSDoc。
3. 新增 `getScrollWindow(selectedIndex, total, maxVisible)` 纯函数，封装现有的 startIndex/endIndex 居中滚动算法，返回 `{ startIndex, endIndex }`：
   ```ts
   export function getScrollWindow(
     selectedIndex: number,
     total: number,
     maxVisible: number,
   ): { startIndex: number; endIndex: number }
   ```
4. 新增 `getCommandColWidth(columns)` 纯函数：返回 `Math.min(30, Math.max(12, Math.floor(columns * 0.4)))`，封装「左列固定宽度」算法。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；函数为纯函数，无副作用。

---

## T2: 新增配置类型 ModelOption 与 ProviderItemConfig.models

**文件：** `src/config/types.ts`
**依赖：** 无
**步骤：**
1. 在 `ProviderItemConfig` 定义前新增 `ModelOption` 接口：
   ```ts
   /** 一个 Provider 下可切换的模型条目 */
   export interface ModelOption {
     /** 模型实际标识（发给 API 的值），如 "glm-5.2[1M]" */
     value: string;
     /** 显示名（*_NAME 字段值；缺省回退到 value） */
     label: string;
   }
   ```
2. 在 `ProviderItemConfig` 内 `thinking` 字段后追加可选字段：
   ```ts
   /** 该 Provider 下所有可切换的模型列表（至少 1 项；缺省时运行时兜底单元素列表） */
   models?: ModelOption[];
   ```
   带完整 JSDoc。
3. 保持其它字段与现有注释不变。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过。

---

## T3: loader.ts 解析 model 块

**文件：** `src/config/loader.ts`
**依赖：** T2
**步骤：**
1. 在文件内（`validateProviderItem` 上方）新增私有函数 `parseModelBlock(modelField, index, filePath)`：
   - 输入：`modelField`（unknown，YAML 中 `model` 字段的值）、index、filePath。
   - 输出：`{ model: string; models?: ModelOption[] }`。
   - 分支：
     - `typeof modelField === 'string'`：返回 `{ model: modelField.trim() }`（旧行为）。
     - `modelField` 为对象：遍历其键。
       - 用正则 `/^SMCODE_DEFAULT_(.+)_MODEL$/` 匹配实际模型标识键（捕获 group）；`SMCODE_MODEL`（无 DEFAULT 前缀）单独识别为「默认模型」。
       - 对每个 `SMCODE_DEFAULT_<group>_MODEL` 键（值须为非空字符串），构造 `ModelOption`：
         - `value` = 该键值 trim。
         - `label` = 同块内 `SMCODE_DEFAULT_<group>_MODEL_NAME` 键的值（trim）；缺省回退 `value`。
       - 收集所有 `ModelOption` 到 `models` 数组。
       - 默认模型：优先 `SMCODE_MODEL` 键值；缺省取 `models[0].value`；若 `models` 为空抛 `ConfigError`（`${prefix} model 块缺少模型定义`）。
     - 其它类型（null/数组/数字）抛 `ConfigError`（`${prefix} model 应为字符串或对象`）。
2. 修改 `validateProviderItem`：
   - 保留对 `record.model` 的「存在性」检查（仍是必填）。
   - 把 `model: model.trim()` 替换为 `const { model, models } = parseModelBlock(model, index, filePath);`，返回对象中用解构出的 `model`，并在 `models !== undefined` 时附加 `models` 字段。
3. `parseLegacyProvider` 保持不变（旧格式无 model 块）。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；新增 `tests/config-loader.test.ts`（T9）覆盖。

---

## T4: 新增 MenuCommand 命令类型

**文件：** `src/commands/types.ts`
**依赖：** 无
**步骤：**
1. 在 `PromptCommand` 定义后新增 `MenuCommand` 接口：
   ```ts
   /** 菜单型命令：回车后打开一个内嵌选择菜单（如 /providers、/models） */
   export interface MenuCommand extends CommandBase {
     /** 命令类型判别字段 */
     type: 'menu';
     /** 菜单种类，决定 App 层弹哪种菜单 */
     menu: 'providers' | 'models';
   }
   ```
2. 修改 `SlashCommand` 联合类型：
   ```ts
   export type SlashCommand = LocalCommand | PromptCommand | MenuCommand;
   ```
3. 保持 `CommandContext` 等其它类型不变。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过。

---

## T5: 注册 /providers 与 /models 命令

**文件：** `src/commands/builtin.ts`
**依赖：** T4
**步骤：**
1. 在 `BUILTIN_COMMANDS` 数组末尾（`review` 命令后）追加两条 `MenuCommand`：
   ```ts
   {
     type: 'menu',
     menu: 'providers',
     name: 'providers',
     description: '选择供应商',
   },
   {
     type: 'menu',
     menu: 'models',
     name: 'models',
     description: '选择模型',
   },
   ```
2. 不动其它命令定义。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；`/help` 与 `/` 菜单应自动包含这两项（无需额外改动，registry 的 `getCommands()` 自动收录）。

---

## T6a: 新增 figures 与 theme 常量

**文件：** `src/tui/constants/figures.ts`、`src/tui/theme.ts`
**依赖：** 无
**步骤：**
1. 在 `figures.ts` 末尾（`ICON_GUTTER_WIDTH` 后）新增三个常量（带 JSDoc）：
   ```ts
   /** 菜单选中对勾（CHECKMARK，U+2713），success 色 */
   export const CHECKMARK = '✓';
   /** 滚动向上提示（UPWARDS_ARROW，U+2191），dim 色 */
   export const ARROW_UP = '↑';
   /** 滚动向下提示（DOWNWARDS_ARROW，U+2193），dim 色 */
   export const ARROW_DOWN = '↓';
   ```
2. 在 `theme.ts` 的 `theme` 对象内（`error` 字段附近）新增：
   ```ts
   /** 菜单已选项高亮色（对齐 Claude Code darkTheme.success，绿） */
   success: 'ansi:green',
   ```

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过。

---

## T6: 新建 OverlayMenu 组件

**文件：** `src/tui/components/OverlayMenu.tsx`
**依赖：** T1（utils/menu.ts）、T6a（figures + theme）
**步骤：**
1. 新建文件，加头部版权注释（日期 2026/07/04）。
2. 导入：`Box/Text/useInput/useApp` from smink、`useContext` from react、`TerminalSizeContext`、`theme`、`getScrollWindow/truncateToWidth` from `../utils/menu.js`、`USER_POINTER` + 新增 figures 常量 from `../constants/figures.js`。
3. 定义并导出 `MenuItem` 接口（key/label/description?）。
4. 定义并导出 `OverlayMenuProps` 接口：
   - `title: string`、`hint?: string`、`items: MenuItem[]`。
   - `initialFocusedIndex?: number`（焦点起始，默认 0）。
   - `selectedKey?: string`（当前已生效项 key，用于 ✓ 标记 + success 色）。
   - `onSelect: (item, index) => void`、`onCancel: () => void`。
5. 实现 `OverlayMenu` 函数组件，**逐元素对齐参考实现**（见 plan.md「参考实现」代码块）：
   - `useState` 持有 `focusedIndex`，初值 `initialFocusedIndex ?? 0`。
   - `useInput` 处理按键：
     - `key.upArrow`：`focusedIndex` 循环上移（到顶转底）。
     - `key.downArrow`：循环下移（到底转顶）。
     - `key.return`：`onSelect(items[focusedIndex], focusedIndex)`。
     - `key.escape` 或 `key.ctrl && input === 'c'`：`onCancel()`。
   - 计算 `maxIndexWidth = String(items.length).length`。
   - 用 `getScrollWindow(focusedIndex, items.length, MAX_VISIBLE)`（`MAX_VISIBLE = 5`）算 `{ startIndex, endIndex }`，取 `visibleItems = items.slice(startIndex, endIndex)`。
   - 计算左列动态对齐宽度（对齐参考实现的 labelPrefixWidth/maxLabelWidth）：
     - 对每个可见项算 `prefixWidth = 2（指针+间距）+ (maxIndexWidth + 2)（行号 padEnd 宽度）+ measureTextWidth(label) + (item.key === selectedKey ? 2 : 0)（对勾宽度）`。
     - `measureTextWidth`：`[...str].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x1100 ? 2 : 1), 0)`（CJK 占 2 列近似）。
     - `maxLabelWidth = max(可见项 prefixWidth)`。
   - 渲染结构 `<Box flexDirection="column" paddingX={1}>`：
     - 标题行：`<Text color={theme.primary} bold>{title}</Text>`。
     - 可选 hint 行：`<Text color={theme.dim}>{hint}</Text>`，整组 `<Box marginBottom={1}>`。
     - visibleItems.map 渲染每行 `<Box flexDirection="row">`：
       - **指针列**（宽 1 + 间距 1）：
         - 获焦：`<Text color={theme.suggestion}>{USER_POINTER}</Text>`（❯）。
         - 非获焦且 `index === startIndex && startIndex > 0`：`<Text color={theme.dim}>{ARROW_UP}</Text>`（↑）。
         - 非获焦且 `index === endIndex - 1 && endIndex < items.length`：`<Text color={theme.dim}>{ARROW_DOWN}</Text>`（↓）。
         - 其余非获焦：`<Text> </Text>`（空格）。
         - 后跟 `<Text> </Text>`（间距）。
       - **行号 + label 列**：
         - `<Text color={theme.dim}>{`${i}.`.padEnd(maxIndexWidth + 2)}</Text>`（行号，dim）。
         - `<Text color={isSelected ? theme.success : isFocused ? theme.suggestion : undefined}>{label}</Text>`。
         - 已选时追加 `<Text color={theme.success}> {CHECKMARK}</Text>`（✓）。
         - 末尾填充空格 `repeat(maxLabelWidth - currentPrefixWidth)` 对齐。
       - **description 列** `<Box flexGrow={1} marginLeft={2}>`：
         - `<Text color={isSelected ? theme.success : isFocused ? theme.suggestion : theme.dim}>{truncateToWidth(description, descWidth)}</Text>`。
         - `descWidth = columns - maxLabelWidth - 2`。
   - 用 `useContext(TerminalSizeContext)` 取 columns。
6. 导出 `OverlayMenu`（非 memo）。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；对照参考图手查渲染结构（行号/指针/对勾/双色/动态对齐/滚动箭头）齐全（集成验证在 T12）。

---

## T7: CommandSuggestionList 改用 utils/menu.ts

**文件：** `src/tui/components/CommandSuggestionList.tsx`
**依赖：** T1
**步骤：**
1. 删除文件内本地的 `truncateToWidth` 函数定义。
2. 新增 import：`import { getCommandColWidth, getScrollWindow, truncateToWidth } from '../utils/menu.js';`。
3. 把 `commandColWidth` 计算行替换为 `const commandColWidth = getCommandColWidth(columns);`。
4. 把 `startIndex`/`endIndex` 计算替换为 `const { startIndex, endIndex } = getScrollWindow(selectedIndex, suggestions.length, MAX_VISIBLE);`。
5. 保留 `MAX_VISIBLE` 常量（与 utils 的 maxVisible 形参对接）。
6. 保留所有渲染逻辑与注释不变。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；视觉行为不变（仅重构，无功能改动）。

---

## T8: App 提升 provider/model 为 state 并接入 menu 命令

**文件：** `src/tui/app.tsx`
**依赖：** T2、T4、T6
**步骤：**
1. 修改 `AppProps`：
   - 移除 `provider: Provider`、`modelName: string`、`providerName: string`。
   - 新增 `initialProvider: ProviderItemConfig`、`allProviders: readonly ProviderItemConfig[]`。
   - 保留 `version: string`。
2. 新增 import：
   - `import { createProvider } from '../provider/factory.js';`
   - `import type { ProviderItemConfig } from '../config/types.js';`
   - `import { OverlayMenu, type MenuItem } from './components/OverlayMenu.js';`
3. 在组件内替换原 props 解构，新增 state：
   ```ts
   const [providerConfig, setProviderConfig] = useState<ProviderItemConfig>(initialProvider);
   const [modelValue, setModelValue] = useState<string>(initialProvider.model);
   ```
4. 用 `useMemo` 派生 Provider 实例（切换时自动重建）：
   ```ts
   const provider = useMemo(
     () => createProvider({ ...providerConfig, model: modelValue }),
     [providerConfig, modelValue],
   );
   ```
5. 派生显示名：
   ```ts
   const providerName = providerConfig.name;
   const modelName = modelValue;
   ```
6. 新增菜单 state：
   ```ts
   const [menuState, setMenuState] = useState<{ type: 'providers' | 'models'; items: MenuItem[] } | null>(null);
   ```
7. 修改 `executeCommand`，增加 `menu` 分支：
   ```ts
   if (command.type === 'menu') {
     const items: MenuItem[] = command.menu === 'providers'
       ? allProviders.map((p) => ({
           key: p.name,
           label: p.name,
           description: `${p.protocol} · ${p.model}`,
         }))
       : (providerConfig.models ?? [{ value: providerConfig.model, label: providerConfig.model }])
           .map((m) => ({ key: m.value, label: m.label, description: m.value }));
     setMenuState({ type: command.menu, items });
     return;
   }
   ```
   注意：执行 menu 命令时不要 `setInput('')`（保留 `/providers` 文本，菜单打开期间可见）；但菜单关闭时统一清空。
8. 新增菜单回调（在 `executeCommand` 下方）：
   ```ts
   const handleMenuSelect = useCallback((item: MenuItem) => {
     if (menuState?.type === 'providers') {
       const target = allProviders.find((p) => p.name === item.key);
       if (target) {
         setProviderConfig(target);
         setModelValue(target.model);  // 切 Provider 时模型重置为该 Provider 默认
       }
     } else if (menuState?.type === 'models') {
       setModelValue(item.key);  // item.key 即 model value
     }
     // 追加系统提示
     // （下一条消息的实际 providerName/modelName 需在下次渲染读取，提示文本用切换后的目标值）
     setDisplayMessages((prev) => [...prev, { kind: 'assistant', content: `<系统提示文字>` }]);
     setMenuState(null);
     setInput('');
   }, [menuState, allProviders, providerConfig]);
   ```
   系统提示文字：providers 切换 → `已切换到 Provider: ${item.label}`；models 切换 → `已切换到 Model: ${item.label}`。提示用切换后的值，可在回调内先算出目标 providerName/modelLabel 再拼接。
   `handleMenuCancel`：仅 `setMenuState(null); setInput('');`。
9. 修改 `useInput` 顶部，加入菜单优先路由（在现有 Ctrl+C 处理之后、命令建议菜单按键之前）：
   ```ts
   if (menuState !== null) {
     // 菜单打开时，所有按键交给 OverlayMenu 自己的 useInput 处理；
     // 此处仅拦截会触发外层副作用的全局键（已在上文处理的 ctrl+c/esc）
     return;
   }
   ```
   关键：OverlayMenu 内部有自己的 `useInput`，会消费 ↑/↓/Enter/Esc。App 的 `useInput` 在 menuState 非空时直接 `return`，避免重复处理。注意现有 `key.escape && loading` 分支会在 menuState 检查之前——需把 menuState 检查提到 escape 处理之前，或确认菜单打开时 loading 必为 false（菜单只在空闲态打开）。
   实施约定：把 `if (menuState !== null) return;` 放在 `useInput` 回调的最开头（ctrl+c 之前），让 OverlayMenu 全权处理。
10. 修改 `commandContext`（`useMemo` 依赖里 `providerName`/`modelName` 已是派生值，无需改逻辑，确保依赖数组含它们——已有）。
11. 在 JSX 的 `<InputBar>` 下方（或消息区与 InputBar 之间）条件渲染 OverlayMenu：
    ```tsx
    {menuState !== null && (
      <OverlayMenu
        title={menuState.type === 'providers' ? '选择 Provider' : '选择 Model'}
        items={menuState.items}
        onSelect={handleMenuSelect}
        onCancel={handleMenuCancel}
      />
    )}
    ```
    位置：放在 `<InputBar />` 之后、外层 `<Box>` 内底部，使菜单渲染在输入框下方。需调整外层 Box 结构——把 InputBar 与 OverlayMenu 包进一个底部 `<Box flexDirection="column" flexShrink={0}>`。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；`npm run build` 成功；手动运行后输入 `/providers` + Enter 能弹出菜单（完整集成验证在 T11）。

---

## T9: 移除启动选择流程

**文件：** `src/index.tsx`
**依赖：** T8
**步骤：**
1. 删除 `selectProvider` 函数（整个函数体）。
2. 删除 `import { ProviderSelector } from './tui/components/ProviderSelector.js';`。
3. 删除 `import type { ProviderItemConfig } from './config/types.js';`（若不再被 selectProvider 使用；main 仍用到则保留）。
4. 修改 `main` 函数：
   - 保留 `const config = loadConfig(configPath);`。
   - 保留 `const selection = resolveProviderSelection(config);`。
   - 删除 `selection.needsSelection` 分支，替换为：
     ```ts
     if (selection.items.length === 0) {
       throw new Error('配置中没有可用的 Provider');
     }
     const initialProvider = selection.items[0]!;
     ```
   - 修改 `<App .../>` 调用为：
     ```tsx
     <App
       initialProvider={initialProvider}
       allProviders={selection.items}
       version={APP_VERSION}
     />
     ```
5. 更新文件顶部 Description 注释（如提及「选择 Provider」需调整为「直接使用首个 Provider」）。

**验证：** `npx tsc -p tsconfig.json --noEmit` 编译通过；`npm run build` 成功；启动多 Provider 配置时不再弹选择界面（端到端验证在 T11）。

---

## T10: 单元测试 — config model 块解析

**文件：** `tests/config-loader.test.ts`
**依赖：** T3
**步骤：**
1. 新建测试文件（项目用 `bun test`，照搬现有 tests 目录风格）。
2. 用临时文件 + `loadConfig` 测试以下场景：
   - **场景 A（新格式 model 块）**：YAML 含一个 provider，其 `model:` 块有 `SMCODE_DEFAULT_HAIKU_MODEL: glm-5.2`、`SMCODE_DEFAULT_HAIKU_MODEL_NAME: glm-5.2-fast`、`SMCODE_MODEL: glm-5.2`。断言：`providers[0].model === 'glm-5.2'`，`providers[0].models` 含一项 `{value:'glm-5.2', label:'glm-5.2-fast'}`（注：SMCODE_MODEL 不进列表；若块内还有 OPUS 项则列表有对应数量）。
   - **场景 B（多模型）**：model 块含 HAIKU + OPUS + SONNET 三项 + 各自 NAME + SMCODE_MODEL。断言 `models.length === 3`，默认 `model === SMCODE_MODEL 值`。
   - **场景 C（旧格式字符串）**：`model: deepseek-chat`。断言 `providers[0].model === 'deepseek-chat'`，`providers[0].models === undefined`。
   - **场景 D（缺 NAME 回退）**：model 块某项只有 `SMCODE_DEFAULT_X_MODEL` 无 `_NAME`。断言该项 `label === value`。
   - **场景 E（错误：model 块为空）**：`model: {}`。断言抛 `ConfigError`。
   - **场景 F（错误：model 为数组）**：`model: [1,2]`。断言抛 `ConfigError`。
3. 测试用例名用中文描述，对齐项目既有测试风格。

**验证：** `bun test tests/config-loader.test.ts` 全部通过。

---

## T11: 单元测试 — menu 型命令注册

**文件：** `tests/menu-command.test.ts`
**依赖：** T5
**步骤：**
1. 新建测试文件。
2. 测试 `getCommands()` 返回值包含 `/providers` 与 `/models` 两条，且 `type === 'menu'`、`menu` 字段正确。
3. 测试 `findCommand('providers')` / `findCommand('models')` 命中。
4. 测试 `parseSlashCommand('/providers')` 返回 `{ command: {...menu...}, args: '' }`。
5. 测试 `generateCommandSuggestions('/mod')` 包含 models 命令（前缀匹配）。

**验证：** `bun test tests/menu-command.test.ts` 全部通过。

---

## T12: 集成手动验证

**文件：** 无（手动操作）
**依赖：** T8、T9
**步骤：**
1. 在 `.smcode/config.yaml` 中给 deepseek provider 添加 model 块（保留其它 provider 旧格式以验证兼容）：
   ```yaml
   - name: deepseek
     protocol: openai
     base_url: https://api.deepseek.com
     api_key: <现有key>
     thinking: true
     model:
       SMCODE_DEFAULT_HAIKU_MODEL: deepseek-chat
       SMCODE_DEFAULT_HAIKU_MODEL_NAME: 快速版
       SMCODE_DEFAULT_OPUS_MODEL: deepseek-reasoner
       SMCODE_DEFAULT_OPUS_MODEL_NAME: 推理版
       SMCODE_MODEL: deepseek-chat
   ```
2. `npm run build && npm start`。
3. 验证启动：直接进主界面（不弹选择），欢迎页显示 `deepseek` + `deepseek-chat`。
4. 输入 `/`，确认下拉菜单含 `/providers`、`/models`。
5. 输入 `/providers` + Enter，确认弹出双列 Provider 菜单；↑/↓ 移动高亮、Enter 切换、Esc 取消。
6. 输入 `/models` + Enter，确认弹出 deepseek 的两模型菜单（快速版/推理版）；切换后发一条消息验证回复来自新模型。
7. 输入 `/help`，确认输出含两条新命令。
8. 还原 `.smcode/config.yaml`（或保留，按用户意愿）。

**验证：** 上述 7 个手动检查点全部符合预期；对照 checklist.md 的端到端场景。

---

## 执行顺序

```
T1 ─┐
T6a ┤
    ├─→ T6 ─┐
T2 ─┤       │
    ├─→ T3 ─┼─→ T8 ─┐
T4 ─┤       │       │
    └─→ T5 ─┘       ├─→ T12（端到端）
T7（依赖 T1）────────┤
                    │
T9（依赖 T8）────────┘
T10（依赖 T3）— 独立测试，可在 T3 后任意时刻执行
T11（依赖 T5）— 独立测试，可在 T5 后任意时刻执行
```

关键依赖链：**T1+T6a → T6 → T8 → T9**（主线）与 **T2 → T3 → T8**（数据流）在 T8 汇合。T10/T11 是可并行的独立测试。建议执行顺序：T1 → T6a → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10 → T11 → T12。
