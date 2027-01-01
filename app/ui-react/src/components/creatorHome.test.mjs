import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { projectOverview } from "../tauri.ts";

function source(path) {
  return ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
}

function execute(code, globals) {
  const { outputText } = ts.transpileModule(code, {
    fileName: "component.tsx",
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });
  const exports = {};
  runInNewContext(outputText, { exports, ...globals });
  return exports;
}

// 保留工作台实际读取、并发复用、首页精简逻辑。剥离编辑器和设备依赖。
function studio(name, declarations, globals, extra = "") {
  const file = source("../" + name + "Watchface.tsx");
  const body = file.statements.find(node => node.name?.text === name + "Watchface").body;
  const code = [...file.statements, ...body.statements].filter(node =>
    ts.isVariableStatement(node) && declarations.includes(node.declarationList.declarations[0].name.getText(file))
    || ts.isFunctionDeclaration(node) && declarations.includes(node.name?.text)
  ).map(node => node.getText(file)).join("\n");
  const effects = body.statements.filter(node => ts.isExpressionStatement(node) && node.getText(file).startsWith("useEffect("));
  return execute(code + "\n" + extra + "\nexport { " + declarations.join(",") + " };", {
    useRef: current => ({ current }), useCallback: fn => fn, ...globals,
    mount: () => effects.map(node => node.getText(file)),
  });
}

test("视频首页并发取模板只请求与发布一次，手动刷新仍可重新拉取", async () => {
  let requests = 0, published = 0;
  const items = [{ id: "video", styles: [{ id: "a" }] }];
  const api = studio("Video", ["templateSeq", "templateRequest", "fetchTemplates", "loadTemplates", "cachedVideoTemplates"], {
    paidBound: false, invoke: async command => {
      assert.equal(command, "video_templates");
      requests++;
      return { items };
    },
    setLoadingTemplates() {}, setTemplatesError() {}, setTemplates() { published++; },
  }, 'if (mount().some(effect => effect.includes(`"video_templates"`))) throw Error("首页副作用重复请求模板");');
  const first = api.loadTemplates();
  assert.equal(api.loadTemplates(), first);
  assert.equal(await first, items);
  assert.equal(api.cachedVideoTemplates, items);
  assert.equal(requests, 1);
  assert.equal(published, 1);
  await api.loadTemplates();
  assert.equal(requests, 2);
});

for (const name of ["Video", "Depth"]) {
  test(name + " 首页只发布摘要，进入作品页后才发布带图列表", async () => {
    const items = [
      { id: "draft", preview_b64: "image1" },
      { id: "task", preview_b64: "image2", job_id: "job", job_status: "running" },
    ];
    const screensRef = { current: ["home"] };
    let count, latest, projects;
    const { loadProjects } = studio(name, ["projectListVersion", "loadProjects",
      ...(name === "Video" ? ["appliedProjectVersion", "videoHomeJob"] : [])], {
      projectOverview, screensRef,
      invoke: async command => {
        if (screensRef.current.at(-1) !== "home") {
          assert.equal(command, name === "Video" ? "video_project_list" : "depth_projects_list");
          return { items };
        }
        assert.equal(command, name === "Video" ? "video_projects_overview" : "depth_projects_count");
        return name === "Video" ? { count: 2, items: [{ id: "task", job_id: "job", job_status: "running" }] } : { count: 2 };
      },
      setHomeCount: size => count = size, setProjects: list => projects = list,
      setLatestJob: item => latest = item, setLoadingProjects() {}, setProjectsError() {},
    });
    await loadProjects();
    assert.equal(count, 2);
    assert.equal(projects, undefined);
    if (name === "Video") {
      assert.equal(latest.job_status, "running");
      assert.equal(latest.preview_b64, undefined);
    }
    screensRef.current.push("projects");
    await loadProjects();
    assert.equal(projects, items);
  });

  test(name + " 旧端之前的空列表不能把作品入口锁死", async () => {
    let count = 0;
    const commands = [];
    const { loadProjects } = studio(name, ["projectListVersion", "loadProjects",
      ...(name === "Video" ? ["appliedProjectVersion", "videoHomeJob"] : [])], {
      projectOverview, screensRef:{ current:["home"] },
      invoke: async command => { commands.push(command); throw Error("Command not found"); },
      setHomeCount: value => count = value, setLoadingProjects() {},
    });
    await loadProjects();
    assert.equal(count, undefined);
    assert.deepEqual(commands, [name === "Video" ? "video_projects_overview" : "depth_projects_count"]);
  });
}

test("旧端和模拟环境没有摘要时不提前加载作品列表", async () => {
  for (const kind of ["video", "depth"]) {
    const calls = [];
    assert.equal(await projectOverview(async cmd => { calls.push(cmd); throw Error("Command not found"); }, kind), null);
    assert.equal(calls.length, 1);
    assert.equal(await projectOverview(async () => null, kind), null);
  }
});

function component(name, mocks) {
  const file = source("./" + name + ".tsx");
  const fn = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  let index = 0, cleanups = [];
  const refs = [];
  const { default: render } = execute(fn.getText(file), {
    React: { createElement() {} }, useRef: current => refs[index++] ??= { current },
    useLayoutEffect: fn => cleanups.push(fn()), ...mocks,
  });
  return props => {
    cleanups.forEach(cleanup => cleanup?.());
    index = 0;
    cleanups = [];
    render(props);
  };
}

