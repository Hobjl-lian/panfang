import { useLayoutEffect, useRef, type RefObject } from "react"

const glide = "cubic-bezier(.16,1,.3,1)"
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches

/** 仅在同一页面切换标签时播放。首次加载可等数据到达，后续刷新不重播。 */
export function useListEntry(ref: RefObject<HTMLElement | null>, key: string | null, ready = true) {
  const previous = useRef(key)
  const pending = useRef(false)
  useLayoutEffect(() => {
    if (previous.current !== key) {
      pending.current = previous.current !== null && key !== null
      previous.current = key
    }
    if (!pending.current || !ready) return
    pending.current = false
    let active = true
    let animations: Animation[] = []
    // 等网格测宽、滚动恢复完成后再取可见项。
    queueMicrotask(() => {
      if (active && ref.current) animations = enterLists(ref.current)
    })
    return () => {
      active = false
      animations.forEach(animation => animation.cancel())
    }
  }, [ref, key, ready])
}

function enterLists(viewport: HTMLElement) {
  const scroll = viewport.matches('[data-rb="y"]') ? viewport : viewport.querySelector<HTMLElement>("[data-rb-tab]")
  if (!scroll || !scroll.animate || reduced()) return []
  const bounds = scroll.getBoundingClientRect()
  const visible = Array.from(scroll.querySelectorAll<HTMLElement>("[data-tab-list] > *, [data-tab-item]")).filter(item => {
    const rect = item.getBoundingClientRect()
    return rect.width && rect.height && rect.bottom > bounds.top && rect.top < bounds.bottom &&
      rect.right > bounds.left && rect.left < bounds.right
  })
  const step = Math.min(28, 168 / Math.max(1, visible.length - 1))
  return visible.map((item, index) => item.animate(
    [{ translate: "0 10px", opacity: 0 }, { translate: "0 0", opacity: 1 }],
    { id: "pf-tab-item", duration: 260, delay: index * step, fill: "backwards", easing: glide },
  ))
}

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
      if (skip || !old) continue
      const dx = old[0] - x
      const dy = old[1] - y
      if (!dx && !dy) continue
      const rect = node.getBoundingClientRect()
      if (
        rect.bottom < 0 ||
        rect.top >= innerHeight ||
        rect.right < 0 ||
        rect.left >= innerWidth
      )
        continue
      changes.push(() => {
        playing.get(node)?.cancel()
        const animation = node.animate(
          [
            { translate: dx + "px " + dy + "px" },
            { translate: "0px 0px" },
          ],
          {
            id: "pf-list",
            duration: strip ? 320 : 260,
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
