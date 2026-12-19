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

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ScrollBox, TerminalSizeContext, Text, useApp } from '@smai-kit/smink';

import type { MCPServerConfig, ProviderItemConfig } from '../config/types.js';
import { ConversationSession, type PermissionMode } from '../conversation/session.js';
import { DebugLogger } from '../debug/logger.js';
import { PermissionChecker } from '../permissions/checker.js';
import type { Decision, PermissionAction } from '../permissions/types.js';
import { buildSystemPrompt, detectEnvironment } from '../prompt/builder.js';
import { buildModelSwitchNotice } from '../prompt/model-switch.js';
import {
  buildAcceptEditsReminder,
  buildPlanModeEnterReminder,
  buildPlanModeExitReminder,
  buildPlanModeReentryReminder,
  getPlanFilePath,
  planFileExists,
} from '../prompt/plan-mode.js';
import { createToolRegistry } from '../tools/registry.js';

import { AssistantMessage } from './components/AssistantMessage.js';
import { InputBar } from './components/InputBar.js';
import { OverlayMenu } from './components/OverlayMenu.js';
import { PermissionDialog } from './components/PermissionDialog.js';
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
import { useInputBuffer } from './app-hooks/useInputBuffer.js';
import { useMcp } from './app-hooks/use-mcp.js';
import { useMcpPanel } from './app-hooks/use-mcp-panel.js';
import { useProviderModel } from './app-hooks/useProviderModel.js';
import { useTurnProgress } from './app-hooks/useTurnProgress.js';
import { MCPListPanel } from './components/mcp/MCPListPanel.js';
import { McpServerMenu } from './components/mcp/McpServerMenu.js';
import { MCPReconnect } from './components/mcp/MCPReconnect.js';
import { McpToolsPanel } from './components/mcp/McpToolsPanel.js';
import { McpToolDetail } from './components/mcp/McpToolDetail.js';
import type { MCPViewState, McpPanelApi } from './app-hooks/use-mcp-panel.js';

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
  /** ch16：MCP server 配置列表（三层合并后的最终数组，启动时异步连接） */
  mcpServers: MCPServerConfig[];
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
  mcpServers,
}: AppProps): React.JSX.Element {
  const { exit } = useApp();
  const terminalSize = useContext(TerminalSizeContext);
  const columns = terminalSize.columns;

  // 输入框缓冲区（值 + 光标位置，支持左右方向键移动光标与中间插入/删除）
  const inputBuffer = useInputBuffer();
  const input = inputBuffer.value;
  const setInput = inputBuffer.setValue;
  // 详情展开模式（ctrl+o 切换）
  const [verbose, setVerbose] = useState(false);
  // ch13：ExitPlanMode 审批对话框状态（plan_exit_request 事件触发）
  const [planApproval, setPlanApproval] = useState<{
    planContent: string;
    planPath: string;
  } | null>(null);
  // ch15：权限审批对话框状态（onPermissionRequest Ask 触发）
  const [permissionRequest, setPermissionRequest] = useState<{
    toolName: string;
    argsSummary: string;
    reason: string;
  } | null>(null);
  // ch15：HITL Promise resolve 句柄——Dialog onSelect 时落地
  const permissionResolveRef = useRef<
    ((v: PermissionAction) => void) | null
  >(null);
  // ch15：权限判定器 ref（一次性构造，依赖 workDir；mode 在 check 时显式传）
  const checkerRef = useRef<PermissionChecker | null>(null);
  // ch13：权限模式切换 tick——session 是 useMemo 实例，setPermissionMode 不
  // 触发 React 重渲染；用此计数器在模式变更时强制刷新（ModeIndicator 重绘）
  const [, setModeTick] = useState(0);
  const bumpMode = useCallback(() => setModeTick((n) => n + 1), []);
  // ch14：会话内「曾退出过 plan」标志——供 Shift+Tab 重新进入 plan 时
  // 判断是否注入 buildPlanModeReentryReminder（plan 文件已存在时才注入）
  const hasExitedPlanRef = useRef(false);

  // 工作目录（agent 与 plan 文件路径的 cwd 基准）
  const workDir = process.cwd();

  // ch15：权限判定器一次性构造（workDir 就绪后初始化）
  if (checkerRef.current === null) {
    checkerRef.current = new PermissionChecker(workDir);
  }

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
  // 注意：onAnnounce/onClearInput 引用 chat，但 chat 在 session 之后才创建；
  // 这里先声明一个 chat 占位 ref，session 装配后再赋值。为避免循环依赖，
  // providerModel 的回调用 ref 解耦——chatRef.current 在 session 创建后被赋值。
  const chatRef = useRef<{ appendAssistantText: (msg: string) => void } | null>(null);
  const providerModel = useProviderModel({
    initialProvider,
    allProviders,
    onAnnounce: (msg) => chatRef.current?.appendAssistantText(msg),
    onClearInput: () => setInput(''),
    logger,
  });

  // ─── 环境探测 + 系统提示装配（ch14）───
  // baseEnv 只探测一次（workDir 固定），model 字段随当前模型实时更新。
  const baseEnv = useMemo(() => detectEnvironment(workDir), [workDir]);
  const env = useMemo(
    () => ({ ...baseEnv, model: providerModel.modelName }),
    [baseEnv, providerModel.modelName],
  );

  // ─── 会话历史（喂给 Agent / 模型，组合层负责实例化） ───
  // 会话实例在挂载时创建一次：模型/Provider 切换不重建会话（保留历史），
  // 而是由下方 effect 更新系统提示的环境段并注入切换提醒。
  const session = useMemo(
    () => new ConversationSession(buildSystemPrompt(env)),
    [],
  );

  // ─── 会话与展示消息（F1.1 + F2 精准更新） ───
  const chat = useChatMessages(session);
  // chat 创建后回填 chatRef，让 providerModel 的回调能引用到 chat
  chatRef.current = chat;

  // ─── 模型/Provider 切换：保留历史 + 更新系统提示 + 注入切换提醒（对齐 dsh）───
  const routeRef = useRef({
    provider: providerModel.providerName,
    model: providerModel.modelName,
  });
  useEffect(() => {
    const previous = routeRef.current;
    const next = {
      provider: providerModel.providerName,
      model: providerModel.modelName,
    };
    if (previous.provider === next.provider && previous.model === next.model) {
      return;
    }
    routeRef.current = next;
    // 1) 更新系统提示 Environment 段的 Model 为最新模型
    chat.session.setSystemPrompt(buildSystemPrompt(env));
    // 2) 注入切换提醒，告诉模型上方历史由旧模型生成
    chat.session.addSystemReminder(buildModelSwitchNotice(previous, next));
  }, [providerModel.providerName, providerModel.modelName, env, chat]);

  // ─── 轮次计时与思考状态机（F1.6） ───
  const turn = useTurnProgress();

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
    // ch15：权限判定器与人在回路桥接
    checker: checkerRef.current,
    onPermissionRequest: async (toolName, args, decision: Decision) =>
      new Promise<PermissionAction>((resolve) => {
        // 把 resolve 句柄存入 ref，Dialog onSelect 时由 app 层落地；
        // abort 时也由 app 层主动 resolve('deny')（避免 Promise 悬挂，N4）
        permissionResolveRef.current = resolve;
        setPermissionRequest({
          toolName,
          argsSummary: checkerRef.current!.describeToolAction(toolName, args),
          reason: decision.reason,
        });
      }),
  });

  // ─── ch16：MCP 启动连接（异步发现并注册 MCP 工具，注入 instructions） ───
  // 在 session 就绪后 fire-and-forget 连接；连接成功后工具注册进 registry，
  // Agent.run() 每轮重新调 getToolsForOpenAI()，故下一轮自然可见。
  const mcp = useMcp({ registry, session: chat.session, mcpServers });

  // ─── ch17：MCP 管理面板编排（/mcp 命令触发） ───
  // server 列表来自 useMcp；manager/configs/registry 供重连/禁用副作用使用
  const mcpPanel = useMcpPanel({
    servers: mcp.mcpInfo?.servers ?? [],
    manager: mcp.manager,
    configs: mcpServers,
    registry,
    onAnnounce: (msg) => chat.appendAssistantText(msg),
  });

  // ─── 命令执行上下文（供本地命令 handler 使用） ───
  const commandContext = useMemo(
    () => ({
      clearDisplayMessages: () => chat.clearMessages(),
      // /clear 用：重建 session（重新装配结构化系统提示），重置 token 与轮次
      // commandContext.resetSession 是 commands 层对外契约字段名，不可改；
      // 内部调 chat.replaceSession 传入新建的 session 实例
      resetSession: () => chat.replaceSession(
        new ConversationSession(buildSystemPrompt(env)),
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
      // ch15：直接设置任意权限模式（/permissions mode 用）
      setPermissionMode: (mode: PermissionMode) => {
        chat.session.setPermissionMode(mode);
        bumpMode();
      },
      addSystemReminder: (content: string) => chat.session.addSystemReminder(content),
      workDir,
      planSlug: chat.session.planSlug,
      // ch16：MCP 概览（/mcp、/status 读）
      mcpInfo: mcp.mcpInfo,
    }),
    // sendMessage 不进依赖（本地命令内置 handler 不使用它，避免闭包重建）
    // env 进依赖：/clear 重建需引用最新的 systemPrompt；mcp.mcpInfo 进依赖驱动 /mcp、/status 重绘
    [chat, agentRunner.tokenUsage, providerModel, turn.iteration, workDir, env, bumpMode, mcp.mcpInfo],
  );

  /**
   * ch13 F2 + ch14 Reentry：Shift+Tab 权限模式循环切换
   *
   * default → acceptEdits → plan → default。切换时按目标模式注入对应提醒：
   * - 进 plan（首次）：完整进入提醒（含 plan 文件信息）
   * - 进 plan（重入，曾退出过 plan 且 plan 文件已存在）：额外注入 Reentry 提醒，
   *   提示模型「继续上次未完的工作」而非从头规划
   * - 出 plan（→ default）：退出提醒；同时标记 hasExitedPlanRef=true 供后续重入判断
   * - 进 acceptEdits：acceptEdits 提醒
   */
  const handleCycleMode = useCallback(() => {
    const current = chat.session.permissionMode;
    const next = getNextPermissionMode(current);
    // 重入判定：next 是 plan 且当前不在 plan（避免 plan→plan 误判）且曾退出过 plan
    const isReentry = next === 'plan' && current !== 'plan' && hasExitedPlanRef.current;
    chat.session.setPermissionMode(next);
    const planPath = getPlanFilePath(workDir, chat.session.planSlug);
    const isExists = planFileExists(workDir, chat.session.planSlug);
    // 注入对应切换提醒
    if (next === 'plan') {
      chat.session.addSystemReminder(buildPlanModeEnterReminder(planPath, isExists));
      // ch14：重入时额外注入 Reentry（plan 文件已存在时才非空）
      if (isReentry) {
        const reentry = buildPlanModeReentryReminder(planPath, isExists);
        if (reentry) {
          chat.session.addSystemReminder(reentry);
        }
        hasExitedPlanRef.current = false;
      }
    } else if (current === 'plan') {
      // 从 plan 切出（→ default，因 acceptEdits→plan 时 next 是 plan）
      chat.session.addSystemReminder(buildPlanModeExitReminder(planPath, isExists));
      // ch14：标记曾退出 plan，供后续 Shift+Tab 重入时判断
      hasExitedPlanRef.current = true;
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
        // ch14：标记曾退出 plan，供后续 Shift+Tab 重入时判断是否注入 Reentry
        hasExitedPlanRef.current = true;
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
    onMcpMenuOpen: () => mcpPanel.openList(),
    onClearInput: () => setInput(''),
    onLocalResult: (result) => chat.appendAssistantText(result),
    logger,
  });

  /**
   * ch15 N4：中断回调——先落地 pending 的 HITL Promise，再 abort
   *
   * 用户在 HITL 等待中或流式中按 Ctrl+C / Esc 时，先把悬挂的 permission
   * Promise resolve 为 'deny'（让 Agent Loop 干净 interrupted 退出，不死锁），
   * 关闭 Dialog，然后调真正的 agentRunner.abort。
   */
  const handleInterrupt = useCallback(() => {
    if (permissionResolveRef.current !== null) {
      permissionResolveRef.current('deny');
      permissionResolveRef.current = null;
      setPermissionRequest(null);
    }
    agentRunner.abort();
  }, [agentRunner]);

  // ─── 键盘输入路由（F1.5） ───
  useKeyboardInput({
    loading: agentRunner.loading,
    inputBuffer,
    verbose,
    commandMenu,
    agentRunner,
    providerModel,
    planDialogOpen: planApproval !== null,
    permissionDialogOpen: permissionRequest !== null,
    mcpPanelOpen: mcpPanel.isOpen,
    onInterrupt: handleInterrupt,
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
                // 消息间留一行空行（对齐 Claude Code 的疏朗布局），首条不加
                const marginTop = index === 0 ? 0 : 1;
                if (msg.kind === 'user') {
                  return (
                    <Box key={index} flexDirection="column" width="100%" marginTop={marginTop}>
                      <UserMessage content={msg.content} />
                    </Box>
                  );
                }
                if (msg.kind === 'tool') {
                  return (
                    <Box key={index} flexDirection="column" width="100%" marginTop={marginTop}>
                      <ToolBlock
                        toolName={msg.toolBlock.toolName}
                        argsSummary={msg.toolBlock.argsSummary}
                        output={msg.toolBlock.output}
                        isError={msg.toolBlock.isError}
                        elapsed={msg.toolBlock.elapsed}
                        loading={msg.toolBlock.loading}
                        expanded={verbose}
                      />
                    </Box>
                  );
                }
                // 助手消息：仅最后一条（流式/最近完成）附带 completionText
                const isLastAssistant =
                  index === displayMessages.length - 1 ||
                  (msg.kind === 'assistant' &&
                    displayMessages
                      .slice(index + 1)
                      .every((m) => m.kind !== 'assistant'));
                // 思考耗时（秒）：已冻结用冻结值，思考进行中用当前时间实时计算
                const thinkingElapsedSeconds =
                  msg.thinkingDurationMs !== undefined
                    ? Math.max(1, Math.round(msg.thinkingDurationMs / 1000))
                    : msg.thinkingStartedAt !== undefined
                      ? Math.max(1, Math.round((Date.now() - msg.thinkingStartedAt) / 1000))
                      : 0;
                return (
                  <Box key={index} flexDirection="column" width="100%" marginTop={marginTop}>
                    <AssistantMessage
                      content={msg.content}
                      thinking={msg.thinking}
                      expanded={verbose}
                      onToggleThinking={() => setVerbose((v) => !v)}
                      streaming={msg.streaming}
                      thinkingElapsedSeconds={thinkingElapsedSeconds}
                      completionText={
                        !msg.streaming && isLastAssistant && turn.completionText
                          ? turn.completionText
                          : undefined
                      }
                    />
                  </Box>
                );
              })}

              {/* 迭代轮次（多轮循环时显示，第 1 轮不显示避免噪音） */}
              {agentRunner.loading && turn.iteration > 1 && (
                <Box
                  flexDirection="row"
                  width="100%"
                  marginTop={displayMessages.length > 0 ? 1 : 0}
                >
                  <Box width={ICON_GUTTER_WIDTH} flexShrink={0} />
                  <Box flexGrow={1} paddingRight={1}>
                    <Text color={theme.dim}>↻ iteration {turn.iteration}</Text>
                  </Box>
                </Box>
              )}

              {/* 处理中动态提示行（加载时显示，与上方消息留一行空行） */}
              {agentRunner.loading && (
                <Box
                  flexDirection="column"
                  width="100%"
                  marginTop={
                    displayMessages.length > 0 || turn.iteration > 1 ? 1 : 0
                  }
                >
                  <StatusIndicator
                    verb={turn.statusVerb}
                    elapsedSeconds={turn.elapsedSeconds}
                    tokenCount={agentRunner.tokenUsage.totalTokens}
                    thinkingStatus={turn.thinkingStatus}
                    isStreaming={turn.streamingSignal}
                    columns={columns}
                    elapsedMs={Date.now() - turn.turnStartMs}
                  />
                </Box>
              )}
            </Box>
          )}
        </ScrollBox>
      </Box>

      {/* 底部输入区：输入框（footer 内联模式指示器）+ OverlayMenu 菜单 + 审批对话框 */}
      <Box flexDirection="column" flexShrink={0}>
        <InputBar
          value={input}
          cursor={inputBuffer.cursor}
          disabled={agentRunner.loading}
          suggestions={commandMenu.suggestions}
          selectedSuggestion={commandMenu.selectedIndex}
          permissionMode={chat.session.permissionMode}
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
        {/* ch17：/mcp 管理面板（多级交互，渲染在输入框下方） */}
        {mcpPanel.viewState !== null && (
          <McpPanelHost viewState={mcpPanel.viewState} api={mcpPanel} />
        )}
        {planApproval !== null && (
          <PlanApprovalDialog
            planContent={planApproval.planContent}
            planPath={planApproval.planPath}
            onSelect={handlePlanApproval}
          />
        )}
        {/* ch15：人在回路权限审批对话框（onPermissionRequest Ask 触发） */}
        {permissionRequest !== null && (
          <PermissionDialog
            toolName={permissionRequest.toolName}
            argsSummary={permissionRequest.argsSummary}
            reason={permissionRequest.reason}
            onSelect={(action: PermissionAction) => {
              // 落地 HITL Promise + 清理状态
              permissionResolveRef.current?.(action);
              permissionResolveRef.current = null;
              setPermissionRequest(null);
            }}
          />
        )}
      </Box>
    </Box>
  );
}

