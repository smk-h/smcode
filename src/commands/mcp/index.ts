/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/mcp/index.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: mcp 命令元数据 + 懒加载入口（ch16）
 *
 *              /mcp  查看已连接的 MCP server 与工具总数
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** mcp 命令元数据（handler 懒加载自 ./mcp.js） */
const mcp: SlashCommand = {
  type: 'local',
  name: 'mcp',
  description: '查看已连接的 MCP server 与工具总数',
  load: () => import('./mcp.js').then((m) => ({ handler: m.handler })),
};

export default mcp;
