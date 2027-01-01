import { installedBundleIds } from "../plugin/types.ts";
import type { FirmwareResource, MarketFace, ResourceKind } from "../tauri";
import type { DeviceSnapshot } from "./deviceStore";
import { resourceProfile, type ResourceProfile } from "./resourceProfile.ts";
import { resourceKind, resourcePackage } from "./firmwareResources.ts";

export type ResourceRecord = {
  id: string;
  name: string;
  kind: ResourceKind;
  moduleId?: string;
  themeId?: string;
  watchfaceId?: string;
  appPackage?: string;
  pluginId?: string;
  resourceProfile?: ResourceProfile;
  dependencies: string[];
  updatedAt: number;
  /** 手动确认不更改设备回执阶段，不能据此授权或替代设备确认。 */
  supplementConfirmedByUserAt?: number;
  variantId?: string;
  supplementAssetDigest?: string;
  supplementAssetId?: string;
  supplementFileName?: string;
  paidSupplement?: boolean;
  version?: string;
  packageDigest?: string;
  stage: "installed" | "imported" | "supplement" | "activation" | "enable";
  officialComponent?: "canopus" | "corona";
};

const key = (deviceId: string) => "panfang.resourceRecords.v1." + encodeURIComponent(deviceId.trim().toUpperCase());

// 仅记录设备确认过的步骤，不能凭本地记录授权、卸载或宣称主题已生效。
export function readResourceRecords(deviceId: string): ResourceRecord[] {
  if (!deviceId) return [];
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key(deviceId)) || "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter(r => r &&
      (r.resourceProfile?.entries == null || (Array.isArray(r.resourceProfile.entries) &&
        r.resourceProfile.entries.every((entry: unknown) => typeof entry === "string"))) && typeof r.id === "string" && typeof r.name === "string" &&
      ["watchface", "quickapp", "native_bin", "canopus_module", "resource_pack"].includes(r.kind) &&
      Number.isFinite(r.updatedAt) && Array.isArray(r.dependencies) &&
      r.dependencies.every((id: unknown) => typeof id === "string"));
  } catch { return []; }
}

export function clearResourceRecords(deviceId: string) {
  try { localStorage.removeItem(key(deviceId)); window.dispatchEvent(new Event("pf-resource-records")); } catch { /* 清除本地缓存不影响解除设备 */ }
}

type Identity = "watchfaceId" | "appPackage" | "moduleId" | "themeId";

function saveRecords(deviceId: string, rows: ResourceRecord[]) {
  try {
    localStorage.setItem(key(deviceId), JSON.stringify(rows.slice(0, 500)));
    window.dispatchEvent(new Event("pf-resource-records"));
    return true;
  } catch { return false; }
}

export function forgetInstalledResource(deviceId: string, field: Identity, id: string) {
  if (!deviceId || !id) return;
  const rows = readResourceRecords(deviceId);
  const kept = rows.filter(row => row[field] !== id);
  if (kept.length !== rows.length) saveRecords(deviceId, kept);
}

/** 仅在成功读取完整清单后移除失效关联，保留开始读取后才安装的记录。 */
export function pruneResourceRecords(deviceId: string, field: Identity, installed: Set<string>, startedAt: number) {
  if (!deviceId) return;
  const rows = readResourceRecords(deviceId);
  const kept = rows.filter(row => {
    const id = row[field];
    return !id || installed.has(id) || row.updatedAt >= startedAt;
  });
  if (kept.length !== rows.length) saveRecords(deviceId, kept);
}

export function confirmSupplementByUser(deviceId: string, record: ResourceRecord, confirmed: boolean) {
  const rows = readResourceRecords(deviceId);
  const target = rows.find(row => row.stage === "supplement" && row.id === record.id &&
    row.updatedAt === record.updatedAt && row.kind === record.kind && row.version === record.version &&
    row.watchfaceId === record.watchfaceId && row.appPackage === record.appPackage && row.moduleId === record.moduleId);
  if (!target || record.paidSupplement || target.paidSupplement ||
    record.variantId !== target.variantId || record.supplementAssetDigest !== target.supplementAssetDigest) return false;
  if (confirmed) target.supplementConfirmedByUserAt = Date.now();
  else delete target.supplementConfirmedByUserAt;
  return saveRecords(deviceId, rows);
}

