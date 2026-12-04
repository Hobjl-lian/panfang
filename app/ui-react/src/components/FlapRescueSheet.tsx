import { ArrowsClockwise, CircleNotch, X } from "@phosphor-icons/react"
import { BottomSheet } from "./ModalSheet"
import { PfButton } from "./Button"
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
    ? "正在检查本机的连接占用…"
    : detected
      ? stopped
        ? `已检测到「${appName}」强行停止，现在可以重新连接了。`
        : `「${appName}」在后台抢连接，把它关掉就能稳定连上。`
      : `可能是另一台连过它的手机在后台抢连接，请检查并关闭那台手机上的${appName}。`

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

  const primaryLabel = detected
    ? stopped
      ? "已关闭，立即重连"
      : `去关闭${appName}`
    : "重新连接"

  return (
    <BottomSheet open={open} onClose={onClose}>
      <div className="max-h-[86vh] overflow-y-auto no-scrollbar px-5 pt-5 pb-5 safe-bottom">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="pf-fs-20 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
              检测到{devWord}反复断开
            </h2>
            <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5 leading-relaxed">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="-mr-2 -mt-1 w-10 h-10 rounded-full flex items-center justify-center text-[var(--pf-i-40)] active:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <X className="w-5 h-5 stroke-[2]" />
          </button>
        </div>

        {detected ? (
          <div className="mt-3">
            <StopFitnessAppIllustration appName={appName} stopped={stopped} />
          </div>
        ) : (
          <div className="mt-4 rounded-2xl bg-[var(--pf-bg-3)] pf-card-border px-4 py-4 flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
              {checking ? (
                <CircleNotch className="w-5 h-5 animate-spin" />
              ) : (
                <ArrowsClockwise className="w-5 h-5 stroke-[2]" />
              )}
            </span>
            <div className="min-w-0">
              <p className="pf-fs-13 font-medium text-[var(--pf-ink)]">
                {checking ? "正在检查本机…" : "本机没有检测到官方健康 App"}
              </p>
              <p className="pf-fs-12 font-normal text-[var(--pf-i-40)] mt-0.5 leading-relaxed">
                {checking
                  ? "看一下官方健康 App 是否占着连接"
                  : `另一台连过${devWord}的手机也可能占着连接`}
              </p>
            </div>
          </div>
        )}

        {checking ? (
          <div className="mt-4 flex items-center justify-center gap-2 py-2 pf-fs-13 font-normal text-[var(--pf-i-40)]">
            <CircleNotch className="w-4 h-4 animate-spin" />
            正在确认本机的占用情况
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 w-6 h-6 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-12 font-medium flex items-center justify-center shrink-0">
                1
              </span>
              <p className="pf-fs-13 font-normal text-[var(--pf-i-50)] leading-relaxed">
                {detected ? (
                  <>
                    点下方按钮打开应用信息，先点
                    <span className="font-medium text-[var(--pf-ink)]">「强行停止」</span>
                  </>
                ) : (
                  <>先检查另一台连过{devWord}的手机，把那里的连接断开</>
                )}
              </p>
            </div>
            <div className="flex items-start gap-3">
              <span className="mt-0.5 w-6 h-6 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-12 font-medium flex items-center justify-center shrink-0">
                2
              </span>
              <p className="pf-fs-13 font-normal text-[var(--pf-i-50)] leading-relaxed">
                {detected ? (
                  <>
                    再把<span className="font-medium text-[var(--pf-ink)]">「自启动」</span>
                    关掉。不同品牌手机位置略有差异，没看到这项只点强行停止即可。
                  </>
                ) : (
                  <>再回来点下方「重新连接」</>
                )}
              </p>
            </div>
          </div>
        )}

        <div className="mt-5 space-y-2.5">
          <PfButton size="lg" fullWidth onClick={handlePrimary}>
            {primaryLabel}
          </PfButton>

          {detected && !stopped ? (
            <PfButton size="md" variant="secondary" fullWidth onClick={onReconnect}>
              我已关闭，重新连接
            </PfButton>
          ) : detected && stopped ? (
            <PfButton size="md" variant="secondary" fullWidth onClick={onClose}>
              稍后再说
            </PfButton>
          ) : (
            <PfButton size="md" variant="secondary" fullWidth onClick={onClose}>
              知道了
            </PfButton>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
