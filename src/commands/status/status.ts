/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/status/status.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: status 命令 handler 实现——显示当前 Provider、模型与 token 用量
 * ======================================================
 */

import type { LocalCommandHandler } from '../types.js';

/**
 * status 命令 handler：显示当前 Provider、模型与 token 用量
 * @param ctx - 命令执行上下文
 * @returns 状态信息文本
 */
export const handler: LocalCommandHandler = (ctx) => {
  const lines = [
    `Provider: ${ctx.providerName}`,
    `Model: ${ctx.modelName}`,
    `Token 用量: prompt=${ctx.tokenUsage.promptTokens}, completion=${ctx.tokenUsage.completionTokens}, total=${ctx.tokenUsage.totalTokens}`,
    `当前迭代轮次: ${ctx.iteration}`,
    `MCP: ${ctx.mcpInfo ? ctx.mcpInfo.servers.length : 0} server(s), ${ctx.mcpInfo ? ctx.mcpInfo.toolCount : 0} tool(s)`,
  ];
  return lines.join('\n');
};
