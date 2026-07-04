/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/config/loader.test.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: config loader model 块解析单测（新格式块 / 旧字符串 / 错误场景）
 * ======================================================
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { ConfigError, loadConfig } from '../../src/config/loader.js';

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

describe('loadConfig model 块解析', () => {
  it('新格式 model 块：解析出默认模型与可选模型列表', () => {
    const filePath = writeTempConfig(`
providers:
  - name: glm
    protocol: openai
    base_url: https://api.glm.com/v1
    api_key: sk-test
    thinking: false
    model:
      SMCODE_DEFAULT_HAIKU_MODEL: glm-5.2
      SMCODE_DEFAULT_HAIKU_MODEL_NAME: 快速版
      SMCODE_MODEL: glm-5.2
`);
    const config = loadConfig(filePath);
    const provider = config.providers![0]!;
    expect(provider.model).toBe('glm-5.2');
    expect(provider.models).toBeDefined();
    expect(provider.models).toHaveLength(1);
    expect(provider.models![0]).toEqual({ value: 'glm-5.2', label: '快速版' });
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('新格式 model 块：多模型 + 各自 NAME + SMCODE_MODEL 默认', () => {
    const filePath = writeTempConfig(`
providers:
  - name: glm
    protocol: openai
    base_url: https://api.glm.com/v1
    api_key: sk-test
    thinking: false
    model:
      SMCODE_DEFAULT_HAIKU_MODEL: glm-5.2
      SMCODE_DEFAULT_HAIKU_MODEL_NAME: 快速版
      SMCODE_DEFAULT_OPUS_MODEL: glm-5.2[1M]
      SMCODE_DEFAULT_OPUS_MODEL_NAME: 长上下文版
      SMCODE_DEFAULT_SONNET_MODEL: glm-5.2-mini
      SMCODE_DEFAULT_SONNET_MODEL_NAME: 迷你版
      SMCODE_MODEL: glm-5.2[1M]
`);
    const config = loadConfig(filePath);
    const provider = config.providers![0]!;
    expect(provider.model).toBe('glm-5.2[1M]');
    expect(provider.models).toHaveLength(3);
    const values = provider.models!.map((m) => m.value);
    expect(values).toContain('glm-5.2');
    expect(values).toContain('glm-5.2[1M]');
    expect(values).toContain('glm-5.2-mini');
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('旧格式字符串 model：models 字段为 undefined', () => {
    const filePath = writeTempConfig(`
providers:
  - name: deepseek
    protocol: openai
    base_url: https://api.deepseek.com/v1
    api_key: sk-test
    thinking: false
    model: deepseek-chat
`);
    const config = loadConfig(filePath);
    const provider = config.providers![0]!;
    expect(provider.model).toBe('deepseek-chat');
    expect(provider.models).toBeUndefined();
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('新格式 model 块：缺 _NAME 时 label 回退到 value', () => {
    const filePath = writeTempConfig(`
providers:
  - name: glm
    protocol: openai
    base_url: https://api.glm.com/v1
    api_key: sk-test
    thinking: false
    model:
      SMCODE_DEFAULT_X_MODEL: only-model
      SMCODE_MODEL: only-model
`);
    const config = loadConfig(filePath);
    const provider = config.providers![0]!;
    expect(provider.models).toBeDefined();
    expect(provider.models![0]).toEqual({ value: 'only-model', label: 'only-model' });
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('新格式 model 块：缺 SMCODE_MODEL 时默认取列表首项', () => {
    const filePath = writeTempConfig(`
providers:
  - name: glm
    protocol: openai
    base_url: https://api.glm.com/v1
    api_key: sk-test
    thinking: false
    model:
      SMCODE_DEFAULT_HAIKU_MODEL: first-model
      SMCODE_DEFAULT_OPUS_MODEL: second-model
`);
    const config = loadConfig(filePath);
    const provider = config.providers![0]!;
    expect(provider.model).toBe('first-model');
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('错误：model 块为空对象抛出 ConfigError', () => {
    const filePath = writeTempConfig(`
providers:
  - name: glm
    protocol: openai
    base_url: https://api.glm.com/v1
    api_key: sk-test
    thinking: false
    model: {}
`);
    expect(() => loadConfig(filePath)).toThrow(ConfigError);
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });

  it('错误：model 为数组抛出 ConfigError', () => {
    const filePath = writeTempConfig(`
providers:
  - name: glm
    protocol: openai
    base_url: https://api.glm.com/v1
    api_key: sk-test
    thinking: false
    model: [1, 2]
`);
    expect(() => loadConfig(filePath)).toThrow(ConfigError);
    rmSync(join(filePath, '..'), { recursive: true, force: true });
  });
});
