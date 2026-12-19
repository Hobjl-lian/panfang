import { motionList } from "../hooks/listMotion"
import { scrollBehavior } from "../hooks/usePageMotion";
import { usePreviewHeight } from "../components/PageElements";
import React from "react";
import DialPreviewFrame from "../DialPreviewFrame";
import { frameSizeFor, defaultGenParams } from "../tauri";
import { GenSlider } from "../Slider";
import { EditorResetButton, FlipToggleRow, FrameTemplateCard, LayerSourceCard, PfButton, PfPillButton, TopBar } from "../components";
import { SheetLayer } from "../components/ModalSheet";
import { CircleNotch, Plus, ArrowClockwise, MagnifyingGlassPlus, SunDim, Drop, CopySimple, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { genSlotLabel } from "../app/helpers";
import { quickAppStageLabel } from "../app/quickAppCompanions";
import { useAppCtx } from "../app/AppContext";

/** 成品按生成序号交替放在两侧，保留原始保存顺序。 */
function WallpaperGallery({ layers, wallpapers, count, screen, overlay, width, height }: {
  layers?: React.ReactNode;
  wallpapers: string[];
  count: number;
  screen: [number, number];
  overlay?: string | null;
  width: number;
  height: number;
}) {
  const strip = React.useRef<HTMLDivElement>(null);
  const latest = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const row = strip.current;
    const tile = latest.current;
    if (!row || !tile) return;
    const center = () => {
      row.scrollLeft = tile.offsetLeft + (tile.offsetWidth - row.clientWidth) / 2;
    };
    center();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(center);
    observer.observe(row);
    return () => observer.disconnect();
  }, [count, width]);

  const order = Array.from({ length: count }, (_, i) => i + 1);
  const left = order.filter(n => n % 2 === 1);
  const right = order.filter(n => n % 2 === 0).reverse();
  return (
    <div
      role="group"
      aria-label={`已生成 ${count} 张壁纸`}
      data-no-rb="1"
      ref={strip}
      className="relative shrink-0 overflow-x-auto no-scrollbar pb-2 pt-1"
    >
      <div data-wallpapers="" ref={motionList} className="flex w-max min-w-full items-center justify-center gap-2 px-4">
        {[...left, ...right].map(n => (
          <div key={n} ref={n === count ? latest : undefined} className="pf-wallpaper-in">
            <DialPreviewFrame screen={screen} width={width} height={height} innerClassName="bg-black">
              <img src={wallpapers[count - n]} alt={`第 ${n} 张壁纸`} draggable={false} className="w-full h-full object-cover" />
              {overlay && <img src={overlay} alt="" draggable={false} className="absolute inset-0 w-full h-full object-fill pointer-events-none" />}
              {layers}
            </DialPreviewFrame>
          </div>
        ))}
      </div>
    </div>
  );
}

