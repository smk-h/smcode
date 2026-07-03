/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/read-file.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 读文件工具——读取文件文本并带行号返回
 * ======================================================
 */

import { existsSync, readFileSync, statSync } from 'node:fs';

import { READ_FILE_DESCRIPTION } from './descriptions.js';
import { intArg, strArg } from './types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

/** 默认起始偏移（0-based 行号） */
const DEFAULT_OFFSET = 0;

/** 默认最大读取行数 */
const DEFAULT_LIMIT = 2000;

/**
 * 读文件工具
 *
 * 给定路径返回带行号的文件内容；支持 offset / limit 切片；
 * 文件不存在 / 是目录 / 不可读时返回结构化错误。
 */
export class ReadFileTool implements Tool {
  /** 工具名 */
  public readonly name = 'ReadFile';
  /** 给模型看的描述 */
  public readonly description = READ_FILE_DESCRIPTION;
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
        file_path: {
          type: 'string',
          description: 'The absolute path to the file to read.',
        },
        offset: {
          type: 'integer',
          default: DEFAULT_OFFSET,
          description: 'The line number to start reading from (0-based).',
        },
        limit: {
          type: 'integer',
          default: DEFAULT_LIMIT,
          description: 'The maximum number of lines to read.',
        },
      },
      required: ['file_path'],
    };
  }

  /**
   * 执行读文件
   * @param args - 参数对象，含 file_path / offset / limit
   * @param _ctx - 工具上下文（本工具未使用）
   * @returns 工具结果
   */
  public async execute(
    args: Record<string, unknown>,
    _ctx: ToolContext,
  ): Promise<ToolResult> {
    const filePath = strArg(args, 'file_path');
    if (filePath === '') {
      return { output: 'Error: file_path is required', isError: true };
    }

    try {
      if (!existsSync(filePath)) {
        return {
          output: `Error: file not found: ${filePath}`,
          isError: true,
        };
      }

      const stat = statSync(filePath);
      if (stat.isDirectory()) {
        return {
          output: `Error: ${filePath} is a directory. Use Glob to list files.`,
          isError: true,
        };
      }

      const offset = intArg(args, 'offset', DEFAULT_OFFSET);
      const limit = intArg(args, 'limit', DEFAULT_LIMIT);
      const content = readFileSync(filePath, 'utf-8');
      const lines = content.split('\n');
      const slice = lines.slice(offset, offset + limit);
      // 行号从 1 开始，tab 分隔便于引用
      const numbered = slice
        .map((line, i) => `${offset + i + 1}\t${line}`)
        .join('\n');

      return { output: numbered, isError: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        output: `Error reading file: ${message}`,
        isError: true,
      };
    }
  }
}
