/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : agent/agent.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: Agent ReAct 循环编排——多轮 stream → 工具执行 → 回灌 → 直到模型不再请求工具
 * ======================================================
 */

import type { ConversationSession } from '../conversation/session.js';
import type { ToolResultBlock } from '../conversation/types.js';
import type { DebugLogger } from '../debug/logger.js';
import type { Provider, ToolCall } from '../provider/types.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ToolContext } from '../tools/types.js';
import type { AgentEvent } from './events.js';
import { StreamingExecutor, type ExecutedToolCall } from './streaming-executor.js';

/** 单条工具输出写入历史前的字符截断上限（兜底防上下文炸掉） */
const MAX_OUTPUT_CHARS = 10000;

/** 连续未知工具轮数阈值——达此值视为对幻觉工具空转，停止循环 */
const MAX_UNKNOWN_TOOL_RUNS = 3;

/** 截断时的追加提示 */
const TRUNCATE_HINT = '\n… (output truncated)';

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
  /** 可选的取消信号——流式态中断时由 TUI abort() */
  abortSignal?: AbortSignal;
  /** 迭代上限兜底（0 表示不限，默认 0） */
  maxIterations?: number;
  /** DEBUG 日志记录器（DEBUG=1 时注入，缺省为 undefined 零开销） */
  logger?: DebugLogger;
}

/**
 * 对话 Agent
 *
 * 编排 ReAct 多轮循环：每一轮带工具定义发起流式请求 → 收集本轮响应
 * （正文 / 思考 / 工具调用 / 用量） → 若模型请求了工具则保序分批执行并
 * 回灌进历史、进入下一轮；若模型给出无工具调用的纯文本，则该文本即最终
 * 答复，循环结束。多种停止条件（自然完成 / 迭代上限 / 用户取消 / 连续
 * 未知工具 / 流出错）均干净收尾，历史保持合法。产物为
 * AsyncGenerator<AgentEvent>，供 TUI 用 for await 直接消费。
 */
export class Agent {
  private readonly _provider: Provider;
  private readonly _registry: ToolRegistry;
  private readonly _session: ConversationSession;
  private readonly _workDir: string;
  private readonly _abortSignal: AbortSignal | undefined;
  private readonly _maxIterations: number;
  private readonly _logger: DebugLogger | undefined;

  /**
   * @param config - Agent 配置
   */
  constructor(config: AgentConfig) {
    this._provider = config.provider;
    this._registry = config.registry;
    this._session = config.session;
    this._workDir = config.workDir;
    this._abortSignal = config.abortSignal;
    this._maxIterations = config.maxIterations ?? 0;
    this._logger = config.logger;
  }

