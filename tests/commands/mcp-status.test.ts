/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/commands/mcp-status.test.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: /status 命令 MCP 行单测（ch17：servers 改为 McpServerEntry[]）
 *
 *              注：ch17 把 /mcp 从 local 命令改为 menu 命令（无 handler），
 *              原 /mcp handler 测试已移除；本文件仅保留 /status 的 MCP 行。
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { handler as statusHandler } from '../../src/commands/status/status.js';
import type { CommandContext, LocalCommandHandler } from '../../src/commands/types.js';
import type { McpServerEntry } from '../../src/mcp/types.js';

/**
 * 构造一个最小化的 CommandContext（只填 /status 用到的字段）
 * @param mcpInfo - MCP 概览信息
 * @returns 命令上下文
 */
function makeCtx(
  mcpInfo:
    | {
        servers: McpServerEntry[];
        toolCount: number;
      }
    | null,
): CommandContext {
  return {
    clearDisplayMessages: () => {},
    resetSession: () => {},
    tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    providerName: 'test',
    modelName: 'test-model',
    iteration: 0,
    commands: [],
    permissionMode: 'default',
    enterPlanMode: () => {},
    setPermissionMode: () => {},
    addSystemReminder: () => {},
    workDir: '.',
    planSlug: 'test',
    mcpInfo,
  } as unknown as CommandContext;
}

/** 构造一个 connected 态的 McpServerEntry（测试数据用） */
function makeServer(name: string): McpServerEntry {
  return {
    name,
    scope: 'project',
    configFilePath: `/tmp/${name}.yaml`,
    transport: 'stdio',
    command: 'node',
    status: { type: 'connected' },
    tools: [],
  };
}

describe('/status 命令 MCP 行', () => {
  const handler = statusHandler as LocalCommandHandler;

  it('无连接时 MCP 行显示 0 server(s), 0 tool(s)', () => {
    const output = handler(makeCtx(null)) as string;
    expect(output).toContain('MCP: 0 server(s), 0 tool(s)');
  });

  it('有连接时 MCP 行显示实际数量', () => {
    const output = handler(
      makeCtx({ servers: [makeServer('a'), makeServer('b')], toolCount: 10 }),
    ) as string;
    expect(output).toContain('MCP: 2 server(s), 10 tool(s)');
  });

  it('保留既有 Provider/Model/Token/迭代 行', () => {
    const output = handler(makeCtx(null)) as string;
    expect(output).toContain('Provider:');
    expect(output).toContain('Model:');
    expect(output).toContain('Token 用量:');
    expect(output).toContain('当前迭代轮次:');
  });
});
