import React from "react";
import DialPreviewFrame from "../DialPreviewFrame";
import { frameSizeFor, defaultGenParams } from "../tauri";
import { GenCustomColorPanel, GenSlider } from "../Slider";
import { FlipToggleRow, PfButton } from "../components";
import { CircleNotch, CaretLeft, Plus, ArrowClockwise, ArrowCounterClockwise, MagnifyingGlassPlus, SunDim, Drop, LockSimple, CopySimple } from "@phosphor-icons/react";
import { TOPBAR_H } from "../app/constants";
import { genSlotLabel } from "../app/helpers";
import { GenSwatchGrid } from "../components/AppSubComponents";
import { useAppCtx } from "../app/AppContext";

export function WallpaperGenPage() {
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
    genSessionMade,
    genDirty,
    saveGenWallpapers,
  } = useAppCtx();

  return (
    <>
          {/* 7.6 壁纸制作页（照片表盘专用；方案来自服务端 → 模板/控件都不写死）。
              浅色，与外面一致；预览用画布直接画（拖动/滑杆要跟手），成品走 Rust。 */}
          {currentStep === "photo_generator" && genPlan?.config && (() => {
            const cfg = genPlan.config!;
            const genScreen: [number, number] = [
              cfg.canvas.w || canvasScreen.width,
              cfg.canvas.h || canvasScreen.height
            ];
            const genPreviewFrame = frameSizeFor(
              {
                width: genScreen[0],
                height: genScreen[1],
                radius: Math.round(Math.min(genScreen[0], genScreen[1]) * 0.13),
                shape: "square"
              },
              156,
              206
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
            const canDragPreview = !!activeLayer.full && !activeParams.fill;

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
              setGenParam(targetIdx, { fill: undefined });
              setGenActive(targetIdx);
            };

            /** 一层照片的分区：来源切换 + 照片/纯色内容 */
            const renderPhotoSection = (photo: typeof photos[number], i: number) => {
              const ctl = photo.controls;
              const p = { ...defaultGenParams(photo), ...(genEffParams[i] || {}) };
              const layer = genLayers[i] || { prev: "", full: "" };
              const isSolid = !!p.fill;
              const fillColor = p.fill || "";
              // 方案给这个配色锁了这一层：整块只读，不给来源切换/上传/滑杆
              const lockFill = genLockFills[photo.id];
              // 背景层可以复制相框内那张照片（纯色层不显示同步入口）
              const canSyncFrame =
                photo.base === "canvas" && frameLayerIdx >= 0 && frameLayerIdx !== i;
              if (lockFill) {
                return (
                  <section
                    key={photo.id}
                    id={`gen-sec-${i}`}
                    className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3"
                  >
                    <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                      {genSlotLabel(photo, photos.length)}
                    </h3>
                    <div className="flex items-center gap-3">
                      <div
                        className="w-14 h-14 rounded-xl shrink-0"
                        style={{ background: lockFill, boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.08)" }}
                      />
                      <p className="flex-1 min-w-0 pf-fs-13 font-mono text-[var(--pf-i-55)]">{lockFill}</p>
                      <LockSimple weight="bold" className="w-4 h-4 text-[var(--pf-i-25)] shrink-0" />
                    </div>
                  </section>
                );
              }
              /**
               * 注意：**不在 section 上挂 onPointerDown 去 setGenActive**。
               * 那样手指一按下就触发一次重渲染，WebView 会把滚动手势打断 → 整个列表卡住不动
               * （用户 2026-11-07 报的 bug）。改成「只有真正操作这一层的控件时才切 active」。
               */
              const patch = (q: Parameters<typeof setGenParam>[1]) => {
                setGenActive(i);
                setGenParam(i, q);
              };
              return (
                <section
                  key={photo.id}
                  id={`gen-sec-${i}`}
                  className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                      {genSlotLabel(photo, photos.length)}
                    </h3>
                    {(isSolid || layer.full) && (
                      <span className="pf-fs-12 font-medium text-[var(--pf-i-35)]">
                        {isSolid ? "纯色" : "照片"}
                      </span>
                    )}
                  </div>

                  {/* 来源切换（两粒胶囊，整行等分） */}
                  <div className="flex rounded-full bg-[var(--pf-bg-5)] p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setGenActive(i);
                        setGenSolidMode(i, false);
                      }}
                      className={`flex-1 h-9 rounded-full pf-fs-13 transition-all cursor-pointer ${
                        !isSolid
                          ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-[0_1px_3px_rgba(0,0,0,0.08)] font-semibold"
                          : "text-[var(--pf-i-50)] font-medium"
                      }`}
                    >
                      照片
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setGenActive(i);
                        setGenSolidMode(i, true);
                      }}
                      className={`flex-1 h-9 rounded-full pf-fs-13 transition-all cursor-pointer ${
                        isSolid
                          ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-[0_1px_3px_rgba(0,0,0,0.08)] font-semibold"
                          : "text-[var(--pf-i-50)] font-medium"
                      }`}
                    >
                      纯色
                    </button>
                  </div>

                  {!isSolid ? (
                    layer.full ? (
                      <>
                        {/* 缩略图与按钮同高（都是 56px），不再一大一小 */}
                        <div className="flex items-stretch gap-3">
                          <img
                            src={layer.prev}
                            alt=""
                            className="w-14 h-14 rounded-xl object-cover bg-[var(--pf-bg-5)] shrink-0"
                          />
                          {canSyncFrame ? (
                            <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
                              <PfButton
                                type="button"
                                onClick={() => syncFramePhotoToLayer(i)}
                                size="lg"
                                variant="primary-soft"
                              >
                                同步相框图
                              </PfButton>
                              <PfButton
                                type="button"
                                onClick={() => pickGenPhoto(i)}
                                size="lg"
                                variant="secondary"
                              >
                                更换照片
                              </PfButton>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => pickGenPhoto(i)}
                              className="flex-1 h-14 rounded-xl bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] active:scale-[0.99] transition-all pf-fs-13 font-medium text-[var(--pf-i-70)] cursor-pointer"
                            >
                              更换照片
                            </button>
                          )}
                        </div>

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

                        {/* 整行长条按钮，不再是一小段文字 */}
                        <button
                          type="button"
                          onClick={() => resetGenLayer(i)}
                          className="w-full h-11 rounded-xl bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] active:scale-[0.99] transition-all pf-fs-13 font-medium text-[var(--pf-i-55)] cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <ArrowCounterClockwise className="w-4 h-4" />
                          恢复默认
                        </button>
                      </>
                    ) : canSyncFrame ? (
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => syncFramePhotoToLayer(i)}
                          className={`h-24 rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer ${
                            frameLayerReady
                              ? "border border-[var(--pf-primary-25)] bg-[var(--pf-primary-10)] text-[var(--pf-primary)] active:scale-[0.99]"
                              : "border border-[var(--pf-bd-10)] bg-[var(--pf-bg-3)] text-[var(--pf-i-30)]"
                          }`}
                        >
                          <CopySimple className="w-6 h-6" />
                          <span className="pf-fs-13 font-medium">同步相框图</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => pickGenPhoto(i)}
                          className="h-24 rounded-2xl border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-bg-2)] flex flex-col items-center justify-center gap-1.5 text-[var(--pf-i-45)] active:scale-[0.99] transition-transform cursor-pointer"
                        >
                          <Plus className="w-6 h-6" />
                          <span className="pf-fs-13 font-medium">选择照片</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => pickGenPhoto(i)}
                        className="w-full h-24 rounded-2xl border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-bg-2)] flex flex-col items-center justify-center gap-1.5 text-[var(--pf-i-45)] active:scale-[0.99] transition-transform cursor-pointer"
                      >
                        <Plus className="w-6 h-6" />
                        <span className="pf-fs-13 font-medium">选择照片</span>
                      </button>
                    )
                  ) : (
                    /* 纯色：直接给自定义色板（色相 + 深浅两根滑杆）。
                       预设色板整块去掉——用户 2026-11-07 明确说那一排圆点不要了。 */
                    <div className="rounded-2xl bg-[var(--pf-bg-3)] p-3">
                      <GenCustomColorPanel
                        value={fillColor || "#FFFFFF"}
                        onChange={hex => {
                          setGenActive(i);
                          setGenFillColor(i, hex);
                        }}
                      />
                    </div>
                  )}
                </section>
              );
            };

            return (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] select-none relative">
                {/* 顶部：渐进模糊悬浮层（返回问是否保存 / 标题 / 保存），内容从模糊底下滑过 */}
                <div
                  className="absolute top-0 left-0 right-0 z-40 pointer-events-none"
                  style={{ height: TOPBAR_H }}
                >
                  <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
                    <span className="pf-frost pf-frost-1" />
                    <span className="pf-frost pf-frost-2" />
                  </div>
                  <div
                    className="relative z-40 h-full px-4"
                    style={{ paddingTop: "var(--pf-status-bar-h, 38px)" }}
                  >
                    <div className="relative flex h-11 items-center justify-between">
                      <button
                        type="button"
                        aria-label="返回"
                        onClick={() => {
                          if (genDirty) {
                            genPoppedHistoryRef.current = false;
                            setGenExitAsk(true);
                          } else goBackOr("main/manage");
                        }}
                        className="pointer-events-auto w-11 h-11 -ml-2.5 rounded-full flex items-center justify-center text-[var(--pf-i-80)] hover:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer"
                      >
                        <CaretLeft className="w-6 h-6 stroke-[2]" />
                      </button>
                      <span className="pointer-events-none absolute inset-x-16 text-center pf-fs-17 font-semibold tracking-tight leading-none truncate text-[var(--pf-ink)]">
                        制作壁纸
                      </span>
                      <button
                        type="button"
                        onClick={() => void saveGenWallpapers()}
                        disabled={genRendering}
                        className={`pointer-events-auto h-9 px-4 rounded-full active:scale-95 transition-all pf-fs-13 cursor-pointer flex items-center justify-center gap-1.5 ${
                          genSessionMade > 0
                            ? "bg-[var(--pf-primary-solid)] text-white hover:opacity-90 disabled:opacity-50 font-semibold"
                            : "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] hover:bg-[var(--pf-primary-15)] disabled:text-[var(--pf-primary-50)] font-medium"
                        }`}
                      >
                        {genRendering && genSaving ? <CircleNotch className="w-4 h-4 animate-spin" /> : null}
                        保存
                      </button>
                    </div>
                  </div>
                </div>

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
                  </DialPreviewFrame>
                  {missingAssets && (
                    <div className="absolute top-1 left-6 right-6 text-center pointer-events-none">
                      <p className="pf-fs-12 font-medium text-[var(--pf-amber)]">
                        相框素材没下齐，请连网重开一次这一页
                      </p>
                    </div>
                  )}
                </div>

                {photos.length > 1 && (
                  <div className="mt-1.5 mb-0.5 flex items-center justify-center shrink-0 z-10 relative bg-[var(--pf-page)]">
                    <div className="inline-flex rounded-full bg-[var(--pf-bg-5)] p-0.5">
                      {orderedPhotoIndices.map(idx => {
                        const ph = photos[idx];
                        const p = { ...defaultGenParams(ph), ...(genEffParams[idx] || {}) };
                        const disabled =
                          !!genLockFills[ph.id] || !!p.fill || !genLayers[idx]?.full;
                        return (
                          <button
                            key={ph.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => setGenActive(idx)}
                            className={`h-6 px-3 rounded-full pf-fs-11 transition-all ${
                              disabled
                                ? "text-[var(--pf-i-25)] font-medium"
                                : genActive === idx
                                  ? "bg-[var(--pf-card)] text-[var(--pf-ink)] shadow-sm cursor-pointer font-semibold"
                                  : "text-[var(--pf-i-50)] cursor-pointer font-medium"
                            }`}
                          >
                            {genSlotLabel(ph, photos.length)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {genSessionMade > 0 && wallpapers.length > 0 && (
                  <div className="shrink-0 flex items-center justify-center gap-2 overflow-x-auto no-scrollbar px-4 pt-1 pb-2 max-w-full">
                    {wallpapers.slice(0, genSessionMade).map((url, i) => (
                      <DialPreviewFrame
                        key={`${i}-${url.slice(-32)}`}
                        screen={genScreen}
                        width={genThumbFrame.w}
                        height={genThumbFrame.h}
                        className="card-in shrink-0"
                        innerClassName="bg-black"
                      >
                        <img src={url} alt="" className="w-full h-full object-cover" />
                        {genOverlayUrl && (
                          <img
                            src={genOverlayUrl}
                            alt=""
                            draggable={false}
                            className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none"
                          />
                        )}
                      </DialPreviewFrame>
                    ))}
                  </div>
                )}

                {/* 编辑区：固定占据下半屏，内部可滚 */}
                <div className="flex-1 min-h-0 overflow-hidden relative">
                  <div
                    data-rb="y"
                    data-rb-always="1"
                    style={{ touchAction: "pan-y" }}
                    className="h-full overflow-y-auto no-scrollbar px-3.5 pt-1 pb-4 flex flex-col gap-3"
                  >
                  {orderedPhotoIndices.map(i => renderPhotoSection(photos[i], i))}

                  {/* 相框颜色：直接铺在列表底部，不再需要点开浮层 */}
                  {colors.length > 1 && (
                    <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">相框颜色</h3>
                        <span className="pf-fs-12 font-normal text-[var(--pf-i-35)]">
                          {colors.find(c => c.i === (genColor ?? colors[0]?.i))?.name || ""}
                        </span>
                      </div>
                      <GenSwatchGrid
                        items={colors.map(col => ({
                          key: String(col.i),
                          color: col.swatch || "#888",
                          name: col.name,
                          on: (genColor ?? colors[0]?.i) === col.i
                        }))}
                        onPick={key => setGenColor(Number(key))}
                      />
                    </section>
                  )}
                </div>
                </div>

                {/* 底部固定：只留生成按钮 */}
                <div
                  data-pf-bottombar
                  className="px-4 pt-2 safe-bottom-panel bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col gap-2 shrink-0 z-30"
                >
                  {missingAssets ? (
                    <button
                      type="button"
                      disabled
                      className="w-full h-[52px] rounded-full bg-[var(--pf-bg-10)] text-[var(--pf-i-35)] font-medium pf-fs-17 flex items-center justify-center"
                    >
                      相框素材没下齐
                    </button>
                  ) : allReady ? (
                    <button
                      type="button"
                      onClick={handleGenerateWallpaper}
                      disabled={genRendering}
                      className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-35)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      {genRendering ? (
                        <>
                          <CircleNotch className="w-5 h-5 animate-spin" />
                          <span>正在合成…</span>
                        </>
                      ) : (
                        <span>生成壁纸</span>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (nextEmpty < 0) return;
                        setGenActive(nextEmpty);
                        // 滚到缺的那一层，不然点了没反应（内容区是滚动的）
                        document
                          .getElementById(`gen-sec-${nextEmpty}`)
                          ?.scrollIntoView({ behavior: "smooth", block: "center" });
                      }}
                      className="w-full h-[52px] rounded-full bg-[var(--pf-bg-10)] text-[var(--pf-i-45)] font-medium pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center"
                    >
                      {nextEmpty >= 0
                        ? `选择${genSlotLabel(photos[nextEmpty], photos.length)}`
                        : "选择照片"}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}


    </>
  );
}
