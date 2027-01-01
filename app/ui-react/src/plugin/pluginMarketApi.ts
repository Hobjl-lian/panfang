import { upgradeText } from "../app/errorDisplay.ts";
/**
 * 盘坊创作者插件系统 — 插件市场 `/v1/plugins` API 客户端封装
 *
 * 与 Phase 3 服务端 `server/src/plugins.rs` 路由与 JSON 契约精确对齐（服务域名 `https://api.hobjl-shop.top`）：
 * - `GET  /v1/plugins/list` — 分页/搜索/分类/api_level 列表（支持 ETag / 304 与嵌套 `current_version`）
 * - `GET  /v1/plugins/:id` — 插件详情、别名、截图对象、版本历史、Kill Switch 命中提示
 * - `POST /v1/plugins/updates` — 批量检查可更新版本（请求字段 `plugins`）与最新 `kill_switch` 规则集
 * - `GET  /v1/plugins/kill-switch` — 拉取当前生效的 Kill Switch 规则集（`no-store`）
 * - `POST /v1/plugins/:version_id/download` — 签名下载清单（含 `403 plugin_kill_switched` 识别、`download_url` + `fallback_url` + `sha256_plain`）
 * - `GET  /v1/plugins/runtime-assets` — 运行时资产清单（`assets` 数组 + `cpython` 快捷引用）
 * - `GET  /v1/plugins/icon/:id` & `GET /v1/plugins/screenshot/:id` — 图标与截图 URL 解析
 *
 * 所有请求自动携带能力头 `X-Panfang-App-Version`，与 `server/src/market.rs`、`server/src/api_client.rs` 识别口径完全一致。
 * 兼容服务端尚未部署（404 / 501）或网络不可达时的友好降级，绝不抛未捕获异常。
 */

import { hasTauri, invoke } from "../tauri.ts";
import type {
  InstalledPluginInfo,
  MarketPluginDetail,
  MarketPluginDownloadManifest,
  MarketPluginListResponse,
  MarketPluginScreenshot,
  MarketPluginSummary,
  MarketPluginVersion,
  PluginKillSwitchRule,
  PluginKillSwitchSnapshot,
  PluginUpdateEntry,
  PluginUpdatesResponse,
  RuntimeAssetEntry,
  RuntimeAssetsManifest,
} from "./types";

export const PLUGIN_MARKET_API_BASE = "https://api.hobjl-shop.top";

/** 服务端能力判定头（对齐 `server/src/plugins.rs::supports_plugin_resources`） */
export const PANFANG_APP_VERSION_HEADER = "X-Panfang-App-Version";

/** 服务端启用插件接管（`ext`）与 `canopus_module` 的最低客户端版本阈值 */
export const MIN_PLUGIN_CAPABLE_APP_VERSION = "0.6.0";

/** 精确对齐 `server/src/plugins.rs::PLUGIN_CATEGORIES` */
export const SERVER_PLUGIN_CATEGORIES = [
  "tool",
  "companion",
  "watchface_tool",
  "game",
  "theme",
  "other",
] as const;

export type ServerPluginCategory = (typeof SERVER_PLUGIN_CATEGORIES)[number];

export type MarketApiResult<T> =
  | { status: "ok"; data: T }
  | { status: "kill_switched"; code: "plugin_kill_switched"; message: string; httpStatus: 403 }
  | { status: "not_deployed"; message: string }
  | { status: "offline"; message: string }
  | { status: "error"; message: string; code?: string; httpStatus?: number };

export interface ListMarketPluginsQuery {
  q?: string;
  category?: string;
  apiLevel?: number;
  page?: number;
  pageSize?: number;
  etag?: string | null;
  signal?: AbortSignal;
  appVersion?: string;
  fetchImpl?: typeof fetch;
}

export interface InstalledPluginUpdateQueryItem {
  id?: string;
  manifestId?: string | null;
  manifestName?: string;
  version?: string;
  releaseSeq?: number;
}

let configuredClientAppVersion: string = MIN_PLUGIN_CAPABLE_APP_VERSION;

/** 与 `server/src/plugins.rs::parse_semver_triple` 一致的三段版本号解析 */
export function parseSemverTriple(raw: string): [number, number, number] | null {
  const trimmed = raw.trim().replace(/^[vV]/, "");
  if (!trimmed) return null;
  const core = trimmed.split(/[-+\s/]/)[0] ?? "";
  const parts = core.split(".");
  if (parts.length < 2) return null;
  const major = Number(parts[0]);
  const minor = Number(parts[1]);
  const patch = parts[2] !== undefined && parts[2] !== "" ? Number(parts[2]) : 0;
  if (
    !Number.isInteger(major) ||
    !Number.isInteger(minor) ||
    !Number.isInteger(patch) ||
    major < 0 ||
    minor < 0 ||
    patch < 0
  ) {
    return null;
  }
  return [major, minor, patch];
}

/** 判定版本是否满足服务端 `supports_plugin_resources` 门槛（>= 0.6.0） */
export function supportsPluginResourcesVersion(raw: string): boolean {
  const parsed = parseSemverTriple(raw);
  const min = parseSemverTriple(MIN_PLUGIN_CAPABLE_APP_VERSION)!;
  if (!parsed) return false;
  if (parsed[0] !== min[0]) return parsed[0] > min[0];
  if (parsed[1] !== min[1]) return parsed[1] > min[1];
  return parsed[2] >= min[2];
}

