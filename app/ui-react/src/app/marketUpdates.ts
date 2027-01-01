import type { MarketFace } from "../tauri";
import type { InstalledPluginInfo, MarketPluginSummary, PluginUpdateEntry } from "../plugin/types";
import type { InstalledQuickApp, PaidInstallRecord, PaidProduct, PaidVariant } from "./types";
import {
  isFirmwareBound, isMarketQuickApp, isPaidMarketFace, matchesXiaomiDeviceCode,
  resourceKind, resourcePackage, type XiaomiDeviceInfo,
} from "./firmwareResources.ts";
import { resourcePurpose } from "./resourceProfile.ts";

type Device = {
  vivo: boolean;
  code: string | null;
  info: XiaomiDeviceInfo | null;
  model?: string;
};

export type UpdateCheck = "checking" | "failed" | "ready";

export function updateCheck(loading: boolean, failed: boolean, ready: boolean): UpdateCheck {
  if (loading) return "checking";
  if (failed) return "failed";
  return ready ? "ready" : "checking";
}

export type MarketUpdateStatus = "list" | "list-offline" | "offline" | "failed" | "checking" | "latest";

export function marketUpdateStatus(count: number, connected: boolean, checks: UpdateCheck[]): MarketUpdateStatus {
  if (count) return connected ? "list" : "list-offline";
  if (!connected) return "offline";
  if (checks.includes("failed")) return "failed";
  return checks.includes("checking") ? "checking" : "latest";
}

export function supportsMarketPlugin(item: MarketPluginSummary, device: Device) {
  return !item.supportedModels.length || (!device.vivo && item.supportedModels.some(model =>
    model === device.code || matchesXiaomiDeviceCode(device.info, model, true, device.model)));
}

type PaidRow = { p: PaidProduct; v: PaidVariant | null; hasUpdate: boolean; firmwareReason?: string | null };
type PluginCandidate = {
  item: MarketPluginSummary;
  local?: InstalledPluginInfo;
  update?: PluginUpdateEntry;
  blocked?: boolean;
  newer?: boolean;
};

export type MarketUpdate =
  | { kind: "free"; key: string; face: MarketFace }
  | { kind: "paid"; key: string; face: MarketFace; product: PaidProduct; variant: PaidVariant }
  | { kind: "plugin"; key: string; item: MarketPluginSummary; local: InstalledPluginInfo; update?: PluginUpdateEntry };

type Inputs = {
  faces: MarketFace[];
  apps: MarketFace[];
  paid: PaidRow[];
  plugins: PluginCandidate[];
  connected: boolean;
  device: Device;
  screen: [number, number] | null;
  installState: (face: MarketFace) => {
    compatible: boolean;
    blockedHere: boolean;
    firmwareReason?: string | null;
    marketFirmware?: { variant: MarketFace | null } | null;
  };
  installed: (face: MarketFace, product?: PaidProduct, variant?: PaidVariant) => boolean;
};

// 没上架的作品仍有独立的已购详情，绝不用同名集市作品代替它。
function ownedDetail(p: PaidProduct, v: PaidVariant, screen: Inputs["screen"]): MarketFace {
  const [w, h] = v.screen;
  const kind = resourceKind(v) ?? resourceKind(p);
  return {
    id: "paid:" + p.product_id, kind: "paid", paidProductId: p.product_id, variantId: v.variant_id,
    block9Pro: p.block9Pro, blockModels: p.blockModels,
    name: p.name, description: p.description, tags: p.tags ?? [], latestChangelog: p.latestChangelog,
    creatorName: v.creatorName || v.creator_name || p.creatorName || p.creator_name,
    coverUrl: v.coverUrl || v.cover_url || p.coverUrl || p.cover_url || "",
    screen: w && h ? [w, h] : screen ?? [0, 0],
    resourceKind: kind === "paid" || kind === "free" ? undefined : kind,
    firmware_version: v.firmware_version, deviceCode: v.deviceCode ?? v.device_code ?? p.deviceCode ?? p.device_code,
    compatible_devices: v.compatible_devices ?? p.compatible_devices,
    watchfaceId: v.watchface_id ?? undefined, appPackage: resourcePackage(v) ?? resourcePackage(p),
    ext: { ...p.ext, ...v.ext }, supportsDepth: p.supports_depth, videoTemplateId: p.video_template_id ?? undefined,
  };
}

