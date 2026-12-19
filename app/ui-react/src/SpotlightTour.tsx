import { SheetLayer } from "./components/ModalSheet";
import { PfButton } from "./components/Button";
import { useEffect, useRef, useState, type CSSProperties } from "react";

export interface SpotlightStep {
  id: string;
  selector: string;
  title: string;
  desc: string;
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** 镂空相对目标外扩的留白（收窄到 5px：贴着元素走，不再糊一圈大光晕） */
const HOLE_PAD = 5;
/** 气泡与镂空之间的间距 */
const CARD_GAP = 14;
/** 气泡高度估算，只用于决定放上方还是下方、以及夹取位置 */
const CARD_EST_H = 198;
/** 气泡离视口边缘的最小距离 */
const VIEW_EDGE = 20;
/** 遮罩阴影的扩散半径（覆盖整屏即可，不用 9999 那么夸张） */
const DIM_SPREAD = 2200;

/**
 * 聚光灯全屏引导（默认 3 步核心闭环）。
 *
 * 打开时只保留当前 DOM 里真实可见的步骤；目标会先滚进视野，再按 180ms 后的
 * 最终位置挖镂空，滚动 / 缩放期间用捕获阶段的 scroll + resize 持续校正。
 * 镂空只负责高亮，不接收点击：前进退出都交给提示卡片，避免用户以为能直接点进去。
 *
 * 镂空、描边、遮罩共用**同一个圆角矩形**：遮罩由这个元素的超大 box-shadow 画出来，
 * 圆角只按元素自身的 computed radius 取一次，因此不会出现「洞一个圆角、高光另一个圆角」。
 */
export default function SpotlightTour(props: {
  open: boolean;
  steps: SpotlightStep[];
  onClose: () => void;
}) {
  const { open, steps, onClose } = props;
  const [activeSteps, setActiveSteps] = useState<SpotlightStep[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [radius, setRadius] = useState(20);
  /** 气泡实际高度：文案行数随机型/字号变化，量出来再夹位置才不会被屏幕切掉 */
  const [cardH, setCardH] = useState(CARD_EST_H);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // 打开时扫描步骤：只留下当前 DOM 中可见的目标，一个都没有就直接关掉
  useEffect(() => {
    if (!open) {
      setActiveSteps([]);
      setIndex(0);
      setRect(null);
      return;
    }
    const visible: SpotlightStep[] = [];
    for (const s of steps) {
      const el = document.querySelector(s.selector) as HTMLElement | null;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) visible.push(s);
    }
    setActiveSteps(visible);
    setIndex(0);
    setRect(null);
    if (visible.length === 0) {
      const t = window.setTimeout(() => closeRef.current(), 0);
      return () => window.clearTimeout(t);
    }
  }, [open, steps]);

  // 当前步：滚进视野 → 测量最终位置；滚动 / 窗口变化时持续校正
  useEffect(() => {
    if (!open || activeSteps.length === 0) return;
    const step = activeSteps[index];
    if (!step) return;
    const el = document.querySelector(step.selector) as HTMLElement | null;
    if (!el) return;

    try {
      el.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
    } catch {
      el.scrollIntoView();
    }

    let raf = 0;
    let timer = 0;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      const cs = window.getComputedStyle(el);
      // 四个角取最大值：卡片只要有一个角是圆的，镂空就跟着圆
      const corners = [
        cs.borderTopLeftRadius,
        cs.borderTopRightRadius,
        cs.borderBottomRightRadius,
        cs.borderBottomLeftRadius
      ]
        .map(v => parseFloat(v))
        .filter(v => Number.isFinite(v));
      const raw = corners.length ? Math.max(...corners) : 0;
      setRadius(raw);
    };
    // 先同步量一次，等平滑滚动稳定后再补两次（rAF + 180ms）
    measure();
    raf = window.requestAnimationFrame(measure);
    timer = window.setTimeout(measure, 180);

    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, activeSteps, index]);

  // 气泡渲染后量一次真实高度（文案行数会变），用于上下翻转和贴边夹取
  useEffect(() => {
    if (!open) return;
    const el = cardRef.current;
    if (!el) return;
    const h = el.offsetHeight;
    if (h > 0 && Math.abs(h - cardH) > 1) setCardH(h);
  }, [open, index, activeSteps, rect, cardH]);

  if (!open || activeSteps.length === 0 || !rect) return null;

