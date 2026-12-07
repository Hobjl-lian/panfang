/**
 * Canvas 离屏渲染辅助。
 *
 * 拖拽滑杆时每帧都会重绘预览，离屏画布走池化复用，避免反复创建和销毁。
 * 模糊前先把画布边缘像素向外拉伸，Canvas 滤镜就不会把画布外当成透明黑，
 * 最终画面四周不会透出一圈黑边。
 */

/** 离屏画布池：按需取用，用完归还；限制上限避免异常调用撑大内存 */
const scratchPool: HTMLCanvasElement[] = []
const MAX_SCRATCH_CANVASES = 12

function takeCanvas(): HTMLCanvasElement {
  return scratchPool.pop() ?? document.createElement("canvas")
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  if (scratchPool.length < MAX_SCRATCH_CANVASES) scratchPool.push(canvas)
}

/** 重置画布尺寸与 2D 上下文状态，返回可直接绘制的上下文 */
function prepareCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): CanvasRenderingContext2D | null {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = "source-over"
  ctx.filter = "none"
  ctx.shadowBlur = 0
  ctx.shadowColor = "transparent"
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 0
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.clearRect(0, 0, w, h)
  return ctx
}

type SizedImageSource = CanvasImageSource & {
  naturalWidth?: number
  naturalHeight?: number
  videoWidth?: number
  videoHeight?: number
  width?: number
  height?: number
}

interface SourceSize {
  width: number
  height: number
}

/** 取图片源的原始像素尺寸（HTMLImageElement、Canvas、ImageBitmap、Video 都兼容） */
function sourceSize(img: CanvasImageSource): SourceSize {
  const src = img as SizedImageSource
  const width =
    src.naturalWidth ||
    src.videoWidth ||
    (typeof src.width === "number" && src.width > 0 ? src.width : 1)
  const height =
    src.naturalHeight ||
    src.videoHeight ||
    (typeof src.height === "number" && src.height > 0 ? src.height : 1)
  return { width: Math.max(1, width), height: Math.max(1, height) }
}

/**
 * 带边缘像素延展的模糊绘制。
 *
 * blurPx 不大于 0.3 时直接绘制。大于 0.3 时先在离屏画布上画清晰内容，
 * 再把上、下、左、右四条边与四个角的边缘像素向外拉伸，最后对整张外扩画布
 * 施加 blur 滤镜并绘制到目标上下文。目标上下文原有的变换与裁剪会保留。
 */
export function drawClampedBlur(
  targetCtx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  blurPx: number,
  drawContent: (ctx: CanvasRenderingContext2D) => void,
): void {
  const blur = Number.isFinite(blurPx) ? Math.max(0, blurPx) : 0
  if (blur <= 0.3) {
    drawContent(targetCtx)
    return
  }

  const width = Math.max(1, Math.round(cw))
  const height = Math.max(1, Math.round(ch))
  const src = takeCanvas()
  const padded = takeCanvas()
  try {
    const srcCtx = prepareCanvas(src, width, height)
    if (!srcCtx) {
      drawContent(targetCtx)
      return
    }
    drawContent(srcCtx)

    const pad = Math.min(96, Math.ceil(blur * 2.5) + 4)
    const paddedCtx = prepareCanvas(padded, width + pad * 2, height + pad * 2)
    if (!paddedCtx) {
      drawContent(targetCtx)
      return
    }

    paddedCtx.imageSmoothingEnabled = true
    paddedCtx.imageSmoothingQuality = "high"
    paddedCtx.drawImage(src, pad, pad)

    paddedCtx.imageSmoothingEnabled = false
    const right = pad + width
    const bottom = pad + height

    paddedCtx.drawImage(src, 0, 0, width, 1, pad, 0, width, pad)
    paddedCtx.drawImage(src, 0, height - 1, width, 1, pad, bottom, width, pad)
    paddedCtx.drawImage(src, 0, 0, 1, height, 0, pad, pad, height)
    paddedCtx.drawImage(src, width - 1, 0, 1, height, right, pad, pad, height)

    paddedCtx.drawImage(src, 0, 0, 1, 1, 0, 0, pad, pad)
    paddedCtx.drawImage(src, width - 1, 0, 1, 1, right, 0, pad, pad)
    paddedCtx.drawImage(src, 0, height - 1, 1, 1, 0, bottom, pad, pad)
    paddedCtx.drawImage(
      src,
      width - 1,
      height - 1,
      1,
      1,
      right,
      bottom,
      pad,
      pad,
    )

    targetCtx.save()
    targetCtx.imageSmoothingEnabled = true
    targetCtx.filter = `blur(${blur.toFixed(1)}px)`
    targetCtx.drawImage(padded, -pad, -pad)
    targetCtx.filter = "none"
    targetCtx.restore()
  } finally {
    releaseCanvas(src)
    releaseCanvas(padded)
  }
}

