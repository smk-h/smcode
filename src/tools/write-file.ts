/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/write-file.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 写文件工具——覆盖写入，自动创建父目录
 * ======================================================
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { WRITE_FILE_DESCRIPTION } from './descriptions.js';
import { strArg } from './types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

/**
 * 写文件工具
 *
 * 给定路径与内容覆盖写入；父目录不存在时自动递归创建；
 * 返回成功摘要（含行数）或结构化错误。
 */
export class WriteFileTool implements Tool {
  /** 工具名 */
  public readonly name = 'WriteFile';
  /** 给模型看的描述 */
  public readonly description = WRITE_FILE_DESCRIPTION;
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
          description: 'The absolute path to the file to write.',
        },
        content: {
          type: 'string',
          description: 'The full content to write to the file.',
        },
      },
      required: ['file_path', 'content'],
    };
  }

  /**
   * 执行写文件
   * @param args - 参数对象，含 file_path / content
   * @param _ctx - 工具上下文（本工具未使用）
   * @returns 工具结果
   */
  public async execute(
    args: Record<string, unknown>,
    _ctx: ToolContext,
  ): Promise<ToolResult> {
    const filePath = strArg(args, 'file_path');
    const content = strArg(args, 'content');

    if (filePath === '') {
      return { output: 'Error: file_path is required', isError: true };
    }
    // content 允许为空串（清空文件），但字段必须显式存在
    if (args.content === undefined) {
      return { output: 'Error: content is required', isError: true };
    }

    try {
      // 先建父目录，避免写嵌套路径时失败
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, content, 'utf-8');
      const lines = content.split('\n').length;
      return {
        output: `File written: ${filePath} (${lines} lines)`,
        isError: false,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        output: `Error writing file: ${message}`,
        isError: true,
      };
    }
  }
}