export const supplementStatus = (row?: ResourceRecord) => row?.stage === "supplement"
  ? row.paidSupplement ? "本体已装，待补传" : row.supplementConfirmedByUserAt ? "已完成（用户确认）" : "补传结果待确认"
  : undefined;

type RecordSource = FirmwareResource & Partial<Pick<MarketFace, "restype" | "watchfaceId" | "appVersion" | "officialComponent" | "appPackage" | "sha">> &
  { latest_version?: string | null; variantId?: string | null; variant_id?: string | null };

export function supplementReady(deviceId: string, item: MarketFace) {
  const kind = resourceKind(item);
  const devicePackage = kind === "quickapp" || kind === "canopus_module" ? resourcePackage(item) : item.watchfaceId;
  if (!devicePackage || !item.sha) return false;
  return readResourceRecords(deviceId).some(row =>
    !row.paidSupplement && row.variantId === (item.variantId || undefined) && row.id === item.id && row.kind === kind && row.packageDigest === item.sha &&
    row.resourceProfile?.installMode === "supplement" &&
    (row.moduleId || row.appPackage || row.watchfaceId) === devicePackage &&
    row.pluginId === item.ext?.requiredPlugin?.pluginId &&
    (row.stage === "supplement" ? !!row.supplementConfirmedByUserAt :
      row.stage === "installed" || row.stage === "activation" || row.stage === "enable"));
}

export function recordResource(
  deviceId: string, item: RecordSource, id: string, name: string,
  installedId?: string | null, stage?: ResourceRecord["stage"], installedDependencies: readonly string[] = item.ext?.[installedBundleIds] ?? [],
) {
  if (!deviceId || !id) return;
  const kind = resourceKind(item);
  if (!kind || kind === "free" || kind === "paid") return;
  const profile = resourceProfile(item);
  const packageId = installedId || resourcePackage(item) || undefined;
  const asset = item.ext?.paidSupplement;
  const row: ResourceRecord = {
    variantId: item.variant_id || item.variantId || undefined,
    paidSupplement: asset ? true : undefined,
    supplementAssetDigest: asset?.sha256Plain,
    supplementAssetId: asset?.assetId,
    supplementFileName: typeof asset?.fileName === "string" ? asset.fileName.trim() || undefined : undefined,
    id, name, kind, resourceProfile: profile,
    moduleId: kind === "canopus_module" ? packageId : undefined,
    themeId: kind === "resource_pack" ? packageId || profile?.themeId : undefined,
    watchfaceId: kind === "native_bin" || kind === "watchface" ? installedId || item.watchfaceId : undefined,
    appPackage: kind === "quickapp" ? packageId : undefined,
    officialComponent: item.officialComponent?.component,
    pluginId: asset?.pluginId || item.ext?.requiredPlugin?.pluginId || item.ext?.pluginInstall?.pluginId || item.ext?.pluginId || undefined,
    version: item.appVersion || item.latest_version || undefined,
    packageDigest: item.sha,
    dependencies: [...new Set([
      ...installedDependencies,
      item.ext?.requiredPlugin?.pluginId,
    ].filter((value): value is string => typeof value === "string" && !!value))],
    updatedAt: Date.now(),
    stage: asset ? "supplement" : stage ?? (profile?.installMode === "supplement" ? "supplement" : kind === "resource_pack" ? "imported" :
      kind === "native_bin" || item.officialComponent?.component === "canopus" ? "activation" :
      kind === "canopus_module" ? "enable" : "installed"),
  };
  const field: Identity = kind === "quickapp" ? "appPackage" : kind === "canopus_module" ? "moduleId" :
    kind === "resource_pack" ? "themeId" : "watchfaceId";
  const previous = readResourceRecords(deviceId).filter(r => row[field] ? r[field] !== row[field] : r.kind !== kind || r.id !== id || r.variantId !== row.variantId);
  if (saveRecords(deviceId, [row, ...previous])) return row;
}

