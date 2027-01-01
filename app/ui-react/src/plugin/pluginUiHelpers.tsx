import { DEVICE_CODE_LABELS } from "../app/xiaomiModels";
/**
 * 盘坊创作者插件系统 — 插件页面共享辅助模块
 *
 * 集中维护：
 * 1. 最近使用插件记录（localStorage + 内存订阅，支撑「我的插件」按最近使用排序）；
 * 2. 市场摘要轻量缓存（离线/本地详情反查市场图标、更新说明与下载地址）；
 * 3. 本机插件 ↔ 市场条目匹配、版本号比较、设备名映射与友好分类文案；
 * 4. 统一的市场插件安全下载、SHA-256 校验与安装闭环；
 * 5. 插件市场、管理和详情页共用的圆形图标。
 */

import { createPluginDetailLoader } from "./pluginDetailLoader";
import { useEffect, useState } from "react";
import { Plug } from "@phosphor-icons/react";
import { deviceCodeLabel } from "../app/constants";
import { fetchInstalledPlugins, installPluginFromUrl } from "./frontbridge";
import { getPluginSyncState, matchKillSwitchRule, syncPluginUpdatesAndKillSwitch } from "./killSwitchSync";
import {
  fetchMarketPluginDetail,
  parseSemverTriple,
  requestPluginDownloadManifest,
} from "./pluginMarketApi";
import type {
  InstalledPluginInfo,
  MarketPluginDetail,
  MarketPluginSummary,
  PluginUpdateEntry,
} from "./types";

const RECENT_USED_STORAGE_KEY = "panfang.plugin.recent_used.v1";
const MAX_RECENT_ENTRIES = 64;

export const PLUGIN_CATEGORIES = [
  { id: "all", label: "全部" },
  { id: "tool", label: "工具" },
  { id: "companion", label: "伴侣应用" },
  { id: "watchface_tool", label: "表盘工具" },
  { id: "game", label: "游戏" },
  { id: "theme", label: "主题美化" },
  { id: "other", label: "其他" },
] as const;

export const FALLBACK_XIAOMI_DEVICE_NAMES = [...new Set(Object.values(DEVICE_CODE_LABELS))];

// ---------------------------------------------------------------- 最近使用记录

const recentUsedListeners = new Set<() => void>();
let recentUsedVersion = 0;

function readRecentUsedMap(): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(RECENT_USED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        out[k.toLowerCase()] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeRecentUsedMap(map: Record<string, number>): void {
  if (typeof localStorage === "undefined") return;
  try {
    const sorted = Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_RECENT_ENTRIES);
    localStorage.setItem(RECENT_USED_STORAGE_KEY, JSON.stringify(Object.fromEntries(sorted)));
  } catch {
    /* 忽略本地存储空间不足或禁用异常 */
  }
}

/** 记录插件最近打开时间，驱动首页「我的插件」按最近使用排序 */
export function recordPluginLastUsed(pluginId: string): void {
  const key = pluginId.trim().toLowerCase();
  if (!key) return;
  const map = readRecentUsedMap();
  map[key] = Date.now();
  writeRecentUsedMap(map);
  recentUsedVersion += 1;
  for (const listener of recentUsedListeners) {
    try {
      listener();
    } catch {
      /* 忽略订阅方异常 */
    }
  }
}

export function subscribeRecentPluginUsage(listener: () => void): () => void {
  recentUsedListeners.add(listener);
  return () => {
    recentUsedListeners.delete(listener);
  };
}

export function getRecentPluginUsageVersion(): number {
  return recentUsedVersion;
}

