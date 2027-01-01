import { afterBundleRoot, installedBundleIds } from "../plugin/types.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadController } from "./controllerTestHarness.mjs";
import { absentPaidDials, paidBatchSelection, paidBatchIssue } from "./paidBatch.ts";
import { normalizeResourcePluginExt } from "../plugin/resourceInstallBridge.ts";
import { executeBundledInstallPlan, bundleChoices } from "../plugin/bundledResources.ts";
import { loadBundleCatalogue, pluginBundleStatus } from "./bundleCatalogue.ts";
import { extractRuntimeMinRequirement, meetsVersion } from "./resourceRequirements.ts";
import { Phase4InstallOverlayStore } from "../plugin/phase4OverlayStore.ts";
import { bundleInstallPause, rebootNotice, unknownInstall } from "./installIssues.ts";

const ref = current => ({ current });
const noop = () => {};
const tick = () => new Promise(resolve => setImmediate(resolve));
const paidFace = id => ({ id: "paid:" + id, paidProductId: id, name: id, kind: "paid", screen: [1, 1] });
const recommendation = id => ({ id, type: "resource", collection: "products", mode: "recommend" });
function environment(confirm = true) {
  const calls = [];
  const products = ["main", "first", "second"].map(id => ({
    product_id: id, name: id, variants: [{ variant_id: id, latest_version: "1.0" }],
  }));
  const [main] = products;
  main.ext = { bundledResources: ["first", "second", "other"].map(recommendation) };
  const marketFaces = ["first", "second", "other"].map(paidFace);
  const ctx = loadController(["runPhase4PreInstall", "runPaidInstall", "startPaidInstall", "readPaidSelection", "installBundledPaid",
    "finishQueuedBundleRoot", "startMarketInstall", "installSingleBundledMarketResource",
    "loadBundle", "transferPaidResource", "cancelInstallPicker", "toggleInstallPick", "confirmInstallPicker", "discardPaidBatch"], {
    extractRuntimeMinRequirement, afterBundleRoot, installedBundleIds, bundleInstallPause, rebootNotice, unknownInstall, calls, products, main, marketFaces, marketApps: [], normalizeResourcePluginExt, executeBundledInstallPlan,
    loadBundleCatalogue, pluginBundleStatus, bundleChoices, resolveBundle: () => assert.fail("本地已命中"),
    isDeviceConnected: true, connected: ref({ addr: "watch" }), connectedStateRef: ref(true), liveQuickApps: [],
    infoAddr: "watch", confirmedDialIds: null,
    connectToken: ref(1), isActiveConnection: () => true, installBusyRef: ref(false), paidProductsRef: ref(products),
    watchBundleQueue: noop, recordResource: noop, setInstallPreparing: noop, showToast: message => calls.push(message), missingRequirement: noop,
    isPurePluginDeliveryProduct: () => false, paidVariantPaused: () => false,
    matchPaidVariant: p => ({ variant: p.variants[0] }), paidFirmwareMatch: noop, marketFirmwareMatch: noop,
    resourceKind: () => "watchface", resourceVersionCode: noop, resourceProfile: noop, resourcePackage: noop,
    resourceDeviceCode: noop, marketMatchesDevice: () => true, marketNinePro: false, marketBlockedForDevice: noop,
    isPaidQuickApp: () => false, isCanopusModule: () => false, isResourcePack: () => false, isMarketQuickApp: () => false,
    isPaidMarketFace: f => !!f.paidProductId, hasRealEntityPackage: () => true, variantMatchesVendor: () => true,
    findOwnedPaidForMarketFace: (f, list) => list.find(p => p.product_id === f.paidProductId),
    marketInstallState: (f, { paidProducts }) => {
      const ownedPaid = paidProducts.find(p => p.product_id === f.paidProductId);
      return { compatible: true, ownedPaid, ownedVariant: ownedPaid?.variants[0] };
    },
    xiaomiDeviceInfo: null, xiaomiDeviceCode: null, selectedDevice: { id: "watch" }, deviceVendor: () => "xiaomi",
    getPluginSyncState: () => ({ killSwitch: { rules: [] } }), evaluateInstalledPluginsKillSwitch: () => ({ blockedPluginIds: [] }),
    fetchInstalledPlugins: () => assert.fail("纯手表捆绑不读取插件"), refreshQuickApps: async () => [],
    normalizeWfList: () => [], meetsVersion: () => true, absentPaidDials, paidBatchSelection, paidBatchIssue, purchaseIssue: noop,
    installBeat: ref(0), deviceBusy: ref(false), withStallGuard: p => p, refreshPaidProductsBg: noop, refreshPaidInstalls: noop,
    customInstallTaskRef: ref(null), paidTarget: ref(null), marketTarget: ref(null), installKindRef: ref(null),
    photoInstallTargetRef: ref(null), setDialName: noop, setInstallSource: noop, setInstallStoppable: noop,
    setInstallStopRequested: noop, setInstallPartial: noop, setInstallProgress: noop, resetInstallEta: noop,
    setProgressPhase: noop, openInstallSheet: noop, setInstalledGenPlan: noop, setInstallError: noop,
    setInstallSheetPhase: phase => { ctx.phase = phase; }, refreshDials: noop, setPaidProducts: noop,
    isActiveDevice: () => true, setMarketFaces: noop, setMarketDetail: noop, loadMarket: noop, paidBound: false,
    marketScreen: [1, 1], officialHardwareMatches: () => true,
    humanize: String, pluginErrorText: String, paidAfdianBound: true, guideUpgrade: noop,
    setInstallPicker: p => { ctx.installPicker = typeof p === "function" ? p(ctx.installPicker) : p; }, installPicker: null,
    phase4InstallOverlayStore: {
      requestBundledConfirm: async ({ choices, healthIssues }) => {
        assert.equal(healthIssues.length, 0);
        assert.equal(choices.get("resource:products:other").state, "purchase_required");
        const selectedRecommendIds = [...choices].filter(([, s]) => s.state === "ready").map(([key]) => key);
        assert.equal(selectedRecommendIds.length, 2);
        calls.push("确认");
        return { confirmed: confirm, selectedRecommendIds };
      },
      updateBundledProgress: noop, closeBundledSheet: noop, startBundledFollowUp: noop,
    },
    invoke: async (command, args) => {
      if (command === "watchface_get_list") return [];
      if (command === "discard_paid_batch") { calls.push("释放" + args.batchId); return; }
      if (command === "paid_latest_file") {
        calls.push("选包" + args.productId);
        return { batchId: calls.length, files: [{ file_id: "a" }, { file_id: "b" }] };
      }
      if (command === "paid_install") {
        calls.push("安装" + args.productId);
        return new Promise((resolve, reject) => { ctx.complete = resolve; ctx.fail = reject; });
      }
      assert.fail(command);
    },
  });
  return ctx;
}

