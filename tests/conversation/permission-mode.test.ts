/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/conversation/permission-mode.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: PermissionMode 状态机与循环切换单测
 * ======================================================
 */

import { describe, expect, it } from 'bun:test';

import { ConversationSession } from '../../src/conversation/session.js';
import { getNextPermissionMode } from '../../src/tui/constants/modes.js';

describe('getNextPermissionMode 循环顺序', () => {
  it('default → acceptEdits', () => {
    expect(getNextPermissionMode('default')).toBe('acceptEdits');
  });

  it('acceptEdits → plan', () => {
    expect(getNextPermissionMode('acceptEdits')).toBe('plan');
  });

  it('plan → bypassPermissions（ch15 扩展为 4 档循环）', () => {
    expect(getNextPermissionMode('plan')).toBe('bypassPermissions');
  });

  it('bypassPermissions → default（闭环）', () => {
    expect(getNextPermissionMode('bypassPermissions')).toBe('default');
  });
});

describe('ConversationSession PermissionMode 状态', () => {
  it('新建 session 默认为 default', () => {
    const session = new ConversationSession();
    expect(session.permissionMode).toBe('default');
  });

  it('prePlanMode 初始为 null', () => {
    const session = new ConversationSession();
    expect(session.prePlanMode).toBeNull();
  });

  it('setPermissionMode 直接设模式，不碰 prePlanMode', () => {
    const session = new ConversationSession();
    session.setPermissionMode('acceptEdits');
    expect(session.permissionMode).toBe('acceptEdits');
    expect(session.prePlanMode).toBeNull();
  });

  it('enterPlanMode 缓存原模式到 prePlanMode', () => {
    const session = new ConversationSession();
    session.setPermissionMode('acceptEdits');
    session.enterPlanMode();
    expect(session.permissionMode).toBe('plan');
    expect(session.prePlanMode).toBe('acceptEdits');
  });

  it('exitPlanMode 无参时恢复 prePlanMode 缓存', () => {
    const session = new ConversationSession();
    session.setPermissionMode('acceptEdits');
    session.enterPlanMode();
    session.exitPlanMode();
    expect(session.permissionMode).toBe('acceptEdits');
    expect(session.prePlanMode).toBeNull();
  });

  it('exitPlanMode 传参时切到目标模式', () => {
    const session = new ConversationSession();
    session.enterPlanMode();
    session.exitPlanMode('acceptEdits');
    expect(session.permissionMode).toBe('acceptEdits');
    expect(session.prePlanMode).toBeNull();
  });

  it('exitPlanMode 既无 prePlanMode 也无参时回退 default', () => {
    const session = new ConversationSession();
    // 直接 setPermissionMode('plan') 不缓存 prePlanMode
    session.setPermissionMode('plan');
    session.exitPlanMode();
    expect(session.permissionMode).toBe('default');
  });

  it('planSlug 会话内固定（同一实例多次读取相同）', () => {
    const session = new ConversationSession();
    const first = session.planSlug;
    const second = session.planSlug;
    expect(first).toBe(second);
    expect(first.startsWith('plan-')).toBe(true);
  });

  it('不同 session 实例的 planSlug 不同', () => {
    const a = new ConversationSession();
    const b = new ConversationSession();
    expect(a.planSlug).not.toBe(b.planSlug);
  });
});

describe('addSystemReminder 沿用 ch05（包 system-reminder 标签）', () => {
  it('注入的消息含 <system-reminder> 包裹', () => {
    const session = new ConversationSession();
    session.addSystemReminder('test reminder');
    const messages = session.getMessages();
    const last = messages[messages.length - 1];
    expect(last.role).toBe('user');
    expect(last.content).toContain('<system-reminder>');
    expect(last.content).toContain('test reminder');
    expect(last.content).toContain('</system-reminder>');
  });
});
