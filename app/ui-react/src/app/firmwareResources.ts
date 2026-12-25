import type { FirmwareResource, MarketFace } from "../tauri";
import type { PaidProduct, PaidVariant } from "./types";

export interface XiaomiDeviceInfo {
  model: string;
  productDevice: string;
  firmwareVersion: string;
  serialNumber: string;
}

export const resourceKind = (resource: FirmwareResource) =>
  resource.resourceKind ?? resource.resource_kind ?? (resource as Partial<MarketFace>).restype ?? resource.kind;

export const resourceDeviceCode = (resource: FirmwareResource) =>
  resource.deviceCode?.trim() || resource.device_code?.trim() || null;

export const resourceCreator = (resource: FirmwareResource) =>
  resource.creatorName?.trim() || resource.creator_name?.trim() || null;

export const resourcePackage = (resource?: (FirmwareResource & { appPackage?: string | null }) | null) =>
  resource?.packageName?.trim() || resource?.package_name?.trim() || resource?.appPackage?.trim() || null;

export function parseVersionCode(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value.trim()))) {
    return undefined;
  }
  const code = Number(value);
  return Number.isSafeInteger(code) && code >= 0 ? code : undefined;
}

export const resourceVersionCode = (resource: FirmwareResource) =>
  parseVersionCode(resource.versionCode ?? resource.version_code);

// 包内编号用来判断设备兼容性。编号相同时，沿用当前设备、当前正式包的内容比对结果。
export function paidQuickAppStatus(hit: PaidVariant, latest: number | undefined, live?: { versionCode?: number }) {
  const code = live?.versionCode;
  const known = latest !== undefined && code !== undefined;
  const localChange = hit.installed === true && hit.has_update === true;
  const hasUpdate = known && (latest > code || (latest === code && localChange));
  return {
    ...hit,
    installed: !!live,
    installed_version: !live ? null : hit.installed && hit.installed_version
      ? hit.installed_version : code?.toString() ?? null,
    latest_version: hit.latest_version || latest?.toString() || null,
    has_update: hasUpdate,
  };
}

export const isFirmwareBound = (resource: FirmwareResource) =>
  resourceKind(resource) === "native_bin" || resourceKind(resource) === "canopus_module" ||
  resourceKind(resource) === "resource_pack" || !!resource.firmware_version;

export const isResourcePack = (resource: FirmwareResource) => resourceKind(resource) === "resource_pack";

export const isNativeBin = (resource: FirmwareResource) =>
  resourceKind(resource) === "native_bin";

export const isCanopusModule = (resource: FirmwareResource) =>
  resourceKind(resource) === "canopus_module";

export const isPaidMarketFace = (face: MarketFace) =>
  face.kind === "paid" || !!face.paidProductId || (!!face.buyUrl && face.kind !== "free");

export const isMarketQuickApp = (face: MarketFace) =>
  face.restype === "quickapp" || resourceKind(face) === "quickapp";

export const NATIVE_BIN_DEVICE_CODES = new Set([
  "xmb9",
  "xmb9p",
  "xmb10",
  "xmb10p",
  "xmb11",
  "xmrw5",
  "xmrw5xring",
  "xmrw6",
]);

export const isNativeBinSupportedDevice = (code: string | null | undefined): boolean =>
  !!code && NATIVE_BIN_DEVICE_CODES.has(code);

export function matchesBlockedModel(blockModels: string | null | undefined, deviceCode: string | null | undefined): boolean {
  if (!blockModels || !deviceCode) return false;
  const actual = modelCode(deviceCode);
  const base = actual === "xmrw5xring" ? "xmrw5" : null;
  return blockModels
    .split(",")
    .map(s => s.trim())
    .filter(Boolean)
    .some(entry => {
      const target = modelCode(entry);
      return target === actual || (base !== null && target === base);
    });
}

