import { useEffect, useRef, useState } from "react"
import type { PointerEvent as ReactPointerEvent } from "react"
import { CaretLeft, CheckCircle, Question } from "@phosphor-icons/react"
import { BoundedScroll } from "./PageElements"
import { PfButton } from "./Button"
import {
  AfdianSyncIllustration,
  InstallDialIllustration,
  StopFitnessAppIllustration,
  WatchPairIllustration,
} from "./GuideIllustrations"
import { useFitnessAppStatus, type FitnessAppVendor } from "./useFitnessAppStatus"

type ToastKind = "success" | "info" | "error"

export interface OnboardingGuideWizardProps {
  vendor: FitnessAppVendor
  devWord: string
  isDeviceConnected: boolean
  paidBound: boolean
  hasInstalledDials: boolean
  onOpenDeviceDrawer: () => void
  onOpenPaidFlow: () => void
  onOpenManage: () => void
  onOpenConnectHelp: () => void
  onFinish: () => void
  onToast: (message: string, kind?: ToastKind) => void
}

interface WizardStep {
  title: string
  desc: string
  done: boolean
}

/**
 * 使用指引：一屏只做一件事。
 *
 * 首次挂载自动停在第一个未完成的步骤；切换靠顶部分段进度条、左右滑动手势和底部按钮。
 * 从系统「应用信息」页切回来时，hook 会自动刷新强停状态，本页只更新完成标记与主按钮，
 * 不强行跳步。
 */
