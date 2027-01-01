import { test } from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./controllerTestHarness.mjs";
import * as batch from "./paidBatch.ts";
import * as resources from "./firmwareResources.ts";
import { resourceProfile } from "./resourceProfile.ts";
import { afterBundleRoot } from "../plugin/types.ts";

const product = { name: "作品", product_id: "p" };
const variant = { variant_id: "v" };
function setup(invoke) {
  const steps = [], records = [], discarded = [];
  const connected = { current: { addr: "A" } };
  const { createPaidTransfer } = loadModule("./controllers/createPaidTransfer.ts", {
    ...batch, ...resources, resourceProfile, invoke, afterBundleRoot,
    grantRequirement: () => ({}), recordResource: (...args) => records.push(args),
    forgetInstalledResource() {}, writeLink() {}, linkKey() {},
    fetchInstalledPlugins: async () => { steps.push("plugins"); return []; },
    getPluginSyncState: () => ({ killSwitch: {} }),
    evaluateInstalledPluginsKillSwitch: () => ({ blockedPluginIds: [] }),
    completeTwoStageCompanionInstall: async () => { steps.push("companion"); return {}; },
  });
  const transfer = createPaidTransfer({
    connected, selectedDevice: { id: "A" }, connectedStateRef: { current: true },
    isActiveConnection: addr => connected.current.addr === addr,
    xiaomiDeviceInfo: { firmwareVersion: "1" }, xiaomiDeviceCode: "test",
    withStallGuard: p => p, discardPaidBatch: value => discarded.push(value?.batchId),
    requiredFlow: { async prepare() { steps.push("prepare"); return { localId: "local" }; } },
    runPhase4PreInstall: async ({ authorizedInstaller }) => authorizedInstaller.authorize(),
    finishQueuedBundleRoot: async (_, after) => { steps.push("finish"); await after?.(); },
  });
  return { ...transfer, connected, steps, records, discarded };
}

test("授权开始前和准备完成后都校验原设备", async () => {
  const pending = Promise.withResolvers();
  let requests = 0;
  const ctx = setup(() => { requests++; return pending.promise; });
  await assert.rejects(ctx.authorizePaidInstaller(product, "B", "plugin"), /先连接/);
  assert.equal(requests, 0);
  const result = ctx.authorizePaidInstaller(product, "A", "plugin");
  ctx.connected.current.addr = "B";
  pending.resolve({});
  await assert.rejects(result, /设备已切换/);
  assert.deepEqual(ctx.steps, []);
  assert.equal(requests, 1);
});

test("选款和传输使用相同批次，成功后登记一次", async () => {
  const ctx = setup(async (command, args) => {
    if (command === "paid_latest_file") return { files: [{ file_id: "f" }], batchId: 42 };
    assert.equal(command, "paid_install");
    assert.equal(args.batchId, 42);
    assert.deepEqual([...args.fileIds], ["f"]);
    return { installed: 1, lastId: "dial" };
  });
  const selection = await ctx.readPaidSelection(product, variant, "A");
  assert.equal(selection.picker.batch, selection.batch);
  await ctx.transferPaidResource(product, variant, "A", selection.selected, selection.batch, {}, null);
  assert.equal(ctx.records.length, 1);
  assert.deepEqual(ctx.discarded, []);
});

test("无效清单和切换设备都释放已申请的批次", async () => {
  for (const switched of [true, false]) {
    const ctx = setup(async () => {
      if (switched) ctx.connected.current.addr = "B";
      return { files: switched ? [{ file_id: "f" }] : [], batchId: 7 };
    });
    await assert.rejects(ctx.readPaidSelection(product, variant, "A"), switched ? /设备或账号/ : /清单/);
    assert.deepEqual(ctx.discarded, [7]);
  }
});

test("已取消或没有安装成功时不登记资源", async () => {
  for (const result of [{ cancelled: true, installed: 1 }, { installed: 0 }, null]) {
    const ctx = setup(async () => result);
    await ctx.transferPaidResource(product, variant, "A", null, undefined, {}, null);
    assert.equal(ctx.records.length, 0);
  }
});

test("读取插件、执行配套、等候队列、再启动捆绑后置项", async () => {
  const ctx = setup();
  const ext = { [afterBundleRoot]: () => ctx.steps.push("after") };
  await ctx.dispatchPaidCompanion(product, { ...variant, ext }, {}, "A", null);
  assert.deepEqual(ctx.steps, ["plugins", "companion", "finish", "after"]);
});
