/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/permissions/index.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: permissions 命令元数据 + 懒加载入口（ch15）
 *
 *              /permissions        显示当前权限模式 + 用法
 *              /permissions mode <name>  切换到指定模式
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** permissions 命令元数据（handler 懒加载自 ./permissions.js） */
const permissions: SlashCommand = {
  type: 'local',
  name: 'permissions',
  aliases: ['perm'],
  description: '查看或设置权限模式（/permissions [mode <default|acceptEdits|plan|bypassPermissions>]）',
  load: () => import('./permissions.js').then((m) => ({ handler: m.handler })),
};

export default permissions;
