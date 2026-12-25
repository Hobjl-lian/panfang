import assert from "node:assert/strict"
import { test } from "node:test"
import {
  getXiaomiDeviceCode,
  isNativeBin,
  isNativeBinSupportedDevice,
  matchesBlockedModel,
  matchesXiaomiDeviceCode,
  paidQuickAppStatus,
  resolvePaidResources,
  selectFirmwareVariant,
  selectPaidVariant,
} from "./firmwareResources.ts"
import { formatCleanDeviceName, inferDeviceScreen } from "./helpers.ts"

const band11 = { model: "miwear.watch.q66nfccn", firmwareVersion: "1.0.2" }

test("快应用保留展示版本，同编号修订仅对有本机安装记录且包已变化的设备提示", () => {
  const row = { installed: true, installed_version: '1.2', latest_version: '1.3', has_update: true }
  const live = { versionCode: 41 }
  const update = paidQuickAppStatus(row, 41, live)
  assert.equal(update.latest_version, '1.3')
  assert.equal(update.installed_version, '1.2')
  assert.equal(update.has_update, true)
  assert.equal(paidQuickAppStatus({ ...row, has_update: false }, 41, live).has_update, false)
  assert.equal(paidQuickAppStatus({ ...row, installed: false }, 41, live).has_update, false)
  assert.equal(paidQuickAppStatus(row, 41).has_update, false)
  assert.equal(paidQuickAppStatus(row, 40, live).has_update, false)
  assert.equal(paidQuickAppStatus({ ...row, has_update: false }, 42, live).has_update, true)
})
const matchBand11 = p => ({ variant: selectPaidVariant(p, [212, 520], "xiaomi", band11) })

test("手环 11 首页只计已购列表当前匹配行，同屏手环 10 和旧通用行不产生提示", () => {
  const other = { screen: [212, 520], device_code: "xmb10", has_update: true }
  const legacy = { screen: [212, 520], has_update: true }
  const current = { screen: [212, 520], device_code: "xmb11", has_update: false }
  const products = [{ variants: [other, legacy, current] }, { variants: [other] }]
  const before = resolvePaidResources(products, true, matchBand11)
  assert.equal(before.rows[0].v, current)
  assert.equal(before.rows[1].v, null)
  assert.deepEqual(before.updates, { all: 0, watchface: 0, quickapp: 0 })

  current.has_update = true
  const app = { ...current, resource_kind: "quickapp" }
  const { rows, updates } = resolvePaidResources([...products, { variants: [app] }], true, matchBand11)
  assert.deepEqual(rows.filter(r => r.hasUpdate).map(r => r.v), [current, app])
  assert.deepEqual(updates, { all: 2, watchface: 1, quickapp: 1 })
  assert.equal(updates.all, rows.filter(r => r.v?.has_update && !r.firmwareReason).length)
})

test("手环 11 的原生应用仅统计匹配固件，断连后清空首页和所有分类提示", () => {
  const old = { resource_kind: "native_bin", device_code: "xmb11", firmware_version: "1.0.1", has_update: true }
  const current = { ...old, firmware_version: band11.firmwareVersion }
  const products = [{ variants: [old] }, { variants: [old, current] }]
  const match = p => selectFirmwareVariant(p, p.variants, band11, true, "xiaomi")
  const { rows, updates } = resolvePaidResources(products, true, match)
  assert.ok(rows[0].firmwareReason)
  assert.equal(rows[0].hasUpdate, false)
  assert.equal(rows[1].v, current)
  assert.deepEqual(updates, { all: 1, watchface: 0, quickapp: 1 })

  const offline = resolvePaidResources(products, false, match)
  assert.deepEqual(offline.updates, { all: 0, watchface: 0, quickapp: 0 })
  assert.ok(offline.rows.every(r => !r.v && !r.hasUpdate))
})

test("已购列表按实际可安装状态计数，固件受限或本机已最新时忽略历史更新标记", () => {
  const variant = { has_update: true, resource_kind: "quickapp" }
  const products = [{ variants: [variant] }]
  for (const result of [{ variant, reason: "固件不适配" }, { variant: { ...variant, has_update: false } }]) {
    const { rows, updates } = resolvePaidResources(products, true, () => result)
    assert.equal(rows[0].hasUpdate, false)
    assert.equal(updates.all, 0)
    assert.equal(updates.quickapp, 0)
  }
})

