import {
  ArrowDown,
  ArrowsLeftRight,
  CaretRight,
  CheckCircle,
  Heartbeat,
  Lightning,
  Power,
} from "@phosphor-icons/react"

const STAGE = "mx-auto flex h-[192px] w-full max-w-[304px] items-center justify-center text-left select-none"

/** 应用信息中的强停与自启动设置。 */
export function StopFitnessAppIllustration({
  appName,
  stopped,
}: {
  appName: string
  stopped: boolean
}) {
  return (
    <div
      className={STAGE}
      role="img"
      aria-label={`${appName}${stopped ? "已停止" : "未停止"}。在应用信息里强行停止，并关闭自启动。`}
    >
      <div className="w-full max-w-[272px] rounded-3xl bg-[var(--pf-card)] pf-card-border p-4 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--pf-primary)] text-[var(--pf-inverse-ink)]">
            <Heartbeat size={22} weight="bold" />
          </div>
          <span className="min-w-0 flex-1 truncate pf-fs-15 font-semibold text-[var(--pf-ink)]">
            {appName}
          </span>
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 pf-fs-11 font-medium text-[var(--pf-i-75)] ${
              stopped ? "bg-[var(--pf-ok-12)]" : "bg-[var(--pf-bg-5)]"
            }`}
          >
            {stopped && <CheckCircle size={13} weight="fill" className="text-[var(--pf-ok)]" />}
            {stopped ? "已停止" : "未停止"}
          </span>
        </div>
        <div className="mt-3 flex h-10 items-center justify-between gap-2 border-t border-[var(--pf-bd-5)] pf-fs-13 font-medium text-[var(--pf-ink)]">
          自启动
          <span className="flex h-5 w-9 shrink-0 items-center rounded-full bg-[var(--pf-bg-15)] px-0.5">
            <span className="size-4 rounded-full bg-[var(--pf-card)] shadow-sm" />
          </span>
        </div>
        <div className="mt-1 flex h-8 items-center justify-center gap-1.5 rounded-full bg-[var(--pf-danger)] pf-fs-12 font-semibold text-[var(--pf-media)]">
          <Power size={15} weight="bold" />
          强行停止
        </div>
      </div>
    </div>
  )
}

/** 手表端系统设置中的连接入口。 */
export function WatchPairIllustration({
  devWord = "手环",
  pathText = "设置 → 系统 → 连接新手机",
}: {
  devWord?: string
  pathText?: string
}) {
  const systemLabel = pathText.includes("系统管理") ? "系统管理" : "系统"

  return (
    <div className={STAGE} role="img" aria-label={`${devWord}连接路径：${pathText}`}>
      <div className="relative w-full max-w-[190px] rounded-[36px] border border-[var(--pf-bd-10)] bg-[var(--pf-elev)] p-1.5 shadow-[var(--pf-dial-shadow)]">
        <span className="absolute top-14 -right-1 h-6 w-1 rounded-r-full bg-[var(--pf-bd-10)]" />
        <div className="rounded-[30px] bg-[var(--pf-card)] pf-card-border px-3 pb-3.5 pt-3">
          <div className="flex items-center justify-center gap-1 pf-fs-11 font-medium text-[var(--pf-i-60)]">
            设置
            <CaretRight size={10} />
            {systemLabel}
          </div>
          <div className="mt-3 flex flex-col gap-2">
            <div className="mx-1 flex h-6 items-center gap-2 rounded-full bg-[var(--pf-bg-5)] px-3 opacity-65 blur-[0.5px]">
              <span className="size-2 rounded-full bg-[var(--pf-bg-10)]" />
              <span className="h-1 w-11 rounded-full bg-[var(--pf-bg-10)]" />
            </div>
            <div className="flex h-9 items-center justify-between rounded-full bg-[var(--pf-primary)] px-3 pf-fs-13 font-semibold text-[var(--pf-inverse-ink)] ring-4 ring-[var(--pf-primary-15)]">
              连接新手机
              <CaretRight size={14} weight="bold" />
            </div>
            <div className="mx-1 flex h-6 items-center gap-2 rounded-full bg-[var(--pf-bg-5)] px-3 opacity-65 blur-[0.5px]">
              <span className="size-2 rounded-full bg-[var(--pf-bg-10)]" />
              <span className="h-1 w-8 rounded-full bg-[var(--pf-bg-10)]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 从爱发电同步到我的表盘。 */
export function AfdianSyncIllustration() {
  return (
    <div className={STAGE} role="img" aria-label="将爱发电已购表盘同步到我的表盘">
      <div className="flex w-full items-center rounded-3xl bg-[var(--pf-card)] pf-card-border p-3 shadow-sm">
        <div className="flex w-[68px] shrink-0 flex-col items-center gap-2">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-[var(--pf-afdian)] text-[var(--pf-inverse-ink)] ring-4 ring-[var(--pf-afdian-10)]">
            <Lightning size={26} weight="fill" />
          </div>
          <span className="pf-fs-12 font-semibold text-[var(--pf-ink)]">爱发电</span>
        </div>
        <div className="mx-2 flex min-w-0 flex-1 items-center">
          <span className="min-w-0 flex-1 border-t border-dashed border-[var(--pf-primary-50)]" />
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)]">
            <ArrowsLeftRight size={15} weight="bold" />
          </span>
          <span className="min-w-0 flex-1 border-t border-dashed border-[var(--pf-primary-50)]" />
        </div>
        <div className="w-[130px] shrink-0 rounded-2xl bg-[var(--pf-bg-3)] pf-card-border p-2.5">
          <div className="pf-fs-12 font-semibold text-[var(--pf-ink)]">我的表盘</div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <div className="flex h-[66px] flex-col items-center justify-center gap-1.5 rounded-xl border border-[var(--pf-primary)] bg-[var(--pf-primary-10)] text-[var(--pf-ink)]">
              <span className="pf-fs-12 font-bold leading-none tracking-tight tabular-nums">09:41</span>
              <span className="h-0.5 w-4 rounded-full bg-[var(--pf-primary-50)]" />
            </div>
            <div className="flex h-[66px] flex-col items-center justify-center gap-1.5 rounded-xl bg-[var(--pf-card)] pf-card-border text-[var(--pf-i-75)]">
              <span className="pf-fs-11 font-medium leading-none tracking-tight tabular-nums">09:41</span>
              <Heartbeat size={10} className="text-[var(--pf-i-55)]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 双表盘预览，突出当前款式与安装进度。 */
export function InstallDialIllustration() {
  return (
    <div className={STAGE} role="img" aria-label="选择表盘并安装到手表">
      <div className="grid w-full max-w-[254px] grid-cols-2 gap-3.5">
        <div className="rounded-[22px] bg-[var(--pf-card)] pf-card-border p-1.5 shadow-sm">
          <div className="flex h-[144px] flex-col items-center justify-center gap-2 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-75)]">
            <span className="text-xl font-medium leading-none tracking-tighter tabular-nums">09:41</span>
            <div className="flex items-center gap-1 rounded-full bg-[var(--pf-bg-5)] px-1.5 py-1 text-[var(--pf-i-55)]">
              <Heartbeat size={12} />
              <span className="h-0.5 w-4 rounded-full bg-[var(--pf-bg-15)]" />
            </div>
          </div>
        </div>
        <div className="relative rounded-[22px] border border-[var(--pf-primary)] bg-[var(--pf-card)] p-1.5 shadow-[var(--pf-dial-shadow)]">
          <div className="flex h-[144px] flex-col items-center justify-center rounded-2xl bg-[var(--pf-primary-10)] bg-[radial-gradient(ellipse_at_top_right,var(--pf-primary-20),transparent_70%)] pb-6 text-[var(--pf-ink)]">
            <div className="flex flex-col text-[38px] font-extrabold leading-[0.84] tracking-tighter tabular-nums">
              <span>09</span>
              <span className="text-[var(--pf-primary)]">41</span>
            </div>
          </div>
          <span className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-[var(--pf-card)] text-[var(--pf-ok)]">
            <CheckCircle size={21} weight="fill" />
          </span>
          <div className="absolute inset-x-2.5 bottom-2.5 flex h-6 items-center justify-center gap-0.5 overflow-hidden rounded-full bg-[var(--pf-card)] pf-card-border pf-fs-10 font-semibold whitespace-nowrap text-[var(--pf-ink)]">
            <span className="absolute inset-y-0 left-0 w-3/4 rounded-full bg-[var(--pf-primary-20)]" />
            <ArrowDown size={11} weight="bold" className="relative text-[var(--pf-primary)]" />
            <span className="relative">安装到手表</span>
          </div>
        </div>
      </div>
    </div>
  )
}
