import assert from "node:assert/strict";
import { test } from "node:test";
import { loadController } from "./controllerTestHarness.mjs";
import { rebootNotice } from "./installIssues.ts";
import { extractRuntimeMinRequirement } from "./resourceRequirements.ts";
import { matchesResourceCode } from "./firmwareResources.ts";

const noop = () => {};

async function install(rebootAt) {
  const sent = [];
  let guide;
  const ctx = loadController(["installMarketTrial", "showDeviceGuide"], {
    extractRuntimeMinRequirement, runtimeScope: {}, validRuntimeScope: () => true, invoke: noop, matchesResourceCode, installBusyRef: { current: false }, findOwnedPaidForMarketFace: () => false,
    paidProductsRef: { current: [] }, isResourcePack: () => false, moduleName: name => name,
    xiaomiDeviceInfo: { firmwareVersion: "1" }, xiaomiDeviceCode: "code", isActiveConnection: () => true,
    deviceVendor: () => "xiaomi", missingRequirement: () => false, trialProgressLabel: { current: "" },
    setProgressPhase: noop, setInstallProgress: noop, resetInstallEta: noop, installBeat: { current: 0 },
    historyDeviceFilters: noop, marketScreen: null, checkRuntime: noop, watchResourceQueue: noop,
    enqueueCanopusModuleInstall(request) {
      sent.push(request.trialFile.moduleId);
      return { ok: true };
    },
    async waitForPluginQueueTask(enqueue) {
      return { result: await enqueue(), terminal: { ok: true, rebootRequired: sent.length === rebootAt } };
    },
    async runInstallTask(task) { await task.run(); task.onSuccess(); },
    recordResource: noop, selectedDevice: { id: "A" }, isMarketQuickApp: () => false,
    isFirmwareBound: () => true, pagedAppsKey: { current: null }, loadMarketApps: noop,
    refreshPaidInstalls: noop, paidBound: false, resourceProfile: noop, rebootNotice,
    setInstalledNativeGuide(value) { guide = value; },
  });
  await ctx.installMarketTrial({
    face: { name: "合集" }, addr: "A",
    manifest: { brand: "xiaomi", packageKind: "canopus_module", deviceCode: "code", firmwareVersion: "1" },
  }, [{ moduleId: "first" }, { moduleId: "second" }], true);
  return { sent, guide };
}

test("试用模块中途要求重启，暂停后续发送并说明已装数量和继续方式", async () => {
  const { sent, guide } = await install(1);
  assert.deepEqual(sent, ["first"]);
  assert.match(guide.status, /1\/2.*重启/);
  assert.match(guide.steps[0].desc, /Run/);
  assert.match(guide.steps[1].desc, /试用版.*剩余 1 个模块/);
});

test("选中的试用模块全部完成时保留原有引导，最后一个要求重启也不提示漏装", async () => {
  for (const rebootAt of [0, 2]) {
    const { sent, guide } = await install(rebootAt);
    assert.deepEqual(sent, ["first", "second"]);
    assert.equal(guide.status, rebootAt ? rebootNotice : "模块已安装");
    assert.equal(guide.steps.length, 1);
  }
});
