import React from "react";
import DialPreviewFrame, { AppIconFrame, previewCornerRadius, previewImageScale } from "../DialPreviewFrame";
import { invoke, frameSizeFor, DEMO_SCREEN, type ScreenInfo, type MarketFace } from "../tauri";
import MarketFilterPopover from "../components/MarketFilterPopover";
import { Lightning, CaretRight, FolderOpen, Watch, CircleNotch, X, CaretDown, Info, DotsThree, MagnifyingGlass, Palette, VideoCamera, Images, Stack, CrownSimple } from "@phosphor-icons/react";
import type { InstalledDial } from "../app/types";
import { TAB_TITLES, TOPBAR_H, TITLE_END_TOP, PREVIEW_MAX_H, APP_BEIAN_NO, BEIAN_URL } from "../app/constants";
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
    marketGridRef,
    marketCardInnerW,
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
    requestUninstallMarketApp,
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
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-6 safe-top-tab pb-24">
                  {/* 首屏没有大标题：内容从 68px 起点开始 */}
                  <div>
                    <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={openDeviceDrawer}
                      data-tour="device"
                      className={`inline-flex items-center gap-2 px-3.5 h-[40px] bg-[var(--pf-card)] rounded-full cursor-pointer active:scale-95 transition-all shadow-[0_1px_3px_rgba(0,0,0,0.02)] border border-[var(--pf-bd-5)] ${
                        isDeviceSwitchingAnim ? "ring-2 ring-[var(--pf-primary)] scale-105" : ""
                      }`}
                    >
                      {/* 连接状态：绿点=已连接，红点=未连接；掉线自动重连中显示「重连中…」 */}
                      <span className={`w-2 h-2 rounded-full ${isDeviceConnected ? "bg-[var(--pf-ok-solid)]" : linkRetrying ? "bg-[var(--pf-amber-solid)]" : "bg-[var(--pf-danger-solid)]"}`} />
                      <span className="pf-fs-13 font-medium text-[var(--pf-ink)] tracking-tight">
                        {isDeviceConnected ? selectedDevice.name : linkRetrying ? "重连中…" : "未连接设备"}
                      </span>
                      <div className="flex items-center gap-1 pl-0.5 pf-fs-12 font-medium text-[var(--pf-i-40)]">
                        <Lightning className="w-3.5 h-3.5 text-[var(--pf-amber)] fill-[var(--pf-amber)]" />
                        <span>{isDeviceConnected ? `${fmtBattery(selectedDevice.battery)}%` : "--%"}</span>
                      </div>
                      <CaretRight className="w-3.5 h-3.5 text-[var(--pf-i-25)] stroke-[2] ml-0.5" />
                    </button>
                    </div>
                  </div>

                  <div className="my-auto py-4">
                    {/* 全屏唯一品牌主色 Hero：「安装已购资源」是首页第一动作 */}
                    <button
                      type="button"
                      onClick={openPaidFlow}
                      data-tour="paid"
                      className="w-full min-h-[168px] rounded-3xl p-6 bg-[var(--pf-primary-solid)] text-white shadow-[0_10px_28px_rgba(67,97,238,0.22)] flex flex-col justify-between text-left active:scale-[0.99] transition-all cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <h2 className="pf-fs-22 font-bold text-white tracking-tight leading-tight">
                            安装已购资源
                          </h2>
                          <p className="pf-fs-13 font-medium text-white/75 mt-1.5">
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

                      <span className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-white text-[var(--pf-primary)] pf-fs-13 font-semibold self-start">
                        {paidBound
                          ? paidUpdateCount > 0
                            ? `立即更新（${paidUpdateCount}）`
                            : "查看已购资源"
                          : "去绑定爱发电"}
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
                          className="relative overflow-hidden row-span-2 h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col justify-between active:scale-[0.97] transition-all duration-200 cursor-pointer group"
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
                          className="h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 flex items-center justify-between gap-2 active:scale-[0.97] transition-all duration-200 cursor-pointer group"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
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
                          className="h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 flex items-center justify-between gap-2 active:scale-[0.97] transition-all duration-200 cursor-pointer group"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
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
                        className="mt-3 w-full flex items-center justify-between px-5 h-[52px] rounded-3xl bg-[var(--pf-card)] pf-card-border active:scale-[0.98] transition-all cursor-pointer shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                      >
                        <div className="flex items-center gap-3">
                          <FolderOpen className="w-5 h-5 text-[var(--pf-i-70)]" weight="bold" />
                          <span className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                            本地资源安装
                          </span>
                        </div>
                        <span className="pf-fs-13 font-normal text-[var(--pf-i-40)]">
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
                  if (marketAppCat && appCatOf(a) !== marketAppCat) return false;
                  const q = marketAppQuery.trim().toLowerCase();
                  if (!q) return true;
                  return [a.name, a.author || "", a.description || ""].some(s =>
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
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 safe-top-tab pb-24">
                  {/* 大标题行：与其他页面同一套写法（h1 自带 60px 高、文字顶部对齐） */}
                  <div className="h-[60px] shrink-0 flex items-center justify-between gap-3">
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big h-[60px] shrink-0 pl-2 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.market}
                    </h1>
                  </div>

                  {/* 分类切换：表盘 | 快应用（整行两段等宽；搜索词、滚动位置各自保留） */}
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)] mb-3 shrink-0">
                    {(["watchface", "quickapp"] as const).map(m => {
                      const active = marketMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => switchMarketMode(m)}
                          className={`h-9 rounded-full pf-fs-14 transition-colors cursor-pointer ${
                            active
                              ? "bg-[var(--pf-seg-on)] text-[var(--pf-ink)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] font-semibold"
                              : "text-[var(--pf-i-40)] font-medium"
                          }`}
                        >
                          {m === "watchface" ? "表盘" : "快应用"}
                        </button>
                      );
                    })}
                  </div>

                    {/* 搜索 + 筛选胶囊同一排（高度统一 h-9） */}
                    <div ref={marketTagWrapRef} className="relative z-30 flex items-center gap-2 mb-5 shrink-0">
                      <div className="relative flex-1 min-w-0">
                        <MagnifyingGlass className="w-4 h-4 text-[var(--pf-i-25)] stroke-[2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          value={marketMode === "quickapp" ? marketAppQuery : marketQuery}
                          onChange={e =>
                            (marketMode === "quickapp" ? setMarketAppQuery : setMarketQuery)(e.target.value)
                          }
                          placeholder={marketMode === "quickapp" ? "搜索快应用" : "搜索表盘"}
                          inputMode="search"
                          enterKeyHint="search"
                          className="w-full h-9 pl-9 pr-9 rounded-full bg-[var(--pf-control-bg)] border border-[var(--pf-control-bd)] pf-fs-14 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-i-30)] outline-none"
                        />
                        {(marketMode === "quickapp" ? marketAppQuery : marketQuery).length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              (marketMode === "quickapp" ? setMarketAppQuery : setMarketQuery)("")
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[var(--pf-bg-6)] flex items-center justify-center text-[var(--pf-i-40)] active:scale-95 transition-transform cursor-pointer"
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
                            className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center justify-center gap-1.5 pf-fs-13 font-medium tracking-tight active:scale-[0.98] transition-all cursor-pointer ${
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
                                  : "text-[var(--pf-i-30)]"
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
                          className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center justify-center gap-1.5 pf-fs-13 font-medium tracking-tight active:scale-[0.98] transition-all cursor-pointer ${
                            marketAppCat
                              ? "border-[var(--pf-primary-25)] bg-[var(--pf-primary-5)] text-[var(--pf-primary)]"
                              : "border-[var(--pf-control-bd)] bg-[var(--pf-control-bg)] text-[var(--pf-ink)]"
                          }`}
                        >
                          <span className="truncate">{marketAppCat ?? "全部"}</span>
                          <CaretDown
                            className={`w-3.5 h-3.5 stroke-[2] shrink-0 transition-transform duration-200 ${
                              marketAppCat ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-30)]"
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
                              className={`h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap transition-colors active:scale-95 cursor-pointer ${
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
                                  onClick={() => toggleMarketTag(tag)}
                                  className={`h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap transition-colors active:scale-95 cursor-pointer ${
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
                                className="h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap border border-[var(--pf-bd-10)] text-[var(--pf-i-55)] transition-colors active:scale-95 cursor-pointer"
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
                          <div className="flex items-center gap-1.5">
                            {(["全部", "工具", "游戏", "其他"] as const).map(cat => {
                              const active = cat === "全部" ? marketAppCat === null : marketAppCat === cat;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => {
                                    setMarketAppCat(cat === "全部" ? null : cat);
                                    setMarketAppCatMenu(false);
                                  }}
                                  className={`h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap transition-colors active:scale-95 cursor-pointer ${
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
                  {marketMode === "watchface" && marketBanners.length > 0 && (
                    <div className="mb-6">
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
                        {marketBanners.map(b => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={e => openMarketBanner(e, b)}
                            className="shrink-0 w-full snap-center rounded-3xl overflow-hidden bg-[var(--pf-bg-5)] cursor-pointer active:scale-[0.99] transition-transform"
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
                      {marketAppsLoading && !marketAppsLoaded && (
                        <p className="pf-fs-13 font-medium text-[var(--pf-i-40)] text-center py-10">正在加载…</p>
                      )}

                      {marketAppsError && (
                        <div className="px-1 py-8 text-center">
                          <p className="pf-fs-13 font-medium text-[var(--pf-danger)]">{marketAppsError}</p>
                          <button
                            type="button"
                            onClick={() => void loadMarketApps()}
                            className="mt-3 h-[40px] px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all cursor-pointer"
                          >
                            重试
                          </button>
                        </div>
                      )}

                      {!marketAppsError && marketAppsLoaded && filteredMarketApps.length === 0 && (
                        <div className="py-16 text-center">
                          <p className="pf-fs-16 font-medium text-[var(--pf-i-40)]">
                            {marketAppQuery.trim()
                              ? "没有找到相关快应用"
                              : marketAppCat
                                ? "该分类暂无快应用"
                                : "这台设备暂时没有可装的快应用"}
                          </p>
                          {!!marketAppCat && !marketAppQuery.trim() && (
                            <button
                              type="button"
                              onClick={() => {
                                setMarketAppCat(null);
                                setMarketAppCatMenu(false);
                              }}
                              className="mt-4 h-[40px] px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all cursor-pointer"
                            >
                              查看全部
                            </button>
                          )}
                        </div>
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
                              role="button"
                              tabIndex={0}
                              onClick={() => openMarketFace(app)}
                              className="w-full flex items-center gap-4 py-3.5 text-left active:opacity-60 transition-opacity cursor-pointer"
                            >
                              <AppIconFrame src={app.coverUrl} size={56} />
                              <div className="flex-1 min-w-0">
                                <div className="pf-fs-17 font-semibold text-[var(--pf-ink)] truncate">
                                  {app.name}
                                </div>
                                {marketAppBrief(app.description) && (
                                  <div
                                    className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1 leading-snug"
                                    style={{
                                      display: "-webkit-box",
                                      WebkitLineClamp: 2,
                                      WebkitBoxOrient: "vertical",
                                      overflow: "hidden"
                                    } as React.CSSProperties}
                                  >
                                    {marketAppBrief(app.description)}
                                  </div>
                                )}
                                {paid && (
                                  <MarketCardPrice face={app} ownedPaid={findOwnedPaidForMarketFace(app, paidProducts)} memberTier={memberTier} />
                                )}
                                {!paid && installing && firmwareReason && (
                                  <p className="pf-fs-12 text-[var(--pf-i-55)] mt-1 break-words">
                                    {firmwareReason}
                                  </p>
                                )}
                              </div>
                              {!paid && <button
                                type="button"
                                disabled={uninstalling || (installing && !!firmwareReason)}
                                title={installing ? firmwareReason ?? undefined : undefined}
                                onClick={e => {
                                  e.stopPropagation();
                                  // 已安装且没有更新 → 卸载（先确认）；有更新 → 更新；没装 → 安装
                                  if (app.installed && !app.has_update) requestUninstallMarketApp(app);
                                  else startMarketInstall(app);
                                }}
                                className={`shrink-0 w-[76px] h-9 rounded-full pf-fs-13 active:scale-95 transition-all cursor-pointer flex items-center justify-center disabled:opacity-60 disabled:active:scale-100 ${
                                  app.installed && !app.has_update
                                    ? "bg-[var(--pf-bg-6)] text-[var(--pf-i-45)] font-medium"
                                    : "bg-[var(--pf-primary-solid)] text-white font-semibold"
                                }`}
                              >
                                {uninstalling
                                  ? "卸载中"
                                  : app.installed
                                    ? app.has_update
                                      ? "更新"
                                      : "卸载"
                                    : "安装"}
                              </button>}
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {marketMode === "watchface" && (
                    <>
                  {marketLoading && !marketLoaded && (
                    <p className="pf-fs-13 font-medium text-[var(--pf-i-40)] text-center py-10">正在加载…</p>
                  )}

                  {marketError && (
                    <div className="px-1 py-8 text-center">
                      <p className="pf-fs-13 font-medium text-[var(--pf-danger)]">{marketError}</p>
                      <button
                        type="button"
                        onClick={() => void loadMarket()}
                        className="mt-3 h-[40px] px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all cursor-pointer"
                      >
                        重试
                      </button>
                    </div>
                  )}

                  {!marketError && marketLoaded && filteredMarketFaces.length === 0 && (
                    <div className="py-16 text-center">
                      <p className="pf-fs-16 font-medium text-[var(--pf-i-40)]">
                        {marketQuery.trim()
                          ? "没有找到相关表盘"
                          : marketTagsSelected.length >= 2
                            ? "所选标签下还没有表盘"
                            : marketTagsSelected.length === 1
                              ? "这个标签下还没有表盘"
                              : "还没有适配这台设备的表盘"}
                      </p>
                    </div>
                  )}

                  {!marketError && filteredMarketFaces.length > 0 && (
                    <>
                      <div ref={marketGridRef} className={`grid gap-x-3 gap-y-5 ${marketColumns === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
                        {filteredMarketFaces.map(face => {
                          // 一排 3 个、没有白卡：预览按「高 200 的自然宽度」算，列宽放不下就等比缩
                          const naturalW = Math.max(
                            1,
                            Math.round((face.screen[0] * PREVIEW_MAX_H) / face.screen[1])
                          );
                          const previewW =
                            marketCardInnerW > 0 ? Math.min(naturalW, marketCardInnerW) : naturalW;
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
                              className="pf-market-item min-w-0 flex flex-col items-center text-center cursor-pointer active:scale-[0.97] transition-transform"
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
                                  <span className="absolute top-1 right-1 h-5 px-1.5 rounded-full bg-[var(--pf-card)] pf-card-border pf-fs-10 font-medium text-[var(--pf-amber)] shadow-[0_1px_3px_rgba(0,0,0,0.10)] flex items-center z-10">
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
                      </div>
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
                // 顶部画布与下方列表都展示当前使用表盘，且排在对应区域第一位；
                // 「我的表盘」展示所有盘坊留档表盘（带预览图），非盘坊安装的沉到下方「其他表盘」。
                const orderedDials = currentDial ? [currentDial, ...otherDials] : dials;
                const galleryDials = orderedDials.filter(d => isDialInGallery(d));
                const compactDials = orderedDials.filter(d => !isDialInGallery(d));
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
                        className="shrink-0 pf-fs-12 font-medium rounded-full bg-[var(--pf-bg-10)] text-[var(--pf-i-25)] px-2 py-0.5">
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
                        className="shrink-0 whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-0.5 cursor-pointer active:scale-95 transition-all"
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
                        className="shrink-0 whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-0.5 cursor-pointer active:scale-95 transition-all"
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
                  const MENU_H = 132;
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
                  }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col overflow-y-auto no-scrollbar px-4 safe-top-tab pb-24">
                    {/* 顶行：与其他一级页完全同款的大标题（60px 高、文字顶对齐、左边距 32px） */}
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big h-[60px] shrink-0 pl-4 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none whitespace-nowrap"
                    >
                      {TAB_TITLES.manage}
                    </h1>

                    {!isDeviceConnected ? (
                      <div className="flex-1 flex flex-col items-center justify-center gap-3 py-12">
                        {/* 状态只展示不可点：唯一的操作是下面那颗按钮，避免两个入口打架 */}
                        <div className="inline-flex items-center gap-2 pf-fs-15 font-medium text-[var(--pf-i-55)]">
                          {linkRetrying ? (
                            <CircleNotch className="w-4 h-4 animate-spin" />
                          ) : (
                            <Watch className="w-4 h-4" weight="duotone" />
                          )}
                          <span>{linkRetrying ? "正在自动重连" : "未连接设备"}</span>
                        </div>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)]">
                          {linkRetrying ? "正在自动重连，稍等一下" : "请连接设备后再查看表盘列表"}
                        </p>
                        <button
                          type="button"
                          onClick={openDeviceDrawer}
                          className={
                            linkRetrying
                              ? "h-10 px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                              : "h-10 px-5 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-13 font-semibold active:scale-95 transition-all cursor-pointer"
                          }
                        >
                          {linkRetrying ? "手动切换设备" : "连接设备"}
                        </button>
                      </div>
                    ) : (
                      <div className={`transition-opacity duration-300 ${isDeviceSwitchingAnim ? "opacity-75" : "opacity-100"}`}>
                        {/* 区块 1：无白卡，左侧定宽居中表盘舞台 + 右侧等高设备信息列。
                            原来整组重心偏左：左侧内边距 4px → 20px，整组右移 16px。
                            舞台定宽居中会自带一圈空白，信息列离预览图太远：
                            舞台 44% → 43% 并把信息列的 pl-3 收平，整块左移约 14px。 */}
                        <div className="flex items-center pl-5 pr-1 pt-2 pb-7">
                          <div className="w-[43%] shrink-0 flex items-center justify-center">
                            <DialPreviewFrame
                              screen={heroScreenTuple}
                              width={heroFrame.w}
                              height={heroFrame.h}
                              innerClassName="bg-[#181B22]"
                              className={`shrink-0 ${currentDial && isDialEditable(currentDial) ? "cursor-pointer active:scale-[0.97] transition-transform" : ""}`}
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
                              className={`inline-flex items-center gap-1.5 max-w-full cursor-pointer active:opacity-70 transition-opacity ${
                                isDeviceSwitchingAnim ? "opacity-60" : ""
                              }`}
                            >
                              <span className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug whitespace-nowrap">
                                {formatCleanDeviceName(selectedDevice.name, connected.current.model || selectedDevice.model)}
                              </span>
                              <CaretDown weight="fill" className="w-3.5 h-3.5 text-[var(--pf-ink)] shrink-0" />
                            </button>

                            <div className="mt-1.5 flex items-center gap-2.5 pf-fs-13 font-normal text-[var(--pf-i-50)] leading-snug">
                              <span>{linkRetrying ? "重连中" : "已连接"}</span>
                              <span>电量 {fmtBattery(selectedDevice.battery)}%</span>
                            </div>

                            {currentDial && (
                              <div className="mt-1 flex items-center gap-1.5 max-w-full pf-fs-13 font-normal text-[var(--pf-i-50)] leading-snug">
                                <span className="truncate">{currentDial.name}</span>
                                {renderUpdatePill(currentDial)}
                              </div>
                            )}

                            {dials.length === 0 ? (
                              <button
                                type="button"
                                onClick={refetchDials}
                                className="mt-4 h-9 px-5 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-75)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                              >
                                刷新表盘列表
                              </button>
                            ) : currentDial && isDialEditable(currentDial) ? (
                              <div className="mt-4 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleOpenDialEdit(currentDial)}
                                  className="h-9 px-6 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-14 font-medium active:scale-95 transition-all cursor-pointer"
                                >
                                  编辑表盘
                                </button>
                                <button
                                  type="button"
                                  onClick={e => openDialActionMenu(e, currentDial)}
                                  aria-label="更多操作"
                                  className="w-9 h-9 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-50)] hover:bg-[var(--pf-bg-10)] flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                                >
                                  <DotsThree className="w-5 h-5" weight="bold" />
                                </button>
                              </div>
                            ) : currentDial ? (
                              <button
                                type="button"
                                onClick={e => openDialActionMenu(e, currentDial)}
                                className="mt-4 h-9 px-5 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-65)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                              >
                                更多操作
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {/* 区块 2：我的表盘（白色圆角卡片，只放可编辑表盘） */}
                        {galleryDials.length > 0 && (
                          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                            <div className="flex items-center justify-between mb-3.5 px-0.5">
                              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">我的表盘</h3>
                              <button
                                type="button"
                                onClick={() => {
                                  cancelDialLongPress();
                                  manageLongPressedRef.current = false;
                                  setManageEditing(v => !v);
                                }}
                                className={`px-3 h-[30px] rounded-full pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer ${
                                  manageEditing
                                    ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                                    : "bg-[var(--pf-bg-5)] text-[var(--pf-i-65)] hover:bg-[var(--pf-bg-10)]"
                                }`}
                              >
                                {manageEditing ? "完成" : "管理"}
                              </button>
                            </div>
                            <div className="grid grid-cols-3 gap-x-3 gap-y-4 justify-items-center">
                              {galleryDials.map(dial => {
                                const gTuple = getManageDialScreen(dial, manageFallbackScreen);
                                const gScreen = screenInfoFromSize(gTuple[0], gTuple[1]);
                                const gFrame = frameSizeFor(gScreen, 92, 130);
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
                                        className="cursor-pointer active:scale-[0.96] transition-transform select-none"
                                        onPointerDown={e => startDialLongPress(e, dial)}
                                        onPointerMove={moveDialLongPress}
                                        onPointerUp={cancelDialLongPress}
                                        onPointerCancel={cancelDialLongPress}
                                        onPointerLeave={cancelDialLongPress}
                                        onClick={() => {
                                          if (manageLongPressedRef.current) {
                                            manageLongPressedRef.current = false;
                                            return;
                                          }
                                          if (!manageEditing) handleOpenDialEdit(dial);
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
                                        aria-label="卸载表盘"
                                        className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-[var(--pf-danger-solid)] text-white flex items-center justify-center shadow-sm active:scale-90 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" weight="bold" />
                                      </button>
                                    )}
                                  </div>
                                  <div
                                    className={`mt-2 w-full px-0.5 text-center pf-fs-12 font-semibold leading-snug line-clamp-2 ${
                                      dial.isCurrent ? "text-[var(--pf-primary)]" : "text-[var(--pf-ink)]"
                                    }`}
                                  >
                                    {dial.name}
                                  </div>
                                  {manageEditing ? (
                                    dial.isCurrent ? (
                                      <span className="mt-1.5 h-6 px-3 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-11 font-medium inline-flex items-center">
                                        使用中
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleSetCurrentDial(dial)}
                                        className="mt-1.5 h-6 px-3 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-70)] pf-fs-11 font-medium active:scale-95 cursor-pointer"
                                      >
                                        启用
                                      </button>
                                    )
                                  ) : dial.isCurrent ? (
                                    <span className="mt-1 pf-fs-11 font-medium text-[var(--pf-primary)] leading-none">
                                      使用中
                                    </span>
                                  ) : null}
                                </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* 区块 2.5：我的快应用（展示当前连接设备已安装的快应用，单行列表风格与「其他表盘」一致） */}
                        <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                          <div className="px-4 pt-3.5 pb-2 flex items-baseline justify-between">
                            <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)]">我的快应用</h3>
                          </div>
                          {quickAppsLoading && quickApps.length === 0 ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] flex items-center gap-2 pf-fs-13 text-[var(--pf-i-40)]">
                              <CircleNotch className="w-4 h-4 animate-spin" />
                              <span>正在读取已安装快应用</span>
                            </div>
                          ) : quickApps.length === 0 ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] pf-fs-13 font-normal text-[var(--pf-i-35)]">
                              暂无已安装的快应用
                            </div>
                          ) : (
                            quickApps.map(app => {
                              const busy = uninstallingQuickAppPkg === app.packageName;
                              return (
                                <div
                                  key={app.packageName}
                                  className="px-4 py-3 flex items-center justify-between gap-3 border-t border-[var(--pf-bd-5)]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] truncate">
                                      {app.name}
                                    </div>
                                    {app.version ? (
                                      <div className="pf-fs-11 text-[var(--pf-i-35)] mt-0.5 truncate">
                                        v{app.version}
                                      </div>
                                    ) : null}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setUninstallConfirmApp(app)}
                                    className="h-7 px-3 rounded-full bg-[var(--pf-danger-10)] text-[var(--pf-danger)] pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                                  >
                                    {busy ? "卸载中" : "卸载"}
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>

                        {/* 区块 3：其他表盘（不可编辑表盘统一沉底，独立白卡） */}
                        {compactDials.length > 0 && (
                          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                            <div className="px-4 pt-3.5 pb-2 flex items-baseline justify-between">
                              <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)]">其他表盘</h3>
                            </div>
                            {compactDials.map(dial => (
                              <div
                                key={dial.id}
                                className="px-4 py-3 flex items-center justify-between gap-3 border-t border-[var(--pf-bd-5)]"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] truncate">
                                    {dial.name}
                                  </div>
                                  <div className="pf-fs-11 text-[var(--pf-i-35)] mt-0.5">
                                    {luaIds.current[dial.id]
                                      ? "暂不支持编辑"
                                      : selectedDevice.brand === "vivo"
                                        ? "已安装"
                                        : "不支持编辑"}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {renderUpdatePill(dial)}
                                  <button
                                    type="button"
                                    onClick={e => openDialActionMenu(e, dial)}
                                    aria-label="更多操作"
                                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--pf-i-30)] hover:bg-[var(--pf-bg-5)] active:scale-95 cursor-pointer"
                                  >
                                    <DotsThree className="w-5 h-5 stroke-[2]" />
                                  </button>
                                  {dial.isCurrent ? (
                                    <span className="h-7 px-3 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-12 font-medium inline-flex items-center">
                                      使用中
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSetCurrentDial(dial)}
                                      className="h-7 px-3 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-70)] pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer"
                                    >
                                      启用
                                    </button>
                                  )}
                                </div>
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
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 safe-top-tab pb-24">
                  <div>
                    {/* 大标题回归滚动流：1:1 跟手滚出顶栏，短页不折叠 */}
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big h-[60px] shrink-0 pl-2 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.settings}
                    </h1>

                    {/* 使用指引（4 步上手）：做成与「安装已购资源」同尺寸的大卡，第一眼就能看到 */}
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={openOnboardingGuide}
                        className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-6 shadow-[0_1px_3px_rgba(0,0,0,0.02)] active:scale-[0.97] transition-all duration-200 cursor-pointer group flex flex-col justify-between min-h-[168px]"
                      >
                        <div>
                          <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                            使用指引
                          </h2>
                          <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5">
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

                    {/* 账号：二级页（爱发电账号 / 小米账号 / 退出登录） */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("settings/account")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="8" r="4" />
                              <path d="M4 21a8 8 0 0 1 16 0" />
                            </svg>
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              账号
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                              {paidBound
                                ? userProfile.nickname
                                  ? "爱发电、小米已绑定"
                                  : "爱发电已绑定"
                                : userProfile.nickname
                                  ? "爱发电未绑定"
                                  : "绑定爱发电，同步已购资源"}
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>

                    {/* 设备与连接：二级页（当前设备 / 重新导入 / 后台保持连接） */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("settings/device")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <Watch className="w-5 h-5 stroke-[2]" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              设备与连接
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                              {isDeviceConnected
                                ? `已连接：${selectedDevice.name}`
                                : linkRetrying
                                  ? `重连中：${selectedDevice.name}`
                                  : "未连接"}
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>

                    {/* 个性化：外观 / 字号 / 本地资源安装 */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("settings/appearance")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <Palette className="w-5 h-5 stroke-[2]" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              个性化
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                              主题、字号、本地安装
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>

                    {/* 关于应用 */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("about")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <Info className="w-5 h-5 stroke-[2]" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              关于应用
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                              检查更新与使用反馈
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>
                    <footer className="mt-5 text-center">
                      <a
                        href={BEIAN_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={e => openLink(e, BEIAN_URL)}
                        className="inline-flex py-2 pf-fs-12 text-[var(--pf-i-40)]"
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
