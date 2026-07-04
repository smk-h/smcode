/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/providers/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: providers 命令完整定义（menu 型，无懒加载）
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** providers 命令：打开供应商选择菜单 */
const providers: SlashCommand = {
  type: 'menu',
  menu: 'providers',
  name: 'providers',
  description: '选择供应商',
};

export default providers;
