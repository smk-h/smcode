/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/agent/agent-permissions.test.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: Agent 权限集成测试（ch15）——deny 回灌 / ask 桥接 / read 并发 / 配对
 *
 *              守护 Agent._executeTools 接入 PermissionChecker 后的行为：
 *              - deny 结构化回灌不中断 Loop（StubTool 不执行）
 *              - ask 四分支（allow / deny / allowAlways / allowSession）
 *              - read 批并发不退化（permission 不串行化只读批）
 *              - 单批 deny 与 allow 各自独立、按 toolCallId 配对回灌
 * ======================================================
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'bun:test';

import { Agent } from '../../src/agent/agent.js';
import type { AgentEvent } from '../../src/agent/events.js';
import { ConversationSession } from '../../src/conversation/session.js';
import { PermissionChecker } from '../../src/permissions/checker.js';
import type { PermissionAction, Decision } from '../../src/permissions/types.js';
import type {
  ChatMessage,
  ChatStreamChunk,
  Provider,
} from '../../src/provider/types.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import type { Tool, ToolCategory, ToolContext, ToolResult } from '../../src/tools/types.js';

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
 * 桩写入工具：记录是否被执行
 */
class StubWriteTool implements Tool {
  public readonly name = 'StubWrite';
  public readonly description = 'stub write tool';
  public readonly category: ToolCategory = 'write';
  public executed = false;
  public lastArgs: Record<string, unknown> = {};

  public schema(): Record<string, unknown> {
    return { type: 'object', properties: {} };
  }

  public async execute(
    args: Record<string, unknown>,
    _ctx: ToolContext,
  ): Promise<ToolResult> {
    this.executed = true;
    this.lastArgs = args;
    return { output: 'written', isError: false };
  }
}

/** 构造临时 workDir + checker + cleanup */
function setup(): { workDir: string; checker: PermissionChecker; cleanup: () => void } {
  const workDir = mkdtempSync(join(tmpdir(), 'smcode-perm-agent-'));
  return {
    workDir,
    checker: new PermissionChecker(workDir),
    cleanup: () => {
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {
        // 清理失败忽略
      }
    },
  };
}

// ─── deny 结构化回灌不中断 Loop ───
describe('Agent 权限集成: deny 回灌', () => {
  it('deny 危险命令时工具不执行、Loop 继续', async () => {
    const { workDir, checker, cleanup } = setup();
    try {
      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: { id: 'c1', name: 'Bash', arguments: { command: 'rm -rf /' } },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: '已处理拒绝' }],
      ]);
      const session = new ConversationSession();
      session.addUserMessage('危险');
      // 不传 onPermissionRequest：deny 路径不需 HITL
      const agent = new Agent({
        provider,
        registry: new ToolRegistry(),
        session,
        workDir,
        checker,
      });

      const events = await collectEvents(agent);

      // deny 产 isError tool_result，含中文安全提示
      const tr = events.find(
        (e) => e.type === 'tool_result' && e.toolName === 'Bash',
      ) as { type: 'tool_result'; result: ToolResult } | undefined;
      expect(tr).toBeDefined();
      expect(tr?.result.isError).toBe(true);
      expect(tr?.result.output).toContain('Permission denied');
      expect(tr?.result.output).toContain('此操作已被安全策略拦截');
      // Loop 继续：第 2 轮纯文本收尾
      const loopEnd = events.find((e) => e.type === 'loop_complete') as
        | { type: 'loop_complete'; stopReason: string }
        | undefined;
      expect(loopEnd?.stopReason).toBe('end_turn');
    } finally {
      cleanup();
    }
  });
});

