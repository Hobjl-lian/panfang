import { ArrowSquareOut, CircleNotch, LockSimple } from "@phosphor-icons/react"
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { AppContext } from "../app/AppContext"
import { BottomSheet } from "./ModalSheet"
import { PfButton } from "./Button"

export interface UnlockSheetProps {
  open: boolean
  /** 要解锁的对象名，如「AWOS」或视频模板名 */
  title: string
  description?: string
  preview?: ReactNode
  /** 是否已绑定爱发电（决定按钮布局） */
  paidBound: boolean
  onClose: () => void
  /** 未绑定时：去绑定爱发电 */
  onOpenPaid: () => void
  /** 去爱发电购买：外跳对应 buy_url / afdian_url */
  onBuy: () => void
  /** 已绑定未解锁时：重新拉取解锁状态，返回是否已解锁 */
  onRefresh: () => Promise<boolean>
  showToast: (msg: string, kind?: "success" | "info" | "error") => void
}

/**
 * 景深 / 视频 / 相册表盘共用「未解锁」确认托盘：
 * 未绑定 → 绑定爱发电解锁 / 去爱发电购买；已绑定未购买 → 去爱发电购买 / 我已购买刷新状态。
 */
export function UnlockSheet({
  open,
  title,
  description = "解锁后即可安装到手表",
  preview,
  paidBound,
  onClose,
  onOpenPaid,
  onBuy,
  onRefresh,
  showToast,
}: UnlockSheetProps) {
  const [refreshing, setRefreshing] = useState(false)

  const setDismiss = useContext(AppContext)?.setDismissCreatorSheet
  const dismiss = useRef(onClose)
  dismiss.current = onClose
  useLayoutEffect(() => {
    if (!open || !setDismiss) return
    setDismiss(() => () => dismiss.current())
    return () => setDismiss(null)
  }, [open, setDismiss])

  const handleOpenPaid = () => {
    onClose()
    onOpenPaid()
  }

  const handleBuy = () => {
    onClose()
    onBuy()
  }

  const handleRefresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      const unlocked = await onRefresh()
      if (unlocked) {
        onClose()
        showToast("已解锁", "success")
      } else {
        showToast("暂未检测到购买记录，请稍后再试", "info")
      }
    } catch {
      showToast("刷新失败，请稍后再试", "error")
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose}>
      <div className="px-5 pt-6 pb-5 safe-bottom text-center">
        <div className="flex flex-col items-center text-center">
          {preview ? <div className="mb-4 flex justify-center">{preview}</div> : <div className="w-11 h-11 shrink-0 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center mb-3">
            <LockSimple className="w-5 h-5 stroke-[2]" />
          </div>}
          <h2 className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug max-w-full [overflow-wrap:anywhere]">
            解锁 {title}
          </h2>
          <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1.5 leading-relaxed text-balance">
            {description}
          </p>
        </div>

        <div className="mt-5 grid gap-2">
          <PfButton size="lg" fullWidth onClick={handleBuy} disabled={refreshing}>
            前往爱发电解锁
            <ArrowSquareOut className="size-4" />
          </PfButton>
          <PfButton size="lg" fullWidth variant="secondary" disabled={refreshing}
            onClick={paidBound ? () => void handleRefresh() : handleOpenPaid}>
            {refreshing && <CircleNotch className="size-4 animate-spin" />}
            {refreshing ? "正在同步…" : paidBound ? "已购买，重新同步" : "已购买，绑定账号"}
          </PfButton>
        </div>
      </div>
    </BottomSheet>
  )
}
