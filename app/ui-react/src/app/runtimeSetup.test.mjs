import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runtimeMessages, matchOfficialComponent, neededComponent, requireRuntime, RuntimeProblem, sameRuntimeScope } from "./runtimeSetup.ts";
import { loadController, loadModule } from "./controllerTestHarness.mjs";
import { InterruptedPack } from "../plugin/resourceInstallBridge.ts";
import { installIssue, missingPurchase, rejectedPack, unconfirmedPack, unknownInstall } from "./installIssues.ts";
import { isCanopusModule, isPaidMarketFace, isResourcePack, resourceKind, selectFirmwareVariant } from "./firmwareResources.ts";
import { extractRuntimeMinRequirement, missingRequirement, officialHardwareMatches } from "./resourceRequirements.ts";

const device = { model: "M2457B1", productDevice: "o66", firmwareVersion: "03.01.028" };
const runtime = { safeMode: false, frameworkRevision: 3, targetId: "xiaomi-band-10-03.01.028", errorCode: 0, modules: [] };
const corona = { moduleId: "corona", enabled: true, active: true, activationError: 0, version: 1, state: 1 };
const managerRuntime = { frameworkRevision: 3, targetId: runtime.targetId };
const scope = { connection: 1, addr: "A", code: "xmb10", firmware: device.firmwareVersion, hardware: device.model, page: ["market/item"], work: "original" };

function official(component) {
  const id = "official-" + component;
  return {
    key: "resource:market:" + id, available: true, found: true,
    face: {
      id, name: component, variantId: id + "-test", kind: "free", deviceCode: "xmb10",
      restype: component === "canopus" ? "native_bin" : "canopus_module", firmware_version: device.firmwareVersion,
      officialComponent: { component, hardwareModels: [device.model], version: "1.2", managerVersion: "1.1", managerRuntime },
    },
  };
}

test("探测没有回复允许重新检测；异常、版本不匹配、未启用各有独立指引", () => {
  const component = official("corona").face.officialComponent;
  const expect = (value, reason, install) => {
    assert.throws(() => requireRuntime(value, true, component), error =>
      error instanceof RuntimeProblem && error.reason === reason);
    assert.equal(neededComponent(reason), install);
  };
  expect({ absent: true }, "canopus_missing_or_inactive", "canopus");
  expect({ ...runtime, safeMode: true }, "canopus_unhealthy");
  expect({ ...runtime, errorCode: 2 }, "canopus_unhealthy");
  expect({ ...runtime, frameworkRevision: 4 }, "canopus_mismatch", "canopus");
  expect({ ...runtime, targetId: "other" }, "canopus_mismatch", "canopus");
  expect(runtime, "corona_missing", "corona");
  for (const change of [{ enabled: false }, { active: false }, { activationError: 1 }])
    expect({ ...runtime, modules: [{ ...corona, ...change }] }, "corona_inactive");
  assert.equal(requireRuntime(runtime, false, component), runtime);
  const ready = { ...runtime, modules: [corona] };
  assert.equal(requireRuntime(ready, true), ready);
});

test("官方组件只接受同一免费作品、正确类型、核实过的硬件和适配固件", () => {
  for (const component of ["canopus", "corona"]) {
    const row = official(component);
    const match = (item, info = device) => matchOfficialComponent({ items: [item] }, component, info);
    assert.deepEqual(match(row), { state: "ready", face: row.face });
    for (const patch of [{ kind: "paid" }, { paidProductId: "other" }, { id: "other" }, { officialComponent: null }, { restype: "quickapp" }])
      assert.equal(match({ ...row, face: { ...row.face, ...patch } }).state, "failed");
    assert.equal(match({ ...row, found: false }).state, "unavailable");
    assert.equal(match({ ...row, available: false }).state, "unavailable");
    assert.equal(match(row, { ...device, firmwareVersion: "03.01.029" }).state, "unavailable");
    assert.equal(match(row, { ...device, model: "M2458B1" }).state, "hardware");
    assert.equal(match(row, { ...device, model: "" }).state, "hardware");
    assert.equal(matchOfficialComponent({ items: [] }, component, device).state, "failed");
  }
});

test("同一作品刷新可续装，断连、换机、固件、离开页面和切换作品均失效", () => {
  assert.equal(sameRuntimeScope(scope, { ...scope }), true);
  for (const patch of [{ connection: 2 }, { addr: "" }, { addr: "B" }, { code: "xmb10nfc" }, { hardware: "M2458B1" },
    { firmware: "03.02.001" }, { page: [...scope.page] }, { work: "other" }])
    assert.equal(sameRuntimeScope(scope, { ...scope, ...patch }), false);
});

