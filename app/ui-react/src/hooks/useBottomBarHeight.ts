import { useLayoutEffect, useState } from "react"

// 主导航的外层包含安全区和悬空间距。独立操作栏可能延迟挂载或随编辑状态替换。
export function useBottomBarHeight(page: string) {
  const [height, setHeight] = useState(0)
  const [mainHeight, setMainHeight] = useState(0)
  useLayoutEffect(() => {
    // 子页覆盖时保留主导航最后一次测量，避免改变背后列表的可滚动高度。
    const main = page === "main"
    const selector = main ? ".pf-tab-dock" : "[data-pf-bottombar]:not(.pf-tab-dock)"
    const bars = new Set<HTMLElement>()
    const measure = () => {
      let occupied = 0
      for (const bar of bars) {
        // offsetHeight 不受进场缩放影响，隐藏保活页（display:none）返回 0。
        const size = bar.offsetHeight
        if (size && getComputedStyle(bar).visibility === "visible") {
          occupied = Math.max(occupied, size)
        }
      }
      if (main) setMainHeight(occupied)
      else setHeight(occupied)
    }
    const resize = new ResizeObserver(measure)
    const refresh = () => {
      resize.disconnect()
      bars.clear()
      document.querySelectorAll<HTMLElement>(selector).forEach(bar => {
        if (bar.closest("[data-pf-exit], [data-studio-screen][inert]")) return
        bars.add(bar)
        resize.observe(bar, { box: "border-box" })
      })
      measure()
    }
    refresh()
    // 一级页底栏常驻，滚动集市时不监听卡片增删。
    const changes = new MutationObserver(records => {
      if (Array.from(bars).some(bar => !bar.isConnected) || records.some(record =>
        (record.type === "attributes" && record.target instanceof Element && record.target.matches("[data-studio-screen]")) ||
        Array.from(record.addedNodes).some(node => node instanceof Element &&
          (node.matches(selector) || node.querySelector(selector))))) refresh()
    })
    if (!main) changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["inert"] })
    return () => {
      resize.disconnect()
      changes.disconnect()
    }
  }, [page])
  return { bottomBarH: page === "main" ? mainHeight : height, mainBarH: mainHeight }
}
