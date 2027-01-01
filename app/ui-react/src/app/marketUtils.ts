import { resourceProfile, resourcePurpose, resourceSearchText, type ResourcePurpose } from "./resourceProfile";
import { officialHardwareMatches } from "./resourceRequirements";
import { isCanopusModule, isFirmwareBound, isMarketQuickApp, isPaidMarketFace, paidMaintenanceNotice, resourceCreator, resourceKind } from "./firmwareResources";
import {
  evaluatePurePluginCompatibility,
  isPlaceholderPluginVariantId,
  isPurePluginDeliveryProduct,
  normalizeResourcePluginExt,
} from "../plugin";
import type { AppCtx } from "../App";
import type { MarketFace } from "../tauri";
import type { PaidDisplayProduct } from "./paidCache";
import type { PaidProduct, PaidVariant } from "./types";

export const ALL_MODULES = "全部 Canopus 模块";

export function paidPurpose(p: PaidProduct, v?: PaidVariant | null): ResourcePurpose {
  // 设备版本可覆盖主用途。离线时优先沿用作品资料，旧订单再看包类型。
  if (v && resourceProfile(v)) return resourcePurpose(v);
  if (resourceProfile(p)) return resourcePurpose(p);
  const typed = v && resourceKind(v) ? v : resourceKind(p) ? p : p.variants.find(resourceKind);
  return resourcePurpose(typed ?? p);
}

/** 固件受限的作品中，只有表盘原生应用可以操作载体表盘。 */
export function marketUsesDial(face: MarketFace): boolean {
  if (isCanopusModule(face) || face.restype === "canopus_module" ||
      resourceKind(face) === "resource_pack" || face.restype === "resource_pack") return false;
  return isFirmwareBound(face) || !isMarketQuickApp(face);
}

export function marketInstallLabel(face: MarketFace): string {
  if (isCanopusModule(face) || face.restype === "canopus_module") return "Canopus 模块";
  if (resourceKind(face) === "resource_pack" || face.restype === "resource_pack") return "资源包";
  if (isFirmwareBound(face) || face.restype === "native_bin") return "表盘原生应用";
  return isMarketQuickApp(face) ? "快应用" : "表盘";
}

