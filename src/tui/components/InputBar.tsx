/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/components/InputBar.tsx
 * Author     : sumu
 * Date       : 2026/07/01
 * Version    : 0.0.0
 * Description: 底部输入框（上下灰白边界线 + ❯ 提示符 + 快捷提示）
 *              （对齐 Claude Code，F9/F10）
 * ======================================================
 */

import React, { memo } from 'react';
import { Box, Text } from '@smai-kit/smink';

import type { PermissionMode } from '../../conversation/session.js';
import { CommandSuggestionList } from './CommandSuggestionList.js';
import { ModeIndicator } from './ModeIndicator.js';
import { USER_POINTER } from '../constants/figures.js';
import { getCommandQuery } from '../../commands/registry.js';
import type { CommandSuggestion } from '../../commands/types.js';
import { theme } from '../theme.js';

/** InputBar 组件属性 */
export interface InputBarProps {
  /** 当前输入值 */
  value: string;
  /** 光标位置（0..码点长度，位于该索引字符之前；缺省为末尾） */
  cursor?: number;
  /** 是否禁用输入（等待回复中） */
  disabled: boolean;
  /** 输入框占位提示 */
  placeholder?: string;
  /** 底部左侧快捷键提示 */
  shortcutHint?: string;
  /** 斜杠命令建议列表（非空时替换底部快捷提示行为命令菜单） */
  suggestions?: CommandSuggestion[];
  /** 当前选中建议项索引（-1 表无选中） */
  selectedSuggestion?: number;
  /** 当前权限模式（非 default 时在 footer 内联渲染模式指示器） */
  permissionMode?: PermissionMode;
}

/**
 * 底部输入框与快捷提示
 *
 * 上下两条灰白边界线（single 样式，theme.dim），左侧显示 ❯ 提示符，
 * 占位符提示输入内容。底部区域有两种形态（对齐 Claude Code PromptInputFooter
 * 的替换语义）：
 * - 有命令建议时：渲染 CommandSuggestionList 菜单（位于输入框下方）
 * - 无命令建议时：显示快捷键提示行（左侧快捷键 + 右侧发送/等待状态）
 *
 * @param props - 组件属性
 * @returns React 元素
 */
function InputBarComponent({
  value,
  cursor,
  disabled,
  placeholder,
  shortcutHint,
  suggestions,
  selectedSuggestion,
  permissionMode,
}: InputBarProps): React.JSX.Element {
  const defaultPlaceholder = disabled
    ? '等待回复中...'
    : '输入消息，按 Enter 发送';
  const inputPlaceholder = placeholder ?? defaultPlaceholder;
  const hint = shortcutHint ?? '? for shortcuts';
  const hasSuggestions = (suggestions?.length ?? 0) > 0;
  // 非默认模式时 footer 左侧内联渲染模式指示器（对齐 Claude Code）
  const showMode = permissionMode !== undefined && permissionMode !== 'default';
  // 按码点切分输入文本：光标覆盖在 cursor 指向的字符上（反色块），不额外占位；
  // 光标位于末尾时用一个反色空格表示块状光标（对齐 Claude Code）
  const chars = Array.from(value);
  const rawCursor = cursor ?? chars.length;
  const safeCursor = rawCursor < 0 ? 0 : rawCursor > chars.length ? chars.length : rawCursor;
  const beforeCursor = chars.slice(0, safeCursor).join('');
  const cursorChar = chars[safeCursor];
  const afterCursor = chars.slice(safeCursor + 1).join('');

  return (
    <Box flexDirection="column" marginTop={1} flexShrink={0}>
      {/* 输入框：上下两条灰白边界线（无左右边框） */}
      <Box
        borderTop
        borderBottom
        borderLeft={false}
        borderRight={false}
        borderStyle="single"
        borderColor={theme.dim}
        paddingX={0}
      >
        <Text color={theme.subtle}>{`${USER_POINTER} `}</Text>
        {value.length > 0 ? (
          <Text>
            {beforeCursor}
            <Text color={theme.primary} inverse>
              {cursorChar ?? ' '}
            </Text>
            {afterCursor}
          </Text>
        ) : (
          <>
            <Text color={theme.dim}>{inputPlaceholder}</Text>
            <Text color={theme.primary} inverse>
              {'▎'}
            </Text>
          </>
        )}
      </Box>

      {/* 底部区域：有命令建议时渲染菜单（对齐 Claude Code PromptInputFooter 替换语义），
          否则显示快捷键提示行（左：模式指示器 · 快捷键；右：发送/等待状态） */}
      {hasSuggestions ? (
        <CommandSuggestionList
          suggestions={suggestions!}
          selectedIndex={selectedSuggestion ?? -1}
          query={getCommandQuery(value)}
        />
      ) : (
        <Box justifyContent="space-between" paddingX={1}>
          <Box flexShrink={0}>
            {showMode && permissionMode !== undefined && (
              <>
                <ModeIndicator mode={permissionMode} />
                <Text color={theme.dim}> · </Text>
              </>
            )}
            <Text color={theme.dim}>{hint}</Text>
          </Box>
          <Text color={theme.dim}>
            {disabled ? 'esc to interrupt' : 'Enter 发送'}
          </Text>
        </Box>
      )}
    </Box>
  );
}

/** 底部输入框与快捷提示（记忆化，减少流式输出时的重复渲染） */
export const InputBar = memo(InputBarComponent);
