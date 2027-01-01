import { CaretLeft, Watch, type Icon } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState } from "react";
import { spotlightLayout } from "./app/spotlightLayout";
import { PfButton, PfIconButton } from "./components/Button";
import { SheetLayer } from "./components/ModalSheet";
import "./SpotlightTour.css";

export interface SpotlightStep {
  id: string;
  selector: string;
  icon?: Icon;
  title: string;
  desc: string;
}

function measureTarget(el: HTMLElement, stage: HTMLElement) {
  const r = el.getBoundingClientRect();
  const { left, top, width, height } = stage.getBoundingClientRect();
  const tab = el.classList.contains("pf-tab-item");
  const pad = tab ? 2 : 5;
  const x = Math.max(2, r.left - left - pad);
  const y = Math.max(2, r.top - top - pad);
  const w = Math.max(0, Math.min(width - 2, r.right - left + pad) - x);
  const h = Math.max(0, Math.min(height - 2, r.bottom - top + pad) - y);
  // 底栏按钮继承悬浮胶囊的圆角，部分 WebView 读到的继承值为 0。
  const radius = tab ? h / 2 : (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) + pad;
  const { arrowSide, arrowOffset, ...card } = spotlightLayout(x, y, w, h, width, height);
  return {
    hole: { left: x, top: y, width: w, height: h, borderRadius: Math.min(radius, w / 2, h / 2) },
    arrowSide,
    card: { ...card, "--offset": `${arrowOffset}px`, "--bound": `${card.maxHeight / 2}px` },
  };
}

export default function SpotlightTour({ open, steps, onClose }: {
  open: boolean;
  steps: SpotlightStep[];
  onClose: () => void;
}) {
  const [activeSteps, setActiveSteps] = useState<SpotlightStep[]>([]);
  const [index, setIndex] = useState(0);
  const [layout, setLayout] = useState<ReturnType<typeof measureTarget> | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const visible = open ? steps.filter(step => {
      const r = document.querySelector(step.selector)?.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0;
    }) : [];
    setActiveSteps(visible);
    setIndex(0);
    setLayout(null);
    if (open && !visible.length) closeRef.current();
  }, [open, steps]);

  const step = activeSteps[index];
  useLayoutEffect(() => {
    const area = stage.current;
    if (!open || !step || !area) return;
    const el = document.querySelector<HTMLElement>(step.selector);
    if (!el) {
      closeRef.current();
      return;
    }

    const scroll = el.closest<HTMLElement>(".pf-main-scroll");
    const measure = () => setLayout(measureTarget(el, area));
    const reveal = () => {
      // 首页已给悬浮底栏留出滚动边距。回看时也要避开顶部固定栏。
      if (scroll) {
        const r = el.getBoundingClientRect();
        const bounds = area.getBoundingClientRect();
        const start = scroll.getBoundingClientRect().top + parseFloat(getComputedStyle(scroll).paddingTop);
        // 通栏卡片在矮横屏可能把上下都挤满，尽量给横排说明留两行正文和操作区。
        const top = Math.max(bounds.top + 6, Math.min(start, bounds.bottom - r.height - 110));
        const tight = Math.max(bounds.bottom - r.bottom, r.top - bounds.top) < 230;
        if (r.top < top || tight) scroll.scrollTop += r.top - top;
        else el.scrollIntoView({ block: "nearest" });
      }
      measure();
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(area);
    observer.observe(el);
    scroll?.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      scroll?.removeEventListener("scroll", measure);
    };
  }, [open, step]);

  // 首次进入和回到第一步（上一步按钮消失）时，将键盘焦点交给主操作。
  const ready = !!layout;
  useLayoutEffect(() => {
    if (ready && (index === 0 || document.activeElement === document.body)) {
      nextButton.current?.focus({ preventScroll: true });
    }
  }, [ready, index]);

  if (!open || !step) return null;
  const StepIcon = step.icon ?? Watch;
  const isLast = index === activeSteps.length - 1;
  const previous = () => setIndex(i => Math.max(0, i - 1));
  const next = () => isLast ? onClose() : setIndex(index + 1);

  return (
    <SheetLayer className="pf-spotlight fixed inset-0 z-[90]" label="首页导览" onEscape={onClose}>
      <div ref={stage} className="pf-tour-stage" onKeyDown={e => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        if (!e.repeat) e.key === "ArrowLeft" ? previous() : next();
      }}>
        {layout && <>
          <div aria-hidden="true" className="pf-tour-hole" style={layout.hole} />
          <div className="pf-tour-card" style={layout.card}
            data-compact={layout.card.maxHeight < 220 || undefined}
            data-strip={layout.card.width > 340 || undefined}
            data-narrow={layout.card.width < 240 || undefined}>
            <span aria-hidden="true" className="pf-tour-arrow" data-side={layout.arrowSide} />
            <div className="pf-tour-panel" aria-live="polite" aria-atomic="true">
              <div className="pf-tour-head">
                <span className="pf-tour-badge">
                  <StepIcon size={22} weight="duotone" aria-hidden="true" />
                </span>
                <span className="pf-fs-14 font-semibold tabular-nums text-[var(--pf-muted)]">
                  <span className="text-[var(--pf-primary)]">{index + 1}</span> / {activeSteps.length}
                </span>
              </div>
              <div className="pf-tour-copy text-center text-balance" key={step.id}>
                <h3 className="pf-fs-18 font-semibold leading-snug text-[var(--pf-ink)]">{step.title}</h3>
                <p className="pf-note">{step.desc}</p>
              </div>
            </div>
            <button type="button" onClick={onClose}
              className="pf-tour-skip min-h-11 min-w-11 pf-fs-14 font-medium text-[var(--pf-muted)] cursor-pointer active:opacity-60">
              跳过
            </button>
            <div className="pf-tour-actions">
              <div aria-hidden="true" className="pf-tour-progress">
                {activeSteps.map((s, i) => <span key={s.id} data-lit={i <= index || undefined} />)}
              </div>
              {index > 0 && (
                <PfIconButton aria-label="上一步" onClick={previous} className="bg-[var(--pf-bg-5)]">
                  <CaretLeft size={20} weight="bold" aria-hidden="true" />
                </PfIconButton>
              )}
              <PfButton ref={nextButton} className="pf-tour-next" onClick={next}>
                {isLast ? "开始使用" : "下一步"}
              </PfButton>
            </div>
          </div>
        </>}
      </div>
    </SheetLayer>
  );
}
