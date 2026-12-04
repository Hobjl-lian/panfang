import { PauseIcon, PlayIcon } from "@phosphor-icons/react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { GenCustomColorPanel } from "../Slider"
import {
  api,
  apiResponse,
  errorText,
  throwIfAborted,
  videoLayers,
  type Job,
  type Screen,
  type VideoStyle,
} from "./api"
import {
  blobCanvas,
  canvasBlob,
  context,
  DEFAULT_POSE,
  drawBackground,
  makeCanvas,
  photoCanvas,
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
import { PHOTO_ACCEPT } from "./photoFile"
import Timeline, { type Trim } from "./Timeline"
import {
  clampCrop,
  drawVideoFrame,
  framePlan,
  MAX_DURATION,
  mediaFrame,
  MIB,
  openVideo,
  QUALITY,
  readMedia,
  seekVideo,
  type Media,
  type Quality,
} from "./videoMedia"
import { zipFrames } from "./zip"

const QUALITY_OPTIONS = (Object.keys(QUALITY) as Quality[]).map(
  (key) => [key, QUALITY[key].label] as const,
)
const MODE_OPTIONS = [
  ["once", "播放一次"],
  ["loop", "循环"],
] as const

export default function VideoEditor({
  style,
  token,
  pk,
  onSubmitted,
}: {
  style: VideoStyle
  token: string
  pk: string
  onSubmitted: (job: Pick<Job, "id" | "kind">) => void
}) {
  const screen = useMemo<Screen>(
    () => [style.canvas_w, style.canvas_h],
    [style],
  )
  const [w, h] = screen
  const slot = style.slot_config
  const stage = useRef<HTMLCanvasElement>(null)
  const [media, setMedia] = useState<Media | null>(null)
  const mediaRef = useRef<Media | null>(null)
  const mediaRequest = useRef<AbortController | null>(null)
  const bgRequest = useRef<AbortController | null>(null)
  const buildRequest = useRef<AbortController | null>(null)
  const [loading, setLoading] = useState(false)
  const [trim, setTrim] = useState<Trim>({ start: 0, end: 0 })
  const [current, setCurrent] = useState(0)
  const [quality, setQuality] = useState<Quality>("standard")
  const [mode, setMode] = useState<"once" | "loop">("once")
  const [playing, setPlaying] = useState(false)
  const playTime = useRef(0)
  const seekRequest = useRef<AbortController | null>(null)
  const [pose, setPose] = useState(DEFAULT_POSE)
  const [target, setTarget] = useState<"video" | "bg">("video")
  const [bgMode, setBgMode] = useState<"" | "photo" | "color">("")
  const [bgPose, setBgPose] = useState(DEFAULT_POSE)
  const [bgPhoto, setBgPhoto] = useState<HTMLCanvasElement | null>(null)
  const bgPhotoRef = useRef<HTMLCanvasElement | null>(null)
  const bgRendered = useRef<HTMLCanvasElement | null>(null)
  const [bgColor, setBgColor] = useState("")
  const [colorPanelVersion, setColorPanelVersion] = useState(0)
  const [blur, setBlur] = useState(slot?.bg_defaults?.blur ?? 8)
  const [darken, setDarken] = useState(slot?.bg_defaults?.darken ?? 0.3)
  const colors = style.frame_colors ?? []
  const [frameColor, setFrameColor] = useState(
    colors[0] ? String(colors[0].i) : "",
  )
  const [frameImage, setFrameImage] = useState<{
    color: string
    image: HTMLCanvasElement
  }>()
  const [frameFailed, setFrameFailed] = useState(false)
  const overlays = useMemo(() => videoLayers(style), [style])
  const [error, setError] = useState("")
  const [progress, setProgress] = useState("")
  const [bgLoading, setBgLoading] = useState(false)
  const bgReady =
    !slot ||
    (bgMode === "photo" && !!bgPhoto) ||
    (bgMode === "color" && !!bgColor)
  const busy = !!progress
  const plan = media ? framePlan(trim.start, trim.end, quality, style) : null
  const maxBin =
    style.max_bin || (w === 432 ? 35 : w === 336 || w === 212 ? 30 : 25) * MIB

  useEffect(
    () => () => {
      mediaRequest.current?.abort()
      seekRequest.current?.abort()
      bgRequest.current?.abort()
      buildRequest.current?.abort()
      mediaRef.current?.dispose()
      releaseCanvas(bgPhotoRef.current)
      releaseCanvas(bgRendered.current)
    },
    [],
  )

  useEffect(() => {
    setFrameImage(undefined)
    if (!frameColor) return
    const task = new AbortController()
    let frame: HTMLCanvasElement | undefined
    setFrameFailed(false)
    const path =
      "/v1/video/style/" +
      encodeURIComponent(style.id) +
      "/frame/" +
      encodeURIComponent(frameColor)
    void apiResponse(path, token, { signal: task.signal })
      .then((response) => response.blob())
      .then((blob) => blobCanvas(blob, task.signal))
      .then((image) => {
        if (task.signal.aborted) releaseCanvas(image)
        else {
          frame = image
          setFrameImage({ color: frameColor, image })
        }
      })
      .catch(() => {
        if (!task.signal.aborted) setFrameFailed(true)
      })
    return () => {
      task.abort()
      releaseCanvas(frame)
    }
  }, [frameColor, style.id, token])

  const makeBackground = useCallback(
    (out: HTMLCanvasElement) => {
      drawBackground(
        context(out),
        screen,
        bgMode === "photo" ? bgPhoto : null,
        bgPose,
        bgMode === "color" ? bgColor : "",
        blur,
        darken,
      )
    },
    [screen, bgMode, bgPhoto, bgPose, bgColor, blur, darken],
  )

  useEffect(() => {
    if (!slot) return
    bgRendered.current ??= makeCanvas(w, h)
    makeBackground(bgRendered.current)
  }, [slot, w, h, makeBackground])

  const drawRef = useRef<(at: number) => void>(() => {})
  drawRef.current = (at) => {
    if (!stage.current) return
    const ctx = context(stage.current)
    ctx.clearRect(0, 0, w, h)
    if (slot && bgRendered.current) ctx.drawImage(bgRendered.current, 0, 0)
    if (media && (media.kind === "gif" || media.video.readyState >= 2)) {
      drawVideoFrame(ctx, mediaFrame(media, at), media, pose, slot)
    }
    if (frameImage?.color === frameColor)
      ctx.drawImage(frameImage.image, 0, 0, w, h)
  }

  useEffect(() => {
    drawRef.current(current)
  }, [current, media, pose, frameImage, frameColor, makeBackground])

  useEffect(() => {
    if (media?.kind !== "video") return
    const redraw = () => drawRef.current(media.video.currentTime)
    media.video.addEventListener("loadeddata", redraw)
    media.video.addEventListener("seeked", redraw)
    return () => {
      media.video.removeEventListener("loadeddata", redraw)
      media.video.removeEventListener("seeked", redraw)
    }
  }, [media])

  useEffect(() => {
    if (!playing || !media) return
    const start = performance.now()
    let from = playTime.current
    let base = start
    let raf = 0
    let lastUpdate = -Infinity
    const task = new AbortController()
    let looping = false

    const tick = (now: number) => {
      const video = media.kind === "video" ? media.video : null
      let time = video ? video.currentTime : from + (now - base) / 1000
      if (!looping && (time >= trim.end || video?.ended)) {
        if (mode === "once") {
          video?.pause()
          setCurrent(trim.end)
          setPlaying(false)
          return
        }
        time = from = trim.start
        base = now
        if (video) {
          looping = true
          void seekVideo(video, time, task.signal)
            .then(() => {
              if (!task.signal.aborted) return video.play()
            })
            .catch((error) => {
              if (!task.signal.aborted) {
                setPlaying(false)
                setError(errorText(error))
              }
            })
            .finally(() => {
              looping = false
            })
        }
      }
      if (!looping) drawRef.current(time)
      if (!looping && now - lastUpdate > 90) {
        setCurrent(time)
        lastUpdate = now
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      task.abort()
      cancelAnimationFrame(raf)
      if (media.kind === "video") media.video.pause()
    }
  }, [media, mode, playing, trim])

  function setVideoPose(next: Pose) {
    if (!media) return
    setPose(clampCrop(next, media, slot?.window.w ?? w, slot?.window.h ?? h))
  }

  const editingBg = !!slot && target === "bg"
  const canDrag =
    !busy && (editingBg ? !!bgPhoto && bgMode === "photo" : !!media)
  const gesture = usePoseGesture(
    screen,
    editingBg ? bgPose : pose,
    editingBg ? setBgPose : setVideoPose,
    canDrag,
    editingBg ? 0.35 : 1,
    4,
    editingBg ? undefined : slot?.window,
  )

  function stopPlayback() {
    const source = mediaRef.current
    if (source?.kind === "video") source.video.pause()
    setPlaying(false)
  }

  async function chooseMedia(file: File) {
    stopPlayback()
    mediaRequest.current?.abort()
    seekRequest.current?.abort()
    const task = new AbortController()
    mediaRequest.current = task
    setLoading(true)
    setError("")
    let selected: Media | undefined
    try {
      selected = await readMedia(file, task.signal)
      throwIfAborted(task.signal)
      mediaRef.current?.dispose()
      mediaRef.current = selected
      setMedia(selected)
      selected = undefined
      setPose(DEFAULT_POSE)
      setCurrent(0)
      setTrim({
        start: 0,
        end: Math.min(MAX_DURATION, mediaRef.current.duration),
      })
      setTarget("video")
    } catch (error) {
      selected?.dispose()
      if (!task.signal.aborted) setError(errorText(error))
    } finally {
      if (!task.signal.aborted) setLoading(false)
    }
  }

  function seek(time: number) {
    stopPlayback()
    setCurrent(time)
    seekRequest.current?.abort()
    if (media?.kind !== "video") return
    const task = new AbortController()
    seekRequest.current = task
    void seekVideo(media.video, time, task.signal).catch((error) => {
      if (!task.signal.aborted) setError(errorText(error))
    })
  }

  async function togglePlay() {
    if (!media) return
    if (playing) {
      stopPlayback()
      return
    }
    const time =
      current < trim.start || current >= trim.end - 0.02 ? trim.start : current
    playTime.current = time
    setCurrent(time)
    seekRequest.current?.abort()
    const task = new AbortController()
    seekRequest.current = task
    try {
      if (media.kind === "video") {
        media.video.currentTime = time
        await media.video.play()
      }
      throwIfAborted(task.signal)
      setPlaying(true)
    } catch (error) {
      if (!task.signal.aborted) setError("无法播放预览，请重新选择视频")
    }
  }

  function resetBg() {
    setBgPose(DEFAULT_POSE)
    setBlur(slot?.bg_defaults?.blur ?? 8)
    setDarken(slot?.bg_defaults?.darken ?? 0.3)
  }

  function installBg(photo: HTMLCanvasElement, nextPose = DEFAULT_POSE) {
    releaseCanvas(bgPhotoRef.current)
    bgPhotoRef.current = photo
    setBgPhoto(photo)
    setBgMode("photo")
    resetBg()
    setBgPose(nextPose)
    setTarget("bg")
  }

  async function chooseBg(file?: File, releaseFile?: () => void) {
    bgRequest.current?.abort()
    const task = new AbortController()
    bgRequest.current = task
    setError("")
    setBgLoading(true)
    let closeVideo: (() => void) | undefined
    let photo: HTMLCanvasElement | undefined
    try {
      if (file) photo = await photoCanvas(file, task.signal, releaseFile)
      else if (media) {
        const decoder =
          media.kind === "video"
            ? await openVideo(media.url, task.signal)
            : null
        closeVideo = decoder?.dispose
        if (decoder) await seekVideo(decoder.video, trim.start, task.signal)
        const scale = Math.min(1, 1200 / Math.max(media.width, media.height))
        photo = makeCanvas(
          Math.max(1, Math.round(media.width * scale)),
          Math.max(1, Math.round(media.height * scale)),
        )
        context(photo).drawImage(
          decoder?.video ?? mediaFrame(media, trim.start),
          0,
          0,
          photo.width,
          photo.height,
        )
      }
      throwIfAborted(task.signal)
      if (photo) {
        installBg(
          photo,
          file
            ? DEFAULT_POSE
            : { ...DEFAULT_POSE, flipX: pose.flipX, flipY: pose.flipY },
        )
        photo = undefined
      }
    } catch (error) {
      if (!task.signal.aborted) setError(errorText(error))
    } finally {
      closeVideo?.()
      releaseCanvas(photo)
      if (!task.signal.aborted) setBgLoading(false)
    }
  }

  async function generate() {
    if (!media || !plan || !bgReady || !pk || buildRequest.current) return
    stopPlayback()
    const task = new AbortController()
    buildRequest.current = task
    setError("")
    setProgress("正在抽帧…")
    let dispose: (() => void) | undefined
    let output: HTMLCanvasElement | undefined
    let background: HTMLCanvasElement | undefined
    try {
      const decoder =
        media.kind === "video" ? await openVideo(media.url, task.signal) : null
      dispose = decoder?.dispose
      output = makeCanvas(slot?.sprite_box.w ?? w, slot?.sprite_box.h ?? h)
      const ctx = context(output)
      const frames: Blob[] = []
      let total = 22
      for (let index = 0; index < plan.count; index++) {
        throwIfAborted(task.signal)
        const time = trim.start + (index * (trim.end - trim.start)) / plan.count
        if (decoder) await seekVideo(decoder.video, time, task.signal)
        ctx.clearRect(0, 0, output.width, output.height)
        drawVideoFrame(
          ctx,
          decoder?.video ?? mediaFrame(media, time),
          media,
          pose,
          slot,
          true,
        )
        const png = await canvasBlob(output)
        frames.push(png)
        total += png.size + 92
        if (total > 80 * MIB || total * 0.5 + MIB > maxBin) {
          throw new Error(
            "预计成品超过 " +
              Math.round(maxBin / MIB) +
              " MB，请缩短片段或降低流畅度",
          )
        }
        if (index % 4 === 0 || index === plan.count - 1)
          setProgress("正在抽帧 " + (index + 1) + " / " + plan.count)
      }
      dispose?.()
      dispose = undefined
      releaseCanvas(output)
      output = undefined
      setProgress("正在打包帧…")
      const zip = await zipFrames(frames, task.signal)
      const form = new FormData()
      form.set("file", zip, "frames.zip")
      form.set("style_id", style.id)
      form.set("count", String(plan.count))
      form.set("fps", String(plan.fps))
      form.set("mode", mode)
      form.set("device_pubkey", pk)
      if (frameColor) form.set("frame_color", frameColor)
      if (slot) {
        background = makeCanvas(w, h)
        makeBackground(background)
        form.set("bg_image", await canvasBlob(background), "bg.png")
      }
      setProgress("正在上传…")
      const { job } = await api<{ job: { id: string } }>(
        "/v1/video/jobs",
        token,
        {
          method: "POST",
          body: form,
          signal: task.signal,
        },
      )
      if (!job?.id) throw new Error("未收到制作任务，请先查看最近制作")
      throwIfAborted(task.signal)
      onSubmitted({ id: job.id, kind: "video" })
    } catch (error) {
      if (!task.signal.aborted) setError(errorText(error))
    } finally {
      dispose?.()
      releaseCanvas(output)
      releaseCanvas(background)
      buildRequest.current = null
      if (!task.signal.aborted) setProgress("")
    }
  }

  return (
    <div className="ab-editor">
      <div className="ab-preview-panel ab-card">
        <WatchStage
          screen={screen}
          canvasRef={stage}
          gesture={canDrag ? gesture : undefined}
        >
          {!media && (!slot || !bgReady) && style.preview_url && (
            <img className="ab-dial-layer" alt="" src={style.preview_url} />
          )}
          {(media || (slot && bgReady)) &&
            overlays.map((url, index) => (
              <img key={index} className="ab-dial-layer" src={url} alt="" />
            ))}
        </WatchStage>
        {media && (
          <div className="ab-preview-bar">
            <button
              className="ab-icon-button ab-button"
              aria-label={playing ? "暂停" : "播放片段"}
              onClick={() => void togglePlay()}
              disabled={busy}
              type="button"
            >
              {playing ? (
                <PauseIcon weight="fill" />
              ) : (
                <PlayIcon weight="fill" />
              )}
            </button>
            <span className="ab-meta ab-file-name" title={media.name}>
              {media.name}
            </span>
            <span className="ab-meta">{current.toFixed(1)}s</span>
          </div>
        )}
        {slot && media && (
          <Options
            label="拖动预览时调整"
            value={target}
            onChange={setTarget}
            options={[
              ["video", "调整视频"],
              ["bg", "调整底图"],
            ]}
          />
        )}
      </div>
      <fieldset
        className="ab-editor-fields"
        disabled={busy}
        aria-label="视频表盘设置"
      >
        <Section title="视频或 GIF">
          <FileButton
            label={loading ? "正在读取…" : media ? "更换素材" : "选择素材"}
            accept="video/*,image/gif,.gif"
            onFile={chooseMedia}
            disabled={loading || bgLoading}
          />
          <p className="ab-meta">
            iPhone 实况照片可以先在相册中选择「存储为视频」。
          </p>
        </Section>
        {colors.length > 1 && (
          <Section title="相框">
            <div className="ab-swatches">
              {colors.map((color) => (
                <button
                  className="ab-swatch"
                  key={color.i}
                  type="button"
                  title={color.name}
                  aria-label={color.name}
                  aria-pressed={frameColor === String(color.i)}
                  style={{ backgroundColor: color.swatch }}
                  onClick={() => setFrameColor(String(color.i))}
                />
              ))}
            </div>
          </Section>
        )}
        {frameFailed && (
          <p className="ab-message" role="status">
            相框预览加载失败，制作时仍会应用所选颜色。
          </p>
        )}
        {media && (
          <Timeline
            key={media.name + ":" + media.duration}
            media={media}
            trim={trim}
            current={current}
            onSeek={seek}
            onTrim={(next, time) => {
              stopPlayback()
              setTrim(next)
              setCurrent(time)
            }}
          />
        )}
        {media && (
          <Section title="视频画面">
            <p className="ab-meta">拖动预览调整位置，双指缩放。</p>
            <PoseControls
              pose={pose}
              onChange={(next) => {
                setTarget("video")
                setVideoPose(next)
              }}
              min={1}
              rotation={false}
            />
          </Section>
        )}
        {slot && (
          <Section
            title="底部背景"
            aside={!bgReady && <span className="ab-meta">必选</span>}
          >
            <Options
              label="底部背景类型"
              value={bgMode}
              options={[
                ["photo", "照片"],
                ["color", "纯色"],
              ]}
              onChange={(value) => {
                setBgMode(value)
                setTarget("bg")
              }}
            />
            {bgMode === "photo" && (
              <>
                <div className="ab-actions">
                  <FileButton
                    label={bgLoading ? "正在读取…" : "选择底图"}
                    accept={PHOTO_ACCEPT}
                    onFile={chooseBg}
                    disabled={bgLoading}
                  />
                  <button
                    type="button"
                    className="ab-button"
                    onClick={() => void chooseBg()}
                    disabled={!media || bgLoading}
                  >
                    提取片段首帧
                  </button>
                </div>
                {bgPhoto && (
                  <>
                    <PoseControls
                      pose={bgPose}
                      onChange={setBgPose}
                      onReset={resetBg}
                    />
                    <Slider
                      label="模糊"
                      value={blur}
                      max={30}
                      onChange={setBlur}
                    />
                    <Slider
                      label="压暗"
                      value={darken * 100}
                      max={85}
                      text={Math.round(darken * 100) + "%"}
                      onChange={(value) => setDarken(value / 100)}
                    />
                  </>
                )}
              </>
            )}
            {bgMode === "color" && (
              <>
                {!!slot.solid_colors?.length && (
                  <div className="ab-swatches">
                    {slot.solid_colors.map((color) => (
                      <button
                        className="ab-swatch"
                        key={color}
                        type="button"
                        aria-label={"底色 " + color}
                        aria-pressed={bgColor === color}
                        style={{ backgroundColor: color }}
                        onClick={() => {
                          setBgColor(color)
                          setColorPanelVersion((version) => version + 1)
                        }}
                      />
                    ))}
                  </div>
                )}
                <GenCustomColorPanel
                  key={colorPanelVersion}
                  value={bgColor}
                  onChange={setBgColor}
                  placeholder="拖动滑杆选择底色"
                />
              </>
            )}
          </Section>
        )}
        <Section
          title="播放设置"
          aside={
            plan && (
              <span className="ab-meta">
                {plan.count} 帧（{plan.fps.toFixed(1)} fps）
              </span>
            )
          }
        >
          <Options
            label="流畅度"
            value={quality}
            options={QUALITY_OPTIONS}
            onChange={setQuality}
          />
          <Options
            label="播放方式"
            value={mode}
            options={MODE_OPTIONS}
            onChange={(value) => {
              stopPlayback()
              setMode(value)
            }}
          />
          <p className="ab-meta">
            建议选 3 秒以内的片段，用省电或标准档，播放一次。
          </p>
        </Section>
      </fieldset>
      <div className="ab-submit">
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
          className="ab-button ab-primary"
          type="button"
          disabled={!media || !bgReady || !pk || busy || loading || bgLoading}
          onClick={() => void generate()}
        >
          {progress || "制作视频表盘"}
        </button>
      </div>
    </div>
  )
}
