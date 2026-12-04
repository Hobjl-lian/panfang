import { throwIfAborted } from "./api"

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < CRC_TABLE.length; i++) {
  let c = i
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[i] = c >>> 0
}

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** STORE archive ported from the old /ab page. PNGs already carry compressed data. */
export async function zipFrames(frames: Blob[], signal: AbortSignal) {
  const encoder = new TextEncoder()
  const parts: BlobPart[] = []
  const directory: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  let directorySize = 0

  for (const [index, frame] of frames.entries()) {
    throwIfAborted(signal)
    const name = encoder.encode("f" + String(index).padStart(3, "0") + ".png")
    const crc = crc32(new Uint8Array(await frame.arrayBuffer()))
    const local = new Uint8Array(30 + name.length)
    const ld = new DataView(local.buffer)
    ld.setUint32(0, 0x04034b50, true)
    ld.setUint16(4, 20, true)
    ld.setUint16(6, 0x0800, true)
    ld.setUint32(14, crc, true)
    ld.setUint32(18, frame.size, true)
    ld.setUint32(22, frame.size, true)
    ld.setUint16(26, name.length, true)
    local.set(name, 30)
    parts.push(local, frame)

    const entry = new Uint8Array(46 + name.length)
    const ed = new DataView(entry.buffer)
    ed.setUint32(0, 0x02014b50, true)
    ed.setUint16(4, 20, true)
    ed.setUint16(6, 20, true)
    ed.setUint16(8, 0x0800, true)
    ed.setUint32(16, crc, true)
    ed.setUint32(20, frame.size, true)
    ed.setUint32(24, frame.size, true)
    ed.setUint16(28, name.length, true)
    ed.setUint32(42, offset, true)
    entry.set(name, 46)
    directory.push(entry)
    directorySize += entry.length
    offset += local.length + frame.size
  }

  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, frames.length, true)
  ev.setUint16(10, frames.length, true)
  ev.setUint32(12, directorySize, true)
  ev.setUint32(16, offset, true)
  return new Blob([...parts, ...directory, end], { type: "application/zip" })
}
