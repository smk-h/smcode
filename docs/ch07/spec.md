# 模型与供应商运行时切换 Spec

## 背景

smcode 目前在**启动时**完成 Provider 选择：当 `.smcode/config.yaml` 配置了多个 Provider 时，会渲染一个全屏的 `ProviderSelector` 让用户选一个，然后带着这个固定的 Provider + 单一模型进入主对话界面，整个会话期间不可变更。每个 Provider 在配置中只能声明**一个**模型（`model: <字符串>`）。

实际使用中，用户常常需要在对话过程中：
- 在多个 Provider 之间临时切换（如 deepseek → ollama 本地）；
- 在同一个 Provider 下切换不同模型（如 glm-5.2 ↔ glm-5.2[1M] 上下文版本）。

参考 Claude Code 的 `/model` 命令——它在对话中按下回车后弹出一个模型选择菜单，上下键选中、回车确认，立即生效。smcode 需要同等的运行时切换能力。

## 目标

- 让用户在对话过程中通过斜杠命令切换 Provider 和 Model，**无需重启**。
- 支持**同一 Provider 配置多个可选模型**，通过 `/models` 菜单选择。
- 去掉启动时的全屏 Provider 选择流程，启动即直接进入主界面。
- 切换菜单的视觉与交互对齐 Claude Code `/model` 命令（双列展示、选中高亮、回车确认）。

## 功能需求

- F1：移除启动时的 Provider 选择流程
  - 应用启动时不再渲染全屏 `ProviderSelector`；直接使用配置中第一个 Provider 进入主界面。
  - 启动入口（`main`）的「多 Provider 时弹选择框」分支被移除；单/多 Provider 统一直接进入。
  - `ProviderSelector` 组件可保留源码但不再被启动流程调用。

- F2：支持每个 Provider 配置多个模型
  - `.smcode/config.yaml` 中每个 Provider 条目支持一个 `model:` 子块，块内以 `SMCODE_DEFAULT_*_MODEL` 风格的键声明可选模型，`SMCODE_DEFAULT_*_MODEL_NAME` 为其显示名，`SMCODE_MODEL` 为默认模型。
  - 保留旧的单字符串 `model: <名称>` 写法以向后兼容；当未声明 `model:` 块时，该 Provider 视为仅有一个模型（即旧 `model` 字段值），`/models` 仍可弹出但只有一项。
  - 多模型声明只在「当前 Provider 内部」生效；不同 Provider 各自维护自己的可选模型列表，互不影响。
  - 模型块仅作为「可切换模型列表」使用，**不**引入 haiku/opus/sonnet 三档任务调度逻辑（agent 仍为单模型架构）。

- F3：新增 `/providers` 斜杠命令
  - 当 `/providers` 输入完整（无参数）并按下回车后，在输入框下方弹出 Provider 选择菜单。
  - 菜单为双列展示：第一列 Provider 名称，第二列简介说明（来自配置中的协议/模型摘要）。
  - 上下方向键移动高亮，回车确认选中；选中项整行高亮（对齐 Claude Code 选中色）。
  - 选中后切换当前生效的 Provider：当前会话的下一条消息起使用新 Provider。切换后默认选中该 Provider 配置中的默认模型（`SMCODE_MODEL` 或旧 `model` 字段）。

- F4：新增 `/models` 斜杠命令
  - 当 `/models` 输入完整（无参数）并按下回车后，在输入框下方弹出**当前 Provider** 的可选模型菜单。
  - 菜单双列展示：第一列模型显示名（`*_NAME`，缺省时回退到模型实际名），第二列模型实际名（标识）。
  - 上下方向键移动高亮，回车确认；选中项整行高亮。
  - 选中后切换当前生效模型：当前会话的下一条消息起使用新模型。
  - 若当前 Provider 仅有一个模型（旧单 `model` 写法），菜单仍可弹出，列表仅一项。

- F5：切换立即生效且会话内持续
  - Provider 或 Model 切换后，**下一条**用户消息即用新配置发起请求；正在进行的回复不受影响（不在流式中途切换）。
  - 切换结果在**当前会话**内持续有效；切换后输入框清空，菜单关闭，回到普通对话状态。
  - 切换成功后给出一条简短的系统提示消息（如「Provider: deepseek · Model: glm-5.2」），追加到展示区。

