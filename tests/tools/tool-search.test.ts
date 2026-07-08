/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/tool-search.test.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ToolSearchTool 单测——关键词检索与 select: 精确激活
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { ToolRegistry } from '../../src/tools/registry.js';
import { ToolSearchTool } from '../../src/tools/tool-search.js';
import type { Tool, ToolResult } from '../../src/tools/types.js';

/**
 * 构造一个最小化的假 deferred 工具
 * @param name - 工具名
 * @param description - 工具描述
 * @returns 假 deferred 工具实例
 */
function makeDeferredTool(name: string, description: string): Tool {
  return {
    name,
    description,
    category: 'command',
    deferred: true,
    schema: () => ({ type: 'object', properties: { x: { type: 'string' } } }),
    execute: async (): Promise<ToolResult> => ({ output: 'ok', isError: false }),
  };
}

/**
 * 构造一个注册了若干 deferred 工具的注册中心 + ToolSearch 实例
 * @param tools - 要注册的 deferred 工具列表
 * @returns { registry, search } 二元组
 */
function setup(tools: Tool[]): { registry: ToolRegistry; search: ToolSearchTool } {
  const registry = new ToolRegistry();
  for (const tool of tools) {
    registry.register(tool);
  }
  const search = new ToolSearchTool(registry);
  return { registry, search };
}

const CTX = { workDir: '.' };

describe('ToolSearchTool 关键词检索', () => {
  it('空 query 返回错误', async () => {
    const { search } = setup([]);
    const result = await search.execute({ query: '' }, CTX);
    expect(result.isError).toBe(true);
    expect(result.output).toContain('query is required');
  });

  it('关键词命中返回名称与描述列表', async () => {
    const { search } = setup([
      makeDeferredTool('mcp__github__create_issue', 'Create a GitHub issue'),
      makeDeferredTool('mcp__slack__send_msg', 'Send a Slack message'),
    ]);

    const result = await search.execute({ query: 'github' }, CTX);
    expect(result.isError).toBe(false);
    expect(result.output).toContain('mcp__github__create_issue');
    expect(result.output).not.toContain('mcp__slack__send_msg');
  });

  it('关键词检索不激活工具', async () => {
    const { search, registry } = setup([
      makeDeferredTool('mcp__github__x', 'GitHub tool'),
    ]);

    await search.execute({ query: 'github' }, CTX);
    expect(registry.isDiscovered('mcp__github__x')).toBe(false);
  });

  it('关键词无命中返回提示文案', async () => {
    const { search } = setup([makeDeferredTool('mcp__x__y', 'desc')]);

    const result = await search.execute({ query: 'nomatch' }, CTX);
    expect(result.isError).toBe(false);
    expect(result.output).toContain('No deferred tools matched');
  });
});

describe('ToolSearchTool select 精确激活', () => {
  it('select:name 返回 schema 并激活', async () => {
    const { search, registry } = setup([
      makeDeferredTool('mcp__github__create_issue', 'Create issue'),
    ]);

    const result = await search.execute(
      { query: 'select:mcp__github__create_issue' },
      CTX,
    );
    expect(result.isError).toBe(false);
    expect(result.output).toContain('mcp__github__create_issue');
    expect(result.output).toContain('input_schema');
    expect(registry.isDiscovered('mcp__github__create_issue')).toBe(true);
  });

  it('select: 多个工具名逗号分隔', async () => {
    const { search, registry } = setup([
      makeDeferredTool('mcp__a__x', 'A tool'),
      makeDeferredTool('mcp__b__y', 'B tool'),
    ]);

    const result = await search.execute(
      { query: 'select:mcp__a__x,mcp__b__y' },
      CTX,
    );
    expect(result.isError).toBe(false);
    expect(result.output).toContain('mcp__a__x');
    expect(result.output).toContain('mcp__b__y');
    expect(registry.isDiscovered('mcp__a__x')).toBe(true);
    expect(registry.isDiscovered('mcp__b__y')).toBe(true);
  });

  it('select: 不存在的工具名返回提示（不报错）', async () => {
    const { search } = setup([]);

    const result = await search.execute(
      { query: 'select:not-exist' },
      CTX,
    );
    expect(result.isError).toBe(false);
    expect(result.output).toContain('No deferred tools found matching');
    expect(result.output).toContain('not-exist');
  });

  it('select: 激活后下一轮 getToolsForOpenAI 包含该工具', async () => {
    const { search, registry } = setup([
      makeDeferredTool('mcp__github__x', 'GitHub tool'),
    ]);

    expect(registry.getToolsForOpenAI()).toHaveLength(0);
    await search.execute({ query: 'select:mcp__github__x' }, CTX);
    expect(registry.getToolsForOpenAI()).toHaveLength(1);
  });

  it('select: 空名字列表返回错误', async () => {
    const { search } = setup([]);
    const result = await search.execute({ query: 'select:' }, CTX);
    expect(result.isError).toBe(true);
    expect(result.output).toContain('requires at least one tool name');
  });
});

describe('ToolSearchTool 元信息', () => {
  it('name 为 ToolSearch，category 为 read，system 为 true', () => {
    const { search } = setup([]);
    expect(search.name).toBe('ToolSearch');
    expect(search.category).toBe('read');
    expect(search.system).toBe(true);
    // ToolSearch 自身不是 deferred（启动即对模型可见）
    expect(search.deferred).toBeUndefined();
  });

  it('schema 含 query 必填字段与 max_results 可选字段', () => {
    const { search } = setup([]);
    const schema = search.schema() as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(schema.properties.query).toBeDefined();
    expect(schema.properties.max_results).toBeDefined();
    expect(schema.required).toContain('query');
  });
});
