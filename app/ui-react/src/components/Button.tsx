import { createContext, forwardRef, useContext, type ReactNode } from "react"
import type { ButtonHTMLAttributes } from "react"
import { DotsThree, FlipHorizontal, FlipVertical } from "@phosphor-icons/react"

/** 块级按钮的视觉层级 */
export type PfButtonVariant = "primary" | "secondary" | "danger" | "danger-soft" | "primary-soft" | "inverse"

/** lg 用于底部主操作，md 用于常规操作，media 与素材缩略图等高，sm 用于紧凑操作，xs 用于列表行和卡片标题操作 */
export type PfButtonSize = "lg" | "md" | "sm" | "xs" | "media"

export interface PfButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PfButtonVariant
  size?: PfButtonSize
  fullWidth?: boolean
}

const CONTENT_CLASS = "inline-flex items-center justify-center gap-2 rounded-full px-3 py-1 text-center font-semibold leading-tight whitespace-normal [overflow-wrap:anywhere] [&>svg]:size-4 [&>svg]:shrink-0"
export const PF_LARGE_ACTION_CLASS = `${CONTENT_CLASS} min-h-[52px] min-w-[104px] pf-fs-16`

const SIZE_CLASS: Record<PfButtonSize, string> = {
  // 视觉尺寸沿用管理页卸载按钮，纵向扩展点击区域。
  xs: "relative inline-flex shrink-0 items-center justify-center min-h-8 min-w-16 px-3 rounded-full pf-fs-12 font-medium leading-tight whitespace-nowrap after:absolute after:inset-x-0 after:-inset-y-1.5",
  lg: PF_LARGE_ACTION_CLASS,
  md: `${CONTENT_CLASS} min-h-11 min-w-[92px] border-2 border-transparent bg-clip-padding pf-fs-15`,
  media: `${CONTENT_CLASS} h-11 min-w-[88px] pf-fs-14`,
  sm: `${CONTENT_CLASS} pf-compact-action pf-fs-14`,
}

const GroupSize = createContext<PfButtonSize | undefined>(undefined)

export function PfButtonGroup({ children, size = "md", columns = 1, className = "" }: {
  children: ReactNode
  size?: PfButtonSize
  columns?: 1 | 2
  className?: string
}) {
  return (
    <GroupSize.Provider value={size}>
      <div data-pf-button-group={size} className={`grid auto-rows-fr items-stretch gap-3 ${columns === 2 ? "grid-cols-2" : "grid-cols-1"} ${className}`}>
        {children}
      </div>
    </GroupSize.Provider>
  )
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>

export const PfIconButton = forwardRef<HTMLButtonElement, ButtonProps & { "aria-label": string; compact?: boolean }>(
  function PfIconButton({ compact, className = "", type = "button", ...props }, ref) {
    return <button ref={ref} type={type} className={`pf-press size-11 ${compact ? "border-4 border-transparent bg-clip-padding" : ""} shrink-0 inline-flex items-center justify-center rounded-full text-[var(--pf-i-75)] active:bg-[var(--pf-bg-10)] disabled:opacity-50 cursor-pointer ${className}`} {...props} />
  },
)

export function PfTextButton({ type = "button", className = "", ...props }: ButtonProps) {
  return <button type={type} className={`pf-press inline-flex min-h-11 items-center justify-center gap-1.5 px-2 pf-fs-14 font-medium text-[var(--pf-primary)] active:opacity-60 disabled:opacity-50 cursor-pointer ${className}`} {...props} />
}

/** 轨道保持 52×30，按钮本身提供 44px 的触控高度。 */
export function PfSwitch({ label, checked, disabled, onChange }: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={checked}
      disabled={disabled} onClick={() => onChange(!checked)}
      className="inline-flex items-center shrink-0 min-h-11 rounded-full disabled:opacity-40">
      <span className={`flex w-[52px] h-[30px] rounded-full p-1 transition-colors ${checked ? "bg-[var(--pf-ok-solid)]" : "bg-[var(--pf-bg-10)]"}`}>
        <span className={`size-[22px] rounded-full bg-white shadow-xs transition-transform ${checked ? "translate-x-[22px]" : ""}`} />
      </span>
    </button>
  )
}

const VARIANT_CLASS: Record<PfButtonVariant, string> = {
  primary: "bg-[var(--pf-primary-solid)] text-white",
  secondary:
    "bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] hover:bg-[var(--pf-bg-10)]",
  danger: "bg-[var(--pf-danger-solid)] text-white",
  "danger-soft":
    "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]",
  "primary-soft":
    "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]",
  inverse: "bg-[var(--pf-inverse)] text-[var(--pf-inverse-ink)]",
}

const BASE_CLASS =
  "select-none pf-press cursor-pointer disabled:cursor-default disabled:bg-[var(--pf-bg-5)] disabled:text-[var(--pf-i-55)] disabled:shadow-none"

