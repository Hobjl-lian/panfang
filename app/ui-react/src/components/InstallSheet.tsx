import { Check, MagnifyingGlass, WarningCircle, Watch } from "@phosphor-icons/react"
import { PfButton, PfPillButton } from "./Button"

export type InstallSheetPhase = "idle" | "installing" | "done" | "error"

const ERROR_ACTION_CLASS = "min-w-0 rounded-full! px-2"

export interface InstallRecoveryAction {
  kind: "install" | "connect" | "manage" | "bind"
  label: string
  run: () => void
}

export interface InstallSheetProps {
  phase: InstallSheetPhase
  title: string
  statusText: string
  progress: number
  etaText?: string | null
  kind?: "watchface" | "quickapp"
  error?: string | null
  errorHint?: string | null
  stoppable?: boolean
  stopRequested?: boolean
  onRequestStop?: () => void
  canStallCancel?: boolean
  onStallCancel?: () => void
  nextActionLabel?: string | null
  onNextAction?: () => void
  recovery?: InstallRecoveryAction
  onSmartDiag?: () => void
  onClose: () => void
}

/** 表盘与快应用共用的全屏安装托盘 */
export function InstallSheet({
  phase,
  title,
  statusText,
  progress,
  etaText,
  kind = "watchface",
  error,
  errorHint,
  stoppable = false,
  stopRequested = false,
  onRequestStop,
  canStallCancel = false,
  onStallCancel,
  nextActionLabel,
  onNextAction,
  recovery,
  onSmartDiag,
  onClose,
}: InstallSheetProps) {
  if (phase === "idle") return null

  const pct = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(progress) ? progress : 0)),
  )
  const barWidth = phase === "done" ? 100 : pct
  const barClass =
    phase === "done"
      ? "bg-[var(--pf-ok)]"
      : phase === "error"
        ? "bg-[var(--pf-danger-solid)]"
        : "bg-[var(--pf-primary-solid)]"
  const badgeClass =
    phase === "done"
      ? "bg-[var(--pf-ok-15)] text-[var(--pf-ok)]"
      : phase === "error"
        ? "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]"
        : "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] ring-4 ring-[var(--pf-primary-10)] animate-pulse"
  const busy = phase === "installing"
  const statusHasPct = statusText.includes("%")
  const showPct = busy && !statusHasPct && pct > 0

  return (
    <div
      className={`pf-mask-in fixed inset-0 z-[120] flex items-end justify-center bg-[var(--pf-mask)] backdrop-blur-[2px] px-4 pb-5 safe-bottom pf-sheet-layer ${
        busy ? "touch-none" : ""
      }`}
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-label={kind === "quickapp" ? "快应用安装" : "表盘安装"}
        data-kind={kind}
        onClick={(event) => event.stopPropagation()}
        className="pf-sheet-in w-full max-w-md bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl max-h-[84vh] overflow-y-auto no-scrollbar px-6 pt-6 pb-6"
      >
        <div className="flex flex-col items-center text-center">
          <div
            className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${badgeClass}`}
          >
            {phase === "installing" ? (
              <Watch className="w-6 h-6" weight="bold" />
            ) : phase === "done" ? (
              <Check className="w-6 h-6" weight="bold" />
            ) : (
              <WarningCircle className="w-6 h-6" weight="bold" />
            )}
          </div>
          <h2 className="mt-3.5 pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight truncate max-w-full">
            {title}
          </h2>
          <p
            aria-live="polite"
            className="mt-1 pf-fs-13 font-medium text-[var(--pf-i-45)] line-clamp-2 max-w-full"
          >
            {statusText}
          </p>
        </div>

        <div className="mt-5 h-1.5 rounded-full bg-[var(--pf-bg-10)] overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${barClass}`}
            style={{ width: `${barWidth}%` }}
          />
        </div>

        {phase === "installing" ? (
          <>
            {showPct || etaText ? (
              <p className="mt-2.5 text-center pf-fs-12 font-medium text-[var(--pf-i-40)] tabular-nums">
                {showPct ? `${pct}%` : ""}
                {showPct && etaText ? "，" : ""}
                {etaText ?? ""}
              </p>
            ) : null}
            {stoppable || canStallCancel ? (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {stoppable ? (
                  <PfPillButton
                    variant="secondary"
                    disabled={stopRequested}
                    onClick={onRequestStop}
                  >
                    {stopRequested ? "已请求停止" : "装完当前就停"}
                  </PfPillButton>
                ) : null}
                {canStallCancel ? (
                  <PfPillButton variant="danger" onClick={onStallCancel}>
                    取消安装
                  </PfPillButton>
                ) : null}
              </div>
            ) : null}
            <p className="mt-4 text-center pf-fs-12 font-normal text-[var(--pf-i-40)]">
              请保持屏幕常亮、勿切后台
            </p>
          </>
        ) : null}

        {phase === "error" ? (
          <>
            {error || errorHint ? (
              <div className="mt-4 rounded-2xl bg-[var(--pf-danger-8)] px-4 py-3 text-center">
                {error ? (
                  <p className="pf-fs-13 font-medium text-[var(--pf-danger)] break-words">
                    {error}
                  </p>
                ) : null}
                {errorHint ? (
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-50)] mt-1 break-words">
                    {errorHint}
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="mt-5 grid gap-2.5">
              {onSmartDiag && (
                <PfButton
                  fullWidth
                  variant={recovery?.kind === "connect" ? "secondary" : "primary"}
                  className={ERROR_ACTION_CLASS}
                  onClick={onSmartDiag}
                >
                  <MagnifyingGlass aria-hidden="true" className="size-4 shrink-0" />一键智能排查
                </PfButton>
              )}
              <div className={`grid gap-2.5 ${recovery ? "grid-cols-2" : "grid-cols-1"}`}>
                <PfButton size="lg" fullWidth variant="secondary" onClick={onClose}>
                  关闭
                </PfButton>
                {recovery && (
                  <PfButton
                    size="lg"
                    fullWidth
                    variant={onSmartDiag && recovery.kind !== "connect" ? "secondary" : "primary"}
                    onClick={recovery.run}
                  >
                    {recovery.label}
                  </PfButton>
                )}
              </div>
            </div>
          </>
        ) : null}

        {phase === "done" && nextActionLabel ? (
          <div className="mt-5 grid grid-cols-2 gap-3">
            <PfButton
              type="button"
              onClick={onClose}
              size="lg" variant="secondary"
            >
              关闭
            </PfButton>
            <PfButton
              type="button"
              onClick={onNextAction}
              size="lg"
            >
              {nextActionLabel}
            </PfButton>
          </div>
        ) : null}
      </div>
    </div>
  )
}
