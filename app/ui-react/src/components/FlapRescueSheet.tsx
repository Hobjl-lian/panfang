import { CircleNotch } from "@phosphor-icons/react"
import { BottomSheet } from "./ModalSheet"
import { PfButton, PfButtonGroup, SheetCloseButton } from "./Button"
import { StopFitnessAppIllustration } from "./GuideIllustrations"
import { useFitnessAppStatus, type FitnessAppVendor } from "./useFitnessAppStatus"

type ToastKind = "success" | "info" | "error"

export interface FlapRescueSheetProps {
  open: boolean
  vendor: FitnessAppVendor
  devWord: string
  onClose: () => void
  onReconnect: () => void
  onToast: (message: string, kind?: ToastKind) => void
}

/**
 * 手环反复断开后的自助修复弹窗：先确认本机官方健康 App 的状态，
 * 再给一条「强行停止 + 关自启动 → 重连」的最短路径。
 */
export function FlapRescueSheet({
  open,
  vendor,
  devWord,
  onClose,
  onReconnect,
  onToast,
}: FlapRescueSheetProps) {
  const fitness = useFitnessAppStatus({ vendor, enabled: open })
  const { detected, stopped, appName } = fitness
  const checking = fitness.loading && !detected

  const subtitle = checking
    ? "正在检查本机的健康应用…"
    : detected
      ? stopped
        ? `「${appName}」已停止，可以重新连接。`
        : `「${appName}」可能占用连接。请在应用信息中点「强行停止」，如有「自启动」也请关闭。`
      : `本机未检测到健康应用。如果${devWord}还连着其他手机，请先在那台手机上断开连接。`

  const openSettings = async () => {
    const ok = await fitness.openSettings()
    if (!ok) {
      onToast(`打不开「${appName}」的应用信息，请在系统设置里手动打开`, "error")
    }
  }

  const handlePrimary = () => {
    if (detected && !stopped) {
      void openSettings()
      return
    }
    onReconnect()
  }

  const primaryLabel = detected && !stopped ? "设置" : "重连"

  return (
    <BottomSheet open={open} onClose={onClose}>
      <div className="max-h-[86vh] overflow-y-auto no-scrollbar px-5 pt-4 pb-5 safe-bottom text-center">
        <header className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2">
          <span aria-hidden="true" className="w-11" />
          <h2 className="text-center pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
            {devWord}反复断开
          </h2>
          <SheetCloseButton onClick={onClose} />
        </header>
        {checking || (detected && stopped) ? (
          <p role="status" className="pf-note mt-3 flex items-center justify-center gap-2 px-1 text-center text-balance leading-relaxed">
            {checking && <CircleNotch className="size-4 animate-spin shrink-0" />}
            <span>{subtitle}</span>
          </p>
        ) : (
          <p role="status" className="pf-note mt-3 rounded-2xl bg-[var(--pf-bg-4)] px-3.5 py-2.5 text-left leading-relaxed">
            {subtitle}
          </p>
        )}
        {detected && !stopped && (
          <div className="mt-3.5">
            <StopFitnessAppIllustration appName={appName} stopped={stopped} />
          </div>
        )}

        <PfButtonGroup columns={2} className="mt-5">
          <PfButton disabled={checking} onClick={handlePrimary}>
            {primaryLabel}
          </PfButton>

          {detected && !stopped ? (
            <PfButton aria-label="我已关闭，重新连接" variant="secondary" onClick={onReconnect}>重连</PfButton>
          ) : (
            <PfButton aria-label="稍后再说" variant="secondary" onClick={onClose}>稍后</PfButton>
          )}
        </PfButtonGroup>
      </div>
    </BottomSheet>
  )
}
