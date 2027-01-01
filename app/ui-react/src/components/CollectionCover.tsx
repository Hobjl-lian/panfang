import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMarketShowcase } from "./MarketShowcase";
import type { ShowcaseStyleItem } from "./MarketShowcase";
import { loadShowcaseImage } from "./showcaseAssets";

export const CoverPlaybackVisible = createContext(true);

// 滚动时立刻停播让路保帧率，停稳后视口内所有可见未播完的动态封面一起播放（全局解码仍由 showcaseAssets 限流）。
type Candidate = {
  node: HTMLElement;
  play: (active: boolean) => void;
};
const lists = new WeakMap<Element, ReturnType<typeof coordinate>>();

function coordinate(root: Element) {
  const cards = new Map<Element, Candidate>();
  const visible = new Set<Element>();
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let timer = 0;
  const current = new Set<Candidate>();

  const pauseAll = () => {
    if (!current.size) return;
    current.forEach(card => card.play(false));
    current.clear();
  };

  const settle = (immediatePause = false) => {
    clearTimeout(timer);
    if (document.hidden || reduce.matches) {
      pauseAll();
      return;
    }
    if (immediatePause) pauseAll();
    timer = window.setTimeout(() => {
      if (document.hidden || reduce.matches) {
        pauseAll();
        return;
      }
      const next = new Set<Candidate>();
      for (const el of visible) {
        const card = cards.get(el);
        if (!card) continue;
        next.add(card);
      }
      current.forEach(card => {
        if (!next.has(card)) card.play(false);
      });
      next.forEach(card => {
        if (!current.has(card)) card.play(true);
      });
      current.clear();
      next.forEach(card => current.add(card));
    }, 320);
  };

  // scroll 不冒泡。每个列表只在捕获阶段监听一次，横滑橱窗与纵向列表共用停播计时器。
  const onScroll = (event: Event) => {
    if (event.target === root || (event.target instanceof Element && event.target.hasAttribute("data-pf-hscroll"))) settle(true);
  };
  const onStateChange = () => settle(false);

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio >= 0.1) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    settle(false);
  }, { root, threshold: [0, 0.1] });
  root.addEventListener("scroll", onScroll, { passive: true, capture: true });
  document.addEventListener("visibilitychange", onStateChange);
  reduce.addEventListener("change", onStateChange);

  const register = (card: Candidate) => {
    cards.set(card.node, card);
    observer.observe(card.node);
    return () => {
      observer.unobserve(card.node);
      visible.delete(card.node);
      cards.delete(card.node);
      if (current.delete(card)) {
        settle(false);
      }
      if (!cards.size) {
        observer.disconnect();
        clearTimeout(timer);
        lists.delete(root);
        root.removeEventListener("scroll", onScroll, true);
        document.removeEventListener("visibilitychange", onStateChange);
        reduce.removeEventListener("change", onStateChange);
      }
    };
  };
  return { register };
}

export interface CoverProps {
  url: string;
  fallback: string;
  forceActive?: boolean;
  frozen?: boolean;
  loop?: boolean;
}

export function useCoverMotionAllowed(enabled: boolean) {
  const [allowed, setAllowed] = useState(false);
  useLayoutEffect(() => {
    if (!enabled) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setAllowed(!document.hidden && !reduce.matches);
    sync();
    document.addEventListener("visibilitychange", sync);
    reduce.addEventListener("change", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      reduce.removeEventListener("change", sync);
    };
  }, [enabled]);
  return enabled && allowed;
}

export function useCoverPlayback(ref: React.RefObject<HTMLElement | null>, url: string, forceActive?: boolean, frozen = false) {
  const visible = useContext(CoverPlaybackVisible);
  const [requested, request] = useState(false);
  const [active, setActive] = useState(false);
  const controlled = forceActive !== undefined;
  const explicitlyActive = useCoverMotionAllowed(forceActive === true && !frozen);

  useLayoutEffect(() => {
    if (controlled) return;
    const node = ref.current;
    const root = node?.closest('[data-rb-tab="1"]');
    if (!visible) {
      setActive(false);
      return;
    }
    if (!root || !node || !window.IntersectionObserver) return;
    const coordinator = lists.get(root) ?? coordinate(root);
    lists.set(root, coordinator);
    const candidate: Candidate = {
      node,
      play: value => {
        if (value) request(true);
        setActive(value);
      },
    };
    return coordinator.register(candidate);
  }, [controlled, ref, visible]);

  return {
    active: controlled ? explicitlyActive : visible && active,
    manifest: useMarketShowcase((controlled ? explicitlyActive : requested) ? url : null),
  };
}

export function advanceCoverTime(elapsed: number, delta: number, loop: boolean) {
  const next = elapsed + Math.max(0, Math.min(100, delta));
  return loop ? next % 6000 : Math.min(6000, next);
}

export function coverFade(t: number) {
  return Math.min(1, t / 220, (6000 - t) / 300);
}

