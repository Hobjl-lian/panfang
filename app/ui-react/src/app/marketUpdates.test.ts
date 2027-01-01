import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarketFace, ResourceKind } from "../tauri";
import type { InstalledPluginInfo, MarketPluginSummary } from "../plugin/types";
import type { PaidProduct, PaidVariant } from "./types";
import { collectMarketUpdates, marketUpdateStatus, quickAppUpdates, quickAppsAfterInstall, updateCheck, updateDialIds } from "./marketUpdates.ts";
import { matchesBlockedModel, paidQuickAppStatus, resolvePaidResources, selectFirmwareVariant } from "./firmwareResources.ts";

const screen: [number, number] = [192, 490];
const device = { vivo: false, code: "xmb10", info: null };
const face = (id: string, restype: ResourceKind = "watchface"): MarketFace => ({
  id, name: "同名作品", variantId: id + "-v", tags: [], screen, coverUrl: "", kind: "free",
  restype, installed: true, has_update: true,
});
function owned(id: string, kind: ResourceKind = "watchface") {
  const v: PaidVariant = {
    variant_id: id + "-v", name: "设备包", device_models: [], screen, installed: true, has_update: true,
    latest_version: "2", installed_version: "1", kind, package_name: kind === "quickapp" ? id : undefined,
  };
  const p: PaidProduct = { product_id: id, name: "同名作品", variants: [v], kind };
  return { p, v, hasUpdate: true };
}
function plugin(id: string, supportedModels: string[] = []) {
  return {
    item: { id, supportedModels, version: "2" } as MarketPluginSummary,
    local: { pluginId: id, blocked: false, version: "1" } as InstalledPluginInfo,
    newer: true,
  };
}
type Input = Parameters<typeof collectMarketUpdates>[0];
function collect(patch: Partial<Input>) {
  return collectMarketUpdates({
    faces: [], apps: [], paid: [], plugins: [], connected: true, screen, device,
    installState: f => ({
      compatible: f.screen[0] === screen[0], blockedHere: matchesBlockedModel(f.blockModels, device.code),
    }),
    installed: () => true, ...patch,
  });
}

test("免费条目按作品去重，付费仅认已购 ID，保留未上架、同名不同授权和正确设备的详情", () => {
  const free = face("a");
  const listed = { ...face("market-a"), kind: "paid" as const, paidProductId: "a", variantId: "a-v" };
  const a = owned("a");
  const rows = collect({
    faces: [free, free, { ...face("old"), has_update: false }, { ...listed, variantId: "other" }, listed,
      { ...listed, paidProductId: "not-owned" }, { ...listed, paidProductId: undefined }],
    paid: [a, a, owned("unlisted")],
  });
  assert.deepEqual(rows.map(r => r.key), ["free:a", "paid:a", "paid:unlisted"]);
  assert.equal(rows[1].kind === "paid" && rows[1].face, listed);
  assert.equal(rows[2].kind === "paid" && rows[2].face.paidProductId, "unlisted");
  assert.equal(collect({ faces: [listed], paid: [{ ...a, hasUpdate: false }] }).length, 0);
});

test("免费、已购快应用、原生应用、模块、资源包各一条，设备页只索引快应用", () => {
  const kinds = ["quickapp", "native_bin", "canopus_module", "resource_pack"] as const;
  const apps = kinds.map(k => ({ ...face(k, k), appPackage: k }));
  const paid = kinds.map(k => owned("p-" + k, k));
  const rows = collect({ apps, paid });
  assert.equal(rows.length, 8);
  assert.deepEqual([...quickAppUpdates(rows).keys()], ["quickapp", "p-quickapp"]);
  assert.deepEqual(collect({ apps, paid, device: { ...device, vivo: true } }).map(r => r.key),
    ["free:quickapp", "paid:p-quickapp"]);
  assert.deepEqual(collect({ apps, paid, installed: () => false }), []);
});

test("已购与集市关联时屏蔽规则优先，选中维护包或未适配时不退回其他包", () => {
  const locked = owned("locked");
  const paused = owned("paused");
  paused.v.maintenance = true;
  const faces = [
    { ...face("bad-screen"), screen: [1, 1] as [number, number] },
    { ...face("block"), blockModels: device.code },
    { ...face("paused"), maintenance: true },
    { ...face("paid"), paidProductId: "locked", variantId: "locked-v", blockModels: device.code },
  ];
  const paid = [locked, paused, { ...owned("firmware"), firmwareReason: "固件不符" }, { ...owned("missing"), v: null }];
  assert.deepEqual(collect({ faces, paid }), []);
  assert.deepEqual(collect({ faces: [face("old-device")], paid: [owned("other")], connected: false }), []);
});

test("已购补回仅限机型允许的作品，兼容旧服务端和从未上架的作品", () => {
  const a = owned("blocked");
  const b = owned("nine");
  const other = owned("other");
  a.p.blockModels = "xmrw5, xmb10";
  b.p.block9Pro = true;
  other.p.blockModels = "xmrw5";
  const paid = [a, b, other, owned("legacy")];
  assert.deepEqual(collect({ paid }).map(row => row.key), ["paid:nine", "paid:other", "paid:legacy"]);
  assert.deepEqual(collect({ paid, installState: f => ({ compatible: true, blockedHere: !!f.block9Pro }) })
    .map(row => row.key), ["paid:blocked", "paid:other", "paid:legacy"]);
});

