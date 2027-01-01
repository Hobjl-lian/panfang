import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { collectMarketUpdates, marketUpdateStatus, quickAppsAfterInstall, updateDialIds } from "./marketUpdates.ts";
import { getXiaomiDeviceCode, marketModelBlocked, parseVersionCode } from "./firmwareResources.ts";
import { hookHarness, loadController, loadModule } from "./controllerTestHarness.mjs";
import { marketReadGuard, refreshMarketPages } from "./useMarketPager.ts";

// Load the pure plugin helpers without importing the overlay components.
import { registerHooks } from "node:module";
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../plugin") return next("../plugin/resourceInstallBridge.ts", context);
    if (specifier.endsWith(".svg")) return next("data:text/javascript,export default ''", context);
    if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});
const { marketInstallState, isMarketFaceOwned, visibleMarketTags } = await import("./marketUtils.ts");
const { matches, categories, ranked, filtered, faceListing, appListing, orderByIds, shelfItems, featuredItems, featuredShelves, featuredShelfEntries, groups } = await import("./marketDiscovery.ts");
const { catalogueHints, createOrderScope, subscribeOrder, halfDaySlot } = await import("./marketOrder.ts");
hooks.deregister();

test("集市分类优先用明确标注，免费与原生动态派生，插件缺分区时才用旧分类", () => {
  assert.equal(categories("watchface",null,0).length,10);
  assert.equal(categories("watchface",null,1).length,5);
  assert.equal(categories("app",null,0).length,7);
  assert.equal(categories("app",null,1).length,5);
  const face = {id:"1",name:"作品",kind:"paid",tags:["相册"],categories:{styles:["anime"],features:["dynamic"]}};
  assert.equal(matches(face,"album"),false);
  assert.equal(matches({...face,categories:undefined},"album"),true);
  assert.equal(matches(face,"dynamic"),true);
  assert.equal(matches(face,"free"),false);
  assert.equal(matches({...face,restype:"native_bin"},"native"),true);
  const plugin={id:"2",displayName:"应用",category:"game"};
  assert.equal(matches(plugin,"game_aux"),true);
  assert.equal(matches({...plugin,pluginZones:["media_sync"]},"game_aux"),false);
  assert.equal(matches({...plugin,pluginZones:["media_sync"]},"media_sync"),true);
  assert.equal(filtered([face],"anime",{filter:{feature:"dynamic"}}).length,1);
});

test("榜单按服务端顺序并保留缺号项，免费榜先过滤，降级按下载、时间和编号", () => {
  const rows = [{id:"c",kind:"free",downloads:10,surgeScore:3,createdAt:20},
    {id:"b",kind:"paid",downloads:12,surgeScore:2,cataloguePage:1},
    {id:"a",kind:"free",downloads:10,surgeScore:3,createdAt:20},
    {id:"d",kind:"free",downloads:10,surgeScore:2,createdAt:21}];
  for (const section of ["watchface", "app", "ext_theme", "plugin"]) {
    const entries = section === "plugin" ? rows.map(x => ({...x, displayName:x.id, updatedAt:x.createdAt})) : rows;
    assert.deepEqual(ids(ranked(entries,0,section)), ["b","d","a","c"]);
    assert.deepEqual(ids(ranked(entries,2,section)), ["a","c","b","d"]);
    assert.deepEqual(ids(ranked(entries,0,section,["d","x","c","d"])), ["d","c","b","a"]);
  }
  assert.deepEqual(ids(ranked(rows,1)), ["d","a","c"]);
  assert.deepEqual(ids(ranked(rows,1,"watchface",["b","c","a"])), ["c","a","d"]);
  assert.deepEqual(ids(rows), ["c","b","a","d"]);
});

test("展示索引随账号和已购快照更换，编号优先，无编号旧自营作品才匹配名称", () => {
  const face = { kind: "paid", name: "同名", paidProductId: " a " };
  const owned = [{ product_id: "a", name: "同名", hasCreator: false }];
  assert.equal(isMarketFaceOwned(face, owned), true);
  assert.equal(isMarketFaceOwned(face, [{ ...owned[0], product_id: "b" }]), false);
  assert.equal(isMarketFaceOwned(face, []), false);
  assert.equal(isMarketFaceOwned(face, owned), true);
  const legacy = { ...face, paidProductId: "", name: " 同名 " };
  assert.equal(isMarketFaceOwned(legacy, owned), true);
  assert.equal(isMarketFaceOwned({ ...legacy, creatorName: "作者" }, owned), false);
  assert.equal(isMarketFaceOwned({ ...legacy, source: "ext" }, owned), false);
  assert.equal(isMarketFaceOwned(legacy, [{ ...owned[0], hasCreator: true }]), false);
  assert.equal(isMarketFaceOwned({ ...legacy, kind: "free" }, owned), false);
});

test("首页连接后读取快应用并复用同一连接的请求，更新与读取失败保留其他包，断连后旧结果失效", async () => {
  const ref = current => ({ current });
  const requests = [];
  let apps = [], failed = false;
  const ctx = loadController(["refreshQuickApps", "readConnectedQuickApps", "confirmQuickApp"], {
    infoAddr: "watch", connected: ref({ addr: "watch" }), quickAppsAddr: ref(null),
    deviceViewRevision: ref(1), connectToken: ref(1), deviceBusy: ref(false), manageRequest: ref(0),
    quickAppsReqSeq: ref(new Map()), quickAppsPending: ref(new Map()),
    normalizeMac: addr => addr, isActiveDevice: () => true, isActiveConnection: () => true,
    invoke: method => {
      assert.equal(method, "quickapp_get_list");
      const next = Promise.withResolvers();
      requests.push(next);
      return next.promise;
    },
    parseVersionCode, quickAppsAfterInstall, pruneResourceRecords() {}, updateDeviceSnapshot() {},
    setQuickAppsLoading() {}, setAppReadFailed(value) { failed = value; },
    setQuickApps(value) { apps = typeof value === "function" ? value(apps) : value; },
  });
  ctx.readConnectedQuickApps();
  const first = ctx.quickAppsPending.current.get("watch").done;
  assert.equal(ctx.refreshQuickApps("watch"), first);
  await Promise.resolve();
  assert.equal(requests.length, 1);
  requests[0].resolve([{ packageName: "a", versionCode: 1 }, { packageName: "b", versionCode: 1 }]);
  await first;
  ctx.confirmQuickApp("watch", "a", "A", 2, "2");
  const refresh = ctx.refreshQuickApps("watch", true);
  assert.equal(ctx.quickAppsAddr.current, "watch");
  assert.deepEqual(Array.from(apps, a => a.versionCode), [2, 1]);
  await Promise.resolve();
  requests[1].reject(Error("offline"));
  await refresh;
  assert.equal(failed, true);
  assert.equal(ctx.quickAppsAddr.current, "watch");
  assert.deepEqual(Array.from(apps, a => a.versionCode), [2, 1]);
  const stale = ctx.refreshQuickApps("watch");
  await Promise.resolve();
  ctx.quickAppsPending.current.clear();
  ctx.quickAppsAddr.current = null;
  requests[2].resolve([]);
  await stale;
  assert.equal(ctx.quickAppsAddr.current, null);
  assert.equal(apps.length, 2);
});

