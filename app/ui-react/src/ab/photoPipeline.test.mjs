// Run from app/ui-react with Node 22.15+:
// node --experimental-transform-types --test src/ab/photoPipeline.test.mjs
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"

// Resolve the same extensionless TypeScript imports as the Vite bundle.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier))
      return next(specifier + ".ts", context)
    return next(specifier, context)
  },
})
const { blobCanvas, maskFromGrayscale, photoCanvas } = await import("./canvas.ts")
const { inspectPhoto } = await import("./photoFile.ts")
hooks.deregister()

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
  "base64",
)

function isoBrand(major, compatible = "") {
  const header = Buffer.alloc(16 + compatible.length)
  header.writeUInt32BE(header.length)
  header.write("ftyp" + major, 4)
  header.write(compatible, 16)
  return header
}

function jpegHeader(width, height, orientation) {
  const exif = Buffer.from(
    "ffd8ffe1002245786966000049492a0008000000010012010300010000000100000000000000",
    "hex",
  )
  exif.writeUInt16LE(orientation, 30)
  const frame = Buffer.from("ffc00008080000000003ffda", "hex")
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  return Buffer.concat([exif, frame])
}

function fakeGlobals(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, name, prior)
      else delete globalThis[name]
    })
  }
}

function canvasDocument(draw) {
  return {
    createElement(tag) {
      assert.equal(tag, "canvas")
      const data = new Uint8ClampedArray([80, 80, 80, 255])
      return {
        width: 1,
        height: 1,
        getContext: () => ({
          drawImage: draw,
          getImageData: () => ({ data }),
          putImageData: ({ data }) => assert.deepEqual([...data], [255, 255, 255, 80]),
        }),
      }
    },
  }
}

function fakeImage(onSrc) {
  return class {
    naturalWidth = 6
    naturalHeight = 4
    set src(url) {
      this.url = url
      queueMicrotask(() => onSrc(this))
    }
    removeAttribute() {}
  }
}

function fakeFileReader(events, fail = false) {
  return class {
    readAsArrayBuffer(blob) {
      events.push("readAsArrayBuffer")
      void Blob.prototype.arrayBuffer.call(blob).then((bytes) => {
        this.result = bytes
        if (fail) this.onerror()
        else this.onload()
        this.onloadend()
      })
    }
    readAsDataURL(blob) {
      events.push("readAsDataURL " + blob.type)
      this.result = "data:" + blob.type + ";base64,"
      queueMicrotask(() => {
        this.onload()
        this.onloadend()
      })
    }
  }
}

test("sniffs image magic and distinguishes HEIF, AVIF and MP4 brands", () => {
  const cases = [
    [png, "image/png"],
    [jpegHeader(6000, 4000, 1), "image/jpeg"],
    [Buffer.from("RIFF\x00\x00\x00\x00WEBP"), "image/webp"],
    [Buffer.from("GIF89a"), "image/gif"],
    [Buffer.from("BM"), "image/bmp"],
    [isoBrand("heic"), "image/heic"],
    [isoBrand("mif1", "heix"), "image/heic"],
    [isoBrand("mif1"), "image/heif"],
    [isoBrand("mif1", "avifmif1"), "image/avif"],
    [isoBrand("isom", "mp42"), ""],
    [Buffer.from("abcd\x00\x00\x00\x00WEBP"), ""],
  ]
  for (const [bytes, mime] of cases) assert.equal(inspectPhoto(bytes).mime, mime)
})

test("reads all gallery bytes before release and downsizes an oriented 24 MP JPEG", async (t) => {
  const events = []
  const source = jpegHeader(6000, 4000, 6)
  assert.deepEqual(inspectPhoto(source).size, { width: 4000, height: 6000 })
  const file = new File([source], "image.jpg")
  let transfer
  file.arrayBuffer = () => new Promise((resolve) => { transfer = resolve })
  fakeGlobals(t, {
    createImageBitmap: async (blob, options) => {
      events.push("decode")
      assert.equal(blob.type, "image/jpeg")
      assert.deepEqual(options, { resizeWidth: 800, resizeHeight: 1200, resizeQuality: "medium" })
      assert.deepEqual(Buffer.from(await blob.arrayBuffer()), source)
      return { width: 800, height: 1200, close: () => events.push("close") }
    },
    document: canvasDocument(() => events.push("draw")),
  })
  const result = photoCanvas(file, new AbortController().signal, () => events.push("release"))
  assert.deepEqual(events, [])
  transfer(Uint8Array.from(source).buffer)
  const { width, height } = await result
  assert.deepEqual([width, height], [800, 1200])
  assert.deepEqual(events, ["release", "decode", "draw", "close"])
})

