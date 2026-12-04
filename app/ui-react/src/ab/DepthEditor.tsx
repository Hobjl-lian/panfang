import {
  ClipboardTextIcon,
  ImageSquareIcon,
  PaintBrushIcon,
} from "@phosphor-icons/react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  api,
  ApiError,
  apiResponse,
  depthLayers,
  errorText,
  throwIfAborted,
  wait,
  type DepthStyle,
  type Job,
  type JobStatus,
} from "./api"
import {
  blobCanvas,
  canvasBlob,
  composeForeground,
  context,
  DEFAULT_POSE,
  drawBackground,
  drawLayers,
  drawPhoto,
  loadImage,
  makeCanvas,
  maskFromGrayscale,
  photoCanvas,
  photoGeom,
  releaseCanvas,
  type Pose,
} from "./canvas"
import {
  FileButton,
  Options,
  PoseControls,
  Section,
  Slider,
  usePoseGesture,
  WatchStage,
} from "./controls"
import MaskRepair from "./MaskRepair"
import { PHOTO_ACCEPT } from "./photoFile"

interface Matte {
  source: HTMLCanvasElement
  mask: HTMLCanvasElement
  initial: HTMLCanvasElement
  foreground: HTMLCanvasElement
  linked: boolean
}

interface Assets {
  photo: HTMLCanvasElement | null
  matte: Matte | null
}

interface MattingStatus {
  online: boolean
  fast_online: boolean
  backup_online: boolean
  queued: number
}

const EMPTY: Assets = { photo: null, matte: null }

function disposeAssets(old: Assets, next: Assets = EMPTY) {
  const canvases = (assets: Assets) => {
    const { photo, matte } = assets
    return new Set([
      photo,
      matte?.source,
      matte?.mask,
      matte?.initial,
      matte?.foreground,
    ])
  }
  const keep = canvases(next)
  for (const canvas of canvases(old))
    if (!keep.has(canvas)) releaseCanvas(canvas)
}

function buildMatte(
  source: HTMLCanvasElement,
  mask: HTMLCanvasElement,
  linked: boolean,
): Matte {
  const foreground = makeCanvas(source.width, source.height)
  composeForeground(source, mask, foreground)
  return { source, mask, initial: mask, foreground, linked }
}

function requireTransparency(source: HTMLCanvasElement) {
  const pixels = context(source, true).getImageData(
    0,
    0,
    source.width,
    source.height,
  ).data
  let transparent = false
  let visible = false
  for (let index = 3; index < pixels.length; index += 4) {
    transparent ||= pixels[index] < 255
    visible ||= pixels[index] > 0
    if (transparent && visible) return
  }
  throw new Error("请选择带透明背景的 PNG，或从 iPhone 相册拷贝照片主体后粘贴")
}

