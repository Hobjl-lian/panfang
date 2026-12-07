import React from "react";
import { invoke, type CloudDevice } from "../tauri";
import { CaretRight, Watch, CircleNotch, ArrowSquareOut } from "@phosphor-icons/react";
import { LEGAL_BASE, APP_BEIAN_NO, BEIAN_URL, MOCK_DEVICES, TOPBAR_H } from "../app/constants";
import { storeOnboarding } from "../app/storage";
import { orderDevicesForSwitch } from "../app/helpers";
import { DeviceCard } from "../components/AppSubComponents";
import { useAppCtx } from "../app/AppContext";

export function OnboardingPages() {
  const {
    currentStep,
    userProfile,
    account,
    setAccount,
    password,
    setPassword,
    isLoggingIn,
    setIsLoggingIn,
    connectingId,
    connectedId,
    deviceSelectScroll,
    loginButtonText,
    setLoginButtonText,
    showLoginFallback,
    setShowLoginFallback,
    loginError,
    setLoginError,
    mockDevicesList,
    setMockDevicesList,
    vivoScanning,
    vivoSearched,
    vivoFound,
    pushRoute,
    resetStackTo,
    showToast,
    applyCloudDevices,
    clearHiddenDevices,
    openLink,
    connectGuideCard,
    handleLogin,
    openDeviceMenu,
    handleSelectDevice,
    startVivoScan,
    handlePickVivoDevice,
  } = useAppCtx();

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

          {/* 1. 登录页 */}
          {currentStep === "login" && (
            <div data-rb="y" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-7 pb-12 subpage-top">
              <div>
                <p className="pf-fs-17 font-normal text-[var(--pf-i-45)]">
                  登录小米账号以连接手环
                </p>
              </div>

              <form onSubmit={handleLogin} className="flex flex-col my-auto">
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-2 flex flex-col divide-y divide-[var(--pf-bd-5)] shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                  <div className="px-5 py-4">
                    <input
                      type="text"
                      value={account}
                      onChange={(e) => {
                        setAccount(e.target.value);
                        if (loginError) setLoginError(null);
                      }}
                      placeholder="小米账号 / 手机号 / 邮箱"
                      className="w-full pf-fs-17 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-i-25)] outline-none bg-transparent"
                    />
                  </div>
                  <div className="px-5 py-4">
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (loginError) setLoginError(null);
                      }}
                      placeholder="密码"
                      className="w-full pf-fs-17 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-i-25)] outline-none bg-transparent"
                    />
                  </div>
                </div>

                {/* 登录按钮：高度 52，全圆角，白字 17/700，禁用 = black/10 底 + black/25 字 */}
                <button
                  type="submit"
                  disabled={!account.trim() || !password.trim() || isLoggingIn}
                  className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-25)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 mt-5 tracking-tight"
                >
                  <span>{loginButtonText}</span>
                </button>

                {/* 状态 C - 错误（行内提示，不弹窗，13px，#FF3B30） */}
                {loginError && (
                  <p className="pf-fs-13 text-[var(--pf-danger)] text-center font-medium mt-3 animate-in fade-in">
                    {loginError}
                  </p>
                )}

                {/* 状态 B - 异常兜底（平时不可见，只有异常才出现，一行行内次级动作） */}
                {showLoginFallback && (
                  <div className="flex items-center justify-center gap-3 mt-3.5 pf-fs-13 font-medium text-[var(--pf-i-80)] animate-in fade-in">
                    <button
                      type="button"
                      onClick={() => {
                        setShowLoginFallback(false);
                        setLoginError(null);
                        setLoginButtonText("正在登录…");
                        setIsLoggingIn(true);
                        // App 内：重新拉起受控验证窗口，收尾交给 wf-2fa 事件
                        if (invoke) {
                          void (async () => {
                            setLoginButtonText("正在完成安全验证…");
                            try {
                              await invoke("xiaomi_2fa_open");
                            } catch (err) {
                              setIsLoggingIn(false);
                              setLoginButtonText("登录");
                              setShowLoginFallback(true);
                              console.error("[2fa]", err);
                              setLoginError("请在验证窗口里走完小米账号验证，窗口会自动关闭");
                            }
                          })();
                          return;
                        }
                        setTimeout(() => {
                          setLoginButtonText("正在完成安全验证…");
                          setTimeout(() => {
                            setIsLoggingIn(false);
                            setLoginButtonText("登录");
                            pushRoute("devices");
                          }, 1000);
                        }, 800);
                      }}
                      className="text-[var(--pf-primary)] font-medium hover:underline cursor-pointer active:scale-95 transition-all"
                    >
                      重新验证
                    </button>
                  </div>
                )}
                {/* 次要出口：vivo 用户不需要小米账号，别把人堵在登录页 */}
                <button
                  type="button"
                  onClick={() => {
                    storeOnboarding("vivo");
                    // 首屏 → 连接引导页（返回键回到首屏）
                    resetStackTo("welcome", "vivo-scan");
                  }}
                  className="mt-5 pf-fs-13 font-medium text-[var(--pf-primary)] text-center cursor-pointer active:scale-95 transition-all"
                >
                  我是 VIVO 用户
                </button>
              </form>

              <div className="text-center space-y-2">
                {/* 白话说明账号用途：只读本机凭证，不上传密码 */}
                <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] leading-relaxed">
                  仅用于读取本机设备连接凭证
                </p>
                {/* 取得同意的落点：登录前必须能看到协议与政策（也放进「关于应用」页） */}
                <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] leading-relaxed">
                  登录即表示同意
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
          )}

          {/* 2. 设备连接页 */}
          {currentStep === "device_select" && (
            <div className="flex-1 flex flex-col min-h-0 px-7 pb-8 relative">
              {/* 顶部悬浮渐进模糊：大标题随列表一起滚，设备列表滑过时不生硬裁切 */}
              <div
                className="absolute top-0 left-0 right-0 z-40 pointer-events-none"
                style={{ height: TOPBAR_H }}
              >
                <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
                  <span className="pf-frost pf-frost-1" />
                  <span className="pf-frost pf-frost-2" />
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-hidden -mx-1">
                <div
                  ref={deviceSelectScroll.ref}
                  onScroll={deviceSelectScroll.onScroll}
                  data-rb="y" data-rb-always="1"
                 
                  className="h-full overflow-y-auto no-scrollbar subpage-top px-1"
                >
                  <div className="shrink-0">
                    <h1 className="pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                      选择设备
                    </h1>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1.5">
                      点按连接腕上设备
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 pb-6 mt-6">
                  {mockDevicesList.length === 0 ? (
                    /* C5. 空态样例 1：无设备 */
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col items-center text-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] leading-relaxed mb-4">
                        {userProfile.nickname
                          ? "账号下暂无设备，可以重新导入小米账号设备"
                          : "还没有设备，点下方扫描附近的 vivo 手表即可连接"}
                      </p>
                      {/* 重新导入是小米账号专属：没登录不出现（vivo 用户不需要小米账号） */}
                      {userProfile.nickname && (
                        <button
                          type="button"
                          onClick={() => {
                            // 重新导入 = 把账号下的设备全拉回来：先清掉「已移除」名单
                            clearHiddenDevices();
                            // App 内：重新拉一次账号下的设备（本地凭证续期）
                            if (invoke) {
                              void (async () => {
                                try {
                                  const devices = (await invoke("xiaomi_restore")) as CloudDevice[] | null;
                                  applyCloudDevices(devices);
                                } catch (err) {
                                  console.error("[xiaomi_restore] 重新导入失败：", err);
                                  showToast("重新导入失败，请稍后重试", "error");
                                }
                              })();
                              return;
                            }
                            setMockDevicesList(MOCK_DEVICES);
                          }}
                          className="h-[44px] px-5 rounded-full bg-[var(--pf-xiaomi-10)] hover:bg-[var(--pf-xiaomi-15)] text-[var(--pf-xiaomi-ink)] font-medium pf-fs-16 cursor-pointer active:scale-95 transition-all"
                        >
                          重新导入小米设备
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
                      小米账号用户这里不出现，避免和账号设备混在一起。 */}
                  {!userProfile.nickname && (
                    <button
                      type="button"
                      onClick={startVivoScan}
                      className="w-full h-[52px] rounded-2xl border border-dashed border-[var(--pf-bd-15)] text-[var(--pf-i-60)] font-medium pf-fs-16 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition-all"
                    >
                      <Watch className="w-4 h-4" />
                      扫描附近的手表
                    </button>
                  )}
                </div>
              </div>
            </div>

              {/* 「切换账号」只对小米账号有意义；底部始终留一条低权重出口，手环不在身边也能进首页 */}
              <div className="shrink-0 pt-4 flex flex-col items-center gap-3">
                {userProfile.nickname && (
                  <button
                    type="button"
                    onClick={() => pushRoute("login")}
                    className="h-11 px-5 rounded-full bg-[var(--pf-card)] border border-[var(--pf-bd-5)] pf-fs-16 font-medium text-[var(--pf-primary)] shadow-[0_1px_3px_rgba(0,0,0,0.02)] cursor-pointer active:scale-95 transition-all"
                  >
                    切换小米账号
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => resetStackTo("main/home")}
                  className="pf-fs-13 font-medium text-[var(--pf-i-35)] active:opacity-60 transition-opacity cursor-pointer"
                >
                  暂不连接，先看看
                </button>
              </div>
            </div>
          )}


    </>
  );
}
