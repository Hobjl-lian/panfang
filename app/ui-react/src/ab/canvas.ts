import {
  drawClampedBlur,
  drawExtendedPhotoBackground,
  type PhotoTransformGeom,
} from "../canvasBlur"
import { abortReason, throwIfAborted, type Screen } from "./api"
import { inspectPhoto, photoDataURL, readPhotoBytes } from "./photoFile"

export type Pose = {
  x: number
  y: number
  scale: number
  rotation: number
  flipX: boolean
  flipY: boolean
}

export const DEFAULT_POSE: Pose = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  flipX: false,
  flipY: false,
}
export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

export function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  return canvas
}

export function context(canvas: HTMLCanvasElement, readFrequently = false) {
  const ctx = canvas.getContext("2d", { willReadFrequently: readFrequently })
  if (!ctx) throw new Error("浏览器暂时无法处理图片，请关闭其他页面后重试")
  ctx.imageSmoothingQuality = "high"
  return ctx
}

export function releaseCanvas(canvas?: HTMLCanvasElement | null) {
  if (canvas) canvas.width = canvas.height = 1
}

export function canvasBlob(
  canvas: HTMLCanvasElement,
  type = "image/png",
  quality?: number,
) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error("图片生成失败，请重试"))
      },
      type,
      quality,
    )
  })
}

export function loadImage(url: string, signal?: AbortSignal) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    throwIfAborted(signal)
    const image = new Image()
    if (/^https?:\/\//i.test(url)) image.crossOrigin = "anonymous"
    const finish = (error?: unknown) => {
      clearTimeout(timeout)
      signal?.removeEventListener("abort", abort)
      image.onload = image.onerror = null
      if (error) {
        image.removeAttribute("src")
        reject(error)
      } else resolve(image)
    }
    const abort = () => finish(abortReason(signal))
    const timeout = window.setTimeout(
      () => finish(new Error("图片加载超时，请重试")),
      15_000,
    )
    image.onload = () => finish()
    image.onerror = () =>
      finish(new Error("图片无法读取，请换一张 PNG 或 JPEG"))
    signal?.addEventListener("abort", abort, { once: true })
    image.src = url
  })
}

function fitImage(width: number, height: number, maxSide: number) {
  const ratio = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  }
}

function drawDecodedImage(
  image: ImageBitmap | HTMLImageElement,
  maxSide: number,
  signal?: AbortSignal,
) {
  throwIfAborted(signal)
  const width = "naturalWidth" in image ? image.naturalWidth : image.width
  const height = "naturalHeight" in image ? image.naturalHeight : image.height
  if (!width || !height) throw new Error("图片尺寸无效")
  const size = fitImage(width, height, maxSide)
  const canvas = makeCanvas(size.width, size.height)
  try {
    context(canvas).drawImage(image, 0, 0, size.width, size.height)
    return canvas
  } catch (error) {
    releaseCanvas(canvas)
    throw error
  }
}

async function drawLoadedImage(
  url: string,
  maxSide: number,
  signal?: AbortSignal,
) {
  const image = await loadImage(url, signal)
  try {
    return drawDecodedImage(image, maxSide, signal)
  } finally {
    image.removeAttribute("src")
  }
}

