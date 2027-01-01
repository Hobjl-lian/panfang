import { test } from "node:test";
import assert from "node:assert/strict";
import { localCheckState, localTitle, freeDialId } from "./localInstall.ts";
import { installErrorMessage, installIssue, missingPurchase } from "./installIssues.ts";

const dial = { kind: "watchface", originalId: "existing", isNativeApp: false };
test("小米表盘读取期间与失败时不放行，只有确定同款才给替换选项", () => {
  assert.equal(localCheckState(dial, false, null, false), "checking");
  assert.equal(localCheckState(dial, false, null, true), "failed");
  assert.equal(localCheckState(dial, false, ["existing"], true), "failed");
  assert.equal(localCheckState(dial, false, ["other"], false), "ready");
  assert.equal(localCheckState(dial, false, ["existing"], false), "conflict");
  assert.equal(localCheckState({ ...dial, originalId: null }, false, [], false), "unknown");
});

test("独立识别原生、快应用和 vivo 表盘，未识别包一律拦截", () => {
  assert.equal(localCheckState({ ...dial, isNativeApp: true }, false, null, false), "ready");
  assert.equal(localCheckState({ ...dial, kind: "quickapp" }, false, null, false), "ready");
  assert.equal(localCheckState({ ...dial, originalId: null }, true, null, false), "ready");
  for (const vivo of [true, false]) assert.equal(localCheckState({ ...dial, kind: "unknown" }, vivo, [], false), "unknown");
});

test("保留两份不会使用已有编号，连续碰撞也不返回冲突值", () => {
  const candidates = ["a", "b", "c"];
  assert.equal(freeDialId(["a", "b"], () => candidates.shift()), "c");
  assert.equal(freeDialId(["a"], () => "a"), undefined);
});

test("作品名优先，读不到有效名称才使用无后缀的文件名", () => {
  assert.equal(localTitle({ kind: "watchface", watchfaceName: " 晴空 " }, "ci-10-28+33.v131329.bin"), "晴空");
  assert.equal(localTitle({ kind: "quickapp", appName: "清单" }, "app.rpk"), "清单");
  assert.equal(localTitle({ kind: "watchface", watchfaceName: "000000" }, "目录/晴空.bin"), "晴空");
});

test("坏包提示按原因区分，不回显路径，二次处理仍保留原意", () => {
  for (const [input, expected] of [
    ["Invalid zip archive", "损坏"], ["非法路径", "不安全"], ["路径越界", "不安全"],
    ["表盘压缩包内编号不一致或缺少有效表盘文件，已停止安装", "编号不一致"],
    ["重复路径", "重复"], ["保留目录冲突", "保留"], ["缺少素材", "素材"],
    ["清单缺失", "缺少必要的清单"], ["清单解析错误", "清单格式"], ["模块损坏", "模块文件"],
    ["机型不匹配", "机型"], ["固件不匹配", "固件"], ["空文件", "为空"],
    ["超过 35 MiB", "35 MB"], ["确认后文件变化", "已变化"], ["Permission denied", "权限"],
  ]) {
    const issue = installIssue(new Error(input + " /example/private/test.bin"));
    assert.ok(issue?.reason.includes(expected), input);
    assert.doesNotMatch(issue.reason + issue.hint, /private|test.bin/);
    assert.deepEqual(installIssue(issue.reason), issue);
  }
  assert.equal(installIssue("设备已断开"), null);
});

test("快应用安装失败只上报一次，安装页再次分类时保留试用进度和对应提示", () => {
  for (const [code, reason, hint, errors] of [
    ["quickapp_invalid", /无法识别.*重新下载/, /联系作者检查安装包/, [
      "快应用安装包的包名无效", "无法识别快应用", "无法识别小米快应用，请重新下载安装包",
      "小米快应用的应用信息无效，请重新下载安装包", "小米快应用缺少应用信息，请重新下载安装包",
    ]],
    ["quickapp_package_mismatch", /与所选快应用不一致/, /重新下载.*联系作者/, [
      "快应用安装包的包名不匹配", "快应用包名不匹配",
    ]],
    ["quickapp_brand_mismatch", /不适用于当前设备品牌/, /品牌.*下载对应版本/, [
      "该快应用与当前设备品牌不匹配",
    ]],
  ]) {
    for (const raw of errors) {
      const reports = [];
      const message = installErrorMessage(new Error(raw), true, value => reports.push(value));
      assert.match(message, reason, raw);
      const issue = installIssue(message);
      assert.equal(issue.code, code);
      assert.match(issue.hint, hint);
      assert.doesNotMatch(message + issue.hint, /连接|空间|包名/);
      assert.deepEqual(installIssue(raw), issue);
      assert.deepEqual(installIssue("压缩包清单解析错误：" + raw + " /private/test.rpk"), issue);
      const progress = "已安装 2/3 个。" + message;
      assert.deepEqual(installIssue(progress), { ...issue, reason: progress });
      assert.deepEqual(reports, [code]);
    }
  }
});

test("授权优先于快应用检查，手机更新和其他安装错误不产生快应用诊断", () => {
  const reports = [];
  const message = (raw, bound = true) => installErrorMessage(raw, bound, code => reports.push(code));
  const denied = "没有该产品的授权（license_revoked）：快应用包名不匹配";
  assert.equal(message(denied), missingPurchase);
  assert.match(message(denied, false), /请先绑定/);
  for (const raw of ["APK_SIGNATURE_MISMATCH", "签名或包名校验不通过", "包名无效"]) {
    assert.equal(installIssue(raw), null);
    assert.equal(message(raw), undefined);
  }
  assert.equal(message("清单解析错误"), "安装包清单格式有误");
  assert.equal(message("请先在手环安装 Corona"), "请先在手环安装 Corona");
  assert.deepEqual(reports, ["not_licensed", "not_licensed", "other", "other"]);
});
