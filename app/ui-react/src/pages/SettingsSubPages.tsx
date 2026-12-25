import React, { lazy, Suspense } from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import { invoke } from "../tauri";
import { PfButton, PfButtonGroup, PfSwitch } from "../components";
import { BoundedScroll } from "../components/PageElements";
import { CaretRight, Check, Watch, MagnifyingGlass, User } from "@phosphor-icons/react";
import { formatCleanDeviceName } from "../app/helpers";
import { storeFlag, readOnboarding } from "../app/storage";
import { useAppCtx } from "../app/AppContext";

type WearableSlot = { id: number; name: string; model: string; seen: number };

function WearableManager() {
  const [rows, setRows] = React.useState<WearableSlot[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  async function load() {
    if (!invoke || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke("paid_wearables");
      setRows(result.rows);
    } catch (err) {
      setMessage(String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pf-gutter py-4 border-t border-[var(--pf-bd-5)]">
      <button type="button" disabled={busy} aria-expanded={rows !== null}
        className="flex w-full items-center justify-between pf-fs-15 font-medium"
        onClick={() => {
          if (!rows) void load();
          else { setRows(null); setMessage(""); }
        }}>
        已绑定设备<span className="pf-note">{busy ? "处理中…" : rows ? "收起" : "查看"}</span>
      </button>
      {message && <p role="status" className="pf-note mt-2">{message}</p>}
      {rows && <p className="pf-note mt-2">{rows.length
        ? "每份资源绑定一块手环或手表。换手机无需解绑，更换穿戴设备请联系技术支持。"
        : "暂无绑定记录。首次获取已购资源下载授权时绑定穿戴设备，换手机无需解绑。"}</p>}
      {rows?.map(r => (
        <div className="mt-3 py-2 border-t border-[var(--pf-bd-5)]" key={r.id}>
          <p className="pf-fs-15 font-medium">{r.name} · {r.model}</p>
          <p className="pf-note">最近使用 {new Date(r.seen * 1000).toLocaleString()}</p>
        </div>
      ))}
    </div>
  );
}

const OnboardingGuideWizard = lazy(() => import("../components/OnboardingGuideWizard")
  .then(module => ({ default: module.OnboardingGuideWizard })));

export function SettingsSubPages() {
  const {
    currentStep,
    themeMode,
    changeThemeMode,
    fontSizeMode,
    changeFontSizeMode,
    userProfile,
    connectingId,
    selectedDevice,
    isDeviceConnected,
    linkRetrying,
    vivoBindState,
    vivoDeviceInfo,
    xiaomiDeviceInfo,
    enableLocalInstall,
    setEnableLocalInstall,
    paidBound,
    paidAfdianBound,
    paidDisplay,
    paidAfdianId,
    paidAfdianName,
    miUserId,
    paidShopUrl,
    dials,
    settingsAccountScroll,
    settingsDeviceScroll,
    setShowLogoutConfirm,
    setPaidAccountConfirm, requestOrderClaim, requestMiKeyImport,
    connectError,
    helpRetried,
    setHelpRetried,
    failedDevice,
    needsXiaomiReimport,
    reimportXiaomiDevices,
    xiaomiReimporting,
    switchTab,
    pushRoute,
    openDeviceDrawer,
    resetStackTo,
    showToast,
    openLink,
    startSmartDiag,
    handleSelectDevice,
    openPaidFlow,
    goPaidBindPage,
    deviceVendor,
    vivoDeviceList,
    connectHelpFitness,
  } = useAppCtx();

  return (
    <>
          {/* 3.39 设置 › 个性化（二级页）：外观 / 字号 / 本地资源安装 */}
          {currentStep === "settings_appearance" && (
            <div data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">
              <div>

                {/* 外观：跟随系统 / 深色 / 浅色 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)]">
                  <div className="pf-gutter pt-3 pb-2">
                    <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">外观</h2>
                  </div>
                  {([
                    { key: "system", label: "跟随系统" },
                    { key: "dark", label: "深色" },
                    { key: "light", label: "浅色" }
                  ] as const).map(row => (
                    <button
                      key={row.key}
                      type="button"
                      aria-pressed={themeMode === row.key}
                      onClick={() => changeThemeMode(row.key)}
                      className="w-full pf-gutter py-[12px] flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <span className="pf-fs-15 font-medium text-[var(--pf-ink)]">{row.label}</span>
                      {themeMode === row.key && (
                        <Check className="w-5 h-5 shrink-0 text-[var(--pf-primary)] stroke-[2.4]" />
                      )}
                    </button>
                  ))}
                </div>

                {/* 字号 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)] mt-3">
                  <div className="pf-gutter pt-3 pb-2">
                    <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">字号</h2>
                  </div>
                  {([
                    { key: "small", label: "小" },
                    { key: "standard", label: "标准" },
                    { key: "large", label: "大" }
                  ] as const).map(row => (
                    <button
                      key={row.key}
                      type="button"
                      aria-pressed={fontSizeMode === row.key}
                      onClick={() => changeFontSizeMode(row.key)}
                      className="w-full pf-gutter py-[12px] flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <span className="pf-fs-15 font-medium text-[var(--pf-ink)]">{row.label}</span>
                      {fontSizeMode === row.key && (
                        <Check className="w-5 h-5 shrink-0 text-[var(--pf-primary)] stroke-[2.4]" />
                      )}
                    </button>
                  ))}
                </div>

                {/* 本地资源安装：开关（原设置页那一组，挪到这里） */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)] mt-3">
                  <div className="pf-gutter py-[12px] flex items-center justify-between">
                    <div className="pr-3 min-w-0">
                      <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                        本地资源安装
                      </h4>
                      <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-0.5">
                        在首页显示本地安装入口
                      </p>
                    </div>
                    <PfSwitch label="本地资源安装" checked={enableLocalInstall} onChange={next => {
                      setEnableLocalInstall(next);
                      storeFlag("panfang.enableLocalInstall", next);
                    }} />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3.4 设置 › 账号（二级页）：爱发电账号 / 小米账号 / 退出登录 */}
          {currentStep === "settings_account" && (
            <div ref={settingsAccountScroll.ref} onScroll={settingsAccountScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">
              <div>

                {/* ① 爱发电账号与订单激活。
                    买家报障时截这一张图，卖家就能把人对上。 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                  <div className="pf-gutter pt-5 pb-4">
                    <div className="flex items-center gap-2.5">
                      {/* 爱发电 brand 图标（Figma 里画的真商标：紫底 + 白色 logo） */}
                      <img
                        src={afdianIcon}
                        alt=""
                        className="w-8 h-8 shrink-0 rounded-xl"
                      />
                      <p className="pf-fs-13 font-medium text-[var(--pf-muted)]">爱发电账号</p>
                    </div>
                    {paidAfdianBound ? (
                      <>
                        <p className="pf-fs-22 font-bold text-[var(--pf-ink)] mt-3 pf-scroll-name no-scrollbar">
                          {paidAfdianName || "已绑定"}
                        </p>
                        {/* 昵称可能重名、也可能是空的，唯一的这个才是卖家能查的 */}
                        {(paidAfdianId || paidDisplay) && (
                          <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1 break-all">
                            爱发电 ID {paidAfdianId || `…${paidDisplay}`}
                          </p>
                        )}
                        <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1">
                          已购资源会自动同步
                        </p>
                      </>
                    ) : paidBound ? (
                      <>
                        <p className="pf-fs-22 font-bold text-[var(--pf-ink)] mt-3">仅订单号激活</p>
                        <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1">
                          换手机前请先绑定购买时使用的爱发电账号，以便同步权益
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="pf-fs-22 font-bold text-[var(--pf-ink)] mt-3">未绑定</p>
                        <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1">
                          绑定后同步已购资源
                        </p>
                      </>
                    )}
                  </div>
                  <div className="border-t border-[var(--pf-bd-5)] px-4 pt-2.5 pb-1.5 text-center">
                    <PfButtonGroup size="card" columns={paidBound ? 2 : 1}>
                      {paidAfdianBound ? (
                        <PfButton aria-label="重新绑定" variant="secondary" onClick={() => setPaidAccountConfirm("switch")}>
                          换绑
                        </PfButton>
                      ) : (
                        <PfButton aria-label="绑定爱发电账号" onClick={() => goPaidBindPage()}
                          className={paidBound ? undefined : "max-w-40 justify-self-center"}>
                          绑定
                        </PfButton>
                      )}
                      {paidBound && (
                        <PfButton aria-label={paidAfdianBound ? "退出绑定" : "退出临时激活"}
                          variant="danger-soft" onClick={() => setPaidAccountConfirm("logout")}>
                          退出
                        </PfButton>
                      )}
                    </PfButtonGroup>
                    <button
                      type="button"
                      onClick={requestOrderClaim}
                      className="pf-press mt-0.5 inline-flex min-h-9 items-center justify-center px-3 pf-fs-13 font-medium text-[var(--pf-muted)] hover:text-[var(--pf-i-75)] active:opacity-60 cursor-pointer"
                    >
                      用订单号激活
                    </button>
                  </div>
                  {paidBound && invoke && <WearableManager key={paidAfdianId || paidDisplay} />}
                </div>

                {/* ② 小米账号（可选）：只为连接小米设备。放在爱发电下面、做成紧凑卡，
                    vivo 用户不会误以为「必须登录小米账号」（用户 2026-11-15 反馈）。 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                  <div className="pf-gutter pt-4 pb-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="size-8 shrink-0 rounded-xl bg-[var(--pf-bg-5)] flex items-center justify-center">
                        <User className="w-4 h-4 text-[var(--pf-i-45)] stroke-[2]" />
                      </div>
                      <p className="pf-fs-13 font-medium text-[var(--pf-muted)]">小米账号</p>
                      <span className="ml-auto pf-meta">可选</span>
                    </div>
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] mt-2 truncate">
                      {userProfile.nickname || "未登录"}
                    </p>
                    {/* 小米 ID 仅用于本机设备连接排障，不再引导向第三方作者核单 */}
                    {miUserId && (
                      <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-0.5 break-all">
                        小米 ID {miUserId}
                      </p>
                    )}
                    {!userProfile.nickname && (
                      <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-0.5">
                        登录后可自动同步已绑定的小米设备
                      </p>
                    )}
                  </div>
                  <div className="border-t border-[var(--pf-bd-5)] px-4 pt-2.5 pb-1.5 text-center">
                    <PfButtonGroup size="card" columns={userProfile.nickname ? 2 : 1}>
                      {userProfile.nickname ? (
                        <>
                          <PfButton aria-label="切换账号" variant="secondary" onClick={() => pushRoute("login")}>
                            切换
                          </PfButton>
                          <PfButton aria-label="退出登录" variant="danger-soft" onClick={() => setShowLogoutConfirm(true)}>
                            退出
                          </PfButton>
                        </>
                      ) : (
                        <PfButton aria-label="去登录小米账号" variant="primary-soft" className="max-w-40 justify-self-center"
                          onClick={() => pushRoute("login")}>
                          登录
                        </PfButton>
                      )}
                    </PfButtonGroup>
                    <button
                      type="button"
                      onClick={() => requestMiKeyImport(false)}
                      className="pf-press mt-0.5 inline-flex min-h-9 items-center justify-center px-3 pf-fs-13 font-medium text-[var(--pf-muted)] hover:text-[var(--pf-i-75)] active:opacity-60 cursor-pointer"
                    >
                      导入手环 Key
                    </button>
                  </div>
                </div>

                {/* ③ vivo 设备（无需账号）：只在本机记着设备、没有云端账号 —— 对应小米账号的「身份」位置。
                    纯小米用户看不到这张卡，避免多一个选项。 */}
                {(vivoDeviceList.length > 0 || deviceVendor() === "vivo" || readOnboarding() === "vivo") && (
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                    <div className="pf-gutter pt-4 pb-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="size-8 shrink-0 rounded-xl bg-[var(--pf-primary-10)] flex items-center justify-center">
                          <Watch className="w-4 h-4 text-[var(--pf-primary)] stroke-[2]" />
                        </div>
                        <p className="pf-fs-13 font-medium text-[var(--pf-muted)]">vivo 设备</p>
                        <span className="ml-auto pf-meta">无需账号</span>
                      </div>
                      <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] mt-2 truncate">
                        {vivoDeviceList.length > 0
                          ? vivoDeviceList.map(d => d.name).join("、")
                          : "还没有连接过"}
                      </p>
                      <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-0.5">
                        {vivoDeviceList.length > 0
                          ? `已绑定 ${vivoDeviceList.length} 台，扫描即可连接新的手表`
                          : "扫描附近的设备即可连接"}
                      </p>
                    </div>
                    <div className="border-t border-[var(--pf-bd-5)] p-3">
                    <PfButton aria-label="扫描 vivo 设备" size="lg" variant="primary-soft" fullWidth onClick={() => pushRoute("vivo-scan")}>
                      扫描
                    </PfButton>
                  </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3.45 设置 › 设备与连接（二级页）：当前设备 / 重新导入 / 后台保持连接 */}
          {currentStep === "settings_device" && (
            <div ref={settingsDeviceScroll.ref} onScroll={settingsDeviceScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">
              <div>

                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4 divide-y divide-[var(--pf-bd-5)]">
                  {/* 当前设备：点按打开设备浮窗（全局覆盖层，返回只关浮窗） */}
                  <button
                    type="button"
                    onClick={openDeviceDrawer}
                    className="w-full py-4 pf-gutter flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                        当前设备
                      </h4>
                      <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1 truncate">
                        {isDeviceConnected
                          ? `已连接：${formatCleanDeviceName(selectedDevice.name, selectedDevice.model)}`
                          : linkRetrying
                            ? `重连中：${formatCleanDeviceName(selectedDevice.name, selectedDevice.model)}`
                            : "未连接"}
                      </p>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-50)] stroke-[2]" />
                  </button>

                  {xiaomiDeviceInfo?.firmwareVersion && (
                    <div className="pf-gutter py-3.5 flex items-center justify-between gap-3">
                      <span className="shrink-0 pf-fs-13 text-[var(--pf-muted)]">固件版本</span>
                      <span className="pf-fs-13 font-medium text-[var(--pf-i-70)] pf-scroll-name no-scrollbar">
                        {xiaomiDeviceInfo.firmwareVersion}
                      </span>
                    </div>
                  )}

                  {/* vivo 绑定状态：型号/固件、绑到哪台手机、上次成功通道（失败静默，不占页面） */}
                  {deviceVendor() === "vivo" && (vivoBindState || vivoDeviceInfo) && (
                    <div className="pf-gutter py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="shrink-0 pf-fs-13 font-normal text-[var(--pf-muted)]">型号 / 系统版本</span>
                        <span className="pf-fs-13 font-medium text-[var(--pf-i-70)] text-right pf-scroll-name no-scrollbar">
                          {[vivoDeviceInfo?.model, vivoDeviceInfo?.firmwareVersion]
                            .filter(Boolean)
                            .join("，") || "—"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="pf-fs-13 font-normal text-[var(--pf-muted)]">绑定状态</span>
                        <span className="pf-fs-13 font-medium text-[var(--pf-i-70)] text-right">
                          {vivoBindState?.label || "未知"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="pf-fs-13 font-normal text-[var(--pf-muted)]">连接通道</span>
                        <span className="pf-fs-13 font-medium text-[var(--pf-i-70)] text-right">
                          {vivoBindState?.channel === "ble"
                            ? "低功耗蓝牙"
                            : vivoBindState?.channel === "spp"
                              ? "经典蓝牙"
                              : "—"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 重新导入设备：与设备抽屉中的账号同步共用流程。
                      小米账号专属 —— 没登录就不出现，vivo 用户不需要它。 */}
                  {userProfile.nickname && (
                    <button
                      type="button"
                      disabled={xiaomiReimporting}
                      onClick={() => void reimportXiaomiDevices(true)}
                      className="w-full py-4 pf-gutter flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <div className="pr-3">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          {xiaomiReimporting ? "同步中" : "同步设备"}
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1">
                          同步小米账号中的设备
                        </p>
                      </div>
                      <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-50)] stroke-[2]" />
                    </button>
                  )}

                  {/* vivo 没有账号体系：这里给一个直接去扫描的入口（仅当前是 vivo / 没有小米账号时显示） */}
                  {(userProfile.nickname === "" || deviceVendor() === "vivo") && (
                    <button
                      type="button"
                      onClick={() => pushRoute("vivo-scan")}
                      className="w-full py-4 pf-gutter flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <div className="pr-3">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          扫描 vivo
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1">
                          无需登录账号
                        </p>
                      </div>
                      <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-50)] stroke-[2]" />
                    </button>
                  )}

                  {/* 后台保活：连接期间有前台服务（常驻一条静默通知）；被 ROM 省电策略冻死会断连 */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!invoke) {
                        showToast("浏览器预览里没有系统设置", "error");
                        return;
                      }
                      // 后端按「最能帮到用户的一步」走并回报做了什么（already/dialog/settings/failed）——
                      // 每次点都必须有可见反馈，否则「点了没反应」会被当成坏了（2026-10-10 用户反馈）
                      void invoke("device_open_battery_settings")
                        .then((r: { result?: string } | null) => {
                          switch (r?.result) {
                            case "already":
                              showToast("盘坊已被系统允许后台运行");
                              break;
                            case "dialog":
                              showToast("请在系统弹窗里选择「允许」", "info");
                              break;
                            case "settings":
                              showToast("请在「电池」里把盘坊设为不受限制", "info");
                              break;
                            default:
                              showToast("请到 系统设置 → 应用 → 盘坊 → 电池 里允许后台运行", "error");
                          }
                        })
                        .catch(() => {
                          showToast("请在系统设置里允许盘坊后台运行", "error");
                        });
                    }}
                    className="w-full py-4 pf-gutter flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                  >
                    <div className="pr-3">
                      <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                        后台保持连接
                      </h4>
                      <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1">
                        允许盘坊在后台运行
                      </p>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-50)] stroke-[2]" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3.5 怎么连上手环（连接失败后的自助帮助页） */}
          {currentStep === "connect_help" && (() => {
            const devName = failedDevice?.name || selectedDevice.name || "手环";
            const isWatch = /watch|手表/i.test(devName);
            /** 文案里的设备称呼跟机型走（手表/手环），别一会儿手表一会儿手环 */
            const devWord = isWatch ? "手表" : "手环";
            const connecting = connectingId !== null;
            const healthAppName = connectHelpFitness.detected
              ? connectHelpFitness.appName
              : deviceVendor() === "vivo"
                ? "vivo 健康"
                : "小米运动健康";
            const steps: { title: string; desc: string }[] = [
              {
                title: "关闭健康应用",
                desc: `强行停止「${healthAppName}」，如有自启动选项请关闭。开启蓝牙，允许盘坊访问附近设备。`
              },
              {
                title: "打开「连接新手机」",
                desc: deviceVendor() === "vivo" ? "在手表上打开设置 → 系统管理 → 连接新手机" : "在设备上打开设置 → 系统 → 连接新手机"
              },
              {
                title: "靠近手机",
                desc: `确保${devWord}电量充足，距离手机不到 1 米`
              },
              {
                title: "断开其他手机",
                desc: `若已连接其他手机，请先在那台手机上断开`
              }
            ];
            return (
              <div className="flex-1 flex flex-col min-h-0">
                <BoundedScroll
                  data-rb-always="1"
                  className="flex-1 no-scrollbar pf-gutter subpage-top"
                >
                  <div className="min-h-full flex flex-col justify-center py-4">
                    {needsXiaomiReimport ? (
                      <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 text-center">
                        <p role="status" className="pf-fs-14 text-[var(--pf-i-75)] leading-relaxed text-balance">{connectError}</p>
                      </div>
                    ) : <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl px-5 py-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)] space-y-5 text-center">
                      {steps.map((s, i) => (
                        <div key={i} className="space-y-1">
                          <div className="flex items-center justify-center gap-2 flex-wrap">
                            <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              {i + 1}. {s.title}
                            </h3>
                            {i === 0 && connectHelpFitness.stopped && (
                              <span className="inline-flex items-center h-5 px-1.5 rounded-full bg-[var(--pf-ok-12)] text-[var(--pf-ok)] pf-fs-11 font-medium">
                                已强停
                              </span>
                            )}
                          </div>
                          <p className="pf-note text-balance">
                            {s.desc}
                          </p>
                          {i === 0 && connectHelpFitness.detected && (
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await connectHelpFitness.openSettings();
                                if (!ok) {
                                  showToast(
                                    `打不开「${connectHelpFitness.appName}」的应用信息，请在系统设置里手动打开`,
                                    "error"
                                  );
                                }
                              }}
                              className="mt-0.5 min-h-10 inline-flex items-center justify-center pf-fs-14 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
                            >
                              前往设置
                            </button>
                          )}
                        </div>
                      ))}
                    </div>}


                    {!needsXiaomiReimport && helpRetried && connectError && !connecting && (
                      <p className="pf-fs-13 font-medium text-[var(--pf-danger)] mt-4 text-center text-balance">
                        {connectError}
                      </p>
                    )}
                    <div className="flex justify-center mt-3">
                      <button aria-label="联系盘坊技术支持"
                        type="button"
                        onClick={(e) => {
                          openLink(e, paidShopUrl || "https://afdian.com/a/Hobjl");
                        }}
                        className="min-h-11 pf-fs-14 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
                      >
                        求助
                      </button>
                    </div>
                  </div>
                </BoundedScroll>
                <div className="shrink-0 bg-[var(--pf-page)] pf-gutter pt-2 safe-bottom-panel">
                  <PfButtonGroup columns={2}>
                    <PfButton aria-label="智能排查" onClick={() => startSmartDiag("connect")}>
                      <MagnifyingGlass aria-hidden="true" className="size-4" />排查
                    </PfButton>
                    <PfButton
                      variant="secondary"
                      disabled={connecting || xiaomiReimporting}
                      onClick={() => {
                        if (needsXiaomiReimport) {
                          void reimportXiaomiDevices(true);
                          return;
                        }
                        if (failedDevice) {
                          setHelpRetried(true);
                          handleSelectDevice(failedDevice);
                          return;
                        }
                        openDeviceDrawer();
                      }}
                    >
                      {needsXiaomiReimport
                        ? xiaomiReimporting ? "同步中" : "同步设备"
                        : connecting
                        ? "连接中"
                        : failedDevice
                          ? "重连"
                          : "选设备"}
                    </PfButton>
                  </PfButtonGroup>
                </div>
              </div>
            );
          })()}

          {/* 3.6 4 步上手（新手引导；首页卡片与设置「使用指引」共用） */}
          {currentStep === "onboarding_guide" && (() => {
            const guideVendor =
              readOnboarding() === "vivo" || deviceVendor() === "vivo" ? "vivo" : "xiaomi";
            const guideDevWord =
              guideVendor === "vivo" || /watch|手表/i.test(selectedDevice.name)
                ? "手表"
                : "手环";
            return (
              <Suspense fallback={null}>
                <OnboardingGuideWizard
                  vendor={guideVendor}
                  devWord={guideDevWord}
                  isDeviceConnected={isDeviceConnected}
                  paidBound={paidAfdianBound}
                  hasInstalledDials={dials.length > 0}
                  onOpenDeviceDrawer={openDeviceDrawer}
                  onOpenPaidFlow={openPaidFlow}
                  onOpenManage={() => switchTab("manage")}
                  onOpenConnectHelp={() => pushRoute("connect-help")}
                  onFinish={() => resetStackTo("main/home")}
                  onToast={showToast}
                />
              </Suspense>
            );
          })()}


    </>
  );
}
