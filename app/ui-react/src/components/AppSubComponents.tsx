import React, { useState, useId } from "react";
import {
  ArrowsClockwise, CaretDown, CaretLeft, CaretRight, Check, CircleNotch,
  CopySimple, DotsThree, DownloadSimple, FileText, IconContext,
  MagnifyingGlass, Package, ChatCircleDots, Watch,
} from "@phosphor-icons/react";
import { openWebViewSettings, type MarketFace } from "../tauri";
import { PfButton } from "./index";
import {
  DIAG_SUPPORT_CARD, DIAG_SUPPORT_ICON, DIAG_SUPPORT_ROW,
  DIAG_SUPPORT_SUBTITLE, DIAG_SUPPORT_TITLE, DIAG_SUPPORT_TRAILING,
  TOPBAR_H, WEBVIEW_MIN_MAJOR,
} from "../app/constants";
import { formatCleanDeviceName, formatDeviceAddr } from "../app/helpers";
import { marketPriceLabel } from "../app/marketUtils";
import type { DeviceItem, PaidProduct } from "../app/types";

export function DiagSupportActions({
  onStart,
  onViewLast,
  onCopy,
  onExport,
  exportBusy,
  diagText,
}: {
  onStart: () => void;
  onViewLast?: () => void;
  onCopy: () => void;
  onExport: () => void;
  exportBusy: boolean;
  diagText: string | null;
}) {
  const [offlineDiagOpen, setOfflineDiagOpen] = useState(false);
  const offlinePanelId = useId();
  const rows = [
    { title: "一键智能排查", subtitle: "自动分析失败原因", Icon: MagnifyingGlass, onClick: onStart, primary: true },
    ...(onViewLast ? [{ title: "查看上次排查结果", subtitle: "查看步骤和处理进度", Icon: FileText, onClick: onViewLast }] : []),
    {
      title: "离线排查工具",
      subtitle: "复制信息或导出日志",
      Icon: Package,
      onClick: () => setOfflineDiagOpen(open => !open),
      disclosure: true,
    },
  ];

  return (
    <div className={DIAG_SUPPORT_CARD}>
      <div className="grid auto-rows-fr divide-y divide-[var(--pf-bd-5)]">
        {rows.map(({ title, subtitle, Icon, onClick, primary, disclosure }) => (
          <button
            key={title}
            type="button"
            className={DIAG_SUPPORT_ROW}
            onClick={onClick}
            aria-expanded={disclosure ? offlineDiagOpen : undefined}
            aria-controls={disclosure ? offlinePanelId : undefined}
          >
            <span className={`${DIAG_SUPPORT_ICON} ${primary ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "bg-[var(--pf-bg-5)] text-[var(--pf-i-70)]"}`}>
              <Icon aria-hidden="true" className="size-5" weight="bold" />
            </span>
            <span className="min-w-0">
              <span className={DIAG_SUPPORT_TITLE}>{title}</span>
              <span className={DIAG_SUPPORT_SUBTITLE}>{subtitle}</span>
            </span>
            {disclosure ? (
              <CaretDown
                aria-hidden="true"
                className={`${DIAG_SUPPORT_TRAILING} motion-safe:transition-transform motion-safe:duration-200 ${offlineDiagOpen ? "rotate-180" : ""}`}
                weight="bold"
              />
            ) : (
              <CaretRight aria-hidden="true" className={DIAG_SUPPORT_TRAILING} weight="bold" />
            )}
          </button>
        ))}
      </div>
      {offlineDiagOpen && (
        <div id={offlinePanelId} className="grid gap-2.5 border-t border-[var(--pf-bd-5)] px-4.5 py-3.5">
          <PfButton fullWidth variant="secondary" onClick={onCopy}>
            <CopySimple aria-hidden="true" className="size-4 shrink-0" />
            <span>复制排查信息</span>
          </PfButton>
          <PfButton fullWidth variant="secondary" disabled={exportBusy} onClick={onExport}>
            <DownloadSimple aria-hidden="true" className="size-4 shrink-0" />
            <span>{exportBusy ? "正在导出…" : "导出本地诊断包"}</span>
          </PfButton>
          {diagText && (
            <textarea
              aria-label="排查信息"
              readOnly
              value={diagText}
              rows={5}
              className="w-full resize-none select-text rounded-xl bg-[var(--pf-bg-5)] p-3 pf-fs-12 leading-relaxed text-[var(--pf-ink)]"
            />
          )}
        </div>
      )}
    </div>
  );
}

/** 已购列表的设备型号简写：避免长设备名或双设备并排时挤占空间（如 小米手环 9 Pro / 10 Pro → Mi9P/Mi10P） */

