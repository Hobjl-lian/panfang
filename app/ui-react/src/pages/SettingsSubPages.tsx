import { PagePlaceholder } from "../components/PagePlaceholder";
import { SelectionMarker } from "../components/SelectionMarker";
import { guideUpgrade, safeMessage } from "../app/errorDisplay";
import React, { lazy, Suspense } from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import { invoke } from "../tauri";
import { BottomBar, PfButton, PfButtonGroup, PfPillButton, PfSwitch } from "../components";
import { BoundedScroll } from "../components/PageElements";
import SettingsRow from "../components/SettingsRow";
import { ArrowsClockwise, Bluetooth, Lifebuoy, ShieldCheck, CaretDown, CaretRight, Copy, Key, MagnifyingGlass, Receipt, SignOut, User, Watch } from "@phosphor-icons/react";
import { SETTINGS_ROW } from "../app/constants";
import { fmtBattery, formatCleanDeviceName } from "../app/helpers";
import { storeFlag } from "../app/storage";
import { useAppCtx } from "../app/AppContext";

type WearableSlot = { id: number; name: string; model: string; seen: number };

function PreferenceGroup<T extends string>({ title, selected, onChange, options }: {
  title: string
  selected: T
  onChange: (key: T) => void
  options: [T, string][]
}) {
  return (
    <section className="min-w-0">
      <h2 className="ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">{title}</h2>
      <div className="rounded-3xl bg-[var(--pf-card)] pf-card-border p-2.5">
        <div role="group" aria-label={title} className="pf-segments grid grid-cols-3 gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)]">
          <SelectionMarker selected={selected} options={options.map(([key]) => key)} />
          {options.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={selected === key} onClick={() => onChange(key)}
              className="min-h-11 rounded-full pf-fs-14 text-[var(--pf-muted)] cursor-pointer">{label}</button>
          ))}
        </div>
      </div>
    </section>
  )
}

function AccountHeader({ icon, title, detail, action }: {
  icon: React.ReactNode;
  title: string;
  detail: React.ReactNode;
  action: React.ReactNode;
}) {
  return (
    <div className="pf-gutter flex items-center gap-3 py-4">
      <span aria-hidden="true" className="size-9 shrink-0 flex items-center justify-center rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
        {icon}
      </span>
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <h3 className="pf-fs-16 font-semibold leading-tight text-[var(--pf-ink)]">{title}</h3>
        <p className="mt-0.5 pf-fs-13 leading-normal text-[var(--pf-muted)]">{detail}</p>
      </div>
      {action}
    </div>
  );
}

function AccountRow({ icon, label, onClick, expanded, busy }: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  expanded?: boolean;
  busy?: boolean;
}) {
  const Arrow = expanded === undefined ? CaretRight : CaretDown;
  return (
    <button type="button" aria-label={label} onClick={onClick} disabled={busy}
      aria-expanded={expanded} aria-busy={busy} className={`${SETTINGS_ROW} min-h-12 py-3 ${expanded ? "after:hidden" : ""}`}>
      <span aria-hidden="true" className="flex justify-center text-[var(--pf-muted)]">{icon}</span>
      <span className="pf-fs-15 font-medium text-[var(--pf-ink)]">{label}</span>
      <Arrow aria-hidden="true" className={`size-5 text-[var(--pf-i-50)] ${expanded ? "rotate-180" : ""}`} />
    </button>
  );
}

function XiaomiAccountHeader({ nickname, id, onLogin }: { nickname: string; id: string; onLogin: () => void }) {
  const compactName = nickname.replace(/\s/g, "");
  const compactId = id.replace(/\s/g, "");
  const defaultName = compactId && (compactName === compactId || compactName === `小米账号${compactId}`);
  return (
    <AccountHeader
      icon={<User size={20} />}
      title={nickname && !defaultName ? nickname : "小米账号"}
      detail={!nickname ? "可选，用于同步小米设备"
        : id ? <span className="tabular-nums">{defaultName ? "ID" : "小米 ID"} {id}</span> : "已登录小米账号"}
      action={<PfPillButton aria-label={nickname ? "切换小米账号" : "登录小米账号"}
        variant={nickname ? "secondary" : "primary-soft"} onClick={onLogin}>{nickname ? "切换" : "登录"}</PfPillButton>}
    />
  );
}