/** 统一主次按钮，默认块级中号 */
export const PfButton = forwardRef<HTMLButtonElement, PfButtonProps>(
  function PfButton(
    {
      variant = "primary",
      size = "md",
      fullWidth = false,
      className,
      type = "button",
      ...rest
    },
    ref,
  ) {
    const groupSize = useContext(GroupSize)
    return (
      <button
        ref={ref}
        type={type}
        data-pf-size={groupSize ?? size}
        className={`${BASE_CLASS} ${SIZE_CLASS[groupSize ?? size]} ${VARIANT_CLASS[variant]} ${fullWidth || groupSize ? "w-full" : ""} ${className ?? ""}`}
        {...rest}
      />
    )
  },
)

/** 管理列表每行只留一个文字操作，其他操作可从更多菜单进入。 */
export function PfListActions({ name, label, onAction, onMore, danger, disabled }: {
  name: string
  label: string
  onAction: NonNullable<ButtonProps["onClick"]>
  onMore?: ButtonProps["onClick"]
  danger?: boolean
  disabled?: boolean
}) {
  return (
    <GroupSize.Provider value={undefined}>
      <div data-pf-list-actions className="flex items-center gap-1.5 shrink-0">
        {onMore && (
          <PfIconButton onClick={onMore} aria-label={`更多操作 ${name}`}
            className="text-[var(--pf-muted)] hover:bg-[var(--pf-bg-5)]">
            <DotsThree className="size-5 stroke-[2]" />
          </PfIconButton>
        )}
        <PfButton size="xs" variant={danger ? "danger-soft" : "secondary"}
          aria-label={`${label} ${name}`} disabled={disabled} onClick={onAction}>
          {label}
        </PfButton>
      </div>
    </GroupSize.Provider>
  )
}

export type PfPillButtonVariant = "primary" | "secondary" | "danger"

export interface PfPillButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PfPillButtonVariant
}

const PILL_VARIANT_CLASS: Record<PfPillButtonVariant, string> = {
  primary: "bg-[var(--pf-primary-solid)] text-white font-semibold",
  secondary:
    "bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] hover:bg-[var(--pf-bg-10)] font-medium",
  danger: "bg-[var(--pf-danger-8)] text-[var(--pf-danger)] font-medium",
}

const PILL_BASE_CLASS =
  "inline-flex items-center justify-center gap-1.5 min-h-9 min-w-[80px] px-3 rounded-full pf-fs-14 leading-tight whitespace-nowrap shrink-0 pf-press cursor-pointer disabled:cursor-default disabled:bg-[var(--pf-bg-5)] disabled:text-[var(--pf-i-55)]"

/** 顶栏与紧凑区域的胶囊按钮，左右尺寸完全一致 */
export const PfPillButton = forwardRef<HTMLButtonElement, PfPillButtonProps>(
  function PfPillButton(
    { variant = "primary", className, type = "button", ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={`${PILL_BASE_CLASS} ${PILL_VARIANT_CLASS[variant]} ${className ?? ""}`}
        {...rest}
      />
    )
  },
)

export interface FlipToggleRowProps {
  flipX: boolean
  flipY: boolean
  onToggleX: () => void
  onToggleY: () => void
  showX?: boolean
  showY?: boolean
  disabled?: boolean
  className?: string
}

const FLIP_BUTTON_BASE =
  "flex-1 h-10 rounded-xl pf-fs-12 flex items-center justify-center gap-1.5"

/** 照片 / 景深 / 视频编辑页共用的水平、垂直翻转按钮行 */
export function FlipToggleRow({
  flipX,
  flipY,
  onToggleX,
  onToggleY,
  showX = true,
  showY = true,
  disabled = false,
  className,
}: FlipToggleRowProps) {
  if (!showX && !showY) return null
  const stateClass = disabled
    ? "opacity-45 cursor-not-allowed"
    : "pf-press cursor-pointer"
  const tone = (on: boolean) =>
    on
      ? "bg-[var(--pf-primary-solid)] text-white font-semibold"
      : "bg-[var(--pf-bg-5)] text-[var(--pf-i-60)] font-medium"

  return (
    <div className={`flex items-center gap-2 ${className ?? ""}`}>
      {showX && (
        <button aria-label="水平翻转"
          type="button"
          disabled={disabled}
          aria-pressed={flipX}
          onClick={onToggleX}
          className={`${FLIP_BUTTON_BASE} ${tone(flipX)} ${stateClass}`}
        >
          <FlipHorizontal className="w-4 h-4 shrink-0" />
          左右翻
        </button>
      )}
      {showY && (
        <button aria-label="垂直翻转"
          type="button"
          disabled={disabled}
          aria-pressed={flipY}
          onClick={onToggleY}
          className={`${FLIP_BUTTON_BASE} ${tone(flipY)} ${stateClass}`}
        >
          <FlipVertical className="w-4 h-4 shrink-0" />
          上下翻
        </button>
      )}
    </div>
  )
}
