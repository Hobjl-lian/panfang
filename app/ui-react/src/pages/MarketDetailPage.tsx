import React from "react";
import afdianIcon from "../assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewImageScale } from "../DialPreviewFrame";
import { isMarketQuickApp, isPaidMarketFace, isFirmwareBound, resourceCreator } from "../app/firmwareResources";
import { isValidWatchfaceId, formatBytes } from "../tauri";
import { PfButton, PfSwitch } from "../components";
import { QuickAppGallery } from "../components/QuickAppGallery";
import { PF_LARGE_ACTION_CLASS } from "../components/Button";
import { Watch, ArrowsClockwise, Info, FileText } from "@phosphor-icons/react";
import { deviceCodeLabel } from "../app/constants";
import { findOwnedPaidForMarketFace, isOwnMarketFace, marketPriceLabel, visibleMarketTags } from "../app/marketUtils";
import { BoundedScroll } from "../components/PageElements";
import { useAppCtx } from "../app/AppContext";

function DetailCover({ src, scale }: { src?: string; scale: number }) {
  const [failed, setFailed] = React.useState(false);
  if (!src || failed) {
    return <div role="img" aria-label="暂无预览" className="grid h-full place-items-center text-white/50">
      <Watch className="size-6" />
    </div>;
  }
  return <img src={src} alt="" onError={() => setFailed(true)}
    style={scale > 1 ? { transform: `scale(${scale})` } : undefined}
    className="w-full h-full block object-cover" />;
}

