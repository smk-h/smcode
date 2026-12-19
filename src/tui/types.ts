/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/types.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 展示层共享类型定义（外迁自 app.tsx，供 hooks 与组件复用）
 * ======================================================
 */

import type { ToolBlockInfo } from './ToolBlock.js';

/** 展示消息：用户文本 */
export interface UserDisplayMessage {
  /** 消息种类 */
  kind: 'user';
  /** 文本内容 */
  content: string;
}

/** 展示消息：助手文本（含思考） */
export interface AssistantDisplayMessage {
  /** 消息种类 */
  kind: 'assistant';
  /** 正文内容 */
  content: string;
  /** 思考过程 */
  thinking?: string;
  /** 思考开始时间戳（ms，首个 thinking chunk 到达时记录，用于计时展示） */
  thinkingStartedAt?: number;
  /** 思考耗时（ms，正文开始输出或段关闭时冻结） */
  thinkingDurationMs?: number;
  /** 是否仍在流式接收中 */
  streaming?: boolean;
}

/** 展示消息：工具行（loading / 结束态） */
export interface ToolDisplayMessage {
  /** 消息种类 */
  kind: 'tool';
  /** 工具调用 ID（用于配对 tool_use 与 tool_result） */
  toolCallId: string;
  /** 工具行渲染信息 */
  toolBlock: ToolBlockInfo;
}

/** TUI 展示消息联合类型（与 session 历史分离，不污染模型上下文） */
export type DisplayMessage =
  | UserDisplayMessage
  | AssistantDisplayMessage
  | ToolDisplayMessage;
