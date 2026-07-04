/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/commands/menu-command.test.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: menu 型命令（/providers、/models）注册与解析单测
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import {
  findCommand,
  generateCommandSuggestions,
  getCommands,
  parseSlashCommand,
} from '../../src/commands/registry.js';

describe('menu 型命令注册', () => {
  it('getCommands 包含 /providers 与 /models，且 type 为 menu', () => {
    const commands = getCommands();
    const providers = commands.find((c) => c.name === 'providers');
    const models = commands.find((c) => c.name === 'models');

    expect(providers).toBeDefined();
    expect(providers!.type).toBe('menu');
    expect(providers!.type === 'menu' && providers.menu).toBe('providers');

    expect(models).toBeDefined();
    expect(models!.type).toBe('menu');
    expect(models!.type === 'menu' && models.menu).toBe('models');
  });

  it('findCommand 命中 providers 与 models', () => {
    expect(findCommand('providers')?.name).toBe('providers');
    expect(findCommand('models')?.name).toBe('models');
  });

  it('parseSlashCommand 解析 /providers 返回 menu 命令', () => {
    const parsed = parseSlashCommand('/providers');
    expect(parsed).not.toBeNull();
    expect(parsed!.command.type).toBe('menu');
    expect(parsed!.command.type === 'menu' && parsed.command.menu).toBe('providers');
    expect(parsed!.args).toBe('');
  });

  it('parseSlashCommand 解析 /models 返回 menu 命令', () => {
    const parsed = parseSlashCommand('/models');
    expect(parsed).not.toBeNull();
    expect(parsed!.command.type).toBe('menu');
    expect(parsed!.command.type === 'menu' && parsed.command.menu).toBe('models');
  });

  it('generateCommandSuggestions 前缀匹配 /mod 包含 models', () => {
    const suggestions = generateCommandSuggestions('/mod');
    const names = suggestions.map((s) => s.command.name);
    expect(names).toContain('models');
  });

  it('generateCommandSuggestions 仅 / 时包含两条 menu 命令', () => {
    const suggestions = generateCommandSuggestions('/');
    const names = suggestions.map((s) => s.command.name);
    expect(names).toContain('providers');
    expect(names).toContain('models');
  });
});