function AfdianId({ id, suffix }: { id: string; suffix: string }) {
  const { showToast } = useAppCtx();
  const valueId = React.useId();
  if (!id && !suffix) return null;
  const label = id ? "爱发电 ID" : "爱发电 ID 尾号";
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(id || suffix);
      showToast(`已复制${label}`, "success");
    } catch {
      showToast("复制失败，请截图保存爱发电 ID", "error");
    }
  }
  return (
    <div className="pf-gutter pb-2">
      <button type="button" onClick={copy} aria-label={`复制${label}`} aria-describedby={valueId}
        className="pf-press w-full min-h-11 rounded-2xl bg-[var(--pf-bg-4)] px-3 py-2.5 text-left cursor-pointer">
        <span className="flex items-center justify-between pf-fs-13 font-medium text-[var(--pf-muted)]">
          {label}
          <span className="flex items-center gap-1 text-[var(--pf-primary)]"><Copy size={16} />复制</span>
        </span>
        <span id={valueId} className="block mt-1 pf-fs-12 font-mono tabular-nums break-all text-[var(--pf-ink)]">
          {id || `…${suffix}`}
        </span>
      </button>
    </div>
  );
}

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
      setMessage(guideUpgrade(err) || safeMessage(err, "无法读取已绑定设备，请检查网络后重试"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <AccountRow icon={<Watch size={20} />} label="已绑定设备" busy={busy} expanded={busy || !!message || rows !== null}
        onClick={() => {
          if (!rows && !message) void load();
          else { setRows(null); setMessage(""); }
        }} />
      {(busy || message || rows) && (
        <div className="pf-gutter pb-3" role="status">
          <div className="rounded-2xl bg-[var(--pf-bg-4)] p-3 grid gap-3 pf-fs-13 text-[var(--pf-muted)] [overflow-wrap:anywhere]">
            {busy && <p>正在读取已绑定设备…</p>}
            {message && (
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1">{message}</p>
                <PfPillButton variant="secondary" aria-label="重试读取已绑定设备" onClick={load}>重试</PfPillButton>
              </div>
            )}
            {rows?.map(r => (
              <div key={r.id}>
                <p className="pf-fs-15 font-medium text-[var(--pf-ink)]">{r.name} {r.model}</p>
                <p>最近使用 {new Date(r.seen * 1000).toLocaleString()}</p>
              </div>
            ))}
            {rows && <p>{rows.length
              ? "每份资源绑定一块手环或手表。换手机无需解绑，更换穿戴设备请联系技术支持。"
              : "暂无绑定记录。首次获取已购资源下载授权时绑定穿戴设备，换手机无需解绑。"}</p>}
          </div>
        </div>
      )}
    </>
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
    uiBrand, helpBrand, openConnectionHelp, openBrandPicker,
    mockDevicesList, miAction,
    connectHelpFitness,
  } = useAppCtx();

  return (
    <>
          {/* 3.39 设置 › 个性化（二级页）：外观 / 字号 / 本地资源安装 */}
          {currentStep === "settings_appearance" && (
            <div data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">
              <div className="grid gap-5 shrink-0">
                <PreferenceGroup title="外观" selected={themeMode} onChange={changeThemeMode}
                  options={[["system", "跟随系统"], ["dark", "深色"], ["light", "浅色"]]} />
                <PreferenceGroup title="字号" selected={fontSizeMode} onChange={changeFontSizeMode}
                  options={[["small", "小"], ["standard", "标准"], ["large", "大"]]} />

                <section className="min-w-0">
                  <h2 className="ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">首页入口</h2>
                  <div className="rounded-3xl overflow-hidden bg-[var(--pf-card)] pf-card-border">
                    <div className="pf-gutter py-3.5 flex items-center justify-between">
                      <div className="pr-3 min-w-0">
                        <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          本地资源安装
                        </h3>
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
                </section>
              </div>
            </div>
          )}

          {/* 3.4 设置 › 账号 */}
          {currentStep === "settings_account" && (
            <div ref={settingsAccountScroll.ref} onScroll={settingsAccountScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">
              <div className="grid gap-5 shrink-0">
                <section className="min-w-0">
                  <h2 className="ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">已购权益</h2>
                  <div className="pf-settings-group rounded-3xl overflow-hidden pf-card-border bg-[var(--pf-card)]">
                    <AccountHeader
                      icon={<img src={afdianIcon} alt="" className="size-9 rounded-xl" />}
                      title={paidAfdianBound ? paidAfdianName.trim() || "已绑定" : paidBound ? "仅订单号激活" : "爱发电账号"}
                      detail={paidAfdianBound ? "已购资源自动同步" : paidBound
                        ? "换机同步权益，请先绑定购买时的爱发电账号"
                        : "绑定后同步已购资源"}
                      action={paidAfdianBound
                        ? <PfPillButton aria-label="换绑爱发电账号" variant="secondary" onClick={() => setPaidAccountConfirm("switch")}>换绑</PfPillButton>
                        : <PfPillButton aria-label="绑定爱发电账号" onClick={() => goPaidBindPage()}>绑定</PfPillButton>}
                    />
                    {paidAfdianBound && <AfdianId id={paidAfdianId} suffix={paidDisplay ?? ""} />}
                    <AccountRow icon={<Receipt size={20} />} label="用订单号激活" onClick={requestOrderClaim} />
                    {paidBound && invoke && <WearableManager key={paidAfdianId || paidDisplay} />}
                    {paidBound && (
                      <AccountRow icon={<SignOut size={20} />} label={paidAfdianBound ? "退出绑定" : "退出临时激活"}
                        onClick={() => setPaidAccountConfirm("logout")} />
                    )}
                  </div>
                </section>

                {(uiBrand === "xiaomi" || userProfile.nickname) && <section className="min-w-0">
                  <h2 className="ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">{uiBrand === "xiaomi" ? "设备连接" : "其他账号"}</h2>
                  <div className="pf-settings-group rounded-3xl overflow-hidden pf-card-border bg-[var(--pf-card)]">
                    <XiaomiAccountHeader nickname={userProfile.nickname} id={miUserId} onLogin={() => pushRoute("login")} />
                    {uiBrand === "xiaomi" && <AccountRow icon={<Key size={20} />} label="导入手环 Key" onClick={() => requestMiKeyImport(false)} />}
                    {userProfile.nickname && (
                      <AccountRow icon={<SignOut size={20} />} label="退出小米账号" onClick={() => setShowLogoutConfirm(true)} />
                    )}
                  </div>
                </section>}
              </div>
            </div>
          )}

          {currentStep === "settings_device" && (() => {
            const vivo = uiBrand === "vivo";
            const target = mockDevicesList.find(d => d.id === connectingId);
            const hasHistory = mockDevicesList.some(d => (d.brand ?? "xiaomi") === uiBrand);
            const current = isDeviceConnected || linkRetrying ||
              mockDevicesList.some(d => d.id === selectedDevice.id && (d.brand ?? "xiaomi") === uiBrand)
              ? selectedDevice : null;
            const device = !isDeviceConnected && !linkRetrying && target ? target : current;
            const status = isDeviceConnected ? "已连接" : linkRetrying ? "重连中" : connectingId ? "连接中" : "未连接";
            const firmware = xiaomiDeviceInfo?.firmwareVersion || xiaomiDeviceInfo?.firmware_version;
            const version = vivoDeviceInfo?.osVersion || vivoDeviceInfo?.firmwareVersion || vivoDeviceInfo?.firmware_version;
            const channel = vivoBindState?.channel === "ble" ? "低功耗蓝牙" : vivoBindState?.channel === "spp" ? "经典蓝牙" : null;
            return (
              <div ref={settingsDeviceScroll.ref} onScroll={settingsDeviceScroll.onScroll} data-rb="y" data-rb-always="1"
                className="flex-1 min-h-0 overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">
                <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl px-4">
                  <div className="flex items-start gap-3 py-5">
                    <span className="size-12 shrink-0 rounded-2xl grid place-items-center bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
                      <Watch size={28} weight="duotone" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <h2 className="pf-fs-18 font-semibold leading-snug text-[var(--pf-ink)]">
                        {device ? formatCleanDeviceName(device.name, device.model) : "尚未连接设备"}
                      </h2>
                      <div className="mt-1.5 flex items-center flex-wrap gap-2">
                        <span className={`rounded-full px-2 py-0.5 pf-fs-12 font-medium ${isDeviceConnected
                          ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]" : connectingId || linkRetrying
                            ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "bg-[var(--pf-bg-5)] text-[var(--pf-muted)]"}`}>
                          {status}
                        </span>
                        {isDeviceConnected && selectedDevice.battery != null &&
                          <span className="pf-note tabular-nums">电量 {fmtBattery(selectedDevice.battery)}%</span>}
                      </div>
                      {isDeviceConnected && (vivo ? (
                        <div className="pf-note space-y-1 mt-2 empty:hidden">
                          {(vivoDeviceInfo?.model || version) && <p>{[vivoDeviceInfo?.model, version].filter(Boolean).join(" / ")}</p>}
                          {vivoBindState?.label && <p>绑定状态 {vivoBindState.label}</p>}
                          {channel && <p>连接通道 {channel}</p>}
                        </div>
                      ) : firmware && <p className="pf-note mt-2">固件 {firmware}</p>)}
                      {target && target.id !== device?.id && <p className="pf-note mt-2">正在连接 {target.name}</p>}
                    </div>
                    <PfPillButton className="mt-1 shrink-0" variant="primary-soft" onClick={openDeviceDrawer}>
                      {isDeviceConnected ? "切换" : hasHistory ? "连接" : "选择设备"}
                    </PfPillButton>
                  </div>
                  {current && device?.id === current.id && (
                    <button type="button" onClick={() => pushRoute("device/detail")}
                      className="w-full min-h-12 border-t border-[var(--pf-bd-5)] flex items-center justify-between pf-fs-15 font-medium text-[var(--pf-ink)] pf-press">
                      设备详情<CaretRight size={18} aria-hidden="true" className="text-[var(--pf-i-50)]" />
                    </button>
                  )}
                </section>

                <h2 className="mt-5 ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">设备管理</h2>
                <div className="pf-settings-group rounded-3xl overflow-hidden pf-card-border bg-[var(--pf-card)]">
                  {vivo ? (
                    <SettingsRow icon={<Bluetooth size={20} />} title="扫描 vivo 手表"
                      detail="无需账号，搜索附近的手表" onClick={() => pushRoute("vivo-scan")} />
                  ) : <>
                    <SettingsRow icon={<ArrowsClockwise size={20} />}
                      title={miAction.loading ? "同步中" : miAction.login ? miAction.label : "同步小米设备"}
                      detail="从小米运动健康获取已绑定的设备" disabled={miAction.loading}
                      onClick={() => miAction.login ? pushRoute("login") : void reimportXiaomiDevices(true)} />
                    <SettingsRow icon={<Key size={20} />} title="导入手环 Key" detail="无需登录小米账号"
                      disabled={miAction.loading} onClick={() => requestMiKeyImport()} />
                  </>}
                </div>

                <h2 className="mt-5 ml-3 mb-2 pf-fs-13 font-medium text-[var(--pf-muted)]">连接保障与帮助</h2>
                <div className="pf-settings-group rounded-3xl overflow-hidden pf-card-border bg-[var(--pf-card)]">
                  <SettingsRow icon={<ShieldCheck size={20} />} title="后台保持连接"
                    detail="允许盘坊在后台运行，减少意外断连" external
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
                    }} />
                  <SettingsRow icon={<Lifebuoy size={20} />} title="连接帮助"
                    detail="连不上或频繁断开时，查看解决办法" onClick={openConnectionHelp} />
                </div>
                <button type="button" onClick={openBrandPicker}
                  className="block mx-auto mt-4 min-h-11 px-4 pf-fs-14 text-[var(--pf-muted)] pf-press">
                  更换设备品牌
                </button>
              </div>
            );
          })()}

          {currentStep === "connect_help" && (() => {
            const devName = failedDevice?.name || ((selectedDevice.brand ?? "xiaomi") === helpBrand ? selectedDevice.name : "");
            const isWatch = helpBrand === "vivo" || /watch|手表/i.test(devName);
            /** 文案里的设备称呼跟机型走（手表/手环），别一会儿手表一会儿手环 */
            const devWord = isWatch ? "手表" : "手环";
            const connecting = connectingId !== null;
            const healthAppName = connectHelpFitness.appName;
            const steps: { title: string; desc: string }[] = [
              {
                title: "关闭健康应用",
                desc: `强行停止「${healthAppName}」，如有自启动选项请关闭。开启蓝牙，允许盘坊访问附近设备。`
              },
              {
                title: "打开「连接新手机」",
                desc: helpBrand === "vivo" ? "在手表上打开设置 → 系统管理 → 连接新手机" : `在${devWord}上打开设置 → 系统 → 连接新手机`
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
                  className="flex-1 no-scrollbar pf-gutter subpage-top pf-action-scroll"
                >
                  <div className="min-h-full flex flex-col justify-center pt-4">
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
                <BottomBar variant="floating">
                  <PfButtonGroup columns={2} size="lg">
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
                </BottomBar>
              </div>
            );
          })()}

          {/* 3.6 4 步上手（新手引导；首页卡片与设置「使用指引」共用） */}
          {currentStep === "onboarding_guide" && (() => {
            const guideVendor = uiBrand;
            const guideDevWord =
              guideVendor === "vivo" || (selectedDevice.brand !== "vivo" && /watch|手表/i.test(selectedDevice.name))
                ? "手表"
                : "手环";
            return (
              <Suspense fallback={<PagePlaceholder label="正在加载使用指引…" />}>
                <OnboardingGuideWizard
                  vendor={guideVendor}
                  devWord={guideDevWord}
                  isDeviceConnected={isDeviceConnected}
                  paidBound={paidAfdianBound}
                  hasInstalledDials={dials.length > 0}
                  onOpenDeviceDrawer={openDeviceDrawer}
                  onOpenPaidFlow={openPaidFlow}
                  onOpenManage={() => switchTab("manage")}
                  onOpenConnectHelp={openConnectionHelp}
                  onFinish={() => resetStackTo("main/home")}
                  onToast={showToast}
                />
              </Suspense>
            );
          })()}


    </>
  );
}
