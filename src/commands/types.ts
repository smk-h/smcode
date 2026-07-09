/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : commands/types.ts
 * Author     : sumu
 * Date       : 2026/07/03
 * Version    : 0.0.0
 * Description: 斜杠命令系统的类型定义（命令联合类型 / 建议项 / 执行上下文）
 * ======================================================
 */

import type { PermissionMode } from '../conversation/session.js';
import type { McpServerEntry } from '../mcp/types.js';
import type { TokenUsage } from '../provider/types.js';

/**
 * 本地命令 handler 的函数签名（从 LocalCommand 抽出，供 load 返回值复用）
 *
 * ch15：增可选第二参 args（命令名后的原始参数串，如 `/permissions mode plan`
 * 的 args 为 `"mode plan"`）。既有 handler 不取此参即保持原行为（向后兼容）。
 */
export type LocalCommandHandler = (ctx: CommandContext, args?: string) => void | string;

/** 两类命令共享的基类字段（对齐 Claude Code CommandBase） */
export interface CommandBase {
  /** 命令唯一标识（不含 /），如 "clear" */
  name: string;
  /** 别名列表（可选），如 ["cls"]；命中别名时菜单展示 "(别名)" */
  aliases?: string[];
  /** 一句话描述，显示在菜单右列 */
  description: string;
  /** 是否从菜单隐藏（本章内置命令均不隐藏，预留扩展） */
  isHidden?: boolean;
}

/** 本地命令：带副作用，不经过模型（如 clear / help / status） */
export interface LocalCommand extends CommandBase {
  /** 命令类型判别字段 */
  type: 'local';
  /**
   * 懒加载入口：动态 import 实现模块，返回 handler
   *
   * 元数据加载时不触发；仅在实际执行命令时调用（F2）。
   * @returns 含 handler 的模块对象
   */
  load: () => Promise<{ handler: LocalCommandHandler }>;
}

/** 提示注入命令：把 prompt 当用户消息发给模型 */
export interface PromptCommand extends CommandBase {
  /** 命令类型判别字段 */
  type: 'prompt';
  /** 注入的用户消息文本 */
  prompt: string;
}

/** 菜单型命令：回车后打开一个内嵌选择菜单（如 /providers、/models、/mcp） */
export interface MenuCommand extends CommandBase {
  /** 命令类型判别字段 */
  type: 'menu';
  /** 菜单种类，决定 App 层弹哪种菜单 */
  menu: 'providers' | 'models' | 'mcp';
}

/** 斜杠命令 = 本地命令 | 提示注入命令 | 菜单型命令（判别联合，靠 type 字段窄化） */
export type SlashCommand = LocalCommand | PromptCommand | MenuCommand;

/** 一条命中建议，携带命令对象与命中别名（用于展示 "(别名)"） */
export interface CommandSuggestion {
  /** 命中的命令对象 */
  command: SlashCommand;
  /** 命中的别名（仅当用户输入匹配的是别名时填） */
  matchedAlias?: string;
}

/**
 * 本地命令执行上下文：app.tsx 注入的最小能力集
 *
 * 把本地命令 handler 需要读写 app 状态的能力收敛成一个对象，
 * 避免直接耦合整个 App 组件，便于测试与后续扩展。
 */
export interface CommandContext {
  /** 清空展示消息列表（/clear 用） */
  clearDisplayMessages: () => void;
  /** 重置会话历史（/clear 用，内部重建 ConversationSession） */
  resetSession: () => void;
  /** 当前 token 用量（/status 用） */
  tokenUsage: TokenUsage;
  /** 当前 Provider 显示名（/status 用） */
  providerName: string;
  /** 当前模型名（/status 用） */
  modelName: string;
  /** 当前 ReAct 循环迭代轮次（/status 用） */
  iteration: number;
  /** 全部命令列表（/help 用） */
  commands: readonly SlashCommand[];
  /** 当前权限模式（/plan handler 判断是否已在 plan 用） */
  permissionMode: PermissionMode;
  /** 进入 plan 模式：缓存 prePlanMode 后切到 plan（/plan 用） */
  enterPlanMode: () => void;
  /**
   * 直接设置任意权限模式（ch15 /permissions 用）
   *
   * 不触碰 prePlanMode 缓存（与 session.setPermissionMode 一致），
   * 供 /permissions mode <name> 显式切换四档模式。
   */
  setPermissionMode: (mode: PermissionMode) => void;
  /** 写入 <system-reminder> 包裹的 user 消息（/plan 注入进入提醒用） */
  addSystemReminder: (content: string) => void;
  /** 工作目录（/plan 构造 plan 文件路径用） */
  workDir: string;
  /** 当前会话的 plan slug（/plan 构造 plan 文件路径用） */
  planSlug: string;
  /** ch17：MCP 概览信息（/status 用），无配置时为 null */
  mcpInfo:
    | {
        /** 全部 server 视图（含 connected/failed/disabled 三态） */
        servers: McpServerEntry[];
        /** 已注册工具总数 */
        toolCount: number;
      }
    | null;
}
