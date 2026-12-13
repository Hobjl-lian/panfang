import type { ReactNode } from "react"

export interface BottomBarProps {
  children?: ReactNode
  className?: string
}

/** 全站唯一的底部固定操作栏 */
export function BottomBar({ children, className }: BottomBarProps) {
  return (
    <div
      data-pf-bottombar
      className={`absolute bottom-0 left-0 right-0 pf-gutter pt-3 safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] z-30 flex items-center gap-3 ${
        className ?? ""
      }`}
    >
      {children}
    </div>
  )
}
