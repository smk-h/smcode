/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : prompt/builder.ts
 * Author     : sumu
 * Date       : 2026/07/05
 * Version    : 0.0.0
 * Description: 模块化系统提示装配器——PromptBuilder + 环境探测 + buildSystemPrompt
 *
 *              装配流程：8 个固定 Section + 可选空槽（Skills/Custom/Memory），
 *              按 priority 升序拼接，模块间以空行分隔，空 content 自动跳过。
 * ======================================================
 */

import { execSync } from 'node:child_process';

import { arch, platform } from 'node:os';

import type { EnvironmentContext, Section } from './sections.js';
import {
  doingTasksSection,
  environmentSection,
  executingActionsSection,
  identitySection,
  outputEfficiencySection,
  systemSection,
  toneStyleSection,
  usingToolsSection,
} from './sections.js';

/**
 * 模块化系统提示装配器
 *
 * 收集若干 Section，build 时按 priority 升序排序、trim、过滤空内容、
 * 以 '\n\n' 拼接成完整字符串。链式 add 支持「挂载即扩展」。
 */
export class PromptBuilder {
  /** 已挂载的 Section 列表（保持插入顺序，build 时再排序） */
  private _sections: Section[] = [];

  /**
   * 追加一个 Section
   * @param s - Section 三元组
   * @returns this（支持链式调用）
   */
  public add(s: Section): this {
    this._sections.push(s);
    return this;
  }

  /**
   * 装配完整系统提示字符串
   *
   * 三步保证空 content 被自动跳过、无连续空行：
   * 1. 按 priority 升序排序（数值越小越靠前）
   * 2. 各 content.trim() 去除首尾空白
   * 3. filter(Boolean) 过滤空串
   * 4. join('\n\n') 以空行分隔
   * @returns 装配后的完整系统提示
   */
  public build(): string {
    const sorted = [...this._sections].sort((a, b) => a.priority - b.priority);
    return sorted
      .map((s) => s.content.trim())
      .filter(Boolean)
      .join('\n\n');
  }
}

/**
 * 探测运行环境（含 git 状态外调）
 *
 * 注意：本函数有副作用（execSync 调 git、new Date 取当日），不是纯函数；
 * 调用方应在会话初始化时调一次、缓存结果，不在每轮重复调用。
 * 任一项取不到（非 Git 目录、git 不可用）时降级（留空/省略），不中断。
 * @param workDir - 工作目录
 * @returns 环境上下文
 */
export function detectEnvironment(workDir: string): EnvironmentContext {
  const env: EnvironmentContext = {
    workDir,
    os: platform(),
    arch: arch(),
    shell: process.env.SHELL ?? 'bash',
    isGitRepo: false,
    gitBranch: '',
    model: '',
    date: new Date().toISOString().split('T')[0]!,
  };

  // git 探测：两条短命令，catch 分支兜底（非仓库 / git 不可用）
  try {
    const result = execSync('git rev-parse --is-inside-work-tree', {
      cwd: workDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf-8',
    }).trim();
    if (result === 'true') {
      env.isGitRepo = true;
      env.gitBranch = execSync('git rev-parse --abbrev-ref HEAD', {
        cwd: workDir,
        stdio: ['pipe', 'pipe', 'pipe'],
        encoding: 'utf-8',
      }).trim();
    }
  } catch {
    // 非 git 目录或 git 不可用：保持默认值（isGitRepo=false / gitBranch=''）
  }

  return env;
}

/** 可选模块的入参——三个槽位本章不接入真实数据源，传入则装配 */
export interface BuildOptions {
  /** 已激活 Skill 段（priority=90） */
  skillSection?: string;
  /** 自定义指令段（priority=95） */
  customInstructions?: string;
  /** 长期记忆段（priority=100） */
  memorySection?: string;
}

/**
 * 装配完整系统提示（纯函数：同一 env+opts 跨调用结果逐字节相等）
 *
 * 固定装配 8 个 Section（Identity … Environment）；opts 的三个字段非空时
 * 分别 add priority=90/95/100 的可选 Section。函数体只读入参，无 Date.now /
 * 无随机源 / 无全局可变状态，保证 N1/F8 缓存确定性。
 * @param env - 环境上下文
 * @param opts - 可选模块（默认空对象）
 * @returns 装配后的完整系统提示
 */
export function buildSystemPrompt(
  env: EnvironmentContext,
  opts: BuildOptions = {},
): string {
  const builder = new PromptBuilder();
  // 8 个固定 Section，按 priority 升序
  builder.add(identitySection());
  builder.add(systemSection());
  builder.add(doingTasksSection());
  builder.add(executingActionsSection());
  builder.add(usingToolsSection());
  builder.add(toneStyleSection());
  builder.add(outputEfficiencySection());
  builder.add(environmentSection(env));

  // 可选空槽：本章不接入真实数据源，传入非空才装配
  if (opts.skillSection) {
    builder.add({ name: 'Skills', priority: 90, content: opts.skillSection });
  }
  if (opts.customInstructions) {
    builder.add({
      name: 'CustomInstructions',
      priority: 95,
      content: opts.customInstructions,
    });
  }
  if (opts.memorySection) {
    builder.add({ name: 'Memory', priority: 100, content: opts.memorySection });
  }

  return builder.build();
}
