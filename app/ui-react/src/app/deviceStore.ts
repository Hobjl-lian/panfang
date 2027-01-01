import type { InstalledDial, InstalledQuickApp } from "./types";
import { forgetDeviceSection, parseDeviceRuntime, parseDevicePacks, type DeviceRuntime, type DevicePack } from "./deviceSections.ts";
import { clearResourceRecords } from "./resourceRecords.ts";

const STORAGE_KEY = "panfang:device-snapshots";
const VERSION = 1;
const MAX_DEVICES = 6;

export interface DeviceSnapshot {
  dials: InstalledDial[];
  archivedIds: Record<string, boolean>;
  luaIds: Record<string, boolean>;
  nativeIds: Record<string, boolean>;
  quickApps: InstalledQuickApp[];
  runtime?: DeviceRuntime;
  runtimeAt?: number;
  packs?: DevicePack[];
  packsAt?: number;
  updatedAt: number;
}

export const normalizeMac = (addr: string) => addr.replace(/\p{White_Space}/gu, "").toUpperCase();
export const deviceDialKey = (addr: string, id: string) => `${normalizeMac(addr)}:${id}`;

export function emptyDeviceSnapshot(): DeviceSnapshot {
  return {
    dials: [],
    archivedIds: Object.create(null),
    luaIds: Object.create(null),
    nativeIds: Object.create(null),
    quickApps: [],
    updatedAt: 0
  };
}

function readFlags(input: unknown): Record<string, boolean> {
  const flags: Record<string, boolean> = Object.create(null);
  if (input && typeof input === "object" && !Array.isArray(input)) {
    for (const [id, value] of Object.entries(input)) {
      if (value === true) flags[id] = true;
    }
  }
  return flags;
}

const snapshots = new Map<string, DeviceSnapshot>();
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (data?.version !== VERSION || !Array.isArray(data.entries)) return;
    for (const entry of data.entries.slice(-MAX_DEVICES)) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
      const addr = normalizeMac(entry[0]);
      const saved = entry[1] as Partial<DeviceSnapshot> | null;
      if (!addr || !saved || typeof saved.updatedAt !== "number") continue;
      snapshots.set(addr, {
        dials: Array.isArray(saved.dials)
          ? saved.dials.filter(d => d && typeof d.id === "string" && typeof d.name === "string")
          : [],
        quickApps: Array.isArray(saved.quickApps)
          ? saved.quickApps.filter(a => a && typeof a.packageName === "string" && typeof a.name === "string")
          : [],
        archivedIds: readFlags(saved.archivedIds),
        luaIds: readFlags(saved.luaIds),
        nativeIds: readFlags(saved.nativeIds),
        runtime: parseDeviceRuntime(saved.runtime),
        runtimeAt: saved.runtimeAt,
        packs: parseDevicePacks(saved.packs),
        packsAt: saved.packsAt,
        updatedAt: saved.updatedAt
      });
    }
  } catch {
    // 旧版本、损坏数据或 WebView 禁用存储时仍可使用内存快照。
  }
}

function save(addr: string, snapshot: DeviceSnapshot) {
  snapshots.delete(addr);
  snapshots.set(addr, snapshot);
  while (snapshots.size > MAX_DEVICES) {
    const oldest = snapshots.keys().next();
    if (!oldest.done) snapshots.delete(oldest.value);
  }
  persist();
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: VERSION, entries: Array.from(snapshots) }));
  } catch {
    // 设备切换不依赖 localStorage 写入成功。
  }
}

export function deviceSnapshotAddresses(): string[] {
  load();
  return [...snapshots.keys()];
}

export function readDeviceSnapshot(addr: string, touch = false): DeviceSnapshot | undefined {
  load();
  const key = normalizeMac(addr);
  const snapshot = snapshots.get(key);
  if (snapshot && touch) save(key, snapshot);
  return snapshot;
}

export function updateDeviceSnapshot(
  addr: string,
  patch: Partial<DeviceSnapshot> | ((previous: DeviceSnapshot) => Partial<DeviceSnapshot>)
): DeviceSnapshot {
  load();
  const key = normalizeMac(addr);
  const previous = snapshots.get(key) ?? emptyDeviceSnapshot();
  const next = {
    ...previous,
    ...(typeof patch === "function" ? patch(previous) : patch),
    updatedAt: Date.now()
  };
  if (key) save(key, next);
  return next;
}

export function forgetDeviceSnapshots(addresses: string[]) {
  load();
  for (const addr of addresses) {
    snapshots.delete(normalizeMac(addr));
    forgetDeviceSection(addr);
    clearResourceRecords(addr);
  }
  persist();
}

/** 模块和主题各自保留读取时间，不能把旧表盘或快应用快照标为刚刚同步。 */
export function saveDeviceResources(addr: string, patch: Pick<DeviceSnapshot, "runtime" | "runtimeAt" | "packs" | "packsAt">) {
  const key = normalizeMac(addr);
  if (key) save(key, { ...(readDeviceSnapshot(key) ?? emptyDeviceSnapshot()), ...patch });
}
