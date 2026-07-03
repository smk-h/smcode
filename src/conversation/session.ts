/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : conversation/session.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 当前对话会话的历史管理，支持思考过程与工具调用回合
 * ======================================================
 */

import type { ChatMessage, ChatStreamChunk, ToolCall } from '../provider/types.js';
import type { ConversationMessage, ToolResultBlock } from './types.js';

/** 当前对话会话，在内存中维护用户与助手的消息历史 */
export class ConversationSession {
  private _messages: ConversationMessage[] = [];

  /**
   * @param systemPrompt - 可选的系统提示词，置于历史首条
   */
  constructor(systemPrompt?: string) {
    if (systemPrompt !== undefined && systemPrompt !== '') {
      this._messages = [{ role: 'system', content: systemPrompt }];
    }
  }

  /**
   * 追加一条用户消息
   * @param content - 用户输入内容
   */
  public addUserMessage(content: string): void {
    this._messages = [
      ...this._messages,
      { role: 'user', content },
    ];
  }

  /**
   * 创建一条空的助手消息并开始流式接收
   * @returns 助手消息在会话中的索引 ID，用于后续追加内容
   */
  public startAssistantResponse(): number {
    const id = this._messages.length;
    this._messages = [
      ...this._messages,
      {
        role: 'assistant',
        content: '',
        thinking: '',
        streaming: true,
      },
    ];
    return id;
  }

  /**
   * 向指定助手消息追加流式块
   * @param id - 助手消息索引 ID
   * @param chunk - Provider 返回的流块
   */
  public appendToAssistant(id: number, chunk: ChatStreamChunk): void {
    this._messages = this._messages.map((message, index) => {
      if (index !== id || message.role !== 'assistant') {
        return message;
      }

      if (chunk.type === 'content' && chunk.delta) {
        return {
          ...message,
          content: message.content + chunk.delta,
        };
      }

      if (chunk.type === 'thinking' && chunk.delta) {
        return {
          ...message,
          thinking: (message.thinking ?? '') + chunk.delta,
        };
      }

      return message;
    });
  }

  /**
   * 结束指定助手消息的流式接收
   * @param id - 助手消息索引 ID
   */
  public finalizeAssistant(id: number): void {
    this._messages = this._messages.map((message, index) => {
      if (index !== id || message.role !== 'assistant') {
        return message;
      }
      return { ...message, streaming: false };
    });
  }

  /**
   * 追加一条完整的助手消息（含可选思考与工具调用），用于工具闭环落库
   *
   * 与 startAssistantResponse + appendToAssistant 的逐块拼接不同，
   * 本方法一次性写入最终态，供 Agent 在一轮 stream 结束后调用。
   *
   * @param text - 助手正文
   * @param thinking - 思考过程文本（可为空串）
   * @param toolCalls - 本轮请求的工具调用（可为空数组）
   */
  public addAssistantFull(
    text: string,
    thinking: string,
    toolCalls: ToolCall[],
  ): void {
    this._messages = [
      ...this._messages,
      {
        role: 'assistant',
        content: text,
        thinking: thinking || undefined,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      },
    ];
  }

  /**
   * 追加工具结果回合（回灌给模型）
   * @param results - 工具结果块列表
   */
  public addToolResults(results: ToolResultBlock[]): void {
    this._messages = [
      ...this._messages,
      {
        role: 'tool',
        content: '',
        toolResults: results,
      },
    ];
  }

  /**
   * 写入 <system-reminder> 包裹的 user 消息
   *
   * ch05 接口预留：本章默认路径不调用，为后续 Plan Mode 等场景
   * 注入结构化系统提醒先就位，避免后续章节返工。
   *
   * @param content - 提醒正文（将被 <system-reminder> 标签包裹）
   */
  public addSystemReminder(content: string): void {
    this._messages = [
      ...this._messages,
      {
        role: 'user',
        content: `<system-reminder>\n${content}\n</system-reminder>`,
      },
    ];
  }

  /**
   * 获取用于模型调用的消息历史
   *
   * 把 ConversationMessage 映射为 OpenAI Chat Completions 认得的形态：
   * assistant 带 toolCalls → tool_calls（snake_case）；tool 角色 → 多条
   * role: 'tool' 消息（带 tool_call_id）。
   *
   * 注意：带 toolCalls 的 assistant 即使 content 为空也必须保留
   * （OpenAI 要求 tool_calls 后跟配对的 tool 消息）。
   *
   * @returns 聊天消息列表（含 OpenAI snake_case 工具字段）
   */
  public getMessagesForModel(): ChatMessage[] {
    const result: ChatMessage[] = [];

    for (const message of this._messages) {
      if (message.role === 'system') {
        result.push({ role: 'system', content: message.content });
        continue;
      }

      if (message.role === 'user') {
        result.push({ role: 'user', content: message.content });
        continue;
      }

      if (message.role === 'assistant') {
        // 带工具调用的 assistant 即使正文为空也保留
        if (message.content.trim() === '' && !message.toolCalls) {
          continue;
        }
        const chatMessage: ChatMessage = {
          role: 'assistant',
          content: message.content,
        };
        if (message.toolCalls && message.toolCalls.length > 0) {
          chatMessage.toolCalls = message.toolCalls;
        }
        result.push(chatMessage);
        continue;
      }

      // tool 角色：每个结果块产出一条独立的 tool 消息
      if (message.role === 'tool' && message.toolResults) {
        for (const tr of message.toolResults) {
          result.push({
            role: 'tool',
            content: tr.content,
            toolCallId: tr.toolCallId,
          });
        }
      }
    }

    return result;
  }

  /**
   * 获取当前会话所有展示级消息
   * @returns 展示级消息列表
   */
  public getMessages(): readonly ConversationMessage[] {
    return this._messages;
  }
}
