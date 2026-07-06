/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/agent/agent.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: Agent ReAct 循环单测——用 FakeProvider 验证多轮编排逻辑
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { Agent } from '../../src/agent/agent.js';
import type { AgentEvent } from '../../src/agent/events.js';
import { ConversationSession } from '../../src/conversation/session.js';
import type {
  ChatMessage,
  ChatStreamChunk,
  Provider,
  ToolCall,
} from '../../src/provider/types.js';
import { ReadFileTool } from '../../src/tools/read-file.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import type { Tool, ToolCategory, ToolContext, ToolResult } from '../../src/tools/types.js';
import { PermissionChecker } from '../../src/permissions/checker.js';

/**
 * 假 Provider：按预设脚本逐块产出，记录调用次数
 *
 * 每次 stream 调用消耗 scripts 中下一个脚本；调用次数可断言多轮循环。
 */
class FakeProvider implements Provider {
  public readonly protocol = 'openai';
  private _scripts: ChatStreamChunk[][];
  public callCount = 0;

  /**
   * @param scripts - 每次 stream 调用的脚本（脚本数组按顺序消耗）
   */
  constructor(scripts: ChatStreamChunk[][]) {
    this._scripts = scripts;
  }

  public async *stream(
    _request: { messages: ChatMessage[]; tools?: unknown[] },
  ): AsyncIterable<ChatStreamChunk> {
    const script = this._scripts[this.callCount] ?? [];
    this.callCount++;
    for (const chunk of script) {
      yield chunk;
    }
  }
}

/**
 * 收集 Agent 全部事件
 * @param agent - Agent 实例
 * @returns 事件数组
 */
async function collectEvents(agent: Agent): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const ev of agent.run()) {
    events.push(ev);
  }
  return events;
}

/**
 * 构造一个只注册了 ReadFile 的注册中心
 * @returns ToolRegistry 实例
 */
function createReadonlyRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(new ReadFileTool());
  return registry;
}

/** 工作目录（测试用） */
const WORK_DIR = process.cwd();

/**
 * ch15：权限判定器桩（共享实例，与 WORK_DIR 绑定）
 *
 * 既有 agent 测试默认走 default 模式：read 工具全 allow、不走 HITL，
 * 注入 checker 后既有行为不变。session 默认 default 模式。
 */
const checker = new PermissionChecker(WORK_DIR);

/** 毫秒级 sleep */
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 插桩工具：记录执行开始/结束时间戳，用于保序分批并发验证
 */
class TimedStubTool implements Tool {
  public readonly name: string;
  public readonly category: ToolCategory;
  public readonly timeline: Array<{ start: number; end: number }> = [];
  private readonly _delay: number;

  constructor(name: string, category: ToolCategory, delay = 50) {
    this.name = name;
    this.category = category;
    this._delay = delay;
  }

  public schema(): Record<string, unknown> {
    return { type: 'object', properties: {} };
  }

  public async execute(): Promise<ToolResult> {
    const start = Date.now();
    await sleep(this._delay);
    const end = Date.now();
    this.timeline.push({ start, end });
    return { output: `${this.name} done`, isError: false };
  }
}

