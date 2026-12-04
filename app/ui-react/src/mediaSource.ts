/**
 * 视频表盘的额外素材来源：GIF 动图和安卓实况照片。
 *
 * 视频、GIF、实况照片最终都要变成「一串 PNG 帧」交给现有生成链路，
 * 所以这里只负责两件事：GIF 原始文件 → 逐帧完整画面；实况照片 → 内嵌的那段 MP4。
 */

import { parseGIF, decompressFrame, type GifImageFrame } from "gifuct-js";
import { sniffImageMime } from "./tauri";

export interface GifFrame {
  /** 已经合成好的完整画面（尺寸等于 GIF 的逻辑尺寸） */
  canvas: HTMLCanvasElement;
  /** 这一帧开始显示的时间（秒） */
  at: number;
}

export interface GifDecoded {
  width: number;
  height: number;
  /** 整轮播完的总时长（秒） */
  duration: number;
  frames: GifFrame[];
}

/**
 * 解码预算：整轮帧都留全尺寸快照，超过这个总像素数就不解。
 * 432×514 约 0.9MB 一帧，5000 万像素约 200MB，再高容易把低端机打爆。
 */
const MAX_TOTAL_PIXELS = 50_000_000;

export function isGifFile(file: File): boolean {
  return /^image\/gif$/i.test(file.type) || /\.gif$/i.test(file.name);
}

export function isVideoFile(file: File): boolean {
  return /^video\//i.test(file.type) || /\.(mp4|m4v|mov|webm|3gp)$/i.test(file.name);
}

export function isStillImageFile(file: File): boolean {
  return /^image\//i.test(file.type) || /\.(jpe?g|png|heic|heif|webp|bmp)$/i.test(file.name);
}

/**
 * 系统文件选择器的类型白名单。
 *
 * `accept` 只写通配符（image/* / video/*）时，不少 ROM 的相册与文件管理器仍会把视频列出来，
 * 用户点到才发现格式不对。收窄成具体类型后，系统选择器会把不匹配的文件隐藏或置灰。
 * 个别第三方文件管理器会无视 accept，所以选中后还会用 sniffMediaKind 按文件头再校验一次。
 */

/** 照片表盘 / 视频表盘底图：只要静态图片（GIF 归到动图，不在这里） */
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/bmp";

/** 视频表盘素材：视频 + GIF + 实况照片（实况在系统里就是 jpg / heic） */
export const VIDEO_ACCEPT = "video/*,image/gif,image/jpeg,image/heic,image/heif";

export type MediaKind = "photo" | "gif" | "video" | "unknown";

/**
 * 按文件头判定素材类型，不信任扩展名和 file.type（安卓上两者都可能为空或乱标）。
 * ftyp box 同时用于 HEIC（照片）和 MP4/MOV（视频），靠 brand 区分。
 */
export function sniffMediaKind(u8: Uint8Array): MediaKind {
  const mime = sniffImageMime(u8);
  if (mime === "image/gif") return "gif";
  if (mime) return "photo";
  if (u8.length > 12 && u8[4] === 0x66 && u8[5] === 0x74 && u8[6] === 0x79 && u8[7] === 0x70) {
    const brand = String.fromCharCode(u8[8], u8[9], u8[10], u8[11]);
    return /^(heic|heix|hevc|hevx|mif1|msf1|avif)$/i.test(brand) ? "photo" : "video";
  }
  // Matroska / WebM
  if (u8.length > 3 && u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) {
    return "video";
  }
  return "unknown";
}

/**
 * 纯 JS 解码 GIF：按 disposal 规则把每帧合成成完整画面，并带上时间戳。
 * 透明像素保持透明，调用方决定铺什么底色。
 */
export function decodeGif(bytes: Uint8Array): GifDecoded {
  const gif = parseGIF(bytes);
  const width = Number(gif?.lsd?.width) || 0;
  const height = Number(gif?.lsd?.height) || 0;
  if (!width || !height) throw new Error("这张动图读不出尺寸");

  const raw = gif.frames.filter((frame): frame is GifImageFrame => !!frame.image);
  if (!raw.length) throw new Error("这张动图没有可用帧");
  if (width * height * raw.length > MAX_TOTAL_PIXELS || raw.some(({ image }) => {
    const patch = image.descriptor;
    return patch.width <= 0 || patch.height <= 0 ||
      patch.left + patch.width > width || patch.top + patch.height > height;
  })) {
    throw new Error("这张动图太大，请先在相册里裁剪或缩小再试");
  }

  const board = document.createElement("canvas");
  board.width = width;
  board.height = height;
  const bctx = board.getContext("2d");
  if (!bctx) throw new Error("画布不可用");

  const patch = document.createElement("canvas");
  const pctx = patch.getContext("2d");
  if (!pctx) throw new Error("画布不可用");

  const frames: GifFrame[] = [];
  let at = 0;
  let prevDims: { left: number; top: number; width: number; height: number } | null = null;
  let prevDisposal = 0;
  let saved: ImageData | null = null;

  for (const frame of raw) {
    const f = decompressFrame(frame, gif.gct, true);
    // 上一帧的 disposal：2 = 显示完清掉它占的矩形，3 = 恢复成更早的画面
    if (prevDims) {
      if (prevDisposal === 2) {
        bctx.clearRect(prevDims.left, prevDims.top, prevDims.width, prevDims.height);
      } else if (prevDisposal === 3 && saved) {
        bctx.putImageData(saved, 0, 0);
      }
    }
    if (Number(f.disposalType) === 3) {
      saved = bctx.getImageData(0, 0, width, height);
    } else {
      saved = null;
    }

    const dw = Number(f.dims?.width) || 0;
    const dh = Number(f.dims?.height) || 0;
    if (dw > 0 && dh > 0 && f.patch?.length) {
      patch.width = dw;
      patch.height = dh;
      pctx.putImageData(new ImageData(new Uint8ClampedArray(f.patch), dw, dh), 0, 0);
      // 走 drawImage 做 alpha 合成，本帧的透明像素才会露出之前的画面
      bctx.drawImage(patch, Number(f.dims.left) || 0, Number(f.dims.top) || 0);
    }

    // 后面的帧还会继续往 board 上叠，每帧单独留一份快照
    const snap = document.createElement("canvas");
    snap.width = width;
    snap.height = height;
    snap.getContext("2d")?.drawImage(board, 0, 0);
    frames.push({ canvas: snap, at });

    // GIF 的 delay 单位是毫秒；0 或异常值按 2fps 兜底
    const delayMs = Math.max(20, Number(f.delay) || 0);
    at += delayMs / 1000;
    prevDims = f.dims;
    prevDisposal = Number(f.disposalType) || 0;
  }

  return { width, height, duration: at, frames };
}

