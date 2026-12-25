/**
 * 盘坊创作者插件系统 — 前端权限元数据注册表、风险分级与权限请求队列
 *
 * 与 `shared/plugin-permissions.json` 及 `app/src-tauri/src/plugin/permissions.rs` 严格一致：
 * - normal（常规级 / rememberable）：可记住选择（持久化 scope = "remembered"）
 * - sensitive（敏感级 / scoped_session_or_once）：仅当携带有效设备地址时允许在本次会话按设备记住（scope = "scoped:<addr>"），否则仅单次确认
 * - high_risk（高危级 / always_confirm）：每次具体动作必弹窗二次确认，严禁永久记住
 * - unknown_permission（未知权限）：默认拒绝，严禁授权或记住（如错误的 `socket.listen` 不得放行）
 */

import sharedPermissionsData from "../../../../shared/plugin-permissions.json" with { type: "json" };
import type {
  Api5SessionSnapshot,
  PluginPermissionSnapshot,
  PluginPermissionApproval,
  PluginPermissionRule,
  PluginPermissionScope,
  PluginRiskLevel,
} from "./types";

interface SharedPermissionRawEntry {
  raw_name: string;
  aliases: string[];
  wit_name: string;
  operation: string;
  risk: string;
  approval: string;
  name_zh: string;
  description_zh: string;
  api_levels: number[];
  declared_as?: string | null;
}

/** 直接消费单一真源 `shared/plugin-permissions.json` 构建前端权限规则列表 */
const PERMISSION_RULES_LIST: ReadonlyArray<PluginPermissionRule> = Object.freeze(
  (sharedPermissionsData.permissions as ReadonlyArray<SharedPermissionRawEntry>).map((entry) =>
    Object.freeze({
      raw_name: entry.raw_name,
      aliases: [...entry.aliases],
      wit_name: entry.wit_name,
      operation: entry.operation,
      risk: entry.risk as PluginRiskLevel,
      approval: entry.approval as PluginPermissionApproval,
      name_zh: entry.name_zh,
      description_zh: entry.description_zh,
      api_levels: [...entry.api_levels],
      ...(entry.declared_as !== undefined ? { declared_as: entry.declared_as } : {}),
    }),
  ),
);

/** 动态构建规范权限名映射表（key 均为小写规范 raw_name） */
export const PERMISSION_RULE_MAP: ReadonlyMap<string, PluginPermissionRule> = new Map(
  PERMISSION_RULES_LIST.map((rule) => [rule.raw_name.trim().toLowerCase(), rule]),
);

/** 动态构建历史兼容别名映射表（源自 shared/plugin-permissions.json；socket.listen 未登记故保持 unknown_permission） */
export const PERMISSION_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze(
  PERMISSION_RULES_LIST.reduce<Record<string, string>>((acc, rule) => {
    const canonical = rule.raw_name.trim().toLowerCase();
    for (const alias of rule.aliases) {
      const normalizedAlias = alias.trim().toLowerCase();
      if (normalizedAlias && !(normalizedAlias in acc)) {
        acc[normalizedAlias] = canonical;
      }
    }
    return acc;
  }, {}),
);

/** 返回所有已登记的权限规则列表（只读副本） */
export function listKnownPermissionRules(): PluginPermissionRule[] {
  return [...PERMISSION_RULES_LIST];
}

/** 归一化权限名称（去空白、小写化；若为历史别名则映射为对应规范名） */
export function normalizePermissionName(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return "";
  return PERMISSION_ALIAS_MAP[cleaned] ?? cleaned;
}