test("uses FileReader for raw bytes, then draws the PNG mask before revoking its URL", async (t) => {
  const events = []
  const file = new File([png], "mask", { type: "application/octet-stream" })
  file.arrayBuffer = () => Promise.reject(new Error("unavailable"))
  const url = "blob:mask"
  let revoked = false
  t.mock.method(URL, "createObjectURL", (blob) => {
    assert.equal(blob.type, "image/png")
    events.push("url")
    return url
  })
  t.mock.method(URL, "revokeObjectURL", (actual) => {
    assert.equal(actual, url)
    events.push("revoke")
    revoked = true
  })
  fakeGlobals(t, {
    window: globalThis,
    FileReader: fakeFileReader(events),
    Image: fakeImage((image) => image.onload()),
    createImageBitmap: async () => { throw new Error("unsupported") },
    document: canvasDocument((source) => {
      if (source.url) {
        assert.equal(revoked, false)
        events.push("draw mask image")
      } else events.push("draw mask canvas")
    }),
  })
  const mask = await blobCanvas(file)
  maskFromGrayscale(mask, 1, 1)
  assert.deepEqual(events, ["readAsArrayBuffer", "url", "draw mask image", "revoke", "draw mask canvas"])
})

test("falls back to a data URL after the object URL decoder fails", async (t) => {
  const events = []
  t.mock.method(URL, "createObjectURL", () => "blob:broken")
  t.mock.method(URL, "revokeObjectURL", () => events.push("revoke"))
  fakeGlobals(t, {
    window: globalThis,
    FileReader: fakeFileReader(events),
    Image: fakeImage((image) => {
      if (image.url.startsWith("data:")) image.onload()
      else image.onerror()
    }),
    createImageBitmap: undefined,
    document: canvasDocument((source) => events.push("draw " + source.url)),
  })
  await photoCanvas(new Blob([png]))
  assert.deepEqual(events, ["revoke", "readAsDataURL image/png", "draw data:image/png;base64,"])
})

test("gives a format-specific message only if native HEIF decoding fails", async (t) => {
  const events = []
  fakeGlobals(t, {
    window: globalThis,
    FileReader: fakeFileReader(events),
    Image: fakeImage((image) => image.onerror()),
    createImageBitmap: async (blob) => {
      assert.equal(blob.type, "image/heif")
      throw new Error("unsupported")
    },
  })
  await assert.rejects(photoCanvas(new Blob([isoBrand("mif1")])), /暂不支持 HEIC/)
  assert.deepEqual(events, ["readAsDataURL image/heif"])
})

test("releases the picker after a read failure and reports it separately", async (t) => {
  const events = []
  const file = new File([png], "offline.png")
  file.arrayBuffer = () => Promise.reject(new Error("not readable"))
  fakeGlobals(t, { FileReader: fakeFileReader(events, true) })
  await assert.rejects(
    photoCanvas(file, undefined, () => events.push("release")),
    /无法从来源读取照片/,
  )
  assert.deepEqual(events, ["readAsArrayBuffer", "release"])
})

test("supports legacy abort signals and closes a bitmap delivered after cancellation", async (t) => {
  const events = []
  const task = new AbortController()
  Object.defineProperty(task.signal, "throwIfAborted", { value: undefined })
  fakeGlobals(t, {
    createImageBitmap: async () => {
      task.abort()
      return { width: 1, height: 1, close: () => events.push("close") }
    },
    document: canvasDocument(() => assert.fail("Cancelled bitmap was drawn")),
  })
  await assert.rejects(photoCanvas(new Blob([png]), task.signal), { name: "AbortError" })
  assert.deepEqual(events, ["close"])
})
