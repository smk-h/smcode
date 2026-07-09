/**
 * =====================================================
 * Copyright © sumu. 2026-present. Tech. Co., Ltd. All rights reserved.
 * File name  : config/loader.ts
 * Author     : sumu
 * Date       : 2026/06/30
 * Version    : 0.0.0
 * Description: YAML 配置文件加载与校验，支持多 Provider 与旧格式兼容
 * ======================================================
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { dump, load } from 'js-yaml';

import type { AppConfig, MCPServerConfig, ModelOption, ProviderItemConfig } from './types.js';

/** 配置加载过程中出现的错误 */
export class ConfigError extends Error {
  /**
   * @param message - 错误描述
   * @param filePath - 发生错误的配置文件路径
   */
  constructor(message: string, public readonly filePath: string) {
    super(`${message} (${filePath})`);
    this.name = 'ConfigError';
  }
}

/** 匹配 SMCODE_DEFAULT_<group>_MODEL 模型标识键的正则（捕获 group 标签） */
const MODEL_KEY_PATTERN = /^SMCODE_DEFAULT_(.+)_MODEL$/;

/** 默认模型标识键（不含 DEFAULT 前缀，仅用于决定默认模型值） */
const DEFAULT_MODEL_KEY = 'SMCODE_MODEL';

/**
 * 解析 Provider 条目中的 model 字段，支持字符串（旧格式）与对象（新格式 model 块）
 *
 * 新格式 model 块约定：
 * - `SMCODE_DEFAULT_<group>_MODEL`：模型实际标识（可有多条，<group> 为任意大写标签）
 * - `SMCODE_DEFAULT_<group>_MODEL_NAME`：对应显示名（缺省回退到标识值）
 * - `SMCODE_MODEL`：默认模型标识，决定 ProviderItemConfig.model 的值
 *
 * @param modelField - YAML 中 model 字段的原始值
 * @param prefix - 错误信息前缀（如 "providers[0]"）
 * @param filePath - 配置文件路径
 * @returns 解析结果：默认模型名 + 可选模型列表（列表仅在 model 块格式下产出）
 * @throws {ConfigError} 当 model 字段类型非法或块内无有效模型定义时抛出
 */
function parseModelBlock(
  modelField: unknown,
  prefix: string,
  filePath: string,
): { model: string; models?: ModelOption[] } {
  // 旧格式：单字符串
  if (typeof modelField === 'string') {
    return { model: modelField.trim() };
  }

  // 非对象（null/数组/数字等）一律拒绝
  if (modelField === null || typeof modelField !== 'object') {
    throw new ConfigError(`${prefix} model 应为字符串或对象`, filePath);
  }

  const block = modelField as Record<string, unknown>;

  const models: ModelOption[] = [];
  let defaultModel = '';

  // 遍历块内键，按配对规则产出 ModelOption
  for (const [key, rawValue] of Object.entries(block)) {
    if (key === DEFAULT_MODEL_KEY) {
      if (typeof rawValue === 'string' && rawValue.trim() !== '') {
        defaultModel = rawValue.trim();
      }
      continue;
    }

    // 仅匹配 SMCODE_DEFAULT_<group>_MODEL（不含 _NAME 后缀）
    const match = key.match(MODEL_KEY_PATTERN);
    if (match === null) {
      continue;
    }
    // 排除形如 SMCODE_DEFAULT_X_MODEL_NAME（会被正则的 .* 贪婪匹配到 _NAME 前缀）
    if (key.endsWith('_NAME')) {
      continue;
    }

    if (typeof rawValue !== 'string' || rawValue.trim() === '') {
      continue;
    }
    const value = rawValue.trim();

    // 显示名从配对的 *_NAME 键取，缺省回退到 value
    const nameKey = `${key}_NAME`;
    const rawName = block[nameKey];
    const label = typeof rawName === 'string' && rawName.trim() !== ''
      ? rawName.trim()
      : value;

    models.push({ value, label });
  }

  if (models.length === 0) {
    throw new ConfigError(`${prefix} model 块缺少模型定义`, filePath);
  }

  // 默认模型：优先 SMCODE_MODEL；缺省取列表首项
  const resolvedDefault = defaultModel !== '' ? defaultModel : models[0]!.value;

  return { model: resolvedDefault, models };
}

/**
 * 校验并转换单个 Provider 条目
 * @param item - YAML 中解析出的原始条目
 * @param index - 条目在数组中的索引
 * @param filePath - 配置文件路径
 * @returns 校验后的 ProviderItemConfig
 * @throws {ConfigError} 当必填字段缺失或类型非法时抛出
 */
