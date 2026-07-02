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
  /** 本轮对话完成（含纯文本与工具闭环两种情形） */
  | { type: 'turn_complete' }
  /** 运行出错（兜底，N3） */
  | { type: 'error'; error: Error };
