import SettingsRow from "../components/SettingsRow";
import { motionList } from "../hooks/listMotion"
import { EmptyState, LoadError, LoadingState, PreviewGrid } from "../components/PageElements";
import { PfButton, PfIconButton, PfListActions } from "../components/Button";
import React from "react";
import DialPreviewFrame, { AppIconFrame, previewCornerRadius, previewImageScale } from "../DialPreviewFrame";
import { invoke, frameSizeFor, DEMO_SCREEN, type ScreenInfo, type MarketFace } from "../tauri";
import MarketFilterPopover from "../components/MarketFilterPopover";
import { Lightning, User, CaretRight, FolderOpen, Watch, CircleNotch, X, CaretDown, Info, DotsThree, MagnifyingGlass, Palette, VideoCamera, Images, Stack, CrownSimple } from "@phosphor-icons/react";
import type { InstalledDial } from "../app/types";
import { TAB_TITLES, TOPBAR_H, TITLE_END_TOP, PREVIEW_MAX_H, APP_BEIAN_NO, BEIAN_URL, ECOSYSTEM_PARTNER } from "../app/constants";
import sixoneLogo from "../assets/sixone-logo.png";
import { formatCleanDeviceName, fmtBattery } from "../app/helpers";
import { marketAppBrief, marketTagOptions, findOwnedPaidForMarketFace, filterMarketFaces } from "../app/marketUtils";
import { isPaidMarketFace } from "../app/firmwareResources";
import { MarketCardPrice } from "../components/AppSubComponents";
import { useAppCtx } from "../app/AppContext";

