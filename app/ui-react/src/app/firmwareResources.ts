import type { FirmwareResource, MarketFace } from "../tauri";
import type { PaidProduct, PaidVariant } from "./types";
import { DEVICE_CODE_LABELS, modelCode, smallRoundCanvas, watchfaceBaseCode, xiaomiCodeFromSources } from "./xiaomiModels.ts";
export { modelCode, watchfaceBaseCode };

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

export const paidMaintenanceNotice = "该机型暂时维护中，购买权益不受影响。修复后即可安装。";

// 确认弹窗、选包页可能仍持有刷新前的行。只比对同一作品的同一机型包。
export function paidVariantPaused(products: PaidProduct[], productId: string, variant: PaidVariant | null) {
  if (!variant) return false;
  const latest = products.find(p => p.product_id === productId)?.variants.find(v => v.variant_id === variant.variant_id);
  return !!(variant.maintenance || latest?.maintenance);
}

// 包内编号用来判断设备兼容性。编号相同时，沿用当前设备、当前正式包的内容比对结果。
export function paidQuickAppStatus(hit: PaidVariant, latest: number | undefined, live?: { versionCode?: number }) {
  const code = live?.versionCode;
  const known = latest !== undefined && code !== undefined;
  // 同包名也可能来自试用或其他来源，不能据此认定装过正式版。
  const installed = hit.installed === true && !!live;
  const hasUpdate = !hit.maintenance && installed && known && (latest > code || (latest === code && hit.has_update === true));
  return {
    ...hit,
    installed,
    installed_version: installed ? (hit.installed_version || code?.toString() || null) : null,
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
  "xmb10nfc",
  "xmb10p",
  "xmb11",
  "xmb11nfc",
  "xmrw5",
  "xmrw5xring",
  "xmrw6",
]);

export const isNativeBinSupportedDevice = (code: string | null | undefined): boolean =>
  !!code && NATIVE_BIN_DEVICE_CODES.has(code);

export function matchesBlockedModel(blockModels: string | null | undefined, deviceCode: string | null | undefined): boolean {
  if (!blockModels || !deviceCode) return false;
  const actual = modelCode(deviceCode);
  const base = actual === "xmrw5xring" ? "xmrw5" : watchfaceBaseCode(actual);
  return blockModels
    .split(",")
    .map(s => s.trim())
    .filter(Boolean)
    .some(entry => {
      const target = modelCode(entry);
      return target === actual || (base !== null && target === base);
    });
}

/** 与服务端 model_blocked 一致，仅在认不出机型时保守检查同屏限制。 */
export function marketModelBlocked(
  face: Pick<MarketFace, "block9Pro" | "blockModels">, code: string | null,
  ninePro: boolean, screen: [number, number] | null,
): boolean {
  const actual = code && modelCode(code);
  const blocked = (model: string) => matchesBlockedModel(face.blockModels, model);
  if ((ninePro || actual === "xmb9p") && (face.block9Pro || blocked("xmb9p"))) return true;
  if (actual && blocked(actual)) return true;
  if (ninePro || actual === "vivo_gt2" || (actual && Object.prototype.hasOwnProperty.call(DEVICE_CODE_LABELS, actual))) return false;
  const shared = (screen?.[0] === 336 && screen[1] === 480) || (screen?.[0] === 432 && screen[1] === 514);
  return shared && (!!face.block9Pro || ["xmb9p", "xmrw5", "xmrw5xring"].some(blocked));
}

export function equivalentS3S4Canvas(
  code: string | null,
  current: [number, number],
  target: readonly (number | null)[],
): boolean {
  return smallRoundCanvas(code) &&
    current[0] === current[1] && target[0] === target[1] &&
    [464, 466].includes(current[0]) && [464, 466].includes(target[0] ?? 0);
}

export function getXiaomiDeviceCode(device: XiaomiDeviceInfo | null, savedModel?: string): string | null {
  return xiaomiCodeFromSources([device?.productDevice, device?.model], savedModel);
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
  return !!canonical && matches(canonical);
}

// 只用于选包，设备上报、插件硬件限制、模块和资源包均保留原始机型。
function bandPackageCode(code: string) {
  return code === "xmb10nfc" ? "xmb10" : code === "xmb11nfc" ? "xmb11" : code;
}

export function matchesResourceCode(
  actual: string | null, target: string | null, kind: string | null | undefined,
  compatible?: readonly string[] | null,
): boolean {
  if (!actual || !target) return false;
  const expected = modelCode(target);
  if (actual === expected) return true;
  const app = kind === "quickapp";
  const regular = app || kind === "watchface";
  if ((regular || kind === "native_bin") && bandPackageCode(actual) === bandPackageCode(expected)) return true;
  if (!regular) return false;
  if (actual === "xmrw5xring" && expected === "xmrw5") return true;
  if (!Array.isArray(compatible) || !compatible.includes(actual)) return false;
  return (expected === "xmws4" && watchfaceBaseCode(actual) === "xmws4") ||
    (expected === "xmws5" && (actual === "xmw5" || (app && actual === "xmws541")));
}

