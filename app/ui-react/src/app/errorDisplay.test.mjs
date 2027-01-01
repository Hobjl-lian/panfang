import assert from "node:assert/strict";
import { test } from "node:test";
import * as display from "./errorDisplay.ts";
import { MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN, QUICKAPP_LIMIT_TITLE } from "./errorMessages.ts";
import * as install from "./installIssues.ts";
import { pluginErrorText } from "../plugin/displayError.ts";
import { loadController } from "./controllerTestHarness.mjs";

const { humanize, connectHintFor } = loadController(["humanize", "connectHintFor"], {
  ...display, ...install, paidAfdianBound: true, diagReport() {}, console: { error() {} },
});
const forbidden = /操作失败，请重试|HTTP|private|\.rs:|https?:|Exception|code=|SHA-256|openId/i;

for (const [raw, expected, action] of [
  ["下载文件校验失败，请重试", /下载.*校验失败/, "retry"],
  ["文件校验失败（内容与服务端不一致）", /校验失败/, "retry"],
  ["文件解密失败", /无法解密/, "retry"],
  ["下载失败（HTTP 403）", /下载请求被拒绝/, "close"],
  ["install_session_not_ready: 设备会话未就绪", /设备还没准备好/, "connect"],
  ["install_target_changed: 所选设备连接已变化", /原来的设备连接已变化/, "connect"],
  ["install_target_changed: 无法确认重连后的设备与原设备一致，安装已停止", /是否还是原来的设备/, "connect"],
  ["暂时无法读取手环硬件型号和固件，请重连后再安装本地原生应用", /准确型号或系统版本/, "connect"],
  ["当前设备暂不支持表盘原生应用", /不支持原生应用/, "close"],
  ["设备品牌已变化，请刷新后再试", /品牌已变化/, "close"],
  ["试用包不适配当前设备", /试用版不适配/, "close"],
  ["不是有效的 vivo 快应用包", /vivo 快应用包/, "choose"],
  ["快应用格式有误", /快应用.*格式错误/, "choose"],
  ["表盘格式有误", /表盘文件的格式/, "choose"],
  ["无法识别 vivo 表盘", /vivo 表盘文件/, "choose"],
  ["快应用格式错误", /快应用.*格式错误/, "choose"],
  ["表盘编号不匹配", /表盘编号.*不一致/, "close"],
  ["原生应用需要核对固件", /核对.*系统版本/, "connect"],
  ["盘坊安装信息与官方版本不符，请从官方夸克分享重新下载安装", /重新安装官方版盘坊/, "close"],
  ["不支持此资源包格式，请使用 Corona 版本 1 清单", /格式版本/, "choose"],
  ["资源包压缩文件损坏或格式错误", /压缩文件.*损坏/, "choose"],
  ["资源包素材损坏或校验失败", /素材校验失败/, "choose"],
  ["设备已切换，请重新选择文件", /选择文件时设备已切换/, "choose"],
  ["资源包背景模式或配置无效", /背景设置/, "choose"],
  ["资源包主题编号无效", /主题设置/, "choose"],
  ["timed out waiting for install prepare response", /准备安装/, "connect"],
  ["install connection interrupted: SAR link aborted", /传输中断/, "connect"],
  ["安装失败：安装失败：手表拒绝安装，请检查剩余空间，并确认这款快应用支持当前手表", /手表拒绝安装.*快应用/, "manage"],
  ["第 2/3 个表盘 安装失败：安装失败：手表拒绝安装，可能是空间不足或与已装表盘冲突。", /^第 2\/3 个表盘安装失败：手表拒绝安装.*冲突/, "manage"],
  ["第 1/2 个应用安装失败：传输中断，手表在准备阶段没有回复。请重新连接手表后重试", /^第 1\/2 个应用安装失败：传输中断.*准备阶段/, "connect"],
  ["第 3/4 个表盘 安装失败：连接断开，安装没有完成。请重连后重试", /^第 3\/4 个表盘安装失败：传输中断/, "connect"],
  ["已安装 1/3 个。设备品牌已变化", /^已安装 1\/3 个。设备品牌已变化/, "close"],
]) {
  test("多入口翻译并保留下一步 " + raw, () => {
    const error = new Error(raw + "\n/private/test.rs:42");
    const msg = humanize(error, "install_paid", true);
    assert.match(msg, expected);
    const issue = install.installIssue(msg);
    assert.equal(issue?.action, action);
    assert.ok(issue.hint.length > 4);
    assert.deepEqual(issue, install.installIssue(error));
    assert.doesNotMatch(display.issueText(issue) + pluginErrorText(error), forbidden);
  });
}

