import { PfSwitchTrack } from "./Button"
import { SETTINGS_ROW } from "../app/constants"
import { ArrowSquareOut, CaretRight } from "@phosphor-icons/react"
import type { MouseEventHandler, ReactNode } from "react"

/** 独立卡片、分组列表共享同一图标列和文字列。 */
export default function SettingsRow({
  icon, title, detail, onClick, external, avatar, highlighted, standalone, checked, disabled,
}: {
  icon: ReactNode
  title: string
  detail: string
  onClick: MouseEventHandler<HTMLButtonElement>
  external?: boolean
  avatar?: boolean
  highlighted?: boolean
  standalone?: boolean
  checked?: boolean
  disabled?: boolean
}) {
  const Arrow = external ? ArrowSquareOut : CaretRight
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      role={checked === undefined ? undefined : "switch"}
      aria-checked={checked}
      style={checked === undefined ? undefined : { gridTemplateColumns: "2.25rem minmax(0,1fr) auto" }}
      className={`${SETTINGS_ROW} py-3.5 ${standalone ? "pf-press-card pf-card-border bg-[var(--pf-card)] rounded-3xl" : ""}`}
    >
      <span aria-hidden="true" className={`size-9 shrink-0 inline-flex items-center justify-center ${
        avatar ? "rounded-full overflow-hidden"
          : "rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
      }`}>{icon}</span>
      <span className="min-w-0">
        <span className={`block font-semibold leading-tight text-[var(--pf-ink)] pf-fs-16`}>{title}</span>
        <span className={`mt-0.5 line-clamp-2 [overflow-wrap:anywhere] pf-fs-13 leading-normal ${highlighted ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"}`}>{detail}</span>
      </span>
      {checked === undefined ? <Arrow aria-hidden="true" className="size-5 shrink-0 text-[var(--pf-i-50)]" />
        : <PfSwitchTrack checked={checked} />}
    </button>
  )
}
