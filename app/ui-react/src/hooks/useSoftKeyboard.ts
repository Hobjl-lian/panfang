import { useLayoutEffect, useState } from "react"

// 有的 WebView 会连布局视口一起缩小，需保留输入前的高度。外接键盘只触发焦点。
export function useSoftKeyboard() {
  const [inset, setInset] = useState<number | null>(null)
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    let width = window.innerWidth
    let height = window.innerHeight
    const sync = () => {
      const editing = document.activeElement?.matches("input:read-write, textarea:read-write, [contenteditable=true]")
      if (width !== window.innerWidth) {
        width = window.innerWidth
        height = window.innerHeight
      }
      const visible = Math.min(window.innerHeight, viewport?.height ?? window.innerHeight)
      if (!editing) height = window.innerHeight
      const open = editing && (!viewport || viewport.scale === 1) && Math.max(height, window.innerHeight) - visible > 100
      // 布局视口已经缩小时只需收起工具栏，额外避让为零。仅视觉视口缩小时扣掉实际遮挡。
      setInset(open ? Math.max(0, window.innerHeight - visible - (viewport?.offsetTop ?? 0)) : null)
    }
    sync()
    document.addEventListener("focusin", sync)
    document.addEventListener("focusout", sync)
    window.addEventListener("resize", sync)
    viewport?.addEventListener("resize", sync)
    viewport?.addEventListener("scroll", sync)
    return () => {
      document.removeEventListener("focusin", sync)
      document.removeEventListener("focusout", sync)
      window.removeEventListener("resize", sync)
      viewport?.removeEventListener("resize", sync)
      viewport?.removeEventListener("scroll", sync)
    }
  }, [])
  return inset
}
