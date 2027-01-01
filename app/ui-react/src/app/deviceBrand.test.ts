import type { DeviceItem, OnboardingSource } from "./types";
import assert from "node:assert/strict";
import { test } from "node:test";
import { devicesOfBrand, displayBrand, recoverLegacyDevice, restoreSelection, xiaomiAction, xiaomiLogoutAddresses } from "./deviceBrand.ts";

const vivo = { id: "v", name: "V", brand: "vivo" as const, model: "", battery: null };
const xiaomi: DeviceItem = { id: "x", name: "X", model: "", battery: null };
const empty = { active: null, lastConnected: null, onboarding: null, previous: null, history: [] };
const shell = {
  updatedAt: 100, dials: [], quickApps: [], archivedIds: {}, luaIds: {}, nativeIds: {}
};
const used = { ...shell, updatedAt: 50, dials: [{ id: "dial", name: "表盘", isCurrent: true }] };

test("离线升级时，首次引导和最后一次失败试连都是小米，恢复有实机表盘的 vivo", () => {
  const other = { ...vivo, id: "other" };
  const history = [other, vivo];
  for (const failed of [undefined, shell]) {
    const device = recoverLegacyDevice(xiaomi, history, id => id === vivo.id ? used : failed);
    assert.equal(device, vivo);
    assert.equal(displayBrand({ ...empty, history, onboarding: "xiaomi", previous: device?.brand ?? null }), "vivo");
  }
});

test("旧版只比较有实际资料的设备，空缓存不能盖过上次使用记录或首次引导", () => {
  const history = [vivo, xiaomi];
  assert.equal(recoverLegacyDevice(null, history, () => shell), null);
  assert.equal(displayBrand({ ...empty, history, onboarding: "vivo" }), "vivo");
  assert.equal(recoverLegacyDevice(vivo, history, id => id === xiaomi.id ? used : shell), xiaomi);
  const recent = { ...shell, quickApps: [{ packageName: "app", name: "应用", versionCode: 1 }] };
  assert.equal(recoverLegacyDevice(xiaomi, history, id => id === vivo.id ? recent : used), vivo);
});

test("连接或自动重连优先，上次成功品牌不受登录、试连、失败、旧引导及移除影响", () => {
  for (const brand of ["xiaomi", "vivo"] as const) {
    const other: OnboardingSource = brand === "xiaomi" ? "vivo" : "xiaomi";
    for (const history of [[], [vivo], [xiaomi], [xiaomi, vivo]]) {
      const state = { ...empty, lastConnected: brand, onboarding: other, previous: other, history };
      assert.equal(displayBrand(state), brand);
      assert.equal(displayBrand({ ...state, active: other }), other);
      assert.equal(displayBrand({ ...state, lastConnected: null, onboarding: brand }), other);
      assert.equal(displayBrand({ ...state, lastConnected: null, previous: null, onboarding: brand }), brand);
    }
  }
});

test("退出小米只清理账号名单和选中的小米设备，离线 vivo 仍保留全部本地记录", () => {
  const account = [{ mac: "mi" }, { mac: null }];
  assert.deepEqual(xiaomiLogoutAddresses(account, vivo), ["mi"]);
  assert.deepEqual(xiaomiLogoutAddresses([], vivo), []);
  assert.deepEqual(xiaomiLogoutAddresses(account, xiaomi), ["mi", "x"]);
});

test("旧版可确认的设备、唯一品牌和缺省品牌依次兜底，退出小米后忽略残余手表", () => {
  assert.equal(displayBrand({ ...empty, previous: "vivo", history: [xiaomi, vivo] }), "vivo");
  assert.equal(displayBrand({ ...empty, previous: "xiaomi", history: [vivo] }), "xiaomi");
  assert.equal(displayBrand({ ...empty, history: [vivo] }), "vivo");
  assert.equal(displayBrand({ ...empty, history: [vivo], onboarding: "xiaomi" }), "xiaomi");
  assert.equal(displayBrand({ ...empty, history: [xiaomi, vivo] }), "xiaomi");
  assert.equal(displayBrand(empty), "xiaomi");
});

test("临时浏览按品牌筛选，缺省品牌的旧设备和 Key 设备属于小米，不改原名单", () => {
  const redmi = { ...xiaomi, id: "r", brand: "xiaomi" as const };
  const history = Object.freeze([xiaomi, vivo, redmi]);
  assert.deepEqual(devicesOfBrand(history, "vivo"), [vivo]);
  assert.deepEqual(devicesOfBrand(history, "xiaomi"), [xiaomi, redmi]);
});

test("小米按钮区分登录、过期、空列表、失败与同步中，导入 Key 不等于登录", () => {
  assert.equal(xiaomiAction(true, "ready", false, false).label, "同步小米设备");
  assert.equal(xiaomiAction(true, "ready", false, true).label, "重新获取设备");
  for (const isEmpty of [true, false]) {
    assert.equal(xiaomiAction(false, "expired", false, isEmpty).label, "登录小米账号");
    assert.equal(xiaomiAction(true, "expired", false, isEmpty).label, "重新登录小米账号");
    assert.equal(xiaomiAction(true, "error", false, isEmpty).label, "重新同步设备");
    assert.equal(xiaomiAction(true, "loading", false, isEmpty).loading, true);
    assert.equal(xiaomiAction(true, "error", true, isEmpty).label, "同步中…");
  }
});

test("0.6.6 试连 vivo 失败，离线升级找回名单外有实机资料的小米，忽略隐藏和空记录", () => {
  const matches = (hidden: string[]) => restoreSelection(vivo, null, "vivo", [vivo], ["V", "X", "Y"], hidden,
    id => id === "X" ? used : shell);
  assert.equal(matches([]).device?.id, "X");
  assert.equal(matches([]).previousBrand, "xiaomi");
  assert.equal(matches(["x"]).previousBrand, null);
  assert.equal(restoreSelection(vivo, null, "xiaomi", [vivo], ["V"], [], () => shell).device?.id, "");
});

test("双向移除最后一台后离线重启，失败的跨品牌设备不改变空选择的品牌", () => {
  for (const brand of ["vivo", "xiaomi"] as const) {
    const failed = brand === "vivo" ? xiaomi : vivo;
    const saved = restoreSelection(failed, brand, failed.brand ?? "xiaomi", [vivo], [], [], () => shell);
    assert.equal(saved.device?.id, "");
    assert.equal(saved.device?.brand, brand);
    assert.deepEqual(restoreSelection(saved.device, brand, null, [], [], [], () => shell), saved);
  }
});
