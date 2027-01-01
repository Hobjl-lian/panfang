import { useEffect, useState } from "react";
import { marketOrder, type MarketFace, type MarketOrder, type MarketOrderRequest } from "../tauri.ts";
import { catalogueRequest } from "./catalogueRequest.ts";
import { resourcePackage } from "./firmwareResources.ts";

const halfDayMs = 43_200_000;
const beijingOffsetMs = 28_800_000;
const featuredRetryMs = [3_000, 10_000, 30_000, 60_000];

export function halfDaySlot(nowMs = Date.now()) {
  return Math.floor((nowMs + beijingOffsetMs) / halfDayMs);
}

export function useHalfDaySlot(active: boolean) {
  return useFeaturedRefreshKey(active).slot;
}

export function useFeaturedRefreshKey(active: boolean, nextTransitionAt?: number | null) {
  const [slot, setSlot] = useState(halfDaySlot);
  // 新排期到达时只重置退避，保留刚取到的缓存键，避免切回旧栏目。
  const [refreshId, setRefreshId] = useState<string>();
  useEffect(() => {
    if (!active) return;
    let timer: number;
    let attempt = 0;
    let lastAttempt = -Infinity;
    function sync() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const now = Date.now();
      const current = halfDaySlot(now);
      setSlot(current);
      let next = (current + 1) * halfDayMs - beijingOffsetMs;
      if (nextTransitionAt != null) {
        const transition = nextTransitionAt * 1000;
        if (transition <= now) {
          // 断网或手机时间偏快时，旧排期会保留。合并同时到来的唤醒事件。
          if (now - lastAttempt >= 1_000 || now < lastAttempt) {
            lastAttempt = now;
            attempt++;
            setRefreshId(now + ":" + attempt);
          }
          const delay = featuredRetryMs[Math.min(attempt - 1, featuredRetryMs.length - 1)];
          next = Math.min(next, lastAttempt + delay);
        } else if (transition > now) {
          attempt = 0;
          lastAttempt = -Infinity;
          next = Math.min(next, transition);
        }
      }
      timer = window.setTimeout(sync, next - now);
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
    };
  }, [active, nextTransitionAt]);
  return { slot, refreshKey: refreshId == null ? slot : slot + ":" + refreshId };
}

export function orderByIds<T extends { id: string }>(items: T[], ids?: readonly string[]): T[] {
  if (!Array.isArray(ids) || !ids.length) return items.slice();
  const positions = new Map<string, number>();
  ids.forEach((id, i) => { if (!positions.has(id)) positions.set(id, i); });
  return items.slice().sort((a, b) =>
    (positions.get(a.id) ?? ids.length) - (positions.get(b.id) ?? ids.length));
}

export function catalogueHints(rows: MarketFace[], products: { product_id: string }[],
  installed: { packageName: string }[] | null) {
  const owned = new Set(products.map(p => p.product_id.trim()));
  const live = installed && new Set(installed.map(app => app.packageName.trim()));
  const ids = new Set<string>();
  const packages = new Set<string>();
  for (const row of rows) {
    const id = row.paidProductId?.trim();
    if (id && owned.has(id)) ids.add(id);
    const pkg = resourcePackage(row);
    if (pkg && (live ? live.has(pkg) : row.installed)) packages.add(pkg);
  }
  return { ownedProductIds: [...ids].sort(), installedPackages: [...packages].sort() };
}

type Device = Pick<MarketOrderRequest, "w" | "h" | "model" | "device" | "vendor" | "member" |
  "deviceCode" | "deviceFirmware" | "previewUnconnected">;

// 同一目录的相同请求共享结果。请求签名只存在内存中，切换目录时整体替换。
export function createOrderScope(device: Device, revision: number, send = marketOrder) {
  const pending = new Map<string, Promise<MarketOrder | null>>();
  const cache = new Map<string, MarketOrder>();
  function read(key: string, request: MarketOrderRequest) {
    const ready = cache.get(key);
    if (ready) return Promise.resolve(ready);
    const running = pending.get(key);
    if (running) return running;
    const task = catalogueRequest(send({ ...device, ...request })).then(result => {
      if (!result || result.orderRevision == null || result.configRevision == null ||
          (revision && result.configRevision !== revision)) return null;
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(key, result);
      return result;
    }).catch(() => null).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  }
  return { read, cache };
}

type Scope = ReturnType<typeof createOrderScope>;
type Result = { scope: Scope; key: string; snapshot?: string; requestKey: string; data: MarketOrder | null };

export function subscribeOrder(scope: Scope, key: string, request: MarketOrderRequest,
  deliver: (data: MarketOrder | null) => void) {
  let current = true;
  void scope.read(key, request).then(data => { if (current) deliver(data); });
  return () => { current = false; };
}

export function useMarketOrder(scope: Scope, request: MarketOrderRequest | null, snapshot?: string, slot: number | string = halfDaySlot()) {
  const rotates = request?.scene === "home_curation" || request?.scene === "feed";
  const requestKey = request ? JSON.stringify([request, snapshot]) : "";
  const key = rotates ? requestKey + ":" + slot : requestKey;
  const [last, setLast] = useState<Result>();
  useEffect(() => {
    if (!request) return;
    // 命中缓存的结果也记下来，跨半天等新顺序时可以继续展示。
    return subscribeOrder(scope, key, request, data => setLast(prev => ({
      scope, key, snapshot, requestKey,
      data: data ?? (rotates && prev?.scope === scope && prev.snapshot === snapshot && prev.requestKey === requestKey
        ? prev.data : null),
    })));
  }, [scope, key]);
  const cached = scope.cache.get(key);
  const previous = last?.scope === scope && last.snapshot === snapshot ? last : undefined;
  const loading = !!key && !cached && previous?.key !== key;
  const keep = loading && (request?.scene === "home_curation" || (rotates && previous?.requestKey === requestKey));
  return { data: cached ?? (previous && (previous.key === key || keep) ? previous.data : null), loading };
}
