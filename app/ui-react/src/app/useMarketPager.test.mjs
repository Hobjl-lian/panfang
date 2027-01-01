import { marketCacheBucketKey } from "./marketCache.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { marketPageDemand, marketReadGuard, rankPages, readMarketScreen, refreshMarketPages, replaceSupplement, syncMarketTier } from "./useMarketPager.ts";

test("会员档位晚到时同时重建隐藏栏目的续页，旧首页或回到原档位的迟到结果无效", async () => {
  const tier = { current: null }, scope = { current: "watch:guest" };
  const face = { current: 0 }, app = { current: 0 };
  const oldFace = marketReadGuard(scope, scope.current, face);
  const oldApp = marketReadGuard(scope, scope.current, app);
  const calls = [];
  const requests = [];
  function reload(kind, sequence) {
    return silent => {
      assert.equal(silent, true);
      calls.push([kind, tier.current]);
      const fresh = marketReadGuard(scope, scope.current, sequence);
      const {source, visible} = catalogue(513);
      requests.push(refreshMarketPages(source, 513, false, fresh).then(() => {
        assert.equal(visible[192].id, 193);
      }));
    };
  }
  const change = next => syncMarketTier(tier, next, reload("faces", face), reload("apps", app));
  change(null);
  assert.deepEqual(calls, []);
  scope.current = "watch:top";
  assert.equal(oldApp(), false);
  change("top");
  change("top");
  await Promise.all(requests);
  assert.deepEqual(calls, [["faces","top"],["apps","top"]]);
  scope.current = "watch:guest";
  change(null);
  await Promise.all(requests);
  assert.equal(oldApp(), false);
  assert.equal(oldFace(), false);
  assert.deepEqual(calls.slice(2), [["faces",null],["apps",null]]);
});

function catalogue(count) {
  const calls = [];
  const visible = [{id: "previous"}];
  const source = {
    load: async (offset, snapshot) => {
      assert.equal(snapshot, offset === 0 ? "" : "next");
      calls.push(offset);
      assert.equal(visible[0].id, "previous");
      const end = Math.min(count, offset === 0 ? 192 : offset + 512);
      return {
        offset, snapshot:"next", nextOffset: end < count ? end : null,
        faces: Array.from({length: end - offset}, (_, i) => ({id: offset + i + 1})),
      };
    },
    reset: (page, batches) => {
      visible.splice(0, visible.length, ...page.faces);
      for (const batch of batches) visible.push(...batch);
    },
    append: () => assert.fail("回访必须一次性替换目录"),
  };
  return {calls, visible, source};
}

test("完整浏览后重新进入集市，新作品在 193 件以后的页面也能出现，按原分页顺序排列", async () => {
  for (const count of [513, 704]) {
    const {calls, visible, source} = catalogue(count + 1);
    const last = await refreshMarketPages(source, count, false, () => true);
    assert.equal(last.nextOffset, null);
    assert.deepEqual(calls, count === 513 ? [0, 192] : [0, 192, 704]);
    assert.equal(visible.length, count + 1);
    assert.equal(visible.at(-1).id, count + 1);
    const ranked = rankPages(visible, rows => [...rows].reverse());
    assert.deepEqual([ranked[0].id, ranked[191].id, ranked[192].id], [192, 1, Math.min(704,count+1)]);
  }
});

test("只浏览部分目录时回访不额外拉取下一页，仍可继续翻页", async () => {
  const {calls, visible, source} = catalogue(1000);
  const last = await refreshMarketPages(source, 704, true, () => true);
  assert.deepEqual(calls, [0, 192]);
  assert.equal(visible.length, 704);
  assert.equal(last.nextOffset, 704);
  assert.equal(last.snapshot, "next");
});

test("刷新中途失败、切换设备或会员后收到旧结果，保留已有目录", async () => {
  const {visible, source} = catalogue(514);
  const delayed = Promise.withResolvers();
  let current = true;
  const inFlight = refreshMarketPages({
    ...source, load: (offset, snapshot) => offset === 0 ? source.load(offset,snapshot) : delayed.promise,
  }, 513, false, () => current);
  await Promise.resolve();
  current = false;
  delayed.resolve(await source.load(192, "next"));
  assert.equal(await inFlight, undefined);
  await assert.rejects(refreshMarketPages({
    ...source, load: async (offset, snapshot) => {
      if (offset === 192) throw new Error("offline");
      return source.load(offset, snapshot);
    },
  }, 513, false, () => true), /offline/);
  assert.deepEqual(visible, [{id:"previous"}]);
});

test("翻页先拿到新目录时，早先发出的回访请求不会把列表缩回第一页", async () => {
  const {visible, source} = catalogue(1000);
  const delayed = Promise.withResolvers();
  let current = true;
  const revisit = refreshMarketPages({ ...source, load: () => delayed.promise }, 192, true, () => current);
  const first = await source.load(0, "");
  const next = await replaceSupplement(first, 192, source, () => true);
  assert.equal(next.nextOffset, 704);
  current = false;
  delayed.resolve(first);
  assert.equal(await revisit, undefined);
  assert.equal(visible.length, 704);
});

