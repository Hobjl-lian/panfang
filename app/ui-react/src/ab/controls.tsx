import {
  ArrowsHorizontalIcon,
  ArrowsVerticalIcon,
  ArrowCounterClockwiseIcon,
  CropIcon,
  ImageIcon,
  LockSimpleIcon,
  XIcon,
} from "@phosphor-icons/react"
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react"
import DialPreviewFrame, { previewImageScale } from "../DialPreviewFrame"
import { GenSlider } from "../Slider"
import { clamp, DEFAULT_POSE, type Pose } from "./canvas"
import type { Screen } from "./api"

export function Options<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div className="ab-options" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

export function Section({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="ab-card ab-controls">
      <div className="ab-section-title">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function FileButton({
  label,
  accept,
  onFile,
  disabled,
}: {
  label: string
  accept: string
  onFile: (file: File, releaseFile: () => void) => Promise<void>
  disabled?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const selection = useRef(0)
  return (
    <>
      <button
        type="button"
        className="ab-button"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <ImageIcon size={18} />
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        onChange={async (event) => {
          const element = event.currentTarget
          const file = element.files?.[0]
          if (!file) return
          const current = ++selection.current
          const releaseFile = () => {
            // Only the current selection owns the input reset.
            if (selection.current === current) {
              selection.current++
              element.value = ""
            }
          }
          try {
            await onFile(file, releaseFile)
          } finally {
            releaseFile()
          }
        }}
      />
    </>
  )
}

export function Slider({
  label,
  value,
  min = 0,
  max,
  step = 1,
  onChange,
  text,
  icon = <CropIcon size={15} />,
}: {
  label: string
  value: number
  min?: number
  max: number
  step?: number
  onChange: (value: number) => void
  text?: string
  icon?: ReactNode
}) {
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={text}
      onKeyDown={(event) => {
        const adjustments: Record<string, number> = {
          ArrowLeft: value - step,
          ArrowDown: value - step,
          ArrowRight: value + step,
          ArrowUp: value + step,
          Home: min,
          End: max,
        }
        if (
          !(event.key in adjustments) ||
          event.currentTarget.closest("fieldset[disabled]")
        )
          return
        event.preventDefault()
        onChange(clamp(Number(adjustments[event.key].toFixed(6)), min, max))
      }}
    >
      <div aria-hidden="true">
        <GenSlider
          icon={icon}
          label={label}
          value={value}
          ctl={{ min, max, step, default: min, adjustable: true }}
          text={text ?? String(value)}
          onChange={onChange}
        />
      </div>
    </div>
  )
}

export function PoseControls({
  pose,
  onChange,
  onReset,
  min = 0.35,
  max = 4,
  rotation = true,
}: {
  pose: Pose
  onChange: (pose: Pose) => void
  onReset?: () => void
  min?: number
  max?: number
  rotation?: boolean
}) {
  return (
    <>
      <Slider
        label="缩放"
        value={pose.scale}
        min={min}
        max={max}
        step={0.01}
        text={Math.round(pose.scale * 100) + "%"}
        onChange={(scale) => onChange({ ...pose, scale })}
      />
      {rotation && (
        <Slider
          label="旋转"
          value={pose.rotation}
          min={-180}
          max={180}
          text={pose.rotation + "°"}
          onChange={(angle) => onChange({ ...pose, rotation: angle })}
        />
      )}
      <div className="ab-actions">
        <button
          type="button"
          className="ab-button"
          aria-pressed={pose.flipX}
          onClick={() => onChange({ ...pose, flipX: !pose.flipX })}
        >
          <ArrowsHorizontalIcon size={16} />
          水平翻转
        </button>
        <button
          type="button"
          className="ab-button"
          aria-pressed={pose.flipY}
          onClick={() => onChange({ ...pose, flipY: !pose.flipY })}
        >
          <ArrowsVerticalIcon size={16} />
          垂直翻转
        </button>
        <button
          type="button"
          className="ab-button ab-icon-button"
          aria-label="恢复默认"
          title="恢复默认"
          onClick={onReset ?? (() => onChange(DEFAULT_POSE))}
        >
          <ArrowCounterClockwiseIcon size={18} />
        </button>
      </div>
    </>
  )
}

type Point = { x: number; y: number }

export function usePoseGesture(
  screen: Screen,
  pose: Pose,
  change: (next: Pose) => void,
  enabled: boolean,
  min: number,
  max: number,
  space?: { x: number; y: number; w: number; h: number; rot?: number },
) {
  const pointers = useRef(new Map<number, Point>())
  const lastPose = useRef(pose)
  const base = useRef<{ pose: Pose; point: Point; distance: number } | null>(null)
  lastPose.current = pose

  function position(event: PointerEvent<HTMLDivElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect()
    const x =
      ((event.clientX - rect.left) / rect.width) * screen[0] -
      (space ? space.x + space.w / 2 : screen[0] / 2)
    const y =
      ((event.clientY - rect.top) / rect.height) * screen[1] -
      (space ? space.y + space.h / 2 : screen[1] / 2)
    const angle = (-(space?.rot ?? 0) * Math.PI) / 180
    return {
      x: x * Math.cos(angle) - y * Math.sin(angle),
      y: x * Math.sin(angle) + y * Math.cos(angle),
    }
  }

  function measure() {
    const [a, b] = pointers.current.values()
    if (!a) return null
    if (!b) return { point: a, distance: 0 }
    return {
      point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    }
  }

  function rebase() {
    const geometry = measure()
    base.current = geometry ? { ...geometry, pose: lastPose.current } : null
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (pointers.current.delete(event.pointerId)) rebase()
  }

  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!enabled || event.button !== 0 || pointers.current.size >= 2) return
      event.currentTarget.setPointerCapture(event.pointerId)
      pointers.current.set(event.pointerId, position(event))
      rebase()
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const start = base.current
      if (!enabled || !start || !pointers.current.has(event.pointerId)) return
      pointers.current.set(event.pointerId, position(event))
      const current = measure()
      if (!current) return
      const scale = clamp(
        start.distance
          ? (start.pose.scale * current.distance) / start.distance
          : start.pose.scale,
        min,
        max,
      )
      const ratio = scale / start.pose.scale
      const next = {
        ...start.pose,
        scale,
        x: current.point.x + (start.pose.x - start.point.x) * ratio,
        y: current.point.y + (start.pose.y - start.point.y) * ratio,
      }
      lastPose.current = next
      change(next)
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
  }
}

