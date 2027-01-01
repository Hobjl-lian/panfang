import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DialPreviewFrame, { previewCornerRadius, squirclePath } from "../DialPreviewFrame";
import { getCachedShowcaseImage, loadShowcaseImage } from "./showcaseAssets";
import "./MarketShowcase.css";
import { sharedCatalogueRead } from "../app/catalogueRequest";

/* ------------------------------------------------------------------ 协议类型 */

export interface ShowcaseFeatureChip {
  label: string;
  paneId: string;
  stage?: string;
}

export interface ShowcaseTimeLayer {
  url: string;
  liquid?: boolean;
}

export interface ShowcaseSlotDef {
  clock?: boolean;
  transparent?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  defaultWidget?: number;
  variantUrls?: string[];
  allowEmpty?: boolean;
}

export interface ShowcaseStyleItem {
  plate?: string;
  backgrounds?: string[];
  bakedBackgrounds?: boolean;
  samples?: string[];
  sprite?: ShowcaseVideoSprite;
  label?: string;
  imageUrl?: string;
  timeUrl?: string;
  timeBounds?: [number, number, number, number];
  timeVariants?: ShowcaseTimeLayer[];
  scrim?: string;
  slots?: ShowcaseSlotDef[];
}

export interface ShowcaseDepthPane {
  id: string;
  kind: "depth";
  photoUrl: string;
  foregroundUrl: string;
  rimUrl?: string;
  scrim?: string;
  timeLayers: ShowcaseTimeLayer[];
}

export interface ShowcaseVideoSprite {
  url: string;
  frameW: number;
  frameH: number;
  cols: number;
  total: number;
  frameMs?: number;
  pingPong?: boolean;
}

export function spriteMatchesImage(sprite: ShowcaseVideoSprite, image: HTMLImageElement) {
  const { frameW, frameH, cols, total } = sprite;
  return [frameW, frameH, cols, total].every(value => Number.isInteger(value) && value > 0)
    && image.naturalWidth === cols * frameW
    && image.naturalHeight === Math.ceil(total / cols) * frameH;
}

export interface ShowcaseVideoPane {
  id: string;
  kind: "video";
  posterUrl: string;
  /** 优先使用单张精灵图（1 次请求 + 零首尾跳变）；无 sprite 时退回 frames 数组 */
  sprite?: ShowcaseVideoSprite;
  frames?: string[];
  frameMs?: number;
  trimStripUrl: string;
  initialStyleIndex?: number;
  styles: ShowcaseStyleItem[];
  widgets?: string[];
}

export interface ShowcasePhotoPane {
  id: string;
  kind: "photo";
  photos: string[];
  initialStyleIndex?: number;
  styles: ShowcaseStyleItem[];
  widgets?: string[];
}

export interface ShowcaseGalleryPane {
  id: string;
  kind: "gallery";
  initialStyleIndex?: number;
  styles: ShowcaseStyleItem[];
  widgets?: string[];
}

export type ShowcasePane =
  | ShowcaseDepthPane
  | ShowcaseVideoPane
  | ShowcasePhotoPane
  | ShowcaseGalleryPane;

export interface ShowcaseManifest {
  version: 1 | 2;
  collection?: {
    credits?: { title: string; by: string; source: string; license: string; terms?: string }[];
    wall?: string[]; poster?: string; trimStrip?: string; trimVideo?: ShowcaseVideoSprite; category?: "album" | "gallery" | "widgets"; ambient?: string; tempo: number; motion: "fade" | "reveal" | "slide" };
  screen: [number, number];
  display?: {
    w: number;
    h: number;
    slideOffset?: number;
    trimScale?: number;
  };
  albumThumbs?: string[];
  panes: ShowcasePane[];
  featureChips?: ShowcaseFeatureChip[];
}

export interface ShowcaseActiveState {
  paneIndex: number;
  paneId: string;
  stage: string;
}

export interface ShowcaseJumpRequest {
  paneId: string;
  stage?: string;
  seq: number;
}

/* ------------------------------------------------------------------ URL 解析与缓存 */

const manifestCache = new Map<string, ShowcaseManifest | null>();
const manifestInflight = new Map<string, Promise<ShowcaseManifest | null>>();

function parseManifest(data: ShowcaseManifest | null, cleanUrl: string): ShowcaseManifest | null {
  if (
    data &&
    Array.isArray(data.panes) &&
    data.panes.length > 0 &&
    (data.version === 1 ||
      (data.version === 2 &&
        data.collection &&
        data.panes[0].kind === "gallery" &&
        data.panes[0].styles?.length > 0))
  ) {
    return resolveManifestUrls(data, cleanUrl);
  }
  return null;
}

/** 请求并去重缓存展柜 manifest.json；封面与详情共用同一份 in-flight 请求与结果 */
export function prefetchMarketShowcase(showcaseUrl?: string | null): Promise<ShowcaseManifest | null> {
  const cleanUrl = (showcaseUrl || "").trim();
  if (!cleanUrl) return Promise.resolve(null);
  if (manifestCache.has(cleanUrl)) return Promise.resolve(manifestCache.get(cleanUrl) ?? null);
  return sharedCatalogueRead(manifestInflight, cleanUrl, async signal => {
    const response = await fetch(cleanUrl, { signal });
    return response.ok ? parseManifest(await response.json(), cleanUrl) : null;
  }).then(resolved => {
    if (resolved) manifestCache.set(cleanUrl, resolved);
    return resolved;
  }).catch(() => null);
}

function resolveRel(baseUrl: string, rel?: string): string {
  if (!rel) return "";
  if (/^(https?:|data:|blob:|\/)/i.test(rel)) return rel;
  try {
    return new URL(rel, baseUrl).toString();
  } catch {
    return rel;
  }
}

function resolveStyle(baseUrl: string, s: ShowcaseStyleItem): ShowcaseStyleItem {
  return {
    ...s,
    plate: s.plate && resolveRel(baseUrl, s.plate),
    samples: s.samples?.map(url => resolveRel(baseUrl, url)),
    backgrounds: s.backgrounds?.map(url => resolveRel(baseUrl, url)),
    sprite: s.sprite && { ...s.sprite, url: resolveRel(baseUrl, s.sprite.url) },
    imageUrl: s.imageUrl ? resolveRel(baseUrl, s.imageUrl) : undefined,
    timeUrl: s.timeUrl ? resolveRel(baseUrl, s.timeUrl) : undefined,
    timeVariants: s.timeVariants?.map(tv => ({ ...tv, url: resolveRel(baseUrl, tv.url) })),
    slots: s.slots?.map(sl => ({
      ...sl,
      variantUrls: sl.variantUrls?.map(u => resolveRel(baseUrl, u)),
    })),
  };
}

function resolveManifestUrls(raw: ShowcaseManifest, baseUrl: string): ShowcaseManifest {
  return {
    ...raw,
    collection: raw.collection && {
      ...raw.collection,
      wall: raw.collection.wall?.map(u => resolveRel(baseUrl, u)),
      poster: resolveRel(baseUrl, raw.collection.poster),
      trimStrip: raw.collection.trimStrip ? resolveRel(baseUrl, raw.collection.trimStrip) : undefined,
      trimVideo: raw.collection.trimVideo
        ? { ...raw.collection.trimVideo, url: resolveRel(baseUrl, raw.collection.trimVideo.url) }
        : undefined,
      ambient: resolveRel(baseUrl, raw.collection.ambient),
    },
    albumThumbs: raw.albumThumbs?.map(u => resolveRel(baseUrl, u)),
    panes: raw.panes.map((p): ShowcasePane => {
      if (p.kind === "depth") {
        return {
          ...p,
          photoUrl: resolveRel(baseUrl, p.photoUrl),
          foregroundUrl: resolveRel(baseUrl, p.foregroundUrl),
          rimUrl: p.rimUrl ? resolveRel(baseUrl, p.rimUrl) : undefined,
          timeLayers: p.timeLayers.map(tl => ({ ...tl, url: resolveRel(baseUrl, tl.url) })),
        };
      }
      if (p.kind === "video") {
        return {
          ...p,
          posterUrl: resolveRel(baseUrl, p.posterUrl),
          sprite: p.sprite ? { ...p.sprite, url: resolveRel(baseUrl, p.sprite.url) } : undefined,
          frames: p.frames?.map(u => resolveRel(baseUrl, u)),
          trimStripUrl: resolveRel(baseUrl, p.trimStripUrl),
          styles: p.styles.map(s => resolveStyle(baseUrl, s)),
          widgets: p.widgets?.map(u => resolveRel(baseUrl, u)),
        };
      }
      if (p.kind === "photo") {
        return {
          ...p,
          photos: p.photos.map(u => resolveRel(baseUrl, u)),
          styles: p.styles.map(s => resolveStyle(baseUrl, s)),
          widgets: p.widgets?.map(u => resolveRel(baseUrl, u)),
        };
      }
      return {
        ...p,
        styles: p.styles.map(s => resolveStyle(baseUrl, s)),
        widgets: p.widgets?.map(u => resolveRel(baseUrl, u)),
      };
    }),
  };
}

