import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import { previewCornerRadius } from "../DialPreviewFrame";
import type { MarketGalleryItem } from "../tauri";
import { SheetLayer } from "./ModalSheet";

const HEIGHT = 180;
const SCREEN_SIZES = new Set(["212x520", "192x490", "336x480", "432x514", "390x450", "320x385", "410x502", "280x456"]);

type Point = { x: number; y: number };
type View = Point & { scale: number };
const RESET: View = { x: 0, y: 0, scale: 1 };
const clamp = (n: number, max: number) => Math.max(-max, Math.min(n, max));

function gesture(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!b) return { ...a, distance: 0 };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}

function Lightbox({ items, name, initial, closing, onClose, onExited }: {
  items: MarketGalleryItem[];
  name: string;
  initial: number;
  closing: boolean;
  onExited: () => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(initial);
  const [view, setView] = useState(RESET);
  const [drag, setDrag] = useState<Point>({ x: 0, y: 0 });
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = frame.current!;
    if (!closing) {
      void el.offsetWidth;
      el.setAttribute("data-shown", "");
      return;
    }
    el.removeAttribute("data-shown");
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches || document.hidden) {
      onExited();
      return;
    }
    media.addListener(onExited);
    const timer = window.setTimeout(onExited, 320);
    return () => {
      window.clearTimeout(timer);
      media.removeListener(onExited);
    };
  }, [closing, onExited]);
  const surface = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = surface.current!;
    const resize = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const image = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const start = useRef<{ at: ReturnType<typeof gesture>; view: View; pinching: boolean } | null>(null);
  const reset = () => {
    pointers.current.clear();
    start.current = null;
    setView(RESET);
    setDrag({ x: 0, y: 0 });
  };
  // 退出途中再点缩略图，取消原清理并按新选择复位。
  useLayoutEffect(() => {
    if (!closing) {
      reset();
      setIndex(initial);
    }
  }, [closing, initial]);
  const turn = (delta: number) => {
    reset();
    setIndex(n => Math.max(0, Math.min(items.length - 1, n + delta)));
  };
  useEffect(() => {
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, []);

  // 以双指中心为缩放锚点，第二指离开后只允许平移，不把动作误判成翻页或关闭。
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    start.current = { at: gesture(pointers.current), view, pinching: pointers.current.size === 2 };
    setDrag({ x: 0, y: 0 });
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const base = start.current;
    if (!base || !pointers.current.has(event.pointerId) || !image.current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const at = gesture(pointers.current);
    const dx = at.x - base.at.x;
    const dy = at.y - base.at.y;
    if (base.view.scale === 1 && !base.pinching) {
      setDrag(Math.abs(dx) >= Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: Math.max(0, dy) });
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = base.at.distance ? Math.max(1, Math.min(5, base.view.scale * at.distance / base.at.distance)) : base.view.scale;
    const ratio = scale / base.view.scale;
    const translate = (center: number, before: number, old: number, now: number, size: number, max: number) =>
      clamp(now - center - (before - center - old) * ratio, Math.max(0, (size * scale - max) / 2));
    setView({
      scale,
      x: translate(rect.left + rect.width / 2, base.at.x, base.view.x, at.x, image.current.offsetWidth, rect.width),
      y: translate(rect.top + rect.height / 2, base.at.y, base.view.y, at.y, image.current.offsetHeight, rect.height),
    });
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    if (pointers.current.size) {
      start.current = { at: gesture(pointers.current), view, pinching: true };
      return;
    }
    const swipe = start.current && !start.current.pinching && view.scale === 1 ? start.current.at : null;
    start.current = null;
    setDrag({ x: 0, y: 0 });
    if (!swipe || event.type === "pointercancel") return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    if (Math.abs(dx) > 44 && Math.abs(dx) >= Math.abs(dy)) turn(dx > 0 ? -1 : 1);
    else if (dy > 88) onClose();
    else if (Math.hypot(dx, dy) < 8 && image.current) {
      const rect = image.current.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }
  };

  return createPortal(
    <SheetLayer className="fixed inset-0 z-[135] select-none" exiting={closing} label={name + " 预览图"} onEscape={onClose}>
      <div ref={frame} className="pf-gallery flex h-full flex-col bg-black/95 text-white pf-safe-sides" data-no-rb="1"
        onTransitionEnd={event => {
          if (closing && event.target === event.currentTarget && event.propertyName === "opacity") onExited();
        }}
        onKeyDown={e => {
          if (e.key === "ArrowLeft") turn(-1);
          if (e.key === "ArrowRight") turn(1);
        }}>
        <div className="flex items-center justify-between px-4 shrink-0" style={{ paddingTop: "max(12px, var(--pf-safe-top))" }}>
          <span className="size-11" />
          <span aria-live="polite" className="pf-fs-14 tabular-nums">{index + 1} / {items.length}</span>
          <button type="button" className="grid size-11 place-items-center" aria-label="关闭预览" onClick={onClose}><X size={22} /></button>
        </div>
        <div ref={surface} className="flex-1 min-h-0 overflow-hidden touch-none"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onDoubleClick={() => setView(view.scale > 1 ? RESET : { ...RESET, scale: 2 })}>
          <div className="flex h-full pointer-events-none motion-safe:transition-transform motion-safe:duration-200"
            style={{ transform: "translate3d(calc(" + (-index * 100) + "% + " + drag.x + "px), " + drag.y + "px, 0)",
              transitionDuration: drag.x || drag.y ? "0ms" : undefined }}>
            {items.map((item, i) => (
              <div key={item.url} aria-hidden={i !== index} className="w-full h-full shrink-0 flex items-center justify-center overflow-hidden">
                {Math.abs(i - index) <= 1 && <img ref={i === index ? image : undefined}
                  src={item.url} alt={name + " 预览图 " + (i + 1)} draggable={false}
                  className="block object-contain max-w-full max-h-full"
                  style={{ width: Math.min(size.w, size.h * item.w / item.h), height: Math.min(size.h, size.w * item.h / item.w),
                    transform: i === index ? "translate3d(" + view.x + "px," + view.y + "px,0) scale(" + view.scale + ")" : undefined }} />}
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-center gap-5 shrink-0" style={{ paddingBottom: "calc(12px + var(--pf-bottom-inset))" }}>
          <button type="button" className="grid size-11 place-items-center disabled:opacity-25" aria-label="上一张" disabled={!index} onClick={() => turn(-1)}><CaretLeft size={20}/></button>
          <button type="button" className="grid size-11 place-items-center disabled:opacity-25" aria-label="下一张" disabled={index === items.length - 1} onClick={() => turn(1)}><CaretRight size={20}/></button>
        </div>
      </div>
    </SheetLayer>, document.body);
}

export function ResourceGallery({ items, name, spacing = "mt-4" }: {
  items?: MarketGalleryItem[] | null;
  name: string;
  spacing?: string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [closing, setClosing] = useState(false);
  const dismiss = useCallback(() => setClosing(true), []);
  const exited = useCallback(() => setSelected(null), []);
  const valid = (items ?? []).filter(item => item?.url && item.w > 0 && item.h > 0 && !failed.includes(item.url));
  if (valid.length < 3) return null;
  const initial = valid.findIndex(item => item.url === selected);
  return <>
    <div data-rb="x" data-rb-soft="1" role="group" aria-label="资源画廊"
      className={spacing + " -mx-[var(--pf-gutter)] flex items-center gap-2.5 overflow-x-auto no-scrollbar pf-gutter snap-x snap-proximity"}
      style={{ scrollPaddingInline: "var(--pf-gutter)", overscrollBehaviorX: "contain" }}>
      {valid.map((item, i) => {
        const width = HEIGHT * item.w / item.h;
        const screen = SCREEN_SIZES.has(item.w + "x" + item.h);
        return <button type="button" key={item.url} aria-label={"查看 " + name + " 第 " + (i + 1) + " 张预览图"}
          className="first:ml-auto last:mr-auto shrink-0 snap-start overflow-hidden bg-[var(--pf-bg-5)] pf-press"
          onClick={() => { setClosing(false); setSelected(item.url); }}
          style={{ width, height: HEIGHT, maxWidth: "85vw", maxHeight: (85 * item.h / item.w) + "vw",
            borderRadius: screen ? previewCornerRadius([item.w, item.h], width) : 14 }}>
          <img className="w-full h-full block object-contain" alt="" draggable={false} decoding="async" loading="lazy"
            src={item.thumb_url || item.url} onError={e => {
              if (item.thumb_url && e.currentTarget.getAttribute("src") !== item.url) e.currentTarget.src = item.url;
              else setFailed(prev => [...prev, item.url]);
            }} />
        </button>;
      })}
    </div>
    {initial >= 0 && <Lightbox key={valid.map(item => item.url).join("\n")} name={name} items={valid}
      initial={initial} closing={closing} onClose={dismiss} onExited={exited} />}
  </>;
}
