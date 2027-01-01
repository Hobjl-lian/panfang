import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import DialPreviewFrame, { previewCornerRadius, previewImageScale } from "../DialPreviewFrame";
import {
  AlbumWall, createPausableScheduler, VideoSpriteCanvas,
  type MarketShowcaseProps,
} from "./MarketShowcase";
import "./MarketCollection.css";

type Stage = "styles" | "movie" | "ambient" | "clock" | "widgets";
type Phase = "start" | "scroll" | "pick" | "trim" | "dial";
const wrap = (i: number, count: number) => (i + count) % count;
const IDLE_PAGE_MS = 4500;
const IDLE_SLOT_MS = 2600;

/** 最多显示 9 个圆点，超出时以当前页为中心移动窗口。 */
function DotIndicator({
  count,
  active,
  hidden,
  onSelect,
}: {
  count: number;
  active: number;
  hidden?: boolean;
  onSelect: (index: number) => void;
}) {
  if (count <= 1) return null;
  const maxVisible = 9;
  let start = 0;
  let end = count;
  if (count > maxVisible) {
    const half = Math.floor(maxVisible / 2);
    start = Math.max(0, Math.min(count - maxVisible, active - half));
    end = start + maxVisible;
  }
  const indices: number[] = [];
  for (let i = start; i < end; i++) indices.push(i);

  return (
    <div
      className={`pf-c-dots ${hidden ? "pf-c-away" : ""}`}
      inert={hidden}
      role="tablist"
      aria-label="表盘样式进度"
      onPointerDown={e => e.stopPropagation()}
    >
      {indices.map(i => {
        const isEdge =
          count > maxVisible &&
          ((i === start && start > 0) || (i === end - 1 && end < count));
        return (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-label={`第 ${i + 1} 个样式`}
            className={`pf-c-dot ${i === active ? "is-active" : ""} ${isEdge ? "is-edge" : ""}`}
            onClick={e => {
              e.stopPropagation();
              onSelect(i);
            }}
          />
        );
      })}
    </div>
  );
}

