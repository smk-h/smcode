/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : agent/agent.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: Agent 单轮闭环编排——stream → 工具执行 → 回灌 → 续答 → 收口
 * ======================================================
 */

import type { ConversationSession } from '../conversation/session.js';
import type { ToolResultBlock } from '../conversation/types.js';
import type { Provider, ToolCall } from '../provider/types.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ToolContext } from '../tools/types.js';
import type { AgentEvent } from './events.js';
import { StreamingExecutor } from './streaming-executor.js';

/** Agent 构造配置 */
export interface AgentConfig {
  /** Provider 实例（协议适配层） */
  provider: Provider;
  /** 工具注册中心 */
  registry: ToolRegistry;
  /** 会话历史管理 */
  session: ConversationSession;
  /** 工作目录（工具执行 cwd 基准） */
  workDir: string;
  /** 可选的取消信号 */
  abortSignal?: AbortSignal;
}

/**
 * 对话 Agent
 *
 * 编排单轮闭环：第一轮 stream 收集工具调用 → 执行工具 → 回灌 →
 * 第二轮 stream 续答（即使模型又请求工具也不再执行，单轮收口）。
 * 产物为 AsyncGenerator<AgentEvent>，供 TUI 用 for await 直接消费。
 */
export class Agent {
  private readonly _provider: Provider;
  private readonly _registry: ToolRegistry;
  private readonly _session: ConversationSession;
  private readonly _workDir: string;
  private readonly _abortSignal: AbortSignal | undefined;

  /**
   * @param config - Agent 配置
   */
  constructor(config: AgentConfig) {
    this._provider = config.provider;
    this._registry = config.registry;
    this._session = config.session;
    this._workDir = config.workDir;
    this._abortSignal = config.abortSignal;
  }

  /**
   * 运行单轮闭环，按事件驱动 UI
   *
   * 流程：
   * 1. 第一轮 stream：累计文本/思考/工具调用，结束后落库 assistant 消息
   * 2. 若无工具调用 → turn_complete 结束（纯文本答复）
   * 3. 若有工具调用 → 并发执行 → 回灌 → 续答（第二轮 stream）
   * 4. 续答阶段即使模型又请求工具也不执行（单轮收口）
   *
   * @yields AgentEvent
   */
  public async *run(): AsyncGenerator<AgentEvent> {
    const toolSchemas = this._registry.getToolsForOpenAI();

    try {
      // ---- 第一轮 stream ----
      let fullText = '';
      let thinking = '';
      const toolCalls: ToolCall[] = [];

      for await (const chunk of this._provider.stream(
        {
          messages: this._session.getMessagesForModel(),
          tools: toolSchemas,
        },
        this._abortSignal,
      )) {
        switch (chunk.type) {
          case 'content':
            if (chunk.delta) {
              fullText += chunk.delta;
              yield { type: 'stream_text', text: chunk.delta };
            }
            break;
          case 'thinking':
            if (chunk.delta) {
              thinking += chunk.delta;
              yield { type: 'thinking_text', text: chunk.delta };
            }
            break;
          case 'tool_call':
            if (chunk.toolCall) {
              toolCalls.push(chunk.toolCall);
              yield { type: 'tool_use', toolCall: chunk.toolCall };
            }
            break;
          case 'usage':
            if (chunk.usage) {
              yield { type: 'usage', usage: chunk.usage };
            }
            break;
          default:
            break;
        }
      }

      // 第一轮结果落库
      this._session.addAssistantFull(fullText, thinking, toolCalls);

      // 无工具调用：纯文本答复，本轮结束
      if (toolCalls.length === 0) {
        yield { type: 'turn_complete' };
        return;
      }

      // ---- 执行工具（F5）----
      const toolCtx: ToolContext = { workDir: this._workDir };
      const executor = new StreamingExecutor(this._registry, toolCtx);
      for (const tc of toolCalls) {
        executor.submit(tc);
      }
      const executed = await executor.collectResults();

      // 上抛每个工具结果 + 收集回灌块
      const toolResultBlocks: ToolResultBlock[] = [];
      for (const exec of executed) {
        yield {
          type: 'tool_result',
          toolCallId: exec.toolCall.id,
          toolName: exec.toolCall.name,
          result: exec.result,
          elapsed: exec.elapsed,
        };
        toolResultBlocks.push({
          toolCallId: exec.toolCall.id,
          content: exec.result.output,
          isError: exec.result.isError,
        });
      }

      // 工具结果回灌进会话历史（F6）
      this._session.addToolResults(toolResultBlocks);

      // ---- 续答（单轮闭环）：第二轮 stream ----
      let fullText2 = '';
      let thinking2 = '';

      for await (const chunk of this._provider.stream(
        {
          messages: this._session.getMessagesForModel(),
          tools: toolSchemas,
        },
        this._abortSignal,
      )) {
        switch (chunk.type) {
          case 'content':
            if (chunk.delta) {
              fullText2 += chunk.delta;
              yield { type: 'stream_text', text: chunk.delta };
            }
            break;
          case 'thinking':
            if (chunk.delta) {
              thinking2 += chunk.delta;
              yield { type: 'thinking_text', text: chunk.delta };
            }
            break;
          case 'tool_call':
            // 单轮收口：续答阶段即使模型又请求工具，本章也不再执行（丢弃）
            break;
          case 'usage':
            if (chunk.usage) {
              yield { type: 'usage', usage: chunk.usage };
            }
            break;
          default:
            break;
        }
      }

      // 续答结果落库（无新工具调用）
      this._session.addAssistantFull(fullText2, thinking2, []);

      yield { type: 'turn_complete' };
    } catch (error) {
      // N3 兜底：任何异常转成 error 事件，不中断进程
      const err = error instanceof Error ? error : new Error(String(error));
      yield { type: 'error', error: err };
    }
  }
}
