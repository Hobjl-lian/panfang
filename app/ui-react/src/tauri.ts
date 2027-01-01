import { diagnosticText } from "./app/diagnosticPrivacy.ts";
import type { ResourcePluginExt } from "./plugin/types";

/**
 * Tauri 后端桥接层（唯一的数据来源开关）。
 *
 * - 在 App（Tauri / Android WebView）里存在 `window.__TAURI__`：`invoke` / `listen` 可用，
 *   上层调用真实命令。
 * - 在浏览器里预览（`vite build` 产物 + 静态 http 服务）没有 `window.__TAURI__`：
 *   `invoke` / `listen` 为 null，上层退回演示数据，界面与动效完全一致。
 *
 * 这里只放「不依赖 React 状态」的纯工具：命令通道、字节/Base64 转换、后端模型的轻量类型、
 * 以及裁剪变换与「照片表盘」判据（与 Rust 侧同一套规则，见 watchface_render.rs / watchface_edit.rs）。
 */

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<any>;
/** 老端没有摘要命令时保留作品入口。首页不能为查数量回退到带缩略图的完整列表。 */
export async function projectOverview<T>(invoke: InvokeFn, kind: "video" | "depth") {
  const command = kind === "video" ? "video_projects_overview" : "depth_projects_count";
  try {
    const data = await invoke(command);
    if (!Number.isSafeInteger(data?.count) || data.count < 0 ||
        (kind === "video" && !Array.isArray(data.items))) return null;
    return { count: data.count as number, items: (data.items ?? []) as T[], read_errors: data.read_errors };
  } catch (error) {
    if (/not found|unknown command|unsupported|not implemented|未找到命令/i.test(String(error))) return null;
    throw error;
  }
}

export async function launchQuickApp(deviceAddr: string, packageName: string) {
  if (!invoke) throw new Error("请在盘坊客户端打开快应用");
  await invoke("quickapp_launch", { deviceAddr, packageName });
}

type ListenFn = (
  event: string,
  handler: (ev: { payload: any }) => void,
) => Promise<() => void>;

interface TauriGlobal {
  core?: { invoke?: InvokeFn };
  event?: { listen?: ListenFn };
}

const g: TauriGlobal | undefined =
  typeof globalThis !== "undefined"
    ? (globalThis as { __TAURI__?: TauriGlobal }).__TAURI__
    : undefined;

/** 当前是否跑在 Tauri（App）里 —— 浏览器预览时为 false */
export const hasTauri: boolean = typeof g?.core?.invoke === "function";

/** Tauri 命令调用（浏览器里为 null，调用方据此退回演示数据） */
const nativeInvoke = hasTauri ? g!.core!.invoke! : null;
export const invoke: InvokeFn | null = nativeInvoke
  ? (command, args) => nativeInvoke(command, args).catch((error: unknown) => {
    try {
      const message = error instanceof Error ? error.message : typeof error === "string" ? error : "Command rejected";
      if (!command.startsWith("diag_") && !(command === "device_connect" && message === "CONNECT_CANCELLED")) {
        const order = typeof args?.outTradeNo === "string" ? args.outTradeNo : undefined;
        void sendDiagnostic("diag_ui_error", {
          kind: "bridge_rejection",
          command,
          message: diagnosticText(message, order).slice(0, 1600),
        });
      }
    } catch { /* 诊断副本不能改变业务命令的原始失败 */ }
    throw error;
  })
  : null;

// 直接走原始通道，诊断本身的同步异常和异步拒绝都不能再次进入错误捕获。
export async function sendDiagnostic(command: "diag_report" | "diag_ui_error", args: Record<string, unknown>) {
  try {
    await nativeInvoke?.(command, args);
  } catch { /* 诊断不可用时不影响原操作 */ }
}

/** Tauri 事件监听（浏览器里为 null） */
export const listen: ListenFn | null =
  hasTauri && typeof g?.event?.listen === "function" ? g!.event!.listen! : null;

/** 系统栏图标明暗切换：light=true 深色图标（浅色页），false 白色图标（裁剪页等黑底页）。
 *  浏览器预览 / 桌面端为 no-op；失败只进 console（不弹 UI）。 */
export function setSystemBarsLight(light: boolean): void {
  invoke?.("system_bars_light", { light })?.catch((err: unknown) => {
    console.warn("system_bars_light failed:", err);
  });
}

/** 安装期间锁死返回键：true = 系统返回与侧滑手势全部吞掉（App 退不出去），
 *  装完或出错传 false 放开。浏览器预览 / 桌面端为 no-op；失败只进 console。 */
export function setInstallBackLock(locked: boolean): void {
  installBackLocked = locked;
  syncBackLock();
}