export function WatchStage({
  screen,
  canvasRef,
  gesture,
  children,
}: {
  screen: Screen
  canvasRef: RefObject<HTMLCanvasElement | null>
  gesture?: ReturnType<typeof usePoseGesture>
  children?: ReactNode
}) {
  const height = 267
  const width = (height * screen[0]) / screen[1]
  return (
    <div
      className="ab-stage"
      onLostPointerCapture={gesture?.onLostPointerCapture}
    >
      <DialPreviewFrame
        screen={screen}
        width={width}
        height={height}
        className={gesture ? "ab-gesture" : ""}
        {...gesture}
      >
        <canvas
          ref={canvasRef}
          width={screen[0]}
          height={screen[1]}
          className="ab-dial-layer"
          aria-label="表盘预览"
        />
        {children}
      </DialPreviewFrame>
    </div>
  )
}

export function TemplateTile({
  name,
  screen,
  src,
  locked,
  onClick,
  id,
}: {
  name: string
  screen: Screen
  src?: string
  locked: boolean
  onClick: () => void
  id: string
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  const height = 100
  return (
    <button
      className="ab-tile"
      type="button"
      data-testid={"style-" + id}
      aria-label={locked ? name + "，待解锁" : name}
      onClick={onClick}
    >
      <span className="ab-tile-media">
        <DialPreviewFrame
          screen={screen}
          width={(height * screen[0]) / screen[1]}
          height={height}
        >
          {src && !failed ? (
            <img
              className="ab-dial-layer"
              src={src}
              alt=""
              loading="lazy"
              decoding="async"
              style={{ transform: "scale(" + previewImageScale(screen) + ")" }}
              onError={() => setFailed(true)}
            />
          ) : (
            <ImageIcon size={22} className="ab-empty-dial" />
          )}
        </DialPreviewFrame>
        {locked && (
          <span className="ab-lock" aria-hidden="true">
            <LockSimpleIcon size={14} weight="fill" />
          </span>
        )}
      </span>
      <span className="ab-tile-name">{name}</span>
    </button>
  )
}

export function Dialog({
  title,
  onClose,
  full = false,
  children,
}: {
  title: string
  onClose: () => void
  full?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const scroll = window.scrollY
    document.body.classList.add("ab-dialog-open")
    document.body.style.top = -scroll + "px"
    dialog.showModal()
    return () => {
      dialog.close()
      document.body.classList.remove("ab-dialog-open")
      document.body.style.top = ""
      window.scrollTo(0, scroll)
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={full ? "ab-dialog ab-dialog-full" : "ab-dialog"}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="ab-dialog-title">
        <span aria-hidden="true" className="ab-dialog-spacer" />
        <h2>{title}</h2>
        <button
          className="ab-icon-button ab-button"
          type="button"
          aria-label="关闭"
          onClick={onClose}
        >
          <XIcon size={19} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
