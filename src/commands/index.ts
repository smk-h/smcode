/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 内置命令汇总聚合——静态 import 各命令元数据，替代 builtin.ts
 *
 *              各命令独立成目录（一命令一目录）；local 命令的 handler
 *              实现按需懒加载（load 字段在执行时才触发动态 import）。
 * ======================================================
 */

import type { SlashCommand } from './types.js';

import clear from './clear/index.js';
import help from './help/index.js';
import status from './status/index.js';
import hello from './hello/index.js';
import review from './review/index.js';
import plan from './plan/index.js';
import permissions from './permissions/index.js';
import providers from './providers/index.js';
import models from './models/index.js';
import mcp from './mcp/index.js';

/**
 * 全部内置命令元数据
 *
 * 静态聚合各命令目录的 index.ts；local 命令的 handler 实现按需懒加载
 * （load 字段在执行时才触发动态 import）。
 */
export const BUILTIN_COMMANDS: readonly SlashCommand[] = [
  clear,
  help,
  status,
  hello,
  review,
  plan,
  permissions,
  providers,
  models,
  mcp,
];
