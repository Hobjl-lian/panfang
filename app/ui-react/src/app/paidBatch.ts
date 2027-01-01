import type { PaidFile, PaidVariant } from "./types";
import { paidMaintenanceNotice } from "./firmwareResources.ts";

export type PaidBatch = { addr: string; batchId: number };
export const paidSelectionChanged = "安装清单已变化，请重新选择表盘";
export const paidTargetChanged = "设备或账号已变化，请重新选择表盘";

export function paidBatchIssue(error: unknown) {
  const message = String(error);
  if (message.includes("variant_maintenance") || message.includes(paidMaintenanceNotice)) return paidMaintenanceNotice;
  if (message.includes("paid_selection_target_changed") || message.includes(paidTargetChanged)) return paidTargetChanged;
  if (message.includes("paid_selection_changed") || message.includes(paidSelectionChanged)) return paidSelectionChanged;
  return null;
}

export function absentPaidDials(variant: PaidVariant, live: ReadonlySet<string> | null) {
  const absent = new Set<string>();
  const packages = variant.packages ?? [];
  if (!variant.has_update || packages.length < 2 || !live) return absent;

  // 删除后刷新也会标成「新增」。有实装待更新款时，以手表清单为准。
  const updates = new Set(variant.update_file_ids);
  const hasInstalledUpdate = packages.some(pkg =>
    updates.has(pkg.file_id) && pkg.watchface_id?.trim() && live.has(pkg.watchface_id.trim()));
  for (const pkg of packages) {
    const id = pkg.watchface_id?.trim();
    if (id && !live.has(id) && (hasInstalledUpdate || !pkg.new)) absent.add(pkg.file_id);
  }
  return absent;
}

/** A single preview is still an explicit selection. Never silently drop an update. */
export function paidBatchSelection(files: PaidFile[], updates: string[], removed?: ReadonlySet<string>) {
  const ids = files.map(file => file?.file_id);
  if (!ids.length || ids.some(id => !id?.trim()) || new Set(ids).size !== ids.length) {
    throw new Error(paidSelectionChanged);
  }
  // 待更新包全被删除时也保留更新模式，不能退回首次安装的默认全选。
  const updateMode = updates.length > 0;
  const wanted = new Set(updates.filter(id => !removed?.has(id)));
  const picked = ids.map(id => updateMode ? wanted.has(id) : !removed?.has(id));
  const selected = ids.filter((_, i) => picked[i]);
  if (wanted.size && selected.length !== wanted.size) throw new Error(paidSelectionChanged);
  return { picked, selected, updateMode };
}
