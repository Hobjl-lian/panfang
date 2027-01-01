import { registerLayer } from "../app/visibleLayers"
import { CircleNotch } from "@phosphor-icons/react"
import { cloneElement, createContext, useContext, isValidElement, useLayoutEffect, useRef, useState } from "react"
import type { ReactElement, ReactNode } from "react"
import { PfButton, PfButtonGroup, SheetCloseButton } from "./Button"
import type { PfButtonVariant } from "./Button"

// 与 index.css 中的 --pf-sheet-exit 同步。保留最后一次有效内容，业务状态和焦点立即释放。
const SHEET_EXIT_MS = 170
const ExitingSheet = createContext(false)

export function SheetPresence({ children }: { children: ReactNode }) {
  const child = isValidElement<{ exiting?: boolean }>(children) ? children : null
  const last = useRef<ReactElement<{ exiting?: boolean }> | null>(null)
  const [mounted, setMounted] = useState(!!child)
  const open = !!child
  useLayoutEffect(() => {
    if (child) last.current = child
  }, [child])
  useLayoutEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    if (!mounted) return
    const clear = () => {
      last.current = null
      setMounted(false)
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      clear()
      return
    }
    const timer = window.setTimeout(clear, SHEET_EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [open, mounted])

  // 包装组件不一定转发 exiting，退场中的子层也必须立即释放返回与焦点。
  const parentExiting = useContext(ExitingSheet)
  return <ExitingSheet.Provider value={parentExiting || !open}>
    {child ?? (mounted && last.current ? cloneElement(last.current, { exiting: true }) : null)}
  </ExitingSheet.Provider>
}

/** 共用悬浮层。焦点按视觉层级约束，避免叠加排查面板时 Tab 回到底层。 */
export function SheetLayer({ children, className, onClick, onEscape = onClick, exiting = false, label }: {
  children: ReactNode
  className: string
  onClick?: () => void
  onEscape?: () => void
  exiting?: boolean
  label?: string
}) {
  const leaving = useContext(ExitingSheet)
  exiting = exiting || leaving
  const layer = useRef<HTMLDivElement>(null)
  const dismiss = useRef(onEscape)
  dismiss.current = onEscape

  useLayoutEffect(() => {
    const el = layer.current
    if (!el || exiting) return
    const unregister = registerLayer(el, () => dismiss.current?.())
    const panel = el.querySelector<HTMLElement>('[role="dialog"]') ?? el
    if (!panel.hasAttribute("aria-labelledby") && !panel.hasAttribute("aria-label")) {
      const heading = panel.querySelector("h2,h3")
      if (heading?.textContent) panel.setAttribute("aria-label", heading.textContent)
    }
    const trigger = document.activeElement
    const topmost = () => {
      const layers = Array.from(document.querySelectorAll<HTMLElement>("[data-pf-layer]"))
      const top = layers.reduce<HTMLElement | undefined>((a, b) =>
        !a || Number(getComputedStyle(b).zIndex) >= Number(getComputedStyle(a).zIndex) ? b : a, undefined)
      return top === el && !document.querySelector("dialog[open]")
    }
    const controls = () => Array.from(el.querySelectorAll<HTMLElement>(
      "button, a[href], input, select, textarea, summary, [tabindex]"
    )).filter(node => node.tabIndex >= 0 && !node.matches(":disabled") && node.getClientRects().length)
    const focus = (target?: HTMLElement) => (target ?? el).focus({ preventScroll: true })
    if (topmost() && !el.contains(document.activeElement)) focus(controls()[0])
    function keydown(event: KeyboardEvent) {
      if (event.isComposing || !topmost()) return
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        dismiss.current?.()
        return
      }
      if (event.key !== "Tab") return
      const items = controls()
      const index = items.findIndex(item => item === document.activeElement)
      if (index < 0 || index === (event.shiftKey ? 0 : items.length - 1)) {
        event.preventDefault()
        const next = items[event.shiftKey ? items.length - 1 : 0] ?? el
        next.focus()
      }
    }
    // 部分 WebView 只缩小 visualViewport，页面布局高度仍不变。
    const viewport = window.visualViewport
    const resize = () => {
      if (!viewport || viewport.scale !== 1) return
      const rect = el.getBoundingClientRect()
      el.style.bottom = Math.max(0, rect.bottom + (parseFloat(el.style.bottom) || 0)
        - viewport.offsetTop - viewport.height) + "px"
    }
    const reveal = () => {
      const field = document.activeElement
      if (field instanceof HTMLElement && el.contains(field) && field.matches("input,textarea")) {
        field.scrollIntoView({ block: "nearest" })
      }
    }
    const fit = () => { resize(); reveal() }
    fit()
    viewport?.addEventListener("resize", fit)
    viewport?.addEventListener("scroll", resize)
    document.addEventListener("keydown", keydown, true)
    return () => {
      unregister()
      viewport?.removeEventListener("resize", fit)
      viewport?.removeEventListener("scroll", resize)
      document.removeEventListener("keydown", keydown, true)
      if (trigger instanceof HTMLElement && trigger.isConnected &&
          (el.contains(document.activeElement) || document.activeElement === document.body)) focus(trigger)
    }
  }, [exiting])

  useLayoutEffect(() => {
    const el = layer.current
    if (!el || !el.matches(".pf-sheet-layer, .pf-device-layer")) return
    // 首次挂载先建立起始样式。快速关闭/重开时 CSS 会从当前帧反向过渡。
    if (!exiting && !el.hasAttribute("data-pf-shown")) void el.offsetHeight
    el.toggleAttribute("data-pf-shown", !exiting)
  }, [exiting])

  return (
    <div ref={layer} className={className} tabIndex={-1}
      data-pf-layer={exiting ? undefined : ""} inert={exiting}
      role={label ? "dialog" : undefined} aria-modal={label ? true : undefined}
      aria-label={label} aria-hidden={exiting || undefined} onClick={exiting ? undefined : onClick}>
      {children}
    </div>
  )
}

