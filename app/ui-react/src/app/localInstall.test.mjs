import { test } from "node:test";
import assert from "node:assert/strict";
import { localCheckState, localTitle, freeDialId } from "./localInstall.ts";
import { installIssue } from "./installIssues.ts";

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