test("多包更新只勾实装旧包，已删款式可手选，全部删除也不回退全选", async () => {
  const ctx = environment();
  const variant = ctx.main.variants[0];
  variant.has_update = true;
  variant.update_file_ids = ["a", "b"];
  variant.packages = ["a", "b"].map(file_id => ({ file_id, watchface_id: "dial-" + file_id, needs_update: true }));
  const read = () => ctx.readPaidSelection(ctx.main, variant, "watch");
  ctx.confirmedDialIds = new Set(["dial-a"]);
  const { picker, selected, autoInstall } = await read();
  assert.deepEqual(selected, ["a"]);
  assert.deepEqual(picker.picked, [true, false]);
  assert.deepEqual(picker.status, ["update", "normal"]);
  assert.equal(autoInstall, false);
  ctx.confirmedDialIds.clear();
  assert.deepEqual((await read()).picker.picked, [false, false]);
  ctx.confirmedDialIds = null;
  assert.deepEqual((await read()).selected, ["a", "b"]);
  ctx.confirmedDialIds = new Set();
  ctx.infoAddr = "other";
  assert.deepEqual((await read()).selected, ["a", "b"]);
  ctx.infoAddr = "watch";
  variant.packages[0].new = true;
  variant.packages[1].watchface_id = null;
  const fallback = await read();
  assert.deepEqual(fallback.selected, ["a", "b"]);
  assert.deepEqual(fallback.picker.status, ["new", "update"]);
});

