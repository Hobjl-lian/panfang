import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "@phosphor-icons/react";
import ts from "typescript";
import * as visibleLayers from "./visibleLayers.ts";
import * as bundles from "../plugin/bundledResources.ts";
import * as store from "../plugin/phase4OverlayStore.ts";
import * as errors from "../plugin/displayError.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
function renderModule(path, imports = {}) {
  const { outputText } = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const exports = {};
  runInNewContext(outputText, { exports, require: key => key === "@phosphor-icons/react" ? icons : imports[key] ?? require(key) });
  return exports;
}
const buttons = renderModule("../components/Button.tsx");
const modal = renderModule("../components/ModalSheet.tsx", { "./Button": buttons, "../app/visibleLayers": visibleLayers });
const sheet = renderModule("../plugin/PluginInstallSheet.tsx", {
  "../components/Button": buttons, "../components/ModalSheet": modal, "./bundledResources": bundles,
  "./phase4OverlayStore": store, "./displayError": errors,
});
const longName = "ContinuousEnglishName".repeat(16);
export function warningSheet() {
  const plan = bundles.buildBundledResourcesPlan("root", [
    { id: "child", name: longName, mode: "required" }, { id: "more", name: longName, mode: "recommend" },
  ]);
  store.phase4InstallOverlayStore.requestBundledConfirm({
    resourceName: longName, plan, view: () => {}, queryError: "请检查网络",
    healthIssues: [{ id: "child", severity: "blocking", reason: "必装项「" + longName + "」不可用" }],
    choices: new Map([["resource:market:more", { state: "unavailable" }]]),
  });
  const html = renderToStaticMarkup(createElement(sheet.PluginInstallOverlays));
  store.phase4InstallOverlayStore.closeBundledSheet();
  return html;
}

test("超长必装警告可完整换行，作品名限制两行，底部按钮独立于滚动内容", () => {
  const html = warningSheet();
  assert.match(html, /min-w-0 \[overflow-wrap:anywhere\][^"]*">必装项/);
  assert.ok(html.includes("必装项「" + longName + "」不可用"));
  assert.equal(html.match(/line-clamp-2/g)?.length, 3);
  assert.match(html, /overflow-y-auto[\s\S]+<\/div><div class="shrink-0 [^"]+"><div data-pf-button-group/);
  assert.ok(html.includes("点此重试"));
  const page = read("../pages/MarketDetailPage.tsx");
  assert.match(page, /line-clamp-2[^"]*">\{node\.name\}/);
  assert.match(page, /retry\(\);[\s\S]*?点此重试/);
});

function color(css, name) {
  const value = css.match(new RegExp("--pf-" + name + ": ([^;]+)"))[1];
  return value.startsWith("#") ? value.slice(1).match(/../g).map(c => parseInt(c, 16)) :
    value.match(/[\d.]+/g).map(Number);
}
const over = (base, [r, g, b, a]) => [r, g, b].map((c, i) => c * a + base[i] * (1 - a));
function luminance(rgb) {
  return rgb.reduce((sum, c, i) => {
    const s = c / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  }, 0);
}
test("未选中圆圈在浅色卡片上至少 3:1，失败小字在深色叠加背景上至少 4.5:1", () => {
  const [light, dark] = read("../theme.css").split('[data-theme="dark"] {');
  const card = css => over(color(css, "card"), color(css, "bg-4"));
  assert.ok(warningSheet().includes("size-5 shrink-0 text-[var(--pf-muted)]"));
  assert.match(read("../plugin/PluginInstallSheet.tsx"), /label: "失败".*--pf-bundle-error/);
  assert.ok((luminance(card(light)) + 0.05) / (luminance(color(light, "muted")) + 0.05) >= 3);
  const background = over(card(dark), color(dark, "danger-10"));
  assert.ok((luminance(color(dark, "bundle-error")) + 0.05) / (luminance(background) + 0.05) >= 4.5);
});
