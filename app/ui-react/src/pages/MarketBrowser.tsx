import { useSoftKeyboard } from "../hooks/useSoftKeyboard";
import { MarketSkeleton } from "./MarketSkeleton";
import { SelectionMarker } from "../components/SelectionMarker";
import { supportsMarketPlugin } from "../app/marketUpdates";
import { MarketUpdates } from "./MarketUpdates";
import type { MarketFace } from "../tauri";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowFatUp,
  ArrowsClockwise,
  CaretRight,
  MagnifyingGlass,
  SlidersHorizontal,
  Trophy,
  X,
} from "@phosphor-icons/react";
import { useAppCtx } from "../app/AppContext";
import { useMarketWindow } from "../app/useMarketWindow";
import { ALL_MODULES, filterAppCatalogue } from "../app/marketUtils";
import { catalogueHints, useFeaturedRefreshKey, useMarketOrder } from "../app/marketOrder";
import { resourcePurpose } from "../app/resourceProfile";
import {
  appListing,
  categories,
  channels,
  faceListing,
  filtered,
  isPlugin,
  labels,
  matches,
  shelfItems,
  names,
  recentLabel,
  search,
  type MarketPage,
  type MarketSession,
  type Section,
  type Work,
} from "../app/marketDiscovery";
import { BoundedScroll, EmptyState, LoadError } from "../components/PageElements";
import { PfPillButton, PfTextButton } from "../components/Button";
import { MarketShortcutIcon, type ShortcutCode } from "../components/MarketShortcutIcon";
import MarketFilterPopover from "../components/MarketFilterPopover";
import { CoverPlaybackVisible } from "../components/CollectionCover";
import { scrollBehavior } from "../hooks/usePageMotion";
import { PluginMarketTab, usePluginHosts } from "../plugin/PluginMarketTab";
import { useScrollMemory } from "../useScrollMemory";
import { AppRow, MarketFaceGrid, MarketThumbnail, PackGrid } from "./MarketCards";
import { Featured } from "./MarketFeatured";
import { Ranking } from "./MarketRanking";
import "./MarketBrowser.css";

function useCatalogue(visible: boolean) {
  const [nextTransitionAt, setNextTransitionAt] = useState<number | null>();
  const { slot, refreshKey } = useFeaturedRefreshKey(visible, nextTransitionAt);
  const ctx = useAppCtx();
  const {
    marketFaces,
    marketApps,
    marketOwnedProducts,
    marketPlugins,
    quickApps,
    quickAppsLive,
    appCatalogue,
    marketNinePro,
    marketDeviceCode,
    marketOrdering,
  } = ctx;
  const vivo = ctx.deviceVendor() === "vivo";
  const data = useMemo(() => {
    const allowed = (item: (typeof marketFaces)[number]) =>
      !ctx.marketBlockedForDevice(item) && !(marketNinePro && item.block9Pro);
    const watchface = [...new Map(marketFaces.filter(allowed).map((x) => [x.id, x])).values()];
    const apps = marketApps.filter(allowed);
    const list = (purpose: "app" | "extension" | "resource_pack") =>
      filterAppCatalogue(apps, purpose, "", null, vivo);
    const app = list("app");
    const ext_theme = vivo ? [] : [...list("extension"), ...list("resource_pack")];
    const modules = vivo ? [] : filterAppCatalogue(apps, "extension", "", ALL_MODULES, false);
    const showExt =
      !vivo &&
      !!(ext_theme.length || modules.length || appCatalogue.hasCanopusModules || appCatalogue.hasResourcePacks);
    const plugin = marketPlugins.items.filter(item => supportsMarketPlugin(item, {
      vivo, code: marketDeviceCode, info: ctx.xiaomiDeviceInfo, model: ctx.selectedDevice.model,
    }));
    return { watchface, app, ext_theme, plugin, modules, showExt };
  }, [
    marketFaces,
    marketApps,
    marketPlugins.items,
    appCatalogue,
    vivo,
    marketNinePro,
    marketDeviceCode,
    ctx.marketBlockedForDevice,
    ctx.xiaomiDeviceInfo,
    ctx.selectedDevice.model,
  ]);
  const hints = useMemo(() => {
    const apps = [...data.app, ...data.ext_theme];
    const installed = quickAppsLive ? quickApps : null;
    return {
      home: catalogueHints([...data.watchface, ...apps], marketOwnedProducts, installed),
      watchface: catalogueHints(data.watchface, marketOwnedProducts, null),
      app: catalogueHints(data.app, marketOwnedProducts, installed),
      ext_theme: catalogueHints(data.ext_theme, marketOwnedProducts, installed),
    };
  }, [data, marketOwnedProducts, quickAppsLive, quickApps]);
  const { ready, scope, discovery, faceSnapshot, appSnapshot } = marketOrdering;
  const home = useMarketOrder(scope, ready && discovery && (ctx.marketLoaded || ctx.marketAppsLoaded)
    ? { scene: "home_curation", ...hints.home } : null, JSON.stringify([faceSnapshot, appSnapshot]), refreshKey);
  useEffect(() => setNextTransitionAt(home.data?.nextTransitionAt), [home.data?.nextTransitionAt]);
  return useMemo(() => ({ ...data, hints, home: home.data, homeLoading: home.loading, slot }),
    [data, hints, home.data, home.loading, slot]);
}
export type Catalogue = ReturnType<typeof useCatalogue>;
export type Browse = (channel: Section, code: string, kind?: "quick" | "category", customTitle?: string) => void;
type Scroll = React.RefObject<HTMLDivElement | null>;
type Update = (patch: MarketSession) => void;
type ListProps = {
  data: Catalogue;
  section: Section;
  session: MarketSession;
  update: Update;
  scroll: Scroll;
  visible: boolean;
  page?: MarketPage;
};

