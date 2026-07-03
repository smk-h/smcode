/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/commands/registry.test.ts
 * Author     : sumu
 * Date       : 2026/07/03
 * Version    : 0.0.0
 * Description: registry 匹配/解析/工具函数单测（覆盖 6 级优先级链）
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import {
  findCommand,
  generateCommandSuggestions,
  getCommandQuery,
  getCommands,
  hasCommandArgs,
  isCommandInput,
  parseSlashCommand,
} from '../../src/commands/registry.js';

describe('isCommandInput', () => {
  it('以 / 开头判定为命令输入', () => {
    expect(isCommandInput('/clear')).toBe(true);
    expect(isCommandInput('/')).toBe(true);
  });

  it('非 / 开头判定为普通输入', () => {
    expect(isCommandInput('clear')).toBe(false);
    expect(isCommandInput('')).toBe(false);
    expect(isCommandInput(' /clear')).toBe(false);
  });
});

describe('hasCommandArgs', () => {
  it('无空格视为无参数', () => {
    expect(hasCommandArgs('/clear')).toBe(false);
  });

  it('只有尾随空格视为无参数', () => {
    expect(hasCommandArgs('/clear ')).toBe(false);
  });

  it('空格后有内容视为有参数', () => {
    expect(hasCommandArgs('/clear x')).toBe(true);
    expect(hasCommandArgs('/review main..HEAD')).toBe(true);
  });

  it('非命令输入恒为无参数', () => {
    expect(hasCommandArgs('clear x')).toBe(false);
  });
});

describe('getCommandQuery', () => {
  it('提取 / 后的命令名并转小写', () => {
    expect(getCommandQuery('/clear')).toBe('clear');
    expect(getCommandQuery('/CLEAR')).toBe('clear');
  });

  it('遇到空格截断（取命令名部分）', () => {
    expect(getCommandQuery('/clear x')).toBe('clear');
    expect(getCommandQuery('/review main..HEAD')).toBe('review');
  });
});

describe('findCommand', () => {
  it('按精确名命中', () => {
    const cmd = findCommand('clear');
    expect(cmd).toBeDefined();
    expect(cmd?.name).toBe('clear');
  });

  it('按精确别名命中（cls → clear）', () => {
    const cmd = findCommand('cls');
    expect(cmd).toBeDefined();
    expect(cmd?.name).toBe('clear');
  });

  it('别名大小写不敏感（CLS → clear）', () => {
    const cmd = findCommand('CLS');
    expect(cmd?.name).toBe('clear');
  });

  it('未命中返回 undefined', () => {
    expect(findCommand('nope')).toBeUndefined();
  });
});

describe('generateCommandSuggestions', () => {
  it('仅 / 时返回全部命令', () => {
    const suggestions = generateCommandSuggestions('/');
    expect(suggestions.length).toBe(getCommands().length);
  });

  it('精确名匹配排在首位', () => {
    const suggestions = generateCommandSuggestions('/clear');
    expect(suggestions[0]?.command.name).toBe('clear');
    // 精确名匹配后不再有其他项（其他命令不会前缀/包含精确名）
    // clear 是唯一精确命中
  });

  it('名前缀匹配在前，描述包含在后', () => {
    const suggestions = generateCommandSuggestions('/c');
    // clear 名前缀匹配，应出现在前面
    const clearIndex = suggestions.findIndex((s) => s.command.name === 'clear');
    expect(clearIndex).toBeGreaterThanOrEqual(0);
    // 描述含 c 的命令排在 clear 之后（若有）
    // review 描述含 "代码" 不含 c，status 不含 c——本组主要验证前缀在前
    expect(suggestions[0]?.command.name).toBe('clear');
  });

  it('别名命中填充 matchedAlias', () => {
    const suggestions = generateCommandSuggestions('/cls');
    expect(suggestions[0]?.command.name).toBe('clear');
    expect(suggestions[0]?.matchedAlias).toBe('cls');
  });

  it('无任何命中返回空数组', () => {
    expect(generateCommandSuggestions('/zzzzzz')).toEqual([]);
  });

  it('有参数时不展示建议', () => {
    expect(generateCommandSuggestions('/clear x')).toEqual([]);
  });

  it('非命令输入返回空数组', () => {
    expect(generateCommandSuggestions('clear')).toEqual([]);
  });

  it('同一命令不重复出现（去重）', () => {
    const suggestions = generateCommandSuggestions('/e');
    const names = suggestions.map((s) => s.command.name);
    const unique = new Set(names);
    expect(unique.size).toBe(names.length);
  });
});

describe('parseSlashCommand', () => {
  it('精确名命中并解析空参数', () => {
    const result = parseSlashCommand('/clear');
    expect(result?.command.name).toBe('clear');
    expect(result?.args).toBe('');
  });

  it('解析命令后的参数', () => {
    const result = parseSlashCommand('/clear x y');
    expect(result?.command.name).toBe('clear');
    expect(result?.args).toBe('x y');
  });

  it('别名命中同样解析', () => {
    const result = parseSlashCommand('/cls');
    expect(result?.command.name).toBe('clear');
  });

  it('未知命令返回 null', () => {
    expect(parseSlashCommand('/nope')).toBeNull();
  });

  it('非命令输入返回 null', () => {
    expect(parseSlashCommand('clear')).toBeNull();
  });
});
