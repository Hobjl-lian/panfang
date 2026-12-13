import { useLayoutEffect, useRef, type RefObject } from "react"

const glide = "cubic-bezier(.16,1,.3,1)"
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches

/** React 19 ref。只在直接子节点变化时测量，不监听滚动或逐帧更新 React。 */
export function motionList(row: HTMLDivElement) {
  if (!row.animate) return
  const strip = row.hasAttribute("data-wallpapers") ? row.parentElement : null
  let previous = new Map<HTMLElement, [number, number]>()
  const playing = new Map<HTMLElement, Animation>()
  const update = () => {
    const next = new Map<HTMLElement, [number, number]>()
    const changes: Array<() => void> = []
    const offset = strip?.scrollLeft ?? 0
    let stagger = 0
    const skip = reduced()
    if (skip && !playing.size) {
      previous.clear()
      return
    }
    for (const node of Array.from(row.children)) {
      if (!(node instanceof HTMLElement) || node.hidden) continue
      const x = node.offsetLeft - offset
      const y = node.offsetTop
      next.set(node, [x, y])
      const old = previous.get(node)
      if (skip || (!old && (strip || stagger >= 6))) continue
      const dx = old ? old[0] - x : 0
      const dy = old ? old[1] - y : 10
      if (old && !dx && !dy) continue
      const rect = node.getBoundingClientRect()
      if (
        rect.bottom < 0 ||
        rect.top >= innerHeight ||
        rect.right < 0 ||
        rect.left >= innerWidth
      )
        continue
      const delay = !old && !previous.size ? stagger * 28 : 0
      if (!old) stagger++
      changes.push(() => {
        playing.get(node)?.cancel()
        const animation = node.animate(
          [
            { translate: dx + "px " + dy + "px", ...(!old && { opacity: 0 }) },
            { translate: "0px 0px", ...(!old && { opacity: 1 }) },
          ],
          {
            id: "pf-list",
            duration: strip ? 320 : 260,
            delay,
            fill: "backwards",
            easing: glide,
          },
        )
        playing.set(node, animation)
        animation.onfinish = () => playing.delete(node)
      })
    }
    for (const [node, anim] of playing) {
      if (!next.has(node) || skip) {
        anim.cancel()
        playing.delete(node)
      }
    }
    previous = next
    changes.forEach((run) => run())
  }
  const observer = new MutationObserver(update)
  observer.observe(row, { childList: true })
  // 等同一轮布局完成，画廊已把最新壁纸移到中心。
  let mounted = true
  queueMicrotask(() => {
    if (mounted) update()
  })
  return () => {
    mounted = false
    observer.disconnect()
    playing.forEach((animation) => animation.cancel())
  }
}

/** 只变更取景框亮度和比例，保留原视频、画布和手势。 */
export function usePreviewMotion(
  frame: RefObject<HTMLElement | null>,
  id?: string,
) {
  const previous = useRef(id)
  useLayoutEffect(() => {
    const from = previous.current
    previous.current = id
    if (!id || !from || from === id || reduced()) return
    const animation = frame.current?.animate?.(
      [
        { opacity: 0.72, scale: ".985" },
        { opacity: 1, scale: "1" },
      ],
      { id: "pf-preview", duration: 240, easing: glide },
    )
    return () => animation?.cancel()
  }, [frame, id])
}
