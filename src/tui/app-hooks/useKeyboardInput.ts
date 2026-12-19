/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useKeyboardInput.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 键盘输入路由 Hook——基于 keybinding 引擎的 action handler 注册
 *
 *              ch12 重构：原 useInput 内的 10 个 if 分支迁移为 9 个 useKeybinding
 *              action handler，handler 逻辑逐字不变，触发入口改为引擎分发。
 * ======================================================
 */

import { useKeybinding } from '../keybindings/KeybindingProvider.js';

import type { AgentRunnerApi } from './useAgentRunner.js';
import type { CommandMenuApi } from './useCommandMenu.js';
import type { InputBufferApi } from './useInputBuffer.js';
import type { ProviderModelApi } from './useProviderModel.js';

/** useKeyboardInput 入参 */
export interface KeyboardInputParams {
  /** 是否正在运行（流式态） */
  readonly loading: boolean;
  /** 输入框缓冲区（值 + 光标 + 编辑操作） */
  readonly inputBuffer: InputBufferApi;
  /** 详情展开模式（用于判断底部提示，本 Hook 不直接用，保留对称） */
  readonly verbose: boolean;
  /** 命令菜单能力集 */
  readonly commandMenu: CommandMenuApi;
  /** Agent 运行能力集 */
  readonly agentRunner: AgentRunnerApi;
  /** Provider/Model 能力集 */
  readonly providerModel: ProviderModelApi;
  /** ch13：plan 审批对话框是否打开（打开时各 handler 让出按键给对话框） */
  readonly planDialogOpen: boolean;
  /** ch15：权限审批对话框是否打开（打开时各 handler 让出按键给对话框） */
  readonly permissionDialogOpen: boolean;
  /** ch17：MCP 管理面板是否打开（打开时各 handler 让出按键给面板） */
  readonly mcpPanelOpen: boolean;
  /**
   * ch15：中断回调（包装 agentRunner.abort，先落地 pending 的 HITL Promise）
   *
   * 若提供，则 app:interrupt / chat:cancel 的中断路径走此回调（而非直接
   * agentRunner.abort），让 app 层有机会先 resolve 悬挂的 permission Promise
   * 为 deny（N4：避免 HITL 等待中 abort 导致 Promise 悬挂死锁）。
   */
  readonly onInterrupt?: () => void;
  /** 切换 verbose 回调（ctrl+o） */
  readonly onToggleVerbose: () => void;
  /** 权限模式循环切换回调（shift+tab，ch13 新增） */
  readonly onCycleMode: () => void;
  /** 退出程序回调（空闲态 Ctrl+C） */
  readonly onExit: () => void;
  /** 发送普通文本回调（Enter 普通文本） */
  readonly onSendText: (text: string) => void;
}

/**
 * 键盘输入路由 Hook（基于 keybinding 引擎）
 *
 * 注册 9 个 action handler，覆盖原 10 个 if 分支的语义：
 * - app:interrupt   ← Ctrl+C（流式中断 / 空闲退出）
 * - chat:cancel     ← Esc（流式中断 / 关闭菜单）
 * - chat:toggleVerbose ← Ctrl+O
 * - chat:complete   ← Tab（命令补全）
 * - chat:navigateUp ← ↑
 * - chat:navigateDown ← ↓
 * - chat:submit     ← Enter（命令执行优先 / 普通发送）
 * - chat:backspace  ← Backspace
 * - chat:type       ← 可见字符（引擎兜底触发）
 *
 * 每个 handler 开头检查 OverlayMenu 是否打开，打开则让出（不消费）。
 * @param params - 入参
 */
