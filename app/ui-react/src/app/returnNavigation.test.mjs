import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createNavigationHistory } from "./navigationHistory.ts";
import { hookHarness, loadController } from "./controllerTestHarness.mjs";
import * as sections from "./deviceSections.ts";
import { beginPackCheck } from "../plugin/resourceInstallBridge.ts";

const ref = current => ({ current });
const noop = () => {};
function loadModule(path, imports, extra = "") {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source + "\n" + extra, {
    fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: key => imports[key] ?? {} });
  return exports;
}

test("跨半天换序不打断深度浏览，回顶才换，切换设备或筛选立即采用新顺序", () => {
  const h = hookHarness();
  const { useVisibleOrder } = loadModule("../pages/MarketBrowser.tsx", {
    react: { ...h.hooks, useLayoutEffect:h.hooks.useEffect },
  }, "export { useVisibleOrder };");
  const listeners = new Set();
  const el = { scrollTop:1600, addEventListener:(_, fn) => listeners.add(fn), removeEventListener:(_, fn) => listeners.delete(fn) };
  const props = { visible:true, section:"watchface", scroll:ref(el), session:{} };
  const scope = {}, first = ["1","2"], second = ["2","1"];
  const render = (ids, device = scope) => h.render(() => useVisibleOrder(props, device, "same", undefined, ids, false));
  assert.equal(render(first), first);
  assert.equal(render(second), first);
  const cleanup = h.effects[0]();
  listeners.forEach(fn => fn());
  assert.equal(render(second), first);
  el.scrollTop = 0;
  listeners.forEach(fn => fn());
  cleanup();
  assert.equal(listeners.size, 0);
  assert.equal(render(second), second);
  el.scrollTop = 800;
  assert.equal(render(first, {}), first);
  props.session.filter = { price:"free" };
  assert.equal(render(first), first);
});

test("精选到定时切换点或跨半天时下滑保留旧栏目，回顶或离开后换新，首次加载和设备、目录变化立即显示", () => {
  const h = hookHarness();
  const marketOrdering = { scope: {}, faceSnapshot: "f1", appSnapshot: "a1" };
  const { useVisibleHome } = loadModule("../pages/MarketBrowser.tsx", {
    react: { ...h.hooks, useLayoutEffect: h.hooks.useEffect },
    "../app/AppContext": { useAppCtx: () => ({ marketOrdering }) },
  }, "export { useVisibleHome };");
  const el = new EventTarget();
  const scroll = ref(el);
  const first = { nextTransitionAt: 100, shelves: [{ section:"app", code:"recent", ids:["1"] }] };
  const second = { nextTransitionAt: 200, shelves: [{ section:"app", code:"recent", ids:["2"] }] };
  let cleanup;
  const render = (home, active = true) => {
    const result = h.render(() => useVisibleHome({ home }, active ? scroll : null));
    cleanup?.();
    cleanup = h.effects[0]();
    return result;
  };
  el.scrollTop = 800;
  assert.equal(render(null), null);
  assert.equal(render(first), first);
  assert.equal(render(second), first);
  el.scrollTop = 2;
  el.dispatchEvent(new Event("scroll"));
  assert.equal(render(second), first);
  el.scrollTop = 1;
  el.dispatchEvent(new Event("scroll"));
  assert.equal(render(second), second);

  el.scrollTop = 800;
  assert.equal(render(first), second);
  render(first, false);
  assert.equal(render(first), first);
  marketOrdering.scope = {};
  assert.equal(render(second), second);
  marketOrdering.faceSnapshot = "f2";
  assert.equal(render(first), first);
  marketOrdering.appSnapshot = "a2";
  assert.equal(render(second), second);
});

