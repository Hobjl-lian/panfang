import { forwardRef } from "react"
import type { ButtonHTMLAttributes } from "react"
import { FlipHorizontal, FlipVertical } from "@phosphor-icons/react"

/** 块级按钮的视觉层级 */
export type PfButtonVariant = "primary" | "secondary" | "danger" | "danger-soft" | "primary-soft" | "inverse"

/** lg 用于底部主操作，md 用于常规操作，sm 用于紧凑操作 */
export type PfButtonSize = "lg" | "md" | "sm"

export interface PfButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PfButtonVariant
  size?: PfButtonSize
  fullWidth?: boolean
}

const CONTENT_CLASS = "inline-flex items-center justify-center gap-2"

export const PF_LARGE_ACTION_CLASS =
  `${CONTENT_CLASS} box-border min-h-[52px] min-w-0 rounded-full px-2 py-2 text-center pf-fs-16 font-semibold leading-tight whitespace-normal [overflow-wrap:anywhere] [&>svg]:size-4 [&>svg]:shrink-0`

const SIZE_CLASS: Record<PfButtonSize, string> = {
  lg: PF_LARGE_ACTION_CLASS,
  md: "h-12 rounded-2xl pf-fs-15",
  sm: "h-11 rounded-2xl pf-fs-14",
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
  "select-none transition-all active:scale-[0.98] cursor-pointer disabled:cursor-default disabled:bg-[var(--pf-bg-5)] disabled:text-[var(--pf-i-25)] disabled:shadow-none disabled:active:scale-100"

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
    return (
      <button
        ref={ref}
        type={type}
        className={`${BASE_CLASS} ${SIZE_CLASS[size]} ${VARIANT_CLASS[variant]} ${
          size === "lg"
            ? ""
            : `${CONTENT_CLASS} whitespace-nowrap ${
                variant === "primary" || variant === "danger" || variant === "inverse"
                  ? "font-semibold"
                  : "font-medium"
              }`
        } ${
          fullWidth ? "w-full" : ""
        } ${className ?? ""}`}
        {...rest}
      />
    )
  },
)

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
  "inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-full pf-fs-13 whitespace-nowrap shrink-0 active:scale-95 transition-all cursor-pointer disabled:cursor-default disabled:bg-[var(--pf-bg-5)] disabled:text-[var(--pf-i-25)] disabled:active:scale-100"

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
  "flex-1 h-10 rounded-xl pf-fs-12 transition-all flex items-center justify-center gap-1.5"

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
    : "active:scale-95 cursor-pointer"
  const tone = (on: boolean) =>
    on
      ? "bg-[var(--pf-primary-solid)] text-white font-semibold"
      : "bg-[var(--pf-bg-5)] text-[var(--pf-i-60)] font-medium"

  return (
    <div className={`flex items-center gap-2 ${className ?? ""}`}>
      {showX && (
        <button
          type="button"
          disabled={disabled}
          aria-pressed={flipX}
          onClick={onToggleX}
          className={`${FLIP_BUTTON_BASE} ${tone(flipX)} ${stateClass}`}
        >
          <FlipHorizontal className="w-4 h-4 shrink-0" />
          水平翻转
        </button>
      )}
      {showY && (
        <button
          type="button"
          disabled={disabled}
          aria-pressed={flipY}
          onClick={onToggleY}
          className={`${FLIP_BUTTON_BASE} ${tone(flipY)} ${stateClass}`}
        >
          <FlipVertical className="w-4 h-4 shrink-0" />
          垂直翻转
        </button>
      )}
    </div>
  )
}
