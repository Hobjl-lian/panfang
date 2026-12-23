import { isMarketQuickAppInstalled } from "../app/marketUtils";
import { XiaomiDeviceActions } from "./XiaomiDeviceActions";
import { ConfirmDialog, SheetLayer, SheetPresence, UnsavedChangesSheet } from "./ModalSheet";
import { DeviceDrawerFrame } from "./DeviceDrawerFrame";
import React, { lazy, Suspense } from "react";
import { invoke } from "../tauri";
import { BottomSheet, PfButton, PfIconButton } from "./index";
import { InstallSheet, type InstallSheetProps } from "./InstallSheet";
import { FlapRescueSheet } from "./FlapRescueSheet";
import { MarketPreviewPicker } from "./MarketPreviewPicker";
import SpotlightTour from "../SpotlightTour";
import { Check, House, PuzzlePiece, Watch, X, GearSix, Info, LockSimple, Storefront, DotsThree } from "@phosphor-icons/react";
import { DIALOG_ACTION_PAIR, SECONDARY_PAGES, SPOTLIGHT_STEPS } from "../app/constants";
import { formatEta, profileFromAccount, fmtSize, orderDevicesForSwitch } from "../app/helpers";
import { isFirmwareBound, isMarketQuickApp, isPaidMarketFace, resourcePackage } from "../app/firmwareResources";
import { marketInstallState } from "../app/marketUtils";
import type { ActionMenuItem } from "../app/types";
import { BoundedScroll } from "./PageElements";
import { SubPageTopBar, DeviceCard } from "./AppSubComponents";
import { useAppCtx } from "../app/AppContext";

const SmartDiagSheet = lazy(() => import("./SmartDiagSheet"));

