import { test } from "node:test";
import assert from "node:assert/strict";
import { connectHintFor, isValidAuthkey, findCloudDevice, cloudRefreshFailure } from "./connectionMessages.ts";
import { createErrorMessages, loginMessage } from "./errorMessages.ts";

test("开始翻译时才读绑定状态，每次授权报错只记一次", () => {
  const reports: string[] = [];
  const { humanize, customInstallError } = createErrorMessages(() => bound, (_, code) => reports.push(code));
  let bound = false;
  assert.match(humanize("not_licensed", "install_paid"), /请先绑定/);
  bound = true;
  assert.match(humanize("not_licensed", "install_paid"), /当前账号没有/);
  assert.equal(customInstallError("not_licensed", "提示"), "提示");
  assert.deepEqual(reports, ["not_licensed", "not_licensed", "not_licensed"]);
});

test("主动取消优先于授权错误，两种入口均不上报", () => {
  const { humanize, customInstallError } = createErrorMessages(() => false, () => assert.fail());
  const error = "CANCELLED_BY_USER: not_licensed";
  assert.equal(humanize(error, "install"), "已取消本次安装");
  assert.equal(customInstallError(error, "提示"), "已取消本次安装");
});

test("登录错误优先解释账号问题，保留可读的首行", () => {
  assert.match(loginMessage("70016 timeout"), /账号或密码/);
  assert.equal(loginMessage("请重新登录\ntimeout"), "请重新登录");
});

test("密钥只接受32位十六进制，云端地址忽略大小写和空白", () => {
  assert.equal(isValidAuthkey("Af".repeat(16)), true);
  assert.equal(isValidAuthkey("0".repeat(31)), false);
  assert.equal(isValidAuthkey("G".repeat(32)), false);
  const device = { mac: "aa:bb" };
  assert.equal(findCloudDevice([{}, device], " AA: bb "), device);
  assert.equal(cloudRefreshFailure("XIAOMI_SESSION_EXPIRED: timeout"), "session_expired");
});

test("优先解释密钥和服务发现错误，未匹配时给出操作指引", () => {
  assert.match(connectHintFor("AUTHKEY_MISSING: BT_ADAPTER_OFF", "xiaomi"), /缺少设备密钥/);
  assert.match(connectHintFor("GATT_CONNECT_FAILED: discovery timeout", "xiaomi"), /蓝牙服务/);
  assert.match(connectHintFor("unknown", "xiaomi"), /连接新手机/);
});
