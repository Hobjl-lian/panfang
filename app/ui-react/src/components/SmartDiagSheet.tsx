import {
  ArrowClockwise, ArrowSquareOut, Bluetooth, CaretDown, ChatCircleText, Check, CircleNotch, Clock,
  CopySimple, DownloadSimple, GearSix, Package, WarningCircle, XCircle,
} from "@phosphor-icons/react"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { DIAG_FEEDBACK_NOTE_MAX_LENGTH, getDiagTicket, sendDiagFeedback, type DiagTicket, type SavedDiagTicket } from "../smartDiag"
import { PfButton, PfIconButton, SheetCloseButton } from "./Button"
import { BottomSheet } from "./ModalSheet"

const PROGRESS_STEPS = ["正在检查设备状态", "正在分析失败原因", "正在生成解决步骤"]
const TICKET_STATUSES = {
  waiting_human: { label: "系统正在跟进", Icon: Clock },
  human_replied: { label: "有新的处理进展", Icon: ChatCircleText },
  solved: { label: "该排查单已标记解决", Icon: Check },
  ignored: { label: "该排查单已关闭", Icon: XCircle },
}
const TRANSFERRING_STATUS = { label: "正在转交技术支持…", Icon: CircleNotch }
const DEFAULT_AFDIAN_URL = "https://afdian.com/a/Hobjl"
const ACTION_LABELS = {
  check_update: { text: "更新", label: "检查更新" },
  open_bt_settings: { text: "蓝牙", label: "打开蓝牙设置" },
  open_app_settings: { text: "权限", label: "去开启应用权限" },
  retry_connect: { text: "重连", label: "重新连接" },
  retry_install: { text: "重装", label: "重新安装" },
}
type Action = keyof typeof ACTION_LABELS

interface SmartDiagSheetProps {
  open: boolean
  onClose: () => void
  result: Promise<DiagTicket | null>
  startedAt: number
  savedTicket?: SavedDiagTicket
  /** 后台已经拿到的结果（顶部横幅点进来时带过来）：直接展示，不再 await result 重复请求 */
  initialTicket?: DiagTicket | null
  xiaomiRecovery?: { hint: string; busy: boolean; onReimport: () => void }
  actions: Partial<Record<Action, () => void>>
  onOpenLink: (url: string) => Promise<void>
  onCopyOffline: () => void
  onExportOffline: () => void
  offlineText: string | null
  exportBusy: boolean
  notify: (message: string, kind?: "success" | "info" | "error") => void
}