export function GenSwatchGrid(props: {
  items: { key: string; color: string; name?: string; on: boolean }[];
  onPick: (key: string) => void;
}) {
  const { items, onPick } = props;
  return (
    <div className="gen-swatch-scroll">
      {/* 6 列 + 大圆点：8 列时每个格子里圆点几乎顶满，选中环会被容器边缘切掉。
          列间距给足，圆点缩在格子中间，环怎么都不会碰到裁剪边界。 */}
      <div className="grid grid-cols-6 gap-x-3 gap-y-3 justify-items-center">
        {items.map(it => (
          <button
            key={it.key}
            type="button"
            onClick={() => onPick(it.key)}
            title={it.name || it.color}
            className={`w-10 h-10 rounded-full transition-transform duration-150 cursor-pointer active:scale-90 ${
              it.on ? "ring-2 ring-[var(--pf-primary)] ring-offset-1 ring-offset-white" : "ring-1 ring-[var(--pf-bd-10)]"
            }`}
            style={{ background: it.color }}
          />
        ))}
      </div>
    </div>
  );
}

/** 隐私政策 / 用户协议所在站点（已备案域名上的静态页；App 内、登录页、购买页都指向这里） */

export function SubPageTopBar({
  title,
  onBack,
  action
}: {
  title: string;
  onBack: () => void;
  /** 右侧文字动作（目前只有「使用指引」用：重看界面引导） */
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="absolute top-0 left-0 right-0 z-40 pointer-events-none" style={{ height: TOPBAR_H }}>
      <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
        <span className="pf-frost pf-frost-1" />
        <span className="pf-frost pf-frost-2" />
      </div>
      <div
        className="relative z-40 h-full px-6"
        style={{ paddingTop: "var(--pf-status-bar-h, 38px)" }}
      >
        <div className="relative flex h-11 items-center">
          <button
            type="button"
            onClick={onBack}
            aria-label="返回"
            className="pointer-events-auto w-11 h-11 -ml-2.5 rounded-full flex items-center justify-center text-[var(--pf-i-80)] hover:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <CaretLeft className="w-6 h-6 stroke-[2]" />
          </button>
          <span className="pointer-events-none absolute inset-x-0 text-center pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-none">
            {title}
          </span>
          {action && (
            <button
              type="button"
              onClick={action.onClick}
              className="pointer-events-auto ml-auto -mr-1 h-9 px-1.5 rounded-lg pf-fs-13 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
            >
              {action.label}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** 二级页标题与返回目标：顶栏是全局层，靠这张表决定当前页显示什么 */

export function MarketCardPrice(props: {
  face: MarketFace;
  ownedPaid: PaidProduct | undefined;
  memberTier: "top" | "basic" | null;
}) {
  const { face, ownedPaid, memberTier } = props;
  if (ownedPaid) {
    return <div className="pf-fs-13 font-medium text-[var(--pf-ok)]">已解锁</div>;
  }
  if (face.kind === "paid") {
    const price = (face.price || "").trim();
    const listPrice = (face.listPrice || "").trim();
    // 尊享 + 尊享免费表盘：0 元直接可获取
    if (memberTier === "top" && face.memberOnly && price === "0") {
      return <div className="pf-fs-13 font-medium text-[var(--pf-amber)]">尊享免费</div>;
    }
    // 会员价：服务端已把 price 换成会员价，原价不同才划线
    if (
      (memberTier === "top" || memberTier === "basic") &&
      !face.memberOnly &&
      price !== "" &&
      listPrice !== "" &&
      price !== listPrice
    ) {
      return (
        <div className="pf-fs-13 font-medium text-[var(--pf-amber)]">
          ¥{price}
          <span className="ml-1 pf-fs-12 font-normal text-[var(--pf-i-30)] line-through">¥{listPrice}</span>
        </div>
      );
    }
    // 轻悦会员看尊享免费表盘：按普通原价计费，不亮暖金、不划线
    if (memberTier === "basic" && face.memberOnly) {
      const original = listPrice || price;
      return (
        <div className="pf-fs-13 font-medium text-[var(--pf-i-40)]">
          {original ? `¥${original}` : "付费"}
        </div>
      );
    }
  }
  return <div className="pf-fs-13 font-medium text-[var(--pf-i-40)]">{marketPriceLabel(face)}</div>;
}

/**
 * 集市排序轮换：不让「最上面永远是那几个」。
 *
 * 做法是**时间窗口 + 本机标识的确定性洗牌**：
 *  - 同一小时内、同一台手机上顺序固定，来回切标签、刷新列表都不跳；
 *  - 过了这个窗口再进集市，整体换一批；
 *  - 种子掺了本机安装标识，不同买家看到的排头也不一样，曝光更分散。
 *
 * 为什么不是「每次打开都随机」：用户看完第 3 行一刷新就换位置，会找不到东西；
 * 也不放在服务端算：那边只能给全站同一个顺序，解决不了「所有人都看到同一批新品」。
 */

export function DeviceCard({
  device,
  isCurrent,
  isConnecting,
  isConnected,
  surface = "sheet",
  onSelect,
  onMore
}: {
  device: DeviceItem;
  /** 是不是「当前设备」（排在最上面、带标注的那台） */
  isCurrent: boolean;
  isConnecting: boolean;
  isConnected: boolean;
  /**
   * 卡片站在什么底色上：托盘是白底 → 卡片用浅灰；首次「选择设备」整页是浅灰底 → 卡片用白。
   * 不区分的话，整页那种情况下卡片会和页面底色糊成一片（浏览器里实测过）。
   */
  surface?: "sheet" | "page";
  onSelect: (device: DeviceItem) => void;
  /** 右侧「⋯」：带元素本身，用来把菜单贴着它弹出来 */
  onMore: (device: DeviceItem, anchor: HTMLElement) => void;
}) {
  const addr = formatDeviceAddr(device.id);
  const status = isConnecting ? "正在连接" : isConnected ? "已连接" : "未连接";
  // 状态色按用户要求：未连接红、已连接绿（连接中给蓝，跟转圈同一个色）
  const statusColor = isConnecting
    ? "text-[var(--pf-primary)]"
    : isConnected
      ? "text-[var(--pf-ok)]"
      : "text-[var(--pf-danger)]";
  const surfaceClass =
    surface === "page"
      ? "bg-[var(--pf-card)] pf-card-border shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
      : "bg-[var(--pf-page)]";
  return (
    <div
      className={`w-full rounded-2xl px-4 py-3.5 transition-colors ${
        isCurrent ? "bg-[var(--pf-primary-5)] ring-1 ring-[var(--pf-primary-25)]" : surfaceClass
      }`}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => onSelect(device)}
          aria-label={`${device.name}：${isConnected ? "点击断开连接" : "点击连接"}`}
          className="min-w-0 flex-1 text-left cursor-pointer active:opacity-60 transition-opacity"
        >
          {isCurrent && (
            <span className="block pf-fs-12 font-medium mb-1">
              <span className="text-[var(--pf-i-45)]">当前设备 / </span>
              <span className={statusColor}>{status}</span>
            </span>
          )}
          <span
            className={`block truncate pf-fs-16 font-semibold tracking-tight ${
              isConnected ? "text-[var(--pf-primary)]" : "text-[var(--pf-ink)]"
            }`}
          >
            {device.name}
          </span>
          {addr && (
            <span className="block mt-1 pf-fs-12 font-normal tracking-wide text-[var(--pf-i-35)]">
              {addr}
            </span>
          )}
        </button>

        {isConnecting ? (
          <CircleNotch className="w-4 h-4 mt-1.5 shrink-0 animate-spin text-[var(--pf-primary)]" />
        ) : (
          <button
            type="button"
            onClick={event => onMore(device, event.currentTarget)}
            aria-label={`${device.name}：更多操作`}
            className="w-8 h-8 -mr-1.5 -mt-0.5 shrink-0 rounded-full flex items-center justify-center text-[var(--pf-i-30)] hover:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer"
          >
            <DotsThree className="w-5 h-5" strokeWidth={2.5} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Miuix 同源物理橡皮筋（对照 `clients/panfang-chat` 所用 `miuix-ui` `SpringMath` / `SpringOperator`）：
 * - 全程 `{ passive: true }` 监听，绝不调用 `preventDefault()` 阻断 Android Chromium 原生 120Hz 滚动与 Fling 甩出惯性；
 * - 纯 `translate3d` 整块平移，不做 `scaleY`/`scaleX` 拉伸，文字卡片零形变；
 * - 三次阻尼曲线（起手 1:1 跟手，上限为容器跨度的 1/3）+ Web Animations API（GPU 合成器线程）临界阻尼解析弹簧回弹；
 * - 连续滑动撞边零停顿切入橡皮筋，回传竖向位移驱动短/长页大小标题平滑切换。
 */

export function WebViewGateScreen({ major, onContinue }: { major: number; onContinue: () => void }) {
  return (
    <IconContext.Provider value={{ weight: "bold" }}>
      <div className="min-h-screen bg-[var(--pf-page)] md:bg-[#0C0D0E] flex items-center justify-center p-0 md:p-6 select-none font-sans">
        <div className="w-full md:max-w-[400px] h-[100dvh] md:h-[844px] bg-[var(--pf-page)] md:rounded-[44px] relative flex flex-col overflow-hidden">
          <div className="flex-1 flex flex-col justify-between px-7 safe-top pb-12">
            <div />
            <div className="flex flex-col items-center text-center">
              <div className="w-14 h-14 rounded-2xl bg-[var(--pf-bg-5)] flex items-center justify-center">
                <ArrowsClockwise size={26} className="text-[var(--pf-i-40)]" />
              </div>
              <h2 className="pf-fs-18 font-semibold text-[var(--pf-ink)] mt-4">系统组件版本过旧</h2>
              <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] leading-relaxed mt-2 max-w-[280px]">
                这台手机的系统 WebView 版本较低（Chrome {major}），盘坊的界面可能显示不全。
                更新手机系统后重新打开盘坊。
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => openWebViewSettings()}
                className="w-full h-[44px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 active:scale-[0.98] transition-all cursor-pointer"
              >
                去更新系统 WebView
              </button>
              <button
                type="button"
                onClick={onContinue}
                className="w-full h-[44px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-60)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer"
              >
                仍然继续（界面可能异常）
              </button>
            </div>
          </div>
        </div>
      </div>
    </IconContext.Provider>
  );
}

