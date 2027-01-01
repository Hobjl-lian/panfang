// 系统返回与遮罩、Esc 走同一取消动作。离场动画和隐藏保活页不参加命中。
const layers = new Map<HTMLElement, () => void>()
const listeners = new Set<() => void>()

export function subscribeLayers(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

export function registerLayer(element: HTMLElement, dismiss: () => void) {
  layers.set(element, dismiss)
  listeners.forEach(notify => notify())
  return () => {
    layers.delete(element)
    listeners.forEach(notify => notify())
  }
}

export function hasSheetLayer() {
  return Array.from(layers.keys()).some(el => !el.matches(".pf-device-layer") && !el.closest("[inert]"))
}

// 浏览器命中顺序包含各级堆叠上下文及挂在 body 的画廊，不能只比较局部 z-index。
export function topSheetLayer() {
  if (!layers.size) return
  const viewport = window.visualViewport
  const hits = document.elementsFromPoint((viewport?.width ?? window.innerWidth) / 2,
    (viewport?.height ?? window.innerHeight) / 2)
  for (const hit of hits) {
    const el = hit.closest<HTMLElement>("[data-pf-layer]")
    if (el && layers.has(el) && !el.closest("[inert]")) {
      return el.matches(".pf-device-layer") ? "drawer" : layers.get(el)
    }
  }
}
