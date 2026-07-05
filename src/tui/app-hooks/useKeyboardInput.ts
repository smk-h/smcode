/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useKeyboardInput.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 键盘输入路由 Hook（F1.5）
 *
 *              汇聚键盘事件并分发到各能力：流式中断、菜单导航、命令补全、
 *              verbose 切换、文本输入、命令执行分发。语义与重构前
 *              app.tsx 的 useInput 完全一致。
 * ======================================================
 */

import { useInput } from '@smai-kit/smink';

import type { AgentRunnerApi } from './useAgentRunner.js';
import type { CommandMenuApi } from './useCommandMenu.js';
import type { ProviderModelApi } from './useProviderModel.js';

/** useKeyboardInput 入参 */
export interface KeyboardInputParams {
  /** 是否正在运行（流式态） */
  loading: boolean;
  /** 当前输入值 */
  input: string;
  /** 设置输入值（支持 updater） */
  setInput: (updater: string | ((prev: string) => string)) => void;
  /** 详情展开模式（用于判断底部提示，本 Hook 不直接用，保留对称） */
  verbose: boolean;
  /** 命令菜单能力集 */
  commandMenu: CommandMenuApi;
  /** Agent 运行能力集 */
  agentRunner: AgentRunnerApi;
  /** Provider/Model 能力集 */
  providerModel: ProviderModelApi;
  /** 切换 verbose 回调（ctrl+o） */
  onToggleVerbose: () => void;
  /** 退出程序回调（空闲态 Ctrl+C） */
  onExit: () => void;
  /** 发送普通文本回调（Enter 普通文本） */
  onSendText: (text: string) => void;
}

/**
 * 键盘输入路由 Hook
 *
 * 按键语义（与重构前一致）：
 * - OverlayMenu 打开时：所有按键交给 OverlayMenu 自己处理，本 Hook 不消费
 * - Ctrl+C：流式态中断本轮循环；空闲态退出程序
 * - Esc：流式态中断；空闲态+命令菜单打开时关闭菜单
 * - Ctrl+O：切换详情展开模式
 * - Tab：命令补全（菜单存在时）
 * - ↑↓：命令菜单导航（菜单存在时）
 * - Enter：命令执行优先，回退到普通发送
 * - Backspace：删除末位字符并刷新建议
 * - 可见字符：追加并刷新建议
 * @param params - 入参
 */
export function useKeyboardInput(params: KeyboardInputParams): void {
  const {
    loading,
    input,
    setInput,
    commandMenu,
    agentRunner,
    providerModel,
    onToggleVerbose,
    onExit,
    onSendText,
  } = params;

  useInput((inputKey, key) => {
    // OverlayMenu 打开时，所有按键交给 OverlayMenu 自己的 useInput 处理
    if (providerModel.menuState !== null) {
      return;
    }

    // Ctrl+C：流式态中断本轮循环、不退出；空闲态退出程序
    if (key.ctrl && inputKey === 'c') {
      if (loading) {
        agentRunner.abort();
      } else {
        onExit();
      }
      return;
    }

    // Esc 在流式态中断当前循环（与 Ctrl+C 同效）
    if (key.escape && loading) {
      agentRunner.abort();
      return;
    }

    // ctrl+o：切换详情展开模式
    if (key.ctrl && inputKey === 'o') {
      onToggleVerbose();
      return;
    }

    // ─── 斜杠命令菜单激活时的按键拦截 ───
    const hasSuggestions = commandMenu.suggestions.length > 0;

    // Tab：用当前选中项补全输入，不执行
    if (key.tab && hasSuggestions) {
      const result = commandMenu.applyCompletion();
      if (result !== null) {
        setInput(result.input);
        commandMenu.clear();
      }
      return;
    }

    // ↑：选中项上移，到顶循环到底
    if (key.upArrow && hasSuggestions) {
      commandMenu.moveSelection('up');
      return;
    }

    // ↓：选中项下移，到底循环到顶
    if (key.downArrow && hasSuggestions) {
      commandMenu.moveSelection('down');
      return;
    }

    // Esc（非 loading 态）：关闭菜单，回到普通输入
    if (key.escape && !loading && hasSuggestions) {
      commandMenu.clear();
      return;
    }

    // ─── Enter：命令执行优先，回退到普通发送 ───
    if (key.return) {
      if (!input.trim() || loading) {
        return;
      }

      // 菜单存在或有命令输入 → 尝试执行命令
      if (hasSuggestions || input.startsWith('/')) {
        const result = commandMenu.executeFromInput(input);
        if (result.handled) {
          return;
        }
      }

      // 未被命令处理 → 当普通文本发送
      onSendText(input);
      setInput('');
      return;
    }

    // ─── Backspace：删除末位字符并刷新建议 ───
    if (key.backspace || key.delete) {
      setInput((previous) => {
        const newVal = previous.slice(0, -1);
        commandMenu.onInputChange(newVal);
        return newVal;
      });
      return;
    }

    // ─── 普通可见字符：追加并刷新建议 ───
    if (inputKey && !key.ctrl && !key.meta && !key.return) {
      setInput((previous) => {
        const newVal = previous + inputKey;
        commandMenu.onInputChange(newVal);
        return newVal;
      });
    }
  });
}
