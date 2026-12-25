import { PhotoWorks } from "./PhotoTrialPage"
import { motionList, useListEntry } from "../hooks/listMotion"
import React from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewImageScale } from "../DialPreviewFrame";
import { isFirmwareBound, isMarketQuickApp, isPaidMarketFace, resourceCreator } from "../app/firmwareResources";
import { invoke, type MarketFace } from "../tauri";
import { Check, Watch, CircleNotch, ArrowsClockwise, CaretDown, Copy, Package } from "@phosphor-icons/react";
import type { PaidVariant, PaidProduct, InstalledDial } from "../app/types";
import { LEGAL_BASE, PREVIEW_MAX_H } from "../app/constants";
import { PfButton, PfButtonGroup, PfIconButton, PfTextButton } from "../components/Button";
import { EmptyState, LoadingState, LoadError, PreviewGrid, Reveal } from "../components/PageElements";
import { resourcePurposeLabels, type ResourcePurpose } from "../app/resourceProfile";
import { paidPurpose, isAlbumFace, findOwnedPaidForMarketFace } from "../app/marketUtils";
import { evaluatePurePluginCompatibility, isPurePluginDeliveryProduct } from "../plugin";
import { HistoryPreview } from "../components/ResourceHistory";
import { useAppCtx } from "../app/AppContext";