test("近期上新支持自定义标题，默认和重置按最新，只在选择综合热门时取全频道推荐", () => {
  const requests = [], pages = [], controls = [];
  const ctx = {
    closeMarketFilters:noop, openMarketPage:page => pages.push(page), marketTagMenu:true,
    marketOrdering:{scope:{}, ready:true, discovery:true},
  };
  const jsx = (_, props) => { controls.push(props); };
  const { useBrowse, Filters, Listing } = loadModule("../pages/MarketBrowser.tsx", {
    "react/jsx-runtime": { jsx, jsxs:jsx },
    react: { useRef:ref, useState:value => [value,noop], useMemo:fn => fn(), useLayoutEffect:noop },
    "../app/AppContext": { useAppCtx:() => ctx },
    "../app/marketOrder": { useMarketOrder:(_, request) => { requests.push(request); return {}; } },
    "../app/marketDiscovery": { recentLabel:"近期上新", labels:{wf_feature:{}}, faceListing:() => ({items:[]}) },
    "../plugin/PluginMarketTab": { usePluginHosts:noop },
  }, "export { useBrowse, Filters, Listing };");
  const browse = useBrowse();
  browse("app","recent","category");
  browse("watchface","recent","quick","新表盘");
  assert.deepEqual(pages.map(p => [p.kind,p.channel,p.code,p.title]), [
    ["category","app","recent","近期上新"], ["quick","watchface","recent","新表盘"],
  ]);
  const session = {};
  const options = { page:pages[1], section:"watchface", session, visible:true, scroll:ref(null),
    data:{watchface:[{}],hints:{watchface:{}}}, update:patch => Object.assign(session,patch) };
  const draw = () => {
    Listing(options);
    controls.length = 0;
    Filters({options, title:"全部作品", count:1});
    return requests.pop();
  };
  const option = text => controls.find(control => control.children === text);
  assert.equal(draw(), null);
  assert.equal(option("最新发布")["aria-pressed"], true);
  option("综合热门").onClick();
  const feed = draw();
  assert.deepEqual([feed.scene,feed.channel,feed.code], ["feed","watchface",undefined]);
  option("最多下载").onClick();
  assert.equal(draw(), null);
  option("重置").onClick();
  assert.equal(draw(), null);
  assert.equal(option("最新发布")["aria-pressed"], true);
});

// 触发实际筛选按钮、选项和遮罩的回调，无需加载卡片或启动浏览器。
function marketButtons(ctx, route, scroll) {
  const controls = [];
  const jsx = (_, props) => { controls.push(props); };
  const imports = {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: { useRef: ref, useState: value => [value, noop], useLayoutEffect: noop },
    "../app/AppContext": { useAppCtx: () => ctx },
    "../app/useMarketWindow": { useMarketWindow: () => 72 },
    "../app/marketOrder": { useMarketOrder: () => ({ data: null, loading: false }) },
    "../app/marketDiscovery": {
      labels: { wf_feature: {} }, names: {}, ranked: rows => rows,
      categories: () => [{ code: "sport", label: "运动" }], matches: () => true,
    },
  };
  const { Filters, useSession } = loadModule("../pages/MarketBrowser.tsx", imports, "export { Filters, useSession };");
  const { Ranking } = loadModule("../pages/MarketRanking.tsx", imports);
  const session = {};
  const options = {
    section: "watchface", data: { watchface: [{}] }, visible: true, session, scroll,
    page: route === "main/market" ? undefined : { kind: route.split("/")[1] },
    update: useSession(session, scroll),
  };
  return () => {
    controls.length = 0;
    if (route === "market/ranking") Ranking(options);
    else Filters({ options, title: "作品", count: 1 });
    return controls;
  };
}

test("恢复二级页时协议保护返回，外链复制框可先关闭，确认后仍能正常返回", () => {
  const route = "settings/appearance";
  const stack = ["main/settings", route];
  const history = [];
  const pages = [];
  let onPop;
  const ctx = loadController(["currentRoute", "listenForBack", "closeTopModalRef.current"], {
    navStack: ref(stack),
    noticeBackLockRef: ref(false), installLockRef: ref(false), topIsOverlay: ref(false),
    genBackGuardRef: ref(null), dialBackGuardRef: ref(null), modalSentinelRef: ref(false),
    modalClosedByPopRef: ref(false), closeTopModalRef: ref(null),
    agreementNotice: true, failedLink: null, appUpdate: null,
    setFailedLink: url => { ctx.failedLink = url; },
    window: { history: { replaceState: state => history.splice(-1, 1, state), pushState: state => history.push(state) },
      addEventListener: (_, fn) => { onPop = fn; } },
    applyRoute: target => pages.push(target),
  });
  ctx.navigation = createNavigationHistory(ctx.window.history);
  ctx.navigation.reset(stack);
  ctx.listenForBack();
  const back = () => {
    ctx.noticeBackLockRef.current = loadController(["noticeBackLocked"], ctx).noticeBackLocked;
    history.pop();
    onPop({ state: history.at(-1) });
  };
  back();
  assert.equal(history.at(-1).route, route);
  ctx.failedLink = "https://example.org/legal";
  ctx.modalSentinelRef.current = true;
  ctx.navigation.push(route, "modal");
  back();
  assert.equal(ctx.failedLink, null);
  back();
  assert.equal(ctx.currentRoute(), route);
  assert.equal(ctx.navigation.depth, 1);
  assert.equal(history.length, 2);
  assert.deepEqual(pages, []);
  ctx.agreementNotice = false;
  ctx.closeTopModalRef.current = null;
  back();
  assert.deepEqual(pages, ["main/settings"]);
  assert.equal(ctx.navigation.depth, 0);
});

