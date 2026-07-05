/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : provider/openai.ts
 * Author     : sumu
 * Date       : 2026/06/30
 * Version    : 0.0.0
 * Description: OpenAI 兼容协议 Provider 实现
 * ======================================================
 */

import OpenAI from 'openai';

import type { ProviderItemConfig } from '../config/types.js';
import type {
  ChatMessage,
  ChatStreamChunk,
  Provider,
  ToolCall,
} from './types.js';

/** 流式工具调用分片的累积态 */
interface PendingToolCall {
  /** 工具调用 ID */
  id: string;
  /** 工具名 */
  name: string;
  /** 已到达的 arguments JSON 字符串片段（未 JSON.parse） */
  args: string;
}

/** OpenAI 兼容协议 Provider */
export class OpenAIProvider implements Provider {
  /** 协议标识 */
  public readonly protocol = 'openai';
  /** 请求基础链接（DEBUG 日志记录用，不含 apiKey） */
  public readonly baseUrl: string;
  /** 当前模型名（DEBUG 日志记录用） */
  public readonly model: string;

  private readonly _client: OpenAI;
  private readonly _config: ProviderItemConfig;

  /**
   * @param config - Provider 配置
   */
  constructor(config: ProviderItemConfig) {
    this._config = config;
    this.baseUrl = config.baseUrl;
    this.model = config.model;
    this._client = new OpenAI({
      baseURL: config.baseUrl,
      apiKey: config.apiKey,
    });
  }

  /**
   * 将内部 ChatMessage（camelCase）序列化为 OpenAI 认得的形态（snake_case）
   *
   * OpenAI Chat Completions 要求：
   * - assistant 的工具调用字段为 tool_calls，每项含 id / type / function.{name,arguments}
   * - tool 角色消息字段为 tool_call_id
   *
   * @param messages - 内部消息列表
   * @returns OpenAI SDK 消息列表
   */
  private _serializeMessages(
    messages: ChatMessage[],
  ): OpenAI.ChatCompletionMessageParam[] {
    return messages.map((message) => {
      if (message.role === 'assistant' && message.toolCalls) {
        return {
          role: 'assistant',
          content: message.content || null,
          tool_calls: message.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function' as const,
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          })),
        };
      }

      if (message.role === 'tool') {
        return {
          role: 'tool',
          content: message.content,
          tool_call_id: message.toolCallId ?? '',
        };
      }

      return {
        role: message.role,
        content: message.content,
      } as OpenAI.ChatCompletionMessageParam;
    });
  }

  /**
   * 发起流式对话请求
   * @param request - 包含聊天消息列表与可选工具定义的请求对象
   * @param signal - 用于取消请求的 AbortSignal
   * @returns 异步可迭代器，逐块产出 content / thinking / tool_call / usage
   */
  public async *stream(
    request: { messages: ChatMessage[]; tools?: unknown[] },
    signal?: AbortSignal,
  ): AsyncIterable<ChatStreamChunk> {
    const createParams: OpenAI.ChatCompletionCreateParamsStreaming = {
      model: this._config.model,
      messages: this._serializeMessages(request.messages),
      stream: true,
      stream_options: {
        include_usage: true,
      },
    };

    // 工具定义非空时注入 tools，使模型知道可用工具
    if (request.tools !== undefined && request.tools.length > 0) {
      createParams.tools = request.tools as OpenAI.ChatCompletionTool[];
    }

    const stream = await this._client.chat.completions.create(createParams, {
      signal,
    });

    // 按 index 累积流式到达的工具调用分片（同一调用的 arguments 被切成多段）
    const pendingToolCalls = new Map<number, PendingToolCall>();

    for await (const chunk of stream) {
      const choice = chunk.choices[0];

      // 思考字段在不同 OpenAI 兼容后端中命名不同：
      // - DeepSeek / OpenAI 官方：reasoning_content
      // - Ollama（含云端 OpenAI 兼容端点）：reasoning
      const delta = choice?.delta as
        | {
            content?: string;
            reasoning_content?: string;
            reasoning?: string;
            tool_calls?: Array<{
              index: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          }
        | undefined;

      const reasoningContent = delta?.reasoning_content ?? delta?.reasoning;

      if (reasoningContent) {
        yield {
          type: 'thinking',
          delta: reasoningContent,
          raw: chunk,
        };
      }

      if (delta?.content) {
        yield {
          type: 'content',
          delta: delta.content,
          raw: chunk,
        };
      }

      // 累积工具调用分片：按 index 区分多个并发调用
      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          const existing = pendingToolCalls.get(tc.index);
          if (existing === undefined) {
            // 首次见到该 index：记录 id 与 name
            pendingToolCalls.set(tc.index, {
              id: tc.id ?? '',
              name: tc.function?.name ?? '',
              args: tc.function?.arguments ?? '',
            });
          } else {
            // 后续分片：追加 arguments 字符串
            if (tc.id !== undefined) {
              existing.id = tc.id;
            }
            if (tc.function?.name !== undefined) {
              existing.name = tc.function.name;
            }
            if (tc.function?.arguments !== undefined) {
              existing.args += tc.function.arguments;
            }
          }
        }
      }

      // finish_reason 到来时，把累积的工具调用一次性产出
      if (choice?.finish_reason !== undefined && choice?.finish_reason !== null) {
        for (const pending of pendingToolCalls.values()) {
          let parsedArgs: Record<string, unknown>;
          try {
            // 空 arguments 兜底为 {}（无参工具或兼容端点发空串）
            parsedArgs = pending.args === ''
              ? {}
              : JSON.parse(pending.args) as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }
          const toolCall: ToolCall = {
            id: pending.id,
            name: pending.name,
            arguments: parsedArgs,
          };
          yield { type: 'tool_call', toolCall, raw: chunk };
        }
        pendingToolCalls.clear();
      }

      if (chunk.usage) {
        // 解析缓存命中 token（OpenAI 兼容端点 prompt_tokens_details.cached_tokens）
        // 缺失时按 0 兜底（N6 健壮性）；promptTokens 减除 cachedTokens 避免双计
        const cachedTokens =
          chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
        const promptTokens = Math.max(
          0,
          (chunk.usage.prompt_tokens ?? 0) - cachedTokens,
        );
        yield {
          type: 'usage',
          usage: {
            promptTokens,
            completionTokens: chunk.usage.completion_tokens ?? 0,
            totalTokens: chunk.usage.total_tokens ?? 0,
            cachedTokens,
          },
          raw: chunk,
        };
      }
    }
  }
}
