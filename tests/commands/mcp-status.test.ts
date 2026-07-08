/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/commands/mcp-status.test.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: /mcp 与 /status 命令 handler 单测（ch16 MCP 概览行）
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { handler as mcpHandler } from '../../src/commands/mcp/mcp.js';
import { handler as statusHandler } from '../../src/commands/status/status.js';
import type { CommandContext, LocalCommandHandler } from '../../src/commands/types.js';

/**
 * 构造一个最小化的 CommandContext（只填 /mcp 与 /status 用到的字段）
 * @param mcpInfo - MCP 概览信息
 * @returns 命令上下文
 */
function makeCtx(
  mcpInfo:
    | {
        servers: string[];
        toolCount: number;
        tools?: { serverName: string; name: string; description: string }[];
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

describe('/mcp 命令 handler', () => {
  const handler = mcpHandler as LocalCommandHandler;

  it('无连接时输出"未连接任何 MCP server"', () => {
    const output = handler(makeCtx(null));
    expect(output).toBe('未连接任何 MCP server');
  });

  it('servers 为空数组时也输出"未连接"', () => {
    const output = handler(makeCtx({ servers: [], toolCount: 0 }));
    expect(output).toBe('未连接任何 MCP server');
  });

  it('有连接时列出 server 名与工具总数', () => {
    const output = handler(
      makeCtx({ servers: ['everything', 'context7'], toolCount: 15 }),
    );
    expect(output).toContain('MCP servers (2):');
    expect(output).toContain('· everything');
    expect(output).toContain('· context7');
    expect(output).toContain('工具总数: 15');
  });

  it('单个 server 输出格式正确', () => {
    const output = handler(
      makeCtx({ servers: ['github'], toolCount: 3 }),
    );
    expect(output).toContain('MCP servers (1):');
    expect(output).toContain('· github');
    expect(output).toContain('工具总数: 3');
  });

  it('有工具清单时按 server 分组列出工具名与描述', () => {
    const output = handler(
      makeCtx({
        servers: ['context7'],
        toolCount: 2,
        tools: [
          { serverName: 'context7', name: 'resolve-library-id', description: '解析库名' },
          { serverName: 'context7', name: 'get-library-docs', description: '' },
        ],
      }),
    );
    expect(output).toContain('· context7');
    expect(output).toContain('- resolve-library-id — 解析库名');
    // 描述为空时不追加 — 说明
    expect(output).toContain('- get-library-docs');
    expect(output).not.toContain('get-library-docs —');
  });

  it('tools 缺省时退化为只显示 server 名与总数', () => {
    const output = handler(
      makeCtx({ servers: ['context7'], toolCount: 2 }),
    );
    expect(output).toContain('· context7');
    expect(output).toContain('工具总数: 2');
    expect(output).not.toContain('- ');
  });

  it('多行长描述被压成单行摘要并截断', () => {
    const longDesc = 'Resolves a package/product name to a Context7-compatible library ID.\n'
      + 'You MUST call this function before Query Documentation.\n'
      + 'Each result includes:\n- Library ID\n- Name\n- Description';
    const output = handler(
      makeCtx({
        servers: ['context7'],
        toolCount: 1,
        tools: [{ serverName: 'context7', name: 'resolve-library-id', description: longDesc }],
      }),
    );
    // 多行折叠为单空格，不再出现换行后的 "Each result" 另起
    const toolLine = output
      .split('\n')
      .find((l) => l.includes('resolve-library-id —'));
    expect(toolLine).toBeDefined();
    expect(toolLine!).not.toContain('\n');
    // 截断后以省略号收尾
    expect(toolLine!.endsWith('…')).toBe(true);
    // 整行宽度受限（前缀 + 名字 + 描述 + 省略号）
    expect(toolLine!.length).toBeLessThan(130);
  });
});

describe('/status 命令 MCP 行', () => {
  const handler = statusHandler as LocalCommandHandler;

  it('无连接时 MCP 行显示 0 server(s), 0 tool(s)', () => {
    const output = handler(makeCtx(null)) as string;
    expect(output).toContain('MCP: 0 server(s), 0 tool(s)');
  });

  it('有连接时 MCP 行显示实际数量', () => {
    const output = handler(
      makeCtx({ servers: ['a', 'b'], toolCount: 10 }),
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