function installationSheet(installError, installSource = "market") {
  return loadController(["installErrorText", "isQuickAppLimit", "installNeedsDiagnosis", "fileIssue",
    "installHasLocalFix", "installRecovery", "hideInstallSmartDiag"], {
    ...install, MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN, QUICKAPP_LIMIT_TITLE,
    installSheetPhase: "error", installError, installSource, installKindRef: { current: "watchface" },
    marketTarget: { current: {} }, localInstall: {}, paidTarget: { current: {} }, customInstallTaskRef: {}, paidBatchIssue: () => null,
    isDeviceConnected: true, resourceKind: () => "native_bin", retryInstall() {},
  });
}

test("凭证响应异常保留智能排查，明确超时和连接失败可重试", () => {
  const reports = [];
  const { humanize } = loadController(["humanize"], { diagReport: (_, code) => reports.push(code) });
  for (const [error, reason, expected] of [
    ["market_download_authorize_timeout: 获取下载凭证失败", "timeout", /获取下载凭证超时/],
    ["download_authorize_body_timeout: 读取下载凭证响应超时", "timeout", /获取下载凭证超时/],
    ["market_download_authorize_connect: 获取下载凭证失败", "connect", /切换手机网络/],
    ["market_download_authorize_unknown: 获取下载凭证失败", "unknown", /一键智能排查/],
    ["download_authorize_json_failed: 下载凭证响应格式异常（HTTP 200）", "unknown", /一键智能排查/],
    ["download_authorize_body_failed: 读取下载凭证响应失败", "unknown", /一键智能排查/],
    ["第 2/3 个表盘 安装失败：download_authorize_missing_url: 响应缺少下载地址", "unknown", /^第 2\/3 个表盘.*一键智能排查/],
  ]) {
    for (const source of error.startsWith("market_") ? ["market"] : ["market", "paid"]) {
      const message = humanize(new Error(error), "install_" + source);
      assert.match(message, expected);
      assert.match(message, /下载还没开始/);
      assert.doesNotMatch(message, forbidden);
      assert.deepEqual(reports.splice(0), ["market_download_authorize_" + reason]);
      const sheet = installationSheet(message, source);
      assert.equal(sheet.hideInstallSmartDiag, false);
      assert.equal(sheet.installRecovery?.kind, reason === "unknown" ? undefined : "install");
    }
    assert.doesNotMatch(pluginErrorText(new Error(error)), forbidden);
  }
});

test("手环剩余容量小数不会触发单文件限制，清理入口保留", () => {
  for (const size of ["1.4", "2.4", "3.4", "14.4"]) {
    for (const prefix of ["", "install_low_storage: "]) {
      const error = prefix + "手环剩余空间不足（约 " + size + " MB，该原生应用需要约 18.4 MB），请先在管理页删除不需要的表盘再试";
      const message = humanize(error, "install_market");
      assert.ok(message.startsWith("手环剩余空间不足（约 " + size + " MB"));
      assert.equal(installationSheet(message).installRecovery?.kind, "manage");
    }
  }
  assert.equal(install.installIssue("剩余 2.4 MB"), null);
  assert.match(install.installIssue("单个文件超过 4 MB")?.reason, /单个文件超过 4 MB/);
});

test("设备信息读取超时引导靠近设备并确认蓝牙连接", () => {
  for (const error of ["DEVICE_INFO_TIMEOUT", "安装失败：DEVICE_INFO_TIMEOUT: 读取设备信息超时，请保持设备连接后再试", "设备响应超时"]) {
    const message = humanize(error, "install_paid");
    assert.match(message, /靠近手机.*蓝牙连接正常/);
    assert.equal(installationSheet(message).installRecovery?.kind, "install");
  }
});

