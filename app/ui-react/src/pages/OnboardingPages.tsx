import React, { useEffect, useRef } from "react";
import { CaretRight, Watch, CircleNotch, ArrowSquareOut } from "@phosphor-icons/react";
import { LEGAL_BASE, APP_BEIAN_NO, BEIAN_URL, TOPBAR_H, TITLE_END_TOP, TITLE_SWITCH_AT } from "../app/constants";
import { storeOnboarding } from "../app/storage";
import { orderDevicesForSwitch } from "../app/helpers";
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
    reimportXiaomiDevices,
    xiaomiReimporting,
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
            <div className="flex-1 flex flex-col px-6 safe-top pb-10">
              <div className="pt-10">
                <h1 className="pf-fs-34 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                  连接手表
                </h1>
                <p className="pf-fs-16 font-normal text-[var(--pf-i-45)] mt-2">
                  先告诉我你戴的是哪一种
                </p>
              </div>

              <div className="flex-1 flex flex-col justify-center gap-5">
                <button
                  type="button"
                  onClick={() => {
                    storeOnboarding("xiaomi");
                    // 推入而不是替换：登录页左上角返回 / 侧滑都回到首屏
                    pushRoute("login");
                  }}
                  className="relative w-full h-[200px] text-left rounded-[30px] p-6 bg-[var(--pf-card)] pf-card-border overflow-hidden flex flex-col shadow-[inset_0_1px_0_var(--pf-card-hi),0_2px_4px_rgba(0,0,0,0.03),0_16px_38px_rgba(0,0,0,0.09)] cursor-pointer active:scale-[0.985] transition-transform duration-200"
                >
                  {/* 品牌淡渐变铺满整卡：角部径向光 + 对角线性底色，单色相、峰值叠加约 20% */}
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ background: "var(--pf-tint-xiaomi)" }}
                    aria-hidden="true"
                  />
                  <div className="relative">
                    <div className="font-brand-serif pf-fs-25 text-[var(--pf-ink)] leading-tight">
                      我是小米 / 红米用户
                    </div>
                    <div className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1">
                      小米手环、Redmi Watch
                    </div>
                  </div>
                  <div className="relative mt-auto self-end w-9 h-9 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center">
                    <CaretRight className="w-4 h-4 text-[var(--pf-i-45)]" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    storeOnboarding("vivo");
                    // 进专门的连接引导页：先讲两步准备，再开始搜索
                    pushRoute("vivo-scan");
                  }}
                  className="relative w-full h-[200px] text-left rounded-[30px] p-6 bg-[var(--pf-card)] pf-card-border overflow-hidden flex flex-col shadow-[inset_0_1px_0_var(--pf-card-hi),0_2px_4px_rgba(0,0,0,0.03),0_16px_38px_rgba(0,0,0,0.09)] cursor-pointer active:scale-[0.985] transition-transform duration-200"
                >
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ background: "var(--pf-tint-vivo)" }}
                    aria-hidden="true"
                  />
                  <div className="relative">
                    <div className="font-brand-serif pf-fs-25 text-[var(--pf-ink)] leading-tight">
                      我是 VIVO 用户
                    </div>
                    <div className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1">
                      搜索附近的设备
                    </div>
                  </div>
                  <div className="relative mt-auto self-end w-9 h-9 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center">
                    <CaretRight className="w-4 h-4 text-[var(--pf-i-45)]" />
                  </div>
                </button>
              </div>

              {/* 底部：低权重出口 + 备案号。手环没带在身边也能先进首页看看 */}
              <div className="pb-1 text-center space-y-2">
                <button
                  type="button"
                  onClick={() => resetStackTo("main/home")}
                  className="pf-fs-13 font-medium text-[var(--pf-i-35)] active:opacity-60 transition-opacity cursor-pointer"
                >
                  暂不连接，先看看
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
                    className="inline-flex items-center gap-1 pf-fs-12 font-medium text-[var(--pf-i-35)] hover:text-[var(--pf-primary)] transition-colors cursor-pointer"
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
            <div data-rb="y" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 pb-10 subpage-top">

              <div>
                <p className="pf-fs-17 font-normal text-[var(--pf-i-45)]">
                  先做两步准备，再来搜索
                </p>
              </div>

              <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 mt-6 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                <div className="flex gap-3.5">
                  <div className="w-7 h-7 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center justify-center shrink-0">
                    1
                  </div>
                  <div className="min-w-0">
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                      退出「vivo 健康」
                    </p>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1 leading-relaxed">
                      从最近任务里把它划掉，别让它占着手表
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
                      手表进入「连接新手机」
                    </p>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1 leading-relaxed">
                      手表「设置」→「系统管理」→「连接新手机」
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5">
                {vivoScanning && !vivoFound.length ? (
                  <div className="w-full h-[52px] rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] font-medium pf-fs-17 flex items-center justify-center gap-2">
                    <CircleNotch className="w-5 h-5 animate-spin" />
                    正在搜索附近的手表…
                  </div>
                ) : vivoFound.length ? null : vivoSearched ? (
                  <>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] text-center leading-relaxed mb-3">
                      没有发现手表。确认两步都做好后，再搜一次
                    </p>
                    <button
                      type="button"
                      onClick={startVivoScan}
                      className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer"
                    >
                      重新搜索
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={startVivoScan}
                    className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    开始搜索
                  </button>
                )}
              </div>

              {vivoFound.length > 0 && (
                <div className="mt-6 flex flex-col gap-2.5">
                  <p className="pf-fs-17 font-normal text-[var(--pf-i-45)]">
                    发现 {vivoFound.length} 台，点按连接
                  </p>
                  {vivoFound.map(v => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handlePickVivoDevice(v)}
                      className="w-full bg-[var(--pf-card)] pf-card-border rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer active:scale-[0.99] transition-all shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                    >
                      <div className="min-w-0">
                        <div className="pf-fs-16 font-semibold text-[var(--pf-ink)] truncate">{v.name}</div>
                        <div className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          {connectingId === v.id ? "正在连接…" : v.id}
                        </div>
                      </div>
                      <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-20)]" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={startVivoScan}
                    className="mt-1 h-[44px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-16 active:scale-95 transition-all cursor-pointer"
                  >
                    重新搜索
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 1. 登录页：上居中聚焦 + 下锚定操作区，唯一主行动「登录小米账号」 */}
          {currentStep === "login" && (
            <div className="flex-1 flex flex-col justify-between px-6 pb-8 safe-bottom subpage-top">
              {/* 上半区：大留白居中聚焦，一眼识别小米账号 */}
              <div className="flex-1 flex flex-col items-center justify-center text-center pb-10">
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
                <p className="pf-fs-14 font-normal text-[var(--pf-i-45)] mt-2">
                  与「小米运动健康」同一账号
                </p>
              </div>

              {/* 底部区：稳稳沉在拇指热区，主次清晰 */}
              <div className="shrink-0">
                <button
                  type="button"
                  disabled={isLoggingIn}
                  onClick={() => void handleWebLogin()}
                  className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-25)] text-white font-semibold pf-fs-16 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 tracking-tight"
                >
                  {isLoggingIn && <CircleNotch className="w-5 h-5 animate-spin shrink-0" />}
                  <span>{isLoggingIn ? loginButtonText : "登录小米账号"}</span>
                </button>

                {loginError && (
                  <p role="alert" className="pf-fs-13 text-[var(--pf-danger)] text-center font-medium mt-3 leading-relaxed animate-in fade-in">
                    {loginError}
                  </p>
                )}

                <div className="mt-2.5 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setMiLogSheetOpen(true)}
                    className="min-h-[44px] px-4 inline-flex items-center justify-center pf-fs-14 font-medium text-[var(--pf-i-55)] whitespace-nowrap cursor-pointer active:opacity-60 transition-opacity"
                  >
                    从小米运动健康导入
                  </button>
                </div>

                <div className="mt-3.5 text-center space-y-1">
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] leading-relaxed">
                    仅在本机读取设备凭证，不保存密码
                  </p>
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] leading-relaxed">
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
                className="flex-1 overflow-y-auto no-scrollbar safe-top-tab px-6 pb-40"
              >
                <div ref={deviceBigTitleRef} className="pf-title-big shrink-0 pl-2">
                  <h1 className="pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none">
                    选择设备
                  </h1>
                  <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-2">
                    点按连接腕上设备
                  </p>
                </div>

                <div className="flex flex-col gap-2.5 mt-5">
                  {mockDevicesList.length === 0 ? (
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col items-center text-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] leading-relaxed mb-4">
                        {userProfile.nickname
                          ? "账号下暂无设备，可以重新导入小米账号设备"
                          : "还没有设备，点下方扫描附近的 vivo 手表即可连接"}
                      </p>
                      {userProfile.nickname && (
                        <button
                          type="button"
                          disabled={xiaomiReimporting}
                          onClick={() => void reimportXiaomiDevices()}
                          className="h-11 px-5 rounded-full bg-[var(--pf-xiaomi-10)] hover:bg-[var(--pf-xiaomi-15)] text-[var(--pf-xiaomi-ink)] font-medium pf-fs-15 cursor-pointer active:scale-95 transition-all"
                        >
                          {xiaomiReimporting ? "正在重新导入…" : "重新导入小米设备"}
                        </button>
                      )}
                    </div>
                  ) : (
                    orderDevicesForSwitch(mockDevicesList, connectedId).map(device => (
                      <DeviceCard
                        key={device.id}
                        device={device}
                        isCurrent={!!connectedId && connectedId === device.id}
                        isConnecting={connectingId === device.id}
                        isConnected={!!connectedId && connectedId === device.id}
                        surface="page"
                        onSelect={handleSelectDevice}
                        onMore={openDeviceMenu}
                      />
                    ))
                  )}

                  {connectGuideCard}

                  {/* vivo 没有账号体系：附近的手表靠扫描发现（插件只上报 vivo / iQOO 广播）。
                      小米账号或日志导入的小米设备这里不出现，避免和小米设备混在一起。 */}
                  {!userProfile.nickname && !mockDevicesList.some(d => d.brand === "xiaomi") && (
                    <button
                      type="button"
                      onClick={startVivoScan}
                      className="w-full h-[50px] rounded-2xl border border-dashed border-[var(--pf-bd-15)] text-[var(--pf-i-60)] font-medium pf-fs-15 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition-all"
                    >
                      <Watch className="w-4 h-4" />
                      扫描附近的手表
                    </button>
                  )}
                </div>
              </div>

              {/* 底部 Miuix 毛玻璃浮栏：与主界面 Tab 栏同材质，消除底部生硬截断 */}
              <div className="pf-bottombar pf-hairline-top absolute bottom-0 left-0 right-0 z-30 px-6 pt-3 pb-3 safe-bottom flex flex-col items-center gap-2">
                {(userProfile.nickname || mockDevicesList.some(d => d.brand === "xiaomi")) && (
                  <button
                    type="button"
                    onClick={() => pushRoute("login")}
                    className="w-full h-[46px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-15 font-medium active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center"
                  >
                    {userProfile.nickname ? "切换小米账号" : "登录小米账号"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => resetStackTo("main/home")}
                  className="min-h-[36px] px-4 inline-flex items-center justify-center pf-fs-13 font-medium text-[var(--pf-i-40)] active:opacity-60 transition-opacity cursor-pointer"
                >
                  暂不连接，先看看
                </button>
              </div>
            </div>
          )}


    </>
  );
}