let installBackLocked = false;
let mandatoryUpdateBackLocked = false;

export function setMandatoryUpdateBackLock(locked: boolean): void {
  mandatoryUpdateBackLocked = locked;
  syncBackLock();
}

function syncBackLock(): void {
  // 安装结束时只能解除自己的锁，不能同时放行强制更新弹窗的返回手势。
  invoke?.("install_back_lock", { locked: installBackLocked || mandatoryUpdateBackLocked })?.catch((err: unknown) => {
    console.warn("install_back_lock failed:", err);
  });
}

/** 安装期间保持屏幕常亮：息屏后 App 会进入 cached 状态，系统（及各 ROM 省电策略）
 *  可能冻结进程，传输停在半路。与返回锁同一处调用、同一生命周期。
 *  浏览器预览 / 桌面端为 no-op；失败只进 console。 */
export function setKeepScreenOn(on: boolean): void {
  invoke?.("keep_screen_on", { on })?.catch((err: unknown) => {
    console.warn("keep_screen_on failed:", err);
  });
}

/** 打开系统 WebView 的应用详情页（门禁页「去更新」按钮用）。 */
export function openWebViewSettings(): void {
  invoke?.("open_webview_settings")?.catch((err: unknown) => {
    console.warn("open_webview_settings failed:", err);
  });
}

/** 安卓 WebView 的 Chromium 主版本号（界面能否正常显示的下限，见 App.tsx 门禁页）。
 *  取不到时返回 null（桌面 / 浏览器预览 / UA 里没有 Chrome 标记的内核）——一律放行。 */
export function androidWebViewMajor(): number | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  if (!/Android/i.test(ua)) return null;
  const m = /Chrome\/(\d+)/.exec(ua);
  if (!m) return null;
  const major = Number(m[1]);
  return Number.isFinite(major) ? major : null;
}

// ---------------------------------------------------------------- 字节 / Base64

/** 分块转 base64（避免大文件栈溢出，同 legacy 前端） */
export function bytesToB64(u8: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    binary += String.fromCharCode.apply(
      null,
      Array.from(u8.subarray(i, i + chunk)),
    );
  }
  return btoa(binary);
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

/** base64 图片字节 → data URL（可直接喂给 <img src>） */
export function b64ToDataUrl(b64: string, mime = "image/png"): string {
  return `data:${mime};base64,${b64}`;
}

/** data URL → 纯 base64（不是 data URL 时返回 null） */
export function dataUrlToB64(url: string): string | null {
  const i = url.indexOf(",");
  if (!url.startsWith("data:") || i < 0) return null;
  return url.slice(i + 1);
}

/** 按文件头判断图片 MIME（安卓上 file.type 可能为空或 octet-stream） */
export function sniffImageMime(u8: Uint8Array): string {
  if (u8.length > 3 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e)
    return "image/png";
  if (u8.length > 2 && u8[0] === 0xff && u8[1] === 0xd8) return "image/jpeg";
  if (u8.length > 11 && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42)
    return "image/webp";
  if (u8.length > 3 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46)
    return "image/gif";
  if (u8.length > 1 && u8[0] === 0x42 && u8[1] === 0x4d) return "image/bmp";
  return "";
}

// ---------------------------------------------------------------- 后端模型（Rust 侧序化后的形状）

/** cloud.rs `CloudDevice` */
export interface CloudDevice {
  name?: string;
  model?: string;
  mac?: string;
  authkey?: string;
  fwVer?: string;
  identifier?: string;
  status?: number;
}

/** `local_payload_probe` 的返回（本地安装确认页用；只看文件本身，不连设备） */
export interface LocalPayloadProbe {
  kind: "watchface" | "quickapp" | "unknown";
  watchfaceId?: string | null;
  size: number;
  /** 小米与 vivo 快应用的展示信息（从 rpk 的 manifest.json 读） */
  appName?: string | null;
  appPackage?: string | null;
  appVersion?: string | null;
  /** 表盘载体原生应用（Lua 加载原生程序注册启动器条目） */
  isNativeApp?: boolean;
  /** 小米或 vivo 表盘名 */
  watchfaceName?: string | null;
}

/**
 * 随机表盘 ID：12 位数字（与在售表盘同形，首位非 0）。
 * 只是候选值；确认页会再和手环上已有的 ID 比对。
 */
export function randomWatchfaceId(): string {
  // 界面门槛是 Chromium 83+，crypto.getRandomValues 必然可用
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let s = String(1 + (bytes[0] % 9));
  for (let i = 1; i < 12; i++) s += String(bytes[i] % 10);
  return s;
}

