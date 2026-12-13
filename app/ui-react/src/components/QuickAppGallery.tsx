import { scrollBehavior } from "../hooks/usePageMotion";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import DialPreviewFrame from "../DialPreviewFrame";
import type { MarketGalleryItem } from "../tauri";

const STRIP_HEIGHT = 200;

function thumbWidth(item: MarketGalleryItem, height = STRIP_HEIGHT): number {
  if (!item.w || !item.h) return Math.round(height * 0.7);
  return Math.max(72, Math.min(260, Math.round((item.w * height) / item.h)));
}

function lightboxSize(
  item: MarketGalleryItem,
  vw: number,
  vh: number,
): { width: number; height: number } {
  const maxW = Math.max(160, Math.min(vw - 48, 360));
  const maxH = Math.max(220, Math.min(vh - 180, 520));
  if (!item.w || !item.h) {
    return { width: Math.round(maxH * 0.7), height: maxH };
  }
  const scale = Math.min(maxW / item.w, maxH / item.h);
  return {
    width: Math.max(80, Math.round(item.w * scale)),
    height: Math.max(80, Math.round(item.h * scale)),
  };
}

function GalleryThumbImage({ src, alt }: { src: string; alt: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={() => setLoaded(true)}
      className={`w-full h-full block object-cover select-none transition-opacity duration-200 ${
        loaded ? "opacity-100" : "opacity-0"
      }`}
    />
  );
}

interface LightboxProps {
  items: MarketGalleryItem[];
  appName: string;
  initialIndex: number;
  onClose: () => void;
}

function GalleryLightbox({ items, appName, initialIndex, onClose }: LightboxProps) {
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 390,
    h: typeof window !== "undefined" ? window.innerHeight : 844,
  }));
  const [dragY, setDragY] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number; vertical: boolean | null } | null>(null);

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollLeft = initialIndex * el.clientWidth;
  }, [initialIndex]);

  const scrollToIndex = useCallback((idx: number) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollTo({ left: idx * el.clientWidth, behavior: scrollBehavior() });
    setActiveIndex(idx);
  }, []);

  const handleTrackScroll = useCallback(() => {
    const el = trackRef.current;
    if (!el || el.clientWidth <= 0) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    const clamped = Math.max(0, Math.min(items.length - 1, idx));
    setActiveIndex(clamped);
  }, [items.length]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, vertical: null };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = touchStartRef.current;
    if (!st || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.x;
    const dy = t.clientY - st.y;
    if (st.vertical === null) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.25 && dy > 0) {
        st.vertical = true;
      } else if (Math.abs(dx) > 10) {
        st.vertical = false;
      }
    }
    if (st.vertical) {
      setDragY(Math.max(0, dy));
    }
  };

  const handleTouchEnd = () => {
    const st = touchStartRef.current;
    touchStartRef.current = null;
    if (st?.vertical && dragY > 88) {
      onClose();
    } else {
      setDragY(0);
    }
  };

  const backdropAlpha = Math.max(0.35, 0.92 * (1 - dragY / 360));

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${appName} 预览图`}
      data-no-rb="1"
      className="fixed inset-0 z-[120] flex flex-col select-none"
      style={{
        backgroundColor: `rgba(8, 10, 14, ${backdropAlpha.toFixed(3)})`,
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* 顶栏：页码 + 关闭 */}
      <div
        className="flex items-center justify-between px-5 pb-2 shrink-0"
        style={{ paddingTop: "max(16px, env(safe-area-inset-top))" }}
      >
        <div className="w-10" />
        {items.length > 1 ? (
          <span className="h-7 px-3 rounded-full bg-white/12 text-white/90 pf-fs-12 font-medium flex items-center tabular-nums">
            {activeIndex + 1} / {items.length}
          </span>
        ) : (
          <div />
        )}
        <button
          type="button"
          aria-label="关闭预览"
          onClick={onClose}
          className="w-10 h-10 rounded-full bg-white/12 active:bg-white/20 text-white flex items-center justify-center transition-colors"
        >
          <X size={20} weight="bold" />
        </button>
      </div>

      {/* 横向整屏翻页区 */}
      <div
        ref={trackRef}
        onScroll={handleTrackScroll}
        className="flex-1 min-h-0 flex overflow-x-auto no-scrollbar snap-x snap-mandatory"
        style={{
          overscrollBehaviorX: "contain",
          transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0) scale(${Math.max(0.88, 1 - dragY / 900)})` : undefined,
          transition: dragY === 0 ? "transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)" : undefined,
        }}
      >
        {items.map((item, idx) => {
          const { width, height } = lightboxSize(item, viewport.w, viewport.h);
          return (
            <div
              key={`${item.url}-${idx}`}
              className="w-full h-full shrink-0 snap-center flex items-center justify-center px-6"
              onClick={onClose}
            >
              <div onClick={(e) => e.stopPropagation()}>
                <DialPreviewFrame
                  flat
                  screen={[item.w, item.h]}
                  width={width}
                  height={height}
                  innerClassName="bg-black/40"
                >
                  <img
                    src={item.url}
                    alt={`${appName} 预览图 ${idx + 1}`}
                    draggable={false}
                    className="w-full h-full block object-cover select-none"
                  />
                </DialPreviewFrame>
              </div>
            </div>
          );
        })}
      </div>

      {/* 底部指示点 */}
      <div
        className="shrink-0 flex items-center justify-center gap-2 pt-3"
        style={{ paddingBottom: "max(22px, env(safe-area-inset-bottom))" }}
      >
        {items.length > 1 &&
          items.map((_, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`切换到第 ${idx + 1} 张`}
              onClick={() => scrollToIndex(idx)}
              className={`h-1.5 rounded-full transition-all ${
                idx === activeIndex ? "w-5 bg-white" : "w-1.5 bg-white/35"
              }`}
            />
          ))}
      </div>
    </div>,
    document.body,
  );
}