export function collectMarketUpdates(input: Inputs): MarketUpdate[] {
  const { connected, device, paid, plugins, installState, installed } = input;
  const updates = new Map<string, MarketUpdate>();
  const listed = new Map<string, MarketFace[]>();
  const eligible = (face: MarketFace, p?: PaidProduct, v?: PaidVariant) => {
    if (device.vivo && (isFirmwareBound(face) || ["extension", "resource_pack"].includes(resourcePurpose(face)))) return false;
    if (face.maintenance) return false;
    const state = installState(face);
    if (!state.compatible || state.blockedHere || state.firmwareReason) return false;
    if (!p && state.marketFirmware && state.marketFirmware.variant?.variantId !== face.variantId) return false;
    return installed(face, p, v);
  };
  if (connected) {
    for (const catalogue of [input.faces, input.apps]) {
      for (const face of catalogue) {
        if (isPaidMarketFace(face)) {
          const id = face.paidProductId;
          if (id) {
            const group = listed.get(id) ?? [];
            group.push(face);
            listed.set(id, group);
          }
          continue;
        }
        const key = "free:" + face.id;
        if (!face.has_update || updates.has(key) || !eligible(face)) continue;
        updates.set(key, { kind: "free", key, face });
      }
    }
    for (const { p, v, hasUpdate, firmwareReason } of paid) {
      const key = "paid:" + p.product_id;
      if (!v || !hasUpdate || v.maintenance || firmwareReason || updates.has(key)) continue;
      const group = listed.get(p.product_id);
      const exact = group?.find(f => f.variantId === v.variant_id);
      const candidates = exact ? [exact] : group ?? [ownedDetail(p, v, input.screen)];
      const face = candidates.find(f => eligible(f, p, v));
      if (!face) continue;
      updates.set(key, { kind: "paid", key, face, product: p, variant: v });
    }
  }
  for (const { item, local, blocked, newer, update } of plugins) {
    if (!local || local.blocked || blocked || !newer || !supportsMarketPlugin(item, device)) continue;
    const key = "plugin:" + local.pluginId;
    if (!updates.has(key)) updates.set(key, { kind: "plugin", key, item, local, update });
  }
  return [...updates.values()];
}

// null 表示无法核实编号，沿用历史记录。空数组表示已确认待更新的表盘都不在表上。
export function updateDialIds(
  face: MarketFace, product: PaidProduct | undefined, variant: PaidVariant | undefined,
  records: PaidInstallRecord[], live: ReadonlySet<string> | null,
): string[] | null {
  const packages = variant?.packages ?? [];
  const changed = packages.filter(pkg => pkg.needs_update);
  const ids = new Set<string>();
  const add = (id?: string | null) => { if (id?.trim()) ids.add(id.trim()); };
  for (const pkg of changed.length ? changed : packages) add(pkg.watchface_id);
  // 多包记录中，作品封面的编号或其他包的安装记录不能代替待更新包。
  if (!changed.length || (packages.length === 1 && !ids.size)) {
    add(face.watchfaceId);
    add(variant?.watchface_id);
    if (product && variant) {
      for (const record of records) {
        if (record.product_id === product.product_id && record.variant_id === variant.variant_id) {
          record.dials.forEach(add);
        }
      }
    }
  }
  if (!ids.size) return null;
  const present = [...ids].filter(id => !live || live.has(id));
  if (!present.length && packages.length > 1 && changed.some(pkg => !pkg.watchface_id?.trim())) return null;
  return present;
}

export function quickAppsAfterInstall(
  list: InstalledQuickApp[], packageName: string, name: string, versionCode?: number, version?: string | null,
) {
  const current = list.find(app => app.packageName === packageName);
  const updated = { ...current, packageName, name: current?.name || name, versionCode, version: version || undefined };
  return current ? list.map(app => app === current ? updated : app) : [...list, updated];
}

export function quickAppUpdates(updates: MarketUpdate[]) {
  const byPackage = new Map<string, Exclude<MarketUpdate, { kind: "plugin" }>>();
  for (const row of updates) {
    if (row.kind === "plugin" || !isMarketQuickApp(row.face) || isFirmwareBound(row.face)) continue;
    const pkg = (row.kind === "paid" && (resourcePackage(row.variant) ?? resourcePackage(row.product))) || resourcePackage(row.face);
    if (pkg) byPackage.set(pkg, row);
  }
  return byPackage;
}
