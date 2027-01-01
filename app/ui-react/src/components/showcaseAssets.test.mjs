import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { loadShowcaseImage } from "./showcaseAssets.ts";

function mockDecodes(t) {
  const pending = new Map();
  const previous = globalThis.Image;
  globalThis.Image = class {
    naturalWidth = 1;
    naturalHeight = 1;
    decode() {
      return new Promise((resolve, reject) => {
        assert.equal(pending.has(this.src), false, "同一张图只解码一次");
        pending.set(this.src, { resolve, reject });
      });
    }
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.Image;
    else globalThis.Image = previous;
  });
  return pending;
}

test("滚出视口后首个请求立即结束，同图详情仍能完成，其他图片按并发上限继续", async t => {
  const pending = mockDecodes(t);
  const cover = new AbortController();
  const detail = new AbortController();
  const first = loadShowcaseImage("shared", "normal", cover.signal);
  const shared = loadShowcaseImage("shared", "high", detail.signal);
  const second = loadShowcaseImage("second");
  const third = loadShowcaseImage("third");
  const aborted = first.catch(error => error.name);
  cover.abort();
  const immediate = await Promise.race([aborted, new Promise(resolve => setImmediate(resolve))]);
  assert.equal(getEventListeners(cover.signal, "abort").length, 0);
  assert.equal(pending.has("third"), false);
  pending.get("shared").resolve();
  assert.equal((await shared).src, "shared");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(getEventListeners(detail.signal, "abort").length, 0);
  pending.get("second").resolve();
  pending.get("third").resolve();
  await Promise.all([second, third]);
  assert.equal(immediate, "AbortError");
});

test("排队取消不再解码，解码失败和成功均移除取消监听", async t => {
  const pending = mockDecodes(t);
  const ctrl = new AbortController();
  const queued = new AbortController();
  const failed = loadShowcaseImage("failed", "normal", ctrl.signal);
  const done = loadShowcaseImage("done", "normal", ctrl.signal);
  const cancelled = loadShowcaseImage("queued", "normal", queued.signal);
  queued.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  pending.get("failed").reject(new Error("offline"));
  pending.get("done").resolve();
  await assert.rejects(failed, /Decode failed/);
  await done;
  assert.equal(pending.has("queued"), false);
  assert.equal(getEventListeners(ctrl.signal, "abort").length, 0);
  assert.equal(getEventListeners(queued.signal, "abort").length, 0);
});
