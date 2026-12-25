import { resourceProfile, resourcePurpose, resourceSearchText, type ResourcePurpose } from "./resourceProfile";
import { officialHardwareMatches } from "./resourceRequirements";
import { isCanopusModule, isFirmwareBound, isMarketQuickApp, isPaidMarketFace, resourceCreator, resourceKind, resourcePackage } from "./firmwareResources";
import {
  evaluatePurePluginCompatibility,
  isPlaceholderPluginVariantId,
  isPurePluginDeliveryProduct,
  normalizeResourcePluginExt,
} from "../plugin";
import type { AppCtx } from "../App";
import type { MarketFace } from "../tauri";
import { MARKET_ROTATE_MS } from "./constants";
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

let marketRotateState: { win: number; seed: number } | null = null;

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

/**
 * 集市预览图的最大高度（一排 3 个时按这个高度算自然宽度）。
 * 列宽放不下就等比缩，所以 336/432 这种宽画布不会撑出列。
 */

export const isOwnMarketFace = (face: MarketFace) =>
  (!face.source || face.source === "own") && !resourceCreator(face);

export function marketAuthorName(face: MarketFace): string {
  const sourceAuthor = face.source === "ext"
    ? face.sourceLabel?.split(/[｜\u00B7]/)[0]?.trim()
    : undefined;
  return resourceCreator(face) || face.author?.trim() || sourceAuthor ||
    (isOwnMarketFace(face) ? "Hobjl" : "");
}

export const isAwosWatchface = (face: MarketFace) =>
  face.paidProductId === "p_jgrf0i51hcyt" && isOwnMarketFace(face) && isPaidMarketFace(face);

export const isAlbumFace = (face: MarketFace) =>
  (face.source || "own") === "own" && !resourceCreator(face) &&
  face.tags?.some(tag => tag.includes("相册") || tag.includes("照片"));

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

