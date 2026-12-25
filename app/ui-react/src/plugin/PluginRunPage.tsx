/**
 * 盘坊创作者插件系统 — 正式「插件运行」页（`plugin/run`）
 *
 * 自动按插件 `apiLevel` 分流双代宿主容器：
 * - **API 2–4**：渲染白名单元素树容器（`ElementTreeRenderer` + `CardRegistration` 卡片区 +
 *   15s 渲染响应超时预警 + React ErrorBoundary）；
 * - **API 5**：托管独立无 Tauri IPC 隔离 WebView（30s 启动握手超时、并发 8 排队限流、
 *   15s 单请求超时、安全区参数实时同步、标题 120 字符截断、Android 返回手势拦截与退出确认）；
 * - **离开与卸载保证**：页面离开或组件卸载时自动销毁原生隔离 WebView、取消全部挂起 RPC。
 *
 * 严格遵循盘坊视觉风格：简体中文、Phosphor 图标、--pf-* 主题变量、零毛玻璃。
 */

import { TopBar } from "../components/TopBar";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CircleNotch,
  Info,
  WarningCircle,
  WarningOctagon,
} from "@phosphor-icons/react";
import { PfButton, PfButtonGroup, PfIconButton } from "../components/Button";
import { BottomSheet, SheetLayer, SheetPresence } from "../components/ModalSheet";
import { hasTauri } from "../tauri";
import {
  API5_HANDSHAKE_TIMEOUT_MS,
  api5HostController,
  measureHostSafeAreaInsets,
} from "./api5Runtime";
import {
  dispatchPluginUiEvent,
  fetchPluginRegisteredCards,
  stopPluginExecution,
  subscribePluginUiEvents,
  triggerPluginUiRender,
} from "./cpythonRuntime";
import { CpythonRuntimeCard } from "./CpythonRuntimeCard";
import {
  ElementTreeRenderer,
  PluginCardView,
  PluginErrorBoundary,
} from "./ElementTreeRenderer";
import { hasGrantedNetworkPermission } from "./elementTreeSecurity";
import {
  fetchInstalledPlugins,
  fetchPluginPermissions,
  fetchPluginWebEntry,
  setPluginPermission,
} from "./frontbridge";
import { syncPluginNavigation } from "./frontbridge";
import { pluginQueueBusy, subscribeStandalonePluginQueueState } from "./resourceInstallBridge";
import { pendingApi5Permissions } from "./permissions";
import type {
  CardRegistration,
  InstalledPluginInfo,
  PluginPermissionSnapshot,
  PluginUiEventType,
  RawPluginElementNode,
} from "./types";

const API24_EXEC_TIMEOUT_MS = 15_000;

export interface PluginRunPageProps {
  pluginId: string | null;
  onBack: () => void;
  onOpenDetail: (pluginId: string) => void;
  /** 注册 Android 系统返回键拦截器（返回 true 表示已拦截并消化此次返回） */
  backGuardRef?: React.MutableRefObject<(() => boolean) | null>;
  onToast?: (msg: string, kind?: "success" | "info" | "error") => void;
}

