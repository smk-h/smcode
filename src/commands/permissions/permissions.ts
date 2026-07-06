/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/permissions/permissions.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: permissions 命令 handler 实现——查看或设置权限模式（ch15）
 *
 *              - /permissions             显示当前权限模式 + 用法
 *              - /permissions mode <name> 切换到指定四档模式之一
 *                非法名则提示有效值列表
 * ======================================================
 */

import type { PermissionMode } from '../../conversation/session.js';
import type { LocalCommandHandler } from '../types.js';

/** 四档合法权限模式（用于校验与提示） */
const VALID_MODES: PermissionMode[] = [
  'default',
  'acceptEdits',
  'plan',
  'bypassPermissions',
];

/**
 * permissions 命令 handler：查看或设置权限模式
 *
 * 行为：
 * - 无参 / 非法形式：回显当前模式 + 用法
 * - `mode <name>`：name 合法则 ctx.setPermissionMode 切换并回显结果；
 *   name 非法则回显有效值列表
 * @param ctx - 命令执行上下文
 * @param args - 命令名后的参数串（如 "mode plan"）
 * @returns 提示文本
 */
export const handler: LocalCommandHandler = (ctx, args): string => {
  const trimmed = (args ?? '').trim();
  const parts = trimmed.length > 0 ? trimmed.split(/\s+/) : [];

  // /permissions mode <name>
  if (parts[0] === 'mode' && parts[1] !== undefined) {
    const target = parts[1];
    if (VALID_MODES.includes(target as PermissionMode)) {
      ctx.setPermissionMode(target as PermissionMode);
      return `权限模式已切换为 ${target}`;
    }
    return `未知模式 '${target}'。有效值：${VALID_MODES.join(', ')}`;
  }

  // /permissions（裸命令或非 mode 子命令）：显示当前模式 + 用法
  return `当前权限模式：${ctx.permissionMode}\n用法：/permissions mode <${VALID_MODES.join('|')}>`;
};
