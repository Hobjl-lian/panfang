import assert from "node:assert/strict"
import { test } from "node:test"
import { affectedWorks, buildDeviceInventory } from "./deviceInventory.ts"
import {
  deviceSection, deviceSections, forgetDeviceSection, moduleAction, moduleStatus, parseDevicePacks,
  parseDeviceRuntime, recordTime, selectDeviceSection, runtimeForDisplay, repairCommand,
} from "./deviceSections.ts"

const engine = { moduleId: "corona", version: 1, state: 9, active: true, enabled: true, activationError: 0 }
const runtime = { safeMode: false, frameworkRevision: 5, modules: [engine, { ...engine, moduleId: "music" }] }
const work = { name: "听歌", moduleId: "music", id: "player", kind: "canopus_module", updatedAt: 3,
  resourceProfile: { purpose: "app" }, dependencies: [] }
const pack = { id: "icons", name: "图标包", themeId: "p", kind: "resource_pack", updatedAt: 6, dependencies: [] }
const minimal = { dials: [], apps: [], nativeIds: {}, records: [], modulesLive: false, packsLive: false, vivo: false }

test("每台设备独立记忆，上次栏目不可用时回到表盘，删除时忘记", () => {
  const full = deviceSections(false, true, false, false)
  const limited = deviceSections(true, true, true, true)
  assert.deepEqual(full, ["watchface", "app", "extension", "resource_pack"])
  assert.deepEqual(limited, ["watchface", "app"])
  assert.deepEqual(deviceSections(false, false, false, true), full)
  assert.deepEqual(deviceSections(false, false, false, false), limited)
  assert.equal(deviceSection("a", full), "watchface")
  selectDeviceSection("a", "extension")
  selectDeviceSection("b", "app")
  assert.equal(deviceSection("A", full), "extension")
  assert.equal(deviceSection("a", limited), "watchface")
  assert.equal(deviceSection("b", limited), "app")
  forgetDeviceSection("a")
  assert.equal(deviceSection("a", full), "watchface")
  assert.equal(recordTime(Number.NaN), "")
})

test("损坏或重复的模块和主题清单不得当作已核实的操作对象", () => {
  assert.equal(parseDeviceRuntime(runtime), runtime)
  assert.equal(parseDeviceRuntime({ ...runtime, modules: [engine, engine] }), undefined)
  assert.equal(parseDeviceRuntime({ ...runtime, modules: [{ ...engine, state: undefined }] }), undefined)
  assert.equal(parseDeviceRuntime({ ...runtime, modules: [{ ...engine, active: "false" }] }), undefined)
  assert.equal(parseDeviceRuntime({}), undefined)
  assert.deepEqual(parseDevicePacks([]), [])
  assert.equal(parseDevicePacks([pack, pack]), undefined)
  assert.equal(parseDevicePacks([{ name: "图标包" }]), undefined)
  assert.equal(parseDevicePacks([{ ...pack, versionCode: 1.1 }]), undefined)
})

test("模块状态区分启用、激活和等待重启，未确认状态不放行", () => {
  for (const [state, allowed] of [[3, "enable"], [4, "enable"], [5, "activate"], [8, "activate"],
    [9, "disable"], [13, "disable"], [14], [17], [19], [20], [999]]) {
    assert.equal(moduleAction({ ...engine, state }), allowed)
  }
  assert.equal(moduleStatus({ ...engine, state: 14 }), "停用待重启")
  assert.equal(moduleStatus({ ...engine, state: 20 }), "等待移除")
  assert.equal(moduleStatus({ ...engine, state: 8, active: false }), "已启用，等待运行")
  assert.equal(moduleStatus({ ...engine, activationError: 1 }), "启用失败")
})

