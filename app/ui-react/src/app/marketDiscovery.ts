import type { MarketFace, MarketHome, MarketOrder } from "../tauri";
import type { MarketPluginSummary } from "../plugin/types";
import { orderByIds } from "./marketOrder";
import { rankPages } from "./useMarketPager";
import { isPaidMarketFace } from "./firmwareResources";
import { hasMotionCover, marketAuthorName, marketInstallLabel, visibleMarketTags } from "./marketUtils";
import { resourcePurpose, resourceSearchText } from "./resourceProfile";

export { orderByIds };
export const recentLabel = "近期上新";
export const channels = ["featured", "watchface", "app", "ext_theme", "plugin"] as const;
export type MarketChannel = (typeof channels)[number];
export type Section = Exclude<MarketChannel, "featured">;
export const names = { featured: "精选", watchface: "表盘", app: "应用", ext_theme: "扩展美化", plugin: "插件" };
export type MarketSession = {
  query?: string;
  filter?: Record<string, string>;
  dimension?: number;
  chart?: Section;
  zone?: string;
  limit?: number;
  faceOrder?: { key: string; initialThrough: number };
  appOrder?: { key: string; initialThrough: number };
  extensionOrder?: { key: string; initialThrough: number };
};
export type MarketPage = {
  kind: "quick" | "categories" | "category" | "ranking" | "updates";
  title: string;
  channel: Section;
  code?: string;
  scrollKey: string;
  session: MarketSession;
};
export type Work = MarketFace | MarketPluginSummary;
export const isPlugin = (item: Work): item is MarketPluginSummary => "displayName" in item;
export const groups = {
  watchface: ["wf_style", "wf_feature"],
  app: ["app_category", "game_play"],
  ext_theme: ["ext_theme"],
  plugin: ["plugin_zone"],
} as const;
export const labels: Record<string, Record<string, string>> = {
  wf_style: {
    minimal_digit: "简约数字",
    business_dial: "商务指针",
    anime: "二次元",
    cute: "萌趣治愈",
    nature: "自然风景",
    guofeng: "国风雅韵",
    tech_retro: "科技复古",
    sport_data: "运动数据",
    art: "艺术设计",
    album: "相册定制",
  },
  wf_feature: {
    free: "全部免费",
    dynamic: "动态互动",
    multi_style: "一表多款",
    aod: "息屏常亮",
    liquid_glass: "液态玻璃",
  },
  app_category: {
    free: "全部免费",
    game: "游戏娱乐",
    tool: "实用工具",
    study: "学习教育",
    media: "影音阅读",
    life: "生活记录",
    native: "系统原生",
  },
  game_play: {
    action: "动作街机",
    puzzle: "益智消除",
    board: "棋牌桌游",
    sim_strategy: "模拟策略",
    story: "剧情文字",
  },
  ext_theme: { extension: "系统扩展", resource_pack: "图标美化" },
  plugin_zone: { game_aux: "游戏辅助", media_sync: "影音同步", tool_eff: "工具效率" },
};
const legacy: Record<string, string[]> = {
  tool: ["工具"],
  game: ["游戏"],
  study: ["学习", "教育"],
  album: ["相册", "照片"],
  dynamic: ["动态", "互动"],
  business_dial: ["商务", "指针"],
  minimal_digit: ["简约", "数字"],
  aod: ["AOD", "息屏"],
  anime: ["动漫"],
};
export function categories(channel: Section, home?: MarketHome | null, index?: number) {
  return groups[channel].flatMap((group, i) => {
    if (index != null && index !== i) return [];
    const remote = home?.taxonomy?.[group];
    return Object.entries(labels[group]).map(([code, fallback]) => ({
      code,
      label: Array.isArray(remote) ? remote.find((row) => row?.code === code)?.label || fallback : fallback,
    }));
  });
}
export function matches(item: Work, code?: string): boolean {
  if (!code || code === "recent") return true;
  if (isPlugin(item)) {
    if (code === "free") return true;
    if (item.pluginZones?.length) return item.pluginZones.includes(code);
    return code === (item.category === "game" ? "game_aux" : item.category === "theme" ? "media_sync" : "tool_eff");
  }
  if (code === "free" || code === "paid") return isPaidMarketFace(item) === (code === "paid");
  if (code === "dynamic" && hasMotionCover(item)) return true;
  if (code === "native") return item.restype === "native_bin";
  if (code === "extension" || code === "resource_pack") return resourcePurpose(item) === code;
  const key = labels.wf_style[code]
    ? "styles"
    : labels.wf_feature[code]
      ? "features"
      : labels.game_play[code]
        ? "gamePlays"
        : "appCategories";
  const assigned = item.categories?.[key];
  if (assigned?.length) return assigned.includes(code);
  const label = Object.values(labels).find((map) => map[code])?.[code];
  return visibleMarketTags(item).some((tag) => tag === label || legacy[code]?.includes(tag));
}
export function search(item: Work, query: string) {
  if (!query.trim()) return true;
  const fields = isPlugin(item)
    ? [item.displayName, item.authorAlias, item.summary, item.manifestName]
    : [
        item.name,
        marketAuthorName(item),
        item.author,
        item.description,
        resourceSearchText(item),
        ...visibleMarketTags(item),
        marketInstallLabel(item),
      ];
  return fields.join(" ").toLowerCase().includes(query.trim().toLowerCase());
}
const downloads = (x: Work) => x.downloads ?? 0;
const recent = (x: Work) => (isPlugin(x) ? x.updatedAt : x.createdAt) ?? 0;
const listedTime = (x: Work) => isPlugin(x) ? (x.updatedAt ?? 0) : (x.listedAt || x.createdAt || 0);
export function ranked(items: Work[], dim: number, _section: Section = "watchface", serverIds?: string[]) {
  const rows = items.filter(x => dim !== 1 || matches(x, "free"));
  if (serverIds?.length) return orderByIds(rows, serverIds);
  return rows.sort((a, b) =>
    (dim === 2 ? (b.surgeScore ?? 0) - (a.surgeScore ?? 0) : 0) ||
    downloads(b) - downloads(a) || recent(b) - recent(a) || a.id.localeCompare(b.id));
}