export type PhotoTransformGeom = {
  dw: number
  dh: number
  cx: number
  cy: number
  rad: number
  flipX?: boolean
  flipY?: boolean
}

/**
 * 照片表盘的延展背景。
 *
 * 照片完全盖住画布时直接画原图。照片缩进画框内时，先把图片四周最外圈像素
 * 向外拉伸并做强柔焦，作为铺满画布的底层；再把原图按同一变换画清晰，
 * 只对真正进入画框的那几条边做羽化，叠在柔焦层上形成无接缝过渡。
 * 最后按需要叠加整图模糊与压暗。
 */
export function drawExtendedPhotoBackground(
  targetCtx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  img: CanvasImageSource,
  geom: PhotoTransformGeom,
  blurPx: number,
  darken: number,
): void {
  const width = Math.max(1, Math.round(cw))
  const height = Math.max(1, Math.round(ch))
  const dw = Math.max(0.001, geom.dw)
  const dh = Math.max(0.001, geom.dh)
  const halfW = dw / 2
  const halfH = dh / 2
  const cos = Math.cos(geom.rad)
  const sin = Math.sin(geom.rad)

  let edgeLeft = false
  let edgeRight = false
  let edgeTop = false
  let edgeBottom = false
  let beyondX = 0
  let beyondY = 0

  const corners: Array<[number, number]> = [
    [0, 0],
    [width, 0],
    [0, height],
    [width, height],
  ]
  const EDGE_EPS = 0.5
  for (const [px, py] of corners) {
    const dx = px - geom.cx
    const dy = py - geom.cy
    const localX = dx * cos + dy * sin
    const localY = -dx * sin + dy * cos
    if (localX < -halfW - EDGE_EPS) {
      edgeLeft = true
      beyondX = Math.max(beyondX, -halfW - localX)
    } else if (localX > halfW + EDGE_EPS) {
      edgeRight = true
      beyondX = Math.max(beyondX, localX - halfW)
    }
    if (localY < -halfH - EDGE_EPS) {
      edgeTop = true
      beyondY = Math.max(beyondY, -halfH - localY)
    } else if (localY > halfH + EDGE_EPS) {
      edgeBottom = true
      beyondY = Math.max(beyondY, localY - halfH)
    }
  }

  const fullyCovered = !edgeLeft && !edgeRight && !edgeTop && !edgeBottom
  const base = takeCanvas()

  const drawPhoto = (ctx: CanvasRenderingContext2D) => {
    ctx.save()
    ctx.translate(geom.cx, geom.cy)
    ctx.rotate(geom.rad)
    if (geom.flipX || geom.flipY) {
      ctx.scale(geom.flipX ? -1 : 1, geom.flipY ? -1 : 1)
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(img, -halfW, -halfH, dw, dh)
    ctx.restore()
  }

  try {
    const baseCtx = prepareCanvas(base, width, height)
    if (!baseCtx) return

    if (fullyCovered) {
      drawPhoto(baseCtx)
    } else {
      const ext = takeCanvas()
      const clear = takeCanvas()
      try {
        const extCtx = prepareCanvas(ext, width, height)
        const clearCtx = prepareCanvas(clear, width, height)
        if (!extCtx || !clearCtx) {
          drawPhoto(baseCtx)
        } else {
          const srcSize = sourceSize(img)
          const edge = Math.min(
            Math.max(
              2,
              Math.min(
                4,
                Math.round(Math.min(srcSize.width, srcSize.height) * 0.012),
              ),
            ),
            srcSize.width,
            srcSize.height,
          )
          const extSide = Math.max(8, Math.ceil(Math.max(beyondX, beyondY)) + 8)

          extCtx.save()
          extCtx.translate(geom.cx, geom.cy)
          extCtx.rotate(geom.rad)

          // 原图按翻转绘制；边缘延展在未翻转的局部坐标里补，色块才能对齐接缝
          extCtx.save()
          if (geom.flipX || geom.flipY) {
            extCtx.scale(geom.flipX ? -1 : 1, geom.flipY ? -1 : 1)
          }
          extCtx.imageSmoothingEnabled = true
          extCtx.imageSmoothingQuality = "high"
          extCtx.drawImage(img, -halfW, -halfH, dw, dh)
          extCtx.restore()

          const topEdgeY = geom.flipY ? srcSize.height - edge : 0
          const bottomEdgeY = geom.flipY ? 0 : srcSize.height - edge
          const leftEdgeX = geom.flipX ? srcSize.width - edge : 0
          const rightEdgeX = geom.flipX ? 0 : srcSize.width - edge

          extCtx.save()
          if (geom.flipX) extCtx.scale(-1, 1)
          extCtx.drawImage(
            img,
            0,
            topEdgeY,
            srcSize.width,
            edge,
            -halfW,
            -halfH - extSide,
            dw,
            extSide,
          )
          extCtx.restore()

          extCtx.save()
          if (geom.flipX) extCtx.scale(-1, 1)
          extCtx.drawImage(
            img,
            0,
            bottomEdgeY,
            srcSize.width,
            edge,
            -halfW,
            halfH,
            dw,
            extSide,
          )
          extCtx.restore()

          extCtx.save()
          if (geom.flipY) extCtx.scale(1, -1)
          extCtx.drawImage(
            img,
            leftEdgeX,
            0,
            edge,
            srcSize.height,
            -halfW - extSide,
            -halfH,
            extSide,
            dh,
          )
          extCtx.restore()

          extCtx.save()
          if (geom.flipY) extCtx.scale(1, -1)
          extCtx.drawImage(
            img,
            rightEdgeX,
            0,
            edge,
            srcSize.height,
            halfW,
            -halfH,
            extSide,
            dh,
          )
          extCtx.restore()

          const topLeftX = geom.flipX ? srcSize.width - 1 : 0
          const topRightX = geom.flipX ? 0 : srcSize.width - 1
          const topY = geom.flipY ? srcSize.height - 1 : 0
          const bottomY = geom.flipY ? 0 : srcSize.height - 1

          extCtx.drawImage(
            img,
            topLeftX,
            topY,
            1,
            1,
            -halfW - extSide,
            -halfH - extSide,
            extSide,
            extSide,
          )
          extCtx.drawImage(
            img,
            topRightX,
            topY,
            1,
            1,
            halfW,
            -halfH - extSide,
            extSide,
            extSide,
          )
          extCtx.drawImage(
            img,
            topLeftX,
            bottomY,
            1,
            1,
            -halfW - extSide,
            halfH,
            extSide,
            extSide,
          )
          extCtx.drawImage(
            img,
            topRightX,
            bottomY,
            1,
            1,
            halfW,
            halfH,
            extSide,
            extSide,
          )
          extCtx.restore()

          const softBlur = Math.max(22, Math.round(width * 0.08))
          drawClampedBlur(baseCtx, width, height, softBlur, (ctx) => {
            ctx.drawImage(ext, 0, 0)
          })

          clearCtx.save()
          clearCtx.translate(geom.cx, geom.cy)
          clearCtx.rotate(geom.rad)
          if (geom.flipX || geom.flipY) {
            clearCtx.scale(geom.flipX ? -1 : 1, geom.flipY ? -1 : 1)
          }
          clearCtx.imageSmoothingEnabled = true
          clearCtx.imageSmoothingQuality = "high"
          clearCtx.drawImage(img, -halfW, -halfH, dw, dh)
          clearCtx.restore()

          const feather = Math.max(24, Math.round(Math.min(dw, dh) * 0.14))
          const featherX = Math.min(feather, Math.max(1, halfW))
          const featherY = Math.min(feather, Math.max(1, halfH))

          clearCtx.globalCompositeOperation = "destination-out"
          clearCtx.save()
          clearCtx.translate(geom.cx, geom.cy)
          clearCtx.rotate(geom.rad)

          const bleed = 2
          if (edgeLeft) {
            const g = clearCtx.createLinearGradient(
              -halfW,
              0,
              -halfW + featherX,
              0,
            )
            g.addColorStop(0, "rgba(0,0,0,1)")
            g.addColorStop(1, "rgba(0,0,0,0)")
            clearCtx.fillStyle = g
            clearCtx.fillRect(
              -halfW - bleed,
              -halfH - bleed,
              featherX + bleed,
              dh + bleed * 2,
            )
          }
          if (edgeRight) {
            const g = clearCtx.createLinearGradient(
              halfW - featherX,
              0,
              halfW,
              0,
            )
            g.addColorStop(0, "rgba(0,0,0,0)")
            g.addColorStop(1, "rgba(0,0,0,1)")
            clearCtx.fillStyle = g
            clearCtx.fillRect(
              halfW - featherX,
              -halfH - bleed,
              featherX + bleed,
              dh + bleed * 2,
            )
          }
          if (edgeTop) {
            const g = clearCtx.createLinearGradient(
              0,
              -halfH,
              0,
              -halfH + featherY,
            )
            g.addColorStop(0, "rgba(0,0,0,1)")
            g.addColorStop(1, "rgba(0,0,0,0)")
            clearCtx.fillStyle = g
            clearCtx.fillRect(
              -halfW - bleed,
              -halfH - bleed,
              dw + bleed * 2,
              featherY + bleed,
            )
          }
          if (edgeBottom) {
            const g = clearCtx.createLinearGradient(
              0,
              halfH - featherY,
              0,
              halfH,
            )
            g.addColorStop(0, "rgba(0,0,0,0)")
            g.addColorStop(1, "rgba(0,0,0,1)")
            clearCtx.fillStyle = g
            clearCtx.fillRect(
              -halfW - bleed,
              halfH - featherY,
              dw + bleed * 2,
              featherY + bleed,
            )
          }

          clearCtx.restore()
          clearCtx.globalCompositeOperation = "source-over"

          baseCtx.drawImage(clear, 0, 0)
        }
      } finally {
        releaseCanvas(ext)
        releaseCanvas(clear)
      }
    }

    const blur = Number.isFinite(blurPx) ? Math.max(0, blurPx) : 0
    if (blur > 0.3) {
      drawClampedBlur(targetCtx, width, height, blur, (ctx) => {
        ctx.drawImage(base, 0, 0)
      })
    } else {
      targetCtx.drawImage(base, 0, 0)
    }

    const dark = Math.max(0, Math.min(1, Number.isFinite(darken) ? darken : 0))
    if (dark > 0.001) {
      targetCtx.save()
      targetCtx.globalAlpha = dark
      targetCtx.fillStyle = "#000000"
      targetCtx.fillRect(0, 0, width, height)
      targetCtx.restore()
    }
  } finally {
    releaseCanvas(base)
  }
}
