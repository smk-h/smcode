/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/hello/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: hello 命令完整定义（prompt 注入，无懒加载）
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** hello 命令：向助手打个招呼（prompt 注入） */
const hello: SlashCommand = {
  type: 'prompt',
  name: 'hello',
  description: '向助手打个招呼',
  prompt: '你好',
};

export default hello;
