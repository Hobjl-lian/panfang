import type { DeviceItem, OnboardingSource as Brand } from "./types";
import type { DeviceSnapshot } from "./deviceStore";

export function emptySelection(brand: Brand): DeviceItem {
  return { id: "", name: "", model: "", battery: null, brand };
}

/** 旧版小米名单可能要联网才能取回。本机快照按地址保存，vivo 另有独立的扫描记录。 */
export function restoreSelection(
  saved: DeviceItem | null, last: Brand | null, onboarding: Brand | null,
  vivo: DeviceItem[], snapshotIds: string[], hidden: string[],
  readSnapshot: (id: string) => DeviceSnapshot | undefined
) {
  const excluded = new Set(hidden.map(id => id.toUpperCase()));
  const visible = (d: DeviceItem) => typeof d.id === "string" && !excluded.has(d.id.toUpperCase());
  const selected = saved && visible(saved) ? saved : null;
  const known = new Set(vivo.map(d => d.id.toUpperCase()));
  const history = [...vivo, ...snapshotIds.filter(id => !known.has(id.toUpperCase()))
    .map(id => ({ ...emptySelection("xiaomi"), id, name: "小米设备" }))].filter(visible);
  const cleared = selected?.id === "" && selected.brand;
  const previous = last || cleared ? null : recoverLegacyDevice(selected, history, readSnapshot);
  const previousBrand = previous ? previous.brand ?? "xiaomi" : null;
  const brand = last ?? previousBrand ?? onboarding ?? (cleared || null);
  const device = previous ?? (brand && (!selected?.id || (selected.brand ?? "xiaomi") !== brand)
    ? emptySelection(brand) : selected);
  return { device, previousBrand };
}

/** 旧版点选就会记住设备。只认按设备地址保存的实机资料，空快照及其写入时间不算。 */
export function recoverLegacyDevice(
  selected: DeviceItem | null,
  history: readonly DeviceItem[],
  readSnapshot: (id: string) => DeviceSnapshot | undefined
): DeviceItem | null {
  let latest: DeviceItem | null = null;
  let latestAt = 0;
  for (const device of [selected, ...history]) {
    if (!device?.id) continue;
    const snapshot = readSnapshot(device.id);
    if (!snapshot) continue;
    const { dials, quickApps, runtime, runtimeAt, packs, packsAt, updatedAt } = snapshot;
    if (!dials.length && !quickApps.length && !runtime && !packs?.length) continue;
    const at = Math.max(updatedAt, runtime ? runtimeAt ?? 0 : 0, packs?.length ? packsAt ?? 0 : 0);
    if (!latest || at > latestAt) {
      latest = device;
      latestAt = at;
    }
  }
  return latest;
}

export function displayBrand({
  active, lastConnected, onboarding, previous, history
}: {
  active: Brand | null;
  lastConnected: Brand | null;
  onboarding: Brand | null;
  previous: Brand | null;
  history: Pick<DeviceItem, "brand">[];
}): Brand {
  // previous 只来自有设备快照的旧版存档。单纯点选留下的历史不能覆盖首次引导。
  return active ?? lastConnected ?? previous ?? onboarding ??
    (history.length && history.every(d => d.brand === "vivo") ? "vivo" : "xiaomi");
}

export function xiaomiLogoutAddresses(account: readonly { mac?: string | null }[], selected: DeviceItem) {
  const addresses = account.flatMap(device => device.mac ? [device.mac] : []);
  if (selected.id && selected.brand !== "vivo") addresses.push(selected.id);
  return addresses;
}

export function devicesOfBrand(devices: readonly DeviceItem[], brand: Brand) {
  return devices.filter(d => (d.brand ?? "xiaomi") === brand);
}

export function xiaomiAction(loggedIn: boolean, sync: "loading" | "ready" | "error" | "expired", busy: boolean, empty: boolean) {
  const loading = busy || (loggedIn && sync === "loading");
  const login = !loggedIn || sync === "expired";
  const label = loading ? "同步中…" : !loggedIn ? "登录小米账号" : login ? "重新登录小米账号"
    : sync === "error" ? "重新同步设备" : empty ? "重新获取设备" : "同步小米设备";
  return { loading, login, label };
}