function modelCode(model: string) {
  const code = model.trim().toLowerCase().replace(/^(?:miwear|mijia|lchz)\.watch\./, "");
  const aliases: Record<string, string> = {
    n66: "xmb9",
    n66nfc: "xmb9",
    xmb9nfc: "xmb9",
    m2345b1: "xmb9",
    m2346b1: "xmb9",
    n67: "xmb9p",
    n67nfc: "xmb9p",
    m2401b1: "xmb9p",
    m2402b1: "xmb9p",
    o66: "xmb10",
    o66nfc: "xmb10",
    xmb10nfc: "xmb10",
    m2456b1: "xmb10",
    m2457b1: "xmb10",
    m2458b1: "xmb10",
    m2459b1: "xmb10",
    p67: "xmb10p",
    p67nfc: "xmb10p",
    m2551b1: "xmb10p",
    m2552b1: "xmb10p",
    m2553b1: "xmb10p",
    q66: "xmb11",
    q66nfc: "xmb11",
    xmb11nfc: "xmb11",
    m2616b1: "xmb11",
    m2617b1: "xmb11",
    m2618b1: "xmb11",
    m2619b1: "xmb11",
    o65: "xmrw5",
    m2427w1: "xmrw5",
    o65m: "xmrw5xring",
    m2428w1: "xmrw5xring",
    p65: "xmrw6",
    m2445w1: "xmrw6",
    m2523w1: "xmrw6",
    m2560w1: "xmrw6",
    n62: "xmws3",
    n62s: "xmws3",
    o62: "xmws4",
    o62m: "xmws4",
    p62: "xmws5",
    xms5: "xmws5",
    xmws4xring: "xmws4",
  };
  // 同一机型的地区/渠道/材质后缀：o66lj（手环10 亮金版）、q66u/q66ys（手环11）、
  // n62/o62/p62 的 lte 版本等。认不出后缀时 device_screen 仍能按 o66/q66 出屏幕，
  // 但机型码对不上 → 已购资源会误报「暂不支持当前设备」（2026-12-13 o66lj 真机反馈）。
  const base = code.replace(
    /^(n66(?:nfc)?|n67(?:nfc)?|o66(?:nfc)?|p67(?:nfc)?|q66(?:nfc)?|o65m?|p65|n62s?|o62m?|p62)(?:cn|gl|tc|in|lj|u|ys|lte)+$/,
    "$1",
  );
  const compact = code.replace(/\s+/g, "").replace(/[（(]\d+[)）]$/, "");
  const names: Record<string, string> = {
    "xiaomismartband9": "xmb9",
    "xiaomismartband9nfc": "xmb9",
    "小米手环9": "xmb9",
    "小米手环9nfc": "xmb9",
    "小米手环9nfc版": "xmb9",
    "xiaomismartband9pro": "xmb9p",
    "小米手环9pro": "xmb9p",
    "xiaomismartband10": "xmb10",
    "xiaomismartband10nfc": "xmb10",
    "小米手环10": "xmb10",
    "小米手环10nfc": "xmb10",
    "小米手环10nfc版": "xmb10",
    "xiaomismartband10pro": "xmb10p",
    "小米手环10pro": "xmb10p",
    "xiaomismartband11": "xmb11",
    "xiaomismartband11nfc": "xmb11",
    "小米手环11": "xmb11",
    "小米手环11nfc": "xmb11",
    "小米手环11nfc版": "xmb11",
    "redmiwatch5": "xmrw5",
    "redmiwatch5esim": "xmrw5xring",
    "红米手表5": "xmrw5",
    "红米手表5esim": "xmrw5xring",
    "红米手表5esim版": "xmrw5xring",
    "redmiwatch6": "xmrw6",
    "红米手表6": "xmrw6",
    "xiaomiwatchs3": "xmws3",
    "xiaomiwatchs4": "xmws4",
    "xiaomiwatch5": "xmws5",
    "xiaomiwatchs5": "xmws5",
    "小米watch5": "xmws5",
    "小米watchs5": "xmws5",
    "小米手表5": "xmws5",
    "小米手表s5": "xmws5",
  };
  return aliases[base] ?? names[compact] ?? code;
}

