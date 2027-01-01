import { useEffect, useRef, useState } from "react";
import type { MarketFace, MarketList } from "../tauri";
import type { FlowStep, TabKey } from "./types";

// Only the visible screen may ask for more rows. The market keeps its own scroll/search policy.
export function marketPageDemand(step: FlowStep, tab: TabKey, kind: "faces" | "apps", browsing: boolean, connected = false) {
  if (step === "market_quick" || step === "market_category" || step === "market_categories" || step === "market_ranking" || step === "market_updates") return "browse";
  if (step === "main" && tab === "market") return browsing ? "browse" : null;
  if (step === "paid_dials" || (step === "main" && (tab === "manage" || (tab === "home" && connected))) ||
      ((step === "photo_templates" || step === "photo_home") && kind === "faces")) return "supplement";
  return null;
}

type Demand = NonNullable<ReturnType<typeof marketPageDemand>>;

type Pager = {
  current: () => boolean;
  load: (offset: number, snapshot: string) => Promise<MarketList>;
  append: (rows: MarketFace[]) => void;
  reset: (first: MarketList, batches: MarketFace[][]) => void;
};

type Screen = [number, number] | null;

// Membership can arrive after either first page, even outside the market.
// Both catalogues need fresh cursors for cross-category search and other tabs.
export function syncMarketTier(
  previous: { current: string | null }, tier: string | null,
  faces: (silent: boolean) => void, apps: (silent: boolean) => void,
) {
  if (previous.current === tier) return;
  previous.current = tier;
  faces(true);
  apps(true);
}

export function marketReadGuard(scope: { current: string }, key: string, request: {current: number}) {
  const id = ++request.current;
  return () => scope.current === key && request.current === id;
}

// Only share an in-flight read. Reconnecting or switching watch must never reuse the old result.
export function readMarketScreen(
  reads: Map<string, Promise<Screen>>, bucket: string, connection: number,
  args: { model: string; addr: string | null; device: string | null },
  load: () => Promise<Screen>,
): Promise<Screen> {
  const key = JSON.stringify([bucket, connection, args.model, args.addr, args.device]);
  const pending = reads.get(key);
  if (pending) return pending;
  const request = load().finally(() => {
    if (reads.get(key) === request) reads.delete(key);
  });
  reads.set(key, request);
  return request;
}

function continuation(page: MarketList, offset: number, snapshot: string) {
  if (!Array.isArray(page.faces) || page.snapshot !== snapshot || page.offset !== offset ||
      (page.nextOffset != null && (page.nextOffset !== offset + page.faces.length || page.nextOffset <= offset))) {
    throw new Error("Catalogue changed");
  }
  return page.faces.map(face => ({ ...face, cataloguePage: offset }));
}

// A changed catalogue starts over at page one. Keep the visible rows until we
// have caught up, and never mix rows from different catalogue snapshots.
export async function replaceSupplement(
  first: MarketList, previousCount: number, source: Pager, valid: () => boolean,
) {
  const batches: MarketFace[][] = [];
  let last = first;
  let count = first.faces.length;
  while (last.nextOffset != null && count <= previousCount) {
    if (!valid()) return;
    if (!first.snapshot || !count || last.nextOffset !== count) throw new Error("Invalid catalogue offset");
    const next = await source.load(count, first.snapshot);
    if (!valid()) return;
    if (first.configRevision != null && next.configRevision != null && first.configRevision !== next.configRevision) throw new Error("Catalogue changed");
    batches.push(continuation(next, count, first.snapshot));
    count += next.faces.length;
    last = next;
  }
  if (!valid()) return;
  // Pass all pages together so consumers only copy the full list once.
  source.reset(first, batches);
  return last;
}

// Revalidate offscreen. A failed refresh must not cancel the old list's next page.
export async function refreshMarketPages(
  source: Pager, previousCount: number, hadMore: boolean, valid: () => boolean,
) {
  if (!valid()) return;
  const first = await source.load(0, "");
  if (!valid()) return;
  if (!Array.isArray(first.faces) || (first.offset ?? 0) !== 0 ||
      (first.nextOffset != null && (!first.snapshot || first.nextOffset !== first.faces.length))) {
    throw new Error("Invalid catalogue page");
  }
  // For a fully read catalogue include newly appended items even at an exact page boundary.
  return replaceSupplement(first, hadMore ? previousCount - 1 : previousCount, source, valid);
}

