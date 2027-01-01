import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const src = readFileSync(new URL("./VideoWatchface.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("VideoWatchface.tsx", src, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
const fn = file.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "captureByPlaying");
const code = ts.transpile(fn.getText(file), { target: ts.ScriptTarget.ES2022 });

// 只模拟解码器、画布和时钟，保留实际的抽帧、补尾和清理逻辑。
async function clip(read) {
  let timer, callback;
  const listeners = new Map(), progress = [];
  const video = {
    currentTime: 0, ended: false, muted: false,
    pause() { this.paused = true; },
    play() { this.paused = false; },
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: name => listeners.delete(name),
    requestVideoFrameCallback(handler) { callback = handler; return 1; },
    cancelVideoFrameCallback() { callback = undefined; },
  };
  const capture = runInNewContext(code + "\ncaptureByPlaying", {
    window: {
      setTimeout(handler) { timer = handler; return 1; },
      clearTimeout() { timer = undefined; },
    },
    document: { createElement: () => ({ getContext: () => ({}), toDataURL: () => "data:,frame" }) },
    drawCropped() {}, seek() {},
  });
  const result = capture(video, 192, 490, 30, 0, 2, 1, 0, 0, async () => {}, n => progress.push(n));
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  for (let i = 0; i < read; i++) {
    video.currentTime = i / 15;
    callback(0, { mediaTime: video.currentTime });
    await flush();
  }
  assert.equal(progress.length, read);
  return {
    result, video, progress,
    stall: () => timer(),
    end: () => listeners.get("ended")(),
    checkCleanup() {
      assert.equal(timer, undefined);
      assert.equal(callback, undefined);
      assert.equal(listeners.size, 0);
      assert.equal(video.muted, false);
      assert.equal(video.paused, true);
    },
  };
}

test("抽到 25/30 帧后中断不能用静止画面补齐并提交", async () => {
  const c = await clip(25);
  c.stall();
  await assert.rejects(c.result, /中断.*重试/);
  assert.equal(c.progress.length, 25);
  c.checkCleanup();
});

test("自然结束或播放到裁剪终点允许补尾，帧数不足仍提示重试", async () => {
  for (const atCut of [false, true]) {
    const c = await clip(24);
    if (atCut) {
      c.video.currentTime = 2;
      c.stall();
    } else c.end();
    await c.result;
    assert.equal(c.progress.length, 30);
    c.checkCleanup();
  }
  const short = await clip(23);
  short.end();
  await assert.rejects(short.result, /23\/30/);
  short.checkCleanup();
});