/** 将已安装插件按最近使用时间降序排序；未打开过的优先排可用的 */
export function sortPluginsByRecentUsage(
  plugins: readonly InstalledPluginInfo[],
): InstalledPluginInfo[] {
  const recentMap = readRecentUsedMap();
  return plugins
    .map((plugin, index) => {
      const idKey = plugin.pluginId.toLowerCase();
      const manifestIdKey = plugin.manifest.id?.toLowerCase() ?? "";
      const nameKey = plugin.name.toLowerCase();
      const lastUsed = Math.max(
        recentMap[idKey] ?? 0,
        manifestIdKey ? (recentMap[manifestIdKey] ?? 0) : 0,
        recentMap[nameKey] ?? 0,
      );
      const runnable = plugin.enabled && !plugin.blocked ? 1 : 0;
      return { plugin, index, lastUsed, runnable };
    })
    .sort((a, b) => {
      if (a.lastUsed !== b.lastUsed) return b.lastUsed - a.lastUsed;
      if (a.runnable !== b.runnable) return b.runnable - a.runnable;
      return a.index - b.index;
    })
    .map((entry) => entry.plugin);
}

// ---------------------------------------------------------------- 市场摘要轻量缓存

export const pluginDetails = createPluginDetailLoader(fetchMarketPluginDetail);

const marketSummaryCache = new Map<string, MarketPluginSummary>();

export function cacheMarketPluginSummaries(items: readonly MarketPluginSummary[]): void {
  for (const item of items) {
    if (!item.id) continue;
    const key = item.id.toLowerCase();
    const previous = marketSummaryCache.get(key);
    if (previous && (previous.currentVersionId !== item.currentVersionId ||
        previous.updatedAt !== item.updatedAt || previous.summary !== item.summary)) {
      pluginDetails.invalidate(item.id);
    }
    marketSummaryCache.set(key, item);
  }
}

export function listCachedMarketSummaries(): MarketPluginSummary[] {
  return Array.from(marketSummaryCache.values());
}

// ---------------------------------------------------------------- 匹配与版本比较

export function findInstalledPluginForMarket(
  installed: readonly InstalledPluginInfo[],
  market: Pick<MarketPluginSummary, "id" | "manifestId" | "manifestName"> & {
    aliases?: readonly string[];
  },
): InstalledPluginInfo | undefined {
  const targetIds = new Set<string>();
  if (market.manifestId?.trim()) targetIds.add(market.manifestId.trim().toLowerCase());
  if (market.manifestName?.trim()) targetIds.add(market.manifestName.trim().toLowerCase());
  if (market.id?.trim()) targetIds.add(market.id.trim().toLowerCase());
  for (const alias of market.aliases ?? []) {
    if (alias.trim()) targetIds.add(alias.trim().toLowerCase());
  }

  for (const p of installed) {
    if (p.manifest.id && targetIds.has(p.manifest.id.trim().toLowerCase())) return p;
    if (p.manifest.name && targetIds.has(p.manifest.name.trim().toLowerCase())) return p;
    if (targetIds.has(p.pluginId.trim().toLowerCase())) return p;
    if (targetIds.has(p.name.trim().toLowerCase())) return p;
  }
  return undefined;
}

export function findMarketSummaryForInstalled(
  summaries: readonly MarketPluginSummary[],
  plugin: InstalledPluginInfo,
): MarketPluginSummary | undefined {
  const keys = new Set<string>([
    plugin.pluginId.trim().toLowerCase(),
    plugin.name.trim().toLowerCase(),
  ]);
  if (plugin.manifest.id?.trim()) keys.add(plugin.manifest.id.trim().toLowerCase());
  if (plugin.manifest.name?.trim()) keys.add(plugin.manifest.name.trim().toLowerCase());

  return summaries.find(
    (item) =>
      (item.manifestId && keys.has(item.manifestId.trim().toLowerCase())) ||
      keys.has(item.manifestName.trim().toLowerCase()) ||
      keys.has(item.id.trim().toLowerCase()),
  );
}

export function findUpdateEntryForPlugin(
  updates: readonly PluginUpdateEntry[],
  plugin: InstalledPluginInfo,
): PluginUpdateEntry | undefined {
  const localManifestId = plugin.manifest.id?.trim().toLowerCase() ?? "";
  const localManifestName = (plugin.manifest.name || plugin.name).trim().toLowerCase();
  const localPluginId = plugin.pluginId.trim().toLowerCase();

  return updates.find(
    (u) => u.version !== plugin.version && (
      (localManifestId && u.manifestId && u.manifestId.trim().toLowerCase() === localManifestId) ||
      u.manifestName.trim().toLowerCase() === localManifestName ||
      u.pluginId.trim().toLowerCase() === localPluginId),
  );
}