for (const route of ["main/market", "market/quick", "market/category", "market/ranking"]) {
  test(route + " 系统返回只关浮层，点遮罩或选择选项后不残留返回记录", () => {
    const stack = route === "main/market" ? [route] : ["main/market", route];
    const history = [];
    const scroll = ref({ scrollTop: 438 });
    let onPop;
    const back = () => {
      assert.ok(history.length > 1);
      history.pop();
      onPop({ state: history.at(-1) });
    };
    const inactive = [
      "failedLink", "highRisk", "permissionPrompt", "bundleModalOpen", "pluginSheet", "secondaryGuard", "miLogSheetOpen",
      "orderClaimOpen", "smartDiag", "showSpotlight", "deviceMenu", "uninstallConfirmApp", "uninstallConfirmDial",
      "activeActionSheetDial", "actionMenu", "paidAccountConfirm", "resourceHistory", "dismissCreatorSheet",
      "marketOwnedAsk", "nativeInstallAsk", "nativeUninstallRebootTip", "trialPicker", "deviceRemoveConfirm",
      "showLogoutConfirm", "showConnectHelpPrompt", "appUpdatePrompt", "installPicker",
    ];
    const pages = [];
    const ctx = loadController(["currentRoute", "closeMarketFilters",
      "listenForBack", "syncModalHistory", "closeTopModalRef.current"], {
      ...Object.fromEntries(inactive.map(key => [key, null])), requiredFlow: {}, facePager: { more: true }, marketOrdering: { ready: false },
      navStack: ref(stack),
      noticeBackLockRef: ref(false), installLockRef: ref(false), topIsOverlay: ref(false), genBackGuardRef: ref(null), dialBackGuardRef: ref(null),
      modalSentinelRef: ref(false), modalClosedByPopRef: ref(false), closeTopModalRef: ref(null),
      window: { history: { replaceState: state => history.splice(-1, 1, state), pushState: state => history.push(state), back },
        addEventListener: (_, fn) => { onPop = fn; } },
      applyRoute: target => pages.push(target), marketTagMenu: false,
      setFailedLink: url => { ctx.failedLink = url; },
      setMarketTagMenu: open => { ctx.marketTagMenu = open; },
    });
    ctx.navigation = createNavigationHistory(ctx.window.history);
    ctx.navigation.reset(stack);
    ctx.listenForBack();
    const render = marketButtons(ctx, route, scroll);
    const sync = () => {
      loadController(["otherModalOpen", "hasModalOverlay"], ctx);
      ctx.syncModalHistory();
    };
    for (const close of ["back", "mask", "option"]) {
      render().find(p => p["aria-expanded"] === false).onClick();
      sync();
      assert.equal(history.at(-1).overlay, "modal");
      const buttons = render();
      if (close === "back") {
        ctx.failedLink = "https://example.org/legal";
        sync();
        back();
        sync();
        assert.equal(ctx.failedLink, null);
        assert.equal(ctx.marketTagMenu, true);
        assert.equal(history.at(-1).overlay, "modal");
        back();
      }
      if (close === "mask") buttons.find(p => p.onClose).onClose();
      if (close === "option") buttons.find(p => p.children === (route === "market/ranking" ? "运动" : "免费")).onClick();
      sync();
      assert.equal(ctx.marketTagMenu, false);
      assert.equal(ctx.currentRoute(), route);
      assert.equal(history.length, stack.length);
      assert.equal(ctx.navigation.depth, stack.length - 1);
      assert.deepEqual(pages, []);
      assert.equal(scroll.current.scrollTop, close === "option" ? 0 : 438);
    }
    if (stack.length > 1) {
      back();
      assert.deepEqual(pages, ["main/market"]);
    }
    assert.equal(history.length, 1);
    assert.equal(ctx.navigation.depth, 0);
  });
}

