/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/mcp/client.test.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: MCPClient 单测——expandEnv / expandMap / 配置校验 / 未连接守卫
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { MCPClient, expandEnv } from '../../src/mcp/client.js';

describe('expandEnv 环境变量展开', () => {
  it('${VAR} 语法展开为宿主环境变量', () => {
    process.env.SMCODE_TEST_VAR = 'hello';
    try {
      expect(expandEnv('${SMCODE_TEST_VAR}')).toBe('hello');
    } finally {
      delete process.env.SMCODE_TEST_VAR;
    }
  });

  it('$VAR 语法展开为宿主环境变量', () => {
    process.env.SMCODE_TEST_VAR = 'world';
    try {
      expect(expandEnv('$SMCODE_TEST_VAR')).toBe('world');
    } finally {
      delete process.env.SMCODE_TEST_VAR;
    }
  });

  it('未定义变量展开为空串', () => {
    delete process.env.SMCODE_UNDEF_VAR_XYZ;
    expect(expandEnv('${SMCODE_UNDEF_VAR_XYZ}')).toBe('');
    expect(expandEnv('$SMCODE_UNDEF_VAR_XYZ')).toBe('');
  });

  it('不阻断、不告警——混合已定义与未定义变量', () => {
    process.env.SMCODE_DEFINED = 'yes';
    try {
      const result = expandEnv('${SMCODE_DEFINED} and ${SMCODE_NOT_DEFINED}');
      expect(result).toBe('yes and ');
    } finally {
      delete process.env.SMCODE_DEFINED;
    }
  });

  it('无变量引用的字符串原样返回', () => {
    expect(expandEnv('plain text')).toBe('plain text');
    expect(expandEnv('Bearer token123')).toBe('Bearer token123');
  });
});

describe('MCPClient 配置校验', () => {
  it('command 与 url 都缺失时 connect 抛错', async () => {
    const client = new MCPClient({ name: 'test' });
    await expect(client.connect()).rejects.toThrow(/needs either 'command'/);
  });

  it('url 非法时 connect 抛错', async () => {
    const client = new MCPClient({ name: 'test', url: 'not-a-url' });
    await expect(client.connect()).rejects.toThrow(/invalid url/);
  });

  it('name 字段正确赋值', () => {
    const client = new MCPClient({ name: 'my-server', command: 'echo' });
    expect(client.name).toBe('my-server');
  });
});

describe('MCPClient 未连接守卫', () => {
  it('未连接时 listTools 抛错', async () => {
    const client = new MCPClient({ name: 'test' });
    await expect(client.listTools()).rejects.toThrow(/not connected/);
  });

  it('未连接时 callTool 抛错', async () => {
    const client = new MCPClient({ name: 'test' });
    await expect(client.callTool('x', {})).rejects.toThrow(/not connected/);
  });

  it('未连接时 getInstructions 返回空串', () => {
    const client = new MCPClient({ name: 'test' });
    expect(client.getInstructions()).toBe('');
  });

  it('未连接时 disconnect 不抛错', async () => {
    const client = new MCPClient({ name: 'test' });
    await expect(client.disconnect()).resolves.toBeUndefined();
  });
});
