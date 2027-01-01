import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLocalTargets, moduleName } from "./localTargets.ts";
import { installIssue, purchaseIssue, translatedInstallMessage } from "./installIssues.ts";

const device = { deviceCode: "xmb10", deviceLabel: "小米手环 10", firmwareVersion: "03.01.028" };
const target = "xiaomi-band-10-03.01.028";

test("模块缺少清单时拦截，资源包缺少清单时提示后允许导入", () => {
  assert.equal(checkLocalTargets(true, [], device).error, "模块缺少必要的设备信息，请向作者获取完整版本");
  assert.equal(checkLocalTargets(false, [], device).notice, "作者未注明适用的设备和系统版本，导入后可能无法正常显示。");
});

test("公开机型逐一精确核对，Pro、eSIM 和同屏型号不可互换", () => {
  const models = {
    xmb9: "xiaomi-band-9", xmb9nfc: "xiaomi-band-9", xmb9p: "xiaomi-band-9-pro",
    xmb10: "xiaomi-band-10", xmb10nfc: "xiaomi-band-10-nfc", xmb10p: "xiaomi-band-10-pro",
    xmb11: "xiaomi-band-11", xmb11nfc: "xiaomi-band-11-nfc",
    xmrw5: "redmi-watch-5", xmrw5xring: "redmi-watch-5-xring", xmrw6: "redmi-watch-6",
  };
  for (const [deviceCode, model] of Object.entries(models)) {
    for (const other of Object.values(models)) {
      const result = checkLocalTargets(true, [other + "-03.01.028"], { ...device, deviceCode });
      if (model === other || model === other + "-nfc") assert.equal(result.notice, "已核对支持当前设备和系统版本");
      else assert.equal(result.error, "这个文件不支持你的小米手环 10");
    }
  }
  assert.ok(checkLocalTargets(false, [target], { ...device, deviceCode: "xmb10suffix" }).error);
  assert.ok(checkLocalTargets(false, [target + "x"], device).error);
});

for (const series of [10, 11]) {
  test(`手环 ${series} NFC 同时接受通用与专属目标，缓存和支持版本遵循同一规则`, () => {
    const model = "xiaomi-band-" + series;
    const plain = { ...device, deviceCode: "xmb" + series };
    const nfc = { ...plain, deviceCode: plain.deviceCode + "nfc" };
    const generic = model + "-" + device.firmwareVersion;
    const exclusive = model + "-nfc-" + device.firmwareVersion;
    for (const module of [true, false]) {
      for (const targetId of [generic, exclusive]) {
        const cached = { ...nfc, targetId, firmwareVersion: "" };
        for (const file of [generic, exclusive]) {
          assert.equal(checkLocalTargets(module, [file], nfc).version, device.firmwareVersion);
          assert.equal(checkLocalTargets(module, [file], cached).version, device.firmwareVersion);
        }
        assert.ok(checkLocalTargets(module, [exclusive], { ...plain, targetId, firmwareVersion: "" }).error);
        assert.ok(checkLocalTargets(module, [exclusive], plain).error);
        const targets = [model + "-1.0", model + "-nfc-2.0", model + "-nfc-1.0", model + "-pro-3.0"];
        assert.equal(checkLocalTargets(module, targets, cached).error, "当前系统版本是 03.01.028，这个文件仅支持 1.0、2.0");
        assert.equal(checkLocalTargets(module, targets, plain).error, "当前系统版本是 03.01.028，这个文件仅支持 1.0");
      }
    }
  });
}

test("版本逐字比较，保留前导零，提示只列出当前机型支持的不同版本", () => {
  assert.equal(checkLocalTargets(false, [
    "xiaomi-band-10-3.1.28", "xiaomi-band-10-3.1.28", "xiaomi-band-10-03.01.029",
    "xiaomi-band-10-pro-03.01.028", "xiaomi-band-10-03.01.028 ", "xiaomi-band-10-03.01",
  ], device).error, "当前系统版本是 03.01.028，这个文件仅支持 3.1.28、03.01.029、03.01");
});