test("集市切频道和返回时，在滚动事件前同步工具栏与列表的实际位置", () => {
  const effects = [];
  const react = {
    useRef: ref, useCallback: fn => fn, useEffect: noop,
    useLayoutEffect: fn => effects.push(fn),
  };
  const { useScrollMemory } = loadModule("../useScrollMemory.ts", { react });
  const el = { scrollTop: 0 };
  const restored = [];
  function enter(channel) {
    const scroll = useScrollMemory("main/market/" + channel, { retained: true });
    scroll.ref.current = el;
    scroll.onRestoreRef.current = top => {
      assert.equal(top, el.scrollTop);
      restored.push(top);
    };
    for (const effect of effects.splice(0)) effect();
    return scroll;
  }
  const featured = enter("featured");
  el.scrollTop = 140;
  featured.onScroll({ currentTarget: el });
  const watchface = enter("watchface");
  el.scrollTop = 18;
  watchface.onScroll({ currentTarget: el });
  enter("featured");
  enter("watchface");
  assert.deepEqual(restored, [0, 0, 140, 18]);
});

// 一级页面一直挂载，逐次渲染时保留状态，按依赖变化执行布局恢复。
function devicePage({ invoke, snapshot, records = [] } = {}) {
  const slots = [], effects = [];
  let cursor = 0;
  function memo(create, deps) {
    const index = cursor++;
    const prev = slots[index];
    if (!prev || deps.some((v, i) => v !== prev.deps[i])) slots[index] = { deps, value: create() };
    return slots[index].value;
  }
  const react = {
    useMemo: memo, useRef: initial => memo(() => ref(initial), []),
    useCallback: (fn, deps) => memo(() => fn, deps),
    useState(initial) {
      const slot = memo(() => ref(typeof initial === "function" ? initial() : initial), []);
      return [slot.current, value => { slot.current = typeof value === "function" ? value(slot.current) : value; }];
    },
    useLayoutEffect: (fn, deps) => memo(() => effects.push(fn), deps),
    useSyncExternalStore: (_, read) => read(), useEffect: noop,
  };
  const { useScrollMemory } = loadModule("../useScrollMemory.ts", { react });
  const ctx = {
    selectedDevice: { id: "first" }, deviceVendor: () => "xiaomi", connected: ref({ addr: "first" }),
    isDeviceConnected: !!invoke, isActiveConnection: () => true, deviceCounts: {},
    nativeIds: ref({}), dials: [], quickApps: [], setManageEditing: noop,
    activeTab: "manage", currentStep: "main", useScrollMemory,
  };
  const { useDeviceResources } = loadModule("./useDeviceResources.ts", {
    react, "./AppContext": { useAppCtx: () => ctx }, "./deviceSections": sections,
    "../tauri": { invoke }, "../plugin/resourceInstallBridge": { beginPackCheck },
    "./deviceStore": { readDeviceSnapshot: () => snapshot, saveDeviceResources: noop },
    "./firmwareResources": { getXiaomiDeviceCode: noop, isNativeBinSupportedDevice: () => true },
    "./resourceRecords": { readResourceRecords: () => records, pruneResourceRecords: noop },
    "./deviceInventory": { buildDeviceInventory: () => [] },
  });
  const element = { scrollTop: 0 };
  function render(step = "main") {
    cursor = 0;
    ctx.currentStep = step;
    loadController(["tabManageScroll"], ctx);
    ctx.tabManageScroll.ref.current = element;
    const device = useDeviceResources(step === "main");
    for (const effect of effects.splice(0)) effect();
    return device;
  }
  return { render, ctx, element };
}

test("设备页从配套插件详情或运行页返回保留全部模块和滚动位置，换设备或栏目重置", () => {
  const { render, ctx, element } = devicePage();
  sections.selectDeviceSection("first", "extension");
  sections.selectDeviceSection("second", "extension");
  render("main").setAllModules(true);
  for (const page of ["plugin_detail", "plugin_run"]) {
    assert.equal(render("main").allModules, true);
    element.scrollTop = 542;
    ctx.tabManageScroll.onScroll({ currentTarget: element });
    render(page);
    element.scrollTop = 0;
    ctx.tabManageScroll.onScroll({ currentTarget: element });
    render("main");
    assert.equal(render("main").allModules, true);
    assert.equal(element.scrollTop, 542);
  }
  ctx.selectedDevice = { id: "second" };
  render("main");
  const second = render("main");
  assert.equal(second.allModules, false);
  second.setAllModules(true);
  render("main").change("app");
  render("main").change("extension");
  assert.equal(render("main").allModules, false);
});

