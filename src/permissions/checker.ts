/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : permissions/checker.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: 权限判定主干（ch15）——8 层流水线 + 会话级白名单 + 永久放行
 *
 *              PermissionChecker.check() 是 Agent 唯一调用入口。流水线
 *              顺序短路：Layer 0 plan 文件豁免 → Layer 1 plan 只读拦截 →
 *              Layer 2 安全命令 → Layer 3 危险命令 → Layer 4 沙箱 →
 *              Layer 4b 会话级 → Layer 5 规则引擎 → Layer 6 模式兜底。
 *              任一层产出 Allow 或 Deny 即短路返回；只有全部未拦且模式
 *              兜底为 Ask 时才进入人在回路。
 *
 *              mode 由调用方显式传入（取自 session.permissionMode），保证
 *              纯函数可测、避免双 source of truth。
 * ======================================================
 */

import { dirname, isAbsolute, relative, resolve } from 'node:path';

import type { PermissionMode } from '../conversation/session.js';
import { getPlanFilePath } from '../prompt/plan-mode.js';
import { CONTENT_FIELDS, DANGEROUS_PATTERNS, SAFE_PREFIXES } from './constants.js';
import { RuleEngine } from './rule-engine.js';
import { PathSandbox } from './sandbox.js';
import type { Decision, DecisionEffect, RuleEffect } from './types.js';

/**
 * 从工具参数抽取「内容」——命令串 / 路径 / 模式串
 *
 * 查 CONTENT_FIELDS[toolName] 取对应字段；typeof 防御非串；未知工具或
 * 字段缺失返回空串（空串不会误命中 glob 规则，符合 N7 安全默认）。
 * @param toolName - 工具名（PascalCase）
 * @param args - 工具调用参数
 * @returns 抽取的内容串；未知工具或字段缺失返回空串
 */
export function extractContent(
  toolName: string,
  args: Record<string, unknown>,
): string {
  const field = CONTENT_FIELDS[toolName];
  if (field === undefined) {
    return '';
  }
  const v = args[field];
  return typeof v === 'string' ? v : '';
}

/**
 * 安全只读命令判定（Layer 2 内部用）
 *
 * 元字符硬前置（N2）：先扫 6 类 shell 元字符（> | ; && $( 反引号），
 * 命中即判「不安全」返回 false，避免「cat … > /etc/shadow」这类白名单
 * 陷阱。元字符筛查通过后，与 SAFE_PREFIXES 做三种匹配：完全相等 /
 * 前缀+空格 / 前缀+制表符。
 * @param command - 命令串
 * @returns 命中安全前缀且无元字符返回 true
 */
