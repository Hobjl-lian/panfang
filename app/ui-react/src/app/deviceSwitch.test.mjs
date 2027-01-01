import assert from "node:assert/strict";
import { test } from "node:test";
import { emptySelection, restoreSelection } from "./deviceBrand.ts";
import { loadController } from "./controllerTestHarness.mjs";

const ref = current => ({ current });
const noop = () => {};
const flush = () => new Promise(resolve => setImmediate(resolve));
const device = id => ({ id, name: id, brand: "xiaomi", model: "test" });
const vivo = { id: "V", name: "Watch", brand: "vivo", model: "vivo 手表", battery: null };
const cloud = mac => ({ mac, authkey: "a".repeat(32) });

function setup() {
  const refresh = Promise.withResolvers();
  const permission = Promise.withResolvers();
  const events = [];
  const a = device("A");
  const ctx = {
    TextEncoder, performance, emptySelection, refresh, permission, events,
    window: { setTimeout: () => 1, clearTimeout: noop }, MIN_SPIN_MS: 0, CONNECT_START_FALLBACK_MS: 100,
    CONNECT_SOFT_TIMEOUT_HINT: "timeout", HIDDEN_DEVICES_KEY: "hidden", currentStep: "main",
    linkRetrying: false, lastBrand: "xiaomi", onboarding: null, uiBrand: "xiaomi", uiBrandRef: ref("xiaomi"), chooseOnboarding: brand => { ctx.onboarding = brand; },
    selectedDeviceRef: ref(a), activeDeviceAddr: ref("A"), connected: ref({ addr: "A" }),
    connectedStateRef: ref(true), connectSettled: ref(true), connectToken: ref(0), pendingConnect: ref(null),
    connectTimer: ref(null), connectSoftTimer: ref(null), connectStartUnlisten: ref(null),
    accountDevices: ref([cloud("A"), { mac: "B" }, cloud("C")]), cloudRows: ref([]), importedRows: ref([]),
    xiaomiSessionRevision: ref(0), cloudRestoreSequence: ref(0), lastAppliedCloudRestore: ref(0),
    hiddenDeviceIdsRef: ref([]), connectBrand: ref(null), lastConnectTarget: ref(null),
    manageLongPressRef: ref(null), binSession: ref("original"), dialOptions: ref(null), batteryOf: ref({}),
    connectFailStreak: ref(0), heartbeatFailures: ref(0), reportedLoss: ref(false), listen: null,
    normalizeMac: id => id.toUpperCase(), readVivoDevices: () => ctx.savedVivo ?? [], refreshDials: async () => true,
    storeVivoDevices: rows => { ctx.savedVivo = rows.filter(row => row.brand === "vivo"); },
    stopVivoScan: noop, connectHintFor: () => "连接失败",
    verifySession: async () => 90, patchBattery: noop, requestCloseDeviceDrawer: noop,
    restoreDeviceSnapshot(addr) { events.push("view:" + addr); ctx.activeDeviceAddr.current = addr; },
    setSelectedDevice(d) { ctx.selectedDeviceRef.current = typeof d === "function" ? d(ctx.selectedDeviceRef.current) : d; },
    setMockDevicesList(list) { ctx.list = typeof list === "function" ? list(ctx.list) : list; },
    setConnectFailure(failure) { ctx.failure = typeof failure === "function" ? failure(ctx.failure) : failure; },
    setConnectingId(id) { ctx.spinner = id; },
    releaseStaleConnection(id) { events.push("disconnect:" + id); },
    list: [a, device("B"), device("C")],
    async invoke(command, args) {
      if (command === "xiaomi_restore") return refresh.promise;
      if (command === "device_ensure_bt_permissions") return permission.promise;
      events.push(command + ":" + args.addr);
      return {};
    },
  };
  for (const name of [
    "setIsDeviceConnected", "setLinkRetrying", "setActionMenu", "setActiveActionSheetDial",
    "setUninstallConfirmDial", "setUninstallConfirmApp", "setManageEditing", "setConnectedId",
    "setIsDeviceSwitchingAnim", "setEditingDial", "setInstalledGenPlan", "setShowConnectHelpPrompt",
    "setHiddenDeviceIds", "storeList", "resetDeviceManagement", "setToast", "setXiaomiSync", "diagReport", "showToast",
  ]) ctx[name] = noop;
  return loadController([
    "AUTHKEY_SYNC_HINT", "AUTHKEY_MISSING_HINT", "AUTHKEY_INVALID_HINT", "AUTHKEY_DEVICE_MISSING_HINT",
    "authkeyPreflightHint", "isValidAuthkey", "findCloudDevice", "cloudRefreshFailure", "clearConnectTimer",
    "applyCloudDevices", "mergeXiaomiDevices", "restoreCloudDevices", "removeDeviceFromList",
    "invalidateXiaomiSession", "revokePendingRestore", "vivoAfterLogout", "resetXiaomiConnection", "persistUi",
    "applyLinkConnected", "isActiveDevice", "handleDisconnectDevice", "cancelPendingConnect", "handleSelectDevice", "handlePickVivoDevice",
  ], ctx);
}

