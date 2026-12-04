import { useEffect, useRef, useState, type PointerEvent } from "react"
import { throwIfAborted } from "./api"
import { clamp } from "./canvas"
import { Section, Slider } from "./controls"
import {
  drawTrackFrame,
  MAX_DURATION,
  mediaFrame,
  openVideo,
  seekVideo,
  type Media,
} from "./videoMedia"

export type Trim = { start: number; end: number }
type View = { start: number; span: number }
type Drag = {
  kind: "start" | "end" | "selection" | "pan" | "seek" | "pinch"
  startX: number
  distance: number
  view: View
  trim: Trim
  anchor: number
  moved: boolean
}

export default function Timeline({
  media,
  trim,
  current,
  onTrim,
  onSeek,
}: {
  media: Media
  trim: Trim
  current: number
  onTrim: (trim: Trim, seek: number) => void
  onSeek: (time: number) => void
}) {
  const duration = media.duration
  const min = Math.min(0.3, duration)
  const minSpan = Math.min(duration, 1)
  const [view, setView] = useState<View>({
    start: 0,
    span: Math.min(duration, 9),
  })
  const canvas = useRef<HTMLCanvasElement>(null)
  const pointers = useRef(new Map<number, number>())
  const drag = useRef<Drag | null>(null)
  const seekAfter = useRef<number | null>(null)

  useEffect(() => {
    const bitmap = canvas.current
    if (!bitmap) return
    const abort = new AbortController()
    let dispose: (() => void) | undefined
    const timer = window.setTimeout(async () => {
      try {
        const source =
          media.kind === "video"
            ? await openVideo(media.url, abort.signal)
            : null
        dispose = source?.dispose
        const count = 7
        const width = bitmap.width / count
        for (let index = 0; index < count; index++) {
          throwIfAborted(abort.signal)
          const t = view.start + ((index + 0.5) / count) * view.span
          if (source) await seekVideo(source.video, t, abort.signal)
          drawTrackFrame(
            bitmap,
            source?.video ?? mediaFrame(media, t),
            media,
            index * width,
            width,
          )
        }
      } catch {
        // A failed thumbnail decode leaves the editable timeline available.
      } finally {
        dispose?.()
        dispose = undefined
      }
    }, 140)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [media, view])

  function position(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    return clamp((event.clientX - box.left) / box.width, 0, 1)
  }

  function zoomAt(span: number, anchor: number, relative: number) {
    const next = clamp(span, minSpan, duration)
    setView({
      span: next,
      start: clamp(anchor - relative * next, 0, duration - next),
    })
  }

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return
    const x = position(event)
    const t = view.start + x * view.span
    const onHandle = (event.target as HTMLElement).dataset.handle
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, x)
    if (pointers.current.size === 2) {
      const [a, b] = pointers.current.values()
      drag.current = {
        kind: "pinch",
        view,
        trim,
        startX: x,
        distance: Math.max(0.01, Math.abs(a - b)),
        anchor: view.start + ((a + b) / 2) * view.span,
        moved: true,
      }
    } else {
      const kind =
        onHandle === "start" || onHandle === "end"
          ? onHandle
          : t > trim.start && t < trim.end
            ? "selection"
            : view.span < duration
              ? "pan"
              : "seek"
      drag.current = {
        kind,
        view,
        trim,
        startX: x,
        distance: 0,
        anchor: t,
        moved: false,
      }
      seekAfter.current = null
    }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const base = drag.current
    if (!base || !pointers.current.has(event.pointerId)) return
    const x = position(event)
    pointers.current.set(event.pointerId, x)
    const delta = x - base.startX
    const dt = delta * base.view.span
    if (base.kind === "pinch") {
      const [a, b] = pointers.current.values()
      if (b !== undefined)
        zoomAt(
          (base.view.span * base.distance) / Math.max(0.01, Math.abs(a - b)),
          base.anchor,
          (a + b) / 2,
        )
      return
    }
    if (!base.moved && Math.abs(delta) < 0.009) return
    base.moved = true
    if (base.kind === "pan") {
      setView({
        span: base.view.span,
        start: clamp(base.view.start - dt, 0, duration - base.view.span),
      })
    } else if (base.kind === "selection") {
      const length = base.trim.end - base.trim.start
      const start = clamp(base.trim.start + dt, 0, duration - length)
      seekAfter.current = start
      onTrim({ start, end: start + length }, start)
    } else if (base.kind === "start") {
      const start = clamp(
        base.trim.start + dt,
        Math.max(0, base.trim.end - MAX_DURATION),
        base.trim.end - min,
      )
      seekAfter.current = start
      onTrim({ ...base.trim, start }, start)
    } else if (base.kind === "end") {
      const end = clamp(
        base.trim.end + dt,
        base.trim.start + min,
        Math.min(duration, base.trim.start + MAX_DURATION),
      )
      seekAfter.current = end
      onTrim({ ...base.trim, end }, end)
    } else {
      onSeek(view.start + x * view.span)
    }
  }

  function end(event: PointerEvent<HTMLDivElement>, cancel = false) {
    if (!pointers.current.delete(event.pointerId)) return
    const base = drag.current
    if (pointers.current.size) return
    drag.current = null
    if (!cancel && base) {
      if (!base.moved && base.kind !== "start" && base.kind !== "end")
        onSeek(base.anchor)
      else if (seekAfter.current !== null) onSeek(seekAfter.current)
    }
    seekAfter.current = null
  }

  function percent(t: number) {
    return ((t - view.start) / view.span) * 100
  }
  const start = percent(trim.start)
  const finish = percent(trim.end)
  const playhead = percent(current)
  const time = (t: number) => t.toFixed(2) + " 秒"

  return (
    <Section
      title="片段"
      aside={
        <span className="ab-meta">
          {time(trim.end - trim.start)} / 最长 5 秒
        </span>
      }
    >
      <div
        className="ab-track"
        aria-label="片段轨道"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={(event) => end(event, true)}
        onLostPointerCapture={(event) => end(event, true)}
      >
        <canvas ref={canvas} width={420} height={60} aria-hidden="true" />
        {start <= 100 && finish >= 0 && (
          <>
            <div
              className="ab-selection"
              style={{
                left: Math.max(0, start) + "%",
                right: Math.max(0, 100 - finish) + "%",
              }}
            />
            {start >= 0 && (
              <span
                className="ab-trim-handle"
                data-handle="start"
                style={{ left: start + "%" }}
              />
            )}
            {finish <= 100 && (
              <span
                className="ab-trim-handle"
                data-handle="end"
                style={{ left: finish + "%" }}
              />
            )}
          </>
        )}
        {playhead >= 0 && playhead <= 100 && (
          <span className="ab-playhead" style={{ left: playhead + "%" }} />
        )}
      </div>
      <div className="ab-times">
        <span>{time(view.start)}</span>
        <span>{time(view.start + view.span)}</span>
      </div>
      {duration > minSpan && (
        <Slider
          label="轨道"
          value={1 - (view.span - minSpan) / (duration - minSpan)}
          max={1}
          step={0.01}
          text={view.span.toFixed(1) + "s"}
          onChange={(value) =>
            zoomAt(
              duration - value * (duration - minSpan),
              view.start + view.span / 2,
              0.5,
            )
          }
        />
      )}
      {view.span < duration && (
        <Slider
          label="平移"
          value={view.start}
          max={duration - view.span}
          step={0.01}
          text={view.start.toFixed(1) + "s"}
          onChange={(start) => setView({ ...view, start })}
        />
      )}
      <div className="ab-trim-fields">
        <label>
          起点
          <input
            type="range"
            min={Math.max(0, trim.end - MAX_DURATION)}
            max={Math.max(0, trim.end - min)}
            step="any"
            value={trim.start}
            onChange={(event) => {
              const start = Number(event.target.value)
              onTrim({ ...trim, start }, start)
              onSeek(start)
            }}
          />
          <output>{time(trim.start)}</output>
        </label>
        <label>
          终点
          <input
            type="range"
            min={trim.start + min}
            max={Math.min(duration, trim.start + MAX_DURATION)}
            step="any"
            value={trim.end}
            onChange={(event) => {
              const end = Number(event.target.value)
              onTrim({ ...trim, end }, end)
              onSeek(end)
            }}
          />
          <output>{time(trim.end)}</output>
        </label>
      </div>
    </Section>
  )
}
