/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/agent/agent-plan-mode.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: Agent plan mode 单测——工具拦截 + ExitPlanMode 检测 + 提醒注入
 * ======================================================
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';

import { tmpdir } from 'node:os';

import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { Agent } from '../../src/agent/agent.js';
import type { AgentEvent } from '../../src/agent/events.js';
import { ConversationSession } from '../../src/conversation/session.js';
import { getPlanFilePath } from '../../src/prompt/plan-mode.js';
import type {
  ChatMessage,
  ChatStreamChunk,
  Provider,
} from '../../src/provider/types.js';
import { ExitPlanModeTool } from '../../src/tools/exit-plan-mode.js';
import { ReadFileTool } from '../../src/tools/read-file.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import type { Tool, ToolCategory, ToolContext, ToolResult } from '../../src/tools/types.js';
import { PermissionChecker } from '../../src/permissions/checker.js';

/**
 * 假 Provider：按预设脚本逐块产出，记录调用次数
 */
class FakeProvider implements Provider {
  public readonly protocol = 'openai';
  private _scripts: ChatStreamChunk[][];
  public callCount = 0;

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
 */
async function collectEvents(agent: Agent): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const ev of agent.run()) {
    events.push(ev);
  }
  return events;
}

/**
 * 桩写入工具：plan 模式下被拦截时不应执行到 execute
 */
class StubWriteTool implements Tool {
  public readonly name = 'StubWrite';
  public readonly category: ToolCategory = 'write';
  public executed = false;

  public schema(): Record<string, unknown> {
    return { type: 'object', properties: {} };
  }

  public async execute(): Promise<ToolResult> {
    this.executed = true;
    return { output: 'written', isError: false };
  }
}

/**
 * 构造 plan 模式测试用注册中心（ReadFile + StubWrite + ExitPlanMode）
 */
function createPlanTestRegistry(stub: StubWriteTool): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(new ReadFileTool());
  registry.register(stub);
  registry.register(new ExitPlanModeTool());
  return registry;
}

describe('Agent plan mode 工具拦截', () => {
  it('plan 模式下 read 工具正常执行', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'smcode-plan-'));
    try {
      writeFileSync(join(workDir, 'target.txt'), 'hello');
      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: {
              id: 'c1',
              name: 'ReadFile',
              arguments: { file_path: join(workDir, 'target.txt') },
            },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: 'done' }],
      ]);
      const session = new ConversationSession();
      session.setPermissionMode('plan');
      session.addUserMessage('read it');
      const stub = new StubWriteTool();
      const agent = new Agent({
        provider,
        registry: createPlanTestRegistry(stub),
        session,
        workDir,
        checker: new PermissionChecker(workDir),
      });

      const events = await collectEvents(agent);

      // ReadFile 产正常 tool_result（非错误）
      const tr = events.find(
        (e) => e.type === 'tool_result' && e.toolName === 'ReadFile',
      ) as { type: 'tool_result'; result: ToolResult } | undefined;
      expect(tr).toBeDefined();
      expect(tr?.result.isError).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('plan 模式下 write 工具被拦截，返回错误且不执行', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'smcode-plan-'));
    try {
      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: {
              id: 'c1',
              name: 'StubWrite',
              arguments: { file_path: join(workDir, 'out.txt') },
            },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: 'ok' }],
      ]);
      const session = new ConversationSession();
      session.setPermissionMode('plan');
      session.addUserMessage('write it');
      const stub = new StubWriteTool();
      const agent = new Agent({
        provider,
        registry: createPlanTestRegistry(stub),
        session,
        workDir,
        checker: new PermissionChecker(workDir),
      });

      const events = await collectEvents(agent);

      // StubWrite 被拦截：返回错误 tool_result
      const tr = events.find(
        (e) => e.type === 'tool_result' && e.toolName === 'StubWrite',
      ) as { type: 'tool_result'; result: ToolResult } | undefined;
      expect(tr).toBeDefined();
      expect(tr?.result.isError).toBe(true);
      expect(tr?.result.output).toContain('plan mode is active');
      // execute 未被调用
      expect(stub.executed).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('plan 模式下写 plan 目录内文件被放行（路径豁免回归）', async () => {
    // 回归场景：Windows 下 planDir 含反斜杠、filePath 规范化为正斜杠，
    // 旧 startsWith 实现永远 false，导致 plan 文件写入被误拦截。
    const workDir = mkdtempSync(join(tmpdir(), 'smcode-plan-'));
    try {
      const session = new ConversationSession();
      const planPath = getPlanFilePath(workDir, session.planSlug);
      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: {
              id: 'c1',
              name: 'StubWrite',
              arguments: { file_path: planPath },
            },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: 'ok' }],
      ]);
      session.setPermissionMode('plan');
      session.addUserMessage('write plan');
      const stub = new StubWriteTool();
      const agent = new Agent({
        provider,
        registry: createPlanTestRegistry(stub),
        session,
        workDir,
        checker: new PermissionChecker(workDir),
      });

      const events = await collectEvents(agent);

      // plan 目录内放行：tool_result 非错误，execute 被调用
      const tr = events.find(
        (e) => e.type === 'tool_result' && e.toolName === 'StubWrite',
      ) as { type: 'tool_result'; result: ToolResult } | undefined;
      expect(tr).toBeDefined();
      expect(tr?.result.isError).toBe(false);
      expect(stub.executed).toBe(true);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('bypassPermissions 模式下 write 工具正常执行（零拦截回归）', async () => {
    // ch15：default 模式下 write 走 Ask（行为变更），此回归测试改用
    // bypassPermissions 验证 write 工具能正常执行（保留 ch04 既有执行语义）
    const workDir = mkdtempSync(join(tmpdir(), 'smcode-plan-'));
    try {
      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: { id: 'c1', name: 'StubWrite', arguments: {} },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: 'ok' }],
      ]);
      const session = new ConversationSession();
      // bypassPermissions：write 直接放行（黑名单/沙箱除外）
      session.setPermissionMode('bypassPermissions');
      session.addUserMessage('write it');
      const stub = new StubWriteTool();
      const agent = new Agent({
        provider,
        registry: createPlanTestRegistry(stub),
        session,
        workDir,
        checker: new PermissionChecker(workDir),
      });

      await collectEvents(agent);

      // bypassPermissions 模式 StubWrite 正常执行
      expect(stub.executed).toBe(true);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});