/** 拉取并缓存展柜 manifest.json；失败静默降级为 null */
export function useMarketShowcase(showcaseUrl?: string | null): ShowcaseManifest | null {
  const cleanUrl = (showcaseUrl || "").trim();
  const [manifest, setManifest] = useState<ShowcaseManifest | null>(() =>
    cleanUrl && manifestCache.has(cleanUrl) ? manifestCache.get(cleanUrl) ?? null : null
  );

  useEffect(() => {
    if (!cleanUrl) {
      setManifest(null);
      return;
    }
    if (manifestCache.has(cleanUrl)) {
      setManifest(manifestCache.get(cleanUrl) ?? null);
      return;
    }
    let cancelled = false;
    void prefetchMarketShowcase(cleanUrl).then(resolved => {
      if (!cancelled) setManifest(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [cleanUrl]);

  return manifest;
}

/* ------------------------------------------------------------------ 可暂停时间线调度器 */

export function createPausableScheduler(pausedRef: React.MutableRefObject<boolean>) {
  const tasks: Array<{ remain: number; fn: () => void; done: boolean }> = [];
  let rafId = 0;
  let lastTs = performance.now();
  let disposed = false;

  const tick = (now: number) => {
    if (disposed) return;
    const dt = Math.min(100, Math.max(0, now - lastTs));
    lastTs = now;
    if (!pausedRef.current) {
      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        if (t.done) continue;
        t.remain -= dt;
        if (t.remain <= 0) {
          t.done = true;
          t.fn();
        }
      }
    }
    if (!disposed && tasks.some(t => !t.done)) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      rafId = 0;
    }
  };

  const schedule = (fn: () => void, ms: number) => {
    if (disposed) return;
    tasks.push({ remain: ms, fn, done: false });
    if (!rafId) {
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const clear = () => {
    disposed = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = 0;
  };

  return { schedule, clear };
}

/* ------------------------------------------------------------------ 尺寸与几何 */

function computeDisplayMetrics(screen: [number, number], override?: ShowcaseManifest["display"]) {
  const [cw, ch] = screen;
  const key = `${cw}x${ch}`;
  const defaults = (() => {
    if (key === "432x514") return { w: 152, h: 181, slideOffset: 98, trimScale: 0.76 };
    if (key === "336x480") return { w: 132, h: 188, slideOffset: 88, trimScale: 0.74 };
    if (key === "212x520") return { w: 82, h: 201, slideOffset: 64, trimScale: 0.72 };
    if (key === "192x490") return { w: 78, h: 199, slideOffset: 60, trimScale: 0.72 };
    const h = 188;
    const w = Math.max(68, Math.min(188, Math.round((cw * h) / Math.max(1, ch))));
    return { w, h, slideOffset: Math.round(w * 0.66), trimScale: 0.75 };
  })();
  if (override && override.w > 0 && override.h > 0) {
    const maxSafeOff = Math.round(override.w * 0.68);
    const rawOff = override.slideOffset ?? defaults.slideOffset;
    return {
      w: override.w,
      h: override.h,
      slideOffset: Math.min(rawOff, maxSafeOff),
      trimScale: override.trimScale ?? defaults.trimScale,
    };
  }
  return defaults;
}

function slidePosition(idx: number, active: number, total: number): string {
  if (total <= 1) return "center";
  let diff = idx - active;
  if (total >= 3) {
    if (diff > total / 2) diff -= total;
    if (diff < -total / 2) diff += total;
  }
  if (diff === 0) return "center";
  if (diff === -1) return "left";
  if (diff === 1) return "right";
  return diff < 0 ? "far-left" : "far-right";
}

function paneDurationMs(pane: ShowcasePane): number {
  if (pane.kind === "depth") return 8800;
  if (pane.kind === "video") return 9600;
  if (pane.kind === "photo") return 7600;
  return Math.max(6000, Math.min(9500, pane.styles.length * 1650));
}

/* ------------------------------------------------------------------ 瀑布流相册 + 蓝框选定 */

export function AlbumWall({
  thumbs,
  fallbackUrl,
  centerSlotH,
  preScroll,
  away,
  showPlayBadges,
}: {
  thumbs: string[];
  fallbackUrl: string;
  centerSlotH: number;
  preScroll: boolean;
  away: boolean;
  showPlayBadges?: boolean;
}) {
  const pool = thumbs.length > 0 ? thumbs : [fallbackUrl];
  const pickAt = (i: number) => pool[i % pool.length];
  const cols: Array<Array<{ url: string; h: number; centerSlot?: boolean }>> = [
    [
      { url: pickAt(0), h: 60 },
      { url: pickAt(1), h: 74 },
      { url: pickAt(2), h: 56 },
      { url: pickAt(3), h: 72 },
      { url: pickAt(4), h: 62 },
    ],
    [
      { url: pickAt(1), h: 62 },
      { url: pickAt(pool.length >= 7 ? 6 : 2), h: 66 },
      { url: "", h: centerSlotH, centerSlot: true },
      { url: pickAt(4), h: 66 },
      { url: pickAt(5), h: 62 },
    ],
    [
      { url: pickAt(3), h: 72 },
      { url: pickAt(5), h: 56 },
      { url: pickAt(0), h: 74 },
      { url: pickAt(2), h: 58 },
      { url: pickAt(4), h: 64 },
    ],
  ];

  return (
    <>
      <div
        aria-hidden="true"
        className={`pf-sc-album ${preScroll ? "is-pre-scroll" : ""} ${away ? "is-away" : ""}`}
      >
        <div className="pf-sc-album-grid">
          {cols.map((col, ci) => (
            <div key={ci} className={`pf-sc-album-col col-${ci}`}>
              {col.map((cell, ri) => (
                <div
                  key={ri}
                  className={`pf-sc-cell ${cell.centerSlot ? "is-center-slot" : ""}`}
                  style={{ height: cell.h }}
                >
                  {!cell.centerSlot && cell.url && (
                    <>
                      <img src={cell.url} alt="" decoding="async" />
                      {showPlayBadges && (
                        <svg
                          className="pf-sc-vid-play"
                          width="9"
                          height="9"
                          viewBox="0 0 16 16"
                          fill="currentColor"
                        >
                          <path d="M4.5 3.1a.9.9 0 0 1 1.36-.77l7.9 4.9a.9.9 0 0 1 0 1.54l-7.9 4.9A.9.9 0 0 1 4.5 12.9V3.1Z" />
                        </svg>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

    </>
  );
}

// 相册选图阶段统一用圆角矩形卡片 + 矩形蓝框打勾，绝不显示椭圆形。
function AlbumPickCard({
  src,
  phase,
  showPlayBadge,
}: {
  src: string;
  phase: "pre" | "scroll" | "pick" | "away";
  showPlayBadge?: boolean;
}) {
  return (
    <div aria-hidden="true" className={`pf-sc-pick-card is-${phase}`}>
      <img src={src} alt="" decoding="async" />
      {showPlayBadge && (
        <svg className="pf-sc-vid-play" width="10" height="10" viewBox="0 0 12 12">
          <path d="M2 1 11 6 2 11Z" fill="currentColor" />
        </svg>
      )}
      {phase === "pick" && (
        <svg className="pf-sc-pick-ring" viewBox="0 0 56 68">
          <rect x="0" y="0" width="56" height="68" rx="10" stroke="currentColor" strokeWidth="2.5" fill="none" />
          <circle cx="51" cy="6" r="7" fill="currentColor" stroke="white" strokeWidth="1.2" />
          <path d="M48 6l2 2 4-4" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      )}
    </div>
  );
}

// 与表盘共用同一条连续圆角路径和父级缩放，胶囊屏也贴合。
export function PickOutline({ screen, width, height, scale }: {
  screen: [number, number]; width: number; height: number; scale: number;
}) {
  const d = squirclePath(width, height, previewCornerRadius(screen, width), .62);
  return (
    <svg aria-hidden="true" className="pf-sc-pick-ring" width={width} height={height}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={2.5 / scale} />
      <g transform={`translate(${width - 4 / scale} ${6 / scale}) scale(${1 / scale})`}>
        <circle r="7" fill="currentColor" stroke="white" strokeWidth="1.2" />
        <path d="M-3 0l2 2 4-4" fill="none" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

/* ------------------------------------------------------------------ 1. 景深分镜 */

type ClockState = { cur: number; prev: number | null; liquid: boolean; glint?: number };

function applyGlass(layers: ShowcaseTimeLayer[], clock: ClockState, seq: number): ClockState {
  // 六档按白细、中、粗、玻璃粗、中、细排列。旧四档清单只提供玻璃粗。
  if (layers[clock.cur]?.liquid) {
    return { cur: clock.cur, prev: null, liquid: false, glint: seq };
  }
  const paired = layers.length - 1 - clock.cur;
  const cur = layers[paired]?.liquid ? paired : layers.findIndex(t => t.liquid);
  return cur < 0 ? clock : { cur, prev: clock.cur, liquid: true };
}

function GlassGlint({ layers, clock }: { layers: ShowcaseTimeLayer[]; clock: ClockState }) {
  if (!clock.glint || !layers[clock.cur]) return null;
  return <img key={clock.glint} src={layers[clock.cur].url} alt="" className="pf-sc-glass-glint" />;
}

function DepthPaneView({
  pane,
  screen,
  metrics,
  albumThumbs,
  isActive,
  interactiveMode,
  jumpStage,
  jumpSeq,
  onStage,
  onUserInteract,
  pausedRef,
  suppressClickRef,
}: {
  pane: ShowcaseDepthPane;
  screen: [number, number];
  metrics: { w: number; h: number; slideOffset: number; trimScale: number };
  albumThumbs: string[];
  isActive: boolean;
  interactiveMode: boolean;
  jumpStage?: string;
  jumpSeq: number;
  onStage: (stage: string) => void;
  onUserInteract: () => void;
  pausedRef: React.MutableRefObject<boolean>;
  suppressClickRef: React.MutableRefObject<boolean>;
}) {
  const [act, setAct] = useState<"scroll" | "pick" | "cutout" | "dial">(
    interactiveMode ? "dial" : "scroll"
  );
  const [preScroll, setPreScroll] = useState(!interactiveMode);
  const [timeState, setTimeState] = useState<ClockState>({
    cur: 0,
    prev: null,
    liquid: false,
  });
  const count = Math.max(1, pane.timeLayers.length);
  const onStageRef = useRef(onStage);
  onStageRef.current = onStage;
  const lastDepthJump = useRef(-1);
  const timeLayersRef = useRef(pane.timeLayers);
  timeLayersRef.current = pane.timeLayers;

  useEffect(() => {
    if (!isActive) return;
    const sched = createPausableScheduler(pausedRef);
    const newJump = lastDepthJump.current !== jumpSeq;
    lastDepthJump.current = jumpSeq;
    const layers = timeLayersRef.current;
    let rafInit = 0;

    if (interactiveMode) {
      setPreScroll(false);
      if (jumpStage === "depth") {
        setAct("cutout");
        onStageRef.current("depth");
        sched.schedule(() => setAct("dial"), 1350);
      } else {
        setAct("dial");
        if (newJump && jumpStage === "glass") {
          setTimeState(prev => applyGlass(layers, prev, jumpSeq));
        }
        if (newJump) onStageRef.current(jumpStage === "glass" ? "glass" : "depth");
      }
      return () => sched.clear();
    }

    setAct("scroll");
    setPreScroll(true);
    setTimeState({ cur: 0, prev: null, liquid: false });
    onStageRef.current("depth");
    rafInit = window.requestAnimationFrame(() => {
      rafInit = window.requestAnimationFrame(() => setPreScroll(false));
    });

    sched.schedule(() => setAct("pick"), 1450);
    sched.schedule(() => setAct("cutout"), 2200);
    sched.schedule(() => {
      setAct("dial");
    }, 3900);
    if (count >= 2) {
      sched.schedule(() => setTimeState({ cur: 1, prev: 0, liquid: false }), 4750);
    }
    if (count >= 3) {
      sched.schedule(() => setTimeState({ cur: 2, prev: 1, liquid: false }), 5650);
    }
    if (count >= 4) {
      sched.schedule(() => {
        setTimeState({ cur: 3, prev: 2, liquid: !!layers[3]?.liquid });
        onStageRef.current("glass");
      }, 6550);
    }

    return () => {
      if (rafInit) window.cancelAnimationFrame(rafInit);
      sched.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, interactiveMode, jumpStage, jumpSeq, count]);

  const handleCycleTime = (e: React.MouseEvent) => {
    if (suppressClickRef.current || count <= 1) return;
    e.stopPropagation();
    onUserInteract();
    setPreScroll(false);
    setAct("dial");
    const next = (timeState.cur + 1) % count;
    const isLiquid = !!pane.timeLayers[next]?.liquid;
    setTimeState({ cur: next, prev: timeState.cur, liquid: isLiquid !== !!pane.timeLayers[timeState.cur]?.liquid });
    onStageRef.current(isLiquid ? "glass" : "depth");
  };

  const centerSlotH = 68;
  const isPicking = act === "scroll" || act === "pick";
  const isAlbumAway = act === "cutout" || act === "dial";
  const isCutout = act === "cutout";
  const isDial = act === "dial";
  const pickPhase: "pre" | "scroll" | "pick" | "away" =
    act === "scroll" ? (preScroll ? "pre" : "scroll") : act === "pick" ? "pick" : "away";

  const slideCls = [
    "pf-sc-slide",
    isPicking ? "is-pick-hidden" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="pf-sc-pane">
      <AlbumWall
        thumbs={albumThumbs}
        fallbackUrl={pane.photoUrl}
        centerSlotH={centerSlotH}
        preScroll={preScroll}
        away={isAlbumAway}
      />
      <div className="pf-sc-stage">
        <AlbumPickCard src={pane.photoUrl} phase={pickPhase} />
        <div
          className={slideCls}
          data-pos="center"
          style={
            {
              "--sc-w": `${metrics.w}px`,
              "--sc-h": `${metrics.h}px`,
              "--sc-off": `${metrics.slideOffset}px`,
            } as React.CSSProperties
          }
        >
          <DialPreviewFrame screen={screen} width={metrics.w} height={metrics.h}>
            <img
              src={pane.photoUrl}
              alt=""
              className={`pf-sc-depth-bg ${isCutout ? "is-cutout" : ""}`}
              decoding="async"
            />
            <div className={`pf-sc-depth-dim ${isCutout ? "is-cutout" : ""}`} />
            {pane.scrim && (
              <div
                className={`pf-sc-layer pf-sc-scrim-fade ${isDial ? "is-show" : ""}`}
                style={{ background: pane.scrim, zIndex: 3 }}
              />
            )}
            <div className={`pf-sc-depth-clock ${isDial ? "is-show" : ""}`}>
              {pane.timeLayers.map((tl, idx) => {
                const isCur = idx === timeState.cur;
                const isPrev = idx === timeState.prev && timeState.prev !== timeState.cur;
                let cls = "pf-sc-time-layer";
                if (timeState.liquid && isCur) cls += " is-liquid-in";
                else if (timeState.liquid && isPrev) cls += " is-liquid-out";
                else if (isCur) cls += " is-active";
                else if (isPrev) cls += " is-leaving";
                return (
                  <img
                    key={tl.url}
                    src={tl.url}
                    alt=""
                    decoding="async"
                    className={cls}
                  />
                );
              })}
              <GlassGlint layers={pane.timeLayers} clock={timeState} />
            </div>
            <img
              src={pane.foregroundUrl}
              alt=""
              decoding="async"
              className={`pf-sc-depth-fg ${isCutout ? "is-cutout" : isDial ? "is-dial" : ""}`}
            />
            {pane.rimUrl && (
              <>
                <img
                  src={pane.rimUrl}
                  alt=""
                  decoding="async"
                  className={`pf-sc-depth-rim-base ${isCutout ? "is-cutout" : ""}`}
                />
                <img
                  src={pane.rimUrl}
                  alt=""
                  decoding="async"
                  key={jumpSeq}
                  className={`pf-sc-depth-rim-sweep ${isCutout ? "is-cutout" : ""}`}
                />
              </>
            )}
            {isDial && count > 1 && (
              <div
                className="pf-sc-time-hit"
                role="button"
                aria-label="切换时钟样式"
                onClick={handleCycleTime}
              />
            )}
          </DialPreviewFrame>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 2. 视频分镜 */

export function VideoSpriteCanvas({
  sprite,
  posterUrl,
  playing,
  pausedRef,
}: {
  sprite: ShowcaseVideoSprite;
  posterUrl: string;
  playing: boolean;
  pausedRef: React.MutableRefObject<boolean>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cachedSprite = getCachedShowcaseImage(sprite.url);
  const initialReady = !!(cachedSprite && spriteMatchesImage(sprite, cachedSprite));
  const [ready, setReady] = useState(initialReady);
  const imgRef = useRef<HTMLImageElement | null>(initialReady ? cachedSprite : null);

  useEffect(() => {
    const cached = getCachedShowcaseImage(sprite.url);
    if (cached && spriteMatchesImage(sprite, cached)) {
      imgRef.current = cached;
      setReady(true);
      return;
    }
    setReady(false);
    imgRef.current = null;
    let alive = true;
    const ctrl = new AbortController();
    void loadShowcaseImage(sprite.url, "high", ctrl.signal)
      .then(img => {
        if (!alive || !spriteMatchesImage(sprite, img)) return;
        imgRef.current = img;
        setReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
      ctrl.abort();
      imgRef.current = null;
    };
  }, [sprite]);

  useEffect(() => {
    if (!ready || !imgRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext("2d");
    if (!ctx) return;
    const img = imgRef.current;
    const { frameW, frameH, cols, total } = sprite;
    const interval = Math.max(50, sprite.frameMs ?? 92);
    const pingPong = sprite.pingPong !== false;

    let idx = 0;
    let dir = 1;
    let lastTs = 0;
    let rafId = 0;

    const draw = (i: number) => {
      const sx = (i % cols) * frameW;
      const sy = Math.floor(i / cols) * frameH;
      ctx.drawImage(img, sx, sy, frameW, frameH, 0, 0, frameW, frameH);
    };

    draw(0);
    if (!playing || total <= 1) return;

    const loop = (ts: number) => {
      if (!pausedRef.current && ts - lastTs >= interval) {
        lastTs = ts;
        if (pingPong) {
          idx += dir;
          if (idx >= total - 1) {
            idx = total - 1;
            dir = -1;
          } else if (idx <= 0) {
            idx = 0;
            dir = 1;
          }
        } else {
          idx = (idx + 1) % total;
        }
        draw(idx);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [ready, playing, sprite, pausedRef]);

  return (
    <>
      <img src={posterUrl} alt="" className="pf-sc-layer" decoding="async" />
      <canvas
        ref={canvasRef}
        width={sprite.frameW}
        height={sprite.frameH}
        className="pf-sc-layer"
        style={{ opacity: ready ? 1 : 0 }}
      />
    </>
  );
}

function VideoPaneView({
  pane,
  screen,
  metrics,
  albumThumbs,
  sharedTimeLayers,
  isActive,
  interactiveMode,
  reducedMotion,
  jumpStage,
  jumpSeq,
  onStage,
  onUserInteract,
  pausedRef,
  suppressClickRef,
}: {
  pane: ShowcaseVideoPane;
  screen: [number, number];
  metrics: { w: number; h: number; slideOffset: number; trimScale: number };
  albumThumbs: string[];
  sharedTimeLayers?: ShowcaseTimeLayer[];
  isActive: boolean;
  interactiveMode: boolean;
  reducedMotion: boolean;
  jumpStage?: string;
  jumpSeq: number;
  onStage: (stage: string) => void;
  onUserInteract: () => void;
  pausedRef: React.MutableRefObject<boolean>;
  suppressClickRef: React.MutableRefObject<boolean>;
}) {
  const initStyle = Math.max(0, Math.min(pane.styles.length - 1, pane.initialStyleIndex ?? 0));
  const [act, setAct] = useState<"scroll" | "pick" | "trim" | "showcase">(
    interactiveMode ? "showcase" : "scroll"
  );
  const [preScroll, setPreScroll] = useState(!interactiveMode);
  const [trimRange, setTrimRange] = useState<[number, number]>([18, 79]);
  const [styleIdx, setStyleIdx] = useState(initStyle);
  const [frameIdx, setFrameIdx] = useState(0);
  const [focusedSlot, setFocusedSlot] = useState<number | null>(null);
  const [slotOverrides, setSlotOverrides] = useState<Record<string, number>>({});
  const [swapParity, setSwapParity] = useState<Record<string, number>>({});
  const [hiddenSlots, setHiddenSlots] = useState<Record<string, boolean>>({});
  const [userEmptySlots, setUserEmptySlots] = useState<Record<string, boolean>>({});

  const [clocks, setClocks] = useState<Record<number, ClockState>>({});
  const lastVideoJump = useRef(-1);
  const [hint, setHint] = useState(false);
  const frames = pane.frames ?? [];
  const onStageRef = useRef(onStage);
  onStageRef.current = onStage;
  const stylesRef = useRef(pane.styles);
  stylesRef.current = pane.styles;

  // 预加载全部组件图标，保证点击/自动切变零闪烁
  useEffect(() => {
    const urls = new Set<string>(pane.widgets ?? []);
    pane.styles.forEach(st => {
      if (st.timeUrl) urls.add(st.timeUrl);
      st.slots?.forEach(sl => sl.variantUrls?.forEach(u => urls.add(u)));
    });
    const imgs: HTMLImageElement[] = [];
    urls.forEach(u => {
      if (!u) return;
      const im = new Image();
      im.decoding = "async";
      im.src = u;
      imgs.push(im);
    });
    return () => {
      imgs.length = 0;
    };
  }, [pane]);

  // 帧序列慢动作播放（仅在无 sprite 时启用）
  useEffect(() => {
    if (reducedMotion || !isActive || pane.sprite || frames.length <= 1) return;
    const ms = Math.max(60, pane.frameMs ?? 120);
    const id = window.setInterval(() => {
      if (!pausedRef.current) {
        setFrameIdx(prev => (prev + 1) % frames.length);
      }
    }, ms);
    return () => window.clearInterval(id);
  }, [reducedMotion, isActive, pane.sprite, frames.length, pane.frameMs, pausedRef]);

  useEffect(() => {
    if (!isActive) return;
    const sched = createPausableScheduler(pausedRef);
    const styles = stylesRef.current;
    let rafInit = 0;

    const newJump = lastVideoJump.current !== jumpSeq;
    lastVideoJump.current = jumpSeq;
    // 自由试玩态下：直接停留在 3D 展台，不再重置用户搭好的组件和样式，也不重播相册
    if (interactiveMode) {
      setPreScroll(false);
      setAct("showcase");
      setHint(false);
      if (jumpStage === "glass" && newJump) {
        const layers = styles[styleIdx]?.timeVariants ?? (styleIdx === initStyle ? sharedTimeLayers : undefined) ?? [];
        setFocusedSlot(null);
        setClocks(all => {
          const clock = all[styleIdx] ?? {
            cur: Math.max(0, layers.findIndex(t => t.liquid)), prev: null, liquid: false,
          };
          return { ...all, [styleIdx]: applyGlass(layers, clock, jumpSeq) };
        });
        onStageRef.current("glass");
      } else if (jumpStage === "widgets") {
        setStyleIdx(i => styles[i]?.slots?.length ? i : initStyle);
        setFocusedSlot(null);
        setHint(true);
        sched.schedule(() => setHint(false), 1200);
        onStageRef.current("widgets");
      } else {
        if (jumpStage === "video") setFocusedSlot(null);
        if (newJump) onStageRef.current("video");
      }
      return () => sched.clear();
    }

    const slots = styles[initStyle]?.slots ?? [];
    const demoWidgets = (swapAt: number, hideAt: number) => {
      if (!slots.length) return;
      const pool = slots[0].variantUrls ?? pane.widgets ?? [];
      const used = new Set(slots.map(slot => slot.defaultWidget ?? 0));
      let next = ((slots[0].defaultWidget ?? 0) + 1) % Math.max(1, pool.length);
      for (let i = 0; i < pool.length && used.has(next); i++) {
        next = (next + 1) % pool.length;
      }
      sched.schedule(() => {
        onStageRef.current("widgets");
        if (!pool.length) return;
        const key = `${initStyle}-0`;
        setFocusedSlot(0);
        setSlotOverrides({ [key]: next });
        setSwapParity({ [key]: 1 });
      }, swapAt);
      sched.schedule(() => setFocusedSlot(null), hideAt);
      slots.forEach((_, i) => {
        const key = `${initStyle}-${i}`;
        const at = hideAt + i * 75;
        sched.schedule(() => setHiddenSlots(prev => ({ ...prev, [key]: true })), at);
        sched.schedule(() => setHiddenSlots(prev => ({ ...prev, [key]: false })), at + 1500);
      });
    };

    setSlotOverrides({});
    setSwapParity({});
    setHiddenSlots({});
    setUserEmptySlots({});
    setFocusedSlot(null);
    setStyleIdx(initStyle);

    setAct("scroll");
    setPreScroll(true);
    setTrimRange([18, 79]);
    onStageRef.current("video");
    rafInit = window.requestAnimationFrame(() => {
      rafInit = window.requestAnimationFrame(() => setPreScroll(false));
    });

    sched.schedule(() => setAct("pick"), 1450);
    sched.schedule(() => setAct("trim"), 2200);
    sched.schedule(() => setTrimRange([26, 75]), 2600);
    sched.schedule(() => setTrimRange([18, 79]), 3150);
    sched.schedule(() => {
      setAct("showcase");
    }, 3700);

    demoWidgets(4750, 5950);
    if (styles.length > 1) {
      sched.schedule(() => setStyleIdx((initStyle + 1) % styles.length), 8050);
    }

    return () => {
      if (rafInit) window.cancelAnimationFrame(rafInit);
      sched.clear();
    };
  }, [isActive, interactiveMode, jumpStage, jumpSeq, initStyle, pausedRef, pane.widgets]);

  const currentFrame = frames[frameIdx] || pane.posterUrl;
  const centerSlotH = 68;
  const isPicking = act === "scroll" || act === "pick";
  const isAlbumAway = act === "trim" || act === "showcase";
  const isVideoPlaying = !reducedMotion && isActive && (act === "trim" || act === "showcase");
  const isShowcase = act === "showcase";
  const pickPhase: "pre" | "scroll" | "pick" | "away" =
    act === "scroll" ? (preScroll ? "pre" : "scroll") : act === "pick" ? "pick" : "away";
  const [cw, ch] = screen;

  const handleCycleSlot = (sIdx: number, slotIdx: number, slot: ShowcaseSlotDef) => {
    const pool = slot.variantUrls ?? pane.widgets ?? [];
    if (pool.length === 0) return;
    onUserInteract();
    setHint(false);
    onStageRef.current("widgets");
    const key = `${sIdx}-${slotIdx}`;
    const curHidden = !!userEmptySlots[key] || (!interactiveMode && !!hiddenSlots[key]);
    const curVal = slotOverrides[key] ?? slot.defaultWidget ?? 0;

    if (curHidden) {
      // 手动清空后重新开始一轮，演示中点按则恢复原图。
      const next = userEmptySlots[key] ? 0 : Math.max(0, curVal) % pool.length;
      setUserEmptySlots(prev => ({ ...prev, [key]: false }));
      setSlotOverrides(prev => ({ ...prev, [key]: next }));
      setSwapParity(prev => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
      setFocusedSlot(slotIdx);
      return;
    }

    const allowEmpty = slot.allowEmpty !== false;
    const nextRaw = curVal + 1;
    if (allowEmpty && nextRaw >= pool.length) {
      // 循环末尾进入隐藏状态（闪过虚线轮廓提示）
      setFocusedSlot(null);
      setUserEmptySlots(prev => ({ ...prev, [key]: true }));
      return;
    }

    const next = nextRaw % pool.length;
    setFocusedSlot(slotIdx);
    setSlotOverrides(prev => ({ ...prev, [key]: next }));
    setSwapParity(prev => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
  };


  return (
    <div className="pf-sc-pane">
      <AlbumWall
        thumbs={albumThumbs}
        fallbackUrl={pane.posterUrl}
        centerSlotH={centerSlotH}
        preScroll={preScroll}
        away={isAlbumAway}
        showPlayBadges
      />

      <div className="pf-sc-stage">
        <AlbumPickCard src={pane.posterUrl} phase={pickPhase} showPlayBadge />
        {pane.styles.map((style, sIdx) => {
          const pos =
            act === "showcase"
              ? slidePosition(sIdx, styleIdx, pane.styles.length)
              : sIdx === styleIdx
              ? "center"
              : "far-right";
          const isCenter = pos === "center";
          const mainTimeLayers = style.timeVariants ?? (sIdx === initStyle ? sharedTimeLayers : undefined) ?? [];
          const useInteractiveTime = mainTimeLayers.length > 1;
          const mainTimeState = clocks[sIdx] ?? {
            cur: Math.max(0, mainTimeLayers.findIndex(layer => layer.liquid)), prev: null, liquid: false,
          };
          const [left, top, right, bottom] = style.timeBounds ?? [0, 0, 1, .54];
          const slideCls = [
            "pf-sc-slide",
            isCenter && isPicking ? "is-pick-hidden" : "",
            isCenter && act === "trim" ? "is-trim" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <div
              key={sIdx}
              className={slideCls}
              data-pos={pos}
              style={
                {
                  "--sc-w": `${metrics.w}px`,
                  "--sc-h": `${metrics.h}px`,
                  "--sc-off": `${metrics.slideOffset}px`,
                  "--sc-trim-scale": String(metrics.trimScale),
                } as React.CSSProperties
              }
              onClick={() => {
                if (suppressClickRef.current) return;
                if (isShowcase && !isCenter) {
                  onUserInteract();
                  setHint(false);
                  setFocusedSlot(null);
                  setStyleIdx(sIdx);
                  onStageRef.current("video");
                }
              }}
            >
              <DialPreviewFrame screen={screen} width={metrics.w} height={metrics.h}>
                {isCenter && pane.sprite ? (
                  <VideoSpriteCanvas
                    sprite={pane.sprite}
                    posterUrl={pane.posterUrl}
                    playing={isVideoPlaying}
                    pausedRef={pausedRef}
                  />
                ) : (
                  <img
                    src={isCenter ? currentFrame : pane.posterUrl}
                    alt=""
                    className="pf-sc-layer"
                    decoding="async"
                  />
                )}
                {style.scrim && (
                  <div
                    className={`pf-sc-layer pf-sc-scrim-fade ${isShowcase ? "is-show" : ""}`}
                    style={{ background: style.scrim, zIndex: 9 }}
                  />
                )}
                <div className={`pf-sc-clock-stack ${isShowcase ? "is-show" : ""}`}>
                  {useInteractiveTime ? (
                    mainTimeLayers.map((tl, idx) => {
                      const isCur = idx === mainTimeState.cur;
                      const isPrev =
                        idx === mainTimeState.prev && mainTimeState.prev !== mainTimeState.cur;
                      let cls = "pf-sc-time-layer";
                      if (mainTimeState.liquid && isCur) cls += " is-liquid-in";
                      else if (mainTimeState.liquid && isPrev) cls += " is-liquid-out";
                      else if (isCur) cls += " is-active";
                      else if (isPrev) cls += " is-leaving";
                      return (
                        <img
                          key={tl.url}
                          src={tl.url}
                          alt=""
                          decoding="async"
                          className={cls}
                        />
                      );
                    })
                  ) : (
                    style.timeUrl && (
                      <img
                        src={style.timeUrl}
                        alt=""
                        className="pf-sc-time-layer is-active"
                        decoding="async"
                      />
                    )
                  )}
                  <GlassGlint layers={mainTimeLayers} clock={mainTimeState} />
                </div>
                {isShowcase && isCenter && useInteractiveTime && (
                  <div
                    className="pf-sc-time-hit"
                    role="button"
                    aria-label="切换时钟样式"
                    style={{
                      left: `${Math.max(0, left - .04) * 100}%`,
                      top: `${Math.max(0, top - .04) * 100}%`,
                      right: `${Math.max(0, 1 - right - .04) * 100}%`,
                      bottom: `${Math.max(0, 1 - bottom - .04) * 100}%`,
                      height: "auto",
                    }}
                    onClick={e => {
                      if (suppressClickRef.current) return;
                      e.stopPropagation();
                      onUserInteract();
                      setHint(false);
                      setFocusedSlot(null);
                      const prev = mainTimeState.cur;
                      const cur = (prev + 1) % mainTimeLayers.length;
                      const liquid = !!mainTimeLayers[prev].liquid !== !!mainTimeLayers[cur].liquid;
                      setClocks(all => ({ ...all, [sIdx]: { cur, prev, liquid } }));
                      onStageRef.current(mainTimeLayers[cur].liquid ? "glass" : "video");
                    }}
                  />
                )}
                {style.slots?.map((slot, slotIdx) => {
                  const pool = slot.variantUrls ?? pane.widgets ?? [];
                  const key = `${sIdx}-${slotIdx}`;
                  const pickedIdx = slotOverrides[key] ?? slot.defaultWidget ?? 0;
                  const isHidden = (!interactiveMode && !!hiddenSlots[key]) || userEmptySlots[key] || pickedIdx < 0;
                  const rawUrl =
                    pickedIdx >= 0 && pool.length > 0
                      ? pool[pickedIdx % pool.length]
                      : pool[0] ?? "";
                  const parity = swapParity[key] ?? 0;
                  const swapCls =
                    parity === 0 ? "" : parity % 2 === 1 ? "is-swap-a" : "is-swap-b";

                  return (
                    <div
                      key={slotIdx}
                      data-slot={slotIdx}
                      className={`pf-sc-slot ${isShowcase ? "is-shown" : ""} ${
                        isCenter && (hint || focusedSlot === slotIdx) ? "is-focused" : ""
                      } ${isHidden ? "is-hidden" : ""}`}
                      style={{
                        left: `${(slot.x / cw) * 100}%`,
                        top: `${(slot.y / ch) * 100}%`,
                        width: `${(slot.w / cw) * 100}%`,
                        height: `${(slot.h / ch) * 100}%`,
                      }}
                      onClick={e => {
                        if (!isShowcase || !isCenter || suppressClickRef.current) return;
                        e.stopPropagation();
                        handleCycleSlot(sIdx, slotIdx, slot);
                      }}
                    >
                      {rawUrl && (
                        <img
                          src={rawUrl}
                          alt=""
                          decoding="async"
                          className={`pf-sc-slot-img ${swapCls}`}
                        />
                      )}
                      <span className="pf-sc-slot-empty" />
                      <span className="pf-sc-slot-ring" />
                    </div>
                  );
                })}
              </DialPreviewFrame>
            </div>
          );
        })}
      </div>

      {/* 浅/深色统一蓝色视频裁剪条 + 动态白指针 */}
      <div className={`pf-sc-trim ${act === "trim" ? "is-show" : ""}`} aria-hidden="true">
        <div className="pf-sc-trim-track">
          <div className="pf-sc-trim-clip">
            <img src={pane.trimStripUrl} alt="" className="pf-sc-trim-strip" decoding="async" />
            <div className="pf-sc-trim-veil-l" style={{ width: `${trimRange[0]}%` }} />
            <div className="pf-sc-trim-veil-r" style={{ width: `${100 - trimRange[1]}%` }} />
          </div>
          <div
            className="pf-sc-trim-rail-top"
            style={{ left: `${trimRange[0]}%`, width: `${trimRange[1] - trimRange[0]}%` }}
          />
          <div
            className="pf-sc-trim-rail-bot"
            style={{ left: `${trimRange[0]}%`, width: `${trimRange[1] - trimRange[0]}%` }}
          />
          <div className="pf-sc-trim-ear is-left" style={{ left: `calc(${trimRange[0]}% - 11px)` }} />
          <div className="pf-sc-trim-ear is-right" style={{ left: `${trimRange[1]}%` }} />
          <div className="pf-sc-trim-needle" />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 3 & 4. 照片 / 普通付费表盘分镜 */

function GalleryOrPhotoPaneView({
  pane,
  screen,
  metrics,
  albumThumbs,
  isActive,
  interactiveMode,
  jumpSeq,
  onStage,
  onUserInteract,
  pausedRef,
  suppressClickRef,
}: {
  pane: ShowcasePhotoPane | ShowcaseGalleryPane;
  screen: [number, number];
  metrics: { w: number; h: number; slideOffset: number; trimScale: number };
  albumThumbs: string[];
  isActive: boolean;
  interactiveMode: boolean;
  jumpSeq: number;
  onStage: (stage: string) => void;
  onUserInteract: () => void;
  pausedRef: React.MutableRefObject<boolean>;
  suppressClickRef: React.MutableRefObject<boolean>;
}) {
  const isPhoto = pane.kind === "photo";
  const initStyle = Math.max(0, Math.min(pane.styles.length - 1, pane.initialStyleIndex ?? 0));
  const [act, setAct] = useState<"scroll" | "pick" | "showcase">(
    interactiveMode || !isPhoto ? "showcase" : "scroll"
  );
  const [preScroll, setPreScroll] = useState(isPhoto && !interactiveMode);
  const [photoIdx, setPhotoIdx] = useState(0);
  const [styleIdx, setStyleIdx] = useState(initStyle);
  const [focusedSlot, setFocusedSlot] = useState<number | null>(null);
  const [slotOverrides, setSlotOverrides] = useState<Record<string, number>>({});
  const [swapParity, setSwapParity] = useState<Record<string, number>>({});
  const onStageRef = useRef(onStage);
  onStageRef.current = onStage;
  const paneRef = useRef(pane);
  paneRef.current = pane;

  useEffect(() => {
    if (!isActive) return;
    const sched = createPausableScheduler(pausedRef);
    const curPane = paneRef.current;
    let rafInit = 0;

    if (interactiveMode) {
      setPreScroll(false);
      setAct("showcase");
      onStageRef.current("styles");
      return () => sched.clear();
    }

    setStyleIdx(initStyle);
    setPhotoIdx(0);
    setFocusedSlot(null);
    setSlotOverrides({});
    setSwapParity({});

    if (isPhoto && curPane.kind === "photo") {
      setAct("scroll");
      setPreScroll(true);
      onStageRef.current("photo");
      rafInit = window.requestAnimationFrame(() => {
        rafInit = window.requestAnimationFrame(() => setPreScroll(false));
      });
      sched.schedule(() => setAct("pick"), 1400);
      sched.schedule(() => setAct("showcase"), 2150);
      if (curPane.photos.length > 1) {
        sched.schedule(() => setPhotoIdx(1), 3350);
      }
      if (curPane.styles.length > 1) {
        sched.schedule(() => {
          setStyleIdx((initStyle + 1) % curPane.styles.length);
          onStageRef.current("styles");
        }, 4900);
      }
    } else {
      setPreScroll(false);
      setAct("showcase");
      onStageRef.current("styles");
      const steps = Math.min(curPane.styles.length, 5);
      for (let i = 1; i < steps; i++) {
        sched.schedule(() => setStyleIdx((initStyle + i) % curPane.styles.length), i * 1450);
      }
      const firstWithSlots = curPane.styles.findIndex(s => s.slots && s.slots.length > 0);
      if (firstWithSlots >= 0) {
        const baseT = Math.min(steps, 2) * 1450;
        sched.schedule(() => {
          setStyleIdx(firstWithSlots);
          setFocusedSlot(0);
          onStageRef.current("widgets");
        }, baseT);
        sched.schedule(() => {
          const key0 = `${firstWithSlots}-0`;
          setSlotOverrides(prev => ({ ...prev, [key0]: 1 }));
          setSwapParity(prev => ({ ...prev, [key0]: (prev[key0] ?? 0) + 1 }));
        }, baseT + 650);
        sched.schedule(() => setFocusedSlot(null), baseT + 1500);
      }
    }

    return () => {
      if (rafInit) window.cancelAnimationFrame(rafInit);
      sched.clear();
    };
  }, [isActive, interactiveMode, isPhoto, jumpSeq, initStyle, pausedRef]);

  const activePhoto = isPhoto ? pane.photos[photoIdx % Math.max(1, pane.photos.length)] : "";
  const pickScale = Math.min(56 / metrics.w, 72 / metrics.h);
  const centerSlotH = Math.max(54, Math.min(72, Math.round(metrics.h * pickScale)));
  const isShowcase = act === "showcase";
  const [cw, ch] = screen;

  return (
    <div className="pf-sc-pane">
      {isPhoto && (
        <AlbumWall
          thumbs={albumThumbs}
          fallbackUrl={pane.photos[0] || ""}
          centerSlotH={centerSlotH}
          preScroll={preScroll}
          away={isShowcase}
        />
      )}
      <div className="pf-sc-stage">
        {pane.styles.map((style, sIdx) => {
          const pos =
            act === "showcase"
              ? slidePosition(sIdx, styleIdx, pane.styles.length)
              : sIdx === styleIdx
              ? "center"
              : "far-right";
          const isCenter = pos === "center";
          const slideCls = [
            "pf-sc-slide",
            isPhoto && isCenter && act === "scroll"
              ? preScroll
                ? "is-pre-scroll"
                : "is-album-scroll"
              : "",
            isPhoto && isCenter && act === "pick" ? "is-album-pick" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <div
              key={sIdx}
              className={slideCls}
              data-pos={pos}
              style={
                {
                  "--sc-w": `${metrics.w}px`,
                  "--sc-h": `${metrics.h}px`,
                  "--sc-off": `${metrics.slideOffset}px`,
                  "--sc-pick-scale": pickScale.toFixed(4),
                } as React.CSSProperties
              }
              onClick={() => {
                if (suppressClickRef.current) return;
                if (isShowcase && !isCenter) {
                  onUserInteract();
                  setFocusedSlot(null);
                  setStyleIdx(sIdx);
                }
              }}
            >
              <DialPreviewFrame screen={screen} width={metrics.w} height={metrics.h}>
                {(style.imageUrl || activePhoto) && (
                  <img
                    src={style.imageUrl || activePhoto}
                    alt=""
                    className="pf-sc-layer"
                    decoding="async"
                  />
                )}
                {style.scrim && (
                  <div
                    className={`pf-sc-layer pf-sc-scrim-fade ${isShowcase ? "is-show" : ""}`}
                    style={{ background: style.scrim }}
                  />
                )}
                {style.timeUrl && (
                  <img
                    src={style.timeUrl}
                    alt=""
                    className="pf-sc-time-layer is-active"
                    decoding="async"
                  />
                )}
                {style.slots?.map((slot, slotIdx) => {
                  const pool = slot.variantUrls ?? pane.widgets ?? [];
                  const key = `${sIdx}-${slotIdx}`;
                  const pickedIdx = slotOverrides[key] ?? slot.defaultWidget ?? 0;
                  const imgUrl = pickedIdx >= 0 ? pool[pickedIdx % Math.max(1, pool.length)] : "";
                  const parity = swapParity[key] ?? 0;
                  const swapCls =
                    parity === 0 ? "" : parity % 2 === 1 ? "is-swap-a" : "is-swap-b";

                  return (
                    <div
                      key={slotIdx}
                      data-slot={slotIdx}
                      className={`pf-sc-slot ${isShowcase ? "is-shown" : ""} ${
                        isCenter && focusedSlot === slotIdx ? "is-focused" : ""
                      }`}
                      style={{
                        left: `${(slot.x / cw) * 100}%`,
                        top: `${(slot.y / ch) * 100}%`,
                        width: `${(slot.w / cw) * 100}%`,
                        height: `${(slot.h / ch) * 100}%`,
                      }}
                      onClick={e => {
                        if (!isShowcase || !isCenter || suppressClickRef.current || pool.length === 0) return;
                        e.stopPropagation();
                        onUserInteract();
                        setFocusedSlot(slotIdx);
                        setSlotOverrides(prev => ({
                          ...prev,
                          [key]: ((prev[key] ?? slot.defaultWidget ?? 0) + 1) % pool.length,
                        }));
                        setSwapParity(prev => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
                      }}
                    >
                      {imgUrl && (
                        <img
                          src={imgUrl}
                          alt=""
                          decoding="async"
                          className={`pf-sc-slot-img ${swapCls}`}
                        />
                      )}
                      <span className="pf-sc-slot-ring" />
                    </div>
                  );
                })}
              </DialPreviewFrame>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 统一对外展柜组件 */

export interface MarketShowcaseProps {
  manifest: ShowcaseManifest;
  jumpRequest?: ShowcaseJumpRequest | null;
  onActiveChange?: (state: ShowcaseActiveState) => void;
  /** 外层详情页上下滚动时暂停展柜动画，释放合成预算让滚动稳跑 60fps */
  scrollPaused?: boolean;
}

export const MarketShowcase = React.memo(function MarketShowcase({
  manifest,
  jumpRequest,
  onActiveChange,
  scrollPaused = false,
}: MarketShowcaseProps) {
  const panes = manifest.panes;
  const total = panes.length;
  const [paneIndex, setPaneIndex] = useState(0);
  const motion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const [reducedMotion, setReducedMotion] = useState(motion.matches);
  useEffect(() => {
    const sync = () => setReducedMotion(motion.matches);
    motion.addEventListener("change", sync);
    return () => motion.removeEventListener("change", sync);
  }, [motion]);
  const [manual, setInteractiveMode] = useState(false);
  const interactiveMode = manual || reducedMotion;
  const [holding, setHolding] = useState(false);
  const [jumpStage, setJumpStage] = useState<string | undefined>(undefined);
  const [jumpSeq, setJumpSeq] = useState(0);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const barRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pausedRef = useRef<boolean>(scrollPaused || holding);
  pausedRef.current = scrollPaused || holding;
  const suppressClickRef = useRef<boolean>(false);
  const dragRef = useRef<{
    active: boolean;
    locked: "h" | "v" | null;
    startX: number;
    startY: number;
    width: number;
  }>({ active: false, locked: null, startX: 0, startY: 0, width: 320 });

  const metrics = useMemo(
    () => computeDisplayMetrics(manifest.screen, manifest.display),
    [manifest.screen, manifest.display]
  );

  // 旧清单缺少独立时钟图层时，默认布局沿用景深时钟。
  const sharedTimeLayers = useMemo(() => {
    const depthPane = panes.find((p): p is ShowcaseDepthPane => p.kind === "depth");
    return depthPane?.timeLayers;
  }, [panes]);

  const enterInteractive = useCallback(() => {
    setInteractiveMode(true);
  }, []);

  // 响应下方特性标签点播跳转：用户主动点了标签即切入自由试玩态
  useEffect(() => {
    if (!jumpRequest) return;
    const idx = panes.findIndex(p => p.id === jumpRequest.paneId);
    if (idx >= 0) {
      setInteractiveMode(true);
      // 玻璃是当前时钟的材质操作，不能把视频布局切回景深。
      setPaneIndex(current => jumpRequest.stage === "glass" && panes[current]?.kind === "video"
        ? current : idx);
      setJumpStage(jumpRequest.stage);
      setJumpSeq(seq => seq + 1);
    }
  }, [jumpRequest, panes]);

  // 2px 极细 Stories 进度条：首轮自动完整演完所有分镜后进入常驻试玩态，不再强行切屏重播相册
  useEffect(() => {
    if (total <= 0) return;

    if (interactiveMode) {
      for (let i = 0; i < total; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        el.style.transform = i === paneIndex ? "scaleX(1)" : "scaleX(0)";
      }
      return;
    }

    const dur = paneDurationMs(panes[paneIndex]);
    let elapsed = 0;
    let lastTs = performance.now();
    let rafId = 0;

    for (let i = 0; i < total; i++) {
      const el = barRefs.current[i];
      if (!el) continue;
      if (i < paneIndex) el.style.transform = "scaleX(1)";
      else el.style.transform = "scaleX(0)";
    }

    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      if (!dragging && !pausedRef.current) {
        elapsed += dt;
        const ratio = Math.max(0, Math.min(1, elapsed / dur));
        const activeBar = barRefs.current[paneIndex];
        if (activeBar) {
          activeBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
        }
        if (elapsed >= dur) {
          if (paneIndex + 1 < total) {
            setJumpStage(undefined);
            setJumpSeq(s => s + 1);
            setPaneIndex(paneIndex + 1);
          } else {
            // 第一轮全部演完：停留在当前展台进入自由试玩态，不再重头播相册
            setInteractiveMode(true);
          }
          return;
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [paneIndex, total, panes, dragging, jumpSeq, interactiveMode]);

  const onActiveChangeRef = useRef(onActiveChange);
  onActiveChangeRef.current = onActiveChange;
  const lastReportedRef = useRef<string>("");

  const handleStage = useCallback(
    (idx: number, paneId: string, stage: string) => {
      if (idx !== paneIndex) return;
      const key = `${idx}:${paneId}:${stage}`;
      if (lastReportedRef.current === key) return;
      lastReportedRef.current = key;
      onActiveChangeRef.current?.({ paneIndex: idx, paneId, stage });
    },
    [paneIndex]
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setHolding(true);
    if (total <= 1) return;
    suppressClickRef.current = false;
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      active: true,
      locked: null,
      startX: e.clientX,
      startY: e.clientY,
      width: Math.max(200, rect.width),
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st.active) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.locked) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      st.locked = Math.abs(dx) > Math.abs(dy) * 1.2 ? "h" : "v";
      if (st.locked === "v") {
        st.active = false;
        setHolding(false);
        return;
      }
      suppressClickRef.current = true;
      setDragging(true);
    }
    if (st.locked === "h") {
      const damped =
        (paneIndex === 0 && dx > 0) || (paneIndex === total - 1 && dx < 0)
          ? dx * 0.32
          : dx;
      setDragOffset(damped);
    }
  };

  const finishDrag = () => {
    setHolding(false);
    const st = dragRef.current;
    if (!st.active && !dragging) return;
    const threshold = Math.min(58, st.width * 0.18);
    let nextIdx = paneIndex;
    if (dragOffset <= -threshold && paneIndex < total - 1) nextIdx = paneIndex + 1;
    else if (dragOffset >= threshold && paneIndex > 0) nextIdx = paneIndex - 1;

    dragRef.current.active = false;
    dragRef.current.locked = null;
    setDragging(false);
    setDragOffset(0);
    if (suppressClickRef.current) {
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
    if (nextIdx !== paneIndex) {
      setInteractiveMode(true);
      setJumpStage(undefined);
      setJumpSeq(s => s + 1);
      setPaneIndex(nextIdx);
    }
  };

  const albumThumbs = manifest.albumThumbs ?? [];
  const trackTransform = `translate3d(calc(${-paneIndex * 100}% + ${dragOffset}px), 0, 0)`;

  return (
    <div className={`pf-sc-root ${scrollPaused || holding ? "is-paused" : ""}`}>
      {total >= 2 && (
        <div className="pf-sc-bars" role="tablist" aria-label="展柜分镜">
          {panes.map((p, i) => (
            <div
              key={p.id}
              role="tab"
              aria-selected={i === paneIndex}
              className="pf-sc-bar-track"
              onClick={() => {
                setInteractiveMode(true);
                setJumpStage(undefined);
                setJumpSeq(s => s + 1);
                setPaneIndex(i);
              }}
            >
              <div
                ref={el => {
                  barRefs.current[i] = el;
                }}
                className="pf-sc-bar-fill"
              />
            </div>
          ))}
        </div>
      )}

      <div
        className="pf-sc-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        <div
          className={`pf-sc-track ${dragging ? "is-dragging" : ""}`}
          style={{ transform: trackTransform }}
        >
          {panes.map((pane, idx) => {
            const active = idx === paneIndex;
            const onPaneStage = (stage: string) => handleStage(idx, pane.id, stage);
            if (pane.kind === "depth") {
              return (
                <DepthPaneView
                  key={pane.id}
                  pane={pane}
                  screen={manifest.screen}
                  metrics={metrics}
                  albumThumbs={albumThumbs}
                  isActive={active}
                  interactiveMode={interactiveMode}
                  jumpStage={active ? jumpStage : undefined}
                  jumpSeq={jumpSeq}
                  onStage={onPaneStage}
                  onUserInteract={enterInteractive}
                  pausedRef={pausedRef}
                  suppressClickRef={suppressClickRef}
                />
              );
            }
            if (pane.kind === "video") {
              return (
                <VideoPaneView
                  key={pane.id}
                  pane={pane}
                  screen={manifest.screen}
                  metrics={metrics}
                  albumThumbs={albumThumbs}
                  sharedTimeLayers={sharedTimeLayers}
                  reducedMotion={reducedMotion}
                  isActive={active}
                  interactiveMode={interactiveMode}
                  jumpStage={active ? jumpStage : undefined}
                  jumpSeq={jumpSeq}
                  onStage={onPaneStage}
                  onUserInteract={enterInteractive}
                  pausedRef={pausedRef}
                  suppressClickRef={suppressClickRef}
                />
              );
            }
            return (
              <GalleryOrPhotoPaneView
                key={pane.id}
                pane={pane}
                screen={manifest.screen}
                metrics={metrics}
                albumThumbs={albumThumbs}
                isActive={active}
                interactiveMode={interactiveMode}
                jumpSeq={jumpSeq}
                onStage={onPaneStage}
                onUserInteract={enterInteractive}
                pausedRef={pausedRef}
                suppressClickRef={suppressClickRef}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
});
