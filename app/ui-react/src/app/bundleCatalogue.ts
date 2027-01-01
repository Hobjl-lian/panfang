import type { MarketFace } from "../tauri";
import type { BundledResourceSpec, InstalledPluginInfo, PluginKillSwitchRule } from "../plugin/types";
import { bundleKey } from "../plugin/bundleSpec.ts";
import { buildBundledResourcesPlan, type BundledDagNode, type BundleStatus } from "../plugin/bundledResources.ts";
import { normalizeResourcePluginExt } from "../plugin/resourceInstallBridge.ts";
import { validateRequirement } from "../plugin/requiredPlugin.ts";
import { matchKillSwitchRule } from "../plugin/killSwitchSync.ts";
import { isPaidMarketFace } from "./firmwareResources.ts";
import { meetsVersion } from "./resourceRequirements.ts";
import { parseError, safeMessage } from "./errorDisplay.ts";

export function bundleQueryMessage(error: unknown) {
  const { raw } = parseError(error);
  if (/登录.*(?:过期|失效)|未登录|重新绑定|重新登录|unauthorized|\b401\b|session_expired/i.test(raw))
    return "登录已过期，请重新绑定账号后重试";
  if (/网络|连接失败|超时|timeout|timed out|network|fetch|connect|dns|sending request|offline/i.test(raw))
    return "网络连接失败，请检查网络后重试";
  return safeMessage(error, "捆绑资源查询失败，请稍后重试");
}

export type BundleReply = {
  items: { key: string; found: boolean; available: boolean; reason?: string | null;
    face?: MarketFace | null; plugin?: BundledResourceSpec["pluginInstallSpec"] }[];
};

export function faceKey(face: MarketFace) {
  const paid = isPaidMarketFace(face);
  return bundleKey({ id: paid ? face.paidProductId || face.id : face.id, paid });
}

export async function loadBundleCatalogue(rootId: string, paid: boolean, specs: BundledResourceSpec[],
  local: readonly MarketFace[], resolve: (items: BundledResourceSpec[]) => Promise<BundleReply>,
  nested: (face: MarketFace) => BundledResourceSpec[] = face => normalizeResourcePluginExt(face.ext).bundledResources,
) {
  const faces = new Map(local.map(face => [faceKey(face), face]));
  const replies = new Map<string, BundleReply["items"][number]>();
  let queryError: string | undefined;
  const build = () => buildBundledResourcesPlan(rootId, specs, (_, spec) => {
    const face = faces.get(bundleKey(spec));
    return face ? nested(face) : undefined;
  }, paid ? "products" : "market");
  let plan = build();
  while (plan.ok) {
    const missing = plan.ordered.filter(n => !replies.has(n.key) && !faces.has(n.key));
    if (!missing.length) break;
    for (let i = 0; i < missing.length; i += 32) {
      const batch = missing.slice(i, i + 32);
      let response: BundleReply | undefined;
      let failure: string | undefined;
      try { response = await resolve(batch); }
      catch (error) { failure = bundleQueryMessage(error); }
      for (const node of batch) {
        const row = Array.isArray(response?.items) ? response.items.find(r => r?.key === node.key) : undefined;
        if (!row || typeof row.found !== "boolean" || typeof row.available !== "boolean" ||
          (row.available && row.found && node.type !== "plugin" && (!row.face || faceKey(row.face) !== node.key))) {
          const reason = failure || "未能读取完整的捆绑资源信息，请稍后重试";
          queryError ??= reason;
          replies.set(node.key, { key: node.key, found: false, available: false, reason });
          continue;
        }
        replies.set(node.key, row);
        if (row?.face && faceKey(row.face) === node.key) faces.set(node.key, row.face);
      }
    }
    plan = build();
  }
  for (const node of plan.ordered) {
    const face = faces.get(node.key);
    const row = replies.get(node.key);
    if (row && (!row.found || !row.available)) {
      node.available = false;
      node.unavailableReason = row.reason || node.unavailableReason || "暂不可用";
    }
    if (row?.plugin && node.pluginId === row.plugin.pluginId) {
      node.pluginInstallSpec = row.plugin;
      node.manifestId = row.plugin.manifestId || node.manifestId;
      node.manifestName = row.plugin.manifestName || node.manifestName;
      node.iconUrl ||= row.plugin.iconUrl || undefined;
    }
    if (node.name === node.id) node.name = face?.name || node.pluginInstallSpec?.pluginName || node.name;
    if (face) {
      node.iconUrl ||= face.coverUrl;
      node.priceText ||= face.price || undefined;
    }
  }
  return { plan, faces, queryError };
}

export function pluginBundleStatus(node: BundledDagNode, list: readonly InstalledPluginInfo[] | null,
  blocked: ReadonlySet<string>, rules: readonly PluginKillSwitchRule[]): BundleStatus {
  const unavailable = (reason: string): BundleStatus => ({ state: "unavailable", reason });
  if (!list) return unavailable("无法读取本机插件列表，请稍后重试");
  const spec = node.pluginInstallSpec;
  const local = list.find(p => (spec?.sha256Plain && p.packageSha256?.toLowerCase() === spec.sha256Plain.toLowerCase()) ||
    p.pluginId === node.pluginId || (node.manifestId && p.manifest.id === node.manifestId));
  if (local && (local.blocked || blocked.has(local.pluginId))) return unavailable("平台已暂停使用此插件");
  if (local && !local.enabled) return unavailable("请先在插件页启用");
  const exact = !!spec?.sha256Plain && local?.packageSha256?.toLowerCase() === spec.sha256Plain.toLowerCase();
  if (local && meetsVersion(local.version, node.minVersion) &&
      (node.versionCode == null || (exact && (spec?.releaseSeq ?? -1) >= node.versionCode))) return { state: "installed" };
  if (!spec || spec.pluginId !== node.pluginId) return unavailable("没有可用的插件安装包");
  try { validateRequirement(spec); } catch { return unavailable("插件安装信息不完整，请刷新后重试"); }
  if (matchKillSwitchRule(rules, { ...spec, manifestId: node.manifestId, manifestName: node.manifestName || spec.pluginName }))
    return unavailable("平台已暂停使用此插件");
  return meetsVersion(spec.version, node.minVersion) && (node.versionCode == null || (spec.releaseSeq ?? -1) >= node.versionCode) ? { state: "ready" } : unavailable("插件版本低于要求");
}
