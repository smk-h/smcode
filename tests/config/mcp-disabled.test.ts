/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/config/mcp-disabled.test.ts
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: setMcpServerDisabled 持久化单测——写入/删除 disabled 标记且不破坏其它字段
 * ======================================================
 */

import { load } from 'js-yaml';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { setMcpServerDisabled } from '../../src/config/loader.js';

/**
 * 在系统临时目录创建一个临时 YAML 配置文件，返回其路径
 * @param content - YAML 文件内容
 * @returns 临时文件绝对路径
 */
function writeTempConfig(content: string): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'smcode-test-'));
  const filePath = join(dir, 'config.yaml');
  writeFileSync(filePath, content, 'utf-8');
  return {
    path: filePath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** 读取 YAML 文件并解析为对象（测试断言用） */
function readYaml(filePath: string): Record<string, unknown> {
  return load(readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
}

describe('setMcpServerDisabled', () => {
  it('置 disabled=true 时给命中 server 加标记，其它字段不变', () => {
    const { path, cleanup } = writeTempConfig([
      'providers:',
      '  - name: deepseek',
      'DEBUG: 1',
      'mcp_servers:',
      '  - name: alpha',
      '    command: node',
      '  - name: beta',
      '    url: https://example.com/mcp',
    ].join('\n'));
    try {
      setMcpServerDisabled('alpha', true, path);
      const doc = readYaml(path);
      const servers = doc.mcp_servers as Array<Record<string, unknown>>;
      // alpha 应有 disabled: true，且 command/name 保留
      const alpha = servers.find((s) => s.name === 'alpha');
      expect(alpha?.disabled).toBe(true);
      expect(alpha?.command).toBe('node');
      // beta 不受影响
      const beta = servers.find((s) => s.name === 'beta');
      expect(beta?.disabled).toBeUndefined();
      expect(beta?.url).toBe('https://example.com/mcp');
      // 顶层字段保留
      expect(doc.DEBUG).toBe(1);
      expect((doc.providers as unknown[]).length).toBe(1);
    } finally {
      cleanup();
    }
  });

  it('置 disabled=false 时删除 disabled 键（不留冗余）', () => {
    const { path, cleanup } = writeTempConfig([
      'mcp_servers:',
      '  - name: alpha',
      '    command: node',
      '    disabled: true',
    ].join('\n'));
    try {
      setMcpServerDisabled('alpha', false, path);
      const doc = readYaml(path);
      const alpha = (doc.mcp_servers as Array<Record<string, unknown>>)[0];
      expect(alpha.disabled).toBeUndefined();
      expect(alpha.command).toBe('node');
    } finally {
      cleanup();
    }
  });

  it('server 不在该文件中时抛错', () => {
    const { path, cleanup } = writeTempConfig([
      'mcp_servers:',
      '  - name: alpha',
    ].join('\n'));
    try {
      expect(() => setMcpServerDisabled('ghost', true, path)).toThrow('not found');
    } finally {
      cleanup();
    }
  });

  it('文件不存在时抛错', () => {
    expect(() =>
      setMcpServerDisabled('alpha', true, '/nonexistent/path/config.yaml'),
    ).toThrow('not found');
  });

  it('重复置 true 幂等（已禁用再禁用不报错）', () => {
    const { path, cleanup } = writeTempConfig([
      'mcp_servers:',
      '  - name: alpha',
      '    disabled: true',
    ].join('\n'));
    try {
      expect(() => setMcpServerDisabled('alpha', true, path)).not.toThrow();
      const alpha = (readYaml(path).mcp_servers as Array<Record<string, unknown>>)[0];
      expect(alpha.disabled).toBe(true);
    } finally {
      cleanup();
    }
  });
});