function assertOriginal(ctx, online = true) {
  assert.equal(ctx.selectedDeviceRef.current.id, "A");
  assert.equal(ctx.connected.current.addr, "A");
  assert.equal(ctx.connectedStateRef.current, online);
  assert.equal(ctx.binSession.current, "original");
  assert.deepEqual(ctx.events, []);
}

test("补取失败保留原设备，可在列表中真正断开它", async () => {
  const ctx = setup();
  ctx.handleSelectDevice(device("B"));
  ctx.refresh.resolve([]);
  await flush();
  assertOriginal(ctx);
  assert.equal(ctx.failure.retryAddress, "B");
  assert.equal(ctx.spinner, null);
  assert.ok(ctx.list.some(d => d.id === "A"));
  ctx.removeDeviceFromList(device("A"));
  assert.deepEqual(ctx.events, ["disconnect:A"]);
});

test("取消或移除正在预检的设备，不断开旧设备，也不接受迟到的补取结果", async () => {
  for (const action of ["handleSelectDevice", "removeDeviceFromList"]) {
    const ctx = setup();
    ctx.handleSelectDevice(device("B"));
    ctx[action](device("B"));
    ctx.refresh.resolve([cloud("B")]);
    ctx.permission.resolve(true);
    await flush();
    assertOriginal(ctx);
    assert.equal(ctx.spinner, null);
  }
});

test("等待权限时原设备仍能恢复，拒绝权限不会把自然掉线的设备标回已连接", async () => {
  const ctx = setup();
  ctx.handleSelectDevice(device("B"));
  ctx.refresh.resolve([cloud("B")]);
  await flush();
  assertOriginal(ctx);
  ctx.connectedStateRef.current = false;
  assert.equal(ctx.applyLinkConnected("A", 70), true);
  ctx.connectedStateRef.current = false;
  ctx.permission.resolve(false);
  await flush();
  assertOriginal(ctx, false);
  assert.equal(ctx.failure.device.id, "B");
});

test("建链监听注册途中取消，不发出连接指令并释放迟到的监听", async () => {
  const ctx = setup();
  const ready = Promise.withResolvers();
  let released = false;
  ctx.listen = async () => ready.promise;
  ctx.handleSelectDevice(device("C"));
  ctx.permission.resolve(true);
  await flush();
  assertOriginal(ctx);
  ctx.handleSelectDevice(device("C"));
  ready.resolve(() => { released = true; });
  await flush();
  assertOriginal(ctx);
  assert.equal(released, true);
  assert.equal(ctx.spinner, null);
});

test("凭证与权限都通过后才切换，快速改选 C 后忽略 B 的迟到结果", async () => {
  for (const target of ["B", "C"]) {
    const ctx = setup();
    ctx.handleSelectDevice(device("B"));
    if (target === "C") ctx.handleSelectDevice(device("C"));
    ctx.permission.resolve(true);
    if (target === "C") await flush();
    ctx.refresh.resolve([cloud("B")]);
    await flush();
    assert.deepEqual(ctx.events, ["view:" + target, "device_connect:" + target]);
    assert.equal(ctx.connected.current.addr, target);
    assert.equal(ctx.selectedDeviceRef.current.id, target);
    assert.equal(ctx.connectedStateRef.current, true);
    assert.equal(ctx.spinner, null);
  }
});

