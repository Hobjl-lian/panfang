import { CircleNotch } from "@phosphor-icons/react"
import { PfButton } from "./Button"
import { motionList } from "../hooks/listMotion"
import { useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react"

export function LoadingState({ label, centered = false }: { label: string; centered?: boolean }) {
  return (
    <div role="status" className={`flex items-center justify-center gap-2 py-10 pf-note ${centered ? "my-auto" : ""}`}>
      <CircleNotch aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
      {label}
    </div>
  )
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="px-1 py-8 text-center">
      <p role="alert" className="pf-note [overflow-wrap:anywhere]">{message}</p>
      <PfButton size="sm" variant="secondary" className="mt-3" onClick={onRetry}>重试</PfButton>
    </div>
  )
}

export function EmptyState({ title, icon, note, children }: {
  title: string
  icon?: ReactNode
  note?: string
  children?: ReactNode
}) {
  return (
    <section className="pf-tab-fade my-auto w-full max-w-sm self-center py-8 text-center">
      {icon && <div aria-hidden="true" className="mb-4 flex justify-center text-[var(--pf-muted)]">{icon}</div>}
      <h2 className="pf-heading">{title}</h2>
      {note && <p className="pf-note mt-2">{note}</p>}
      {children && <div className="mt-6">{children}</div>}
    </section>
  )
}

/** useRubberBand 会平移整个滚动节点，外层固定裁切，避免列表盖住相邻的标题和操作栏。 */
export function BoundedScroll({
  viewportClassName = "flex-1 min-h-0",
  className = "",
  ...props
}: ComponentPropsWithRef<"div"> & { viewportClassName?: string }) {
  return (
    <div className={`flex flex-col overflow-hidden supports-[overflow:clip]:overflow-clip ${viewportClassName}`}>
      <div {...props} data-rb="y" data-rb-bounded="1" className={`min-h-0 overflow-y-auto ${className}`} />
    </div>
  )
}

/** 按实际容器宽度留出选中环和网格间距。预览尺寸使用同一次测量的结果。 */
let lastPreviewGridWidth = 0;

export function PreviewGrid({ maxWidth, columns: fixedColumns, children }: {
  columns?: 2 | 3
  maxWidth: number
  children: (cellWidth: number) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(() => lastPreviewGridWidth)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const release = motionList(node)
    const measure = () => {
      if (node.clientWidth > 0) {
        lastPreviewGridWidth = node.clientWidth
        setWidth(node.clientWidth)
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure)
      return () => { release?.(); window.removeEventListener("resize", measure) }
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => { release?.(); observer.disconnect() }
  }, [])
  const columns = fixedColumns ?? (width >= 3 * (maxWidth + 6) + 24 ? 3 : 2)
  const cell = Math.max(1, Math.floor((width - 12 * (columns - 1)) / columns) - 8)
  return (
    <div ref={ref} data-tab-list="" className={`grid gap-x-3 gap-y-4 justify-items-center ${columns === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
      {children(Math.min(maxWidth, cell))}
    </div>
  )
}

/** 短屏和键盘弹出时给下方编辑区留出空间。 */
export function usePreviewHeight(max: number, reserve: number) {
  const measure = () => Math.max(76, Math.min(max, Math.floor(
    (window.visualViewport?.height ?? window.innerHeight) - reserve
  )))
  const [height, setHeight] = useState(measure)
  useLayoutEffect(() => {
    const resize = () => setHeight(measure())
    resize()
    window.addEventListener("resize", resize)
    window.visualViewport?.addEventListener("resize", resize)
    return () => {
      window.removeEventListener("resize", resize)
      window.visualViewport?.removeEventListener("resize", resize)
    }
  }, [max, reserve])
  return height
}

/** 折起时先禁用焦点，收起后卸载图片和按钮。 */
export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  const [keep, setKeep] = useState(open)
  useLayoutEffect(() => {
    if (open || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setKeep(open)
      return
    }
    if (!keep) return
    const timer = window.setTimeout(() => setKeep(false), 220)
    return () => clearTimeout(timer)
  }, [open, keep])
  return (
    <div className="pf-reveal" data-open={open} inert={!open} aria-hidden={!open}>
      <div className="min-h-0 overflow-hidden">{(open || keep) && children}</div>
    </div>
  )
}