async function decodeBlobCanvas(
  blob: Blob,
  maxSide: number,
  signal?: AbortSignal,
  releaseFile?: () => void,
) {
  let bytes: ArrayBuffer
  try {
    bytes = await readPhotoBytes(blob, signal)
  } finally {
    // Some Android providers invalidate the original File when its input is cleared.
    releaseFile?.()
  }
  throwIfAborted(signal)
  const header = inspectPhoto(new Uint8Array(bytes))
  const mime = header.mime || blob.type
  const safeBlob = new Blob([bytes], { type: mime })

  if (typeof createImageBitmap === "function") {
    try {
      const size = header.size
      const resize =
        size && size.width > 0 && size.height > 0 &&
        Math.max(size.width, size.height) > maxSide
          ? fitImage(size.width, size.height, maxSide)
          : undefined
      const bitmap = resize
        ? await createImageBitmap(safeBlob, {
            resizeWidth: resize.width,
            resizeHeight: resize.height,
            resizeQuality: "medium",
          })
        : await createImageBitmap(safeBlob)
      try {
        return drawDecodedImage(bitmap, maxSide, signal)
      } finally {
        bitmap.close()
      }
    } catch {
      throwIfAborted(signal)
    }
  }

  try {
    const url = URL.createObjectURL(safeBlob)
    try {
      return await drawLoadedImage(url, maxSide, signal)
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    throwIfAborted(signal)
  }

  try {
    const url = await photoDataURL(safeBlob, signal)
    return await drawLoadedImage(url, maxSide, signal)
  } catch {
    throwIfAborted(signal)
    if (/^image\/(heic|heif)(-sequence)?$/.test(mime))
      throw new Error("暂不支持 HEIC 格式照片，请在相册中转换为 JPG/PNG 后再选")
    if (mime === "image/avif")
      throw new Error("无法解码 AVIF 照片，请在相册中转换为 JPG/PNG 后再选")
    throw new Error("无法解码这张图片，请先在相册中缩小照片或另存为 JPG/PNG 后再选")
  }
}

export function blobCanvas(blob: Blob, signal?: AbortSignal) {
  return decodeBlobCanvas(blob, Infinity, signal)
}

export function photoCanvas(
  blob: Blob,
  signal?: AbortSignal,
  releaseFile?: () => void,
) {
  return decodeBlobCanvas(blob, 1200, signal, releaseFile)
}

export function photoGeom(
  source: { width: number; height: number },
  screen: Screen,
  pose: Pose,
): PhotoTransformGeom {
  const [w, h] = screen
  const scale = Math.max(w / source.width, h / source.height) * pose.scale
  return {
    dw: source.width * scale,
    dh: source.height * scale,
    cx: w / 2 + pose.x,
    cy: h / 2 + pose.y,
    rad: (pose.rotation * Math.PI) / 180,
    flipX: pose.flipX,
    flipY: pose.flipY,
  }
}

export function drawPhoto(
  ctx: CanvasRenderingContext2D,
  photo: CanvasImageSource,
  geom: PhotoTransformGeom,
) {
  ctx.save()
  ctx.translate(geom.cx, geom.cy)
  ctx.rotate(geom.rad)
  ctx.scale(geom.flipX ? -1 : 1, geom.flipY ? -1 : 1)
  ctx.drawImage(photo, -geom.dw / 2, -geom.dh / 2, geom.dw, geom.dh)
  ctx.restore()
}

function boxBlur(
  source: Uint8ClampedArray,
  result: Uint8ClampedArray,
  lines: number,
  length: number,
  stride: number,
  step: number,
  radius: number,
) {
  const divisor = 2 * radius + 1
  for (let line = 0; line < lines; line++) {
    const offset = line * stride
    for (let channel = 0; channel < 4; channel++) {
      const start = offset + channel
      let sum = 0
      for (let i = -radius; i <= radius; i++)
        sum += source[start + clamp(i, 0, length - 1) * step]
      for (let i = 0; i < length; i++) {
        result[start + i * step] = sum / divisor
        sum +=
          source[start + Math.min(length - 1, i + radius + 1) * step] -
          source[start + Math.max(0, i - radius) * step]
      }
    }
  }
}

// Older WebKit versions draw Canvas filters as plain drawImage calls.
// Reuse the shared background geometry, then blur its pixels when filters are absent.
function blurWithoutFilter(
  target: CanvasRenderingContext2D,
  width: number,
  height: number,
  blur: number,
) {
  const ratio = Math.min(1, 4 / blur)
  const w = Math.max(1, Math.round(width * ratio))
  const h = Math.max(1, Math.round(height * ratio))
  const board = makeCanvas(w, h)
  try {
    const ctx = context(board, true)
    ctx.drawImage(target.canvas, 0, 0, w, h)
    const pixels = ctx.getImageData(0, 0, w, h)
    const scratch = new Uint8ClampedArray(pixels.data.length)
    const radius = Math.max(1, Math.round(blur * ratio))
    for (let pass = 0; pass < 2; pass++) {
      boxBlur(pixels.data, scratch, h, w, w * 4, 4, radius)
      boxBlur(scratch, pixels.data, w, h, 4, w * 4, radius)
    }
    ctx.putImageData(pixels, 0, 0)
    target.clearRect(0, 0, width, height)
    target.drawImage(board, 0, 0, width, height)
  } finally {
    releaseCanvas(board)
  }
}

export function drawBackground(
  ctx: CanvasRenderingContext2D,
  screen: Screen,
  photo: HTMLCanvasElement | null,
  pose: Pose,
  color: string,
  blur: number,
  darken: number,
  extend = false,
) {
  const [w, h] = screen
  const filter = "filter" in CanvasRenderingContext2D.prototype
  const nativeBlur = filter ? blur : 0
  ctx.clearRect(0, 0, w, h)
  if (photo && extend) {
    drawExtendedPhotoBackground(
      ctx,
      w,
      h,
      photo,
      photoGeom(photo, screen, pose),
      nativeBlur,
      darken,
    )
    if (!filter && blur > 0.3) blurWithoutFilter(ctx, w, h, blur)
    return
  }
  drawClampedBlur(ctx, w, h, photo ? nativeBlur : 0, (target) => {
    target.fillStyle = color || "#090a0e"
    target.fillRect(0, 0, w, h)
    if (photo) drawPhoto(target, photo, photoGeom(photo, screen, pose))
  })
  if (photo && !filter && blur > 0.3) blurWithoutFilter(ctx, w, h, blur)
  if (photo && darken) {
    ctx.fillStyle = "rgba(0,0,0," + darken + ")"
    ctx.fillRect(0, 0, w, h)
  }
}

export function drawLayers(
  ctx: CanvasRenderingContext2D,
  images: HTMLImageElement[],
  screen: Screen,
) {
  for (const image of images) ctx.drawImage(image, 0, 0, ...screen)
}

/** Destination RGB always comes from the source photo, even after adding to its mask. */
export function composeForeground(
  photo: HTMLCanvasElement,
  mask: HTMLCanvasElement,
  out: HTMLCanvasElement,
) {
  const ctx = context(out)
  ctx.clearRect(0, 0, out.width, out.height)
  ctx.drawImage(mask, 0, 0, out.width, out.height)
  ctx.globalCompositeOperation = "source-in"
  ctx.drawImage(photo, 0, 0, out.width, out.height)
  ctx.globalCompositeOperation = "source-over"
}

export function maskFromGrayscale(
  image: CanvasImageSource,
  width: number,
  height: number,
) {
  const mask = makeCanvas(width, height)
  const ctx = context(mask, true)
  ctx.drawImage(image, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i + 3] = pixels.data[i]
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  return mask
}