test("跨品牌失败、取消、超时都保留原型号和资料，不接受迟到成功或误报原表在线", async () => {
  for (const [original, target] of [[device("A"), vivo], [vivo, device("C")]]) {
    for (const outcome of ["failure", "cancel", "timeout", "nativeCancel"]) {
      const ctx = setup();
      ctx.selectedDeviceRef.current = original;
      ctx.activeDeviceAddr.current = ctx.connected.current.addr = original.id;
      ctx.savedVivo = [vivo];
      const delayedSync = ctx.restoreCloudDevices(false, () => true);
      const result = Promise.withResolvers();
      const invoke = ctx.invoke;
      ctx.invoke = (cmd, args) => cmd === "device_connect" ? result.promise : invoke(cmd, args);
      ctx.window.setTimeout = cb => { ctx.timeout = cb; return 1; };
      ctx.handleSelectDevice(target);
      ctx.permission.resolve(true);
      await flush();
      ctx.applyCloudDevices([cloud("C")]);
      assert.deepEqual(ctx.selectedDeviceRef.current, original);
      assert.equal(ctx.activeDeviceAddr.current, original.id);
      if (outcome === "cancel") ctx.handleSelectDevice(target);
      if (outcome === "timeout") ctx.timeout();
      if (outcome === "failure" || outcome === "nativeCancel") {
        result.reject(new Error(outcome === "failure" ? "failed" : "CONNECT_CANCELLED"));
      } else result.resolve({});
      await flush();
      assert.equal(ctx.spinner, null);
      assert.deepEqual(ctx.selectedDeviceRef.current, original);
      assert.equal(ctx.activeDeviceAddr.current, original.id);
      assert.equal(ctx.connected.current.addr, original.id);
      assert.equal(ctx.connectedStateRef.current, false);
      assert.equal(ctx.applyLinkConnected(target.id), false);
      assert.equal(ctx.applyLinkConnected(original.id), true);
      assert.equal(ctx.connectedStateRef.current, true);
      // 空名单不能挤掉刚恢复的原设备。
      ctx.refresh.resolve([]);
      await delayedSync;
      assert.deepEqual(Array.from(ctx.list, row => row.id), [...new Set([original.id, vivo.id])]);
      assert.deepEqual(ctx.selectedDeviceRef.current, original, outcome + " 后迟到的空名单不能切换品牌");
      assert.equal(ctx.activeDeviceAddr.current, original.id);
      assert.equal(ctx.events.some(event => event.startsWith("view:")), false);
    }
  }
});

test("移除最后一台小米后试连 vivo，失败、取消或超时都保持未选设备且不切换资料", async () => {
  for (const outcome of ["failure", "cancel", "timeout"]) {
    const ctx = setup();
    ctx.list = [ctx.selectedDeviceRef.current];
    ctx.removeDeviceFromList(ctx.list[0]);
    const empty = ctx.selectedDeviceRef.current;
    assert.equal(empty.id, "");
    const result = Promise.withResolvers();
    const invoke = ctx.invoke;
    ctx.invoke = (cmd, args) => cmd === "device_connect" ? result.promise : invoke(cmd, args);
    ctx.window.setTimeout = cb => { ctx.timeout = cb; return 1; };
    ctx.handlePickVivoDevice(vivo);
    ctx.permission.resolve(true);
    await flush();
    assert.equal(ctx.spinner, vivo.id);
    assert.deepEqual(ctx.selectedDeviceRef.current, empty);
    if (outcome === "cancel") ctx.handleSelectDevice(vivo);
    if (outcome === "timeout") ctx.timeout();
    if (outcome === "failure") result.reject(new Error("failed"));
    else result.resolve({});
    await flush();
    assert.equal(ctx.spinner, null);
    assert.deepEqual(ctx.selectedDeviceRef.current, empty);
    assert.equal(ctx.connectedStateRef.current, false);
    assert.equal(ctx.events.some(event => event.startsWith("view:")), false);
  }
});

test("小米未选设备且同步为空时，不自动选中仅试连过的 vivo", () => {
  const ctx = setup();
  ctx.savedVivo = [vivo];
  ctx.connected.current.addr = null;
  ctx.connectedStateRef.current = false;
  ctx.activeDeviceAddr.current = "";
  ctx.selectedDeviceRef.current = { id: "", name: "", model: "", battery: null };
  ctx.applyCloudDevices([]);
  assert.equal(ctx.selectedDeviceRef.current.id, "");
  assert.notEqual(ctx.selectedDeviceRef.current.brand, "vivo");
  assert.deepEqual(Array.from(ctx.list, row => row.id), [vivo.id]);
});

