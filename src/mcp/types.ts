/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : mcp/types.ts
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: ch17 MCP 面板与连接管理器共享的类型
 *              ——状态判别联合 / server 视图 / 工具视图
 * ======================================================
 */

/**
 * server 当前的连接状态（面板渲染与重连/禁用副作用都依据它）
 *
 * 四态：pending（连接中）/ connected（已连接）/ failed（连接失败）/ disabled（已禁用）。
 * pending 用于 /mcp 面板在异步连接未完成时立即展示 server（按配置文件构造），
 * 连接结果回来后更新为 connected/failed。不实现 needs-auth（涉及 OAuth，超出范围）。
 */
export type McpServerStatus =
  | { type: 'pending' } // … connecting（灰，连接中）
  | { type: 'connected' } // ✓ connected（绿）
  | { type: 'failed'; error: string } // ✗ failed（红），带原因供二级面板展示
  | { type: 'disabled' }; // ○ disabled（灰）

/**
 * 面板消费的工具视图（比 ch16 的 MCPTool 精简，只保留展示字段）
 */
export interface McpToolView {
  /** 完整名（mcp__<server>__<tool> 净化后） */
  fullName: string;
  /** 净化显示名（去掉 mcp__<server>__ 前缀的部分） */
  displayName: string;
  /** 工具描述（透传远端，可能为空串） */
  description: string;
  /** 远端参数 schema（透传，详情面板 Parameters 段用） */
  inputSchema: Record<string, unknown>;
}

/**
 * 面板与 hook 间传递的单个 server 完整信息
 *
 * 由 loader 产出（scope/configFilePath/transport/command/args/url）+
 * manager 补状态与工具（status/tools）共同构成。
 */
export interface McpServerEntry {
  /** server 名（命名空间 key） */
  name: string;
  /** 来源作用域：user → User MCPs 组，project → Project MCPs 组 */
  scope: 'user' | 'project';
  /** 来源配置文件绝对路径（面板 Config location 字段 + 分组标题注释用） */
  configFilePath: string;
  /** 传输类型：command 存在 → stdio；url 存在 → http */
  transport: 'stdio' | 'http';
  /** stdio：启动命令（http 为 undefined） */
  command?: string;
  /** stdio：参数数组（http 为 undefined） */
  args?: string[];
  /** http：远程地址（stdio 为 undefined） */
  url?: string;
  /** 当前连接状态 */
  status: McpServerStatus;
  /** 该 server 提供的工具（connected 时非空，其余态为空数组） */
  tools: McpToolView[];
}