test("表盘与应用共享同一屏幕读取，重连、换设备和失败重试独立查询", async () => {
  const reads = new Map();
  const args = { model: "model", addr: "A", device: "name" };
  let calls = 0;
  const load = async () => { calls++; return [212, 520]; };
  const face = readMarketScreen(reads, "A", 1, args, load);
  const app = readMarketScreen(reads, "A", 1, {...args}, load);
  assert.equal(face, app);
  assert.equal(calls, 1);
  const reconnect = readMarketScreen(reads, "A", 2, args, load);
  const other = readMarketScreen(reads, "B", 1, {...args, addr:"B"}, load);
  const changed = readMarketScreen(reads, "A", 1, {...args, model:"updated"}, load);
  assert.equal(calls, 4);
  await Promise.all([face, app, reconnect, other, changed]);
  assert.equal(reads.size, 0);
  await assert.rejects(readMarketScreen(reads, "A", 1, args, async () => { throw new Error("offline"); }));
  assert.equal(reads.size, 0);
  assert.deepEqual(await readMarketScreen(reads, "A", 1, args, load), [212, 520]);
  assert.equal(calls, 5);
});

test("补页遇到新目录先补到原位置，再一次替换；中途离开或再次换版不混入旧列表", async () => {
  const first = { offset: 0, snapshot: "new", faces: [{id: 1}, {id: 2}], nextOffset: 2 };
  let visible = [9, 8, 7, 6];
  const source = {
    reset: (page, batches) => { visible = page.faces.concat(...batches).map(row => row.id); },
    append: () => assert.fail("换版必须一次性替换目录"),
    load: async (offset, snapshot) => {
      assert.deepEqual(visible, [9, 8, 7, 6]);
      assert.equal(snapshot, "new");
      return { offset, snapshot, faces: [{id: offset + 1}, {id: offset + 2}], nextOffset: offset + 2 };
    },
  };
  await assert.rejects(replaceSupplement(first, 4, { ...source, load: async () => first }, () => true));
  let active = true;
  await replaceSupplement(first, 4, { ...source, load: async () => { active = false; return first; } }, () => active);
  assert.deepEqual(visible, [9, 8, 7, 6]);
  const last = await replaceSupplement(first, 4, source, () => true);
  assert.deepEqual(visible, [1, 2, 3, 4, 5, 6]);
  assert.equal(last.nextOffset, 6);
  await replaceSupplement({ ...first, nextOffset: null }, 6, source, () => true);
  assert.deepEqual(visible, [1, 2]);
});

test("首页仅在已连接时后台补齐两个目录，离开首页即停止", () => {
  for (const kind of ["faces", "apps"]) {
    assert.equal(marketPageDemand("main", "home", kind, false, true), "supplement");
    assert.equal(marketPageDemand("main", "home", kind, false, false), null);
    assert.equal(marketPageDemand("market_detail", "home", kind, false, true), null);
  }
});

test("已购和设备页补齐两个目录，相册只补表盘", () => {
  for (const kind of ["faces", "apps"]) {
    assert.equal(marketPageDemand("paid_dials", "home", kind, false), "supplement");
    assert.equal(marketPageDemand("main", "manage", kind, false), "supplement");
  }
  assert.equal(marketPageDemand("photo_home", "home", "faces", false), "supplement");
  assert.equal(marketPageDemand("photo_templates", "home", "faces", false), "supplement");
  assert.equal(marketPageDemand("photo_templates", "home", "apps", false), null);
});

test("离开页面后不因底层标签仍选中而续页，集市仍按搜索和滚动需要加载", () => {
  for (const kind of ["faces", "apps"]) {
    assert.equal(marketPageDemand("main", "home", kind, true), null);
    assert.equal(marketPageDemand("device_detail", "manage", kind, true), null);
    assert.equal(marketPageDemand("market_detail", "market", kind, true), null);
    assert.equal(marketPageDemand("main", "market", kind, false), null);
    assert.equal(marketPageDemand("main", "market", kind, true), "browse");
  }
});

test("补全 513 件作品时不改变集市前 192 件的次序，能找到第 193 件", () => {
  const rows = Array.from({length: 513}, (_, i) => ({ id: i + 1, cataloguePage: i < 192 ? 0 : 192 }));
  const rank = items => [...items].reverse();
  const before = rankPages(rows.slice(0, 192), rank);
  const after = rankPages(rows, rank);
  assert.deepEqual(after.slice(0, 192), before);
  assert.deepEqual(rankPages(rows, items => items.filter(item => item.id === 193)), [rows[192]]);
});

test("同一块表补齐实际机型后，未报固件时也拒绝旧版列表的迟到结果", () => {
  for (const [series, actual] of [["xmws5", "xmws541"], ["xmb11", "xmb11nfc"], ["xmws4", "xmws441"]]) {
    const key = deviceCode => marketCacheBucketKey({vendor: "xiaomi", deviceId: "same", model: series, deviceCode});
    const scope = {current: key(series)};
    const pending = marketReadGuard(scope, scope.current, {current: 0});
    assert.equal(pending(), true);
    scope.current = key(actual);
    assert.equal(pending(), false);
  }
});

test("集市二级页继续读取完整目录，修订变化时禁止拼接不同版本", async () => {
  for (const step of ["market_categories","market_quick","market_category","market_ranking","market_updates"]) {
    for (const kind of ["faces","apps"]) assert.equal(marketPageDemand(step,"market",kind,false),"browse");
  }
  const first={snapshot:"s",configRevision:2,nextOffset:1,faces:[{id:"first"}]};
  let reset=false;
  await assert.rejects(replaceSupplement(first,1,{
    load:async()=>({snapshot:"s",configRevision:3,offset:1,faces:[{id:"other"}]}),
    reset:()=>{reset=true;},
  },()=>true),/Catalogue changed/);
  assert.equal(reset,false);
});
