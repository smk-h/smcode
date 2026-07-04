/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/help/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: help 命令元数据 + 懒加载入口
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** help 命令元数据（handler 懒加载自 ./help.js） */
const help: SlashCommand = {
  type: 'local',
  name: 'help',
  aliases: ['?', 'h'],
  description: '列出全部可用命令',
  load: () => import('./help.js').then((m) => ({ handler: m.handler })),
};

export default help;