test("跨品牌通过会话验证后才切换设备和资料", async () => {
  const ctx = setup();
  const verified = Promise.withResolvers();
  ctx.verifySession = () => verified.promise;
  ctx.handleSelectDevice(vivo);
  ctx.permission.resolve(true);
  await flush();
  assert.equal(ctx.selectedDeviceRef.current.id, "A");
  assert.equal(ctx.activeDeviceAddr.current, "A");
  assert.equal(ctx.connectedStateRef.current, false);
  verified.resolve(90);
  await flush();
  assert.equal(ctx.selectedDeviceRef.current.brand, "vivo");
  assert.equal(ctx.activeDeviceAddr.current, vivo.id);
  assert.equal(ctx.connectedStateRef.current, true);
  assert.deepEqual(ctx.events, ["device_connect:V", "view:V", "device_confirm_connect:V"]);
});

test("移除最后一台 vivo 后重新扫描连接，只解除该表隐藏，登录小米仍能找到它", async () => {
  const ctx = setup();
  ctx.list = [vivo];
  ctx.selectedDeviceRef.current = vivo;
  ctx.activeDeviceAddr.current = ctx.connected.current.addr = vivo.id;
  ctx.hiddenDeviceIdsRef.current = ["B"];
  ctx.storeList = (_, ids) => { ctx.storedHidden = [...ids]; };
  ctx.removeDeviceFromList(vivo);
  assert.deepEqual(ctx.storedHidden, ["B", "V"]);
  ctx.handlePickVivoDevice(vivo);
  ctx.permission.resolve(true);
  await flush();
  assert.deepEqual(ctx.storedHidden, ["B"]);
  ctx.applyCloudDevices([cloud("A"), cloud("B")]);
  assert.deepEqual(Array.from(ctx.list, row => row.id), ["A", "V"]);
  assert.equal(ctx.selectedDeviceRef.current.id, "V");
  assert.equal(ctx.connectedStateRef.current, true);
});

test("重导名单缺少当前设备时保留在线或重连目标，不补回旧凭证", () => {
  for (const online of [false, true]) {
    const ctx = setup();
    ctx.connectedStateRef.current = online;
    ctx.applyCloudDevices([cloud("C")]);
    assertOriginal(ctx, online);
    assert.deepEqual(Array.from(ctx.list, row => row.id), ["A", "C"]);
    assert.deepEqual(Array.from(ctx.accountDevices.current, row => row.mac), ["C"]);
    assert.equal(ctx.applyLinkConnected("A", 91), !online);
    assertOriginal(ctx);
    ctx.applyCloudDevices([cloud("a"), cloud("C")]);
    assert.deepEqual(Array.from(ctx.list, row => row.id), ["A", "C"]);
  }
});

test("移除或主动断开后重导不补回缺失的设备，迟到的重连无效", () => {
  for (const remove of [true, false]) {
    const ctx = setup();
    if (remove) ctx.removeDeviceFromList(device("A"));
    else {
      ctx.connected.current.addr = null;
      ctx.connectedStateRef.current = false;
      ctx.activeDeviceAddr.current = "";
    }
    ctx.applyCloudDevices(remove ? [cloud("A"), cloud("C")] : [cloud("C")]);
    assert.deepEqual(Array.from(ctx.list, row => row.id), ["C"]);
    assert.equal(ctx.selectedDeviceRef.current.id, "C");
    assert.equal(ctx.applyLinkConnected("A", 70), false);
  }
});

test("旧版移除最后一台设备保留原品牌，清空已移除的当前设备", () => {
  const ctx = setup();
  ctx.lastBrand = null;
  ctx.list = [device("A")];
  ctx.removeDeviceFromList(device("A"));
  assert.equal(ctx.list.length, 0);
  assert.equal(ctx.selectedDeviceRef.current.id, "");
  assert.equal(ctx.onboarding, "xiaomi");
  assert.equal(ctx.lastBrand, null);
});

