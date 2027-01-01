import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useCreatorPaused } from "./CreatorPlayback";
import DialPreviewFrame from "../DialPreviewFrame";
import { useCoverMotionAllowed } from "./CollectionCover";

interface ShowcaseItem {
  id: string;
  name: string;
  screen: [number, number];
}

interface CreatorShowcaseCarouselProps<T extends ShowcaseItem> {
  items: T[];
  centerMemory?: { current: string | null };
  renderCover: (item: T, centered: boolean, frozen: boolean) => ReactNode;
  frozen?: boolean;
  onSelect: (item: T) => void;
  /** 首次加载模板期间保留与真实展柜完全一致的高度和轮廓，防止下方入口卡下跳。 */
  loading?: boolean;
  fallbackScreen?: [number, number];
}

export default function CreatorShowcaseCarousel<T extends ShowcaseItem>({
  centerMemory, items: incoming, renderCover: renderIncoming, onSelect, loading, frozen = false, fallbackScreen = [336, 480],
}: CreatorShowcaseCarouselProps<T>) {
  const [position, setPosition] = useState(0);
  const [dragOffset, setDragOffset] = useState(0);
  const [interacting, setInteracting] = useState(false);
  const [focused, setFocused] = useState(false);
  const gesture = useRef<{ id: number; x: number; y: number; horizontal: boolean } | null>(null);
  const suppressClick = useRef(false);
  const paused = useCreatorPaused(frozen);
  const motionAllowed = useCoverMotionAllowed(true);
  // 网络回包可能在退出滑动途中替换封面地址。已起播的卡片保留原节点，入场仍可填充静态图。
  const lastLive = useRef<Pick<CreatorShowcaseCarouselProps<T>, "items" | "renderCover"> | null>(null);
  const held = paused ? lastLive.current : null;
  const items = held?.items ?? incoming;
  const renderCover = held?.renderCover ?? renderIncoming;
  useLayoutEffect(() => {
    if (!paused) lastLive.current = items.length ? { items, renderCover } : null;
  }, [paused, items, renderCover]);
  // 目录分页补齐、授权刷新和从编辑器返回时，按作品而非旧序号恢复中心。
  const anchor = useRef({ offset: 0, position: 0, id: centerMemory?.current });
  const retained = position === anchor.current.position && anchor.current.id
    ? items.findIndex(item => item.id === anchor.current.id) : -1;
  const offsetIndex = retained < 0 ? anchor.current.offset : retained - position;
  useLayoutEffect(() => {
    if (!items.length) return;
    const id = items[((position + offsetIndex) % items.length + items.length) % items.length].id;
    anchor.current = { position, id, offset: offsetIndex };
    if (centerMemory) centerMemory.current = id;
  }, [position, offsetIndex, items, centerMemory]);
  const canRotate = !paused && motionAllowed && items.length > 1;

  useLayoutEffect(() => {
    if (!paused && motionAllowed) return;
    gesture.current = null;
    setDragOffset(0);
    setInteracting(false);
  }, [paused, motionAllowed]);

  useLayoutEffect(() => {
    if (!canRotate || interacting || focused) return;
    const timer = window.setTimeout(() => setPosition(value => value + 1), 4500);
    return () => window.clearTimeout(timer);
  }, [canRotate, interacting, focused, position, items.length]);

  const count = items.length;
  if (!count) {
    if (!loading) return null;
    const baseH = 212;
    const rawW = Math.round(baseH * fallbackScreen[0] / fallbackScreen[1]);
    const width = Math.min(156, rawW);
    const height = rawW > 156 ? Math.round(width * fallbackScreen[1] / fallbackScreen[0]) : baseH;
    return (
      <section aria-label="动态表盘画廊展柜加载中" aria-busy="true" className="-mx-6 min-w-0 overflow-hidden">
        <div
          className="relative h-[242px] overflow-hidden [@media(max-height:660px)]:h-[228px]"
          style={{
            maskImage: "linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)",
            WebkitMaskImage: "linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)",
          }}
        >
          {[-1, 0, 1].map(offset => {
            const centered = offset === 0;
            return (
              <div
                key={offset}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-1/2"
                style={{
                  left: `${50 + offset * 30}%`,
                  transform: `translate(-50%, -50%) perspective(520px) rotateY(${Math.sign(offset) * -10}deg) scale(${centered ? 1 : 0.72})`,
                  opacity: centered ? 1 : 0.45,
                  zIndex: centered ? 2 : 1,
                }}
              >
                <DialPreviewFrame screen={fallbackScreen} width={width} height={height}>
                  <div className="size-full bg-[var(--pf-bg-8)] motion-safe:animate-pulse" />
                </DialPreviewFrame>
              </div>
            );
          })}
        </div>
        <div className="flex h-[22px] items-center justify-center">
          <span className="h-3.5 w-20 rounded-full bg-[var(--pf-bg-8)] motion-safe:animate-pulse" />
        </div>
        <div className="mt-1 flex h-4 items-center justify-center gap-1.5" aria-hidden="true">
          <span className="h-1.5 w-4 rounded-full bg-[var(--pf-bg-8)]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--pf-bg-8)]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--pf-bg-8)]" />
        </div>
      </section>
    );
  }
  const indexAt = (slot: number) => (((slot + offsetIndex) % count) + count) % count;
  const current = indexAt(position);

  function startGesture(event: PointerEvent<HTMLDivElement>) {
    if (paused || !event.isPrimary || event.button !== 0 || gesture.current) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
    suppressClick.current = false;
    setFocused(false);
    setInteracting(true);
    // Capture on the original target so taps still activate the corresponding button.
    (event.target as Element).setPointerCapture(event.pointerId);
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (count < 2 || !start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (!start.horizontal && (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(event.clientY - start.y))) return;
    start.horizontal = true;
    suppressClick.current = true;
    setDragOffset(Math.max(-84, Math.min(84, dx * 0.7)));
  }

  function finishGesture(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (event.type === "pointerup" && start.horizontal && Math.abs(dx) >= 36) {
      setPosition(value => value + (dx < 0 ? 1 : -1));
    }
    gesture.current = null;
    setDragOffset(0);
    setInteracting(false);
  }

  return (
    <section aria-label="动态表盘画廊展柜" className="-mx-6 min-w-0 overflow-hidden">
      <div
        className="relative h-[242px] touch-pan-y overflow-hidden [@media(max-height:660px)]:h-[228px]"
        style={{
          maskImage: "linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)",
          WebkitMaskImage: "linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)",
        }}
        onPointerDown={startGesture}
        onPointerMove={drag}
        onPointerUp={finishGesture}
        onPointerCancel={finishGesture}
        onLostPointerCapture={finishGesture}
        onDragStart={event => event.preventDefault()}
        onClickCapture={event => {
          if (event.detail && suppressClick.current) {
            suppressClick.current = false;
            event.stopPropagation();
          }
        }}
        onFocus={event => {
          if (event.target.matches(":focus-visible")) setFocused(true);
        }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
      >
        {(count === 1 ? [0] : [-2, -1, 0, 1, 2]).map(offset => {
          const slot = count === 1 ? 0 : position + offset;
          const item = items[indexAt(slot)];
          const centered = offset === 0;
          const hidden = Math.abs(offset) > 1;
          const baseH = 212;
          const rawW = Math.round(baseH * item.screen[0] / item.screen[1]);
          const width = Math.min(156, rawW);
          const height = rawW > 156 ? Math.round(width * item.screen[1] / item.screen[0]) : baseH;
          return (
            <button
              key={`${slot}-${item.id}`}
              type="button"
              aria-label={centered ? `制作 ${item.name}` : `${offset < 0 ? "上一款" : "下一款"} ${item.name}`}
              aria-hidden={hidden || undefined}
              tabIndex={hidden ? -1 : 0}
              data-showcase-current={centered || undefined}
              onClick={() => centered ? onSelect(item) : setPosition(slot)}
              className={`absolute top-1/2 left-1/2 cursor-pointer rounded-2xl outline-offset-4 focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)] ${interacting ? "" : "motion-safe:transition-[left,transform,opacity] motion-safe:duration-400 motion-safe:ease-out"} ${hidden ? "pointer-events-none" : ""}`}
              style={{
                left: `calc(${50 + offset * 30}% + ${dragOffset}px)`,
                transform: `translate(-50%, -50%) perspective(520px) rotateY(${Math.sign(offset) * -10}deg) scale(${centered ? 1 : 0.72})`,
                opacity: centered ? 1 : hidden ? 0 : 0.56,
                zIndex: centered ? 2 : hidden ? 0 : 1,
              }}
            >
              <DialPreviewFrame screen={item.screen} width={width} height={height}>
                <div className="relative size-full pointer-events-none">
                  {renderCover(item, centered, paused || !motionAllowed)}
                </div>
              </DialPreviewFrame>
            </button>
          );
        })}
      </div>
      <p className="h-[22px] truncate px-6 text-center pf-fs-15 font-semibold leading-[22px] text-[var(--pf-ink)]">
        {items[current].name}
      </p>
      <div className="mt-1 flex h-4 items-center justify-center gap-1.5" aria-hidden="true">
        {count > 7 ? <span className="pf-fs-12 tabular-nums text-[var(--pf-muted)]">{current + 1} / {count}</span> : count > 1 && items.map((item, index) => (
          <span
            key={item.id}
            className={`h-1.5 rounded-full motion-safe:transition-all ${index === current ? "w-4 bg-[var(--pf-primary)]" : "w-1.5 bg-[var(--pf-i-20)]"}`}
          />
        ))}
      </div>
    </section>
  );
}
