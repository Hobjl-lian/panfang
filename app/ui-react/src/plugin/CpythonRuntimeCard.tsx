import { reportFailure } from "../app/diagnosticEvents.ts";
import { pluginErrorText } from "./displayError";
/** 仅在用户打开缺少运行组件的插件时展示。 */
import { useCallback, useEffect, useState } from "react";
import { PfButton } from "../components/Button";
import { formatBytes } from "../tauri";
import {
  cancelCpythonRuntimeDownload,
  createInitialCpythonStatus,
  fetchCpythonRuntimeStatus,
  startCpythonRuntimeDownload,
  subscribeCpythonRuntimeProgress,
} from "./cpythonRuntime";
import type { CpythonRuntimeAssetStatus } from "./types";

export interface CpythonRuntimeCardProps {
  /** 资产就绪后回调（用于触发 waiting_runtime 插件重新初始化） */
  onReady?: () => void;
  /** 外部轻提示 */
  onToast?: (msg: string, kind?: "success" | "info" | "error") => void;
}

export function CpythonRuntimeCard({ onReady, onToast }: CpythonRuntimeCardProps) {
  const [status, setStatus] = useState<CpythonRuntimeAssetStatus>(createInitialCpythonStatus);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const next = await fetchCpythonRuntimeStatus();
    setStatus(next);
  }, []);

  useEffect(() => {
    void refresh();
    let disposed = false;
    let unsub: (() => void) | null = null;
    void subscribeCpythonRuntimeProgress((ev) => {
      if (disposed) return;
      if (ev.stage === "error") reportFailure("plugin", "runtime_download", ev.error || ev.message);
      setStatus((prev) => {
        const total =
          typeof ev.totalBytes === "number" && ev.totalBytes > 0
            ? ev.totalBytes
            : prev.expectedBytes;
        const downloaded =
          typeof ev.downloadedBytes === "number" && ev.downloadedBytes >= 0
            ? ev.downloadedBytes
            : prev.downloadedBytes;
        const pct =
          typeof ev.progress === "number" && Number.isFinite(ev.progress)
            ? Math.max(0, Math.min(1, ev.progress))
            : total > 0
              ? Math.min(1, downloaded / total)
              : prev.progress;
        return {
          ...prev,
          stage: (ev.stage as CpythonRuntimeAssetStatus["stage"]) || prev.stage,
          expectedBytes: total,
          downloadedBytes: downloaded,
          progress: pct,
          message: ev.message ?? prev.message,
          error: ev.error ?? null,
          updatedAt: Date.now(),
        };
      });
    }).then((fn) => {
      if (disposed) fn();
      else unsub = fn;
    });
    return () => {
      disposed = true;
      unsub?.();
    };
  }, [refresh]);

  const handleDownload = async (forceRedownload = false) => {
    if (busy) return;
    setBusy(true);
    setStatus((prev) => ({
      ...prev,
      stage: "downloading",
      error: null,
      message: null,
    }));
    try {
      const next = await startCpythonRuntimeDownload({ forceRedownload });
      setStatus(next);
      if (next.stage === "ready") {
        onReady?.();
      } else if (next.stage === "error" || next.error) {
        reportFailure("plugin", "runtime_download", next.error || next.message || next.stage);
        onToast?.(pluginErrorText(next.error, "运行组件下载失败，请稍后重试"), "error");
      }
    } catch (error) {
      reportFailure("plugin", "runtime_download", error);
      const message = pluginErrorText(error, "运行组件下载失败，请稍后重试");
      setStatus(prev => ({ ...prev, stage: "error", error: message }));
      onToast?.(message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    const ok = await cancelCpythonRuntimeDownload().catch(() => false);
    if (!ok) {
      onToast?.("未能取消下载，请重试", "error");
      return;
    }
    setStatus((prev) => ({
      ...prev,
      stage: "canceled",
      message: "已取消下载，可随时点击恢复下载",
      error: null,
    }));
    onToast?.("已取消下载");
  };

  const pctDisplay = Math.round(status.progress * 100);

  const downloading = status.stage === "downloading";
  const verifying = status.stage === "verifying";
  const ready = status.stage === "ready";
  const failed = status.stage === "error" || status.stage === "unsupported";

  return (
    <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col items-center gap-3 text-center">
      <h2 role="status" className="pf-fs-16 font-semibold">
        {ready ? "组件已就绪" : verifying ? "正在检查文件…" : downloading ? "正在下载组件"
          : failed ? "暂时无法下载组件" : "首次使用需要下载组件"}
      </h2>
      {downloading || verifying ? (
        <div className="w-full">
          <div className="w-full h-2 rounded-full bg-[var(--pf-bg-6)] overflow-hidden">
            <div className="h-full rounded-full bg-[var(--pf-primary)]" style={{ width: (verifying ? 100 : pctDisplay) + "%" }} />
          </div>
          {downloading && <p className="mt-2 pf-note">{formatBytes(status.downloadedBytes)} / {formatBytes(status.expectedBytes)}</p>}
        </div>
      ) : failed ? (
        <p className="pf-note">{status.stage === "unsupported" ? "当前手机暂不支持此插件" : pluginErrorText(status.error, "运行组件下载失败，请稍后重试")}</p>
      ) : !ready && (
        <p className="pf-note">约 {formatBytes(status.expectedBytes)}，下载后自动打开插件。</p>
      )}
      {downloading ? (
        <PfButton variant="secondary" size="sm" onClick={() => void handleCancel()}>取消下载</PfButton>
      ) : !verifying && status.stage !== "unsupported" && (
        <PfButton size="sm" disabled={busy} onClick={() => void handleDownload(failed)}>
          {ready ? "继续打开" : failed ? "重试" : "下载并打开"}
        </PfButton>
      )}
    </section>
  );
}