function validateProviderItem(
  item: unknown,
  index: number,
  filePath: string,
): ProviderItemConfig {
  if (item === null || typeof item !== 'object') {
    throw new ConfigError(`providers[${index}] 应为对象`, filePath);
  }

  const record = item as Record<string, unknown>;
  const prefix = `providers[${index}]`;

  const name = record.name;
  const protocol = record.protocol;
  const model = record.model;
  const baseUrl = record.base_url;
  const apiKey = record.api_key;
  const thinking = record.thinking;

  if (typeof name !== 'string' || name.trim() === '') {
    throw new ConfigError(`${prefix} 缺少必填字段 name`, filePath);
  }
  if (typeof protocol !== 'string' || protocol.trim() === '') {
    throw new ConfigError(`${prefix} 缺少必填字段 protocol`, filePath);
  }
  // model 字段必填（字符串或对象均接受，由 parseModelBlock 进一步解析）
  if (model === undefined || model === null) {
    throw new ConfigError(`${prefix} 缺少必填字段 model`, filePath);
  }
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new ConfigError(`${prefix} 缺少必填字段 base_url`, filePath);
  }
  if (typeof apiKey !== 'string' || apiKey.trim() === '') {
    throw new ConfigError(`${prefix} 缺少必填字段 api_key`, filePath);
  }

  if (protocol !== 'openai') {
    throw new ConfigError(`${prefix} 不支持的 protocol: ${protocol}`, filePath);
  }

  // 解析 model 字段（字符串旧格式 / 对象新格式 model 块）
  const { model: resolvedModel, models } = parseModelBlock(model, prefix, filePath);

  return {
    name: name.trim(),
    protocol,
    model: resolvedModel,
    baseUrl: baseUrl.trim(),
    apiKey: apiKey.trim(),
    thinking: thinking === true,
    ...(models !== undefined ? { models } : {}),
  };
}

/**
 * 从配置对象中解析 providers 数组
 * @param record - 顶层配置对象
 * @param filePath - 配置文件路径
 * @returns Provider 条目列表，若未声明则返回 undefined
 * @throws {ConfigError} 当 providers 字段类型非法或为空时抛出
 */
function parseProviders(
  record: Record<string, unknown>,
  filePath: string,
): ProviderItemConfig[] | undefined {
  const providers = record.providers;

  if (providers === undefined) {
    return undefined;
  }

  if (!Array.isArray(providers)) {
    throw new ConfigError('providers 应为数组', filePath);
  }

  if (providers.length === 0) {
    throw new ConfigError('providers 数组不能为空', filePath);
  }

  return providers.map((item, index) => validateProviderItem(item, index, filePath));
}

/**
 * 从配置对象中解析顶层 DEBUG 字段为布尔开关
 *
 * 解析规则（宽松，向后兼容）：
 * - 数字 1 或字符串 '1' → true
 * - 其余值（含 0、'0'、undefined、null、对象、数组等）→ false
 * - 非法类型不抛错（DEBUG 是开发辅助字段，宽松解析优于严格校验）
 * @param record - 顶层配置对象
 * @returns DEBUG 开启返回 true，否则 false
 */
function parseDebugFlag(record: Record<string, unknown>): boolean {
  const value = record.DEBUG;
  if (value === 1 || value === '1') {
    return true;
  }
  return false;
}

/**
 * 从配置对象中解析第 1 章遗留的单 Provider 字段
 * @param record - 顶层配置对象
 * @param filePath - 配置文件路径
 * @returns 单个 Provider 条目，若字段不完整则返回 undefined
 * @throws {ConfigError} 当 protocol 不合法时抛出
 */
function parseLegacyProvider(
  record: Record<string, unknown>,
  filePath: string,
): ProviderItemConfig | undefined {
  const protocol = record.protocol;
  const model = record.model;
  const baseUrl = record.base_url;
  const apiKey = record.api_key;
  const thinking = record.thinking;

  if (
    typeof protocol !== 'string' || protocol.trim() === ''
    || typeof model !== 'string' || model.trim() === ''
    || typeof baseUrl !== 'string' || baseUrl.trim() === ''
    || typeof apiKey !== 'string' || apiKey.trim() === ''
  ) {
    return undefined;
  }

  if (protocol !== 'openai') {
    throw new ConfigError(`不支持的 protocol: ${protocol}`, filePath);
  }

  return {
    name: 'default',
    protocol,
    model: model.trim(),
    baseUrl: baseUrl.trim(),
    apiKey: apiKey.trim(),
    thinking: thinking === true,
  };
}

