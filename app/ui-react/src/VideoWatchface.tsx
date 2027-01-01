import { useSoftKeyboard } from "./hooks/useSoftKeyboard"
import { useAppCtx } from "./app/AppContext"
import { reportFailure } from "./app/diagnosticEvents.ts";
import { guideUpgrade, issueText, safeMessage, specificIssue } from "./app/errorDisplay";
import { motionList, usePreviewMotion } from "./hooks/listMotion"
import type { NavigationHistory } from "./app/navigationHistory";
import { StudioScreens } from "./components/StudioScreens"
import { useCreatorHomeReady } from "./components/CreatorPlayback"
import CreatorWebpCover from "./components/CreatorWebpCover"
import { scrollBehavior, usePageMotion } from "./hooks/usePageMotion"
import { useProjectAction } from "./hooks/useProjectAction"
import { EmptyState, LoadingState, LoadError, PreviewGrid, usePreviewHeight } from "./components/PageElements"
/**
 * 视频表盘（动态表盘）制作页。
 *
 * 流程：选模板/样式 → 选视频 → 裁画面 + 截 ≤5 秒 → 选帧数 → 抽帧上传 → 后台打包
 *      → 下载成品 → 本地加密留档 → 安装到手表（可退出 App，回来继续看结果）。
 *
 * 界面上不出现任何模板工程文件：客户端只拿到模板封面和最终 .bin。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWatchfaceDeviceScreen } from "./app/useWatchfaceDeviceScreen";
import { useCreatorMarketFaces } from "./app/useCreatorMarketFaces";
import AwosCover from "./components/AwosCover";
import CollectionCover from "./components/CollectionCover";
import {
  ArrowClockwise,
  ArrowsOutSimple,
  CheckCircle,
  DeviceMobile,
  Drop,
  FilmStrip,

  Pause,
  Play,
  Plus,
  SunDim,
  VideoCamera,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  ActionSheet,
  BottomBar,
  UnsavedChangesSheet,
  BusyOverlay,
  ConfirmDialog,
  CreatorHomePage,
  CreatorShowcaseCarousel,
  TrialBadge,
  TrialCanvasPicker,
  FlipToggleRow,
  MediaPicker,
  EditorCard,
  EditorResetButton,
  FrameTemplateCard,
  LayerSourceCard,
  drawEmptyLayerGrid,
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
} from "./components";
import type { PreviewSlot, SlotPick } from "./components";
import {
  b64ToBytes,
  bytesToB64,
  frameSizeFor,
  invoke,
  projectOverview,
  rotateVec,
  setInstallBackLock,
  setKeepScreenOn,
  type ScreenInfo,
} from "./tauri";
import { GenSlider } from "./Slider";
import DialPreviewFrame, { previewCornerRadius, previewImageScale } from "./DialPreviewFrame";
import { drawClampedBlur } from "./canvasBlur";
import { resetScroll, resetScrollGroup, useScrollMemory } from "./useScrollMemory";
import {
  decodeGif,
  extractMotionPhotoMp4,
  frameAt,
  PHOTO_ACCEPT,
  VIDEO_ACCEPT,
  sniffMediaKind,
  type GifDecoded,
} from "./mediaSource";

const API_BASE = "https://api.hobjl-shop.top";
/** 预览图/叠层地址：相对路径统一补 API 域名，绝对地址原样返回 */
const resolveVideoAssetUrl = (u?: string | null) =>
  !u ? "" : /^https?:\/\//i.test(u) ? u : `${API_BASE}${u}`;

function videoOverlayUrls(style: Style | undefined, selection: Record<number, number>): string[] {
  if (!style?.slots?.length) return [resolveVideoAssetUrl(style?.overlay_url)].filter(Boolean);
  const behind: string[] = [];
  const above: string[] = [];
  for (const slot of style.slots) {
    const url = resolveVideoAssetUrl(selectedVariantOf(slot, selection)?.overlay_url);
    if (url) (slot.layer === "behind_fg" ? behind : above).push(url);
  }
  return [...behind, resolveVideoAssetUrl(style.static_overlay_url), ...above].filter(Boolean);
}

function previewImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = window.setTimeout(() => reject(new Error("预览图加载超时")), 4000);
    image.crossOrigin = "anonymous";
    image.onload = () => { window.clearTimeout(timer); resolve(image); };
    image.onerror = () => { window.clearTimeout(timer); reject(new Error("预览图加载失败")); };
    image.src = url;
  });
}

function composeVideoThumbnail(
  width: number,
  height: number,
  sprite: CanvasImageSource,
  box: SpriteBox | undefined,
  layers: HTMLImageElement[],
  bg: CanvasImageSource | null,
  fill: string,
  frameBehind?: HTMLImageElement | null,
): string | undefined {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 320 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.fillStyle = fill || "#000";
  ctx.fillRect(0, 0, width, height);
  if (bg) ctx.drawImage(bg, 0, 0, width, height);
  if (frameBehind) ctx.drawImage(frameBehind, 0, 0, width, height);
  ctx.drawImage(sprite, box?.x ?? 0, box?.y ?? 0);
  for (const layer of layers) ctx.drawImage(layer, 0, 0, width, height);
  return canvas.toDataURL("image/png").split(",", 2)[1];
}

const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
/**
 * 流畅度档位：用户选的是「看起来多顺」，帧数由帧率 × 片段时长自动算。
 * 「省电」12fps、最多 60 帧（官方普通版序列帧上限，5 秒=12fps，功耗 2 级）；
 * 手环 8 Pro（M67）官方上限 30 帧，取 30。
 * 「丝滑」按 180 帧封顶（5 秒片段约 36 帧/秒），避免直接顶到成品上限。
 */
const QUALITY_LEVELS = [
  { key: "eco", label: "省电", fps: 12, maxFrames: 60 },
  { key: "standard", label: "标准", fps: 24, maxFrames: 300 },
  { key: "smooth", label: "流畅", fps: 30, maxFrames: 300 },
  { key: "silky", label: "丝滑", fps: 45, maxFrames: 180 },
] as const;
type QualityKey = (typeof QUALITY_LEVELS)[number]["key"] | "custom";
/** 轨道序列帧格数：放大后按新视野重新取帧，不是把旧图拉大 */
const THUMB_TILES = 16;

type FrameColor = {
  i: number;
  name: string;
  swatch: string;
};

type SlotWindow = {
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  rot: number;
};

type SpriteBox = {
  x: number;
  y: number;
  w: number;
  h: number;
};

type DualSlotConfig = {
  window: SlotWindow;
  bg_defaults?: { blur?: number; darken?: number };
  solid_colors?: string[];
  sprite_box: SpriteBox;
};

type Style = {
  id: string;
  name: string;
  device_type: string;
  canvas_w: number;
  canvas_h: number;
  /** 成品体积上限（服务端按画布分档下发；旧服务端没有时按画布兜底） */
  max_bin?: number;
  frame_count: number;
  preview_url: string;
  /** 透明布局叠层（时间/日期等前景层，视频和背景之外） */
  overlay_url?: string;
  /** 与时间/日期同高的静态叠层（可选，走 slots 的新模板才有） */
  static_overlay_url?: string | null;
  /** 可切换组件槽位；老模板没有该字段时继续走 overlay_url 兜底 */
  slots?: PreviewSlot[];
  has_frame?: boolean;
  frame_colors?: FrameColor[];
  slot_config?: DualSlotConfig | null;
};

type Template = {
  id: string;
  name: string;
  afdian_plan_id: string;
  unlocked: boolean;
  styles: Style[];
  buy_url: string;
};

type Project = {
  id: string;
  title?: string;
  template_id?: string;
  template_name?: string;
  style_id?: string;
  style_name?: string;
  device_type?: string;
  canvas_w?: number;
  canvas_h?: number;
  preview_url?: string;
  /** 成品 bin 里解出来的真实预览图（首帧 + 布局），有就优先用它 */
  preview_b64?: string;
  preview_composited?: boolean;
  draft_changed?: boolean;
  job_slot_picks?: SlotPick[];
  video_name?: string;
  /** 素材来源：video（视频或实况照片切出来的 MP4）或 gif（动图） */
  source_kind?: "video" | "gif";
  frame_count?: number;
  fps?: number;
  mode?: string;
  frame_color?: string;
  frame_colors?: FrameColor[];
  slot_config?: DualSlotConfig | null;
  has_slot?: boolean;
  has_bg?: boolean;
  has_bg_photo?: boolean;
  /** 上次保存的组件选择（按预览槽位编号），离线/从详情页安装时直接同步用 */
  slot_picks?: SlotPick[];
  bg_mode?: "photo" | "solid" | "";
  bg_fill?: string;
  bg_scale?: number;
  bg_rot?: number;
  bg_dx?: number;
  bg_dy?: number;
  bg_blur?: number;
  bg_darken?: number;
  bg_flip_x?: boolean;
  bg_flip_y?: boolean;
  flip_x?: boolean;
  flip_y?: boolean;
  watchface_id?: string;
  watchface_ids?: string[];
  job_id?: string;
  job_status?: string;
  job_error?: string;
  job_error_code?: string;
  job_error_message?: string;
  job_canvas_w?: number;
  job_canvas_h?: number;
  pending_submit?: boolean;
  job_created_at?: number;
  result_size?: number;
  trim_start?: number;
  trim_end?: number;
  zoom?: number;
  pan_x?: number;
  pan_y?: number;
  created_at?: number;
  updated_at?: number;
  has_video?: boolean;
  has_frames?: boolean;
  has_bin?: boolean;
  video_size?: number;
  frames_size?: number;
  bin_size?: number;
};

type Props = {
  suspended?: boolean;
  onBack: () => void;
  deviceAddr: string;
  deviceName: string;
  deviceModel: string;
  deviceConnected: boolean;
  /** 从表盘管理页点某个已装的视频表盘进来时，直接打开这个作品 */
  initialProjectId?: string;
  /** 从表盘编辑页或安装完成浮层直达时，直接进入模板列表并展开对应模板 */
  initialTemplateId?: string;
  initialCanvas?: [number, number];
  /** App 的返回守卫：页内不是首页时接管系统返回，逐级退 */
  backGuardRef?: { current: (() => boolean) | null };
  navigation: NavigationHistory;
  /** 统一安装任务浮层（用于安装完成后紧接着同步预览组件槽位） */
  onInstallTask?: (task: {
    name: string;
    kind?: "watchface" | "quickapp";
    run: (onInstall: (step: "install_video") => void) => Promise<void>;
    onSuccess?: () => void;
  }) => Promise<boolean>;
  onInstalled?: () => void;
  onOpenPaid: () => void;
  /** 是否已绑定爱发电（未绑定也能浏览模板，但解锁要走绑定） */
  paidBound?: boolean;
  showToast(msg: string, kind?: "success" | "info" | "error"): void;
};

type Screen = "home" | "projects" | "templates" | "edit" | "job" | "project";

type VideoJobStatus = {
  id: string;
  status: string;
  error?: string | null;
  error_code?: string | null;
  created_at?: number;
  result_size?: number | null;
};

type BinDownloadState = "waiting" | "downloading" | "retry";
type BinDownload = {
  request?: Promise<void>;
  failures: number;
  retryAt: number;
};

const JOB_POLL_MS = [4000, 10000, 30000];
const SEEN_VIDEO_JOBS_KEY = "pf_video_job_seen_v1";

/** 页内各屏的滚动记忆 key（每次整页重新打开时按前缀清空，回到首页从顶部开始） */
const SCREEN_SCROLL_KEYS: Record<Screen, string> = {
  home: "video:home",
  projects: "video:projects",
  templates: "video:templates",
  edit: "video:edit",
  job: "video:job",
  project: "video:project",
};

/** 截取轨道上的手势：单指拖选择框 / 单指平移视野 / 双指缩放 */
type TimelineGesture =
  | { kind: "pan"; startX: number; startView: number }
  | { kind: "move"; startX: number; startTrim: number; clip: number }
  | { kind: "pinch"; startDist: number; startZoom: number; anchorTime: number; startView: number };

function fmtSize(n?: number): string {
  const v = Number(n) || 0;
  if (v <= 0) return "—";
  if (v < 1024 * 1024) return `${Math.max(1, Math.round(v / 1024))} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}

function fmtTime(sec?: number): string {
  const v = Math.max(0, Number(sec) || 0);
  return `${v.toFixed(1)}s`;
}

/**
 * 「截取片段」卡片里的进度条：按视频播放器的习惯做——
 * 点轨道任意位置直接跳过去，按住左右拖可以连续找画面。
 * 轨道整条都能点（不像 DragSlider 只有白点热区）；`touch-action: pan-y`
 * 让手指竖着划仍然滚页面，横向动过 6px 才认成拖动，避免一碰就跳。
 */
function ClipScrubBar(props: {
  /** 选区内的秒数（0 ~ max） */
  value: number;
  max: number;
  disabled?: boolean;
  /** 开始拖动时通知外面（播放中要暂停） */
  onScrubStart?: () => void;
  onScrub: (v: number) => void;
}) {
  const { value, max, disabled, onScrubStart, onScrub } = props;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;

  const valueAtX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || max <= 0) return 0;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return 0;
    const k = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return k * max;
  };

  return (
    <div
      className={`relative flex-1 min-w-0 h-10 flex items-center ${
        disabled ? "opacity-45" : "cursor-pointer"
      }`}
      style={{ touchAction: "pan-y" }}
      onPointerDown={(e) => {
        if (disabled || max <= 0) return;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* 老内核 */
        }
        gestureRef.current = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          active: false,
        };
      }}
      onPointerMove={(e) => {
        const g = gestureRef.current;
        if (!g || g.id !== e.pointerId || disabled) return;
        const dx = e.clientX - g.startX;
        const dy = e.clientY - g.startY;
        if (!g.active) {
          // 竖划优先给页面滚动；横移超过 6px 才算拖进度条
          if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return;
          g.active = true;
          onScrubStart?.();
        }
        onScrub(valueAtX(e.clientX));
      }}
      onPointerUp={(e) => {
        const g = gestureRef.current;
        if (!g || g.id !== e.pointerId) return;
        gestureRef.current = null;
        if (!disabled) {
          if (!g.active) {
            // 没动过 = 点按：直接跳到点到的位置
            onScrubStart?.();
            onScrub(valueAtX(e.clientX));
          }
        }
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          /* 已经释放 */
        }
      }}
      onPointerCancel={() => {
        gestureRef.current = null;
      }}
    >
      <div
        ref={trackRef}
        className="relative w-full h-1.5 rounded-full bg-[var(--pf-bg-10)]"
      >
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-[var(--pf-primary-solid)]"
          style={{ width: `${pct * 100}%` }}
        />
        <div
          className="absolute top-1/2 w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white border-2 border-[var(--pf-primary-solid)] shadow-[0_1px_3px_rgba(0,0,0,0.22)]"
          style={{ left: `${pct * 100}%` }}
        />
      </div>
    </div>
  );
}

/** 项目缩略图：优先用成品 bin 里解出的真实预览，没有再退回模板预览 */
function previewSrc(p: { preview_b64?: string; preview_url?: string }): string {
  if (p.preview_b64) return `data:image/png;base64,${p.preview_b64}`;
  if (p.preview_url) return `${API_BASE}${p.preview_url}`;
  return "";
}

/** 模板样式缩略图：在列宽（约 84px）与最大高度 116px 内等比缩放 */
function styleThumbSize(cw: number, ch: number, maxW = 84, maxH = 116): { w: number; h: number } {
  const k = Math.min(maxW / cw, maxH / ch);
  return { w: Math.max(1, Math.round(cw * k)), h: Math.max(1, Math.round(ch * k)) };
}

function newProjectId(): string {
  return `vp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function statusLabel(s?: string): string {
  switch (s) {
    case "queued":
      return "排队中";
    case "running":
      return "制作中";
    case "done":
      return "制作完成";
    case "failed":
      return "制作失败";
    case "expired":
      return "任务已过期";
    case "deleted":
      return "已取消";
    case "cleared":
      return "已清理";
    default:
      return "未提交";
  }
}

function jobIsActive(status?: string): boolean {
  return status === "queued" || status === "running";
}

function needsVideoBin(p: Project): boolean {
  return !!p.job_id && p.job_status === "done" && !p.has_bin;
}

// 完整列表也经过这里，避免轮询和首页提醒长期持有预览图。
function videoHomeJob(p: Project): Project {
  return {
    id: p.id, job_id: p.job_id, job_status: p.job_status, has_bin: p.has_bin,
    pending_submit: p.pending_submit, draft_changed: p.draft_changed,
    job_created_at: p.job_created_at, created_at: p.created_at, updated_at: p.updated_at,
  };
}

function readyVideoJob(p: Project): string | undefined {
  return p.has_bin && p.job_status === "done" ? p.job_id : undefined;
}

function isVideoDraft(p: Project) {
  return !p.job_id && !p.has_bin && !p.pending_submit && p.has_video
}

function videoWorkStatus(p: Project, download: BinDownloadState | undefined, showCompletion: boolean) {
  if (isVideoDraft(p)) return { title: "本地作品", tone: "text-[var(--pf-muted)]" };
  if (jobIsActive(p.job_status)) {
    return { title: statusLabel(p.job_status), tone: "text-[var(--pf-primary)]" };
  }
  if (p.pending_submit) {
    return { title: "提交待确认", tone: "text-[var(--pf-muted)]" };
  }
  if (p.job_status === "failed" || p.job_status === "expired") {
    return { title: statusLabel(p.job_status), tone: "text-[var(--pf-danger)]" };
  }
  if (p.draft_changed && p.job_id && !p.has_bin) {
    return { title: "待重新生成", tone: "text-[var(--pf-muted)]" };
  }
  if (p.has_bin) {
    return showCompletion && readyVideoJob(p)
      ? { title: "制作完成", detail: "可安装", tone: "text-[var(--pf-ok)]" }
      : null;
  }
  if (needsVideoBin(p)) {
    const detail = download === "downloading" ? "下载中" : download === "retry" ? "下载待重试" : "待下载";
    return { title: "制作完成", detail, tone: "text-[var(--pf-ink)]" };
  }
  if (p.job_status === "cleared") {
    return { title: "成品已清理", tone: "text-[var(--pf-muted)]" };
  }
  return null;
}

type VideoRequestError = {
  status?: number;
  error_code?: string;
  error?: string;
  message?: string;
};

function videoRequestError(e: unknown): VideoRequestError {
  const raw = String(e instanceof Error ? e.message : e).trim();
  if (raw.startsWith("{")) {
    try {
      return JSON.parse(raw) as VideoRequestError;
    } catch {
      // 旧客户端或代理可能直接返回非 JSON 文本。
    }
  }
  return { message: raw };
}

function jobErrorHint(code?: string | null, raw?: string): string | undefined {
  switch (code) {
    case "EXPIRED":
      return "云端成品已过期，请编辑作品并重新生成。";
    case "TIMEOUT":
      return "这次制作超时，请稍后重新生成。";
    case "QUOTA_EXCEEDED":
      return safeMessage(raw, "制作次数已达上限，等配额恢复后再提交。");
    case "TEMPLATE_ERROR":
      return "模板暂时无法制作，请换一个样式后重试。";
    case "EXPORT_FAILED":
      return "成品导出失败，请缩短片段或降低流畅度后重试。";
    case "NOT_READY":
      return "成品还在制作中，请稍后再下载。";
    default:
      return undefined;
  }
}

/** 底层异常 → 用户能看懂的下一步；原始报错留在控制台给开发排查 */
function friendlyErr(e: unknown): string {
  const error = videoRequestError(e);
  const raw = (error.message || "").replace(/^Error:\s*/i, "").trim();
  const upgrade = guideUpgrade(error);
  if (upgrade) return upgrade;
  const issue = specificIssue(raw);
  if (issue) return issueText(issue);
  const hint = jobErrorHint(error.error_code, raw);
  if (hint) return hint;
  if (error.error_code === "NETWORK" || /network|fetch|connection|dns|502|503|网络/i.test(raw)) {
    return "网络不太稳，请稍后再试";
  }
  if (/80\s*mb|too large|size limit|payload|文件.{0,6}(超|上限)/i.test(raw)) {
    return "文件太大，请剪短后重试";
  }
  return safeMessage(raw, "视频处理未完成，请重新打开作品后再试");
}

function friendlyJobError(err?: string | null, code?: string | null, message?: string): string {
  const s = String(message || err || "").trim();
  if (/成品[^0-9]{0,8}\d+\s*MB/i.test(s) || /成品超过.{0,12}上限/.test(s)) {
    return "成品超出本机型的安装上限，请把流畅度调低一档，或缩短视频后重试。";
  }
  const hint = jobErrorHint(code, s);
  if (hint) return hint;
  if (/timeout|超时/i.test(s)) return "这次制作超时，请稍后重新生成。";
  if (/帧包|frame\s*pack|80\s*mb|too large|payload/i.test(s)) {
    return "画面体积太大，请缩短时长或调低流畅度";
  }
  return safeMessage(s, "这次没有制作成功，请稍后重试。");
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * 把视频当前帧按「cover + 缩放 + 平移」画进画布（与预览的 CSS 同一套算法）。
 * 双槽位模式传入 `slotClip` 时：画布尺寸是包围盒 `(box.w, box.h)`，
 * 按 `window` 倾斜圆角裁剪后绘制，透明边界留给相框与底图透出。
 */
function drawCropped(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  srcW: number,
  srcH: number,
  cw: number,
  ch: number,
  zoom: number,
  panX: number,
  panY: number,
  slotClip?: { win: SlotWindow; box: SpriteBox },
  flipX = false,
  flipY = false
) {
  const vw = srcW || cw;
  const vh = srcH || ch;
  if (slotClip) {
    const { win, box } = slotClip;
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.translate(win.x + win.w / 2 - box.x, win.y + win.h / 2 - box.y);
    if (win.rot) ctx.rotate((win.rot * Math.PI) / 180);
    roundedRectPath(ctx, -win.w / 2, -win.h / 2, win.w, win.h, win.radius || 0);
    ctx.clip();
    // 动图透明区统一铺黑：和视频画面保持一致，不整出半透的窗口
    ctx.fillStyle = "#000";
    ctx.fillRect(-win.w / 2, -win.h / 2, win.w, win.h);
    const cover = Math.max(win.w / vw, win.h / vh) * Math.max(1, zoom);
    const dw = vw * cover;
    const dh = vh * cover;
    const maxX = Math.max(0, (dw - win.w) / 2);
    const maxY = Math.max(0, (dh - win.h) / 2);
    const ox = panX * maxX;
    const oy = panY * maxY;
    ctx.save();
    ctx.translate(ox, oy);
    if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    ctx.restore();
    return;
  }
  const cover = Math.max(cw / vw, ch / vh) * Math.max(1, zoom);
  const dw = vw * cover;
  const dh = vh * cover;
  const maxX = Math.max(0, (dw - cw) / 2);
  const maxY = Math.max(0, (dh - ch) / 2);
  const dx = (cw - dw) / 2 + panX * maxX;
  const dy = (ch - dh) / 2 + panY * maxY;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, cw, ch);
  ctx.save();
  ctx.translate(dx + dw / 2, dy + dh / 2);
  if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener("seeked", finish);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 1600);
    video.addEventListener("seeked", finish, { once: true });
    try {
      video.currentTime = Math.max(0, t);
    } catch {
      finish();
    }
  });
}

/** 从隐藏的 video 抓一张低清缩略图（轨道用，糊一点没关系） */
function captureThumb(el: HTMLVideoElement): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const vw = el.videoWidth || 16;
  const vh = el.videoHeight || 9;
  const k = Math.max(48 / vw, 48 / vh);
  const dw = vw * k;
  const dh = vh * k;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 48, 48);
  try {
    ctx.drawImage(el, (48 - dw) / 2, (48 - dh) / 2, dw, dh);
    return canvas.toDataURL("image/jpeg", 0.5);
  } catch {
    return null;
  }
}

/**
 * 播放中抓帧：逐帧 seek 在部分机型上要等解码关键帧（实测约 3~6 秒/帧），
 * 这里改成「播放到目标时间 → 暂停 → 抓一帧 → 继续播放」，不再随机 seek。
 */
async function captureByPlaying(
  video: HTMLVideoElement,
  cw: number,
  ch: number,
  count: number,
  start: number,
  duration: number,
  zoom: number,
  panX: number,
  panY: number,
  onFrame: (b64: string) => Promise<void>,
  onProgress: (n: number) => void,
  slotClip?: { win: SlotWindow; box: SpriteBox },
  flipX = false,
  flipY = false
): Promise<void> {
  video.pause();
  await seek(video, start);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画布不可用");
  const step = duration / count;
  const minFrames = Math.ceil(count * 0.8);
  const useVideoClock = typeof video.requestVideoFrameCallback === "function"
    && typeof video.cancelVideoFrameCallback === "function";
  const wasMuted = video.muted;
  video.muted = true;

  return new Promise<void>((resolve, reject) => {
    let captured = 0;
    let settled = false;
    let working = false;
    let timer: number | undefined;
    let callback: number | undefined;
    let lastFrame: string | undefined;

    const clearCallbacks = () => {
      window.clearTimeout(timer);
      if (callback !== undefined) {
        if (useVideoClock) video.cancelVideoFrameCallback(callback);
        else cancelAnimationFrame(callback);
        callback = undefined;
      }
    };
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      clearCallbacks();
      video.removeEventListener("ended", handleEnd);
      video.removeEventListener("error", handleError);
      video.pause();
      video.muted = wasMuted;
      if (error !== undefined) reject(error);
      else resolve();
    };
    const emit = async (b64: string) => {
      await onFrame(b64);
      if (!settled) onProgress(++captured);
    };
    const fillTail = async () => {
      if (working || settled) return;
      working = true;
      clearCallbacks();
      video.pause();
      try {
        if (!lastFrame || captured < minFrames) {
          throw new Error("视频只读到了 " + captured + "/" + count + " 帧，请重试或缩短片段");
        }
        while (captured < count && !settled) await emit(lastFrame);
        finish();
      } catch (error) {
        finish(error);
      }
    };
    const handleEnd = () => { void fillTail(); };
    const handleError = () => finish(new Error("视频解码中断，请重试或更换视频"));
    const schedule = () => {
      if (settled || working) return;
      if (useVideoClock) {
        callback = video.requestVideoFrameCallback((_, frame) => { void tick(frame.mediaTime); });
      } else {
        callback = requestAnimationFrame(() => { void tick(video.currentTime); });
      }
    };
    const armTimeout = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // 后台暂停或解码卡住也会停止送帧，只有真正到达片尾才能补尾。
        if (video.ended || video.currentTime >= start + duration) handleEnd();
        else handleError();
      }, 2500);
    };
    const play = async () => {
      armTimeout();
      try {
        await video.play();
        schedule();
      } catch (error) {
        if (!settled) finish(error);
      }
    };
    const tick = async (time: number) => {
      callback = undefined;
      if (settled || working) return;
      const target = start + captured * step;
      if (time + 0.0005 < target) {
        if (video.ended || video.currentTime >= start + duration) handleEnd();
        else schedule();
        return;
      }
      if (time >= start + duration) {
        handleEnd();
        return;
      }
      working = true;
      clearCallbacks();
      video.pause();
      try {
        drawCropped(ctx, video, video.videoWidth || cw, video.videoHeight || ch,
          cw, ch, zoom, panX, panY, slotClip, flipX, flipY);
        const data = canvas.toDataURL("image/png");
        lastFrame = data.slice(data.indexOf(",") + 1);
        // 低帧率素材的同一解码帧可能跨过多个采样点，逐帧等待落盘以限制缓冲。
        do {
          await emit(lastFrame);
        } while (!settled && captured < count && start + captured * step <= time + 0.0005);
        working = false;
        if (settled || captured === count) finish();
        else if (video.ended || video.currentTime >= start + duration) handleEnd();
        else await play();
      } catch (error) {
        finish(error);
      }
    };
    video.addEventListener("ended", handleEnd);
    video.addEventListener("error", handleError);
    void play();
  });
}

