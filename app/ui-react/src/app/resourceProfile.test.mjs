import { test } from "node:test"
import assert from "node:assert/strict"
import { resourcePurpose, resourceSearchText, resourceInstructions, resourceProfile } from "./resourceProfile.ts"
import { meetsVersion, missingRequirement, verifiedManager, officialHardwareMatches } from "./resourceRequirements.ts"
import { selectFirmwareVariant, isResourcePack, isFirmwareBound, isCanopusModule } from "./firmwareResources.ts"
import { readResourceRecords, recordResource, clearResourceRecords, completeSupplement, removalNotice, supplementReady, confirmSupplementByUser } from "./resourceRecords.ts"

const player = {
  name: "播放器", resource_kind: "canopus_module", appPackage: "music",
  ext: { resourceProfile: { purpose: "app", entries: ["管理器 → 随身听"], pluginUse: "feature", pluginFeature: "导入本地音乐" } },
}
const pack = {
  name: "晴天", kind: "paid", restype: "resource_pack", deviceCode: "xmb10", firmware_version: "1.0.2",
  ext: { resourceProfile: { purpose: "resource_pack", themeId: "sky" } },
}

test("依赖按编号和已核版本判定，建议项和功能项不阻断本体", () => {
  const needs = { name: "同步", target: "watch", role: "required", resourceId: "sync", minVersion: "2.10" }
  const ext = { resourceProfile: { purpose: "app", requirements: [needs] } }
  assert.equal(missingRequirement(ext, "quickapp"), "同步")
  ext.bundledResources = [{ id: "sync", mode: "required", minVersion: "2.9" }]
  assert.equal(missingRequirement(ext, "quickapp"), "同步")
  ext.bundledResources[0].minVersion = "2.10.0"
  assert.equal(missingRequirement(ext, "quickapp"), undefined)
  needs.target = "phone"
  assert.equal(missingRequirement(ext, "quickapp"), "同步")
  ext.requiredPlugin = { pluginId: "sync", version: "v2.11" }
  assert.equal(missingRequirement(ext, "quickapp"), undefined)
  const takeover = { ...ext, requiredPlugin: null, deliveryMode: "plugin_authorized", pluginId: "sync", installerPlugin: ext.requiredPlugin }
  assert.equal(missingRequirement(takeover, "quickapp"), undefined)
  assert.equal(missingRequirement({ ...takeover, pluginId: "wrong" }, "quickapp"), "同步")
  assert.equal(missingRequirement({ ...takeover, installerPlugin: { pluginId: "sync", version: "2.0" } }, "quickapp"), "同步")
  needs.resourceId = "other"
  assert.equal(missingRequirement(ext, "quickapp"), "同步")
  needs.role = "feature"
  assert.equal(missingRequirement(ext, "quickapp"), undefined)
  assert.equal(meetsVersion("beta", "1.0"), false)
  assert.equal(meetsVersion("1.2", "1.2.1"), false)
})

test("同系列不同硬件不能互用，管理器版本须有对应的真实运行信息", () => {
  const component = { component: "corona", hardwareModels: ["M2456B1"], managerVersion: "1.2.1",
    managerRuntime: { targetId: "verified", frameworkRevision: 3 } }
  const runtime = { targetId: "verified", frameworkRevision: 3, errorCode: 0, safeMode: false, modules: [] }
  assert.equal(verifiedManager(runtime, component), true)
  for (const change of [{ targetId: "other" }, { errorCode: 2 }, { safeMode: true }, { frameworkRevision: 4 }]) {
    assert.equal(verifiedManager({ ...runtime, ...change }, component), false)
  }
  assert.equal(officialHardwareMatches(component, { model: "m2456b1", productDevice: "o66" }), true)
  assert.equal(officialHardwareMatches(component, { model: "m2459b1", productDevice: "o66" }), false)
  assert.equal(officialHardwareMatches(component, { productDevice: "o66" }), false)
  assert.equal(officialHardwareMatches(component, { model: "M2456B1", productDevice: "M2459B1" }), false)
})

test("同用途不同入口只归一栏，搜索覆盖模块与实际图标名", () => {
  for (const resource_kind of ["quickapp", "native_bin", "canopus_module"]) {
    assert.equal(resourcePurpose({ ...player, resource_kind }), "app")
  }
  const audio = { ...player, ext: { resourceProfile: { purpose: "extension", entries: ["耳机"] } } }
  assert.equal(resourcePurpose(audio), "extension")
  assert.match(resourceSearchText(audio), /耳机/)
  assert.match(resourceSearchText(player), /模块/)
  assert.match(resourceSearchText(player), /随身听/)
  assert.match(resourceSearchText(player), /导入本地音乐/)
  assert.equal(resourcePurpose({ kind: "watchface", officialComponent: { component: "canopus" } }), "extension")
})

test("旧资料和损坏缓存不虚构入口，后台功能用验证方法代替打开", () => {
  const old = { name: "播放器", kind: "canopus_module" }
  assert.equal(resourcePurpose(old), "extension")
  assert.doesNotMatch(resourceInstructions(old).join(), /待确认/)
  assert.equal(resourceProfile({ ...old, ext: { resourceProfile: { purpose: "app", entries: 8 } } }), undefined)
  const gesture = { ...old, ext: { resourceProfile: { purpose: "extension", verification: "双击验证" } } }
  assert.doesNotMatch(resourceInstructions(gesture).join(), /打开/)
  assert.match(resourceInstructions(gesture).join(), /双击验证/)
  assert.match(resourceInstructions(pack).join(), /重载/)
  assert.doesNotMatch(resourceInstructions(pack).join(), /已生效/)
})

