import { useEffect, useRef, useState } from "react";
import type { MarketFace, MarketList } from "../tauri";

type Pager = {
  current: () => boolean;
  load: (offset: number, snapshot: string) => Promise<MarketList>;
  append: (rows: MarketFace[]) => void;
  reset: (page: MarketList) => void;
};

// One continuation per filter/device generation. Do not cache partial results as complete.
export function useMarketPager() {
  const [pending, setPending] = useState<{page: MarketList; source: Pager} | null>(null);
  const generation = useRef(0);
  const [wanted, setWanted] = useState<number | null>(null);
  function start(page?: MarketList | null, source?: Pager) {
    generation.current++;
    setPending(page?.nextOffset && source ? { page, source } : null);
  }
  useEffect(() => {
    if (!pending || wanted !== pending.page.nextOffset) return;
    const {page, source} = pending;
    const offset = page.nextOffset, snapshot = page.snapshot;
    if (!offset || !snapshot || !source.current()) return;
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
        if (next.offset === 0) source.reset(next);
        else if (next.snapshot === snapshot && next.offset === offset &&
          (!next.nextOffset || next.nextOffset === offset + next.faces.length && next.nextOffset > offset)) {
          source.append(next.faces.map(face => ({...face, cataloguePage:offset})));
        } else throw new Error("Catalogue changed");
        start(next, source);
      } catch {
        if (valid()) timer = window.setTimeout(() => void run(attempt+1), Math.min(30000, 1500*2**attempt));
      }
    };
    void run(0);
    return () => {cancelled=true; clearTimeout(timer)};
  },[pending,wanted]);
  return {start, setWanted, more:!!pending};
}

// Keep the already visible order stable when a new batch arrives.
export function rankPages(items: MarketFace[], rank: (rows: MarketFace[])=>MarketFace[]) {
  if (!items.some(item=>item.cataloguePage)) return rank(items);
  const groups = new Map<number,MarketFace[]>();
  for (const item of items) {
    const key=item.cataloguePage??0;
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(item);
  }
  return Array.from(groups.values()).flatMap(rank);
}
