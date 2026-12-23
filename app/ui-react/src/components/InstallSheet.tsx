import { SheetLayer, SheetPresence } from "./ModalSheet"
import { CaretDown, Check, MagnifyingGlass, WarningCircle, Watch, Info, PuzzlePiece } from "@phosphor-icons/react"
import { PfButton, PfButtonGroup, PfTextButton } from "./Button"

export type InstallSheetPhase = "idle" | "installing" | "done" | "error"


export interface InstallRecoveryAction {
  kind: "install" | "connect" | "manage" | "bind"
  label: string
  run: () => void
}

export interface InstallSheetProps {
  phase: InstallSheetPhase | "notice" | "confirm"
  companion?: { name: string; accept: () => void }
  title: string
  statusText: string
  progress: number
  etaText?: string | null
  kind?: "watchface" | "quickapp" | "plugin" | "device"
  queueCancel?: { pending: boolean; run: () => void }
  onHide?: () => void
  error?: string | null
  errorHint?: string | null
  stoppable?: boolean
  stopRequested?: boolean
  onRequestStop?: () => void
  canStallCancel?: boolean
  onStallCancel?: () => void
  nextActionLabel?: string | null
  onNextAction?: () => void
  guideCard?: {
    steps: { title: string; desc: string }[]
    confirmLabel?: string
  } | null
  recovery?: InstallRecoveryAction
  onSmartDiag?: () => void
  onClose: () => void
}

/** 表盘、快应用与插件共用的全屏安装托盘 */
export function InstallSheet(props: InstallSheetProps) {
  return (
    <SheetPresence>
      {props.phase !== "idle" && <InstallPanel {...props} />}
    </SheetPresence>
  )
}

