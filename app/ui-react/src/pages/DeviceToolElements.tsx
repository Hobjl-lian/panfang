import type { ReactNode } from "react";
import { useTools, type Pending } from "../app/DeviceToolsContext";
import { formatBytes } from "../tauri";
import { PfButton } from "../components/Button";
import { EmptyState, LoadError, LoadingState } from "../components/PageElements";

export const toolCard = "min-w-0 bg-[var(--pf-card)] pf-card-border rounded-[20px] p-4";
export const toolList = toolCard + " divide-y divide-[var(--pf-bd-5)]";
export const toolName = "pf-scroll-name pf-device-name no-scrollbar";
export const toolRow = "flex items-center gap-3 py-4 first:pt-1 last:pb-1";
export const toolPage = "flex-1 min-h-0 overflow-y-auto no-scrollbar pf-gutter subpage-top pb-10 text-[var(--pf-ink)]";

export function ToolPage({ kind, children }: { kind: "music" | "recordings"; children: ReactNode }) {
  const { target, opened, keys, failure, reload, recordings } = useTools();
  return <div data-rb="y" data-rb-always="1" className={toolPage + " pf-state-layout pf-tool-page"}>
    <div className="pf-state-layout min-h-full pf-tool-content">
      {kind === "recordings" && recordings.map(file => <div key={file.file.exportId} className={toolCard}><SaveFile pending={file} /></div>)}
      {failure ? <LoadError message={failure} onRetry={reload} />
        : !target || opened !== target ? <EmptyState title="连接已变化" note="请从设备详情重新打开" />
        : !keys.includes(kind) ? <EmptyState title="设备暂不支持此操作" />
        : children}
    </div>
  </div>;
}

export function Meter({ value, label }: { value: number; label: string }) {
  const percent = Math.round(Math.max(0, Math.min(value, 100)));
  return <div role="progressbar" aria-label={label} aria-valuenow={percent} className="h-1.5 rounded-full bg-[var(--pf-bg-7)]">
    <div className="h-full rounded-full bg-[var(--pf-primary-solid)]" style={{ width: percent + "%" }} />
  </div>;
}

export function TransferProgress() {
  const { progress: p } = useTools();
  if (!p) return <LoadingState label="准备中" />;
  const label = {
    preparing: "准备中", waitingDevice: "等待设备", transferring: p.kind === "musicUpload" ? "导入中" : "接收中",
    verifying: "正在检查文件", readyToSave: "接收完成", saving: "保存中", completed: "已完成", failed: "传输未完成",
  }[p.phase];
  const percent = p.totalBytes && p.transferredBytes != null ? p.transferredBytes / p.totalBytes * 100
    : p.progress == null ? null : p.progress * 100;
  if (p.phase !== "transferring" || percent == null) return <LoadingState label={label} />;
  return <div className="py-3 space-y-3 tabular-nums text-center">
    <div className="flex justify-center gap-2 items-center pf-fs-16" role="status">
      {label}<span>{Math.min(100, Math.round(percent))}%</span>
    </div>
    <Meter value={percent} label={label} />
    {p.totalBytes != null && p.transferredBytes != null &&
      <p className="pf-note">{formatBytes(p.transferredBytes)} / {formatBytes(p.totalBytes)}</p>}
  </div>;
}

export function SaveFile({ pending }: { pending: Pending }) {
  const { saving, save } = useTools();
  return <div className="space-y-3 text-center">
    <p className="pf-fs-16 font-medium pf-scroll-name pf-device-name no-scrollbar select-text">{pending.file.fileName}</p>
    <p className="pf-note">{formatBytes(pending.file.size)}</p>
    {pending.retry && <p className="pf-note text-balance" role="status">{pending.error || "尚未保存，可重新保存"}</p>}
    <PfButton size="md" className="w-full" onClick={() => save(pending)} disabled={!!saving}>
      {saving === pending.file.exportId ? "保存中" : pending.retry ? "重新保存" : pending.recordKey === undefined ? "保存日志" : "保存录音"}
    </PfButton>
  </div>;
}
