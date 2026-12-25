import {
  ArrowCounterClockwise,
  Check,
  EyeSlash,
  SlidersHorizontal,
  SquaresFour,
} from "@phosphor-icons/react"
import { useMemo } from "react"
import type { CSSProperties } from "react"

export type SlotLayer = "behind_fg" | "above_fg"

export interface PreviewSlotVariant {
  index: number
  name: string
  is_empty: boolean
  overlay_url: string | null
}

export interface PreviewSlot {
  slot_index: number
  slot_key?: string | null
  name: string
  layer: SlotLayer
  bounds: [number, number, number, number]
  variants: PreviewSlotVariant[]
}

/** 传给后端蓝牙同步命令的选择项 */
export interface SlotPick {
  slot_index: number
  slot_key?: string | null
  slot_name: string
  variant_index: number
  variant_name: string
  /** 该槽位全部候选名称：后端用它跨过预览槽位与 .bin 槽位的编号偏移 */
  variant_names?: string[]
}

export interface SlotPreviewPillProps {
  active: boolean
  customized?: boolean
  count: number
  onToggle: () => void
}

export interface SlotCanvasOverlayProps {
  slots: PreviewSlot[]
  activeSlotIndex: number
  canvasW: number
  canvasH: number
  onSelectSlot: (slotIndex: number) => void
}

export interface SlotPreviewPanelProps {
  slots: PreviewSlot[]
  activeSlotIndex: number
  selection: Record<number, number>
  canvasW: number
  canvasH: number
  resolveUrl: (url: string) => string
  onSelectSlot: (slotIndex: number) => void
  onSelectVariant: (slotIndex: number, variantIndex: number) => void
  onResetAll?: () => void
  onDone: () => void
  hintText?: string
}

const DEFAULT_CANVAS_W = 336
const DEFAULT_CANVAS_H = 480
const VARIANT_CARD_W = 78
const VARIANT_CARD_H = 64
const VARIANT_CARD_PAD = 12

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function selectionIndexFor(
  slot: PreviewSlot,
  selection: Record<number, number>,
): number {
  const raw = selection[slot.slot_index]
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0
  const index = Math.trunc(raw)
  if (index < 0 || index >= slot.variants.length) return 0
  return index
}

/** 过滤出 variants.length > 1 的可切换槽位 */
export function editableSlotsOf(
  slots?: PreviewSlot[] | null,
): PreviewSlot[] {
  if (!slots || slots.length === 0) return []
  return slots.filter(
    (slot) => Array.isArray(slot.variants) && slot.variants.length > 1,
  )
}

/** 取当前选中下标对应的变体，默认 0，越界回退第 0 项 */
export function selectedVariantOf(
  slot: PreviewSlot,
  selection: Record<number, number>,
): PreviewSlotVariant | null {
  if (!slot.variants || slot.variants.length === 0) return null
  const index = selectionIndexFor(slot, selection)
  return slot.variants[index] ?? slot.variants[0] ?? null
}

/** 恢复作品的选择，优先匹配模板里的槽位键和变体 ID。 */
export function slotSelectionFromPicks(
  slots: PreviewSlot[],
  picks?: SlotPick[],
): Record<number, number> {
  const selection: Record<number, number> = {}
  for (const slot of slots) {
    const pick = (slot.slot_key && picks?.find((item) => item.slot_key === slot.slot_key))
      || picks?.find((item) => item.slot_index === slot.slot_index)
    if (!pick) continue
    const index = slot.variants.findIndex((variant) => variant.index === pick.variant_index)
    if (index >= 0 && (!pick.variant_name || slot.variants[index].name === pick.variant_name)) {
      selection[slot.slot_index] = index
      continue
    }
    const matches = slot.variants.filter((variant) => variant.name === pick.variant_name)
    if (matches.length === 1) selection[slot.slot_index] = slot.variants.indexOf(matches[0])
  }
  return selection
}

/** 判断用户是否在任意可编辑槽位里选择了非默认（非 0）变体 */
export function hasCustomSlotPick(
  slots: PreviewSlot[] | null | undefined,
  selection: Record<number, number>,
): boolean {
  return editableSlotsOf(slots).some(
    (slot) => selectionIndexFor(slot, selection) > 0,
  )
}