test("刷新已购后已删的 B 被标为新增，默认只更新实装的 A，手选 B 后可一起安装", async () => {
  const ctx = environment();
  const variant = ctx.main.variants[0];
  variant.has_update = true;
  variant.update_file_ids = ["a", "b"];
  variant.packages = [
    { file_id: "a", watchface_id: "dial-a", needs_update: true },
    { file_id: "b", watchface_id: "dial-b", needs_update: true, new: true },
  ];
  ctx.confirmedDialIds = new Set(["dial-a"]);
  const { picker, selected, autoInstall } = await ctx.readPaidSelection(ctx.main, variant, "watch");
  assert.deepEqual(selected, ["a"]);
  assert.deepEqual(picker.picked, [true, false]);
  assert.equal(autoInstall, false);
  let confirmed;
  ctx.installPicker = picker;
  ctx.startPaidInstall = (_product, _variant, ids) => { confirmed = ids; };
  ctx.toggleInstallPick(1);
  ctx.confirmInstallPicker();
  assert.deepEqual(confirmed, ["a", "b"]);
});

for (const field of ["dependencies", "bundledResources"]) {
  test(`多层必装（${field}）先核对 C 最低版本，再逐个等 C、B、A 的安装回执`, async () => {
    for (const version of ["1.1.9", "1.2.0"]) {
      const ctx = environment();
      ctx.meetsVersion = meetsVersion;
      const [a, b, c] = ctx.products;
      c.variants[0].latest_version = version;
      const child = { id: c.product_id, collection: "products", name: "C", minVersion: "1.2.0" };
      if (field === "bundledResources") child.mode = "required";
      a.ext.bundledResources = [{ id: b.product_id, collection: "products", mode: "required", [field]: [child] }];
      let issues;
      ctx.phase4InstallOverlayStore.requestBundledConfirm = async ({ healthIssues }) => {
        issues = healthIssues;
        return { confirmed: true, selectedRecommendIds: [] };
      };
      ctx.runPaidInstall(a, a.variants[0]);
      await tick();
      if (version === "1.1.9") {
        assert.match(issues.find(issue => issue.name === "C")?.reason ?? "", /版本要求/);
        assert.deepEqual(ctx.calls, []);
        continue;
      }
      assert.equal(issues.length, 0);
      const expected = [];
      for (const { product_id: id } of [c, b, a]) {
        expected.push("选包" + id);
        assert.deepEqual(ctx.calls, expected);
        ctx.confirmInstallPicker();
        await tick();
        expected.push("安装" + id);
        assert.deepEqual(ctx.calls, expected);
        ctx.complete({ installed: 2 });
        await tick();
      }
      assert.equal(ctx.phase, "done");
    }
  });
}

test("已购推荐必须逐个等到正式安装回执，最后才读取主作品的包体", async () => {
  const ctx = environment();
  ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
  await tick();
  assert.deepEqual(ctx.calls, ["确认", "选包first"]);
  ctx.confirmInstallPicker();
  await tick();
  assert.deepEqual(ctx.calls, ["确认", "选包first", "安装first"]);
  ctx.complete({ installed: 2 });
  await tick();
  assert.equal(ctx.calls.at(-1), "选包second");
  ctx.confirmInstallPicker();
  await tick();
  assert.equal(ctx.calls.at(-1), "安装second");
  ctx.complete({ installed: 2 });
  await tick();
  assert.equal(ctx.calls.at(-1), "选包main");
  assert.deepEqual([...ctx.installPicker.variant.ext[installedBundleIds]], ["first", "second"]);
});