export function MarketDetailPage() {
  const {
    currentStep,
    selectedDevice,
    isDeviceConnected,
    paidBound,
    memberTier,
    paidProducts,
    marketDetail,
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
    paidFirmwareMatch,
    marketFirmwareMatch,
    marketMatchesDevice,
    matchPaidVariant,
    nextFreeRandomId,
    confirmLocalInstall,
  } = useAppCtx();

  return (
    <>
          {/* 4.85 集市表盘详情：预览 → 名称/标签/简介 → 底部安装（已购的付费表盘也能直接装） */}
          {currentStep === "market_detail" && marketDetail && (() => {
            const face = marketDetail;
            const isApp = isMarketQuickApp(face) && !isFirmwareBound(face);
            const isPaid = isPaidMarketFace(face);
            const ownFace = isOwnMarketFace(face);
            const buyUrl = (face.buyUrl || "").trim();
            const tags = visibleMarketTags(face);
            // 已购判断：付费集市条目对上「已购资源」里的同一个付费资源 = 已买过
            const ownedPaid = findOwnedPaidForMarketFace(face, paidProducts);
            const paidFirmware = ownedPaid ? paidFirmwareMatch(ownedPaid) : null;
            const marketFirmware = marketFirmwareMatch(face);
            const firmwareReason = paidFirmware ? paidFirmware.reason
              : isPaid && ownedPaid && marketFirmware
                ? marketFirmware.reason ?? "暂无当前固件的已购安装包"
                : marketFirmware?.reason;
            const ownedVariant = paidFirmware ? paidFirmware.variant : ownedPaid && (isDeviceConnected
              ? matchPaidVariant(ownedPaid).variant
              : ownedPaid.variants.find(v =>
                  v.screen?.[0] === face.screen[0] && v.screen?.[1] === face.screen[1] &&
                  variantMatchesVendor(v, deviceVendor())
                ));
            const canInstall = !!ownedPaid && !!ownedVariant;
            // 认不出本机屏幕（新型号不在型号表里）：连着设备时就按「不适配」拦下；
            // 没连设备时仍允许点（点了会提示先连接）。
            const compatible = (paidFirmware || marketFirmware) ? !firmwareReason : marketMatchesDevice(face);
            // 后台勾了「屏蔽小米手环 9 Pro」/ 按型号屏蔽（红米手表 5）：
            // 列表里本来就不出现，这里兜住「详情页开着时换了设备」的情况，别让按钮还能点
            const blockedHere = (!!face.block9Pro && marketNinePro) || marketBlockedForDevice(face);
            const canPreview = isPaid && !ownedPaid && !isApp && !marketFirmware && !blockedHere && compatible &&
              deviceVendor() === "xiaomi" && !!face.previewPackages?.length;
            // 已购但当前状态不是「可更新 / 已安装」时，补一枚「已解锁」胶囊
            const showUpdate = face.has_update || !!ownedVariant?.has_update;
            const showUnlocked =
              isPaid && !!ownedPaid && !showUpdate && !face.installed;
            const previewH = 200;
            const previewW = Math.max(
              1,
              Math.round((face.screen[0] * previewH) / face.screen[1])
            );
            const detailScale = previewImageScale(face.screen);
            // 作者：快应用有 author 字段；第三方表盘从来源署名里取；自家表盘就是开发者
            const authorName =
              resourceCreator(face) || (face.author || "").trim() ||
              (face.source === "ext" && face.sourceLabel
                ? (face.sourceLabel.split(/[｜\u00B7]/)[0] || "").trim()
                : "") ||
              (ownFace ? "Hobjl" : "");
            // 历史数据里简介里有「表盘作者为…」整行：统一去掉，作者只在名称下面展示
            const descriptionText = (authorName
              ? (face.description || "").replace(/^[ \t]*(?:表盘|应用)?作者(?:为|：|:)[^\n]*$/gm, "")
              : face.description || "")
              .replace(/\n{3,}/g, "\n\n")
              .trim();
            return (
              <div className="relative flex-1 min-h-0 flex flex-col bg-[var(--pf-page)] overflow-hidden">
                {/* 详情页滚动：走与一级页面同一套 JS 回弹（useRubberBand）。
                    data-rb-soft 只关「滑行触边回弹」（短页一滑就到底，那一下最突兀），
                    拖动到边界的阻尼和松手回弹完整保留。
                    overscroll 关掉 WebView 自己的效果，避免与 JS 回弹叠加。 */}
                <BoundedScroll
                  ref={marketDetailScroll.ref}
                  onScroll={marketDetailScroll.onScroll}
                  data-rb-always="1"
                  data-rb-soft="1"
                  className="flex-1 no-scrollbar pf-gutter subpage-top pb-6 [overflow-wrap:anywhere]"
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
                        <DetailCover key={face.coverUrl} src={face.coverUrl} scale={detailScale} />
                      </DialPreviewFrame>
                    )}
                  </div>

                  <h1 className="pf-fs-24 font-bold text-[var(--pf-ink)] tracking-tight leading-tight text-center">
                    {face.name}
                  </h1>

                  <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
                    {authorName && <span className="pf-note min-w-0">作者：{authorName}</span>}
                    {isPaid && !ownedPaid && <span className="pf-title">{marketPriceLabel(face, memberTier)}</span>}
                    {showUpdate ? (
                      <span className="pf-fs-14 text-[var(--pf-amber)]">可更新</span>
                    ) : face.installed ? (
                      <span className="pf-note">已安装</span>
                    ) : showUnlocked && (
                      <span className="pf-fs-14 text-[var(--pf-ok)]">已解锁</span>
                    )}
                  </div>

                  {tags.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-2 mt-4">
                      {tags.map(tag => (
                        <span
                          key={tag}
                          className="min-h-7 py-1 px-3 max-w-full rounded-full bg-[var(--pf-bg-5)] pf-fs-12 font-medium text-[var(--pf-muted)] flex items-center"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {isApp && (
                    <QuickAppGallery items={face.gallery} appName={face.name} />
                  )}

                  {descriptionText && (
                    <p className="pf-fs-15 font-normal text-[var(--pf-muted)] leading-[1.8] mt-7 whitespace-pre-wrap">
                      {descriptionText}
                    </p>
                  )}
                </BoundedScroll>

                <div
                  data-pf-bottombar
                  className="shrink-0 max-h-[48%] overflow-y-auto bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] pf-gutter pt-3 safe-bottom-panel z-20"
                >
                  {firmwareReason && (!isPaid || ownedPaid) ? (
                    <>
                      <p className="mb-2 pf-fs-13 text-[var(--pf-muted)] text-center break-words">
                        {firmwareReason}
                      </p>
                      <PfButton fullWidth size="lg" disabled>安装</PfButton>
                    </>
                  ) : isApp && !isPaid ? (
                    // 快应用：安装 / 更新 / 卸载（装过显示灰色卸载）；按钮尺寸固定，文案变化不改大小
                    (() => {
                      const uninstalling = uninstallingId === face.id;
                      return (
                        <PfButton fullWidth size="lg" variant={face.installed && !face.has_update ? "danger-soft" : "primary"}
                          disabled={!compatible || uninstalling}
                          onClick={() => {
                            if (face.installed && !face.has_update) requestUninstallMarketApp(face);
                            else startMarketInstall(face);
                          }}
                        >
                          {!compatible
                            ? "不适配"
                            : uninstalling
                              ? "卸载中"
                              : face.installed
                                ? face.has_update
                                  ? "更新"
                                  : "卸载"
                                : "安装"}
                        </PfButton>
                      );
                    })()
                  ) : blockedHere ? (
                    <p role="status" className="min-h-[52px] flex items-center justify-center text-center pf-note [overflow-wrap:anywhere]">
                      {face.block9Pro && marketNinePro
                        ? "不支持小米手环 9 Pro"
                        : `不支持${deviceCodeLabel(marketDeviceCode)}`}
                    </p>
                  ) : isPaid && !canInstall && !!ownedPaid ? (
                    // 已买过这个资源，但当前设备没有适配包体：不去爱发电，直接说清楚
                    <p role="status" className="min-h-[52px] flex items-center justify-center text-center pf-note">已购，暂不适配此设备</p>
                  ) : isPaid && !canInstall ? (
                    <div className={buyUrl ? "grid grid-cols-2 gap-2.5" : "grid gap-2.5"}>
                      {canPreview ? (
                        <PfButton aria-label="下载预览版"
                          type="button"
                          onClick={() => requestMarketPreview(face)}
                          size="lg"
                          variant="secondary"
                        >
                          预览版
                        </PfButton>
                      ) : paidBound ? (
                        <PfButton
                          type="button"
                          disabled={marketOwnedRefreshing}
                          onClick={() => void refreshMarketOwned()}
                          size="lg"
                          variant="secondary"
                        >
                          {marketOwnedRefreshing ? "刷新中" : "同步"}
                        </PfButton>
                      ) : (
                        <PfButton aria-label="我已购买"
                          type="button"
                          onClick={() => setMarketOwnedAsk(true)}
                          size="lg"
                          variant="secondary"
                        >
                          已购
                        </PfButton>
                      )}
                      {buyUrl && (
                        <a aria-label="去爱发电"
                          href={buyUrl}
                          onClick={e => openLink(e, buyUrl)}
                          className={`${PF_LARGE_ACTION_CLASS} bg-[var(--pf-primary-solid)] text-white pf-press`}
                        >
                          <img src={afdianIcon} alt="" className="size-4 shrink-0 rounded" />
                          <span className="min-w-0">爱发电</span>
                        </a>
                      )}
                    </div>
                  ) : (
                    <PfButton fullWidth size="lg"
                      disabled={!compatible}
                      onClick={() => {
                        if (isPaid && ownedPaid && ownedVariant) {
                          // 走「安装已购资源」同一条流程：多包弹勾选、更新只装变化的包
                          runPaidInstall(ownedPaid, ownedVariant);
                          return;
                        }
                        startMarketInstall(face);
                      }}
                    >
                      {compatible
                        ? isPaid
                          ? ownedVariant?.has_update
                            ? "更新"
                            : "安装"
                          : face.has_update
                            ? "更新"
                            : "安装"
                        : "不适配"}
                    </PfButton>
                  )}
                  {canPreview && (
                    <button
                      type="button"
                      disabled={paidBound && marketOwnedRefreshing}
                      onClick={() => paidBound ? void refreshMarketOwned() : setMarketOwnedAsk(true)}
                      className="mx-auto flex min-h-11 items-center px-3 pf-fs-13 text-[var(--pf-i-60)] disabled:opacity-60"
                    >
                      {paidBound ? marketOwnedRefreshing ? "刷新中" : "同步" : "已购"}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {currentStep === "market_detail" && !marketDetail && (
            <div className="flex-1 flex flex-col items-center justify-center px-6">
              <p className="pf-fs-16 font-medium text-[var(--pf-muted)]">这个内容已经不在集市里了</p>
              <button aria-label="返回集市"
                type="button"
                onClick={() => resetStackTo("main/market")}
                className="mt-4 h-[44px] px-5 rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 pf-press cursor-pointer"
              >
                返回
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
                <BoundedScroll data-rb-always="1" className="flex-1 pf-gutter subpage-top">
                  <div className="min-h-full flex flex-col justify-center py-4">
                    {/* 大卡：文件信息（主视觉）。表盘名做标题放最顶上 */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <p className="pf-title [overflow-wrap:anywhere]">{p.name}</p>
                      <div className="flex items-center gap-2 mt-2 pf-note">
                        <TypeIcon className="size-5 text-[var(--pf-primary)]" weight="duotone" />
                        <span>{kindLabel}</span>
                        <span>{formatBytes(p.size)}</span>
                      </div>

                      {isWatchface && (
                        <div className="mt-4 pt-4 border-t border-[var(--pf-bd-5)]">
                          <div className="flex items-center justify-between gap-3">
                            <span className="pf-fs-13 font-normal text-[var(--pf-muted)]">表盘 ID</span>
                            <span className="pf-fs-13 font-mono font-medium tracking-wider text-[var(--pf-i-80)] min-w-0 break-all">
                              {p.originalId || "读不出来"}
                            </span>
                          </div>
                          {/* 原 ID 已存在：直接装会替换手环上那张（这正是要复写 ID 的场景） */}
                          {originalTaken && !rewriteIdOn && (
                            <div className="flex items-start gap-2 rounded-xl bg-[var(--pf-warn-weak)] px-3 py-2.5 mt-3">
                              <Info className="w-4 h-4 text-[var(--pf-warn-ink)] shrink-0 mt-[1px]" weight="fill" />
                              <p className="pf-fs-14 text-[var(--pf-warn-ink)] leading-relaxed">
                                安装会替换设备上已有的同 ID 表盘。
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
                              <span className="shrink-0 pf-note">包名</span>
                              <span className="pf-fs-13 font-mono font-medium text-[var(--pf-i-80)] min-w-0 break-all">
                                {p.appPackage}
                              </span>
                            </div>
                          )}
                          {p.appVersion && (
                            <div className="flex items-center justify-between gap-3">
                              <span className="shrink-0 pf-note">版本</span>
                              <span className="pf-fs-13 font-medium text-[var(--pf-i-80)] [overflow-wrap:anywhere]">
                                {p.appVersion}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {p.kind === "unknown" && (
                        <div className="flex items-start gap-2 rounded-xl bg-[var(--pf-warn-weak)] px-3 py-2.5 mt-4">
                          <Info className="w-4 h-4 text-[var(--pf-warn-ink)] shrink-0 mt-[1px]" weight="fill" />
                          <p className="pf-fs-14 text-[var(--pf-warn-ink)] leading-relaxed">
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
                            <p className="pf-fs-16 font-semibold">保留原表盘</p>
                            <p className="pf-note mt-1">用新 ID 另装一份</p>
                          </div>
                          <PfSwitch label="保留原表盘" checked={rewriteIdOn && !!p.originalId}
                            disabled={!p.originalId} onChange={setRewriteIdOn} />
                        </div>

                        {!p.originalId ? (
                          <p className="pf-fs-12 font-normal text-[var(--pf-muted)] mt-2">
                            未读到表盘 ID，无法另装
                          </p>
                        ) : rewriteIdOn && (
                          <details ref={node => { if (node && (idInvalid || idTaken)) node.open = true; }} className="mt-3 border-t border-[var(--pf-bd-5)]">
                            <summary className="cursor-pointer pf-note py-3">高级设置</summary>
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                aria-label="新表盘 ID" aria-invalid={idInvalid || idTaken} aria-describedby="rewrite-status"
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
                                className="h-11 px-3 rounded-xl bg-[var(--pf-primary-10)] hover:bg-[var(--pf-primary-15)] pf-press text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <ArrowsClockwise className="w-3.5 h-3.5" />
                                随机
                              </button>
                            </div>
                            <p
                              id="rewrite-status" role="status" className={`pf-fs-13 font-normal mt-2 ${
                                idInvalid || idTaken ? "text-[var(--pf-danger)]" : "text-[var(--pf-muted)]"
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
                          </details>
                        )}
                      </div>
                    )}
                  </div>
                </BoundedScroll>

                {/* 底部主按钮：确认后才真正开始推送 */}
                <div
                  data-pf-bottombar
                  className="shrink-0 pf-gutter safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col pt-3 z-30"
                >
                  <p className="text-center pf-meta mb-2.5 truncate">
                    将推送到 {connected.current.name || "手环"}
                  </p>
                  <PfButton aria-label="开始安装" fullWidth size="lg" onClick={confirmLocalInstall} disabled={!canInstall}>安装</PfButton>
                </div>
              </div>
            );
          })()}


    </>
  );
}