test("同表刷新失败保留已核实的空清单，已删表盘更新数保持为零，换表不沿用", async () => {
  const ref = current => ({ current });
  const noop = () => {};
  let rows = [], live, confirmed, failed, dials = [];
  const ctx = loadController(["refreshDials"], {
    invoke: async method => method === "watchface_get_list" ? rows : [],
    normalizeMac: addr => addr, manageRequest: ref(0), dialsReqSeq: ref(new Map()),
    deviceViewRevision: ref(0), connectToken: ref(1), dialSources: ref(null), wfItems: ref([]), isActiveDevice: () => true,
    isActiveConnection: () => true, startPerf: () => noop, setDialsLoading: noop,
    normalizeWfList: items => items, pruneResourceRecords: noop, readDeviceSnapshot: noop,
    updateDeviceSnapshot: (_, patch) => patch, publishDialSnapshot: snapshot => { dials = snapshot.dials; },
    loadArchivePreviews: noop, setLiveDialsAddr: addr => { live = addr; },
    setConfirmedDialsAddr: addr => { confirmed = addr; }, setDialReadFailed: value => { failed = value; },
  });
  const count = infoAddr => {
    const { confirmedDialIds } = loadController(["confirmedDialIds"], {
      useMemo: fn => fn(), isDeviceConnected: true, invoke: ctx.invoke, infoAddr, confirmedDialsAddr: confirmed, dials,
    });
    const face = { id: "f", kind: "free", has_update: true, watchfaceId: "removed" };
    return collectMarketUpdates({
      connected: true, device: {}, faces: [face], apps: [], paid: [], plugins: [],
      installState: () => ({ compatible: true }),
      installed: f => !!updateDialIds(f, undefined, undefined, [], confirmedDialIds)?.length,
    }).length;
  };
  assert.equal(count("watch"), 1);
  await ctx.refreshDials("watch");
  assert.equal(count("watch"), 0);
  rows = null;
  await ctx.refreshDials("watch", false, true);
  assert.equal(live, null);
  assert.equal(failed, true);
  assert.equal(count("watch"), 0);
  assert.equal(count("other"), 1);
});

test("目录未返回时已购更新按本机识别 9 Pro，未知机型按同屏限制，已知同屏机型不误拦", () => {
  const count = (model, screen, block, info = null, marketDeviceCode = null) => {
    const ctx = loadController(["resourceCode", "localMarketCode", "marketNinePro", "marketBlockedForDevice"], {
      getXiaomiDeviceCode, marketModelBlocked, useCallback: fn => fn, resourceVendor: "xiaomi",
      resourceModel: "", selectedDevice: { model }, xiaomiDeviceCode: getXiaomiDeviceCode(info),
      marketDeviceCode, catalogueNinePro: false, paidScreen: screen, marketScreen: null,
    });
    const v = { variant_id: "v", screen };
    const p = { product_id: "paid", variants: [v], ...block };
    return collectMarketUpdates({
      connected: true, device: {}, screen, faces: [], apps: [], plugins: [], paid: [{ p, v, hasUpdate: true }],
      installed: () => true, installState: face => marketInstallState(face, {
        ...ctx, paidProducts: [p], isDeviceConnected: true, marketMatchesDevice: () => true,
        matchPaidVariant: () => ({ variant: v }), paidFirmwareMatch: () => null, marketFirmwareMatch: () => null,
      }),
    }).length;
  };
  const band = [336, 480], watch = [432, 514];
  assert.equal(count("小米手环 9 Pro", [0, 0], { block9Pro: true }), 0);
  assert.equal(count("", [0, 0], { block9Pro: true }, { productDevice: "n67" }), 0);
  assert.equal(count("", band, { block9Pro: true }), 0);
  assert.equal(count("", band, { blockModels: "xmb9p" }), 0);
  assert.equal(count("", watch, { blockModels: "xmrw5" }, null, "unknown"), 0);
  assert.equal(count("", watch, { blockModels: "xmrw5xring" }), 0);
  assert.equal(count("xmb10p", band, { block9Pro: true }), 1);
  assert.equal(count("xmrw6", watch, { blockModels: "xmrw5" }), 1);
  assert.equal(count("", watch, { blockModels: "xmrw5" }, null, "vivo_gt2"), 1);
  assert.equal(count("", [212, 520], { block9Pro: true }), 1);
});

test("屏幕查询成功却没有尺寸时可重试，不显示全部最新", () => {
  let retries = 0;
  const check = marketScreen => loadController(["screenCheck", "updatesStatus", "retryMarketUpdates"], {
    paidScreenCheck: "ready", paidScreen: null, marketScreen, marketUpdateStatus, marketUpdates: [],
    isDeviceConnected: true, invoke: () => {}, facePager: { check: "ready" }, appPager: { check: "ready" },
    paidCheck: "ready", dialCheck: "ready", appCheck: "ready", pluginCheck: "ready", infoAddr: null,
    setScreenRetry: fn => { retries = fn(retries); },
  });
  const unknown = check(null);
  assert.equal(unknown.updatesStatus, "failed");
  unknown.retryMarketUpdates();
  assert.equal(retries, 1);
  assert.equal(check([0, 0]).updatesStatus, "failed");
  assert.equal(check([336, 480]).updatesStatus, "latest");
});