test("精准提示和专用安装提示只记录一次原始失败，重复渲染不重复记录", () => {
  const reports = [];
  const { humanize, customInstallError } = loadController(["humanize", "customInstallError"], {
    ...display, ...install, paidAfdianBound: true, diagReport: (...args) => reports.push(args), console: { error() {} },
  });
  for (const [step, raw, expected, code] of [
    ["install_market", "下载文件校验失败，请重试", /下载.*校验失败/, "download_checksum"],
    ["install_paid", "第 2/3 个表盘 安装失败：文件校验失败（内容与服务端不一致）", /第 2\/3 个表盘.*校验失败/, "download_checksum"],
    ["install_paid", "安装失败：安装失败：文件解密失败", /无法解密/, "decrypt_failed"],
    ["install", "下载失败（HTTP 403）", /下载请求被拒绝/, "download_forbidden"],
    ["install", "download_forbidden: HTTP 403", /下载请求被拒绝/, "download_forbidden"],
    ["paid_list", "HTTP 403", /未获许可/, "http_403"],
    ["install_local", "设备型号或固件已变化，请重新选择安装包", /系统版本已变化/, "device_mismatch"],
    ["pick_file", "设备固件版本已变化，请重新确认", /系统版本已变化/, "device_mismatch"],
    ["install", "firmware_mismatch", /不适配.*系统版本/, "firmware_mismatch"],
    ["install", "未能读取精确型号与固件", /准确型号或系统版本/, "other"],
    ["install", "快应用包名不匹配", /所选快应用不一致/, "quickapp_package_mismatch"],
    ["install", "client_upgrade_required", /更新到最新版本/, "client_upgrade_required"],
    ["install", "watchface install failed: VerifyFailed", /没通过/, "dial_verify_failed"],
  ]) {
    const source = raw + "\ncontext: test";
    const error = new Error(source);
    const message = humanize(error, step);
    assert.match(message, expected);
    assert.doesNotMatch(message, /context: test/);
    install.installIssue(message);
    install.installIssue(message);
    assert.deepEqual(reports.splice(0), [[step, code, source]]);
    if (step.startsWith("install") && code !== "dial_verify_failed") {
      assert.equal(customInstallError(error, "专用提示", step), "专用提示");
      assert.deepEqual(reports.splice(0), [[step, code, source]]);
    }
  }
  assert.match(humanize({ code: "download_forbidden", httpStatus: 403 }, "install"), /下载请求被拒绝/);
  assert.deepEqual(reports.splice(0), [["install", "download_forbidden", "download_forbidden HTTP 403"]]);
  for (const raw of ["CANCELLED_BY_USER: 已取消安装", "安装失败：cancelled: HTTP 403", "用户取消安装：文件解密失败"]) {
    assert.match(humanize(raw, "install_paid"), /已取消/);
    assert.match(customInstallError(raw, "原提示"), /已取消/);
    assert.match(install.installErrorMessage(raw, true, assert.fail), /已取消/);
  }
  assert.deepEqual(reports, []);
});

test("vivo 免费和已购表盘回执超时，安装页保留重启和禁止切换提醒及多包序号", () => {
  const timeout = "安装未确认，手表没有及时回复。请先重启手表，暂时不要切换表盘，确认表盘列表稳定后再重试";
  for (const [step, raw, expected] of [
    ["install_market", "安装失败：安装失败：" + timeout, /^安装未确认/],
    ["install_paid", "第 2/3 个表盘 安装失败：安装失败：" + timeout, /^第 2\/3 个表盘：安装未确认/],
    ["install_paid", "第 2/2 个表盘 安装未确认：手表上已出现这张表盘，但没收到安装完成的结果。请先重启手表，暂时不要切换表盘；重新安装会先删除它再装", /^第 2\/2 个表盘：安装未确认.*已出现/],
    ["install", "已安装 1/3 个。安装失败：vivo_install:result_timeout (dial)", /^已安装 1\/3 个。安装未确认/],
    ["install_paid", "第 1/2 个表盘 安装失败：Vivo dial install response not received", /^第 1\/2 个表盘：安装未确认/],
  ]) {
    const message = humanize(new Error(raw), step);
    assert.match(message, /先重启手表.*暂时不要切换表盘/);
    assert.equal(pluginErrorText(raw), message);
    const issue = install.installIssue(message);
    assert.deepEqual(issue, install.installIssue(raw));
    assert.match(issue.reason, expected);
    assert.match(issue.hint, /先重启手表.*暂时不要切换表盘/);
    assert.doesNotMatch(display.issueText(issue), /安装失败|请先在手表上查看/);
    assert.equal(issue.pending, true);
    assert.equal(issue.action, "manage");
  }
});

