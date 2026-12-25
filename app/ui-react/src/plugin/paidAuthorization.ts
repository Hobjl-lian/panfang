import type { InstalledPluginInfo, RequiredPlugin, ResourcePluginExt } from "./types";
import { validateRequirement } from "./requiredPlugin.ts";

export interface PaidPluginGrant {
  ok: boolean;
  product_id: string;
  plugin_id: string;
  plugin_version_id: string;
  plugin_version: string;
  plugin_name: string;
  manifest_id?: string | null;
  plugin_sha256_plain: string;
  resource_kind: string;
  delivery_permit?: string | null;
  ext: ResourcePluginExt;
}

// 购买记录用于展示。交付时仅采用本次在线确认的作品、插件和版本，不能按同名插件补配。
export function grantRequirement(grant: PaidPluginGrant, productId: string, pluginId: string): RequiredPlugin {
  if (!grant?.ok || !productId || grant.product_id !== productId || !pluginId || grant.plugin_id !== pluginId ||
    (grant.ext?.pluginInstall?.pluginId ?? grant.ext?.pluginId) !== pluginId) {
    throw new Error("作品授权已变更，请重新同步已购资源");
  }
  const requirement = {
    pluginId, pluginName: grant.plugin_name, versionId: grant.plugin_version_id,
    version: grant.plugin_version, sha256Plain: grant.plugin_sha256_plain,
  };
  validateRequirement(requirement);
  return requirement;
}

export function verifiedInstaller(
  grant: PaidPluginGrant, expected: RequiredPlugin, installed: InstalledPluginInfo[], localId: string,
): InstalledPluginInfo {
  const plugin = installed.find(p => p.pluginId === localId);
  if (expected.versionId !== grant.plugin_version_id ||
    expected.sha256Plain.toLowerCase() !== grant.plugin_sha256_plain.toLowerCase() ||
    !plugin || plugin.blocked || !plugin.enabled ||
    plugin.packageSha256?.toLowerCase() !== expected.sha256Plain.toLowerCase() ||
    (grant.manifest_id && plugin.manifest.id !== grant.manifest_id)) {
    throw new Error("配套插件版本或状态已变化，请重新安装作品");
  }
  if (plugin.loaded === false || (plugin.status != null && plugin.status !== "running")) {
    throw new Error("配套插件尚未启动就绪，请先在插件页等待运行环境就绪后再试");
  }
  return plugin;
}