/**
 * 配置全局客户端版本号（用于 `X-Panfang-App-Version` 能力头）。
 * 默认仅在版本 `>= 0.6.0` 时覆盖，防止开发期旧版本号导致服务端误隐藏 `ext` 与 `canopus_module`。
 */
export function setPluginClientAppVersion(
  version: string | null | undefined,
  options?: { allowLegacy?: boolean },
): string {
  const trimmed = (version ?? "").trim();
  if (!trimmed) {
    configuredClientAppVersion = MIN_PLUGIN_CAPABLE_APP_VERSION;
    return configuredClientAppVersion;
  }
  if (options?.allowLegacy || supportsPluginResourcesVersion(trimmed)) {
    configuredClientAppVersion = trimmed;
  }
  return configuredClientAppVersion;
}

export function getPluginClientAppVersion(): string {
  return configuredClientAppVersion;
}

/** 构造与服务端 `market.rs` / `api_client.rs` / `plugins.rs` 对齐的客户端能力头 */
export function buildPluginCapabilityHeaders(appVersion?: string): Record<string, string> {
  const ver = (appVersion ?? configuredClientAppVersion).trim() || MIN_PLUGIN_CAPABLE_APP_VERSION;
  return {
    [PANFANG_APP_VERSION_HEADER]: ver,
  };
}

function normalizeBaseUrl(baseUrl?: string): string {
  return (baseUrl || PLUGIN_MARKET_API_BASE).replace(/\/+$/, "");
}

/** 将服务端返回的相对资产路径（如 `/v1/plugins/icon/:id`）解析为绝对 URL */
export function resolvePluginAssetUrl(
  rawUrl: string | null | undefined,
  baseUrl?: string,
): string | null {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const base = normalizeBaseUrl(baseUrl);
  if (trimmed.startsWith("/")) return `${base}${trimmed}`;
  return `${base}/${trimmed}`;
}

/** 构造插件图标地址：`GET /v1/plugins/icon/:id` */
export function getPluginIconUrl(pluginId: string, baseUrl?: string): string {
  return `${normalizeBaseUrl(baseUrl)}/v1/plugins/icon/${encodeURIComponent(pluginId.trim())}`;
}

/** 构造插件截图地址：`GET /v1/plugins/screenshot/:id` */
export function getPluginScreenshotUrl(screenshotId: string, baseUrl?: string): string {
  return `${normalizeBaseUrl(baseUrl)}/v1/plugins/screenshot/${encodeURIComponent(screenshotId.trim())}`;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as Record<string, unknown>;
}

function pickString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function pickNumber(obj: Record<string, unknown>, fallback: number, ...keys: string[]): number {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return fallback;
}

