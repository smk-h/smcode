/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/agent/agent.test.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: Agent 单轮闭环单测——用 FakeProvider 验证编排逻辑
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

/**
 * 假 Provider：按预设脚本逐块产出，记录调用次数
 *
 * 每次 stream 调用消耗 scripts 中下一个脚本；调用次数可断言单轮收口。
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

describe('Agent 单轮闭环', () => {
  it('纯文本答复：无工具调用时只调一次 stream', async () => {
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
    });

    const events = await collectEvents(agent);

    // 只调一次 stream（纯文本，无工具）
    expect(provider.callCount).toBe(1);
    // 产出 turn_complete
    expect(events.some((e) => e.type === 'turn_complete')).toBe(true);
    // 文本事件按序累计
    const texts = events
      .filter((e) => e.type === 'stream_text')
      .map((e) => (e as { type: 'stream_text'; text: string }).text);
    expect(texts.join('')).toBe('你好世界');
  });

  it('工具闭环：第一轮请求工具 → 执行 → 第二轮续答', async () => {
    const provider = new FakeProvider([
      [
        // 第一轮：请求 ReadFile 工具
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
        // 第二轮：基于工具结果给出最终答复
        { type: 'content', delta: '文件已读取' },
        {
          type: 'usage',
          usage: { promptTokens: 4, completionTokens: 5, totalTokens: 9 },
        },
      ],
    ]);
    const session = new ConversationSession();
    session.addUserMessage('读 README');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
    });

    const events = await collectEvents(agent);

    // 调了两次 stream（第一轮工具 + 第二轮续答）
    expect(provider.callCount).toBe(2);
    // 产出 tool_use 与 tool_result
    expect(events.some((e) => e.type === 'tool_use')).toBe(true);
    expect(events.some((e) => e.type === 'tool_result')).toBe(true);
    // 续答文本
    const texts = events
      .filter((e) => e.type === 'stream_text')
      .map((e) => (e as { type: 'stream_text'; text: string }).text);
    expect(texts.join('')).toBe('文件已读取');
    // 最终 turn_complete
    expect(events.some((e) => e.type === 'turn_complete')).toBe(true);
  });

  it('单轮收口：续答阶段即使模型又请求工具也不再执行', async () => {
    const provider = new FakeProvider([
      [
        // 第一轮：请求工具
        {
          type: 'tool_call',
          toolCall: {
            id: 'call_1',
            name: 'ReadFile',
            arguments: { file_path: 'README.md' },
          },
        },
      ],
      [
        // 第二轮续答：模型又请求工具（应被丢弃，不执行）
        {
          type: 'tool_call',
          toolCall: {
            id: 'call_2',
            name: 'ReadFile',
            arguments: { file_path: 'package.json' },
          },
        },
        { type: 'content', delta: '已停止' },
      ],
    ]);
    const session = new ConversationSession();
    session.addUserMessage('读两个文件');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
    });

    const events = await collectEvents(agent);

    // 只调了两次 stream（不会因第二轮又请求工具而调第三次）
    expect(provider.callCount).toBe(2);
    // 只有一个 tool_use（第一轮的 call_1），第二轮的 call_2 被丢弃
    const toolUses = events.filter((e) => e.type === 'tool_use') as Array<{
      type: 'tool_use';
      toolCall: ToolCall;
    }>;
    expect(toolUses.length).toBe(1);
    expect(toolUses[0].toolCall.id).toBe('call_1');
    // 只有一个 tool_result
    const toolResults = events.filter((e) => e.type === 'tool_result');
    expect(toolResults.length).toBe(1);
  });

  it('未知工具名返回结构化错误，不中断闭环', async () => {
    const provider = new FakeProvider([
      [
        // 请求一个未注册的工具
        {
          type: 'tool_call',
          toolCall: {
            id: 'call_x',
            name: 'NotARealTool',
            arguments: {},
          },
        },
      ],
      [
        // 续答
        { type: 'content', delta: 'done' },
      ],
    ]);
    const session = new ConversationSession();
    session.addUserMessage('调用未知工具');
    const agent = new Agent({
      provider,
      registry: createReadonlyRegistry(),
      session,
      workDir: WORK_DIR,
    });

    const events = await collectEvents(agent);

    // 未知工具产出 tool_result 且 isError 为 true
    const toolResult = events.find((e) => e.type === 'tool_result') as {
      type: 'tool_result';
      result: { output: string; isError: boolean };
    } | undefined;
    expect(toolResult).toBeDefined();
    expect(toolResult?.result.isError).toBe(true);
    expect(toolResult?.result.output).toContain('unknown tool');
    // 闭环仍正常完成
    expect(events.some((e) => e.type === 'turn_complete')).toBe(true);
  });
});
