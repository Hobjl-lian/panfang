import React from "react";
import { invoke, type CloudDevice } from "../tauri";
import { BottomSheet, InstallSheet, PfButton } from "./index";
import { FlapRescueSheet } from "./FlapRescueSheet";
import { MarketPreviewPicker } from "./MarketPreviewPicker";
import SmartDiagSheet from "./SmartDiagSheet";
import SpotlightTour from "../SpotlightTour";
import { Check, House, SlidersHorizontal, Watch, X, ArrowsClockwise, GearSix, Info, LockSimple, User, Storefront, CrownSimple } from "@phosphor-icons/react";
import { DIALOG_ACTION_PAIR, MOCK_DEVICES, SECONDARY_PAGES, SPOTLIGHT_STEPS } from "../app/constants";
import { snoozeUpdate } from "../app/storage";
import { formatEta, profileFromAccount, fmtSize, orderDevicesForSwitch } from "../app/helpers";
import { useRubberBand } from "../hooks/useRubberBand";
import { SubPageTopBar, DeviceCard } from "./AppSubComponents";
import { useAppCtx } from "../app/AppContext";

export function AppOverlays() {
  const {
    currentStep,
    userProfile,
    setUserProfile,
    connectingId,
    setConnectedId,
    selectedDevice,
    flapRescueOpen,
    setFlapRescueOpen,
    isDeviceDrawerOpen,
    setIsDeviceDrawerOpen,
    isDeviceConnected,
    setIsDeviceConnected,
    installStallCanCancel,
    humanize,
    TOAST_GAP,
    activeTab,
    toast,
    bottomBarH,
    spotlightOpen,
    closeSpotlight,
    memberTier,
    memberTitle,
    installPicker,
    installSheetPhase,
    setInstallSheetPhase,
    installKindRef,
    installProgress,
    installEtaSec,
    progressPhase,
    dialName,
    marketUpdateCount,
    marketDetail,
    marketOwnedAsk,
    setMarketOwnedAsk,
    memberBenefitOpen,
    setMemberBenefitOpen,
    marketOwnedAskTitleId,
    memberBenefitTitleId,
    previewPicker,
    setPreviewPicker,
    setDials,
    uninstallConfirmApp,
    setUninstallConfirmApp,
    videoDialProjects,
    setEditingDial,
    activeActionSheetDial,
    setActiveActionSheetDial,
    actionSheetPos,
    uninstallConfirmDial,
    setUninstallConfirmDial,
    showLogoutConfirm,
    setShowLogoutConfirm,
    xiaomiLoggingOut,
    setXiaomiLoggingOut,
    paidAccountConfirm,
    setPaidAccountConfirm,
    deviceRemoveConfirm,
    setDeviceRemoveConfirm,
    deviceMenu,
    setDeviceMenu,
    appUpdate,
    appUpdatePrompt,
    setAppUpdatePrompt,
    appUpdatePhase,
    videoNoticeOpen,
    runAppUpdateCheck,
    startAppUpdate,
    ackVideoNotice,
    failedDevice,
    showConnectHelpPrompt,
    setShowConnectHelpPrompt,
    installError,
    installStoppable,
    installedFeatureAction,
    setInstalledFeatureAction,
    openVideoFlow,
    openDepthFlow,
    installStopRequested,
    installPartial,
    mockDevicesList,
    setMockDevicesList,
    switchTab,
    pushRoute,
    helpFromDrawer,
    sheetDrag,
    sheetDragging,
    sheetClosing,
    requestCloseDeviceDrawer,
    goBackOr,
    resetStackTo,
    replaySpotlight,
    accountDevices,
    connected,
    batteryOf,
    wfItems,
    photoDialCache,
    archivePreviewCache,
    setArchivePreviews,
    archivedIds,
    luaIds,
    binSession,
    dialOptions,
    setRenderPreviewUrl,
    dialExitAsk,
    genExitAsk,
    setGenExitAsk,
    installedGenPlan,
    photoInstallAsk,
    setPhotoInstallAsk,
    photoInstallTargetRef,
    showToast,
    applyCloudDevices,
    removeDeviceFromList,
    clearHiddenDevices,
    handleSetCurrentDial,
    requestUninstallDial,
    handleConfirmUninstallQuickApp,
    refreshDials,
    openExternal,
    diagText,
    copyDiag,
    diagBusy,
    exportDiag,
    smartDiag,
    diagBanner,
    dismissDiagBanner,
    closeSmartDiag,
    openSmartDiag,
    startSmartDiag,
    diagBannerView,
    diagBannerMessage,
    connectGuideCard,
    handleDisconnectDevice,
    openDeviceMenu,
    onHandlePointerDown,
    onHandlePointerMove,
    onHandlePointerUp,
    handleSelectDevice,
    handleOpenDialEdit,
    afterBindRef,
    goPaidBindPage,
    doPaidUnbind,
    cancelStalledInstall,
    closeInstallSheet,
    installRecovery,
    hideInstallSmartDiag,
    openDiagSettings,
    installMarketPreview,
    startMarketInstall,
    uninstallMarketApp,
    runPaidInstall,
    toggleInstallPick,
    toggleInstallPickAll,
    cancelInstallPicker,
    confirmInstallPicker,
    requestStopPaidInstall,
    goMakeWallpaper,
    genSessionMade,
    genPendingEdit,
    cancelGenExitAsk,
    saveGenWallpapers,
    discardGenWallpapers,
    cancelDialExitAsk,
    leaveDialEditPage,
    drawerXiaomiFirst,
    flapVendor,
    flapDevWord,
    reconnectFlapDevice,
  } = useAppCtx();

  return (
    <>
        {/* 「⋯」菜单的全屏透明遮罩：点任意空白处即关闭 */}
        {currentStep === "main" && activeActionSheetDial && (
          <div
            className="fixed inset-0 z-[58] cursor-default"
            onClick={() => setActiveActionSheetDial(null)}
          />
        )}

        {/* 表盘卡的「⋯」菜单：画在页面顶层（fixed，贴着按钮坐标），
            **不能**放回卡片里 —— 卡片带 contain: paint，会把浮层裁成卡片大小。 */}
        {currentStep === "main" && activeActionSheetDial && actionSheetPos && (() => {
          const dial = activeActionSheetDial;
          return (
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed z-[59] w-36 bg-[var(--pf-sheet)] backdrop-blur-2xl rounded-2xl shadow-[0_8px_24px_rgba(0,0,0,0.10)] border border-[var(--pf-bd-10)] p-1.5 flex flex-col gap-0.5 pf-pop-in origin-top-right"
              style={{ left: actionSheetPos.left, top: actionSheetPos.top }}
            >
              {!dial.isCurrent && (
                <button
                  type="button"
                  onClick={() => handleSetCurrentDial(dial)}
                  className="w-full px-3 py-2 text-left pf-fs-13 font-medium text-[var(--pf-ink)] hover:bg-[var(--pf-bg-5)] rounded-xl transition-colors cursor-pointer"
                >
                  设为当前
                </button>
              )}

              {/* vivo 表盘没有可编辑的图层模型；Lua / 无留档表盘也进不了编辑器 */}
              {selectedDevice.brand !== "vivo" &&
                !luaIds.current[dial.id] &&
                (!invoke || !!archivedIds.current[dial.id] || !!videoDialProjects[dial.id]) && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveActionSheetDial(null);
                      handleOpenDialEdit(dial);
                    }}
                    className="w-full px-3 py-2 text-left pf-fs-13 font-medium text-[var(--pf-ink)] hover:bg-[var(--pf-bg-5)] rounded-xl transition-colors cursor-pointer"
                  >
                    编辑表盘
                  </button>
                )}

              <button
                type="button"
                onClick={() => {
                  setActiveActionSheetDial(null);
                  requestUninstallDial(dial);
                }}
                className="w-full px-3 py-2 text-left pf-fs-13 font-medium text-[var(--pf-danger)] hover:bg-[var(--pf-danger-10)] rounded-xl transition-colors cursor-pointer"
              >
                卸载表盘
              </button>
            </div>
          );
        })()}

        {/* 二级页统一顶栏（全局层，滚动与回弹都带不走） */}
        {(() => {
          const page = SECONDARY_PAGES[currentStep];
          if (!page) return null;
          return (
            <SubPageTopBar
              title={
                currentStep === "market_detail" && marketDetail?.restype === "quickapp"
                  ? "应用详情"
                  : page.title
              }
              onBack={() => goBackOr(page.back)}
              action={
                currentStep === "onboarding_guide"
                  ? {
                      label: "重看引导",
                      onClick: replaySpotlight
                    }
                  : undefined
              }
            />
          );
        })()}

        {/* 底部 Tab 栏（半透明底 + 均匀模糊 + 0.5px 发丝线，Miuix 式） */}
        {currentStep === "main" && (
          <div data-pf-bottombar className="pf-bottombar pf-hairline-top absolute bottom-0 left-0 right-0 px-2 pt-2.5 safe-bottom flex items-center justify-around z-30">
            <button
              type="button"
              onClick={() => switchTab("home")}
              className={`flex-1 flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                activeTab === "home" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
              }`}
            >
              <House className="w-6 h-6 stroke-[2.2]" />
              <span className="pf-fs-12 font-medium">首页</span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("market")}
              className="flex-1 flex items-center justify-center cursor-pointer"
            >
              <span
                data-tour="market"
                className={`flex flex-col items-center gap-1 px-4 py-1 rounded-2xl transition-colors ${
                  activeTab === "market" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
                }`}
              >
                <span className="relative">
                  <Storefront className="w-6 h-6 stroke-[2.2]" />
                  {marketUpdateCount > 0 && (
                    <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--pf-amber-solid)] ring-2 ring-[var(--pf-card)]" />
                  )}
                </span>
                <span className="pf-fs-12 font-medium">集市</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("manage")}
              className="flex-1 flex items-center justify-center cursor-pointer"
            >
              <span
                data-tour="manage"
                className={`flex flex-col items-center gap-1 px-4 py-1 rounded-2xl transition-colors ${
                  activeTab === "manage" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
                }`}
              >
                <SlidersHorizontal className="w-6 h-6 stroke-[2.2]" />
                <span className="pf-fs-12 font-medium">管理</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("settings")}
              className={`flex-1 flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                activeTab === "settings" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
              }`}
            >
              <GearSix className="w-6 h-6 stroke-[2.2]" />
              <span className="pf-fs-12 font-medium">设置</span>
            </button>
          </div>
        )}

        {/* 设备切换托盘（底部弹出） */}
        {isDeviceDrawerOpen && (
          <div
            className="absolute inset-0 z-50 flex flex-col justify-end"
            onClick={requestCloseDeviceDrawer}
          >
            {/* 遮罩：跟着托盘下拽变淡，关闭时一起淡出。
                这里**故意不用 backdrop-blur** —— 托盘滑出、卡片进场的整段时间里，
                背景模糊每帧都要重算，安卓 WebView 上就是「一卡一顿」的抽动源头。 */}
            <div
              className="absolute inset-0 transition-opacity duration-200"
              style={{ opacity: sheetClosing ? 0 : Math.max(0, 1 - sheetDrag / 360) }}
            >
              {/* pf-mask-in 带 fill-mode，会盖掉外层的拖动透明度，所以单独一层做入场淡入 */}
              <div className="absolute inset-0 bg-[var(--pf-mask)] pf-mask-in" />
            </div>
            {/* 底部托盘：宽度铺满屏幕，只有上方两个圆角（参考用户给的样式，颜色/圆角用我们自己的） */}
            <div
              className="relative bg-[var(--pf-card)] pf-card-border rounded-t-[28px] max-h-[88%] flex flex-col overflow-hidden sheet-up"
              style={{
                transform: sheetClosing
                  ? "translateY(100%)"
                  : sheetDrag
                    ? `translateY(${sheetDrag}px)`
                    : undefined,
                transition: sheetDragging ? "none" : "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)"
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* 抓手：按住会变深变宽，并且可以把托盘跟手拉下来 */}
              <div
                className="flex justify-center pt-2.5 pb-1.5 shrink-0 touch-none cursor-grab active:cursor-grabbing"
                onPointerDown={onHandlePointerDown}
                onPointerMove={onHandlePointerMove}
                onPointerUp={onHandlePointerUp}
                onPointerCancel={onHandlePointerUp}
              >
                <span
                  className={`h-1 rounded-full transition-all duration-150 ${
                    sheetDragging ? "w-11 bg-[var(--pf-bd-15)]" : "w-9 bg-[var(--pf-bg-15)]"
                  }`}
                />
              </div>

              {/* 标题 */}
              <div className="px-5 pt-1.5 pb-3 flex items-center justify-between shrink-0">
                <h3 className="pf-fs-20 font-semibold text-[var(--pf-ink)] tracking-tight">切换设备</h3>
                <button
                  type="button"
                  onClick={requestCloseDeviceDrawer}
                  aria-label="关闭"
                  className="-mr-2 w-10 h-10 rounded-full flex items-center justify-center text-[var(--pf-i-40)] cursor-pointer active:bg-[var(--pf-bg-5)] active:scale-95 transition-all shrink-0"
                >
                  <X className="w-5 h-5 stroke-[2]" />
                </button>
              </div>

              {/* 设备列表：当前设备排第一。橡皮筋交给全局 useRubberBand。 */}
              <div
                data-rb="y"
                data-rb-always="1"
                className="px-4 pb-4 overflow-y-auto no-scrollbar overscroll-contain min-h-0"
              >
                <div className="flex flex-col gap-2.5 py-5">
                  {/* 连不上时的引导卡：放在列表**上方**，保证一眼能看到（列表会把下方内容挤出屏幕） */}
                  {connectGuideCard}

                  {mockDevicesList.length === 0 && (
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] text-center py-3 leading-relaxed">
                      {userProfile.nickname
                        ? "列表里没有设备了，点下方「重新导入小米设备」找回"
                        : "还没有设备，点下方扫描附近的手表"}
                    </p>
                  )}

                  {/* 排序与标注都按「选中的设备」而不是「已连接的设备」：
                      没连上的时候也该看得出当前盯的是哪一台（参考图里就是「当前设备 / 未连接」）。
                      每张卡延迟 30ms 依次进场，视觉上是被托盘甩出来、间距一段段拉开。 */}
                  {orderDevicesForSwitch(mockDevicesList, selectedDevice.id).map((device, index) => (
                    <div
                      key={device.id}
                      className="card-in"
                      style={{ animationDelay: `${40 + index * 30}ms` }}
                    >
                      <DeviceCard
                        device={device}
                        isCurrent={selectedDevice.id === device.id}
                        isConnecting={connectingId === device.id}
                        isConnected={isDeviceConnected && selectedDevice.id === device.id}
                        onSelect={d => {
                          // 点已连接的那台只收托盘，绝不静默断连；断开留在右侧「⋯」菜单里
                          if (isDeviceConnected && selectedDevice.id === d.id) {
                            requestCloseDeviceDrawer();
                            return;
                          }
                          handleSelectDevice(d);
                        }}
                        onMore={openDeviceMenu}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* 底部：扫描 / 重新导入 / 登录（托盘的收尾操作，固定不滚动）
                  两个按钮同一层级，靠品牌色区分：蓝色=vivo（无需账号），橙色=小米（要素材来自小米账号）。
                  「重新导入」是小米账号专属，没登录就整个不出现 —— 否则 vivo 用户会以为它是个通用功能，
                  点下去却被送去登录小米账号（用户 2026-11-15 反馈）。
                  已登小米账号或列表里有小米设备时，小米操作排在 vivo 扫描上方；没登录补登录入口。 */}
              <div className="px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom,0px))] border-t border-[var(--pf-bd-5)] shrink-0 flex flex-col gap-2">
                {(() => {
                  const vivoButton = (
                    <button
                      type="button"
                      onClick={() => {
                        // 先收托盘再进连接引导页：两个底部面板不要叠着
                        requestCloseDeviceDrawer();
                        window.setTimeout(() => pushRoute("vivo-scan"), 260);
                      }}
                      className="w-full h-[44px] rounded-full bg-[var(--pf-primary-10)] hover:bg-[var(--pf-primary-15)] text-[var(--pf-primary)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Watch className="w-4 h-4 stroke-[2]" />
                      <span>扫描附近的 vivo 手表</span>
                    </button>
                  );
                  const xiaomiButton = userProfile.nickname ? (
                    <button
                      type="button"
                      onClick={() => {
                        // 重新导入 = 把小米账号下的设备**全拉回来**：先清掉「已移除」名单，再拉一次
                        clearHiddenDevices();
                        // App 内：重新拉一次账号设备 / 已连接设备则刷新表盘列表
                        if (invoke) {
                          const addr = connected.current.addr;
                          void (async () => {
                            try {
                              if (addr) await refreshDials(addr);
                              const devices = (await invoke("xiaomi_restore")) as CloudDevice[] | null;
                              applyCloudDevices(devices);
                            } catch (err) {
                              console.error("[xiaomi_restore] 重新导入失败：", err);
                              showToast("重新导入失败，请稍后重试", "error");
                            }
                          })();
                          return;
                        }
                        // 浏览器预览：把演示列表恢复原样（删除过的设备一并回来）
                        setMockDevicesList(MOCK_DEVICES);
                      }}
                      className="w-full h-[44px] rounded-full bg-[var(--pf-xiaomi-10)] hover:bg-[var(--pf-xiaomi-15)] text-[var(--pf-xiaomi-ink)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <ArrowsClockwise className="w-4 h-4 stroke-[2]" />
                      <span>重新导入小米设备</span>
                    </button>
                  ) : null;
                  return drawerXiaomiFirst ? (
                    <>
                      {xiaomiButton}
                      {vivoButton}
                    </>
                  ) : (
                    <>
                      {vivoButton}
                      {xiaomiButton}
                    </>
                  );
                })()}
                {!userProfile.nickname && (
                  <button
                    type="button"
                    onClick={() => {
                      requestCloseDeviceDrawer();
                      window.setTimeout(() => pushRoute("login"), 260);
                    }}
                    className="w-full h-[44px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <User className="w-4 h-4 stroke-[2]" />
                    <span>登录小米账号</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 卸载表盘二次确认：底部悬浮确认弹层 */}
        {uninstallConfirmDial && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setUninstallConfirmDial(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  卸载「{uninstallConfirmDial.name}」？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  卸载后将从设备移除此表盘，通过盘坊获取的表盘可随时重装
                </p>
              </div>

              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setUninstallConfirmDial(null)}
                  size="lg"
                  variant="secondary"
                >
                  取消
                </PfButton>
                <PfButton
                  type="button"
                  onClick={() => {
                    const id = uninstallConfirmDial.id;
                    const name = uninstallConfirmDial.name;
                    setUninstallConfirmDial(null);
                    // App 内：等设备真的卸载成功再移除列表项，失败则回读列表纠正显示
                    if (invoke && connected.current.addr) {
                      const addr = connected.current.addr;
                      invoke("watchface_uninstall", { addr, watchfaceId: id })
                        .then(() => {
                          setDials((prev) => prev.filter((d) => d.id !== id));
                          showToast(`已从手环卸载「${name}」`);
                          void refreshDials(addr);
                        })
                        .catch((err) => {
                          showToast(humanize(err, "uninstall"), "error");
                          void refreshDials(addr);
                        });
                      return;
                    }
                    setDials((prev) => prev.filter((d) => d.id !== id));
                    showToast(`已从手环卸载「${name}」`);
                  }}
                  size="lg"
                  variant="danger-soft"
                >
                  卸载
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* 卸载快应用二次确认：与表盘卸载同款底部弹层 */}
        {uninstallConfirmApp && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setUninstallConfirmApp(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  卸载快应用
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  确定从当前设备卸载「{uninstallConfirmApp.name}」吗？
                </p>
              </div>

              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setUninstallConfirmApp(null)}
                  size="lg"
                  variant="secondary"
                >
                  取消
                </PfButton>
                <PfButton
                  type="button"
                  onClick={() => {
                    const app = uninstallConfirmApp;
                    setUninstallConfirmApp(null);
                    if (app.marketApp) uninstallMarketApp(app.marketApp);
                    else void handleConfirmUninstallQuickApp(app);
                  }}
                  size="lg"
                  variant="danger-soft"
                >
                  确认卸载
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* 照片表盘页的安装确认：需先安装到手表，装完才能编辑壁纸 */}
        {photoInstallAsk && (() => {
          const ask = photoInstallAsk;
          return (
            <div
              className="absolute inset-0 z-[110] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
              onClick={() => setPhotoInstallAsk(null)}
            >
              <div
                className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center p-6"
                onClick={(e) => e.stopPropagation()}
              >
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  {ask.reinstall ? "重新安装表盘" : "安装照片表盘"}
                </h3>
                <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-2 leading-relaxed">
                  {ask.reinstall
                    ? `需通过盘坊重新安装一次「${ask.face.name}」才能编辑壁纸，是否立即安装？`
                    : `编辑壁纸前需要先安装「${ask.face.name}」，是否立即安装？`}
                </p>
                <div className="mt-6 grid grid-cols-2 gap-3">
                  <PfButton
                    type="button"
                    onClick={() => setPhotoInstallAsk(null)}
                    size="lg"
                    variant="secondary"
                  >
                    取消
                  </PfButton>
                  <PfButton
                    type="button"
                    onClick={() => {
                      setPhotoInstallAsk(null);
                      photoInstallTargetRef.current = ask.face.watchfaceId || ask.face.id;
                      if (ask.ownedPaid && ask.ownedVariant) {
                        runPaidInstall(ask.ownedPaid, ask.ownedVariant);
                      } else {
                        startMarketInstall(ask.face);
                      }
                    }}
                    size="lg"
                  >
                    立即安装
                  </PfButton>
                </div>
              </div>
            </div>
          );
        })()}

        {/* 连续 3 次连不上：主动问一句要不要看帮助（与退出登录确认同款底部弹层） */}
        {showConnectHelpPrompt && (
          <div
            className="absolute inset-0 z-[60] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setShowConnectHelpPrompt(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  连了 3 次都没成功
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  要不要看看正确的连接方法？
                </p>
              </div>
              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setShowConnectHelpPrompt(false)}
                  size="lg"
                  variant="secondary"
                >
                  再试一次
                </PfButton>
                <PfButton
                  type="button"
                  onClick={() => {
                    setShowConnectHelpPrompt(false);
                    helpFromDrawer.current = true;
                    pushRoute("connect-help");
                  }}
                  size="lg"
                >
                  看看怎么连
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* 爱发电账号二次确认：退出 / 换账号 */}
        {paidAccountConfirm && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setPaidAccountConfirm(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  {paidAccountConfirm === "switch" ? "换一个爱发电账号？" : "退出爱发电账号？"}
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  {paidAccountConfirm === "switch"
                    ? "将退出当前账号，并打开爱发电授权页，用新账号重新登录"
                    : "退出后需重新绑定，才能查看已购表盘"}
                </p>
              </div>

              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setPaidAccountConfirm(null)}
                  size="lg"
                  variant="secondary"
                >
                  取消
                </PfButton>
                <PfButton
                  type="button"
                  onClick={() => doPaidUnbind(paidAccountConfirm)}
                  size="lg"
                  variant="danger-soft"
                >
                  {paidAccountConfirm === "switch" ? "继续" : "退出"}
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* 移除设备二次确认：只从列表移除，小米账号不动 */}
        {/* 设备卡右侧「⋯」：贴着按钮弹出的小浮窗（只有两项，不遮挡整屏）。
            连接是主操作（点卡片），断开与删除是次要操作，放这里避免误触。 */}
        {deviceMenu && (
          <>
            {/* 点空白处关掉：透明遮罩，不压暗背景（这是小浮窗不是弹窗） */}
            <div className="fixed inset-0 z-[58]" onClick={() => setDeviceMenu(null)} />
            <div
              className="fixed z-[59] w-[176px] rounded-2xl overflow-hidden bg-[var(--pf-card)] pf-card-border shadow-[0_10px_30px_rgba(0,0,0,0.16)] pf-pop-in origin-top-right"
              style={{ left: deviceMenu.x, top: deviceMenu.y }}
            >
              <button
                type="button"
                disabled={!(isDeviceConnected && selectedDevice.id === deviceMenu.device.id)}
                onClick={() => {
                  const dev = deviceMenu.device;
                  setDeviceMenu(null);
                  // 断开连接 = 断开且**不再自动重连**（与点已连接那台同一套语义）
                  handleDisconnectDevice(dev);
                }}
                className="w-full text-left px-4 py-3 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer disabled:text-[var(--pf-i-20)] disabled:cursor-default disabled:active:bg-transparent"
              >
                断开连接
              </button>

              <button
                type="button"
                onClick={() => {
                  const dev = deviceMenu.device;
                  setDeviceMenu(null);
                  setDeviceRemoveConfirm(dev);
                }}
                className="w-full text-left px-4 py-3 pf-fs-16 font-medium text-[var(--pf-danger)] border-t border-[var(--pf-bd-5)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
              >
                删除设备
              </button>
            </div>
          </>
        )}

        {deviceRemoveConfirm && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setDeviceRemoveConfirm(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  从列表移除「{deviceRemoveConfirm.name}」？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  {deviceRemoveConfirm.brand === "vivo"
                    ? "移除后需要重新扫描才能连回来"
                    : "小米账号里的设备不受影响；点「重新导入小米设备」即可找回来"}
                </p>
              </div>

              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setDeviceRemoveConfirm(null)}
                  size="lg"
                  variant="secondary"
                >
                  取消
                </PfButton>
                <PfButton
                  type="button"
                  onClick={() => {
                    const dev = deviceRemoveConfirm;
                    setDeviceRemoveConfirm(null);
                    removeDeviceFromList(dev);
                  }}
                  size="lg"
                  variant="danger-soft"
                >
                  移除
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* 视频表盘首次进入：使用建议与风险说明（固定弹窗，点遮罩不关，必须点按钮） */}
        {videoNoticeOpen && currentStep === "video_watchface" && (
          <div className="absolute inset-0 z-[90] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in">
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5 overflow-y-auto no-scrollbar min-h-0">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight text-center">
                  视频表盘使用说明
                </h3>
                <div className="mt-3 space-y-1.5 pf-fs-13 font-normal text-[var(--pf-i-50)] leading-relaxed text-center">
                  <p>1. 视频不超过 3 秒</p>
                  <p>2. 优先选择「省电」或「标准」档</p>
                  <p>3. 播放方式选择「播放 1 次」</p>
                </div>
                <div className="mt-4 space-y-1.5 pf-fs-13 font-normal text-[var(--pf-i-50)] leading-relaxed text-center">
                  <p>不按推荐设置，可能耗电加快、滑动卡顿。</p>
                  <p>在表盘界面，或同时运行比较占内存的应用时，手环可能重启；重启只会释放内存，不会损坏表盘或系统。</p>
                </div>
              </div>
              <button
                type="button"
                onClick={ackVideoNotice}
                className="w-full shrink-0 py-3.5 border-t border-[var(--pf-bd-5)] pf-fs-16 font-semibold text-[var(--pf-primary)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
              >
                我已知晓
              </button>
            </div>
          </div>
        )}

        {/* App 更新：发现新版本（开屏自动弹出；与退出登录确认同款底部弹层） */}
        {appUpdatePrompt && appUpdate && (
          <div className="absolute inset-0 z-[60] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-top safe-bottom pf-sheet-layer pf-mask-in">
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[min(70vh,70dvh,100%)] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="shrink-0 pt-6 px-6 pb-3">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  发现新版本 v{appUpdate.version_name}
                </h3>
              </div>
              <div className="flex-1 min-h-0 px-6 pb-4 overflow-y-auto overscroll-contain touch-pan-y">
                <p className="pf-fs-13 text-[var(--pf-i-45)] font-normal leading-relaxed whitespace-pre-line break-words">
                  {appUpdate.notes?.trim() || "建议更新到最新版本，体验会更好"}
                </p>
              </div>
              {(appUpdate.mandatory || appUpdate.size) && (
                <div className="shrink-0 px-6 pb-4 space-y-1">
                  {appUpdate.mandatory && (
                    <p className="pf-fs-12 font-medium text-[var(--pf-danger)]">
                      当前版本过旧，更新后才能继续使用
                    </p>
                  )}
                  {appUpdate.size ? (
                    <p className="pf-fs-12 font-normal text-[var(--pf-i-30)]">
                      {Math.round((appUpdate.size / 1048576) * 10) / 10} MB，当前 v{appUpdate.current}
                    </p>
                  ) : null}
                </div>
              )}
              <div
                className={`grid shrink-0 gap-2.5 border-t border-[var(--pf-bd-5)] p-3 ${appUpdate.mandatory ? "" : "grid-cols-2"}`}
              >
                {!appUpdate.mandatory && (
                  <PfButton
                    type="button"
                    onClick={() => {
                      snoozeUpdate(appUpdate.version_name);
                      setAppUpdatePrompt(false);
                    }}
                    size="lg"
                    variant="secondary"
                  >
                    跳过
                  </PfButton>
                )}
                <PfButton
                  type="button"
                  onClick={() => void startAppUpdate()}
                  size="lg"
                >
                  立即更新
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* App 更新：下载 / 调起安装器的进度浮层（下载期间保持屏幕常亮） */}
        {appUpdatePhase && (
          <div className="absolute inset-0 z-[70] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in">
            <div className="pf-sheet-in w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col p-6 text-center">
              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                {appUpdatePhase.step === "downloading"
                  ? `正在下载 v${appUpdate?.version_name ?? ""}`
                  : "正在打开安装器"}
              </h3>
              <div className="mt-4 h-2 rounded-full bg-[var(--pf-bg-8)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--pf-primary-solid)] transition-all duration-200"
                  style={{ width: `${appUpdatePhase.step === "downloading" ? appUpdatePhase.percent : 100}%` }}
                />
              </div>
              <p className="pf-fs-12 font-normal text-[var(--pf-i-40)] mt-2.5">
                {appUpdatePhase.step === "downloading"
                  ? `${appUpdatePhase.percent}%，请保持应用在前台`
                  : "随后按系统提示点「安装」"}
              </p>
            </div>
          </div>
        )}

        {previewPicker && (
          <MarketPreviewPicker
            packages={previewPicker.face.previewPackages ?? []}
            onCancel={() => setPreviewPicker(null)}
            onInstall={packages => {
              setPreviewPicker(null);
              installMarketPreview(previewPicker.face, previewPicker.addr, packages);
            }}
          />
        )}

        {/* 全站统一安装浮层：集市/付费/本地/视频/景深都走这一层，不再跳全屏安装页 */}
        <InstallSheet
          phase={installSheetPhase}
          title={dialName}
          statusText={
            installSheetPhase === "done"
              ? installPartial
                ? `已安装 ${installPartial.installed}/${installPartial.total} 个，其余已按你的选择停止`
                : installKindRef.current === "quickapp"
                  ? "已装到你的手环"
                  : "已应用到你的手环"
              : installSheetPhase === "error"
                ? "安装没有完成"
                : progressPhase
          }
          progress={installProgress}
          etaText={
            installSheetPhase === "installing" && installProgress < 100 && installEtaSec != null
              ? `预计还需 ${formatEta(installEtaSec)}`
              : null
          }
          kind={installKindRef.current}
          error={installError}
          errorHint={
            installError?.includes("安装未确认")
              ? "重试会先删除手表上的半成品表盘，再重新安装"
              : null
          }
          stoppable={installStoppable}
          stopRequested={installStopRequested}
          onRequestStop={requestStopPaidInstall}
          canStallCancel={installStallCanCancel}
          onStallCancel={cancelStalledInstall}
          nextActionLabel={
            installedFeatureAction?.kind === "video"
              ? "制作视频表盘"
              : installedFeatureAction?.kind === "depth"
                ? "制作景深表盘"
                : installedGenPlan
                  ? "去做壁纸"
                  : null
          }
          onNextAction={() => {
            setInstallSheetPhase("idle");
            if (installedFeatureAction?.kind === "video") {
              const templateId = installedFeatureAction.templateId;
              setInstalledFeatureAction(null);
              openVideoFlow({ templateId });
            } else if (installedFeatureAction?.kind === "depth") {
              setInstalledFeatureAction(null);
              openDepthFlow();
            } else {
              goMakeWallpaper();
            }
          }}
          recovery={installRecovery}
          onSmartDiag={hideInstallSmartDiag ? undefined : () => startSmartDiag("install")}
          onClose={closeInstallSheet}
        />

        {smartDiag && (
          <SmartDiagSheet
            key={smartDiag.id}
            open={smartDiag.open}
            onClose={closeSmartDiag}
            result={smartDiag.result}
            startedAt={smartDiag.startedAt}
            savedTicket={smartDiag.savedTicket}
            initialTicket={smartDiag.initialTicket}
            actions={{
              check_update: () => {
                if (installSheetPhase === "error") {
                  closeInstallSheet();
                }
                void runAppUpdateCheck("manual");
              },
              open_bt_settings: () => void openDiagSettings("diag_open_bt_settings", "请确认手机系统蓝牙已开启"),
              open_app_settings: () => void openDiagSettings("diag_open_app_settings", "请在应用权限页开启蓝牙与定位权限"),
              retry_connect: smartDiag.scene === "connect" && failedDevice
                ? () => handleSelectDevice(failedDevice)
                : smartDiag.scene === "install" && installRecovery?.kind === "connect"
                  ? installRecovery.run
                  : undefined,
              retry_install: smartDiag.scene === "install" && installRecovery?.kind === "install"
                ? installRecovery.run
                : undefined,
            }}
            onOpenLink={openExternal}
            onCopyOffline={() => void copyDiag()}
            onExportOffline={() => void exportDiag()}
            offlineText={diagText}
            exportBusy={diagBusy}
            notify={showToast}
          />
        )}

        {/* 表盘编辑页「返回」时的防丢确认（改动尚未应用到手表时拦截） */}
        {dialExitAsk && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={cancelDialExitAsk}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={e => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  改动还没应用到手表
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  现在退出会丢失还没应用的壁纸和设置，确定离开吗？
                </p>
              </div>
              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={leaveDialEditPage}
                  size="lg"
                  variant="danger-soft"
                >
                  直接退出
                </PfButton>
                <PfButton
                  type="button"
                  onClick={cancelDialExitAsk}
                  size="lg"
                >
                  留在本页
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* 制作壁纸页「返回」时的保存确认（只在这一页新做了壁纸时才问） */}
        {genExitAsk && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={cancelGenExitAsk}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={e => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  要保存这次做的壁纸吗？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  {genPendingEdit
                    ? `这次做了 ${genSessionMade} 张，还有 1 张没生成，点保存会一起生成`
                    : `这次做了 ${genSessionMade} 张`}
                </p>
              </div>
              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => {
                    setGenExitAsk(false);
                    discardGenWallpapers();
                  }}
                  size="lg"
                  variant="danger-soft"
                >
                  不保存
                </PfButton>
                <PfButton
                  type="button"
                  onClick={() => {
                    setGenExitAsk(false);
                    saveGenWallpapers();
                  }}
                  size="lg"
                >
                  保存
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {showLogoutConfirm && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setShowLogoutConfirm(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  退出当前小米账号？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  退出后将断开当前小米设备，已绑定的爱发电账号和已购表盘不受影响
                </p>
              </div>

              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setShowLogoutConfirm(false)}
                  size="lg"
                  variant="secondary"
                >
                  取消
                </PfButton>
                <PfButton
                  type="button"
                  disabled={xiaomiLoggingOut}
                  onClick={async () => {
                    setXiaomiLoggingOut(true);
                    try {
                      const keepVivo = invoke ? (await invoke("xiaomi_logout")) === true : false;
                      if (invoke) {
                        accountDevices.current = [];
                        setMockDevicesList(devices => devices.filter(device => device.brand === "vivo"));
                        if (!keepVivo) {
                          connected.current = { addr: null, model: null, name: null };
                          batteryOf.current = {};
                          binSession.current = null;
                          dialOptions.current = null;
                          wfItems.current = [];
                          photoDialCache.current = {};
                          archivePreviewCache.current = {};
                          setArchivePreviews({});
                          setDials([]);
                          setRenderPreviewUrl(null);
                          setConnectedId(null);
                          setIsDeviceDrawerOpen(false);
                        }
                      }
                      setUserProfile(profileFromAccount(""));
                      if (!keepVivo) {
                        setEditingDial(null);
                        setIsDeviceConnected(false);
                        resetStackTo("welcome");
                      }
                      setShowLogoutConfirm(false);
                      showToast("已安全退出");
                    } catch (e) {
                      showToast(humanize(e, "xiaomi_logout"), "error");
                    } finally {
                      setXiaomiLoggingOut(false);
                    }
                  }}
                  size="lg"
                  variant="danger-soft"
                >
                  {xiaomiLoggingOut ? "正在退出…" : "退出登录"}
                </PfButton>
              </div>
            </div>
          </div>
        )}

        {/* 多包体安装：勾选要装哪些（表盘1..N = 安装顺序；默认全选，支持全选） */}
        {installPicker && (() => {
          const pickedCount = installPicker.picked.filter(Boolean).length;
          // 已选包体合计大小（用户最关心「这一装要传多少」）
          const pickedBytes = installPicker.files.reduce(
            (sum, f, i) => sum + (installPicker.picked[i] ? (f.size ?? 0) : 0),
            0
          );
          const pickedSize = fmtSize(pickedBytes);
          // 更新模式：没变的包不参与「全选」，默认也不勾（仍可手动勾选重装）
          const selectable = installPicker.files.map(
            (_, i) => !installPicker.updateMode || installPicker.status[i] !== "latest"
          );
          const selectableCount = selectable.filter(Boolean).length;
          const checkedSelectable = installPicker.picked.filter(
            (on, i) => selectable[i] && on
          ).length;
          const allOn = selectableCount > 0 && checkedSelectable === selectableCount;
          const someOn = checkedSelectable > 0 && !allOn;
          return (
            <div
              className="absolute inset-0 z-[80] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
              onClick={cancelInstallPicker}
            >
              <div
                className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="pt-6 px-6 pb-3 text-center">
                  <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                    {installPicker.updateMode ? "选择要更新的表盘" : "选择要安装的表盘"}
                  </h3>
                  <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                    {installPicker.updateMode
                      ? "默认只选有更新的款式，没变的可以不装"
                      : "默认全部安装，可以只勾选需要的"}
                  </p>
                </div>

                <div data-rb="y" className="max-h-[46vh] overflow-y-auto px-2 pb-1 min-h-0">
                  <button
                    type="button"
                    onClick={toggleInstallPickAll}
                    className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                  >
                    <span
                      className={`w-[22px] h-[22px] rounded-lg flex items-center justify-center shrink-0 border-2 ${
                        allOn || someOn ? "bg-[var(--pf-primary-solid)] border-[var(--pf-primary)]" : "bg-[var(--pf-card)] border-[var(--pf-bd-20)]"
                      }`}
                    >
                      {allOn ? (
                        <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                      ) : someOn ? (
                        <span className="w-2.5 h-[2px] bg-[var(--pf-card)] pf-card-border rounded-full" />
                      ) : null}
                    </span>
                    <span className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                      {installPicker.updateMode ? "全选可更新" : "全选"}
                    </span>
                  </button>
                  <div className="h-px bg-[var(--pf-bg-5)] mx-4" />
                  {installPicker.files.map((f, i) => {
                    const st = installPicker.status[i] ?? "normal";
                    return (
                      <button
                        key={f.file_id}
                        type="button"
                        onClick={() => toggleInstallPick(i)}
                        className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                      >
                        <span
                          className={`w-[22px] h-[22px] rounded-lg flex items-center justify-center shrink-0 border-2 ${
                            installPicker.picked[i] ? "bg-[var(--pf-primary-solid)] border-[var(--pf-primary)]" : "bg-[var(--pf-card)] border-[var(--pf-bd-20)]"
                          }`}
                        >
                          {installPicker.picked[i] && (
                            <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                          )}
                        </span>
                        <span className="flex-1 min-w-0 text-left">
                          <span
                            className={`block pf-fs-16 font-medium ${
                              st === "latest" ? "text-[var(--pf-i-45)]" : "text-[var(--pf-ink)]"
                            }`}
                          >
                            表盘{i + 1}
                            {f.version && (
                              <span className="ml-1.5 pf-fs-12 font-normal text-[var(--pf-i-35)]">
                                v{f.version}
                              </span>
                            )}
                          </span>
                          {installPicker.updateMode && st !== "normal" && (
                            <span
                              className={`block pf-fs-12 font-normal mt-0.5 ${
                                st === "latest"
                                  ? "text-[var(--pf-i-35)]"
                                  : st === "new"
                                    ? "text-[var(--pf-primary)]"
                                    : "text-[var(--pf-amber)]"
                              }`}
                            >
                              {st === "latest" ? "已是最新" : st === "new" ? "新增款式" : "有更新"}
                            </span>
                          )}
                        </span>
                        {/* 单个包体大小：多包体（比如 4 个配色近 40MB）装之前先有个数 */}
                        <span className="shrink-0 pf-fs-12 font-normal text-[var(--pf-i-35)] tabular-nums">
                          {fmtSize(f.size)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 已选合计：个数 + 大小（多包体一次装几十 MB，先让用户看清） */}
                <p className="px-6 pb-3 text-center pf-fs-12 font-normal text-[var(--pf-i-35)]">
                  {pickedCount > 0
                    ? `已选 ${pickedCount} 个表盘${pickedSize ? `，共 ${pickedSize}` : ""}`
                    : "至少选一个表盘"}
                </p>

                <div className={DIALOG_ACTION_PAIR}>
                  <PfButton
                    type="button"
                    onClick={cancelInstallPicker}
                    size="lg"
                    variant="secondary"
                  >
                    取消
                  </PfButton>
                  <PfButton
                    type="button"
                    onClick={confirmInstallPicker}
                    disabled={pickedCount === 0}
                    size="lg"
                  >
                    {installPicker.updateMode
                      ? pickedCount > 1
                        ? `更新 ${pickedCount} 个表盘`
                        : "更新这个表盘"
                      : "开始安装"}
                  </PfButton>
                </div>
              </div>
            </div>
          );
        })()}

        {/* 「我已购买」轻确认：未绑定爱发电时引导去绑定，绑完回原表盘详情页 */}
        <BottomSheet
          open={marketOwnedAsk}
          onClose={() => setMarketOwnedAsk(false)}
          zIndexClass="z-50"
          cardClassName="text-center"
          labelledBy={marketOwnedAskTitleId}
        >
          <div className="pt-6 px-6 pb-5 text-center">
            <div className="mx-auto w-11 h-11 rounded-full bg-[var(--pf-primary-7)] flex items-center justify-center mb-3">
              <LockSimple className="w-5 h-5 text-[var(--pf-primary)]" weight="bold" />
            </div>
            <h3 id={marketOwnedAskTitleId} className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug text-center">
              绑定爱发电账号
            </h3>
            <p className="pf-fs-13 text-[var(--pf-i-45)] font-normal mt-1.5 leading-relaxed text-center">
              绑定购买该表盘的爱发电账号后，系统会自动识别你已购的全部表盘并直接安装。
            </p>
          </div>
          <div className={DIALOG_ACTION_PAIR}>
            <PfButton
              type="button"
              onClick={() => setMarketOwnedAsk(false)}
              size="lg"
              variant="secondary"
            >
              暂不
            </PfButton>
            <PfButton
              type="button"
              onClick={() => {
                setMarketOwnedAsk(false);
                afterBindRef.current = "market_detail";
                goPaidBindPage();
              }}
              size="lg"
            >
              去绑定爱发电
            </PfButton>
          </div>
        </BottomSheet>

        {/* 会员权益说明：点集市标题右侧的会员微章打开 */}
        <BottomSheet
          open={memberBenefitOpen}
          onClose={() => setMemberBenefitOpen(false)}
          zIndexClass="z-50"
          cardClassName="text-center"
          labelledBy={memberBenefitTitleId}
        >
          <div className="pt-6 px-6 pb-5">
            <div className="mx-auto w-11 h-11 rounded-full bg-[var(--pf-amber-10)] flex items-center justify-center mb-3">
              <CrownSimple className="w-5 h-5 text-[var(--pf-amber)]" weight="fill" />
            </div>
            <h3 id={memberBenefitTitleId} className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
              {memberTitle ?? "会员"}权益
            </h3>
            <p className="pf-fs-13 text-[var(--pf-i-45)] font-normal mt-1.5 leading-relaxed">
              {memberTier === "top"
                ? "全场普通付费表盘享 1 元会员价，尊享会员免费表盘可免费获取。"
                : "全场普通付费表盘享 1 元会员价，不含尊享会员免费表盘（尊享免费表盘按原价计费）。"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMemberBenefitOpen(false)}
            className="w-full py-3.5 border-t border-[var(--pf-bd-5)] pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
          >
            知道了
          </button>
        </BottomSheet>

        {/* 反复断开：先确认官方健康 App 状态，再给「强停 → 重连」的最短路径 */}
        <FlapRescueSheet
          open={flapRescueOpen}
          vendor={flapVendor}
          devWord={flapDevWord}
          onClose={() => setFlapRescueOpen(false)}
          onReconnect={reconnectFlapDevice}
          onToast={showToast}
        />

        {/* 聚光灯界面引导：全屏遮罩 + 精准圆角镂空 */}
        <SpotlightTour open={spotlightOpen} steps={SPOTLIGHT_STEPS} onClose={closeSpotlight} />

        {/* 顶部排查结果横幅：弹出时弹窗已关，点一下原样打开那次结果（不再发请求）。
            两个按钮是兄弟节点，不做嵌套 button；safe-top 避开状态栏，z-[200] 压在所有浮层之上。 */}
        <p role="status" className="sr-only">{diagBanner?.exiting ? "" : diagBannerMessage}</p>
        {diagBanner && diagBannerView && (
          <div className="safe-top pointer-events-none absolute inset-x-4 top-0 z-[200] flex justify-center">
            <div
              className={`mt-2 grid w-full max-w-sm grid-cols-[minmax(0,1fr)_2.75rem] items-center gap-1 rounded-2xl bg-[var(--pf-card)] px-2 py-1.5 pf-card-border ${diagBanner.exiting ? "pf-mask-out" : "pf-mask-in pointer-events-auto"}`}
              style={{ boxShadow: "var(--pf-popover-shadow)" }}
            >
              <button
                type="button"
                disabled={diagBanner.exiting}
                className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-xl px-1 py-1 text-left active:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                onClick={() => openSmartDiag({ ...diagBanner.request, initialTicket: diagBanner.ticket })}
              >
                <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-full ${diagBannerView.tone}`}>
                  <diagBannerView.Icon className="size-[18px]" weight="bold" />
                </span>
                <span className="min-w-0 break-words">
                  <span className="block pf-fs-14 font-semibold leading-tight text-[var(--pf-ink)]">{diagBannerView.title}</span>
                  <span className="mt-0.5 block pf-fs-12 leading-tight text-[var(--pf-i-60)]">{diagBannerView.detail}</span>
                </span>
              </button>
              <button
                type="button"
                aria-label="关闭智能排查提示"
                disabled={diagBanner.exiting}
                className="group grid size-11 cursor-pointer place-items-center rounded-full text-[var(--pf-i-75)] focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                onClick={dismissDiagBanner}
              >
                <span className="grid size-8 place-items-center rounded-full bg-[var(--pf-bg-5)] group-hover:bg-[var(--pf-bg-10)] group-active:bg-[var(--pf-bg-10)]">
                  <X aria-hidden="true" className="size-4" weight="bold" />
                </span>
              </button>
            </div>
          </div>
        )}

        {/* 悬浮全局提示条：规范高 44，全圆角，底 #0C0D0E，白字 13/700
            error 用红叉，info 用蓝色信息，success 用绿勾；fixed + z-[200] 保证压在安装浮层之上 */}
        {toast && (
          <div
            className="fixed left-6 right-6 z-[200] flex justify-center pointer-events-none"
            // 浮窗跟随底栏：底栏低就往下、底栏高（编辑页应用栏/裁剪页面板）跟着抬，
            // 与底栏顶边恒定间隔 TOAST_GAP；无底栏页面用 80px 基础位置
            style={{ bottom: bottomBarH > 0 ? bottomBarH + TOAST_GAP : 80 }}
          >
            <div className="bg-[var(--pf-toast)] text-white pf-fs-13 font-medium min-h-[44px] max-w-full px-5 py-2.5 rounded-2xl flex items-center gap-2 text-center animate-in fade-in slide-in-from-bottom-2 duration-200 shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
              {toast.kind === "error" ? (
                <X className="w-4 h-4 text-[var(--pf-danger)] stroke-[2.5] shrink-0" />
              ) : toast.kind === "info" ? (
                <Info weight="fill" className="w-4 h-4 text-[var(--pf-primary)] shrink-0" />
              ) : (
                <Check className="w-4 h-4 text-[var(--pf-ok)] stroke-[2.5] shrink-0" />
              )}
              <span className="min-w-0 whitespace-normal break-words leading-snug">{toast.msg}</span>
            </div>
          </div>
        )}

    </>
  );
}
