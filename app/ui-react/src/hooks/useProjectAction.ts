import { useLayoutEffect, useRef, type RefObject } from "react"

/** 每次进出内页都会换一份栈，即使重新打开同一作品，旧操作也不能接管新页面。 */
export function useProjectAction(
  screens: RefObject<readonly string[]>,
  screen: string,
  projectId: string | undefined,
  suspended: boolean,
  setBusy: (message: string) => void,
) {
  const pending = useRef<symbol | null>(null)
  useLayoutEffect(() => () => {
    if (pending.current) {
      pending.current = null
      setBusy("")
    }
  }, [screen, projectId, suspended, setBusy])

  return (page: "project" | "job", id: string, message: string) => {
    const origin = screens.current
    if (suspended || page !== screen || origin[origin.length - 1] !== page || id !== projectId) return
    const token = Symbol()
    pending.current = token
    setBusy(message)
    return {
      current: () => pending.current === token && screens.current === origin,
      finish: () => {
        if (pending.current !== token) return
        pending.current = null
        setBusy("")
      },
    }
  }
}
