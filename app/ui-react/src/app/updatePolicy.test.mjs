import assert from "node:assert/strict";
import { test } from "node:test";
import { deferUpdatePrompt, shareUpdateCheck, verifiedQuarkLink } from "./updatePolicy.ts";

test("更新重试等待在途请求，重复强更通知只补查一次", async () => {
  const active = { current: null };
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const rechecking = Promise.withResolvers();
  const checks = [];
  const run = mode => shareUpdateCheck(active, mode, check => {
    checks.push(check);
    if (checks.length === 1) return first.promise;
    rechecking.resolve();
    return second.promise;
  });
  const startup = run("startup");
  await Promise.resolve();
  let finished = false;
  const retry = run("manual");
  retry.then(() => { finished = true; });
  assert.equal(retry, startup);
  assert.equal(checks[0].manual, true);
  run("required");
  run("required");
  first.resolve();
  await rechecking.promise;
  assert.equal(finished, false);
  assert.equal(checks.length, 2);
  assert.equal(checks[1].manual, false);
  second.resolve();
  await retry;
  assert.equal(finished, true);
  assert.equal(active.current, null);
});

test("重新打开和复制只使用核验过的夸克分享链接，缓存也遵循同一规则", () => {
  for (const link of ["https://pan.quark.cn/s/aB21", "https://pan.quark.cn/s/abc23/"]) {
    assert.equal(verifiedQuarkLink(link), link);
  }
  for (const input of [
    undefined, null, false, {}, ["https://pan.quark.cn/s/a"],
    "http://pan.quark.cn/s/a", "https://pan.quark.cn.example.com/s/a",
    "https://pan.quark.cn@elsewhere.example/s/a", "https://pan.quark.cn/s/",
    "https://pan.quark.cn/s/../a", "https://pan.quark.cn/s/a?goto=other",
    "https://pan.quark.cn/s/a#fragment", "https://pan.quark.cn/s/a\n",
    "https://example.com/app/latest.apk",
  ]) assert.equal(verifiedQuarkLink(input), undefined);
});

test("更新提示等待隐私确认和安装结束，错误详情可先处理", () => {
  assert.equal(deferUpdatePrompt(true, "idle"), true);
  for (const phase of ["installing", "error"]) {
    assert.equal(deferUpdatePrompt(false, phase), true);
    assert.equal(deferUpdatePrompt(false, "idle", phase), true);
  }
  assert.equal(deferUpdatePrompt(false, "idle"), false);
  assert.equal(deferUpdatePrompt(false, "done"), false);
  assert.equal(deferUpdatePrompt(false, "idle", "done"), false);
});
