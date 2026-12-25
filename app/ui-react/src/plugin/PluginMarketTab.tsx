import { installPluginPackage } from "./usePluginInstallSheet";
/** 一级页优先展示最近使用的插件，本地导入统一放在「我的插件」。 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  CaretDown,
  CaretRight,
  MagnifyingGlass,
  PuzzlePiece,
  X,
} from "@phosphor-icons/react";
import { PfButton, PfListActions } from "../components/Button";
import MarketFilterPopover from "../components/MarketFilterPopover";
import { EmptyState, LoadError, LoadingState } from "../components/PageElements";
import { hasTauri } from "../tauri";
import {
  fetchInstalledPlugins,
  subscribePluginListChanged,
} from "./frontbridge";
import {
  getPluginSyncState,
  subscribePluginSyncState,
  syncPluginUpdatesAndKillSwitch,
} from "./killSwitchSync";
import { fetchMarketPlugins } from "./pluginMarketApi";
import {
  cacheMarketPluginSummaries,
  downloadAndInstallMarketPlugin,
  findInstalledPluginForMarket,
  findMarketSummaryForInstalled,
  findUpdateEntryForPlugin,
  getRecentPluginUsageVersion,
  isMarketVersionNewer,
  listCachedMarketSummaries,
  PLUGIN_CATEGORIES,
  pluginCategoryLabel,
  PluginIconFrame,
  pluginDetails,
  recordPluginLastUsed,
  sortPluginsByRecentUsage,
  subscribeRecentPluginUsage,
} from "./pluginUiHelpers";
import type { InstalledPluginInfo, MarketPluginSummary } from "./types";

export interface PluginMarketTabProps {
  bottomInset: number;
  onOpenManage: () => void;
  onOpenPluginDetail: (pluginId: string) => void;
  onOpenPluginRun: (pluginId: string) => void;
  onToast?: (msg: string, kind?: "success" | "info" | "error") => void;
  /** 点击发现列表插件卡片时打开统一全屏详情（marketId 为市场 ID，已装时同时附带本机 localId） */
  onOpenMarketDetail?: (marketId: string, localId?: string) => void;
}