export function PaidAndPhotoPages() {
  const [paidFilter, setPaidFilter] = React.useState<"all" | ResourcePurpose>("all");
  const {
    currentStep,
    isDeviceConnected,
    xiaomiDeviceInfo,
    selectedDevice,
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
    paidChecking, openOrderActivation,
    installPreparing,
    marketFaces,
    marketApps,
    marketLoading,
    marketError,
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
    requestOrderClaim,
    copyPaidOauthUrl,
    restartPaidOauth,
    checkPaidAuthorization,
    retryPaidMode,
    handlePaidPrimary,
    loadPaidList,
    loadMarket,
    openMarketFace,
    openResourceHistory,
    openPhotoTrial,
    deviceVendor,
    variantMatchesVendor,
    paidResources,
    paidFirmwareMatch,
    findMarketFaceForPaid,
    runPaidInstall,
    paidBindForTemplate,
    paidAwaiting,
  } = useAppCtx();
  useListEntry(paidDialsScroll.ref, currentStep === "paid_dials" ? paidFilter : null);

  return (
    <>
          {/* 4. 绑定爱发电（付费表盘入口） */}
          {currentStep === "paid_bind" && (
            <div className="flex-1 flex flex-col justify-between pf-gutter pb-8 overflow-y-auto subpage-top">
              <div>
              </div>

              <div className="my-auto flex flex-col items-center text-center py-6 [overflow-wrap:anywhere]">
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
                    <p className="pf-note mt-1.5 max-w-full pf-scroll-name no-scrollbar">
                      爱发电账号{paidAfdianName ? `（${paidAfdianName}）` : ""}
                    </p>
                    {paidAfdianId && (
                      <p className="pf-meta mt-1.5 break-all max-w-[280px]">
                        ID {paidAfdianId}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight">
                      {paidBindForTemplate ? "绑定爱发电解锁" : "选择激活方式"}
                    </h2>
                    {/* 等待授权期间这段就是状态说明：别把解释塞到按钮下面，
                        那里只留操作，底部才不至于两行灰字贴在一起。 */}
                    <p className="pf-note mt-1.5 max-w-[260px]">
                      {paidBindForTemplate
                        ? "绑定后即可同步你的已购模板权限"
                        : paidOauthUrl
                          ? "完成授权后，返回盘坊检查结果"
                          : paidBound
                            ? "绑定后，已激活的资源会合并到账号"
                            : "登录购买时使用的爱发电账号，自动同步已购资源，换机后也能同步。"}
                    </p>
                  </>
                )}

                {paidError && (
                  <p className="pf-fs-14 text-[var(--pf-danger)] font-medium mt-4 [overflow-wrap:anywhere]">{paidError}</p>
                )}
              </div>

              <div>
                {/* 等待授权时主按钮改成「我已授权，立即检查」：只查当前会话，不作废旧授权；
                    重新发起降到最下面一行文字按钮，需要时才用。 */}
                <PfButton size="lg" fullWidth
                  disabled={paidAwaiting ? paidChecking : !paidAfdianBound && paidBusy}
                  onClick={paidAfdianBound ? goToList : paidAwaiting ? checkPaidAuthorization
                    : paidMode === "none" ? retryPaidMode : handlePaidPrimary}>
                  {paidAwaiting ? (
                    <>
                      {paidChecking && <CircleNotch className="w-[18px] h-[18px] animate-spin" />}
                      {paidChecking ? "检查中" : "我已授权，立即检查"}
                    </>
                  ) : paidBusy ? (
                    paidMode === "oauth" ? "待授权" : "绑定中"
                  ) : paidAfdianBound ? (
                    "查看已购资源"
                  ) : paidMode === "none" ? (
                    "重试爱发电登录"
                  ) : paidMode !== "dev" ? (
                    "登录爱发电账号"
                  ) : (
                    "绑定爱发电账号"
                  )}
                </PfButton>
                <div className="mt-1.5 text-center">
                  <button
                    type="button"
                    disabled={paidChecking || (paidBusy && !paidOauthUrl)}
                    onClick={requestOrderClaim}
                    className="pf-press inline-flex min-h-10 items-center justify-center px-3 pf-fs-13 font-medium text-[var(--pf-muted)] hover:text-[var(--pf-i-75)] active:opacity-60 disabled:opacity-40 cursor-pointer"
                  >
                    用订单号激活
                  </button>
                </div>
                {paidAwaiting && (
                  <details className="mt-3 text-center">
                    <summary className="py-3 pf-fs-14 text-[var(--pf-primary)] cursor-pointer">授权遇到问题？</summary>
                    <p className="pf-note mb-3">复制链接到浏览器中打开，或重新授权。</p>
                    <PfButtonGroup columns={2}>
                      <PfButton variant="secondary" aria-label="复制授权链接" onClick={() => void copyPaidOauthUrl()}>
                        {paidOauthCopied ? <Check /> : <Copy />}{paidOauthCopied ? "已复制" : "复制"}
                      </PfButton>
                      <PfButton aria-label="重新授权" variant="secondary" onClick={restartPaidOauth}>重新授权</PfButton>
                    </PfButtonGroup>
                  </details>
                )}
                <p className="pf-meta text-center mt-4 leading-snug">
                  授权、售后与退款规则见
                  <a
                    href={`${LEGAL_BASE}/terms#orders`}
                    target="_blank" rel="noopener noreferrer"
                    onClick={(e) => openLink(e, e.currentTarget.href)}
                    className="text-[var(--pf-primary)] font-medium cursor-pointer"
                  >
                    《用户协议》
                  </a>
                </p>
              </div>
            </div>
          )}

          {/* 4.5 我的资源（已购资源列表） */}
          {currentStep === "paid_dials" && (
            <div ref={paidDialsScroll.ref} onScroll={paidDialsScroll.onScroll} data-rb="y" data-rb-always="1"
              className="flex-1 min-h-0 flex flex-col overflow-y-auto no-scrollbar pf-gutter pb-6 subpage-top">
              <div className="shrink-0 mb-4 rounded-[20px] bg-[var(--pf-card)] pf-card-border px-3 py-2">
                <div className="flex items-center gap-2">
                  <button type="button" className="flex min-w-0 min-h-11 flex-1 items-center gap-2 text-left cursor-pointer"
                    aria-label={paidAfdianBound ? `切换账号，当前为${paidAfdianName || "爱发电账号"}` : "绑定爱发电"}
                    onClick={() => paidAfdianBound ? setPaidAccountConfirm("switch") : goPaidBindPage(true)}>
                    <img src={afdianIcon} alt="" className="size-6 rounded-lg shrink-0" />
                    <span className="min-w-0 pf-fs-14 font-semibold truncate">
                      {paidAfdianBound ? paidAfdianName || "已绑定爱发电" : paidBound ? "临时账号" : "未绑定爱发电"}
                    </span>
                    {paidAfdianBound ? <CaretDown className="size-4 shrink-0 text-[var(--pf-muted)]" /> :
                      <span className="ml-auto shrink-0 pf-fs-14 text-[var(--pf-primary)]">绑定</span>}
                  </button>
                  {paidLoaded && !paidError && paidProducts.length > 0 && (
                    <PfIconButton aria-label="刷新资源" onClick={() => void loadPaidList()}>
                      <ArrowsClockwise className="size-5" />
                    </PfIconButton>
                  )}
                </div>
                {paidBound && !paidAfdianBound && (
                  <p className="pf-note px-1 pb-2">绑定后可换机同步。未绑定时卸载，需联系技术支持恢复资源。</p>
                )}
              </div>
              {paidError ? (
                <EmptyState title="同步失败">
                  <p role="alert" className="pf-note mb-4 [overflow-wrap:anywhere]">{paidError}</p>
                  <PfButton aria-label="重新同步" fullWidth size="lg" onClick={() => void loadPaidList()}>重试</PfButton>
                </EmptyState>
              ) : !paidLoaded ? (
                <LoadingState label="正在同步资源…" centered />
              ) : paidProducts.length === 0 ? (
                <EmptyState title="暂未找到已购资源" note={paidAfdianBound
                  ? "请确认当前绑定的是购买时使用的爱发电账号，刚购买的资源可稍后再同步。"
                  : "请先绑定购买时使用的爱发电账号，自动同步已购资源。"}
                  icon={<Package className="size-10" weight="duotone" />}>
                  {paidAfdianBound ? (
                    <PfButton fullWidth size="lg" onClick={() => void loadPaidList()}>重新同步资源</PfButton>
                  ) : (
                    <PfButton fullWidth size="lg" onClick={() => goPaidBindPage(true)}>登录爱发电账号</PfButton>
                  )}
                  <div className="mt-1.5 text-center">
                    <button
                      type="button"
                      onClick={requestOrderClaim}
                      className="pf-press inline-flex min-h-10 items-center justify-center px-3 pf-fs-13 font-medium text-[var(--pf-muted)] hover:text-[var(--pf-i-75)] active:opacity-60 cursor-pointer"
                    >
                      用订单号激活
                    </button>
                  </div>
                  <div className="mt-1 flex items-center justify-center gap-3">
                    {paidAfdianBound && (
                      <PfTextButton onClick={() => setPaidAccountConfirm("switch")}>切换爱发电账号</PfTextButton>
                    )}
                    <PfTextButton aria-label="去集市看看" onClick={openMarketTab}>去集市看看</PfTextButton>
                  </div>
                </EmptyState>
              ) : null}
              {!paidError && paidLoaded && paidProducts.length > 0 && (() => {
                /** 只有「已连接且认得出屏幕」时才谈适配：没连设备就把已购资源全部正常列出 */
                const linkedScreen = isDeviceConnected && !!paidScreen;
                const catalogue = paidResources.rows.map(row => ({ ...row, purpose: paidPurpose(row.p, row.v) }));
                const isVivo = deviceVendor() === "vivo";
                const categories: ("all" | ResourcePurpose)[] = isVivo
                  ? ["all", "watchface", "app"]
                  : ["all", "watchface", "app", "extension", "resource_pack"];
                const filters = categories.filter(key => key === "all" || catalogue.some(row => row.purpose === key));
                const selected = filters.includes(paidFilter) ? paidFilter : "all";
                const appUpdates = new Map(marketApps.filter(a => a.paidProductId && a.latestChangelog)
                  .map(a => [a.paidProductId, a.latestChangelog]));
                const rows = catalogue.filter(row => selected === "all" || row.purpose === selected).map(row => {
                  const { p, v } = row;
                  const purePlugin = isPurePluginDeliveryProduct(p);
                  const pureCompat = purePlugin
                    ? evaluatePurePluginCompatibility(p.ext, {
                        isDeviceConnected,
                        vendor: deviceVendor(),
                        xiaomiDeviceInfo,
                        xiaomiSavedModel: selectedDevice?.model,
                      })
                    : null;
                  return {
                    ...row,
                    purePlugin,
                    pureCompatible: pureCompat ? pureCompat.compatible : false,
                    face: findMarketFaceForPaid(p, v),
                    firmwareReason: purePlugin ? pureCompat?.reason : row.firmwareReason,
                  };
                });
                /** 当前可用：可更新的排最前，其次是未安装 / 已是最新 */
                const supported = rows
                  .filter(r =>
                    r.purePlugin
                      ? (!isDeviceConnected || r.pureCompatible)
                      : (!linkedScreen || !!r.v || !!r.firmwareReason),
                  )
                  .sort((a, b) => Number(b.hasUpdate) - Number(a.hasUpdate));
                const unsupported = rows.filter(r =>
                  r.purePlugin
                    ? (isDeviceConnected && !r.pureCompatible)
                    : (linkedScreen && !r.v && !r.firmwareReason),
                );
                const renderCard = (row: (typeof rows)[number]) => {
                  const { p, v, purePlugin, pureCompatible, face, firmwareReason, hasUpdate, purpose } = row;
                  const isAppVisual = purpose !== "watchface";
                  const creator = (v && resourceCreator(v)) || resourceCreator(p);
                  const fallback = p.variants.find(variant => variant.screen?.[0] && variant.screen?.[1]);
                  const variantCover = v?.coverUrl || v?.cover_url;
                  const cover = (creator && variantCover) || face?.coverUrl || variantCover ||
                    p.coverUrl || p.cover_url || (!v && (fallback?.coverUrl || fallback?.cover_url));
                  const [width, height] = face?.screen ?? v?.screen ?? fallback?.screen ?? [];
                  const screen: [number, number] | null = width && height ? [width, height] : null;
                  const ratio = screen ? Math.min(56 / screen[0], 72 / screen[1]) : 1;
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
                  const preparing = installPreparing === p.product_id;
                  const latest = p.latestChangelog ?? face?.latestChangelog ?? appUpdates.get(p.product_id);
                  const status = firmwareReason || (!isDeviceConnected
                    ? (resourcePurposeLabels[purpose])
                    : !v
                      ? purePlugin
                        ? "通过插件安装"
                        : paidScreen ? "暂不支持当前设备" : "暂时无法识别当前设备"
                    : hasUpdate ? "可更新" + (versionText ? "　" + versionText : "")
                    : v.installed ? (purpose === "resource_pack" ? "已导入" : "已安装") : versionText || "可安装");
                  const action = hasUpdate ? "更新" : purpose === "resource_pack" ? (v?.installed ? "重新导入" : "导入") : v?.installed ? "重新安装" : "安装";
                  return (
                    <div key={p.product_id} className="relative mb-3 flex flex-wrap items-center gap-x-3 max-[359px]:gap-x-2 rounded-[20px] bg-[var(--pf-card)] pf-card-border p-3">
                      <div className="flex w-14 shrink-0 items-center justify-center">
                        {cover && purpose === "resource_pack" ? (
                          <img src={cover} alt="" className="w-14 h-14 object-contain" />
                        ) : cover && isAppVisual ? (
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
                            {isAppVisual ? <Package className="w-6 h-6" /> : <Watch className="w-6 h-6" />}
                          </div>
                        )}
                      </div>

                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        {face ? (
                          <button type="button" disabled={preparing} onClick={() => openMarketFace(face)}
                            className="text-left pf-fs-16 font-semibold leading-snug cursor-pointer after:absolute after:inset-0 after:rounded-[20px]">
                            <span className="relative z-[1] block pf-scroll-name no-scrollbar">{p.name}</span>
                          </button>
                        ) : <h3 className="pf-fs-16 font-semibold leading-snug pf-scroll-name no-scrollbar">{p.name}</h3>}
                        <p className="pf-meta [overflow-wrap:anywhere]">{status || "可安装"}</p>
                      </div>
                      {isDeviceConnected && !firmwareReason && (v || (purePlugin && pureCompatible)) && (
                        <PfButton size="xs" className="z-10"
                          variant={hasUpdate ? "update" : v?.installed ? "secondary" : "primary"}
                          disabled={preparing} aria-label={`${preparing ? "准备中" : action}${p.name}`}
                          onClick={() => runPaidInstall(p, v)}>
                          {preparing ? <CircleNotch className="size-4 animate-spin" /> : action}
                        </PfButton>
                      )}
                      {!face && latest && (
                        <HistoryPreview compact latest={latest}
                          onOpen={() => openResourceHistory("products", p.product_id, p.name)} />
                      )}
                    </div>
                  );
                };

                return (
                  <div className="pb-4">
                    {!isDeviceConnected && (
                      <div className="flex items-center justify-between gap-2 mb-4">
                        <p className="pf-note">连接设备后即可安装</p>
                        <PfButton aria-label="连接设备" size="sm" className="shrink-0" onClick={openDeviceDrawer}>连接</PfButton>
                      </div>
                    )}
                    {filters.length > 2 && (
                      <div aria-label="已购资源分类" role="group" style={{ gridTemplateColumns: filters.map(key => key === "resource_pack" ? "1.4fr" : "1fr").join(" ") }} className="pf-segments mb-3 grid gap-1 rounded-full border border-[var(--pf-control-bd)] bg-[var(--pf-seg-bg)] p-1">
                        {filters.map(filter => (
                          <button key={filter} type="button" aria-pressed={selected === filter} onClick={() => setPaidFilter(filter)}
                            className={`rounded-full min-h-9 py-1.5 pf-fs-14 font-medium transition-colors cursor-pointer ${selected === filter ? "bg-[var(--pf-card)] text-[var(--pf-ink)]" : "text-[var(--pf-i-60)]"}`}>
                            <span className="relative">
                              {filter === "all" ? "全部" : resourcePurposeLabels[filter]}
                              {catalogue.some(item => item.hasUpdate && (filter === "all" || item.purpose === filter)) && (
                                <span className="absolute -right-2 top-0 size-1.5 rounded-full bg-[var(--pf-amber-solid)]">
                                  <span className="sr-only">有可更新资源</span>
                                </span>
                              )}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {rows.length === 0 && (
                      <p className="py-6 text-center pf-fs-13 text-[var(--pf-muted)]">
                        暂无已购资源
                      </p>
                    )}
                    <div key={selected} data-tab-list="" ref={motionList}>{supported.map(row => renderCard(row))}</div>

                    {unsupported.length > 0 && (
                      <div className="mt-1">
                        <button
                          type="button"
                          aria-expanded={paidUnsupportedOpen}
                          onClick={() => setPaidUnsupportedOpen(open => !open)}
                          className="w-full flex items-center justify-between gap-2 px-1 py-2.5 cursor-pointer text-[var(--pf-muted)] hover:text-[var(--pf-i-60)] transition-colors"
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
                        <Reveal open={paidUnsupportedOpen}>
                          <div data-tab-list={paidUnsupportedOpen ? "" : undefined} className="pt-0.5">{unsupported.map(row => renderCard(row))}</div>
                        </Reveal>
                      </div>
                    )}

                    <div className="pt-1 text-center">
                      <p className="pf-note">找不到其他已购资源？</p>
                      <button
                        type="button"
                        onClick={requestOrderClaim}
                        className="pf-press inline-flex min-h-10 items-center justify-center px-3 pf-fs-13 font-medium text-[var(--pf-muted)] hover:text-[var(--pf-i-75)] active:opacity-60 cursor-pointer"
                      >
                        用订单号激活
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
              if (!isAlbumFace(face)) continue;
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
              if (item.state === "locked" || (!isDeviceConnected && item.face)) {
                if (item.face) openPhotoTrial(item.face);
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
                  className="flex-1 overflow-y-auto no-scrollbar subpage-top pf-gutter pb-10"
                >
                  {marketLoading && list.length === 0 ? (
                    <LoadingState label="正在加载…" />
                  ) : marketError && list.length === 0 ? (
                    <LoadError message={marketError} onRetry={() => void loadMarket(false)} />
                  ) : list.length === 0 ? (
                    <div className="min-h-full flex flex-col">
                      <EmptyState title="暂无相册表盘">
                        <PfButton size="sm" variant="secondary" onClick={() => void loadMarket(false)}>刷新</PfButton>
                      </EmptyState>
                    </div>
                  ) : (
                    <PreviewGrid columns={3} maxWidth={PREVIEW_MAX_H}>
                      {cellWidth => list.map(item => {
                        const s = item.screen;
                        const naturalW = Math.max(1, Math.round((s[0] * PREVIEW_MAX_H) / s[1]));
                        const previewW = Math.min(naturalW, cellWidth);
                        const previewH = Math.max(1, Math.round((previewW * s[1]) / s[0]));
                        const imgScale = previewImageScale(s);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => openPhotoItem(item)}
                            className="w-full min-w-0 flex flex-col items-center text-center cursor-pointer pf-press"
                          >
                            <div className="relative shrink-0">
                              <DialPreviewFrame screen={s} width={previewW} height={previewH}>
                                {item.preview ? (
                                  <img
                                    src={item.preview}
                                    alt={item.name}
                                    width={previewW}
                                    height={previewH}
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
                            </div>
                            <div className="mt-2 w-full pf-fs-13 font-semibold text-[var(--pf-ink)] leading-snug truncate text-center">
                              {item.name}
                            </div>
                            {item.state === "editable" ? (
                              <span className="pf-fs-12 font-medium text-[var(--pf-ok)]">
                                已安装
                              </span>
                            ) : item.state === "reinstall" ? (
                              <span className="pf-fs-12 font-medium text-[var(--pf-primary)]">
                                需重新安装
                              </span>
                            ) : item.state === "install" ? (
                              <span className={`pf-fs-12 font-medium ${isDeviceConnected ? "text-[var(--pf-muted)]" : "text-[var(--pf-primary)]"}`}>
                                {isDeviceConnected ? "未安装" : "选图试看"}
                              </span>
                            ) : (
                              <span className="pf-fs-12 font-medium text-[var(--pf-primary)]">
                                选图试看
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </PreviewGrid>
                  )}
                  <PhotoWorks />
                </div>
              </div>
            );
          })()}


    </>
  );
}