export function equivalentS3S4Canvas(
  code: string | null,
  current: [number, number],
  target: readonly (number | null)[],
): boolean {
  return (code === "xmws3" || code === "xmws4") &&
    current[0] === current[1] && target[0] === target[1] &&
    [464, 466].includes(current[0]) && [464, 466].includes(target[0] ?? 0);
}

export function getXiaomiDeviceCode(device: XiaomiDeviceInfo | null, savedModel?: string): string | null {
  const codes = [device?.productDevice, device?.model, savedModel]
    .filter((model): model is string => !!model)
    .map(modelCode);
  return codes.find(code => /^(?:xmb|xmrw|xmws)[0-9][a-z0-9]*$/.test(code)) ?? null;
}

export function matchesXiaomiDeviceCode(
  device: XiaomiDeviceInfo | null,
  code: string,
  allowVariantFallback = false,
  savedModel?: string,
): boolean {
  if ((!device && !savedModel?.trim()) || !code.trim()) return false;
  const expected = modelCode(code);
  const matches = (actual: string) =>
    actual === expected ||
    (allowVariantFallback && actual === "xmrw5xring" && expected === "xmrw5");
  const canonical = getXiaomiDeviceCode(device, savedModel);
  if (canonical) return matches(canonical);
  return [device?.productDevice, device?.model, savedModel].some(
    model => !!model && matches(modelCode(model)),
  );
}

export function isPaidQuickApp(product: PaidProduct, variant?: PaidVariant): boolean {
  if (variant) return (resourceKind(variant) ?? resourceKind(product)) === "quickapp";
  return resourceKind(product) === "quickapp" || product.variants.some(v => resourceKind(v) === "quickapp");
}

export function variantMatchesVendor(v: PaidVariant, vendor: "xiaomi" | "vivo", product?: PaidProduct): boolean {
  if (isResourcePack(v) || (product && isResourcePack(product))) return vendor === "xiaomi" && (!v.vendor || v.vendor === vendor);
  if (v.vendor) return v.vendor === vendor;
  // 两家快应用都是 .rpk。缺品牌的旧快应用只兼容小米，表盘才按后缀推断。
  if (product ? isPaidQuickApp(product, v) : resourceKind(v) === "quickapp") return vendor === "xiaomi";
  const first = (v.packages?.[0]?.file_name || "").toLowerCase();
  if (first.endsWith(".rpk")) return vendor === "vivo";
  if (first.endsWith(".bin") || first.endsWith(".mwz")) return vendor === "xiaomi";
  return true;
}

export function selectPaidVariant(
  product: PaidProduct,
  screen: [number, number],
  vendor: "xiaomi" | "vivo",
  device: XiaomiDeviceInfo | null,
  savedModel?: string,
): PaidVariant | null {
  const codeFor = (v: PaidVariant) => resourceDeviceCode(v) ?? resourceDeviceCode(product);
  const candidates = product.variants.filter(v => {
    if (!variantMatchesVendor(v, vendor, product)) return false;
    const code = codeFor(v);
    if (vendor === "xiaomi" && code && !matchesXiaomiDeviceCode(device, code, true, savedModel)) return false;
    if (v.screen?.[0] === screen[0] && v.screen?.[1] === screen[1]) return true;
    // 只有已核对小米机型的规格才能省略屏幕，或兼容 S3/S4 的两种画布标法。
    if (vendor !== "xiaomi" || !code) return false;
    if (isPaidQuickApp(product, v) && !v.screen?.[0] && !v.screen?.[1]) return true;
    return equivalentS3S4Canvas(getXiaomiDeviceCode(device, savedModel), screen, v.screen);
  });
  const precise = candidates.filter(codeFor);
  return precise.find(v => v.screen?.[0] === screen[0]) ?? precise[0] ?? candidates[0] ?? null;
}