export function isMarketFaceOwned(face: MarketFace, products: PaidDisplayProduct[]): boolean {
  if (!isPaidMarketFace(face)) return false;
  const productId = (face.paidProductId || "").trim();
  if (productId) return products.some(product => product.product_id === productId);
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
  const firmwareReason = !ctx.isDeviceConnected ? null : !hardwareOk ? "当前硬件型号尚未验证" : rawFirmwareReason;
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

export function marketDeviceSeed(): number {
  try {
    const key = "market_rotate_seed";
    let v = localStorage.getItem(key);
    if (!v) {
      v = String(Math.floor(Math.random() * 0xffffffff));
      localStorage.setItem(key, v);
    }
    return Number(v) >>> 0;
  } catch {
    return 0x9e3779b9;
  }
}

/** 读当前排序种子：渲染时只读，绝不在这里换批（否则用户盯着列表，跨过整点会自己跳一下） */
export function marketRotateSeed(): number {
  return marketRotateState ? marketRotateState.seed : marketRotateRefresh();
}

/** 换批的唯一入口：只在「进集市 / 刷新列表」时调，且同一窗口内不变 */
export function marketRotateRefresh(): number {
  const win = Math.floor(Date.now() / MARKET_ROTATE_MS);
  if (marketRotateState && marketRotateState.win === win) return marketRotateState.seed;
  const seed = (win ^ marketDeviceSeed()) >>> 0;
  marketRotateState = { win, seed };
  return seed;
}

/** mulberry32：极小、够用的确定性伪随机（同一 seed 得到同一串数） */
export function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32 位字符串哈希（FNV-1a）：同一 id 每次得到同一个数，给确定性洗牌当抖动种子 */
export function hashStr32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 集市快应用的随机排序（2026-12-11 用户要求：不能每次都是同一个写死的顺序）。
 *
 * - 付费组优先，每组内人工置顶（sortOrder < 0）按 sortOrder 排；
 * - 其余按「种子 ^ id 哈希」打分排序：分数只看自己的 id，
 *   同一个种子下静默刷新（列表增减几条）其余条目的相对顺序不变；
 * - 种子和表盘共用每小时轮换的时间窗。
 */
export function shuffleMarketApps(apps: MarketFace[], seed: number): MarketFace[] {
  const pinned = apps
    .filter(a => typeof a.sortOrder === "number" && a.sortOrder < 0)
    .sort((a, b) => (a.sortOrder as number) - (b.sortOrder as number));
  const rest = apps
    .filter(a => !(typeof a.sortOrder === "number" && a.sortOrder < 0))
    .map(a => ({ a, k: mulberry32((seed ^ hashStr32(a.id)) >>> 0)() }))
    .sort((x, y) => x.k - y.k)
    .map(x => x.a);
  return [...pinned, ...rest].sort((a, b) => Number(isPaidMarketFace(b)) - Number(isPaidMarketFace(a)));
}

const PAID_ROTATION = 0.35;
const FACE_FREE_ROTATION = 0.2;
const APP_FREE_ROTATION = 0.85;

const downloadCount = (face: MarketFace) => Math.max(0, face.downloads || 0);
const downloadBaseline = (face: MarketFace) => Math.log1p(downloadCount(face)) * 0.7;
const isPinned = (face: MarketFace) => (face.sortOrder ?? 0) < 0;

function newBoost(face: MarketFace, nowSec: number, max: number) {
  if (!face.createdAt || face.createdAt < 0) return 0;
  const ageDays = Math.max(0, (nowSec - face.createdAt) / 86400);
  return max * Math.max(0, 1 - ageDays / 14);
}

function marketHeat(nowSec: number) {
  return {
    paid: (face: MarketFace) => face.orderScore ?? newBoost(face, nowSec, 1.6),
    free: (face: MarketFace) => face.downloadScore ?? (downloadBaseline(face) + newBoost(face, nowSec, 0.8)),
  };
}

function rankByHeat(
  faces: MarketFace[],
  weight: (face: MarketFace) => number,
  seed: number,
  rotation = 0,
  honorPins = false,
): MarketFace[] {
  return faces.map(face => ({
    face,
    pin: honorPins && isPinned(face) ? 1 : 0,
    score: weight(face) + mulberry32((seed ^ hashStr32(face.id)) >>> 0)() * rotation,
  })).sort((a, b) => b.pin - a.pin || b.score - a.score || a.face.id.localeCompare(b.face.id))
    .map(({ face }) => face);
}

function popularFree(faces: MarketFace[], weight: (face: MarketFace) => number, limit: number) {
  // 5 分约相当于 10 次近期下载及对应的累计下载。
  const slots = Math.min(limit, 6);
  if (slots <= 0) return [];
  return rankByHeat(faces, weight, 0)
    .slice(0, Math.ceil(faces.length * 0.3))
    .filter(face => downloadCount(face) >= 50 || (face.downloadScore ?? 0) >= 5)
    .slice(0, slots);
}

function interleavePromoted(primary: MarketFace[], promoted: MarketFace[], ratio: number) {
  const result: MarketFace[] = [];
  for (const [index, face] of primary.entries()) {
    result.push(face);
    const next = promoted[Math.floor(index / ratio)];
    if ((index + 1) % ratio === 0 && next) result.push(next);
  }
  return result;
}

/**
 * 按标签 + 搜索词筛（空选 = 全部），再按推荐流 / 筛选流排序。
 * 多选标签按交集（AND）过滤：表盘必须同时包含所有已选标签。
 * 筛选在本地做，集市条目只有几十个。
 * 搜索匹配表盘名、作者名与标签（关键字），不分大小写。
 */
export function filterMarketFaces(
  faces: MarketFace[],
  selectedTags: string[],
  query = "",
  paidProducts: PaidDisplayProduct[] = []
): MarketFace[] {
  const q = query.trim().toLowerCase();
  const hit = faces.filter(f => {
    const tags = visibleMarketTags(f);
    if (!selectedTags.every(t => tags.includes(t))) return false;
    if (!q) return true;
    const hay = [f.name || "", ...tags].join(" ").toLowerCase();
    return hay.includes(q) || marketAuthorName(f).toLowerCase().includes(q);
  });
  const seed = marketRotateSeed();
  const recommend = selectedTags.length === 0 && !q;
  const heat = marketHeat(Date.now() / 1000);
  const awos: MarketFace[] = [];
  const ownPaid: MarketFace[] = [];
  const creatorPaid: MarketFace[] = [];
  const free: MarketFace[] = [];
  const owned: MarketFace[] = [];
  for (const face of hit) {
    if (!isPaidMarketFace(face)) free.push(face);
    else if (isMarketFaceOwned(face, paidProducts)) owned.push(face);
    else if (isAwosWatchface(face)) awos.push(face);
    else if (isOwnMarketFace(face)) ownPaid.push(face);
    else creatorPaid.push(face);
  }

  const paidHeat = (face: MarketFace) => face.orderScore ??
    (heat.paid(face) + downloadBaseline(face));
  const paidRotation = recommend ? PAID_ROTATION : 0;
  const lead = [...awos, ...rankByHeat(ownPaid, paidHeat, seed, paidRotation, recommend)];
  const promoted = recommend
    ? popularFree(free, heat.free, Math.floor((lead.length - 1) / 5))
    : [];
  const promotedIds = new Set(promoted.map(face => face.id));
  const remainingFree = rankByHeat(
    free.filter(face => !promotedIds.has(face.id)), heat.free, seed, recommend ? FACE_FREE_ROTATION : 0,
  );
  return [
    ...interleavePromoted(lead, promoted, 5),
    ...remainingFree.filter(isOwnMarketFace),
    ...rankByHeat(creatorPaid, paidHeat, seed, paidRotation),
    ...remainingFree.filter(face => !isOwnMarketFace(face)),
    ...rankByHeat(owned, paidHeat, seed),
  ];
}

export function rankMarketApps(apps: MarketFace[], {
  seed, ownedProducts, installedPkgs, search = "",
}: {
  seed: number;
  ownedProducts: PaidDisplayProduct[];
  installedPkgs: ReadonlySet<string> | null;
  search?: string;
}): MarketFace[] {
  const heat = marketHeat(Date.now() / 1000);
  const pinned: MarketFace[] = [];
  const ownPaid: MarketFace[] = [];
  const creatorPaid: MarketFace[] = [];
  const uninstalled: MarketFace[] = [];
  const owned: MarketFace[] = [];
  const installed: MarketFace[] = [];
  for (const app of apps) {
    if (isPinned(app)) pinned.push(app);
    else if (isMarketFaceOwned(app, ownedProducts)) owned.push(app);
    else if (isPaidMarketFace(app)) (isOwnMarketFace(app) ? ownPaid : creatorPaid).push(app);
    else {
      const pkg = marketInstallLabel(app) === "快应用" ? resourcePackage(app) : null;
      const isInstalled = pkg && installedPkgs ? installedPkgs.has(pkg) : !!app.installed;
      (isInstalled ? installed : uninstalled).push(app);
    }
  }
  const paid = [
    ...rankByHeat(ownPaid, heat.paid, seed, PAID_ROTATION),
    ...rankByHeat(creatorPaid, heat.paid, seed, PAID_ROTATION),
  ];
  const promoted = search.trim() ? [] : popularFree(uninstalled, heat.free, Math.floor(paid.length / 2));
  const promotedIds = new Set(promoted.map(app => app.id));
  return [
    ...pinned.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    ...interleavePromoted(paid, promoted, 2),
    ...rankByHeat(uninstalled.filter(app => !promotedIds.has(app.id)), heat.free, seed, APP_FREE_ROTATION),
    ...rankByHeat(owned, heat.paid, seed),
    ...rankByHeat(installed, heat.free, seed),
  ];
}

/**
 * 界面能正常显示所需的最低 WebView 主版本。
 *
 * 2026-11-05 起产物整体降到 Chrome 83 打包（vite.config.ts 的 `PF_LEGACY_WEBVIEW`，默认开启）：
 * 逻辑赋值、`@layer`、逻辑属性简写、`100dvh` 都在构建期抹平了，所以门槛跟着从 111 降到 83。
 * 低于 83（Android 7~10 里那些从没更新过 WebView 的机器）仍然拦，那档没验过。
 */
