import { useEffect, useState, useRef } from "react"
import { CaretDown, Images } from "@phosphor-icons/react"
import { AppContext, useAppCtx } from "../app/AppContext"
import { PREVIEW_MAX_H } from "../app/constants"
import {
  findOwnedPaidForMarketFace,
  marketInstallState,
} from "../app/marketUtils"
import { isPaidMarketFace } from "../app/firmwareResources"
import {
  prefetchMarketShowcase,
  type ShowcaseManifest,
} from "../components/MarketShowcase"
import {
  ConfirmDialog,
  StyleGallery,
  TopBar,
  UnlockSheet,
  WorkDetailPage,
} from "../components"
import { PreviewGrid, Reveal } from "../components/PageElements"
import DialPreviewFrame, { previewCornerRadius } from "../DialPreviewFrame"
import type { MarketFace } from "../tauri"
import catalog from "../app/albumCatalog.json"
import {
  SlotCanvasOverlay,
  SlotPreviewPill,
  SlotPreviewPanel,
  type PreviewSlot,
} from "../components/SlotPreviewPicker"
import { WallpaperGenPage } from "./WallpaperGenPage"

type AlbumStyle = {
  id: string
  watchfaceId: string
  name: string
  plate: string | null
  thumbUrl: string
  frame?: string
  slots: PreviewSlot[]
}
type Picks = Record<string, Record<number, number>>
const ZERO_UI_STYLES = [
  { frames: [1], defaultFrame: 1, blur: 8, darken: 0.15, solid: "#51504D" },
  { frames: [2], defaultFrame: 2, blur: 8, darken: 0.15, solid: "#FFFFFF" },
  { frames: [3, 4, 5, 6], defaultFrame: 3, blur: 20, darken: 0.3, solid: "" },
] as const
const ZERO_UI_SOLIDS = new Set(["#51504D", "#FFFFFF"])
const packs: Record<string, (typeof catalog)[keyof typeof catalog]> =
  catalog
async function readStyles(id: string) {
  const pack = packs[id]
  if (!pack) return []
  const ids = [
    id,
    ...Object.keys(packs).filter(
      (k) =>
        k !== id &&
        packs[k].group === pack.group &&
        packs[k].screen.join() === pack.screen.join(),
    ),
  ]
  const lists = await Promise.all(
    ids.map(async (key) => {
      const response = await fetch("/album-trials/" + key + ".json")
      if (!response.ok) throw Error()
      const data: AlbumStyle[] = await response.json()
      if (data.length !== packs[key].count) throw Error()
      return data.map((style) => ({ ...style, watchfaceId: key }))
    }),
  )
  return lists.flat()
}

type Work = {
  styleIndex?: number
  picks?: Picks
  cover?: string

  id: string
  face: MarketFace
  images: string[]
  updated: number
}

async function store<T>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
) {
  return new Promise<T>((resolve, reject) => {
    const req = indexedDB.open("panfang.photoWorks", 1)
    req.onupgradeneeded = () =>
      req.result.createObjectStore("albums", { keyPath: "id" })
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction("albums", mode)
      tx.onabort = () => reject(tx.error)
      const result = run(tx.objectStore("albums"))
      tx.oncomplete = () => resolve(result.result)
      db.close()
    }
  })
}