test("getXiaomiDeviceCode covers production prefixes, band merges, Watch 5 eSIM and rejects unsupported variants", () => {
  for (const [device, expected] of [
    [{ model: "miwear.watch.n66nfccn", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb9"],
    [{ model: "小米手环 9 NFC 版", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb9"],
    [{ model: "miwear.watch.n66tc", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb9"],
    [{ model: "miwear.watch.n67cn", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb9p"],
    [{ model: "miwear.watch.o66nfccn", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb10"],
    [{ model: "小米手环 10 NFC 版", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb10"],
    [{ model: "miwear.watch.o66tc", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb10"],
    [{ model: "miwear.watch.o66lj", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb10"],
    [{ model: "miwear.watch.p67tc", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb10p"],
    [{ model: "miwear.watch.q66nfccn", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb11"],
    [{ model: "小米手环 11 NFC 版", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb11"],
    [{ model: "miwear.watch.q66tc", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb11"],
    [{ model: "miwear.watch.q66u", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb11"],
    [{ model: "miwear.watch.q66ys", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmb11"],
    [{ model: "miwear.watch.o65cn", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmrw5"],
    [{ model: "miwear.watch.o65m", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmrw5xring"],
    [{ model: "miwear.watch.o65mcn", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmrw5xring"],
    [{ model: "Redmi Watch 5 eSIM", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmrw5xring"],
    [{ model: "miwear.watch.p65", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmrw6"],
    [{ model: "mijia.watch.o62", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmws4"],
    [{ model: "miwear.watch.p62", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmws5"],
    [{ model: "miwear.watch.p62lte", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmws5"],
    [{ model: "小米 Watch S5", productDevice: "", firmwareVersion: "", serialNumber: "" }, "xmws5"],
    [{ model: "miwear.watch.q65acn", productDevice: "", firmwareVersion: "", serialNumber: "" }, null],
    [{ model: "miwear.watch.q63", productDevice: "", firmwareVersion: "", serialNumber: "" }, null],
    [{ model: "miwear.watch.o61", productDevice: "", firmwareVersion: "", serialNumber: "" }, null],
    [{ model: "lchz.watch.m67", productDevice: "", firmwareVersion: "", serialNumber: "" }, null],
  ]) {
    assert.equal(getXiaomiDeviceCode(device), expected)
  }
})

test("native_bin allowlist blocks round watches and matchesBlockedModel inherits xmrw5 for xmrw5xring", () => {
  for (const ok of ["xmb9", "xmb9p", "xmb10", "xmb10p", "xmb11", "xmrw5", "xmrw5xring", "xmrw6"]) {
    assert.equal(isNativeBinSupportedDevice(ok), true)
  }
  for (const blocked of ["xmws3", "xmws4", "xmws5", null, ""]) {
    assert.equal(isNativeBinSupportedDevice(blocked), false)
  }

  assert.equal(matchesBlockedModel("xmrw5", "xmrw5"), true)
  assert.equal(matchesBlockedModel("xmrw5", "xmrw5xring"), true)
  assert.equal(matchesBlockedModel("xmrw5xring", "xmrw5"), false)
  assert.equal(matchesBlockedModel("xmrw5", "xmrw6"), false)

  const watchS4 = { model: "mijia.watch.o62", productDevice: "", firmwareVersion: "2.1.0", serialNumber: "" }
  const roundRes = selectFirmwareVariant(
    { resource_kind: "native_bin" },
    [{ id: "s4-bin", resource_kind: "native_bin", device_code: "xmws4", firmware_version: "2.1.0" }],
    watchS4,
    true,
    "xiaomi",
  )
  assert.equal(roundRes.variant, null)
  assert.match(roundRes.reason ?? "", /暂未开放原生应用/)
})

test("helpers formatCleanDeviceName and inferDeviceScreen keep round watches distinct from bands", () => {
  assert.equal(formatCleanDeviceName("", "mijia.watch.o62"), "Xiaomi Watch S4")
  assert.equal(formatCleanDeviceName("", "miwear.watch.n62"), "Xiaomi Watch S3")
  assert.equal(formatCleanDeviceName("", "miwear.watch.p62lte"), "小米 Watch S5")
  assert.equal(formatCleanDeviceName("", "miwear.watch.n66cn"), "小米手环 9")
  assert.equal(formatCleanDeviceName("", "miwear.watch.o66cn"), "小米手环 10")
  assert.equal(formatCleanDeviceName("", "miwear.watch.q66ys"), "小米手环 11")

  assert.deepEqual(inferDeviceScreen({ model: "miwear.watch.n66cn" }), { width: 192, height: 490, radius: 96, shape: "run" })
  assert.deepEqual(inferDeviceScreen({ model: "mijia.watch.o62" }), { width: 464, height: 464, radius: 232, shape: "circle" })
  assert.deepEqual(inferDeviceScreen({ model: "miwear.watch.n62" }), { width: 464, height: 464, radius: 232, shape: "circle" })
  assert.deepEqual(inferDeviceScreen({ model: "miwear.watch.p62lte" }), { width: 480, height: 480, radius: 240, shape: "circle" })
  assert.deepEqual(inferDeviceScreen({ name: "vivo WATCH GT" }), { width: 390, height: 450, radius: 90, shape: "square" })
  assert.deepEqual(inferDeviceScreen({ name: "vivo WATCH 5" }), { width: 466, height: 466, radius: 233, shape: "circle" })
})

test("matchesXiaomiDeviceCode merges band NFC into standard model and isolates Redmi Watch 5 eSIM", () => {
  const nfc10 = { model: "miwear.watch.o66nfccn", productDevice: "", firmwareVersion: "3.1.33", serialNumber: "" }
  const esim5 = { model: "miwear.watch.o65mcn", productDevice: "", firmwareVersion: "3.110.078", serialNumber: "" }
  const base5 = { model: "miwear.watch.o65cn", productDevice: "", firmwareVersion: "3.100.105", serialNumber: "" }

  assert.equal(matchesXiaomiDeviceCode(nfc10, "xmb10", false), true)
  assert.equal(matchesXiaomiDeviceCode(nfc10, "xmb10nfc", false), true)

  assert.equal(matchesXiaomiDeviceCode(esim5, "xmrw5xring", false), true)
  assert.equal(matchesXiaomiDeviceCode(esim5, "xmrw5", false), false)
  assert.equal(matchesXiaomiDeviceCode(esim5, "xmrw5", true), true)

  assert.equal(matchesXiaomiDeviceCode(base5, "xmrw5xring", true), false)
})

test("selectFirmwareVariant matches unified band firmware and strict Watch 5 eSIM firmware", () => {
  const band10Nfc = {
    model: "miwear.watch.o66nfccn",
    productDevice: "小米手环 10 NFC 版",
    firmwareVersion: "3.1.33",
    serialNumber: "",
  }
  const resource = { resource_kind: "native_bin" }
  assert.equal(isNativeBin(resource), true)
  assert.equal(isNativeBin({ resource_kind: "quickapp" }), false)

  const bandVariants = [
    { id: "b10-old", resource_kind: "native_bin", device_code: "xmb10", firmware_version: "3.1.28" },
    { id: "b10-hit", resource_kind: "native_bin", device_code: "xmb10", firmware_version: "3.1.33" },
  ]
  const bandHit = selectFirmwareVariant(resource, bandVariants, band10Nfc, true, "xiaomi")
  assert.equal(bandHit.variant?.id, "b10-hit")
  assert.equal(bandHit.reason, null)

  const watch5Esim = {
    model: "miwear.watch.o65mcn",
    productDevice: "Redmi Watch 5 eSIM",
    firmwareVersion: "3.110.078",
    serialNumber: "",
  }
  const watchVariants = [
    { id: "rw5-base", resource_kind: "native_bin", device_code: "xmrw5", firmware_version: "3.110.078" },
    { id: "rw5-esim-hit", resource_kind: "native_bin", device_code: "xmrw5xring", firmware_version: "3.110.078" },
  ]
  const esimHit = selectFirmwareVariant(resource, watchVariants, watch5Esim, true, "xiaomi")
  assert.equal(esimHit.variant?.id, "rw5-esim-hit")
  assert.equal(esimHit.reason, null)

  const baseOnly = selectFirmwareVariant(resource, [watchVariants[0]], watch5Esim, true, "xiaomi")
  assert.equal(baseOnly.variant, null)
  assert.match(baseOnly.reason ?? "", /暂不支持当前设备型号/)
})

test("P1-7: Canopus variant-level exactFirmwares is not overridden by product-level union exactFirmwares", () => {
  const deviceV1 = {
    model: "miwear.watch.p67cn",
    productDevice: "小米手环 10 Pro",
    firmwareVersion: "1.0.0",
    serialNumber: "",
  }
  const deviceV2 = { ...deviceV1, firmwareVersion: "2.0.0" }
  const deviceV3 = { ...deviceV1, firmwareVersion: "3.0.0" }

  const product = {
    resource_kind: "canopus_module",
    ext: { exactFirmwares: ["1.0.0", "2.0.0"] },
  }
  const variants = [
    {
      id: "canopus-v1",
      resource_kind: "canopus_module",
      device_code: "xmb10p",
      ext: { exactFirmwares: ["1.0.0"] },
    },
    {
      id: "canopus-v2",
      resource_kind: "canopus_module",
      device_code: "xmb10p",
      ext: { exactFirmwares: ["2.0.0"] },
    },
  ]

  // 连接 1.0.0 设备时精确只命中 1.0.0 包，不与 2.0.0 包冲突阻断
  const hitV1 = selectFirmwareVariant(product, variants, deviceV1, true, "xiaomi")
  assert.equal(hitV1.variant?.id, "canopus-v1")
  assert.equal(hitV1.reason, null)

  // 连接 2.0.0 设备时精确只命中 2.0.0 包
  const hitV2 = selectFirmwareVariant(product, variants, deviceV2, true, "xiaomi")
  assert.equal(hitV2.variant?.id, "canopus-v2")
  assert.equal(hitV2.reason, null)

  // 连接 3.0.0 设备时明确不匹配
  const missV3 = selectFirmwareVariant(product, variants, deviceV3, true, "xiaomi")
  assert.equal(missV3.variant, null)
  assert.match(missV3.reason ?? "", /3\.0\.0/)

  // 当仅单个变体且未单独声明固件约束时，才参考商品级 exactFirmwares
  const singleUnconstrained = [
    {
      id: "canopus-single",
      resource_kind: "canopus_module",
      device_code: "xmb10p",
    },
  ]
  const fallbackHit = selectFirmwareVariant(
    { resource_kind: "canopus_module", ext: { exactFirmwares: ["1.0.0"] } },
    singleUnconstrained,
    deviceV1,
    true,
    "xiaomi",
  )
  assert.equal(fallbackHit.variant?.id, "canopus-single")
  assert.equal(fallbackHit.reason, null)

  // 免费集市行：变体自身绑定 firmware_version="2.3.10"，即便行上挂了商品级并集 exactFirmwares=["2.3.9","2.3.10"]，
  // 连接 2.3.9 时也绝不得放宽命中
  const freeRow = {
    id: "canopus-free-row",
    resource_kind: "canopus_module",
    device_code: "xmb10p",
    firmware_version: "2.3.10",
    ext: { exactFirmwares: ["2.3.9", "2.3.10"] },
  }
  const dev239 = { ...deviceV1, firmwareVersion: "2.3.9" }
  const dev2310 = { ...deviceV1, firmwareVersion: "2.3.10" }
  const miss239 = selectFirmwareVariant(freeRow, [freeRow], dev239, true, "xiaomi")
  assert.equal(miss239.variant, null)
  assert.match(miss239.reason ?? "", /2\.3\.9/)
  const hit2310 = selectFirmwareVariant(freeRow, [freeRow], dev2310, true, "xiaomi")
  assert.equal(hit2310.variant?.id, "canopus-free-row")
  assert.equal(hit2310.reason, null)
})

test("同屏已购快应用按规格品牌匹配，换表不能复用另一品牌的包", () => {
  const screen = [432, 514]
  const vivo = { vendor: "vivo", screen, packages: [{ file_name: "app.rpk" }] }
  const xiaomi = { ...vivo, vendor: "xiaomi" }
  const product = { resource_kind: "quickapp", variants: [xiaomi, vivo] }
  assert.equal(selectPaidVariant(product, screen, "vivo", null), vivo)
  assert.equal(selectPaidVariant(product, screen, "xiaomi", null), xiaomi)
  assert.equal(selectPaidVariant({ ...product, variants: [xiaomi] }, screen, "vivo", null), null)
  assert.equal(selectPaidVariant({ ...product, variants: [vivo] }, screen, "xiaomi", null), null)
  assert.equal(selectPaidVariant(product, [466, 466], "vivo", null), null)
})

test("已购快应用兼容旧小米规格，不能凭 rpk 后缀或小米机型推断为 vivo", () => {
  const screen = [432, 514]
  const legacy = { screen, packages: [{ file_name: "app.rpk" }] }
  const product = { resource_kind: "quickapp", variants: [legacy] }
  assert.equal(selectPaidVariant(product, screen, "vivo", null), null)
  assert.equal(selectPaidVariant(product, screen, "xiaomi", null), legacy)
  assert.equal(selectPaidVariant({ variants: [legacy] }, screen, "vivo", null), legacy)
  const byCode = { vendor: "xiaomi", resource_kind: "quickapp", screen: [null, null], device_code: "xmrw6" }
  const coded = { variants: [byCode] }
  assert.equal(selectPaidVariant(coded, screen, "xiaomi", null, "xmrw6"), byCode)
  assert.equal(selectPaidVariant(coded, screen, "xiaomi", null, "xmrw5"), null)
  assert.equal(selectPaidVariant(coded, screen, "vivo", null), null)
})