function catalogue({ apps = false, cached = [], switchDevice = false, overrides = {} } = {}) {
  const ref = current => ({ current });
  const noop = () => {};
  const state = { rows: cached, error: null, loading: false, loaded: !!cached.length, writes: 0 };
  const store = value => { state.rows = value; state.writes++; };
  const loading = value => { state.loading = value; };
  const loaded = value => { state.loaded = value; };
  const error = value => { state.error = value; };
  const pager = {
    start: (page, source) => { state.source = source; state.failed = false; },
    fail: () => { state.failed = true; },
  };
  const context = {
    marketReadGuard, invoke: (_, args) => state.request(args.marketOffset), queryMarketScreen: async () => null,
    marketScope: "watch", marketScopeRef: ref("watch"), resourceBucket: "A", marketBucket: switchDevice ? "B" : "A",
    marketListRequest: ref(0), marketAppsRequest: ref(0), resourceModel: "model", resourceCode: "model",
    resourceFirmware: "1", isDeviceConnected: false, connected: ref({}), selectedDevice: { id: "A" },
    deviceVendor: () => "xiaomi", memberTier: null, marketInflightKeyRef: ref(null), pagedFacesKey: ref(null),
    pagedAppsKey: ref(null), marketAppsPendingKey: ref(""), marketAppsCacheKey: ref(""),
    facePager: pager, appPager: pager, startPerf: () => noop,
    marketLoaded: state.loaded, marketAppsLoaded: state.loaded, marketFaces: cached, marketApps: cached,
    setMarketLoaded: loaded, setMarketAppsLoaded: loaded, setMarketLoading: loading, setMarketAppsLoading: loading,
    setMarketError: error, setMarketAppsError: error, setMarketScreen: noop, setFaceSnapshot: noop, setAppSnapshot: noop,
    setMarketDeviceCode: noop, setMarketNinePro: noop, setMarketFaces: store, setMarketApps: store,
    setMarketBanners: noop, setMarketRevision: noop,
    setMarketDetail: update => { state.detail = update(state.detail); }, setAppCatalogue: noop,
    readMarketFacesCache: () => null, readMarketAppsCache: () => null,
    writeMarketFacesCache: (_, entry) => { state.cache = entry.faces; },
    writeMarketAppsCache: (_, entry) => { state.cache = entry.apps; },
    visibleMarketTags, console: { error: noop },
  };
  Object.assign(context, overrides);
  const name = apps ? "loadMarketApps" : "loadMarket";
  state.load = loadController([name], context)[name];
  return state;
}

test("无缓存冷启动进入集市复用同一请求，断网可重试，后台成功后恢复列表", async () => {
  for (const apps of [false, true]) {
    const state = catalogue({ apps });
    const pending = Promise.withResolvers();
    let calls = 0;
    state.request = () => { calls++; return pending.promise; };
    const cold = state.load(true);
    await state.load(false);
    assert.equal(state.loading, true);
    pending.reject(Error("offline"));
    await cold;
    assert.equal(calls, 1);
    assert.equal(state.failed, true);
    assert.equal(state.loading, false);
    assert.match(state.error, /重试/);
    state.request = async () => ({ faces: [{ id: "new" }], banners: [] });
    await state.load(true);
    assert.equal(state.rows[0].id, "new");
    assert.equal(state.failed, false);
    assert.equal(state.error, null);
  }
});

test("静默断网保留同设备现有列表，切换设备后不能用上台设备的旧列表掩盖失败", async () => {
  for (const apps of [false, true]) {
    for (const switchDevice of [false, true]) {
      const state = catalogue({ apps, cached: [{ id: "old" }], switchDevice });
      state.request = async () => { throw Error("offline"); };
      await state.load(true);
      assert.equal(!!state.error, switchDevice);
      assert.equal(state.failed, true);
      assert.equal(state.writes, 0);
    }
  }
});

test("回访多页只替换一次，保留逐页排序、首页缓存、更新数和后页详情", async () => {
  for (const apps of [false, true]) {
    const state = catalogue({ apps });
    const groups = [0, 4, 8].map(offset => Array.from({ length: 4 }, (_, i) =>
      ({ id: String(offset + i), has_update: i === 2 })));
    state.request = async offset => ({
      offset, nextOffset: offset < 8 ? offset + 4 : null, snapshot: "same", faces: groups[offset / 4], banners: [],
    });
    await state.load(true);
    state.writes = 0;
    state.detail = { id: "10" };
    await refreshMarketPages(state.source, 12, false, () => true);
    const expected = groups;
    assert.equal(state.writes, 1);
    assert.deepEqual(Array.from(state.rows, row => row.id), expected.flat().map(row => row.id));
    assert.deepEqual(Array.from(state.cache, row => row.id), expected[0].map(row => row.id));
    assert.equal(state.detail.has_update, true);
    const updates = collectMarketUpdates({
      faces: apps ? [] : state.rows, apps: apps ? state.rows : [], paid: [], plugins: [],
      connected: true, screen: null, device: { vivo: false, code: null, info: null },
      installState: () => ({ compatible: true, blockedHere: false }), installed: () => true,
    });
    assert.deepEqual(updates.map(row => row.face.id).sort(), ["10", "2", "6"]);
  }
});


const sample = (id, patch = {}) => ({
  id, name: id, tags: [], kind: "free", ...patch,
});
const ids = list => list.map(x => x.id);

test("表盘、应用和扩展续页不挤动已展示的 192 个位置，切换条件时重新筛选", () => {
  for (const restype of ["watchface", "quickapp", "canopus_module", "resource_pack"]) {
    const rows = Array.from({length:513}, (_, i) => sample("item" + i, {
      restype, cataloguePage:i < 192 ? 0 : 192, downloads:i, createdAt:513 - i,
      categories:{appCategories:["tool"]},
    }));
    const order = ids(rows).reverse();
    const list = (items, session, previous) => restype === "watchface"
      ? faceListing(items, order, undefined, {...session, faceOrder:previous?.order}, "one", previous)
      : appListing(items, order, undefined, session, "one", previous?.order, previous);
    const first = list(rows.slice(0,192), {});
    const all = list(rows, {}, first);
    assert.deepEqual(all.items.slice(0,192), first.items);
    assert.deepEqual(ids(all.items.slice(192)), order.slice(0,321));
    assert.equal(all.items.length, 513);
    assert.equal(list(rows,{filter:{sort:"downloads"}}, all).items[0].id,"item512");
    assert.equal(list(rows,{filter:{sort:"latest"}}, all).items[0].id,"item0");
    assert.deepEqual(ids(list(rows,{query:"ITEM51"}, all).items), ["item51","item510","item511","item512"]);
  }
});