  const step = activeSteps[index];
  const isLast = index >= activeSteps.length - 1;
  // 外扩留白后再夹进视口：贴边元素（底部 Tab）不能让镂空和描边跑出屏幕
  const holeX = Math.max(2, rect.left - HOLE_PAD);
  const holeY = Math.max(2, rect.top - HOLE_PAD);
  const holeW =
    Math.min(window.innerWidth - 2, rect.left + rect.width + HOLE_PAD) - holeX;
  const holeH =
    Math.min(window.innerHeight - 2, rect.top + rect.height + HOLE_PAD) - holeY;
  // 外扩留白后圆角也要同步加上 padding，才是同心圆角；胶囊（9999）夹到半高就是标准跑道形
  const holeR = Math.max(0, Math.min(radius + HOLE_PAD, Math.min(holeW, holeH) / 2));

  const next = () => {
    if (isLast) {
      onClose();
      return;
    }
    setIndex(i => i + 1);
  };

  // 优先放在目标下方；下方塞不下再翻到上方；两边都紧就夹在视口里
  const belowTop = holeY + holeH + CARD_GAP;
  const aboveTop = holeY - cardH - CARD_GAP;
  const cardTop =
    belowTop + cardH <= window.innerHeight - VIEW_EDGE
      ? belowTop
      : Math.max(VIEW_EDGE, Math.min(aboveTop, window.innerHeight - cardH - VIEW_EDGE));
  const cardStyle: CSSProperties = {
    top: cardTop,
    transition: "top 280ms cubic-bezier(0.22, 0.8, 0.24, 1)"
  };

  return (
    <SheetLayer className="fixed inset-0 z-[90]" label="首页导览" onEscape={onClose}>
      {/* 镂空 + 描边 + 遮罩三合一：超大的 box-shadow 从同一个圆角矩形向外铺开，
          圆角和位置天然一致，不会出现两套圆角错位。镂空不响应点击也不前进，
          用户点「安装已购资源」不会被误带到下一步。 */}
      <div
        className="absolute"
        style={{
          left: holeX,
          top: holeY,
          width: holeW,
          height: holeH,
          borderRadius: holeR,
          boxShadow: [
            "0 0 0 1.5px rgba(255, 255, 255, 0.55)",
            "0 0 22px 3px rgba(67, 97, 238, 0.26)",
            `0 0 0 ${DIM_SPREAD}px rgba(0, 0, 0, 0.55)`
          ].join(", "),
          transition:
            "left 280ms cubic-bezier(0.22, 0.8, 0.24, 1), top 280ms cubic-bezier(0.22, 0.8, 0.24, 1), width 280ms cubic-bezier(0.22, 0.8, 0.24, 1), height 280ms cubic-bezier(0.22, 0.8, 0.24, 1), border-radius 280ms cubic-bezier(0.22, 0.8, 0.24, 1)"
        }}
      />

      {/* 引导气泡 */}
      <div
        ref={cardRef}
        className="fixed left-5 right-5 max-w-[340px] mx-auto bg-[var(--pf-card)] border border-[var(--pf-bd-10)] rounded-3xl p-4 max-h-[90vh] overflow-y-auto shadow-[0_14px_36px_rgba(0,0,0,0.22)]"
        style={cardStyle}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          {/* 进度点：当前步是一条短横，其余是小圆点，比「1 / 5」更直观 */}
          <div className="flex items-center gap-1.5">
            {activeSteps.map((s, i) => (
              <span
                key={s.id}
                className={`h-1.5 rounded-full transition-all ${
                  i === index ? "w-5 bg-[var(--pf-primary)]" : "w-1.5 bg-[var(--pf-bd-15)]"
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1 -my-1 min-h-11 px-2 rounded-lg pf-fs-14 font-medium text-[var(--pf-muted)] cursor-pointer active:opacity-60 transition-opacity"
          >
            跳过
          </button>
        </div>
        <h3 className="mt-2.5 text-center pf-fs-18 font-semibold text-[var(--pf-ink)] leading-snug tracking-tight">
          {step.title}
        </h3>
        <p className="mt-1.5 text-center pf-note text-balance">{step.desc}</p>
        <PfButton fullWidth className="mt-4" onClick={next}>
          {isLast ? "开始" : "下一步"}
        </PfButton>
      </div>
    </SheetLayer>
  );
}
