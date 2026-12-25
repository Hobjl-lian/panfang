import { motionList, usePreviewMotion } from "./hooks/listMotion"
import { usePageMotion } from "./hooks/usePageMotion"
import { PreviewGrid, usePreviewHeight } from "./components/PageElements"
import { useCreatorMarketFaces } from "./app/useCreatorMarketFaces"
import AwosCover from "./components/AwosCover"
import CollectionCover from "./components/CollectionCover"
/**
 * 景深表盘制作页。
 *
 * 首页 → 我的作品 → 作品详情 → 选择模板 → 编辑。
 * 预览四层 = 底图 + 时间叠层 + 前景 + 组件叠层；作品留档由 Rust 侧加密保存。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { PointerEvent as ReactPointerEvent } from "react"
import {
  ArrowCounterClockwise,
  ArrowsOutSimple,
  Broom,
  CaretRight,
  CheckCircle,
  CircleNotch,
  Circle,
  Cpu,
  DeviceMobile,
  Drop,
  Eraser,
  Eye,
  ImageSquare,
  Images,
  Check,
  PaintBrush,
  Plus,
  Sparkle,
  Stack,
  SunDim,
} from "@phosphor-icons/react"
import {
  ActionSheet,
  BottomBar,
  BusyOverlay,
  UnsavedChangesSheet,
  ConfirmDialog,
  CreatorHomePage,
  CreatorShowcaseCarousel,
  TrialBadge,
  TrialCanvasPicker,
  FlipToggleRow,
  MediaPicker,
  EditorCard,
  EditorResetButton,
  PfButton,
  PfPillButton,
  SlotCanvasOverlay,
  SlotPreviewPanel,
  SlotPreviewPill,
  StyleGallery,
  TOPBAR_H,
  TopBar,
  UnlockSheet,
  WorkDetailPage,
  WorksGridPage,
  buildSlotPicks,
  editableSlotsOf,
  groupWorksByDevice,
  hasCustomSlotPick,
  selectedVariantOf,
  slotSelectionFromPicks,
  worksGridColsForCanvas,
  worksGridLayout,
} from "./components"
import type { PreviewSlot, SlotPick } from "./components"
import DialPreviewFrame, { previewCornerRadius } from "./DialPreviewFrame"
import { drawExtendedPhotoBackground } from "./canvasBlur"
import { GenSlider } from "./Slider"
import { invoke, listen } from "./tauri"
import { useWatchfaceDeviceScreen } from "./app/useWatchfaceDeviceScreen"
import {
  resetScroll,
  resetScrollGroup,
  useScrollMemory,
} from "./useScrollMemory"

const API_BASE = "https://api.hobjl-shop.top"
const ASSET_CACHE = "v=2"
const CAPTURE_SIDE = 1600
const MAX_MASK_HISTORY = 20
const EMPTY_SLOTS: PreviewSlot[] = []
const EMPTY_SLOT_SELECTION: Record<number, number> = {}

type Screen = "home" | "projects" | "project" | "templates" | "edit" | "mask_edit"
type MaskTool = "paint" | "erase"

const SCREEN_SCROLL_KEYS: Record<Screen, string> = {
  home: "depth:home",
  projects: "depth:projects",
  project: "depth:project",
  templates: "depth:templates",
  edit: "depth:edit",
  mask_edit: "depth:mask_edit",
}

type DepthStyle = {
  id: string
  name?: string
  device?: string
  screen?: [number, number] | number[]
  bg_idx: number
  fg_idx: number
  bin_bytes?: number
  bin_sha256: string
  time_overlay_url: string
  widgets_overlay_url: string
  /** 与时间/小组件同高的静态叠层（可选，走 slots 的新模板才有） */
  static_overlay_url?: string | null
  /** 可切换组件槽位；老模板没有该字段时退回 time/widgets 两层 */
  slots?: PreviewSlot[]
  thumb_url: string
}

type TemplatesState = {
  canvases?: [number, number][]
  unlocked: boolean
  unlock_product_name?: string
  afdian_url?: string
  items: DepthStyle[]
}

type ModelStatus = {
  downloaded: boolean
  downloadBytes?: number
  needsUpdate?: boolean
  size?: number
  res?: number
  recommended_res?: number
  available?: boolean
  remote?: {
    size?: number
    model?: { size?: number }
  } | null
}

type DepthParams = {
  scale?: number
  rotation?: number
  blur?: number
  darken?: number
  offsetX?: number
  offsetY?: number
  depthOn?: boolean
  flipX?: boolean
  flipY?: boolean
  slotPicks?: SlotPick[]
}

type DepthProject = {
  id: string
  title?: string
  template_name?: string
  style_id?: string
  style_name?: string
  device?: string
  canvas_w?: number
  canvas_h?: number
  bg_idx?: number
  fg_idx?: number
  template_sha256?: string
  watchface_id?: string
  created_at?: number
  updated_at?: number
  has_bin?: boolean
  bin_bytes?: number
  params?: DepthParams | string
  preview_b64?: string
}

type PhotoState = {
  img: HTMLImageElement
  url: string
  b64: string
}

type Geom = {
  iw: number
  ih: number
  s: number
  dw: number
  dh: number
  maxX: number
  maxY: number
  cx: number
  cy: number
  rad: number
  flipX: boolean
  flipY: boolean
}

