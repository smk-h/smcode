/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/builtin.ts
 * Author     : sumu
 * Date       : 2026/07/03
 * Version    : 0.0.0
 * Description: 内置斜杠命令定义（本地命令 + 提示注入命令）
 * ======================================================
 */

import type { SlashCommand } from './types.js';

/**
 * 内置斜杠命令注册表
 *
 * 分两类：
 * - local：带副作用的本地命令，handler 通过 CommandContext 改 app 状态
 * - prompt：提示注入命令，把 prompt 当用户消息发给模型
 */
export const BUILTIN_COMMANDS: readonly SlashCommand[] = [
  // ─── 本地命令 ───
  {
    type: 'local',
    name: 'clear',
    aliases: ['cls'],
    description: '清空当前对话并重置会话历史',
    handler: (ctx) => {
      ctx.clearDisplayMessages();
      ctx.resetSession();
      return '对话已清空';
    },
  },
  {
    type: 'local',
    name: 'help',
    aliases: ['?', 'h'],
    description: '列出全部可用命令',
    handler: (ctx) => {
      const lines = ctx.commands.map((cmd) => {
        const aliasText = cmd.aliases && cmd.aliases.length > 0
          ? ` (别名: ${cmd.aliases.join(', ')})`
          : '';
        return `/${cmd.name}${aliasText} — ${cmd.description}`;
      });
      return ['可用命令：', ...lines].join('\n');
    },
  },
  {
    type: 'local',
    name: 'status',
    description: '显示当前 Provider、模型与 token 用量',
    handler: (ctx) => {
      const lines = [
        `Provider: ${ctx.providerName}`,
        `Model: ${ctx.modelName}`,
        `Token 用量: prompt=${ctx.tokenUsage.promptTokens}, completion=${ctx.tokenUsage.completionTokens}, total=${ctx.tokenUsage.totalTokens}`,
        `当前迭代轮次: ${ctx.iteration}`,
      ];
      return lines.join('\n');
    },
  },

  // ─── 提示注入命令 ───
  {
    type: 'prompt',
    name: 'hello',
    description: '向助手打个招呼',
    prompt: '你好',
  },
  {
    type: 'prompt',
    name: 'review',
    description: '请助手审查当前项目的代码',
    prompt: '请审查当前项目的代码，指出可改进之处',
  },

  // ─── 菜单型命令 ───
  {
    type: 'menu',
    menu: 'providers',
    name: 'providers',
    description: '选择供应商',
  },
  {
    type: 'menu',
    menu: 'models',
    name: 'models',
    description: '选择模型',
  },
];
