import { isPaidMarketFace, resourceCreator } from "./firmwareResources";
import type { MarketFace } from "../tauri";
import { MARKET_ROTATE_MS } from "./constants";
import type { PaidProduct } from "./types";

let marketRotateState: { win: number; seed: number } | null = null;

export function marketAppBrief(desc?: string | null): string {
  const s = (desc || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const first = s.split(/[。！？!?]/)[0] || s;
  return first.length > 42 ? `${first.slice(0, 42)}…` : first;
}



export function marketTagOptions(faces: MarketFace[]): string[] {
  const counts = new Map<string, number>();
  for (const f of faces) {
    for (const t of visibleMarketTags(f)) counts.set(t, (counts.get(t) || 0) + 1);
  }
  // 前三颗固定：付费/免费是资源性质，照片表盘按用户要求紧跟其后
  const head = ["付费", "免费", "照片表盘"];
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
  face.source === "own" && !resourceCreator(face);

export const visibleMarketTags = (face: MarketFace) =>
  (face.tags || []).filter(tag => tag.trim() !== "会员尊享");

export function marketPriceLabel(face: MarketFace, memberTier: "top" | "basic" | null): string {
  if (!isPaidMarketFace(face)) return "免费";
  const price = (face.price || "").trim();
  const listPrice = (face.listPrice || "").trim();
  const useMemberPrice = isOwnMarketFace(face) && (memberTier === "top" || (memberTier === "basic" && !face.memberOnly));
  const displayPrice = useMemberPrice
    ? price || listPrice
    : listPrice || (!memberTier && face.listPrice === undefined ? price : "");
  return displayPrice === "0" ? "免费" : displayPrice ? `¥${displayPrice}` : "付费";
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
 * 加权确定性排序：新品、下载热度、人工置顶 + 每台设备固定的抖动。
 * 同一 seed 下顺序稳定；换窗口 seed 整体换一批，但权重高的更容易留在前排。
 */
export function weightedShuffleBySeed(arr: MarketFace[], seed: number): MarketFace[] {
  const nowSec = Date.now() / 1000;
  const scored = arr.map(f => {
    let newBoost = 0;
    if (typeof f.createdAt === "number" && f.createdAt > 0) {
      const ageDays = Math.max(0, (nowSec - f.createdAt) / 86400);
      if (ageDays < 14) newBoost = 3.0 * (1 - ageDays / 14);
    }
    const hotBoost = Math.min(1.6, Math.log10((f.downloads || 0) + 1) * 0.7);
    const pinBoost = typeof f.sortOrder === "number" && f.sortOrder < 0 ? 5.0 : 0;
    const jitter = mulberry32((seed ^ hashStr32(f.id)) >>> 0)() * 2.2;
    return { f, score: newBoost + hotBoost + pinBoost + jitter };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map(x => x.f);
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

/** 5:1 穿插：每放 5 个主推，插 1 个次推；任一方放完就把另一方剩余依次接上 */
export function interleaveRatio<T>(primary: T[], secondary: T[], ratio = 5): T[] {
  const out: T[] = [];
  let pi = 0;
  let si = 0;
  while (pi < primary.length || si < secondary.length) {
    for (let k = 0; k < ratio && pi < primary.length; k++) out.push(primary[pi++]);
    if (si < secondary.length) out.push(secondary[si++]);
  }
  return out;
}

/**
 * 集市排序：**自家付费优先，其次自家免费，最后第三方免费**。
 *
 * 用户要求（2026-11-13）：
 *   1. 自家付费表盘尽量多推、排在最前；
 *   2. 其次是自家做的免费表盘；
 *   3. 第三方免费表盘尽量往后靠。
 *
 * 默认推荐流（没选标签、没搜索）在分组基础上再叠推流权重：
 *   未购自家付费按 5:1 穿插自家免费，已购付费与第三方免费排在后面；
 *   新品 / 热度 / 人工置顶都参与加权，组内仍按窗口种子确定性排序。
 */
export function marketGroup(f: MarketFace): number {
  const isOwn = (f.source || "own") === "own";
  if (isOwn && isPaidMarketFace(f)) return 0;
  if (isOwn) return 1;
  return 2;
}

/**
 * 按标签 + 搜索词筛（空选 = 全部），再按推荐流 / 筛选流排序。
 * 多选标签按交集（AND）过滤：表盘必须同时包含所有已选标签。
 * 筛选在本地做，集市条目只有几十个。
 * 搜索匹配表盘名与标签（关键字），不分大小写。
 */
export function filterMarketFaces(
  faces: MarketFace[],
  selectedTags: string[],
  query = "",
  paidProducts: PaidProduct[] = []
): MarketFace[] {
  const q = query.trim().toLowerCase();
  const hit = faces.filter(f => {
    const tags = visibleMarketTags(f);
    if (!selectedTags.every(t => tags.includes(t))) return false;
    if (!q) return true;
    const hay = [f.name || "", ...tags].join(" ").toLowerCase();
    return hay.includes(q);
  });
  const seed = marketRotateSeed();

  // 默认推荐流：自家未购付费 + 自家免费（5:1 穿插），已购与第三方免费靠后
  if (selectedTags.length === 0 && !q) {
    const ownUnpaidPaid: MarketFace[] = [];
    const ownFree: MarketFace[] = [];
    const ownOwnedPaid: MarketFace[] = [];
    const extFree: MarketFace[] = [];
    for (const f of hit) {
      const isOwn = (f.source || "own") === "own";
      if (!isOwn) {
        extFree.push(f);
      } else if (isPaidMarketFace(f)) {
        if (findOwnedPaidForMarketFace(f, paidProducts)) ownOwnedPaid.push(f);
        else ownUnpaidPaid.push(f);
      } else {
        ownFree.push(f);
      }
    }
    return [
      ...interleaveRatio(
        weightedShuffleBySeed(ownUnpaidPaid, seed),
        weightedShuffleBySeed(ownFree, seed),
        5
      ),
      ...weightedShuffleBySeed(ownOwnedPaid, seed),
      ...weightedShuffleBySeed(extFree, seed)
    ];
  }

  // 有标签或搜索词：保留原来的三组结构，组内按推流权重排
  const groups: MarketFace[][] = [[], [], []];
  for (const f of hit) groups[marketGroup(f)].push(f);
  return groups.flatMap(g => weightedShuffleBySeed(g, seed));
}

/**
 * 界面能正常显示所需的最低 WebView 主版本。
 *
 * 2026-11-05 起产物整体降到 Chrome 83 打包（vite.config.ts 的 `PF_LEGACY_WEBVIEW`，默认开启）：
 * 逻辑赋值、`@layer`、逻辑属性简写、`100dvh` 都在构建期抹平了，所以门槛跟着从 111 降到 83。
 * 低于 83（Android 7~10 里那些从没更新过 WebView 的机器）仍然拦，那档没验过。
 */
