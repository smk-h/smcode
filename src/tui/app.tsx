/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app.tsx
 * Author     : sumu
 * Date       : 2026/07/01
 * Version    : 0.0.0
 * Description: smink TUI 主应用组件（薄组件：组合 Hook + 渲染）
 *
 *              ch09 重构：业务逻辑下沉到 6 个职责 Hook，App 仅做组合与渲染。
 * ======================================================
 */

import React, { useCallback, useContext, useMemo, useState } from 'react';
import { Box, ScrollBox, TerminalSizeContext, Text, useApp } from '@smai-kit/smink';

import type { ProviderItemConfig } from '../config/types.js';
import { ConversationSession, type PermissionMode } from '../conversation/session.js';
import { DebugLogger } from '../debug/logger.js';
import { DEFAULT_SYSTEM_PROMPT } from '../prompt/default-prompt.js';
import {
  buildAcceptEditsReminder,
  buildPlanModeEnterReminder,
  buildPlanModeExitReminder,
  getPlanFilePath,
  planFileExists,
} from '../prompt/plan-mode.js';
import { createToolRegistry } from '../tools/registry.js';

import { AssistantMessage } from './components/AssistantMessage.js';
import { InputBar } from './components/InputBar.js';
import { ModeIndicator } from './components/ModeIndicator.js';
import { OverlayMenu } from './components/OverlayMenu.js';
import { PlanApprovalDialog, type PlanApprovalChoice } from './components/PlanApprovalDialog.js';
import { StatusIndicator } from './components/StatusIndicator.js';
import { UserMessage } from './components/UserMessage.js';
import { WelcomeScreen } from './components/WelcomeScreen.js';
import { ToolBlock } from './ToolBlock.js';
import { getNextPermissionMode } from './constants/modes.js';
import { ICON_GUTTER_WIDTH } from './constants/figures.js';
import { theme } from './theme.js';
import { useAgentRunner } from './app-hooks/useAgentRunner.js';
import { useChatMessages } from './app-hooks/useChatMessages.js';
import { listCommands, useCommandMenu } from './app-hooks/useCommandMenu.js';
import { useKeyboardInput } from './app-hooks/useKeyboardInput.js';
import { useProviderModel } from './app-hooks/useProviderModel.js';
import { useTurnProgress } from './app-hooks/useTurnProgress.js';

/** App 组件属性 */
export interface AppProps {
  /** 启动时的默认 Provider 配置（首个 Provider） */
  initialProvider: ProviderItemConfig;
  /** 全部 Provider 列表（供 /providers 菜单展示） */
  allProviders: readonly ProviderItemConfig[];
  /** 应用版本号（运行时从 package.json 读取） */
  version: string;
  /** DEBUG 日志开关（来自 config.yaml 顶层 DEBUG 字段） */
  debug: boolean;
}

/** 应用版本（package.json 的 version，import 时由打包注入） */
const APP_VERSION = '0.0.0';

/**
 * TUI 主应用（薄组件）
 *
 * 组合 6 个职责 Hook 获取状态与操作，把它们传入展示子组件渲染。
 * 自身不含业务逻辑：无 useInput 分支、无 Agent 事件 switch、无 session 实例化。
 * @param props - 组件属性
 * @returns React 元素
 */