test("近期上新不占分类入口，表盘和应用跨页按上架时间或下载量全局排序，综合热门沿用推荐", () => {
  const rows = [
    sample("old", {createdAt:100, listedAt:2, downloads:1}),
    sample("legacy", {createdAt:3, listedAt:0, downloads:5}),
    sample("new", {createdAt:1, listedAt:9, downloads:3, cataloguePage:192}),
    sample("popular", {createdAt:4, downloads:8, cataloguePage:192}),
  ];
  const order = ids(rows);
  for (const channel of ["watchface", "app"]) {
    assert.ok(rows.every(row => matches(row, "recent")));
    assert.ok(!categories(channel).some(cat => cat.code === "recent"));
    const list = (items, code, sort, prev) => {
      const session = {filter:{sort}};
      return channel === "watchface"
        ? faceListing(items, order, code, {...session, faceOrder:prev?.order}, "one", prev)
        : appListing(items, order, code, session, "one", prev?.order, prev);
    };
    for (const [code, sort] of [["recent", ""], ["recent","downloads"], [undefined,"latest"], [undefined,"downloads"]]) {
      const first = list(rows.slice(0,2), code, sort);
      const all = list(rows, code, sort, first);
      assert.deepEqual(ids(all.items), sort === "downloads"
        ? ["popular","legacy","new","old"] : ["new","popular","legacy","old"]);
    }
    assert.deepEqual(ids(list(rows.toReversed(), "recent", "hot").items), order);
  }
  const plugins = [{id:"a",displayName:"A",updatedAt:1},{id:"b",displayName:"B",updatedAt:2}];
  assert.deepEqual(ids(filtered(plugins, undefined, {filter:{sort:"latest"}})), ["b","a"]);
});

test("混合搜索和扩展列表按页展示资源包，补入新网格不挤动原位置", () => {
  const options = undefined;
  const row = (restype, cataloguePage) => sample(restype + cataloguePage, {restype, cataloguePage});
  const rows = [row("quickapp",704), row("canopus_module",0), row("canopus_module",192),
    row("resource_pack",0), row("resource_pack",192), row("resource_pack",704)];
  const first = appListing(rows.filter(x=>!x.cataloguePage), options, undefined, {}, "one");
  const next = appListing(rows, options, undefined, {}, "one", first.order, first);
  assert.deepEqual(ids(next.items), ["resource_pack0","canopus_module0","resource_pack192",
    "canopus_module192","resource_pack704","quickapp704"]);
  const modules = {filter:{type:"modules",sort:"downloads"}};
  const all = rows.filter(x=>x.restype==="canopus_module").map(x=>({...x,downloads:x.cataloguePage}));
  const initial = appListing(all.slice(0,1), options, undefined, modules, "one");
  assert.deepEqual(appListing(all, options, undefined, modules, "one", initial.order).items, all.toReversed());
});

test("候选缺失、重复和续页补齐均不改动输入，叠卡去重封面，离线动态货架仅用动图", () => {
  const items = ["a","b","c","d","e"].map((id,i) => sample(id, {
    coverUrl: i < 2 ? "same" : id, animationUrl: i % 2 ? id : "", tags: ["动态","工具"],
  }));
  const order = ["e","b","b","a","x","d","c"];
  assert.deepEqual(ids(orderByIds(items, ["c","missing","a","c"])), ["c","a","b","d","e"]);
  assert.deepEqual(ids(shelfItems(items.slice(0,3),"tool",order,4)), ["b","a","c"]);
  assert.deepEqual(ids(shelfItems(items,"tool",["missing","d","a"],4)), ["d","a"]);
  assert.deepEqual(ids(shelfItems(items,"tool",order,4)), ["e","b","a","d"]);
  assert.deepEqual(ids(shelfItems(items,"tool",order,3,true)), ["e","b","d"]);
  assert.deepEqual(ids(shelfItems(items,"tool",undefined,3,true)), ["a","c","d"]);
  assert.deepEqual(ids(shelfItems(items,"dynamic",undefined,3)), ["b","d"]);
  assert.deepEqual(ids(faceListing(items,undefined,"tool",{},"watch").items), ids(items));
  assert.deepEqual(ids(appListing(items,undefined,"tool",{},"watch").items), ids(items));
  assert.deepEqual(ids(items), ["a","b","c","d","e"]);
});

test("精选货架保留服务端去重后的空位和动态货架的静态候选", () => {
  const items = [sample("motion",{animationUrl:"motion",coverUrl:"a"}),
    sample("still",{animationUrl:"",coverUrl:"b",tags:[]})];
  assert.deepEqual(shelfItems(items,"dynamic",[],3), []);
  assert.deepEqual(shelfItems(items,"dynamic",[],3,true), []);
  assert.deepEqual(ids(shelfItems(items,"dynamic",["still","motion"],3)), ["still","motion"]);
});

test("六组精选优先保留前五个位置，缺项按付付免付免补齐，候选不足才顺位替补", () => {
  const order = ["p1","p2","f1","p3","f2","f3","p4","p5","f4"];
  const rows = order.toReversed().map(id => sample(id, {kind:id.startsWith("p") ? "paid" : "free"}));
  for (const code of ["dynamic","tool","minimal_digit","game","business_dial","study"]) {
    const pick = (skip, list = order) => ids(featuredItems(rows.filter(x => !skip.includes(x.id)), code, list));
    assert.deepEqual(pick([]), order.slice(0,5));
    assert.deepEqual(pick(["p2"]), ["p1","p4","f1","p3","f2"]);
    assert.deepEqual(pick(["f1"]), ["p1","p2","f3","p3","f2"]);
    assert.deepEqual(pick(["p1","p2","f2"]), ["p4","p5","f1","p3","f3"]);
    assert.deepEqual(pick(["p1","p4","p5"]), ["f3","p2","f1","p3","f2"]);
    assert.deepEqual(pick(["p1","f1","p4","p5"]), ["f4","p2","f3","p3","f2"]);
    assert.deepEqual(pick([], ["p1","p1","f1","p3","f2","p3","p4","p4"]), ["p1","p4","f1","p3","f2"]);
    assert.deepEqual(pick([], []), []);
    assert.deepEqual(pick(order), []);
  }
  assert.deepEqual(ids(featuredItems([rows[0], ...rows].map(x => ({...x,tags:["工具"]})), "tool")), ids(rows.slice(0,5)));
  assert.deepEqual(ids(rows), order.toReversed());
});

