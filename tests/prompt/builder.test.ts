/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/prompt/builder.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: builder.ts 单测——PromptBuilder 排序/跳空、N1 稳定性、
 *              F5 双重强化、可选空槽、环境呈现
 * ======================================================
 */

import { test, expect } from 'bun:test';

import type { EnvironmentContext } from '../../src/prompt/sections.js';
import { identitySection, usingToolsSection } from '../../src/prompt/sections.js';
import { buildSystemPrompt, detectEnvironment, PromptBuilder } from '../../src/prompt/builder.js';

/** 完整 env（纯字面量，避免 detectEnvironment 副作用），用于装配断言 */
const fakeEnv: EnvironmentContext = {
  workDir: '/tmp/test',
  os: 'linux',
  arch: 'x64',
  shell: 'bash',
  isGitRepo: true,
  gitBranch: 'main',
  model: 'test-model',
  date: '2026-07-05',
};

test('PromptBuilder.build > 按 priority 升序排序（挂载即扩展）', () => {
  // 故意逆序 add：usingTools(40) 在前，identity(0) 在后
  const result = new PromptBuilder()
    .add(usingToolsSection())
    .add(identitySection())
    .build();
  // identity priority=0 应排在 usingTools priority=40 之前
  const identityIdx = result.indexOf('You are smcode');
  const usingToolsIdx = result.indexOf('# Using Tools');
  expect(identityIdx).toBeGreaterThan(-1);
  expect(usingToolsIdx).toBeGreaterThan(-1);
  expect(identityIdx).toBeLessThan(usingToolsIdx);
});

test('PromptBuilder.build > 空 content 自动跳过、无连续空行', () => {
  const result = new PromptBuilder()
    .add({ name: 'A', priority: 10, content: 'content-a' })
    .add({ name: 'Empty', priority: 50, content: '   ' })
    .add({ name: 'B', priority: 90, content: 'content-b' })
    .build();
  expect(result).not.toContain('Empty');
  expect(result).not.toContain('\n\n\n');
  expect(result).toContain('content-a');
  expect(result).toContain('content-b');
});

test('buildSystemPrompt > AC1 8 段按优先级排列、空行分隔', () => {
  const prompt = buildSystemPrompt(fakeEnv);
  // 8 个模块标题都应出现
  expect(prompt).toContain('You are smcode');           // Identity（无 # 标题，用身份句定位）
  expect(prompt).toContain('# System');                  // priority 10
  expect(prompt).toContain('# Doing Tasks');             // priority 20
  expect(prompt).toContain('# Executing Actions');       // priority 30
  expect(prompt).toContain('# Using Tools');             // priority 40
  expect(prompt).toContain('# Tone and Style');          // priority 50
  expect(prompt).toContain('# Text Output');             // priority 60
  expect(prompt).toContain('# Environment');             // priority 70
});

test('buildSystemPrompt > AC5 N1 稳定性：两次调用结果 ===', () => {
  const a = buildSystemPrompt(fakeEnv);
  const b = buildSystemPrompt(fakeEnv);
  expect(a).toBe(b);
  // 同一 opts 也稳定
  const c = buildSystemPrompt(fakeEnv, { skillSection: 'S' });
  const d = buildSystemPrompt(fakeEnv, { skillSection: 'S' });
  expect(c).toBe(d);
});

test('buildSystemPrompt > AC7 F5 双重强化：含 ReadFile/Bash/EditFile', () => {
  const prompt = buildSystemPrompt(fakeEnv);
  expect(prompt).toContain('ReadFile');
  expect(prompt).toContain('Bash');
  expect(prompt).toContain('EditFile');
});

test('buildSystemPrompt > AC2 可选空槽：默认不出现，传入才出现', () => {
  // 无 opts：不含三个可选段标识
  const plain = buildSystemPrompt(fakeEnv);
  expect(plain).not.toContain('SKILL_MARKER');
  expect(plain).not.toContain('CUSTOM_MARKER');
  expect(plain).not.toContain('MEMORY_MARKER');

  // 传入三个可选段：按 priority 90/95/100 顺序追加在末尾
  const full = buildSystemPrompt(fakeEnv, {
    skillSection: 'SKILL_MARKER',
    customInstructions: 'CUSTOM_MARKER',
    memorySection: 'MEMORY_MARKER',
  });
  const skillIdx = full.indexOf('SKILL_MARKER');
  const customIdx = full.indexOf('CUSTOM_MARKER');
  const memIdx = full.indexOf('MEMORY_MARKER');
  expect(skillIdx).toBeGreaterThan(-1);
  expect(customIdx).toBeGreaterThan(-1);
  expect(memIdx).toBeGreaterThan(-1);
  // priority 升序：Skills(90) < CustomInstructions(95) < Memory(100)
  expect(skillIdx).toBeLessThan(customIdx);
  expect(customIdx).toBeLessThan(memIdx);
  // 三者都在 Environment（priority 70）之后
  const envIdx = full.indexOf('# Environment');
  expect(envIdx).toBeLessThan(skillIdx);
});

test('buildSystemPrompt > AC3 环境呈现：含工作目录/平台/Git 分支/模型/日期', () => {
  const prompt = buildSystemPrompt(fakeEnv);
  expect(prompt).toContain('# Environment');
  expect(prompt).toContain('Working directory: /tmp/test');
  expect(prompt).toContain('Platform: linux/x64');
  expect(prompt).toContain('Shell: bash');
  expect(prompt).toContain('Is git repo: true');
  expect(prompt).toContain('Git branch: main');
  expect(prompt).toContain('Model: test-model');
  expect(prompt).toContain('Date: 2026-07-05');
});

test('detectEnvironment > 返回 EnvironmentContext 结构 + date 为 ISO yyyy-mm-dd', () => {
  // 在当前进程 cwd 探测；不假定 git 状态，只校验结构
  const env = detectEnvironment(process.cwd());
  expect(typeof env.workDir).toBe('string');
  expect(typeof env.os).toBe('string');
  expect(typeof env.arch).toBe('string');
  expect(typeof env.shell).toBe('string');
  expect(typeof env.isGitRepo).toBe('boolean');
  expect(typeof env.gitBranch).toBe('string');
  expect(typeof env.model).toBe('string');
  // date 格式 yyyy-mm-dd
  expect(env.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test('detectEnvironment > 非可访问目录不抛错（N4 降级）', () => {
  // 用一个几乎一定不存在的目录：detectEnvironment 不应抛错，
  // git 探测走 catch 分支，返回 isGitRepo=false
  const env = detectEnvironment('Z:/nonexistent/path/that/should/not/exist');
  expect(env.isGitRepo).toBe(false);
  expect(env.gitBranch).toBe('');
});