export interface QuickAppGalleryProps {
  items?: MarketGalleryItem[] | null;
  appName: string;
}

export function QuickAppGallery({ items, appName }: QuickAppGalleryProps) {
  const validItems = (items ?? []).filter((item) => item && item.url && item.w > 0 && item.h > 0);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const movedRef = useRef(false);

  if (validItems.length === 0) return null;

  const single = validItems.length === 1;

  return (
    <>
      <div className="-mx-[var(--pf-gutter)] mt-6 overflow-hidden">
        <div
          data-rb="x"
          data-rb-soft="1"
          className={`flex items-center gap-3 overflow-x-auto no-scrollbar pf-gutter py-0.5 snap-x snap-proximity ${
            single ? "justify-center" : ""
          }`}
          style={{
            scrollPaddingInline: "var(--pf-gutter)",
            overscrollBehaviorX: "contain",
            touchAction: "pan-x pan-y",
          }}
        >
          {validItems.map((item, idx) => {
            const width = thumbWidth(item, STRIP_HEIGHT);
            return (
              <button
                key={`${item.url}-${idx}`}
                type="button"
                aria-label={`查看 ${appName} 第 ${idx + 1} 张预览图`}
                className="shrink-0 snap-start p-0 border-0 bg-transparent pf-press focus:outline-none"
                onPointerDown={(e) => {
                  dragStartRef.current = { x: e.clientX, y: e.clientY };
                  movedRef.current = false;
                }}
                onPointerMove={(e) => {
                  const st = dragStartRef.current;
                  if (!st) return;
                  if (Math.abs(e.clientX - st.x) > 8 || Math.abs(e.clientY - st.y) > 8) {
                    movedRef.current = true;
                  }
                }}
                onPointerUp={() => {
                  dragStartRef.current = null;
                }}
                onPointerCancel={() => {
                  dragStartRef.current = null;
                  movedRef.current = false;
                }}
                onClick={() => {
                  if (movedRef.current) {
                    movedRef.current = false;
                    return;
                  }
                  setLightboxIndex(idx);
                }}
              >
                <DialPreviewFrame
                  flat
                  screen={[item.w, item.h]}
                  width={width}
                  height={STRIP_HEIGHT}
                  innerClassName="bg-[var(--pf-bg-5)]"
                >
                  <GalleryThumbImage
                    src={item.url}
                    alt={`${appName} 预览图 ${idx + 1}`}
                  />
                </DialPreviewFrame>
              </button>
            );
          })}
        </div>
      </div>

      {lightboxIndex !== null && (
        <GalleryLightbox
          items={validItems}
          appName={appName}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
