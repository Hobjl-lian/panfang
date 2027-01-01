import { hookHarness, loadModule } from "./controllerTestHarness.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { supplementTitles, supplementFailure, supplementResult, supplementProgress } from "./paidSupplement.ts";
import { recordResource, readResourceRecords, completeSupplement, confirmSupplementByUser, paidSupplementRecord } from "./resourceRecords.ts";

test("补传只允许手表确认完成，迟到进度不能回退或覆盖终态", () => {
  assert.equal(Object.keys(supplementTitles).length, 9);
  for (const result of [undefined, {}, { confirmed: true, unconfirmed: true }, { unconfirmed: true }])
    assert.equal(supplementResult(result), "unconfirmed");
  assert.equal(supplementResult({ confirmed: true, unconfirmed: false }), "completed");
  for (const [msg, state] of [["已取消", "cancelled"], ["权益失效", "revoked"], ["断开", "reconnect"], ["请检查空间", "pending"]])
    assert.equal(supplementFailure(msg), state);
  const sending = supplementProgress({ stage: "checking", percent: 0 }, "sending", 67);
  assert.equal(sending.percent, 67);
  assert.deepEqual(supplementProgress(sending, "sending", 3), sending);
  const waiting = supplementProgress(sending, "waiting", 100);
  assert.equal(supplementProgress(waiting, "sending", 99), waiting);
  const completed = { ...waiting, stage: "completed" };
  assert.equal(supplementProgress(completed, "waiting", 99), completed);
});

test("同一作品不同设备、机型包和素材摘要不串回执，付费不能手动完成", () => {
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) };
  globalThis.window = new EventTarget();
  const asset = { assetId: "asset", fileName: "配套素材.bin", sha256Plain: "a".repeat(64), pluginId: "editor" };
  for (const device of ["A", "B"]) for (const slot of ["first", "second"]) {
    recordResource(device, { resource_kind: "watchface", variant_id: slot, ext: { paidSupplement: asset } },
      "product", "作品", slot);
  }
  const pending = paidSupplementRecord("A", "product", "first", asset);
  assert.equal(pending.stage, "supplement");
  assert.equal(pending.supplementFileName, asset.fileName);
  assert.equal(confirmSupplementByUser("A", pending, true), false);
  assert.equal(confirmSupplementByUser("A", { ...pending, paidSupplement: false }, true), false);
  assert.equal(completeSupplement("A", "product"), false);
  assert.equal(completeSupplement("A", "product", "first", asset.sha256Plain), false);
  assert.equal(completeSupplement("A", "product", "first", asset.sha256Plain, "other"), false);
  const match = ["A", "product", "first", asset.sha256Plain, asset.assetId];
  for (const i of match.keys()) {
    for (const invalid of [undefined, "", "  ", "other"]) {
      assert.equal(completeSupplement(...match.with(i, invalid)), false);
    }
  }
  assert.equal(paidSupplementRecord("A", "product", "first", asset).stage, "supplement");
  assert.equal(completeSupplement("A", "product", "first", asset.sha256Plain, asset.assetId), true);
  assert.equal(paidSupplementRecord("A", "product", "first", asset).stage, "installed");
  assert.equal(paidSupplementRecord("A", "product", "second", asset).stage, "supplement");
  assert(readResourceRecords("B").every(row => row.stage === "supplement"));
});

test("真实补传控制器只接受本轮进度，超时与重连不记成功，重试再次调用内核", async () => {
  const events = [];
  const asset = { assetId: "asset", sha256Plain: "ab".repeat(32), pluginId: "helper" };
  const row = { id: "work", variantId: "slot", name: "作品", supplementAssetId: asset.assetId,
    pluginId: asset.pluginId, supplementAssetDigest: asset.sha256Plain, paidSupplement: true };
  const harness = hookHarness();
  const calls = [], completed = [];
  let progress;
  const { usePaidSupplement } = loadModule("./controllers/usePaidSupplement.ts", {
    ...harness.hooks, crypto: globalThis.crypto, supplementProgress, supplementFailure, supplementResult,
    paidSupplementRecord: () => row,
    completeSupplement: (...args) => { completed.push(args); return true; },
    listen: async (event, callback) => { events.push(event); progress = callback; return () => { progress = null; }; },
    invoke: async (command, { taskId, selection }) => {
      assert.equal(command, "paid_supplement_transfer");
      assert.equal(selection.variantId, row.variantId);
      calls.push(taskId);
      progress({ payload: { taskId: "old", stage: "waiting", percent: 100 } });
      assert.equal(render().view.stage, "checking");
      progress({ payload: { taskId, stage: "sending", percent: 42 } });
      assert.equal(render().view.percent, 42);
      return { confirmed: calls.length === 2, unconfirmed: calls.length !== 2 };
    },
  });
  const render = () => harness.render(() => usePaidSupplement("device", () => true));
  assert.equal(await render().transfer(row, true), false);
  assert.equal(render().view.stage, "reconnect");
  assert.equal(await render().transfer(row), false);
  assert.equal(render().view.stage, "unconfirmed");
  assert.equal(completed.length, 0);
  assert.equal(await render().transfer(row), true);
  assert.equal(render().view.stage, "completed");
  assert.equal(progress, null);
  assert.equal(new Set(calls).size, 2);
  assert.deepEqual(events, ["paid-supplement-progress", "paid-supplement-progress"]);
  assert.deepEqual(completed, [["device", "work", "slot", asset.sha256Plain, asset.assetId]]);
});

test("手表回执晚到且本机素材已更换时，不能报告完成", async () => {
  const harness = hookHarness();
  const row = { id: "work", variantId: "slot", supplementAssetId: "old", pluginId: "helper",
    supplementAssetDigest: "ab".repeat(32), paidSupplement: true };
  const { usePaidSupplement } = loadModule("./controllers/usePaidSupplement.ts", {
    ...harness.hooks, crypto: globalThis.crypto, supplementProgress, supplementFailure, supplementResult,
    paidSupplementRecord: () => row, completeSupplement: () => false, listen: undefined,
    invoke: async () => ({ confirmed: true, unconfirmed: false }),
  });
  const render = () => harness.render(() => usePaidSupplement("device", () => true));
  assert.equal(await render().transfer(row), false);
  assert.equal(render().view.stage, "pending");
  assert.match(render().view.hint, /记录未更新/);
});
