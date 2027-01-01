import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosticModel } from "./diagnosticModel.ts";

test("缺少硬件型号或误带联系方式、蓝牙地址时不展示也不上报", () => {
  for (const value of [null, undefined, "  ", "测试 138 0013 8000", "demo@example.invalid", "AB:CD:EF:01:02:03"]) {
    assert.equal(diagnosticModel(value), null);
  }
});

test("识别全角和带分隔符的联系方式、设备标识以及误传的链接", () => {
  for (const value of [
    "Watch （１２３）４５６７－８９０１", "demo＠example.invalid",
    "手环 ABCD.EF01.0203", "Watch AB.CD.EF.01.02.03", "手表 ABCDEF010203",
    "https://example.invalid/watch", "watch?ref=demo", "label＝sample",
    "Watch\u200b11", "GT\u202E2", "Mi\u2028Band", "Watch\u0000GT", "x".repeat(81),
  ]) {
    assert.equal(diagnosticModel(value), null);
  }
});

test("保留正常型号和原始字符，只去掉首尾空白", () => {
  for (const model of [
    "miwear.watch.q66nfccn", "Watch GT 2", "M2456B1", "小米手环 １１ NFC",
    "vivo WATCH GT", "Watch S5 (41mm)", "GT-2 Pro", "x".repeat(80),
  ]) {
    assert.equal(diagnosticModel(" " + model + " "), model);
  }
});