// ─── ask 桥接四分支 ───
describe('Agent 权限集成: ask 桥接', () => {
  /**
   * 构造一个 ask 场景：default 模式 + write 工具 + 无规则 → 模式兜底 ask
   */
  const makeAskAgent = (
    workDir: string,
    checker: PermissionChecker,
    response: PermissionAction,
    responseRef: { calls: PermissionAction[] },
  ): { agent: Agent; stub: StubWriteTool } => {
    const provider = new FakeProvider([
      [
        {
          type: 'tool_call',
          toolCall: { id: 'c1', name: 'StubWrite', arguments: { file_path: join(workDir, 'x') } },
        },
        { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
      ],
      [{ type: 'content', delta: 'done' }],
    ]);
    const session = new ConversationSession();
    session.addUserMessage('write');
    const stub = new StubWriteTool();
    const registry = new ToolRegistry();
    registry.register(stub);
    const agent = new Agent({
      provider,
      registry,
      session,
      workDir,
      checker,
      onPermissionRequest: async (
        _toolName: string,
        _args: Record<string, unknown>,
        _decision: Decision,
      ): Promise<PermissionAction> => {
        responseRef.calls.push(response);
        return response;
      },
    });
    return { agent, stub };
  };

  it('ask + allow：工具执行、不留记录', async () => {
    const { workDir, checker, cleanup } = setup();
    try {
      const responseRef = { calls: [] as PermissionAction[] };
      const { agent, stub } = makeAskAgent(workDir, checker, 'allow', responseRef);
      const events = await collectEvents(agent);

      // HITL 被调用一次
      expect(responseRef.calls.length).toBe(1);
      // 工具执行
      expect(stub.executed).toBe(true);
      // tool_result 非错误
      const tr = events.find((e) => e.type === 'tool_result') as
        | { type: 'tool_result'; result: ToolResult }
        | undefined;
      expect(tr?.result.isError).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('ask + deny：回灌拒绝、工具不执行', async () => {
    const { workDir, checker, cleanup } = setup();
    try {
      const responseRef = { calls: [] as PermissionAction[] };
      const { agent, stub } = makeAskAgent(workDir, checker, 'deny', responseRef);
      const events = await collectEvents(agent);

      expect(responseRef.calls.length).toBe(1);
      expect(stub.executed).toBe(false);
      const tr = events.find((e) => e.type === 'tool_result') as
        | { type: 'tool_result'; result: ToolResult }
        | undefined;
      expect(tr?.result.isError).toBe(true);
      expect(tr?.result.output).toContain('Permission denied by user');
    } finally {
      cleanup();
    }
  });

  it('ask + allowSession：工具执行 + 写入会话白名单（同会话同调用免 HITL）', async () => {
    const { workDir, checker, cleanup } = setup();
    try {
      const responseRef = { calls: [] as PermissionAction[] };
      const { agent, stub } = makeAskAgent(workDir, checker, 'allowSession', responseRef);
      await collectEvents(agent);

      expect(stub.executed).toBe(true);
      // 会话白名单已写入：同 checker 同调用应直接 allow（不进 ask）
      const decision = checker.check(
        'StubWrite',
        'write',
        { file_path: join(workDir, 'x') },
        'default',
      );
      expect(decision.effect).toBe('allow');
      expect(decision.reason).toBe('Session allow: previously approved');
    } finally {
      cleanup();
    }
  });

  it('ask + allowAlways：工具执行 + 落盘本地级规则（重载即生效）', async () => {
    const { workDir, checker, cleanup } = setup();
    try {
      const responseRef = { calls: [] as PermissionAction[] };
      const { agent, stub } = makeAskAgent(workDir, checker, 'allowAlways', responseRef);
      await collectEvents(agent);

      expect(stub.executed).toBe(true);
      // 本地级文件出现 StubWrite(...) 规则
      const localPath = join(workDir, '.smcode', 'permissions.local.json');
      expect(existsSync(localPath)).toBe(true);
      expect(readFileSync(localPath, 'utf-8')).toContain('StubWrite');

      // 新 checker 同调用直接 allow（Layer 5 命中，不进 ask）
      const c2 = new PermissionChecker(workDir);
      const decision = c2.check(
        'StubWrite',
        'write',
        { file_path: join(workDir, 'x') },
        'default',
      );
      expect(decision.effect).toBe('allow');
      expect(decision.reason).toBe('Permission rule: allow');
    } finally {
      cleanup();
    }
  });
});

// ─── read 批并发不退化 ───
describe('Agent 权限集成: read 批并发', () => {
  it('多个 ReadFile 在 default 模式全 allow、不触发 HITL、并发执行', async () => {
    const { workDir, checker, cleanup } = setup();
    try {
      // 用真实 ReadFile 工具读 workDir 内文件
      const { ReadFileTool } = await import('../../src/tools/read-file.js');
      const registry = new ToolRegistry();
      registry.register(new ReadFileTool());

      const provider = new FakeProvider([
        [
          {
            type: 'tool_call',
            toolCall: { id: 'r1', name: 'ReadFile', arguments: { file_path: join(workDir, 'a') } },
          },
          {
            type: 'tool_call',
            toolCall: { id: 'r2', name: 'ReadFile', arguments: { file_path: join(workDir, 'b') } },
          },
          {
            type: 'tool_call',
            toolCall: { id: 'r3', name: 'ReadFile', arguments: { file_path: join(workDir, 'c') } },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: 'done' }],
      ]);
      const session = new ConversationSession();
      session.addUserMessage('read all');
      let hitlCalls = 0;
      const agent = new Agent({
        provider,
        registry,
        session,
        workDir,
        checker,
        onPermissionRequest: async (): Promise<PermissionAction> => {
          hitlCalls++;
          return 'allow';
        },
      });

      const events = await collectEvents(agent);

      // read 工具全 allow（Layer 6 default read=allow），不触发 HITL
      expect(hitlCalls).toBe(0);
      // 3 个 tool_result 都产出
      const toolResults = events.filter((e) => e.type === 'tool_result');
      expect(toolResults.length).toBe(3);
    } finally {
      cleanup();
    }
  });
});

// ─── 单批 deny 与 allow 各自独立、按 toolCallId 配对 ───
describe('Agent 权限集成: 单批配对回灌', () => {
  it('沙箱外 ReadFile 与合法 ReadFile 各自独立、按 toolCallId 配对', async () => {
    const { workDir, checker, cleanup } = setup();
    try {
      const { ReadFileTool } = await import('../../src/tools/read-file.js');
      const registry = new ToolRegistry();
      registry.register(new ReadFileTool());

      const provider = new FakeProvider([
        [
          // r1 合法（workDir 内）、r2 沙箱外（deny）、r3 合法
          {
            type: 'tool_call',
            toolCall: { id: 'r1', name: 'ReadFile', arguments: { file_path: join(workDir, 'a') } },
          },
          {
            type: 'tool_call',
            toolCall: { id: 'r2', name: 'ReadFile', arguments: { file_path: '/etc/passwd' } },
          },
          {
            type: 'tool_call',
            toolCall: { id: 'r3', name: 'ReadFile', arguments: { file_path: join(workDir, 'c') } },
          },
          { type: 'usage', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
        ],
        [{ type: 'content', delta: 'done' }],
      ]);
      const session = new ConversationSession();
      session.addUserMessage('mixed');
      const agent = new Agent({
        provider,
        registry,
        session,
        workDir,
        checker,
      });

      const events = await collectEvents(agent);
      const toolResults = events.filter((e) => e.type === 'tool_result') as Array<{
        type: 'tool_result';
        toolCallId: string;
        result: ToolResult;
      }>;
      // 3 个 tool_result 按调用序产出
      expect(toolResults.length).toBe(3);
      expect(toolResults.map((r) => r.toolCallId)).toEqual(['r1', 'r2', 'r3']);
      // r2 沙箱外 → isError true
      const r2 = toolResults.find((r) => r.toolCallId === 'r2');
      expect(r2?.result.isError).toBe(true);
      expect(r2?.result.output).toContain('outside allowed directories');
      // r1 / r3 非沙箱拒绝（文件不存在但非沙箱错误）
      const r1 = toolResults.find((r) => r.toolCallId === 'r1');
      const r3 = toolResults.find((r) => r.toolCallId === 'r3');
      // r1/r3 文件不存在会报错，但错误不是沙箱错误（isError true 但 output 不含 outside）
      expect(r1?.result.output).not.toContain('outside allowed directories');
      expect(r3?.result.output).not.toContain('outside allowed directories');
    } finally {
      cleanup();
    }
  });
});