function InstallPanel({
  exiting,
  phase,
  title,
  statusText,
  progress,
  etaText,
  kind = "watchface",
  companion,
  queueCancel,
  onHide,
  error,
  errorHint,
  stoppable = false,
  stopRequested = false,
  onRequestStop,
  canStallCancel = false,
  onStallCancel,
  nextActionLabel,
  onNextAction,
  guideCard,
  recovery,
  onSmartDiag,
  onClose,
}: InstallSheetProps & { exiting?: boolean }) {

  const pct = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(progress) ? progress : 0)),
  )
  const badgeClass =
    phase === "done"
      ? "bg-[var(--pf-ok-15)] text-[var(--pf-ok)]"
      : phase === "notice" ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
      : phase === "error"
        ? "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]"
        : "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] ring-4 ring-[var(--pf-primary-10)] animate-pulse"
  const InstallIcon = kind === "plugin" ? PuzzlePiece : Watch;
  const busy = phase === "installing"
  const recoveryFirst = recovery?.kind === "connect" || recovery?.kind === "manage"
  const firstLine = error?.split("\n", 1)[0]
  const summary = firstLine && firstLine.length <= 32 && firstLine.trim() && error?.slice(firstLine.length).trim()
    ? firstLine : null
  const statusHasPct = statusText.includes("%")
  const showPct = busy && !statusHasPct && pct > 0

  return (
    <SheetLayer exiting={exiting}
      className={`fixed inset-0 ${kind === "device" || kind === "plugin" ? "z-[104]" : "z-[120]"} flex items-end justify-center bg-[var(--pf-mask)] backdrop-blur-[2px] px-4 pb-5 safe-bottom pf-sheet-layer`}
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-label={companion ? title : {quickapp:"快应用安装",watchface:"表盘安装",plugin:"插件安装",device:"设备安装"}[kind]}
        data-kind={kind}
        onClick={(event) => event.stopPropagation()}
        className="pf-sheet-in w-full max-w-md bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl max-h-[84vh] overflow-y-auto no-scrollbar p-5"
      >
        {companion && (
          <>
            <h3 className="pf-fs-17 font-semibold text-center">{title}</h3>
            <div className="my-4 grid grid-cols-2 gap-3 text-center">
              {[[<Watch size={22}/>, statusText, "安装到设备"], [<PuzzlePiece size={22}/>, companion.name, "安装到盘坊"]].map(([icon, name, label], i) =>
                <div key={i} className="min-w-0 flex flex-col items-center gap-2">
                  <span className="shrink-0 grid place-items-center rounded-xl size-10 bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">{icon}</span>
                  <div className="min-w-0 flex-1"><div className="pf-fs-15 font-medium break-all">{name}</div><div className="pf-note">{label}</div></div>
                </div>)}
            </div>
            <p className="pf-note text-center">安装后将打开插件详情</p>
            {error && <p role="alert" className="mt-3 text-center text-[var(--pf-danger)] pf-fs-14 break-words">{error}</p>}
            <PfButtonGroup columns={2} className="mt-5">
              <PfButton variant="secondary" onClick={onClose}>取消</PfButton>
              <PfButton onClick={companion.accept}>{error ? "重试" : "一起安装"}</PfButton>
            </PfButtonGroup>
          </>
        )}
        {!companion && <div className="flex flex-col items-center text-center">
          <div
            className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${badgeClass}`}
          >
            {phase === "installing" ? (
              <InstallIcon className="w-6 h-6" weight="bold" />
            ) : phase === "notice" ? (
              <Info className="w-6 h-6" weight="bold" />
            ) : phase === "done" ? (
              <Check className="pf-complete w-6 h-6" weight="bold" />
            ) : (
              <WarningCircle className="w-6 h-6" weight="bold" />
            )}
          </div>
          <h2 className="mt-3.5 pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight text-center [overflow-wrap:anywhere] max-w-full">
            {title}
          </h2>
          <p
            aria-live="polite"
            className="mt-1 pf-fs-13 font-medium text-[var(--pf-muted)] text-center [overflow-wrap:anywhere] max-w-full"
          >
            {statusText}
          </p>
        </div>}

        {(busy || phase === "done") && <div className="pf-progress" data-done={!busy} aria-hidden={!busy}>
          <div role={busy ? "progressbar" : undefined} aria-label="安装进度" aria-valuenow={pct > 0 ? pct : undefined} className="h-1.5 rounded-full bg-[var(--pf-bg-10)] overflow-hidden">
            <div
              data-pending={busy && !pct}
              className="pf-progress-fill h-full rounded-full bg-[var(--pf-primary-solid)]"
              style={{ transform: busy && !pct ? undefined : `scaleX(${busy ? pct / 100 : 1})` }}
            />
          </div>
        </div>}

        {phase === "installing" ? (
          <>
            {showPct || etaText ? (
              <p className="mt-2.5 text-center pf-fs-12 font-medium text-[var(--pf-muted)] tabular-nums">
                {showPct ? `${pct}%` : ""}
                {showPct && etaText ? "，" : ""}
                {etaText ?? ""}
              </p>
            ) : null}
            {(stoppable || canStallCancel) && (
              <p className="pf-note mt-3 text-center">
                {stoppable && "停止会等当前项装完。"}
                {canStallCancel && "取消会中断当前安装。"}
              </p>
            )}
            {stoppable || canStallCancel ? (
              <PfButtonGroup columns={stoppable && canStallCancel ? 2 : 1} className="mt-4">
                {stoppable && (
                  <PfButton variant="secondary" disabled={stopRequested} onClick={onRequestStop}>
                    {stopRequested ? "停止中" : "停止"}
                  </PfButton>
                )}
                {canStallCancel && (
                  <PfButton aria-label="取消当前安装" variant="danger-soft" onClick={onStallCancel}>取消</PfButton>
                )}
              </PfButtonGroup>
            ) : null}
            {queueCancel && (
              <PfButton className="mt-4" fullWidth variant="secondary" disabled={queueCancel.pending} onClick={queueCancel.run}>
                {queueCancel.pending ? "正在取消" : "取消排队"}
              </PfButton>
            )}
            {onHide && <PfTextButton className="mt-2 w-full" onClick={onHide}>收起</PfTextButton>}
            <p className="mt-4 text-center pf-fs-12 font-normal text-[var(--pf-muted)]">
              请保持屏幕亮起，留在盘坊
            </p>
          </>
        ) : null}

        {phase === "notice" && <PfButton className="mt-5" fullWidth onClick={onClose}>知道了</PfButton>}
        {phase === "error" ? (
          <>
            {error || errorHint ? (
              <div className="mt-4 rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3.5">
                {error ? (
                  error.length > 64 || error.includes("\n") ? (
                    <details className="group pf-fs-14 [overflow-wrap:anywhere]">
                      <summary className="inline-flex w-full list-none items-center justify-center gap-1.5 cursor-pointer py-1 font-medium leading-relaxed text-[var(--pf-ink)] [&::-webkit-details-marker]:hidden">
                        <span className="text-balance">{summary ? `${summary} · 错误详情` : "查看错误详情"}</span>
                        <CaretDown aria-hidden="true" className="size-4 shrink-0 text-[var(--pf-muted)] transition-transform group-open:rotate-180" weight="bold" />
                      </summary>
                      <p tabIndex={0} className="mt-2 max-h-[24vh] overflow-y-auto overscroll-contain select-text whitespace-pre-wrap pt-1 text-left pf-fs-13 leading-relaxed text-[var(--pf-i-75)]">{summary ? error?.slice(summary.length + 1) : error}</p>
                    </details>
                  ) : <p role="alert" className={`pf-fs-14 leading-relaxed [overflow-wrap:anywhere] ${error.length > 22 ? "text-left" : "text-center text-balance"}`}>{error}</p>
                ) : null}
                {errorHint ? (
                  <p className={`pf-note mt-2 break-words leading-relaxed ${errorHint.length > 22 || errorHint.includes("\n") ? "text-left whitespace-pre-line" : "text-center text-balance"}`}>
                    {errorHint}
                  </p>
                ) : null}
              </div>
            ) : null}
            <PfButtonGroup columns={onSmartDiag && recovery ? 2 : 1} className="mt-5">
              {onSmartDiag && !recoveryFirst && (
                <PfButton aria-label="智能排查" onClick={onSmartDiag}><MagnifyingGlass aria-hidden="true" />排查</PfButton>
              )}
              {recovery && (
                <PfButton variant={onSmartDiag && !recoveryFirst ? "secondary" : "primary"}
                  onClick={recovery.run}>{recovery.label}</PfButton>
              )}
              {onSmartDiag && recoveryFirst && (
                <PfButton aria-label="智能排查" variant="secondary" onClick={onSmartDiag}><MagnifyingGlass aria-hidden="true" />排查</PfButton>
              )}
              {!onSmartDiag && !recovery && <PfButton onClick={onClose}>关闭</PfButton>}
            </PfButtonGroup>
            {(onSmartDiag || recovery) && <PfTextButton className="mt-2 w-full" onClick={onClose}>关闭</PfTextButton>}
          </>
        ) : null}

        {phase === "done" && guideCard ? (
          <div className="mt-4">
            <div className="rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3.5 text-left space-y-3">
              {guideCard.steps.map((step, i) => (
                <div key={step.title} className="flex items-start gap-2.5">
                  <span className="mt-0.5 size-5 shrink-0 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-11 font-semibold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="pf-fs-13 font-semibold text-[var(--pf-ink)] leading-snug">
                      {step.title}
                    </p>
                    <p className="mt-0.5 pf-fs-12 text-[var(--pf-muted)] leading-relaxed">
                      {step.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
            <PfButton fullWidth size="md" className="mt-5" onClick={onClose}>
              {guideCard.confirmLabel ?? "知道了"}
            </PfButton>
          </div>
        ) : phase === "done" && nextActionLabel ? (
          <div className="mt-5">
            <p className="pf-note text-center mb-2">现在可以{nextActionLabel}</p>
            <PfButtonGroup columns={2}>
              <PfButton aria-label={nextActionLabel} onClick={onNextAction}>制作</PfButton>
              <PfButton onClick={onClose} variant="secondary">关闭</PfButton>
            </PfButtonGroup>
          </div>
        ) : null}
      </div>
    </SheetLayer>
  )
}
