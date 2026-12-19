/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useChatMessages.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 会话与展示消息管理 Hook——流式增量精准写入（F1.1 + F2）
 *
 *              核心：用 ref 持有可变消息数组，流式追加按索引/引用
 *              直接 mutate 目标消息，再做一次 version bump 触发渲染，
 *              避免对整个数组做 O(n) 的 .map 全量重建。
 * ======================================================
 */

import { useCallback, useReducer, useRef } from 'react';

import type { ConversationSession } from '../../conversation/session.js';
import type { ToolBlockInfo } from '../ToolBlock.js';
import type {
  AssistantDisplayMessage,
  DisplayMessage,
  ToolDisplayMessage,
} from '../types.js';

/**
 * 流式追加 content：按索引精准 mutate 目标 assistant 段的正文
 *
 * F2 核心纯函数：不重建数组，不创建新对象，直接在原对象上拼接。
 * 供 useChatMessages 内部调用，亦导出供单测验证"引用不变"。
 * @param messages - 消息数组（可变，函数内直接 mutate）
 * @param index - 目标 assistant 段索引
 * @param delta - 正文增量
 */
export function appendContentDelta(
  messages: DisplayMessage[],
  index: number,
  delta: string,
): void {
  const target = messages[index];
  if (target !== undefined && target.kind === 'assistant') {
    target.content += delta;
  }
}

/**
 * 流式追加 thinking：按索引精准 mutate 目标 assistant 段的思考
 * @param messages - 消息数组（可变）
 * @param index - 目标 assistant 段索引
 * @param delta - 思考增量
 */
export function appendThinkingDelta(
  messages: DisplayMessage[],
  index: number,
  delta: string,
): void {
  const target = messages[index];
  if (target !== undefined && target.kind === 'assistant') {
    target.thinking = (target.thinking ?? '') + delta;
  }
}

/**
 * 冻结思考耗时：思考阶段结束（正文开始输出 / 段关闭 / 轮次收尾）时调用
 *
 * 仅在已记录思考开始时间且尚未冻结时写入 thinkingDurationMs，幂等。
 * @param target - 目标展示消息（可变，函数内直接 mutate）
 */
function freezeThinkingDuration(target: DisplayMessage | undefined): void {
  if (target === undefined || target.kind !== 'assistant') {
    return;
  }
  if (target.thinking === undefined || target.thinking.length === 0) {
    return;
  }
  if (target.thinkingDurationMs !== undefined || target.thinkingStartedAt === undefined) {
    return;
  }
  target.thinkingDurationMs = Date.now() - target.thinkingStartedAt;
}

/**
 * 更新工具行：按 toolCallId 找到目标行，精准 merge patch 字段
 * @param messages - 消息数组（可变）
 * @param toolIndex - toolCallId → 行索引的映射
 * @param toolCallId - 工具调用 ID
 * @param patch - 待合并的字段（如 output / isError / elapsed / loading）
 */
export function updateToolBlock(
  messages: DisplayMessage[],
  toolIndex: Map<string, number>,
  toolCallId: string,
  patch: Partial<ToolBlockInfo>,
): void {
  const idx = toolIndex.get(toolCallId);
  if (idx === undefined) {
    return;
  }
  const target = messages[idx];
  if (target !== undefined && target.kind === 'tool') {
    target.toolBlock = { ...target.toolBlock, ...patch };
  }
}

/** useChatMessages 对外暴露的能力集 */
export interface ChatMessagesApi {
  /** 当前展示消息列表（只读视图，渲染用；同一引用，随 bump 触发重渲染） */
  readonly messages: readonly DisplayMessage[];
  /** session 实例（供 useAgentRunner 读取/写入历史） */
  readonly session: ConversationSession;
  /** 追加用户消息（同时进 session 历史与展示列表） */
  addUserMessage(content: string): void;
  /** 确保存在一个活跃的 assistant 段，返回其索引（按需建段） */
  ensureAssistantSegment(): number;
  /** 向指定 assistant 段追加正文（F2 精准更新，不重建数组） */
  appendAssistantContent(index: number, delta: string): void;
  /** 向指定 assistant 段追加思考（F2 精准更新） */
  appendAssistantThinking(index: number, delta: string): void;
  /** 标记指定 assistant 段的流式态结束 */
  closeAssistantSegment(index: number): void;
  /** 新增一个 loading 工具行，并关闭当前活跃 assistant 段 */
  addToolUse(toolCallId: string, toolBlock: ToolBlockInfo): void;
  /** 按 toolCallId 把工具行更新为结束态（含结果/错误/耗时） */
  updateToolResult(toolCallId: string, patch: Partial<ToolBlockInfo>): void;
  /** 追加一条助手提示文本（命令切换 Provider/Model、本地命令返回值用） */
  appendAssistantText(content: string): void;
  /** 清空展示消息（/clear 用） */
  clearMessages(): void;
  /** 收尾：关闭所有流式段并剔除空段（循环结束时调） */
  finalizeTurn(): void;
  /** 替换当前会话实例（/clear 重建 session 后由组合层调用） */
  replaceSession(session: ConversationSession): void;
}

