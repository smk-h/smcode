/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/registry.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: ToolRegistry 单测——导出形态与按名查找
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { BashTool } from '../../src/tools/bash.js';
import { EditFileTool } from '../../src/tools/edit-file.js';
import { GlobTool } from '../../src/tools/glob.js';
import { GrepTool } from '../../src/tools/grep.js';
import { ReadFileTool } from '../../src/tools/read-file.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { WriteFileTool } from '../../src/tools/write-file.js';
import type { Tool } from '../../src/tools/types.js';

/**
 * 构造一个注册了全部 6 个工具的注册中心
 * @returns ToolRegistry 实例
 */
function createFullRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  const tools: Tool[] = [
    new ReadFileTool(),
    new WriteFileTool(),
    new EditFileTool(),
    new BashTool(),
    new GlobTool(),
    new GrepTool(),
  ];
  for (const tool of tools) {
    registry.register(tool);
  }
  return registry;
}

describe('ToolRegistry', () => {
  it('getToolsForOpenAI 返回 6 个工具定义', () => {
    const registry = createFullRegistry();
    const defs = registry.getToolsForOpenAI();
    expect(defs.length).toBe(6);
  });

  it('getToolsForOpenAI 每项形态正确', () => {
    const registry = createFullRegistry();
    const defs = registry.getToolsForOpenAI();
    for (const def of defs) {
      expect(def.type).toBe('function');
      expect(typeof def.function.name).toBe('string');
      expect(def.function.name.length).toBeGreaterThan(0);
      expect(typeof def.function.description).toBe('string');
      expect(def.function.parameters).toBeDefined();
      expect(typeof def.function.parameters).toBe('object');
    }
  });

  it('包含 6 个预期的工具名', () => {
    const registry = createFullRegistry();
    const names = registry
      .getToolsForOpenAI()
      .map((d) => d.function.name)
      .sort();
    expect(names).toEqual(
      ['Bash', 'EditFile', 'Glob', 'Grep', 'ReadFile', 'WriteFile'],
    );
  });

  it('get 按名命中', () => {
    const registry = createFullRegistry();
    expect(registry.get('Bash')?.name).toBe('Bash');
    expect(registry.get('ReadFile')?.name).toBe('ReadFile');
  });

  it('get 未知工具返回 undefined', () => {
    const registry = createFullRegistry();
    expect(registry.get('Nope')).toBeUndefined();
  });

  it('空注册中心导出空数组', () => {
    const registry = new ToolRegistry();
    expect(registry.getToolsForOpenAI()).toEqual([]);
    expect(registry.listTools()).toEqual([]);
  });
});
