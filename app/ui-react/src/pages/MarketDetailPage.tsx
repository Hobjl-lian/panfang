import { localCheckState } from "../app/localInstall";
import { resourceInstructions, resourceProfile, type ResourceProfile } from "../app/resourceProfile";
import { createPortal } from "react-dom";
import { BottomSheet } from "../components/ModalSheet";
import { isMarketQuickAppInstalled, marketInstallLabel, marketUsesDial } from "../app/marketUtils";
import React from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewImageScale } from "../DialPreviewFrame";
import {
  isFirmwareBound,
  isMarketQuickApp,
  isPaidMarketFace,
  resourcePackage,
} from "../app/firmwareResources";
import { normalizeResourcePluginExt } from "../plugin";
import { formatBytes, type MarketFace } from "../tauri";
import { PfButton } from "../components";
import { QuickAppGallery } from "../components/QuickAppGallery";
import MarketCollection from "../components/MarketCollection";
import {
  MarketShowcase,
  useMarketShowcase,
} from "../components/MarketShowcase";
import { PfCheckbox, PF_LARGE_ACTION_CLASS, SheetCloseButton, PfTextButton } from "../components/Button";
import { Circle, CheckCircle, Watch, ArrowsClockwise, FileText, Stack, VideoCamera, Images, CaretRight, Package } from "@phosphor-icons/react";
import { deviceCodeLabel } from "../app/constants";
import { isAlbumFace, marketAuthorName, marketInstallState, visibleMarketTags } from "../app/marketUtils";
import { BoundedScroll } from "../components/PageElements";
import { HistoryPreview } from "../components/ResourceHistory";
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

function SourceInformation({ source, version }: { source: NonNullable<ResourceProfile["source"]>; version?: string | null }) {
  const [open, setOpen] = React.useState(false);
  const { openLink } = useAppCtx();
  const heading = React.useId();
  const close = () => setOpen(false);
  const link = (text: string, url: string) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
      return <a href={parsed.href} target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center min-h-11 pf-fs-14 text-[var(--pf-primary)]"
        onClick={e => openLink(e, parsed.href)}>{text}</a>;
    } catch {
      return null;
    }
  };
  return <>
    <PfTextButton aria-haspopup="dialog" onClick={() => setOpen(true)}>开源信息</PfTextButton>
    {createPortal(
      <BottomSheet plainMask open={open} labelledBy={heading} onClose={close} zIndexClass="z-[135]">
        <div className="flex items-center justify-between shrink-0 pl-5 pr-3 pt-3 pb-2">
          <h2 id={heading} className="pf-title">开源信息</h2>
          <SheetCloseButton onClick={close} />
        </div>
        <div data-rb="y" className="px-5 pb-5 overflow-y-auto pf-note [overflow-wrap:anywhere]">
          <p>原作者　{source.author}</p>
          {version && <p>版本　{version}</p>}
          <p>许可　{source.license}</p>
          <div className="flex gap-5">{link("项目主页", source.homepage)}{link("查看源码", source.repository)}</div>
          {source.build && <p className="whitespace-pre-line">构建说明　{source.build}</p>}
          {source.changes && <p className="mt-2 whitespace-pre-line">修改记录　{source.changes}</p>}
        </div>
      </BottomSheet>, document.body)}
  </>;
}

