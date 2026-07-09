/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/mcp/MCPListPanel.tsx
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: ch17 /mcp 一级面板——server 列表（按 Project/User 分组，三态状态图标）
 * ======================================================
 */

import React from 'react';
import { Box, Text, useInput } from '@smai-kit/smink';

import { CHECKMARK, USER_POINTER } from '../../constants/figures.js';
import { theme } from '../../theme.js';
import type { McpServerEntry, McpServerStatus } from '../../../mcp/types.js';

/** MCPListPanel 组件属性 */
export interface MCPListPanelProps {
  /** 全部 server 视图（按配置顺序） */
  servers: McpServerEntry[];
  /** 当前选中 server 的全局索引（跨分组连续编号） */
  selectedIndex: number;
  /** 上下移动选中（-1 上移、+1 下移，由 hook 负责循环） */
  onMove: (delta: number) => void;
  /** 确认进入二级面板（传选中索引） */
  onSelect: (index: number) => void;
  /** 取消（Esc）关闭整个面板 */
  onCancel: () => void;
}

/** failed 状态图标（红叉，theme 无对应常量，直接用字符） */
const CROSS_MARK = '✗';
/** disabled 状态图标（灰色空心圆） */
const RADIO_OFF = '○';
/** pending 状态图标（省略号，连接中） */
const ELLIPSIS = '…';

/**
 * 渲染 server 当前的状态图标节点（颜色按四态）
 * @param status - server 状态
 * @returns 带颜色的 Text 节点
 */
function renderStatusIcon(status: McpServerStatus): React.ReactNode {
  if (status.type === 'connected') {
    return <Text color={theme.success}>{CHECKMARK}</Text>;
  }
  if (status.type === 'failed') {
    return <Text color={theme.error}>{CROSS_MARK}</Text>;
  }
  if (status.type === 'pending') {
    return <Text color={theme.dim}>{ELLIPSIS}</Text>;
  }
  return <Text color={theme.dim}>{RADIO_OFF}</Text>;
}

/**
 * 取 server 状态文字（connecting… / connected / failed / disabled）
 * @param status - server 状态
 * @returns 状态文字
 */
function statusText(status: McpServerStatus): string {
  if (status.type === 'pending') {
    return 'connecting…';
  }
  return status.type;
}

/**
 * 按 scope 分组并组内按名排序，返回 [scope, servers[]] 有序列表
 *
 * 分组顺序固定：project 在前、user 在后（Project MCPs 是当前项目相关，优先展示）。
 * @param servers - 全部 server
 * @returns 有序的 [scope, 该 scope 下排序后的 server 列表] 二元组数组
 */
function groupByScope(
  servers: readonly McpServerEntry[],
): Array<['project' | 'user', McpServerEntry[]]> {
  const groups: Array<['project' | 'user', McpServerEntry[]]> = [
    ['project', []],
    ['user', []],
  ];
  for (const s of servers) {
    const idx = s.scope === 'user' ? 1 : 0;
    groups[idx][1].push(s);
  }
  // 组内按 name 字母序
  groups[0][1].sort((a, b) => a.name.localeCompare(b.name));
  groups[1][1].sort((a, b) => a.name.localeCompare(b.name));
  return groups;
}

/**
 * /mcp 一级面板：server 列表
 *
 * 顶部标题「Manage MCP servers」+ 副标题「N servers」；
 * 按 Project/User 分组，组标题粗体 + dim 来源路径；
 * 每行 server 格式「❯ name · 图标 状态」，选中行 suggestion 高亮；
 * 底部键盘提示行。
 *
 * 键盘：↑↓ 移动（由 hook 负责循环）、Enter 进入二级、Esc/Ctrl+C 关闭。
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function MCPListPanel({
  servers,
  selectedIndex,
  onMove,
  onSelect,
  onCancel,
}: MCPListPanelProps): React.JSX.Element {
  // 全局索引映射：group 内的行号要还原成 servers 数组的全局索引
  // 为保证 ❯ 指针与全局 selectedIndex 对齐，渲染时用 entry 在原数组的索引判定选中
  const globalIndex = new Map<McpServerEntry, number>();
  servers.forEach((s, i) => globalIndex.set(s, i));

  useInput((input, key) => {
    if (key.upArrow) {
      onMove(-1);
      return;
    }
    if (key.downArrow) {
      onMove(1);
      return;
    }
    if (key.return) {
      onSelect(selectedIndex);
      return;
    }
    if (key.escape || (key.ctrl && input === 'c')) {
      onCancel();
    }
  });

  const groups = groupByScope(servers);
  const serverCount = servers.length;

  return (
    <Box flexDirection="column">
      {/* 标题 + 副标题 */}
      <Box marginBottom={1} flexDirection="column">
        <Text color={theme.primary} bold>Manage MCP servers</Text>
        <Text color={theme.dim}>
          {serverCount} {serverCount === 1 ? 'server' : 'servers'}
        </Text>
      </Box>

      {/* 分组列表 */}
      {groups.map(([scope, groupServers]) => {
        if (groupServers.length === 0) {
          return null;
        }
        const label = scope === 'user' ? 'User MCPs' : 'Project MCPs';
        // 组标题用该组第一个 server 的 configFilePath（同组同源文件）
        const groupPath = groupServers[0].configFilePath;
        return (
          <Box key={scope} flexDirection="column" marginBottom={1}>
            <Box paddingLeft={2}>
              <Text bold>{label}</Text>
              <Text color={theme.dim}> ({groupPath})</Text>
            </Box>
            {groupServers.map((server) => {
              const gi = globalIndex.get(server) ?? 0;
              const isSelected = gi === selectedIndex;
              return (
                <Box key={`${server.name}-${gi}`}>
                  {/* 选中指针 */}
                  <Text color={isSelected ? theme.suggestion : undefined}>
                    {isSelected ? `${USER_POINTER} ` : '  '}
                  </Text>
                  {/* server 名 */}
                  <Text color={isSelected ? theme.suggestion : undefined}>
                    {server.name}
                  </Text>
                  {/* 分隔符 + 状态（未选中 dim，选中跟随） */}
                  <Text color={isSelected ? undefined : theme.dim}>
                    {' · '}{renderStatusIcon(server.status)}{' '}
                  </Text>
                  <Text color={isSelected ? undefined : theme.dim}>
                    {statusText(server.status)}
                  </Text>
                </Box>
              );
            })}
          </Box>
        );
      })}

      {/* 键盘提示行 */}
      <Box paddingX={1}>
        <Text color={theme.dim} italic>
          ↑↓ navigate · Enter confirm · Esc cancel
        </Text>
      </Box>
    </Box>
  );
}