function hasSupplementIdentity(...fields: unknown[]) {
  return fields.every(value => typeof value === "string" && value.trim().length > 0);
}

export function paidSupplementRecord(deviceId: string, id: string, variantId: string, asset: { assetId: string; sha256Plain: string; pluginId: string }) {
  if (!hasSupplementIdentity(deviceId, id, variantId, asset.assetId, asset.sha256Plain)) return;
  return readResourceRecords(deviceId).find(row => row.paidSupplement && row.id === id && row.variantId === variantId &&
    row.supplementAssetId === asset.assetId && row.supplementAssetDigest === asset.sha256Plain && row.pluginId === asset.pluginId);
}

export function completeSupplement(deviceId: string, resourceId: string, variantId?: string, assetDigest?: string, assetId?: string) {
  // 免费插件的回执不带素材信息，不能用它完成付费记录。设备由独立的存储分区匹配。
  const paid = assetDigest !== undefined || assetId !== undefined;
  if (paid && !hasSupplementIdentity(deviceId, resourceId, variantId, assetId, assetDigest)) return false;
  const rows = readResourceRecords(deviceId);
  const matches = rows.filter(row => row.id === resourceId && row.stage === "supplement" &&
    row.variantId === variantId && !!row.paidSupplement === paid &&
    row.supplementAssetId === assetId && row.supplementAssetDigest === assetDigest);
  if (matches.length !== 1) return false;
  const current = matches[0];
  current.stage = current.kind === "native_bin" ? "activation" : current.kind === "canopus_module" ? "enable" : "installed";
  delete current.supplementConfirmedByUserAt;
  current.updatedAt = Date.now();
  return saveRecords(deviceId, rows);
}

/** 详情页、设备页和集市共用同一份移除提示。离线记录只作风险提醒。 */
export function removalNotice(
  deviceId: string, type: "app" | "dial", id: string, snapshot?: DeviceSnapshot,
): string {
  const records = readResourceRecords(deviceId);
  const target = records.find(r => (type === "app" ? r.appPackage : r.watchfaceId) === id);
  if (!target) return "";
  const names = new Set<string>();
  const affected = new Set([target.id]);
  if (target.officialComponent === "canopus") {
    snapshot?.runtime?.modules.forEach(mod => names.add(records.find(r => r.moduleId === mod.moduleId)?.name || mod.moduleId));
    snapshot?.packs?.forEach(pack => names.add(pack.name || pack.themeId));
    for (const row of records) {
      if (row.kind === "canopus_module" || row.kind === "resource_pack") {
        names.add(row.name);
        affected.add(row.id);
      }
    }
  }
  for (const dependency of affected) {
    for (const row of records) {
      if (!affected.has(row.id) && row.dependencies.includes(dependency)) {
        affected.add(row.id);
        names.add(row.name);
      }
    }
  }
  if (names.size) return "可能影响「" + [...names].join("」「") + "」。";
  if (target.officialComponent === "canopus") return "移除 Canopus 会影响依赖它的模块和主题。";
  return "";
}

/** 扫描已保存的设备记录，找出引用该手机插件（本地 ID / manifestId / 集市插件 ID）的作品名称，供停用/卸载前风险提示。 */
export function affectedWorksForPlugin(...candidateIds: (string | null | undefined)[]): string[] {
  const needles = new Set(
    candidateIds.filter((v): v is string => typeof v === "string" && !!v.trim()).map(v => v.trim()),
  );
  if (!needles.size) return [];
  const names = new Set<string>();
  try {
    const prefix = "panfang.resourceRecords.v1.";
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const rows = JSON.parse(localStorage.getItem(k) || "[]") as ResourceRecord[];
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!row || typeof row.name !== "string") continue;
        const matched =
          (row.pluginId && needles.has(row.pluginId)) ||
          (Array.isArray(row.dependencies) && row.dependencies.some(d => needles.has(d)));
        if (matched) names.add(row.name);
      }
    }
  } catch { /* ignore storage errors */ }
  return [...names];
}
