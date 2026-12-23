import { invoke } from "./tauri"

export type DiagScene = "connect" | "install" | "crash" | "other"
export const DIAG_FEEDBACK_NOTE_MAX_LENGTH = 500

export interface DiagTicket {
  ticket_code: string
  resolved_by?: string
  reused?: boolean
  access_token?: string | null
  status: "auto_answered" | "waiting_human" | "human_replied" | "solved" | "ignored"
  verdict: "self_fix" | "escalate"
  triage_state?: string | null
  reply_source?: "triage" | "ai" | "human" | string | null
  triage_reply?: string | null
  ai_reply?: string | null
  user_title: string
  user_steps: string[]
  quick_actions: string[]
  general_tips: string[]
  escalated: boolean
  progress?: string | null
  human_reply: string | null
  afdian_url: string
}

export interface SavedDiagTicket {
  code: string
  accessToken: string | null
}

const LAST_TICKET_KEY = "panfang.lastDiagTicket"
const TICKET_CODE = /^D-[0-9]{4,10}$/
const TICKET_STATUSES = ["auto_answered", "waiting_human", "human_replied", "solved", "ignored"]

export function readLastDiagTicket(): SavedDiagTicket | null {
  try {
    const raw = localStorage.getItem(LAST_TICKET_KEY)
    if (!raw) return null
    if (TICKET_CODE.test(raw)) return { code: raw, accessToken: null }
    const saved: Partial<SavedDiagTicket> | null = JSON.parse(raw)
    if (typeof saved?.code !== "string" || !TICKET_CODE.test(saved.code)) return null
    return {
      code: saved.code,
      accessToken: typeof saved.accessToken === "string" && saved.accessToken ? saved.accessToken : null,
    }
  } catch {
    return null
  }
}

export function saveLastDiagTicket(ticket: SavedDiagTicket) {
  try {
    localStorage.setItem(LAST_TICKET_KEY, JSON.stringify(ticket))
  } catch {
    // 当前会话仍能在关于页查到这次排查。
  }
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string")
}

async function requestTicket(command: string, args: Record<string, unknown>): Promise<DiagTicket> {
  if (!invoke) throw new Error("暂时连不上智能排查服务")
  const ticket: Partial<DiagTicket> | null = await invoke(command, args)
  if (
    !ticket
    || typeof ticket.ticket_code !== "string"
    || !TICKET_CODE.test(ticket.ticket_code)
    || (ticket.access_token != null && typeof ticket.access_token !== "string")
    || !TICKET_STATUSES.some(status => status === ticket.status)
    || (ticket.verdict !== "self_fix" && ticket.verdict !== "escalate")
    || typeof ticket.user_title !== "string"
    || !isTextList(ticket.user_steps)
    || !isTextList(ticket.quick_actions)
    || !isTextList(ticket.general_tips)
    || typeof ticket.escalated !== "boolean"
    || (ticket.human_reply !== null && typeof ticket.human_reply !== "string")
    || (ticket.progress != null && typeof ticket.progress !== "string")
    || typeof ticket.afdian_url !== "string"
  ) {
    throw new Error("暂时无法读取排查结果，请稍后再试")
  }
  return ticket as DiagTicket
}

export function uploadDiagTicket(extra: Record<string, unknown>, scene: DiagScene) {
  const accessToken = readLastDiagTicket()?.accessToken ?? null
  return requestTicket("diag_upload_ticket", { extra, scene, accessToken })
}

async function requestSavedTicket(
  command: string,
  code: string,
  accessToken: string | null | undefined,
  args: Record<string, unknown> = {},
) {
  const saved = accessToken ? null : readLastDiagTicket()
  const token = accessToken || (saved?.code === code ? saved.accessToken : null)
  const ticket = await requestTicket(command, { ...args, code, accessToken: token })
  if (ticket.ticket_code !== code) throw new Error("排查结果与排查码不匹配")
  return { ...ticket, access_token: ticket.access_token || token }
}

export function sendDiagFeedback(code: string, helpful: boolean, accessToken?: string | null, note?: string) {
  const trimmedNote = helpful ? "" : note?.trim()
  return requestSavedTicket("diag_ticket_feedback", code, accessToken, trimmedNote
    ? { helpful, note: trimmedNote }
    : { helpful })
}

export function getDiagTicket(code: string, accessToken?: string | null) {
  return requestSavedTicket("diag_ticket_status", code, accessToken)
}
