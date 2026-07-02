/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app.tsx
 * Author     : sumu
 * Date       : 2026/07/01
 * Version    : 0.0.0
 * Description: smink TUI 主应用组件（Claude Code 风格）
 * ======================================================
 */

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ScrollBox, TerminalSizeContext, Text, useApp, useInput } from '@smai-kit/smink';

import { Agent } from '../agent/agent.js';
import { ConversationSession } from '../conversation/session.js';
import type { Provider, TokenUsage } from '../provider/types.js';
import { BashTool } from '../tools/bash.js';
import { EditFileTool } from '../tools/edit-file.js';
import { GlobTool } from '../tools/glob.js';
import { GrepTool } from '../tools/grep.js';
import { ReadFileTool } from '../tools/read-file.js';
import { ToolRegistry } from '../tools/registry.js';
import { WriteFileTool } from '../tools/write-file.js';

import { AssistantMessage } from './components/AssistantMessage.js';
import { InputBar } from './components/InputBar.js';
import { StatusIndicator, type ThinkingStatus } from './components/StatusIndicator.js';
import { UserMessage } from './components/UserMessage.js';
import { WelcomeScreen } from './components/WelcomeScreen.js';
import { ToolBlock, formatArgs, type ToolBlockInfo } from './ToolBlock.js';
import { theme } from './theme.js';

import {
  SPINNER_VERBS,
  TURN_COMPLETION_VERBS,
} from './constants/spinner.js';

/** App 组件属性 */
export interface AppProps {
  /** 对话 Provider 实例 */
  provider: Provider;
  /** 当前模型名称 */
  modelName: string;
  /** 当前 Provider 名称 */
  providerName: string;
  /** 应用版本号（运行时从 package.json 读取） */
  version: string;
}

/** 思考显示时长常量（research.md §5） */
const THINKING_MIN_DISPLAY_MS = 2000;

/** 默认系统提示 */
const DEFAULT_SYSTEM_PROMPT =
  'You are smcode, a helpful coding agent. You can read, write, and edit files, '
  + 'execute shell commands, find files by pattern (Glob), and search code content (Grep). '
  + 'Use these tools to help the user with their tasks.';

/** 应用版本（package.json 的 version，import 时由打包注入） */
const APP_VERSION = '0.0.0';

const INITIAL_TOKEN_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
};

/** 展示消息：用户文本 */
interface UserDisplayMessage {
  /** 消息种类 */
  kind: 'user';
  /** 文本内容 */
  content: string;
}

/** 展示消息：助手文本（含思考） */
interface AssistantDisplayMessage {
  /** 消息种类 */
  kind: 'assistant';
  /** 正文内容 */
  content: string;
  /** 思考过程 */
  thinking?: string;
  /** 是否仍在流式接收中 */
  streaming?: boolean;
}

/** 展示消息：工具行（loading / 结束态） */
interface ToolDisplayMessage {
  /** 消息种类 */
  kind: 'tool';
  /** 工具调用 ID（用于配对 tool_use 与 tool_result） */
  toolCallId: string;
  /** 工具行渲染信息 */
  toolBlock: ToolBlockInfo;
}

/** TUI 展示消息联合类型（与 session 历史分离，不污染模型上下文） */
type DisplayMessage = UserDisplayMessage | AssistantDisplayMessage | ToolDisplayMessage;

/**
 * 从动词池随机选取一个
 * @returns 进行式动词
 */
function sampleVerb(): string {
  const verbs = SPINNER_VERBS;
  return verbs[Math.floor(Math.random() * verbs.length)] ?? 'Thinking';
}

/**
 * 从完成式动词池随机选取一个
 * @returns 完成式动词
 */
function sampleCompletionVerb(): string {
  const verbs = TURN_COMPLETION_VERBS;
  return verbs[Math.floor(Math.random() * verbs.length)] ?? 'Worked';
}

/**
 * 创建一个注册了全部 6 个工具的注册中心
 * @returns ToolRegistry 实例
 */
function createToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(new ReadFileTool());
  registry.register(new WriteFileTool());
  registry.register(new EditFileTool());
  registry.register(new BashTool());
  registry.register(new GlobTool());
  registry.register(new GrepTool());
  return registry;
}

/**
 * TUI 主应用
 * @param props - 组件属性
 * @returns React 元素
 */
