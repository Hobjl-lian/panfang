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
