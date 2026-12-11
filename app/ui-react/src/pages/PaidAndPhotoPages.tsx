import React from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewImageScale } from "../DialPreviewFrame";
import { isFirmwareBound, isMarketQuickApp, isPaidMarketFace, resourceCreator } from "../app/firmwareResources";
import { invoke, frameSizeFor, type MarketFace } from "../tauri";
import { Check, Watch, CircleNotch, ArrowsClockwise, CaretDown, ArrowClockwise, LockSimple, Copy, Package } from "@phosphor-icons/react";
import type { PaidVariant, PaidProduct, InstalledDial } from "../app/types";
import { LEGAL_BASE } from "../app/constants";
import { formatShortDeviceLabel } from "../app/helpers";
import { marketPriceLabel, findOwnedPaidForMarketFace } from "../app/marketUtils";
import { useAppCtx } from "../app/AppContext";

export function PaidAndPhotoPages() {
  const [paidFilter, setPaidFilter] = React.useState<"all" | "watchface" | "quickapp">("all");
  const {
    currentStep,
    isDeviceConnected,
    paidBound,
    paidAfdianBound,
    paidAfdianId,
    paidAfdianName,
    goPaidBindPage,
    paidProducts,
    paidShopUrl,
    memberTier,
    paidMode,
    paidOauthUrl,
    paidOauthCopied,
    paidScreen,
    paidLoaded,
    paidUnsupportedOpen,
    setPaidUnsupportedOpen,
    paidBusy,
    paidChecking,
    installPreparing,
    marketFaces,
    marketLoading,
    marketScreen,
    marketNinePro,
    marketBlockedForDevice,
    dials,
    videoDialProjects,
    paidDialsScroll,
    photoTemplatesScroll,
    setPaidAccountConfirm,
    paidError,
    openDeviceDrawer,
    archivedIds,
    luaIds,
    setPhotoInstallAsk,
    canvasScreen,
    showToast,
    getManageDialPreview,
    openLink,
    handleOpenDialEdit,
    goToList,
    openMarketTab,
    setOrderClaimOpen,
    copyPaidOauthUrl,
    restartPaidOauth,
    checkPaidAuthorization,
    retryPaidMode,
    handlePaidPrimary,
    loadPaidList,
    loadMarket,
    openMarketFace,
    deviceVendor,
    variantMatchesVendor,
    matchPaidVariant,
    isPaidQuickApp,
    paidFirmwareMatch,
    findMarketFaceForPaid,
    runPaidInstall,
    paidBindForTemplate,
    paidAwaiting,
  } = useAppCtx();

  return (
    <>
          {/* 4. 绑定爱发电（付费表盘入口） */}
          {currentStep === "paid_bind" && (
            <div className="flex-1 flex flex-col justify-between px-7 pb-12 subpage-top">
              <div>
              </div>

              <div className="my-auto flex flex-col items-center text-center">
                {/* 爱发电 brand 图标（Figma 里画的真商标：紫底 + 白色 logo）；
                    圆角按本页标准由 rounded-2xl 给（56px → 16px），资源里也预裁了 28.5% 兜底 */}
                <img
                  src={afdianIcon}
                  alt=""
                  className="w-14 h-14 shrink-0 rounded-2xl mb-6"
                />

                {paidAfdianBound ? (
                  <>
                    <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight">
                      已绑定
                    </h2>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5">
                      爱发电账号{paidAfdianName ? `（${paidAfdianName}）` : ""}
                    </p>
                    {paidAfdianId && (
                      <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-1.5 break-all max-w-[280px]">
                        ID {paidAfdianId}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight">
                      {paidBindForTemplate ? "绑定爱发电解锁" : "同步已购资源"}
                    </h2>
                    {/* 等待授权期间这段就是状态说明：别把解释塞到按钮下面，
                        那里只留操作，底部才不至于两行灰字贴在一起。 */}
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5 max-w-[260px]">
                      {paidBindForTemplate
                        ? "绑定后即可同步你的已购模板权限"
                        : paidOauthUrl
                          ? "页面没反应或跳转失败，就复制授权链接，手动粘到浏览器里打开"
                          : paidBound
                            ? "绑定爱发电后，刚才用订单号激活的资源会自动合并到账号里"
                            : "绑定购买时使用的爱发电账号"}
                    </p>
                  </>
                )}

                {paidError && (
                  <p className="pf-fs-13 text-[var(--pf-danger)] font-medium mt-4">{paidError}</p>
                )}
              </div>

              <div>
                {/* 等待授权时主按钮改成「我已授权，立即检查」：只查当前会话，不作废旧授权；
                    重新发起降到最下面一行文字按钮，需要时才用。 */}
                <button
                  type="button"
                  disabled={paidAwaiting ? paidChecking : !paidAfdianBound && paidBusy}
                  onClick={
                    paidAfdianBound
                      ? goToList
                      : paidAwaiting
                        ? checkPaidAuthorization
                        : paidMode === "none"
                          ? retryPaidMode
                          : handlePaidPrimary
                  }
                  className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-25)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 tracking-tight"
                >
                  {paidAwaiting ? (
                    <>
                      {paidChecking && <CircleNotch className="w-[18px] h-[18px] animate-spin" />}
                      {paidChecking ? "正在检查…" : "我已授权，立即检查"}
                    </>
                  ) : paidBusy ? (
                    paidMode === "oauth" ? "等待授权…" : "正在绑定…"
                  ) : paidAfdianBound ? (
                    "查看我的资源"
                  ) : paidMode === "none" ? (
                    "重新检测"
                  ) : paidMode === "oauth" ? (
                    "用爱发电账号登录"
                  ) : (
                    "去绑定爱发电"
                  )}
                </button>
                {!paidAfdianBound && paidMode === "oauth" && !paidOauthUrl && (
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] text-center mt-3 leading-snug">
                    会打开爱发电的授权页，登录自己的账号即可
                  </p>
                )}
                {/* 等待授权：轮询照常跑，这个按钮把链接交到用户手上 */}
                {paidAwaiting && (
                  <>
                    <button
                      type="button"
                      onClick={() => void copyPaidOauthUrl()}
                      className="mt-3 w-full h-[52px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] font-medium pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 tracking-tight"
                    >
                      {paidOauthCopied ? (
                        <Check className="w-[18px] h-[18px] text-[var(--pf-ok)] stroke-[3]" />
                      ) : (
                        <Copy className="w-[18px] h-[18px]" />
                      )}
                      {paidOauthCopied ? "已复制" : "复制授权链接"}
                    </button>
                    <button
                      type="button"
                      onClick={restartPaidOauth}
                      className="mt-2.5 w-full h-10 rounded-full text-[var(--pf-i-45)] pf-fs-13 font-medium active:opacity-60 transition-opacity cursor-pointer"
                    >
                      重新发起绑定
                    </button>
                  </>
                )}
                {!paidAfdianBound && (
                  <button
                    type="button"
                    onClick={() => setOrderClaimOpen(true)}
                    className="mt-3 w-full min-h-[44px] rounded-full text-[var(--pf-primary)] pf-fs-13 font-medium active:opacity-60 transition-opacity cursor-pointer"
                  >
                    无法登录付款账号？用订单号激活
                  </button>
                )}
                {/* 取得同意的落点（付费页）：购买与使用即表示接受用户协议 */}
                <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] text-center mt-2 leading-snug">
                  购买与使用即表示同意
                  <button
                    type="button"
                    onClick={(e) => { openLink(e, `${LEGAL_BASE}/terms`); }}
                    className="text-[var(--pf-primary)] font-medium cursor-pointer"
                  >
                    《用户协议》
                  </button>
                </p>
              </div>
            </div>
          )}

          {/* 4.5 我的资源（已购资源列表） */}
          {currentStep === "paid_dials" && (
            <div ref={paidDialsScroll.ref} onScroll={paidDialsScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-7 pb-12 subpage-top">
              {/* 顶部账号条：当前绑定的爱发电昵称 + 刷新 / 换号 */}
              <div className="mb-3 shrink-0 min-h-12 py-2 rounded-2xl bg-[var(--pf-card)] pf-card-border px-3.5 flex items-center justify-between gap-2.5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img src={afdianIcon} alt="" className="w-5 h-5 rounded-md shrink-0" />
                  <span className="pf-fs-14 font-semibold text-[var(--pf-ink)] truncate">
                    {paidAfdianBound
                      ? paidAfdianName || "已绑定爱发电"
                      : paidBound
                        ? "临时激活（未绑爱发电）"
                        : "未绑定爱发电"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label="刷新"
                    disabled={!paidLoaded}
                    onClick={() => void loadPaidList()}
                    className="w-8 h-8 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-65)] flex items-center justify-center active:scale-95 transition-all cursor-pointer disabled:opacity-45"
                  >
                    <ArrowsClockwise className={`w-4 h-4 ${!paidLoaded ? "animate-spin" : ""}`} />
                  </button>
                  {paidBound && !paidAfdianBound ? (
                    <button
                      type="button"
                      onClick={() => goPaidBindPage(true)}
                      className="h-8 px-3 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-12 font-semibold active:scale-95 transition-all cursor-pointer"
                    >
                      绑定爱发电
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPaidAccountConfirm("switch")}
                      className="h-8 px-3 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer"
                    >
                      换号
                    </button>
                  )}
                </div>
              </div>

              {paidBound && !paidAfdianBound && (
                <div className="mb-3 shrink-0 rounded-2xl bg-[var(--pf-warn-weak)] px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <p className="pf-fs-12 font-medium text-[var(--pf-warn-ink)] leading-snug">
                    绑定爱发电后换机可自动同步，未绑定卸载需联系人工找回
                  </p>
                </div>
              )}

              {!isDeviceConnected && (
                <div className="mb-3 shrink-0 rounded-2xl bg-[var(--pf-card)] pf-card-border px-4 py-3 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                    <Watch className="w-5 h-5" weight="duotone" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="pf-fs-14 font-semibold text-[var(--pf-ink)]">未连接设备</p>
                    <p className="pf-fs-12 font-normal text-[var(--pf-i-40)] mt-0.5">
                      连上设备后就能安装已购资源
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openDeviceDrawer}
                    className="shrink-0 h-8 px-3.5 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-12 font-semibold active:scale-95 transition-all cursor-pointer"
                  >
                    去连接
                  </button>
                </div>
              )}

              {paidError && (
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 text-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                  <p className="pf-fs-13 text-[var(--pf-danger)] font-medium">{paidError}</p>
                  <div className="mt-3 flex justify-center">
                    <button
                      type="button"
                      onClick={() => void loadPaidList()}
                      className="h-[40px] px-4 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all flex items-center justify-center"
                    >
                      重试
                    </button>
                  </div>
                </div>
              )}

              {!paidError && !paidLoaded && (
                <p className="pf-fs-13 font-medium text-[var(--pf-i-40)] text-center mt-10">正在同步…</p>
              )}

              {!paidError && paidLoaded && paidProducts.length === 0 && (
                <div className="my-auto flex flex-col items-center text-center pb-16">
                  <div className="w-14 h-14 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-25)] flex items-center justify-center mb-6">
                    <Package className="w-6 h-6" weight="duotone" />
                  </div>
                  <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight">
                    还没有可安装的资源
                  </h2>
                  <button
                    type="button"
                    onClick={openMarketTab}
                    className="mt-6 w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all flex items-center justify-center tracking-tight cursor-pointer"
                  >
                    去集市逛逛
                  </button>
                  <div className="mt-3 flex items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={!paidLoaded}
                      onClick={() => void loadPaidList()}
                      className="h-9 px-4 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-default"
                    >
                      刷新
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaidAccountConfirm("switch")}
                      className="h-9 px-4 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                    >
                      切换账号
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOrderClaimOpen(true)}
                    className="mt-3 min-h-[44px] px-3 inline-flex items-center justify-center pf-fs-13 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
                  >
                    已付款没看到？输入订单号找回
                  </button>
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-3 leading-relaxed">
                    刚购买请点刷新，或确认是否登录了付款时的爱发电账号
                  </p>
                </div>
              )}

              {!paidError && paidLoaded && paidProducts.length > 0 && (() => {
                /** 只有「已连接且认得出屏幕」时才谈适配：没连设备就把已购资源全部正常列出 */
                const linkedScreen = isDeviceConnected && !!paidScreen;
                const hasQuickApps = paidProducts.some(p => isPaidQuickApp(p));
                const rows = paidProducts.filter(p => !hasQuickApps || paidFilter === "all" ||
                  isPaidQuickApp(p) === (paidFilter === "quickapp")).map(p => {
                  const firmware = paidFirmwareMatch(p);
                  const v = firmware ? firmware.variant : isDeviceConnected ? matchPaidVariant(p).variant : null;
                  return { p, v, face: findMarketFaceForPaid(p, v), firmwareReason: firmware?.reason };
                });
                /** 当前可用：可更新的排最前，其次是未安装 / 已是最新 */
                const supported = rows
                  .filter(r => !linkedScreen || !!r.v || !!r.firmwareReason)
                  .sort((a, b) => Number(!!b.v?.has_update) - Number(!!a.v?.has_update));
                const unsupported = linkedScreen ? rows.filter(r => !r.v && !r.firmwareReason) : [];
                const updateCount = supported.filter(r => !!r.v?.has_update).length;

                /** 一张紧凑卡：左封面 / 中间名称与适配信息 / 右操作按钮 */
                const renderCard = (row: {
                  p: PaidProduct;
                  v: PaidVariant | null;
                  face: MarketFace | undefined;
                  firmwareReason?: string | null;
                }) => {
                  const { p, v, face, firmwareReason } = row;
                  const isApp = isPaidQuickApp(p, v ?? undefined);
                  const creator = (v && resourceCreator(v)) || resourceCreator(p);
                  const fallback = p.variants.find(variant => variant.screen?.[0] && variant.screen?.[1]);
                  const cover = face?.coverUrl || v?.coverUrl || v?.cover_url ||
                    p.coverUrl || p.cover_url || (!v && (fallback?.coverUrl || fallback?.cover_url));
                  const [width, height] = face?.screen ?? v?.screen ?? fallback?.screen ?? [];
                  const screen: [number, number] | null = width && height ? [width, height] : null;
                  const ratio = screen ? Math.min(64 / screen[0], 72 / screen[1]) : 1;
                  const thumbW = screen ? Math.round(screen[0] * ratio) : 48;
                  const thumbH = screen ? Math.round(screen[1] * ratio) : 72;
                  const imgScale = screen ? previewImageScale(screen) : 1;
                  const versionText = !v
                    ? ""
                    : v.installed &&
                        v.installed_version &&
                        v.latest_version &&
                        v.installed_version !== v.latest_version
                      ? `${v.installed_version} → ${v.latest_version}`
                      : v.latest_version
                        ? `v${v.latest_version}`
                        : "";
                  const adaptText = firmwareReason || (v
                    ? formatShortDeviceLabel(v.name)
                    : !isDeviceConnected
                      ? "连接设备后即可安装"
                      : paidScreen
                        ? "暂不支持当前设备"
                        : "暂时无法识别当前设备");
                  const preparing = installPreparing === p.product_id;
                  return (
                    <div
                      key={p.product_id}
                      onClick={() => {
                        // 准备安装时别让点卡片再压一层详情页，避免安装流程把栈带乱
                        if (face && !preparing) openMarketFace(face);
                      }}
                      className={`pf-list-item bg-[var(--pf-card)] pf-card-border rounded-2xl px-3 py-2.5 mb-2.5 min-h-[104px] flex items-center gap-2.5 ${
                        face ? "cursor-pointer active:scale-[0.995] transition-transform duration-150" : ""
                      }`}
                    >
                      {/* 左：集市封面（认不出就退回手表占位） */}
                      <div className="shrink-0 w-16 h-[72px] flex items-center justify-center">
                        {cover && isApp ? (
                          <AppIconFrame src={cover} size={56} />
                        ) : cover && screen ? (
                          <DialPreviewFrame screen={screen} width={thumbW} height={thumbH}>
                            <img
                              src={cover}
                              alt=""
                              draggable={false}
                              style={
                                imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined
                              }
                              className="w-full h-full block object-cover"
                            />
                          </DialPreviewFrame>
                        ) : (
                          <div className="w-12 h-[68px] rounded-xl bg-[var(--pf-bg-5)] text-[var(--pf-i-25)] flex items-center justify-center">
                            {isApp ? <Package className="w-6 h-6" /> : <Watch className="w-6 h-6" />}
                          </div>
                        )}
                      </div>

                      {/* 中：名称独占上方空间；状态标签、版本、适配设备在下方自然换行 */}
                      <div className="flex-1 min-w-0">
                        <h3
                          className={`pf-fs-15 font-semibold tracking-tight leading-snug truncate ${
                            v ? "text-[var(--pf-ink)]" : "text-[var(--pf-i-40)]"
                          }`}
                        >
                          {p.name}
                        </h3>
                        {creator && <p className="truncate pf-fs-12 text-[var(--pf-i-45)]" title={creator}>作者：{creator}</p>}
                        <div className="mt-1 flex items-center gap-1.5">
                          {v?.has_update ? (
                            <span className="shrink-0 pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-[2px] leading-none">
                              可更新
                            </span>
                          ) : v?.installed ? (
                            <span className="shrink-0 pf-fs-12 font-medium text-[var(--pf-i-45)] bg-[var(--pf-bg-5)] rounded-full px-2 py-[2px] leading-none">
                              已安装
                            </span>
                          ) : null}
                          {versionText && (
                            <span className="shrink-0 pf-fs-12 font-normal text-[var(--pf-i-45)] leading-snug">
                              {versionText}
                            </span>
                          )}
                        </div>
                        <div className="mt-1">
                          <p
                            className={`pf-fs-12 font-normal leading-snug line-clamp-2 break-words ${
                              v ? "text-[var(--pf-i-40)]" : "text-[var(--pf-i-30)]"
                            }`}
                          >
                            {adaptText}
                          </p>
                        </div>
                      </div>

                      {/* 右：操作 */}
                      {firmwareReason ? (
                        <button type="button" disabled
                          className="shrink-0 h-9 px-4 rounded-full pf-fs-13 bg-[var(--pf-bg-10)] text-[var(--pf-i-25)]">
                          安装
                        </button>
                      ) : !isDeviceConnected ? (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            openDeviceDrawer();
                          }}
                          className="shrink-0 h-9 px-3 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-12 font-semibold active:scale-95 transition-all cursor-pointer"
                        >
                          连接后安装
                        </button>
                      ) : v ? (
                        <button
                          type="button"
                          disabled={preparing}
                          onClick={e => {
                            e.stopPropagation();
                            runPaidInstall(p, v);
                          }}
                          className={`shrink-0 h-9 px-4 rounded-full pf-fs-13 active:scale-95 transition-all cursor-pointer disabled:cursor-default ${
                            v.has_update || !v.installed
                              ? preparing
                                ? "bg-[var(--pf-primary-60)] text-white font-semibold"
                                : "bg-[var(--pf-primary-solid)] text-white font-semibold"
                              : "bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] border border-[var(--pf-bd-5)] font-medium"
                          }`}
                        >
                          {preparing
                            ? "准备中…"
                            : v.has_update
                              ? "更新"
                              : v.installed
                                ? "重装"
                                : "安装"}
                        </button>
                      ) : (
                        <span className="shrink-0 pf-fs-12 font-medium text-[var(--pf-i-30)]">
                          {paidScreen ? "暂不支持" : "无法识别"}
                        </span>
                      )}
                    </div>
                  );
                };

                return (
                  <div className="pb-4">
                    {hasQuickApps && (
                      <div aria-label="已购资源分类" role="group" className="mb-3 grid grid-cols-3 gap-1 rounded-full border border-[var(--pf-control-bd)] bg-[var(--pf-seg-bg)] p-1">
                        {(["all", "watchface", "quickapp"] as const).map((filter, i) => (
                          <button key={filter} type="button" aria-pressed={paidFilter === filter} onClick={() => setPaidFilter(filter)}
                            className={`rounded-full py-1.5 pf-fs-13 font-medium transition-colors cursor-pointer ${paidFilter === filter ? "bg-[var(--pf-card)] text-[var(--pf-ink)]" : "text-[var(--pf-i-60)]"}`}>
                            {["全部", "表盘", "快应用"][i]}
                          </button>
                        ))}
                      </div>
                    )}
                    {rows.length === 0 && (
                      <p className="py-6 text-center pf-fs-13 text-[var(--pf-i-45)]">
                        {paidFilter === "quickapp" ? "暂无已购快应用" : paidFilter === "watchface" ? "暂无已购表盘" : "暂无已购资源"}
                      </p>
                    )}
                    {updateCount > 0 && (
                      <div className="flex items-center gap-2 rounded-xl bg-[var(--pf-amber-15)] px-3 py-2 mb-2.5">
                        <ArrowClockwise className="w-4 h-4 shrink-0 text-[var(--pf-amber)]" weight="bold" />
                        <span className="pf-fs-12 font-medium text-[var(--pf-amber)]">
                          有 {updateCount} 个作品可更新
                        </span>
                      </div>
                    )}

                    {supported.map(row => renderCard(row))}

                    {unsupported.length > 0 && (
                      <div className="mt-1">
                        <button
                          type="button"
                          aria-expanded={paidUnsupportedOpen}
                          onClick={() => setPaidUnsupportedOpen(open => !open)}
                          className="w-full flex items-center justify-between gap-2 px-1 py-2.5 cursor-pointer text-[var(--pf-i-40)] hover:text-[var(--pf-i-60)] transition-colors"
                        >
                          <span className="pf-fs-13 font-medium">
                            暂不支持当前设备（{unsupported.length} 个）
                          </span>
                          <CaretDown
                            className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                              paidUnsupportedOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                        {paidUnsupportedOpen && (
                          <div className="pt-0.5">{unsupported.map(row => renderCard(row))}</div>
                        )}
                      </div>
                    )}

                    <div className="pt-2 pb-1 text-center">
                      <button
                        type="button"
                        onClick={() => setOrderClaimOpen(true)}
                        className="min-h-[44px] px-3 inline-flex items-center justify-center pf-fs-13 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
                      >
                        少了某件资源？输入订单号补领
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* 4.8 照片表盘：按当前设备列出可编辑 / 可安装的照片表盘 */}
          {currentStep === "photo_templates" && (() => {
            type PhotoTemplateState = "editable" | "reinstall" | "install" | "locked";
            interface PhotoTemplateItem {
              key: string;
              name: string;
              screen: [number, number];
              state: PhotoTemplateState;
              face?: MarketFace;
              dial?: InstalledDial;
              preview: string | null;
              ownedPaid?: PaidProduct;
              ownedVariant?: PaidVariant;
            }
            const stateRank: Record<PhotoTemplateState, number> = {
              editable: 0,
              reinstall: 1,
              install: 2,
              locked: 3
            };
            const fallbackScreen: [number, number] = marketScreen ?? [
              canvasScreen.width,
              canvasScreen.height
            ];
            const items: PhotoTemplateItem[] = [];
            const seenWatchfaceIds = new Set<string>();
            for (const face of marketFaces) {
              if (isMarketQuickApp(face) || isFirmwareBound(face)) continue;
              if ((face.source || "own") !== "own") continue;
              if (!(face.tags || []).some(t => t === "照片表盘" || t.includes("照片"))) continue;
              if ((!!face.block9Pro && marketNinePro) || marketBlockedForDevice(face)) continue;
              if (face.watchfaceId) seenWatchfaceIds.add(face.watchfaceId);
              const isPaid = isPaidMarketFace(face);
              const ownedPaid = findOwnedPaidForMarketFace(face, paidProducts);
              if (ownedPaid && paidFirmwareMatch(ownedPaid)) continue;
              const ownedVariant = ownedPaid
                ? ownedPaid.variants.find(
                    v =>
                      v.screen?.[0] === face.screen[0] &&
                      v.screen?.[1] === face.screen[1] &&
                      variantMatchesVendor(v, deviceVendor())
                  )
                : undefined;
              const unlocked = !isPaid || !!ownedPaid;
              const matchedDial = face.watchfaceId
                ? dials.find(d => d.id === face.watchfaceId)
                : undefined;
              const isInstalledOnWatch = !!matchedDial;
              const hasLocalArchive =
                !!matchedDial &&
                !luaIds.current[matchedDial.id] &&
                (!invoke || !!archivedIds.current[matchedDial.id]);
              const state: PhotoTemplateState =
                isInstalledOnWatch && hasLocalArchive
                  ? "editable"
                  : unlocked
                    ? isInstalledOnWatch
                      ? "reinstall"
                      : "install"
                    : "locked";
              items.push({
                key: `face:${face.id}`,
                name: face.name,
                screen: face.screen,
                state,
                face,
                dial: matchedDial,
                preview: face.coverUrl,
                ownedPaid,
                ownedVariant
              });
            }
            items.sort((a, b) => stateRank[a.state] - stateRank[b.state]);
            // 兜底：已装且有留档的自有照片表盘，即使不在集市里也排到最前面，保证一个不漏
            const extraItems: PhotoTemplateItem[] = [];
            for (const dial of dials) {
              if (!dial.isPhotoDial) continue;
              if (
                luaIds.current[dial.id] ||
                !archivedIds.current[dial.id] ||
                videoDialProjects[dial.id]
              ) continue;
              if (seenWatchfaceIds.has(dial.id)) continue;
              const face = marketFaces.find(f => f.watchfaceId === dial.id);
              extraItems.push({
                key: `dial:${dial.id}`,
                name: dial.name,
                screen: face?.screen ?? fallbackScreen,
                state: "editable",
                face,
                dial,
                preview: getManageDialPreview(dial)
              });
            }
            const list = [...extraItems, ...items];
            const openPhotoItem = (item: PhotoTemplateItem) => {
              if (item.state === "editable") {
                if (item.dial) handleOpenDialEdit(item.dial, "photo-templates");
                return;
              }
              if (item.state === "locked") {
                if (item.face) openMarketFace(item.face);
                return;
              }
              const face = item.face;
              if (!face) return;
              if (!isDeviceConnected) {
                showToast("请先连接设备", "info");
                openDeviceDrawer();
                return;
              }
              if (isPaidMarketFace(face) && !item.ownedVariant) {
                showToast("已购买，暂未适配当前设备", "error");
                return;
              }
              setPhotoInstallAsk({
                face,
                reinstall: item.state === "reinstall",
                ownedPaid: item.ownedPaid,
                ownedVariant: item.ownedVariant
              });
            };
            return (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)]">
                <div
                  ref={photoTemplatesScroll.ref}
                  onScroll={photoTemplatesScroll.onScroll}
                  data-rb="y"
                  data-rb-always="1"
                  className="flex-1 overflow-y-auto no-scrollbar subpage-top px-3.5 pb-10"
                >
                  {marketLoading && list.length === 0 ? (
                    <div className="min-h-[260px] flex items-center justify-center">
                      <CircleNotch className="w-6 h-6 text-[var(--pf-i-30)] animate-spin" />
                    </div>
                  ) : list.length === 0 ? (
                    <div className="min-h-[260px] flex flex-col items-center justify-center gap-4">
                      <p className="pf-fs-15 font-medium text-[var(--pf-i-40)]">
                        当前设备暂无可用照片表盘
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadMarket(false)}
                        className="h-[36px] px-4 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                      >
                        刷新
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-x-3 gap-y-5 pt-2 justify-items-center">
                      {list.map(item => {
                        const s = item.screen;
                        const frame = frameSizeFor(
                          {
                            width: s[0],
                            height: s[1],
                            radius: Math.round(Math.min(s[0], s[1]) * 0.13),
                            shape: "square"
                          },
                          104,
                          146
                        );
                        const imgScale = previewImageScale(s);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => openPhotoItem(item)}
                            className="w-full min-w-0 flex flex-col items-center text-center cursor-pointer active:scale-[0.97] transition-transform"
                          >
                            <div className="relative shrink-0">
                              <DialPreviewFrame screen={s} width={frame.w} height={frame.h}>
                                {item.preview ? (
                                  <img
                                    src={item.preview}
                                    alt={item.name}
                                    width={frame.w}
                                    height={frame.h}
                                    loading="lazy"
                                    decoding="async"
                                    style={
                                      imgScale > 1
                                        ? { transform: `scale(${imgScale})` }
                                        : undefined
                                    }
                                    className="w-full h-full block object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center">
                                    <Watch className="w-6 h-6 text-white/30" />
                                  </div>
                                )}
                              </DialPreviewFrame>
                              {item.state === "locked" && (
                                <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center">
                                  <LockSimple className="w-3.5 h-3.5" weight="bold" />
                                </span>
                              )}
                            </div>
                            <div className="mt-2 w-full pf-fs-12 font-semibold text-[var(--pf-ink)] truncate text-center">
                              {item.name}
                            </div>
                            {item.state === "editable" ? (
                              <span className="pf-fs-11 font-medium text-[var(--pf-ok)]">
                                已安装
                              </span>
                            ) : item.state === "reinstall" ? (
                              <span className="pf-fs-11 font-medium text-[var(--pf-primary)]">
                                需重装
                              </span>
                            ) : item.state === "install" ? (
                              <span className="pf-fs-11 font-medium text-[var(--pf-i-40)]">
                                未安装
                              </span>
                            ) : (
                              <span className="pf-fs-11 font-medium text-[var(--pf-i-45)]">
                                {item.face ? marketPriceLabel(item.face, memberTier) : "付费"}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}


    </>
  );
}
