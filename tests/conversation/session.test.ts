/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/conversation/session.test.ts
 * Author     : sumu
 * Date       : 2026/12/19
 * Version    : 0.0.0
 * Description: ConversationSession.setSystemPrompt 单测（保历史换系统提示）
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { ConversationSession } from '../../src/conversation/session.js';

describe('ConversationSession.setSystemPrompt', () => {
  it('替换系统提示并保留历史消息', () => {
    const session = new ConversationSession('old system');
    session.addUserMessage('hello');
    session.addAssistantFull('hi', '', []);
    session.addSystemReminder('remind');

    session.setSystemPrompt('new system');

    const messages = session.getMessagesForModel();
    expect(messages[0]).toEqual({ role: 'system', content: 'new system' });
    expect(messages[1]).toEqual({ role: 'user', content: 'hello' });
    expect(messages[2]).toEqual({ role: 'assistant', content: 'hi' });
    expect(messages[3]).toEqual({
      role: 'user',
      content: '<system-reminder>\nremind\n</system-reminder>',
    });
    expect(messages).toHaveLength(4);
  });

  it('原本没有系统提示时前置插入', () => {
    const session = new ConversationSession();
    session.addUserMessage('hello');
    session.setSystemPrompt('system');

    const messages = session.getMessagesForModel();
    expect(messages[0]).toEqual({ role: 'system', content: 'system' });
    expect(messages[1]).toEqual({ role: 'user', content: 'hello' });
  });

  it('多次调用只替换同一条系统提示', () => {
    const session = new ConversationSession('s1');
    session.addUserMessage('u');
    session.setSystemPrompt('s2');
    session.setSystemPrompt('s3');

    const messages = session.getMessagesForModel();
    expect(messages.filter((m) => m.role === 'system')).toHaveLength(1);
    expect(messages[0]).toEqual({ role: 'system', content: 's3' });
  });
});
