/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/edit-file.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: EditFileTool 单测——0 / 1 / N / replace_all 四情形
 * ======================================================
 */

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { EditFileTool } from '../../src/tools/edit-file.js';
import type { ToolContext } from '../../src/tools/types.js';

/** 测试用工作目录上下文 */
const ctx: ToolContext = { workDir: process.cwd() };

/**
 * 在临时目录创建带指定内容的文件
 * @param content - 文件内容
 * @returns 文件绝对路径
 */
function makeFile(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'smcode-ef-'));
  const filePath = join(dir, 'a.txt');
  writeFileSync(filePath, content, 'utf-8');
  return filePath;
}

describe('EditFileTool', () => {
  it('唯一匹配替换成功', async () => {
    const filePath = makeFile('alpha\nbeta\ngamma\n');

    const tool = new EditFileTool();
    const result = await tool.execute(
      { file_path: filePath, old_string: 'beta', new_string: 'BETA' },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(result.output).toContain('File edited');
    expect(readFileSync(filePath, 'utf-8')).toBe('alpha\nBETA\ngamma\n');
  });

  it('匹配 0 次返回带说明的错误', async () => {
    const filePath = makeFile('alpha\nbeta\n');

    const tool = new EditFileTool();
    const result = await tool.execute(
      { file_path: filePath, old_string: 'zzz', new_string: 'yyy' },
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.output).toContain('not found');
  });

  it('匹配多于 1 次返回带匹配数的错误', async () => {
    const filePath = makeFile('foo\nfoo\nfoo\n');

    const tool = new EditFileTool();
    const result = await tool.execute(
      { file_path: filePath, old_string: 'foo', new_string: 'bar' },
      ctx,
    );

    expect(result.isError).toBe(true);
    // 错误文案含匹配数 3
    expect(result.output).toContain('3');
    expect(result.output).toContain('unique');
    // 文件未被修改
    expect(readFileSync(filePath, 'utf-8')).toBe('foo\nfoo\nfoo\n');
  });

  it('replace_all 为 true 时多处匹配全部替换', async () => {
    const filePath = makeFile('foo\nfoo\nfoo\n');

    const tool = new EditFileTool();
    const result = await tool.execute(
      {
        file_path: filePath,
        old_string: 'foo',
        new_string: 'bar',
        replace_all: true,
      },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(result.output).toContain('3 replacements');
    expect(readFileSync(filePath, 'utf-8')).toBe('bar\nbar\nbar\n');
  });

  it('old_string 等于 new_string 时报错', async () => {
    const filePath = makeFile('hello\n');

    const tool = new EditFileTool();
    const result = await tool.execute(
      { file_path: filePath, old_string: 'hello', new_string: 'hello' },
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.output).toContain('equals');
  });
});
