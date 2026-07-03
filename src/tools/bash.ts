/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/bash.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 执行命令工具——超时保护、按命令语义判定错误
 * ======================================================
 */

import { execSync } from 'node:child_process';

import { BASH_DESCRIPTION } from './descriptions.js';
import { intArg, strArg } from './types.js';
import type { Tool, ToolContext, ToolResult } from './types.js';

/** 超时上限（秒） */
const MAX_TIMEOUT = 600;

/** 默认超时（秒） */
const DEFAULT_TIMEOUT = 120;

/** stdout / stderr 缓冲上限（字节） */
const MAX_BUFFER = 10 * 1024 * 1024;

/**
 * 命令退出码阈值表
 *
 * grep / diff / test / find 等命令以退出码 1 表达「正常的无匹配 / 有差异 / 假」，
 * 不应视为错误。键为命令 basename，值为「视为错误的退出码下限」。
 */
const commandErrorThresholds: Map<string, number> = new Map([
  ['grep', 2],
  ['egrep', 2],
  ['fgrep', 2],
  ['rg', 2],
  ['diff', 2],
  ['test', 2],
  ['[', 2],
  ['find', 2],
]);

/**
 * 取命令的末段 basename（处理管道与前缀赋值）
 * @param command - 原始命令串
 * @returns 末段命令的 basename，可能为空串
 */
function lastCommandBasename(command: string): string {
  // 取管道最后一段
  const segments = command.split('|');
  const last = segments[segments.length - 1]?.trim() ?? '';
  if (last === '') {
    return '';
  }
  const tokens = last.split(/\s+/);
  // 跳过形如 VAR=value 的环境变量前缀
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) {
    idx++;
  }
  const cmd = tokens[idx] ?? '';
  // basename 去路径前缀（兼容 / 与 \）
  const parts = cmd.split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

/**
 * 按命令语义判定退出码是否为错误
 * @param command - 原始命令串
 * @param exitCode - 退出码（可能为 null）
 * @returns 是否视为错误
 */
export function interpretExitCode(
  command: string,
  exitCode: number | null,
): boolean {
  if (exitCode === null) {
    return true;
  }
  const base = lastCommandBasename(command);
  const threshold = commandErrorThresholds.get(base);
  if (threshold !== undefined) {
    return exitCode >= threshold;
  }
  return exitCode !== 0;
}

/**
 * 执行命令工具
 *
 * 在工作目录执行 shell 命令，受超时约束；
 * 返回 stdout / stderr / 退出码；超时或非零退出以结构化结果返回。
 */
export class BashTool implements Tool {
  /** 工具名 */
  public readonly name = 'Bash';
  /** 给模型看的描述 */
  public readonly description = BASH_DESCRIPTION;
  /** 安全分类：可执行任意副作用命令，串行执行 */
  public readonly category = 'command' as const;

  /**
   * 返回 OpenAI function parameters 形态的 JSON Schema
   * @returns 参数 schema
   */
  public schema(): Record<string, unknown> {
    return {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'The shell command to execute.',
        },
        timeout: {
          type: 'integer',
          default: DEFAULT_TIMEOUT,
          description: `Maximum execution time in seconds (max ${MAX_TIMEOUT}).`,
        },
      },
      required: ['command'],
    };
  }

  /**
   * 执行命令
   * @param args - 参数对象，含 command / timeout
   * @param ctx - 工具上下文，提供工作目录
   * @returns 工具结果
   */
  public async execute(
    args: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<ToolResult> {
    const command = strArg(args, 'command');
    if (command === '') {
      return { output: 'Error: command is required', isError: true };
    }

    const timeout = Math.min(intArg(args, 'timeout', DEFAULT_TIMEOUT), MAX_TIMEOUT);
    // Windows 用 cmd.exe，其他平台用 bash
    const shell = process.platform === 'win32'
      ? (process.env.ComSpec ?? 'cmd.exe')
      : 'bash';

    try {
      const stdout = execSync(command, {
        shell,
        cwd: ctx.workDir,
        timeout: timeout * 1000,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: MAX_BUFFER,
      });
      return {
        output: `$ ${command}\n${stdout}(exit code 0)`,
        isError: false,
      };
    } catch (error) {
      const err = error as NodeJS.ErrnoException & {
        stdout?: string;
        stderr?: string;
        status?: number;
        killed?: boolean;
        signal?: string;
      };
      // 超时被杀：返回明确的超时错误
      if (err.killed === true || err.signal === 'SIGTERM') {
        return {
          output: `$ ${command}\nError: command timed out after ${timeout}s`,
          isError: true,
        };
      }
      const stdout = err.stdout ?? '';
      const stderr = err.stderr ?? '';
      const exitCode = err.status ?? null;
      const isError = interpretExitCode(command, exitCode);
      return {
        output:
          `$ ${command}\n${stdout}STDERR: ${stderr}(exit code ${exitCode})`,
        isError,
      };
    }
  }
}