test("精选首批加载 9 付费 6 免费时，第一栏补缺不抢第三栏正式位，三栏 15 项各不重复", () => {
  const rows = ["p1","p2","p3","p4","p5","p6","p7","p8","p9","f1","f2","f3","f4","f5","f6"]
    .map(id => sample(id, {kind:id.startsWith("p") ? "paid" : "free"}));
  for (const codes of [["dynamic","minimal_digit","business_dial"], ["tool","game","study"]]) {
    const featured = {
      [codes[0]]: ["p1","missing","f1","p3","f2","p7","p8","p2"],
      [codes[1]]: ["p4","p5","f3","p6","f4"],
      [codes[2]]: ["p7","p8","f5","p9","f6"],
    };
    const result = featuredShelves(rows, codes, featured);
    const shelves = codes.map(code => result[code]);
    assert.equal(new Set(ids(shelves.flat())).size, 15);
    assert.deepEqual(ids(shelves[0]), ["p1","p2","f1","p3","f2"]);
    assert.deepEqual(ids(shelves[2]), featured[codes[2]]);
    for (const shelf of shelves) {
      assert.deepEqual(shelf.map(row => row.kind), ["paid","paid","free","paid","free"]);
    }
  }
});

test("精选先给所有缺口匹配未展示的同价作品，用完未展示作品才允许跨栏回补", () => {
  const rows = ["p1","p2","p3","p4","f1","f2","f3","f4"]
    .map(id => sample(id, {kind:id.startsWith("p") ? "paid" : "free"}));
  const pick = backups => ids(featuredShelves(rows, ["tool","game"], {
    tool: ["missing1","p1","missing2","p2","f1", ...backups],
    game: ["p3","p4","f2"],
  }).tool);
  assert.deepEqual(pick(["p3","f2","f3","f4"]), ["f4","p1","f3","p2","f1"]);
  assert.deepEqual(pick(["p3","f2","f3"]), ["p3","p1","f3","p2","f1"]);
  assert.deepEqual(pick(["f2","p3"]), ["p3","p1","f2","p2","f1"]);
  assert.deepEqual(pick(["p3","p3","p4"]), ["p3","p1","p4","p2","f1"]);
});

test("本地精选避开后栏正式位，后栏补位也避开本地已选作品，不足才重复", () => {
  const rows = [..."abcdefghij"].map(id => sample(id, {tags:["工具"]}));
  const pick = list => featuredShelves(list, ["tool","game"], {
    game: ["missing","a","b","c","d","e","j"],
  });
  const result = pick(rows);
  assert.deepEqual(ids(result.tool), ["e","f","g","h","i"]);
  assert.deepEqual(ids(result.game), ["j","a","b","c","d"]);
  assert.deepEqual(ids(pick(rows.slice(0,7)).tool), ["e","f","g","a","b"]);
});

test("精选交替渲染六条五项横滑栏，首次分页无命中只显示占位，加载完成才显示空态", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const ctx = {deviceVendor:() => "xiaomi", marketBanners:[], facePager:{more:true}, appPager:{more:false}};
  const { Featured } = loadModule("../pages/MarketFeatured.tsx", {
    React, ...React, featuredShelfEntries, useAppCtx:() => ctx, CaretRight:() => null,
    MarketFaceCard:({face}) => "表盘" + face.id, FeaturedAppCard:({face}) => "应用" + face.id,
    MarketSkeleton:() => "加载中", EmptyState:() => "空目录",
  });
  const order = ["a","b","c","d","e","f"];
  const featured = Object.fromEntries(["dynamic","tool","minimal_digit","game","business_dial","study"].map(code => [code,order]));
  const draw = rows => renderToStaticMarkup(React.createElement(Featured, {
    data:{watchface:rows,app:rows,home:{featured}}, visible:true,
  }));
  assert.match(draw([]), /加载中/);
  assert.doesNotMatch(draw([]), /空目录/);
  ctx.facePager.more = false;
  assert.match(draw([]), /空目录/);
  const html = draw(order.toReversed().map(id => sample(id)));
  assert.equal(html.match(/data-pf-hscroll/g).length, 6);
  assert.deepEqual(html.match(/(?:表盘|应用)[a-f]/g), Array.from({length:6}, (_, i) =>
    order.slice(0,5).map(id => (i % 2 ? "应用" : "表盘") + id)).flat());
});

test("动态精选保持后台顺序，同名上新分频道预留补位，更多与横幅打开对应频道", async () => {
  const React = await import("react");
  const ctx = {deviceVendor:() => "xiaomi", marketBanners:[], facePager:{}, appPager:{}};
  const { Featured } = loadModule("../pages/MarketFeatured.tsx", {
    React, groups, featuredShelfEntries, useAppCtx:() => ctx, CaretRight:() => null,
    MarketFaceCard:() => null, FeaturedAppCard:() => null, EmptyState:() => null,
  });
  const watchface = Array.from("abcdefghij", id => sample(id));
  const app = Array.from("abcdefghij", id => sample(id));
  const shelves = [
    {section:"app",code:"recent",title:"应用首发",ids:["missing",..."bcdeafj"]},
    {section:"watchface",code:"recent",title:"新表盘",ids:["missing",..."ghijfa"]},
    {section:"app",code:"tool",title:"工具",ids:[..."afghi"]},
    {section:"watchface",code:"dynamic",title:"动态",ids:[..."fbcde"]},
  ];
  const calls = [];
  const draw = shelves => Featured({data:{watchface,app,home:{shelves}}, browse:(...args) => calls.push(args)});
  const [rail, sections] = draw(shelves).props.children;
  assert.deepEqual(Array.from(sections, s => s.key), ["app:recent","watchface:recent","app:tool","watchface:dynamic"]);
  const works = sections.map(s => s.props.children[1].props.children.map(card => card.props.face));
  assert.deepEqual(Array.from(works, rows => ids(rows).join("")), ["jbcde","aghij","afghi","fbcde"]);
  assert.ok(works[0].every(row => app.includes(row)));
  assert.ok(works[1].every(row => watchface.includes(row)));
  for (const s of sections) s.props.children[0].props.children[1].props.onClick();
  assert.deepEqual(calls, shelves.map(({section,code,title}) => [section,code,"quick",title]));
  for (const targetType of ["market_quick","market_category"]) {
    for (const targetId of ["app:recent","watchface:recent","recent"]) {
      rail.props.onOpen({}, {targetType,targetId});
      assert.deepEqual(calls.pop(), [targetId === "app:recent" ? "app" : "watchface", "recent",
        targetType === "market_quick" ? "quick" : "category"]);
    }
  }
  assert.equal(draw([]).props.children[1].length, 0);
});

