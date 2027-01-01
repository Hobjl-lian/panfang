import { useEffect, useRef } from "react";

export const loadVideoStudio = () => import("../VideoWatchface");
export const loadDepthStudio = () => import("../DepthWatchface");
const studios = [loadVideoStudio, loadDepthStudio];

/** 只预热代码。离开首页、开始连接或切后台就撤掉尚未开始的工作。 */
export function useCreatorWarmup(ready: boolean) {
  const next = useRef(0);
  useEffect(() => {
    if (!ready || next.current >= studios.length) return;
    let disposed = false;
    let timer: number | undefined;
    let idle: number | undefined;
    const cancel = () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
    };
    const run = () => {
      if (disposed || document.hidden || next.current >= studios.length) return;
      const load = studios[next.current++];
      void load().catch(() => {}).finally(schedule);
    };
    function schedule() {
      if (disposed) return;
      cancel();
      if (document.hidden || next.current >= studios.length) return;
      timer = window.setTimeout(() => {
        if (typeof window.requestIdleCallback === "function") {
          idle = window.requestIdleCallback(deadline => {
            if (deadline.timeRemaining() >= 8) run();
            else schedule();
          });
        } else run();
      }, 1800);
    }
    document.addEventListener("visibilitychange", schedule);
    schedule();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", schedule);
      cancel();
    };
  }, [ready]);
}
