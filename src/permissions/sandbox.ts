/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : permissions/sandbox.ts
 * Author     : sumu
 * Date       : 2026/07/06
 * Version    : 0.0.0
 * Description: 路径沙箱（ch15 Layer 4）——封堵文件类工具越界访问
 *
 *              把文件类工具的目标路径规整为绝对路径并解析符号链接后，
 *              与允许的根目录（项目根子树、临时目录子树）做前缀比对，
 *              落在允许根之外即判 Deny。符号链接解析封堵「项目内放一个
 *              指向项目外的软链接」的逃逸；断链 / 不存在路径降级为不解析
 *              （避免抛错）。前缀比对用 path.relative 而非裸 startsWith，
 *              Windows 安全（沿用 ch13 plan 模式拦截踩坑后的解法）。
 * ======================================================
 */

import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';

import type { Decision } from './types.js';

/**
 * 对一个路径做符号链接解析；失败（断链 / 不存在）时回退原值
 *
 * realpathSync 会抛 ENOENT / ELOOP 等——这里吞掉异常降级为不解析，
 * 让调用方继续用原绝对路径做前缀比对（断链路径多半本就落在允许根外）。
 * @param abs - 待解析的绝对路径
 * @returns 解析后的真实路径；失败时返回原值
 */
function resolveRoot(abs: string): string {
  try {
    return realpathSync(abs);
  } catch {
    // 断链 / 不存在 / 权限不足：降级为不解析，沿用原值
    return abs;
  }
}

/**
 * 判断 target 是否落在 root 目录内（含等于 root 本身）
 *
 * 用 path.relative 而非裸 startsWith 比对，避免 Windows 下反斜杠 /
 * 正斜杠不一致、`/foo` 误命中 `/foobar` 这类边界（ch13 plan 拦截踩过的坑）。
 * rel 为空串（target===root）或不以 '..' 开头且非绝对路径 → 在 root 内。
 * @param root - 允许根（已 realpath 规整）
 * @param target - 待判定路径（已 realpath 规整）
 * @returns 在 root 内返回 true
 */
function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * 路径沙箱
 *
 * 构造时以项目根 + 临时目录为允许根（两者都先 realpath 规整）；
 * check 时把目标路径绝对化 + realpath 后，逐个允许根做 isInside 比对，
 * 任一命中即放行（返回 null），全部不命中返回 Deny 决策。
 */
export class PathSandbox {
  /** 允许访问的根目录列表（均经 realpath 规整） */
  private readonly allowedRoots: string[];

  /**
   * @param projectDir - 项目根（工作目录），允许访问的根之一
   */
  constructor(projectDir: string) {
    // 对 projectDir 与 tmpdir 都做 realpath：若它们自身是软链，比对基准
    // 需与目标同态，否则会因一端解析一端未解析而误判
    this.allowedRoots = [resolveRoot(resolve(projectDir)), resolveRoot(resolve(tmpdir()))];
  }

  /**
   * 追加一个允许访问的根目录（绝对路径，realpath 规整后存入）
   * @param root - 待追加的根目录
   */
  public addRoot(root: string): void {
    this.allowedRoots.push(resolveRoot(resolve(root)));
  }

  /**
   * 检查路径是否落在允许根之内
   *
   * 流程：绝对化 → realpath 解析符号链接（断链降级）→ 逐根 isInside 比对。
   * @param filePath - 待检查的路径（可为相对 / 绝对）
   * @returns null 表示放行（在允许根内）；Decision 表示拒绝（带可读原因）
   */
  public check(filePath: string): Decision | null {
    const abs = resolve(filePath);
    // realpath 解析符号链接：封堵项目内指向外部的软链接逃逸；
    // 断链 / 不存在路径 realpath 抛错 → 降级为不解析，沿用 abs
    const real = resolveRoot(abs);
    for (const root of this.allowedRoots) {
      if (isInside(root, real)) {
        return null; // 命中任一允许根 → 放行
      }
    }
    return {
      effect: 'deny',
      reason: `Path ${filePath} is outside allowed directories`,
    };
  }
}