/** 比较两个三段版本号：>0 表示 a 更新，<0 表示 b 更新，0 表示相同或无法解析 */
export function comparePluginVersions(a: string, b: string): number {
  const pa = parseSemverTriple(a);
  const pb = parseSemverTriple(b);
  if (!pa || !pb) return 0;
  if (pa[0] !== pb[0]) return pa[0] - pb[0];
  if (pa[1] !== pb[1]) return pa[1] - pb[1];
  return pa[2] - pb[2];
}

export function isMarketVersionNewer(
  marketVersion: string | null | undefined,
  localVersion: string | null | undefined,
): boolean {
  if (!marketVersion || !localVersion) return false;
  return comparePluginVersions(marketVersion, localVersion) > 0;
}

// ---------------------------------------------------------------- 文案格式化

export function pluginCategoryLabel(categoryId: string): string {
  const found = PLUGIN_CATEGORIES.find((c) => c.id === categoryId);
  return found ? found.label : "全部";
}

export function pluginRuntimeLabel(runtime: unknown): string {
  if (typeof runtime === "string" && runtime.trim()) {
    const low = runtime.trim().toLowerCase();
    if (low === "component") return "Wasm Component";
    if (low === "javascript" || low === "js") return "JavaScript";
    if (low === "python") return "Python";
    return runtime.trim();
  }
  if (runtime && typeof runtime === "object") {
    const kind = (runtime as Record<string, unknown>).kind;
    if (typeof kind === "string" && kind.trim()) return pluginRuntimeLabel(kind);
  }
  return "Wasm Component";
}

export function isPythonRuntimePlugin(plugin: InstalledPluginInfo): boolean {
  const rt = pluginRuntimeLabel(plugin.manifest.runtime).toLowerCase();
  return rt === "python" || plugin.status === "waiting_runtime";
}

/** 将服务端机型代号数组映射为用户可读的设备名称列表 */
export function formatSupportedDevices(models: readonly string[] | undefined): string[] {
  if (!models || models.length === 0) return FALLBACK_XIAOMI_DEVICE_NAMES;
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const raw of models) {
    const code = raw.trim();
    if (!code) continue;
    const mapped = deviceCodeLabel(code);
    const label = mapped !== "当前设备" ? mapped : code;
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels.length > 0 ? labels : FALLBACK_XIAOMI_DEVICE_NAMES;
}

