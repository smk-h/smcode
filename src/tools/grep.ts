/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/grep.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 搜代码内容工具——正则按行搜，自实现目录遍历
 * ======================================================
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { GREP_DESCRIPTION } from './descriptions.js';
import { globToRegex, SKIP_DIRS, strArg } from './types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

/** 结果数量上限 */
const MAX_RESULTS = 500;

/**
 * 递归遍历目录，按行搜索匹配正则的内容
 * @param dir - 当前遍历目录
 * @param basePath - 搜索根（用于计算相对路径）
 * @param regex - 已编译的搜索正则
 * @param results - 收集结果的数组
 * @param includeRe - 文件名过滤正则（可为 null）
 */
function walk(
  dir: string,
  basePath: string,
  regex: RegExp,
  results: string[],
  includeRe: RegExp | null,
): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }

  for (const entry of entries) {
    // 上限保护，提前剪枝
    if (results.length >= MAX_RESULTS) {
      return;
    }
    // 跳过常见无关目录整棵子树
    if (SKIP_DIRS.has(entry)) {
      continue;
    }

    const full = join(dir, entry);
    const rel = relative(basePath, full).split(sep).join('/');

    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }

    if (st.isDirectory()) {
      walk(full, basePath, regex, results, includeRe);
    } else if (st.isFile()) {
      // include 过滤：匹配文件名（basename）
      if (includeRe !== null && !includeRe.test(entry)) {
        continue;
      }
      searchFile(full, rel, regex, results);
    }
  }
}

/**
 * 在单个文件中按行搜索
 * @param filePath - 文件绝对路径
 * @param relPath - 相对路径（用于结果展示）
 * @param regex - 搜索正则
 * @param results - 收集结果的数组
 */
function searchFile(
  filePath: string,
  relPath: string,
  regex: RegExp,
  results: string[],
): void {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf-8');
  } catch {
    // 二进制 / 不可读 → 跳过
    return;
  }

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (results.length >= MAX_RESULTS) {
      return;
    }
    if (regex.test(lines[i])) {
      results.push(`${relPath}:${i + 1}:${lines[i]}`);
    }
    // 同一行内 lastIndex 需复位，避免 g 标志干扰；此处用无 g 正则无需复位
  }
}

/**
 * 搜代码内容工具
 *
 * 给定搜索模式（与可选路径范围、文件名过滤），在文件内容中检索，
 * 返回命中位置（文件 / 行 / 内容）；结果设有数量上限。
 */
export class GrepTool implements Tool {
  /** 工具名 */
  public readonly name = 'Grep';
  /** 给模型看的描述 */
  public readonly description = GREP_DESCRIPTION;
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
          description: 'Regular expression source to search for.',
        },
        path: {
          type: 'string',
          description: 'Directory or file to search (defaults to work dir).',
        },
        include: {
          type: 'string',
          description: 'Glob pattern to filter file names, e.g. "*.ts".',
        },
      },
      required: ['pattern'],
    };
  }

  /**
   * 执行搜代码内容
   * @param args - 参数对象，含 pattern / path / include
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

    // 编译正则（大小写不敏感）；失败返回结构化错误
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, 'i');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        output: `Error: invalid regex pattern: ${message}`,
        isError: true,
      };
    }

    const include = strArg(args, 'include', '');
    const includeRe = include !== '' ? globToRegex(include) : null;
    const searchPath = strArg(args, 'path', ctx.workDir);

    try {
      const startStat = statSync(searchPath);
      const results: string[] = [];

      if (startStat.isFile()) {
        searchFile(searchPath, searchPath, regex, results);
      } else {
        walk(searchPath, searchPath, regex, results, includeRe);
      }

      if (results.length === 0) {
        return { output: 'No matches found.', isError: false };
      }

      let output = results.join('\n');
      if (results.length >= MAX_RESULTS) {
        output += `\n(results truncated at ${MAX_RESULTS} matches)`;
      }
      return { output, isError: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        output: `Error in grep: ${message}`,
        isError: true,
      };
    }
  }
}
