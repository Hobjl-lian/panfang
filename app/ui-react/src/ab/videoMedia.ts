import {
  decodeGif,
  frameAt,
  sniffMediaKind,
  type GifDecoded,
} from "../mediaSource"
import { clamp, context, type Pose } from "./canvas"
import { abortReason, throwIfAborted, type VideoSlot, type VideoStyle } from "./api"

interface MediaInfo {
  width: number
  height: number
  duration: number
  name: string
  dispose: () => void
}

interface VideoMedia extends MediaInfo {
  kind: "video"
  url: string
  video: HTMLVideoElement
}

interface GifMedia extends MediaInfo {
  kind: "gif"
  gif: GifDecoded
}

export type Media = VideoMedia | GifMedia

export const MAX_DURATION = 5
export const MIB = 1024 * 1024
export const QUALITY = {
  eco: { label: "省电", fps: 12, max: 60 },
  standard: { label: "标准", fps: 24, max: 300 },
  smooth: { label: "流畅", fps: 30, max: 300 },
  silky: { label: "丝滑", fps: 45, max: 180 },
} as const
export type Quality = keyof typeof QUALITY

export function framePlan(
  start: number,
  end: number,
  quality: Quality,
  style: VideoStyle,
) {
  const duration = Math.max(0.02, end - start)
  const setting = QUALITY[quality]
  const cap =
    quality === "eco" && style.device_type === "M67" ? 30 : setting.max
  const count = clamp(
    Math.min(
      Math.round(setting.fps * duration),
      cap,
      Math.floor(duration * 60),
    ),
    1,
    300,
  )
  return { count, fps: clamp(count / duration, 1, 60) }
}

function videoEvent(
  video: HTMLVideoElement,
  event: string,
  signal: AbortSignal,
  ready?: () => boolean,
  ms = 6000,
) {
  return new Promise<void>((resolve, reject) => {
    throwIfAborted(signal)
    const finish = (error?: unknown) => {
      clearTimeout(timeout)
      signal.removeEventListener("abort", abort)
      video.removeEventListener(event, success)
      video.removeEventListener("error", fail)
      if (error) reject(error)
      else resolve()
    }
    const success = () => finish()
    const abort = () => finish(abortReason(signal))
    const fail = () => finish(new Error("视频无法读取，请试试 MP4 或 GIF"))
    const timeout = window.setTimeout(() => {
      if (ready?.()) finish()
      else finish(new Error("读取视频画面超时，请换一段视频试试"))
    }, ms)
    signal.addEventListener("abort", abort, { once: true })
    video.addEventListener(event, success, { once: true })
    video.addEventListener("error", fail, { once: true })
  })
}

