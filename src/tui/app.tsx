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
import { DebugLogger } from '../debug/logger.js';
import type { ProviderItemConfig } from '../config/types.js';
import { createProvider } from '../provider/factory.js';
import type { TokenUsage } from '../provider/types.js';
import { BashTool } from '../tools/bash.js';
import { EditFileTool } from '../tools/edit-file.js';
import { GlobTool } from '../tools/glob.js';
import { GrepTool } from '../tools/grep.js';
import { ReadFileTool } from '../tools/read-file.js';
import { ToolRegistry } from '../tools/registry.js';
import { WriteFileTool } from '../tools/write-file.js';

import { AssistantMessage } from './components/AssistantMessage.js';
import { InputBar } from './components/InputBar.js';
import { OverlayMenu, type MenuItem } from './components/OverlayMenu.js';
import { StatusIndicator, type ThinkingStatus } from './components/StatusIndicator.js';
import { UserMessage } from './components/UserMessage.js';
import { WelcomeScreen } from './components/WelcomeScreen.js';
import {
  generateCommandSuggestions,
  getCommands,
  parseSlashCommand,
} from '../commands/registry.js';
import type { CommandContext, CommandSuggestion, SlashCommand } from '../commands/types.js';
import { ToolBlock, formatArgs, type ToolBlockInfo } from './ToolBlock.js';
import { ICON_GUTTER_WIDTH } from './constants/figures.js';
import { theme } from './theme.js';

import {
  SPINNER_VERBS,
  TURN_COMPLETION_VERBS,
} from './constants/spinner.js';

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
export interface UserDisplayMessage {
  /** 消息种类 */
  kind: 'user';
  /** 文本内容 */
  content: string;
}

