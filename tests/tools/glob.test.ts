/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/glob.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: GlobTool 单测——双星通配命中与无匹配
 * ======================================================
 */

import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { GlobTool } from '../../src/tools/glob.js';
import type { ToolContext } from '../../src/tools/types.js';

/** 测试用工作目录上下文 */
const ctx: ToolContext = { workDir: process.cwd() };

describe('GlobTool', () => {
  it('双星通配命中嵌套目录下的文件', async () => {
    // 构造 tmp/sub/deep/a.ts 与 tmp/b.txt
    const dir = mkdtempSync(join(tmpdir(), 'smcode-glob-'));
    mkdirSync(join(dir, 'sub', 'deep'), { recursive: true });
    writeFileSync(join(dir, 'sub', 'deep', 'a.ts'), 'x', 'utf-8');
    writeFileSync(join(dir, 'b.txt'), 'y', 'utf-8');

    const tool = new GlobTool();
    const result = await tool.execute(
      { pattern: '**/*.ts', path: dir },
      ctx,
    );

    expect(result.isError).toBe(false);
    // 命中 .ts 文件，含归一化相对路径
    expect(result.output).toContain('a.ts');
    expect(result.output).not.toContain('b.txt');
  });

  it('在项目 src 下扫描 ts 文件命中已知工具', async () => {
    const tool = new GlobTool();
    const result = await tool.execute(
      { pattern: '**/*.ts', path: join(process.cwd(), 'src', 'tools') },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(result.output).toContain('read-file.ts');
  });

  it('无匹配返回提示信息（非错误）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-glob-'));
    writeFileSync(join(dir, 'a.txt'), 'x', 'utf-8');

    const tool = new GlobTool();
    const result = await tool.execute(
      { pattern: '**/*.nomatch', path: dir },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(result.output).toContain('No files matched');
  });

  it('跳过 node_modules 等无关目录', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smcode-glob-'));
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'hidden.ts'), 'x', 'utf-8');
    writeFileSync(join(dir, 'visible.ts'), 'y', 'utf-8');

    const tool = new GlobTool();
    const result = await tool.execute(
      { pattern: '**/*.ts', path: dir },
      ctx,
    );

    expect(result.isError).toBe(false);
    expect(result.output).toContain('visible.ts');
    expect(result.output).not.toContain('hidden.ts');
  });

  it('缺少 pattern 参数返回错误', async () => {
    const tool = new GlobTool();
    const result = await tool.execute({}, ctx);

    expect(result.isError).toBe(true);
    expect(result.output).toContain('pattern is required');
  });
});
