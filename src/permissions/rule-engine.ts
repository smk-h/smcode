/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : permissions/rule-engine.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: 三级配置规则引擎（ch15 Layer 5）
 *
 *              从用户级 / 项目级 / 本地级三个 JSON 文件读取 allow / deny
 *              规则，每次评估现读现匹配（让 HITL「永久允许」刚写完即生效）。
 *              规则形如「工具名(模式)」+ allow / deny，支持 glob 匹配；
 *              每层文件内按书写顺序「末条优先」，三层之间按
 *              用户级 → 项目级 → 本地级顺序逐层评估，先命中即返回。
 *
 *              任何读取 / 解析 / 格式错误都静默降级为空规则集（N5），
 *              绝不让评估器构造或执行抛错。
 * ======================================================
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import type { Rule, RuleEffect } from './types.js';

/**
 * glob 通配符匹配
 *
 * 把 pattern 编译为正则：先转义正则元字符，再把 `*` → `[^/]*`（不跨
 * 路径分隔符）、`?` → `[^/]`（单字符），整体首尾锚定。模式编译或匹配
 * 过程中的任何异常均视为不命中（返回 false），不影响后续规则评估。
 * @param pattern - glob 模式串
 * @param content - 待匹配的内容（命令串 / 路径 / 模式串）
 * @returns 完整匹配返回 true
 */
export function globMatch(pattern: string, content: string): boolean {
  // 先转义正则元字符（保留 * ? 作为通配符，后续替换）
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  // glob → 正则：* 不跨 /，? 单个非分隔符字符
  const re = escaped.replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
  try {
    return new RegExp(`^${re}$`).test(content);
  } catch {
    // 非法 pattern（如未闭合括号经转义后仍可能编译失败）→ 不命中
    return false;
  }
}

/** 规则字符串解析正则：`工具名(模式)`，工具名为 \w+，模式为任意非括号 */
const RULE_RE = /^(\w+)\((.+)\)$/;

/**
 * 从单个 JSON 文件加载规则列表（N5 五层防御）
 *
 * 读取失败 → []；JSON 解析失败 → []；顶层非数组 → []；
 * 单条不符合 `工具名(模式)` 格式或 effect 非 allow/deny → 跳过该条。
 * 绝不抛错，确保 evaluate 调用方零异常处理负担。
 * @param filePath - JSON 文件绝对路径
 * @returns 解析出的规则列表（可能为空）
 */
function loadRulesFile(filePath: string): Rule[] {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf-8');
  } catch {
    // 文件不存在 / 读失败 → 空规则集
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // JSON 语法错误 → 空规则集
    return [];
  }
  // 顶层非数组 → 空规则集
  if (!Array.isArray(parsed)) {
    return [];
  }
  const rules: Rule[] = [];
  for (const item of parsed) {
    // 条目须为对象，含 rule 字符串与 effect 字符串
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const record = item as Record<string, unknown>;
    const ruleStr = record.rule;
    const effect = record.effect;
    // effect 须为 'allow' 或 'deny'
    if (effect !== 'allow' && effect !== 'deny') {
      continue;
    }
    if (typeof ruleStr !== 'string') {
      continue;
    }
    // 解析 `工具名(模式)`
    const m = RULE_RE.exec(ruleStr);
    if (m === null) {
      continue;
    }
    rules.push({ tool: m[1], pattern: m[2], effect: effect as RuleEffect });
  }
  return rules;
}

/**
 * 三级配置规则引擎
 *
 * 构造时算好三个文件路径；evaluate 顺序遍历 [user, project, local]，
 * 每文件现读现匹配（让 appendLocalRule 刚写完就立即生效），文件内倒序
 * 遍历（last-rule-wins），首个命中返回其 effect。
 */
export class RuleEngine {
  /** 用户级配置：跨项目共享（~/.smcode/permissions.json） */
  private readonly userPath: string;
  /** 项目级配置：随项目走（<workDir>/.smcode/permissions.json） */
  private readonly projectPath: string;
  /** 本地级配置：个人覆盖，不提交（<workDir>/.smcode/permissions.local.json） */
  private readonly localPath: string;

  /**
   * @param workDir - 项目根（决定项目级与本地级文件位置）
   */
  constructor(workDir: string) {
    this.userPath = join(homedir(), '.smcode', 'permissions.json');
    this.projectPath = join(workDir, '.smcode', 'permissions.json');
    this.localPath = join(workDir, '.smcode', 'permissions.local.json');
  }

  /**
   * 评估单次工具调用的规则命中
   *
   * 顺序：用户级 → 项目级 → 本地级，先命中即返回。每层文件内按书写顺序
   * 倒序遍历（末条优先，同层后写覆盖前写）。tool 字段匹配工具名或 '*'。
   * @param toolName - 工具名（PascalCase）
   * @param content - 本次调用的内容（命令串 / 路径 / 模式串）
   * @returns 命中的 effect（'allow' | 'deny'）；未命中返回 null
   */
  public evaluate(toolName: string, content: string): RuleEffect | null {
    for (const filePath of [this.userPath, this.projectPath, this.localPath]) {
      const rules = loadRulesFile(filePath);
      // 倒序遍历：末条优先（同文件内后写的规则覆盖前面的）
      for (let i = rules.length - 1; i >= 0; i--) {
        const r = rules[i];
        if (r === undefined) {
          continue;
        }
        if ((r.tool === toolName || r.tool === '*') && globMatch(r.pattern, content)) {
          return r.effect; // 首个命中即返回（跨文件先命中即止）
        }
      }
    }
    return null;
  }

  /**
   * 向本地级配置文件追加一条规则（HITL「永久允许」调用）
   *
   * 立即生效（下次 evaluate 现读即命中），跨重启生效。用 read-modify-write
   * 重写整文件：先读现有规则（已解析的 Rule[]），把新规则追加，再序列化回
   * `rule: "Tool(pattern)"` 字符串格式 + effect 字段（与 loadRulesFile 解析
   * 的格式对齐，确保写入后能被自己读回来）。
   * @param rule - 待追加的规则
   */
  public appendLocalRule(rule: Rule): void {
    // 确保本地级目录存在（.smcode/ 可能尚未创建）
    mkdirSync(dirname(this.localPath), { recursive: true });
    const existing = loadRulesFile(this.localPath);
    existing.push(rule);
    // 序列化为 { rule: "Tool(pattern)", effect } 格式（与解析端对齐）
    const serialized = existing.map((r) => ({
      rule: `${r.tool}(${r.pattern})`,
      effect: r.effect,
    }));
    // JSON.stringify 带 2 空格缩进，便于人工阅读与编辑
    writeFileSync(this.localPath, JSON.stringify(serialized, null, 2), 'utf-8');
  }
}
