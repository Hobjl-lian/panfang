import { CircleNotch } from "@phosphor-icons/react"
import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import { PfButton } from "./Button"
import type { PfButtonVariant } from "./Button"

/** 退场动画时长，与 index.css 的 .pf-sheet-out 保持一致 */
const SHEET_EXIT_MS = 170

export interface BottomSheetProps {
  open: boolean
  onClose: () => void
  locked?: boolean
  zIndexClass?: string
  maxWidthClass?: string
  cardClassName?: string
  labelledBy?: string
  children?: ReactNode
}

/** 统一底部悬浮托盘：入场阻尼上浮，关闭时播完 170ms 退场再卸载 DOM */
export function BottomSheet({
  open,
  onClose,
  locked = false,
  zIndexClass = "z-[90]",
  maxWidthClass = "max-w-sm",
  cardClassName = "",
  labelledBy,
  children,
}: BottomSheetProps) {
  // open 为 true 时立即挂载；变 false 后继续保持挂载，直到退场动画播完
  const [mounted, setMounted] = useState(open)

  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    if (!mounted) return
    const timer = window.setTimeout(() => setMounted(false), SHEET_EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [open, mounted])

  if (!open && !mounted) return null

  const exiting = !open
  const motionClass = exiting ? "pf-mask-out" : "pf-mask-in"
  const cardMotionClass = exiting ? "pf-sheet-out" : "pf-sheet-in"

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer ${motionClass} ${
        exiting ? "pointer-events-none" : ""
      }`}
      aria-hidden={exiting ? true : undefined}
      onClick={() => {
        if (!locked && !exiting) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        inert={exiting}
        className={`w-full ${maxWidthClass} bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col ${cardMotionClass} ${cardClassName}`}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

export interface ConfirmDialogProps {
  open: boolean
  title: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** 简洁底部确认弹窗 */
export function ConfirmDialog({
  open,
  title,
  confirmLabel = "确定",
  cancelLabel = "取消",
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <BottomSheet open={open} onClose={onCancel}>
      <div className="p-5 text-center">
        <h3 className="pf-fs-18 font-semibold text-[var(--pf-ink)] text-center">
          {title}
        </h3>
        <div className="grid grid-cols-2 gap-3 mt-5">
          <PfButton size="lg" variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </PfButton>
          <PfButton
            size="lg"
            variant={danger ? "danger" : "primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </PfButton>
        </div>
      </div>
    </BottomSheet>
  )
}

export type ActionSheetTone = "danger" | "primary" | "neutral"

export interface ActionSheetAction {
  key: string
  label: string
  tone?: ActionSheetTone
  onClick: () => void
}

export interface ActionSheetProps {
  open: boolean
  title: string
  actions: ActionSheetAction[]
  cancelLabel?: string
  onClose: () => void
}

const TONE_VARIANT: Record<ActionSheetTone, PfButtonVariant> = {
  danger: "danger",
  primary: "primary-soft",
  neutral: "secondary",
}

/** 统一底部多动作弹窗，批量删除场景共用 */
export function ActionSheet({
  open,
  title,
  actions,
  cancelLabel = "取消",
  onClose,
}: ActionSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose}>
      <div className="p-5 flex flex-col gap-2.5">
        <h3 className="pf-fs-18 font-semibold text-[var(--pf-ink)] text-center mb-1.5">
          {title}
        </h3>
        {actions.map((action) => (
          <PfButton
            key={action.key}
            size="md"
            fullWidth
            variant={TONE_VARIANT[action.tone ?? "neutral"]}
            onClick={() => {
              onClose()
              action.onClick()
            }}
          >
            {action.label}
          </PfButton>
        ))}
        <PfButton size="sm" fullWidth variant="secondary" onClick={onClose}>
          {cancelLabel}
        </PfButton>
      </div>
    </BottomSheet>
  )
}

export interface BusyOverlayProps {
  text: string | null
}

/** 统一居中轻加载浮层 */
export function BusyOverlay({ text }: BusyOverlayProps) {
  if (!text) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="pf-mask-in fixed inset-0 z-[110] bg-[var(--pf-mask-soft)] flex items-center justify-center px-8"
    >
      <div className="pf-pop-in bg-[var(--pf-card)] pf-card-border rounded-2xl px-5 py-4 flex items-center gap-3 shadow-xl">
        <CircleNotch className="w-5 h-5 text-[var(--pf-primary)] animate-spin" />
        <span className="pf-fs-14 font-medium text-[var(--pf-ink)]">{text}</span>
      </div>
    </div>
  )
}