/**
 * 从配置对象中解析 mcp_servers 数组
 *
 * YAML 中键名为 snake_case `mcp_servers`（与 base_url → baseUrl 一致的约定）。
 * 仅校验 name 必填且为非空字符串；command/url 的二选一校验留到连接阶段
 * （配置层不替连接层拍板，避免在这里抛错阻断整个进程）。
 *
 * @param record - 顶层配置对象
 * @param filePath - 配置文件路径
 * @returns MCP server 列表，若未声明 mcp_servers 字段则返回 undefined
 * @throws {ConfigError} 当 mcp_servers 字段类型非法或条目缺 name 时抛出
 */
function parseMcpServers(
  record: Record<string, unknown>,
  filePath: string,
): MCPServerConfig[] | undefined {
  const raw = record.mcp_servers;

  if (raw === undefined) {
    return undefined;
  }

  if (!Array.isArray(raw)) {
    throw new ConfigError('mcp_servers 应为数组', filePath);
  }

  const result: MCPServerConfig[] = [];
  raw.forEach((item, index) => {
    if (item === null || typeof item !== 'object') {
      throw new ConfigError(`mcp_servers[${index}] 应为对象`, filePath);
    }
    const obj = item as Record<string, unknown>;
    const name = obj.name;
    if (typeof name !== 'string' || name.trim() === '') {
      throw new ConfigError(`mcp_servers[${index}] 缺少必填字段 name`, filePath);
    }
    // 透传可选字段；连接阶段才校验 command/url 的二选一
    const server: MCPServerConfig = { name: name.trim() };
    if (typeof obj.command === 'string') {
      server.command = obj.command;
    }
    if (Array.isArray(obj.args)) {
      server.args = obj.args.map((a) => String(a));
    }
    if (typeof obj.url === 'string') {
      server.url = obj.url;
    }
    if (obj.headers !== undefined && typeof obj.headers === 'object' && obj.headers !== null) {
      server.headers = obj.headers as Record<string, string>;
    }
    if (obj.env !== undefined && typeof obj.env === 'object' && obj.env !== null) {
      server.env = obj.env as Record<string, string>;
    }
    result.push(server);
  });

  return result;
}

/**
 * 合并两层 MCP server 列表：按 name 字段做"同名完整覆盖、新名追加"
 *
 * 不做字段级半合并（避免拼出畸形 server），后层同名条目整对象替换前层。
 *
 * @param base - 基础层（低优先级）
 * @param override - 覆盖层（高优先级）
 * @returns 合并后的新数组（不修改入参）
 */
export function mergeMcpServers(
  base: MCPServerConfig[],
  override: MCPServerConfig[],
): MCPServerConfig[] {
  const result: MCPServerConfig[] = [...base];
  // name → 在 result 中的索引，用于判断同名覆盖还是新名追加
  const byName = new Map<string, number>();
  result.forEach((s, i) => byName.set(s.name, i));

  for (const item of override) {
    const existing = byName.get(item.name);
    if (existing !== undefined) {
      // 同名：整对象覆盖
      result[existing] = item;
    } else {
      // 新名：追加，并登记索引以便后续同名仍能覆盖
      byName.set(item.name, result.length);
      result.push(item);
    }
  }

  return result;
}

/**
 * 三层 MCP server 配置合并的候选路径（优先级递增）
 *
 * 1. 用户级 `~/.smcode/config.yaml`：跨项目共享的 server
 * 2. 项目级 `<cwd>/.smcode/config.yaml`：与项目绑定的 server
 * 3. 本地覆盖 `<cwd>/.smcode/config.local.yaml`：走 gitignore，放本地覆盖项
 */
function buildMcpConfigCandidates(): string[] {
  const cwd = process.cwd();
  return [
    path.join(os.homedir(), '.smcode', 'config.yaml'),
    path.join(cwd, '.smcode', 'config.yaml'),
    path.join(cwd, '.smcode', 'config.local.yaml'),
  ];
}

/**
 * 加载并合并三层 MCP server 配置
 *
 * - 未显式传入 filePath 时：依次尝试用户级 / 项目级 / 本地覆盖三层，缺失层跳过，
 *   存在层用 loadConfig 读取后取 mcpServers，用 mergeMcpServers 逐层累积合并。
 *   ch17：合并前为每层 server 回填来源元数据（scope + configFilePath）。
 * - 显式传入 filePath（用户用了 --config）时：只读该单文件，不合并，
 *   回填 scope='project'、configFilePath 为该文件绝对路径。
 *
 * 三层都不存在或都不含 mcp_servers 字段时返回空数组（不抛错，与 provider
 * 的"必须有"语义不同——MCP server 是可选增强）。
 *
 * @param filePath - 可选的显式配置文件路径
 * @returns 合并后的 MCP server 列表，可能为空数组
 */
