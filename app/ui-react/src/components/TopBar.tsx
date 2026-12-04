import { CaretLeft } from "@phosphor-icons/react"
import type { ReactNode } from "react"
import { PfPillButton } from "./Button"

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
  const leftNode =
    left ??
    (leftLabel ? (
      <PfPillButton variant="secondary" onClick={onBack} className="-ml-1">
        {leftLabel}
      </PfPillButton>
    ) : onBack ? (
      <button
        type="button"
        onClick={onBack}
        aria-label="返回"
        className="pointer-events-auto w-11 h-11 -ml-2.5 rounded-full flex items-center justify-center text-[var(--pf-i-80)] hover:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer shrink-0"
      >
        <CaretLeft className="w-6 h-6 stroke-[2]" />
      </button>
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
        className="relative z-40 h-full px-6"
        style={{ paddingTop: "var(--pf-status-bar-h, 38px)" }}
      >
        <div className="relative flex h-11 items-center">
          {leftNode}
          <span className="pointer-events-none absolute inset-x-12 text-center pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-none truncate">
            {title}
          </span>
          {right ? (
            <div className="pointer-events-auto ml-auto flex items-center shrink-0">
              {right}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