/** 表盘 ID 合法形态：与 Rust `valid_watchface_id` / AstroBox 一致（9 或 12 位 ASCII 字母数字） */
export function isValidWatchfaceId(s: string): boolean {
  return /^[0-9A-Za-z]{9}$/.test(s) || /^[0-9A-Za-z]{12}$/.test(s);
}

/** 文件大小（确认页显示用） */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** pb `WatchFaceItem`（`watchface_get_list` 的一项） */
export interface WfListItem {
  id: string;
  name?: string;
  isCurrent?: boolean;
  canRemove?: boolean;
  style?: string;
  styleColorIndex?: number;
  supportImageGroup?: boolean;
  slotItemList?: Array<{ slotId?: string; widgetId?: string }>;
}

/** bridge.rs `ArchiveEntry` / `ArchiveData` */
export interface ArchiveEntry {
  id: string;
  ext: string;
  size: number;
  /** Lua 图层表盘：有留档，但当前编辑器渲染不了 */
  lua?: boolean;
  /** 原生应用标记：不留档、不可编辑，仅用于管理页标识与快捷救场 */
  native?: boolean;
}
export interface ArchiveData extends ArchiveEntry {
  dataB64?: string;
}

/** bridge.rs `SavedPhoto` */
export interface SavedPhoto {
  name: string;
  b64: string;
  crop?: PhotoCrop | null;
}

/** watchface_bin.rs `StyleSection`（判照片表盘只看这几项） */
export interface BinStyleSection {
  index: number;
  name: string;
  backImageId: number;
  previewOffset: number;
}

/** watchface_edit.rs `ScreenInfo`（屏幕宽高 + **外壳物理圆角** + 形状） */
export interface ScreenInfo {
  width: number;
  height: number;
  /** 外壳物理圆角（px）：336×480 族 R45、432×514 族 R104、跑道屏 ≥半宽（CSS 按邻边比例截成半圆）、圆表 = 宽/2 */
  radius: number;
  /** circle（圆表）| run（跑道屏）| square（方屏） */
  shape: string;
}

/** watchface_render.rs `LayerModelDoc` 里前端用到的部分 */
export interface LayerModel {
  kind: string;
  r: number;
  x: number;
  y: number;
}
export interface LayerTheme {
  index: number;
  name: string;
  kind: string;
  /** 该样式实际引用的容器槽位（编辑页按样式过滤容器卡片） */
  slots: number[];
  /** 该样式图片/精灵记录里出现过的配色组（编辑页按样式过滤配色选项） */
  colorGroups: number[];
  /** 该样式的图层列表（kind === "slot" 时 r 为槽位序号，x/y 为画布左上角坐标） */
  layers?: LayerModel[];
  /** 该样式的预览缩略图（PNG base64） */
  previewPngBase64?: string | null;
}
export interface LayerSlot {
  index: number;
  actions: number[];
}
export interface LayerAction {
  index: number;
  name: string;
  width?: number;
  height?: number;
}
export interface LayerColorGroup {
  index: number;
  name: string;
  swatchPngBase64?: string | null;
}
export interface LayerModelDoc {
  watchfaceId: string;
  name: string;
  width: number;
  height: number;
  themes: LayerTheme[];
  slots: LayerSlot[];
  actions: LayerAction[];
  colorGroups: LayerColorGroup[];
  /** 是否照片表盘（后端判据：亮屏样式 backImageId 高字节 0x82） */
  photoAlbum: boolean;
  /** 表盘自身画布：尺寸 + 圆角 + 形状 */
  screen: ScreenInfo;
  /** 当前**连接设备**的屏幕（型号未知为 null）——与 `screen` 不一致说明表盘不是为它做的 */
  deviceScreen?: ScreenInfo | null;
}

/** watchface_get_list 的返回可能是数组或 `{ list: [...] }` */
export function normalizeWfList(raw: unknown): WfListItem[] {
  if (Array.isArray(raw)) return raw as WfListItem[];
  const l = (raw as { list?: unknown } | null)?.list;
  return Array.isArray(l) ? (l as WfListItem[]) : [];
}

// ---------------------------------------------------------------- 表盘编辑：裁剪变换 / 照片表盘判据

/** 演示态（浏览器预览 / 未连接设备）默认屏幕：小米手环 10 族 212×520 跑道屏 */
export const DEMO_SCREEN: ScreenInfo = { width: 212, height: 520, radius: 104, shape: "run" };

export interface FrameSize {
  /** 显示宽 / 高（px） */
  w: number;
  h: number;
  /** 显示圆角（px）——超过短边一半时 CSS 自动截成半圆/正圆 */
  radius: number;
  /** 显示像素 / 设备像素 */
  k: number;
  screen: ScreenInfo;
}