export function formatShortDate(tsSec: number | null | undefined): string {
  if (!tsSec || !Number.isFinite(tsSec) || tsSec <= 0) return "";
  const ms = tsSec > 1e12 ? tsSec : tsSec * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function isRenderableIconUrl(src: string | null | undefined): boolean {
  const s = (src ?? "").trim();
  return /^https?:\/\//i.test(s) || /^data:image\//i.test(s);
}

// ---------------------------------------------------------------- 统一市场插件安全下载与安装

export interface DownloadAndInstallResult {
  ok: boolean;
  supported: boolean;
  blocked?: boolean;
  plugin?: InstalledPluginInfo;
  detail?: MarketPluginDetail;
  message: string;
}

/**
 * 市场插件下载安装闭环：
 * 1. 重新确认当前上架版本，校验平台 Kill Switch（服务端响应 + 本地缓存规则双检）；
 * 2. 申请签名下载清单（处理 403 plugin_kill_switched）；
 * 3. 调用 Rust `plugin_install_from_url` 下载、核验 SHA-256 并完成安装。
 */
export async function downloadAndInstallMarketPlugin(options: {
  marketId: string;
  expectedVersionId: string | null | undefined;
  onMarketChanged: () => void;
  onStage?: (label: string) => void;
}): Promise<DownloadAndInstallResult> {
  const { marketId, expectedVersionId, onMarketChanged, onStage } = options;
  const refresh = () => {
    void fetchInstalledPlugins()
      .then(installed => syncPluginUpdatesAndKillSwitch({ installed }))
      .catch(() => {});
    onMarketChanged();
  };
  onStage?.("确认当前版本…");
  const checked = await pluginDetails.confirmVersion(marketId, expectedVersionId);
  if (!checked.ok) {
    refresh();
    return { ok: false, supported: true, message: checked.message };
  }
  const { detail, versionId: targetVersionId } = checked;

  if (detail.killSwitch) {
    refresh();
    return {
      ok: false,
      supported: true,
      blocked: true,
      detail,
      message: detail.killSwitch.reason
        ? `该插件已被安全停用：${detail.killSwitch.reason}`
        : "该插件已被平台安全策略停用，无法安装",
    };
  }

  const localRuleHit = matchKillSwitchRule(getPluginSyncState().killSwitch.rules, {
    pluginId: detail.id,
    manifestId: detail.manifestId ?? null,
    manifestName: detail.manifestName || detail.displayName,
    aliases: detail.aliases,
    sha256Plain: detail.sha256Plain,
    version: detail.version,
  });
  if (localRuleHit) {
    return {
      ok: false,
      supported: true,
      blocked: true,
      detail,
      message: localRuleHit.reason
        ? `该插件已被安全停用：${localRuleHit.reason}`
        : "该插件命中安全规则，无法安装",
    };
  }

  onStage?.("准备下载…");
  // 查详情和申请下载是两次请求，平台可能在此期间切换当前版本。
  const dlRes = await requestPluginDownloadManifest(targetVersionId, { requireCurrent: true });
  if (dlRes.status === "kill_switched") {
    pluginDetails.invalidate(marketId);
    refresh();
    return {
      ok: false,
      supported: true,
      blocked: true,
      detail,
      message: dlRes.message || "该插件已被平台安全策略停用，无法下载",
    };
  }
  if (dlRes.status !== "ok") {
    if (dlRes.status === "not_deployed" ||
        (dlRes.status === "error" && dlRes.code === "plugin_version_changed")) {
      pluginDetails.invalidate(marketId);
      refresh();
      return { ok: false, supported: true, message: "插件版本已变化或下架，请核对当前版本后再试" };
    }
    return {
      ok: false,
      supported: true,
      detail,
      message: dlRes.message,
    };
  }

  const manifest = dlRes.data;
  if (manifest.versionId !== targetVersionId || (manifest.pluginId && manifest.pluginId !== marketId)) {
    refresh();
    return { ok: false, supported: true, message: "插件版本不一致，请核对当前版本后再试" };
  }
  const safeSlug =
    (detail.manifestName || detail.id).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64) || "plugin";
  const fileName = `${safeSlug}-${manifest.version || detail.version || "latest"}.abp`;

  onStage?.("下载安装…");
  const installRes = await installPluginFromUrl({
    ...manifest,
    pluginId: manifest.pluginId || detail.id,
    versionId: manifest.versionId || targetVersionId,
    fileName,
  });

  return {
    ok: installRes.ok,
    supported: installRes.supported,
    plugin: installRes.plugin,
    detail,
    message: installRes.message,
  };
}

// ---------------------------------------------------------------- 插件图标统一按圆形居中裁切

export function PluginIconFrame({
  src,
  size = 48,
  className = "",
}: {
  src?: string | null;
  size?: number;
  className?: string;
}) {
  const validSrc = isRenderableIconUrl(src) ? src!.trim() : "";
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [validSrc]);

  const showImg = Boolean(validSrc) && !failed;

  return (
    <div
      className={`shrink-0 overflow-hidden border border-[var(--pf-bd-5)] flex items-center justify-center ${
        showImg
          ? "bg-[var(--pf-bg-5)]"
          : "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
      } ${className}`}
      style={{ width: size, height: size, borderRadius: "50%" }}
    >
      {showImg ? (
        <img
          src={validSrc}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="pf-round-icon-image"
        />
      ) : (
        <Plug
          weight="fill"
          style={{ width: Math.round(size * 0.46), height: Math.round(size * 0.46) }}
        />
      )}
    </div>
  );
}