test("移除设备同时关闭该设备的重试卡，不影响另一台设备的提示", () => {
  for (const failure of [{ device: device("C") }, { device: null, retryAddress: "c" }]) {
    const ctx = setup();
    ctx.failure = failure;
    ctx.removeDeviceFromList(device("B"));
    assert.equal(ctx.failure, failure);
    ctx.removeDeviceFromList(device("C"));
    assert.equal(ctx.failure, null);
    assertOriginal(ctx);
  }
});

test("建链 15 秒仍可等，48 秒提示超时且保留重试方式，主动取消和迟到结果不报错", async () => {
  for (const cancel of [false, true]) {
    const ctx = setup();
    const result = Promise.withResolvers();
    const timers = new Map();
    const messages = [];
    ctx.CONNECT_TIMEOUT_MS = 15000;
    ctx.CONNECT_GRACE_MS = 48000;
    ctx.window.setTimeout = (cb, ms) => { timers.set(ms, cb); return ms; };
    ctx.window.clearTimeout = ms => timers.delete(ms);
    ctx.showToast = msg => messages.push(msg);
    ctx.listen = async (_, cb) => { ctx.started = cb; return noop; };
    const invoke = ctx.invoke;
    ctx.invoke = async (command, args) => {
      if (command !== "device_connect") return invoke(command, args);
      ctx.started({ payload: args });
      return result.promise;
    };
    ctx.handleSelectDevice(device("C"), false, "ble");
    ctx.permission.resolve(true);
    await flush();
    timers.get(15000)();
    assert.equal(ctx.spinner, "C");
    assert.equal(ctx.failure, null);
    const timeout = timers.get(48000);
    if (cancel) ctx.handleSelectDevice(device("C"));
    timeout();
    result.resolve({});
    await flush();
    assert.equal(ctx.spinner, null);
    assert.equal(ctx.connectedStateRef.current, false);
    assert.deepEqual(ctx.events, ["view:C", "device_cancel_connect:C"]);
    if (cancel) {
      assert.equal(ctx.failure, null);
      assert.equal(ctx.connectFailStreak.current, 0);
      assert.match(messages.at(-1), /已取消/);
    } else {
      assert.equal(ctx.failure?.device.id, "C");
      assert.equal(ctx.failure.transportPreference, "ble");
      assert.match(ctx.failure.hint, /超时/);
      assert.equal(messages.at(-1), ctx.failure.hint);
    }
  }
});

test("连续三次建链超时只在第三次弹出连接帮助，迟到的失败不重复计数", async () => {
  const ctx = setup();
  const prompts = [];
  const timers = new Map();
  ctx.setShowConnectHelpPrompt = show => prompts.push(show);
  ctx.CONNECT_TIMEOUT_MS = 15000;
  ctx.CONNECT_GRACE_MS = 48000;
  ctx.window.setTimeout = (cb, ms) => { timers.set(ms, cb); return ms; };
  ctx.window.clearTimeout = ms => timers.delete(ms);
  ctx.listen = async (_, cb) => { ctx.started = cb; return noop; };
  ctx.permission.resolve(true);
  const invoke = ctx.invoke;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = Promise.withResolvers();
    ctx.invoke = async (command, args) => {
      if (command !== "device_connect") return invoke(command, args);
      ctx.started({ payload: args });
      return result.promise;
    };
    ctx.handleSelectDevice(device("C"), true);
    await flush();
    timers.get(48000)();
    result.reject(new Error("CONNECT_CANCELLED"));
    await flush();
    assert.equal(ctx.connectFailStreak.current, attempt % 3);
    assert.deepEqual(prompts, attempt === 3 ? [true] : []);
  }
});

test("移除最后一台 vivo 后小米名单同步、试连失败都不切到小米", async () => {
  const ctx = setup();
  ctx.list = [vivo];
  ctx.lastBrand = ctx.uiBrand = ctx.uiBrandRef.current = "vivo";
  ctx.selectedDeviceRef.current = vivo;
  ctx.activeDeviceAddr.current = ctx.connected.current.addr = vivo.id;
  ctx.removeDeviceFromList(vivo);
  ctx.applyCloudDevices([cloud("C")]);
  const invoke = ctx.invoke;
  ctx.invoke = (cmd, args) => cmd === "device_connect" ? Promise.reject(Error("failed")) : invoke(cmd, args);
  ctx.handleSelectDevice(device("C"));
  ctx.permission.resolve(true);
  await flush();
  assert.equal(ctx.selectedDeviceRef.current.id, "");
  assert.equal(ctx.selectedDeviceRef.current.brand, "vivo");
  assert.equal(ctx.connected.current.addr, null);
});

