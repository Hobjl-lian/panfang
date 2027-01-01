import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogueRequest, sharedCatalogueRead } from "./catalogueRequest.ts";

test("试做清单挂起后释放共享请求，重试成功，旧结果不能覆盖新一轮", async () => {
  const pending = new Map<string, Promise<string>>();
  let resolveOld!: (s: string) => void;
  let aborted = false;
  const stuck = sharedCatalogueRead(pending, "album", signal => {
    signal.onabort = () => { aborted = true; };
    return new Promise<string>(resolve => { resolveOld = resolve; });
  }, 10);
  assert.equal(sharedCatalogueRead(pending, "album", async () => "ignored"), stuck);
  await assert.rejects(stuck, /超时/);
  assert.ok(aborted);
  assert.equal(pending.size, 0);
  const retry = sharedCatalogueRead(pending, "album", async () => "new");
  resolveOld("stale");
  assert.equal(await retry, "new");
  assert.equal(pending.size, 0);
});

test("原生权益查询一直无响应也能超时，再次确认可以正常完成", async () => {
  await assert.rejects(catalogueRequest(new Promise<never>(() => {}), 10), /超时/);
  assert.deepEqual(await catalogueRequest(Promise.resolve({ bound: true })), { bound: true });
});
