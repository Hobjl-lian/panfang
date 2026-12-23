import test from "node:test";
import assert from "node:assert/strict";
import { parseStorage } from "./deviceStorage.ts";

test("设备详情兼容小米 uint64 字符串和数值，区分空间已满与无效数据", () => {
  assert.deepEqual(parseStorage({ total: "67108864", used: "52428800" }), { total: 67108864, free: 14680064 });
  assert.deepEqual(parseStorage({ total: 16, used: 16 }), { total: 16, free: 0 });
  for (const used of [null, "", -1, "1.5", " ", 17, false, undefined])
    assert.equal(parseStorage({ total: 16, used }), null);
  assert.equal(parseStorage({ total: "9007199254740993", used: "0" }), null);
});
