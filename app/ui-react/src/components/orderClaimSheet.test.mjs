import assert from "node:assert/strict";
import { test } from "node:test";
import { orderClaimError as message } from "../app/errorDisplay.ts";

test("归属复核和账号不一致分别说明下一步，不提示反复核对订单号", () => {
  const review = message("订单已关联，需复核（buyer_review_required）");
  const mismatch = message("购买账号不一致（buyer_mismatch）");
  assert.match(review, /人工核实.*盘坊技术支持/);
  assert.match(mismatch, /购买时使用的爱发电账号.*盘坊技术支持/);
  assert.doesNotMatch(review + mismatch, /核对.*订单号/);
});

test("爱发电查单超时和暂不可用优先于通用网络提示", () => {
  for (const code of ["order_lookup_unavailable", "order_lookup_timeout"]) {
    const text = message(`暂时无法确认或查单超时（${code}）`);
    assert.match(text, /核实爱发电订单.*稍后/);
    assert.doesNotMatch(text, /检查网络|核对.*订单号/);
  }
});

test("其他激活失败仍保留网络、已关联、频率限制与默认提示", () => {
  assert.match(message("网络请求失败"), /检查网络/);
  assert.match(message("已在其他账号激活（order_claimed）"), /已关联/);
  assert.match(message("429"), /尝试次数/);
  assert.match(message("未查到订单（not_found）"), /核对爱发电订单号/);
});
