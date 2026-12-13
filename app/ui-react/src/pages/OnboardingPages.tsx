import { XiaomiDeviceActions } from "../components/XiaomiDeviceActions";
import React, { useEffect, useRef } from "react";
import { CaretRight, Watch, CircleNotch, ArrowSquareOut } from "@phosphor-icons/react";
import { LEGAL_BASE, APP_BEIAN_NO, BEIAN_URL, TOPBAR_H, TITLE_END_TOP, TITLE_SWITCH_AT } from "../app/constants";
import { storeOnboarding } from "../app/storage";
import { orderDevicesForSwitch } from "../app/helpers";
import { PfButton, PfButtonGroup } from "../components/Button";
import { DeviceCard } from "../components/AppSubComponents";
import { useAppCtx } from "../app/AppContext";

export function OnboardingPages() {
  const {
    currentStep,
    userProfile,
    isLoggingIn,
    connectingId,
    connectedId,
    deviceSelectScroll,
    loginButtonText,
    loginError,
    mockDevicesList,
    vivoScanning,
    vivoSearched,
    vivoFound,
    pushRoute,
    resetStackTo,
    openLink,
    connectGuideCard,
    handleWebLogin,
    setMiLogSheetOpen,
    openDeviceMenu,
    handleSelectDevice,
    startVivoScan,
    handlePickVivoDevice,
  } = useAppCtx();

  // 「选择设备」页同款 Miuix 折叠大标题：上滑越过阈值时大标题淡出、顶栏居中标题平滑淡入
  const deviceBigTitleRef = useRef<HTMLDivElement | null>(null);
  const deviceSmallTitleRef = useRef<HTMLDivElement | null>(null);
  const deviceTitleCollapsedRef = useRef(false);

  const syncDeviceSelectHeader = (scrollTop: number, force = false) => {
    const wasCollapsed = deviceTitleCollapsedRef.current;
    const collapsed = wasCollapsed ? scrollTop > 32 : scrollTop > TITLE_SWITCH_AT;
    if (!force && collapsed === wasCollapsed) return;
    deviceTitleCollapsedRef.current = collapsed;
    if (deviceBigTitleRef.current) {
      deviceBigTitleRef.current.dataset.hide = collapsed ? "1" : "0";
    }
    if (deviceSmallTitleRef.current) {
      deviceSmallTitleRef.current.dataset.show = collapsed ? "1" : "0";
    }
  };

  useEffect(() => {
    if (currentStep !== "device_select") return;
    const top = deviceSelectScroll.ref.current?.scrollTop ?? 0;
    syncDeviceSelectHeader(top, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep]);

  return (
    <>
          {/* 0. 首屏：选手表（只有两台都没接过的首次启动才出现） */}
          {currentStep === "welcome" && (
            <div className="flex-1 min-h-0 overflow-y-auto flex flex-col pf-gutter safe-top safe-bottom">
              <header className="pt-8">
                <h1 className="pf-fs-30 font-bold text-[var(--pf-ink)] leading-tight">连接设备</h1>
                <p className="pf-note mt-2">选择手表或手环的品牌</p>
              </header>
              <div className="flex-1 flex flex-col justify-center gap-4 py-8">
                {([
                  ["xiaomi", "小米 / 红米", "登录小米账号或导入手环 Key", "login"],
                  ["vivo", "vivo", "搜索附近的手表", "vivo-scan"],
                ] as const).map(([brand, name, hint, route]) => (
                  <button
                    key={brand}
                    type="button"
                    onClick={() => {
                      storeOnboarding(brand);
                      pushRoute(route);
                    }}
                    className="pf-panel relative w-full min-h-[120px] flex items-center justify-between gap-2 text-left overflow-hidden pf-press-card"
                  >
                    <span aria-hidden="true" className="absolute inset-0" style={{ background: `var(--pf-tint-${brand})` }} />
                    <span className="relative min-w-0">
                      <span className="pf-heading block">{name}</span>
                      <span className="pf-note block mt-1">{hint}</span>
                    </span>
                    <CaretRight className="relative size-5 shrink-0 text-[var(--pf-muted)]" />
                  </button>
                ))}
              </div>

              {/* 底部：低权重出口 + 备案号。手环没带在身边也能先进首页看看 */}
              <div className="pb-1 text-center space-y-2">
                <button aria-label="暂不连接，先看看"
                  type="button"
                  onClick={() => resetStackTo("main/home")}
                  className="min-h-11 pf-fs-14 font-medium text-[var(--pf-muted)] active:opacity-60 transition-opacity cursor-pointer"
                >
                  跳过
                </button>
                {/* App 备案要求显著位置可点开工信部系统 */}
                <div>
                  <a
                    href={BEIAN_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      openLink(e, BEIAN_URL);
                    }}
                    className="inline-flex min-h-11 items-center gap-1 pf-meta hover:text-[var(--pf-primary)] transition-colors cursor-pointer"
                  >
                    <span>{APP_BEIAN_NO}</span>
                    <ArrowSquareOut className="w-3 h-3 stroke-[2]" />
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* 0b. vivo 连接引导：先讲两步准备，再开始搜索 */}
          {currentStep === "vivo_scan" && (
            <div data-rb="y" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">


              <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 mt-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                <div className="flex gap-3.5">
                  <div className="w-7 h-7 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center justify-center shrink-0">
                    1
                  </div>
                  <div className="min-w-0">
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                      退出「vivo 健康」
                    </p>
                    <p className="pf-note mt-1">
                      从最近任务中划掉该应用
                    </p>
                  </div>
                </div>
                <div className="h-px bg-[var(--pf-bg-6)] my-4 ml-[42px]" />
                <div className="flex gap-3.5">
                  <div className="w-7 h-7 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center justify-center shrink-0">
                    2
                  </div>
                  <div className="min-w-0">
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                      打开「连接新手机」
                    </p>
                    <p className="pf-note mt-1">
                      在手表上进入设置 → 系统管理
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5">
                {!vivoFound.length && (
                  <>
                    {vivoSearched && !vivoScanning && (
                      <p className="pf-note text-center mb-3">未发现手表，请检查以上两步</p>
                    )}
                    <PfButton fullWidth size="lg" disabled={vivoScanning} onClick={startVivoScan}>
                      {vivoScanning && <CircleNotch className="animate-spin" />}
                      {vivoScanning ? "搜索中" : vivoSearched ? "重搜" : "搜索"}
                    </PfButton>
                  </>
                )}
              </div>

              {vivoFound.length > 0 && (
                <div className="mt-6 flex flex-col gap-2.5">
                  <p className="pf-fs-17 font-normal text-[var(--pf-muted)]">
                    发现 {vivoFound.length} 台，点按连接
                  </p>
                  {vivoFound.map(v => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handlePickVivoDevice(v)}
                      className="w-full bg-[var(--pf-card)] pf-card-border rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer pf-press-card shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                    >
                      <div className="min-w-0">
                        <div className="pf-fs-16 font-semibold text-[var(--pf-ink)] [overflow-wrap:anywhere]">{v.name}</div>
                        <div className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-0.5">
                          {connectingId === v.id ? "连接中" : v.id}
                        </div>
                      </div>
                      <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-20)]" />
                    </button>
                  ))}
                  <PfButton aria-label="重新搜索" variant="secondary" onClick={startVivoScan}>重搜</PfButton>
                </div>
              )}
            </div>
          )}

          {/* 1. 登录页：上居中聚焦 + 下锚定操作区，唯一主行动「登录小米账号」 */}
          {currentStep === "login" && (
            <div className="flex-1 flex flex-col justify-between min-h-0 overflow-y-auto pf-gutter safe-bottom-panel subpage-top">
              {/* 上半区：大留白居中聚焦，一眼识别小米账号 */}
              <div className="grow flex flex-col items-center justify-center text-center py-6">
                <div
                  aria-hidden="true"
                  className="w-16 h-16 rounded-[20px] flex items-center justify-center shadow-[0_8px_22px_rgba(255,105,0,0.22)]"
                  style={{ background: "var(--pf-xiaomi-ink)" }}
                >
                  <svg viewBox="0 0 28 20" className="w-8 h-6 text-white fill-current">
                    <path d="M2 2h12.2c2.8 0 4.6 1.8 4.6 4.6V18h-3.6V7.2c0-1.1-.7-1.8-1.8-1.8H5.6V18H2V2zm6.8 6.4h3.4V18H8.8V8.4zM22.4 2H26v16h-3.6V2z" />
                  </svg>
                </div>

                <h1 className="pf-fs-26 font-bold text-[var(--pf-ink)] tracking-tight leading-tight mt-6">
                  登录小米账号
                </h1>
                <p className="pf-fs-14 font-normal text-[var(--pf-muted)] mt-2">
                  {isLoggingIn ? loginButtonText : <>登录绑定设备的小米账号，同步设备。<br />也可从小米运动健康导入手环 Key，无需登录。</>}
                </p>
              </div>

              {/* 底部区：稳稳沉在拇指热区，主次清晰 */}
              <div className="shrink-0">
                <PfButtonGroup size="lg">
                  <PfButton disabled={isLoggingIn} onClick={() => void handleWebLogin()}>
                    {isLoggingIn && <CircleNotch className="animate-spin" />}
                    {isLoggingIn ? "登录中" : "登录小米账号"}
                  </PfButton>
                  <PfButton variant="secondary" disabled={isLoggingIn} onClick={() => setMiLogSheetOpen(true)}>
                    导入手环 Key
                  </PfButton>
                </PfButtonGroup>
                {loginError && (
                  <p role="alert" className="pf-fs-14 text-[var(--pf-danger)] text-center mt-3 [overflow-wrap:anywhere]">
                    {loginError}
                  </p>
                )}

                <div className="mt-3.5 text-center space-y-1">
                  <p className="pf-meta leading-relaxed">
                    仅在本机读取设备凭证，不保存密码
                  </p>
                  <p className="pf-meta leading-relaxed">
                    登录即同意
                    <button
                      type="button"
                      onClick={(e) => { openLink(e, `${LEGAL_BASE}/terms`); }}
                      className="text-[var(--pf-primary)] font-medium cursor-pointer"
                    >
                      《用户协议》
                    </button>
                    与
                    <button
                      type="button"
                      onClick={(e) => { openLink(e, `${LEGAL_BASE}/privacy`); }}
                      className="text-[var(--pf-primary)] font-medium cursor-pointer"
                    >
                      《隐私政策》
                    </button>
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* 2. 设备连接页：与盘坊正式 Tab 页同源的折叠大标题 + 渐进模糊顶栏 + 毛玻璃底栏 */}
          {currentStep === "device_select" && (
            <div className="flex-1 flex flex-col overflow-hidden relative">
              {/* 顶部渐进模糊顶栏 + 滚动后平滑出现的居中标题 */}
              <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
                <span className="pf-frost pf-frost-1" />
                <span className="pf-frost pf-frost-2" />
              </div>
              <div
                ref={deviceSmallTitleRef}
                className="pf-title-small absolute z-[31] pointer-events-none whitespace-nowrap pf-fs-19 font-semibold text-[var(--pf-ink)] tracking-tight leading-none"
                style={{ top: TITLE_END_TOP, left: 0, right: 0, textAlign: "center" }}
              >
                选择设备
              </div>

              {/* 全高滚动容器：卡片柔和滑过顶栏与底栏毛玻璃，无硬裁切 */}
              <div
                ref={deviceSelectScroll.ref}
                onScroll={e => {
                  deviceSelectScroll.onScroll(e);
                  syncDeviceSelectHeader(e.currentTarget.scrollTop);
                }}
                data-rb="y"
                data-rb-always="1"
                className="flex-1 overflow-y-auto no-scrollbar safe-top-tab pf-gutter pb-40"
              >
                <div ref={deviceBigTitleRef} className="pf-title-big shrink-0 pl-2">
                  <h1 className="pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none">
                    选择设备
                  </h1>
                  <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-2">
                    点按连接腕上设备
                  </p>
                </div>

                <div className="flex flex-col gap-2.5 mt-5">
                  {mockDevicesList.length === 0 && !userProfile.nickname && (
                    <p className="pf-note text-center py-3">暂无已连接的设备</p>
                  )}
                  {orderDevicesForSwitch(mockDevicesList, connectedId).map(device => (
                      <DeviceCard
                        key={device.id}
                        device={device}
                        showAddress={mockDevicesList.some(d => d.id !== device.id && d.name === device.name)}
                        isCurrent={!!connectedId && connectedId === device.id}
                        isConnecting={connectingId === device.id}
                        isConnected={!!connectedId && connectedId === device.id}
                        surface="page"
                        onSelect={handleSelectDevice}
                        onMore={openDeviceMenu}
                      />
                    ))}
                  <XiaomiDeviceActions />

                  {connectGuideCard}

                  {/* vivo 没有账号体系：附近的手表靠扫描发现（插件只上报 vivo / iQOO 广播）。
                      小米账号或日志导入的小米设备这里不出现，避免和小米设备混在一起。 */}
                  {!userProfile.nickname && !mockDevicesList.some(d => d.brand === "xiaomi") && (
                    <button aria-label="扫描附近的 vivo 手表"
                      type="button"
                      onClick={startVivoScan}
                      className="w-full h-[50px] rounded-2xl border border-dashed border-[var(--pf-bd-15)] text-[var(--pf-i-60)] font-medium pf-fs-15 flex items-center justify-center gap-2 cursor-pointer pf-press-card"
                    >
                      <Watch className="w-4 h-4" />
                      扫描 vivo
                    </button>
                  )}
                </div>
              </div>

              {/* 底部 Miuix 毛玻璃浮栏：与主界面 Tab 栏同材质，消除底部生硬截断 */}
              <div className="pf-bottombar pf-hairline-top absolute bottom-0 left-0 right-0 z-30 pf-gutter pt-3 pb-3 safe-bottom flex flex-col items-center gap-2">
                <button aria-label="暂不连接，先看看"
                  type="button"
                  onClick={() => resetStackTo("main/home")}
                  className="min-h-11 px-4 inline-flex items-center justify-center pf-fs-13 font-medium text-[var(--pf-muted)] active:opacity-60 transition-opacity cursor-pointer"
                >
                  跳过
                </button>
              </div>
            </div>
          )}


    </>
  );
}
