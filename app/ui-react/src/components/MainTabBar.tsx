import { GearSix, House, Storefront, Watch } from "@phosphor-icons/react"
import { useLayoutEffect, useRef, type PointerEvent } from "react"
import { useSoftKeyboard } from "../hooks/useSoftKeyboard"
import { useAppCtx } from "../app/AppContext"
import {
  holdDelay, lensOffset, lensShape, lensSpring, lensStep, lensVelocity, stepLensSpring,
  tabCenter, tabDrag, tabHit, tapTravel,
} from "./mainTabBarMotion"

const tabs = [
  { key: "home", label: "首页", Icon: House },
  { key: "market", label: "集市", Icon: Storefront },
  { key: "manage", label: "设备", Icon: Watch },
  { key: "settings", label: "设置", Icon: GearSix },
] as const

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)")

type Gesture = {
  pill: HTMLElement
  reduced: MediaQueryList
  id: number
  bounds: Parameters<typeof tabHit>[0]
  startX: number
  x: number
  y: number
  dragging: boolean
  origin: number
  center: number
  hold?: number
  frame?: number
  motion?: {
    time: number
    speed: number
    position: number
    velocity: number | null
    spring: ReturnType<typeof lensSpring>
    minY: number
  }
}

function clearBounce(pill: HTMLElement) {
  pill.querySelectorAll("[data-bounce]").forEach(icon => icon.removeAttribute("data-bounce"))
}

function stopRelease(pill: HTMLElement) {
  delete pill.dataset.rebound
  delete pill.dataset.landing
  pill.style.removeProperty("--tap-travel")
}

function interrupt(pill: HTMLElement) {
  stopRelease(pill)
  clearBounce(pill)
  // 中断时连已经启动的落位、收圆过渡一起停掉。
  pill.getAnimations?.({ subtree: true }).forEach(animation => animation.cancel())
}

function resetLens(g: Gesture) {
  if (g.frame !== undefined) cancelAnimationFrame(g.frame)
  g.frame = undefined
  g.motion = undefined
  const { pill } = g
  clearBounce(pill)
  delete pill.dataset.tracking
  pill.style.removeProperty("--drag-offset")
  pill.style.removeProperty("--grow-l")
  pill.style.removeProperty("--grow-r")
  pill.style.removeProperty("--grow-y")
  pill.style.removeProperty("--glide-glint")
}

function release(g: Gesture) {
  window.clearTimeout(g.hold)
  delete g.pill.dataset.pressed
  resetLens(g)
  if (g.pill.hasPointerCapture(g.id)) g.pill.releasePointerCapture(g.id)
}

function track(g: Gesture, target: number) {
  if (g.frame !== undefined) return
  if (!g.motion) {
    const lens = g.pill.querySelector<HTMLElement>(".pf-tab-selection")!
    const style = getComputedStyle(lens)
    const position = new DOMMatrixReadOnly(style.transform).m41 / parseFloat(style.width)
    const glass = getComputedStyle(lens.querySelector(".pf-tab-glass")!)
    const spring = lensSpring({
      left: -parseFloat(glass.left), right: -parseFloat(glass.right), y: -parseFloat(glass.top),
    })
    // 24px 图标 + 2px 间距 + 实际字号行高，上下再留出图标轻弹的空间。
    const content = 24 + 2 + parseFloat(getComputedStyle(g.pill.querySelector("button")!).lineHeight)
    const minY = (content + 3 - parseFloat(style.height)) / 2
    // 若打断上一次切页，先停在屏幕上的当前位置，下一帧从这里接着走。
    g.pill.style.setProperty("--drag-offset", lensOffset(position))
    paintShape(g.pill, spring.shape, minY)
    g.motion = { time: performance.now(), speed: 0, position, velocity: position === target ? null : 0, spring, minY }
  }
  const motion = g.motion
  function step(now: number) {
    g.frame = undefined
    const hit = tabHit(g.bounds, g.x, g.y)
    if (!hit) return
    const dt = Math.max(4, Math.min(32, now - motion.time))
    const next = lensStep(motion.position, motion.velocity, hit.position, dt)
    const slot = (g.bounds.width - 2 * g.bounds.padding) / tabs.length
    motion.speed = lensVelocity(motion.speed, (next.position - motion.position) * slot, dt)
    motion.position = next.position
    motion.velocity = next.velocity
    motion.time = now
    // 轻点时形变和微光随滑行速度起落，长按或横拖才完全浮起。
    const arrived = Math.abs(motion.speed) < .002 && Math.abs(motion.position - hit.position) < .0001
    if (arrived) {
      motion.speed = 0
      motion.position = hit.position
    }
    const lift = g.dragging ? 1 : .68 * Math.tanh(Math.abs(motion.speed))
    const settled = stepLensSpring(motion.spring, lensShape(motion.speed, hit.pull, lift), dt)
    if (!arrived || !settled) g.frame = requestAnimationFrame(step)
    const style = g.pill.style
    style.setProperty("--drag-offset", lensOffset(motion.position))
    paintShape(g.pill, motion.spring.shape, motion.minY)
    if (!g.dragging) style.setProperty("--glide-glint", String(.95 * lift))
    // 掠过中间格只染色，镜片和指尖都到达新格的中央时才轻弹。
    const center = tabCenter(motion.position, g.center)
    if (g.dragging && center !== g.center && center === tabCenter(hit.position, g.center)) {
      g.center = center
      clearBounce(g.pill)
      g.pill.querySelectorAll(`[data-tab-icon="${tabs[center].key}"]`).forEach(icon => icon.setAttribute("data-bounce", ""))
    }
  }
  g.frame = requestAnimationFrame(step)
}