function ResourceGuide({ face, problem }: { face: MarketFace; problem?: string | null }) {
  const { isDeviceConnected, openMarketPluginDetail } = useAppCtx();
  const profile = resourceProfile(face);
  const method = marketInstallLabel(face);
  const { pluginInstall, bundledResources } = normalizeResourcePluginExt(face.ext);
  const featurePlugin = face.ext?.featurePlugin;
  const pluginName = face.ext?.requiredPlugin?.pluginName || pluginInstall?.pluginName || featurePlugin?.pluginName;
  if (method === "表盘" && !profile && !pluginName && !bundledResources.length && !problem) return null;
  const steps = resourceInstructions(face);
  const needs = new Set<string>();
  const declared = profile?.requirements ?? [];
  const names = new Set(declared.map(dep => dep.name));
  if (method === "资源包" || method === "Canopus 模块") {
    if (!declared.some(dep => dep.name.includes("Canopus"))) needs.add("手环需安装并激活 Canopus");
    if (method === "资源包" && !declared.some(dep => dep.name.includes("Corona"))) needs.add("手环需安装 Corona 主题引擎");
  }
  for (const dep of declared) {
    const device = dep.target === "watch" ? "手环" : "手机";
    const when = dep.role === "required" ? "需安装" : dep.role === "recommended" ? "可选" : (dep.feature || "使用相关功能") + "时需要";
    const exact = face.officialComponent?.component === "corona" && dep.name === "Canopus 模块管理器";
    needs.add(device + when + " " + dep.name + (dep.minVersion ? " " + dep.minVersion + (exact ? "" : " 及以上版本") : ""));
  }
  for (const item of bundledResources) {
    const name = item.name || item.manifestName || item.id;
    if (!names.has(name)) needs.add((item.mode === "required" ? "还需安装 " : "可选 ") + name);
  }
  if (pluginInstall?.deliveryMode === "companion" || profile?.installMode === "supplement") {
    needs.add("装好本体后，需用" + (pluginName ? "「" + pluginName + "」" : "手机插件") + "补传素材");
  } else if (pluginInstall || profile?.installMode === "plugin") {
    needs.add("由手机插件" + (pluginName ? "「" + pluginName + "」" : "") + "完成安装");
  }
  if (pluginName && !names.has(pluginName) && (!pluginInstall || profile?.pluginUse && profile.pluginUse !== "none")) {
    needs.add((profile?.pluginUse === "feature" ? (profile.pluginFeature || "使用相关功能") + "时需要"
      : profile?.pluginUse === "optional" ? "可选" : "需要") + "手机插件「" + pluginName + "」");
  }
  if (!featurePlugin && profile?.pluginUse === "feature" && !pluginName) {
    needs.add((profile.pluginFeature || "使用相关功能") + "时需要手机插件，暂不可用");
  }
  const optional = [...needs].filter(text => text.startsWith("可选") || text.includes("时需要"));
  const status = !isDeviceConnected ? "连接设备后检查适配情况" : problem || (isFirmwareBound(face) ? "设备与固件匹配" : "适配当前设备");
  return (
    <section aria-label="安装与使用" className="mt-4 rounded-3xl bg-[var(--pf-card)] pf-card-border p-4 [overflow-wrap:anywhere]">
      <h2 className="pf-fs-14 font-semibold">{method}</h2>
      {[...needs].filter(text => !optional.includes(text)).map(text => <p className="mt-1 pf-note" key={text}>{text}</p>)}
      {[...needs].map(text => <p className="mt-1 pf-note" key={text}>{text}</p>)}
      {featurePlugin && (
        <PfTextButton onClick={() => openMarketPluginDetail(featurePlugin.pluginId)}
          aria-label={`查看配套插件 ${featurePlugin.pluginName}`}>查看插件<CaretRight aria-hidden className="size-3" /></PfTextButton>
      )}
      {steps.length > 0 && <div className="mt-3">
        <h3 className="pf-fs-14 font-semibold">{method === "资源包" ? "导入后" : "安装后"}</h3>
        <ol className="mt-1 pl-5 list-decimal pf-note">{steps.map(text => <li className="mt-1" key={text}>{text}</li>)}</ol>
      </div>}
      {(method === "表盘原生应用" || method === "Canopus 模块") &&
        <p className="mt-3 pf-fs-13 text-[var(--pf-warn-ink)]">安装不兼容的版本可能导致设备异常，请核对机型和固件。</p>}
      {(optional.length > 0 || profile?.impact || profile?.restore) && <details className="mt-2 pf-note">
        <summary className="min-h-11 py-3 cursor-pointer">更多使用说明</summary>
        {optional.map(text => <p key={text}>{text}</p>)}
        {profile?.impact && <p>影响范围　{profile.impact}</p>}
        {profile?.restore && <p>恢复方法　{profile.restore}</p>}
      </details>}
    </section>
  );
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
    paidAfdianBound,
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
    xiaomiDeviceInfo, handleLocalInstall, checkLocalDials,
    rewriteIdOn,
    setRewriteIdOn,
    deviceIdList,
    deviceIdFailed,
    marketDetailScroll,
    resetStackTo,
    connected,
    appVersion,
    openMarketPurchase,
    refreshMarketOwned,
    requestMarketTrial,
    trialLoading,
    startMarketInstall,
    findInstalledDialForMarketFace,
    isDialEditableOnDevice,
    handleOpenDialEdit,
    handleSetCurrentDial,
    deviceVendor,
    runPaidInstall,
    confirmLocalInstall,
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
            const method = marketInstallLabel(face);
            const isRpkApp = method === "快应用";
            const isNativeApp = method === "表盘原生应用";
            const isPack = method === "资源包";
            const isAppVisual = method !== "表盘";
            const isPaid = isPaidMarketFace(face);
            const buyUrl = (face.buyUrl || "").trim();
            const tags = visibleMarketTags(face).filter(tag =>
              tag.trim() !== "付费" && (tag.trim() !== "免费" || !isPaid));
            const {
              ownedPaid,
              ownedVariant,
              isPurePluginPaid,
              firmwareReason,
              compatible,
              blockedHere,
            } = marketInstallState(face, ctx);
            const displayFace = { ...face, ext: { ...face.ext, ...ownedPaid?.ext, ...ownedVariant?.ext } };
            const source = resourceProfile(displayFace)?.source;
            const problem = firmwareReason || (isDeviceConnected && (blockedHere || !compatible)
              ? "暂不适配当前设备" : null);
            const latest = face.latestChangelog ?? ownedPaid?.latestChangelog;
            const paidId = face.paidProductId || ownedPaid?.product_id;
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
            const canTrial = isPaid && !ownedPaid && !blockedHere && !problem && isDeviceConnected && !!(face.hasTrial || face.trialSummary);
            const pkg = isRpkApp
              ? ((isPaid && ownedPaid && ownedVariant
                  ? (resourcePackage(ownedVariant) ?? resourcePackage(ownedPaid))
                  : null) ?? resourcePackage(face))
              : null;
            const installedDial = marketUsesDial(face) ? findInstalledDialForMarketFace(face, ownedPaid, ownedVariant) : null;
            const hasKnownDialId = !!(face.watchfaceId || "").trim() ||
              !!(ownedVariant?.packages ?? []).some(p => (p.watchface_id || "").trim());
            const isNativeLiveKnown = isNativeApp && isDeviceConnected && dials.length > 0 && hasKnownDialId;
            const recorded = !!(isPaid ? ownedVariant?.installed : face.installed);
            const isInstalled = isRpkApp
              ? isMarketQuickAppInstalled(pkg, recorded, ctx)
              : recorded && (!isNativeLiveKnown || !!installedDial);
            const detected = !recorded && isDeviceConnected && (isRpkApp
              ? !!pkg && ctx.quickAppsLive && ctx.quickApps.some(app => app.packageName === pkg)
              : !!installedDial);
            const showUpdate = isInstalled && (face.has_update || !!ownedVariant?.has_update);
            const previewH = 200;
            const previewW = Math.max(
              1,
              Math.round((face.screen[0] * previewH) / face.screen[1])
            );
            const detailScale = previewImageScale(face.screen);
            const authorName = source?.author || marketAuthorName(face);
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
                    <div className={`flex items-center justify-center ${!isAppVisual && activeShowcaseUrl ? "min-h-[256px] pt-1 pb-4" : isPack ? "pt-3 pb-4" : "pt-5 pb-7"}`}>
                      {isPack ? (
                        face.coverUrl ? <img alt={face.name} src={face.coverUrl} className="max-w-full max-h-[24vh] object-contain rounded-2xl" />
                          : <Package className="size-14 text-[var(--pf-muted)]" />
                      ) : isAppVisual ? (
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

                  <h1 className="pf-fs-24 font-bold text-[var(--pf-ink)] tracking-tight leading-tight text-center [overflow-wrap:anywhere]">
                    {face.name}
                  </h1>

                  {(authorName || showUpdate) && (
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
                      {authorName && <span className="pf-note min-w-0 [overflow-wrap:anywhere]">{source ? "原作者" : "作者"}　{authorName}</span>}
                      {source && <SourceInformation key={face.id} source={source} version={face.officialComponent?.version ?? face.appVersion} />}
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

                  <ResourceGuide face={displayFace} problem={problem} />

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

                  {latest && (
                    <HistoryPreview latest={latest} onOpen={() =>
                      ctx.openResourceHistory(paidId ? "products" : "market", paidId || face.id, face.name)
                    } />
                  )}

                  {canTrial && (
                    <button type="button" className="min-h-11 inline-flex items-center pf-note pf-press"
                      onClick={() => ctx.openResourceHistory("products", paidId || face.id, face.name, "trial")}>
                      试用版更新历史<CaretRight aria-hidden className="ml-1 size-3.5" />
                    </button>
                  )}

                  {descriptionText && (
                    <p className="pf-fs-15 font-normal text-[var(--pf-muted)] leading-[1.8] mt-7 whitespace-pre-wrap text-left [overflow-wrap:anywhere]">
                      {descriptionText}
                    </p>
                  )}
                </BoundedScroll>

                <div
                  data-pf-bottombar
                  className="shrink-0 max-h-[48%] overflow-y-auto bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] pf-gutter pt-3 safe-bottom-panel z-20"
                >
                  {detected && (
                    <p role="status" className="pf-note text-center pb-2">
                      {isRpkApp ? "已检测到同名应用" : "已检测到同编号表盘"}
                    </p>
                  )}
                  {!isDeviceConnected ? (
                    <PfButton fullWidth size="lg" onClick={ctx.openDeviceDrawer}>连接设备</PfButton>
                  ) : problem && !blockedHere ? (
                    <PfButton fullWidth size="lg" disabled>暂不适配</PfButton>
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
                      {canTrial ? (
                        <PfButton
                          type="button"
                          disabled={trialLoading}
                          onClick={() => void requestMarketTrial(face)}
                          size="lg"
                          variant={face.trialUpdate ? "update" : "secondary"}
                          className={buyUrl ? "shrink-0 min-w-[104px] px-4" : "w-full"}
                        >
                          {trialLoading ? "加载中…" : face.trialUpdate ? "更新试用" : "试用版"}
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
                          我已购买
                        </PfButton>
                      )}
                      {buyUrl && (
                        <a aria-label="去爱发电"
                          href={buyUrl}
                          onClick={e => { e.preventDefault(); openMarketPurchase(face); }}
                          className={`${PF_LARGE_ACTION_CLASS} flex-1 min-w-0 bg-[var(--pf-primary-solid)] text-white pf-press`}
                        >
                          <img src={afdianIcon} alt="" className="size-4 shrink-0 rounded" />
                          <span className="min-w-0">去爱发电</span>
                        </a>
                      )}
                    </div>
                  ) : (() => {
                    const uninstalling = isRpkApp && (uninstallingId === face.id || (!!pkg && uninstallingQuickAppPkg === pkg));
                    const canEditDial = !isAppVisual && !!installedDial && isDialEditableOnDevice(installedDial);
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
                      return <PfButton fullWidth size="lg" onClick={triggerInstall}>{isPack ? "导入" : "安装"}</PfButton>;
                    }
                    if (showUpdate) {
                      return <PfButton fullWidth size="lg" variant="update" onClick={triggerInstall}>更新</PfButton>;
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
                          去激活
                        </PfButton>
                      );
                    }
                    if (!isAppVisual && installedDial && !installedDial.isCurrent) {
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
                        {isPack ? "重新导入" : "重新安装"}
                      </PfButton>
                    );
                  })()}
                  {(canTrial || (isPaid && !ownedPaid && (!isDeviceConnected || problem || blockedHere))) && (
                    <button type="button"
                      className="pf-press flex w-full min-h-11 items-center justify-center text-center pf-fs-13 text-[var(--pf-muted)] active:opacity-60 disabled:opacity-60"
                      disabled={marketOwnedRefreshing}
                      onClick={() => paidAfdianBound ? void refreshMarketOwned() : setMarketOwnedAsk(true)}>
                      {marketOwnedRefreshing ? "正在刷新…" : paidAfdianBound
                        ? "同步已购"
                        : "我已购买，同步已购"}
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

          {currentStep === "install_confirm" && pendingLocal && (() => {
            const p = pendingLocal;
            const native = p.isNativeApp;
            const vivo = selectedDevice.brand === "vivo";
            const state = localCheckState(p, vivo, deviceIdList, deviceIdFailed);
            const unknown = state === "unknown";
            const firmware = xiaomiDeviceInfo?.firmwareVersion;
            const conflict = state === "conflict";
            const disabled = !isDeviceConnected || (native && (!firmware || !localRiskAccepted)) ||
              state === "failed" || state === "checking";
            const label = unknown ? "无法识别" : native ? "原生应用" :
              (vivo ? "vivo " : "小米") + (p.kind === "quickapp" ? "快应用" : "表盘");
            const Icon = p.kind === "watchface" && !native ? Watch : FileText;
            return (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)]">
                <BoundedScroll className="flex-1 pf-gutter subpage-top">
                  <section className="mt-4 bg-[var(--pf-card)] pf-card-border rounded-2xl p-5 [overflow-wrap:anywhere]">
                    <h2 className="pf-fs-20 font-semibold leading-snug">{p.name}</h2>
                    <div className="mt-2 flex flex-wrap items-center gap-2 pf-fs-13 text-[var(--pf-muted)]">
                      <Icon size={18} weight="duotone" />{label}
                      {p.appVersion && <span>版本 {p.appVersion}</span>}
                      <span>{formatBytes(p.size)}</span>
                    </div>
                    <div className="mt-5 pt-4 border-t border-[var(--pf-bd-5)]">
                      <p className="pf-note">安装到</p>
                      <p className="mt-1 pf-fs-15 font-medium">{connected.current.name || selectedDevice.name}</p>
                      {native && <p className="pf-note mt-1">系统版本 {firmware || "未读取，请重新连接设备"}</p>}
                    </div>
                  </section>
                  <div role="status" className="mt-4 px-1 pb-6 pf-fs-14 leading-relaxed">
                    {unknown ? <p>无法识别文件类型或表盘信息，不能安装。请重新选择完整的安装文件。</p>
                      : native ? <>
                        <p className="text-[var(--pf-warn-ink)]">本地文件未写明适用的机型和系统版本，请对照下载来源确认适用于当前设备，刷错可能导致手环重启或无法开机。</p>
                        <PfCheckbox className="mt-3" checked={localRiskAccepted} onChange={e => setLocalRiskAccepted(e.target.checked)}>
                          我已核对机型和系统版本，并了解安装风险
                        </PfCheckbox>
                      </> : state === "failed" ? <>
                        <p>无法确认是否会覆盖已有表盘，请检查设备连接。</p>
                        <button className="min-h-11 text-[var(--pf-primary)]" onClick={() => checkLocalDials(p.addr)}>重新检查</button>
                      </> : state === "checking" ? "正在检查设备上的表盘"
                      : conflict ? <fieldset>
                        <legend className="font-medium mb-2">设备上已有这款表盘</legend>
                        {["替换已有表盘", "保留两份"].map((choice, i) => (
                          <label key={choice} className="block mb-2 cursor-pointer">
                            <input type="radio" name="overwrite" checked={rewriteIdOn === !!i}
                              onChange={() => setRewriteIdOn(!!i)} className="sr-only peer" />
                            <span className="flex min-h-12 justify-between gap-3 items-center rounded-2xl px-4 py-2 border border-[var(--pf-control-bd)] bg-[var(--pf-card)] peer-checked:bg-[var(--pf-primary-10)] peer-checked:border-[var(--pf-primary)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--pf-primary)]">
                              {choice}
                              {rewriteIdOn === !!i
                                ? <CheckCircle aria-hidden weight="fill" className="size-5 shrink-0 text-[var(--pf-primary)]" />
                                : <Circle aria-hidden className="size-5 shrink-0 text-[var(--pf-i-35)]" />}
                            </span>
                          </label>
                        ))}
                      </fieldset> : <p className="pf-note">请只安装来自可信来源的文件。</p>}
                  </div>
                </BoundedScroll>
                <div data-pf-bottombar className="shrink-0 pf-gutter safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] pt-3">
                  {unknown ? <PfButton fullWidth size="lg" onClick={handleLocalInstall}>重新选择文件</PfButton>
                    : <PfButton fullWidth size="lg" onClick={confirmLocalInstall} disabled={disabled}>开始安装</PfButton>}
                </div>
              </div>
            );
          })()}
    </>
  );
}
