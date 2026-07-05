/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : agent/events.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: Agent 事件联合类型，协议无关，供 TUI 消费
 * ======================================================
 */

import type { ToolCall, TokenUsage } from '../provider/types.js';
import type { ToolResult } from '../tools/types.js';

/** ReAct 循环结束的原因 */
export type LoopStopReason =
  /** 自然完成——模型给出无工具调用的纯文本 */
  | 'end_turn'
  /** 触及迭代上限（兜底安全网） */
  | 'max_iterations'
  /** 用户取消（Esc / Ctrl+C 中断本轮） */
  | 'interrupted'
  /** 连续请求未知工具达阈值 */
  | 'unknown_tools'
  /** 流出错（模型流返回错误） */
  | 'error';

/** Agent 运行过程中产出的事件 */
export type AgentEvent =
  /** 助手正文文本增量 */
  | { type: 'stream_text'; text: string }
  /** 思考过程文本增量 */
  | { type: 'thinking_text'; text: string }
  /** 模型请求了一次工具调用（含完整参数） */
  | { type: 'tool_use'; toolCall: ToolCall }
  /** 单个工具执行完成（含结果与耗时） */
  | {
      type: 'tool_result';
      toolCallId: string;
      toolName: string;
      result: ToolResult;
      elapsed: number;
    }
  /** token 用量统计 */
  | { type: 'usage'; usage: TokenUsage }
  /** 一次 stream 调用（一轮迭代）完成——多轮循环里每轮结束 yield 一次，驱动 TUI 轮次计数 */
  | { type: 'turn_complete' }
  /** 整个 ReAct 循环结束——驱动 TUI 回空闲态，stopReason 区分停止条件 */
  | { type: 'loop_complete'; stopReason: LoopStopReason }
  /** 运行出错（兜底，N3） */
  | { type: 'error'; error: Error }
  /** 模型调用了 ExitPlanMode，请求用户审批计划（ch13 新增） */
  | { type: 'plan_exit_request'; planContent: string; planPath: string };