export default function MarketCollection({
  manifest, jumpRequest, onActiveChange, scrollPaused,
}: MarketShowcaseProps) {
  const pane = manifest.panes[0];
  const styles = pane.kind === "gallery" ? pane.styles : [];
  const { tempo, ambient, category } = manifest.collection!;
  const [w, h] = manifest.screen;
  const thumbs = manifest.albumThumbs ?? [];
  const album = thumbs.length > 0 || category === "album";
  const hasAnySlots = styles.some(s => (s.slots?.length ?? 0) > 0);
  const count = styles.length;
  const motion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const [reduced, setReduced] = useState(motion.matches);
  const [style, setStyle] = useState(0);
  const [stage, setStage] = useState<Stage>(album ? "movie" : "styles");
  const [phase, setPhase] = useState<Phase>(album && !reduced ? "start" : "dial");
  const [trimRange, setTrimRange] = useState<[number, number]>([18, 79]);
  const [pageAuto, setPageAuto] = useState(() => !reduced);
  const [slotAuto, setSlotAuto] = useState(() => !reduced);
  const [introDone, setIntroDone] = useState(() => reduced);
  const [pick, setPick] = useState(0);
  const [holding, hold] = useState(false);
  const [visible, setVisible] = useState(true);
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [prevChoices, setPrevChoices] = useState<Record<string, { idx: number; seq: number }>>({});
  const swapSeqRef = useRef(0);
  const ref = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const pageIdleRef = useRef<number | null>(null);
  const slotIdleRef = useRef<number | null>(null);
  const paused = reduced || !!scrollPaused || holding || !visible;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const gesture = useRef<{
    x: number;
    y: number;
    pointerId: number;
    dragging: boolean;
    startTime: number;
  } | null>(null);
  const suppress = useRef(false);

  const card = styles[style];
  const height = w >= 336 ? 192 : 211;
  const width = Math.round(height * w / h);
  const radius = previewCornerRadius(manifest.screen, width);
  const [available, setAvailable] = useState(300);
  const offset = Math.round(Math.min(width * .76, available / 2 - width * .375 - 9));
  const picking = phase === "start" || phase === "scroll" || phase === "pick";
  const trimming = phase === "trim";
  const trimStripUrl = manifest.collection?.trimStrip;
  const trimVideo = manifest.collection?.trimVideo;
  const isAmbient = stage === "ambient";

  const clearDragVisual = useCallback(() => {
    const tr = trackRef.current;
    if (!tr) return;
    tr.classList.remove("is-dragging");
    tr.style.removeProperty("--card-x");
    tr.style.removeProperty("--card-rot");
    tr.style.removeProperty("--card-scale");
    tr.style.removeProperty("--card-op");
    tr.style.removeProperty("--lift-l");
    tr.style.removeProperty("--op-l");
    tr.style.removeProperty("--lift-r");
    tr.style.removeProperty("--op-r");
  }, []);

  /** 翻页/滑动交互：暂停画廊自动翻页 4.5s（不打扰当前浏览），但松手后立即让新表盘组件继续错落切换！ */
  const notePageInteraction = useCallback(() => {
    setPageAuto(false);
    setIntroDone(true);
    if (pageIdleRef.current !== null) {
      window.clearTimeout(pageIdleRef.current);
      pageIdleRef.current = null;
    }
    if (!reduced && count > 1) {
      pageIdleRef.current = window.setTimeout(() => {
        pageIdleRef.current = null;
        setPageAuto(true);
      }, IDLE_PAGE_MS);
    }
    // 翻到新页时立刻解除组件暂停，让新翻上来的页面 0.4s 后立刻开始错落切换
    if (slotIdleRef.current !== null) {
      window.clearTimeout(slotIdleRef.current);
      slotIdleRef.current = null;
    }
    if (!reduced) setSlotAuto(true);
  }, [count, reduced]);

  /** 点击组件/标签交互：暂停画廊翻页 4.5s，同时短暂暂停组件自动切换 2.6s 方便用户连续自选搭配 */
  const noteSlotInteraction = useCallback(() => {
    setPageAuto(false);
    setSlotAuto(false);
    setIntroDone(true);
    if (pageIdleRef.current !== null) {
      window.clearTimeout(pageIdleRef.current);
      pageIdleRef.current = null;
    }
    if (slotIdleRef.current !== null) {
      window.clearTimeout(slotIdleRef.current);
      slotIdleRef.current = null;
    }
    if (!reduced) {
      if (count > 1) {
        pageIdleRef.current = window.setTimeout(() => {
          pageIdleRef.current = null;
          setPageAuto(true);
        }, IDLE_PAGE_MS);
      }
      if (hasAnySlots) {
        slotIdleRef.current = window.setTimeout(() => {
          slotIdleRef.current = null;
          setSlotAuto(true);
        }, IDLE_SLOT_MS);
      }
    }
  }, [count, hasAnySlots, reduced]);

  useLayoutEffect(() => {
    const clearIdle = () => {
      for (const timer of [pageIdleRef, slotIdleRef]) {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
    const sync = () => {
      const stop = motion.matches;
      clearIdle();
      if (stop) {
        pausedRef.current = true;
        setPhase("dial");
        setIntroDone(true);
        setPick(0);
        setPrevChoices({});
      }
      setReduced(stop);
      setPageAuto(!stop);
      setSlotAuto(!stop);
    };
    motion.addEventListener("change", sync);
    sync();
    return () => {
      motion.removeEventListener("change", sync);
      clearIdle();
    };
  }, [motion]);

  const change = useCallback((index: number) => {
    setPhase("dial");
    setStyle(index);
    setStage(album ? "movie" : "styles");
  }, [album]);

  const swap = useCallback((index: number, slot: number) => {
    const key = index + "-" + slot;
    const target = styles[index]?.slots?.[slot];
    const urls = target?.variantUrls;
    if (!target || !urls?.length) return;
    const seq = ++swapSeqRef.current;
    setChoices(prev => {
      const cur = prev[key] ?? 0;
      const nextIdx = (cur + 1) % urls.length;
      if (!reduced) setPrevChoices(p => ({ ...p, [key]: { idx: cur, seq } }));
      return { ...prev, [key]: nextIdx };
    });
    setStage(target.clock ? "clock" : "widgets");
  }, [styles, reduced]);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let inside = true;
    const update = () => setVisible(inside && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inside = entry.isIntersecting;
      update();
    });
    observer.observe(node);
    const resize = new ResizeObserver(() => {
      if (node.clientWidth) setAvailable(node.clientWidth);
    });
    resize.observe(node);
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      observer.disconnect();
      resize.disconnect();
    };
  }, []);

  useEffect(() => {
    onActiveChange?.({ paneIndex: 0, paneId: pane.id, stage });
  }, [onActiveChange, pane.id, stage]);

  // 相册视频选片 + 纯原视频裁剪条时间线
  useLayoutEffect(() => {
    if (!album || (introDone && !pick) || reduced) return;
    const sched = createPausableScheduler(pausedRef);
    setTrimRange([18, 79]);
    sched.schedule(() => setPhase(p => p === "start" ? "scroll" : p), 45);
    sched.schedule(() => setPhase(p => p === "scroll" ? "pick" : p), 1450);
    if (trimStripUrl) {
      sched.schedule(() => setPhase("trim"), 2170);
      sched.schedule(() => setTrimRange([26, 75]), 2570);
      sched.schedule(() => setTrimRange([18, 79]), 3120);
      sched.schedule(() => {
        setPhase("dial");
        setIntroDone(true);
      }, 3680);
    } else {
      sched.schedule(() => {
        setPhase("dial");
        setIntroDone(true);
      }, 2170);
    }
    return () => sched.clear();
  }, [album, pick, introDone, trimStripUrl, reduced]);

  // 当前居中卡片的持续错落组件/时钟切换引擎：
  // 手动翻到新表盘后只需 ~0.42s 卡片落稳即立刻开始错落切换，绝不傻等好几秒！
  useLayoutEffect(() => {
    if (!slotAuto || album || picking || trimming || isAmbient || reduced) return;
    const slots = styles[style]?.slots ?? [];
    if (slots.length === 0) return;

    const spatial = slots
      .map((s, idx) => ({ idx, score: s.y * 1.4 + s.x }))
      .sort((a, b) => a.score - b.score)
      .map(o => o.idx);
    const staggered: number[] = [];
    let lo = 0;
    let hi = spatial.length - 1;
    while (lo <= hi) {
      staggered.push(spatial[lo++]);
      if (lo <= hi) staggered.push(spatial[hi--]);
    }

    const gaps = [165, 250, 140, 290, 175, 230];
    let step = 0;
    let waitMs = slots.length >= 2 ? 420 : 720;
    let elapsed = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      if (!pausedRef.current) {
        elapsed += dt;
        if (elapsed >= waitMs) {
          elapsed = 0;
          if (slots.length >= 2) {
            const idx = staggered[step % staggered.length];
            swap(style, idx);
            step += 1;
            waitMs = step % staggered.length === 0 ? 520 : gaps[step % gaps.length];
          } else {
            swap(style, 0);
            waitMs = 1150;
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [slotAuto, album, picking, trimming, isAmbient, style, styles, swap, reduced]);

  // 多样式画廊自动翻页引擎：与上方组件切换解耦，用户手动滑页后安静等 4.5s 再自动翻下一页
  useLayoutEffect(() => {
    if (!pageAuto || count <= 1 || picking || trimming || isAmbient || reduced) return;
    if (album && !introDone) return;
    const curSlots = styles[style]?.slots ?? [];
    const stepMs = curSlots.length > 0 ? 3900 : Math.max(2300, tempo + 500);
    let elapsed = 0;
    let lastTs = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      if (!pausedRef.current) {
        elapsed += dt;
        if (elapsed >= stepMs) {
          elapsed = 0;
          setStyle(s => wrap(s + 1, count));
          setStage(album ? "movie" : "styles");
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [pageAuto, introDone, count, picking, trimming, isAmbient, tempo, album, style, styles, reduced]);

  const next = useCallback((dir: number) => {
    notePageInteraction();
    change(wrap(style + dir, count));
  }, [notePageInteraction, change, style, count]);

  const jumpTo = useCallback((idx: number) => {
    notePageInteraction();
    change(idx);
  }, [notePageInteraction, change]);

  const replayVideo = useCallback(() => {
    notePageInteraction();
    setStage("movie");
    setPhase(reduced ? "dial" : "start");
    if (!reduced) setPick(i => i + 1);
  }, [notePageInteraction, reduced]);

  const chipRef = useRef((_: string) => {});
  chipRef.current = action => {
    if (action === "movie") {
      replayVideo();
    } else if (action === "styles") {
      notePageInteraction();
      if (count > 1) change(wrap(style + 1, count));
    } else if (action === "ambient") {
      noteSlotInteraction();
      setStage(isAmbient ? (album ? "movie" : "styles") : "ambient");
    } else if ((action === "clock" || action === "widgets") && hasAnySlots) {
      noteSlotInteraction();
      const wantClock = action === "clock";
      const matches = (i: number) => styles[i]?.slots?.findIndex(s => !!s.clock === wantClock) ?? -1;
      const idx = matches(style) >= 0 ? style : styles.findIndex((_, i) => matches(i) >= 0);
      if (idx < 0) return;
      if (idx !== style) change(idx);
      setPhase("dial");
      const slots = styles[idx].slots ?? [];
      if (wantClock) {
        slots.forEach((s, i) => { if (s.clock) swap(idx, i); });
      } else {
        const firstWidget = slots.findIndex(s => !s.clock);
        if (firstWidget >= 0) swap(idx, firstWidget);
      }
    }
  };
  useEffect(() => {
    if (jumpRequest?.stage) chipRef.current(jumpRequest.stage);
  }, [jumpRequest]);

  const neighbours = thumbs.slice(1);
  const extra = manifest.collection?.wall;
  const wall = extra?.length === 4
    ? [neighbours[0] ?? thumbs[0], extra[0], neighbours[1] ?? thumbs[0], extra[1], neighbours[2] ?? thumbs[0], extra[2], extra[3]].filter(Boolean)
    : extra?.length
      ? extra
      : neighbours;
  const indices = count <= 1
    ? [0]
    : count === 2
      ? [0, 1]
      : count === 3
        ? [0, 1, 2]
        : Array.from(new Set([
            wrap(style - 2, count),
            wrap(style - 1, count),
            style,
            wrap(style + 1, count),
            wrap(style + 2, count),
          ])).sort((a, b) => a - b);

  // 记录每张卡上一次的位置，用于识别 3 张卡循环绕环时的 left <-> right 瞬移，防止横穿中央
  const prevPosRef = useRef<Record<number, string>>({});
  const nextPosMap: Record<number, string> = {};
  for (const idx of indices) {
    if (idx === style) nextPosMap[idx] = "center";
    else if (count === 2) nextPosMap[idx] = idx < style ? "left" : "right";
    else if (idx === wrap(style - 1, count)) nextPosMap[idx] = "left";
    else if (idx === wrap(style + 1, count)) nextPosMap[idx] = "right";
    else nextPosMap[idx] = idx === wrap(style - 2, count) ? "far-left" : "far-right";
  }
  const wrapJumpSet = new Set<number>();
  for (const idx of indices) {
    const oldP = prevPosRef.current[idx];
    const newP = nextPosMap[idx];
    if ((oldP === "left" && newP === "right") || (oldP === "right" && newP === "left")) {
      wrapJumpSet.add(idx);
    }
  }
  useEffect(() => {
    prevPosRef.current = nextPosMap;
  });

  return (
    <div ref={ref} className={`pf-sc-root pf-c ${paused ? "is-paused" : ""}`}
      onPointerDown={e => {
        suppress.current = false;
        gesture.current = {
          x: e.clientX,
          y: e.clientY,
          pointerId: e.pointerId,
          dragging: false,
          startTime: performance.now(),
        };
        hold(true);
      }}
      onPointerMove={e => {
        const g = gesture.current;
        if (!g || g.pointerId !== e.pointerId) return;
        if (count <= 1 || picking || trimming || isAmbient) return;
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        if (!g.dragging) {
          // 明确区分点按组件与左右滑动：水平移动 > 12px 且明显横滑才接管为拖拽
          if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
            g.dragging = true;
            suppress.current = true;
            notePageInteraction();
            try { ref.current?.setPointerCapture(e.pointerId); } catch {}
            trackRef.current?.classList.add("is-dragging");
          } else {
            return;
          }
        }
        const tr = trackRef.current;
        if (!tr) return;
        // 顶层卡片独立跟手滑动（柔和阻尼 + 轻微倾角），底下两张原地稳住仅微浮起
        const maxDrag = Math.max(92, width * 0.78);
        const clamped = Math.max(-maxDrag, Math.min(maxDrag, dx * 0.88));
        const progress = Math.min(1, Math.abs(clamped) / Math.max(56, width * 0.55));
        const rot = (clamped / maxDrag) * 5.2;
        const scale = 1 - progress * 0.055;
        const op = 1 - progress * 0.14;
        tr.style.setProperty("--card-x", `${clamped.toFixed(1)}px`);
        tr.style.setProperty("--card-rot", `${rot.toFixed(2)}deg`);
        tr.style.setProperty("--card-scale", scale.toFixed(3));
        tr.style.setProperty("--card-op", op.toFixed(3));
        if (clamped < 0) {
          // 向左滑：右边卡片准备浮起，左边稳在原地
          tr.style.setProperty("--lift-r", (0.75 + progress * 0.11).toFixed(3));
          tr.style.setProperty("--op-r", (0.42 + progress * 0.28).toFixed(3));
          tr.style.setProperty("--lift-l", "0.75");
          tr.style.setProperty("--op-l", "0.42");
        } else {
          // 向右滑：左边卡片准备浮起，右边稳在原地
          tr.style.setProperty("--lift-l", (0.75 + progress * 0.11).toFixed(3));
          tr.style.setProperty("--op-l", (0.42 + progress * 0.28).toFixed(3));
          tr.style.setProperty("--lift-r", "0.75");
          tr.style.setProperty("--op-r", "0.42");
        }
      }}
      onPointerCancel={() => {
        gesture.current = null;
        hold(false);
        clearDragVisual();
      }}
      onPointerUp={e => {
        hold(false);
        clearDragVisual();
        const g = gesture.current;
        gesture.current = null;
        if (!g || g.pointerId !== e.pointerId) return;
        if (g.dragging && count > 1) {
          const dx = e.clientX - g.x;
          const dt = Math.max(1, performance.now() - g.startTime);
          const fastFlick = Math.abs(dx) > 18 && dt < 220;
          const distThreshold = Math.max(30, width * 0.24);
          if (Math.abs(dx) > distThreshold || fastFlick) {
            suppress.current = true;
            next(dx < 0 ? 1 : -1);
          } else {
            notePageInteraction();
          }
        }
      }}
      onClickCapture={e => {
        if (suppress.current && e.detail) {
          suppress.current = false;
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      <div className="pf-c-stage" style={{ "--sc-w": width + "px", "--sc-h": height + "px",
        "--sc-off": offset + "px", "--radius": radius + "px",
        "--scale": previewImageScale(manifest.screen) } as React.CSSProperties}>
        {album && <AlbumWall key={pick} thumbs={wall} fallbackUrl={manifest.collection?.poster || card.imageUrl!}
          centerSlotH={68} preScroll={phase === "start"}
          away={!picking} showPlayBadges />}
        {album && <div key={`pick-${pick}`} className={`pf-c-selection pf-c-${phase}`} aria-hidden="true">
          <img alt="" src={manifest.collection?.poster || thumbs[0] || card.imageUrl} />
          <svg className="pf-sc-vid-play" width="10" height="10" viewBox="0 0 12 12">
            <path d="M2 1 11 6 2 11Z" fill="currentColor" />
          </svg>
          {phase === "pick" && <svg className="pf-sc-pick-ring" viewBox="0 0 56 68">
            <rect x="0" y="0" width="56" height="68" rx="10" stroke="currentColor" strokeWidth="2.5" fill="none" />
            <circle cx="51" cy="6" r="7" fill="currentColor" stroke="white" strokeWidth="1.2" />
            <path d="M48 6l2 2 4-4" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </svg>}
        </div>}
        <div ref={trackRef} className={`pf-c-track ${picking ? "is-picking" : ""}`}>
          {indices.map(index => {
            const item = styles[index];
            const center = index === style;
            const pos = nextPosMap[index] ?? "far-right";
            const side = pos === "left" || pos === "far-left" ? -1 : pos === "right" || pos === "far-right" ? 1 : 0;
            const hideSide = !center && trimming;
            const isWrapJump = wrapJumpSet.has(index);
            return <div key={index} data-pos={hideSide ? "far-right" : pos} aria-hidden={picking}
              className={`pf-sc-slide pf-c-item ${center && trimming ? "is-trim" : ""} ${isWrapJump ? "is-wrap-jump" : ""}`}>
              <DialPreviewFrame screen={manifest.screen} width={width} height={height}>
                <div className="pf-c-scaled">
                  <button type="button" className="pf-c-surface" disabled={picking || trimming}
                    aria-label={!center ? (side < 0 ? "上个样式" : "下个样式") : isAmbient ? "亮屏" : "当前表盘"}
                    onClick={() => {
                      if (center) {
                        if (isAmbient) { notePageInteraction(); change(style); }
                        return;
                      }
                      if (count > 1) next(side || (count === 2 && style === 1 ? -1 : 1));
                    }}>
                    {center && album && trimming && trimVideo ? (
                      <VideoSpriteCanvas key={`trim-${trimVideo.url}`}
                        sprite={trimVideo} posterUrl={manifest.collection?.poster || item.imageUrl!}
                        playing={visible && !reduced} pausedRef={pausedRef} />
                    ) : (
                      <>
                        <img alt="" className="pf-sc-layer" src={item.imageUrl} />
                        {center && album && (
                          <>
                            {item.sprite && <VideoSpriteCanvas key={item.sprite.url}
                              sprite={item.sprite} posterUrl={item.imageUrl!} playing={visible && !picking && !reduced} pausedRef={pausedRef} />}
                            <img alt="" className={`pf-sc-layer pf-c-plate ${picking || trimming ? "pf-c-away" : ""}`} src={item.plate} />
                          </>
                        )}
                      </>
                    )}
                  </button>
                  {!picking && !trimming && !(center && isAmbient) && item.slots?.map((slot, i) => {
                    const key = index + "-" + i;
                    const choice = choices[key] ?? 0;
                    const prev = prevChoices[key];
                    const showStaticBase = !slot.transparent && !album;
                    const showCurrent = !showStaticBase || choice !== 0;
                    const showPrev = !reduced && center && prev && prev.idx !== choice && (!showStaticBase || prev.idx !== 0);
                    if (!center) {
                      // 左右侧露卡片同样完整显示透明时钟/组件（如光感液态数字、OS27模块组件），不抢点击切页
                      if (!showCurrent || !slot.variantUrls?.[choice]) return null;
                      return (
                        <div key={key} aria-hidden="true"
                          className={`pf-c-control is-passive ${slot.clock ? "is-clock" : "is-widget"}`}
                          style={{ left: slot.x / w * 100 + "%", top: slot.y / h * 100 + "%",
                            width: slot.w / w * 100 + "%", height: slot.h / h * 100 + "%" }}>
                          <img src={slot.variantUrls[choice]} alt="" className="pf-c-control-img" />
                        </div>
                      );
                    }
                    return <button type="button" key={key}
                      className={`pf-c-control ${slot.clock ? "is-clock" : "is-widget"}`}
                      aria-label={slot.clock ? "切换时钟样式" : `切换组件 ${i + 1}`}
                      style={{ left: slot.x / w * 100 + "%", top: slot.y / h * 100 + "%",
                        width: slot.w / w * 100 + "%", height: slot.h / h * 100 + "%" }}
                      onClick={e => {
                        e.stopPropagation();
                        noteSlotInteraction();
                        swap(index, i);
                      }}>
                      {showPrev && slot.variantUrls?.[prev.idx] && (
                        <img key={`leave-${prev.seq}`} src={slot.variantUrls[prev.idx]} alt=""
                          className="pf-c-control-img is-leave" />
                      )}
                      {showCurrent && slot.variantUrls?.[choice] && (
                        <img key={`cur-${prev?.seq ?? 0}-${choice}`} src={slot.variantUrls[choice]} alt=""
                          className={`pf-c-control-img ${prev ? "is-enter" : ""}`} />
                      )}
                    </button>;
                  })}
                  {center && isAmbient && <img src={ambient} alt="" className="pf-sc-layer pf-c-night" />}
                </div>
              </DialPreviewFrame>
            </div>;
          })}
        </div>
        {album && trimStripUrl && (
          <div className={`pf-sc-trim ${trimming ? "is-show" : ""}`} aria-hidden="true">
            <div className="pf-sc-trim-track">
              <div className="pf-sc-trim-clip">
                <img src={trimStripUrl} alt="" className="pf-sc-trim-strip" decoding="async" />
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
        )}
      </div>
      <DotIndicator
        count={count}
        active={style}
        hidden={picking || trimming}
        onSelect={jumpTo}
      />
    </div>
  );
}
