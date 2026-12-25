import { installIssue, rebootNotice, unknownInstall, translatedInstallMessage } from "../app/installIssues.ts";
/**
 * 盘坊创作者插件系统 — Phase 4 资源接管（`ext.pluginInstall`）、`download_key` 转换、
 * 两段式原生应用进度与 Canopus 模块队列桥接
 *
 * 严格对齐：
 * - `docs/方案-创作者插件系统完整落地方案.md` §3.5（`ResourceInstallRequest` 与 `download_key`）、§4.5、§7；
 * - `repos/AstroBox-NG/src-tauri/modules/pluginsystem/src/resource_install.rs`（5 种 outcome 与请求校验）；
 * - `server/src/plugins.rs::load_bindings_map`（扁平 `ext` 结构与 `fallbackMode: "block" | "download"`）。
 */

import { hasTauri, invoke, listen } from "../tauri.ts";
import {
  matchesXiaomiDeviceCode,
  type XiaomiDeviceInfo,
} from "../app/firmwareResources.ts";
import type {
  BundledResourceSpec,
  InstalledPluginInfo,
  PluginDeliveryMode,
  PluginFallbackMode,
  ResourceInstallOutcome,
  ResourceInstallRequest,
  ResourceInstallType,
  ResourceInstallUnavailableReason,
  ResourcePluginExt,
  ResourcePluginInstallConfig,
  TwoStageInstallState,
} from "./types";

export const MAX_INSTALL_DATA_BYTES = 16 * 1024;
export const DEFAULT_MARKET_PROVIDER = "PanfangMarket";
export const LOCAL_FILE_PROVIDER = "LocalFile";
export const PLUGIN_QUEUE_TASK_EVENT = "astrobox://pluginsystem/queue-task";

// ---------------------------------------------------------------- 全量设备代码 ↔ AstroBox download_key 双向映射

/** 盘坊规范 `device_code` → AstroBox `download_key`（对齐方案 §3.5） */
export const DEVICE_CODE_TO_DOWNLOAD_KEY: Readonly<Record<string, string>> = {
  xmb9: "n66",
  xmb9p: "n67",
  xmb10: "o66",
  xmb10p: "p67",
  xmb11: "q66",
  xmrw5: "o65",
  xmrw5xring: "o65m",
  xmrw6: "p65",
  xmws3: "n62",
  xmws4: "o62",
  xmws5: "p62",
};

/** AstroBox `download_key` → 盘坊规范 `device_code` */
export const DOWNLOAD_KEY_TO_DEVICE_CODE: Readonly<Record<string, string>> = {
  n66: "xmb9",
  n67: "xmb9p",
  o66: "xmb10",
  p67: "xmb10p",
  q66: "xmb11",
  o65: "xmrw5",
  o65m: "xmrw5xring",
  p65: "xmrw6",
  n62: "xmws3",
  o62: "xmws4",
  p62: "xmws5",
};

/** 兼容小米云端 model / 型号编码 / 渠道后缀 → 盘坊规范 `device_code` */
const MODEL_ALIAS_TO_DEVICE_CODE: Readonly<Record<string, string>> = {
  n66: "xmb9",
  n66nfc: "xmb9",
  xmb9: "xmb9",
  xmb9nfc: "xmb9",
  m2345b1: "xmb9",
  m2346b1: "xmb9",
  n67: "xmb9p",
  n67nfc: "xmb9p",
  xmb9p: "xmb9p",
  m2401b1: "xmb9p",
  m2402b1: "xmb9p",
  o66: "xmb10",
  o66nfc: "xmb10",
  xmb10: "xmb10",
  xmb10nfc: "xmb10",
  m2456b1: "xmb10",
  m2457b1: "xmb10",
  m2458b1: "xmb10",
  m2459b1: "xmb10",
  p67: "xmb10p",
  p67nfc: "xmb10p",
  xmb10p: "xmb10p",
  m2551b1: "xmb10p",
  m2552b1: "xmb10p",
  m2553b1: "xmb10p",
  q66: "xmb11",
  q66nfc: "xmb11",
  xmb11: "xmb11",
  xmb11nfc: "xmb11",
  m2616b1: "xmb11",
  m2617b1: "xmb11",
  m2618b1: "xmb11",
  m2619b1: "xmb11",
  o65: "xmrw5",
  xmrw5: "xmrw5",
  m2427w1: "xmrw5",
  o65m: "xmrw5xring",
  xmrw5xring: "xmrw5xring",
  m2428w1: "xmrw5xring",
  p65: "xmrw6",
  xmrw6: "xmrw6",
  m2445w1: "xmrw6",
  m2523w1: "xmrw6",
  m2560w1: "xmrw6",
  n62: "xmws3",
  n62s: "xmws3",
  xmws3: "xmws3",
  o62: "xmws4",
  o62m: "xmws4",
  xmws4: "xmws4",
  xmws4xring: "xmws4",
  p62: "xmws5",
  xmws5: "xmws5",
  xms5: "xmws5",
};

const DISPLAY_NAME_TO_DEVICE_CODE: Readonly<Record<string, string>> = {
  xiaomismartband9: "xmb9",
  xiaomismartband9nfc: "xmb9",
  "小米手环9": "xmb9",
  "小米手环9nfc": "xmb9",
  "小米手环9nfc版": "xmb9",
  xiaomismartband9pro: "xmb9p",
  "小米手环9pro": "xmb9p",
  xiaomismartband10: "xmb10",
  xiaomismartband10nfc: "xmb10",
  "小米手环10": "xmb10",
  "小米手环10nfc": "xmb10",
  "小米手环10nfc版": "xmb10",
  xiaomismartband10pro: "xmb10p",
  "小米手环10pro": "xmb10p",
  xiaomismartband11: "xmb11",
  xiaomismartband11nfc: "xmb11",
  "小米手环11": "xmb11",
  "小米手环11nfc": "xmb11",
  "小米手环11nfc版": "xmb11",
  redmiwatch5: "xmrw5",
  "红米手表5": "xmrw5",
  redmiwatch5esim: "xmrw5xring",
  "红米手表5esim": "xmrw5xring",
  "红米手表5esim版": "xmrw5xring",
  redmiwatch6: "xmrw6",
  "红米手表6": "xmrw6",
  xiaomiwatchs3: "xmws3",
  xiaomiwatchs4: "xmws4",
  xiaomiwatch5: "xmws5",
  xiaomiwatchs5: "xmws5",
  "小米watch5": "xmws5",
  "小米watchs5": "xmws5",
  "小米手表5": "xmws5",
  "小米手表s5": "xmws5",
};

/** 将任意设备代号 / 云端 model / 展示名归一化为盘坊规范 `device_code` */
export function normalizeToPanfangDeviceCode(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^(?:miwear|mijia|lchz)\.watch\./, "");
  const stripped = cleaned.replace(
    /^(n66(?:nfc)?|n67(?:nfc)?|o66(?:nfc)?|p67(?:nfc)?|q66(?:nfc)?|o65m?|p65|n62s?|o62m?|p62)(?:cn|gl|tc|in|lj|u|ys|lte)+$/,
    "$1",
  );
  if (MODEL_ALIAS_TO_DEVICE_CODE[stripped]) {
    return MODEL_ALIAS_TO_DEVICE_CODE[stripped];
  }
  const compact = cleaned.replace(/\s+/g, "").replace(/[（(]\d+[)）]$/, "");
  if (DISPLAY_NAME_TO_DEVICE_CODE[compact]) {
    return DISPLAY_NAME_TO_DEVICE_CODE[compact];
  }
  return null;
}

/** 盘坊 `device_code`（或原始云端 model / 设备名）→ AstroBox `download_key` */
export function deviceCodeToDownloadKey(deviceCodeOrModel: string | null | undefined): string | null {
  const canonical = normalizeToPanfangDeviceCode(deviceCodeOrModel);
  if (!canonical) return null;
  return DEVICE_CODE_TO_DOWNLOAD_KEY[canonical] ?? null;
}

/** AstroBox `download_key` → 盘坊 `device_code` */
export function downloadKeyToDeviceCode(downloadKey: string | null | undefined): string | null {
  if (!downloadKey || !downloadKey.trim()) return null;
  const k = downloadKey.trim().toLowerCase();
  return DOWNLOAD_KEY_TO_DEVICE_CODE[k] ?? normalizeToPanfangDeviceCode(k);
}

/**
 * 解析最终下发给插件的 `downloadKey`：
 * 1. 优先采用资源自身显式声明的 `explicitDownloadKey`（若写的是盘坊代号如 `xmb10p` 会自动转为 `p67`）；
 * 2. 未声明时由当前连接设备的 `deviceCode` / `deviceModel` 映射；
 * 3. 若均无法识别则返回空字符串（交由调用方或校验层拦截）。
 */
export function resolveDownloadKey(options: {
  explicitDownloadKey?: string | null;
  deviceCode?: string | null;
  deviceModel?: string | null;
}): string {
  const explicit = options.explicitDownloadKey?.trim();
  if (explicit) {
    const mapped = deviceCodeToDownloadKey(explicit);
    return mapped ?? explicit.toLowerCase();
  }
  return (
    deviceCodeToDownloadKey(options.deviceCode) ??
    deviceCodeToDownloadKey(options.deviceModel) ??
    ""
  );
}

// ---------------------------------------------------------------- ResourceInstallRequest 构造与校验

/**
 * 将盘坊内部资源类型严格转换为 AstroBox `resource-install` 约定值：
 * - `quickapp` → **`quick_app`**（与队列的 `quickapp` 区分）
 * - `watchface` → `watchface`
 * - `firmware` → `firmware`
 * - `canopus_module` / `canopus` → `canopus`
 * - `res_pack` → `res_pack`
 * - `native_bin` / `plugin_managed` / 本地文件 / 未知 → `other`（绝不透传内部枚举）
 */