/**
 * 屏幕 → 显示框：**等比缩放 + 圆角同比例**（legacy `frameSize()` 同一套口径，
 * 见 docs/设计稿v2-对照与UI实施要点.md §5.2/§5.3）。
 *
 *   k      = min(maxW / W, maxH / H)
 *   w, h   = round(W × k), round(H × k)
 *   radius = round(min(R × k, min(w, h) / 2))   ← 跑道屏/圆表靠这一条截成半圆/正圆
 *
 * 验收值（同文档 §8）：212×520→106×260 R52｜336×480→182×260 R24｜432×514→200×238 R48｜
 * 464×464→200×200 R100（正圆）｜192×490→102×260 R51。
 */
export function frameSizeFor(screen: ScreenInfo, maxW = 200, maxH = 260): FrameSize {
  const k = Math.min(maxW / screen.width, maxH / screen.height);
  const w = Math.max(1, Math.round(screen.width * k));
  const h = Math.max(1, Math.round(screen.height * k));
  const radius = Math.round(Math.min(screen.radius * k, Math.min(w, h) / 2));
  return { w, h, radius, k, screen };
}

/** 后端 `PhotoTransform`（背景层像素） */
export interface PhotoCrop {
  scale: number;
  dx: number;
  dy: number;
  rotation: number;
}

/**
 * 壁纸生成器：把用户参数夹进方案声明的范围（App 侧预览与 Rust 同一套语义）。
 */
// --------------------------------------------------------------- 壁纸生成器
// 形状与 Rust `wallpaper_gen` 一一对应（服务端下发的方案 → 界面按它长控件）。

/** 一个可调量的范围与默认值（`adjustable: false` = 界面上不出这个控件） */
export interface GenNumCtl {
  default: number;
  min: number;
  max: number;
  step: number;
  adjustable: boolean;
}
export interface GenBoolCtl {
  default: boolean;
  adjustable: boolean;
}
/** 一张照片的六个基础功能 */
export interface GenControls {
  scale: GenNumCtl;
  rotation: GenNumCtl;
  darken: GenNumCtl;
  blur: GenNumCtl;
  flipX: GenBoolCtl;
  flipY: GenBoolCtl;
}
/** 相框窗口：位置是未旋转时的左上角，`rot` 绕窗口中心（框内照片跟着一起倾斜） */
export interface GenWindow {
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  rot: number;
}
export interface GenColorEntry {
  i: number;
  name: string;
  swatch: string;
  src: string;
  /**
   * 这个配色下被锁死的层：key = 照片层 id（`bg` / `inner`）。
   * 有锁 = 这一层强制走 `fill` 纯色，界面上不给编辑。
   */
  locks?: Record<string, { fill?: string }>;
}
export interface GenFrame {
  window?: GenWindow | null;
  colors: GenColorEntry[];
}
export interface GenPhoto {
  id: string;
  label: string;
  /** canvas = 铺整张画布（底图）；frame = 放进相框窗口 */
  base: "canvas" | "frame";
  controls: GenControls;
}
export interface GenConfig {
  frameBehindPhoto?: boolean;
  version: number;
  canvas: { w: number; h: number; radius?: number };
  photos: GenPhoto[];
  frame?: GenFrame | null;
  /** 纯色预设色板（每个表盘一份，第一个是默认色） */
  solidColors?: string[];
}
/** 用户在界面上调出来的值（缺省 = 用方案里的默认值） */
export interface GenParams {
  scale?: number;
  rotation?: number;
  darken?: number;
  blur?: number;
  flipX?: boolean;
  flipY?: boolean;
  /** 拖动平移（参考框像素；相框里那张的位移记在画框的旋转坐标系里） */
  dx?: number;
  dy?: number;
  /** 纯色填充（#RRGGBB）。有值 = 这一层画纯色，忽略照片与六个基础功能。 */
  fill?: string;
}
/** `watchface_generator_plan` 的返回 */
export interface GenPlan {
  enabled: boolean;
  watchfaceId?: string;
  config?: GenConfig;
  /** true = 用的本机缓存（断网） */
  offline?: boolean;
  /** 没下齐的素材名 */
  missing?: string[];
  /** enabled=false 的原因（没有方案 / 方案与表盘对不上） */
  reason?: string;
  /**
   * enabled=false 的分类（服务端与客户端的约定）：
   * none = 这个表盘本来就没配方案（走本地通用方案）；network = 取不到且无缓存；
   * mismatch = 有方案但画布对不上；bad = 方案内容/表盘 id 有问题。
   */
  code?: "none" | "network" | "mismatch" | "bad" | "assets";
}

