import { TopBar } from "./TopBar";
import React, { useState, useId } from "react";
import {
  ArrowsClockwise, CaretDown, CaretRight, Check, CircleNotch,
  CopySimple, DotsThree, DownloadSimple, FileText, IconContext,
  MagnifyingGlass, Package, ChatCircleDots, Watch,
} from "@phosphor-icons/react";
import { invoke, openWebViewSettings, type MarketFace } from "../tauri";
import { PfButton, PfPillButton } from "./Button";
import {
  DIAG_SUPPORT_CARD, DIAG_SUPPORT_ICON, DIAG_SUPPORT_ROW,
  DIAG_SUPPORT_SUBTITLE, DIAG_SUPPORT_TITLE, DIAG_SUPPORT_TRAILING,
  WEBVIEW_MIN_MAJOR,
} from "../app/constants";
import { formatCleanDeviceName, formatDeviceAddr } from "../app/helpers";
import { resolveMarketPrice } from "../app/marketUtils";
import type { DeviceItem, PaidProduct } from "../app/types";

export function DiagSupportActions({
  onStart,
  onViewLast,
  onCopy,
  onExport,
  exportBusy,
  diagText,
}: {
  onStart: (scene: "install" | "connect" | "other") => void;
  onViewLast?: () => void;
  onCopy: () => void;
  onExport: () => void;
  exportBusy: boolean;
  diagText: string | null;
}) {
  const [offlineDiagOpen, setOfflineDiagOpen] = useState(false);
  const [localCheck, setLocalCheck] = useState<"checking" | "clear" | "found" | "unknown" | null>(null);
  const [forceSubmit, setForceSubmit] = useState(false);
  const checkLocal = async () => {
    if (localCheck) { setLocalCheck(null); return; }
    setForceSubmit(false);
    setLocalCheck("checking");
    const result = await invoke?.("diag_local_check").catch(() => null);
    setLocalCheck(result === true ? "found" : result === false ? "clear" : "unknown");
  };
  const offlinePanelId = useId();
  const rows = [
    { title: "一键智能排查", subtitle: "先在本机检查最近的异常", Icon: MagnifyingGlass, onClick: checkLocal, primary: true },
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
            disabled={primary && localCheck === "checking"}
            aria-expanded={disclosure ? offlineDiagOpen : primary ? !!localCheck : undefined}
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
      {localCheck && (
        <div className="grid gap-2.5 border-t border-[var(--pf-bd-5)] p-4 text-center">
          <p role="status" className="font-semibold text-[var(--pf-ink)]">
            {localCheck === "checking" ? "正在本机检查…" : localCheck === "found" ? "最近半小时有异常记录" :
              localCheck === "clear" ? "最近半小时未发现异常" : "暂时无法完成本机检查"}
          </p>
          {localCheck !== "checking" && (localCheck === "clear" && !forceSubmit ? <>
            <p className="pf-fs-13 leading-relaxed text-[var(--pf-i-70)] text-balance">
              最近半小时没有失败或崩溃记录，可能只是偶发。先不用提交，避免占用排查资源；如果确实还有问题，再点下面。
            </p>
            <PfButton fullWidth variant="secondary" onClick={() => setForceSubmit(true)}>
              确实还有问题
            </PfButton>
            <PfButton fullWidth variant="secondary" onClick={() => { setForceSubmit(false); setLocalCheck(null) }}>
              关闭
            </PfButton>
          </> : <>
            <p className="pf-fs-13 leading-relaxed text-[var(--pf-i-70)] text-balance">
              {localCheck === "clear"
                ? "没有异常也可以提交，系统会先做规则判断，不会直接占用人工排查。"
                : "尚未上传排查信息。如果问题仍存在，请选择遇到的问题，上传脱敏日志继续排查。"}
            </p>
            {([["connect", "连接失败"], ["install", "安装失败"], ["other", "其他问题"]] as const).map(([scene, label]) =>
              <PfButton key={scene} fullWidth variant="primary-soft" onClick={() => {
                setLocalCheck(null);
                setForceSubmit(false);
                onStart(scene);
              }}>{label}</PfButton>
            )}
            <PfButton fullWidth variant="secondary" onClick={() => { setLocalCheck(null); setForceSubmit(false) }}>关闭</PfButton>
          </>)}
        </div>
      )}
      {offlineDiagOpen && (
        <div id={offlinePanelId} className="grid gap-2.5 border-t border-[var(--pf-bd-5)] pf-gutter py-3.5">
          <PfButton aria-label="复制排查信息" fullWidth variant="secondary" onClick={onCopy}>
            <CopySimple aria-hidden="true" className="size-4 shrink-0" />
            <span>复制</span>
          </PfButton>
          <PfButton aria-label="导出诊断包" fullWidth variant="secondary" disabled={exportBusy} onClick={onExport}>
            <DownloadSimple aria-hidden="true" className="size-4 shrink-0" />
            <span>{exportBusy ? "导出中" : "导出"}</span>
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
      <div className="grid grid-cols-6 gap-x-1 gap-y-3 justify-items-center">
        {items.map(it => (
          <button
            key={it.key}
            type="button"
            onClick={() => onPick(it.key)}
            title={it.name || it.color} aria-pressed={it.on}
            className={`w-full max-w-10 aspect-square rounded-full cursor-pointer pf-press ${
              it.on ? "ring-2 ring-[var(--pf-primary)] ring-offset-1 ring-offset-[var(--pf-card)]" : "ring-1 ring-[var(--pf-bd-10)]"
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
  action,
  right,
}: {
  title: string;
  onBack: () => void;
  /** 右侧文字动作（目前只有「使用指引」用：重看界面引导） */
  action?: { label: string; onClick: () => void };
  right?: React.ReactNode;
}) {
  return (
    <TopBar title={title} onBack={onBack} right={right ?? (action && (
      <PfPillButton variant="primary-soft" onClick={action.onClick}>
        {action.label}
      </PfPillButton>
    ))} />
  );
}

/** 二级页标题与返回目标：顶栏是全局层，靠这张表决定当前页显示什么 */

export function MarketCardPrice(props: {
  face: MarketFace;
  ownedPaid: PaidProduct | undefined;
  memberTier: "top" | "basic" | null;
}) {
  const { face, ownedPaid, memberTier } = props;
  if (ownedPaid) return <div className="pf-fs-13 font-medium text-[var(--pf-ok)]">已解锁</div>;
  const info = resolveMarketPrice(face, memberTier);
  switch (info.kind) {
    case "member_free":
      return <div className="pf-fs-13 font-medium text-[var(--pf-amber)]">{info.label}</div>;
    case "member_discount":
      return (
        <div className="flex flex-wrap items-baseline justify-center gap-x-1 pf-fs-13 font-medium text-[var(--pf-amber)] tabular-nums">
          <span>{info.price ? `¥${info.price}` : "付费"}</span>
          {info.listPrice && (
            <span className="pf-fs-12 font-normal text-[var(--pf-i-30)] line-through">¥{info.listPrice}</span>
          )}
        </div>
      );
    case "paid":
      return <div className="pf-fs-13 font-medium text-[var(--pf-muted)] tabular-nums">{info.price ? `¥${info.price}` : "付费"}</div>;
    case "free":
      return <div className="pf-fs-13 font-medium text-[var(--pf-muted)]">{info.label}</div>;
  }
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
  showAddress = false,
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
  showAddress?: boolean;
  onSelect: (device: DeviceItem) => void;
  /** 右侧「⋯」：带元素本身，用来把菜单贴着它弹出来 */
  onMore: (device: DeviceItem, anchor: HTMLElement) => void;
}) {
  const addr = showAddress ? formatDeviceAddr(device.id) : null;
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
      className={`pf-device-card w-full rounded-2xl px-4 py-3.5 transition-colors ${
        isCurrent ? "bg-[var(--pf-primary-5)] ring-1 ring-[var(--pf-primary-25)]" : surfaceClass
      }`}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => onSelect(device)}
          aria-label={`${device.name} ${addr ?? ""}，${isConnecting || isConnected ? status : "点击连接"}`}
          className="min-w-0 min-h-11 flex-1 text-left cursor-pointer active:opacity-60 transition-opacity"
        >
          {isCurrent && (
            <span className="block pf-fs-12 font-medium mb-1">
              <span className="text-[var(--pf-muted)]">当前设备 / </span>
              <span className={statusColor}>{status}</span>
            </span>
          )}
          <span
            className={`block [overflow-wrap:anywhere] pf-fs-16 font-semibold tracking-tight ${
              isConnected ? "text-[var(--pf-primary)]" : "text-[var(--pf-ink)]"
            }`}
          >
            {device.name}
          </span>
          {addr && (
            <span className="block mt-1 pf-meta [overflow-wrap:anywhere]">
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
            className="size-11 -mr-1.5 shrink-0 rounded-full flex items-center justify-center text-[var(--pf-muted)] hover:bg-[var(--pf-bg-5)] pf-press cursor-pointer"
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
              <p className="pf-fs-13 font-normal text-[var(--pf-muted)] leading-relaxed mt-2 max-w-[280px]">
                这台手机的系统 WebView 版本较低（Chrome {major}），盘坊的界面可能显示不全。
                更新手机系统后重新打开盘坊。
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <button aria-label="去更新系统 WebView"
                type="button"
                onClick={() => openWebViewSettings()}
                className="w-full h-[44px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 pf-press cursor-pointer"
              >
                更新
              </button>
              <button aria-label="仍然继续（界面可能异常）"
                type="button"
                onClick={onContinue}
                className="w-full h-[44px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-60)] font-medium pf-fs-16 pf-press cursor-pointer"
              >
                继续
              </button>
            </div>
          </div>
        </div>
      </div>
    </IconContext.Provider>
  );
}

