import assert from "node:assert/strict";
import { test } from "node:test";
import { loadController } from "./controllerTestHarness.mjs";

const ref = current => ({ current });
const noop = () => {};

test("安装错误点绑定会加载绑定方式，返回栈保留来源页", () => {
  const history = ["main/manage"];
  const steps = [];
  const ctx = loadController(["goPaidBindPage", "installRecovery"], {
    currentRoute: () => history.at(-1),
    installSheetPhase: "error", installErrorText: "请先绑定爱发电账号",
    MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN: "unknown", missingPurchase: "missing",
    installSource: "paid", paidTarget: ref(null), resourceKind: noop,
    installKindRef: ref("dial"), fileIssue: null, unknownInstall: "unknown",
    isQuickAppLimit: false, installNeedsDiagnosis: false, afterBindRef: ref("video"),
    closeInstallSheet: () => steps.push("close"), setPaidError: noop,
    loadPaidMode: () => steps.push("load"), pushRoute: route => history.push(route),
  });
  ctx.installRecovery.run();
  assert.deepEqual(history, ["main/manage", "paid"]);
  assert.deepEqual(steps, ["close", "load"]);
  assert.equal(ctx.afterBindRef.current, null);
  for (const [route, origin] of [["video", "video"], ["depth-watchface", "depth"], ["photo-trial", "photo"]]) {
    history.splice(1, history.length, route);
    ctx.installRecovery.run();
    assert.deepEqual(history, ["main/manage", route, "paid"]);
    assert.equal(ctx.afterBindRef.current, origin);
  }
});

test("正式表盘断连后原设备已自动连回，重试沿用同一批选择，未连回或换设备仍需重连", () => {
  for (const message of ["手环连接已断开，正在自动重连，请稍后重试", "安装时连接中断，请将设备靠近手机，重新连接后再安装"]) {
    for (const [addr, hasBatch, retry] of [["A", true, true], ["B", true, false], ["", true, false], ["A", false, false]]) {
      const batch = hasBatch ? { batchId: 8, addr: "A" } : undefined;
      const paid = { product: {}, variant: {}, fileIds: ["a", "b"], batch };
      const actions = [];
      const ctx = loadController(["retryInstall", "installRecovery"], {
        installSheetPhase: "error", installErrorText: message,
        MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN: "unknown", missingPurchase: "missing",
        installSource: "paid", paidTarget: ref(paid), resourceKind: noop,
        installKindRef: ref("watchface"), fileIssue: null, unknownInstall: "unknown",
        isQuickAppLimit: false, installNeedsDiagnosis: true, installHasLocalFix: false,
        isDeviceConnected: !!addr, isActiveConnection: target => !!addr && addr === target,
        localInstall: ref(null), marketTarget: ref(null), customInstallTaskRef: ref(null),
        closeInstallSheet: () => actions.push("close"), openDeviceDrawer: () => actions.push("drawer"),
        getTwoStageInstallState: noop, startPaidInstall: (...args) => actions.push(args),
      });
      assert.equal(ctx.installRecovery.kind, retry ? "install" : "connect");
      ctx.installRecovery.run();
      assert.deepEqual(actions, retry
        ? [[paid.product, paid.variant, paid.fileIds, true, undefined, batch]]
        : ["close", "drawer"]);
    }
  }
});

test("多包选择时系统返回只取消选择，并释放安装占用和配套任务", () => {
  const inactive = [
    "failedLink", "highRisk", "permissionPrompt", "bundleModalOpen", "pluginSheet", "secondaryGuard", "miLogSheetOpen", "orderClaimOpen",
    "smartDiag", "showSpotlight", "deviceMenu", "uninstallConfirmApp", "uninstallConfirmDial",
    "activeActionSheetDial", "actionMenu", "paidAccountConfirm", "resourceHistory", "dismissCreatorSheet",
    "marketOwnedAsk", "nativeInstallAsk", "nativeUninstallRebootTip", "trialPicker", "deviceRemoveConfirm",
    "showLogoutConfirm", "showConnectHelpPrompt", "appUpdatePrompt", "marketTagMenu",
  ];
  let cleared = 0;
  const discarded = [];
  const ctx = loadController(["otherModalOpen", "closeTopModalRef.current", "discardPaidBatch", "cancelInstallPicker"], {
    ...Object.fromEntries(inactive.map(key => [key, null])),
    requiredFlow: {}, closeTopModalRef: ref(null), modalClosedByPopRef: ref(false),
    installPicker: { companionTakeover: true, batch: { batchId: 42 } }, installBusyRef: ref(true),
    invoke: async (command, data) => { discarded.push([command, data.batchId]); },
    setInstallPicker: value => { ctx.installPicker = value; },
    clearTwoStageProgress: () => { cleared++; },
  });
  assert.equal(ctx.otherModalOpen, true);
  assert.equal(ctx.closeTopModalRef.current(), true);
  assert.equal(ctx.modalClosedByPopRef.current, true);
  assert.equal(ctx.installPicker, null);
  assert.equal(ctx.installBusyRef.current, false);
  assert.equal(cleared, 1);
  assert.deepEqual(discarded, [["discard_paid_batch", 42]]);
  assert.equal(ctx.closeTopModalRef.current(), false);
});

test("放弃重连后定时探测不再转圈，上一设备的迟到结果不能清空当前连接", async () => {
  const spinner = [];
  let reply = { gaveUp: true, armed: true };
  const ctx = loadController(["probeDeviceStatus"], {
    invoke: async command => command === "device_relink" ? reply : null,
    reportedLoss: ref(true), heartbeatInFlight: ref(false), deviceBusy: ref(false),
    connectToken: ref(1), heartbeatFailures: ref(2), connected: ref({ addr: "A" }),
    connectedStateRef: ref(false), window: { setTimeout }, clearTimeout, STATUS_PROBE_TIMEOUT_MS: 1200,
    setIsDeviceConnected: noop, patchBattery: noop, diagReport: noop,
    showToast: () => assert.fail("不应重复提示断线"), setLinkRetrying: value => spinner.push(value),
  });
  await ctx.probeDeviceStatus();
  await ctx.probeDeviceStatus();
  assert.deepEqual(spinner, [false, false]);
  assert.equal(ctx.connected.current.addr, "A");
  const pending = Promise.withResolvers();
  reply = pending.promise;
  await ctx.probeDeviceStatus();
  ctx.connectToken.current++;
  ctx.connected.current.addr = "B";
  pending.resolve({ armed: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.connected.current.addr, "B");
  reply = { armed: false };
  await ctx.probeDeviceStatus();
  assert.equal(ctx.connected.current.addr, null);
});