async function prepare(styles: ShowcaseStyleItem[], signal?: AbortSignal) {
  const load = (imgUrl: string) => loadShowcaseImage(imgUrl, "normal", signal);
  const first = styles[0];
  const shots = first.sprite ? [first.imageUrl!] : styles.slice(0, 4).map(s => s.imageUrl!);
  const images = await Promise.all(shots.map(load));
  const movie = first.sprite;
  const sheet = movie && await load(movie.url);
  // Cover samples are flattened. For transparent slots (e.g. Light Liquid), load each style's own clock overlay.
  const plate = movie && first.plate && await load(first.plate);
  const slots = movie ? first.slots ?? [] : [];
  const icons = await Promise.all(slots.map(s => load(s.variantUrls![0])));
  const perStyleOverlays = movie
    ? []
    : await Promise.all(
        styles.slice(0, 4).map(async st => {
          const tSlots = (st.slots ?? []).filter(s => s.transparent && s.variantUrls?.[0]);
          const imgs = await Promise.all(tSlots.map(s => load(s.variantUrls![0])));
          return tSlots.map((slot, idx) => ({ slot, img: imgs[idx] }));
        }),
      );
  return { images, movie, sheet, plate, slots, icons, perStyleOverlays };
}

export default React.memo(function CollectionCover({ url, fallback, forceActive, frozen, loop = forceActive === undefined }: CoverProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const controlled = forceActive !== undefined;
  const { active, manifest } = useCoverPlayback(ref, url, forceActive, frozen);
  const elapsed = useRef(0);
  const [assets, setAssets] = useState<Awaited<ReturnType<typeof prepare>>>();
  const [failed, setFailed] = useState(false);
  const poster = new URL("cover.webp", url);
  poster.search = new URL(url).search;
  useEffect(() => {
    const pane = manifest?.panes[0];
    if (!active || assets || pane?.kind !== "gallery" || !manifest?.collection) return;
    let live = true;
    const ctrl = new AbortController();
    prepare(pane.styles, ctrl.signal).then(data => { if (live) setAssets(data); }).catch(() => {});
    return () => {
      live = false;
      ctrl.abort();
    };
  }, [active, assets, manifest]);

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (forceActive === false && canvas) {
      elapsed.current = 0;
      canvas.style.opacity = "0";
    }
    if (!active || !assets || !canvas || !manifest || elapsed.current >= 6000) return;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;
    const { images, movie, sheet, plate, slots, icons, perStyleOverlays } = assets;
    const [w, h] = manifest.screen;
    // 以表盘原生分辨率绘制动态封面，避免 212×520 等窄屏被压到 106×260 导致高分屏发糊
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    let last = performance.now(), id = 0;
    const draw = (now: number) => {
      if (now - last >= 40 || !id) {
        const t = elapsed.current = advanceCoverTime(elapsed.current, now - last, loop);
        last = now;
        ctx.globalAlpha = 1;
        if (movie && sheet && plate && t < 5600) {
          const { frameW, frameH, cols, total, frameMs } = movie;
          const n = Math.floor(t / (frameMs ?? 90));
          const end = total - 1;
          const frame = movie.pingPong ? end - Math.abs(n % (2 * end) - end) : n % total;
          ctx.drawImage(sheet, frame % cols * frameW, Math.floor(frame / cols) * frameH, frameW, frameH, 0, 0, w, h);
          ctx.drawImage(plate, 0, 0, w, h);
          slots.forEach((slot, i) => ctx.drawImage(icons[i], slot.x, slot.y, slot.w, slot.h));
          const progress = Math.min(1, t / 320, (5600 - t) / 400);
          ctx.globalAlpha = 1 - progress;
          ctx.drawImage(images[0], 0, 0, w, h);
        } else {
          const step = 5500 / images.length;
          const k = t >= 5500 ? images.length : Math.floor(t / step);
          const i = k % images.length;
          ctx.drawImage(images[i], 0, 0, w, h);
          perStyleOverlays[i]?.forEach(({ slot, img }) => ctx.drawImage(img, slot.x, slot.y, slot.w, slot.h));
          const ratio = Math.max(0, (t - (k + 1) * step + 340) / 340);
          if (ratio > 0 && k < images.length - 1 + Number(!movie)) {
            const ni = (i + 1) % images.length;
            ctx.globalAlpha = Math.min(1, ratio);
            ctx.drawImage(images[ni], 0, 0, w, h);
            perStyleOverlays[ni]?.forEach(({ slot, img }) => ctx.drawImage(img, slot.x, slot.y, slot.w, slot.h));
          }
        }
        canvas.style.opacity = controlled ? String(coverFade(t)) : "1";
      }
      if (elapsed.current < 6000) id = requestAnimationFrame(draw);
    };
    draw(last);
    return () => cancelAnimationFrame(id);
  }, [active, assets, manifest, controlled, forceActive, loop]);
  return <>
    <img src={failed ? fallback : poster.href} onError={() => setFailed(true)}
      alt="" className="w-full h-full block object-cover" loading="lazy" decoding="async" />
    <canvas ref={ref} aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none" style={{ opacity: 0 }} />
  </>;
});