test("离线白卡跨四栏保持整台设备的最近同步时间，当年省略年份，跨年保留", () => {
  const year = new Date().getFullYear();
  const time = new Date(year, 11, 28, 22, 36).getTime();
  for (const [snapshot, records, expected] of [
    [{ updatedAt: time }, [], "12/28 22:36"],
    [{ updatedAt: time - 60000, runtimeAt: time }, [], "12/28 22:36"],
    [{ packsAt: time }, [], "12/28 22:36"],
    [{ updatedAt: time - 60000 }, [{ updatedAt: time }], "12/28 22:36"],
    [{ updatedAt: new Date(year - 1, 0, 2, 3, 4).getTime() }, [], `${year - 1}/01/02 03:04`],
    [null, [], ""],
  ]) {
    const { render } = devicePage({ snapshot, records });
    for (const section of ["watchface", "app", "extension", "resource_pack"]) {
      sections.selectDeviceSection("first", section);
      const device = render();
      assert.equal(device.section, section);
      assert.equal(device.lastTime, expected);
    }
  }
});

test("没检测到 Canopus 时跨栏复用正常空态，刷新可区分 Corona 缺失、旧版超时和真正失败", async () => {
  const { DeviceWorkList } = loadModule("../components/DeviceResources.tsx", {
    "react/jsx-runtime": jsxRuntime, "../app/deviceSections": sections,
    react: { useState: value => [value, noop], useLayoutEffect: noop },
    "@phosphor-icons/react": { Wrench: noop },
    "./PageElements": { EmptyState: ({ title, note, children }) => [title, note, children] },
    "./Button": { PfButton: "button", PfListActions: noop },
  });
  const html = model => renderToStaticMarkup(DeviceWorkList({ model }));
  const calls = [];
  let result = { absent: true };
  const { render } = devicePage({ invoke: async command => {
    calls.push(command);
    if (result instanceof Error) throw result;
    return result;
  } });
  async function read() {
    render();
    await new Promise(resolve => setImmediate(resolve));
    return render();
  }
  sections.selectDeviceSection("first", "extension");
  const extensions = await read();
  assert.equal(extensions.status.absent, true);
  assert.match(html(extensions), /暂无扩展未检测到已运行的扩展环境.*刷新/);
  extensions.change("resource_pack");
  const packs = await read();
  assert.deepEqual(calls, ["resource_runtime"]);
  assert.match(html(packs), /暂无资源包需先在设备安装并启用主题引擎（Corona）后使用。.*刷新/);
  const history = html({ ...packs, works: [{ key: "pack", kind: "resource_pack", purpose: "resource_pack" }] });
  assert.match(history, /未检测到正在运行的扩展环境。当前显示上次记录。/);
  assert.doesNotMatch(history, /读取失败/);
  result = { frameworkRevision: 1, safeMode: false, errorCode: 0, modules: [] };
  packs.refresh();
  assert.match(html(await read()), /暂无资源包尚未安装 Corona/);
  result = new Error("timed out");
  packs.refresh();
  assert.match(html(await read()), /暂无资源包/);
  result = { absent: false };
  packs.refresh();
  assert.match(html(await read()), /资源包读取失败.*刷新/);
});

test("普通外链调用失败时可复制原链接，成功时不弹窗", async () => {
  const url = "https://example.org/policy";
  const errors = [];
  const ctx = loadController(["openExternal", "openPublicLink"], {
    invoke: async () => { throw Error("unavailable"); },
    setFailedLink: value => errors.push(value),
  });
  await ctx.openPublicLink(url);
  assert.deepEqual(errors, [url]);
  ctx.invoke = async () => {};
  await ctx.openPublicLink(url);
  assert.deepEqual(errors, [url]);
  ctx.invoke = null;
  ctx.window = { open: () => null };
  await ctx.openPublicLink(url);
  assert.deepEqual(errors, [url, url]);
});