export function MainTabsView() {
  const {
    currentStep,
    userProfile,
    account,
    selectedDevice,
    isDeviceSwitchingAnim,
    isDeviceConnected,
    linkRetrying,
    activeTab,
    enableLocalInstall,
    paidBound,
    memberTier,
    paidProducts,
    paidUpdateCount,
    collapseTitleRef,
    collapseSmallRef,
    handleTabScroll,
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
    marketApps,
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
    quickAppsLoading,
    uninstallingQuickAppPkg,
    setUninstallConfirmApp,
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
    luaIds,
    inferDeviceScreen,
    screenInfoFromSize,
    canvasScreen,
    getManageDialPreview,
    getManageDialScreen,
    getManageDialOverlay,
    handleSetCurrentDial,
    requestUninstallDial,
    openDialActionMenu,
    refreshDials,
    handleOpenDialEdit,
    openPaidFlow,
    openPhotoTemplatesFlow,
    openDepthFlow,
    openVideoFlow,
    loadMarket,
    loadMarketApps,
    switchMarketMode,
    openMarketFace,
    openMarketBanner,
    startMarketInstall,
    paidUpdateDials,
    marketUpdateDials,
    deviceVendor,
    runPaidInstall,
    paidFirmwareMatch,
    marketFirmwareMatch,
    handleLocalInstall,
    openLink,
  } = useAppCtx();

  return (
    <>
          {/* 3. 主界面 (首页 + 管理 + 设置 Tab) */}
          {currentStep === "main" && (
            <div className="flex-1 flex flex-col overflow-hidden relative">

              {/* 全局顶栏：无遮罩 2 层裁切高度纯渐进模糊（常驻热备不销毁离屏缓冲），
                  大标题回归滚动流内部 1:1 滚动，这里只留折叠后居中的小标题。 */}
              <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
                <span className="pf-frost pf-frost-1" />
                <span className="pf-frost pf-frost-2" />
              </div>
              {TAB_TITLES[activeTab] && (
                <div
                  ref={collapseSmallRef}
                  data-tab={activeTab}
                  className="pf-title-small absolute z-[31] pointer-events-none whitespace-nowrap pf-fs-19 font-semibold text-[var(--pf-ink)] tracking-tight leading-none"
                  style={{ top: TITLE_END_TOP, left: 0, right: 0, textAlign: "center" }}
                >
                  {TAB_TITLES[activeTab]}
                </div>
              )}
              
              {/* Tab 1: 首页 */}
              {activeTab === "home" && (
                <div key="tab-home" ref={tabHomeScroll.ref} onScroll={e => {
                  tabHomeScroll.onScroll(e);
                  handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 max-[350px]:px-4 safe-top-tab pb-24">
                  <button
                    type="button"
                    onClick={openDeviceDrawer}
                    data-tour="device"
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
                      data-tour="paid"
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
                        data-tour="creative"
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
                              照片表盘
                            </h3>
                          </div>
                        </button>
                      </div>
                    )}

                    {/* 底部：本地资源安装次级横条（受开关控制） */}
                    {enableLocalInstall && (
                      <button
                        type="button"
                        onClick={handleLocalInstall}
                        className="mt-3 w-full flex items-center justify-between px-5 h-[52px] rounded-3xl bg-[var(--pf-card)] pf-card-border pf-press cursor-pointer shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                      >
                        <div className="flex items-center gap-3">
                          <FolderOpen className="w-5 h-5 text-[var(--pf-i-70)]" weight="bold" />
                          <span className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                            本地资源安装
                          </span>
                        </div>
                        <span className="pf-fs-13 font-normal text-[var(--pf-muted)] max-[350px]:hidden">
                          表盘 / 快应用
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 2: 集市（免费表盘） */}
              {activeTab === "market" && (() => {
                const marketTags = marketTagOptions(marketFaces);
                const filteredMarketFaces = filterMarketFaces(marketFaces, marketTagsSelected, marketQuery, paidProducts);
                // 快应用：按名称/作者/描述搜索 + 工具/游戏/其他分类
                // 服务端 tags 里混着「免费」，分类名按内容找，不能取第一个
                const appCatOf = (a: MarketFace) =>
                  (a.tags || []).find(t => t === "工具" || t === "游戏" || t === "其他") || "其他";
                const filteredMarketApps = marketApps.filter(a => {
                  if (marketAppCat && appCatOf(a) !== marketAppCat && !a.tags?.includes(marketAppCat)) return false;
                  const q = marketAppQuery.trim().toLowerCase();
                  if (!q) return true;
                  return [a.name, a.author || "", a.description || "", ...(a.tags || [])].some(s =>
                    s.toLowerCase().includes(q)
                  );
                });
                const tagLabel =
                  marketTagsSelected.length === 0
                    ? "全部"
                    : marketTagsSelected.length === 1
                      ? marketTagsSelected[0]
                      : `已选 ${marketTagsSelected.length}`;
                return (
                <div key="tab-market" ref={tabMarketScroll.ref} onScroll={e => {
                  tabMarketScroll.onScroll(e);
                  handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab pb-24">
                  {/* 大标题行：与其他页面同一套写法（h1 自带 52px 高、文字顶部对齐） */}
                  <div className="h-[52px] shrink-0 flex items-center justify-between gap-3">
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big ml-2 h-[52px] shrink-0 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.market}
                    </h1>
                  </div>

                  {/* 分类切换：表盘 | 快应用（整行两段等宽；搜索词、滚动位置各自保留） */}
                  <div className="pf-segments grid grid-cols-2 gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)] mb-3 shrink-0">
                    {(["watchface", "quickapp"] as const).map(m => {
                      const active = marketMode === m;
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
                          {m === "watchface" ? "表盘" : "快应用"}
                        </button>
                      );
                    })}
                  </div>

                    {/* 搜索 + 筛选胶囊同一排（高度统一 44px） */}
                    <div ref={marketTagWrapRef} className="relative z-30 flex items-center gap-2 mb-4 shrink-0">
                      <div className="relative flex-1 min-w-0">
                        <MagnifyingGlass className="w-4 h-4 text-[var(--pf-muted)] stroke-[2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          value={marketMode === "quickapp" ? marketAppQuery : marketQuery}
                          onChange={e =>
                            (marketMode === "quickapp" ? setMarketAppQuery : setMarketQuery)(e.target.value)
                          }
                          aria-label={marketMode === "quickapp" ? "搜索快应用" : "搜索表盘"}
                          placeholder={marketMode === "quickapp" ? "搜索快应用" : "搜索表盘"}
                          inputMode="search"
                          enterKeyHint="search"
                          className="w-full h-11 pl-9 pr-11 rounded-full bg-[var(--pf-control-bg)] border border-[var(--pf-control-bd)] pf-fs-14 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-muted)] outline-none"
                        />
                        {(marketMode === "quickapp" ? marketAppQuery : marketQuery).length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              (marketMode === "quickapp" ? setMarketAppQuery : setMarketQuery)("")
                            }
                            aria-label="清空搜索"
                            className="absolute right-0 top-1/2 -translate-y-1/2 size-11 rounded-full flex items-center justify-center text-[var(--pf-muted)] pf-press cursor-pointer"
                          >
                            <X className="w-3 h-3 stroke-[2.4]" />
                          </button>
                        )}
                      </div>
                      {marketMode === "watchface" ? (
                        !marketError && marketLoaded && marketTags.length > 0 && (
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
                          <span className="truncate">{marketAppCat ?? "全部"}</span>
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
                        marketTags.length > 0 && (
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

                      {/* 快应用分类浮层：全部 / 工具 / 游戏 / 其他 */}
                      {marketMode === "quickapp" && marketAppCatMenu && (
                        <MarketFilterPopover anchor={marketTagWrapRef} label="筛选快应用" compact onClose={closeMarketFilters}>
                          <div className="flex flex-wrap items-center gap-1.5 max-h-64 overflow-y-auto">
                            {Array.from(new Set<string>(["全部", "工具", "游戏", "其他", ...marketApps.flatMap((a: MarketFace) =>
                              (a.tags || []).filter(t => t !== "免费" && t !== "付费"))])).map(cat => {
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
                  {marketMode === "quickapp" && (
                    <>
                      {marketAppsLoading && !marketAppsLoaded ? (
                        <LoadingState label="正在加载…" />
                      ) : marketAppsError ? (
                        <LoadError message={marketAppsError} onRetry={() => void loadMarketApps()} />
                      ) : null}

                      {!marketAppsError && marketAppsLoaded && filteredMarketApps.length === 0 && (
                        <EmptyState title={marketAppQuery.trim() || marketAppCat ? "没有找到相关快应用" : "暂无适配的快应用"}>
                          {(marketAppCat || marketAppQuery.trim()) && (
                            <PfButton aria-label="清除搜索和筛选" variant="secondary" onClick={() => {
                              setMarketAppQuery("");
                              setMarketAppCat(null);
                              setMarketAppCatMenu(false);
                            }}>重置</PfButton>
                          )}
                        </EmptyState>
                      )}

                      {!marketAppsError && filteredMarketApps.length > 0 && (
                        <div className="flex flex-col">
                          {filteredMarketApps.map(app => {
                            const paid = isPaidMarketFace(app);
                            const uninstalling = uninstallingId === app.id;
                            const firmwareReason = marketFirmwareMatch(app)?.reason;
                            const installing = !app.installed || app.has_update;
                            return (
                            <div
                              key={app.id}
                              className="relative w-full flex items-center gap-3 py-3.5 text-left"
                            >
                              <AppIconFrame src={app.coverUrl} size={48} />
                              <div className="flex-1 min-w-0">
                                <button type="button" onClick={() => openMarketFace(app)}
                                  className="block w-full text-left pf-title [overflow-wrap:anywhere] after:absolute after:inset-0">
                                  {app.name}
                                </button>
                                {!paid && !installing ? (
                                  <p className="pf-note mt-1">{uninstalling ? "卸载中" : "已安装"}</p>
                                ) : !paid && !firmwareReason && marketAppBrief(app.description) && (
                                  <p className="pf-meta mt-1 truncate">{marketAppBrief(app.description)}</p>
                                )}
                                {paid && (
                                  <MarketCardPrice face={app} ownedPaid={findOwnedPaidForMarketFace(app, paidProducts)} memberTier={memberTier} />
                                )}
                                {!paid && installing && firmwareReason && (
                                  <p className="pf-fs-12 text-[var(--pf-muted)] mt-1 break-words">
                                    {firmwareReason}
                                  </p>
                                )}
                              </div>
                              {!paid && installing && (
                                <PfButton
                                  size="sm"
                                  className="relative shrink-0"
                                  disabled={uninstalling || !!firmwareReason}
                                  title={firmwareReason ?? undefined}
                                  onClick={() => startMarketInstall(app)}
                                >
                                  {app.has_update ? "更新" : "安装"}
                                </PfButton>
                              )}
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {marketMode === "watchface" && (
                    <>
                  {marketLoading && !marketLoaded ? (
                    <LoadingState label="正在加载…" />
                  ) : marketError ? (
                    <LoadError message={marketError} onRetry={() => void loadMarket()} />
                  ) : null}

                  {!marketError && marketLoaded && filteredMarketFaces.length === 0 && (
                    <EmptyState title={marketQuery.trim() || marketTagsSelected.length ? "没有找到相关表盘" : "暂无适配的表盘"}>
                      {(marketQuery.trim() || marketTagsSelected.length > 0) && (
                        <PfButton aria-label="清除搜索和筛选" variant="secondary" onClick={() => { setMarketQuery(""); toggleMarketTag(null); }}>
                          重置
                        </PfButton>
                      )}
                    </EmptyState>
                  )}

                  {!marketError && filteredMarketFaces.length > 0 && (
                    <>
                      <PreviewGrid columns={marketColumns === 2 ? 2 : 3} maxWidth={PREVIEW_MAX_H}>
                        {cellWidth => filteredMarketFaces.map(face => {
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
                          const ownedPaid = findOwnedPaidForMarketFace(face, paidProducts);
                          return (
                            <button
                              key={face.id}
                              type="button"
                              onClick={() => openMarketFace(face)}
                              className="pf-market-item w-full min-w-0 flex flex-col items-center text-center cursor-pointer pf-press"
                            >
                              <DialPreviewFrame
                                screen={face.screen}
                                width={previewW}
                                height={previewH}
                                className="shrink-0"
                              >
                                <img
                                  src={face.coverUrl}
                                  alt=""
                                  width={previewW}
                                  height={previewH}
                                  loading="lazy"
                                  decoding="async"
                                  style={imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined}
                                  className="w-full h-full block object-cover"
                                />
                                {face.has_update && (
                                  <span className="absolute top-1 right-1 h-5 px-1.5 rounded-full bg-[var(--pf-card)] pf-card-border pf-fs-12 font-medium text-[var(--pf-amber)] shadow-[0_1px_3px_rgba(0,0,0,0.10)] flex items-center z-10">
                                    可更新
                                  </span>
                                )}
                              </DialPreviewFrame>
                              <div className="mt-2 w-full pf-fs-14 font-semibold text-[var(--pf-ink)] leading-snug truncate">
                                {face.name}
                              </div>
                              <MarketCardPrice face={face} ownedPaid={ownedPaid} memberTier={memberTier} />
                            </button>
                          );
                        })}
                      </PreviewGrid>
                    </>
                  )}
                    </>
                  )}
                </div>
                );
              })()}

              {/* Tab 3: 管理 */}
              {activeTab === "manage" && (() => {
                /** 进入「我的表盘」画廊：凡是通过盘坊安装有本机留档（含 Lua）或视频作品的表盘都展示预览 */
                const isDialInGallery = (d: InstalledDial) =>
                  !invoke || !!archivedIds.current[d.id] || !!videoDialProjects[d.id];
                /** 可编辑：非 Lua、非 vivo，且有本机留档（视频作品有自己的工程） */
                const isDialEditable = (d: InstalledDial) =>
                  !luaIds.current[d.id] &&
                  selectedDevice.brand !== "vivo" &&
                  isDialInGallery(d);
                const currentDial = dials.find(d => d.isCurrent) || null;
                const otherDials = dials.filter(d => d.id !== currentDial?.id);
                // 日常浏览不重复当前预览。整理时保留全部可卸载项，只有一块表盘时也可从顶部菜单操作。
                const galleryDials = (manageEditing ? dials : otherDials).filter(isDialInGallery);
                const compactDials = otherDials.filter(d => !isDialInGallery(d));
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
                    const entry = archivePreviews[`${addr}:${d.id}`] || archivePreviews[d.id];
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
                const heroFrame = frameSizeFor(heroScreen, 108, 144);
                const heroImgScale = previewImageScale(heroScreenTuple);
                const hasUpdate = (d: InstalledDial) =>
                  paidUpdateDials.has(d.id) || marketUpdateDials.has(d.id);
                /** 「可更新」橙色胶囊：顶卡、画廊、紧凑行共用 */
                const renderUpdatePill = (d: InstalledDial) => {
                  const paid = paidUpdateDials.get(d.id);
                  const market = marketUpdateDials.get(d.id);
                  const reason = paid ? paidFirmwareMatch(paid.product)?.reason
                    : market ? marketFirmwareMatch(market)?.reason : null;
                  if (reason) {
                    return (
                      <button type="button" disabled title={reason} aria-label={reason}
                        className="shrink-0 pf-fs-12 font-medium rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-muted)] px-2 py-0.5">
                        无法更新
                      </button>
                    );
                  }
                  if (paid) {
                    return (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          const hit = paidUpdateDials.get(d.id);
                          if (hit) runPaidInstall(hit.product, hit.variant);
                        }}
                        className="shrink-0 whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-0.5 cursor-pointer pf-press"
                      >
                        可更新
                      </button>
                    );
                  }
                  if (marketUpdateDials.has(d.id)) {
                    return (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          const hit = marketUpdateDials.get(d.id);
                          if (hit) startMarketInstall(hit);
                        }}
                        className="shrink-0 whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-0.5 cursor-pointer pf-press"
                      >
                        可更新
                      </button>
                    );
                  }
                  return null;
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
                  if (manageEditing) return;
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
                  <div key="tab-manage" ref={tabManageScroll.ref} onScroll={e => {
                    tabManageScroll.onScroll(e);
                    handleTabScroll(e);
                  }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab pb-24">
                    {/* 顶行：与其他一级页完全同款的大标题（52px 高、文字顶对齐、与内容对齐） */}
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big ml-2 h-[52px] shrink-0 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none whitespace-nowrap"
                    >
                      {TAB_TITLES.manage}
                    </h1>

                    {!isDeviceConnected ? (
                      <EmptyState
                        icon={linkRetrying ? <CircleNotch className="size-10 animate-spin" /> : <Watch className="size-10" weight="duotone" />}
                        title={linkRetrying ? "正在自动重连" : "连接后可管理表盘"}
                      >
                        <PfButton variant={linkRetrying ? "secondary" : "primary"} onClick={openDeviceDrawer}>
                          {linkRetrying ? "切换" : "连接"}
                        </PfButton>
                      </EmptyState>
                    ) : (
                      <div className={`transition-opacity duration-300 ${isDeviceSwitchingAnim ? "opacity-75" : "opacity-100"}`}>
                        <div className="flex items-center mx-[calc(16px-var(--pf-gutter))] pl-5 pr-1 pt-2 pb-7 max-[360px]:pl-2">
                          <div className="w-[43%] shrink-0 flex items-center justify-center">
                            <DialPreviewFrame
                              screen={heroScreenTuple}
                              width={heroFrame.w}
                              height={heroFrame.h}
                              innerClassName="bg-[#181B22]"
                              className={`shrink-0 ${currentDial && isDialEditable(currentDial) ? "cursor-pointer pf-press" : ""}`}
                              onClick={() => {
                                if (currentDial && isDialEditable(currentDial)) handleOpenDialEdit(currentDial);
                              }}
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

                          <div className="flex-1 min-w-0 flex flex-col items-start justify-center">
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

                            <div className="flex flex-wrap items-center gap-x-3 pf-note">
                              <span>{linkRetrying ? "重连中" : "已连接"}</span>
                              {selectedDevice.battery != null && <span>电量 {fmtBattery(selectedDevice.battery)}%</span>}
                            </div>
                            {currentDial && (
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 max-w-full pf-note">
                                <span className="min-w-0 max-w-full pf-scroll-name no-scrollbar">{currentDial.name}</span>
                                {renderUpdatePill(currentDial)}
                              </div>
                            )}
                            <div className="mt-3 flex w-full items-center gap-2 max-[360px]:gap-1">
                              {dials.length === 0 ? (
                                <PfButton aria-label="刷新表盘列表" size="sm" variant="secondary" onClick={refetchDials}>刷新</PfButton>
                              ) : currentDial && isDialEditable(currentDial) ? (
                                <>
                                  <PfButton aria-label="编辑表盘" size="sm" variant="primary-soft" onClick={() => handleOpenDialEdit(currentDial)}>编辑</PfButton>
                                  <PfIconButton compact onClick={e => openDialActionMenu(e, currentDial)} aria-label="更多操作" className="bg-[var(--pf-bg-5)]">
                                    <DotsThree className="size-5" weight="bold" />
                                  </PfIconButton>
                                </>
                              ) : currentDial ? (
                                <PfButton aria-label="更多操作" size="sm" variant="secondary" onClick={e => openDialActionMenu(e, currentDial)}>更多</PfButton>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        {/* 区块 2：我的表盘（白色圆角卡片，只放可编辑表盘） */}
                        {galleryDials.length > 0 && (
                          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                            <div className="flex items-center justify-between mb-3.5">
                              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">我的表盘</h3>
                              <PfButton
                                size="xs" variant={manageEditing ? "primary-soft" : "secondary"} aria-pressed={manageEditing}
                                onClick={() => {
                                  cancelDialLongPress();
                                  manageLongPressedRef.current = false;
                                  setManageEditing(v => !v);
                                }}
                              >
                                {manageEditing ? "完成" : "整理"}
                              </PfButton>
                            </div>
                            <PreviewGrid maxWidth={manageBaseScreen.width / manageBaseScreen.height < 0.55 ? 64 : 92}>
                              {cellWidth => galleryDials.map(dial => {
                                const gTuple = getManageDialScreen(dial, manageFallbackScreen);
                                const gScreen = screenInfoFromSize(gTuple[0], gTuple[1]);
                                const gFrame = frameSizeFor(gScreen, cellWidth, 130);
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
                                        actionLabel={manageEditing ? undefined : `${isDialEditable(dial) ? "编辑表盘" : "表盘操作"} ${dial.name}`}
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
                                          if (manageEditing) return;
                                          if (isDialEditable(dial)) handleOpenDialEdit(dial);
                                          else openDialMenuAtRect(dial, e.currentTarget.getBoundingClientRect());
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
                                    {manageEditing && (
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
                                  {manageEditing ? (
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
                                      使用中
                                    </span>
                                  ) : null}
                                </div>
                                );
                              })}
                            </PreviewGrid>
                          </div>
                        )}

                        {/* 区块 2.5：我的快应用（展示当前连接设备已安装的快应用，单行列表风格与「其他表盘」一致） */}
                        <div ref={motionList} className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                          <div className="px-4 pt-3.5 pb-2 flex items-baseline justify-between">
                            <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">我的快应用</h3>
                          </div>
                          {quickAppsLoading && quickApps.length === 0 ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] flex items-center gap-2 pf-fs-13 text-[var(--pf-muted)]">
                              <CircleNotch className="w-4 h-4 animate-spin" />
                              <span>正在读取已安装快应用</span>
                            </div>
                          ) : quickApps.length === 0 ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] pf-fs-13 font-normal text-[var(--pf-muted)]">
                              暂无已安装的快应用
                            </div>
                          ) : (
                            quickApps.map(app => {
                              const busy = uninstallingQuickAppPkg === app.packageName;
                              return (
                                <div
                                  key={app.packageName}
                                  className="px-4 py-3 flex items-center gap-3 border-t border-[var(--pf-bd-5)]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] pf-scroll-name no-scrollbar">
                                      {app.name}
                                    </div>
                                    {app.version ? (
                                      <div className="pf-meta mt-0.5 truncate">
                                        v{app.version}
                                      </div>
                                    ) : null}
                                  </div>
                                  <PfListActions
                                    name={app.name} label={busy ? "卸载中" : "卸载"} danger
                                    disabled={busy} onAction={() => setUninstallConfirmApp(app)}
                                  />
                                </div>
                              );
                            })
                          )}
                        </div>

                        {/* 区块 3：其他表盘（不可编辑表盘统一沉底，独立白卡） */}
                        {compactDials.length > 0 && (
                          <div ref={motionList} className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                            <div className="px-4 pt-3.5 pb-2 flex items-baseline justify-between">
                              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">其他表盘</h3>
                            </div>
                            {compactDials.map(dial => (
                              <div
                                key={dial.id}
                                className="px-4 py-3 flex items-center gap-3 border-t border-[var(--pf-bd-5)]"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] pf-scroll-name no-scrollbar">
                                    {dial.name}
                                  </div>
                                  <div className="pf-meta mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                                    {luaIds.current[dial.id]
                                      ? "暂不支持编辑"
                                      : selectedDevice.brand === "vivo"
                                        ? "已安装"
                                        : "不支持编辑"}
                                    {renderUpdatePill(dial)}
                                  </div>
                                </div>
                                <PfListActions
                                  name={dial.name} label="启用"
                                  onMore={e => openDialActionMenu(e, dial)}
                                  onAction={() => handleSetCurrentDial(dial)}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Tab 3: 设置（极简纯列表页） */}
              {activeTab === "settings" && (
                <div key="tab-settings" ref={tabSettingsScroll.ref} onScroll={e => {
                  tabSettingsScroll.onScroll(e);
                  handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter safe-top-tab pb-24">
                  <div>
                    {/* 大标题回归滚动流：1:1 跟手滚出顶栏，短页不折叠 */}
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big ml-2 h-[52px] shrink-0 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.settings}
                    </h1>

                    {/* 使用指引（4 步上手）：做成与「安装已购资源」同尺寸的大卡，第一眼就能看到 */}
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={openOnboardingGuide}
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

                    <div className="grid gap-3">
                      <SettingsRow standalone icon={<User size={20} />} title="账号"
                        detail={paidBound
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
                      {ECOSYSTEM_PARTNER.enabled && (
                        <div className="inline-flex items-center gap-2 py-1">
                          <span className="inline-flex items-center opacity-60">
                            <img
                              src={sixoneLogo}
                              alt={ECOSYSTEM_PARTNER.name}
                              className="h-[13px] w-auto object-contain pf-partner-logo"
                            />
                          </span>
                          <span aria-hidden="true" className="w-px h-2.5 bg-[var(--pf-bd-10)]" />
                          <span className="pf-fs-12 font-medium text-[var(--pf-muted)] leading-none">
                            {ECOSYSTEM_PARTNER.badge}
                          </span>
                        </div>
                      )}
                      <a
                        href={BEIAN_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={e => openLink(e, BEIAN_URL)}
                        className="inline-flex py-1 pf-fs-12 text-[var(--pf-muted)]"
                      >
                        {APP_BEIAN_NO}
                      </a>
                    </footer>
                  </div>
                </div>
              )}
            </div>
          )}


    </>
  );
}
