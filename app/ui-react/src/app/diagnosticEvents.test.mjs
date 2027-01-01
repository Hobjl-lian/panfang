import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { loadController } from "./controllerTestHarness.mjs";
import { diagnosticModel } from "./diagnosticModel.ts";

const calls = [];
let invokeNative;
globalThis.__TAURI__ = { core: { invoke: (command, args) => {
  calls.push({ ...args, command });
  return invokeNative(command, args);
} } };
const { captureRuntimeError, reportFailure, reportClaimFailure, setDiagnosticScene } = await import("./diagnosticEvents.ts");
const { invoke } = await import("../tauri.ts");
const events = () => calls.filter(c => c.command === "diag_report");
beforeEach(() => {
  calls.length = 0;
  invokeNative = async () => {};
});

test("白屏、脚本异常和未处理的异步异常仅自动发送限长脱敏摘要，同签名 30 秒去重", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  setDiagnosticScene("main", "market");
  const reason = new TypeError("13800138000 订单号：SAMPLE123456 demo@example.invalid AB:CD:EF:01:23:45 " +
    "https://example.invalid/a?code=hidden token=secret " + "错".repeat(390));
  reason.stack = [reason.message, "at render (tauri://localhost/assets/demo.js:3:4)",
    "at test (/a?query=hidden)", "at " + "栈".repeat(800)].join("\n");
  for (const kind of ["react_render", "window_error", "unhandled_rejection"]) {
    await captureRuntimeError(kind, reason);
    await captureRuntimeError(kind, reason);
  }
  assert.deepEqual(events().map(e => e.step), ["frontend_crash", "frontend_error", "frontend_error"]);
  for (const e of events()) {
    assert.equal(e.stack, undefined);
    assert.match(e.message, /^\[market\] TypeError:/);
    assert.match(e.message, /assets\/demo.js:3:4/);
    assert.ok(e.message.length <= 500 && !e.message.includes("错".repeat(301)));
  }
  assert.doesNotMatch(JSON.stringify(calls), /13800138000|SAMPLE|example.invalid|AB:CD|hidden|secret/);
  t.mock.timers.tick(29999);
  await captureRuntimeError("react_render", reason);
  assert.equal(events().length, 3);
  t.mock.timers.tick(1);
  await captureRuntimeError("react_render", reason);
  await captureRuntimeError("react_render", new Error("another"));
  assert.equal(events().length, 5);
});

test("白屏与插件自动事件都遮盖短凭据、转义 JSON 和堆栈中的授权信息", async () => {
  const code = "market_download_authorize_timeout";
  const fields = {
    authorization: "Bearer authStub", token: "tokenStub", cookie: "sid=cookieStub; other=moreStub",
    ssecurity: "securityStub", beaconkey: "beaconStub", ticket: "ticketStub", sid: "sessionStub",
  };
  const nested = JSON.stringify({ payload: JSON.stringify(fields) });
  const error = new Error(code + " D-1234 Bearer bareStub token shortStub\nAuthorization authStub\n" +
    "ssecurity secStub beaconkey keyStub ticket idStub\n" + nested);
  error.stack = "at render (session stackStub)\nat retry (Basic basicStub)";
  await captureRuntimeError("react_render", error);
  reportFailure("plugin", "render", error);
  assert.deepEqual(events().map(e => e.step), ["frontend_crash", "plugin"]);
  for (const event of events()) assert.ok(event.message.includes(code + " D-1234"));
  assert.doesNotMatch(JSON.stringify(calls), /Stub/);
});