/**
 * 没配方案的照片表盘：本地长一份「一张照片、不套模板」的通用方案。
 * 画布 = 表盘自身的画布（尺寸与 .bin 对齐），圆角跟屏幕一致；
 * 六个基础功能（缩放/旋转/压暗/模糊/水平翻转/垂直翻转）全部给用户调。
 */
export function genericGenPlan(
  screen: { width: number; height: number; radius?: number } | null | undefined,
  watchfaceId?: string
): GenPlan {
  const w = Math.max(16, Math.round(screen?.width || 212));
  const h = Math.max(16, Math.round(screen?.height || 520));
  const radius = Math.max(0, Math.min(screen?.radius || 0, w / 2, h / 2));
  const num = (def: number, min: number, max: number, step: number): GenNumCtl => ({
    default: def,
    min,
    max,
    step,
    adjustable: true
  });
  return {
    enabled: true,
    watchfaceId,
    offline: false,
    missing: [],
    config: {
      version: 1,
      canvas: { w, h, radius },
      photos: [
        {
          id: "photo",
          label: "照片",
          base: "canvas",
          controls: {
            scale: num(1, 0.2, 3, 0.01),
            rotation: num(0, -180, 180, 1),
            darken: num(0, 0, 1, 0.01),
            blur: num(0, 0, 40, 1),
            flipX: { default: false, adjustable: true },
            flipY: { default: false, adjustable: true }
          }
        }
      ]
    }
  };
}

/** 取用户值（缺省用方案默认值）并夹进方案声明的范围（与 Rust `NumCtl::resolve` 一致） */
export function resolveCtl(ctl: GenNumCtl, v: number | undefined): number {
  const lo = Math.min(ctl.min, ctl.max);
  const hi = Math.max(ctl.min, ctl.max);
  return Math.min(hi, Math.max(lo, v ?? ctl.default));
}

/** 一张照片在界面上的初始参数 = 方案里的默认值 */
export function defaultGenParams(photo: GenPhoto): GenParams {
  const c = photo.controls;
  return {
    scale: c.scale.default,
    rotation: c.rotation.default,
    darken: c.darken.default,
    blur: c.blur.default,
    flipX: c.flipX.default,
    flipY: c.flipY.default,
    dx: 0,
    dy: 0,
  };
}

const GEN_HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** 是不是一个可用的 #RRGGBB */
export function isGenHexColor(s: string | null | undefined): s is string {
  return !!s && GEN_HEX_COLOR.test(s);
}

