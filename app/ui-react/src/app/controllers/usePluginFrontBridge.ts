import { useEffect, type RefObject } from "react";
import type { CloudDevice } from "../../tauri";
import type { DeviceItem } from "../types";
import {
  cleanupStagedExternalFile, clearStandalonePluginQueueState, evaluateInstalledPluginsKillSwitch,
  fetchInstalledPlugins, getPluginReadyState, getPluginSyncState, initPluginFrontBridge,
  installExtensionQueue, matchInstallExtensionPlugins, phase4InstallOverlayStore,
  subscribeExternalFileOpenEvents, subscribePluginQueueTaskEvents, subscribePluginReadyState,
  syncPluginUpdatesAndKillSwitch,
} from "../../plugin";

interface PluginFrontBridgeHost {
  accountDevices: RefObject<CloudDevice[]>;
  openLocalPack: RefObject<(source: { path: string }, module: boolean) => Promise<void>>;
  showToast: (message: string, kind: "info" | "error") => void;
  connected: RefObject<{ addr: string | null; model: string | null }>;
  selectedDevice: DeviceItem;
  marketDeviceCode: string | null;
  refreshDials: (addr: string, afterInstall: boolean) => Promise<unknown>;
  refreshCanopusInstalls: RefObject<() => void>;
}

export function usePluginFrontBridge(ctx: PluginFrontBridgeHost) {
  useEffect(() => {
    const bridge = initPluginFrontBridge({
      getSavedDevices: () =>
        ctx.accountDevices.current
          .filter((d): d is typeof d & { mac: string } => Boolean(d.mac))
          .map(d => ({
            name: d.name || d.model || d.mac,
            addr: d.mac,
          })),
      // 桥接默认实时读取盘坊已解析的 data-theme，含手动选择和跟随系统。
    });

    let disposed = false;
    let unsubExternalFile: (() => void) | null = null;
    let unsubQueueTask: (() => void) | null = null;
    let lastKillSwitchRefreshAt = 0;
    let killSwitchRefreshInFlight = false;
    const KILL_SWITCH_MIN_INTERVAL_MS = 5 * 60_000;

    const triggerBackgroundKillSwitchSync = (force = false) => {
      if (disposed || killSwitchRefreshInFlight) return;
      const now = Date.now();
      if (!force && now - lastKillSwitchRefreshAt < KILL_SWITCH_MIN_INTERVAL_MS) return;
      killSwitchRefreshInFlight = true;
      lastKillSwitchRefreshAt = now;
      void fetchInstalledPlugins()
        .then((installed) => {
          if (disposed) return;
          return syncPluginUpdatesAndKillSwitch({ installed });
        })
        .catch(() => {})
        .finally(() => {
          killSwitchRefreshInFlight = false;
        });
    };

    const unsubReadySync = subscribePluginReadyState(() => {
      const readyState = getPluginReadyState();
      if (readyState.ready && !readyState.failClosed) {
        triggerBackgroundKillSwitchSync(lastKillSwitchRefreshAt === 0);
      }
    });
    const onVisibilitySync = () => {
      if (document.visibilityState === "visible") {
        triggerBackgroundKillSwitchSync(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibilitySync);

    void subscribeExternalFileOpenEvents((req) => {
      if (disposed) return;
      if (/\.(crpack|canopus)$/i.test(req.fileName)) {
        if (/^content:\/\//i.test(req.uriOrPath)) void ctx.openLocalPack.current({ path: req.uriOrPath }, /\.canopus$/i.test(req.fileName));
        else {
          if (req.temporary) void cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          ctx.showToast("请从盘坊的本地安装入口选择文件", "info");
        }
        return;
      }
      void (async () => {
        const installed = await fetchInstalledPlugins().catch(() => null);
        if (!installed) {
          if (!disposed) ctx.showToast("无法读取插件列表，请稍后重试", "error");
          if (req.temporary) await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          return;
        }
        if (disposed) {
          if (req.temporary) await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          return;
        }
        const ksSnapshot = getPluginSyncState().killSwitch;
        const { blockedPluginIds } = evaluateInstalledPluginsKillSwitch(
          installed,
          ksSnapshot.rules,
        );
        const matches = matchInstallExtensionPlugins(
          req.fileName,
          installed,
          new Set(blockedPluginIds),
        );
        if (matches.length === 0) {
          if (req.temporary) {
            await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          }
          ctx.showToast(
            `没有可用的插件能打开此文件`,
            "info",
          );
          return;
        }
        const addr = ctx.connected.current.addr || ctx.selectedDevice.id || "";
        if (!addr) {
          if (req.temporary) {
            await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          }
          ctx.showToast("请先连接支持此文件的小米设备", "info");
          return;
        }
        void installExtensionQueue.enqueue({
          request: req,
          matches,
          deviceAddr: addr,
          deviceCode: ctx.marketDeviceCode,
          deviceModel: ctx.connected.current.model || ctx.selectedDevice.model || null,
        });
      })();
    }).then((fn) => {
      if (disposed) fn();
      else unsubExternalFile = fn;
    });

    void subscribePluginQueueTaskEvents((ev) => {
      const status = ev.status?.toLowerCase();
      if (status === "succeeded" || status === "completed") {
        const addr = ctx.connected.current.addr || ctx.selectedDevice.id || "";
        if (addr) void ctx.refreshDials(addr, true);
        if (!ev.plugin) ctx.refreshCanopusInstalls.current();
      }
    }).then((fn) => {
      if (disposed) fn();
      else unsubQueueTask = fn;
    });

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilitySync);
      unsubReadySync();
      unsubExternalFile?.();
      unsubQueueTask?.();
      installExtensionQueue.cancelAll();
      phase4InstallOverlayStore.resetAll();
      clearStandalonePluginQueueState();
      void bridge.dispose();
    };
  }, [ctx.accountDevices]);
}
