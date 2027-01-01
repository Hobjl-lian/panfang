import { useRef, useState } from "react";
import { invoke, listen } from "../../tauri";
import { completeSupplement, paidSupplementRecord, type ResourceRecord } from "../resourceRecords";
import { supplementFailure, supplementProgress, supplementResult, type SupplementView } from "../paidSupplement";

export function usePaidSupplement(deviceId: string, connected: (addr: string) => boolean) {
  const [view, setView] = useState<SupplementView | null>(null);
  const active = useRef<string | null>(null);
  const stopping = useRef(false);
  const transfer = async (row: ResourceRecord, reboot = false, bundled = false) => {
    if (active.current) return false;
    const { id, variantId, pluginId, supplementAssetDigest, supplementAssetId } = row;
    const initial: SupplementView = { row, deviceId, stage: "checking", percent: 0 };
    if (reboot || !connected(deviceId)) {
      setView({ ...initial, stage: "reconnect" });
      return false;
    }
    if (!invoke || !row.paidSupplement || !variantId || !pluginId || !supplementAssetDigest || !supplementAssetId ||
      !paidSupplementRecord(deviceId, id, variantId, { assetId: supplementAssetId, sha256Plain: supplementAssetDigest, pluginId })) {
      setView({ ...initial, stage: "pending", hint: "安装记录已变化，请刷新作品" });
      return false;
    }
    const taskId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
    active.current = taskId;
    stopping.current = false;
    setView(initial);
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen?.("paid-supplement-progress", ({ payload }) => {
        if (payload?.taskId === taskId && active.current === taskId) {
          setView(prev => prev && supplementProgress(prev, payload.stage, payload.percent));
        }
      });
      if (stopping.current) throw new Error("已取消");
      if (!connected(deviceId)) throw new Error("设备已断开");
      const result = await invoke("paid_supplement_transfer", {
        addr: deviceId, taskId, selection: { productId: id, variantId, pluginId,
          assetId: supplementAssetId, sha256Plain: supplementAssetDigest },
      });
      const stage = supplementResult(result);
      if (stage === "completed") {
        const saved = completeSupplement(deviceId, id, variantId, supplementAssetDigest, supplementAssetId);
        setView(bundled ? null : saved ? { ...initial, stage, percent: 100 } :
          { ...initial, stage: "pending", hint: "手表已确认，本机记录未更新，请刷新作品核对" });
        return saved;
      }
      setView({ ...initial, stage });
    } catch (error) {
      const stage = supplementFailure(error);
      setView({ ...initial, stage, hint: stage === "pending" ? String(error).replace(/^Error: /, "") : undefined });
    } finally {
      active.current = null;
      unlisten?.();
    }
    return false;
  };
  return {
    view, transfer,
    close: () => { if (!active.current) setView(null); },
    retry: () => { if (view?.deviceId === deviceId) void transfer(view.row); else setView(null); },
    cancel: () => {
      stopping.current = true;
      if (active.current) void invoke?.("paid_supplement_cancel", { taskId: active.current }).catch(() => {});
    },
  };
}
