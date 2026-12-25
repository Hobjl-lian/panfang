import { useEffect, useRef, useState } from "react";
import { invoke, listen } from "../tauri";

type Request = {
  requestId: string; kind: "canopus" | "firmware"; sourceName: string; isPlugin: boolean;
  resourceName: string; deviceName: string; addr: string; firmware: string;
};

export function useHighRiskConfirmation() {
  const [queue, setQueue] = useState<Request[]>([]);
  const resolving = useRef(false);
  const request = queue[0];
  useEffect(() => {
    if (!listen || !invoke) return;
    let disposed = false;
    const subscription = listen("panfang://high-risk-confirm-request", ({ payload }) => {
      if (disposed || !payload?.requestId) return;
      setQueue(items => items.some(item => item.requestId === payload.requestId) ? items : [...items, payload]);
    });
    return () => { disposed = true; void subscription.then(unlisten => unlisten()); };
  }, []);
  function respond(approved: boolean) {
    if (!request || resolving.current || !invoke) return;
    resolving.current = true;
    const { requestId } = request;
    void invoke("respond_high_risk_write_confirm", { requestId, approved })
      .catch(() => { /* 请求可能已随设备断开而失效 */ })
      .finally(() => {
        setQueue(items => items.filter(item => item.requestId !== requestId));
        resolving.current = false;
      });
  }
  return { request, respond };
}
