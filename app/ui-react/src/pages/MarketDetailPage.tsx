import { isMarketQuickAppInstalled } from "../app/marketUtils";
import React from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewImageScale } from "../DialPreviewFrame";
import {
  describeCanopusFirmwareStatus,
  isCanopusModule,
  isFirmwareBound,
  isMarketQuickApp,
  isPaidMarketFace,
  resourcePackage,
} from "../app/firmwareResources";
import { normalizeResourcePluginExt } from "../plugin";
import { isValidWatchfaceId, formatBytes } from "../tauri";
import { PfButton, PfSwitch } from "../components";
import { QuickAppGallery } from "../components/QuickAppGallery";
import MarketCollection from "../components/MarketCollection";
import {
  MarketShowcase,
  useMarketShowcase,
} from "../components/MarketShowcase";
import { PF_LARGE_ACTION_CLASS } from "../components/Button";
import { Watch, ArrowsClockwise, Info, FileText, Stack, VideoCamera, Images, CaretRight, Cpu, Plug, Package } from "@phosphor-icons/react";
import { deviceCodeLabel } from "../app/constants";
import { isAlbumFace, marketAuthorName, marketInstallState, visibleMarketTags } from "../app/marketUtils";
import { BoundedScroll } from "../components/PageElements";
import { useAppCtx } from "../app/AppContext";

function DetailCover({ src, fallback, scale }: { src?: string; fallback?: string; scale: number }) {
  const [useFallback, setUseFallback] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const activeSrc = useFallback ? fallback : src;
  if (!activeSrc || failed) {
    return <div role="img" aria-label="暂无预览" className="grid h-full place-items-center text-white/50">
      <Watch className="size-6" />
    </div>;
  }
  return <img src={activeSrc} alt="" onError={() => {
    if (!useFallback && fallback && fallback !== src) setUseFallback(true);
    else setFailed(true);
  }}
    style={scale > 1 ? { transform: `scale(${scale})` } : undefined}
    className="w-full h-full block object-cover" />;
}

