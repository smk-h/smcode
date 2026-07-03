/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : agent/streaming-executor.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 工具调用并发执行器——把已完成的工具调用入队并并发跑出来
 * ======================================================
 */

import type { ToolCall } from '../provider/types.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ToolContext, ToolResult } from '../tools/types.js';

/** 单个待执行的工具调用 */
interface PendingCall {
  /** 工具调用（含 id / name / arguments） */
  toolCall: ToolCall;
}

/** collectResults 返回的单条结果 */
export interface ExecutedToolCall {
  /** 触发的工具调用 */
  toolCall: ToolCall;
  /** 执行结果 */
  result: ToolResult;
  /** 耗时（秒） */
  elapsed: number;
}

/** 收集结果选项：控制本批并发或串行 */
export interface CollectOptions {
  /** true：本批 submit 后用 Promise.all 一次性并发收；false：逐个 await 串行收（保证一个一个跑） */
  parallel: boolean;
}

/**
 * 工具调用执行器
 *
 * 接收一轮 stream 中收集到的全部工具调用，submit 入队后通过
 * collectResults 执行。未知工具与执行异常均被转成结构化错误，
 * 绝不抛出。parallel=true 用 Promise.all 并发，false 逐个串行。
 */
export class StreamingExecutor {
  /** 工具注册中心 */
  private readonly _registry: ToolRegistry;
  /** 工具执行上下文 */
  private readonly _ctx: ToolContext;
  /** 待执行队列 */
  private _pending: PendingCall[] = [];

  /**
   * @param registry - 工具注册中心
   * @param ctx - 工具执行上下文
   */
  constructor(registry: ToolRegistry, ctx: ToolContext) {
    this._registry = registry;
    this._ctx = ctx;
  }

  /**
   * 入队一个工具调用
   * @param toolCall - 工具调用
   */
  public submit(toolCall: ToolCall): void {
    this._pending.push({ toolCall });
  }

  /**
   * 是否还有待执行调用
   * @returns 队列非空返回 true
   */
  public hasPending(): boolean {
    return this._pending.length > 0;
  }

  /**
   * 执行全部已入队的工具调用
   *
   * 把 _pending swap 到局部变量后执行：
   * - options.parallel=true（默认）：用 Promise.all 并发执行
   * - options.parallel=false：逐个 await 串行执行（保证一个一个跑）
   *
   * 单条执行逻辑（未知工具名 → unknown tool 错误、execute 抛异常 → 结构化错误）
   * 由 _runOne 统一承载，始终 resolve，不 reject。
   *
   * @param options - 收集选项，省略时默认 parallel=true（向后兼容）
   * @returns 执行结果数组（含每条的 toolCall / result / elapsed）
   */
  public async collectResults(options?: CollectOptions): Promise<ExecutedToolCall[]> {
    // swap 出队列，使本实例可被复用
    const calls = this._pending;
    this._pending = [];

    const parallel = options?.parallel ?? true;
    if (parallel) {
      // 并发：每条独立 Promise，整体用 Promise.all 收
      return Promise.all(calls.map((call) => this._runOne(call)));
    }

    // 串行：逐个 await，保证写入/命令类工具一个一个跑
    const results: ExecutedToolCall[] = [];
    for (const call of calls) {
      results.push(await this._runOne(call));
    }
    return results;
  }

  /**
   * 执行单个工具调用的统一逻辑
   *
   * 未知工具 → 返回 unknown tool 错误；execute 抛异常 → 包成结构化错误；
   * 正常 → 返回工具结果。始终 resolve，记录 elapsed（秒）。
   *
   * @param call - 待执行的工具调用
   * @returns 执行结果（含 toolCall / result / elapsed）
   */
  private async _runOne(call: PendingCall): Promise<ExecutedToolCall> {
    const start = Date.now();
    const tool = this._registry.get(call.toolCall.name);

    // 未知工具：结构化错误，不抛
    if (tool === undefined) {
      return {
        toolCall: call.toolCall,
        result: {
          output: `Error: unknown tool '${call.toolCall.name}'`,
          isError: true,
        },
        elapsed: (Date.now() - start) / 1000,
      };
    }

    // 兜底 try/catch：即使 tool.execute 意外抛异常也转成结构化错误
    try {
      const result = await tool.execute(call.toolCall.arguments, this._ctx);
      return {
        toolCall: call.toolCall,
        result,
        elapsed: (Date.now() - start) / 1000,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        toolCall: call.toolCall,
        result: {
          output: `Error executing ${call.toolCall.name}: ${message}`,
          isError: true,
        },
        elapsed: (Date.now() - start) / 1000,
      };
    }
  }
}
