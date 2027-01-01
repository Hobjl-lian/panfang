import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { loadController } from "../../app/controllerTestHarness.mjs";

// 执行真实返回回调，安卓手势未被拦截时由外部历史栈负责退一页。
const source = readFileSync(new URL("../PluginRunPage.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("PluginRunPage.tsx", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
const page = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "PluginRunPage");
const callbacks = page.body.statements.filter(statement => {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.some(decl =>
      ["confirmAndLeave", "handleBackRequest", "handleHeaderBack"].includes(decl.name.getText(file)));
  }
  return ts.isExpressionStatement(statement) && statement.getText(file).includes("backGuardRef.current =");
});
const { outputText } = ts.transpileModule(
  callbacks.map(statement => statement.getText(file)).join("\n") + "\nglobalThis.header = handleHeaderBack;",
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
);

function setup(waiting, timedOut) {
  const calls = [];
  const ctx = {
    plugin: { pluginId: "clock" }, isApi5: false, phase: "idle",
    api24Waiting: waiting, api24TimedOut: timedOut, backGuardRef: {}, leavingRef: { current: false },
    sessionEpochRef: { current: 1 }, clearApi24Timer() {},
    setExitConfirmOpen: open => { if (open) calls.push("confirm"); },
    stopPluginExecution: async id => { calls.push("stop:" + id); },
    onBack: () => calls.push("back"), useCallback: fn => fn, useEffect: fn => fn(),
  };
  runInNewContext(outputText, ctx);
  return { calls, header: ctx.header, gesture: () => { if (!ctx.backGuardRef.current()) calls.push("back"); } };
}

test("旧版插件启动超时后，系统和页面返回都只中断一次并退一页", async () => {
  for (const back of ["gesture", "header"]) {
    const page = setup(false, true);
    page[back]();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(page.calls, ["stop:clock", "back"]);
  }
});

test("未超时仍等待用户确认，正常退出不停止后台插件", () => {
  const waiting = setup(true, false);
  waiting.gesture();
  assert.deepEqual(waiting.calls, ["confirm"]);
  const ready = setup(false, false);
  ready.gesture();
  assert.deepEqual(ready.calls, ["back"]);
});

test("插件退场只静默返回一层，重复通知不消耗详情页的历史", () => {
  for (const parent of ["main/market", "plugin/installed", "plugin/detail"]) {
    const calls = [];
    const ctx = loadController(["currentRoute", "goBackOr"], {
      navStack: { current: [parent, "plugin/run"] },
      navigation: { back: () => calls.push("back") },
      applyRoute: (...args) => calls.push(args),
    });
    ctx.goBackOr("plugin/installed", true);
    ctx.goBackOr("plugin/installed", true);
    assert.deepEqual(calls, ["back", [parent, "back", true]]);
    assert.equal(ctx.currentRoute(), parent);
  }
});