export function shelfItems(rows: MarketFace[], code: string, ids: string[] | undefined, count: number,
  uniqueCovers = false) {
  let ordered: MarketFace[];
  if (Array.isArray(ids)) {
    if (!ids.length) return [];
    const candidates = new Set(ids);
    ordered = orderByIds(rows.filter(x => candidates.has(x.id)), ids);
  } else {
    ordered = rows.filter(x => matches(x, code) && (code !== "dynamic" || uniqueCovers || hasMotionCover(x)));
  }
  if (!uniqueCovers) return ordered.slice(0, count);
  const covers = new Set<string>();
  return ordered.filter(x => x.coverUrl && !covers.has(x.coverUrl) && covers.add(x.coverUrl)).slice(0, count);
}

// 精选固定为付、付、免、付、免。同频道先预留所有正式位，再按栏目顺序补缺。
const featuredPaid = [true, true, false, true, false];
export function featuredShelves(rows: MarketFace[], codes: readonly string[], featured?: MarketOrder["featured"]) {
  const entries = codes.map(code => ({ code, ids: featured?.[code] }));
  const shelves = featuredShelfEntries(rows, entries);
  return Object.fromEntries(codes.map((code, i) => [code, shelves[i]]));
}

export function featuredShelfEntries(rows: MarketFace[], entries: readonly { code: string; ids?: string[] }[]) {
  const count = featuredPaid.length;
  const byId = new Map(rows.map(row => [row.id, row]));
  const used = new Set<string>();
  const shelves = entries.map(({ code, ids }) => {
    if (!Array.isArray(ids)) {
      const local = shelfItems(rows, code, undefined, rows.length);
      const backups = [...new Map(local.map(row => [row.id, row])).values()];
      return { slots: Array<MarketFace | undefined>(count).fill(undefined), backups, local: true };
    }
    const seen = new Set<string>();
    function take(id: string) {
      if (seen.has(id)) return;
      seen.add(id);
      return byId.get(id);
    }
    const slots = ids.slice(0, count).map(take);
    for (const item of slots) if (item) used.add(item.id);
    const backups = ids.slice(count, 12).map(take).filter((item): item is MarketFace => !!item);
    return { slots, backups, local: false };
  });

  return shelves.map(({ slots, backups, local }) => {
    // 每轮遍历所有缺口，避免先补的异价作品是后面缺口唯一的同价备选。
    function fill(reuse: boolean, samePrice: boolean) {
      slots.forEach((item, i) => {
        if (item) return;
        const j = backups.findIndex(row =>
          used.has(row.id) === reuse && (!samePrice || isPaidMarketFace(row) === featuredPaid[i]));
        if (j < 0) return;
        const [chosen] = backups.splice(j, 1);
        slots[i] = chosen;
        used.add(chosen.id);
      });
    }
    for (const reuse of [false, true]) {
      if (!local) fill(reuse, true);
      fill(reuse, false);
    }
    return slots.filter((item): item is MarketFace => !!item);
  });
}

