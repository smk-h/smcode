/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : debug/logger.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: DEBUG 日志记录器——会话级 Markdown 文件，记录请求/响应与斜杠命令
 * ======================================================
 */

import { appendFileSync, mkdirSync } from 'node:fs';

import { join } from 'node:path';

import type { ChatMessage } from '../provider/types.js';

/** 斜杠命令类型（与 commands/types.ts 的判别字段同源） */
type CommandType = 'local' | 'prompt' | 'menu';

/**
 * DEBUG 日志记录器
 *
 * 会话级单例：一个会话对应一个 .smcode/log/YYYY-MM-DD-HHMMSS.md 文件。
 * 所有写入采用追加写（appendFileSync），每条记录即落盘（N1：不缓存整轮，
 * 避免大响应耗内存）。
 *
 * 错误隔离（N4）：所有公开方法内部自捕获异常，失败静默——绝不影响主对话
 * 流程。startSession 失败时设 _filePath=null，后续所有写入自动短路。
 */
export class DebugLogger {
  /** 日志根目录（如 .smcode/log） */
  private readonly _logDir: string;
  /** 当前会话日志文件完整路径（startSession 成功后赋值，失败时保持 null） */
  private _filePath: string | null;
  /** 会话级 messages 长度基线：上次记录 send 时的 messages 总长，用于增量计算 */
  private _lastMessagesLength: number;
  /** 当前 receive 的 chunk 计数（beginRequest 时重置为 0） */
  private _chunkCount: number;
  /** 上一个已记录的原始 chunk 引用——按原始 SSE 帧去重，避免同一 chunk 多次 yield 重复记录 */
  private _lastLoggedRaw: unknown;

  /**
   * @param logDir - 日志目录路径（如 .smcode/log）
   */
  constructor(logDir: string) {
    this._logDir = logDir;
    this._filePath = null;
    this._lastMessagesLength = 0;
    this._chunkCount = 0;
    this._lastLoggedRaw = undefined;
  }

  /**
   * 统一追加写入入口
   *
   * _filePath 为 null 时（startSession 未调用或失败）直接短路；
   * 写入异常静默吞掉（N4 错误隔离）。
   * @param text - 待追加的文本
   */
  private _append(text: string): void {
    if (this._filePath === null) {
      return;
    }
    try {
      appendFileSync(this._filePath, text, 'utf-8');
    } catch {
      // 静默：日志写入失败不得中断主对话
    }
  }