test("连续跨品牌试连保留最初在线目标，主动断开原表后不恢复", async () => {
  for (const disconnect of [false, true]) {
    const ctx = setup();
    const calls = [];
    const invoke = ctx.invoke;
    ctx.invoke = (cmd, args) => {
      if (cmd === "device_connect" || cmd === "device_cancel_connect") calls.push([cmd, args.restoreAddr]);
      return cmd === "device_connect" ? new Promise(() => {}) : invoke(cmd, args);
    };
    ctx.handleSelectDevice(vivo);
    ctx.permission.resolve(true);
    await flush();
    const second = { ...vivo, id: "V2" };
    ctx.handleSelectDevice(second);
    await flush();
    if (disconnect) ctx.handleDisconnectDevice(device("A"));
    else ctx.handleSelectDevice(second);
    assert.deepEqual(calls.map(row => row[1]), ["A", "A", "A", disconnect ? undefined : "A"]);
    assert.equal(ctx.connectedStateRef.current, false);
    assert.equal(ctx.applyLinkConnected("A"), !disconnect);
  }
});

test("试连 vivo 期间退出小米或移除最后一台小米，保留试连但不再恢复原表", async () => {
  for (const action of ["logout", "remove"]) {
    for (const preflight of [true, false]) {
      for (const outcome of ["success", "failure", "cancel", "timeout"]) {
        const ctx = setup();
        const result = Promise.withResolvers();
        const calls = [];
        const invoke = ctx.invoke;
        ctx.list = [device("A")];
        ctx.invoke = (cmd, args) => {
          if (cmd === "device_connect" || cmd === "device_cancel_connect") calls.push([cmd, args.restoreAddr]);
          return cmd === "device_connect" ? result.promise : invoke(cmd, args);
        };
        ctx.window.setTimeout = cb => { ctx.timeout = cb; return 1; };
        ctx.handleSelectDevice(vivo);
        if (!preflight) {
          ctx.permission.resolve(true);
          await flush();
        }
        if (action === "logout") ctx.invalidateXiaomiSession(true);
        else ctx.removeDeviceFromList(device("A"));
        assert.equal(ctx.spinner, vivo.id);
        assert.equal(ctx.pendingConnect.current.previous.device.id, "");
        assert.equal(ctx.pendingConnect.current.previous.wasOnline, false);
        ctx.permission.resolve(true);
        await flush();
        assert.deepEqual(calls, [["device_connect", preflight ? undefined : "A"]]);
        if (action === "logout") {
          assert.equal(ctx.vivoAfterLogout(false).pending, true);
          assert.equal(ctx.vivoAfterLogout(true).keepVivo, false);
        }
        if (outcome === "cancel") ctx.handleSelectDevice(vivo);
        if (outcome === "timeout") ctx.timeout();
        if (outcome === "failure") result.reject(Error("failed"));
        else result.resolve({});
        await flush();
        assert.equal(ctx.spinner, null);
        assert.equal(ctx.applyLinkConnected("A"), false);
        assert.equal(ctx.connectedStateRef.current, outcome === "success");
        if (action === "logout") {
          assert.equal(ctx.vivoAfterLogout(false).pending, false);
          assert.equal(ctx.vivoAfterLogout(false).keepVivo, outcome === "success");
        }
        if (outcome === "success") {
          assert.equal(ctx.selectedDeviceRef.current.id, vivo.id);
          assert.equal(ctx.activeDeviceAddr.current, vivo.id);
          assert.equal(ctx.connected.current.addr, vivo.id);
        } else {
          assert.equal(ctx.connected.current.addr, null);
          assert.deepEqual(calls[1], ["device_cancel_connect", undefined]);
        }
      }
    }
  }
});

