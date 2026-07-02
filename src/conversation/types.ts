/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : conversation/types.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 会话模块类型定义，支持思考过程与工具调用回合
 * ======================================================
 */

import type { ToolCall } from '../provider/types.js';

/** 工具结果块（回灌给模型） */
export interface ToolResultBlock {
  /** 对应的工具调用 ID */
  toolCallId: string;
  /** 结果文本 */
  content: string;
  /** 是否为错误 */
  isError: boolean;
}

/** TUI 内部维护的展示级消息 */
export interface ConversationMessage {
  /** 消息角色 */
  role: 'user' | 'assistant' | 'system' | 'tool';
  /** 消息文本内容 */
  content: string;
  /** 思考过程内容 */
  thinking?: string;
  /** 是否仍在流式接收中 */
  streaming?: boolean;
  /** assistant 消息携带的工具调用（对应 OpenAI assistant.tool_calls） */
  toolCalls?: ToolCall[];
  /** tool 角色消息携带的工具结果列表 */
  toolResults?: ToolResultBlock[];
}
