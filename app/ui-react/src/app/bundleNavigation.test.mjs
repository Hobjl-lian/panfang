import assert from "node:assert/strict";
import { test } from "node:test";
import { createNavigationHistory } from "./navigationHistory.ts";
import { loadController } from "./controllerTestHarness.mjs";
import { Phase4InstallOverlayStore } from "../plugin/phase4OverlayStore.ts";
import { faceKey } from "./bundleCatalogue.ts";
import { bundleKey } from "../plugin/bundleSpec.ts";

const ref = current => ({ current });
const noop = () => {};

function navigation() {
  const history = [];
  const pending = [];
  const browser = {
    replaceState: entry => history.splice(-1, 1, entry),
    pushState: entry => history.push(entry),
    back: () => pending.push(1), go: n => pending.push(-n),
  };
  const navigation = createNavigationHistory(browser);
  navigation.reset(["main/market"]);
  let pop;

  const setters = ["setActiveTab", "setCurrentStep", "setActiveActionSheetDial", "setActionMenu",
    "setUninstallConfirmDial", "setShowLogoutConfirm", "setPaidAccountConfirm", "setDeviceRemoveConfirm",
    "setShowConnectHelpPrompt", "setDeviceMenu", "setGenExitAsk", "closeMarketFilters", "setMarketOwnedAsk",
    "setNativeInstallAsk", "setNativeUninstallRebootTip", "setTrialPicker", "setIsDeviceDrawerOpen"];
  const ctx = loadController(["currentRoute", "applyRoute", "listenForBack", "replaceRoute", "switchTab", "pushRoute", "goBackOr", "resetStackTo",
    "openMarketFaceNow", "openBundleDetail"], {
    ...Object.fromEntries(setters.map(name => [name, noop])),
    parseRoute: route => ({ step: route === "market/item" ? "market_detail" : route.startsWith("main/") ? "main" : "plugin", tab: "market" }),
    activeTab: "market", startPerf: noop, transitionPage: (_, callback) => callback(), movePage: noop,
    marketPages: ref(new Map()), setMarketSubPage: noop,
    setMarketDetailEntry: entry => { ctx.entry = entry; },
    marketDetail: null, marketDetailHistory: ref(new Map()), marketFaces: [], marketApps: [], faceKey, bundleKey,
    setMarketDetail: face => { ctx.marketDetail = face; }, openMarketFace: face => ctx.openMarketFaceNow(face),
    nativeInstallAsk: null, connectToken: ref(1), navStack: ref(["main/market"]), navigation,
    modalSentinelRef: ref(false), modalClosedByPopRef: ref(false), noticeBackLockRef: ref(false), installLockRef: ref(false),
    genBackGuardRef: ref(null), dialBackGuardRef: ref(null), closeTopModalRef: ref(null),
    helpFromDrawer: ref(false), topIsOverlay: ref(false), pageAnimStep: ref("main"), navigationTiming: ref(null),
    window: { addEventListener: (_, callback) => { pop = callback; } },
    resetScroll: noop, history, pending,
  });
  ctx.listenForBack();
  ctx.deliver = state => pop({ state });
  ctx.back = () => {
    const count = pending.shift() ?? 1;
    assert.ok(history.length > count);
    history.splice(-count);
    ctx.deliver(history.at(-1));
  };
  return ctx;
}