test("北京时间正午和午夜进入下一轮，不随本机时区变化", () => {
  for (const time of ["2026-12-31T12:00:00+08:00","2027-01-01T00:00:00+08:00"]) {
    const boundary = Date.parse(time);
    assert.equal(halfDaySlot(boundary - 1000), halfDaySlot(boundary) - 1);
    assert.equal(halfDaySlot(boundary - 1), halfDaySlot(boundary) - 1);
    assert.equal(halfDaySlot(boundary + 43_199_999), halfDaySlot(boundary));
  }
});

function marketClock(start = "2026-12-31T11:59:59+08:00") {
  const h = hookHarness();
  let now = Date.parse(start);
  const timers = new Map(), listeners = new Map();
  const events = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name); },
  };
  const document = { ...events, hidden:false };
  const window = { ...events, clearTimeout:id => timers.delete(id),
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; } };
  const module = loadModule("./marketOrder.ts", { ...h.hooks, document, window, Date:{ now:() => now } });
  return { ...module, h, document, timers, listeners, start:now, now:() => now, advance:ms => { now += ms; } };
}

test("精选在半天内按时换栏，合并同时唤醒，重新进入会追上下一次切换", () => {
  const { h, document, timers, listeners, start, advance, useFeaturedRefreshKey } = marketClock();
  let at = (start + 500) / 1000;
  const render = (active = true) => h.render(() => useFeaturedRefreshKey(active, at));
  const first = render();
  let cleanup = h.effects[0]();
  assert.deepEqual([...timers.values()], [500]);
  advance(500);
  [...timers.keys()][0]();
  const second = render();
  assert.equal(second.slot, first.slot);
  assert.notEqual(second.refreshKey, first.refreshKey);
  listeners.get("focus")();
  assert.equal(render().refreshKey, second.refreshKey);
  assert.deepEqual([...timers.values()], [500]);
  cleanup();
  at += 100;
  render();
  cleanup = h.effects[0]();
  assert.deepEqual([...timers.values()], [500]);
  document.hidden = true;
  listeners.get("visibilitychange")();
  advance(100000);
  document.hidden = false;
  listeners.get("visibilitychange")();
  const third = render();
  assert.equal(third.slot, second.slot + 1);
  assert.notEqual(third.refreshKey, second.refreshKey);
  cleanup();
  at += 60;
  render(false);
  h.effects[0]();
  advance(61000);
  render();
  cleanup = h.effects[0]();
  const fourth = render();
  assert.notEqual(fourth.refreshKey, third.refreshKey);
  assert.equal(fourth.slot, third.slot);
  cleanup();
  at = null;
  render();
  cleanup = h.effects[0]();
  assert.equal(render().refreshKey, fourth.refreshKey);
  cleanup();
});

test("精选排期未更新时逐步退避到每分钟一次，隐藏暂停，重新激活从短间隔开始", () => {
  const { h, document, timers, listeners, start, advance, useFeaturedRefreshKey } = marketClock("2026-12-31T08:00:00+08:00");
  const render = (active = true) => h.render(() => useFeaturedRefreshKey(active, start / 1000)).refreshKey;
  let key = render();
  const cleanup = h.effects[0]();
  for (const delay of [3000, 10000, 30000, 60000, 60000]) {
    assert.notEqual(render(), key);
    key = render();
    assert.deepEqual([...timers.values()], [delay]);
    advance(delay);
    [...timers.keys()][0]();
  }
  document.hidden = true;
  listeners.get("visibilitychange")();
  key = render();
  advance(2000);
  listeners.get("online")();
  assert.equal(render(), key);
  assert.equal(timers.size, 0);
  document.hidden = false;
  listeners.get("visibilitychange")();
  assert.notEqual(render(), key);
  cleanup();
  key = render(false);
  h.effects[0]();
  assert.equal(timers.size + listeners.size, 0);
  render();
  const stop = h.effects[0]();
  assert.notEqual(render(), key);
  assert.deepEqual([...timers.values()], [3000]);
  stop();
  assert.equal(timers.size + listeners.size, 0);
});

for (const recovery of ["online", "focus", "visibilitychange", "timer", "clock"]) {
  test(`精选 08:00 ${recovery === "clock" ? "手机快两秒" : "断网后 " + recovery}，保留旧栏目直到换新并停止重试`, async () => {
    const { h, document, timers, listeners, start, now, advance, useFeaturedRefreshKey, useMarketOrder } =
      marketClock("2026-12-31T07:59:59+08:00");
    const at = (start + 1000) / 1000;
    const next = recovery === "clock" ? null : at + 3600;
    let calls = 0;
    const scope = createOrderScope({}, 1, async () => {
      calls++;
      if (calls === 2 && recovery !== "clock") return null;
      const old = now() - (recovery === "clock" ? 2000 : 0) < at * 1000;
      return { configRevision:1, orderRevision:calls, nextTransitionAt:old ? at : next,
        shelves:[{ title:old ? "旧栏目" : "新栏目" }] };
    });
    let transition, lastKey, stopClock, unsubscribe;
    const render = () => h.render(() => {
      const { refreshKey } = useFeaturedRefreshKey(true, transition);
      return { refreshKey, ...useMarketOrder(scope, { scene:"home_curation" }, "same", refreshKey) };
    });
    // 和集市页一样，仅在刷新键变化时订阅读取，按返回的排期更新时钟。
    async function read() {
      const { refreshKey, data } = render();
      assert.notEqual(refreshKey, lastKey);
      if (lastKey != null) assert.equal(data.shelves[0].title, "旧栏目");
      lastKey = refreshKey;
      unsubscribe?.();
      unsubscribe = h.effects[1]();
      await new Promise(resolve => setImmediate(resolve));
      const result = render().data;
      if (transition !== result.nextTransitionAt) {
        transition = result.nextTransitionAt;
        stopClock?.();
        render();
        stopClock = h.effects[0]();
      }
      return result.shelves[0].title;
    }
    assert.equal(await read(), "旧栏目");
    assert.deepEqual([...timers.values()], [1000]);
    advance(1000);
    [...timers.keys()][0]();
    assert.equal(await read(), "旧栏目");
    assert.equal(calls, 2);
    assert.deepEqual([...timers.values()], [3000]);
    if (recovery === "timer" || recovery === "clock") {
      advance(3000);
      [...timers.keys()][0]();
    } else {
      if (recovery === "visibilitychange") {
        document.hidden = true;
        listeners.get(recovery)();
      }
      advance(1500);
      document.hidden = false;
      listeners.get(recovery)();
    }
    assert.equal(await read(), "新栏目");
    assert.equal(calls, 3);
    assert.deepEqual([...timers.values()], [(next ?? at + 4 * 3600) * 1000 - now()]);
    advance(60000);
    for (const event of ["online", "focus", "visibilitychange"]) listeners.get(event)();
    assert.equal(render().refreshKey, lastKey);
    assert.equal(render().data.shelves[0].title, "新栏目");
    stopClock();
    unsubscribe();
    assert.equal(timers.size + listeners.size, 0);
  });
}

