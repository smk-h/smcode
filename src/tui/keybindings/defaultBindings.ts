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
      // 权限模式循环切换（ch13 新增：default → acceptEdits → plan → default）
      'shift+tab': 'chat:cycleMode',
      // 命令菜单导航
      'up': 'chat:navigateUp',
      'down': 'chat:navigateDown',
      // 发送 / 命令执行
      'enter': 'chat:submit',
      // 删除末位字符
      'backspace': 'chat:backspace',
    },
  },
];