export function PhotoWorks() {
  const ctx = useAppCtx()
  const [works, setWorks] = useState<Work[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    void store<Work[]>("readonly", (s) => s.getAll())
      .then((rows) =>
        setWorks(
          rows
            .sort((a, b) => b.updated - a.updated)
            .map((w) => ({ ...w, images: w.images.slice(0, 1) })),
        ),
      )
      .catch(() => ctx.showToast("无法读取本地作品", "error"))
  }, [])
  if (!works.length) return null
  return (
    <section className="mt-6 rounded-3xl bg-[var(--pf-card)] pf-card-border overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer pf-press"
      >
        <span className="flex items-center gap-2.5 pf-fs-15 font-semibold text-[var(--pf-ink)]">
          <Images aria-hidden="true" className="size-5 text-[var(--pf-primary)]" />
          我的作品
        </span>
        <span className="flex items-center gap-2 pf-fs-13 text-[var(--pf-muted)] tabular-nums">
          {works.length} 个
          <CaretDown aria-hidden="true" className={`size-3.5 motion-safe:transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      <Reveal open={open}>
        <div className="border-t border-[var(--pf-bg-8)] px-3 py-4">
          <PreviewGrid columns={3} maxWidth={PREVIEW_MAX_H}>
            {cellWidth => works.map(({ id, face, images, cover }) => {
              const [w, h] = face.screen
              const naturalW = Math.max(1, Math.round((w * PREVIEW_MAX_H) / h))
              const previewW = Math.min(naturalW, cellWidth)
              const previewH = Math.max(1, Math.round((previewW * h) / w))
              return (
                <button
                  key={id}
                  type="button"
                  className="w-full min-w-0 flex flex-col items-center cursor-pointer pf-press"
                  onClick={() =>
                    ctx.openPhotoTrial(
                      ctx.marketFaces.find(
                        (f) => f.id === face.id && f.watchfaceId === face.watchfaceId,
                      ) ?? face,
                      id,
                    )
                  }
                >
                  <DialPreviewFrame screen={face.screen} width={previewW} height={previewH}>
                    <img src={cover || images[0]} className="size-full" alt="" loading="lazy" decoding="async" />
                  </DialPreviewFrame>
                  <span className="mt-2 w-full pf-fs-13 font-semibold text-[var(--pf-ink)] leading-snug truncate text-center">
                    {face.name}
                  </span>
                </button>
              )
            })}
          </PreviewGrid>
        </div>
      </Reveal>
    </section>
  )
}

export default function PhotoTrialPage({ face }: { face: MarketFace }) {
  const ctx = useAppCtx()
  const { ownedPaid, ownedVariant, compatible, blockedHere, firmwareReason } =
    marketInstallState(face, ctx)
  const locked = isPaidMarketFace(face) && !ownedPaid
  const [unlock, setUnlock] = useState(false)
  const [more, setMore] = useState(false)
  const [remove, setRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [images, setImages] = useState<string[]>([])
  const lastPack = useRef("")
  const settings = useRef(
    new Map<string, ReturnType<typeof ctx.snapshotAlbumLayers>>(),
  )
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [native, setNative] = useState<AlbumStyle[]>([])
  const [picks, setPicks] = useState<Picks>({})
  const [editing, setEditing] = useState(false)
  const [active, setActive] = useState(0)
  const [styleIndex, setStyleIndex] = useState(0)
  const [index, setIndex] = useState(0)
  const [id] = useState(
    () =>
      ctx.trialWorkId || crypto.getRandomValues(new Uint32Array(4)).join("-"),
  )
  const [detail, setDetail] = useState(!!ctx.trialWorkId)
  const [manifest, setManifest] = useState<ShowcaseManifest | null>(null)
  const [w, h] = face.screen
  const back = () => ctx.goBackOr("photo-templates")
  useEffect(() => {
    let stale = false
    void readStyles(face.watchfaceId || "")
      .then((list) => {
        if (!stale) setNative(list)
      })
      .catch(() => {
        if (!stale) setFailed(true)
      })
    if (!packs[face.watchfaceId || ""])
      void prefetchMarketShowcase(face.showcaseUrl).then((m) => {
        if (!stale && m?.screen[0] === w && m.screen[1] === h) setManifest(m)
      })
    if (ctx.trialWorkId)
      void store<Work>("readonly", (s) => s.get(id))
        .then((work) => {
          if (!stale) {
            setImages(work.images)
            setPicks(work.picks ?? {})
            setStyleIndex(work.styleIndex ?? 0)
          }
        })
        .catch(() => {
          if (!stale) {
            ctx.showToast("作品读取失败", "error")
            back()
          }
        })
    return () => {
      stale = true
    }
  }, [face, id])
  useEffect(() => {
    if (!locked) setUnlock(false)
  }, [locked])
  useEffect(() => {
    if (!detail && ready && ctx.genPlan) ctx.drawGenPreview()
  }, [detail, ready, native, ctx.genPlan])
  const pane =
    manifest?.panes.find((p) => p.kind === "photo") ??
    manifest?.panes.find((p) => p.kind === "gallery") ??
    manifest?.panes.find((p) => p.kind === "video")
  const fallback = pane?.styles.filter((s) => s.plate || s.timeUrl) ?? []
  const style = fallback[styleIndex]
  const current = native[styleIndex]
  const packId = current?.watchfaceId || face.watchfaceId || ""
  const isZeroUi = packs[packId]?.group === "零UI-照片表盘"
  const zeroUiSpec = isZeroUi ? ZERO_UI_STYLES[styleIndex] ?? ZERO_UI_STYLES[0] : null
  const prevZeroUiStyle = useRef<number | null>(null)
  const applyZeroUiStyle = (targetIdx: number, prevIdx: number | null) => {
    const cfg = ctx.genPlan?.config
    if (!cfg) return
    const spec = ZERO_UI_STYLES[targetIdx] ?? ZERO_UI_STYLES[0]
    const prevSpec = prevIdx != null ? (ZERO_UI_STYLES[prevIdx] ?? ZERO_UI_STYLES[0]) : null
    if (!spec.frames.includes((ctx.genColor ?? -1) as never)) {
      ctx.setGenColor(spec.defaultFrame)
    }
    const bgIdx = cfg.photos.findIndex(
      (ph) => ph.base === "canvas" && ph.id === "bg",
    )
    if (bgIdx < 0) return
    const bgPhoto = cfg.photos[bgIdx]
    bgPhoto.controls.blur.default = spec.blur
    bgPhoto.controls.darken.default = spec.darken
    const cur = ctx.genEffParams[bgIdx]
    const hasBgPhoto = !!ctx.genLayers[bgIdx]?.full
    const curFill = (cur?.fill || "").toUpperCase()
    const patch: Partial<typeof cur> = {}
    if (
      !prevSpec ||
      (cur?.blur === prevSpec.blur && cur?.darken === prevSpec.darken) ||
      (cur?.blur == null && cur?.darken == null)
    ) {
      patch.blur = spec.blur
      patch.darken = spec.darken
    }
    if (!hasBgPhoto) {
      if (!spec.solid) {
        ctx.setGenSolidMode(bgIdx, false)
      } else if (!curFill || ZERO_UI_SOLIDS.has(curFill)) {
        patch.fill = spec.solid
      }
    }
    if (Object.keys(patch).length > 0) ctx.setGenParam(bgIdx, patch)
  }
  useEffect(() => {
    if (!ready || !isZeroUi) return
    applyZeroUiStyle(styleIndex, prevZeroUiStyle.current)
    prevZeroUiStyle.current = styleIndex
  }, [ready, isZeroUi, styleIndex])
  useEffect(() => {
    let stale = false
    setReady(false)
    const last = lastPack.current
    if (last && last !== packId && ctx.genPlan?.watchfaceId === last) {
      settings.current.set(last, ctx.snapshotAlbumLayers())
    }
    void ctx
      .loadGenPlan(packId, w, h, { width: w, height: h }, () => stale, true)
      .then(() => {
        if (stale) return
        const prior = settings.current.get(packId)
        if (prior) ctx.restoreAlbumLayers(prior)
        lastPack.current = packId
        setReady(true)
      })
    return () => {
      stale = true
    }
  }, [packId, w, h])
  const slots = current?.slots ?? []
  const selection = picks[styleIndex] ?? {}
  const selectedSlot = slots.find((s) => s.slot_index === active) ?? slots[0]
  const urls = slots
    .map((s) => s.variants[selection[s.slot_index] ?? 0]?.overlay_url)
    .filter(Boolean) as string[]
  const overlay = current
    ? current.plate
    : style?.plate || style?.timeUrl || null
  const layers = urls.map((url, i) => (
    <img
      key={i}
      src={url}
      alt=""
      draggable={false}
      className="absolute inset-0 size-full pointer-events-none"
    />
  ))
  const styles = native.length
    ? native.map((s, i) => ({
        id: String(i),
        name: "样式 " + (i + 1),
        thumbUrl: s.thumbUrl,
        backdrop: isZeroUi ? undefined : "linear-gradient(140deg,#66778f,#aa9390)",
        screen: face.screen,
      }))
    : fallback.map((s, i) => ({
        id: String(i),
        name: s.label || "样式 " + (i + 1),
        thumbUrl: s.imageUrl || s.plate || s.timeUrl,
        screen: face.screen,
      }))
  const visibleFrameColors = zeroUiSpec
    ? (ctx.genPlan?.config?.frame?.colors ?? []).filter((c) =>
        (zeroUiSpec.frames as readonly number[]).includes(c.i),
      )
    : undefined
  const gallery = failed ? (
    <p className="pf-note text-center">样式未加载，仅可预览壁纸，请重新打开</p>
  ) : (
    <StyleGallery
      items={styles}
      activeId={String(styleIndex)}
      onSelect={(key) => {
        const next = Number(key)
        if (next === styleIndex || busy) return
        setEditing(false)
        setStyleIndex(next)
        setActive(0)
      }}
    />
  )
  const tools = {
    gallery,
    frameColors: visibleFrameColors,
    backgroundPresets: zeroUiSpec?.solid ? [zeroUiSpec.solid] : undefined,
    editing,
    thumbnails: layers,
    layers: (
      <>
        {layers}
        {editing && selectedSlot && (
          <SlotCanvasOverlay
            slots={slots}
            activeSlotIndex={selectedSlot.slot_index}
            canvasW={w}
            canvasH={h}
            onSelectSlot={setActive}
          />
        )}
      </>
    ),
    pill: !editing && slots.length > 0 && (
      <SlotPreviewPill
        active={editing}
        count={slots.length}
        customized={Object.values(selection).some(Boolean)}
        onToggle={() => setEditing(!editing)}
      />
    ),
    panel: selectedSlot && (
      <SlotPreviewPanel
        slots={slots}
        activeSlotIndex={selectedSlot.slot_index}
        canvasW={w}
        canvasH={h}
        selection={selection}
        resolveUrl={(url) => url}
        onSelectSlot={setActive}
        onSelectVariant={(slot, variant) =>
          setPicks((prev) => ({
            ...prev,
            [styleIndex]: { ...prev[styleIndex], [slot]: variant },
          }))
        }
        onResetAll={() => setPicks((prev) => ({ ...prev, [styleIndex]: {} }))}
        onDone={() => setEditing(false)}
      />
    ),
  }
  const finish = async (show: boolean) => {
    if (busy || !ctx.genPlan?.config) return
    if (ctx.genPartial)
      return ctx.showToast("还有图层未完成，请补齐照片或颜色", "info")
    setBusy(true)
    try {
      const png = ctx.genPendingEdit ? await ctx.genRenderOnce() : null
      if (ctx.genPendingEdit && !png) throw Error()
      const next = png ? ["data:image/png;base64," + png, ...images] : images
      if (!next.length) return
      const canvas = document.createElement("canvas")
      canvas.width = w
      canvas.height = h
      const painter = canvas.getContext("2d")
      for (const src of [next[0], ...(current ? [overlay, ...urls] : [])]) {
        if (!src) continue
        const img = new Image()
        img.src = src
        await img.decode()
        painter?.drawImage(img, 0, 0, w, h)
      }
      const cover = canvas.toDataURL("image/webp", 0.9)
      await store("readwrite", (s) =>
        s.put({
          id,
          face,
          images: next,
          styleIndex,
          picks,
          cover,
          updated: Date.now(),
        }),
      )
      setImages(next)
      setIndex(0)
      if (png) {
        settings.current.clear()
        ctx.resetGenEditing(ctx.genPlan.config)
        if (isZeroUi) {
          prevZeroUiStyle.current = null
          setTimeout(() => applyZeroUiStyle(styleIndex, null), 0)
        }
      }
      if (show) {
        setEditing(false)
        setDetail(true)
      }
    } catch {
      ctx.showToast("壁纸未保存，请检查存储空间和相框素材后重试", "error")
    } finally {
      setBusy(false)
    }
  }
  if (
    !detail &&
    ready &&
    !ctx.genPlanError &&
    ctx.genPlan?.config &&
    (!packs[packId] || current || failed)
  )
    return (
      <AppContext.Provider
        value={{
          ...ctx,
          currentStep: "photo_generator",
          quickAppGenTarget: null,
          wallpapers: images,
          genSessionMade: images.length,
          genOverlayUrl: overlay,
          genRendering: busy,
          genDirty: !!images.length || ctx.genPendingEdit,
          goBackOr: back,
          handleGenerateWallpaper: () => finish(false),
          saveGenWallpapers: () => finish(true),
        }}
      >
        <WallpaperGenPage trial tools={tools} />
      </AppContext.Provider>
    )
  if (!detail || !images.length)
    return (
      <div className="flex-1 flex flex-col">
        <TopBar title={face.name} onBack={back} />
        <p className="m-auto pf-note px-6">
          {ctx.genPlanError || "正在读取作品…"}
        </p>
      </div>
    )
  const previewLayers = (image: string, alt = "") => (
    <>
      <img
        src={image}
        alt={alt}
        className="absolute inset-0 size-full"
      />
      {!current && style?.scrim && (
        <div className="absolute inset-0" style={{ background: style.scrim }} />
      )}
      {overlay && (
        <img src={overlay} alt="" className="absolute inset-0 size-full" />
      )}
      {layers}
      {!current &&
        style?.slots?.map((slot, i) => {
          const url = (slot.variantUrls ?? pane?.widgets)?.[
            slot.defaultWidget ?? 0
          ]
          return (
            url && (
              <img
                key={i}
                src={url}
                alt=""
                className="absolute"
                style={{
                  left: (slot.x / w) * 100 + "%",
                  top: (slot.y / h) * 100 + "%",
                  width: (slot.w / w) * 100 + "%",
                  height: (slot.h / h) * 100 + "%",
                }}
              />
            )
          )
        })}
    </>
  )
  const preview = (height: number) => (
    <DialPreviewFrame
      screen={face.screen}
      width={Math.round((height * w) / h)}
      height={height}
      onClick={() => setIndex((i) => (i + 1) % images.length)}
    >
      {previewLayers(images[index], "作品预览")}
    </DialPreviewFrame>
  )
  const thumbH = 64
  const thumbW = Math.max(20, Math.round((thumbH * w) / h))
  const ringRadius = previewCornerRadius(face.screen, thumbW) + 3
  const proceed = () => {
    if (locked) return setUnlock(true)
    if (!ctx.isDeviceConnected) return ctx.openDeviceDrawer()
    if (
      blockedHere ||
      !compatible ||
      firmwareReason ||
      (ownedPaid && !ownedVariant)
    )
      return ctx.showToast("这款表盘与当前设备不匹配，请重新选择", "info")
    ctx.trialLayoutRef.current = current
      ? {
          watchfaceId: packId,
          theme: Number(current.id),
          choices: Object.fromEntries(
            slots.map((slot) => {
              const v = slot.variants[selection[slot.slot_index] ?? 0] as {
                action?: number
              }
              return [slot.slot_index, v?.action ?? -1]
            }),
          ),
        }
      : null
    ctx.trialAlbumRef.current = images
    ctx.setPhotoInstallAsk({
      face,
      ownedPaid,
      ownedVariant: ownedVariant ?? undefined,
      reinstall: false,
    })
  }
  return (
    <WorkDetailPage
      title={face.name}
      onBack={back}
      preview={preview(
        Math.round(
          Math.min(
            360,
            window.innerHeight * 0.46,
            ((window.innerWidth - 88) * h) / w,
            Math.max(
              156,
              window.innerHeight -
                300 -
                (images.length > 1 ? 80 : 0) -
                (styles.length > 1 ? 110 : 0),
            ),
          ),
        ),
      )}
      statusBanner={
        <>
          {images.length > 1 && (
            <div className="flex gap-3 max-w-full overflow-x-auto no-scrollbar p-2">
              {images.map((url, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={"壁纸 " + (i + 1)}
                  aria-pressed={i === index}
                  onClick={() => setIndex(i)}
                  style={{ borderRadius: ringRadius }}
                  className={`p-[2.5px] shrink-0 transition-all cursor-pointer pf-press ${i === index ? "ring-2 ring-[var(--pf-primary)]" : ""}`}
                >
                  <DialPreviewFrame screen={face.screen} width={thumbW} height={thumbH}>
                    {previewLayers(url)}
                  </DialPreviewFrame>
                </button>
              ))}
            </div>
          )}
          <span className="pf-note">
            {!overlay && !urls.length ? "仅展示合成壁纸 · " : ""}
            已保存至我的作品
          </span>
        </>
      }
      primaryLabel={
        locked ? "解锁并安装" : ctx.isDeviceConnected ? "安装" : "连接设备"
      }
      onPrimaryClick={proceed}
      secondaryLabel="继续制作"
      onSecondaryClick={() => setDetail(false)}
      storageTitle="相册作品"
      storageTotalText={images.length + " 张壁纸"}
      storageRows={[]}
      moreOpen={more}
      setMoreOpen={setMore}
      onRequestDelete={() => setRemove(true)}
      extraOverlay={
        <>
          <ConfirmDialog
            open={remove}
            title="删除这组壁纸？"
            confirmLabel="删除"
            danger
            onCancel={() => setRemove(false)}
            onConfirm={() =>
              void store("readwrite", (s) => s.delete(id))
                .then(back)
                .catch(() => ctx.showToast("删除失败", "error"))
            }
          />
          <UnlockSheet
            open={unlock}
            title={face.name}
            paidBound={ctx.paidBound}
            preview={unlock && preview(124)}
            onClose={() => setUnlock(false)}
            onBuy={() => ctx.openMarketPurchase(face)}
            onOpenPaid={() => {
              ctx.afterBindRef.current = "photo"
              ctx.goPaidBindPage()
            }}
            onRefresh={async () => {
              const products = await ctx.refreshPaidProductsBg()
              if (!products) throw Error()
              return !!findOwnedPaidForMarketFace(face, products)
            }}
            showToast={ctx.showToast}
          />
        </>
      }
    />
  )
}