test("详情 A → B → C 按层退回，进入插件页再返回不多退，底栏切换后不串作品", async () => {
  const ctx = navigation();
  const [a, b, c] = ["A", "B", "C"].map(id => ({ id, name: id }));
  ctx.openMarketFaceNow(a);
  await ctx.openBundleDetail(b, b);
  await ctx.openBundleDetail(c, c);
  await ctx.openBundleDetail(c, c);
  assert.equal(ctx.navigation.depth, 3);
  ctx.pushRoute("plugin/detail");
  ctx.goBackOr("main/market");
  assert.equal(ctx.marketDetail, c);
  ctx.goBackOr("main/market");
  assert.equal(ctx.marketDetail, b);
  ctx.back();
  ctx.back();
  ctx.back(); // 前两次是按钮回执，第三次是真实系统返回
  assert.equal(ctx.marketDetail, a);
  ctx.goBackOr("main/market");
  assert.equal(ctx.currentRoute(), "main/market");
  assert.equal(ctx.marketDetailHistory.current.size, 0);
  ctx.openMarketFaceNow(b);
  ctx.openMarketFaceNow(a);
  ctx.switchTab("home");
  assert.equal(ctx.marketDetailHistory.current.size, 0);
  assert.equal(ctx.navStack.current.length, 1);
  assert.equal(ctx.currentRoute(), "main/home");
  ctx.openMarketFaceNow(c);
  ctx.goBackOr("main/home");
  assert.equal(ctx.currentRoute(), "main/home");
});

test("离开详情后，迟到的作品查询不能把用户拉回详情", async () => {
  const ctx = navigation();
  ctx.openMarketFaceNow({ id: "A" });
  let resolve;
  ctx.resolveBundle = () => new Promise(done => { resolve = done; });
  const opening = ctx.openBundleDetail({ id: "B" });
  ctx.goBackOr("main/market");
  resolve({ items: [{ key: "resource:market:B", face: { id: "B" } }] });
  await opening;
  assert.equal(ctx.currentRoute(), "main/market");
});

test("系统返回取消联装确认或结果，不放行主作品，也不会关闭正在执行的任务", async () => {
  for (const mode of ["确认", "执行中", "可选项失败", "暂停结果"]) {
    const store = new Phase4InstallOverlayStore();
    const pending = store.requestBundledConfirm({ plan: { ordered: [] }, healthIssues: [], resourceName: "作品" });
    if (mode !== "确认") store.resolveBundledConfirm(true);
    if (mode.endsWith("失败") || mode.endsWith("结果")) store.updateBundledProgress([], false, mode === "暂停结果" ? "待核对" : null);
    const partial = mode === "可选项失败" && store.waitForPartialDecision();
    const ctx = loadController(["bundleModalOpen", "otherModalOpen", "closeTopModalRef.current"], {
      bundlePrompt: store.getSnapshot().bundled, phase4InstallOverlayStore: store,
      failedLink: null, highRisk: null, permissionPrompt: null, pluginSheet: null, resourceHistory: null, dismissCreatorSheet: null,
      smartDiag: null, deviceMenu: null, uninstallConfirmDial: null, uninstallConfirmApp: null, activeActionSheetDial: null,
      actionMenu: null, paidAccountConfirm: null, deviceRemoveConfirm: null, showLogoutConfirm: false,
      showConnectHelpPrompt: false, appUpdatePrompt: null, marketOwnedAsk: false, requiredFlow: {},
      nativeInstallAsk: null, nativeUninstallRebootTip: null, installPicker: null, trialPicker: null, marketTagMenu: false,
      modalClosedByPopRef: ref(false), closeTopModalRef: ref(null),
    });
    if (mode === "执行中") {
      assert.equal(ctx.otherModalOpen, false);
      assert.equal(store.dismissVisibleBundle(), false);
      assert.ok(store.getSnapshot().bundled.executing);
      continue;
    }
    assert.equal(ctx.otherModalOpen, true);
    assert.equal(ctx.closeTopModalRef.current(), true);
    assert.equal(ctx.modalClosedByPopRef.current, true);
    assert.equal(store.getSnapshot().bundled, null);
    assert.equal((await pending).confirmed, mode !== "确认");
    if (partial) assert.equal(await partial, false);
  }
});

