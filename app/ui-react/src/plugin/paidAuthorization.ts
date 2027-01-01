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
  module_delivery_id?: string;
  paid_delivery_id?: string;
  delivery_permit_expires_at?: number;
  delivery_config_digest?: string;
  min_runtime?: Record<string, number> | null;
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

function sameSnapshot(a: PaidPluginGrant, b: PaidPluginGrant) {
  const runtime = (grant: PaidPluginGrant) => grant.min_runtime == null ? grant.min_runtime :
    JSON.stringify(Object.entries(grant.min_runtime).sort(([a], [b]) => a.localeCompare(b)));
  return !!a.delivery_config_digest && b.ok && a.product_id === b.product_id &&
    a.delivery_config_digest === b.delivery_config_digest && a.plugin_id === b.plugin_id &&
    a.plugin_version_id === b.plugin_version_id && a.plugin_sha256_plain === b.plugin_sha256_plain &&
    a.manifest_id === b.manifest_id && a.plugin_version === b.plugin_version &&
    a.resource_kind === b.resource_kind && runtime(a) === runtime(b);
}

export async function redeemPaidInstaller(initial: PaidPluginGrant,
  authorize: (prepare: boolean, permit?: string) => Promise<PaidPluginGrant>, now = Date.now) {
  const fresh = (grant: PaidPluginGrant) => grant.delivery_permit &&
    Number.isFinite(grant.delivery_permit_expires_at) && grant.delivery_permit_expires_at! * 1000 > now() + 5000;
  const prepared = fresh(initial) ? initial : await authorize(true);
  const changed = "作品或插件已变更，请刷新后重新安装";
  if (!sameSnapshot(initial, prepared)) throw new Error(changed);
  if (!fresh(prepared)) throw new Error("安装许可已过期，请重试");
  const result = await authorize(false, prepared.delivery_permit!);
  if (!sameSnapshot(initial, result)) throw new Error(changed);
  return result;
}
