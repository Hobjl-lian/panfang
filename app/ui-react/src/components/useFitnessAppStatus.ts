import { useCallback, useEffect, useRef, useState } from "react"
import { invoke } from "../tauri"

export type FitnessAppVendor = "xiaomi" | "vivo"

export interface FitnessAppInfo {
  package: string
  installed: boolean
  version: string
  label: string
  stopped: boolean
}

interface MiFitnessStatusResponse {
  apps?: FitnessAppInfo[]
}

export interface FitnessAppStatus {
  loading: boolean
  detected: boolean
  appName: string
  packageName: string
  stopped: boolean
  refresh: () => Promise<void>
  openSettings: () => Promise<boolean>
}

/** 小米系包按优先级排列：中国版优先，其次国际版、Zepp Life、旧版穿戴 */
const XIAOMI_PACKAGES = [
  "com.mi.health",
  "com.xiaomi.wearable",
  "com.xiaomi.hm.health",
  "com.xiaomi.miwear",
]

const VIVO_PACKAGE = "com.vivo.health"

const FALLBACK_APP_NAME: Record<FitnessAppVendor, string> = {
  xiaomi: "小米运动健康",
  vivo: "vivo 健康",
}

/**
 * 读取官方健康 App 的安装 / 强停状态。
 *
 * `stopped` 只代表用户点过「强行停止」，不代表 App 正在后台运行 —— 这是 Android
 * 公共 API 能给出的全部信息（见 ConnKeepPlugin.kt 的说明），界面文案不要写成「正在运行」。
 *
 * 浏览器预览、桌面端或查询失败时统一降级为 `detected: false`，不抛异常。
 */
export function useFitnessAppStatus(options: {
  vendor: FitnessAppVendor
  enabled?: boolean
}): FitnessAppStatus {
  const { vendor, enabled = true } = options
  const [matched, setMatched] = useState<FitnessAppInfo | null>(null)
  // 向导首次挂载时先保持 loading，等第一轮状态回来后再定位「第一个未完成步骤」
  const [loading, setLoading] = useState(enabled)
  const requestSeq = useRef(0)
  const mountedRef = useRef(true)

  const fetchStatus = useCallback(
    async (showLoading: boolean) => {
      const seq = ++requestSeq.current
      if (showLoading) setLoading(true)
      const inv = invoke
      if (!inv) {
        if (mountedRef.current && seq === requestSeq.current) {
          setMatched(null)
          setLoading(false)
        }
        return
      }
      try {
        const raw = (await inv("mi_fitness_status")) as MiFitnessStatusResponse | null
        if (!mountedRef.current || seq !== requestSeq.current) return
        const apps = Array.isArray(raw?.apps) ? raw.apps : []
        const installed = apps.filter(app => app && app.installed)
        const preferred = vendor === "vivo" ? [VIVO_PACKAGE] : XIAOMI_PACKAGES
        let hit: FitnessAppInfo | null = null
        for (const pkg of preferred) {
          const app = installed.find(item => item.package === pkg)
          if (app) {
            hit = app
            break
          }
        }
        setMatched(hit)
        setLoading(false)
      } catch {
        // 非 Android / 桥不可用 / 包可见性限制：一律当「没检测到」，界面继续给通用指引
        if (mountedRef.current && seq === requestSeq.current) {
          setMatched(null)
          setLoading(false)
        }
      }
    },
    [vendor],
  )

  const refresh = useCallback(async () => {
    await fetchStatus(true)
  }, [fetchStatus])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestSeq.current += 1
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    void fetchStatus(true)

    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchStatus(false)
    }
    const onFocus = () => {
      // 从系统「应用信息」页切回来时，visibilitychange 与 focus 谁先到都刷新一次；
      // requestSeq 会让较早那次的结果自动作废。
      void fetchStatus(false)
    }

    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onFocus)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onFocus)
    }
  }, [enabled, fetchStatus])

  // 品牌切换的瞬间不要沿用上一台设备的检测结果
  const activeMatched =
    matched &&
    (vendor === "vivo"
      ? matched.package === VIVO_PACKAGE
      : XIAOMI_PACKAGES.includes(matched.package))
      ? matched
      : null

  const openSettings = useCallback(async () => {
    const inv = invoke
    if (!inv || !activeMatched?.package) return false
    try {
      // Rust 侧参数是 snake_case `package_name`，Tauri v2 的 JS invoke 用 camelCase `packageName`
      await inv("open_package_settings", { packageName: activeMatched.package })
      return true
    } catch {
      return false
    }
  }, [activeMatched?.package])

  return {
    loading,
    detected: !!activeMatched,
    appName: activeMatched?.label?.trim() || FALLBACK_APP_NAME[vendor],
    packageName: activeMatched?.package || "",
    stopped: !!activeMatched?.stopped,
    refresh,
    openSettings,
  }
}
