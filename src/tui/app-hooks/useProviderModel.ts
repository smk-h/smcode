/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : tui/app-hooks/useProviderModel.ts
 * Author     : sumu
 * Date       : 2026/07/04
 * Version    : 0.0.0
 * Description: Provider/Model 状态与运行时切换 Hook（F1.4）
 *
 *              承载 Provider/Model 可变 state、Provider 实例派生、
 *              OverlayMenu 菜单条目构造与切换回调。
 * ======================================================
 */

import { useCallback, useMemo, useState } from 'react';

import type { ProviderItemConfig } from '../../config/types.js';
import type { DebugLogger } from '../../debug/logger.js';
import { createProvider } from '../../provider/factory.js';
import type { Provider } from '../../provider/types.js';
import type { MenuItem } from '../components/OverlayMenu.js';

/** OverlayMenu 菜单状态（null 表示无菜单打开） */
interface MenuState {
  /** 菜单种类 */
  type: 'providers' | 'models';
  /** 菜单条目 */
  items: MenuItem[];
}

/** useProviderModel 入参 */
export interface UseProviderModelParams {
  /** 启动时的默认 Provider 配置（首个 Provider） */
  initialProvider: ProviderItemConfig;
  /** 全部 Provider 列表（供 /providers 菜单展示） */
  allProviders: readonly ProviderItemConfig[];
  /** 切换提示消息回调（注入回展示区） */
  onAnnounce: (message: string) => void;
  /** 清空输入框回调（菜单关闭时调） */
  onClearInput: () => void;
  /** DEBUG 日志记录器 */
  logger: DebugLogger | null;
}

/** useProviderModel 对外暴露的能力集 */
export interface ProviderModelApi {
  /** 当前 Provider 配置 */
  readonly providerConfig: ProviderItemConfig;
  /** 当前模型名 */
  readonly modelName: string;
  /** 当前 Provider 显示名 */
  readonly providerName: string;
  /** Provider 实例（随配置/模型变化自动重建） */
  readonly provider: Provider;
  /** OverlayMenu 菜单状态（null 表示无菜单） */
  readonly menuState: MenuState | null;
  /** 打开 providers 菜单 */
  openProvidersMenu(): void;
  /** 打开 models 菜单 */
  openModelsMenu(): void;
  /** 菜单确认选中 */
  onMenuSelect(item: MenuItem): void;
  /** 菜单取消 */
  onMenuCancel(): void;
}

/**
 * Provider/Model 状态与运行时切换 Hook
 * @param params - 入参
 * @returns Provider/Model 能力集
 */
export function useProviderModel(
  params: UseProviderModelParams,
): ProviderModelApi {
  const { initialProvider, allProviders, onAnnounce, onClearInput, logger } =
    params;

  // provider/model 提升为可变 state，支持运行时切换
  const [providerConfig, setProviderConfig] = useState<ProviderItemConfig>(
    initialProvider,
  );
  const [modelValue, setModelValue] = useState<string>(initialProvider.model);
  const [menuState, setMenuState] = useState<MenuState | null>(null);

  // Provider 实例随 providerConfig/modelValue 变化自动重建（切换即重建）
  const provider = useMemo(
    () => createProvider({ ...providerConfig, model: modelValue }),
    [providerConfig, modelValue],
  );

  /** 打开 providers 菜单（构造全 Provider 列表条目） */
  const openProvidersMenu = useCallback((): void => {
    const items: MenuItem[] = allProviders.map((p) => ({
      key: p.name,
      label: p.name,
      description: `${p.protocol} · ${p.model}`,
    }));
    setMenuState({ type: 'providers', items });
  }, [allProviders]);

  /** 打开 models 菜单（构造当前 Provider 可切换模型条目） */
  const openModelsMenu = useCallback((): void => {
    const items: MenuItem[] = (
      providerConfig.models ?? [
        { value: providerConfig.model, label: providerConfig.model },
      ]
    ).map((m) => ({
      key: m.value,
      label: m.label,
      description: m.value,
    }));
    setMenuState({ type: 'models', items });
  }, [providerConfig]);

  /**
   * 菜单确认选中：按菜单类型切换 provider/model，追加提示并关闭菜单
   * @param item - 选中的菜单项
   */
  const onMenuSelect = useCallback(
    (item: MenuItem): void => {
      let message = '';
      if (menuState?.type === 'providers') {
        const target = allProviders.find((p) => p.name === item.key);
        if (target) {
          setProviderConfig(target);
          // 切 Provider 时模型重置为该 Provider 的默认模型
          setModelValue(target.model);
          message = `已切换到 Provider: ${item.label}`;
        }
      } else if (menuState?.type === 'models') {
        setModelValue(item.key);
        message = `已切换到 Model: ${item.label}`;
      }
      if (message) {
        onAnnounce(message);
      }
      // DEBUG 日志补记 menu 命令的选中项
      logger?.logMenuSelect(item.label);
      setMenuState(null);
      // 菜单关闭时统一清空输入框（原 app.tsx handleMenuSelect 语义）
      onClearInput();
    },
    [menuState, allProviders, onAnnounce, onClearInput, logger],
  );

  /** 菜单取消（Esc/Ctrl+C）：关闭菜单，不做任何切换 */
  const onMenuCancel = useCallback((): void => {
    logger?.logMenuCancel();
    setMenuState(null);
    // 菜单关闭时统一清空输入框（原 app.tsx handleMenuCancel 语义）
    onClearInput();
  }, [onClearInput, logger]);

  const api: ProviderModelApi = {
    providerConfig,
    modelName: modelValue,
    providerName: providerConfig.name,
    provider,
    menuState,
    openProvidersMenu,
    openModelsMenu,
    onMenuSelect,
    onMenuCancel,
  };
  return api;
}