export function loadMcpServers(filePath?: string): MCPServerConfig[] {
  const candidates = buildMcpConfigCandidates();
  // 用户级文件是 candidates[0]（~/.smcode/config.yaml），用于判定 scope
  const userFilePath = candidates[0];

  // 显式指定路径：单文件读取，不合并
  if (filePath !== undefined) {
    try {
      const servers = loadConfig(filePath).mcpServers ?? [];
      const absPath = path.resolve(filePath);
      return servers.map((s) => ({
        ...s,
        scope: 'project' as const,
        configFilePath: absPath,
      }));
    } catch {
      // 文件读不到或解析失败时，按"无 MCP 配置"处理（loadConfig 的硬错由调用方处理）
      return [];
    }
  }

  let merged: MCPServerConfig[] = [];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) {
      continue;
    }
    const raw = loadConfig(candidate).mcpServers ?? [];
    const absPath = path.resolve(candidate);
    // 用户级文件 → 'user'；项目级 / 本地覆盖 → 'project'
    const scope: 'user' | 'project' =
      absPath === path.resolve(userFilePath) ? 'user' : 'project';
    const serversWithSource: MCPServerConfig[] = raw.map((s) => ({
      ...s,
      scope,
      configFilePath: absPath,
    }));
    // mergeMcpServers 同名整对象覆盖，最终覆盖层的 scope/configFilePath 随对象带过去
    merged = mergeMcpServers(merged, serversWithSource);
  }
  return merged;
}

/**
 * 把指定 server 的 disabled 标记写回它的来源配置文件
 *
 * 读来源文件 → js-yaml 解析为对象 → 在 mcp_servers[] 中按 name 定位 →
 * 设/删 disabled 字段 → 重新 dump 为 YAML 写回。lineWidth:-1 防止长行被折叠，
 * indent:2 保持与既有手写 YAML 的缩进一致。
 *
 * 仅改命中条目的 disabled 字段，其它 server 条目与 providers/DEBUG 等顶层字段
 * 保持原样（N4 写入安全）。
 *
 * @param name - server 名
 * @param disabled - true 置禁用标记，false 删除 disabled 键
 * @param configFilePath - 来源文件绝对路径
 * @throws {Error} 文件不存在/不可读、解析结果非对象、mcp_servers 非数组、server 不在该文件中时
 */
export function setMcpServerDisabled(
  name: string,
  disabled: boolean,
  configFilePath: string,
): void {
  if (!existsSync(configFilePath)) {
    throw new Error(`config file not found: ${configFilePath}`);
  }

  const raw = readFileSync(configFilePath, 'utf-8');
  const doc = load(raw);
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error(`invalid config format in ${configFilePath}`);
  }

  const record = doc as Record<string, unknown>;
  const arr = record.mcp_servers;
  if (!Array.isArray(arr)) {
    throw new Error(`mcp_servers not found or not an array in ${configFilePath}`);
  }

  const idx = arr.findIndex(
    (item) =>
      item !== null && typeof item === 'object' && (item as { name?: unknown }).name === name,
  );
  if (idx === -1) {
    throw new Error(`server "${name}" not found in ${configFilePath}`);
  }

  const entry = arr[idx] as Record<string, unknown>;
  if (disabled) {
    entry.disabled = true;
  } else {
    delete entry.disabled;
  }

  writeFileSync(configFilePath, dump(doc, { lineWidth: -1, indent: 2 }), 'utf-8');
}

/**
 * 从 YAML 文件加载并校验配置
 * @param filePath - YAML 配置文件路径
 * @returns 校验后的 AppConfig 对象
 * @throws {ConfigError} 当文件不存在、解析失败或字段缺失时抛出
 */
export function loadConfig(filePath: string): AppConfig {
  let rawContent: string;
  try {
    rawContent = readFileSync(filePath, 'utf-8');
  } catch (error) {
    throw new ConfigError('无法读取配置文件', filePath);
  }

  let parsed: unknown;
  try {
    parsed = load(rawContent);
  } catch (error) {
    throw new ConfigError('YAML 解析失败', filePath);
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new ConfigError('配置文件内容应为对象', filePath);
  }

  const record = parsed as Record<string, unknown>;
  const providers = parseProviders(record, filePath);
  const debug = parseDebugFlag(record);
  const mcpServers = parseMcpServers(record, filePath);

  if (providers !== undefined) {
    const base = debug ? { providers, debug } : { providers };
    return mcpServers !== undefined ? { ...base, mcpServers } : base;
  }

  const legacyProvider = parseLegacyProvider(record, filePath);
  if (legacyProvider !== undefined) {
    const base = debug
      ? { providers: [legacyProvider], debug }
      : { providers: [legacyProvider] };
    return mcpServers !== undefined ? { ...base, mcpServers } : base;
  }

  throw new ConfigError('缺少 Provider 配置（请配置 providers 数组或顶层字段）', filePath);
}
