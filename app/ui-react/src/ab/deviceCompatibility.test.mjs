import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { test } from "node:test"
import { formatCleanDeviceName, inferDeviceScreen } from "../app/helpers.ts"

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../app/helpers") return next(specifier + ".ts", context)
    return next(specifier, context)
  },
})
const { deviceIndex, readLaunch } = await import("./api.ts")
hooks.deregister()

test("derived Redmi watches do not use the 432×514 canvas", () => {
  for (const name of [
    "miwear.watch.q65acn",
    "REDMI Watch 6 活力版   ",
    "REDMI Watch 6 (Active)",
    "REDMI Watch 5 Lite",
    "REDMI Watch 5 Active",
    "红米手表 5 青春版",
  ]) {
    assert.equal(inferDeviceScreen({ name }), null, name)
    assert.equal(deviceIndex(name), -1, name)
  }
  assert.equal(inferDeviceScreen({ model: "miwear.watch.q65acn", name: "Redmi Watch 6" }), null)
  assert.equal(formatCleanDeviceName("REDMI Watch 6 活力版   "), "红米手表 6 活力版")
  assert.equal(formatCleanDeviceName("REDMI Watch 6", "miwear.watch.q65acn"), "红米手表 6 活力版")
  assert.equal(formatCleanDeviceName("REDMI Watch 5 Lite"), "红米手表 5 青春版")
  assert.equal(formatCleanDeviceName("REDMI Watch 5 Active"), "红米手表 5 活力版")
})

test("standard Redmi watches and 5 eSIM keep their canvas and display names", () => {
  for (const [name, label] of [
    ["Redmi Watch 5", "红米手表 5"],
    ["Redmi Watch 5 eSIM", "红米手表 5 eSIM"],
    ["Redmi Watch 6", "红米手表 6"],
  ]) {
    const result = inferDeviceScreen({ name })
    assert.deepEqual([result.width, result.height], [432, 514], name)
    assert.equal(deviceIndex(name), 0, name)
    assert.equal(formatCleanDeviceName(name), label)
  }
  assert.equal(formatCleanDeviceName("Redmi Watch 5", "miwear.watch.o65mcn"), "红米手表 5 eSIM")
})

test("an H5 launch cannot override an unsupported device with an explicit canvas", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "location")
  try {
    for (const name of ["REDMI Watch 6 活力版", "REDMI Watch 5 Lite", "REDMI Watch 5 Active"]) {
      const search = "?" + new URLSearchParams({ device: name, canvas: "432x514" })
      Object.defineProperty(globalThis, "location", { configurable: true, value: { search } })
      assert.equal(readLaunch().canvas, -1, name)
    }
    Object.defineProperty(globalThis, "location", { configurable: true, value: { search: "?canvas=432x514" } })
    assert.equal(readLaunch().canvas, 0)
  } finally {
    if (before) Object.defineProperty(globalThis, "location", before)
    else delete globalThis.location
  }
})