test("诊断命令同步抛错或异步拒绝都不递归，已处理的普通命令失败仅保留本机轨迹", async () => {
  invokeNative = () => { throw Error("offline"); };
  await captureRuntimeError("window_error", "sync throw");
  invokeNative = async () => { throw Error("offline"); };
  await captureRuntimeError("unhandled_rejection", "async reject");
  reportFailure("plugin", "render", new Error("render"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 5);
  calls.length = 0;
  await assert.rejects(invoke("paid_status"), /offline/);
  assert.deepEqual(calls.map(c => c.command), ["paid_status", "diag_ui_error"]);
  assert.equal(calls[1].kind, "bridge_rejection");
  invokeNative = async () => { throw Error("rejected DEMOabcXYZ123"); };
  await assert.rejects(invoke("paid_claim_order", { outTradeNo: "DEMOabcXYZ123" }), /DEMOabcXYZ123/);
  assert.equal(calls.at(-1).message, "rejected ***");
});

test("本地安装画布不符时上报尺寸，排除设备昵称、文件内容和文件名", async () => {
  const noop = () => {};
  const ctx = loadController(["diagReport", "runLocalInstall"], {
    reportFailure, diagnosticModel, paidScreen: [10, 20], xiaomiDeviceCode: "test",
    connected: { current: { name: "private" } }, equivalentS3S4Canvas: () => false,
    invoke: async () => ({ canvas: [20, 30] }), console: { error: noop },
    ...Object.fromEntries(["installBusyRef", "localInstall", "customInstallTaskRef", "installKindRef",
      "deviceBusy", "installBeat"].map(key => [key, {current: null}])),
    ...Object.fromEntries(["setInstallSource", "setDialName", "setInstallError", "setInstallStoppable",
      "setInstallStopRequested", "setInstallPartial", "setInstallProgress", "resetInstallEta",
      "setProgressPhase", "openInstallSheet", "setInstalledGenPlan", "setInstallSheetPhase"].map(key => [key, noop])),
  });
  ctx.runLocalInstall({ name: "private.bin", ext: "bin", b64: "private" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events().map(e => e.code), ["canvas_mismatch"]);
  assert.match(events()[0].message, /20x30.*10x20/);
  assert.doesNotMatch(JSON.stringify(calls), /private/);
});

// 直接执行真实组件的提交回调和异常边界，不挂载页面、不访问设备。
function componentPart(file, start, end, expr, context) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const body = source.replaceAll("\r\n", "\n");
  const part = body.slice(body.indexOf(start), body.indexOf(end, body.indexOf(start)));
  const { outputText } = ts.transpileModule(expr ? part + "\n" + expr : "({" + part + "}).componentDidCatch", {
    fileName: "component.tsx", compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });
  return runInNewContext(outputText, { ...context, reportFailure, reportClaimFailure });
}

test("订单激活拒绝、超时及升级要求保留分类，原样回显的订单号不会自动发出", async () => {
  const orderNo = "DEMOabcXYZ123";
  for (const error of ["buyer_mismatch", "timeout", "HTTP 426"]) {
    const submit = componentPart("../components/OrderClaimSheet.tsx", "const handleSubmit =", "return (\n    <BottomSheet", "handleSubmit", {
      orderNo, extractOrderNo: s => s, isWechatPayTradeNo: () => false, account: null,
      inFlightRef: { current: false }, setBusy() {}, setError() {}, orderClaimError: () => "screen only",
      invoke: async cmd => {
        if (cmd === "paid_status") return {};
        throw Error(error + " " + orderNo);
      },
    });
    await submit({ preventDefault() {} });
  }
  assert.deepEqual(events().map(e => e.code), ["buyer_mismatch", "timeout", "client_upgrade_required"]);
  assert.doesNotMatch(JSON.stringify(calls), /DEMO|screen only/);
});

test("插件渲染边界发送轻量事件，不附带组件树", () => {
  const caught = componentPart("../plugin/ElementTreeRenderer.tsx", "componentDidCatch(error:", "render(): ReactNode",
    "", { console: { error() {} } });
  caught(Error("render test@example.invalid"), { componentStack: "private" });
  assert.equal(events()[0].code, "render");
  assert.doesNotMatch(JSON.stringify(calls), /example|private/);
});

test("同一任务重试时只有进入视频或景深安装的失败可以关联，生成错误和取消不串线", async () => {
  const steps = [];
  const noop = () => {};
  const ctx = loadController(["runInstallTask"], {
    humanize(error, step) { steps.push(step); return error.message; },
    withStallGuard: promise => promise,
    ...Object.fromEntries(["customInstallTaskRef", "installBusyRef", "installKindRef", "deviceBusy",
      "installBeat"].map(key => [key, { current: null }])),
    ...Object.fromEntries(["setInstallSource", "setDialName", "setInstallError", "setInstallPartial",
      "setInstalledGenPlan", "setInstallStoppable", "setInstallStopRequested", "setInstallProgress",
      "resetInstallEta", "setProgressPhase", "openInstallSheet", "setInstallSheetPhase"].map(key => [key, noop])),
  });
  for (const source of ["install_video", "install_depth"]) {
    let attempt = 0;
    const task = { run: async onInstall => {
      if (++attempt === 1) onInstall(source);
      throw Error(attempt === 3 ? "用户取消" : "failed");
    } };
    for (let i = 0; i < 3; i++) await ctx.runInstallTask(task);
  }
  assert.deepEqual(steps, ["install_video", "install", "install_depth", "install"]);
});