function paintShape(pill: HTMLElement, shape: ReturnType<typeof lensShape>, minY: number) {
  pill.style.setProperty("--grow-l", shape.left + "px")
  pill.style.setProperty("--grow-r", shape.right + "px")
  pill.style.setProperty("--grow-y", Math.max(minY, shape.y) + "px")
}

function follow(g: Gesture, hold: boolean) {
  const hit = tabHit(g.bounds, g.x, g.y)
  const reduced = g.reduced.matches
  if (hold && !g.dragging) {
    g.dragging = true
    g.pill.dataset.pressed = "hold"
    window.clearTimeout(g.hold)
  }
  if (!hit) {
    g.center = g.origin
    if (g.pill.hasAttribute("data-tracking") && !reduced) {
      g.pill.dataset.landing = tabs[g.origin].key
    }
    resetLens(g)
    return
  }
  delete g.pill.dataset.landing
  if (reduced) g.pill.style.setProperty("--drag-offset", lensOffset(hit.position))
  else track(g, hit.position)
  if (!g.pill.hasAttribute("data-tracking")) g.pill.dataset.tracking = ""
}

export function MainTabBar() {
  const { activeTab, switchTab, marketUpdates, tabBarBlocked, currentStep, routeMotion } = useAppCtx()
  const visibleTab = currentStep === "main" ? activeTab : routeMotion.slide?.tab
  const keyboard = useSoftKeyboard()
  const index = tabs.findIndex(tab => tab.key === visibleTab)
  const disabled = keyboard !== null || tabBarBlocked || currentStep !== "main"
  const gesture = useRef<Gesture | null>(null)
  const nav = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const pill = nav.current!
    // 程序切页或键盘切页即使紧跟拖动，也使用常规切页曲线。
    if (pill.dataset.landing !== visibleTab) stopRelease(pill)
    const g = gesture.current
    if (g && g.origin !== index) {
      gesture.current = null
      release(g)
    }
  }, [index, visibleTab])

  useLayoutEffect(() => {
    if (disabled) return
    const pill = nav.current!
    const reduced = reducedMotion()
    function clearMotion() {
      if (!reduced.matches) return
      const g = gesture.current
      if (g) {
        resetLens(g)
        follow(g, g.dragging)
      }
      interrupt(pill)
    }
    function cancel() {
      const g = gesture.current
      gesture.current = null
      if (g) release(g)
      interrupt(pill)
    }
    reduced.addListener(clearMotion)
    window.addEventListener("blur", cancel)
    window.addEventListener("resize", cancel)
    document.addEventListener("visibilitychange", cancel)
    return () => {
      cancel()
      reduced.removeListener(clearMotion)
      window.removeEventListener("blur", cancel)
      window.removeEventListener("resize", cancel)
      document.removeEventListener("visibilitychange", cancel)
    }
  }, [disabled])

  function press(e: PointerEvent<HTMLElement>) {
    if (disabled || gesture.current || !e.isPrimary || e.button !== 0) return
    const pill = e.currentTarget
    stopRelease(pill)
    const rect = pill.getBoundingClientRect()
    // 连续按压可能发生在上一次回弹途中，始终按未缩放的布局计算落点。
    const width = pill.offsetWidth
    const bounds = {
      left: rect.left + (rect.width - width) / 2,
      top: rect.top + (rect.height - pill.offsetHeight) / 2,
      width, padding: parseFloat(getComputedStyle(pill).paddingLeft),
    }
    pill.setPointerCapture(e.pointerId)
    const g: Gesture = {
      pill, bounds, reduced: reducedMotion(), id: e.pointerId, startX: e.clientX, x: e.clientX, y: e.clientY,
      dragging: false, origin: index, center: index,
    }
    gesture.current = g
    pill.dataset.pressed = ""
    follow(g, false)
    g.hold = window.setTimeout(() => follow(g, true), holdDelay)
  }

  function move(e: PointerEvent<HTMLElement>) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    g.x = e.clientX
    g.y = e.clientY
    follow(g, tabDrag(g.startX, g.x, g.dragging))
  }

  function finish(e: PointerEvent<HTMLElement>) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    gesture.current = null
    const motion = g.motion
    release(g)
    if (disabled || e.type !== "pointerup") {
      interrupt(g.pill)
      return
    }
    const hit = tabHit(g.bounds, e.clientX, e.clientY)
    if (g.dragging && !g.reduced.matches) {
      g.pill.dataset.rebound = "hold"
      g.pill.dataset.landing = tabs[hit?.index ?? index].key
    } else if (hit && motion && !g.reduced.matches) {
      g.pill.dataset.rebound = "tap"
      g.pill.dataset.landing = tabs[hit.index].key
      g.pill.style.setProperty("--tap-travel", tapTravel(hit.index - motion.position, motion.velocity))
    }
    if (hit) switchTab(tabs[hit.index].key)
  }

  return (
    <div className="pf-dock pf-tab-dock" data-pf-bottombar hidden={keyboard !== null} inert={tabBarBlocked || currentStep !== "main"}
      data-dock-motion={routeMotion.slide ? currentStep === "main" ? "reveal" : "recede" : undefined}>
      <nav ref={nav} aria-label="主导航" className="pf-island pf-tab-pill"
        onTransitionEnd={e => {
          if (e.target === e.currentTarget && e.propertyName === "transform") stopRelease(e.currentTarget)
        }}
        onPointerDown={press} onPointerMove={move} onPointerUp={finish}
        onPointerCancel={finish} onLostPointerCapture={finish}
        onContextMenu={e => e.preventDefault()}>
        {tabs.map(({ key, label, Icon }) => {
          const updates = key === "market" ? marketUpdates.length : 0
          return (
            <button key={key} type="button" className="pf-tab-item"
              data-tour={key === "market" || key === "manage" ? key : undefined}
              aria-current={key === visibleTab ? "page" : undefined}
              aria-label={updates ? `集市，有 ${updates} 个资源可更新` : undefined}
              onClick={e => { if (!e.detail && !disabled) switchTab(key) }}>
              <span className="relative rounded-full">
                <Icon data-tab-icon={key} aria-hidden="true" size={24} weight="regular" />
                {updates > 0 && <span aria-hidden="true" className="pf-tab-dot" />}
              </span>
              {label}
            </button>
          )
        })}
        <span aria-hidden="true" className="pf-tab-selection" style={{ "--rest-offset": lensOffset(index) } as React.CSSProperties}>
          <span className="pf-tab-glass">
            <span className="pf-tab-ink">
              {tabs.map(({ key, label, Icon }) => (
                <span key={key} className="pf-tab-item" data-label={label}>
                  <Icon data-tab-icon={key} size={24} weight="fill" />
                </span>
              ))}
            </span>
          </span>
        </span>
      </nav>
    </div>
  )
}
