import { SETTINGS_ROW } from "../app/constants"
import { ArrowSquareOut, CaretRight } from "@phosphor-icons/react"
import type { MouseEventHandler, ReactNode } from "react"

/** 独立卡片、分组列表共享同一图标列和文字列。 */
export default function SettingsRow({
  icon, title, detail, onClick, external, avatar, highlighted, standalone,
}: {
  icon: ReactNode
  title: string
  detail: string
  onClick: MouseEventHandler<HTMLButtonElement>
  external?: boolean
  avatar?: boolean
  highlighted?: boolean
  standalone?: boolean
}) {
  const Arrow = external ? ArrowSquareOut : CaretRight
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${SETTINGS_ROW} py-3.5 ${standalone ? "pf-press-card pf-card-border bg-[var(--pf-card)] rounded-3xl" : ""}`}
    >
      <span aria-hidden="true" className={`size-9 shrink-0 inline-flex items-center justify-center ${
        avatar ? "rounded-full overflow-hidden"
          : "rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
      }`}>{icon}</span>
      <span className="min-w-0">
        <span className={`block font-semibold leading-tight text-[var(--pf-ink)] pf-fs-16`}>{title}</span>
        <span className={`block mt-0.5 truncate pf-fs-13 leading-normal ${highlighted ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"}`}>{detail}</span>
      </span>
      <Arrow aria-hidden="true" className="size-5 shrink-0 text-[var(--pf-i-50)]" />
    </button>
  )
}
