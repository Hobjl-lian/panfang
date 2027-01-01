import { useLayoutEffect, useRef, useState } from "react"
import type { FlowStep, TabKey } from "../app/types"

type Direction = "forward" | "back"
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)")
const canAnimate = () => !document.hidden && !reduced().matches

/** 首屏由外层路由入场。内部只消费实际切换的相邻屏，不写浏览历史。 */
export function usePageMotion(screen: string, direction?: Direction) {
  const [requested, move] = useState<Direction>("forward")
  const [slide, setSlide] = useState<{ screen: string; leaving?: string; direction: Direction }>({
    screen, direction: "forward",
  })
  if (screen !== slide.screen) {
    setSlide({ screen, leaving: canAnimate() ? slide.screen : undefined, direction: direction ?? requested })
  }
  const finish = () => setSlide(current =>
    current === slide && current.leaving ? { ...current, leaving: undefined } : current)
  useLayoutEffect(() => {
    if (!slide.leaving) return
    const media = reduced()
    media.addListener(finish)
    // animationend 在切后台等情况下可能丢失。
    const timer = window.setTimeout(finish, 500)
    return () => {
      media.removeListener(finish)
      window.clearTimeout(timer)
    }
  }, [slide])
  return { ...slide, move, finish }
}

export function scrollBehavior(): ScrollBehavior {
  return reduced().matches ? "auto" : "smooth"
}

export function creatorFor(step?: FlowStep) {
  return step === "video_watchface" ? "video" : step === "depth_watchface" ? "depth" :
    step === "photo_trial" ? "photo" : null
}

const tabOrder: Record<TabKey, number> = { home: 0, market: 1, manage: 2, settings: 3 }
export function tabDirection(from: TabKey, to: TabKey) {
  return Math.sign(tabOrder[to] - tabOrder[from])
}

// 使用实际已提交的上一屏，连点只保留相邻两屏。经过子页的 null 边界不产生横滑。
export function useTabMotion(tab: TabKey | null) {
  const [motion, setMotion] = useState<{ tab: TabKey | null; from: TabKey | null }>({ tab, from: null })
  if (tab !== motion.tab) setMotion({ tab, from: tab && canAnimate() ? motion.tab : null })
  const finish = () => setMotion(current => current === motion ? { tab, from: null } : current)
  useLayoutEffect(() => {
    if (!motion.from) return
    const media = reduced()
    media.addListener(finish)
    const timeout = window.setTimeout(finish, 800)
    return () => {
      media.removeListener(finish)
      window.clearTimeout(timeout)
    }
  }, [motion, tab])
  return { finish, leaving: motion.from, direction: motion.from && tab ? tabDirection(motion.from, tab) : 0 }
}

// 只暂存即将由 React 卸载的普通页。卸载后复用无业务监听的原 DOM，
// 不重跑组件，不复制节点。重新挂入时恢复滚动容器（包括横向图集）的位置。
function capturePage() {
  const node = document.querySelector<HTMLElement>("[data-pf-current]")
  if (!node) return
  const offsets = Array.from(node.querySelectorAll<HTMLElement>("[data-rb], .overflow-auto, .overflow-y-auto, .overflow-x-auto, .no-scrollbar"))
    .filter(el => el.scrollTop || el.scrollLeft)
    .map(el => ({ el, top: el.scrollTop, left: el.scrollLeft }))
  return (host: HTMLElement) => {
    if (node.isConnected) return
    delete node.dataset.pfCurrent
    node.className = "pf-page"
    node.querySelectorAll("[data-rb-tab]").forEach(el => el.removeAttribute("data-rb-tab"))
    host.appendChild(node)
    offsets.forEach(({ el, top, left }) => { el.scrollTop = top; el.scrollLeft = left })
    return () => node.remove()
  }
}

type Slide = {
  from: FlowStep
  tab: TabKey
  direction: Direction
  mount?: ReturnType<typeof capturePage>
}

export function useRouteMotion() {
  const exit = useRef<HTMLDivElement>(null)
  const [{ seq, slide }, setMotion] = useState<{ seq: number; slide?: Slide }>({ seq: 0 })
  function move(direction: Direction, from: FlowStep, tab: TabKey, animate: boolean) {
    const slide = animate ? {
      direction, from, tab,
      mount: from === "main" || from === "photo_home" || creatorFor(from) ? undefined : capturePage(),
    } : undefined
    setMotion(state => ({ seq: state.seq + 1, slide }))
  }
  useLayoutEffect(() => {
    if (!slide) return
    const unmount = exit.current && slide.mount?.(exit.current)
    const finish = () => setMotion(state => state.slide === slide ? { seq: state.seq } : state)
    const media = reduced()
    media.addListener(finish)
    const timer = window.setTimeout(finish, 800)
    const front = document.querySelector<HTMLElement>(".page-enter-anim, .page-exit-anim")
    const ended = (e: AnimationEvent) => {
      if (e.target === front && (e.animationName === "pageEnter" || e.animationName === "pageExit")) finish()
    }
    front?.addEventListener("animationend", ended)
    return () => {
      unmount?.()
      window.clearTimeout(timer)
      media.removeListener(finish)
      front?.removeEventListener("animationend", ended)
    }
  }, [slide])
  const entering = slide?.direction === "forward"
  return {
    seq, slide, exit, move,
    className: !slide ? "" : entering ? "page-enter-anim" : "page-reveal-anim",
    leavingClass: entering ? "page-recede-anim" : "page-exit-anim",
  }
}

// 同步切换业务状态，旧页由真实层保留到 animationend，不等待全屏截图。
export function transitionPage(kind: Direction | "tab" | "instant", commit: (animate: boolean) => void) {
  commit((kind === "forward" || kind === "back") && canAnimate())
}
