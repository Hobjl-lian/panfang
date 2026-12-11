import {
  ArrowClockwise, ArrowSquareOut, Bluetooth, CaretDown, ChatCircleText, Check, CircleNotch, Clock,
  CopySimple, DownloadSimple, GearSix, Package, WarningCircle, X, XCircle,
} from "@phosphor-icons/react"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { getDiagTicket, sendDiagFeedback, type DiagTicket, type SavedDiagTicket } from "../smartDiag"
import { PfButton } from "./Button"
import { BottomSheet } from "./ModalSheet"

const PROGRESS_STEPS = ["正在检查设备状态", "正在分析失败原因", "正在生成解决步骤"]
const TICKET_STATUSES = {
  waiting_human: { label: "已转交盘坊技术支持，等待排查", Icon: Clock },
  human_replied: { label: "技术支持已回复", Icon: ChatCircleText },
  solved: { label: "该排查单已标记解决", Icon: Check },
  ignored: { label: "该排查单已关闭", Icon: XCircle },
}
const TRANSFERRING_STATUS = { label: "正在转交技术支持…", Icon: CircleNotch }
const DEFAULT_AFDIAN_URL = "https://afdian.com/a/Hobjl"
const ACTION_LABELS = {
  check_update: "检查更新",
  open_bt_settings: "打开蓝牙设置",
  open_app_settings: "去开启应用权限",
  retry_connect: "重新连接",
  retry_install: "重新安装",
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
  const closeButton = useRef<HTMLButtonElement>(null)
  const copyOfflineButton = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const isOpen = useRef(false)
  const [loading, setLoading] = useState(initialTicket === undefined)
  const [progress, setProgress] = useState(0)
  const [canSwitchOffline, setCanSwitchOffline] = useState(false)
  const [offline, setOffline] = useState(false)
  const [ticket, setTicket] = useState<DiagTicket | null>(initialTicket ?? null)
  const [activity, setActivity] = useState<"refresh" | "solve" | "escalate" | null>(null)
  const [tipsOpen, setTipsOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savedCode = savedTicket?.code

  useLayoutEffect(() => {
    isOpen.current = open
    if (!open) return
    const trigger = document.activeElement
    closeButton.current?.focus({ preventScroll: true })

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
      if (event.key !== "Tab" || !content.current) return
      const buttons = content.current.querySelectorAll<HTMLElement>("button:not(:disabled), textarea")
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      const focused = document.activeElement
      if (!content.current.contains(focused) || focused === (event.shiftKey ? first : last)) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next?.focus()
      }
    }
    document.addEventListener("keydown", onKeyDown, true)
    return () => {
      isOpen.current = false
      document.removeEventListener("keydown", onKeyDown, true)
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [open, onClose])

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

  const feedback = async (code: string, helpful: boolean) => {
    setError(null)
    setActivity(helpful ? "solve" : "escalate")
    try {
      setTicket(await sendDiagFeedback(code, helpful, ticket?.access_token))
      if (helpful && isOpen.current) {
        notify("很高兴问题解决了，谢谢你的反馈")
        onClose()
      }
    } catch {
      setError(helpful ? "反馈暂未提交，请稍后再试。" : "暂时转交失败，请再试一次。")
    } finally {
      setActivity(null)
    }
  }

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
  const hasHumanReply = Boolean(ticket?.human_reply?.trim())
  const showOffline = offline || (!loading && !ticket && !savedCode)

  return (
    <BottomSheet open={open} onClose={onClose} zIndexClass="z-[140]" maxWidthClass="max-w-md" labelledBy={titleId}>
      <div ref={content} className="min-h-0 flex flex-col">
        <header className="grid shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 px-5 pt-4 pb-3">
          <span aria-hidden="true" className="w-11" />
          <h2 id={titleId} className="text-center pf-fs-17 font-semibold leading-tight text-[var(--pf-ink)]">智能排查</h2>
          <button
            ref={closeButton}
            type="button"
            aria-label="关闭智能排查"
            className="grid size-11 place-items-center rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
            onClick={onClose}
          >
            <X aria-hidden="true" className="size-4" weight="bold" />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-5 pf-fs-14 leading-relaxed text-[var(--pf-ink)] [scrollbar-gutter:stable_both-edges]">
          {xiaomiRecovery && (
            <div className="mb-3 grid gap-2 rounded-2xl bg-[var(--pf-bg-5)] p-3">
              <p>{xiaomiRecovery.hint}</p>
              <PfButton fullWidth variant="primary-soft" disabled={xiaomiRecovery.busy} onClick={xiaomiRecovery.onReimport}>
                {xiaomiRecovery.busy ? "正在重新导入…" : "重新导入小米设备"}
              </PfButton>
            </div>
          )}
          {loading && !offline && (
            savedCode ? (
              <p role="status" className="flex flex-col items-center gap-3 px-4 py-7 text-center font-medium text-[var(--pf-i-75)]">
                <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
                  <CircleNotch className="size-5 motion-safe:animate-spin" weight="bold" />
                </span>
                <span>正在查看上次排查结果…</span>
              </p>
            ) : (
              <>
                <p role="status" className="sr-only">{PROGRESS_STEPS[progress]}</p>
                <ol role="list" className="grid list-none justify-center gap-2.5 rounded-2xl bg-[var(--pf-bg-5)] p-4">
                  {PROGRESS_STEPS.map((step, index) => (
                    <li key={step} aria-current={index === progress ? "step" : undefined}
                      className={`grid min-h-8 grid-cols-[2rem_minmax(0,1fr)] items-center gap-3 leading-snug ${index <= progress ? "font-medium" : "text-[var(--pf-i-60)]"}`}>
                      <span aria-hidden="true" className={`grid size-8 place-items-center rounded-full pf-fs-13 font-semibold tabular-nums ${index <= progress ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "bg-[var(--pf-card)] text-[var(--pf-i-60)]"}`}>
                        {index < progress ? <Check className="size-4" weight="bold" />
                          : index === progress ? <CircleNotch className="size-4 motion-safe:animate-spin" />
                          : index + 1}
                      </span>
                      {step}
                    </li>
                  ))}
                </ol>
                <p className="mt-3 text-center pf-fs-12 text-[var(--pf-i-60)]">
                  仅上传已脱敏的运行日志用于排查，不包含照片与账号密码
                </p>
              </>
            )
          )}
          {loading && !offline && canSwitchOffline && (
            <div className="mt-3 flex justify-center">
              <PfButton size="sm" variant="secondary" className="px-4"
                onClick={() => { setError(null); setOffline(true) }}>
                改用离线排查
              </PfButton>
            </div>
          )}

          {showOffline && (
            <div className="grid gap-2.5">
              <div className="mb-2 flex flex-col items-center gap-2 px-3 pt-1 text-center">
                <span aria-hidden="true" className={`grid size-11 place-items-center rounded-full ${offline ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]"}`}>
                  {offline ? <Package className="size-5" weight="bold" /> : <WarningCircle className="size-5" weight="bold" />}
                </span>
                <p role="status" className="pf-fs-16 font-semibold leading-snug">
                  {offline ? "离线排查" : "暂时连不上智能排查服务"}
                </p>
                <p className="text-[var(--pf-i-70)]">你还可以把排查信息发给盘坊技术支持。</p>
              </div>
              <PfButton fullWidth ref={copyOfflineButton} onClick={onCopyOffline}>
                <CopySimple aria-hidden="true" className="size-4 shrink-0" />复制排查信息
              </PfButton>
              <PfButton fullWidth variant="secondary" disabled={exportBusy} onClick={onExportOffline}>
                <DownloadSimple aria-hidden="true" className="size-4 shrink-0" />
                {exportBusy ? "正在导出…" : "导出本地诊断包"}
              </PfButton>
              {offlineText && (
                <textarea readOnly aria-label="排查信息" value={offlineText} rows={5}
                  className="w-full resize-none select-text rounded-xl bg-[var(--pf-bg-5)] p-3 pf-fs-12" />
              )}
            </div>
          )}

          {!loading && !offline && !ticket && savedCode && (
            <PfButton fullWidth disabled={activity === "refresh"} onClick={() => void refresh(savedCode)}>
              {activity === "refresh" ? "正在查询…" : "重新查询上次排查结果"}
            </PfButton>
          )}

          {ticket && !offline && (
            <div className="grid gap-2.5">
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
                      className="flex min-w-0 flex-col items-center gap-1 rounded-2xl bg-[var(--pf-primary-10)] p-4 text-center transition active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                    >
                      <span className="pf-fs-13 font-medium text-[var(--pf-primary)]">排查码（点击复制）</span>
                      <span className="max-w-full select-all break-all pf-fs-24 font-bold leading-tight tabular-nums">#{ticket.ticket_code}</span>
                    </button>
                  </>
                ) : (
                  <div className="flex min-w-0 items-center justify-between gap-2 rounded-2xl bg-[var(--pf-bg-5)] px-3.5 py-2.5">
                    <p role="status" className="inline-flex min-w-0 items-center gap-1.5 pf-fs-13 font-medium leading-snug text-[var(--pf-i-75)]">
                      <ticketStatus.Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--pf-primary)]" weight="bold" />
                      <span className="truncate">{ticketStatus.label}</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => void copyCode(ticket.ticket_code)}
                      aria-label={`复制排查码 ${ticket.ticket_code}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--pf-card)] px-2.5 py-1 pf-fs-12 font-semibold tabular-nums text-[var(--pf-i-75)] active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                    >
                      <span>#{ticket.ticket_code}</span>
                      <CopySimple aria-hidden="true" className="size-3.5 shrink-0" />
                    </button>
                  </div>
                )
              ) : (
                <>
                  <h3 className="break-words text-center pf-fs-18 font-semibold leading-snug" aria-live="polite">{ticket.user_title}</h3>
                  {ticket.user_steps.length > 0 && (
                    <ol role="list" className="grid list-none gap-2.5 rounded-2xl bg-[var(--pf-bg-5)] p-4">
                      {ticket.user_steps.map((step, index) => (
                        <li key={index} className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-start gap-2.5">
                          <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-[var(--pf-primary-10)] pf-fs-12 font-semibold tabular-nums text-[var(--pf-primary)]">
                            {index + 1}
                          </span>
                          <span className="self-center wrap-anywhere leading-snug">{step}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  {Object.entries(ACTION_LABELS).map(([action, label]) => {
                    const runAction = actions[action as Action]
                    if (!runAction || !ticket.quick_actions.includes(action)) return null
                    return (
                      <PfButton fullWidth key={action} variant="primary-soft" disabled={activity !== null}
                        onClick={() => { onClose(); runAction() }}>
                        {action === "open_bt_settings" && <Bluetooth aria-hidden="true" className="size-4 shrink-0" />}
                        {action === "open_app_settings" && <GearSix aria-hidden="true" className="size-4 shrink-0" />}
                        {label}
                      </PfButton>
                    )
                  })}
                </>
              )}

              {hasHumanReply && (
                <section
                  className={`rounded-2xl p-4 ${isHumanReplied ? "bg-[var(--pf-primary-10)]" : "bg-[var(--pf-bg-5)]"}`}
                  aria-live="polite"
                >
                  <h3 className="flex items-center gap-2 pf-fs-15 font-semibold">
                    <ChatCircleText aria-hidden="true" className="size-4 shrink-0 text-[var(--pf-primary)]" weight="bold" />
                    技术支持回复
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap break-words">{ticket.human_reply}</p>
                </section>
              )}

              {isHumanReplied && (
                <>
                  <PfButton fullWidth disabled={activity !== null} onClick={() => void feedback(ticket.ticket_code, true)}>
                    {activity === "solve" ? "正在提交…" : "问题解决了"}
                  </PfButton>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                    <PfButton fullWidth variant="secondary" className="px-3"
                      onClick={() => void copyCode(ticket.ticket_code, ticket.afdian_url)}>
                      <span className="truncate">还是没解决，去爱发电私聊</span>
                      <ArrowSquareOut aria-hidden="true" className="size-4 shrink-0" />
                    </PfButton>
                    <PfButton variant="secondary" aria-label="刷新处理进度" disabled={activity !== null}
                      onClick={() => void refresh(ticket.ticket_code)}>
                      <ArrowClockwise aria-hidden="true" className={`size-4 shrink-0 ${activity === "refresh" ? "motion-safe:animate-spin" : ""}`} />
                    </PfButton>
                  </div>
                </>
              )}

              {isWaitingHuman && (
                <>
                  <PfButton fullWidth className="px-3" onClick={() => void copyCode(ticket.ticket_code, ticket.afdian_url)}>
                    <span className="whitespace-normal text-center leading-tight">复制排查码并去爱发电私聊</span>
                    <ArrowSquareOut aria-hidden="true" className="size-4 shrink-0" />
                  </PfButton>
                  <PfButton fullWidth variant="secondary" disabled={activity !== null}
                    onClick={() => void refresh(ticket.ticket_code)}>
                    <ArrowClockwise aria-hidden="true" className="size-4 shrink-0" />
                    {activity === "refresh" ? "正在刷新…" : "刷新处理进度"}
                  </PfButton>
                  {ticket.general_tips.length > 0 && (
                    <section className="rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3">
                      <button
                        type="button"
                        aria-expanded={tipsOpen}
                        onClick={() => setTipsOpen(v => !v)}
                        className="flex w-full items-center justify-between gap-2 text-left pf-fs-14 font-medium text-[var(--pf-i-75)]"
                      >
                        <span>等待期间也可以先试试</span>
                        <CaretDown aria-hidden="true" className={`size-4 shrink-0 transition-transform ${tipsOpen ? "rotate-180" : ""}`} />
                      </button>
                      {tipsOpen && (
                        <ul role="list" className="mt-2 list-none divide-y divide-[var(--pf-bd-10)] border-t border-[var(--pf-bd-10)] pt-1 text-[var(--pf-i-75)]">
                          {ticket.general_tips.slice(0, 3).map((tip, index) => (
                            <li key={index} className="break-words py-2 last:pb-0">{tip}</li>
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                </>
              )}

              {!ticketStatus && (
                <div className="grid gap-2.5 border-t border-[var(--pf-bd-10)] pt-3">
                  <PfButton fullWidth disabled={activity !== null} onClick={() => void feedback(ticket.ticket_code, true)}>
                    {activity === "solve" ? "正在提交…" : "问题解决了"}
                  </PfButton>
                  <PfButton fullWidth variant="secondary" disabled={activity !== null}
                    onClick={() => void feedback(ticket.ticket_code, false)}>
                    试了还是不行，转人工
                  </PfButton>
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