test("展柜入场不计时，覆盖时取消旧轮播，恢复后重新计满 4.5 秒", () => {
  const timers = new Map();
  const render = component("CreatorShowcaseCarousel", {
    useState: initial => [initial, () => {}], useCreatorPaused: paused => paused,
    useCoverMotionAllowed: () => true, DialPreviewFrame: () => {},
    window: { setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout: fn => timers.delete(fn) },
  });
  const show = frozen => render({ frozen, items: [1, 2].map(id => ({ id, screen: [200, 300] })), renderCover() {} });
  show(true);
  assert.equal(timers.size, 0);
  show(false);
  const [old] = timers.keys();
  assert.equal(timers.get(old), 4500);
  show(true);
  assert.equal(timers.size, 0);
  show(false);
  assert.equal(timers.has(old), false);
  assert.deepEqual([...timers.values()], [4500]);
});

test("退出途中回包不替换当前卡片，解除冻结后显示新数据", () => {
  const render = component("CreatorShowcaseCarousel", {
    useState: initial => [initial, () => {}], useCreatorPaused: paused => paused,
    useCoverMotionAllowed: () => true, DialPreviewFrame: () => {},
  });
  const seen = [];
  const show = (id, frozen) => render({
    frozen, items: [{ id, screen: [200, 300] }],
    renderCover: (item, centered, held) => seen.push([item.id, centered, held]),
  });
  show("A", false);
  show("B", true);
  show("B", false);
  assert.deepEqual(seen, [["A", true, false], ["A", true, true], ["B", true, false]]);
});

test("工作台预热避开首屏、连接和后台，空闲时分批加载", async () => {
  const file = source("../hooks/useCreatorWarmup.ts");
  const hook = file.statements.find(node => node.name?.text === "useCreatorWarmup");
  const next = { current: 0 };
  const loaded = [];
  let cleanup, timer, idle, visibility;
  const document = {
    hidden: false,
    addEventListener(_, fn) { visibility = fn; },
    removeEventListener() { visibility = undefined; },
  };
  const { useCreatorWarmup } = execute(hook.getText(file), {
    studios: ["video", "depth"].map(name => async () => { loaded.push(name); }),
    document, useRef: () => next, useEffect(fn) { cleanup?.(); cleanup = fn(); },
    window: {
      setTimeout(fn, ms) { assert.ok(ms > 1000); timer = fn; return 1; },
      clearTimeout() { timer = undefined; },
      requestIdleCallback(fn) { idle = fn; return 2; },
      cancelIdleCallback() { idle = undefined; },
    },
  });
  useCreatorWarmup(false);
  assert.equal(timer, undefined);
  useCreatorWarmup(true);
  timer();
  assert.deepEqual(loaded, []);
  useCreatorWarmup(false);
  assert.equal(idle, undefined);
  useCreatorWarmup(true);
  document.hidden = true;
  visibility();
  assert.equal(timer, undefined);
  document.hidden = false;
  visibility();
  timer();
  idle({ timeRemaining: () => 1 });
  assert.deepEqual(loaded, []);
  timer();
  idle({ timeRemaining: () => 15 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(loaded, ["video"]);
  timer();
  idle({ timeRemaining: () => 15 });
  assert.deepEqual(loaded, ["video", "depth"]);
});

test("WebP 定格时丢弃迟到的解码结果，恢复从下一帧继续", async () => {
  const drawn = [];
  const canvas = { style: {}, getContext: () => ({ drawImage: image => drawn.push(image.index) }) };
  let next, finish;
  const render = component("CreatorWebpCover", {
    AbortController, assetUrl: url => url,
    useRef: (() => {
      const cursor = { current: 0 };
      return value => value === null ? { current: canvas } : cursor;
    })(),
    fetch: async () => ({ ok: true, arrayBuffer: async () => ({}) }),
    window: { setTimeout(fn) { next = fn; }, clearTimeout() {} },
    ImageDecoder: class {
      tracks = { selectedTrack: { frameCount: 3 } };
      decode({ frameIndex }) {
        return new Promise(resolve => { finish = () => resolve({ image: { index: frameIndex, close() {} } }); });
      }
      close() {}
    },
  });
  const show = frozen => render({ animation: "test.webp", centered: true, frozen });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  show(false);
  await settle();
  finish();
  await settle();
  next();
  show(true);
  finish();
  await settle();
  assert.deepEqual(drawn, [0]);
  assert.equal(canvas.style.opacity, "1");
  show(false);
  await settle();
  finish();
  await settle();
  assert.deepEqual(drawn, [0, 1]);
});

test("相册展柜分页、授权刷新和编辑器返回均保留当前作品，退场不替换中心封面", () => {
  const centerMemory = { current: "b" };
  const render = component("CreatorShowcaseCarousel", {
    useState: initial => [initial, () => {}], useCreatorPaused: pause => pause,
    useCoverMotionAllowed: () => true, DialPreviewFrame: () => {},
    window: { setTimeout() {}, clearTimeout() {} },
  });
  const seen = [];
  function show(ids, frozen = false) {
    render({ centerMemory, frozen, items: ids.map(id => ({ id, screen: [212,520] })),
      renderCover: (item, center, held) => { if (center) seen.push([item.id, held]); } });
  }
  show(["a","b","c"]);
  show(["x","c","a","b"]);
  show(["x","c"], true);
  assert.deepEqual(seen, [["b", false], ["b", false], ["b", true]]);
  assert.equal(centerMemory.current, "b");
});