export function App({
  provider,
  modelName,
  providerName,
  version,
}: AppProps): React.JSX.Element {
  const { exit } = useApp();
  const terminalSize = useContext(TerminalSizeContext);
  const columns = terminalSize.columns;

  // 展示消息列表（含工具行，与 session 历史分离）
  const [displayMessages, setDisplayMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [tokenUsage, setTokenUsage] = useState(INITIAL_TOKEN_USAGE);

  // 会话历史（喂给 Agent / 模型），用 ref 持有避免重渲染
  const sessionRef = useRef<ConversationSession>(new ConversationSession(DEFAULT_SYSTEM_PROMPT));
  // 工具注册中心（一次性创建）
  const registry = useMemo(() => createToolRegistry(), []);

  // 思考展开状态：键为助手展示消息在 displayMessages 中的索引
  const [thinkingExpanded, setThinkingExpanded] = useState<Record<number, boolean>>({});

  // 处理中状态相关（轮次级低频状态）
  const [statusVerb, setStatusVerb] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [thinkingStatus, setThinkingStatus] = useState<ThinkingStatus>(null);
  const [completionText, setCompletionText] = useState<string | undefined>(undefined);

  // 流式信号：每收到 content chunk 置为 true，驱动 StatusIndicator 复位卡顿
  const [streamingSignal, setStreamingSignal] = useState(false);

  // 计时器引用
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 思考开始时间与阶段记录
  const thinkingStartRef = useRef<number>(0);
  const turnStartRef = useRef<number>(0);
  // 本轮当前正在接收的助手展示消息索引（流式追加目标）
  const currentAssistantIndexRef = useRef<number>(-1);

  /**
   * 清理计时器
   */
  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /**
   * 切换最近一条助手消息的思考展开状态
   */
  const toggleLastThinking = useCallback((): void => {
    // 找到最后一条带思考内容的助手展示消息
    let lastAssistantIndex = -1;
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      const msg = displayMessages[i];
      if (msg.kind === 'assistant' && msg.thinking) {
        lastAssistantIndex = i;
        break;
      }
    }
    if (lastAssistantIndex === -1) {
      return;
    }
    const targetIndex = lastAssistantIndex;
    setThinkingExpanded((prev) => ({
      ...prev,
      [targetIndex]: !prev[targetIndex],
    }));
  }, [displayMessages]);

  /**
   * 发送用户消息并通过 Agent 流式接收回复（含工具调用）
   * @param text - 用户输入文本
   */
  const sendMessage = useCallback(
    async (text: string): Promise<void> => {
      const trimmed = text.trim();
      if (!trimmed || loading) {
        return;
      }

      // 重置轮次状态
      setStatusVerb(sampleVerb());
      setElapsedSeconds(0);
      setThinkingStatus(null);
      setCompletionText(undefined);
      setStreamingSignal(false);
      turnStartRef.current = Date.now();

      // 用户消息进 session 与展示
      sessionRef.current.addUserMessage(trimmed);
      setDisplayMessages((prev) => [...prev, { kind: 'user', content: trimmed }]);
      setInput('');
      setLoading(true);

      // 追加一条空的 loading 助手消息作为流式接收目标
      const assistantIndex = displayMessages.length + 1;
      currentAssistantIndexRef.current = assistantIndex;
      setDisplayMessages((prev) => [
        ...prev,
        { kind: 'assistant', content: '', thinking: '', streaming: true },
      ]);

      // 启动每秒计时器
      clearTimer();
      timerRef.current = setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - turnStartRef.current) / 1000));
      }, 1000);

      let sawThinking = false;
      // 本地标记当前是否仍处于 thinking 阶段（避免闭包内读到过期的 state）
      let currentlyThinking = false;

      try {
        const agent = new Agent({
          provider,
          registry,
          session: sessionRef.current,
          workDir: process.cwd(),
        });

        for await (const ev of agent.run()) {
          switch (ev.type) {
            case 'thinking_text':
              // 思考状态机：进入 thinking
              if (!sawThinking) {
                sawThinking = true;
                thinkingStartRef.current = Date.now();
                setThinkingStatus('thinking');
                currentlyThinking = true;
              }
              setStreamingSignal(true);
              setDisplayMessages((prev) =>
                prev.map((msg, i) => {
                  if (i !== currentAssistantIndexRef.current || msg.kind !== 'assistant') {
                    return msg;
                  }
                  return { ...msg, thinking: (msg.thinking ?? '') + ev.text };
                }),
              );
              break;

            case 'stream_text':
              // 离开思考：若曾思考，计算时长，至少显示 2 秒
              if (currentlyThinking) {
                currentlyThinking = false;
                const duration = Date.now() - thinkingStartRef.current;
                const minDuration = Math.max(duration, THINKING_MIN_DISPLAY_MS);
                setThinkingStatus(minDuration);
              }
              setStreamingSignal(true);
              setDisplayMessages((prev) =>
                prev.map((msg, i) => {
                  if (i !== currentAssistantIndexRef.current || msg.kind !== 'assistant') {
                    return msg;
                  }
                  return { ...msg, content: msg.content + ev.text };
                }),
              );
              break;

            case 'tool_use':
              // 工具调用：插入一条 loading 工具行
              setDisplayMessages((prev) => [
                ...prev,
                {
                  kind: 'tool',
                  toolCallId: ev.toolCall.id,
                  toolBlock: {
                    toolName: ev.toolCall.name,
                    argsSummary: formatArgs(ev.toolCall.arguments),
                    loading: true,
                  },
                },
              ]);
              break;

            case 'tool_result':
              // 工具结果：按 toolCallId 找回对应工具行，更新为结束态
              setDisplayMessages((prev) =>
                prev.map((msg) => {
                  if (msg.kind !== 'tool' || msg.toolCallId !== ev.toolCallId) {
                    return msg;
                  }
                  return {
                    ...msg,
                    toolBlock: {
                      ...msg.toolBlock,
                      output: ev.result.output,
                      isError: ev.result.isError,
                      elapsed: ev.elapsed,
                      loading: false,
                    },
                  };
                }),
              );
              break;

            case 'usage':
              setTokenUsage((previous) => ({
                promptTokens: previous.promptTokens + ev.usage.promptTokens,
                completionTokens: previous.completionTokens + ev.usage.completionTokens,
                totalTokens: previous.totalTokens + ev.usage.totalTokens,
              }));
              break;

            case 'error':
              setDisplayMessages((prev) =>
                prev.map((msg, i) => {
                  if (i !== currentAssistantIndexRef.current || msg.kind !== 'assistant') {
                    return msg;
                  }
                  return {
                    ...msg,
                    content: msg.content + `\n请求失败: ${ev.error.message}`,
                  };
                }),
              );
              break;

            case 'turn_complete':
              break;

            default:
              break;
          }

          // 让出事件循环，确保每个事件都能被渲染到终端
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setDisplayMessages((prev) =>
          prev.map((msg, i) => {
            if (i !== currentAssistantIndexRef.current || msg.kind !== 'assistant') {
              return msg;
            }
            return { ...msg, content: msg.content + `\n请求失败: ${message}` };
          }),
        );
      } finally {
        clearTimer();
        // 切换为完成式（如 Brewed for 7s）
        const totalSeconds = Math.max(
          1,
          Math.floor((Date.now() - turnStartRef.current) / 1000),
        );
        setCompletionText(`${sampleCompletionVerb()} for ${totalSeconds}s`);
        setThinkingStatus(null);

        // 结束当前助手消息的流式态
        setDisplayMessages((prev) =>
          prev.map((msg, i) => {
            if (i !== currentAssistantIndexRef.current || msg.kind !== 'assistant') {
              return msg;
            }
            return { ...msg, streaming: false };
          }),
        );
        setLoading(false);
      }
    },
    [provider, loading, displayMessages.length, registry, clearTimer],
  );

  useInput((inputKey, key) => {
    if (key.ctrl && inputKey === 'c') {
      exit();
      return;
    }

    // ctrl+o：切换最近一条助手消息的思考展开状态
    if (key.ctrl && inputKey === 'o') {
      toggleLastThinking();
      return;
    }

    if (key.return) {
      if (input.trim() && !loading) {
        void sendMessage(input);
      }
      return;
    }

    if (key.backspace || key.delete) {
      setInput((previous) => previous.slice(0, -1));
      return;
    }

    if (inputKey && !key.ctrl && !key.meta && !key.return) {
      setInput((previous) => previous + inputKey);
    }
  });

  // 退出时清理计时器
  useEffect(() => {
    return () => clearTimer();
  }, [clearTimer]);

  const cwd = process.cwd();
  const resolvedVersion = version || APP_VERSION;

  return (
    <Box flexDirection="column" height="100%" padding={1}>
      {/* 顶部常驻欢迎主卡（无边框外层，圆角边框在 WelcomeScreen 内部） */}
      <WelcomeScreen
        version={resolvedVersion}
        modelName={modelName}
        providerName={providerName}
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
                    expanded={thinkingExpanded[index] ?? false}
                    onToggleThinking={toggleLastThinking}
                    streaming={msg.streaming}
                    completionText={
                      !msg.streaming && isLastAssistant && completionText
                        ? completionText
                        : undefined
                    }
                  />
                );
              })}

              {/* 处理中动态提示行（加载时显示） */}
              {loading && (
                <StatusIndicator
                  verb={statusVerb}
                  elapsedSeconds={elapsedSeconds}
                  tokenCount={tokenUsage.totalTokens}
                  thinkingStatus={thinkingStatus}
                  isStreaming={streamingSignal}
                  columns={columns}
                  elapsedMs={Date.now() - turnStartRef.current}
                />
              )}
            </Box>
          )}
        </ScrollBox>
      </Box>

      {/* 底部输入框 */}
      <InputBar
        value={input}
        disabled={loading}
        shortcutHint={loading ? 'esc to interrupt' : '? for shortcuts'}
      />
    </Box>
  );
}
