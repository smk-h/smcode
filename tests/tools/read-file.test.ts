/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/read-file.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: ReadFileTool 单测——存在 / 不存在 / 目录三情形
 * ======================================================
 */

import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { ReadFileTool } from '../../src/tools/read-file.js';
import type { ToolContext } from '../../src/tools/types.js';

/** 测试用工作目录上下文（cwd 即可，工具未实际使用） */
const ctx: ToolContext = { workDir: process.cwd() };

describe('ReadFileTool', () => {
  it('读取存在文件并带行号', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-rf-'));
    const filePath = join(dir, 'a.txt');
    writeFileSync(filePath, 'hello\nworld\n', 'utf-8');

    const tool = new ReadFileTool();
    const result = await tool.execute({ file_path: filePath }, ctx);

    expect(result.isError).toBe(false);
    // 行号从 1 开始，tab 分隔
    expect(result.output).toContain('1\thello');
    expect(result.output).toContain('2\tworld');
  });

  it('offset + limit 切片正确', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-rf-'));
    const filePath = join(dir, 'a.txt');
    // 5 行：one/two/three/four/five
    writeFileSync(filePath, 'one\ntwo\nthree\nfour\nfive\n', 'utf-8');

    const tool = new ReadFileTool();
    const result = await tool.execute(
      { file_path: filePath, offset: 1, limit: 2 },
      ctx,
    );

    expect(result.isError).toBe(false);
    // offset=1（0-based）对应第 2 行，limit=2 取两行
    expect(result.output).toContain('2\ttwo');
    expect(result.output).toContain('3\tthree');
    expect(result.output).not.toContain('one');
    expect(result.output).not.toContain('four');
  });

  it('读不存在文件返回结构化错误', async () => {
    const tool = new ReadFileTool();
    const result = await tool.execute(
      { file_path: '/definitely/not/exist/path.txt' },
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.output).toContain('not found');
  });

  it('读目录返回结构化错误并建议 Glob', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-rf-'));
    mkdirSync(join(dir, 'subdir'));

    const tool = new ReadFileTool();
    const result = await tool.execute(
      { file_path: join(dir, 'subdir') },
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.output).toContain('directory');
    expect(result.output).toContain('Glob');
  });

  it('缺少 file_path 参数返回错误', async () => {
    const tool = new ReadFileTool();
    const result = await tool.execute({}, ctx);

    expect(result.isError).toBe(true);
    expect(result.output).toContain('file_path is required');
  });
});
