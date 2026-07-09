/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/use-mcp-panel.ts
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: ch17 /mcp 面板编排 hook——状态机 + 各级 Enter/Esc 跳转 + 重连/禁用副作用
 * ======================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { setMcpServerDisabled } from '../../config/loader.js';
import type { MCPServerConfig } from '../../config/types.js';
import { MCPManager } from '../../mcp/manager.js';
import { sanitizeName } from '../../mcp/tool-wrapper.js';
import type { McpServerEntry, McpServerStatus } from '../../mcp/types.js';
import { MCPToolWrapper } from '../../mcp/tool-wrapper.js';
import type { MCPTool } from '../../mcp/client.js';
import type { ToolRegistry } from '../../tools/registry.js';

/** MCP 面板当前所处层级（驱动渲染哪一级组件） */
export type MCPViewState =
  | { type: 'list' } // 一级
  | { type: 'server-menu'; serverName: string } // 二级
  | { type: 'tools'; serverName: string } // 三级
  | { type: 'tool-detail'; serverName: string; toolIndex: number } // 四级
  | { type: 'reconnecting'; serverName: string }; // 重连中转

/** useMcpPanel 入参 */
export interface UseMcpPanelParams {
  /** server 列表（来自 useMcp.mcpInfo.servers，每次状态变化都重渲染） */
  servers: McpServerEntry[];
  /** MCPManager 引用（用于 reconnect/disable/enable） */
  manager: MCPManager | null;
  /** server 配置（用于 reconnect/enable 时传 config，以及 disable 取 configFilePath） */
  configs: MCPServerConfig[];
  /** 工具注册中心（disable 时注销工具，enable 时注册） */
  registry: ToolRegistry;
  /** 追加提示到展示流（成功/失败消息） */
  onAnnounce: (msg: string) => void;
}

/** useMcpPanel 对外暴露的能力集 */
export interface McpPanelApi {
  /** 面板是否激活（供 app.tsx 的 isMenuOpen 让位 + 条件渲染） */
  readonly isOpen: boolean;
  /** 当前面板状态机（null 表示关闭） */
  readonly viewState: MCPViewState | null;
  /** server 列表（供一级面板渲染） */
  readonly servers: McpServerEntry[];
  /** 一级：当前选中 server 的全局索引 */
  readonly selectedServerIndex: number;
  /** 二级：当前选中的操作项索引 */
  readonly selectedActionIndex: number;
  /** 三级：当前选中的工具索引 */
  readonly selectedToolIndex: number;
  /** 打开一级面板（/mcp 命令触发） */
  readonly openList: () => void;
  /** 关闭整个面板（Esc 在一级面板时） */
  readonly closePanel: () => void;
  /** 一级：移动选中（delta = -1 上、+1 下，循环） */
  readonly moveServer: (delta: number) => void;
  /** 一级 → 二级（按当前选中索引进入 server 菜单） */
  readonly selectServerByIndex: (index: number) => void;
  /** 二级：移动操作项选中（循环） */
  readonly moveAction: (delta: number) => void;
  /** 二级：执行操作（tools / reconnect / toggle-enabled） */
  readonly selectAction: (action: 'tools' | 'reconnect' | 'toggle-enabled') => void;
  /** 二级：Esc 返回一级 */
  readonly backToList: () => void;
  /** 三级：移动工具选中（循环） */
  readonly moveTool: (delta: number) => void;
  /** 三级 → 四级（按当前选中索引进入工具详情） */
  readonly selectToolByIndex: (toolIndex: number) => void;
  /** 三级：Esc 返回二级 */
  readonly backToServerMenuFromTools: () => void;
  /** 四级：Esc 返回三级 */
  readonly backToTools: () => void;
}

/** 按名查 server 视图（面板各层级定位用） */
function findServer(
  servers: readonly McpServerEntry[],
  name: string,
): McpServerEntry | undefined {
  return servers.find((s) => s.name === name);
}

/** 按名查 server 配置（reconnect/enable 连接用） */
function findConfig(
  configs: readonly MCPServerConfig[],
  name: string,
): MCPServerConfig | undefined {
  return configs.find((c) => c.name === name);
}

/**
 * /mcp 面板编排 hook
 *
 * 持有面板状态机（list / server-menu / tools / tool-detail / reconnecting），
 * 统一管理各级的选中索引与 Enter/Esc 跳转，并把 Reconnect / Disable / Enable
 * 的异步副作用（持久化 + 运行时连接 + 工具注册/注销 + 状态刷新）收敛于此。
 *
 * 设计要点：
 * - server 列表来自 useMcp，hook 内部用 ref 持有最新值供异步副作用读取（避免闭包陈旧）；
 * - manager/configs/registry/onAnnounce 同样走 ref，避免 effect 依赖抖动；
 * - 重连/禁用/启用是异步的，完成后调内部 refresh 更新 servers state 驱动重渲染。
 *
 * @param params - 入参
 * @returns 面板能力集
 */
