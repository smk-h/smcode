/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : permissions/types.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: 权限系统共享类型定义（ch15）
 *
 *              纯类型文件，零运行时逻辑、零 import，便于 sandbox /
 *              rule-engine / checker 互相引用而不成环。
 * ======================================================
 */

/** 判定效果三态：放行 / 拒绝 / 询问（交人在回路） */
export type DecisionEffect = 'allow' | 'deny' | 'ask';

/** 单次权限判定的结果 */
export interface Decision {
  /** 判定效果（Allow / Deny / Ask） */
  effect: DecisionEffect;
  /** 人类可读的判定原因，deny 时用于回灌提示与 HITL Dialog 展示 */
  reason: string;
}

/** 人在回路用户选择四态（HITL 回调返回值） */
export type PermissionAction = 'allow' | 'allowSession' | 'allowAlways' | 'deny';

/** 规则效果二态（配置文件中的 allow / deny） */
export type RuleEffect = 'allow' | 'deny';

/** 单条配置规则（解析自 YAML 的 `Tool(pattern)` 字符串） */
export interface Rule {
  /** 工具名（PascalCase，或 '*' 通配所有工具） */
  tool: string;
  /** glob 模式串（匹配工具调用的「内容」） */
  pattern: string;
  /** 命中时的效果 */
  effect: RuleEffect;
}

/** 危险命令模式条目（内置常量数组元素） */
export interface DangerousPattern {
  /** 匹配命令串的正则（构造为常量，不暴露编译入口） */
  re: RegExp;
  /** 命中时的人类可读原因（用于 Deny 回灌与 HITL 展示） */
  reason: string;
}
