import { useAppCtx } from "../app/AppContext";
import { normalizeResourcePluginExt } from "./resourceInstallBridge";
import { resourcePackage } from "../app/firmwareResources";
import { guideUpgrade } from "../app/errorDisplay";
import { installPluginPackage } from "./usePluginInstallSheet";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PfListActions } from "../components/Button";
import { hasTauri } from "../tauri";
import { fetchInstalledPlugins, subscribePluginListChanged } from "./frontbridge";
import { getPluginSyncState, subscribePluginSyncState, syncPluginUpdatesAndKillSwitch } from "./killSwitchSync";
import { fetchMarketPlugins } from "./pluginMarketApi";
import {
  cacheMarketPluginSummaries,
  downloadAndInstallMarketPlugin,
  findInstalledPluginForMarket,
  findUpdateEntryForPlugin,
  isMarketVersionNewer,
  PluginIconFrame,
  pluginDetails,
  recordPluginLastUsed,
} from "./pluginUiHelpers";
import type { InstalledPluginInfo, MarketPluginSummary } from "./types";

export function useMarketPlugins(active: boolean, enabled: boolean) {
  const syncState = useSyncExternalStore(subscribePluginSyncState, getPluginSyncState, getPluginSyncState);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<MarketPluginSummary[]>([]);
  const [marketState, setMarketState] = useState<
    "idle" | "ok" | "not_deployed" | "offline" | "error" | "kill_switched"
  >("idle");

  const [marketError, setMarketError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const [readingInstalled, setReadingInstalled] = useState(true);
  const listRequest = useRef(0);
  const [installed, setInstalled] = useState<InstalledPluginInfo[]>([]);
  const [busyMarketId, setBusyMarketId] = useState<string | null>(null);

  const loadInstalled = useCallback(async () => {
    if (!hasTauri) return;
    const seq = ++listRequest.current;
    setReadingInstalled(true);
    try {
      const list = await fetchInstalledPlugins();
      if (seq !== listRequest.current) return;
      setInstalled(list);
      setListFailed(false);
    } catch {
      if (seq === listRequest.current) setListFailed(true);
    } finally {
      if (seq === listRequest.current) setReadingInstalled(false);
    }
  }, []);

  const request = useRef<AbortController | null>(null);
  const loadMarket = useCallback(async () => {
    request.current?.abort();
    const controller = (request.current = new AbortController());
    setLoading(true);
    const all = new Map<string, MarketPluginSummary>();
    for (let page = 1; ; page++) {
      const res = await fetchMarketPlugins({ page, pageSize: 50, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (res.status !== "ok") {
        setMarketError(guideUpgrade(res) || "加载失败，请检查网络后重试");
        setMarketState(res.status);
        setItems([]);
        setLoading(false);
        return;
      }
      const before = all.size;
      res.data.items.forEach((item) => all.set(item.id, item));
      if (all.size === before || page * Math.max(1, res.data.pageSize) >= res.data.total) break;
    }
    const rows = Array.from(all.values());
    cacheMarketPluginSummaries(rows);
    setItems(rows);
    setMarketState("ok");
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void loadInstalled();
    const unsub = subscribePluginListChanged(() => void loadInstalled());
    return () => {
      request.current?.abort();
      ++listRequest.current;
      unsub();
    };
  }, [enabled, loadInstalled]);

  // 离开集市仍监听安装、卸载和安全停用。没有装插件时不提前下载目录。
  useEffect(() => {
    if (enabled && active) {
      void loadInstalled();
      void loadMarket();
    }
  }, [active, enabled, loadInstalled, loadMarket]);

  useEffect(() => {
    if (enabled && !active && installed.length && marketState === "idle" && !loading) void loadMarket();
  }, [active, enabled, installed.length, marketState, loading, loadMarket]);

  const byId = useMemo(() => new Map(items.map(item => {
    const local = listFailed ? undefined : findInstalledPluginForMarket(installed, item);
    const blocked = local && (local.blocked || syncState.hits.some(hit => hit.pluginId === local.pluginId));
    const update = local && findUpdateEntryForPlugin(syncState.updates, local);
    const newer = !!local && (!!update || isMarketVersionNewer(item.version, local.version));
    return [item.id, { item, local, blocked, update, newer }] as const;
  })), [items, installed, listFailed, syncState.hits, syncState.updates]);
  const candidates = useMemo(() => [...byId.values()], [byId]);

  useEffect(() => {
    if (installed.length && syncState.lastSyncedAt === null && !syncState.syncing) {
      void syncPluginUpdatesAndKillSwitch({ installed });
    }
  }, [installed, syncState.lastSyncedAt, syncState.syncing]);

  const handleUpdateMarketPlugin = async (item: MarketPluginSummary, updateVersionId?: string) => {
    if (busyMarketId) return;
    setBusyMarketId(item.id);
    try {
      const res = await installPluginPackage(item.displayName, (onStage) =>
        downloadAndInstallMarketPlugin({
          marketId: item.id,
          expectedVersionId: updateVersionId ?? item.currentVersionId,
          onMarketChanged: () => void loadMarket(),
          onStage,
        }),
      );
      if (res?.ok) {
        await loadInstalled();
      }
    } finally {
      setBusyMarketId(null);
    }
  };

  return {
    items,
    candidates,
    readingInstalled,
    byId,
    installed,
    syncState,
    loading,
    listFailed,
    marketError,
    marketState,
    busyMarketId,
    handleUpdateMarketPlugin,
    loadInstalled,
    loadMarket,
  };
}

// Resolve by actual package / dial ID and saved installation links, never by display name.
export function usePluginHosts(enabled: boolean) {
  const ctx = useAppCtx();
  const hosts = new Map<string, string>();
  if (!enabled) return hosts;
  const add = (id: string | null | undefined, name: string) => {
    if (id && !hosts.has(id)) hosts.set(id, name);
  };
  const apps = new Map(ctx.quickApps.map((app) => [app.packageName, app.name]));
  const dials = new Map(ctx.dials.map((dial) => [dial.id, dial.name]));
  for (const [pkg, name] of apps) {
    add(ctx.editorFor("app", pkg)?.marketId, name);
    add(ctx.requiredPluginForApp(pkg)?.plugin.pluginId, name);
  }
  for (const [id, name] of dials) {
    add(ctx.editorFor("dial", id)?.marketId, name);
    add(ctx.requiredPluginForApp(id)?.plugin.pluginId, name);
  }
  for (const item of [...ctx.marketFaces, ...ctx.marketApps]) {
    if (!item.ext) continue;
    const host = apps.get(resourcePackage(item) || "") ?? dials.get(item.watchfaceId || "");
    if (!host) continue;
    add(item.ext.featurePlugin?.pluginId, host);
    add(item.ext.requiredPlugin?.pluginId, host);
    const link = normalizeResourcePluginExt(item.ext).pluginInstall;
    if (link?.deliveryMode === "companion") add(link.pluginId, host);
  }
  return hosts;
}

export function PluginMarketTab({ item, host, rank }: { item: MarketPluginSummary; host?: string; rank?: number }) {
  const { marketPlugins, openMarketPluginDetail, openPluginRun } = useAppCtx();
  const { byId, busyMarketId, handleUpdateMarketPlugin } = marketPlugins;
  const { local, blocked, update, newer } = byId.get(item.id) ?? {};
  const detail = () => openMarketPluginDetail(item.id, local?.pluginId);
  const canRun = local?.enabled && !blocked;
  return (
    <div className="market-row plugin-row relative flex items-center gap-3" data-work={item.id}>
      {rank && <strong className="place">{rank}</strong>}
      <PluginIconFrame src={local?.iconUrl || item.iconUrl} size={48} />
      <div className="plugin-copy min-w-0 flex-1">
        <button
          className="pf-title block max-w-full truncate after:absolute after:inset-0"
          onPointerDown={() => pluginDetails.preload(item.id)}
          onClick={detail}
        >
          {item.displayName}
        </button>
        <p className="pf-meta truncate">
          {blocked
            ? "已安全停用"
            : local && !local.enabled
              ? "已停用"
              : host
                ? "配套：" + host
                : item.summary || "暂无简介"}
        </p>
      </div>
      <PfListActions
        name={item.displayName}
        className="relative z-10"
        label={canRun ? (newer ? (busyMarketId === item.id ? "更新中" : "更新") : "打开") : local ? "详情" : "获取"}
        variant={canRun && newer ? "update" : "primary"}
        disabled={!!busyMarketId}
        onAction={() => {
          if (!canRun || !local) return detail();
          if (newer) return void handleUpdateMarketPlugin(item, update?.versionId);
          recordPluginLastUsed(local.pluginId);
          openPluginRun(local.pluginId);
        }}
      />
    </div>
  );
}
