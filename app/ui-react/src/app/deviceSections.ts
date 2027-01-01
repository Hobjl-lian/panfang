import type { ResourcePurpose } from "./resourceProfile";

// 设备详情跳转和管理页切换共用同一份选择，按设备独立记忆。
const preferencesKey = "panfang:device-sections";
const sections: ResourcePurpose[] = ["watchface", "app", "extension", "resource_pack"];
const saved = new Map<string, ResourcePurpose>();
const subscribers = new Set<() => void>();
const normalize = (id: string) => id.trim().toUpperCase();
try {
  const entries = JSON.parse(localStorage.getItem(preferencesKey) || "[]");
  if (Array.isArray(entries)) {
    for (const item of entries.slice(-12)) {
      if (Array.isArray(item) && typeof item[0] === "string" && sections.includes(item[1])) {
        saved.set(normalize(item[0]), item[1]);
      }
    }
  }
} catch { /* 禁用存储时按本次使用记忆。 */ }

export function selectDeviceSection(id: string, section: ResourcePurpose) {
  const key = normalize(id);
  if (!key || saved.get(key) === section) return;
  saved.delete(key);
  saved.set(key, section);
  if (saved.size > 12) saved.delete(saved.keys().next().value!);
  persistSections();
}

export function forgetDeviceSection(id: string) {
  if (saved.delete(normalize(id))) persistSections();
}

function persistSections() {
  try { localStorage.setItem(preferencesKey, JSON.stringify([...saved])); } catch { /* 保留内存选择 */ }
  subscribers.forEach(update => update());
}

export function subscribeDeviceSection(update: () => void) {
  subscribers.add(update);
  return () => { subscribers.delete(update); };
}

export function deviceSection(id: string, available: readonly ResourcePurpose[]) {
  const section = saved.get(normalize(id));
  return section && available.includes(section) ? section : "watchface";
}

export function deviceSections(vivo: boolean, capable: boolean, hasModules: boolean, hasPacks: boolean) {
  const available: ResourcePurpose[] = ["watchface", "app"];
  if (!vivo && (capable || hasModules || hasPacks)) available.push("extension");
  if (!vivo && (capable || hasPacks)) available.push("resource_pack");
  return available;
}

export interface DeviceModule {
  moduleId: string;
  version: number;
  state: number;
  enabled: boolean | null;
  active: boolean | null;
  activationError: number;
}

export interface DeviceRuntime {
  frameworkRevision: number;
  targetId?: string | null;
  errorCode?: number;
  safeMode: boolean;
  modulesSkipped?: boolean;
  modules: DeviceModule[];
}

export interface DevicePack {
  themeId: string;
  name: string;
  version?: string | null;
  versionCode?: number | null;
}

const validId = (value: unknown): value is string =>
  typeof value === "string" && !!value.trim() && value.trim() === value;
const flag = (value: unknown) => value === null || typeof value === "boolean";

// 对原生返回和离线快照使用相同检查。不能信任损坏的空列表或含重复编号的操作目标。
export function parseDeviceRuntime(value: unknown): DeviceRuntime | undefined {
  const data = value as DeviceRuntime | null;
  if (!data || (data.modulesSkipped && !data.safeMode) || !Number.isSafeInteger(data.frameworkRevision) || typeof data.safeMode !== "boolean" ||
    !Array.isArray(data.modules) || !data.modules.every(m => m && validId(m.moduleId) &&
      Number.isSafeInteger(m.version) && Number.isSafeInteger(m.state) && Number.isSafeInteger(m.activationError) &&
      flag(m.enabled) && flag(m.active)) ||
    new Set(data.modules.map(m => m.moduleId)).size !== data.modules.length) return;
  return data;
}

// 安全模式只替换运行状态，历史模块仍是上次正常检测的记录。
export function runtimeForDisplay(live: DeviceRuntime, previous?: DeviceRuntime): DeviceRuntime {
  return live.safeMode ? { ...live, modules: previous?.modules ?? [] } : live;
}

export type RepairAction = "scan" | "safe_disable_all" | "safe_keep" | "safe_rollback_all" | "pin" | "unpin";
export function repairCommand(deviceAddr: string, action: RepairAction) {
  const args = { deviceAddr, confirmed: true };
  return action === "pin" || action === "unpin"
    ? { command: "resource_set_boot_persistence", args: { ...args, pinned: action === "pin" } }
    : { command: "resource_canopus_repair", args: { ...args, action } };
}

export function parseDevicePacks(value: unknown): DevicePack[] | undefined {
  if (!Array.isArray(value) || !value.every(p => p && validId(p.themeId) && typeof p.name === "string" &&
      (p.version == null || typeof p.version === "string") &&
      (p.versionCode == null || Number.isSafeInteger(p.versionCode))) ||
    new Set(value.map(p => p.themeId)).size !== value.length) return;
  return value;
}

export function moduleStatus(mod: DeviceModule | undefined) {
  if (!mod) return "状态待确认";
  if (mod.state === 14) return "停用待重启";
  if (mod.state === 17) return "等待隔离";
  if (mod.state === 19) return "等待重启";
  if (mod.state === 20) return "等待移除";
  if (mod.activationError) return "启用失败";
  if (mod.enabled === false) return mod.active === true ? "停用待重启" : "已停用";
  if (mod.active === true) return "运行中";
  if (mod.enabled === true) return mod.active === false ? "已启用，等待运行" : "已启用";
  return "启用状态待确认";
}

export function recordTime(time?: number, compact = false) {
  if (!time || !Number.isFinite(time)) return "";
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return "";
  const two = (n: number) => String(n).padStart(2, "0");
  const year = compact && date.getFullYear() === new Date().getFullYear() ? "" : `${date.getFullYear()}/`;
  return `${year}${two(date.getMonth() + 1)}/${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function moduleAction(mod?: DeviceModule) {
  switch (mod?.state) {
    case 3:
    case 4: return "enable";
    case 5:
    case 8: return "activate";
    case 9:
    case 13: return "disable";
    default: return;
  }
}
