/**
 * 盘坊创作者插件系统 — Phase 0B 真机验收面板
 *
 * 供主控挂在「设置 → 开发者 / 插件原型」入口进入，完整覆盖 Phase 0B 真机验收需求：
 * 1. 插件系统启动状态（ready / fail_closed / initializing / 错因）与当前握手代次（generation）；
 * 2. 导入本地 `.abp` 插件（Tauri 文件选择器 + plugin_install_from_file）；
 * 3. 已安装插件列表：名称、版本、API Level、启用/停用持久化开关（plugin_set_enabled）、
 *    权限查看与一键撤销（plugin_get_permissions / plugin_revoke_all_permissions）、
 *    API 5 独立隔离容器打开按钮（plugin_open_web_entry + plugin:pluginwebview|open）、卸载按钮；
 * 4. API 5 独立无 IPC WebView 攻防测试（get_security_probe_html + 实时接收 probe_result）。
 *
 * 严格遵循盘坊视觉风格：无毛玻璃（backdrop-blur）、使用 @phosphor-icons/react 与 --pf-* 主题变量。
 */

import { TopBar } from "../components/TopBar";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowsClockwise,
  Bug,
  CaretDown,
  CaretLeft,
  CaretUp,
  CheckCircle,
  CircleNotch,
  FolderOpen,
  Globe,
  Key,
  Plug,
  Prohibit,
  ShieldCheck,
  ShieldWarning,
  Trash,
  WarningCircle,
  WarningOctagon,
  XCircle,
} from "@phosphor-icons/react";
import { PfButton, PfIconButton, PfSwitch, PfTextButton } from "../components/Button";
import { hasTauri } from "../tauri";
import {
  cleanupStagedAbp,
  closePluginWebView,
  fetchInstalledPlugins,
  fetchPluginPermissions,
  fetchPluginWebEntry,
  fetchSecurityProbeHtml,
  getPluginReadyState,
  installPluginFromFile,
  openPluginWebView,
  pickLocalFile,
  revokeAllPluginPermissions,
  SECURITY_PROBE_PLUGIN_ID,
  serializePermissionScope,
  setPluginEnabled,
  setPluginPermission,
  stageAbpUri,
  subscribePluginListChanged,
  subscribePluginProgress,
  subscribePluginReadyState,
  subscribePluginWebViewLifecycle,
  uninstallPlugin,
} from "./frontbridge";
import {
  formatPermissionScopeLabel,
  resolvePermissionRule,
  RISK_LEVEL_META,
} from "./permissions";
import type {
  InstalledPluginInfo,
  PluginPermissionGrant,
  PluginPermissionSnapshot,
  PluginRiskLevel,
  PluginWebViewLifecycleEvent,
  SecurityProbeItem,
  SecurityProbeReport,
} from "./types";

export interface PluginPrototypePanelProps {
  /** 可选返回回调；传入时顶部渲染盘坊标准二级页顶栏 */
  onBack?: () => void;
  /** 可选外部轻提示回调（复用 App 的 showToast） */
  onToast?: (message: string) => void;
}

interface ProbeLifecycleLog {
  id: number;
  time: string;
  event: string;
  summary: string;
}

