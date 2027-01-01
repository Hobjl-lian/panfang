import { marketPageDemand } from "../app/useMarketPager";
import { useDeviceResources } from "../app/useDeviceResources";
import { DeviceSections,DeviceWorkDetails,DeviceWorkList } from "../components/DeviceResources";
import { supplementStatus } from "../app/resourceRecords";
import { affectedWorks } from "../app/deviceInventory";
import { deviceDialKey } from "../app/deviceStore";
import SettingsRow from "../components/SettingsRow";
import { EmptyState, LoadingState, PreviewGrid } from "../components/PageElements";
import { PfButton,PfIconButton,PfListActions } from "../components/Button";
import React,{ useState } from "react";
import DialPreviewFrame,{ previewCornerRadius,previewImageScale } from "../DialPreviewFrame";
import { invoke,frameSizeFor,DEMO_SCREEN,type ScreenInfo } from "../tauri";
import { Lightning,User,CaretRight,FolderOpen,Watch,CircleNotch,X,CaretDown,Info,DotsThree,Palette,VideoCamera,Images,Stack,CrownSimple } from "@phosphor-icons/react";
import type { InstalledDial } from "../app/types";
import { TAB_TITLES,TOPBAR_H,TITLE_END_TOP,APP_BEIAN_NO,BEIAN_URL } from "../app/constants";
import { formatCleanDeviceName,fmtBattery } from "../app/helpers";
import { useAppCtx } from "../app/AppContext";
import { formatBytes } from "../tauri";
import { useTabMotion } from "../hooks/usePageMotion";
import { MarketMain } from "./MarketBrowser";

