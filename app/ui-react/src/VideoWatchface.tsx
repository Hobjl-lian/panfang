/**
 * 视频表盘（动态表盘）制作页。
 *
 * 流程：选模板/样式 → 选视频 → 裁画面 + 截 ≤5 秒 → 选帧数 → 抽帧上传 → 后台打包
 *      → 下载成品 → 本地加密留档 → 安装到手表（可退出 App，回来继续看结果）。
 *
 * 界面上不出现任何模板工程文件：客户端只拿到模板封面和最终 .bin。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  CheckCircle,
  DeviceMobile,
  DotsThree,
  Drop,
  FilmStrip,
  Image as ImageIcon,
  ListChecks,
  LockSimple,
  Palette,
  Pause,
  PencilSimple,
  Play,
  Plus,
  Scissors,
  SunDim,
  Trash,
  VideoCamera,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  b64ToBytes,
  bytesToB64,
  frameSizeFor,
  invoke,
  rotateVec,
  setInstallBackLock,
  setKeepScreenOn,
  type ScreenInfo,
} from "./tauri";
import { GenCustomColorPanel, GenSlider } from "./Slider";
import DialPreviewFrame, { previewCornerRadius, previewImageScale } from "./DialPreviewFrame";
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
/** 结果性状态（已完成/失败）的「已看过」标记：进过历史记录页就不再在入口卡上常驻 */
const JOB_SEEN_KEY = "pf_video_job_seen_v1";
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
  has_bg_photo?: boolean;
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
  watchface_id?: string;
  watchface_ids?: string[];
  job_id?: string;
  job_status?: string;
  job_error?: string;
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
  onBack: () => void;
  deviceAddr: string;
  deviceName: string;
  deviceModel: string;
  deviceConnected: boolean;
  /** 从表盘管理页点某个已装的视频表盘进来时，直接打开这个作品 */
  initialProjectId?: string;
  /** App 的返回守卫：页内不是首页时接管系统返回，逐级退 */
  backGuardRef?: { current: (() => boolean) | null };
  /** 页内进/退一级时同步 App 的 navDepth（页内也占历史条目，必须和 App 记的深度一致） */
  onInternalDepthChange?: (delta: number) => void;
  /** 安装委托给 App 的正式安装流程（复用带进度条的安装页） */
  onInstallPayload?: (payload: {
    addr: string;
    b64?: string;
    projectId?: string;
    ext: string;
    name: string;
    kind?: "watchface" | "quickapp";
    rewriteId?: string;
  }) => void;
  onInstalled?: () => void;
  onOpenPaid: () => void;
  showToast: (msg: string, kind?: "success" | "error") => void;
};

type Screen = "home" | "projects" | "templates" | "edit" | "job" | "project";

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

/** 缩略图按画布比例：高度固定，宽度随画布宽高比（212 细长、432 偏方）；未知画布回退 336×480 */
function thumbSize(cw?: number, ch?: number, h = 56): { w: number; h: number } {
  const w = cw && ch ? cw : 336;
  const hh = cw && ch ? ch : 480;
  return { w: Math.max(16, Math.round((h * w) / hh)), h };
}

/** 模板样式缩略图：在列宽（约 84px）与最大高度 116px 内等比缩放 */
function styleThumbSize(cw: number, ch: number, maxW = 84, maxH = 116): { w: number; h: number } {
  const k = Math.min(maxW / cw, maxH / ch);
  return { w: Math.max(1, Math.round(cw * k)), h: Math.max(1, Math.round(ch * k)) };
}

function fmtDate(ts?: number): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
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
      return "已完成";
    case "failed":
      return "制作失败";
    case "deleted":
      return "已取消";
    case "cleared":
      return "已清理";
    default:
      return "未提交";
  }
}

/** 服务端/worker 的原始错误 → 用户能看懂的下一步 */
function friendlyJobError(err?: string): string {
  const s = String(err || "");
  // 只改写成品超限；帧包超限（80MB）保持原话，别误导成成品问题。
  // 不向用户报具体体积/上限数字：他们看不懂，也反馈不了怎么减。
  if (/成品[^0-9]{0,8}\d+\s*MB/i.test(s) || /成品超过.{0,12}上限/.test(s)) {
    return "成品超出本机型的安装上限，请把流畅度调低一档，或缩短视频后重试。";
  }
  return s || "这次没有制作成功，请稍后重试。";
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
  slotClip?: { win: SlotWindow; box: SpriteBox }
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
    ctx.drawImage(src, -dw / 2 + ox, -dh / 2 + oy, dw, dh);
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
  ctx.drawImage(src, dx, dy, dw, dh);
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener("seeked", finish);
      resolve();
    };
    video.addEventListener("seeked", finish, { once: true });
    try {
      video.currentTime = Math.max(0, t);
    } catch {
      finish();
    }
    // 某些机型 seek 到关键帧附近不触发事件：兜底放行，避免整页卡死
    setTimeout(finish, 1600);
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
  onFrame: (b64: string) => void,
  onProgress: (n: number) => void,
  slotClip?: { win: SlotWindow; box: SpriteBox }
): Promise<void> {
  await seek(video, start);
  // 先让首帧真正解出来，避免抓到黑帧
  await new Promise((r) => setTimeout(r, 60));
  video.muted = true;
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画布不可用");
  const step = duration / count;

  return new Promise<void>((resolve, reject) => {
    let i = 0;
    let done = false;
    let lastProgress = Date.now();
    const finish = () => {
      if (done) return;
      done = true;
      window.clearInterval(guard);
      video.pause();
      resolve();
    };
    const grab = () => {
      drawCropped(
        ctx,
        video,
        video.videoWidth || cw,
        video.videoHeight || ch,
        cw,
        ch,
        zoom,
        panX,
        panY,
        slotClip
      );
      const data = canvas.toDataURL("image/png");
      onFrame(data.slice(data.indexOf(",") + 1));
      i++;
      lastProgress = Date.now();
      onProgress(i);
    };
    const fillToEnd = () => {
      while (i < count) grab();
      finish();
    };
    // 片尾 / 播放被中断时 requestVideoFrameCallback 可能不再回调：
    // 若已完成 >= 80% 则补齐余帧；否则判定为截帧超时，避免产出大段黑屏/静止帧。
    const guard = window.setInterval(() => {
      if (done) return;
      if (Date.now() - lastProgress > 2500) {
        const minOk = Math.max(1, Math.ceil(count * 0.8));
        if (i >= minOk) {
          fillToEnd();
        } else {
          done = true;
          window.clearInterval(guard);
          video.pause();
          reject(new Error(`截帧超时（仅完成 ${i}/${count} 帧），请重试`));
        }
      }
    }, 500);
    const schedule = () => {
      if (done) return;
      const anyV = video as any;
      if (typeof anyV.requestVideoFrameCallback === "function") {
        anyV.requestVideoFrameCallback(() => tick());
      } else {
        requestAnimationFrame(() => tick());
      }
    };
    const atEnd = () =>
      video.ended || video.currentTime >= start + duration - 0.02;
    const tick = () => {
      if (done) return;
      if (i >= count || atEnd()) {
        fillToEnd();
        return;
      }
      const target = start + i * step;
      if (video.currentTime + 0.0005 >= target) {
        video.pause();
        grab();
        if (i >= count || atEnd()) {
          fillToEnd();
          return;
        }
        void video.play().then(schedule).catch(reject);
        return;
      }
      schedule();
    };
    void video.play().then(schedule).catch(reject);
  });
}

/** 视频表盘页统一顶栏高度：与 App.tsx 的 SubPageTopBar（状态栏 + 48px）保持完全一致 */
const TOPBAR_H = "calc(var(--pf-status-bar-h, 38px) + 48px)";

/**
 * 盘坊同款渐进模糊悬浮顶栏：
 * 无遮罩 2 层裁切高度纯渐进模糊底 + 左侧返回 + 屏幕正中 17px 标题。
 * 渲染在滚动容器外面，滚动与回弹都带不走它，内容从模糊底下滑过。
 */
