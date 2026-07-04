/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/status/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: status 命令元数据 + 懒加载入口
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** status 命令元数据（handler 懒加载自 ./status.js） */
const status: SlashCommand = {
  type: 'local',
  name: 'status',
  description: '显示当前 Provider、模型与 token 用量',
  load: () => import('./status.js').then((m) => ({ handler: m.handler })),
};

export default status;