export interface BottomSheetProps {
  plainMask?: boolean
  open: boolean
  onClose: () => void
  locked?: boolean
  zIndexClass?: string
  maxWidthClass?: string
  cardClassName?: string
  labelledBy?: string
  children?: ReactNode
}

/** 统一底部悬浮托盘，退出时保留原内容到过渡结束 */
export function BottomSheet({
  plainMask = false,
  open,
  onClose,
  locked = false,
  zIndexClass = "z-[90]",
  maxWidthClass = "max-w-sm",
  cardClassName = "",
  labelledBy,
  children,
}: BottomSheetProps) {
  return (
    <SheetPresence>
      {open && (
        <SheetLayer
          className={`fixed inset-0 ${zIndexClass} bg-[var(--pf-mask)] ${plainMask ? "" : "backdrop-blur-[2px]"} flex items-end justify-center px-4 safe-bottom pf-sheet-layer`}
          onClick={locked ? undefined : onClose}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            className={`w-full ${maxWidthClass} bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col text-center pf-sheet-in ${cardClassName}`}
            onClick={(event) => event.stopPropagation()}
          >
            {children}
          </div>
        </SheetLayer>
      )}
    </SheetPresence>
  )
}

export function SheetHeader({ children, onClose, closeLabel, disabled, id }: {
  children: ReactNode
  onClose: () => void
  closeLabel?: string
  disabled?: boolean
  id?: string
}) {
  return (
    <div className="relative flex items-center justify-center min-h-11 px-11 text-center">
      <h2 id={id} className="min-w-0 max-w-full pf-fs-17 font-semibold leading-snug text-[var(--pf-ink)] text-center text-balance [overflow-wrap:anywhere]">{children}</h2>
      <SheetCloseButton className="absolute right-0" aria-label={closeLabel} disabled={disabled} onClick={onClose} />
    </div>
  )
}

/** 编辑器退出时统一使用相同的标题区和操作顺序。未完成的内容不能保存时只允许继续或放弃。 */
export function UnsavedChangesSheet({ open, title = "保存更改？", description, onCancel, onDiscard, onSave }: {
  open: boolean
  title?: string
  description: string
  onCancel: () => void
  onDiscard: () => void
  onSave?: () => void
}) {
  return (
    <BottomSheet open={open} onClose={onCancel}>
      <div className="px-5 pt-3 pb-5 text-center">
        <SheetHeader closeLabel="继续编辑" onClose={onCancel}>{title}</SheetHeader>
        <p className="pf-note mt-2 leading-relaxed max-h-[38vh] overflow-y-auto overscroll-contain text-center text-balance whitespace-pre-line">{description}</p>
        <PfButtonGroup columns={2} className="mt-5">
          <PfButton variant="danger-soft" onClick={onDiscard}>放弃</PfButton>
          <PfButton onClick={onSave ?? onCancel}>{onSave ? "保存" : "继续"}</PfButton>
        </PfButtonGroup>
      </div>
    </BottomSheet>
  )
}

export interface ConfirmDialogProps {
  itemName?: string
  description?: string
  open: boolean
  title: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean | "soft"
  onConfirm: () => void
  onCancel: () => void
}

/** 简洁底部确认弹窗 */
export function ConfirmDialog({
  itemName,
  description,
  open,
  title,
  confirmLabel = "确定",
  cancelLabel = "取消",
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <BottomSheet plainMask open={open} onClose={onCancel}>
      <div className="px-5 pt-3 pb-5 text-center [overflow-wrap:anywhere]">
        <SheetHeader onClose={onCancel}>{title}</SheetHeader>
        {itemName && <p className="mt-2 pf-scroll-name pf-confirm-name no-scrollbar pf-fs-15 font-medium text-[var(--pf-ink)]">{itemName}</p>}
        {description && <p className="pf-note mt-2 leading-relaxed max-h-[38vh] overflow-y-auto overscroll-contain text-center text-balance whitespace-pre-line">{description}</p>}
        <PfButtonGroup columns={2} className="mt-5">
          <PfButton variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </PfButton>
          <PfButton
            variant={danger === "soft" ? "danger-soft" : danger ? "danger" : "primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </PfButton>
        </PfButtonGroup>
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
  description?: string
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
  description,
  actions,
  cancelLabel = "取消",
  onClose,
}: ActionSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose}>
      <div className="px-5 pt-3 pb-5 flex flex-col gap-3">
        <SheetHeader onClose={onClose}>{title}</SheetHeader>
        {description && <p className="pf-note leading-relaxed text-center text-balance whitespace-pre-line">{description}</p>}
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
        <PfButton size="md" fullWidth variant="secondary" onClick={onClose}>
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
      <div className="pf-pop-in bg-[var(--pf-card)] pf-card-border rounded-2xl px-5 py-4 flex items-center gap-3 text-center text-balance shadow-xl">
        <CircleNotch className="w-5 h-5 text-[var(--pf-primary)] animate-spin" />
        <span className="pf-fs-14 font-medium text-[var(--pf-ink)] tabular-nums">{text}</span>
      </div>
    </div>
  )
}