test("替换中断按真实卸载状态和备份分别给出恢复入口，未留存时不承诺恢复", () => {
  const raw = "dial_replacement_interrupted: 旧表盘已从手表卸载。重连后可到作品详情点「恢复旧版到手表」，或重试安装新版。";
  const shown = install.installIssue(humanize(raw, "install"));
  assert.match(shown.reason, /旧表盘已从手表卸载。新版未装成功。本机保留了旧表盘备份/);
  assert.match(shown.hint, /作品详情.*恢复旧版到手表/);
  assert.equal(shown.action, "close");
  const missing = display.specificIssue("dial_replacement_interrupted: 请在手表上确认旧表盘是否仍在。重连后请重试安装新版。");
  assert.doesNotMatch(display.issueText(missing), /已卸载|备份|恢复旧版/);
});

test("传完才断开或最终回执超时先核实，不能直接重试", () => {
  for (const raw of ["timed out waiting for install result", "install result message missing",
    "install_result_unknown: install connection interrupted: channel closed",
    "安装失败：安装失败：安装未确认，手表没有及时回复。请先查看手表上的应用列表，确认没装上再重试",
    "第 2/2 个应用 安装失败：vivo_install:result_timeout (quickapp)",
    "dial_replacement_interrupted: 旧表盘已从手表卸载。install_result_unknown: 本机保留了旧表盘备份。"]) {
    const issue = install.installIssue(humanize(raw, "install"));
    assert.equal(issue.pending, true, raw);
    assert.doesNotMatch(issue.reason, /安装失败/);
    assert.equal(issue.action, "manage");
    assert.match(display.issueText(issue), /传输已完成.*手表.*避免重复安装/);
  }
  const found = install.installIssue(humanize("第 2/2 个表盘 安装未确认：手表上已出现这张表盘，但没收到安装完成的结果。", "install_paid"));
  assert.match(found.reason, /第 2\/2 个表盘.*已出现/);
  assert.match(found.hint, /不要切换表盘/);
});

test("订单激活、插件列表、下载许可与通用入口优先更新，不误判为网络或订单问题", () => {
  for (const error of ["client_upgrade_required", "HTTP 426", "download_authorize_json_failed: 下载凭证响应格式异常（HTTP 426）",
    { status: "error", httpStatus: 426, message: "network" }, { code: "client_upgrade_required" }]) {
    for (const fn of [humanize, display.guideUpgrade, display.orderClaimError, pluginErrorText])
      assert.equal(fn(error), display.upgradeText);
  }
  assert.equal(display.needsUpgrade("bridge.rs:426"), false);
  assert.equal(install.installIssue(display.upgradeText).action, "update");
});

test("vivo 仅有真实绑定冲突才引导核对绑定", () => {
  for (const [raw, expected] of [["手表未响应绑定握手（5 秒超时）", /没有及时回应/],
    ["解析绑定握手回包失败", /读懂手表的回复/], ["手表拒绝绑定握手: code=5", /拒绝了连接/],
    ["解析绑定信息回包失败", /读懂手表的回复/]]) {
    const text = connectHintFor(raw, "vivo");
    assert.match(text, expected);
    assert.doesNotMatch(text, /绑定信息和本机对不上|code=/);
  }
  assert.match(connectHintFor("连接被拒：手表的绑定信息与预期不一致", "vivo"), /绑定信息和本机对不上/);
  assert.match(humanize("暂时无法核对设备上的应用清单，已暂停卸载，请重新连接后再试", "uninstall"), /已暂停卸载.*重新连接/);
});

test("留档损坏、解密、解析与读取失败均不归咎于安装来源", () => {
  assert.match(display.archiveIssue("archive_missing").reason, /没有.*留档/);
  for (const [raw, expected] of [["留档数据损坏", /已损坏/], ["本地文件为空", /已损坏/],
    ["本地留档无法解密", /解密/], ["archive_parse_failed: unsupported", /解析/], ["读取留档失败", /读取/]]) {
    const issue = display.archiveIssue(raw + " /private");
    assert.match(issue.reason, expected);
    assert.doesNotMatch(display.issueText(issue), /非盘坊安装|private/);
  }
});