test("已购主作品完整回执后才安装扩展专用组件和扩展，取消、失败、部分完成和断连均停止", async () => {
  for (const outcome of ["取消选包", "中途停止", "部分完成", "安装失败", "断连重连", "成功"]) {
    const ctx = environment();
    const required = id => ({ ...recommendation(id), mode: "required" });
    ctx.main.ext.bundledResources = [recommendation("second")];
    ctx.products[2].ext = { bundledResources: [required("main"), required("first")] };
    ctx.phase4InstallOverlayStore.requestBundledConfirm = async () =>
      ({ confirmed: true, selectedRecommendIds: ["resource:products:second"] });
    ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
    await tick();
    assert.deepEqual(ctx.calls, ["选包main"]);
    if (outcome === "取消选包") {
      ctx.cancelInstallPicker();
    } else {
      ctx.confirmInstallPicker();
      await tick();
      assert.deepEqual(ctx.calls, ["选包main", "安装main"]);
      if (outcome === "断连重连") ctx.connectToken.current++;
      if (outcome === "安装失败") ctx.fail(new Error("安装失败"));
      else ctx.complete({ installed: outcome === "部分完成" ? 1 : 2, cancelled: outcome === "中途停止" });
    }
    await tick();
    if (outcome === "成功") {
      for (const id of ["first", "second"]) {
        assert.equal(ctx.calls.at(-1), "选包" + id);
        ctx.confirmInstallPicker();
        await tick();
        assert.equal(ctx.calls.at(-1), "安装" + id);
        ctx.complete({ installed: 2 });
        await tick();
      }
      assert.equal(ctx.phase, "done");
    } else {
      assert.equal(ctx.calls.some(call => /first|second/.test(call)), false, outcome);
      if (outcome === "安装失败" || outcome === "部分完成") assert.equal(ctx.phase, "error");
    }
    assert.equal(ctx.installBusyRef.current, false);
  }
});

test("免费主作品等待设备安装成功，失败时不启动推荐项", async () => {
  for (const ok of [false, true]) {
    const ctx = environment();
    const base = ctx.invoke;
    ctx.invoke = (command, args) => command === "market_install"
      ? new Promise((resolve, reject) => { ctx.finish = () => ok ? resolve(null) : reject(new Error("安装失败")); })
      : base(command, args);
    ctx.products[1].ext = { bundledResources: [{ id: "main", mode: "required" }] };
    ctx.phase4InstallOverlayStore.requestBundledConfirm = async () =>
      ({ confirmed: true, selectedRecommendIds: ["resource:products:first"] });
    ctx.startMarketInstall({ id: "main", name: "主体", ext: { bundledResources: [recommendation("first")] } });
    await tick();
    assert.deepEqual(ctx.calls, []);
    ctx.finish();
    await tick();
    assert.deepEqual(ctx.calls, ok ? ["选包first"] : []);
    if (ok) ctx.cancelInstallPicker();
    await tick();
    assert.equal(ctx.phase, ok ? "done" : "error");
  }
});

test("后置项取消只显示本次配套结果，保留主作品的安装成功状态", async () => {
  const ctx = environment();
  const store = ctx.phase4InstallOverlayStore = new Phase4InstallOverlayStore();
  ctx.main.ext.bundledResources = [recommendation("first")];
  ctx.products[1].ext = { bundledResources: [{ ...recommendation("main"), mode: "required" }] };
  ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
  await tick();
  const key = "resource:products:first";
  store.resolveBundledConfirm(true, [key]);
  await tick();
  assert.equal(store.getSnapshot().bundled, null);
  ctx.confirmInstallPicker();
  await tick();
  ctx.complete({ installed: 2 });
  await tick();
  assert.equal(store.getSnapshot().bundled.executing, true);
  assert.equal(store.getSnapshot().bundled.executionItems[0].key, key);
  ctx.cancelInstallPicker();
  await tick();
  assert.equal(ctx.phase, "done");
  assert.match(store.getSnapshot().bundled.executionError, /已取消/);
  assert.equal(store.getSnapshot().bundled.executing, false);
  assert.equal(ctx.installBusyRef.current, false);
});

