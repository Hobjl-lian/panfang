import { useLayoutEffect, useRef, type ReactNode } from "react"
import type { usePageMotion } from "../hooks/usePageMotion"
import { CreatorPlaybackPaused, useCreatorPaused } from "./CreatorPlayback"

/** 缓存上次提交的元素，退出层沿用原来的 key 和媒体节点，不再读取新屏的业务数据。 */
export function StudioScreens({ motion, children, underlay }: {
  motion: ReturnType<typeof usePageMotion>
  children: ReactNode
  underlay?: string
}) {
  const { screen, leaving, direction, finish } = motion
  const paused = useCreatorPaused(!!leaving)
  const frames = useRef(new Map<string, ReactNode>())
  const other = leaving ?? underlay
  useLayoutEffect(() => {
    frames.current.set(screen, children)
    for (const key of frames.current.keys()) {
      if (key !== screen && key !== other) frames.current.delete(key)
    }
  }, [screen, children, other])

  // 修补层覆盖期间编辑画布只隐藏，关闭后原位复用。前景始终排在后面，反向时不移动 DOM。
  const back = leaving && direction === "back"
  const layers = !other ? [screen] : back ? [screen, other] : [other, screen]
  return (
    <div className="relative flex-1 min-h-0 overflow-hidden bg-[var(--pf-page)]">
      {layers.map(key => {
        const current = key === screen
        const front = back ? !current : current
        const phase = !leaving ? undefined : front ? (back ? "exit" : "enter") : (back ? "reveal" : "recede")
        return (
          <div key={key} className="pf-page" data-studio-screen={key} data-studio-motion={phase}
            inert={!current} aria-hidden={!current || undefined}
            style={!current && !leaving ? { visibility: "hidden" } : undefined}
            onAnimationEnd={front && leaving ? event => {
              if (event.target === event.currentTarget && event.animationName === (back ? "pageExit" : "pageEnter")) finish()
            } : undefined}>
            <CreatorPlaybackPaused.Provider value={paused || !current}>
              {current ? children : frames.current.get(key)}
            </CreatorPlaybackPaused.Provider>
          </div>
        )
      })}
    </div>
  )
}