export async function openVideo(url: string, signal: AbortSignal) {
  const video = document.createElement("video")
  video.muted = true
  video.defaultMuted = true
  video.playsInline = true
  video.preload = "auto"
  video.setAttribute("aria-hidden", "true")
  video.className = "ab-decoder"
  document.body.appendChild(video)
  const dispose = () => {
    video.pause()
    video.removeAttribute("src")
    video.load()
    video.remove()
  }
  try {
    const ready = videoEvent(
      video,
      "loadedmetadata",
      signal,
      () => video.readyState >= 1,
      12_000,
    )
    video.src = url
    await ready
    if (
      !Number.isFinite(video.duration) ||
      !video.duration ||
      !video.videoWidth ||
      !video.videoHeight
    ) {
      throw new Error("这段视频没有可用画面")
    }
    return { video, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

export async function seekVideo(
  video: HTMLVideoElement,
  time: number,
  signal: AbortSignal,
) {
  const target = clamp(time, 0, Math.max(0, video.duration - 0.001))
  if (Math.abs(video.currentTime - target) > 0.0005 || video.seeking) {
    video.currentTime = target
    if (video.seeking) {
      await videoEvent(
        video,
        "seeked",
        signal,
        () => !video.seeking && video.readyState >= 2,
        2500,
      )
    }
  }
  if (video.readyState < 2)
    await videoEvent(video, "loadeddata", signal, () => video.readyState >= 2)
}

export async function readMedia(
  file: File,
  signal: AbortSignal,
): Promise<Media> {
  const kind = sniffMediaKind(
    new Uint8Array(await file.slice(0, 64).arrayBuffer()),
  )
  throwIfAborted(signal)
  if (kind === "gif") {
    const bytes = new Uint8Array(await file.arrayBuffer())
    throwIfAborted(signal)
    const gif = decodeGif(bytes)
    return {
      kind,
      gif,
      name: file.name,
      width: gif.width,
      height: gif.height,
      duration: gif.duration,
      dispose: () => {
        for (const { canvas } of gif.frames) canvas.width = canvas.height = 1
        gif.frames.length = 0
      },
    }
  }
  if (
    kind !== "video" &&
    (kind !== "unknown" || !file.type.startsWith("video/"))
  ) {
    throw new Error("请选择视频或 GIF。iPhone 实况照片可以先存储为视频。")
  }
  const url = URL.createObjectURL(file)
  try {
    const { video, dispose } = await openVideo(url, signal)
    return {
      kind: "video",
      name: file.name,
      url,
      video,
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
      dispose: () => {
        dispose()
        URL.revokeObjectURL(url)
      },
    }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

export function mediaFrame(media: Media, time: number) {
  return media.kind === "gif" ? frameAt(media.gif, time).canvas : media.video
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  radius: number,
) {
  const x = -w / 2
  const y = -h / 2
  const r = clamp(radius, 0, Math.min(w, h) / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export function clampCrop(
  pose: Pose,
  media: Media,
  width: number,
  height: number,
) {
  const s = Math.max(width / media.width, height / media.height) * pose.scale
  const maxX = Math.max(0, (media.width * s - width) / 2)
  const maxY = Math.max(0, (media.height * s - height) / 2)
  return {
    ...pose,
    x: clamp(pose.x, -maxX, maxX),
    y: clamp(pose.y, -maxY, maxY),
  }
}

export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  source: { width: number; height: number },
  pose: Pose,
  slot?: VideoSlot | null,
  spriteOnly = false,
) {
  const { width, height } = ctx.canvas
  const win = slot?.window ?? { x: 0, y: 0, w: width, h: height }
  ctx.save()
  ctx.translate(
    win.x + win.w / 2 - (spriteOnly ? (slot?.sprite_box.x ?? 0) : 0),
    win.y + win.h / 2 - (spriteOnly ? (slot?.sprite_box.y ?? 0) : 0),
  )
  if (win.rot) ctx.rotate((win.rot * Math.PI) / 180)
  roundedRect(ctx, win.w, win.h, win.radius ?? 0)
  ctx.clip()
  ctx.fillStyle = "#000"
  ctx.fillRect(-win.w / 2, -win.h / 2, win.w, win.h)
  const s = Math.max(win.w / source.width, win.h / source.height) * pose.scale
  const dw = source.width * s
  const dh = source.height * s
  ctx.translate(pose.x, pose.y)
  ctx.scale(pose.flipX ? -1 : 1, pose.flipY ? -1 : 1)
  ctx.drawImage(image, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()
}

export function drawTrackFrame(
  canvas: HTMLCanvasElement,
  image: CanvasImageSource,
  source: Media,
  offset: number,
  width: number,
) {
  const ctx = context(canvas)
  const height = canvas.height
  const s = Math.max(width / source.width, height / source.height)
  ctx.save()
  ctx.beginPath()
  ctx.rect(offset, 0, width, height)
  ctx.clip()
  ctx.drawImage(
    image,
    offset + (width - source.width * s) / 2,
    (height - source.height * s) / 2,
    source.width * s,
    source.height * s,
  )
  ctx.restore()
}