export function filterAppCatalogue(
  rows: MarketFace[], purpose: ResourcePurpose, query: string, filter: string | null, vivo: boolean,
) {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  return rows.filter(face => {
    const label = marketInstallLabel(face);
    if (vivo && label !== "快应用") return false;
    const actual = resourcePurpose(face);
    if (filter === ALL_MODULES) {
      if (label !== "Canopus 模块") return false;
    } else {
      if (purpose !== actual && (!q || filter || purpose === "resource_pack")) return false;
      if (filter) {
        const tags = visibleMarketTags(face);
        const matches = ["快应用", "表盘原生应用", "Canopus 模块"].includes(filter)
          ? label === filter
          : tags.includes(filter) || (filter === "其他" && !tags.some(t => t === "工具" || t === "游戏"));
        if (!matches) return false;
      }
    }
    if (q && ![face.name, marketAuthorName(face), face.author, face.description,
        ...visibleMarketTags(face), label, resourceSearchText(face)]
        .some(s => s?.toLowerCase().includes(q))) return false;
    const id = face.paidProductId ? "paid:" + face.paidProductId : "free:" + face.id;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function marketAppBrief(desc?: string | null): string {
  return (desc ?? "").trim().split(/\r\n?|\n/, 1)[0].trim();
}

export function marketTagOptions(faces: MarketFace[]): string[] {
  const counts = new Map<string, number>();
  for (const f of faces) {
    for (const t of visibleMarketTags(f)) counts.set(t, (counts.get(t) || 0) + 1);
  }
  // 前三颗固定：付费/免费是资源性质，相册表盘按用户要求紧跟其后
  const head = ["付费", "免费", "相册表盘"];
  const rank = (t: string) => {
    const i = head.indexOf(t);
    return i < 0 ? head.length : i;
  };
  return [...counts.keys()].sort(
    (a, b) => rank(a) - rank(b) || (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b)
  );
}

export const isOwnMarketFace = (face: MarketFace) =>
  (!face.source || face.source === "own") && !resourceCreator(face);

export function marketAuthorName(face: MarketFace): string {
  const sourceAuthor = face.source === "ext"
    ? face.sourceLabel?.split(/[｜\u00B7]/)[0]?.trim()
    : undefined;
  return resourceCreator(face) || face.author?.trim() || sourceAuthor ||
    (isOwnMarketFace(face) ? "Hobjl" : "");
}

export { isAlbumFace } from "./photoTemplates";

const HIDDEN_MARKET_TAGS = new Set(["会员尊享"]);

export const visibleMarketTags = (face: MarketFace) =>
  (face.tags || []).filter(tag => !HIDDEN_MARKET_TAGS.has(tag.trim()));

type MarketPrice =
  | { kind: "free"; label: "免费" }
  | { kind: "member_free"; label: "会员免费" }
  | { kind: "member_discount"; price: string; listPrice?: string }
  | { kind: "paid"; price: string };

export function resolveMarketPrice(face: MarketFace, memberTier: "top" | "basic" | null): MarketPrice {
  if (!isPaidMarketFace(face)) return { kind: "free", label: "免费" };
  const price = (face.price || "").trim();
  const listPrice = (face.listPrice || "").trim();
  if (!isOwnMarketFace(face)) return { kind: "paid", price: listPrice || price };

  // 新列表按当前档位计算会员价，旧列表沿用服务端下发的标价。
  const hasMemberOnly = typeof face.memberOnly === "boolean";
  if ((memberTier === "top" && face.memberOnly === true) ||
      (memberTier !== null && !hasMemberOnly && price === "0")) {
    return { kind: "member_free", label: "会员免费" };
  }
  if (memberTier === "top" || (memberTier === "basic" && !face.memberOnly)) {
    const discountPrice = hasMemberOnly ? "1" : price || listPrice;
    const original = listPrice || (price !== discountPrice ? price : "");
    return {
      kind: "member_discount",
      price: discountPrice,
      listPrice: original && original !== discountPrice ? original : undefined,
    };
  }
  return { kind: "paid", price: listPrice || price };
}

export function marketPriceLabel(face: MarketFace, memberTier: "top" | "basic" | null): string {
  const info = resolveMarketPrice(face, memberTier);
  if ("label" in info) return info.label;
  return info.price ? `¥${info.price}` : "付费";
}

/**
 * 集市条目对应的已购资源：只有付费条目才匹配。
 * 新服务端带 paidProductId，直接按 product_id 对上；老服务端没有这个字段时按名称兜底
 *（卖家改过名前的老条目会对不上，宁可当没买过，也不误判成已解锁）。
 */
export function findOwnedPaidForMarketFace(
  face: MarketFace,
  paidProducts: PaidProduct[]
): PaidProduct | undefined {
  if (!isPaidMarketFace(face)) return undefined;
  const productId = (face.paidProductId || "").trim();
  if (productId) return paidProducts.find(p => p.product_id === productId);
  if (resourceCreator(face) || (face.source && face.source !== "own")) return undefined;
  const name = face.name.trim();
  return paidProducts.find(p => !resourceCreator(p) && !p.variants.some(resourceCreator) && p.name?.trim() === name);
}

// A new account or snapshot produces a new display array. Reuse its ID index
// across pages and searches without retaining previous accounts' snapshots.
const displayProductIds = new WeakMap<PaidDisplayProduct[], Set<string>>();

export function isMarketFaceOwned(face: MarketFace, products: PaidDisplayProduct[]): boolean {
  if (!isPaidMarketFace(face)) return false;
  const productId = (face.paidProductId || "").trim();
  if (productId) {
    let ids = displayProductIds.get(products);
    if (!ids) {
      ids = new Set(products.map(product => product.product_id));
      displayProductIds.set(products, ids);
    }
    return ids.has(productId);
  }
  if (resourceCreator(face) || (face.source && face.source !== "own")) return false;
  return products.some(product => !product.hasCreator && product.name.trim() === face.name.trim());
}

export function isMarketQuickAppInstalled(
  pkg: string | null | undefined,
  recorded: boolean,
  ctx: Pick<AppCtx, "quickApps" | "quickAppsLive">
) {
  return recorded && (!pkg || !ctx.quickAppsLive || ctx.quickApps.some(app => app.packageName === pkg));
}

/** 列表与详情共用授权和适配判断，避免把已购但不适配的资源再送去购买。 */
export function marketInstallState(face: MarketFace, ctx: Pick<AppCtx,
  "paidProducts" | "paidFirmwareMatch" | "marketFirmwareMatch" | "isDeviceConnected" |
  "matchPaidVariant" | "variantMatchesVendor" | "deviceVendor" | "marketMatchesDevice" |
  "marketNinePro" | "marketBlockedForDevice" | "xiaomiDeviceInfo" | "selectedDevice"
>) {
  const ownedPaid = findOwnedPaidForMarketFace(face, ctx.paidProducts);
  const isPurePluginPaid = isPurePluginDeliveryProduct(ownedPaid);
  const isPurePluginMarket =
    isPlaceholderPluginVariantId(face.variantId) &&
    Boolean(normalizeResourcePluginExt(face.ext ?? ownedPaid?.ext).pluginInstall);
  const isPurePlugin = isPurePluginPaid || isPurePluginMarket;
  const paidFirmware = ownedPaid && !isPurePluginPaid ? ctx.paidFirmwareMatch(ownedPaid) : null;
  const marketFirmware = !isPurePluginMarket ? ctx.marketFirmwareMatch(face) : null;
  const isCanopus =
    resourceKind(face) === "canopus_module" ||
    (!!ownedPaid && ownedPaid.variants.length > 0 && ownedPaid.variants.every(v => resourceKind(v) === "canopus_module"));
  const pureCompat = isPurePlugin
    ? evaluatePurePluginCompatibility(face.ext ?? ownedPaid?.ext, {
        isDeviceConnected: ctx.isDeviceConnected,
        vendor: ctx.deviceVendor(),
        xiaomiDeviceInfo: ctx.xiaomiDeviceInfo,
        xiaomiSavedModel: ctx.selectedDevice?.model,
      })
    : null;
  // 未连接设备时读不到机型与固件，不能提前把原生应用或 Canopus 模块判成「不支持」并置灰；
  // 让按钮保持可点，点安装后再拉起设备连接抽屉，连上后再按真实固件决定是否置灰。
  const rawFirmwareReason = isPurePlugin
    ? pureCompat?.reason ?? null
    : paidFirmware
      ? paidFirmware.reason
      : ownedPaid && marketFirmware
        ? marketFirmware.reason ?? "暂无当前固件的已购安装包"
        : marketFirmware?.reason;
  const hardwareOk = officialHardwareMatches(face.officialComponent, ctx.xiaomiDeviceInfo);
  const ownedVariant = paidFirmware
    ? (paidFirmware.variant ?? (!ctx.isDeviceConnected && ownedPaid ? (ownedPaid.variants[0] ?? null) : null))
    : (ownedPaid && !isPurePluginPaid
      ? (ctx.isDeviceConnected
          ? ctx.matchPaidVariant(ownedPaid).variant
          : ownedPaid.variants.find(v =>
              v.screen?.[0] === face.screen[0] && v.screen?.[1] === face.screen[1] &&
              ctx.variantMatchesVendor(v, ctx.deviceVendor(), ownedPaid)
            ) ?? null)
      : null);
  const firmwareReason = !ctx.isDeviceConnected ? null : ownedVariant?.maintenance ? paidMaintenanceNotice
    : !hardwareOk ? "当前硬件型号尚未验证" : rawFirmwareReason;
  const compatible = isPurePlugin
    ? (!ctx.isDeviceConnected ? true : Boolean(pureCompat?.compatible))
    : (paidFirmware || marketFirmware)
      ? (!ctx.isDeviceConnected ? true : !firmwareReason)
      : ctx.marketMatchesDevice(face);
  const blockedHere = (!!face.block9Pro && ctx.marketNinePro) || ctx.marketBlockedForDevice(face);
  return {
    ownedPaid,
    ownedVariant,
    isPurePluginPaid,
    marketFirmware,
    firmwareReason,
    compatible: compatible && (!ctx.isDeviceConnected || hardwareOk),
    blockedHere,
    isCanopus,
  };
}

export const hasMotionCover = (face: MarketFace) => !!(face.animationUrl || face.showcaseUrl);
