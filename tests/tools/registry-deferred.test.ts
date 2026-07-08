/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/registry-deferred.test.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ToolRegistry ch16 延迟加载与检索 API 单测
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { ToolRegistry } from '../../src/tools/registry.js';
import type { Tool, ToolResult } from '../../src/tools/types.js';

/**
 * 构造一个最小化的假工具，用于 deferred 测试
 * @param name - 工具名
 * @param description - 工具描述
 * @param deferred - 是否延迟加载
 * @returns 假工具实例
 */
function makeTool(name: string, description: string, deferred?: boolean): Tool {
  return {
    name,
    description,
    category: 'command',
    ...(deferred !== undefined ? { deferred } : {}),
    schema: () => ({ type: 'object', properties: {} }),
    execute: async (): Promise<ToolResult> => ({ output: 'ok', isError: false }),
  };
}

describe('ToolRegistry deferred 延迟加载', () => {
  it('deferred 工具默认不进 getToolsForOpenAI', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('Normal', '普通工具'));
    registry.register(makeTool('Deferred', '延迟工具', true));

    const defs = registry.getToolsForOpenAI();
    const names = defs.map((d) => d.function.name);
    expect(names).toContain('Normal');
    expect(names).not.toContain('Deferred');
  });

  it('deferred 工具仍出现在 listTools', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('Deferred', '延迟工具', true));

    expect(registry.listTools()).toHaveLength(1);
  });

  it('markDiscovered 后 deferred 工具进入 getToolsForOpenAI', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('Deferred', '延迟工具', true));

    expect(registry.getToolsForOpenAI()).toHaveLength(0);
    registry.markDiscovered('Deferred');
    expect(registry.getToolsForOpenAI()).toHaveLength(1);
    expect(registry.isDiscovered('Deferred')).toBe(true);
  });

  it('未声明 deferred 的内置工具始终可见', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('ReadFile', '读文件'));

    expect(registry.getToolsForOpenAI()).toHaveLength(1);
    // markDiscovered 对非 deferred 工具无影响（它本来就可见）
    registry.markDiscovered('ReadFile');
    expect(registry.getToolsForOpenAI()).toHaveLength(1);
  });
});

describe('ToolRegistry deferred 检索 API', () => {
  it('getDeferredToolNames 返回所有 deferred 工具名', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('Normal', '普通'));
    registry.register(makeTool('GitHub', 'GitHub 工具', true));
    registry.register(makeTool('Slack', 'Slack 工具', true));

    const names = registry.getDeferredToolNames().sort();
    expect(names).toEqual(['GitHub', 'Slack']);
  });

  it('getDeferredTools 返回所有 deferred 工具实例', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('GitHub', 'GitHub', true));

    const tools = registry.getDeferredTools();
    expect(tools).toHaveLength(1);
    expect(tools[0]!.name).toBe('GitHub');
  });

  it('searchDeferred 按关键词命中 name', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('mcp__github__create_issue', '创建 issue', true));
    registry.register(makeTool('mcp__slack__send_msg', '发消息', true));

    const matched = registry.searchDeferred('github');
    expect(matched).toHaveLength(1);
    expect(matched[0]!.name).toBe('mcp__github__create_issue');
  });

  it('searchDeferred 按关键词命中 description', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('mcp__x__tool1', 'GitHub repository 管理', true));
    registry.register(makeTool('mcp__x__tool2', '无关工具', true));

    const matched = registry.searchDeferred('github');
    expect(matched).toHaveLength(1);
    expect(matched[0]!.name).toBe('mcp__x__tool1');
  });

  it('searchDeferred 不返回已激活的工具', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('mcp__github__x', 'GitHub', true));
    registry.markDiscovered('mcp__github__x');

    const matched = registry.searchDeferred('github');
    expect(matched).toHaveLength(0);
  });

  it('searchDeferred 尊重 maxResults 上限', () => {
    const registry = new ToolRegistry();
    for (let i = 0; i < 10; i++) {
      registry.register(makeTool(`mcp__s__tool${i}`, `github ${i}`, true));
    }

    expect(registry.searchDeferred('github', 3)).toHaveLength(3);
    expect(registry.searchDeferred('github', 5)).toHaveLength(5);
  });

  it('findDeferredByNames 精确匹配 deferred 工具', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('mcp__a__x', 'A', true));
    registry.register(makeTool('mcp__b__y', 'B', true));
    registry.register(makeTool('Normal', '普通'));

    const tools = registry.findDeferredByNames(['mcp__a__x', 'Normal', 'not-exist']);
    expect(tools).toHaveLength(1);
    expect(tools[0]!.name).toBe('mcp__a__x');
  });

  it('findDeferredByNames 空列表返回空数组', () => {
    const registry = new ToolRegistry();
    expect(registry.findDeferredByNames([])).toEqual([]);
  });

  it('isDiscovered 对未激活返回 false', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('X', 'desc', true));
    expect(registry.isDiscovered('X')).toBe(false);
    expect(registry.isDiscovered('not-exist')).toBe(false);
  });
});
