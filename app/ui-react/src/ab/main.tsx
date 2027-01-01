import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  ArrowSquareOutIcon,
  CaretDownIcon,
  CheckCircleIcon,
  ClockCounterClockwiseIcon,
  FilmStripIcon,
  StackIcon,
  LockSimpleIcon,
  WatchIcon,
} from "@phosphor-icons/react"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import {
  api,
  clearSession,
  DEVICES,
  errorText,
  installHref,
  keyOf,
  readLaunch,
  readSession,
  SESSION_EXPIRED,
  startLogin,
  updateLaunchUrl,
  wait,
  type DepthStyle,
  type DepthTemplates,
  type Job,
  type Kind,
  type Launch,
  type Screen,
  type VideoStyle,
  type VideoTemplate,
} from "./api"
import { Dialog, TemplateTile } from "./controls"
import DepthEditor from "./DepthEditor"
import VideoEditor from "./VideoEditor"
import "./style.css"

type Editor = { kind: "video"; style: VideoStyle } | {
  kind: "depth"
  style: DepthStyle
}
type Handoff = Pick<Job, "id" | "kind">
type Access = { title: string; url: string; product?: string }
type Catalog = { tab: "video"; items: VideoTemplate[] } | {
  tab: "depth"
  data: DepthTemplates
}

const kindLabel: Record<Kind, string> = { video: "视频表盘", depth: "景深表盘" }
const statusLabel = {
  queued: "排队中",
  running: "制作中",
  done: "已完成",
  failed: "制作失败",
}