test("vivo 底层已连但验证失败，退出小米结果先于取消完成，离线重启不再选中原小米表", async () => {
  const ctx = setup();
  const verification = Promise.withResolvers();
  const logout = Promise.withResolvers();
  const cancel = Promise.withResolvers();
  const invoke = ctx.invoke;
  const order = [];
  ctx.invoke = async (cmd, args) => {
    if (cmd === "xiaomi_logout") return logout.promise;
    if (cmd === "device_cancel_connect") {
      order.push("cancel-start");
      await cancel.promise;
      order.push("cancel-end");
      return;
    }
    return invoke(cmd, args);
  };
  ctx.verifySession = () => { order.push("verify"); return verification.promise; };
  ctx.handleSelectDevice(vivo);
  ctx.permission.resolve(true);
  await flush();
  assert.deepEqual(order, ["verify"]);
  ctx.invalidateXiaomiSession(true);
  const leaving = ctx.invoke("xiaomi_logout");
  verification.resolve(null);
  await flush();
  assert.deepEqual(order, ["verify", "cancel-start"]);
  assert.equal(ctx.selectedDeviceRef.current.id, "A");
  assert.equal(ctx.connectedStateRef.current, false);
  assert.equal(ctx.pendingConnect.current, null);
  logout.resolve(true);
  const { pending, keepVivo } = ctx.vivoAfterLogout(await leaving);
  assert.equal(pending, false);
  assert.equal(keepVivo, false);
  ctx.resetXiaomiConnection();
  assert.equal(ctx.selectedDeviceRef.current.id, "");
  cancel.resolve();
  await flush();
  assert.deepEqual(order, ["verify", "cancel-start", "cancel-end"]);
  let saved;
  Object.assign(ctx, {
    navStack: ref(["welcome"]), userProfile: null, selectedDevice: ctx.selectedDeviceRef.current,
    dials: [], editingDial: null, writePersistedUi: ui => { saved = JSON.parse(JSON.stringify(ui)); },
  });
  ctx.persistUi();
  assert.equal(saved.device.id, "");
  const boot = restoreSelection(saved.device, ctx.lastBrand, ctx.onboarding, [vivo], [], [], () => undefined);
  assert.equal(boot.device.id, "");
});

test("vivo 验证成功后尚未重新渲染，迟到的小米退出结果仍保留新表", async () => {
  const ctx = setup();
  const verification = Promise.withResolvers();
  ctx.verifySession = () => verification.promise;
  ctx.setSelectedDevice = noop; // 下一帧才处理 React 状态更新
  ctx.handleSelectDevice(vivo);
  ctx.permission.resolve(true);
  await flush();
  ctx.invalidateXiaomiSession(true);
  assert.equal(ctx.vivoAfterLogout(true).keepVivo, false);
  verification.resolve(90);
  await flush();
  assert.equal(ctx.selectedDeviceRef.current.id, vivo.id);
  assert.equal(ctx.vivoAfterLogout(false).keepVivo, true);
});

test("退出小米取消试连小米时，仍允许恢复原先的 vivo", async () => {
  const ctx = setup();
  ctx.selectedDeviceRef.current = vivo;
  ctx.activeDeviceAddr.current = ctx.connected.current.addr = vivo.id;
  const invoke = ctx.invoke;
  let restore;
  ctx.invoke = (cmd, args) => {
    if (cmd === "device_connect") return new Promise(() => {});
    if (cmd === "device_cancel_connect") restore = args.restoreAddr;
    return invoke(cmd, args);
  };
  ctx.handleSelectDevice(device("C"));
  ctx.permission.resolve(true);
  await flush();
  ctx.invalidateXiaomiSession(true);
  assert.equal(ctx.spinner, null);
  assert.equal(restore, vivo.id);
  assert.equal(ctx.connectedStateRef.current, false);
  assert.equal(ctx.applyLinkConnected(vivo.id), true);
});

test("启动时请求的小米名单在切到 vivo 后才返回，照常更新名单但不自动选中小米", async () => {
  const ctx = setup();
  const pending = ctx.restoreCloudDevices(false, () => true);
  ctx.connected.current.addr = null;
  ctx.selectedDeviceRef.current = emptySelection("vivo");
  ctx.activeDeviceAddr.current = "";
  ctx.uiBrandRef.current = "vivo";
  ctx.refresh.resolve([cloud("C")]);
  await pending;
  assert.equal(ctx.list[0].id, "C");
  assert.equal(ctx.selectedDeviceRef.current.brand, "vivo");
  assert.equal(ctx.selectedDeviceRef.current.id, "");
});