  /**
   * 把 Date 格式化为 YYYY-MM-DD-HHMMSS 文件名时间戳
   * @param date - 日期对象
   * @returns 文件名时间戳字符串
   */
  private _formatTimestamp(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day}-${hours}${minutes}${seconds}`;
  }

  /**
   * 创建会话日志文件
   *
   * 确保 logDir 存在（mkdirSync recursive），生成 YYYY-MM-DD-HHMMSS.md 文件名，
   * 写入会话标题头部。失败时设 _filePath=null，后续所有记录静默跳过。
   */
  public startSession(): void {
    try {
      mkdirSync(this._logDir, { recursive: true });
      const ts = this._formatTimestamp(new Date());
      this._filePath = join(this._logDir, `${ts}.md`);
      this._append(`# smcode DEBUG 日志\n\n> 会话开始: ${ts}\n\n`);
    } catch {
      // 创建失败：置 null 使后续写入全部短路
      this._filePath = null;
    }
  }

  /**
   * 记录一条普通文本用户消息
   *
   * 写入「## 用户输入的消息」二级标题 + 消息正文。
   * 不重置 _lastMessagesLength（基线会话级持续，见增量策略）。
   * @param text - 用户输入原文
   */
  public logUserMessage(text: string): void {
    this._append(`\n## 用户输入的消息\n\n${text}\n`);
  }

  /**
   * 记录一条斜杠命令的执行事件（标题）
   *
   * 写入「## 命令: /xxx」二级标题，后接命令原始输入与类型标注。
   * 不同类型命令在此只写「事件标题」：
   * - local：之后无 send/receive 段
   * - menu：选中/取消由 logMenuSelect / logMenuCancel 补记
   * - prompt：之后由 Agent 的 beginRequest/endRequest 写 send/receive
   *
   * @param commandName - 命令名（不含 /），如 "clear"
   * @param rawInput - 用户原始输入（含 /），如 "/clear"
   * @param type - 命令类型
   */
  public logCommand(
    commandName: string,
    rawInput: string,
    type: CommandType,
  ): void {
    this._append(`\n## 命令: /${commandName}\n\n- input: \`${rawInput}\`\n- type: \`${type}\`\n`);
  }

  /**
   * 记录 menu 类命令的菜单选中项
   *
   * 在最近一条 menu 命令标题下追加 selected 行。
   * @param label - 选中的菜单项显示文本
   */
  public logMenuSelect(label: string): void {
    this._append(`\n- selected: \`${label}\`\n`);
  }

  /**
   * 记录 menu 类命令的菜单取消
   *
   * 在最近一条 menu 命令标题下追加 cancelled 行。
   */
  public logMenuCancel(): void {
    this._append('\n- cancelled\n');
  }

  /**
   * 开始记录一次 API 请求（发送侧）
   *
   * 执行 messages 增量策略（会话级持续基线）：
   * - 基线为 0（会话首次）：完整展开 messages
   * - 基线非 0：messages 仅含 slice(baseline) 的新增条目，
   *   并在请求体上方标注「messages: 同上次共 K 条，本轮新增 M 条」
   *
   * 写完后更新 _lastMessagesLength，重置 _chunkCount 与去重引用。
   *
   * @param iteration - 当前 ReAct 迭代号（从 1 开始）
   * @param baseUrl - 请求基础链接（来自配置，不含 apiKey）
   * @param model - 模型名
   * @param body - 实际请求体对象（含 messages/stream/stream_options/tools 等）
   * @param messages - 本次请求的完整 messages 数组（用于增量计算）
   */
  public beginRequest(
    iteration: number,
    baseUrl: string,
    model: string,
    body: Record<string, unknown>,
    messages: ChatMessage[],
  ): void {
    try {
      const baseline = this._lastMessagesLength;
      const currentLength = messages.length;
      const bodyCopy: Record<string, unknown> = { ...body };

      // 增量策略：基线非 0 时 messages 仅保留新增条目
      let header = `\n### [迭代 ${iteration}] send json\n- link: ${baseUrl}\n- model: ${model}\n`;
      if (baseline > 0) {
        const newMessages = messages.slice(baseline);
        bodyCopy.messages = newMessages;
        header += `- messages: 同上次共 ${baseline} 条，本轮新增 ${newMessages.length} 条\n`;
      }

      const jsonStr = JSON.stringify(bodyCopy, null, 2);
      this._append(`${header}\`\`\`json\n${jsonStr}\n\`\`\`\n`);

      // 更新基线与计数器
      this._lastMessagesLength = currentLength;
      this._chunkCount = 0;
      this._lastLoggedRaw = undefined;
    } catch {
      // 序列化失败静默跳过
    }
  }

  /**
   * 记录一个接收到的原始 chunk
   *
   * 按原始 SSE 帧去重：同一 chunk 被多次 yield（content+thinking+tool_call）
   * 时只在首次到达记录一次，确保 chunk count 反映真实帧数。
   * @param rawChunk - Provider 透传的原始流式 chunk
   */
  public logChunk(rawChunk: unknown): void {
    // 引用去重：同一原始 chunk 多次 yield 只记一次
    if (rawChunk === this._lastLoggedRaw) {
      return;
    }
    this._lastLoggedRaw = rawChunk;
    this._chunkCount++;
    try {
      const jsonStr = JSON.stringify(rawChunk, null, 2);
      this._append(`\n#### chunk${this._chunkCount}\n\`\`\`json\n${jsonStr}\n\`\`\`\n`);
    } catch {
      // 序列化失败静默跳过
    }
  }

  /**
   * 结束当前请求的 receive 记录
   *
   * 写入 chunk 总数行。
   */
  public endRequest(): void {
    this._append(`\n#### chunk count: ${this._chunkCount}\n`);
  }

  /**
   * 标记当前请求被中断
   *
   * 先写 chunk count，再追加中断标注。
   */
  public endRequestInterrupted(): void {
    this._append(`\n#### chunk count: ${this._chunkCount}\n\n> ⚠ interrupted\n`);
  }
}
