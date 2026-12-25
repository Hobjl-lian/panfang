import assert from "node:assert/strict";
import { it } from "node:test";
import { Api5HostController } from "../api5Runtime.ts";
import {
  listKnownPermissionRules, pendingApi5Permissions, permissionRequestQueue, requestRuntimePermission,
} from "../permissions.ts";
import type { PluginPermissionSnapshot } from "../types.ts";

function setup() {
  const saved: PluginPermissionSnapshot = {
    pluginId: "demo.id", failClosed: false, definitions: listKnownPermissionRules(), grants: [],
    unknownPermissions: [], unknownPermissionClassification: "unknown_permission",
  };
  const prompts: boolean[] = [];
  const host: Parameters<typeof requestRuntimePermission>[1] = {
    snapshot: {
      ...new Api5HostController().getSnapshot(), phase: "ready", sessionId: "window",
      pluginName: "示例", pluginId: saved.pluginId, platform: "android",
    },
    isActive: sid => sid === "window",
    confirm: async request => {
      assert.equal(request.sessionId, "window");
      assert.equal(request.pluginName, "示例");
      prompts.push(request.canRemember);
      return { supported: true, granted: true, remember: true };
    },
    save: async ({ pluginId, permission, scope }) => {
      assert.equal(pluginId, saved.pluginId);
      assert.equal(scope, "remembered");
      saved.grants.push({ permission, scope: { kind: "remembered" } });
    },
  };
  const ask = (operation: string, plugin = "示例") => requestRuntimePermission({ operation, params: { plugin }, generation: 1 }, host);
  return { saved, prompts, host, ask };
}

it("安卓顶层授权先保存再放行，连续分片只询问一次", async () => {
  const { ask, saved, prompts } = setup();
  assert.deepEqual(await Promise.all([ask("interconnect"), ask("interconnect")]), [true, true]);
  assert.deepEqual(prompts, [true]);
  assert.deepEqual(saved.grants, [{ permission: "interconnect", scope: { kind: "remembered" } }]);
});

it("仅本次允许不复用，敏感操作只能按设备记住", async () => {
  const { host, ask, saved } = setup();
  let count = 0;
  host.confirm = async request => {
    count++;
    return { supported: true, granted: true, remember: request.canRemember && count > 2 };
  };
  await Promise.all([ask("interconnect"), ask("interconnect")]);
  assert.equal(count, 2);
  assert.deepEqual(saved.grants, []);
  const scopes: string[] = [];
  host.save = async args => { scopes.push(args.scope); };
  await ask("network");
  await requestRuntimePermission({
    operation: "network", params: { plugin: "示例", addr: "AA:BB" }, generation: 1,
  }, host);
  assert.deepEqual(scopes, ["scoped:aa:bb"]);
});

it("高危每次确认且忽略记住，未知权限和错插件直接拒绝", async () => {
  const { ask, saved, prompts } = setup();
  assert.equal(await ask("mass"), true);
  assert.equal(await ask("mass"), true);
  assert.equal(await ask("unknown"), false);
  assert.equal(await ask("device", "其他"), false);
  assert.deepEqual(prompts, [false, false]);
  assert.deepEqual(saved.grants, []);
});

it("关闭窗口后迟到的允许无效，原生不支持时回退盘坊弹窗", async () => {
  const { host, ask, saved } = setup();
  const pending = ask("device");
  host.isActive = () => false;
  assert.equal(await pending, false);
  assert.deepEqual(saved.grants, []);
  host.isActive = () => true;
  host.confirm = async () => ({ supported: false });
  const fallback = ask("device");
  await Promise.resolve();
  const current = permissionRequestQueue.getSnapshot().current;
  assert.ok(current);
  permissionRequestQueue.resolveCurrent(current.id, { granted: false });
  assert.equal(await fallback, false);
});

it("预授权只列出声明过、受支持且未记住的常规项", () => {
  const { saved } = setup();
  const ordinary = ["device", "thirdpartyapp", "interconnect", "register_interconnect_recv"];
  const declared = [...ordinary, "network", "mass", "queue.firmware", "unknown"];
  const pending = () => pendingApi5Permissions(declared, saved).map(rule => rule.raw_name);
  assert.deepEqual(pending(), ordinary);
  saved.grants.push({ permission: "device", scope: { kind: "remembered" } });
  saved.definitions = saved.definitions.filter(rule => rule.raw_name !== "interconnect");
  assert.deepEqual(pending(), ["thirdpartyapp", "register_interconnect_recv"]);
  saved.failClosed = true;
  assert.deepEqual(pending(), []);
});

it("网页插件确认展示真实授权范围、目标设备与高风险标记", async () => {
  const { host } = setup();
  const actual: unknown[] = [];
  host.confirm = async request => {
    actual.push([request.grantScope, request.targetName, request.highRisk]);
    return { supported: true, granted: false };
  };
  for (const operation of ["interconnect", "network", "mass"]) {
    await requestRuntimePermission({ operation, params: { plugin: "示例", addr: "AA:BB", deviceName: "测试手环" }, generation: 1 }, host);
  }
  assert.deepEqual(actual, [
    ["remembered", "测试手环", false], ["scoped:aa:bb", "测试手环", false], [undefined, "测试手环", true],
  ]);
});
