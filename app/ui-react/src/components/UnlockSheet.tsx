import { ArrowSquareOut, ArrowsClockwise, CircleNotch, LockSimple } from "@phosphor-icons/react"
import { useState } from "react"
import { BottomSheet } from "./ModalSheet"
import { PfButton } from "./Button"

export interface UnlockSheetProps {
  open: boolean
  /** 要解锁的对象名，如「AWOS」或视频模板名 */
  title: string
  description?: string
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
 * 景深 / 视频表盘共用「未解锁」确认托盘：
 * 未绑定 → 绑定爱发电解锁 / 去爱发电购买；已绑定未购买 → 去爱发电购买 / 我已购买刷新状态。
 */
export function UnlockSheet({
  open,
  title,
  description = "购买一次即可解锁全部样式",
  paidBound,
  onClose,
  onOpenPaid,
  onBuy,
  onRefresh,
  showToast,
}: UnlockSheetProps) {
  const [refreshing, setRefreshing] = useState(false)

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
      <div className="px-5 pt-5 pb-5 safe-bottom">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 shrink-0 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center">
            <LockSimple className="w-5 h-5 stroke-[2]" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug truncate">
              解锁 {title}
            </h2>
            <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1 leading-relaxed">
              {description}
              <br />{paidBound ? "购买将前往爱发电，已购请刷新。" : "已购请绑定账号，购买将前往爱发电。"}
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-2">
          {paidBound ? (
            <>
              <PfButton aria-label="去爱发电购买" size="md" fullWidth onClick={handleBuy}>
                <ArrowSquareOut className="w-5 h-5" />
                购买
              </PfButton>
              <PfButton aria-label="我已购买，刷新状态"
                size="md"
                fullWidth
                variant="secondary"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                {refreshing ? (
                  <>
                    <CircleNotch className="w-5 h-5 animate-spin" />
                    刷新中
                  </>
                ) : (
                  <>
                    <ArrowsClockwise className="w-5 h-5" />
                    刷新
                  </>
                )}
              </PfButton>
            </>
          ) : (
            <>
              <PfButton aria-label="绑定爱发电解锁" size="md" fullWidth onClick={handleOpenPaid}>
                绑定
              </PfButton>
              <PfButton aria-label="去爱发电购买" size="md" fullWidth variant="secondary" onClick={handleBuy}>
                <ArrowSquareOut className="w-5 h-5" />
                购买
              </PfButton>
            </>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
