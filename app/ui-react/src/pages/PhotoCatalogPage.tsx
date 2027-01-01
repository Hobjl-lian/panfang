import { useEffect, useRef, useState } from "react";
import { CheckCircle, CircleNotch, Images, LockSimple } from "@phosphor-icons/react";
import { useAppCtx } from "../app/AppContext";
import { marketAuthorName } from "../app/marketUtils";
import { useMarketOrder } from "../app/marketOrder";
import { photoOrderRequest, belongsToPhoto, type PhotoSources, collectPhotos, sortedPhotos, photoLayers, type PhotoItem, type PhotoState } from "../app/photoTemplates";
import { CreatorHomePage, CreatorShowcaseCarousel, TopBar, TrialBadge, BottomSheet } from "../components";
import { EmptyState, LoadingState } from "../components/PageElements";
import { SheetHeader } from "../components/ModalSheet";
import { PfButton } from "../components/Button";
import { prefetchMarketShowcase } from "../components/MarketShowcase";
import AwosCover from "../components/AwosCover";
import CollectionCover from "../components/CollectionCover";
import CreatorWebpCover from "../components/CreatorWebpCover";
import DialPreviewFrame, { previewImageScale } from "../DialPreviewFrame";
import { PhotoWorks, PhotoUnlock } from "./PhotoTrialPage";
import { catalogueRequest } from "../app/catalogueRequest";
import { invoke, type MarketFace } from "../tauri";
import type { InstalledDial } from "../app/types";

const actions: Record<Exclude<PhotoState, "trial">, string> = {
  editable: "编辑", reinstall: "重装", owned: "安装", free: "免费安装",
  locked: "解锁", checking: "确认中", retry: "重试",
};

function PhotoAction({ item }: { item: PhotoItem }) {
  const { state, ownedPaid } = item;
  if (state === "trial") return <TrialBadge />;
  const purchased = ownedPaid && (state === "editable" || state === "reinstall" || state === "owned");
  const muted = state === "locked" || state === "checking";
  return <span className={`inline-flex items-center gap-1 pf-fs-12 font-medium ${muted ? "text-[var(--pf-muted)]" : "text-[var(--pf-primary)]"}`}>
    {purchased && <CheckCircle aria-label="已购" role="img" className="size-5 shrink-0 text-[var(--pf-ok)]" />}
    {state === "locked" && <LockSimple aria-hidden className="size-4" />}
    {state === "checking" && <CircleNotch aria-hidden className="size-4 animate-spin" />}
    {actions[state]}
  </span>;
}

function poster(item: PhotoItem, scale = 1) {
  return item.preview ? <img src={item.preview} alt="" draggable={false} style={scale > 1 ? { transform: `scale(${scale})` } : undefined} loading="lazy" decoding="async" className="size-full object-cover" />
    : <div className="grid place-items-center size-full bg-[var(--pf-bg-8)]"><Images className="size-6 text-[var(--pf-muted)]" /></div>;
}

function cover(item: PhotoItem, active: boolean, frozen: boolean) {
  const face = item.face;
  const Cover = face?.paidProductId === "p_jgrf0i51hcyt" || face?.videoTemplateId === "awos" ? AwosCover : CollectionCover;
  return navigator.onLine && face?.showcaseUrl
    ? <Cover key={face.showcaseUrl} url={face.showcaseUrl} fallback={item.preview} forceActive={active} frozen={frozen} loop />
    : navigator.onLine && face?.animationUrl
    ? <CreatorWebpCover key={face.animationUrl} animation={face.animationUrl} poster={item.preview} centered={active} frozen={frozen} />
    : poster(item);
}