export function matchesResourceScreen(
  current: string | null, screen: [number, number], row: FirmwareResource & { screen: readonly (number | null)[] },
  code: string | null, kind: string | null | undefined,
): boolean {
  if (code && !matchesResourceCode(current, code, kind, row.compatible_devices)) return false;
  const [w, h] = row.screen;
  if (w === screen[0] && h === screen[1]) return true;
  if (!code && kind !== "watchface") return false;
  if (kind === "quickapp" && code) {
    if (!w && !h) return true;
    if (current === "xmws541" && modelCode(code) === "xmws5" && w === 480 && h === 480 &&
        screen[0] === screen[1] && [464, 466].includes(screen[0])) return true;
  }
  return equivalentS3S4Canvas(current, screen, row.screen);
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
  const current = vendor === "xiaomi" ? getXiaomiDeviceCode(device, savedModel) : null;
  const candidates = product.variants.filter(v => {
    if (!variantMatchesVendor(v, vendor, product)) return false;
    const code = codeFor(v);
    const kind = resourceKind(v) ?? resourceKind(product);
    if (vendor !== "xiaomi") return v.screen?.[0] === screen[0] && v.screen?.[1] === screen[1];
    return matchesResourceScreen(current, screen, v, code,
      isFirmwareBound(v) || isFirmwareBound(product) ? "firmware" : kind ?? "watchface");
  });
  const precise = candidates.filter(codeFor);
  const exact = precise.filter(v => modelCode(codeFor(v)!) === current);
  const best = exact.length ? exact : precise.length ? precise : candidates;
  return best.find(v => v.screen?.[0] === screen[0]) ?? best[0] ?? null;
}

/** 首页、分类提示和卡片共用同一份设备匹配结果。每件作品最多计一次。 */
export function resolvePaidResources(
  products: PaidProduct[],
  connected: boolean,
  match: (p: PaidProduct) => { variant: PaidVariant | null; reason?: string | null },
) {
  const updates = { all: 0, watchface: 0, quickapp: 0 };
  const rows = products.map(p => {
    // 先选中精确机型和固件，维护中的专用包不能回退到同屏通用包。
    const { variant: v, reason } = connected ? match(p) : { variant: null };
    const firmwareReason = v?.maintenance ? paidMaintenanceNotice : reason;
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
  // 固件绑定资源仅使用实时硬件信息；不能以名称或历史缓存代替本次连接的型号。
  const currentCode = xiaomiCodeFromSources([device?.model, device?.productDevice], null, true);
  const matchesModel = (v: FirmwareResource) => matchesResourceCode(currentCode, resourceDeviceCode(v),
    resourceKind(v) ?? resourceKind(resource));
  const modelVariants = variants.filter(matchesModel);
  const declared = (v: FirmwareResource, forModel: boolean) => {
    const list = v.supported_firmwares;
    if (Array.isArray(list)) return list;
    if (!list) return [];
    return Object.entries(list)
      .filter(([code]) => !forModel || matchesResourceCode(currentCode, code, resourceKind(v) ?? resourceKind(resource)))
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
      const native = modelVariants.filter(
        v => !isResourcePack(v) && resourceKind(v) !== "canopus_module" && v.firmware_version === device.firmwareVersion,
      );
      const exact = native.filter(v => modelCode(resourceDeviceCode(v) ?? "") === currentCode);
      return exact.length ? exact : native;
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
      badgeLabel: "Canopus　连接后校验固件",
      detail: "连接适配小米设备后将自动核对精确固件版本",
    };
  }
  if (vendor !== "xiaomi") {
    return {
      isCanopus: true,
      status: "unsupported",
      badgeLabel: "Canopus　仅支持小米设备",
      detail: "Canopus 模块仅支持小米穿戴设备通道",
    };
  }
  const match = selectFirmwareVariant(resource, variants, device, connected, vendor, savedModel);
  if (match.variant && !match.reason) {
    return {
      isCanopus: true,
      status: "matched",
      badgeLabel: `Canopus　已匹配固件 ${device?.firmwareVersion ?? ""}`.trim(),
      detail: `当前设备固件 ${device?.firmwareVersion ?? ""} 已通过精确匹配核验`,
    };
  }
  return {
    isCanopus: true,
    status: "mismatch",
    badgeLabel: "Canopus　固件不匹配",
    detail: match.reason ?? "当前设备固件未在精确适配列表中",
  };
}