describe('Agent ReAct 循环', () => {
  it('场景 B：纯文本答复——无工具调用时只调一次 stream，end_turn 结束', async () => {
    const provider = new FakeProvider([
      [
        { type: 'content', delta: '你好' },
        { type: 'content', delta: '世界' },
        {
          type: 'usage',
          usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
        },
      ],
    ]);
    const session = new ConversationSession();
    session.addUserMessage('hi');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
      checker,
    });

    const events = await collectEvents(agent);

    // 只调一次 stream（纯文本，无工具）
    expect(provider.callCount).toBe(1);
    // 循环以 end_turn 结束
    const loopEnd = events.find((e) => e.type === 'loop_complete') as
      | { type: 'loop_complete'; stopReason: string }
      | undefined;
    expect(loopEnd).toBeDefined();
    expect(loopEnd?.stopReason).toBe('end_turn');
    // 文本事件按序累计
    const texts = events
      .filter((e) => e.type === 'stream_text')
      .map((e) => (e as { type: 'stream_text'; text: string }).text);
    expect(texts.join('')).toBe('你好世界');
  });

  it('场景 A：多轮连环——两步工具后纯文本收尾，callCount===3', async () => {
    const provider = new FakeProvider([
      [
        // 第 1 轮：请求 ReadFile
        {
          type: 'tool_call',
          toolCall: {
            id: 'call_1',
            name: 'ReadFile',
            arguments: { file_path: 'README.md' },
          },
        },
        {
          type: 'usage',
          usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
        },
      ],
      [
        // 第 2 轮：请求 ReadFile（多轮，不再丢弃）
        {
          type: 'tool_call',
          toolCall: {
            id: 'call_2',
            name: 'ReadFile',
            arguments: { file_path: 'package.json' },
          },
        },
        {
          type: 'usage',
          usage: { promptTokens: 4, completionTokens: 5, totalTokens: 9 },
        },
      ],
      [
        // 第 3 轮：纯文本最终答复
        { type: 'content', delta: '两个文件都读完了' },
        {
          type: 'usage',
          usage: { promptTokens: 10, completionTokens: 11, totalTokens: 21 },
        },
      ],
    ]);
    const session = new ConversationSession();
    session.addUserMessage('读两个文件');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
      checker,
    });

    const events = await collectEvents(agent);

    // 调了三次 stream（两轮工具 + 一轮最终答复）
    expect(provider.callCount).toBe(3);
    // 两个 tool_use + 两个 tool_result + 两个 turn_complete（每轮工具后一个）
    const toolUses = events.filter((e) => e.type === 'tool_use');
    expect(toolUses.length).toBe(2);
    const toolResults = events.filter((e) => e.type === 'tool_result');
    expect(toolResults.length).toBe(2);
    const turnCompletes = events.filter((e) => e.type === 'turn_complete');
    expect(turnCompletes.length).toBe(2);
    // 最终答复文本
    const texts = events
      .filter((e) => e.type === 'stream_text')
      .map((e) => (e as { type: 'stream_text'; text: string }).text);
    expect(texts.join('')).toBe('两个文件都读完了');
    // end_turn 结束
    const loopEnd = events.find((e) => e.type === 'loop_complete') as
      | { type: 'loop_complete'; stopReason: string }
      | undefined;
    expect(loopEnd?.stopReason).toBe('end_turn');
  });

  it('场景 C：迭代上限兜底——恒返工具调用时第 N 轮后停止', async () => {
    // fakeProvider 恒返工具调用（每轮脚本相同），用 5 个脚本即可触顶
    const loopingScript: ChatStreamChunk[] = [
      {
        type: 'tool_call',
        toolCall: {
          id: 'c',
          name: 'ReadFile',
          arguments: { file_path: 'README.md' },
        },
      },
    ];
    const provider = new FakeProvider([
      loopingScript,
      loopingScript,
      loopingScript,
      loopingScript,
      loopingScript,
      loopingScript,
    ]);
    const session = new ConversationSession();
    session.addUserMessage('无限循环');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
      checker,
      maxIterations: 5,
    });

    const events = await collectEvents(agent);

    // 第 6 轮（iteration=6 > 5）触顶，产出 error
    const errorEvent = events.find((e) => e.type === 'error') as
      | { type: 'error'; error: Error }
      | undefined;
    expect(errorEvent).toBeDefined();
    expect(errorEvent?.error.message).toContain('迭代上限');
    // 恰好调用 5 次（第 6 轮未发起 stream 即在上限检查处停）
    expect(provider.callCount).toBe(5);
  });

  it('场景 D-1：连续未知工具 3 轮后停止', async () => {
    const unknownScript: ChatStreamChunk[] = [
      {
        type: 'tool_call',
        toolCall: { id: 'u', name: 'NotARealTool', arguments: {} },
      },
    ];
    const provider = new FakeProvider([
      unknownScript,
      unknownScript,
      unknownScript,
      unknownScript,
    ]);
    const session = new ConversationSession();
    session.addUserMessage('调幻觉工具');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
      checker,
    });

    const events = await collectEvents(agent);

    // 连续 3 轮全未知 → unknown_tools 停止
    const loopEnd = events.find((e) => e.type === 'loop_complete') as
      | { type: 'loop_complete'; stopReason: string }
      | undefined;
    expect(loopEnd?.stopReason).toBe('unknown_tools');
    expect(provider.callCount).toBe(3);
  });

  it('场景 D-2：混入已注册工具则计数重置，不提前停', async () => {
    const provider = new FakeProvider([
      // 第 1 轮：未知
      [
        {
          type: 'tool_call',
          toolCall: { id: 'u1', name: 'NotARealTool', arguments: {} },
        },
      ],
      // 第 2 轮：未知（计数=2）
      [
        {
          type: 'tool_call',
          toolCall: { id: 'u2', name: 'NotARealTool', arguments: {} },
        },
      ],
      // 第 3 轮：混入已注册 ReadFile → 计数重置为 0
      [
        {
          type: 'tool_call',
          toolCall: {
            id: 'r1',
            name: 'ReadFile',
            arguments: { file_path: 'README.md' },
          },
        },
      ],
      // 第 4 轮：未知（计数=1）
      [
        {
          type: 'tool_call',
          toolCall: { id: 'u3', name: 'NotARealTool', arguments: {} },
        },
      ],
      // 第 5 轮：未知（计数=2）
      [
        {
          type: 'tool_call',
          toolCall: { id: 'u4', name: 'NotARealTool', arguments: {} },
        },
      ],
      // 第 6 轮：未知（计数=3）→ 停
      [
        {
          type: 'tool_call',
          toolCall: { id: 'u5', name: 'NotARealTool', arguments: {} },
        },
      ],
    ]);
    const session = new ConversationSession();
    session.addUserMessage('混入已注册');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
      checker,
    });

    const events = await collectEvents(agent);

    // 因第 3 轮重置，需到第 6 轮才累计到 3 → 调用 6 次
    expect(provider.callCount).toBe(6);
    const loopEnd = events.find((e) => e.type === 'loop_complete') as
      | { type: 'loop_complete'; stopReason: string }
      | undefined;
    expect(loopEnd?.stopReason).toBe('unknown_tools');
  });

  it('场景 E：保序分批——连续只读并发、写入串行、保持相对顺序', async () => {
    const slowReadA = new TimedStubTool('SlowReadA', 'read', 80);
    const slowReadB = new TimedStubTool('SlowReadB', 'read', 80);
    const slowWrite = new TimedStubTool('SlowWrite', 'write', 80);
    const registry = new ToolRegistry();
    registry.register(slowReadA);
    registry.register(slowReadB);
    registry.register(slowWrite);

    const provider = new FakeProvider([
      [
        // 一轮返回 [SlowReadA, SlowReadB, SlowWrite]
        { type: 'tool_call', toolCall: { id: 'a', name: 'SlowReadA', arguments: {} } },
        { type: 'tool_call', toolCall: { id: 'b', name: 'SlowReadB', arguments: {} } },
        { type: 'tool_call', toolCall: { id: 'w', name: 'SlowWrite', arguments: {} } },
      ],
      // 第 2 轮：纯文本收尾
      [{ type: 'content', delta: 'done' }],
    ]);
    const session = new ConversationSession();
    // ch15：bypassPermissions 让 write 工具直接执行（保留 ch04 既有保序语义）
    session.setPermissionMode('bypassPermissions');
    session.addUserMessage('分批测试');
    const agent = new Agent({
      provider,
      registry,
      session,
      workDir: WORK_DIR,
      checker,
    });

    const events = await collectEvents(agent);

    // 两个只读时间窗应重叠（并发）
    const a = slowReadA.timeline[0];
    const b = slowReadB.timeline[0];
    const readsOverlap = a.start < b.end && b.start < a.end;
    expect(readsOverlap).toBe(true);
    // 写入的开始应晚于两个只读的结束（串行，且在只读批之后）
    const w = slowWrite.timeline[0];
    expect(w.start).toBeGreaterThanOrEqual(Math.max(a.end, b.end));
    // tool_result 顺序匹配调用序 a → b → w
    const toolResults = events.filter((e) => e.type === 'tool_result') as Array<{
      type: 'tool_result';
      toolCallId: string;
    }>;
    expect(toolResults.map((r) => r.toolCallId)).toEqual(['a', 'b', 'w']);
  });

  it('场景 F：用户取消——abort 后 interrupted 退出、历史保持合法', async () => {
    // 用一个会阻塞的工具模拟取消时机
    const blockingTool: Tool = {
      name: 'BlockTool',
      category: 'command',
      description: 'blocks for a while',
      schema: () => ({ type: 'object', properties: {} }),
      execute: () => sleep(1000).then(() => ({
        output: 'should not reach',
        isError: false,
      })),
    };
    const registry = new ToolRegistry();
    registry.register(blockingTool);

    const provider = new FakeProvider([
      [
        { type: 'content', delta: '开始处理' },
        {
          type: 'tool_call',
          toolCall: { id: 'blk', name: 'BlockTool', arguments: {} },
        },
      ],
    ]);
    const session = new ConversationSession();
    // ch15：bypassPermissions 让 command 工具直接执行（保留 ch04 既有取消语义）
    session.setPermissionMode('bypassPermissions');
    session.addUserMessage('可取消任务');
    const controller = new AbortController();
    const agent = new Agent({
      provider,
      registry,
      session,
      workDir: WORK_DIR,
      checker,
      abortSignal: controller.signal,
    });

    // 100ms 后触发取消（工具还在 sleep）
    setTimeout(() => controller.abort(), 100);

    const events = await collectEvents(agent);

    // 循环以 interrupted 结束（取消发生在工具执行期间，工具结果已回灌）
    const loopEnd = events.find((e) => e.type === 'loop_complete') as
      | { type: 'loop_complete'; stopReason: string }
      | undefined;
    expect(loopEnd?.stopReason).toBe('interrupted');
    // 历史配对合法：assistant(含 tool_call) 后跟 tool(结果)，无悬空 tool_call
    const msgs = session.getMessages();
    const last = msgs[msgs.length - 1];
    expect(last?.role).toBe('tool');
    // 上一条应是带 toolCalls 的 assistant，与 tool 结果配对
    const prev = msgs[msgs.length - 2];
    expect(prev?.role).toBe('assistant');
    expect(prev?.toolCalls?.length ?? 0).toBeGreaterThan(0);
  });

  it('场景 G：流出错——stream throw 时产出 error 事件、程序不崩', async () => {
    // 自定义 Provider：第一次 stream 内 throw
    const throwingProvider: Provider = {
      protocol: 'openai',
      async *stream(): AsyncIterable<ChatStreamChunk> {
        yield { type: 'content', delta: '部分' };
        throw new Error('network down');
      },
    };
    const session = new ConversationSession();
    session.addUserMessage('触发错误');
    const agent = new Agent({
      provider: throwingProvider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
      checker,
    });

    const events = await collectEvents(agent);

    // 收到 error 事件，程序未崩
    const errorEvent = events.find((e) => e.type === 'error') as
      | { type: 'error'; error: Error }
      | undefined;
    expect(errorEvent).toBeDefined();
    expect(errorEvent?.error.message).toBe('network down');
    // generator 已结束（无 loop_complete，因 error 直接 return）
    const loopEnd = events.find((e) => e.type === 'loop_complete');
    expect(loopEnd).toBeUndefined();
  });

  it('场景 ch04 兼容：未知工具名返回结构化错误，循环继续到最终答复', async () => {
    const provider = new FakeProvider([
      [
        // 请求一个未注册的工具
        {
          type: 'tool_call',
          toolCall: { id: 'call_x', name: 'NotARealTool', arguments: {} },
        },
      ],
      // 单次未知不触发阈值（计数=1），继续下一轮
      [{ type: 'content', delta: '已处理' }],
    ]);
    const session = new ConversationSession();
    // ch15：bypassPermissions 让未知工具落到 StreamingExecutor 的 unknown 错误路径
    // （既有 ch04 兼容语义：unknown tool 结构化错误，循环继续）
    session.setPermissionMode('bypassPermissions');
    session.addUserMessage('调用未知工具');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
      checker,
    });

    const events = await collectEvents(agent);

    // 未知工具产出 tool_result 且 isError 为 true
    const toolResult = events.find((e) => e.type === 'tool_result') as
      | { type: 'tool_result'; result: { output: string; isError: boolean } }
      | undefined;
    expect(toolResult).toBeDefined();
    expect(toolResult?.result.isError).toBe(true);
    expect(toolResult?.result.output).toContain('unknown tool');
    // 循环正常完成（单次未知计数=1 < 3，继续到第 2 轮纯文本）
    const loopEnd = events.find((e) => e.type === 'loop_complete') as
      | { type: 'loop_complete'; stopReason: string }
      | undefined;
    expect(loopEnd?.stopReason).toBe('end_turn');
  });
});
