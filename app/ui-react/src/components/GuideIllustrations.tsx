import { useId } from "react"
import {
  ArrowLeft,
  ArrowClockwise,
  CaretRight,
  Check,
  CheckCircle,
  CloudCheck,
  DeviceMobile,
  DotsThree,
  Heartbeat,
  Info,
  Power,
} from "@phosphor-icons/react"
import afdianIcon from "../assets/afdian-icon.svg"
import DialPreviewFrame from "../DialPreviewFrame"
import "./OnboardingGuide.css"

/** 自启动开关只示范目标位置，系统实际能确认的只有强停状态。 */
export function StopFitnessAppIllustration({
  appName,
  stopped,
}: {
  appName: string
  stopped: boolean
}) {
  return (
    <div
      className="pf-guide-art pf-guide-phone"
      data-stopped={stopped}
      role="img"
      aria-label={`${appName}${stopped ? "已停止" : "未停止"}。应用信息示例，如有自启动选项，请关闭。`}
    >
      <div className="pf-guide-panel pf-guide-settings">
        <div className="flex items-center justify-between pf-fs-13 font-semibold">
          <ArrowLeft size={17} weight="bold" />
          应用信息
          <DotsThree size={19} weight="bold" />
        </div>
        <div className="flex items-center gap-2">
          <span className="pf-guide-health" data-vivo={/vivo/i.test(appName)}>
            <Heartbeat size={27} weight="bold" />
          </span>
          <span className="min-w-0 flex-1 truncate pf-fs-15 font-semibold">{appName}</span>
          <span className="pf-guide-status pf-fs-11">
            {stopped ? <Check size={12} weight="bold" /> : <span />}
            {stopped ? "已停止" : "未停止"}
          </span>
        </div>
        <div className="flex items-center border-t border-[var(--pf-bd-6)] pf-fs-13 font-medium">
          自启动
          <span className="ml-auto mr-2 pf-fs-12 text-[var(--pf-muted)]">已关闭</span>
          <span className="pf-guide-toggle" />
        </div>
        <div className="pf-guide-stop pf-fs-13">
          {stopped ? <CheckCircle size={17} weight="fill" /> : <Power size={16} weight="bold" />}
          {stopped ? "已安全停止" : "强行停止"}
          {!stopped && <span className="pf-guide-tap" />}
        </div>
      </div>
    </div>
  )
}

