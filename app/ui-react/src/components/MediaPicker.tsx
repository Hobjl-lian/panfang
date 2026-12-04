import { Plus } from "@phosphor-icons/react"
import type { ReactNode } from "react"

export interface MediaPickerProps {
  hasMedia: boolean
  emptyLabel: string
  replaceLabel: string
  previewUrl?: string
  previewNode?: ReactNode
  onPick: () => void
  disabled?: boolean
}

/** 全站唯一的相册选择控件 */
export function MediaPicker({
  hasMedia,
  emptyLabel,
  replaceLabel,
  previewUrl,
  previewNode,
  onPick,
  disabled = false,
}: MediaPickerProps) {
  if (!hasMedia) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onPick}
        className="w-full h-24 rounded-xl border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-bg-3)] text-[var(--pf-i-45)] flex flex-col items-center justify-center gap-1.5 active:scale-[0.99] transition-all cursor-pointer disabled:cursor-default disabled:opacity-40"
      >
        <Plus className="w-5 h-5" />
        <span className="pf-fs-13 font-medium">{emptyLabel}</span>
      </button>
    )
  }

  return (
    <div className="flex items-stretch gap-3">
      <div className="w-14 h-14 rounded-xl overflow-hidden bg-[var(--pf-bg-5)] shrink-0">
        {previewNode ??
          (previewUrl ? (
            <img
              src={previewUrl}
              alt=""
              draggable={false}
              className="w-full h-full object-cover"
            />
          ) : null)}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={onPick}
        className="flex-1 h-14 rounded-xl bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-ink)] pf-fs-14 font-medium active:scale-[0.99] transition-all cursor-pointer disabled:cursor-default disabled:opacity-40"
      >
        {replaceLabel}
      </button>
    </div>
  )
}
