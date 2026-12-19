/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : index.ts
 * Author     : sumu
 * Date       : 2026/06/30
 * Version    : 0.0.0
 * Description: smcode 命令行工具核心逻辑，提供 run 入口供 bin 脚本调用
 * ======================================================
 */

import { render } from '@smai-kit/smink';

import { loadConfig, loadMcpServers } from './config/loader.js';
import { resolveProviderSelection } from './config/resolver.js';
import { App } from './tui/app.js';
import { KeybindingProvider } from './tui/keybindings/KeybindingProvider.js';

/** 默认配置文件路径 */
const DEFAULT_CONFIG_PATH = '.smcode/config.yaml';

/** 应用版本号（来自 package.json，构建时由打包注入；运行时回退读取文件） */
const APP_VERSION = '0.0.0';

/**
 * 解析命令行参数，提取配置文件路径
 * @param args - 命令行参数数组（已剔除 node 与脚本路径）
 * @returns 配置文件路径
 */
function parseConfigPath(args: readonly string[]): string {
  const index = args.indexOf('--config');
  if (index !== -1 && args[index + 1]) {
    return args[index + 1];
  }
  return DEFAULT_CONFIG_PATH;
}

/**
 * 命令行入口：解析参数、加载配置，直接使用首个 Provider 启动 TUI
 *
 * ch07：移除启动时的全屏 Provider 选择流程，多 Provider 切换交给
 * /providers 命令在运行时处理。
 * @param args - 命令行参数数组（已剔除 node 与脚本路径）
 * @returns 进程退出码，0 表示成功
 */
export async function main(
  args: readonly string[] = process.argv.slice(2),
): Promise<number> {
  const configPath = parseConfigPath(args);

  try {
    const config = loadConfig(configPath);
    const selection = resolveProviderSelection(config);

    if (selection.items.length === 0) {
      throw new Error('配置中没有可用的 Provider');
    }
    const initialProvider = selection.items[0]!;

    // ch16：MCP server 配置。显式 --config 时只读单文件；缺省路径时三层合并
    const mcpServers = configPath !== DEFAULT_CONFIG_PATH
      ? (config.mcpServers ?? [])
      : loadMcpServers();

    // exitOnCtrlC 交给应用层自行处理：
    // smink 默认 true 时会在 App 层拦截 Ctrl+C 直接退出，并跳过 useInput 回调；
    // 而 Windows Terminal 等启用 Kitty/modifyOtherKeys 的终端里 Ctrl+C 不再
    // 编码为裸 \x03 字节，导致默认拦截失效、应用层也收不到按键。
    // 关闭后由 KeybindingProvider 统一分发 app:interrupt（空闲退出 / 流式中断）。
    const instance = await render(
      <KeybindingProvider>
        <App
          initialProvider={initialProvider}
          allProviders={selection.items}
          version={APP_VERSION}
          debug={config.debug === true}
          mcpServers={mcpServers}
        />
      </KeybindingProvider>,
      { exitOnCtrlC: false },
    );
    await instance.waitUntilExit();
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // 配置加载或启动失败时，以文本形式输出错误并退出
    console.error(`启动失败: ${message}`);
    return 1;
  }
}
