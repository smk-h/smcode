/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/clear/clear.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: clear 命令 handler 实现——清空对话与重置会话
 * ======================================================
 */

import type { LocalCommandHandler } from '../types.js';

/**
 * clear 命令 handler：清空展示消息、重建会话、返回提示
 * @param ctx - 命令执行上下文
 * @returns 提示文本
 */
export const handler: LocalCommandHandler = (ctx) => {
  ctx.clearDisplayMessages();
  ctx.resetSession();
  return '对话已清空';
};
