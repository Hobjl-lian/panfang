import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModule } from "./controllerTestHarness.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));
function setup(overrides = {}) {
  const events = [];
  const pending = Promise.withResolvers();
  const handlers = {};
  const host = { accountDevices: { current: [] }, connected: { current: {} }, selectedDevice: {},
    showToast: text => events.push(text) };
  let now = 1;
  const { usePluginFrontBridge } = loadModule("./controllers/usePluginFrontBridge.ts", {
    Date: { now: () => now },
    useEffect(fn, deps) {
      assert.equal(deps.length, 1);
      assert.equal(deps[0], host.accountDevices);
      handlers.dispose = fn();
    },
    initPluginFrontBridge: () => ({ dispose: () => events.push("bridge") }),
    document: { visibilityState: "visible", addEventListener: (_, fn) => handlers.visible = fn, removeEventListener() {} },
    subscribePluginReadyState(fn) { handlers.ready = fn; return () => events.push("ready"); },
    getPluginReadyState: () => ({ ready: true }),
    fetchInstalledPlugins: async () => [],
    syncPluginUpdatesAndKillSwitch: () => events.push("sync"),
    subscribeExternalFileOpenEvents(fn) { handlers.file = fn; return pending.promise; },
    subscribePluginQueueTaskEvents(fn) { handlers.queue = fn; return pending.promise; },
    installExtensionQueue: { cancelAll() {} }, phase4InstallOverlayStore: { resetAll() {} },
    clearStandalonePluginQueueState() {}, getPluginSyncState: () => ({ killSwitch: {} }),
    evaluateInstalledPluginsKillSwitch: () => ({ blockedPluginIds: [] }),
    matchInstallExtensionPlugins: () => [{}], cleanupStagedExternalFile: async path => events.push(path),
    ...overrides,
  });
  usePluginFrontBridge(host);
  return { handlers, events, pending, host, advance: ms => now += ms };
}

test("卸载后才注册成功的文件和队列监听都立即释放", async () => {
  const { handlers, events, pending } = setup();
  handlers.dispose();
  pending.resolve(() => events.push("off"));
  await flush();
  assert.deepEqual(events, ["ready", "bridge", "off", "off"]);
});

test("前台与就绪事件共用五分钟间隔，同步中不重入", async () => {
  const { handlers, events, advance } = setup();
  handlers.ready();
  advance(300000);
  handlers.visible();
  await flush();
  assert.deepEqual(events, ["sync"]);
  handlers.visible();
  await flush();
  advance(299999);
  handlers.ready();
  await flush();
  assert.deepEqual(events, ["sync", "sync"]);
});

for (const [name, overrides] of [
  ["未连接", {}], ["读取失败", { fetchInstalledPlugins: async () => { throw Error(); } }],
]) test(name + "时清理临时文件，保留原文件", async () => {
  const { handlers, events } = setup(overrides);
  for (const temporary of [false, true]) {
    handlers.file({ fileName: "sample.ext", temporary, uriOrPath: temporary ? "temp" : "original" });
    await flush();
  }
  assert.equal(events.filter(x => x === "temp").length, 1);
  assert.ok(!events.includes("original"));
});

test("读取插件时退出，只清理暂存文件，不再提示或入队", async () => {
  const read = Promise.withResolvers();
  const { events, handlers } = setup({ fetchInstalledPlugins: () => read.promise });
  handlers.file({ fileName: "photo.ext", uriOrPath: "temp", temporary: true });
  handlers.dispose();
  read.resolve([]);
  await flush();
  assert.deepEqual(events, ["ready", "bridge", "temp"]);
});

test("队列成功后刷新当前设备，插件自身任务不重复刷新模块", () => {
  const { host, handlers, events } = setup();
  host.connected.current.addr = "A";
  host.refreshDials = addr => events.push(addr);
  host.refreshCanopusInstalls = { current: () => events.push("modules") };
  handlers.queue({ status: "failed" });
  handlers.queue({ status: "Completed" });
  host.connected.current.addr = "B";
  handlers.queue({ status: "succeeded", plugin: true });
  assert.deepEqual(events, ["A", "modules", "B"]);
});
