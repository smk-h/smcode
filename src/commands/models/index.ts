/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/models/index.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: models 命令完整定义（menu 型，无懒加载）
 * ======================================================
 */

import type { SlashCommand } from '../types.js';

/** models 命令：打开模型选择菜单 */
const models: SlashCommand = {
  type: 'menu',
  menu: 'models',
  name: 'models',
  description: '选择模型',
};

export default models;