export default function DepthEditor({
  style,
  token,
  pk,
  onDone,
}: {
  style: DepthStyle
  token: string
  pk: string
  onDone: (job: Pick<Job, "id" | "kind">) => void
}) {
  const screen = style.screen
  const [w, h] = screen
  const stage = useRef<HTMLCanvasElement>(null)
  const assetRef = useRef<Assets>(EMPTY)
  const [assets, setAssets] = useState<Assets>(EMPTY)
  const segmentTask = useRef<AbortController | null>(null)
  const buildTask = useRef<AbortController | null>(null)
  const montage = useRef<HTMLCanvasElement | null>(null)
  const [depthOff, setDepthOff] = useState(false)
  const [pose, setPose] = useState(DEFAULT_POSE)
  const [fgPose, setFgPose] = useState(DEFAULT_POSE)
  const [target, setTarget] = useState<"bg" | "fg">("bg")
  const [extend, setExtend] = useState(true)
  const [blur, setBlur] = useState(0)
  const [darken, setDarken] = useState(0)
  const [title, setTitle] = useState("")
  const [repair, setRepair] = useState(false)
  const [res, setRes] = useState<512 | 768>(512)
  const [status, setStatus] = useState<MattingStatus>()
  const [photoProgress, setPhotoProgress] = useState("")
  const [submitProgress, setSubmitProgress] = useState("")
  const [error, setError] = useState("")
  const [layerRetry, setLayerRetry] = useState(0)
  const [layers, setLayers] = useState<{
    behind: HTMLImageElement[]
    above: HTMLImageElement[]
  }>()
  const [layerError, setLayerError] = useState(false)
  const urls = useMemo(() => depthLayers(style), [style])
  const hasForeground = !!assets.matte && !depthOff
  const separate = hasForeground && !assets.matte?.linked
  const editForeground = separate && (target === "fg" || !assets.photo)
  const canBuild =
    !!pk &&
    !!layers &&
    !photoProgress &&
    !submitProgress &&
    (depthOff ? !!assets.photo : hasForeground)

  useEffect(
    () => () => {
      segmentTask.current?.abort()
      buildTask.current?.abort()
      disposeAssets(assetRef.current)
      releaseCanvas(montage.current)
    },
    [],
  )

  useEffect(() => {
    const task = new AbortController()
    void (async () => {
      while (!task.signal.aborted) {
        try {
          const result = await api<MattingStatus>(
            "/v1/ab/depth/matting-status",
            token,
            { signal: task.signal },
          )
          if (!task.signal.aborted) setStatus(result)
        } catch {
          if (!task.signal.aborted) setStatus(undefined)
        }
        await wait(10_000, task.signal)
      }
    })().catch(() => {})
    return () => task.abort()
  }, [token])

  useEffect(() => {
    const task = new AbortController()
    setLayerError(false)
    void Promise.all([
      Promise.all(urls.behind.map((url) => loadImage(url, task.signal))),
      Promise.all(urls.above.map((url) => loadImage(url, task.signal))),
    ])
      .then(([behind, above]) => {
        if (!task.signal.aborted) setLayers({ behind, above })
      })
      .catch(() => {
        if (!task.signal.aborted) setLayerError(true)
      })
    return () => task.abort()
  }, [urls, layerRetry])

  const paintBackground = useCallback(
    (out: HTMLCanvasElement) => {
      drawBackground(
        context(out),
        screen,
        assets.photo,
        pose,
        "",
        blur,
        darken,
        extend,
      )
    },
    [screen, assets.photo, pose, blur, darken, extend],
  )

  useEffect(() => {
    montage.current ??= makeCanvas(w, h)
    paintBackground(montage.current)
  }, [paintBackground, w, h])

  const paintForeground = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      const matte = assets.matte
      if (depthOff || !matte) return
      drawPhoto(
        ctx,
        matte.foreground,
        photoGeom(matte.source, screen, matte.linked ? pose : fgPose),
      )
    },
    [assets.matte, depthOff, fgPose, pose, screen],
  )

  useEffect(() => {
    if (!stage.current || !montage.current) return
    const ctx = context(stage.current)
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(montage.current, 0, 0)
    drawLayers(ctx, layers?.behind ?? [], screen)
    paintForeground(ctx)
    drawLayers(ctx, layers?.above ?? [], screen)
  }, [layers, paintBackground, paintForeground, screen, w, h])

  function changeAssets(next: Assets) {
    disposeAssets(assetRef.current, next)
    assetRef.current = next
    setAssets(next)
  }

  function resetPose() {
    setPose(DEFAULT_POSE)
    setBlur(0)
    setDarken(0)
    setExtend(true)
  }

  function subjectPose(source: HTMLCanvasElement) {
    const fit = Math.min(w / source.width, h / source.height)
    const cover = Math.max(w / source.width, h / source.height)
    return { ...DEFAULT_POSE, scale: Math.max(0.15, (0.8 * fit) / cover) }
  }

  async function selectPhoto(
    file: Blob,
    kind: "segment" | "transparent" | "background",
    releaseFile?: () => void,
  ) {
    if (buildTask.current || repair) return
    segmentTask.current?.abort()
    const task = new AbortController()
    segmentTask.current = task
    setPhotoProgress("正在读取照片…")
    setError("")
    let local: HTMLCanvasElement | undefined
    let unownedMask: HTMLCanvasElement | undefined

    try {
      local = await photoCanvas(file, task.signal, releaseFile)
      throwIfAborted(task.signal)
      if (kind === "transparent") {
        requireTransparency(local)
        unownedMask = makeCanvas(local.width, local.height)
        const maskCtx = context(unownedMask)
        maskCtx.fillStyle = "#fff"
        maskCtx.fillRect(0, 0, local.width, local.height)
        const matte = buildMatte(local, unownedMask, false)
        setFgPose(subjectPose(local))
        changeAssets({ photo: assetRef.current.photo, matte })
        local = unownedMask = undefined
        setDepthOff(false)
        setTarget("fg")
        return
      }

      const photo = local
      local = undefined
      if (kind === "background") {
        const old = assetRef.current.matte
        const matte = old ? { ...old, linked: false } : null
        if (old?.linked) setFgPose(pose)
        changeAssets({ photo, matte })
        resetPose()
        setTarget("bg")
        return
      }
      changeAssets({ photo, matte: null })
      resetPose()
      setDepthOff(false)
      setTarget("bg")
      setPhotoProgress("正在上传照片…")
      const form = new FormData()
      form.set("photo", await canvasBlob(photo, "image/jpeg", 0.9), "photo.jpg")
      form.set("res", String(res))
      const { id } = await api<{ id: string }>("/v1/ab/depth/segment", token, {
        method: "POST",
        body: form,
        signal: task.signal,
      })
      if (!id) throw new Error("没有收到抠图任务")
      const path = "/v1/ab/depth/segment/" + encodeURIComponent(id)
      setPhotoProgress("抠图排队中…")
      const deadline = Date.now() + 120_000
      while (Date.now() < deadline) {
        await wait(800, task.signal)
        const job = await api<{ status: JobStatus; error?: string }>(
          path,
          token,
          { signal: task.signal },
        )
        if (job.status === "failed")
          throw new Error(job.error || "自动抠图失败")
        if (job.status === "done") {
          const response = await apiResponse(path + "/mask", token, {
            signal: task.signal,
          })
          const maskImage = await blobCanvas(await response.blob(), task.signal)
          try {
            throwIfAborted(task.signal)
            unownedMask = maskFromGrayscale(maskImage, photo.width, photo.height)
          } finally {
            releaseCanvas(maskImage)
          }
          const matte = buildMatte(photo, unownedMask, true)
          changeAssets({ photo, matte })
          unownedMask = undefined
          return
        }
        setPhotoProgress(job.status === "running" ? "正在抠图…" : "抠图排队中…")
      }
      throw new Error("抠图排队时间较长，请稍后重试")
    } catch (error) {
      if (!task.signal.aborted) {
        const offline =
          error instanceof ApiError &&
          error.status === 409 &&
          error.code === "matting_offline"
        const reason = offline ? "自动抠图暂不可用" : errorText(error)
        setError(
          kind === "segment" ? reason + "。可直接导入透明前景图。" : reason,
        )
      }
    } finally {
      releaseCanvas(local)
      releaseCanvas(unownedMask)
      if (!task.signal.aborted) setPhotoProgress("")
    }
  }

  const pasteRef = useRef<(image: Blob) => void>(() => {})
  pasteRef.current = (image) => {
    void selectPhoto(image, "transparent")
  }
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const items = Array.from(event.clipboardData?.items ?? [])
      const image =
        items
          .find(
            (item) => item.kind === "file" && item.type.startsWith("image/"),
          )
          ?.getAsFile() ??
        Array.from(event.clipboardData?.files ?? []).find((file) =>
          file.type.startsWith("image/"),
        )
      if (!image) return
      event.preventDefault()
      pasteRef.current(image)
    }
    window.addEventListener("paste", paste)
    return () => window.removeEventListener("paste", paste)
  }, [])

  async function readClipboard() {
    try {
      const entries = await navigator.clipboard.read()
      const image = entries.find((entry) => entry.types.includes("image/png"))
      if (!image) throw new Error()
      await selectPhoto(await image.getType("image/png"), "transparent")
    } catch {
      setError("无法读取剪贴板。可重新拷贝照片主体后粘贴，或选择透明 PNG。")
    }
  }

  function updateMask(mask: HTMLCanvasElement) {
    const matte = assetRef.current.matte
    if (!matte) {
      releaseCanvas(mask)
      return
    }
    const foreground = makeCanvas(matte.source.width, matte.source.height)
    composeForeground(matte.source, mask, foreground)
    changeAssets({ ...assetRef.current, matte: { ...matte, mask, foreground } })
    setRepair(false)
  }

  const canDrag =
    !!(editForeground ? assets.matte : assets.photo) && !submitProgress
  const gest = usePoseGesture(
    screen,
    editForeground ? fgPose : pose,
    editForeground ? setFgPose : setPose,
    canDrag,
    editForeground ? 0.15 : 0.35,
    4,
  )

  async function build() {
    if (!canBuild || !layers || buildTask.current) return
    const task = new AbortController()
    buildTask.current = task
    setError("")
    setSubmitProgress("正在合成…")
    const bg = makeCanvas(w, h)
    const fg = makeCanvas(w, h)
    const preview = makeCanvas(w, h)
    try {
      paintBackground(bg)
      paintForeground(context(fg))
      const ctx = context(preview)
      ctx.drawImage(bg, 0, 0)
      drawLayers(ctx, layers.behind, screen)
      ctx.drawImage(fg, 0, 0)
      drawLayers(ctx, layers.above, screen)

      const form = new FormData()
      form.set("template_id", style.id)
      form.set("device_pubkey", pk)
      if (title.trim()) form.set("title", title.trim())
      const names = ["bg", "fg", "preview"]
      const blobs = await Promise.all(
        [bg, fg, preview].map((canvas) => canvasBlob(canvas)),
      )
      blobs.forEach((blob, i) => form.set(names[i], blob, names[i] + ".png"))
      throwIfAborted(task.signal)
      setSubmitProgress("正在制作…")
      const result = await api<{ id: string; kind: "depth"; status: "done" }>(
        "/v1/ab/depth/build",
        token,
        {
          method: "POST",
          body: form,
          signal: task.signal,
        },
      )
      if (!result.id || result.status !== "done")
        throw new Error("未收到制作结果，请先查看最近制作")
      throwIfAborted(task.signal)
      onDone(result)
    } catch (error) {
      if (!task.signal.aborted) setError(errorText(error))
    } finally {
      ;[bg, fg, preview].forEach(releaseCanvas)
      if (!task.signal.aborted) setSubmitProgress("")
      buildTask.current = null
    }
  }

  const emptyPreview = !assets.photo && !assets.matte
  return (
    <div className="ab-editor">
      <div className="ab-card ab-preview-panel">
        <WatchStage
          screen={screen}
          canvasRef={stage}
          gesture={canDrag ? gest : undefined}
        >
          {emptyPreview && style.thumb_url && (
            <img className="ab-dial-layer" src={style.thumb_url} alt="" />
          )}
        </WatchStage>
        {separate && assets.photo && (
          <Options
            label="拖动预览时调整"
            value={target}
            options={[
              ["bg", "调整背景"],
              ["fg", "调整前景"],
            ]}
            onChange={setTarget}
          />
        )}
        <p className="ab-meta">拖动预览调整位置，双指缩放。</p>
      </div>
      <fieldset
        className="ab-editor-fields"
        disabled={!!submitProgress}
        aria-label="景深表盘设置"
      >
        <Section
          title="照片与前景"
          aside={
            status?.online === false && (
              <span className="ab-meta">自动抠图离线</span>
            )
          }
        >
          <Options
            label="抠图精度"
            value={res}
            options={[
              [512, "标准 512"],
              [768, "精细 768"],
            ]}
            onChange={setRes}
          />
          <FileButton
            label="选照片自动抠图"
            accept={PHOTO_ACCEPT}
            onFile={(file, release) => selectPhoto(file, "segment", release)}
          />
          <div className="ab-actions">
            <FileButton
              label="导入透明前景图"
              accept={PHOTO_ACCEPT}
              onFile={(file, release) => selectPhoto(file, "transparent", release)}
            />
            {typeof navigator.clipboard?.read === "function" && (
              <button
                type="button"
                className="ab-button"
                onClick={() => void readClipboard()}
              >
                <ClipboardTextIcon size={17} />
                粘贴主体
              </button>
            )}
          </div>
          <p className="ab-meta">可粘贴从 iPhone 相册长按拷贝的照片主体。</p>
          {photoProgress && (
            <p className="ab-message" role="status">
              {photoProgress}
            </p>
          )}
          {status?.online === false && !photoProgress && (
            <p className="ab-meta">可直接导入或粘贴透明前景图。</p>
          )}
          <label className="ab-toggle">
            <span>
              关闭景深 <small>仅作普通照片背景</small>
            </span>
            <input
              type="checkbox"
              checked={depthOff}
              onChange={(event) => setDepthOff(event.target.checked)}
            />
          </label>
          {hasForeground && (
            <button
              type="button"
              className="ab-button"
              onClick={() => setRepair(true)}
              disabled={!!photoProgress}
            >
              <PaintBrushIcon size={17} />
              修补前景
            </button>
          )}
        </Section>

        <Section title="背景">
          <FileButton
            label={assets.photo ? "更换背景照片" : "选择背景照片"}
            accept={PHOTO_ACCEPT}
            onFile={(file, release) => selectPhoto(file, "background", release)}
          />
          {assets.photo && (
            <>
              <PoseControls
                pose={pose}
                onChange={(next) => {
                  setTarget("bg")
                  setPose(next)
                }}
                onReset={resetPose}
              />
              <label className="ab-toggle">
                <span>柔化延展</span>
                <input
                  type="checkbox"
                  checked={extend}
                  onChange={(event) => setExtend(event.target.checked)}
                />
              </label>
              <Slider label="模糊" value={blur} max={30} onChange={setBlur} />
              <Slider
                label="压暗"
                value={darken * 100}
                max={85}
                text={Math.round(darken * 100) + "%"}
                onChange={(value) => setDarken(value / 100)}
              />
            </>
          )}
        </Section>
        {separate && assets.matte && (
          <Section title="前景位置">
            <PoseControls
              pose={fgPose}
              min={0.15}
              onChange={(next) => {
                setTarget("fg")
                setFgPose(next)
              }}
              onReset={() => {
                if (assets.matte) setFgPose(subjectPose(assets.matte.source))
              }}
            />
          </Section>
        )}
        <Section title="表盘名称">
          <input
            className="ab-title-input"
            type="text"
            aria-label="表盘名称"
            placeholder={style.name}
            value={title}
            maxLength={30}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Section>
      </fieldset>
      <div className="ab-submit">
        {layerError && (
          <div className="ab-message ab-error" role="alert">
            模板图层加载失败。
            <button
              type="button"
              className="ab-link"
              onClick={() => setLayerRetry((n) => n + 1)}
            >
              重试
            </button>
          </div>
        )}
        {error && (
          <p className="ab-message ab-error" role="alert">
            {error}
          </p>
        )}
        {!pk && (
          <p className="ab-meta">
            请从 AstroBox 插件打开，制作完成后可回去安装。
          </p>
        )}
        <button
          type="button"
          className="ab-button ab-primary"
          disabled={!canBuild}
          onClick={() => void build()}
        >
          {submitProgress || "制作景深表盘"}
        </button>
      </div>
      {repair && assets.matte && (
        <MaskRepair
          source={assets.matte.source}
          mask={assets.matte.mask}
          initialMask={assets.matte.initial}
          onApply={updateMask}
          onClose={() => setRepair(false)}
        />
      )}
    </div>
  )
}
