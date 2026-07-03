/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/edit-file.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 改文件工具——对原文片段做唯一匹配替换
 * ======================================================
 */

import { readFileSync, writeFileSync } from 'node:fs';

import { EDIT_FILE_DESCRIPTION } from './descriptions.js';
import { boolArg, strArg } from './types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

/**
 * 改文件工具
 *
 * 给定路径、原文片段、新文片段，对原文片段做唯一匹配替换；
 * 匹配 0 次或多于 1 次时返回带匹配数的清晰错误，让模型据此重试；
 * 可选 replace_all 开关允许一次替换多处命中。
 */
export class EditFileTool implements Tool {
  /** 工具名 */
  public readonly name = 'EditFile';
  /** 给模型看的描述 */
  public readonly description = EDIT_FILE_DESCRIPTION;
  /** 安全分类：有副作用，串行执行 */
  public readonly category = 'write' as const;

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
          description: 'The absolute path to the file to edit.',
        },
        old_string: {
          type: 'string',
          description: 'The exact text to replace (must match exactly).',
        },
        new_string: {
          type: 'string',
          description: 'The text to replace old_string with.',
        },
        replace_all: {
          type: 'boolean',
          default: false,
          description: 'Replace all occurrences of old_string.',
        },
      },
      required: ['file_path', 'old_string', 'new_string'],
    };
  }

  /**
   * 执行改文件
   * @param args - 参数对象，含 file_path / old_string / new_string / replace_all
   * @param _ctx - 工具上下文（本工具未使用）
   * @returns 工具结果
   */
  public async execute(
    args: Record<string, unknown>,
    _ctx: ToolContext,
  ): Promise<ToolResult> {
    const filePath = strArg(args, 'file_path');
    const oldString = strArg(args, 'old_string');
    const newString = strArg(args, 'new_string');
    const replaceAll = boolArg(args, 'replace_all', false);

    if (filePath === '') {
      return { output: 'Error: file_path is required', isError: true };
    }
    if (args.old_string === undefined) {
      return { output: 'Error: old_string is required', isError: true };
    }
    if (args.new_string === undefined) {
      return { output: 'Error: new_string is required', isError: true };
    }
    if (oldString === newString) {
      return {
        output: 'Error: old_string equals new_string, nothing to change',
        isError: true,
      };
    }

    try {
      const content = readFileSync(filePath, 'utf-8');
      // split-join 计算匹配数，避免正则元字符干扰
      const count = content.split(oldString).length - 1;

      if (count === 0) {
        return {
          output: 'Error: old_string not found in file',
          isError: true,
        };
      }

      if (!replaceAll && count > 1) {
        return {
          output:
            `Error: old_string found ${count} times in file. `
            + 'It must be unique. Add more surrounding context, '
            + 'or set replace_all to true.',
          isError: true,
        };
      }

      // replaceAll 时替换全部；唯一匹配时只替换第一处
      const updated = replaceAll
        ? content.split(oldString).join(newString)
        : content.replace(oldString, newString);
      writeFileSync(filePath, updated, 'utf-8');

      const suffix = replaceAll && count > 1 ? ` (${count} replacements)` : '';
      return {
        output: `File edited: ${filePath}${suffix}`,
        isError: false,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        output: `Error editing file: ${message}`,
        isError: true,
      };
    }
  }
}