/**
 * 会话与展示消息管理 Hook
 *
 * 内部以 ref 持有可变消息数组 + version 计数器（useReducer bump）触发渲染，
 * 实现流式增量的 O(1) 精准更新（F2）。
 * @param session - 由组合层实例化的会话
 * @returns 会话与展示消息能力集
 */
export function useChatMessages(session: ConversationSession): ChatMessagesApi {
  // 可变真源：消息数组直接 mutate，配合 bump 触发渲染
  const messagesRef = useRef<DisplayMessage[]>([]);
  // version 计数器（保留引用以备调试，主要靠 bump 触发渲染）
  const versionRef = useRef<number>(0);
  // useReducer 的 dispatch 恒定，调用即触发重渲染
  const [, bump] = useReducer((v: number): number => v + 1, 0);
  // 当前流式写入目标 assistant 段索引（-1 表示无活跃段）
  const currentAssistantIndexRef = useRef<number>(-1);
  // toolCallId → 行索引，加速工具行结果更新（O(1)）
  const toolIndexRef = useRef<Map<string, number>>(new Map());
  // 会话历史（喂给 Agent / 模型，由组合层实例化传入）
  const sessionRef = useRef<ConversationSession>(session);

  /**
   * 统一收口：version++ 并 bump 触发重渲染
   */
  const commit = useCallback((): void => {
    versionRef.current++;
    bump();
  }, []);

  /** 追加用户消息（同时进 session 历史与展示列表） */
  const addUserMessage = useCallback(
    (content: string): void => {
      sessionRef.current.addUserMessage(content);
      messagesRef.current.push({ kind: 'user', content });
      commit();
    },
    [commit],
  );

  /**
   * 确保存在一个活跃的 assistant 段——若无则 append 一条新的
   *
   * 多轮循环中每轮的 preamble 都要落成独立段，且排在上一轮工具行之后；
   * 工具行 push 后会把 currentAssistantIndexRef 置 -1，下次写文本时
   * 触发新建段，保证顺序正确。
   * @returns 活跃 assistant 段索引
   */
  const ensureAssistantSegment = useCallback((): number => {
    if (currentAssistantIndexRef.current !== -1) {
      return currentAssistantIndexRef.current;
    }
    messagesRef.current.push({
      kind: 'assistant',
      content: '',
      thinking: '',
      streaming: true,
    });
    const newIndex = messagesRef.current.length - 1;
    currentAssistantIndexRef.current = newIndex;
    commit();
    return newIndex;
  }, [commit]);

  /** 向指定 assistant 段追加正文（F2 精准 mutate，不重建数组） */
  const appendAssistantContent = useCallback(
    (index: number, delta: string): void => {
      appendContentDelta(messagesRef.current, index, delta);
      // 正文开始输出即视为思考阶段结束，冻结思考耗时
      freezeThinkingDuration(messagesRef.current[index]);
      commit();
    },
    [commit],
  );

  /** 向指定 assistant 段追加思考（F2 精准 mutate） */
  const appendAssistantThinking = useCallback(
    (index: number, delta: string): void => {
      appendThinkingDelta(messagesRef.current, index, delta);
      // 首个 thinking chunk 记录开始时间，供「Thinking for Xs」计时展示
      const target = messagesRef.current[index];
      if (
        target !== undefined &&
        target.kind === 'assistant' &&
        target.thinkingStartedAt === undefined
      ) {
        target.thinkingStartedAt = Date.now();
      }
      commit();
    },
    [commit],
  );

  /** 标记指定 assistant 段的流式态结束 */
  const closeAssistantSegment = useCallback(
    (index: number): void => {
      const target = messagesRef.current[index];
      if (target !== undefined && target.kind === 'assistant') {
        target.streaming = false;
      }
      // 段关闭时冻结思考耗时（仅有思考、直接调工具的轮次）
      freezeThinkingDuration(target);
      if (currentAssistantIndexRef.current === index) {
        currentAssistantIndexRef.current = -1;
      }
      commit();
    },
    [commit],
  );

  /** 新增一个 loading 工具行，并关闭当前活跃 assistant 段（保序） */
  const addToolUse = useCallback(
    (toolCallId: string, toolBlock: ToolBlockInfo): void => {
      // 先关闭当前活跃段，使下一段 assistant 文本新建在工具行之后
      if (currentAssistantIndexRef.current !== -1) {
        const closedIndex = currentAssistantIndexRef.current;
        const target = messagesRef.current[closedIndex];
        if (target !== undefined && target.kind === 'assistant') {
          target.streaming = false;
        }
        // 思考后直接调工具（无正文）→ 冻结思考耗时
        freezeThinkingDuration(target);
        currentAssistantIndexRef.current = -1;
      }
      messagesRef.current.push({ kind: 'tool', toolCallId, toolBlock });
      toolIndexRef.current.set(toolCallId, messagesRef.current.length - 1);
      commit();
    },
    [commit],
  );

  /** 按 toolCallId 把工具行更新为结束态（F2 精准 merge） */
  const updateToolResult = useCallback(
    (toolCallId: string, patch: Partial<ToolBlockInfo>): void => {
      updateToolBlock(
        messagesRef.current,
        toolIndexRef.current,
        toolCallId,
        patch,
      );
      commit();
    },
    [commit],
  );

  /** 追加一条助手提示文本（命令切换/本地命令返回值用，非流式） */
  const appendAssistantText = useCallback(
    (content: string): void => {
      messagesRef.current.push({ kind: 'assistant', content });
      commit();
    },
    [commit],
  );

  /** 清空展示消息（/clear 用） */
  const clearMessages = useCallback((): void => {
    messagesRef.current = [];
    toolIndexRef.current.clear();
    currentAssistantIndexRef.current = -1;
    commit();
  }, [commit]);

  /**
   * 收尾：关闭所有流式段并剔除空段（循环结束时调一次）
   *
   * 「按需建段」机制下，模型直接请求工具而不说话的轮次会留下占位空段，
   * 不应展示。此处单次 O(n) 遍历可接受（非高频路径）。
   */
  const finalizeTurn = useCallback((): void => {
    const next: DisplayMessage[] = [];
    const nextToolIndex = new Map<string, number>();
    for (const msg of messagesRef.current) {
      if (msg.kind === 'assistant') {
        // 兜底冻结思考耗时（中断等未走正文/工具关闭路径的情况）
        freezeThinkingDuration(msg);
        const closed: AssistantDisplayMessage = { ...msg, streaming: false };
        const hasContent = closed.content.trim().length > 0;
        const hasThinking = (closed.thinking ?? '').length > 0;
        // 剔除既无正文又无思考的空段
        if (!hasContent && !hasThinking) {
          continue;
        }
        next.push(closed);
      } else if (msg.kind === 'tool') {
        const toolMsg: ToolDisplayMessage = { ...msg };
        next.push(toolMsg);
        nextToolIndex.set(msg.toolCallId, next.length - 1);
      } else {
        next.push(msg);
      }
    }
    messagesRef.current = next;
    toolIndexRef.current = nextToolIndex;
    currentAssistantIndexRef.current = -1;
    commit();
  }, [commit]);

  /** 替换当前会话实例（组合层在 /clear 时传入新 session） */
  const replaceSession = useCallback((session: ConversationSession): void => {
    sessionRef.current = session;
  }, []);

  // 组装 Api 对象：getter 实时读取 ref，方法为 useCallback 稳定引用
  const api: ChatMessagesApi = {
    get messages(): readonly DisplayMessage[] {
      return messagesRef.current;
    },
    get session(): ConversationSession {
      return sessionRef.current;
    },
    addUserMessage,
    ensureAssistantSegment,
    appendAssistantContent,
    appendAssistantThinking,
    closeAssistantSegment,
    addToolUse,
    updateToolResult,
    appendAssistantText,
    clearMessages,
    finalizeTurn,
    replaceSession,
  };
  return api;
}