export function mapResourceTypeForInstall(rawKind: string | null | undefined): ResourceInstallType {
  const k = (rawKind ?? "").trim().toLowerCase();
  switch (k) {
    case "quickapp":
    case "quick_app":
      return "quick_app";
    case "watchface":
      return "watchface";
    case "firmware":
      return "firmware";
    case "canopus":
    case "canopus_module":
      return "canopus";
    case "res_pack":
    case "respack":
      return "res_pack";
    case "native_bin":
    case "plugin_managed":
    case "other":
    default:
      return "other";
  }
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  return unescape(encodeURIComponent(text)).length;
}

/** 将 `ext.pluginInstall.data` 归一化为合法 JSON 字符串（默认 `"null"`，<= 16 KiB） */
export function serializeInstallData(raw: unknown): string {
  let jsonText: string;
  if (raw === undefined || raw === null) {
    jsonText = "null";
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      jsonText = "null";
    } else {
      try {
        JSON.parse(trimmed);
      } catch {
        throw new Error("ext.pluginInstall.data 不是合法的 JSON 字符串");
      }
      jsonText = trimmed;
    }
  } else {
    try {
      jsonText = JSON.stringify(raw);
    } catch {
      throw new Error("ext.pluginInstall.data 无法序列化为 JSON");
    }
  }

  if (utf8ByteLength(jsonText) > MAX_INSTALL_DATA_BYTES) {
    throw new Error(`ext.pluginInstall.data 超过 16 KiB 上限（当前 ${utf8ByteLength(jsonText)} B）`);
  }
  return jsonText;
}

