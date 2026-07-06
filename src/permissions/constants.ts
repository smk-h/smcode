/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : permissions/constants.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: 权限系统内置常量（ch15）——黑名单 / 安全前缀 / 内容字段映射
 *
 *              三个模块级 readonly 常量，集中存放便于一眼审阅。N1 的核心
 *              保证：DANGEROUS_PATTERNS 与 SAFE_PREFIXES 是 readonly 且无
 *              任何加载 / 写入入口——用户不可增删、不可关闭（黑名单），
 *              也不对外配置（安全前缀）。
 * ======================================================
 */

import type { DangerousPattern } from './types.js';

/**
 * 危险命令黑名单（模块级常量，不可配置、不可关闭）
 *
 * 启发式覆盖最常见的灾难命令：递归强删、写块设备、格式化、fork 炸弹、
 * 远程脚本管道执行、强制推送 / 硬重置 / 清理工作区等。任何模式（含
 * bypassPermissions「全部放行」）的工具调用都要先过黑名单层。
 *
 * 设计取舍：本表是启发式防御，明确不追求穷尽所有危险命令——深度防御
 * 靠沙箱 + 规则引擎 + 模式兜底 + 人在回路共同补齐。每条把人类可读的
 * reason 一起带上，方便 Deny 回灌与 HITL Dialog 展示。
 */
export const DANGEROUS_PATTERNS: readonly DangerousPattern[] = [
  // 递归强删根目录 / 家目录 / 通配（rm -rf / 、rm -rf ~ 、rm -rf *）
  { re: /\brm\s+-rf?\s+([/~]|\*|[A-Za-z]:\\)/, reason: 'recursive force delete of root or home' },
  // 格式化文件系统（mkfs.*）
  { re: /\bmkfs\./, reason: 'format filesystem' },
  // 写块设备（dd if=… of=/dev/…）
  { re: /\bdd\s+if=.*of=\/dev\//, reason: 'write to block device' },
  // 重定向到块设备（> /dev/sd*）
  { re: />\s*\/dev\/sd/i, reason: 'redirect to block device' },
  // 递归修改根目录权限（chmod -R 777 /）
  { re: /\bchmod\s+-R\s+\d+\s+\/(?:\s|$)/, reason: 'chmod root recursively' },
  // fork 炸弹（:(){ :|:& };: 及常见空格变体）
  { re: /:\s*\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'fork bomb' },
  // 远程脚本管道执行（curl … | sh / bash）
  { re: /\bcurl\b[^|]*\|\s*(sh|bash)\b/, reason: 'pipe remote script to shell' },
  // 远程脚本管道执行（wget … | sh / bash）
  { re: /\bwget\b[^|]*\|\s*(sh|bash)\b/, reason: 'pipe remote script to shell' },
  // 强制推送（git push --force / -f）
  { re: /\bgit\s+push\b.*(--force|-f\b)/, reason: 'force push' },
  // 硬重置（git reset --hard）
  { re: /\bgit\s+reset\s+--hard\b/, reason: 'hard reset' },
  // 清理工作区（git clean -f）
  { re: /\bgit\s+clean\s+-[a-z]*f/, reason: 'clean working tree' },
  // 整仓检出丢弃（git checkout .）
  { re: /\bgit\s+checkout\s+\.\s*$/, reason: 'discard all working changes' },
  // 强删分支（git branch -D）
  { re: /\bgit\s+branch\s+-D\b/, reason: 'force delete branch' },
];

/**
 * 安全只读命令前缀（模块级常量，不对外配置）
 *
 * 命令串经元字符筛查通过后（不含 > | ; && $( 反引号），与此集合做
 * 「完全相等 / 前缀+空格 / 前缀+制表符」匹配，命中即 Allow。
 *
 * 覆盖常见只读命令：文件查看、状态查询、构建测试的只读入口。
 * 注意：npm run / bun run 等可执行任意脚本的前缀，仅当无元字符时
 * 放行——用户在 package.json 里配的脚本责任自负。
 * 刻意排除 git branch：其 -D 子命令会强删分支（黑名单已覆盖），放行
 * 整个前缀会让 git branch -D 被误判为安全，绕过黑名单层。
 */
export const SAFE_PREFIXES: readonly string[] = [
  'ls',
  'pwd',
  'cat',
  'head',
  'tail',
  'wc',
  'date',
  'whoami',
  'uname',
  'hostname',
  'which',
  'type',
  'file',
  'git status',
  'git log',
  'git diff',
  'git show',
  'git rev-parse',
  'git remote',
  'npm test',
  'npm run',
  'bun test',
  'bun run',
  'tsc',
  'node -e',
];

/**
 * 各内置工具的「内容字段」映射（用于规则匹配与会话 / 永久放行的键）
 *
 * 命令执行类取 command 串；读 / 写 / 改取 file_path；Glob / Grep 取
 * pattern。未知工具无映射 → extractContent 返回空串（不会误命中规则，
 * 符合 N7 安全默认）。
 */
export const CONTENT_FIELDS: Readonly<Record<string, string>> = {
  Bash: 'command',
  ReadFile: 'file_path',
  WriteFile: 'file_path',
  EditFile: 'file_path',
  Glob: 'pattern',
  Grep: 'pattern',
};