let cachedVideoTemplates: Template[] = [];

export default function VideoWatchface({
  suspended = false,
  onBack,
  deviceAddr,
  deviceName,
  deviceModel,
  deviceConnected,
  initialProjectId,
  initialTemplateId,
  initialCanvas,
  backGuardRef,
  navigation,
  onInstallTask,
  onInstalled,
  onOpenPaid,
  paidBound = false,
  showToast,
}: Props) {
  const [screen, setScreen] = useState<Screen>(
    initialProjectId ? "project" : initialTemplateId ? "templates" : "home",
  );
  /** 页内转场序号：每次前进/返回都换 key，保证缩放淡入动画重新播放 */
  const motion = usePageMotion(screen);
  const onHome = screen === "home";
  const homeReady = useCreatorHomeReady(onHome, suspended || !!motion.leaving);
  const { move: moveScreen } = motion;
  const editMounted = screen === "edit" || motion.leaving === "edit";
  const projectMounted = screen === "project" || motion.leaving === "project";
  const [projects, setProjects] = useState<Project[]>([]);
  const [homeCount, setHomeCount] = useState<number>();
  const [latestJob, setLatestJob] = useState<Project>();
  const projectListVersion = useRef(0);
  const appliedProjectVersion = useRef(0);
  const [seenVideoJobs, setSeenVideoJobs] = useState<Record<string, string>>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(SEEN_VIDEO_JOBS_KEY) || "{}");
      return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    } catch {
      return {};
    }
  });
  const visibleCompletionsThisVisit = useRef(new Set<string>());
  const [downloadStates, setDownloadStates] = useState<Record<string, BinDownloadState>>({});
  const downloads = useRef(new Map<string, BinDownload>());
  const downloadQueue = useRef(Promise.resolve());
  const [loadingProjects, setLoadingProjects] = useState(!!invoke);
  const [projectsError, setProjectsError] = useState("");
  const [pollRevision, setPollRevision] = useState(0);
  const [recoveryFor, setRecoveryFor] = useState<string>();
  const [jobNotices, setJobNotices] = useState<Record<string, string>>({});
  const [templates, setTemplates] = useState<Template[]>(() => cachedVideoTemplates);
  const marketFaces = useCreatorMarketFaces(screen === "home", `${deviceConnected}:${deviceAddr}:${deviceModel}`);
  const [templatesError, setTemplatesError] = useState("");
  const [loadingTemplates, setLoadingTemplates] = useState(() => Boolean(invoke) && cachedVideoTemplates.length === 0);
  const { screen: deviceScreen, message: unsupportedDeviceMessage, ensureCurrentScreen } =
    useWatchfaceDeviceScreen(deviceAddr, deviceModel, deviceName, deviceConnected);

  const [style, setStyle] = useState<Style | null>(null);
  const [template, setTemplate] = useState<Template | null>(null);
  const [projectId, setProjectId] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  /** 模板相框：当前样式可选的配色 + 选中的色号 + 叠在预览上的 PNG */
  const [frameColors, setFrameColors] = useState<FrameColor[]>([]);
  const [frameColor, setFrameColor] = useState("");
  const [framePreviewUrl, setFramePreviewUrl] = useState("");
  /** 双槽位底图参数（不设默认选定：必须由用户主动选照片或纯色） */
  const [bgMode, setBgMode] = useState<"" | "photo" | "solid">("");
  const [bgFill, setBgFill] = useState("");
  const [bgPhotoUrl, setBgPhotoUrl] = useState("");
  const [bgScale, setBgScale] = useState(1);
  const [bgRot, setBgRot] = useState(0);
  const [bgDx, setBgDx] = useState(0);
  const [bgDy, setBgDy] = useState(0);
  const [bgBlur, setBgBlur] = useState(8);
  const [bgDarken, setBgDarken] = useState(0.3);
  const [bgFlipX, setBgFlipX] = useState(false);
  const [bgFlipY, setBgFlipY] = useState(false);
  const [dragTarget, setDragTarget] = useState<"video" | "bg">("video");
  /** 组件预览选择按 style.id 记忆，各槽位默认第 0 个变体 */
  const [slotSelectionByStyle, setSlotSelectionByStyle] = useState<
    Record<string, Record<number, number>>
  >({});
  const [slotEditOpen, setSlotEditOpen] = useState(false);
  const [activeSlotIndex, setActiveSlotIndex] = useState<number | null>(null);

  const [videoUrl, setVideoUrl] = useState("");
  /** 素材来源：视频（含实况照片切出来的那段 MP4）或 GIF 动图 */
  const [sourceKind, setSourceKind] = useState<"video" | "gif">("video");
  /** GIF 解码完成的次数：预览、缩略图、生成都从 gifDecodedRef 取帧 */
  const [gifToken, setGifToken] = useState(0);
  const [videoName, setVideoName] = useState("");
  const [videoDim, setVideoDim] = useState<{ w: number; h: number } | null>(null);
  const [duration, setDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(5);
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [videoFlipX, setVideoFlipX] = useState(false);
  const [videoFlipY, setVideoFlipY] = useState(false);
  const [count, setCount] = useState(120);
  /** 当前流畅度档位；从历史记录恢复时按每帧率反推，认不出就是自定义 */
  const [quality, setQuality] = useState<QualityKey>("standard");
  const [customCount, setCustomCount] = useState("");
  /** 自定义帧数输入框是否展开（和内容是否为空分开：清空不能把输入框卸载） */
  const [customOpen, setCustomOpen] = useState(false);
  const keyboard = useSoftKeyboard();
  const countField = useRef<HTMLInputElement>(null);
  const typingCount = screen === "edit" && customOpen && keyboard !== null &&
    !!countField.current && countField.current === document.activeElement;
  useLayoutEffect(() => {
    if (typingCount) countField.current?.scrollIntoView({ block: "center" });
  }, [typingCount, keyboard]);
  const [mode, setMode] = useState<"loop" | "once">("once");
  const [playing, setPlaying] = useState(false);
  /** 播放头（秒）：进度条与轨道上的白线共用 */
  const [playhead, setPlayhead] = useState(0);
  /** 轨道缩放（1 = 整段视频铺满；最大 12 倍）与视野起点 */
  const [tlZoom, setTlZoom] = useState(1);
  const [viewStart, setViewStart] = useState(0);
  /** 轨道上的序列帧（按当前视野实时生成，缩放后会换成更密的帧） */
  const [tiles, setTiles] = useState<Array<{ key: string; src: string | null }>>([]);

  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState(0);
  const [job, setJob] = useState<VideoJobStatus | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 作品详情右上角「更多」收纳面板（本地占用清理 + 删除作品） */
  const [detailMoreOpen, setDetailMoreOpen] = useState(false);
  /** 作品详情页的动态原素材预览（MP4 / GIF / 实况 MP4），含相框与双槽合成 */
  const [detailVideoUrl, setDetailVideoUrl] = useState("");
  const [detailVideoReady, setDetailVideoReady] = useState(false);
  const [detailVideoDim, setDetailVideoDim] = useState<{ w: number; h: number } | null>(null);
  const [detailPlaying, setDetailPlaying] = useState(true);
  /** 详情页动态合成层：相框 PNG 与双槽底图各自就绪后才整体淡入 */
  const [detailFrameUrl, setDetailFrameUrl] = useState("");
  const [detailBgUrl, setDetailBgUrl] = useState("");
  const [detailFrameReady, setDetailFrameReady] = useState(false);
  const [detailBgReady, setDetailBgReady] = useState(false);
  /** 已开始加载动态层的作品 id：防止切作品时上一件的就绪状态先闪一帧 */
  const [detailLoadedFor, setDetailLoadedFor] = useState("");
  /** 动态合成层总开关：媒体、相框、底图全部到位后一次性淡入（直接由就绪状态推导，切作品不会闪一帧空层） */
  const detailLiveReady =
    screen === "project" &&
    !!project?.has_video &&
    detailLoadedFor === project.id &&
    detailVideoReady &&
    detailFrameReady &&
    detailBgReady;
  /** GIF 解码结果与画布：详情页按片段循环播放动图 */
  const [detailGifToken, setDetailGifToken] = useState(0);
  const detailVideoRef = useRef<HTMLVideoElement | null>(null);
  const detailVideoUrlRef = useRef("");
  const detailGifRef = useRef<GifDecoded | null>(null);
  const detailGifCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const detailGifTimeRef = useRef(0);
  const detailFrameUrlRef = useRef("");
  const detailBgUrlRef = useRef("");
  /** style_id → 完整样式元数据：老作品 meta 缺 slot_config / frame_colors 时补全 */
  const styleMetaById = useMemo(() => {
    const byId: Record<string, Style> = {};
    for (const tpl of templates) {
      for (const st of tpl.styles || []) if (st?.id) byId[st.id] = st;
    }
    return byId;
  }, [templates]);
  /** 历史记录批量管理：勾选模式、已选项目、删除方式弹窗 */
  const [manageMode, setManageMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchDeleteAsk, setBatchDeleteAsk] = useState(false);
  const [clearKind, setClearKind] = useState<"video" | "frames" | "bin" | null>(null);
  /** 本次新选的视频还没保存到历史记录（退出编辑页要问一下） */
  const [draftDirty, setDraftDirty] = useState(false);
  const [retrySlotSync, setRetrySlotSync] = useState<string | null>(null);
  const syncingSlotsRef = useRef(false);
  const [exitAsk, setExitAsk] = useState(false);
  /** 模板卡片展开状态：样式超过 6 个时默认折叠，按模板 id 记 */
  const [expandedTemplates, setExpandedTemplates] = useState<Record<string, boolean>>({});
  const [trialSize, setTrialSize] = useState<[number, number] | undefined>(initialCanvas);

  const templateSeq = useRef(0);
  const templateRequest = useRef<{ bound: boolean; promise: Promise<Template[] | null> } | null>(null);
  const [unlockTarget, setUnlockTarget] = useState<Template | null>(null);

  // —— 页内各屏的滚动位置记忆 ——
  // 整页每次重新打开（组件重新挂载）都先清掉上一次的位置：前进进入从顶部开始。
  // 这段 layout effect 必须排在下面几个 useScrollMemory 之前 —— 同一次提交里按声明顺序执行，
  // 先清空、后恢复，返回时才拿得到本次会话里离开时的位置。
  useLayoutEffect(() => {
    resetScrollGroup("video:");
  }, []);
  /** 首页：从历史记录 / 模板返回时回到原位置 */
  const homeScroll = useScrollMemory(SCREEN_SCROLL_KEYS.home, { active: screen === "home" });
  /** 历史记录：从作品详情 / 制作进度返回时回到原位置（列表异步读取，就绪后补一次） */
  const projectsScroll = useScrollMemory(SCREEN_SCROLL_KEYS.projects, {
    active: screen === "projects",
    ready: !loadingProjects,
    itemCount: projects.length,
  });
  /** 选择模板：从制作页返回时要停在点进去的那个模板上（展开状态保留，高度才够） */
  const templatesScroll = useScrollMemory(SCREEN_SCROLL_KEYS.templates, {
    active: screen === "templates",
    ready: !loadingTemplates,
    itemCount: templates.length,
  });
  /** 作品详情：从制作页 / 制作进度返回时回到原位置 */
  const projectScroll = useScrollMemory(SCREEN_SCROLL_KEYS.project, {
    active: screen === "project" && !!project,
    ready: !!project,
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  /** GIF 素材的预览画布（视频用 <video>，动图用 <canvas>） */
  const gifPreviewRef = useRef<HTMLCanvasElement | null>(null);
  /** GIF 解码结果：每帧完整画面，不保留原始文件就能重新裁剪和抽帧 */
  const gifDecodedRef = useRef<GifDecoded | null>(null);
  const cropRef = useRef<HTMLDivElement | null>(null);
  usePreviewMotion(cropRef, style?.id)
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bgFileRef = useRef<HTMLInputElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCardRef = useRef<HTMLElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const frameUrlRef = useRef("");
  const dragRef = useRef<{ x: number; y: number; px: number; py: number; target: "video" | "bg" } | null>(null);
  const bgLiveDragRef = useRef<{ dx: number; dy: number } | null>(null);
  const videoUrlRef = useRef("");
  const restoreRef = useRef<{
    start?: number;
    end?: number;
    zoom?: number;
    px?: number;
    py?: number;
  } | null>(null);
  const toastRef = useRef(showToast);
  toastRef.current = showToast;
  /** 播放头的最新值：GIF 的 rAF 循环读它决定从哪接着播 */
  const playheadRef = useRef(0);
  playheadRef.current = playhead;
  const genLockRef = useRef(0);
  const genDownRef = useRef<{ x: number; y: number } | null>(null);
  const openedFromDialRef = useRef("");
  /** 截取轨道：正在拖的是起点还是终点 */
  const trimDragRef = useRef<null | "start" | "end">(null);
  const trimTrackRef = useRef<HTMLDivElement | null>(null);
  /** 进度条拖动后的 seek（节流，不重置计时器：拖到哪就跟着显示到哪） */
  const seekTimerRef = useRef<number | undefined>(undefined);
  /** 进度条最近一次的目标时间（节流期间只记最新值） */
  const scrubTargetRef = useRef<number | null>(null);
  /** 正在拖进度条：这段时间忽略 timeupdate，别把白点拽回去 */
  const scrubbingRef = useRef(false);
  const scrubEndTimerRef = useRef<number | undefined>(undefined);
  /** 轨道缩略图缓存（时间是 key，反复缩放/平移不用重新 seek） */
  const thumbCacheRef = useRef(new Map<string, string>());
  /** 轨道手势：按 pointerId 记位置，第二根手指落下就切到捏合 */
  const tlPointersRef = useRef(new Map<number, { x: number }>());
  const tlGestureRef = useRef<TimelineGesture | null>(null);
  /** 当前项目是不是本次新建的草稿（退出不保存时要删掉） */
  const draftCreatedRef = useRef(false);
  /** 退出确认后放行一次返回，避免守卫再弹一次 */
  const exitConfirmedRef = useRef(false);
  const finishingExit = useRef(false);
  /** 复用的离屏缩略图解码器，避免每次缩放轨道都创建/销毁 MediaCodec */
  const thumbVideoRef = useRef<HTMLVideoElement | null>(null);
  const thumbVideoUrlRef = useRef("");

  // 离开页面时清掉待执行的 seek 与离屏视频解码器
  useEffect(
    () => () => {
      if (seekTimerRef.current) window.clearTimeout(seekTimerRef.current);
      if (scrubEndTimerRef.current) window.clearTimeout(scrubEndTimerRef.current);
      const tv = thumbVideoRef.current;
      if (tv) {
        try {
          tv.removeAttribute("src");
          tv.load();
          tv.remove();
        } catch {
          /* 忽略 */
        }
        thumbVideoRef.current = null;
        thumbVideoUrlRef.current = "";
      }
    },
    []
  );

  /**
   * 页内页面栈：每进一级先压一条历史（地址仍然是 #video），系统返回时由守卫弹一级。
   * 以前是「返回时再补一条历史」，安卓 WebView 的 canGoBack() 会瞬时为 false → 直接退出 App。
   */
  const screensRef = useRef<Screen[]>([
    initialProjectId ? "project" : initialTemplateId ? "templates" : "home",
  ]);
  const beginProjectAction = useProjectAction(screensRef, screen, screen === "job" ? projectId : project?.id, suspended, setBusy);

  const pushScreen = (next: Screen) => {
    if (screensRef.current[screensRef.current.length - 1] === next) return;
    screensRef.current = [...screensRef.current, next];
    // 前进进入新屏 = 从顶部开始；返回走 popScreen，不清位置
    resetScroll(SCREEN_SCROLL_KEYS[next]);
    moveScreen("forward");
    setScreen(next);
    navigation.push("video");
  };

  // 进度的固定回程是我的作品 → 视频首页 → 外部来源。所有内部历史均为 #video，
  // 入场时复用已有槽位，只补齐缺少的层或退掉多余层，退出时和普通页一样只退一层。
  const enterJob = () => {
    const previous = screensRef.current;
    const next: Screen[] = ["home", "projects", "job"];
    if (!previous.includes("projects")) resetScroll(SCREEN_SCROLL_KEYS.projects);
    resetScroll(SCREEN_SCROLL_KEYS.job);
    screensRef.current = next;
    const delta = next.length - previous.length;
    if (delta < 0) navigation.back(-delta);
    for (let i = 0; i < delta; i++) navigation.push("video");
    moveScreen("forward");
    setScreen("job");
  };

  const replaceScreen = (next: Screen) => {
    screensRef.current = [...screensRef.current.slice(0, -1), next];
    // 就地换屏视同前进进入：新屏从顶部开始
    resetScroll(SCREEN_SCROLL_KEYS[next]);
    moveScreen("forward");
    setScreen(next);
    navigation.replace("video");
  };

  /** 页内按钮和系统返回共用同一个退屏与草稿保护逻辑。 */
  const popScreen = (): boolean => {
    const stack = screensRef.current;
    if (stack.length <= 1) return false;
    if (!exitConfirmedRef.current && stack[stack.length - 1] === "edit" && draftDirty) {
      if (!hasSource && draftCreatedRef.current) {
        void discardDraft();
      } else if (hasSource) {
        navigation.push("video");
        setExitAsk(true);
        return true;
      }
    }
    exitConfirmedRef.current = false;
    screensRef.current = stack.slice(0, -1);
    moveScreen("back");
    setScreen(screensRef.current[screensRef.current.length - 1]);
    return true;
  };
  const closeEditMode = () => {
    if (finishingExit.current) return true;
    if (screen === "projects" && manageMode) {
      setManageMode(false);
      setSelectedIds([]);
    } else if (screen === "edit" && slotEditOpen) setSlotEditOpen(false);
    else if (screen === "edit" && customOpen) setCustomOpen(false);
    else return false;
    return true;
  };
  if (backGuardRef) backGuardRef.current = () => {
    if (!closeEditMode()) return popScreen();
    navigation.push("video");
    return true;
  };

  const backFromScreen = () => {
    if (screensRef.current.length <= 1) onBack();
    else navigation.requestBack(popScreen);
  };

  useEffect(
    () => () => {
      if (backGuardRef) backGuardRef.current = null;
    },
    [backGuardRef]
  );

  const cw = style?.canvas_w || 336;
  const ch = style?.canvas_h || 480;
  const slotConfig = style?.slot_config || null;
  const frameW = slotConfig ? slotConfig.sprite_box.w : cw;
  const frameH = slotConfig ? slotConfig.sprite_box.h : ch;
  const bgReady =
    !slotConfig ||
    (bgMode === "photo" && !!bgPhotoUrl) ||
    (bgMode === "solid" && /^#[0-9a-fA-F]{6}$/.test(bgFill));
  // 布局叠层：和视频预览同尺寸的透明前景层（时间/日期等），由 worker 从模板渲染
  const overlayUrl = style?.overlay_url ? `${API_BASE}${style.overlay_url}` : "";

  // 新模板按槽位分层：没有 slots 的老模板继续走 overlay_url 兜底
  const styleSlots = style?.slots ?? [];
  const editableSlots = editableSlotsOf(styleSlots);
  const useSlotLayers = styleSlots.length > 0;
  const currentSlotSelection =
    (style?.id ? slotSelectionByStyle[style.id] : null) ?? {};
  const slotCustomized = hasCustomSlotPick(styleSlots, currentSlotSelection);
  const slotOverlayUrls = videoOverlayUrls(style ?? undefined, currentSlotSelection);
  const snapshotSlotPicks = () => styleSlots.length
    ? buildSlotPicks(styleSlots, currentSlotSelection)
    : project?.style_id === style?.id ? project?.slot_picks ?? [] : [];

  const selectSlotVariant = (slotIndex: number, variantIndex: number) => {
    const id = style?.id;
    if (!id) return;
    setSlotSelectionByStyle((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), [slotIndex]: variantIndex },
    }));
    setDraftDirty(true);
  };

  const resetSlotSelection = () => {
    const id = style?.id;
    if (!id) return;
    setSlotSelectionByStyle((prev) => ({ ...prev, [id]: {} }));
    setDraftDirty(true);
  };

  /** 实时重绘双槽位底层背景到 Canvas（与 Rust `video_compose_bg` 同一套坐标语义） */
  const drawBgPreview = useCallback(() => {
    const cv = bgCanvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    if (cv.width !== cw || cv.height !== ch) {
      cv.width = cw;
      cv.height = ch;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (!slotConfig) return;
    if (!bgReady) {
      drawEmptyLayerGrid(ctx, cw, ch);
      return;
    }
    if (bgMode === "solid" && /^#[0-9a-fA-F]{6}$/.test(bgFill)) {
      ctx.fillStyle = bgFill;
      ctx.fillRect(0, 0, cw, ch);
      return;
    }
    if (bgMode !== "photo") return;
    const img = bgImgRef.current;
    if (!img || !img.complete || !img.naturalWidth) return;
    const live = bgLiveDragRef.current;
    const dx = live ? live.dx : bgDx;
    const dy = live ? live.dy : bgDy;
    const cover = Math.max(cw / img.naturalWidth, ch / img.naturalHeight) * 1.15;
    const sc = cover * Math.max(0.2, bgScale);
    // 模糊前先把画布外的边缘像素拉伸补齐，避免 Canvas 滤镜在四周压出一圈黑边；
    // 缩放、旋转、翻转与压暗仍按原来的顺序在同一套变换里完成。
    drawClampedBlur(ctx, cw, ch, bgBlur, (bctx) => {
      bctx.save();
      bctx.imageSmoothingEnabled = true;
      bctx.imageSmoothingQuality = "high";
      bctx.translate(cw / 2 + dx, ch / 2 + dy);
      if (bgRot) bctx.rotate((bgRot * Math.PI) / 180);
      bctx.scale(sc * (bgFlipX ? -1 : 1), sc * (bgFlipY ? -1 : 1));
      bctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      if (bgDarken > 0) {
        bctx.globalAlpha = Math.max(0, Math.min(1, bgDarken));
        bctx.fillStyle = "#000000";
        bctx.fillRect(-img.naturalWidth / 2, -img.naturalHeight / 2, img.naturalWidth, img.naturalHeight);
        bctx.globalAlpha = 1;
      }
      bctx.restore();
    });
  }, [cw, ch, slotConfig, bgReady, bgMode, bgFill, bgScale, bgRot, bgDx, bgDy, bgBlur, bgDarken, bgFlipX, bgFlipY]);

  useEffect(() => {
    if (screen !== "edit") return;
    const img = bgImgRef.current;
    img?.addEventListener("load", drawBgPreview);
    drawBgPreview();
    return () => img?.removeEventListener("load", drawBgPreview);
  }, [screen, drawBgPreview, bgPhotoUrl]);
  const clipLen = Math.max(0, trimEnd - trimStart);
  const fps = clipLen > 0 ? count / clipLen : 0;
  const fpsTooHigh = fps > 60;
  const fpsTooLow = clipLen > 0 && fps < 1;
  const fpsBad = fpsTooHigh || fpsTooLow;
  const durationBad = clipLen > 5.001;
  const maxFrames = clipLen > 0 ? Math.max(1, Math.floor(clipLen * 60)) : 300;
  const isGif = sourceKind === "gif";
  const videoReady = isGif
    ? !!gifDecodedRef.current && duration > 0.01
    : !!videoDim && duration > 0.01;
  /** 编辑页有没有可用素材（视频或动图）；替代原先只看 videoUrl 的判断 */
  const hasSource = isGif ? videoReady : !!videoUrl;
  /** 素材卡缩略图：取轨道里第一张已生成的帧，未生成前留空显示占位 */
  const videoCover = tiles.find((t) => t.src)?.src || "";

  /** 某一档在给定时长下对应的总帧数（不超过档位上限，也不超过 60fps） */
  const framesForQuality = (key: Exclude<QualityKey, "custom">, len: number) => {
    const level = QUALITY_LEVELS.find((l) => l.key === key) || QUALITY_LEVELS[0];
    // 官方 8 Pro（M67）的序列帧硬上限是 30，省电档也要按设备收口
    const cap = key === "eco" && style?.device_type === "M67" ? 30 : level.maxFrames;
    return Math.max(
      1,
      Math.min(300, Math.floor(Math.max(len, 0) * 60), cap, Math.round(level.fps * Math.max(len, 0)))
    );
  };

  /** 历史记录恢复时按帧数反推档位：只有和某一档算出来完全一致才算命中，否则保留为自定义 */
  const classifyQuality = (frames: number, len: number): QualityKey => {
    if (len <= 0.01) return "custom";
    const hit = QUALITY_LEVELS.find((level) => framesForQuality(level.key, len) === frames);
    return hit ? hit.key : "custom";
  };

  // 片段时长变了：档位跟着重算帧数（自定义不动，只压到 60fps 以内）
  useEffect(() => {
    if (clipLen <= 0.01) return;
    if (quality !== "custom") {
      const next = framesForQuality(quality, clipLen);
      if (next !== count) {
        setCount(next);
        setCustomCount(String(next));
      }
      return;
    }
    const max = Math.max(1, Math.floor(clipLen * 60));
    if (count > max) {
      setCount(max);
      setCustomCount(String(max));
    }
  }, [clipLen, quality, count]);

  // ---------------------------------------------------------------- 项目/模板

  const loadProjects = useCallback(async (silent = false) => {
    if (!invoke) {
      setLoadingProjects(false);
      return [];
    }
    const version = ++projectListVersion.current;
    try {
      const home = screensRef.current[screensRef.current.length - 1] === "home";
      const v = home ? await projectOverview<Project>(invoke, "video")
        : await invoke("video_project_list") as { items?: Project[]; count?: number; read_errors?: number };
      if (home && !v) {
        if (version === projectListVersion.current) setHomeCount(undefined);
        return [];
      }
      if (!Array.isArray(v?.items)) throw new Error("读取作品列表失败");
      if (version > appliedProjectVersion.current) {
        appliedProjectVersion.current = version;
        setHomeCount(v.count ?? v.items.length);
        const jobTime = (p: Project) => p.job_created_at ?? p.created_at ?? p.updated_at ?? 0;
        const latest = v.items.reduce<Project | undefined>((latest, p) => (
          p.job_id && (!latest || jobTime(p) > jobTime(latest)) ? p : latest
        ), undefined);
        setLatestJob(latest && videoHomeJob(latest));
        if (!home && screensRef.current[screensRef.current.length - 1] !== "home") setProjects(v.items);
        setProjectsError(v.read_errors ? "有些作品暂时读不到" : "");
      }
      return v.items;
    } catch (e) {
      const message = friendlyErr(e);
      if (version > appliedProjectVersion.current) {
        reportFailure("video", "project_list", e);
        appliedProjectVersion.current = version;
        setProjectsError(message);
      }
      if (!silent) toastRef.current(message, "error");
      return null;
    } finally {
      if (version === projectListVersion.current) setLoadingProjects(false);
    }
  }, []);

  const refreshRecovery = useCallback(async (pid: string, addr: string) => {
    if (!invoke) return;
    const key = addr + ":" + pid;
    try {
      const available = await invoke("video_project_recovery_available", { addr, projectId: pid });
      setRecoveryFor((current) => available ? key : current === key ? undefined : current);
    } catch (error) {
      console.warn("[video] 读取旧版留档失败", error);
    }
  }, []);
  useEffect(() => {
    if (!deviceConnected || !deviceAddr || (screen !== "project" && screen !== "job")) return;
    const id = screen === "project" ? project?.id : projectId;
    if (id) void refreshRecovery(id, deviceAddr);
  }, [screen, project?.id, projectId, deviceAddr, deviceConnected, refreshRecovery]);

  const publishJobStatus = useCallback((projectId: string, status: VideoJobStatus) => {
    const update = (p: Project) => {
      if (p.id !== projectId || p.job_id !== status.id ||
          p.job_status === "cleared" || p.job_status === "deleted" ||
          ((p.job_status === "done" || p.job_status === "failed" || p.job_status === "expired") && jobIsActive(status.status))) return p;
      return {
        ...p,
        job_status: status.status,
        job_error: status.error ?? undefined,
        job_error_code: status.error_code ?? undefined,
        job_error_message: undefined,
        job_created_at: status.created_at ?? p.job_created_at,
        result_size: status.result_size ?? p.result_size,
      };
    };
    // 先前已发出的本地列表读取不能盖掉刚收到的任务状态。
    appliedProjectVersion.current = ++projectListVersion.current;
    setLatestJob(p => p && update(p));
    setProjects((items) => items.map(update));
    setProject((p) => p && update(p));
  }, []);

  const requestVideoBin = useCallback((p: Project, retryNow = false) => {
    const inv = invoke;
    const jobId = p.job_id;
    if (!inv || !jobId || !needsVideoBin(p)) return;
    const entry: BinDownload = downloads.current.get(jobId) ?? { failures: 0, retryAt: 0 };
    if (entry.request) return entry.request;
    if (!retryNow && entry.retryAt > Date.now()) return;
    setDownloadStates((states) => ({ ...states, [jobId]: "waiting" }));
    // 下载依次执行，状态查询始终独立；页面切换时复用当前下载。
    const request = downloadQueue.current.then(async () => {
      setDownloadStates((states) => ({ ...states, [jobId]: "downloading" }));
      try {
        await inv("video_job_fetch", { projectId: p.id, expectedJobId: jobId });
        const items = await loadProjects(true);
        const ready = items?.find((item) => item.id === p.id && item.job_id === jobId && item.has_bin);
        if (ready) {
          setProject((current) => current?.id === p.id && current.job_id === jobId && needsVideoBin(current) ? { ...current, ...ready } : current);
        }
        downloads.current.delete(jobId);
        setJobNotices((notices) => ({ ...notices, [jobId]: "" }));
        setDownloadStates((states) => {
          const next = { ...states };
          delete next[jobId];
          return next;
        });
      } catch (error) {
        reportFailure("video", "download", error);
        const issue = videoRequestError(error);
        if (issue.error_code === "EXPIRED" || issue.status === 404) await loadProjects(true);
        const message = issue.status === 404
          ? "此账号下找不到任务。若刚切换账号，请切回原账号后重试。"
          : friendlyErr(error);
        setJobNotices((notices) => ({ ...notices, [jobId]: message }));
        const delay = JOB_POLL_MS[Math.min(entry.failures, JOB_POLL_MS.length - 1)];
        entry.failures++;
        entry.retryAt = Date.now() + delay;
        setDownloadStates((states) => ({ ...states, [jobId]: "retry" }));
        throw error;
      } finally {
        entry.request = undefined;
      }
    });
    entry.request = request;
    downloads.current.set(jobId, entry);
    downloadQueue.current = request.catch(() => {});
    return request;
  }, [loadProjects]);

  // 旧作品有保存的选项和干净首帧时，补生成一次缩略图，后续离线直接读取。
  const previewBackfill = useRef(new Set<string>());
  useEffect(() => {
    const inv = invoke;
    if (!inv || (screen !== "projects" && screen !== "project")) return;
    const p = (screen === "project" ? (project ? [project] : []) : projects).find((item) =>
      item.has_frames && !item.preview_composited && !item.draft_changed &&
      item.job_status === "done" && !!item.slot_picks?.length &&
      !!item.style_id && !!styleMetaById[item.style_id]?.slots?.length &&
      !previewBackfill.current.has(item.id)
    );
    if (!p?.style_id || !p.canvas_w || !p.canvas_h) return;
    const st = styleMetaById[p.style_id];
    previewBackfill.current.add(p.id);
    void (async () => {
      try {
        const readMedia = async (kind: "preview_frame" | "bg") => {
          const media = (await inv("video_project_get", { projectId: p.id, kind })) as { data_b64: string };
          return previewImage("data:image/png;base64," + media.data_b64);
        };
        const config = p.slot_config || st.slot_config;
        if (p.has_slot && !config) return;
        const layers = videoOverlayUrls(st, slotSelectionFromPicks(st.slots ?? [], p.slot_picks));
        const color = p.frame_color || st.frame_colors?.[0]?.i?.toString();
        const frame = color ? inv("video_frame_asset", { styleId: st.id, color })
          .then((asset) => previewImage("data:image/png;base64," + (asset as { b64: string }).b64)) : null;
        const [sprite, bg, frameImage, overlays] = await Promise.all([
          readMedia("preview_frame"),
          config && p.has_bg ? readMedia("bg") : Promise.resolve(null),
          frame,
          Promise.all(layers.map(previewImage)),
        ]);
        if (!p.canvas_w || !p.canvas_h) return;
        if (frameImage) overlays.unshift(frameImage);
        const thumbnail = composeVideoThumbnail(p.canvas_w, p.canvas_h, sprite,
          config?.sprite_box, overlays, bg, p.bg_fill || "");
        if (!thumbnail) return;
        const saved = (await inv("video_project_update_meta", {
          projectId: p.id,
          patchJson: JSON.stringify({ editor_preview_b64: thumbnail }),
          previewGuard: { job_id: p.job_id ?? null, slot_picks: p.slot_picks },
        })) as Project;
        if (!saved.preview_composited) return;
        setProjects((items) => items.map((item) => item.id === p.id && item.job_id === p.job_id
          ? { ...item, preview_b64: saved.preview_b64, preview_composited: true } : item));
        setProject((item) => item?.id === p.id && item.job_id === p.job_id
          ? { ...item, preview_b64: saved.preview_b64, preview_composited: true } : item);
      } catch (err) {
        reportFailure("video", "preview_rebuild", err);
        console.warn("[video] 补生成作品预览失败", err);
      }
    })();
  }, [screen, projects, project, styleMetaById]);

  /** 全部可见作品：不再按设备丢弃，换设备后旧作品仍能找到 */
  const allVisibleProjects = useMemo(() => projects, [projects]);

  /** 当前连接设备的画布是否已知 */
  const hasDeviceScreen =
    !!deviceScreen && deviceScreen[0] > 0 && deviceScreen[1] > 0;

  /** 当前设备可直接安装的作品 */
  const compatibleProjects = useMemo(
    () =>
      hasDeviceScreen && deviceScreen
        ? allVisibleProjects.filter(
            (p) => p.canvas_w === deviceScreen[0] && p.canvas_h === deviceScreen[1]
          )
        : allVisibleProjects,
    [allVisibleProjects, deviceScreen, hasDeviceScreen]
  );

  /** 其他设备尺寸的作品：折叠在列表底部，避免用户以为作品丢了 */
  const unsupportedProjects = useMemo(
    () =>
      hasDeviceScreen && deviceScreen
        ? allVisibleProjects.filter(
            (p) => p.canvas_w !== deviceScreen[0] || p.canvas_h !== deviceScreen[1]
          )
        : [],
    [allVisibleProjects, deviceScreen, hasDeviceScreen]
  );

  const unsupportedGroups = useMemo(
    () =>
      groupWorksByDevice(
        unsupportedProjects,
        (p) => [p.canvas_w || 0, p.canvas_h || 0],
        (p) => p.device_type
      ),
    [unsupportedProjects]
  );

  /** 历史记录里可批量处理的条目：制作中的任务不允许删除，也不可勾选 */
  const selectableIds = useMemo(
    () =>
      allVisibleProjects
        .filter((p) => !["queued", "running"].includes(p.job_status || ""))
        .map((p) => p.id),
    [allVisibleProjects]
  );

  // 离开历史记录页或记录清空时，退出管理模式并清掉选择状态
  useEffect(() => {
    if (screen !== "projects" || allVisibleProjects.length === 0) {
      setManageMode(false);
      setSelectedIds([]);
      setBatchDeleteAsk(false);
    }
  }, [screen, allVisibleProjects.length]);

  // 记录变化后只保留仍然可选的勾选，避免把已删/进行中的项目带到下一次批量操作
  useEffect(() => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => selectableIds.includes(id));
      return next.length === prev.length ? prev : next;
    });
  }, [selectableIds]);

  /** 服务端已 done 但本地没有 bin（断网/清理过）时手动补下载 */
  const refetchBin = async (p: Project) => {
    try {
      const request = requestVideoBin(p, true);
      if (request) {
        await request;
        showToast("成品已下载");
      }
    } catch (e) {
      showToast(friendlyErr(e), "error");
    }
  };

  const fetchTemplates = useCallback(async (): Promise<Template[] | null> => {
    if (!invoke) return null;
    const seq = ++templateSeq.current;
    setLoadingTemplates(true);
    setTemplatesError("");
    try {
      const v = (await invoke("video_templates")) as { items?: Template[] };
      const list = Array.isArray(v?.items) ? v.items : [];
      if (seq !== templateSeq.current) return null;
      cachedVideoTemplates = list;
      setTemplates(list);
      return list;
    } catch (e) {
      if (seq === templateSeq.current) reportFailure("video", "templates", e);
      if (seq === templateSeq.current) setTemplatesError(friendlyErr(e));
      return null;
    } finally {
      if (seq === templateSeq.current) setLoadingTemplates(false);
    }
  }, []);

  // 同一轮加载只整理和发布一次。绑定状态变化必须重新核实解锁状态。
  const loadTemplates = useCallback(() => {
    const current = templateRequest.current;
    if (current && current.bound === paidBound) return current.promise;
    const promise = fetchTemplates().finally(() => {
      if (templateRequest.current?.promise === promise) templateRequest.current = null;
    });
    templateRequest.current = { bound: paidBound, promise };
    return promise;
  }, [fetchTemplates, paidBound]);

  const { openPublicLink } = useAppCtx()

  /** 当前样式所属模板：从作品进入编辑时也能靠它拿到同模板的其他样式 */
  const activeTemplate = useMemo(
    () =>
      style?.id
        ? templates.find((t) => (t.styles || []).some((s) => s.id === style.id)) || null
        : null,
    [templates, style?.id]
  );

  const editTemplatePullRef = useRef(false);
  useEffect(() => {
    if (screen !== "edit") {
      editTemplatePullRef.current = false;
      return;
    }
    if (activeTemplate || loadingTemplates || editTemplatePullRef.current) return;
    if (!style?.id) return;
    // 从「我的作品 → 编辑」进来时模板列表可能还没加载：补拉一次以拿到同模板的其他样式
    editTemplatePullRef.current = true;
    void loadTemplates();
  }, [screen, activeTemplate, loadingTemplates, style?.id, loadTemplates]);

  // 模板列表晚到时同步当前模板，后续保存/生成都能带上正确的 template_id
  useEffect(() => {
    if (screen !== "edit" || !activeTemplate) return;
    setTemplate((prev) => (prev?.id === activeTemplate.id ? prev : activeTemplate));
  }, [screen, activeTemplate]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (screen !== "project" || templates.some(t => t.id === unlockTarget?.id && t.unlocked)) setUnlockTarget(null);
  }, [screen, templates, unlockTarget]);

  useEffect(() => {
    return () => {
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 从爱发电买完回到 App：解锁状态当场刷新，别让用户对着「未解锁」自己找刷新。
  useEffect(() => {
    if (suspended || (screen !== "templates" && screen !== "edit" && screen !== "project")) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadTemplates();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [suspended, screen, loadTemplates]);

  const showJobStatus = onHome ? homeReady : screen !== "templates" && screen !== "edit";

  useEffect(() => {
    if (homeReady) setProjects(items => items.length ? [] : items);
  }, [homeReady]);

  // 入口、网格和详情共用一轮状态查询。收到结果就更新，下载成品在队列中独立执行。
  useEffect(() => {
    const inv = invoke;
    if (!showJobStatus || !inv) return;
    let alive = true;
    let inFlight = false;
    let refreshOnReturn = false;
    let timer: number | undefined;
    let fails = 0;
    // 不让网络查询和下载队列长时间持有整批缩略图。
    const pendingJobs = async () => {
      const items = await loadProjects(true);
      return items?.filter(p => p.job_id && (jobIsActive(p.job_status) || needsVideoBin(p))).map(videoHomeJob) ?? null;
    };
    const tick = async (retryDownloads = false) => {
      if (!alive || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      let needsRefresh = false;
      try {
        const pending = await pendingJobs();
        if (!alive) return;
        if (pending === null) {
          fails++;
          needsRefresh = true;
          return;
        }
        let statusFailed = false;
        const remaining = await Promise.all(pending.map(async (p) => {
          let current = p;
          if (jobIsActive(p.job_status)) {
            try {
              const { job } = (await inv("video_job_status", {
                projectId: p.id,
                expectedJobId: p.job_id,
              })) as { job?: VideoJobStatus };
              if (!alive) return false;
              if (job && job.id === p.job_id && job.status) {
                setJobNotices((notices) => ({ ...notices, [job.id]: "" }));
                if (job.status === "failed") reportFailure("video", "job_failed", job.error_code || job.error || job.status);
                publishJobStatus(p.id, job);
                current = { ...p, job_status: job.status };
              }
            } catch (error) {
              if (alive) reportFailure("video", "job_status", error);
              statusFailed = true;
              const issue = videoRequestError(error);
              const notice = issue.status === 404
                ? "此账号下找不到任务。若刚切换账号，请切回原账号后重试。"
                : friendlyErr(error);
              if (alive && p.job_id) {
                setJobNotices((notices) => ({ ...notices, [p.job_id!]: notice }));
              }
            }
          }
          if (!alive) return false;
          if (needsVideoBin(current)) {
            void requestVideoBin(current, retryDownloads)?.catch(() => {});
          }
          return jobIsActive(current.job_status) || needsVideoBin(current);
        }));
        fails = statusFailed ? fails + 1 : 0;
        needsRefresh = remaining.some(Boolean);
      } finally {
        inFlight = false;
        if (alive && document.visibilityState === "visible") {
          if (refreshOnReturn) {
            refreshOnReturn = false;
            void tick(true);
          } else if (needsRefresh) {
            timer = window.setTimeout(() => void tick(), JOB_POLL_MS[Math.min(fails, JOB_POLL_MS.length - 1)]);
          }
        }
      }
    };
    const onVis = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      if (document.visibilityState !== "visible") return;
      if (inFlight) refreshOnReturn = true;
      else void tick(true);
    };
    document.addEventListener("visibilitychange", onVis);
    void tick();
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVis);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [showJobStatus, onHome, loadProjects, publishJobStatus, requestVideoBin, pollRevision]);

  useEffect(() => {
    try {
      localStorage.setItem(SEEN_VIDEO_JOBS_KEY, JSON.stringify(seenVideoJobs));
    } catch {
      // 本次打开 App 时仍保留已读状态。
    }
  }, [seenVideoJobs]);

  useEffect(() => {
    if (screen !== "projects") {
      visibleCompletionsThisVisit.current.clear();
      return;
    }
    const root = projectsScroll.ref.current;
    if (!root) return;
    const observer = new IntersectionObserver((entries) => {
      if (document.visibilityState !== "visible") return;
      const completions: Record<string, string> = {};
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
        const projectId = (entry.target as HTMLElement).dataset.videoCompletionProject;
        const jobId = (entry.target as HTMLElement).dataset.videoCompletionJob;
        if (!projectId || !jobId) continue;
        visibleCompletionsThisVisit.current.add(jobId);
        completions[projectId] = `done:${jobId}`;
        observer.unobserve(entry.target);
      }
      if (Object.keys(completions).length) {
        setSeenVideoJobs((previous) => ({ ...previous, ...completions }));
      }
    }, { root, threshold: 0.5 });
    const observeVisibleGrid = () => {
      observer.disconnect();
      if (document.visibilityState !== "visible") return;
      root.querySelectorAll("[data-video-completion-job]").forEach((badge) => observer.observe(badge));
    };
    observeVisibleGrid();
    const updates = new MutationObserver(observeVisibleGrid);
    updates.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-video-completion-job"],
    });
    document.addEventListener("visibilitychange", observeVisibleGrid);
    return () => {
      updates.disconnect();
      observer.disconnect();
      document.removeEventListener("visibilitychange", observeVisibleGrid);
    };
  }, [screen, projectsScroll.ref]);

  useEffect(() => {
    if (screen !== "job") return;
    const p = projects.find((item) => item.id === projectId && item.job_id === job?.id);
    const jobId = p && readyVideoJob(p);
    if (!jobId) return;
    const acknowledge = () => {
      if (document.visibilityState !== "visible") return;
      const key = `done:${jobId}`;
      setSeenVideoJobs((previous) => previous[projectId] === key ? previous : { ...previous, [projectId]: key });
    };
    acknowledge();
    document.addEventListener("visibilitychange", acknowledge);
    return () => document.removeEventListener("visibilitychange", acknowledge);
  }, [screen, projects, projectId, job?.id]);

  const openTemplates = () => {
    pushScreen("templates");
    void loadTemplates();
  };

  // 相框预览：切颜色/进编辑页时拉一次 PNG；拉不到就只少一层预览，不影响生成。
  useEffect(() => {
    const inv = invoke;
    const sid = style?.id || "";
    if (!inv || !editMounted || !sid || !frameColor) {
      if (frameUrlRef.current) {
        URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = "";
      }
      setFramePreviewUrl("");
      return;
    }
    let alive = true;
    if (frameUrlRef.current) {
      URL.revokeObjectURL(frameUrlRef.current);
      frameUrlRef.current = "";
    }
    setFramePreviewUrl("");
    (async () => {
      try {
        const v = (await inv("video_frame_asset", {
          styleId: sid,
          color: frameColor,
        })) as any;
        if (!alive || !v?.b64) return;
        const bytes = b64ToBytes(v.b64);
        const buf = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(buf).set(bytes);
        const url = URL.createObjectURL(new Blob([buf], { type: "image/png" }));
        frameUrlRef.current = url;
        setFramePreviewUrl(url);
      } catch (error) {
        if (alive) reportFailure("video", "frame_preview", error);
        /* 预览失败不报错：成品仍会带相框 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [editMounted, style?.id, frameColor]);

  // 卸载时释放相框 Blob URL
  useEffect(
    () => () => {
      if (frameUrlRef.current) {
        URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = "";
      }
    },
    []
  );

  /**
   * 编辑页切换同模板的其他样式：只换样式与相框配置，
   * 已选素材、裁剪、时长和背景参数全部原样保留。
   */
  const switchEditStyle = (tpl: Template, st: Style) => {
    if (st.id === style?.id) return;
    if (hasSource) setDraftDirty(true);
    // 换样式后旧槽位高亮不再有效，先收起组件模式
    setSlotEditOpen(false);
    if (frameUrlRef.current) {
      URL.revokeObjectURL(frameUrlRef.current);
      frameUrlRef.current = "";
    }
    setFramePreviewUrl("");
    // 单槽与双槽之间切换时预览节点会重新挂载：把当前裁剪先记下来，
    // 新 <video> 的 loadedmetadata 会按这份参数恢复，素材和取景不丢。
    if (!isGif && !!slotConfig !== !!st.slot_config) {
      restoreRef.current = {
        start: trimStart,
        end: trimEnd,
        zoom,
        px: panX,
        py: panY,
      };
    }
    setTemplate(tpl);
    if (st.slot_config && st.id !== style?.id) {
      setBgBlur(st.slot_config.bg_defaults?.blur ?? 8);
      setBgDarken(st.slot_config.bg_defaults?.darken ?? 0.3);
      const prevSolids = (style?.slot_config?.solid_colors || []).map((c) => c.toUpperCase());
      const nextSolids = (st.slot_config.solid_colors || []).map((c) => c.toUpperCase());
      const curFill = bgFill.toUpperCase();
      if (bgMode === "" && nextSolids.length > 0) {
        setBgMode("solid");
        setBgFill(nextSolids[0]);
      } else if (bgMode === "solid" && (!curFill || prevSolids.includes(curFill))) {
        if (nextSolids.length > 0) {
          setBgFill(nextSolids[0]);
        } else if (bgPhotoUrl) {
          setBgMode("photo");
        } else {
          setBgMode("");
          setBgFill("");
        }
      }
    }
    setStyle(st);
    const colors = st.frame_colors || [];
    setFrameColors(colors);
    setFrameColor((prev) => {
      if (colors.some((c) => String(c.i) === prev)) return prev;
      return colors.length ? String(colors[0].i) : "";
    });
  };

  // 切换样式 / 离开编辑页立刻收起组件模式，避免高亮指向失效槽位
  useEffect(() => {
    setSlotEditOpen(false);
  }, [style?.id]);

  useEffect(() => {
    if (screen !== "edit") setSlotEditOpen(false);
  }, [screen]);

  useEffect(() => {
    if (!slotEditOpen || editableSlots.length === 0) return;
    const valid =
      activeSlotIndex != null &&
      editableSlots.some((slot) => slot.slot_index === activeSlotIndex);
    if (!valid) setActiveSlotIndex(editableSlots[0].slot_index);
  }, [slotEditOpen, editableSlots, activeSlotIndex]);

  const startNew = (tpl: Template, st: Style) => {

    setTemplate(tpl);
    setStyle(st);
    setSlotSelectionByStyle({});
    setFrameColors(st.frame_colors || []);
    setFrameColor(st.frame_colors?.length ? String(st.frame_colors[0].i) : "");
    // 样式自带默认纯色（如零 UI 样式 1 深灰、样式 2 白色）时预填纯色，避免底图漆黑；用户随时可切照片
    const defaultSolid = st.slot_config?.solid_colors?.[0]?.toUpperCase() || "";
    setBgMode(defaultSolid ? "solid" : "");
    setBgFill(defaultSolid);
    setBgPhotoUrl("");
    bgImgRef.current = null;
    bgLiveDragRef.current = null;
    setBgScale(1);
    setBgRot(0);
    setBgDx(0);
    setBgDy(0);
    setBgBlur(st.slot_config?.bg_defaults?.blur ?? 8);
    setBgDarken(st.slot_config?.bg_defaults?.darken ?? 0.3);
    setBgFlipX(false);
    setBgFlipY(false);
    setDragTarget("video");
    setProject(null);
    setProjectId("");
    setVideoName("");
    setVideoDim(null);
    setDuration(0);
    setPlayhead(0);
    setTlZoom(1);
    setViewStart(0);
    setTrimStart(0);
    setTrimEnd(5);
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setVideoFlipX(false);
    setVideoFlipY(false);
    setCount(120);
    setQuality("standard");
    setCustomCount("");
    setCustomOpen(false);
    setMode("once");
    setJob(null);
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    videoUrlRef.current = "";
    setVideoUrl("");
    gifDecodedRef.current = null;
    setSourceKind("video");
    setGifToken((n) => n + 1);
    restoreRef.current = null;
    draftCreatedRef.current = false;
    setDraftDirty(false);
    setExitAsk(false);
    pushScreen("edit");
  };

  const openProject = (p: Project) => {
    setProject(p);
    setConfirmDelete(false);
    pushScreen("project");
  };

  // 表盘管理页点「视频」表盘进来的：等本地作品列表读完，直接打开对应作品
  useEffect(() => {
    if (!initialProjectId || openedFromDialRef.current === initialProjectId) return;
    const hit = projects.find((p) => p.id === initialProjectId);
    if (hit) {
      openedFromDialRef.current = initialProjectId;
      // 只在还停在首页时自动打开；用户已经点进别的页面就不要硬跳
      if (screensRef.current.length === 1) openProject(hit);
    }
  }, [initialProjectId, projects]);

  // 表盘编辑页或安装完成浮层直达模板：进入模板列表后自动拉取并展开对应模板
  const openedTemplateRef = useRef("");
  useEffect(() => {
    if (initialProjectId || !initialTemplateId) return;
    if (openedTemplateRef.current === initialTemplateId) return;
    const hit = templates.find((t) => t.id === initialTemplateId);
    if (hit) {
      openedTemplateRef.current = initialTemplateId;
      setExpandedTemplates((prev) => ({ ...prev, [hit.id]: true }));
    }
  }, [initialProjectId, initialTemplateId, templates]);

  const editExisting = async (p: Project, nav: "push" | "replace" = "push") => {
    if (!invoke) return;
    const action = beginProjectAction(nav === "replace" ? "job" : "project", p.id, "正在读取本地视频…");
    if (!action) return;
    try {
      const st: Style = {
        id: p.style_id || "",
        name: p.style_name || "样式",
        device_type: p.device_type || "",
        canvas_w: p.canvas_w || 336,
        canvas_h: p.canvas_h || 480,
        frame_count: p.frame_count || 0,
        preview_url: p.preview_url || "",
        frame_colors: p.frame_colors || [],
        slot_config: p.slot_config ?? null,
      };
      // 老作品快照里没有叠层/相框/上限：统一按 style_id 从模板接口补齐一次。
      // 离线就用本地快照（叠层不显示，但编辑/生成不受影响）。
      let colors = p.frame_colors || [];
      if (p.style_id) {
        try {
          const v = (await invoke("video_templates")) as any;
          const found = (v?.items || [])
            .flatMap((t: any) => t.styles || [])
            .find((s: any) => s.id === p.style_id);
          if (found?.frame_colors?.length) {
            colors = found.frame_colors;
            st.frame_colors = found.frame_colors;
          }
          if (found?.overlay_url) st.overlay_url = found.overlay_url;
          if (found?.max_bin) st.max_bin = found.max_bin;
          if ("slot_config" in (found || {})) st.slot_config = found.slot_config ?? null;
          if (Array.isArray(found?.slots)) st.slots = found.slots;
          if ("static_overlay_url" in (found || {}))
            st.static_overlay_url = found.static_overlay_url ?? null;
        } catch {
          /* 离线：用本地快照，没有叠层就不显示 */
        }
      }
      if (!action.current()) return;
      setSlotSelectionByStyle({ [st.id]: slotSelectionFromPicks(st.slots ?? [], p.slot_picks) });
      setFrameColors(colors);
      const savedColor =
        p.frame_color && colors.some((c) => String(c.i) === p.frame_color)
          ? p.frame_color
          : colors[0]
          ? String(colors[0].i)
          : "";
      setFrameColor(savedColor);
      const sc = st.slot_config;
      setBgMode(p.bg_mode || "");
      setBgFill(p.bg_fill || "");
      setBgScale(p.bg_scale ?? 1);
      setBgRot(p.bg_rot ?? 0);
      setBgDx(p.bg_dx ?? 0);
      setBgDy(p.bg_dy ?? 0);
      setBgBlur(p.bg_blur ?? (sc?.bg_defaults?.blur ?? 8));
      setBgDarken(p.bg_darken ?? (sc?.bg_defaults?.darken ?? 0.3));
      setBgFlipX(!!p.bg_flip_x);
      setBgFlipY(!!p.bg_flip_y);
      setBgPhotoUrl("");
      bgImgRef.current = null;
      bgLiveDragRef.current = null;
      setDragTarget(p.has_video ? "video" : p.bg_mode === "photo" ? "bg" : "video");
      if (p.bg_mode === "photo" && p.has_bg_photo) {
        try {
          const bp = (await invoke("video_project_get", {
            projectId: p.id,
            kind: "bg_photo",
          })) as { data_b64: string };
          if (!action.current()) return;
          if (bp?.data_b64) {
            const mime = bp.data_b64.startsWith("iVBOR") ? "image/png" : "image/jpeg";
            const durl = `data:${mime};base64,${bp.data_b64}`;
            const im = new Image();
            im.src = durl;
            bgImgRef.current = im;
            setBgPhotoUrl(durl);
          }
        } catch {
          /* 底图照片未留档时，由用户重选 */
        }
      }
      if (!action.current()) return;
      setStyle(st);
      setTemplate(null);
      setProject(p);
      setProjectId(p.id);
      setVideoName(p.video_name || "");
      setVideoDim(null);
      setDuration(0);
      const restoredLen = Math.max(0, (p.trim_end ?? 5) - (p.trim_start ?? 0));
      const restoredQuality = classifyQuality(p.frame_count || 120, restoredLen);
      setCount(p.frame_count || 120);
      setQuality(restoredQuality);
      setCustomCount(String(p.frame_count || 120));
      setCustomOpen(restoredQuality === "custom");
      // 老作品可能没存 mode：默认按「播放一次」恢复，减少持续性能占用
      setMode(p.mode === "loop" ? "loop" : "once");
      setTlZoom(1);
      setViewStart(0);
      setPlayhead(0);
      draftCreatedRef.current = false;
      setDraftDirty(false);
      setExitAsk(false);
      restoreRef.current = {
        start: p.trim_start,
        end: p.trim_end,
        zoom: p.zoom,
        px: p.pan_x,
        py: p.pan_y,
      };
      setTrimStart(p.trim_start ?? 0);
      setTrimEnd(p.trim_end ?? 5);
      setZoom(p.zoom ?? 1);
      setPanX(p.pan_x ?? 0);
      setPanY(p.pan_y ?? 0);
      setVideoFlipX(!!p.flip_x);
      setVideoFlipY(!!p.flip_y);
      setJob(p.job_id ? { id: p.job_id, status: p.job_status || "queued" } : null);
      if (p.has_video) {
        const v = (await invoke("video_project_get", {
          projectId: p.id,
          kind: "video",
        })) as { data_b64: string };
        if (!action.current()) return;
        const bytes = Uint8Array.from(atob(v.data_b64), (c) => c.charCodeAt(0));
        if (p.source_kind === "gif") {
          // 动图项目：原 GIF 落盘留着，重开时重新解码（不存解码后的位图）
          const decoded = decodeGif(bytes);
          gifDecodedRef.current = decoded;
          setSourceKind("gif");
          setGifToken((n) => n + 1);
          if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
          videoUrlRef.current = "";
          setVideoUrl("");
          setVideoDim({ w: decoded.width, h: decoded.height });
          setDuration(decoded.duration);
          // 动图不经过 <video>，restoreRef 留着会被下一段视频误用
          restoreRef.current = null;
          requestAnimationFrame(() => drawGifAt(p.trim_start ?? 0));
        } else {
          gifDecodedRef.current = null;
          setSourceKind("video");
          setGifToken((n) => n + 1);
          const blob = new Blob([bytes], { type: "video/mp4" });
          if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
          const url = URL.createObjectURL(blob);
          videoUrlRef.current = url;
          setVideoUrl(url);
        }
      } else {
        gifDecodedRef.current = null;
        setSourceKind("video");
        setGifToken((n) => n + 1);
        if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
        videoUrlRef.current = "";
        setVideoUrl("");
      }
      if (nav === "replace") replaceScreen("edit");
      else pushScreen("edit");
    } catch (e) {
      if (!action.current()) return;
      reportFailure("video", "open_project", e);
      showToast(friendlyErr(e), "error");
    } finally {
      action.finish();
    }
  };

  // ---------------------------------------------------------------- 视频与裁剪

  const onLoadedMeta = () => {
    const v = videoRef.current;
    if (!v) return;
    setVideoDim({ w: v.videoWidth, h: v.videoHeight });
    const d = Number.isFinite(v.duration) ? v.duration : 0;
    const r = restoreRef.current;
    restoreRef.current = null;
    setDuration(d);
    const start = Math.max(0, Math.min(r?.start ?? 0, Math.max(0, d - 0.3)));
    const end = Math.min(
      d || 3,
      Math.max(start + 0.3, Math.min(r?.end ?? Math.min(3, d || 3), start + 5))
    );
    setTrimStart(start);
    setTrimEnd(end);
    if (!r) {
      const len = Math.max(0, end - start);
      setQuality("standard");
      const mid = framesForQuality("standard", len);
      setCount(mid);
      setCustomCount("");
    }
    setZoom(Math.max(1, Math.min(3, r?.zoom ?? 1)));
    setPanX(Math.max(-1, Math.min(1, r?.px ?? 0)));
    setPanY(Math.max(-1, Math.min(1, r?.py ?? 0)));
    setPlaying(false);
    // 停在第 0 帧时部分机型只显示纯黑；往前挪一小步，让预览直接有画面
    const head = Math.min(d || 0, start + 0.05);
    setPlayhead(head);
    try {
      v.currentTime = head;
    } catch {
      /* 忽略 */
    }
  };

  /** GIF 的画面参数：播放循环里用 ref 读，避免拖动一下就把播放打断 */
  const gifViewRef = useRef({ zoom: 1, panX: 0, panY: 0, flipX: false, flipY: false });
  gifViewRef.current = { zoom, panX, panY, flipX: videoFlipX, flipY: videoFlipY };

  /** 把指定时刻的 GIF 帧画到预览画布（视频模式不走这里） */
  const drawGifAt = useCallback((t: number) => {
    const cv = gifPreviewRef.current;
    const decoded = gifDecodedRef.current;
    if (!cv || !decoded) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const f = frameAt(decoded, t);
    const view = gifViewRef.current;
    // 槽位模式的画布本身就等于窗口大小，不需要再按窗口裁一遍
    drawCropped(
      ctx,
      f.canvas,
      decoded.width,
      decoded.height,
      cv.width,
      cv.height,
      view.zoom,
      view.panX,
      view.panY,
      undefined,
      view.flipX,
      view.flipY
    );
  }, []);

  // 内部切屏的旧画面仍挂载一小段时间，只冻结正在退出的播放器。
  useLayoutEffect(() => {
    if (motion.leaving === "edit") videoRef.current?.pause();
    if (motion.leaving === "project") detailVideoRef.current?.pause();
  }, [motion.leaving]);

  // 绑定页只遮住当前节点，暂停预览时不改播放意图、时间轴和素材。
  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || isGif || screen !== "edit") return;
    if (suspended) video.pause();
    else if (playing && video.paused) void video.play().catch(() => setPlaying(false));
  }, [suspended, screen, playing, isGif]);

  /** GIF 播放：rAF 按真实时间推进播放头，播到片段终点停住 */
  useEffect(() => {
    if (suspended || !isGif || !playing) return;
    let raf = 0;
    const from =
      playheadRef.current > trimStart + 0.01 && playheadRef.current < trimEnd - 0.05
        ? playheadRef.current
        : trimStart;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = from + (now - t0) / 1000;
      if (t >= trimEnd) {
        setPlayhead(trimEnd);
        drawGifAt(trimEnd);
        setPlaying(false);
        return;
      }
      setPlayhead(t);
      drawGifAt(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [suspended, isGif, playing, trimStart, trimEnd, drawGifAt]);

  // 拖动画面、改缩放、切素材或切样式后都重画一次当前帧
  // （切样式会改变槽位窗口尺寸，GIF 画布宽高属性也会变，必须补画）
  useEffect(() => {
    if (!isGif) return;
    drawGifAt(playheadRef.current);
  }, [isGif, gifToken, zoom, panX, panY, videoFlipX, videoFlipY, cw, ch, slotConfig, drawGifAt]);

  // 离开编辑页就停掉播放：视频元素会被卸载，动图的 rAF 循环也不能继续空转
  useEffect(() => {
    if (screen !== "edit") setPlaying(false);
  }, [screen]);

  /** 为双槽位底图提前落盘一个草稿项目（用户先选底图再选视频时也有地方放图） */
  const buildDraftMeta = (id: string, extra?: Record<string, any>) => ({
    id,
    title: project?.title || videoName || "我的视频表盘",
    template_id: activeTemplate?.id || template?.id || project?.template_id || "",
    template_name: activeTemplate?.name || template?.name || project?.template_name || "",
    style_id: style?.id || project?.style_id || "",
    style_name: style?.name || project?.style_name || "",
    device_type: style?.device_type || project?.device_type || "",
    canvas_w: cw,
    canvas_h: ch,
    max_bin: style?.max_bin,
    sprite_w: frameW,
    sprite_h: frameH,
    has_slot: !!slotConfig,
    slot_config: slotConfig,
    preview_url: style?.preview_url || project?.preview_url || "",
    frame_colors: style?.frame_colors || project?.frame_colors || [],
    frame_color:
      frameColor ||
      project?.frame_color ||
      (style?.frame_colors?.length ? String(style.frame_colors[0].i) : ""),
    bg_mode: bgMode,
    bg_fill: bgFill,
    bg_scale: bgScale,
    bg_rot: bgRot,
    bg_dx: bgDx,
    bg_dy: bgDy,
    bg_blur: bgBlur,
    bg_darken: bgDarken,
    bg_flip_x: bgFlipX,
    bg_flip_y: bgFlipY,
    flip_x: videoFlipX,
    flip_y: videoFlipY,
    source_kind: sourceKind,
    created_at: project?.created_at || Math.floor(Date.now() / 1000),
    watchface_id: project?.watchface_id,
    job_id: project?.job_id,
    job_status: project?.job_status,
    result_size: project?.result_size,
    ...(extra || {}),
  });

  const saveVideo = async (file: File) => {
    if (!invoke) return;
    if (file.size > MAX_VIDEO_BYTES) {
      showToast("文件太大，请剪短后重试", "error");
      return;
    }
    setBusy("正在保存视频…");
    try {
      const buf = await file.arrayBuffer();
      const b64 = bytesToB64(new Uint8Array(buf));
      const isNew = !projectId;
      const id = projectId || newProjectId();
      const meta = buildDraftMeta(id, {
        title: project?.title || videoName || file.name.replace(/\.[^.]+$/, "") || "我的视频表盘",
        video_name: file.name,
        source_kind: "video",
        flip_x: false,
        flip_y: false,
      });
      await invoke("video_project_create", {
        metaJson: JSON.stringify(meta),
        videoB64: b64,
      });
      setProjectId(id);
      setVideoName(file.name);
      if (isNew) {
        draftCreatedRef.current = true;
        setDraftDirty(true);
      }
      setExitAsk(false);
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
      const url = URL.createObjectURL(file);
      videoUrlRef.current = url;
      setVideoUrl(url);
      gifDecodedRef.current = null;
      setSourceKind("video");
      setGifToken((n) => n + 1);
      restoreRef.current = null;
      setZoom(1);
      setPanX(0);
      setPanY(0);
      setVideoFlipX(false);
      setVideoFlipY(false);
      if (slotConfig) setDragTarget("video");
      setVideoDim(null);
      setDuration(0);
      setPlayhead(0);
      setTlZoom(1);
      setViewStart(0);
    } catch (e) {
      reportFailure("video", "save_video", e);
      showToast(friendlyErr(e), "error");
    } finally {
      setBusy("");
    }
  };

  /** 选 GIF：解码成逐帧画面，原文件照样落盘留档（历史记录重开时再解一次） */
  const saveGif = async (file: File) => {
    if (!invoke) return;
    if (file.size > MAX_VIDEO_BYTES) {
      showToast("动图超过 80MB，请换小一点的动图", "error");
      return;
    }
    setBusy("正在读取动图…");
    // GIF 解码是同步的：先让加载提示渲染出来，再开始解
    await new Promise((r) => setTimeout(r, 60));
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const decoded = decodeGif(bytes);
      if (decoded.duration < 0.2) {
        throw new Error("这张动图没有动起来，请换一张");
      }
      const isNew = !projectId;
      const id = projectId || newProjectId();
      const meta = buildDraftMeta(id, {
        title: project?.title || videoName || file.name.replace(/\.[^.]+$/, "") || "我的视频表盘",
        video_name: file.name,
        source_kind: "gif",
        flip_x: false,
        flip_y: false,
      });
      await invoke("video_project_create", {
        metaJson: JSON.stringify(meta),
        videoB64: bytesToB64(bytes),
      });
      setProjectId(id);
      setVideoName(file.name);
      if (isNew) {
        draftCreatedRef.current = true;
        setDraftDirty(true);
      }
      setExitAsk(false);
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
      videoUrlRef.current = "";
      setVideoUrl("");
      gifDecodedRef.current = decoded;
      setSourceKind("gif");
      setGifToken((n) => n + 1);
      setVideoDim({ w: decoded.width, h: decoded.height });
      const d = decoded.duration;
      const start = 0;
      const end = Math.min(3, d);
      setDuration(d);
      restoreRef.current = null;
      setTrimStart(start);
      setTrimEnd(end);
      setQuality("standard");
      setCount(framesForQuality("standard", Math.max(0, end - start)));
      setCustomCount("");
      setZoom(1);
      setPanX(0);
      setPanY(0);
      setVideoFlipX(false);
      setVideoFlipY(false);
      setPlaying(false);
      setPlayhead(0);
      setTlZoom(1);
      setViewStart(0);
      if (slotConfig) setDragTarget("video");
      // 等画布挂载完再画第一帧
      requestAnimationFrame(() => drawGifAt(0));
    } catch (e) {
      reportFailure("video", "save_gif", e);
      showToast(friendlyErr(e), "error");
    } finally {
      setBusy("");
    }
  };

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !invoke) return;

    // 以文件头为准分发：扩展名改过、MIME 乱标的文件在这里就挡掉，
    // 不再等导出到手环才发现格式不对
    const head = new Uint8Array(await f.slice(0, 32).arrayBuffer());
    const kind = sniffMediaKind(head);

    if (kind === "gif") {
      await saveGif(f);
      return;
    }
    if (kind === "video") {
      await saveVideo(f);
      return;
    }

    // 实况照片在系统里就是一张 JPEG（部分机型是 HEIC），只有这两种才继续找配对的视频
    const isJpeg = head.length > 1 && head[0] === 0xff && head[1] === 0xd8;
    const isHeic =
      head.length > 12 &&
      /^(heic|heix|hevc|hevx|mif1|msf1)$/i.test(
        String.fromCharCode(head[8], head[9], head[10], head[11])
      );
    if (isJpeg || isHeic) {
      // 安卓实况照片分两种：单文件内嵌 MP4（小米/OPPO/华为等），
      // 或照片 + 同名 MP4 两个文件（vivo 等），后者交给原生侧按文件名去媒体库找。
      setBusy("正在读取实况照片…");
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const mp4 = extractMotionPhotoMp4(bytes);
        if (mp4) {
          const name = f.name.replace(/\.[^.]+$/, "") + ".mp4";
          // subarray 的底层 buffer 可能共享，复制一份再交给 File
          const copy = new Uint8Array(mp4.length);
          copy.set(mp4);
          await saveVideo(new File([copy], name, { type: "video/mp4" }));
          return;
        }
        // 双文件格式：媒体库里找同名视频，用户不需要额外操作
        const paired = (await invoke("live_photo_pair", { name: f.name }).catch(
          () => null
        )) as { b64: string; name: string } | null;
        if (paired?.b64) {
          const videoBytes = b64ToBytes(paired.b64);
          const copy = new Uint8Array(videoBytes.length);
          copy.set(videoBytes);
          await saveVideo(
            new File([copy], paired.name || f.name.replace(/\.[^.]+$/, "") + ".mp4", {
              type: "video/mp4",
            })
          );
          return;
        }
        showToast(
          "这张照片没有找到配对的视频。可以在相册里长按实况照片导出为视频，再选那段视频",
          "error"
        );
      } catch (err) {
        reportFailure("video", "import_media", err);
        showToast(/权限|denied|permission/i.test(String(err)) ? "无法读取视频，请重新选择并允许访问。" :
          "无法导入视频，请确认文件可播放，或换一个视频再试。", "error");
      } finally {
        setBusy("");
      }
      return;
    }
    showToast("这里只能选视频、GIF 动图或实况照片", "error");
  };

  /** 落盘一张底图（照片或视频首帧共用）：建草稿 → 存照片 → 重置底图视图 */
  const commitBgPhotoDataUrl = async (durl: string) => {
    if (!invoke) return;
    const b64 = durl.slice(durl.indexOf(",") + 1);
    const isNew = !projectId;
    const id = projectId || newProjectId();
    if (isNew) {
      await invoke("video_project_create", {
        metaJson: JSON.stringify(buildDraftMeta(id, { bg_mode: "photo" })),
        videoB64: null,
      });
      setProjectId(id);
      draftCreatedRef.current = true;
      setDraftDirty(true);
    }
    await invoke("video_bg_photo_put", { projectId: id, photoB64: b64 });
    const prevIm = new Image();
    prevIm.src = durl;
    bgImgRef.current = prevIm;
    setBgMode("photo");
    setBgPhotoUrl(durl);
    setBgScale(1);
    setBgRot(0);
    setBgDx(0);
    setBgDy(0);
    setBgFlipX(false);
    setBgFlipY(false);
    setBgBlur(slotConfig?.bg_defaults?.blur ?? 8);
    setBgDarken(slotConfig?.bg_defaults?.darken ?? 0.3);
    if (!hasSource) setDragTarget("bg");
  };

  /** 选底层照片：前端先缩到 ≤ 2048px，再去 Rust 加密留档 */
  const saveBgPhoto = async (file: File) => {
    if (!invoke) return;
    setBusy("正在处理底图照片…");
    let objUrl = "";
    try {
      objUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error("这张图片打不开，请换一张"));
        im.src = objUrl;
      });
      const maxEdge = 2048;
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const tw = Math.max(1, Math.round(img.naturalWidth * scale));
      const th = Math.max(1, Math.round(img.naturalHeight * scale));
      const cv = document.createElement("canvas");
      cv.width = tw;
      cv.height = th;
      const ctx = cv.getContext("2d");
      if (!ctx) throw new Error("画布不可用");
      ctx.drawImage(img, 0, 0, tw, th);
      const durl = cv.toDataURL("image/jpeg", 0.92);
      await commitBgPhotoDataUrl(durl);
    } catch (e) {
      reportFailure("video", "save_background", e);
      showToast(friendlyErr(e), "error");
    } finally {
      if (objUrl) URL.revokeObjectURL(objUrl);
      setBusy("");
    }
  };

  /** 把素材当前帧截成底图：视频取片段起点，动图直接取对应时刻的帧 */
  const extractVideoFirstFrameAsBg = async () => {
    if (!invoke || !hasSource) {
      showToast("请先选择素材", "error");
      return;
    }
    if (isGif) {
      const decoded = gifDecodedRef.current;
      if (!decoded) return;
      setBusy("正在提取动图首帧…");
      try {
        const f = frameAt(
          decoded,
          trimStart > 0.05 ? trimStart : Math.min(duration || 0, 0.05)
        );
        const maxEdge = 2048;
        const k = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height));
        const cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(decoded.width * k));
        cv.height = Math.max(1, Math.round(decoded.height * k));
        const ctx = cv.getContext("2d");
        if (!ctx) throw new Error("画布不可用");
        ctx.drawImage(f.canvas, 0, 0, cv.width, cv.height);
        await commitBgPhotoDataUrl(cv.toDataURL("image/jpeg", 0.92));
        setBgFlipX(videoFlipX);
        setBgFlipY(videoFlipY);
      } catch (e) {
        reportFailure("video", "preview_frame", e);
        showToast(friendlyErr(e), "error");
      } finally {
        setBusy("");
      }
      return;
    }
    if (!videoUrl || !videoDim) {
      showToast("请先选择视频", "error");
      return;
    }
    setBusy("正在读取视频首帧…");
    const v = document.createElement("video");
    try {
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.src = videoUrl;
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let timer: number | undefined;
        const done = (ok: boolean, err?: Error) => {
          if (settled) return;
          settled = true;
          if (timer !== undefined) window.clearTimeout(timer);
          v.removeEventListener("loadeddata", onLoaded);
          v.removeEventListener("error", onError);
          if (ok) resolve();
          else reject(err || new Error("视频首帧读取失败"));
        };
        const onLoaded = () => done(true);
        const onError = () => done(false);
        timer = window.setTimeout(() => done(false, new Error("视频加载超时")), 6000);
        v.addEventListener("loadeddata", onLoaded);
        v.addEventListener("error", onError);
      });
      const targetTime =
        trimStart > 0.05 ? trimStart : Math.min(duration || 0, 0.05);
      await seek(v, targetTime);
      const vw = v.videoWidth || videoDim.w;
      const vh = v.videoHeight || videoDim.h;
      const maxEdge = 2048;
      const k = Math.min(1, maxEdge / Math.max(vw, vh));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(vw * k));
      cv.height = Math.max(1, Math.round(vh * k));
      const ctx = cv.getContext("2d");
      if (!ctx) throw new Error("画布不可用");
      ctx.drawImage(v, 0, 0, cv.width, cv.height);
      const durl = cv.toDataURL("image/jpeg", 0.92);
      await commitBgPhotoDataUrl(durl);
      setBgFlipX(videoFlipX);
      setBgFlipY(videoFlipY);
    } catch (e) {
      reportFailure("video", "preview_frame", e);
      showToast(friendlyErr(e), "error");
    } finally {
      try {
        v.removeAttribute("src");
        v.load();
      } catch {
        /* 忽略 */
      }
      setBusy("");
    }
  };

  const onPickBgFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    void (async () => {
      // 底图只要静态图片：手机文件管理器可能无视 accept，按文件头再挡一次
      const head = new Uint8Array(await f.slice(0, 32).arrayBuffer());
      if (sniffMediaKind(head) !== "photo") {
        showToast("底图只能选照片（JPG、PNG、WebP）", "error");
        return;
      }
      await saveBgPhoto(f);
    })();
  };

  const videoBox = useMemo(() => {
    if (!videoDim) return { left: 0, top: 0, width: 100, height: 100 };
    const rw = slotConfig ? slotConfig.window.w : cw;
    const rh = slotConfig ? slotConfig.window.h : ch;
    const cover = Math.max(rw / videoDim.w, rh / videoDim.h) * zoom;
    const dw = videoDim.w * cover;
    const dh = videoDim.h * cover;
    const maxX = Math.max(1, (dw - rw) / 2);
    const maxY = Math.max(1, (dh - rh) / 2);
    const dx = (rw - dw) / 2 + panX * maxX;
    const dy = (rh - dh) / 2 + panY * maxY;
    return {
      left: (dx / rw) * 100,
      top: (dy / rh) * 100,
      width: (dw / rw) * 100,
      height: (dh / rh) * 100,
    };
  }, [videoDim, cw, ch, slotConfig, zoom, panX, panY]);

  /** 预览框：按画布比例等比，最大 168×210（与表盘编辑页同一个 frameSizeFor） */
  const previewHeight = usePreviewHeight(210, slotConfig ? 432 : 380);
  const [showTrimHint, setShowTrimHint] = useState(() => {
    try { return localStorage.getItem("pf.trim.learned") !== "1"; }
    catch { return true; }
  });
  const dismissTrimHint = () => {
    if (!showTrimHint) return;
    setShowTrimHint(false);
    try { localStorage.setItem("pf.trim.learned", "1"); } catch { /* 本次会话内生效 */ }
  };
  const previewFrame = useMemo(() => {
    const radius = (() => {
      switch (`${cw}x${ch}`) {
        case "212x520":
          return 104;
        case "192x490":
          return 280;
        case "336x480":
          return 45;
        case "432x514":
          return 104;
        default:
          return Math.round(Math.min(cw, ch) * 0.13);
      }
    })();
    const info: ScreenInfo = {
      width: cw,
      height: ch,
      radius,
      shape: cw === ch ? "circle" : "square",
    };
    return frameSizeFor(info, 168, previewHeight);
  }, [cw, ch, previewHeight]);

  /** 轨道视野：缩放后只显示 [viewStartSafe, viewEndSafe] 这一段 */
  const viewSpan = duration > 0 ? duration / tlZoom : 1;
  const maxViewStart = Math.max(0, duration - viewSpan);
  const viewStartSafe = Math.max(0, Math.min(maxViewStart, viewStart));
  const viewEndSafe = viewStartSafe + viewSpan;
  const timeToPct = (t: number) =>
    duration > 0 && viewSpan > 0 ? ((t - viewStartSafe) / viewSpan) * 100 : 0;
  const startPct = timeToPct(trimStart);
  const endPct = timeToPct(trimEnd);
  const playPct = timeToPct(playhead);

  /**
   * 进度条 → 预览：立刻 seek 一次，之后每 60ms 追一次最新值。
   * 不能用「防抖」：连续拖动时防抖会一直重置，手指不停就一直不画。
   * 拖动期间忽略 timeupdate，否则解码器回传的旧时间会把白点拽回去。
   */
  const scrubTo = (t: number) => {
    const next = Math.max(0, Math.min(duration > 0 ? duration : t, t));
    if (isGif) {
      setPlaying(false);
      setPlayhead(next);
      drawGifAt(next);
      return;
    }
    // 拖进度条时先停下播放：一边播一边 seek 会互相抢位置
    const v = videoRef.current;
    if (v && !v.paused) {
      v.pause();
      setPlaying(false);
    }
    setPlayhead(next);
    scrubTargetRef.current = next;
    scrubbingRef.current = true;
    if (scrubEndTimerRef.current) window.clearTimeout(scrubEndTimerRef.current);
    scrubEndTimerRef.current = window.setTimeout(() => {
      scrubbingRef.current = false;
    }, 260);
    if (seekTimerRef.current !== undefined) return;
    if (v) {
      try {
        v.currentTime = next;
      } catch {
        /* 忽略 */
      }
    }
    seekTimerRef.current = window.setTimeout(() => {
      seekTimerRef.current = undefined;
      const target = scrubTargetRef.current;
      const vv = videoRef.current;
      if (target === null || !vv) return;
      try {
        vv.currentTime = target;
      } catch {
        /* 忽略 */
      }
      scrubTargetRef.current = null;
    }, 60);
  };

  const timeAtX = (clientX: number) => {
    const el = trimTrackRef.current;
    if (!el || duration <= 0) return 0;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return 0;
    const k = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return viewStartSafe + k * viewSpan;
  };

  /** 轨道把手：窗口最长 5 秒、最短 0.3 秒，拖一端时另一端当锚 */
  const applyTrim = (which: "start" | "end", clientX: number) => {
    if (duration <= 0) return;
    const rect = trimTrackRef.current?.getBoundingClientRect();
    const nearLeft = rect ? clientX - rect.left < 12 : false;
    const nearRight = rect ? rect.right - clientX < 12 : false;
    const t = timeAtX(clientX);
    if (which === "start") {
      const next = Math.max(0, Math.max(trimEnd - 5, Math.min(t, trimEnd - 0.3)));
      if (next !== trimStart) setDraftDirty(true);
      setTrimStart(next);
      // 播放头只跟进度条走：拖把手/拖选区都不碰它
      // 拖出边缘时视野跟过去（贴着边缘继续拖 = 自动平移）
      if (next < viewStartSafe) setViewStart(Math.max(0, next));
      else if (nearLeft && viewStartSafe > 0) {
        setViewStart(Math.max(0, viewStartSafe - viewSpan * 0.1));
      } else if (nearRight) {
        setViewStart(Math.min(maxViewStart, viewStartSafe + viewSpan * 0.1));
      }
      return;
    }
    const next = Math.min(duration, Math.min(trimStart + 5, Math.max(t, trimStart + 0.3)));
    if (next !== trimEnd) setDraftDirty(true);
    setTrimEnd(next);
    // 拖出边缘时视野跟过去
    if (next > viewEndSafe) setViewStart(Math.min(maxViewStart, next - viewSpan));
    else if (nearRight && viewStartSafe < maxViewStart) {
      setViewStart(Math.min(maxViewStart, viewStartSafe + viewSpan * 0.1));
    } else if (nearLeft) {
      setViewStart(Math.max(0, viewStartSafe - viewSpan * 0.1));
    }
  };

  const trackWidth = () =>
    trimTrackRef.current?.getBoundingClientRect().width || 1;

  /** 轨道空白处：单指平移（放大后）/ 单指拖整个选择框；两指捏合缩放 */
  const onTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!videoDim || duration <= 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 老内核 */
    }
    tlPointersRef.current.set(e.pointerId, { x: e.clientX });
    if (tlPointersRef.current.size === 2) {
      const xs = [...tlPointersRef.current.values()].map((p) => p.x);
      const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
      tlGestureRef.current = {
        kind: "pinch",
        startDist: Math.max(1, Math.abs(xs[0] - xs[1])),
        startZoom: tlZoom,
        anchorTime: timeAtX(mid),
        startView: viewStartSafe,
      };
      return;
    }
    if (tlPointersRef.current.size !== 1) return;
    const t = timeAtX(e.clientX);
    if (t >= trimStart && t <= trimEnd) {
      tlGestureRef.current = {
        kind: "move",
        startX: e.clientX,
        startTrim: trimStart,
        clip: clipLen,
      };
    } else if (tlZoom > 1.01) {
      tlGestureRef.current = { kind: "pan", startX: e.clientX, startView: viewStartSafe };
    } else {
      tlGestureRef.current = null;
    }
  };

  const onTrackMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!tlPointersRef.current.has(e.pointerId)) return;
    tlPointersRef.current.set(e.pointerId, { x: e.clientX });
    const g = tlGestureRef.current;
    if (!g || duration <= 0) return;
    if (g.kind === "pinch") {
      if (tlPointersRef.current.size < 2) return;
      const xs = [...tlPointersRef.current.values()]
        .map((p) => p.x)
        .sort((a, b) => a - b);
      const dist = Math.max(1, xs[xs.length - 1] - xs[0]);
      const z = Math.max(1, Math.min(12, g.startZoom * (dist / g.startDist)));
      const baseSpan = duration / g.startZoom;
      const ratio = Math.max(
        0,
        Math.min(1, (g.anchorTime - g.startView) / Math.max(0.001, baseSpan))
      );
      const span = duration / z;
      let ns = g.anchorTime - ratio * span;
      // 缩放后选区完全不在视野里时，把视野拉回选区（别让用户找不到蓝块）
      if (trimEnd < ns) ns = trimStart;
      else if (trimStart > ns + span) ns = trimEnd - span;
      setTlZoom(z);
      setViewStart(Math.max(0, Math.min(Math.max(0, duration - span), ns)));
      return;
    }
    if (g.kind === "pan") {
      const dt = ((e.clientX - g.startX) / trackWidth()) * viewSpan;
      setViewStart(Math.max(0, Math.min(maxViewStart, g.startView - dt)));
      return;
    }
    const dt = ((e.clientX - g.startX) / trackWidth()) * viewSpan;
    const ns = Math.max(0, Math.min(duration - g.clip, g.startTrim + dt));
    if (ns !== trimStart) setDraftDirty(true);
    setTrimStart(ns);
    setTrimEnd(ns + g.clip);
    if (ns < viewStartSafe) setViewStart(Math.max(0, ns));
    else if (ns + g.clip > viewStartSafe + viewSpan) {
      setViewStart(Math.min(maxViewStart, ns + g.clip - viewSpan));
    }
  };

  const onTrackUp = (e: React.PointerEvent<HTMLDivElement>) => {
    tlPointersRef.current.delete(e.pointerId);
    if (tlPointersRef.current.size === 0) tlGestureRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 已经释放 */
    }
  };

  // 换视频就清空缩略图与缓存（时间是 key，不能跨视频复用，也不能露出上一个视频的帧）
  useEffect(() => {
    thumbCacheRef.current.clear();
    setTiles([]);
  }, [videoUrl]);

  // 轨道序列帧：按当前视野生成，放大后换成更密的帧（不是把旧图拉大）
  useEffect(() => {
    if (isGif) {
      const decoded = gifDecodedRef.current;
      if (!decoded || duration <= 0) {
        setTiles([]);
        return;
      }
      const span = viewSpan;
      const start = viewStartSafe;
      setTiles(
        Array.from({ length: THUMB_TILES }, (_, i) => {
          const t = Math.min(
            Math.max(0, duration - 0.03),
            start + ((i + 0.5) * span) / THUMB_TILES
          );
          const f = frameAt(decoded, t);
          const cv = document.createElement("canvas");
          cv.width = 48;
          cv.height = 48;
          const ctx = cv.getContext("2d");
          if (ctx) {
            const cover = Math.max(48 / decoded.width, 48 / decoded.height);
            const dw = decoded.width * cover;
            const dh = decoded.height * cover;
            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, 48, 48);
            ctx.drawImage(f.canvas, (48 - dw) / 2, (48 - dh) / 2, dw, dh);
          }
          return {
            key: `g${i}-${Math.round(t * 10)}`,
            src: cv.toDataURL("image/jpeg", 0.8),
          };
        })
      );
      return;
    }
    if (!videoUrl || duration <= 0) {
      setTiles([]);
      return;
    }
    const span = viewSpan;
    const start = viewStartSafe;
    const keyOf = (t: number) => (Math.round(t * 10) / 10).toFixed(1);
    const times = Array.from({ length: THUMB_TILES }, (_, i) =>
      Math.min(Math.max(0, duration - 0.03), start + ((i + 0.5) * span) / THUMB_TILES)
    );
    setTiles((prev) =>
      times.map((t, i) => {
        const k = keyOf(t);
        return { key: k, src: thumbCacheRef.current.get(k) ?? prev[i]?.src ?? null };
      })
    );
    const missing: Array<{ t: number; k: string }> = [];
    const seen = new Set<string>();
    times.forEach((t) => {
      const k = keyOf(t);
      if (seen.has(k) || thumbCacheRef.current.has(k)) return;
      seen.add(k);
      missing.push({ t, k });
    });
    if (!missing.length) return;

    let alive = true;
    const timer = window.setTimeout(async () => {
      if (!alive) return;
      let tv = thumbVideoRef.current;
      const needReload = !tv || thumbVideoUrlRef.current !== videoUrl;
      if (!tv) {
        tv = document.createElement("video");
        tv.muted = true;
        tv.playsInline = true;
        tv.preload = "auto";
        tv.style.position = "fixed";
        tv.style.left = "-9999px";
        tv.style.width = "1px";
        tv.style.height = "1px";
        tv.style.opacity = "0";
        document.body.appendChild(tv);
        thumbVideoRef.current = tv;
      }
      if (needReload) {
        thumbVideoUrlRef.current = videoUrl;
        tv.src = videoUrl;
        await new Promise<void>((resolve) => {
          let done = false;
          const ok = () => {
            if (done) return;
            done = true;
            resolve();
          };
          tv!.addEventListener("loadeddata", ok, { once: true });
          tv!.addEventListener("error", ok, { once: true });
          window.setTimeout(ok, 2000);
        });
      }
      for (const m of missing) {
        if (!alive) break;
        if (thumbCacheRef.current.has(m.k)) continue;
        await seek(tv, m.t);
        if (!alive) break;
        const src = captureThumb(tv);
        if (!src) continue;
        const cache = thumbCacheRef.current;
        cache.set(m.k, src);
        // 缓存别无限长：超过 400 帧就丢最旧的
        if (cache.size > 400) {
          const first = cache.keys().next().value;
          if (first !== undefined) cache.delete(first);
        }
        setTiles((prev) => prev.map((tile) => (tile.key === m.k ? { ...tile, src } : tile)));
      }
    }, 180);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [isGif, gifToken, videoUrl, duration, viewStartSafe, viewSpan]);

  const onTrimDown =
    (which: "start" | "end") => (e: React.PointerEvent<HTMLDivElement>) => {
      if (!videoDim) return;
      e.stopPropagation();
      trimDragRef.current = which;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* 老内核拿不到 capture 也能靠后续 move 事件 */
      }
      applyTrim(which, e.clientX);
    };

  const onTrimMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!trimDragRef.current) return;
    e.stopPropagation();
    applyTrim(trimDragRef.current, e.clientX);
  };

  const onTrimUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!trimDragRef.current) return;
    e.stopPropagation();
    trimDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 已经释放 */
    }
  };

  const onCropDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 组件模式：画布交给槽位热区，禁止拖动视频/底图
    if (slotEditOpen) return;
    // 点播放/选视频按钮不算拖拽，否则 pointer capture 会把 click 吞掉
    if ((e.target as HTMLElement).closest("button")) return;
    const useBg = slotConfig && dragTarget === "bg" && bgMode === "photo" && !!bgPhotoUrl;
    if (!useBg && !videoDim) {
      if (slotConfig && !bgReady) {
        bgCardRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
      }
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (useBg) {
      dragRef.current = { x: e.clientX, y: e.clientY, px: bgDx, py: bgDy, target: "bg" };
    } else {
      dragRef.current = { x: e.clientX, y: e.clientY, px: panX, py: panY, target: "video" };
    }
  };

  const onCropMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const box = cropRef.current;
    if (!d || !box) return;
    const rect = box.getBoundingClientRect();
    if (d.target === "bg") {
      const kX = cw / Math.max(1, rect.width);
      const kY = ch / Math.max(1, rect.height);
      bgLiveDragRef.current = {
        dx: d.px + (e.clientX - d.x) * kX,
        dy: d.py + (e.clientY - d.y) * kY,
      };
      drawBgPreview();
      return;
    }
    if (!videoDim) return;
    const rw = slotConfig ? slotConfig.window.w : cw;
    const rh = slotConfig ? slotConfig.window.h : ch;
    const rot = slotConfig ? slotConfig.window.rot || 0 : 0;
    const cover = Math.max(rw / videoDim.w, rh / videoDim.h) * zoom;
    const dw = videoDim.w * cover;
    const dh = videoDim.h * cover;
    const maxX = Math.max(1, (dw - rw) / 2);
    const maxY = Math.max(1, (dh - rh) / 2);
    const rawX = ((e.clientX - d.x) / Math.max(1, rect.width)) * cw;
    const rawY = ((e.clientY - d.y) / Math.max(1, rect.height)) * ch;
    const delta = rot ? rotateVec(rawX, rawY, -rot) : { x: rawX, y: rawY };
    const nx = Math.max(-1, Math.min(1, d.px + delta.x / maxX));
    const ny = Math.max(-1, Math.min(1, d.py + delta.y / maxY));
    setPanX(nx);
    setPanY(ny);
  };

  const onCropUp = () => {
    if (bgLiveDragRef.current) {
      const live = bgLiveDragRef.current;
      bgLiveDragRef.current = null;
      setBgDx(live.dx);
      setBgDy(live.dy);
    }
    dragRef.current = null;
  };

  /** 播放 / 暂停：播放头在选区里就从这里接着播，拖到选区外则从头播 */
  const togglePlay = () => {
    if (!videoReady) return;
    if (isGif) {
      if (playing) {
        setPlaying(false);
        return;
      }
      const from =
        playhead > trimStart + 0.01 && playhead < trimEnd - 0.05
          ? playhead
          : trimStart;
      setPlayhead(from);
      setPlaying(true);
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (seekTimerRef.current) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = undefined;
    }
    if (scrubEndTimerRef.current) {
      window.clearTimeout(scrubEndTimerRef.current);
      scrubEndTimerRef.current = undefined;
    }
    scrubbingRef.current = false;
    if (playing) {
      v.pause();
      setPlaying(false);
      return;
    }
    const from =
      playhead > trimStart + 0.01 && playhead < trimEnd - 0.05
        ? playhead
        : trimStart;
    setPlayhead(from);
    try {
      v.currentTime = from;
    } catch {
      /* 忽略 */
    }
    void v.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    // 拖进度条时以白点为准：解码器回传的旧时间会把白点拽回去
    if (!scrubbingRef.current) setPlayhead(v.currentTime);
    if (playing && v.currentTime >= trimEnd - 0.01) {
      v.pause();
      setPlaying(false);
    }
  };

  // ---------------------------------------------------------------- 生成任务

  const composeProjectPreview = async (frameB64?: string): Promise<string | undefined> => {
    const sprite = document.createElement("canvas");
    sprite.width = frameW;
    sprite.height = frameH;
    const spriteCtx = sprite.getContext("2d");
    if (!spriteCtx) return;
    try {
      if (frameB64) {
        spriteCtx.drawImage(await previewImage("data:image/png;base64," + frameB64), 0, 0);
      } else {
        const gif = gifDecodedRef.current;
        const video = videoRef.current;
        const src = isGif && gif ? frameAt(gif, trimStart).canvas : video;
        if (!src || !videoDim) return;
        const draw = () => drawCropped(spriteCtx, src, videoDim.w, videoDim.h, frameW, frameH,
          zoom, panX, panY, slotConfig ? { win: slotConfig.window, box: slotConfig.sprite_box } : undefined,
          videoFlipX, videoFlipY);
        if (src === video && video) {
          if (video.readyState < 2) return;
          const at = video.currentTime;
          const playing = !video.paused;
          video.pause();
          try {
            if (Math.abs(at - trimStart) > 0.03) await seek(video, trimStart);
            draw();
          } finally {
            if (Math.abs(video.currentTime - at) > 0.03) video.currentTime = at;
            if (playing) void video.play().catch(() => {});
          }
        } else {
          draw();
        }
      }

      const frame = frameColor && style?.id && invoke
        ? invoke("video_frame_asset", { styleId: style.id, color: frameColor })
          .then((asset) => previewImage("data:image/png;base64," + (asset as { b64: string }).b64))
        : Promise.resolve(null);
      const missingLayer = (error: unknown) => {
        reportFailure("video", "preview_layer", error);
        return null;
      };
      const [frameImage, layers] = await Promise.all([
        frame.catch(missingLayer), Promise.all(slotOverlayUrls.map(url => previewImage(url).catch(missingLayer))),
      ]);
      const overlays = layers.filter((img): img is HTMLImageElement => !!img);
      const frameBehindWindow =
        !!slotConfig &&
        !slotConfig.window.rot &&
        (activeTemplate?.id === "vtI6IRCEKMKQBZ" ||
          /零\s*UI/i.test(activeTemplate?.name || project?.template_name || ""));
      if (frameImage && !frameBehindWindow) overlays.unshift(frameImage);
      if (slotConfig) drawBgPreview();
      return composeVideoThumbnail(
        cw,
        ch,
        sprite,
        slotConfig?.sprite_box,
        overlays,
        slotConfig ? bgCanvasRef.current : null,
        bgFill,
        frameBehindWindow ? frameImage : null,
      );
    } catch (err) {
      reportFailure("video", "preview", err);
      console.warn("[video] 合成作品预览失败", err);
    }
  };

  const backgroundParams = () => bgMode === "solid"
  ? { fill: bgFill }
  : {
      scale: bgScale,
      rotation: bgRot,
      darken: bgDarken,
      blur: bgBlur,
      flipX: bgFlipX,
      flipY: bgFlipY,
      dx: bgDx,
      dy: bgDy,
    };

  const generate = async () => {
    const inv = invoke;
    if (!inv) return;
    const v = videoRef.current;
    const gifDecoded = isGif ? gifDecodedRef.current : null;
    if ((isGif ? !gifDecoded : !v) || !projectId || !style || !videoReady) {
      showToast(
        isGif ? "动图还没读取完，请等预览出现后再试" : "视频还没加载完，请等预览出现后再试",
        "error"
      );
      return;
    }
    if (!(count >= 1 && count <= 300)) {
      showToast("帧数需在 1~300", "error");
      return;
    }
    if (fpsTooHigh) {
      showToast("帧率超过 60，请减少帧数或拉长片段", "error");
      return;
    }
    if (fpsTooLow) {
      showToast("帧数太少（每秒至少 1 帧），请增加帧数或缩短片段", "error");
      return;
    }
    if (durationBad) {
      showToast("播放时长不能超过 5 秒", "error");
      return;
    }
    if (slotConfig && !bgReady) {
      showToast("请先在「底部背景」选择照片或纯色", "error");
      return;
    }
    // 试做止于本地草稿，未确认授权时不创建提交轮次，也不抽帧、上传。
    let target = activeTemplate;
    if (!target) {
      const list = await loadTemplates();
      target = list?.find(t => t.styles.some(s => s.id === style.id)) ?? null;
      if (!target) {
        showToast(list ? "当前样式暂不可用，请更换模板" : "暂时无法核对模板权限，请稍后重试", "error");
        return;
      }
    }
    if (!target.unlocked) {
      await saveDraft(true);
      return;
    }
    setBusy(slotConfig ? "正在合成底层背景…" : "正在抽帧…");
    setProgress(0);
    setKeepScreenOn(true);
    setInstallBackLock(true);
    if (seekTimerRef.current) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = undefined;
    }
    try {
      const picks = snapshotSlotPicks();
      const snapshot = {
        frame_count: count,
        fps,
        mode,
        template_id: activeTemplate?.id || template?.id || project?.template_id || "",
        template_name: activeTemplate?.name || template?.name || project?.template_name || "",
        style_id: style.id,
        style_name: style.name,
        device_type: style.device_type,
        canvas_w: cw,
        canvas_h: ch,
        max_bin: style.max_bin,
        preview_url: style.preview_url || project?.preview_url || "",
        trim_start: trimStart,
        trim_end: trimEnd,
        zoom,
        pan_x: panX,
        pan_y: panY,
        flip_x: videoFlipX,
        flip_y: videoFlipY,
        frame_color: frameColor || "",
        frame_colors: frameColors,
        slot_picks: picks,
        sprite_w: frameW,
        sprite_h: frameH,
        has_slot: !!slotConfig,
        slot_config: slotConfig,
        bg_mode: bgMode,
        bg_fill: bgFill,
        bg_scale: bgScale,
        bg_rot: bgRot,
        bg_dx: bgDx,
        bg_dy: bgDy,
        bg_blur: bgBlur,
        bg_darken: bgDarken,
        bg_flip_x: bgFlipX,
        bg_flip_y: bgFlipY,
      };
      const submission = (await inv("video_job_prepare", { projectId, snapshot })) as {
        request_id: string;
        ready: boolean;
      };
      const requestId = submission.request_id;
      let editorPreviewB64: string | undefined;
      if (!submission.ready) {
        if (slotConfig) {
          const bgParams = backgroundParams();
          await inv("video_compose_bg", {
            projectId,
            requestId,
            canvasW: cw,
            canvasH: ch,
            photoB64: null,
            paramsJson: JSON.stringify(bgParams),
          });
          setBusy("正在抽帧…");
        }
        await inv("video_frame_reset", { projectId, requestId });
        const total = count;
        let sent = 0;
        let firstFrame: string | undefined;
        let pending: string[] = [];
        const flush = async () => {
          if (!pending.length) return;
          const batch = pending;
          pending = [];
          firstFrame ??= batch[0];
          await inv("video_frame_put", { projectId, requestId, startIndex: sent, framesB64: batch });
          sent += batch.length;
        };
        const writeFrame = async (b64: string) => {
          pending.push(b64);
          if (pending.length >= 6) await flush();
        };
        if (gifDecoded) {
          // 动图不走 <video>：直接从解码帧按目标时间点现场渲染 PNG
          const canvas = document.createElement("canvas");
          canvas.width = frameW;
          canvas.height = frameH;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("画布不可用");
          const gifSlotClip = slotConfig
            ? { win: slotConfig.window, box: slotConfig.sprite_box }
            : undefined;
          for (let i = 0; i < total; i += 1) {
            const t = trimStart + (i * clipLen) / total;
            const f = frameAt(gifDecoded, t);
            drawCropped(
              ctx,
              f.canvas,
              gifDecoded.width,
              gifDecoded.height,
              frameW,
              frameH,
              zoom,
              panX,
              panY,
              gifSlotClip,
              videoFlipX,
              videoFlipY
            );
            const durl = canvas.toDataURL("image/png");
            await writeFrame(durl.slice(durl.indexOf(",") + 1));
            setProgress(Math.round(((i + 1) / total) * 100));
            // 每渲染几帧让出一次主线程，进度条才不会卡住
            if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
          }
        } else {
          await captureByPlaying(
            v as HTMLVideoElement,
            frameW,
            frameH,
            total,
            trimStart,
            clipLen,
            zoom,
            panX,
            panY,
            writeFrame,
            (n) => setProgress(Math.round((n / total) * 100)),
            slotConfig ? { win: slotConfig.window, box: slotConfig.sprite_box } : undefined,
            videoFlipX,
            videoFlipY
          );
        }
        await flush();
        editorPreviewB64 = await composeProjectPreview(firstFrame);
      }
      setBusy("正在上传帧包…");
      const result = (await inv("video_job_create", {
        projectId, requestId, editorPreviewB64: editorPreviewB64 ?? null,
      })) as { job: VideoJobStatus };
      setJob(result.job);
      draftCreatedRef.current = false;
      setDraftDirty(false);
      enterJob();
      showToast("已提交，制作期间可以退出 App");
    } catch (e) {
      reportFailure("video", "generate", e);
      showToast(friendlyErr(e), "error");
    } finally {
      setKeepScreenOn(false);
      setInstallBackLock(false);
      setBusy("");
      setProgress(0);
    }
  };

  const resumeSubmission = async (p: Project) => {
    if (!invoke || busy) return;
    setBusy("正在确认上次提交…");
    setKeepScreenOn(true);
    setInstallBackLock(true);
    try {
      const { job } = (await invoke("video_job_create", {
        projectId: p.id, requestId: null, editorPreviewB64: null,
      })) as { job: VideoJobStatus };
      setProjectId(p.id);
      setJob(job);
      enterJob();
      showToast("制作任务已确认");
    } catch (error) {
      reportFailure("video", "resume", error);
      showToast(friendlyErr(error), "error");
    } finally {
      setKeepScreenOn(false);
      setInstallBackLock(false);
      setBusy("");
    }
  };

  /** 生成按钮的双通道触发：click + pointerup。
   *  部分安卓 WebView 在滚动容器/手势区里会把合成 click 吞掉，pointerup 仍然会到。 */
  const triggerGenerate = () => {
    const now = Date.now();
    if (busy || loadingTemplates || now - genLockRef.current < 900) return;
    genLockRef.current = now;
    void generate();
  };
  const onGenDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    genDownRef.current = { x: e.clientX, y: e.clientY };
  };
  const onGenUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = genDownRef.current;
    genDownRef.current = null;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 16) return;
    triggerGenerate();
  };

  // ---------------------------------------------------------------- 安装/清理

  /**
   * 安装成功后把手动挑过的组件样式同步到表盘。
   * 全程兜底：任何失败都只提示手动切换，绝不影响已经成功的安装结果。
   */
  const syncVideoSlots = async (addr: string, target: Project, afterInstall = true) => {
    const picks = target.job_slot_picks ?? target.slot_picks;
    if (!invoke || !picks?.length || syncingSlotsRef.current) return;
    syncingSlotsRef.current = true;
    try {
      const res = (await invoke("watchface_sync_slots", {
        addr,
        slotPicks: picks,
        videoProjectId: target.id,
        videoJobId: target.job_id ?? null,
        faceId: null,
      })) as { synced?: boolean; verified?: boolean; reason?: string } | null;
      if (res?.synced) {
        setRetrySlotSync(null);
        if (!res.verified) showToast("手表已接收组件设置，暂未返回结果", "info");
        else if (!afterInstall) showToast("组件已同步");
        return;
      }
      console.warn("[video] 组件同步结果", res?.reason);
    } catch (e) {
      reportFailure("video", "sync_slots", e);
      console.error("[video] 组件同步失败", e);
    } finally {
      syncingSlotsRef.current = false;
    }
    setRetrySlotSync(target.id);
    showToast(afterInstall ? "表盘已安装，组件未同步，可在作品详情重试" : "组件未同步，请重连手表后再试", "error");
  };

  const installBin = async (pid: string, expectedJob?: string, recoverPrevious = false) => {
    const inv = invoke;
    if (!inv) return;
    if (!deviceConnected || !deviceAddr) {
      showToast("请先连接手表再安装", "error");
      return;
    }
    if (!hasDeviceScreen || !deviceScreen) {
      showToast(unsupportedDeviceMessage, "error");
      return;
    }
    const items = await loadProjects();
    if (!items) return;
    const target = items.find((x) => x.id === pid);
    if (!target || (!recoverPrevious && (!target.has_bin || (expectedJob && target.job_id !== expectedJob)))) {
      showToast("当前成品还没准备好，请等待下载完成或重新生成", "error");
      return;
    }
    const jobWidth = target.job_canvas_w ?? target.canvas_w;
    const jobHeight = target.job_canvas_h ?? target.canvas_h;
    if (!recoverPrevious && jobWidth && jobHeight && (jobWidth !== deviceScreen[0] || jobHeight !== deviceScreen[1])) {
      showToast("该作品不适配当前设备尺寸", "error");
      return;
    }

    const run = async (onInstall?: (step: "install_video") => void) => {
      ensureCurrentScreen();
      onInstall?.("install_video");
      try {
        await inv("video_project_install", {
          addr: deviceAddr, projectId: pid, jobId: target.job_id ?? null, recoverPrevious,
        });
      } finally {
        setPollRevision((revision) => revision + 1);
        void refreshRecovery(pid, deviceAddr);
      }
      if (!recoverPrevious) await syncVideoSlots(deviceAddr, target);
    };
    const onSuccess = () => {
      onInstalled?.();
      void loadProjects();
    };
    if (onInstallTask) {
      await onInstallTask({
        name: recoverPrevious ? "恢复旧版表盘" : target.title || "视频表盘",
        kind: "watchface", run, onSuccess,
      });
      return;
    }
    setBusy("正在安装…");
    setInstallBackLock(true);
    setKeepScreenOn(true);
    try {
      await run();
      onSuccess();
    } catch (e) {
      showToast(friendlyErr(e), "error");
    } finally {
      setInstallBackLock(false);
      setKeepScreenOn(false);
      setBusy("");
    }
  };

  const clearKinds = async (pid: string, kinds: string[]) => {
    if (!invoke) return;
    setBusy("正在清理…");
    try {
      await invoke("video_project_clear", { projectId: pid, kinds });
      showToast("已清理");
    } catch (e) {
      reportFailure("video", "clear_files", e);
      showToast(friendlyErr(e), "error");
    } finally {
      const items = await loadProjects();
      const cur = items?.find((x) => x.id === pid);
      if (cur) setProject(prev => prev?.id === pid ? cur : prev);
      setBusy("");
    }
  };

  const deleteProject = async (pid: string) => {
    if (!invoke) return;
    // 排队中/制作中禁止删除：服务端也拒，但先在本机拦住，避免出现「本地删了、服务器还在做」的孤儿成品
    const target = projects.find((x) => x.id === pid) || project;
    if (target && ["queued", "running"].includes(target.job_status || "")) {
      setConfirmDelete(false);
      showToast("任务还在制作中，暂时不能删除", "error");
      return;
    }
    const action = beginProjectAction("project", pid, "正在删除…");
    if (!action) return;
    try {
      await invoke("video_project_delete", { projectId: pid });
      void loadProjects();
      if (!action.current()) return;
      setConfirmDelete(false);
      showToast("项目已删除");
      backFromScreen();
    } catch (e) {
      if (!action.current()) return;
      reportFailure("video", "delete", e);
      showToast(friendlyErr(e), "error");
    } finally {
      action.finish();
    }
  };

  /** 批量管理：完全删除所选项目（进行中的任务已在勾选时排除） */
  const batchDeleteAll = async () => {
    if (!invoke) return;
    setBatchDeleteAsk(false);
    setBusy("正在删除…");
    try {
      const targets = projects
        .filter(
          (p) => selectedIds.includes(p.id) && !["queued", "running"].includes(p.job_status || "")
        )
        .map((p) => p.id);
      const deleted = new Set<string>();
      const failed: { id: string; message: string }[] = [];
      for (const pid of targets) {
        try {
          await invoke("video_project_delete", { projectId: pid });
          deleted.add(pid);
        } catch (e) {
          reportFailure("video", "delete", e);
          failed.push({ id: pid, message: friendlyErr(e) });
        }
      }
      if (project?.id && deleted.has(project.id)) setProject(null);
      setManageMode(failed.length > 0);
      setSelectedIds(failed.map(item => item.id));
      await loadProjects();
      if (failed.length) {
        showToast(`已删除 ${deleted.size} 个，${failed.length} 个待重试。 ${failed[0].message}`, "error");
      } else {
        showToast(`已删除 ${deleted.size} 个项目`);
      }
    } catch (e) {
      reportFailure("video", "delete", e);
      showToast(friendlyErr(e), "error");
    } finally {
      setBusy("");
    }
  };

  /** 批量管理：只清视频/帧包/底图，保留表盘文件以便安装 */
  const batchKeepBin = async () => {
    if (!invoke) return;
    setBatchDeleteAsk(false);
    setBusy("正在清理…");
    try {
      for (const pid of selectedIds) {
        await invoke("video_project_clear", {
          projectId: pid,
          kinds: ["video", "frames", "bg", "bg_photo"],
        });
      }
      setManageMode(false);
      setSelectedIds([]);
      await loadProjects();
      showToast("已清理，保留了安装包");
    } catch (e) {
      reportFailure("video", "clear_files", e);
      showToast(friendlyErr(e), "error");
      await loadProjects(true);
    } finally {
      setBusy("");
    }
  };

  /** 保存当前草稿的参数和预览。 */
  const saveDraft = async (showResult = false): Promise<boolean> => {
    const inv = invoke;
    if (!inv || !projectId) {
      showToast("还没有可保存的素材", "error");
      return false;
    }
    setBusy("正在保存作品…");
    try {
      // 试做没有云任务的背景留档。保存同一份合成底图供作品详情播放。
      if (slotConfig && bgReady && !project?.job_id && !project?.has_bin) {
        await inv("video_compose_bg", {
          projectId, requestId: null, canvasW: cw, canvasH: ch,
          photoB64: null, paramsJson: JSON.stringify(backgroundParams()),
        })
      }
      const preview = await composeProjectPreview();
      const changed = !!(draftDirty && (project?.job_id || project?.has_bin)) || !!project?.draft_changed;
      await inv("video_project_update_meta", {
        projectId,
        patchJson: JSON.stringify({
          editor_preview_b64: preview ?? (draftDirty ? null : undefined),
          draft_changed: changed,
          title: project?.title || videoName || "我的视频表盘",
          source_kind: sourceKind,
          template_id: activeTemplate?.id || template?.id || project?.template_id || "",
          template_name: activeTemplate?.name || template?.name || project?.template_name || "",
          style_id: style?.id || project?.style_id || "",
          style_name: style?.name || project?.style_name || "",
          device_type: style?.device_type || project?.device_type || "",
          canvas_w: cw,
          canvas_h: ch,
          max_bin: style?.max_bin,
          preview_url: style?.preview_url || project?.preview_url || "",
          frame_count: count,
          fps: clipLen > 0 ? count / clipLen : 0,
          mode,
          trim_start: trimStart,
          trim_end: trimEnd,
          zoom,
          pan_x: panX,
          pan_y: panY,
          flip_x: videoFlipX,
          flip_y: videoFlipY,
          frame_color: frameColor || "",
          frame_colors: frameColors,
          slot_picks: snapshotSlotPicks(),
          sprite_w: frameW,
          sprite_h: frameH,
          has_slot: !!slotConfig,
          slot_config: slotConfig,
          bg_mode: bgMode,
          bg_fill: bgFill,
          bg_scale: bgScale,
          bg_rot: bgRot,
          bg_dx: bgDx,
          bg_dy: bgDy,
          bg_blur: bgBlur,
          bg_darken: bgDarken,
          bg_flip_x: bgFlipX,
          bg_flip_y: bgFlipY,
        }),
      });
      draftCreatedRef.current = false;
      setDraftDirty(false);
      if (showResult) {
        const saved = (await loadProjects())?.find(item => item.id === projectId);
        if (!saved) throw new Error("作品已保存，请从我的作品重新打开");
        setProject(saved);
        if (screensRef.current[screensRef.current.length - 2] === "project") backFromScreen();
        else replaceScreen("project");
      } else {
        showToast("已保存到我的作品");
        void loadProjects();
      }
      return true;
    } catch (e) {
      reportFailure("video", "save_draft", e);
      showToast(friendlyErr(e), "error");
      return false;
    } finally {
      setBusy("");
    }
  };

  /** 删除本次未保存的草稿 */
  const discardDraft = async () => {
    const inv = invoke;
    if (!inv || !draftCreatedRef.current || !projectId) return;
    try {
      await inv("video_project_delete", { projectId });
    } catch {
      /* 删不掉也不拦着返回 */
    }
    draftCreatedRef.current = false;
    setDraftDirty(false);
    void loadProjects();
  };

  /** 退出弹窗：取消离开 */
  const cancelExitAsk = () => setExitAsk(false);

  /** 编辑页的返回：有未保存草稿先问；只选了底图没选素材时静默清理空草稿 */
  const requestLeaveEdit = () => {
    if (closeEditMode()) return;
    if (hasSource && draftDirty) {
      setExitAsk(true);
      return;
    }
    if (!hasSource && draftDirty && draftCreatedRef.current) {
      void discardDraft();
    }
    backFromScreen();
  };

  /** 退出弹窗：保存 / 不保存后真正返回 */
  const confirmExit = async (mode: "save" | "discard") => {
    if (finishingExit.current) return;
    finishingExit.current = true;
    setExitAsk(false);
    try {
      if (mode === "save") {
        if (!await saveDraft()) return;
      } else await discardDraft();
    } finally {
      finishingExit.current = false;
    }
    exitConfirmedRef.current = true;
    backFromScreen();
  };

  const openJob = (p: Project) => {
    if (!p.job_id) return;
    setProject(p);
    setProjectId(p.id);
    setJob({ id: p.job_id, status: p.job_status || "queued", error: p.job_error, error_code: p.job_error_code });
    enterJob();
  };

  // ---------------------------------------------------------------- 小部件

  // ---------------------------------------------------------------- 首页

  // 作品详情页：原素材（MP4 / GIF）+ 固定相框 + 双槽底图全部就绪后再整体淡入；
  // 之前一直展示干净的成品首帧，避免「相框还没来先把底图盖黑」的闪烁。
  useEffect(() => {
    setDetailMoreOpen(false);
    setDetailPlaying(true);
    setDetailVideoReady(false);
    setDetailVideoDim(null);
    setDetailFrameReady(false);
    setDetailBgReady(false);
    setDetailGifToken(0);
    detailGifRef.current = null;
    detailGifTimeRef.current = 0;
    const revoke = (ref: { current: string }) => {
      if (ref.current) {
        URL.revokeObjectURL(ref.current);
        ref.current = "";
      }
    };
    revoke(detailVideoUrlRef);
    setDetailVideoUrl("");
    revoke(detailFrameUrlRef);
    setDetailFrameUrl("");
    revoke(detailBgUrlRef);
    setDetailBgUrl("");
    setDetailLoadedFor("");

    const proj = project;
    const inv = invoke;
    if (
      !projectMounted ||
      !proj ||
      !inv ||
      !proj.has_video ||
      loadingTemplates
    ) {
      return;
    }

    const meta = proj.style_id ? styleMetaById[proj.style_id] : undefined;
    const effSlot = proj.slot_config || meta?.slot_config || null;
    if (proj.slot_picks?.length && !meta?.slots?.length) return;
    // 双槽作品拿不到槽位配置时宁可停在静态成品图，也不按单槽铺满播错模板
    if (proj.has_slot && !effSlot) return;
    setDetailLoadedFor(proj.id);

    let cancelled = false;
    const colors = meta?.frame_colors || [];
    const rawColor = proj.frame_color || "";
    // 相框接口只认色号（数字）；老作品存的名字也翻译回 i
    const effFrameColor =
      (/^\d{1,8}$/.test(rawColor) ? rawColor : "") ||
      colors.find((c) => c.name === rawColor)?.i?.toString() ||
      colors[0]?.i?.toString() ||
      "";
    const needFrame = !!(
      proj.style_id &&
      (proj.frame_color || meta?.has_frame || colors.length > 0)
    );

    const b64BlobUrl = (b64: string, type: string) => {
      const bytes = b64ToBytes(b64);
      const buf = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buf).set(bytes);
      return URL.createObjectURL(new Blob([buf], { type }));
    };
    const preload = (url: string) =>
      new Promise<boolean>((resolve) => {
        const im = new Image();
        im.onload = () => resolve(true);
        im.onerror = () => resolve(false);
        im.src = url;
      });

    (async () => {
      const tasks: Promise<void>[] = [];

      tasks.push(
        (async () => {
          try {
            const v = (await inv("video_project_get", {
              projectId: proj.id,
              kind: "video",
            })) as { data_b64?: string };
            if (cancelled || !v?.data_b64) return;
            const bytes = b64ToBytes(v.data_b64);
            if (proj.source_kind === "gif") {
              const decoded = decodeGif(bytes);
              if (cancelled) return;
              detailGifRef.current = decoded;
              detailGifTimeRef.current = proj.trim_start ?? 0;
              setDetailGifToken((n) => n + 1);
              setDetailVideoReady(true);
              return;
            }
            const buf = new ArrayBuffer(bytes.byteLength);
            new Uint8Array(buf).set(bytes);
            const name = (proj.video_name || "").toLowerCase();
            const mime = name.endsWith(".webm")
              ? "video/webm"
              : name.endsWith(".mov")
                ? "video/quicktime"
                : name.endsWith(".3gp")
                  ? "video/3gpp"
                  : "video/mp4";
            const url = URL.createObjectURL(new Blob([buf], { type: mime }));
            if (cancelled) {
              URL.revokeObjectURL(url);
              return;
            }
            detailVideoUrlRef.current = url;
            setDetailVideoUrl(url);
          } catch {
            /* 读不到原素材：保持静态成品图 */
          }
        })()
      );

      if (needFrame) {
        tasks.push(
          (async () => {
            try {
              const v = (await inv("video_frame_asset", {
                styleId: proj.style_id,
                color: effFrameColor,
              })) as { b64?: string };
              if (cancelled || !v?.b64) return;
              const url = b64BlobUrl(v.b64, "image/png");
              const ok = await preload(url);
              if (cancelled || !ok) {
                URL.revokeObjectURL(url);
                return;
              }
              detailFrameUrlRef.current = url;
              setDetailFrameUrl(url);
              setDetailFrameReady(true);
            } catch {
              /* 相框没来就继续展示静态成品图，避免播映时模板缺一层 */
            }
          })()
        );
      } else {
        setDetailFrameReady(true);
      }

      if (effSlot) {
        tasks.push(
          (async () => {
            try {
              const v = (await inv("video_project_get", {
                projectId: proj.id,
                kind: "bg",
              })) as { data_b64?: string };
              if (cancelled) return;
              if (v?.data_b64) {
                const url = b64BlobUrl(v.data_b64, "image/png");
                const ok = await preload(url);
                if (cancelled) {
                  URL.revokeObjectURL(url);
                  return;
                }
                if (ok) {
                  detailBgUrlRef.current = url;
                  setDetailBgUrl(url);
                } else {
                  // 底图解不开时退回纯色/作品底色，别把整个动态层卡在静态图
                  URL.revokeObjectURL(url);
                }
              }
              if (!cancelled) setDetailBgReady(true);
            } catch {
              // 没有 bg.enc：交给纯色 / 作品底色兜底，双槽依然能播映
              if (!cancelled) setDetailBgReady(true);
            }
          })()
        );
      } else {
        setDetailBgReady(true);
      }

      await Promise.allSettled(tasks);
    })();

    return () => {
      cancelled = true;
      revoke(detailVideoUrlRef);
      revoke(detailFrameUrlRef);
      revoke(detailBgUrlRef);
      detailGifRef.current = null;
    };
  }, [
    projectMounted,
    project?.id,
    project?.has_video,
    project?.source_kind,
    project?.style_id,
    project?.frame_color,
    project?.slot_config,
    project?.has_slot,
    project?.bg_mode,
    project?.bg_fill,
    loadingTemplates,
    styleMetaById,
  ]);

  // 详情页 GIF：按 trim 片段无缝循环；暂停时停在当前帧
  useEffect(() => {
    if (screen !== "project" || !detailGifToken || !detailLiveReady) return;
    const decoded = detailGifRef.current;
    const cv = detailGifCanvasRef.current;
    const proj = project;
    if (!decoded || !cv || !proj) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const start = proj.trim_start ?? 0;
    const end = proj.trim_end ?? 0;
    const clipEnd = end > start + 0.05 ? Math.min(end, decoded.duration) : decoded.duration;
    const clipLen = Math.max(0.05, clipEnd - start);
    const z = Math.max(1, proj.zoom ?? 1);
    const px = proj.pan_x ?? 0;
    const py = proj.pan_y ?? 0;
    const draw = (t: number) => {
      const f = frameAt(decoded, t);
      drawCropped(
        ctx,
        f.canvas,
        decoded.width,
        decoded.height,
        cv.width,
        cv.height,
        z,
        px,
        py,
        undefined,
        !!proj.flip_x,
        !!proj.flip_y
      );
    };
    if (detailGifTimeRef.current < start || detailGifTimeRef.current >= clipEnd) {
      detailGifTimeRef.current = start;
    }
    draw(detailGifTimeRef.current);
    if (suspended || !detailPlaying) return;
    let raf = 0;
    const base = detailGifTimeRef.current;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = start + ((base - start + (now - t0) / 1000) % clipLen);
      detailGifTimeRef.current = t;
      draw(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    screen,
    suspended,
    detailGifToken,
    detailLiveReady,
    detailPlaying,
    project?.id,
    project?.trim_start,
    project?.trim_end,
    project?.zoom,
    project?.pan_x,
    project?.pan_y,
    project?.flip_x,
    project?.flip_y,
  ]);

  // 详情页 MP4：合成层全部就绪后才开始播，播放状态与 <video> 元素保持一致
  useLayoutEffect(() => {
    if (screen !== "project") return;
    const v = detailVideoRef.current;
    if (!v || !detailVideoReady) return;
    if (suspended || !detailLiveReady) {
      v.pause();
      return;
    }
    if (detailPlaying) void v.play().catch(() => {});
    else v.pause();
  }, [suspended, screen, detailPlaying, detailVideoReady, detailLiveReady, detailVideoUrl]);


  const renderStudio = (page: React.ReactNode) => <StudioScreens motion={motion}>{page}</StudioScreens>;
  const templateSizes = (screen === "home" || screen === "templates")
    ? templates.flatMap(t => t.styles.map(s => [s.canvas_w, s.canvas_h] as [number, number]))
    : [];
  const preferredStyle = templates.find(t => t.id === initialTemplateId)?.styles[0];
  const availableSize = (size?: [number, number] | null) =>
    size && templateSizes.find(s => s[0] === size[0] && s[1] === size[1]);
  const selectedSize = deviceConnected ? deviceScreen : availableSize(trialSize) ||
    (preferredStyle && [preferredStyle.canvas_w, preferredStyle.canvas_h]) ||
    availableSize(deviceScreen) || availableSize([336, 480]) || templateSizes[0];

  if (screen === "home") {
    const showcaseItems = templates.flatMap(tpl => {
      const st = tpl.styles.find(s => s.canvas_w === selectedSize?.[0] && s.canvas_h === selectedSize?.[1])
        ?? (deviceConnected ? undefined : tpl.styles[0]);
      if (!st) return [];
      const matchingFaces = marketFaces.filter(f => f.videoTemplateId === tpl.id && (f.showcaseUrl || f.animationUrl));
      const face = matchingFaces.find(f => f.screen[0] === st.canvas_w && f.screen[1] === st.canvas_h)
        ?? matchingFaces[0];
      const url = navigator.onLine ? face?.showcaseUrl : undefined;
      const screen: [number, number] = (url && face?.screen) || [st.canvas_w, st.canvas_h];
      return [{ id: tpl.id, name: tpl.name, screen, tpl, st, face, url }];
    });
    const latestStatus = latestJob && videoWorkStatus(
      latestJob,
      downloadStates[latestJob.job_id ?? ""],
      seenVideoJobs[latestJob.id] !== `done:${latestJob.job_id}`,
    );
    const showShowcase = showcaseItems.length > 0 || (loadingTemplates && !templatesError);
    return renderStudio(
      <CreatorHomePage
        title="视频表盘"
        heroTitle="用视频或动图制作表盘"
        showcase={showShowcase && (
          <CreatorShowcaseCarousel
            frozen={suspended || !!busy}
            items={showcaseItems}
            loading={loadingTemplates}
            fallbackScreen={selectedSize ?? deviceScreen ?? [336, 480]}
            onSelect={({ tpl, st }) => startNew(tpl, st)}
            renderCover={({ tpl, st, face, url }, active, frozen) => {
              const fallback = st.preview_url ? new URL(st.preview_url, API_BASE).href : face?.coverUrl;
              const Cover = tpl.id === "awos" || face?.paidProductId === "p_jgrf0i51hcyt" ? AwosCover : CollectionCover;
              return url
                ? <Cover key={url} url={url} fallback={fallback || ""} forceActive={active} frozen={frozen} loop />
                : face?.animationUrl && navigator.onLine
                ? <CreatorWebpCover key={face.animationUrl} animation={face.animationUrl} poster={face.coverUrl || fallback || ""} centered={active} frozen={frozen} />
                : fallback && <img src={fallback} alt="" className="size-full object-cover" />;
            }}
          />
        )}
        trial={templates.length > 0 && templates.every(t => !t.unlocked)}
        heroIcon={<VideoCamera className="w-6 h-6" />}
        worksIcon={<FilmStrip className="w-6 h-6" />}
        worksCountLabel={homeCount ? `${homeCount} 个` : projectsError ? "读取失败" : loadingProjects ? "读取中…" : homeCount == null ? "查看作品" : "暂无作品"}
        worksBadge={
          latestStatus ? (
            <span
              aria-live="polite"
              className="flex flex-col items-end gap-0.5 whitespace-nowrap"
            >
              <span className={`pf-fs-12 font-semibold ${latestStatus.tone}`}>{latestStatus.title}</span>
              {latestStatus.detail && (
                <span className="pf-fs-11 text-[var(--pf-muted)]">{latestStatus.detail}</span>
              )}
            </span>
          ) : undefined
        }
        onBack={onBack}
        onStart={openTemplates}
        onOpenWorks={() => {
          if (!loadingProjects && homeCount === 0 && !projectsError) {
            showToast("当前暂无作品", "info");
            return;
          }
          setLoadingProjects(!!invoke);
          pushScreen("projects");
        }}
        scrollRef={homeScroll.ref}
        onScroll={homeScroll.onScroll}
        busy={busy || null}
      />
    );
  }

  // ---------------------------------------------------------------- 历史记录

  if (screen === "projects") {
    const allSelected =
      selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));
    const selectedBytes = allVisibleProjects
      .filter((p) => selectedIds.includes(p.id))
      .reduce(
        (n, p) => n + (p.video_size || 0) + (p.frames_size || 0) + (p.bin_size || 0),
        0
      );
    // 「我的作品」按当前设备列数自适应：212/192 手环 4 列，其余设备 3 列
    const mainCols = worksGridColsForCanvas(
      deviceScreen?.[0] ?? compatibleProjects[0]?.canvas_w ?? cw
    );
    const mainLayout = worksGridLayout(mainCols);

    const renderProjectCard = (p: Project, cellMaxW: number) => {
      const active = jobIsActive(p.job_status);
      const completionJob = readyVideoJob(p);
      const unreadCompletion = completionJob && seenVideoJobs[p.id] !== `done:${completionJob}`;
      const status = videoWorkStatus(
        p,
        downloadStates[p.job_id ?? ""],
        !!completionJob && (!!unreadCompletion || visibleCompletionsThisVisit.current.has(completionJob)),
      );
      const total = (p.video_size || 0) + (p.frames_size || 0) + (p.bin_size || 0);
      const thumbScreen: [number, number] = [p.canvas_w || cw, p.canvas_h || ch];
      const cardFrame = frameSizeFor(
        {
          width: thumbScreen[0],
          height: thumbScreen[1],
          radius: Math.round(Math.min(thumbScreen[0], thumbScreen[1]) * 0.13),
          shape: "square",
        },
        cellMaxW,
        Math.round(cellMaxW * 2.55)
      );
      const thumbScale = previewImageScale(thumbScreen);
      const overlayRel = p.style_id ? styleMetaById[p.style_id]?.overlay_url : "";
      const overlaySrc = overlayRel ? `${API_BASE}${overlayRel}` : "";
      const isChecked = selectedIds.includes(p.id);
      const cellRadius = previewCornerRadius(thumbScreen, cardFrame.w) + 3;
      return (
        <button
          key={p.id}
          type="button"
          onClick={() => {
            if (!manageMode) {
              openProject(p);
              return;
            }
            if (active) {
              showToast("任务结束后才能删除", "error");
              return;
            }
            setSelectedIds((prev) =>
              prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
            );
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
              {previewSrc(p) ? (
                <>
                  <img
                    src={previewSrc(p)}
                    alt=""
                    draggable={false}
                    style={
                      thumbScale > 1 ? { transform: `scale(${thumbScale})` } : undefined
                    }
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  {p.preview_b64 && !p.preview_composited && p.style_id && overlaySrc && (
                    <img
                      src={overlaySrc}
                      alt=""
                      draggable={false}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      style={
                        thumbScale > 1 ? { transform: `scale(${thumbScale})` } : undefined
                      }
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
                    />
                  )}
                </>
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-20)]">
                  <FilmStrip className="w-5 h-5" />
                </div>
              )}
            </DialPreviewFrame>

            {manageMode && !active && (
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

          {status && (
            <div
              data-video-completion-project={unreadCompletion ? p.id : undefined}
              data-video-completion-job={unreadCompletion ? completionJob : undefined}
              className="mt-1.5 flex w-full flex-col items-center gap-0.5 text-center"
            >
              <span className={`pf-fs-12 font-semibold leading-tight ${status.tone}`}>{status.title}</span>
              {status.detail && (
                <span className="pf-fs-12 leading-tight text-[var(--pf-muted)]">{status.detail}</span>
              )}
            </div>
          )}
          {manageMode && (
            <span className="pf-fs-10 font-normal text-[var(--pf-muted)] mt-1 max-w-full truncate">
              {fmtSize(total)}
            </span>
          )}
        </button>
      );
    };
    return renderStudio(
      <WorksGridPage
        onBack={() => { if (!closeEditMode()) backFromScreen(); }}
        manageMode={manageMode}
        onToggleManage={() => {
          if (manageMode) {
            setManageMode(false);
            setSelectedIds([]);
            return;
          }
          setSelectedIds(selectableIds);
          setManageMode(true);
        }}
        canManage={!loadingProjects && allVisibleProjects.length > 0}
        scrollRef={projectsScroll.ref}
        onScroll={projectsScroll.onScroll}
        allSelected={allSelected}
        onToggleSelectAll={() => setSelectedIds(allSelected ? [] : selectableIds)}
        selectedCount={selectedIds.length}
        selectedSizeText={selectedBytes > 0 ? fmtSize(selectedBytes) : undefined}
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
                const layout = worksGridLayout(group.cols);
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
                        renderProjectCard(p, layout.cellMaxW)
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : undefined
        }
        busy={busy || null}
        extraOverlay={
          <ActionSheet
            open={batchDeleteAsk && selectedIds.length > 0}
            title={`已选 ${selectedIds.length} 个作品`}
            description="删除会移除整个作品。清理会移除素材和缓存，只保留安装包。"
            onClose={() => setBatchDeleteAsk(false)}
            actions={[
              {
                key: "delete",
                label: "删除",
                tone: "danger",
                onClick: () => void batchDeleteAll(),
              },
              {
                key: "keep-bin",
                label: "清理",
                tone: "primary",
                onClick: () => void batchKeepBin(),
              },
            ]}
            cancelLabel="取消"
          />
        }
      >
        {projectsError && !loadingProjects && (
          <LoadError message={projectsError} onRetry={() => void loadProjects()} />
        )}
        {loadingProjects ? (
          <LoadingState label="读取中…" />
        ) : !projectsError && allVisibleProjects.length === 0 ? (
          <EmptyState title="暂无作品">
            <PfButton size="sm" variant="secondary" onClick={openTemplates}>
              <Plus size={16} />制作视频表盘
            </PfButton>
          </EmptyState>
        ) : compatibleProjects.length > 0 ? (
          <div ref={motionList} className={mainLayout.gridClass}>
            {compatibleProjects.map((p) =>
              renderProjectCard(p, mainLayout.cellMaxW)
            )}
          </div>
        ) : null}
      </WorksGridPage>
    );
  }

  // ---------------------------------------------------------------- 模板列表

  if (screen === "templates") {
    const sizes = templateSizes;
    const selected = selectedSize;
    const shownTemplates = templates.map(t => ({
      ...t, styles: t.styles.filter(s => s.canvas_w === selected?.[0] && s.canvas_h === selected?.[1]),
    })).filter(t => t.styles.length).sort((a, b) => Number(b.id === initialTemplateId) - Number(a.id === initialTemplateId));
    const hasTrial = shownTemplates.some(t => !t.unlocked);
    return renderStudio(
      <div
        className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative"
      >
        <TopBar
          title="选择模板"
          onBack={backFromScreen}
          right={hasTrial && !loadingTemplates && !templatesError && (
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
            className="pf-state-layout h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-10"
          >
        {!deviceConnected && selected && <TrialCanvasPicker sizes={sizes} value={[selected[0], selected[1]]} onChange={setTrialSize} />}
        {deviceConnected && !deviceScreen ? (
          <EmptyState title={unsupportedDeviceMessage} icon={<DeviceMobile />} />
        ) : loadingTemplates ? (
          <LoadingState label="正在读取模板…" />
        ) : templatesError ? (
          <EmptyState title={templatesError} alert>
            <PfButton size="sm" variant="secondary" onClick={() => {
              if (templatesError.includes("绑定")) onOpenPaid();
              else void loadTemplates();
            }}>
              {templatesError.includes("绑定") ? "绑定" : "重试"}
            </PfButton>
          </EmptyState>
        ) : shownTemplates.length === 0 ? (
          <EmptyState
            title={
              deviceScreen
                ? `当前设备（${deviceScreen[0]}×${deviceScreen[1]}）还没有可用的视频表盘模板。`
                : "还没有可用的视频表盘模板。"
            }
          />
        ) : (
          <div className="flex flex-col gap-4">
            {shownTemplates.map((tpl) => {
              const expanded = !!expandedTemplates[tpl.id];
              const visibleStyles = expanded ? tpl.styles : tpl.styles.slice(0, 6);
              const hiddenCount = tpl.styles.length - 6;
              return (
                <div
                  key={tpl.id}
                  className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] truncate">
                        {tpl.name}
                      </h3>
                      <p className="pf-fs-12 font-normal text-[var(--pf-muted)] mt-0.5 truncate">
                        {tpl.styles.length} 种样式
                      </p>
                    </div>
                    {tpl.unlocked ? <CheckCircle className="size-5 shrink-0 text-[var(--pf-ok)]" /> : <TrialBadge />}
                  </div>
                  <PreviewGrid columns={3} maxWidth={84}>
                    {cellWidth => visibleStyles.map((st) => {
                      const thumb = styleThumbSize(st.canvas_w, st.canvas_h, cellWidth);
                      const imgScale = previewImageScale([st.canvas_w, st.canvas_h]);
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => startNew(tpl, st)}
                          className="w-full min-w-0 flex flex-col items-center gap-1.5 pf-press cursor-pointer"
                        >
                          <span className="flex flex-1 w-full items-end justify-center">
                            <span className="relative inline-flex">
                              <DialPreviewFrame
                                screen={[st.canvas_w, st.canvas_h]}
                                width={thumb.w}
                                height={thumb.h}
                              >
                                {st.preview_url ? (
                                  <img
                                    src={`${API_BASE}${st.preview_url}`}
                                    alt=""
                                    loading="lazy"
                                    decoding="async"
                                    style={
                                      imgScale > 1
                                        ? { transform: `scale(${imgScale})` }
                                        : undefined
                                    }
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-20)]">
                                    <FilmStrip className="w-4 h-4" />
                                  </div>
                                )}
                              </DialPreviewFrame>
                            </span>
                          </span>
                          <span className="w-full text-center pf-fs-12 font-semibold text-[var(--pf-ink)] truncate">
                            {st.name}
                          </span>
                        </button>
                      );
                    })}
                  </PreviewGrid>
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTemplates((prev) => ({
                          ...prev,
                          [tpl.id]: !prev[tpl.id],
                        }))
                      }
                      className="self-center h-8 px-3 rounded-full text-[var(--pf-primary)] pf-fs-12 font-medium active:opacity-60 transition-opacity cursor-pointer"
                    >
                      {expanded ? "收起" : `展开（${hiddenCount}）`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
          </div>
        </div>

      </div>
    );
  }

  // ---------------------------------------------------------------- 制作页

  if (screen === "edit") {
    const galleryCanvas: [number, number] | null =
      style ? [style.canvas_w, style.canvas_h] : deviceScreen;
    const showStyles = (activeTemplate?.styles ?? []).filter(st => !galleryCanvas ||
      (st.canvas_w === galleryCanvas[0] && st.canvas_h === galleryCanvas[1])).length > 1;
    const canDragBg = bgMode === "photo" && !!bgPhotoUrl;
    const activePreviewMode = slotEditOpen && editableSlots.length > 0
      ? "slots" : canDragBg ? dragTarget : "video";
    return renderStudio(
      <div
        className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative"
      >
        <TopBar
          title={project ? "继续制作" : "制作视频表盘"}
          onBack={requestLeaveEdit}
          right={hasSource &&
            <PfPillButton
              variant="primary"
              disabled={!projectId || !!busy}
              onClick={() => void saveDraft()}
            >
              保存
            </PfPillButton>
          }
        />

        {/* 顶部固定：设备预览（往下滚不会把画布带走）；顶部留出顶栏高度，避免被模糊层盖住 */}
        <div
          data-no-rb="1"
          className={`shrink-0 px-4 pb-2 relative z-10 touch-none ${!hasSource && !slotEditOpen ? (showStyles ? "flex flex-col justify-center flex-1 min-h-0" : "flex flex-col justify-center h-full pb-12") : ""}`}
          style={{ paddingTop: TOPBAR_H }}
        >
          <DialPreviewFrame
            frameRef={cropRef}
            screen={[cw, ch]}
            width={previewFrame.w}
            height={previewFrame.h}
            className="mx-auto"
            innerClassName="bg-black"
            style={{ touchAction: "none" }}
            onPointerDown={onCropDown}
            onPointerMove={onCropMove}
            onPointerUp={onCropUp}
            onPointerCancel={onCropUp}
          >
            {slotConfig && (
              <canvas
                ref={bgCanvasRef}
                width={cw}
                height={ch}
                className="absolute inset-0 w-full h-full pointer-events-none select-none"
              />
            )}
            {hasSource && framePreviewUrl && !!slotConfig && !slotConfig.window.rot &&
              (activeTemplate?.id === "vtI6IRCEKMKQBZ" || /零\s*UI/i.test(activeTemplate?.name || project?.template_name || "")) && (
              <img
                src={framePreviewUrl}
                alt=""
                draggable={false}
                className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
              />
            )}
            {hasSource && slotConfig ? (
              <div
                className="absolute overflow-hidden"
                style={{
                  left: `${(slotConfig.window.x / cw) * 100}%`,
                  top: `${(slotConfig.window.y / ch) * 100}%`,
                  width: `${(slotConfig.window.w / cw) * 100}%`,
                  height: `${(slotConfig.window.h / ch) * 100}%`,
                  borderRadius: `${((slotConfig.window.radius || 0) / cw) * previewFrame.w}px`,
                  transform: slotConfig.window.rot
                    ? `rotate(${slotConfig.window.rot}deg)`
                    : undefined,
                  transformOrigin: "center center",
                }}
              >
                {isGif ? (
                  <canvas
                    ref={gifPreviewRef}
                    width={slotConfig.window.w}
                    height={slotConfig.window.h}
                    className="absolute inset-0 w-full h-full pointer-events-none select-none"
                  />
                ) : videoUrl ? (
                  <video
                    ref={videoRef}
                    src={videoUrl}
                    playsInline
                    muted
                    preload="auto"
                    onLoadedMetadata={onLoadedMeta}
                    onTimeUpdate={onTimeUpdate}
                    onEnded={() => setPlaying(false)}
                    onError={() =>
                      toastRef.current("这个视频手机解不了，请换一段 MP4 视频", "error")
                    }
                    className="absolute max-w-none select-none"
                    style={{
                      left: `${videoBox.left}%`,
                      top: `${videoBox.top}%`,
                      width: `${videoBox.width}%`,
                      height: `${videoBox.height}%`,
                      objectFit: "fill",
                      transform:
                        videoFlipX || videoFlipY
                          ? `scale(${videoFlipX ? -1 : 1}, ${videoFlipY ? -1 : 1})`
                          : undefined,
                    }}
                  />
                ) : (
                  <button aria-label="选择视频"
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 text-white/80 bg-black/35 cursor-pointer"
                  >
                    <VideoCamera className="w-7 h-7" />
                    <span className="pf-fs-13 font-medium">选视频</span>
                  </button>
                )}
              </div>
            ) : isGif ? (
              <canvas
                ref={gifPreviewRef}
                width={cw}
                height={ch}
                className="absolute inset-0 w-full h-full pointer-events-none select-none"
              />
            ) : videoUrl ? (
              <video
                ref={videoRef}
                src={videoUrl}
                playsInline
                muted
                preload="auto"
                onLoadedMetadata={onLoadedMeta}
                onTimeUpdate={onTimeUpdate}
                onEnded={() => setPlaying(false)}
                onError={() =>
                  toastRef.current("这个视频手机解不了，请换一段 MP4 视频", "error")
                }
                className="absolute max-w-none select-none"
                style={{
                  left: `${videoBox.left}%`,
                  top: `${videoBox.top}%`,
                  width: `${videoBox.width}%`,
                  height: `${videoBox.height}%`,
                  objectFit: "fill",
                  transform:
                    videoFlipX || videoFlipY
                      ? `scale(${videoFlipX ? -1 : 1}, ${videoFlipY ? -1 : 1})`
                      : undefined,
                }}
              />
            ) : (
              <button aria-label="选择视频"
                type="button"
                onClick={() => fileRef.current?.click()}
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90 cursor-pointer bg-[#30343e]"
              >
                <VideoCamera className="w-8 h-8" />
                <span className="pf-fs-14 font-medium">选视频</span>
              </button>
            )}
            {hasSource && framePreviewUrl && !(!!slotConfig && !slotConfig.window.rot &&
              (activeTemplate?.id === "vtI6IRCEKMKQBZ" || /零\s*UI/i.test(activeTemplate?.name || project?.template_name || ""))) && (
              <img
                src={framePreviewUrl}
                alt=""
                draggable={false}
                className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
              />
            )}
            {hasSource && (useSlotLayers
                ? slotOverlayUrls.map((url) => (
                    <img
                      key={url}
                      src={url}
                      alt=""
                      draggable={false}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                    />
                  ))
                : overlayUrl && (
                    <img
                      key={overlayUrl}
                      src={overlayUrl}
                      alt=""
                      draggable={false}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                    />
                  ))}
            {slotEditOpen && editableSlots.length > 0 && (
              <SlotCanvasOverlay
                slots={editableSlots}
                activeSlotIndex={activeSlotIndex ?? editableSlots[0].slot_index}
                canvasW={cw}
                canvasH={ch}
                onSelectSlot={setActiveSlotIndex}
              />
            )}
          </DialPreviewFrame>

          {!hasSource && !slotEditOpen && (
            <p className="pf-note mt-3 text-center">{slotConfig ? "先选视频，再设置底图" : "可从视频或动图中截取最多 5 秒"}</p>
          )}
          {hasSource && <div className="mt-1.5 flex items-center justify-center gap-2">
            {slotConfig && (
              <div role="group" aria-label="预览编辑模式" className="inline-flex rounded-full bg-[var(--pf-bg-5)] p-0.5">
                {([
                  { id: "video", label: "视频" },
                  { id: "bg", label: "底图" },
                ] as const).map(({ id, label }) => {
                  const active = id === activePreviewMode;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-label={`拖动${label}`}
                      disabled={id === "bg" && !canDragBg}
                      aria-pressed={active}
                      onClick={() => {
                        setSlotEditOpen(false);
                        setDragTarget(id);
                      }}
                      className={`h-8 cursor-pointer whitespace-nowrap rounded-full px-3 pf-fs-12 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)] disabled:cursor-default disabled:text-[var(--pf-i-25)] ${
                        active
                          ? "bg-[var(--pf-card)] font-semibold text-[var(--pf-ink)] shadow-sm"
                          : "font-medium text-[var(--pf-muted)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
            {editableSlots.length > 0 && (
              <SlotPreviewPill
                active={slotEditOpen}
                customized={slotCustomized}
                count={editableSlots.length}
                onToggle={() => setSlotEditOpen((v) => !v)}
              />
            )}
          </div>}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept={VIDEO_ACCEPT}
          className="hidden"
          onChange={onPickFile}
        />
        <input
          ref={bgFileRef}
          type="file"
          accept={PHOTO_ACCEPT}
          className="hidden"
          onChange={onPickBgFile}
        />

        {!hasSource && !slotEditOpen && (
          <div className="shrink-0 px-4 pb-6 safe-bottom-panel">
            <StyleGallery
              items={(activeTemplate?.styles ?? []).map((st) => ({
                id: st.id,
                name: st.name,
                thumbUrl: st.preview_url ? `${API_BASE}${st.preview_url}` : undefined,
                screen: [st.canvas_w || cw, st.canvas_h || ch] as [number, number],
              }))}
              activeId={style?.id || ""}
              onSelect={(id) => {
                const next = activeTemplate?.styles.find((s) => s.id === id);
                if (next && activeTemplate) switchEditStyle(activeTemplate, next);
              }}
              filterScreen={galleryCanvas}
              fallbackIcon={<FilmStrip className="w-4 h-4" />}
            />
          </div>
        )}
        <div
          className={!hasSource ? "hidden" : typingCount
            ? "absolute inset-x-0 z-20 bg-[var(--pf-page)] overflow-hidden"
            : "flex-1 min-h-0 overflow-hidden relative"}
          style={typingCount ? { top: TOPBAR_H, bottom: keyboard } : undefined}
        >
          <div
            data-rb="y"
            data-rb-always="1"
            className="h-full overflow-y-auto overflow-x-hidden no-scrollbar px-3.5 pt-1 pb-4"
          >
            {slotEditOpen && editableSlots.length > 0 && (
              <SlotPreviewPanel
                slots={editableSlots}
                activeSlotIndex={activeSlotIndex ?? editableSlots[0].slot_index}
                selection={currentSlotSelection}
                canvasW={cw}
                canvasH={ch}
                resolveUrl={resolveVideoAssetUrl}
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
              {hasSource && (
                <StyleGallery
                  items={(activeTemplate?.styles ?? []).map((st) => ({
                    id: st.id,
                    name: st.name,
                    thumbUrl: st.preview_url ? `${API_BASE}${st.preview_url}` : undefined,
                    screen: [st.canvas_w || cw, st.canvas_h || ch] as [number, number],
                  }))}
                  activeId={style?.id || ""}
                  onSelect={(id) => {
                    const next = activeTemplate?.styles.find((s) => s.id === id);
                    if (next && activeTemplate) switchEditStyle(activeTemplate, next);
                  }}
                  filterScreen={galleryCanvas}
                  fallbackIcon={<FilmStrip className="w-4 h-4" />}
                />
              )}

              {hasSource && <>
              <FrameTemplateCard colors={frameColors} value={frameColor} onPick={key => { setFrameColor(key); setDraftDirty(true); }} />
              <EditorCard title="视频画面" status={isGif ? "动图" : "视频"}>
                <MediaPicker
                  hasMedia={hasSource}
                  emptyLabel="选视频"
                  replaceLabel="更换视频"
                  previewUrl={videoCover || undefined}
                  previewNode={
                    videoCover ? undefined : (
                      <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-30)]">
                        <VideoCamera className="w-5 h-5" />
                      </div>
                    )
                  }
                  onPick={() => fileRef.current?.click()}
                />
                <GenSlider
                  icon={<ArrowsOutSimple className="w-4 h-4" />}
                  label="缩放"
                  value={zoom}
                  ctl={{ default: 1, min: 1, max: 3, step: 0.01, adjustable: true }}
                  text={`${zoom.toFixed(2)}x`}
                  onChange={(v) => setZoom(v)}
                  disabled={!videoDim}
                />
                <FlipToggleRow
                  flipX={videoFlipX}
                  flipY={videoFlipY}
                  onToggleX={() => {
                    setVideoFlipX((v) => !v);
                    setDraftDirty(true);
                  }}
                  onToggleY={() => {
                    setVideoFlipY((v) => !v);
                    setDraftDirty(true);
                  }}
                  disabled={!videoDim}
                />
              </EditorCard>

              <EditorCard title="截取片段" className="overflow-hidden"
                status={duration > 0
                  ? (tlZoom > 1.01 ? `${tlZoom.toFixed(1)}x，` : "") + `已选 ${fmtTime(clipLen)}`
                  : "—"}
              >
                {showTrimHint && videoReady && (
                  <p className="pf-note">拖动两端截取片段，双指缩放时间轴</p>
                )}
                {/* 轨道：系统相册式一体化裁剪框；外层留 14px 给两侧耳柄，内层保持 0%~100% 精准坐标 */}
                <div className="px-3.5 py-1">
                  <div
                    ref={trimTrackRef}
                    data-no-rb="1"
                    className="relative h-14 rounded-[10px] bg-[var(--pf-bg-6)]"
                    style={{ touchAction: "none" }}
                    onPointerDown={onTrackDown}
                    onPointerUpCapture={() => { if (videoReady) dismissTrimHint(); }}
                    onPointerMove={onTrackMove}
                    onPointerUp={onTrackUp}
                    onPointerCancel={onTrackUp}
                  >
                    <div className="absolute inset-0 rounded-[10px] overflow-hidden">
                      {/* 序列帧：16 格铺满当前视野，选区内保持原色透亮，只压暗选区外 */}
                      <div className="absolute inset-0 flex h-full">
                        {Array.from({ length: THUMB_TILES }).map((_, i) => {
                          const src = tiles[i]?.src;
                          return src ? (
                            <img
                              key={i}
                              src={src}
                              alt=""
                              className="h-full flex-1 object-cover"
                              style={{
                                transform:
                                  videoFlipX || videoFlipY
                                    ? `scale(${videoFlipX ? -1 : 1}, ${videoFlipY ? -1 : 1})`
                                    : undefined,
                              }}
                            />
                          ) : (
                            <div key={i} className="h-full flex-1 bg-[var(--pf-bg-5)]" />
                          );
                        })}
                      </div>

                      {/* 选区外压暗，选区内保持原片清晰度 */}
                      <div
                        className="absolute inset-y-0 left-0 bg-[var(--pf-trim-veil)] pointer-events-none"
                        style={{ width: `${Math.max(0, Math.min(100, startPct))}%` }}
                      />
                      <div
                        className="absolute inset-y-0 right-0 bg-[var(--pf-trim-veil)] pointer-events-none"
                        style={{
                          width: `${Math.max(0, 100 - Math.max(0, Math.min(100, endPct)))}%`,
                        }}
                      />
                    </div>

                    {/* 一体化上下横梁（与两侧耳柄无缝接齐，裁在当前视野内不溢出） */}
                    {duration > 0 && (() => {
                      const railL = Math.max(0, Math.min(100, startPct));
                      const railR = Math.max(railL, Math.min(100, endPct));
                      if (railR <= railL) return null;
                      return (
                        <>
                          <div
                            className="pointer-events-none absolute top-0 h-[2.5px] bg-[var(--pf-trim-frame)]"
                            style={{ left: `${railL}%`, width: `${railR - railL}%` }}
                          />
                          <div
                            className="pointer-events-none absolute bottom-0 h-[2.5px] bg-[var(--pf-trim-frame)]"
                            style={{ left: `${railL}%`, width: `${railR - railL}%` }}
                          />
                        </>
                      );
                    })()}

                    {/* 播放指针：略微探出上下横梁，干净利落 */}
                    {duration > 0 && playPct >= -0.5 && playPct <= 100.5 && (
                      <div
                        className="pointer-events-none absolute -top-[3px] -bottom-[3px] w-[2.5px] -translate-x-1/2 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.38)] z-10"
                        style={{ left: `${Math.max(0, Math.min(100, playPct))}%` }}
                      />
                    )}

                    {/* 两端一体化耳柄（外圆内平，紧贴选区外沿不遮画面，保留 32px 宽触控热区） */}
                    {(["start", "end"] as const).map((which) => {
                      const pct = which === "start" ? startPct : endPct;
                      const inView = pct >= -0.5 && pct <= 100.5;
                      if (duration <= 0 || !inView) return null;
                      const isStart = which === "start";
                      return (
                        <div
                          key={which}
                          role="slider"
                          aria-label={isStart ? "裁剪起点" : "裁剪终点"}
                          aria-valuemin={0}
                          aria-valuemax={duration}
                          aria-valuenow={isStart ? trimStart : trimEnd}
                          onPointerDown={onTrimDown(which)}
                          onPointerMove={onTrimMove}
                          onPointerUp={onTrimUp}
                          onPointerCancel={onTrimUp}
                          className={`absolute inset-y-0 w-8 flex items-center cursor-grab active:cursor-grabbing z-20 ${
                            isStart
                              ? "justify-end -translate-x-[calc(100%-6px)] pr-1.5"
                              : "justify-start -translate-x-1.5 pl-1.5"
                          }`}
                          style={{
                            left: `${pct}%`,
                            touchAction: "none",
                          }}
                        >
                          <div
                            className={`w-[13px] h-full bg-[var(--pf-trim-frame)] flex items-center justify-center ${
                              isStart ? "rounded-l-[10px]" : "rounded-r-[10px]"
                            }`}
                          >
                            <div className="w-[2px] h-4 rounded-full bg-[var(--pf-trim-grip)]" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 播放控制：播放/暂停 + 选区内的进度条（点按跳转、拖动找画面） */}
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label={playing ? "暂停" : "播放"}
                    disabled={!videoReady}
                    onClick={togglePlay}
                    className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center transition-all ${
                      videoReady
                        ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-press active:bg-[var(--pf-primary-20)] cursor-pointer"
                        : "bg-[var(--pf-bg-5)] text-[var(--pf-i-25)]"
                    }`}
                  >
                    {playing ? (
                      <Pause weight="fill" className="w-5 h-5" />
                    ) : (
                      <Play weight="fill" className="w-5 h-5" />
                    )}
                  </button>
                  <ClipScrubBar
                    value={Math.min(clipLen, Math.max(0, playhead - trimStart))}
                    max={clipLen}
                    disabled={!videoReady}
                    onScrubStart={() => {
                      if (playing) {
                        videoRef.current?.pause();
                        setPlaying(false);
                      }
                    }}
                    onScrub={(v) => scrubTo(trimStart + v)}
                  />
                  <span className="w-[84px] shrink-0 text-right pf-fs-11 font-mono font-medium text-[var(--pf-muted)] tabular-nums">
                    {fmtTime(Math.min(clipLen, Math.max(0, playhead - trimStart)))} / {fmtTime(clipLen)}
                  </span>
                </div>
              </EditorCard>

              {slotConfig && (
                <LayerSourceCard
                  cardRef={bgCardRef}
                  title="底部背景"
                  status={bgReady ? (bgMode === "solid" ? "纯色" : "照片") : "未选"}
                  statusTone={bgReady ? undefined : "warn"}
                  media={{
                    hasMedia: !!bgPhotoUrl,
                    emptyLabel: "选图",
                    replaceLabel: "更换照片",
                    previewUrl: bgPhotoUrl || undefined,
                    onPick: () => bgFileRef.current?.click(),
                    quickAction: {
                      label: "取首帧",
                      ariaLabel: "用视频首帧",
                      icon: <FilmStrip className="size-5" />,
                      disabled: !videoReady,
                      onClick: () => void extractVideoFirstFrameAsBg(),
                    },
                  }}
                  solid={{
                    source: bgMode === "solid" ? "solid" : "photo",
                    onSourceChange: source => {
                      setBgMode(source);
                      setDragTarget(source === "photo" && bgPhotoUrl ? "bg" : "video");
                    },
                    fillColor: bgFill,
                    presets: slotConfig.solid_colors,
                    onChange: hex => setBgFill(hex.toUpperCase()),
                  }}
                  photoControls={
                    <>
                      <GenSlider
                        icon={<ArrowsOutSimple className="w-4 h-4" />}
                        label="缩放"
                        value={bgScale}
                        ctl={{ default: 1, min: 0.2, max: 3, step: 0.01, adjustable: true }}
                        text={`${bgScale.toFixed(2)}x`}
                        onChange={setBgScale}
                      />
                      <GenSlider
                        icon={<ArrowClockwise className="w-4 h-4" />}
                        label="旋转"
                        value={bgRot}
                        ctl={{ default: 0, min: -180, max: 180, step: 1, adjustable: true }}
                        text={`${bgRot > 0 ? "+" : ""}${Math.round(bgRot)}°`}
                        onChange={setBgRot}
                      />
                      <GenSlider
                        icon={<SunDim className="w-4 h-4" />}
                        label="压暗"
                        value={bgDarken}
                        ctl={{
                          default: slotConfig.bg_defaults?.darken ?? 0.3,
                          min: 0,
                          max: 1,
                          step: 0.01,
                          adjustable: true,
                        }}
                        text={`${Math.round(bgDarken * 100)}%`}
                        onChange={setBgDarken}
                      />
                      <GenSlider
                        icon={<Drop className="w-4 h-4" />}
                        label="模糊"
                        value={bgBlur}
                        ctl={{
                          default: slotConfig.bg_defaults?.blur ?? 8,
                          min: 0,
                          max: 40,
                          step: 1,
                          adjustable: true,
                        }}
                        text={`${Math.round(bgBlur)}`}
                        onChange={setBgBlur}
                      />
                      <FlipToggleRow
                        flipX={bgFlipX}
                        flipY={bgFlipY}
                        onToggleX={() => setBgFlipX((v) => !v)}
                        onToggleY={() => setBgFlipY((v) => !v)}
                        className="pt-1"
                      />
                      <EditorResetButton
                        onClick={() => {
                          setBgScale(1);
                          setBgRot(0);
                          setBgDx(0);
                          setBgDy(0);
                          setBgBlur(slotConfig.bg_defaults?.blur ?? 8);
                          setBgDarken(slotConfig.bg_defaults?.darken ?? 0.3);
                          setBgFlipX(false);
                          setBgFlipY(false);
                        }}
                      />
                    </>
                  }
                />
              )}

          <EditorCard title="流畅度" headerRight={
              <button
                type="button"
                onClick={() => {
                  if (!customOpen) setCustomCount(String(count));
                  setCustomOpen(!customOpen);
                }}
                aria-expanded={customOpen}
                className={`min-h-8 min-w-16 px-3 rounded-full pf-fs-12 font-medium pf-press cursor-pointer ${
                  customOpen || quality === "custom"
                    ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                    : "bg-[var(--pf-bg-4)] text-[var(--pf-muted)]"
                }`}
              >
                高级
              </button>
          }>
            <div className="grid grid-cols-4 gap-2">
              {QUALITY_LEVELS.map((level) => (
                <button
                  key={level.key}
                  type="button"
                  onClick={() => {
                    setQuality(level.key);
                    const n = framesForQuality(level.key, clipLen);
                    if (n !== count) setDraftDirty(true);
                    setCount(n);
                    setCustomCount(String(n));
                    setCustomOpen(false);
                  }}
                  className={`relative min-h-11 rounded-xl pf-fs-13 pf-press cursor-pointer ${
                    quality === level.key
                      ? "bg-[var(--pf-primary-solid)] text-white font-semibold"
                      : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)] font-medium"
                  }`}
                >
                  {level.label}
                  {level.key === "standard" && (
                    <span
                      className={`absolute -top-1.5 right-1 h-4 px-1.5 rounded-full pf-fs-10 font-medium leading-none flex items-center pointer-events-none ${
                        quality === level.key
                          ? "bg-white text-[var(--pf-primary-solid)]"
                          : "bg-[var(--pf-ok-solid)] text-white"
                      }`}
                    >
                      推荐
                    </span>
                  )}
                </button>
              ))}
            </div>
            {!customOpen && (
              <p className="pf-note tabular-nums">{quality === "custom" ? `自定义，${count} 帧` : "越流畅，生成的文件通常越大"}</p>
            )}
            {customOpen && (
              <div className="flex flex-col gap-1.5">
                <span className="pf-fs-12 font-medium text-[var(--pf-muted)]">自定义帧数</span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    ref={countField}
                    id="video-custom-count"
                    aria-label="自定义帧数"
                    aria-invalid={fpsBad}
                    aria-describedby={fpsBad ? "video-fps-warning" : count > 255 ? "video-export-warning" : undefined}
                    value={customCount}
                    onChange={(e) => {
                      const s = e.target.value.replace(/[^\d]/g, "").slice(0, 3);
                      setCustomCount(s);
                      const n = parseInt(s, 10);
                      if (Number.isFinite(n) && n >= 1 && n <= 300) {
                        if (n !== count) setDraftDirty(true);
                        setCount(n);
                        setQuality("custom");
                      }
                    }}
                    onBlur={() => {
                      const n = parseInt(customCount, 10);
                      if (!customCount) {
                        setCustomCount(String(count));
                        return;
                      }
                      if (Number.isFinite(n)) {
                        const v = Math.max(1, Math.min(300, n));
                        if (v !== count) setDraftDirty(true);
                        setCustomCount(String(v));
                        setCount(v);
                        setQuality("custom");
                      }
                    }}
                    className="w-full h-11 rounded-xl bg-[var(--pf-bg-4)] px-3 tabular-nums font-medium text-[var(--pf-ink)] outline-none"
                    placeholder="1~300"
                  />
                  <span className="pf-fs-12 font-normal text-[var(--pf-muted)] shrink-0">帧</span>
                </div>
                <p className="pf-fs-12 font-normal text-[var(--pf-muted)] tabular-nums">
                  {clipLen > 0
                    ? `每秒约 ${(count / clipLen).toFixed(1)} 帧，最多 ${maxFrames} 帧`
                    : "选择素材后可自定义帧数"}
                </p>
              </div>
            )}
            {/* 部分编辑器把单组帧数写成一个字节。保留历史参数，由用户决定是否调整。 */}
            {!fpsBad && count > 255 && (
              <div className="pf-note">
                <p id="video-export-warning" role="status">超过 255 帧，部分模板可能无法生成。减少帧数不会缩短片段。</p>
                <button type="button" className="min-h-11 pf-press text-[var(--pf-primary)] font-medium"
                  onClick={() => {
                    setCount(255);
                    setDraftDirty(true);
                    setCustomCount("255");
                    setQuality("custom");
                  }}>
                  调整为 255 帧
                </button>
              </div>
            )}
            {fpsBad && (
              <p id="video-fps-warning" role="alert" className="pf-fs-13 font-medium text-[var(--pf-danger)]">
                {fpsTooHigh
                  ? "帧率超过 60，请减少帧数或拉长片段。"
                  : "帧数太少（每秒至少 1 帧），请增加帧数或缩短片段。"}
              </p>
            )}

          </EditorCard>

          <EditorCard title="播放方式">
            <div className="flex rounded-full bg-[var(--pf-bg-5)] p-1">
              <button aria-label="循环播放"
                type="button"
                onClick={() => { if (mode !== "loop") setDraftDirty(true); setMode("loop"); }}
                className={`flex-1 h-9 rounded-full pf-fs-13 transition-all cursor-pointer ${
                  mode === "loop" ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm font-semibold" : "text-[var(--pf-muted)] font-medium"
                }`}
              >
                循环
              </button>
              <button aria-label="播放一次"
                type="button"
                onClick={() => { if (mode !== "once") setDraftDirty(true); setMode("once"); }}
                className={`flex-1 h-9 rounded-full pf-fs-13 transition-all cursor-pointer ${
                  mode === "once" ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm font-semibold" : "text-[var(--pf-muted)] font-medium"
                }`}
              >
                单次
              </button>
              </div>
          </EditorCard>
              </>}
            </div>
          </div>
        </div>

        {hasSource && !typingCount && <BottomBar>
          <div className="w-full">
            {videoReady && fpsBad && !busy && (
              <div className="flex items-center justify-center gap-2 pf-fs-13">
                <span role="alert" className="text-[var(--pf-danger)]">帧数超出范围</span>
                <button type="button" className="min-h-11 px-2 font-medium text-[var(--pf-primary)]"
                  onClick={() => {
                    setSlotEditOpen(false);
                    setCustomCount(String(count));
                    setCustomOpen(true);
                    requestAnimationFrame(() => {
                      const field = document.getElementById("video-custom-count");
                      field?.scrollIntoView({ block: "center" });
                      field?.focus({ preventScroll: true });
                    });
                  }}>调整</button>
              </div>
            )}
            {slotConfig && videoReady && !bgReady && !busy && (
              <p className="mb-1.5 text-center pf-fs-11 font-medium text-[var(--pf-amber)]">
                请先在上方「底部背景」选择照片或纯色
              </p>
            )}
            <PfButton aria-label="生成作品"
              size="lg"
              fullWidth
              disabled={
                !videoReady ||
                !projectId ||
                fpsBad ||
                durationBad ||
                (!!slotConfig && !bgReady) ||
                !!busy || loadingTemplates
              }
              onClick={triggerGenerate}
              onPointerDown={onGenDown}
              onPointerUp={onGenUp}
            >
              生成作品
            </PfButton>
          </div>
        </BottomBar>}

        <BusyOverlay
          text={
            busy
              ? busy.startsWith("正在抽帧") && progress > 0
                ? `正在抽帧 ${progress}%`
                : busy
              : null
          }
        />

        <UnsavedChangesSheet
          open={exitAsk}
          description="保存后可在「我的作品」继续编辑。"
          onCancel={cancelExitAsk}
          onDiscard={() => void confirmExit("discard")}
          onSave={() => void confirmExit("save")}
        />
      </div>
    );
  }

  // ---------------------------------------------------------------- 任务进度

  if (screen === "job") {
    const current = projects.find((p) => p.id === projectId && p.job_id === job?.id);
    const st = current?.job_status || (job?.error_code === "EXPIRED" ? "expired" : job?.status) || "queued";
    const done = st === "done";
    const ready = current?.has_bin === true;
    const failed = st === "failed" || st === "expired";
    const download = downloadStates[job?.id ?? ""];
    let taskDescription = "制作期间可以退出 App。";
    if (done) {
      if (ready) taskDescription = "成品已下载，可以安装到手表。";
      else if (download === "retry") taskDescription = jobNotices[job?.id ?? ""] || "成品已生成。下载失败，请重试。";
      else if (download === "downloading") taskDescription = "下载完成后即可安装到手表。";
      else taskDescription = "成品已生成，下载后即可安装。";
    } else if (failed) {
      taskDescription = friendlyJobError(current?.job_error ?? job?.error, current?.job_error_code ?? job?.error_code, current?.job_error_message);
    } else if (job?.id && jobNotices[job.id]) {
      taskDescription = jobNotices[job.id];
    }
    return renderStudio(
      <div
        className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative"
      >
        <TopBar title="制作进度" onBack={backFromScreen} />
        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div
            className="h-full overflow-y-auto no-scrollbar px-6 safe-bottom flex flex-col items-center"
            style={{ paddingTop: TOPBAR_H }}
          >
          <div className="my-auto py-5 shrink-0 w-full flex flex-col items-center">
            <div
              className={`w-16 h-16 rounded-full flex items-center justify-center ${
                done && ready ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]" : failed || download === "retry" ? "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]" : "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
              }`}
            >
              {done && ready ? (
                <CheckCircle className="w-8 h-8" />
              ) : failed || download === "retry" ? (
                <WarningCircle className="w-8 h-8" />
              ) : (
                <ArrowClockwise className="w-8 h-8 animate-spin" />
              )}
            </div>
            <h2 className="pf-fs-20 font-semibold text-[var(--pf-ink)] mt-4 text-center">
              {done && !ready ? (download === "retry" ? "下载失败" : download === "downloading" ? "下载中" : "等待下载") : statusLabel(st)}
            </h2>
            <p className="pf-note mt-2 text-center leading-relaxed [overflow-wrap:anywhere]">
              {taskDescription}
            </p>
            {done && download === "retry" && current && needsVideoBin(current) ? (
              <PfButton aria-label="重试下载" size="md" className="mt-6 w-full max-w-xs" onClick={() => void refetchBin(current)}>
                重试
              </PfButton>
            ) : done && ready && (
              <PfButton aria-label="安装到手表"
                size="md"
                className="mt-6 w-full max-w-xs"
                disabled={!ready}
                onClick={() => projectId && void installBin(projectId, job?.id)}
              >
                <DeviceMobile className="w-5 h-5" />
                安装
              </PfButton>
            )}
            {deviceConnected && projectId && recoveryFor === deviceAddr + ":" + projectId && (
              <PfButton aria-label="恢复旧版到手表" size="md" variant="secondary" className="mt-3 w-full max-w-xs"
                onClick={() => void installBin(projectId, undefined, true)}>
                恢复旧版
              </PfButton>
            )}
            {(failed || done) && (
              <PfButton
                size="md"
                variant="secondary"
                className={`${done ? "mt-3" : "mt-6"} w-full max-w-xs`}
                onClick={() => {
                  if (done) {
                    openTemplates();
                    return;
                  }
                  const p = projects.find((x) => x.id === projectId) || project;
                  if (p) void editExisting(p, "replace");
                  else backFromScreen();
                }}
              >
                {failed ? "调整" : "新建"}
              </PfButton>
            )}
          </div>
        </div>
        </div>
        <BusyOverlay text={busy || null} />
      </div>
    );
  }

  // ---------------------------------------------------------------- 作品详情

  const p = projects.find((item) => item.id === project?.id) ?? project;
  const total = (p?.video_size || 0) + (p?.frames_size || 0) + (p?.bin_size || 0);
  const jobActive = jobIsActive(p?.job_status);
  const detailTemplate = templates.find(t => t.styles.some(st => st.id === p?.style_id));
  const detailMeta = p?.style_id ? styleMetaById[p.style_id] : undefined;
  const detailSlot = p ? p.slot_config || detailMeta?.slot_config || null : null;
  const detailOverlaySrc = p?.style_id ? styleMetaById[p.style_id]?.overlay_url || "" : "";
  const detailLayers = videoOverlayUrls(detailMeta, slotSelectionFromPicks(detailMeta?.slots ?? [], p?.slot_picks));
  const detailScreen: [number, number] = [p?.canvas_w || cw, p?.canvas_h || ch];
  // 这里只取等比后的 w/h；屏面圆角由 DialPreviewFrame 按真实画布重算
  const detailStageFrame = frameSizeFor(
    {
      width: detailScreen[0],
      height: detailScreen[1],
      radius: Math.round(Math.min(detailScreen[0], detailScreen[1]) * 0.13),
      shape: "square",
    },
    196,
    272
  );
  const detailScale = previewImageScale(detailScreen);
  const isDetailGif = p?.source_kind === "gif";

  /** 与编辑页 videoBox 完全一致的 cover + zoom + pan 定位（百分比相对所在容器） */
  const detailCoverBox = (rw: number, rh: number) => {
    if (!p || !detailVideoDim || rw <= 0 || rh <= 0) {
      return { left: "0%", top: "0%", width: "100%", height: "100%" };
    }
    const z = p.zoom ?? 1;
    const px = p.pan_x ?? 0;
    const py = p.pan_y ?? 0;
    const cover = Math.max(rw / detailVideoDim.w, rh / detailVideoDim.h) * z;
    const dw = detailVideoDim.w * cover;
    const dh = detailVideoDim.h * cover;
    const maxX = Math.max(1, (dw - rw) / 2);
    const maxY = Math.max(1, (dh - rh) / 2);
    const dx = (rw - dw) / 2 + px * maxX;
    const dy = (rh - dh) / 2 + py * maxY;
    return {
      left: `${(dx / rw) * 100}%`,
      top: `${(dy / rh) * 100}%`,
      width: `${(dw / rw) * 100}%`,
      height: `${(dh / rh) * 100}%`,
    };
  };

  const detailVideoBox = detailCoverBox(
    detailSlot ? detailSlot.window.w : detailScreen[0],
    detailSlot ? detailSlot.window.h : detailScreen[1]
  );

  const toggleDetailPlay = () => {
    if (!p || !detailLiveReady) return;
    if (p.source_kind === "gif") {
      setDetailPlaying((v) => !v);
      return;
    }
    const v = detailVideoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
      setDetailPlaying(true);
    } else {
      v.pause();
      setDetailPlaying(false);
    }
  };

  const detailVideoNode =
    p && detailVideoUrl ? (
      <video
        ref={detailVideoRef}
        src={detailVideoUrl}
        muted
        playsInline
        preload="auto"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          setDetailVideoDim({ w: v.videoWidth, h: v.videoHeight });
          const start = p.trim_start ?? 0;
          if (start > 0 && Number.isFinite(v.duration) && start < v.duration) {
            v.currentTime = start;
          }
        }}
        onLoadedData={(e) => {
          const v = e.currentTarget;
          if (v.videoWidth && v.videoHeight) {
            setDetailVideoDim({ w: v.videoWidth, h: v.videoHeight });
          }
          const start = p.trim_start ?? 0;
          if (start > 0 && Number.isFinite(v.duration) && start < v.duration) {
            v.currentTime = start;
          }
          setDetailVideoReady(true);
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const start = p.trim_start ?? 0;
          const end = p.trim_end ?? 0;
          if (end > start + 0.15 && v.currentTime >= end) {
            v.currentTime = start;
          }
        }}
        onEnded={(e) => {
          const v = e.currentTarget;
          const start = p.trim_start ?? 0;
          try {
            v.currentTime = start;
          } catch {
            /* 忽略 */
          }
          if (!suspended) void v.play().catch(() => {});
        }}
        className="absolute max-w-none select-none object-fill"
        style={{
          ...detailVideoBox,
          transform:
            p.flip_x || p.flip_y
              ? `scale(${p.flip_x ? -1 : 1}, ${p.flip_y ? -1 : 1})`
              : undefined,
        }}
      />
    ) : null;
  if (!p) {
    return renderStudio(
      <div
        className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative"
      >
        <TopBar title="视频表盘" onBack={backFromScreen} />
        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div
            ref={projectScroll.ref}
            onScroll={projectScroll.onScroll}
            data-rb="y"
            data-rb-always="1"
            className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-10 pf-state-layout"
          >
            {loadingProjects ? <LoadingState label="读取中…" /> : <EmptyState title="作品不存在" />}
          </div>
        </div>
        <BusyOverlay text={busy || null} />
      </div>
    );
  }

  return renderStudio(
    <WorkDetailPage
      title={p.title || "视频表盘"}
      onBack={backFromScreen}
      scrollRef={projectScroll.ref}
      onScroll={projectScroll.onScroll}
      preview={
        /* 居中大表盘舞台：随时可截屏与录屏，有本地原素材时自动循环播放 */
        <DialPreviewFrame
          screen={detailScreen}
          width={detailStageFrame.w}
          height={detailStageFrame.h}
          className="select-none cursor-pointer"
          onClick={toggleDetailPlay}
        >
          {/* 静态成品图：未起播时唯一可见层，绝不再叠布局层 */}
          {previewSrc(p) ? (
            <>
              <img
                src={previewSrc(p)}
                alt=""
                draggable={false}
                style={detailScale > 1 ? { transform: `scale(${detailScale})` } : undefined}
                className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
                  detailLiveReady ? "opacity-0" : "opacity-100"
                }`}
              />
              {!p.preview_composited && detailOverlaySrc && (
                <img
                  src={`${API_BASE}${detailOverlaySrc}`}
                  alt=""
                  draggable={false}
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  style={detailScale > 1 ? { transform: `scale(${detailScale})` } : undefined}
                  className={`absolute inset-0 w-full h-full object-cover pointer-events-none select-none transition-opacity duration-300 ${
                    detailLiveReady ? "opacity-0" : "opacity-100"
                  }`}
                />
              )}
            </>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-20)]">
              <FilmStrip className="w-8 h-8" />
            </div>
          )}

          {/* 动态合成层：素材、相框、双槽底图、布局层全部到位后整体淡入 */}
          <div
            className={`absolute inset-0 transition-opacity duration-300 ${
              detailLiveReady ? "opacity-100" : "opacity-0 pointer-events-none"
            }`}
          >
            {detailSlot ? (
              <>
                <div
                  className="absolute inset-0"
                  style={{ backgroundColor: p.bg_fill || "#111111" }}
                />
                {detailBgUrl && (
                  <img
                    src={detailBgUrl}
                    alt=""
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                  />
                )}
                {detailFrameUrl && !detailSlot.window.rot &&
                  (detailTemplate?.id === "vtI6IRCEKMKQBZ" || /零\s*UI/i.test(p.template_name || detailTemplate?.name || "")) && (
                  <img
                    src={detailFrameUrl}
                    alt=""
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                  />
                )}
                <div
                  className="absolute overflow-hidden"
                  style={{
                    left: `${(detailSlot.window.x / detailScreen[0]) * 100}%`,
                    top: `${(detailSlot.window.y / detailScreen[1]) * 100}%`,
                    width: `${(detailSlot.window.w / detailScreen[0]) * 100}%`,
                    height: `${(detailSlot.window.h / detailScreen[1]) * 100}%`,
                    borderRadius: `${
                      ((detailSlot.window.radius || 0) / detailScreen[0]) *
                      detailStageFrame.w
                    }px`,
                    transform: detailSlot.window.rot
                      ? `rotate(${detailSlot.window.rot}deg)`
                      : undefined,
                    transformOrigin: "center center",
                  }}
                >
                  {isDetailGif ? (
                    <canvas
                      ref={detailGifCanvasRef}
                      width={detailSlot.window.w}
                      height={detailSlot.window.h}
                      className="absolute inset-0 w-full h-full pointer-events-none select-none"
                    />
                  ) : (
                    detailVideoNode
                  )}
                </div>
              </>
            ) : isDetailGif ? (
              <canvas
                ref={detailGifCanvasRef}
                width={detailScreen[0]}
                height={detailScreen[1]}
                className="absolute inset-0 w-full h-full pointer-events-none select-none"
              />
            ) : (
              detailVideoNode
            )}

            {detailFrameUrl && !(!!detailSlot && !detailSlot.window.rot &&
              (detailTemplate?.id === "vtI6IRCEKMKQBZ" || /零\s*UI/i.test(p.template_name || detailTemplate?.name || ""))) && (
              <img
                src={detailFrameUrl}
                alt=""
                draggable={false}
                className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
              />
            )}

            {detailLayers.map((url, index) => (
              <img
                key={index + "-" + url}
                src={url}
                alt=""
                draggable={false}
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
                className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
              />
            ))}
          </div>

          {detailLiveReady && !detailPlaying && (
            <span
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center bg-black/10 pointer-events-none"
            >
              <span className="w-9 h-9 rounded-full bg-black/35 backdrop-blur-sm text-white/95 flex items-center justify-center">
                <Play weight="fill" className="w-3.5 h-3.5 ml-0.5" />
              </span>
            </span>
          )}
        </DialPreviewFrame>
      }
      statusBanner={
        <>
          {/* 仅在异常/进行中状态露出状态条，正常成品保持零文字干扰 */}
          {retrySlotSync === p.id && deviceConnected && deviceAddr && p.has_bin && (
            <PfButton size="sm" variant="secondary" onClick={() => void syncVideoSlots(deviceAddr, p, false)}>
              重试同步组件
            </PfButton>
          )}
          {p.draft_changed && <p className="pf-fs-13 text-[var(--pf-muted)]">作品已修改，请编辑并重新生成</p>}
          {deviceConnected && recoveryFor === deviceAddr + ":" + p.id && (
            <PfButton size="sm" variant="secondary" onClick={() => void installBin(p.id, undefined, true)}>
              恢复旧版到手表
            </PfButton>
          )}
          {p.pending_submit && (
            <PfButton size="sm" variant="secondary" onClick={() => void resumeSubmission(p)}>
              恢复上次提交
            </PfButton>
          )}
          {(p.job_status === "failed" || p.job_status === "expired") && (
            <div className="w-full max-w-xs bg-[var(--pf-danger-8)] rounded-2xl px-4 py-3 text-center">
              <p className="pf-fs-12 font-medium text-[var(--pf-danger)]">{statusLabel(p.job_status)}</p>
              <p className="pf-fs-12 font-normal text-[var(--pf-muted)] mt-0.5">
                {friendlyJobError(p.job_error, p.job_error_code, p.job_error_message)}
              </p>
            </div>
          )}
          {p.job_id && (jobActive || needsVideoBin(p)) && jobNotices[p.job_id] && (
            <p className="pf-fs-13 text-[var(--pf-muted)]">{jobNotices[p.job_id]}</p>
          )}
          {jobActive && (
            <button
              type="button"
              onClick={() => openJob(p)}
              className="h-10 px-5 rounded-full bg-[var(--pf-amber-10)] text-[var(--pf-amber)] pf-fs-13 font-semibold cursor-pointer flex items-center justify-center gap-2"
            >
              <ArrowClockwise className="w-4 h-4 animate-spin" />
              {statusLabel(p.job_status)}
            </button>
          )}
          {needsVideoBin(p) && (
            downloadStates[p.job_id ?? ""] === "retry" ? (
              <button
                type="button"
                onClick={() => void refetchBin(p)}
                className="h-10 px-5 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-13 font-semibold cursor-pointer pf-press"
              >
                重试下载
              </button>
            ) : (
              <p className="pf-fs-13 text-[var(--pf-muted)]">
                {downloadStates[p.job_id ?? ""] === "downloading" ? "制作完成，正在下载成品…" : "制作完成，等待下载成品。"}
              </p>
            )
          )}
        </>
      }
      primaryLabel={isVideoDraft(p) ? detailTemplate?.unlocked ? "去生成" : "解锁并安装" : "安装"}
      primaryIcon={<DeviceMobile className="w-5 h-5" />}
      primaryDisabled={isVideoDraft(p) ? loadingTemplates : !p.has_bin}
      onPrimaryClick={async () => {
        if (!isVideoDraft(p)) return void installBin(p.id)
        const target = detailTemplate ?? (await loadTemplates())?.find(t => t.styles.some(st => st.id === p.style_id))
        if (!target) return showToast("暂时无法核对模板权限，请稍后重试", "error")
        if (!target.unlocked) setUnlockTarget(target)
        else void editExisting(p)
      }}
      onSecondaryClick={() => void editExisting(p)}
      storageTotalText={fmtSize(total)}
      storageRows={[
        {
          key: "video",
          label: p.source_kind === "gif" ? "动图" : "视频",
          sizeText: fmtSize(p.video_size),
          has: !!p.has_video,
          onClear: () => { setDetailMoreOpen(false); setClearKind("video"); },
        },
        {
          key: "frames",
          label: "制作缓存",
          sizeText: fmtSize(p.frames_size),
          has: !!p.has_frames,
          onClear: () => { setDetailMoreOpen(false); setClearKind("frames"); },
        },
        {
          key: "bin",
          label: "安装包",
          sizeText: fmtSize(p.bin_size),
          has: !!p.has_bin,
          onClear: () => {
            setDetailMoreOpen(false);
            setClearKind("bin");
          },
        },
      ]}
      onRequestDelete={() => {
        if (jobActive) {
          showToast("任务还在制作中，暂时不能删除", "error");
          return;
        }
        setConfirmDelete(true);
      }}
      deleteDisabled={jobActive}
      moreOpen={detailMoreOpen}
      setMoreOpen={setDetailMoreOpen}
      busy={busy || null}
      extraOverlay={
        <>
        <UnlockSheet
          open={!!unlockTarget}
          preview={previewSrc(p) && (
            <DialPreviewFrame screen={detailScreen} width={Math.round(124 * detailScreen[0] / detailScreen[1])} height={124}>
              <img src={previewSrc(p)} alt="作品预览" className="size-full object-cover" />
            </DialPreviewFrame>
          )}
          title={unlockTarget?.name || ""}
          paidBound={paidBound}
          onClose={() => setUnlockTarget(null)}
          onOpenPaid={onOpenPaid}
          onBuy={() => {
            const url = unlockTarget?.buy_url || "https://afdian.com/a/Hobjl"
            setUnlockTarget(null)
            void openPublicLink(url)
          }}
          onRefresh={async () => {
            const list = await loadTemplates()
            if (!list) throw new Error("刷新失败")
            const hit = list.find((t) => t.id === unlockTarget?.id)
            return !!hit?.unlocked
          }}
          showToast={showToast}
        />

          <ConfirmDialog
            open={confirmDelete}
            title="删除作品"
            confirmLabel="删除"
            danger
            onConfirm={() => void deleteProject(p.id)}
            onCancel={() => setConfirmDelete(false)}
          />
          <ConfirmDialog
            open={!!clearKind}
            title={clearKind === "video" ? "清理作品素材？" : clearKind === "frames" ? "清理制作缓存？" : "清理安装包？"}
            description={clearKind === "video"
              ? "将删除作品内的素材副本，重新剪辑时需再次选择素材。手机相册不受影响。"
              : clearKind === "frames"
                ? "只删除制作时保存的画面缓存，保留原素材和安装包。"
                : "清理后无法直接安装这个版本，需要重新制作。"}
            confirmLabel="清理"
            danger
            onConfirm={() => {
              if (clearKind) void clearKinds(p.id, [clearKind]);
              setClearKind(null);
            }}
            onCancel={() => setClearKind(null)}
          />
        </>
      }
    />
  );
}