export function MainTabsView() {
  const ctx = useAppCtx();
  const {
    currentStep,
    userProfile,
    selectedDevice,
    isDeviceSwitchingAnim,
    isDeviceConnected,
    connectingId,
    linkRetrying,
    enableLocalInstall,
    paidBound, paidAfdianBound,
    paidUpdateCount,
    collapseTitleRef,
    collapseSmallRef,
    handleTabScroll,
    facePager, appPager,
    marketFaces, marketApps,
    marketScreen,
    editorFor,
    openLinkedEditor,
    deviceStorage: { storage },
    deviceCounts,
    dials,
    quickApps,
    quickAppsLoading, refreshQuickApps, dialReadFailed, appReadFailed,
    uninstallingQuickAppPkg, launchingQuickAppPkg,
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
    getManageDialPreview,
    getManageDialScreen,
    getManageDialOverlay,
    handleSetCurrentDial,
    requestUninstallDial,
    openDialActionMenu,
    openActionMenu,
    refreshDials,
    openPaidFlow,
    openPhotoHome,
    openDepthFlow,
    openVideoFlow,
    startMarketInstall,
    paidUpdateDials,
    marketUpdateDials,
    updatesByPackage,
    uiBrand,
    runPaidInstall,
    marketFirmwareMatch,
    handleLocalInstall,
    openLink,
  } = ctx;

  const underlay = ctx.routeMotion.slide?.from === "main" ? ctx.routeMotion.slide.tab : null;
  const mainVisible = currentStep === "main" || !!underlay;
  const activeTab = currentStep === "main" ? ctx.activeTab : underlay ?? ctx.activeTab;
  const { leaving, direction, finish } = useTabMotion(currentStep === "main" ? activeTab : null);
  const [visited, setVisited] = useState(() => mainVisible ? new Set<typeof activeTab>([activeTab]) : new Set<typeof activeTab>());
  if (mainVisible && !visited.has(activeTab)) setVisited(new Set([...visited, activeTab]));
  const tabVisible = (tab: typeof activeTab) => mainVisible && activeTab === tab;
  const moving = !!ctx.routeMotion.slide || !!leaving;
  const device = useDeviceResources(tabVisible("manage"));
  const tabHiddenProps = (tab: typeof activeTab) => ({
    hidden: !tabVisible(tab) && tab !== leaving,
    style: !tabVisible(tab) && tab !== leaving ? { display: "none" } : undefined,
    inert: tab === leaving || undefined,
    "data-main-content": tabVisible(tab) || undefined,
    "data-tab-exit": tab === leaving || undefined,
    "data-rb-tab": currentStep === "main" && tabVisible(tab) ? "1" : undefined,
  });

  // 分类和精选都需要完整的适配集合，实际挂载的卡片由各自的滚动窗口限制。
  const wantsFaces = tabVisible("market");
  const wantsApps = wantsFaces;
  // Demand is specific to the current end of the list. Never reuse it for another page.
  const faceDemand = moving ? null : marketPageDemand(currentStep, activeTab, "faces", wantsFaces, isDeviceConnected);
  const appDemand = moving ? null : marketPageDemand(currentStep, activeTab, "apps", wantsApps, isDeviceConnected);
  React.useEffect(() => {
    facePager?.setWanted(faceDemand && facePager.more ? { offset: marketFaces.length, mode: faceDemand } : null);
  }, [faceDemand, marketFaces.length, facePager?.more, facePager?.setWanted]);
  React.useEffect(() => {
    appPager?.setWanted(appDemand && appPager.more ? { offset: marketApps.length, mode: appDemand } : null);
  }, [appDemand, marketApps.length, appPager?.more, appPager?.setWanted]);

  return (
            // 独立层叠上下文，常驻的模糊层和折叠标题始终在子页下方。
            <div style={{ "--pf-main-bar": ctx.mainBarH + "px" } as React.CSSProperties}
              data-tab-motion={direction || undefined}
              data-main-motion={underlay ? "recede" : currentStep === "main" && ctx.routeMotion.slide ? "reveal" : undefined}
              onAnimationEnd={leaving ? event => {
                const node = event.target;
                if (event.animationName === "pfTabExit" && node instanceof HTMLElement &&
                    node.parentElement === event.currentTarget && node.matches("[data-tab-exit]:not(.market-tools)")) finish();
              } : undefined}
              aria-hidden={currentStep !== "main" || undefined} inert={currentStep !== "main" || undefined}
              className={`absolute inset-0 z-0 flex flex-col overflow-hidden bg-[var(--pf-page)] ${mainVisible ? "" : "pointer-events-none"}`}>


              {/* 全局顶栏：无遮罩 2 层裁切高度纯渐进模糊（常驻热备不销毁离屏缓冲），
                  大标题回归滚动流内部 1:1 滚动，这里只留折叠后居中的小标题。 */}
              <div className="pf-topbar-blur" style={{ height: activeTab === "market" ? "calc(var(--pf-safe-top) + 62px)" : TOPBAR_H }} aria-hidden="true">
                <span className="pf-frost pf-frost-1" />
                <span className="pf-frost pf-frost-2" />
              </div>
              {activeTab !== "market" && TAB_TITLES[activeTab] && (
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
                }} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 max-[350px]:px-4 safe-top-tab pf-main-scroll">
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
                      <span className="tabular-nums shrink-0 inline-flex items-center gap-1 pf-meta">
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
                      className="w-full min-h-[168px] rounded-3xl p-6 max-[350px]:p-4 bg-[var(--pf-primary-solid)] text-white shadow-[0_6px_20px_rgba(67,97,238,0.16)] flex flex-col justify-between text-left pf-press-card cursor-pointer"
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
                    {uiBrand !== "vivo" && ctx.deviceVendor() !== "vivo" && (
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
                          onClick={openPhotoHome}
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
              {visited.has("market") && <MarketMain key={ctx.resourceBucket} visible={tabVisible("market")} moving={moving} leaving={leaving === "market"} />}

              {/* 设备 */}
              {visited.has("manage") && (() => {
                const { section, dialsLive, appsLive, carrier } = device;
                const currentLabel = dialsLive ? "使用中" : !device.online || dialReadFailed ? "上次使用" : "";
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
                  }} data-rb="y" data-rb-always="1" className="flex-1 pf-state-layout overflow-y-auto no-scrollbar pf-gutter safe-top-tab pf-main-scroll">
                    {/* 顶行：与其他一级页完全同款的大标题（52px 高、文字顶对齐、与内容对齐） */}
                    <h1
                      ref={tabVisible("manage") ? collapseTitleRef : undefined}
                      className="pf-title-big ml-2 h-[52px] shrink-0 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none whitespace-nowrap"
                    >
                      {TAB_TITLES.manage}
                    </h1>

                    {!device.online && dials.length === 0 && quickApps.length === 0 && !device.works.length ? (
                      <EmptyState
                        title={linkRetrying ? "正在自动重连…" : connectingId ? "正在连接…" : "连接后可管理资源"}
                        icon={linkRetrying || connectingId ? <CircleNotch className="motion-safe:animate-spin" /> : <Watch />}
                      >
                        <PfButton
                          size="sm"
                          className="min-w-[104px] px-6"
                          variant={linkRetrying ? "secondary" : "primary"}
                          onClick={openDeviceDrawer}
                        >
                          {linkRetrying ? "切换" : "连接"}
                        </PfButton>
                      </EmptyState>
                    ) : (
                      <div className={`pf-state-layout grow shrink-0 transition-opacity duration-300 ${isDeviceSwitchingAnim ? "opacity-75" : "opacity-100"}`}>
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
                              {device.online && selectedDevice.battery != null && <span className="tabular-nums">电量 {fmtBattery(selectedDevice.battery)}%</span>}
                            </div>
                            {!device.online && device.lastTime && (
                              <div className="pf-note mt-1 flex flex-wrap gap-x-1 tabular-nums">
                                <span className="whitespace-nowrap">上次同步</span>
                                <span className="whitespace-nowrap">{device.lastTime}</span>
                              </div>
                            )}
                            {device.online && <div className="pf-fs-14 text-[var(--pf-muted)] mt-1 tabular-nums">可用空间 {storage ? formatBytes(storage.free) : "暂不可用"}</div>}
                          </div>
                          </div>
                          <button type="button" className="flex w-full items-center gap-2 min-h-13 py-3 border-t border-[var(--pf-bd-5)] pf-press" onClick={() => pushRoute("device/detail")}>
                            <span className="pf-fs-15 font-medium shrink-0 mr-auto">设备详情</span>
                            <span className="pf-note flex flex-1 min-w-0 justify-end gap-x-3 tabular-nums">
                              <span>{deviceCounts.dials != null && `表盘 ${deviceCounts.dials}`}</span>
                              <span className="min-w-[6em] text-right">{deviceCounts.apps != null && `快应用 ${deviceCounts.apps}`}</span>
                            </span>
                            <CaretRight size={16} className="shrink-0 text-[var(--pf-i-55)]" />
                          </button>
                        </div>

                        <DeviceSections model={device} />
                        {section !== "app" && <DeviceWorkList model={device} />}
                        <DeviceWorkDetails model={device} />
                        {section === "watchface" && !dialsLive && (!device.online || dialReadFailed) && <div className="flex items-center justify-between pf-note mb-2">
                          {dials.length ? "上次记录" : "暂时无法读取表盘"}
                          {device.online && <PfButton size="sm" variant="secondary" onClick={refetchDials}>重新读取</PfButton>}
                        </div>}
                        {section === "watchface" && dialsLive && !dials.length && <EmptyState title="暂无已安装的表盘" icon={<Watch />} />}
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
                            <div className="flex items-center justify-between min-h-8 mb-3.5">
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
                                    <span className="mt-1 w-full min-h-[1em] text-center pf-fs-12 font-medium text-[var(--pf-primary)] leading-none">
                                      {currentLabel}
                                    </span>
                                  ) : null}
                                </div>
                                );
                              })}
                            </PreviewGrid>
                          </div>
                          );
                        })()}

                        {section === "app" && !appsLive && (!device.online || appReadFailed) && <div className="flex items-center justify-between pf-note mb-2">
                          {listedApps.length ? "快应用为上次记录" : "未能读取快应用"}
                          <PfButton size="sm" variant="secondary" onClick={() => device.online && connected.current.addr ? void refreshQuickApps(connected.current.addr) : openDeviceDrawer()}>{device.online ? "重新读取" : "重新连接"}</PfButton>
                        </div>}
                        {section === "app" && !listedApps.length && !device.works.some(w => w.purpose === "app") ? (
                          <div className="pf-state-layout grow" data-device-apps="">
                            {!appsLive && quickAppsLoading ? (
                              <LoadingState label="正在读取已安装快应用" />
                            ) : (
                              <EmptyState title={appsLive ? "暂无应用" : "暂无历史记录"} />
                            )}
                          </div>
                        ) : section === "app" && <DeviceWorkList model={device}>
                          {listedApps.map(app => {
                              const work = device.quick(app.packageName)!;
                              const affected = affectedWorks(work, device.works);
                              const confirmation = supplementStatus(work.record);
                              const supplement = confirmation && !work.record?.supplementConfirmedByUserAt;
                              const opening = launchingQuickAppPkg === app.packageName;
                              const busy = opening || uninstallingQuickAppPkg === app.packageName;
                              const linked = editorFor("app", app.packageName);
                              const req = linked ? null : requiredPluginForApp(app.packageName);
                              const openEditor = linked
                                ? () => void openLinkedEditor(linked)
                                : req ? () => void openRequiredAppPlugin(app, req) : undefined;
                              const update = updatesByPackage.get(app.packageName);
                              const runUpdate = update
                                ? () => (update.kind === "paid"
                                  ? runPaidInstall(update.product, update.variant)
                                  : startMarketInstall(update.face))
                                : undefined;
                              return (
                                <div
                                  key={app.packageName}
                                  className="px-4 py-3 flex items-center gap-3 border-t border-[var(--pf-bd-5)]"
                                >
                                  <button type="button" aria-label={`应用详情 ${app.name}`} onClick={() => device.reveal(work)}
                                    className="min-w-0 flex-1 text-left min-h-11 cursor-pointer">
                                    <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] pf-scroll-name no-scrollbar">
                                      {app.name}
                                    </div>
                                    {busy ? (
                                      <div className="pf-meta mt-0.5">{opening ? "打开中" : "卸载中"}</div>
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
                                  </button>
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
                          })}
                        </DeviceWorkList>}

                        {section === "watchface" && [compactDials, activators].map((rows, index) => rows.length > 0 && (
                          <section key={index} data-device-dials="" className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 mb-4">
                            <h3 className="pb-3 pf-fs-16 font-semibold">{index ? "激活表盘" : galleryDials.length ? "其他表盘" : "我的表盘"}</h3>
                            {rows.map(dial => (
                              <div key={dial.id} className="flex items-center gap-2 border-t border-[var(--pf-bd-5)]">
                                <button type="button" disabled={!dialsLive} onClick={e => openDialMenu(e, dial)}
                                  className="min-w-0 flex-1 min-h-14 py-3 text-left pf-fs-14 font-medium">
                                  <span className="pf-scroll-name">{carrier(dial.id)?.name || dial.name}</span>
                                  {dial.isCurrent && <span className="pf-fs-13 text-[var(--pf-primary)]">{currentLabel}</span>}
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
                }} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab pf-main-scroll">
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

                    <div data-tab-list="" className="grid gap-4 mt-5">
                      <section>
                        <h2 className="ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">账号与设备</h2>
                        <div className="pf-settings-group rounded-3xl overflow-hidden pf-card-border bg-[var(--pf-card)]">
                          <SettingsRow icon={<User size={20} />} title="账号"
                            detail={paidBound && !paidAfdianBound ? "仅订单号激活，建议绑定账号" : paidAfdianBound
                              ? uiBrand === "xiaomi" && userProfile.nickname ? "爱发电、小米已绑定" : "爱发电已绑定"
                              : uiBrand === "xiaomi" && userProfile.nickname ? "爱发电未绑定" : "绑定爱发电，同步已购资源"}
                            onClick={() => pushRoute("settings/account")} />
                          <SettingsRow icon={<Watch size={20} />} title="设备与连接"
                            detail={isDeviceConnected || linkRetrying
                              ? `${isDeviceConnected ? "已连接" : "重连中"}：${formatCleanDeviceName(selectedDevice.name, selectedDevice.model)}`
                              : "未连接"}
                            onClick={() => pushRoute("settings/device")} />
                        </div>
                      </section>
                      <section>
                        <h2 className="ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">应用</h2>
                        <div className="pf-settings-group rounded-3xl overflow-hidden pf-card-border bg-[var(--pf-card)]">
                          <SettingsRow icon={<Palette size={20} />} title="个性化"
                            detail="主题、字号、本地安装" onClick={() => pushRoute("settings/appearance")} />
                          <SettingsRow icon={<Info size={20} />} title="关于应用"
                            detail="检查更新与使用反馈" onClick={() => pushRoute("about")} />
                        </div>
                      </section>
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
