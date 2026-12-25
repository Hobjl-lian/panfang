import type { InstalledPluginInfo, RequiredPlugin, MarketPluginDownloadManifest } from "./types";
import type { PaidProduct, PaidVariant } from "../app/types";
import type { MarketFace } from "../tauri";

export type AppRequirement = { plugin: RequiredPlugin; appName: string };

// 已购与市场可能同时收录同一个包，优先沿用已购安装时的插件选择顺序。
export function indexAppRequirements(
  products: readonly (Pick<PaidProduct, "name" | "ext"> & {
    variants: readonly Pick<PaidVariant, "watchface_id" | "package_name" | "packageName" | "ext">[];
  })[],
  apps: readonly Pick<MarketFace, "name" | "watchfaceId" | "packageName" | "package_name" | "appPackage" | "ext">[],
) {
  const index = new Map<string, AppRequirement>();
  const add = (plugin: RequiredPlugin | null | undefined, appName: string, ...ids: (string | null | undefined)[]) => {
    if (!plugin) return;
    for (const id of ids) if (id && !index.has(id)) index.set(id, { plugin, appName });
  };
  for (const product of products) {
    for (const variant of product.variants) {
      add(variant.ext?.requiredPlugin === undefined ? product.ext?.requiredPlugin : variant.ext.requiredPlugin, product.name,
        variant.watchface_id, variant.package_name, variant.packageName);
    }
  }
  for (const face of apps) {
    add(face.ext?.requiredPlugin, face.name, face.watchfaceId, face.packageName, face.package_name, face.appPackage);
  }
  return index;
}

export type PluginLink = { marketId: string; localId: string; digest: string };
type Ready = Pick<InstalledPluginInfo, "pluginId" | "packageSha256" | "blocked" | "enabled">;

export function validateRequirement(required: RequiredPlugin) {
  if (!required?.pluginId || !required.versionId || !required.version || !required.pluginName ||
      !/^[a-f0-9]{64}$/i.test(required.sha256Plain)) {
    throw new Error("配套插件信息不完整，请刷新作品后重试");
  }
}

export function validateDownload(required: RequiredPlugin, manifest: MarketPluginDownloadManifest) {
  validateRequirement(required);
  if (manifest.versionId !== required.versionId || manifest.pluginId !== required.pluginId ||
      manifest.sha256Plain.toLowerCase() !== required.sha256Plain.toLowerCase()) {
    throw new Error("配套插件版本已变化，请刷新作品后重试");
  }
}

export function matchingPlugin<T extends Ready>(required: RequiredPlugin, installed: T[], blocked: string[]) {
  validateRequirement(required);
  const found = installed.find(item => item.packageSha256?.toLowerCase() === required.sha256Plain.toLowerCase());
  if (blocked.includes(required.pluginId) || (found && (found.blocked || blocked.includes(found.pluginId)))) {
    throw new Error("配套插件已被平台停用，暂时无法安装此作品");
  }
  if (found && !found.enabled) throw new Error("配套插件已停用，请先在「插件」中启用后重试");
  return found;
}

// 关联实际写入后的 ID，避免表盘 ID 被重写、同名插件或切换手表时打开错误的编辑器。
export function linkKey(addr: string, kind: "dial" | "app", id: string) {
  return "pf:editor:" + JSON.stringify([addr.trim().toLowerCase(), kind, id]);
}
export function readLink(key: string): PluginLink | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value?.marketId && value.localId && /^[a-f0-9]{64}$/i.test(value.digest)) return value;
  } catch { /* 损坏的缓存不阻止设备管理 */ }
  return null;
}
export function writeLink(key: string, link: PluginLink | null) {
  try {
    if (link) localStorage.setItem(key, JSON.stringify(link));
    else localStorage.removeItem(key);
  } catch { /* 已完成的设备安装不因本地缓存写入失败而报错 */ }
}