function pickNullableNumber(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

function pickStringArray(obj: Record<string, unknown>, ...keys: string[]): string[] {
  for (const k of keys) {
    const v = obj[k];
    if (Array.isArray(v)) {
      return v.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    }
  }
  return [];
}

function normalizePrivacyUrl(value: string): string | null {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function normalizePluginVersion(
  raw: unknown,
  fallback: { version?: string; apiLevel?: number; runtime?: string } = {},
): MarketPluginVersion | null {
  const v = asRecord(raw);
  if (!v) return null;
  const id = pickString(v, "id", "version_id", "versionId");
  const version = pickString(v, "version") || fallback.version || "1.0.0";
  if (!id && !version) return null;

  return {
    id,
    pluginId: pickString(v, "plugin_id", "pluginId") || undefined,
    version,
    releaseSeq: pickNumber(v, 1, "release_seq", "releaseSeq"),
    apiLevel: pickNumber(v, fallback.apiLevel ?? 4, "api_level", "apiLevel"),
    runtime: pickString(v, "runtime") || fallback.runtime || "component",
    wasiVersion: pickNullableNumber(v, "wasi_version", "wasiVersion") ?? undefined,
    entryFile: pickString(v, "entry_file", "entryFile") || undefined,
    webEntry: pickString(v, "web_entry", "webEntry") || null,
    packageSize: pickNumber(v, 0, "package_size", "packageSize", "size"),
    sha256Plain: pickString(v, "sha256_plain", "sha256Plain"),
    changelog: pickString(v, "changelog"),
    privacyPolicyUrl: normalizePrivacyUrl(pickString(v, "privacy_policy_url", "privacyPolicyUrl")),
    capabilityNotes: Array.from(new Set(
      pickStringArray(v, "capability_notes", "capabilityNotes").map(note => note.trim()),
    )),
    permissions: pickStringArray(v, "permissions"),
    highRiskPermissions: pickStringArray(v, "high_risk_perms", "highRiskPermissions"),
    unknownPermissions: pickStringArray(v, "unknown_perms", "unknownPermissions"),
    installExtensions: pickStringArray(v, "install_extensions", "installExtensions"),
    additionalFiles: pickStringArray(v, "additional_files", "additionalFiles"),
    storageDirsMode: pickString(v, "storage_dirs_mode", "storageDirsMode") || undefined,
    resourceInstallStatus:
      pickString(v, "resource_install_status", "resourceInstallStatus") || undefined,
    minAppVersion: pickString(v, "min_app_version", "minAppVersion") || null,
    createdAt: pickNullableNumber(v, "created_at", "createdAt"),
  };
}

function normalizePluginSummary(raw: unknown, baseUrl?: string): MarketPluginSummary | null {
  const o = asRecord(raw);
  if (!o) return null;

  const id = pickString(o, "id", "plugin_id", "pluginId");
  const manifestName = pickString(o, "manifest_name", "manifestName", "name");
  const displayName =
    pickString(o, "display_name", "displayName", "manifest_name", "manifestName", "name") || id;
  if (!id && !manifestName) return null;

  const cv = asRecord(o.current_version ?? o.currentVersion);
  const iconRaw = pickString(o, "icon_url", "iconUrl", "icon_path");

  return {
    id: id || manifestName,
    manifestId: pickString(o, "manifest_id", "manifestId") || null,
    manifestName: manifestName || displayName,
    displayName,
    summary: pickString(o, "summary", "description"),
    category: pickString(o, "category") || "tool",
    iconUrl: resolvePluginAssetUrl(iconRaw, baseUrl),
    authorAlias: pickString(o, "author", "author_alias", "authorAlias") || "创作者",
    website: pickString(o, "website") || null,
    supportedModels: pickStringArray(
      o,
      "supported_models",
      "supportedModels",
      "supported_devices",
      "supportedDevices",
    ),
    currentVersionId:
      (cv ? pickString(cv, "id", "version_id", "versionId") : "") ||
      pickString(o, "current_version_id", "currentVersionId") ||
      null,
    version: (cv ? pickString(cv, "version") : "") || pickString(o, "version") || "1.0.0",
    releaseSeq: cv
      ? pickNumber(cv, 1, "release_seq", "releaseSeq")
      : pickNumber(o, 1, "release_seq", "releaseSeq"),
    apiLevel: cv
      ? pickNumber(cv, 4, "api_level", "apiLevel")
      : pickNumber(o, 4, "api_level", "apiLevel"),
    runtime: (cv ? pickString(cv, "runtime") : "") || pickString(o, "runtime") || "component",
    permissions: cv
      ? pickStringArray(cv, "permissions")
      : pickStringArray(o, "permissions"),
    highRiskPermissions: cv
      ? pickStringArray(cv, "high_risk_perms", "highRiskPermissions")
      : pickStringArray(o, "high_risk_perms", "highRiskPermissions"),
    unknownPermissions: cv
      ? pickStringArray(cv, "unknown_perms", "unknownPermissions")
      : pickStringArray(o, "unknown_perms", "unknownPermissions"),
    installExtensions: cv
      ? pickStringArray(cv, "install_extensions", "installExtensions")
      : pickStringArray(o, "install_extensions", "installExtensions"),
    resourceInstallStatus:
      (cv ? pickString(cv, "resource_install_status", "resourceInstallStatus") : "") ||
      pickString(o, "resource_install_status", "resourceInstallStatus") ||
      undefined,
    minAppVersion:
      (cv ? pickString(cv, "min_app_version", "minAppVersion") : "") ||
      pickString(o, "min_app_version", "minAppVersion") ||
      null,
    sha256Plain:
      (cv ? pickString(cv, "sha256_plain", "sha256Plain") : "") ||
      pickString(o, "sha256_plain", "sha256Plain") ||
      undefined,
    downloads: pickNumber(o, 0, "downloads"),
    surgeScore: pickNumber(o, 0, "surge_score", "surgeScore"),
    pluginZones: pickStringArray(o, "plugin_zones", "pluginZones"),
    packageSize: cv
      ? pickNumber(cv, 0, "package_size", "packageSize", "size")
      : pickNumber(o, 0, "package_size", "packageSize", "size"),
    updatedAt: pickNullableNumber(o, "updated_at", "updatedAt"),
  };
}

export function normalizeKillSwitchRule(raw: unknown): PluginKillSwitchRule | null {
  const r = asRecord(raw);
  if (!r) return null;
  const id = pickString(r, "id");
  const matchType = pickString(r, "match_type", "matchType");
  const matchValue = pickString(r, "match_value", "matchValue");
  if (!id || !matchType || !matchValue) return null;

  const affectedRaw = r.affected_versions ?? r.affectedVersions;
  const affectedVersions = Array.isArray(affectedRaw)
    ? affectedRaw.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : null;

  return {
    id,
    ruleVersion: pickNumber(r, 0, "rule_version", "ruleVersion"),
    matchType,
    matchValue,
    affectedVersions,
    action: pickString(r, "action") || "disable",
    reason: pickString(r, "reason"),
    enabled: typeof r.enabled === "boolean" ? r.enabled : true,
    expiresAt: pickNullableNumber(r, "expires_at", "expiresAt"),
    createdAt: pickNullableNumber(r, "created_at", "createdAt"),
    updatedAt: pickNullableNumber(r, "updated_at", "updatedAt"),
  };
}

export function normalizeKillSwitchSnapshot(raw: unknown): PluginKillSwitchSnapshot {
  const o = asRecord(raw);
  if (!o) {
    return { ruleVersion: 0, fetchedAt: Math.floor(Date.now() / 1000), rules: [] };
  }
  const rawRules = Array.isArray(o.rules) ? o.rules : [];
  const rules = rawRules
    .map(normalizeKillSwitchRule)
    .filter((item): item is PluginKillSwitchRule => item !== null);
  return {
    ruleVersion: pickNumber(o, 0, "rule_version", "ruleVersion"),
    fetchedAt: pickNumber(o, Math.floor(Date.now() / 1000), "fetched_at", "fetchedAt"),
    rules,
  };
}

function normalizeUpdateEntry(raw: unknown): PluginUpdateEntry | null {
  const u = asRecord(raw);
  if (!u) return null;
  const pluginId = pickString(u, "plugin_id", "pluginId");
  const versionId = pickString(u, "version_id", "versionId", "latestVersionId");
  const version = pickString(u, "version", "latestVersion");
  if (!pluginId || !version) return null;

  return {
    pluginId,
    manifestId: pickString(u, "manifest_id", "manifestId") || null,
    manifestName: pickString(u, "manifest_name", "manifestName") || pluginId,
    displayName: pickString(u, "display_name", "displayName") || undefined,
    versionId,
    releaseSeq: pickNumber(u, 1, "release_seq", "releaseSeq"),
    version,
    apiLevel: pickNullableNumber(u, "api_level", "apiLevel") ?? undefined,
    runtime: pickString(u, "runtime") || undefined,
    sha256Plain: pickString(u, "sha256_plain", "sha256Plain") || undefined,
    packageSize: pickNullableNumber(u, "package_size", "packageSize") ?? undefined,
    minAppVersion: pickString(u, "min_app_version", "minAppVersion") || null,
    changelog: pickString(u, "changelog") || undefined,
  };
}

function normalizeRuntimeAsset(raw: unknown, baseUrl?: string): RuntimeAssetEntry | null {
  const a = asRecord(raw);
  if (!a) return null;
  const version = pickString(a, "version");
  const downloadUrl = resolvePluginAssetUrl(
    pickString(a, "download_url", "downloadUrl"),
    baseUrl,
  );
  if (!version && !downloadUrl) return null;

  return {
    id: pickString(a, "id") || `runtime-${version || "unknown"}`,
    runtime: pickString(a, "runtime") || "python",
    version: version || "3.15.2",
    sha256: pickString(a, "sha256").toLowerCase(),
    size: pickNumber(a, 15_528_008, "size"),
    downloadUrl: downloadUrl ?? "",
    fallbackUrl: resolvePluginAssetUrl(
      pickString(a, "fallback_url", "fallbackUrl"),
      baseUrl,
    ),
  };
}

interface NativePluginMarketHttpResponse {
  status: number;
  etag?: string | null;
  body: string;
}

async function fetchViaRustOrBrowser(
  url: string,
  init: RequestInit & { appVersion?: string; fetchImpl?: typeof fetch },
  signal: AbortSignal,
): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...buildPluginCapabilityHeaders(init.appVersion),
    ...(init.body ? { "Content-Type": "application/json" } : {}),
  };
  if (init.headers) {
    if (init.headers instanceof Headers) {
      init.headers.forEach((v, k) => {
        headers[k] = v;
      });
    } else if (Array.isArray(init.headers)) {
      for (const [k, v] of init.headers) headers[k] = v;
    } else {
      for (const [k, v] of Object.entries(init.headers)) {
        if (typeof v === "string") headers[k] = v;
      }
    }
  }

  // 在 Tauri 客户端内优先走 Rust 原生 HTTP，彻底规避 Android WebView 对自定义头的 CORS 拦截。
  if (!init.fetchImpl && hasTauri && invoke) {
    try {
      const nativeResp = (await invoke("plugin_market_request", {
        req: {
          url,
          method: (init.method ?? "GET").toUpperCase(),
          headers,
          body: typeof init.body === "string" ? init.body : null,
        },
      })) as NativePluginMarketHttpResponse;
      if (signal.aborted) {
        throw new DOMException("The operation was aborted.", "AbortError");
      }
      const respHeaders = new Headers({ "content-type": "application/json; charset=utf-8" });
      if (nativeResp.etag) respHeaders.set("etag", nativeResp.etag);
      const isNullBody =
        nativeResp.status === 204 || nativeResp.status === 205 || nativeResp.status === 304;
      return new Response(isNullBody ? null : nativeResp.body, {
        status: nativeResp.status,
        headers: respHeaders,
      });
    } catch (err) {
      if (!isMissingRustCommandError(err)) {
        throw err instanceof Error ? err : new Error(String(err));
      }
    }
  }

  const doFetch = init.fetchImpl ?? fetch;
  return doFetch(url, {
    ...init,
    signal,
    headers,
  });
}

