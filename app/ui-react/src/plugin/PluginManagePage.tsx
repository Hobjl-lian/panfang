import { reportFailure } from "../app/diagnosticEvents.ts";
import { pluginErrorText } from "./displayError";
import { installPluginPackage } from "./usePluginInstallSheet";
import { useScrollMemory } from "../useScrollMemory";
import { TopBar } from "../components/TopBar";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  CaretRight, FolderOpen, Plug, PuzzlePiece,
} from "@phosphor-icons/react";
import { PfButton, PfTextButton, PfSwitch } from "../components/Button";
import { ConfirmDialog } from "../components/ModalSheet";
import { BoundedScroll, EmptyState, LoadingState } from "../components/PageElements";
import { affectedWorksForPlugin } from "../app/resourceRecords";
import { hasTauri } from "../tauri";
import {
  cleanupStagedAbp,
  fetchInstalledPlugins,
  getPluginReadyState,
  installPluginFromFile,
  pickLocalFile,
  setPluginEnabled,
  stageAbpUri,
  subscribePluginListChanged,
  subscribePluginReadyState,
} from "./frontbridge";
import {
  getPluginSyncState,
  subscribePluginSyncState,
} from "./killSwitchSync";
import {
  downloadAndInstallMarketPlugin,
  findMarketSummaryForInstalled,
  findUpdateEntryForPlugin,
  listCachedMarketSummaries,
  PluginIconFrame,
  pluginDetails,
} from "./pluginUiHelpers";
import type { InstalledPluginInfo, PluginUpdateEntry } from "./types";

export interface PluginManagePageProps {
  onBack: () => void;
  onOpenDetail: (pluginId: string) => void;
  onToast?: (msg: string, kind?: "success" | "info" | "error") => void;
}

