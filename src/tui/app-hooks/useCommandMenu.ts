/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useCommandMenu.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 斜杠命令菜单与分发 Hook（F1.3）
 *
 *              承载命令建议生成、选中态、Tab 补全、命令分发
 *              （local / prompt / menu 三类）。
 * ======================================================
 */

import { useCallback, useState } from 'react';

import type { ProviderItemConfig } from '../../config/types.js';
import type { DebugLogger } from '../../debug/logger.js';
import {
  generateCommandSuggestions,
  getCommands,
  parseSlashCommand,
} from '../../commands/registry.js';
import type {
  CommandContext,
  CommandSuggestion,
  SlashCommand,
} from '../../commands/types.js';

/** 命令执行结果 */
export interface ExecuteResult {
  /** 是否被命令系统处理（false 表示未命中命令，调用方当普通文本发送） */
  handled: boolean;
  /** 若 handled 且为命令直接清空了输入，返回新输入值（通常为空串） */
  newInput?: string;
}

/** 补全结果 */
export interface CompletionResult {
  /** 补全后的输入值（形如 "/命令名 "） */
  input: string;
}

/** useCommandMenu 入参 */
export interface UseCommandMenuParams {
  /** 本地命令执行上下文（/clear /status 等用） */
  commandContext: CommandContext;
  /** 全部 Provider 列表（当前未直接使用，保留以备扩展） */
  allProviders: readonly ProviderItemConfig[];
  /** 当前 Provider 配置（保留以备扩展） */
  providerConfig: ProviderItemConfig;
  /** 发送消息回调（prompt 类命令用，第二参控制日志标题策略） */
  onSendMessage: (text: string, logTitle?: 'user' | 'none') => void;
  /** 打开 providers 菜单回调 */
  onProviderMenuOpen: () => void;
  /** 打开 models 菜单回调 */
  onModelMenuOpen: () => void;
  /** ch17：打开 mcp 管理面板回调 */
  onMcpMenuOpen: () => void;
  /** 清空输入回调 */
  onClearInput: () => void;
  /** 本地命令返回字符串时注入展示区回调 */
  onLocalResult: (result: string) => void;
  /** DEBUG 日志记录器 */
  logger: DebugLogger | null;
}

/** useCommandMenu 对外暴露的能力集 */
export interface CommandMenuApi {
  /** 命令建议列表 */
  readonly suggestions: CommandSuggestion[];
  /** 当前选中建议项索引（-1 表无选中） */
  readonly selectedIndex: number;
  /** 输入变化时刷新建议 */
  onInputChange(value: string): void;
  /** 清空建议（失焦/关闭菜单） */
  clear(): void;
  /** Tab 补全：用当前选中项补全输入，返回新输入或 null（无选中） */
  applyCompletion(): CompletionResult | null;
  /** 上下方向键移动选中 */
  moveSelection(direction: 'up' | 'down'): void;
  /**
   * 执行当前选中或解析的命令
   * @param input - 当前输入框内容
   * @returns 执行结果（handled=false 时调用方当普通文本发送）
   */
  executeFromInput(input: string): ExecuteResult;
}

/**
 * 斜杠命令菜单与分发 Hook
 * @param params - 入参
 * @returns 命令菜单能力集
 */