/** 把所有可编辑槽位的当前选中状态转换成后端同步用 SlotPick[] */
export function buildSlotPicks(
  slots: PreviewSlot[] | null | undefined,
  selection: Record<number, number>,
): SlotPick[] {
  const picks: SlotPick[] = []
  for (const slot of editableSlotsOf(slots)) {
    const variant = selectedVariantOf(slot, selection)
    if (!variant) continue
    picks.push({
      slot_index: slot.slot_index,
      slot_key: slot.slot_key ?? null,
      slot_name: slot.name,
      variant_index: variant.index,
      variant_name: variant.name,
      variant_names: slot.variants.map((v) => v.name),
    })
  }
  return picks
}

/** 视频页 / 景深页共用的组件模式入口胶囊 */
export function SlotPreviewPill({
  active,
  customized,
  count,
  onToggle,
}: SlotPreviewPillProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={
        active
          ? "完成组件选择"
          : `选择表盘组件${count > 0 ? `（${count} 个可切换）` : ""}`
      }
      onClick={onToggle}
      className={`inline-flex min-h-11 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-full px-3.5 pf-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pf-primary)] focus-visible:ring-offset-1 ${
        active
          ? "bg-[var(--pf-primary-solid)] font-semibold text-white shadow-sm"
          : "bg-[var(--pf-bg-5)] font-medium text-[var(--pf-ink)]"
      }`}
    >
      {active ? (
        <SquaresFour className="h-4 w-4 shrink-0" weight="fill" />
      ) : (
        <SlidersHorizontal className="h-4 w-4 shrink-0" weight="bold" />
      )}
      <span className="whitespace-nowrap pf-fs-13 leading-none">
        {active ? "完成" : "组件"}
      </span>
      {count > 0 ? (
        <span
          className={`tabular-nums pf-fs-13 leading-none ${
            active ? "text-white/70" : "text-[var(--pf-i-45)]"
          }`}
        >
          {count}
        </span>
      ) : null}
      {customized ? (
        <span
          aria-hidden="true"
          className={`ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--pf-primary)] ${
            active ? "ring-1 ring-white/80" : ""
          }`}
        />
      ) : null}
    </button>
  )
}

function fallbackSlotBounds(
  order: number,
  count: number,
): [number, number, number, number] {
  const width = 56
  const height = Math.min(12, 68 / Math.max(count, 1))
  const x = (100 - width) / 2
  const y =
    count <= 1
      ? (100 - height) / 2
      : 10 + ((80 - height) * order) / (count - 1)
  return [x, y, width, height]
}

function slotPercentBounds(
  slot: PreviewSlot,
  order: number,
  count: number,
  canvasW: number,
  canvasH: number,
): [number, number, number, number] {
  const [bx, by, bw, bh] = slot.bounds
  const valid =
    Number.isFinite(bx) &&
    Number.isFinite(by) &&
    Number.isFinite(bw) &&
    Number.isFinite(bh) &&
    bw > 0 &&
    bh > 0

  if (!valid) return fallbackSlotBounds(order, count)

  const x = clamp((bx / canvasW) * 100, 0, 100)
  const y = clamp((by / canvasH) * 100, 0, 100)
  const w = clamp((bw / canvasW) * 100, 0, 100 - x)
  const h = clamp((bh / canvasH) * 100, 0, 100 - y)
  return [x, y, w, h]
}

