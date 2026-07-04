/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/help/help.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: help 命令 handler 实现——列出全部可用命令
 * ======================================================
 */

import type { LocalCommandHandler } from '../types.js';

/**
 * help 命令 handler：列出全部可用命令
 * @param ctx - 命令执行上下文
 * @returns 命令列表文本
 */
export const handler: LocalCommandHandler = (ctx) => {
  const lines = ctx.commands.map((cmd) => {
    const aliasText = cmd.aliases && cmd.aliases.length > 0
      ? ` (别名: ${cmd.aliases.join(', ')})`
      : '';
    return `/${cmd.name}${aliasText} — ${cmd.description}`;
  });
  return ['可用命令：', ...lines].join('\n');
};
