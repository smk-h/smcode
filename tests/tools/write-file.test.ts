/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/write-file.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: WriteFileTool 单测——创建/覆盖与自动建父目录
 * ======================================================
 */

import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { WriteFileTool } from '../../src/tools/write-file.js';
import type { ToolContext } from '../../src/tools/types.js';

/** 测试用工作目录上下文 */
const ctx: ToolContext = { workDir: process.cwd() };

describe('WriteFileTool', () => {
  it('写新文件并返回行数摘要', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-wf-'));
    const filePath = join(dir, 'a.txt');

    const tool = new WriteFileTool();
    const result = await tool.execute(
      { file_path: filePath, content: 'hello\nworld\n' },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(existsSync(filePath)).toBe(true);
    expect(readFileSync(filePath, 'utf-8')).toBe('hello\nworld\n');
    // 输出含行数摘要
    expect(result.output).toContain('File written');
    expect(result.output).toContain('lines');
  });

  it('嵌套路径自动创建父目录', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-wf-'));
    const filePath = join(dir, 'a', 'b', 'c.txt');

    const tool = new WriteFileTool();
    const result = await tool.execute(
      { file_path: filePath, content: 'deep' },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(existsSync(filePath)).toBe(true);
    expect(readFileSync(filePath, 'utf-8')).toBe('deep');
  });

  it('覆盖已有文件', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-wf-'));
    const filePath = join(dir, 'a.txt');

    const tool = new WriteFileTool();
    await tool.execute({ file_path: filePath, content: 'old' }, ctx);
    const result = await tool.execute(
      { file_path: filePath, content: 'new content' },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(readFileSync(filePath, 'utf-8')).toBe('new content');
  });

  it('缺少 file_path 返回错误', async () => {
    const tool = new WriteFileTool();
    const result = await tool.execute({ content: 'x' }, ctx);

    expect(result.isError).toBe(true);
    expect(result.output).toContain('file_path is required');
  });

  it('缺少 content 返回错误', async () => {
    const tool = new WriteFileTool();
    const result = await tool.execute(
      { file_path: join(tmpdir(), 'smcode-wf-missing.txt') },
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.output).toContain('content is required');
  });
});