export function AppOverlays() {
  const ctx = useAppCtx();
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
    installPicker,
    installSheetPhase,
    setInstallSheetPhase,
    installKindRef,
    installProgress,
    installEtaSec,
    progressPhase,
    dialName,
    marketUpdateCount,
    marketAppUpdates,
    marketDetail,
    marketOwnedAsk,
    setMarketOwnedAsk,
    marketOwnedAskTitleId,
    previewPicker,
    setPreviewPicker,
    dials,
    setDials,
    uninstallingId,
    uninstallingQuickAppPkg,
    uninstallConfirmApp,
    setUninstallConfirmApp,
    videoDialProjects,
    setEditingDial,
    activeActionSheetDial,
    setActiveActionSheetDial,
    actionMenu,
    setActionMenu,
    openActionMenu,
    actionSheetPos,
    uninstallConfirmDial,
    setUninstallConfirmDial,
    showLogoutConfirm,
    setShowLogoutConfirm,
    xiaomiLoggingOut,
    setXiaomiLoggingOut,
    paidAccountConfirm,
    paidAfdianName,
    setPaidAccountConfirm,
    deviceRemoveConfirm,
    setDeviceRemoveConfirm,
    deviceMenu,
    setDeviceMenu,
    appUpdate,
    videoNoticeOpen,
    runAppUpdateCheck,
    ackVideoNotice,
    failedDevice,
    connectError,
    needsXiaomiReimport,
    reimportXiaomiDevices,
    xiaomiReimporting,
    invalidateXiaomiSession,
    showConnectHelpPrompt,
    setShowConnectHelpPrompt,
    installError,
    installErrorStatus,
    installStoppable,
    installedFeatureAction,
    setInstalledFeatureAction,
    installedNativeGuide,
    nativeUninstallRebootTip,
    setNativeUninstallRebootTip,
    openVideoFlow,
    openDepthFlow,
    installStopRequested,
    installPartial,
    mockDevicesList,
    setMockDevicesList,
    switchTab,
    pushRoute,
    helpFromDrawer,
    requestCloseDeviceDrawer,
    goBackOr,
    resetStackTo,
    replaySpotlight,
    accountDevices, cloudRows, importedRows,
    connected,
    batteryOf,
    resetDeviceManagement,
    isActiveConnection,
    isActiveDevice,
    removeDeviceDial,
    archivedIds,
    luaIds,
    nativeIds,
    binSession,
    dialOptions,
    setRenderPreviewUrl,
    dialExitAsk,
    genExitAsk,
    setGenExitAsk,
    installedGenPlan,
    photoInstallAsk,
    setPhotoInstallAsk,
    nativeInstallAsk,
    setNativeInstallAsk,
    photoInstallTargetRef,
    showToast,
    removeDeviceFromList,
    handleSetCurrentDial,
    requestUninstallDial,
    handleConfirmUninstallQuickApp,
    clearDialInstallState,
    findInstalledDialForMarketFace,
    isDialEditableOnDevice,
    requestUninstallMarketApp,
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
    genPartial,
    cancelGenExitAsk,
    saveGenWallpapers,
    discardGenWallpapers,
    cancelDialExitAsk,
    leaveDialEditPage,
    flapVendor,
    flapDevWord,
    reconnectFlapDevice,
  } = ctx;

  return (
    <>
        {/* 表盘卡的「⋯」菜单：画在页面顶层（fixed，贴着按钮坐标），
            **不能**放回卡片里 —— 卡片带 contain: paint，会把浮层裁成卡片大小。 */}
        {currentStep === "main" && activeActionSheetDial && actionSheetPos && (() => {
          const dial = activeActionSheetDial;
          return (
            <SheetLayer label="表盘操作" className="fixed inset-0 z-[59]" onClick={() => setActiveActionSheetDial(null)}>
              <div
                onClick={(e) => e.stopPropagation()}
                className="fixed w-36 bg-[var(--pf-sheet)] backdrop-blur-2xl rounded-2xl shadow-[0_8px_24px_rgba(0,0,0,0.10)] border border-[var(--pf-bd-10)] p-1.5 flex flex-col gap-0.5 pf-pop-in origin-top-right"
                style={{ left: actionSheetPos.left, top: actionSheetPos.top }}
              >
                {!dial.isCurrent && (
                  <button aria-label="设为当前"
                    type="button"
                    onClick={() => handleSetCurrentDial(dial)}
                    className="w-full min-h-11 px-3 py-2 text-center pf-fs-14 font-medium text-[var(--pf-ink)] hover:bg-[var(--pf-bg-5)] rounded-xl transition-colors cursor-pointer"
                  >
                    启用
                  </button>
                )}

                {/* vivo 表盘没有可编辑的图层模型；Lua / 原生应用 / 无留档表盘也进不了编辑器 */}
                {selectedDevice.brand !== "vivo" &&
                  !luaIds.current[dial.id] &&
                  !nativeIds.current[dial.id] &&
                  (!invoke || !!archivedIds.current[dial.id] || !!videoDialProjects[dial.id]) && (
                    <button aria-label="编辑表盘"
                      type="button"
                      onClick={() => {
                        setActiveActionSheetDial(null);
                        handleOpenDialEdit(dial);
                      }}
                      className="w-full min-h-11 px-3 py-2 text-center pf-fs-14 font-medium text-[var(--pf-ink)] hover:bg-[var(--pf-bg-5)] rounded-xl transition-colors cursor-pointer"
                    >
                      编辑
                    </button>
                  )}

                <button aria-label="卸载表盘"
                  type="button"
                  onClick={() => {
                    setActiveActionSheetDial(null);
                    requestUninstallDial(dial);
                  }}
                  className="w-full min-h-11 px-3 py-2 text-center pf-fs-14 font-medium text-[var(--pf-danger)] hover:bg-[var(--pf-danger-10)] rounded-xl transition-colors cursor-pointer"
                >
                  卸载
                </button>
              </div>
            </SheetLayer>
          );
        })()}

        {/* 通用「⋯」菜单（我的快应用、集市快应用与详情页共用） */}
        {actionMenu && (
          <SheetLayer label={actionMenu.label} className="fixed inset-0 z-[59]" onClick={() => setActionMenu(null)}>
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed w-36 bg-[var(--pf-sheet)] backdrop-blur-2xl rounded-2xl shadow-[0_8px_24px_rgba(0,0,0,0.10)] border border-[var(--pf-bd-10)] p-1.5 flex flex-col gap-0.5 pf-pop-in origin-top-right"
              style={{ left: actionMenu.pos.left, top: actionMenu.pos.top }}
            >
              {actionMenu.items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  aria-label={item.ariaLabel ?? item.label}
                  disabled={item.disabled}
                  onClick={() => {
                    setActionMenu(null);
                    item.onSelect();
                  }}
                  className={`w-full min-h-11 px-3 py-2 text-center pf-fs-14 font-medium rounded-xl transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default ${
                    item.danger
                      ? "text-[var(--pf-danger)] hover:bg-[var(--pf-danger-10)]"
                      : "text-[var(--pf-ink)] hover:bg-[var(--pf-bg-5)]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </SheetLayer>
        )}

        {/* 二级页统一顶栏（全局层，滚动与回弹都带不走） */}
        {(() => {
          const page = SECONDARY_PAGES[currentStep];
          if (!page) return null;
          let detailRight: React.ReactNode;
          if (currentStep === "market_detail" && marketDetail) {
            const face = marketDetail;
            const isRpkApp = isMarketQuickApp(face) && !isFirmwareBound(face);
            const isNativeApp = isFirmwareBound(face);
            const isPaid = isPaidMarketFace(face);
            const { ownedPaid, ownedVariant, firmwareReason, blockedHere, compatible } =
              marketInstallState(face, ctx);
            const canReinstall =
              compatible && !blockedHere && !firmwareReason && (!isPaid || (!!ownedPaid && !!ownedVariant));
            const triggerReinstall = () => {
              if (isPaid && ownedPaid && ownedVariant) runPaidInstall(ownedPaid, ownedVariant);
              else startMarketInstall(face);
            };
            const detailMenuItems: ActionMenuItem[] = [];
            if (isRpkApp) {
              const pkg = (isPaid && ownedPaid && ownedVariant
                ? (resourcePackage(ownedVariant) ?? resourcePackage(ownedPaid))
                : null) ?? resourcePackage(face);
              const isAppInstalled = isMarketQuickAppInstalled(pkg, !!(face.installed || ownedVariant?.installed), ctx);
              if (isAppInstalled) {
                const uninstalling = uninstallingId === face.id || (!!pkg && uninstallingQuickAppPkg === pkg);
                if (canReinstall) {
                  detailMenuItems.push({
                    label: "重新安装",
                    ariaLabel: `重新安装 ${face.name}`,
                    disabled: uninstalling,
                    onSelect: triggerReinstall,
                  });
                }
                if (pkg) {
                  detailMenuItems.push({
                    label: "卸载",
                    ariaLabel: `卸载 ${face.name}`,
                    danger: true,
                    disabled: uninstalling,
                    onSelect: () => requestUninstallMarketApp(face, pkg),
                  });
                }
              }
            } else {
              const installedDial = findInstalledDialForMarketFace(face, ownedPaid, ownedVariant);
              const isFaceInstalled = !!(installedDial || face.installed || ownedVariant?.installed);
              if (isFaceInstalled) {
                if (installedDial && !installedDial.isCurrent) {
                  detailMenuItems.push({
                    label: isNativeApp ? "切到载体表盘" : "启用",
                    ariaLabel: `${isNativeApp ? "切到载体表盘" : "启用"} ${face.name}`,
                    onSelect: () => handleSetCurrentDial(installedDial),
                  });
                }
                if (installedDial && !isNativeApp && isDialEditableOnDevice(installedDial)) {
                  detailMenuItems.push({
                    label: "编辑",
                    ariaLabel: `编辑 ${face.name}`,
                    onSelect: () => handleOpenDialEdit(installedDial),
                  });
                }
                if (canReinstall) {
                  detailMenuItems.push({
                    label: "重新安装",
                    ariaLabel: `重新安装 ${face.name}`,
                    onSelect: triggerReinstall,
                  });
                }
                if (installedDial) {
                  detailMenuItems.push({
                    label: "卸载",
                    ariaLabel: `卸载 ${face.name}`,
                    danger: true,
                    onSelect: () => requestUninstallDial(installedDial),
                  });
                }
              }
            }
            if (detailMenuItems.length > 0) {
              detailRight = (
                <PfIconButton
                  aria-label="更多操作"
                  className="pointer-events-auto -mr-2.5"
                  onClick={e => {
                    e.stopPropagation();
                    openActionMenu(e.currentTarget, `detail:${face.id}`, "更多操作", detailMenuItems);
                  }}
                >
                  <DotsThree className="size-6" weight="bold" />
                </PfIconButton>
              );
            }
          }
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
                      label: "首页导览",
                      onClick: replaySpotlight
                    }
                  : undefined
              }
              right={detailRight}
            />
          );
        })()}

        {/* 底部 Tab 栏（半透明底 + 均匀模糊 + 0.5px 发丝线，Miuix 式） */}
        {currentStep === "main" && (
          <div data-pf-bottombar data-drawer-covered={isDeviceDrawerOpen || undefined} className="pf-bottombar pf-hairline-top absolute bottom-0 left-0 right-0 px-2 pt-2.5 safe-bottom flex items-center justify-around z-30">
            <button
              type="button"
              aria-current={activeTab === "home" ? "page" : undefined}
              onClick={() => switchTab("home")}
              className={`flex-1 flex flex-col items-center py-1 gap-1 transition-colors cursor-pointer ${
                activeTab === "home" ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)] hover:text-[var(--pf-i-60)]"
              }`}
            >
              <House className="w-6 h-6 stroke-[2.2]" />
              <span className="pf-fs-12 font-medium">首页</span>
            </button>

            <button
              type="button"
              aria-current={activeTab === "market" ? "page" : undefined}
              onClick={() => switchTab("market")}
              className="flex-1 flex items-center justify-center cursor-pointer"
            >
              <span
                data-tour="market"
                className={`flex flex-col items-center gap-1 px-2 py-1 rounded-2xl transition-colors ${
                  activeTab === "market" ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)] hover:text-[var(--pf-i-60)]"
                }`}
              >
                <span className="relative">
                  <Storefront className="w-6 h-6 stroke-[2.2]" />
                  {marketUpdateCount + marketAppUpdates.count > 0 && (
                    <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--pf-amber-solid)] ring-2 ring-[var(--pf-card)]" />
                  )}
                </span>
                <span className="pf-fs-12 font-medium">集市</span>
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === "plugins" ? "page" : undefined}
              onClick={() => switchTab("plugins")}
              className="flex-1 flex items-center justify-center cursor-pointer"
            >
              <span
                data-tour="plugins"
                className={`flex flex-col items-center gap-1 px-2 py-1 rounded-2xl transition-colors ${
                  activeTab === "plugins" ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)] hover:text-[var(--pf-i-60)]"
                }`}
              >
                <PuzzlePiece className="w-6 h-6 stroke-[2.2]" />
                <span className="pf-fs-12 font-medium">插件</span>
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === "manage" ? "page" : undefined}
              onClick={() => switchTab("manage")}
              className="flex-1 flex items-center justify-center cursor-pointer"
            >
              <span
                data-tour="manage"
                className={`flex flex-col items-center gap-1 px-2 py-1 rounded-2xl transition-colors ${
                  activeTab === "manage" ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)] hover:text-[var(--pf-i-60)]"
                }`}
              >
                <Watch className="w-6 h-6 stroke-[2.2]" />
                <span className="pf-fs-12 font-medium">设备</span>
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === "settings" ? "page" : undefined}
              onClick={() => switchTab("settings")}
              className={`flex-1 flex flex-col items-center py-1 gap-1 transition-colors cursor-pointer ${
                activeTab === "settings" ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)] hover:text-[var(--pf-i-60)]"
              }`}
            >
              <GearSix className="w-6 h-6 stroke-[2.2]" />
              <span className="pf-fs-12 font-medium">设置</span>
            </button>
          </div>
        )}

        {/* 设备切换托盘（底部弹出） */}
        <SheetPresence>{isDeviceDrawerOpen && (
          <DeviceDrawerFrame onClose={requestCloseDeviceDrawer}>
            {/* 标题 */}
            <div className="px-5 pt-1.5 pb-3 grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 shrink-0">
              <span aria-hidden="true" className="w-11" />
              <h3 className="text-center pf-fs-20 font-semibold text-[var(--pf-ink)] tracking-tight">切换设备</h3>
              <button
                type="button"
                onClick={requestCloseDeviceDrawer}
                aria-label="关闭"
                className="justify-self-end -mr-2 size-11 rounded-full flex items-center justify-center text-[var(--pf-muted)] cursor-pointer active:bg-[var(--pf-bg-5)] pf-press shrink-0"
              >
                <X className="w-5 h-5 stroke-[2]" />
              </button>
            </div>

            {/* 设备列表：当前设备排第一。橡皮筋交给全局 useRubberBand。 */}
            <BoundedScroll
              viewportClassName="min-h-0"
              data-rb-soft="1"
              className="px-4 pb-4 no-scrollbar"
            >
              <div className="flex flex-col gap-2.5 py-5">
                {/* 连不上时的引导卡：放在列表**上方**，保证一眼能看到（列表会把下方内容挤出屏幕） */}
                {connectGuideCard}

                {/* 仅前五项错峰入场，长列表不累积等待。 */}
                {orderDevicesForSwitch(mockDevicesList, selectedDevice.id).map(device => (
                  <DeviceCard
                    key={device.id}
                    device={device}
                    showAddress={mockDevicesList.some(d => d.id !== device.id && d.name === device.name)}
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
                ))}
                <XiaomiDeviceActions drawer />
              </div>
            </BoundedScroll>

            <div className="px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom,0px))] border-t border-[var(--pf-bd-5)] shrink-0">
                  <button aria-label="扫描附近的 vivo 手表"
                    type="button"
                    onClick={() => pushRoute("vivo-scan", true)}
                    className="w-full h-[44px] rounded-full bg-[var(--pf-primary-10)] hover:bg-[var(--pf-primary-15)] text-[var(--pf-primary)] font-medium pf-fs-16 pf-press cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Watch className="w-4 h-4 stroke-[2]" />
                    <span>扫描 vivo</span>
                  </button>
            </div>
          </DeviceDrawerFrame>
        )}</SheetPresence>

        {/* 卸载表盘二次确认：底部悬浮确认弹层 */}
        {(() => {
          const uninstallIsNative = !!(uninstallConfirmDial && nativeIds.current[uninstallConfirmDial.id]);
          const uninstallNeedSwitch = !!(uninstallConfirmDial?.isCurrent && uninstallIsNative && dials.length > 1);
          return (
            <ConfirmDialog
              open={!!uninstallConfirmDial}
              title={uninstallIsNative ? "卸载原生应用" : "卸载表盘"}
              confirmLabel="卸载"
              danger="soft"
              itemName={uninstallConfirmDial?.name}
              description={
                uninstallNeedSwitch
                  ? "将先切回其他表盘再卸载。完成后请重启手环，图标才会彻底清除。"
                  : uninstallIsNative
                    ? "卸载后请重启一次手环，应用图标才会彻底清除。"
                    : "卸载后可随时重新安装。"
              }
              onCancel={() => setUninstallConfirmDial(null)}
              onConfirm={() => {
                if (!uninstallConfirmDial) return;
                const id = uninstallConfirmDial.id;
                const name = uninstallConfirmDial.name;
                const wasNative = uninstallIsNative;
                const fallback = uninstallNeedSwitch
                  ? dials.find((d) => d.id !== id && !nativeIds.current[d.id]) ?? dials.find((d) => d.id !== id)
                  : undefined;
                setUninstallConfirmDial(null);
                // App 内：等设备真的卸载成功再移除列表项，失败则回读列表纠正显示
                if (invoke) {
                  const addr = connected.current.addr;
                  if (!addr || !isActiveConnection(addr)) {
                    showToast("请先连接设备", "error");
                    return;
                  }
                  void (async () => {
                    try {
                      if (fallback) {
                        await invoke("watchface_set_current", { addr, watchfaceId: fallback.id });
                      }
                      await invoke("watchface_uninstall", { addr, watchfaceId: id });
                      removeDeviceDial(addr, id, fallback?.id);
                      void refreshDials(addr);
                      if (!isActiveDevice(addr)) return;
                      clearDialInstallState(id);
                      if (wasNative) {
                        setNativeUninstallRebootTip({ name });
                      } else {
                        showToast(`已从手环卸载「${name}」`);
                      }
                    } catch (err) {
                      showToast(humanize(err, "uninstall"), "error");
                      void refreshDials(addr);
                    }
                  })();
                  return;
                }
                delete nativeIds.current[id];
                setDials((prev) =>
                  prev
                    .filter((d) => d.id !== id)
                    .map((d) => (fallback && d.id === fallback.id ? { ...d, isCurrent: true } : d))
                );
                clearDialInstallState(id);
                if (wasNative) {
                  setNativeUninstallRebootTip({ name });
                } else {
                  showToast(`已从手环卸载「${name}」`);
                }
              }}
            />
          );
        })()}

        {/* 卸载原生应用载体后：提醒立即重启一次手环以清除列表条目 */}
        <SheetPresence>{nativeUninstallRebootTip && (
          <SheetLayer
            label="请重启手环"
            className="absolute inset-0 z-[110] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer"
            onClick={() => setNativeUninstallRebootTip(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in text-center p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                载体表盘已卸载
              </h3>
              <p className="mt-3 pf-fs-14 text-[var(--pf-muted)] text-left leading-relaxed [overflow-wrap:anywhere]">
                「{nativeUninstallRebootTip.name}」已卸载，请重启一次手环清除应用图标。
              </p>
              <div className="mt-6">
                <PfButton fullWidth size="md" onClick={() => setNativeUninstallRebootTip(null)}>
                  知道了
                </PfButton>
              </div>
            </div>
          </SheetLayer>
        )}</SheetPresence>

        {/* 卸载快应用二次确认：与表盘卸载同款底部弹层 */}
        <ConfirmDialog
          open={!!uninstallConfirmApp}
          title="卸载快应用" confirmLabel="卸载" danger="soft"
          itemName={uninstallConfirmApp?.name}
          description="将从当前设备卸载此应用。"
          onCancel={() => setUninstallConfirmApp(null)}
          onConfirm={() => {
            if (!uninstallConfirmApp) return;
            const app = uninstallConfirmApp;
            setUninstallConfirmApp(null);
            if (app.marketApp) uninstallMarketApp(app.marketApp);
            else void handleConfirmUninstallQuickApp(app);
          }}
        />

        {/* 照片表盘页的安装确认：需先安装到手表，装完才能编辑壁纸 */}
        <SheetPresence>{photoInstallAsk && (() => {
          const ask = photoInstallAsk;
          const description = ask.reinstall
            ? `需先通过盘坊重装「${ask.face.name}」才能编辑壁纸。`
            : `编辑壁纸前需先安装「${ask.face.name}」。`;
          return (
            <SheetLayer label="安装相册表盘"
              className="absolute inset-0 z-[110] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer"
              onClick={() => setPhotoInstallAsk(null)}
            >
              <div
                className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in text-center p-6"
                onClick={(e) => e.stopPropagation()}
              >
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  {ask.reinstall ? "重新安装表盘" : "安装相册表盘"}
                </h3>
                <p className={`pf-fs-13 font-normal text-[var(--pf-muted)] mt-2 leading-relaxed [overflow-wrap:anywhere] ${description.length > 22 ? "text-left" : "text-center text-balance"}`}>
                  {description}
                </p>
                <div className="mt-6 grid grid-cols-2 gap-3">
                  <PfButton
                    type="button"
                    onClick={() => setPhotoInstallAsk(null)}
                    size="md"
                    variant="secondary"
                  >
                    取消
                  </PfButton>
                  <PfButton aria-label="立即安装"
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
                    size="md"
                  >
                    安装
                  </PfButton>
                </div>
              </div>
            </SheetLayer>
          );
        })()}</SheetPresence>

        {/* 原生应用安装前二次确认：展示精确设备型号与固件号 */}
        <SheetPresence>{nativeInstallAsk && (() => {
          const ask = nativeInstallAsk;
          return (
            <SheetLayer label="安装原生应用"
              className="absolute inset-0 z-[110] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer"
              onClick={() => setNativeInstallAsk(null)}
            >
              <div
                className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in p-6"
                onClick={(e) => e.stopPropagation()}
              >
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug text-center">
                  安装「{ask.name}」
                </h3>
                <div className="mt-4 rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3 space-y-2 text-left">
                  <div className="flex items-center justify-between gap-3 pf-fs-13">
                    <span className="text-[var(--pf-muted)]">目标设备</span>
                    <span className="font-medium text-[var(--pf-ink)] truncate">{ask.deviceLabel}</span>
                  </div>
                  <div className="h-px bg-[var(--pf-bg-8)]" />
                  <div className="flex items-center justify-between gap-3 pf-fs-13">
                    <span className="text-[var(--pf-muted)]">当前固件</span>
                    <span className="font-mono font-medium text-[var(--pf-ink)]">{ask.firmwareVersion}</span>
                  </div>
                </div>
                <p className="mt-3.5 px-0.5 pf-fs-13 text-[var(--pf-muted)] leading-relaxed text-left">
                  安装后在手环表盘点击「安装」或「激活」即可启用；如需卸载，删除此表盘并重启手环即可。
                </p>
                <div className="mt-5 grid grid-cols-2 gap-3">
                  <PfButton
                    type="button"
                    onClick={() => setNativeInstallAsk(null)}
                    size="md"
                    variant="secondary"
                  >
                    取消
                  </PfButton>
                  <PfButton aria-label="确认安装"
                    type="button"
                    onClick={() => ask.onConfirm(true)}
                    size="md"
                  >
                    确认安装
                  </PfButton>
                </div>
              </div>
            </SheetLayer>
          );
        })()}</SheetPresence>

        {/* 连续 3 次连不上：主动问一句要不要看帮助（与退出登录确认同款底部弹层） */}
        <SheetPresence>{showConnectHelpPrompt && (
          <SheetLayer label="连接帮助"
            className="absolute inset-0 z-[60] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer"
            onClick={() => setShowConnectHelpPrompt(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  连了 3 次都没成功
                </h3>
                <p className="pf-note font-normal mt-1.5 leading-relaxed">
                  要不要看看正确的连接方法？
                </p>
              </div>
              <div className={DIALOG_ACTION_PAIR}>
                <PfButton aria-label="再试一次"
                  type="button"
                  onClick={() => setShowConnectHelpPrompt(false)}
                  size="md"
                  variant="secondary"
                >
                  重试
                </PfButton>
                <PfButton aria-label="看看怎么连"
                  type="button"
                  onClick={() => {
                    setShowConnectHelpPrompt(false);
                    helpFromDrawer.current = true;
                    pushRoute("connect-help");
                  }}
                  size="md"
                >
                  帮助
                </PfButton>
              </div>
            </div>
          </SheetLayer>
        )}</SheetPresence>

        {/* 爱发电账号二次确认：退出 / 换账号 */}
        <SheetPresence>{paidAccountConfirm && (() => {
          const description = paidAccountConfirm === "switch"
            ? `将退出「${paidAfdianName || "当前账号"}」并重新登录。`
            : "退出后需重新绑定才能同步已购资源。";
          return (
          <SheetLayer label="爱发电账号"
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer"
            onClick={() => setPaidAccountConfirm(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  {paidAccountConfirm === "switch" ? "换一个爱发电账号？" : "退出爱发电账号？"}
                </h3>
                <p className={`pf-note font-normal mt-1.5 leading-relaxed [overflow-wrap:anywhere] ${description.length > 22 ? "text-left" : "text-center text-balance"}`}>
                  {description}
                </p>
              </div>

              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setPaidAccountConfirm(null)}
                  size="md"
                  variant="secondary"
                >
                  取消
                </PfButton>
                <PfButton
                  type="button"
                  onClick={() => doPaidUnbind(paidAccountConfirm)}
                  size="md"
                  variant="danger-soft"
                >
                  {paidAccountConfirm === "switch" ? "继续" : "退出"}
                </PfButton>
              </div>
            </div>
          </SheetLayer>
          );
        })()}</SheetPresence>

        {/* 移除设备二次确认：只从列表移除，小米账号不动 */}
        {/* 设备卡右侧「⋯」：贴着按钮弹出的小浮窗（只有两项，不遮挡整屏）。
            连接是主操作（点卡片），断开与删除是次要操作，放这里避免误触。 */}
        {deviceMenu && (
          <SheetLayer label="设备操作" className="fixed inset-0 z-[59]" onClick={() => setDeviceMenu(null)}>
            <div
              onClick={e => e.stopPropagation()}
              className="fixed w-[176px] rounded-2xl overflow-hidden bg-[var(--pf-card)] pf-card-border shadow-[0_10px_30px_rgba(0,0,0,0.16)] pf-pop-in origin-top-right"
              style={{ left: deviceMenu.x, top: deviceMenu.y }}
            >
              <button aria-label="断开连接"
                type="button"
                disabled={!(isDeviceConnected && selectedDevice.id === deviceMenu.device.id)}
                onClick={() => {
                  const dev = deviceMenu.device;
                  setDeviceMenu(null);
                  // 断开连接 = 断开且**不再自动重连**（与点已连接那台同一套语义）
                  handleDisconnectDevice(dev);
                }}
                className="w-full text-center px-4 py-3 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer disabled:text-[var(--pf-i-20)] disabled:cursor-default disabled:active:bg-transparent"
              >
                断开
              </button>

              <button aria-label="删除设备"
                type="button"
                onClick={() => {
                  const dev = deviceMenu.device;
                  setDeviceMenu(null);
                  setDeviceRemoveConfirm(dev);
                }}
                className="w-full text-center px-4 py-3 pf-fs-16 font-medium text-[var(--pf-danger)] border-t border-[var(--pf-bd-5)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
              >
                删除
              </button>
            </div>
          </SheetLayer>
        )}

        <ConfirmDialog
          open={!!deviceRemoveConfirm}
          title="移除设备" confirmLabel="移除" danger="soft"
          itemName={deviceRemoveConfirm?.name}
          description={deviceRemoveConfirm?.brand === "vivo"
            ? "移除后需重新扫描连接。"
            : "仅从列表移除，可随时重新同步。"}
          onCancel={() => setDeviceRemoveConfirm(null)}
          onConfirm={() => {
            if (!deviceRemoveConfirm) return;
            const dev = deviceRemoveConfirm;
            setDeviceRemoveConfirm(null);
            removeDeviceFromList(dev);
          }}
        />

        {/* 视频表盘首次进入：使用建议与风险说明（固定弹窗，点遮罩不关，必须点按钮） */}
        <SheetPresence>{videoNoticeOpen && currentStep === "video_watchface" && (
          <SheetLayer label="视频表盘使用说明" className="absolute inset-0 z-[90] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer">
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5 overflow-y-auto no-scrollbar min-h-0">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight text-center">
                  视频表盘使用说明
                </h3>
                <ol className="mt-3 rounded-2xl bg-[var(--pf-bg-4)] px-4 py-3 pl-8 list-decimal text-left space-y-1.5 pf-fs-13 text-[var(--pf-i-70)]">
                  <li>视频不超过 3 秒</li>
                  <li>优先选择「省电」或「标准」档</li>
                  <li>播放方式选择「单次」</li>
                </ol>
                <p className="mt-4 pf-note text-left leading-relaxed">
                  超出建议设置可能导致耗电加快或卡顿。偶发重启仅用于释放内存，不会损坏系统。
                </p>
              </div>
              <div className="px-5 pb-5 shrink-0">
                <PfButton aria-label="我已知晓" fullWidth size="md" onClick={ackVideoNotice}>
                  知道了
                </PfButton>
              </div>
            </div>
          </SheetLayer>
        )}</SheetPresence>

        {previewPicker && !appUpdate?.mandatory && (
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
        <UnifiedInstallSheet plugin={ctx.pluginSheet}
          phase={installSheetPhase}
          title={dialName}
          statusText={
            installSheetPhase === "done"
              ? installedNativeGuide
                ? installedNativeGuide.switched
                  ? "已安装到当前表盘"
                  : "原生应用表盘已安装"
                : installPartial
                  ? `已安装 ${installPartial.installed}/${installPartial.total} 个，其余已停止`
                  : installKindRef.current === "quickapp"
                    ? "快应用已安装"
                    : "表盘已应用"
              : installSheetPhase === "error"
                ? installErrorStatus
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
          guideCard={
            installedNativeGuide
              ? {
                  confirmLabel: "知道了",
                  steps: [
                    {
                      title: "点亮手环，点击「安装」或「激活」",
                      desc: installedNativeGuide.switched
                        ? "按表盘提示完成激活，应用会自动加入应用列表。"
                        : `先切到「${installedNativeGuide.name}」表盘，再按提示完成激活。`,
                    },
                    {
                      title: "去手环应用列表打开",
                      desc: "激活成功后，进入应用列表点击图标即可使用。",
                    },
                    {
                      title: "可随时换回常用表盘",
                      desc: "激活后换表盘不影响使用；手环重启后切回此表盘再点一次即可。",
                    },
                  ],
                }
              : null
          }
          nextActionLabel={
            installedFeatureAction?.kind === "video"
              ? "制作视频表盘"
              : installedFeatureAction?.kind === "depth"
                ? "制作景深表盘"
                : installedGenPlan
                  ? "制作壁纸"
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
              openDepthFlow({ openTemplates: true });
            } else {
              goMakeWallpaper();
            }
          }}
          recovery={installRecovery}
          onSmartDiag={hideInstallSmartDiag ? undefined : () => startSmartDiag("install")}
          onClose={closeInstallSheet}
        />

        {smartDiag && (
          <Suspense fallback={null}>
            <SmartDiagSheet
              key={smartDiag.id}
              open={smartDiag.open}
              onClose={closeSmartDiag}
              result={smartDiag.result}
              startedAt={smartDiag.startedAt}
              savedTicket={smartDiag.savedTicket}
              initialTicket={smartDiag.initialTicket}
              xiaomiRecovery={smartDiag.scene === "connect" && needsXiaomiReimport && connectError ? {
                hint: connectError,
                busy: xiaomiReimporting,
                onReimport: () => void reimportXiaomiDevices(),
              } : undefined}
              actions={{
                check_update: () => {
                  if (installSheetPhase === "error") {
                    closeInstallSheet();
                  }
                  void runAppUpdateCheck("manual");
                },
                open_bt_settings: () => void openDiagSettings("diag_open_bt_settings", "请确认手机系统蓝牙已开启"),
                open_app_settings: () => void openDiagSettings("diag_open_app_settings", "请在应用权限页开启蓝牙与定位权限"),
                retry_connect: smartDiag.scene === "connect" && failedDevice && !needsXiaomiReimport
                  ? () => handleSelectDevice(failedDevice, true)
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
          </Suspense>
        )}

        {/* 表盘编辑页「返回」时的防丢确认（改动尚未应用到手表时拦截） */}
        <UnsavedChangesSheet
          open={dialExitAsk}
          title="放弃更改？"
          description="退出后，未应用到手表的壁纸和设置将丢失。"
          onCancel={cancelDialExitAsk}
          onDiscard={leaveDialEditPage}
        />

        <UnsavedChangesSheet
          open={genExitAsk}
          title={genPartial && !genSessionMade ? "继续编辑？" : undefined}
          description={genPartial
            ? genSessionMade
              ? `当前壁纸未完成。保存仅保留成品 ${genSessionMade} 张，放弃会清空本次所有壁纸。`
              : "补全素材后才能保存。放弃将清空当前壁纸。"
            : genPendingEdit
              ? genSessionMade ? `当前壁纸将和已生成的 ${genSessionMade} 张一起保存。` : "保存时会生成壁纸并返回编辑页。"
              : `保存 ${genSessionMade} 张壁纸并返回编辑页。`}
          onCancel={cancelGenExitAsk}
          onDiscard={() => {
            setGenExitAsk(false);
            discardGenWallpapers();
          }}
          onSave={genPartial && !genSessionMade ? undefined : () => {
            setGenExitAsk(false);
            void saveGenWallpapers(genPartial);
          }}
        />

        <SheetPresence>{showLogoutConfirm && (
          <SheetLayer label="退出小米账号"
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer"
            onClick={() => setShowLogoutConfirm(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  退出当前小米账号？
                </h3>
                <p className="pf-note font-normal mt-1.5 text-left leading-relaxed">
                  将断开当前小米设备，爱发电已购资源不受影响。
                </p>
              </div>

              <div className={DIALOG_ACTION_PAIR}>
                <PfButton
                  type="button"
                  onClick={() => setShowLogoutConfirm(false)}
                  size="md"
                  variant="secondary"
                >
                  取消
                </PfButton>
                <PfButton
                  type="button"
                  disabled={xiaomiLoggingOut}
                  onClick={async () => {
                    setXiaomiLoggingOut(true);
                    if (invoke) invalidateXiaomiSession();
                    try {
                      const keepVivo = invoke ? (await invoke("xiaomi_logout")) === true : false;
                      if (invoke) {
                        resetDeviceManagement([
                          ...accountDevices.current.flatMap(device => device.mac ? [device.mac] : []),
                          ...(!keepVivo ? [selectedDevice.id] : [])
                        ]);
                        cloudRows.current = [];
                        importedRows.current = [];
                        accountDevices.current = [];
                        setMockDevicesList(devices => devices.filter(device => device.brand === "vivo"));
                        if (!keepVivo) {
                          connected.current = { addr: null, model: null, name: null };
                          batteryOf.current = {};
                          binSession.current = null;
                          dialOptions.current = null;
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
                  size="md"
                  variant="danger-soft"
                >
                  {xiaomiLoggingOut ? "退出中" : "退出"}
                </PfButton>
              </div>
            </div>
          </SheetLayer>
        )}</SheetPresence>

        {/* 多包体安装：勾选要装哪些（表盘1..N = 安装顺序；默认全选，支持全选） */}
        <SheetPresence>{installPicker && (() => {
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
            <SheetLayer label="选择安装款式"
              className="absolute inset-0 z-[80] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer"
              onClick={cancelInstallPicker}
            >
              <div
                className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="pt-6 px-6 pb-3 text-center">
                  <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                    {installPicker.updateMode ? "选择要更新的表盘" : "选择要安装的表盘"}
                  </h3>
                  <p className="pf-note font-normal mt-1.5 leading-relaxed">
                    {installPicker.updateMode
                      ? "全选只勾选有更新和新增的款式"
                      : "可取消不需要的款式"}
                  </p>
                </div>

                <BoundedScroll viewportClassName="max-h-[46vh] min-h-[80px]" data-rb-soft="1" className="px-2 pb-2">
                  <button
                    type="button"
                    role="checkbox" aria-checked={someOn ? "mixed" : allOn}
                    disabled={!selectableCount}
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
                      全选
                    </span>
                  </button>
                  <div className="h-px bg-[var(--pf-bg-5)] mx-4" />
                  {installPicker.files.map((f, i) => {
                    const st = installPicker.status[i] ?? "normal";
                    return (
                      <button
                        key={f.file_id}
                        type="button"
                        role="checkbox" aria-checked={installPicker.picked[i]}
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
                          <span className="block pf-fs-16 font-medium text-[var(--pf-ink)] [overflow-wrap:anywhere]">
                              {f.file_name?.split(/[\\/]/).pop()?.replace(/\.(bin|rpk)$/i, "").trim() || `表盘 ${i + 1}`}
                          </span>
                          <span className="mt-1 flex flex-wrap items-center justify-start gap-x-2 gap-y-0.5 pf-meta tabular-nums">
                            {installPicker.updateMode && st !== "normal" && (
                              <span className={st === "latest" ? "" : st === "new" ? "text-[var(--pf-primary)]" : "text-[var(--pf-amber)]"}>
                                {st === "latest" ? "最新，可重装" : st === "new" ? "新增款式" : "有更新"}
                              </span>
                            )}
                            {f.version && <span className="min-w-0 [overflow-wrap:anywhere]">v{f.version}</span>}
                            <span className="whitespace-nowrap">{fmtSize(f.size)}</span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </BoundedScroll>

                {/* 已选合计：个数 + 大小（多包体一次装几十 MB，先让用户看清） */}
                <p className="px-6 py-2.5 text-left pf-note">
                  {pickedCount > 0
                    ? `已选 ${pickedCount} 款${pickedSize ? `，共 ${pickedSize}` : ""}`
                    : "至少选一个表盘"}
                </p>

                <div className={DIALOG_ACTION_PAIR}>
                  <PfButton
                    type="button"
                    onClick={cancelInstallPicker}
                    size="md"
                    variant="secondary"
                  >
                    取消
                  </PfButton>
                  <PfButton
                    type="button"
                    onClick={confirmInstallPicker}
                    disabled={pickedCount === 0}
                    size="md"
                  >
                    {installPicker.updateMode ? "更新" : "安装"}
                  </PfButton>
                </div>
              </div>
            </SheetLayer>
          );
        })()}</SheetPresence>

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
            <p className="pf-note font-normal mt-1.5 leading-relaxed text-center">
              绑定爱发电账号，同步已购资源。
            </p>
          </div>
          <div className={DIALOG_ACTION_PAIR}>
            <PfButton
              type="button"
              onClick={() => setMarketOwnedAsk(false)}
              size="md"
              variant="secondary"
            >
              暂不
            </PfButton>
            <PfButton aria-label="去绑定爱发电"
              type="button"
              onClick={() => {
                setMarketOwnedAsk(false);
                afterBindRef.current = "market_detail";
                goPaidBindPage();
              }}
              size="md"
            >
              绑定
            </PfButton>
          </div>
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
            <div key={toast.kind + toast.msg} role={toast.kind === "error" ? "alert" : "status"} data-pf-toast={toast.kind} className="bg-[var(--pf-toast)] text-white pf-fs-13 font-medium min-h-[44px] max-w-full px-5 py-2.5 rounded-2xl flex items-center gap-2 text-center shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
              {toast.kind === "error" ? (
                <X className="w-4 h-4 text-[var(--pf-danger)] stroke-[2.5] shrink-0" />
              ) : toast.kind === "info" ? (
                <Info weight="fill" className="w-4 h-4 text-[var(--pf-primary)] shrink-0" />
              ) : (
                <Check className="w-4 h-4 text-[var(--pf-ok)] stroke-[2.5] shrink-0" />
              )}
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere] leading-snug">{toast.msg}</span>
            </div>
          </div>
        )}

    </>
  );
}


// 整个应用只挂载一份安装托盘。切换任务时不能继承上一个任务的重试、停止或制作操作。
function UnifiedInstallSheet({ plugin, ...standard }: InstallSheetProps & { plugin: InstallSheetProps | null }) {
  return <InstallSheet {...(plugin ?? standard)} />;
}