function isSafeCommand(command: string): boolean {
  const trimmed = command.trim();
  if (trimmed === '') {
    return false;
  }
  // 元字符硬前置：含任一元字符即不放行（落到后续层多半 Ask 或被黑名单拦）
  if (/[>|;`]|\$\(|&&/.test(trimmed)) {
    return false;
  }
  return SAFE_PREFIXES.some(
    (p) =>
      trimmed === p ||
      trimmed.startsWith(p + ' ') ||
      trimmed.startsWith(p + '\t'),
  );
}

/**
 * 危险命令检测（Layer 3 内部用）
 *
 * 遍历内置 DANGEROUS_PATTERNS，首个命中返回其 reason；都未命中返回空串。
 * @param command - 命令串
 * @returns 命中模式的人类可读原因；未命中返回空串
 */
function detectDangerous(command: string): string {
  for (const p of DANGEROUS_PATTERNS) {
    if (p.re.test(command)) {
      return p.reason;
    }
  }
  return '';
}

/**
 * 模式兜底裁决（Layer 6 内部用，F7 矩阵，永不 deny）
 *
 * 四档模式 × 三类工具的矩阵，只产 Allow 或 Ask。Deny 只可能来自前面的
 * 黑名单 / 沙箱 / 规则 / plan 拦截 / HITL 拒绝层，模式兜底永不产 Deny。
 *
 * 注：plan 模式下 write/command 在 Layer 1 已被 deny，不会走到 Layer 6；
 * 但 modeDecide 函数本身对 plan 仍返回 ask（防御性，保持矩阵完整）。
 * @param mode - 权限模式
 * @param category - 工具分类
 * @returns Allow 或 Ask（永不 Deny）
 */
function modeDecide(
  mode: PermissionMode,
  category: 'read' | 'write' | 'command',
): DecisionEffect {
  switch (mode) {
    case 'bypassPermissions':
      // 全部放行：三类全 allow（黑名单 / 沙箱仍在前置层拦截）
      return 'allow';
    case 'acceptEdits':
      // 接受编辑：read / write allow，command ask
      return category === 'command' ? 'ask' : 'allow';
    case 'plan':
      // plan：read allow，write / command ask（实际被 Layer 1 拦）
      return category === 'read' ? 'allow' : 'ask';
    case 'default':
    default:
      // 默认：read allow，write / command ask
      return category === 'read' ? 'allow' : 'ask';
  }
}

/**
 * 判断 file_path 是否落在 plan 目录内（Layer 0 豁免用）
 *
 * 复用 ch13 解法：path.relative 判定，Windows 安全。planSlug 缺省时
 * 用通用 .smcode/plans/ 子串判断作降级。
 * @param workDir - 项目根
 * @param filePath - 待判定的文件路径
 * @param planSlug - 当前会话的 plan slug（可缺省）
 * @returns 落在 plan 目录内返回 true
 */
function isInsidePlanDir(
  workDir: string,
  filePath: string,
  planSlug?: string,
): boolean {
  const abs = resolve(workDir, filePath);
  if (planSlug !== undefined && planSlug !== '') {
    // 有 planSlug：精确比对 plan 文件所在目录（与 ch13 一致）
    const planDir = dirname(getPlanFilePath(workDir, planSlug));
    const rel = relative(planDir, abs);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  }
  // 降级：无 planSlug 时按通用 plan 目录前缀判断
  const planDir = resolve(workDir, '.smcode', 'plans');
  const rel = relative(planDir, abs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * 权限判定主干
 *
 * Agent 在 _executeTools 的每个工具调用分组执行前调 check()。8 层流水线
 * 顺序短路，每命中一层 return。workDir 决定沙箱根与规则文件位置，mode
 * 由调用方显式传入（不持有 session 引用，纯函数可测）。
 */
export class PermissionChecker {
  /** 项目根（沙箱根 + 规则文件目录基准） */
  private readonly workDir: string;
  /** 路径沙箱 */
  private readonly sandbox: PathSandbox;
  /** 三级规则引擎 */
  private readonly ruleEngine: RuleEngine;
  /** 会话级白名单（进程内 Set，不落盘） */
  private readonly sessionAllowed: Set<string>;

  /**
   * @param workDir - 项目根（决定沙箱根与规则文件位置）
   */
  constructor(workDir: string) {
    this.workDir = workDir;
    this.sandbox = new PathSandbox(workDir);
    this.ruleEngine = new RuleEngine(workDir);
    this.sessionAllowed = new Set();
  }

  /**
   * 8 层流水线判定（每命中一层 return）
   *
   * Layer 0: plan-file 豁免
   * Layer 1: plan-mode 只读拦截（吸收 ch13 _checkPlanModeBlock）
   * Layer 2: 安全命令快速放行
   * Layer 3: 危险命令黑名单（任何模式都拦）
   * Layer 4: 路径沙箱（含符号链接解析）
   * Layer 4b: 会话级放行
   * Layer 5: 规则引擎
   * Layer 6: 模式兜底（永不 deny）
   *
   * @param toolName - 工具名（PascalCase）
   * @param category - 工具分类（read / write / command，未知按 command）
   * @param args - 工具调用参数
   * @param mode - 当前权限模式
   * @param planSlug - 当前会话的 plan slug（Layer 0/1 判定 plan 目录用，可缺省）
   * @returns 判定结果（Allow / Deny / Ask + 原因）
   */
  public check(
    toolName: string,
    category: 'read' | 'write' | 'command',
    args: Record<string, unknown>,
    mode: PermissionMode,
    planSlug?: string,
  ): Decision {
    const content = extractContent(toolName, args);

    // Layer 0: plan-file 豁免——plan 模式下写工具且目标落在 plan 目录内 → allow
    // 基于 category（write）+ 路径判定，而非工具名硬编码：对齐 ch13 旧实现
    // （_checkPlanModeBlock 用 category + path 豁免，不限定具体工具名）。
    if (mode === 'plan' && category === 'write') {
      const fp = typeof args.file_path === 'string' ? args.file_path : '';
      if (fp !== '' && isInsidePlanDir(this.workDir, fp, planSlug)) {
        return { effect: 'allow', reason: 'Plan file write allowed in plan mode' };
      }
    }

    // Layer 1: plan-mode 只读拦截——吸收 ch13 _checkPlanModeBlock
    // plan 模式下非只读工具且非 plan 文件 → deny（文案与 ch13 一致）
    if (mode === 'plan' && category !== 'read') {
      return {
        effect: 'deny',
        reason:
          'plan mode is active — only read-only tools and writes to the plan file (in .smcode/plans/) are allowed. Tool was blocked.',
      };
    }

    // Layer 2: 安全命令快速放行（仅命令类，元字符已前置筛查）
    if (category === 'command' && isSafeCommand(content)) {
      return { effect: 'allow', reason: 'Safe read-only command' };
    }

    // Layer 3: 危险命令黑名单（任何模式都拦，bypassPermissions 也拦）
    if (category === 'command') {
      const dangerReason = detectDangerous(content);
      if (dangerReason !== '') {
        return {
          effect: 'deny',
          reason: `Dangerous command blocked: ${dangerReason}`,
        };
      }
    }

    // Layer 4: 路径沙箱（仅 read / write，且路径参数非空）
    if (category === 'read' || category === 'write') {
      const fp = String(args.file_path ?? args.path ?? '');
      if (fp !== '') {
        const sd = this.sandbox.check(fp);
        if (sd !== null) {
          return sd;
        }
      }
    }

    // Layer 4b: 会话级放行（进程内白名单）
    if (this.sessionAllowed.has(`${toolName}:${content}`)) {
      return { effect: 'allow', reason: 'Session allow: previously approved' };
    }

    // Layer 5: 规则引擎（三级 YAML 现读现匹配）
    const ruleEffect: RuleEffect | null = this.ruleEngine.evaluate(toolName, content);
    if (ruleEffect !== null) {
      return {
        effect: ruleEffect,
        reason: `Permission rule: ${ruleEffect}`,
      };
    }

    // Layer 6: 模式兜底（永不 deny）
    return { effect: modeDecide(mode, category), reason: `Mode: ${mode}` };
  }

  /**
   * 写入会话级白名单（HITL「本会话允许」调用，不落盘）
   *
   * 收录的「工具 + 内容」组合在本进程后续评估时直接 Allow；进程退出即失效。
   * @param toolName - 工具名
   * @param args - 工具调用参数（用于抽取内容）
   */
  public allowForSession(
    toolName: string,
    args: Record<string, unknown>,
  ): void {
    this.sessionAllowed.add(`${toolName}:${extractContent(toolName, args)}`);
  }

  /**
   * 写入本地级配置文件（HITL「永久允许」调用，跨重启生效，精确匹配）
   *
   * 取 extractContent，60 字符截断 + 末尾追加 '*'。这是「前缀精确」而非
   * 「全工具泛化」：让 git push origin main 持久化为 Bash(git push origin main*)，
   * 覆盖同前缀变体但不放行 rm -rf node_modules 这类无关命令。
   * @param toolName - 工具名
   * @param args - 工具调用参数（用于抽取内容）
   */
  public allowAlways(
    toolName: string,
    args: Record<string, unknown>,
  ): void {
    const content = extractContent(toolName, args);
    // 超 60 字符截断后加 '*'；否则末尾加 '*' 让 glob 匹配同前缀变体
    const pattern =
      content.length > 60 ? content.slice(0, 60) + '*' : content + '*';
    this.ruleEngine.appendLocalRule({ tool: toolName, pattern, effect: 'allow' });
  }

  /**
   * 给 HITL Dialog 用的工具动作描述
   *
   * 优先取 extractContent（命令串 / 路径 / 模式串）；空时把所有 args
   * 键值拼成 `k: v, k: v` 形式，每值 80 字符截断。
   * @param toolName - 工具名
   * @param args - 工具调用参数
   * @returns 可读的动作描述串
   */
  public describeToolAction(
    toolName: string,
    args: Record<string, unknown>,
  ): string {
    const content = extractContent(toolName, args);
    if (content !== '') {
      return content.length > 80 ? content.slice(0, 80) + '…' : content;
    }
    const parts = Object.entries(args).map(([k, v]) => {
      const s = typeof v === 'string' ? v : JSON.stringify(v);
      return `${k}: ${s.length > 80 ? s.slice(0, 80) + '…' : s}`;
    });
    return parts.join(', ');
  }
}
