import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { jsx, jsxs, Fragment } from "react/jsx-runtime";
import ts from "typescript";

// 运行真实展柜的渲染、点击和布局副作用，替换系统偏好、时钟和浏览器观察器。
const { outputText } = ts.transpileModule(readFileSync(new URL("./MarketCollection.tsx", import.meta.url), "utf8"), {
  fileName: "MarketCollection.tsx",
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
});

test("普通展柜实时关闭自动切换、清理延时恢复，切回默认样式没有退场旧图", () => {
  const frames = new Set(), timers = new Set(), listeners = new Set();
  const motion = {
    matches: false,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  };
  const window = {
    matchMedia: () => motion,
    requestAnimationFrame(fn) { frames.add(fn); return fn; }, cancelAnimationFrame: fn => frames.delete(fn),
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
  };
  const state = [], effects = [];
  let cursor;
  const hooks = {
    useRef(value) { return state[cursor++] ??= { current: value }; },
    useState(value) {
      const i = cursor++;
      if (!(i in state)) state[i] = typeof value === "function" ? value() : value;
      return [state[i], next => { state[i] = typeof next === "function" ? next(state[i]) : next; }];
    },
    useCallback: fn => fn, useMemo: fn => fn(), useEffect() {},
    useLayoutEffect(fn, deps) {
      const i = cursor++;
      if (effects[i]?.deps.every((d, j) => d === deps[j])) return;
      effects[i]?.cleanup?.();
      effects[i] = { deps, cleanup: fn() };
    },
  };
  const exports = {};
  const imports = {
    react: hooks, "react/jsx-runtime": { jsx, jsxs, Fragment },
    "../DialPreviewFrame": { default: "div", previewCornerRadius: () => 0, previewImageScale: () => 1 },
  };
  runInNewContext(outputText, { exports, window, performance, require: name => imports[name] ?? {} });
  const slot = { x: 0, y: 0, w: 40, h: 40, variantUrls: ["base", "alt"] };
  const styles = [{ imageUrl: "face", slots: [slot] }, { imageUrl: "other" }];
  const manifest = { screen: [212, 520], collection: {}, panes: [{ kind: "gallery", styles }] };
  function render() {
    cursor = 0;
    const nodes = [];
    function visit(el) {
      if (Array.isArray(el)) return el.forEach(visit);
      if (!el?.props) return;
      nodes.push(el.props);
      visit(el.props.children);
    }
    visit(exports.default({ manifest }));
    return nodes;
  }
  const toggle = reduce => { motion.matches = reduce; listeners.forEach(fn => fn()); return render(); };
  const click = nodes => nodes.find(p => p["aria-label"] === "切换组件 1").onClick({ stopPropagation() {} });
  const nodes = render();
  assert.equal(frames.size, 2);
  assert.equal(listeners.size, 1);
  assert.equal(toggle(true).some(p => p.src === "alt"), false);
  assert.equal(frames.size, 0);
  click(toggle(false));
  assert.equal(timers.size, 2);
  assert.ok(render().some(p => p.src === "alt"));
  click(toggle(true));
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 0);
  assert.equal(render().some(p => p.src === "alt" || p.className?.includes("is-leave")), false);
  assert.equal(toggle(false).some(p => p.src === "alt"), false);
  effects.forEach(effect => effect.cleanup?.());
  assert.equal(listeners.size + timers.size + frames.size, 0);
});

test("展柜最多显示 9 点，居中滑动、两端渐缩且点击对应原样式", () => {
  const imports = { "react/jsx-runtime": { jsx, jsxs, Fragment } };
  const dots = runInNewContext(outputText + "\nDotIndicator", { exports: {}, require: name => imports[name] ?? {} });
  let selected;
  const render = (count, active) => dots({ count, active, onSelect: i => { selected = i; } })?.props.children;
  assert.equal(render(1, 0), undefined);
  assert.equal(render(9, 4).length, 9);
  for (const [count, active, start] of [[10, 0, 0], [20, 10, 6], [20, 19, 11]]) {
    const buttons = render(count, active);
    assert.equal(buttons.length, 9);
    buttons.forEach(({ props }, i) => {
      assert.equal(props["aria-label"], `第 ${start + i + 1} 个样式`);
      assert.equal(props["aria-selected"], start + i === active);
      assert.equal(props.className.includes("is-edge"), (i === 0 && start > 0) || (i === 8 && start + 9 < count));
      props.onClick({ stopPropagation() {} });
      assert.equal(selected, start + i);
    });
  }
});