export function useMcpPanel(params: UseMcpPanelParams): McpPanelApi {
  const { servers: externalServers, registry, onAnnounce } = params;

  const [viewState, setViewState] = useState<MCPViewState | null>(null);
  // servers 同时来自两路：① useMcp 异步连接完成后的外部更新；
  // ② 重连/禁用/启用副作用产生的局部更新。内部 state 做合并出口。
  const [servers, setServers] = useState<McpServerEntry[]>(externalServers);
  const [selectedServerIndex, setSelectedServerIndex] = useState(0);
  const [selectedActionIndex, setSelectedActionIndex] = useState(0);
  const [selectedToolIndex, setSelectedToolIndex] = useState(0);

  // 同步外部 servers 变化（useMcp 连接完成后 mcpInfo.servers 才有值）
  // 用 useEffect 而非直接 derived，是因为重连/禁用副作用也要写这个 state，
  // 外部更新需覆盖内部（连接结果是 source of truth）。
  useEffect(() => {
    setServers(externalServers);
  }, [externalServers]);

  // ref 持有最新依赖，供异步副作用读取（避免闭包陈旧值）
  const serversRef = useRef(servers);
  serversRef.current = servers;
  const managerRef = useRef(params.manager);
  managerRef.current = params.manager;
  const configsRef = useRef(params.configs);
  configsRef.current = params.configs;
  const registryRef = useRef(registry);
  registryRef.current = registry;
  const announceRef = useRef(onAnnounce);
  announceRef.current = onAnnounce;

  /** 把新状态刷进 servers（驱动面板重渲染） */
  const applyServerUpdate = useCallback(
    (name: string, status: McpServerStatus, tools: MCPTool[]): void => {
      const prev = serversRef.current;
      const cfg = findConfig(configsRef.current, name);
      const next = prev.map((s) => {
        if (s.name !== name) {
          return s;
        }
        // 重算工具视图（成功时有工具，失败/禁用时清空）
        const toolViews =
          status.type === 'connected'
            ? tools.map((t) => ({
              fullName: sanitizeName(name, t.name),
              displayName: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            }))
            : [];
        return { ...s, status, tools: toolViews };
      });
      serversRef.current = next;
      setServers(next);
      // 同步更新 configs 中的 disabled 标记（持久化已写，内存态也跟上）
      if (cfg !== undefined) {
        cfg.disabled = status.type === 'disabled' ? true : undefined;
      }
    },
    [],
  );

  /** 打开一级面板 */
  const openList = useCallback((): void => {
    setViewState({ type: 'list' });
    setSelectedServerIndex(0);
    setSelectedActionIndex(0);
    setSelectedToolIndex(0);
  }, []);

  /** 关闭整个面板 */
  const closePanel = useCallback((): void => {
    setViewState(null);
  }, []);

  /** 一级：移动选中（循环） */
  const moveServer = useCallback(
    (delta: number): void => {
      const len = serversRef.current.length;
      if (len === 0) {
        return;
      }
      setSelectedServerIndex((prev) => (prev + delta + len) % len);
    },
    [],
  );

  /** 一级 → 二级 */
  const selectServerByIndex = useCallback(
    (index: number): void => {
      const target = serversRef.current[index];
      if (target === undefined) {
        return;
      }
      setViewState({ type: 'server-menu', serverName: target.name });
      setSelectedActionIndex(0);
    },
    [],
  );

  /** 二级：移动操作项选中（循环） */
  const moveAction = useCallback(
    (delta: number): void => {
      // 操作项数量依赖当前 server 状态，最大 3（View tools/Reconnect/Disable）
      // 用 3 作为上限循环边界，组件渲染时按实际 actions 数过滤选中
      setSelectedActionIndex((prev) => (prev + delta + 3) % 3);
    },
    [],
  );

  /** 二级 → 三级（View tools） */
  const selectAction = useCallback(
    (action: 'tools' | 'reconnect' | 'toggle-enabled'): void => {
      const vs = viewState;
      if (vs?.type !== 'server-menu') {
        return;
      }
      const serverName = vs.serverName;

      if (action === 'tools') {
        setViewState({ type: 'tools', serverName });
        setSelectedToolIndex(0);
        return;
      }

      if (action === 'reconnect') {
        // 切到重连中转态，异步执行
        setViewState({ type: 'reconnecting', serverName });
        const mgr = managerRef.current;
        const cfg = findConfig(configsRef.current, serverName);
        if (mgr === null || cfg === undefined) {
          announceRef.current(`无法重连 "${serverName}"：缺少 manager 或配置`);
          setViewState({ type: 'server-menu', serverName });
          return;
        }
        // 重连前先注销旧工具（若有），成功后重新注册
        unregisterServerTools(registryRef.current, serverName);
        void mgr.reconnect(serverName, cfg).then((res) => {
          if (res.status.type === 'connected') {
            // 注册新工具
            for (const tool of res.tools) {
              const client = mgr.getClient(serverName);
              if (client !== undefined) {
                registryRef.current.register(
                  new MCPToolWrapper(client, serverName, tool),
                );
              }
            }
            announceRef.current(`已重连 MCP server "${serverName}"`);
          } else {
            const reason =
              res.status.type === 'failed' ? res.status.error : '未知原因';
            announceRef.current(`重连 "${serverName}" 失败：${reason}`);
          }
          applyServerUpdate(serverName, res.status, res.tools);
          setViewState({ type: 'server-menu', serverName });
        });
        return;
      }

      // toggle-enabled：disabled → enable；其余 → disable
      const server = findServer(serversRef.current, serverName);
      const isDisabled = server?.status.type === 'disabled';
      if (isDisabled) {
        // enable
        const cfg = findConfig(configsRef.current, serverName);
        const mgr = managerRef.current;
        if (cfg === undefined || mgr === null) {
          announceRef.current(`无法启用 "${serverName}"：缺少 manager 或配置`);
          return;
        }
        // 持久化移除 disabled
        try {
          if (cfg.configFilePath !== undefined) {
            setMcpServerDisabled(serverName, false, cfg.configFilePath);
          }
        } catch (err) {
          announceRef.current(
            `写入配置失败：${(err as Error).message}`,
          );
          return;
        }
        // 运行时连接
        void mgr.enable(serverName, cfg).then((res) => {
          if (res.status.type === 'connected') {
            for (const tool of res.tools) {
              const client = mgr.getClient(serverName);
              if (client !== undefined) {
                registryRef.current.register(
                  new MCPToolWrapper(client, serverName, tool),
                );
              }
            }
            announceRef.current(`已启用 MCP server "${serverName}"`);
          } else {
            const reason =
              res.status.type === 'failed' ? res.status.error : '未知原因';
            announceRef.current(`启用 "${serverName}" 失败：${reason}`);
          }
          applyServerUpdate(serverName, res.status, res.tools);
          setViewState({ type: 'list' });
        });
      } else {
        // disable
        const cfg = findConfig(configsRef.current, serverName);
        if (cfg?.configFilePath === undefined) {
          announceRef.current(`无法禁用 "${serverName}"：缺少来源文件路径`);
          return;
        }
        // 持久化写入 disabled
        try {
          setMcpServerDisabled(serverName, true, cfg.configFilePath);
        } catch (err) {
          announceRef.current(`写入配置失败：${(err as Error).message}`);
          return;
        }
        // 运行时断开 + 注销工具
        const mgr = managerRef.current;
        if (mgr !== null) {
          void mgr.disable(serverName);
        }
        unregisterServerTools(registryRef.current, serverName);
        applyServerUpdate(serverName, { type: 'disabled' }, []);
        announceRef.current(`已禁用 MCP server "${serverName}"`);
        setViewState({ type: 'list' });
      }
    },
    [viewState, applyServerUpdate],
  );

  /** 二级 Esc → 一级 */
  const backToList = useCallback((): void => {
    setViewState({ type: 'list' });
  }, []);

  /** 三级：移动工具选中（循环） */
  const moveTool = useCallback(
    (delta: number): void => {
      const vs = viewState;
      if (vs?.type !== 'tools') {
        return;
      }
      const server = findServer(serversRef.current, vs.serverName);
      const len = server?.tools.length ?? 0;
      if (len === 0) {
        return;
      }
      setSelectedToolIndex((prev) => (prev + delta + len) % len);
    },
    [viewState],
  );

  /** 三级 → 四级 */
  const selectToolByIndex = useCallback(
    (toolIndex: number): void => {
      const vs = viewState;
      if (vs?.type !== 'tools') {
        return;
      }
      setViewState({
        type: 'tool-detail',
        serverName: vs.serverName,
        toolIndex,
      });
    },
    [viewState],
  );

  /** 三级 Esc → 二级 */
  const backToServerMenuFromTools = useCallback((): void => {
    const vs = viewState;
    if (vs?.type === 'tools' || vs?.type === 'tool-detail') {
      setViewState({ type: 'server-menu', serverName: vs.serverName });
    }
  }, [viewState]);

  /** 四级 Esc → 三级 */
  const backToTools = useCallback((): void => {
    const vs = viewState;
    if (vs?.type === 'tool-detail') {
      setViewState({ type: 'tools', serverName: vs.serverName });
    }
  }, [viewState]);

  return {
    isOpen: viewState !== null,
    viewState,
    servers,
    selectedServerIndex,
    selectedActionIndex,
    selectedToolIndex,
    openList,
    closePanel,
    moveServer,
    selectServerByIndex,
    moveAction,
    selectAction,
    backToList,
    moveTool,
    selectToolByIndex,
    backToServerMenuFromTools,
    backToTools,
  };
}

/**
 * 注销某 server 的全部 MCP 工具（禁用 / 重连前清理）
 *
 * 按 mcp__<server>__ 前缀匹配——sanitizeName 净化后的前缀形式。
 * @param registry - 工具注册中心
 * @param serverName - server 名
 */
function unregisterServerTools(registry: ToolRegistry, serverName: string): void {
  // 净化 server 名做前缀（与 sanitizeName 的 clean 逻辑一致）
  const clean = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, '_');
  const prefix = `mcp__${clean(serverName)}__`;
  const tools = registry.listTools();
  for (const tool of tools) {
    if (tool.name.startsWith(prefix)) {
      registry.unregister(tool.name);
    }
  }
}
