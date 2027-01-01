import assert from "node:assert/strict";
import { test } from "node:test";
import { loadController, loadModule } from "./controllerTestHarness.mjs";
import { marketReadGuard, readMarketScreen } from "./useMarketPager.ts";
import { catalogueRequest } from "./catalogueRequest.ts";

const ref = current => ({ current });
const noop = () => {};
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const requests = [], screens = [], writes = [], cache = [];
  const { createMarketLoaders } = loadModule("./controllers/createMarketLoaders.ts", {
    marketReadGuard, readMarketScreen, catalogueRequest, startPerf: () => noop,
    writeMarketFacesCache: (_, data) => cache.push(data.faces[0].id),
    writeMarketAppsCache: (_, data) => cache.push(data.apps[0].id),
    invoke(command, args) {
      if (command === "paid_device_screen") {
        screens.push(args);
        return Promise.resolve({ screen: [432, 514] });
      }
      const pending = Promise.withResolvers();
      requests.push({ args, ...pending });
      return pending.promise;
    },
  });
  const pager = { start: noop, fail: () => assert.fail() };
  const shared = {
    connected: ref({ addr: "watch" }), selectedDevice: {}, isDeviceConnected: true, memberTier: "basic",
    connectToken: ref(1), marketScopeRef: ref(""), marketScreenReads: ref(new Map()),
    marketListRequest: ref(0), marketAppsRequest: ref(0), marketAppsCacheKey: ref(""),
    marketAppsPendingKey: ref(""), marketInflightKeyRef: ref(null), pagedFacesKey: ref(null),
    pagedAppsKey: ref(null), facePager: pager, appPager: pager,
    setMarketFaces: rows => writes.push("dial:" + rows[0].id), setMarketApps: rows => writes.push("app:" + rows[0].id),
  };
  for (const name of ["MarketLoading", "MarketLoaded", "MarketBanners", "MarketError", "MarketDetail", "MarketScreen",
    "FaceSnapshot", "AppSnapshot", "MarketDeviceCode", "MarketNinePro", "MarketAppsLoaded", "MarketAppsLoading",
    "MarketAppsError", "AppCatalogue"]) shared["set" + name] = noop;

  function render(account, model = "A", firmware = "1", brand = "xiaomi") {
    const resourceBucket = [model, firmware, brand].join("/");
    const { marketScope } = loadController(["marketAccount", "marketScope"], {
      paidAccount: ref(account), memberTier: shared.memberTier, resourceBucket,
    });
    shared.marketScopeRef.current = marketScope;
    const loaders = createMarketLoaders({
      ...shared, resourceBucket, marketScope, resourceModel: model, resourceFirmware: firmware,
      getMarketBucket: () => bucket, deviceVendor: () => vendor,
    });
    const bucket = resourceBucket;
    const vendor = brand;
    return loaders;
  }
  return { render, requests, screens, writes, cache, shared };
}

test("表盘与应用共用在途屏幕读取，各自独立接收结果，保留同屏品牌", async () => {
  const { render, requests, screens, writes, shared } = setup();
  const loaders = render("account", "A", "1", "vivo");
  const both = Promise.all([loaders.refreshMarketUpdatesBg(), loaders.loadMarketApps()]);
  await flush();
  assert.equal(screens.length, 1);
  assert.equal(shared.marketListRequest.current, 1);
  assert.equal(shared.marketAppsRequest.current, 1);
  for (const { args, resolve } of requests) {
    assert.equal(args.vendor, "vivo");
    assert.equal(args.w, 432);
    resolve({ faces: [{ id: args.restype || "face" }] });
  }
  await both;
  assert.deepEqual(writes.sort(), ["app:quickapp", "dial:face"]);
});

for (const [name, next] of [
  ["同档换号", ["other"]], ["换型号", ["account", "B"]], ["换固件", ["account", "A", "2"]],
]) test(name + "后旧表盘和应用响应都不写列表或缓存", async () => {
  const { render, requests, writes, cache } = setup();
  const old = render("account");
  const before = Promise.all([old.loadMarket(), old.loadMarketApps()]);
  await flush();
  const current = render(...next);
  const after = Promise.all([current.loadMarket(), current.loadMarketApps()]);
  await flush();
  assert.equal(requests.length, 4);
  for (const req of requests.slice(2)) req.resolve({ faces: [{ id: "new" }] });
  await after;
  for (const req of requests.slice(0, 2)) req.resolve({ faces: [{ id: "old" }] });
  await before;
  assert.deepEqual(writes.sort(), ["app:new", "dial:new"]);
  assert.deepEqual(cache, ["new", "new"]);
});
