/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/plan/index.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: plan 命令元数据 + 懒加载入口
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** plan 命令元数据（handler 懒加载自 ./plan.js） */
const plan: SlashCommand = {
  type: 'local',
  name: 'plan',
  description: '进入规划模式（只读调研 + 产出计划）',
  load: () => import('./plan.js').then((m) => ({ handler: m.handler })),
};

export default plan;
