/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useTurnProgress.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: 轮次计时与思考状态机 Hook（F1.6）
 *
 *              承载轮次级低频状态：计时器、思考阶段时长、完成式文案、
 *              迭代轮次、流式信号。由 useAgentRunner 在循环开始/结束、
 *              事件到达时调用对应方法驱动状态变迁。
 * ======================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { THINKING_MIN_DISPLAY_MS } from '../constants/timing.js';
import {
  SPINNER_VERBS,
  TURN_COMPLETION_VERBS,
} from '../constants/spinner.js';
import type { ThinkingStatus } from '../components/StatusIndicator.js';

/**
 * 从动词池随机选取一个进行式动词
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

/** useTurnProgress 对外暴露的能力集 */
export interface TurnProgressApi {
  /** 是否正在运行 */
  readonly loading: boolean;
  /** 已耗时（秒） */
  readonly elapsedSeconds: number;
  /** 当前动作动词（如 "Cogitating"） */
  readonly statusVerb: string;
  /** 思考状态机：thinking / 思考时长(ms) / null */
  readonly thinkingStatus: ThinkingStatus;
  /** 完成式文案（循环结束后展示，如 "Brewed for 7s"） */
  readonly completionText: string | undefined;
  /** 当前 ReAct 循环迭代轮次 */
  readonly iteration: number;
  /** 流式信号：每收到 chunk 置 true，驱动 StatusIndicator 复位卡顿 */
  readonly streamingSignal: boolean;
  /** 本轮起始时间戳（ms） */
  readonly turnStartMs: number;
  /** 循环开始：重置状态、启动计时器 */
  beginTurn(): void;
  /** 进入思考阶段（首次到达 thinking chunk 时调） */
  enterThinking(): void;
  /** 离开思考阶段（首次到达 content chunk 时调，计算时长至少 2s） */
  leaveThinking(): void;
  /** 标记收到流式 chunk（复位卡顿） */
  pulseStreaming(): void;
  /** 一轮迭代完成（iteration+1） */
  onTurnComplete(): void;
  /** 整个循环正常结束（收尾完成式文案、清计时器） */
  endTurn(): void;
  /** 循环被中断结束（与 endTurn 状态变更相同，独立方法便于可读） */
  endTurnInterrupted(): void;
}

/**
 * 轮次计时与思考状态机 Hook
 * @returns 轮次进度能力集
 */
export function useTurnProgress(): TurnProgressApi {
  const [loading, setLoading] = useState<boolean>(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [statusVerb, setStatusVerb] = useState<string>('');
  const [thinkingStatus, setThinkingStatus] = useState<ThinkingStatus>(null);
  const [completionText, setCompletionText] = useState<string | undefined>(
    undefined,
  );
  const [iteration, setIteration] = useState<number>(0);
  const [streamingSignal, setStreamingSignal] = useState<boolean>(false);

  // 计时器引用
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 思考开始时间戳
  const thinkingStartRef = useRef<number>(0);
  // 本轮起始时间戳
  const turnStartRef = useRef<number>(0);
  // 思考状态机的闭包安全标记（避免闭包内读到过期 state）
  const sawThinkingRef = useRef<boolean>(false);
  const currentlyThinkingRef = useRef<boolean>(false);

  /** 清理计时器 */
  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // 卸载时清理计时器，避免泄漏
  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  /** 循环开始：重置状态、启动计时器 */
  const beginTurn = useCallback((): void => {
    setStatusVerb(sampleVerb());
    setElapsedSeconds(0);
    setThinkingStatus(null);
    setCompletionText(undefined);
    setStreamingSignal(false);
    setIteration(0);
    sawThinkingRef.current = false;
    currentlyThinkingRef.current = false;
    turnStartRef.current = Date.now();
    clearTimer();
    timerRef.current = setInterval(() => {
      setElapsedSeconds(
        Math.floor((Date.now() - turnStartRef.current) / 1000),
      );
    }, 1000);
    setLoading(true);
  }, [clearTimer]);

  /** 进入思考阶段（首次到达 thinking chunk 时调） */
  const enterThinking = useCallback((): void => {
    if (!sawThinkingRef.current) {
      sawThinkingRef.current = true;
      thinkingStartRef.current = Date.now();
      setThinkingStatus('thinking');
      currentlyThinkingRef.current = true;
    }
  }, []);

  /** 离开思考阶段（首次到达 content chunk 时调，至少展示 2s） */
  const leaveThinking = useCallback((): void => {
    if (!currentlyThinkingRef.current) {
      return;
    }
    currentlyThinkingRef.current = false;
    const duration = Date.now() - thinkingStartRef.current;
    const minDuration = Math.max(duration, THINKING_MIN_DISPLAY_MS);
    setThinkingStatus(minDuration);
  }, []);

  /** 标记收到流式 chunk（复位卡顿） */
  const pulseStreaming = useCallback((): void => {
    setStreamingSignal(true);
  }, []);

  /** 一轮迭代完成（iteration+1） */
  const onTurnComplete = useCallback((): void => {
    setIteration((i) => i + 1);
  }, []);

  /** 整个循环正常结束（收尾完成式文案、清计时器） */
  const endTurn = useCallback((): void => {
    clearTimer();
    const totalSeconds = Math.max(
      1,
      Math.floor((Date.now() - turnStartRef.current) / 1000),
    );
    setCompletionText(`${sampleCompletionVerb()} for ${totalSeconds}s`);
    setThinkingStatus(null);
    setIteration(0);
    setLoading(false);
  }, [clearTimer]);

  /** 循环被中断结束（状态变更与 endTurn 一致，独立方法便于可读） */
  const endTurnInterrupted = useCallback((): void => {
    clearTimer();
    setThinkingStatus(null);
    setIteration(0);
    setLoading(false);
  }, [clearTimer]);

  const api: TurnProgressApi = {
    loading,
    elapsedSeconds,
    statusVerb,
    thinkingStatus,
    completionText,
    iteration,
    streamingSignal,
    get turnStartMs(): number {
      return turnStartRef.current;
    },
    beginTurn,
    enterThinking,
    leaveThinking,
    pulseStreaming,
    onTurnComplete,
    endTurn,
    endTurnInterrupted,
  };
  return api;
}