/** 首页、分类提示和卡片共用同一份设备匹配结果。每件作品最多计一次。 */
export function resolvePaidResources(
  products: PaidProduct[],
  connected: boolean,
  match: (p: PaidProduct) => { variant: PaidVariant | null; reason?: string | null },
) {
  const updates = { all: 0, watchface: 0, quickapp: 0 };
  const rows = products.map(p => {
    const { variant: v, reason: firmwareReason } = connected ? match(p) : { variant: null };
    const isNative = v ? isFirmwareBound(v) : isFirmwareBound(p) || p.variants.some(isFirmwareBound);
    const isApp = isNative || isPaidQuickApp(p, v ?? undefined);
    const category = isApp ? "quickapp" as const : "watchface" as const;
    const hasUpdate = !!v?.has_update && !firmwareReason;
    if (hasUpdate) {
      updates.all++;
      updates[category]++;
    }
    return { p, v, firmwareReason, isNative, category, hasUpdate };
  });
  return { rows, updates };
}

export function selectFirmwareVariant<T extends FirmwareResource>(
  resource: FirmwareResource,
  variants: readonly T[],
  device: XiaomiDeviceInfo | null,
  connected: boolean,
  vendor: "xiaomi" | "vivo",
  savedModel?: string,
): { variant: T | null; reason: string | null } {
  const codes = new Set([device?.model, device?.productDevice, savedModel].filter(
    (model): model is string => !!model?.trim(),
  ).map(modelCode));
  const matchesModel = (v: FirmwareResource) =>
    matchesXiaomiDeviceCode(device, resourceDeviceCode(v) ?? "", false, savedModel);
  const modelVariants = variants.filter(matchesModel);
  const declared = (v: FirmwareResource, forModel: boolean) => {
    const list = v.supported_firmwares;
    if (Array.isArray(list)) return list;
    if (!list) return [];
    return Object.entries(list)
      .filter(([code]) => !forModel || matchesXiaomiDeviceCode(device, code, false, savedModel))
      .flatMap(([, versions]) => versions);
  };
  const isCanopus =
    isCanopusModule(resource) ||
    (variants.length > 0 && variants.every(v => isCanopusModule(v)));
  const relevant = modelVariants.length ? modelVariants : variants;
  const extExactFirmwares = [
    ...(Array.isArray(resource.ext?.exactFirmwares) ? resource.ext.exactFirmwares : []),
    ...relevant.flatMap(v => (Array.isArray(v.ext?.exactFirmwares) ? v.ext.exactFirmwares : [])),
  ];
  const versions = [...new Set([
    ...relevant.flatMap(v => [v.firmware_version, ...declared(v, !!modelVariants.length)]),
    ...declared(resource, !!modelVariants.length),
    ...extExactFirmwares,
  ].filter((version): version is string => typeof version === "string" && !!version))];
  const suffix = versions.length ? `，该作品仅适配：${versions.join(" / ")}` : "";
  const blocked = (reason: string) => ({ variant: null, reason: reason + suffix });
  if (!connected || vendor !== "xiaomi") return blocked("请连接适配的小米设备");
  if (!device?.firmwareVersion) return blocked("尚未读到设备固件版本");
  if (!codes.size) return blocked("尚未读到设备型号");
  const currentCode = getXiaomiDeviceCode(device, savedModel);
  if (!currentCode) return blocked("暂不支持当前设备型号");
  const pack = isResourcePack(resource) || (variants.length > 0 && variants.every(isResourcePack));
  if (!isCanopus && !pack && !isNativeBinSupportedDevice(currentCode)) {
    return blocked("当前机型暂未开放原生应用安装");
  }

  const hits = (() => {
    if (pack) {
      // 资源包只采信设备行自身核验过的精确版本，不借用其他机型的兼容列表。
      return modelVariants.filter(v => isResourcePack(v) && v.firmware_version === device.firmwareVersion &&
        (!v.ext?.exactFirmwares?.length || v.ext.exactFirmwares.includes(device.firmwareVersion)));
    }
    if (!isCanopus) {
      return modelVariants.filter(
        v => !isResourcePack(v) && resourceKind(v) !== "canopus_module" && v.firmware_version === device.firmwareVersion,
      );
    }
    const canopusModelVariants = modelVariants.filter(isCanopusModule);
    const rExact = Array.isArray(resource.ext?.exactFirmwares)
      ? resource.ext.exactFirmwares.map(f => (typeof f === "string" ? f.trim() : "")).filter(Boolean)
      : [];
    const getOwnVariantConstraints = (v: T) => {
      const vExact = Array.isArray(v.ext?.exactFirmwares)
        ? v.ext.exactFirmwares.map(f => (typeof f === "string" ? f.trim() : "")).filter(Boolean)
        : [];
      const vFw =
        typeof v.firmware_version === "string" && v.firmware_version.trim()
          ? v.firmware_version.trim()
          : null;
      return { vExact, vFw, hasOwn: vExact.length > 0 || vFw !== null };
    };
    // 只要任一变体自身声明了精确固件约束，就不再用商品级并集 ext.exactFirmwares 覆盖或放宽单个变体的匹配范围
    const anyVariantHasOwnConstraint = canopusModelVariants.some(
      v => getOwnVariantConstraints(v).hasOwn,
    );
    const currentFw = device.firmwareVersion.trim();
    return canopusModelVariants.filter(v => {
      const { vExact, vFw } = getOwnVariantConstraints(v);
      if (vFw !== null) {
        // 实体变体自身绑定的 firmware_version 是精确目标，绝不被商品级 ext.exactFirmwares 放宽；
        // 若同时声明了 exactFirmwares，则按交集校验。
        return vFw === currentFw && (vExact.length === 0 || vExact.includes(vFw));
      }
      if (vExact.length > 0) {
        return vExact.includes(currentFw);
      }
      if (!anyVariantHasOwnConstraint) {
        return rExact.includes(currentFw);
      }
      return false;
    });
  })();
  if (hits.length === 1) return { variant: hits[0], reason: null };
  if (hits.length > 1) return blocked("当前设备和固件对应多个安装包");
  return blocked(modelVariants.length
    ? `当前固件 ${device.firmwareVersion} 暂不支持`
    : "该作品暂不支持当前设备型号");
}