/** McpPanelHost 入参（ch17：按 viewState 分发渲染各级 MCP 面板） */
interface McpPanelHostProps {
  /** 当前面板状态机 */
  viewState: MCPViewState;
  /** 面板能力集 */
  api: McpPanelApi;
}

/**
 * MCP 面板渲染分发器（ch17）
 *
 * 按 viewState.type 渲染对应层级面板：
 * - list → MCPListPanel（一级 server 列表）
 * - server-menu → McpServerMenu（二级详情 + 操作菜单）
 * - tools → McpToolsPanel（三级工具列表）
 * - tool-detail → McpToolDetail（四级工具详情）
 * - reconnecting → MCPReconnect（重连中转）
 *
 * 各级面板的 server/tool 通过 api.servers 按 serverName / toolIndex 查找。
 *
 * @param props - 组件属性
 * @returns React 元素
 */
function McpPanelHost({ viewState, api }: McpPanelHostProps): React.JSX.Element {
  switch (viewState.type) {
    case 'list': {
      return (
        <MCPListPanel
          servers={api.servers}
          selectedIndex={api.selectedServerIndex}
          onMove={api.moveServer}
          onSelect={api.selectServerByIndex}
          onCancel={api.closePanel}
        />
      );
    }
    case 'server-menu': {
      const server = api.servers.find((s) => s.name === viewState.serverName);
      if (server === undefined) {
        // server 不在列表（罕见：禁用后被清出），回退到一级
        return <MCPListPanel
          servers={api.servers}
          selectedIndex={api.selectedServerIndex}
          onMove={api.moveServer}
          onSelect={api.selectServerByIndex}
          onCancel={api.closePanel}
        />;
      }
      return (
        <McpServerMenu
          server={server}
          toolCount={server.tools.length}
          selectedActionIndex={api.selectedActionIndex}
          onMove={api.moveAction}
          onSelectAction={api.selectAction}
          onBack={api.backToList}
        />
      );
    }
    case 'tools': {
      const server = api.servers.find((s) => s.name === viewState.serverName);
      if (server === undefined) {
        return <MCPListPanel
          servers={api.servers}
          selectedIndex={api.selectedServerIndex}
          onMove={api.moveServer}
          onSelect={api.selectServerByIndex}
          onCancel={api.closePanel}
        />;
      }
      return (
        <McpToolsPanel
          server={server}
          selectedIndex={api.selectedToolIndex}
          onMove={api.moveTool}
          onSelect={api.selectToolByIndex}
          onBack={api.backToServerMenuFromTools}
        />
      );
    }
    case 'tool-detail': {
      const server = api.servers.find((s) => s.name === viewState.serverName);
      const tool = server?.tools[viewState.toolIndex];
      if (server === undefined || tool === undefined) {
        return <MCPListPanel
          servers={api.servers}
          selectedIndex={api.selectedServerIndex}
          onMove={api.moveServer}
          onSelect={api.selectServerByIndex}
          onCancel={api.closePanel}
        />;
      }
      return (
        <McpToolDetail
          tool={tool}
          serverName={viewState.serverName}
          onBack={api.backToTools}
        />
      );
    }
    case 'reconnecting': {
      return <MCPReconnect serverName={viewState.serverName} />;
    }
    default: {
      // 兜底：未知状态回退一级
      return <MCPListPanel
        servers={api.servers}
        selectedIndex={api.selectedServerIndex}
        onMove={api.moveServer}
        onSelect={api.selectServerByIndex}
        onCancel={api.closePanel}
      />;
    }
  }
}
