/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useAgentRunner.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: Agent 构造与事件流消费 Hook（F1.2）
 *
 *              构造 Agent，消费 AgentEvent 流，把事件映射为对
 *              ChatMessagesApi / TurnProgressApi / token / iteration 的
 *              状态变更。流式增量通过 chat 的精准更新方法落地（F2）。
 * ======================================================
 */

import { useCallback, useRef, useState } from 'react';

import { Agent } from '../../agent/agent.js';
import type { PermissionChecker } from '../../permissions/checker.js';
import type { Decision, PermissionAction } from '../../permissions/types.js';
import { INITIAL_TOKEN_USAGE } from '../../provider/types.js';
import type { Provider, TokenUsage } from '../../provider/types.js';
import type { ToolRegistry } from '../../tools/registry.js';
import { formatArgs } from '../../tools/format.js';
import type { DebugLogger } from '../../debug/logger.js';
import type { ChatMessagesApi } from './useChatMessages.js';
import type { TurnProgressApi } from './useTurnProgress.js';

/** useAgentRunner 入参 */
export interface UseAgentRunnerParams {
  /** Provider 实例（随配置/模型变化自动重建） */
  provider: Provider;
  /** 工具注册中心 */
  registry: ToolRegistry;
  /** 会话与展示消息能力集 */
  chat: ChatMessagesApi;
  /** 轮次进度能力集 */
  turn: TurnProgressApi;
  /** DEBUG 日志记录器（debug=false 时为 null） */
  logger: DebugLogger | null;
  /** 工作目录（工具执行 cwd 基准） */
  workDir: string;
  /** 模型调用了 ExitPlanMode 的回调（ch13 新增：触发审批对话框渲染） */
  onPlanExitRequest?: (planContent: string, planPath: string) => void;
  /** 权限判定器（ch15 新增：工具执行前的权限流水线） */
  checker: PermissionChecker;
  /** 人在回路回调（ch15 新增：权限判定 Ask 时触发，TUI 渲染对话框并 resolve） */
  onPermissionRequest?: (
    toolName: string,
    args: Record<string, unknown>,
    decision: Decision,
  ) => Promise<PermissionAction>;
}

/** useAgentRunner 对外暴露的能力集 */
export interface AgentRunnerApi {
  /** 是否正在运行 */
  readonly loading: boolean;
  /** 累计 token 用量 */
  readonly tokenUsage: TokenUsage;
  /** 发送用户文本，启动 ReAct 循环 */
  sendMessage(text: string, logTitle?: 'user' | 'none'): Promise<void>;
  /** 中断当前循环（Esc/Ctrl+C 调） */
  abort(): void;
}

/**
 * Agent 构造与事件流消费 Hook
 * @param params - 入参
 * @returns Agent 运行能力集
 */