async function fetchJsonSafely<T>(
  url: string,
  init: RequestInit & { appVersion?: string; fetchImpl?: typeof fetch },
  parse: (json: unknown, resp: Response) => T,
  onNotModified?: (resp: Response) => T,
): Promise<MarketApiResult<T>> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      return { status: "offline", message: "请求已取消" };
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const resp = await fetchViaRustOrBrowser(url, init, controller.signal);

    if (resp.status === 304 && onNotModified) {
      return { status: "ok", data: onNotModified(resp) };
    }

    if (resp.status === 404 || resp.status === 501) {
      return {
        status: "not_deployed",
        message: "盘坊插件市场服务即将上线，当前可通过「导入本地 .abp」安装与运行创作者插件。",
      };
    }

    if (!resp.ok) {
      let detail = `服务返回异常（HTTP ${resp.status}）`;
      let errCode: string | undefined;
      try {
        const errJson = (await resp.json()) as {
          error?: string;
          message?: string;
          error_code?: string;
        };
        if (typeof errJson?.error === "string" && errJson.error.trim()) {
          errCode = errJson.error.trim();
        } else if (typeof errJson?.error_code === "string" && errJson.error_code.trim()) {
          errCode = errJson.error_code.trim();
        }
        if (errJson?.message) detail = errJson.message;
        else if (errJson?.error) detail = errJson.error;
      } catch {
        /* 保留默认错误文案 */
      }
      if (resp.status === 426 || errCode === "client_upgrade_required") {
        detail = upgradeText;
      }
      if (resp.status === 403 && errCode === "plugin_kill_switched") {
        return {
          status: "kill_switched",
          code: "plugin_kill_switched",
          message: detail || "该插件已被平台安全策略停用，无法下载",
          httpStatus: 403,
        };
      }
      return { status: "error", message: detail, code: errCode, httpStatus: resp.status };
    }

    const json: unknown = await resp.json();
    return { status: "ok", data: parse(json, resp) };
  } catch (err) {
    if (controller.signal.aborted && !externalSignal?.aborted) {
      return { status: "offline", message: "连接插件市场超时，请检查网络后重试" };
    }
    return {
      status: "offline",
      message: err instanceof Error ? `无法连接插件市场：${err.message}` : "当前网络不可用",
    };
  } finally {
    clearTimeout(timeout);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

/** `GET /v1/plugins/list` */
export async function fetchMarketPlugins(
  query: ListMarketPluginsQuery = {},
  baseUrl?: string,
): Promise<MarketApiResult<MarketPluginListResponse>> {
  const params = new URLSearchParams();
  if (query.q && query.q.trim()) params.set("q", query.q.trim());
  if (query.category && query.category.trim() && query.category !== "all") {
    params.set("category", query.category.trim());
  }
  if (typeof query.apiLevel === "number" && query.apiLevel > 0) {
    params.set("api_level", String(query.apiLevel));
  }
  if (typeof query.page === "number" && query.page > 0) params.set("page", String(query.page));
  if (typeof query.pageSize === "number" && query.pageSize > 0) {
    params.set("page_size", String(query.pageSize));
  }
  const qs = params.toString();
  const url = `${normalizeBaseUrl(baseUrl)}/v1/plugins/list${qs ? `?${qs}` : ""}`;
  const reqHeaders: Record<string, string> = {};
  if (query.etag && query.etag.trim()) {
    reqHeaders["If-None-Match"] = query.etag.trim();
  }

  return fetchJsonSafely<MarketPluginListResponse>(
    url,
    {
      method: "GET",
      signal: query.signal,
      headers: reqHeaders,
      appVersion: query.appVersion,
      fetchImpl: query.fetchImpl,
    },
    (raw, resp) => {
      const obj = asRecord(raw) ?? {};
      const rawItems = Array.isArray(obj.items)
        ? obj.items
        : Array.isArray(obj.plugins)
          ? obj.plugins
          : Array.isArray(raw)
            ? raw
            : [];
      const items = rawItems
        .map((item) => normalizePluginSummary(item, baseUrl))
        .filter((x): x is MarketPluginSummary => x !== null);
      return {
        items,
        total: pickNumber(obj, items.length, "total"),
        page: pickNumber(obj, query.page ?? 1, "page"),
        pageSize: pickNumber(obj, query.pageSize ?? 20, "page_size", "pageSize"),
        revision: pickNullableNumber(obj, "revision") ?? undefined,
        etag: resp.headers.get("etag") ?? null,
        notModified: false,
      };
    },
    (resp) => ({
      items: [],
      total: 0,
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 20,
      etag: resp.headers.get("etag") ?? query.etag ?? null,
      notModified: true,
    }),
  );
}

/** `GET /v1/plugins/:id` */
export async function fetchMarketPluginDetail(
  pluginId: string,
  options?: {
    signal?: AbortSignal;
    baseUrl?: string;
    appVersion?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<MarketApiResult<MarketPluginDetail>> {
  const safeId = encodeURIComponent(pluginId.trim());
  const url = `${normalizeBaseUrl(options?.baseUrl)}/v1/plugins/${safeId}`;
  return fetchJsonSafely<MarketPluginDetail>(
    url,
    {
      method: "GET",
      cache: "no-store",
      signal: options?.signal,
      appVersion: options?.appVersion,
      fetchImpl: options?.fetchImpl,
    },
    (raw) => {
      const o = asRecord(raw) ?? {};
      const summary = normalizePluginSummary(o, options?.baseUrl);
      if (!summary) {
        throw new Error("无效的插件详情数据");
      }

      const rawVersions = Array.isArray(o.versions) ? o.versions : [];
      const versions = rawVersions
        .map((v) =>
          normalizePluginVersion(v, {
            version: summary.version,
            apiLevel: summary.apiLevel,
            runtime: summary.runtime,
          }),
        )
        .filter((v): v is MarketPluginVersion => v !== null);

      const rawShots = Array.isArray(o.gallery) ? o.gallery : Array.isArray(o.screenshots) ? o.screenshots : [];
      const screenshots: MarketPluginScreenshot[] = rawShots
        .map((entry, idx): MarketPluginScreenshot | null => {
          if (typeof entry === "string" && entry.trim()) {
            const resolved = resolvePluginAssetUrl(entry, options?.baseUrl);
            if (!resolved) return null;
            return { id: `shot-${idx}`, url: resolved, w: 0, h: 0, sortOrder: idx };
          }
          const rec = asRecord(entry);
          if (!rec) return null;
          const sid = pickString(rec, "id") || `shot-${idx}`;
          const rawUrl =
            pickString(rec, "url") ||
            (sid ? `/v1/plugins/screenshot/${encodeURIComponent(sid)}` : "");
          const resolved = resolvePluginAssetUrl(rawUrl, options?.baseUrl);
          if (!resolved) return null;
          return {
            id: sid,
            url: resolved,
            thumb_url: resolvePluginAssetUrl(pickString(rec, "thumb_url", "thumbUrl"), options?.baseUrl) ?? undefined,
            w: pickNumber(rec, 0, "w", "width"),
            h: pickNumber(rec, 0, "h", "height"),
            sortOrder: pickNumber(rec, idx, "sort_order", "sortOrder"),
          };
        })
        .filter((s): s is MarketPluginScreenshot => s !== null);

      const ksObj = asRecord(o.kill_switch ?? o.killSwitch);
      const killSwitch = ksObj
        ? {
            id: pickString(ksObj, "id"),
            action: pickString(ksObj, "action") || "disable",
            reason: pickString(ksObj, "reason"),
          }
        : null;

      return {
        ...summary,
        aliases: pickStringArray(o, "aliases"),
        description: pickString(o, "description") || summary.summary,
        sourceRepoUrl: pickString(o, "source_repo_url", "sourceRepoUrl") || null,
        screenshots,
        versions,
        supportedDevices: summary.supportedModels,
        createdAt: pickNullableNumber(o, "created_at", "createdAt"),
        killSwitch,
      };
    },
  );
}

const MAX_PLUGIN_BYTES = 128 * 1024 * 1024;
const INVALID_ENCRYPTION = "插件下载清单的加密信息缺失或无效，已拒绝安装";

function validEncryption(req: Pick<MarketPluginDownloadManifest, "sha256Cipher" | "fileNonce" | "keyWrap" | "cipherSize">) {
  const { sha256Cipher, fileNonce, keyWrap, cipherSize } = req;
  const validBase64 = (value: string, bytes: number) => {
    if (typeof value !== "string" || value.length !== Math.ceil(bytes / 3) * 4) return false;
    try {
      const decoded = atob(value);
      return decoded.length === bytes && btoa(decoded) === value;
    } catch {
      return false;
    }
  };
  return /^[a-f0-9]{64}$/i.test(sha256Cipher) && validBase64(fileNonce, 12) &&
    validBase64(keyWrap?.epk, 32) && validBase64(keyWrap?.salt, 16) &&
    validBase64(keyWrap?.wrap_nonce, 12) && validBase64(keyWrap?.cipher, 48) &&
    (cipherSize === undefined || (Number.isSafeInteger(cipherSize) && cipherSize > 16 && cipherSize <= MAX_PLUGIN_BYTES + 16));
}

/** `POST /v1/plugins/:version_id/download` */
export async function requestPluginDownloadManifest(
  versionId: string,
  options?: {
    deviceFp?: string;
    requireCurrent?: boolean;
    signal?: AbortSignal;
    baseUrl?: string;
    appVersion?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<MarketApiResult<MarketPluginDownloadManifest>> {
  const safeId = encodeURIComponent(versionId.trim());
  const url = `${normalizeBaseUrl(options?.baseUrl)}/v1/plugins/${safeId}/download`;
  const reqBody = {
    ...(options?.deviceFp ? { device_fp: options.deviceFp } : {}),
    ...(options?.requireCurrent ? { require_current: true } : {}),
  };

  const result = await fetchJsonSafely<MarketPluginDownloadManifest>(
    url,
    {
      method: "POST",
      body: JSON.stringify(reqBody),
      signal: options?.signal,
      appVersion: options?.appVersion,
      fetchImpl: options?.fetchImpl,
    },
    (raw) => {
      const o = asRecord(raw) ?? {};
      const wrap = asRecord(o.key_wrap ?? o.keyWrap) ?? {};
      return {
        versionId: pickString(o, "version_id", "versionId") || versionId,
        pluginId: pickString(o, "plugin_id", "pluginId"),
        version: pickString(o, "version"),
        releaseSeq: pickNullableNumber(o, "release_seq", "releaseSeq") ?? undefined,
        apiLevel: pickNullableNumber(o, "api_level", "apiLevel") ?? undefined,
        runtime: pickString(o, "runtime") || undefined,
        sha256Plain: pickString(o, "sha256_plain", "sha256Plain"),
        alg: pickString(o, "alg") || undefined,
        cipherSize: "cipher_size" in o || "cipherSize" in o
          ? pickNumber(o, NaN, "cipher_size", "cipherSize") : undefined,
        sha256Cipher: pickString(o, "sha256_cipher", "sha256Cipher"),
        fileNonce: pickString(o, "file_nonce", "fileNonce"),
        keyWrap: {
          alg: pickString(wrap, "alg") || undefined,
          epk: pickString(wrap, "epk"),
          salt: pickString(wrap, "salt"),
          wrap_nonce: pickString(wrap, "wrap_nonce"),
          cipher: pickString(wrap, "cipher"),
        },
        size: pickNumber(o, 0, "size", "package_size", "packageSize"),
        downloadUrl:
          resolvePluginAssetUrl(
            pickString(o, "download_url", "downloadUrl"),
            options?.baseUrl,
          ) ?? "",
        fallbackUrl: resolvePluginAssetUrl(
          pickString(o, "fallback_url", "fallbackUrl"),
          options?.baseUrl,
        ),
        expiresAt: pickNullableNumber(o, "expires_at", "expiresAt"),
      };
    },
  );
  if (result.status !== "ok") return result;
  const manifest = result.data;
  if (!validEncryption(manifest)) return { status: "error", message: INVALID_ENCRYPTION };
  if (!Number.isSafeInteger(manifest.size) || manifest.size <= 0 || manifest.size > MAX_PLUGIN_BYTES ||
      (manifest.cipherSize !== undefined && manifest.cipherSize !== manifest.size + 16)) {
    return { status: "error", message: "插件下载清单的文件大小无效" };
  }
  return result;
}

export const PLUGIN_UPDATE_BATCH_SIZE = 200;

/** `POST /v1/plugins/updates`，单次仅处理一批，完整列表由同步流程分批提交。 */
export async function checkMarketPluginUpdates(
  plugins: InstalledPluginUpdateQueryItem[],
  options?: {
    signal?: AbortSignal;
    baseUrl?: string;
    appVersion?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<MarketApiResult<PluginUpdatesResponse>> {
  const url = `${normalizeBaseUrl(options?.baseUrl)}/v1/plugins/updates`;
  const payload = {
    plugins: plugins.slice(0, PLUGIN_UPDATE_BATCH_SIZE).map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      ...(item.manifestId ? { manifest_id: item.manifestId } : {}),
      ...(item.manifestName ? { manifest_name: item.manifestName } : {}),
      ...(item.version ? { version: item.version } : {}),
      ...(typeof item.releaseSeq === "number" ? { release_seq: item.releaseSeq } : {}),
    })),
  };

  return fetchJsonSafely<PluginUpdatesResponse>(
    url,
    {
      method: "POST",
      body: JSON.stringify(payload),
      signal: options?.signal,
      appVersion: options?.appVersion,
      fetchImpl: options?.fetchImpl,
    },
    (raw) => {
      const o = asRecord(raw) ?? {};
      const rawUpdates = Array.isArray(o.updates) ? o.updates : [];
      const updates = rawUpdates
        .map(normalizeUpdateEntry)
        .filter((item): item is PluginUpdateEntry => item !== null);

      // 对齐服务端 `{ kill_switch: { rule_version, fetched_at, rules } }`，同时兼容旧扁平数组
      const ksRaw = o.kill_switch ?? o.killSwitch;
      const killSwitch: PluginKillSwitchSnapshot = Array.isArray(ksRaw)
        ? {
            ruleVersion: pickNumber(o, 0, "rule_version", "ruleVersion"),
            fetchedAt: Math.floor(Date.now() / 1000),
            rules: ksRaw
              .map(normalizeKillSwitchRule)
              .filter((r): r is PluginKillSwitchRule => r !== null),
          }
        : normalizeKillSwitchSnapshot(ksRaw);

      return {
        updates,
        killSwitch,
        ruleVersion: killSwitch.ruleVersion,
      };
    },
  );
}

/** `GET /v1/plugins/kill-switch` */
export async function fetchPluginKillSwitch(options?: {
  signal?: AbortSignal;
  baseUrl?: string;
  appVersion?: string;
  fetchImpl?: typeof fetch;
}): Promise<MarketApiResult<PluginKillSwitchSnapshot>> {
  const url = `${normalizeBaseUrl(options?.baseUrl)}/v1/plugins/kill-switch`;
  return fetchJsonSafely<PluginKillSwitchSnapshot>(
    url,
    {
      method: "GET",
      signal: options?.signal,
      appVersion: options?.appVersion,
      fetchImpl: options?.fetchImpl,
    },
    (raw) => normalizeKillSwitchSnapshot(raw),
  );
}

/** `GET /v1/plugins/runtime-assets` */
export async function fetchMarketRuntimeAssets(options?: {
  signal?: AbortSignal;
  baseUrl?: string;
  appVersion?: string;
  fetchImpl?: typeof fetch;
}): Promise<MarketApiResult<RuntimeAssetsManifest>> {
  const url = `${normalizeBaseUrl(options?.baseUrl)}/v1/plugins/runtime-assets`;
  return fetchJsonSafely<RuntimeAssetsManifest>(
    url,
    {
      method: "GET",
      signal: options?.signal,
      appVersion: options?.appVersion,
      fetchImpl: options?.fetchImpl,
    },
    (raw) => {
      const o = asRecord(raw) ?? {};
      const rawAssets = Array.isArray(o.assets) ? o.assets : [];
      const assets = rawAssets
        .map((item) => normalizeRuntimeAsset(item, options?.baseUrl))
        .filter((item): item is RuntimeAssetEntry => item !== null);

      let cpython =
        assets.find(
          (a) => a.runtime.toLowerCase() === "python" || a.id.toLowerCase().startsWith("cpython"),
        ) ?? null;

      if (!cpython && o.cpython) {
        const legacy = normalizeRuntimeAsset(o.cpython, options?.baseUrl);
        if (legacy) {
          cpython = legacy;
          assets.push(legacy);
        }
      }

      return { assets, cpython };
    },
  );
}

// ---------------------------------------------------------------- 插件市场在线下载 + 校验 + 本地安装命令封装

export interface InstallPluginFromUrlRequest extends Pick<MarketPluginDownloadManifest,
  "sha256Cipher" | "fileNonce" | "keyWrap" | "cipherSize"> {
  pluginId: string;
  versionId: string;
  downloadUrl: string;
  fallbackUrl?: string | null;
  sha256Plain: string;
  fileName: string;
}

export interface InstallPluginFromUrlResult {
  ok: boolean;
  supported: boolean;
  plugin?: InstalledPluginInfo;
  commandUsed?: "plugin_install_from_url" | "plugin_install_from_market";
  message: string;
}

function isMissingRustCommandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not found|unknown command|command .* not found|unimplemented/i.test(msg);
}

/**
 * 插件市场在线直装命令封装（下载 → SHA-256 校验 → 本地安装闭环）：
 * - 优先调用 Phase 1 约定命令 `plugin_install_from_url`；
 * - 若该命令尚未注册，自动兼容尝试 `plugin_install_from_market`；
 * - 若两者均未在当前客户端内核中启用，优雅降级返回 `{ ok: false, supported: false }` 并提示引导文案。
 */
export async function installPluginFromUrl(
  req: InstallPluginFromUrlRequest,
  options?: {
    invokeImpl?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  },
): Promise<InstallPluginFromUrlResult> {
  const downloadUrl = req.downloadUrl.trim();
  const sha256Plain = req.sha256Plain.trim().toLowerCase();
  if (!/^https?:\/\//i.test(downloadUrl)) {
    return {
      ok: false,
      supported: true,
      message: "下载清单缺少有效的插件包下载地址",
    };
  }
  if (!/^[0-9a-f]{64}$/i.test(sha256Plain)) {
    return {
      ok: false,
      supported: true,
      message: "下载清单缺少合法的 SHA-256 校验值，已拒绝安装以保障安全",
    };
  }

  if (!validEncryption(req)) {
    return { ok: false, supported: true, message: INVALID_ENCRYPTION };
  }
  const invoker = options?.invokeImpl ?? (hasTauri ? invoke : null);
  if (!invoker) {
    return {
      ok: false,
      supported: false,
      message: "浏览器预览模式暂不支持直接安装插件，请在盘坊客户端内操作",
    };
  }

  const payload = {
    pluginId: req.pluginId.trim(),
    versionId: req.versionId.trim(),
    downloadUrl,
    fallbackUrl: req.fallbackUrl?.trim() || null,
    sha256Plain,
    sha256Cipher: req.sha256Cipher,
    fileNonce: req.fileNonce,
    keyWrap: req.keyWrap,
    cipherSize: req.cipherSize,
    fileName: req.fileName.trim() || `${req.pluginId.trim() || "plugin"}.abp`,
  };

  const candidates: Array<"plugin_install_from_url" | "plugin_install_from_market"> = [
    "plugin_install_from_url",
    "plugin_install_from_market",
  ];

  let missingCount = 0;
  for (const cmd of candidates) {
    try {
      const installed = (await invoker(cmd, payload)) as InstalledPluginInfo | null;
      if (installed && typeof installed === "object" && typeof installed.pluginId === "string") {
        return {
          ok: true,
          supported: true,
          plugin: installed,
          commandUsed: cmd,
          message: `已安装插件「${installed.name || req.pluginId}」（v${installed.version || ""}）`,
        };
      }
      return {
        ok: true,
        supported: true,
        commandUsed: cmd,
        message: "插件下载校验并安装完成",
      };
    } catch (err) {
      if (isMissingRustCommandError(err)) {
        missingCount++;
        continue;
      }
      return {
        ok: false,
        supported: true,
        commandUsed: cmd,
        message: `安装失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (missingCount === candidates.length) {
    return {
      ok: false,
      supported: false,
      message:
        "当前客户端内核尚未启用插件市场直装命令（plugin_install_from_url），请等待内核更新或改用「导入本地 .abp」安装",
    };
  }

  return {
    ok: false,
    supported: true,
    message: "插件在线安装未能完成，请稍后重试",
  };
}
