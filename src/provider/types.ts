/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : provider/types.ts
 * Author     : sumu
 * Date       : 2026/06/30
 * Version    : 0.0.0
 * Description: Provider 层类型定义，包含消息、流块与统一 Provider 接口
 * ======================================================
 */

/** 可发送给模型的角色类型 */
export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

/** 模型请求调用工具时的一次工具调用 */
export interface ToolCall {
  /** 工具调用 ID（OpenAI 的 tool_call_id，回灌时配对） */
  id: string;
  /** 工具名 */
  name: string;
  /** 参数对象（已 JSON.parse） */
  arguments: Record<string, unknown>;
}

/** 发送给模型的一条聊天消息 */
export interface ChatMessage {
  /** 消息角色 */
  role: ChatRole;
  /** 消息文本内容 */
  content: string;
  /** assistant 消息携带的工具调用（对应 OpenAI assistant.tool_calls） */
  toolCalls?: ToolCall[];
  /** tool 角色消息携带的工具调用 ID（OpenAI tool_call_id） */
  toolCallId?: string;
}

/** Token 用量统计 */
export interface TokenUsage {
  /** 提示 token 数量（已扣除缓存命中部分，避免双计） */
  promptTokens: number;
  /** 生成 token 数量 */
  completionTokens: number;
  /** 总 token 数量 */
  totalTokens: number;
  /** 缓存命中复用的 token 数（OpenAI 兼容端点 prompt_tokens_details.cached_tokens，缺失为 0） */
  cachedTokens: number;
}

/** Token 用量零值（会话起点、/clear 重置时复用） */
export const INITIAL_TOKEN_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  cachedTokens: 0,
};

/** Provider 流式返回的最小单元 */
export interface ChatStreamChunk {
  /** 块类型：content 为最终答案文本，thinking 为思考过程，usage 为 token 用量，tool_call 为一次完整的工具调用 */
  type: 'content' | 'thinking' | 'usage' | 'tool_call';
  /** 文本增量，content 与 thinking 类型时使用 */
  delta?: string;
  /** token 用量，usage 类型时使用 */
  usage?: TokenUsage;
  /** 工具调用，tool_call 类型时使用（一条工具调用拼接完成时发出一次） */
  toolCall?: ToolCall;
  /** 原始流式 chunk 引用（DEBUG 日志专用，业务逻辑不读） */
  raw?: unknown;
}

/** Provider 统一接口，屏蔽不同后端的协议差异 */
export interface Provider {
  /** 当前 Provider 对应的协议标识 */
  readonly protocol: string;
  /** 请求基础链接（DEBUG 日志记录用，不含 apiKey） */
  readonly baseUrl: string;
  /** 当前模型名（DEBUG 日志记录用） */
  readonly model: string;

  /**
   * 发起流式对话请求
   * @param request - 包含聊天消息列表与可选工具定义的请求对象
   * @param signal - 用于取消请求的 AbortSignal
   * @returns 异步可迭代器，逐块产出 ChatStreamChunk
   */
  stream(
    request: { messages: ChatMessage[]; tools?: unknown[] },
    signal?: AbortSignal,
  ): AsyncIterable<ChatStreamChunk>;
}