type Props = {
  onBack: () => void
  deviceAddr: string
  deviceName?: string
  deviceModel?: string
  deviceConnected: boolean
  /** 从表盘管理页点某个已装的景深作品进来时，直接打开这个作品 */
  initialProjectId?: string
  /** 从编辑页或安装完成浮层快捷进入时，直接落到「选择模板」页 */
  initialCanvas?: [number, number]
  initialScreen?: "home" | "templates"
  paidBound?: boolean
  onOpenPaid?: () => void
  onInstalled?: () => void
  /** 统一安装通道：把安装任务交给全局底部浮层，进度/成功/失败由宿主统一呈现 */
  onInstallTask?: (task: {
    name: string
    kind?: "watchface" | "quickapp"
    run: () => Promise<void>
    onSuccess?: () => void
  }) => Promise<boolean>
  backGuardRef?: { current: (() => boolean) | null }
  onInternalDepthChange?: (delta: number) => void
  showToast(msg: string, kind?: "success" | "info" | "error"): void
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function shortError(e: unknown): string {
  const original = String(e instanceof Error ? e.message : e)
  const raw = original.replace(/^Error:\s*/i, "").trim()
  // 原始异常留在控制台，界面只给能照做的下一步
  console.error("[depth]", e)
  const low = raw.toLowerCase()

  // 网络 / 服务端抖动
  if (/timeout|network|fetch|connection|dns|502|503|超时|网络/.test(low)) {
    return "网络不太稳，请稍后再试"
  }
  // 抠图模型或推理链路的底层异常
  if (/模型不存在/.test(raw)) return "请先下载抠图组件"
  if (/ort_|onnx|memory|\boom\b|segment|抠图/.test(low)) {
    return "抠图失败，请换一张清晰照片重试"
  }
  if (/model/.test(low)) return "请先下载抠图组件"

  // 纯英文或框架异常不直接甩给普通用户
  const hasCjk = /[\u4e00-\u9fff]/.test(raw)
  if (!hasCjk || /error\s*:/i.test(original)) {
    return "操作未完成，请重试"
  }
  const line = raw.split("\n")[0].trim() || raw
  return line.length > 40 ? line.slice(0, 40) : line
}

function absUrl(raw?: string): string {
  const s = (raw || "").trim()
  if (!s) return ""
  if (/^https?:\/\//i.test(s)) return s
  return `${API_BASE}${s.startsWith("/") ? "" : "/"}${s}`
}

/** 服务端静态叠层带版本号：AWOS 样式改版后旧缓存立刻失效 */
function assetUrl(raw?: string): string {
  const s = absUrl(raw)
  if (!s) return ""
  return `${s}${s.includes("?") ? "&" : "?"}${ASSET_CACHE}`
}

function sizeText(n?: number): string {
  const v = Number(n) || 0
  if (v <= 0) return "—"
  if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`
  if (v >= 1024) return `${Math.round(v / 1024)} KB`
  return `${v} B`
}

function fitSize(
  w: number,
  h: number,
  maxW: number,
  maxH: number,
): { w: number; h: number } {
  const k = Math.min(maxW / w, maxH / h)
  return {
    w: Math.max(1, Math.round(w * k)),
    h: Math.max(1, Math.round(h * k)),
  }
}

function styleThumbSize(
  cw: number,
  ch: number,
  maxW = 84,
  maxH = 116,
): { w: number; h: number } {
  return fitSize(cw, ch, maxW, maxH)
}

/** 预览图与画布保持同一比例：最长边不超过 360，长条屏 / 方屏都不会被拉变形 */
function previewSize(w: number, h: number): { w: number; h: number } {
  const k = Math.min(1, 360 / Math.max(w, h))
  return {
    w: Math.max(16, Math.round(w * k)),
    h: Math.max(16, Math.round(h * k)),
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error("图片读取失败"))
    img.src = src
  })
}

/** 画布变换唯一算法：编辑页与作品重建共用，保证缩放 / 旋转 / 位移完全一致 */
function computeGeom(
  iwRaw: number,
  ihRaw: number,
  cw: number,
  ch: number,
  scale: number,
  offsetX: number,
  offsetY: number,
  rotation: number,
  flipX = false,
  flipY = false,
): Geom {
  const iw = iwRaw > 0 ? iwRaw : cw
  const ih = ihRaw > 0 ? ihRaw : ch
  const cover = Math.max(cw / iw, ch / ih)
  const s = cover * scale
  const dw = iw * s
  const dh = ih * s
  const maxX = Math.max(cw * 0.45, Math.abs(dw - cw) / 2 + cw * 0.35)
  const maxY = Math.max(ch * 0.48, Math.abs(dh - ch) / 2 + ch * 0.38)
  return {
    iw,
    ih,
    s,
    dw,
    dh,
    maxX,
    maxY,
    cx: cw / 2 + offsetX * maxX,
    cy: ch / 2 + offsetY * maxY,
    rad: (rotation * Math.PI) / 180,
    flipX: !!flipX,
    flipY: !!flipY,
  }
}

function readFileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("照片读取失败"))
    reader.readAsDataURL(file)
  })
}

function toB64(c: HTMLCanvasElement): string {
  const url = c.toDataURL("image/png")
  return url.slice(url.indexOf(",") + 1)
}

function dataUrlB64(url: string): string {
  const i = url.indexOf(",")
  return i >= 0 ? url.slice(i + 1) : url
}

function cloneCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement("canvas")
  c.width = Math.max(1, src.width)
  c.height = Math.max(1, src.height)
  c.getContext("2d")?.drawImage(src, 0, 0)
  return c
}

function readParams(raw: unknown): DepthParams {
  let v = raw
  if (typeof v === "string") {
    try {
      v = JSON.parse(v)
    } catch {
      return {}
    }
  }
  return v && typeof v === "object" ? v as DepthParams : {}
}

function paramNum(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/**
 * 底图统一走边缘色彩延展：照片盖满时保持原样，缩小或下移露边时
 * 用照片最外圈像素做柔和延展并羽化衔接，模糊与压暗都在同一张画布上完成。
 */
function paintBg(
  c: HTMLCanvasElement,
  cw: number,
  ch: number,
  photo: HTMLImageElement | null,
  geom: Geom | null,
  blur: number,
  darken: number,
) {
  if (c.width !== cw) c.width = cw
  if (c.height !== ch) c.height = ch
  const ctx = c.getContext("2d")
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.filter = "none"
  ctx.clearRect(0, 0, cw, ch)
  ctx.fillStyle = "#000000"
  ctx.fillRect(0, 0, cw, ch)
  if (photo && geom) {
    drawExtendedPhotoBackground(ctx, cw, ch, photo, geom, blur, darken)
  }
}

function paintFg(
  c: HTMLCanvasElement,
  cw: number,
  ch: number,
  photo: HTMLImageElement | null,
  mask: HTMLCanvasElement | null,
  geom: Geom | null,
  visible: boolean,
) {
  if (c.width !== cw) c.width = cw
  if (c.height !== ch) c.height = ch
  const ctx = c.getContext("2d")
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.filter = "none"
  ctx.globalCompositeOperation = "source-over"
  ctx.clearRect(0, 0, cw, ch)
  if (!visible || !photo || !mask || !geom) return
  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.translate(geom.cx, geom.cy)
  ctx.rotate(geom.rad)
  ctx.scale(geom.flipX ? -1 : 1, geom.flipY ? -1 : 1)
  // 先铺原图：涂抹取回的始终是照片真实彩色像素
  ctx.drawImage(photo, -geom.dw / 2, -geom.dh / 2, geom.dw, geom.dh)
  // 再用蒙版 alpha 裁出前景，等同 Photoshop 图层蒙版
  ctx.globalCompositeOperation = "destination-in"
  ctx.drawImage(mask, -geom.dw / 2, -geom.dh / 2, geom.dw, geom.dh)
  ctx.restore()
  ctx.globalCompositeOperation = "source-over"
}

/** 画布像素 → 蒙版像素（沿前景的缩放、旋转与位移反算） */
function canvasPointToMask(
  px: number,
  py: number,
  mc: HTMLCanvasElement,
  geom: Geom,
): { x: number; y: number } {
  const dx = px - geom.cx
  const dy = py - geom.cy
  const cos = Math.cos(-geom.rad)
  const sin = Math.sin(-geom.rad)
  const rx = dx * cos - dy * sin
  const ry = dx * sin + dy * cos
  // 先按翻转镜像还原局部坐标，再换算到原图 / 蒙版像素
  const u = (rx * (geom.flipX ? -1 : 1)) / geom.s + geom.iw / 2
  const v = (ry * (geom.flipY ? -1 : 1)) / geom.s + geom.ih / 2
  return {
    x: (u / geom.iw) * mc.width,
    y: (v / geom.ih) * mc.height,
  }
}

/** 圆头笔刷落点：涂抹补 alpha，擦除按距离衰减 alpha */
function stampMask(
  mc: HTMLCanvasElement,
  mx: number,
  my: number,
  radius: number,
  tool: MaskTool,
) {
  const ctx = mc.getContext("2d", { willReadFrequently: true })
  if (!ctx) return
  const r = Math.max(0.6, radius)
  const x0 = Math.max(0, Math.floor(mx - r))
  const y0 = Math.max(0, Math.floor(my - r))
  const x1 = Math.min(mc.width, Math.ceil(mx + r) + 1)
  const y1 = Math.min(mc.height, Math.ceil(my + r) + 1)
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0 || h <= 0) return
  const img = ctx.getImageData(x0, y0, w, h)
  const data = img.data
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const dx = x0 + xx - mx
      const dy = y0 + yy - my
      const dist = Math.sqrt(dx * dx + dy * dy)
      if (dist > r) continue
      const a = Math.round(255 * clamp((1 - dist / r) * 1.5, 0, 1))
      const idx = (yy * w + xx) * 4 + 3
      if (tool === "paint") {
        if (a > data[idx]) data[idx] = a
      } else {
        data[idx] = Math.round(data[idx] * (1 - a / 255))
      }
    }
  }
  ctx.putImageData(img, x0, y0)
}

function alphaSnapshot(mc: HTMLCanvasElement): Uint8Array | null {
  const ctx = mc.getContext("2d", { willReadFrequently: true })
  if (!ctx) return null
  const data = ctx.getImageData(0, 0, mc.width, mc.height).data
  const alpha = new Uint8Array(mc.width * mc.height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3]
  return alpha
}

function applyAlphaSnapshot(mc: HTMLCanvasElement, alpha: Uint8Array) {
  const ctx = mc.getContext("2d", { willReadFrequently: true })
  if (!ctx) return
  const img = ctx.getImageData(0, 0, mc.width, mc.height)
  for (let i = 0; i < alpha.length && i < img.data.length / 4; i++) {
    img.data[i * 4 + 3] = alpha[i]
  }
  ctx.putImageData(img, 0, 0)
}

/** 快速蒙版式前景高亮：保留蒙版 alpha，统一染成半透明玫瑰红 */
function paintMaskHighlight(
  c: HTMLCanvasElement,
  cw: number,
  ch: number,
  mask: HTMLCanvasElement | null,
  geom: Geom | null,
) {
  if (c.width !== cw) c.width = cw
  if (c.height !== ch) c.height = ch
  const ctx = c.getContext("2d")
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.filter = "none"
  ctx.globalCompositeOperation = "source-over"
  ctx.clearRect(0, 0, cw, ch)
  if (!mask || !geom) return
  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.translate(geom.cx, geom.cy)
  ctx.rotate(geom.rad)
  ctx.scale(geom.flipX ? -1 : 1, geom.flipY ? -1 : 1)
  ctx.drawImage(mask, -geom.dw / 2, -geom.dh / 2, geom.dw, geom.dh)
  ctx.restore()
  ctx.globalCompositeOperation = "source-in"
  ctx.fillStyle = "rgba(244, 63, 94, 0.48)"
  ctx.fillRect(0, 0, cw, ch)
  ctx.globalCompositeOperation = "source-over"
}

const cachedDepthTemplates = new Map<string, TemplatesState>()

export default function DepthWatchface({
  onBack,
  deviceAddr,
  deviceName,
  deviceModel,
  deviceConnected,
  initialProjectId,
  initialCanvas,
  initialScreen,
  paidBound,
  onOpenPaid,
  onInstalled,
  onInstallTask,
  backGuardRef,
  onInternalDepthChange,
  showToast,
}: Props) {
  const { screen: resolvedScreen, resolving: resolvingScreen, message: unsupportedDeviceMessage, ensureCurrentScreen } =
    useWatchfaceDeviceScreen(deviceAddr, deviceModel ?? "", deviceName ?? "", deviceConnected)
  const firstScreen: Screen = initialProjectId
    ? "project"
    : initialScreen === "templates"
      ? "templates"
      : "home"
  const [screen, setScreen] = useState<Screen>(firstScreen)
  const marketFaces = useCreatorMarketFaces(screen === "home", `${deviceConnected}:${deviceAddr}:${deviceModel}`)
  const { seq: screenSeq, className: screenAnimClass, move: moveScreen } = usePageMotion()
  const screensRef = useRef<Screen[]>([firstScreen])
  const openedFromDialRef = useRef("")

  const [booting, setBooting] = useState(true)
  const [loadingTemplates, setLoadingTemplates] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [model, setModel] = useState<ModelStatus | null>(null)
  const initialCanvasKey = (resolvedScreen ?? [336, 480]).join("x")
  const [templates, setTemplates] = useState<TemplatesState | null>(() => cachedDepthTemplates.get(initialCanvasKey) ?? null)
  const [styleId, setStyleId] = useState(() => cachedDepthTemplates.get(initialCanvasKey)?.items?.[0]?.id || "")
  const [fallbackStyle, setFallbackStyle] = useState<DepthStyle | null>(null)
  // 组件预览选择按样式 ID 记忆，各槽位默认第 0 个变体
  const [slotSelectionByStyle, setSlotSelectionByStyle] = useState<
    Record<string, Record<number, number>>
  >({})
  const [slotEditOpen, setSlotEditOpen] = useState(false)
  const [activeSlotIndex, setActiveSlotIndex] = useState<number | null>(null)

  const [projects, setProjects] = useState<DepthProject[]>([])
  const [loadingProjects, setLoadingProjects] = useState(true)
  const [currentProject, setCurrentProject] = useState<DepthProject | null>(
    null,
  )
  const [editingProjectId, setEditingProjectId] = useState("")
  const [manageMode, setManageMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchDeleteAsk, setBatchDeleteAsk] = useState(false)
  const [deleteAsk, setDeleteAsk] = useState(false)
  const [detailMoreOpen, setDetailMoreOpen] = useState(false)
  /** 未解锁作品在详情页点击安装时弹出确认托盘 */
  const [unlockAsk, setUnlockAsk] = useState(false)

  const [photo, setPhoto] = useState<PhotoState | null>(null)
  const [scale, setScale] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [offsetX, setOffsetX] = useState(0)
  const [offsetY, setOffsetY] = useState(0)
  const [blur, setBlur] = useState(0)
  const [darken, setDarken] = useState(0)
  const [flipX, setFlipX] = useState(false)
  const [flipY, setFlipY] = useState(false)
  const [depthOn, setDepthOn] = useState(true)
  const [hasFg, setHasFg] = useState(false)
  const [segmenting, setSegmenting] = useState(false)
  const [segmentError, setSegmentError] = useState("")
  const [maskVersion, setMaskVersion] = useState(0)

  const [maskTool, setMaskTool] = useState<MaskTool>("paint")
  const [brushSize, setBrushSize] = useState(18)
  const [maskView, setMaskView] = useState<"mask" | "preview">("mask")
  const [maskZoom, setMaskZoom] = useState(1)
  const [maskPan, setMaskPan] = useState({ x: 0, y: 0 })
  const [brushPreviewVisible, setBrushPreviewVisible] = useState(false)
  const [maskDraftVersion, setMaskDraftVersion] = useState(0)
  const [draftHistoryLen, setDraftHistoryLen] = useState(0)
  const [maskArea, setMaskArea] = useState({ w: 0, h: 0 })
  const [editDirty, setEditDirty] = useState(false)
  const [editDiscardAsk, setEditDiscardAsk] = useState(false)
  const [discardMaskAsk, setDiscardMaskAsk] = useState(false)

  const [downloading, setDownloading] = useState(false)
  const [downloadPct, setDownloadPct] = useState(0)
  const [saving, setSaving] = useState(false)
  const [building, setBuilding] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installPct, setInstallPct] = useState(0)
  const [installed, setInstalled] = useState(false)
  const [busy, setBusy] = useState("")

  const frameRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const fgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const photoInputRef = useRef<HTMLInputElement | null>(null)
  const replacedPhotoRef = useRef(false)
  const savingProjectRef = useRef(false)
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const originalMaskRef = useRef<HTMLCanvasElement | null>(null)
  const originalFgB64Ref = useRef("")
  const maskDirtyRef = useRef(false)
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const gestureRef = useRef<{
    kind: "pan"
    id: number
    x: number
    y: number
    ox: number
    oy: number
  } | { kind: "pinch"; dist: number; scale: number } | null>(null)
  const segmentTokenRef = useRef(0)

  const maskAreaRef = useRef<HTMLDivElement | null>(null)
  const maskFrameRef = useRef<HTMLDivElement | null>(null)
  const maskBgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const maskFgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const maskHighlightRef = useRef<HTMLCanvasElement | null>(null)
  const draftMaskRef = useRef<HTMLCanvasElement | null>(null)
  const draftHistoryRef = useRef<Uint8Array[]>([])
  const maskPointersRef = useRef(new Map<number, { x: number; y: number }>())
  const maskGestureRef = useRef<{
    kind: "pan"
    id: number
    x: number
    y: number
    px: number
    py: number
    zoom: number
  } | {
    kind: "pinch"
    dist: number
    zoom: number
    midX: number
    midY: number
    panX: number
    panY: number
  } | null>(null)
  const maskStrokeRef = useRef<{ id: number; x: number; y: number } | null>(null)
  const maskStrokeSnapshotRef = useRef<Uint8Array | null>(null)
  const maskZoomRef = useRef(1)
  const maskPanRef = useRef({ x: 0, y: 0 })
  const exitPoppedHistoryRef = useRef(false)
  const skipExitGuardRef = useRef(false)

  const [trialSize, setTrialSize] = useState<[number, number] | undefined>(initialCanvas)
  const [editingSize, setEditingSize] = useState<[number, number]>()
  const editing = screen === "edit" || screen === "mask_edit"
  const savedSize: [number, number] | undefined = screen === "project" && currentProject?.canvas_w && currentProject.canvas_h
    ? [currentProject.canvas_w, currentProject.canvas_h] : undefined
  const targetScreen: [number, number] = (editing && editingSize) || savedSize ||
    (!deviceConnected && trialSize) || resolvedScreen || [336, 480]
  const [cw, ch] = targetScreen
  const canvasKey = targetScreen.join("x")
  const canBrowse = editing || !!savedSize || (!resolvingScreen && (!deviceConnected || !!resolvedScreen))
  const items = (templates?.items ?? []).filter(st => !st.screen?.length || (st.screen[0] === cw && st.screen[1] === ch))
  const matchedStyle = items.find((s) => s.id === styleId) ?? null
  const currentStyle =
    matchedStyle ??
    (fallbackStyle && fallbackStyle.id === styleId
      ? fallbackStyle
      : (items[0] ?? null))
  const currentStyleIndex = currentStyle
    ? items.findIndex((s) => s.id === currentStyle.id)
    : -1
  // 编辑中的尺寸始终跟随作品，连接设备只改变安装校验。
  const galleryItems = items.filter(st => st.screen?.length)
  const styleTitle =
    currentStyleIndex >= 0
      ? `AWOS 样式 ${currentStyleIndex + 1}`
      : currentProject?.style_name
        ? `AWOS ${currentProject.style_name}`
        : "AWOS"
  const unlocked = !!templates?.unlocked
  const modelReady = !!model?.downloaded && !model?.needsUpdate
  const recRes = model?.recommended_res || model?.res || 512
  const modelBytes =
    model?.downloadBytes ||
    model?.remote?.size ||
    model?.remote?.model?.size ||
    (model?.available === false ? 0 : model?.size) ||
    0

  const timeUrl = assetUrl(currentStyle?.time_overlay_url)
  const widgetsUrl = assetUrl(currentStyle?.widgets_overlay_url)

  // 新模板按槽位分层：没有 slots 的老模板继续走 timeUrl + widgetsUrl 兜底
  const styleSlots = currentStyle?.slots ?? EMPTY_SLOTS
  const editableSlots = useMemo(
    () => editableSlotsOf(styleSlots),
    [styleSlots],
  )
  const useSlotLayers = styleSlots.length > 0
  const currentSlotSelection =
    (currentStyle?.id ? slotSelectionByStyle[currentStyle.id] : null) ??
    EMPTY_SLOT_SELECTION
  const slotCustomized = hasCustomSlotPick(styleSlots, currentSlotSelection)
  const { behindFgUrls, aboveFgUrls } = useMemo(() => {
    if (!useSlotLayers) {
      return { behindFgUrls: [] as string[], aboveFgUrls: [] as string[] }
    }
    const behind: string[] = []
    const above: string[] = []
    // 静态叠层与「前景之上」槽位同一层，先静态后槽位
    const staticUrl = assetUrl(currentStyle?.static_overlay_url ?? undefined)
    if (staticUrl) above.push(staticUrl)
    for (const slot of styleSlots) {
      const url = assetUrl(
        selectedVariantOf(slot, currentSlotSelection)?.overlay_url ?? undefined,
      )
      if (!url) continue
      if (slot.layer === "behind_fg") behind.push(url)
      else above.push(url)
    }
    return { behindFgUrls: behind, aboveFgUrls: above }
  }, [
    useSlotLayers,
    styleSlots,
    currentSlotSelection,
    currentStyle?.static_overlay_url,
  ])

  // 切换样式 / 离开编辑页立刻收起组件模式，避免高亮指向失效槽位
  useEffect(() => {
    setSlotEditOpen(false)
  }, [styleId])
  usePreviewMotion(frameRef, currentStyle?.id)

  useEffect(() => {
    if (screen !== "edit") {
      setSlotEditOpen(false)
      setInstalled(false)
    }
  }, [screen])

  useEffect(() => {
    if (!slotEditOpen || editableSlots.length === 0) return
    const valid =
      activeSlotIndex != null &&
      editableSlots.some((slot) => slot.slot_index === activeSlotIndex)
    if (!valid) setActiveSlotIndex(editableSlots[0].slot_index)
  }, [slotEditOpen, editableSlots, activeSlotIndex])

  const selectSlotVariant = (slotIndex: number, variantIndex: number) => {
    const id = currentStyle?.id
    if (!id) return
    setSlotSelectionByStyle((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), [slotIndex]: variantIndex },
    }))
    setEditDirty(true)
  }

  const resetSlotSelection = () => {
    const id = currentStyle?.id
    if (!id) return
    setSlotSelectionByStyle((prev) => ({ ...prev, [id]: {} }))
    setEditDirty(true)
  }

  const previewHeight = usePreviewHeight(210, 412)
  const frame = useMemo(() => fitSize(cw, ch, 168, previewHeight), [cw, ch, previewHeight])
  const stageK = frame.w / cw
  const maskFrame = useMemo(() => {
    const maxW = maskArea.w > 40 ? maskArea.w - 16 : 300
    const maxH = maskArea.h > 40 ? maskArea.h - 16 : 380
    return fitSize(cw, ch, maxW, maxH)
  }, [cw, ch, maskArea])
  const maskStageK = maskFrame.w / cw

  const geom = useMemo<Geom | null>(() => {
    const img = photo?.img
    if (!img) return null
    return computeGeom(
      img.naturalWidth,
      img.naturalHeight,
      cw,
      ch,
      scale,
      offsetX,
      offsetY,
      rotation,
      flipX,
      flipY,
    )
  }, [photo, cw, ch, scale, offsetX, offsetY, rotation, flipX, flipY])

  // 整页每次重新挂载时清空上次的位置：前进进入从顶部开始，返回时再恢复。
  useLayoutEffect(() => {
    resetScrollGroup("depth:")
  }, [])

  const homeScroll = useScrollMemory(SCREEN_SCROLL_KEYS.home, {
    active: screen === "home",
  })
  const projectsScroll = useScrollMemory(SCREEN_SCROLL_KEYS.projects, {
    active: screen === "projects",
    ready: !loadingProjects,
    itemCount: projects.length,
  })
  const projectScroll = useScrollMemory(SCREEN_SCROLL_KEYS.project, {
    active: screen === "project" && !!currentProject,
    ready: !!currentProject,
  })
  const templatesScroll = useScrollMemory(SCREEN_SCROLL_KEYS.templates, {
    active: screen === "templates",
    ready: !booting,
    itemCount: items.length,
  })
  const editScroll = useScrollMemory(SCREEN_SCROLL_KEYS.edit, {
    active: screen === "edit" && modelReady,
    ready: true,
    itemCount: photo ? 2 : 1,
  })

  const loadModel = useCallback(async () => {
    const inv = invoke
    if (!inv) return null
    const v = (await inv("depth_model_status")) as ModelStatus
    setModel(v)
    return v
  }, [])

  const loadProjects = useCallback(async () => {
    const inv = invoke
    if (!inv) {
      setLoadingProjects(false)
      return [] as DepthProject[]
    }
    try {
      const v = (await inv("depth_projects_list")) as { items?: DepthProject[] }
      const list = Array.isArray(v?.items) ? v.items : []
      setProjects(list)
      return list
    } catch {
      return [] as DepthProject[]
    } finally {
      setLoadingProjects(false)
    }
  }, [])

  const requestSeq = useRef(0)
  const loadTemplates = useCallback(async () => {
    const inv = invoke
    if (!inv || !canBrowse) setLoadingTemplates(false)
    if (!inv) {
      setTemplates({ unlocked: false, items: [] })
      return null
    }
    if (!canBrowse) return null
    const seq = ++requestSeq.current
    setLoadingTemplates(true)
    try {
      const v = (await inv("depth_templates", {
        canvas: canvasKey,
      })) as TemplatesState
      if (seq !== requestSeq.current) return null
      const list = Array.isArray(v?.items) ? v.items : []
      const next = { ...v, items: list }
      cachedDepthTemplates.set(canvasKey, next)
      setTemplates(next)
      setStyleId((prev) => prev || list[0]?.id || "")
      setLoadError("")
      return next
    } catch (e) {
      if (seq === requestSeq.current) setLoadError(shortError(e))
      return null
    } finally {
      if (seq === requestSeq.current) setLoadingTemplates(false)
    }
  }, [canvasKey, canBrowse, paidBound])

  const pushScreen = (next: Screen) => {
    if (screensRef.current[screensRef.current.length - 1] === next) return
    screensRef.current = [...screensRef.current, next]
    resetScroll(SCREEN_SCROLL_KEYS[next])
    moveScreen("forward")
    setScreen(next)
    try {
      window.history.pushState({ panfang: true, route: "depth-watchface" }, "", "#depth-watchface")
    } catch {
      /* 没有 history 时至少页内状态正确 */
    }
    onInternalDepthChange?.(1)
  }

  const popScreen = (): boolean => {
    if (screensRef.current.length <= 1) return false
    // 修补有落笔、编辑有改动时先确认，避免误触返回把成果丢掉
    const maskGuard = screen === "mask_edit" && draftHistoryLen > 0
    const editGuard = screen === "edit" && !!photo && editDirty
    if (!skipExitGuardRef.current && (maskGuard || editGuard)) {
      if (maskGuard ? !discardMaskAsk : !editDiscardAsk) {
        // 这次 popstate 已经把历史弹掉了：先减 depth，取消时再补回
        exitPoppedHistoryRef.current = true
        onInternalDepthChange?.(-1)
        if (maskGuard) setDiscardMaskAsk(true)
        else setEditDiscardAsk(true)
      }
      return true
    }
    skipExitGuardRef.current = false
    exitPoppedHistoryRef.current = false
    if (screen === "mask_edit") {
      // 物理返回或侧滑离开修补页：直接丢弃草稿，主编辑页的蒙版保持原样
      draftMaskRef.current = null
      draftHistoryRef.current = []
      maskStrokeRef.current = null
      maskStrokeSnapshotRef.current = null
      maskPointersRef.current.clear()
      maskGestureRef.current = null
    }
    screensRef.current = screensRef.current.slice(0, -1)
    moveScreen("back")
    setScreen(screensRef.current[screensRef.current.length - 1])
    onInternalDepthChange?.(-1)
    return true
  }

  if (backGuardRef) backGuardRef.current = popScreen

  useEffect(
    () => () => {
      if (backGuardRef) backGuardRef.current = null
    },
    [backGuardRef],
  )

  const backFromScreen = () => {
    if (screensRef.current.length <= 1) {
      onBack()
      return
    }
    exitPoppedHistoryRef.current = false
    try {
      window.history.back()
    } catch {
      popScreen()
    }
  }

  /** 取消退出确认：把刚才被系统弹掉的历史补回来，留在原页 */
  const restorePoppedHistory = () => {
    if (!exitPoppedHistoryRef.current) return
    exitPoppedHistoryRef.current = false
    try {
      window.history.pushState({ panfang: true, route: "depth-watchface" }, "", "#depth-watchface")
      onInternalDepthChange?.(1)
    } catch {
      /* 无 history 时至少页内状态正确 */
    }
  }

  /** 确认放弃后真正退一级；历史已在弹窗出现时被系统弹掉的，不再后退 */
  const leaveAfterGuard = () => {
    if (exitPoppedHistoryRef.current) {
      exitPoppedHistoryRef.current = false
      const stack = screensRef.current
      if (stack.length > 1) {
        screensRef.current = stack.slice(0, -1)
        moveScreen("back")
        setScreen(screensRef.current[screensRef.current.length - 1])
      }
      return
    }
    skipExitGuardRef.current = true
    backFromScreen()
  }

  useEffect(() => {
    let alive = true
    setBooting(true)
    setLoadError("")
    void Promise.all([loadModel().catch(e => {
      if (alive) setLoadError(shortError(e))
    }), loadTemplates()]).finally(() => {
      if (alive) setBooting(false)
    })
    return () => { alive = false; requestSeq.current++ }
  }, [loadTemplates, loadModel])

  useEffect(() => {
    if (deviceConnected || !canBrowse || booting || editing || screen === "project" || !templates?.canvases?.length) return
    if (!templates.canvases.some(s => s.join("x") === canvasKey)) setTrialSize(templates.canvases[0])
  }, [deviceConnected, canBrowse, booting, editing, screen, templates, canvasKey])

  useEffect(() => {
    if (screen === "home" || screen === "projects" || (initialProjectId && !openedFromDialRef.current)) void loadProjects()
  }, [screen, loadProjects, initialProjectId])

  useEffect(() => {
    if (unlocked) setUnlockAsk(false)
  }, [unlocked])

  useEffect(() => {
    if (screen !== "projects" || projects.length === 0) {
      setManageMode(false)
      setSelectedIds([])
      setBatchDeleteAsk(false)
    }
  }, [screen, projects.length])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadTemplates()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [loadTemplates])

  useEffect(() => {
    if (!listen) return
    let off: (() => void) | undefined
    let alive = true
    void listen("depth-model-progress", (ev) => {
      const p = (ev.payload || {}) as {
        percent?: number
        downloaded?: number
        total?: number
      }
      let pct = Number(p.percent)
      if (!Number.isFinite(pct) && p.total) {
        pct = (Number(p.downloaded) / Number(p.total)) * 100
      }
      if (Number.isFinite(pct)) setDownloadPct(clamp(Math.round(pct), 0, 100))
    }).then((fn) => {
      if (alive) off = fn
      else fn()
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])

  useEffect(() => {
    if (!listen) return
    let off: (() => void) | undefined
    let alive = true
    void listen("wf-install-progress", (ev) => {
      const p = (ev.payload || {}) as { progress?: number }
      const ratio = Number(p.progress)
      if (Number.isFinite(ratio)) {
        setInstallPct(clamp(Math.round(ratio * 100), 0, 100))
      }
    }).then((fn) => {
      if (alive) off = fn
      else fn()
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])

  useEffect(
    () => () => {
      const inv = invoke
      if (inv) void inv("depth_matting_release").catch(() => {})
    },
    [],
  )

  useEffect(() => {
    const c = bgCanvasRef.current
    if (!c) return
    paintBg(c, cw, ch, photo?.img ?? null, geom, blur, darken)
  }, [cw, ch, photo, geom, blur, darken, screen, modelReady])

  const drawFg = useCallback(() => {
    const c = fgCanvasRef.current
    if (!c) return
    paintFg(
      c,
      cw,
      ch,
      photo?.img ?? null,
      maskCanvasRef.current,
      geom,
      depthOn && hasFg,
    )
  }, [cw, ch, photo, geom, depthOn, hasFg])

  useEffect(() => {
    drawFg()
  }, [drawFg, maskVersion, screen, modelReady])

  // 上半预览区：键盘滚轮只缩放画面，不把页面带走
  useEffect(() => {
    const el = frameRef.current
    if (!el || screen !== "edit" || !modelReady) return
    const onWheel = (e: WheelEvent) => {
      if (!photo) return
      e.preventDefault()
      const f = e.deltaY < 0 ? 1.07 : 0.93
      setScale((s) => clamp(s * f, 0.5, 3))
      setEditDirty(true)
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [photo, screen, modelReady])

  // 修补页测量中间可用视口，让画布尽可能铺满
  useLayoutEffect(() => {
    if (screen !== "mask_edit") return
    const el = maskAreaRef.current
    if (!el) return
    const fit = () => setMaskArea({ w: el.clientWidth, h: el.clientHeight })
    fit()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [screen])

  // 修补页三层重绘：底图、当前蒙版前景、玫瑰红快速蒙版高亮
  useEffect(() => {
    if (screen !== "mask_edit") return
    const bg = maskBgCanvasRef.current
    const fg = maskFgCanvasRef.current
    const hi = maskHighlightRef.current
    if (bg) paintBg(bg, cw, ch, photo?.img ?? null, geom, blur, darken)
    if (fg)
      paintFg(fg, cw, ch, photo?.img ?? null, draftMaskRef.current, geom, true)
    if (hi) paintMaskHighlight(hi, cw, ch, draftMaskRef.current, geom)
  }, [screen, maskDraftVersion, maskView, photo, geom, blur, darken, cw, ch])

  // 固定预览区彻底吃掉触摸滚动：上下滚动只属于下半编辑区；空态留给选图按钮。
  // 点在内部按钮（组件胶囊、画布槽位选区）上时必须放行 touchstart，否则 Android WebView 会吃掉 click。
  useEffect(() => {
    const el = stageRef.current
    if (!el || screen !== "edit" || !modelReady || !photo) return
    const blockStart = (e: TouchEvent) => {
      if ((e.target as HTMLElement | null)?.closest("button")) return
      e.preventDefault()
      e.stopPropagation()
    }
    const blockMove = (e: TouchEvent) => {
      e.preventDefault()
      e.stopPropagation()
    }
    el.addEventListener("touchstart", blockStart, { passive: false })
    el.addEventListener("touchmove", blockMove, { passive: false })
    return () => {
      el.removeEventListener("touchstart", blockStart)
      el.removeEventListener("touchmove", blockMove)
    }
  }, [screen, modelReady, photo])

  const startDownload = async () => {
    const inv = invoke
    if (!inv || downloading) return
    setDownloading(true)
    setDownloadPct(0)
    try {
      await inv("depth_model_download")
      await loadModel()
      setDownloadPct(100)
      showToast("抠图组件已就绪", "success")
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setDownloading(false)
    }
  }

  const retryBoot = async () => {
    setBooting(true)
    setLoadError("")
    try {
      await Promise.all([loadModel(), loadTemplates()])
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setBooting(false)
    }
  }

  const goUnlock = () => {
    const url = templates?.afdian_url || "https://afdian.com/a/Hobjl"
    if (invoke) {
      void invoke("open_external", { url }).catch(() => {})
      return
    }
    window.open(url, "_blank", "noopener,noreferrer")
  }

  // 已购 AWOS 但还没绑爱发电的用户先走绑定，别让他们重复购买 —— 现在统一先进确认托盘
  const openUnlockAsk = () => {
    setUnlockAsk(true)
  }

  const resetEditorState = () => {
    setInstalled(false)
    segmentTokenRef.current += 1
    replacedPhotoRef.current = false
    setSlotSelectionByStyle({})
    setPhoto(null)
    setEditDirty(false)
    setEditDiscardAsk(false)
    setDiscardMaskAsk(false)
    setScale(1)
    setRotation(0)
    setOffsetX(0)
    setOffsetY(0)
    setBlur(0)
    setDarken(0)
    setFlipX(false)
    setFlipY(false)
    setDepthOn(true)
    setHasFg(false)
    setSegmenting(false)
    setSegmentError("")
    setMaskTool("paint")
    setBrushSize(18)
    setMaskView("mask")
    setMaskZoom(1)
    setMaskPan({ x: 0, y: 0 })
    maskZoomRef.current = 1
    maskPanRef.current = { x: 0, y: 0 }
    setBrushPreviewVisible(false)
    setDraftHistoryLen(0)
    maskCanvasRef.current = null
    originalMaskRef.current = null
    originalFgB64Ref.current = ""
    maskDirtyRef.current = false
    draftMaskRef.current = null
    draftHistoryRef.current = []
    pointersRef.current.clear()
    gestureRef.current = null
    maskPointersRef.current.clear()
    maskGestureRef.current = null
    maskStrokeRef.current = null
    maskStrokeSnapshotRef.current = null
    setMaskVersion((n) => n + 1)
  }

  const startNew = (st: DepthStyle) => {
    resetEditorState()
    setEditingSize([cw, ch])
    setEditingProjectId("")
    setCurrentProject(null)
    setFallbackStyle(null)
    setStyleId(st.id)
    pushScreen("edit")
  }

  const openProjects = () => {
    setManageMode(false)
    setSelectedIds([])
    pushScreen("projects")
  }

  const openProject = (p: DepthProject) => {
    setDetailMoreOpen(false)
    setCurrentProject(p)
    pushScreen("project")
  }

  useEffect(() => {
    if (!initialProjectId || openedFromDialRef.current === initialProjectId) return
    if (loadingProjects) return
    const hit = projects.find((p) => p.id === initialProjectId)
    openedFromDialRef.current = initialProjectId
    if (hit) {
      setDetailMoreOpen(false)
      setCurrentProject(hit)
      if (screensRef.current[screensRef.current.length - 1] !== "project") {
        pushScreen("project")
      }
    } else if (screensRef.current.length === 1 && screensRef.current[0] === "project") {
      screensRef.current = ["home"]
      moveScreen("back")
      setScreen("home")
    }
  }, [initialProjectId, loadingProjects, projects])

  const openTemplates = () => {
    setManageMode(false)
    setSelectedIds([])
    pushScreen("templates")
  }

  const addProjectToState = (p: DepthProject) => {
    if (!p?.id) return
    setProjects((prev) => {
      const rest = prev.filter((x) => x.id !== p.id)
      return [p, ...rest].sort(
        (a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0),
      )
    })
  }

  const openEditorForProject = async (p: DepthProject) => {
    const inv = invoke
    if (!inv) return
    resetEditorState()
    setBusy("读取中")
    try {
      const v = (await inv("depth_project_load", { projectId: p.id })) as {
        meta?: DepthProject
        photo_b64?: string
        fg_b64?: string
        mask_b64?: string
        preview_b64?: string
      }
      const meta = v?.meta ? { ...p, ...v.meta } : p
      const photoB64 = String(v?.photo_b64 || "")
      if (!photoB64) throw new Error("作品素材缺失")
      const photoUrl = `data:image/png;base64,${photoB64}`
      const photoImg = await loadImage(photoUrl)

      let list = items
      if (!list.length) {
        const t = await loadTemplates()
        list = t?.items ?? []
      }
      const styleKey = String(meta.style_id || styleId || "")
      const matched = list.find((s) => s.id === styleKey) ?? null
      if (matched) {
        setFallbackStyle(null)
      } else if (styleKey) {
        setFallbackStyle({
          id: styleKey,
          name: meta.style_name || "",
          bg_idx: Number(meta.bg_idx) || 1,
          fg_idx: Number(meta.fg_idx) || 9,
          bin_sha256: String(meta.template_sha256 || ""),
          time_overlay_url: "",
          widgets_overlay_url: "",
          thumb_url: "",
        })
      }
      setStyleId(styleKey || matched?.id || list[0]?.id || "")

      const fgB64 = String(v?.fg_b64 || "")
      const maskB64 = String(v?.mask_b64 || "")
      let working: HTMLCanvasElement | null = null
      if (fgB64) {
        originalFgB64Ref.current = fgB64
        const fgImg = await loadImage(`data:image/png;base64,${fgB64}`)
        const canvasEl = document.createElement("canvas")
        canvasEl.width = Math.max(1, fgImg.naturalWidth)
        canvasEl.height = Math.max(1, fgImg.naturalHeight)
        const ctx = canvasEl.getContext("2d", { willReadFrequently: true })
        if (!ctx) throw new Error("作品素材缺失")
        ctx.drawImage(fgImg, 0, 0)
        originalMaskRef.current = cloneCanvas(canvasEl)
        working = canvasEl
      }
      if (maskB64) {
        const maskImg = await loadImage(`data:image/png;base64,${maskB64}`)
        const canvasEl = document.createElement("canvas")
        canvasEl.width = Math.max(1, maskImg.naturalWidth)
        canvasEl.height = Math.max(1, maskImg.naturalHeight)
        const ctx = canvasEl.getContext("2d", { willReadFrequently: true })
        if (!ctx) throw new Error("作品素材缺失")
        ctx.drawImage(maskImg, 0, 0)
        working = canvasEl
      }
      if (working && !originalMaskRef.current) {
        originalMaskRef.current = cloneCanvas(working)
        originalFgB64Ref.current = maskB64 || toB64(working)
      }
      maskCanvasRef.current = working
      maskDirtyRef.current = false
      draftMaskRef.current = null
      draftHistoryRef.current = []
      setDraftHistoryLen(0)
      setMaskTool("paint")
      setBrushSize(18)
      setMaskView("mask")
      setMaskZoom(1)
      setMaskPan({ x: 0, y: 0 })
      maskZoomRef.current = 1
      maskPanRef.current = { x: 0, y: 0 }
      setSegmenting(false)
      setSegmentError("")

      const par = readParams(meta.params ?? p.params)
      setSlotSelectionByStyle({
        [styleKey]: slotSelectionFromPicks(matched?.slots ?? [], par.slotPicks),
      })
      setScale(clamp(paramNum(par.scale, 1), 0.5, 3))
      setRotation(clamp(paramNum(par.rotation, 0), -180, 180))
      setBlur(clamp(paramNum(par.blur, 0), 0, 24))
      setDarken(clamp(paramNum(par.darken, 0), 0, 0.8))
      setOffsetX(clamp(paramNum(par.offsetX, 0), -1, 1))
      setOffsetY(clamp(paramNum(par.offsetY, 0), -1, 1))
      setFlipX(Boolean(par.flipX))
      setFlipY(Boolean(par.flipY))
      setDepthOn(par.depthOn !== false)
      setPhoto({ img: photoImg, url: photoUrl, b64: photoB64 })
      setHasFg(!!working)
      setMaskVersion((n) => n + 1)

      setEditingSize([p.canvas_w || cw, p.canvas_h || ch])
      setEditingProjectId(p.id)
      setCurrentProject({
        ...meta,
        preview_b64: String(v?.preview_b64 || p.preview_b64 || ""),
      })
      pushScreen("edit")
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setBusy("")
    }
  }

  const openPicker = () => photoInputRef.current?.click()

  /** 抠图结果落到主编辑页的蒙版画布，同时保留一份 AI 初始蒙版供修补页重置 */
  const applySegmentResult = async (source: PhotoState, token: number) => {
    const inv = invoke
    if (!inv) throw new Error("抠图仅支持 App")
    const v = (await inv("depth_segment_photo", {
      photoB64: source.b64,
      res: recRes,
    })) as { fg_b64?: string }
    if (token !== segmentTokenRef.current) return
    const fgB64 = String(v?.fg_b64 || "")
    if (!fgB64) throw new Error("抠图失败")
    const fgImg = await loadImage(`data:image/png;base64,${fgB64}`)
    if (token !== segmentTokenRef.current) return
    const mc = document.createElement("canvas")
    mc.width = Math.max(1, fgImg.naturalWidth)
    mc.height = Math.max(1, fgImg.naturalHeight)
    const mctx = mc.getContext("2d", { willReadFrequently: true })
    if (!mctx) throw new Error("抠图失败")
    mctx.drawImage(fgImg, 0, 0)
    maskCanvasRef.current = mc
    originalMaskRef.current = cloneCanvas(mc)
    originalFgB64Ref.current = fgB64
    maskDirtyRef.current = false
    draftMaskRef.current = null
    draftHistoryRef.current = []
    setDraftHistoryLen(0)
    setSegmentError("")
    setHasFg(true)
    setEditDirty(true)
    setMaskVersion((n) => n + 1)
  }

  const pickPhoto = async (file?: File) => {
    if (!file) return
    setInstalled(false)
    const token = segmentTokenRef.current + 1
    segmentTokenRef.current = token
    setSegmenting(true)
    setSegmentError("")
    setHasFg(false)
    setMaskTool("paint")
    setBrushSize(18)
    maskCanvasRef.current = null
    originalMaskRef.current = null
    originalFgB64Ref.current = ""
    maskDirtyRef.current = false
    draftMaskRef.current = null
    draftHistoryRef.current = []
    setDraftHistoryLen(0)
    setMaskVersion((n) => n + 1)
    try {
      const raw = await readFileDataUrl(file)
      const original = await loadImage(raw)
      if (token !== segmentTokenRef.current) return
      // 先无条件把原图铺进预览，抠图动画一出现就能看到底图
      setPhoto({ img: original, url: raw, b64: dataUrlB64(raw) })
      replacedPhotoRef.current = true
      setEditDirty(true)
      setScale(1)
      setRotation(0)
      setBlur(0)
      setDarken(0)
      setOffsetX(0)
      setOffsetY(0)
      setFlipX(false)
      setFlipY(false)
      setDepthOn(true)

      const longest = Math.max(original.naturalWidth, original.naturalHeight)
      let url = raw
      let b64 = dataUrlB64(raw)
      let img = original
      if (longest > CAPTURE_SIDE) {
        const k = CAPTURE_SIDE / longest
        const tw = Math.max(1, Math.round(original.naturalWidth * k))
        const th = Math.max(1, Math.round(original.naturalHeight * k))
        const c = document.createElement("canvas")
        c.width = tw
        c.height = th
        const ctx = c.getContext("2d")
        if (!ctx) throw new Error("照片读取失败")
        ctx.drawImage(original, 0, 0, tw, th)
        url = c.toDataURL("image/jpeg", 0.92)
        b64 = dataUrlB64(url)
        img = await loadImage(url)
      }
      if (token !== segmentTokenRef.current) return
      setPhoto({ img, url, b64 })
      await applySegmentResult({ img, url, b64 }, token)
    } catch (e) {
      if (token === segmentTokenRef.current) {
        setSegmentError(shortError(e))
        showToast(shortError(e), "error")
      }
    } finally {
      if (token === segmentTokenRef.current) setSegmenting(false)
    }
  }

  const retrySegment = async () => {
    if (!photo || segmenting) return
    const token = segmentTokenRef.current + 1
    segmentTokenRef.current = token
    setSegmenting(true)
    setSegmentError("")
    setHasFg(false)
    try {
      await applySegmentResult(photo, token)
    } catch (e) {
      if (token === segmentTokenRef.current) {
        setSegmentError(shortError(e))
        showToast(shortError(e), "error")
      }
    } finally {
      if (token === segmentTokenRef.current) setSegmenting(false)
    }
  }

  /** 修补页画布坐标：先反算缩放/平移，再沿前景变换回到蒙版像素 */
  const maskClientToPoint = (clientX: number, clientY: number) => {
    const el = maskFrameRef.current
    const mc = draftMaskRef.current
    if (!el || !mc || !geom) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return null
    const centerX = r.left + r.width / 2
    const centerY = r.top + r.height / 2
    const baseX = centerX + (clientX - centerX - maskPan.x) / maskZoom
    const baseY = centerY + (clientY - centerY - maskPan.y) / maskZoom
    const px = ((baseX - r.left) / r.width) * cw
    const py = ((baseY - r.top) / r.height) * ch
    return canvasPointToMask(px, py, mc, geom)
  }

  const draftBrushRadius = () => {
    const mc = draftMaskRef.current
    if (!mc || !geom) return 1
    // brushSize 是画布像素直径，换算到蒙版像素半径
    return Math.max(0.6, (brushSize / 2 / geom.s) * (mc.width / geom.iw))
  }

  const pushDraftHistory = (): Uint8Array | null => {
    const mc = draftMaskRef.current
    if (!mc) return null
    const alpha = alphaSnapshot(mc)
    if (!alpha) return null
    draftHistoryRef.current.push(alpha)
    if (draftHistoryRef.current.length > MAX_MASK_HISTORY)
      draftHistoryRef.current.shift()
    setDraftHistoryLen(draftHistoryRef.current.length)
    return alpha
  }

  const undoDraft = () => {
    const mc = draftMaskRef.current
    const alpha = draftHistoryRef.current.pop()
    if (!mc || !alpha) return
    applyAlphaSnapshot(mc, alpha)
    setDraftHistoryLen(draftHistoryRef.current.length)
    setMaskDraftVersion((n) => n + 1)
  }

  const resetDraftMask = () => {
    const orig = originalMaskRef.current
    const draft = draftMaskRef.current
    if (!orig || !draft) return
    pushDraftHistory()
    const ctx = draft.getContext("2d", { willReadFrequently: true })
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.clearRect(0, 0, draft.width, draft.height)
    ctx.drawImage(orig, 0, 0, draft.width, draft.height)
    setMaskDraftVersion((n) => n + 1)
  }

  const cancelMaskStroke = () => {
    const snap = maskStrokeSnapshotRef.current
    const mc = draftMaskRef.current
    maskStrokeRef.current = null
    maskStrokeSnapshotRef.current = null
    if (!snap || !mc) return
    applyAlphaSnapshot(mc, snap)
    if (draftHistoryRef.current[draftHistoryRef.current.length - 1] === snap) {
      draftHistoryRef.current.pop()
    }
    setDraftHistoryLen(draftHistoryRef.current.length)
    setMaskDraftVersion((n) => n + 1)
  }

  const beginMaskPinch = () => {
    const pts = Array.from(maskPointersRef.current.values())
    if (pts.length < 2) return
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    const pan = maskPanRef.current
    maskGestureRef.current = {
      kind: "pinch",
      dist: dist || 1,
      zoom: maskZoomRef.current,
      midX: (pts[0].x + pts[1].x) / 2,
      midY: (pts[0].y + pts[1].y) / 2,
      panX: pan.x,
      panY: pan.y,
    }
  }

  const onMaskPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draftMaskRef.current) return
    e.preventDefault()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 老内核 */
    }
    maskPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (maskPointersRef.current.size >= 2) {
      cancelMaskStroke()
      beginMaskPinch()
      return
    }
    // 效果预览态只允许双指缩放和平移，单指不碰蒙版
    if (maskView === "preview") return
    const p = maskClientToPoint(e.clientX, e.clientY)
    if (!p) return
    maskStrokeSnapshotRef.current = pushDraftHistory()
    maskStrokeRef.current = { id: e.pointerId, x: p.x, y: p.y }
    stampMask(draftMaskRef.current, p.x, p.y, draftBrushRadius(), maskTool)
    setMaskDraftVersion((n) => n + 1)
  }

  const onMaskPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maskPointersRef.current.has(e.pointerId)) {
      maskPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const g = maskGestureRef.current
    if (g && g.kind === "pinch") {
      if (maskPointersRef.current.size < 2) return
      const pts = Array.from(maskPointersRef.current.values())
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      const midX = (pts[0].x + pts[1].x) / 2
      const midY = (pts[0].y + pts[1].y) / 2
      const el = maskFrameRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const centerX = r.left + r.width / 2
      const centerY = r.top + r.height / 2
      const zoom = clamp(g.zoom * (dist / g.dist), 1, 4)
      const nextX =
        midX -
        g.midX +
        g.panX +
        (1 - zoom / g.zoom) * (g.midX - centerX - g.panX)
      const nextY =
        midY -
        g.midY +
        g.panY +
        (1 - zoom / g.zoom) * (g.midY - centerY - g.panY)
      const maxX = (r.width * (zoom - 1)) / 2
      const maxY = (r.height * (zoom - 1)) / 2
      const pan = {
        x: clamp(nextX, -maxX, maxX),
        y: clamp(nextY, -maxY, maxY),
      }
      maskZoomRef.current = zoom
      maskPanRef.current = pan
      setMaskZoom(zoom)
      setMaskPan(pan)
      return
    }
    const stroke = maskStrokeRef.current
    if (!stroke || stroke.id !== e.pointerId || !draftMaskRef.current) return
    const p = maskClientToPoint(e.clientX, e.clientY)
    if (!p) return
    const radius = draftBrushRadius()
    const dist = Math.hypot(p.x - stroke.x, p.y - stroke.y)
    const step = Math.max(0.8, radius * 0.32)
    const n = Math.max(1, Math.ceil(dist / step))
    for (let i = 1; i <= n; i++) {
      stampMask(
        draftMaskRef.current,
        stroke.x + ((p.x - stroke.x) * i) / n,
        stroke.y + ((p.y - stroke.y) * i) / n,
        radius,
        maskTool,
      )
    }
    maskStrokeRef.current = { id: e.pointerId, x: p.x, y: p.y }
    setMaskDraftVersion((n) => n + 1)
  }

  const onMaskPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    maskPointersRef.current.delete(e.pointerId)
    if (maskStrokeRef.current?.id === e.pointerId) {
      maskStrokeRef.current = null
      maskStrokeSnapshotRef.current = null
    }
    if (maskPointersRef.current.size < 2) maskGestureRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 已释放 */
    }
  }

  const openMaskEdit = () => {
    const src = maskCanvasRef.current
    if (!src || !hasFg || segmenting) return
    draftMaskRef.current = cloneCanvas(src)
    draftHistoryRef.current = []
    setDraftHistoryLen(0)
    setDiscardMaskAsk(false)
    setMaskTool("paint")
    setBrushSize(18)
    setMaskView("mask")
    setMaskZoom(1)
    setMaskPan({ x: 0, y: 0 })
    maskZoomRef.current = 1
    maskPanRef.current = { x: 0, y: 0 }
    setBrushPreviewVisible(false)
    setMaskDraftVersion((n) => n + 1)
    maskPointersRef.current.clear()
    maskGestureRef.current = null
    maskStrokeRef.current = null
    maskStrokeSnapshotRef.current = null
    pushScreen("mask_edit")
  }

  const resetMaskViewport = () => {
    setMaskZoom(1)
    setMaskPan({ x: 0, y: 0 })
    maskZoomRef.current = 1
    maskPanRef.current = { x: 0, y: 0 }
  }

  const discardMaskDraft = () => {
    draftMaskRef.current = null
    draftHistoryRef.current = []
    maskPointersRef.current.clear()
    maskGestureRef.current = null
    maskStrokeRef.current = null
    maskStrokeSnapshotRef.current = null
    setDraftHistoryLen(0)
    setBrushPreviewVisible(false)
    setMaskDraftVersion((n) => n + 1)
  }

  const cancelMaskEdit = () => {
    if (draftHistoryLen > 0) {
      setDiscardMaskAsk(true)
      return
    }
    discardMaskDraft()
    skipExitGuardRef.current = true
    backFromScreen()
  }

  const confirmDiscardMask = () => {
    setDiscardMaskAsk(false)
    discardMaskDraft()
    leaveAfterGuard()
  }

  const cancelDiscardMask = () => {
    setDiscardMaskAsk(false)
    restorePoppedHistory()
  }

  const finishMaskEdit = () => {
    const draft = draftMaskRef.current
    if (draft) {
      maskCanvasRef.current = cloneCanvas(draft)
      maskDirtyRef.current = true
      setEditDirty(true)
      setMaskVersion((n) => n + 1)
    }
    draftMaskRef.current = null
    draftHistoryRef.current = []
    setDraftHistoryLen(0)
    setDiscardMaskAsk(false)
    skipExitGuardRef.current = true
    backFromScreen()
  }

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // 组件模式下画布只响应槽位点选，不触发照片拖动
    if (slotEditOpen && editableSlots.length > 0) return
    if (!photo) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 老内核 */
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      gestureRef.current = {
        kind: "pan",
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        ox: offsetX,
        oy: offsetY,
      }
      return
    }
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      gestureRef.current = { kind: "pinch", dist: dist || 1, scale }
    }
  }

  const onStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!photo) return
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const g = gestureRef.current
    if (!g) return
    if (g.kind === "pinch") {
      if (pointersRef.current.size < 2) return
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      setScale(clamp(g.scale * (dist / g.dist), 0.5, 3))
      setEditDirty(true)
      return
    }
    if (g.id !== e.pointerId || !geom) return
    if (geom.maxX > 0) {
      const dx = (e.clientX - g.x) / stageK
      setOffsetX(clamp(g.ox + dx / geom.maxX, -1, 1))
      setEditDirty(true)
    }
    if (geom.maxY > 0) {
      const dy = (e.clientY - g.y) / stageK
      setOffsetY(clamp(g.oy + dy / geom.maxY, -1, 1))
      setEditDirty(true)
    }
  }

  const endStagePointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    const g = gestureRef.current
    if (g && (g.kind === "pinch" || g.id === e.pointerId)) {
      const rest = Array.from(pointersRef.current.entries())
      if (rest.length === 1 && photo) {
        gestureRef.current = {
          kind: "pan",
          id: rest[0][0],
          x: rest[0][1].x,
          y: rest[0][1].y,
          ox: offsetX,
          oy: offsetY,
        }
      } else if (rest.length === 0) {
        gestureRef.current = null
      }
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 已释放 */
    }
  }

  const toggleDepth = () => {
    setDepthOn((v) => !v)
    setEditDirty(true)
  }

  const resetAdjust = () => {
    setInstalled(false)
    setScale(1)
    setRotation(0)
    setBlur(0)
    setDarken(0)
    setOffsetX(0)
    setOffsetY(0)
    setFlipX(false)
    setFlipY(false)
    setEditDirty(true)
  }

  const confirmDiscardEdit = () => {
    setEditDiscardAsk(false)
    setEditDirty(false)
    leaveAfterGuard()
  }

  const cancelDiscardEdit = () => {
    setEditDiscardAsk(false)
    restorePoppedHistory()
  }

  const paramsSnapshot = (): DepthParams => ({
    scale,
    rotation,
    blur,
    darken,
    offsetX,
    offsetY,
    depthOn,
    flipX,
    flipY,
    slotPicks: styleSlots.length
      ? buildSlotPicks(styleSlots, currentSlotSelection)
      : currentProject?.style_id === currentStyle?.id
        ? readParams(currentProject?.params).slotPicks
        : undefined,
  })

  /** 底图和前景用于打包，预览按编辑页的图层顺序合成。 */
  const renderAssets = async (source: PhotoState, g: Geom) => {
    const bg = document.createElement("canvas")
    bg.width = cw
    bg.height = ch
    paintBg(bg, cw, ch, source.img, g, blur, darken)

    const fg = document.createElement("canvas")
    fg.width = cw
    fg.height = ch
    paintFg(fg, cw, ch, source.img, maskCanvasRef.current, g, depthOn && hasFg)

    const behind = useSlotLayers ? behindFgUrls : [timeUrl].filter(Boolean)
    const above = useSlotLayers ? aboveFgUrls : [widgetsUrl].filter(Boolean)
    const [behindImages, aboveImages] = await Promise.all(
      [behind, above].map((urls) => Promise.all(urls.map((url) => loadImage(url).catch(() => null)))),
    )
    const dims = previewSize(cw, ch)
    const makePreview = (withOverlay: boolean) => {
      const preview = document.createElement("canvas")
      preview.width = dims.w
      preview.height = dims.h
      const ctx = preview.getContext("2d")
      if (!ctx) throw new Error("生成失败")
      const draw = (layer: CanvasImageSource) => ctx.drawImage(layer, 0, 0, dims.w, dims.h)
      ctx.fillStyle = "#000000"
      ctx.fillRect(0, 0, dims.w, dims.h)
      draw(bg)
      if (withOverlay) for (const img of behindImages) if (img) draw(img)
      draw(fg)
      if (withOverlay) for (const img of aboveImages) if (img) draw(img)
      return toB64(preview)
    }

    let previewB64: string
    try {
      previewB64 = makePreview(true)
    } catch {
      previewB64 = makePreview(false)
    }
    return { bgB64: toB64(bg), fgB64: toB64(fg), previewB64 }
  }

  const persistProject = async (
    source: PhotoState,
    previewB64: string,
    buildId?: string,
  ) => {
    const inv = invoke
    if (!inv) throw new Error("仅支持 App")
    if (!currentStyle) throw new Error("未选择样式")
    const styleName = styleTitle
    const title = currentProject?.title?.trim() || styleName
    const maskB64 =
      maskDirtyRef.current && maskCanvasRef.current
        ? toB64(maskCanvasRef.current)
        : undefined
    const fgOriginal =
      originalFgB64Ref.current ||
      (maskCanvasRef.current ? toB64(maskCanvasRef.current) : undefined)

    const raw = (await inv("depth_project_save", {
      // 未解锁续编旧成品时另存草稿，保留原作品的安装包。
      projectId: !unlocked && currentProject?.has_bin ? null : editingProjectId || null,
      styleId: currentStyle.id,
      styleName,
      templateName: "AWOS",
      title,
      canvasW: cw,
      canvasH: ch,
      bgIdx: Number(currentStyle.bg_idx) || 1,
      fgIdx: Number(currentStyle.fg_idx) || 9,
      templateSha256: currentStyle.bin_sha256 || "",
      params: paramsSnapshot(),
      photoB64: source.b64,
      fgB64: fgOriginal,
      maskB64,
      clearMask: replacedPhotoRef.current && !maskB64,
      invalidateBin: editDirty,
      previewB64,
      buildId: buildId || null,
    })) as DepthProject

    const saved: DepthProject = raw?.id
      ? { ...raw, preview_b64: raw.preview_b64 || previewB64 }
      : { ...(currentProject || {}), id: "", preview_b64: previewB64 }
    if (!saved.id) throw new Error("保存失败")
    setEditingProjectId(saved.id)
    setCurrentProject(saved)
    addProjectToState(saved)
    replacedPhotoRef.current = false
    setEditDirty(false)
    return saved
  }

  const saveWork = async (showResult = false) => {
    if (
      !photo ||
      !geom ||
      !currentStyle ||
      saving ||
      building ||
      installing ||
      segmenting ||
      savingProjectRef.current
    )
      return
    savingProjectRef.current = true
    setSaving(true)
    try {
      const assets = await renderAssets(photo, geom)
      const inv = invoke
      let buildId: string | undefined
      // 已解锁时保存即出片：模板缓存命中可离线生成，失败则退回纯素材留档，不让保存失败
      if (unlocked && inv) {
        try {
          const built = (await inv("depth_build_bin", {
            styleId: currentStyle.id,
            projectId: editingProjectId || null,
            bgB64: assets.bgB64,
            fgB64: assets.fgB64,
            previewB64: assets.previewB64,
            name: currentProject?.title?.trim() || styleTitle,
            bgIdx: Number(currentStyle.bg_idx) || 1,
            fgIdx: Number(currentStyle.fg_idx) || 9,
            templateSha256: currentStyle.bin_sha256 || "",
          })) as { build_id?: string }
          buildId = String(built?.build_id || "") || undefined
        } catch {
          buildId = undefined
        }
      }
      await persistProject(photo, assets.previewB64, buildId)
      if (showResult) {
        if (screensRef.current[screensRef.current.length - 2] === "project") backFromScreen()
        else {
          screensRef.current = [...screensRef.current.slice(0, -1), "project"]
          moveScreen("forward")
          setScreen("project")
        }
      }
      else showToast("已保存", "success")
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setSaving(false)
      savingProjectRef.current = false
    }
  }

  const buildAndInstall = async () => {
    if (!unlocked) return saveWork(true)
    if (deviceConnected && !resolvedScreen) {
      showToast(unsupportedDeviceMessage, "error")
      return
    }
    if (deviceConnected && resolvedScreen && (cw !== resolvedScreen[0] || ch !== resolvedScreen[1])) {
      showToast("该作品与当前设备尺寸不匹配，可先保存草稿", "info")
      return
    }
    const inv = invoke
    const style = currentStyle
    const src = photo
    const g = geom
    if (!inv || !src || !g || !style) return
    if (saving || building || installing || segmenting || savingProjectRef.current) return
    savingProjectRef.current = true
    const displayName = currentProject?.title?.trim() || styleTitle

    /** 渲染好的 1:1 底图 / 前景直接进成品，顺带把加密留档更新到最新 */
    const renderAndBuild = async () => {
      const assets = await renderAssets(src, g)
      const built = (await inv("depth_build_bin", {
        styleId: style.id,
        projectId: editingProjectId || null,
        bgB64: assets.bgB64,
        fgB64: assets.fgB64,
        previewB64: assets.previewB64,
        name: displayName,
        bgIdx: Number(style.bg_idx) || 1,
        fgIdx: Number(style.fg_idx) || 9,
        templateSha256: style.bin_sha256 || "",
      })) as { build_id?: string }
      const buildId = String(built?.build_id || "")
      if (!buildId) throw new Error("生成失败")
      return persistProject(src, assets.previewB64, buildId)
    }

    setBuilding(true)
    setInstalled(false)
    setInstallPct(0)
    try {
      // 没连设备时只保留作品，安装入口仍然可用
      if (!deviceConnected || !deviceAddr) {
        await renderAndBuild()
        setEditDirty(false)
        showToast("未连接设备，作品已先保存", "info")
        return
      }

      if (onInstallTask) {
        setBuilding(false)
        setInstalling(true)
        await onInstallTask({
          name: displayName,
          kind: "watchface",
          run: async () => {
            ensureCurrentScreen()
            const project = await renderAndBuild()
            ensureCurrentScreen()
            await inv("depth_project_install", { addr: deviceAddr, projectId: project.id, name: displayName })
          },
          onSuccess: () => {
            setEditDirty(false)
            setInstalled(true)
            void loadProjects()
            onInstalled?.()
          },
        })
        return
      }

      const project = await renderAndBuild()
      ensureCurrentScreen()
      setBuilding(false)
      setInstalling(true)
      await inv("depth_project_install", { addr: deviceAddr, projectId: project.id, name: displayName })
      setEditDirty(false)
      setInstalled(true)
      showToast("安装完成", "success")
      onInstalled?.()
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setBuilding(false)
      setInstalling(false)
      savingProjectRef.current = false
    }
  }

  /**
   * 旧作品没有留档成品时现场重建：解密原图与蒙版，按保存时的参数复算变换，
   * 重新打包 `.bin` 并回存到该作品，之后详情页再装就不必重建。
   */
  const rebuildProjectBin = async (p: DepthProject): Promise<DepthProject> => {
    const inv = invoke
    if (!inv) throw new Error("仅支持 App")
    const v = (await inv("depth_project_load", { projectId: p.id })) as {
      meta?: DepthProject
      photo_b64?: string
      fg_b64?: string
      mask_b64?: string
      preview_b64?: string
    }
    const photoB64 = String(v?.photo_b64 || "")
    if (!photoB64) throw new Error("缺少原图，请点编辑重新制作")
    const meta = v?.meta ? { ...p, ...v.meta } : p

    const photoImg = await loadImage(`data:image/png;base64,${photoB64}`)
    // 手绘蒙版优先于 AI 抠图；两者都按 alpha 作为前景裁剪依据
    const maskSrc = String(v?.mask_b64 || v?.fg_b64 || "")
    let maskCanvas: HTMLCanvasElement | null = null
    if (maskSrc) {
      const maskImg = await loadImage(`data:image/png;base64,${maskSrc}`)
      maskCanvas = document.createElement("canvas")
      maskCanvas.width = Math.max(
        1,
        maskImg.naturalWidth || photoImg.naturalWidth,
      )
      maskCanvas.height = Math.max(
        1,
        maskImg.naturalHeight || photoImg.naturalHeight,
      )
      maskCanvas.getContext("2d")?.drawImage(maskImg, 0, 0)
    }

    const pCw = Math.max(
      16,
      Math.round(Number(meta.canvas_w || p.canvas_w) || cw),
    )
    const pCh = Math.max(
      16,
      Math.round(Number(meta.canvas_h || p.canvas_h) || ch),
    )
    const par = readParams(meta.params ?? p.params)
    const pScale = clamp(paramNum(par.scale, 1), 0.5, 3)
    const pRotation = clamp(paramNum(par.rotation, 0), -180, 180)
    const pBlur = clamp(paramNum(par.blur, 0), 0, 24)
    const pDarken = clamp(paramNum(par.darken, 0), 0, 0.8)
    const pOffsetX = clamp(paramNum(par.offsetX, 0), -1, 1)
    const pOffsetY = clamp(paramNum(par.offsetY, 0), -1, 1)
    const pFlipX = Boolean(par.flipX)
    const pFlipY = Boolean(par.flipY)
    const pDepthOn = par.depthOn !== false

    const styleKey = String(meta.style_id || p.style_id || "")
    const matched = items.find((s) => s.id === styleKey) ?? null
    const buildStyleId = styleKey || matched?.id || ""
    if (!buildStyleId) throw new Error("缺少样式，请点编辑重新制作")
    const bgIdx = Number(matched?.bg_idx ?? meta.bg_idx ?? p.bg_idx) || 1
    const fgIdx = Number(matched?.fg_idx ?? meta.fg_idx ?? p.fg_idx) || 9
    // 模板升级后指纹会变：优先取当前列表里同 ID 样式的最新值
    const templateSha256 = String(
      matched?.bin_sha256 || meta.template_sha256 || p.template_sha256 || "",
    )

    const g = computeGeom(
      photoImg.naturalWidth,
      photoImg.naturalHeight,
      pCw,
      pCh,
      pScale,
      pOffsetX,
      pOffsetY,
      pRotation,
      pFlipX,
      pFlipY,
    )
    const bg = document.createElement("canvas")
    bg.width = pCw
    bg.height = pCh
    paintBg(bg, pCw, pCh, photoImg, g, pBlur, pDarken)

    const fg = document.createElement("canvas")
    fg.width = pCw
    fg.height = pCh
    paintFg(fg, pCw, pCh, photoImg, maskCanvas, g, pDepthOn && !!maskCanvas)

    let previewB64 = dataUrlB64(String(p.preview_b64 || v?.preview_b64 || ""))
    if (!previewB64) {
      const dims = previewSize(pCw, pCh)
      const preview = document.createElement("canvas")
      preview.width = dims.w
      preview.height = dims.h
      const ctx = preview.getContext("2d")
      if (!ctx) throw new Error("生成失败")
      ctx.fillStyle = "#000000"
      ctx.fillRect(0, 0, dims.w, dims.h)
      ctx.drawImage(bg, 0, 0, dims.w, dims.h)
      ctx.drawImage(fg, 0, 0, dims.w, dims.h)
      previewB64 = toB64(preview)
    }

    const displayName =
      meta.title?.trim() ||
      meta.style_name ||
      p.title?.trim() ||
      p.style_name ||
      styleTitle
    const built = (await inv("depth_build_bin", {
      styleId: buildStyleId,
      projectId: p.id,
      bgB64: toB64(bg),
      fgB64: toB64(fg),
      previewB64,
      name: displayName,
      bgIdx,
      fgIdx,
      templateSha256,
    })) as { build_id?: string }
    const buildId = String(built?.build_id || "")
    if (!buildId) throw new Error("生成失败")

    const raw = (await inv("depth_project_save", {
      projectId: p.id,
      styleId: buildStyleId,
      styleName: meta.style_name || p.style_name || "",
      templateName: meta.template_name || p.template_name || "AWOS",
      title: meta.title || p.title || "",
      canvasW: pCw,
      canvasH: pCh,
      bgIdx,
      fgIdx,
      templateSha256,
      params: {
        ...par,
        scale: pScale,
        rotation: pRotation,
        blur: pBlur,
        darken: pDarken,
        offsetX: pOffsetX,
        offsetY: pOffsetY,
        depthOn: pDepthOn,
        flipX: pFlipX,
        flipY: pFlipY,
      },
      previewB64,
      buildId,
    })) as DepthProject
    if (!raw?.id) throw new Error("保存成品失败")
    const next: DepthProject = {
      ...p,
      ...raw,
      has_bin: true,
      preview_b64: raw.preview_b64 || previewB64,
    }
    setCurrentProject((prev) => (prev?.id === p.id ? next : prev))
    addProjectToState(next)
    return next
  }

  const installSavedProject = async () => {
    const inv = invoke
    const p = currentProject
    if (!inv || !p || installing) return
    if (!p.has_bin && !unlocked) {
      if (!templates) { showToast(loadError || "正在读取模板，请稍后重试", "info"); return }
      openUnlockAsk()
      return
    }
    if (!deviceConnected || !deviceAddr) {
      showToast("请先连接设备", "error")
      return
    }
    if (!resolvedScreen) {
      showToast(unsupportedDeviceMessage, "error")
      return
    }
    const pW = Number(p.canvas_w) || 0
    const pH = Number(p.canvas_h) || 0
    if (
      pW > 0 &&
      pH > 0 &&
      (pW !== resolvedScreen[0] || pH !== resolvedScreen[1])
    ) {
      showToast("该作品不适配当前设备尺寸，请重新制作", "error")
      return
    }
    const displayName = p.title || p.style_name || styleTitle
    const refreshInstalled = () => {
      setCurrentProject((prev) =>
        prev && prev.id === p.id ? { ...prev, has_bin: true } : prev,
      )
      void loadProjects()
      onInstalled?.()
    }
    setInstalling(true)
    try {
      const install = async () => {
        ensureCurrentScreen()
        const saved = p.has_bin ? p : await rebuildProjectBin(p)
        ensureCurrentScreen()
        await inv("depth_project_install", { addr: deviceAddr, projectId: saved.id, name: displayName })
      }
      if (onInstallTask) {
        await onInstallTask({ name: displayName, kind: "watchface", run: install, onSuccess: refreshInstalled })
      } else {
        await install()
        refreshInstalled()
        showToast("安装完成", "success")
      }
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setInstalling(false)
    }
  }

  const clearProjectBin = async () => {
    const inv = invoke
    const p = currentProject
    if (!inv || !p) return
    setDetailMoreOpen(false)
    setBusy("清理中")
    try {
      const raw = (await inv("depth_project_delete", {
        projectId: p.id,
        onlyBin: true,
      })) as DepthProject
      const next = { ...p, ...raw, has_bin: false, bin_bytes: 0 }
      setCurrentProject(next)
      addProjectToState(next)
      showToast("已清理表盘文件", "success")
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setBusy("")
    }
  }

  const deleteProject = async () => {
    const inv = invoke
    const p = currentProject
    if (!inv || !p) return
    setDeleteAsk(false)
    setBusy("删除中")
    try {
      await inv("depth_project_delete", { projectId: p.id, onlyBin: false })
      setProjects((prev) => prev.filter((x) => x.id !== p.id))
      setCurrentProject(null)
      showToast("已删除", "success")
      backFromScreen()
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setBusy("")
    }
  }

  const batchDelete = async (onlyBin: boolean) => {
    const inv = invoke
    if (!inv || selectedIds.length === 0) return
    setBatchDeleteAsk(false)
    setBusy(onlyBin ? "清理中" : "删除中")
    try {
      for (const id of selectedIds) {
        await inv("depth_project_delete", { projectId: id, onlyBin })
      }
      setManageMode(false)
      setSelectedIds([])
      await loadProjects()
      showToast(onlyBin ? "已清理表盘文件" : "已删除", "success")
    } catch (e) {
      showToast(shortError(e), "error")
    } finally {
      setBusy("")
    }
  }

  const downloadCard = (
    <div className="flex flex-col items-center pt-10 pb-8">
      <div className="w-full max-w-[320px] bg-[var(--pf-card)] pf-card-border rounded-3xl p-6 flex flex-col items-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
        <div className="relative w-14 h-14 rounded-2xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center">
          <Cpu className="w-7 h-7" weight="duotone" />
          <Sparkle
            className="w-3.5 h-3.5 absolute -right-1 -top-1"
            weight="fill"
          />
        </div>
        <h2 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight mt-4 text-center">
          AI 抠图组件
        </h2>
        <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1 tabular-nums text-center">
          {sizeText(modelBytes)}
        </p>
        {downloading ? (
          <div className="w-full mt-5">
            <div className="h-1.5 rounded-full bg-[var(--pf-bg-10)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--pf-primary-solid)] transition-[width] duration-200"
                style={{ width: `${downloadPct}%` }}
              />
            </div>
            <p className="mt-2 text-center pf-fs-12 font-medium tabular-nums text-[var(--pf-muted)]">
              {downloadPct}%
            </p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void startDownload()}
            className="mt-5 w-full h-12 rounded-2xl bg-[var(--pf-primary-solid)] text-white pf-fs-16 font-semibold pf-press-card cursor-pointer"
          >
            {model?.needsUpdate ? "更新" : "下载"}
          </button>
        )}
      </div>
    </div>
  )

  const saveButton = (
    <PfPillButton
      variant="primary"
      disabled={
        !photo ||
        !currentStyle ||
        saving ||
        building ||
        installing ||
        segmenting
      }
      onClick={() => void saveWork()}
    >
      {saving ? "保存中" : "保存"}
    </PfPillButton>
  )

  const projectScreen: [number, number] = currentProject
    ? [currentProject.canvas_w || cw, currentProject.canvas_h || ch]
    : [cw, ch]
  const detailFrame = fitSize(projectScreen[0], projectScreen[1], 196, 272)
  const detailBinBytes = Number(currentProject?.bin_bytes) || 0

  const activeScreen = resolvedScreen
  const hasActiveScreen =
    !!activeScreen && activeScreen[0] > 0 && activeScreen[1] > 0
  const compatibleProjects =
    hasActiveScreen && activeScreen
      ? projects.filter(
          (p) =>
            !p.canvas_w ||
            !p.canvas_h ||
            (p.canvas_w === activeScreen[0] && p.canvas_h === activeScreen[1]),
        )
      : projects
  const unsupportedProjects =
    hasActiveScreen && activeScreen
      ? projects.filter(
          (p) =>
            !!p.canvas_w &&
            !!p.canvas_h &&
            (p.canvas_w !== activeScreen[0] || p.canvas_h !== activeScreen[1]),
        )
      : []

  const unsupportedGroups = groupWorksByDevice(
    unsupportedProjects,
    (p) => [p.canvas_w || 0, p.canvas_h || 0],
    (p) => p.device,
  )

  const selectedBytes = projects
    .filter((p) => selectedIds.includes(p.id))
    .reduce((n, p) => n + (Number(p.bin_bytes) || 0), 0)
  const allSelected =
    projects.length > 0 && selectedIds.length === projects.length

  // 主网格按当前设备列数自适应：212/192 手环 4 列，其余设备 3 列
  const mainCols = worksGridColsForCanvas(
    targetScreen?.[0] ?? compatibleProjects[0]?.canvas_w ?? cw,
  )
  const mainLayout = worksGridLayout(mainCols)

  const renderProjectCard = (p: DepthProject, cellMaxW: number) => {
    const thumbScreen: [number, number] = [p.canvas_w || cw, p.canvas_h || ch]
    const cardFrame = fitSize(
      thumbScreen[0],
      thumbScreen[1],
      cellMaxW,
      Math.round(cellMaxW * 2.55),
    )
    const cellRadius = previewCornerRadius(thumbScreen, cardFrame.w) + 3
    const isChecked = selectedIds.includes(p.id)
    return (
      <button
        key={p.id}
        type="button"
        onClick={() => {
          if (!manageMode) {
            openProject(p)
            return
          }
          setSelectedIds((prev) =>
            prev.includes(p.id)
              ? prev.filter((id) => id !== p.id)
              : [...prev, p.id],
          )
        }}
        className="relative w-full min-w-0 flex flex-col items-center pf-press cursor-pointer"
      >
        <div
          className={`relative ${
            manageMode && isChecked
              ? "p-[2px] ring-2 ring-[var(--pf-primary)]"
              : ""
          }`}
          style={{ borderRadius: cellRadius }}
        >
          <DialPreviewFrame
            screen={thumbScreen}
            width={cardFrame.w}
            height={cardFrame.h}
            className="shrink-0"
          >
            {p.preview_b64 ? (
              <img
                src={`data:image/png;base64,${p.preview_b64}`}
                alt=""
                draggable={false}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-20)]">
                <ImageSquare className="w-5 h-5" weight="duotone" />
              </div>
            )}
          </DialPreviewFrame>
          {manageMode && (
            <span className="absolute top-1 right-1 z-10">
              {isChecked ? (
                <CheckCircle
                  weight="fill"
                  className="w-5 h-5 text-[var(--pf-primary)] drop-shadow-[0_1px_3px_rgba(0,0,0,0.35)]"
                />
              ) : (
                <span className="block w-5 h-5 rounded-full border-2 border-white/85 bg-black/30 backdrop-blur-sm" />
              )}
            </span>
          )}
        </div>
        <span className="mt-1.5 w-full text-center pf-fs-12 font-semibold text-[var(--pf-ink)] truncate">
          {p.title?.trim() || "景深表盘"}
        </span>
        {!p.has_bin && (
          <span className="mt-1 pf-fs-12 text-[var(--pf-muted)]">本地作品</span>
        )}
      </button>
    )
  }

  const depthFaces = screen === "home" ? marketFaces.filter(face => face.supportsDepth) : []
  const firstStyle = galleryItems[0]
  const singleDepthFace = depthFaces.find(face => face.showcaseUrl)
  const showcaseItems = screen !== "home" || !canBrowse || !firstStyle ? [] : depthFaces.length > 1
    ? depthFaces.map(face => ({
        id: face.id, name: face.name, screen: face.screen, face,
        // 景深接口目前只下发当前画布的样式列表，识别不到款式前缀时试做该画布的首样式。
        st: (face.videoTemplateId && galleryItems.find(st => st.id.startsWith(`${face.videoTemplateId}_`))) || firstStyle,
      }))
    : galleryItems.map((st, index) => {
        const face = index === 0 && navigator.onLine ? singleDepthFace : undefined
        return { id: st.id, name: `样式 ${index + 1}`, screen: face?.screen ?? targetScreen, st, face }
      })

  const showShowcase = showcaseItems.length > 0 || (resolvingScreen || (canBrowse && (booting || loadingTemplates || templates === null) && !loadError))

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative">
      {screen === "home" && (
        <CreatorHomePage
          key={`home-${screenSeq}`}
          title="景深表盘"
          heroTitle="用照片制作景深效果"
          showcase={showShowcase && (
            <CreatorShowcaseCarousel
              items={showcaseItems}
              loading={booting || loadingTemplates || templates === null}
              fallbackScreen={targetScreen}
              onSelect={({ st }) => startNew(st)}
              renderCover={({ st, face }, active) => {
                const fallback = (depthFaces.length > 1 ? face?.coverUrl : assetUrl(st.thumb_url)) || face?.coverUrl
                const url = face?.showcaseUrl
                const Cover = depthFaces.length === 1 || face?.paidProductId === "p_jgrf0i51hcyt" ||
                  face?.videoTemplateId === "awos" ? AwosCover : CollectionCover
                return navigator.onLine && url
                  ? <Cover key={url} url={url} fallback={fallback || ""} forceActive={active} loop />
                  : fallback && <img src={fallback} alt="" className="size-full object-cover" />
              }}
            />
          )}
          trial={templates?.unlocked === false}
          heroIcon={<Stack className="w-6 h-6" />}
          worksIcon={<Images className="w-6 h-6" />}
          worksCountLabel={
            projects.length > 0 ? `${projects.length} 个` : "暂无作品"
          }
          onBack={onBack}
          onStart={openTemplates}
          onOpenWorks={() => {
            if (!loadingProjects && projects.length === 0) {
              showToast("当前暂无作品", "info")
              return
            }
            openProjects()
          }}
          scrollRef={homeScroll.ref}
          onScroll={homeScroll.onScroll}
          animClass={screenAnimClass}
        />
      )}

      {screen === "projects" && (
        <WorksGridPage
          key={`projects-${screenSeq}`}
          animClass={screenAnimClass}
          onBack={backFromScreen}
          manageMode={manageMode}
          canManage={!loadingProjects && projects.length > 0}
          onToggleManage={() => {
            if (manageMode) {
              setManageMode(false)
              setSelectedIds([])
              setBatchDeleteAsk(false)
              return
            }
            setSelectedIds(projects.map((p) => p.id))
            setManageMode(true)
          }}
          scrollRef={projectsScroll.ref}
          onScroll={projectsScroll.onScroll}
          allSelected={allSelected}
          onToggleSelectAll={() =>
            setSelectedIds(allSelected ? [] : projects.map((p) => p.id))
          }
          selectedCount={selectedIds.length}
          selectedSizeText={
            selectedBytes > 0 ? sizeText(selectedBytes) : undefined
          }
          onRequestDelete={() => setBatchDeleteAsk(true)}
          emptyCurrentLabel={
            compatibleProjects.length === 0 && unsupportedProjects.length > 0
              ? "当前设备暂无作品"
              : undefined
          }
          unsupportedCount={unsupportedProjects.length}
          unsupportedContent={
            unsupportedProjects.length > 0 ? (
              <div className="flex flex-col gap-5">
                {unsupportedGroups.map((group) => {
                  const layout = worksGridLayout(group.cols)
                  return (
                    <div key={group.key}>
                      <div className="flex items-center justify-between px-0.5 mb-2.5">
                        <span className="pf-fs-12 font-semibold text-[var(--pf-muted)]">
                          {group.label}
                        </span>
                        <span className="pf-fs-11 font-normal text-[var(--pf-muted)] tabular-nums">
                          {group.items.length}
                        </span>
                      </div>
                      <div ref={motionList} className={layout.gridClass}>
                        {group.items.map((p) =>
                          renderProjectCard(p, layout.cellMaxW),
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : undefined
          }
        >
          {loadingProjects ? (
            <div className="h-full min-h-[320px] flex items-center justify-center">
              <CircleNotch className="w-7 h-7 text-[var(--pf-primary)] animate-spin" />
            </div>
          ) : projects.length === 0 ? (
            <div className="py-20 flex flex-col items-center justify-center">
              <button
                type="button"
                onClick={openTemplates}
                aria-label="制作景深表盘"
                className="w-20 h-28 rounded-3xl border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-card)] text-[var(--pf-muted)] flex items-center justify-center pf-press cursor-pointer"
              >
                <Plus className="w-7 h-7 stroke-[2]" />
              </button>
            </div>
          ) : compatibleProjects.length > 0 ? (
            <div ref={motionList} className={mainLayout.gridClass}>
              {compatibleProjects.map((p) =>
                renderProjectCard(p, mainLayout.cellMaxW),
              )}
            </div>
          ) : null}
        </WorksGridPage>
      )}

      {screen === "project" && (
        <WorkDetailPage
          key={`project-${screenSeq}`}
          animClass={screenAnimClass}
          title={
            currentProject?.title?.trim() ||
            currentProject?.style_name ||
            "作品详情"
          }
          onBack={backFromScreen}
          scrollRef={projectScroll.ref}
          onScroll={projectScroll.onScroll}
          preview={
            currentProject ? (
              <DialPreviewFrame
                screen={projectScreen}
                width={detailFrame.w}
                height={detailFrame.h}
                className="select-none"
              >
                {currentProject.preview_b64 ? (
                  <img
                    src={`data:image/png;base64,${currentProject.preview_b64}`}
                    alt=""
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-20)]">
                    <Stack className="w-8 h-8" weight="duotone" />
                  </div>
                )}
              </DialPreviewFrame>
            ) : (
              <ImageSquare
                className="w-10 h-10 text-[var(--pf-i-20)]"
                weight="duotone"
              />
            )
          }
          primaryLabel={!currentProject?.has_bin && !unlocked ? "解锁并安装" : "安装"}
          primaryIcon={<DeviceMobile className="w-5 h-5" />}
          primaryDisabled={!currentProject || installing || booting}
          onPrimaryClick={() => void installSavedProject()}
          onSecondaryClick={() => { if (currentProject) void openEditorForProject(currentProject) }}
          storageTotalText={
            detailBinBytes > 0 ? sizeText(detailBinBytes) : "0 B"
          }
          storageRows={[
            {
              key: "bin",
              label: "表盘文件",
              sizeText: detailBinBytes > 0 ? sizeText(detailBinBytes) : "0 B",
              has: !!currentProject?.has_bin,
              onClear: () => void clearProjectBin(),
            },
          ]}
          onRequestDelete={() => setDeleteAsk(true)}
          moreOpen={detailMoreOpen}
          setMoreOpen={setDetailMoreOpen}
        />
      )}

      {screen === "templates" && (
        <div
          key={`templates-${screenSeq}`}
          className={`flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] ${screenAnimClass} select-none relative`}
        >
          <TopBar
            title="选择模板"
            onBack={backFromScreen}
            right={!unlocked && canBrowse && galleryItems.length > 0 && !booting && !resolvingScreen && !loadingTemplates && !loadError && (
              <PfPillButton
                variant="secondary"
                aria-label={paidBound ? "同步已购" : "已购绑定"}
                onClick={paidBound ? () => void loadTemplates() : onOpenPaid}
              >
                {paidBound ? "同步已购" : "已购绑定"}
              </PfPillButton>
            )}
          />
          <div className="flex-1 min-h-0 overflow-hidden relative">
            <div
              ref={templatesScroll.ref}
              onScroll={templatesScroll.onScroll}
              data-rb="y"
              data-rb-always="1"
              className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-10"
            >
              {!deviceConnected && !resolvingScreen && (
                <TrialCanvasPicker sizes={templates?.canvases ?? [[192, 490], [212, 520], [336, 480], [432, 514]]}
                  value={targetScreen} onChange={size => { setTrialSize(size); setStyleId("") }} />
              )}
              {booting || resolvingScreen ? (
                <div className="h-full min-h-[320px] flex items-center justify-center">
                  <CircleNotch className="w-7 h-7 text-[var(--pf-primary)] animate-spin" />
                </div>
              ) : !canBrowse ? (
                <div className="h-full min-h-[320px] flex flex-col items-center justify-center gap-3 pb-16">
                  <DeviceMobile
                    className="w-12 h-12 text-[var(--pf-i-25)]"
                    weight="duotone"
                  />
                  <p className="pf-fs-14 font-normal text-[var(--pf-muted)]">
                    {deviceConnected ? "当前设备暂未适配" : "请先连接或选择设备"}
                  </p>
                </div>
              ) : galleryItems.length === 0 ? (
                <div className="h-full min-h-[320px] flex flex-col items-center justify-center gap-3 pb-16">
                  <ImageSquare
                    className="w-12 h-12 text-[var(--pf-i-25)]"
                    weight="duotone"
                  />
                  <p className="pf-fs-14 font-normal text-[var(--pf-muted)]">
                    当前机型暂未适配
                  </p>
                  {loadError && (
                    <button
                      type="button"
                      onClick={() => void retryBoot()}
                      className="mt-1 h-9 px-4 rounded-full bg-[var(--pf-bg-8)] pf-fs-13 font-medium text-[var(--pf-ink)] pf-press cursor-pointer"
                    >
                      重试
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] truncate">
                          AWOS
                        </h3>
                        <p className="pf-fs-12 font-normal text-[var(--pf-muted)] mt-0.5 truncate">
                          {galleryItems.length} 种样式
                        </p>
                      </div>
                      {unlocked ? <CheckCircle className="size-5 shrink-0 text-[var(--pf-ok)]" /> : <TrialBadge />}
                    </div>

                    <PreviewGrid columns={3} maxWidth={84}>
                      {cellWidth => galleryItems.map((st, i) => {
                        const thumb = styleThumbSize(cw, ch, cellWidth)
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => startNew(st)}
                            className="w-full min-w-0 flex flex-col items-center gap-1.5 pf-press cursor-pointer"
                          >
                            <span className="flex flex-1 w-full items-end justify-center">
                              <span className="relative inline-flex">
                                <DialPreviewFrame
                                  screen={[cw, ch]}
                                  width={thumb.w}
                                  height={thumb.h}
                                >
                                  {st.thumb_url ? (
                                    <img
                                      src={assetUrl(st.thumb_url)}
                                      alt=""
                                      loading="lazy"
                                      decoding="async"
                                      crossOrigin="anonymous"
                                      draggable={false}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-20)]">
                                      <Stack
                                        className="w-4 h-4"
                                        weight="duotone"
                                      />
                                    </div>
                                  )}
                                </DialPreviewFrame>
                              </span>
                            </span>
                            <span className="w-full text-center pf-fs-12 font-semibold text-[var(--pf-ink)] truncate">
                              样式 {i + 1}
                            </span>
                          </button>
                        )
                      })}
                    </PreviewGrid>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {screen === "edit" && (
        <div
          key={`edit-${screenSeq}`}
          className={`flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] ${screenAnimClass} select-none relative`}
        >
          <TopBar
            title={styleTitle}
            onBack={backFromScreen}
            right={photo ? saveButton : undefined}
          />
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              const input = e.currentTarget
              void pickPhoto(f).finally(() => { input.value = "" })
            }}
          />

          {booting && !photo ? (
            <div className="flex-1 min-h-0 flex items-center justify-center">
              <CircleNotch className="w-7 h-7 text-[var(--pf-primary)] animate-spin" />
            </div>
          ) : !modelReady ? (
            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar subpage-top px-6 pb-10">
              {downloadCard}
            </div>
          ) : !currentStyle ? (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 pb-16">
              <ImageSquare
                className="w-12 h-12 text-[var(--pf-i-25)]"
                weight="duotone"
              />
              <p className="pf-fs-14 font-normal text-[var(--pf-muted)]">
                {resolvedScreen || deviceConnected ? "当前机型暂未适配" : "请先连接设备"}
              </p>
              {loadError && (
                <button
                  type="button"
                  onClick={() => void retryBoot()}
                  className="h-9 px-4 rounded-full bg-[var(--pf-bg-8)] pf-fs-13 font-medium text-[var(--pf-ink)] pf-press cursor-pointer"
                >
                  重试
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                ref={stageRef}
                data-no-rb="1"
                onTouchStart={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
                className={`shrink-0 relative flex flex-col items-center justify-center touch-none overscroll-none px-6 subpage-top pb-3 bg-[var(--pf-page)] z-10 ${!photo && !slotEditOpen ? (galleryItems.length > 1 ? "flex-1 min-h-0" : "h-full pb-20") : ""}`}
              >
                <div className="relative">
                  <DialPreviewFrame
                    screen={[cw, ch]}
                    width={frame.w}
                    height={frame.h}
                    frameRef={frameRef}
                    innerClassName=""
                    innerStyle={{ background: "#000000", touchAction: "none" }}
                    style={{ touchAction: "none" }}
                    onPointerDown={onStagePointerDown}
                    onPointerMove={onStagePointerMove}
                    onPointerUp={endStagePointer}
                    onPointerCancel={endStagePointer}
                  >
                    <div className="absolute inset-0 overflow-hidden">
                      <div
                        className="absolute top-0 left-0"
                        style={{
                          width: cw,
                          height: ch,
                          transform: `scale(${stageK})`,
                          transformOrigin: "0 0",
                        }}
                      >
                        <canvas
                          ref={bgCanvasRef}
                          width={cw}
                          height={ch}
                          className="absolute inset-0 w-full h-full"
                        />
                        {photo && (useSlotLayers
                          ? behindFgUrls.map((url, i) => (
                              <img
                                key={`behind-${i}-${url}`}
                                src={url}
                                alt=""
                                crossOrigin="anonymous"
                                draggable={false}
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              />
                            ))
                          : timeUrl && (
                              <img
                                src={timeUrl}
                                alt=""
                                crossOrigin="anonymous"
                                draggable={false}
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              />
                            ))}
                        <canvas
                          ref={fgCanvasRef}
                          width={cw}
                          height={ch}
                          className="absolute inset-0 w-full h-full pointer-events-none"
                        />
                        {photo && (useSlotLayers
                          ? aboveFgUrls.map((url, i) => (
                              <img
                                key={`above-${i}-${url}`}
                                src={url}
                                alt=""
                                crossOrigin="anonymous"
                                draggable={false}
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              />
                            ))
                          : widgetsUrl && (
                              <img
                                src={widgetsUrl}
                                alt=""
                                crossOrigin="anonymous"
                                draggable={false}
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              />
                            ))}
                      </div>
                    </div>
                    {!photo && !segmenting && !slotEditOpen && (
                      <button aria-label="选择照片"
                        type="button"
                        onClick={openPicker}
                        className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 text-white/90 bg-[#30343e] active:bg-[#262a33] transition-colors cursor-pointer"
                      >
                        <Plus className="size-7" />
                        <span className="pf-fs-14 font-medium">选照片</span>
                      </button>
                    )}
                    {segmenting && (
                      <>
                        <div className="absolute inset-0 bg-black/25 pointer-events-none z-10" aria-hidden="true" />
                        <div className="wf-scan-beam" aria-hidden="true" />
                        <div className="absolute inset-x-0 top-[60%] -translate-y-1/2 z-20 flex justify-center pointer-events-none px-1.5">
                          <div className="bg-black/55 backdrop-blur-md text-white rounded-full px-3 py-1.5 flex items-center gap-1.5 pf-fs-12 font-medium whitespace-nowrap shrink-0">
                            <CircleNotch className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span>抠图中</span>
                          </div>
                        </div>
                      </>
                    )}
                    {slotEditOpen && editableSlots.length > 0 && (
                      <SlotCanvasOverlay
                        slots={editableSlots}
                        activeSlotIndex={
                          activeSlotIndex ?? editableSlots[0].slot_index
                        }
                        canvasW={cw}
                        canvasH={ch}
                        onSelectSlot={setActiveSlotIndex}
                      />
                    )}
                  </DialPreviewFrame>

                </div>
                {!photo && !segmenting && <p className="pf-note mt-3 text-center">选好照片后自动识别主体，可手动修补</p>}
                {photo && editableSlots.length > 0 && (
                  <div className="mt-2 flex items-center justify-center">
                    <SlotPreviewPill
                      active={slotEditOpen}
                      customized={slotCustomized}
                      count={editableSlots.length}
                      onToggle={() => setSlotEditOpen((v) => !v)}
                    />
                  </div>
                )}
              </div>

              {segmentError && !segmenting && (
                <div className="shrink-0 px-6 pb-2 flex items-center gap-2">
                  <span className="flex-1 min-w-0 pf-fs-12 font-medium text-[var(--pf-danger)] truncate">
                    {segmentError}
                  </span>
                  <button
                    type="button"
                    onClick={() => void retrySegment()}
                    className="h-8 px-3 shrink-0 rounded-full bg-[var(--pf-bg-5)] pf-fs-12 font-medium text-[var(--pf-ink)] pf-press cursor-pointer"
                  >
                    重试
                  </button>
                </div>
              )}

              {!photo && !slotEditOpen && (
                <div className="shrink-0 px-4 pb-6 safe-bottom-panel">
                  <StyleGallery
                    items={galleryItems.map((st, i) => ({
                      id: st.id,
                      name: st.name?.trim() || `样式 ${i + 1}`,
                      thumbUrl: st.thumb_url
                        ? assetUrl(st.thumb_url)
                        : undefined,
                      screen: (st.screen && st.screen.length >= 2
                        ? [st.screen[0], st.screen[1]]
                        : [cw, ch]) as [number, number],
                    }))}
                    activeId={currentStyle?.id ?? ""}
                    filterScreen={targetScreen}
                    crossOrigin="anonymous"
                    onSelect={(id) => {
                      setFallbackStyle(null)
                      setStyleId(id)
                      setEditDirty(true)
                    }}
                    fallbackIcon={
                      <Stack className="w-4 h-4" weight="duotone" />
                    }
                  />
                </div>
              )}
              <div className={photo ? "flex-1 min-h-0 overflow-hidden relative" : "hidden"}>
                <div
                  ref={editScroll.ref}
                  onScroll={editScroll.onScroll}
                  data-rb="y"
                  data-rb-always="1"
                  className="h-full overflow-y-auto no-scrollbar px-3.5 pt-1 pb-28 flex flex-col gap-3"
                >
                  {slotEditOpen && editableSlots.length > 0 && (
                    <SlotPreviewPanel
                      slots={styleSlots}
                      activeSlotIndex={
                        activeSlotIndex ?? editableSlots[0].slot_index
                      }
                      selection={currentSlotSelection}
                      canvasW={cw}
                      canvasH={ch}
                      resolveUrl={assetUrl}
                      onSelectSlot={setActiveSlotIndex}
                      onSelectVariant={selectSlotVariant}
                      onResetAll={resetSlotSelection}
                      onDone={() => setSlotEditOpen(false)}
                    />
                  )}
                  <div
                    className={`flex flex-col gap-3 ${
                      slotEditOpen && editableSlots.length > 0 ? "hidden" : ""
                    }`}
                  >
                    {photo && (
                      <StyleGallery
                        items={galleryItems.map((st, i) => ({
                          id: st.id,
                          name: st.name?.trim() || `样式 ${i + 1}`,
                          thumbUrl: st.thumb_url
                            ? assetUrl(st.thumb_url)
                            : undefined,
                          screen: (st.screen && st.screen.length >= 2
                            ? [st.screen[0], st.screen[1]]
                            : [cw, ch]) as [number, number],
                        }))}
                        activeId={currentStyle?.id ?? ""}
                        filterScreen={targetScreen}
                        crossOrigin="anonymous"
                        onSelect={(id) => {
                          setFallbackStyle(null)
                          setStyleId(id)
                          setEditDirty(true)
                        }}
                        fallbackIcon={
                          <Stack className="w-4 h-4" weight="duotone" />
                        }
                      />
                    )}

                    {photo && (
                      <EditorCard title="照片" status="照片">
                        <MediaPicker
                          hasMedia={!!photo}
                          emptyLabel="选图"
                          replaceLabel="更换照片"
                          previewUrl={photo?.url}
                          onPick={openPicker}
                          disabled={segmenting}
                        />
                        <GenSlider
                          icon={<ArrowsOutSimple className="w-4 h-4" />}
                          label="缩放"
                          value={scale}
                          ctl={{
                            default: 1,
                            min: 0.5,
                            max: 3,
                            step: 0.01,
                            adjustable: true,
                          }}
                          text={`${scale.toFixed(2)}x`}
                          onChange={(v) => {
                            setScale(v)
                            setEditDirty(true)
                          }}
                        />
                        <GenSlider
                          icon={<ArrowCounterClockwise className="w-4 h-4" />}
                          label="旋转"
                          value={rotation}
                          ctl={{
                            default: 0,
                            min: -180,
                            max: 180,
                            step: 1,
                            adjustable: true,
                          }}
                          text={`${rotation > 0 ? "+" : ""}${Math.round(rotation)}°`}
                          onChange={(v) => {
                            setRotation(v)
                            setEditDirty(true)
                          }}
                        />
                        <GenSlider
                          icon={<SunDim className="w-4 h-4" />}
                          label="压暗"
                          value={darken}
                          ctl={{
                            default: 0,
                            min: 0,
                            max: 0.8,
                            step: 0.01,
                            adjustable: true,
                          }}
                          text={`${Math.round(darken * 100)}%`}
                          onChange={(v) => {
                            setDarken(v)
                            setEditDirty(true)
                          }}
                        />
                        <GenSlider
                          icon={<Drop className="w-4 h-4" />}
                          label="模糊"
                          value={blur}
                          ctl={{
                            default: 0,
                            min: 0,
                            max: 24,
                            step: 1,
                            adjustable: true,
                          }}
                          text={`${Math.round(blur)}`}
                          onChange={(v) => {
                            setBlur(v)
                            setEditDirty(true)
                          }}
                        />
                        <FlipToggleRow
                          flipX={flipX}
                          flipY={flipY}
                          onToggleX={() => {
                            setFlipX((v) => !v)
                            setEditDirty(true)
                          }}
                          onToggleY={() => {
                            setFlipY((v) => !v)
                            setEditDirty(true)
                          }}
                        />
                        <EditorResetButton onClick={resetAdjust} />
                      </EditorCard>
                    )}

                    {photo && (
                      <EditorCard title="景深" headerRight={
                        segmenting ? (
                          <span className="flex items-center gap-1.5 text-[var(--pf-muted)] whitespace-nowrap shrink-0">
                            <CircleNotch className="w-4 h-4 animate-spin shrink-0" weight="bold" />
                            <span className="pf-fs-12 font-medium">抠图中</span>
                          </span>
                        ) : hasFg ? (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={depthOn}
                            aria-label="景深"
                            onClick={toggleDepth}
                            className={`w-[52px] h-[30px] rounded-full p-1 transition-colors duration-200 flex items-center shrink-0 cursor-pointer ${
                              depthOn
                                ? "bg-[var(--pf-ok-solid)]"
                                : "bg-[var(--pf-bg-10)]"
                            }`}
                          >
                            <div
                              className={`w-[22px] h-[22px] rounded-full bg-white shadow-xs transition-transform duration-200 ${
                                depthOn ? "translate-x-[22px]" : "translate-x-0"
                              }`}
                            />
                          </button>
                        ) : null
                      }>

                        {depthOn && hasFg && !segmenting && (
                          <button aria-label="修补前景"
                            type="button"
                            onClick={openMaskEdit}
                            className="w-full h-11 rounded-xl bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] pf-press-card px-3.5 flex items-center justify-between cursor-pointer"
                          >
                            <span className="flex items-center gap-2 pf-fs-14 font-semibold text-[var(--pf-ink)]">
                              <PaintBrush className="w-4 h-4 text-[var(--pf-primary)]" />
                              修补
                            </span>
                            <CaretRight className="w-4 h-4 text-[var(--pf-i-50)] stroke-[2]" />
                          </button>
                        )}
                      </EditorCard>
                    )}
                  </div>
                </div>
              </div>

              {photo && <BottomBar className="flex-col">
                {installing && installPct > 0 && (
                  <div className="w-full h-1 rounded-full bg-[var(--pf-bg-10)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--pf-primary-solid)] transition-[width] duration-200"
                      style={{ width: `${installPct}%` }}
                    />
                  </div>
                )}
                {installed && (
                  <div className="flex items-center gap-1.5 text-[var(--pf-ok)]">
                    <CheckCircle className="w-4 h-4" weight="fill" />
                    <span className="pf-fs-12 font-semibold">安装完成</span>
                  </div>
                )}
                <PfButton
                  size="lg"
                  fullWidth
                  disabled={
                    saving ||
                    building ||
                    installing ||
                    segmenting ||
                    !currentStyle
                  }
                  aria-label="生成作品"
                  onClick={() => void buildAndInstall()}
                >
                  {building || saving ? (
                    <CircleNotch
                      className="w-5 h-5 animate-spin"
                      weight="bold"
                    />
                  ) : !unlocked ? (
                    <Check className="w-5 h-5" />
                  ) : (
                    <DeviceMobile className="w-5 h-5" weight="duotone" />
                  )}
                  {building || saving ? "生成中" : "生成作品"}
                </PfButton>
              </BottomBar>}
            </>
          )}
        </div>
      )}

      {screen === "mask_edit" && (
        <div
          key={`mask_edit-${screenSeq}`}
          className={`flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] ${screenAnimClass} select-none relative`}
        >
          <TopBar
            title="修补前景"
            leftLabel="取消"
            onBack={cancelMaskEdit}
            right={
              <PfPillButton variant="primary" onClick={finishMaskEdit}>
                完成
              </PfPillButton>
            }
          />

          <div
            className="flex-1 min-h-0 flex flex-col"
            style={{ paddingTop: TOPBAR_H }}
          >
            <div className="relative flex shrink-0 justify-center pt-2">
              <div role="group" aria-label="修补视图" className="flex rounded-full bg-[var(--pf-bg-5)] p-0.5">
                {(["mask", "preview"] as const).map(view => (
                  <button key={view} type="button" aria-pressed={maskView === view}
                    onClick={() => {
                      if (maskView !== view) cancelMaskStroke()
                      setMaskView(view)
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 pf-fs-13 rounded-full ${maskView === view
                      ? "bg-[var(--pf-card)] shadow-sm font-semibold text-[var(--pf-ink)]"
                      : "text-[var(--pf-muted)]"}`}>
                    {view === "mask" ? <><Stack className="size-4" />蒙版</> : <><Eye className="size-4" />预览</>}
                  </button>
                ))}
              </div>
              {maskZoom > 1.05 && (
                <button type="button" onClick={resetMaskViewport} aria-label="还原视图"
                  className="absolute right-3 top-1 inline-flex size-11 items-center justify-center rounded-full pf-fs-13 font-semibold text-[var(--pf-primary)]">
                  复位
                </button>
              )}
            </div>
            <div
              ref={maskAreaRef}
              data-no-rb="1"
              className="flex-1 min-h-0 flex items-center justify-center px-3.5 py-3 touch-none overscroll-none"
            >
              <DialPreviewFrame
                screen={[cw, ch]}
                width={maskFrame.w}
                height={maskFrame.h}
                frameRef={maskFrameRef}
                innerClassName=""
                innerStyle={{ background: "#000000", touchAction: "none" }}
                style={{ touchAction: "none" }}
                onPointerDown={onMaskPointerDown}
                onPointerMove={onMaskPointerMove}
                onPointerUp={onMaskPointerUp}
                onPointerCancel={onMaskPointerUp}
              >
                <div className="absolute inset-0 overflow-hidden">
                  <div
                    className="absolute inset-0 flex items-center justify-center"
                    style={{
                      transform: `translate(${maskPan.x}px, ${maskPan.y}px) scale(${maskZoom})`,
                      transformOrigin: "center center",
                    }}
                  >
                    <div
                      className="relative"
                      style={{ width: maskFrame.w, height: maskFrame.h }}
                    >
                      <canvas
                        ref={maskBgCanvasRef}
                        width={cw}
                        height={ch}
                        className="absolute inset-0 w-full h-full"
                      />
                      {useSlotLayers
                        ? behindFgUrls.map((url, i) => (
                            <img
                              key={`mask-behind-${i}-${url}`}
                              src={url}
                              alt=""
                              crossOrigin="anonymous"
                              draggable={false}
                              className="absolute inset-0 w-full h-full pointer-events-none"
                              style={{
                                opacity: maskView === "mask" ? 0.35 : 1,
                              }}
                            />
                          ))
                        : timeUrl && (
                            <img
                              src={timeUrl}
                              alt=""
                              crossOrigin="anonymous"
                              draggable={false}
                              className="absolute inset-0 w-full h-full pointer-events-none"
                              style={{
                                opacity: maskView === "mask" ? 0.35 : 1,
                              }}
                            />
                          )}
                      <canvas
                        ref={maskFgCanvasRef}
                        width={cw}
                        height={ch}
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      />
                      {maskView === "mask" && (
                        <canvas
                          ref={maskHighlightRef}
                          width={cw}
                          height={ch}
                          className="absolute inset-0 w-full h-full pointer-events-none"
                        />
                      )}
                      {maskView === "preview" &&
                        (useSlotLayers
                          ? aboveFgUrls.map((url, i) => (
                              <img
                                key={`mask-above-${i}-${url}`}
                                src={url}
                                alt=""
                                crossOrigin="anonymous"
                                draggable={false}
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              />
                            ))
                          : widgetsUrl && (
                              <img
                                src={widgetsUrl}
                                alt=""
                                crossOrigin="anonymous"
                                draggable={false}
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              />
                            ))}
                    </div>
                  </div>
                </div>

                {brushPreviewVisible && maskView === "mask" && (
                  <div
                    aria-hidden="true"
                    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/75 bg-white/10 pointer-events-none z-10"
                    style={{
                      width: brushSize * maskStageK * maskZoom,
                      height: brushSize * maskStageK * maskZoom,
                    }}
                  />
                )}
              </DialPreviewFrame>
            </div>

            <div className="shrink-0 px-3.5 pt-3 safe-bottom-panel bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col gap-2.5">
              <div
                onPointerDown={() => setBrushPreviewVisible(true)}
                onPointerUp={() => setBrushPreviewVisible(false)}
                onPointerCancel={() => setBrushPreviewVisible(false)}
                onPointerLeave={() => setBrushPreviewVisible(false)}
              >
                <GenSlider
                  icon={<Circle className="w-4 h-4" />}
                  label="笔刷"
                  value={brushSize}
                  ctl={{
                    default: 18,
                    min: 4,
                    max: 48,
                    step: 1,
                    adjustable: true,
                  }}
                  text={`${brushSize}`}
                  onChange={setBrushSize}
                />
              </div>
              <div className="grid grid-cols-2 items-center gap-3">
                <div role="group" aria-label="画笔模式" className="rounded-full bg-[var(--pf-bg-5)] p-1">
                  <div className="relative grid grid-cols-2">
                    <span
                      aria-hidden="true"
                      className={`pf-mask-slider absolute inset-y-0 left-0 w-1/2 rounded-full bg-[var(--pf-card)] shadow-sm transition-transform duration-200 motion-reduce:transition-none ${
                        maskTool === "erase" ? "translate-x-full" : ""
                      }`}
                    />
                    {(["paint", "erase"] as const).map(tool => {
                      const Icon = tool === "paint" ? PaintBrush : Eraser
                      return (
                        <button
                          key={tool}
                          type="button"
                          aria-pressed={maskTool === tool}
                          onClick={() => { setMaskView("mask"); setMaskTool(tool) }}
                          className={`relative flex h-9 items-center justify-center gap-1 rounded-full pf-fs-13 whitespace-nowrap cursor-pointer after:absolute after:-inset-y-1 after:inset-x-0 ${
                            maskTool === tool ? "text-[var(--pf-primary)] font-semibold" : "text-[var(--pf-muted)] font-medium"
                          }`}
                        >
                          <Icon className="size-4" />
                          {tool === "paint" ? "保留" : "擦除"}
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  disabled={draftHistoryLen === 0}
                  onClick={undoDraft}
                  className="h-11 rounded-full pf-fs-13 font-medium text-[var(--pf-muted)] flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-35 disabled:cursor-default"
                >
                  <ArrowCounterClockwise className="w-4 h-4" />
                  撤销
                </button>
                <button
                  type="button"
                  onClick={resetDraftMask}
                  className="h-11 rounded-full pf-fs-13 font-medium text-[var(--pf-muted)] flex items-center justify-center gap-1 transition-all cursor-pointer"
                >
                  <Broom className="w-4 h-4" />
                  重置
                </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <ActionSheet
        open={batchDeleteAsk && selectedIds.length > 0}
        title={`已选 ${selectedIds.length} 个作品`}
        description="删除会移除整个作品。清理只移除表盘文件，保留编辑素材。"
        onClose={() => setBatchDeleteAsk(false)}
        actions={[
          {
            key: "delete",
            label: "删除",
            tone: "danger",
            onClick: () => void batchDelete(false),
          },
          {
            key: "clear",
            label: "清理",
            tone: "primary",
            onClick: () => void batchDelete(true),
          },
        ]}
      />

      <ConfirmDialog
        open={deleteAsk && !!currentProject}
        title="删除作品"
        confirmLabel="删除"
        danger
        onConfirm={() => void deleteProject()}
        onCancel={() => setDeleteAsk(false)}
      />

      <UnsavedChangesSheet
        open={editDiscardAsk}
        title="放弃更改？"
        description="退出后，未保存的表盘改动将丢失。"
        onDiscard={confirmDiscardEdit}
        onCancel={cancelDiscardEdit}
      />

      <UnsavedChangesSheet
        open={discardMaskAsk}
        title="放弃修补？"
        description="退出后，本次对前景的修补将丢失。"
        onDiscard={confirmDiscardMask}
        onCancel={cancelDiscardMask}
      />

      <UnlockSheet
        open={unlockAsk}
        preview={currentProject?.preview_b64 && (
          <DialPreviewFrame screen={projectScreen} width={Math.round(124 * projectScreen[0] / projectScreen[1])} height={124}>
            <img src={`data:image/png;base64,${currentProject.preview_b64}`} alt="作品预览" className="size-full object-cover" />
          </DialPreviewFrame>
        )}
        title={templates?.unlock_product_name || "AWOS"}
        paidBound={!!paidBound}
        onClose={() => setUnlockAsk(false)}
        onOpenPaid={() => onOpenPaid?.()}
        onBuy={goUnlock}
        onRefresh={async () => {
          const v = await loadTemplates()
          if (!v) throw new Error("刷新失败")
          return v.unlocked
        }}
        showToast={showToast}
      />

      <BusyOverlay text={busy || null} />
    </div>
  )
}