export function PluginRunPage({
  pluginId,
  onBack,
  onOpenDetail,
  backGuardRef,
  onToast,
}: PluginRunPageProps) {
  const api5State = useSyncExternalStore(
    api5HostController.subscribe,
    api5HostController.getSnapshot,
    api5HostController.getSnapshot,
  );

  const [loadedPlugin, setLoadedPlugin] = useState<{
    requestedId: string;
    info: InstalledPluginInfo | null;
  } | null>(null);
  const plugin = loadedPlugin?.requestedId === pluginId ? loadedPlugin.info : null;
  const [permSnap, setPermSnap] = useState<PluginPermissionSnapshot | null>(null);
  const [preflight, setPreflight] = useState<string | null>(null);
  const [savingGrants, setSavingGrants] = useState(false);
  const [loadingPlugin, setLoadingPlugin] = useState(true);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [launchFailed, setLaunchFailed] = useState(false);

  // API 2–4 状态
  const [mainTree, setMainTree] = useState<string | RawPluginElementNode | null>(null);
  const [cards, setCards] = useState<CardRegistration[]>([]);
  const [cardElementMap, setCardElementMap] = useState<
    Record<string, string | RawPluginElementNode>
  >({});
  const [cardTextMap, setCardTextMap] = useState<Record<string, string>>({});
  const [api24Note, setApi24Note] = useState<string | null>(null);
  const [api24Waiting, setApi24Waiting] = useState(false);
  const [api24TimedOut, setApi24TimedOut] = useState(false);

  // 退出确认弹窗（用于 Android 返回手势或主动退出运行中的插件）
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [handshakeRemainSec, setHandshakeRemainSec] = useState<number>(
    Math.round(API5_HANDSHAKE_TIMEOUT_MS / 1000),
  );

  const execTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  /** 退出/切换/重拉起代次守卫：防止卸载或退出后迟到的异步响应继续调用 startSession */
  const sessionEpochRef = useRef(0);
  const leavingRef = useRef(false);
  const autoLaunchedRef = useRef<string | null>(null);
  const onToastRef = useRef(onToast);

  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const clearApi24Timer = useCallback(() => {
    if (execTimerRef.current !== null) {
      window.clearTimeout(execTimerRef.current);
      execTimerRef.current = null;
    }
  }, []);

  // 离开 / 卸载时强制清理 API 5 隔离容器与定时任务
  useEffect(() => {
    mountedRef.current = true;
    leavingRef.current = false;
    return () => {
      mountedRef.current = false;
      leavingRef.current = true;
      sessionEpochRef.current += 1;
      clearApi24Timer();
      void api5HostController.closeSession("run_page_unmounted");
    };
  }, [clearApi24Timer, pluginId]);

  // 读取目标插件元信息与真实运行时权限快照（默认 fail-closed，绝不凭 manifest 放行）
  const loadPlugin = useCallback(async () => {
    if (!pluginId || !hasTauri) {
      setLoadingPlugin(false);
      return;
    }
    const epoch = ++sessionEpochRef.current;
    setLoadingPlugin(true);
    setSessionId(null);
    setLaunchFailed(false);
    setPermSnap(null);
    setPreflight(null);
    setSavingGrants(false);
    try {
      const list = await fetchInstalledPlugins();
      if (!mountedRef.current || leavingRef.current || sessionEpochRef.current !== epoch) {
        return;
      }
      const found =
        list.find((p) => p.pluginId === pluginId) ??
        list.find((p) => p.name === pluginId) ??
        null;
      const perms = found ? await fetchPluginPermissions(found.pluginId).catch(() => null) : null;
      if (!mountedRef.current || leavingRef.current || sessionEpochRef.current !== epoch) {
        return;
      }
      setPermSnap(perms);
      setLoadedPlugin({ requestedId: pluginId, info: found });
    } catch {
      if (mountedRef.current && !leavingRef.current && sessionEpochRef.current === epoch) {
        onToastRef.current?.("读取插件失败，请稍后重试");
      }
    } finally {
      if (mountedRef.current && sessionEpochRef.current === epoch) {
        setLoadingPlugin(false);
      }
    }
  }, [pluginId]);

  useEffect(() => {
    autoLaunchedRef.current = null;
    void loadPlugin();
  }, [loadPlugin]);

  const isApi5 = Boolean(plugin && plugin.apiLevel >= 5);
  const isWaitingRuntime = plugin?.status === "waiting_runtime";

  const pendingGrants = plugin?.apiLevel === 5 && plugin.pluginId === permSnap?.pluginId
    ? pendingApi5Permissions(plugin.manifest.permissions, permSnap)
    : [];

  // API 5：启动隔离容器（全程受 mountedRef / leavingRef / sessionEpochRef 守护）
  const startApi5Container = useCallback(async () => {
    if (
      !plugin ||
      !hasTauri ||
      plugin.blocked ||
      !plugin.enabled ||
      !mountedRef.current ||
      leavingRef.current
    ) {
      return;
    }
    const epoch = ++sessionEpochRef.current;
    try {
      setLaunchFailed(false);
      setSessionId(null);
      const entry = await fetchPluginWebEntry(plugin.pluginId);
      // 关键竞态守卫：页面已卸载、用户已退出或已切换/停止时，绝不再调用 startSession
      if (!mountedRef.current || leavingRef.current || sessionEpochRef.current !== epoch) {
        return;
      }
      setSessionId(entry.sessionId);
      const snap = await api5HostController.startSession({
        sessionId: entry.sessionId,
        pluginId: entry.pluginId,
        pluginName: entry.pluginName,
        runtimeGeneration: entry.runtimeGeneration,
        generation: entry.generation,
        html: entry.html,
        title: entry.title || entry.pluginName || plugin.name,
        safeArea: measureHostSafeAreaInsets(),
      });
      if (!mountedRef.current || leavingRef.current || sessionEpochRef.current !== epoch) {
        return;
      }
      if (!snap.supported) {
        onToastRef.current?.(snap.lastError || "当前设备暂不支持这个插件");
      }
    } catch {
      if (!mountedRef.current || leavingRef.current || sessionEpochRef.current !== epoch) {
        return;
      }
      setLaunchFailed(true);
    }
  }, [plugin]);

  // 只消费本次打开的窗口。上一个插件残留的 closed 快照不能让新页面自动返回。
  const currentSession = sessionId !== null && sessionId === api5State.sessionId && plugin?.pluginId === api5State.pluginId;
  const phase = currentSession ? api5State.phase : "idle";
  const queueBusy = useSyncExternalStore(subscribeStandalonePluginQueueState,
    () => plugin !== null && pluginQueueBusy(plugin.pluginId, plugin.name));
  const needsCloseConfirmation = api5State.inFlightRpcCount > 0 || api5State.queuedRpcCount > 0 || queueBusy;
  useEffect(() => {
    if (sessionId && phase === "ready") void syncPluginNavigation(sessionId, needsCloseConfirmation).catch(() => {});
  }, [sessionId, phase, needsCloseConfirmation]);
  useEffect(() => {
    if (phase !== "closed" || leavingRef.current || !mountedRef.current || launchFailed) return;
    leavingRef.current = true;
    sessionEpochRef.current += 1;
    onBack();
  }, [phase, launchFailed, onBack]);

  // API 5：30s 握手倒计时显示 + 视口安全区同步
  useEffect(() => {
    if (!isApi5) return;
    const onResize = () => {
      void api5HostController.syncSafeArea(measureHostSafeAreaInsets());
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, [isApi5]);

  useEffect(() => {
    if (
      api5State.phase !== "opening" &&
      api5State.phase !== "waiting_handshake"
    ) {
      return;
    }
    const deadline = api5State.handshakeDeadlineAt;
    if (!deadline) return;
    const tick = () => {
      setHandshakeRemainSec(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [api5State.phase, api5State.handshakeDeadlineAt]);

  // API 2–4：订阅渲染事件与卡片更新
  const renderAttempt = useRef(0);
  const [retry, setRetry] = useState(0);
  const requestApi24Render = useCallback(async (restart = false) => {
    if (!plugin || plugin.apiLevel >= 5) return;
    const attempt = ++renderAttempt.current;
    const stale = () => !mountedRef.current || leavingRef.current || attempt !== renderAttempt.current;
    setApi24Waiting(true);
    setApi24TimedOut(false);
    setApi24Note(null);

    clearApi24Timer();
    execTimerRef.current = window.setTimeout(() => {
      setApi24TimedOut(true);
      setApi24Waiting(false);
    }, API24_EXEC_TIMEOUT_MS);

    // 超时重试先清理卡住的实例。普通打开只请求渲染，宿主会按需恢复已停止的插件。
    if (restart) {
      const stopped = await stopPluginExecution(plugin.pluginId);
      if (stale()) return;
      if (!stopped.ok) {
        clearApi24Timer();
        setApi24Waiting(false);
        setApi24TimedOut(false);
        setApi24Note("暂时无法重新打开插件");
        return;
      }
      setMainTree(null);
      setCards([]);
      setCardElementMap({});
      setCardTextMap({});
    }
    const renderRes = await triggerPluginUiRender(plugin.pluginId, "main");
    if (stale()) return;
    if (!renderRes.ok) {
      clearApi24Timer();
      setApi24Waiting(false);
      setApi24TimedOut(false);
      setApi24Note("请稍后重试，或在「我的插件」中检查更新");
      return;
    }
    const cardsRes = await fetchPluginRegisteredCards(plugin.pluginId);
    if (!stale() && cardsRes.ok && cardsRes.data) setCards(cardsRes.data);
  }, [plugin, clearApi24Timer]);

  useEffect(() => {
    if (!plugin || isApi5 || isWaitingRuntime || !plugin.enabled || plugin.blocked) {
      return;
    }
    let disposed = false;
    let unsub: (() => void) | null = null;
    const targetNameLower = plugin.name.toLowerCase();
    const targetIdLower = plugin.pluginId.toLowerCase();

    void subscribePluginUiEvents({
      onRender: (ev) => {
        if (disposed) return;
        const evName = (ev.name || "").toLowerCase();
        if (evName && evName !== targetNameLower && evName !== targetIdLower) return;
        clearApi24Timer();
        setApi24Waiting(false);
        setApi24TimedOut(false);
        if (!ev.id || ev.id === "main" || ev.id === "root") {
          setApi24Note(null);
          setMainTree(ev.ui);
        } else {
          setCardElementMap((prev) => ({ ...prev, [ev.id]: ev.ui }));
          setCards((prev) =>
            prev.some((c) => c.id === ev.id)
              ? prev
              : [...prev, { id: ev.id, name: ev.id, cardType: "ELEMENT", pluginId: plugin.pluginId }],
          );
        }
      },
      onTextCard: (ev) => {
        if (disposed) return;
        const evName = (ev.name || "").toLowerCase();
        if (evName && evName !== targetNameLower && evName !== targetIdLower) return;
        setCardTextMap((prev) => ({ ...prev, [ev.id]: ev.text }));
        setCards((prev) =>
          prev.some((c) => c.id === ev.id)
            ? prev
            : [...prev, { id: ev.id, name: ev.id, cardType: "TEXT", pluginId: plugin.pluginId }],
        );
      },
    }).then((fn) => {
      if (disposed) fn();
      else {
        unsub = fn;
        void requestApi24Render();
      }
    }).catch(() => {
      if (!disposed) setApi24Note("无法接收插件消息，请返回后重新打开。");
    });

    return () => {
      disposed = true;
      renderAttempt.current += 1;
      clearApi24Timer();
      unsub?.();
    };
  }, [plugin, isApi5, isWaitingRuntime, clearApi24Timer, requestApi24Render, retry]);

  const openAfterConsent = async (remember: boolean) => {
    if (!plugin || preflight !== plugin.pluginId || savingGrants) return;
    const epoch = sessionEpochRef.current;
    const current = () => mountedRef.current && !leavingRef.current && sessionEpochRef.current === epoch;
    if (remember) {
      setSavingGrants(true);
      try {
        for (const rule of pendingGrants) {
          if (!current()) return;
          await setPluginPermission({
            pluginId: plugin.pluginId, permission: rule.raw_name, scope: "remembered", granted: true,
          });
        }
      } catch {
        if (current()) onToastRef.current?.("部分权限未能保存，可重试或跳过预授权");
        return;
      } finally {
        if (current()) setSavingGrants(false);
      }
    }
    if (!current()) return;
    setPreflight(null);
    void startApi5Container();
  };

  // API 5 自动启动（仅在插件已启用且未封禁、非 waiting_runtime 时拉起）
  useEffect(() => {
    if (!plugin || !isApi5 || !plugin.enabled || plugin.blocked || isWaitingRuntime) return;
    if (autoLaunchedRef.current === plugin.pluginId) return;
    autoLaunchedRef.current = plugin.pluginId;
    if (pendingGrants.length && /Android/i.test(navigator.userAgent)) {
      setPreflight(plugin.pluginId);
      return;
    }
    void startApi5Container();
  }, [plugin, isApi5, isWaitingRuntime, startApi5Container, pendingGrants.length]);

  // 确认退出并彻底销毁隔离容器（递增代次并标记 leavingRef 阻断所有在途异步启动）
  const confirmAndLeave = useCallback(async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    sessionEpochRef.current += 1;
    setExitConfirmOpen(false);
    clearApi24Timer();
    if (isApi5) {
      await api5HostController.closeSession("user_confirmed_exit");
    } else if (plugin && (api24Waiting || api24TimedOut)) {
      await stopPluginExecution(plugin.pluginId).catch(() => undefined);
    }
    onBack();
  }, [clearApi24Timer, isApi5, plugin, api24Waiting, api24TimedOut, onBack]);

  // 处理返回按钮 / Android 返回手势
  const handleBackRequest = useCallback(() => {
    if (isApi5 && (api5State.phase === "ready" || api5State.phase === "waiting_handshake" || api5State.phase === "opening")) {
      void api5HostController.handleBackGesture().then((action) => {
        if (action === "confirm_exit") {
          setExitConfirmOpen(true);
        } else if (action === "inactive") {
          onBack();
        }
      });
      return true;
    }
    if (!isApi5 && api24Waiting) {
      setExitConfirmOpen(true);
      return true;
    }
    return false;
  }, [isApi5, api5State.phase, api24Waiting, onBack]);

  // 绑定到 App.tsx 的 popstate 返回手势守卫
  useEffect(() => {
    if (!backGuardRef) return;
    backGuardRef.current = () => handleBackRequest();
    return () => {
      if (backGuardRef.current) backGuardRef.current = null;
    };
  }, [backGuardRef, handleBackRequest]);

  const handleHeaderBack = () => {
    const intercepted = handleBackRequest();
    if (!intercepted) {
      void confirmAndLeave();
    }
  };

  const handleApi24Event = useCallback(
    (eventId: string, eventType: PluginUiEventType, payload: string) => {
      if (!plugin) return;
      void dispatchPluginUiEvent({
        pluginId: plugin.pluginId,
        eventId,
        eventType,
        payload,
      }).then((res) => {
        if (!res.ok && res.error) {
          onToast?.("操作未完成，请稍后重试", "error");
        }
      });
    },
    [plugin, onToast],
  );

  // 严格读取真实运行时已授权状态（默认 false fail-closed），绝不凭 manifest 声明放行外网资源
  const hasNetworkPerm = hasGrantedNetworkPermission(permSnap);

  const headerTitle =
    isApi5 && currentSession && api5State.title
      ? api5State.title
      : plugin?.name || "插件运行";

  return (
    <div className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--pf-page)] text-[var(--pf-ink)]">
      {/* 宿主顶栏：绝不被插件 Portal 覆盖（z-40 高于插件容器内隔离层） */}
      <TopBar title={headerTitle} onBack={handleHeaderBack} right={plugin && (
        <PfIconButton className="-mr-2.5" aria-label="插件详情与权限" onClick={() => onOpenDetail(plugin.pluginId)}>
          <Info size={22} />
        </PfIconButton>
      )} />

      <div
        data-rb="y"
        data-rb-always="1"
        className="flex-1 overflow-y-auto no-scrollbar pf-gutter subpage-top pb-12 min-w-0 flex flex-col gap-3"
      >
        {loadingPlugin && !plugin ? (
          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-8 flex flex-col items-center gap-2 text-[var(--pf-muted)]">
            <CircleNotch className="size-6 animate-spin text-[var(--pf-primary)]" />
            <span className="pf-fs-13">正在打开插件…</span>
          </div>
        ) : !plugin ? (
          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-6 text-center flex flex-col items-center gap-2">
            <WarningCircle className="size-8 text-[var(--pf-muted)]" />
            <p className="pf-fs-15 font-semibold">未找到该插件</p>
            <PfButton size="sm" variant="secondary" onClick={onBack}>
              返回
            </PfButton>
          </div>
        ) : plugin.blocked || !plugin.enabled ? (
          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-6 flex flex-col items-center text-center gap-3">
            <WarningOctagon weight="fill" className="size-10 text-[var(--pf-danger)]" />
            <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
              {plugin.blocked ? "该插件已被安全停用" : "该插件当前处于停用状态"}
            </h2>
            <p className="pf-fs-13 text-[var(--pf-muted)]">
              {plugin.blocked
                ? "为保护你的设备，平台已暂停此插件。"
                : "启用后即可打开。"}
            </p>
            <PfButton size="sm" variant="secondary" onClick={() => onOpenDetail(plugin.pluginId)}>
              前往插件详情
            </PfButton>
          </div>
        ) : isWaitingRuntime ? (
          <CpythonRuntimeCard onReady={() => void loadPlugin()} onToast={onToast} />
        ) : isApi5 ? (
          <section role="status" className="my-auto flex flex-col items-center text-center gap-3">
            {launchFailed || phase === "timeout" || phase === "error" ? (
              <>
                <h2 className="pf-fs-16 font-semibold">{phase === "timeout" ? "插件打开超时" : "无法打开插件"}</h2>
                <PfButton size="sm" variant="secondary" onClick={() => void startApi5Container()}>重试</PfButton>
              </>
            ) : !preflight && phase !== "closed" && phase !== "ready" && (
              <>
                <CircleNotch className="size-6 animate-spin text-[var(--pf-primary)]" />
                <span className="pf-note">正在打开插件…{handshakeRemainSec <= 10 && phase === "waiting_handshake" ? `（${handshakeRemainSec} 秒）` : ""}</span>
              </>
            )}
          </section>
        ) : (
          /* -------------------- API 2–4 白名单元素树容器 -------------------- */
          <div className="flex flex-col gap-3">
            {api24TimedOut && (
              <div role="alert" className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col items-center gap-3">
                <p className="pf-fs-16 font-semibold">插件暂时没有响应</p>
                <PfButton size="sm" variant="secondary" onClick={() => void requestApi24Render(true)}>重试</PfButton>
              </div>
            )}

            {api24Note && (
              <div role="alert" className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col items-center gap-3">
                <p className="pf-fs-16 font-semibold">暂时无法打开插件</p>
                <p className="pf-note text-center">{api24Note}</p>
                <PfButton size="sm" variant="secondary" onClick={() => setRetry(n => n + 1)}>重试</PfButton>
              </div>
            )}

            {(mainTree || (!api24Note && !api24TimedOut && cards.length === 0)) && (
            <PluginErrorBoundary pluginName={plugin.name} onReset={() => void requestApi24Render()}>
              <ElementTreeRenderer
                pluginId={plugin.pluginId}
                rawTree={mainTree}
                disableDefaultPadding={Boolean(plugin.manifest.disable_default_padding)}
                sanitizeOptions={{ allowExternalNetwork: hasNetworkPerm }}
                onEvent={handleApi24Event}
              />
            </PluginErrorBoundary>
            )}

            {/* 已注册的 CardRegistration 卡片列表 */}
            {cards.length > 0 && (
              <div className="flex flex-col gap-2.5">
                {cards.map((card) => (
                  <PluginCardView
                    key={card.id}
                    card={card}
                    pluginId={plugin.pluginId}
                    elementTree={cardElementMap[card.id]}
                    textContent={cardTextMap[card.id]}
                    allowExternalNetwork={hasNetworkPerm}
                    onEvent={handleApi24Event}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <BottomSheet open={!!plugin && preflight === plugin.pluginId} locked={savingGrants}
        labelledBy="plugin-preflight-title" zIndexClass="z-[108]" onClose={() => { if (!savingGrants) void confirmAndLeave(); }}>
        <div className="px-5 pt-6 pb-4 text-center [overflow-wrap:anywhere]">
          <h3 id="plugin-preflight-title" className="pf-fs-17 font-semibold">{plugin?.name}申请权限</h3>
          <p className="pf-note mt-2">授权将保存，可在插件详情撤销</p>
          <ul className="my-4 max-h-[38dvh] overflow-y-auto rounded-2xl bg-[var(--pf-bg-4)] px-3 divide-y divide-[var(--pf-bd-5)]">
            {pendingGrants.map(rule => (
              <li className="py-2.5" key={rule.raw_name}>
                <p className="pf-fs-14 font-medium">{rule.name_zh}</p>
                <p className="pf-note">{rule.description_zh}</p>
              </li>
            ))}
          </ul>
          <PfButtonGroup>
            <PfButton disabled={savingGrants} onClick={() => void openAfterConsent(true)}>
              {savingGrants ? "正在保存…" : "允许并打开"}
            </PfButton>
            <PfButton disabled={savingGrants} variant="secondary" onClick={() => void openAfterConsent(false)}>
              使用时再询问
            </PfButton>
          </PfButtonGroup>
        </div>
      </BottomSheet>

      {/* Android 返回手势 / 退出运行确认弹窗 */}
      <SheetPresence>
        {exitConfirmOpen && (
          <SheetLayer
            className="fixed inset-0 z-[108] bg-[var(--pf-mask)] flex items-end justify-center px-4 safe-bottom pf-sheet-layer"
            onClick={() => setExitConfirmOpen(false)}
            onEscape={() => setExitConfirmOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-2xl pf-sheet-in flex flex-col gap-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-center">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)]">
                  退出当前插件？
                </h3>
                {isApi5 && <p className="mt-1.5 pf-note">未完成的操作将停止。</p>}
              </div>
              <PfButtonGroup columns={2}>
                <PfButton variant="secondary" onClick={() => setExitConfirmOpen(false)}>
                  继续使用
                </PfButton>
                <PfButton variant="primary" onClick={() => void confirmAndLeave()}>
                  确认退出
                </PfButton>
              </PfButtonGroup>
            </div>
          </SheetLayer>
        )}
      </SheetPresence>
    </div>
  );
}
