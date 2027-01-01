import { reportFailure } from "../app/diagnosticEvents.ts";
import { guideUpgrade } from "../app/errorDisplay";
import { pluginErrorText } from "./displayError";
import { installPluginPackage } from "./usePluginInstallSheet";
/**
 * 盘坊创作者插件系统 — 统一全屏「插件详情」页（`plugin/detail`）
 *
 * 采用经典三卡片 + 固定底部操作栏结构：
 * 1. 顶部身份区（图标、名称、作者）+ 功能介绍卡（及可选适用设备、更新说明卡）；
 * 2. 权限管理折叠卡（已授权项优先，按授权范围撤销）；
 * 3. 更多信息折叠卡（统一左右对齐键值行与全宽等宽标识/校验值）；
 * 4. 固定底部大号操作栏 + 右上角更多操作菜单与返回手势保护。
 */
import { TOPBAR_H, TopBar } from "../components/TopBar";
import { BottomBar } from "../components/BottomBar";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import {
  ArrowSquareOut,
  ArrowsClockwise,
  CaretDown,
  CheckCircle,
  DotsThree,
  Plug,
  Prohibit,
  WarningOctagon,
} from "@phosphor-icons/react";
import { PfButton, PfButtonGroup, PfIconButton, PfTextButton } from "../components/Button";
import { createPortal } from "react-dom";
import { HistoryRow } from "../components/ResourceHistory";
import { ResourceGallery } from "../components/ResourceGallery";
import { ActionSheet, BottomSheet, SheetHeader, ConfirmDialog, type ActionSheetAction } from "../components/ModalSheet";
import { BoundedScroll, EmptyState, LoadError, LoadingState } from "../components/PageElements";
import { affectedWorksForPlugin } from "../app/resourceRecords";
import { matchingPluginVersion, withLocalFallback } from "./pluginDetailLoader";
import { formatBytes, hasTauri } from "../tauri";
import {
  fetchInstalledPlugins,
  fetchPluginPermissions,
  revokeAllPluginPermissions,
  serializePermissionScope,
  setPluginEnabled,
  setPluginPermission,
  subscribePluginListChanged,
  uninstallPlugin,
} from "./frontbridge";
import {
  getPluginSyncState,
  matchKillSwitchRule,
  subscribePluginSyncState,
} from "./killSwitchSync";
import {
  formatPermissionScopeLabel,
  normalizePermissionName,
  resolvePermissionRule,
} from "./permissions";
import {
  downloadAndInstallMarketPlugin,
  findInstalledPluginForMarket,
  findMarketSummaryForInstalled,
  findUpdateEntryForPlugin,
  formatShortDate,
  formatSupportedDevices,
  isMarketVersionNewer,
  listCachedMarketSummaries,
  PluginIconFrame,
  pluginDetails,
  recordPluginLastUsed,
} from "./pluginUiHelpers";
import type {
  InstalledPluginInfo,
  MarketPluginDetail,
  PluginPermissionGrant,
  PluginPermissionSnapshot,
} from "./types";

export interface PluginDetailPageProps {
  /** 本机已装插件 ID，未装时为 null */
  pluginId: string | null;
  /** 可选：市场插件 ID，用于统一承载未装或关联市场详情 */
  marketId?: string | null;
  /** 可选：刚安装完成的配套资源名称，存在时顶部显著提示可打开插件继续操作 */
  installedResourceName?: string | null;
  onBack: () => void;
  onOpenRun: (pluginId: string) => void;
  onUninstalled: (pluginId: string) => void;
  onOpenExternalUrl: (url: string) => Promise<void>;
  backGuardRef: RefObject<(() => boolean) | null>;
  onToast?: (msg: string, kind?: "success" | "info" | "error") => void;
}

type ModalState = "history" | "menu" | "revoke-all" | "disable" | "uninstall" | null;

function CapabilityNotice({ notes, title = "可能使用的其他功能" }: { notes?: string[]; title?: string }) {
  if (!notes?.length) return null;
  return (
    <div className="flex flex-col gap-1 [overflow-wrap:anywhere]">
      <h3 className="pf-fs-14 font-medium">{title}</h3>
      <p className="pf-fs-14 text-[var(--pf-i-80)] leading-relaxed">{notes.join("、")}</p>
      <p className="pf-meta">根据插件包检测，实际使用和授权情况以操作时为准。</p>
    </div>
  );
}

// 仅淡出滑到标题下的插件正文，避免居中的大字与导航标题重叠。
const detailFade = `linear-gradient(to bottom, transparent, rgba(0,0,0,.12) calc(${TOPBAR_H} - 17px), #000 calc(${TOPBAR_H} + 8px))`;