/** 叠在 DialPreviewFrame 内部的画布直点选区覆层 */
export function SlotCanvasOverlay({
  slots,
  activeSlotIndex,
  canvasW,
  canvasH,
  onSelectSlot,
}: SlotCanvasOverlayProps) {
  const editable = useMemo(() => editableSlotsOf(slots), [slots])
  const safeCanvasW = canvasW > 0 ? canvasW : DEFAULT_CANVAS_W
  const safeCanvasH = canvasH > 0 ? canvasH : DEFAULT_CANVAS_H

  if (editable.length === 0) return null

  return (
    <div
      data-slot-overlay="1"
      className="pointer-events-none absolute inset-0 z-30 select-none"
    >
      {editable.map((slot, order) => {
        const [x, y, w, h] = slotPercentBounds(
          slot,
          order,
          editable.length,
          safeCanvasW,
          safeCanvasH,
        )
        const active = slot.slot_index === activeSlotIndex

        // 热区至少为画布的 16% 宽 × 10% 高，居中扩展；视觉边框仍贴合真实 bounds。
        const hotW = clamp(Math.max(w, 16), 0, 100)
        const hotH = clamp(Math.max(h, 10), 0, 100)
        const hotX = clamp(x - (hotW - w) / 2, 0, 100 - hotW)
        const hotY = clamp(y - (hotH - h) / 2, 0, 100 - hotH)
        const visualLeft = hotW > 0 ? ((x - hotX) / hotW) * 100 : 0
        const visualTop = hotH > 0 ? ((y - hotY) / hotH) * 100 : 0
        const visualW = hotW > 0 ? (w / hotW) * 100 : 0
        const visualH = hotH > 0 ? (h / hotH) * 100 : 0

        return (
          <button
            key={slot.slot_index}
            type="button"
            aria-label={`选择组件：${slot.name}`}
            aria-pressed={active}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onSelectSlot(slot.slot_index)
            }}
            className="pointer-events-auto absolute m-0 cursor-pointer touch-manipulation border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
            style={{
              left: `${hotX}%`,
              top: `${hotY}%`,
              width: `${hotW}%`,
              height: `${hotH}%`,
            }}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute block"
              style={{
                left: `${visualLeft}%`,
                top: `${visualTop}%`,
                width: `${visualW}%`,
                height: `${visualH}%`,
                borderRadius: 10,
                border: active
                  ? "2px solid var(--pf-primary)"
                  : "1.5px dashed rgba(255, 255, 255, 0.65)",
                background: active
                  ? "var(--pf-primary-10)"
                  : "rgba(0, 0, 0, 0.06)",
                boxShadow: active
                  ? "0 0 0 4px var(--pf-primary-10), 0 4px 16px rgba(0, 0, 0, 0.18)"
                  : "0 1px 8px rgba(0, 0, 0, 0.28)",
                transition:
                  "border-color 160ms ease, background 160ms ease, box-shadow 160ms ease",
              }}
            />
          </button>
        )
      })}
    </div>
  )
}

function variantPreviewStyle(
  bounds: [number, number, number, number],
  canvasW: number,
  canvasH: number,
): CSSProperties {
  const safeW = canvasW > 0 ? canvasW : DEFAULT_CANVAS_W
  const safeH = canvasH > 0 ? canvasH : DEFAULT_CANVAS_H
  const [bx, by, bw, bh] = bounds
  const hasBounds =
    Number.isFinite(bx) &&
    Number.isFinite(by) &&
    Number.isFinite(bw) &&
    Number.isFinite(bh) &&
    bw > 0 &&
    bh > 0

  const scale = hasBounds
    ? Math.min(
        (VARIANT_CARD_W - VARIANT_CARD_PAD) / Math.max(bw, 1),
        (VARIANT_CARD_H - VARIANT_CARD_PAD) / Math.max(bh, 1),
      )
    : Math.min(
        (VARIANT_CARD_W - VARIANT_CARD_PAD) / safeW,
        (VARIANT_CARD_H - VARIANT_CARD_PAD) / safeH,
      )
  const width = safeW * scale
  const height = safeH * scale

  return hasBounds
    ? {
        width,
        height,
        left: VARIANT_CARD_W / 2 - (bx + bw / 2) * scale,
        top: VARIANT_CARD_H / 2 - (by + bh / 2) * scale,
      }
    : {
        width,
        height,
        left: (VARIANT_CARD_W - width) / 2,
        top: (VARIANT_CARD_H - height) / 2,
      }
}