test("资源包不走普通表盘或模块，硬件和固件必须唯一精确命中", () => {
  assert.equal(isResourcePack(pack), true)
  assert.equal(isFirmwareBound(pack), true)
  assert.equal(isCanopusModule(pack), false)
  const match = (rows, vendor = "xiaomi", firmwareVersion = "1.0.2") =>
    selectFirmwareVariant(pack, rows, { model: "o66", firmwareVersion }, true, vendor).variant
  assert.equal(match([pack]), pack)
  assert.equal(match([pack], "vivo"), null)
  assert.equal(match([pack], "xiaomi", ""), null)
  assert.equal(match([pack], "xiaomi", "1.0.3"), null)
  assert.equal(match([{ ...pack, deviceCode: "xmb10p" }]), null)
  assert.equal(match([{ ...pack, restype: "canopus_module" }]), null)
  assert.equal(match([{ ...pack, ext: { exactFirmwares: ["1.0.3"] } }]), null)
  assert.equal(match([pack, pack]), null)
})

test("只保留按设备、真实包编号区分的管理说明，同名不同包不合并", () => {
  const store = new Map()
  globalThis.localStorage = { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) }
  globalThis.window = new EventTarget()
  recordResource("dev", { ...player, ext: { ...player.ext, installData: "private-data" } }, "a", "播放器")
  recordResource("dev", player, "a", "播放器")
  recordResource("dev", { ...player, appPackage: "music2" }, "b", "播放器")
  recordResource("dev", pack, "sky", "晴天")
  const records = readResourceRecords(" DEV ")
  assert.equal(records.length, 3)
  assert.equal(records[0].themeId, "sky")
  assert.equal(records[0].stage, "imported")
  assert.equal(records[1].stage, "enable")
  assert.equal(readResourceRecords("other").length, 0)
  assert.doesNotMatch(JSON.stringify(records), /private-data/)
  const game = {
    kind: "native_bin", id: "game", watchfaceId: "carrier", sha: "release1", ext: {
      requiredPlugin: { pluginId: "importer" },
      resourceProfile: { purpose: "app", installMode: "supplement" },
    },
  }
  recordResource("dev", game, "game", "小游戏", "carrier")
  assert.equal(readResourceRecords("dev")[0].stage, "supplement")
  assert.equal(readResourceRecords("dev")[0].pluginId, "importer")
  assert.equal(supplementReady("dev", game), false)
  assert.equal(confirmSupplementByUser("dev", readResourceRecords("dev")[0], true), true)
  assert.equal(supplementReady("dev", game), true)
  assert.equal(supplementReady("other", game), false)
  assert.equal(supplementReady("dev", { ...game, sha: "release2" }), false)
  assert.equal(confirmSupplementByUser("dev", readResourceRecords("dev")[0], false), true)
  assert.equal(supplementReady("dev", game), false)
  completeSupplement("other", "game")
  assert.equal(readResourceRecords("dev")[0].stage, "supplement")
  completeSupplement("dev", "game")
  assert.equal(supplementReady("dev", game), true)
  assert.equal(readResourceRecords("dev")[0].stage, "activation")
  recordResource("dev", { kind: "watchface", officialComponent: { component: "canopus" } }, "base", "Canopus", "base-wf")
  const notice = removalNotice("dev", "dial", "base-wf")
  assert.match(notice, /播放器/)
  assert.match(notice, /晴天/)
  assert.doesNotMatch(notice, /小游戏/)
  assert.equal(removalNotice("other", "dial", "base-wf"), "")
  clearResourceRecords("DEV")
  assert.equal(readResourceRecords("dev").length, 0)
})

test("多个必装手机组件逐个核实，推荐、未知模式和同编号手表资源不能替代", () => {
  const requirements = ["one", "two"].map(resourceId =>
    ({ name: resourceId, target: "phone", role: "required", resourceId, minVersion: "2.0" }))
  const ext = { resourceProfile: { requirements }, bundledResources: requirements.map(r =>
    ({ id: r.resourceId, type: "plugin", mode: "required", minVersion: "2.1" })) }
  assert.equal(missingRequirement(ext, "quickapp"), undefined)
  for (const mode of ["recommended", "recommend", "unknown"]) {
    ext.bundledResources[1].mode = mode
    assert.equal(missingRequirement(ext, "quickapp"), "two")
  }
  ext.bundledResources[1] = { id: "two", type: "resource", mode: "required", minVersion: "2.1" }
  assert.equal(missingRequirement(ext, "quickapp"), "two")
  ext.requiredPlugin = { pluginId: "two", version: "2.0" }
  assert.equal(missingRequirement(ext, "quickapp"), undefined)
})

test("只记录本次安装已确认成功的捆绑项，不记录未勾选和失败的推荐", () => {
  const store = new Map()
  globalThis.localStorage = { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) }
  const item = { ...player, ext: { bundledResources: ["ok", "failed", "unchecked"].map(id => ({ id, mode: "recommend" })) } }
  recordResource("dev", item, "player", "播放器", "music", undefined, ["ok"])
  assert.deepEqual(readResourceRecords("dev")[0].dependencies, ["ok"])
  recordResource("dev", item, "player", "播放器", "music")
  assert.deepEqual(readResourceRecords("dev")[0].dependencies, [])
})