function formatTimeNow(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function riskChipClass(level: PluginRiskLevel): string {
  switch (level) {
    case "high_risk":
    case "unknown_permission":
      return "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]";
    case "sensitive":
      return "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]";
    default:
      return "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]";
  }
}

/**
 * 解析轨道 B `probe.html` 上报的 `probe_result` 载荷：
 * - 标准格式：{ allPassed, passedCount, totalCount, groupA: [...], groupB: [...] }
 * - 兼容格式：{ items / checks / results: [...] } 或单项增量对象
 */
function parseSecurityProbeReport(
  prev: SecurityProbeReport | null,
  ev: PluginWebViewLifecycleEvent,
): SecurityProbeReport | null {
  const raw = ev.detail;
  if (!raw) return prev;

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return prev;
    }
  }

  const normalizeItem = (
    entry: unknown,
    idx: number,
    group?: "A" | "B",
  ): SecurityProbeItem | null => {
    if (!entry || typeof entry !== "object") return null;
    const o = entry as Record<string, unknown>;
    const id =
      typeof o.id === "string" && o.id.trim()
        ? o.id.trim()
        : typeof o.key === "string" && o.key.trim()
          ? o.key.trim()
          : `check-${idx + 1}`;
    const name =
      typeof o.label === "string" && o.label.trim()
        ? o.label.trim()
        : typeof o.name === "string" && o.name.trim()
          ? o.name.trim()
          : id;
    const passed =
      typeof o.status === "string"
        ? o.status.toUpperCase() === "PASS"
        : typeof o.passed === "boolean"
          ? o.passed
          : typeof o.ok === "boolean"
            ? o.ok
            : false;
    const detail =
      typeof o.detail === "string"
        ? o.detail
        : typeof o.message === "string"
          ? o.message
          : undefined;
    return { id, name, group, passed, detail };
  };

  const buildReport = (items: SecurityProbeItem[]): SecurityProbeReport => {
    const passedCount = items.filter((item) => item.passed).length;
    return {
      allPassed: items.length > 0 && passedCount === items.length,
      passedCount,
      totalCount: items.length,
      items,
      timestamp: Date.now(),
      raw: parsed,
    };
  };

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;

    // 轨道 B probe.html 标准格式：{ groupA: [...], groupB: [...] }
    if (Array.isArray(obj.groupA) || Array.isArray(obj.groupB)) {
      const itemsA = Array.isArray(obj.groupA)
        ? obj.groupA
            .map((e, i) => normalizeItem(e, i, "A"))
            .filter((x): x is SecurityProbeItem => x !== null)
        : [];
      const itemsB = Array.isArray(obj.groupB)
        ? obj.groupB
            .map((e, i) => normalizeItem(e, i, "B"))
            .filter((x): x is SecurityProbeItem => x !== null)
        : [];
      const combined = [...itemsA, ...itemsB];
      return combined.length > 0 ? buildReport(combined) : prev;
    }

    const listCandidate = obj.items ?? obj.checks ?? obj.results ?? obj.tests;
    if (Array.isArray(listCandidate)) {
      const items = listCandidate
        .map((e, i) => normalizeItem(e, i))
        .filter((x): x is SecurityProbeItem => x !== null);
      return items.length > 0 ? buildReport(items) : prev;
    }

    if (
      typeof obj.status === "string" ||
      typeof obj.passed === "boolean" ||
      typeof obj.ok === "boolean"
    ) {
      const single = normalizeItem(obj, prev?.items.length ?? 0);
      if (single) {
        const merged = [...(prev?.items ?? [])];
        const existingIdx = merged.findIndex((i) => i.id === single.id);
        if (existingIdx >= 0) merged[existingIdx] = single;
        else merged.push(single);
        return buildReport(merged);
      }
    }
  }

  return prev;
}

function formatPluginRuntimeLabel(runtime: unknown): string | null {
  if (typeof runtime === "string" && runtime.trim()) return runtime.trim();
  if (runtime && typeof runtime === "object") {
    const kind = (runtime as Record<string, unknown>).kind;
    if (typeof kind === "string" && kind.trim()) return kind.trim();
  }
  return null;
}

