import { Check, WarningCircle, Watch } from "@phosphor-icons/react"
import { PfPillButton } from "./Button"

export type InstallSheetPhase = "idle" | "installing" | "done" | "error"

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
  retryLabel?: string
  onRetry?: () => void
  onExportDiag?: () => void
  diagBusy?: boolean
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
  retryLabel = "重试",
  onRetry,
  onExportDiag,
  diagBusy = false,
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
              请勿退出应用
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
            {onRetry ? (
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-12 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-15 font-medium active:scale-[0.98] transition-all flex items-center justify-center cursor-pointer"
                >
                  关闭
                </button>
                <button
                  type="button"
                  onClick={onRetry}
                  className="h-12 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-15 font-semibold active:scale-[0.98] transition-all flex items-center justify-center cursor-pointer"
                >
                  {retryLabel}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="mt-5 w-full h-12 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-15 font-medium active:scale-[0.98] transition-all flex items-center justify-center cursor-pointer"
              >
                关闭
              </button>
            )}
            {onExportDiag ? (
              <div className="mt-2 flex justify-center">
                <button
                  type="button"
                  disabled={diagBusy}
                  onClick={onExportDiag}
                  className="py-2 px-3 pf-fs-12 font-medium text-[var(--pf-i-45)] active:opacity-60 cursor-pointer disabled:opacity-50"
                >
                  {diagBusy ? "正在导出日志…" : "多次失败？导出诊断日志"}
                </button>
              </div>
            ) : null}
          </>
        ) : null}

        {phase === "done" && nextActionLabel ? (
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-12 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-15 font-medium active:scale-[0.98] transition-all flex items-center justify-center cursor-pointer"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={onNextAction}
              className="h-12 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-15 font-semibold active:scale-[0.98] transition-all flex items-center justify-center cursor-pointer"
            >
              {nextActionLabel}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