/** 底部横向视觉变体选择面板 */
export function SlotPreviewPanel({
  slots,
  activeSlotIndex,
  selection,
  canvasW,
  canvasH,
  resolveUrl,
  onSelectSlot,
  onSelectVariant,
  onResetAll,
  onDone,
  hintText,
}: SlotPreviewPanelProps) {
  const editable = useMemo(() => editableSlotsOf(slots), [slots])
  const activeSlot = useMemo(
    () =>
      editable.find((slot) => slot.slot_index === activeSlotIndex) ??
      editable[0] ??
      null,
    [editable, activeSlotIndex],
  )
  const customized = hasCustomSlotPick(slots, selection)

  if (!activeSlot) return null

  const currentVariantIndex = selectionIndexFor(activeSlot, selection)
  const previewStyle = variantPreviewStyle(
    activeSlot.bounds,
    canvasW,
    canvasH,
  )

  return (
    <section
      data-no-rb="1"
      aria-label="表盘组件选择"
      className="pf-tab-fade w-full rounded-2xl bg-[var(--pf-card)] p-3"
    >
      <div className="flex items-center gap-2">
        <div
          className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden no-scrollbar"
          style={{ touchAction: "pan-x" }}
        >
          <div className="flex w-max items-center gap-1.5 py-0.5">
            {editable.map((slot) => {
              const active = slot.slot_index === activeSlot.slot_index
              const picked = selectionIndexFor(slot, selection) > 0
              return (
                <SlotChoice key={slot.slot_index} active={active} picked={picked}
                  label={slot.name} onClick={() => onSelectSlot(slot.slot_index)} />
              )
            })}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {customized ? (
            <button
              type="button"
              aria-label="恢复默认组件样式"
              title="恢复默认"
              disabled={!onResetAll}
              onClick={onResetAll}
              className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-55)] hover:text-[var(--pf-ink)] pf-press disabled:cursor-default disabled:opacity-50"
            >
              <ArrowCounterClockwise className="h-3.5 w-3.5" weight="bold" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onDone}
            className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-full bg-[var(--pf-primary-solid)] px-3 font-semibold text-white pf-press"
          >
            <Check className="h-3.5 w-3.5" weight="bold" />
            <span className="pf-fs-13 leading-none">完成</span>
          </button>
        </div>
      </div>

      <div
        className="-mx-1 mt-2.5 overflow-x-auto overflow-y-hidden no-scrollbar px-1 py-1"
        style={{ touchAction: "pan-x" }}
      >
        <div className="flex w-max items-start gap-2">
          {activeSlot.variants.map((variant, variantIndex) => {
            const selected = variantIndex === currentVariantIndex
            const empty = variant.is_empty || !variant.overlay_url

            return (
              <button
                key={`${activeSlot.slot_index}-${variant.index}-${variantIndex}-${empty}`}
                type="button"
                aria-pressed={selected}
                aria-label={`${activeSlot.name}：${variant.name}`}
                onClick={() =>
                  onSelectVariant(activeSlot.slot_index, variantIndex)
                }
                className={`pf-choice relative flex w-[78px] shrink-0 cursor-pointer flex-col rounded-xl pf-press ${
                  selected
                    ? "bg-[var(--pf-primary-10)] ring-2 ring-[var(--pf-primary)]"
                    : "bg-[var(--pf-bg-3)] hover:bg-[var(--pf-bg-5)]"
                }`}
              >
                <div className="relative h-[64px] w-full overflow-hidden rounded-xl bg-[#1b1e24]">
                  {empty ? (
                    <div className="flex h-full w-full items-center justify-center">
                      <EyeSlash
                        className="h-5 w-5 text-white/55"
                        weight="duotone"
                      />
                    </div>
                  ) : (
                    <img
                      src={resolveUrl(variant.overlay_url!)}
                      onLoad={event => setVariantBackdrop(event.currentTarget)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      crossOrigin="anonymous"
                      draggable={false}
                      className="absolute max-w-none select-none"
                      style={previewStyle}
                    />
                  )}
                </div>
                <span
                  className={`mt-1 w-full truncate px-0.5 text-center pf-fs-13 font-medium leading-tight ${
                    selected
                      ? "text-[var(--pf-primary)]"
                      : "text-[var(--pf-i-55)]"
                  }`}
                >
                  {variant.name}
                </span>
                {selected ? (
                  <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--pf-primary-solid)] text-white shadow-sm">
                    <Check className="h-2.5 w-2.5" weight="bold" />
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}

export function SlotChoice({active, picked, label, onClick}: {
  active: boolean
  picked?: boolean
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 pf-press ${
        active
          ? "bg-[var(--pf-primary-solid)] font-semibold text-white"
          : "bg-[var(--pf-bg-5)] font-medium text-[var(--pf-ink)]"
      }`}
    >
      <span className="max-w-[140px] truncate pf-fs-13 leading-none">
        {label}
      </span>
      {picked ? (
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            active
              ? "bg-white"
              : "bg-[var(--pf-primary)]"
          }`}
        />
      ) : null}
    </button>
  )
}

// 只统计可见像素。透明留白不应让白色图标被判成黑色。
function setVariantBackdrop(img: HTMLImageElement) {
  const tile = img.parentElement
  if (!tile) return
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  try {
    ctx.drawImage(img, 0, 0, 96, 96)
    const pixels = ctx.getImageData(0, 0, 96, 96).data
    let dark = 0, total = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3]
      if (!alpha) continue
      total += alpha
      if (pixels[i] * 0.213 + pixels[i + 1] * 0.715 + pixels[i + 2] * 0.072 < 100) dark += alpha
    }
    tile.style.backgroundColor = dark > total * 0.45 ? "#e8ebf0" : "#1b1e24"
  } catch {
    tile.style.backgroundColor = "#858b94"
  }
}
