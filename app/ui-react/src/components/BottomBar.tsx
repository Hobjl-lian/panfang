import { useLayoutEffect, useRef, type ReactNode } from "react"

export interface BottomBarProps {
  children?: ReactNode
  className?: string
  variant?: "panel" | "floating"
}

export function BottomBar({ children, className = "", variant = "panel" }: BottomBarProps) {
  const dock = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const bar = dock.current
    const page = bar?.parentElement
    if (!bar || !page) return
    // 只给本页正文留位，保活的工作台和转场前后的页面各自测量。
    const measure = () => {
      const height = bar.offsetHeight
      if (height) page.style.setProperty("--pf-action-height", `${height}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar, { box: "border-box" })
    return () => {
      observer.disconnect()
      page.style.removeProperty("--pf-action-height")
    }
  }, [variant])

  useLayoutEffect(() => {
    const el = pill.current
    if (!el || variant !== "floating") return
    const solo = el.querySelectorAll("button").length === 1
    if (solo) el.dataset.solo = "1"
    else delete el.dataset.solo
  }, [variant, children])

  if (variant === "floating") return (
    <div ref={dock} data-pf-bottombar className="pf-dock pf-action-dock">
      <div ref={pill} className={`pf-island pf-action-pill ${className}`}>{children}</div>
    </div>
  )
  return (
    <div data-pf-bottombar className={`shrink-0 pf-gutter pt-3 safe-bottom-panel z-30 pf-bottom-panel ${className}`}>
      {children}
    </div>
  )
}