test("插件排队、无回执、其他任务完成都不放行，只认原任务的成功终态", async () => {
  for (const phase of ["stage2_handed_off", "failed", "换任务", "completed"]) {
    const ctx = environment();
    let state = { phase: "stage2_running", taskId: "main" };
    let notify;
    ctx.getTwoStageInstallState = () => state;
    ctx.subscribeTwoStageInstallState = fn => { notify = fn; return () => { notify = null; }; };
    const pending = ctx.finishQueuedBundleRoot({ decision: { action: "queued", outcome: { kind: "queued", taskId: "main" } } },
      async () => ctx.calls.push("安装扩展"));
    assert.deepEqual(ctx.calls, []);
    state = phase === "换任务" ? { phase: "completed", taskId: "other" } : { phase, taskId: "main" };
    notify();
    await pending;
    assert.equal(notify, null);
    assert.deepEqual(ctx.calls, phase === "completed" ? ["安装扩展"] : []);
  }
});

test("取消捆绑、取消推荐选包或正式回执中止，均不启动后续作品", async () => {
  for (const step of ["确认", "选包", "回执"]) {
    const ctx = environment(step !== "确认");
    ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
    await tick();
    if (step === "选包") ctx.cancelInstallPicker();
    if (step === "回执") {
      ctx.confirmInstallPicker();
      await tick();
      ctx.complete({ installed: 1, cancelled: true });
    }
    await tick();
    assert.deepEqual(ctx.calls, step === "确认" ? ["确认"] : step === "选包" ?
      ["确认", "选包first", "释放2"] : ["确认", "选包first", "安装first", "释放2"]);
    assert.equal(ctx.installBusyRef.current, false);
  }
});

test("两个配套插件按序下载，重读确认后才选主作品；一个已装时不重复安装", async () => {
  for (const installed of [false, true]) {
    const ctx = environment();
    const spec = id => ({ pluginId: id, pluginName: id, versionId: "v" + id, version: "2.0", sha256Plain: id.repeat(64) });
    ctx.main.ext.bundledResources = ["a", "b"].map(id => ({ id, type: "plugin", mode: "required", minVersion: "2.0" }));
    ctx.resolveBundle = async nodes => ({ items: nodes.map(n => ({ key: n.key, available: true, found: true, plugin: spec(n.id) })) });
    const local = id => ({ pluginId: id, name: id, enabled: true, version: "2.0", packageSha256: spec(id).sha256Plain });
    const list = installed ? [local("a")] : [];
    ctx.fetchInstalledPlugins = async () => { ctx.calls.push("读取"); return [...list]; };
    ctx.requiredFlow = { ensureInstalled: async item => {
      ctx.calls.push(item.pluginName);
      await tick();
      list.push(local(item.pluginId));
    } };
    ctx.phase4InstallOverlayStore.requestBundledConfirm = async () => ({ confirmed: true, selectedRecommendIds: [] });
    ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
    await tick();
    await tick();
    await tick();
    assert.deepEqual(ctx.calls, installed ? ["读取", "b", "读取", "选包main"] : ["读取", "a", "读取", "b", "读取", "选包main"]);
    assert.deepEqual([...ctx.installPicker.variant.ext[installedBundleIds]], installed ? ["b"] : ["a", "b"]);
  }
});