export function App({
  initialProvider,
  allProviders,
  version,
  debug,
}: AppProps): React.JSX.Element {
  const { exit } = useApp();
  const terminalSize = useContext(TerminalSizeContext);
  const columns = terminalSize.columns;

  // ─── 会话历史（喂给 Agent / 模型，组合层负责实例化） ───
  const session = useMemo(
    () => new ConversationSession(DEFAULT_SYSTEM_PROMPT),
    [],
  );

  // ─── 会话与展示消息（F1.1 + F2 精准更新） ───
  const chat = useChatMessages(session);
  // ─── 轮次计时与思考状态机（F1.6） ───
  const turn = useTurnProgress();

  const [input, setInput] = useState('');
  // 详情展开模式（ctrl+o 切换）
  const [verbose, setVerbose] = useState(false);
  // ch13：ExitPlanMode 审批对话框状态（plan_exit_request 事件触发）
  const [planApproval, setPlanApproval] = useState<{
    planContent: string;
    planPath: string;
  } | null>(null);
  // ch13：权限模式切换 tick——session 是 useMemo 实例，setPermissionMode 不
  // 触发 React 重渲染；用此计数器在模式变更时强制刷新（ModeIndicator 重绘）
  const [, setModeTick] = useState(0);
  const bumpMode = useCallback(() => setModeTick((n) => n + 1), []);

  // 工作目录（agent 与 plan 文件路径的 cwd 基准）
  const workDir = process.cwd();

  // ─── 工具注册中心（一次性创建，F3.1 工厂外迁） ───
  const registry = useMemo(() => createToolRegistry(), []);

  // ─── DEBUG 日志记录器（debug=false 时为 null，所有调用处 ?. 零开销） ───
  const logger = useMemo<DebugLogger | null>(() => {
    if (!debug) {
      return null;
    }
    const instance = new DebugLogger('.smcode/log');
    instance.startSession();
    return instance;
  }, [debug]);

  // ─── Provider/Model 状态与切换（F1.4） ───
  const providerModel = useProviderModel({
    initialProvider,
    allProviders,
    onAnnounce: (msg) => chat.appendAssistantText(msg),
    onClearInput: () => setInput(''),
    logger,
  });

  // ─── Agent 编排（F1.2） ───
  const agentRunner = useAgentRunner({
    provider: providerModel.provider,
    registry,
    chat,
    turn,
    logger,
    workDir,
    onPlanExitRequest: (planContent, planPath) => {
      setPlanApproval({ planContent, planPath });
    },
  });

  // ─── 命令执行上下文（供本地命令 handler 使用） ───
  const commandContext = useMemo(
    () => ({
      clearDisplayMessages: () => chat.clearMessages(),
      // /clear 用：重建 session（保留系统提示词），重置 token 与轮次
      // commandContext.resetSession 是 commands 层对外契约字段名，不可改；
      // 内部调 chat.replaceSession 传入新建的 session 实例
      resetSession: () => chat.replaceSession(
        new ConversationSession(DEFAULT_SYSTEM_PROMPT),
      ),
      tokenUsage: agentRunner.tokenUsage,
      providerName: providerModel.providerName,
      modelName: providerModel.modelName,
      iteration: turn.iteration,
      commands: listCommands(),
      // ch13：plan mode 相关能力
      permissionMode: chat.session.permissionMode,
      enterPlanMode: () => {
        chat.session.enterPlanMode();
        bumpMode();
      },
      addSystemReminder: (content: string) => chat.session.addSystemReminder(content),
      workDir,
      planSlug: chat.session.planSlug,
    }),
    // sendMessage 不进依赖（本地命令内置 handler 不使用它，避免闭包重建）
    [chat, agentRunner.tokenUsage, providerModel, turn.iteration, workDir, bumpMode],
  );

  /**
   * ch13 F2：Shift+Tab 权限模式循环切换
   *
   * default → acceptEdits → plan → default。切换时按目标模式注入对应提醒：
   * - 进 plan：完整进入提醒（含 plan 文件信息）
   * - 出 plan（→ default）：退出提醒
   * - 进 acceptEdits：acceptEdits 提醒
   */
  const handleCycleMode = useCallback(() => {
    const current = chat.session.permissionMode;
    const next = getNextPermissionMode(current);
    chat.session.setPermissionMode(next);
    const planPath = getPlanFilePath(workDir, chat.session.planSlug);
    const isExists = planFileExists(workDir, chat.session.planSlug);
    // 注入对应切换提醒
    if (next === 'plan') {
      chat.session.addSystemReminder(buildPlanModeEnterReminder(planPath, isExists));
    } else if (current === 'plan') {
      // 从 plan 切出（→ default，因 acceptEdits→plan 时 next 是 plan）
      chat.session.addSystemReminder(buildPlanModeExitReminder(planPath, isExists));
    } else if (next === 'acceptEdits') {
      chat.session.addSystemReminder(buildAcceptEditsReminder());
    }
    bumpMode();
  }, [chat, workDir, bumpMode]);

  /**
   * ch13 F7：审批对话框选择回调
   *
   * - accept-edits：退出 plan，切到 acceptEdits，注入"已批准"提醒
   * - default：退出 plan，恢复 default，注入"已批准"提醒
   * - reject：留 plan，注入"已拒绝"提醒，模型继续规划
   */
  const handlePlanApproval = useCallback(
    (choice: PlanApprovalChoice, _feedback?: string) => {
      const planPath = planApproval?.planPath ?? '';
      const isExists = planPath !== '' && planFileExists(workDir, chat.session.planSlug);
      if (choice === 'reject') {
        // 拒绝：留 plan 模式，提示模型继续修改计划
        chat.session.addSystemReminder(
          'User rejected the plan. Keep planning and revise the plan file.',
        );
      } else {
        // 批准：退出 plan 模式
        const target: PermissionMode = choice === 'accept-edits' ? 'acceptEdits' : 'default';
        chat.session.exitPlanMode(target);
        chat.session.addSystemReminder(buildPlanModeExitReminder(planPath, isExists));
      }
      setPlanApproval(null);
      bumpMode();
    },
    [planApproval, chat, workDir, bumpMode],
  );

  // ─── 斜杠命令菜单与分发（F1.3） ───
  const commandMenu = useCommandMenu({
    commandContext,
    allProviders,
    providerConfig: providerModel.providerConfig,
    onSendMessage: (text, logTitle) => {
      void agentRunner.sendMessage(text, logTitle);
    },
    onProviderMenuOpen: () => providerModel.openProvidersMenu(),
    onModelMenuOpen: () => providerModel.openModelsMenu(),
    onClearInput: () => setInput(''),
    onLocalResult: (result) => chat.appendAssistantText(result),
    logger,
  });

  // ─── 键盘输入路由（F1.5） ───
  useKeyboardInput({
    loading: agentRunner.loading,
    input,
    setInput,
    verbose,
    commandMenu,
    agentRunner,
    providerModel,
    planDialogOpen: planApproval !== null,
    onToggleVerbose: () => setVerbose((v) => !v),
    onCycleMode: handleCycleMode,
    onExit: exit,
    onSendText: (text) => {
      void agentRunner.sendMessage(text);
    },
  });

  const cwd = process.cwd();
  const resolvedVersion = version || APP_VERSION;
  const displayMessages = chat.messages;

  return (
    <Box flexDirection="column" height="100%" padding={1}>
      {/* 顶部常驻欢迎主卡 */}
      <WelcomeScreen
        version={resolvedVersion}
        modelName={providerModel.modelName}
        providerName={providerModel.providerName}
        cwd={cwd}
      />

      {/* 消息区：无外层边框，避免与欢迎页双重边框 */}
      <Box flexDirection="column" flexGrow={1} marginTop={1}>
        <ScrollBox stickyScroll>
          {displayMessages.length === 0 ? (
            <Box padding={2} justifyContent="center" alignItems="center">
              <Text color={theme.dim} italic>
                输入消息开始对话...
              </Text>
            </Box>
          ) : (
            <Box flexDirection="column">
              {displayMessages.map((msg, index) => {
                if (msg.kind === 'user') {
                  return <UserMessage key={index} content={msg.content} />;
                }
                if (msg.kind === 'tool') {
                  return (
                    <ToolBlock
                      key={index}
                      toolName={msg.toolBlock.toolName}
                      argsSummary={msg.toolBlock.argsSummary}
                      output={msg.toolBlock.output}
                      isError={msg.toolBlock.isError}
                      elapsed={msg.toolBlock.elapsed}
                      loading={msg.toolBlock.loading}
                      expanded={verbose}
                    />
                  );
                }
                // 助手消息：仅最后一条（流式/最近完成）附带 completionText
                const isLastAssistant =
                  index === displayMessages.length - 1 ||
                  (msg.kind === 'assistant' &&
                    displayMessages
                      .slice(index + 1)
                      .every((m) => m.kind !== 'assistant'));
                return (
                  <AssistantMessage
                    key={index}
                    content={msg.content}
                    thinking={msg.thinking}
                    expanded={verbose}
                    onToggleThinking={() => setVerbose((v) => !v)}
                    streaming={msg.streaming}
                    completionText={
                      !msg.streaming && isLastAssistant && turn.completionText
                        ? turn.completionText
                        : undefined
                    }
                  />
                );
              })}

              {/* 迭代轮次（多轮循环时显示，第 1 轮不显示避免噪音） */}
              {agentRunner.loading && turn.iteration > 1 && (
                <Box flexDirection="row" width="100%">
                  <Box width={ICON_GUTTER_WIDTH} flexShrink={0} />
                  <Box flexGrow={1} paddingRight={1}>
                    <Text color={theme.dim}>↻ iteration {turn.iteration}</Text>
                  </Box>
                </Box>
              )}

              {/* 处理中动态提示行（加载时显示） */}
              {agentRunner.loading && (
                <StatusIndicator
                  verb={turn.statusVerb}
                  elapsedSeconds={turn.elapsedSeconds}
                  tokenCount={agentRunner.tokenUsage.totalTokens}
                  thinkingStatus={turn.thinkingStatus}
                  isStreaming={turn.streamingSignal}
                  columns={columns}
                  elapsedMs={Date.now() - turn.turnStartMs}
                />
              )}
            </Box>
          )}
        </ScrollBox>
      </Box>

      {/* 底部输入区：模式指示器 + 输入框 + OverlayMenu 菜单 + 审批对话框 */}
      <Box flexDirection="column" flexShrink={0}>
        {/* ch13：权限模式指示器（非 default 时显示） */}
        <ModeIndicator mode={chat.session.permissionMode} />
        <InputBar
          value={input}
          disabled={agentRunner.loading}
          suggestions={commandMenu.suggestions}
          selectedSuggestion={commandMenu.selectedIndex}
          shortcutHint={
            agentRunner.loading
              ? 'esc to interrupt'
              : verbose
                ? 'ctrl+o to collapse'
                : 'ctrl+o to expand'
          }
        />
        {/* /providers 或 /models 菜单（回车后弹出） */}
        {providerModel.menuState !== null && (
          <OverlayMenu
            title={
              providerModel.menuState.type === 'providers'
                ? '选择 Provider'
                : '选择 Model'
            }
            items={providerModel.menuState.items}
            selectedKey={
              providerModel.menuState.type === 'providers'
                ? providerModel.providerConfig.name
                : providerModel.modelName
            }
            onSelect={providerModel.onMenuSelect}
            onCancel={providerModel.onMenuCancel}
          />
        )}
        {/* ch13：ExitPlanMode 审批对话框（plan_exit_request 事件触发） */}
        {planApproval !== null && (
          <PlanApprovalDialog
            planContent={planApproval.planContent}
            planPath={planApproval.planPath}
            onSelect={handlePlanApproval}
          />
        )}
      </Box>
    </Box>
  );
}
