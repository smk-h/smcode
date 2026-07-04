/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/review/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: review 命令完整定义（prompt 注入，无懒加载）
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** review 命令：请助手审查当前项目的代码（prompt 注入） */
const review: SlashCommand = {
  type: 'prompt',
  name: 'review',
  description: '请助手审查当前项目的代码',
  prompt: '请审查当前项目的代码，指出可改进之处',
};

export default review;