/** 二分找出某一时刻正在显示的那一帧 */
export function frameAt(decoded: GifDecoded, t: number): GifFrame {
  const { frames } = decoded;
  if (!frames.length) throw new Error("这张动图没有可用帧");
  const time = Math.max(0, Math.min(t, Math.max(0, decoded.duration - 1e-4)));
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].at <= time) lo = mid;
    else hi = mid - 1;
  }
  return frames[lo];
}

/**
 * 安卓实况照片：主流形态是「JPEG 尾部内嵌一段 MP4」。
 * XMP 里用 GCamera:MicroVideoOffset 或 Container:Directory 的 Item:Length 记长度。
 * 切出 MP4 返回；不是实况图或解不出时返回 null。
 */
export function extractMotionPhotoMp4(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 1024) return null;
  // 只认 JPEG（0xFFD8 打头）
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  const decoder = new TextDecoder("latin1");
  const win = 640 * 1024;
  const head = decoder.decode(bytes.subarray(0, Math.min(bytes.length, win)));
  const tailFrom = Math.max(0, bytes.length - win);
  const tail = tailFrom > 0 ? decoder.decode(bytes.subarray(tailFrom)) : "";
  const text = `${head}\n${tail}`;

  let mp4Len = 0;
  const mv = text.match(/MicroVideoOffset="(\d+)"/);
  if (mv) mp4Len = Number(mv[1]) || 0;

  if (!mp4Len) {
    // 新版标准：Container:Directory 里 Item:Semantic="MotionPhoto" 的那一项
    const dir = text.match(/<Container:Directory[\s\S]*?<\/Container:Directory>/);
    if (dir) {
      const items = dir[0].match(/<Container:Item[^>]*>/g) || [];
      for (const item of items) {
        if (!/Semantic="MotionPhoto"/i.test(item)) continue;
        const m = item.match(/Item:Length="(\d+)"/i);
        if (m) mp4Len = Number(m[1]) || 0;
      }
    }
  }
  if (mp4Len && mp4Len < bytes.length) {
    const guess = bytes.length - mp4Len;
    // MP4 的第 5~8 字节必须是 ftyp；个别厂商会补 padding，附近再找一圈
    const at = findFtypNear(bytes, guess, 4096);
    if (at >= 0) return bytes.subarray(at);
  }

  // 兜底：vivo（VMotionPhoto）等私有格式的 XMP 字段名不一样，
  // 但它仍然把 MP4 接在 JPEG 尾部，直接在文件尾找 MP4 的 ftyp 头。
  const trailing = findTrailingMp4(bytes);
  return trailing >= 0 ? bytes.subarray(trailing) : null;
}

/**
 * ftyp box 判定：前 4 字节是盒子长度、接着是 "ftyp"，且整个盒子落在文件内。
 * 不校验品牌字段——vivo 等厂商会写非标准 brand，校验它就漏了。
 */
function isFtypAt(bytes: Uint8Array, i: number): boolean {
  if (i < 0 || i + 8 > bytes.length) return false;
  if (
    bytes[i + 4] !== 0x66 ||
    bytes[i + 5] !== 0x74 ||
    bytes[i + 6] !== 0x79 ||
    bytes[i + 7] !== 0x70
  ) {
    return false;
  }
  const size =
    ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  return size >= 8 && i + size <= bytes.length;
}

function findFtypNear(bytes: Uint8Array, guess: number, span: number): number {
  const from = Math.max(0, guess - span);
  const to = Math.min(bytes.length - 8, guess + span);
  for (let i = from; i <= to; i += 1) {
    if (isFtypAt(bytes, i)) return i;
  }
  return -1;
}

/** 从文件尾部往前找 MP4 起点；只扫最后 24MB，超大视频附件不会拖慢选中 */
function findTrailingMp4(bytes: Uint8Array): number {
  const window = Math.min(bytes.length, 24 * 1024 * 1024);
  const from = Math.max(0, bytes.length - window);
  for (let i = bytes.length - 8; i >= from; i -= 1) {
    if (isFtypAt(bytes, i)) return i;
  }
  return -1;
}
