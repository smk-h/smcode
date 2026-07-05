/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tests/prompt/sections.test.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: sections.ts 单测——8 个工厂 name/priority、F5 双重强化、F6 元提示、
 *              environmentSection 条件行渲染
 * ======================================================
 */

import { test, expect } from 'bun:test';

import type { EnvironmentContext } from '../../src/prompt/sections.js';
import {
  doingTasksSection,
  environmentSection,
  executingActionsSection,
  identitySection,
  outputEfficiencySection,
  systemSection,
  toneStyleSection,
  usingToolsSection,
} from '../../src/prompt/sections.js';

/** 完整 env（git 仓库 + 分支 + 模型），用于断言所有条件行均渲染 */
const envFull: EnvironmentContext = {
  workDir: '/home/user/project',
  os: 'linux',
  arch: 'x64',
  shell: 'bash',
  isGitRepo: true,
  gitBranch: 'main',
  model: 'glm-5.2',
  date: '2026-07-05',
};

/** 最小 env（非 git、无模型），用于断言条件行省略 */
const envMinimal: EnvironmentContext = {
  workDir: '/tmp',
  os: 'win32',
  arch: 'x64',
  shell: 'bash',
  isGitRepo: false,
  gitBranch: '',
  model: '',
  date: '2026-07-05',
};

test('sections 工厂 > identitySection: name=priority=0 且含 smcode 身份声明', () => {
  const s = identitySection();
  expect(s.name).toBe('Identity');
  expect(s.priority).toBe(0);
  expect(s.content).toContain('smcode');
});

test('sections 工厂 > systemSection: priority=10 且含 F6 <system-reminder> 元提示', () => {
  const s = systemSection();
  expect(s.name).toBe('System');
  expect(s.priority).toBe(10);
  expect(s.content).toContain('<system-reminder>');
});

test('sections 工厂 > doingTasksSection: priority=20', () => {
  const s = doingTasksSection();
  expect(s.name).toBe('DoingTasks');
  expect(s.priority).toBe(20);
});

test('sections 工厂 > executingActionsSection: priority=30', () => {
  const s = executingActionsSection();
  expect(s.name).toBe('ExecutingActions');
  expect(s.priority).toBe(30);
});

test('sections 工厂 > usingToolsSection: priority=40 且含 F5 双重强化关键字', () => {
  const s = usingToolsSection();
  expect(s.name).toBe('UsingTools');
  expect(s.priority).toBe(40);
  // F5 双重强化：对应表里的专用工具名都要出现
  expect(s.content).toContain('ReadFile');
  expect(s.content).toContain('EditFile');
  expect(s.content).toContain('WriteFile');
  expect(s.content).toContain('Glob');
  expect(s.content).toContain('Grep');
  expect(s.content).toContain('Bash');
  // 「编辑前必先读」约定
  expect(s.content).toContain('ReadFile before editing');
});

test('sections 工厂 > toneStyleSection: priority=50', () => {
  const s = toneStyleSection();
  expect(s.name).toBe('ToneStyle');
  expect(s.priority).toBe(50);
});

test('sections 工厂 > outputEfficiencySection: priority=60', () => {
  const s = outputEfficiencySection();
  expect(s.name).toBe('TextOutput');
  expect(s.priority).toBe(60);
});

test('sections 工厂 > environmentSection: priority=70', () => {
  const s = environmentSection(envFull);
  expect(s.name).toBe('Environment');
  expect(s.priority).toBe(70);
});

test('environmentSection > 完整 env: 含全部条件行（Git branch / Model）', () => {
  const s = environmentSection(envFull);
  expect(s.content).toContain('# Environment');
  expect(s.content).toContain('Working directory: /home/user/project');
  expect(s.content).toContain('Platform: linux/x64');
  expect(s.content).toContain('Shell: bash');
  expect(s.content).toContain('Is git repo: true');
  expect(s.content).toContain('Git branch: main');
  expect(s.content).toContain('Model: glm-5.2');
  expect(s.content).toContain('Date: 2026-07-05');
});

test('environmentSection > 最小 env: 条件行省略（无 Git branch / 无 Model）', () => {
  const s = environmentSection(envMinimal);
  expect(s.content).toContain('# Environment');
  expect(s.content).toContain('Working directory: /tmp');
  expect(s.content).toContain('Platform: win32/x64');
  expect(s.content).toContain('Is git repo: false');
  expect(s.content).toContain('Date: 2026-07-05');
  // 关键：条件行必须省略而非留空
  expect(s.content).not.toContain('Git branch');
  expect(s.content).not.toContain('Model:');
});

test('environmentSection > git 仓库但分支为空: Git branch 行仍省略', () => {
  const env: EnvironmentContext = {
    ...envFull,
    gitBranch: '',
  };
  const s = environmentSection(env);
  expect(s.content).toContain('Is git repo: true');
  expect(s.content).not.toContain('Git branch');
});