/** 屏幕中的布局跟随设备宽度。手环保留完整菜单文案，省略行首图标。 */
export function WatchPairIllustration({
  devWord = "手环",
  pathText = "设置 → 系统 → 连接新手机",
}: {
  devWord?: string
  pathText?: string
}) {
  const band = devWord === "手环"
  const systemLabel = pathText.includes("系统管理") ? "系统管理" : "系统"

  return (
    <div className="pf-guide-art pf-guide-pair" role="img" aria-label={`${devWord}连接路径：${pathText}`}>
      <div className="pf-guide-device" data-band={band}>
        <div className="pf-guide-case">
          <div className="pf-guide-menu">
            <div className="flex items-center justify-center gap-1 pf-fs-12 font-medium">
              设置 <CaretRight size={11} weight="bold" /> {systemLabel}
            </div>
            <div className="pf-guide-option pf-fs-12">
              {!band && <ArrowClockwise size={15} weight="bold" />}重启
            </div>
            <div className="pf-guide-option pf-guide-target pf-fs-14">
              {!band && <DeviceMobile size={18} weight="bold" />}
              连接新手机
              {!band && <CaretRight size={13} weight="bold" />}
              <span className="pf-guide-tap" />
            </div>
            <div className="pf-guide-option pf-fs-12">
              {!band && <Info size={15} weight="bold" />}关于
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** 同一对表盘从「我的资源」延续到安装示例，复用集市的圆角和盖板反光。 */
function GlacierFace() {
  const id = useId()
  return (
    <svg viewBox="0 0 120 144" className="h-full w-full">
      <defs>
        <linearGradient id={id} x2="0.24" y2="1">
          <stop stopColor="#102653" />
          <stop offset=".48" stopColor="#739eee" />
          <stop offset=".72" stopColor="#ffb48c" />
          <stop offset="1" stopColor="#fce8c1" />
        </linearGradient>
      </defs>
      <rect width="120" height="144" fill={`url(#${id})`} />
      <circle cx="100" cy="92" r="17" fill="#ffdda6" />
      <g transform="translate(0 2) scale(1 .88)" fill="none" stroke="#f4f8ff" strokeWidth="10" strokeLinejoin="round">
        <path d="M25 26 38 17v39" />
        <rect x="57" y="17" width="32" height="34" rx="16" />
        <rect x="20" y="68" width="32" height="34" rx="16" />
        <rect x="66" y="68" width="32" height="17" rx="8.5" />
        <rect x="65" y="85" width="34" height="18" rx="9" />
      </g>
      <path fill="#bbdafa" d="m0 88 22 5 19-12 16 9 6-3 13 7 25-12 19 11v51H0Z" />
      <path fill="#688bd0" d="m0 102 21-8 20-13-9 13 13-5 10 8 6-2 13 8 27-21-3 11 22 1v50H0Z" />
      <path fill="#2a519c" d="m0 87 14 6 17 12 10-4 23 12 23-10 13-1 20-13v55H0Z" />
      <path fill="#142f64" d="m0 117 27-9 22 3 12-5 13 3 26-16 20 9v42H0Z" />
      <path fill="#0c1d3c" d="m0 99 9 8 9-1 12 7 18 4 17 6 20-5 35-13v39H0Z" />
      <text x="60" y="133" textAnchor="middle" fontSize="9" letterSpacing="1.5" fill="#e9f1ff">FRI  16</text>
    </svg>
  )
}

function MeridianFace() {
  const id = useId()
  return (
    <svg viewBox="0 0 120 144" className="h-full w-full">
      <defs>
        <linearGradient id={id} x2=".75" y2="1">
          <stop stopColor="#fbfaf2" />
          <stop offset="1" stopColor="#d4dedf" />
        </linearGradient>
      </defs>
      <rect width="120" height="144" fill={`url(#${id})`} />
      <circle cx="60" cy="72" r="46" fill="#e9efee" />
      <path d="M60 26a46 46 0 0 1 0 92Z" fill="#dce6e9" />
      <g fill="#1a3245" textAnchor="middle" fontWeight="700">
        <text x="60" y="16" fontSize="12">12</text>
        <text x="60" y="137" fontSize="12">6</text>
        <text x="60" y="45" fontSize="6" letterSpacing="1">WRISTRY</text>
      </g>
      {Array.from({ length: 60 }, (_, i) => (
        <path
          key={i}
          transform={`rotate(${i * 6} 60 72)`}
          d={i % 5 ? "M60 18v3" : "M60 18v8"}
          stroke={i % 5 ? "#526879" : "#152e41"}
          strokeWidth={i % 5 ? 0.9 : 2.6}
        />
      ))}
      <circle cx="60" cy="98" r="13" fill="#1b3950" />
      <circle cx="60" cy="98" r="10" fill="none" stroke="#b4cfde" strokeDasharray="1 2.14" strokeWidth="2" />
      <path d="M60 100v-9" stroke="#ff7946" strokeWidth="1.7" transform="rotate(52 60 98)" />
      <g strokeLinecap="round">
        <path d="M60 72 34 55" stroke="#142638" strokeWidth="7" />
        <path d="M60 72 94 43" stroke="#2766ba" strokeWidth="5" />
        <path d="M54 60 82 116" stroke="#f65421" strokeWidth="1.6" />
      </g>
      <circle cx="60" cy="72" r="4" fill="#f65421" />
      <circle cx="60" cy="72" r="1.5" fill="#f4f6e6" />
    </svg>
  )
}

function GuideDial({ width, analog = false }: { width: number; analog?: boolean }) {
  return (
    <DialPreviewFrame screen={[432, 514]} width={width} height={Math.round(width * 1.2)}>
      {analog ? <MeridianFace /> : <GlacierFace />}
    </DialPreviewFrame>
  )
}

export function AfdianSyncIllustration() {
  const id = useId()
  return (
    <div className="pf-guide-art" role="img" aria-label="授权示例：将爱发电已购资源同步到盘坊「我的资源」">
      <div className="pf-guide-sync">
        <svg className="pf-guide-trail" viewBox="0 0 110 80" fill="none">
          <defs>
            <linearGradient id={id} x2="1" y2="1">
              <stop stopColor="var(--pf-afdian)" />
              <stop offset="1" stopColor="var(--pf-primary)" />
            </linearGradient>
          </defs>
          <path d="M10 0V18Q10 66 59 66H105" stroke={`url(#${id})`} strokeWidth="10" opacity=".1" />
          <path d="M10 0V18Q10 66 59 66H105" stroke={`url(#${id})`} strokeWidth="2" />
          <path className="pf-guide-signal" d="M10 0V18Q10 66 59 66H105" stroke="var(--pf-dial-sheen-top)" strokeWidth="2" strokeLinecap="round" />
          <path d="m93 59 8 7-8 7" stroke="var(--pf-primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div className="pf-guide-panel pf-guide-account">
          <img src={afdianIcon} width={48} height={48} alt="" draggable={false} />
          <strong className="pf-fs-15">爱发电</strong>
          <span className="flex items-center gap-1 pf-fs-12 font-medium text-[var(--pf-ok)]">
            <CheckCircle weight="fill" size={15} />已授权
          </span>
        </div>
        <div className="pf-guide-panel pf-guide-library">
          <div className="flex items-center justify-between pf-fs-14 font-semibold">
            我的资源
            <CloudCheck size={21} weight="duotone" className="text-[var(--pf-primary)]" />
          </div>
          <div className="mt-3 flex justify-between">
            <GuideDial width={60} />
            <GuideDial width={60} analog />
          </div>
        </div>
      </div>
    </div>
  )
}

export function InstallDialIllustration() {
  return (
    <div className="pf-guide-art" role="img" aria-label="安装示例：从我的资源选中表盘，安装到设备">
      <div className="pf-guide-install">
        <div className="pf-guide-sample"><GuideDial width={112} /></div>
        <div className="pf-guide-device">
          <div className="pf-guide-case"><GuideDial width={132} analog /></div>
        </div>
        <div className="pf-guide-panel pf-guide-progress pf-fs-13 font-semibold">
          <CheckCircle weight="fill" size={20} className="text-[var(--pf-ok)]" />
          安装到设备
          <span />
        </div>
      </div>
    </div>
  )
}
