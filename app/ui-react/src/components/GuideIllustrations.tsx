/**
 * 新手引导里的矢量示意图。
 *
 * 全部用 `var(--pf-*)` token 上色，深浅色模式共用一套 SVG；固定画布 +
 * `h-[176px]` 等比缩放，360px 宽的小屏也不会溢出。
 */

const VIEW_BOX = "0 0 320 180"
const WATCH_VIEW_BOX = "0 0 320 190"
const ART_CLASS = "block h-[176px] w-full max-w-[320px] mx-auto"

/** 简化版「应用信息」页：自启动开关 + 强行停止按钮 */
export function StopFitnessAppIllustration({
  appName,
  stopped,
}: {
  appName: string
  stopped: boolean
}) {
  return (
    <svg
      viewBox={VIEW_BOX}
      className={ART_CLASS}
      role="img"
      aria-label={stopped ? `已强行停止${appName}` : `在应用信息页关闭${appName}`}
    >
      {/* 手机里的应用信息卡 */}
      <rect
        x="42"
        y="14"
        width="236"
        height="154"
        rx="24"
        fill="var(--pf-card)"
        stroke="var(--pf-bd-10)"
        strokeWidth="1"
      />
      <rect x="145" y="20" width="30" height="3" rx="1.5" fill="var(--pf-bg-10)" />

      {/* 顶部：App 图标 + 名称 */}
      <rect x="58" y="32" width="30" height="30" rx="8" fill="var(--pf-primary-10)" />
      <path
        d="M73 40v14M66 47h14"
        fill="none"
        stroke="var(--pf-primary)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <text x="96" y="51" fontSize="12.5" fontWeight="600" fill="var(--pf-ink)">
        {appName}
      </text>
      <text x="262" y="51" fontSize="9.5" textAnchor="end" fill="var(--pf-i-35)">
        应用信息
      </text>
      <rect x="58" y="68" width="204" height="1" fill="var(--pf-bd-5)" />

      {/* 自启动：关闭态开关 */}
      <rect
        x="58"
        y="80"
        width="204"
        height="36"
        rx="12"
        fill="var(--pf-bg-2)"
        stroke="var(--pf-primary)"
        strokeWidth="1.5"
      />
      <text x="72" y="103" fontSize="12" fontWeight="600" fill="var(--pf-ink)">
        自启动
      </text>
      <text x="204" y="102" fontSize="9.5" textAnchor="end" fill="var(--pf-i-35)">
        关
      </text>
      <rect x="214" y="89" width="32" height="18" rx="9" fill="var(--pf-bg-10)" />
      <circle
        cx="221.5"
        cy="98"
        r="5.5"
        fill="var(--pf-card)"
        stroke="var(--pf-bd-15)"
        strokeWidth="1"
      />

      {/* 强行停止：危险色描边 */}
      <rect
        x="58"
        y="126"
        width="204"
        height="36"
        rx="12"
        fill="var(--pf-danger-8)"
        stroke="var(--pf-danger)"
        strokeWidth="1.5"
      />
      <circle cx="80" cy="144" r="7" fill="none" stroke="var(--pf-danger)" strokeWidth="1.4" />
      <path d="M80 138.5v5.5" stroke="var(--pf-danger)" strokeWidth="1.4" strokeLinecap="round" />
      <text x="160" y="148.5" fontSize="12.5" fontWeight="600" textAnchor="middle" fill="var(--pf-danger)">
        强行停止
      </text>
    </svg>
  )
}

