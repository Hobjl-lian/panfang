import { isUnsupportedRedmiWatchName } from "../app/helpers"

export type Kind = "video" | "depth"
export type Screen = [number, number]

export const DEVICES: { name: string; screen: Screen }[] = [
  { name: "红米手表 5 / 6", screen: [432, 514] },
  { name: "手环 9 / 10 Pro", screen: [336, 480] },
  { name: "手环 10 / 11", screen: [212, 520] },
  { name: "手环 9", screen: [192, 490] },
]

export function keyOf(screen: Screen) {
  return screen.join("x")
}

export function deviceIndex(name: string) {
  if (isUnsupportedRedmiWatchName(name)) return -1
  const normalized = name.toLowerCase().replace(/[\s_\/-]+/g, "")
  if (/(?:redmiwatch|红米手表|xmrw|rw)[56](?!\d)|(?:o65m?|p65)(?:cn)?\b/.test(normalized)) return 0
  if (/(?:8|9|10)pro/.test(normalized) || normalized.includes("910pro"))
    return 1
  if (/(?:band|手环)(?:10|11)/.test(normalized)) return 2
  if (/(?:band|手环)9/.test(normalized)) return 3
  return 2
}

export type DeepLinkScheme = "panfang" | "astrobox"

export interface Launch {
  pk: string
  device: string
  ext: boolean
  tab: Kind
  canvas: number
  scheme: DeepLinkScheme
}

export interface Session {
  token: string
  expires_at?: number
}

interface OverlaySlot {
  layer?: string
  variants?: { overlay_url?: string | null }[]
}

export interface OverlayStyle {
  static_overlay_url?: string | null
  slots?: OverlaySlot[]
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface VideoSlot {
  window: Rect & { radius?: number; rot?: number }
  sprite_box: Rect
  bg_defaults?: { blur?: number; darken?: number }
  solid_colors?: string[]
}

export interface VideoStyle extends OverlayStyle {
  id: string
  name: string
  device_type: string
  canvas_w: number
  canvas_h: number
  max_bin?: number
  preview_url?: string
  overlay_url?: string
  frame_colors?: { i: number; name: string; swatch: string }[]
  slot_config?: VideoSlot | null
}

export interface VideoTemplate {
  id: string
  name: string
  unlocked: boolean
  buy_url: string
  styles: VideoStyle[]
}

export interface DepthStyle extends OverlayStyle {
  id: string
  name: string
  device: string
  screen: Screen
  time_overlay_url?: string
  widgets_overlay_url?: string
  thumb_url?: string
}

export interface DepthTemplates {
  unlocked: boolean
  unlock_product_name?: string
  afdian_url: string
  items: DepthStyle[]
}

export type JobStatus = "queued" | "running" | "done" | "failed"

export interface Job {
  id: string
  kind: Kind
  status: JobStatus
  style_id: string
  style_name?: string | null
  frame_count: number
  fps: number
  mode: string
  canvas_w?: number | null
  canvas_h?: number | null
  created_at: number
  error?: string | null
}

const SESSION = "pf_ab_session"
const LOGIN_CONTEXT = "pf_ab_login_context"
export const SESSION_EXPIRED = "ab-session-expired"

export function stored(scope: "localStorage" | "sessionStorage", key: string) {
  try {
    return window[scope].getItem(key)
  } catch {
    return null
  }
}

export function storeValue(
  scope: "localStorage" | "sessionStorage",
  key: string,
  value: string | null,
) {
  try {
    if (value === null) window[scope].removeItem(key)
    else window[scope].setItem(key, value)
  } catch {
    // Embedded browsers can block either storage independently.
  }
}

export function readSession(): Session | null {
  try {
    const s = JSON.parse(
      stored("localStorage", SESSION) ?? "null",
    ) as Session | null
    if (!s || typeof s.token !== "string" || !s.token) return null
    if (s.expires_at && s.expires_at * 1000 <= Date.now()) {
      storeValue("localStorage", SESSION, null)
      return null
    }
    return s
  } catch {
    return null
  }
}

export function clearSession() {
  storeValue("localStorage", SESSION, null)
}

function deviceKey(raw: string) {
  // Old launchers occasionally put the '+' characters in base64 into the URL unescaped.
  const pk = raw.replace(/ /g, "+")
  try {
    return atob(pk).length === 32 ? pk : ""
  } catch {
    return ""
  }
}

function takeLoginContext(): Launch | null {
  const own = stored("sessionStorage", LOGIN_CONTEXT)
  const shared = stored("localStorage", LOGIN_CONTEXT)
  const raw = own ?? shared
  if (own !== null) storeValue("sessionStorage", LOGIN_CONTEXT, null)
  if (raw !== null && raw === shared)
    storeValue("localStorage", LOGIN_CONTEXT, null)
  try {
    const pending = JSON.parse(raw ?? "null") as {
      time: number
      launch: Launch
    } | null
    return pending && Date.now() - pending.time < 20 * 60_000
      ? pending.launch
      : null
  } catch {
    return null
  }
}

export function readLaunch(): Launch {
  const p = new URLSearchParams(location.search)
  const explicit = ["tab", "pk", "device", "ext", "canvas", "scheme", "host"].some((key) =>
    p.has(key),
  )
  const login = readSession() && !explicit ? takeLoginContext() : null
  if (login) {
    if (isUnsupportedRedmiWatchName(login.device)) login.canvas = -1
    if (login.scheme !== "panfang" && login.scheme !== "astrobox") {
      login.scheme = "astrobox"
    }
    updateLaunchUrl(login)
    return login
  }
  const device = p.get("device") ?? ""
  const canvas = DEVICES.findIndex(
    ({ screen }) => keyOf(screen) === p.get("canvas"),
  )
  const inferred = deviceIndex(device)
  const rawScheme = (p.get("scheme") ?? p.get("host") ?? "").trim().toLowerCase()
  const scheme: DeepLinkScheme = rawScheme === "panfang" ? "panfang" : "astrobox"
  return {
    pk: deviceKey(p.get("pk") ?? ""),
    device,
    ext: p.get("ext") === "1",
    tab: p.get("tab") === "depth" ? "depth" : "video",
    canvas: inferred < 0 ? inferred : canvas >= 0 ? canvas : inferred,
    scheme,
  }
}

export function updateLaunchUrl(launch: Launch) {
  const url = new URL(location.href)
  url.searchParams.set("tab", launch.tab)
  const screen = DEVICES[launch.canvas]?.screen
  if (screen) url.searchParams.set("canvas", keyOf(screen))
  else url.searchParams.delete("canvas")
  if (launch.pk) url.searchParams.set("pk", launch.pk)
  if (launch.device) url.searchParams.set("device", launch.device)
  if (launch.ext) url.searchParams.set("ext", "1")
  else url.searchParams.delete("ext")
  if (launch.scheme === "panfang") url.searchParams.set("scheme", "panfang")
  else url.searchParams.delete("scheme")
  history.replaceState(null, "", url)
}

export async function startLogin(launch: Launch) {
  const { url } = await api<{ url: string }>("/v1/ab/login/start", undefined, {
    method: "POST",
  })
  if (!url) throw new Error("爱发电暂时无法登录，请稍后再试")
  const pending = JSON.stringify({ time: Date.now(), launch })
  storeValue("sessionStorage", LOGIN_CONTEXT, pending)
  storeValue("localStorage", LOGIN_CONTEXT, pending)
  location.href = url
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message)
  }
}

