/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/mcp/McpServerMenu.tsx
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: ch17 /mcp 二级面板——server 详情 + 操作菜单（View tools/Reconnect/Disable）
 * ======================================================
 */

import React from 'react';
import { Box, Text, useInput } from '@smai-kit/smink';

import { CHECKMARK, USER_POINTER } from '../../constants/figures.js';
import { theme } from '../../theme.js';
import type { McpServerEntry, McpServerStatus } from '../../../mcp/types.js';

/** 操作菜单项的语义动作 */
export type ServerAction = 'tools' | 'reconnect' | 'toggle-enabled';

/** McpServerMenu 组件属性 */
export interface McpServerMenuProps {
  /** 目标 server 视图 */
  server: McpServerEntry;
  /** 该 server 的工具数（用于决定是否显示 View tools） */
  toolCount: number;
  /** 当前选中的操作项索引 */
  selectedActionIndex: number;
  /** 上下移动选中（-1/+1，hook 负责循环） */
  onMove: (delta: number) => void;
  /** 确认某个操作 */
  onSelectAction: (action: ServerAction) => void;
  /** 返回一级列表（Esc） */
  onBack: () => void;
}

/** failed 状态图标（红叉） */
const CROSS_MARK = '✗';
/** disabled 状态图标（灰色空心圆） */
const RADIO_OFF = '○';
/** pending 状态图标（省略号，连接中） */
const ELLIPSIS = '…';

/**
 * 渲染 server 状态图标（带颜色），复用一级面板的规则（四态）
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
 * 把首字母大写（标题用）
 * @param s - 原字符串
 * @returns 首字母大写后的字符串
 */
function capitalize(s: string): string {
  if (s.length === 0) {
    return s;
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * 二级面板：server 详情 + 操作菜单
 *
 * 外层圆角边框；顶部「<Name> MCP Server」标题；中部键值对清单
 * （Status / Command / Args / URL / Config location / Tools）；
 * 底部操作菜单按条件出现 View tools / Reconnect / Disable|Enable。
 *
 * 键盘：↑↓ 在操作菜单内循环、Enter 执行、Esc 返回一级。
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function McpServerMenu({
  server,
  toolCount,
  selectedActionIndex,
  onMove,
  onSelectAction,
  onBack,
}: McpServerMenuProps): React.JSX.Element {
  // 动态构造操作菜单项（按状态条件出现）
  const actions: Array<{ key: ServerAction; label: string }> = [];
  // View tools：仅 connected 且有工具
  if (server.status.type === 'connected' && toolCount > 0) {
    actions.push({ key: 'tools', label: 'View tools' });
  }
  // Reconnect：仅 connected/failed（pending 正在连接不重复触发，disabled 用 Enable）
  if (server.status.type === 'connected' || server.status.type === 'failed') {
    actions.push({ key: 'reconnect', label: 'Reconnect' });
  }
  // Disable / Enable：disabled 显示 Enable，其余（含 pending）显示 Disable
  actions.push({
    key: 'toggle-enabled',
    label: server.status.type === 'disabled' ? 'Enable' : 'Disable',
  });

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
      const target = actions[selectedActionIndex];
      if (target !== undefined) {
        onSelectAction(target.key);
      }
      return;
    }
    if (key.escape || (key.ctrl && input === 'c')) {
      onBack();
    }
  });

  const statusLabel = statusText(server.status);

  return (
    <Box flexDirection="column">
      <Box flexDirection="column" borderStyle="round" paddingX={1}>
        {/* 标题 */}
        <Box marginBottom={1}>
          <Text bold>{capitalize(server.name)} MCP Server</Text>
        </Box>

        {/* 键值对清单 */}
        <Box flexDirection="column">
          <Box>
            <Text bold>Status: </Text>
            <Text>
              {renderStatusIcon(server.status)} {statusLabel}
            </Text>
          </Box>

          {/* stdio server 显示 Command / Args */}
          {server.transport === 'stdio' && (
            <>
              <Box>
                <Text bold>Command: </Text>
                <Text color={theme.dim}>{server.command}</Text>
              </Box>
              {server.args !== undefined && server.args.length > 0 && (
                <Box>
                  <Text bold>Args: </Text>
                  <Text color={theme.dim}>{server.args.join(' ')}</Text>
                </Box>
              )}
            </>
          )}

          {/* http server 显示 URL */}
          {server.transport === 'http' && (
            <Box>
              <Text bold>URL: </Text>
              <Text color={theme.dim}>{server.url}</Text>
            </Box>
          )}

          <Box>
            <Text bold>Config location: </Text>
            <Text color={theme.dim}>{server.configFilePath}</Text>
          </Box>

          {/* Tools 行：仅 connected 且有工具 */}
          {server.status.type === 'connected' && toolCount > 0 && (
            <Box>
              <Text bold>Tools: </Text>
              <Text color={theme.dim}>{toolCount} tools</Text>
            </Box>
          )}
        </Box>

        {/* 操作菜单 */}
        {actions.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            {actions.map((action, i) => {
              const isSelected = i === selectedActionIndex;
              return (
                <Box key={action.key}>
                  <Text color={isSelected ? theme.suggestion : undefined}>
                    {isSelected ? `${USER_POINTER} ` : '  '}
                  </Text>
                  <Text color={isSelected ? theme.suggestion : undefined}>
                    {i + 1}. {action.label}
                  </Text>
                </Box>
              );
            })}
          </Box>
        )}
      </Box>

      {/* 键盘提示行 */}
      <Box marginTop={1}>
        <Text color={theme.dim} italic>
          ↑↓ navigate · Enter select · Esc back
        </Text>
      </Box>
    </Box>
  );
}