/** 去重（大小写不敏感，保留第一次出现的写法与顺序） */
function dedupeColors(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter(c => {
    const k = c.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * 纯色色板（按优先级）：
 * 1. 方案预设 `solidColors`，原样使用，第一个是默认色；
 * 2. 没有预设 → 相框色号，补上黑/白（相框色号不一定有）；
 * 3. 连相框都没有 → 白、黑、灰。
 */
export function genSolidPalette(cfg: GenConfig): string[] {
  const preset = dedupeColors((cfg.solidColors || []).filter(isGenHexColor));
  if (preset.length) return preset;
  const frame = dedupeColors(
    (cfg.frame?.colors || []).map(c => c.swatch).filter(isGenHexColor)
  );
  if (frame.length) {
    const out = [...frame];
    for (const c of ["#FFFFFF", "#000000"]) {
      if (!out.some(v => v.toLowerCase() === c.toLowerCase())) out.push(c);
    }
    return out;
  }
  return ["#FFFFFF", "#000000", "#8A8A8E"];
}

/** 进入纯色模式时的默认色 = 色板第一个 */
export function genSolidDefaultColor(cfg: GenConfig): string {
  return genSolidPalette(cfg)[0] || "#FFFFFF";
}

/** 当前选中/默认的相框色号（缺省取第一个，与 Rust `GenConfig::color` 同口径） */
export function genColorOf(cfg: GenConfig, colorI: number | null): GenColorEntry | null {
  const colors = cfg.frame?.colors || [];
  if (!colors.length) return null;
  const want = colorI ?? colors[0].i;
  return colors.find(c => c.i === want) || colors[0];
}

/**
 * 某个配色下被锁死的层：照片层 id → 强制纯色（#RRGGBB 大写）。
 *
 * 例：黑色/白色相框不给底图，方案里写 `locks: { bg: { fill: "#51504D" } }`，
 * 用户选到这个配色时底图这一层就只认这个颜色。
 */
export function genLocksOf(cfg: GenConfig, colorI: number | null): Record<string, string> {
  const hit = genColorOf(cfg, colorI);
  const out: Record<string, string> = {};
  for (const [id, lock] of Object.entries(hit?.locks || {})) {
    const fill = lock?.fill;
    if (isGenHexColor(fill)) out[id] = fill.toUpperCase();
  }
  return out;
}

/** 把配色锁合并进用户参数：锁死的层一律覆盖成方案给的颜色，其余原样 */
export function applyGenLocks(
  cfg: GenConfig,
  colorI: number | null,
  params: GenParams[]
): GenParams[] {
  const locks = genLocksOf(cfg, colorI);
  if (!Object.keys(locks).length) return params;
  return params.map((p, i) => {
    const id = cfg.photos[i]?.id;
    const fill = id ? locks[id] : undefined;
    return fill ? { ...p, fill } : p;
  });
}

/**
 * 拖拽位移的反旋转（照抄底图网站 `getDragDelta`）：
 * 相框有倾角时，屏幕上拖的方向与画框内的方向差一个 `rot`。
 */
export function rotateVec(x: number, y: number, deg: number): { x: number; y: number } {
  if (!deg) return { x, y };
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** 方案里某张照片的参考框（底图 = 整画布；框内照片 = 相框窗口） */
export function genRefFrameOf(cfg: GenConfig, photo: GenPhoto) {
  if (photo.base === "frame" && cfg.frame?.window) {
    const w = cfg.frame.window;
    return { w: w.w, h: w.h };
  }
  return { w: cfg.canvas.w, h: cfg.canvas.h };
}

/**
 * 照片表盘判据（与 Rust `derive_model` 完全一致）：
 * 任意**亮屏**样式（previewOffset ≠ 0）的 backImageId 高字节 == 0x82。
 */
export function isPhotoDialBinSummary(
  summary: { styles?: BinStyleSection[] } | null | undefined,
): boolean {
  for (const s of summary?.styles ?? []) {
    if (s.previewOffset === 0) continue; // 息屏样式
    if (s.backImageId >>> 24 === 0x82) return true;
  }
  return false;
}

// ---------------------------------------------------------------- App 自更新（安卓）

/** 检查更新的结果（后端 `app_update_check`）。`no_release` = 服务端还没发布过任何版本。 */
export interface AppUpdateCheck {
  current: string;
  current_code: number;
  can_install: boolean;
  available: boolean;
  mandatory: boolean;
  no_release?: boolean;
  version_name?: string;
  version_code?: number;
  notes?: string;
  size?: number;
  sha256?: string;
  /** 服务端提供的夸克更新链接。 */
  quark_share_url?: string;
  /** 灰度版：启动检查不弹窗，只有用户手动「检查更新」才提示 */
  silent?: boolean;
}

/** 问服务端有没有新版本（不下载）。浏览器预览 / 桌面不可用时抛错。 */
export async function appUpdateCheck(): Promise<AppUpdateCheck> {
  if (!invoke) throw new Error("检查更新仅支持安卓版");
  return (await invoke("app_update_check")) as AppUpdateCheck;
}

// ---------------------------------------------------------------- 集市（免费表盘）

export interface MarketTrialFile {
  idRelation?: string;
  id: string;
  name: string;
  origFilename: string;
  size: number;
  watchfaceId: string;
  appPackage: string;
  appVersion: string;
  binVersion: string;
  moduleId: string;
  sha: string;
  installed: boolean;
  hasUpdate: boolean;
}

export interface MarketTrialManifest {
  compatible_devices?: string[] | null;
  formalVariantId?: string;
  ext?: ResourcePluginExt | null;
  productId: string;
  trialVariantId: string;
  packageKind: ResourceKind;
  brand: "xiaomi" | "vivo";
  deviceCode: string | null;
  firmwareVersion?: string | null;
  version: string;
  updatedAt: number;
  latestChangelog?: LatestChangelog | null;
  latestSha: string;
  files: MarketTrialFile[];
}

export interface TrialSelection {
  face: MarketFace;
  addr: string;
  manifest: MarketTrialManifest;
}

/** `market_list` 返回的一个表盘 */
export type ResourceKind = "watchface" | "quickapp" | "native_bin" | "canopus_module" | "resource_pack";

export interface PhotoDetection {
  supportsPhoto?: boolean;
  supports_photo?: boolean;
  securityDisabled?: boolean;
  security_disabled?: boolean;
}
export interface FirmwareResource extends PhotoDetection {
  compatible_devices?: string[] | null;
  kind?: ResourceKind | "free" | "paid" | null;
  resource_kind?: ResourceKind | null;
  resourceKind?: ResourceKind | null;
  creator_name?: string | null;
  creatorName?: string | null;
  package_name?: string | null;
  packageName?: string | null;
  version_code?: number | string | null;
  versionCode?: number | string | null;
  deviceCode?: string | null;
  device_code?: string | null;
  firmware_version?: string | null;
  supported_firmwares?: string[] | Record<string, string[]> | null;
  /** 服务端下发的插件接管 / 捆绑依赖元数据（仅当客户端能力头 >= 0.6.0 时下发） */
  ext?: ResourcePluginExt | null;
}

export interface MarketGalleryItem {
  url: string;
  thumb_url?: string;
  w: number;
  h: number;
}

export interface LatestChangelog {
  version: string;
  summary: string;
  publishedAt: number;
}

export interface ResourceChangelogItem {
  id: number;
  batchId: string | null;
  version: string;
  versionCode: number | null;
  notes: string;
  publishedAt: number;
  eventKind: "publish" | "update" | "rollback" | "ext_sync" | "beta_promote";
  targets: {
    variantId: string;
    deviceCode: string;
    deviceName: string;
    firmwareVersion: string | null;
    version: string;
    versionCode: number | null;
    targetNote: string;
  }[];
}

export interface ResourceChangelogResponse {
  collection: "market" | "products";
  productId: string;
  channel: "release" | "trial";
  total: number;
  hasMore: boolean;
  items: ResourceChangelogItem[];
}

export interface ResourceChangelogQuery {
  collection: ResourceChangelogResponse["collection"];
  productId: string;
  channel?: "release" | "trial";
  deviceCode?: string | null;
  firmwareVersion?: string | null;
  w?: number;
  h?: number;
  model?: string | null;
  vendor?: string;
  limit?: number;
  offset?: number;
}

export async function fetchResourceChangelogs(query: ResourceChangelogQuery): Promise<ResourceChangelogResponse> {
  const { collection, productId } = query;
  if (!invoke) return { collection, productId, channel: query.channel ?? "release", total: 0, hasMore: false, items: [] };
  const page = await invoke("resource_changelogs", { channel: "release", ...query });
  if (!Array.isArray(page?.items)) throw new Error("更新历史格式异常");
  return page;
}

export interface MarketFace extends FirmwareResource {
  animationUrl?: string;
  categories?: { styles?: string[]; features?: string[]; appCategories?: string[]; gamePlays?: string[] };
  surgeScore?: number;
  officialComponent?: {
    component: "canopus" | "corona";
    managerVersion?: string;
    hardwareModels?: string[];
    managerRuntime?: { frameworkRevision: number; targetId: string };
    version: string;
    author: string;
    license: string;
    homepage: string;
    sourceUrl: string;
    buildNotes: string;
    changes: string;
  };
  latestChangelog?: LatestChangelog | null;
  cataloguePage?: number;
  supportsDepth?: boolean;
  videoTemplateId?: string;
  /** 资源 id（一个表盘；列表里一个资源只出现一次） */
  id: string;
  /** 当前设备对应的设备行 id（下载/封面/更新都按它） */
  variantId: string;
  name: string;
  description?: string | null;
  tags: string[];
  /** 画布 [宽, 高]：212×520 / 192×490 / 336×480 / 432×514 */
  screen: [number, number];
  /** 适配设备展示名（服务端按画布给） */
  device?: string | null;
  /** 服务端从 .bin 内嵌预览解出来的封面（PNG，含原始圆角） */
  coverUrl: string;
  /** 作品共用的已发布画廊，支持混合尺寸，保留作者排序 */
  gallery?: MarketGalleryItem[];
  /** 付费表盘动态展柜清单 URL（仅已有展柜素材的付费表盘返回；免费表盘为空） */
  showcaseUrl?: string | null;
  /** 包内表盘 id（管理页把「设备上的表盘」对上更新用） */
  watchfaceId?: string;
  /** 内容指纹（sha256），与本地安装记录比较判断可更新 */
  sha?: string;
  /** 安装文件类型，集市主栏另按作品用途选择。 */
  restype?: ResourceKind;
  /** 资源作者，缺省时可从创作者名称或来源署名获取 */
  author?: string | null;
  /** 快应用包名 / 版本（当前设备那一份的） */
  appPackage?: string | null;
  appVersion?: string | null;
  appVersionCode?: number | null;
  /** 快应用可用型号白名单（服务端已按当前设备过滤，这里只做展示兜底） */
  onlyModels?: string | null;
  /** free = 集市上传的免费表盘；paid = 从付费资源同步来的（已购走授权通道安装，否则跳爱发电） */
  /** kind=paid 时的爱发电商品页 */
  buyUrl?: string | null;
  /** kind=paid 时对应的付费资源 id（与 paid_list 的 product_id 对上 = 已购买） */
  paidProductId?: string | null;
  hasTrial?: boolean;
  trialUpdate?: boolean;
  trialNeedsCheck?: boolean;
  trialSummary?: {
    trialVariantId: string;
    version: string;
    fileCount: number;
    totalSize: number;
    updatedAt: number;
    latestSha: string;
  };
  /** 卡片名称下的价格：免费固定显示「免费」；付费显示 `¥{price}`，没填就显示「付费」。
   *  会员登录时这里是服务端算好的会员价（¥1 / 尊享表盘 ¥0）。 */
  price?: string | null;
  /** 原价（会员对照用；非会员时与 `price` 相同） */
  listPrice?: string | null;
  /** 带「会员尊享」标签：8 元及以上会员 0 元，6 元会员按原价 */
  memberOnly?: boolean;
  /** 当前设备行维护期间不提供更新。 */
  maintenance?: boolean;
  /** 本机装过这个设备行 */
  installed?: boolean;
  /** 装过，且服务端内容已变（可更新） */
  has_update?: boolean;
  /** 后台勾了「屏蔽小米手环 9 Pro」（9 Pro 请求时服务端已把这条筛掉，仅作状态兜底） */
  block9Pro?: boolean;
  /** 按型号屏蔽的设备代号（逗号分隔，如 "xmrw5"）：当前设备命中时服务端已筛掉，
   *  这里拿它兜住「详情页开着时换了设备」的情况。老服务端没有这个字段 = 不屏蔽。 */
  blockModels?: string | null;
  /** 资源来源：'own' = 自家，'ext' = 第三方（AstroBox 官方源同步进来的）。老服务端没有这字段 = 自家。 */
  source?: string;
  /** 第三方来源署名（详情页「作者 · 来自 AstroBox」） */
  sourceLabel?: string | null;
  size?: number;
  /** 上架时间（秒级时间戳） */
  createdAt?: number;
  listedAt?: number;
  downloads?: number;
  /** 服务端提供的参考值 */
  orderScore?: number;
  downloadScore?: number;
  sortOrder?: number;
}

/** 集市顶部 Banner（linkUrl 为空 = 点它去付费表盘页） */
export interface MarketBanner {
  id: string;
  imageUrl: string;
  linkUrl?: string | null;
}

export interface FeaturedBanner extends MarketBanner {
  title?: string;
  subtitle?: string;
  imageMode?: "full" | "layered";
  targetType?: "url" | "workbench_video" | "workbench_depth" | "workbench_album" | "market_category" | "market_quick" | "market_face" | "ranking";
  targetId?: string;
  vendor?: string;
  sortOrder?: number;
}

export interface MarketHome {
  configRevision?: number;
  banners: FeaturedBanner[];
  taxonomy?: Record<string, Array<{code:string; label:string}>>;
}

export interface MarketOrderRequest {
  scene: "home_curation" | "feed" | "ranking" | "photo";
  w?: number;
  h?: number;
  app?: string;
  vendor?: string;
  model?: string;
  device?: string;
  member?: string;
  deviceCode?: string;
  deviceFirmware?: string;
  previewUnconnected?: boolean;
  channel?: "watchface" | "app" | "ext_theme" | "plugin";
  code?: string;
  dim?: number;
  zone?: string;
  apiLevel?: number;
  ownedProductIds?: string[];
  installedPackages?: string[];
  ownedKeys?: string[];
  editableKeys?: string[];
}

export interface FeaturedShelfOrder {
  section: "watchface" | "app";
  code: string;
  title: string;
  ids: string[];
  pinned?: boolean;
}

export interface MarketOrder {
  shelves?: FeaturedShelfOrder[];
  nextTransitionAt?: number | null;
  configRevision: number;
  orderRevision: string | number;
  featured?: Record<string, string[]>;
  categoryPreviews?: Record<string, Record<string, string[]>>;
  dynamicIds?: string[];
  ids?: string[];
  homeKeys?: string[];
  catalogKeys?: string[];
}

export async function marketOrder(request: MarketOrderRequest): Promise<MarketOrder> {
  if (!invoke) throw new Error("集市服务不可用");
  return invoke("market_order", { request });
}

export interface MarketList {
  configRevision?: number;
  hasCanopusModules?: boolean;
  hasResourcePacks?: boolean;
  offset?: number;
  nextOffset?: number | null;
  snapshot?: string;
  faces: MarketFace[];
  banners: MarketBanner[];
  screen?: [number, number] | null;
  /** 当前请求的设备是不是小米手环 9 Pro（服务端按型号判定） */
  ninePro?: boolean;
  /** 当前设备的 AstroBox 代号（如 xmrw5 = 红米手表 5；认不出为 null） */
  deviceCode?: string | null;
}
