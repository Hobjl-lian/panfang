import { useEffect, useState } from "react";
import { Microphone } from "@phosphor-icons/react";
import { useTools } from "../app/DeviceToolsContext";
import { deviceTools, toolError, type Recording } from "../app/deviceTools";
import { PfListActions } from "../components/Button";
import { EmptyState, LoadError, LoadingState } from "../components/PageElements";
import { formatBytes } from "../tauri";
import { ToolPage, toolCard, toolList, toolName, toolRow, TransferProgress } from "./DeviceToolElements";

export default function DeviceRecordingsPage() {
  return <ToolPage kind="recordings"><Recordings /></ToolPage>;
}

function Recordings() {
  const { target, current, busy, receive, recordings } = useTools();
  const [items, setItems] = useState<Recording[]>();
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!target) return;
    let stale = false;
    setError("");
    setItems(undefined);
    void deviceTools.recordings(target).then(result => {
      if (!stale && current(target)) setItems(result.items);
    }).catch(e => {
      if (!stale && current(target)) setError(toolError(e));
    });
    return () => { stale = true; };
  }, [target, revision]);

  if (error) return <LoadError message={error} onRetry={() => refresh(n => n + 1)} />;
  if (!items) return <LoadingState label="正在读取录音" />;
  if (!items.length) return <EmptyState icon={<Microphone />} title="暂无录音" />;
  return <>
    {busy === "recordings" && <div className={toolCard}><TransferProgress /></div>}
    {exportError && <p role="alert" className="pf-note text-center text-balance">{exportError}</p>}
    <section className={toolList}>
      {items.map((item, index) => {
        const seconds = item.durationSecs;
        const time = item.createdAtMs && new Date(item.createdAtMs);
        const name = item.name || "未命名录音";
        return <div key={item.key || index} className={toolRow}>
          <div className="min-w-0 flex-1 space-y-1">
            <div className={toolName + " pf-fs-16 font-medium"}>{name}</div>
            <div className="pf-note flex flex-wrap gap-x-3 tabular-nums">
              {seconds != null && <span>{Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, "0")}</span>}
              {item.size != null && <span>{formatBytes(item.size)}</span>}
            </div>
            {!!time && Number.isFinite(+time) && <p className="pf-meta tabular-nums">{time.toLocaleString("zh-CN", {
              year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
            })}</p>}
            {!item.exportable && <p className="pf-note text-balance">手表未提供可导出的文件</p>}
          </div>
          <PfListActions label="导出" name={name} variant="primary-soft"
            disabled={!item.exportable || !item.key || !!busy || recordings.some(file => file.recordKey === item.key)}
            onAction={() => { setExportError(""); void receive(item.key, setExportError); }} />
        </div>;
      })}
    </section>
  </>;
}
