/**
 * 共用拖拽滑杆（表盘编辑 / 壁纸生成 / 视频表盘同一套）。
 *
 * 交互约定（2026-12-01 修「摇杆拖不动 + 拖编辑区整页跟手变形」）：
 * - **整行都能起拖**，但只有横向手势算拖滑杆（|dx| 先过 5px 且明显大于 |dy|）；
 *   竖向手势原样留给列表滚动 —— 保留 2026-11-13「上下滑动列表不许误触跳值」的结论。
 *   指示点只是视觉，不再只靠 44px 白点热区（那个热区小、还吃了竖向手势）。
 * - 判定通过前不动值、不改高亮：`pointerdown` 里**不 setState**（本 WebView 里
 *   手势中同步重渲染会把手势打断，见 0.3.78 的教训），高亮直接改 `style.borderColor`。
 * - 行上标 `data-no-rb`：全局橡皮筋不再接管滑杆区域，拖滑杆时整块列表不跟着平移。
 * - `touch-action: pan-y`：竖向照样能滚列表，横向手势不会被浏览器当成滚动/缩放。
 */
import { useRef } from "react";
import { useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import type { GenNumCtl } from "./tauri";

export function DragSlider(props: {
  label: string;
  valueText?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  /** 轨道外观（纯色色板用渐变），默认灰底 */
  trackStyle?: CSSProperties;
  className?: string;
  disabled?: boolean;
}) {
  const { value, min, max, step, onChange, trackStyle, className, disabled } = props;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLDivElement | null>(null);
  /** 本次按下的手势；`started=false` = 还没确认是横向拖动 */
  const gesture = useRef<{ id: number; x: number; y: number; started: boolean } | null>(null);

  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const st = step > 0 ? step : 0.01;
  const cur = Math.min(hi, Math.max(lo, value));
  const pct = hi > lo ? (cur - lo) / (hi - lo) : 0;

  const setFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    const k = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const snapped = Math.round((lo + (hi - lo) * k) / st) * st;
    onChange(Math.min(hi, Math.max(lo, Number(snapped.toFixed(6)))));
  };

  /** 拖拽中高亮：只改内联样式，不触发重渲染 */
  const setDotActive = (on: boolean) => {
    const el = dotRef.current;
    el?.toggleAttribute("data-pf-sliding", on);
    if (el) el.style.borderColor = on ? "var(--pf-primary)" : "";
  };

  const endGesture = (e?: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture.current) return;
    gesture.current = null;
    setDotActive(false);
    if (e) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* 已经释放 */
      }
    }
  };

  return (
    <div
      className={`flex-1 min-w-0 h-10 flex items-center ${disabled ? "opacity-45" : ""}`}
      data-no-rb="1"
      style={{ touchAction: "pan-y" }}
      onPointerDown={e => {
        if (disabled) return;
        gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, started: false };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* 老内核拿不到 capture 也能靠冒泡的 move 事件 */
        }
      }}
      onPointerMove={e => {
        if (disabled) return;
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        if (!g.started) {
          const dx = e.clientX - g.x;
          const dy = e.clientY - g.y;
          // 竖向手势（>5px 且比横向大）= 用户在滚列表，不动值也不接管
          if (Math.abs(dx) < 5 || Math.abs(dx) <= Math.abs(dy)) return;
          g.started = true;
          setDotActive(true);
        }
        setFromClientX(e.clientX);
      }}
      onPointerUp={e => endGesture(e)}
      onPointerCancel={() => endGesture()}
    >
      <div
        ref={trackRef}
        className={`relative w-full h-1.5 rounded-full ${className || "bg-[var(--pf-bg-10)]"}`}
        style={trackStyle}
      >
        {/* 指示点：视觉 + 无障碍语义；指针事件交给整行，避免只有 44px 热区能拖 */}
        <div
          role="slider"
          aria-label={props.label}
          aria-valuetext={props.valueText}
          tabIndex={disabled ? -1 : 0}
          onKeyDown={e => {
            if (disabled) return;
            let next: number;
            switch (e.key) {
              case "ArrowLeft": case "ArrowDown": next = cur - st; break;
              case "ArrowRight": case "ArrowUp": next = cur + st; break;
              case "Home": next = lo; break;
              case "End": next = hi; break;
              default: return;
            }
            e.preventDefault();
            onChange(Math.min(hi, Math.max(lo, Number(next.toFixed(6)))));
          }}
          aria-valuemin={lo}
          aria-valuemax={hi}
          aria-valuenow={cur}
          aria-disabled={disabled || undefined}
          className={`focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)] rounded-full pointer-events-none absolute top-1/2 w-11 h-11 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center ${
            disabled ? "cursor-not-allowed" : "cursor-grab active:cursor-grabbing"
          }`}
          style={{ left: `${pct * 100}%` }}
        >
          <div
            ref={dotRef}
            className="pf-thumb w-5 h-5 rounded-full bg-[var(--pf-card)] border-2 border-[var(--pf-bd-15)] shadow-[0_1px_4px_rgba(0,0,0,0.2)] transition-colors"
          />
        </div>
      </div>
    </div>
  );
}

/**
 * 一行滑杆（图标 + 标签 + 轨道 + 数值）。
 * 三列宽度固定（标签 52 / 轨道自适应 / 数值 44），行与行上下对齐；
 * 标签列 `whitespace-nowrap`，否则「缩放」会被拆成两行、行高跟着跳。
 */
