import {rankPages} from "../app/useMarketPager";
import { useMarketWindow } from "../app/useMarketWindow";
import { useDeviceResources } from "../app/useDeviceResources";
import { DeviceSections, DeviceWorkDetails, DeviceWorkList } from "../components/DeviceResources";
import { supplementStatus } from "../app/resourceRecords";
import { affectedWorks } from "../app/deviceInventory";
import { deviceDialKey } from "../app/deviceStore";
import SettingsRow from "../components/SettingsRow";
import AwosCover from "../components/AwosCover";
import CollectionCover, { CoverPlaybackVisible } from "../components/CollectionCover";
import { prefetchMarketShowcase } from "../components/MarketShowcase";
import { motionList } from "../hooks/listMotion"
import { EmptyState, LoadError, LoadingState, PreviewGrid } from "../components/PageElements";
import { PfButton, PfIconButton, PfListActions, type PfListActionVariant } from "../components/Button";
import React, { useMemo, useState } from "react";
import DialPreviewFrame, { AppIconFrame, previewCornerRadius, previewImageScale } from "../DialPreviewFrame";
import { invoke, frameSizeFor, DEMO_SCREEN, type ScreenInfo, type MarketFace } from "../tauri";
import MarketFilterPopover from "../components/MarketFilterPopover";
import { Package, Lightning, User, CaretRight, FolderOpen, Watch, CircleNotch, X, CaretDown, Info, DotsThree, MagnifyingGlass, Palette, VideoCamera, Images, Stack, CrownSimple } from "@phosphor-icons/react";
import type { ActionMenuItem, InstalledDial } from "../app/types";
import { TAB_TITLES, TOPBAR_H, TITLE_END_TOP, PREVIEW_MAX_H, APP_BEIAN_NO, BEIAN_URL } from "../app/constants";
import { formatCleanDeviceName, fmtBattery } from "../app/helpers";
import { ALL_MODULES, filterAppCatalogue, marketAppBrief, marketInstallLabel, marketInstallState, marketTagOptions, isMarketFaceOwned, isMarketQuickAppInstalled, filterMarketFaces, marketRotateSeed, rankMarketApps } from "../app/marketUtils";
import { resourcePurpose, resourcePurposeLabels, type ResourcePurpose } from "../app/resourceProfile";
import { isPaidMarketFace, resourcePackage } from "../app/firmwareResources";
import { UpdateSummary } from "../components/ResourceHistory";
import { MarketCardPrice } from "../components/AppSubComponents";
import { useAppCtx } from "../app/AppContext";
import { formatBytes } from "../tauri";
import { PluginMarketTab } from "../plugin";

const MarketFaceGrid = React.memo(function MarketFaceGrid({
  columns, faces, ownedProducts, memberTier, onOpenFace,
}: {
  columns: 2 | 3;
  faces: MarketFace[];
  ownedProducts: Parameters<typeof isMarketFaceOwned>[1];
  memberTier: "top" | "basic" | null;
  onOpenFace: (face: MarketFace) => void;
}) {
  return (
    <PreviewGrid columns={columns} maxWidth={PREVIEW_MAX_H}>
      {cellWidth => faces.map((face, faceIndex) => {
        const naturalW = Math.max(
          1,
          Math.round((face.screen[0] * PREVIEW_MAX_H) / face.screen[1])
        );
        const previewW = Math.min(naturalW, cellWidth);
        const previewH = Math.max(
          1,
          Math.round((previewW * face.screen[1]) / face.screen[0])
        );
        const imgScale = previewImageScale(face.screen);
        const owned = isMarketFaceOwned(face, ownedProducts);
        return (
          <button
            key={face.id}
            type="button"
            onPointerDown={() => {
              if (face.showcaseUrl) void prefetchMarketShowcase(face.showcaseUrl);
            }}
            onClick={() => onOpenFace(face)}
            className="pf-market-item w-full min-w-0 flex flex-col items-center text-center cursor-pointer pf-press"
          >
            <DialPreviewFrame
              screen={face.screen}
              width={previewW}
              height={previewH}
              className="shrink-0"
            >
              {face.paidProductId === "p_jgrf0i51hcyt" && face.showcaseUrl ? (
                <AwosCover key={face.showcaseUrl} url={face.showcaseUrl} fallback={face.coverUrl} />
              ) : face.showcaseUrl ? (
                <CollectionCover key={face.showcaseUrl} url={face.showcaseUrl} fallback={face.coverUrl} />
              ) : (
                <img
                  src={face.coverUrl}
                  alt=""
                  width={previewW}
                  height={previewH}
                  loading={faceIndex < 24 ? "eager" : "lazy"}
                  fetchPriority={faceIndex < 15 ? "high" : "auto"}
                  decoding="async"
                  style={imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined}
                  className="w-full h-full block object-cover"
                />
              )}
              {face.has_update && (
                <span className="absolute top-1 right-1 h-5 px-1.5 rounded-full bg-[var(--pf-card)] pf-card-border pf-fs-12 font-medium text-[var(--pf-amber)] shadow-[0_1px_3px_rgba(0,0,0,0.10)] flex items-center z-10">
                  可更新
                </span>
              )}
            </DialPreviewFrame>
            <div className="mt-2 w-full pf-fs-14 font-semibold text-[var(--pf-ink)] leading-snug truncate">
              {face.name}
            </div>
            {owned ? (
              <div className="pf-fs-13 font-medium text-[var(--pf-ok)]">已解锁</div>
            ) : (
              <MarketCardPrice face={face} ownedPaid={undefined} memberTier={memberTier} />
            )}
            {face.has_update && <UpdateSummary latest={face.latestChangelog} />}
          </button>
        );
      })}
    </PreviewGrid>
  );
});