test("集市只在前台定时轮换，回到前台和重新聚焦立即追上，离开清理监听", () => {
  const { h, document, timers, listeners, advance, useHalfDaySlot } = marketClock();
  const first = h.render(useHalfDaySlot, false);
  h.effects[0]();
  assert.equal(listeners.size, 0);
  advance(43_200_000);
  h.render(useHalfDaySlot, true);
  const cleanup = h.effects[0]();
  assert.equal(h.render(useHalfDaySlot, true), first + 1);
  assert.deepEqual([...timers.values()], [1000]);
  advance(1000);
  [...timers.keys()][0]();
  assert.equal(h.render(useHalfDaySlot, true), first + 2);
  assert.deepEqual([...timers.values()], [43_200_000]);
  document.hidden = true;
  listeners.get("visibilitychange")();
  assert.equal(timers.size, 0);
  advance(43_200_000);
  document.hidden = false;
  listeners.get("visibilitychange")();
  assert.equal(h.render(useHalfDaySlot, true), first + 3);
  advance(43_200_000);
  listeners.get("focus")();
  assert.equal(h.render(useHalfDaySlot, true), first + 4);
  cleanup();
  assert.equal(timers.size + listeners.size, 0);
});

test("目录快照不变时只有精选和频道跨半天重取顺序，等待时沿用命中的内容", async () => {
  for (const scene of ["home_curation","feed","ranking","photo"]) {
    let calls = 0;
    const scope = createOrderScope({}, 1, async () => ({configRevision:1,orderRevision:++calls,ids:["item"+calls]}));
    const request = {scene};
    const h = hookHarness();
    const { useMarketOrder } = loadModule("./marketOrder.ts", h.hooks);
    const render = (slot, snapshot = "same") => h.render(() => useMarketOrder(scope, request, snapshot, slot));
    const settle = () => new Promise(resolve => setImmediate(resolve));
    assert.equal(render(10).loading, true);
    h.effects[0]();
    await settle();
    const first = render(10).data;
    assert.equal(first.orderRevision, 1);
    h.effects[0]();
    await settle();
    assert.equal(calls, 1);
    const rotates = scene === "home_curation" || scene === "feed";
    const pending = render(11);
    assert.equal(pending.loading, rotates);
    assert.equal(pending.data, first);
    h.effects[0]();
    await settle();
    assert.equal(calls, rotates ? 2 : 1);
    assert.equal(render(11).data.orderRevision, calls);
    assert.equal(scope.cache.size, calls);
    assert.equal(render(11, "changed").data, null);
  }
});

test("只发送目录内的已购与安装信息，未确认时保留本机记录，确认空清单后撤回", () => {
  const rows = [sample("1",{paidProductId:"y",appPackage:"pkg.z",installed:true}),
    sample("2",{paidProductId:"a",appPackage:"pkg.a"}), sample("3",{paidProductId:"a",appPackage:"pkg.a"})];
  const products = ["a","other","y","a"].map(product_id => ({product_id}));
  const live = ["pkg.z","pkg.a","other","pkg.a"].map(packageName => ({packageName}));
  assert.deepEqual(catalogueHints(rows, products, null), {ownedProductIds:["a","y"],installedPackages:["pkg.z"]});
  assert.deepEqual(catalogueHints(rows, products, []).installedPackages, []);
  assert.deepEqual(catalogueHints(rows, products, live).installedPackages, ["pkg.a","pkg.z"]);
  assert.equal(JSON.stringify(catalogueHints(rows, products, live)),
    JSON.stringify(catalogueHints(rows.toReversed(), products.toReversed(), live.toReversed())));
});

test("同范围合并在途读取，切换后只交付新结果，榜单按分区复用且不传购买和安装信息", async () => {
  const calls = [];
  const pending = Promise.withResolvers();
  const result = ids => ({ids, configRevision:1, orderRevision:"ok"});
  const scope = createOrderScope({vendor:"xiaomi"}, 1, request => {
    calls.push(request);
    return request.zone === "game" ? pending.promise : Promise.resolve(result(["new"]));
  });
  const first = {scene:"ranking",channel:"app",dim:0,zone:"game"};
  const second = {...first,zone:"tool"};
  const output = [];
  const cancel = subscribeOrder(scope, JSON.stringify(first), first, data => output.push(data));
  const same = scope.read(JSON.stringify(first), first);
  cancel();
  const fresh = await scope.read(JSON.stringify(second), second);
  pending.resolve(result(["old"]));
  await same;
  assert.deepEqual(output, []);
  assert.deepEqual(fresh.ids, ["new"]);
  assert.equal(await scope.read(JSON.stringify(second), second),fresh);
  assert.deepEqual(calls,[{vendor:"xiaomi",...first},{vendor:"xiaomi",...second}]);
  const changed = createOrderScope({}, 2, async () => result(["old"]));
  assert.equal(await changed.read("new",second),null);
  assert.equal(changed.cache.size,0);
});

