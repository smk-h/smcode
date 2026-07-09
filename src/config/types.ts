/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : config/types.ts
 * Author     : sumu
 * Date       : 2026/06/30
 * Version    : 0.0.0
 * Description: 配置模块类型定义，支持多 Provider 与旧格式兼容
 * ======================================================
 */

/** 一个 Provider 下可切换的模型条目 */
export interface ModelOption {
  /** 模型实际标识（发给 API 的值），如 "glm-5.2[1M]" */
  value: string;
  /** 显示名（*_NAME 字段值；缺省回退到 value） */
  label: string;
}

/**
 * MCP server 配置条目
 *
 * 连接方式按字段二选一判别：
 * - stdio（本地子进程）：填 command + args + env
 * - http（远程流式）：填 url + headers
 *
 * 注意：YAML 中用 snake_case 键名 `mcp_servers`，loader 解析时转成本接口；
 * env / headers 的值支持 `${VAR}` 与 `$VAR` 展开到宿主环境变量（连接阶段进行）。
 *
 * ch17 新增三个元数据字段（均非连接参数，供 /mcp 面板分组与禁用持久化使用）：
 * - scope / configFilePath：loader 解析时按来源文件回填，YAML 用户不写；
 * - disabled：是否禁用，YAML 可显式写 `disabled: true`，默认 false。
 */
export interface MCPServerConfig {
  /** server 名（命名空间 key，不参与环境变量展开） */
  name: string;
  /** stdio：启动命令本体，如 "npx" */
  command?: string;
  /** stdio：命令参数数组，如 ["-y", "@modelcontextprotocol/server-everything"] */
  args?: string[];
  /** http：远程地址，如 "https://api.example.com/mcp" */
  url?: string;
  /** http：自定义请求头，值支持 ${VAR} / $VAR 展开（用于鉴权头等） */
  headers?: Record<string, string>;
  /** stdio：注入子进程的环境变量，值支持 ${VAR} / $VAR 展开（与宿主 env 浅合并，配置覆盖同名） */
  env?: Record<string, string>;
  /** ch17：来源作用域——用户级文件为 'user'，项目级/本地覆盖为 'project'（loader 回填，YAML 不写） */
  scope?: 'user' | 'project';
  /** ch17：来源配置文件绝对路径（loader 回填，面板 Config location 字段用，YAML 不写） */
  configFilePath?: string;
  /** ch17：是否禁用——为 true 时连接阶段跳过，YAML 可显式写 `disabled: true`，默认 false */
  disabled?: boolean;
}

/** 一个具体可用的 Provider 条目 */
export interface ProviderItemConfig {
  /** Provider 显示名称，用于选择界面 */
  name: string;
  /** 后端协议标识 */
  protocol: 'openai';
  /** 模型名称（默认/当前模型；向后兼容，仍为必填） */
  model: string;
  /** API 基础地址 */
  baseUrl: string;
  /** API 认证密钥 */
  apiKey: string;
  /** 是否展示/请求思考过程 */
  thinking: boolean;
  /** 该 Provider 下所有可切换的模型列表（至少 1 项；缺省时运行时兜底单元素列表） */
  models?: ModelOption[];
}

/** YAML 配置在内存中的表示，兼容新旧两种格式 */
export interface AppConfig {
  /** 新版多 Provider 列表 */
  providers?: ProviderItemConfig[];
  /** DEBUG 日志开关：顶层 DEBUG 字段为 1 时 true，缺失或其它值时 false */
  debug?: boolean;
  /** MCP server 列表（三层配置合并后的最终数组，缺失视为空数组） */
  mcpServers?: MCPServerConfig[];

  // 以下为第 1 章遗留字段，用于向后兼容
  /** 后端协议 */
  protocol?: 'openai';
  /** 模型名称 */
  model?: string;
  /** API 基础地址 */
  baseUrl?: string;
  /** API 认证密钥 */
  apiKey?: string;
  /** 是否展示/请求思考过程 */
  thinking?: boolean;
}

/** Provider 解析器输出，描述当前应直接启动还是进入选择界面 */
export interface ProviderSelectionResult {
  /** 可直接使用的单一 Provider，当 items 长度为 1 时存在 */
  selected?: ProviderItemConfig;
  /** 需要展示的 Provider 列表 */
  items: ProviderItemConfig[];
  /** 是否需要渲染选择界面 */
  needsSelection: boolean;
}

/**
 * Provider 配置类型别名
 * @deprecated 请使用 ProviderItemConfig
 */
export type ProviderConfig = ProviderItemConfig;
