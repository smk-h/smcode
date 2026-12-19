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

/**
 * 权限模式四态（ch15 扩展）
 * - default：默认审批，write / command 走人在回路
 * - acceptEdits：自动接受编辑，write 直接放行、command 走人在回路
 * - plan：只读规划，仅允许只读工具与 plan 文件写入
 * - bypassPermissions：全部放行，三类工具都不再询问（黑名单 / 沙箱仍拦）
 */
export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions';

/**
 * 生成 plan 文件 slug（内联私有函数，不导出）
 *
 * 内联在此处而非放在 prompt/plan-mode.ts，是为了避免循环依赖：
 * plan-mode.ts 需 import PermissionMode type，若它再导出 slug 给 session
 * 用就成环。返回形如 `plan-1a2b3c-x7z9` 的会话内固定标识。
 * @returns 形如 `plan-<base36 时间戳>-<4 位随机>` 的 slug
 */
function generatePlanSlug(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `plan-${ts}-${rand}`;
}

/** 当前对话会话，在内存中维护用户与助手的消息历史 */
export class ConversationSession {
  private _messages: ConversationMessage[] = [];
  private _permissionMode: PermissionMode = 'default';
  private _prePlanMode: PermissionMode | null = null;
  private readonly _planSlug: string = generatePlanSlug();

  /**
   * @param systemPrompt - 可选的系统提示词，置于历史首条
   */
  constructor(systemPrompt?: string) {
    if (systemPrompt !== undefined && systemPrompt !== '') {
      this._messages = [{ role: 'system', content: systemPrompt }];
    }
  }

  /**
   * 替换系统提示词（保留其余历史消息）
   *
   * 用于运行时切换模型/Provider 等环境变化：系统提示里的 Environment
   * 段需要更新为最新模型标识，但对话历史不能丢。
   * @param systemPrompt - 新的系统提示词
   */
  public setSystemPrompt(systemPrompt: string): void {
    const first = this._messages[0];
    if (first !== undefined && first.role === 'system') {
      this._messages = [
        { role: 'system', content: systemPrompt },
        ...this._messages.slice(1),
      ];
      return;
    }
    this._messages = [
      { role: 'system', content: systemPrompt },
      ...this._messages,
    ];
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
   * 当前权限模式
   * @returns 权限模式（default / acceptEdits / plan）
   */
  public get permissionMode(): PermissionMode {
    return this._permissionMode;
  }

  /**
   * 进入 plan 模式前缓存的原模式（仅 plan 模式期间有值）
   * @returns 缓存的模式；非 plan 模式时为 null
   */
  public get prePlanMode(): PermissionMode | null {
    return this._prePlanMode;
  }

  /**
   * 当前会话的 plan 文件 slug（会话内固定，/clear 重建会话时换新）
   * @returns plan slug 字符串
   */
  public get planSlug(): string {
    return this._planSlug;
  }

  /**
   * 直接设置权限模式，不触碰 prePlanMode 缓存
   *
   * 供 Shift+Tab 循环切换使用——循环切换不需要缓存原模式。
   * @param mode - 目标权限模式
   */
  public setPermissionMode(mode: PermissionMode): void {
    this._permissionMode = mode;
  }

  /**
   * 进入 plan 模式：缓存当前模式到 prePlanMode，再切到 plan
   *
   * 供 /plan 命令使用——/plan 是单向进入，需要记住原模式以便
   * ExitPlanMode 退出时恢复。
   */
  public enterPlanMode(): void {
    this._prePlanMode = this._permissionMode;
    this._permissionMode = 'plan';
  }

  /**
   * 退出 plan 模式：恢复 prePlanMode 缓存或用 target，清空 prePlanMode
   *
   * 供 ExitPlanMode 审批对话框的"批准"分支使用。审批选择决定退出后落到
   * 哪种模式：acceptEdits / default（拒绝分支不调此方法，留 plan）。
   * @param target - 可选目标模式；缺省时恢复 prePlanMode 缓存
   */
  public exitPlanMode(target?: PermissionMode): void {
    this._permissionMode = target ?? this._prePlanMode ?? 'default';
    this._prePlanMode = null;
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