export function PluginManagePage({
  onBack,
  onOpenDetail,
  onToast,
}: PluginManagePageProps) {
  const readyState = useSyncExternalStore(
    subscribePluginReadyState,
    getPluginReadyState,
    getPluginReadyState,
  );
  const syncState = useSyncExternalStore(
    subscribePluginSyncState,
    getPluginSyncState,
    getPluginSyncState,
  );

  const [plugins, setPlugins] = useState<InstalledPluginInfo[]>([]);
  const scroll = useScrollMemory("plugin/installed", { active: true, itemCount: plugins.length, ready: plugins.length > 0 });
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [updatingPluginId, setUpdatingPluginId] = useState<string | null>(null);
  const loadPlugins = useCallback(async () => {
    if (!hasTauri) return;
    setLoading(true);
    try {
      const list = await fetchInstalledPlugins();
      const summaries = listCachedMarketSummaries();
      list.slice(0, 3).forEach(plugin => pluginDetails.preload(findMarketSummaryForInstalled(summaries, plugin)?.id));
      setPlugins(list);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
      onToast?.("无法读取插件列表，请稍后重试", "error");
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadPlugins();
  }, [loadPlugins, readyState.ready, readyState.generation]);

  useEffect(() => {
    const unsubList = subscribePluginListChanged(() => {
      void loadPlugins();
    });
    return unsubList;
  }, [loadPlugins]);

  const cachedSummaries = listCachedMarketSummaries();

  const handleImportAbp = async () => {
    if (!hasTauri || importing) {
      if (!hasTauri) onToast?.("请在盘坊客户端内导入本地插件包");
      return;
    }
    setImporting(true);
    try {
      const picked = await pickLocalFile({
        title: "选择本地插件包（.abp）",
        multiple: false,
        filters: [{ name: "盘坊兼容插件包", extensions: ["abp"] }],
      });
      const uri = picked[0];
      if (!uri) return;

      const result = await installPluginPackage("导入本地插件", async () => {
        const staged = await stageAbpUri(uri);
        try {
          await installPluginFromFile(staged.path);
          return {ok: true, message: ""};
        } finally {
          if (staged.temporary) await cleanupStagedAbp(staged.path).catch(() => {});
        }
      });
      if (result) await loadPlugins();
    } catch (error) {
      reportFailure("plugin", "import", error);
      onToast?.(pluginErrorText(error, "无法导入，请检查插件文件"), "error");
    } finally {
      setImporting(false);
    }
  };

  const [disableConfirm, setDisableConfirm] = useState<{ plugin: InstalledPluginInfo; works: string[] } | null>(null);

  const runToggleEnabled = async (plugin: InstalledPluginInfo, nextEnabled: boolean) => {
    if (!hasTauri || busyPluginId) return;
    setBusyPluginId(plugin.pluginId);
    try {
      await setPluginEnabled(plugin.pluginId, nextEnabled);
      await loadPlugins();
      onToast?.(nextEnabled ? `已启用「${plugin.name}」` : `已停用「${plugin.name}」`);
    } catch (error) {
      reportFailure("plugin", nextEnabled ? "enable" : "disable", error);
      onToast?.(pluginErrorText(error, "未能更改插件状态，请重试"), "error");
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleToggleEnabled = async (plugin: InstalledPluginInfo, nextEnabled: boolean) => {
    if (!hasTauri || busyPluginId) return;
    if (!nextEnabled) {
      const market = findMarketSummaryForInstalled(cachedSummaries, plugin);
      const update = findUpdateEntryForPlugin(syncState.updates, plugin);
      const works = affectedWorksForPlugin(plugin.pluginId, plugin.manifest?.id, market?.id, update?.pluginId);
      if (works.length > 0) {
        setDisableConfirm({ plugin, works });
        return;
      }
    }
    await runToggleEnabled(plugin, nextEnabled);
  };

  const handleUpdatePlugin = async (
    plugin: InstalledPluginInfo,
    updateEntry: PluginUpdateEntry,
  ) => {
    if (updatingPluginId) return;
    setUpdatingPluginId(plugin.pluginId);
    try {
      const res = await installPluginPackage(plugin.name, onStage => downloadAndInstallMarketPlugin({
        marketId: updateEntry.pluginId,
        expectedVersionId: updateEntry.versionId,
        onMarketChanged: () => void loadPlugins(),
        onStage,
      }));
      if (res?.ok) {
        await loadPlugins();
      }
    } finally {
      setUpdatingPluginId(null);
    }
  };

  return (
    <div className="relative flex-1 flex flex-col min-h-0 text-[var(--pf-ink)]">
      <TopBar title="我的插件" onBack={onBack} right={
        <PfTextButton aria-label="导入本地插件" className="-mr-2" disabled={importing}
          onClick={() => void handleImportAbp()}>
          <FolderOpen size={17} />{importing ? "导入中" : "导入"}
        </PfTextButton>
      } />
      <BoundedScroll {...scroll} data-rb-always="1" className="pf-state-layout flex-1 no-scrollbar pf-gutter subpage-top pb-12">
        <>
          {loadFailed && !loading ? (
            <EmptyState title="暂时无法读取插件" icon={<Plug />} alert>
              <PfButton size="sm" onClick={() => void loadPlugins()}>重试</PfButton>
            </EmptyState>
          ) : !plugins.length && loading ? (
            <LoadingState label="正在读取插件…" />
          ) : !plugins.length ? (
            <EmptyState title="暂无插件" note="从插件市场安装，或点右上角导入" icon={<PuzzlePiece />} />
          ) : (
            <section aria-label="已安装插件" className="mt-2 rounded-3xl bg-[var(--pf-card)] pf-card-border px-4 divide-y divide-[var(--pf-bd-5)]">
              {plugins.map(plugin => {
                const blocked = plugin.blocked || (!syncState.rustSupported && syncState.hits.some(h => h.pluginId === plugin.pluginId));
                const update = findUpdateEntryForPlugin(syncState.updates, plugin);
                const market = findMarketSummaryForInstalled(cachedSummaries, plugin);
                return (
                  <div key={plugin.pluginId} className="py-4">
                    <div className="flex items-center gap-3">
                      <button type="button" onPointerDown={() => pluginDetails.preload(market?.id)} onClick={() => onOpenDetail(plugin.pluginId)}
                        aria-label={plugin.name + "，查看详情"} className="flex min-w-0 flex-1 items-center gap-3 text-left pf-press">
                        <PluginIconFrame src={plugin.iconUrl || market?.iconUrl} size={48} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate pf-fs-16 font-semibold">{plugin.name}</span>
                          <span className="block truncate pf-note mt-0.5">
                            {blocked ? "已安全停用" : !plugin.enabled ? "已停用" : "版本 " + plugin.version}
                          </span>
                        </span>
                        <CaretRight className="size-4 shrink-0 text-[var(--pf-i-55)]" />
                      </button>
                      <PfSwitch checked={plugin.enabled && !blocked} disabled={blocked || !!busyPluginId || !!updatingPluginId}
                        label={"启用或停用 " + plugin.name} onChange={next => void handleToggleEnabled(plugin, next)} />
                    </div>
                    {update && !blocked && <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="pf-note truncate">新版本 {update.version}</span>
                      <PfButton size="sm" disabled={!!updatingPluginId || !!busyPluginId} onClick={() => void handleUpdatePlugin(plugin, update)}>
                        {updatingPluginId === plugin.pluginId ? "更新中" : "更新"}
                      </PfButton>
                    </div>}
                  </div>
                );
              })}
            </section>
          )}
        </>
      </BoundedScroll>
      <ConfirmDialog
        open={!!disableConfirm}
        title="停用共享插件？"
        itemName={disableConfirm?.plugin.name}
        description={
          disableConfirm
            ? `停用后可能影响「${disableConfirm.works.join("」「")}」的正常使用或补传功能，默认建议保留启用。`
            : ""
        }
        cancelLabel="保留启用"
        confirmLabel="仍要停用"
        danger="soft"
        onCancel={() => setDisableConfirm(null)}
        onConfirm={() => {
          const target = disableConfirm?.plugin;
          setDisableConfirm(null);
          if (target) void runToggleEnabled(target, false);
        }}
      />
    </div>
  );
}
