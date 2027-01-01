/**
 * 盘坊创作者插件系统 — 在线更新检查与 Kill Switch 拉取/同步桥接
 *
 * 1. 拉取策略：
 *    - 有已安装插件时优先调用 `POST /v1/plugins/updates` 一次取回可更新版本与最新 `kill_switch` 规则集；
 *    - 无已安装插件或仅需刷新风控规则时调用 `GET /v1/plugins/kill-switch`；
 *    - 离线/失败时沿用本地缓存的最后一次有效规则集，绝不清空既有风控规则。
 * 2. 规则求值：与 `server/src/plugins.rs::match_kill_switch` 1:1 对齐（`manifest_id` / `manifest_name` / `sha256` + `affected_versions` + `expires_at`）。
 * 3. Rust 宿主同步：调用 Phase 0B/Phase 1 预留的 `plugin_apply_kill_switch` 命令；若 Rust 侧尚未注册该命令则优雅降级为前端本地状态同步。
 */

import { hasTauri, invoke } from "../tauri.ts";
import {
  checkMarketPluginUpdates,
  fetchPluginKillSwitch,
  PLUGIN_UPDATE_BATCH_SIZE,
  type InstalledPluginUpdateQueryItem,
} from "./pluginMarketApi.ts";
import type {
  InstalledPluginInfo,
  PluginKillSwitchRule,
  PluginKillSwitchSnapshot,
  PluginUpdateEntry,
} from "./types";

const KILL_SWITCH_STORAGE_KEY = "panfang.plugin.kill_switch.v1";

export interface KillSwitchTarget {
  pluginId?: string;
  manifestId?: string | null;
  manifestName: string;
  aliases?: string[];
  sha256Plain?: string;
  version: string;
}

export interface KillSwitchPluginHit {
  pluginId: string;
  pluginName: string;
  rule: PluginKillSwitchRule;
}

export interface KillSwitchRustSyncResult {
  ok: boolean;
  supported: boolean;
  appliedLocally: boolean;
  hits?: KillSwitchPluginHit[];
  error?: string;
}

export interface PluginUpdateAndKillSwitchSyncState {
  syncing: boolean;
  lastSyncedAt: number | null;
  source: "none" | "cache" | "online" | "offline_fallback";
  updates: PluginUpdateEntry[];
  killSwitch: PluginKillSwitchSnapshot;
  hits: KillSwitchPluginHit[];
  rustSynced: boolean;
  rustSupported: boolean;
  lastError: string | null;
}

function isMissingTauriCommandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not found|unknown command|command .* not found|unimplemented/i.test(msg);
}

/** 判定单条 Kill Switch 规则在指定秒级时间戳下是否生效 */
export function isKillSwitchRuleActive(
  rule: PluginKillSwitchRule,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!rule.enabled) return false;
  if (typeof rule.expiresAt === "number" && rule.expiresAt <= nowSec) {
    return false;
  }
  return true;
}

/**
 * 与 `server/src/plugins.rs::match_kill_switch` 完全一致的规则匹配逻辑：
 * - `manifest_id`：大小写不敏感匹配 `manifestId`
 * - `manifest_name`：大小写不敏感匹配 `manifestName` 或历史 `aliases`
 * - `sha256`：大小写不敏感匹配 `sha256Plain`
 * - 若 `affectedVersions` 非空，仅当 `target.version` 命中列表时触发
 */
export function matchKillSwitchRule(
  rules: readonly PluginKillSwitchRule[],
  target: KillSwitchTarget,
  nowSec = Math.floor(Date.now() / 1000),
): PluginKillSwitchRule | null {
  const midLower = target.manifestId?.trim().toLowerCase() || null;
  const mnameLower = target.manifestName.trim().toLowerCase();
  const shaLower = (target.sha256Plain ?? "").trim().toLowerCase();
  const aliasesLower = (target.aliases ?? [])
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);

  for (const rule of rules) {
    if (!isKillSwitchRuleActive(rule, nowSec)) continue;
    if (
      Array.isArray(rule.affectedVersions) &&
      rule.affectedVersions.length > 0 &&
      !rule.affectedVersions.includes(target.version)
    ) {
      continue;
    }
    const matchVal = rule.matchValue.trim().toLowerCase();
    if (!matchVal) continue;

    let hit = false;
    switch (rule.matchType) {
      case "manifest_id":
        hit = midLower !== null && midLower === matchVal;
        break;
      case "manifest_name":
        hit = mnameLower === matchVal || aliasesLower.includes(matchVal);
        break;
      case "sha256":
        hit = shaLower.length > 0 && shaLower === matchVal;
        break;
      default:
        hit = false;
    }
    if (hit) return rule;
  }
  return null;
}