export function PluginDetailPage({
  pluginId,
  marketId = null,
  installedResourceName = null,
  onBack,
  onOpenRun,
  onUninstalled,
  onOpenExternalUrl,
  backGuardRef,
  onToast,
}: PluginDetailPageProps) {
  const syncState = useSyncExternalStore(
    subscribePluginSyncState,
    getPluginSyncState,
    getPluginSyncState,
  );

  const [localPlugin, setLocalPlugin] = useState<InstalledPluginInfo | null>(null);
  const requestSeq = useRef(0);
  const [permSnap, setPermSnap] = useState<PluginPermissionSnapshot | null>(null);
  const [marketDetail, setMarketDetail] = useState<MarketPluginDetail | null>(null);
  const [marketError, setMarketError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [permsExpanded, setPermsExpanded] = useState(false);
  const [techExpanded, setTechExpanded] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);

  useEffect(() => {
    backGuardRef.current = () => {
      if (!modal) return false;
      setModal(null);
      return true;
    };
    return () => {
      backGuardRef.current = null;
    };
  }, [modal, backGuardRef]);

  const cleanMarketId = marketId?.trim() || null;
  useEffect(() => {
    setPermsExpanded(false);
    setTechExpanded(false);
    setModal(null);
  }, [pluginId, cleanMarketId]);

  const loadData = useCallback(
    async (overrideLocalId?: string | null, refresh = false) => {
      const seq = ++requestSeq.current;
      const targetLocalId = overrideLocalId ?? pluginId;
      setLoading(true);
      setMarketError(null);

      try {
        // 能确定市场 ID 时，在线资料与本机状态并行获取。
        const online = cleanMarketId ? pluginDetails.load(cleanMarketId, refresh) : null;
        const installedList = hasTauri ? await fetchInstalledPlugins().catch(() => null) : [];
        if (seq !== requestSeq.current) return;
        if (!installedList) {
          // 本机状态未知，不能让在线介绍或上次的操作栏误导用户重新安装。
          setLocalPlugin(null);
          setMarketDetail(null);
          setPermSnap(null);
          setModal(null);
          setMarketError("无法读取本机插件，请重试");
          return;
        }
        let local = installedList.find(item => item.pluginId === targetLocalId)
          ?? installedList.find(item => item.name === targetLocalId) ?? null;
        const lookupId = cleanMarketId || (local
          ? findUpdateEntryForPlugin(getPluginSyncState().updates, local)?.pluginId
            || findMarketSummaryForInstalled(listCachedMarketSummaries(), local)?.id
          : targetLocalId);
        const readPermissions = (item: InstalledPluginInfo) =>
          fetchPluginPermissions(item.pluginId).catch(() => null);
        const permissions = local ? readPermissions(local) : null;
        const requested = online ?? (lookupId ? pluginDetails.load(lookupId, refresh) : null);
        const result = await (local && requested ? withLocalFallback(requested) : requested);
        if (seq !== requestSeq.current) return;
        const detail = result?.status === "ok" ? result.data : null;
        if (!local && detail) local = findInstalledPluginForMarket(installedList, detail) ?? null;
        const grants = local ? await (permissions ?? readPermissions(local)) : null;
        if (seq !== requestSeq.current) return;

        // 首次只提交一次完整布局，避免在权限卡上方迟插介绍、机型和更新说明。
        setLocalPlugin(local);
        setMarketDetail(detail);
        setPermSnap(grants);
        const upgrade = result?.status === "error" && guideUpgrade(result);
        if (upgrade || (!detail && !local && lookupId)) setMarketError(upgrade || "暂时无法加载插件详情，请稍后重试");
      } catch {
        if (seq === requestSeq.current) setMarketError("无法读取插件详情，请稍后重试");
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [pluginId, cleanMarketId],
  );

  useEffect(() => {
    setLocalPlugin(null);
    setMarketDetail(null);
    setPermSnap(null);
    void loadData();
    return () => { ++requestSeq.current; };
  }, [loadData]);

  useEffect(() => {
    const unsub = subscribePluginListChanged(() => {
      void loadData();
    });
    return unsub;
  }, [loadData]);

  // 合并本机与市场元数据
  useEffect(() => {
    if (marketError) onToast?.(marketError, "error");
  }, [marketError, onToast]);

  const displayName = localPlugin?.name || marketDetail?.displayName || "";
  const authorName =
    localPlugin?.manifest.author?.trim() || marketDetail?.authorAlias?.trim() || "未署名";
  const currentVersion = localPlugin?.version || marketDetail?.version || "";

  const updateEntry = useMemo(
    () => (localPlugin ? findUpdateEntryForPlugin(syncState.updates, localPlugin) : undefined),
    [localPlugin, syncState.updates],
  );

  const resolvedMarketId = marketDetail?.id || cleanMarketId || updateEntry?.pluginId || null;
  const latestMarketVersion = updateEntry?.version || marketDetail?.version || null;

  const localKsHit = useMemo(() => {
    if (localPlugin) {
      const fromSync = syncState.hits.find((h) => h.pluginId === localPlugin.pluginId);
      if (fromSync) return fromSync.rule;
    }
    if (marketDetail) {
      return matchKillSwitchRule(syncState.killSwitch.rules, {
        pluginId: marketDetail.id,
        manifestId: marketDetail.manifestId ?? null,
        manifestName: marketDetail.manifestName || marketDetail.displayName,
        aliases: marketDetail.aliases,
        sha256Plain: marketDetail.sha256Plain,
        version: marketDetail.version,
      });
    }
    return null;
  }, [localPlugin, marketDetail, syncState.hits, syncState.killSwitch.rules]);

  const killSwitchReason =
    marketDetail?.killSwitch?.reason ||
    localKsHit?.reason ||
    (localPlugin?.blocked || marketDetail?.killSwitch || localKsHit
      ? "该插件已被平台安全策略停用，无法安装或运行。"
      : null);

  const isBlocked = Boolean(
    localPlugin?.blocked ||
      marketDetail?.killSwitch ||
      (!syncState.rustSupported && Boolean(localKsHit)) ||
      (!localPlugin && Boolean(localKsHit)),
  );

  const hasUpdate = Boolean(
    localPlugin &&
      !isBlocked &&
      (Boolean(updateEntry) ||
        isMarketVersionNewer(marketDetail?.version, localPlugin.version)),
  );

  const featureDescription =
    marketDetail?.description?.trim() ||
    marketDetail?.summary?.trim() ||
    localPlugin?.manifest.description?.trim();

  const supportedDevices = useMemo(
    () => formatSupportedDevices(marketDetail?.supportedModels),
    [marketDetail?.supportedModels],
  );

  const unknownPermissions = useMemo(() => {
    const set = new Set<string>([
      ...(permSnap?.unknownPermissions ?? []),
      ...(marketDetail?.unknownPermissions ?? []),
    ]);
    return Array.from(set);
  }, [permSnap, marketDetail]);

  // 存在未识别权限时自动展开权限管理卡片提醒用户
  useEffect(() => {
    if (unknownPermissions.length > 0) {
      setPermsExpanded(true);
    }
  }, [unknownPermissions.length]);

  // 以规范权限名合并别名，保留未在当前清单中声明的历史授权及各自的设备范围。
  const permissionRows = useMemo(() => {
    const rows = new Map<string, PluginPermissionGrant[]>();
    for (const grant of permSnap?.grants ?? []) {
      const key = normalizePermissionName(grant.permission);
      const grants = rows.get(key) ?? [];
      grants.push(grant);
      rows.set(key, grants);
    }
    for (const name of localPlugin?.manifest.permissions ?? marketDetail?.permissions ?? []) {
      const key = normalizePermissionName(name);
      if (key && !rows.has(key)) rows.set(key, []);
    }
    return Array.from(rows, ([key, grants]) => ({ key, grants, rule: resolvePermissionRule(key) }));
  }, [localPlugin, marketDetail, permSnap]);

  const latestChangelogVersion = useMemo(() => {
    if (!marketDetail?.versions?.length) return null;
    return (
      marketDetail.versions.find((v) => v.id === marketDetail.currentVersionId) ??
      marketDetail.versions[0]
    );
  }, [marketDetail]);

  const olderVersions = useMemo(() => {
    if (!marketDetail?.versions?.length || !latestChangelogVersion) return [];
    return marketDetail.versions.filter((v) => v.id !== latestChangelogVersion.id);
  }, [marketDetail, latestChangelogVersion]);

  // 技术信息字段
  const techPluginIdentifier =
    localPlugin?.manifest.id ||
    localPlugin?.pluginId ||
    marketDetail?.manifestId ||
    marketDetail?.id ||
    "";
  const techSha256 = localPlugin?.packageSha256 || marketDetail?.sha256Plain || "";
  const techPackageSize = marketDetail?.packageSize || latestChangelogVersion?.packageSize || 0;
  const techInstallExtensions =
    localPlugin?.manifest.install_extensions ?? marketDetail?.installExtensions ?? [];
  const techWebsite =
    localPlugin?.manifest.website?.trim() || marketDetail?.website?.trim() || "";
  const techRepoUrl = marketDetail?.sourceRepoUrl?.trim() || "";
  const viewedVersion = matchingPluginVersion(marketDetail, localPlugin);
  const privacyUrl = viewedVersion?.privacyPolicyUrl;
  const updateVersion = hasUpdate ? matchingPluginVersion(marketDetail, null) : null;
  const updateNotes = updateVersion && updateVersion.id !== viewedVersion?.id &&
    (!updateEntry?.versionId || updateEntry.versionId === updateVersion.id)
    ? updateVersion.capabilityNotes?.filter(note => !viewedVersion?.capabilityNotes?.includes(note))
    : undefined;

  const totalGrantCount = permSnap?.grants.length ?? 0;
  const hasPermissions = permissionRows.length > 0 || unknownPermissions.length > 0;
  const permissionSummary =
    totalGrantCount > 0
      ? `已授权 ${totalGrantCount} 项`
      : permissionRows.length > 0
        ? `${permissionRows.length} 项`
        : unknownPermissions.length > 0 ? "存在未知权限" : "无需额外权限";

  // ---------------------------------------------------------------- 操作回调

  const openExternalSafely = (url: string) => {
    void onOpenExternalUrl(url).catch(() => onToast?.("无法打开链接，请稍后重试", "error"));
  };

  const handleOpenPlugin = () => {
    if (!localPlugin || !localPlugin.enabled || isBlocked) return;
    recordPluginLastUsed(localPlugin.pluginId);
    onOpenRun(localPlugin.pluginId);
  };

  const handleInstallOrUpdate = async (overrideVersionId?: string | null) => {
    const targetMarketId = resolvedMarketId;
    if (!targetMarketId || busy) {
      if (!targetMarketId) onToast?.("暂未获取到该插件的在线安装包信息", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await installPluginPackage(displayName, onStage => downloadAndInstallMarketPlugin({
        marketId: targetMarketId,
        expectedVersionId: overrideVersionId ?? updateEntry?.versionId ?? marketDetail?.currentVersionId,
        onMarketChanged: () => void loadData(),
        onStage,
      }));
      if (!res) return;
      await loadData(res.plugin?.pluginId ?? localPlugin?.pluginId, true);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEnabled = async (next: boolean) => {
    if (!localPlugin || busy) return;
    setBusy(true);
    try {
      await setPluginEnabled(localPlugin.pluginId, next);
      await loadData();
      onToast?.(next ? `已启用「${localPlugin.name}」` : `已停用「${localPlugin.name}」`);
    } catch (error) {
      reportFailure("plugin", next ? "enable" : "disable", error);
      onToast?.(pluginErrorText(error, "未能更改插件状态，请重试"), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeGrant = async (grant: PluginPermissionGrant) => {
    if (!localPlugin || busy) return;
    setBusy(true);
    try {
      await setPluginPermission({
        pluginId: localPlugin.pluginId,
        permission: grant.permission,
        scope: serializePermissionScope(grant.scope),
        granted: false,
      });
      await loadData();
      const rule = resolvePermissionRule(grant.permission);
      onToast?.(`已撤销「${rule.name_zh}」权限`);
    } catch (error) {
      reportFailure("plugin", "revoke", error);
      onToast?.(pluginErrorText(error, "未能撤销授权，请重试"), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAll = async () => {
    if (!localPlugin || busy) return;
    setModal(null);
    setBusy(true);
    try {
      await revokeAllPluginPermissions(localPlugin.pluginId);
      await loadData();
      onToast?.(`已撤销「${localPlugin.name}」的全部授权`);
    } catch (error) {
      reportFailure("plugin", "revoke_all", error);
      onToast?.(pluginErrorText(error, "未能撤销授权，请重试"), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleUninstall = async () => {
    if (!localPlugin || busy) return;
    setModal(null);
    setBusy(true);
    try {
      await uninstallPlugin(localPlugin.pluginId);
      onToast?.(`已卸载插件「${localPlugin.name}」`);
      onUninstalled(localPlugin.pluginId);
    } catch (error) {
      reportFailure("plugin", "uninstall", error);
      onToast?.(pluginErrorText(error, "未能卸载插件，请重试"), "error");
    } finally {
      setBusy(false);
    }
  };

  const affectedWorks = useMemo(
    () => (localPlugin
      ? affectedWorksForPlugin(
          localPlugin.pluginId,
          localPlugin.manifest?.id,
          resolvedMarketId,
          marketId,
          marketDetail?.id,
        )
      : []),
    [localPlugin, resolvedMarketId, marketId, marketDetail?.id],
  );

  // 底栏负责启用、打开和更新。已停用时底栏只显示启用，仍可从菜单更新。
  const moreActions: ActionSheetAction[] = [];
  if (localPlugin && !isBlocked) {
    if (localPlugin.enabled) {
      moreActions.push({
        key: "disable",
        label: "停用插件",
        onClick: () => {
          if (affectedWorks.length > 0) setModal("disable");
          else void handleToggleEnabled(false);
        },
      });
    }
    if (hasUpdate && !localPlugin.enabled && resolvedMarketId) {
      moreActions.push({
        key: "update",
        label: latestMarketVersion ? `更新至 v${latestMarketVersion}` : "更新插件",
        onClick: () => void handleInstallOrUpdate(),
      });
    } else if (!hasUpdate && resolvedMarketId && marketDetail) {
      moreActions.push({
        key: "reinstall",
        label: "重新安装",
        onClick: () => void handleInstallOrUpdate(marketDetail.currentVersionId),
      });
    }
    moreActions.push({
      key: "uninstall",
      label: "卸载插件",
      tone: "danger",
      onClick: () => setModal("uninstall"),
    });
  }

  const hasContent = Boolean(localPlugin || marketDetail);
  const cleanInstalledResourceName = installedResourceName?.trim() || "";
  const latestChangelogText =
    latestChangelogVersion?.changelog?.trim() || updateEntry?.changelog?.trim() || "";
  const hasMoreInfoContent = Boolean(
    techPluginIdentifier ||
      techPackageSize > 0 ||
      techInstallExtensions.length > 0 ||
      techSha256 ||
      (techWebsite && /^https?:\/\//i.test(techWebsite)) ||
      (techRepoUrl && /^https?:\/\//i.test(techRepoUrl)),
  );

  return (
    <div className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--pf-page)] text-[var(--pf-ink)] overflow-hidden">
      <TopBar
        title="插件详情"
        onBack={onBack}
        right={
          moreActions.length > 0 ? (
            <PfIconButton
              aria-label="更多操作"
              className="-mr-2.5"
              disabled={busy}
              onClick={() => setModal("menu")}
            >
              <DotsThree className="size-6" weight="bold" />
            </PfIconButton>
          ) : !localPlugin ? (
            <PfIconButton
              aria-label="刷新详情"
              className="-mr-2.5"
              disabled={loading}
              onClick={() => void loadData(undefined, true)}
            >
              <ArrowsClockwise className={`size-5 ${loading ? "animate-spin" : ""}`} />
            </PfIconButton>
          ) : null
        }
      />

      {/* 可滚动正文区 */}
      <BoundedScroll
        data-rb-always="1"
        data-rb-soft="1"
        className={`pf-state-layout flex-1 no-scrollbar pf-gutter subpage-top [overflow-wrap:anywhere] ${hasContent ? "pf-action-scroll" : "pb-6"}`}
        style={{
          overscrollBehaviorY: "contain",
          scrollPaddingTop: TOPBAR_H,
          maskImage: detailFade,
          WebkitMaskImage: detailFade,
        }}
      >
        {loading && !hasContent ? (
          <LoadingState label="正在加载插件详情…" />
        ) : !hasContent ? (
          marketError ? (
            <LoadError message={marketError} onRetry={() => void loadData(undefined, true)} />
          ) : (
            <EmptyState
              title="未找到该插件"
              icon={<Plug />}
              note="该插件可能已卸载或暂未上架。"
            >
              <PfButton size="md" variant="secondary" onClick={onBack}>
                返回
              </PfButton>
            </EmptyState>
          )
        ) : (
          <div className="flex flex-col gap-3">
            {/* 配套资源已安装提醒条 */}
            {cleanInstalledResourceName && (
              <section
                role="status"
                className="rounded-3xl bg-[var(--pf-ok-12)] border border-[var(--pf-ok-15)] px-4 py-3.5 flex items-start gap-3"
              >
                <CheckCircle
                  weight="fill"
                  className="size-5 text-[var(--pf-ok)] shrink-0 mt-[1px]"
                />
                <div className="min-w-0 flex-1">
                  <p className="pf-fs-14 font-semibold text-[var(--pf-ink)] leading-snug">
                    {cleanInstalledResourceName} 已安装
                  </p>
                  <p className="pf-meta mt-1 leading-relaxed">
                    {localPlugin
                      ? "点击下方按钮打开插件，继续设置作品。"
                      : "请先点击下方按钮将插件安装到盘坊，安装完成后即可打开。"}
                  </p>
                </div>
              </section>
            )}

            <section className="flex flex-col items-center text-center pt-3 px-2">
              <PluginIconFrame
                src={localPlugin?.iconUrl || marketDetail?.iconUrl}
                size={72}
              />
              <h1 className="mt-3.5 pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight leading-snug max-w-full [overflow-wrap:anywhere]">
                {displayName}
              </h1>
              <p className="mt-1.5 pf-note max-w-full [overflow-wrap:anywhere]">{authorName}</p>
            </section>

            <ResourceGallery key={resolvedMarketId} name={displayName} items={marketDetail?.screenshots} spacing="my-1" />

            {/* 安全停用（Kill Switch）提醒条 */}
            {isBlocked && (
              <section
                role="alert"
                className="rounded-3xl bg-[var(--pf-danger-8)] border border-[var(--pf-danger-10)] px-4 py-3.5 flex items-start gap-3 text-[var(--pf-danger)]"
              >
                <Prohibit weight="fill" className="size-5 shrink-0 mt-[1px]" />
                <div className="min-w-0 flex-1">
                  <p className="pf-fs-14 font-semibold leading-snug">该插件已触发安全停用</p>
                  <p className="pf-meta text-[var(--pf-danger)] opacity-90 mt-1 leading-relaxed">
                    {pluginErrorText(killSwitchReason, "为保护设备，已暂停此插件的安装和运行。")}
                  </p>
                </div>
              </section>
            )}

            {/* 卡片 1：功能介绍 */}
            {featureDescription && (
              <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 py-4 flex flex-col gap-2">
                <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-snug">
                  功能介绍
                </h2>
                <p className="pf-fs-14 text-[var(--pf-i-80)] leading-relaxed whitespace-pre-line">
                  {featureDescription}
                </p>
              </section>
            )}

            {currentVersion && (
              <section className="flex items-baseline justify-between gap-3 bg-[var(--pf-card)] pf-card-border rounded-2xl px-4 py-3">
                <h2 className="pf-fs-14 font-medium shrink-0">插件版本</h2>
                <span className="pf-note text-right tabular-nums [overflow-wrap:anywhere]">{currentVersion}</span>
              </section>
            )}

            {(latestChangelogText || olderVersions.length > 0) && (
              <HistoryRow version={latestChangelogVersion?.version || latestMarketVersion} onOpen={() => setModal("history")} />
            )}

            {/* 可选卡片：适用设备 */}
            {Boolean(marketDetail?.supportedModels?.length) && (
              <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 py-4 flex flex-col gap-2">
                <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-snug">
                  适用设备
                </h2>
                <p className="pf-fs-14 text-[var(--pf-i-80)] leading-relaxed">
                  {supportedDevices.join("、")}
                </p>
              </section>
            )}

            {/* 卡片 2：权限管理（受控折叠，与「更多信息」保持像素级对称） */}
            <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden">
              <button
                type="button"
                disabled={!hasPermissions}
                aria-expanded={hasPermissions && permsExpanded}
                onClick={() => setPermsExpanded((v) => !v)}
                className="w-full min-h-[56px] px-4 py-3.5 flex items-center justify-between gap-3 text-left enabled:cursor-pointer enabled:active:bg-[var(--pf-bg-4)] transition-colors"
              >
                <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-snug">
                  权限管理
                </span>
                <span className="inline-flex items-center gap-2 shrink-0">
                  <span className="pf-note tabular-nums">{permissionSummary}</span>
                  {hasPermissions && <CaretDown
                    className={`size-4 text-[var(--pf-muted)] transition-transform duration-200 ${
                      permsExpanded ? "rotate-180" : ""
                    }`}
                  />}
                </span>
              </button>

              {hasPermissions && permsExpanded && (
                <div className="px-4 [overflow-wrap:anywhere]">
                  <ul className="divide-y divide-[var(--pf-bd-5)]">
                    {permissionRows.map(({ key, rule, grants }) => {
                      const singleGrant = grants.length === 1 ? grants[0] : null;
                      const revokeButton = (grant: PluginPermissionGrant) => (
                        <PfButton
                          variant="secondary"
                          size="xs"
                          aria-label={`撤销${rule.name_zh}（${formatPermissionScopeLabel(grant.scope)}）`}
                          disabled={busy}
                          onClick={() => void handleRevokeGrant(grant)}
                        >
                          撤销
                        </PfButton>
                      );
                      return (
                        <li key={key} className="py-2">
                          <div className="flex min-h-8 items-center justify-between gap-3">
                            <h3 className="pf-fs-14 font-medium leading-snug">{rule.name_zh}</h3>
                            {singleGrant && revokeButton(singleGrant)}
                          </div>
                          {!singleGrant && grants.map((grant) => (
                            <div key={serializePermissionScope(grant.scope)} className="flex items-center justify-between gap-3 mt-3">
                              <span className="pf-fs-13 text-[var(--pf-ok)]">
                                已允许，{formatPermissionScopeLabel(grant.scope).replace(" · ", "，")}
                              </span>
                              {revokeButton(grant)}
                            </div>
                          ))}
                        </li>
                      );
                    })}
                  </ul>
                  {unknownPermissions.length > 0 && (
                    <div className="mb-4 rounded-2xl bg-[var(--pf-danger-8)] px-3.5 py-3 flex items-start gap-2.5 pf-meta text-[var(--pf-danger)]">
                      <WarningOctagon weight="fill" className="size-4 shrink-0 mt-[2px]" />
                      <span className="leading-relaxed">
                        盘坊无法识别以下权限，已默认拒绝：{unknownPermissions.join("、")}
                      </span>
                    </div>
                  )}

                  {totalGrantCount > 1 && (
                    <div className="border-t border-[var(--pf-bd-5)] py-1">
                      <PfTextButton
                        tone="danger"
                        className="w-full"
                        disabled={busy}
                        onClick={() => setModal("revoke-all")}
                      >
                        撤销全部授权
                      </PfTextButton>
                    </div>
                  )}
                </div>
              )}
              {Boolean(viewedVersion?.capabilityNotes?.length || updateNotes?.length) && (
                <div className="px-4 py-3 border-t border-[var(--pf-bd-5)] flex flex-col gap-3">
                  <CapabilityNotice notes={viewedVersion?.capabilityNotes} />
                  <CapabilityNotice notes={updateNotes} title={`版本 ${updateVersion?.version} 可能使用的其他功能`} />
                </div>
              )}
              {privacyUrl && (
                <button
                  type="button"
                  onClick={() => openExternalSafely(privacyUrl)}
                  className="w-full min-h-[48px] px-4 py-3 border-t border-[var(--pf-bd-5)] flex items-center justify-between gap-3 text-left active:bg-[var(--pf-bg-4)]"
                >
                  <span className="pf-fs-14 shrink-0">隐私说明</span>
                  <span className="pf-note min-w-0 flex items-center gap-2">
                    <span className="truncate">版本 {currentVersion}</span>
                    <ArrowSquareOut className="size-4 shrink-0" />
                  </span>
                </button>
              )}
            </section>

            {/* 卡片 3：更多信息（受控折叠，统一键值对齐与全宽技术码） */}
            {hasMoreInfoContent && (
              <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden">
                <button
                  type="button"
                  aria-expanded={techExpanded}
                  onClick={() => setTechExpanded((v) => !v)}
                  className="w-full min-h-[56px] px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer active:bg-[var(--pf-bg-4)] transition-colors"
                >
                  <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-snug">
                    更多信息
                  </span>
                  <CaretDown
                    className={`size-4 text-[var(--pf-muted)] shrink-0 transition-transform duration-200 ${
                      techExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {techExpanded && (
                  <div className="px-4 pb-4 pt-3 border-t border-[var(--pf-bd-5)]">
                    <dl className="rounded-2xl bg-[var(--pf-bg-4)] px-3.5 divide-y divide-[var(--pf-bd-5)]">
                      {techPackageSize > 0 && (
                        <div className="min-h-[44px] py-2.5 flex items-center justify-between gap-4">
                          <dt className="pf-fs-14 text-[var(--pf-muted)] shrink-0">安装包大小</dt>
                          <dd className="pf-fs-14 text-[var(--pf-ink)] text-right tabular-nums">
                            {formatBytes(techPackageSize)}
                          </dd>
                        </div>
                      )}
                      {techInstallExtensions.length > 0 && (
                        <div className="min-h-[44px] py-2.5 flex items-center justify-between gap-4">
                          <dt className="pf-fs-14 text-[var(--pf-muted)] shrink-0">支持的文件</dt>
                          <dd className="pf-fs-14 text-[var(--pf-ink)] text-right">
                            {techInstallExtensions.join("、")}
                          </dd>
                        </div>
                      )}
                      {techPluginIdentifier && (
                        <div className="py-2.5 flex flex-col gap-1">
                          <dt className="pf-fs-14 text-[var(--pf-muted)]">插件标识</dt>
                          <dd className="font-mono pf-meta text-[var(--pf-i-80)] break-all select-text">
                            {techPluginIdentifier}
                          </dd>
                        </div>
                      )}
                      {techSha256 && (
                        <div className="py-2.5 flex flex-col gap-1">
                          <dt className="pf-fs-14 text-[var(--pf-muted)]">SHA-256 校验值</dt>
                          <dd className="font-mono pf-meta text-[var(--pf-i-80)] break-all select-text">
                            {techSha256}
                          </dd>
                        </div>
                      )}
                      {techWebsite && /^https?:\/\//i.test(techWebsite) && (
                        <div className="min-h-[44px] py-1 flex items-center justify-between gap-4">
                          <dt className="pf-fs-14 text-[var(--pf-muted)] shrink-0">项目主页</dt>
                          <dd className="min-w-0 max-w-[68%] flex justify-end">
                            <PfTextButton
                              className="-mr-2 max-w-full justify-end"
                              onClick={() => openExternalSafely(techWebsite)}
                            >
                              <span className="truncate">{techWebsite}</span>
                              <ArrowSquareOut className="size-3.5 shrink-0 translate-y-[0.5px]" />
                            </PfTextButton>
                          </dd>
                        </div>
                      )}
                      {techRepoUrl && /^https?:\/\//i.test(techRepoUrl) && (
                        <div className="min-h-[44px] py-1 flex items-center justify-between gap-4">
                          <dt className="pf-fs-14 text-[var(--pf-muted)] shrink-0">源码仓库</dt>
                          <dd className="min-w-0 max-w-[68%] flex justify-end">
                            <PfTextButton
                              className="-mr-2 max-w-full justify-end"
                              onClick={() => openExternalSafely(techRepoUrl)}
                            >
                              <span className="truncate">{techRepoUrl}</span>
                              <ArrowSquareOut className="size-3.5 shrink-0 translate-y-[0.5px]" />
                            </PfTextButton>
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </BoundedScroll>

      {/* 固定底部操作栏 */}
      {hasContent && (
        <BottomBar variant="floating">
          {!localPlugin ? (
            isBlocked ? (
              <PfButton fullWidth size="lg" variant="secondary" disabled>
                已安全停用
              </PfButton>
            ) : (
              <PfButton
                fullWidth
                size="lg"
                variant="primary"
                disabled={busy || !resolvedMarketId}
                onClick={() => void handleInstallOrUpdate()}
              >
                安装到盘坊
              </PfButton>
            )
          ) : isBlocked ? (
            <PfButton
              fullWidth
              size="lg"
              variant="danger-soft"
              disabled={busy}
              onClick={() => setModal("uninstall")}
            >
              卸载插件
            </PfButton>
          ) : !localPlugin.enabled ? (
            <PfButton
              fullWidth
              size="lg"
              variant="primary"
              disabled={busy}
              onClick={() => void handleToggleEnabled(true)}
            >
              启用
            </PfButton>
          ) : hasUpdate ? (
            <PfButtonGroup columns={2} size="lg">
              <PfButton
                variant="secondary"
                disabled={busy}
                onClick={handleOpenPlugin}
              >
                打开
              </PfButton>
              <PfButton
                variant="update"
                disabled={busy || !resolvedMarketId}
                onClick={() => void handleInstallOrUpdate()}
              >
                更新
              </PfButton>
            </PfButtonGroup>
          ) : (
            <PfButton
              fullWidth
              size="lg"
              variant="primary"
              disabled={busy}
              onClick={handleOpenPlugin}
            >
              打开
            </PfButton>
          )}
        </BottomBar>
      )}

      {createPortal(
        <BottomSheet plainMask open={modal === "history"} labelledBy="plugin-history-title" onClose={() => setModal(null)}
          zIndexClass="z-[135]" maxWidthClass="max-w-md">
          <div className="shrink-0 px-5 py-3">
            <SheetHeader id="plugin-history-title" onClose={() => setModal(null)}>更新历史</SheetHeader>
            <p className="pf-meta mt-0.5 pf-scroll-name pf-confirm-name no-scrollbar">{displayName}</p>
          </div>
          <div data-rb="y" className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-4">
            {[latestChangelogVersion, ...olderVersions].map((ver, idx) => (
              <div key={ver?.id || idx} className="py-4 border-t border-[var(--pf-bd-5)] [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-baseline justify-center gap-3">
                  <span className="pf-fs-14 font-semibold tabular-nums">{ver?.version || latestMarketVersion}</span>
                  {ver && <span className="pf-meta shrink-0">{formatShortDate(ver.createdAt)}</span>}
                </div>
                <p className="pf-note mt-1 leading-relaxed whitespace-pre-line">
                  {(idx === 0 ? latestChangelogText : ver?.changelog?.trim()) || "暂无更新说明"}
                </p>
                {Boolean(ver?.capabilityNotes?.length) && (
                  <div className="mt-3">
                    <CapabilityNotice notes={ver?.capabilityNotes} />
                  </div>
                )}
                {ver?.privacyPolicyUrl && (
                  <PfTextButton
                    className="-ml-2"
                    aria-label={`查看版本 ${ver.version} 的隐私说明`}
                    onClick={() => openExternalSafely(ver.privacyPolicyUrl!)}
                  >
                    隐私说明
                    <ArrowSquareOut className="size-3.5 shrink-0" />
                  </PfTextButton>
                )}
              </div>
            ))}
          </div>
        </BottomSheet>, document.body)}

      {/* 更多操作菜单 */}
      <ActionSheet
        open={modal === "menu"}
        title={displayName || "更多操作"}
        actions={moreActions}
        onClose={() => setModal(null)}
      />

      {/* 撤销全部权限二次确认 */}
      <ConfirmDialog
        open={modal === "revoke-all"}
        title="撤销全部授权？"
        itemName={displayName}
        description="撤销后，插件再次需要相关能力时会重新向你确认。"
        cancelLabel="取消"
        confirmLabel="全部撤销"
        danger="soft"
        onCancel={() => setModal(null)}
        onConfirm={() => void handleRevokeAll()}
      />

      {/* 停用共享插件二次确认 */}
      <ConfirmDialog
        open={modal === "disable"}
        title="停用共享插件？"
        itemName={displayName}
        description={
          affectedWorks.length > 0
            ? `停用后可能影响「${affectedWorks.join("」「")}」的正常使用或补传功能，默认建议保留启用。`
            : "停用后插件将暂停运行，可随时重新启用。"
        }
        cancelLabel="保留启用"
        confirmLabel="仍要停用"
        danger="soft"
        onCancel={() => setModal(null)}
        onConfirm={() => {
          setModal(null);
          void handleToggleEnabled(false);
        }}
      />

      {/* 卸载二次确认 */}
      <ConfirmDialog
        open={modal === "uninstall"}
        title="卸载插件？"
        itemName={displayName}
        description={
          affectedWorks.length > 0
            ? `卸载后可能影响「${affectedWorks.join("」「")}」的正常使用或补传功能，并清除已授权记录，后续可随时重新安装。`
            : "卸载后将从盘坊移除此插件并清除已授权记录，后续可随时重新安装。"
        }
        cancelLabel="取消"
        confirmLabel="卸载"
        danger
        onCancel={() => setModal(null)}
        onConfirm={() => void handleUninstall()}
      />
    </div>
  );
}
