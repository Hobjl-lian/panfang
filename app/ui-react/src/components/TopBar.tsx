import { CaretLeft } from "@phosphor-icons/react"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import { PfIconButton, PfPillButton } from "./Button"

export const TOPBAR_H = "calc(var(--pf-status-bar-h, 38px) + 48px)"

export interface TopBarProps {
  title: string
  onBack?: () => void
  leftLabel?: string
  left?: ReactNode
  right?: ReactNode
  className?: string
}

/** 全站唯一的毛玻璃顶栏 */
export function TopBar({
  title,
  onBack,
  leftLabel,
  left,
  right,
  className,
}: TopBarProps) {
  const start = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLSpanElement>(null)
  // 两侧按较宽的操作区对称留白，标题中心始终在屏幕中线。
  useLayoutEffect(() => {
    const measure = () => {
      const width = Math.max(start.current?.offsetWidth ?? 0, end.current?.offsetWidth ?? 0)
      if (heading.current) heading.current.style.maxWidth = `max(0px, calc(100% - ${2 * (width + 8)}px))`
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    if (start.current) observer.observe(start.current)
    if (end.current) observer.observe(end.current)
    return () => observer.disconnect()
  }, [])
  const leftNode =
    left ??
    (leftLabel ? (
      <PfPillButton variant="secondary" onClick={onBack} className="pointer-events-auto">
        {leftLabel}
      </PfPillButton>
    ) : onBack ? (
      <PfIconButton onClick={onBack} aria-label="返回" className="pointer-events-auto -ml-2.5">
        <CaretLeft className="size-6" />
      </PfIconButton>
    ) : null)

  return (
    <div
      className={`absolute top-0 left-0 right-0 z-40 pointer-events-none ${className ?? ""}`}
      style={{ height: TOPBAR_H }}
    >
      <div
        className="pf-topbar-blur"
        style={{ height: TOPBAR_H }}
        aria-hidden="true"
      >
        <span className="pf-frost pf-frost-1" />
        <span className="pf-frost pf-frost-2" />
      </div>
      <div
        className="relative z-40 h-full pf-gutter"
        style={{ paddingTop: "var(--pf-status-bar-h, 38px)" }}
      >
        <div className="relative flex h-11 items-center">
          <div ref={start} className="flex shrink-0 items-center">{leftNode}</div>
          <span ref={heading} className="pointer-events-none absolute inset-x-0 mx-auto text-center pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug truncate">
            {title}
          </span>
          <div ref={end} className="pointer-events-auto ml-auto flex items-center shrink-0">
            {right}
          </div>
        </div>
      </div>
    </div>
  )
}