/** 手环 / 手表设置菜单：高亮「连接新手机」 */
export function WatchPairIllustration({
  devWord = "手环",
  pathText = "设置 → 系统 → 连接新手机",
}: {
  devWord?: string
  pathText?: string
}) {
  const breadcrumb = pathText.includes("系统管理") ? "设置 › 系统管理" : "设置 › 系统"

  return (
    <svg
      viewBox={WATCH_VIEW_BOX}
      className={ART_CLASS}
      role="img"
      aria-label={`${devWord}连接路径：${pathText}`}
    >
      {/* 表带 */}
      <rect x="131" y="0" width="58" height="26" rx="12" fill="var(--pf-bg-5)" />
      <rect x="131" y="164" width="58" height="26" rx="12" fill="var(--pf-bg-5)" />

      {/* 机身 */}
      <rect
        x="87"
        y="17"
        width="146"
        height="156"
        rx="34"
        fill="var(--pf-card)"
        stroke="var(--pf-bd-15)"
        strokeWidth="1.2"
      />
      <rect x="233" y="74" width="4.5" height="20" rx="2.25" fill="var(--pf-bg-15)" />

      {/* 屏幕 */}
      <rect
        x="100"
        y="29"
        width="120"
        height="132"
        rx="25"
        fill="var(--pf-bg-2)"
        stroke="var(--pf-bd-10)"
        strokeWidth="1"
      />

      {/* 顶部面包屑 */}
      <text
        x="160"
        y="45"
        fontSize="8.5"
        fontWeight="500"
        textAnchor="middle"
        fill="var(--pf-i-40)"
      >
        {breadcrumb}
      </text>
      <rect x="118" y="51" width="84" height="1" rx="0.5" fill="var(--pf-bd-5)" />

      {/* 上方普通菜单项（弱对比陪衬） */}
      <rect x="109" y="56" width="102" height="20" rx="10" fill="var(--pf-bg-3)" />
      <circle cx="118" cy="66" r="2.2" fill="var(--pf-i-20)" />
      <rect x="125" y="64.5" width="54" height="3" rx="1.5" fill="var(--pf-bg-10)" />

      {/* 核心焦点：柔和脉冲光环 */}
      <rect
        x="96"
        y="78"
        width="128"
        height="44"
        rx="22"
        fill="none"
        stroke="var(--pf-primary-15)"
        strokeWidth="2"
      >
        <animate
          attributeName="opacity"
          values="0.45;1;0.45"
          dur="3.2s"
          repeatCount="indefinite"
        />
      </rect>
      <rect
        x="100"
        y="82"
        width="120"
        height="36"
        rx="18"
        fill="none"
        stroke="var(--pf-primary-10)"
        strokeWidth="1"
      />

      {/* 高亮项：连接新手机 */}
      <rect x="104" y="86" width="112" height="28" rx="14" fill="var(--pf-primary-solid)" />
      <text
        x="146"
        y="104.5"
        fontSize="10.5"
        fontWeight="700"
        textAnchor="middle"
        fill="#fff"
      >
        连接新手机
      </text>
      <path
        d="M199 96.5l4 4-4 4"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.9"
      />

      {/* 下方普通菜单项（弱对比陪衬） */}
      <rect x="109" y="124" width="102" height="18" rx="9" fill="var(--pf-bg-3)" />
      <rect x="118" y="131.5" width="50" height="3" rx="1.5" fill="var(--pf-bg-10)" />

      {/* 底部指示条 */}
      <rect x="146" y="148" width="28" height="3" rx="1.5" fill="var(--pf-bg-10)" />
    </svg>
  )
}

