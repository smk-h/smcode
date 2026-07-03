/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/glob.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 按模式找文件工具——手写遍历 + glob 转正则，按 mtime 倒序
 * ======================================================
 */

import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { GLOB_DESCRIPTION } from './descriptions.js';
import { matchGlob, SKIP_DIRS, strArg } from './types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

/** 结果数量上限 */
const MAX_GLOB = 1000;

/**
 * 递归遍历目录，收集匹配 glob 模式的文件相对路径
 * @param dir - 当前遍历目录（绝对路径）
 * @param basePath - 搜索根（用于计算相对路径）
 * @param pattern - glob 模式
 * @param matches - 收集结果的数组
 */
function walk(
  dir: string,
  basePath: string,
  pattern: string,
  matches: string[],
): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    // 无权限或不存在 → 静默跳过
    return;
  }

  for (const entry of entries) {
    // 上限保护，提前剪枝
    if (matches.length >= MAX_GLOB) {
      return;
    }
    // 跳过常见无关目录整棵子树
    if (SKIP_DIRS.has(entry)) {
      continue;
    }

    const full = join(dir, entry);
    // 归一化为 / 分隔，保证 globToRegex 的 [^/] 判定跨平台一致
    const rel = relative(basePath, full).split(sep).join('/');

    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }

    if (st.isDirectory()) {
      walk(full, basePath, pattern, matches);
    } else if (st.isFile() && matchGlob(rel, pattern)) {
      matches.push(rel);
    }
  }
}

/**
 * 安全取文件 mtime（毫秒），失败返回 null
 * @param fullPath - 文件绝对路径
 * @returns mtime 毫秒数或 null
 */
function tryMtime(fullPath: string): number | null {
  try {
    return statSync(fullPath).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * 按模式找文件工具
 *
 * 给定 glob 模式（可带搜索根目录），返回匹配的文件路径列表；
 * 自动忽略常见无关目录，结果按最近修改时间倒序，设有数量上限。
 */
export class GlobTool implements Tool {
  /** 工具名 */
  public readonly name = 'Glob';
  /** 给模型看的描述 */
  public readonly description = GLOB_DESCRIPTION;
  /** 安全分类：只读，可并发执行 */
  public readonly category = 'read' as const;

  /**
   * 返回 OpenAI function parameters 形态的 JSON Schema
   * @returns 参数 schema
   */
  public schema(): Record<string, unknown> {
    return {
      type: 'object',
      properties: {
        pattern: {
          type: 'string',
          description: 'Glob pattern, e.g. "**/*.ts" or "src/**/*.test.ts".',
        },
        path: {
          type: 'string',
          description: 'Base directory to search from (defaults to work dir).',
        },
      },
      required: ['pattern'],
    };
  }

  /**
   * 执行按模式找文件
   * @param args - 参数对象，含 pattern / path
   * @param ctx - 工具上下文，提供工作目录
   * @returns 工具结果
   */
  public async execute(
    args: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    const pattern = strArg(args, 'pattern');
    if (pattern === '') {
      return { output: 'Error: pattern is required', isError: true };
    }

    const basePath = strArg(args, 'path', ctx.workDir);

    try {
      if (!existsDir(basePath)) {
        return {
          output: `Error: path not found: ${basePath}`,
          isError: true,
        };
      }

      const matches: string[] = [];
      // 起点为文件时直接判定该单文件
      const startStat = statSync(basePath);
      if (startStat.isFile()) {
        const rel = relative(basePath, basePath).split(sep).join('/');
        if (matchGlob(rel === '' ? basePath : rel, pattern)) {
          matches.push(basePath);
        }
      } else {
        walk(basePath, basePath, pattern, matches);
      }

      if (matches.length === 0) {
        return {
          output: 'No files matched the pattern.',
          isError: false,
        };
      }

      // 按 mtime 倒序；stat 失败 fallback 到 localeCompare
      matches.sort((a, b) => {
        const ta = tryMtime(join(basePath, a));
        const tb = tryMtime(join(basePath, b));
        if (ta !== null && tb !== null) {
          return tb - ta;
        }
        return a.localeCompare(b);
      });

      return { output: matches.join('\n'), isError: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        output: `Error in glob: ${message}`,
        isError: true,
      };
    }
  }
}

/**
 * 判断路径是否存在（文件或目录）
 * @param p - 路径
 * @returns 是否存在
 */
function existsDir(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}