// One continuation per filter/device generation. Do not cache partial results as complete.
export function useMarketPager() {
  const [check, setCheck] = useState<"checking" | "failed" | "ready">("checking");
  const [pending, setPending] = useState<{page: MarketList; source: Pager} | null>(null);
  const generation = useRef(0);
  const loaded = useRef<{source: Pager; count: number; more: boolean} | null>(null);
  const refreshId = useRef(0);
  const [wanted, setWanted] = useState<{offset: number; mode: Demand} | null>(null);
  function start(page?: MarketList | null, source?: Pager) {
    generation.current++;
    setCheck(!page || page.nextOffset != null ? "checking" : "ready");
    loaded.current = page && source ? {
      source, count: (page.offset ?? 0) + (page.faces?.length ?? 0), more: !!page.nextOffset,
    } : null;
    setPending(page?.nextOffset && source ? { page, source } : null);
  }
  async function refresh(visible: () => boolean) {
    const previous = loaded.current;
    if (!previous) return;
    const id = ++refreshId.current;
    const valid = () => id === refreshId.current && previous === loaded.current && visible() && previous.source.current();
    setCheck("checking");
    try {
      const last = await refreshMarketPages(previous.source, previous.count, previous.more, valid);
      if (last && valid()) start(last, previous.source);
    } catch {
      // Keep the last good list and its continuation. Retry on the next visit.
      if (valid()) setCheck("failed");
    } finally {
      if (id === refreshId.current && previous === loaded.current && !visible()) {
        setCheck(previous.more ? "checking" : "ready");
      }
    }
  }
  useEffect(() => {
    if (!pending || !wanted || wanted.offset !== pending.page.nextOffset) return;
    const {page, source} = pending;
    const offset = page.nextOffset, snapshot = page.snapshot;
    if (!source.current()) return;
    if (!offset || !snapshot) { setCheck("failed"); return; }
    const id = generation.current;
    let cancelled = false;
    let timer: number | undefined;
    const valid = () => !cancelled && generation.current === id && source.current();
    const run = async (attempt: number) => {
      if (!valid()) return;
      try {
        const next = await source.load(offset, snapshot);
        if (!valid()) return;
        if (!Array.isArray(next.faces)) throw new Error("Invalid catalogue page");
        // A continuation can race a tab refresh. If the server restarts the
        // catalogue, catch up to the current depth before replacing either list.
        if (next.offset === 0 || (next.configRevision != null && page.configRevision != null && next.configRevision !== page.configRevision)) {
          const first = next.offset === 0 ? next : await source.load(0, "");
          if (!valid()) return;
          if (first.offset !== 0) throw new Error("Invalid catalogue offset");
          const last = await replaceSupplement(first, offset, source, valid);
          if (last && valid()) start(last, source);
          return;
        }
        source.append(continuation(next, offset, snapshot));
        start(next, source);
      } catch {
        if (valid() && attempt > 0) setCheck("failed");
        if (valid() && (wanted.mode === "browse" || attempt === 0)) {
          timer = window.setTimeout(() => void run(attempt+1), Math.min(30000, 1500*2**attempt));
        }
      }
    };
    void run(0);
    return () => {cancelled=true; clearTimeout(timer)};
  },[pending,wanted]);
  return {start, refresh, setWanted, more:!!pending, check, fail: () => setCheck("failed")};
}

// Keep the already visible order stable when a new batch arrives.
export function rankPages(items: MarketFace[], rank: (rows: MarketFace[])=>MarketFace[], initialThrough = 0) {
  if (!items.some(item => (item.cataloguePage ?? 0) > initialThrough)) return rank(items);
  const groups = new Map<number,MarketFace[]>();
  for (const item of items) {
    const key = Math.max(initialThrough, item.cataloguePage ?? 0);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(item);
  }
  // 跨用途搜索时应用、扩展和资源包可能来自不同页，按补载顺序合并。
  return Array.from(groups.keys()).sort((a, b) => a - b).flatMap(key => rank(groups.get(key)!));
}
