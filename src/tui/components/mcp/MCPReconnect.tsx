/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/mcp/MCPReconnect.tsx
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: ch17 /mcp 重连中转视图——Spinner + 文案，重连进行中屏蔽键盘
 * ======================================================
 */

import React, { useEffect, useState } from 'react';
import { Box, Text } from '@smai-kit/smink';

import { SPINNER_FRAMES } from '../../constants/spinner.js';
import { theme } from '../../theme.js';

/** MCPReconnect 组件属性 */
export interface MCPReconnectProps {
  /** 正在重连的 server 名 */
  serverName: string;
}

/**
 * 重连中转视图
 *
 * 异步重连期间展示：标题「Reconnecting to <name>」+ 旋转字符 + 文案 +
 * dimColor「This may take a few moments.」。不处理键盘（重连中屏蔽，防重复触发）。
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function MCPReconnect({ serverName }: MCPReconnectProps): React.JSX.Element {
  // 自驱动 spinner 帧（80ms 一帧，对齐 useTurnProgress 的节奏）
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setFrame((f) => (f + 1) % SPINNER_FRAMES.length);
    }, 80);
    return () => clearInterval(timer);
  }, []);

  const spinnerChar = SPINNER_FRAMES[frame % SPINNER_FRAMES.length];

  return (
    <Box flexDirection="column" gap={1} padding={1}>
      <Text>
        Reconnecting to <Text bold>{serverName}</Text>
      </Text>
      <Box>
        <Text color={theme.primary}>{spinnerChar}</Text>
        <Text> Restarting MCP server process</Text>
      </Box>
      <Text color={theme.dim}>This may take a few moments.</Text>
    </Box>
  );
}
