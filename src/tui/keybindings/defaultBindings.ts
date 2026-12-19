/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/keybindings/defaultBindings.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 默认按键绑定表——Global 与 Chat 两个 context
 * ======================================================
 */

import type { KeybindingBlock } from './types.js';

/**
 * 当前 Node.js 主次版本号（用于 VT 模式能力检测）
 */
const [NODE_MAJOR, NODE_MINOR] = process.versions.node.split('.').map((n) => Number(n));

/**
 * 终端是否支持 VT 模式（决定 Shift+Tab 等纯修饰键组合能否被识别）
 *
 * 背景：Windows Terminal / conhost 需要应用侧启用 VT（Virtual Terminal）模式，
 * 才会为 Shift+Tab 等纯修饰键组合发送带修饰信息的转义序列（如 \x1b[Z）；
 * 否则 Shift+Tab 退化为普通 \t，与 Tab 无法区分。
 *
 * Node.js 在 22.17.0 / 24.2.0 起默认启用 VT 模式：
 *   https://github.com/nodejs/node/pull/58358
 * macOS/Linux 终端天然支持，不受 Node 版本影响。
 *
 * 对齐 Claude Code defaultBindings.ts 的 SUPPORTS_TERMINAL_VT_MODE 判定。
 */
const SUPPORTS_TERMINAL_VT_MODE =
  process.platform !== 'win32' ||
  (NODE_MAJOR === 22 && NODE_MINOR >= 17) ||
  (NODE_MAJOR === 24 && NODE_MINOR >= 2) ||
  NODE_MAJOR > 24;

/**
 * 权限模式循环切换键
 *
 * - 支持 VT 模式（macOS/Linux 或 Windows + Node 22.17+/24.2+）：shift+tab
 * - Windows + 旧 Node（VT 模式不可用）：meta+m（Alt+M）回退
 *   Alt+字母 发送 \x1b m（ESC + m），是基础 ANSI 序列，不依赖 VT 模式
 *
 * 对齐 Claude Code 的 MODE_CYCLE_KEY 方案。
 */
const MODE_CYCLE_KEY = SUPPORTS_TERMINAL_VT_MODE ? 'shift+tab' : 'meta+m';

/**
 * 默认按键绑定
 *
 * 按上下文分组：Global 兜底、Chat 为对话态主上下文。
 * 按键描述字符串在 resolver 内被 parseKeystroke 解析。
 * 新增按键只需在此表加一行绑定，并注册对应 action handler。
 */
export const DEFAULT_BINDINGS: readonly KeybindingBlock[] = [
  {
    context: 'Global',
    bindings: {
      // 中断或退出（handler 内部按 loading 分流）
      'ctrl+c': 'app:interrupt',
    },
  },
  {
    context: 'Chat',
    bindings: {
      // 中断循环 / 关闭菜单
      'escape': 'chat:cancel',
      // 切换详情展开模式
      'ctrl+o': 'chat:toggleVerbose',
      // 命令补全（菜单存在时）
      'tab': 'chat:complete',
      // 权限模式循环切换（ch13：shift+tab 或旧 Node Windows 下回退 meta+m）
      [MODE_CYCLE_KEY]: 'chat:cycleMode',
      // 命令菜单导航
      'up': 'chat:navigateUp',
      'down': 'chat:navigateDown',
      // 输入框内光标左右移动
      'left': 'chat:cursorLeft',
      'right': 'chat:cursorRight',
      // 发送 / 命令执行
      'enter': 'chat:submit',
      // 删除末位字符
      'backspace': 'chat:backspace',
    },
  },
];

/**
 * 供 UI 层显示当前模式切换键（ModeIndicator / 帮助提示用）
 */
export const MODE_CYCLE_KEY_LABEL = SUPPORTS_TERMINAL_VT_MODE ? 'shift+tab' : 'alt+m';
