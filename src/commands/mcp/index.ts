/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/mcp/index.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: mcp 命令元数据（menu 型，ch17 改型）
 *
 *              /mcp  打开 MCP server 管理面板（查看 / 重连 / 禁用）
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** mcp 命令：打开 MCP 管理面板（多级交互：列表 / 详情 / 工具 / 重连 / 禁用） */
const mcp: SlashCommand = {
  type: 'menu',
  menu: 'mcp',
  name: 'mcp',
  description: '管理 MCP server（查看 / 重连 / 禁用）',
};

export default mcp;
