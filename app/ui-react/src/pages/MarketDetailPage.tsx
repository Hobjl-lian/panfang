import React from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewImageScale } from "../DialPreviewFrame";
import { isValidWatchfaceId, formatBytes } from "../tauri";
import { PfButton } from "../components";
import { PF_LARGE_ACTION_CLASS } from "../components/Button";
import { Watch, ArrowsClockwise, Info, FileText } from "@phosphor-icons/react";
import { deviceCodeLabel } from "../app/constants";
import { findOwnedPaidForMarketFace } from "../app/marketUtils";
import { useRubberBand } from "../hooks/useRubberBand";
import { useAppCtx } from "../app/AppContext";

export function MarketDetailPage() {
  const {
    currentStep,
    selectedDevice,
    isDeviceConnected,
    paidBound,
    memberTier,
    paidProducts,
    marketDetail,
    marketScreen,
    marketNinePro,
    marketDeviceCode,
    marketBlockedForDevice,
    setMarketOwnedAsk,
    marketOwnedRefreshing,
    uninstallingId,
    pendingLocal,
    rewriteIdOn,
    setRewriteIdOn,
    rewriteId,
    setRewriteId,
    deviceIdList,
    deviceIdFailed,
    marketDetailScroll,
    resetStackTo,
    connected,
    appVersion,
    openLink,
    refreshMarketOwned,
    requestMarketPreview,
    startMarketInstall,
    requestUninstallMarketApp,
    deviceVendor,
    variantMatchesVendor,
    runPaidInstall,
    nextFreeRandomId,
    confirmLocalInstall,
  } = useAppCtx();

  return (
    <>
          {/* 4.85 集市表盘详情：预览 → 名称/标签/简介 → 底部安装（已购的付费表盘也能直接装） */}
          {currentStep === "market_detail" && marketDetail && (() => {
            const face = marketDetail;
            const isApp = face.restype === "quickapp";
            const isPaid = face.kind === "paid";
            const buyUrl = (face.buyUrl || "").trim() || "https://afdian.com/a/Hobjl";
            // 已购判断：付费集市条目对上「已购表盘」里的同一个付费资源 = 已买过
            const ownedPaid = findOwnedPaidForMarketFace(face, paidProducts);
            const ownedVariant = ownedPaid
              ? ownedPaid.variants.find(
                  v =>
                    v.screen?.[0] === face.screen[0] &&
                    v.screen?.[1] === face.screen[1] &&
                    variantMatchesVendor(v, deviceVendor())
                )
              : undefined;
            const canInstall = !!ownedPaid && !!ownedVariant;
            // 认不出本机屏幕（新型号不在型号表里）：连着设备时就按「不适配」拦下；
            // 没连设备时仍允许点（点了会提示先连接）。
            const compatible = marketScreen
              ? face.screen[0] === marketScreen[0] && face.screen[1] === marketScreen[1]
              : !isDeviceConnected;
            // 后台勾了「屏蔽小米手环 9 Pro」/ 按型号屏蔽（红米手表 5）：
            // 列表里本来就不出现，这里兜住「详情页开着时换了设备」的情况，别让按钮还能点
            const blockedHere = (!!face.block9Pro && marketNinePro) || marketBlockedForDevice(face);
            const canPreview = isPaid && !ownedPaid && !isApp && !blockedHere && compatible &&
              deviceVendor() === "xiaomi" && !!face.previewPackages?.length;
            // 已购但当前状态不是「可更新 / 已安装」时，补一枚「已解锁」胶囊
            const showUpdate = face.has_update || !!ownedVariant?.has_update;
            const showUnlocked =
              isPaid && !!ownedPaid && !showUpdate && !face.installed;
            // 会员规则（只影响文案与价格行，真正扣款按爱发电那边配置的会员价）
            const priceText = (face.price || "").trim();
            const listPriceText = (face.listPrice || "").trim();
            // 详情页价格：会员专享表盘对轻悦会员按原价展示；其余直接用服务端价格
            const basicMemberOnly = memberTier === "basic" && !!face.memberOnly;
            const detailPrice = basicMemberOnly
              ? listPriceText || priceText
              : priceText || listPriceText;
            const detailListPrice =
              !basicMemberOnly && !!priceText && !!listPriceText && listPriceText !== priceText
                ? listPriceText
                : "";
            const isTopFree =
              isPaid && !ownedPaid && memberTier === "top" && !!face.memberOnly && priceText === "0";
            const isMemberDiscount =
              isPaid &&
              !ownedPaid &&
              (memberTier === "top" || memberTier === "basic") &&
              !face.memberOnly &&
              priceText !== "" &&
              listPriceText !== "" &&
              priceText !== listPriceText;
            const buyBtnLabel = isTopFree
              ? "尊享免费获取"
              : isMemberDiscount
                ? `会员 ${priceText} 元购买`
                : "去爱发电";
            const previewH = 200;
            const previewW = Math.max(
              1,
              Math.round((face.screen[0] * previewH) / face.screen[1])
            );
            const detailScale = previewImageScale(face.screen);
            // 作者：快应用有 author 字段；第三方表盘从来源署名里取；自家表盘就是开发者
            const authorName =
              (face.author || "").trim() ||
              (face.source === "ext" && face.sourceLabel
                ? (face.sourceLabel.split(/[｜\u00B7]/)[0] || "").trim()
                : "") ||
              "Hobjl";
            // 历史数据里简介里有「表盘作者为…」整行：统一去掉，作者只在名称下面展示
            const descriptionText = (face.description || "")
              .replace(/^[ \t]*(?:表盘|应用)?作者(?:为|：|:)[^\n]*$/gm, "")
              .replace(/\n{3,}/g, "\n\n")
              .trim();
            return (
              <div className="relative flex-1 min-h-0 flex flex-col bg-[var(--pf-page)] overflow-hidden">
                {/* 详情页滚动：走与一级页面同一套 JS 回弹（useRubberBand）。
                    data-rb-soft 只关「滑行触边回弹」（短页一滑就到底，那一下最突兀），
                    拖动到边界的阻尼和松手回弹完整保留。
                    overscroll 关掉 WebView 自己的效果，避免与 JS 回弹叠加。 */}
                <div
                  ref={marketDetailScroll.ref}
                  onScroll={marketDetailScroll.onScroll}
                  data-rb="y"
                  data-rb-always="1"
                  data-rb-soft="1"
                  className={`flex-1 min-h-0 overflow-y-auto no-scrollbar px-6 subpage-top ${canPreview ? "pb-40" : "pb-32"}`}
                  style={{ overscrollBehaviorY: "contain" }}
                >
                  {/* 预览：表盘用设备预览框，快应用用同款质感的圆形图标 */}
                  <div className="flex justify-center pt-5 pb-7">
                    {isApp ? (
                      <AppIconFrame src={face.coverUrl} size={112} />
                    ) : (
                      <DialPreviewFrame
                        screen={face.screen}
                        width={previewW}
                        height={previewH}
                      >
                        <img
                          src={face.coverUrl}
                          alt={face.name}
                          style={
                            detailScale > 1
                              ? { transform: `scale(${detailScale})` }
                              : undefined
                          }
                          className="w-full h-full block"
                        />
                      </DialPreviewFrame>
                    )}
                  </div>

                  <h1 className="pf-fs-24 font-bold text-[var(--pf-ink)] tracking-tight leading-tight text-center">
                    {face.name}
                  </h1>

                  {/* 作者：表盘和快应用同一位置、同一字号，单独成行；第三方来源轻标 */}
                  <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">
                    <span className="pf-fs-13 font-normal text-[var(--pf-i-40)]">{authorName}</span>
                    {face.source === "ext" && (
                      <span className="h-5 px-2 rounded-full bg-[var(--pf-bg-5)] pf-fs-11 font-medium text-[var(--pf-i-45)] flex items-center">
                        第三方作品
                      </span>
                    )}
                  </div>

                  {(showUpdate || face.installed || showUnlocked) && (
                    <div className="flex items-center justify-center gap-2 mt-3">
                      {showUpdate ? (
                        <span className="h-6 px-2.5 rounded-full bg-[var(--pf-amber-15)] pf-fs-12 font-medium text-[var(--pf-amber)] flex items-center">
                          可更新
                        </span>
                      ) : face.installed ? (
                        <span className="h-6 px-2.5 rounded-full bg-[var(--pf-bg-5)] pf-fs-12 font-medium text-[var(--pf-i-40)] flex items-center">
                          已安装
                        </span>
                      ) : (
                        <span className="h-6 px-2.5 rounded-full bg-[var(--pf-ok-12)] pf-fs-12 font-medium text-[var(--pf-ok)] flex items-center">
                          已解锁
                        </span>
                      )}
                    </div>
                  )}

                  {/* 价格：会员折扣与尊享免费单独成行，其余保持原价展示 */}
                  {isPaid && !ownedPaid && isMemberDiscount ? (
                    <div className="flex items-center justify-center gap-2 mt-2.5">
                      <span className="pf-fs-14 font-medium text-[var(--pf-amber)]">会员价 ¥{priceText}</span>
                      <span className="pf-fs-12 font-normal text-[var(--pf-i-30)] line-through">¥{listPriceText}</span>
                    </div>
                  ) : isPaid && !ownedPaid && isTopFree ? (
                    <div className="mt-2 text-center pf-fs-13 font-medium text-[var(--pf-amber)]">
                      尊享会员免费获取
                    </div>
                  ) : isPaid && !ownedPaid && !!detailPrice ? (
                    <div className="flex items-center justify-center gap-2 mt-2.5">
                      {detailPrice === "0" ? (
                        <span className="pf-fs-15 font-medium text-[var(--pf-ink)]">
                          {face.memberOnly && memberTier !== "top" ? "会员免费" : "免费"}
                        </span>
                      ) : (
                        <>
                          <span className="pf-fs-17 font-semibold text-[var(--pf-ink)]">¥{detailPrice}</span>
                          {!!detailListPrice && (
                            <span className="pf-fs-12 font-normal text-[var(--pf-i-30)] line-through">
                              ¥{detailListPrice}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  ) : null}

                  {!isApp && (face.tags?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap justify-center gap-2 mt-4">
                      {face.tags.map(tag => (
                        <span
                          key={tag}
                          className="h-7 px-3 rounded-full bg-[var(--pf-bg-5)] pf-fs-12 font-medium text-[var(--pf-i-45)] flex items-center"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {descriptionText && (
                    <p className="pf-fs-15 font-normal text-[var(--pf-i-55)] leading-[1.8] mt-7 whitespace-pre-wrap">
                      {descriptionText}
                    </p>
                  )}
                </div>

                <div
                  data-pf-bottombar
                  className="absolute bottom-0 left-0 right-0 bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] px-6 pt-3 safe-bottom-panel z-20"
                >
                  {isApp ? (
                    // 快应用：安装 / 更新 / 卸载（装过显示灰色卸载）；按钮尺寸固定，文案变化不改大小
                    (() => {
                      const uninstalling = uninstallingId === face.id;
                      return (
                        <button
                          type="button"
                          disabled={!compatible || uninstalling}
                          onClick={() => {
                            if (face.installed && !face.has_update) requestUninstallMarketApp(face);
                            else startMarketInstall(face);
                          }}
                          className={`w-full h-[52px] rounded-full pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center tracking-tight disabled:active:scale-100 ${
                            !compatible
                              ? "bg-[var(--pf-bg-10)] text-[var(--pf-i-25)] font-medium"
                              : face.installed && !face.has_update
                                ? "bg-[var(--pf-bg-6)] text-[var(--pf-i-45)] font-medium"
                                : "bg-[var(--pf-primary-solid)] text-white font-semibold"
                          }`}
                        >
                          {!compatible
                            ? "不适配你的设备"
                            : uninstalling
                              ? "卸载中…"
                              : face.installed
                                ? face.has_update
                                  ? "更新"
                                  : "卸载"
                                : "安装"}
                        </button>
                      );
                    })()
                  ) : blockedHere ? (
                    <div className="w-full h-[52px] rounded-full bg-[var(--pf-bg-10)] text-[var(--pf-i-25)] font-medium pf-fs-17 flex items-center justify-center tracking-tight">
                      {face.block9Pro && marketNinePro
                        ? "不支持小米手环 9 Pro"
                        : `不支持${deviceCodeLabel(marketDeviceCode)}`}
                    </div>
                  ) : isPaid && !canInstall && !!ownedPaid ? (
                    // 已买过这个资源，但当前设备没有适配包体：不去爱发电，直接说清楚
                    <button
                      type="button"
                      disabled
                      className="w-full h-[52px] rounded-full bg-[var(--pf-bg-10)] text-[var(--pf-i-25)] font-medium pf-fs-17 flex items-center justify-center tracking-tight cursor-default"
                    >
                      已购买，暂未适配当前设备
                    </button>
                  ) : isPaid && !canInstall ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      {canPreview ? (
                        <PfButton
                          type="button"
                          onClick={() => requestMarketPreview(face)}
                          size="lg"
                          variant="secondary"
                        >
                          下载预览版
                        </PfButton>
                      ) : paidBound ? (
                        <PfButton
                          type="button"
                          disabled={marketOwnedRefreshing}
                          onClick={() => void refreshMarketOwned()}
                          size="lg"
                          variant="secondary"
                        >
                          {marketOwnedRefreshing ? "刷新中…" : "刷新授权"}
                        </PfButton>
                      ) : (
                        <PfButton
                          type="button"
                          onClick={() => setMarketOwnedAsk(true)}
                          size="lg"
                          variant="secondary"
                        >
                          我已购买
                        </PfButton>
                      )}
                      <a
                        href={buyUrl}
                        onClick={e => openLink(e, buyUrl)}
                        className={`${PF_LARGE_ACTION_CLASS} bg-[var(--pf-primary-solid)] text-white transition-all active:scale-[0.98]`}
                      >
                        <img src={afdianIcon} alt="" className="size-4 shrink-0 rounded" />
                        <span className="min-w-0">{buyBtnLabel}</span>
                      </a>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!compatible}
                      onClick={() => {
                        if (isPaid && ownedPaid && ownedVariant) {
                          // 走「安装已购表盘」同一条流程：多包弹勾选、更新只装变化的包
                          runPaidInstall(ownedPaid, ownedVariant);
                          return;
                        }
                        startMarketInstall(face);
                      }}
                      className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-25)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center tracking-tight"
                    >
                      {compatible
                        ? isPaid
                          ? ownedVariant?.has_update
                            ? "更新"
                            : "安装"
                          : face.has_update
                            ? "更新"
                            : "安装"
                        : "不适配你的设备"}
                    </button>
                  )}
                  {canPreview && (
                    <button
                      type="button"
                      disabled={paidBound && marketOwnedRefreshing}
                      onClick={() => paidBound ? void refreshMarketOwned() : setMarketOwnedAsk(true)}
                      className="mx-auto flex min-h-9 items-center px-3 pf-fs-13 text-[var(--pf-i-60)] disabled:opacity-60"
                    >
                      {paidBound ? marketOwnedRefreshing ? "刷新中…" : "刷新授权" : "我已购买"}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {currentStep === "market_detail" && !marketDetail && (
            <div className="flex-1 flex flex-col items-center justify-center px-6">
              <p className="pf-fs-16 font-medium text-[var(--pf-i-40)]">这个内容已经不在集市里了</p>
              <button
                type="button"
                onClick={() => resetStackTo("main/market")}
                className="mt-4 h-[44px] px-5 rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 active:scale-[0.98] transition-all cursor-pointer"
              >
                返回集市
              </button>
            </div>
          )}

          {/* 4.9 本地安装确认页：选完文件先停在这里（显示文件信息 + 可选复写表盘 ID） */}
          {currentStep === "install_confirm" && pendingLocal && (() => {
            const p = pendingLocal;
            const isWatchface = p.kind === "watchface";
            const idTrimmed = rewriteId.trim();
            const idInvalid = rewriteIdOn && isWatchface && !isValidWatchfaceId(idTrimmed);
            const idTaken = rewriteIdOn && isWatchface && !!deviceIdList?.includes(idTrimmed);
            const canInstall = !rewriteIdOn || !isWatchface || (!idInvalid && !idTaken);
            const originalTaken = isWatchface && !!p.originalId && !!deviceIdList?.includes(p.originalId);
            const kindLabel =
              p.kind === "quickapp" ? "快应用" : p.kind === "watchface" ? "表盘" : "未识别的文件";
            const TypeIcon = isWatchface ? Watch : FileText;
            return (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative">
                {/* 内容整体在中部偏上：min-h-full + 居中，展开复写框时仍可滚动 */}
                <div data-rb="y" data-rb-always="1" className="flex-1 overflow-y-auto px-5 subpage-top">
                  <div className="min-h-full flex flex-col justify-center py-4 pb-32">
                    {/* 大卡：文件信息（主视觉）。表盘名做标题放最顶上 */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="pf-fs-24 font-bold leading-[1.25] text-[var(--pf-ink)] break-words">
                            {p.name}
                          </p>
                          <div className="flex items-center gap-2 mt-2.5">
                            <span className="inline-flex items-center h-[22px] px-2 rounded-lg bg-[var(--pf-primary-7)] pf-fs-12 font-medium text-[var(--pf-primary)]">
                              {kindLabel}
                            </span>
                            <span className="pf-fs-13 font-normal text-[var(--pf-i-45)]">
                              {formatBytes(p.size)}
                            </span>
                          </div>
                        </div>
                        <div className="w-12 h-12 rounded-2xl bg-[var(--pf-primary-7)] flex items-center justify-center shrink-0">
                          <TypeIcon className="w-6 h-6 text-[var(--pf-primary)]" weight="duotone" />
                        </div>
                      </div>

                      {isWatchface && (
                        <div className="mt-4 pt-4 border-t border-[var(--pf-bd-5)]">
                          <div className="flex items-center justify-between gap-3">
                            <span className="pf-fs-13 font-normal text-[var(--pf-i-45)]">表盘 ID</span>
                            <span className="pf-fs-13 font-mono font-medium tracking-wider text-[var(--pf-i-80)] truncate">
                              {p.originalId || "读不出来"}
                            </span>
                          </div>
                          {/* 原 ID 已存在：直接装会替换手环上那张（这正是要复写 ID 的场景） */}
                          {originalTaken && !rewriteIdOn && (
                            <div className="flex items-start gap-2 rounded-xl bg-[var(--pf-warn-weak)] px-3 py-2.5 mt-3">
                              <Info className="w-4 h-4 text-[var(--pf-warn-ink)] shrink-0 mt-[1px]" weight="fill" />
                              <p className="pf-fs-12 font-normal text-[var(--pf-warn-ink)] leading-relaxed">
                                手环上已有同 ID 的表盘，直接安装会替换它；不想替换就打开「复写表盘 ID」
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* vivo 快应用：没有表盘 ID，给包名与版本让用户确认装的是哪个应用 */}
                      {p.kind === "quickapp" && (p.appPackage || p.appVersion) && (
                        <div className="mt-4 pt-4 border-t border-[var(--pf-bd-5)] space-y-2.5">
                          {p.appPackage && (
                            <div className="flex items-center justify-between gap-3">
                              <span className="pf-fs-13 font-normal text-[var(--pf-i-45)]">包名</span>
                              <span className="pf-fs-13 font-mono font-medium text-[var(--pf-i-80)] truncate">
                                {p.appPackage}
                              </span>
                            </div>
                          )}
                          {p.appVersion && (
                            <div className="flex items-center justify-between gap-3">
                              <span className="pf-fs-13 font-normal text-[var(--pf-i-45)]">版本</span>
                              <span className="pf-fs-13 font-medium text-[var(--pf-i-80)]">
                                {p.appVersion}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {p.kind === "unknown" && (
                        <div className="flex items-start gap-2 rounded-xl bg-[var(--pf-warn-weak)] px-3 py-2.5 mt-4">
                          <Info className="w-4 h-4 text-[var(--pf-warn-ink)] shrink-0 mt-[1px]" weight="fill" />
                          <p className="pf-fs-12 font-normal text-[var(--pf-warn-ink)] leading-relaxed">
                            没认出这个文件类型，仍可尝试安装
                          </p>
                        </div>
                      )}
                    </div>

                    {/* 小卡：复写表盘 ID（只有小米 .bin 表盘才有；快应用与 vivo 表盘都没有这个语义） */}
                    {isWatchface && selectedDevice.brand !== "vivo" && (
                      <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-4 mt-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="pf-fs-16 font-semibold text-[var(--pf-ink)]">复写表盘 ID</p>
                            <p className="pf-fs-12 font-normal text-[var(--pf-i-45)] mt-1 leading-relaxed">
                              换一个新 ID 安装，不会覆盖手环上已有的同名表盘
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={rewriteIdOn && !!p.originalId}
                            disabled={!p.originalId}
                            onClick={() => setRewriteIdOn(v => !v)}
                            className={`w-[52px] h-[30px] rounded-full p-1 transition-colors duration-200 flex items-center shrink-0 ${
                              !p.originalId
                                ? "bg-[var(--pf-bg-5)] opacity-40 cursor-not-allowed"
                                : rewriteIdOn
                                  ? "bg-[var(--pf-ok-solid)] cursor-pointer"
                                  : "bg-[var(--pf-bg-10)] cursor-pointer"
                            }`}
                          >
                            <div
                              className={`w-[22px] h-[22px] rounded-full bg-white shadow-xs transition-transform duration-200 ${
                                rewriteIdOn && p.originalId ? "translate-x-[22px]" : "translate-x-0"
                              }`}
                            />
                          </button>
                        </div>

                        {!p.originalId ? (
                          <p className="pf-fs-12 font-normal text-[var(--pf-i-40)] mt-2">
                            读不出这个文件的表盘 ID，无法复写
                          </p>
                        ) : rewriteIdOn && (
                          <div className="mt-3 pt-3 border-t border-[var(--pf-bd-5)]">
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                value={rewriteId}
                                onChange={e =>
                                  setRewriteId(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 12))
                                }
                                maxLength={12}
                                inputMode="text"
                                autoCapitalize="characters"
                                spellCheck={false}
                                placeholder="9 或 12 位字母数字"
                                className="flex-1 min-w-0 h-11 rounded-xl bg-[var(--pf-bg-4)] px-3 pf-fs-16 font-mono font-medium tracking-wider text-[var(--pf-ink)] outline-none focus:ring-2 focus:ring-[var(--pf-primary-25)]"
                              />
                              <button
                                type="button"
                                onClick={() => setRewriteId(nextFreeRandomId())}
                                className="h-11 px-3 rounded-xl bg-[var(--pf-primary-10)] hover:bg-[var(--pf-primary-15)] active:scale-95 transition-all text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <ArrowsClockwise className="w-3.5 h-3.5" />
                                随机
                              </button>
                            </div>
                            <p
                              className={`pf-fs-12 font-normal mt-2 ${
                                idInvalid || idTaken ? "text-[#E63946]" : "text-[var(--pf-i-40)]"
                              }`}
                            >
                              {idInvalid
                                ? "表盘 ID 需要 9 或 12 位字母数字"
                                : idTaken
                                  ? "这个 ID 手环上已经有了，换一个再装"
                                  : deviceIdFailed
                                    ? "暂时读不到手环上的表盘列表，安装时还会再查一遍"
                                    : deviceIdList
                                      ? "已避开手环上已有的 ID"
                                      : "正在核对手环上已有的 ID…"}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* 底部主按钮：确认后才真正开始推送 */}
                <div
                  data-pf-bottombar
                  className="absolute bottom-0 left-0 right-0 p-5 safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col pt-3 z-30"
                >
                  <p className="text-center pf-fs-12 font-normal text-[var(--pf-i-40)] mb-2.5">
                    将推送到 {connected.current.name || "手环"}
                  </p>
                  <button
                    type="button"
                    onClick={confirmLocalInstall}
                    disabled={!canInstall}
                    className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-15)] disabled:text-[var(--pf-i-40)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center"
                  >
                    开始安装
                  </button>
                </div>
              </div>
            );
          })()}


    </>
  );
}
