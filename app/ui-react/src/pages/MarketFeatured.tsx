import { MarketSkeleton } from "./MarketSkeleton";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { bannerIndex, bannerLoopSlot, bannerTarget } from "../app/bannerRail";
import { useAppCtx } from "../app/AppContext";
import { assetUrl, categories, featuredShelfEntries, groups, type Section } from "../app/marketDiscovery";
import type { FeaturedBanner } from "../tauri";
import { EmptyState, LoadError } from "../components/PageElements";
import { scrollBehavior } from "../hooks/usePageMotion";
import { FeaturedAppCard, MarketFaceCard } from "./MarketCards";
import type { Browse, Catalogue } from "./MarketBrowser";

function BannerRail({
  entries,
  visible,
  onOpen,
}: {
  entries: FeaturedBanner[];
  visible: boolean;
  onOpen: (e: React.MouseEvent, b: FeaturedBanner) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; start: number; index: number; moved?: boolean } | null>(null);
  const [index, select] = useState(0);
  const dots = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const track = dots.current;
    const active = track?.children[index] as HTMLElement | undefined;
    if (track && active) track.scrollLeft = active.offsetLeft + (active.offsetWidth - track.clientWidth) / 2;
  }, [index, entries.length]);
  const [onScreen, setOnScreen] = useState(false);
  const [held, hold] = useState(false);
  const total = entries.length;
  const touch = useRef<{ x: number; slot: number } | null>(null);
  const current = useRef(0);
  const swipeTarget = useRef<number | undefined>(undefined);
  const resetEdge = (interrupted = false) => {
    const el = rail.current;
    if (!el || touch.current || drag.current?.moved) return;
    const slot = bannerLoopSlot(el.scrollLeft, el.clientWidth, total, interrupted, swipeTarget.current);
    if (slot === undefined) return;
    swipeTarget.current = undefined;
    current.current = slot - 1;
    select(current.current);
    el.scrollLeft = slot * el.clientWidth;
  };
  const move = (next: number, keyboard = false) => {
    const el = rail.current;
    if (!el || !el.clientWidth) return;
    const slot = bannerTarget(current.current, next, total);
    const target = bannerIndex(slot, total);
    const behavior = keyboard ? "auto" : scrollBehavior();
    swipeTarget.current = behavior === "auto" ? undefined : slot;
    if (behavior === "auto") {
      // 直接去原图，避免在关闭动态效果时多滚一次。
      current.current = target;
      select(target);
      el.scrollLeft = (target + 1) * el.clientWidth;
    } else {
      el.scrollTo({ left: slot * el.clientWidth, behavior });
    }
    if (keyboard) (el.children[target + 1] as HTMLElement).focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const el = rail.current;
    if (!el || total < 2) return;
    let timer: number | undefined;
    let width = 0;
    function align() {
      if (!el?.clientWidth || el.clientWidth === width) return;
      width = el.clientWidth;
      el.scrollLeft = (current.current + 1) * width;
    }
    function settle(idle = false) {
      if (!el?.clientWidth || touch.current || drag.current?.moved) return;
      const slot = Math.round(el.scrollLeft / el.clientWidth);
      if (Math.abs(el.scrollLeft - slot * el.clientWidth) > 1) {
        // 部分 WebView 松手后没有继续吸附，等惯性滚动停止再补齐。
        if (idle) {
          el.scrollTo({ left: (swipeTarget.current ?? slot) * el.clientWidth, behavior: scrollBehavior() });
          swipeTarget.current = undefined;
        }
      } else {
        // 鼠标松开时，浏览器可能先报告原位吸附结束，下一帧才开始翻页。
        if (idle || swipeTarget.current === slot) swipeTarget.current = undefined;
        resetEdge();
      }
    }
    const onScrollEnd = () => settle();
    function schedule() {
      clearTimeout(timer);
      timer = window.setTimeout(() => settle(true), 140);
    }
    function sync() {
      if (!el?.clientWidth) return;
      // 有些 WebView 在方向键定位后仍会送达上一手势的最后一帧。
      const focused = document.activeElement;
      if (focused?.parentElement === el) {
        const left = (current.current + 1) * el.clientWidth;
        if (el.scrollLeft !== left) el.scrollLeft = left;
        return;
      }
      const slot = Math.round(el.scrollLeft / el.clientWidth);
      current.current = bannerIndex(slot, total);
      select(current.current);
      resetEdge();
      // 兼容不支持 scrollend 的 WebView。
      schedule();
    }
    function start(e: TouchEvent) {
      resetEdge(true);
      swipeTarget.current = undefined;
      touch.current = { x: e.touches[0].clientX, slot: current.current + 1 };
      hold(true);
    }
    function release(e: TouchEvent) {
      if (e.touches.length) return;
      const from = touch.current;
      touch.current = null;
      hold(false);
      if (from && e.type === "touchend" && el?.clientWidth) {
        const dx = from.x - e.changedTouches[0].clientX;
        if (Math.abs(dx) > el.clientWidth * 0.4) swipeTarget.current = from.slot + Math.sign(dx);
      }
      resetEdge();
      schedule();
    }
    align();
    const resize = new ResizeObserver(align);
    resize.observe(el);
    el.addEventListener("scroll", sync);
    el.addEventListener("scrollend", onScrollEnd);
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchend", release);
    el.addEventListener("touchcancel", release);
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      el.removeEventListener("scroll", sync);
      el.removeEventListener("scrollend", onScrollEnd);
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchend", release);
      el.removeEventListener("touchcancel", release);
    };
  }, [total]);
  useEffect(() => {
    const el = rail.current;
    if (!el || total < 2) return;
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.intersectionRatio > 0.6), {
      threshold: [0, 0.6, 1],
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [total]);
  useEffect(() => {
    if (total < 2 || held || !visible || !onScreen || scrollBehavior() === "auto") return;
    const timer = window.setInterval(() => {
      if (!document.hidden && scrollBehavior() === "smooth" && !rail.current?.parentElement?.contains(document.activeElement))
        move(current.current + 1);
    }, 6500);
    return () => clearInterval(timer);
  }, [index, held, visible, onScreen, total]);
  const poster = (b: FeaturedBanner, i: number, clone = false) => (
    <button
      className="market-poster pf-press-card"
      key={(clone ? "clone-" : "real-") + b.id}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        if (e.detail) e.currentTarget.blur();
        onOpen(e, b);
      }}
      aria-label={b.title || "精选推荐"}
      aria-hidden={clone || index !== i}
      tabIndex={!clone && index === i ? 0 : -1}
    >
      <img draggable={false} src={assetUrl(b.imageUrl)} alt="" />
      {b.imageMode === "layered" && (
        <span>
          <b>{b.title}</b>
          {b.subtitle}
        </span>
      )}
    </button>
  );
  if (total < 2) return total ? poster(entries[0], 0) : null;
  return (
    <div className="market-rail" role="region" aria-label="精选横幅"
      onPointerDownCapture={(e) => {
        // 切回触摸或鼠标时恢复原生滚动，并解除键盘焦点对自动轮播的暂停。
        const active = document.activeElement;
        if (active instanceof HTMLElement && e.currentTarget.contains(active)) active.blur();
        resetEdge(true);
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        resetEdge(true);
        move(current.current + (e.key === "ArrowLeft" ? -1 : 1), true);
      }}
    >
      <div
        className="banner-track no-scrollbar"
        ref={rail}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" || e.button !== 0) return;
          hold(true);
          drag.current = { x: e.clientX, start: e.currentTarget.scrollLeft, index: current.current };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !e.buttons) return;
          const dx = d.x - e.clientX;
          if (d.moved || Math.abs(dx) > 6) {
            d.moved = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            e.currentTarget.classList.add("dragging");
            e.currentTarget.scrollLeft = d.start + dx;
          }
        }}
        onPointerCancel={(e) => {
          if (e.pointerType !== "mouse") return;
          hold(false);
          drag.current = null;
          rail.current?.classList.remove("dragging");
        }}
        onPointerLeave={() => {
          if (drag.current && !drag.current.moved) {
            drag.current = null;
            hold(false);
          }
        }}
        onPointerUp={(e) => {
          if (e.pointerType !== "mouse") return;
          hold(false);
          const d = drag.current;
          drag.current = null;
          if (!d?.moved) return;
          e.currentTarget.classList.remove("dragging");
          const dx = d.x - e.clientX;
          move(d.index + (Math.abs(dx) > 28 ? Math.sign(dx) : 0));
        }}
      >
        {poster(entries[total - 1], total - 1, true)}
        {entries.map((b, i) => poster(b, i))}
        {poster(entries[0], 0, true)}
      </div>
      <div ref={dots} className="promo-index no-scrollbar">
        {entries.map((b, i) => (
          <button
            key={b.id}
            aria-label={"第" + (i + 1) + "张横幅"}
            aria-pressed={index === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              if (e.detail) e.currentTarget.blur();
              resetEdge(true);
              move(i);
            }}
          >
            <span />
          </button>
        ))}
      </div>
    </div>
  );
}