/** 爱发电 → 盘坊表盘库的同步关系 */
export function AfdianSyncIllustration() {
  return (
    <svg viewBox={VIEW_BOX} className={ART_CLASS} role="img" aria-label="登录爱发电同步表盘">
      {/* 爱发电紫圆标 */}
      <circle cx="62" cy="82" r="38" fill="var(--pf-afdian-10)" />
      <circle cx="62" cy="82" r="30" fill="var(--pf-afdian)" />
      <text
        x="62"
        y="91"
        fontSize="25"
        fontWeight="600"
        textAnchor="middle"
        fill="var(--pf-inverse-ink)"
      >
        爱
      </text>
      <text x="62" y="133" fontSize="10" fontWeight="500" textAnchor="middle" fill="var(--pf-i-45)">
        爱发电
      </text>

      {/* 流动同步箭头 */}
      <path
        d="M112 70c20-22 66-22 86 0"
        fill="none"
        stroke="var(--pf-primary)"
        strokeOpacity="0.55"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M191 63l7 7-7 7"
        fill="none"
        stroke="var(--pf-primary)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M198 94c-20 22-66 22-86 0"
        fill="none"
        stroke="var(--pf-primary)"
        strokeOpacity="0.3"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M119 87l-7 7 7 7"
        fill="none"
        stroke="var(--pf-primary)"
        strokeOpacity="0.55"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="146" y="72" width="18" height="18" rx="6" fill="var(--pf-primary-10)" />
      <circle cx="155" cy="81" r="2.2" fill="var(--pf-primary)" />

      {/* 表盘库卡片 */}
      <rect
        x="206"
        y="38"
        width="82"
        height="92"
        rx="16"
        fill="var(--pf-card)"
        stroke="var(--pf-bd-10)"
        strokeWidth="1"
      />
      <text x="247" y="56" fontSize="10.5" fontWeight="600" textAnchor="middle" fill="var(--pf-ink)">
        表盘库
      </text>
      <rect
        x="218"
        y="65"
        width="25"
        height="37"
        rx="8"
        fill="var(--pf-primary-10)"
        stroke="var(--pf-primary-20)"
        strokeWidth="1"
      />
      <rect x="226" y="73" width="9" height="2" rx="1" fill="var(--pf-primary)" />
      <rect x="224" y="80" width="13" height="2" rx="1" fill="var(--pf-primary-50)" />
      <rect
        x="251"
        y="65"
        width="25"
        height="37"
        rx="8"
        fill="var(--pf-bg-5)"
        stroke="var(--pf-bd-10)"
        strokeWidth="1"
      />
      <rect x="259" y="73" width="9" height="2" rx="1" fill="var(--pf-i-35)" />
      <rect x="257" y="80" width="13" height="2" rx="1" fill="var(--pf-i-20)" />
      <circle cx="228" cy="114" r="2" fill="var(--pf-ok)" />
      <text x="236" y="117" fontSize="9" fontWeight="500" fill="var(--pf-i-45)">
        已同步
      </text>
    </svg>
  )
}

/** 两张表盘卡：选中态 + 绿勾 + 一键安装进度 */
export function InstallDialIllustration() {
  return (
    <svg viewBox={VIEW_BOX} className={ART_CLASS} role="img" aria-label="选择表盘一键安装">
      <rect x="24" y="18" width="272" height="144" rx="24" fill="var(--pf-bg-2)" />

      {/* 选中卡 */}
      <rect
        x="54"
        y="28"
        width="92"
        height="124"
        rx="16"
        fill="var(--pf-card)"
        stroke="var(--pf-primary)"
        strokeWidth="2"
      />
      <rect
        x="72"
        y="40"
        width="56"
        height="64"
        rx="16"
        fill="var(--pf-primary-5)"
        stroke="var(--pf-primary-20)"
        strokeWidth="1"
      />
      <text x="100" y="68" fontSize="10" fontWeight="600" textAnchor="middle" fill="var(--pf-ink)">
        10:08
      </text>
      <rect x="86" y="78" width="28" height="2" rx="1" fill="var(--pf-primary-50)" />
      <rect x="72" y="110" width="56" height="5" rx="2.5" fill="var(--pf-bg-10)" />
      <rect x="72" y="118" width="38" height="4" rx="2" fill="var(--pf-bg-6)" />
      <text x="72" y="133" fontSize="8.5" fontWeight="500" fill="var(--pf-i-45)">
        一键安装
      </text>
      <rect x="72" y="137" width="56" height="5" rx="2.5" fill="var(--pf-bg-10)" />
      <rect x="72" y="137" width="38" height="5" rx="2.5" fill="var(--pf-primary)" />

      {/* 右上角绿勾 */}
      <circle cx="146" cy="28" r="10" fill="var(--pf-ok)" />
      <path
        d="M141.5 28l3 3 5.5-6"
        fill="none"
        stroke="var(--pf-card)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* 未选卡 */}
      <rect
        x="174"
        y="28"
        width="92"
        height="124"
        rx="16"
        fill="var(--pf-card)"
        stroke="var(--pf-bd-10)"
        strokeWidth="1"
      />
      <circle cx="220" cy="70" r="28" fill="var(--pf-bg-5)" stroke="var(--pf-bd-10)" strokeWidth="1" />
      <path
        d="M220 55v15l10 6"
        fill="none"
        stroke="var(--pf-i-35)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="192" y="110" width="56" height="5" rx="2.5" fill="var(--pf-bg-10)" />
      <rect x="201" y="118" width="38" height="4" rx="2" fill="var(--pf-bg-6)" />
    </svg>
  )
}
