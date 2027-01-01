import { CaretRight, CircleNotch } from "@phosphor-icons/react";
import { useEffect, useId, useState } from "react";
import {
  fetchResourceChangelogs,
  type LatestChangelog,
  type ResourceChangelogItem,
  type ResourceChangelogQuery,
} from "../tauri";
import { PfTextButton } from "./Button";
import { EmptyState } from "./PageElements";
import { BottomSheet, SheetHeader } from "./ModalSheet";

export type HistoryRequest = { name: string; query: ResourceChangelogQuery };

function versionLabel(value: string, code?: number | null) {
  const label = value?.trim();
  if (!label) return code != null ? `版本 ${code}` : "";
  return /^\d/.test(label) ? `v${label}` : label;
}

function publishedTime(seconds: number, withTime = false) {
  const date = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  return withTime ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}` : day;
}

export function UpdateSummary({ latest }: { latest?: LatestChangelog | null }) {
  if (!latest?.summary?.trim()) return null;
  return (
    <span className="pf-meta mt-1 line-clamp-2 [overflow-wrap:anywhere]">
      {latest.version && <span className="font-medium text-[var(--pf-amber)]">{versionLabel(latest.version)} </span>}
      {latest.summary}
    </span>
  );
}

export function HistoryRow({ version, onOpen, label = "更新历史" }: {
  version?: string | null;
  onOpen: () => void;
  label?: string;
}) {
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog"
      className="flex w-full min-h-11 items-center gap-1.5 text-left cursor-pointer pf-press pf-note">
      <span className="mr-auto shrink-0">{label}</span>
      {version && <span className="min-w-0 truncate tabular-nums">{versionLabel(version)}</span>}
      <CaretRight aria-hidden className="size-4 shrink-0" />
    </button>
  );
}

export function HistoryPreview({ latest, onOpen }: {
  latest: LatestChangelog;
  onOpen: () => void;
}) {
  return (
    <button type="button" onClick={onOpen}
      className="block w-full text-left cursor-pointer pf-press [overflow-wrap:anywhere] relative z-[2] mt-2 border-t border-[var(--pf-bd-5)] pt-2">
      <span className="flex items-center">
        <span className="pf-fs-13 font-medium">更新历史</span>
        <CaretRight aria-hidden className="ml-auto size-4 shrink-0 text-[var(--pf-muted)]" />
      </span>
      <span className="mt-1.5 flex flex-wrap items-baseline pf-meta">
        {latest.version && <span className="mr-2 font-medium text-[var(--pf-primary)]">{versionLabel(latest.version)}</span>}
        {publishedTime(latest.publishedAt)}
      </span>
      {latest.summary?.trim() && <span className="mt-1 line-clamp-2 pf-note">{latest.summary}</span>}
    </button>
  );
}

function HistoryEntry({ item }: { item: ResourceChangelogItem }) {
  const version = versionLabel(item.version, item.versionCode);
  return (
    <li className="py-4 border-t border-[var(--pf-bd-5)] [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-center gap-y-1">
        <span className="mr-2 rounded-lg bg-[var(--pf-primary-10)] px-2 py-1 pf-fs-13 font-semibold text-[var(--pf-primary)]">
          {version || (item.eventKind === "publish" ? "首次发布" : "版本更新")}
        </span>
        <span className="pf-meta tabular-nums">{publishedTime(item.publishedAt, true)}</span>
      </div>
      {item.notes?.trim() && <p className="mt-2.5 whitespace-pre-wrap pf-fs-15 leading-relaxed">{item.notes}</p>}
      {item.targets.map(target => {
        const device = target.deviceName || target.deviceCode;
        const label = versionLabel(target.version, target.versionCode);
        const tags = [device, target.firmwareVersion && `固件 ${target.firmwareVersion}`, label !== version && label].filter(Boolean);
        if (!tags.length && !target.targetNote?.trim()) return null;
        return (
          <div key={`${target.variantId}-${target.firmwareVersion ?? ""}`} className="mt-2">
            {tags.map((tag, i) => (
              <span key={i} className="inline-block max-w-full mr-1.5 mt-1 rounded-lg bg-[var(--pf-bg-5)] px-2 py-1 pf-meta">{tag}</span>
            ))}
            {target.targetNote?.trim() && <p className="mt-1.5 whitespace-pre-wrap pf-note">{target.targetNote}</p>}
          </div>
        );
      })}
    </li>
  );
}

function HistoryList({ query }: { query: ResourceChangelogQuery }) {
  const [items, setItems] = useState<ResourceChangelogItem[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [request, setRequest] = useState({ offset: 0 });
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    const { offset } = request;
    setStatus("loading");
    fetchResourceChangelogs({ ...query, offset, limit: 30 }).then(page => {
      if (cancelled) return;
      setItems(prev => {
        const previous = offset ? prev : [];
        const seen = new Set(previous.map(item => item.id));
        return previous.concat(page.items.filter(item => !seen.has(item.id)))
          .sort((a, b) => b.publishedAt - a.publishedAt || b.id - a.id);
      });
      setNext(page.hasMore && page.items.length ? offset + page.items.length : null);
      setStatus("ready");
    }).catch(() => { if (!cancelled) setStatus("error"); });
    return () => { cancelled = true; };
  }, [query, request]);

  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-4">
      <ol>{items.map(item => <HistoryEntry key={item.id} item={item} />)}</ol>
      <div aria-live="polite" className="pf-state-layout text-center">
        {status === "loading" ? (
          <p className="flex items-center justify-center py-6 pf-note">
            <CircleNotch aria-hidden className="mr-2 size-4 motion-safe:animate-spin" />正在加载…
          </p>
        ) : status === "error" ? (
          <div className="py-3">
            <p className="pf-note">{items.length ? "未能加载更多记录" : "暂时无法加载更新历史"}</p>
            <PfTextButton onClick={() => setRequest({ ...request })}>重试</PfTextButton>
          </div>
        ) : !items.length ? (
          <EmptyState title="暂无更新记录" />
        ) : next !== null && (
          <PfTextButton onClick={() => setRequest({ offset: next })}>加载更多</PfTextButton>
        )}
      </div>
    </div>
  );
}

export function ResourceHistorySheet({ history, onClose }: {
  history: HistoryRequest | null;
  onClose: () => void;
}) {
  const title = useId();
  return (
    <BottomSheet plainMask open={!!history} labelledBy={title} onClose={onClose} zIndexClass="z-[135]" maxWidthClass="max-w-md">
      {history && <>
        <div className="shrink-0 px-5 py-3">
          <SheetHeader id={title} onClose={onClose}>{history.query.channel === "trial" ? "试用版更新历史" : "更新历史"}</SheetHeader>
          <p className="pf-meta mt-0.5 pf-scroll-name pf-confirm-name no-scrollbar">{history.name}</p>
        </div>
        <HistoryList key={JSON.stringify(history.query)} query={history.query} />
      </>}
    </BottomSheet>
  );
}
