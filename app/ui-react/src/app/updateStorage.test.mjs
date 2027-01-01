import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { loadController } from "./controllerTestHarness.mjs";

// 每次启动都重新载入实际存储模块，只替换安装版本、手机环境与浏览器存储。
const { outputText } = ts.transpileModule(readFileSync(new URL("./updateStorage.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const required = { current: "1.0", version_name: "2.0", mandatory: true, available: true, silent: true };

function launch(data, version = required.current, hasTauri = true) {
  const localStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
  const storage = {};
  runInNewContext(outputText, {
    localStorage, exports: storage,
    require(name) {
      if (name === "../../package.json") return { version };
      if (name === "../tauri") return { hasTauri };
      throw new Error(name);
    },
  });
  const ui = loadController(["performAppUpdateCheck", "appUpdatePrompt"], {
    ...storage, localStorage, appUpdate: storage.readMandatoryUpdate(), optionalUpdatePrompt: false,
    setAppUpdate: value => { ui.appUpdate = value; },
    setAppUpdatePrompt: value => { ui.optionalUpdatePrompt = value; },
    setAppUpdateKnown: () => {}, readUpdateSnooze: () => null,
  });
  ui.check = async result => {
    ui.appUpdateCheck = async () => {
      if (result instanceof Error) throw result;
      return result;
    };
    await ui.performAppUpdateCheck({ manual: false });
  };
  return ui;
}

test("强制更新重启仍提示，断网与暂时无发布信息保留，确认无需更新才清除", async () => {
  const data = new Map();
  const first = launch(data);
  await first.check(required);
  assert.equal(first.appUpdate, required);
  for (const result of [new Error("断网"), { no_release: true, available: false }]) {
    const reopened = launch(data);
    assert.equal(reopened.appUpdatePrompt, true);
    await reopened.check(result);
    assert.equal(reopened.appUpdate?.version_name, required.version_name);
    assert.equal(reopened.readMandatoryUpdate()?.mandatory, true);
  }
  const confirmed = launch(data);
  await confirmed.check({ current: "1.0", available: false, mandatory: false });
  assert.equal(confirmed.appUpdate, null);
  assert.equal(launch(data).appUpdatePrompt, false);
});

test("覆盖升级、浏览器预览与损坏的更新记录都不恢复旧强制提示", () => {
  const data = new Map();
  launch(data).rememberMandatoryUpdate(required);
  assert.equal(launch(data).appUpdatePrompt, true);
  assert.equal(launch(data, required.version_name).appUpdatePrompt, false);
  assert.equal(launch(data, required.current, false).appUpdatePrompt, false);
  for (const key of data.keys()) data.set(key, "{");
  assert.equal(launch(data).appUpdatePrompt, false);
});