test("播放器与全部模块指向同一条，未申报的模块保留管理入口，vivo 不沿用小米组件", () => {
  const input = { ...minimal, runtime, records: [work, { ...work, name: "旧版", updatedAt: 1 }, pack],
    packs: [{ themeId: "p", name: "已导入的包" }], apps: [{ name: "听歌", packageName: "music" }] }
  const rows = buildDeviceInventory(input)
  assert.equal(rows.filter(row => row.mod?.moduleId === "music").length, 1)
  assert.equal(rows.filter(row => row.purpose === "app").length, 2)
  assert.equal(rows.find(row => row.key === "module:music").name, "听歌")
  assert.equal(rows.find(row => row.key === "module:corona").component, "corona")
  assert.equal(rows.find(row => row.kind === "resource_pack").name, "已导入的包")
  assert.deepEqual(buildDeviceInventory({ ...input, vivo: true }).map(row => row.kind), ["quickapp"])
})

test("旧安装记录保留离线入口，手环重新读取的已删除记录不复活", () => {
  const input = { ...minimal, records: [pack, work] }
  assert.equal(buildDeviceInventory(input).length, 2)
  assert.equal(buildDeviceInventory({ ...input, modulesLive: true, packsLive: true }).length, 0)
  assert.deepEqual(buildDeviceInventory({ ...input, runtimeAt: 5, packsAt: 5 }).map(row => row.name), ["图标包"])
  assert.equal(buildDeviceInventory({ ...input, runtimeAt: 10, packsAt: 10 }).length, 0)
})

test("底座、主题引擎和共享应用列出直接与间接受影响作品，循环关系也不会重复", () => {
  const rows = buildDeviceInventory({ ...minimal, runtime, dials: [{ id: "base", name: "底座" }],
    apps: [{ packageName: "tool", name: "工具" }], records: [pack, { ...work, dependencies: ["tool-id"] },
      { id: "base-id", watchfaceId: "base", kind: "native_bin", officialComponent: "canopus", dependencies: [] },
      { id: "tool-id", appPackage: "tool", kind: "quickapp", dependencies: ["player"] }] })
  assert.deepEqual(affectedWorks(rows[0], rows).sort(), ["图标包", "Corona", "听歌", "工具"].sort())
  assert.deepEqual(affectedWorks(rows.find(row => row.component === "corona"), rows), ["图标包"])
  assert.deepEqual(affectedWorks(rows.find(row => row.app), rows), ["听歌"])
})

test("重连、换设备、同号覆盖以及未读清单都不能沿用旧卸载确认", async () => {
  const { sameInstalledApp, sameInstalledDial, sameSession } = await import("./deviceRemoval.ts")
  const view = { addr: "bandA", connection: 4, view: 7 }
  assert(sameSession(view, { ...view }))
  assert(!sameSession(view, { ...view, connection: 5 }))
  assert(!sameSession(view, { ...view, addr: "bandB" }))
  assert(!sameSession(view, { ...view, view: 8 }))
  const app = { name: "阅读", packageName: "reader", version: "1" }
  assert(sameInstalledApp(app, [{ ...app }]))
  assert(!sameInstalledApp(app, [{ ...app, version: "2" }]))
  assert(!sameInstalledApp(app, undefined))
  assert(!sameInstalledApp(app, [app, app]))
  const dial = { name: "时刻表", id: "faceA", isCurrent: false }
  assert(sameInstalledDial(dial, [dial]))
  assert(!sameInstalledDial(dial, [{ ...dial, name: "普通表盘" }]))
  assert(!sameInstalledDial(dial, false))
  assert(!sameInstalledDial(dial, [{ ...dial, isCurrent: true }]))
  assert(!sameInstalledDial({ ...dial, isCurrent: true }, [{ ...dial, isCurrent: true }]))
})