export function GenSlider(props: {
  icon: ReactNode;
  label: string;
  value: number;
  ctl: GenNumCtl;
  text: string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const { icon, label, value, ctl, text, onChange, disabled } = props;
  return (
    <div
      className="flex items-center gap-2.5 h-10"
      data-no-rb="1"
      style={{ touchAction: "pan-y" }}
    >
      <div className="flex items-center gap-1 w-[52px] shrink-0 text-[var(--pf-muted)] whitespace-nowrap">
        {icon}
        <span className="pf-fs-12 font-medium">{label}</span>
      </div>
      <DragSlider
        label={label}
        valueText={text}
        value={value}
        min={ctl.min}
        max={ctl.max}
        step={ctl.step}
        onChange={onChange}
        disabled={disabled}
      />
      <span className="pf-fs-12 font-mono font-medium text-[var(--pf-i-55)] w-[52px] text-right whitespace-nowrap shrink-0">
        {text}
      </span>
    </div>
  );
}

/** #RRGGBB → 色相（0~360）+ 深浅（0~1，用 HSL 亮度近似；滑杆位置只是起点，颜色以预览为准） */
export function hexToHueShade(hex: string): { hue: number; shade: number } {
  const h = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return { hue: 0, shade: 0.5 };
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let hue = 0;
  if (d > 1e-6) {
    if (max === r) hue = ((g - b) / d + 6) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
  }
  return { hue, shade: l };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/**
 * 色相 + 深浅 → #RRGGBB。
 * 深浅 0 = 黑，0.5 = 当前色相的标准色，1 = 白；中间线性过渡。
 */
export function hueShadeToHex(hue: number, shade: number): string {
  const [r, g, b] = hslToRgb(hue, 1, 0.5);
  const t = Math.max(0, Math.min(1, shade));
  let rr: number;
  let gg: number;
  let bb: number;
  if (t <= 0.5) {
    const k = t * 2;
    rr = r * k;
    gg = g * k;
    bb = b * k;
  } else {
    const k = (t - 0.5) * 2;
    rr = r + (255 - r) * k;
    gg = g + (255 - g) * k;
    bb = b + (255 - b) * k;
  }
  const to2 = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  return `#${to2(rr)}${to2(gg)}${to2(bb)}`.toUpperCase();
}

/**
 * 纯色自定义面板：只有两根滑杆（颜色 / 深浅），不做二维色板、HEX、RGB。
 * 支持空值状态（placeholder）：未选颜色前展示提示框，避免误以为已默认选中。
 */
export function GenCustomColorPanel(props: {
  value: string;
  onChange: (hex: string) => void;
  placeholder?: string;
}) {
  const { value, onChange, placeholder } = props;
  const hasVal = /^#[0-9a-fA-F]{6}$/.test(value);
  const init = useRef(hexToHueShade(hasVal ? value : "#3B82F6"));
  const [hue, setHue] = useState(init.current.hue);
  const [shade, setShade] = useState(init.current.shade);

  const setHueAndKeepVisible = (v: number) => {
    const nextShade = shade <= 0.02 || shade >= 0.98 ? 0.5 : shade;
    setHue(v);
    setShade(nextShade);
    onChange(hueShadeToHex(v, nextShade));
  };
  const setShadeAndApply = (v: number) => {
    setShade(v);
    onChange(hueShadeToHex(hue, v));
  };

  const hueTrack =
    "linear-gradient(to right, #ff0000 0%, #ffff00 16.66%, #00ff00 33.33%, #00ffff 50%, #0000ff 66.66%, #ff00ff 83.33%, #ff0000 100%)";
  const shadeTrack = `linear-gradient(to right, #000000, hsl(${Math.round(hue)}, 100%, 50%), #ffffff)`;

  return (
    <div>
      {hasVal ? (
        <div className="h-12 rounded-2xl border border-[var(--pf-bd-5)] mb-3" style={{ background: value }} />
      ) : (
        <div className="h-12 rounded-2xl border border-dashed border-[var(--pf-bd-15)] mb-3 flex items-center justify-center pf-fs-12 font-normal text-[var(--pf-muted)]">
          {placeholder || "拖动下方滑杆选择颜色"}
        </div>
      )}

      <div className="flex items-center gap-2.5 h-10">
        <span className="pf-fs-12 font-medium text-[var(--pf-muted)] w-[52px] shrink-0 whitespace-nowrap">
          颜色
        </span>
        <DragSlider
          label="颜色"
          value={hue}
          min={0}
          max={360}
          step={1}
          onChange={setHueAndKeepVisible}
          trackStyle={{ background: hueTrack }}
        />
      </div>

      <div className="flex items-center gap-2.5 h-10">
        <span className="pf-fs-12 font-medium text-[var(--pf-muted)] w-[52px] shrink-0 whitespace-nowrap">
          深浅
        </span>
        <DragSlider
          label="深浅"
          value={Math.round(shade * 100)}
          min={0}
          max={100}
          step={1}
          onChange={v => setShadeAndApply(v / 100)}
          trackStyle={{ background: shadeTrack }}
        />
      </div>
      <div className="flex justify-between pf-fs-10 font-normal text-[var(--pf-muted)] px-1 -mt-1">
        <span className="w-[52px]">黑</span>
        <span>白</span>
      </div>
    </div>
  );
}
