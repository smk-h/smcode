/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/clear/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: clear 命令元数据 + 懒加载入口
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** clear 命令元数据（handler 懒加载自 ./clear.js） */
const clear: SlashCommand = {
  type: 'local',
  name: 'clear',
  aliases: ['cls'],
  description: '清空当前对话并重置会话历史',
  load: () => import('./clear.js').then((m) => ({ handler: m.handler })),
};

export default clear;
