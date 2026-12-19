import { PfButton } from "./Button"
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
  quickAction?: { label: string; ariaLabel?: string; icon?: ReactNode; disabled?: boolean; onClick: () => void }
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
  quickAction,
}: MediaPickerProps) {
  if (!hasMedia) {
    return (
      <div data-media-picker className={quickAction ? "grid grid-cols-2 gap-2.5" : undefined}>
        {quickAction && (
          <button type="button" aria-label={quickAction.ariaLabel} disabled={quickAction.disabled} onClick={quickAction.onClick}
            className="h-24 rounded-2xl flex flex-col items-center justify-center gap-1.5 border border-[var(--pf-primary-25)] bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-press-card cursor-pointer disabled:cursor-default disabled:border-[var(--pf-bd-10)] disabled:bg-[var(--pf-bg-3)] disabled:text-[var(--pf-i-30)]">
            {quickAction.icon}
            <span className="pf-fs-13 font-medium">{quickAction.label}</span>
          </button>
        )}
        <button type="button" disabled={disabled} onClick={onPick}
          className="w-full h-24 rounded-2xl border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-bg-2)] text-[var(--pf-muted)] flex flex-col items-center justify-center gap-1.5 pf-press-card cursor-pointer disabled:cursor-default disabled:opacity-40">
          <Plus className="w-5 h-5" />
          <span className="pf-fs-13 font-medium">{emptyLabel}</span>
        </button>
      </div>
    )
  }

  return (
    <div data-media-picker className="flex items-center gap-3">
      <div className="size-11 rounded-xl overflow-hidden bg-[var(--pf-bg-5)] shrink-0">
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
      <div className={`grid flex-1 gap-2 ${quickAction ? "grid-cols-2" : "grid-cols-1"}`}>
        {quickAction && (
          <PfButton variant="primary-soft" size="media" aria-label={quickAction.ariaLabel} disabled={quickAction.disabled} onClick={quickAction.onClick}>
            {quickAction.label}
          </PfButton>
        )}
        <PfButton variant="secondary" size="media" aria-label={replaceLabel} disabled={disabled} onClick={onPick}>
          更换
        </PfButton>
      </div>
    </div>
  )
}