export function PluginMarketTab({
  bottomInset,
  onOpenManage,
  onOpenPluginDetail,
  onOpenPluginRun,
  onToast,
  onOpenMarketDetail,
}: PluginMarketTabProps) {
  const syncState = useSyncExternalStore(
    subscribePluginSyncState,
    getPluginSyncState,
    getPluginSyncState,
  );
  const recentUsageVersion = useSyncExternalStore(
    subscribeRecentPluginUsage,
    getRecentPluginUsageVersion,
    getRecentPluginUsageVersion,
  );

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [catMenuOpen, setCatMenuOpen] = useState(false);
  const filterAnchorRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<MarketPluginSummary[]>([]);
  const [marketState, setMarketState] = useState<
    "idle" | "ok" | "not_deployed" | "offline" | "error" | "kill_switched"
  >("idle");

  const [installed, setInstalled] = useState<InstalledPluginInfo[]>([]);
  const [busyMarketId, setBusyMarketId] = useState<string | null>(null);

  const loadInstalled = useCallback(async () => {
    if (!hasTauri) return;
    try {
      const list = await fetchInstalledPlugins();
      setInstalled(list);
    } catch {
      /* 忽略 */
    }
  }, []);

  const marketRequest = useRef(0);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const loadMarket = useCallback(
    async (page = 1) => {
      const seq = ++marketRequest.current;
      setLoading(true);
      const res = await fetchMarketPlugins({
        q: query,
        category,
        page,
        pageSize: 30,
      });
      if (seq !== marketRequest.current) return;
      if (res.status === "ok") {
        setItems(prev => page === 1 ? res.data.items : [...prev, ...res.data.items.filter(row => !prev.some(p => p.id === row.id))]);
        setNextPage(res.data.items.length && page * res.data.pageSize < res.data.total ? page + 1 : null);
        cacheMarketPluginSummaries(res.data.items);
        // 优先准备首屏，避免一次为整页插件发请求。
        if (page === 1) res.data.items.slice(0, 3).forEach(item => pluginDetails.preload(item.id));
        setMarketState("ok");
      } else if (page > 1) {
        onToast?.("加载失败，请重试", "error");
      } else {
        setItems([]);
        setMarketState(res.status);
      }
      setLoading(false);
    },
    [query, category, onToast],
  );

  useEffect(() => {
    void loadInstalled();
    const unsub = subscribePluginListChanged(() => {
      void loadInstalled();
    });
    return unsub;
  }, [loadInstalled]);

  // 静默同步更新与风控规则（离线时自动沿用本地缓存，不影响已装使用）
  useEffect(() => {
    if (installed.length === 0) return;
    if (syncState.lastSyncedAt === null && !syncState.syncing) {
      void syncPluginUpdatesAndKillSwitch({ installed });
    }
  }, [installed, syncState.lastSyncedAt, syncState.syncing]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMarket();
    }, query ? 180 : 0);
    return () => { ++marketRequest.current; window.clearTimeout(timer); };
  }, [loadMarket, query]);

  const recentInstalled = useMemo(() => {
    void recentUsageVersion;
    return sortPluginsByRecentUsage(installed).slice(0, 3);
  }, [installed, recentUsageVersion]);

  const handleOpenRun = useCallback(
    (pluginId: string) => {
      recordPluginLastUsed(pluginId);
      onOpenPluginRun(pluginId);
    },
    [onOpenPluginRun],
  );

  const handleOpenMarketCard = useCallback(
    (item: MarketPluginSummary, localMatch?: InstalledPluginInfo) => {
      if (onOpenMarketDetail) {
        onOpenMarketDetail(item.id, localMatch?.pluginId);
        return;
      }
      if (localMatch) {
        onOpenPluginDetail(localMatch.pluginId);
        return;
      }
      onOpenPluginDetail(item.id);
    },
    [onOpenMarketDetail, onOpenPluginDetail],
  );

  const handleUpdateMarketPlugin = async (item: MarketPluginSummary) => {
    if (busyMarketId) return;
    setBusyMarketId(item.id);
    try {
      const res = await installPluginPackage(item.displayName, onStage =>
        downloadAndInstallMarketPlugin({ marketId: item.id, onStage }));
      if (res?.ok) {
        await loadInstalled();
      }
    } finally {
      setBusyMarketId(null);
    }
  };

  const hasActiveFilter = query.trim().length > 0 || category !== "all";
  const activeCategoryLabel = pluginCategoryLabel(category);

  const discovery = hasActiveFilter ? items : items.filter(item => {
    const local = findInstalledPluginForMarket(recentInstalled, item);
    return !local || isMarketVersionNewer(item.version, local.version);
  });

  const canBrowse = marketState === "ok" && (items.length > 0 || hasActiveFilter);
  const comingSoon = marketState === "not_deployed" ||
    (marketState === "ok" && !items.length && !hasActiveFilter);

  const unavailable = comingSoon || marketState === "kill_switched";
  return (
      <div className="flex flex-col flex-auto gap-4" style={{ paddingBottom: bottomInset + (unavailable ? 0 : 20) }}>
        {/* 顶部白卡：我的插件（最近用过的最多 3 个，未装隐藏） */}
        {installed.length > 0 && (
          <section aria-label="我的插件">
            <div className="flex items-center justify-between gap-2 px-2 mb-2">
              <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">我的插件</h2>
              <button
                type="button"
                onClick={onOpenManage}
                className="inline-flex items-center gap-0.5 min-h-11 -my-1 px-1 -mr-1 pf-fs-14 font-medium text-[var(--pf-primary)] pf-press cursor-pointer"
              >
                <span>管理</span>
                <CaretRight className="size-3.5" weight="bold" />
              </button>
            </div>

            <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 divide-y divide-[var(--pf-bd-5)]">
              {recentInstalled.map((plugin) => {
                const marketMatch = findMarketSummaryForInstalled(
                  items.length > 0 ? items : listCachedMarketSummaries(),
                  plugin,
                );
                const localKsHit = syncState.hits.find((h) => h.pluginId === plugin.pluginId);
                const isBlocked =
                  plugin.blocked || (!syncState.rustSupported && Boolean(localKsHit));
                const updateEntry = findUpdateEntryForPlugin(syncState.updates, plugin);
                const statusNote = isBlocked
                  ? "已安全停用"
                  : !plugin.enabled
                    ? "已停用"
                    : updateEntry
                        ? `可更新至 v${updateEntry.version}`
                        : `版本 ${plugin.version}`;

                return (
                  <div
                    key={plugin.pluginId}
                    className="relative flex items-center gap-3 py-4"
                  >
                    <PluginIconFrame
                      src={plugin.iconUrl || marketMatch?.iconUrl}
                      size={48}
                    />
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onPointerDown={() => pluginDetails.preload(marketMatch?.id)}
                        onClick={() => marketMatch ? handleOpenMarketCard(marketMatch, plugin) : onOpenPluginDetail(plugin.pluginId)}
                        className="block max-w-full text-left pf-fs-16 font-semibold text-[var(--pf-ink)] truncate after:absolute after:inset-0 cursor-pointer"
                      >
                        {plugin.name}
                      </button>
                      <p
                        className={`pf-note mt-0.5 truncate ${
                          isBlocked
                            ? "text-[var(--pf-danger)]"
                            : updateEntry
                              ? "text-[var(--pf-amber)]"
                              : ""
                        }`}
                      >
                        {statusNote}
                      </p>
                    </div>

                    <PfListActions
                      className="relative z-10"
                      name={plugin.name}
                      label="打开"
                      variant="primary-soft"
                      disabled={!plugin.enabled || isBlocked}
                      onAction={(e) => {
                        e.stopPropagation();
                        handleOpenRun(plugin.pluginId);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 发现插件：搜索 + 分类筛选 + 仿集市快应用列表（无大轮播、不堆技术词） */}
        <section aria-label="发现插件" className="flex flex-col flex-auto">
          <div className="flex min-h-9 items-center justify-between gap-2 px-2 mb-2">
            <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">发现插件</h2>
            {installed.length === 0 && (
              <button
                type="button"
                onClick={onOpenManage}
                className="inline-flex items-center gap-0.5 min-h-11 -my-1 px-1 -mr-1 pf-fs-14 font-medium text-[var(--pf-primary)] pf-press cursor-pointer"
              >
                <span>我的插件</span>
                <CaretRight className="size-3.5" weight="bold" />
              </button>
            )}
          </div>

          {/* 搜索框 + 分类胶囊（对齐集市快应用） */}
          {(canBrowse || hasActiveFilter) && <div ref={filterAnchorRef} className="relative z-30 flex items-center gap-2 mb-2 shrink-0">
            <div className="relative flex-1 min-w-0">
              <MagnifyingGlass className="w-4 h-4 text-[var(--pf-muted)] stroke-[2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="搜索插件"
                placeholder="搜索插件"
                inputMode="search"
                enterKeyHint="search"
                className="w-full h-11 pl-9 pr-11 rounded-full bg-[var(--pf-control-bg)] border border-[var(--pf-control-bd)] pf-fs-14 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-muted)] outline-none"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="清空搜索"
                  className="absolute right-0 top-1/2 -translate-y-1/2 size-11 rounded-full flex items-center justify-center text-[var(--pf-muted)] pf-press cursor-pointer"
                >
                  <X className="w-3 h-3 stroke-[2.4]" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setCatMenuOpen((v) => !v)}
              aria-haspopup="dialog"
              aria-expanded={catMenuOpen}
              aria-controls={catMenuOpen ? "market-filter-panel" : undefined}
              className={`shrink-0 max-w-[36%] min-w-0 h-11 px-3 rounded-full border flex items-center justify-center gap-1.5 pf-fs-13 font-medium tracking-tight pf-press cursor-pointer ${
                category !== "all"
                  ? "border-[var(--pf-primary-25)] bg-[var(--pf-primary-5)] text-[var(--pf-primary)]"
                  : "border-[var(--pf-control-bd)] bg-[var(--pf-control-bg)] text-[var(--pf-ink)]"
              }`}
            >
              <span className="truncate">{activeCategoryLabel}</span>
              <CaretDown
                className={`w-3.5 h-3.5 stroke-[2] shrink-0 transition-transform duration-200 ${
                  category !== "all" ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"
                } ${catMenuOpen ? "rotate-180" : ""}`}
              />
            </button>

            {catMenuOpen && (
              <MarketFilterPopover
                anchor={filterAnchorRef}
                label="筛选插件分类"
                compact
                onClose={() => setCatMenuOpen(false)}
              >
                <div className="flex flex-wrap items-center gap-1.5 max-h-64 overflow-y-auto">
                  {PLUGIN_CATEGORIES.map((cat) => {
                    const active = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setCategory(cat.id);
                          setCatMenuOpen(false);
                        }}
                        className={`min-h-8 min-w-16 py-1 max-w-full [overflow-wrap:anywhere] px-3 rounded-full pf-fs-14 font-medium pf-press cursor-pointer ${
                          active
                            ? "bg-[var(--pf-primary-solid)] text-white"
                            : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </MarketFilterPopover>
            )}
          </div>}

          {/* 列表区域：仿集市快应用，未安装直接整卡点进详情不放重复按钮 */}
          {marketState === "idle" || (loading && items.length === 0) ? (
            <LoadingState label="正在加载…" />
          ) : marketState === "ok" && items.length > 0 ? (
            <div data-tab-list="" className="flex flex-col rounded-3xl bg-[var(--pf-card)] pf-card-border px-4 divide-y divide-[var(--pf-bd-5)]">
              {discovery.map((item) => {
                const localMatch = findInstalledPluginForMarket(installed, item);
                const localKsHit = localMatch
                  ? syncState.hits.find((h) => h.pluginId === localMatch.pluginId)
                  : undefined;
                const isBlocked = Boolean(
                  localMatch &&
                    (localMatch.blocked || (!syncState.rustSupported && Boolean(localKsHit))),
                );
                const updateEntry = localMatch
                  ? findUpdateEntryForPlugin(syncState.updates, localMatch)
                  : undefined;
                const hasUpdate = Boolean(
                  localMatch &&
                    !isBlocked &&
                    (Boolean(updateEntry) || isMarketVersionNewer(item.version, localMatch.version)),
                );
                const isBusy = busyMarketId === item.id;
                const brief = item.summary.trim() || "暂无简介";

                return (
                  <div
                    key={item.id}
                    className="relative w-full flex items-center gap-3 py-4 text-left"
                  >
                    <PluginIconFrame src={localMatch?.iconUrl || item.iconUrl} size={48} />
                    <div className="flex-1 min-w-0">
                      <div>
                        <button
                          type="button"
                          onPointerDown={() => pluginDetails.preload(item.id)}
                          onClick={() => handleOpenMarketCard(item, localMatch)}
                          className="block max-w-full min-w-0 text-left pf-fs-16 font-semibold truncate after:absolute after:inset-0 cursor-pointer"
                        >
                          {item.displayName}
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 empty:hidden mt-1">
                        {hasUpdate && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-[var(--pf-amber-10)] text-[var(--pf-amber)] pf-fs-11 font-medium">
                            可更新
                          </span>
                        )}
                        {localMatch && (isBlocked || !localMatch.enabled) && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-[var(--pf-bg-6)] text-[var(--pf-muted)] pf-fs-11 font-medium">
                            {isBlocked ? "安全停用" : "已停用"}
                          </span>
                        )}
                      </div>
                      <p className="pf-note mt-0.5 truncate">{brief}</p>
                    </div>

                    {localMatch && !isBlocked && localMatch.enabled ? (
                      hasUpdate ? (
                        <PfListActions
                          className="relative z-10"
                          name={item.displayName}
                          label={isBusy ? "更新中" : "更新"}
                          variant="primary"
                          disabled={isBusy}
                          onAction={(e) => {
                            e.stopPropagation();
                            void handleUpdateMarketPlugin(item);
                          }}
                        />
                      ) : (
                        <PfListActions
                          className="relative z-10"
                          name={item.displayName}
                          label="打开"
                          variant="primary"
                          onAction={(e) => {
                            e.stopPropagation();
                            handleOpenRun(localMatch.pluginId);
                          }}
                        />
                      )
                    ) : (
                      <CaretRight
                        aria-hidden="true"
                        className="size-4 text-[var(--pf-i-35)] shrink-0"
                        weight="bold"
                      />
                    )}
                  </div>
                );
              })}
              {nextPage ? (
                <button type="button" className="w-full min-h-12 text-center pf-fs-14 text-[var(--pf-primary)]" disabled={loading}
                  onClick={() => void loadMarket(nextPage)}>{loading ? "加载中…" : "加载更多"}</button>
              ) : !discovery.length && <p className="pf-note text-center py-5">暂时没有其他插件</p>}
            </div>
          ) : marketState === "offline" || marketState === "error" ? (
            <LoadError
              message="加载失败，请检查网络后重试"
              onRetry={() => void loadMarket()}
            />
          ) : unavailable ? (
            <div className="flex flex-auto flex-col justify-center items-center text-center gap-2 py-8 px-4 text-[var(--pf-muted)]">
              <PuzzlePiece size={36} weight="duotone" aria-hidden="true" />
              <p className="pf-fs-15 font-medium">{marketState === "kill_switched" ? "插件市场暂时关闭" : "更多插件即将上线"}</p>
            </div>
          ) : (
            <EmptyState
              title={hasActiveFilter ? "没有找到相关插件" : "暂无可发现的插件"}
              note={hasActiveFilter ? undefined : "稍后再试，也可以在「我的插件」导入本地插件。"}
            >
              {hasActiveFilter ? (
                <PfButton
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                    setCatMenuOpen(false);
                  }}
                >
                  重置
                </PfButton>
              ) : (
                <PfButton size="sm" variant="secondary" onClick={() => void loadMarket()}>
                  重试
                </PfButton>
              )}
            </EmptyState>
          )}
        </section>
      </div>
  );
}
