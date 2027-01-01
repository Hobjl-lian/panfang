import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosticText } from "./diagnosticPrivacy.ts";

test("保留步骤、故障码、排查编号、时间和重连参数", () => {
  const text = "12-27 10:08 connect lost_auto D-1842 [op=install sinceBeat=500ms] phase:manual_retry class:timeout";
  assert.equal(diagnosticText(text), text);
});

test("只保留完整的固定长故障码，仍遮盖凭据值、相似长串和随机串", () => {
  for (const code of [
    "market_download_authorize_timeout", "market_download_authorize_connect",
    "market_download_authorize_unknown", "install_quickapp_transfer_failed",
  ]) {
    const message = code + ": 操作失败";
    assert.equal(diagnosticText(message), message);
    assert.equal(diagnosticText(`x${code} ${code}_extra token=${code}`), "*** *** token=***");
  }
  assert.equal(diagnosticText("authkey_refresh_reconnect_stopped"), "authkey_refresh_reconnect_stopped");
  assert.equal(diagnosticText("x".repeat(32)), "***");
  assert.equal(diagnosticText("ab".repeat(32)), "***");
});

test("遮盖诊断文字中的联系方式、订单及蓝牙地址", () => {
  for (const sample of [
    "demo＠example.invalid", "（１３９）００００－００００", "+86 139-0000-0001",
    "AB:CD:EF:00:12:34", "ABCD.EF00.1234", "ABCDEF001234", "AB-CD-EF-00-12-34",
    "订单号：DEMO_001", "order_id=DEMO_002", "out_trade_no=DEMO_003",
  ]) {
    const safe = diagnosticText("lost " + sample + " 503");
    assert.match(safe, /^lost (?:[^ ]+=)?\*\*\* 503$/);
    assert.equal(diagnosticText(safe), safe);
  }
});

test("链接和凭据不会混入复制文本，保留后续诊断行", () => {
  const raw = [
    "login failed https://example.invalid/fixture?foo=fixture&bar=fixture",
    "connect Cookie: sid=fixture; other=fixture",
    "Authorization: Basic fixture", "Bearer fixture", "watch?code=fixture&state=fixture",
    'authKey=fixture {"access_token": "fixture with spaces"} pass\u200bword＝fixture',
    "install timeout 408",
  ].join("\n");
  const safe = diagnosticText(raw);
  assert.doesNotMatch(safe, /fixture|with spaces|example\.invalid/);
  assert.ok(safe.endsWith("install timeout 408"));
  assert.equal(diagnosticText(safe), safe);
});

test("短凭据不受大小写、空白、分隔符和 JSON 转义层数影响", () => {
  for (const key of [
    "Bearer", "bAsIc", "token", "access_token", "refresh_token", "Authorization", "cookie", "secret", "api_key", "session",
    "sid", "ssecurity", "beaconKey", "beacon_key", "ticket", "serviceToken", "service_token", "passToken", "pass_token", "authKey", "auth_key",
  ]) {
    for (const separator of [" ", "\t", ":", " = ", "："]) {
      const safe = diagnosticText(key + separator + "x!\nmarket_download_authorize_connect");
      assert.doesNotMatch(safe, /x!/);
      assert.ok(safe.endsWith("market_download_authorize_connect"));
    }
    let text = JSON.stringify({ [key]: 'stub1 "stub2", stub3' });
    for (let i = 0; i < 3; i++) {
      const safe = diagnosticText(text);
      assert.doesNotMatch(safe, /stub/);
      assert.equal(diagnosticText(safe), safe);
      text = JSON.stringify({ payload: text });
    }
  }
});

test("句号和 & 分隔的连续凭据分别遮盖，保留句末的工单号与快应用故障码", () => {
  for (const separator of ["。", "&"]) {
    for (const second of ["ssecurity secondStub", "ticket=secondStub", "sid secondStub"]) {
      const safe = diagnosticText("token firstStub" + separator + second);
      assert.doesNotMatch(safe, /Stub/);
      assert.ok(safe.includes(separator));
      assert.equal(diagnosticText(safe), safe);
    }
  }
  const text = "ticket D-1234。ticket=D-5678。install_quickapp_transfer_failed。";
  assert.equal(diagnosticText(text), text);
  assert.doesNotMatch(diagnosticText("token=firstStub&ticket=secondStub"), /Stub/);
  assert.doesNotMatch(diagnosticText("token=firstStub&ticket=D-5678。"), /D-5678/);
});

test("凭据 ticket 与排查工单号同屏时只保留完整的排查编号", () => {
  const codes = "ticket D-1234 market_download_authorize_timeout authkey_refresh_reconnect_stopped";
  const safe = diagnosticText(codes + String.raw` ssecurity oneStub beaconkey twoStub ticket 12345 sid sidStub {\"ticket\":\"threeStub\",\\"beaconkey\\":\\"fourStub\\"}`);
  assert.ok(safe.startsWith(codes));
  assert.doesNotMatch(safe, /Stub|12345/);
  assert.equal(diagnosticText("ticket=D-123456"), "ticket=D-123456");
  assert.doesNotMatch(diagnosticText("?ticket=D-123456"), /D-123456/);
  assert.doesNotMatch(diagnosticText("ticket D-1234suffix"), /D-1234/);
  assert.doesNotMatch(diagnosticText('ticket "D-1234x'), /D-1234/);
  assert.doesNotMatch(diagnosticText("ssecurity oneStub;beaconkey twoStub，ticket threeStub"), /Stub/);
});

test("截断前先遮盖跨越上报边界的联系方式", () => {
  const safe = diagnosticText("x".repeat(390) + " fixture@example.invalid").slice(0, 400);
  assert.ok(safe.endsWith(" ***"));
});