export function MainTabsView() {
  const ctx = useAppCtx();
  const {
    currentStep,
    userProfile,
    account,
    selectedDevice,
    isDeviceSwitchingAnim,
    isDeviceConnected,
    connectingId,
    linkRetrying,
    activeTab,
    bottomBarH,
    enableLocalInstall,
    paidBound, paidAfdianBound,
    memberTier,
    marketOwnedProducts,
    paidSnapshotStatus,
    pageAnimClass,
    paidUpdateCount,
    collapseTitleRef,
    collapseSmallRef,
    handleTabScroll,
    facePager, appPager,
    marketFaces,
    marketBanners,
    marketLoaded,
    marketLoading,
    marketError,
    marketScreen,
    marketColumns,
    marketTagsSelected,
    marketTagMenu,
    setMarketTagMenu,
    marketTagWrapRef,
    marketQuery,
    setMarketQuery,
    marketBannerIndex,
    setMarketBannerIndex,
    marketBannerRef,
    marketMode,
    openPluginManage,
    openMarketPluginDetail,
    editorFor,
    openLinkedEditor,
    deviceStorage: { storage },
    deviceCounts,
    tabPluginsScroll,
    openPluginDetail,
    openPluginRun,
    marketApps,
    appCatalogue,
    quickAppsLive,
    marketAppsLoaded,
    marketAppsLoading,
    marketAppsError,
    marketAppQuery,
    setMarketAppQuery,
    marketAppCat,
    setMarketAppCat,
    marketAppCatMenu,
    setMarketAppCatMenu,
    uninstallingId,
    closeMarketFilters,
    toggleMarketTag,
    dials,
    quickApps,
    quickAppsLoading, refreshQuickApps,
    uninstallingQuickAppPkg,
    setUninstallConfirmApp,
    requiredPluginForApp,
    openRequiredAppPlugin,
    videoDialProjects,
    manageEditing,
    setManageEditing,
    manageLongPressRef,
    manageLongPressedRef,
    manageLongPressStartRef,
    tabHomeScroll,
    tabMarketScroll,
    tabManageScroll,
    tabSettingsScroll,
    setActiveActionSheetDial,
    setActionSheetPos,
    pushRoute,
    openDeviceDrawer,
    openOnboardingGuide,
    connected,
    archivePreviews,
    archivedIds,
    inferDeviceScreen,
    screenInfoFromSize,
    canvasScreen,
    getManageDialPreview,
    getManageDialScreen,
    getManageDialOverlay,
    handleSetCurrentDial,
    requestUninstallDial,
    openDialActionMenu,
    openActionMenu,
    requestUninstallMarketApp,
    refreshDials,
    openPaidFlow,
    openPhotoTemplatesFlow,
    openDepthFlow,
    openVideoFlow,
    loadMarket,
    loadMarketApps,
    switchMarketMode,
    openMarketFace,
    openMarketPurchase,
    openMarketBanner,
    startMarketInstall,
    findInstalledDialForMarketFace,
    paidUpdateDials,
    marketUpdateDials,
    marketAppUpdates,
    marketUpdateCount,
    deviceVendor,
    runPaidInstall,
    marketFirmwareMatch,
    handleLocalInstall,
    openLink,
    showToast,
  } = ctx;

  const mainVisible = currentStep === "main";
  const [visited, setVisited] = useState(() => mainVisible ? new Set<typeof activeTab>([activeTab]) : new Set<typeof activeTab>());
  if (mainVisible && !visited.has(activeTab)) setVisited(new Set([...visited, activeTab]));
  const tabVisible = (tab: typeof activeTab) => mainVisible && activeTab === tab;
  const device = useDeviceResources(tabVisible("manage"));
  const tabHiddenProps = (tab: typeof activeTab) => ({
    hidden: !tabVisible(tab),
    style: !tabVisible(tab) ? { display: "none" } : undefined,
    "data-rb-tab": tabVisible(tab) ? "1" : undefined,
  });

  const marketTags = useMemo(() => marketTagOptions(marketFaces), [marketFaces]);
  const sortSeed = marketRotateSeed();
  const filteredMarketFaces = useMemo(
    () => rankPages(marketFaces, rows => filterMarketFaces(rows, marketTagsSelected, marketQuery, marketOwnedProducts)),
    [marketFaces, marketTagsSelected, marketQuery, marketOwnedProducts, sortSeed],
  );
  const vivoMarket = deviceVendor() === "vivo";
  const hasModules = useMemo(() => !vivoMarket && (appCatalogue.hasCanopusModules ||
    marketApps.some(item => marketInstallLabel(item) === "Canopus 模块")), [appCatalogue, marketApps, vivoMarket]);
  const marketSections = useMemo(() => {
    const sections: ResourcePurpose[] = ["watchface", "app"];
    if (vivoMarket) return sections;
    if (hasModules || marketApps.some(item => resourcePurpose(item) === "extension")) sections.push("extension");
    if (appCatalogue.hasResourcePacks || marketApps.some(item => resourcePurpose(item) === "resource_pack")) sections.push("resource_pack");
    return sections;
  }, [marketApps, vivoMarket, hasModules, appCatalogue]);
  React.useLayoutEffect(() => {
    if (!marketSections.includes(marketMode) && (vivoMarket || (marketAppsLoaded && !marketAppsError && !appPager.more))) {
      switchMarketMode("app");
    }
  }, [marketSections, marketMode, vivoMarket, marketAppsLoaded, marketAppsError, appPager.more, switchMarketMode]);
  const marketCategories = useMemo(() => {
    const rows = marketApps.filter(item => resourcePurpose(item) === marketMode && (!vivoMarket || marketInstallLabel(item) === "快应用"));
    const methods = new Set(rows.map(marketInstallLabel));
    return Array.from(new Set([
      "全部",
      ...(hasModules && marketMode !== "resource_pack" && marketMode !== "watchface" ? [ALL_MODULES] : []),
      ...(marketMode === "resource_pack" ? [] : [...methods]),
      ...rows.flatMap(a => (a.tags ?? []).filter(t => t !== "会员尊享")),
      ...(marketMode === "app" ? ["其他"] : []),
    ]));
  }, [marketApps, marketMode, hasModules, vivoMarket]);
  const searchAll = marketMode === "watchface" && !!marketQuery.trim() && !marketTagsSelected.length;
  const showAppResults = marketMode !== "watchface" || searchAll;
  const appSearch = searchAll ? marketQuery : marketAppQuery;
  const appFilter = searchAll ? null : marketAppCat;
  const installedPkgs = useMemo(() => quickAppsLive
    ? new Set(quickApps.map(app => app.packageName))
    : null, [quickApps, quickAppsLive]);
  const filteredMarketApps = useMemo(() => {
    if (!showAppResults) return [];
    const matches = filterAppCatalogue(marketApps, marketMode, appSearch, appFilter, vivoMarket);
    return rankPages(matches, rows => rankMarketApps(rows, { seed: sortSeed, ownedProducts: marketOwnedProducts, installedPkgs, search: appSearch }));
  }, [showAppResults, marketApps, marketMode, appFilter, appSearch, vivoMarket, sortSeed, marketOwnedProducts, installedPkgs]);

  const faceLimit = useMarketWindow(filteredMarketFaces, tabVisible("market") && marketMode === "watchface", marketColumns === 2 ? 2 : 3);
  const appLimit = useMarketWindow(filteredMarketApps, tabVisible("market") && showAppResults, marketMode === "resource_pack" ? 2 : 1);
  const visibleApps = filteredMarketApps.slice(0, appLimit);
  const visiblePacks = visibleApps.filter(item => resourcePurpose(item) === "resource_pack");
  const visibleRows = visibleApps.filter(item => resourcePurpose(item) !== "resource_pack");
  const wantsFaces = tabVisible("market") && marketMode==="watchface" &&
    (filteredMarketFaces.length-faceLimit < 160 || !!marketQuery.trim() || marketTagsSelected.length>0);
  const wantsApps = tabVisible("market") && showAppResults &&
    (filteredMarketApps.length-appLimit < 160 || !!appSearch.trim() || !!appFilter);
  // Demand is specific to the current end of the list. Never reuse it for another page.
  React.useEffect(()=>{facePager?.setWanted(wantsFaces ? marketFaces.length : null)},[wantsFaces,marketFaces.length,facePager?.setWanted]);
  React.useEffect(()=>{appPager?.setWanted(wantsApps ? marketApps.length : null)},[wantsApps,marketApps.length,appPager?.setWanted]);
  const mountedFaces = useMemo(() => filteredMarketFaces.slice(0, faceLimit), [filteredMarketFaces, faceLimit]);
  return (
            // 独立层叠上下文，常驻的模糊层和折叠标题始终在子页下方。
            <div aria-hidden={!mainVisible || undefined} inert={!mainVisible || undefined}
              className={`absolute inset-0 z-0 flex flex-col overflow-hidden bg-[var(--pf-page)] ${mainVisible ? "" : "pointer-events-none"}`}>


              {/* 全局顶栏：无遮罩 2 层裁切高度纯渐进模糊（常驻热备不销毁离屏缓冲），
                  大标题回归滚动流内部 1:1 滚动，这里只留折叠后居中的小标题。 */}
              <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
                <span className="pf-frost pf-frost-1" />
                <span className="pf-frost pf-frost-2" />
              </div>
              {TAB_TITLES[activeTab] && (
                <div
                  ref={collapseSmallRef}
                  className="pf-title-small absolute z-[31] pointer-events-none whitespace-nowrap pf-fs-19 font-semibold text-[var(--pf-ink)] tracking-tight leading-none"
                  style={{ visibility: mainVisible ? "visible" : "hidden", top: TITLE_END_TOP, left: 0, right: 0, textAlign: "center" }}
                >
                  {TAB_TITLES[activeTab]}
                </div>
              )}
              
              {/* Tab 1: 首页 */}
              {visited.has("home") && (
                <div key="tab-home" {...tabHiddenProps("home")} ref={tabHomeScroll.ref} onScroll={e => {
                  tabHomeScroll.onScroll(e);
                  if (tabVisible("home")) handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 max-[350px]:px-4 safe-top-tab pb-24">
                  <button
                    type="button"
                    onClick={openDeviceDrawer}
                    data-tab-item="" data-tour="device"
                    className={`self-center max-w-full shrink-0 inline-flex items-center gap-2 px-4 min-h-11 py-2 bg-[var(--pf-card)] rounded-full pf-card-border pf-press ${isDeviceSwitchingAnim ? "ring-2 ring-[var(--pf-primary)]" : ""}`}
                  >
                    <span className={`pf-light size-2 shrink-0 rounded-full ${isDeviceConnected ? "bg-[var(--pf-ok-solid)]" : linkRetrying ? "bg-[var(--pf-amber-solid)]" : "bg-[var(--pf-muted)]"}`} />
                    <span key={isDeviceConnected ? selectedDevice.id : String(linkRetrying)} className="pf-tab-fade min-w-0 truncate pf-fs-14 font-medium">
                      {isDeviceConnected ? formatCleanDeviceName(selectedDevice.name, selectedDevice.model) : linkRetrying ? "重连中" : "连接"}
                    </span>
                    {isDeviceConnected && selectedDevice.battery != null && (
                      <span key={selectedDevice.battery} className="pf-tab-fade shrink-0 inline-flex items-center gap-1 pf-meta">
                        <Lightning className="size-3.5" weight="fill" />
                        {fmtBattery(selectedDevice.battery)}%
                      </span>
                    )}
                    <CaretRight className="size-4 shrink-0 text-[var(--pf-muted)]" />
                  </button>
                  <div className="my-auto shrink-0 py-4">
                    {/* 全屏唯一品牌主色 Hero：「安装已购资源」是首页第一动作 */}
                    <button
                      type="button"
                      onClick={openPaidFlow}
                      data-tab-item="" data-tour="paid"
                      className="w-full min-h-[168px] rounded-3xl p-6 max-[350px]:p-4 bg-[var(--pf-primary-solid)] text-white shadow-[0_10px_28px_rgba(67,97,238,0.22)] flex flex-col justify-between text-left pf-press-card cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-4 max-[350px]:gap-2">
                        <div className="min-w-0">
                          <h2 className="pf-fs-22 font-bold text-white tracking-tight leading-tight">
                            安装已购资源
                          </h2>
                          <p className="pf-fs-13 font-medium text-white mt-1.5">
                            {paidBound
                              ? paidUpdateCount > 0
                                ? `${paidUpdateCount} 个资源可更新`
                                : "查看并一键安装"
                              : "绑定爱发电同步已购资源"}
                          </p>
                        </div>
                        <span className="w-11 h-11 shrink-0 rounded-2xl bg-white/15 text-white flex items-center justify-center">
                          {paidBound ? (
                            <Watch weight="bold" className="w-5 h-5" />
                          ) : (
                            <CrownSimple weight="bold" className="w-5 h-5" />
                          )}
                        </span>
                      </div>

                      <span className="inline-flex items-center gap-1.5 text-white pf-fs-14 font-semibold self-start">
                        {paidBound
                          ? paidUpdateCount > 0
                            ? "更新"
                            : "查看"
                          : "绑定"}
                        <CaretRight className="w-3.5 h-3.5 stroke-[2.5]" />
                      </span>
                    </button>

                    {/* 中间：视频 / 景深 / 照片入口；vivo 不支持这些，首页只留「安装已购资源」。
                        三卡退居第二梯队：中性图标 + 收紧高度，品牌蓝留给主卡独占。 */}
                    {deviceVendor() !== "vivo" && (
                      <div
                        data-tab-list="" data-tour="creative"
                        className="mt-4 grid grid-cols-2 grid-rows-2 gap-3 h-[132px] rounded-3xl"
                      >
                        <button
                          type="button"
                          onClick={openVideoFlow}
                          data-tour="video"
                          className="relative overflow-hidden row-span-2 h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col justify-between pf-press-card cursor-pointer group"
                        >
                          <span className="w-11 h-11 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                            <VideoCamera className="w-5 h-5" weight="bold" />
                          </span>
                          <h3 className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-tight">
                            视频表盘
                          </h3>
                        </button>

                        <button
                          type="button"
                          onClick={openDepthFlow}
                          data-tour="depth"
                          className="h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl px-2 flex items-center justify-center pf-press-card cursor-pointer group"
                        >
                          <div className="flex items-center justify-center gap-3 max-[380px]:gap-1.5">
                            <span className="w-10 h-10 max-[380px]:size-8 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                              <Stack className="w-5 h-5" weight="bold" />
                            </span>
                            <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)] tracking-tight leading-tight whitespace-nowrap">
                              景深表盘
                            </h3>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={openPhotoTemplatesFlow}
                          data-tour="photo"
                          className="h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl px-2 flex items-center justify-center pf-press-card cursor-pointer group"
                        >
                          <div className="flex items-center justify-center gap-3 max-[380px]:gap-1.5">
                            <span className="w-10 h-10 max-[380px]:size-8 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                              <Images className="w-5 h-5" weight="bold" />
                            </span>
                            <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)] tracking-tight leading-tight whitespace-nowrap">
                              相册表盘
                            </h3>
                          </div>
                        </button>
                      </div>
                    )}

                    {/* 底部：本地资源安装次级横条（受开关控制） */}
                    {enableLocalInstall && (
                      <button
                        type="button"
                        data-tab-item="" onClick={handleLocalInstall}
                        className="mt-3 w-full flex items-center gap-3 px-4 py-3 max-[380px]:gap-2 max-[380px]:px-3 text-left rounded-3xl bg-[var(--pf-card)] pf-card-border pf-press cursor-pointer shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                      >
                        <span aria-hidden="true" className="size-10 max-[380px]:size-8 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                          <FolderOpen className="size-5" weight="bold" />
                        </span>
                        <span className="min-w-0 flex-1 whitespace-nowrap">
                          <span className="block pf-fs-16 font-semibold leading-tight text-[var(--pf-ink)]">
                            本地资源安装
                          </span>
                          <span className="block mt-1 pf-fs-13 font-normal leading-snug text-[var(--pf-muted)]">
                            表盘、快应用、模块和资源包
                          </span>
                        </span>
                        <CaretRight aria-hidden="true" className="size-4 shrink-0 text-[var(--pf-muted)]" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 2: 集市（免费表盘） */}
              {visited.has("market") && (() => {
                const tagLabel =
                  marketTagsSelected.length === 0
                    ? "全部"
                    : marketTagsSelected.length === 1
                      ? marketTagsSelected[0]
                      : `已选 ${marketTagsSelected.length}`;
                return (
                <CoverPlaybackVisible.Provider value={tabVisible("market") && marketMode === "watchface"}>
                <div data-paid-display={paidSnapshotStatus} data-pf-market="" key="tab-market" {...tabHiddenProps("market")} ref={tabMarketScroll.ref} onScroll={e => {
                  tabMarketScroll.onScroll(e);
                  if (tabVisible("market")) handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab pb-24">
                  {/* 大标题行：与其他页面同一套写法（h1 自带 52px 高、文字顶部对齐） */}
                  <div className="h-[52px] shrink-0 flex items-center justify-between gap-3">
                    <h1
                      ref={tabVisible("market") ? collapseTitleRef : undefined}
                      className="pf-title-big ml-2 h-[52px] shrink-0 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.market}
                    </h1>
                  </div>

                  {/* 分栏取决于设备和目录，不受搜索结果影响。 */}
                  <div role="group" aria-label="集市分类" style={{ gridTemplateColumns: `repeat(${marketSections.length}, minmax(0, 1fr))` }} className="pf-segments grid gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)] mb-3 shrink-0">
                    {marketSections.map(m => {
                      const active = marketMode === m;
                      const label = resourcePurposeLabels[m];
                      const hasDot =
                        m === "watchface"
                          ? marketUpdateCount > 0
                          : marketAppUpdates.purposes?.has(m);
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={active}
                          onClick={() => switchMarketMode(m)}
                          className={`min-h-9 rounded-full pf-fs-14 transition-colors cursor-pointer ${
                            active
                              ? "bg-[var(--pf-seg-on)] text-[var(--pf-ink)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] font-semibold"
                              : "text-[var(--pf-muted)] font-medium"
                          }`}
                        >
                          <span className="relative inline-block">
                            {label}
                            {hasDot && (
                              <span
                                role="img"
                                aria-label="有更新"
                                className="absolute -top-0.5 -right-2 w-1.5 h-1.5 rounded-full bg-[var(--pf-amber-solid)]"
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>


                    {/* 搜索 + 筛选胶囊同一排（高度统一 44px；表盘与快应用共用） */}
                    <div ref={marketTagWrapRef} className="relative z-30 flex items-center gap-2 mb-4 shrink-0">
                      <div className="relative flex-1 min-w-0">
                        <MagnifyingGlass className="w-4 h-4 text-[var(--pf-muted)] stroke-[2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          value={marketMode !== "watchface" ? marketAppQuery : marketQuery}
                          onChange={e =>
                            (marketMode !== "watchface" ? setMarketAppQuery : setMarketQuery)(e.target.value)
                          }
                          aria-label={marketMode === "resource_pack" ? "搜索资源包" : marketMode === "watchface" ? "搜索作品" : "搜索应用或扩展"}
                          placeholder={marketMode === "resource_pack" ? "搜索资源包" : appFilter === ALL_MODULES ? "搜索模块" : "搜索作品"}
                          inputMode="search"
                          enterKeyHint="search"
                          className="w-full h-11 pl-9 pr-11 rounded-full bg-[var(--pf-control-bg)] border border-[var(--pf-control-bd)] pf-fs-14 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-muted)] outline-none"
                        />
                        {(marketMode !== "watchface" ? marketAppQuery : marketQuery).length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              (marketMode !== "watchface" ? setMarketAppQuery : setMarketQuery)("")
                            }
                            aria-label="清空搜索"
                            className="absolute right-0 top-1/2 -translate-y-1/2 size-11 rounded-full flex items-center justify-center text-[var(--pf-muted)] pf-press cursor-pointer"
                          >
                            <X className="w-3 h-3 stroke-[2.4]" />
                          </button>
                        )}
                      </div>
                      {marketMode === "watchface" ? (
                        !marketError && marketLoaded && (marketTags.length > 0 || hasModules) && (
                          <button
                            type="button"
                            onClick={() => setMarketTagMenu(v => !v)}
                            aria-haspopup="dialog"
                            aria-expanded={marketTagMenu}
                            aria-controls={marketTagMenu ? "market-filter-panel" : undefined}
                            className={`shrink-0 max-w-[36%] min-w-0 h-11 px-3 rounded-full border flex items-center justify-center gap-1.5 pf-fs-13 font-medium tracking-tight pf-press cursor-pointer ${
                              marketTagsSelected.length > 0
                                ? "border-[var(--pf-primary-25)] bg-[var(--pf-primary-5)] text-[var(--pf-primary)]"
                                : "border-[var(--pf-control-bd)] bg-[var(--pf-control-bg)] text-[var(--pf-ink)]"
                            }`}
                          >
                            <span className="truncate">{tagLabel}</span>
                            <CaretDown
                              className={`w-3.5 h-3.5 stroke-[2] shrink-0 transition-transform duration-200 ${
                                marketTagsSelected.length > 0
                                  ? "text-[var(--pf-primary)]"
                                  : "text-[var(--pf-muted)]"
                              } ${marketTagMenu ? "rotate-180" : ""}`}
                            />
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => setMarketAppCatMenu(v => !v)}
                          aria-haspopup="dialog"
                          aria-expanded={marketAppCatMenu}
                          aria-controls={marketAppCatMenu ? "market-filter-panel" : undefined}
                          className={`shrink-0 max-w-[36%] min-w-0 h-11 px-3 rounded-full border flex items-center justify-center gap-1.5 pf-fs-13 font-medium tracking-tight pf-press cursor-pointer ${
                            marketAppCat
                              ? "border-[var(--pf-primary-25)] bg-[var(--pf-primary-5)] text-[var(--pf-primary)]"
                              : "border-[var(--pf-control-bd)] bg-[var(--pf-control-bg)] text-[var(--pf-ink)]"
                          }`}
                        >
                          <span className="truncate">{marketAppCat === ALL_MODULES ? "全部模块" : marketAppCat === "Canopus 模块" ? "模块" : marketAppCat === "表盘原生应用" ? "原生应用" : marketAppCat ?? "全部"}</span>
                          <CaretDown
                            className={`w-3.5 h-3.5 stroke-[2] shrink-0 transition-transform duration-200 ${
                              marketAppCat ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"
                            } ${marketAppCatMenu ? "rotate-180" : ""}`}
                          />
                        </button>
                      )}

                      {marketMode === "watchface" &&
                        !marketError &&
                        marketLoaded &&
                        marketTagMenu &&
                        (marketTags.length > 0 || hasModules) && (
                        <MarketFilterPopover anchor={marketTagWrapRef} label="筛选表盘" onClose={closeMarketFilters}>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleMarketTag(null)}
                              className={`min-h-8 min-w-16 py-1 max-w-full [overflow-wrap:anywhere] px-3 rounded-full pf-fs-14 font-medium pf-press cursor-pointer ${
                                marketTagsSelected.length === 0
                                  ? "bg-[var(--pf-primary-solid)] text-white"
                                  : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                              }`}
                            >
                              全部
                            </button>
                            {marketTags.map(tag => {
                              const active = marketTagsSelected.includes(tag);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => toggleMarketTag(tag)}
                                  className={`min-h-8 min-w-16 py-1 max-w-full [overflow-wrap:anywhere] px-3 rounded-full pf-fs-14 font-medium pf-press cursor-pointer ${
                                    active
                                      ? "bg-[var(--pf-primary-solid)] text-white"
                                      : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                                  }`}
                                >
                                  {tag}
                                </button>
                              );
                            })}
                            {marketTagsSelected.length > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleMarketTag(null)}
                                className="min-h-8 min-w-16 py-1 max-w-full [overflow-wrap:anywhere] px-3 rounded-full pf-fs-14 font-medium border border-[var(--pf-bd-10)] text-[var(--pf-muted)] pf-press cursor-pointer"
                              >
                                重置
                              </button>
                            )}
                          </div>
                        </MarketFilterPopover>
                      )}

                      {marketMode !== "watchface" && marketAppCatMenu && (
                        <MarketFilterPopover anchor={marketTagWrapRef} label="筛选作品" compact onClose={closeMarketFilters}>
                          <div className="flex flex-wrap items-center gap-1.5 max-h-64 overflow-y-auto">
                            {marketCategories.map(cat => {
                              const active = cat === "全部" ? marketAppCat === null : marketAppCat === cat;
                              return (
                                <button
                                  key={cat}
                                  aria-pressed={active}
                                  type="button"
                                  onClick={() => {
                                    setMarketAppCat(cat === "全部" ? null : cat);
                                    setMarketAppCatMenu(false);
                                  }}
                                  className={`min-h-8 min-w-16 py-1 max-w-full [overflow-wrap:anywhere] px-3 rounded-full pf-fs-14 font-medium pf-press cursor-pointer ${
                                    active
                                      ? "bg-[var(--pf-primary-solid)] text-white"
                                      : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                                  }`}
                                >
                                  {cat}
                                </button>
                              );
                            })}
                          </div>
                        </MarketFilterPopover>
                      )}
                    </div>

                  {/* Banner：后台配置，滑动切换；点它去付费表盘（或后台填的链接）—— 只在表盘分类显示 */}
                  {marketMode === "watchface" && !marketQuery.trim() && !marketTagsSelected.length && marketBanners.length > 0 && (
                    <div className="mb-4 shrink-0 overflow-hidden">
                      <div
                        ref={marketBannerRef}
                        onScroll={() => {
                          const el = marketBannerRef.current;
                          if (!el) return;
                          const step = el.clientWidth + 12;
                          setMarketBannerIndex(
                            Math.max(0, Math.min(marketBanners.length - 1, Math.round(el.scrollLeft / step)))
                          );
                        }}
                        data-rb="x" className="flex gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory"
                      >
                        {marketBanners.map((b, index) => (
                          <button
                            key={b.id}
                            type="button"
                            aria-label={`推荐作品 ${index + 1}`}
                            onClick={e => openMarketBanner(e, b)}
                            className="shrink-0 w-full snap-center rounded-3xl overflow-hidden bg-[var(--pf-bg-5)] cursor-pointer pf-press-card"
                          >
                            <div className="w-full aspect-[2.35/1]">
                              <img
                                src={b.imageUrl}
                                alt=""
                                loading="lazy"
                                className="w-full h-full block object-cover"
                              />
                            </div>
                          </button>
                        ))}
                      </div>
                      {marketBanners.length > 1 && (
                        <div className="flex justify-center items-center gap-1.5 mt-2.5">
                          {marketBanners.map((b, i) => (
                            <span
                              key={b.id}
                              className={`h-1.5 rounded-full transition-all duration-200 ${
                                i === marketBannerIndex ? "w-4 bg-[var(--pf-primary-solid)]" : "w-1.5 bg-[var(--pf-bg-15)]"
                              }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* —— 快应用：一行一个卡片，整卡点进详情，右侧按钮单独安装 —— */}
                  {showAppResults && (
                    <>
                      {(marketAppsLoading && (!marketAppsLoaded || !marketApps.length)) || (appPager.more && !filteredMarketApps.length) ? (
                        <LoadingState label="正在加载…" centered />
                      ) : marketAppsError ? (
                        <LoadError message={marketAppsError} onRetry={() => void loadMarketApps()} />
                      ) : null}

                      {!searchAll && !marketAppsLoading && !marketAppsError && marketAppsLoaded && !appPager?.more && filteredMarketApps.length === 0 && (
                        <EmptyState title={marketAppQuery.trim() || marketAppCat ? "没有找到相关作品" : `暂无适配的${resourcePurposeLabels[marketMode]}`}>
                          {(marketAppCat || marketAppQuery.trim()) && (
                            <PfButton aria-label="清除搜索和筛选" variant="secondary" onClick={() => {
                              setMarketAppQuery("");
                              setMarketAppCat(null);
                              setMarketAppCatMenu(false);
                            }}>重置</PfButton>
                          )}
                        </EmptyState>
                      )}

                      {!marketAppsError && visiblePacks.length > 0 && (
                        <div data-tab-list="" aria-label="资源包" className="grid grid-cols-2 gap-x-3 gap-y-4 mb-4">
                          {visiblePacks.map(pack => (
                            <button key={pack.id} type="button" onClick={() => openMarketFace(pack)}
                              className="flex flex-col items-center min-w-0 cursor-pointer pf-press">
                              <span className="relative w-full block overflow-hidden rounded-2xl pb-[66.6667%]">
                                {pack.coverUrl ? (
                                  <img src={pack.coverUrl} alt="" loading="lazy" decoding="async"
                                    className="absolute inset-0 block size-full object-contain" />
                                ) : <Package className="absolute inset-0 m-auto size-8 text-[var(--pf-muted)]" />}
                              </span>
                              <span className="mt-2 w-full truncate pf-fs-14 font-semibold">{pack.name}</span>
                              {isMarketFaceOwned(pack, marketOwnedProducts)
                                ? <span className="pf-fs-13 text-[var(--pf-ok)]">{pack.has_update ? "可更新" : "已解锁"}</span>
                                : <MarketCardPrice face={pack} ownedPaid={undefined} memberTier={memberTier} />}
                            </button>
                          ))}
                        </div>
                      )}

                      {!marketAppsError && visibleRows.length > 0 && (
                        <div data-tab-list="" className="flex flex-col">
                          {visibleRows.map(app => {
                            const paid = isPaidMarketFace(app);
                            const method = marketInstallLabel(app);
                            const isNative = method === "表盘原生应用";
                            const isQuick = method === "快应用";
                            const { ownedPaid, ownedVariant, isPurePluginPaid, firmwareReason, blockedHere, compatible } =
                              marketInstallState(app, ctx);
                            const buying = paid && !ownedPaid;
                            const pkg = isQuick
                              ? ((paid && ownedPaid && ownedVariant
                                  ? (resourcePackage(ownedVariant) ?? resourcePackage(ownedPaid))
                                  : null) ?? resourcePackage(app))
                              : null;
                            const quickAppInstalled = isMarketQuickAppInstalled(pkg, !!(paid ? ownedVariant?.installed : app.installed), ctx);
                            const installedDial = isNative ? findInstalledDialForMarketFace(app, ownedPaid, ownedVariant) : null;
                            const hasKnownDialId = !!(app.watchfaceId || "").trim() ||
                              !!(ownedVariant?.packages ?? []).some(p => (p.watchface_id || "").trim());
                            const isNativeLiveKnown = isNative && device.dialsLive && hasKnownDialId;
                            const isInstalled = isNative
                              ? !!(paid ? ownedVariant?.installed : app.installed) && (!isNativeLiveKnown || !!installedDial)
                              : isQuick ? quickAppInstalled : !!(paid ? ownedVariant?.installed : app.installed);
                            const hasUpdate = isInstalled && (paid ? !!ownedVariant?.has_update : !!app.has_update);
                            const uninstalling = uninstallingId === app.id || (!!pkg && uninstallingQuickAppPkg === pkg);
                            const reason = firmwareReason ||
                              (blockedHere || (isDeviceConnected && !compatible) || (ownedPaid && isDeviceConnected && !ownedVariant && !isPurePluginPaid)
                                ? (ownedPaid ? "已购，暂不适配此设备" : "暂不适配此设备") : null);
                            const mixed = !!appSearch.trim() || appFilter === ALL_MODULES;
                            const brief = reason || (mixed ? method : marketAppBrief(app.description)) || (isQuick ? "暂无简介" : method);
                            const triggerInstall = () => {
                              if (reason) showToast(reason, "error");
                              else if (buying && (!isQuick || app.ext?.resourceProfile)) openMarketFace(app);
                              else if (buying) openMarketPurchase(app);
                              else if (!paid) startMarketInstall(app);
                              else if (!isDeviceConnected) {
                                showToast("请先连接设备", "info");
                                openDeviceDrawer();
                              } else if (ownedPaid && (ownedVariant || isPurePluginPaid)) {
                                runPaidInstall(ownedPaid, ownedVariant ?? null);
                              }
                            };
                            const canReinstall = !buying && !reason && (!paid || !isDeviceConnected || (!!ownedPaid && (!!ownedVariant || isPurePluginPaid)));
                            const moreItems: ActionMenuItem[] = [];
                            if (isNative && isInstalled && !buying) {
                              if (installedDial && !installedDial.isCurrent) {
                                moreItems.push({
                                  label: "去激活",
                                  ariaLabel: `去激活 ${app.name}`,
                                  onSelect: () => handleSetCurrentDial(installedDial),
                                });
                              }
                              if (canReinstall) {
                                moreItems.push({
                                  label: "重新安装",
                                  ariaLabel: `重新安装 ${app.name}`,
                                  onSelect: triggerInstall,
                                });
                              }
                              if (installedDial) {
                                moreItems.push({
                                  label: "卸载",
                                  ariaLabel: `卸载 ${app.name}`,
                                  danger: true,
                                  onSelect: () => requestUninstallDial(installedDial),
                                });
                              }
                            } else if (isQuick && isInstalled && !buying) {
                              if (canReinstall) {
                                moreItems.push({
                                  label: "重新安装",
                                  ariaLabel: `重新安装 ${app.name}`,
                                  onSelect: triggerInstall,
                                });
                              }
                              if (pkg && (!invoke || quickAppsLive && installedPkgs?.has(pkg))) {
                                moreItems.push({
                                  label: "卸载",
                                  ariaLabel: `卸载 ${app.name}`,
                                  danger: true,
                                  onSelect: () => requestUninstallMarketApp(app, pkg),
                                });
                              }
                            }

                            let actionLabel: string | undefined;
                            let actionVariant: PfListActionVariant = "primary";
                            let onAction: ((e: React.MouseEvent<HTMLButtonElement>) => void) | undefined;
                            let actionDisabled = false;
                            let actionSoftDisabled = false;
                            if (buying && (reason || !isDeviceConnected)) {
                              actionLabel = "查看详情";
                              actionVariant = "secondary";
                              onAction = e => { e.stopPropagation(); openMarketFace(app); };
                            } else if (buying) {
                              actionLabel = !isQuick || app.ext?.resourceProfile ? "查看详情" : "去爱发电";
                              actionVariant = "gold-soft";
                              actionDisabled = uninstalling;
                              actionSoftDisabled = !uninstalling && !!reason;
                              onAction = (e) => { e.stopPropagation(); triggerInstall(); };
                            } else if (isNative && isInstalled && !hasUpdate) {
                              if (installedDial && !installedDial.isCurrent) {
                                actionLabel = "去激活";
                                actionVariant = "secondary";
                                actionDisabled = uninstalling;
                                onAction = (e) => { e.stopPropagation(); handleSetCurrentDial(installedDial); };
                              }
                            } else if (!isInstalled || hasUpdate) {
                              actionLabel = isInstalled && hasUpdate ? "更新" : "安装";
                              actionVariant = hasUpdate ? "update" : paid && ownedPaid ? "owned" : "primary";
                              actionDisabled = uninstalling;
                              actionSoftDisabled = !uninstalling && !!reason;
                              onAction = (e) => { e.stopPropagation(); triggerInstall(); };
                            }

                            return (
                            <div
                              key={app.id}
                              className="relative w-full flex items-center gap-3 py-3.5 text-left"
                            >
                              <AppIconFrame src={app.coverUrl} size={48} />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <button type="button" onClick={() => openMarketFace(app)}
                                    className="block min-w-0 text-left pf-title truncate after:absolute after:inset-0">
                                    {app.name}
                                  </button>
                                </div>
                                {!reason && !mixed && hasUpdate && (app.latestChangelog ?? ownedPaid?.latestChangelog)?.summary?.trim()
                                  ? <UpdateSummary latest={app.latestChangelog ?? ownedPaid?.latestChangelog} />
                                  : <p className="pf-meta mt-1 truncate">{mixed ? resourcePurposeLabels[resourcePurpose(app)] + "　" : ""}{brief}</p>}
                              </div>
                              <PfListActions
                                className="relative z-10"
                                name={app.name}
                                label={uninstalling ? "卸载中" : actionLabel}
                                variant={actionVariant}
                                disabled={actionDisabled}
                                softDisabled={actionSoftDisabled}
                                moreDisabled={uninstalling}
                                title={reason ?? undefined}
                                onAction={onAction}
                                onMore={moreItems.length > 0 ? (e) => {
                                  e.stopPropagation();
                                  openActionMenu(e.currentTarget, `market-qa:${app.id}`, "快应用操作", moreItems);
                                } : undefined}
                              />
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {marketMode === "watchface" && (
                    <>
                  {marketLoading && (!marketLoaded || !marketFaces.length) ? (
                    <LoadingState label="正在加载…" centered />
                  ) : marketError ? (
                    <LoadError message={marketError} onRetry={() => void loadMarket()} />
                  ) : null}

                  {!marketLoading && !marketError && marketLoaded && !facePager?.more && filteredMarketFaces.length === 0 &&
                    (!searchAll || (!marketAppsLoading && !marketAppsError && marketAppsLoaded && !appPager.more && !filteredMarketApps.length)) && (
                    <EmptyState title={marketQuery.trim() || marketTagsSelected.length ? (searchAll ? "没有找到相关作品" : "没有找到相关表盘") : "暂无适配的表盘"}>
                      {(marketQuery.trim() || marketTagsSelected.length > 0) && (
                        <PfButton aria-label="清除搜索和筛选" variant="secondary" onClick={() => { setMarketQuery(""); toggleMarketTag(null); }}>
                          重置
                        </PfButton>
                      )}
                    </EmptyState>
                  )}

                  {!marketError && filteredMarketFaces.length > 0 && (
                    <MarketFaceGrid
                      columns={marketColumns === 2 ? 2 : 3}
                      faces={mountedFaces}
                      ownedProducts={marketOwnedProducts}
                      memberTier={memberTier}
                      onOpenFace={openMarketFace}
                    />
                  )}
                    </>
                  )}
                </div>
                </CoverPlaybackVisible.Provider>
                );
              })()}

              {visited.has("plugins") && (
                <div key="tab-plugins" {...tabHiddenProps("plugins")} ref={tabPluginsScroll.ref} onScroll={e => {
                  tabPluginsScroll.onScroll(e);
                  if (tabVisible("plugins")) handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab">
                  <div className="flex h-[52px] shrink-0">
                  <h1 ref={tabVisible("plugins") ? collapseTitleRef : undefined}
                    className="pf-title-big ml-2 h-[52px] pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none">
                    {TAB_TITLES.plugins}
                  </h1>
                  </div>
                  <PluginMarketTab bottomInset={bottomBarH || 68} onOpenManage={openPluginManage} onOpenPluginDetail={openPluginDetail}
                    onOpenMarketDetail={openMarketPluginDetail} onOpenPluginRun={openPluginRun} onToast={showToast} />
                </div>
              )}

              {/* 设备 */}
              {visited.has("manage") && (() => {
                const { section, dialsLive, appsLive, carrier } = device;
                const listedApps = quickApps.filter(app => device.quick(app.packageName)?.purpose === "app");
                const openDialMenu = (event: React.MouseEvent<HTMLButtonElement>, dial: InstalledDial) => {
                  const linked = carrier(dial.id);
                  if (linked) device.reveal(linked);
                  else openDialActionMenu(event, dial);
                };
                /** 进入「我的表盘」画廊：凡是通过盘坊安装有本机留档（含 Lua）或视频作品的表盘都展示预览 */
                const isDialInGallery = (d: InstalledDial) =>
                  !carrier(d.id) && (!invoke || !!archivedIds.current[d.id] || !!videoDialProjects[d.id] || !!editorFor("dial", d.id));
                const currentDial = dials.find(d => d.isCurrent) || null;
                const galleryDials = dials.filter(isDialInGallery);
                const compactDials = dials.filter(d => !isDialInGallery(d) && !carrier(d.id));
                const activators = dials.filter(d => carrier(d.id));
                const ordinary = dials.filter(d => !carrier(d.id));
                /**
                 * 管理页自己的实时设备屏幕：型号/名称能推算就立刻用新规格，
                 * 否则用已加载留档预览的真实宽高，再兜底集市规格 / 演示屏。
                 * 不读编辑页的 canvasScreen，避免切换设备时沿用旧设备比例。
                 */
                const manageBaseScreen: ScreenInfo = (() => {
                  const inferred = inferDeviceScreen({
                    model: connected.current.model || selectedDevice.model,
                    name: selectedDevice.name
                  });
                  if (inferred) return inferred;
                  const addr = connected.current.addr || selectedDevice.id || "";
                  for (const d of dials) {
                    const entry = archivePreviews[deviceDialKey(addr, d.id)];
                    if (entry && entry.width > 0 && entry.height > 0) {
                      return screenInfoFromSize(entry.width, entry.height);
                    }
                  }
                  if (marketScreen && marketScreen[0] > 0 && marketScreen[1] > 0) {
                    return screenInfoFromSize(marketScreen[0], marketScreen[1]);
                  }
                  return DEMO_SCREEN;
                })();
                const manageFallbackScreen: [number, number] = [
                  manageBaseScreen.width,
                  manageBaseScreen.height
                ];
                /** 主舞台按当前主表盘的真实规格走，居中更大气 */
                const heroScreenTuple = currentDial
                  ? getManageDialScreen(currentDial, manageFallbackScreen)
                  : manageFallbackScreen;
                const heroScreen = screenInfoFromSize(heroScreenTuple[0], heroScreenTuple[1]);
                const heroFrame = frameSizeFor(heroScreen, 120, 132);
                const heroImgScale = previewImageScale(heroScreenTuple);
                const hasUpdate = (d: InstalledDial) =>
                  paidUpdateDials.has(d.id) || marketUpdateDials.has(d.id);
                /** 快捷更新：顶卡、画廊、紧凑行共用 */
                const renderUpdatePill = (d: InstalledDial) => {
                  if (!dialsLive) return null;
                  const paid = paidUpdateDials.get(d.id);
                  const market = marketUpdateDials.get(d.id);
                  const reason = !paid && market ? marketFirmwareMatch(market)?.reason : null;
                  if (reason) {
                    return (
                      <button type="button" disabled title={reason} aria-label={reason}
                        className="shrink-0 pf-fs-12 font-medium rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-muted)] px-2 py-0.5">
                        无法更新
                      </button>
                    );
                  }
                  if (!paid && !market) return null;
                  return (
                    <PfButton
                      size="xs"
                      variant="update"
                      aria-label={`更新 ${d.name}`}
                      onClick={e => {
                        e.stopPropagation();
                        if (paid) runPaidInstall(paid.product, paid.variant);
                        else if (market) startMarketInstall(market);
                      }}
                    >
                      更新
                    </PfButton>
                  );
                };
                /** 主卡与画廊共用的真实预览图（视频作品再补一层透明时间叠层） */
                const renderPreview = (d: InstalledDial, imgScale: number) => {
                  const src = getManageDialPreview(d);
                  const overlay = getManageDialOverlay(d);
                  if (!src) {
                    return (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <Watch className="w-7 h-7 text-white/30" />
                      </div>
                    );
                  }
                  return (
                    <>
                      <img
                        src={src}
                        alt={d.name}
                        draggable={false}
                        className="absolute inset-0 w-full h-full object-cover"
                        style={imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined}
                      />
                      {overlay && (
                        <img
                          src={overlay}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
                          style={imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined}
                        />
                      )}
                    </>
                  );
                };
                /** 长按表盘：在元素下方弹出操作菜单（450ms，移动超过 8px 取消） */
                const openDialMenuAtRect = (dial: InstalledDial, r: DOMRect) => {
                  const MENU_W = 144;
                  const MENU_H = 152;
                  const gap = 8;
                  setActionSheetPos({
                    left: Math.max(gap, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - gap)),
                    top:
                      r.bottom + 4 + MENU_H > window.innerHeight - gap
                        ? Math.max(gap, r.top - MENU_H - 4)
                        : r.bottom + 4
                  });
                  setActiveActionSheetDial(dial);
                };
                const cancelDialLongPress = () => {
                  if (manageLongPressRef.current !== null) {
                    window.clearTimeout(manageLongPressRef.current);
                    manageLongPressRef.current = null;
                  }
                  manageLongPressStartRef.current = null;
                };
                const startDialLongPress = (
                  e: React.PointerEvent<HTMLDivElement>,
                  dial: InstalledDial
                ) => {
                  if (!dialsLive || manageEditing) return;
                  manageLongPressedRef.current = false;
                  manageLongPressStartRef.current = { x: e.clientX, y: e.clientY };
                  const el = e.currentTarget;
                  if (manageLongPressRef.current !== null) {
                    window.clearTimeout(manageLongPressRef.current);
                  }
                  manageLongPressRef.current = window.setTimeout(() => {
                    manageLongPressRef.current = null;
                    manageLongPressedRef.current = true;
                    openDialMenuAtRect(dial, el.getBoundingClientRect());
                  }, 450);
                };
                const moveDialLongPress = (e: React.PointerEvent<HTMLDivElement>) => {
                  const start = manageLongPressStartRef.current;
                  if (!start) return;
                  if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) {
                    cancelDialLongPress();
                  }
                };
                const refetchDials = () => {
                  if (invoke && connected.current.addr) void refreshDials(connected.current.addr);
                };
                return (
                  <div key="tab-manage" {...tabHiddenProps("manage")} ref={tabManageScroll.ref} onScroll={e => {
                    tabManageScroll.onScroll(e);
                    if (tabVisible("manage")) handleTabScroll(e);
                  }} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab pb-24">
                    {/* 顶行：与其他一级页完全同款的大标题（52px 高、文字顶对齐、与内容对齐） */}
                    <h1
                      ref={tabVisible("manage") ? collapseTitleRef : undefined}
                      className="pf-title-big ml-2 h-[52px] shrink-0 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none whitespace-nowrap"
                    >
                      {TAB_TITLES.manage}
                    </h1>

                    {!device.online && dials.length === 0 && quickApps.length === 0 && !device.works.length ? (
                      <section className="pf-tab-fade my-auto w-full max-w-xs self-center pb-10 flex flex-col items-center text-center">
                        <div
                          aria-hidden="true"
                          className="grid size-14 place-items-center rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-55)]"
                        >
                          {linkRetrying || connectingId ? (
                            <CircleNotch className="size-7 animate-spin text-[var(--pf-primary)]" />
                          ) : (
                            <Watch className="size-7" weight="duotone" />
                          )}
                        </div>
                        <p className="mt-3.5 pf-fs-15 font-medium text-[var(--pf-i-70)] leading-snug">
                          {linkRetrying ? "正在自动重连…" : connectingId ? "正在连接…" : "连接后可管理资源"}
                        </p>
                        <PfButton
                          size="sm"
                          className="mt-4 min-w-[104px] px-6"
                          variant={linkRetrying ? "secondary" : "primary"}
                          onClick={openDeviceDrawer}
                        >
                          {linkRetrying ? "切换" : "连接"}
                        </PfButton>
                      </section>
                    ) : (
                      <div className={`transition-opacity duration-300 ${isDeviceSwitchingAnim ? "opacity-75" : "opacity-100"}`}>
                        <div data-tab-item="" className="bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 mb-4">
                          <div className="flex items-center justify-center gap-[clamp(16px,8vw,36px)] py-4">
                          <div className="shrink-0 h-[136px] w-24 flex items-center justify-center">
                            <DialPreviewFrame
                              screen={heroScreenTuple}
                              width={heroFrame.w}
                              height={heroFrame.h}
                              innerClassName="bg-[#181B22]"
                              className="shrink-0"
                            >
                              {currentDial ? (
                                renderPreview(currentDial, heroImgScale)
                              ) : (
                                <div className="absolute inset-0 flex items-center justify-center">
                                  <Watch className="w-8 h-8 text-white/25" />
                                </div>
                              )}
                            </DialPreviewFrame>
                          </div>

                          <div className="min-w-0 w-fit max-w-[62%] flex flex-col items-start justify-center">
                            <button
                              type="button"
                              onClick={openDeviceDrawer}
                              className={`inline-flex min-h-11 items-center gap-1.5 max-w-full cursor-pointer active:opacity-70 transition-opacity ${
                                isDeviceSwitchingAnim ? "opacity-60" : ""
                              }`}
                            >
                              <span className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug min-w-0 truncate">
                                {formatCleanDeviceName(selectedDevice.name, connected.current.model || selectedDevice.model)}
                              </span>
                              <CaretDown weight="fill" className="w-3.5 h-3.5 text-[var(--pf-ink)] shrink-0" />
                            </button>

                            <div className="flex flex-wrap items-center gap-x-3 pf-fs-14 text-[var(--pf-muted)]">
                              <span>{device.online ? "已连接" : linkRetrying ? "重连中" : connectingId ? "连接中" : "离线"}</span>
                              {device.online && selectedDevice.battery != null && <span>电量 {fmtBattery(selectedDevice.battery)}%</span>}
                            </div>
                            {!device.online && device.lastTime && <div className="pf-note mt-1">上次同步 {device.lastTime}</div>}
                            {device.online && <div className="pf-fs-14 text-[var(--pf-muted)] mt-1">可用空间 {storage ? formatBytes(storage.free) : "暂不可用"}</div>}
                          </div>
                          </div>
                          <button type="button" className="flex w-full items-center gap-2 min-h-13 py-3 border-t border-[var(--pf-bd-5)] pf-press" onClick={() => pushRoute("device/detail")}>
                            <span className="pf-fs-15 font-medium shrink-0 mr-auto">设备详情</span>
                            <span className="pf-note flex flex-wrap justify-end gap-x-3">
                              {deviceCounts.dials != null && <span>表盘 {deviceCounts.dials}</span>}
                              {deviceCounts.apps != null && <span>快应用 {deviceCounts.apps}</span>}
                            </span>
                            <CaretRight size={16} className="shrink-0 text-[var(--pf-i-55)]" />
                          </button>
                        </div>

                        <DeviceSections model={device} />
                        {section !== "app" && <DeviceWorkList model={device} />}
                        <DeviceWorkDetails model={device} />
                        {section === "watchface" && !dialsLive && <div className="flex items-center justify-between pf-note mb-2">
                          {dials.length ? "上次记录" : "暂时无法读取表盘"}
                          {device.online && <PfButton size="sm" variant="secondary" onClick={refetchDials}>重新读取</PfButton>}
                        </div>}
                        {section === "watchface" && dialsLive && !dials.length && <p className="pf-note">暂无已安装的表盘</p>}
                        {section === "watchface" && dialsLive && currentDial && carrier(currentDial.id) && ordinary.length > 0 &&
                          <div className="flex items-center justify-between px-1 mb-2 pf-note">
                            当前使用激活表盘
                            <button className="min-h-11 text-[var(--pf-primary)] font-medium" onClick={e =>
                              openActionMenu(e.currentTarget, "ordinary-dials", "选择表盘", ordinary.map(d => ({
                                label: d.name, ariaLabel: "启用 " + d.name, onSelect: () => handleSetCurrentDial(d),
                              }))) }>选择表盘</button>
                          </div>}
                        {section === "watchface" && galleryDials.length > 0 && (() => {
                          const isManageCircle = manageBaseScreen.width === manageBaseScreen.height;
                          const isManageRun = manageBaseScreen.width / manageBaseScreen.height < 0.55;
                          const manageGridColumns: 2 | 3 = isManageCircle ? 2 : 3;
                          const manageGridMaxW = isManageCircle ? 96 : isManageRun ? 64 : 84;
                          const manageGridMaxH = isManageCircle ? 104 : isManageRun ? 130 : 120;
                          return (
                          <div data-device-dials="" className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                            <div className="flex items-center justify-between mb-3.5">
                              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">我的表盘</h3>
                              {dialsLive && <PfButton
                                size="xs" variant={manageEditing ? "primary-soft" : "secondary"} aria-pressed={manageEditing}
                                onClick={() => {
                                  cancelDialLongPress();
                                  manageLongPressedRef.current = false;
                                  setManageEditing(v => !v);
                                }}
                              >
                                {manageEditing ? "完成" : "整理"}
                              </PfButton>}
                            </div>
                            <PreviewGrid columns={manageGridColumns} maxWidth={manageGridMaxW}>
                              {cellWidth => galleryDials.map(dial => {
                                const gTuple = getManageDialScreen(dial, manageFallbackScreen);
                                const gScreen = screenInfoFromSize(gTuple[0], gTuple[1]);
                                const gFrame = frameSizeFor(gScreen, cellWidth, manageGridMaxH);
                                const gImgScale = previewImageScale(gTuple);
                                const gCornerR = previewCornerRadius(gTuple, gFrame.w);
                                return (
                                <div key={dial.id} className="w-full min-w-0 flex flex-col items-center">
                                  <div className="relative">
                                    <div
                                      style={{ borderRadius: gCornerR + 3 }}
                                      className={`p-[2.5px] transition-all ${
                                        dial.isCurrent ? "ring-2 ring-[var(--pf-primary)]" : ""
                                      }`}
                                    >
                                      <DialPreviewFrame
                                        screen={gTuple}
                                        width={gFrame.w}
                                        height={gFrame.h}
                                        innerClassName="bg-[#181B22]"
                                        className="cursor-pointer pf-press select-none"
                                        actionLabel={!dialsLive || manageEditing ? undefined : "表盘操作 " + dial.name}
                                        onPointerDown={e => startDialLongPress(e, dial)}
                                        onPointerMove={moveDialLongPress}
                                        onPointerUp={cancelDialLongPress}
                                        onPointerCancel={cancelDialLongPress}
                                        onPointerLeave={cancelDialLongPress}
                                        onClick={e => {
                                          if (manageLongPressedRef.current) {
                                            manageLongPressedRef.current = false;
                                            return;
                                          }
                                          if (!dialsLive || manageEditing) return;
                                          openDialMenuAtRect(dial, e.currentTarget.getBoundingClientRect());
                                        }}
                                      >
                                        {renderPreview(dial, gImgScale)}
                                      </DialPreviewFrame>
                                    </div>
                                    {!manageEditing && hasUpdate(dial) && (
                                      <div className="absolute -top-1.5 -right-1.5">
                                        {renderUpdatePill(dial)}
                                      </div>
                                    )}
                                    {dialsLive && manageEditing && (
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          requestUninstallDial(dial);
                                        }}
                                        aria-label={`卸载表盘 ${dial.name}`}
                                        className="absolute -top-3 -right-3 size-11 rounded-full text-white flex items-center justify-center pf-press cursor-pointer"
                                      >
                                        <span className="size-6 rounded-full bg-[var(--pf-danger-solid)] shadow-sm grid place-items-center">
                                          <X className="size-3.5" weight="bold" />
                                        </span>
                                      </button>
                                    )}
                                  </div>
                                  <div
                                    className={`mt-2 w-full flex-1 px-0.5 text-center pf-fs-12 font-semibold leading-snug pf-scroll-name no-scrollbar ${
                                      dial.isCurrent ? "text-[var(--pf-primary)]" : "text-[var(--pf-ink)]"
                                    }`}
                                  >
                                    {dial.name}
                                  </div>
                                  {dialsLive && manageEditing ? (
                                    dial.isCurrent ? (
                                      <span className="mt-1.5 min-h-8 min-w-16 justify-center px-3 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-12 font-medium inline-flex items-center">
                                        使用中
                                      </span>
                                    ) : (
                                      <PfButton
                                        size="xs" variant="secondary" className="mt-1.5"
                                        onClick={() => handleSetCurrentDial(dial)}
                                      >
                                        启用
                                      </PfButton>
                                    )
                                  ) : dial.isCurrent ? (
                                    <span className="mt-1 pf-fs-12 font-medium text-[var(--pf-primary)] leading-none">
                                      {dialsLive ? "使用中" : "上次使用"}
                                    </span>
                                  ) : null}
                                </div>
                                );
                              })}
                            </PreviewGrid>
                          </div>
                          );
                        })()}

                        {section === "app" && !appsLive && !quickAppsLoading && <div className="flex items-center justify-between pf-note mb-2">
                          {listedApps.length ? "快应用为上次记录" : "未能读取快应用"}
                          <PfButton size="sm" variant="secondary" onClick={() => device.online && connected.current.addr ? void refreshQuickApps(connected.current.addr) : openDeviceDrawer()}>{device.online ? "重新读取" : "重新连接"}</PfButton>
                        </div>}
                        {section === "app" && <DeviceWorkList model={device}>
                          {quickAppsLoading && listedApps.length === 0 ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] flex items-center gap-2 pf-fs-13 text-[var(--pf-muted)]">
                              <CircleNotch className="w-4 h-4 animate-spin" />
                              <span>正在读取已安装快应用</span>
                            </div>
                          ) : listedApps.length === 0 && !device.works.some(w => w.purpose === "app") ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] pf-fs-13 font-normal text-[var(--pf-muted)]">
                              {appsLive ? "暂无应用" : "暂无历史记录"}
                            </div>
                          ) : (
                            listedApps.map(app => {
                              const work = device.quick(app.packageName)!;
                              const affected = affectedWorks(work, device.works);
                              const confirmation = supplementStatus(work.record);
                              const supplement = confirmation && !work.record?.supplementConfirmedByUserAt;
                              const busy = uninstallingQuickAppPkg === app.packageName;
                              const linked = editorFor("app", app.packageName);
                              const req = linked ? null : requiredPluginForApp(app.packageName);
                              const openEditor = linked
                                ? () => void openLinkedEditor(linked)
                                : req ? () => void openRequiredAppPlugin(app, req) : undefined;
                              const update = marketAppUpdates.byPackage.get(app.packageName);
                              const runUpdate = update
                                ? () => (update.paid
                                  ? runPaidInstall(update.paid.product, update.paid.variant)
                                  : startMarketInstall(update.face))
                                : undefined;
                              return (
                                <div
                                  key={app.packageName}
                                  className="px-4 py-3 flex items-center gap-3 border-t border-[var(--pf-bd-5)]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] pf-scroll-name no-scrollbar">
                                      {app.name}
                                    </div>
                                    {busy ? (
                                      <div className="pf-meta mt-0.5">卸载中</div>
                                    ) : confirmation ? (
                                      <div className="pf-meta mt-0.5">{confirmation}</div>
                                    ) : app.version || update ? (
                                      <div className="pf-meta mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                                        {app.version && <span className="truncate">v{app.version}</span>}
                                        {update && (
                                          <span className="shrink-0 whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-0.5">
                                            可更新
                                          </span>
                                        )}
                                      </div>
                                    ) : null}
                                  </div>
                                  {appsLive && <PfListActions
                                    name={app.name}
                                    label={supplement ? "补传" : update ? "更新" : openEditor ? "打开插件" : undefined}
                                    variant={update && !supplement ? "update" : "secondary"}
                                    disabled={busy}
                                    moreDisabled={busy}
                                    onAction={supplement ? () => device.reveal(work) : update ? runUpdate : openEditor}
                                    onMore={e => {
                                      e.stopPropagation();
                                      openActionMenu(
                                        e.currentTarget,
                                        `manage-qa:${app.packageName}`,
                                        "快应用操作",
                                        [
                                          ...((work.record?.resourceProfile || confirmation) && !supplement ? [{
                                            label: "使用说明", onSelect: () => device.reveal(work),
                                          }] : []),
                                          ...(update && openEditor ? [{
                                            label: "打开插件",
                                            ariaLabel: "打开配套插件",
                                            onSelect: openEditor,
                                          }] : []),
                                          {
                                            label: "卸载",
                                            ariaLabel: `卸载 ${app.name}`,
                                            danger: true,
                                            onSelect: () => affected.length ? device.reveal(work) : setUninstallConfirmApp(app),
                                          },
                                        ],
                                      );
                                    }}
                                  />}
                                </div>
                              );
                            })
                          )}
                        </DeviceWorkList>}

                        {section === "watchface" && [compactDials, activators].map((rows, index) => rows.length > 0 && (
                          <section key={index} data-device-dials="" className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 mb-4">
                            <h3 className="pb-3 pf-fs-16 font-semibold">{index ? "激活表盘" : galleryDials.length ? "其他表盘" : "我的表盘"}</h3>
                            {rows.map(dial => (
                              <div key={dial.id} className="flex items-center gap-2 border-t border-[var(--pf-bd-5)]">
                                <button type="button" disabled={!dialsLive} onClick={e => openDialMenu(e, dial)}
                                  className="min-w-0 flex-1 min-h-14 py-3 text-left pf-fs-14 font-medium">
                                  <span className="pf-scroll-name">{carrier(dial.id)?.name || dial.name}</span>
                                  {dial.isCurrent && <span className="pf-fs-13 text-[var(--pf-primary)]">{dialsLive ? "使用中" : "上次使用"}</span>}
                                </button>
                                {renderUpdatePill(dial)}
                                {dialsLive && <PfIconButton aria-label={"更多操作 " + dial.name} onClick={e => openDialMenu(e, dial)}><DotsThree size={20} /></PfIconButton>}
                              </div>
                            ))}
                          </section>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Tab 3: 设置（极简纯列表页） */}
              {visited.has("settings") && (
                <div key="tab-settings" {...tabHiddenProps("settings")} ref={tabSettingsScroll.ref} onScroll={e => {
                  tabSettingsScroll.onScroll(e);
                  if (tabVisible("settings")) handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab pb-[calc(6rem+max(var(--pf-tab-inset,0px),var(--pf-bottom-inset)))]">
                  <div>
                    {/* 大标题回归滚动流：1:1 跟手滚出顶栏，短页不折叠 */}
                    <h1
                      ref={tabVisible("settings") ? collapseTitleRef : undefined}
                      className="pf-title-big ml-2 h-[52px] shrink-0 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.settings}
                    </h1>

                    {/* 使用指引（4 步上手）：做成与「安装已购资源」同尺寸的大卡，第一眼就能看到 */}
                    <div className="mb-3">
                      <button
                        type="button"
                        data-tab-item="" onClick={openOnboardingGuide}
                        className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-6 shadow-[0_1px_3px_rgba(0,0,0,0.02)] pf-press cursor-pointer group flex flex-col justify-between min-h-[168px]"
                      >
                        <div>
                          <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                            使用指引
                          </h2>
                          <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1.5">
                            4 步把已购资源装上设备
                          </p>
                        </div>
                        <div className="flex justify-end">
                          <span className="w-8 h-8 rounded-full bg-[var(--pf-bg-4)] text-[var(--pf-i-30)] flex items-center justify-center group-hover:bg-[var(--pf-bg-6)] group-hover:translate-x-0.5 transition-all">
                            <CaretRight className="w-4 h-4" />
                          </span>
                        </div>
                      </button>
                    </div>

                    <div data-tab-list="" className="grid gap-3">
                      <SettingsRow standalone icon={<User size={20} />} title="账号"
                        detail={paidBound && !paidAfdianBound ? "仅订单号激活，建议绑定账号" : paidAfdianBound
                          ? userProfile.nickname ? "爱发电、小米已绑定" : "爱发电已绑定"
                          : userProfile.nickname ? "爱发电未绑定" : "绑定爱发电，同步已购资源"}
                        onClick={() => pushRoute("settings/account")} />
                      <SettingsRow standalone icon={<Watch size={20} />} title="设备与连接"
                        detail={isDeviceConnected || linkRetrying
                          ? `${isDeviceConnected ? "已连接" : "重连中"}：${formatCleanDeviceName(selectedDevice.name, selectedDevice.model)}`
                          : "未连接"}
                        onClick={() => pushRoute("settings/device")} />
                      <SettingsRow standalone icon={<Palette size={20} />} title="个性化"
                        detail="主题、字号、本地安装" onClick={() => pushRoute("settings/appearance")} />
                      <SettingsRow standalone icon={<Info size={20} />} title="关于应用"
                        detail="检查更新与使用反馈" onClick={() => pushRoute("about")} />
                    </div>
                    <footer className="mt-5 flex flex-col items-center text-center gap-1">
                      <a
                        href={BEIAN_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={e => openLink(e, BEIAN_URL)}
                        className="inline-flex min-h-11 items-center pf-fs-12 text-[var(--pf-muted)]"
                      >
                        {APP_BEIAN_NO}
                      </a>
                    </footer>
                  </div>
                </div>
              )}
            </div>
  );
}