const legacyShelves = [
  ["watchface", "dynamic", "动态互动"],
  ["app", "tool", "实用应用"],
  ["watchface", "minimal_digit", "简约数字"],
  ["app", "game", "游戏娱乐"],
  ["watchface", "business_dial", "商务指针"],
  ["app", "study", "学习教育"],
] as const;

export function Featured({ data, browse, visible }: { data: Catalogue; browse: Browse; visible: boolean }) {
  const ctx = useAppCtx();
  const vendor = ctx.deviceVendor();
  const banners: FeaturedBanner[] = ctx.marketHome?.banners ?? ctx.marketBanners;
  const entries = banners.filter(
    (b) =>
      (!b.vendor || b.vendor === "all" || b.vendor === vendor) &&
      !(vendor === "vivo" && b.targetType?.startsWith("workbench_")),
  );
  function open(e: React.MouseEvent, b: FeaturedBanner) {
    if (ctx.deviceVendor() === "vivo" && b.targetType?.startsWith("workbench_")) return;
    const target = b.targetId?.trim() || "";
    const [prefix, code] = target.split(/[:/]/);
    const sections = Object.keys(groups) as Section[];
    const channel =
      prefix === "extension"
        ? "ext_theme"
        : sections.find((c) => c === prefix || groups[c].some((g) => g === prefix));
    switch (b.targetType) {
      case "workbench_video":
        return ctx.openVideoFlow();
      case "workbench_depth":
        return ctx.openDepthFlow();
      case "workbench_album":
        return ctx.openPhotoHome();
      case "ranking":
        return ctx.openMarketPage({ kind: "ranking", title: "排行榜", channel: channel ?? "watchface" });
      case "market_face": {
        const item = [...data.watchface, ...data.app, ...data.ext_theme].find(
          (x) => x.id === target || x.paidProductId === target || x.variantId === target,
        );
        if (item) return ctx.openMarketFace(item);
        break;
      }
      case "market_quick":
      case "market_category": {
        const kind = b.targetType === "market_category" ? "category" : "quick";
        if (target === "recent") return browse("watchface", "recent", kind);
        if (code === "recent" && (channel === "watchface" || channel === "app"))
          return browse(channel, code, kind);
        for (const section of channel ? [channel] : sections) {
          const cat = categories(section, ctx.marketHome).find(
            (c) => c.code === (code || target) || c.label === (code || target),
          );
          if (cat) return browse(section, cat.code, kind);
        }
        break;
      }
      default:
        return ctx.openMarketBanner(e, b);
    }
    ctx.showToast("当前设备暂无适配作品", "info");
  }
  const shelves = data.homeLoading && !data.home ? [] : data.home?.shelves ??
    legacyShelves.map(([section, code, title]) => ({ section, code, title, ids: data.home?.featured?.[code] }));
  const worksByShelf = new Map<(typeof shelves)[number], Catalogue["watchface"]>();
  for (const channel of ["watchface", "app"] as const) {
    const group = shelves.filter(entry => entry.section === channel);
    const works = featuredShelfEntries(data[channel], group);
    group.forEach((entry, i) => worksByShelf.set(entry, works[i]));
  }
  const sections = shelves.map(entry => {
    const { section, code, title } = entry;
    const works = worksByShelf.get(entry);
    if (!works?.length) return null;
    return (
      <section key={`${section}:${code}`}>
        <div className="heading">
          <h2>{title}</h2>
          <button className="pf-press" onClick={() => browse(section, code, "quick", title)}>
            更多
            <CaretRight size={14} />
          </button>
        </div>
        <div className="market-shelf no-scrollbar" data-pf-hscroll="" role="group" aria-label={title}>
          {works.map((face, faceIndex) => section === "watchface" ? (
            <MarketFaceCard featured key={face.id} onOpenFace={ctx.openMarketFace} face={face} faceIndex={faceIndex} />
          ) : (
            <FeaturedAppCard key={face.id} onOpenFace={ctx.openMarketFace} face={face} />
          ))}
        </div>
      </section>
    );
  });
  return (
    <div className="market-featured pf-state-layout">
      <BannerRail key={entries.map((b) => b.id).join(",")} entries={entries} visible={visible} onOpen={open} />
      {sections}
      {ctx.marketError && <LoadError message={ctx.marketError} onRetry={() => void ctx.loadMarket()} />}
      {ctx.marketAppsError && <LoadError message={ctx.marketAppsError} onRetry={() => void ctx.loadMarketApps()} />}
      {!sections.some(Boolean) &&
        !ctx.marketError &&
        !ctx.marketAppsError &&
        (data.homeLoading || ctx.marketLoading || ctx.marketAppsLoading || ctx.facePager.more || ctx.appPager.more ? (
          <MarketSkeleton featured />
        ) : (
          <EmptyState title="暂无精选作品" note="可以在表盘和应用频道浏览全部作品" />
        ))}
    </div>
  );
}
