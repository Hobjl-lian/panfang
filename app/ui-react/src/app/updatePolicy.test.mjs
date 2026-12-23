import assert from "node:assert/strict";
import { test } from "node:test";
import { deferUpdatePrompt, verifiedQuarkLink } from "./updatePolicy.ts";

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
