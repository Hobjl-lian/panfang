import { test } from "node:test";
import assert from "node:assert/strict";
import { grantRequirement, verifiedInstaller } from "../paidAuthorization.ts";
import type { InstalledPluginInfo } from "../types.ts";

const grant = {
  product_id: "product", plugin_id: "installer", ok: true, plugin_version_id: "release",
  plugin_sha256_plain: "a".repeat(64), plugin_version: "1", plugin_name: "示例插件",
  resource_kind: "watchface", manifest_id: "example", ext: { pluginId: "installer" },
};

test("授权须同时匹配作品、审核版本和插件，不允许按名称补配", () => {
  const required = grantRequirement(grant, "product", "installer");
  for (const invalid of [{ ok: false }, { product_id: "different" }, { ext: {} },
    { plugin_id: "different" }, { plugin_sha256_plain: "" }, { plugin_version_id: "" }]) {
    assert.throws(() => grantRequirement({ ...grant, ...invalid }, "product", "installer"));
  }
  const local = {
    pluginId: "local", enabled: true, loaded: true, status: "running", blocked: false, manifest: { id: "example" },
    name: "示例插件", packageSha256: grant.plugin_sha256_plain,
  } as InstalledPluginInfo;
  assert.equal(verifiedInstaller(grant, required, [local], "local"), local);
  for (const changed of [{ pluginId: "other" }, { enabled: false }, { blocked: true },
    { loaded: false }, { status: "waiting_runtime" }, { status: "installed" },
    { packageSha256: "b".repeat(64) }, { manifest: { ...local.manifest, id: "another" } }]) {
    assert.throws(() => verifiedInstaller(grant, required, [{ ...local, ...changed }], "local"));
  }
  assert.throws(() => verifiedInstaller({ ...grant, plugin_version_id: "changed" }, required, [local], "local"));
});

import { redeemPaidInstaller } from "../paidAuthorization.ts";

test("许可保留五秒余量，过期先续准备再兑换，充足时只兑换一次", async () => {
  for (const expires of [94, 95, 96]) {
    const initial = { ...grant, delivery_permit: "initial", delivery_permit_expires_at: expires,
      delivery_config_digest: "config", min_runtime: { canopusFrameworkRevision: 3 } };
    const calls: unknown[] = [];
    await redeemPaidInstaller(initial, async (prepare, permit) => {
      calls.push([prepare, permit]);
      return { ...initial, delivery_permit: "renewed", delivery_permit_expires_at: 180 };
    }, () => 90000);
    assert.deepEqual(calls, expires > 95 ? [[false, "initial"]] : [[true, undefined], [false, "renewed"]]);
  }
});

test("续准备发现作品、插件或运行环境变化时，不消耗正式许可", async () => {
  const initial = { ...grant, delivery_permit: "first", delivery_permit_expires_at: 90,
    delivery_config_digest: "snapshot", min_runtime: { canopusFrameworkRevision: 3 } };
  for (const patch of [{ delivery_config_digest: "new" }, { plugin_id: "new" }, { plugin_version_id: "new" },
    { plugin_sha256_plain: "b".repeat(64) }, { resource_kind: "native_bin" }, { min_runtime: { canopusFrameworkRevision: 4 } }]) {
    await assert.rejects(redeemPaidInstaller(initial, async prepare => {
      assert.equal(prepare, true);
      return { ...initial, ...patch, delivery_permit_expires_at: 180 };
    }, () => 90000), /已变更/);
  }
});
