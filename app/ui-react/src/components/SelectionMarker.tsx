import { useLayoutEffect, useRef } from "react"

// 直接测量按钮的布局尺寸，兼容不等宽频道、字号变化和常驻但暂时隐藏的 Tab。
export function SelectionMarker({ selected, options, underline = false }: {
  selected: string
  options: readonly string[]
  underline?: boolean
}) {
  const marker = useRef<HTMLSpanElement>(null)
  const previous = useRef<string | null>(null)
  const layout = options.join("|")
  useLayoutEffect(() => {
    const el = marker.current!
    const group = el.parentElement!
    const button = group.querySelector<HTMLElement>('button[aria-pressed="true"]')
    const align = (animate: boolean) => {
      if (!button?.offsetWidth) {
        el.hidden = true
        previous.current = null
        return
      }
      const width = underline ? 18 : button.offsetWidth
      const x = button.offsetLeft + (button.offsetWidth - width) / 2
      el.hidden = false
      el.toggleAttribute("data-moving", animate && previous.current === layout)
      el.style.width = width + "px"
      el.style.transform = `translateX(${x}px)`
      previous.current = layout
    }
    align(true)
    // 首次回调不打断刚开始的滑移。只有实际布局改变时才直接归位。
    let size = group.offsetWidth
    const resize = () => {
      if (size === group.offsetWidth && !el.hidden) return
      size = group.offsetWidth
      align(false)
    }
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", resize)
      return () => window.removeEventListener("resize", resize)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(group)
    return () => observer.disconnect()
  }, [selected, layout, underline])
  return <span aria-hidden="true" ref={marker} className="pf-selection" />
}
