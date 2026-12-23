import { it } from "node:test";
import assert from "node:assert/strict";
import { createPluginDetailLoader, withLocalFallback } from "../pluginDetailLoader.ts";
import type { MarketPluginDetail } from "../types";

function detail(id: string) {
  return { status: "ok" as const, data: { id, description: "完整介绍" } as MarketPluginDetail };
}

it("列表预取、按下和打开详情共用一次请求，版本变化或刷新重新获取", async () => {
  let calls = 0;
  const loader = createPluginDetailLoader(async id => { calls++; return detail(id); });
  loader.preload("a");
  loader.preload("a");
  assert.deepEqual(await loader.load("a"), detail("a"));
  assert.equal(calls, 1);
  loader.invalidate("a");
  await loader.load("a");
  await loader.load("a", true);
  assert.equal(calls, 3);
});

it("失败的预取不会阻止点击时重试，其他插件各自独立", async () => {
  let first = true;
  const loader = createPluginDetailLoader(async id => {
    if (first) { first = false; return { status: "offline", message: "离线" }; }
    return detail(id);
  });
  assert.equal((await loader.load("a")).status, "offline");
  assert.deepEqual(await loader.load("a"), detail("a"));
  assert.deepEqual(await loader.load("b"), detail("b"));
});

it("弱网超时先用本机信息，迟到的完整介绍可在下次打开时使用", async () => {
  let resolve!: (value: ReturnType<typeof detail>) => void;
  const loader = createPluginDetailLoader(() => new Promise(done => { resolve = done; }));
  const request = loader.load("a");
  assert.equal(await withLocalFallback(request, 5), null);
  resolve(detail("a"));
  assert.deepEqual(await withLocalFallback(loader.load("a")), detail("a"));
});