export function MarketDetailPage() {
  const ctx = useAppCtx();
  const [localRiskAccepted, setLocalRiskAccepted] = React.useState(false);
  const [detailScrolling, setDetailScrolling] = React.useState(false);
  const scrollResumeTimerRef = React.useRef<number | null>(null);
  const {
    currentStep,
    selectedDevice,
    paidBound,
    marketDetail,
    marketNinePro,
    marketDeviceCode,
    setMarketOwnedAsk,
    marketOwnedRefreshing,
    uninstallingId,
    uninstallingQuickAppPkg,
    dials,
    isDeviceConnected,
    pendingLocal,
    localAutoSwitch,
    setLocalAutoSwitch,
    rewriteIdOn,
    setRewriteIdOn,
    rewriteId,
    setRewriteId,
    deviceIdList,
    deviceIdFailed,
    marketDetailScroll,
    resetStackTo,
    connected,
    appVersion,
    openMarketPurchase,
    refreshMarketOwned,
    requestMarketPreview,
    startMarketInstall,
    findInstalledDialForMarketFace,
    isDialEditableOnDevice,
    handleOpenDialEdit,
    handleSetCurrentDial,
    deviceVendor,
    runPaidInstall,
    nextFreeRandomId,
    confirmLocalInstall,
    showToast,
  } = ctx;
  React.useEffect(() => {
    setLocalRiskAccepted(false);
  }, [pendingLocal]);

  const activeShowcaseUrl =
    currentStep === "market_detail" &&
    marketDetail &&
    !isMarketQuickApp(marketDetail) &&
    !isFirmwareBound(marketDetail) &&
    isPaidMarketFace(marketDetail)
      ? marketDetail.showcaseUrl
      : null;
  const showcaseManifest = useMarketShowcase(activeShowcaseUrl);
  const ShowcaseView = showcaseManifest?.collection ? MarketCollection : MarketShowcase;

  React.useEffect(() => {
    setDetailScrolling(false);
    if (scrollResumeTimerRef.current) {
      window.clearTimeout(scrollResumeTimerRef.current);
      scrollResumeTimerRef.current = null;
    }
  }, [marketDetail?.id, marketDetail?.variantId]);

  const handleDetailScroll = React.useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      marketDetailScroll.onScroll(e);
      if (!activeShowcaseUrl) return;
      setDetailScrolling(prev => (prev ? prev : true));
      if (scrollResumeTimerRef.current) {
        window.clearTimeout(scrollResumeTimerRef.current);
      }
      scrollResumeTimerRef.current = window.setTimeout(() => {
        scrollResumeTimerRef.current = null;
        setDetailScrolling(false);
      }, 180);
    },
    [marketDetailScroll, activeShowcaseUrl]
  );

  return (
    <>
          {/* 4.85 集市表盘详情：预览 → 名称/标签/简介 → 底部安装（已购的付费表盘也能直接装） */}
          {currentStep === "market_detail" && marketDetail && (() => {
            const face = marketDetail;
            const isRpkApp = isMarketQuickApp(face) && !isFirmwareBound(face);
            const isNativeApp = isFirmwareBound(face);
            const isAppVisual = isRpkApp || isNativeApp;
            const isPaid = isPaidMarketFace(face);
            const buyUrl = (face.buyUrl || "").trim();
            const tags = visibleMarketTags(face).filter(tag => isAppVisual || tag.trim() !== "付费");
            const {
              ownedPaid,
              ownedVariant,
              isPurePluginPaid,
              marketFirmware,
              firmwareReason,
              compatible,
              blockedHere,
              isCanopus,
            } = marketInstallState(face, ctx);
            const normalizedExt = normalizeResourcePluginExt(face.ext ?? ownedPaid?.ext);
            const canopusStatus = isCanopus || isCanopusModule(face)
              ? describeCanopusFirmwareStatus(
                  face,
                  ownedPaid ? ownedPaid.variants : [face],
                  ctx.xiaomiDeviceInfo,
                  isDeviceConnected,
                  deviceVendor(),
                  selectedDevice.model,
                )
              : null;
            const creatorActions = [];
            if (!isAppVisual && !blockedHere && !firmwareReason && (compatible || !isDeviceConnected)) {
              if (deviceVendor() !== "vivo") {
                if (face.supportsDepth || ownedPaid?.supports_depth) creatorActions.push({
                  Icon: Stack, name: "景深效果", label: "用照片试做景深",
                  description: "用照片制作景深效果",
                  select: () => ctx.openDepthFlow({ openTemplates: true }),
                });
                const templateId = face.videoTemplateId || ownedPaid?.video_template_id;
                if (templateId) creatorActions.push({
                  Icon: VideoCamera, name: "视频动态", label: "用视频试做",
                  description: "用视频或动图制作表盘",
                  select: () => ctx.openVideoFlow({ templateId }),
                });
              }
              if (isAlbumFace(face)) creatorActions.push({
                Icon: Images, name: "相册换图", label: "选张照片试看",
                description: "选一张照片预览表盘",
                select: () => ctx.openPhotoTrial(face),
              });
            }
            const creatorTitle = !isPaid || ownedPaid ? "快捷制作" : "免费试做";
            const canInstall = !!ownedPaid && (!!ownedVariant || isPurePluginPaid);
            const canPreview = isPaid && !ownedPaid && !isRpkApp && !isNativeApp && !marketFirmware && !blockedHere && compatible &&
              deviceVendor() === "xiaomi" && !!face.previewPackages?.length;
            const pkg = isRpkApp
              ? ((isPaid && ownedPaid && ownedVariant
                  ? (resourcePackage(ownedVariant) ?? resourcePackage(ownedPaid))
                  : null) ?? resourcePackage(face))
              : null;
            const installedDial = !isRpkApp ? findInstalledDialForMarketFace(face, ownedPaid, ownedVariant) : null;
            const hasKnownDialId = !!(face.watchfaceId || "").trim() ||
              !!(ownedVariant?.packages ?? []).some(p => (p.watchface_id || "").trim());
            const isNativeLiveKnown = isNativeApp && isDeviceConnected && dials.length > 0 && hasKnownDialId;
            const isInstalled = isRpkApp
              ? isMarketQuickAppInstalled(pkg, !!(face.installed || ownedVariant?.installed), ctx)
              : isNativeLiveKnown
                ? !!installedDial
                : !!(installedDial || face.installed || ownedVariant?.installed);
            const showUpdate = isInstalled && (face.has_update || !!ownedVariant?.has_update);
            const previewH = 200;
            const previewW = Math.max(
              1,
              Math.round((face.screen[0] * previewH) / face.screen[1])
            );
            const detailScale = previewImageScale(face.screen);
            const authorName = marketAuthorName(face);
            // 历史数据里简介里有「表盘作者为…」整行：统一去掉，作者只在名称下面展示
            const descriptionText = (authorName
              ? (face.description || "").replace(/^[ \t]*(?:表盘|应用)?作者(?:为|：|:)[^\n]*$/gm, "")
              : face.description || "")
              .replace(/\n{3,}/g, "\n\n")
              .trim();
            return (
              <div className="relative flex-1 min-h-0 flex flex-col bg-[var(--pf-page)] overflow-hidden">
                {/* 详情页滚动：走与一级页面同一套 JS 回弹（useRubberBand）。
                    data-rb-soft 只关「滑行触边回弹」（短页一滑就到底，那一下最突兀），
                    拖动到边界的阻尼和松手回弹完整保留。
                    overscroll 关掉 WebView 自己的效果，避免与 JS 回弹叠加。 */}
                <BoundedScroll
                  ref={marketDetailScroll.ref}
                  onScroll={handleDetailScroll}
                  data-rb-always="1"
                  data-rb-soft="1"
                  className="flex-1 no-scrollbar pf-gutter subpage-top pb-6 [overflow-wrap:anywhere]"
                  style={{ overscrollBehaviorY: "contain" }}
                >
                  {/* 预览：付费表盘有动态展柜时走统一动态展柜；manifest 加载前先按展柜等高占位防跳动 */}
                  {!isAppVisual && showcaseManifest ? (
                    <div className="-mx-4 pt-1 pb-4">
                      <ShowcaseView
                        key={`${face.id}-${face.variantId}`}
                        manifest={showcaseManifest}
                        scrollPaused={detailScrolling}
                      />
                    </div>
                  ) : (
                    <div className={`flex items-center justify-center ${!isAppVisual && activeShowcaseUrl ? "min-h-[256px] pt-1 pb-4" : "pt-5 pb-7"}`}>
                      {isAppVisual ? (
                        <AppIconFrame src={face.coverUrl} size={112} />
                      ) : (
                        <DialPreviewFrame
                          screen={face.screen}
                          width={previewW}
                          height={previewH}
                        >
                          {(() => {
                            let posterSrc = face.coverUrl;
                            if (activeShowcaseUrl) {
                              try {
                                const u = new URL("cover.webp", activeShowcaseUrl);
                                u.search = new URL(activeShowcaseUrl).search;
                                posterSrc = u.href;
                              } catch { /* 无效 URL 时回退普通封面 */ }
                            }
                            return (
                              <DetailCover
                                key={`${posterSrc}|${face.coverUrl}`}
                                src={posterSrc}
                                fallback={face.coverUrl}
                                scale={detailScale}
                              />
                            );
                          })()}
                        </DialPreviewFrame>
                      )}
                    </div>
                  )}

                  <h1 className="pf-fs-24 font-bold text-[var(--pf-ink)] tracking-tight leading-tight text-center">
                    {face.name}
                  </h1>

                  {(authorName || showUpdate) && (
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
                      {authorName && <span className="pf-note min-w-0">作者：{authorName}</span>}
                      {showUpdate && (
                        <span className="pf-fs-14 text-[var(--pf-amber)]">可更新</span>
                      )}
                    </div>
                  )}

                  {(() => {
                    const chips = !isAppVisual && showcaseManifest?.featureChips?.length
                      ? showcaseManifest.featureChips
                      : [];
                    const chipLabels = new Set(chips.map(c => c.label));
                    const extraTags = tags.filter(t => !chipLabels.has(t));
                    if (chips.length === 0 && extraTags.length === 0) return null;
                    return (
                      <div className="flex flex-wrap justify-center gap-2 mt-4">
                        {chips.map(chip => (
                          <span
                            key={`${chip.paneId}-${chip.label}`}
                            className="min-h-7 py-1 px-3 max-w-full rounded-full bg-[var(--pf-bg-5)] pf-fs-12 font-medium text-[var(--pf-muted)] flex items-center"
                          >
                            {chip.label}
                          </span>
                        ))}
                        {extraTags.map(tag => (
                          <span
                            key={tag}
                            className="min-h-7 py-1 px-3 max-w-full rounded-full bg-[var(--pf-bg-5)] pf-fs-12 font-medium text-[var(--pf-muted)] flex items-center"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    );
                  })()}

                  {canopusStatus?.isCanopus && (
                    <section className="mt-4 rounded-3xl bg-[var(--pf-card)] pf-card-border p-3.5 flex items-start gap-3">
                      <span
                        className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                          canopusStatus.status === "matched"
                            ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
                            : canopusStatus.status === "disconnected"
                              ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                              : "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]"
                        }`}
                      >
                        <Cpu weight="fill" className="size-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="pf-fs-14 font-semibold text-[var(--pf-ink)]">
                            Canopus 原生模块
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full pf-fs-11 font-semibold ${
                              canopusStatus.status === "matched"
                                ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
                                : canopusStatus.status === "disconnected"
                                  ? "bg-[var(--pf-bg-6)] text-[var(--pf-muted)]"
                                  : "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]"
                            }`}
                          >
                            {canopusStatus.badgeLabel}
                          </span>
                        </div>
                        {canopusStatus.detail && (
                          <p className="mt-1 pf-fs-12 text-[var(--pf-muted)] leading-relaxed">
                            {canopusStatus.detail}
                          </p>
                        )}
                      </div>
                    </section>
                  )}

                  {(normalizedExt.pluginInstall || normalizedExt.bundledResources.length > 0) && (
                    <section className="mt-3 rounded-3xl bg-[var(--pf-card)] pf-card-border p-3.5 flex flex-col gap-2">
                      {normalizedExt.pluginInstall && (
                        <div className="flex items-center gap-2 pf-fs-12 text-[var(--pf-i-80)]">
                          <Plug weight="fill" className="size-4 text-[var(--pf-primary)] shrink-0" />
                          <span>
                            {normalizedExt.pluginInstall.deliveryMode === "companion"
                              ? `两段式交付：底座安装后由插件「${normalizedExt.pluginInstall.pluginName}」下发数据`
                              : normalizedExt.pluginInstall.deliveryMode === "plugin_authorized"
                                ? `由插件「${normalizedExt.pluginInstall.pluginName}」接管授权并安装`
                                : `由插件「${normalizedExt.pluginInstall.pluginName}」动态生成并安装`}
                          </span>
                        </div>
                      )}
                      {normalizedExt.bundledResources.length > 0 && (
                        <div className="flex items-center gap-2 pf-fs-12 text-[var(--pf-muted)]">
                          <Package weight="fill" className="size-4 text-[var(--pf-amber)] shrink-0" />
                          <span>
                            含 {normalizedExt.bundledResources.length} 项捆绑依赖（点击安装时按序编排）
                          </span>
                        </div>
                      )}
                    </section>
                  )}

                  {isAppVisual && (
                    <QuickAppGallery items={face.gallery} appName={face.name} />
                  )}

                  {creatorActions.length === 1 && (() => {
                    const { Icon, label, description, select } = creatorActions[0];
                    return (
                      <button type="button" aria-label={label} onClick={select}
                        className="mt-5 flex w-full cursor-pointer items-center gap-3 rounded-3xl bg-[var(--pf-card)] p-3.5 text-left pf-card-border pf-press-card focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]">
                        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
                          <Icon aria-hidden="true" className="size-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block pf-fs-15 font-semibold text-[var(--pf-ink)]">{creatorTitle}</span>
                          <span className="mt-0.5 block pf-fs-12 text-[var(--pf-muted)]">{description}</span>
                        </span>
                        <CaretRight aria-hidden="true" className="size-4 shrink-0 text-[var(--pf-muted)]" />
                      </button>
                    );
                  })()}
                  {creatorActions.length > 1 && (
                    <section aria-label={creatorTitle} className="mt-5 rounded-3xl bg-[var(--pf-card)] p-3.5 pf-card-border">
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)]">{creatorTitle}</h3>
                        <span className="pf-fs-12 text-[var(--pf-muted)]">选择制作方式</span>
                      </div>
                      <div className={`grid gap-2 ${creatorActions.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
                        {creatorActions.map(({ Icon, name, label, select }) => (
                          <button key={name} type="button" aria-label={label} onClick={select}
                            className="flex min-w-0 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl bg-[var(--pf-bg-4)] px-1 py-2.5 pf-press focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]">
                            <Icon aria-hidden="true" className="size-5 text-[var(--pf-primary)]" />
                            <span className="whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-ink)]">{name}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {(ownedPaid?.ext?.requiredPlugin ?? face.ext?.requiredPlugin) && (
                    <div className="mt-5 rounded-2xl bg-[var(--pf-bg-4)] p-4">
                      <h3 className="pf-fs-15 font-semibold break-words">配套插件「{(ownedPaid?.ext?.requiredPlugin ?? face.ext?.requiredPlugin)?.pluginName}」</h3>
                      <p className="pf-note mt-1">安装作品时会将配套插件装到盘坊，完成后可打开插件继续操作。</p>
                    </div>
                  )}

                  {descriptionText && (
                    <p className="pf-fs-15 font-normal text-[var(--pf-muted)] leading-[1.8] mt-7 whitespace-pre-wrap text-left">
                      {descriptionText}
                    </p>
                  )}
                </BoundedScroll>

                <div
                  data-pf-bottombar
                  className="shrink-0 max-h-[48%] overflow-y-auto bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] pf-gutter pt-3 safe-bottom-panel z-20"
                >
                  {firmwareReason && (!isPaid || ownedPaid) ? (
                    <PfButton
                      fullWidth
                      size="lg"
                      aria-disabled="true"
                      onClick={() => showToast(firmwareReason, "error")}
                    >
                      安装
                    </PfButton>
                  ) : blockedHere ? (
                    <p role="status" className="min-h-[52px] flex items-center justify-center text-center pf-note [overflow-wrap:anywhere]">
                      {face.block9Pro && marketNinePro
                        ? "不支持小米手环 9 Pro"
                        : `不支持${deviceCodeLabel(marketDeviceCode)}`}
                    </p>
                  ) : isPaid && !canInstall && !!ownedPaid ? (
                    // 已买过这个资源，但当前设备没有适配包体：不去爱发电，直接说清楚
                    <p role="status" className="min-h-[52px] flex items-center justify-center text-center pf-note">已购，暂不适配此设备</p>
                  ) : isPaid && !canInstall ? (
                    <div className={buyUrl ? "flex items-center gap-2.5" : "grid gap-2.5"}>
                      {canPreview ? (
                        <PfButton aria-label="下载预览版"
                          type="button"
                          onClick={() => requestMarketPreview(face)}
                          size="lg"
                          variant="secondary"
                          className={buyUrl ? "shrink-0 min-w-[104px] px-4" : "w-full"}
                        >
                          预览版
                        </PfButton>
                      ) : paidBound ? (
                        <PfButton
                          type="button"
                          disabled={marketOwnedRefreshing}
                          onClick={() => void refreshMarketOwned()}
                          size="lg"
                          variant="secondary"
                          className={buyUrl ? "shrink-0 min-w-[104px] px-4" : "w-full"}
                        >
                          {marketOwnedRefreshing ? "刷新中" : "同步"}
                        </PfButton>
                      ) : (
                        <PfButton aria-label="我已购买"
                          type="button"
                          onClick={() => setMarketOwnedAsk(true)}
                          size="lg"
                          variant="secondary"
                          className={buyUrl ? "shrink-0 min-w-[104px] px-4" : "w-full"}
                        >
                          已购
                        </PfButton>
                      )}
                      {buyUrl && (
                        <a aria-label="去爱发电"
                          href={buyUrl}
                          onClick={e => { e.preventDefault(); openMarketPurchase(face); }}
                          className={`${PF_LARGE_ACTION_CLASS} flex-1 min-w-0 bg-[var(--pf-primary-solid)] text-white pf-press`}
                        >
                          <img src={afdianIcon} alt="" className="size-4 shrink-0 rounded" />
                          <span className="min-w-0">爱发电</span>
                        </a>
                      )}
                    </div>
                  ) : (() => {
                    const uninstalling = isRpkApp && (uninstallingId === face.id || (!!pkg && uninstallingQuickAppPkg === pkg));
                    const canEditDial = !isRpkApp && !isNativeApp && !!installedDial && isDialEditableOnDevice(installedDial);
                    const triggerInstall = () => {
                      if (isPaid && ownedPaid && (ownedVariant || isPurePluginPaid)) {
                        // 走「安装已购资源」同一条流程：多包弹勾选、更新只装变化的包；纯插件零机型作品传 null 进入插件接管
                        runPaidInstall(ownedPaid, ownedVariant ?? null);
                        return;
                      }
                      startMarketInstall(face);
                    };

                    if (!compatible) {
                      return <PfButton fullWidth size="lg" disabled>不适配</PfButton>;
                    }
                    if (uninstalling) {
                      return <PfButton fullWidth size="lg" variant="secondary" disabled>卸载中</PfButton>;
                    }
                    if (!isInstalled) {
                      return <PfButton fullWidth size="lg" onClick={triggerInstall}>安装</PfButton>;
                    }
                    if (showUpdate) {
                      return <PfButton fullWidth size="lg" onClick={triggerInstall}>更新</PfButton>;
                    }
                    if (canEditDial && installedDial) {
                      return (
                        <PfButton
                          fullWidth
                          size="lg"
                          onClick={() => handleOpenDialEdit(installedDial)}
                        >
                          编辑
                        </PfButton>
                      );
                    }
                    if (isNativeApp && installedDial && !installedDial.isCurrent) {
                      return (
                        <PfButton
                          fullWidth
                          size="lg"
                          variant="secondary"
                          onClick={() => handleSetCurrentDial(installedDial)}
                        >
                          切到载体表盘
                        </PfButton>
                      );
                    }
                    if (!isRpkApp && !isNativeApp && installedDial && !installedDial.isCurrent) {
                      return (
                        <PfButton
                          fullWidth
                          size="lg"
                          variant="secondary"
                          onClick={() => handleSetCurrentDial(installedDial)}
                        >
                          启用
                        </PfButton>
                      );
                    }
                    return (
                      <PfButton
                        fullWidth
                        size="lg"
                        variant="secondary"
                        onClick={triggerInstall}
                      >
                        重新安装
                      </PfButton>
                    );
                  })()}
                  {canPreview && (
                    <button
                      type="button"
                      disabled={paidBound && marketOwnedRefreshing}
                      onClick={() => paidBound ? void refreshMarketOwned() : setMarketOwnedAsk(true)}
                      className="mx-auto flex min-h-11 items-center px-3 pf-fs-13 text-[var(--pf-i-60)] disabled:opacity-60"
                    >
                      {paidBound ? marketOwnedRefreshing ? "刷新中" : "同步" : "已购"}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {currentStep === "market_detail" && !marketDetail && (
            <div className="flex-1 flex flex-col items-center justify-center px-6">
              <p className="pf-fs-16 font-medium text-[var(--pf-muted)]">这个内容已经不在集市里了</p>
              <button aria-label="返回集市"
                type="button"
                onClick={() => resetStackTo("main/market")}
                className="mt-4 h-[44px] px-5 rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 pf-press cursor-pointer"
              >
                返回
              </button>
            </div>
          )}

          {/* 4.9 本地安装确认页：选完文件先停在这里（显示文件信息 + 可选复写表盘 ID） */}
          {currentStep === "install_confirm" && pendingLocal && (() => {
            const p = pendingLocal;
            const isWatchface = p.kind === "watchface";
            const isNativeLocal = isWatchface && p.isNativeApp;
            const idTrimmed = rewriteId.trim();
            const idInvalid = rewriteIdOn && isWatchface && !isNativeLocal && !isValidWatchfaceId(idTrimmed);
            const idTaken = rewriteIdOn && isWatchface && !isNativeLocal && !!deviceIdList?.includes(idTrimmed);
            const canInstall = localRiskAccepted && (!rewriteIdOn || !isWatchface || isNativeLocal || (!idInvalid && !idTaken));
            const originalTaken = isWatchface && !!p.originalId && !!deviceIdList?.includes(p.originalId);
            const kindLabel =
              p.kind === "quickapp"
                ? "快应用"
                : isNativeLocal
                  ? "原生应用（表盘载体）"
                  : isWatchface
                    ? "表盘"
                    : "未识别的文件";
            const TypeIcon = isWatchface ? Watch : FileText;
            return (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative">
                {/* 内容整体在中部偏上：min-h-full + 居中，展开复写框时仍可滚动 */}
                <BoundedScroll data-rb-always="1" className="flex-1 pf-gutter subpage-top">
                  <div className="min-h-full flex flex-col justify-center py-4">
                    {/* 大卡：文件信息（主视觉）。表盘名做标题放最顶上 */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <p className="pf-title [overflow-wrap:anywhere]">{p.name}</p>
                      <div className="flex items-center gap-2 mt-2 pf-note">
                        <TypeIcon className="size-5 text-[var(--pf-primary)]" weight="duotone" />
                        <span>{kindLabel}</span>
                        <span>{formatBytes(p.size)}</span>
                      </div>

                      {isWatchface && (
                        <div className="mt-4 pt-4 border-t border-[var(--pf-bd-5)] space-y-2.5">
                          {isNativeLocal && p.watchfaceName && p.watchfaceName !== p.name && (
                            <div className="flex items-center justify-between gap-3">
                              <span className="pf-fs-13 font-normal text-[var(--pf-muted)] shrink-0">载体表盘名</span>
                              <span className="pf-fs-13 font-medium text-[var(--pf-i-80)] min-w-0 break-all">
                                {p.watchfaceName}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-3">
                            <span className="pf-fs-13 font-normal text-[var(--pf-muted)]">表盘 ID</span>
                            <span className="pf-fs-13 font-mono font-medium tracking-wider text-[var(--pf-i-80)] min-w-0 break-all">
                              {p.originalId || "读不出来"}
                            </span>
                          </div>
                          {/* 原 ID 已存在：直接装会替换手环上那张（这正是要复写 ID 的场景） */}
                          {originalTaken && (!rewriteIdOn || isNativeLocal) && (
                            <div className="flex flex-col items-center gap-1.5 rounded-xl bg-[var(--pf-warn-weak)] px-3 py-2.5 mt-3 text-center">
                              <Info className="w-4 h-4 text-[var(--pf-warn-ink)] shrink-0" weight="fill" />
                              <p className="pf-fs-14 text-[var(--pf-warn-ink)] leading-relaxed text-balance">
                                安装会替换设备上已有的同 ID 表盘。
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* vivo 快应用：没有表盘 ID，给包名与版本让用户确认装的是哪个应用 */}
                      {p.kind === "quickapp" && (p.appPackage || p.appVersion) && (
                        <div className="mt-4 pt-4 border-t border-[var(--pf-bd-5)] space-y-2.5">
                          {p.appPackage && (
                            <div className="flex items-center justify-between gap-3">
                              <span className="shrink-0 pf-note">包名</span>
                              <span className="pf-fs-13 font-mono font-medium text-[var(--pf-i-80)] min-w-0 break-all">
                                {p.appPackage}
                              </span>
                            </div>
                          )}
                          {p.appVersion && (
                            <div className="flex items-center justify-between gap-3">
                              <span className="shrink-0 pf-note">版本</span>
                              <span className="pf-fs-13 font-medium text-[var(--pf-i-80)] [overflow-wrap:anywhere]">
                                {p.appVersion}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {p.kind === "unknown" && (
                        <div className="flex flex-col items-center gap-1.5 rounded-xl bg-[var(--pf-warn-weak)] px-3 py-2.5 mt-4 text-center">
                          <Info className="w-4 h-4 text-[var(--pf-warn-ink)] shrink-0" weight="fill" />
                          <p className="pf-fs-14 text-[var(--pf-warn-ink)] leading-relaxed text-balance">
                            没认出这个文件类型，仍可尝试安装
                          </p>
                        </div>
                      )}

                      {isNativeLocal ? (
                        <div className="flex flex-col items-center gap-1.5 rounded-xl bg-[var(--pf-warn-weak)] px-3 py-2.5 mt-4 text-center">
                          <Info className="w-4 h-4 text-[var(--pf-warn-ink)] shrink-0" weight="fill" />
                          <p className="pf-fs-13 text-[var(--pf-warn-ink)] leading-relaxed text-balance">
                            已识别为表盘载体原生应用，请确认与当前设备的机型及固件版本完全一致。安装后需在手环切到此表盘点击激活，卸载后重启手环即可清除。
                          </p>
                        </div>
                      ) : isWatchface && selectedDevice.brand !== "vivo" && (
                        <div className="flex flex-col items-center gap-1.5 rounded-xl bg-[var(--pf-bg-4)] px-3 py-2.5 mt-4 text-center">
                          <Info className="w-4 h-4 text-[var(--pf-muted)] shrink-0" weight="fill" />
                          <p className="pf-fs-13 text-[var(--pf-muted)] leading-relaxed text-balance">
                            如为原生应用 .bin，请先确认与当前设备的机型及固件版本完全一致，避免安装错包。
                          </p>
                        </div>
                      )}
                    </div>

                    {isNativeLocal && (
                      <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 mt-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="pf-fs-16 font-semibold">安装后自动切到此表盘</p>
                            <p className="pf-note mt-1">方便直接在手环上点击激活</p>
                          </div>
                          <PfSwitch label="安装后自动切到此表盘" checked={localAutoSwitch} onChange={setLocalAutoSwitch} />
                        </div>
                      </div>
                    )}

                    {/* 小卡：复写表盘 ID（只有普通小米 .bin 表盘才有；原生应用载体与快应用、vivo 表盘都不改 ID） */}
                    {isWatchface && !isNativeLocal && selectedDevice.brand !== "vivo" && (
                      <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 mt-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="pf-fs-16 font-semibold">保留原表盘</p>
                            <p className="pf-note mt-1">用新 ID 另装一份</p>
                          </div>
                          <PfSwitch label="保留原表盘" checked={rewriteIdOn && !!p.originalId}
                            disabled={!p.originalId} onChange={setRewriteIdOn} />
                        </div>

                        {!p.originalId ? (
                          <p className="pf-fs-12 font-normal text-[var(--pf-muted)] mt-2">
                            未读到表盘 ID，无法另装
                          </p>
                        ) : rewriteIdOn && (
                          <details ref={node => { if (node && (idInvalid || idTaken)) node.open = true; }} className="mt-3 border-t border-[var(--pf-bd-5)]">
                            <summary className="cursor-pointer pf-note py-3">高级设置</summary>
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                aria-label="新表盘 ID" aria-invalid={idInvalid || idTaken} aria-describedby="rewrite-status"
                                value={rewriteId}
                                onChange={e =>
                                  setRewriteId(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 12))
                                }
                                maxLength={12}
                                inputMode="text"
                                autoCapitalize="characters"
                                spellCheck={false}
                                placeholder="9 或 12 位字母数字"
                                className="flex-1 min-w-0 h-11 rounded-xl bg-[var(--pf-bg-4)] px-3 pf-fs-16 font-mono font-medium tracking-wider text-[var(--pf-ink)] outline-none focus:ring-2 focus:ring-[var(--pf-primary-25)]"
                              />
                              <button
                                type="button"
                                onClick={() => setRewriteId(nextFreeRandomId())}
                                className="h-11 px-3 rounded-xl bg-[var(--pf-primary-10)] hover:bg-[var(--pf-primary-15)] pf-press text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <ArrowsClockwise className="w-3.5 h-3.5" />
                                随机
                              </button>
                            </div>
                            <p
                              id="rewrite-status" role="status" className={`pf-fs-13 font-normal mt-2 ${
                                idInvalid || idTaken ? "text-[var(--pf-danger)]" : "text-[var(--pf-muted)]"
                              }`}
                            >
                              {idInvalid
                                ? "表盘 ID 需要 9 或 12 位字母数字"
                                : idTaken
                                  ? "这个 ID 手环上已经有了，换一个再装"
                                  : deviceIdFailed
                                    ? "暂时读不到手环上的表盘列表，安装时还会再查一遍"
                                    : deviceIdList
                                      ? "已避开手环上已有的 ID"
                                      : "正在核对手环上已有的 ID…"}
                            </p>
                          </details>
                        )}
                      </div>
                    )}
                  </div>
                </BoundedScroll>

                {/* 底部主按钮：确认风险并勾选后才真正开始推送 */}
                <div
                  data-pf-bottombar
                  className="shrink-0 pf-gutter safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col pt-3 z-30"
                >
                  <label className="flex items-start gap-2.5 mb-3 cursor-pointer text-left">
                    <input
                      type="checkbox"
                      checked={localRiskAccepted}
                      onChange={(e) => setLocalRiskAccepted(e.target.checked)}
                      className="mt-0.5 size-4 shrink-0 accent-[var(--pf-primary)] cursor-pointer"
                    />
                    <span className="pf-fs-12 text-[var(--pf-muted)] leading-relaxed">
                      {isNativeLocal
                        ? "我已核对设备机型与精确固件版本一致，知晓刷入不匹配原生应用可能导致设备异常、重启循环或无法启动，风险由本人承担。"
                        : "我确认该本地文件来源可靠，知晓盘坊无法核验外部文件安全性与适配性，相关设备风险由本人承担。"}
                    </span>
                  </label>
                  <p className="text-center pf-meta mb-2.5 truncate">
                    将推送到 {connected.current.name || "手环"}
                  </p>
                  <PfButton aria-label="开始安装" fullWidth size="lg" onClick={confirmLocalInstall} disabled={!canInstall}>安装</PfButton>
                </div>
              </div>
            );
          })()}


    </>
  );
}
