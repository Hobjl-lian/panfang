import { test } from "node:test";
import assert from "node:assert/strict";

test("仅主窗口已确认的模块请求使用一次性授权，且确认与安装指向同一文件", async () => {
  const calls = [];
  const value = crypto.randomUUID();
  globalThis.__TAURI__ = {
    core: {
      async invoke(command, args) {
        calls.push({ command, args });
        if (command === "issue_high_risk_write_approval") return { approvalToken: value };
        return { taskId: "demo" };
      },
    },
  };
  try {
    const { enqueueCanopusModuleInstall } = await import("../resourceInstallBridge.ts");
    const request = {
      source: "local", deviceAddr: "test", deviceCode: "xmb10p", firmwareVersion: "1.0",
      resourceId: "demo", packageKind: "canopus_module", name: "示例模块", archiveSha256: "a".repeat(64),
    };
    assert.equal((await enqueueCanopusModuleInstall(request, true)).ok, true);
    assert.deepEqual(calls.map(call => call.command), ["issue_high_risk_write_approval", "plugin_enqueue_canopus_install"]);
    const [approval, queued] = calls;
    assert.equal(approval.args.resourceName, queued.args.name);
    assert.equal(approval.args.resourceSha256, queued.args.archiveSha256);
    assert.equal(approval.args.addr, queued.args.deviceAddr);
    assert.equal(approval.args.firmware, queued.args.firmwareVersion);
    assert.equal(queued.args.approvalToken, value);
    calls.length = 0;
    await enqueueCanopusModuleInstall(request);
    await enqueueCanopusModuleInstall({ ...request, pluginId: "demo" }, true);
    await enqueueCanopusModuleInstall({ ...request, packageKind: "resource_pack" }, true);
    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => call.command === "plugin_enqueue_canopus_install" && !call.args.approvalToken));
  } finally {
    delete globalThis.__TAURI__;
  }
});
