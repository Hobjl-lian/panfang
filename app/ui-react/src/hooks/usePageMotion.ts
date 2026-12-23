import { flushSync } from "react-dom"
import { useLayoutEffect, useRef, useState } from "react"
import { useListEntry } from "./listMotion"
import type { TabKey } from "../app/types"

type Direction = "forward" | "back"

/** 进入创作页时外层路由已有过渡，内部首屏不再叠一次。 */
export function usePageMotion() {
  const [{ seq, direction }, setMotion] = useState<{ seq: number; direction: Direction }>({
    seq: 0,
    direction: "forward",
  })
  function move(next: Direction) {
    setMotion(previous => ({ seq: previous.seq + 1, direction: next }))
  }
  const className = !seq ? "" : direction === "back" ? "page-return-anim" : "page-enter-anim"
  return { seq, className, move }
}

const tabOrder: TabKey[] = ["home", "market", "plugins", "manage", "settings"]

/** 只在相邻两次提交都是主界面时启用。仅对可见 Tab 播放列表入场，底栏常驻。 */
export function useTabMotion(tab: TabKey | null, marketMode: string, marketReady: boolean) {
  const viewport = useRef<HTMLDivElement>(null)
  useListEntry(viewport, tab === "market" ? marketMode : tab, tab !== "market" || marketReady)
  const previous = useRef(tab)
  useLayoutEffect(() => {
    const from = previous.current
    previous.current = tab
    const node = viewport.current
    if (!node || !tab || !from || tab === from) return
    node.dataset.tabMotion = tabOrder.indexOf(tab) > tabOrder.indexOf(from) ? "right" : "left"
    return () => { delete node.dataset.tabMotion }
  }, [tab])
  return viewport
}

export function scrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
}

// 只保留旧画面的像素，避免同时挂载两个带设备监听、媒体或输入框的页面。
// 新页面沿用真实节点的 CSS 入场，老 WebView 不支持快照时也有同样的入场。
let pending: { skipTransition(): void } | undefined
export function transitionPage(kind: Direction | "tab", commit: () => void) {
  const root = document.documentElement
  pending?.skipTransition()
  pending = undefined
  delete root.dataset.pfNav
  if (!document.startViewTransition || document.hidden ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    commit()
    return
  }
  root.dataset.pfNav = kind
  const transition = document.startViewTransition(() => {
    if (pending === transition) flushSync(commit)
  })
  pending = transition
  // 快速连点时 skipTransition 会拒绝 ready，但仍会执行更新回调。
  void transition.ready.catch(() => undefined)
  const release = () => {
    if (pending !== transition) return
    delete root.dataset.pfNav
    pending = undefined
  }
  transition.finished.then(release, release)
}