/** 批量求值本机已安装插件是否命中 Kill Switch 规则 */
export function evaluateInstalledPluginsKillSwitch(
  installed: readonly InstalledPluginInfo[],
  rules: readonly PluginKillSwitchRule[],
  nowSec = Math.floor(Date.now() / 1000),
): { blockedPluginIds: string[]; hits: KillSwitchPluginHit[] } {
  const hits: KillSwitchPluginHit[] = [];
  const blockedPluginIds: string[] = [];

  const installedRules = rules.filter((rule) => rule.matchType !== "sha256" || rule.action === "disable");
  for (const plugin of installed) {
    const matched = matchKillSwitchRule(
      installedRules,
      {
        pluginId: plugin.pluginId,
        manifestId: plugin.manifest.id ?? null,
        manifestName: plugin.manifest.name || plugin.name,
        version: plugin.version,
        sha256Plain: plugin.packageSha256 ?? undefined,
      },
      nowSec,
    );
    if (matched) {
      hits.push({
        pluginId: plugin.pluginId,
        pluginName: plugin.name,
        rule: matched,
      });
      blockedPluginIds.push(plugin.pluginId);
    }
  }
  return { blockedPluginIds, hits };
}

/** 读取本机最后一次有效 Kill Switch 快照（供离线场景沿用） */
export function loadCachedKillSwitchSnapshot(): PluginKillSwitchSnapshot {
  const empty: PluginKillSwitchSnapshot = { ruleVersion: 0, fetchedAt: 0, rules: [] };
  if (typeof localStorage === "undefined") return empty;
  try {
    const raw = localStorage.getItem(KILL_SWITCH_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PluginKillSwitchSnapshot>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rules)) {
      return empty;
    }
    return {
      ruleVersion: typeof parsed.ruleVersion === "number" ? parsed.ruleVersion : 0,
      fetchedAt: typeof parsed.fetchedAt === "number" ? parsed.fetchedAt : 0,
      rules: parsed.rules,
    };
  } catch {
    return empty;
  }
}

/** 持久化最新 Kill Switch 快照（离线设备沿用最后一次有效规则） */
export function saveCachedKillSwitchSnapshot(snapshot: PluginKillSwitchSnapshot): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(KILL_SWITCH_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* 忽略本地存储空间不足或禁用异常 */
  }
}

/**
 * 将最新 Kill Switch 规则集同步到 Rust 宿主（`plugin_apply_kill_switch`）。
 * 若 Phase 1 Rust 侧尚未暴露该命令，则优雅降级并返回 `supported: false`，绝不中断主流程。
 */