describe('Agent ExitPlanMode 检测', () => {
  it('plan 模式下调 ExitPlanMode 产出 plan_exit_request 事件', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'smcode-plan-'));
    try {
      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: { id: 'c1', name: 'ExitPlanMode', arguments: {} },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
      ]);
      const session = new ConversationSession();
      session.setPermissionMode('plan');
      session.addUserMessage('plan ready');
      const stub = new StubWriteTool();
      const agent = new Agent({
        provider,
        registry: createPlanTestRegistry(stub),
        session,
        workDir,
        checker: new PermissionChecker(workDir),
      });

      const events = await collectEvents(agent);

      // plan_exit_request 事件产出
      const exitReq = events.find((e) => e.type === 'plan_exit_request');
      expect(exitReq).toBeDefined();
      // 循环以 end_turn 结束（ExitPlanMode 触发循环终止）
      const loopEnd = events.find((e) => e.type === 'loop_complete');
      expect(loopEnd).toBeDefined();
      // 只调一次 stream（ExitPlanMode 后循环终止）
      expect(provider.callCount).toBe(1);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});

describe('Agent plan 模式提醒注入', () => {
  it('plan 模式每轮 stream 前注入 system-reminder', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'smcode-plan-'));
    try {
      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: {
              id: 'c1',
              name: 'ReadFile',
              arguments: { file_path: join(workDir, 'x.txt') },
            },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: 'done' }],
      ]);
      const session = new ConversationSession();
      session.setPermissionMode('plan');
      session.addUserMessage('investigate');
      const stub = new StubWriteTool();
      const agent = new Agent({
        provider,
        registry: createPlanTestRegistry(stub),
        session,
        workDir,
        checker: new PermissionChecker(workDir),
      });

      await collectEvents(agent);

      // 第一轮 stream 前应注入 plan 提醒（iteration=1 完整版）
      const messages = session.getMessages();
      const reminderMsg = messages.find(
        (m) => m.role === 'user' && m.content.includes('<system-reminder>'),
      );
      expect(reminderMsg).toBeDefined();
      expect(reminderMsg?.content).toContain('Plan mode is active');
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