export function PluginPrototypePanel({ onBack, onToast }: PluginPrototypePanelProps) {
  const readyState = useSyncExternalStore(
    subscribePluginReadyState,
    getPluginReadyState,
    getPluginReadyState,
  );

  const [plugins, setPlugins] = useState<InstalledPluginInfo[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [importing, setImporting] = useState(false);
  const [busyPlugin, setBusyPlugin] = useState<string | null>(null);
  const [confirmUninstall, setConfirmUninstall] = useState<string | null>(null);
  const [expandedPlugin, setExpandedPlugin] = useState<string | null>(null);
  const [permSnapshotByPlugin, setPermSnapshotByPlugin] = useState<
    Record<string, PluginPermissionSnapshot>
  >({});
  const [loadingPermsFor, setLoadingPermsFor] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(
    null,
  );
  const [progressNote, setProgressNote] = useState<string | null>(null);

  // API 5 独立 WebView 攻防测试状态
  const [probeRunning, setProbeRunning] = useState(false);
  const [probeSessionId, setProbeSessionId] = useState<string | null>(null);
  const [probeReport, setProbeReport] = useState<SecurityProbeReport | null>(null);
  const [probeLogs, setProbeLogs] = useState<ProbeLifecycleLog[]>([]);
  const logSeqRef = useRef(1);

  const notify = useCallback(
    (tone: "ok" | "error" | "info", text: string) => {
      setBanner({ tone, text });
      onToast?.(text);
    },
    [onToast],
  );

  const loadPlugins = useCallback(async () => {
    if (!hasTauri) return;
    setLoadingList(true);
    try {
      const list = await fetchInstalledPlugins();
      setPlugins(list);
    } catch (err) {
      notify("error", `读取插件列表失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingList(false);
    }
  }, [notify]);

  const loadPluginPermissions = useCallback(async (pluginId: string) => {
    if (!hasTauri) return;
    setLoadingPermsFor(pluginId);
    try {
      const snap = await fetchPluginPermissions(pluginId);
      setPermSnapshotByPlugin((prev) => ({
        ...prev,
        [pluginId]: snap,
      }));
    } catch (err) {
      setBanner({
        tone: "error",
        text: `读取权限快照失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setLoadingPermsFor((cur) => (cur === pluginId ? null : cur));
    }
  }, []);

  // 初次加载与就绪状态变化时刷新列表
  useEffect(() => {
    void loadPlugins();
  }, [loadPlugins, readyState.ready, readyState.failClosed, readyState.generation]);

  useEffect(() => {
    const unsubChanged = subscribePluginListChanged(() => {
      void loadPlugins();
    });
    const unsubProgress = subscribePluginProgress((ev) => {
      setProgressNote(
        `${ev.plugin} · ${ev.stage}${ev.detail ? `（${ev.detail}）` : ""}`,
      );
    });
    const unsubLifecycle = subscribePluginWebViewLifecycle((ev) => {
      const detailText =
        typeof ev.detail === "string"
          ? ev.detail
          : ev.event === "probe_result"
            ? "收到攻防测试汇总结果"
            : ev.event;
      setProbeLogs((prev) => [
        {
          id: logSeqRef.current++,
          time: formatTimeNow(),
          event: ev.event,
          summary: `[${ev.pluginId || "webview"}] ${detailText}`,
        },
        ...prev.slice(0, 19),
      ]);

      if (ev.event === "probe_result") {
        setProbeReport((prev) => parseSecurityProbeReport(prev, ev));
        setProbeRunning(false);
      } else if (ev.event === "closed" || ev.event === "destroyed") {
        setProbeRunning(false);
        setProbeSessionId((cur) => (cur === ev.sessionId ? null : cur));
      } else if (ev.event === "error") {
        setProbeRunning(false);
        setBanner({
          tone: "error",
          text: `独立 WebView 异常：${typeof ev.detail === "string" ? ev.detail : JSON.stringify(ev.detail ?? "未知错误")}`,
        });
      }
    });

    return () => {
      unsubChanged();
      unsubProgress();
      unsubLifecycle();
    };
  }, [loadPlugins]);

  // 导入本地 .abp 插件（兼容 Android content:// URI，经暂存拷贝并保证 finally 清理）
  const handleImportAbp = async () => {
    if (!hasTauri || importing) return;
    setImporting(true);
    setBanner(null);
    try {
      const picked = await pickLocalFile({
        title: "选择本地 .abp 插件包",
        multiple: false,
        filters: [{ name: "AstroBox 插件包", extensions: ["abp"] }],
      });
      const pickedPath = picked[0];
      if (!pickedPath) return;

      const staged = await stageAbpUri(pickedPath);
      let installed: InstalledPluginInfo;
      try {
        installed = await installPluginFromFile(staged.path);
      } finally {
        if (staged.temporary) {
          await cleanupStagedAbp(staged.path).catch(() => {});
        }
      }
      await loadPlugins();
      notify("ok", `已导入插件「${installed.name}」（v${installed.version}）`);
    } catch (err) {
      notify("error", `导入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setImporting(false);
    }
  };

  // 启用 / 停用开关（验证停用后重启不复活）
  const handleToggleEnabled = async (plugin: InstalledPluginInfo, nextEnabled: boolean) => {
    if (!hasTauri || busyPlugin) return;
    setBusyPlugin(plugin.pluginId);
    try {
      await setPluginEnabled(plugin.pluginId, nextEnabled);
      await loadPlugins();
      notify(
        "ok",
        nextEnabled
          ? `已启用「${plugin.name}」`
          : `已停用「${plugin.name}」（已写入 Rust 持久化状态，重启不复活）`,
      );
    } catch (err) {
      notify("error", `切换状态失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyPlugin(null);
    }
  };

  // 展开/收起权限查看
  const handleTogglePermissions = (pluginId: string) => {
    if (expandedPlugin === pluginId) {
      setExpandedPlugin(null);
      return;
    }
    setExpandedPlugin(pluginId);
    void loadPluginPermissions(pluginId);
  };

  // 一键撤销全部权限
  const handleRevokeAllPermissions = async (plugin: InstalledPluginInfo) => {
    if (!hasTauri || busyPlugin) return;
    setBusyPlugin(plugin.pluginId);
    try {
      await revokeAllPluginPermissions(plugin.pluginId);
      await loadPluginPermissions(plugin.pluginId);
      notify("ok", `已一键撤销「${plugin.name}」的全部持久化与会话权限`);
    } catch (err) {
      notify("error", `撤销权限失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyPlugin(null);
    }
  };

  // 撤销单条权限授权
  const handleRevokeSingleGrant = async (
    plugin: InstalledPluginInfo,
    grant: PluginPermissionGrant,
  ) => {
    if (!hasTauri || busyPlugin) return;
    setBusyPlugin(plugin.pluginId);
    try {
      await setPluginPermission({
        pluginId: plugin.pluginId,
        permission: grant.permission,
        scope: serializePermissionScope(grant.scope),
        granted: false,
      });
      await loadPluginPermissions(plugin.pluginId);
      notify("ok", `已撤销「${plugin.name}」的 ${grant.permission} 授权`);
    } catch (err) {
      notify("error", `撤销失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyPlugin(null);
    }
  };

  // 在隔离容器中打开 API 5 插件（优先原样透传 Rust 侧签发的 entry.sessionId 以支持反向关闭）
  const handleOpenIsolatedContainer = async (plugin: InstalledPluginInfo) => {
    if (!hasTauri || busyPlugin) return;
    setBusyPlugin(plugin.pluginId);
    try {
      const entry = await fetchPluginWebEntry(plugin.pluginId);
      const { status } = await openPluginWebView({
        sessionId: entry.sessionId,
        pluginId: entry.pluginId,
        generation: entry.generation,
        html: entry.html,
        title: entry.title || entry.pluginName,
      });
      if (!status.supported) {
        notify("info", status.message || `当前平台（${status.platform}）暂不支持 Android 独立隔离容器`);
      } else {
        notify("ok", `已在独立无 IPC 隔离容器中打开「${plugin.name}」`);
      }
    } catch (err) {
      notify("error", `打开隔离容器失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyPlugin(null);
    }
  };

  // 卸载插件
  const handleUninstall = async (plugin: InstalledPluginInfo) => {
    if (!hasTauri || busyPlugin) return;
    setBusyPlugin(plugin.pluginId);
    setConfirmUninstall(null);
    try {
      await uninstallPlugin(plugin.pluginId);
      if (expandedPlugin === plugin.pluginId) setExpandedPlugin(null);
      await loadPlugins();
      notify("ok", `已卸载插件「${plugin.name}」`);
    } catch (err) {
      notify("error", `卸载失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyPlugin(null);
    }
  };

  // 运行 API 5 独立 WebView 攻防测试
  const handleRunSecurityProbe = async () => {
    if (!hasTauri || probeRunning) return;
    setProbeRunning(true);
    setProbeReport(null);
    setBanner(null);
    try {
      const html = await fetchSecurityProbeHtml();
      const { sessionId, status } = await openPluginWebView({
        pluginId: SECURITY_PROBE_PLUGIN_ID,
        generation: readyState.generation || 1,
        html,
        title: "API 5 隔离容器攻防测试",
      });
      setProbeSessionId(sessionId);
      if (!status.supported) {
        setProbeRunning(false);
        notify("info", status.message || `当前平台（${status.platform}）处于安全降级模式，请在 Android 真机执行攻防实测`);
        return;
      }
      setProbeLogs((prev) => [
        {
          id: logSeqRef.current++,
          time: formatTimeNow(),
          event: "open",
          summary: `已拉起独立无 IPC WebView (${sessionId})，等待回报 probe_result…`,
        },
        ...prev.slice(0, 19),
      ]);
    } catch (err) {
      setProbeRunning(false);
      notify("error", `启动攻防测试失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCloseProbeWebView = async () => {
    if (!probeSessionId) {
      setProbeRunning(false);
      return;
    }
    try {
      await closePluginWebView(probeSessionId);
      setProbeSessionId(null);
      setProbeRunning(false);
    } catch (err) {
      notify("error", `关闭容器失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // 启动状态色标
  const statusBadge = (() => {
    if (readyState.failClosed) {
      return {
        label: "安全熔断 (fail_closed)",
        cls: "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]",
        icon: <WarningOctagon weight="fill" className="size-4 shrink-0" />,
      };
    }
    if (readyState.ready && !readyState.initializing) {
      return {
        label: "已就绪 (ready)",
        cls: "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]",
        icon: <CheckCircle weight="fill" className="size-4 shrink-0" />,
      };
    }
    if (readyState.initializing) {
      return {
        label: "初始化中…",
        cls: "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]",
        icon: <CircleNotch className="size-4 shrink-0 animate-spin" />,
      };
    }
    return {
      label: "未启动 (idle)",
      cls: "bg-[var(--pf-bg-6)] text-[var(--pf-muted)]",
      icon: <WarningCircle className="size-4 shrink-0" />,
    };
  })();

  return (
    <div className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--pf-page)] text-[var(--pf-ink)]">
      {/* 可选二级页顶栏 */}
      {onBack && (
        <TopBar title="安全自检" onBack={onBack} right={
          <PfIconButton aria-label="刷新插件列表" disabled={loadingList || !hasTauri}
            className="-mr-2.5" onClick={() => void loadPlugins()}>
            <ArrowsClockwise className={loadingList ? "size-5 animate-spin" : "size-5"} />
          </PfIconButton>
        } />
      )}

      <div
        data-rb="y"
        data-rb-always="1"
        className="flex-1 overflow-y-auto no-scrollbar pf-gutter subpage-top pb-12 flex flex-col gap-3"
      >
        {/* 浏览器预览提示 */}
        {!hasTauri && (
          <div className="rounded-3xl bg-[var(--pf-warn-weak)] px-4 py-3 flex items-start gap-2.5">
            <WarningCircle
              weight="fill"
              className="size-5 shrink-0 text-[var(--pf-amber)] mt-0.5"
            />
            <p className="pf-fs-13 text-[var(--pf-warn-ink)] leading-relaxed">
              当前处于浏览器预览模式，未连接 Tauri 原生宿主。请在 Android 真机或桌面 Tauri
              包中执行 Phase 0B 验收。
            </p>
          </div>
        )}

        {/* 操作反馈条 */}
        {banner && (
          <div
            role="status"
            className={`rounded-2xl px-4 py-3 pf-fs-13 flex items-start gap-2.5 ${
              banner.tone === "error"
                ? "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]"
                : banner.tone === "ok"
                  ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
                  : "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
            }`}
          >
            {banner.tone === "error" ? (
              <XCircle weight="fill" className="size-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle weight="fill" className="size-4 shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-relaxed [overflow-wrap:anywhere]">
              {banner.text}
            </span>
          </div>
        )}

        {/* 1. 插件系统启动状态与代次卡片 */}
        <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="size-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] inline-flex items-center justify-center shrink-0">
                <Plug weight="fill" className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                  宿主运行状态
                </h2>
                <p className="pf-fs-12 text-[var(--pf-muted)] mt-0.5">
                  FrontBridge 代次 #{readyState.generation}
                </p>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full pf-fs-12 font-semibold shrink-0 ${statusBadge.cls}`}
            >
              {statusBadge.icon}
              {statusBadge.label}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-[var(--pf-bg-4)] px-3 py-2">
              <span className="block pf-fs-11 text-[var(--pf-muted)]">握手代次</span>
              <span className="block pf-fs-16 font-semibold text-[var(--pf-ink)] mt-0.5">
                {readyState.generation}
              </span>
            </div>
            <div className="rounded-2xl bg-[var(--pf-bg-4)] px-3 py-2">
              <span className="block pf-fs-11 text-[var(--pf-muted)]">已安装</span>
              <span className="block pf-fs-16 font-semibold text-[var(--pf-ink)] mt-0.5">
                {plugins.length}
              </span>
            </div>
            <div className="rounded-2xl bg-[var(--pf-bg-4)] px-3 py-2">
              <span className="block pf-fs-11 text-[var(--pf-muted)]">已停用</span>
              <span className="block pf-fs-16 font-semibold text-[var(--pf-ink)] mt-0.5">
                {plugins.filter((p) => !p.enabled || p.blocked).length}
              </span>
            </div>
          </div>

          {/* fail_closed 或启动错误明细 */}
          {(readyState.failClosed || readyState.errors.length > 0) && (
            <div className="rounded-2xl bg-[var(--pf-danger-8)] border border-[var(--pf-danger-10)] px-3.5 py-3 flex flex-col gap-1.5">
              {readyState.failClosed && (
                <p className="pf-fs-13 font-semibold text-[var(--pf-danger)]">
                  插件系统处于安全熔断态（fail_closed），已阻止自动启动未知插件：
                </p>
              )}
              {readyState.errors.map((err, idx) => (
                <p
                  key={idx}
                  className="pf-fs-12 text-[var(--pf-danger)] leading-relaxed [overflow-wrap:anywhere]"
                >
                  • {err}
                </p>
              ))}
            </div>
          )}

          {progressNote && (
            <p className="pf-fs-12 text-[var(--pf-muted)] truncate">
              最近生命周期事件：{progressNote}
            </p>
          )}
        </section>

        {/* 2. API 5 独立 WebView 攻防测试卡片 */}
        <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="size-9 rounded-xl bg-[var(--pf-danger-10)] text-[var(--pf-danger)] inline-flex items-center justify-center shrink-0">
                <Bug weight="fill" className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                  API 5 隔离容器攻防门禁
                </h2>
                <p className="pf-fs-12 text-[var(--pf-muted)] mt-0.5">
                  验证无 Tauri IPC / 外网拦截 / file:// 隔离 / Wasm 与 MessagePort 正常
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <PfButton
              variant="primary"
              fullWidth
              disabled={!hasTauri || probeRunning}
              onClick={() => void handleRunSecurityProbe()}
            >
              {probeRunning ? (
                <>
                  <CircleNotch className="size-4 animate-spin" />
                  攻防测试运行中…
                </>
              ) : (
                <>
                  <ShieldCheck weight="bold" className="size-4" />
                  运行 API 5 独立 WebView 攻防测试
                </>
              )}
            </PfButton>

            {probeSessionId && (
              <PfButton
                variant="secondary"
                size="md"
                onClick={() => void handleCloseProbeWebView()}
              >
                关闭容器
              </PfButton>
            )}
          </div>

          {/* 攻防测试实时结果汇总 */}
          {probeReport && (
            <div className="rounded-2xl border border-[var(--pf-bd-5)] overflow-hidden">
              <div
                className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                  probeReport.allPassed
                    ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
                    : "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]"
                }`}
              >
                <span className="inline-flex items-center gap-1.5 pf-fs-14 font-semibold">
                  {probeReport.allPassed ? (
                    <CheckCircle weight="fill" className="size-5 shrink-0" />
                  ) : (
                    <XCircle weight="fill" className="size-5 shrink-0" />
                  )}
                  {probeReport.allPassed ? "全绿 PASS" : "存在失败项 FAIL"}
                </span>
                <span className="pf-fs-12 font-semibold">
                  通过 {probeReport.passedCount} / {probeReport.totalCount}
                </span>
              </div>

              <div className="divide-y divide-[var(--pf-bd-5)] bg-[var(--pf-card)]">
                {probeReport.items.map((item) => (
                  <div
                    key={item.id}
                    className="px-3.5 py-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {item.passed ? (
                          <CheckCircle
                            weight="fill"
                            className="size-4 shrink-0 text-[var(--pf-ok)]"
                          />
                        ) : (
                          <XCircle
                            weight="fill"
                            className="size-4 shrink-0 text-[var(--pf-danger)]"
                          />
                        )}
                        <span className="pf-fs-13 font-medium text-[var(--pf-ink)] [overflow-wrap:anywhere]">
                          {item.group ? `[${item.group}] ` : ""}
                          {item.name}
                        </span>
                      </div>
                      {item.detail && (
                        <p className="mt-0.5 pl-5.5 pf-fs-12 text-[var(--pf-muted)] leading-relaxed [overflow-wrap:anywhere]">
                          {item.detail}
                        </p>
                      )}
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full pf-fs-11 font-semibold ${
                        item.passed
                          ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
                          : "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]"
                      }`}
                    >
                      {item.passed ? "PASS" : "FAIL"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 最近容器事件流（便于真机排查） */}
          {probeLogs.length > 0 && (
            <div className="rounded-2xl bg-[var(--pf-bg-4)] px-3 py-2.5 flex flex-col gap-1">
              <span className="pf-fs-11 font-semibold text-[var(--pf-muted)]">
                隔离容器实时事件
              </span>
              {probeLogs.slice(0, 6).map((log) => (
                <p
                  key={log.id}
                  className="pf-fs-12 font-mono text-[var(--pf-i-75)] leading-snug [overflow-wrap:anywhere]"
                >
                  [{log.time}] {log.summary}
                </p>
              ))}
            </div>
          )}
        </section>

        {/* 3. 本地导入与已安装插件列表 */}
        <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                已安装插件
              </h2>
              <p className="pf-fs-12 text-[var(--pf-muted)] mt-0.5">
                支持本地导入 .abp、停用持久化验证、权限撤销与 API 5 隔离运行
              </p>
            </div>
            {!onBack && (
              <PfIconButton
                aria-label="刷新插件列表"
                disabled={loadingList || !hasTauri}
                onClick={() => void loadPlugins()}
              >
                <ArrowsClockwise
                  className={`size-5 ${loadingList ? "animate-spin" : ""}`}
                />
              </PfIconButton>
            )}
          </div>

          <PfButton
            variant="primary-soft"
            fullWidth
            disabled={!hasTauri || importing || readyState.failClosed}
            onClick={() => void handleImportAbp()}
          >
            {importing ? (
              <>
                <CircleNotch className="size-4 animate-spin" />
                正在导入 .abp 插件…
              </>
            ) : (
              <>
                <FolderOpen weight="bold" className="size-4" />
                导入本地 .abp 插件
              </>
            )}
          </PfButton>

          {plugins.length === 0 ? (
            <div className="rounded-2xl bg-[var(--pf-bg-3)] py-8 px-4 text-center">
              <p className="pf-fs-14 font-medium text-[var(--pf-i-70)]">
                {loadingList ? "正在读取已安装插件…" : "尚未安装任何插件"}
              </p>
              <p className="pf-fs-12 text-[var(--pf-muted)] mt-1">
                点击上方按钮导入官方或测试用 .abp 包即可进行真机验证
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {plugins.map((plugin) => {
                const isBusy = busyPlugin === plugin.pluginId;
                const isExpanded = expandedPlugin === plugin.pluginId;
                const snap = permSnapshotByPlugin[plugin.pluginId];
                const declaredPerms = plugin.manifest?.permissions ?? [];
                const hasWebEntry =
                  plugin.apiLevel === 5 &&
                  Boolean(plugin.manifest?.web_entry && plugin.manifest.web_entry.trim());
                const runtimeLabel = formatPluginRuntimeLabel(plugin.manifest?.runtime);

                return (
                  <article
                    key={plugin.pluginId}
                    className="rounded-2xl border border-[var(--pf-bd-5)] bg-[var(--pf-bg-2)] p-3.5 flex flex-col gap-3"
                  >
                    {/* 插件头部信息 + 启用/停用开关 */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)] [overflow-wrap:anywhere]">
                            {plugin.name}
                          </h3>
                          <span className="px-2 py-0.5 rounded-full pf-fs-11 font-medium bg-[var(--pf-bg-6)] text-[var(--pf-i-75)]">
                            v{plugin.version}
                          </span>
                          <span className="px-2 py-0.5 rounded-full pf-fs-11 font-semibold bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
                            API {plugin.apiLevel}
                          </span>
                          {runtimeLabel && (
                            <span className="px-2 py-0.5 rounded-full pf-fs-11 font-medium bg-[var(--pf-bg-6)] text-[var(--pf-muted)]">
                              {runtimeLabel}
                            </span>
                          )}
                        </div>

                        {plugin.manifest?.description && (
                          <p className="mt-1 pf-fs-12 text-[var(--pf-muted)] leading-relaxed [overflow-wrap:anywhere]">
                            {plugin.manifest.description}
                          </p>
                        )}

                        {/* 运行状态标签 */}
                        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                          {plugin.blocked && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full pf-fs-11 font-semibold bg-[var(--pf-danger-10)] text-[var(--pf-danger)]">
                              <Prohibit className="size-3" />
                              已被保护停用 (Kill Switch)
                            </span>
                          )}
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full pf-fs-11 font-medium ${
                              !plugin.enabled
                                ? "bg-[var(--pf-bg-8)] text-[var(--pf-muted)]"
                                : plugin.loaded
                                  ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
                                  : "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]"
                            }`}
                          >
                            {!plugin.enabled
                              ? "已停用（重启保持停用）"
                              : plugin.loaded
                                ? "运行中"
                                : plugin.status === "waiting_runtime"
                                  ? "等待运行环境"
                                  : "已安装未加载"}
                          </span>
                          {declaredPerms.length > 0 && (
                            <span className="pf-fs-11 text-[var(--pf-muted)]">
                              声明 {declaredPerms.length} 项权限
                            </span>
                          )}
                        </div>
                      </div>

                      <PfSwitch
                        label={`启用或停用 ${plugin.name}`}
                        checked={plugin.enabled}
                        disabled={isBusy || plugin.blocked || readyState.failClosed}
                        onChange={(next) => void handleToggleEnabled(plugin, next)}
                      />
                    </div>

                    {/* 快捷操作行 */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {hasWebEntry && (
                        <PfButton
                          size="xs"
                          variant="primary"
                          disabled={isBusy || !plugin.enabled || plugin.blocked}
                          onClick={() => void handleOpenIsolatedContainer(plugin)}
                        >
                          <Globe weight="bold" className="size-3.5" />
                          在隔离容器中打开
                        </PfButton>
                      )}

                      <PfButton
                        size="xs"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => handleTogglePermissions(plugin.pluginId)}
                      >
                        <Key className="size-3.5" />
                        权限 ({declaredPerms.length})
                        {isExpanded ? (
                          <CaretUp className="size-3.5" />
                        ) : (
                          <CaretDown className="size-3.5" />
                        )}
                      </PfButton>

                      {confirmUninstall === plugin.pluginId ? (
                        <div className="inline-flex items-center gap-1.5 ml-auto">
                          <PfButton
                            size="xs"
                            variant="danger"
                            disabled={isBusy}
                            onClick={() => void handleUninstall(plugin)}
                          >
                            确认卸载
                          </PfButton>
                          <PfButton
                            size="xs"
                            variant="secondary"
                            onClick={() => setConfirmUninstall(null)}
                          >
                            取消
                          </PfButton>
                        </div>
                      ) : (
                        <PfButton
                          size="xs"
                          variant="danger-soft"
                          disabled={isBusy}
                          className="ml-auto"
                          onClick={() => setConfirmUninstall(plugin.pluginId)}
                        >
                          <Trash className="size-3.5" />
                          卸载
                        </PfButton>
                      )}
                    </div>

                    {/* 展开的权限明细与一键撤销区 */}
                    {isExpanded && (
                      <div className="pt-2.5 border-t border-[var(--pf-bd-5)] flex flex-col gap-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 pf-fs-13 font-semibold text-[var(--pf-ink)]">
                            <ShieldWarning className="size-4 text-[var(--pf-primary)]" />
                            声明权限与 Rust 授权记录
                          </span>
                          <PfTextButton
                            disabled={isBusy}
                            className="!min-h-8 pf-fs-12 text-[var(--pf-danger)]"
                            onClick={() => void handleRevokeAllPermissions(plugin)}
                          >
                            一键撤销全部权限
                          </PfTextButton>
                        </div>

                        {declaredPerms.length === 0 ? (
                          <p className="pf-fs-12 text-[var(--pf-muted)]">
                            该插件未在 manifest 中声明额外权限。
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {declaredPerms.map((perm) => {
                              const rule = resolvePermissionRule(perm);
                              const meta = RISK_LEVEL_META[rule.risk];
                              return (
                                <span
                                  key={perm}
                                  title={rule.description_zh}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl pf-fs-12 font-medium ${riskChipClass(rule.risk)}`}
                                >
                                  <span>{rule.name_zh}</span>
                                  <span className="opacity-75 pf-fs-11">
                                    · {meta.shortLabel}
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {snap && snap.unknownPermissions.length > 0 && (
                          <div className="rounded-xl bg-[var(--pf-danger-8)] px-3 py-2">
                            <p className="pf-fs-12 text-[var(--pf-danger)]">
                              未登记权限（运行期默认拒绝）：{snap.unknownPermissions.join("、")}
                            </p>
                          </div>
                        )}

                        {/* Rust 侧持久化 / 会话授权记录 */}
                        <div className="rounded-xl bg-[var(--pf-card)] border border-[var(--pf-bd-5)] px-3 py-2 flex flex-col gap-1.5">
                          <span className="pf-fs-11 font-semibold text-[var(--pf-muted)]">
                            已生效授权（Rust 唯一真相源）
                          </span>
                          {loadingPermsFor === plugin.pluginId ? (
                            <p className="pf-fs-12 text-[var(--pf-muted)]">读取中…</p>
                          ) : !snap || snap.grants.length === 0 ? (
                            <p className="pf-fs-12 text-[var(--pf-muted)]">
                              暂无已记住的授权记录（每次操作按策略弹窗确认）。
                            </p>
                          ) : (
                            snap.grants.map((grant, idx) => {
                              const rule = resolvePermissionRule(grant.permission);
                              return (
                                <div
                                  key={`${grant.permission}-${grant.scope.kind}-${idx}`}
                                  className="py-1 flex items-center justify-between gap-2 border-t first:border-t-0 border-[var(--pf-bd-5)]"
                                >
                                  <div className="min-w-0">
                                    <span className="block pf-fs-12 font-medium text-[var(--pf-ink)] truncate">
                                      {rule.name_zh}
                                      <code className="ml-1.5 pf-fs-11 font-mono text-[var(--pf-muted)]">
                                        {grant.permission}
                                      </code>
                                    </span>
                                    <span className="block pf-fs-11 text-[var(--pf-muted)] truncate">
                                      范围：{formatPermissionScopeLabel(grant.scope)}
                                    </span>
                                  </div>
                                  <PfButton
                                    size="xs"
                                    variant="danger-soft"
                                    disabled={isBusy}
                                    onClick={() => void handleRevokeSingleGrant(plugin, grant)}
                                  >
                                    撤销
                                  </PfButton>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
