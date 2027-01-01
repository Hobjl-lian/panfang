import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosticModel } from "./diagnosticModel.ts";
import { diagnosticText } from "./diagnosticPrivacy.ts";
import { hookHarness, loadModule } from "./controllerTestHarness.mjs";

function setup(last = null, overrides = {}) {
  const { hooks, effects, render } = hookHarness();
  const requests = [], saved = [], timers = [];
  const input = {
    connected: { current: { addr: "A" } }, connectBrand: {}, lastConnectTarget: {},
    isDeviceConnected: true, installBusyRef: { current: false },
  };
  const { useDiagnosticsController } = loadModule("./controllers/useDiagnosticsController.tsx", {
    ...hooks, React: { createElement() {} }, DiagSupportActions() {}, ChatCircleDots() {}, WarningCircle() {},
    diagnosticModel, diagnosticText, readLastDiagTicket: () => last, saveLastDiagTicket: value => saved.push(value.code),
    uploadDiagTicket() {
      const req = Promise.withResolvers();
      requests.push(req);
      return req.promise;
    },
    invoke() {}, document: {}, localStorage: {}, DIAG_BANNER_EXIT_MS: 200, DIAG_BANNER_TIMEOUT_MS: 10000,
    window: { setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {} },
    getDiagTicket: async () => ({ status: "human_replied" }),
    ...overrides,
  });
  return { run: () => render(useDiagnosticsController, input), input, requests, saved, timers, effects };
}

test("同一排查复用上传，关闭后仍保存新工单，迟到旧结果不覆盖", async () => {
  const { run, input, requests, saved } = setup();
  run().startSmartDiag("other");
  const first = run().smartDiag.result;
  run().startSmartDiag("other");
  assert.equal(run().smartDiag.result, first);
  input.connected.current.addr = "B";
  run().startSmartDiag("other");
  assert.equal(requests.length, 2);
  run().closeSmartDiag();
  requests[1].resolve({ ticket_code: "new" });
  await run().smartDiag.result;
  requests[0].resolve({ ticket_code: "old" });
  await first;
  assert.deepEqual(saved, ["new"]);
  assert.equal(run().smartDiag.open, false);
  assert.equal(run().diagBanner.ticket.ticket_code, "new");
});

test("旧横幅超时不关闭后来出现的横幅，当前横幅分两步退场", async () => {
  const { run, requests, timers, effects } = setup();
  for (const code of ["a", "b"]) {
    run().startSmartDiag("other");
    run().closeSmartDiag();
    requests.at(-1).resolve({ ticket_code: code });
    await run().smartDiag.result;
    run();
    effects[0]();
  }
  timers[0].fn();
  assert.equal(run().diagBanner.exiting, undefined);
  timers[1].fn();
  assert.equal(run().diagBanner.exiting, true);
  effects[0]();
  timers[2].fn();
  assert.equal(run().diagBanner, null);
});

test("旧工单先等20秒，安装中跳过，180秒再查，卸载后停止", async () => {
  const { run, input, timers, effects } = setup({ code: "old" });
  run();
  const stop = effects[1]();
  assert.equal(timers[0].delay, 20000);
  input.installBusyRef.current = true;
  await timers[0].fn();
  assert.equal(run().diagBanner, null);
  assert.equal(timers[1].delay, 180000);
  input.installBusyRef.current = false;
  await timers[1].fn();
  assert.equal(run().diagBanner.ticket.status, "human_replied");
  stop();
  await timers[2].fn();
  assert.equal(timers.length, 3);
});

test("导出失败时退回复制，剪贴板不可用时保留已脱敏的手动复制内容", async () => {
  const calls = [];
  const { input, run } = setup(null, {
    invoke: async command => {
      calls.push(command);
      if (command === "diag_recent") return { recent: [{ step: "read", message: "https://example.invalid" }] };
      return null;
    },
    console: { error() {} },
  });
  input.showToast = () => {};
  await run().exportDiag();
  assert.deepEqual(calls, ["diag_export", "diag_recent"]);
  assert.equal(run().diagBusy, false);
  assert.match(run().diagText, /最近问题/);
  assert.doesNotMatch(run().diagText, /example/);
});