export interface CanopusFirmwareMatchSummary {
  isCanopus: boolean;
  status: "matched" | "disconnected" | "mismatch" | "unsupported";
  badgeLabel: string;
  detail: string | null;
}

/** 计算 Canopus 模块在卡片/详情页展示的精确固件匹配状态 */
export function describeCanopusFirmwareStatus(
  resource: FirmwareResource,
  variants: readonly FirmwareResource[],
  device: XiaomiDeviceInfo | null,
  connected: boolean,
  vendor: "xiaomi" | "vivo",
  savedModel?: string,
): CanopusFirmwareMatchSummary {
  const isCanopus =
    isCanopusModule(resource) ||
    (variants.length > 0 && variants.every(v => isCanopusModule(v)));
  if (!isCanopus) {
    return { isCanopus: false, status: "unsupported", badgeLabel: "", detail: null };
  }
  if (!connected) {
    return {
      isCanopus: true,
      status: "disconnected",
      badgeLabel: "Canopus · 连接后校验固件",
      detail: "连接适配小米设备后将自动核对精确固件版本",
    };
  }
  if (vendor !== "xiaomi") {
    return {
      isCanopus: true,
      status: "unsupported",
      badgeLabel: "Canopus · 仅支持小米设备",
      detail: "Canopus 模块仅支持小米穿戴设备通道",
    };
  }
  const match = selectFirmwareVariant(resource, variants, device, connected, vendor, savedModel);
  if (match.variant && !match.reason) {
    return {
      isCanopus: true,
      status: "matched",
      badgeLabel: `Canopus · 已匹配固件 ${device?.firmwareVersion ?? ""}`.trim(),
      detail: `当前设备固件 ${device?.firmwareVersion ?? ""} 已通过精确匹配核验`,
    };
  }
  return {
    isCanopus: true,
    status: "mismatch",
    badgeLabel: "Canopus · 固件不匹配",
    detail: match.reason ?? "当前设备固件未在精确适配列表中",
  };
}
