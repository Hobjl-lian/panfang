import { createContext, forwardRef, useContext, type ReactNode } from "react"
import type { ButtonHTMLAttributes, InputHTMLAttributes } from "react"
import { Check, DotsThree, FlipHorizontal, FlipVertical, X } from "@phosphor-icons/react"

/** 块级按钮的视觉层级 */
export type PfButtonVariant = "owned" | "primary" | "update" | "secondary" | "danger" | "danger-soft" | "primary-soft" | "gold-soft" | "inverse"

/** lg 用于底部主操作，md 用于常规操作，card 用于卡内操作，media 与素材缩略图等高，sm 用于紧凑操作，xs 用于列表行和卡片标题操作 */
export type PfButtonSize = "lg" | "md" | "card" | "sm" | "xs" | "media"

export interface PfButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PfButtonVariant
  size?: PfButtonSize
  fullWidth?: boolean
}

const CONTENT_CLASS = "inline-flex items-center justify-center gap-2 px-3 py-1 text-center leading-tight whitespace-normal [overflow-wrap:anywhere] [&>svg]:size-4 [&>svg]:shrink-0"
const PILL_CLASS = `${CONTENT_CLASS} rounded-full font-semibold`
export const PF_LARGE_ACTION_CLASS = `${PILL_CLASS} min-h-[52px] min-w-[104px] pf-fs-16`

const SIZE_CLASS: Record<PfButtonSize, string> = {
  // 视觉尺寸沿用管理页卸载按钮，纵向扩展点击区域。
  xs: "relative inline-flex shrink-0 items-center justify-center min-h-8 min-w-16 px-3 rounded-full pf-fs-12 font-medium leading-tight whitespace-nowrap after:absolute after:inset-x-0 after:-inset-y-1.5",
  lg: PF_LARGE_ACTION_CLASS,
  md: `${CONTENT_CLASS} min-h-11 min-w-[92px] rounded-[14px] font-semibold pf-fs-15`,
  card: `${CONTENT_CLASS} min-h-11 min-w-[84px] rounded-[14px] border-2 border-transparent bg-clip-padding font-medium pf-fs-14`,
  media: `${PILL_CLASS} h-11 min-w-[88px] pf-fs-14`,
  sm: `${PILL_CLASS} pf-compact-action pf-fs-14`,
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
      <div data-pf-button-group={size} className={`grid auto-rows-fr items-stretch ${columns === 2 ? "grid-cols-2 gap-2" : "grid-cols-1 gap-3"} ${className}`}>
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

export function PfTextButton({ type = "button", tone = "primary", className = "", ...props }: ButtonProps & { tone?: "primary" | "danger" }) {
  const toneClass = tone === "danger" ? "text-[var(--pf-danger)]" : "text-[var(--pf-primary)]"
  return <button type={type} className={`pf-press inline-flex min-h-11 items-center justify-center gap-1.5 px-2 pf-fs-14 font-medium ${toneClass} active:opacity-60 disabled:opacity-50 cursor-pointer ${className}`} {...props} />
}

export function PfCheckbox({ children, style, className = "", ...input }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label style={style} className={"flex min-h-12 items-center gap-3 leading-relaxed [overflow-wrap:anywhere] " +
      (input.disabled ? "opacity-50 cursor-default " : "cursor-pointer ") + className}>
      <input {...input} type="checkbox" className="sr-only peer" />
      <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-[6px] border border-[var(--pf-i-35)] bg-[var(--pf-card)] text-white transition-colors peer-checked:border-[var(--pf-primary)] peer-checked:bg-[var(--pf-primary)] peer-checked:[&>svg]:visible peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--pf-primary)] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[var(--pf-card)]">
        <Check weight="bold" className="invisible size-3.5" />
      </span>
      {children}
    </label>
  )
}

export function PfSwitchTrack({ checked }: { checked: boolean }) {
  return (
      <span aria-hidden="true" className={`flex w-[52px] h-[30px] rounded-full p-1 transition-colors ${checked ? "bg-[var(--pf-ok-solid)]" : "bg-[var(--pf-bg-10)]"}`}>
        <span className={`size-[22px] rounded-full bg-white shadow-xs transition-transform ${checked ? "translate-x-[22px]" : ""}`} />
      </span>
  )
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
      <PfSwitchTrack checked={checked} />
    </button>
  )
}