  /**
   * 运行 ReAct 多轮循环，按事件驱动 UI
   *
   * 流程（每轮迭代）：
   * 1. 迭代上限检查——触顶即提示并停
   * 2. 流式收集本轮响应（正文 / 思考 / 工具调用 / 用量）
   * 3. 取消检测——abortSignal.aborted 则把已收集文本写入历史、interrupted 退出
   * 4. 本轮 assistant 回合落库
   * 5. 无工具调用 → 自然完成（end_turn）
   * 6. 有工具调用 → 保序分批执行 → 结果回灌 → 连续未知工具检测 → 下一轮
   *
   * 流出错（非取消）转成 error 事件退出；程序不崩。
   *
   * @yields AgentEvent
   */
  public async *run(): AsyncGenerator<AgentEvent> {
    const toolSchemas = this._registry.getToolsForOpenAI();
    const toolCtx: ToolContext = { workDir: this._workDir };

    let iteration = 0;
    let consecutiveUnknown = 0;
    let looping = true;

    while (looping) {
      iteration++;

      // F2-2 迭代上限兜底
      if (this._maxIterations > 0 && iteration > this._maxIterations) {
        yield {
          type: 'error',
          error: new Error(`达到迭代上限 ${this._maxIterations}，已停止`),
        };
        return;
      }

      let fullText = '';
      let thinking = '';
      const toolCalls: ToolCall[] = [];

      // F4 流式收集本轮响应
      // 提取 messages 为变量：既喂给 Provider，又用于 DEBUG 日志的增量计算
      const messagesForModel = this._session.getMessagesForModel();

      // DEBUG 日志：记录本次请求的发送侧（含 messages 增量策略）
      // logBody 与 OpenAIProvider.stream 内部构造的 createParams 对应
      if (this._logger !== undefined) {
        const logBody: Record<string, unknown> = {
          model: this._provider.model,
          messages: messagesForModel,
          stream: true,
          stream_options: { include_usage: true },
        };
        if (toolSchemas.length > 0) {
          logBody.tools = toolSchemas;
        }
        this._logger.beginRequest(
          iteration,
          this._provider.baseUrl,
          this._provider.model,
          logBody,
          messagesForModel,
        );
      }

      try {
        for await (const chunk of this._provider.stream(
          {
            messages: messagesForModel,
            tools: toolSchemas,
          },
          this._abortSignal,
        )) {
          // DEBUG 日志：透传原始 chunk（按 SSE 帧去重后记录）
          if (chunk.raw !== undefined) {
            this._logger?.logChunk(chunk.raw);
          }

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
        // 流正常结束：写 chunk count 收尾
        this._logger?.endRequest();
      } catch (error) {
        // 取消路径：SDK fetch 抛 AbortError，检测 abortSignal.aborted
        if (this._abortSignal?.aborted) {
          // DEBUG 日志：标注中断（已到达的 chunk 仍已记录）
          this._logger?.endRequestInterrupted();
          // F6 取消时仍把已收集文本写入历史，避免悬空的工具调用
          if (fullText !== '') {
            this._session.addAssistantFull(fullText, '', []);
          }
          yield { type: 'loop_complete', stopReason: 'interrupted' };
          return;
        }
        // DEBUG 日志：非取消的流出错也收尾当前请求记录
        this._logger?.endRequest();
        // F2-5 流出错：转成 error 事件，不崩溃
        const err = error instanceof Error ? error : new Error(String(error));
        yield { type: 'error', error: err };
        return;
      }

      // 取消检测：流自然结束但用户已 abort（流未抛异常的边界）
      if (this._abortSignal?.aborted) {
        if (fullText !== '') {
          this._session.addAssistantFull(fullText, '', []);
        }
        yield { type: 'loop_complete', stopReason: 'interrupted' };
        return;
      }

      // F6 本轮 assistant 回合落库（含工具调用）
      this._session.addAssistantFull(fullText, thinking, toolCalls);

      // F2-1 自然完成：模型无工具调用，纯文本即最终答复
      if (toolCalls.length === 0) {
        looping = false;
        yield { type: 'loop_complete', stopReason: 'end_turn' };
        continue;
      }

      // F5 保序分批执行工具，收集 tool_result 事件
      const events = await this._executeTools(toolCalls, toolCtx);
      for (const ev of events) {
        yield ev;
      }

      // F2-4 连续未知工具检测：本轮全部未注册才递增，混入任一已注册即重置
      const allUnknown = toolCalls.every(
        (tc) => this._registry.get(tc.name) === undefined,
      );
      if (allUnknown) {
        consecutiveUnknown++;
      } else {
        consecutiveUnknown = 0;
      }
      if (consecutiveUnknown >= MAX_UNKNOWN_TOOL_RUNS) {
        yield { type: 'loop_complete', stopReason: 'unknown_tools' };
        return;
      }

      // F6 结果截断 + 回灌：多结果合并为一条 tool 角色消息
      const toolResultBlocks: ToolResultBlock[] = toolCalls.map((tc) => {
        const matched = events.find(
          (ev) => ev.type === 'tool_result' && ev.toolCallId === tc.id,
        );
        const result =
          matched !== undefined && matched.type === 'tool_result'
            ? matched.result
            : { output: 'Error: no result', isError: true };
        return {
          toolCallId: tc.id,
          content: this._truncateOutput(result.output),
          isError: result.isError,
        };
      });
      this._session.addToolResults(toolResultBlocks);

      // F7 取消检测（工具执行期间触发的取消）：工具结果已正常回灌，
      // 历史 assistant(tool_call) + tool(result) 配对合法；此时若用户已
      // abort，立即以 interrupted 退出，不再发起下一轮 stream。
      if (this._abortSignal?.aborted) {
        yield { type: 'loop_complete', stopReason: 'interrupted' };
        return;
      }

      // 本轮迭代完成，进入下一轮
      yield { type: 'turn_complete' };
    }
  }

  /**
   * 保序分批执行工具调用（F5）
   *
   * 按模型给出的顺序扫描 toolCalls：连续的只读（category='read'）调用
   * 合并为一个并发批用 Promise.all 并行执行；遇到写入（'write'）或命令
   * （'command'）调用则先冲掉已攒的只读批（保序），再串行跑这一个。
   * 未知工具按 'command' 串行处理（实际走 StreamingExecutor 的 unknown
   * 错误路径）。结果按原始调用顺序收集。
   *
   * @param toolCalls - 本轮请求的工具调用列表
   * @param toolCtx - 工具执行上下文
   * @returns tool_result 事件数组（按调用顺序）
   */
  private async _executeTools(
    toolCalls: ToolCall[],
    toolCtx: ToolContext,
  ): Promise<AgentEvent[]> {
    const events: AgentEvent[] = [];
    let readBatch: ToolCall[] = [];

    /**
     * 冲掉已攒的只读批：并发执行后按调用顺序产出 tool_result 事件
     */
    const flushReadBatch = async (): Promise<void> => {
      if (readBatch.length === 0) {
        return;
      }
      const executor = new StreamingExecutor(this._registry, toolCtx);
      for (const tc of readBatch) {
        executor.submit(tc);
      }
      const executed = await executor.collectResults({ parallel: true });
      for (const exec of executed) {
        events.push(this._toToolResultEvent(exec));
      }
      readBatch = [];
    };

    for (const tc of toolCalls) {
      const category = this._registry.get(tc.name)?.category ?? 'command';
      if (category === 'read') {
        // 攒连续只读，等遇到写入/命令或结尾时一起并发
        readBatch.push(tc);
      } else {
        // 写入/命令：先冲掉已攒的只读批（保序），再串行跑这一个
        await flushReadBatch();
        const executor = new StreamingExecutor(this._registry, toolCtx);
        executor.submit(tc);
        const [exec] = await executor.collectResults({ parallel: false });
        events.push(this._toToolResultEvent(exec));
      }
    }
    // 尾部只读批
    await flushReadBatch();

    return events;
  }

  /**
   * 把单条执行结果转成 tool_result 事件
   * @param exec - 执行结果（含 toolCall / result / elapsed）
   * @returns tool_result AgentEvent
   */
  private _toToolResultEvent(exec: ExecutedToolCall): AgentEvent {
    return {
      type: 'tool_result',
      toolCallId: exec.toolCall.id,
      toolName: exec.toolCall.name,
      result: exec.result,
      elapsed: exec.elapsed,
    };
  }

  /**
   * 对工具输出做字符级截断（N4 兜底）
   *
   * 工具内部已截行/截字符，但 bash 等可能产出未截过的大输出；
   * 写入历史前再做一层截断，超出上限追加截断提示。
   *
   * @param output - 原始输出
   * @returns 截断后的输出
   */
  private _truncateOutput(output: string): string {
    if (output.length <= MAX_OUTPUT_CHARS) {
      return output;
    }
    return output.slice(0, MAX_OUTPUT_CHARS) + TRUNCATE_HINT;
  }
}