/** 展示消息：助手文本（含思考） */
export interface AssistantDisplayMessage {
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
export interface ToolDisplayMessage {
  /** 消息种类 */
  kind: 'tool';
  /** 工具调用 ID（用于配对 tool_use 与 tool_result） */
  toolCallId: string;
  /** 工具行渲染信息 */
  toolBlock: ToolBlockInfo;
}

/** TUI 展示消息联合类型（与 session 历史分离，不污染模型上下文） */
export type DisplayMessage = UserDisplayMessage | AssistantDisplayMessage | ToolDisplayMessage;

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
  initialProvider,
  allProviders,
  version,
  debug,
}: AppProps): React.JSX.Element {
  const { exit } = useApp();
  const terminalSize = useContext(TerminalSizeContext);
  const columns = terminalSize.columns;

  // ch07：provider/model 提升为可变 state，支持运行时切换
  const [providerConfig, setProviderConfig] = useState<ProviderItemConfig>(initialProvider);
  const [modelValue, setModelValue] = useState<string>(initialProvider.model);
  // ch07：OverlayMenu 菜单状态（null 表示无菜单打开）
  const [menuState, setMenuState] = useState<{
    type: 'providers' | 'models';
    items: MenuItem[];
  } | null>(null);

  // Provider 实例随 providerConfig/modelValue 变化自动重建（切换即重建）
  const provider = useMemo(
    () => createProvider({ ...providerConfig, model: modelValue }),
    [providerConfig, modelValue],
  );
  // 派生显示名（供 WelcomeScreen / commandContext / status 使用）
  const providerName = providerConfig.name;
  const modelName = modelValue;

  // 展示消息列表（含工具行，与 session 历史分离）
  const [displayMessages, setDisplayMessages] = useState<DisplayMessage[]>([]);
  // ch05：displayMessages 的 ref 镜像——异步事件循环中读取最新长度，避免闭包过期
  const displayMessagesRef = useRef(displayMessages);
  displayMessagesRef.current = displayMessages;
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [tokenUsage, setTokenUsage] = useState(INITIAL_TOKEN_USAGE);
  // ch05 新增：当前 ReAct 循环迭代轮次（turn_complete 事件驱动 +1）
  const [iteration, setIteration] = useState(0);
  // ch06 新增：斜杠命令菜单状态
  const [commandSuggestions, setCommandSuggestions] = useState<CommandSuggestion[]>([]);
  const [selectedSuggestion, setSelectedSuggestion] = useState(-1);

  // 会话历史（喂给 Agent / 模型），用 ref 持有避免重渲染
  const sessionRef = useRef<ConversationSession>(new ConversationSession(DEFAULT_SYSTEM_PROMPT));
  // 工具注册中心（一次性创建）
  const registry = useMemo(() => createToolRegistry(), []);

  // ch08：DEBUG 日志记录器（debug=false 时为 null，所有调用处 ?. 可选链零开销）
  // debug=true 时首次渲染即 startSession，创建 .smcode/log/YYYY-MM-DD-HHMMSS.md
  const logger = useMemo<DebugLogger | null>(() => {
    if (!debug) {
      return null;
    }
    const instance = new DebugLogger('.smcode/log');
    instance.startSession();
    return instance;
  }, [debug]);

  // 详情展开模式（对标 Claude Code 的 transcript/verbose 模式）：
  // false=折叠（默认），工具结果与思考正文都不展开，只显示标题行；
  // true=展开，所有工具结果正文与所有思考正文一并显示。ctrl+o 切换。
  const [verbose, setVerbose] = useState(false);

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
  // ch05 新增：本轮取消控制器——流式态 Esc/Ctrl+C 调 abort()，空闲态退出程序
  const abortRef = useRef<AbortController | null>(null);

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
   * 切换详情展开模式（对标 Claude Code 的 ctrl+o transcript）
   *
   * 单一全局开关：开 → 所有工具结果正文与所有思考正文一并显示；
   * 关 → 折叠，只显示工具标题行与思考提示行。
   */
  const toggleVerbose = useCallback((): void => {
    setVerbose((v) => !v);
  }, []);

  /**
   * 发送用户消息并通过 Agent 流式接收回复（含工具调用）
   *
   * logTitle 控制是否在 DEBUG 日志中写「用户输入的消息」标题：
   * - 'user'（默认）：普通文本消息走此路径，记录标题
   * - 'none'：prompt 类斜杠命令复用此函数，标题已在 executeCommand 写过，
   *   此处跳过避免双标题
   * @param text - 用户输入文本
   * @param logTitle - 日志标题策略
   */
  const sendMessage = useCallback(
    async (text: string, logTitle: 'user' | 'none' = 'user'): Promise<void> => {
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
      setIteration(0);
      turnStartRef.current = Date.now();
      // ch05：为本轮循环建取消控制器
      abortRef.current = new AbortController();

      // 用户消息进 session 与展示
      sessionRef.current.addUserMessage(trimmed);
      // ch08：DEBUG 日志记录用户消息标题（prompt 命令走 'none' 跳过，避免双标题）
      if (logTitle === 'user') {
        logger?.logUserMessage(trimmed);
      }
      setDisplayMessages((prev) => [...prev, { kind: 'user', content: trimmed }]);
      setInput('');
      setLoading(true);

      // ch05：不再预先创建固定 assistant 段。改为「按需建段」——每当
      // 需要写入 assistant 文本（thinking/stream_text/error）且当前无活跃
      // 段时，append 一条新 assistant 段，使多轮文本与工具行按真实发生顺序
      // 交错排列（preamble → 工具行 → 结果 → 下一轮 preamble …）。
      currentAssistantIndexRef.current = -1;

      // 启动每秒计时器
      clearTimer();
      timerRef.current = setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - turnStartRef.current) / 1000));
      }, 1000);

      let sawThinking = false;
      // 本地标记当前是否仍处于 thinking 阶段（避免闭包内读到过期的 state）
      let currentlyThinking = false;

      /**
       * 确保存在一个活跃的 assistant 段——若无则 append 一条新的
       *
       * 多轮循环中每轮的 preamble 都要落成独立段，且排在上一轮工具行之后；
       * 工具行 push 后会把 currentAssistantIndexRef 置 -1，下次写文本时
       * 触发新建段，保证顺序正确。
       */
      const ensureAssistantSegment = (): void => {
        if (currentAssistantIndexRef.current !== -1) {
          return;
        }
        const newIndex = displayMessagesRef.current.length;
        currentAssistantIndexRef.current = newIndex;
        setDisplayMessages((prev) => [
          ...prev,
          { kind: 'assistant', content: '', thinking: '', streaming: true },
        ]);
      };

      try {
        const agent = new Agent({
          provider,
          registry,
          session: sessionRef.current,
          workDir: process.cwd(),
          abortSignal: abortRef.current?.signal,
          logger: logger ?? undefined,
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
              ensureAssistantSegment();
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
              ensureAssistantSegment();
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
              // 工具调用：先把当前活跃段标记为已结束（streaming=false），再插入
              // loading 工具行——使下一段 assistant 文本新建在工具行之后，保证
              // 多轮 preamble → 工具行 → 结果 → 下一轮 preamble 的顺序正确。
              if (currentAssistantIndexRef.current !== -1) {
                const closedIndex = currentAssistantIndexRef.current;
                setDisplayMessages((prev) =>
                  prev.map((msg, i) => {
                    if (i !== closedIndex || msg.kind !== 'assistant') {
                      return msg;
                    }
                    return { ...msg, streaming: false };
                  }),
                );
                currentAssistantIndexRef.current = -1;
              }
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
              ensureAssistantSegment();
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
              // ch05：每轮迭代完成，轮次 +1（驱动动态区迭代进度展示）
              setIteration((i) => i + 1);
              break;

            case 'loop_complete':
              // ch05：整个 ReAct 循环结束，进入收尾（finally 块统一回空闲态）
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
        // ch05：循环结束，清空迭代轮次与取消控制器
        setIteration(0);
        abortRef.current = null;

        // 收尾：关闭所有 assistant 段的流式态，并剔除既无正文又无思考的空段
        // （「按需建段」机制下，模型直接请求工具而不说话的轮次会留下占位空段，
        //   不应展示——否则只剩一个孤零零的 ● 圆点）
        setDisplayMessages((prev) =>
          prev
            .map((msg) =>
              msg.kind === 'assistant' ? { ...msg, streaming: false } : msg,
            )
            .filter((msg) => {
              if (msg.kind !== 'assistant') {
                return true;
              }
              const hasContent = msg.content.trim().length > 0;
              const hasThinking = (msg.thinking ?? '').length > 0;
              return hasContent || hasThinking;
            }),
        );
        setLoading(false);
      }
    },
    [provider, loading, displayMessages.length, registry, clearTimer, logger],
  );

  // ─── ch06：斜杠命令菜单更新 ───

  /**
   * 输入变化时更新命令建议列表
   *
   * 非命令输入或已含参数时清空菜单；否则按 6 级匹配生成建议，默认选中第一项。
   * @param value - 当前输入框内容
   */
  const updateSuggestions = useCallback((value: string): void => {
    const suggestions = generateCommandSuggestions(value);
    setCommandSuggestions(suggestions);
    setSelectedSuggestion(suggestions.length > 0 ? 0 : -1);
  }, []);

  /**
   * 清空命令建议菜单与选中态
   */
  const clearSuggestions = useCallback((): void => {
    setCommandSuggestions([]);
    setSelectedSuggestion(-1);
  }, []);

  // ─── ch06：命令执行上下文（供本地命令 handler 使用） ───

  const commandContext: CommandContext = useMemo(
    () => ({
      clearDisplayMessages: () => {
        setDisplayMessages([]);
      },
      // /clear 用：重建 session（保留系统提示词），重置 token 与轮次
      resetSession: () => {
        sessionRef.current = new ConversationSession(DEFAULT_SYSTEM_PROMPT);
        setTokenUsage(INITIAL_TOKEN_USAGE);
        setIteration(0);
      },
      tokenUsage,
      providerName,
      modelName,
      iteration,
      commands: getCommands(),
    }),
    // sendMessage 不进依赖（本地命令内置 handler 不使用它，避免闭包重建）
    [tokenUsage, providerName, modelName, iteration],
  );

  /**
   * 执行一条斜杠命令
   *
   * 按 type 分发：
   * - local：调 handler（返回字符串则作为助手消息追加）
   * - prompt：把预设文本当用户消息发给模型
   * - menu：构造菜单条目并打开 OverlayMenu（不立即清空输入，菜单关闭时统一清空）
   * @param command - 命令对象
   * @param args - 命令参数（本章命令一律无参，保留以备扩展）
   */
  const executeCommand = useCallback(
    (command: SlashCommand, _args: string): void => {
      // ch08：DEBUG 日志记录斜杠命令事件（命令名作为原始输入标识）
      const rawInput = `/${command.name}`;

      // menu 类型：构造菜单条目并打开 OverlayMenu（保留 /xxx 输入文本）
      if (command.type === 'menu') {
        // ch08：记录 menu 命令事件（选中/取消在菜单回调里补记）
        logger?.logCommand(command.name, rawInput, 'menu');
        const items: MenuItem[] = command.menu === 'providers'
          ? allProviders.map((p) => ({
            key: p.name,
            label: p.name,
            description: `${p.protocol} · ${p.model}`,
          }))
          : (providerConfig.models ?? [
            { value: providerConfig.model, label: providerConfig.model },
          ]).map((m) => ({
            key: m.value,
            label: m.label,
            description: m.value,
          }));
        setMenuState({ type: command.menu, items });
        // 清掉命令建议菜单（避免与 OverlayMenu 叠加）
        clearSuggestions();
        return;
      }

      setInput('');
      clearSuggestions();

      if (command.type === 'local') {
        // ch08：记录 local 命令事件（无 API 请求）
        logger?.logCommand(command.name, rawInput, 'local');
        try {
          const result = command.handler(commandContext);
          // handler 返回字符串 → 作为助手消息追加到展示区
          if (typeof result === 'string') {
            setDisplayMessages((prev) => [
              ...prev,
              { kind: 'assistant', content: result },
            ]);
          }
        } catch (err) {
          // 本地命令出错：结构化错误消息，不崩溃
          const errMsg = err instanceof Error ? err.message : String(err);
          setDisplayMessages((prev) => [
            ...prev,
            { kind: 'assistant', content: `命令执行出错: ${errMsg}` },
          ]);
        }
        return;
      }

      // ch08：记录 prompt 命令事件，标题下含其触发的 API 请求
      logger?.logCommand(command.name, rawInput, 'prompt');
      // prompt 类型：把预设文本作为用户消息发给模型
      // 传 'none' 跳过「用户输入的消息」标题——命令标题已写过，避免双标题
      void sendMessage(command.prompt, 'none');
    },
    [commandContext, clearSuggestions, sendMessage, allProviders, providerConfig, logger],
  );

  /**
   * 应用命令补全（Tab 键）：补全输入为 /<命令名> （带尾随空格），不执行
   * @param suggestion - 选中的建议项
   */
  const applyCompletion = useCallback(
    (suggestion: CommandSuggestion): void => {
      const newInput = `/${suggestion.command.name} `;
      setInput(newInput);
      clearSuggestions();
    },
    [clearSuggestions],
  );

  // ─── ch07：OverlayMenu 菜单回调 ───

  /**
   * 菜单确认选中：按菜单类型切换 provider/model，追加系统提示并关闭菜单
   *
   * providers 切换：把 providerConfig 换为新 Provider，model 重置为该 Provider 的默认。
   * models 切换：仅切换 modelValue（Provider 实例由 useMemo 随之重建）。
   * @param item - 选中的菜单项
   */
  const handleMenuSelect = useCallback(
    (item: MenuItem): void => {
      let message = '';
      if (menuState?.type === 'providers') {
        const target = allProviders.find((p) => p.name === item.key);
        if (target) {
          setProviderConfig(target);
          // 切 Provider 时模型重置为该 Provider 的默认模型
          setModelValue(target.model);
          message = `已切换到 Provider: ${item.label}`;
        }
      } else if (menuState?.type === 'models') {
        setModelValue(item.key);
        message = `已切换到 Model: ${item.label}`;
      }
      if (message) {
        setDisplayMessages((prev) => [
          ...prev,
          { kind: 'assistant', content: message },
        ]);
      }
      // ch08：DEBUG 日志补记 menu 命令的选中项
      logger?.logMenuSelect(item.label);
      setMenuState(null);
      setInput('');
    },
    [menuState, allProviders, logger],
  );

  /**
   * 菜单取消（Esc/Ctrl+C）：关闭菜单，清空输入，不做任何切换
   */
  const handleMenuCancel = useCallback((): void => {
    // ch08：DEBUG 日志补记 menu 命令的取消
    logger?.logMenuCancel();
    setMenuState(null);
    setInput('');
  }, [logger]);

  useInput((inputKey, key) => {
    // ch07：OverlayMenu 打开时，所有按键交给 OverlayMenu 自己的 useInput 处理，
    // 外层不再重复消费（避免 ↑/↓/Enter/Esc 双重触发）
    if (menuState !== null) {
      return;
    }

    // ch05：Ctrl+C 区分流式态/空闲态——流式态中断本轮循环、不退出；空闲态退出程序
    if (key.ctrl && inputKey === 'c') {
      if (loading) {
        abortRef.current?.abort();
      } else {
        exit();
      }
      return;
    }

    // ch05：Esc 在流式态中断当前循环（与 Ctrl+C 同效），空闲态忽略
    if (key.escape && loading) {
      abortRef.current?.abort();
      return;
    }

    // ctrl+o：切换详情展开模式（所有工具结果 + 思考正文一并展开/折叠）
    if (key.ctrl && inputKey === 'o') {
      toggleVerbose();
      return;
    }

    // ─── ch06：斜杠命令菜单激活时的按键拦截 ───
    // 菜单存在（commandSuggestions 非空）时，以下按键服务于菜单导航/补全/关闭

    // Tab：用当前选中项（无选中则第一项）补全输入，不执行
    if (key.tab && commandSuggestions.length > 0) {
      const idx = selectedSuggestion === -1 ? 0 : selectedSuggestion;
      const suggestion = commandSuggestions[idx];
      if (suggestion) {
        applyCompletion(suggestion);
      }
      return;
    }

    // ↑：选中项上移，到顶循环到底
    if (key.upArrow && commandSuggestions.length > 0) {
      setSelectedSuggestion((prev) =>
        prev <= 0 ? commandSuggestions.length - 1 : prev - 1,
      );
      return;
    }

    // ↓：选中项下移，到底循环到顶
    if (key.downArrow && commandSuggestions.length > 0) {
      setSelectedSuggestion((prev) =>
        prev >= commandSuggestions.length - 1 ? 0 : prev + 1,
      );
      return;
    }

    // Esc（非 loading 态）：关闭菜单，回到普通输入
    if (key.escape && !loading && commandSuggestions.length > 0) {
      clearSuggestions();
      return;
    }

    // ─── Enter：命令执行优先，回退到普通发送 ───
    if (key.return) {
      if (!input.trim() || loading) {
        return;
      }

      // 菜单存在且有选中项 → 执行选中命令
      if (commandSuggestions.length > 0 && selectedSuggestion >= 0) {
        const suggestion = commandSuggestions[selectedSuggestion];
        if (suggestion) {
          executeCommand(suggestion.command, '');
          return;
        }
      }

      // 无菜单但输入以 / 开头 → 解析命令；命中则执行，未命中当普通文本发送
      if (input.startsWith('/')) {
        const parsed = parseSlashCommand(input);
        if (parsed) {
          executeCommand(parsed.command, parsed.args);
        } else {
          void sendMessage(input);
        }
        return;
      }

      // 普通文本
      void sendMessage(input);
      return;
    }

    // ─── Backspace：删除末位字符并刷新建议 ───
    if (key.backspace || key.delete) {
      setInput((previous) => {
        const newVal = previous.slice(0, -1);
        updateSuggestions(newVal);
        return newVal;
      });
      return;
    }

    // ─── 普通可见字符：追加并刷新建议 ───
    if (inputKey && !key.ctrl && !key.meta && !key.return) {
      setInput((previous) => {
        const newVal = previous + inputKey;
        updateSuggestions(newVal);
        return newVal;
      });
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
                    onToggleThinking={toggleVerbose}
                    streaming={msg.streaming}
                    completionText={
                      !msg.streaming && isLastAssistant && completionText
                        ? completionText
                        : undefined
                    }
                  />
                );
              })}

              {/* ch05：迭代轮次（多轮循环时显示，第 1 轮不显示避免噪音） */}
              {loading && iteration > 1 && (
                <Box flexDirection="row" width="100%">
                  <Box width={ICON_GUTTER_WIDTH} flexShrink={0} />
                  <Box flexGrow={1} paddingRight={1}>
                    <Text color={theme.dim}>↻ iteration {iteration}</Text>
                  </Box>
                </Box>
              )}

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

      {/* 底部输入区：输入框 + OverlayMenu 菜单（menuState 非空时叠在输入框下方） */}
      <Box flexDirection="column" flexShrink={0}>
        <InputBar
          value={input}
          disabled={loading}
          suggestions={commandSuggestions}
          selectedSuggestion={selectedSuggestion}
          shortcutHint={
            loading
              ? 'esc to interrupt'
              : verbose
                ? 'ctrl+o to collapse'
                : 'ctrl+o to expand'
          }
        />
        {/* ch07：/providers 或 /models 菜单（回车后弹出，对齐 Claude Code /model 视觉） */}
        {menuState !== null && (
          <OverlayMenu
            title={menuState.type === 'providers' ? '选择 Provider' : '选择 Model'}
            items={menuState.items}
            selectedKey={
              menuState.type === 'providers' ? providerConfig.name : modelValue
            }
            onSelect={handleMenuSelect}
            onCancel={handleMenuCancel}
          />
        )}
      </Box>
    </Box>
  );
}