const shortcuts: Partial<Record<Section, ShortcutCode[]>> = {
  watchface: ["free", "album", "dynamic", "minimal_digit", "more"],
  app: ["free", "game", "tool", "study", "more"],
  plugin: ["mine", "game_aux", "media_sync", "tool_eff"],
};

function useBrowse(): Browse {
  const ctx = useAppCtx();
  return (channel, code, kind = "quick", customTitle) => {
    ctx.closeMarketFilters();
    if (code === "mine") return ctx.openPluginManage();
    if (code === "more") return ctx.openMarketPage({ kind: "categories", channel, title: "更多分类" });
    const title = customTitle || (code === "recent" ? recentLabel
      : categories(channel, ctx.marketHome).find((x) => x.code === code)?.label);
    if (title) ctx.openMarketPage({ kind, channel, title, code });
  };
}

function useSession(session: MarketSession, scroll: Scroll) {
  const [, render] = useState(0);
  const { closeMarketFilters } = useAppCtx();
  return (patch: MarketSession) => {
    closeMarketFilters();
    Object.assign(session, patch);
    if (scroll.current) scroll.current.scrollTop = 0;
    render((n) => n + 1);
  };
}

function Status({ section, empty }: { section: Section; empty: boolean }) {
  const c = useAppCtx();
  const p = c.marketPlugins;
  if (section === "plugin") {
    if (p.marketState === "error" || p.marketState === "offline")
      return <LoadError message={p.marketError} onRetry={p.loadMarket} />;
    if (p.marketState === "kill_switched") return <EmptyState title="插件市场暂时关闭" />;
    if (empty && !p.items.length && p.loading) return <MarketSkeleton rows />;
    if (!p.items.length) return <EmptyState title="更多插件即将上线" />;
  } else {
    const face = section === "watchface";
    const error = face ? c.marketError : c.marketAppsError;
    if (error)
      return <LoadError message={error} onRetry={() => void (face ? c.loadMarket() : c.loadMarketApps())} />;
    const more = face ? c.facePager.more : c.appPager.more;
    const loading = face ? c.marketLoading : c.marketAppsLoading;
    if (empty && (more || loading)) return <MarketSkeleton rows={!face} />;
  }
  return empty ? <EmptyState title="没有找到相关作品" /> : null;
}

