import { abortReason, throwIfAborted } from "./api"

export const PHOTO_ACCEPT = "image/*"

type Size = { width: number; height: number }
type PhotoHeader = { mime: string; size?: Size }

function fourCC(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}

function exifSwapsAxes(data: DataView, start: number, end: number) {
  if (start + 8 > end) return false
  const order = data.getUint16(start)
  const little = order === 0x4949
  if (
    (!little && order !== 0x4d4d) ||
    data.getUint16(start + 2, little) !== 42
  )
    return false
  const directory = start + data.getUint32(start + 4, little)
  if (directory < start + 8 || directory + 2 > end) return false
  const count = data.getUint16(directory, little)
  for (
    let i = 0, entry = directory + 2;
    i < count && entry + 12 <= end;
    i++, entry += 12
  ) {
    if (
      data.getUint16(entry, little) === 0x0112 &&
      data.getUint16(entry + 2, little) === 3 &&
      data.getUint32(entry + 4, little) === 1
    ) {
      const orientation = data.getUint16(entry + 8, little)
      return orientation >= 5 && orientation <= 8
    }
  }
  return false
}

function orientedSize(size: Size | undefined, swap: boolean) {
  return swap && size ? { width: size.height, height: size.width } : size
}

function jpegSize(bytes: Uint8Array, data: DataView) {
  let size: Size | undefined
  let swap = false
  let offset = 2
  while (offset + 3 < bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1]
    if (marker === 0xff) {
      offset++
      continue
    }
    if (marker === 0xda || marker === 0xd9) break
    const length = data.getUint16(offset + 2)
    const end = offset + 2 + length
    if (length < 2 || end > bytes.length) break
    if (
      marker === 0xe1 &&
      length >= 8 &&
      fourCC(bytes, offset + 4) === "Exif" &&
      data.getUint16(offset + 8) === 0
    ) {
      swap = exifSwapsAxes(data, offset + 10, end)
    }
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc &&
      length >= 8
    ) {
      size = {
        width: data.getUint16(offset + 7),
        height: data.getUint16(offset + 5),
      }
    }
    offset = end
  }
  return orientedSize(size, swap)
}

function pngSize(bytes: Uint8Array, data: DataView) {
  if (bytes.length < 33 || fourCC(bytes, 12) !== "IHDR") return
  const size = { width: data.getUint32(16), height: data.getUint32(20) }
  for (let offset = 33; offset + 12 <= bytes.length; ) {
    const end = offset + 12 + data.getUint32(offset)
    if (end > bytes.length) break
    if (fourCC(bytes, offset + 4) === "eXIf")
      return orientedSize(size, exifSwapsAxes(data, offset + 8, end - 4))
    offset = end
  }
  return size
}

function webpSize(bytes: Uint8Array, data: DataView) {
  const uint24 = (at: number) =>
    bytes[at] + bytes[at + 1] * 256 + bytes[at + 2] * 65536
  let size: Size | undefined
  let swap = false
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const length = data.getUint32(offset + 4, true)
    const start = offset + 8
    const end = start + length
    if (end > bytes.length) break
    const chunk = fourCC(bytes, offset)
    if (chunk === "VP8X" && length >= 10) {
      size = { width: uint24(start + 4) + 1, height: uint24(start + 7) + 1 }
    } else if (
      !size && chunk === "VP8 " && length >= 10 && uint24(start + 3) === 0x2a019d
    ) {
      size = {
        width: data.getUint16(start + 6, true) & 0x3fff,
        height: data.getUint16(start + 8, true) & 0x3fff,
      }
    } else if (!size && chunk === "VP8L" && length >= 5 && bytes[start] === 0x2f) {
      const packed = data.getUint32(start + 1, true)
      size = {
        width: (packed & 0x3fff) + 1,
        height: ((packed >>> 14) & 0x3fff) + 1,
      }
    } else if (chunk === "EXIF") {
      const tiff = fourCC(bytes, start) === "Exif" ? start + 6 : start
      swap = exifSwapsAxes(data, tiff, end)
    }
    offset = end + (length % 2)
  }
  return orientedSize(size, swap)
}

