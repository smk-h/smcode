/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/constants/app.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 应用层展示常量（归集自 app.tsx，供 hooks 复用）
 * ======================================================
 */

import type { TokenUsage } from '../../provider/types.js';

/** 思考显示时长常量（research.md §5） */
export const THINKING_MIN_DISPLAY_MS = 2000;

/** 默认系统提示 */
export const DEFAULT_SYSTEM_PROMPT =
  'You are smcode, a helpful coding agent. You can read, write, and edit files, '
  + 'execute shell commands, find files by pattern (Glob), and search code content (Grep). '
  + 'Use these tools to help the user with their tasks.';

/** 初始 token 用量（会话起点，/clear 重置时复用） */
export const INITIAL_TOKEN_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
};