export function featuredItems(rows: MarketFace[], code: string, ids?: string[]) {
  return featuredShelves(rows, [code], ids ? { [code]: ids } : undefined)[code];
}

function listingSort(code: string | undefined, session: MarketSession) {
  return session.filter?.sort || (code === "recent" ? "latest" : "hot");
}

export function filtered<T extends Work>(items: T[], code: string | undefined, session: MarketSession) {
  const f = session.filter ?? {};
  const result = items.filter(
    (x) =>
      matches(x, code) &&
      search(x, session.query ?? "") &&
      (!f.price || (f.price === "trial" ? !isPlugin(x) && x.hasTrial : matches(x, f.price))) &&
      (!f.form || (!isPlugin(x) && marketInstallLabel(x) === f.form)) &&
      matches(x, f.feature) &&
      matches(x, f.play) &&
      matches(x, f.type),
  );
  if (listingSort(code, session) === "latest") result.sort((a, b) => listedTime(b) - listedTime(a));
  if (f.sort === "downloads") result.sort((a, b) => downloads(b) - downloads(a));
  return result;
}

type Listing = {
  rows: MarketFace[];
  ids?: string[];
  order: NonNullable<MarketSession["faceOrder"]>;
  items: MarketFace[];
};

// 最新和下载量按全部已加载作品重排，综合热门的续页保持已有位置。
function listing(rows: MarketFace[], ids: string[] | undefined, code: string | undefined, session: MarketSession,
  device: string, apps: boolean, saved?: MarketSession["appOrder"], previous?: Listing | null): Listing {
  const key = JSON.stringify([device, code, session.query, session.filter]);
  const order = saved?.key === key ? saved : {
    key, initialThrough: rows.reduce((last, item) => Math.max(last, item.cataloguePage ?? 0), 0),
  };
  const prefix = previous?.order === order && previous.ids === ids &&
    previous.rows.length <= rows.length && previous.rows.every((row, i) => row === rows[i]) ? previous : null;
  if (prefix?.rows.length === rows.length) return prefix;
  const modules = session.filter?.type === "modules";
  const filters = modules ? { ...session, filter: { ...session.filter, type: "" } } : session;
  if (listingSort(code, session) !== "hot") {
    return { rows, ids, order, items: filtered(rows, code, filters) };
  }
  const added = rankPages(prefix ? rows.slice(prefix.rows.length) : rows, batch => {
    const hits = filtered(batch, code, filters);
    const sorted = session.query?.trim() ? hits : orderByIds(hits, ids);
    if (!apps || modules) return sorted;
    const isPack = (x: MarketFace) => resourcePurpose(x) === "resource_pack";
    return [...sorted.filter(isPack), ...sorted.filter(x => !isPack(x))];
  }, order.initialThrough);
  return { rows, ids, order, items: prefix ? prefix.items.concat(added) : added };
}

export function faceListing(rows: MarketFace[], ids: string[] | undefined, code: string | undefined,
  session: MarketSession, device: string, previous?: Listing | null) {
  return listing(rows, ids, code, session, device, false, session.faceOrder, previous);
}

export function appListing(rows: MarketFace[], ids: string[] | undefined, code: string | undefined,
  session: MarketSession, device: string, saved?: MarketSession["appOrder"], previous?: Listing | null) {
  return listing(rows, ids, code, session, device, true, saved, previous);
}

export function assetUrl(path?: string) {
  return path?.startsWith("/v1/") ? "https://api.hobjl-shop.top" + path : path;
}
