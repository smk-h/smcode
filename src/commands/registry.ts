/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/registry.ts
 * Author     : sumu
 * Date       : 2026/07/03
 * Version    : 0.0.0
 * Description: 斜杠命令注册表 + 6 级匹配引擎 + 输入解析（对齐 Claude Code commandSuggestions）
 * ======================================================
 */

import { BUILTIN_COMMANDS } from './builtin.js';
import type { CommandSuggestion, SlashCommand } from './types.js';

/**
 * 获取全部内置命令（只读）
 *
 * 独立函数封装，便于后续章节从磁盘/插件追加命令源时在此合并，
 * 而不改动调用方。
 * @returns 内置命令列表
 */
export function getCommands(): readonly SlashCommand[] {
  return BUILTIN_COMMANDS;
}

/**
 * 检测输入是否为斜杠命令（以 / 开头）
 * @param input - 用户输入
 * @returns 以 / 开头返回 true
 */
export function isCommandInput(input: string): boolean {
  return input.startsWith('/');
}

/**
 * 检测斜杠命令输入中是否已含实际参数
 *
 * 命令名 + 空格但空格后无内容不算有参数（对齐 Claude Code hasCommandArgs）。
 * 有参数时不再展示命令建议菜单。
 * @param input - 用户输入
 * @returns 含实际参数返回 true
 */
export function hasCommandArgs(input: string): boolean {
  if (!isCommandInput(input)) {
    return false;
  }
  const spaceIndex = input.indexOf(' ');
  if (spaceIndex === -1) {
    return false;
  }
  // 只有空格没有实际内容不算有参数
  return input.slice(spaceIndex + 1).trim().length > 0;
}

/**
 * 从输入中提取命令查询词（去 / 与参数，转小写）
 * @param input - 用户输入
 * @returns 小写查询词
 */
export function getCommandQuery(input: string): string {
  const spaceIndex = input.indexOf(' ');
  if (spaceIndex === -1) {
    return input.slice(1).toLowerCase();
  }
  return input.slice(1, spaceIndex).toLowerCase();
}

/**
 * 按精确名/精确别名查找命令
 *
 * Enter 执行与 Tab 补全定位时使用：先精确名，再精确别名。
 * @param name - 命令名或别名（大小写不敏感）
 * @returns 命中命令，未命中返回 undefined
 */
export function findCommand(name: string): SlashCommand | undefined {
  const query = name.toLowerCase();
  // 优先精确名匹配
  const byName = getCommands().find((cmd) => cmd.name.toLowerCase() === query);
  if (byName) {
    return byName;
  }
  // 再精确别名匹配
  return getCommands().find((cmd) =>
    cmd.aliases?.some((alias) => alias.toLowerCase() === query),
  );
}

/**
 * 按输入生成命令建议列表（菜单展示用）
 *
 * 实现 spec F2 的六级优先级匹配链（对齐 Claude Code commandSuggestions 排序）：
 *   1. 精确名 == query（最高）
 *   2. 精确别名 == query
 *   3. 名前缀 startsWith(query)（多条时短名优先，更接近精确）
 *   4. 别名前缀 startsWith(query)
 *   5. 名包含 includes(query)
 *   6. 描述包含 includes(query)（最低）
 *
 * 每级用 seen Set 去重，同一命令只取最高优先级命中；
 * 别名命中时填充 matchedAlias 用于菜单展示 "(别名)"。
 * @param input - 用户输入（须以 / 开头）
 * @returns 排序后的建议列表；非命令输入或有参数时返回空数组
 */
export function generateCommandSuggestions(input: string): CommandSuggestion[] {
  // 非命令输入或有参数时不展示建议
  if (!isCommandInput(input) || hasCommandArgs(input)) {
    return [];
  }

  const query = getCommandQuery(input);
  const commands = getCommands().filter((cmd) => !cmd.isHidden);

  // 仅输入 /（无查询词）→ 展示全部命令
  if (query === '') {
    return commands.map((cmd) => ({ command: cmd }));
  }

  const results: CommandSuggestion[] = [];
  const seen = new Set<string>();

  // 优先级 1：精确名称匹配
  for (const cmd of commands) {
    if (cmd.name.toLowerCase() === query && !seen.has(cmd.name)) {
      seen.add(cmd.name);
      results.push({ command: cmd });
    }
  }

  // 优先级 2：精确别名匹配
  for (const cmd of commands) {
    if (seen.has(cmd.name)) {
      continue;
    }
    const matchedAlias = cmd.aliases?.find((alias) => alias.toLowerCase() === query);
    if (matchedAlias) {
      seen.add(cmd.name);
      results.push({ command: cmd, matchedAlias });
    }
  }

  // 优先级 3：名称前缀匹配（多条时短名优先）
  const prefixNameMatches = commands.filter(
    (cmd) => !seen.has(cmd.name) && cmd.name.toLowerCase().startsWith(query),
  );
  prefixNameMatches.sort((a, b) => a.name.length - b.name.length);
  for (const cmd of prefixNameMatches) {
    if (!seen.has(cmd.name)) {
      seen.add(cmd.name);
      results.push({ command: cmd });
    }
  }

  // 优先级 4：别名前缀匹配
  for (const cmd of commands) {
    if (seen.has(cmd.name)) {
      continue;
    }
    const matchedAlias = cmd.aliases?.find((alias) => alias.toLowerCase().startsWith(query));
    if (matchedAlias) {
      seen.add(cmd.name);
      results.push({ command: cmd, matchedAlias });
    }
  }

  // 优先级 5：名称包含匹配
  for (const cmd of commands) {
    if (seen.has(cmd.name)) {
      continue;
    }
    if (cmd.name.toLowerCase().includes(query)) {
      seen.add(cmd.name);
      results.push({ command: cmd });
    }
  }

  // 优先级 6：描述包含匹配
  for (const cmd of commands) {
    if (seen.has(cmd.name)) {
      continue;
    }
    if (cmd.description.toLowerCase().includes(query)) {
      seen.add(cmd.name);
      results.push({ command: cmd });
    }
  }

  return results;
}

/**
 * 解析斜杠命令输入为 { 命令对象, 参数 }
 *
 * Enter 执行时使用：命中已知命令返回其对象与参数；未命中返回 null
 * （调用方据此决定是否当普通文本发送）。
 * @param input - 用户输入（须以 / 开头）
 * @returns 命中返回 { command, args }，否则 null
 */
export function parseSlashCommand(
  input: string,
): { command: SlashCommand; args: string } | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) {
    return null;
  }

  const withoutSlash = trimmed.slice(1);
  const spaceIndex = withoutSlash.indexOf(' ');
  const commandName = spaceIndex === -1 ? withoutSlash : withoutSlash.slice(0, spaceIndex);
  const args = spaceIndex === -1 ? '' : withoutSlash.slice(spaceIndex + 1);

  const command = findCommand(commandName);
  if (!command) {
    return null;
  }
  return { command, args };
}
