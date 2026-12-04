import { ImageSquare } from "@phosphor-icons/react"
import { useMemo } from "react"
import type { ReactNode } from "react"
import DialPreviewFrame from "../DialPreviewFrame"

export interface StyleGalleryItem {
  id: string
  name: string
  thumbUrl?: string
  screen: [number, number]
}

export interface StyleGalleryProps {
  items: StyleGalleryItem[]
  activeId: string
  onSelect: (id: string) => void
  filterScreen?: [number, number] | null
  fallbackIcon?: ReactNode
  crossOrigin?: "anonymous" | ""
}

interface ThumbSize {
  w: number
  h: number
}

function thumbSize(w: number, h: number): ThumbSize {
  const safeW = w > 0 ? w : 336
  const safeH = h > 0 ? h : 480
  const scale = Math.min(50 / safeW, 74 / safeH)
  return {
    w: Math.max(1, Math.round(safeW * scale)),
    h: Math.max(1, Math.round(safeH * scale)),
  }
}

/** 视频与景深共用的横向样式画廊 */
export function StyleGallery({
  items,
  activeId,
  onSelect,
  filterScreen,
  fallbackIcon,
  crossOrigin,
}: StyleGalleryProps) {
  const filterW = filterScreen?.[0]
  const filterH = filterScreen?.[1]

  const visible = useMemo(() => {
    if (filterW === undefined || filterH === undefined) return items
    return items.filter(
      (item) => item.screen[0] === filterW && item.screen[1] === filterH,
    )
  }, [items, filterW, filterH])

  if (visible.length <= 1) return null

  return (
    <div
      data-no-rb="1"
      className="shrink-0 w-full overflow-x-auto overflow-y-hidden no-scrollbar -mx-0.5 px-0.5 py-0.5"
      style={{ touchAction: "pan-x" }}
    >
      <div className="flex items-start gap-2.5 w-max">
        {visible.map((item) => {
          const active = item.id === activeId
          const thumb = thumbSize(item.screen[0], item.screen[1])

          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(item.id)}
              className={`w-[64px] shrink-0 flex flex-col items-center gap-1.5 rounded-xl p-1.5 transition-all cursor-pointer active:scale-[0.97] ${
                active
                  ? "ring-2 ring-[var(--pf-primary)] bg-[var(--pf-primary-10)]"
                  : "bg-[var(--pf-bg-3)]"
              }`}
            >
              <DialPreviewFrame
                screen={item.screen}
                width={thumb.w}
                height={thumb.h}
              >
                {item.thumbUrl ? (
                  <img
                    src={item.thumbUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    crossOrigin={crossOrigin}
                    draggable={false}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[var(--pf-i-20)]">
                    {fallbackIcon ?? (
                      <ImageSquare className="w-4 h-4" weight="duotone" />
                    )}
                  </div>
                )}
              </DialPreviewFrame>
              <span
                className={`w-full truncate text-center pf-fs-10 leading-tight font-medium ${
                  active ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-55)]"
                }`}
              >
                {item.name}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