test("配套素材必须等队列返回安装成功，手机才进入下一件作品", async () => {
  const ctx = environment();
  ctx.products[1].ext = { deliveryMode: "companion", pluginId: "editor" };
  ctx.paidCompanionRequest = async () => ({});
  ctx.waitForPluginQueueTask = async () => new Promise(resolve => { ctx.terminal = resolve; });
  ctx.completeSupplement = () => ctx.calls.push("补传已确认");
  ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
  await tick();
  ctx.confirmInstallPicker();
  await tick();
  ctx.complete({ installed: 2 });
  await tick();
  assert.equal(ctx.calls.at(-1), "安装first");
  ctx.terminal({ result: { decision: { outcome: { kind: "queued" } } }, terminal: { ok: true } });
  await tick();
  assert.deepEqual(ctx.calls.slice(-2), ["补传已确认", "选包second"]);
  ctx.cancelInstallPicker();
  await tick();
});

test("普通表盘、vivo 表盘和免费快应用缺少安装回执时，不发送第二件或主作品", async () => {
  for (const [kind, error, hint] of [
    ["watchface", "install_result_unknown: disconnected", /查看/],
    ["watchface", "vivo_install:result_timeout", /重启手表/],
    ["watchface", "安装未确认，手表没有及时回复。请先重启手表，暂时不要切换表盘", /重启手表/],
    ["quickapp", "vivo_install:result_timeout (quickapp)", /查看/],
    ["quickapp", "等待安装结果超时", /查看/],
    ["quickapp", "设备没有回复安装结果", /查看/],
    ["watchface", "安装未确认，请先重启手表", /重启/],
  ]) {
    const ctx = environment();
    const store = ctx.phase4InstallOverlayStore = new Phase4InstallOverlayStore();
    ctx.main.ext.bundledResources = [{ id: "free", mode: "recommend" }, recommendation("second")];
    ctx.marketFaces.push({ id: "free", name: "免费", variantId: "v" });
    ctx.isMarketQuickApp = f => f.id === "free" && kind === "quickapp";
    const invoke = ctx.invoke;
    ctx.invoke = async (command, args) => {
      if (command !== "market_install") return invoke(command, args);
      ctx.calls.push(args.restype);
      throw new Error(error);
    };
    ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
    await tick();
    store.resolveBundledConfirm(true, ["resource:market:free", "resource:products:second"]);
    await tick();
    const result = store.getSnapshot().bundled;
    assert.deepEqual(ctx.calls, [kind]);
    assert.equal(result.paused, true);
    assert.match(result.executionError, hint);
    assert.deepEqual(result.executionItems.map(i => i.status), ["retained", "skipped"]);
    assert.equal(await store.waitForPartialDecision(), false);
  }
});

test("已购表盘、快应用、模块的回执未知、仅部分确认或要求重启，必须立即结束联装", async () => {
  for (const mode of ["表盘", "快应用", "部分确认", "缺回执", "模块", "模块需重启", "模块无终态"]) {
    const ctx = environment();
    const store = ctx.phase4InstallOverlayStore = new Phase4InstallOverlayStore();
    ctx.main.ext.bundledResources = ["first", "second"].map(recommendation);
    ctx.isPaidQuickApp = p => p.product_id === "first" && mode === "快应用";
    if (mode.startsWith("模块")) {
      ctx.xiaomiDeviceCode = "device";
      ctx.xiaomiDeviceInfo = { firmwareVersion: "1" };
      ctx.paidFirmwareMatch = p => ({ variant: p.variants[0] });
      ctx.isCanopusModule = () => true;
      ctx.deviceCodeLabel = String;
      ctx.checkRuntime = async () => ({});
      ctx.setNativeInstallAsk = ask => ask?.onConfirm();
      ctx.waitForPluginQueueTask = async () => {
        ctx.calls.push("安装模块");
        return { result: { ok: true }, terminal: mode === "模块无终态" ? null :
          mode === "模块需重启" ? { ok: true, rebootRequired: true } : { ok: false, message: unknownInstall } };
      };
    }
    ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
    await tick();
    store.resolveBundledConfirm(true, ["resource:products:first", "resource:products:second"]);
    await tick();
    if (!mode.startsWith("模块")) {
      if (ctx.installPicker) ctx.confirmInstallPicker();
      await tick();
      if (mode === "部分确认") ctx.complete({ installed: 1, total: 2 });
      else if (mode === "缺回执") ctx.complete(null);
      else ctx.fail({ code: mode === "表盘" ? "vivo_install:result_timeout" : "install_result_unknown" });
      await tick();
    }
    const result = store.getSnapshot().bundled;
    assert.ok(ctx.calls.some(x => x.startsWith("安装")), mode);
    assert.equal(ctx.calls.some(x => /second|main/.test(x)), false, mode);
    assert.equal(result.paused, true, mode);
    assert.match(result.executionError, mode === "部分确认" ? /1\/2/ : mode === "表盘" || mode === "模块需重启" ? /重启/ : /查看/, mode);
    assert.deepEqual(result.executionItems.map(i => i.status), [mode === "模块需重启" ? "succeeded" : "retained", "skipped"]);
    assert.equal(ctx.installBusyRef.current, false);
  }
});