function isoPhotoMime(bytes: Uint8Array, data: DataView) {
  if (bytes.length < 16 || fourCC(bytes, 4) !== "ftyp") return ""
  const brands = [fourCC(bytes, 8)]
  const end = Math.min(bytes.length, data.getUint32(0), 4096)
  for (let offset = 16; offset + 4 <= end; offset += 4)
    brands.push(fourCC(bytes, offset))
  if (brands.some((brand) => /^(avif|avis)$/.test(brand))) return "image/avif"
  if (brands.some((brand) => /^(heic|heix|hevc|hevx)$/.test(brand))) return "image/heic"
  if (brands.some((brand) => /^(mif1|msf1|heif)$/.test(brand))) return "image/heif"
  return ""
}

export function inspectPhoto(bytes: Uint8Array): PhotoHeader {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const signature = fourCC(bytes, 0)
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { mime: "image/jpeg", size: jpegSize(bytes, data) }
  if (signature === "\x89PNG")
    return { mime: "image/png", size: pngSize(bytes, data) }
  if (signature === "RIFF" && fourCC(bytes, 8) === "WEBP")
    return { mime: "image/webp", size: webpSize(bytes, data) }
  if (signature === "GIF8") {
    const size = bytes.length >= 10
      ? { width: data.getUint16(6, true), height: data.getUint16(8, true) }
      : undefined
    return { mime: "image/gif", size }
  }
  if (signature.startsWith("BM")) {
    let size: Size | undefined
    if (bytes.length >= 26) {
      const dib = data.getUint32(14, true)
      if (dib === 12)
        size = {
          width: data.getUint16(18, true),
          height: data.getUint16(20, true),
        }
      else if (dib >= 40)
        size = {
          width: data.getInt32(18, true),
          height: Math.abs(data.getInt32(22, true)),
        }
    }
    return { mime: "image/bmp", size }
  }
  return { mime: isoPhotoMime(bytes, data) }
}

function readWithFileReader(
  blob: Blob,
  method: "readAsArrayBuffer" | "readAsDataURL",
  signal?: AbortSignal,
) {
  return new Promise<string | ArrayBuffer>((resolve, reject) => {
    throwIfAborted(signal)
    const reader = new FileReader()
    const abort = () => reader.abort()
    reader.onload = () => {
      if (reader.result === null) reject(new Error("没有读到图片数据"))
      else resolve(reader.result)
    }
    reader.onerror = () => reject(reader.error)
    reader.onabort = () => reject(abortReason(signal))
    reader.onloadend = () => signal?.removeEventListener("abort", abort)
    reader[method](blob)
    signal?.addEventListener("abort", abort, { once: true })
  })
}

export async function readPhotoBytes(blob: Blob, signal?: AbortSignal) {
  throwIfAborted(signal)
  let bytes: ArrayBuffer
  try {
    bytes = await blob.arrayBuffer()
  } catch {
    throwIfAborted(signal)
    try {
      const result = await readWithFileReader(blob, "readAsArrayBuffer", signal)
      if (!(result instanceof ArrayBuffer)) throw new Error()
      bytes = result
    } catch {
      throwIfAborted(signal)
      throw new Error("无法从来源读取照片，请先将照片保存到本机，再重新选择")
    }
  }
  throwIfAborted(signal)
  if (!bytes.byteLength) throw new Error("这张照片是空文件，请重新选择")
  return bytes
}

export async function photoDataURL(blob: Blob, signal?: AbortSignal) {
  const result = await readWithFileReader(blob, "readAsDataURL", signal)
  if (typeof result !== "string") throw new Error("没有读到图片数据")
  return result
}