export async function apiResponse(
  path: string,
  token?: string,
  init?: RequestInit,
) {
  const headers = new Headers(init?.headers)
  if (token) headers.set("Authorization", "Bearer " + token)
  let response: Response
  try {
    response = await fetch(path, { ...init, headers })
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new Error("连接失败，请检查网络后重试")
  }
  if (response.ok) return response
  if (response.status === 401 && token && !init?.signal?.aborted) {
    const current = readSession()
    if (!current || current.token === token) {
      clearSession()
      window.dispatchEvent(new Event(SESSION_EXPIRED))
    }
  }
  const body = await response.json().catch(() => null)
  throw new ApiError(
    response.status === 401
      ? "登录已过期，请重新登录"
      : body?.message || body?.error || "请求失败，请稍后重试",
    response.status,
    body?.code,
  )
}

export async function api<T>(
  path: string,
  token?: string,
  init?: RequestInit,
): Promise<T> {
  return (await apiResponse(path, token, init)).json()
}

export function installHref(
  job: Pick<Job, "id" | "kind">,
  token: string,
  external: boolean,
  scheme: DeepLinkScheme = "astrobox",
) {
  const data = new URLSearchParams({
    job: job.id,
    token,
    kind: job.kind,
  }).toString()
  return external
    ? `${scheme}://open?plugin=` +
        encodeURIComponent("盘坊工具箱") +
        "&data=" +
        encodeURIComponent(data)
    : "/ab-return?" + data
}

export function videoLayers(style: VideoStyle) {
  const defaults =
    style.slots?.map((slot) => slot.variants?.[0]?.overlay_url) ?? []
  return (
    style.static_overlay_url || style.slots?.length
      ? [style.static_overlay_url, ...defaults]
      : [style.overlay_url]
  ).filter((url): url is string => !!url)
}

export function depthLayers(style: DepthStyle) {
  if (!style.slots?.length) {
    return {
      behind: style.time_overlay_url ? [style.time_overlay_url] : [],
      above: [style.static_overlay_url || style.widgets_overlay_url].filter(
        (url): url is string => !!url,
      ),
    }
  }
  const behind: string[] = []
  const above = style.static_overlay_url ? [style.static_overlay_url] : []
  for (const slot of style.slots) {
    const image = slot.variants?.[0]?.overlay_url
    if (image) (slot.layer === "behind_fg" ? behind : above).push(image)
  }
  return { behind, above }
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "出了点问题，请重试"
}

export function abortReason(signal?: AbortSignal) {
  return signal?.reason ?? new DOMException("Aborted", "AbortError")
}

// The H5 also runs on WebViews older than AbortSignal.throwIfAborted().
export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortReason(signal)
}

export function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    throwIfAborted(signal)
    const abort = () => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort)
      resolve()
    }, ms)
    signal.addEventListener("abort", abort, { once: true })
  })
}