test("查询故障保留具体原因，点重试重新拉取确认，真实下架或不适配不提示网络重试", async () => {
  for (const [error, hint] of [[new Error("Failed to fetch"), /网络/], [{ status: 401 }, /登录已过期/],
    ["登录已过期，请重新绑定", /重新绑定/], ["HTTP 503", /查询失败/], [null, /完整/]]) {
    const ctx = environment();
    const store = ctx.phase4InstallOverlayStore = new Phase4InstallOverlayStore();
    ctx.main.ext.bundledResources = [{ id: "free", mode: "required" }];
    let attempts = 0;
    ctx.resolveBundle = async ([{ key }]) => {
      if (++attempts === 1) {
        if (error) throw error;
        return { items: [] };
      }
      return { items: [{ key, found: true, available: true, face: { id: "free", name: "恢复" } }] };
    };
    ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
    await tick();
    const first = store.getSnapshot().bundled;
    assert.match(first.queryError, hint);
    assert.match(first.healthIssues[0].reason, hint);
    store.retryBundleQuery();
    await tick();
    const second = store.getSnapshot().bundled;
    assert.equal(attempts, 2);
    assert.equal(second.queryError, undefined);
    assert.equal(second.healthIssues.length, 0);
    assert.equal(second.choices.get("resource:market:free").state, "ready");
    store.dismissVisibleBundle();
    await tick();
    assert.deepEqual(ctx.calls, []);
  }
  for (const reason of ["资源已下架", "当前设备不支持"]) {
    const ctx = environment();
    ctx.resolveBundle = async ([{ key }]) => ({ items: [{ key, found: reason.includes("设备"), available: false, reason }] });
    const result = await ctx.loadBundle("root", false, [{ id: "free", mode: "required" }]);
    assert.equal(result.queryError, undefined);
    assert.equal(result.choices.get("resource:market:free").reason, reason);
  }
});

test("主作品装好后，第一件后置推荐没有回执时保留主作品并跳过剩余推荐", async () => {
  const ctx = environment();
  const store = ctx.phase4InstallOverlayStore = new Phase4InstallOverlayStore();
  ctx.main.ext.bundledResources = ["first", "second"].map(recommendation);
  for (const product of ctx.products.slice(1))
    product.ext = { bundledResources: [{ ...recommendation("main"), mode: "required" }] };
  ctx.runPaidInstall(ctx.main, ctx.main.variants[0]);
  await tick();
  store.resolveBundledConfirm(true, ["resource:products:first", "resource:products:second"]);
  await tick();
  ctx.confirmInstallPicker();
  await tick();
  ctx.complete({ installed: 2 });
  await tick();
  ctx.confirmInstallPicker();
  await tick();
  ctx.fail("install_result_unknown");
  await tick();
  const result = store.getSnapshot().bundled;
  assert.equal(result.paused, true);
  assert.equal(result.afterRoot, true);
  assert.deepEqual(result.executionItems.map(i => i.status), ["retained", "skipped"]);
  assert.equal(ctx.calls.some(x => /second/.test(x)), false);
  assert.equal(ctx.phase, "done");
});