export function OnboardingGuideWizard({
  vendor,
  devWord,
  isDeviceConnected,
  paidBound,
  hasInstalledDials,
  onOpenDeviceDrawer,
  onOpenPaidFlow,
  onOpenConnectHelp,
  onFinish,
  onToast,
}: OnboardingGuideWizardProps) {
  const fitness = useFitnessAppStatus({ vendor, enabled: true })
  const { appName } = fitness

  const firstIncompleteStep = () => {
    const done = [
      fitness.stopped || isDeviceConnected,
      isDeviceConnected,
      paidBound,
      paidBound && hasInstalledDials,
    ]
    const first = done.findIndex(value => !value)
    return first === -1 ? 0 : first
  }

  const [active, setActive] = useState(firstIncompleteStep)
  const [openingSettings, setOpeningSettings] = useState(false)
  const initialLocated = useRef(false)
  const userNavigated = useRef(false)
  const swipeStart = useRef<{ x: number; y: number; pointerId: number } | null>(null)

  // 第一次状态查询回来后再定位；用户已经自己翻过页就不再抢位置
  useEffect(() => {
    if (initialLocated.current) return
    if (userNavigated.current) {
      initialLocated.current = true
      return
    }
    if (fitness.loading) return
    initialLocated.current = true
    setActive(firstIncompleteStep())
  }, [fitness.loading, fitness.stopped, isDeviceConnected, paidBound, hasInstalledDials])

  const pairPath =
    vendor === "vivo" ? "设置 → 系统管理 → 连接新手机" : "设置 → 系统 → 连接新手机"

  const steps: WizardStep[] = [
    {
      title: `关掉${appName}`,
      desc: "在手机应用设置里强行停止，如有自启动选项请关闭",
      done: fitness.stopped || isDeviceConnected,
    },
    {
      title: "打开「连接新手机」",
      desc: `在${devWord}上打开后，再回盘坊连接`,
      done: isDeviceConnected,
    },
    {
      title: "登录爱发电",
      desc: "同步已购资源",
      done: paidBound,
    },
    {
      title: "安装已购资源",
      desc: "在「我的资源」中选择要安装的资源",
      done: paidBound && hasInstalledDials,
    },
  ]

  const step = steps[active]

  const goTo = (index: number) => {
    userNavigated.current = true
    setActive(Math.max(0, Math.min(steps.length - 1, index)))
  }

  const openFitnessSettings = async () => {
    if (openingSettings) return
    setOpeningSettings(true)
    const ok = await fitness.openSettings()
    setOpeningSettings(false)
    if (!ok) {
      onToast(`打不开「${appName}」的应用信息，请在系统设置里手动关闭`, "error")
    }
  }

  const stepZeroNeedsClose = fitness.detected && !fitness.stopped && !isDeviceConnected

  const primaryLabel = (() => {
    if (active === 0) return stepZeroNeedsClose ? "设置" : "下一步"
    if (active === 1) return isDeviceConnected ? "下一步" : "连接"
    if (active === 2) return paidBound ? "下一步" : "登录"
    return paidBound ? "查看" : "开始"
  })()

  const handlePrimary = () => {
    if (active === 0) {
      if (stepZeroNeedsClose) {
        void openFitnessSettings()
        return
      }
      goTo(1)
      return
    }
    if (active === 1) {
      if (isDeviceConnected) goTo(2)
      else onOpenDeviceDrawer()
      return
    }
    if (active === 2) {
      if (paidBound) goTo(3)
      else onOpenPaidFlow()
      return
    }
    if (paidBound) onOpenPaidFlow()
    else onFinish()
  }

  const handleSkip = () => {
    if (active < steps.length - 1) goTo(active + 1)
    else onFinish()
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as Element | null
    if (target?.closest("button, a, input, textarea, [role='button']")) return
    swipeStart.current = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    }
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start || start.pointerId !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    // 只在明确的横向滑动时翻页：位移 > 45px 且大于纵向位移，纵向微滚不触发
    if (Math.abs(dx) <= 45 || Math.abs(dx) <= Math.abs(dy)) return
    if (dx < 0) goTo(active + 1)
    else goTo(active - 1)
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <BoundedScroll
        data-rb-always="1"
        className="flex-1 no-scrollbar px-7 subpage-top"
        style={{ touchAction: "pan-y" }}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          swipeStart.current = null
        }}
      >
        <div className="min-h-full flex flex-col">
          <div className="flex shrink-0 items-center gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-1.5" role="group" aria-label="引导进度">
              {steps.map((item, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => goTo(index)}
                  aria-label={`第 ${index + 1} 步：${item.title}`}
                  aria-current={index === active ? "step" : undefined}
                  className="h-9 min-w-0 flex-1 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-colors duration-200 ${
                      index === active
                        ? "bg-[var(--pf-primary)]"
                        : item.done
                          ? "bg-[var(--pf-ok)]"
                          : "bg-[var(--pf-bg-10)]"
                    }`}
                  />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleSkip}
              className="h-9 shrink-0 cursor-pointer whitespace-nowrap rounded-full px-1.5 pf-fs-13 font-medium text-[var(--pf-i-60)] active:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
            >
              跳过
            </button>
          </div>

          <div className="my-auto w-full py-5">
            <div key={active} className="pf-tab-fade flex flex-col items-center text-center">
              {active === 0 && (
                <StopFitnessAppIllustration appName={appName} stopped={fitness.stopped} />
              )}
              {active === 1 && <WatchPairIllustration devWord={devWord} pathText={pairPath} />}
              {active === 2 && <AfdianSyncIllustration />}
              {active === 3 && <InstallDialIllustration />}

              <div className="mt-3 flex max-w-full items-center justify-center gap-1.5">
                {step.done && (
                  <CheckCircle
                    weight="fill"
                    className="w-5 h-5 shrink-0 text-[var(--pf-ok)]"
                    aria-hidden="true"
                  />
                )}
                <h2 className="min-w-0 truncate pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                  {step.title}
                </h2>
              </div>

              <p className="mt-2 max-w-[304px] pf-fs-13 leading-relaxed text-[var(--pf-i-60)]">
                {step.desc}
              </p>
              {active === 1 && (
                <button aria-label="连不上？看排查"
                  type="button"
                  onClick={onOpenConnectHelp}
                  className="mt-2.5 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--pf-bg-5)] px-3 pf-fs-12 font-medium text-[var(--pf-i-60)] active:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
                >
                  <Question size={14} aria-hidden="true" />
                  排查
                </button>
              )}
            </div>
          </div>
        </div>
      </BoundedScroll>

      <div className="relative flex shrink-0 items-center gap-3 bg-[var(--pf-page)] px-7 pt-3 pb-4 safe-bottom">
        <div
          className="pointer-events-none absolute -top-6 left-0 right-0 h-6"
          style={{
            backgroundImage:
              "linear-gradient(to top, var(--pf-page-veil), var(--pf-page-veil-0))",
          }}
        />

        {active > 0 && (
          <button
            type="button"
            onClick={() => goTo(active - 1)}
            aria-label="上一步"
            className="flex size-[52px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] active:bg-[var(--pf-bg-10)] focus-visible:outline-2 focus-visible:outline-[var(--pf-primary)]"
          >
            <CaretLeft size={20} weight="bold" aria-hidden="true" />
          </button>
        )}
        <PfButton
          size="lg"
          fullWidth={active === 0}
          className={active > 0 ? "flex-1" : undefined}
          onClick={handlePrimary}
          disabled={openingSettings}
        >
          {openingSettings ? "打开中" : primaryLabel}
        </PfButton>
      </div>
    </div>
  )
}