const noop = () => {};
function controller() {
  const ctx = loadController(["retryInstall", "runInstallTask", "validRuntimeScope", "closeRuntimeSetup", "expireRuntimeSetup",
    "knownCanopus", "queryRuntimeOffer", "prepareRuntime", "resumeRuntime", "installRuntime", "startMarketInstall", "checkRuntime", "resolveBundle", "queueDeviceResource"], {
    extractRuntimeMinRequirement, installIssue, InterruptedPack, RuntimeProblem, requireRuntime, neededComponent, matchOfficialComponent, sameRuntimeScope, missingPurchase, unknownInstall,
    readResourceRecords: () => [], readDeviceSnapshot: noop, infoAddr: "A", confirmedDialIds: null,
    marketApps: [], marketFaces: [], xiaomiDeviceInfo: device,
    marketTarget: { current: null }, connectToken: { current: 1 }, runtimeScope: scope, navStack: { current: scope.page }, liveRuntimeScope: { current: scope },
    isActiveConnection: addr => addr === scope.addr, nativeInstallAsk: null,
    showToast: message => { ctx.toast = message; }, withStallGuard: promise => promise,
    setRuntimeSetup: next => {
      if (next && typeof next !== "function") assert.equal(ctx.installBusyRef.current, false);
      ctx.runtimeSetup = typeof next === "function" ? next(ctx.runtimeSetup) : next;
    },
    setRuntimeOffer: offer => { ctx.runtimeOffer = offer; }, closeInstallSheet: noop, selectedDevice: { id: "A" },
    invoke: async () => ctx.runtime, resourceProfile: noop, setMarketApps: noop, setMarketDetail: noop,
    refreshCanopusInstalls: { current: noop }, afterBundleRoot: Symbol(), watchResourceQueue: noop,
    marketScreen: null, paidScreen: null, resourceFirmware: scope.firmware, historyDeviceFilters: () => ({ deviceCode: scope.code }),
    enqueueCanopusModuleInstall: async request => { ctx.sent.push(request.resourceId); return { ok: true }; },
    waitForPluginQueueTask: async enqueue => ({ result: await enqueue(), terminal: { ok: true, rebootRequired: ctx.reboot } }),
    recordResource: noop, showDeviceGuide: noop, sent: [],
    paidProductsRef: { current: [] }, paidFirmwareMatch: product => ({ variant: product.variants[0] }),
    paidVariantPaused: () => false, customInstallError: error => error.message, paidAfdianBound: true,
    pluginErrorText: noop, purchaseIssue: noop, guideUpgrade: noop,
    ...Object.fromEntries(["customInstallTaskRef", "installBusyRef", "installKindRef", "deviceBusy", "installBeat"].map(key => [key, { current: false }])),
    ...Object.fromEntries(["setInstallSource", "setDialName", "setInstallError", "setInstallPartial", "setInstalledGenPlan",
      "setInstallStoppable", "setInstallStopRequested", "setInstallProgress", "resetInstallEta", "setProgressPhase",
      "openInstallSheet", "setInstallSheetPhase"].map(key => [key, noop])),
  });
  ctx.setInstallError = message => { ctx.error = message; };
  return ctx;
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const request = { deviceAddr: "A", source: "local", resourceId: "original", name: "原主题", packageKind: "resource_pack", themeId: "theme" };

test("补装主题引擎再遇管理器版本不匹配，释放安装占用后引导，最终只续装原主题", async () => {
  const ctx = controller();
  ctx.runtime = { ...runtime, frameworkRevision: 2 };
  await ctx.queueDeviceResource(request, {});
  assert.equal(ctx.runtimeSetup.reason, "corona_missing");
  const engine = official("corona").face;
  const installEngine = () => ctx.queueDeviceResource({ ...request, source: "free", packageKind: "canopus_module",
    resourceId: engine.id, name: engine.name }, engine, undefined, ctx.runtimeSetup);
  await installEngine();
  assert.equal(ctx.runtimeSetup.reason, "canopus_mismatch");
  assert.equal(ctx.runtimeSetup.name, request.name);
  assert.deepEqual(ctx.sent, []);
  ctx.runtime = runtime;
  ctx.resumeRuntime();
  await flush();
  assert.equal(ctx.runtimeSetup.reason, "corona_missing");
  ctx.reboot = true;
  await installEngine();
  assert.equal(ctx.runtimeSetup.installed, "reboot");
  ctx.runtime = { ...runtime, modules: [corona] };
  ctx.resumeRuntime();
  await flush();
  assert.equal(ctx.runtimeSetup, null);
  assert.deepEqual(ctx.sent, ["official-corona", "original"]);
});

test("重新检测前设备已切换，清除待续装作品，不发出安装", async () => {
  const ctx = controller();
  ctx.runtime = { absent: true };
  await ctx.queueDeviceResource(request, {});
  assert.equal(ctx.runtimeSetup.reason, "canopus_missing_or_inactive");
  ctx.liveRuntimeScope.current = { ...scope, addr: "B" };
  ctx.resumeRuntime();
  assert.equal(ctx.runtimeSetup, null);
  assert.match(ctx.toast, /重新选择/);
  assert.deepEqual(ctx.sent, []);
});

test("已购作品等待激活期间授权消失，继续安装时不向设备写入", async () => {
  const ctx = controller();
  ctx.paidProductsRef.current = [{ product_id: "original", variants: [{ variant_id: "v" }] }];
  ctx.runtime = { absent: true };
  await ctx.queueDeviceResource({ ...request, source: "paid", variantId: "v" }, {});
  ctx.paidProductsRef.current = [];
  ctx.runtime = { ...runtime, modules: [corona] };
  ctx.resumeRuntime();
  await flush();
  assert.equal(ctx.error, missingPurchase);
  assert.deepEqual(ctx.sent, []);
});

test("无需加载集市列表，按设备和固件查询官方免费作品", async () => {
  const ctx = controller();
  ctx.invoke = async (command, args) => {
    assert.equal(command, "market_resolve_bundle");
    assert.equal(args.firmwareVersion, scope.firmware);
    assert.equal(args.deviceCode, scope.code);
    assert.equal(args.items.length, 1);
    assert.equal(args.items[0].collection, "market");
    assert.equal(args.items[0].id, "official-canopus");
    return { items: [official("canopus")] };
  };
  const reply = await ctx.resolveBundle([{ type: "resource", collection: "market", id: "official-canopus" }]);
  assert.equal(matchOfficialComponent(reply, "canopus", device).state, "ready");
});

test("管理器走现有风险确认，激活后重查运行环境再安装原模块", async () => {
  const ctx = controller();
  const manager = official("canopus");
  Object.assign(ctx, {
    resourceKind, isCanopusModule, isPaidMarketFace, isResourcePack, missingRequirement, officialHardwareMatches,
    selectFirmwareVariant, installedBundleIds: Symbol(), connected: { current: { addr: scope.addr } },
    isDeviceConnected: true, deviceVendor: () => "xiaomi", xiaomiDeviceInfo: device, xiaomiDeviceCode: scope.code,
    deviceCodeLabel: code => code, marketBlockedForDevice: () => false, setNativeInstallAsk: value => { ctx.nativeInstallAsk = value; },
    loadMarketApps: noop, refreshDials: noop, refreshPaidInstalls: noop, paidBound: false, humanize: error => error.message,
    invoke: async (command, args) => {
      if (command === "resource_runtime") return ctx.runtime;
      assert.equal(command, "market_install");
      assert.equal(args.productId, manager.face.id);
      assert.equal(args.firmwareTarget.firmwareVersion, scope.firmware);
      ctx.sent.push(args.productId);
    },
  });
  ctx.runtime = { absent: true };
  await ctx.queueDeviceResource({ ...request, packageKind: "canopus_module", source: "free" }, {});
  ctx.runtimeOffer = matchOfficialComponent({ items: [manager] }, "canopus", device);
  ctx.installRuntime();
  assert.equal(ctx.nativeInstallAsk.name, manager.face.name);
  assert.deepEqual(ctx.sent, []);
  ctx.nativeInstallAsk.onConfirm();
  await flush();
  assert.equal(ctx.error, null);
  assert.equal(ctx.installBusyRef.current, false);
  assert.equal(ctx.runtimeSetup.installed, "canopus");
  ctx.resumeRuntime();
  await flush();
  assert.equal(ctx.runtimeSetup.reason, "canopus_missing_or_inactive");
  assert.deepEqual(ctx.sent, [manager.face.id]);
  ctx.runtime = runtime;
  ctx.resumeRuntime();
  await flush();
  assert.deepEqual(ctx.sent, [manager.face.id, "original"]);
});

async function setupSheet(ctx) {
  let queries = 0;
  ctx.resolveBundle = async () => {
    queries++;
    const item = official("canopus");
    item.face.watchfaceId = "manager";
    return { items: [item] };
  };
  await ctx.queueDeviceResource(request, {});
  ctx.queryRuntimeOffer();
  await flush();
  return { ...renderSetup(ctx), queries };
}

function renderSetup(ctx) {
  const { RuntimeSetupSheet } = loadModule("../components/RuntimeSetupSheet.tsx", {
    React, useAppCtx: () => ctx, neededComponent, runtimeMessages,
    BottomSheet: ({ children }) => children, SheetHeader: noop, ArrowClockwise: noop, DownloadSimple: noop,
    PfButton: ({ variant = "primary", children }) => React.createElement("button", { className: variant }, children),
  });
  const html = renderToStaticMarkup(React.createElement(RuntimeSetupSheet));
  const buttons = [...html.matchAll(/<button class="(.*?)">(.*?)<\/button>/g)].map(([, variant, label]) => [variant, label]);
  return { html, buttons };
}

for (const error of ["手环未返回完整的模块清单，请重新检测", "模块清单已变化，请重新检测",
  "无法读取 Canopus 状态，请检查手环连接后重试", "设备忙"]) {
  test(error + "时只重新检测，不查询或推荐补装", async () => {
    const ctx = controller();
    ctx.invoke = async () => { throw error; };
    const { html, buttons, queries } = await setupSheet(ctx);
    assert.equal(ctx.runtimeSetup.reason, "canopus_read_failed");
    assert.match(html, /无法读取 Canopus 状态/);
    assert.equal(queries, 0);
    assert.deepEqual(buttons, [["primary", "重新检测并继续"]]);
    assert.deepEqual(ctx.sent, []);
    ctx.invoke = async () => ({ ...runtime, modules: [corona] });
    ctx.resumeRuntime();
    await flush();
    assert.deepEqual(ctx.sent, ["original"]);
  });
}

test("空回复、错误标记和无效模块清单不能当作探测超时", () => {
  for (const value of [undefined, null, { absent: "true" }, { ...runtime, modules: [corona, corona] }])
    assert.throws(() => requireRuntime(value, true), error => error.reason === "canopus_read_failed");
});

for (const source of ["本机安装记录", "表盘快照", "已连接设备表盘", "查询后核对表盘编号"]) {
  test(source + "确认已装管理器，探测超时只引导激活", async () => {
    const ctx = controller();
    ctx.runtime = { absent: true };
    if (source === "本机安装记录") {
      ctx.readResourceRecords = addr => addr === "A" ? [{ officialComponent: "canopus" }] : [];
    } else {
      if (source !== "查询后核对表盘编号") ctx.marketApps = [{ ...official("canopus").face, watchfaceId: "manager" }];
      if (source === "已连接设备表盘") ctx.confirmedDialIds = new Set(["manager"]);
      else ctx.readDeviceSnapshot = addr => addr === "A" ? { dials: [{ id: "manager" }] } : undefined;
    }
    const { html, buttons, queries } = await setupSheet(ctx);
    assert.equal(queries, source === "查询后核对表盘编号" ? 1 : 0);
    assert.match(html, /在 Canopus 表盘点 Run 激活/);
    assert.deepEqual(buttons, [["primary", "我已激活，重新检测"]]);
    assert.deepEqual(ctx.sent, []);
  });
}

test("当前设备无管理器记录，探测超时优先复查，安装仅作次选", async () => {
  const ctx = controller();
  ctx.runtime = { absent: true };
  ctx.readResourceRecords = addr => addr === "B" ? [{ officialComponent: "canopus" }] : [{ officialComponent: "corona" }];
  const { buttons, queries } = await setupSheet(ctx);
  assert.equal(queries, 1);
  assert.deepEqual(buttons, [["primary", "我已激活，重新检测"], ["secondary", "未安装？立即安装运行环境"]]);
  assert.deepEqual(ctx.sent, []);
});


test("资源包中断只允许原表继续，同表重连后重新核验授权", async () => {
  const ctx = controller();
  ctx.installSource = "custom";
  ctx.getTwoStageInstallState = noop;
  ctx.runtime = { ...runtime, modules: [corona] };
  ctx.paidProductsRef.current = [{ product_id: "original", variants: [{ variant_id: "v" }] }];
  ctx.waitForPluginQueueTask = async enqueue => ({ result: await enqueue(),
    terminal: { ok: false, resumable: true, resumeStage: "transferring", resumePercent: 35 } });
  await ctx.queueDeviceResource({ ...request, source: "paid", variantId: "v" }, {});
  assert.equal(ctx.error, "可继续导入。手表缓存已清理时，将从头传输。");
  assert.equal(ctx.customInstallTaskRef.current.resumable, true);
  ctx.connectToken.current++;
  ctx.liveRuntimeScope.current = { ...scope, connection: ctx.connectToken.current };
  ctx.paidProductsRef.current = [];
  ctx.retryInstall();
  await flush();
  assert.equal(ctx.error, missingPurchase);
  assert.equal(ctx.customInstallTaskRef.current.resumable, false);
  assert.deepEqual(ctx.sent, ["original"]);
});

test("资源包校验拒绝和待核实均不允许续传，只有待核实引导查看设备", async () => {
  for (const message of [rejectedPack, unconfirmedPack]) {
    const ctx = controller();
    ctx.runtime = { ...runtime, modules: [corona] };
    const unconfirmed = message === unconfirmedPack;
    ctx.waitForPluginQueueTask = async enqueue => ({ result: await enqueue(),
      terminal: { ok: false, message, unconfirmed, resumable: false } });
    await ctx.queueDeviceResource(request, {});
    assert.equal(ctx.error, message);
    assert.equal(ctx.customInstallTaskRef.current.resumable, false);
    assert.equal(!!installIssue(ctx.error)?.pending, unconfirmed);
    assert.equal(!!installIssue(ctx.error)?.device, unconfirmed);
  }
});

const dep = (name, minVersion, patch) => ({ name, minVersion, role: "required", target: "watch", ...patch });
const profile = (...requirements) => ({ resourceProfile: { requirements } });

test("普通模块和资源包只提取内置必装项的十进制正整数，重复声明取最高要求", () => {
  const ext = profile(dep("Canopus", "3"), dep("canopus 管理器", "2"), dep("Canopus 底座", "4"),
    dep("Corona 主题引擎", "4294967295"), dep("Corona", "1"));
  assert.deepEqual(extractRuntimeMinRequirement(ext, "resource_pack"), { canopusFrameworkRevision: 4, coronaVersion: 4294967295 });
  assert.deepEqual(extractRuntimeMinRequirement(ext, "canopus_module"), { canopusFrameworkRevision: 4 });
  assert.deepEqual(extractRuntimeMinRequirement(ext, "quickapp"), {});
  assert.equal(missingRequirement(ext, "resource_pack"), undefined);
  assert.equal(missingRequirement(profile(dep("Canopus", "1")), "canopus_module"), undefined);
  assert.equal(missingRequirement(ext, "canopus_module"), "Corona 主题引擎");
  for (const min of [undefined, "", "0", "-1", "+1", "1.0", "v3", "0x10", "1e3", " 3", "4294967296"]) {
    assert.deepEqual(extractRuntimeMinRequirement(profile(dep("Canopus", min)), "resource_pack"), {});
    assert.equal(missingRequirement(profile(dep("Canopus", min)), "resource_pack"), undefined);
  }
  for (const patch of [{ resourceId: "other" }, { role: "feature" }, { role: "recommended" }, { target: "phone" }])
    assert.deepEqual(extractRuntimeMinRequirement(profile(dep("Corona", "5", patch)), "resource_pack"), {});
  assert.equal(missingRequirement(profile(dep("Canopus", "3", { resourceId: "other" })), "canopus_module"), "Canopus");
  const exact = official("corona").face.officialComponent;
  assert.equal(missingRequirement(profile(dep("Canopus 模块管理器", "1.1")), "canopus_module", exact), undefined);
  assert.equal(missingRequirement(profile(dep("Canopus 模块管理器", "1.2")), "canopus_module", exact), "Canopus 模块管理器");
});

test("先检查管理器，再检查已启用的主题引擎，普通模块不依赖引擎，官方精确映射独立生效", () => {
  const minimum = { canopusFrameworkRevision: 3, coronaVersion: 2 };
  const check = (r, pack = true, component) => requireRuntime(r, pack, component, minimum);
  const live = (revision, version) => ({ ...runtime, frameworkRevision: revision, modules: [{ ...corona, version }] });
  for (const [value, reason] of [[live(2, 1), "canopus_version_low"], [live(3, 1), "corona_version_low"]]) {
    assert.throws(() => check(value), err => err.reason === reason && err.minReq === minimum);
    assert.equal(neededComponent(reason), reason.split("_")[0]);
  }
  assert.equal(check(runtime, false), runtime);
  for (const value of [live(3, 2), live(4, 3)]) assert.equal(check(value), value);
  assert.throws(() => check(live(4, 3), false, official("corona").face.officialComponent), { reason: "canopus_mismatch" });
});

for (const kind of ["canopus", "corona"]) {
  test(kind + " 官方候选缺少可核实版本或过低时只有关闭，达标后显示版本并允许更新", async () => {
    const ctx = controller();
    ctx.runtime = { ...runtime, modules: [corona] };
    const manager = kind === "canopus";
    const item = { ext: profile(dep(manager ? "Canopus" : "Corona", "4")) };
    await ctx.queueDeviceResource({ ...request, source: "free", packageKind: manager ? "canopus_module" : "resource_pack" }, item);
    assert.equal(ctx.runtimeSetup.reason, kind + "_version_low");
    const row = official(kind);
    ctx.resolveBundle = async () => ({ items: [row] });
    let installs = 0;
    ctx.startMarketInstall = face => { assert.equal(face, row.face); installs++; };
    for (const version of [undefined, null, "5", 3, 4.5, 4294967296, 4, 5]) {
      if (manager) row.face.officialComponent.managerRuntime = version == null ? undefined : { ...managerRuntime, frameworkRevision: version };
      else row.face.appVersionCode = version;
      ctx.queryRuntimeOffer();
      await flush();
      const { html, buttons } = renderSetup(ctx);
      if (version === 4 || version === 5) {
        assert.equal(ctx.runtimeOffer.state, "ready");
        assert.match(html, /1\.2/);
        assert.deepEqual(buttons, [["primary", "更新"], ["secondary", "重检"]]);
      } else {
        assert.equal(ctx.runtimeOffer.state, "version_insufficient");
        assert.match(html, /当前机型暂无满足要求的官方版本/);
        assert.deepEqual(buttons, [["primary", "关闭"]]);
      }
      ctx.installRuntime();
    }
    assert.equal(installs, 2);
    assert.deepEqual(ctx.sent, []);
  });
}

test("已购资源包中断后引擎变旧，重新检测成功前不续传，本地文件不继承在线门槛", async () => {
  const ctx = controller();
  ctx.installSource = "custom";
  ctx.getTwoStageInstallState = noop;
  ctx.runtime = { ...runtime, modules: [corona] };
  ctx.paidProductsRef.current = [{ product_id: "original", variants: [{ variant_id: "v" }] }];
  const item = { ext: profile(dep("Corona", "1")) };
  ctx.waitForPluginQueueTask = async enqueue => ({ result: await enqueue(), terminal: { ok: false, resumable: true } });
  await ctx.queueDeviceResource({ ...request, source: "paid", variantId: "v" }, item);
  ctx.runtime = { ...runtime, modules: [{ ...corona, version: 0 }] };
  ctx.retryInstall();
  await flush();
  assert.equal(ctx.runtimeSetup.reason, "corona_version_low");
  assert.deepEqual(ctx.sent, ["original"]);
  ctx.resumeRuntime();
  await flush();
  assert.equal(ctx.runtimeSetup.reason, "corona_version_low");
  assert.deepEqual(ctx.sent, ["original"]);
  ctx.runtime = { ...runtime, modules: [corona] };
  ctx.resumeRuntime();
  await flush();
  assert.deepEqual(ctx.sent, ["original", "original"]);
  await ctx.queueDeviceResource(request, { ext: profile(dep("Corona", "9")) });
  assert.deepEqual(ctx.sent, ["original", "original", "original"]);
});

test("主题引擎版本达标但指定的管理器低于原作品要求，不能引导反复切换版本", () => {
  const row = official("corona");
  row.face.appVersionCode = 5;
  const match = () => matchOfficialComponent({ items: [row] }, "corona", device, { canopusFrameworkRevision: 4, coronaVersion: 5 });
  assert.equal(match().state, "version_insufficient");
  row.face.officialComponent.managerRuntime = { ...managerRuntime, frameworkRevision: 4 };
  assert.equal(match().state, "ready");
  row.face.officialComponent.version = "";
  assert.equal(match().state, "version_insufficient");
});