export function useKeyboardInput(params: KeyboardInputParams): void {
  const {
    loading,
    inputBuffer,
    commandMenu,
    agentRunner,
    providerModel,
    planDialogOpen,
    permissionDialogOpen,
    mcpPanelOpen,
    onInterrupt,
    onToggleVerbose,
    onCycleMode,
    onExit,
    onSendText,
  } = params;

  /** OverlayMenu / plan 审批 / 权限审批 / MCP 面板打开时为 true——此时各 handler 让出按键 */
  const isMenuOpen = (): boolean =>
    providerModel.menuState !== null
    || planDialogOpen
    || permissionDialogOpen
    || mcpPanelOpen;
  /** 命令建议菜单是否激活 */
  const hasSuggestions = (): boolean => commandMenu.suggestions.length > 0;

  // app:interrupt — 原 Ctrl+C 逻辑（流式态中断 / 空闲态退出）
  useKeybinding('app:interrupt', () => {
    if (isMenuOpen()) {
      return;
    }
    if (loading) {
      // ch15：优先走 onInterrupt（先落地 pending HITL Promise，N4）
      if (onInterrupt !== undefined) {
        onInterrupt();
      } else {
        agentRunner.abort();
      }
    } else {
      onExit();
    }
  });

  // chat:cancel — 原 Esc 逻辑（流式态中断 / 菜单激活时关闭菜单）
  useKeybinding('chat:cancel', () => {
    if (isMenuOpen()) {
      return;
    }
    if (loading) {
      if (onInterrupt !== undefined) {
        onInterrupt();
      } else {
        agentRunner.abort();
      }
      return;
    }
    if (hasSuggestions()) {
      commandMenu.clear();
    }
  });

  // chat:toggleVerbose — 原 Ctrl+O 逻辑
  useKeybinding('chat:toggleVerbose', () => {
    if (isMenuOpen()) {
      return;
    }
    onToggleVerbose();
  });

  // chat:complete — 原 Tab 逻辑（用选中项补全输入）
  useKeybinding('chat:complete', () => {
    if (isMenuOpen() || !hasSuggestions()) {
      return;
    }
    const result = commandMenu.applyCompletion();
    if (result !== null) {
      inputBuffer.setValue(result.input);
      commandMenu.clear();
    }
  });

  // chat:cycleMode — Shift+Tab 权限模式循环切换（ch13 新增）
  // 菜单打开或流式运行态时让出按键；具体切换逻辑由 app 层 onCycleMode 实现
  useKeybinding('chat:cycleMode', () => {
    if (isMenuOpen() || loading) {
      return;
    }
    onCycleMode();
  });

  // chat:navigateUp — 原 ↑ 逻辑（选中项上移，到顶循环到底）
  useKeybinding('chat:navigateUp', () => {
    if (isMenuOpen() || !hasSuggestions()) {
      return;
    }
    commandMenu.moveSelection('up');
  });

  // chat:navigateDown — 原 ↓ 逻辑（选中项下移，到底循环到顶）
  useKeybinding('chat:navigateDown', () => {
    if (isMenuOpen() || !hasSuggestions()) {
      return;
    }
    commandMenu.moveSelection('down');
  });

  // chat:cursorLeft — 光标左移一位（命令菜单/对话框打开时让出）
  useKeybinding('chat:cursorLeft', () => {
    if (isMenuOpen()) {
      return;
    }
    inputBuffer.moveCursor(-1);
  });

  // chat:cursorRight — 光标右移一位
  useKeybinding('chat:cursorRight', () => {
    if (isMenuOpen()) {
      return;
    }
    inputBuffer.moveCursor(1);
  });

  // chat:submit — 原 Enter 逻辑（命令执行优先，回退普通发送）
  useKeybinding('chat:submit', () => {
    if (isMenuOpen()) {
      return;
    }
    const input = inputBuffer.value;
    if (!input.trim() || loading) {
      return;
    }
    // 菜单存在或有命令输入 → 尝试执行命令
    if (hasSuggestions() || input.startsWith('/')) {
      const result = commandMenu.executeFromInput(input);
      if (result.handled) {
        return;
      }
    }
    // 未被命令处理 → 当普通文本发送
    onSendText(input);
    inputBuffer.clear();
  });

  // chat:backspace — 删除光标前一个字符并刷新建议
  useKeybinding('chat:backspace', () => {
    if (isMenuOpen()) {
      return;
    }
    const newVal = inputBuffer.deleteBefore();
    commandMenu.onInputChange(newVal);
  });

  // chat:type — 光标处插入可见字符并刷新建议
  //
  // 注意：inputChar 可能是单字符（英文），也可能是 IME 确认后产出的多字节
  // 字符串（中文/日文等），直接整体插入（对齐 ch11 行为）。
  useKeybinding('chat:type', (inputChar) => {
    if (isMenuOpen()) {
      return;
    }
    const newVal = inputBuffer.insert(inputChar);
    commandMenu.onInputChange(newVal);
  });
}
