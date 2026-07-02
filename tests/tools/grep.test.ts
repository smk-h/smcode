/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/grep.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: GrepTool 单测——关键字命中、include 过滤与无匹配
 * ======================================================
 */

import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { GrepTool } from '../../src/tools/grep.js';
import type { ToolContext } from '../../src/tools/types.js';

/** 测试用工作目录上下文 */
const ctx: ToolContext = { workDir: process.cwd() };

describe('GrepTool', () => {
  it('在项目 src/tools 下搜 ReadFile 命中 read-file.ts', async () => {
    const tool = new GrepTool();
    const result = await tool.execute(
      { pattern: 'ReadFileTool', path: join(process.cwd(), 'src', 'tools') },
      ctx,
    );

    expect(result.isError).toBe(false);
    // 命中形如 read-file.ts:N:
    expect(result.output).toMatch(/read-file\.ts:\d+:/);
  });

  it('搜临时文件命中正确行号与内容', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-grep-'));
    writeFileSync(join(dir, 'a.txt'), 'alpha\nbeta\nGAMMA\ndelta\n', 'utf-8');

    const tool = new GrepTool();
    const result = await tool.execute(
      { pattern: 'gamma', path: dir },
      ctx,
    );

    expect(result.isError).toBe(false);
    // 大小写不敏感：gamma 命中大写 GAMMA，行号为 3
    expect(result.output).toContain('a.txt:3:GAMMA');
  });

  it('include 过滤只搜指定后缀', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-grep-'));
    writeFileSync(join(dir, 'a.ts'), 'target line\n', 'utf-8');
    writeFileSync(join(dir, 'b.md'), 'target line\n', 'utf-8');

    const tool = new GrepTool();
    const result = await tool.execute(
      { pattern: 'target', path: dir, include: '*.ts' },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(result.output).toContain('a.ts');
    expect(result.output).not.toContain('b.md');
  });

  it('无匹配返回提示（非错误）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-grep-'));
    writeFileSync(join(dir, 'a.txt'), 'hello\n', 'utf-8');

    const tool = new GrepTool();
    const result = await tool.execute(
      { pattern: 'zzznotexist', path: dir },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(result.output).toContain('No matches');
  });

  it('非法正则返回结构化错误', async () => {
    const tool = new GrepTool();
    const result = await tool.execute(
      { pattern: '[unclosed', path: process.cwd() },
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.output).toContain('invalid regex');
  });

  it('缺少 pattern 参数返回错误', async () => {
    const tool = new GrepTool();
    const result = await tool.execute({}, ctx);

    expect(result.isError).toBe(true);
    expect(result.output).toContain('pattern is required');
  });
});