const layerKey = (face: MarketFace) => JSON.stringify([face.showcaseUrl, face.screen]);
export function PhotoCatalogPage({ home }: { home: boolean }) {
  const ctx = useAppCtx();
  const [layers, setLayers] = useState<Record<string, boolean | "retry">>({});
  const editRequest = useRef(0);
  useEffect(() => () => { editRequest.current++; }, [ctx.currentStep, ctx.paidMarketKey]);
  const [selected, select] = useState<string>();
  useEffect(() => { select(undefined); }, [ctx.paidMarketKey]);
  const screen: [number, number] = ctx.marketScreen ?? ctx.paidScreen ?? [ctx.canvasScreen.width, ctx.canvasScreen.height];
  const pending = new Set<string>();
  const photos = collectPhotos({
    sources: ctx.photoSources, faces: ctx.marketFaces, products: ctx.paidProducts, installs: ctx.paidInstalls, dials: ctx.dials,
    screen, vivo: ctx.deviceVendor() === "vivo", connected: ctx.isDeviceConnected, access: ctx.photoAccess,
    variant: p => ctx.matchPaidVariant(p).variant,
    allowed: f => !(f.block9Pro && ctx.marketNinePro) && !ctx.marketBlockedForDevice(f) && ctx.marketMatchesDevice(f),
    excluded: id => !!(ctx.luaIds.current[id] || ctx.nativeIds.current[id] || ctx.videoDialProjects[id]),
    archived: id => !!ctx.archivedIds.current[id], preview: ctx.getManageDialPreview,
    layers: face => {
      const key = layerKey(face);
      if (layers[key] === undefined) pending.add(key);
      return layers[key];
    },
  });
  const { scope, ready, faceSnapshot } = ctx.marketOrdering;
  const order = useMarketOrder(scope, ready && photos.some(x => !x.id.startsWith("local:"))
    ? photoOrderRequest(photos, ctx.marketFaces) : null, faceSnapshot);
  const items = sortedPhotos(photos, home, home ? order.data?.homeKeys : order.data?.catalogKeys);
  // 只读清单，列表绝不挂载动画播放器。复用展柜和试做页的请求缓存。
  const requests = JSON.stringify([...pending]);
  useEffect(() => {
    let stale = false;
    for (const key of JSON.parse(requests) as string[]) {
      const [url, size] = JSON.parse(key);
      void prefetchMarketShowcase(url).then(m => {
        const result = m ? !!photoLayers(m, size).length : "retry";
        if (!stale) setLayers(old => ({ ...old, [key]: result }));
      }).catch(() => {
        if (!stale) setLayers(old => ({ ...old, [key]: "retry" }));
      });
    }
    return () => { stale = true; };
  }, [requests]);

  const chosen = items.find(item => item.id === selected);
  useEffect(() => {
    if (selected && chosen?.state !== "locked" && chosen?.state !== "editable") select(undefined);
  }, [selected, chosen?.state]);
  const back = () => ctx.goBackOr(home ? "main/home" : "photo-home");
  const connect = () => { ctx.showToast("请先连接小米手环或手表", "info"); ctx.openDeviceDrawer(); };
  const sync = async () => {
    if (!ctx.paidBound && ctx.photoAccess === "ready") return ctx.goPaidBindPage();
    const result = await ctx.retryPhotoAccess();
    if (result) ctx.showToast("已同步购买记录", "success");
    else if (ctx.paidBound) ctx.showToast("同步失败，请稍后重试", "error");
  };
  const editPhoto = async (item: PhotoItem, dial: InstalledDial) => {
    if (!item.face) return ctx.handleOpenDialEdit(dial);
    const addr = ctx.connected.current.addr;
    const request = ++editRequest.current;
    if (!invoke || !addr || !ctx.isActiveConnection(addr)) return connect();
    const sources = await catalogueRequest(invoke("watchface_install_sources", { addr }) as Promise<PhotoSources | null>).catch(() => null);
    if (!ctx.isActiveConnection(addr) || request !== editRequest.current) return;
    if (!belongsToPhoto(sources?.[dial.id], item.face, item.ownedPaid, item.ownedVariant, dial.id)) {
      ctx.showToast("无法确认这份留档，请刷新后重试", "info");
      void ctx.refreshDials(addr, false, true);
      return;
    }
    ctx.handleOpenDialEdit(dial);
  };
  const openPhotoItem = (item: PhotoItem) => {
    const { state, face, editable, ownedPaid, ownedVariant } = item;
    if (ctx.installPreparing) return ctx.showToast("正在准备安装，请稍候", "info");
    if (state === "checking") return ctx.showToast("正在确认，请稍候", "info");
    if (state === "retry") return retryConfirmation();
    if (face && state === "trial") return ctx.openPhotoTrial(face);
    if (state === "locked") return select(item.id);
    if (!ctx.isDeviceConnected) return connect();
    if (state === "editable") {
      if (editable.length > 1 && !editable[0].isCurrent) return select(item.id);
      return void editPhoto(item, editable[0]);
    }
    if (!face || (ownedPaid && !ownedVariant)) return;
    ctx.setPhotoInstallAsk({ face, ownedPaid, ownedVariant, reinstall: state === "reinstall",
      preferred: state === "reinstall" ? item.preferred : undefined });
  }
  const catalogueFailed = !!ctx.marketError || ctx.facePager.check === "failed";
  const confirmationFailed = ctx.photoAccess === "retry" || items.some(item => item.state === "retry");
  const retryConfirmation = () => {
    if (ctx.photoAccess === "retry") void sync();
    setLayers(old => Object.fromEntries(Object.entries(old).filter(([, value]) => value !== "retry")));
  };
  const retry = (catalogueFailed || confirmationFailed) && <button type="button"
    className="w-full py-3 pf-fs-13 text-[var(--pf-primary)]" onClick={() => {
      if (catalogueFailed) void ctx.loadMarket();
      if (confirmationFailed) retryConfirmation();
    }}>
    {catalogueFailed ? "模板加载失败" : "未能确认权益或试做资格"}，点此重试
  </button>;
  const loading = !catalogueFailed && !items.length && (ctx.marketLoading || ctx.facePager.more);
  const overlays = <>
    {chosen?.face && chosen.state === "locked" && <PhotoUnlock face={chosen.face} onClose={() => select(undefined)} />}
    <BottomSheet open={!!chosen && chosen.state === "editable"} onClose={() => select(undefined)}>
      <section className="p-5 safe-bottom grid gap-2">
        <SheetHeader onClose={() => select(undefined)}>选择要编辑的款式</SheetHeader>
        {chosen?.editable.map(d => <PfButton key={d.id} variant="secondary" onClick={() => {
          select(undefined);
          if (!ctx.isDeviceConnected) return connect();
          void editPhoto(chosen, d);
        }}>{d.name}</PfButton>)}
      </section>
    </BottomSheet>
  </>;
  if (home) return <>
    <CreatorHomePage title="相册表盘" heroTitle="用图片制作相册表盘" heroIcon={<Images className="size-6" />}
      onBack={back} onStart={ctx.openPhotoTemplatesFlow}
      showcase={(!!items.length || loading || !!retry) && <>{retry}{(!!items.length || loading) && <CreatorShowcaseCarousel items={items} centerMemory={ctx.photoCenter}
        frozen={!!chosen || !!ctx.photoInstallAsk} loading={loading} fallbackScreen={screen} onSelect={openPhotoItem} renderCover={cover} />}</>} />
    {overlays}
  </>;
  const access = items.some(i => ["trial","locked","checking","retry"].includes(i.state));
  return <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)]">
    <TopBar title="选择模板" onBack={back} right={access && <PfButton size="sm" variant="primary-soft"
      disabled={ctx.photoAccess === "checking"} onClick={() => void sync()}>
      {ctx.photoAccess === "retry" ? "重新确认" : ctx.paidBound ? "同步已购" : "已购绑定"}
    </PfButton>} />
    <div ref={ctx.photoTemplatesScroll.ref} onScroll={ctx.photoTemplatesScroll.onScroll}
      data-rb="y" data-rb-always="1" className="flex-1 pf-state-layout overflow-y-auto no-scrollbar subpage-top pf-gutter pb-10">
      {!ctx.isDeviceConnected && <div className="flex items-center justify-between gap-2 mb-4">
        <p className="pf-note">连接设备后查看适配款式</p>
        <PfButton aria-label="连接设备" size="sm" className="shrink-0" onClick={connect}>连接</PfButton>
      </div>}
      {retry}
      {!items.length && !catalogueFailed && (loading ? <LoadingState label="正在加载…" /> : <EmptyState title="暂无适配的相册表盘" />)}
      {!!items.length && <div className="flex flex-col gap-3">
        {items.map(item => {
          const [w, h] = item.screen;
          const ratio = Math.min(56 / w, 72 / h);
          return <button key={item.id} type="button" onClick={() => openPhotoItem(item)}
            className="flex items-center gap-3 max-[359px]:gap-2 rounded-[20px] p-3 text-left bg-[var(--pf-card)] pf-card-border pf-press-card cursor-pointer">
            <div className="w-14 flex justify-center shrink-0">
              <DialPreviewFrame screen={item.screen} width={Math.round(w * ratio)} height={Math.round(h * ratio)}>
                {poster(item, previewImageScale(item.screen))}
              </DialPreviewFrame>
            </div>
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <span className={`pf-fs-16 font-semibold text-[var(--pf-ink)] leading-snug ${ctx.fontSizeMode === "large" ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate"}`}>{item.name}</span>
              <span className="pf-meta truncate">{item.face ? marketAuthorName(item.face) || "创作者作品" : "本机留档"}</span>
            </div>
            <div className="flex min-w-16 shrink-0 justify-center whitespace-nowrap">
              <PhotoAction item={item} />
            </div>
          </button>;
        })}
      </div>}
      <PhotoWorks />
    </div>
    {overlays}
  </div>;
}
