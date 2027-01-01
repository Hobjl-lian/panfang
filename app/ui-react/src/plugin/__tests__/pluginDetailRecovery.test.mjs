import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// 只执行详情页真实的读取回调，模拟本机列表读取失败和用户重试。
test("本机读取失败清空旧操作，即使在线详情可用也不能误报未安装，重试可恢复", async () => {
  const source = readFileSync(new URL("../PluginDetailPage.tsx", import.meta.url), "utf8");
  const file = ts.createSourceFile("PluginDetailPage.tsx", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const page = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "PluginDetailPage");
  const load = page.body.statements.filter(ts.isVariableStatement)
    .flatMap(node => [...node.declarationList.declarations])
    .find(node => node.name.getText(file) === "loadData");
  const { outputText } = ts.transpileModule("globalThis.load = " + load.initializer.getText(file),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  const local = { pluginId: "local" };
  const detail = { id: "online" };
  const state = { LocalPlugin: local, MarketDetail: detail, Modal: "menu" };
  let fail = true;
  const ctx = {
    useCallback: fn => fn, hasTauri: true, requestSeq: { current: 0 },
    cleanMarketId: detail.id, pluginId: local.pluginId,
    pluginDetails: { load: async () => ({ status: "ok", data: detail }) },
    fetchInstalledPlugins: async () => {
      if (fail) throw new Error("unavailable");
      return [local];
    },
    fetchPluginPermissions: async () => ({}), withLocalFallback: request => request,
    findInstalledPluginForMarket: list => list[0],
  };
  for (const key of ["Loading", "MarketError", "MarketDetail", "LocalPlugin", "PermSnap", "Modal"]) {
    ctx["set" + key] = value => { state[key] = value; };
  }
  runInNewContext(outputText, ctx);
  await ctx.load();
  assert.equal(state.Loading, false);
  assert.match(state.MarketError, /重试/);
  assert.equal(state.LocalPlugin, null);
  assert.equal(state.MarketDetail, null);
  assert.equal(state.Modal, null);
  fail = false;
  await ctx.load(undefined, true);
  assert.equal(state.MarketError, null);
  assert.equal(state.LocalPlugin, local);
  assert.equal(state.MarketDetail, detail);
});