export default function SmartDiagSheet({
  open,
  onClose,
  result,
  startedAt,
  savedTicket,
  initialTicket,
  xiaomiRecovery,
  actions,
  onOpenLink,
  onCopyOffline,
  onExportOffline,
  offlineText,
  exportBusy,
  notify,
}: SmartDiagSheetProps) {
  const titleId = useId()
  const noteId = useId()
  const feedbackNote = useRef<HTMLTextAreaElement>(null)
  const copyOfflineButton = useRef<HTMLButtonElement>(null)
  const isOpen = useRef(false)
  const [loading, setLoading] = useState(initialTicket === undefined)
  const [progress, setProgress] = useState(0)
  const [canSwitchOffline, setCanSwitchOffline] = useState(false)
  const [offline, setOffline] = useState(false)
  const [ticket, setTicket] = useState<DiagTicket | null>(initialTicket ?? null)
  const [activity, setActivity] = useState<"refresh" | "solve" | "escalate" | null>(null)
  const [feedbackDraft, setFeedbackDraft] = useState<{ code: string; note: string } | null>(null)
  const [tipsOpen, setTipsOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savedCode = savedTicket?.code

  useLayoutEffect(() => {
    isOpen.current = open
    if (!open) return
    return () => { isOpen.current = false }
  }, [open])

  useEffect(() => {
    if (initialTicket !== undefined) return
    let active = true
    void result.then(data => {
      if (!active) return
      setTicket(data)
      if (!data && savedCode) setError("暂时查不到上次排查结果，请稍后再试。")
      setLoading(false)
    })
    return () => { active = false }
  }, [initialTicket, result, savedCode])

  useEffect(() => {
    if (!open || !loading || offline) return
    const elapsed = Date.now() - startedAt
    const escape = window.setTimeout(() => setCanSwitchOffline(true), Math.max(0, 6000 - elapsed))
    const analysis = window.setTimeout(() => setProgress(1), Math.max(0, 1500 - elapsed))
    const steps = window.setTimeout(() => setProgress(2), Math.max(0, 6500 - elapsed))
    return () => {
      window.clearTimeout(escape)
      window.clearTimeout(analysis)
      window.clearTimeout(steps)
    }
  }, [open, loading, offline, startedAt])

  useLayoutEffect(() => {
    if (offline && open) copyOfflineButton.current?.focus({ preventScroll: true })
  }, [offline, open])

  // 排查页打开时接收处理进展，避免覆盖刚提交的用户反馈。
  useEffect(() => {
    if (!open || !ticket || activity || offline || ["solved", "ignored"].includes(ticket.status)) return
    let stopped = false
    let timer: number
    const poll = async () => {
      try {
        if (!document.hidden) {
          const latest = await getDiagTicket(ticket.ticket_code, ticket.access_token ?? savedTicket?.accessToken)
          if (!stopped && JSON.stringify(ticket) !== JSON.stringify(latest)) setTicket(latest)
        }
      } catch {
        // 保留已有建议，网络恢复后继续刷新。
      }
      if (!stopped) timer = window.setTimeout(poll, 30000)
    }
    timer = window.setTimeout(poll, 15000)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [open, ticket, activity, offline, savedTicket?.accessToken])

  const refresh = async (code: string) => {
    setError(null)
    setActivity("refresh")
    try {
      setTicket(await getDiagTicket(code, ticket?.access_token ?? savedTicket?.accessToken))
      if (isOpen.current) notify("已刷新处理进度", "info")
    } catch {
      setError("暂时查不到处理进度，请稍后再试。")
    } finally {
      setActivity(null)
    }
  }

  const feedback = async (code: string, helpful: boolean, note?: string) => {
    setError(null)
    setActivity(helpful ? "solve" : "escalate")
    try {
      setTicket(await sendDiagFeedback(code, helpful, ticket?.access_token ?? savedTicket?.accessToken, note))
      setFeedbackDraft(null)
      if (helpful && isOpen.current) {
        notify("很高兴问题解决了，谢谢你的反馈")
        onClose()
      }
    } catch {
      setError("反馈暂未提交，请稍后再试。")
    } finally {
      setActivity(null)
    }
  }

  const draft = ticket && feedbackDraft?.code === ticket.ticket_code ? feedbackDraft : null
  const draftCode = draft?.code
  useLayoutEffect(() => {
    if (open && draftCode) feedbackNote.current?.focus()
  }, [open, draftCode])
  const unresolvedFeedback = ticket && (draft ? (
    <div className="grid gap-2 text-left">
      <label htmlFor={noteId} className="pf-fs-14 leading-relaxed">
        你试过哪些步骤，重试后遇到了什么？（选填）
      </label>
      <textarea
        ref={feedbackNote}
        id={noteId}
        rows={3}
        maxLength={DIAG_FEEDBACK_NOTE_MAX_LENGTH}
        value={draft.note}
        disabled={activity !== null}
        onChange={event => setFeedbackDraft({ code: ticket.ticket_code, note: event.target.value })}
        placeholder="例如，重新连接后可以下载，但手表还是没有显示新表盘。"
        className="w-full resize-y rounded-xl bg-[var(--pf-bg-5)] px-3 py-2.5 pf-fs-14 leading-relaxed placeholder:text-[var(--pf-muted)] focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
      />
      <PfButton fullWidth variant="secondary" disabled={activity !== null}
        onClick={() => void feedback(ticket.ticket_code, false, draft.note)}>
        {activity === "escalate" ? "提交中" : "提交反馈"}
      </PfButton>
    </div>
  ) : (
    <PfButton fullWidth variant="secondary" disabled={activity !== null}
      onClick={() => { setError(null); setFeedbackDraft({ code: ticket.ticket_code, note: "" }) }}>
      仍未解决，继续排查
    </PfButton>
  ))

  const copyCode = async (code: string, url?: string) => {
    setError(null)
    try {
      await navigator.clipboard.writeText(`#${code}`)
      if (isOpen.current) notify("排查码已复制")
    } catch {
      if (isOpen.current) notify("未能复制，请长按排查码手动复制。", "info")
    }
    if (url === undefined || !isOpen.current) return
    const allowed = url.startsWith("https://afdian.com/") || url.startsWith("https://ifdian.net/")
    try {
      await onOpenLink(allowed ? url : DEFAULT_AFDIAN_URL)
    } catch {
      setError("暂时打不开爱发电，请稍后再试。")
    }
  }

  const transferring = activity === "escalate"
  const ticketStatus = transferring
    ? TRANSFERRING_STATUS
    : ticket && ticket.status !== "auto_answered" ? TICKET_STATUSES[ticket.status] : null
  const isWaitingHuman = transferring || ticket?.status === "waiting_human"
  const isHumanReplied = !transferring && ticket?.status === "human_replied"
  const replyText = (ticket?.human_reply || ticket?.ai_reply || ticket?.triage_reply || "").trim()
  const hasHumanReply = Boolean(replyText)
  const replyLabel = ticket?.reply_source === "human"
    ? "技术支持回复"
    : ticket?.reply_source === "triage"
      ? "补充排查说明"
      : ticket?.reply_source === "ai"
        ? "智能排查回复"
        : "技术支持回复"
  const needsMoreEvidence = !transferring && ticket?.triage_state === "needs_evidence"
  const showOffline = offline || (!loading && !ticket && !savedCode)

  return (
    <BottomSheet open={open} onClose={onClose} zIndexClass="z-[140]" maxWidthClass="max-w-md" labelledBy={titleId}>
      <div className="min-h-0 flex flex-col text-center">
        <header className="grid shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 px-4 pt-4 pb-3">
          <span aria-hidden="true" className="w-11" />
          <h2 id={titleId} className="text-center pf-fs-17 font-semibold leading-tight tracking-tight text-[var(--pf-ink)]">智能排查</h2>
          <SheetCloseButton aria-label="关闭智能排查" onClick={onClose} className="focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]" />
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-5 text-center pf-fs-14 leading-relaxed text-[var(--pf-ink)] [overflow-wrap:anywhere]">
          {xiaomiRecovery && (
            <div className="mb-3.5 grid gap-3 rounded-2xl bg-[var(--pf-bg-5)] p-4 text-center">
              <p className="text-balance text-[var(--pf-i-75)]">{xiaomiRecovery.hint}</p>
              <PfButton fullWidth variant="primary-soft" disabled={xiaomiRecovery.busy} onClick={xiaomiRecovery.onReimport}>
                {xiaomiRecovery.busy ? "同步中" : "同步设备"}
              </PfButton>
            </div>
          )}
          {loading && !offline && (
            savedCode ? (
              <p role="status" className="flex flex-col items-center gap-3 px-4 py-8 text-center font-medium text-[var(--pf-i-75)]">
                <span aria-hidden="true" className="grid size-12 place-items-center rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
                  <CircleNotch className="size-5 motion-safe:animate-spin" weight="bold" />
                </span>
                <span className="text-balance">正在查看上次排查结果…</span>
              </p>
            ) : (
              <>
                <p role="status" className="sr-only">{PROGRESS_STEPS[progress]}</p>
                <div className="flex flex-col items-center px-2 py-3 text-center">
                  <span aria-hidden="true" className="grid size-12 place-items-center rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
                    <CircleNotch className="size-5 motion-safe:animate-spin" weight="bold" />
                  </span>
                  <p className="mt-3 pf-fs-15 font-semibold leading-snug text-[var(--pf-ink)]">
                    {PROGRESS_STEPS[progress]}
                  </p>
                  <ol role="list" className="mt-4 flex w-full list-none flex-col items-center gap-2">
                    {PROGRESS_STEPS.map((step, index) => (
                      <li key={step} aria-current={index === progress ? "step" : undefined}
                        className={`inline-flex items-center justify-center gap-2 pf-fs-13 leading-snug ${index === progress ? "font-medium text-[var(--pf-ink)]" : index < progress ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-60)]"}`}>
                        <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-full pf-fs-11 font-semibold tabular-nums ${index <= progress ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "bg-[var(--pf-card)] text-[var(--pf-i-60)]"}`}>
                          {index < progress ? <Check className="size-3" weight="bold" />
                            : index === progress ? <CircleNotch className="size-3 motion-safe:animate-spin" weight="bold" />
                            : index + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
                <p className="mt-3 text-center pf-fs-12 text-[var(--pf-i-60)] text-balance">
                  仅上传已脱敏的运行日志用于排查，不包含照片与账号密码
                </p>
              </>
            )
          )}
          {loading && !offline && canSwitchOffline && (
            <div className="mt-3 flex justify-center">
              <PfButton aria-label="切换到离线排查" size="sm" variant="secondary" className="px-4"
                onClick={() => { setError(null); setOffline(true) }}>
                离线
              </PfButton>
            </div>
          )}

          {showOffline && (
            <div className="grid grid-cols-1 gap-3 text-center">
              <div className="mb-1 flex flex-col items-center gap-2 px-3 pt-1 text-center">
                <span aria-hidden="true" className={`grid size-12 place-items-center rounded-full ${offline ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]"}`}>
                  {offline ? <Package className="size-5" weight="bold" /> : <WarningCircle className="size-5" weight="bold" />}
                </span>
                <p role="status" className="pf-fs-17 font-semibold leading-snug text-balance">
                  {offline ? "离线排查" : "智能排查暂不可用"}
                </p>
                <p className="pf-fs-13 text-[var(--pf-i-70)] text-balance">可将排查信息发给技术支持</p>
              </div>
              <PfButton aria-label="复制排查信息" fullWidth ref={copyOfflineButton} onClick={onCopyOffline}>
                <CopySimple aria-hidden="true" className="size-4 shrink-0" />复制
              </PfButton>
              <PfButton aria-label="导出诊断包" fullWidth variant="secondary" disabled={exportBusy} onClick={onExportOffline}>
                <DownloadSimple aria-hidden="true" className="size-4 shrink-0" />
                {exportBusy ? "导出中" : "导出"}
              </PfButton>
              {offlineText && (
                <textarea readOnly aria-label="排查信息" value={offlineText} rows={5}
                  className="w-full resize-none select-text rounded-xl bg-[var(--pf-bg-5)] p-3 text-left pf-fs-12 leading-relaxed" />
              )}
            </div>
          )}

          {!loading && !offline && !ticket && savedCode && (
            <PfButton fullWidth disabled={activity === "refresh"} onClick={() => void refresh(savedCode)}>
              {activity === "refresh" ? "查询中" : "查进度"}
            </PfButton>
          )}

          {ticket && !offline && (
            <div className="grid grid-cols-1 gap-3">
              {ticket.reused && <p className="text-center pf-fs-13 text-[var(--pf-i-70)]">本次记录与上次相同，已打开原排查单。</p>}
              {ticketStatus ? (
                isWaitingHuman ? (
                  <>
                    <p role="status" className="mx-auto inline-flex max-w-full items-center justify-center gap-1.5 rounded-full bg-[var(--pf-bg-5)] px-3.5 py-2 text-center pf-fs-13 font-medium leading-snug text-[var(--pf-i-75)]">
                      <ticketStatus.Icon aria-hidden="true" className={`size-4 shrink-0 ${transferring ? "motion-safe:animate-spin" : ""}`} weight="bold" />
                      {ticketStatus.label}
                    </p>
                    <button
                      type="button"
                      onClick={() => void copyCode(ticket.ticket_code)}
                      aria-label={`复制排查码 ${ticket.ticket_code}`}
                      className="flex min-w-0 flex-col items-center gap-1 rounded-2xl bg-[var(--pf-primary-10)] p-4 text-center transition pf-press-card focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                    >
                      <span className="pf-fs-13 font-medium text-[var(--pf-primary)]">排查码</span>
                      <span className="max-w-full select-all break-all pf-fs-24 font-bold leading-tight tabular-nums">#{ticket.ticket_code}</span>
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-2.5 rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3.5 text-center">
                    <p role="status" className="inline-flex min-w-0 items-center justify-center gap-1.5 pf-fs-13 font-medium leading-snug text-[var(--pf-i-75)]">
                      <ticketStatus.Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--pf-primary)]" weight="bold" />
                      <span>{ticketStatus.label}</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => void copyCode(ticket.ticket_code)}
                      aria-label={`复制排查码 ${ticket.ticket_code}`}
                      className="inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-full bg-[var(--pf-card)] px-3.5 py-1 pf-fs-14 font-semibold tabular-nums text-[var(--pf-i-75)] pf-press cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                    >
                      <span className="break-all select-all">#{ticket.ticket_code}</span>
                      <CopySimple aria-hidden="true" className="size-3.5 shrink-0" />
                    </button>
                  </div>
                )
              ) : (
                <>
                  <h3 className="break-words px-2 text-center pf-fs-18 font-semibold leading-snug text-balance" aria-live="polite">{ticket.user_title}</h3>
                  {ticket.user_steps.length > 0 && (
                    <ol role="list" className="space-y-2 list-none rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3 text-left">
                      {ticket.user_steps.map((step, index) => (
                        <li key={index} className="wrap-anywhere pf-fs-14 leading-relaxed text-[var(--pf-i-75)]">
                          {ticket.user_steps.length > 1 ? `${index + 1}. ` : ""}{step}
                        </li>
                      ))}
                    </ol>
                  )}
                  {Object.entries(ACTION_LABELS).map(([action, { text, label }]) => {
                    const runAction = actions[action as Action]
                    if (!runAction || !ticket.quick_actions.includes(action)) return null
                    return (
                      <PfButton fullWidth key={action} aria-label={label} variant="primary-soft" disabled={activity !== null}
                        onClick={() => { onClose(); runAction() }}>
                        {action === "open_bt_settings" && <Bluetooth aria-hidden="true" className="size-4 shrink-0" />}
                        {action === "open_app_settings" && <GearSix aria-hidden="true" className="size-4 shrink-0" />}
                        {text}
                      </PfButton>
                    )
                  })}
                </>
              )}

              {ticket.progress && <p role="status" className={`rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3.5 leading-relaxed ${ticket.progress.length > 22 || ticket.progress.includes("\n") ? "text-left whitespace-pre-line" : "text-center text-balance"}`}>{ticket.progress}</p>}
              {needsMoreEvidence && (
                <p role="status" className="rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3 text-left pf-fs-13 leading-relaxed text-[var(--pf-i-75)]">
                  当前收集到的连接记录较少，建议先重新尝试一次连接或安装，再点击下方按钮继续排查。
                </p>
              )}
              {hasHumanReply && (
                <section
                  className={`rounded-2xl p-4 text-left ${isHumanReplied ? "bg-[var(--pf-primary-10)]" : "bg-[var(--pf-bg-5)]"}`}
                  aria-live="polite"
                >
                  {!isHumanReplied && <h3 className="flex items-center gap-1.5 pf-fs-15 font-semibold">
                    <ChatCircleText aria-hidden="true" className="size-4 shrink-0 text-[var(--pf-primary)]" weight="bold" />
                    {replyLabel}
                  </h3>}
                  <p className={`whitespace-pre-wrap text-left [overflow-wrap:anywhere] leading-relaxed ${isHumanReplied ? "" : "mt-2"}`}>{replyText}</p>
                </section>
              )}

              {isHumanReplied && (
                <>
                  <PfButton fullWidth disabled={activity !== null} onClick={() => void feedback(ticket.ticket_code, true)}>
                    {activity === "solve" ? "提交中" : "已解决"}
                  </PfButton>
                  {unresolvedFeedback}
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                    <PfButton aria-label="继续求助" fullWidth variant="secondary" className="px-3"
                      onClick={() => void copyCode(ticket.ticket_code, ticket.afdian_url || DEFAULT_AFDIAN_URL)}>
                      <span>求助</span>
                      <ArrowSquareOut aria-hidden="true" className="size-4 shrink-0" />
                    </PfButton>
                    <PfIconButton className="self-center bg-[var(--pf-bg-5)]" aria-label="刷新处理进度" disabled={activity !== null}
                      onClick={() => void refresh(ticket.ticket_code)}>
                      <ArrowClockwise aria-hidden="true" className={`size-4 shrink-0 ${activity === "refresh" ? "motion-safe:animate-spin" : ""}`} />
                    </PfIconButton>
                  </div>
                </>
              )}

              {isWaitingHuman && (
                <>
                  <PfButton aria-label="联系技术支持" fullWidth className="px-3" onClick={() => void copyCode(ticket.ticket_code, ticket.afdian_url || DEFAULT_AFDIAN_URL)}>
                    <span className="whitespace-normal text-center leading-tight">求助</span>
                    <ArrowSquareOut aria-hidden="true" className="size-4 shrink-0" />
                  </PfButton>
                  <PfButton fullWidth variant="secondary" disabled={activity !== null}
                    onClick={() => void refresh(ticket.ticket_code)}>
                    <ArrowClockwise aria-hidden="true" className="size-4 shrink-0" />
                    {activity === "refresh" ? "刷新中" : "刷新"}
                  </PfButton>
                  {ticket.general_tips.length > 0 && (
                    <section className="rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3 text-center">
                      <button
                        type="button"
                        aria-expanded={tipsOpen}
                        onClick={() => setTipsOpen(v => !v)}
                        className="flex w-full items-center justify-center gap-1.5 py-0.5 text-center pf-fs-14 font-medium text-[var(--pf-i-75)] cursor-pointer"
                      >
                        <span>自助建议</span>
                        <CaretDown aria-hidden="true" className={`size-4 shrink-0 transition-transform ${tipsOpen ? "rotate-180" : ""}`} />
                      </button>
                      {tipsOpen && (
                        <ul role="list" className="mt-2.5 space-y-2 list-none pt-1 text-left pf-fs-13 text-[var(--pf-i-75)]">
                          {ticket.general_tips.slice(0, 3).map((tip, index) => (
                            <li key={index} className="break-words leading-relaxed">{index + 1}. {tip}</li>
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                </>
              )}

              {!ticketStatus && (
                <div className="grid gap-2.5 pt-2">
                  <PfButton fullWidth disabled={activity !== null} onClick={() => void feedback(ticket.ticket_code, true)}>
                    {activity === "solve" ? "提交中" : "已解决"}
                  </PfButton>
                  {unresolvedFeedback}
                </div>
              )}
            </div>
          )}
          {error && !offline && (
            <p role="alert" className="mt-3 rounded-xl bg-[var(--pf-danger-8)] px-3 py-2.5 text-center pf-fs-13 text-[var(--pf-danger)]">
              {error}
            </p>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