test("手动标记可撤销且不改变回执阶段，覆盖、单件移除和删设备不残留记录", async () => {
  const { recordResource, completeSupplement, confirmSupplementByUser, supplementStatus, readResourceRecords,
    forgetInstalledResource, clearResourceRecords, pruneResourceRecords } = await import("./resourceRecords.ts")
  const store = new Map()
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => store.get(key), setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key),
  } })
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() })
  try {
    const read = () => readResourceRecords("bandA")
    const install = () => recordResource("bandA", { kind: "native_bin" }, "a", "游戏", "101", "supplement")
    install()
    const original = read()[0]
    assert.equal(supplementStatus(original), "补传结果待确认")
    assert(confirmSupplementByUser("bandA", original, true))
    assert.equal(supplementStatus(read()[0]), "已完成（用户确认）")
    assert.equal(read()[0].stage, "supplement")
    assert(confirmSupplementByUser("bandA", original, false))
    assert.equal(supplementStatus(read()[0]), "补传结果待确认")
    assert(confirmSupplementByUser("bandA", original, true))
    completeSupplement("bandA", "a")
    assert.equal(read()[0].stage, "activation")
    assert(!read()[0].supplementConfirmedByUserAt)
    install()
    assert.equal(supplementStatus(read()[0]), "补传结果待确认")
    recordResource("bandA", { kind: "watchface" }, "b", "表盘", "101")
    assert.equal(read().length, 1)
    assert(!confirmSupplementByUser("bandA", original, true))
    recordResource("bandA", { kind: "quickapp" }, "c", "阅读器", "qa")
    forgetInstalledResource("bandA", "watchfaceId", "101")
    assert.deepEqual(read().map(r => r.kind), ["quickapp"])
    recordResource("bandA", { kind: "resource_pack" }, "p", "主题", "pack")
    recordResource("bandA", { kind: "canopus_module" }, "m", "播放器", "module")
    pruneResourceRecords("bandA", "themeId", new Set(), Date.now() + 1)
    pruneResourceRecords("bandA", "moduleId", new Set(), Date.now() + 1)
    assert.deepEqual(read().map(r => r.kind), ["quickapp"])
    clearResourceRecords("bandA")
    assert.deepEqual(read(), [])
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage)
    else delete globalThis.localStorage
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow)
    else delete globalThis.window
  }
})


test("安全模式保留上次清单与当前故障状态，普通模式不能跳过清单", () => {
  const safe = { ...runtime, safeMode: true, errorCode: 9, modules: [], modulesSkipped: true };
  assert.equal(parseDeviceRuntime(safe), safe);
  assert.deepEqual(runtimeForDisplay(safe, runtime), { ...safe, modules: runtime.modules });
  assert.equal(runtime.safeMode, false);
  assert.deepEqual(runtimeForDisplay(safe).modules, []);
  assert.equal(parseDeviceRuntime({ ...safe, safeMode: false }), undefined);
  assert.equal(runtimeForDisplay(runtime, safe), runtime);
});

test("修复与开机保持都绑定目标设备和明确确认", () => {
  for (const action of ["scan", "safe_keep", "safe_disable_all", "safe_rollback_all"]) {
    assert.deepEqual(repairCommand("A", action), { command: "resource_canopus_repair",
      args: { action, deviceAddr: "A", confirmed: true } });
  }
  for (const action of ["pin", "unpin"]) {
    assert.deepEqual(repairCommand("B", action), { command: "resource_set_boot_persistence",
      args: { pinned: action === "pin", deviceAddr: "B", confirmed: true } });
  }
});

test("打开应用时拦截连点和卸载，换表后丢弃旧回复", async () => {
  const { loadController } = await import("./controllerTestHarness.mjs")
  const { sameInstalledApp } = await import("./deviceRemoval.ts")
  const app = { name: "阅读", packageName: "demo.reader" }
  const pending = Promise.withResolvers()
  const sent = [], toasts = []
  let current = true
  const ctx = loadController(["openQuickApp", "setUninstallConfirmApp"], {
    launchRef: { current: null }, uninstallingQuickAppPkg: null, quickApps: [app], sameInstalledApp,
    displayedSession: { addr: "A" }, quickAppsAddr: { current: "A" }, validRemovalSession: () => current,
    launchQuickApp: (...args) => { sent.push(args); return pending.promise },
    setLaunching: () => {}, showToast: msg => toasts.push(msg),
    showUninstallApp: () => assert.fail("打开期间不能卸载"), invoke: true,
  })
  const opening = ctx.openQuickApp(app)
  await ctx.openQuickApp(app)
  ctx.setUninstallConfirmApp(app)
  assert.deepEqual(sent, [["A", "demo.reader"]])
  current = false
  pending.resolve()
  await opening
  assert.deepEqual(toasts, [])
  current = true
  await ctx.openQuickApp(app)
  assert.deepEqual(toasts, ["已向手表发送打开指令"])
})
