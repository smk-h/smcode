/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/mcp/McpToolDetail.tsx
 * Author     : sumu
 * Date       : 2026/07/09
 * Version    : 0.0.0
 * Description: ch17 /mcp 四级面板——单个工具的详情（name/fullName/description/parameters）
 * ======================================================
 */

import React from 'react';
import { Box, Text, useInput } from '@smai-kit/smink';

import { theme } from '../../theme.js';
import type { McpToolView } from '../../../mcp/types.js';

/** McpToolDetail 组件属性 */
export interface McpToolDetailProps {
  /** 目标工具视图 */
  tool: McpToolView;
  /** 所属 server 名（副标题） */
  serverName: string;
  /** 返回三级工具列表（Esc） */
  onBack: () => void;
}

/**
 * 取 inputSchema.properties 中某属性的 type 字符串
 *
 * schema 可能是 { type: 'object', properties: {...}, required: [...] }，
 * 每个属性值可能是 { type: 'string', description: '...' }。type 缺失时返回 'unknown'。
 * @param value - 属性值（未知形状）
 * @returns 类型字符串
 */
function getPropertyType(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'type' in value) {
    return String((value as { type: unknown }).type);
  }
  return 'unknown';
}

/**
 * 取 inputSchema.properties 中某属性的 description
 * @param value - 属性值
 * @returns 描述字符串，无则 undefined
 */
function getPropertyDescription(value: unknown): string | undefined {
  if (
    typeof value === 'object' &&
    value !== null &&
    'description' in value
  ) {
    return String((value as { description: unknown }).description);
  }
  return undefined;
}

/**
 * 四级面板：工具详情
 *
 * 标题 displayName（primary）+ 副标题 serverName；
 * 主体字段：Tool name / Full name / Description / Parameters，
 * 参数项格式「• key(required): type - description」，required 标记 dimColor。
 * 键盘：仅 Esc/Ctrl+C 返回三级。
 *
 * @param props - 组件属性
 * @returns React 元素
 */
export function McpToolDetail({
  tool,
  serverName,
  onBack,
}: McpToolDetailProps): React.JSX.Element {
  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) {
      onBack();
    }
  });

  // 参数解析：inputSchema.properties 存在且非空时才渲染 Parameters 段
  const schema = tool.inputSchema as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  const properties = schema.properties;
  const requiredList = schema.required;
  const hasProperties =
    typeof properties === 'object' &&
    properties !== null &&
    Object.keys(properties).length > 0;

  return (
    <Box flexDirection="column">
      {/* 标题 + 副标题 */}
      <Box marginBottom={1} flexDirection="column">
        <Text color={theme.primary} bold>{tool.displayName}</Text>
        <Text color={theme.dim}>{serverName}</Text>
      </Box>

      <Box flexDirection="column">
        {/* Tool name */}
        <Box>
          <Text bold>Tool name: </Text>
          <Text color={theme.dim}>{tool.displayName}</Text>
        </Box>

        {/* Full name */}
        <Box>
          <Text bold>Full name: </Text>
          <Text color={theme.dim}>{tool.fullName}</Text>
        </Box>

        {/* Description（仅非空） */}
        {tool.description !== '' && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Description:</Text>
            <Text wrap="wrap">{tool.description}</Text>
          </Box>
        )}

        {/* Parameters（仅当 properties 非空） */}
        {hasProperties && properties !== undefined && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Parameters:</Text>
            <Box marginLeft={2} flexDirection="column">
              {Object.entries(properties).map(([key, value]) => {
                const isRequired = requiredList?.includes(key) ?? false;
                const type = getPropertyType(value);
                const desc = getPropertyDescription(value);
                return (
                  <Text key={key}>
                    {'• '}{key}
                    {isRequired && <Text color={theme.dim}> (required)</Text>}
                    {': '}
                    <Text color={theme.dim}>{type}</Text>
                    {desc !== undefined && (
                      <Text color={theme.dim}> - {desc}</Text>
                    )}
                  </Text>
                );
              })}
            </Box>
          </Box>
        )}
      </Box>

      {/* 键盘提示行 */}
      <Box marginTop={1}>
        <Text color={theme.dim} italic>Esc go back</Text>
      </Box>
    </Box>
  );
}