test("联装等待选款时放开系统返回，取消只结束本次选择，传输时保持锁定", () => {
  const selected = [];
  const ctx = loadController(["bundleModalOpen", "bundleWaitingForInput", "otherModalOpen",
    "closeTopModalRef.current", "cancelInstallPicker"], {
    bundlePrompt: { executing: true }, failedLink: null, highRisk: null, permissionPrompt: null, pluginSheet: null,
    resourceHistory: null, dismissCreatorSheet: null, smartDiag: null, deviceMenu: null, uninstallConfirmDial: null,
    uninstallConfirmApp: null, activeActionSheetDial: null, actionMenu: null, paidAccountConfirm: null,
    deviceRemoveConfirm: null, showLogoutConfirm: false, showConnectHelpPrompt: false, appUpdatePrompt: null,
    marketOwnedAsk: false, requiredFlow: {}, nativeInstallAsk: null, nativeUninstallRebootTip: null,
    secondaryGuard: null, miLogSheetOpen: false, orderClaimOpen: false, showSpotlight: false,
    installPicker: { onBundlePick: ids => selected.push(ids) }, installBusyRef: ref(true),
    setInstallPicker: value => { ctx.installPicker = value; }, discardPaidBatch: noop,
    modalClosedByPopRef: ref(false), closeTopModalRef: ref(null),
  });
  assert.equal(ctx.bundleWaitingForInput, true);
  assert.equal(ctx.closeTopModalRef.current(), true);
  assert.deepEqual(selected, [null]);
  assert.equal(ctx.installPicker, null);
  const sending = loadController(["bundleModalOpen", "bundleWaitingForInput"], {
    bundlePrompt: { executing: true }, installPicker: null, nativeInstallAsk: null, requiredFlow: {},
  });
  assert.equal(sending.bundleWaitingForInput, false);
});

test("连续返回期间旧详情、操作和滚动位置直到提交才切换，同名乱序回执不穿透", () => {
  for (const reverse of [false, true]) {
    const ctx = navigation();
    const resets = [];
    ctx.resetScroll = key => resets.push(key);
    let commit;
    ctx.transitionPage = (_, update) => { commit = update; };
    const visible = () => [ctx.marketDetail?.name, ctx.marketDetail?.installed, ctx.entry?.scrollKey];
    let before = visible();
    const views = [];
    for (const id of ["A", "B", "C"]) {
      ctx.openMarketFaceNow({ id, name: id, installed: id === "B" });
      assert.deepEqual(visible(), before);
      assert.equal(resets.length, views.length);
      commit();
      before = visible();
      views.push(before);
      assert.equal(before[0], id);
      assert.equal(resets.at(-1), before[2]);
    }
    assert.equal(new Set(views.map(view => view[2])).size, 3);
    assert.equal(new Set(ctx.history.map(state => state.entryId)).size, 4);
    ctx.goBackOr("main/market");
    assert.deepEqual(visible(), views[2]);
    commit();
    assert.deepEqual(visible(), views[1]);
    ctx.goBackOr("main/market");
    assert.deepEqual(visible(), views[1]);
    commit();
    assert.deepEqual(visible(), views[0]);
    assert.equal(resets.length, 3);
    assert.deepEqual(ctx.pending, [1]);
    ctx.installLockRef.current = true;
    if (reverse) {
      // 模拟 WebView 先合并落到 A，再补发 B 的通知。
      ctx.pending.shift();
      const [b] = ctx.history.splice(-2);
      ctx.deliver(ctx.history.at(-1));
      ctx.deliver(b);
    } else {
      ctx.back();
      ctx.back();
    }
    ctx.installLockRef.current = false;
    assert.equal(ctx.navigation.depth, 1);
    assert.deepEqual(ctx.pending, []);
    assert.equal(ctx.currentRoute(), "market/item");
    ctx.back();
    assert.equal(ctx.currentRoute(), "main/market");
  }
});

test("跨路由连退后立刻打开新页，迟到回执不会弹掉新页或吞下一次系统返回", () => {
  const ctx = navigation();
  ctx.pushRoute("market/category");
  ctx.openMarketFaceNow({ id: "one" });
  ctx.pushRoute("plugin/detail");
  ctx.goBackOr("main/market");
  ctx.goBackOr("main/market");
  ctx.openMarketFaceNow({ id: "two" });
  ctx.back();
  ctx.back();
  assert.deepEqual(ctx.history.map(s => s.route), ["main/market", "market/category", "market/item"]);
  assert.equal(ctx.marketDetail.id, "two");
  ctx.back();
  assert.equal(ctx.currentRoute(), "market/category");
});
