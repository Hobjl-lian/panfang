import {
  ArrowArcLeftIcon,
  ArrowArcRightIcon,
  EraserIcon,
  PaintBrushIcon,
} from "@phosphor-icons/react"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react"
import { composeForeground, context, makeCanvas, releaseCanvas } from "./canvas"
import { Dialog, Options, Slider } from "./controls"

interface Point {
  x: number
  y: number
}
const LIMIT = 20

function captureAlpha(mask: HTMLCanvasElement) {
  const { width, height } = mask
  const { data } = context(mask, true).getImageData(0, 0, width, height)
  const alpha = new Uint8Array(width * height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3]
  return alpha
}

function restoreAlpha(mask: HTMLCanvasElement, alpha: Uint8Array) {
  const ctx = context(mask, true)
  const pixels = ctx.createImageData(mask.width, mask.height)
  pixels.data.fill(255)
  for (let i = 0; i < alpha.length; i++) pixels.data[i * 4 + 3] = alpha[i]
  ctx.putImageData(pixels, 0, 0)
}

export default function MaskRepair({
  source,
  mask,
  initialMask,
  onApply,
  onClose,
}: {
  source: HTMLCanvasElement
  mask: HTMLCanvasElement
  initialMask: HTMLCanvasElement
  onApply: (mask: HTMLCanvasElement) => void
  onClose: () => void
}) {
  const output = useRef<HTMLCanvasElement>(null)
  const draft = useRef<HTMLCanvasElement | null>(null)
  const past = useRef<Uint8Array[]>([])
  const future = useRef<Uint8Array[]>([])
  const stroke = useRef<{ pointer: number; point: Point } | null>(null)
  const raf = useRef(0)
  const [sizes, setSizes] = useState({ past: 0, future: 0 })
  const [tool, setTool] = useState<"add" | "erase">("add")
  const [brush, setBrush] = useState(24)

  const refresh = useCallback(() => {
    if (output.current && draft.current)
      composeForeground(source, draft.current, output.current)
  }, [source])

  useEffect(() => {
    const board = makeCanvas(mask.width, mask.height)
    context(board, true).drawImage(mask, 0, 0)
    draft.current = board
    refresh()
    return () => {
      cancelAnimationFrame(raf.current)
      releaseCanvas(board)
      draft.current = null
    }
  }, [mask, refresh])

  function syncHistory() {
    setSizes({ past: past.current.length, future: future.current.length })
  }

  function checkpoint(board: HTMLCanvasElement) {
    past.current.push(captureAlpha(board))
    if (past.current.length > LIMIT) past.current.shift()
    future.current = []
    syncHistory()
  }

  function historyStep(from: Uint8Array[], to: Uint8Array[]) {
    const board = draft.current
    if (!board || stroke.current || !from.length) return
    const alpha = from.pop()
    if (!alpha) return
    to.push(captureAlpha(board))
    restoreAlpha(board, alpha)
    syncHistory()
    refresh()
  }

  function pos(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * mask.width,
      y: ((event.clientY - rect.top) / rect.height) * mask.height,
    }
  }

  function paint(
    board: HTMLCanvasElement,
    from: Point,
    to: Point,
    event: PointerEvent<HTMLCanvasElement>,
  ) {
    const ctx = context(board, true)
    const width =
      (brush * board.width) / event.currentTarget.getBoundingClientRect().width
    ctx.save()
    ctx.globalCompositeOperation =
      tool === "erase" ? "destination-out" : "source-over"
    ctx.fillStyle = ctx.strokeStyle = "#fff"
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.arc(from.x, from.y, width / 2, 0, 2 * Math.PI)
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
    ctx.restore()
    if (!raf.current)
      raf.current = requestAnimationFrame(() => {
        raf.current = 0
        refresh()
      })
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    const board = draft.current
    if (!board || stroke.current || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    checkpoint(board)
    const point = pos(event)
    stroke.current = { pointer: event.pointerId, point }
    paint(board, point, point, event)
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const board = draft.current
    const active = stroke.current
    if (!board || active?.pointer !== event.pointerId) return
    const point = pos(event)
    paint(board, active.point, point, event)
    active.point = point
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (stroke.current?.pointer === event.pointerId) stroke.current = null
  }

  function clear() {
    const board = draft.current
    if (!board || stroke.current) return
    checkpoint(board)
    const ctx = context(board, true)
    ctx.clearRect(0, 0, board.width, board.height)
    ctx.drawImage(initialMask, 0, 0)
    refresh()
  }

  function apply() {
    const board = draft.current
    if (!board) return
    const applied = makeCanvas(board.width, board.height)
    context(applied).drawImage(board, 0, 0)
    onApply(applied)
  }

  return (
    <Dialog title="修补前景" onClose={onClose} full>
      <div className="ab-repair-view">
        <canvas
          className="ab-repair-canvas"
          ref={output}
          width={mask.width}
          height={mask.height}
          aria-label="前景修补画布"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={end}
        />
      </div>
      <div className="ab-repair-tools">
        <Options
          label="修补工具"
          value={tool}
          options={[
            ["add", "补前景"],
            ["erase", "擦除前景"],
          ]}
          onChange={setTool}
        />
        <Slider
          label="笔刷"
          value={brush}
          min={6}
          max={85}
          onChange={setBrush}
          text={brush + "px"}
          icon={
            tool === "add" ? (
              <PaintBrushIcon size={15} />
            ) : (
              <EraserIcon size={15} />
            )
          }
        />
        <div className="ab-actions">
          <button
            className="ab-button"
            type="button"
            disabled={!sizes.past}
            onClick={() => historyStep(past.current, future.current)}
          >
            <ArrowArcLeftIcon size={17} />
            撤销
          </button>
          <button
            className="ab-button"
            type="button"
            disabled={!sizes.future}
            onClick={() => historyStep(future.current, past.current)}
          >
            <ArrowArcRightIcon size={17} />
            重做
          </button>
          <button className="ab-button" type="button" onClick={clear}>
            清除修补
          </button>
          <button
            className="ab-button ab-primary ab-repair-save"
            type="button"
            onClick={apply}
          >
            应用
          </button>
        </div>
      </div>
    </Dialog>
  )
}