/** 从 params 提取规范化设备作用域（对齐 permissions.rs::normalize_device_scope） */
export function extractDeviceScopeFromParams(params?: Record<string, unknown>): string | null {
  if (!params) return null;
  const candidate = params.addr ?? params.deviceAddr ?? params.device_addr;
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 256 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

/**
 * 解析权限元数据与动态风险等级（与 Rust `permissions.rs::operation` 完全一致）：
 * 1. `queue` 当 `resourceType === "firmware"` 映射为 `queue.firmware`（high_risk）；
 *    当 `resourceType === "canopus"` 映射为 `queue.canopus`（high_risk）；
 * 2. 历史别名 `get_thirdparty_app_list` / `clipboard` / `transport` 精准匹配；
 * 3. 未登记权限（含错误的 `socket.listen`）归类为 `unknown_permission`，运行期默认拒绝。
 */
export function resolvePermissionRule(
  rawOperation: string,
  params?: Record<string, unknown>,
): PluginPermissionRule {
  const cleaned = rawOperation.trim().toLowerCase();

  let targetName = cleaned;
  if (cleaned === "queue" && params) {
    const resTypeRaw =
      typeof params.resourceType === "string"
        ? params.resourceType
        : typeof params.resource_type === "string"
          ? params.resource_type
          : "";
    const resType = resTypeRaw.trim().toLowerCase();
    if (resType === "firmware") {
      targetName = "queue.firmware";
    } else if (resType === "canopus" || resType === "canopus_module") {
      targetName = "queue.canopus";
    }
  }

  const canonical = PERMISSION_ALIAS_MAP[targetName] ?? targetName;
  const found = PERMISSION_RULE_MAP.get(canonical);

  if (found) {
    return found;
  }

  return {
    raw_name: cleaned || "unknown",
    aliases: [],
    wit_name: cleaned || "unknown",
    operation: cleaned || "unknown",
    risk: "unknown_permission",
    approval: "always_confirm",
    name_zh: `未知权限（${rawOperation.trim() || "未命名"}）`,
    description_zh:
      "该权限未在盘坊安全注册表中登记。为保障穿戴设备与个人数据安全，客户端运行期默认拒绝。",
    api_levels: [],
  };
}

/** 计算某个权限请求允许持久化的 scope 字符串（null 表示严禁记住） */
export function resolveRememberScope(
  rule: PluginPermissionRule,
  params?: Record<string, unknown>,
): string | null {
  if (rule.risk === "high_risk" || rule.risk === "unknown_permission") {
    return null;
  }
  if (rule.approval === "rememberable") {
    return "remembered";
  }
  if (rule.approval === "scoped_session_or_once") {
    const device = extractDeviceScopeFromParams(params);
    return device ? `scoped:${device}` : null;
  }
  return null;
}

export function pendingApi5Permissions(
  declared: string[],
  snapshot: PluginPermissionSnapshot | null,
): PluginPermissionRule[] {
  if (!snapshot || snapshot.failClosed) return [];
  const names = new Set(declared.map(normalizePermissionName));
  return PERMISSION_RULES_LIST.filter(rule =>
    rule.risk === "normal" && rule.approval === "rememberable" &&
    rule.api_levels.includes(5) && names.has(rule.raw_name) &&
    snapshot.definitions.some(d => d.raw_name === rule.raw_name &&
      d.risk === "normal" && d.approval === "rememberable") &&
    !snapshot.grants.some(g => g.permission === rule.raw_name && g.scope.kind === "remembered"),
  );
}

/** 格式化 Rust PermissionScope 为中文说明 */
export function formatPermissionScopeLabel(scope: PluginPermissionScope): string {
  switch (scope.kind) {
    case "remembered":
      return "长期记住";
    case "session":
      return "仅本次会话";
    case "scoped":
      return `本次会话 · 设备尾号 ${scope.device.replace(/[:-]/g, "").slice(-4).toUpperCase()}`;
  }
}

/** 风险等级中文标签与展示语义 */
export interface RiskLevelBadgeMeta {
  label: string;
  shortLabel: string;
  hint: string;
}

export const RISK_LEVEL_META: Readonly<Record<PluginRiskLevel, RiskLevelBadgeMeta>> = {
  normal: {
    label: "常规权限",
    shortLabel: "常规",
    hint: "仅涉及常规界面或只读信息，可选择记住本次授权。",
  },
  sensitive: {
    label: "敏感权限",
    shortLabel: "敏感",
    hint: "涉及网络、队列或设备底层通信，授权后可在插件详情页的「权限管理」中撤销。",
  },
  high_risk: {
    label: "高危权限",
    shortLabel: "高危",
    hint: "涉及固件刷写、底层直传、受控浏览器或局域网监听，严禁永久记住，每次操作均需手动确认。",
  },
  unknown_permission: {
    label: "未知权限（默认拒绝）",
    shortLabel: "未知",
    hint: "未在安全注册表中登记的权限，客户端运行期默认拦截。",
  },
};

/** 从权限 params 中提取插件名或插件 ID */
export function extractPluginNameFromParams(params?: Record<string, unknown>): string {
  if (!params) return "未知插件";
  const candidate =
    params.plugin ?? params.pluginName ?? params.plugin_name ?? params.pluginId ?? params.plugin_id;
  if (typeof candidate === "string" && candidate.trim()) {
    return candidate.trim();
  }
  return "未知插件";
}

/** 格式化权限请求上下文摘要（供弹窗展示设备名、地址、资源类型、目标主机等） */
export interface PermissionContextDetail {
  label: string;
  value: string;
}

export function extractPermissionContextDetails(
  params?: Record<string, unknown>,
): PermissionContextDetail[] {
  if (!params) return [];
  const details: PermissionContextDetail[] = [];
  const pushIfString = (key: string, label: string) => {
    const v = params[key];
    if (typeof v === "string" && v.trim()) {
      details.push({ label, value: v.trim() });
    }
  };

  pushIfString("deviceName", "目标设备");
  pushIfString("addr", "设备地址");
  pushIfString("deviceAddr", "设备地址");
  pushIfString("module", "目标模块");
  pushIfString("name", "任务名称");
  pushIfString("resourceType", "资源类型");
  pushIfString("filePath", "文件路径");
  pushIfString("url", "目标地址");
  pushIfString("host", "目标主机");

  if (typeof params.port === "number" && Number.isFinite(params.port)) {
    details.push({ label: "目标端口", value: String(params.port) });
  }

  return details;
}

// ---------------------------------------------------------------- 权限请求队列管理器

/** 排队中的单条权限确认请求 */
export function permissionTarget(params: Record<string, unknown>) {
  for (const key of ["deviceName", "module", "name", "host"]) {
    const value = params[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 100);
  }
  const addr = extractDeviceScopeFromParams(params);
  if (addr) return "设备尾号 " + addr.replace(/[:-]/g, "").slice(-4).toUpperCase();
  if (typeof params.url === "string") {
    try { return new URL(params.url).hostname || "网络服务"; } catch { return "网络服务"; }
  }
  return params.filePath ? "所选文件" : "当前插件";
}

export interface QueuedPermissionPrompt {
  id: string;
  plugin: string;
  rawOperation: string;
  rule: PluginPermissionRule;
  params: Record<string, unknown>;
  details: PermissionContextDetail[];
  /** 允许记住时的目标 scope（"remembered" 或 "scoped:<addr>"；高危/未知权限恒为 null） */
  rememberScope: string | null;
  /** 是否允许展示「记住选择」选项（高危与未知权限恒为 false） */
  canRemember: boolean;
  /** 绝对毫秒截止时间（可选） */
  deadlineAt?: number;
  /** 关联的前端就绪代次 */
  generation?: number;
  createdAt: number;
}

/** 用户对权限弹窗的决策结果 */
export interface PermissionPromptOutcome {
  granted: boolean;
  remember: boolean;
  rememberScope: string | null;
  rule: PluginPermissionRule;
  reason?: string;
}

interface InternalPermissionQueueEntry {
  prompt: QueuedPermissionPrompt;
  resolve: (outcome: PermissionPromptOutcome) => void;
}

export interface PermissionQueueSnapshot {
  current: QueuedPermissionPrompt | null;
  pendingCount: number;
}

type QueueListener = () => void;

/**
 * 权限弹窗串行队列管理器：
 * - 避免多个插件同时申请权限时弹窗互相覆盖；
 * - 支持 deadlineAt 自动过期淘汰；
 * - 支持页面卸载 / WebView 重载 / 代次切换时一键全部拒绝。
 */
export class PermissionRequestQueue {
  private entries: InternalPermissionQueueEntry[] = [];
  private listeners = new Set<QueueListener>();
  private seq = 1;
  private snapshot: PermissionQueueSnapshot = { current: null, pendingCount: 0 };

  subscribe = (listener: QueueListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PermissionQueueSnapshot => {
    return this.snapshot;
  };

  private emitChange(): void {
    this.pruneExpiredHead();
    const head = this.entries[0]?.prompt ?? null;
    this.snapshot = {
      current: head,
      pendingCount: this.entries.length,
    };
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[plugin/permissions] queue listener error:", err);
      }
    }
  }

  private pruneExpiredHead(): void {
    const now = Date.now();
    while (this.entries.length > 0) {
      const head = this.entries[0];
      if (typeof head.prompt.deadlineAt === "number" && head.prompt.deadlineAt <= now) {
        this.entries.shift();
        head.resolve({
          granted: false,
          remember: false,
          rememberScope: null,
          rule: head.prompt.rule,
          reason: "permission request deadline expired",
        });
      } else {
        break;
      }
    }
  }

  /**
   * 入队一条权限确认请求并返回决策 Promise。
   * 若为未知权限（unknown_permission），按安全红线直接拒绝且不入队弹窗。
   */
  enqueue(input: {
    operation: string;
    params?: Record<string, unknown>;
    deadlineAt?: number;
    generation?: number;
  }): Promise<PermissionPromptOutcome> {
    const params = input.params ?? {};
    const rule = resolvePermissionRule(input.operation, params);

    if (rule.risk === "unknown_permission") {
      return Promise.resolve({
        granted: false,
        remember: false,
        rememberScope: null,
        rule,
        reason: `unknown permission rejected by default: ${input.operation}`,
      });
    }

    if (typeof input.deadlineAt === "number" && input.deadlineAt <= Date.now()) {
      return Promise.resolve({
        granted: false,
        remember: false,
        rememberScope: null,
        rule,
        reason: "permission request deadline expired",
      });
    }

    const plugin = extractPluginNameFromParams(params);
    const rememberScope = resolveRememberScope(rule, params);
    const canRemember = rememberScope !== null && rule.risk !== "high_risk";

    const prompt: QueuedPermissionPrompt = {
      id: `perm-${Date.now()}-${this.seq++}`,
      plugin,
      rawOperation: input.operation,
      rule,
      params,
      details: extractPermissionContextDetails(params),
      rememberScope,
      canRemember,
      deadlineAt: input.deadlineAt,
      generation: input.generation,
      createdAt: Date.now(),
    };

    return new Promise<PermissionPromptOutcome>((resolve) => {
      this.entries.push({ prompt, resolve });
      this.emitChange();
    });
  }

  /** 结算当前队首弹窗（仅当 promptId 匹配时生效，防止双击误结算下一条） */
  resolveCurrent(
    promptId: string,
    decision: { granted: boolean; remember?: boolean; reason?: string },
  ): void {
    const head = this.entries[0];
    if (!head || head.prompt.id !== promptId) return;
    this.entries.shift();

    // 二次兜底：高危权限无论 UI 传何值，remember 恒为 false
    const safeRemember =
      Boolean(decision.granted) &&
      Boolean(decision.remember) &&
      head.prompt.canRemember &&
      head.prompt.rememberScope !== null &&
      head.prompt.rule.risk !== "high_risk";

    head.resolve({
      granted: Boolean(decision.granted),
      remember: safeRemember,
      rememberScope: safeRemember ? head.prompt.rememberScope : null,
      rule: head.prompt.rule,
      reason: decision.reason,
    });
    this.emitChange();
  }

  /** 拒绝所有排队中及当前展示中的权限请求（用于页面卸载 / WebView 重载） */
  rejectAll(reason = "webview_reloaded"): number {
    if (this.entries.length === 0) return 0;
    const drained = this.entries.splice(0, this.entries.length);
    for (const entry of drained) {
      entry.resolve({
        granted: false,
        remember: false,
        rememberScope: null,
        rule: entry.prompt.rule,
        reason,
      });
    }
    this.emitChange();
    return drained.length;
  }

  /** 拒绝所有不属于指定代次的旧请求 */
  rejectObsoleteGeneration(activeGeneration: number): number {
    let rejected = 0;
    const kept: InternalPermissionQueueEntry[] = [];
    for (const entry of this.entries) {
      if (
        typeof entry.prompt.generation === "number" &&
        entry.prompt.generation !== activeGeneration
      ) {
        entry.resolve({
          granted: false,
          remember: false,
          rememberScope: null,
          rule: entry.prompt.rule,
          reason: "frontend readiness generation changed",
        });
        rejected++;
      } else {
        kept.push(entry);
      }
    }
    if (rejected > 0) {
      this.entries = kept;
      this.emitChange();
    }
    return rejected;
  }
}