function Directory({ data, section, session, update }: ListProps) {
  const browse = useBrowse();
  const { marketHome } = useAppCtx();
  const dim = session.dimension ?? 0;
  const stack = useRef<HTMLSpanElement>(null);
  const [stackWidth, setStackWidth] = useState(() => Math.max(1, window.innerWidth * 0.3));
  const stackHeight = stackWidth / (section === "watchface" ? 1.32 : 1.95);
  useLayoutEffect(() => {
    const el = stack.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth) setStackWidth(el.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [section, dim, data[section], marketHome]);
  const entries = categories(section, marketHome, dim)
    .map((cat) => {
      const candidates = data[section].filter((x): x is MarketFace => !isPlugin(x) && matches(x, cat.code));
      const previews = shelfItems(candidates, cat.code, data.home?.categoryPreviews?.[section]?.[cat.code], 3, true);
      return { ...cat, works: candidates, previews };
    })
    .filter((row) => row.works.length);
  return (
    <>
      <nav className="library-tabs" aria-label="分类维度">
        {(section === "watchface" ? ["表盘风格", "玩法特色"] : ["全部类别", "游戏玩法"]).map((title, i) => (
          <button
            key={title}
            className="pf-press"
            aria-pressed={dim === i}
            onClick={() => update({ dimension: i })}
          >
            {title}
          </button>
        ))}
      </nav>
      {!!entries.length && <div className={"library-grid library-" + (section === "watchface" ? 1 : 2)} key={dim}>
        {entries.map(({ label, code, previews }, index) => (
          <button
            key={code}
            aria-label={label}
            className="library-card pf-card-border pf-press-card"
            onClick={() => browse(section, code, "category")}
          >
            <span className="library-label">
              {label}
              <CaretRight size={15} weight="fill" />
            </span>
            <span className="triptych" ref={!index ? stack : undefined} style={{ height: stackHeight }}>
              {previews.map((x, i) => {
                const size = stackHeight * (1 - i * 0.1);
                if (section === "watchface") return <MarketThumbnail key={x.id} face={x} height={size} />;
                // 对齐整像素，避免小图标在圆框边缘出现取整造成的黑点。
                const diameter = Math.round(size);
                return (
                  <span key={x.id} style={{ width: diameter, height: diameter }}>
                    <img className="pf-round-icon-image" src={x.coverUrl} alt="" draggable={false} />
                  </span>
                );
              })}
            </span>
          </button>
        ))}
      </div>}
      <Status section={section} empty={!entries.length} />
    </>
  );
}

function Filters({ options, title, count }: { options: ListProps; title: string; count: number }) {
  const { section, session, page, update, data, visible } = options;
  const ctx = useAppCtx();
  const anchor = useRef<HTMLDivElement>(null);
  const f = session.filter ?? {};
  const groups: [string, string, Record<string, string>][] = [];
  if (section !== "plugin" && page?.code !== "free")
    groups.push(["price", "获取方式", { free: "免费", paid: "付费", trial: "可试用" }]);
  if (section === "watchface" && !(page?.code && labels.wf_feature[page.code])) {
    const { free, ...features } = labels.wf_feature;
    groups.push(["feature", "特色", features]);
  }
  if (section === "app" && page?.code !== "native")
    groups.push(["form", "应用形态", { 快应用: "快应用", 表盘原生应用: "原生", "Canopus 模块": "模块" }]);
  if (page?.code === "game") groups.push(["play", "玩法", labels.game_play]);
  if (section === "ext_theme")
    groups.push(["type", "类型", { ...labels.ext_theme, ...(data.modules.length ? { modules: "全部模块" } : {}) }]);
  groups.push(["sort", "排序", page?.code === "recent"
    ? { "": "最新发布", hot: "综合热门", downloads: "最多下载" }
    : { "": "综合热门", latest: section === "plugin" ? "最近更新" : "最新发布", downloads: "最多下载" }]);
  const active = Object.values(f).filter(Boolean).length;
  const open = visible && ctx.marketTagMenu;
  return (
    <div className="market-filters" ref={anchor}>
      <h2>
        {title}
        <small>{count} 件</small>
      </h2>
      <button
        className="pf-press"
        aria-expanded={open}
        aria-label="筛选"
        onClick={() => ctx.setMarketTagMenu(!open)}
      >
        <SlidersHorizontal size={18} weight="fill" />
        筛选{active || ""}
      </button>
      {open && (
        <MarketFilterPopover anchor={anchor} label="筛选作品" compact onClose={ctx.closeMarketFilters}>
          <div className="market-options">
            {groups.map(([id, label, choices], i) => (
              <div key={id}>
                <div className="flex items-center justify-between">
                  <b>{label}</b>
                  {!i && <PfTextButton onClick={() => update({ filter: {} })}>重置</PfTextButton>}
                </div>
                <div role="group" aria-label={label}>
                  {Object.entries(id === "sort" ? choices : { "": "全部", ...choices }).map(([code, text]) => (
                    <button
                      className="pf-press"
                      key={code}
                      aria-pressed={(f[id] || "") === code}
                      onClick={() => update({ filter: { ...f, [id]: code } })}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </MarketFilterPopover>
      )}
    </div>
  );
}

function Results({
  items,
  section,
  session,
  scroll,
  visible,
  hosts,
}: Pick<ListProps, "section" | "session" | "scroll" | "visible"> & { items: Work[]; hosts?: Map<string, string> }) {
  const ctx = useAppCtx();
  const columns = ctx.marketColumns === 2 ? 2 : 3;
  const limit = useMarketWindow(items, visible, section === "watchface" ? columns : 1, scroll, session.limit);
  useLayoutEffect(() => {
    session.limit = Math.max(session.limit ?? 72, limit);
  }, [limit, session]);
  if (!items.length) return null;
  if (section === "watchface")
    return (
      <MarketFaceGrid
        columns={columns}
        faces={items.slice(0, limit).filter((x): x is MarketFace => !isPlugin(x))}
        ownedProducts={ctx.marketOwnedProducts}
        memberTier={ctx.memberTier}
        onOpenFace={ctx.openMarketFace}
      />
    );
  const paired = hosts ? items.filter((item) => hosts.has(item.id)) : [];
  const ordered = paired.length ? [...paired, ...items.filter((item) => !hosts?.has(item.id))] : items;
  const visibleItems = ordered.slice(0, limit);
  const content: React.ReactNode[] = [];
  for (let i = 0; i < visibleItems.length; i++) {
    const item = visibleItems[i];
    if (!isPlugin(item) && resourcePurpose(item) === "resource_pack") {
      const packs = [item];
      while (i + 1 < visibleItems.length) {
        const next = visibleItems[i + 1];
        if (isPlugin(next) || resourcePurpose(next) !== "resource_pack") break;
        packs.push(next);
        i++;
      }
      content.push(<PackGrid key={item.id} visiblePacks={packs} />);
    } else if (isPlugin(item)) {
      if (paired.length > 0 && i === paired.length) {
        content.push(
          <div key="more-plugins" className="market-filters more-plugins">
            <h2>更多插件<small>{items.length - paired.length} 件</small></h2>
          </div>,
        );
      }
      content.push(<PluginMarketTab key={item.id} item={item} host={hosts?.get(item.id)} />);
    } else {
      content.push(<AppRow key={item.id} app={item} />);
    }
  }
  return <div data-tab-list="">{content}</div>;
}

function useFaceListing(faces: MarketFace[], session: MarketSession, active: boolean, code?: string, ids?: string[]) {
  const ctx = useAppCtx();
  const previous = useRef<ReturnType<typeof faceListing> | null>(null);
  const result = useMemo(() => active
    ? faceListing(faces, ids, code, session, ctx.paidMarketKey, previous.current)
    : null, [active, faces, ids, ctx.paidMarketKey, code, session, session.query, session.filter]);
  useLayoutEffect(() => {
    previous.current = result;
    if (result) session.faceOrder = result.order;
  }, [session, result]);
  return result?.items;
}

function useAppListing(data: Catalogue, session: MarketSession, section: Section | null, code?: string, featured = false, ids?: string[]) {
  const { paidMarketKey } = useAppCtx();
  const previous = useRef<ReturnType<typeof appListing> | null>(null);
  const slot = section === "ext_theme" ? "extensionOrder" : "appOrder";
  const result = useMemo(() => {
    if (section !== "app" && section !== "ext_theme") return null;
    const mixed = section === "app" && !featured && !code && session.query?.trim() &&
      !Object.values(session.filter ?? {}).some(Boolean);
    const rows = session.filter?.type === "modules" ? data.modules
      : mixed ? [...data.app, ...data.ext_theme] : data[section];
    return appListing(rows, ids, code, session, paidMarketKey, session[slot], previous.current);
  }, [data, ids, session, section, code, featured, paidMarketKey, slot, session.query, session.filter]);
  useLayoutEffect(() => {
    previous.current = result;
    if (result) session[slot] = result.order;
  }, [session, slot, result]);
  return result?.items;
}

// 轮换时预取新顺序，已下滑的列表等回顶再换。不同设备、目录或筛选不沿用。
function useVisibleOrder({ visible, scroll, section, session }: ListProps, scope: object,
  snapshot: string | undefined, code: string | undefined, next: string[] | undefined, loading: boolean) {
  const key = JSON.stringify([section, snapshot, code, session.query, session.filter]);
  return useOrderAtTop(scroll, scope, key, next, loading, visible);
}

function useVisibleHome(data: Catalogue, scroll: Scroll | null) {
  const { scope, faceSnapshot, appSnapshot } = useAppCtx().marketOrdering;
  const key = JSON.stringify([faceSnapshot, appSnapshot]);
  return useOrderAtTop(scroll, scope, key, data.home);
}

function useOrderAtTop<T>(scroll: Scroll | null, scope: object, key: string, next: T, loading = false, visible = true) {
  const [shown, show] = useState({ scope, key, value: next });
  const same = shown.scope === scope && shown.key === key;
  useLayoutEffect(() => {
    if (!visible || (same && (shown.value === next || loading))) return;
    const el = scroll?.current;
    const apply = () => show({ scope, key, value: next });
    if (!same || shown.value == null || !el || el.scrollTop <= 1) return apply();
    const onScroll = () => { if (el.scrollTop <= 1) apply(); };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [scope, key, next, shown, same, loading, visible, scroll]);
  return same && scroll && shown.value != null ? shown.value : next;
}

function Listing(props: ListProps) {
  const { data, section, session, page } = props;
  const browse = useBrowse();
  const ctx = useAppCtx();
  const modules = session.filter?.type === "modules";
  const { scope, ready, discovery, faceSnapshot, appSnapshot } = ctx.marketOrdering;
  const isRecentPage = page?.code === "recent";
  const effectiveSort = session.filter?.sort || (isRecentPage ? "latest" : "hot");
  const code = isRecentPage ? undefined : session.filter?.feature || session.filter?.play || session.filter?.type || page?.code;
  const dynamicIds = section === "watchface" && code === "dynamic" ? data.home?.dynamicIds : undefined;
  const snapshot = section === "watchface" ? faceSnapshot : appSnapshot;
  const feed = useMarketOrder(scope, ready && discovery && props.visible && section !== "plugin" &&
    data[section].length && !session.query?.trim() && effectiveSort === "hot" && !modules && !dynamicIds?.length
    ? { scene: "feed", channel: section, code, ...data.hints[section] } : null,
    snapshot, data.slot);
  const next = feed.data?.ids ?? dynamicIds;
  const ids = useVisibleOrder(props, scope, snapshot, code, next, feed.loading);
  const faces = useFaceListing(data.watchface, session, section === "watchface", page?.code, ids);
  const apps = useAppListing(data, session, section, page?.code, false, ids);
  const items = faces ?? apps ?? filtered(data.plugin, page?.code, session);
  const group =
    section === "plugin" && !page && !session.query?.trim() && !Object.values(session.filter ?? {}).some(Boolean);
  const hosts = usePluginHosts(group);
  const count = group ? items.filter((x) => hosts.has(x.id)).length : 0;
  const title = count ? "已装应用配套" : page ? "全部作品" : modules ? "全部模块" : "全部" + names[section];
  return (
    <>
      {!page && shortcuts[section] && (
        <div className="market-shortcuts" role="group" aria-label={names[section] + "分区"}>
          {shortcuts[section].map((code) => (
            <button className="pf-press" key={code} onClick={() => browse(section, code)}>
              <span data-shortcut={code}>
                <MarketShortcutIcon code={code} />
              </span>
              {code === "free"
                ? "免费"
                : code === "more"
                  ? "更多分类"
                  : code === "mine"
                    ? "我的插件"
                    : categories(section).find((c) => c.code === code)?.label}
            </button>
          ))}
        </div>
      )}
      <Filters options={props} title={title} count={count || items.length} />
      {section === "plugin" && ctx.marketPlugins.listFailed && (
        <LoadError message="无法读取本机插件列表" onRetry={ctx.marketPlugins.loadInstalled} />
      )}
      <Status section={section} empty={!items.length} />
      <Results {...props} items={items} hosts={group ? hosts : undefined} />
    </>
  );
}

const RETURN_THRESHOLD = 388;

export function MarketMain({ visible, leaving, moving }: { visible: boolean; leaving: boolean; moving: boolean }) {
  const playback = visible && !moving;
  const ctx = useAppCtx();
  const { marketChannel: channel, tabMarketScroll: scroll, marketSessions, setMarketChannel, openMarketPage } = ctx;
  const data = useCatalogue(visible);
  const browse = useBrowse();
  const keyboard = useSoftKeyboard();
  const [raised, setRaised] = useState(false);
  const [compactSearch, setCompactSearch] = useState(true);
  const searchInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = searchInput.current;
    if (!input) return;
    const observer = new ResizeObserver(([entry]) => {
      setCompactSearch(entry.contentRect.width < 10 * parseFloat(getComputedStyle(input).fontSize));
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, []);
  const content = useRef<HTMLDivElement>(null);
  const hideReturn = !raised || ctx.marketTagMenu;
  useLayoutEffect(() => {
    const list = scroll.ref.current;
    const body = content.current;
    if (!visible || !list || !body) return;
    // 只比较内容与可用区，额外的回顶留白放在内容外，不参与下一轮判断。
    const measure = () => {
      const style = getComputedStyle(list);
      const available = list.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      list.toggleAttribute("data-long", body.offsetHeight - available > RETURN_THRESHOLD);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(body);
    return () => observer.disconnect();
  }, [visible, scroll.ref]);
  const tools = useRef<HTMLDivElement>(null);
  const lastLift = useRef(-1);
  const session = marketSessions.get(channel) ?? {};
  marketSessions.set(channel, session);
  const update = useSession(session, scroll.ref);
  const sync = (top: number) => {
    // Track the finger directly, with no timed animation to outlive a channel change.
    const lift = Math.min(1, Math.max(0, top / 36));
    if (tools.current && lift !== lastLift.current) {
      tools.current.style.setProperty("--market-lift", String(lift));
      lastLift.current = lift;
    }
    setRaised(top > RETURN_THRESHOLD);
  };
  useLayoutEffect(() => {
    if (!visible) return;
    // The parent restores this retained list after the child's layout effect.
    scroll.onRestoreRef.current = sync;
    return () => { scroll.onRestoreRef.current = null; };
  }, [visible, scroll.onRestoreRef]);
  useLayoutEffect(() => {
    if (
      channel === "ext_theme" &&
      !data.showExt &&
      (ctx.deviceVendor() === "vivo" || (ctx.marketAppsLoaded && !ctx.appPager.more && !ctx.marketAppsError))
    )
      setMarketChannel("app");
  }, [channel, data.showExt, ctx.marketAppsLoaded, ctx.appPager.more, ctx.marketAppsError]);
  const available = channels.filter((c) => c !== "ext_theme" || data.showExt);
  const query = session.query ?? "";
  const searching = channel === "featured" && !!query.trim();
  const home = useVisibleHome(data, visible && channel === "featured" && !searching ? scroll.ref : null);
  const faceHits = useFaceListing(data.watchface, session, searching);
  const appHits = useAppListing(data, session, searching ? "app" : null, undefined, true);
  const extHits = useAppListing(data, session, searching ? "ext_theme" : null, undefined, true);
  const hits =
    channel !== "featured" || !query.trim()
      ? []
      : available
          .filter((c) => c !== "featured")
          .map((section) => ({ section, items: section === "watchface" ? faceHits!
            : section === "app" ? appHits! : section === "ext_theme" ? extHits!
            : data.plugin.filter((x) => search(x, query)) }))
          .filter((row) => row.items.length);
  return (
    <CoverPlaybackVisible.Provider value={playback}>
      <div data-main-content={visible || undefined} className="market-tools pf-gutter" ref={tools} hidden={!visible && !leaving} inert={leaving} data-tab-exit={leaving || undefined}>
        <div>
          <MagnifyingGlass size={17} />
          <input
            aria-label="搜索作品、作者或标签"
            ref={searchInput}
            placeholder={compactSearch ? "搜索作品" : "搜索作品、作者或标签"}
            inputMode="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => update({ query: e.target.value })}
          />
          {query && (
            <button className="pf-press" aria-label="清空搜索" onClick={() => update({ query: "" })}>
              <X size={16} />
            </button>
          )}
        </div>
        <PfPillButton
          variant="secondary"
          onClick={() =>
            openMarketPage({
              kind: "ranking",
              title: "排行榜",
              channel: channel === "featured" ? "watchface" : channel,
            })
          }
        >
          <Trophy size={19} weight="fill" />
          排行
        </PfPillButton>
      </div>
      <div
        data-pf-market=""
        style={visible && keyboard !== null ? { marginBottom: keyboard } : undefined}
        data-paid-display={ctx.paidSnapshotStatus}
        data-channel={channel}
        ref={scroll.ref}
        hidden={!visible && !leaving}
        inert={leaving}
        data-tab-exit={leaving || undefined}
        data-rb="y"
        data-rb-always="1"
        data-main-content={visible || undefined}
        data-rb-tab={visible && ctx.currentStep === "main" ? "1" : undefined}
        className="market-browser market-main pf-state-layout flex-1 overflow-y-auto no-scrollbar pf-gutter"
        onScroll={(e) => {
          scroll.onScroll(e);
          if (visible) sync(e.currentTarget.scrollTop);
        }}
      >
        <div ref={content} className="pf-state-layout flex-auto">
          <nav className="market-channels" aria-label="集市频道">
            {available.map((c) => (
              <button
                key={c}
                data-section={c}
                className="pf-press"
                aria-pressed={channel === c}
                onClick={() => {
                  ctx.closeMarketFilters();
                  if (channel === c) scroll.ref.current?.scrollTo({ top: 0, behavior: scrollBehavior() });
                  else setMarketChannel(c);
                }}
              >
                {names[c]}
              </button>
            ))}
            <SelectionMarker selected={channel} options={available} underline />
          </nav>
          {ctx.marketUpdates.length > 0 && (
            <button
              type="button"
              className="market-update-link pf-card-border pf-press"
              onClick={() => openMarketPage({
                kind: "updates", title: "可更新资源", channel: channel === "featured" ? "watchface" : channel,
              })}
            >
              <ArrowsClockwise size={19} weight="bold" aria-hidden />
              <span>有 <strong className="tabular-nums">{ctx.marketUpdates.length}</strong> 个资源可更新</span>
              <span className="ml-auto flex items-center gap-1 pf-fs-13 text-[var(--pf-muted)]">查看<CaretRight size={14} weight="bold" aria-hidden /></span>
            </button>
          )}
          {channel === "featured" ? (
            query.trim() ? (
              hits.length ? (
                hits.map(({ section, items }) => (
                  <section className="market-results" key={section}>
                    <h2>{names[section]}</h2>
                    <Results
                      section={section}
                      visible={visible}
                      items={items}
                      scroll={scroll.ref}
                      session={session}
                    />
                  </section>
                ))
              ) : (
                <Status section="watchface" empty />
              )
            ) : (
              <Featured data={{ ...data, home }} browse={browse} visible={playback} />
            )
          ) : (
            <Listing
              key={channel}
              section={channel}
              visible={visible}
              data={data}
              update={update}
              session={session}
              scroll={scroll.ref}
            />
          )}
        </div>
      </div>
      {visible && !ctx.toast && (
        <button
          className="market-return"
          aria-label="回到顶部"
          aria-hidden={hideReturn}
          disabled={hideReturn}
          onClick={() => scroll.ref.current?.scrollTo({ top: 0, behavior: scrollBehavior() })}
        >
          <ArrowFatUp size={22} weight="fill" />
        </button>
      )}
    </CoverPlaybackVisible.Provider>
  );
}

export function MarketSecondary({ page }: { page: MarketPage }) {
  const data = useCatalogue(true);
  const { marketUpdates, updatesStatus, routeMotion } = useAppCtx();
  const scroll = useScrollMemory(page.scrollKey, {
    active: true,
    retained: true,
    itemCount: page.kind === "updates" ? marketUpdates.length : data[page.channel].length,
  });
  const update = useSession(page.session, scroll.ref);
  const props = {
    page,
    data,
    section: page.channel,
    session: page.session,
    scroll: scroll.ref,
    update,
    visible: true,
  };
  return (
    <CoverPlaybackVisible.Provider value={!routeMotion.slide}>
      <BoundedScroll
        {...scroll}
        data-rb-tab="1"
        data-pf-market-sub={page.kind}
        data-rb-always="1"
        className="market-browser pf-state-layout flex-1 no-scrollbar pf-gutter subpage-top pb-12"
      >
        {page.kind === "updates" ? (
          <MarketUpdates rows={marketUpdates} status={updatesStatus} />
        ) : page.kind === "categories" ? (
          <Directory {...props} />
        ) : page.kind === "ranking" ? (
          <Ranking {...props} />
        ) : (
          <Listing {...props} />
        )}
      </BoundedScroll>
    </CoverPlaybackVisible.Provider>
  );
}