- F6：菜单交互细节（对齐 Claude Code 风格）
  - 菜单弹出后拦截方向键、回车、Esc；Esc 关闭菜单不切换。
  - 上下键在列表内循环（到顶转到底、到底转到顶）。
  - 菜单弹出时不影响顶部欢迎页与历史消息展示，菜单叠在输入框下方区域。
  - 菜单配色：选中行使用与现有斜杠命令菜单一致的 `suggestion` 高亮色；非选中行使用 `dim` 暗淡色。

- F7：斜杠命令系统集成
  - `/providers` 与 `/models` 注册进现有斜杠命令系统（`BUILTIN_COMMANDS`），出现在 `/help` 与 `/` 菜单中。
  - 两者的执行不是「立即执行」也不是「提示注入」，而是「打开一个内嵌的选择菜单」——这是现有命令系统尚未支持的执行类型，需要扩展命令类型联合（增加一类「菜单型」命令）与 app 层的执行分发。

## 非功能需求

- N1：向后兼容——未配置 `model:` 块的旧 `config.yaml` 必须继续正常工作，不报错。
- N2：不破坏现有斜杠命令系统（clear/help/status/hello/review）的行为。
- N3：切换不引入新的进程或重启；纯内存状态变更。
- N4：所有新增/修改代码遵循项目既有 TypeScript 风格与注释规范（头部版权注释、JSDoc）。
- N5：配置解析错误（如 `model:` 块格式非法）给出清晰的 `ConfigError`，启动失败时打印可读错误信息。

## 不做的事

- 不持久化切换结果到 `config.yaml`（切换仅影响当前会话，重启回退到配置默认）。
- 不引入 haiku/opus/sonnet 三档任务调度（不修改 agent 层的模型选择逻辑）。
- 不支持 `/providers <名称>` / `/models <名称>` 形式的参数直选（本章只做菜单交互；参数形式留待后续）。
- 不在菜单中做字符级搜索过滤（上下键遍历全部条目即可）。
- 不删除 `ProviderSelector` 组件源码（仅解除启动流程的调用）。
- 不修改 Provider 协议层（`OpenAIProvider` 内部仍按构造时配置发请求；运行时切换通过「重建 Provider 实例」或「可变模型字段」实现，具体见 plan）。
- 不实现 `/model`（单数）命令——本章命令名为 `/models`（复数），与「列出多个模型」语义一致。

## 验收标准

- AC1（F1）：配置含多个 Provider 时，启动不再出现全屏选择界面，直接进入主界面并使用第一个 Provider；顶部欢迎页显示该 Provider 名与默认模型名。

- AC2（F2）：在 `config.yaml` 中给某 Provider 添加 `model:` 块（含至少两个 `SMCODE_DEFAULT_*_MODEL` 键 + `SMCODE_MODEL` 默认）后，应用正常启动，该 Provider 在 `/models` 菜单中展示出对应数量的可选模型。

- AC3（F2 向后兼容）：使用旧的「单 `model:` 字符串」配置，应用正常启动，`/models` 菜单列出且仅列出一个模型。

- AC4（F3）：输入 `/providers` 并回车，输入框下方出现双列 Provider 列表；↑/↓ 移动高亮、回车选中后菜单消失，当前 Provider 切换为新选中的，展示区出现系统提示确认。

- AC5（F4）：输入 `/models` 并回车，输入框下方出现当前 Provider 的模型列表（双列）；↑/↓ 切换、回车选中后菜单消失，模型切换完成，展示区出现系统提示确认。

- AC6（F5）：切换 Provider 或 Model 后，发送下一条消息，回复来自新配置（可通过回复内容或 `/status` 命令显示的 Provider/Model 名验证）。

- AC7（F6）：菜单打开后按 Esc，菜单关闭、不做任何切换、输入框清空回到普通态。

- AC8（F6 配色）：菜单选中行高亮颜色与现有 `/` 命令菜单的高亮色一致（`suggestion` 色），非选中行为 `dim` 色。

- AC9（F7）：`/help` 输出包含 `/providers` 与 `/models` 两行；仅输入 `/` 时下拉命令列表也包含这两项。

- AC10（N1）：不修改旧格式 `config.yaml`，现有所有功能（对话、工具、clear/status/help 等）行为不变。

- AC11（端到端）：从默认 Provider 用 `/providers` 切到另一个 Provider，再用 `/models` 切到该 Provider 的另一个模型，发送「你是哪个模型」类问题，回复与切换后的配置一致。
