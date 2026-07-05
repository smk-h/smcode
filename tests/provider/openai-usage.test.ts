/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/provider/openai-usage.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: OpenAIProvider usage 解析单测——cached_tokens 解析、缺失兜底、
 *              promptTokens 减除避免双计（AC6/F4/N6）
 *
 *              通过替换 OpenAIProvider 内部 _client 的 chat.completions.create
 *              为 fake stream，验证三场景的 usage 解析。
 * ======================================================
 */

import { test, expect } from 'bun:test';

import type { ProviderItemConfig } from '../../src/config/types.js';
import { OpenAIProvider } from '../../src/provider/openai.js';
import {
  INITIAL_TOKEN_USAGE,
  type TokenUsage,
} from '../../src/provider/types.js';

/** 构造最小可用的 ProviderItemConfig */
function makeConfig(): ProviderItemConfig {
  return {
    name: 'test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl: 'http://localhost',
    apiKey: 'test-key',
    thinking: false,
  };
}

/** 构造一个伪流：按给定 chunk 序列异步产出 */
function makeFakeStream(chunks: unknown[]): AsyncIterable<unknown> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        yield chunk;
      }
    },
  };
}

/**
 * 替换 provider 内部 _client，让其 create 返回 fake stream
 *
 * _client 是 private readonly，用 unknown 强转绕过 TS 访问控制；
 * fake client 不需真实 OpenAI SDK 能力，只需 chat.completions.create 返回流。
 */
function patchClient(
  provider: OpenAIProvider,
  chunks: unknown[],
): void {
  const internal = provider as unknown as {
    _client: {
      chat: {
        completions: {
          create: () => Promise<AsyncIterable<unknown>>;
        };
      };
    };
  };
  internal._client = {
    chat: {
      completions: {
        create: () => Promise.resolve(makeFakeStream(chunks)),
      },
    },
  };
}

test('TokenUsage 类型 > 含 cachedTokens 字段', () => {
  const u: TokenUsage = { ...INITIAL_TOKEN_USAGE };
  expect(u).toHaveProperty('cachedTokens');
  expect(typeof u.cachedTokens).toBe('number');
});

test('INITIAL_TOKEN_USAGE > cachedTokens 初始为 0', () => {
  expect(INITIAL_TOKEN_USAGE.cachedTokens).toBe(0);
});

test('OpenAIProvider usage 解析 > 含 cached_tokens: promptTokens 减除避免双计', async () => {
  const provider = new OpenAIProvider(makeConfig());
  // prompt_tokens=1000，其中 cached_tokens=300 命中缓存
  // 期望：cachedTokens=300，promptTokens=700（1000-300），completionTokens=200
  patchClient(provider, [
    {
      choices: [],
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 200,
        total_tokens: 1200,
        prompt_tokens_details: { cached_tokens: 300 },
      },
    },
  ]);

  const chunks: unknown[] = [];
  for await (const c of provider.stream({ messages: [] })) {
    chunks.push(c);
  }

  const usageChunk = chunks.find(
    (c) => (c as { type?: string }).type === 'usage',
  ) as { usage?: TokenUsage } | undefined;
  expect(usageChunk).toBeDefined();
  expect(usageChunk!.usage!.cachedTokens).toBe(300);
  expect(usageChunk!.usage!.promptTokens).toBe(700);
  expect(usageChunk!.usage!.completionTokens).toBe(200);
  expect(usageChunk!.usage!.totalTokens).toBe(1200);
});

test('OpenAIProvider usage 解析 > 无 prompt_tokens_details: cachedTokens=0、不抛错', async () => {
  const provider = new OpenAIProvider(makeConfig());
  patchClient(provider, [
    {
      choices: [],
      usage: {
        prompt_tokens: 500,
        completion_tokens: 100,
        total_tokens: 600,
        // 无 prompt_tokens_details 字段
      },
    },
  ]);

  const chunks: unknown[] = [];
  for await (const c of provider.stream({ messages: [] })) {
    chunks.push(c);
  }

  const usageChunk = chunks.find(
    (c) => (c as { type?: string }).type === 'usage',
  ) as { usage?: TokenUsage } | undefined;
  expect(usageChunk).toBeDefined();
  expect(usageChunk!.usage!.cachedTokens).toBe(0);
  expect(usageChunk!.usage!.promptTokens).toBe(500); // 无缓存命中，不减除
});

test('OpenAIProvider usage 解析 > prompt_tokens_details.cached_tokens 缺失: cachedTokens=0', async () => {
  const provider = new OpenAIProvider(makeConfig());
  patchClient(provider, [
    {
      choices: [],
      usage: {
        prompt_tokens: 800,
        completion_tokens: 150,
        total_tokens: 950,
        prompt_tokens_details: {}, // 对象存在但无 cached_tokens
      },
    },
  ]);

  const chunks: unknown[] = [];
  for await (const c of provider.stream({ messages: [] })) {
    chunks.push(c);
  }

  const usageChunk = chunks.find(
    (c) => (c as { type?: string }).type === 'usage',
  ) as { usage?: TokenUsage } | undefined;
  expect(usageChunk).toBeDefined();
  expect(usageChunk!.usage!.cachedTokens).toBe(0);
  expect(usageChunk!.usage!.promptTokens).toBe(800);
});

test('OpenAIProvider usage 解析 > 无 usage chunk: 不产出 usage 事件、不抛错', async () => {
  const provider = new OpenAIProvider(makeConfig());
  // 只产出 content chunk，无 usage
  patchClient(provider, [
    { choices: [{ delta: { content: 'hello' } }] },
  ]);

  const chunks: unknown[] = [];
  for await (const c of provider.stream({ messages: [] })) {
    chunks.push(c);
  }

  const hasUsage = chunks.some(
    (c) => (c as { type?: string }).type === 'usage',
  );
  expect(hasUsage).toBe(false);
});
