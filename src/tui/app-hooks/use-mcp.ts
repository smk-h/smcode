/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/use-mcp.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ch16 MCP 启动连接 Hook——异步发现并注册 MCP 工具到注册中心
 * ======================================================
 */

import { useEffect, useRef, useState } from 'react';

import type { MCPServerConfig } from '../../config/types.js';
import { MCPManager } from '../../mcp/manager.js';
import { MCPToolWrapper } from '../../mcp/tool-wrapper.js';
import type { ToolRegistry } from '../../tools/registry.js';
import type { ConversationSession } from '../../conversation/session.js';

/**
 * 一条 MCP 工具摘要（/mcp 命令展示用，仅保留可读字段）
 */
export interface McpToolEntry {
  /** 来源 server 名 */
  serverName: string;
  /** 远端原始工具名（未净化的，对用户最友好） */
  name: string;
  /** 工具描述（透传，可能为空） */
  description: string;
}

/**
 * MCP 概览信息（供 /mcp、/status 命令读取）
 */
export interface McpInfo {
  /** 已连接的 server 名列表 */
  servers: string[];
  /** 已注册的工具总数 */
  toolCount: number;
  /** 工具清单（按发现顺序，/mcp 命令按 server 分组展示） */
  tools: McpToolEntry[];
}

/** useMcp 入参 */
export interface UseMcpParams {
  /** 工具注册中心（连接成功后把 MCPToolWrapper 注册进去） */
  registry: ToolRegistry;
  /** 会话历史（注入 server instructions 与错误提醒） */
  session: ConversationSession;
  /** MCP server 配置列表（来自三层合并） */
  mcpServers: MCPServerConfig[];
}

/** useMcp 返回值 */
export interface UseMcpResult {
  /** MCP 概览，无连接或连接未完成时为 null */
  mcpInfo: McpInfo | null;
}

/**
 * MCP 启动连接 Hook
 *
 * 在会话就绪后 fire-and-forget 调用 MCPManager.connectAll：
 * - 连接成功的工具包装成 MCPToolWrapper 注册进 registry（deferred，默认不进提示词）；
 * - 失败的 server 以一条 system-reminder 提示用户；
 * - server 提供的使用说明作为 system-reminder 注入会话历史。
 *
 * 不阻塞会话进入：连接在后台异步进行，结果回来时才注册 + 推消息。
 * cancelled 守卫防止 React 严格模式下 useEffect 跑两次导致重复注入。
 *
 * @param params - 入参对象
 * @returns MCP 概览信息
 */
export function useMcp({ registry, session, mcpServers }: UseMcpParams): UseMcpResult {
  const managerRef = useRef<MCPManager | null>(null);
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);

  useEffect(() => {
    // 无配置直接跳过，不创建 manager
    if (mcpServers.length === 0) {
      return;
    }

    const mgr = new MCPManager();
    managerRef.current = mgr;
    // 严格模式守卫：避免 cleanup 后 then 仍执行导致重复注册/注入
    let cancelled = false;

    mgr.connectAll(mcpServers).then((result) => {
      if (cancelled) {
        return;
      }

      // 把成功发现的工具包装成 MCPToolWrapper 注册进 registry
      for (const { serverName, tool } of result.tools) {
        const client = mgr.getClient(serverName);
        if (client !== undefined) {
          registry.register(new MCPToolWrapper(client, serverName, tool));
        }
      }

      // 失败的 server 以一条 system-reminder 提示用户
      if (result.errors.length > 0) {
        const errorSummary = result.errors
          .map((e) => `${e.serverName}: ${e.error}`)
          .join('; ');
        session.addSystemReminder(`MCP errors: ${errorSummary}`);
      }

      // 有成功连接的 server 时更新概览状态（驱动 /mcp、/status 重绘）
      if (result.servers.length > 0) {
        setMcpInfo({
          servers: result.servers,
          toolCount: result.tools.length,
          tools: result.tools.map(({ serverName, tool }) => ({
            serverName,
            name: tool.name,
            description: tool.description,
          })),
        });
      }

      // server 使用说明作为 system-reminder 注入会话历史
      for (const { serverName, text } of result.instructions) {
        session.addSystemReminder(`# MCP Server: ${serverName}\n${text}`);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [mcpServers, registry, session]);

  return { mcpInfo };
}