/** 全局单例权限请求队列 */
export const permissionRequestQueue = new PermissionRequestQueue();

interface NativePermissionResult {
  supported: boolean;
  granted?: boolean;
  remember?: boolean;
}

// 仅合并同一窗口内同时等待同一常规权限的请求。单次确认和拒绝不共享。
let pendingNative: { sessionId: string; done: Promise<boolean>; saved: Map<string, number> } | undefined;

export function requestRuntimePermission(
  input: { operation: string; params: Record<string, unknown>; deadlineAt?: number; generation: number },
  host: {
    snapshot: Api5SessionSnapshot;
    isActive: (sessionId: string) => boolean;
    confirm: (request: {
      sessionId: string; pluginName: string; permissionName: string;
      permissionDesc: string; canRemember: boolean;
      grantScope?: string; targetName: string; highRisk: boolean;
    }) => Promise<NativePermissionResult>;
    save: (args: { pluginId: string; permission: string; scope: string; granted: true }) => Promise<void>;
  },
): Promise<boolean> {
  const { sessionId, pluginId, pluginName, platform } = host.snapshot;
  const { operation, params, deadlineAt } = input;
  const rule = resolvePermissionRule(operation, params);
  const scope = resolveRememberScope(rule, params);
  const expired = () => deadlineAt !== undefined && deadlineAt <= Date.now();
  if (rule.risk === "unknown_permission" || expired()) return Promise.resolve(false);

  async function persist(id: string, remember: boolean) {
    if (remember && scope && id) {
      await host.save({ pluginId: id, permission: rule.raw_name, scope, granted: true });
    }
  }

  async function fallback(id: string, active = () => true) {
    const outcome = await permissionRequestQueue.enqueue(input);
    if (!outcome.granted || expired() || !active()) return false;
    await persist(id, outcome.remember);
    return true;
  }

  if (!sessionId || !pluginId || !pluginName || platform !== "android" || !host.isActive(sessionId)) {
    const id = params.pluginId ?? params.plugin_id ?? params.plugin ?? params.pluginName ?? params.plugin_name;
    return fallback(typeof id === "string" ? id : "");
  }

  if ((params.plugin ?? params.plugin_name ?? params.pluginName) !== pluginName) return Promise.resolve(false);
  const current = () => host.isActive(sessionId) && !expired();
  const previous = pendingNative?.sessionId === sessionId ? pendingNative : undefined;
  const saved = previous?.saved ?? new Map<string, number>();
  const before = saved.get(rule.raw_name) ?? 0;
  const done = (async () => {
    if (previous) await previous.done;
    if (!current()) return false;
    if (scope === "remembered" && (saved.get(rule.raw_name) ?? 0) > before) return true;
    const canRemember = rule.risk !== "high_risk" && scope !== null;
    const result = await host.confirm({
      sessionId, pluginName, permissionName: rule.name_zh, permissionDesc: rule.description_zh, canRemember,
      grantScope: canRemember ? scope ?? undefined : undefined, targetName: permissionTarget(params), highRisk: rule.risk === "high_risk",
    });
    if (!current()) return false;
    if (result.supported === false) return fallback(pluginId, current);
    if (result.supported !== true || result.granted !== true) return false;
    if (canRemember && result.remember === true) {
      await persist(pluginId, true);
      if (scope === "remembered") saved.set(rule.raw_name, before + 1);
    }
    return current();
  })().catch(() => false);
  pendingNative = { sessionId, done, saved };
  void done.then(() => {
    if (pendingNative?.done === done) pendingNative = undefined;
  });
  return done;
}