function VideoGroup({
  template,
  screen,
  onSelect,
}: {
  template: VideoTemplate
  screen: Screen
  onSelect: (style: VideoStyle) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const styles = template.styles.filter(
    (style) => style.canvas_w === screen[0] && style.canvas_h === screen[1],
  )
  if (!styles.length) return null
  return (
    <section className="ab-card ab-catalog" aria-label={template.name}>
      <h3>{template.name}</h3>
      <div className="ab-grid">
        {(expanded ? styles : styles.slice(0, 6)).map((style) => (
          <TemplateTile
            key={style.id}
            id={style.id}
            screen={screen}
            src={style.preview_url}
            name={style.name}
            locked={!template.unlocked}
            onClick={() => onSelect(style)}
          />
        ))}
      </div>
      {styles.length > 6 && (
        <button
          type="button"
          className="ab-button ab-more"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          {expanded
            ? "收起样式"
            : "展开其余 " + (styles.length - 6) + " 个样式"}
        </button>
      )}
    </section>
  )
}

function Recent({
  items,
  error,
  hasPk,
  token,
  onRefresh,
  onInstall,
}: {
  items: Job[] | null
  error: string
  hasPk: boolean
  token?: string
  onRefresh: () => void
  onInstall: (job: Job) => void
}) {
  return (
    <section className="ab-card ab-recent">
      <div className="ab-section-title">
        <h2>
          <ClockCounterClockwiseIcon size={20} />
          最近制作
        </h2>
        {hasPk && (
          <button
            type="button"
            className="ab-icon-button ab-button"
            aria-label="刷新最近制作"
            onClick={onRefresh}
          >
            <ArrowClockwiseIcon size={17} />
          </button>
        )}
      </div>
      {error && (
        <p className="ab-message ab-error" role="alert">
          {error}
        </p>
      )}
      {!hasPk ? (
        <p className="ab-meta">从 AstroBox 插件打开可查看这台设备的作品。</p>
      ) : !items ? (
        <p className="ab-meta" role="status">
          {error ? "暂无可显示的记录" : "正在读取记录…"}
        </p>
      ) : !items.length ? (
        <p className="ab-meta">这里会显示最近 48 小时内的作品。</p>
      ) : (
        <ul className="ab-jobs">
          {items.map((job) => (
            <li key={job.kind + job.id}>
              <div className={"ab-job-icon " + job.kind} aria-hidden="true">
                {job.kind === "depth" ? (
                  <StackIcon size={20} />
                ) : (
                  <FilmStripIcon size={20} />
                )}
              </div>
              <div className="ab-job-copy">
                <strong>{job.style_name || kindLabel[job.kind]}</strong>
                <span className="ab-meta">
                  {kindLabel[job.kind]}
                  {job.canvas_w && job.canvas_h
                    ? `（${job.canvas_w}×${job.canvas_h}）`
                    : ""}
                  {job.created_at
                    ? " / " +
                      new Date(job.created_at * 1000).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : ""}
                </span>
                {job.status === "failed" && job.error && (
                  <span className="ab-job-error">{job.error}</span>
                )}
              </div>
              {job.status === "done" && token ? (
                <button
                  type="button"
                  className="ab-button ab-row-action"
                  onClick={() => onInstall(job)}
                >
                  安装
                </button>
              ) : (
                <span className={"ab-status " + job.status}>
                  {statusLabel[job.status] ?? "处理中"}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function App() {
  const [launch, setLaunch] = useState(readLaunch)
  const [session, setSession] = useState(readSession)
  const token = session?.token
  const [catalog, setCatalog] = useState<Catalog>()
  const [loadError, setLoadError] = useState("")
  const [catalogRefresh, setCatalogRefresh] = useState(0)
  const [editor, setEditor] = useState<Editor>()
  const [access, setAccess] = useState<Access>()
  const [loginBusy, setLoginBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [items, setItems] = useState<Job[] | null>(null)
  const [jobsError, setJobsError] = useState("")
  const [jobsRefresh, setJobsRefresh] = useState(0)
  const [completed, setCompleted] = useState<Handoff>()
  const pending = useRef(new Set<string>())
  const screen = DEVICES[launch.canvas]?.screen
  const catalogKey = screen && launch.tab + ":" + (token ?? "") + ":" + keyOf(screen)
  const loadedKey = useRef("")

  function updateLaunch(next: Launch) {
    setEditor(undefined)
    setAccess(undefined)
    setLaunch(next)
    updateLaunchUrl(next)
    window.scrollTo(0, 0)
  }

  const install = useRef<(job: Handoff) => void>(() => {})
  install.current = (job) => {
    if (!token || !launch.pk || !screen) return
    if (launch.ext) setCompleted(job)
    else location.href = installHref(job, token, false)
  }

  useEffect(() => {
    function expired() {
      pending.current.clear()
      setSession(null)
      setEditor(undefined)
      setCompleted(undefined)
      setAccess(undefined)
      setMessage("登录已过期，请重新登录")
    }
    window.addEventListener(SESSION_EXPIRED, expired)
    return () => window.removeEventListener(SESSION_EXPIRED, expired)
  }, [])

  useEffect(() => {
    function refresh() {
      if (document.hidden) return
      const refreshed = readSession()
      if (refreshed?.token !== token) setSession(refreshed)
      if (!editor) setCatalogRefresh((count) => count + 1)
      setJobsRefresh((count) => count + 1)
    }
    document.addEventListener("visibilitychange", refresh)
    function restored(event: PageTransitionEvent) {
      if (event.persisted) refresh()
    }
    window.addEventListener("pageshow", restored)
    return () => {
      document.removeEventListener("visibilitychange", refresh)
      window.removeEventListener("pageshow", restored)
    }
  }, [token, editor])

  useEffect(() => {
    const task = new AbortController()
    setLoadError("")
    if (!screen || (launch.tab === "video" && !token)) {
      setCatalog(undefined)
      return
    }
    const request =
      launch.tab === "video"
        ? api<{ items: VideoTemplate[] }>("/v1/video/templates", token, {
            signal: task.signal,
          }).then(({ items }): Catalog => ({ tab: "video", items }))
        : api<DepthTemplates>(
            "/api/depth/templates?canvas=" + keyOf(screen),
            token,
            { signal: task.signal },
          ).then((data): Catalog => ({ tab: "depth", data }))
    void request
      .then((next) => {
        if (!task.signal.aborted) {
          loadedKey.current = catalogKey
          setCatalog(next)
        }
      })
      .catch((error) => {
        if (!task.signal.aborted) setLoadError(errorText(error))
      })
    return () => task.abort()
  }, [catalogKey, catalogRefresh, launch.tab, screen, token])

  useEffect(() => {
    if (!launch.pk || !screen) return
    const task = new AbortController()
    const path = "/v1/ab/jobs?" + new URLSearchParams({ pk: launch.pk })
    void (async () => {
      while (!task.signal.aborted) {
        let active = pending.current.size > 0
        if (!document.hidden) {
          try {
            const result = await api<{ items: Job[] }>(path, token, {
              signal: task.signal,
            })
            if (task.signal.aborted) return
            setItems(result.items)
            setJobsError("")
            active ||= result.items.some(
              (item) => item.status === "queued" || item.status === "running",
            )
            const finished = result.items.find(
              (item) =>
                pending.current.has(item.id) &&
                (item.status === "done" || item.status === "failed"),
            )
            if (finished && !editor && !completed && !access) {
              pending.current.delete(finished.id)
              setMessage("")
              if (finished.status === "done") install.current(finished)
            }
          } catch (error) {
            if (!task.signal.aborted) setJobsError(errorText(error))
          }
        }
        await wait(active ? 2500 : 12_000, task.signal)
      }
    })().catch(() => {})
    return () => task.abort()
  }, [launch.pk, screen, token, jobsRefresh, editor, completed, access])

  async function login() {
    setMessage("")
    setLoginBusy(true)
    try {
      await startLogin(launch)
    } catch (error) {
      setMessage(errorText(error))
      setLoginBusy(false)
    }
  }

  function logout() {
    clearSession()
    pending.current.clear()
    setSession(null)
    setEditor(undefined)
    setCompleted(undefined)
    setAccess(undefined)
    setMessage("")
  }

  function openEditor(next: Editor) {
    setEditor(next)
    setMessage("")
    window.scrollTo(0, 0)
  }

  function videoSubmitted(job: Handoff) {
    pending.current.add(job.id)
    setEditor(undefined)
    setJobsRefresh((n) => n + 1)
    setMessage("已加入制作队列。可在最近制作查看进度。")
    window.scrollTo(0, 0)
  }

  function depthDone(job: Handoff) {
    setEditor(undefined)
    setJobsRefresh((n) => n + 1)
    install.current(job)
  }

  const visible = loadedKey.current === catalogKey ? catalog : undefined
  const matching =
    screen && visible?.tab === "video"
      ? visible.items.filter((template) =>
          template.styles.some(
            (style) =>
              style.canvas_w === screen[0] && style.canvas_h === screen[1],
          ),
        )
      : []
  function chooseDepth(style: DepthStyle, data: DepthTemplates) {
    if (token && data.unlocked) openEditor({ kind: "depth", style })
    else
      setAccess({
        title: style.name,
        url: data.afdian_url,
        product: data.unlock_product_name,
      })
  }

  return (
    <div className="ab-shell">
      <header className="ab-header">
        <a
          className="ab-brand"
          href="/ab"
          onClick={(event) => {
            event.preventDefault()
            setEditor(undefined)
            window.scrollTo(0, 0)
          }}
        >
          <span className="ab-mark">
            <WatchIcon size={20} weight="bold" />
          </span>
          <h1>盘坊工具箱</h1>
        </a>
        <button
          className="ab-auth ab-button"
          type="button"
          disabled={loginBusy}
          onClick={() => {
            if (token) logout()
            else void login()
          }}
        >
          {token ? "退出登录" : loginBusy ? "正在打开…" : "爱发电登录"}
        </button>
        {screen && (
          <label className="ab-device" title={launch.device || "适配设备"}>
            <WatchIcon size={17} />
            <span>{DEVICES[launch.canvas].name}</span>
            <span className="ab-device-size">
              {screen[0]}×{screen[1]}
            </span>
            <CaretDownIcon size={13} />
            <select
              value={launch.canvas}
              aria-label="适配设备和画布"
              onChange={(event) =>
                updateLaunch({ ...launch, canvas: Number(event.target.value) })
              }
            >
              {DEVICES.map(({ name, screen }, i) => (
                <option key={keyOf(screen)} value={i}>
                  {name} {screen[0]}×{screen[1]}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      <nav className="ab-tabs" aria-label="表盘类型">
        {(["video", "depth"] as const).map((tab) => (
          <button
            key={tab}
            aria-pressed={launch.tab === tab}
            type="button"
            onClick={() => {
              if (tab !== launch.tab || editor) updateLaunch({ ...launch, tab })
            }}
          >
            {tab === "video" ? (
              <FilmStripIcon size={20} />
            ) : (
              <StackIcon size={20} />
            )}
            {kindLabel[tab]}
          </button>
        ))}
      </nav>
      {message && (
        <p className="ab-message ab-app-message" role="status">
          {message}
        </p>
      )}

      {!screen ? (
        <main className="ab-home">
          <div className="ab-card ab-empty" role="status">
            <p>{launch.device}</p>
            <p>当前机型暂未适配</p>
          </div>
        </main>
      ) : editor && token ? (
        <main>
          <div className="ab-editor-header">
            <button
              className="ab-button ab-icon-button"
              type="button"
              aria-label="返回模板"
              onClick={() => {
                setEditor(undefined)
                window.scrollTo(0, 0)
              }}
            >
              <ArrowLeftIcon size={20} />
            </button>
            <h2>{editor.style.name}</h2>
          </div>
          {editor.kind === "video" ? (
            <VideoEditor
              key={editor.style.id}
              style={editor.style}
              token={token}
              pk={launch.pk}
              onSubmitted={videoSubmitted}
            />
          ) : (
            <DepthEditor
              key={editor.style.id}
              style={editor.style}
              token={token}
              pk={launch.pk}
              onDone={depthDone}
            />
          )}
        </main>
      ) : (
        <main className="ab-home">
          <div className="ab-template-list">
            <h2>选择模板</h2>
            {launch.tab === "video" && !token ? (
              <div className="ab-card ab-empty">
                <LockSimpleIcon size={23} />
                <p>登录爱发电查看视频模板和解锁状态。</p>
                <button
                  type="button"
                  className="ab-button ab-primary"
                  disabled={loginBusy}
                  onClick={() => void login()}
                >
                  {loginBusy ? "正在打开…" : "爱发电登录"}
                </button>
              </div>
            ) : (
              <>
                {loadError && (
                  <div className="ab-card ab-empty" role="alert">
                    <p>{loadError}</p>
                    <button
                      className="ab-button"
                      type="button"
                      onClick={() => setCatalogRefresh((n) => n + 1)}
                    >
                      重试
                    </button>
                  </div>
                )}
                {!visible && !loadError && (
                  <div className="ab-card ab-empty" role="status">
                    正在读取模板…
                  </div>
                )}
                {visible?.tab === "video" &&
                  (matching.length ? (
                    matching.map((template) => (
                      <VideoGroup
                        key={template.id + keyOf(screen)}
                        template={template}
                        screen={screen}
                        onSelect={(style) => {
                          if (template.unlocked)
                            openEditor({ kind: "video", style })
                          else
                            setAccess({
                              title: style.name,
                              url: template.buy_url,
                              product: template.name,
                            })
                        }}
                      />
                    ))
                  ) : (
                    <div className="ab-card ab-empty">
                      此设备暂时没有视频模板。
                    </div>
                  ))}
                {visible?.tab === "depth" &&
                  (visible.data.items.length ? (
                    <section className="ab-card ab-catalog">
                      <div className="ab-grid">
                        {visible.data.items
                          .filter(
                            (style) => keyOf(style.screen) === keyOf(screen),
                          )
                          .map((style) => (
                            <TemplateTile
                              key={style.id}
                              id={style.id}
                              name={style.name}
                              screen={style.screen}
                              src={style.thumb_url}
                              locked={!token || !visible.data.unlocked}
                              onClick={() => chooseDepth(style, visible.data)}
                            />
                          ))}
                      </div>
                    </section>
                  ) : (
                    <div className="ab-card ab-empty">
                      此设备暂时没有景深模板。
                    </div>
                  ))}
              </>
            )}
          </div>
          <Recent
            items={items}
            error={jobsError}
            hasPk={!!launch.pk}
            token={token}
            onRefresh={() => setJobsRefresh((n) => n + 1)}
            onInstall={(job) => install.current(job)}
          />
        </main>
      )}
      <footer className="ab-footer">
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer nofollow">
          粤ICP备2026135374号-1
        </a>
        <a
          href="https://beian.mps.gov.cn/#/query/webSearch?code=44060602003591"
          target="_blank"
          rel="noopener noreferrer nofollow"
        >
          粤公网安备44060602003591号
        </a>
      </footer>
      {access && (
        <Dialog title={access.title} onClose={() => setAccess(undefined)}>
          <p>
            {token
              ? "请在爱发电解锁" +
                (access.product ? "「" + access.product + "」" : "此模板") +
                "。"
              : "登录爱发电后可查看解锁状态。"}
          </p>
          {token ? (
            <div className="ab-actions">
              <a
                className="ab-button ab-primary"
                href={access.url || "https://afdian.com/a/Hobjl"}
                target={launch.ext ? "_blank" : "_self"}
                rel="noopener noreferrer"
              >
                去爱发电解锁 <ArrowSquareOutIcon size={16} />
              </a>
              <button
                className="ab-button"
                type="button"
                onClick={() => {
                  setAccess(undefined)
                  setCatalogRefresh((n) => n + 1)
                }}
              >
                刷新解锁状态
              </button>
            </div>
          ) : (
            <>
              {message && (
                <p className="ab-message ab-error" role="alert">
                  {message}
                </p>
              )}
              <button
                className="ab-button ab-primary"
                type="button"
                disabled={loginBusy}
                onClick={() => void login()}
              >
                {loginBusy ? "正在打开…" : "爱发电登录"}
              </button>
            </>
          )}
        </Dialog>
      )}
      {completed && token && (
        <Dialog title="制作完成" onClose={() => setCompleted(undefined)}>
          <p className="ab-complete">
            <CheckCircleIcon size={24} />
            {launch.scheme === "panfang"
              ? "已完成，请切回盘坊安装。"
              : "已完成，请切回 AstroBox 安装。"}
          </p>
          <a
            className="ab-button ab-primary"
            href={installHref(completed, token, true, launch.scheme)}
          >
            {launch.scheme === "panfang" ? "打开盘坊" : "打开 AstroBox"}
          </a>
        </Dialog>
      )}
    </div>
  )
}

createRoot(document.getElementById("root")!).render(<App />)
