/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tools/types.ts
 * Author     : sumu
 * Date       : 2026/07/02
 * Version    : 0.0.0
 * Description: 工具层类型定义、安全取参、忽略目录集合与 glob 转正则工具
 * ======================================================
 */

/**
 * 将 glob 通配符模式编译为正则（替代 Bun.Glob）
 *
 * smcode 运行时是 Node.js，没有 Bun.Glob 内置 API；这里把 glob 模式编译成
 * 正则，供 GlobTool（匹配文件路径）与 GrepTool（include 过滤文件名）共用。
 *
 * @param pattern - glob 模式（双星跨层、单星单层），如扫描所有 ts 文件
 * @returns 锚定整条路径的正则（^...$）
 */
function globToRegex(pattern: string): RegExp {
  let re = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    // 双星 **：跨任意层目录（贪婪，含 /）；优先消费
    if (ch === '*' && pattern[i + 1] === '*') {
      re += '.*';
      i++; // 跳过第二个 *
      // 若紧跟 /，一并吃掉（.* 已覆盖目录分隔），避免 [^/]* 误判深层
      if (pattern[i + 1] === '/') {
        i++;
      }
      continue;
    }
    if (ch === '*') {
      // 单层通配：不含 /
      re += '[^/]*';
      continue;
    }
    if (ch === '?') {
      // 单字符通配：不含 /
      re += '[^/]';
      continue;
    }
    // 正则元字符转义
    if (/[.+^${}()|[\]\\]/.test(ch)) {
      re += '\\' + ch;
      continue;
    }
    re += ch;
  }
  return new RegExp(re + '$');
}

/** 工具安全分类——保序分批的依据：read 并发 / write·command 串行 */
export type ToolCategory = 'read' | 'write' | 'command';

/** 工具结果：成功内容或错误信息，永不抛异常 */
export interface ToolResult {
  /** 输出文本（成功内容或错误描述） */
  output: string;
  /** 是否为错误 */
  isError: boolean;
}

/** 工具执行上下文 */
export interface ToolContext {
  /** 工作目录（命令执行 cwd、相对路径基准） */
  workDir: string;
}

/**
 * 工具统一抽象
 *
 * name + description + schema() 三者拼成一个完整的 OpenAI function 对象。
 * 以 BashTool 为例，注册到模型时形如：
 *
 * ```json
 * {
 *   "name": "Bash",                       // ← Tool.name
 *   "description": "执行 shell 命令……",    // ← Tool.description（工具级）
 *   "parameters": {                       // ← Tool.schema() 返回值
 *     "type": "object",
 *     "properties": {
 *       "command": {
 *         "type": "string",
 *         "description": "The shell command to execute."   // 参数级 description
 *       },
 *       "timeout": {
 *         "type": "integer",
 *         "description": "Maximum execution time in seconds."
 *       }
 *     },
 *     "required": ["command"]
 *   }
 * }
 * ```
 *
 * 注意区分两层 description：
 * - 工具级（Tool.description）：描述整个工具用途，决定模型何时调用
 * - 参数级（schema().properties.x.description）：描述单个参数，决定模型如何填参
 */
export interface Tool {
  /** 工具名（PascalCase，如 ReadFile） */
  readonly name: string;
  /** 给模型看的描述 */
  readonly description: string;
  /** ch05 新增：安全分类（read 并发 / write·command 串行），保序分批的依据 */
  readonly category: ToolCategory;
  /**
   * ch16 新增：是否延迟加载
   *
   * 为 true 的工具默认不进系统提示词（getToolsForOpenAI 跳过），
   * 需经 ToolSearch 检索或 select 激活后才对模型可见。MCP 工具固定为 true；
   * 内置工具不声明此字段（undefined 按 falsy 处理，行为不变）。
   */
  readonly deferred?: boolean;
  /**
   * ch16 新增：是否系统内置工具
   *
   * 用于 ToolSearch 在 deferred 池中过滤——内置工具即使误标 deferred 也不会
   * 进检索池。内置工具可显式标记 true；MCP 工具留 undefined。
   */
  readonly system?: boolean;
  /** OpenAI function parameters 形态的 JSON Schema */
  schema(): Record<string, unknown>;
  /** 执行入口，永远 resolve ToolResult，不 reject */
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/** 常见无关目录集合（glob/grep 遍历时跳过整棵子树） */
export const SKIP_DIRS: Set<string> = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.next',
  '.nuxt',
  'dist',
  'build',
  '.smcode',
  'out',
  'vendor',
  '.venv',
  'venv',
]);

/**
 * 从 args 安全取字符串，缺失或类型错误时回退 fallback
 * @param args - 参数对象
 * @param key - 字段名
 * @param fallback - 缺省值，默认空串
 * @returns 取到的字符串或 fallback
 */
export function strArg(
  args: Record<string, unknown>,
  key: string,
  fallback = '',
): string {
  const value = args[key];
  return typeof value === 'string' ? value : fallback;
}

/**
 * 从 args 安全取整数，接受字符串数字
 * @param args - 参数对象
 * @param key - 字段名
 * @param fallback - 缺省值
 * @returns 取到的整数或 fallback
 */
export function intArg(
  args: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = args[key];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = parseInt(value, 10);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

/**
 * 从 args 安全取布尔
 * @param args - 参数对象
 * @param key - 字段名
 * @param fallback - 缺省值，默认 false
 * @returns 取到的布尔或 fallback
 */
export function boolArg(
  args: Record<string, unknown>,
  key: string,
  fallback = false,
): boolean {
  const value = args[key];
  if (typeof value === 'boolean') {
    return value;
  }
  return fallback;
}

/**
 * 判断单条相对路径是否匹配 glob 模式
 * @param relPath - 相对于搜索根的路径（用 / 分隔）
 * @param pattern - glob 模式
 * @returns 是否匹配
 */
export function matchGlob(relPath: string, pattern: string): boolean {
  return globToRegex(pattern).test(relPath);
}

// globToRegex 仅内部使用，通过 matchGlob 对外暴露；保留导出以便 Grep 直接取正则
export { globToRegex };
