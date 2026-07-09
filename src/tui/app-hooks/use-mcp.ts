/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/use-mcp.ts
 * Author     : sumu
 * Date       : 2026/07/07
 * Version    : 0.0.0
 * Description: ch16 MCP 启动连接 Hook——异步发现并注册 MCP 工具到注册中心
 *              ch17：McpInfo.servers 改为 McpServerEntry[]（含 connected/failed/disabled 三态）
 * ======================================================
 */

import { useEffect, useRef, useState } from 'react';

import type { MCPServerConfig } from '../../config/types.js';
import { MCPManager } from '../../mcp/manager.js';
import type { McpServerEntry, McpServerStatus } from '../../mcp/types.js';
import { MCPToolWrapper } from '../../mcp/tool-wrapper.js';
import type { ToolRegistry } from '../../tools/registry.js';
import type { ConversationSession } from '../../conversation/session.js';

/**
 * 由配置立即构造一个 pending 态（连接中）的 server 视图
 *
 * /mcp 面板在异步连接未完成时用此构造初始列表，让用户立刻看到所有配置的 server
 * （状态为 connecting…），连接结果回来后再更新为 connected/failed/disabled。
 * @param cfg - server 配置
 * @returns pending 态的 McpServerEntry（tools 为空）
 */
function buildPendingEntry(cfg: MCPServerConfig): McpServerEntry {
  const transport: 'stdio' | 'http' = cfg.command !== undefined ? 'stdio' : 'http';
  const status: McpServerStatus = cfg.disabled === true
    ? { type: 'disabled' }
    : { type: 'pending' };
  return {
    name: cfg.name,
    scope: cfg.scope ?? 'project',
    configFilePath: cfg.configFilePath ?? '',
    transport,
    command: transport === 'stdio' ? cfg.command : undefined,
    args: transport === 'stdio' ? cfg.args : undefined,
    url: transport === 'http' ? cfg.url : undefined,
    status,
    tools: [],
  };
}

/**
 * MCP 概览信息（供 /status 命令读取；/mcp 面板直接从 useMcpPanel 取 servers）
 *
 * ch17：servers 改为 McpServerEntry[]（全量含三态），取代 ch16 的 string[]。
 * 删掉扁平 tools 列表（面板改从 server.tools 取，按 server 分组展示）。
 */
export interface McpInfo {
  /** 全部 server 视图（含 connected/failed/disabled，按配置顺序） */
  servers: McpServerEntry[];
  /** 已注册到 registry 的工具总数（仅 connected server 的工具计入） */
  toolCount: number;
}

/** useMcp 入参 */
export interface UseMcpParams {
  /** 工具注册中心（连接成功后把 MCPToolWrapper 注册进去） */
  registry: ToolRegistry;
  /** 会话历史（注入 server instructions） */
  session: ConversationSession;
  /** MCP server 配置列表（来自三层合并） */
  mcpServers: MCPServerConfig[];
}

/** useMcp 返回值 */
export interface UseMcpResult {
  /** MCP 概览，无配置时为 null；有配置则含全部 server（含 failed/disabled） */
  mcpInfo: McpInfo | null;
  /** ch17：MCPManager 引用（供 useMcpPanel 调 reconnect/disable/enable） */
  manager: MCPManager | null;
}

/**
 * MCP 启动连接 Hook
 *
 * 在会话就绪后 fire-and-forget 调用 MCPManager.connectAll：
 * - 连接成功的工具包装成 MCPToolWrapper 注册进 registry（deferred，默认不进提示词）；
 * - server 提供的使用说明作为 system-reminder 注入会话历史；
 * - 全部 server（含失败/禁用）写入 mcpInfo，驱动 /mcp 面板与 /status 渲染。
 *
 * ch17：不再用 system-reminder 告知连接错误——面板会直接显示 failed 态。
 * cancelled 守卫防止 React 严格模式下 useEffect 跑两次导致重复注入。
 *
 * @param params - 入参对象
 * @returns MCP 概览信息 + manager 引用
 */
export function useMcp({ registry, session, mcpServers }: UseMcpParams): UseMcpResult {
  const managerRef = useRef<MCPManager | null>(null);
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);

  useEffect(() => {
    // 无配置直接跳过，不创建 manager
    if (mcpServers.length === 0) {
      return;
    }

    // 立即用配置构造 pending 态列表——/mcp 面板无需等连接完成即可展示所有 server
    // disabled 态的 server 直接标 disabled（不进连接流程）
    setMcpInfo({
      servers: mcpServers.map(buildPendingEntry),
      toolCount: 0,
    });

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

      // server 使用说明作为 system-reminder 注入会话历史
      for (const { serverName, text } of result.instructions) {
        session.addSystemReminder(`# MCP Server: ${serverName}\n${text}`);
      }

      // ch17：连接完成后用真实状态（connected/failed/disabled）覆盖 pending 态
      setMcpInfo({
        servers: result.servers,
        toolCount: result.tools.length,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [mcpServers, registry, session]);

  return { mcpInfo, manager: managerRef.current };
}
