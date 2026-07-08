/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/mcp/mcp.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: mcp 命令 handler 实现——展示已连接的 MCP server、各 server 提供的工具
 * ======================================================
 */

import type { LocalCommandHandler } from '../types.js';

/** 描述压成一行后的最大保留长度（超长截断加省略号） */
const DESC_MAX_WIDTH = 80;

/**
 * 把远端工具的多行/多段落 description 压成单行摘要
 *
 * MCP server（如 context7）常把使用说明写成多段带换行的长文本，
 * 直接拼进 /mcp 列表会刷屏。这里：折叠所有空白为单空格取第一句/第一行，
 * 再按 DESC_MAX_WIDTH 截断加省略号。
 *
 * @param raw - 远端原始描述（可能含 \n / 多段）
 * @returns 单行摘要（可能为空串）
 */
function summarizeDescription(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (collapsed === '') {
    return '';
  }
  if (collapsed.length <= DESC_MAX_WIDTH) {
    return collapsed;
  }
  return collapsed.slice(0, DESC_MAX_WIDTH - 1) + '…';
}

/**
 * mcp 命令 handler：展示已连接的 MCP server 列表与每个 server 提供的工具
 *
 * 无连接时回"未连接任何 MCP server"；有连接时按 server 分组列出工具名
 * （描述非空时追加一行说明）。tools 缺省（旧调用方）时退化为只显示总数。
 * @param ctx - 命令执行上下文（读 mcpInfo）
 * @returns 状态信息文本
 */
export const handler: LocalCommandHandler = (ctx) => {
  const info = ctx.mcpInfo;

  if (info === null || info.servers.length === 0) {
    return '未连接任何 MCP server';
  }

  const lines = [`MCP servers (${info.servers.length}):`];
  const tools = info.tools ?? [];

  // 按 server 分组展示工具（保持 servers 的连接顺序）
  for (const serverName of info.servers) {
    lines.push(`  · ${serverName}`);
    const serverTools = tools.filter((t) => t.serverName === serverName);
    for (const tool of serverTools) {
      const desc = summarizeDescription(tool.description);
      if (desc !== '') {
        lines.push(`      - ${tool.name} — ${desc}`);
      } else {
        lines.push(`      - ${tool.name}`);
      }
    }
  }

  lines.push(`工具总数: ${info.toolCount}`);
  return lines.join('\n');
};
