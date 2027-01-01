import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// 保留两个封面的实际默认参数、播放时钟和逐帧调度，模拟已加载的素材与画布。
function source(name) {
  const path = new URL(`./${name}.tsx`, import.meta.url);
  return ts.createSourceFile(path.pathname, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
}

const collection = source("CollectionCover");
const timing = collection.statements.filter(node =>
  ts.isFunctionDeclaration(node) && ["advanceCoverTime", "coverFade"].includes(node.name?.text)
).map(node => node.getText(collection)).join("\n");

for (const name of ["CollectionCover", "AwosCover"]) {
  const file = name === "CollectionCover" ? collection : source(name);
  const component = file.statements.find(ts.isExportAssignment);
  const { outputText } = ts.transpileModule(timing + "\n" + component.getText(file), {
    fileName: `${name}.tsx`,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });

  function play(props) {
    let frames = 0, now = 0, cleanup, index, active;
    const refs = [];
    const queue = new Set();
    const drawn = () => { frames++; };
    const ctx = { setTransform() {}, drawImage: drawn };
    const canvas = { style: {}, getContext: () => ctx };
    const ready = name === "AwosCover" ? drawn : { images: [{}], perStyleOverlays: [] };
    const exports = {};
    runInNewContext(outputText, {
      exports, URL, React: { memo: fn => fn, createElement() {} },
      useCoverPlayback: (_ref, _url, centered, frozen) => ({
        active: active = centered !== false && !frozen, manifest: { screen: [212, 520], panes: [] },
      }),
      useRef: value => refs[index++] ??= { current: value === null ? canvas : value },
      useState: (value = ready) => [value, () => {}],
      useEffect() {}, useLayoutEffect: fn => { cleanup = fn(); },
      performance: { now: () => now },
      requestAnimationFrame: fn => { queue.add(fn); return fn; },
      cancelAnimationFrame: fn => queue.delete(fn),
    });
    function render(next) {
      cleanup?.();
      index = 0;
      exports.default({ url: "https://example.invalid/cover.json", ...props, ...next });
    }
    render();
    return {
      render, canvas,
      get active() { return active; },
      advance(ms) {
        const before = frames;
        for (const end = now + ms; now < end;) {
          now += 50;
          const pending = [...queue];
          queue.clear();
          for (const fn of pending) fn(now);
        }
        return frames - before;
      },
      stop() { cleanup(); },
    };
  }

  test(`${name} 入场静止，暂停保留最后一帧，快速进退后从原进度续播`, () => {
    const cover = play({ forceActive: true, frozen: true, loop: true });
    assert.equal(cover.advance(500), 0);
    cover.render({ frozen: false });
    assert.ok(cover.advance(100) > 0);
    const opacity = Number(cover.canvas.style.opacity);
    assert.ok(opacity > 0 && opacity < 1);
    for (let i = 0; i < 3; i++) {
      cover.render({ frozen: true });
      assert.equal(cover.active, false);
      assert.equal(cover.advance(5000), 0);
      assert.equal(Number(cover.canvas.style.opacity), opacity);
      cover.render({ frozen: false });
      assert.equal(Number(cover.canvas.style.opacity), opacity);
    }
    assert.ok(cover.advance(50) > 0);
    assert.ok(Number(cover.canvas.style.opacity) > opacity);
    cover.render({ forceActive: false });
    assert.equal(cover.canvas.style.opacity, "0");
    assert.equal(cover.advance(100), 0);
  });

  test(`${name} 集市默认跨过两个六秒周期仍继续绘制，离开后停止`, () => {
    const cover = play({});
    assert.ok(cover.advance(6000) > 0);
    assert.ok(cover.advance(6000) > 0);
    assert.ok(cover.advance(50) > 0);
    cover.stop();
    assert.equal(cover.advance(100), 0);
  });

  test(`${name} 指定播放的预览默认在六秒结束，明确要求循环时继续`, () => {
    for (const loop of [undefined, true]) {
      const cover = play({ forceActive: true, loop });
      assert.ok(cover.advance(6000) > 0);
      assert.equal(cover.advance(50) > 0, !!loop);
      cover.stop();
    }
  });
}

test("精选横滑和纵滑共用一次暂停，停稳仅恢复可见封面，移除最后一张时释放监听", () => {
  const fn = collection.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "coordinate");
  const { outputText } = ts.transpileModule(fn.getText(collection), {compilerOptions:{target:ts.ScriptTarget.ES2022}});
  let scroll, observe, timer;
  const events = {addEventListener() {}, removeEventListener() {}};
  const root = {
    addEventListener(name, fn, options) {
      assert.equal(name, "scroll");
      assert.ok(options.capture && options.passive);
      scroll = fn;
    },
    removeEventListener(name, fn, capture) {
      if (name === "scroll" && capture && fn === scroll) scroll = null;
    },
  };
  class Element { hasAttribute(name) { return name === "data-pf-hscroll"; } }
  const coordinate = runInNewContext(outputText + "\ncoordinate", {
    Element, lists:new WeakMap(), document:events, matchMedia:() => events,
    window:{setTimeout:fn => timer = fn}, clearTimeout:() => { timer = null; },
    IntersectionObserver:class {
      constructor(fn) { observe = fn; }
      observe() {} unobserve() {} disconnect() {}
    },
  });
  const { register } = coordinate(root);
  const first = {}, second = {}, plays = [];
  const removeFirst = register({node:first, play:on => plays.push(["first",on])});
  const removeSecond = register({node:second, play:on => plays.push(["second",on])});
  const visible = target => ({target, isIntersecting:true, intersectionRatio:1});
  observe([visible(first)]);
  timer();
  scroll({target:new Element()});
  assert.deepEqual(plays, [["first",true],["first",false]]);
  observe([{target:first,isIntersecting:false},visible(second)]);
  timer();
  scroll({target:root});
  timer();
  assert.deepEqual(plays.slice(2), [["second",true],["second",false],["second",true]]);
  removeFirst();
  assert.ok(scroll);
  removeSecond();
  assert.equal(scroll, null);
  assert.equal(timer, null);
});