test("从集市外打开相册，两页分别使用各页顺序，目录为空时仍请求已购模板排序", async () => {
  const { photoOrderRequest, sortedPhotos } = await import("./photoTemplates.ts");
  const source = readFileSync(new URL("../pages/PhotoCatalogPage.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {fileName:"PhotoCatalogPage.tsx", compilerOptions:{
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  }});
  let photos = [{id:"market:m", state:"editable"}, {id:"local:private", state:"editable"},
    {id:"paid:p",state:"owned",ownedPaid:{product_id:"p"}}, {id:"paid:hidden",state:"owned",ownedPaid:{}}];
  const ctx = {
    marketOrdering:{scope:{},ready:true,discovery:false,faceSnapshot:"catalog"},
    marketFaces:[{id:"m"},{id:"other",paidProductId:"p"}], marketScreen:[212,520], deviceVendor:()=>"xiaomi",
  };
  const exports = {};
  const done = new Error("stop before rendering");
  const requests = [];
  let items;
  const imports = {
    react:{useRef:()=>({}),useEffect:()=>{},useState:()=>[{}]},
    "../app/AppContext":{useAppCtx:()=>ctx},
    "../app/marketOrder":{useMarketOrder:(_scope, request, snapshot) => {
      requests.push([request,snapshot]);
      return {data:{homeKeys:["paid:p","market:m"],catalogKeys:["market:m","paid:p"]}};
    }},
    "../app/photoTemplates":{collectPhotos:()=>photos, photoOrderRequest, sortedPhotos:(...args)=>{
      items = sortedPhotos(...args);
      throw done;
    }},
  };
  runInNewContext(outputText,{ exports, require: key => imports[key] ?? {} });
  for (const home of [true,false]) {
    assert.throws(() => exports.PhotoCatalogPage({home}), error => error === done);
    assert.equal(items[0].id,home ? "paid:p" : "market:m");
    assert.equal(items.at(-1).id,"local:private");
  }
  const expected = [{scene:"photo",ownedKeys:["paid:hidden","paid:p"],editableKeys:["market:m"]},"catalog"];
  assert.deepEqual(requests,[expected,expected]);
  ctx.marketFaces = [];
  photos = photos.filter(x => !x.id.startsWith("market:"));
  assert.throws(() => exports.PhotoCatalogPage({home:false}), error => error === done);
  assert.deepEqual(requests.at(-1),[{scene:"photo",ownedKeys:["paid:hidden","paid:p"],editableKeys:[]},"catalog"]);
  photos = photos.filter(x => x.id.startsWith("local:"));
  assert.throws(() => exports.PhotoCatalogPage({home:false}), error => error === done);
  assert.deepEqual(requests.at(-1),[null,"catalog"]);
});

test("未连接且未选型号的小米表盘首屏和后续页开启预览，指定机型、已连接、其他品牌不传", async () => {
  for (const [patch, preview] of [[{},true], [{resourceModel:"band"},false], [{isDeviceConnected:true},false],
    [{selectedDevice:{id:"selected", name:"手环"}},false], [{deviceVendor:()=>"vivo"},false]]) {
    const calls = [];
    const state = catalogue({overrides: {
      resourceModel:"", resourceCode:null, selectedDevice:{id:"",name:""},
      invoke: async (_, args) => { calls.push(args); return {faces:[], nextOffset:3}; }, ...patch,
    }});
    await state.load();
    await state.source.load(3,"snapshot");
    assert.equal(calls.length,2);
    for (const args of calls) assert.equal(args.previewUnconnected,preview ? true : undefined);
  }
});

test("首次慢请求可显示占位，过期范围的响应不写入新列表和缓存", async () => {
  for (const apps of [false, true]) {
    const scope = { current: "watch" };
    const state = catalogue({ apps, overrides: { marketScopeRef: scope } });
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    state.request = () => { started.resolve(); return pending.promise; };
    const loading = state.load(true);
    await started.promise;
    assert.equal(state.loading, true);
    scope.current = "other";
    pending.resolve({ faces: [{ id: "stale" }], banners: [] });
    await loading;
    assert.equal(state.writes, 0);
    assert.equal(state.cache, undefined);
  }
});

test("相同设备和会员档位换号后，两类集市请求均使用新范围", () => {
  const keys = current => {
    const ctx = loadController(["marketAccount", "marketScope"], {
      paidAccount: { current }, paidBound: true, resourceBucket: "watch", memberTier: "basic",
    });
    return ctx.marketScope;
  };
  const before = keys("a"), after = keys("b");
  assert.notEqual(before, after);
});

test("连接高亮结束不会用首页缓存截断分页、清掉末页黄点或重置滚动", () => {
  const key = connectedId => loadController(["paidMarketKey"], {
    connectedId, isDeviceConnected: true, selectedDevice: { id: "A" }, connected: { current: {} },
    xiaomiDeviceCode: "model", resourceBucket: "A",
  }).paidMarketKey;
  const faces = Array.from({ length: 384 }, (_, i) => sample(String(i), { has_update: i === 383 }));
  const ctx = loadController(["syncMarketView"], {
    activeTab: "market", marketTabActiveRef: { current: true }, marketScope: "A", resourceBucket: "A",
    marketAppsLoading: false, marketAppsLoaded: true, marketAppsError: null, marketAppsCacheKey: { current: "A" },
    marketViewRequest: { current: { device: key("A"), tier: null } }, paidMarketKey: key(null),
    memberTier: null, marketError: null, marketFaces: faces, scrollTop: 3900,
    readMarketFacesCache: () => ({ faces: faces.slice(0, 192) }),
    setFaceSnapshot() {}, setMarketFaces(rows) { ctx.marketFaces = rows; ctx.scrollTop = 0; },
    setMarketBanners() {}, setMarketScreen() {}, setMarketNinePro() {}, setMarketDeviceCode() {}, setMarketLoaded() {},
    loadMarket() { assert.fail("高亮结束不应重载"); },
  });
  ctx.syncMarketView();
  assert.equal(ctx.marketFaces.length, 384);
  assert.equal(ctx.scrollTop, 3900);
  const updates = collectMarketUpdates({
    faces: ctx.marketFaces, apps: [], paid: [], plugins: [], connected: true, screen: null,
    device: { vivo: false, code: null, info: null }, installState: () => ({ compatible: true, blockedHere: false }),
    installed: () => true,
  });
  assert.deepEqual(updates.map(row => row.face.id), ["383"]);
});
