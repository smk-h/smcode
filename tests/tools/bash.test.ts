/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tools/bash.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: BashTool 单测——echo / 超时 / grep 退出 1 不报错
 * ======================================================
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { BashTool } from '../../src/tools/bash.js';
import type { ToolContext } from '../../src/tools/types.js';

/** 测试用工作目录上下文 */
const ctx: ToolContext = { workDir: process.cwd() };

describe('BashTool', () => {
  it('执行 echo 返回输出与退出码 0', async () => {
    const tool = new BashTool();
    const result = await tool.execute({ command: 'echo hi' }, ctx);

    expect(result.isError).toBe(false);
    expect(result.output).toContain('hi');
    expect(result.output).toContain('exit code 0');
  });

  it('超时命令被终止并返回超时错误', async () => {
    const tool = new BashTool();
    // sleep 5 秒，但 timeout 设为 1 秒
    const result = await tool.execute(
      { command: 'sleep 5', timeout: 1 },
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.output).toContain('timed out');
    expect(result.output).toContain('1s');
  });

  it('grep 退出 1 不被标为错误', async () => {
    // 造一个不含目标串的临时文件，grep 必然无匹配、退出 1
    const dir = mkdtempSync(join(tmpdir(), 'smcode-bash-'));
    const filePath = join(dir, 'a.txt');
    writeFileSync(filePath, 'hello\nworld\n', 'utf-8');

    const tool = new BashTool();
    // Windows 无 grep 命令，仅在非 win32 下断言
    if (process.platform !== 'win32') {
      const result = await tool.execute(
        { command: `grep nothing ${filePath}` },
        ctx,
      );
      // grep 退出 1 是「正常的无匹配」，不被视为错误
      expect(result.isError).toBe(false);
    }
  });

  it('缺少 command 参数返回错误', async () => {
    const tool = new BashTool();
    const result = await tool.execute({}, ctx);

    expect(result.isError).toBe(true);
    expect(result.output).toContain('command is required');
  });

  it('非零退出码的普通命令被标为错误', async () => {
    const tool = new BashTool();
    // exit 3：明确的失败退出码
    const cmd = process.platform === 'win32' ? 'exit /b 3' : 'exit 3';
    const result = await tool.execute({ command: cmd }, ctx);

    expect(result.isError).toBe(true);
  });
});