const VARIANT_CLASS: Record<PfButtonVariant, string> = {
  owned: "bg-[#08765a] text-white",
  primary: "bg-[var(--pf-primary-solid)] text-white",
  update: "bg-[var(--pf-update-bg)] text-[var(--pf-update-ink)]",
  secondary:
    "bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] hover:bg-[var(--pf-bg-10)]",
  danger: "bg-[var(--pf-danger-solid)] text-white",
  "danger-soft":
    "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]",
  "primary-soft":
    "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]",
  "gold-soft": "bg-[var(--pf-gold-soft)] text-[var(--pf-gold-ink)]",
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
    const isSoftDisabled = rest["aria-disabled"] === true || rest["aria-disabled"] === "true"
    const toneClass = isSoftDisabled
      ? "bg-[var(--pf-bg-5)] text-[var(--pf-i-55)] shadow-none"
      : VARIANT_CLASS[variant]
    return (
      <button
        ref={ref}
        type={type}
        data-pf-size={groupSize ?? size}
        data-pf-variant={variant}
        className={`${BASE_CLASS} ${SIZE_CLASS[groupSize ?? size]} ${toneClass} ${fullWidth || groupSize ? "w-full" : ""} ${className ?? ""}`}
        {...rest}
      />
    )
  },
)

export type PfListActionVariant = "owned" | "primary" | "update" | "secondary" | "danger-soft" | "primary-soft" | "gold-soft"

/** 列表行右侧操作区：仅允许 xs 文字按钮与可选「⋯」图标，禁止外部混拼其他尺寸。 */
export function PfListActions({
  name,
  label,
  onAction,
  onMore,
  variant,
  danger,
  disabled,
  softDisabled,
  moreDisabled,
  title,
  className = "",
}: {
  name: string
  label?: string
  onAction?: ButtonProps["onClick"]
  onMore?: ButtonProps["onClick"]
  variant?: PfListActionVariant
  danger?: boolean
  disabled?: boolean
  softDisabled?: boolean
  moreDisabled?: boolean
  title?: string
  className?: string
}) {
  const resolvedVariant: PfListActionVariant = variant ?? (danger ? "danger-soft" : "secondary")
  const onlyMore = !label && !!onMore
  return (
    <GroupSize.Provider value={undefined}>
      <div data-pf-list-actions className={`flex items-center gap-1.5 shrink-0 ${className}`}>
        {onMore && (
          <PfIconButton
            onClick={onMore}
            disabled={moreDisabled}
            aria-label={`更多操作 ${name}`}
            className={`text-[var(--pf-muted)] hover:bg-[var(--pf-bg-5)] ${onlyMore ? "-mr-2" : ""}`}
          >
            <DotsThree className="size-5 stroke-[2]" />
          </PfIconButton>
        )}
        {label && onAction && (
          <PfButton
            size="xs"
            variant={resolvedVariant}
            aria-label={`${label} ${name}`}
            aria-disabled={softDisabled || undefined}
            disabled={disabled}
            title={title}
            onClick={onAction}
          >
            {label}
          </PfButton>
        )}
      </div>
    </GroupSize.Provider>
  )
}

export type PfPillButtonVariant = "primary" | "primary-soft" | "secondary" | "danger"

export interface PfPillButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PfPillButtonVariant
}

const PILL_VARIANT_CLASS: Record<PfPillButtonVariant, string> = {
  primary: "bg-[var(--pf-primary-solid)] text-white",
  "primary-soft": "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]",
  secondary:
    "bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] hover:bg-[var(--pf-bg-10)]",
  danger: "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]",
}

// 顶栏及紧凑操作统一胶囊规格：视觉 34px 高、上下透明热区保 44px 触控区，统一 13px 半粗与圆角。
const PILL_BASE_CLASS =
  "relative inline-flex items-center justify-center gap-1.5 h-[34px] min-w-[60px] px-3.5 rounded-full pf-fs-13 font-semibold leading-none whitespace-nowrap shrink-0 pf-press cursor-pointer [&>svg]:size-3.5 [&>svg]:shrink-0 after:absolute after:inset-x-0 after:-inset-y-1.5 disabled:cursor-default disabled:bg-[var(--pf-bg-5)] disabled:text-[var(--pf-i-55)]"

/** 顶栏与紧凑区域的唯一胶囊按钮，全站统一高度、字号、圆角与语义配色 */
export const PfPillButton = forwardRef<HTMLButtonElement, PfPillButtonProps>(
  function PfPillButton(
    { variant = "primary", className, type = "button", ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        data-pf-pill={variant}
        className={`${PILL_BASE_CLASS} ${PILL_VARIANT_CLASS[variant]} ${className ?? ""}`}
        {...rest}
      />
    )
  },
)

/** 弹窗右上角统一关闭钮：视觉 36px 灰底圆钮，保留 44px 触控热区 */
export function SheetCloseButton({
  className = "",
  "aria-label": ariaLabel = "关闭",
  ...props
}: ButtonProps & { "aria-label"?: string }) {
  return (
    <PfIconButton
      compact
      aria-label={ariaLabel}
      className={`bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] ${className}`}
      {...props}
    >
      <X aria-hidden="true" className="size-4" weight="bold" />
    </PfIconButton>
  )
}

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
  "flex-1 min-w-11 h-11 rounded-xl pf-fs-12 flex items-center justify-center gap-1.5"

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
