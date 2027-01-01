import assert from "node:assert/strict";
import { test } from "node:test";
import { hookHarness, loadModule } from "./controllerTestHarness.mjs";
import * as math from "./wallpaperPreviewMath.ts";
import * as tauri from "../tauri.ts";

function setup() {
  const { hooks, render } = hookHarness();
  const images = [], calls = [], changes = [];
  const input = {
    currentStep: "photo_trial", binSession: {}, genActive: 0, genColor: 1,
    genPlan: tauri.genericGenPlan({ width: 400, height: 500 }, "dial"),
    genCanvasRef: { current: { getBoundingClientRect: () => ({ width: 200 }), getContext: () => null } },
    genLiveDrag: { current: null }, genFrame: { current: {} }, genEffParams: [{}],
    genLayers: [{ prev: "thumb", full: "original" }], genImgs: { current: new Map() },
    setGenParams(fn) { changes.push(fn([{ scale: 2 }])[0]); },
    setGenFrameTick() {}, diagReport: () => assert.fail(), showToast: () => assert.fail(),
  };
  const { useWallpaperPreview } = loadModule("./controllers/useWallpaperPreview.ts", {
    ...math, ...hooks, ...tauri,
    Image: class { constructor() { images.push(this); } },
    invoke: async (command, args) => { calls.push(args); return command; },
  });
  return { input, images, calls, changes, run: () => render(useWallpaperPreview, input) };
}

test("拖动只写实时位置，松手一次提交最后位置，纯色层忽略拖动", () => {
  const { run, input, changes } = setup();
  run().genDragDelta(3, 4);
  run().genDragDelta(5, 6);
  assert.equal(changes.length, 0);
  assert.equal(input.genLiveDrag.current.dx, 10);
  run().genDragCommit();
  run().genDragCommit();
  assert.equal(input.genLiveDrag.current, null);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].dy, 12);
  assert.equal(changes[0].scale, 2);
  input.genEffParams[0].fill = "#ffffff";
  run().genDragDelta(1, 2);
  assert.equal(input.genLiveDrag.current, null);
});

test("预览共用缩图缓存，合成优先用大图，纯色层不发照片", async () => {
  const { run, input, calls, images } = setup();
  run().ensureGenImg(input.genLayers[0].prev);
  run().ensureGenImg(input.genLayers[0].prev);
  assert.equal(images.length, 1);
  assert.equal(images[0].src, "thumb");
  await run().genRenderOnce();
  assert.equal(calls[0].photosB64[0], "original");
  input.genEffParams[0].fill = "#ffffff";
  await run().genRenderOnce();
  assert.equal(calls[1].photosB64[0], "");
});

test("快速换色后旧相框的加载和解码失败都不能覆盖新相框", async () => {
  const { run, images, input } = setup();
  await run().loadGenFrame();
  input.genColor = 2;
  await run().loadGenFrame();
  images[1].onload();
  images[0].onload();
  images[0].onerror();
  assert.equal(input.genFrame.current.img, images[1]);
});
