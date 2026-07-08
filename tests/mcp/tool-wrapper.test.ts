/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/mcp/tool-wrapper.test.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: MCPToolWrapper 单测——命名净化 / schema 透传 / 执行与异常包装
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { MCPToolWrapper, sanitizeName } from '../../src/mcp/tool-wrapper.js';
import type { MCPClient, MCPTool } from '../../src/mcp/client.js';

const CTX = { workDir: '.' };

/**
 * 构造一个 stub MCPClient，其 callTool 返回固定值或抛错
 * @param output - callTool 返回值
 * @param shouldThrow - 是否抛错
 * @returns 假 MCPClient 实例
 */
function makeStubClient(output: string, shouldThrow = false): MCPClient {
  return {
    name: 'stub',
    async connect() { /* no-op */ },
    getInstructions: () => '',
    async listTools() { return []; },
    async callTool() {
      if (shouldThrow) {
        throw new Error('boom');
      }
      return output;
    },
    async disconnect() { /* no-op */ },
  } as unknown as MCPClient;
}

describe('sanitizeName 命名净化', () => {
  it('点号替换为下划线', () => {
    expect(sanitizeName('git.hub', 'create.issue')).toBe('mcp__git_hub__create_issue');
  });

  it('合法字符（字母数字下划线连字符）不变形', () => {
    expect(sanitizeName('a-b', 'c_d')).toBe('mcp__a-b__c_d');
    expect(sanitizeName('server1', 'tool2')).toBe('mcp__server1__tool2');
  });

  it('空格与特殊符号替换', () => {
    expect(sanitizeName('my server', 'tool name')).toBe('mcp__my_server__tool_name');
    expect(sanitizeName('svr@v2', 't#1')).toBe('mcp__svr_v2__t_1');
  });
});

describe('MCPToolWrapper 字段', () => {
  const tool: MCPTool = {
    name: 'create.issue',
    description: 'Create a GitHub issue',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } } },
  };

  it('name 经净化后形如 mcp__<server>__<tool>', () => {
    const wrapper = new MCPToolWrapper(makeStubClient(''), 'github', tool);
    expect(wrapper.name).toBe('mcp__github__create_issue');
  });

  it('description 透传远端描述', () => {
    const wrapper = new MCPToolWrapper(makeStubClient(''), 'github', tool);
    expect(wrapper.description).toBe('Create a GitHub issue');
  });

  it('category 固定 command', () => {
    const wrapper = new MCPToolWrapper(makeStubClient(''), 'github', tool);
    expect(wrapper.category).toBe('command');
  });

  it('deferred 固定 true', () => {
    const wrapper = new MCPToolWrapper(makeStubClient(''), 'github', tool);
    expect(wrapper.deferred).toBe(true);
  });
});

describe('MCPToolWrapper schema 透传', () => {
  it('schema 直接返回远端原始 inputSchema（不裁剪）', () => {
    const inputSchema = { type: 'object', properties: { x: { type: 'string' } } };
    const tool: MCPTool = {
      name: 'x',
      description: 'desc',
      inputSchema,
    };
    const wrapper = new MCPToolWrapper(makeStubClient(''), 'srv', tool);
    // 严格相等（同一对象引用，透传）
    expect(wrapper.schema()).toBe(inputSchema);
  });
});

describe('MCPToolWrapper execute', () => {
  it('调用成功返回 client.callTool 的结果', async () => {
    const tool: MCPTool = { name: 'echo', description: 'd', inputSchema: {} };
    const wrapper = new MCPToolWrapper(makeStubClient('result-text'), 'srv', tool);

    const result = await wrapper.execute({ msg: 'hi' }, CTX);
    expect(result.isError).toBe(false);
    expect(result.output).toBe('result-text');
  });

  it('client.callTool 抛错时包装成 isError 结果', async () => {
    const tool: MCPTool = { name: 'boom', description: 'd', inputSchema: {} };
    const wrapper = new MCPToolWrapper(makeStubClient('', true), 'srv', tool);

    const result = await wrapper.execute({}, CTX);
    expect(result.isError).toBe(true);
    expect(result.output).toContain('MCP tool error');
    expect(result.output).toContain('boom');
  });

  it('execute 永远 resolve（不 reject）', async () => {
    const tool: MCPTool = { name: 'x', description: 'd', inputSchema: {} };
    const wrapper = new MCPToolWrapper(makeStubClient('', true), 'srv', tool);

    // 不应 reject
    await expect(wrapper.execute({}, CTX)).resolves.toBeDefined();
  });
});
