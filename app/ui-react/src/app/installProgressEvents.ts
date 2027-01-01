import type { RefObject } from "react";

export interface InstallProgressTarget {
  installBeat: RefObject<number>;
  installBusyRef: RefObject<boolean>;
  trialProgressLabel: RefObject<string>;
  paidTarget: RefObject<{ batch?: { batchId: number } } | null>;
  noteInstallEta: (ratio: number) => void;
  resetInstallEta: () => void;
  setInstallEtaSec: (seconds: number | null) => void;
  setInstallProgress: (percent: number) => void;
  setProgressPhase: (text: string) => void;
  setInstallStoppable: (stoppable: boolean) => void;
}

type ProgressEvent = { payload: unknown };

export function installProgressEvents({
  installBeat, installBusyRef, trialProgressLabel, paidTarget, noteInstallEta, resetInstallEta,
  setInstallEtaSec, setInstallProgress, setProgressPhase, setInstallStoppable,
}: InstallProgressTarget) {
  // 表盘编辑进度：映射到设计稿的进度文案 / 进度条
  const edit = (ev: ProgressEvent) => {
    installBeat.current = Date.now();
    const p = (ev.payload || {}) as {
      phase?: string;
      detail?: string;
      sent?: number | null;
      total?: number | null;
    };
    let text = p.detail || p.phase || "";
    if (p.total && p.total > 0) {
      const ratio = (p.sent || 0) / p.total;
      noteInstallEta(ratio);
      const pct = Math.min(100, Math.round(ratio * 100));
      setInstallProgress(pct);
      text = `${text} ${pct}%`;
    }
    if (text) setProgressPhase(text);
  };

  // 本地资源安装进度：Rust 侧 install_file_bytes 推的 SendMassCallbackData
  // （字段是 snake_case：progress 0~1、total_parts / current_part_num 分片号、
  //  actual_data_payload_len 本次分片字节数；语义与兑换流程的假进度完全不同）
  const install = (ev: ProgressEvent) => {
    if (!installBusyRef.current) return;
    const p = (ev.payload || {}) as {
      progress?: number;
      total_parts?: number;
      current_part_num?: number;
      actual_data_payload_len?: number;
    };
    const ratio = Number(p.progress);
    if (!Number.isFinite(ratio)) return;
    installBeat.current = Date.now();
    noteInstallEta(ratio);
    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    if (pct >= 100) {
      setInstallEtaSec(null);
      setInstallProgress(100);
      setProgressPhase(`${trialProgressLabel.current}传输完成，等待手表确认…`);
      return;
    }
    setInstallProgress(pct);
    setProgressPhase(`${trialProgressLabel.current}正在传输至手环 ${pct}%...`);
  };

  // vivo 安装阶段：push → trigger → wait → done（百分比仍由 wf-install-progress 报）
  const stage = (ev: ProgressEvent) => {
    if (!installBusyRef.current) return;
    installBeat.current = Date.now();
    const stage = String((ev.payload as { stage?: string } | null)?.stage || "");
    switch (stage) {
      case "waiting_busy":
        resetInstallEta();
        setInstallProgress(0);
        setProgressPhase("手环正忙，正在等待重试…");
        break;
      case "retrying_busy":
        resetInstallEta();
        setInstallProgress(0);
        setProgressPhase("手环已空出，正在重试安装…");
        break;
      case "reconnecting":
      case "retrying":
        resetInstallEta();
        setInstallProgress(0);
        setProgressPhase(stage === "reconnecting" ? "连接中断，正在重新连接…" : "已重新连接，正在重试安装…");
        break;
      case "push":
        setProgressPhase("正在传输至手表…");
        break;
      case "push_done":
        setProgressPhase("传输完成，正在通知手表安装…");
        break;
      case "trigger":
        setProgressPhase("正在通知手表安装…");
        break;
      case "wait":
        setProgressPhase("手表正在安装，请稍候…");
        break;
      case "done":
        setInstallProgress(100);
        setProgressPhase("正在核对安装结果…");
        break;
    }
  };

  // 付费表盘进度：验证授权 → 下载（按字节）→ 解密 → 传输（交给 wf-install-progress 报百分比）
  const paid = (ev: ProgressEvent) => {
    if (!installBusyRef.current) return;
    installBeat.current = Date.now();
    const p = (ev.payload || {}) as {
      phase?: string;
      detail?: string;
      percent?: number | null;
      batchId?: number;
      remaining?: number;
    };
    switch (p.phase) {
      case "batch":
        if (p.batchId && p.batchId === paidTarget.current?.batch?.batchId) {
          setInstallStoppable((p.remaining ?? 0) > 1);
        }
        break;
      case "auth":
        setProgressPhase(p.detail || "正在验证授权…");
        break;
      case "download": {
        const pct = typeof p.percent === "number" ? p.percent : 0;
        setInstallProgress(pct);
        // detail 里带「第 N/M 个表盘」（拆包版本依次安装），优先用它
        setProgressPhase(`${trialProgressLabel.current}${p.detail || "正在下载表盘"} ${pct}%`);
        break;
      }
      case "decrypt":
        setProgressPhase(p.detail || "正在准备…");
        break;
      case "transfer":
        setProgressPhase(`${trialProgressLabel.current}${p.detail || "正在传输至手环…"}`);
        break;
      case "done":
        setInstallProgress(100);
        setProgressPhase("正在核对安装结果…");
        break;
      case "error":
        break;
      default:
        if (p.detail) setProgressPhase(p.detail);
    }
  };

  return { edit, install, stage, paid };
}