test("景深区分内存、组件与照片，技术错误不外露", () => {
  assert.match(display.depthError("抠图失败: OutOfMemoryError"), /内存不足/);
  assert.match(display.depthError("抠图失败: ONNX Runtime exception"), /组件运行异常/);
  assert.match(display.depthError("抠图失败: 照片无法解码"), /照片打不开/);
  for (const raw of ["HTTP 500", "错误：TypeError at /private", "读取失败 https://test.invalid",
    "异常 C:\\private\\work", "失败：设备返回错误码 998", "Exception", "读取失败：token=secret"]) {
    assert.equal(display.safeMessage(raw, "请稍后重试"), "请稍后重试");
    assert.doesNotMatch(pluginErrorText(raw) + display.depthError(raw), forbidden);
  }
});

test("授权失败优先解释服务返回的原因，未知异常不照抄", () => {
  assert.match(display.bindingError({ status: "error", message: "授权超时，请回到 App 重新发起" }), /已过期.*重新授权/);
  assert.match(display.bindingError({ status: "error", message: "绑定功能暂不可用" }), /暂不可用/);
  assert.doesNotMatch(display.bindingError({ message: "授权失败 token=secret" }), /secret/);
});

test("手动刷新时显示部分信息读取失败，已换设备时不打扰新设备", async () => {
  const messages = [];
  let active = true;
  const ctx = loadController(["refreshDeviceDetails"], {
    connected: { current: { addr: "watch" } }, deviceBusy: { current: false },
    invoke: async () => ({ busy: false }), isActiveConnection: () => active,
    probeDeviceStatus: async manual => assert.equal(manual, true),
    invalidateStorage() {}, refreshQuickApps: async () => [],
    refreshDials: async () => false,
    showToast: message => messages.push(message),
  });
  await ctx.refreshDeviceDetails();
  assert.match(messages[0], /部分设备信息未能刷新/);
  ctx.refreshDials = async () => { active = false; return false; };
  await ctx.refreshDeviceDetails();
  assert.equal(messages.length, 1);
});

test("壁纸素材缺失提示用户重新获取，不带出文件名或错误原文", async () => {
  for (const result of [{ enabled: false, code: "assets" }, { enabled: true, missing: ["/private.png"] }]) {
    let message;
    const reports = [];
    const ctx = loadController(["loadGenPlan"], {
      diagReport: (...args) => reports.push(args),
      invoke: async () => result,
      setGenPlan: plan => assert.equal(plan, null),
      setGenPlanError: value => message = value,
    });
    await ctx.loadGenPlan("dial", 100, 100, null, () => false);
    assert.deepEqual(reports, [["wallpaper", "asset_download", "missing assets"]]);
    assert.match(message, /素材下载失败.*检查网络/);
    assert.doesNotMatch(message, forbidden);
  }
});

test("插件接管前读不到本机列表时暂停，不冒充未安装", async () => {
  const notices = [];
  const ctx = loadController(["runPhase4PreInstall"], {
    missingRequirement: () => null,
    normalizeResourcePluginExt: () => ({ pluginInstall: {}, bundledResources: [] }),
    fetchInstalledPlugins: async () => { throw Error("HTTP 500"); },
    showToast: message => notices.push(message),
  });
  const result = await ctx.runPhase4PreInstall({ hasEntityPackage: true });
  assert.equal(result.proceedNative, false);
  assert.match(notices[0], /无法读取本机插件列表/);
  assert.doesNotMatch(notices[0], /未安装|HTTP/);
});

test("更新提示只在处理错误时触发检查，重复渲染不触发", () => {
  const events = [];
  const previous = globalThis.window;
  try {
    globalThis.window = { dispatchEvent: event => events.push(event.type) };
    const message = display.guideUpgrade({ status: "error", httpStatus: 426 });
    assert.equal(install.installIssue(message).action, "update");
    assert.equal(install.installIssue(message).action, "update");
    assert.deepEqual(events, ["panfang-upgrade-required"]);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
