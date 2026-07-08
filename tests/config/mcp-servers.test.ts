/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/config/mcp-servers.test.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: config loader MCP server 三层合并与解析单测（ch16）
 * ======================================================
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { ConfigError, loadConfig, loadMcpServers, mergeMcpServers } from '../../src/config/loader.js';
import type { MCPServerConfig } from '../../src/config/types.js';

/**
 * 在系统临时目录创建一个临时 YAML 配置文件，返回其路径
 * @param content - YAML 文件内容
 * @returns 临时文件绝对路径
 */
function writeTempConfig(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'smcode-test-'));
  const filePath = join(dir, 'config.yaml');
  writeFileSync(filePath, content, 'utf-8');
  return filePath;
}

/** 用于测试的最小 provider YAML 前缀（满足 loadConfig 的必填校验） */
const PROVIDER_PREFIX = `
providers:
  - name: glm
    protocol: openai
    base_url: https://api.glm.com/v1
    api_key: sk-test
    thinking: false
    model: glm-5.2
`;

describe('loadConfig mcp_servers 解析', () => {
  it('解析 stdio 类型 server', () => {
    const filePath = writeTempConfig(`${PROVIDER_PREFIX}
mcp_servers:
  - name: everything
    command: npx
    args: ["-y", "@modelcontextprotocol/server-everything"]
    env:
      TOKEN: abc
`);
    const config = loadConfig(filePath);
    expect(config.mcpServers).toBeDefined();
    expect(config.mcpServers).toHaveLength(1);
    const server = config.mcpServers![0]!;
    expect(server.name).toBe('everything');
    expect(server.command).toBe('npx');
    expect(server.args).toEqual(['-y', '@modelcontextprotocol/server-everything']);
    expect(server.env).toEqual({ TOKEN: 'abc' });
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('解析 http 类型 server', () => {
    const filePath = writeTempConfig(`${PROVIDER_PREFIX}
mcp_servers:
  - name: remote
    url: https://api.example.com/mcp
    headers:
      Authorization: Bearer xyz
`);
    const config = loadConfig(filePath);
    const server = config.mcpServers![0]!;
    expect(server.url).toBe('https://api.example.com/mcp');
    expect(server.headers).toEqual({ Authorization: 'Bearer xyz' });
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('无 mcp_servers 字段时 mcpServers 为 undefined', () => {
    const filePath = writeTempConfig(PROVIDER_PREFIX);
    const config = loadConfig(filePath);
    expect(config.mcpServers).toBeUndefined();
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('mcp_servers 非数组时抛 ConfigError', () => {
    const filePath = writeTempConfig(`${PROVIDER_PREFIX}
mcp_servers: not-an-array
`);
    expect(() => loadConfig(filePath)).toThrow(ConfigError);
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('mcp_servers 条目缺 name 时抛 ConfigError', () => {
    const filePath = writeTempConfig(`${PROVIDER_PREFIX}
mcp_servers:
  - command: npx
`);
    expect(() => loadConfig(filePath)).toThrow(ConfigError);
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });
});

describe('mergeMcpServers 合并语义', () => {
  it('同名 server 后层完整覆盖前层', () => {
    const base: MCPServerConfig[] = [
      { name: 'github', command: 'old-cmd', args: ['old'] },
      { name: 'slack', url: 'https://slack.com/mcp' },
    ];
    const override: MCPServerConfig[] = [
      { name: 'github', command: 'new-cmd', args: ['new'] },
    ];

    const merged = mergeMcpServers(base, override);
    expect(merged).toHaveLength(2);
    const github = merged.find((s) => s.name === 'github')!;
    expect(github.command).toBe('new-cmd');
    expect(github.args).toEqual(['new']);
    // 整对象覆盖，旧 args 不残留
    expect(merged.find((s) => s.name === 'slack')).toBeDefined();
  });

  it('不同名 server 追加到末尾', () => {
    const base: MCPServerConfig[] = [{ name: 'a', command: 'a' }];
    const override: MCPServerConfig[] = [
      { name: 'b', command: 'b' },
      { name: 'c', command: 'c' },
    ];

    const merged = mergeMcpServers(base, override);
    expect(merged.map((s) => s.name)).toEqual(['a', 'b', 'c']);
  });

  it('不修改入参数组', () => {
    const base: MCPServerConfig[] = [{ name: 'a', command: 'a' }];
    const override: MCPServerConfig[] = [{ name: 'a', command: 'b' }];

    mergeMcpServers(base, override);
    // base 的内容不被修改（浅拷贝了数组，但同名覆盖写到新数组）
    expect(base[0]!.command).toBe('a');
  });

  it('空 base + 空 override 返回空数组', () => {
    expect(mergeMcpServers([], [])).toEqual([]);
  });
});

describe('loadMcpServers 三层合并', () => {
  it('显式传入 filePath 时只读单文件', () => {
    const filePath = writeTempConfig(`${PROVIDER_PREFIX}
mcp_servers:
  - name: single
    command: npx
`);
    const servers = loadMcpServers(filePath);
    expect(servers).toHaveLength(1);
    expect(servers[0]!.name).toBe('single');
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('显式 filePath 但文件读不到时返回空数组', () => {
    const servers = loadMcpServers('/nonexistent/path/config.yaml');
    expect(servers).toEqual([]);
  });

  it('不传 filePath 时走三层候选（可能都不存在，返回空数组）', () => {
    // 在临时目录运行，避免读到真实配置；用 chdir 隔离
    const tmpDir = mkdtempSync(join(tmpdir(), 'smcode-cwd-'));
    const originalCwd = process.cwd();
    process.chdir(tmpDir);
    try {
      // 不创建任何 .smcode 目录 → 三层都不存在 → 返回 []
      const servers = loadMcpServers();
      expect(Array.isArray(servers)).toBe(true);
    } finally {
      process.chdir(originalCwd);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