test("普通表盘按手表清单核对，未读到清单或没有编号时保留历史判断", () => {
  const free = { ...face("free"), watchfaceId: " A " };
  const { p, v } = owned("paid");
  const records = [{ product_id: "paid", variant_id: v.variant_id, dials: ["B"], version: "1", at: 0, sha: "" }];
  const paid = [{ p, v, hasUpdate: true }];
  const keys = (live: Set<string> | null) => collect({
    faces: [free, face("legacy")], paid,
    installed: (f, product, variant) => updateDialIds(f, product, variant, records, live)?.length !== 0,
  }).map(r => r.key);
  assert.deepEqual(keys(null), ["free:free", "free:legacy", "paid:paid"]);
  assert.deepEqual(keys(new Set()), ["free:legacy"]);
  assert.deepEqual(keys(new Set(["B"])), ["free:legacy", "paid:paid"]);
  assert.deepEqual(keys(new Set(["A"])), ["free:free", "free:legacy"]);
  assert.equal(updateDialIds(face("paid"), p, { ...v, variant_id: "other" }, records, new Set()), null);
});

test("多包只标记手表上仍存在且需要更新的包，其他包不能代替已删除的包", () => {
  const { p, v } = owned("paid");
  const f = { ...face("paid"), watchfaceId: "A" };
  v.packages = [
    { file_id: "1", watchface_id: "A", needs_update: false },
    { file_id: "2", watchface_id: "B", needs_update: true },
    { file_id: "3", watchface_id: "C", needs_update: true },
  ];
  const ids = (live: string[]) => updateDialIds(f, p, v, [], new Set(live));
  assert.deepEqual(ids(["A"]), []);
  assert.deepEqual(ids(["A", "B"]), ["B"]);
  assert.deepEqual(ids(["B", "C"]), ["B", "C"]);
  v.packages[1].watchface_id = null;
  assert.equal(ids(["A"]), null);
});

test("冷启动拿到实装版本后两款已购快应用亮起，更新一款至重新校准期间始终保留另一款", () => {
  const products = ["a", "b"].map(id => owned(id, "quickapp").p);
  const read = (live: { packageName: string; versionCode?: number }[]) => {
    const resolved = resolvePaidResources(products, true, p => ({
      variant: paidQuickAppStatus(p.variants[0], 2, live.find(app => app.packageName === p.product_id)),
    }));
    return [...quickAppUpdates(collect({ paid: resolved.rows })).keys()];
  };
  const first = products.map(p => ({ packageName: p.product_id, name: p.name, versionCode: 1 }));
  assert.deepEqual(read([]), []);
  assert.deepEqual(read(first), ["a", "b"]);
  products[0].variants[0].has_update = false;
  const optimistic = quickAppsAfterInstall(first, "a", "A", 2, "2");
  assert.equal(optimistic[1], first[1]);
  assert.deepEqual(read(optimistic), ["b"]);
  assert.deepEqual(read([{ packageName: "a", versionCode: 2 }, first[1]]), ["b"]);
});

test("更新页优先展示可用结果，断连可去连接，各项检查全部完成后才能报最新", () => {
  assert.equal(marketUpdateStatus(1, false, ["failed"]), "list-offline");
  assert.equal(marketUpdateStatus(1, true, ["checking", "failed"]), "list");
  assert.equal(marketUpdateStatus(0, false, ["ready"]), "offline");
  assert.equal(marketUpdateStatus(0, true, ["ready", "checking"]), "checking");
  assert.equal(marketUpdateStatus(0, true, ["failed", "checking"]), "failed");
  assert.equal(marketUpdateStatus(0, true, ["ready", "ready"]), "latest");
  assert.equal(updateCheck(false, false, false), "checking");
  assert.equal(updateCheck(false, true, true), "failed");
  assert.equal(updateCheck(true, true, true), "checking");
  assert.equal(updateCheck(false, false, true), "ready");
});

test("固件不符和同作品其他固件的更新标记不参与计数", () => {
  const wrong = { ...face("native", "native_bin"), deviceCode: "xmb10", firmware_version: "1.0" };
  const other = { ...wrong, variantId: "new", has_update: false };
  const paid = owned("p", "native_bin");
  const resolved = resolvePaidResources([paid.p], true, p => selectFirmwareVariant(p, p.variants, null, true, "xiaomi"));
  assert.deepEqual(collect({
    apps: [wrong, other], paid: resolved.rows,
    installState: () => ({ compatible: true, blockedHere: false, marketFirmware: { variant: other } }),
  }), []);
  assert.deepEqual(collect({
    apps: [wrong], installState: () => ({ compatible: true, blockedHere: false, firmwareReason: "固件不符" }),
  }), []);
});

test("只收录本机已安装、可升级、机型匹配且没有安全停用的插件", () => {
  const allowed = plugin("ok", [device.code]);
  const blocked = plugin("blocked");
  blocked.local.blocked = true;
  const rows = collect({ plugins: [
    allowed, allowed, blocked, { ...plugin("sync"), blocked: true }, { ...plugin("new"), local: undefined },
    { ...plugin("latest"), newer: false }, plugin("other", ["other-model"]),
  ] });
  assert.deepEqual(rows.map(row => row.key), ["plugin:ok"]);
  assert.deepEqual(collect({ device: { ...device, vivo: true }, plugins: [allowed, plugin("common")] })
    .map(row => row.key), ["plugin:common"]);
});

test("完成、部分完成、全部完成逐次重算，入口和黄点直接使用清单长度", () => {
  const free = face("free");
  const paid = owned("paid");
  const item = plugin("plugin");
  const read = () => collect({ faces: [free], paid: [paid], plugins: [item] }).length;
  assert.equal(read(), 3);
  free.has_update = false;
  assert.equal(read(), 2);
  paid.hasUpdate = false;
  assert.equal(read(), 1);
  item.newer = false;
  assert.equal(read(), 0);
});