type TrialTools = {
  layers: React.ReactNode;
  thumbnails: React.ReactNode;
  pill: React.ReactNode;
  gallery: React.ReactNode;
  frameColors?: { i: number; name: string; swatch?: string }[];
  backgroundPresets?: readonly string[];
  editing: boolean;
  panel: React.ReactNode;
}
export function WallpaperGenPage({ trial = false, tools }: { trial?: boolean; tools?: TrialTools }) {
  const {
    currentStep,
    goBackOr,
    wallpapers,
    genPlan,
    genLayers,
    setGenLayers,
    genActive,
    setGenActive,
    genColor,
    setGenColor,
    genLockFills,
    genEffParams,
    genSolidModes,
    genRendering,
    genSaving,
    genCanvasRef,
    genOverlayUrl,
    genLiveDrag,
    setGenExitAsk,
    genDrag,
    canvasScreen,
    showToast,
    genPoppedHistoryRef,
    pickGenPhoto,
    setGenParam,
    resetGenLayer,
    setGenSolidMode,
    setGenFillColor,
    genDragStart,
    genDragDelta,
    genDragCommit,
    handleGenerateWallpaper,
    quickAppGenTarget,
    quickAppResetting,
    quickAppSendState,
    handleSendQuickAppWallpaper,
    handleCancelQuickAppWallpaper,
    handleResetQuickAppWallpaper,
    closeQuickAppSendSheet,
    genSessionMade,
    genDirty,
    saveGenWallpapers,
  } = useAppCtx();

  const previewHeight = usePreviewHeight(206, genSessionMade ? 494 : 430);
  const focusLayer = (index: number) => {
    setGenActive(index);
    const section = document.getElementById(`gen-sec-${index}`);
    section?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    section?.focus({ preventScroll: true });
  };
  return (
    <>
          {/* 7.6 壁纸制作页（照片表盘专用；方案来自服务端 → 模板/控件都不写死）。
              浅色，与外面一致；预览用画布直接画（拖动/滑杆要跟手），成品走 Rust。 */}
          {currentStep === "photo_generator" && genPlan?.config && (() => {
            const isQuickAppMode = !!quickAppGenTarget;
            const cfg = genPlan.config!;
            const genScreen: [number, number] = [
              cfg.canvas.w || canvasScreen.width,
              cfg.canvas.h || canvasScreen.height
            ];
            const previewRadius = isQuickAppMode
              ? quickAppGenTarget.screen.radius
              : Math.round(Math.min(genScreen[0], genScreen[1]) * 0.13);
            const genPreviewFrame = frameSizeFor(
              {
                width: genScreen[0],
                height: genScreen[1],
                radius: previewRadius,
                shape: "square"
              },
              156,
              previewHeight
            );
            const genThumbFrame = frameSizeFor(
              {
                width: genScreen[0],
                height: genScreen[1],
                radius: Math.round(Math.min(genScreen[0], genScreen[1]) * 0.13),
                shape: "square"
              },
              34,
              52
            );
            const photos = cfg.photos;
            const colors = cfg.frame?.colors || [];
            const missingAssets = (genPlan.missing || []).length > 0;
            const allReady = photos.every(
              (_, i) => !!genEffParams[i]?.fill || !!genLayers[i]?.full
            );
            const hasFrameLayer = photos.some(ph => ph.base === "frame");
            const orderedPhotoIndices =
              hasFrameLayer && photos.length > 1
                ? [
                    ...photos.map((_, i) => i).filter(i => photos[i].base === "frame"),
                    ...photos.map((_, i) => i).filter(i => photos[i].base !== "frame")
                  ]
                : photos.map((_, i) => i);
            const nextEmpty =
              orderedPhotoIndices.find(
                i => !genEffParams[i]?.fill && !genLayers[i]?.full
              ) ?? -1;
            const frameLayerIdx = photos.findIndex(
              ph => ph.base === "frame" && !genLockFills[ph.id]
            );
            const frameLayerReady =
              frameLayerIdx >= 0 &&
              !!genLayers[frameLayerIdx]?.full &&
              !genEffParams[frameLayerIdx]?.fill;
            const activeIdx = Math.min(genActive, photos.length - 1);
            const activePhoto = photos[activeIdx];
            const activeParams = {
              ...defaultGenParams(activePhoto),
              ...(genEffParams[activeIdx] || {})
            };
            const activeLayer = genLayers[activeIdx] || { prev: "", full: "" };
            const canDragPreview = !tools?.editing && !!activeLayer.full && !activeParams.fill;

            /** 把相框内那张照片复制到背景层（保留各自的参数，纯色填充会被清掉） */
            const syncFramePhotoToLayer = (targetIdx: number) => {
              if (
                frameLayerIdx < 0 ||
                !genLayers[frameLayerIdx]?.full ||
                genEffParams[frameLayerIdx]?.fill
              ) {
                showToast("请先选择相框内照片", "error");
                return;
              }
              const src = genLayers[frameLayerIdx];
              setGenLayers(prev => {
                const next = [...prev];
                next[targetIdx] = { prev: src.prev, full: src.full };
                return next;
              });
              setGenSolidMode(targetIdx, false);
              setGenActive(targetIdx);
            };

            /** 一层照片的分区：来源切换 + 照片/纯色内容 */
            const renderPhotoSection = (photo: typeof photos[number], i: number) => {
              const ctl = photo.controls;
              const p = { ...defaultGenParams(photo), ...(genEffParams[i] || {}) };
              const layer = genLayers[i] || { prev: "", full: "" };
              const isSolid = !!p.fill || !!genSolidModes[i];
              const lockFill = genLockFills[photo.id];
              const canSyncFrame = photo.base === "canvas" && frameLayerIdx >= 0 && frameLayerIdx !== i;
              const card = {
                title: genSlotLabel(photo, photos.length),
                tabIndex: -1,
                id: `gen-sec-${i}`,
                className: "focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[var(--pf-primary-25)]",
              };
              if (lockFill) return <LayerSourceCard key={photo.id} {...card} lockedFill={lockFill} />;

              // 只在操作控件时激活图层，避免按下卡片时重渲染打断滚动手势。
              const patch = (q: Parameters<typeof setGenParam>[1]) => {
                setGenActive(i);
                setGenParam(i, q);
              };
              return (
                <LayerSourceCard
                  key={photo.id}
                  {...card}
                  status={p.fill ? "纯色" : layer.full ? "照片" : "未选"}
                  statusTone={!p.fill && !layer.full ? "warn" : undefined}
                  media={{
                    hasMedia: !!layer.full,
                    emptyLabel: "选图",
                    replaceLabel: "更换照片",
                    previewUrl: layer.prev,
                    onPick: () => pickGenPhoto(i),
                    quickAction: canSyncFrame ? {
                      label: "同步",
                      ariaLabel: "同步相框照片",
                      icon: <CopySimple className="size-5" />,
                      disabled: !frameLayerReady,
                      onClick: () => syncFramePhotoToLayer(i),
                    } : undefined,
                  }}
                  solid={{
                    source: isSolid ? "solid" : "photo",
                    onSourceChange: source => {
                      setGenActive(i);
                      setGenSolidMode(i, source === "solid");
                    },
                    fillColor: p.fill || "",
                    presets: photo.base === "canvas" && photo.id === "bg" ? tools?.backgroundPresets : undefined,
                    onChange: hex => {
                      setGenActive(i);
                      setGenFillColor(i, hex);
                    },
                  }}
                  photoControls={
                    <>
                      {ctl.scale.adjustable && (
                        <GenSlider
                          icon={<MagnifyingGlassPlus className="w-4 h-4" />}
                          label="缩放"
                          value={p.scale ?? 1}
                          ctl={ctl.scale}
                          text={`${(p.scale ?? 1).toFixed(2)}x`}
                          onChange={v => patch({ scale: v })}
                        />
                      )}
                      {ctl.rotation.adjustable && (
                        <GenSlider
                          icon={<ArrowClockwise className="w-4 h-4" />}
                          label="旋转"
                          value={p.rotation ?? 0}
                          ctl={ctl.rotation}
                          text={`${(p.rotation ?? 0) > 0 ? "+" : ""}${Math.round(p.rotation ?? 0)}°`}
                          onChange={v => patch({ rotation: v })}
                        />
                      )}
                      {ctl.darken.adjustable && (
                        <GenSlider
                          icon={<SunDim className="w-4 h-4" />}
                          label="压暗"
                          value={p.darken ?? 0}
                          ctl={ctl.darken}
                          text={`${Math.round((p.darken ?? 0) * 100)}%`}
                          onChange={v => patch({ darken: v })}
                        />
                      )}
                      {ctl.blur.adjustable && (
                        <GenSlider
                          icon={<Drop className="w-4 h-4" />}
                          label="模糊"
                          value={p.blur ?? 0}
                          ctl={ctl.blur}
                          text={`${Math.round(p.blur ?? 0)}`}
                          onChange={v => patch({ blur: v })}
                        />
                      )}

                      {(ctl.flipX.adjustable || ctl.flipY.adjustable) && (
                        <FlipToggleRow
                          flipX={!!p.flipX}
                          flipY={!!p.flipY}
                          onToggleX={() => patch({ flipX: !p.flipX })}
                          onToggleY={() => patch({ flipY: !p.flipY })}
                          showX={ctl.flipX.adjustable}
                          showY={ctl.flipY.adjustable}
                        />
                      )}

                      <EditorResetButton onClick={() => resetGenLayer(i)} />
                    </>
                  }
                />
              );
            };

            if (trial && !genSessionMade && !genLayers.some(layer => layer?.full)) {
              return (
                <div className="flex-1 min-h-0 flex flex-col relative bg-[var(--pf-page)] px-4 safe-bottom-panel">
                  <TopBar title="制作壁纸" onBack={() => goBackOr("main/manage")} />
                  <div className="flex-1 min-h-0 subpage-top flex items-center justify-center">
                    <button type="button" aria-label="选择照片" disabled={nextEmpty < 0 || missingAssets}
                      onClick={() => pickGenPhoto(nextEmpty)}
                      className="pf-press cursor-pointer">
                      <DialPreviewFrame screen={genScreen} width={genPreviewFrame.w} height={genPreviewFrame.h} innerClassName="bg-[#30343e]">
                        <span className="flex flex-col items-center justify-center gap-2 h-full text-white/90 pf-fs-14 font-medium">
                          <Plus className="size-7" />选照片
                        </span>
                      </DialPreviewFrame>
                    </button>
                  </div>
                  {missingAssets && <p role="alert" className="pf-note text-center">相框素材不完整，请联网后重新打开</p>}
                  <div className="shrink-0 pb-6">{tools?.gallery}</div>
                </div>
              );
            }
            return (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative">
                <TopBar
                  title={isQuickAppMode ? "更换壁纸" : "制作壁纸"}
                  onBack={() => {
                    if (genRendering || quickAppSendState.sending) return;
                    if (!trial && !isQuickAppMode && genDirty) {
                      genPoppedHistoryRef.current = false;
                      setGenExitAsk(true);
                    } else goBackOr("main/manage");
                  }}
                  right={
                    isQuickAppMode ? (
                      quickAppGenTarget.supportsReset ? (
                        <PfPillButton
                          variant="secondary"
                          aria-label="恢复手表默认壁纸"
                          disabled={genRendering || quickAppSendState.sending || quickAppResetting}
                          onClick={() => void handleResetQuickAppWallpaper()}
                        >
                          {quickAppResetting ? <CircleNotch className="animate-spin" /> : <span>恢复默认</span>}
                        </PfPillButton>
                      ) : undefined
                    ) : (
                      tools?.editing ? undefined : <PfPillButton
                        aria-label={trial ? "生成作品" : "保存并返回"}
                        disabled={genRendering || !genDirty || missingAssets}
                        onClick={() => void saveGenWallpapers()}
                      >
                        {genRendering && genSaving ? <CircleNotch className="animate-spin" /> : (
                          <span>{trial ? "生成作品" : "保存"}</span>
                        )}
                      </PfPillButton>
                    )
                  }
                />

                {/* 预览：自然高度，真机玻璃屏框；选中某层照片后可拖动平移 */}
                <div
                  data-no-rb="1"
                  className={`shrink-0 relative flex flex-col items-center justify-center touch-none px-6 subpage-top pb-3 bg-[var(--pf-page)] z-10 ${
                    canDragPreview ? "cursor-grab active:cursor-grabbing" : ""
                  }`}
                  onMouseDown={e => {
                    if (!canDragPreview) return;
                    genDrag.current.active = true;
                    genDragStart.current = {
                      x: e.clientX,
                      y: e.clientY,
                      dx: activeParams.dx || 0,
                      dy: activeParams.dy || 0
                    };
                    genLiveDrag.current = {
                      layer: activeIdx,
                      dx: activeParams.dx || 0,
                      dy: activeParams.dy || 0
                    };
                  }}
                  onMouseMove={e => {
                    if (genDrag.current.active) genDragDelta(e.clientX, e.clientY);
                  }}
                  onMouseUp={() => {
                    genDrag.current.active = false;
                    genDragCommit();
                  }}
                  onMouseLeave={() => {
                    genDrag.current.active = false;
                    genDragCommit();
                  }}
                  onTouchStart={e => {
                    if (!canDragPreview) return;
                    genDrag.current.active = true;
                    genDragStart.current = {
                      x: e.touches[0].clientX,
                      y: e.touches[0].clientY,
                      dx: activeParams.dx || 0,
                      dy: activeParams.dy || 0
                    };
                    genLiveDrag.current = {
                      layer: activeIdx,
                      dx: activeParams.dx || 0,
                      dy: activeParams.dy || 0
                    };
                  }}
                  onTouchMove={e => {
                    if (genDrag.current.active) genDragDelta(e.touches[0].clientX, e.touches[0].clientY);
                  }}
                  onTouchEnd={() => {
                    genDrag.current.active = false;
                    genDragCommit();
                  }}
                  // 手势被系统/浏览器抢走（切后台、列表接管）时也要收尾：
                  // 否则 genLiveDrag 会一直留着，之后每次重画都套着上一次的位移。
                  onTouchCancel={() => {
                    genDrag.current.active = false;
                    genDragCommit();
                  }}
                >
                  <DialPreviewFrame
                    screen={genScreen}
                    width={genPreviewFrame.w}
                    height={genPreviewFrame.h}
                    innerClassName="bg-black"
                  >
                    <canvas
                      ref={genCanvasRef}
                      className="w-full h-full block pointer-events-none select-none object-fill"
                    />
                    {genOverlayUrl && (
                      <img
                        src={genOverlayUrl}
                        alt=""
                        draggable={false}
                        className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                      />
                    )}
                    {tools?.layers}
                  </DialPreviewFrame>
                </div>

                {!tools?.editing && (tools?.pill || photos.length > 1) && <div className="flex items-center justify-center gap-2 shrink-0 mb-2">
                {!tools?.editing && photos.length > 1 && (
                  <div className="overflow-x-auto no-scrollbar z-10 relative bg-[var(--pf-page)]">
                    <div className="flex w-max mx-auto rounded-full bg-[var(--pf-bg-5)] p-0.5">
                      {orderedPhotoIndices.map(idx => {
                        const ph = photos[idx];
                        return (
                          <button
                            key={ph.id}
                            type="button"
                            aria-pressed={genActive === idx}
                            onClick={() => focusLayer(idx)}
                            className={`h-8 px-3 min-w-16 rounded-full pf-fs-13 whitespace-nowrap cursor-pointer ${genActive === idx
                              ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm font-semibold"
                              : "text-[var(--pf-muted)] font-medium"}`}
                          >
                            {genSlotLabel(ph, photos.length)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {tools?.pill}
                </div>}
                {!tools?.editing && !isQuickAppMode && genSessionMade > 0 && (
                  <WallpaperGallery layers={tools?.thumbnails} wallpapers={wallpapers} count={genSessionMade} screen={genScreen}
                    overlay={genOverlayUrl} width={genThumbFrame.w} height={genThumbFrame.h} />
                )}

                {/* 编辑区：固定占据下半屏，内部可滚 */}
                <div className="flex-1 min-h-0 overflow-hidden relative">
                  <div
                    data-rb="y"
                    data-rb-always="1"
                    className="h-full overflow-y-auto no-scrollbar px-3.5 pt-1 pb-4 flex flex-col gap-3 [&>section]:shrink-0"
                  >
                  {tools?.editing ? tools.panel : <>
                  {tools?.gallery}
                  <FrameTemplateCard colors={tools?.frameColors ?? colors} value={genColor} onPick={key => setGenColor(Number(key))} />
                  {orderedPhotoIndices.map(i => renderPhotoSection(photos[i], i))}
                  </>}

                </div>
                </div>

                {/* 底部固定：只留生成按钮 */}
                <div
                  data-pf-bottombar
                  className="px-4 pt-2 safe-bottom-panel bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col gap-2 shrink-0 z-30"
                >
                  {tools?.editing ? <p className="pf-note py-3 text-center">点选表盘上的组件，切换显示内容</p> : missingAssets ? (
                    <p role="alert" className="pf-note py-2 text-center">相框素材不完整，请联网后重新打开</p>
                  ) : allReady ? (
                    <PfButton
                      size="lg"
                      fullWidth
                      onClick={isQuickAppMode ? () => void handleSendQuickAppWallpaper() : handleGenerateWallpaper}
                      aria-label={!trial && !isQuickAppMode ? "生成作品" : undefined}
                      disabled={genRendering || quickAppSendState.sending}
                    >
                      {isQuickAppMode
                        ? quickAppSendState.sending
                          ? <><CircleNotch className="size-5 animate-spin" />发送中</>
                          : "发送到手表"
                        : genRendering
                          ? <><CircleNotch className="size-5 animate-spin" />合成中</>
                          : trial ? "加入画廊" : "生成作品"}
                    </PfButton>
                  ) : (
                    <PfButton size="lg" fullWidth
                      aria-label={photos.length > 1 && nextEmpty >= 0 ? `为${genSlotLabel(photos[nextEmpty], photos.length)}选图` : "选择照片"}
                      disabled={nextEmpty < 0 || genRendering}
                      onClick={() => {
                        if (nextEmpty < 0) return;
                        focusLayer(nextEmpty);
                        pickGenPhoto(nextEmpty);
                      }}>
                      选图
                    </PfButton>
                  )}
                </div>

                {isQuickAppMode && quickAppSendState.open && (
                  <SheetLayer
                    label="发送壁纸到手表"
                    className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-[2px] flex items-end justify-center p-4"
                    onClick={closeQuickAppSendSheet}
                  >
                    <div
                      onClick={e => e.stopPropagation()}
                      className="w-full max-w-md bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col gap-4 shadow-[0_16px_48px_rgba(0,0,0,0.18)] text-center"
                    >
                      <div className="flex flex-col items-center text-center gap-2">
                        {quickAppSendState.sending ? (
                          <CircleNotch className="size-8 text-[var(--pf-primary)] animate-spin shrink-0" />
                        ) : quickAppSendState.done ? (
                          <CheckCircle weight="fill" className="size-8 text-[var(--pf-ok)] shrink-0" />
                        ) : (
                          <WarningCircle weight="fill" className="size-8 text-[var(--pf-danger)] shrink-0" />
                        )}
                        <div className="min-w-0 w-full">
                          <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)]">
                            {quickAppSendState.done
                              ? "壁纸已更换"
                              : quickAppSendState.error
                                ? quickAppSendState.needManualOpen
                                  ? "请在手表打开快应用"
                                  : "发送未完成"
                                : "正在发送到手表"}
                          </h3>
                          <p className="pf-fs-13 text-[var(--pf-muted)] mt-1 break-words text-balance">
                            {quickAppSendState.error
                              ? quickAppSendState.error
                              : quickAppStageLabel(quickAppSendState.stage, quickAppSendState.percent)}
                          </p>
                        </div>
                      </div>

                      {quickAppSendState.sending && (
                        <div className="w-full h-2 rounded-full bg-[var(--pf-bg-5)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--pf-primary-solid)] transition-[width] duration-200"
                            style={{ width: `${Math.max(4, quickAppSendState.percent)}%` }}
                          />
                        </div>
                      )}

                      {quickAppSendState.sending ? (
                        <PfButton size="lg" variant="secondary" fullWidth onClick={handleCancelQuickAppWallpaper}>
                          取消发送
                        </PfButton>
                      ) : quickAppSendState.done ? (
                        <div className="grid grid-cols-2 gap-2.5">
                          <PfButton size="lg" variant="secondary" onClick={closeQuickAppSendSheet}>
                            继续换一张
                          </PfButton>
                          <PfButton
                            size="lg"
                            onClick={() => {
                              closeQuickAppSendSheet();
                              goBackOr("main/manage");
                            }}
                          >
                            完成返回
                          </PfButton>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2.5">
                          <PfButton size="lg" variant="secondary" onClick={closeQuickAppSendSheet}>
                            关闭
                          </PfButton>
                          <PfButton size="lg" onClick={() => void handleSendQuickAppWallpaper()}>
                            重试
                          </PfButton>
                        </div>
                      )}
                    </div>
                  </SheetLayer>
                )}
              </div>
            );
          })()}


    </>
  );
}
