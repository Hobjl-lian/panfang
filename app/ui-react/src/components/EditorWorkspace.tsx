import { ArrowCounterClockwise, LockSimple } from "@phosphor-icons/react"
import type { ReactNode, Ref } from "react"
import { GenCustomColorPanel } from "../Slider"
import { GenSwatchGrid } from "./AppSubComponents"
import { MediaPicker, type MediaPickerProps } from "./MediaPicker"

interface EditorCardProps {
  title?: string
  status?: ReactNode
  statusTone?: "warn"
  headerRight?: ReactNode
  id?: string
  tabIndex?: number
  cardRef?: Ref<HTMLElement>
  className?: string
  children?: ReactNode
}

export function EditorCard({
  title, status, statusTone, headerRight, id, tabIndex, cardRef, className = "", children,
}: EditorCardProps) {
  return (
    <section data-editor-card ref={cardRef} id={id} tabIndex={tabIndex}
      className={`rounded-3xl bg-[var(--pf-card)] pf-card-border p-4 flex flex-col gap-3 ${className}`}>
      {title && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] text-balance">{title}</h3>
          {headerRight ?? (status != null && (
            <span className={`pf-fs-12 font-medium tabular-nums ${statusTone === "warn" ? "text-[var(--pf-amber)]" : "text-[var(--pf-muted)]"}`}>
              {status}
            </span>
          ))}
        </div>
      )}
      {children}
    </section>
  )
}

export function FrameTemplateCard({ colors, value, onPick }: {
  colors: { i: string | number; name?: string; swatch?: string }[]
  value: string | number | null
  onPick: (key: string) => void
}) {
  if (colors.length < 2) return null
  const selected = String(value ?? colors[0].i)
  return (
    <EditorCard title="相框模板" status={colors.find(color => String(color.i) === selected)?.name}>
      <GenSwatchGrid items={colors.map(color => ({
        key: String(color.i), color: color.swatch || "#888", name: color.name, on: String(color.i) === selected,
      }))} onPick={onPick} />
    </EditorCard>
  )
}

export function EditorResetButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" aria-label="恢复默认" onClick={onClick}
      className="w-full h-11 rounded-xl bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] pf-press-card pf-fs-13 font-medium text-[var(--pf-muted)] cursor-pointer flex items-center justify-center gap-1.5">
      <ArrowCounterClockwise className="w-4 h-4" />
      重置
    </button>
  )
}

type LayerSource = "photo" | "solid"

export function LayerSourceTabs({ source, onChange }: {
  source: LayerSource
  onChange: (source: LayerSource) => void
}) {
  return (
    <div className="flex rounded-full bg-[var(--pf-bg-5)] p-1">
      {(["photo", "solid"] as const).map(option => (
        <button type="button" key={option} aria-pressed={source === option}
          onClick={() => { if (source !== option) onChange(option) }}
          className={`flex-1 h-9 rounded-full pf-fs-13 cursor-pointer ${source === option
            ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm font-semibold"
            : "text-[var(--pf-muted)] font-medium"}`}>
          {option === "photo" ? "照片" : "纯色"}
        </button>
      ))}
    </div>
  )
}

export function SolidColorPickerBlock({ fillColor, presets, onChange }: {
  fillColor: string
  presets?: readonly string[]
  onChange: (color: string) => void
}) {
  return (
    <>
      {!!presets?.length && (
        <GenSwatchGrid items={presets.map(color => ({
          key: color, color, on: color.toUpperCase() === fillColor.toUpperCase(),
        }))} onPick={onChange} />
      )}
      <div className="rounded-2xl bg-[var(--pf-bg-3)] p-3">
        <GenCustomColorPanel value={fillColor} onChange={onChange} placeholder="选择颜色" />
      </div>
    </>
  )
}

type LayerSourceCardProps = Omit<EditorCardProps, "children" | "title"> & { title: string } & (
  { lockedFill: string; media?: never; photoControls?: never; solid?: never } |
  { lockedFill?: never; media: MediaPickerProps; photoControls?: ReactNode; solid?: {
    source: LayerSource
    onSourceChange: (source: LayerSource) => void
    fillColor: string
    presets?: readonly string[]
    onChange: (color: string) => void
  } }
)

export function LayerSourceCard({ lockedFill, media, photoControls, solid, ...card }: LayerSourceCardProps) {
  return (
    <EditorCard {...card}>
      {media ? (
        <>
          {solid && <LayerSourceTabs source={solid.source} onChange={solid.onSourceChange} />}
          {solid?.source === "solid" ? (
            <SolidColorPickerBlock fillColor={solid.fillColor} presets={solid.presets} onChange={solid.onChange} />
          ) : (
            <>
              <MediaPicker {...media} />
              {media.hasMedia && photoControls}
            </>
          )}
        </>
      ) : (
        <div className="flex items-center gap-3">
          <div className="size-14 rounded-xl shrink-0 ring-1 ring-inset ring-[var(--pf-bd-10)]" style={{ background: lockedFill }} />
          <p className="flex-1 min-w-0 pf-fs-13 font-mono text-[var(--pf-muted)]">{lockedFill}</p>
          <LockSimple weight="bold" className="size-4 text-[var(--pf-i-25)] shrink-0" />
        </div>
      )}
    </EditorCard>
  )
}

export function drawEmptyLayerGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const size = Math.max(12, Math.round(Math.min(w, h) / 14))
  ctx.save()
  ctx.fillStyle = "#303540"
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = "#3a404c"
  for (let y = 0; y < h; y += size) {
    const start = (y / size) % 2 * size
    for (let x = start; x < w; x += size * 2) {
      ctx.fillRect(x, y, Math.min(size, w - x), Math.min(size, h - y))
    }
  }
  ctx.restore()
}
