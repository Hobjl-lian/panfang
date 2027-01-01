import { devicesOfBrand } from "./deviceBrand.ts";
import { registerLayer, topSheetLayer, hasSheetLayer } from "./visibleLayers.ts";
import { belongsToPhoto } from "./photoTemplates.ts";
import { catalogueRequest } from "./catalogueRequest.ts";
import { photoChanged, photoBackTarget } from "./photoTrialState.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { loadController } from "./controllerTestHarness.mjs";
import { createNavigationHistory } from "./navigationHistory.ts";

const noop = () => {};
const ref = current => ({ current });
const flush = () => new Promise(resolve => setImmediate(resolve));

// 只执行页面原有的事件处理函数，替换原生设备和浏览器，不复制业务判断。
function pageCallbacks(path, names) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const lines = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && names.includes(node.name.getText(file))) {
      lines.push("globalThis." + node.name.getText(file) + " = " + node.initializer.getText(file) + ";");
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert.equal(lines.length, names.length);
  const { outputText } = ts.transpileModule(lines.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  return ctx => { runInNewContext(outputText, ctx); };
}

function setup(stack) {
  const history = [], pending = [];
  const navigation = createNavigationHistory({
    pushState: state => history.push(state),
    replaceState: state => history.splice(-1, 1, state),
    back: () => pending.push(1),
    go: delta => pending.push(-delta),
  });
  navigation.reset(stack);
  let pop;
  const ctx = loadController(["currentRoute", "pushRoute", "replaceRoute", "goBackOr", "resetStackTo",
    "listenForBack", "goToDeviceSection", "goToList", "returnToCreator", "goPaidBindPage", "releaseBindingModal", "handleOrderClaimSuccess"], {
    navStack: ref(stack), navigation, marketPages: ref(new Map()), marketDetailHistory: ref(new Map()),
    topIsOverlay: ref(false), modalSentinelRef: ref(false), modalClosedByPopRef: ref(false),
    noticeBackLockRef: ref(false), installLockRef: ref(false), closeTopModalRef: ref(null),
    genBackGuardRef: ref(null), dialBackGuardRef: ref(null), videoBackGuardRef: ref(null),
    window: { addEventListener: (_, cb) => { pop = cb; } },
    afterBindRef: ref(null), setPaidError: noop, loadPaidMode: noop, setOrderClaimOpen: noop,
    applyRoute: noop, showToast: noop, refreshPaidProductsBg: noop, loads: 0,
    loadPaidList: async () => { ++ctx.loads; return true; },
  });
  ctx.listenForBack();
  function back() {
    const steps = pending.shift() ?? 1;
    assert.ok(steps < history.length);
    history.splice(-steps);
    pop({ state: history.at(-1) });
  }
  function settle() {
    while (pending.length) back();
    assert.equal(navigation.depth, history.length - 1);
    assert.equal(history.at(-1).route, ctx.currentRoute());
  }
  return { ctx, history, pending, back, settle };
}

for (const [origin, route, fallback] of [
  [["main/settings", "settings/device"], "device/detail", "main/manage"],
  [["main/settings", "settings/device"], "connect-help", "main/home"],
  [["main/manage"], "device/detail", "main/manage"],
]) {
  test(origin.at(-1) + " → " + route + " 顶栏或系统返回都回到原入口", () => {
    for (const system of [false, true]) {
      const { ctx, back, settle } = setup(origin);
      ctx.pushRoute(route);
      if (system) back();
      else ctx.goBackOr(fallback);
      settle();
      assert.deepEqual([...ctx.navStack.current], origin);
    }
  });
}

test("设备详情的已装列表从设置和管理页都直达对应栏目，返回栈只留设备管理", () => {
  for (const origin of [["main/settings", "settings/device"], ["main/manage"]]) {
    for (const [key, section] of [["dials", "watchface"], ["apps", "app"]]) {
      const { ctx, history, settle } = setup(origin);
      const selections = [];
      ctx.selectedDevice = { id: "watch" };
      ctx.sectionTarget = ref(null);
      ctx.selectDeviceSection = (...args) => selections.push(args);
      ctx.pushRoute("device/detail");
      ctx.goToDeviceSection(key);
      settle();
      assert.deepEqual(selections, [["watch", section]]);
      assert.equal(ctx.sectionTarget.current, key);
      assert.deepEqual([...ctx.navStack.current], ["main/manage"]);
      assert.deepEqual(history.map(entry => entry.route), ["main/manage"]);
    }
  }
});

test("换品牌按目标历史选择托盘或添加流程，仅首次使用记住选择", () => {
  const events = [];
  const ctx = loadController(["changeDeviceBrand"], {
    uiBrand: "xiaomi", lastBrand: "xiaomi", previousBrand: null, onboarding: null,
    isDeviceConnected: false, linkRetrying: false, mockDevicesList: [{ brand: "vivo" }],
    miAction: { login: true }, devicesOfBrand,
    requestCloseDeviceDrawer: () => events.push("close"),
    setDrawerMode: mode => events.push("drawer:" + mode),
    chooseOnboarding: brand => events.push("onboarding:" + brand),
    pushRoute: (route, replace) => { assert.ok(replace); events.push(route); },
  });
  ctx.changeDeviceBrand("xiaomi");
  ctx.changeDeviceBrand("vivo");
  ctx.mockDevicesList = [];
  ctx.changeDeviceBrand("vivo");
  assert.deepEqual(events.splice(0), ["close", "drawer:vivo", "vivo-scan"]);
  ctx.uiBrand = ctx.lastBrand = "vivo";
  ctx.changeDeviceBrand("xiaomi");
  ctx.miAction.login = false;
  ctx.changeDeviceBrand("xiaomi");
  assert.deepEqual(events.splice(0), ["login", "devices"]);
  ctx.lastBrand = null;
  ctx.changeDeviceBrand("xiaomi");
  assert.deepEqual(events, ["onboarding:xiaomi", "devices"]);
});

const videoCallbacks = pageCallbacks("../VideoWatchface.tsx",
  ["pushScreen", "replaceScreen", "popScreen", "enterJob", "backFromScreen", "openJob"]);
for (const [label, steps] of [
  ["首页推荐", ["home", "edit"]],
  ["外部模板", ["templates", "edit"]],
  ["模板编辑", ["home", "templates", "edit"]],
  ["我的作品详情", ["home", "projects", "project"]],
  ["外部详情", ["project"]],
  ["失败调整", ["home", "projects", "job", "=edit"]],
  ["完成新建", ["home", "projects", "job", "templates", "edit"]],
  ["已有作品重编", ["home", "projects", "project", "edit"]],
  ["外部作品重编", ["project", "edit"]],
  ["作品列表新建", ["home", "projects", "templates", "edit"]],
]) {
  test("视频 " + label + " → 进度 → 我的作品 → 视频首页 → 原入口，层数和实际历史一致", () => {
    const { ctx, history, back, settle } = setup(["main/manage", "dial-edit", "video"]);
    const video = {
      screensRef: ref([steps[0]]), navigation: ctx.navigation, moveScreen: noop,
      setScreen: value => { video.screen = value; }, resetScroll: noop, SCREEN_SCROLL_KEYS: {},
      exitConfirmedRef: ref(false), exitPoppedHistoryRef: ref(false), draftDirty: false,
      setProject: noop, setProjectId: noop, setJob: noop, onBack: () => ctx.goBackOr("main/home"),
    };
    videoCallbacks(video);
    ctx.videoBackGuardRef.current = video.popScreen;
    for (const step of steps.slice(1)) {
      if (step.startsWith("=")) video.replaceScreen(step.slice(1));
      else if (step === "job") video.enterJob();
      else video.pushScreen(step);
    }
    if (steps.at(-1) === "project") video.openJob({ id: "test", job_id: "running" });
    else video.enterJob();
    assert.deepEqual([...video.screensRef.current], ["home", "projects", "job"]);
    assert.equal(ctx.navigation.depth, 4);
    if (steps.length > 3) video.backFromScreen(); // 历史仍在整理时立即点返回
    else {
      settle();
      assert.equal(history.length, 5);
      back();
    }
    settle();
    assert.equal(video.screen, "projects");
    assert.equal(history.length, 4);
    back();
    assert.equal(video.screen, "home");
    assert.equal(history.length, 3);
    back();
    assert.equal(ctx.currentRoute(), "dial-edit");
    assert.equal(history.length, 2);
  });
}

test("我的资源绑定后复用列表并刷新，设置换绑和成功都同步替换原记录", () => {
  for (const settings of [true, false]) {
    const root = settings ? "main/settings" : "main/home";
    const { ctx, history, back, settle } = setup([root, settings ? "settings/account" : "paid/dials"]);
    if (settings) {
      ctx.modalSentinelRef.current = true;
      ctx.navigation.push("settings/account", "modal");
    }
    ctx.goPaidBindPage(true);
    settle();
    assert.deepEqual(history.map(e => e.route), settings ? [root, "paid"] : [root, "paid/dials", "paid"]);
    ctx.goToList();
    settle();
    assert.equal(ctx.loads, 1);
    assert.deepEqual(history.map(e => e.route), [root, "paid/dials"]);
    assert.deepEqual([...ctx.navStack.current], [root, "paid/dials"]);
    back();
    assert.equal(ctx.currentRoute(), root);
  }
});

test("相册、视频和景深订单激活共同处理模板，关闭订单弹窗和绑定页时保留原创作现场", async () => {
  for (const [creator, route] of [["photo", "photo-trial"], ["video", "video"], ["depth", "depth-watchface"]]) {
    const { ctx, history, settle } = setup(["main/home", route, "paid"]);
    ctx.afterBindRef.current = creator;
    ctx.currentStep = "paid_bind";
    ctx.modalSentinelRef.current = true;
    ctx.navigation.push("paid", "modal");
    ctx.showToast = message => { ctx.message = message; };
    loadController(["paidBindForTemplate"], ctx);
    await ctx.handleOrderClaimSuccess({ claimed_templates: ["one"] });
    assert.equal(ctx.message, "模板已解锁");
    assert.equal(ctx.afterBindRef.current, creator);
    settle();
    assert.deepEqual(history.map(e => e.route), ["main/home", route]);
  }
});

const photoCallbacks = pageCallbacks("../pages/PhotoCatalogPage.tsx", ["editPhoto", "openPhotoItem"]);
test("从相册打开已安装编辑器保留模板和来源，安装成功去制作壁纸仍回设备", () => {
  const { ctx, history, back, settle } = setup(["main/home", "market/category", "photo-templates"]);
  const setters = ["setEditingDial", "setDialSessionState", "setStyleOptions", "setColorOptions",
    "setSelectedStyle", "setSelectedColorName", "setContainers", "setOpenSection", "setWallManaging",
    "setCurrentWallpaperIndex", "setIsApplying", "setAppliedSuccess", "setDialEditDirty", "setDialExitAsk",
    "setRenderPreviewUrl", "setDialDefaultPhoto", "setDialDefaultLoading", "setDialScreens"];
  Object.assign(ctx, Object.fromEntries(setters.map(key => [key, noop])), {
    invoke: null, editorFor: noop, videoDialProjects: {}, dialPoppedHistoryRef: ref(false),
    binSession: ref(null), dialOptions: ref(null), loadDialSession: noop,
    LARGE_STYLES: [{}], LARGE_COLORS: [{}], DEMO_CONTAINERS: [],
  });
  loadController(["handleOpenDialEdit"], ctx);
  ctx.isDeviceConnected = true;
  const view = { ctx };
  photoCallbacks(view);
  const dial = { id: "photo" };
  view.openPhotoItem({ state: "editable", editable: [dial] });
  assert.deepEqual(history.map(e => e.route), ["main/home", "market/category", "photo-templates", "dial-edit"]);
  back();
  assert.equal(ctx.currentRoute(), "photo-templates");
  back();
  assert.equal(ctx.currentRoute(), "market/category");
  ctx.handleOpenDialEdit(dial, "main/manage", []);
  settle();
  assert.deepEqual(history.map(e => e.route), ["main/manage", "dial-edit"]);
  back();
  assert.equal(ctx.currentRoute(), "main/manage");
});

test("相册点编辑时同号已被乙覆盖，不能从甲跳到乙的编辑器", async () => {
  let opened = 0, refreshed = 0;
  const ctx = {
    connected: ref({ addr:"device" }), isActiveConnection: () => true, showToast: noop,
    handleOpenDialEdit: () => opened++, refreshDials: () => refreshed++,
  };
  const view = { ctx, belongsToPhoto, catalogueRequest, editRequest: ref(0),
    invoke: async () => ({ same:{ channel:"free", productId:"B", variantId:"B", fileId:"B" } }) };
  photoCallbacks(view);
  await view.editPhoto({ face:{ id:"A", variantId:"A", kind:"free" } }, { id:"same" });
  assert.equal(opened, 0);
  assert.equal(refreshed, 1);
  await view.editPhoto({ face:{ id:"B", variantId:"B", kind:"free" } }, { id:"same" });
  assert.equal(opened, 1);
});

function entrySetup() {
  const { ctx, history } = setup(["main/home"]);
  const replies = [];
  Object.assign(ctx, {
    activeTab: "home", marketUpdates: [], selectedDeviceRef: ref({ id: "first" }),
    entryRequest: ref(0), connectToken: ref(0), xiaomiSessionRevision: ref(0), paidSessionRevision: ref(0),
    paidUnbinding: ref(false), paidBoundRef: ref(false), measurePerf: (_, run) => run(),
    deviceVendor: () => "xiaomi", setCreatorCanvas: noop, setVideoOpenId: noop,
    setVideoOpenTemplateId: id => { ctx.template = id; },
    invoke: () => {
      const reply = Promise.withResolvers();
      replies.push(reply);
      return reply.promise;
    },
    acceptPaidStatus: status => {
      ctx.paidBoundRef.current = status.bound;
      ctx.paidSessionRevision.current++;
    },
  });
  loadController(["switchTab", "withEntryStatus", "openPaidFlow", "openVideoFlow", "readPaidStatus"], ctx);
  return { ctx, replies, history };
}

for (const entry of ["openVideoFlow", "openPaidFlow"]) {
  test(entry + " 查询期间切换栏目、进出其他页、换设备、换账号，迟到成功或失败均留在当前页", async () => {
    for (const leave of [
      ctx => ctx.switchTab("settings"),
      ctx => { ctx.pushRoute("guide"); ctx.goBackOr("main/home"); },
      ctx => { ctx.selectedDeviceRef.current = { id: "other" }; },
      ctx => { ctx.connectToken.current++; },
      ctx => { ctx.paidSessionRevision.current++; },
      ctx => { ctx.xiaomiSessionRevision.current++; },
    ]) {
      for (const fail of [true, false]) {
        const { ctx, replies } = entrySetup();
        ctx[entry]({ templateId: "test" });
        leave(ctx);
        const origin = ctx.navStack.current;
        if (fail) replies[0].reject(Error("offline"));
        else replies[0].resolve({ bound: true });
        await flush();
        assert.equal(ctx.navStack.current, origin);
        assert.equal(ctx.template, undefined);
        assert.equal(ctx.paidBoundRef.current, false);
        assert.equal(ctx.loads, 0);
      }
    }
  });
}

test("连续点两个入口只响应最后一次，正常首次识别绑定和离线回退仍可打开", async () => {
  const { ctx, replies, history } = entrySetup();
  ctx.openPaidFlow();
  ctx.openVideoFlow({ templateId: "new" });
  replies[0].resolve({ bound: true });
  await flush();
  assert.equal(ctx.currentRoute(), "main/home");
  replies[1].resolve({ bound: false });
  await flush();
  assert.equal(ctx.template, "new");
  assert.deepEqual(history.map(e => e.route), ["main/home", "video"]);
  for (const bound of [true, false, null]) {
    const { ctx, replies } = entrySetup();
    ctx.openPaidFlow();
    if (bound == null) replies[0].reject(Error("offline"));
    else replies[0].resolve({ bound });
    await flush();
    assert.equal(ctx.currentRoute(), bound ? "paid/dials" : "paid");
    assert.equal(ctx.loads, bound ? 1 : 0);
  }
});

test("工作台顶栏连点两次，系统按次回执，各退一屏，保留视频首页", () => {
  const { ctx, history, pending, back } = setup(["main/home", "video"]);
  const video = {
    screensRef: ref(["home"]), navigation: ctx.navigation, moveScreen: noop, resetScroll: noop,
    setScreen: value => { video.screen = value; }, SCREEN_SCROLL_KEYS: {},
    exitConfirmedRef: ref(false), exitPoppedHistoryRef: ref(false), draftDirty: false,
  };
  videoCallbacks(video);
  ctx.videoBackGuardRef.current = video.popScreen;
  video.enterJob();
  video.backFromScreen();
  video.backFromScreen();
  assert.deepEqual(pending, [1]);
  back();
  assert.equal(video.screen, "projects");
  assert.deepEqual(pending, [1]);
  back();
  assert.equal(video.screen, "home");
  assert.equal(ctx.currentRoute(), "video");
  assert.deepEqual(history.map(e => e.route), ["main/home", "video"]);
});

test("画廊、删除确认和底层菜单按实际遮挡顺序逐层关闭，每层都保留返回记录", () => {
  const { ctx, history, back } = setup(["main/home", "video"]);
  const closed = [], visible = [];
  globalThis.window = { innerWidth: 400, innerHeight: 800 };
  globalThis.document = { elementsFromPoint: () => visible };
  try {
    ctx.topSheetLayer = topSheetLayer;
    loadController(["syncModalHistory"], ctx);
    ctx.refreshModalHistory = () => {
      ctx.hasModalOverlay = hasSheetLayer();
      ctx.syncModalHistory();
    };
    for (const name of ["删除确认", "操作菜单", "全屏画廊"]) {
      const el = { matches: () => false, closest: selector => selector === "[inert]" ? null : el };
      visible.push(el);
      const unregister = registerLayer(el, () => {
        closed.push(name);
        visible.splice(visible.indexOf(el), 1);
        unregister();
      });
    }
    visible.unshift(visible.pop());
    ctx.refreshModalHistory();
    for (const expected of ["全屏画廊", "删除确认", "操作菜单"]) {
      assert.equal(history.at(-1).overlay, "modal");
      back();
      assert.equal(closed.at(-1), expected);
      assert.equal(ctx.currentRoute(), "video");
    }
    assert.equal(history.length, 2);
    back();
    assert.equal(ctx.currentRoute(), "main/home");
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test("设备抽屉先于半屏工作台，未保存确认可反复取消而不消耗编辑页", () => {
  const { ctx, history, back } = setup(["main/manage", "dial-edit"]);
  const events = [];
  Object.assign(ctx, {
    currentStep: "dial_edit", editParamsExpanded: true, dialEditDirty: true,
    setEditParamsExpanded: value => { ctx.editParamsExpanded = value; events.push("参数"); },
    setIsDeviceDrawerOpen: () => events.push("设备"),
    setDialExitAsk: () => { events.push("确认"); ctx.topSheetLayer = () => () => {
      events.push("继续"); ctx.topSheetLayer = noop;
    }; },
  });
  loadController(["syncDialGuard"], ctx).syncDialGuard();
  ctx.topIsOverlay.current = true;
  ctx.navigation.push("dial-edit", "device-drawer");
  back(); back(); back(); back(); back(); back();
  assert.deepEqual(events, ["设备", "参数", "确认", "继续", "确认", "继续"]);
  assert.deepEqual(history.map(h => h.route), ["main/manage", "dial-edit"]);
});

test("视频首次说明返回释放底栏，只有主动知晓才写记录", () => {
  const { ctx, history, back } = setup(["main/home", "video"]);
  const acknowledgements = [];
  Object.assign(ctx, {
    currentStep: "video_watchface", videoNoticePending: true,
    videoNoticeShown: ref(true), localStorage: { getItem: noop, setItem: (...args) => acknowledgements.push(args) }, VIDEO_NOTICE_ACK_KEY: "notice",
    setVideoNoticePending: open => { ctx.videoNoticePending = open; },
  });
  loadController(["syncVideoNotice", "ackVideoNotice", "dismissVideoNotice", "syncModalHistory"], ctx);
  ctx.refreshModalHistory = () => {
    loadController(["videoNoticeOpen"], ctx);
    ctx.hasModalOverlay = ctx.videoNoticeOpen;
    ctx.syncModalHistory();
  };
  ctx.refreshModalHistory();
  ctx.topSheetLayer = () => ctx.dismissVideoNotice;
  back();
  assert.equal(ctx.hasModalOverlay, false);
  assert.equal(history.length, 2);
  assert.deepEqual(acknowledgements, []);
  ctx.afterBindRef.current = "video";
  ctx.currentStep = "paid_bind";
  ctx.syncVideoNotice();
  ctx.currentStep = "video_watchface";
  ctx.syncVideoNotice();
  assert.equal(ctx.videoNoticePending, false);
  ctx.currentStep = "main";
  ctx.syncVideoNotice();
  ctx.currentStep = "video_watchface";
  ctx.syncVideoNotice();
  assert.equal(ctx.videoNoticePending, true);
  ctx.ackVideoNotice();
  assert.deepEqual(acknowledgements, [["notice", "1"]]);
});

test("安装保护先于弹层，插件详情已有守卫和全屏画廊每次只关闭一层", () => {
  const { ctx, history, back } = setup(["main/market", "plugin/detail"]);
  const events = [];
  ctx.topSheetLayer = () => () => events.push("画廊");
  ctx.pluginDetailBackGuardRef = ref(() => {
    if (events.length) return false;
    events.push("菜单");
    return true;
  });
  ctx.installLockRef.current = true;
  back();
  assert.deepEqual(events, []);
  ctx.installLockRef.current = false;
  back(); back();
  assert.deepEqual(events, ["菜单", "画廊"]);
  assert.equal(history.length, 2);
});

test("相册以成功保存的原图、样式、参数和组件为准，改回原样不提示", () => {
  const saved = { styleIndex: 0, picks: {}, editor: { color: 2, layers: [{ full: "photo" }],
    params: [{ scale: 1, dx: 0 }], solidModes: [false] } };
  const next = structuredClone(saved);
  next.picks[0] = { 1: 0 };
  assert.equal(photoChanged(saved, next), false);
  for (const change of [
    draft => draft.styleIndex++, draft => draft.editor.color++, draft => draft.editor.params[0].dx++,
    draft => draft.editor.layers[0].full = "another", draft => draft.picks[0][1] = 2,
    draft => draft.editor.solidModes[0] = true,
  ]) {
    const changed = structuredClone(next);
    change(changed);
    assert.equal(photoChanged(saved, changed), true);
    assert.equal(photoChanged(saved, next), false);
  }
  assert.equal(photoBackTarget({}), "source");
  assert.equal(photoBackTarget({ fromDetail: true }), "detail");
  assert.equal(photoBackTarget({ detail: true, fromDetail: true }), "source");
  assert.equal(photoBackTarget({ dirty: true, fromDetail: true }), "confirm");
  assert.equal(photoBackTarget({ dirty: true, editing: true }), "panel");
  assert.equal(photoBackTarget({ busy: true, dirty: true }), "wait");
});

test("主动重开相册即使模板相同也更换实例并重新加载，绑定往返保留原实例", () => {
  const { ctx, settle } = setup(["main/home", "photo-templates"]);
  Object.assign(ctx, {
    deviceVendor: () => "xiaomi", trialSession: 0, setTrialSession: update => ctx.trialSession = update(ctx.trialSession),
    setTrialWorkId: id => ctx.trialWorkId = id, setTrialFace: face => ctx.trialFace = face,
    trialLayoutRef: ref(null), trialAlbumRef: ref([]), setGenPlan: plan => ctx.genPlan = plan, setGenPlanError: noop,
  });
  loadController(["openPhotoTrial"], ctx);
  const face = { watchfaceId: "same" };
  ctx.openPhotoTrial(face, "old");
  const original = ctx.trialSession;
  ctx.trialAlbumRef.current = ["old photo"];
  ctx.goPaidBindPage();
  ctx.goToList();
  settle();
  assert.equal(ctx.trialSession, original);
  assert.equal(ctx.trialWorkId, "old");
  for (const next of [{ watchfaceId: "other" }, face, face]) {
    const previous = ctx.trialSession;
    ctx.genPlan = {};
    ctx.goBackOr("photo-templates");
    ctx.openPhotoTrial(next);
    settle();
    assert.notEqual(ctx.trialSession, previous);
    assert.equal(ctx.trialWorkId, undefined);
    assert.equal(ctx.trialAlbumRef.current.length, 0);
    assert.equal(ctx.genPlan, null);
  }
});

const uninstall = pageCallbacks("../plugin/PluginDetailPage.tsx", ["handleUninstall"]);
test("插件运行、详情交替打开后卸载，页面和历史一起回到最近有效来源", async () => {
  for (const source of [["main/manage"], ["main/market"], ["main/market", "plugin/installed"],
    ["main/market", "market/item"], ["main/market", "plugin/detail"]]) {
    const differentPlugin = source.at(-1) === "plugin/detail";
    const { ctx, history, back, settle } = setup(differentPlugin ? source.slice(0, -1) : source);
    Object.assign(ctx, {
      pluginPages: ref(new Map()), pluginDetailBackGuardRef: ref(null),
      pluginContext: {}, setPluginContext: value => ctx.pluginContext = value,
      setActivePluginId: value => ctx.activePluginId = value,
    });
    loadController(["pushPluginPage", "openMarketPluginDetail", "openPluginDetail", "openPluginRun", "leaveUninstalledPlugin"], ctx);
    if (differentPlugin) ctx.openPluginDetail("other");
    if (source.at(-1) === "market/item") ctx.openMarketPluginDetail("market-id");
    if (source.at(-1) === "plugin/installed") ctx.openPluginDetail("local");
    ctx.openPluginRun("local");
    ctx.openPluginDetail("local");
    const detail = {
      localPlugin: { pluginId: "local" }, busy: false, setModal: noop, setBusy: noop,
      uninstallPlugin: async id => assert.equal(id, "local"), onToast: noop, onUninstalled: ctx.leaveUninstalledPlugin,
    };
    uninstall(detail);
    await detail.handleUninstall();
    settle();
    assert.deepEqual([...ctx.navStack.current], source);
    assert.deepEqual(history.map(entry => entry.route), source);
    if (differentPlugin) assert.equal(ctx.activePluginId, "other");
    if (source.length > 1) {
      back();
      assert.equal(ctx.currentRoute(), source[0]);
    }
  }
});

// 只替换 React 的挂载、清理时机，代次、栈和目标作品判断都执行生产逻辑。
const actionSource = readFileSync(new URL("../hooks/useProjectAction.ts", import.meta.url), "utf8");
const actionJs = ts.transpileModule(actionSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
for (const video of [true, false]) {
  const callbacks = pageCallbacks(video ? "../VideoWatchface.tsx" : "../DepthWatchface.tsx",
    [video ? "editExisting" : "openEditorForProject", "deleteProject", "popScreen", ...(video ? [] : ["clearProjectBin"])]);
  test((video ? "视频" : "景深") + "读取、删除迟到时只更新作品列表，不拉回编辑或多退一页", async () => {
    for (const operation of video ? ["edit", "delete"] : ["edit", "delete", "clear"]) {
      for (const leave of ["back", "reopen", "unmount", "another", "stay"]) {
        if (leave === "stay" && operation === "edit") continue; // 正常进入编辑由试做全流程覆盖
        const pending = Promise.withResolvers();
        const project = { id: "A", style_id: "style" };
        let cleanup, changed = 0, refreshed = 0;
        const state = {
          screen: "project", screensRef: ref(["home", "projects", "project"]),
          currentProject: project, project, projects: [project], invoke: () => pending.promise,
          setBusy: noop, setDeleteAsk: noop, setConfirmDelete: noop, resetEditorState: noop,
          closeEditMode: () => false, exitConfirmedRef: ref(false), skipExitGuardRef: ref(false),
          moveScreen: noop, setScreen: value => state.screen = value,
          backFromScreen: () => changed++, pushScreen: () => changed++, showToast: noop,
          setCurrentProject: value => state.currentProject = value,
          setProjects: update => { refreshed++; state.projects = update(state.projects); },
          loadProjects: () => refreshed++, setDetailMoreOpen: noop, addProjectToState: () => refreshed++,
        };
        const hooks = { useRef: ref, useLayoutEffect: effect => cleanup = effect() };
        const module = { exports: {}, require: () => hooks };
        runInNewContext(actionJs, module);
        state.beginProjectAction = module.exports.useProjectAction(state.screensRef, state.screen, project.id, false, noop);
        assert.equal(state.beginProjectAction("project", "B", "读取"), undefined);
        callbacks(state);
        const task = operation === "delete" ? state.deleteProject(project.id)
          : operation === "clear" ? state.clearProjectBin()
          : video ? state.editExisting(project) : state.openEditorForProject(project);
        if (leave === "back" || leave === "reopen") {
          assert.equal(state.popScreen(), true);
          if (leave === "reopen") state.screensRef.current = [...state.screensRef.current, "project"];
        } else if (leave !== "stay") {
          cleanup();
          if (leave === "another") state.currentProject = { id: "B" };
        }
        pending.resolve({ items: [], photo_b64: "photo" });
        await task;
        assert.equal(changed, leave === "stay" && operation === "delete" ? 1 : 0);
        assert.equal(refreshed, operation === "edit" ? 0 : 1);
        if (leave === "another") assert.equal(state.currentProject.id, "B");
      }
    }
  });
}

const trialCallbacks = pageCallbacks("../pages/PhotoTrialPage.tsx", ["finish", "blocked", "deleteWork"]);
test("相册处理照片和写入期间不重复提交，失败不改草稿，重试成功才进详情", async () => {
  const pending = Promise.withResolvers();
  let writes = 0;
  const trial = {
    saved: ref({ original: true }), saving: ref(false), ready: true, dirty: true, images: ["old"],
    ctx: { setTrialWorkId: noop, genPlan: { config: {} }, processingPhotoRef: ref(true), genLayers: [{ full: "new" }],
      genPendingEdit: true, genRenderOnce: async () => "new", showToast: noop, resetGenEditing: noop },
    document: { createElement: () => ({ getContext: () => ({ drawImage: noop }), toDataURL: () => "cover" }) },
    Image: class { async decode() {} }, w: 1, h: 1, current: null, id: "work", face: {}, styleIndex: 0, picks: {},
    setBusy: noop, setExitAsk: noop, setEditing: noop, setIndex: noop, setResetVersion: noop,
    setImages: images => trial.images = images, setDetail: detail => trial.detail = detail,
    settings: ref(new Map()), prevZeroUiStyle: ref(null), reportFailure: noop, safeMessage: String, guideUpgrade: noop,
    store: (_mode, request) => request({ put() { writes++; return pending.promise; } }),
  };
  trialCallbacks(trial);
  await trial.finish(true);
  assert.equal(writes, 0);
  trial.ctx.processingPhotoRef.current = false;
  const attempt = trial.finish(true);
  await trial.finish(true);
  await flush();
  assert.equal(writes, 1);
  assert.equal(trial.blocked(), true);
  pending.reject(Error("QuotaExceeded"));
  await attempt;
  assert.equal(trial.saved.current.original, true);
  assert.equal(trial.detail, undefined);
  assert.deepEqual(trial.images, ["old"]);
  assert.equal(trial.blocked(), false);
  trial.store = async () => {};
  await trial.finish(true);
  assert.equal(trial.detail, true);
  assert.equal(trial.saved.current, null);
  assert.equal(trial.images.length, 2);
});

test("相册删除失败保留作品，成功回有效列表，下一次返回不会进入已删除详情", async () => {
  for (const from of ["photo-templates", "market/item"]) {
    const { ctx, back, history, settle } = setup(["main/home", from, "photo-trial"]);
    loadController(["leaveDeletedPhoto"], ctx);
    const trial = { ctx, saving: ref(false), id: "work", reportFailure: noop, setRemove: noop,
      store: async () => { throw Error("storage"); } };
    ctx.processingPhotoRef = ref(false);
    trialCallbacks(trial);
    await trial.deleteWork();
    assert.equal(ctx.currentRoute(), "photo-trial");
    trial.store = async (_mode, request) => request({ delete: id => assert.equal(id, "work") });
    await trial.deleteWork();
    settle();
    assert.equal(ctx.currentRoute(), "photo-templates");
    assert.ok(!history.some(h => h.route === "photo-trial"));
    back();
    assert.equal(ctx.currentRoute(), from === "photo-templates" ? "main/home" : from);
  }
});

test("三类创作绑定成功或手势取消均等实际返回提交才释放来源", () => {
  for (const [route, origin] of [["photo-trial", "photo"], ["video", "video"], ["depth-watchface", "depth"]]) {
    for (const cancel of [true, false]) {
      const { ctx, back, settle } = setup(["main/home", route]);
      ctx.stopPaidOauthPoll = noop;
      loadController(["syncBindingOrigin"], ctx);
      ctx.goPaidBindPage();
      ctx.currentStep = "paid_bind";
      ctx.syncBindingOrigin();
      assert.equal(ctx.afterBindRef.current, origin);
      if (cancel) back();
      else ctx.goToList();
      settle();
      assert.equal(ctx.currentRoute(), route);
      assert.equal(ctx.afterBindRef.current, origin);
      ctx.currentStep = "restored";
      ctx.syncBindingOrigin();
      assert.equal(ctx.afterBindRef.current, null);
    }
  }
});

test("绑定遮住视频时暂停原节点，恢复同一播放位置，用户手动暂停的不自动播放", () => {
  const path = "../VideoWatchface.tsx";
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const effects = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(file) === "useLayoutEffect" &&
        node.arguments[1]?.getText(file).includes("suspended")) {
      effects.push(node.arguments[0].getText(file));
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert.equal(effects.length, 2);
  for (const screen of ["edit", "project"]) {
    const video = { currentTime: 2.25, paused: false, pause() { this.paused = true; },
      async play() { this.paused = false; } };
    const state = { screen, suspended: true, playing: true, detailPlaying: true,
      isGif: false, detailVideoReady: true, detailLiveReady: true,
      videoRef: ref(video), detailVideoRef: ref(video) };
    const render = () => effects.forEach(effect => runInNewContext("(" + effect + ")()", state));
    render();
    assert.equal(video.paused, true);
    state.suspended = false;
    render();
    assert.equal(video.paused, false);
    state.suspended = true;
    render();
    state.playing = state.detailPlaying = state.suspended = false;
    render();
    assert.equal(video.paused, true);
    assert.equal(video.currentTime, 2.25);
  }
});

test("视频编辑和景深修补的确认反复取消，仍能逐层回到作品", () => {
  for (const route of ["video", "depth-watchface"]) {
    const { ctx, history, back } = setup(["main/home", route]);
    const video = route === "video";
    const screen = video ? "edit" : "mask_edit";
    let asks = 0;
    const show = open => {
      if (!open) return;
      asks++;
      ctx.topSheetLayer = () => () => { ctx.topSheetLayer = noop; };
    };
    const state = { screen, screensRef: ref(["project", screen]), navigation: ctx.navigation,
      exitConfirmedRef: ref(false), draftDirty: true, hasSource: true, setExitAsk: show,
      skipExitGuardRef: ref(false), draftHistoryLen: 1, setDiscardMaskAsk: show, closeEditMode: () => false,
      draftMaskRef: ref({}), draftHistoryRef: ref([]), maskStrokeRef: ref(null), maskStrokeSnapshotRef: ref(null),
      maskPointersRef: ref(new Map()), maskGestureRef: ref(null), moveScreen: noop, setScreen: noop };
    pageCallbacks(video ? "../VideoWatchface.tsx" : "../DepthWatchface.tsx", ["popScreen"])(state);
    ctx[video ? "videoBackGuardRef" : "depthBackGuardRef"] = ref(state.popScreen);
    ctx.navigation.push(route);
    back(); back(); back(); back();
    assert.equal(asks, 2);
    assert.equal(state.screensRef.current.length, 2);
    assert.equal(history.length, 3);
    state.skipExitGuardRef.current = state.exitConfirmedRef.current = true;
    back();
    assert.deepEqual([...state.screensRef.current], ["project"]);
    assert.equal(history.length, 2);
    back();
    assert.equal(ctx.currentRoute(), "main/home");
  }
});

test("首页最后一层已卸下时，即使渲染快照未刷新也不补多余历史", () => {
  const { ctx, history, pending, back } = setup(["main/home"]);
  ctx.hasModalOverlay = false;
  ctx.sheetVisible = true;
  let mounted = true;
  ctx.hasSheetLayer = () => mounted;
  ctx.topSheetLayer = () => () => { mounted = false; };
  loadController(["syncModalHistory"], ctx);
  ctx.refreshModalHistory = ctx.syncModalHistory;
  ctx.syncModalHistory();
  assert.equal(history.length, 2);
  back();
  assert.equal(history.length, 1);
  assert.equal(ctx.modalSentinelRef.current, false);
  assert.deepEqual(pending, []);
});

test("精选打开相册，绑定回原页，试做安装后只经过编辑器返回展柜或模板", () => {
  for (const template of [false, true]) {
    const stack = ["main/market", "photo-home", ...(template ? ["photo-templates"] : [])];
    const {ctx, back, settle, history} = setup(stack);
    ctx.goPaidBindPage();
    ctx.goToList();
    settle();
    assert.deepEqual(history.map(row => row.route), stack);
    ctx.pushRoute("photo-trial");
    ctx.currentStep = "photo_trial";
    ctx.navigation.push("photo-trial", "modal");
    ctx.modalSentinelRef.current = true;
    const set = ["EditingDial","DialSessionState","StyleOptions","ColorOptions","SelectedStyle","SelectedColorName",
      "Containers","OpenSection","WallManaging","CurrentWallpaperIndex","IsApplying","AppliedSuccess","DialEditDirty",
      "DialExitAsk","RenderPreviewUrl","DialDefaultPhoto","DialDefaultLoading","DialScreens"];
    let loaded;
    Object.assign(ctx, Object.fromEntries(set.map(name => ["set" + name, noop])), {
      invoke: null, videoDialProjects: {}, binSession: ref(null), dialOptions: ref(null),
      LARGE_STYLES: [{}], LARGE_COLORS: [{}], DEMO_CONTAINERS: [], deviceVendor: () => "xiaomi",
      installedGenPlan: { photo:true, addr:"watch", id:"chosen" }, isActiveConnection: () => true,
      wfItems:ref([{id:"last"},{id:"chosen"}]), photoDialCache:ref({}), deviceDialKey:noop,
      trialAlbumRef:ref(["saved"]),loadDialSession:(dial, _, images) => loaded = [dial.id,images[0]],
    });
    loadController(["goMakeWallpaper","handleOpenDialEdit"],ctx);
    ctx.goMakeWallpaper();
    settle();
    assert.deepEqual(loaded, ["chosen","saved"]);
    assert.deepEqual(history.map(row => row.route), [...stack,"dial-edit"]);
    back();
    assert.equal(ctx.currentRoute(),stack.at(-1));
  }
});

test("vivo 不允许通过任何相册入口打开创作页", () => {
  const {ctx, history} = setup(["main/home"]);
  ctx.deviceVendor = () => "vivo";
  loadController(["openPhotoHome","openPhotoTemplatesFlow","openPhotoTrial"], ctx);
  ctx.openPhotoHome();
  ctx.openPhotoTemplatesFlow();
  ctx.openPhotoTrial({id:"demo"});
  assert.deepEqual(history.map(row => row.route), ["main/home"]);
});

test("恢复历史时旧模板页补一层展柜，vivo 移除不支持的相册页", () => {
  const file = sourceFileForBoot();
  function sourceFileForBoot() {
    const path = "./storage.ts";
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    return ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  }
  const fn = file.statements.find(node => node.name?.text === "sanitizeBootStack");
  const body = ts.transpileModule(fn.getText(file).replace("export ", ""), {
    compilerOptions: {target:ts.ScriptTarget.ES2022},
  }).outputText;
  const stack = ["main/market", "photo-templates","dial-edit"];
  const restore = runInNewContext(body + "\nsanitizeBootStack", {
    KNOWN_ROUTES:[...stack,"photo-home"], readOnboarding:noop,
  });
  const boot = brand => [...restore({profile:{nickname:"test"},device:{brand},stack})];
  assert.deepEqual(boot("xiaomi"), ["main/market","photo-home","photo-templates"]);
  assert.deepEqual(boot("vivo"), ["main/market"]);
});
