import type { InstalledDial, InstalledQuickApp } from "./types";
import type { ResourceRecord } from "./resourceRecords";
import { resourcePurpose } from "./resourceProfile.ts";
import type { DeviceModule, DevicePack, DeviceRuntime } from "./deviceSections";

export interface DeviceWork {
  key: string;
  name: string;
  version?: string;
  record?: ResourceRecord;
  dial?: InstalledDial;
  app?: InstalledQuickApp;
  mod?: DeviceModule;
  pack?: DevicePack;
  kind: "native_bin" | "quickapp" | "canopus_module" | "resource_pack";
  purpose: "app" | "extension" | "resource_pack";
  component?: "canopus" | "corona";
}

// 只按设备上的包编号关联，不能把同名作品合并。实时清单缺项优先于本机旧记录。
export function buildDeviceInventory({
  records, dials, nativeIds, apps, runtime, packs, modulesLive, packsLive, runtimeAt, packsAt, vivo,
}: {
  records: ResourceRecord[];
  dials: InstalledDial[];
  nativeIds: Record<string, boolean>;
  apps: InstalledQuickApp[];
  runtime?: DeviceRuntime;
  packs?: DevicePack[];
  runtimeAt?: number;
  packsAt?: number;
  modulesLive: boolean;
  packsLive: boolean;
  vivo: boolean;
}) {
  const result: DeviceWork[] = [];
  const latest = [...records].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const dial of dials) {
    if (vivo) break;
    const record = latest.find(r => r.watchfaceId === dial.id);
    if (!nativeIds[dial.id] && record?.kind !== "native_bin" && !record?.officialComponent) continue;
    const component = record?.officialComponent;
    result.push({
      key: "dial:" + dial.id, name: record?.name || dial.name, version: record?.version, record, dial,
      kind: "native_bin", component, purpose: component || record?.resourceProfile?.purpose === "extension" ? "extension" : "app",
    });
  }
  for (const app of apps) {
    const record = latest.find(r => r.kind === "quickapp" && r.appPackage === app.packageName);
    const component = !vivo ? record?.officialComponent : undefined;
    result.push({
      key: "app:" + app.packageName, name: app.name, version: app.version, record, app,
      kind: "quickapp", component,
      purpose: !vivo && (component || record?.resourceProfile?.purpose === "extension") ? "extension" : "app",
    });
  }
  if (vivo) return result;
  const modules = new Map(runtime?.modules.map(mod => [mod.moduleId, mod]));
  const themes = new Map(packs?.map(pack => [pack.themeId, pack]));
  const included = new Set<string>();
  function moduleRow(key: string, mod?: DeviceModule, record?: ResourceRecord) {
    const component = mod?.moduleId === "corona" || record?.moduleId === "corona" ? "corona" : record?.officialComponent;
    const purpose = !component && record && resourcePurpose({ kind: record.kind, resourceProfile: record.resourceProfile }) === "app" ? "app" : "extension";
    result.push({
      key, kind: "canopus_module", component, purpose, mod, record,
      name: component === "corona" ? "Corona" : record?.name || mod?.moduleId || record?.moduleId || "未知模块",
      version: mod ? String(mod.version) : record?.version,
    });
  }
  function themeRow(key: string, pack?: DevicePack, record?: ResourceRecord) {
    result.push({
      key, kind: "resource_pack", purpose: "resource_pack", pack, record,
      name: pack?.name || record?.name || pack?.themeId || record?.themeId || record?.id || "未知资源包",
      version: pack?.version || (pack?.versionCode != null ? String(pack.versionCode) : record?.version),
    });
  }
  for (const record of latest) {
    if (record.kind === "canopus_module") {
      const id = record.moduleId;
      const mod = id ? modules.get(id) : undefined;
      if (!mod && (modulesLive || (runtimeAt && runtimeAt >= record.updatedAt))) continue;
      const key = id ? "module:" + id : "order:" + record.id;
      if (included.has(key)) continue;
      included.add(key);
      moduleRow(key, mod, record);
    } else if (record.kind === "resource_pack") {
      const id = record.themeId || record.resourceProfile?.themeId;
      const pack = id ? themes.get(id) : undefined;
      if (!pack && (packsLive || (packsAt && packsAt >= record.updatedAt))) continue;
      const key = id ? "theme:" + id : "order:" + record.id;
      if (included.has(key)) continue;
      included.add(key);
      themeRow(key, pack, record);
    }
  }
  modules.forEach((mod, id) => { if (!included.has("module:" + id)) moduleRow("module:" + id, mod); });
  themes.forEach((pack, id) => { if (!included.has("theme:" + id)) themeRow("theme:" + id, pack); });
  return result;
}

export function affectedWorks(work: DeviceWork, works: DeviceWork[]) {
  // 直接依赖和间接依赖都列出。循环关系也只访问一次。
  const affected = new Set([work]);
  for (const dependency of affected) {
    const id = dependency.record?.id;
    for (const candidate of works) {
      if ((dependency.component === "canopus" &&
          (candidate.kind === "canopus_module" || candidate.kind === "resource_pack")) ||
          (dependency.component === "corona" && candidate.kind === "resource_pack") ||
          (id && candidate.record?.dependencies.includes(id))) {
        affected.add(candidate);
      }
    }
  }
  affected.delete(work);
  return [...affected].map(item => item.name);
}
