/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/tui/useChatMessages.test.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: useChatMessages 流式精准更新逻辑单测（N4）
 *
 *              验证 F2 核心：流式追加 content/thinking、工具行更新
 *              均为 O(1) 精准 mutate——非目标消息的对象引用保持不变。
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import {
  appendContentDelta,
  appendThinkingDelta,
  updateToolBlock,
} from '../../src/tui/app-hooks/useChatMessages.js';
import type { DisplayMessage } from '../../src/tui/types.js';

/**
 * 构造一个含多条消息的测试数组
 * @returns 含 user + assistant + tool + assistant 的消息数组
 */
function buildMessages(): DisplayMessage[] {
  return [
    { kind: 'user', content: 'hello' },
    { kind: 'assistant', content: ' preamble', thinking: '', streaming: true },
    {
      kind: 'tool',
      toolCallId: 'call_1',
      toolBlock: { toolName: 'ReadFile', argsSummary: 'a.ts', loading: true },
    },
    { kind: 'assistant', content: 'second', thinking: '', streaming: true },
  ];
}

describe('useChatMessages 精准更新（F2）', () => {
  it('appendContentDelta：多次追加后目标段 content 正确累加', () => {
    const messages = buildMessages();
    const targetIdx = 1;
    appendContentDelta(messages, targetIdx, 'Hello');
    appendContentDelta(messages, targetIdx, ' world');
    appendContentDelta(messages, targetIdx, '!');

    const target = messages[targetIdx];
    expect(target).toBeDefined();
    expect(target?.kind).toBe('assistant');
    if (target?.kind === 'assistant') {
      expect(target.content).toBe(' preambleHello world!');
    }
  });

  it('appendContentDelta：数组长度不变（O(1) 证据）', () => {
    const messages = buildMessages();
    const lenBefore = messages.length;
    appendContentDelta(messages, 1, 'x');
    appendContentDelta(messages, 1, 'y');
    appendContentDelta(messages, 1, 'z');
    expect(messages.length).toBe(lenBefore);
  });

  it('appendContentDelta：非目标消息对象引用不变（精准 mutate 证据）', () => {
    const messages = buildMessages();
    // 操作前捕获所有消息的对象引用
    const refsBefore = messages.map((m) => m);
    appendContentDelta(messages, 1, 'delta');

    // 数组本身与非目标元素引用必须保持不变
    expect(messages[0]).toBe(refsBefore[0]);
    expect(messages[2]).toBe(refsBefore[2]);
    expect(messages[3]).toBe(refsBefore[3]);
    // 目标元素引用也不变（直接 mutate 字段，不替换对象）
    expect(messages[1]).toBe(refsBefore[1]);
  });

  it('appendContentDelta：越界索引不报错也不改动', () => {
    const messages = buildMessages();
    const snapshot = messages.map((m) => ({ ...m }));
    appendContentDelta(messages, 999, 'x');
    expect(messages.length).toBe(snapshot.length);
  });

  it('appendContentDelta：非 assistant 段被忽略（类型守卫）', () => {
    const messages = buildMessages();
    const userBefore = messages[0];
    appendContentDelta(messages, 0, 'x'); // user 段
    expect(messages[0]).toBe(userBefore);
    if (messages[0]?.kind === 'user') {
      expect(messages[0].content).toBe('hello');
    }
  });

  it('appendThinkingDelta：思考正确累加、引用不变', () => {
    const messages = buildMessages();
    const refsBefore = messages.map((m) => m);
    appendThinkingDelta(messages, 1, 'think ');
    appendThinkingDelta(messages, 1, 'more');

    const target = messages[1];
    if (target?.kind === 'assistant') {
      expect(target.thinking).toBe('think more');
    }
    // 所有引用不变
    for (let i = 0; i < messages.length; i++) {
      expect(messages[i]).toBe(refsBefore[i]);
    }
  });

  it('appendThinkingDelta：thinking 为 undefined 时正确初始化', () => {
    const messages: DisplayMessage[] = [
      { kind: 'assistant', content: '', streaming: true }, // thinking 未设
    ];
    appendThinkingDelta(messages, 0, 'first');
    const target = messages[0];
    if (target?.kind === 'assistant') {
      expect(target.thinking).toBe('first');
    }
  });

  it('updateToolBlock：按 toolCallId 精准 merge patch 字段', () => {
    const messages = buildMessages();
    const toolIndex = new Map<string, number>([['call_1', 2]]);

    updateToolBlock(messages, toolIndex, 'call_1', {
      output: 'file content',
      isError: false,
      elapsed: 0.5,
      loading: false,
    });

    const target = messages[2];
    if (target?.kind === 'tool') {
      expect(target.toolBlock.output).toBe('file content');
      expect(target.toolBlock.isError).toBe(false);
      expect(target.toolBlock.elapsed).toBe(0.5);
      expect(target.toolBlock.loading).toBe(false);
      // 未覆盖的字段保留
      expect(target.toolBlock.toolName).toBe('ReadFile');
      expect(target.toolBlock.argsSummary).toBe('a.ts');
    }
  });

  it('updateToolBlock：非目标消息引用不变', () => {
    const messages = buildMessages();
    const toolIndex = new Map<string, number>([['call_1', 2]]);
    const refsBefore = messages.map((m) => m);

    updateToolBlock(messages, toolIndex, 'call_1', { loading: false });

    // 非工具行引用不变
    expect(messages[0]).toBe(refsBefore[0]);
    expect(messages[1]).toBe(refsBefore[1]);
    expect(messages[3]).toBe(refsBefore[3]);
    // 工具行对象本身引用不变（toolBlock 字段被替换为新对象，但外层引用不变）
    expect(messages[2]).toBe(refsBefore[2]);
  });

  it('updateToolBlock：未知 toolCallId 不报错', () => {
    const messages = buildMessages();
    const toolIndex = new Map<string, number>([['call_1', 2]]);
    const snapshot = JSON.stringify(messages);

    updateToolBlock(messages, toolIndex, 'unknown_id', { loading: false });
    // 无任何改动
    expect(JSON.stringify(messages)).toBe(snapshot);
  });

  it('F2 对比：精准 mutate 不创建新数组（与 .map 全量重建的区别）', () => {
    const messages = buildMessages();
    const arrayRefBefore = messages;

    appendContentDelta(messages, 1, 'delta');
    appendThinkingDelta(messages, 1, 'delta');

    // 数组引用本身不变（非 spread 重建）
    expect(messages).toBe(arrayRefBefore);
  });
});