export async function applyKillSwitchToRust(
  snapshot: PluginKillSwitchSnapshot,
): Promise<KillSwitchRustSyncResult> {
  if (!hasTauri || !invoke) {
    return {
      ok: true,
      supported: false,
      appliedLocally: true,
    };
  }
  try {
    const hits = await invoke("plugin_apply_kill_switch", {
      ruleVersion: snapshot.ruleVersion,
      fetchedAt: snapshot.fetchedAt,
      rules: snapshot.rules,
    }) as KillSwitchPluginHit[];
    return {
      ok: true,
      supported: true,
      appliedLocally: true,
      hits,
    };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return {
        ok: true,
        supported: false,
        appliedLocally: true,
        error: "Rust 后端尚未启用 `plugin_apply_kill_switch`，已降级为前端规则缓存同步",
      };
    }
    return {
      ok: false,
      supported: true,
      appliedLocally: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------- 全局可订阅同步状态

let syncState: PluginUpdateAndKillSwitchSyncState = {
  syncing: false,
  lastSyncedAt: null,
  source: "none",
  updates: [],
  killSwitch: loadCachedKillSwitchSnapshot(),
  hits: [],
  rustSynced: false,
  rustSupported: true,
  lastError: null,
};

const syncListeners = new Set<() => void>();

function updateSyncState(patch: Partial<PluginUpdateAndKillSwitchSyncState>): void {
  syncState = { ...syncState, ...patch };
  for (const listener of syncListeners) {
    try {
      listener();
    } catch (err) {
      console.error("[plugin/killSwitchSync] listener error:", err);
    }
  }
}

export function getPluginSyncState(): PluginUpdateAndKillSwitchSyncState {
  return syncState;
}

export function subscribePluginSyncState(listener: () => void): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

/** 将本机 `InstalledPluginInfo[]` 转换为 `POST /v1/plugins/updates` 请求项 */
export function buildUpdatesQueryItems(
  installed: readonly InstalledPluginInfo[],
): InstalledPluginUpdateQueryItem[] {
  return installed.map((p) => ({
    manifestId: p.manifest.id ?? null,
    manifestName: p.manifest.name || p.name,
    version: p.version,
  }));
}

// 与原生端一致。旧请求也可能带回更新的规则，不能只按请求先后取舍。
function newerSnapshot(a: PluginKillSwitchSnapshot, b: PluginKillSwitchSnapshot) {
  return a.ruleVersion > b.ruleVersion || (a.ruleVersion === b.ruleVersion && a.fetchedAt > b.fetchedAt);
}

let syncSequence = 0;
let completedSequence = 0;
let applyQueue = Promise.resolve();

/**
 * 同步插件在线更新与 Kill Switch 规则：
 * - 有已装插件：调用 `POST /v1/plugins/updates`（同时取回更新列表与最新规则）；
 * - 无已装插件：调用 `GET /v1/plugins/kill-switch`；
 * - 命中规则后自动持久化缓存并尝试同步到 Rust `plugin_apply_kill_switch`。
 */
export async function syncPluginUpdatesAndKillSwitch(options: {
  installed: readonly InstalledPluginInfo[];
  baseUrl?: string;
  appVersion?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<PluginUpdateAndKillSwitchSyncState> {
  const { installed, baseUrl, appVersion, signal, fetchImpl } = options;
  const sequence = ++syncSequence;
  updateSyncState({ syncing: true, lastError: null });

  const nextUpdates: PluginUpdateEntry[] = [];
  let nextSnapshot = syncState.killSwitch;
  let source: PluginUpdateAndKillSwitchSyncState["source"] = "offline_fallback";
  let lastError: string | null = null;

  const request = { baseUrl, appVersion, signal, fetchImpl };
  const items = buildUpdatesQueryItems(installed);
  for (let i = 0; i < items.length; i += PLUGIN_UPDATE_BATCH_SIZE) {
    const res = await checkMarketPluginUpdates(items.slice(i, i + PLUGIN_UPDATE_BATCH_SIZE), request);
    if (res.status !== "ok") {
      lastError = res.message;
      break;
    }
    nextUpdates.push(...res.data.updates);
    if (newerSnapshot(res.data.killSwitch, nextSnapshot)) nextSnapshot = res.data.killSwitch;
    source = "online";
  }
  if (!items.length || lastError !== null) {
    const ksRes = await fetchPluginKillSwitch(request);
    if (ksRes.status === "ok") {
      if (newerSnapshot(ksRes.data, nextSnapshot)) nextSnapshot = ksRes.data;
      source = "online";
    } else if (!items.length) {
      lastError = ksRes.message;
    }
  }

  // 仅串行提交结果，避免原生回执晚到时，界面与离线缓存各自保留不同版本。
  const applying = applyQueue.then(async () => {
    const stale = sequence < completedSequence;
    const newer = newerSnapshot(nextSnapshot, syncState.killSwitch);
    if (stale && !newer) return;
    const snapshot = newer ? nextSnapshot : syncState.killSwitch;
    if (newer) saveCachedKillSwitchSnapshot(snapshot);
    const rustRes = await applyKillSwitchToRust(snapshot);
    const hits = rustRes.supported
      ? rustRes.hits ?? []
      : evaluateInstalledPluginsKillSwitch(installed, snapshot.rules).hits;

    completedSequence = Math.max(sequence, completedSequence);
    updateSyncState({
      syncing: completedSequence < syncSequence,
      lastSyncedAt: Date.now(),
      source: stale ? syncState.source : source,
      // 分批检查一旦中断，保留上次完整结果，不拿半份列表覆盖。
      updates: stale || lastError !== null ? syncState.updates : nextUpdates,
      killSwitch: snapshot,
      hits,
      rustSynced: rustRes.ok && rustRes.supported,
      rustSupported: rustRes.supported,
      lastError: !rustRes.ok && rustRes.error ? rustRes.error : stale ? syncState.lastError : lastError,
    });
  });
  applyQueue = applying.catch(() => {});
  await applying;
  return syncState;
}
