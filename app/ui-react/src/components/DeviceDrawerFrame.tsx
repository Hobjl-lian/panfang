import { useLayoutEffect, useRef, type PointerEvent, type ReactNode } from "react"
import { SheetLayer } from "./ModalSheet"

/** 只移动抽屉和遮罩。指针移动不更新 AppContext，列表也无需重绘。 */
export function DeviceDrawerFrame({ children, onClose, label, exiting = false }: {
  label: string
  children: ReactNode
  onClose: () => void
  exiting?: boolean
}) {
  const mask = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; start: number; y: number; time: number; speed: number; threshold: number } | null>(null)

  function position(offset: number) {
    const node = panel.current
    if (!node) return
    node.style.setProperty("--pf-drag", `${offset}px`)
    mask.current?.style.setProperty("--pf-dim", String(Math.max(0, 1 - offset / 360)))
  }

  useLayoutEffect(() => {
    drag.current = null
    if (!exiting) panel.current?.removeAttribute("data-dismiss")
    panel.current?.removeAttribute("data-returning")
    panel.current?.parentElement?.removeAttribute("data-dragging")
    position(0)
  }, [exiting])

  function start(event: PointerEvent<HTMLDivElement>) {
    const node = panel.current
    if (!node?.parentElement || exiting || !event.isPrimary || event.button !== 0) return
    const offset = Math.max(0, node.getBoundingClientRect().bottom - node.parentElement.getBoundingClientRect().bottom)
    drag.current = { id: event.pointerId, start: event.clientY - offset,
      y: event.clientY, time: event.timeStamp, speed: 0,
      threshold: Math.min(120, Math.max(64, node.offsetHeight * .24)) }
    event.currentTarget.setPointerCapture(event.pointerId)
    node.parentElement.setAttribute("data-dragging", "")
    position(offset)
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    const dt = event.timeStamp - current.time
    if (dt > 0) {
      const speed = (event.clientY - current.y) / dt
      current.speed = dt > 90 || speed * current.speed < 0 ? speed : .7 * speed + .3 * current.speed
      current.y = event.clientY
      current.time = event.timeStamp
    }
    position(Math.max(0, event.clientY - current.start))
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    drag.current = null
    panel.current?.parentElement?.removeAttribute("data-dragging")
    const distance = event.clientY - current.start
    const speed = event.timeStamp - current.time < 80 ? current.speed : 0
    const dismiss = distance > current.threshold || (distance > 28 && speed > .65)
    if (event.type === "pointerup" && dismiss && speed > -.35) {
      panel.current?.setAttribute("data-dismiss", "")
      onClose()
    } else {
      panel.current?.setAttribute("data-returning", "")
      position(0)
    }
  }

  return (
    <SheetLayer label={label} exiting={exiting} onClick={onClose}
      className="pf-device-layer absolute inset-0 z-50 flex flex-col justify-end">
      <div ref={mask} className="pf-device-mask absolute inset-0 bg-[var(--pf-mask)]" />
      <div ref={panel} className="pf-device-panel relative bg-[var(--pf-card)] pf-card-border rounded-t-[28px] max-h-[88%] flex flex-col overflow-hidden"
        onClick={event => event.stopPropagation()}>
        <div className="flex justify-center pt-2.5 pb-1.5 shrink-0 touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={start} onPointerMove={move} onPointerUp={finish}
          onPointerCancel={finish} onLostPointerCapture={finish}>
          <span className="pf-device-handle h-1 w-9 rounded-full bg-[var(--pf-bg-15)]" />
        </div>
        {children}
      </div>
    </SheetLayer>
  )
}
