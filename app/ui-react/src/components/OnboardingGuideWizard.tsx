import { Fragment, useEffect, useRef, useState } from "react"
import type { PointerEvent as ReactPointerEvent } from "react"
import { CheckCircle, CaretLeft } from "@phosphor-icons/react"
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
  short: string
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
  const pairCrumbs = pairPath
    .split("→")
    .map(part => part.trim())
    .filter(Boolean)

  const steps: WizardStep[] = [
    {
      short: "关健康",
      title: `关掉${appName}`,
      desc: "先点「强行停止」，再关闭「自启动」",
      done: fitness.stopped || isDeviceConnected,
    },
    {
      short: "连设备",
      title: "打开「连接新手机」",
      desc: "",
      done: isDeviceConnected,
    },
    {
      short: "爱发电",
      title: "登录爱发电",
      desc: "同步已购表盘",
      done: paidBound,
    },
    {
      short: "装表盘",
      title: "一键安装表盘",
      desc: "在「我的表盘」中选择款式即可安装",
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
    if (active === 0) return stepZeroNeedsClose ? `去关闭${appName}` : "下一步"
    if (active === 1) return isDeviceConnected ? "下一步" : `去连接${devWord}`
    if (active === 2) return paidBound ? "下一步" : "去登录爱发电"
    return paidBound ? "打开我的表盘" : "开始使用"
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
    if (active < 3) goTo(active + 1)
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
      <div
        data-rb="y"
        data-rb-always="1"
        className="flex-1 overflow-y-auto no-scrollbar px-7 subpage-top"
        style={{ touchAction: "pan-y" }}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          swipeStart.current = null
        }}
      >
        <div className="min-h-full flex flex-col">
          {/* 顶部：一行编号 + 一条分段进度条 */}
          <div className="pt-1">
            <div className="flex items-center justify-between">
              <span className="pf-fs-11 font-medium text-[var(--pf-i-40)] tabular-nums">
                {String(active + 1).padStart(2, "0")} / {String(steps.length).padStart(2, "0")}
              </span>
              <span className="pf-fs-11 font-normal text-[var(--pf-i-40)]">{step.short}</span>
            </div>

            <div className="mt-2 flex gap-1.5">
              {steps.map((item, index) => (
                <button
                  key={item.short}
                  type="button"
                  onClick={() => goTo(index)}
                  aria-label={`第 ${index + 1} 步：${item.short}`}
                  aria-current={index === active ? "step" : undefined}
                  className="flex-1 py-1.5 -my-1.5 cursor-pointer"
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
          </div>

          <div className="my-auto w-full py-5">
            <div key={active} className="page-enter-anim flex flex-col items-center text-center">
              <div className="w-full">
                {active === 0 && (
                  <StopFitnessAppIllustration appName={appName} stopped={fitness.stopped} />
                )}
                {active === 1 && <WatchPairIllustration devWord={devWord} pathText={pairPath} />}
                {active === 2 && <AfdianSyncIllustration />}
                {active === 3 && <InstallDialIllustration />}
              </div>

              <div className="mt-3 flex items-center justify-center gap-1.5">
                {step.done && (
                  <CheckCircle
                    weight="fill"
                    className="w-5 h-5 shrink-0 text-[var(--pf-ok)]"
                    aria-hidden="true"
                  />
                )}
                <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                  {step.title}
                </h2>
              </div>

              {active === 1 ? (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                  {pairCrumbs.map((crumb, index) => {
                    const isTarget = index === pairCrumbs.length - 1
                    return (
                      <Fragment key={`${crumb}-${index}`}>
                        {index > 0 && (
                          <span
                            className="pf-fs-12 font-normal text-[var(--pf-i-35)]"
                            aria-hidden="true"
                          >
                            ›
                          </span>
                        )}
                        <span
                          className={
                            isTarget
                              ? "pf-fs-12 font-semibold px-3 py-1 rounded-full bg-[var(--pf-primary-solid)] text-white"
                              : "pf-fs-12 font-medium px-2.5 py-1 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-55)]"
                          }
                        >
                          {crumb}
                        </span>
                      </Fragment>
                    )
                  })}
                </div>
              ) : (
                step.desc && (
                  <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-2 max-w-[304px] leading-relaxed">
                    {step.desc}
                  </p>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 底部：一个主按钮 + 一行极简操作 */}
      <div className="relative shrink-0 bg-[var(--pf-page)] px-7 pt-3 pb-4 safe-bottom">
        <div
          className="pointer-events-none absolute -top-6 left-0 right-0 h-6"
          style={{
            backgroundImage:
              "linear-gradient(to top, var(--pf-page-veil), var(--pf-page-veil-0))",
          }}
        />

        <PfButton size="lg" fullWidth onClick={handlePrimary} disabled={openingSettings}>
          {openingSettings ? "正在打开…" : primaryLabel}
        </PfButton>

        <div className="mt-2 flex items-center justify-between">
          <div className="flex w-20 items-center justify-start">
            {active > 0 && (
              <button
                type="button"
                onClick={() => goTo(active - 1)}
                className="h-9 inline-flex items-center gap-0.5 pf-fs-13 font-medium text-[var(--pf-i-45)] active:opacity-60 transition-opacity cursor-pointer"
              >
                <CaretLeft className="w-4 h-4 stroke-[2]" />
                上一步
              </button>
            )}
          </div>

          <div className="flex items-center justify-center">
            {active === 1 && (
              <button
                type="button"
                onClick={onOpenConnectHelp}
                className="h-9 pf-fs-12 font-medium text-[var(--pf-i-45)] whitespace-nowrap active:opacity-60 transition-opacity cursor-pointer"
              >
                连不上？看排查
              </button>
            )}
          </div>

          <div className="flex w-20 items-center justify-end">
            <button
              type="button"
              onClick={handleSkip}
              className="h-9 px-1 pf-fs-13 font-medium text-[var(--pf-i-45)] whitespace-nowrap active:opacity-60 transition-opacity cursor-pointer"
            >
              {active < 3 ? "跳过" : "开始使用"}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