function BlurTopBar({
  title,
  onBackPress,
  right,
}: {
  title: string;
  onBackPress: () => void;
  right?: React.ReactNode;
}) {
  return (
    <div
      className="absolute top-0 left-0 right-0 z-40 pointer-events-none"
      style={{ height: TOPBAR_H }}
    >
      <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
        <span className="pf-frost pf-frost-1" />
        <span className="pf-frost pf-frost-2" />
      </div>
      <div
        className="relative z-40 h-full px-6"
        style={{ paddingTop: "var(--pf-status-bar-h, 38px)" }}
      >
        <div className="relative flex h-11 items-center">
          <button
            type="button"
            onClick={onBackPress}
            aria-label="返回"
            className="pointer-events-auto w-11 h-11 -ml-2.5 rounded-full flex items-center justify-center text-[var(--pf-i-80)] hover:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <CaretLeft className="w-6 h-6 stroke-[2]" />
          </button>
          <span className="pointer-events-none absolute inset-x-12 text-center pf-fs-17 font-bold text-[var(--pf-ink)] tracking-tight leading-none truncate">
            {title}
          </span>
          {right && (
            <div className="pointer-events-auto ml-auto flex items-center shrink-0">
              {right}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function VideoWatchface({
  onBack,
  deviceAddr,
  deviceName,
  deviceModel,
  deviceConnected,
  initialProjectId,
  backGuardRef,
  onInternalDepthChange,
  onInstallPayload,
  onInstalled,
  onOpenPaid,
  showToast,
}: Props) {
  const [screen, setScreen] = useState<Screen>(initialProjectId ? "project" : "home");
  const [projects, setProjects] = useState<Project[]>([]);
  /** style_id → 布局叠层 URL（历史/详情预览用） */
  const [overlayByStyle, setOverlayByStyle] = useState<Record<string, string>>({});
  /** projectId → jobId:status。进过历史记录页的结果不再在入口卡上提示 */
  const [seenJobs, setSeenJobs] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(JOB_SEEN_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  });
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templatesError, setTemplatesError] = useState("");
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [deviceScreen, setDeviceScreen] = useState<[number, number] | null>(null);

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
  const [bgPhotoB64, setBgPhotoB64] = useState("");
  const [bgScale, setBgScale] = useState(1);
  const [bgRot, setBgRot] = useState(0);
  const [bgDx, setBgDx] = useState(0);
  const [bgDy, setBgDy] = useState(0);
  const [bgBlur, setBgBlur] = useState(8);
  const [bgDarken, setBgDarken] = useState(0.3);
  const [bgFlipX, setBgFlipX] = useState(false);
  const [bgFlipY, setBgFlipY] = useState(false);
  const [dragTarget, setDragTarget] = useState<"video" | "bg">("video");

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
  const [count, setCount] = useState(120);
  /** 当前流畅度档位；从历史记录恢复时按每帧率反推，认不出就是自定义 */
  const [quality, setQuality] = useState<QualityKey>("standard");
  const [customCount, setCustomCount] = useState("");
  /** 自定义帧数输入框是否展开（和内容是否为空分开：清空不能把输入框卸载） */
  const [customOpen, setCustomOpen] = useState(false);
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
  const [job, setJob] = useState<{
    id: string;
    status: string;
    error?: string;
  } | null>(null);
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
  const [styleMetaById, setStyleMetaById] = useState<Record<string, Style>>({});
  const [styleMetaReady, setStyleMetaReady] = useState(false);
  const styleMetaRef = useRef<Record<string, Style>>({});
  styleMetaRef.current = styleMetaById;
  /** 模板元数据正在刷新：挡住详情页在旧 map 上抢先拉一遍大体积原素材 */
  const styleMetaLoadingRef = useRef(false);
  /** 历史记录批量管理：勾选模式、已选项目、删除方式弹窗 */
  const [manageMode, setManageMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchDeleteAsk, setBatchDeleteAsk] = useState(false);
  /** 清理表盘文件前确认：删掉后编辑页读不到成品 bin，作品就不能继续编辑了 */
  const [clearBinAsk, setClearBinAsk] = useState(false);
  /** 本次新选的视频还没保存到历史记录（退出编辑页要问一下） */
  const [draftDirty, setDraftDirty] = useState(false);
  const [exitAsk, setExitAsk] = useState(false);
  /** 模板卡片展开状态：样式超过 6 个时默认折叠，按模板 id 记 */
  const [expandedTemplates, setExpandedTemplates] = useState<Record<string, boolean>>({});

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
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bgFileRef = useRef<HTMLInputElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCardRef = useRef<HTMLElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const frameUrlRef = useRef("");
  const dragRef = useRef<{ x: number; y: number; px: number; py: number; target: "video" | "bg" } | null>(null);
  const bgLiveDragRef = useRef<{ dx: number; dy: number } | null>(null);
  const fetchedRef = useRef(false);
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
  /** 退出弹窗是否由 popstate 触发（浏览器历史已退掉一层） */
  const exitPoppedHistoryRef = useRef(false);
  const exitAskRef = useRef(false);
  exitAskRef.current = exitAsk;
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
  const screensRef = useRef<Screen[]>([initialProjectId ? "project" : "home"]);

  const pushScreen = (next: Screen) => {
    if (screensRef.current[screensRef.current.length - 1] === next) return;
    screensRef.current = [...screensRef.current, next];
    // 前进进入新屏 = 从顶部开始；返回走 popScreen，不清位置
    resetScroll(SCREEN_SCROLL_KEYS[next]);
    setScreen(next);
    try {
      window.history.pushState({ panfang: true, route: "video" }, "", "#video");
    } catch {
      /* 无 history：至少页内状态对 */
    }
    onInternalDepthChange?.(1);
  };

  const replaceScreen = (next: Screen) => {
    screensRef.current = [...screensRef.current.slice(0, -1), next];
    // 就地换屏视同前进进入：新屏从顶部开始
    resetScroll(SCREEN_SCROLL_KEYS[next]);
    setScreen(next);
    try {
      window.history.replaceState({ panfang: true, route: "video" }, "", "#video");
    } catch {
      /* 忽略 */
    }
  };

  /** 退一级（popstate 到达时历史已经被系统弹掉，这里只改页内状态与 depth） */
  const popScreen = (): boolean => {
    const stack = screensRef.current;
    if (stack.length <= 1) return false;
    if (!exitConfirmedRef.current && screen === "edit" && draftDirty) {
      if (!hasSource && draftCreatedRef.current) {
        void discardDraft();
      } else if (hasSource) {
        // 不在 popstate 回调里调用 history.pushState（WebView 会把 canGoBack 弄乱）；
        // 同步减少 depth，并记住「历史已弹出一格」，用户选取消/保存失败时再补回历史条目。
        if (!exitAskRef.current) {
          exitPoppedHistoryRef.current = true;
          onInternalDepthChange?.(-1);
          setExitAsk(true);
        }
        return true;
      }
    }
    exitConfirmedRef.current = false;
    exitPoppedHistoryRef.current = false;
    // 从制作进度退出：不回编辑/模板，直接落到历史记录，让用户能看到任务还在跑
    if (screen === "job") {
      const depthBefore = stack.length - 1;
      screensRef.current = ["home", "projects"];
      setScreen("projects");
      onInternalDepthChange?.(1 - depthBefore);
      return true;
    }
    screensRef.current = stack.slice(0, -1);
    setScreen(screensRef.current[screensRef.current.length - 1]);
    onInternalDepthChange?.(-1);
    return true;
  };
  if (backGuardRef) backGuardRef.current = popScreen;

  /** 页内顶栏的返回：真的走一次历史返回，让 guard / popstate 统一处理 */
  const backFromScreen = () => {
    exitPoppedHistoryRef.current = false;
    if (screensRef.current.length <= 1) {
      onBack();
      return;
    }
    try {
      window.history.back();
    } catch {
      popScreen();
    }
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
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = bgBlur > 0.5 ? `blur(${bgBlur.toFixed(1)}px)` : "none";
    ctx.translate(cw / 2 + dx, ch / 2 + dy);
    if (bgRot) ctx.rotate((bgRot * Math.PI) / 180);
    ctx.scale(sc * (bgFlipX ? -1 : 1), sc * (bgFlipY ? -1 : 1));
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    if (bgDarken > 0) {
      ctx.globalAlpha = Math.max(0, Math.min(1, bgDarken));
      ctx.fillStyle = "#000000";
      ctx.fillRect(-img.naturalWidth / 2, -img.naturalHeight / 2, img.naturalWidth, img.naturalHeight);
      ctx.globalAlpha = 1;
    }
    ctx.filter = "none";
    ctx.restore();
  }, [cw, ch, slotConfig, bgMode, bgFill, bgScale, bgRot, bgDx, bgDy, bgBlur, bgDarken, bgFlipX, bgFlipY]);

  useEffect(() => {
    if (screen !== "edit") return;
    drawBgPreview();
  }, [screen, drawBgPreview, bgPhotoUrl]);
  const clipLen = Math.max(0, trimEnd - trimStart);
  const fps = clipLen > 0 ? count / clipLen : 0;
  const fpsBad = fps > 60.001 || (clipLen > 0 && fps < 0.999);
  const durationBad = clipLen > 5.001;
  const maxFrames = clipLen > 0 ? Math.max(1, Math.floor(clipLen * 60)) : 300;
  const isGif = sourceKind === "gif";
  const videoReady = isGif
    ? !!gifDecodedRef.current && duration > 0.01
    : !!videoDim && duration > 0.01;
  /** 编辑页有没有可用素材（视频或动图）；替代原先只看 videoUrl 的判断 */
  const hasSource = isGif ? videoReady : !!videoUrl;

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
    try {
      const v = (await invoke("video_project_list")) as { items?: Project[] };
      const items = Array.isArray(v?.items) ? v.items : [];
      setProjects(items);
      return items;
    } catch (e) {
      // 轮询补下载时不弹 toast，避免断网期间每轮都刷一条
      if (!silent) toastRef.current(String(e), "error");
      return [];
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  /** 当前连接设备下可见的作品；设备未识别时显示全部 */
  const visibleProjects = useMemo(
    () =>
      deviceScreen
        ? projects.filter(
            (p) => p.canvas_w === deviceScreen[0] && p.canvas_h === deviceScreen[1]
          )
        : projects,
    [projects, deviceScreen]
  );

  /** 历史记录里可批量处理的条目：制作中的任务不允许删除，也不可勾选 */
  const selectableIds = useMemo(
    () =>
      visibleProjects
        .filter((p) => !["queued", "running"].includes(p.job_status || ""))
        .map((p) => p.id),
    [visibleProjects]
  );

  // 离开历史记录页或记录清空时，退出管理模式并清掉选择状态
  useEffect(() => {
    if (screen !== "projects" || visibleProjects.length === 0) {
      setManageMode(false);
      setSelectedIds([]);
      setBatchDeleteAsk(false);
    }
  }, [screen, visibleProjects.length]);

  // 记录变化后只保留仍然可选的勾选，避免把已删/进行中的项目带到下一次批量操作
  useEffect(() => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => selectableIds.includes(id));
      return next.length === prev.length ? prev : next;
    });
  }, [selectableIds]);

  /** 服务端已 done 但本地没有 bin（断网/清理过）时手动补下载 */
  const refetchBin = async (p: Project) => {
    if (!invoke) return;
    try {
      await invoke("video_job_fetch", { projectId: p.id });
      const items = await loadProjects();
      const hit = (items || []).find((x) => x.id === p.id);
      if (hit) setProject(hit);
      showToast("成品已重新下载");
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  const loadTemplates = useCallback(async () => {
    if (!invoke) return;
    setLoadingTemplates(true);
    setTemplatesError("");
    try {
      const v = (await invoke("video_templates")) as { items?: Template[] };
      setTemplates(Array.isArray(v?.items) ? v.items : []);
    } catch (e) {
      setTemplatesError(String(e));
    } finally {
      setLoadingTemplates(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
    void loadTemplates();
    const inv = invoke;
    if (inv) {
      void inv("paid_device_screen", {
        model: deviceModel || null,
        addr: deviceAddr || null,
        device: deviceName || null,
      })
        .then((v: any) => {
          const s = v?.screen;
          if (Array.isArray(s) && s.length === 2 && s[0] && s[1]) {
            setDeviceScreen([Number(s[0]), Number(s[1])]);
          }
        })
        .catch(() => {});
    }
    return () => {
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 从爱发电买完回到 App：解锁状态当场刷新，别让用户对着「未解锁」自己找刷新。
  useEffect(() => {
    if (screen !== "templates") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadTemplates();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [screen, loadTemplates]);

  // 首页：补问排队/制作中的任务；已完成但本地没 bin 的也继续补下载（4s→10s→30s 退避）。
  useEffect(() => {
    const inv = invoke;
    if (screen !== "home" || !inv) return;
    let alive = true;
    let timer: number | undefined;
    let fails = 0;
    const nextDelay = () => [4000, 10000, 30000][Math.min(fails, 2)];
    const tick = async () => {
      const items = await loadProjects(true);
      if (!alive) return;
      let ok = true;
      for (const p of items) {
        const active = ["queued", "running"].includes(p.job_status || "");
        const doneNoBin = p.job_status === "done" && !p.has_bin;
        if (!p.job_id || (!active && !doneNoBin)) continue;
        try {
          const v = (await inv("video_job_status", { projectId: p.id })) as any;
          const st = v?.job?.status || "";
          if (st === "done") await inv("video_job_fetch", { projectId: p.id });
          if (!alive) return;
        } catch {
          ok = false;
        }
      }
      if (!alive) return;
      fails = ok ? 0 : fails + 1;
      const fresh = await loadProjects(true);
      if (!alive) return;
      const need = fresh.some(
        (p) =>
          ["queued", "running"].includes(p.job_status || "") ||
          (p.job_status === "done" && !p.has_bin)
      );
      if (need) timer = window.setTimeout(tick, nextDelay());
    };
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      if (timer) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      void tick();
    };
    document.addEventListener("visibilitychange", onVis);
    void tick();
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVis);
      if (timer) window.clearTimeout(timer);
    };
  }, [screen, loadProjects]);

  // 历史/详情/首页预览叠层与样式元数据：进页面时建 style_id → overlay_url 映射，
  // 同时补全 slot_config / frame_colors，老作品也能正确播映双槽与固定相框。
  useEffect(() => {
    const inv = invoke;
    if (!inv || (screen !== "home" && screen !== "projects" && screen !== "project")) return;
    let alive = true;
    // 换页重新拉一次模板：先压回未就绪，详情页会等样式元数据到齐再起播，老作品也不会漏相框/槽位
    styleMetaLoadingRef.current = true;
    setStyleMetaReady(false);
    (async () => {
      try {
        const v = (await inv("video_templates")) as any;
        const map: Record<string, string> = {};
        const metaMap: Record<string, Style> = {};
        for (const t of v?.items || []) {
          for (const s of t.styles || []) {
            if (!s?.id) continue;
            metaMap[s.id] = s as Style;
            if (s.overlay_url) map[s.id] = s.overlay_url;
          }
        }
        if (alive) {
          setOverlayByStyle(map);
          setStyleMetaById(metaMap);
        }
      } catch {
        /* 离线/未登录：不叠层，详情页仍按本地 meta 播映 */
      } finally {
        if (alive) {
          styleMetaLoadingRef.current = false;
          setStyleMetaReady(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [screen, invoke]);

  // 历史记录页：每 4 秒问一次进行中、以及「已完成但还没下下来」的任务。
  // 补下载失败按 4s→10s→30s 退避，回到前台立刻再试；成功后 has_bin 会刷新。
  useEffect(() => {
    const inv = invoke;
    if (screen !== "projects" || !inv) return;
    let alive = true;
    let timer: number | undefined;
    let inflight = false;
    let fails = 0;
    const nextDelay = () => [4000, 10000, 30000][Math.min(fails, 2)];
    const tick = async () => {
      if (inflight) return;
      inflight = true;
      let ok = true;
      let need = false;
      let fetchedAny = false;
      try {
        const items = await loadProjects(true);
        if (!alive) return;
        for (const p of items) {
          const st = p.job_status || "";
          const active = ["queued", "running"].includes(st);
          const doneNoBin = st === "done" && !p.has_bin;
          if (!p.job_id || (!active && !doneNoBin)) continue;
          need = true;
          try {
            const v = (await inv("video_job_status", { projectId: p.id })) as any;
            if (!alive) return;
            if (v?.job?.status === "done" && !p.has_bin) {
              await inv("video_job_fetch", { projectId: p.id });
              fetchedAny = true;
              if (!alive) return;
            }
          } catch {
            ok = false;
          }
        }
        if (!alive) return;
        fails = ok ? 0 : fails + 1;
        if (fetchedAny) await loadProjects(true);
      } finally {
        inflight = false;
      }
      if (alive && need) timer = window.setTimeout(tick, nextDelay());
    };
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      if (timer) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      void tick();
    };
    document.addEventListener("visibilitychange", onVis);
    void tick();
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVis);
      if (timer) window.clearTimeout(timer);
    };
  }, [screen, loadProjects]);

  // 进历史记录页就算「用户已经看到结果」：把已完成/失败的标记写下来，
  // 回到首页时入口卡不再常驻「已完成 / 制作失败」；排队中、制作中不受影响。
  useEffect(() => {
    if (screen !== "projects") return;
    setSeenJobs((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const p of projects) {
        const st = p.job_status || "";
        if (!p.job_id || (st !== "done" && st !== "failed")) continue;
        const key = `${st}:${p.job_id}`;
        if (next[p.id] !== key) {
          next[p.id] = key;
          changed = true;
        }
      }
      if (!changed) return prev;
      try {
        localStorage.setItem(JOB_SEEN_KEY, JSON.stringify(next));
      } catch {
        /* 写不进去时本次会话内仍然生效 */
      }
      return next;
    });
  }, [screen, projects]);

  const openTemplates = () => {
    pushScreen("templates");
    void loadTemplates();
  };

  // 相框预览：切颜色/进编辑页时拉一次 PNG；拉不到就只少一层预览，不影响生成。
  useEffect(() => {
    const inv = invoke;
    const sid = style?.id || "";
    if (!inv || screen !== "edit" || !sid || !frameColor) {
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
      } catch {
        /* 预览失败不报错：成品仍会带相框 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [screen, style?.id, frameColor]);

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

  const startNew = (tpl: Template, st: Style) => {
    if (!tpl.unlocked) {
      if (invoke) void invoke("open_external", { url: tpl.buy_url });
      return;
    }
    setTemplate(tpl);
    setStyle(st);
    setFrameColors(st.frame_colors || []);
    setFrameColor(st.frame_colors?.length ? String(st.frame_colors[0].i) : "");
    // 双槽位：不预设默认照片或纯色，必须由用户主动选
    setBgMode("");
    setBgFill("");
    setBgPhotoUrl("");
    setBgPhotoB64("");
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
    setCount(120);
    setQuality("standard");
    setCustomCount("");
    setCustomOpen(false);
    setMode("once");
    setJob(null);
    fetchedRef.current = false;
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

  const editExisting = async (p: Project, nav: "push" | "replace" = "push") => {
    if (!invoke) return;
    setBusy("正在读取本地视频…");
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
        } catch {
          /* 离线：用本地快照，没有叠层就不显示 */
        }
      }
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
      setBgPhotoB64("");
      bgImgRef.current = null;
      bgLiveDragRef.current = null;
      setDragTarget(p.has_video ? "video" : p.bg_mode === "photo" ? "bg" : "video");
      if (p.bg_mode === "photo" && p.has_bg_photo) {
        try {
          const bp = (await invoke("video_project_get", {
            projectId: p.id,
            kind: "bg_photo",
          })) as { data_b64: string };
          if (bp?.data_b64) {
            const mime = bp.data_b64.startsWith("iVBOR") ? "image/png" : "image/jpeg";
            const durl = `data:${mime};base64,${bp.data_b64}`;
            const im = new Image();
            im.onload = () => drawBgPreview();
            im.src = durl;
            bgImgRef.current = im;
            setBgPhotoB64(bp.data_b64);
            setBgPhotoUrl(durl);
          }
        } catch {
          /* 底图照片未留档时，由用户重选 */
        }
      }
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
      setJob(p.job_id ? { id: p.job_id, status: p.job_status || "queued" } : null);
      fetchedRef.current = false;
      if (p.has_video) {
        const v = (await invoke("video_project_get", {
          projectId: p.id,
          kind: "video",
        })) as { data_b64: string };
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
      showToast(String(e), "error");
    } finally {
      setBusy("");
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
      d || 5,
      Math.max(start + 0.3, Math.min(r?.end ?? Math.min(5, d || 5), start + 5))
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
  const gifViewRef = useRef({ zoom: 1, panX: 0, panY: 0 });
  gifViewRef.current = { zoom, panX, panY };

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
      undefined
    );
  }, []);

  /** GIF 播放：rAF 按真实时间推进播放头，播到片段终点停住 */
  useEffect(() => {
    if (!isGif || !playing) return;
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
  }, [isGif, playing, trimStart, trimEnd, drawGifAt]);

  // 拖动画面、改缩放、切素材后都重画一次当前帧
  useEffect(() => {
    if (!isGif) return;
    drawGifAt(playheadRef.current);
  }, [isGif, gifToken, zoom, panX, panY, drawGifAt]);

  // 离开编辑页就停掉播放：视频元素会被卸载，动图的 rAF 循环也不能继续空转
  useEffect(() => {
    if (screen !== "edit") setPlaying(false);
  }, [screen]);

  /** 为双槽位底图提前落盘一个草稿项目（用户先选底图再选视频时也有地方放图） */
  const buildDraftMeta = (id: string, extra?: Record<string, any>) => ({
    id,
    title: project?.title || videoName || "我的视频表盘",
    template_id: template?.id || project?.template_id || "",
    template_name: template?.name || project?.template_name || "",
    style_id: style?.id || project?.style_id || "",
    style_name: style?.name || project?.style_name || "",
    device_type: style?.device_type || project?.device_type || "",
    canvas_w: cw,
    canvas_h: ch,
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
      showToast("素材超过 80MB，请先在相册里裁剪到 5 秒以内再试", "error");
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
      if (slotConfig) setDragTarget("video");
      setVideoDim(null);
      setDuration(0);
      setPlayhead(0);
      setTlZoom(1);
      setViewStart(0);
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setBusy("");
    }
  };

  /** 选 GIF：解码成逐帧画面，原文件照样落盘留档（历史记录重开时再解一次） */
  const saveGif = async (file: File) => {
    if (!invoke) return;
    if (file.size > MAX_VIDEO_BYTES) {
      showToast("素材超过 80MB，请先在相册里裁剪到 5 秒以内再试", "error");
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
      const end = Math.min(d, 5);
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
      setPlaying(false);
      setPlayhead(0);
      setTlZoom(1);
      setViewStart(0);
      if (slotConfig) setDragTarget("video");
      // 等画布挂载完再画第一帧
      requestAnimationFrame(() => drawGifAt(0));
    } catch (e) {
      showToast(String(e), "error");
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
        showToast(String(err), "error");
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
    prevIm.onload = () => drawBgPreview();
    prevIm.src = durl;
    bgImgRef.current = prevIm;
    setBgMode("photo");
    setBgPhotoB64(b64);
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
      showToast(String(e), "error");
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
      } catch (e) {
        showToast(String(e), "error");
      } finally {
        setBusy("");
      }
      return;
    }
    if (!videoUrl || !videoDim) {
      showToast("请先选择视频", "error");
      return;
    }
    setBusy("正在提取首帧…");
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
    } catch (e) {
      showToast(String(e), "error");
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
    return frameSizeFor(info, 168, 210);
  }, [cw, ch]);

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
    // 点播放/选视频按钮不算拖拽，否则 pointer capture 会把 click 吞掉
    if ((e.target as HTMLElement).closest("button")) return;
    const useBg = slotConfig && dragTarget === "bg" && bgMode === "photo" && !!bgPhotoUrl;
    if (!useBg && !videoDim) {
      if (slotConfig && !bgReady) {
        bgCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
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
    if (fpsBad) {
      showToast(`帧率 ${fps.toFixed(1)} 超过 60，请减少帧数或延长视频`, "error");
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
    setBusy(slotConfig ? "正在合成底层背景…" : "正在抽帧…");
    setProgress(0);
    setKeepScreenOn(true);
    setInstallBackLock(true);
    if (seekTimerRef.current) {
      window.clearTimeout(seekTimerRef.current);
      seekTimerRef.current = undefined;
    }
    try {
      await inv("video_project_update_meta", {
        projectId,
        patchJson: JSON.stringify({
          sprite_w: frameW,
          sprite_h: frameH,
          has_slot: !!slotConfig,
          slot_config: slotConfig,
        }),
      });
      if (slotConfig) {
        const bgParams =
          bgMode === "solid"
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
        await inv("video_compose_bg", {
          projectId,
          canvasW: cw,
          canvasH: ch,
          photoB64: bgMode === "photo" ? bgPhotoB64 || null : null,
          paramsJson: JSON.stringify(bgParams),
        });
        setBusy("正在抽帧…");
      }
      await inv("video_frame_reset", { projectId });
      const total = count;
      let sent = 0;
      let pending: string[] = [];
      let sendError: unknown = null;
      // 最多 2 条并发 IPC 队列，防止 25 批 Base64 同时滞留 WebView/Rust 桥接导致峰值 OOM
      const slots: [Promise<void>, Promise<void>] = [Promise.resolve(), Promise.resolve()];
      let slotIdx = 0;
      const flush = () => {
        if (!pending.length) return;
        const batch = pending;
        pending = [];
        const startIndex = sent;
        sent += batch.length;
        const idx = slotIdx;
        slotIdx = (slotIdx + 1) % slots.length;
        slots[idx] = slots[idx].then(async () => {
          if (sendError) {
            batch.length = 0;
            return;
          }
          try {
            await inv("video_frame_put", { projectId, startIndex, framesB64: batch });
          } catch (e) {
            sendError = sendError || e;
          } finally {
            batch.length = 0;
          }
        });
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
          const t = trimStart + ((i + 0.5) * clipLen) / total;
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
            gifSlotClip
          );
          const durl = canvas.toDataURL("image/png");
          pending.push(durl.slice(durl.indexOf(",") + 1));
          if (pending.length >= 6) flush();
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
          (b64) => {
            pending.push(b64);
            if (pending.length >= 6) flush();
          },
          (n) => setProgress(Math.round((n / total) * 100)),
          slotConfig ? { win: slotConfig.window, box: slotConfig.sprite_box } : undefined
        );
      }
      flush();
      await Promise.all(slots);
      if (sendError) throw sendError;
      setBusy("正在上传帧包…");
      const jobArgs: any = {
        projectId,
        styleId: style.id,
        count,
        fps,
        mode,
        dualSlot: !!slotConfig,
      };
      if (frameColor) jobArgs.frameColor = frameColor;
      const v2 = (await inv("video_job_create", jobArgs)) as any;
      await inv("video_project_update_meta", {
        projectId,
        patchJson: JSON.stringify({
          trim_start: trimStart,
          trim_end: trimEnd,
          zoom,
          pan_x: panX,
          pan_y: panY,
          frame_color: frameColor || "",
          frame_colors: frameColors,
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
      const jobId = v2?.job?.id || "";
      setJob({ id: jobId, status: "queued" });
      fetchedRef.current = false;
      draftCreatedRef.current = false;
      setDraftDirty(false);
      replaceScreen("job");
      void loadProjects();
      showToast("已提交，制作期间可以退出 App");
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setKeepScreenOn(false);
      setInstallBackLock(false);
      setBusy("");
      setProgress(0);
    }
  };

  // 任务页轮询：完成 → 自动下载并保存成品
  useEffect(() => {
    const inv = invoke;
    const jobId = job?.id;
    if (screen !== "job" || !projectId || !jobId || !inv) return;
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const v = (await inv("video_job_status", { projectId })) as any;
        const st = v?.job?.status || "running";
        if (!alive) return;
        setJob({
          id: jobId,
          status: st,
          error: v?.job?.error || "",
        });
        if (st === "done" && !fetchedRef.current) {
          fetchedRef.current = true;
          try {
            await inv("video_job_fetch", { projectId });
            if (!alive) return;
            toastRef.current("视频表盘已生成");
            void loadProjects();
            return;
          } catch (e) {
            // 下载失败（网络抖动/结果刚过期）→ 允许下一轮重试，别把用户卡在「已完成但没文件」
            fetchedRef.current = false;
            toastRef.current(`成品下载失败：${String(e)}`, "error");
          }
        }
        if (st === "failed") {
          toastRef.current(friendlyJobError(v?.job?.error), "error");
          return;
        }
      } catch (e) {
        if (alive) setJob((j) => (j ? { ...j, status: j.status || "running" } : j));
      }
      if (alive) timer = window.setTimeout(tick, 4000);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [screen, projectId, job?.id, invoke, loadProjects]);

  /** 生成按钮的双通道触发：click + pointerup。
   *  部分安卓 WebView 在滚动容器/手势区里会把合成 click 吞掉，pointerup 仍然会到。 */
  const triggerGenerate = () => {
    const now = Date.now();
    if (now - genLockRef.current < 900) return;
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

  const installBin = async (pid: string, binB64?: string) => {
    if (!invoke) return;
    if (!deviceConnected || !deviceAddr) {
      showToast("请先连接手表再安装", "error");
      return;
    }
    const title =
      projects.find((x) => x.id === pid)?.title || project?.title || "视频表盘";
    // 走 App 的正式安装流程：进度条、阶段文案、成功页、失败重试都由那一页负责（仅传 projectId，不经 JS 搬运完整 bin）
    if (onInstallPayload) {
      onInstallPayload({
        addr: deviceAddr,
        b64: binB64,
        projectId: binB64 ? undefined : pid,
        ext: "bin",
        name: title,
        kind: "watchface",
      });
      return;
    }
    // 兜底（浏览器预览/没有宿主回调时）：直接装，不经过正式进度页
    setBusy("正在安装…");
    setInstallBackLock(true);
    setKeepScreenOn(true);
    try {
      if (binB64) {
        await invoke("device_install_payload", {
          addr: deviceAddr,
          dataB64: binB64,
          ext: "bin",
          rewriteWatchfaceId: null,
        });
      } else {
        await invoke("video_project_install", {
          addr: deviceAddr,
          projectId: pid,
        });
      }
      showToast("已安装到手表");
      onInstalled?.();
      void loadProjects();
    } catch (e) {
      showToast(String(e), "error");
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
      const items = await loadProjects();
      const cur = items.find((x) => x.id === pid);
      if (cur) setProject(cur);
    } catch (e) {
      showToast(String(e), "error");
    } finally {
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
    setBusy("正在删除…");
    try {
      // 顺手取消服务端任务；运行中的任务会被服务端拒绝，结果到期自动清理。
      try {
        await invoke("video_job_delete", { projectId: pid });
      } catch {
        /* 没有任务/任务已结束都不影响本地删除 */
      }
      await invoke("video_project_delete", { projectId: pid });
      setConfirmDelete(false);
      showToast("项目已删除");
      backFromScreen();
      void loadProjects();
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setBusy("");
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
      for (const pid of targets) {
        try {
          await invoke("video_job_delete", { projectId: pid });
        } catch {
          /* 没有任务/任务已结束都不影响本地删除 */
        }
        await invoke("video_project_delete", { projectId: pid });
      }
      if (project?.id && targets.includes(project.id)) setProject(null);
      setManageMode(false);
      setSelectedIds([]);
      await loadProjects();
      showToast(`已删除 ${targets.length} 个项目`);
    } catch (e) {
      showToast(String(e), "error");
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
      showToast("已清理，保留了表盘文件");
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setBusy("");
    }
  };

  /** 保存当前草稿到历史记录（视频选的时候已经落盘，这里补参数） */
  const saveDraft = async (): Promise<boolean> => {
    const inv = invoke;
    if (!inv || !projectId) {
      showToast("还没有可保存的素材", "error");
      return false;
    }
    try {
      await inv("video_project_update_meta", {
        projectId,
        patchJson: JSON.stringify({
          title: project?.title || videoName || "我的视频表盘",
          source_kind: sourceKind,
          frame_count: count,
          fps: clipLen > 0 ? count / clipLen : 0,
          mode,
          trim_start: trimStart,
          trim_end: trimEnd,
          zoom,
          pan_x: panX,
          pan_y: panY,
          frame_color: frameColor || "",
          frame_colors: frameColors,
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
      showToast("已保存到历史记录");
      void loadProjects();
      return true;
    } catch (e) {
      showToast(String(e), "error");
      return false;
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
  const cancelExitAsk = () => {
    setExitAsk(false);
    if (exitPoppedHistoryRef.current) {
      exitPoppedHistoryRef.current = false;
      try {
        window.history.pushState({ panfang: true, route: "video" }, "", "#video");
        onInternalDepthChange?.(1);
      } catch {
        /* 忽略 */
      }
    }
  };

  /** 编辑页的返回：有未保存草稿先问；只选了底图没选素材时静默清理空草稿 */
  const requestLeaveEdit = () => {
    if (hasSource && draftDirty) {
      exitPoppedHistoryRef.current = false;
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
    // 先收起弹窗：保存要走异步，避免用户连点两次把返回多退一级
    setExitAsk(false);
    if (mode === "save") {
      const ok = await saveDraft();
      if (!ok) {
        if (exitPoppedHistoryRef.current) {
          exitPoppedHistoryRef.current = false;
          try {
            window.history.pushState({ panfang: true, route: "video" }, "", "#video");
            onInternalDepthChange?.(1);
          } catch {
            /* 忽略 */
          }
        }
        return;
      }
    } else {
      await discardDraft();
    }
    if (exitPoppedHistoryRef.current) {
      exitPoppedHistoryRef.current = false;
      const stack = screensRef.current;
      if (stack.length > 1) {
        const next = stack.slice(0, -1);
        screensRef.current = next;
        setScreen(next[next.length - 1]);
      }
      return;
    }
    exitConfirmedRef.current = true;
    try {
      window.history.back();
    } catch {
      exitConfirmedRef.current = false;
      popScreen();
    }
  };

  const openJob = (p: Project) => {
    if (!p.job_id) return;
    setProject(p);
    setProjectId(p.id);
    setJob({ id: p.job_id, status: p.job_status || "queued", error: p.job_error });
    fetchedRef.current = false;
    pushScreen("job");
  };

  // ---------------------------------------------------------------- 小部件

  const Empty = ({ text }: { text: string }) => (
    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-6 text-center">
      <p className="pf-fs-13 font-medium text-[var(--pf-i-40)]">{text}</p>
    </div>
  );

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
      screen !== "project" ||
      !proj ||
      !inv ||
      !proj.has_video ||
      !styleMetaReady ||
      styleMetaLoadingRef.current
    ) {
      return;
    }

    const meta = proj.style_id ? styleMetaRef.current[proj.style_id] : undefined;
    const effSlot = proj.slot_config || meta?.slot_config || null;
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
    screen,
    project?.id,
    project?.has_video,
    project?.source_kind,
    project?.style_id,
    project?.frame_color,
    project?.slot_config,
    project?.has_slot,
    project?.bg_mode,
    project?.bg_fill,
    styleMetaReady,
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
      drawCropped(ctx, f.canvas, decoded.width, decoded.height, cv.width, cv.height, z, px, py);
    };
    if (detailGifTimeRef.current < start || detailGifTimeRef.current >= clipEnd) {
      detailGifTimeRef.current = start;
    }
    draw(detailGifTimeRef.current);
    if (!detailPlaying) return;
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
    detailGifToken,
    detailLiveReady,
    detailPlaying,
    project?.id,
    project?.trim_start,
    project?.trim_end,
    project?.zoom,
    project?.pan_x,
    project?.pan_y,
  ]);

  // 详情页 MP4：合成层全部就绪后才开始播，播放状态与 <video> 元素保持一致
  useEffect(() => {
    if (screen !== "project") return;
    const v = detailVideoRef.current;
    if (!v || !detailVideoReady) return;
    if (!detailLiveReady) {
      v.pause();
      return;
    }
    if (detailPlaying) void v.play().catch(() => {});
    else v.pause();
  }, [screen, detailPlaying, detailVideoReady, detailLiveReady, detailVideoUrl]);

  if (screen === "home") {
    // 入口卡上的任务状态：取最近更新的、提交过制作的记录；
    // 结果性状态（已完成/失败）只在用户还没进作品集看过时提示
    const latestJob = projects.find((p) => !!p.job_id);
    const latestStatus = latestJob?.job_status || "";
    const latestActive = ["queued", "running"].includes(latestStatus);
    const latestTerminal = latestStatus === "done" || latestStatus === "failed";
    const latestSeen =
      !!latestJob && seenJobs[latestJob.id] === `${latestStatus}:${latestJob.job_id || ""}`;
    const showJobBadge = latestActive || (latestTerminal && !latestSeen);
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] page-enter-anim select-none relative">
        <BlurTopBar title="视频表盘" onBackPress={onBack} />

        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div
            ref={homeScroll.ref}
            onScroll={homeScroll.onScroll}
            data-rb="y"
            data-rb-always="1"
            className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-10"
          >
            <div className="min-h-full flex flex-col justify-center gap-3.5">
              <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                <div className="w-12 h-12 rounded-2xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center">
                  <VideoCamera className="w-6 h-6" />
                </div>
                <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight mt-4">
                  制作视频表盘
                </h2>
                <button
                  type="button"
                  onClick={openTemplates}
                  className="mt-4 w-full h-12 rounded-2xl bg-[var(--pf-primary-solid)] text-white pf-fs-16 font-bold active:scale-[0.99] transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <Plus className="w-5 h-5 stroke-[2.4]" />
                  开始制作
                </button>
              </div>

              <button
                type="button"
                onClick={() => pushScreen("projects")}
                className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex items-center gap-3.5 active:scale-[0.99] transition-all cursor-pointer shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
              >
                <div className="w-12 h-12 rounded-2xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                  <FilmStrip className="w-6 h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="pf-fs-17 font-bold text-[var(--pf-ink)] leading-snug tracking-tight">
                    我的作品
                  </h3>
                  <p className="pf-fs-12 font-medium text-[var(--pf-i-40)] mt-0.5 truncate">
                    {visibleProjects.length > 0 ? `${visibleProjects.length} 个` : "暂无作品"}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {showJobBadge && (
                    <span
                      className={`flex items-center gap-1 pf-fs-12 font-bold ${
                        latestActive
                          ? "text-[var(--pf-primary)]"
                          : latestStatus === "done"
                            ? "text-[var(--pf-ok)]"
                            : "text-[var(--pf-danger)]"
                      }`}
                    >
                      {latestActive && <ArrowClockwise className="w-3.5 h-3.5 animate-spin" />}
                      {statusLabel(latestStatus)}
                    </span>
                  )}
                  <CaretRight className="w-5 h-5 text-[var(--pf-i-25)] stroke-[2]" />
                </div>
              </button>
            </div>
          </div>
        </div>

        {busy && (
          <div className="fixed inset-0 z-[80] bg-[var(--pf-mask-soft)] flex items-center justify-center px-8">
            <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl px-5 py-4 flex items-center gap-3 shadow-xl">
              <ArrowClockwise className="w-5 h-5 text-[var(--pf-primary)] animate-spin" />
              <span className="pf-fs-14 font-bold text-[var(--pf-ink)]">{busy}</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- 历史记录

  if (screen === "projects") {
    const allSelected =
      selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));
    const selectedBytes = visibleProjects
      .filter((p) => selectedIds.includes(p.id))
      .reduce(
        (n, p) => n + (p.video_size || 0) + (p.frames_size || 0) + (p.bin_size || 0),
        0
      );
    // 「我的作品」统一 3 列：所有设备（含胶囊屏）都按 3 列撑满，单格再按作品自身屏幕比例等比缩放
    const availW = Math.min(typeof window !== "undefined" ? window.innerWidth : 393, 430) - 28;
    const cellMaxW = Math.max(84, Math.floor((availW - 2 * 12) / 3) - 4);
    const gridClass = "grid grid-cols-3 items-start gap-x-3 gap-y-4";

    const renderProjectCard = (p: Project) => {
      const active = ["queued", "running"].includes(p.job_status || "");
      const failed = p.job_status === "failed";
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
      const overlayRel = p.style_id ? overlayByStyle[p.style_id] : "";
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
              showToast("制作中的项目暂不支持删除", "error");
              return;
            }
            setSelectedIds((prev) =>
              prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
            );
          }}
          className="relative w-full min-w-0 flex flex-col items-center active:scale-[0.98] transition-all cursor-pointer"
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
                  {p.preview_b64 && p.style_id && overlaySrc && (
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

            {manageMode && (
              <span className="absolute top-1 right-1 z-10">
                {active ? (
                  <span className="block w-5 h-5 rounded-full border border-white/60 bg-black/25" />
                ) : isChecked ? (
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

          {active && (
            <div
              className="mt-1.5 h-[3px] rounded-full bg-[var(--pf-bg-10)] overflow-hidden"
              style={{ width: cardFrame.w }}
            >
              <div className="wf-indeterminate h-full w-1/3 rounded-full bg-[var(--pf-primary)]" />
            </div>
          )}
          {failed && !active && (
            <span className="pf-fs-10 font-bold text-[var(--pf-danger)] mt-1">失败</span>
          )}
          {manageMode && (
            <span className="pf-fs-10 font-medium text-[var(--pf-i-40)] mt-1 max-w-full truncate">
              {fmtSize(total)}
            </span>
          )}
        </button>
      );
    };
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] page-enter-anim select-none relative">
        <BlurTopBar
          title="我的作品"
          onBackPress={backFromScreen}
          right={
            !loadingProjects && visibleProjects.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  if (manageMode) {
                    setManageMode(false);
                    setSelectedIds([]);
                    return;
                  }
                  setSelectedIds(selectableIds);
                  setManageMode(true);
                }}
                className={`-mr-1 h-8 px-3 rounded-full whitespace-nowrap pf-fs-12 font-bold cursor-pointer active:scale-95 transition-all ${
                  manageMode
                    ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                    : "bg-[var(--pf-bg-5)] text-[var(--pf-i-70)]"
                }`}
              >
                {manageMode ? "完成" : "管理"}
              </button>
            ) : undefined
          }
        />

        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div
            ref={projectsScroll.ref}
            onScroll={projectsScroll.onScroll}
            data-rb="y"
            data-rb-always="1"
            className="h-full overflow-y-auto no-scrollbar subpage-top px-3.5 pb-10"
          >
          {loadingProjects ? (
            <Empty text="读取中…" />
          ) : visibleProjects.length === 0 ? (
            <div className="py-20 flex flex-col items-center justify-center gap-4">
              <button
                type="button"
                onClick={openTemplates}
                aria-label="制作视频表盘"
                className="w-20 h-28 rounded-3xl border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-card)] text-[var(--pf-i-40)] flex items-center justify-center active:scale-95 transition-all cursor-pointer"
              >
                <Plus className="w-7 h-7 stroke-[2]" />
              </button>
            </div>
          ) : (
            <div className={gridClass}>
              {visibleProjects.map(renderProjectCard)}
            </div>
          )}
          </div>
        </div>

        {manageMode && !loadingProjects && visibleProjects.length > 0 && (
          <div
            data-pf-bottombar
            className="px-6 pt-2.5 safe-bottom-panel bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] shrink-0 z-30 flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSelectedIds(allSelected ? [] : selectableIds)}
                className="h-8 px-3 rounded-full bg-[var(--pf-bg-5)] pf-fs-12 font-bold text-[var(--pf-ink)] cursor-pointer active:scale-95"
              >
                {allSelected ? "取消全选" : "全选"}
              </button>
              <span className="pf-fs-12 font-medium text-[var(--pf-i-45)]">
                {`已选 ${selectedIds.length} 项${
                  selectedBytes > 0 ? `，${fmtSize(selectedBytes)}` : ""
                }`}
              </span>
            </div>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => setBatchDeleteAsk(true)}
              className={`w-full h-12 rounded-2xl pf-fs-16 font-bold transition-all ${
                selectedIds.length === 0
                  ? "bg-[var(--pf-bg-10)] text-[var(--pf-i-25)]"
                  : "bg-[var(--pf-danger-solid)] text-white cursor-pointer active:scale-[0.99]"
              }`}
            >
              {selectedIds.length > 0 ? `删除（${selectedIds.length}）` : "删除"}
            </button>
          </div>
        )}

        {batchDeleteAsk && selectedIds.length > 0 && (
          <div
            className="fixed inset-0 z-[90] bg-[var(--pf-mask)] flex items-end justify-center px-4 pb-6"
            onClick={() => setBatchDeleteAsk(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="pf-fs-18 font-bold text-[var(--pf-ink)]">
                删除 {selectedIds.length} 个项目
              </h3>
              <div className="flex flex-col gap-2.5 mt-4">
                <button
                  type="button"
                  onClick={() => void batchDeleteAll()}
                  className="rounded-2xl py-3 px-4 bg-[var(--pf-danger-solid)] text-white cursor-pointer active:scale-[0.99]"
                >
                  <div className="pf-fs-15 font-bold">完全删除</div>
                  <div className="pf-fs-11 opacity-85 mt-0.5">
                    删除视频、序列帧包与表盘文件
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void batchKeepBin()}
                  className="rounded-2xl py-3 px-4 bg-[var(--pf-primary-10)] text-[var(--pf-primary)] cursor-pointer active:scale-[0.99]"
                >
                  <div className="pf-fs-15 font-bold">仅保留表盘文件</div>
                  <div className="pf-fs-11 opacity-80 mt-0.5">
                    删除视频与序列帧包，保留表盘文件以便安装
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setBatchDeleteAsk(false)}
                  className="h-11 rounded-2xl bg-[var(--pf-bg-5)] pf-fs-14 font-bold text-[var(--pf-i-65)] cursor-pointer"
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        )}

        {busy && (
          <div className="fixed inset-0 z-[80] bg-[var(--pf-mask-soft)] flex items-center justify-center px-8">
            <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl px-5 py-4 flex items-center gap-3 shadow-xl">
              <ArrowClockwise className="w-5 h-5 text-[var(--pf-primary)] animate-spin" />
              <span className="pf-fs-14 font-bold text-[var(--pf-ink)]">{busy}</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- 模板列表

  if (screen === "templates") {
    // 只给当前设备能用的样式（画布一致）；认不出设备时不筛，交给用户判断。
    const shownTemplates = deviceScreen
      ? templates
          .map((t) => ({
            ...t,
            styles: t.styles.filter(
              (s) => s.canvas_w === deviceScreen[0] && s.canvas_h === deviceScreen[1]
            ),
          }))
          .filter((t) => t.styles.length > 0)
      : templates;
    // 全部模板都没解锁：顶部只留一条状态 + 一个购买动作，卡片照常展示（能看见就是卖点）
    const allLocked = shownTemplates.length > 0 && shownTemplates.every((t) => !t.unlocked);
    const buyUrl = shownTemplates.find((t) => !t.unlocked)?.buy_url || "https://afdian.com/a/Hobjl";
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] page-enter-anim select-none relative">
        <BlurTopBar title="选择模板" onBackPress={backFromScreen} />
        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div
            ref={templatesScroll.ref}
            onScroll={templatesScroll.onScroll}
            data-rb="y"
            data-rb-always="1"
            className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-10"
          >
        {loadingTemplates ? (
          <Empty text="正在读取模板…" />
        ) : templatesError ? (
          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 text-center">
            <p className="pf-fs-13 font-medium text-[var(--pf-i-45)]">{templatesError}</p>
            <button
              type="button"
              onClick={() => {
                if (templatesError.includes("绑定")) onOpenPaid();
                else void loadTemplates();
              }}
              className="mt-3 h-11 px-5 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-14 font-bold cursor-pointer"
            >
              {templatesError.includes("绑定") ? "去绑定爱发电" : "重试"}
            </button>
          </div>
        ) : shownTemplates.length === 0 ? (
          <Empty
            text={
              deviceScreen
                ? `当前设备（${deviceScreen[0]}×${deviceScreen[1]}）还没有可用的视频表盘模板。`
                : "还没有可用的视频表盘模板。"
            }
          />
        ) : (
          <div className="flex flex-col gap-4">
            {allLocked && (
              <div className="flex items-center justify-between gap-3 bg-[var(--pf-card)] pf-card-border rounded-2xl px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <LockSimple className="w-4 h-4 shrink-0 text-[var(--pf-amber)]" />
                  <span className="pf-fs-14 font-bold text-[var(--pf-ink)] truncate">未解锁</span>
                </div>
                <button
                  type="button"
                  onClick={() => invoke && void invoke("open_external", { url: buyUrl })}
                  className="h-9 px-4 shrink-0 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-13 font-bold active:scale-95 transition-all cursor-pointer"
                >
                  去爱发电购买
                </button>
              </div>
            )}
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
                      <h3 className="pf-fs-17 font-bold text-[var(--pf-ink)] truncate">
                        {tpl.name}
                      </h3>
                      <p className="pf-fs-12 font-medium text-[var(--pf-i-40)] mt-0.5 truncate">
                        {tpl.styles.length} 种样式
                      </p>
                    </div>
                    {tpl.unlocked ? (
                      <CheckCircle className="w-5 h-5 shrink-0 text-[var(--pf-ok)]" />
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          invoke &&
                          void invoke("open_external", { url: tpl.buy_url || buyUrl })
                        }
                        className="h-8 px-3.5 shrink-0 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-12 font-bold active:scale-95 transition-all cursor-pointer"
                      >
                        去解锁
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-x-3 gap-y-4">
                    {visibleStyles.map((st) => {
                      const thumb = styleThumbSize(st.canvas_w, st.canvas_h);
                      const imgScale = previewImageScale([st.canvas_w, st.canvas_h]);
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            if (tpl.unlocked) {
                              startNew(tpl, st);
                            } else if (invoke) {
                              void invoke("open_external", { url: tpl.buy_url || buyUrl });
                            }
                          }}
                          className="min-w-0 flex flex-col items-center gap-1.5 active:scale-[0.97] transition-transform cursor-pointer"
                        >
                          <span className="flex h-[116px] w-full items-center justify-center">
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
                              {!tpl.unlocked && (
                                <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[var(--pf-card)] pf-card-border shadow-[0_1px_3px_rgba(0,0,0,0.12)] text-[var(--pf-i-45)] flex items-center justify-center z-10">
                                  <LockSimple className="w-3 h-3" />
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="w-full text-center pf-fs-12 font-semibold text-[var(--pf-ink)] truncate">
                            {st.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTemplates((prev) => ({
                          ...prev,
                          [tpl.id]: !prev[tpl.id],
                        }))
                      }
                      className="self-center h-8 px-3 rounded-full text-[var(--pf-primary)] pf-fs-12 font-semibold active:opacity-60 transition-opacity cursor-pointer"
                    >
                      {expanded ? "收起" : `展开其余 ${hiddenCount} 个样式`}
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
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] page-enter-anim select-none relative">
        <BlurTopBar
          title={project ? "继续制作" : "制作视频表盘"}
          onBackPress={requestLeaveEdit}
          right={
            <button
              type="button"
              disabled={!hasSource || !projectId || !!busy}
              onClick={() => void saveDraft()}
              className={`h-8 px-3 rounded-full pf-fs-12 font-bold whitespace-nowrap transition-all ${
                !hasSource || !projectId || busy
                  ? "bg-[var(--pf-bg-5)] text-[var(--pf-i-25)]"
                  : "bg-[var(--pf-primary-solid)] text-white cursor-pointer active:scale-95"
              }`}
            >
              保存
            </button>
          }
        />

        {/* 顶部固定：设备预览（往下滚不会把画布带走）；顶部留出顶栏高度，避免被模糊层盖住 */}
        <div className="shrink-0 subpage-top px-4 pb-1 relative z-10">
          <DialPreviewFrame
            frameRef={cropRef}
            screen={[cw, ch]}
            width={previewFrame.w}
            height={previewFrame.h}
            className="mx-auto"
            innerClassName={slotConfig && !bgReady ? "" : "bg-black"}
            innerStyle={
              slotConfig && !bgReady
                ? {
                    backgroundColor: "#e5e7eb",
                    backgroundImage:
                      "linear-gradient(45deg, #d1d5db 25%, transparent 25%), linear-gradient(-45deg, #d1d5db 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #d1d5db 75%), linear-gradient(-45deg, transparent 75%, #d1d5db 75%)",
                    backgroundSize: "16px 16px",
                    backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
                  }
                : undefined
            }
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
            {slotConfig ? (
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
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 text-white/80 bg-black/35 cursor-pointer"
                  >
                    <VideoCamera className="w-7 h-7" />
                    <span className="pf-fs-13 font-bold">选择框内素材</span>
                    <span className="pf-fs-10 font-medium text-white/60">5 秒以内</span>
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
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/70 cursor-pointer"
              >
                <VideoCamera className="w-8 h-8" />
                <span className="pf-fs-14 font-bold">选择素材</span>
                <span className="pf-fs-11 font-medium text-white/40">
                  视频、动图或实况照片，5 秒以内
                </span>
              </button>
            )}
            {(hasSource || slotConfig) && framePreviewUrl && (
              <img
                src={framePreviewUrl}
                alt=""
                draggable={false}
                className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
              />
            )}
            {(hasSource || slotConfig) && overlayUrl && (
              <img
                src={overlayUrl}
                alt=""
                draggable={false}
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
                className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
              />
            )}
          </DialPreviewFrame>

          {slotConfig ? (
            <div className="mt-1.5 flex items-center justify-center gap-2">
              <div className="inline-flex rounded-full bg-[var(--pf-bg-5)] p-0.5">
                <button
                  type="button"
                  onClick={() => setDragTarget("video")}
                  className={`h-6 px-3 rounded-full pf-fs-11 font-semibold transition-all cursor-pointer ${
                    dragTarget === "video"
                      ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm"
                      : "text-[var(--pf-i-50)]"
                  }`}
                >
                  拖动视频
                </button>
                <button
                  type="button"
                  disabled={bgMode !== "photo" || !bgPhotoUrl}
                  onClick={() => setDragTarget("bg")}
                  className={`h-6 px-3 rounded-full pf-fs-11 font-semibold transition-all ${
                    bgMode !== "photo" || !bgPhotoUrl
                      ? "text-[var(--pf-i-25)]"
                      : dragTarget === "bg"
                      ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm cursor-pointer"
                      : "text-[var(--pf-i-50)] cursor-pointer"
                  }`}
                >
                  拖动底图
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-1.5 text-center pf-fs-11 font-medium text-[var(--pf-i-35)]">
              {frameColors.length > 0
                ? "拖动画面调整位置（相框外的画面会被遮住）"
                : "拖动画面调整位置"}
            </p>
          )}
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

        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div
            data-rb="y"
            data-rb-always="1"
            className="h-full overflow-y-auto overflow-x-hidden no-scrollbar px-4 pt-1 pb-4"
            style={{ touchAction: "pan-y" }}
          >
            <div className="flex flex-col gap-3">
              {(slotConfig || hasSource) && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="w-full bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 flex items-center justify-between active:scale-[0.99] transition-all cursor-pointer shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                      <VideoCamera className="w-5 h-5" />
                    </div>
                    {hasSource ? (
                      <div className="min-w-0 text-left">
                        <p className="pf-fs-15 font-bold text-[var(--pf-ink)]">更换素材</p>
                        <p className="pf-fs-12 font-medium text-[var(--pf-i-40)] mt-0.5 truncate">
                          {videoName || "已选素材"}
                        </p>
                      </div>
                    ) : (
                      <p className="pf-fs-15 font-bold text-[var(--pf-ink)]">选择框内素材</p>
                    )}
                  </div>
                  <CaretRight className="w-5 h-5 text-[var(--pf-i-20)] shrink-0" />
                </button>
              )}

              {slotConfig && (
                <section
                  ref={bgCardRef}
                  className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="pf-fs-16 font-bold text-[var(--pf-ink)] flex items-center gap-2">
                      <ImageIcon className="w-4 h-4 text-[var(--pf-primary)]" />
                      底部背景
                    </h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-full pf-fs-11 font-bold ${
                        bgReady
                          ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                          : "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]"
                      }`}
                    >
                      {bgReady ? (bgMode === "solid" ? "纯色已选" : "照片已选") : "必选"}
                    </span>
                  </div>

                  <div className="flex rounded-full bg-[var(--pf-bg-5)] p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setBgMode("photo");
                        if (bgPhotoUrl) setDragTarget("bg");
                      }}
                      className={`flex-1 h-9 rounded-full pf-fs-13 font-semibold transition-all cursor-pointer ${
                        bgMode === "photo"
                          ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm"
                          : "text-[var(--pf-i-50)]"
                      }`}
                    >
                      选照片
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBgMode("solid");
                        setDragTarget("video");
                      }}
                      className={`flex-1 h-9 rounded-full pf-fs-13 font-semibold transition-all cursor-pointer ${
                        bgMode === "solid"
                          ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm"
                          : "text-[var(--pf-i-50)]"
                      }`}
                    >
                      纯色背景
                    </button>
                  </div>

                  {bgMode === "photo" &&
                    (bgPhotoUrl ? (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void extractVideoFirstFrameAsBg()}
                            className={`flex-1 h-11 rounded-xl pf-fs-13 font-bold transition-all cursor-pointer ${
                              videoReady
                                ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] active:scale-[0.98]"
                                : "bg-[var(--pf-bg-4)] text-[var(--pf-i-30)]"
                            }`}
                          >
                            提取首帧
                          </button>
                          <button
                            type="button"
                            onClick={() => bgFileRef.current?.click()}
                            className="flex-1 h-11 rounded-xl bg-[var(--pf-bg-4)] hover:bg-[var(--pf-bg-8)] pf-fs-13 font-bold text-[var(--pf-ink)] active:scale-[0.98] transition-all cursor-pointer"
                          >
                            更换底图
                          </button>
                        </div>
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
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setBgFlipX((v) => !v)}
                            className={`flex-1 h-9 rounded-xl pf-fs-12 font-semibold transition-all cursor-pointer ${
                              bgFlipX
                                ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                                : "bg-[var(--pf-bg-4)] text-[var(--pf-i-55)]"
                            }`}
                          >
                            水平翻转
                          </button>
                          <button
                            type="button"
                            onClick={() => setBgFlipY((v) => !v)}
                            className={`flex-1 h-9 rounded-xl pf-fs-12 font-semibold transition-all cursor-pointer ${
                              bgFlipY
                                ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                                : "bg-[var(--pf-bg-4)] text-[var(--pf-i-55)]"
                            }`}
                          >
                            垂直翻转
                          </button>
                        </div>
                        <button
                          type="button"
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
                          className="w-full h-10 rounded-xl bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] active:scale-[0.99] transition-all pf-fs-13 font-semibold text-[var(--pf-i-55)] cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <ArrowCounterClockwise className="w-4 h-4" />
                          恢复默认
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => void extractVideoFirstFrameAsBg()}
                          className={`h-24 rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer ${
                            videoReady
                              ? "border border-[var(--pf-primary-25)] bg-[var(--pf-primary-10)] text-[var(--pf-primary)] active:scale-[0.98]"
                              : "border border-[var(--pf-bd-10)] bg-[var(--pf-bg-3)] text-[var(--pf-i-30)]"
                          }`}
                        >
                          <FilmStrip className="w-6 h-6" />
                          <span className="pf-fs-13 font-semibold">提取首帧</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => bgFileRef.current?.click()}
                          className="h-24 rounded-2xl border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-bg-2)] flex flex-col items-center justify-center gap-1.5 text-[var(--pf-i-45)] active:scale-[0.98] transition-transform cursor-pointer"
                        >
                          <Plus className="w-6 h-6" />
                          <span className="pf-fs-13 font-semibold">选择照片</span>
                        </button>
                      </div>
                    ))}

                  {bgMode === "solid" && (
                    <div className="flex flex-col gap-3">
                      {slotConfig.solid_colors && slotConfig.solid_colors.length > 0 && (
                        <div className="grid grid-cols-6 gap-x-3 gap-y-3 justify-items-center px-1 py-1">
                          {slotConfig.solid_colors.map((hex) => {
                            const active = bgFill.toLowerCase() === hex.toLowerCase();
                            return (
                              <button
                                key={hex}
                                type="button"
                                title={hex}
                                onClick={() => setBgFill(hex.toUpperCase())}
                                className={`w-9 h-9 rounded-full transition-all cursor-pointer ${
                                  active
                                    ? "ring-2 ring-[var(--pf-primary)] ring-offset-2 ring-offset-[var(--pf-card)]"
                                    : "ring-1 ring-[var(--pf-bd-10)]"
                                }`}
                                style={{ background: hex }}
                              />
                            );
                          })}
                        </div>
                      )}
                      <div className="rounded-2xl bg-[var(--pf-bg-3)] p-3">
                        <GenCustomColorPanel
                          value={bgFill}
                          onChange={(hex) => setBgFill(hex)}
                          placeholder="自定义颜色"
                        />
                      </div>
                    </div>
                  )}
                </section>
              )}

              <section className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 flex flex-col gap-3 overflow-hidden">
                <div className="flex items-center justify-between">
                  <h3 className="pf-fs-16 font-bold text-[var(--pf-ink)] flex items-center gap-2">
                    <Scissors className="w-4 h-4 text-[var(--pf-primary)]" />
                    截取片段
                  </h3>
                  <span className="pf-fs-12 font-bold text-[var(--pf-i-40)]">
                    {duration > 0
                      ? tlZoom > 1.01
                        ? `${tlZoom.toFixed(1)}x，已选 ${fmtTime(clipLen)}`
                        : `已选 ${fmtTime(clipLen)}`
                      : "—"}
                  </span>
                </div>

                {/* 轨道：缩略图 + 选区；单指拖选区/平移，双指缩放 */}
                <div
                  ref={trimTrackRef}
                  data-no-rb="1"
                  className="relative h-14 rounded-xl bg-[var(--pf-bg-6)]"
                  style={{ touchAction: "none" }}
                  onPointerDown={onTrackDown}
                  onPointerMove={onTrackMove}
                  onPointerUp={onTrackUp}
                  onPointerCancel={onTrackUp}
                >
                  <div className="absolute inset-0 rounded-xl overflow-hidden">
                    {/* 序列帧：16 格铺满当前视野，放大后按新视野重新取帧 */}
                    <div className="absolute inset-0 flex h-full">
                      {Array.from({ length: THUMB_TILES }).map((_, i) => {
                        const src = tiles[i]?.src;
                        return src ? (
                          <img key={i} src={src} alt="" className="h-full flex-1 object-cover" />
                        ) : (
                          <div key={i} className="h-full flex-1 bg-[var(--pf-bg-5)]" />
                        );
                      })}
                    </div>

                    {/* 选区外压暗（全部裁在轨道里，蓝色不会跑到外面） */}
                    <div
                      className="absolute inset-y-0 left-0 bg-[var(--pf-mask-soft)]"
                      style={{ width: `${Math.max(0, Math.min(100, startPct))}%` }}
                    />
                    <div
                      className="absolute inset-y-0 right-0 bg-[var(--pf-mask-soft)]"
                      style={{
                        width: `${Math.max(0, 100 - Math.max(0, Math.min(100, endPct)))}%`,
                      }}
                    />
                    <div
                      className="absolute inset-y-0 bg-[var(--pf-primary-20)]"
                      style={{
                        left: `${startPct}%`,
                        width: `${Math.max(0, endPct - startPct)}%`,
                      }}
                    />
                    <div
                      className="absolute inset-y-0 w-0.5 bg-[var(--pf-primary-solid)]"
                      style={{ left: `${startPct}%` }}
                    />
                    <div
                      className="absolute inset-y-0 w-0.5 bg-[var(--pf-primary-solid)]"
                      style={{ left: `${endPct}%` }}
                    />
                    <div
                      className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.2)]"
                      style={{ left: `${playPct}%` }}
                    />
                  </div>

                  {/* 两端把手（在裁切层外面，靠边也不会被切掉） */}
                  {(["start", "end"] as const).map((which) => {
                    const pct = which === "start" ? startPct : endPct;
                    const inView = pct >= -0.5 && pct <= 100.5;
                    if (duration <= 0 || !inView) return null;
                    return (
                      <div
                        key={which}
                        role="slider"
                        aria-valuemin={0}
                        aria-valuemax={duration}
                        aria-valuenow={which === "start" ? trimStart : trimEnd}
                        onPointerDown={onTrimDown(which)}
                        onPointerMove={onTrimMove}
                        onPointerUp={onTrimUp}
                        onPointerCancel={onTrimUp}
                        className="absolute inset-y-0 w-6 -translate-x-1/2 flex items-center justify-center cursor-grab active:cursor-grabbing"
                        style={{
                          left: `${pct}%`,
                          touchAction: "none",
                        }}
                      >
                        <div className="w-3.5 h-10 rounded-md bg-white shadow-[0_1px_4px_rgba(0,0,0,0.22)] flex items-center justify-center">
                          <div className="w-0.5 h-4 rounded-full bg-[var(--pf-primary-solid)]" />
                        </div>
                      </div>
                    );
                  })}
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
                        ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] active:scale-95 active:bg-[var(--pf-primary-20)] cursor-pointer"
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
                  <span className="w-[84px] shrink-0 text-right pf-fs-11 font-mono font-medium text-[var(--pf-i-40)] tabular-nums">
                    {fmtTime(Math.min(clipLen, Math.max(0, playhead - trimStart)))} / {fmtTime(clipLen)}
                  </span>
                </div>
              </section>

              <section className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4">
                <GenSlider
                  icon={<ArrowsOutSimple className="w-4 h-4" />}
                  label="缩放"
                  value={zoom}
                  ctl={{ default: 1, min: 1, max: 3, step: 0.01, adjustable: true }}
                  text={`${zoom.toFixed(2)}x`}
                  onChange={(v) => setZoom(v)}
                  disabled={!videoDim}
                />
              </section>

              {frameColors.length > 1 && (
                <section className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 flex flex-col gap-3">
                  <h3 className="pf-fs-16 font-bold text-[var(--pf-ink)] flex items-center gap-2">
                    <Palette className="w-4 h-4 text-[var(--pf-primary)]" />
                    相框颜色
                  </h3>
                  <div className="grid grid-cols-6 gap-x-3 gap-y-3.5 justify-items-center px-1 py-1">
                    {frameColors.map((c) => {
                      const active = String(c.i) === frameColor;
                      return (
                        <button
                          key={c.i}
                          type="button"
                          aria-label={c.name}
                          title={c.name}
                          onClick={() => setFrameColor(String(c.i))}
                          className={`w-9 h-9 rounded-full transition-all cursor-pointer ${
                            active
                              ? "ring-2 ring-[var(--pf-primary)] ring-offset-2 ring-offset-[var(--pf-card)]"
                              : "ring-1 ring-[var(--pf-bd-10)]"
                          }`}
                          style={{ background: c.swatch }}
                        />
                      );
                    })}
                  </div>
                </section>
              )}

          <section className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="pf-fs-16 font-bold text-[var(--pf-ink)]">流畅度</h3>
              <button
                type="button"
                onClick={() => {
                  if (!customOpen) setCustomCount(String(count));
                  setCustomOpen(!customOpen);
                }}
                className={`h-7 px-3 rounded-full pf-fs-12 font-bold active:scale-95 transition-all cursor-pointer ${
                  customOpen || quality === "custom"
                    ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                    : "bg-[var(--pf-bg-4)] text-[var(--pf-i-45)]"
                }`}
              >
                高级
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {QUALITY_LEVELS.map((level) => (
                <button
                  key={level.key}
                  type="button"
                  onClick={() => {
                    setQuality(level.key);
                    const n = framesForQuality(level.key, clipLen);
                    setCount(n);
                    setCustomCount(String(n));
                    setCustomOpen(false);
                  }}
                  className={`h-10 rounded-xl pf-fs-13 font-bold active:scale-[0.98] transition-all cursor-pointer ${
                    quality === level.key
                      ? "bg-[var(--pf-primary-solid)] text-white"
                      : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                  }`}
                >
                  {level.label}
                </button>
              ))}
            </div>
            {customOpen && (
              <div className="flex flex-col gap-1.5">
                <span className="pf-fs-12 font-semibold text-[var(--pf-i-50)]">自定义帧数</span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={customCount}
                    onChange={(e) => {
                      const s = e.target.value.replace(/[^\d]/g, "").slice(0, 3);
                      setCustomCount(s);
                      const n = parseInt(s, 10);
                      if (Number.isFinite(n) && n >= 1 && n <= 300) {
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
                        setCustomCount(String(v));
                        setCount(v);
                        setQuality("custom");
                      }
                    }}
                    className="w-full h-10 rounded-xl bg-[var(--pf-bg-4)] px-3 pf-fs-14 font-semibold text-[var(--pf-ink)] outline-none"
                    placeholder="1~300"
                  />
                  <span className="pf-fs-12 font-medium text-[var(--pf-i-35)] shrink-0">帧</span>
                </div>
                <p className="pf-fs-12 font-medium text-[var(--pf-i-35)]">
                  {clipLen > 0
                    ? `每秒约 ${(count / clipLen).toFixed(1)} 帧，最多 ${maxFrames} 帧`
                    : "选择素材后可自定义帧数"}
                </p>
              </div>
            )}
            {fpsBad && (
              <p className="pf-fs-11 font-medium text-[var(--pf-danger)]">
                帧率超过 60，请减少帧数或延长片段。
              </p>
            )}

          </section>

          <section className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 flex flex-col gap-3">
            <h3 className="pf-fs-16 font-bold text-[var(--pf-ink)]">播放方式</h3>
            <div className="flex rounded-full bg-[var(--pf-bg-5)] p-1">
              <button
                type="button"
                onClick={() => setMode("loop")}
                className={`flex-1 h-9 rounded-full pf-fs-13 font-semibold transition-all cursor-pointer ${
                  mode === "loop" ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm" : "text-[var(--pf-i-50)]"
                }`}
              >
                循环播放
              </button>
              <button
                type="button"
                onClick={() => setMode("once")}
                className={`flex-1 h-9 rounded-full pf-fs-13 font-semibold transition-all cursor-pointer ${
                  mode === "once" ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm" : "text-[var(--pf-i-50)]"
                }`}
              >
                播放一次
              </button>
              </div>
            </section>
            </div>
          </div>
        </div>

        <div
          data-pf-bottombar
          className="px-4 pt-2 safe-bottom-panel bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] shrink-0 z-30"
        >
          {slotConfig && videoReady && !bgReady && !busy && (
            <p className="mb-1.5 text-center pf-fs-11 font-medium text-[var(--pf-amber)]">
              请先在上方「底部背景」选择照片或纯色
            </p>
          )}
          <button
            type="button"
            disabled={!videoReady || !projectId || fpsBad || durationBad || (!!slotConfig && !bgReady) || !!busy}
            onClick={triggerGenerate}
            onPointerDown={onGenDown}
            onPointerUp={onGenUp}
            className={`w-full h-12 rounded-2xl pf-fs-16 font-bold active:scale-[0.99] transition-all ${
              !videoReady || !projectId || fpsBad || durationBad || (!!slotConfig && !bgReady) || busy
                ? "bg-[var(--pf-bg-6)] text-[var(--pf-i-25)]"
                : "bg-[var(--pf-primary-solid)] text-white cursor-pointer"
            }`}
          >
            {busy
              ? busy.startsWith("正在抽帧") && progress > 0
                ? `正在抽帧 ${progress}%`
                : busy
              : "生成视频表盘"}
          </button>
        </div>

        {busy && progress > 0 && (
          <div className="fixed inset-0 z-[80] bg-[var(--pf-mask-soft)] flex items-center justify-center px-8">
            <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl px-5 py-4 w-full max-w-xs text-center">
              <p className="pf-fs-14 font-bold text-[var(--pf-ink)]">{busy}</p>
              <div className="h-2 rounded-full bg-[var(--pf-bg-10)] mt-3 overflow-hidden relative">
                <div
                  className="h-full bg-[var(--pf-primary-solid)] transition-[width] duration-200"
                  style={{ width: `${progress}%` }}
                />
                <div className="wf-shimmer absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/50 to-transparent" />
              </div>
            </div>
          </div>
        )}

        {exitAsk && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] flex items-center justify-center p-6"
            onClick={cancelExitAsk}
          >
            <div
              className="bg-[var(--pf-card)] pf-card-border w-full max-w-[280px] rounded-3xl overflow-hidden shadow-[0_8px_24px_rgba(0,0,0,0.10)] text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-bold text-[var(--pf-ink)] tracking-tight leading-snug">
                  当前表盘还未保存
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-medium mt-1.5 leading-relaxed">
                  是否保存到历史记录？
                </p>
              </div>
              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => void confirmExit("discard")}
                  className="py-3.5 pf-fs-16 font-bold text-[#C7332B] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  不保存
                </button>
                <button
                  type="button"
                  onClick={() => void confirmExit("save")}
                  className="py-3.5 pf-fs-16 font-bold text-[var(--pf-primary)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  保存
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- 任务进度

  if (screen === "job") {
    const st = job?.status || "queued";
    const done = st === "done";
    const failed = st === "failed";
    return (
      <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] page-enter-anim select-none relative">
        <BlurTopBar title="制作进度" onBackPress={backFromScreen} />
        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-[116px] flex flex-col items-center justify-center">
          <div className="w-full flex flex-col items-center">
            <div
              className={`w-16 h-16 rounded-full flex items-center justify-center ${
                done ? "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]" : failed ? "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]" : "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
              }`}
            >
              {done ? (
                <CheckCircle className="w-8 h-8" />
              ) : failed ? (
                <WarningCircle className="w-8 h-8" />
              ) : (
                <ArrowClockwise className="w-8 h-8 animate-spin" />
              )}
            </div>
            <h2 className="pf-fs-20 font-bold text-[var(--pf-ink)] mt-4">
              {done ? "视频表盘已生成" : failed ? "制作失败" : statusLabel(st)}
            </h2>
            <p className="pf-fs-13 font-medium text-[var(--pf-i-45)] mt-2 text-center leading-relaxed">
              {done
                ? "成品已保存，可以安装到手表了。"
                : failed
                  ? friendlyJobError(job?.error)
                  : "预计 5~6 分钟，制作期间可以退出 App"}
            </p>
            {done && (
              <button
                type="button"
                onClick={() => projectId && void installBin(projectId)}
                className="mt-6 w-full max-w-xs h-12 rounded-2xl bg-[var(--pf-primary-solid)] text-white pf-fs-16 font-bold active:scale-[0.99] transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <DeviceMobile className="w-5 h-5" />
                安装到手表
              </button>
            )}
            {(failed || done) && (
              <button
                type="button"
                onClick={() => {
                  if (done) {
                    openTemplates();
                    return;
                  }
                  const p = projects.find((x) => x.id === projectId) || project;
                  if (p) void editExisting(p, "replace");
                  else backFromScreen();
                }}
                className={`${done ? "mt-3" : "mt-6"} w-full max-w-xs h-12 rounded-2xl bg-[var(--pf-card)] pf-card-border pf-fs-16 font-bold text-[var(--pf-i-70)] active:scale-[0.99] transition-all cursor-pointer flex items-center justify-center`}
              >
                {failed ? "调整后重试" : "继续制作"}
              </button>
            )}
          </div>
        </div>
        </div>
        {busy && (
          <div className="fixed inset-0 z-[80] bg-[var(--pf-mask-soft)] flex items-center justify-center px-8">
            <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl px-5 py-4 flex items-center gap-3 shadow-xl">
              <ArrowClockwise className="w-5 h-5 text-[var(--pf-primary)] animate-spin" />
              <span className="pf-fs-14 font-bold text-[var(--pf-ink)]">{busy}</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- 作品详情

  const p = project;
  const total = (p?.video_size || 0) + (p?.frames_size || 0) + (p?.bin_size || 0);
  const jobActive = ["queued", "running"].includes(p?.job_status || "");
  const detailMeta = p?.style_id ? styleMetaById[p.style_id] : undefined;
  const detailSlot = p ? p.slot_config || detailMeta?.slot_config || null : null;
  const detailOverlaySrc = p?.style_id ? overlayByStyle[p.style_id] || "" : "";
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
          void v.play().catch(() => {});
        }}
        className="absolute max-w-none select-none object-fill"
        style={detailVideoBox}
      />
    ) : null;
  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] page-enter-anim select-none relative">
      <BlurTopBar
        title={p?.title || "视频表盘"}
        onBackPress={backFromScreen}
        right={
          p ? (
            <button
              type="button"
              aria-label="更多"
              onClick={() => setDetailMoreOpen(true)}
              className="-mr-1 w-11 h-11 rounded-full flex items-center justify-center text-[var(--pf-i-80)] hover:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer"
            >
              <DotsThree weight="bold" className="w-6 h-6" />
            </button>
          ) : undefined
        }
      />

      <div className="flex-1 min-h-0 overflow-hidden relative">
        <div
          ref={projectScroll.ref}
          onScroll={projectScroll.onScroll}
          data-rb="y"
          data-rb-always="1"
          className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-28 flex flex-col"
        >
          {!p ? (
            <Empty text={loadingProjects ? "读取中…" : "作品不存在"} />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-5 py-4">
              {/* 居中大表盘舞台：随时可截屏与录屏，有本地原素材时自动循环播放 */}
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
                      style={
                        detailScale > 1 ? { transform: `scale(${detailScale})` } : undefined
                      }
                      className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
                        detailLiveReady ? "opacity-0" : "opacity-100"
                      }`}
                    />
                    {detailOverlaySrc && (
                      <img
                        src={`${API_BASE}${detailOverlaySrc}`}
                        alt=""
                        draggable={false}
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                        style={
                          detailScale > 1 ? { transform: `scale(${detailScale})` } : undefined
                        }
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

                  {detailFrameUrl && (
                    <img
                      src={detailFrameUrl}
                      alt=""
                      draggable={false}
                      className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                    />
                  )}

                  {detailOverlaySrc && (
                    <img
                      src={`${API_BASE}${detailOverlaySrc}`}
                      alt=""
                      draggable={false}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                    />
                  )}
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

              {/* 仅在异常/进行中状态露出状态条，正常成品保持零文字干扰 */}
              {p.job_status === "failed" && (
                <div className="w-full max-w-xs bg-[var(--pf-danger-8)] rounded-2xl px-4 py-3 text-center">
                  <p className="pf-fs-12 font-bold text-[var(--pf-danger)]">制作失败</p>
                  <p className="pf-fs-12 font-medium text-[var(--pf-i-55)] mt-0.5">
                    {friendlyJobError(p.job_error)}
                  </p>
                </div>
              )}

              {jobActive && (
                <button
                  type="button"
                  onClick={() => openJob(p)}
                  className="h-10 px-5 rounded-full bg-[var(--pf-amber-10)] text-[var(--pf-amber)] pf-fs-13 font-bold cursor-pointer flex items-center justify-center gap-2"
                >
                  <ArrowClockwise className="w-4 h-4 animate-spin" />
                  {statusLabel(p.job_status)}
                </button>
              )}

              {p.job_status === "done" && !p.has_bin && (
                <button
                  type="button"
                  onClick={() => void refetchBin(p)}
                  className="h-10 px-5 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-13 font-bold cursor-pointer active:scale-95 transition-all"
                >
                  重新下载成品
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 底部固定操作栏：安装为主，编辑紧凑并排 */}
      {p && (
        <div
          data-pf-bottombar
          className="absolute bottom-0 left-0 right-0 px-5 pt-3 safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] z-30 flex items-center gap-2.5"
        >
          <button
            type="button"
            disabled={!p.has_bin}
            onClick={() => void installBin(p.id)}
            className={`flex-1 h-[52px] rounded-full pf-fs-16 font-bold active:scale-[0.98] transition-all flex items-center justify-center gap-2 ${
              p.has_bin
                ? "bg-[var(--pf-primary-solid)] text-white cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.10)]"
                : "bg-[var(--pf-bg-5)] text-[var(--pf-i-25)]"
            }`}
          >
            <DeviceMobile className="w-5 h-5" />
            安装到手表
          </button>
          <button
            type="button"
            onClick={() => void editExisting(p)}
            aria-label="继续制作"
            className="h-[52px] px-5 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-75)] pf-fs-15 font-bold cursor-pointer active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 shrink-0"
          >
            <PencilSimple className="w-4 h-4 stroke-[2]" />
            编辑
          </button>
        </div>
      )}

      {/* 右上角「更多」收纳抽屉：完整保留本地占用清理与删除，不污染第一屏 */}
      {detailMoreOpen && p && (
        <div
          className="fixed inset-0 z-[85] bg-[var(--pf-mask)] flex items-end justify-center px-4 pb-6"
          onClick={() => setDetailMoreOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col gap-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="pf-fs-16 font-bold text-[var(--pf-ink)]">本地占用</h3>
              <span className="pf-fs-12 font-bold text-[var(--pf-i-40)]">{fmtSize(total)}</span>
            </div>
            <div className="flex flex-col divide-y divide-[var(--pf-bd-5)]">
              {[
                {
                  key: "video",
                  label: p.source_kind === "gif" ? "动图" : "视频",
                  size: p.video_size,
                  has: p.has_video,
                },
                { key: "frames", label: "序列帧包", size: p.frames_size, has: p.has_frames },
                { key: "bin", label: "表盘文件", size: p.bin_size, has: p.has_bin },
              ].map((it) => (
                <div key={it.key} className="flex items-center justify-between h-11">
                  <div className="flex items-center gap-2">
                    <span className="pf-fs-13 font-semibold text-[var(--pf-i-70)]">{it.label}</span>
                    <span className="pf-fs-12 font-medium text-[var(--pf-i-35)]">
                      {fmtSize(it.size)}
                    </span>
                  </div>
                  {it.has ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (it.key === "bin") {
                          setDetailMoreOpen(false);
                          setClearBinAsk(true);
                        } else {
                          void clearKinds(p.id, [it.key]);
                        }
                      }}
                      className="h-8 px-3 rounded-full bg-[var(--pf-bg-4)] pf-fs-12 font-bold text-[var(--pf-i-55)] cursor-pointer active:scale-95 transition-all"
                    >
                      清理
                    </button>
                  ) : (
                    <span className="pf-fs-12 font-medium text-[var(--pf-i-20)]">无</span>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                aria-disabled={jobActive || undefined}
                onClick={() => {
                  if (jobActive) {
                    showToast("任务还在制作中，暂时不能删除", "error");
                    return;
                  }
                  setDetailMoreOpen(false);
                  setConfirmDelete(true);
                }}
                className={`h-11 rounded-2xl bg-[var(--pf-danger-8)] pf-fs-14 font-bold text-[var(--pf-danger)] cursor-pointer active:scale-[0.99] transition-all ${
                  jobActive ? "opacity-40" : ""
                }`}
              >
                删除作品
              </button>
              <button
                type="button"
                onClick={() => setDetailMoreOpen(false)}
                className="h-11 rounded-2xl bg-[var(--pf-bg-5)] pf-fs-14 font-bold text-[var(--pf-i-65)] cursor-pointer active:scale-[0.99] transition-all"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDelete && p && (
        <div className="fixed inset-0 z-[90] bg-[var(--pf-mask)] flex items-end justify-center px-4 pb-6">
          <div className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 text-center">
            <h3 className="pf-fs-18 font-bold text-[var(--pf-ink)]">删除这个作品？</h3>
            <p className="pf-fs-13 font-medium text-[var(--pf-i-45)] mt-2 leading-relaxed">
              会删除本机的视频、帧包和表盘文件；已经装在手表上的表盘不会自动卸载。
            </p>
            <div className="grid grid-cols-2 gap-3 mt-5">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-11 rounded-2xl bg-[var(--pf-bg-5)] pf-fs-14 font-bold text-[var(--pf-i-65)] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void deleteProject(p.id)}
                className="h-11 rounded-2xl bg-[var(--pf-danger-solid)] text-white pf-fs-14 font-bold cursor-pointer"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}

      {clearBinAsk && p && (
        <div className="fixed inset-0 z-[90] bg-[var(--pf-mask)] flex items-end justify-center px-4 pb-6">
          <div className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 text-center">
            <h3 className="pf-fs-18 font-bold text-[var(--pf-ink)]">清理表盘文件？</h3>
            <p className="pf-fs-13 font-medium text-[var(--pf-i-45)] mt-2 leading-relaxed">
              清理后这个作品将无法在 App 里继续编辑，需要重新生成才能恢复。已装在手表上的表盘不受影响。
            </p>
            <div className="grid grid-cols-2 gap-3 mt-5">
              <button
                type="button"
                onClick={() => setClearBinAsk(false)}
                className="h-11 rounded-2xl bg-[var(--pf-bg-5)] pf-fs-14 font-bold text-[var(--pf-i-65)] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setClearBinAsk(false);
                  void clearKinds(p.id, ["bin"]);
                }}
                className="h-11 rounded-2xl bg-[var(--pf-danger-solid)] text-white pf-fs-14 font-bold cursor-pointer"
              >
                清理
              </button>
            </div>
          </div>
        </div>
      )}

      {busy && (
        <div className="fixed inset-0 z-[80] bg-[var(--pf-mask-soft)] flex items-center justify-center px-8">
          <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl px-5 py-4 flex items-center gap-3 shadow-xl">
            <ArrowClockwise className="w-5 h-5 text-[var(--pf-primary)] animate-spin" />
            <span className="pf-fs-14 font-bold text-[var(--pf-ink)]">{busy}</span>
          </div>
        </div>
      )}
    </div>
  );
}