export function useAgentRunner(params: UseAgentRunnerParams): AgentRunnerApi {
  const {
    provider,
    registry,
    chat,
    turn,
    logger,
    workDir,
    onPlanExitRequest,
    checker,
    onPermissionRequest,
  } = params;

  const [tokenUsage, setTokenUsage] = useState<TokenUsage>(INITIAL_TOKEN_USAGE);
  // 本轮取消控制器——流式态 Esc/Ctrl+C 调 abort()
  const abortRef = useRef<AbortController | null>(null);

  /**
   * 发送用户消息并通过 Agent 流式接收回复（含工具调用）
   *
   * logTitle 控制是否在 DEBUG 日志中写「用户输入的消息」标题：
   * - 'user'（默认）：普通文本消息走此路径，记录标题
   * - 'none'：prompt 类斜杠命令复用此函数，标题已在 executeCommand 写过
   * @param text - 用户输入文本
   * @param logTitle - 日志标题策略
   */
  const sendMessage = useCallback(
    async (text: string, logTitle: 'user' | 'none' = 'user'): Promise<void> => {
      const trimmed = text.trim();
      // 运行态以 turn.loading 为真源（避免本地 loading 闭包锁定）
      if (!trimmed || turn.loading) {
        return;
      }

      // 循环开始：重置轮次状态、启动计时器
      turn.beginTurn();
      // 为本轮循环建取消控制器
      abortRef.current = new AbortController();

      // 用户消息进 session 与展示
      chat.addUserMessage(trimmed);
      // DEBUG 日志：记录用户消息标题（prompt 命令走 'none' 跳过，避免双标题）
      if (logTitle === 'user') {
        logger?.logUserMessage(trimmed);
      }

      try {
        const agent = new Agent({
          provider,
          registry,
          session: chat.session,
          workDir,
          abortSignal: abortRef.current?.signal,
          logger: logger ?? undefined,
          checker,
          onPermissionRequest,
        });

        for await (const ev of agent.run()) {
          switch (ev.type) {
            case 'thinking_text':
              // 思考状态机：进入 thinking（首次）
              turn.enterThinking();
              turn.pulseStreaming();
              {
                const idx = chat.ensureAssistantSegment();
                chat.appendAssistantThinking(idx, ev.text);
              }
              break;

            case 'stream_text':
              // 离开思考：若曾思考，计算时长（至少 2s）
              turn.leaveThinking();
              turn.pulseStreaming();
              {
                const idx = chat.ensureAssistantSegment();
                chat.appendAssistantContent(idx, ev.text);
              }
              break;

            case 'tool_use':
              // 工具调用：新增 loading 工具行（addToolUse 内部会关闭当前活跃段）
              chat.addToolUse(ev.toolCall.id, {
                toolName: ev.toolCall.name,
                argsSummary: formatArgs(ev.toolCall.arguments),
                loading: true,
              });
              break;

            case 'tool_result':
              // 工具结果：按 toolCallId 把工具行更新为结束态
              chat.updateToolResult(ev.toolCallId, {
                output: ev.result.output,
                isError: ev.result.isError,
                elapsed: ev.elapsed,
                loading: false,
              });
              break;

            case 'usage':
              setTokenUsage((previous) => ({
                promptTokens: previous.promptTokens + ev.usage.promptTokens,
                completionTokens:
                  previous.completionTokens + ev.usage.completionTokens,
                totalTokens: previous.totalTokens + ev.usage.totalTokens,
                cachedTokens: previous.cachedTokens + ev.usage.cachedTokens,
              }));
              break;

            case 'error':
              // 错误：追加到当前活跃 assistant 段
              {
                const idx = chat.ensureAssistantSegment();
                chat.appendAssistantContent(
                  idx,
                  `\n请求失败: ${ev.error.message}`,
                );
              }
              break;

            case 'plan_exit_request':
              // ch13：模型调用了 ExitPlanMode，透传给 app 层渲染审批对话框
              onPlanExitRequest?.(ev.planContent, ev.planPath);
              break;

            case 'turn_complete':
              // 每轮迭代完成，轮次 +1
              turn.onTurnComplete();
              break;

            case 'loop_complete':
              // 整个 ReAct 循环结束（finally 统一收尾）
              break;

            default:
              break;
          }

          // 让出事件循环，确保每个事件都能被渲染到终端
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      } catch (error) {
        // 兜底：Agent 抛出的非事件型异常（理论上 Agent 已转 error 事件）
        const message = error instanceof Error ? error.message : String(error);
        const idx = chat.ensureAssistantSegment();
        chat.appendAssistantContent(idx, `\n请求失败: ${message}`);
      } finally {
        // 收尾：完成式文案 + 关闭流式段 + 剔除空段
        turn.endTurn();
        chat.finalizeTurn();
        abortRef.current = null;
      }
    },
    // F2 关键修复：依赖数组不含 displayMessages.length（流式状态从 chat ref 读），
    // 消除输入变化导致的 sendMessage 闭包重建
    [provider, registry, chat, turn, logger, workDir, checker, onPermissionRequest],
  );

  /** 中断当前循环 */
  const abort = useCallback((): void => {
    abortRef.current?.abort();
  }, []);

  const api: AgentRunnerApi = {
    // 运行态真源在 turn（beginTurn 置 true / endTurn 置 false）
    get loading(): boolean {
      return turn.loading;
    },
    tokenUsage,
    sendMessage,
    abort,
  };
  return api;
}