export function generateRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const rand = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${Date.now().toString(16)}-${rand()}-4${rand().slice(1)}-a${rand().slice(1)}-${rand()}${rand()}${rand()}`;
}

export interface BuildResourceInstallRequestInput {
  requestId?: string;
  provider?: string | null;
  resourceId: string;
  resourceName: string;
  resourceKind?: string | null;
  explicitDownloadKey?: string | null;
  deviceCode?: string | null;
  deviceModel?: string | null;
  version?: string | null;
  versionCode?: number | string | null;
  deviceAddr: string;
  isUpdate?: boolean;
  data?: unknown;
}

/** 严格按方案 §3.5 与上游 Rust 结构体构造 `ResourceInstallRequest` */
export function buildResourceInstallRequest(
  input: BuildResourceInstallRequestInput,
): ResourceInstallRequest {
  const parsedVc =
    typeof input.versionCode === "number"
      ? input.versionCode
      : typeof input.versionCode === "string" && /^\d+$/.test(input.versionCode.trim())
        ? Number(input.versionCode.trim())
        : undefined;
  const versionCode =
    parsedVc !== undefined && Number.isInteger(parsedVc) && parsedVc >= 0 && parsedVc <= 0xffffffff
      ? parsedVc
      : undefined;

  const req: ResourceInstallRequest = {
    requestId: input.requestId?.trim() || generateRequestId(),
    provider: input.provider?.trim() || DEFAULT_MARKET_PROVIDER,
    resourceId: input.resourceId.trim(),
    resourceName: input.resourceName.trim() || input.resourceId.trim(),
    resourceType: mapResourceTypeForInstall(input.resourceKind),
    downloadKey: resolveDownloadKey({
      explicitDownloadKey: input.explicitDownloadKey,
      deviceCode: input.deviceCode,
      deviceModel: input.deviceModel,
    }),
    version: input.version?.trim() || "1.0.0",
    ...(versionCode !== undefined ? { versionCode } : {}),
    deviceAddr: input.deviceAddr.trim(),
    isUpdate: Boolean(input.isUpdate),
    data: serializeInstallData(input.data),
  };

  validateResourceInstallRequest(req);
  return req;
}

/** 校验 `ResourceInstallRequest`（与上游 `resource_install.rs::validate` 完全一致） */
export function validateResourceInstallRequest(req: ResourceInstallRequest): void {
  const required: Array<[string, string]> = [
    ["requestId", req.requestId],
    ["provider", req.provider],
    ["resourceId", req.resourceId],
    ["deviceAddr", req.deviceAddr],
  ];
  for (const [field, value] of required) {
    if (!value || !value.trim()) {
      throw new Error(`ResourceInstallRequest.${field} 不能为空`);
    }
  }
  if (utf8ByteLength(req.data) > MAX_INSTALL_DATA_BYTES) {
    throw new Error("ResourceInstallRequest.data 超过 16 KiB 上限");
  }
  try {
    JSON.parse(req.data);
  } catch {
    throw new Error("ResourceInstallRequest.data 必须为合法 JSON 字符串");
  }
}

// ---------------------------------------------------------------- ext.pluginInstall 归一化与 5 种 outcome 调度

export function normalizePluginFallbackMode(raw: unknown): PluginFallbackMode {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "fallback" || s === "download") return "fallback";
  return "block";
}

export function normalizePluginDeliveryMode(raw: unknown): PluginDeliveryMode {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "plugin_generated") return "plugin_generated";
  if (s === "plugin_authorized") return "plugin_authorized";
  if (s === "companion") return "companion";
  return "entity_package";
}

export interface NormalizedResourceExt {
  pluginInstall: ResourcePluginInstallConfig | null;
  bundledResources: BundledResourceSpec[];
  supportedModels: string[];
  exactFirmwares: string[];
}

function normalizeBundledSpecRaw(raw: unknown): BundledResourceSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id =
    typeof o.id === "string" && o.id.trim()
      ? o.id.trim()
      : typeof o.resourceId === "string" && o.resourceId.trim()
        ? o.resourceId.trim()
        : typeof o.resource_id === "string" && o.resource_id.trim()
          ? o.resource_id.trim()
          : "";
  if (!id) return null;

  const modeRaw = typeof o.mode === "string" ? o.mode.trim().toLowerCase() : "required";
  const mode = modeRaw === "recommend" ? "recommend" : "required";

  const deps = Array.isArray(o.dependencies)
    ? o.dependencies.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim())
    : undefined;

  const nested = Array.isArray(o.bundledResources ?? o.bundled_resources)
    ? ((o.bundledResources ?? o.bundled_resources) as unknown[])
        .map(normalizeBundledSpecRaw)
        .filter((item): item is BundledResourceSpec => item !== null)
    : undefined;

  return {
    id,
    name: typeof o.name === "string" && o.name.trim() ? o.name.trim() : undefined,
    mode,
    kind: typeof o.kind === "string" && o.kind.trim() ? o.kind.trim() : undefined,
    pluginId:
      typeof o.pluginId === "string"
        ? o.pluginId.trim() || null
        : typeof o.plugin_id === "string"
          ? o.plugin_id.trim() || null
          : null,
    manifestId:
      typeof o.manifestId === "string"
        ? o.manifestId.trim() || null
        : typeof o.manifest_id === "string"
          ? o.manifest_id.trim() || null
          : null,
    manifestName:
      typeof o.manifestName === "string"
        ? o.manifestName.trim() || null
        : typeof o.manifest_name === "string"
          ? o.manifest_name.trim() || null
          : null,
    minVersion:
      typeof o.minVersion === "string"
        ? o.minVersion.trim() || null
        : typeof o.min_version === "string"
          ? o.min_version.trim() || null
          : null,
    versionCode: typeof o.versionCode === "number" ? o.versionCode : null,
    dependencies: deps,
    bundledResources: nested,
  };
}

/**
 * 归一化资源 `ext` 元数据：
 * - 同时兼容服务端 `load_bindings_map` 扁平输出与 AstroBox `ext.pluginInstall` 嵌套结构；
 * - 仅当存在目标插件或交付模式属于接管类型（`plugin_generated` / `plugin_authorized` / `companion`）时输出 `pluginInstall`。
 */
export function normalizeResourcePluginExt(
  ext: ResourcePluginExt | null | undefined,
): NormalizedResourceExt {
  if (!ext || typeof ext !== "object") {
    return {
      pluginInstall: null,
      bundledResources: [],
      supportedModels: [],
      exactFirmwares: [],
    };
  }

  const nestedPi = ext.pluginInstall && typeof ext.pluginInstall === "object" ? ext.pluginInstall : null;
  const deliveryMode = normalizePluginDeliveryMode(nestedPi?.deliveryMode ?? ext.deliveryMode);
  const pluginIdRaw = nestedPi?.pluginId ?? ext.pluginId ?? null;
  const pluginId = typeof pluginIdRaw === "string" && pluginIdRaw.trim() ? pluginIdRaw.trim() : null;
  const pluginNameRaw = nestedPi?.pluginName ?? nestedPi?.plugin ?? ext.pluginName ?? "";
  const pluginName = typeof pluginNameRaw === "string" ? pluginNameRaw.trim() : "";
  const fallbackMode = normalizePluginFallbackMode(nestedPi?.fallbackMode ?? ext.fallbackMode);
  const data = nestedPi ? (nestedPi.data ?? nestedPi.installData ?? null) : (ext.installData ?? null);
  const provider =
    typeof (nestedPi?.provider ?? ext.provider) === "string" && (nestedPi?.provider ?? ext.provider)?.trim()
      ? (nestedPi?.provider ?? ext.provider)!.trim()
      : undefined;
  const downloadKey =
    typeof (nestedPi?.downloadKey ?? ext.downloadKey) === "string" &&
    (nestedPi?.downloadKey ?? ext.downloadKey)?.trim()
      ? (nestedPi?.downloadKey ?? ext.downloadKey)!.trim()
      : undefined;

  const hasTakeover =
    deliveryMode === "plugin_generated" ||
    deliveryMode === "plugin_authorized" ||
    deliveryMode === "companion" ||
    Boolean(pluginId || pluginName);

  const pluginInstall: ResourcePluginInstallConfig | null = hasTakeover
    ? {
        deliveryMode,
        pluginId,
        pluginName: pluginName || pluginId || "目标插件",
        data,
        fallbackMode,
        provider,
        downloadKey,
      }
    : null;

  const bundledResources = Array.isArray(ext.bundledResources)
    ? ext.bundledResources
        .map(normalizeBundledSpecRaw)
        .filter((item): item is BundledResourceSpec => item !== null)
    : [];

  const supportedModels = Array.isArray(ext.supportedModels)
    ? ext.supportedModels.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
    : [];
  const exactFirmwares = Array.isArray(ext.exactFirmwares)
    ? ext.exactFirmwares.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    : [];

  return {
    pluginInstall,
    bundledResources,
    supportedModels,
    exactFirmwares,
  };
}

export type PluginInstallDecisionAction =
  | "queued"
  | "redeem"
  | "fallback"
  | "blocked"
  | "failed";

export interface PluginInstallDecision {
  action: PluginInstallDecisionAction;
  outcome: ResourceInstallOutcome;
  handled: boolean;
  shouldFallback: boolean;
  /** 当 outcome === "failed" 且 fallbackMode === "fallback" 且存在实体包时，UI 可提供次级手动回退按钮 */
  canOfferManualFallback: boolean;
  needsRedeem: boolean;
  unavailableReason?: ResourceInstallUnavailableReason;
  message: string;
  pluginId: string | null;
  pluginName: string;
  deliveryMode: PluginDeliveryMode;
  fallbackMode: PluginFallbackMode;
}

export function formatUnavailableReasonZh(
  reason: ResourceInstallUnavailableReason,
  pluginName: string,
): string {
  switch (reason) {
    case "missing":
      return `需要安装插件「${pluginName}」才能完成此资源安装`;
    case "disabled":
      return `「${pluginName}」已停用，请在「我的插件」中查看`;
    case "not_loaded":
      return `「${pluginName}」尚未打开，请稍后重试`;
    case "unsupported":
      return `「${pluginName}」暂不支持安装此作品`;
  }
}

/**
 * 5 种 outcome × `fallbackMode` × 交付模式核心分流引擎（纯函数，便于单测全覆盖）：
 * - `queued`：插件已接管并入队，不回退原生；
 * - `redeem`：需先完成插件内兑换/激活，阻断原生安装并展示引导文案；
 * - `pass`：插件主动放弃接管；`fallbackMode === "fallback"` 且存在实体包时回退原生，否则阻断；
 * - `unavailable`：插件缺失/停用/未加载/不支持；`fallbackMode === "fallback"` 且存在实体包时回退原生，否则阻断并给出原因；
 * - `failed`：插件执行失败，默认不静默回退；展示失败原因，若 `fallbackMode === "fallback"` 且有实体包则标记 `canOfferManualFallback`。
 */
/** 判断是否为服务端为零机型包纯插件作品生成的占位变体 ID（不对应任何实体安装包） */
export function isPlaceholderPluginVariantId(variantId: string | null | undefined): boolean {
  return typeof variantId === "string" && variantId.trim().startsWith("plugin-delivery:");
}

/** 仅当存在真实非占位变体 ID 时才允许按实体包回退原生下载 */
export function hasRealEntityPackage(variantId: string | null | undefined): boolean {
  if (typeof variantId !== "string") return false;
  const trimmed = variantId.trim();
  return trimmed.length > 0 && !isPlaceholderPluginVariantId(trimmed);
}

/** 判断已购作品是否为零机型包的纯插件交付作品 */
export function isPurePluginDeliveryProduct(
  product: { variants?: readonly unknown[] | null; ext?: ResourcePluginExt | null } | null | undefined,
): boolean {
  if (!product) return false;
  if (Array.isArray(product.variants) && product.variants.length > 0) return false;
  return Boolean(normalizeResourcePluginExt(product.ext).pluginInstall);
}

/**
 * 统一从已选中的 Canopus 实体变体提取精确固件允许列表：
 * - 优先取变体自身 `ext.exactFirmwares` 与 `firmware_version` / `firmwareVersion`；
 * - 仅当变体自身均未声明时，才回退到商品级 `fallbackExt.exactFirmwares`。
 */
export function resolveCanopusExactFirmwares(
  variant:
    | {
        ext?: ResourcePluginExt | null;
        firmware_version?: string | null;
        firmwareVersion?: string | null;
      }
    | null
    | undefined,
  fallbackExt?: ResourcePluginExt | null,
): string[] {
  const normalize = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return [];
    const seen: string[] = [];
    for (const item of arr) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (trimmed && !seen.includes(trimmed)) seen.push(trimmed);
    }
    return seen;
  };
  const vFw = (variant?.firmware_version ?? variant?.firmwareVersion ?? "").trim();
  const vExt = normalize(variant?.ext?.exactFirmwares);
  if (vFw) {
    // 实体变体自身绑定的 firmware_version 绝不被商品级 ext.exactFirmwares 放宽；同时存在列表时取交集
    if (vExt.length > 0 && !vExt.includes(vFw)) return [];
    return [vFw];
  }
  if (vExt.length > 0) return vExt;
  return normalize(fallbackExt?.exactFirmwares);
}

/**
 * 零变体纯插件作品的统一设备/固件适配判定（已购页、集市详情、派发前共用）：
 * - 未连接设备时保持可点（点击后再拉起设备连接抽屉）；
 * - 已连接后校验小米品牌、`supportedModels` 与 `exactFirmwares`。
 */
export function evaluatePurePluginCompatibility(
  ext: ResourcePluginExt | null | undefined,
  env: {
    isDeviceConnected: boolean;
    vendor: "xiaomi" | "vivo";
    xiaomiDeviceInfo: XiaomiDeviceInfo | null;
    xiaomiSavedModel?: string;
  },
): { compatible: boolean; reason: string | null } {
  if (!env.isDeviceConnected) {
    return { compatible: true, reason: null };
  }
  if (env.vendor !== "xiaomi") {
    return { compatible: false, reason: "此插件仅支持小米穿戴设备" };
  }
  const normalized = normalizeResourcePluginExt(ext);
  if (normalized.exactFirmwares.length && new Set(normalized.supportedModels).size !== 1) {
    return { compatible: false, reason: "机型与固件对应关系待核实" };
  }
  if (normalized.supportedModels.length > 0) {
    const matchedModel = normalized.supportedModels.some((code) =>
      matchesXiaomiDeviceCode(env.xiaomiDeviceInfo, code, !normalized.exactFirmwares.length, env.xiaomiSavedModel),
    );
    if (!matchedModel) {
      return { compatible: false, reason: "该作品暂不支持当前设备型号" };
    }
  }
  if (normalized.exactFirmwares.length > 0) {
    const currentFw = env.xiaomiDeviceInfo?.firmwareVersion?.trim() || "";
    if (!currentFw) {
      return { compatible: false, reason: "尚未读取到完整设备固件版本，请稍后再试" };
    }
    if (!normalized.exactFirmwares.includes(currentFw)) {
      return { compatible: false, reason: `当前固件 ${currentFw} 暂不支持` };
    }
  }
  return { compatible: true, reason: null };
}

export function decidePluginInstallOutcome(
  outcome: ResourceInstallOutcome,
  config: ResourcePluginInstallConfig,
  options?: {
    hasEntityPackage?: boolean;
    resolvedPluginId?: string;
    resolvedPluginName?: string;
  },
): PluginInstallDecision {
  const hasEntityPackage =
    options?.hasEntityPackage ?? config.deliveryMode !== "plugin_generated";
  const allowFallback = config.fallbackMode === "fallback" && hasEntityPackage;
  const effectivePluginId = options?.resolvedPluginId?.trim() || config.pluginId;
  const effectivePluginName = options?.resolvedPluginName?.trim() || config.pluginName;
  const base = {
    outcome,
    pluginId: effectivePluginId,
    pluginName: effectivePluginName,
    deliveryMode: config.deliveryMode,
    fallbackMode: config.fallbackMode,
    canOfferManualFallback: false,
    needsRedeem: false,
  };

  switch (outcome.kind) {
    case "queued":
      return {
        ...base,
        action: "queued",
        handled: true,
        shouldFallback: false,
        message: `「${config.pluginName}」已加入安装队列`,
      };

    case "redeem":
      return {
        ...base,
        action: "redeem",
        handled: true,
        shouldFallback: false,
        needsRedeem: true,
        message: outcome.message.trim() || `请先打开插件「${config.pluginName}」完成激活或授权`,
      };

    case "pass":
      if (allowFallback) {
        return {
          ...base,
          action: "fallback",
          handled: false,
          shouldFallback: true,
          message: "已改用盘坊安装",
        };
      }
      return {
        ...base,
        action: "blocked",
        handled: true,
        shouldFallback: false,
        message: `请在「${config.pluginName}」中安装此作品`,
      };

    case "unavailable": {
      const reasonText = formatUnavailableReasonZh(outcome.reason, config.pluginName);
      if (allowFallback) {
        return {
          ...base,
          action: "fallback",
          handled: false,
          shouldFallback: true,
          unavailableReason: outcome.reason,
          message: `${reasonText}，已改用盘坊安装`,
        };
      }
      return {
        ...base,
        action: "blocked",
        handled: true,
        shouldFallback: false,
        unavailableReason: outcome.reason,
        message: hasEntityPackage
          ? reasonText
          : `${reasonText}，请在插件中重试`,
      };
    }

    case "failed":
      return {
        ...base,
        action: "failed",
        handled: true,
        shouldFallback: false,
        canOfferManualFallback: allowFallback,
        message: outcome.message.trim() || `插件「${config.pluginName}」处理安装失败`,
      };
  }
}

function isMissingTauriCommandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not found|unknown command|command .* not found|unimplemented/i.test(msg);
}

function normalizeRawOutcome(raw: unknown): ResourceInstallOutcome {
  if (!raw || typeof raw !== "object") {
    return { kind: "unavailable", reason: "unsupported" };
  }
  const o = raw as Record<string, unknown>;
  const kind = typeof o.kind === "string" ? o.kind.trim().toLowerCase() : "";
  switch (kind) {
    case "queued":
      return typeof o.taskId === "string" && o.taskId.trim()
        ? { kind: "queued", taskId: o.taskId.trim() }
        : { kind: "queued" };
    case "redeem":
      return { kind: "redeem", message: typeof o.message === "string" ? o.message : "" };
    case "pass":
      return { kind: "pass" };
    case "failed":
      return { kind: "failed", message: typeof o.message === "string" ? o.message : "" };
    case "unavailable": {
      const r = typeof o.reason === "string" ? o.reason.trim().toLowerCase() : "unsupported";
      const reason: ResourceInstallUnavailableReason =
        r === "missing" || r === "disabled" || r === "not_loaded" || r === "unsupported"
          ? r
          : "unsupported";
      return { kind: "unavailable", reason };
    }
    default:
      return { kind: "failed", message: "插件返回了无法识别的安装结果" };
  }
}

/** 在本机已安装插件中定位目标接管插件（支持 pluginId / manifest.id / manifest.name 匹配） */
export function findTargetTakeoverPlugin(
  installed: readonly InstalledPluginInfo[],
  config: Pick<ResourcePluginInstallConfig, "pluginId" | "pluginName">,
): InstalledPluginInfo | null {
  const pidLower = config.pluginId?.trim().toLowerCase() || "";
  const nameLower = config.pluginName.trim().toLowerCase();
  return (
    installed.find(
      (p) =>
        (pidLower &&
          (p.pluginId.toLowerCase() === pidLower ||
            (p.manifest.id && p.manifest.id.toLowerCase() === pidLower))) ||
        (nameLower &&
          (p.name.toLowerCase() === nameLower || p.manifest.name.toLowerCase() === nameLower)),
    ) ?? null
  );
}

export type ResourceInstallInvoker = (args: {
  pluginId: string;
  request: ResourceInstallRequest;
}) => Promise<ResourceInstallOutcome>;

function isPluginIdBlocked(
  blockedPluginIds: ReadonlySet<string> | undefined,
  candidates: ReadonlyArray<string | null | undefined>,
): boolean {
  if (!blockedPluginIds || blockedPluginIds.size === 0) return false;
  const normalizedBlocked = new Set<string>();
  for (const id of blockedPluginIds) {
    const clean = id.trim().toLowerCase();
    if (clean) normalizedBlocked.add(clean);
  }
  for (const candidate of candidates) {
    const clean = candidate?.trim().toLowerCase();
    if (clean && normalizedBlocked.has(clean)) {
      return true;
    }
  }
  return false;
}

/**
 * 调度 `ext.pluginInstall` 接管流程：
 * 1. 先核对 Kill Switch 命中集合与本地插件列表，在命中 Kill Switch / 缺失 / 停用 / 未就绪时立即阻断并产出精确 `unavailable`，绝不调用被封禁插件；
 * 2. 构造并校验 `ResourceInstallRequest`；
 * 3. 调用 Rust `plugin_dispatch_resource_install`（或注入的测试 invoker）；若 Phase 1 命令未注册则优雅降级为 `unavailable(not_loaded)`；
 * 4. 经由 `decidePluginInstallOutcome` 产出统一决策。
 */
export async function dispatchPluginResourceInstall(options: {
  config: ResourcePluginInstallConfig;
  resourceId: string;
  resourceName: string;
  resourceKind?: string | null;
  version?: string | null;
  versionCode?: number | string | null;
  deviceAddr: string;
  deviceCode?: string | null;
  deviceModel?: string | null;
  isUpdate?: boolean;
  hasEntityPackage?: boolean;
  installedPlugins?: readonly InstalledPluginInfo[];
  /** 当前求值命中的 Kill Switch 插件 ID 集合（含 disable / block_install），命中一律拦截不得调用 */
  blockedPluginIds?: ReadonlySet<string>;
  invoker?: ResourceInstallInvoker;
}): Promise<{ request: ResourceInstallRequest; decision: PluginInstallDecision }> {
  const { config } = options;
  const request = buildResourceInstallRequest({
    provider: config.provider ?? DEFAULT_MARKET_PROVIDER,
    resourceId: options.resourceId,
    resourceName: options.resourceName,
    resourceKind: options.resourceKind,
    explicitDownloadKey: config.downloadKey,
    deviceCode: options.deviceCode,
    deviceModel: options.deviceModel,
    version: options.version,
    versionCode: options.versionCode,
    deviceAddr: options.deviceAddr,
    isUpdate: options.isUpdate,
    data: config.data,
  });

  // 1. 先核对 Kill Switch 命中集合与本机已安装插件清单（即使本地 installed.blocked 尚未刷新也强制拦截）
  let resolvedPluginId = config.pluginId || config.pluginName;
  const target = options.installedPlugins
    ? findTargetTakeoverPlugin(options.installedPlugins, config)
    : null;

  if (
    isPluginIdBlocked(options.blockedPluginIds, [
      config.pluginId,
      config.pluginName,
      target?.pluginId,
      target?.manifest.id,
      target?.name,
      target?.manifest.name,
    ])
  ) {
    const decision = decidePluginInstallOutcome(
      { kind: "unavailable", reason: "disabled" },
      config,
      {
        hasEntityPackage: options.hasEntityPackage,
        resolvedPluginId: target?.pluginId || resolvedPluginId,
        resolvedPluginName: target?.name || config.pluginName,
      },
    );
    return {
      request,
      decision: {
        ...decision,
        message:
          decision.action === "fallback"
            ? `为保护设备，已停用「${config.pluginName}」，已改用盘坊安装`
            : `为保护设备，已停用「${config.pluginName}」`,
      },
    };
  }

  let resolvedPluginName = config.pluginName;
  if (options.installedPlugins) {
    if (!target) {
      return {
        request,
        decision: decidePluginInstallOutcome(
          { kind: "unavailable", reason: "missing" },
          config,
          { hasEntityPackage: options.hasEntityPackage },
        ),
      };
    }
    resolvedPluginId = target.pluginId;
    resolvedPluginName = target.name || config.pluginName;
    if (target.blocked || !target.enabled) {
      return {
        request,
        decision: decidePluginInstallOutcome(
          { kind: "unavailable", reason: "disabled" },
          config,
          {
            hasEntityPackage: options.hasEntityPackage,
            resolvedPluginId,
            resolvedPluginName,
          },
        ),
      };
    }
    if (!target.loaded && target.status !== "running") {
      return {
        request,
        decision: decidePluginInstallOutcome(
          { kind: "unavailable", reason: "not_loaded" },
          config,
          {
            hasEntityPackage: options.hasEntityPackage,
            resolvedPluginId,
            resolvedPluginName,
          },
        ),
      };
    }
    if (target.apiLevel < 4) {
      return {
        request,
        decision: decidePluginInstallOutcome(
          { kind: "unavailable", reason: "unsupported" },
          config,
          {
            hasEntityPackage: options.hasEntityPackage,
            resolvedPluginId,
            resolvedPluginName,
          },
        ),
      };
    }
  }

  // 2. 执行接管调用（注入 invoker 或 Tauri Rust 命令）
  let outcome: ResourceInstallOutcome;
  if (options.invoker) {
    try {
      outcome = normalizeRawOutcome(
        await options.invoker({ pluginId: resolvedPluginId, request }),
      );
    } catch (err) {
      outcome = {
        kind: "failed",
        message: err instanceof Error ? err.message : String(err),
      };
    }
  } else if (!hasTauri || !invoke) {
    outcome = { kind: "unavailable", reason: "not_loaded" };
  } else {
    try {
      // 可选复核宿主 `has_resource_install_handler`
      const raw = await invoke("plugin_dispatch_resource_install", {
        pluginId: resolvedPluginId,
        pluginName: config.pluginName,
        request,
      });
      outcome = normalizeRawOutcome(raw);
    } catch (err) {
      if (isMissingTauriCommandError(err)) {
        outcome = { kind: "unavailable", reason: "not_loaded" };
      } else {
        outcome = {
          kind: "failed",
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  const decision = decidePluginInstallOutcome(outcome, config, {
    hasEntityPackage: options.hasEntityPackage,
    resolvedPluginId,
    resolvedPluginName,
  });
  return { request, decision };
}

// ---------------------------------------------------------------- 两段式原生应用进度状态机

let twoStageState: TwoStageInstallState | null = null;
const twoStageListeners = new Set<() => void>();
let disposeCompanionQueue: (() => void) | undefined;
let activeQueueTaskId: string | null = null;
const recentTaskTerminals = new Map<string, PluginQueueTaskEvent>();
const MAX_RECENT_TASK_TERMINALS = 64;
const DEFAULT_STAGE2_TIMEOUT_MS = 5 * 60_000;

function recordRecentTaskTerminal(event: PluginQueueTaskEvent): void {
  const taskId = event.taskId?.trim();
  const status = event.status?.toLowerCase();
  if (
    !taskId ||
    (status !== "succeeded" &&
      status !== "completed" &&
      status !== "failed" &&
      status !== "canceled")
  ) {
    return;
  }
  recentTaskTerminals.delete(taskId);
  recentTaskTerminals.set(taskId, event);
  while (recentTaskTerminals.size > MAX_RECENT_TASK_TERMINALS) {
    const oldest = recentTaskTerminals.keys().next().value;
    if (!oldest) break;
    recentTaskTerminals.delete(oldest);
  }
}

function emitTwoStageChange(): void {
  for (const listener of twoStageListeners) {
    try {
      listener();
    } catch (err) {
      console.error("[plugin/twoStage] listener error:", err);
    }
  }
}

export function getTwoStageInstallState(): TwoStageInstallState | null {
  return twoStageState;
}

export function subscribeTwoStageInstallState(listener: () => void): () => void {
  twoStageListeners.add(listener);
  return () => {
    twoStageListeners.delete(listener);
  };
}

export function startTwoStageProgress(args: {
  resourceId: string;
  resourceName: string;
  deliveryMode: PluginDeliveryMode;
  pluginId?: string | null;
  pluginName: string;
  stage1Label?: string;
  stage2Label?: string;
  phase?: TwoStageInstallState["phase"];
  taskId?: string | null;
  detail?: string | null;
}, internalOptions?: { preserveQueueListener?: boolean }): TwoStageInstallState {
  if (!internalOptions?.preserveQueueListener) {
    disposeCompanionQueue?.();
  }
  const normalizedTaskId = args.taskId?.trim() || null;
  const requestedPhase = args.phase ?? "stage1_installing";
  const effectivePhase =
    requestedPhase === "stage2_running" && !normalizedTaskId
      ? "stage2_handed_off"
      : requestedPhase;
  twoStageState = {
    resourceId: args.resourceId,
    resourceName: args.resourceName,
    deliveryMode: args.deliveryMode,
    pluginId: args.pluginId,
    pluginName: args.pluginName,
    phase: effectivePhase,
    stage1Label: args.stage1Label ?? "正在安装主程序",
    stage2Label: args.stage2Label ?? "正在传送配套素材",
    taskId: normalizedTaskId,
    detail:
      effectivePhase === "stage2_handed_off" && !args.detail
        ? "已交给插件安装，请在手表上查看结果"
        : (args.detail ?? null),
    error: null,
    updatedAt: Date.now(),
  };
  // 插件可能先推送排队事件，稍后才返回任务 ID。交接时移除同一任务的独立记录。
  if (normalizedTaskId) dismissStandalonePluginQueueTask(normalizedTaskId);
  emitTwoStageChange();
  if (effectivePhase === "stage2_running" && normalizedTaskId) {
    const cachedTerminal = recentTaskTerminals.get(normalizedTaskId);
    if (cachedTerminal) {
      recentTaskTerminals.delete(normalizedTaskId);
      applyStage2QueueTaskEvent(cachedTerminal, {
        taskId: normalizedTaskId,
        pluginId: args.pluginId,
        pluginName: args.pluginName,
      });
    }
  }
  return twoStageState;
}

export function updateTwoStageProgress(
  patch: Partial<Omit<TwoStageInstallState, "updatedAt">>,
): TwoStageInstallState | null {
  if (!twoStageState) return null;
  twoStageState = {
    ...twoStageState,
    ...patch,
    updatedAt: Date.now(),
  };
  if (patch.taskId) dismissStandalonePluginQueueTask(patch.taskId);
  emitTwoStageChange();
  return twoStageState;
}

export function clearTwoStageProgress(): void {
  disposeCompanionQueue?.();
  if (!twoStageState) return;
  twoStageState = null;
  emitTwoStageChange();
}

/**
 * 统一执行两段式伴侣插件第二阶段下发（供免费 `startMarketInstall` 与付费 `startPaidInstall` 共用）：
 * 1. 推进状态机 `stage1_succeeded` → `stage2_dispatching`；
 * 2. 订阅队列终态，再携带 `blockedPluginIds` 调用 `dispatchPluginResourceInstall`；
 * 3. 按决策结果将进度卡推进至 `stage2_running` / `completed`（含 `redeem` 回调）或 `failed`。
 */
export async function completeTwoStageCompanionInstall(options: {
  config: ResourcePluginInstallConfig;
  resourceId: string;
  resourceName: string;
  resourceKind?: string | null;
  version?: string | null;
  versionCode?: number | string | null;
  deviceAddr: string;
  deviceCode?: string | null;
  deviceModel?: string | null;
  isUpdate?: boolean;
  installedPlugins?: readonly InstalledPluginInfo[];
  blockedPluginIds?: ReadonlySet<string>;
  invoker?: ResourceInstallInvoker;
  subscribe?: typeof listenPluginQueueTasks;
  timeoutMs?: number;
  onRedeem?: (decision: PluginInstallDecision) => void;
}): Promise<{ request: ResourceInstallRequest; decision: PluginInstallDecision; state: TwoStageInstallState | null }> {
  disposeCompanionQueue?.();
  updateTwoStageProgress({
    phase: "stage1_succeeded",
    queueStatus: null,
    taskId: null,
    progress: null,
    detail: "正在传送配套素材…",
  });
  updateTwoStageProgress({
    phase: "stage2_dispatching",
    detail: `正在唤醒插件「${options.config.pluginName}」…`,
  });

  const earlyEvents: PluginQueueTaskEvent[] = [];
  let scope: PluginQueueTaskScope | undefined;
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keepListening = false;
  let stopPolling: (() => void) | undefined;
  const dispose = () => {
    stopPolling?.();
    if (disposeCompanionQueue === dispose) {
      disposeCompanionQueue = undefined;
      activeQueueTaskId = null;
    }
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    earlyEvents.length = 0;
    unsubscribe?.();
    unsubscribe = undefined;
  };
  let armTimer: (() => void) | undefined;
  const onQueueEvent = (event: PluginQueueTaskEvent) => {
    if (disposeCompanionQueue !== dispose) return;
    if (!scope) {
      const status = event.status?.toLowerCase();
      if (
        status === "running" ||
        status === "installing" ||
        status === "waiting_device" ||
        status === "failed" ||
        status === "canceled" ||
        status === "succeeded" ||
        status === "completed"
      ) {
        earlyEvents.push(event);
      }
      return;
    }
    if (applyStage2QueueTaskEvent(event, scope)) {
      dispose();
    } else if (matchesPluginQueueTask(event, scope)) {
      // 持续收到传输进度或等待设备心跳时续期无响应计时，防止大文件慢蓝牙超过 5 分钟误报失败。
      armTimer?.();
    }
  };

  disposeCompanionQueue = dispose;
  activeQueueTaskId = null;
  try {
    unsubscribe = await (options.subscribe ?? listenPluginQueueTasks)(onQueueEvent);
    if (disposeCompanionQueue !== dispose) dispose();
    const { request, decision } = await dispatchPluginResourceInstall({
      ...options,
      hasEntityPackage: true,
    });
    if (disposeCompanionQueue !== dispose) return { request, decision, state: null };

    if (decision.outcome.kind === "queued") {
      const normalizedTaskId = decision.outcome.taskId?.trim() || null;
      const { config, installedPlugins } = options;
      const target = installedPlugins && findTargetTakeoverPlugin(installedPlugins, config);
      if (!normalizedTaskId) {
        // 插件未返回可关联本次派发的 taskId，绝不盲听全局事件（避免把同插件/同资源旧任务误判为本次完成）。
        dispose();
        const handedOffState = updateTwoStageProgress({
          phase: "stage2_handed_off",
          taskId: null,
          detail:
            "已交给插件安装，请在手表上查看结果",
        });
        return { request, decision, state: handedOffState };
      }
      updateTwoStageProgress({
        phase: "stage2_running",
        taskId: normalizedTaskId,
        detail: decision.message,
      });
      const queueScope: PluginQueueTaskScope = {
        taskId: normalizedTaskId,
        pluginId: target?.pluginId ?? config.pluginId,
        pluginName: config.pluginName,
      };
      scope = queueScope;
      activeQueueTaskId = normalizedTaskId;
      const buffered = earlyEvents.splice(0, earlyEvents.length);
      for (const event of buffered) {
        if (disposeCompanionQueue !== dispose) break;
        if (matchesPluginQueueTask(event, queueScope)) {
          onQueueEvent(event);
        }
      }
      if (twoStageState?.phase === "stage2_running" && disposeCompanionQueue === dispose) {
        const cached = recentTaskTerminals.get(normalizedTaskId);
        if (cached) {
          recentTaskTerminals.delete(normalizedTaskId);
          onQueueEvent(cached);
        }
      }
      keepListening = twoStageState?.phase === "stage2_running" && disposeCompanionQueue === dispose;
      if (keepListening && invoke) {
        stopPolling = pollQueue(normalizedTaskId, readQueueStatus, getTwoStageInstallState, current => {
          trackQueueOwner(current);
          onQueueEvent(current);
        });
      } else if (keepListening) {
        armTimer = () => {
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(() => {
            if (
              disposeCompanionQueue !== dispose ||
              twoStageState?.phase !== "stage2_running" ||
              twoStageState.taskId !== normalizedTaskId
            ) {
              dispose();
              return;
            }
            updateTwoStageProgress({
              phase: "failed",
              detail: null,
              error: "等待伴侣插件队列结果超时，请在插件或手表上确认安装状态",
            });
            dispose();
          }, options.timeoutMs ?? DEFAULT_STAGE2_TIMEOUT_MS);
        };
        armTimer();
      }
      return { request, decision, state: twoStageState };
    }

    dispose();
    let state: TwoStageInstallState | null;
    if (decision.action === "redeem") {
      state = updateTwoStageProgress({
        phase: "completed",
        detail: "主程序已安装，请按提示在插件中完成激活",
      });
      options.onRedeem?.(decision);
    } else if (decision.action === "fallback") {
      state = updateTwoStageProgress({
        phase: "completed",
        detail: decision.message || "主程序已安装，配套素材将由盘坊传送",
      });
    } else {
      state = updateTwoStageProgress({
        phase: "failed",
        error: decision.message,
      });
    }
    return { request, decision, state };
  } finally {
    if (!keepListening) dispose();
  }
}

/**
 * 直接接管派发与队列终态追踪（与 `completeTwoStageCompanionInstall` 对称）：
 * 1. 先订阅队列事件再调用 `dispatchPluginResourceInstall`，暂存派发期间早到的终态；
 * 2. 若返回 `queued` 且携带有效 `taskId`，启动进度卡、立刻回放匹配的早到事件并设置超时出口；
 * 3. 若返回 `queued` 但缺省 `taskId`，直接进入可关闭的 `stage2_handed_off` 并清理监听。
 */
export async function completeDirectTakeoverInstall(options: {
  config: ResourcePluginInstallConfig;
  resourceId: string;
  resourceName: string;
  resourceKind?: string | null;
  version?: string | null;
  versionCode?: number | string | null;
  deviceAddr: string;
  deviceCode?: string | null;
  deviceModel?: string | null;
  isUpdate?: boolean;
  hasEntityPackage: boolean;
  installedPlugins?: readonly InstalledPluginInfo[];
  blockedPluginIds?: ReadonlySet<string>;
  invoker?: ResourceInstallInvoker;
  subscribe?: typeof listenPluginQueueTasks;
  timeoutMs?: number;
}): Promise<{ request: ResourceInstallRequest; decision: PluginInstallDecision; state: TwoStageInstallState | null }> {
  disposeCompanionQueue?.();

  const earlyEvents: PluginQueueTaskEvent[] = [];
  let scope: PluginQueueTaskScope | undefined;
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keepListening = false;
  let stopPolling: (() => void) | undefined;
  const dispose = () => {
    stopPolling?.();
    if (disposeCompanionQueue === dispose) {
      disposeCompanionQueue = undefined;
      activeQueueTaskId = null;
    }
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    earlyEvents.length = 0;
    unsubscribe?.();
    unsubscribe = undefined;
  };
  let armTimer: (() => void) | undefined;
  const onQueueEvent = (event: PluginQueueTaskEvent) => {
    if (disposeCompanionQueue !== dispose) return;
    if (!scope) {
      const status = event.status?.toLowerCase();
      if (
        status === "running" ||
        status === "installing" ||
        status === "waiting_device" ||
        status === "failed" ||
        status === "canceled" ||
        status === "succeeded" ||
        status === "completed"
      ) {
        earlyEvents.push(event);
      }
      return;
    }
    if (applyStage2QueueTaskEvent(event, scope)) {
      dispose();
    } else if (matchesPluginQueueTask(event, scope)) {
      // 持续收到传输进度或等待设备心跳时续期无响应计时，防止大文件慢蓝牙超过 5 分钟误报失败。
      armTimer?.();
    }
  };

  disposeCompanionQueue = dispose;
  activeQueueTaskId = null;
  try {
    unsubscribe = await (options.subscribe ?? listenPluginQueueTasks)(onQueueEvent);
    if (disposeCompanionQueue !== dispose) dispose();
    const { request, decision } = await dispatchPluginResourceInstall(options);
    if (disposeCompanionQueue !== dispose) return { request, decision, state: null };

    if (decision.action === "queued") {
      const normalizedTaskId =
        decision.outcome.kind === "queued" ? decision.outcome.taskId?.trim() || null : null;
      const { config, installedPlugins } = options;
      const target = installedPlugins && findTargetTakeoverPlugin(installedPlugins, config);
      const targetPluginId = target?.pluginId ?? config.pluginId;
      if (!normalizedTaskId) {
        dispose();
        const handedOffState = startTwoStageProgress({
          resourceId: options.resourceId,
          resourceName: options.resourceName,
          deliveryMode: config.deliveryMode,
          pluginId: targetPluginId,
          pluginName: config.pluginName,
          phase: "stage2_handed_off",
          taskId: null,
          stage1Label: "插件正在准备安装",
          stage2Label: `已交由插件「${config.pluginName}」排队处理`,
          detail:
            "已交给插件安装，请在手表上查看结果",
        });
        return { request, decision, state: handedOffState };
      }

      startTwoStageProgress(
        {
          resourceId: options.resourceId,
          resourceName: options.resourceName,
          deliveryMode: config.deliveryMode,
          pluginId: targetPluginId,
          pluginName: config.pluginName,
          phase: "stage2_running",
          taskId: normalizedTaskId,
          stage1Label: "插件正在准备安装",
          stage2Label: `插件「${config.pluginName}」正在传送配套素材`,
          detail: decision.message,
        },
        { preserveQueueListener: true },
      );

      const queueScope: PluginQueueTaskScope = {
        taskId: normalizedTaskId,
        pluginId: targetPluginId,
        pluginName: config.pluginName,
      };
      scope = queueScope;
      activeQueueTaskId = normalizedTaskId;
      const buffered = earlyEvents.splice(0, earlyEvents.length);
      for (const event of buffered) {
        if (disposeCompanionQueue !== dispose) break;
        if (matchesPluginQueueTask(event, queueScope)) {
          onQueueEvent(event);
        }
      }
      keepListening = twoStageState?.phase === "stage2_running" && disposeCompanionQueue === dispose;
      if (keepListening && invoke) {
        stopPolling = pollQueue(normalizedTaskId, readQueueStatus, getTwoStageInstallState, current => {
          trackQueueOwner(current);
          onQueueEvent(current);
        });
      } else if (keepListening) {
        armTimer = () => {
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(() => {
            if (
              disposeCompanionQueue !== dispose ||
              twoStageState?.phase !== "stage2_running" ||
              twoStageState.taskId !== normalizedTaskId
            ) {
              dispose();
              return;
            }
            updateTwoStageProgress({
              phase: "failed",
              detail: null,
              error: "等待插件队列结果超时，请在插件或手表上确认安装状态",
            });
            dispose();
          }, options.timeoutMs ?? DEFAULT_STAGE2_TIMEOUT_MS);
        };
        armTimer();
      }
      return { request, decision, state: twoStageState };
    }

    dispose();
    return { request, decision, state: null };
  } finally {
    if (!keepListening) dispose();
  }
}

interface PluginQueueTaskEvent {
  moduleId?: string;
  themeId?: string;
  rebootRequired?: boolean;
  taskId?: string;
  plugin?: string;
  status?: string;
  progress?: number;
  detail?: string;
  error?: string;
}

type PluginQueueTaskScope = Pick<TwoStageInstallState, "taskId" | "pluginId" | "pluginName">;

function matchesPluginQueueTask(event: PluginQueueTaskEvent, scope: PluginQueueTaskScope): boolean {
  const lockedTaskId = scope.taskId?.trim();
  if (!lockedTaskId) return false;
  return event.taskId?.trim() === lockedTaskId;
}

async function listenPluginQueueTasks(
  onTaskEvent: (payload: PluginQueueTaskEvent) => void,
): Promise<() => void> {
  if (!hasTauri || !listen) return () => {};
  return await listen(PLUGIN_QUEUE_TASK_EVENT, (ev) => {
    if (!ev.payload || typeof ev.payload !== "object") return;
    onTaskEvent(ev.payload as PluginQueueTaskEvent);
  });
}

export interface QueueTaskStatus extends PluginQueueTaskEvent {
  taskId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "canceled" | "unknown";
}

export async function readQueueStatus(taskId: string): Promise<QueueTaskStatus> {
  if (!invoke) throw new Error("无法读取安装队列");
  return invoke("plugin_queue_task_status", { taskId });
}

// 同一时刻只查一次。查询期间若来了更新的事件，丢弃旧快照。
function pollQueue(taskId: string, query: typeof readQueueStatus, revision: () => unknown,
  receive: (status: QueueTaskStatus) => void, pollMs?: number) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    const before = revision();
    let delay = 8000;
    try {
      const current = await query(taskId);
      if (!stopped && current.taskId === taskId && before === revision()) {
        receive(current);
        if (current.status === "queued") delay = 1500;
        else if (current.status !== "running") return;
      }
    } catch { /* 查询暂时不可用时保留监听与安装锁 */ }
    if (!stopped) timer = setTimeout(check, pollMs ?? delay);
  };
  void check();
  return () => { stopped = true; clearTimeout(timer); };
}

/** 先监听再入队，保留入队调用返回任务 ID 前已经抵达的终态。 */
type Terminal = { ok: boolean; message: string } & Pick<PluginQueueTaskEvent, "moduleId" | "themeId" | "rebootRequired">;
export async function waitForPluginQueueTask<T>(
  enqueue: () => Promise<T>,
  getTaskId: (result: T) => string | null | undefined,
  options: {
    subscribe?: typeof listenPluginQueueTasks;
    timeoutMs?: number;
    query?: typeof readQueueStatus;
    pollMs?: number;
    onStatus?: (status: "queued" | "running" | null) => void;
    onTask?: (taskId: string | null) => void;
    onProgress?: (progress: number) => void;
  } = {},
): Promise<{ result: T; terminal: Terminal | null }> {
  const earlyEvents = new Map<string, Terminal>();
  let taskId: string | undefined;
  let resolveTerminal: ((result: Terminal) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopPolling: (() => void) | undefined;
  let revision = 0;
  let active: "queued" | "running" | undefined;
  const earlyStatus = new Map<string, "queued" | "running">();
  const receive = (event: PluginQueueTaskEvent) => {
    if (!event.taskId || (taskId && event.taskId !== taskId)) return;
    const status = event.status?.toLowerCase();
    if (taskId) revision++;
    const next = status === "running" || status === "installing" ? "running"
      : status === "queued" || status === "pending" || status === "waiting_device" ? "queued" : null;
    if (next && !taskId) earlyStatus.set(event.taskId, next);
    if (next && taskId && active !== next) {
      active = next;
      options.onStatus?.(next);
    }
    if (taskId && status === "installing" && typeof event.progress === "number") {
      options.onProgress?.(event.progress);
    }
    let terminal: Terminal;
    if (status === "succeeded" || status === "completed") {
      terminal = { ok: true, message: event.detail || "队列安装已完成" };
      if (typeof event.moduleId === "string" && event.moduleId) terminal.moduleId = event.moduleId;
      if (typeof event.themeId === "string" && event.themeId) terminal.themeId = event.themeId;
      if (typeof event.rebootRequired === "boolean") terminal.rebootRequired = event.rebootRequired;
    } else if (status === "unknown") {
      terminal = { ok: false, message: unknownInstall };
    } else if (status === "failed" || status === "canceled") {
      terminal = { ok: false, message: status === "canceled" ? "已取消安装" : event.error || event.detail || "队列安装失败" };
    } else {
      return;
    }
    if (taskId) resolveTerminal?.(terminal);
    else if (!earlyEvents.has(event.taskId)) earlyEvents.set(event.taskId, terminal);
  };
  const unsubscribe = await (options.subscribe ?? listenPluginQueueTasks)(receive);
  try {
    const result = await enqueue();
    taskId = getTaskId(result)?.trim() || undefined;
    if (!taskId) return { result, terminal: null };
    options.onTask?.(taskId);
    const earlyTerminal = earlyEvents.get(taskId);
    if (earlyTerminal) return { result, terminal: earlyTerminal };
    active = earlyStatus.get(taskId);
    if (active) options.onStatus?.(active);
    earlyStatus.clear();
    earlyEvents.clear();
    const id = taskId;
    const terminal = await new Promise<Terminal>((resolve) => {
      resolveTerminal = resolve;
      // 首次立即确认是否仍可取消。事件比查询更晚时，丢弃过时的查询结果。
      const query = options.query ?? (invoke ? readQueueStatus : null);
      if (query) stopPolling = pollQueue(id, query, () => revision, current => {
        if (current.status !== "queued" && current.status !== "running") trackQueueOwner(current);
        if (current.status === "queued" && active === "queued") options.onStatus?.("queued");
        receive(current);
      }, options.pollMs);
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(() => resolve({ ok: false, message: "等待队列安装结果超时" }), options.timeoutMs);
      }
    });
    return { result, terminal };
  } finally {
    stopPolling?.();
    clearTimeout(timer);
    if (taskId) options.onStatus?.(null);
    if (taskId) options.onTask?.(null);
    unsubscribe();
  }
}

// ---------------------------------------------------------------- 独立插件安装队列全局状态与错误人性化

export type StandalonePluginQueueStatus =
  | "unknown"
  | "pending"
  | "waiting_device"
  | "running"
  | "installing"
  | "succeeded"
  | "failed"
  | "canceled";

export interface StandalonePluginQueueTask {
  taskId: string;
  plugin: string;
  name: string;
  status: StandalonePluginQueueStatus;
  progress: number | null;
  error: string | null;
  needsManageCleanup: boolean;
  updatedAt: number;
}

const MAX_STANDALONE_QUEUE_TASKS = 5;
let standaloneQueueTasks: StandalonePluginQueueTask[] = [];
const standaloneQueueListeners = new Set<() => void>();
const twoStageOwnedTaskIds = new Set<string>();
// 关闭保护跟随实际任务，不能被进度卡的五条上限、手动隐藏或两段式接管清除。
const pendingQueueOwners = new Map<string, string>();

export function pluginQueueBusy(pluginId: string, pluginName?: string): boolean {
  for (const owner of pendingQueueOwners.values()) {
    if (owner === pluginId || owner === pluginName) return true;
  }
  return false;
}

function trackQueueOwner(event: PluginQueueTaskEvent): void {
  const id = event.taskId?.trim();
  const status = normalizeQueueStatus(event.status);
  if (!id) return;
  if (event.status === "unknown" && pendingQueueOwners.delete(id)) notifyStandaloneQueue();
  if (!status) return;
  if (status === "succeeded" || status === "failed" || status === "canceled") {
    if (pendingQueueOwners.delete(id)) notifyStandaloneQueue();
    return;
  }
  const owner = event.plugin?.trim();
  if (owner && pendingQueueOwners.get(id) !== owner) {
    pendingQueueOwners.set(id, owner);
    notifyStandaloneQueue();
  }
}

function notifyStandaloneQueue(): void {
  for (const listener of standaloneQueueListeners) {
    try {
      listener();
    } catch {
      /* 忽略单个订阅者异常 */
    }
  }
}

export function getStandalonePluginQueueState(): readonly StandalonePluginQueueTask[] {
  return standaloneQueueTasks;
}

export function subscribeStandalonePluginQueueState(listener: () => void): () => void {
  standaloneQueueListeners.add(listener);
  return () => {
    standaloneQueueListeners.delete(listener);
  };
}

export function dismissStandalonePluginQueueTask(taskId: string): void {
  const cleanId = taskId.trim();
  if (!cleanId) return;
  const next = standaloneQueueTasks.filter((item) => item.taskId !== cleanId);
  if (next.length !== standaloneQueueTasks.length) {
    standaloneQueueTasks = next;
    notifyStandaloneQueue();
  }
}

export function clearStandalonePluginQueueState(): void {
  standaloneQueueTasks = [];
  pendingQueueOwners.clear();
  twoStageOwnedTaskIds.clear();
  notifyStandaloneQueue();
}

/** 将小米/核心安装队列原始错误翻译为可直接照做的中文说明，已有中文错误原样保留 */
export function humanizePluginQueueError(raw?: string | null): string {
  const translated = translatedInstallMessage(raw);
  if (translated) return translated;
  const issue = installIssue(raw);
  if (issue) return issue.reason;
  const text = (raw ?? "").trim();
  if (!text) return "安装任务执行失败";
  if (text.startsWith("旧表盘已卸载")) return "旧表盘已卸载，新表盘安装未完成，请重新安装";
  const massPrepare = /mass data prepare was not ready(?:\s*\(([^,)]+))?/i.exec(text);
  const prepareStatus = massPrepare ? massPrepare[1]?.trim() ?? "" : text;
  if (/\bExceedQuantityLimit\b/i.test(prepareStatus)) {
    return "手环里的表盘或快应用已达数量上限，请先在「设备管理」卸载几个不需要的再安装";
  }
  if (/\bLowStorage\b/i.test(prepareStatus)) {
    return "手环提示存储空间不足，请先清理不需要的表盘或快应用再安装";
  }
  if (/\bLowBattery\b/i.test(prepareStatus)) {
    return "手环电量过低，请先充电再安装";
  }
  if (/\bDowngrade\b/i.test(prepareStatus)) {
    return "手环里已有同款或更高版本，请先在「设备管理」卸载旧版再安装";
  }
  if (/\bDuplicated\b/i.test(prepareStatus)) {
    return "手环里已存在同款表盘或应用，请先在「设备管理」卸载后再安装";
  }
  if (/\bOpNotSupport\b/i.test(prepareStatus)) {
    return "手环不支持安装这份文件，请确认文件与当前设备型号匹配";
  }
  if (/\bBusy\b/i.test(prepareStatus) && /prepare|mass/i.test(text)) {
    return "手环正忙，请等 10～30 秒再试，仍提示忙时请重启手环并重新连接";
  }
  if (/watchface install failed:\s*VerifyFailed|VerifyFailed/i.test(text)) {
    return "手环校验安装包失败，请重新生成或下载后再试";
  }
  if (/watchface install failed:\s*InstallFailed|InstallFailed/i.test(text)) {
    return "手环拒绝了这份安装包：表盘数量或存储可能已满，也可能与当前系统版本不匹配";
  }
  if (/timed out waiting for install prepare response/i.test(text)) {
    return "等待手环响应安装准备超时，请确认蓝牙连接稳定后再试";
  }
  if (/physical disconnect|session reset|disconnected/i.test(text)) {
    return "传输过程中设备连接断开，请重新连接手表后再试";
  }
  return /[\r\n{}<>\\]|https?:|content:|\/data\/|\/storage\/|[a-f0-9]{24,}/i.test(text) || !/[一-龥]/.test(text)
    ? "无法完成安装，请检查文件和设备连接。" : text;
}

/** 判断该队列错误是否需要引导用户去「设备管理」删除已有表盘或快应用 */
export function needsDeviceManageCleanup(message: string): boolean {
  return /数量上限|空间不足|存储不足|存储可能已满|卸载旧版|卸载后再安装|卸载几个不需要/.test(
    message,
  );
}

function normalizeQueueStatus(raw?: string): StandalonePluginQueueStatus | null {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "unknown":
      return "unknown";
    case "queued":
    case "pending":
      return "pending";
    case "waiting_device":
      return "waiting_device";
    case "running":
      return "running";
    case "installing":
      return "installing";
    case "succeeded":
    case "completed":
      return "succeeded";
    case "failed":
      return "failed";
    case "canceled":
      return "canceled";
    default:
      return null;
  }
}

function recordStandaloneQueueTaskEvent(p: PluginQueueTaskEvent): void {
  const taskId = p.taskId?.trim();
  const plugin = p.plugin?.trim();
  const status = normalizeQueueStatus(p.status);
  if (!taskId || !plugin || !status) return;

  // 若事件属于两段式或直接接管进度卡，避免重复弹出第二张卡片
  if (
    twoStageOwnedTaskIds.has(taskId) ||
    (twoStageState !== null &&
      (twoStageState.taskId?.trim() === taskId ||
        (!twoStageState.taskId && twoStageState.phase === "stage2_dispatching" &&
          (twoStageState.pluginId === plugin || twoStageState.pluginName === plugin))))
  ) {
    twoStageOwnedTaskIds.add(taskId);
    if (status === "succeeded" || status === "failed" || status === "canceled") {
      twoStageOwnedTaskIds.delete(taskId);
    }
    return;
  }

  if (status === "canceled") { dismissStandalonePluginQueueTask(taskId); return; }
  const prev = standaloneQueueTasks.find((item) => item.taskId === taskId);
  const nextProgress =
    status === "succeeded"
      ? 1
      : typeof p.progress === "number" && Number.isFinite(p.progress)
        ? Math.max(0, Math.min(1, p.progress))
        : (prev?.progress ?? null);
  const nextError =
    status === "failed"
      ? humanizePluginQueueError(p.error ?? p.detail ?? "安装失败")
      : null;
  const nextItem: StandalonePluginQueueTask = {
    taskId,
    plugin,
    name: p.detail?.trim() || prev?.name || "插件安装任务",
    status,
    progress: nextProgress,
    error: nextError,
    needsManageCleanup: nextError ? needsDeviceManageCleanup(nextError) : false,
    updatedAt: Date.now(),
  };

  const rest = standaloneQueueTasks.filter((item) => item.taskId !== taskId);
  standaloneQueueTasks = [nextItem, ...rest].slice(0, MAX_STANDALONE_QUEUE_TASKS);
  notifyStandaloneQueue();
}

export function monitorStandaloneQueue(taskId: string) {
  if (!invoke) return;
  const current = () => standaloneQueueTasks.find(task => task.taskId === taskId);
  return pollQueue(taskId, readQueueStatus, current, status => {
    const task = current();
    if (!task || !["running", "installing", "pending", "waiting_device"].includes(task.status)) return;
    if (status.status === "running" && task.status === "installing") return;
    if (status.status === "queued" && task.status === "waiting_device") return;
    trackQueueOwner(status);
    recordStandaloneQueueTaskEvent({ ...status, plugin: task.plugin });
  });
}

/** 订阅直接接管的队列事件。两段式底座和伴侣各自管理队列订阅。 */
export async function subscribePluginQueueTaskEvents(
  onTaskEvent?: (payload: PluginQueueTaskEvent) => void,
  subscribe: typeof listenPluginQueueTasks = listenPluginQueueTasks,
): Promise<() => void> {
  return subscribe((p) => {
    trackQueueOwner(p);
    recordRecentTaskTerminal(p);
    onTaskEvent?.(p);
    let handledByTwoStage = false;
    if (twoStageState && twoStageState.deliveryMode !== "companion") {
      if (matchesPluginQueueTask(p, twoStageState)) {
        handledByTwoStage = true;
      }
      if (applyStage2QueueTaskEvent(p, twoStageState)) {
        const finishedTaskId = p.taskId?.trim() || twoStageState.taskId?.trim() || null;
        if (finishedTaskId && activeQueueTaskId === finishedTaskId) {
          disposeCompanionQueue?.();
        }
      }
    }
    if (!handledByTwoStage) {
      recordStandaloneQueueTaskEvent(p);
    }
  });
}

function applyStage2QueueTaskEvent(p: PluginQueueTaskEvent, scope: PluginQueueTaskScope): boolean {
  if (twoStageState?.phase !== "stage2_running" || !matchesPluginQueueTask(p, scope)) return false;
  const status = p.status?.toLowerCase();
  const incomingTaskId = p.taskId?.trim() || null;
  if (status === "unknown" || (p.rebootRequired && (status === "succeeded" || status === "completed"))) {
    updateTwoStageProgress({ phase: "stage2_handed_off", taskId: null,
      detail: status === "unknown" ? unknownInstall : rebootNotice });
    return true;
  }
  if (status === "queued" || status === "pending" || status === "waiting_device") {
    updateTwoStageProgress({ queueStatus: "queued" });
  } else if (status === "running" || status === "installing") {
    if (!scope.taskId?.trim() && incomingTaskId) {
      scope.taskId = incomingTaskId;
    }
    const nextProgress =
      typeof p.progress === "number" && Number.isFinite(p.progress)
        ? Math.max(0, Math.min(1, p.progress))
        : twoStageState.progress ?? null;
    updateTwoStageProgress({
      taskId: incomingTaskId ?? twoStageState.taskId,
      progress: nextProgress,
      queueStatus: "running",
      detail: p.detail ?? "正在传送配套素材…",
    });
  } else if (status === "succeeded" || status === "completed") {
    if (!scope.taskId?.trim() && incomingTaskId) {
      scope.taskId = incomingTaskId;
    }
    updateTwoStageProgress({
      phase: "completed",
      taskId: incomingTaskId ?? twoStageState.taskId,
      progress: 1,
      detail: p.detail ?? "两段式安装已全部完成",
    });
    return true;
  } else if (status === "canceled") {
    clearTwoStageProgress();
    return true;
  } else if (status === "failed") {
    if (!scope.taskId?.trim() && incomingTaskId) {
      scope.taskId = incomingTaskId;
    }
    const rawErr = p.error ?? p.detail ?? "任务执行失败或已取消";
    updateTwoStageProgress({
      phase: "failed",
      taskId: incomingTaskId ?? twoStageState.taskId,
      detail: null,
      error: humanizePluginQueueError(rawErr),
    });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- Canopus 模块队列入队适配

export interface CanopusEnqueueRequest {
  source: "free" | "paid" | "trial" | "beta" | "local";
  packageKind?: "canopus_module" | "resource_pack";
  themeId?: string;
  dataB64?: string;
  archiveSha256?: string;
  trialFile?: import("../tauri").MarketTrialFile & {
    packageKind: "canopus_module" | "resource_pack";
    vendor: string;
    version: string;
    updatedAt: number;
    latestSha: string;
    deviceFirmware: string;
  };
  deviceAddr: string;
  resourceId: string;
  variantId?: string | null;
  name: string;
  deviceCode: string;
  firmwareVersion: string;
  downloadKey?: string;
  path?: string | null;
  exactFirmwares?: string[];
  pluginId?: string | null;
}

export interface CanopusEnqueueResult {
  ok: boolean;
  supported: boolean;
  taskId?: string | null;
  message: string;
}

export async function cancelCanopusQueueTask(
  taskId: string,
  invokeCommand: (command: string, args: { taskId: string }) => Promise<unknown>,
): Promise<void> {
  const canceled = await invokeCommand("plugin_cancel_queue_task", { taskId });
  if (canceled === false || (canceled as { ok?: boolean } | null)?.ok === false) {
    throw new Error("Canopus 队列取消失败");
  }
}

export async function completeQueuedCanopusCompanionInstall(
  enqueue: () => Promise<CanopusEnqueueResult>,
  completeCompanion: () => ReturnType<typeof completeTwoStageCompanionInstall>,
  queueOptions?: Parameters<typeof waitForPluginQueueTask>[2],
): Promise<{ ok: boolean; message: string }> {
  try {
    const { result, terminal } = await waitForPluginQueueTask(async () => {
      const queued = await enqueue();
      if (queued.ok && queued.taskId) {
        updateTwoStageProgress({ taskId: queued.taskId, detail: queued.message });
      }
      return queued;
    }, (queued) => queued.ok ? queued.taskId : null, {
      ...queueOptions,
      onStatus: status => {
        queueOptions?.onStatus?.(status);
        if (twoStageState?.phase === "stage1_installing") updateTwoStageProgress({ queueStatus: status });
      },
    });
    if (!result.ok) throw new Error(result.message);
    if (!terminal) throw new Error("无法确认主程序是否装好，请到设备页查看");
    if (terminal.message === unknownInstall) {
      updateTwoStageProgress({ phase: "stage2_handed_off", taskId: null, detail: unknownInstall });
      return { ok: false, message: unknownInstall };
    }
    if (!terminal.ok) throw new Error(terminal.message);
    if (terminal.rebootRequired) {
      updateTwoStageProgress({ phase: "stage2_handed_off", detail: rebootNotice, taskId: null });
      return { ok: false, message: rebootNotice };
    }
    const { decision, state } = await completeCompanion();
    return state?.phase === "failed" || decision.action === "blocked" || decision.action === "failed"
      ? { ok: false, message: state?.error || decision.message }
      : { ok: true, message: decision.message };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/已取消|用户取消/.test(message)) clearTwoStageProgress();
    else updateTwoStageProgress({ phase: "failed", detail: null, error: message });
    return { ok: false, message };
  }
}

/**
 * 将 `canopus_module` 提交到 Phase 1 Rust 可信队列命令 `plugin_enqueue_canopus_install`。
 * 若 Rust 后端尚未启用该命令，则优雅降级返回明确提示，绝不崩溃或误走普通表盘安装通道。
 */
export async function enqueueCanopusModuleInstall(
  req: CanopusEnqueueRequest,
  confirmedInMainWindow = false,
): Promise<CanopusEnqueueResult> {
  const downloadKey =
    req.downloadKey?.trim() || deviceCodeToDownloadKey(req.deviceCode) || "";
  const label = req.packageKind === "resource_pack" ? "资源包" : "Canopus 模块";

  if (!hasTauri || !invoke) {
    return {
      ok: false,
      supported: false,
      message: `请在盘坊客户端安装${label}`,
    };
  }

  try {
    let approvalToken: string | undefined;
    if (confirmedInMainWindow && !req.pluginId && req.packageKind !== "resource_pack") {
      const approval = await invoke("issue_high_risk_write_approval", {
        kind: "canopus", addr: req.deviceAddr, firmware: req.firmwareVersion,
        resourceName: req.name, resourceSha256: req.archiveSha256 ?? null,
      });
      if (!approval?.approvalToken) throw new Error("安装确认已失效，请重新确认");
      approvalToken = approval.approvalToken;
    }
    const raw = (await invoke("plugin_enqueue_canopus_install", {
      approvalToken,
      source: req.source,
      packageKind: req.packageKind ?? "canopus_module",
      themeId: req.themeId ?? null,
      dataB64: req.dataB64 ?? null,
      archiveSha256: req.archiveSha256 ?? null,
      trialFile: req.trialFile ?? null,
      deviceAddr: req.deviceAddr,
      resourceId: req.resourceId,
      variantId: req.variantId ?? null,
      name: req.name,
      deviceCode: req.deviceCode,
      downloadKey,
      firmwareVersion: req.firmwareVersion,
      path: req.path ?? null,
      exactFirmwares: req.exactFirmwares ?? [],
      pluginId: req.pluginId ?? null,
    })) as { taskId?: string; message?: string } | null;

    return {
      ok: true,
      supported: true,
      taskId: typeof raw?.taskId === "string" ? raw.taskId : null,
      message:
        typeof raw?.message === "string" && raw.message
          ? raw.message
          : `已将${label}「${req.name}」加入设备安装队列`,
    };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return {
        ok: false,
        supported: false,
        message: `当前版本不支持安装${label}，请更新盘坊`,
      };
    }
    return {
      ok: false,
      supported: true,
      message: installIssue(err)?.reason || humanizePluginQueueError(String(err)),
    };
  }
}