test("手环升级后按本次连接的固件核对，旧快照不能放行旧文件或拦截新文件", () => {
  const upgraded = { ...device, firmwareVersion: "03.01.029", targetId: target };
  for (const module of [true, false]) {
    assert.equal(checkLocalTargets(module, ["xiaomi-band-10-03.01.029"], upgraded).version, "03.01.029");
    assert.equal(checkLocalTargets(module, [target], upgraded).error, "当前系统版本是 03.01.029，这个文件仅支持 03.01.028");
  }
});

test("已识别的机型优先使用实时信息，未识别的机型只参考固件一致的快照", () => {
  const pro = "xiaomi-band-10-pro-03.01.028";
  assert.ok(checkLocalTargets(true, [pro], { ...device, targetId: pro }).error);
  assert.equal(checkLocalTargets(true, [target], { ...device, targetId: "bad" }).version, device.firmwareVersion);
  const unknown = { ...device, deviceCode: "unknown", targetId: target };
  assert.equal(checkLocalTargets(true, [target], unknown).version, device.firmwareVersion);
  assert.ok(checkLocalTargets(true, [target], { ...unknown, firmwareVersion: "03.01.029" }).error);
  assert.ok(checkLocalTargets(true, [target], { ...unknown, targetId: "bad" }).error);
});

test("只规范官方模块名称，作者原名保持不变", () => {
  assert.equal(moduleName("corona", "corona"), "Corona");
  assert.equal(moduleName("corona", "author"), "corona");
  assert.equal(moduleName("My Corona", "corona"), "My Corona");
});

test("设备回复、适配和三种大小限制各自提示，重复分类保持原意", () => {
  for (const [input, expected] of [
    ["该模块已安装并正在运行，无需重复安装", "无需重复安装"],
    ["该模块正在运行，请先在设备页停用并重启手环后再更新", "停用并重启"],
    ["手环未接受安装，请在设备页检查模块状态后重试", "检查模块状态"],
    ["手环没有及时回复，请先在设备页查看模块是否已经安装", "查看是否已装好"],
    ["Canopus request timed out", "查看是否已装好"],
    ["模块不支持当前机型或系统版本", "不支持当前机型或系统版本"],
    ["资源包文件不能超过 35 MiB", "35 MB"],
    ["模块内单个素材不能超过 4 MiB", "单个文件超过 4 MB"],
    ["模块内的程序文件格式无效或超过 4 MiB，请重新下载", "格式无效或超过 4 MB"],
    ["资源包解压后的总大小不能超过 64 MiB", "解压后总大小超过 64 MB"],
  ]) {
    const issue = installIssue(input);
    assert.ok(issue?.reason.includes(expected), input);
    assert.deepEqual(installIssue(issue.reason), issue);
  }
});

test("保留已翻译的 vivo、Canopus 和 Corona 提示，拒绝原始路径", () => {
  for (const text of [
    "手表拒绝安装，请检查剩余空间，并确认这款快应用支持当前手表",
    "安装未确认，手表没有及时回复。请先查看手表上的应用列表，确认没装上再重试",
    "传输中断，手表在准备阶段没有回复。请重新连接手表后重试",
    "请先在手环安装 Corona 主题引擎",
    "暂时无法确认 Canopus 状态。请切到激活表盘点 Run 后重试。若未安装，请到扩展中查看运行环境。",
  ]) {
    assert.equal(translatedInstallMessage(new Error(text)), text);
    assert.equal(translatedInstallMessage("安装失败：" + text), text);
    assert.equal(translatedInstallMessage(text + " /private"), undefined);
  }
});

test("未购买与撤权共用错误编号时优先看具体原因", () => {
  assert.equal(purchaseIssue("没有该产品的授权（license_revoked）", true), "当前账号没有这件作品，请确认购买时使用的账号");
  assert.match(purchaseIssue("没有该产品的授权（license_revoked）", false), /请先绑定/);
  assert.match(purchaseIssue("该授权已被回收（license_revoked）", true), /联系作者或客服/);
});