export function useCommandMenu(params: UseCommandMenuParams): CommandMenuApi {
  const {
    commandContext,
    onSendMessage,
    onProviderMenuOpen,
    onModelMenuOpen,
    onMcpMenuOpen,
    onClearInput,
    onLocalResult,
    logger,
  } = params;

  const [suggestions, setSuggestions] = useState<CommandSuggestion[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);

  /** 输入变化时刷新建议（非命令输入或已含参数时清空菜单） */
  const onInputChange = useCallback((value: string): void => {
    const next = generateCommandSuggestions(value);
    setSuggestions(next);
    setSelectedIndex(next.length > 0 ? 0 : -1);
  }, []);

  /** 清空建议菜单与选中态 */
  const clear = useCallback((): void => {
    setSuggestions([]);
    setSelectedIndex(-1);
  }, []);

  /** Tab 补全：用当前选中项（无选中则第一项）补全输入为 /<命令名> （带尾随空格） */
  const applyCompletion = useCallback((): CompletionResult | null => {
    if (suggestions.length === 0) {
      return null;
    }
    const idx = selectedIndex === -1 ? 0 : selectedIndex;
    const suggestion = suggestions[idx];
    if (suggestion === undefined) {
      return null;
    }
    return { input: `/${suggestion.command.name} ` };
  }, [suggestions, selectedIndex]);

  /** 上下方向键移动选中（循环：到顶回到底，到底回到顶） */
  const moveSelection = useCallback(
    (direction: 'up' | 'down'): void => {
      if (suggestions.length === 0) {
        return;
      }
      setSelectedIndex((prev) => {
        if (direction === 'up') {
          return prev <= 0 ? suggestions.length - 1 : prev - 1;
        }
        return prev >= suggestions.length - 1 ? 0 : prev + 1;
      });
    },
    [suggestions.length],
  );

  /**
   * 执行一条斜杠命令
   *
   * 按 type 分发：
   * - local：调 handler（返回字符串则作为助手消息追加）
   * - prompt：把预设文本当用户消息发给模型
   * - menu：触发对应菜单打开（providers / models）
   * @param input - 当前输入框内容
   * @returns 执行结果
   */
  const executeFromInput = useCallback(
    (input: string): ExecuteResult => {
      let command: SlashCommand | undefined;

      // 菜单存在且有选中项 → 执行选中命令
      if (suggestions.length > 0 && selectedIndex >= 0) {
        const suggestion = suggestions[selectedIndex];
        command = suggestion?.command;
      } else if (input.startsWith('/')) {
        // 无菜单但输入以 / 开头 → 解析命令
        const parsed = parseSlashCommand(input);
        command = parsed?.command;
      }

      // 未命中命令：调用方当普通文本发送
      if (command === undefined) {
        return { handled: false };
      }

      const rawInput = `/${command.name}`;

      // menu 类型：构造菜单条目并打开 OverlayMenu
      if (command.type === 'menu') {
        logger?.logCommand(command.name, rawInput, 'menu');
        if (command.menu === 'providers') {
          onProviderMenuOpen();
        } else if (command.menu === 'models') {
          onModelMenuOpen();
        } else {
          // ch17：/mcp 打开 MCP 管理面板
          onMcpMenuOpen();
        }
        clear();
        return { handled: true };
      }

      onClearInput();
      clear();

      if (command.type === 'local') {
        logger?.logCommand(command.name, rawInput, 'local');
        // F2：同步标记 handled（命令已命中），异步加载执行 handler（路径 B）
        // executeFromInput 保持同步签名，handler 结果通过 onLocalResult 回调注入
        // ch15：解析输入中的参数串（命令名后的部分）传给 handler
        const parsedArgs = parseSlashCommand(input)?.args ?? '';
        void command.load()
          .then((mod) => {
            try {
              const result = mod.handler(commandContext, parsedArgs);
              // handler 返回字符串 → 作为助手消息追加到展示区
              if (typeof result === 'string') {
                onLocalResult(result);
              }
            } catch (err) {
              // 本地命令出错：结构化错误消息，不崩溃
              const errMsg = err instanceof Error ? err.message : String(err);
              onLocalResult(`命令执行出错: ${errMsg}`);
            }
          });
        return { handled: true };
      }

      // prompt 类型：把预设文本作为用户消息发给模型
      logger?.logCommand(command.name, rawInput, 'prompt');
      // 传 'none' 跳过「用户输入的消息」标题——命令标题已写过，避免双标题
      onSendMessage(command.prompt, 'none');
      return { handled: true };
    },
    [
      suggestions,
      selectedIndex,
      commandContext,
      onSendMessage,
      onProviderMenuOpen,
      onModelMenuOpen,
      onMcpMenuOpen,
      onClearInput,
      onLocalResult,
      logger,
      clear,
    ],
  );

  const api: CommandMenuApi = {
    suggestions,
    selectedIndex,
    onInputChange,
    clear,
    applyCompletion,
    moveSelection,
    executeFromInput,
  };
  return api;
}

/**
 * 获取全部内置命令（只读，供 App 构造 CommandContext.commands 用）
 * @returns 内置命令列表
 */
export function listCommands(): readonly SlashCommand[] {
  return getCommands();
}
