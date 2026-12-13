import { usePreviewHeight } from "../components/PageElements";
import { PfButton } from "../components/Button";
import React, { useEffect, useMemo, useState } from "react";
import DialPreviewFrame, { previewCornerRadius } from "../DialPreviewFrame";
import { invoke, b64ToDataUrl, frameSizeFor } from "../tauri";
import { CaretRight, Check, CircleNotch, X, Flame, Heart, Footprints, Plus, VideoCamera, Stack, SlidersHorizontal } from "@phosphor-icons/react";
import { SubPageTopBar } from "../components/AppSubComponents";
import { SlotCanvasOverlay, type PreviewSlot } from "../components/SlotPreviewPicker";
import { useAppCtx } from "../app/AppContext";

type ParamTab = "style" | "color" | "components";

export function DialEditorPage() {
  const {
    currentStep,
    isDeviceConnected,
    dials,
    setVideoOpenId,
    setVideoOpenTemplateId,
    editingDial,
    pushRoute,
    openDeviceDrawer,
    goBackOr,
    connected,
    binSession,
    dialOptions,
    renderPreviewUrl,
    styleOptions,
    selectedStyle,
    setSelectedStyle,
    selectedColorName,
    setSelectedColorName,
    dialSessionState,
    wallpapers,
    currentWallpaperIndex,
    setCurrentWallpaperIndex,
    wallManaging,
    setWallManaging,
    wallRenderCache,
    dialDefaultPhoto,
    dialDefaultLoading,
    editParamsExpanded,
    setEditParamsExpanded,
    dialEditDirty,
    setDialEditDirty,
    setDialExitAsk,
    wallGridRef,
    isApplying,
    appliedSuccess,
    currentColorHex,
    mockTopContainer,
    mockBottomContainer,
    canvasScreen,
    editingVideoProject,
    editingDepthProject,
    editingDialFeature,
    openVideoFlow,
    openDepthFlow,
    deviceVendor,
    canvasFrame,
    wallIsCapsule,
    wallTileFrame,
    wallTileRadius,
    wallMockScale,
    canvasSpecMismatch,
    mockScale,
    canvasImgScale,
    showToast,
    themeIndexOf,
    visibleColors,
    visibleContainers,
    wallCacheKeyOf,
    dialPoppedHistoryRef,
    selectContainerAt,
    handleRemoveWallpaper,
    handleAddWallpaper,
    handleApplyDialConfig,
  } = useAppCtx();

  const adjustRef = React.useRef<HTMLButtonElement>(null);
  const doneRef = React.useRef<HTMLButtonElement>(null);
  const wasExpanded = React.useRef(false);
  React.useLayoutEffect(() => {
    if (editParamsExpanded) doneRef.current?.focus({ preventScroll: true });
    else if (wasExpanded.current) adjustRef.current?.focus({ preventScroll: true });
    wasExpanded.current = editParamsExpanded;
  }, [editParamsExpanded]);

  const [activeParamTab, setActiveParamTab] = useState<ParamTab>("style");
  const [activeSlotIndex, setActiveSlotIndex] = useState<number>(0);

  const model = binSession.current?.model ?? null;
  const currentTheme = useMemo(() => {
    if (!model?.themes?.length) return null;
    const ti = themeIndexOf(selectedStyle);
    return (
      model.themes.find(t => t.kind === "normal" && t.index === ti) ??
      model.themes.find(t => t.kind === "normal") ??
      null
    );
  }, [model, selectedStyle, themeIndexOf]);

  /** 样式缩略图映射（后端 parse_model 已附带 previewPngBase64） */
  const stylePreviewMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!model?.themes?.length) return map;
    for (const st of styleOptions) {
      const ti = themeIndexOf(st);
      const th = model.themes.find(t => t.kind === "normal" && t.index === ti);
      if (th?.previewPngBase64) {
        map.set(st, b64ToDataUrl(th.previewPngBase64, "image/png"));
      }
    }
    return map;
  }, [model, styleOptions, themeIndexOf]);

  /** 配色色样图映射（后端 parse_model 已附带 swatchPngBase64） */
  const colorSwatchMap = useMemo(() => {
    const map = new Map<string, string>();
    const opt = dialOptions.current;
    if (!model?.colorGroups?.length || !opt) return map;
    opt.colorNames.forEach((name, idx) => {
      const cid = opt.colorIds[idx];
      const cg = model.colorGroups.find(g => g.index === cid);
      if (cg?.swatchPngBase64) {
        map.set(name, b64ToDataUrl(cg.swatchPngBase64, "image/png"));
      }
    });
    return map;
  }, [model, dialOptions, visibleColors]);

  /** 把当前样式的可见容器槽位转换为与景深/视频表盘统一的 PreviewSlot[]，用于画布高亮框 */
  const previewSlots: PreviewSlot[] = useMemo(() => {
    const actionsByIndex = new Map(
      (model?.actions ?? []).map(a => [a.index, a])
    );
    const slotLayers = (currentTheme?.layers ?? []).filter(l => l.kind === "slot");
    return visibleContainers.map((card, idx) => {
      const slotIndex = card.slot ?? idx;
      let bounds: [number, number, number, number] = [0, 0, 0, 0];
      if (card.slot != null) {
        const layer = slotLayers.find(l => l.r === card.slot);
        if (layer) {
          const pickedAction =
            card.selectedId != null ? actionsByIndex.get(card.selectedId) : undefined;
          let bw = pickedAction?.width ?? 0;
          let bh = pickedAction?.height ?? 0;
          if (!(bw > 0 && bh > 0)) {
            for (const aid of card.ids) {
              const act = actionsByIndex.get(aid);
              if (act && (act.width ?? 0) > 0 && (act.height ?? 0) > 0) {
                bw = Math.max(bw, act.width ?? 0);
                bh = Math.max(bh, act.height ?? 0);
              }
            }
          }
          if (bw > 0 && bh > 0) {
            bounds = [layer.x, layer.y, bw, bh];
          }
        }
      } else if (!invoke && canvasScreen.width > 0 && canvasScreen.height > 0) {
        // 浏览器演示模式：模拟顶部与底部两个槽位坐标，方便直点体验
        bounds =
          idx === 0
            ? [16, 14, canvasScreen.width - 32, Math.round(canvasScreen.height * 0.14)]
            : [16, Math.round(canvasScreen.height * 0.78), canvasScreen.width - 32, Math.round(canvasScreen.height * 0.16)];
      }
      return {
        slot_index: slotIndex,
        name: card.label,
        layer: "above_fg" as const,
        bounds,
        variants: card.options.map((name, oi) => ({
          index: card.ids[oi] ?? oi,
          name,
          is_empty: false,
          overlay_url: null,
        })),
      };
    });
  }, [visibleContainers, model, currentTheme, canvasScreen.width, canvasScreen.height]);

  const hasMultiStyles = styleOptions.length >= 2;
  const hasMultiColors = visibleColors.length >= 2;
  const hasComponents = visibleContainers.length > 0;
  const hasAnyParam = hasMultiStyles || hasMultiColors || hasComponents || styleOptions.length > 0;

  const availableTabs: Array<{ id: ParamTab; label: string; count?: number }> = useMemo(() => {
    const tabs: Array<{ id: ParamTab; label: string; count?: number }> = [];
    if (hasMultiStyles || (!hasMultiColors && !hasComponents && styleOptions.length > 0)) {
      tabs.push({ id: "style", label: "样式" });
    }
    if (hasMultiColors) {
      tabs.push({ id: "color", label: "配色" });
    }
    if (hasComponents) {
      tabs.push({ id: "components", label: "组件", count: visibleContainers.length });
    }
    return tabs;
  }, [hasMultiStyles, hasMultiColors, hasComponents, styleOptions.length, visibleContainers.length]);

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some(t => t.id === activeParamTab)) {
      setActiveParamTab(availableTabs[0].id);
    }
  }, [availableTabs, activeParamTab]);

  useEffect(() => {
    if (previewSlots.length === 0) return;
    if (!previewSlots.some(s => s.slot_index === activeSlotIndex)) {
      setActiveSlotIndex(previewSlots[0].slot_index);
    }
  }, [previewSlots, activeSlotIndex]);

  const isPhotoMainMode = !!(editingDial?.isPhotoDial && !editingVideoProject);
  const previewHeight = usePreviewHeight(canvasFrame.h, isPhotoMainMode && editParamsExpanded ? 380 : 320);
  const previewWidth = Math.max(1, Math.round(canvasFrame.w * previewHeight / canvasFrame.h));
  const showParamWorkbench = isPhotoMainMode ? editParamsExpanded : hasAnyParam;
  const showSlotOverlay =
    showParamWorkbench && activeParamTab === "components" && previewSlots.length > 0;

  const activeContainerIdx = useMemo(() => {
    const hit = visibleContainers.findIndex((c, idx) => (c.slot ?? idx) === activeSlotIndex);
    return hit >= 0 ? hit : 0;
  }, [visibleContainers, activeSlotIndex]);
  const activeContainer = visibleContainers[activeContainerIdx] ?? null;

  /** 照片表盘主界面里「样式与组件」摘要卡的轻摘要文本（禁用圆点分隔符） */
  const paramSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (hasMultiStyles && selectedStyle) parts.push(selectedStyle);
    if (hasMultiColors && selectedColorName) parts.push(selectedColorName);
    if (hasComponents) parts.push(`${visibleContainers.length} 个小组件`);
    if (parts.length === 0 && selectedStyle) parts.push(selectedStyle);
    return parts.join("，");
  }, [hasMultiStyles, hasMultiColors, hasComponents, selectedStyle, selectedColorName, visibleContainers.length]);

  const handleSelectStyle = (st: string) => {
    setDialEditDirty(true);
    setSelectedStyle(st);
    // 配色跟随样式：新样式没有当前选中的配色时，回落到它的第一个可用配色
    const th = (binSession.current?.model?.themes || []).find(
      t => t.kind === "normal" && t.index === themeIndexOf(st)
    );
    const opt = dialOptions.current;
    if (th?.colorGroups?.length && opt) {
      const avail = opt.colorNames.filter((_, i) => {
        const cid = opt.colorIds[i];
        return cid != null && th.colorGroups.includes(cid);
      });
      if (avail.length && !avail.includes(selectedColorName)) {
        setSelectedColorName(avail[0]);
      }
    }
  };

  /** 样式与组件工作台内容：照片表盘半屏浮层 & 普通表盘内嵌共用同一套 UI */
  const renderWorkbench = (asSheet: boolean) => {
    const hasStyleThumbs = styleOptions.some(st => stylePreviewMap.has(st));
    const styleThumbFrame = frameSizeFor(canvasScreen, 64, 96);
    const styleThumbRadius = previewCornerRadius(
      [canvasScreen.width, canvasScreen.height],
      styleThumbFrame.w
    );
    return (
      <section
        data-no-rb="1"
        aria-label="样式与组件"
        className={
          asSheet
            ? "w-full bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] rounded-t-3xl pt-3.5 pb-5 safe-bottom-bar shadow-[0_-10px_32px_rgba(15,23,42,0.08)] flex flex-col overflow-hidden"
            : "w-full bg-[var(--pf-card)] pf-card-border rounded-3xl py-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex flex-col overflow-hidden"
        }
      >
        {/* 顶栏：分段胶囊 Tab（与 SlotPreviewPanel 统一风格）+ 完成按钮 */}
        <div className="flex items-center justify-between gap-2 px-4 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
            {availableTabs.length > 1 ? (
              availableTabs.map(tab => {
                const active = activeParamTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveParamTab(tab.id)}
                    className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 pf-press ${
                      active
                        ? "bg-[var(--pf-primary-solid)] font-semibold text-white"
                        : "bg-[var(--pf-bg-5)] font-medium text-[var(--pf-ink)]"
                    }`}
                  >
                    <span className="pf-fs-12 leading-none whitespace-nowrap">{tab.label}</span>
                    {tab.count != null && tab.count > 0 && (
                      <span
                        className={`tabular-nums pf-fs-10 leading-none ${
                          active ? "text-white/75" : "text-[var(--pf-muted)]"
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })
            ) : (
              <span className="pf-fs-14 font-semibold text-[var(--pf-ink)] px-1">
                {availableTabs[0]?.label ?? "样式与组件"}
              </span>
            )}
          </div>

          {asSheet && (
            <button
              type="button"
              ref={doneRef}
              onClick={() => setEditParamsExpanded(false)}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-[var(--pf-primary-solid)] px-3 font-semibold text-white pf-press"
            >
              <Check className="h-3.5 w-3.5" weight="bold" />
              <span className="pf-fs-12 leading-none">完成</span>
            </button>
          )}
        </div>

        {/* 内容区：半屏托盘固定稳定高度（切 Tab 不跳动），且容器全宽无水平 padding，彻底消除两边裁切 */}
        <div
          key={activeParamTab}
          className={`mt-3 w-full pf-tab-fade ${
            asSheet ? "h-[clamp(88px,calc(100dvh-270px),188px)] overflow-y-auto no-scrollbar" : "min-h-[156px]"
          }`}
        >
          {/* 1. 样式：复用 DialPreviewFrame 贴合设备真实圆角，全宽通栏滚动无裁切 */}
          {activeParamTab === "style" && (
            hasStyleThumbs ? (
              <div
                className={`w-full overflow-x-auto overflow-y-hidden no-scrollbar px-4 py-2 ${
                  asSheet ? "min-h-full flex items-center" : ""
                }`}
                style={{ touchAction: "pan-x" }}
              >
                <div className="flex w-max items-start gap-3.5">
                  {styleOptions.map(st => {
                    const isSelected = selectedStyle === st;
                    const thumb = stylePreviewMap.get(st);
                    return (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectStyle(st)}
                        className="flex shrink-0 flex-col items-center gap-1.5 cursor-pointer pf-press"
                        style={{ width: Math.max(styleThumbFrame.w + 10, 58) }}
                      >
                        <div
                          style={{ borderRadius: styleThumbRadius + 3 }}
                          className={`p-[2.5px] transition-all ${
                            isSelected ? "ring-2 ring-[var(--pf-primary)]" : ""
                          }`}
                        >
                          <DialPreviewFrame
                            screen={[canvasScreen.width, canvasScreen.height]}
                            width={styleThumbFrame.w}
                            height={styleThumbFrame.h}
                            innerClassName="bg-black"
                          >
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={st}
                                draggable={false}
                                className="absolute inset-0 w-full h-full object-contain"
                                style={
                                  canvasImgScale > 1
                                    ? { transform: `scale(${canvasImgScale})` }
                                    : undefined
                                }
                              />
                            ) : (
                              <div className="absolute inset-0 flex items-center justify-center px-1 text-center pf-fs-10 font-medium text-white/55">
                                {st}
                              </div>
                            )}
                          </DialPreviewFrame>
                        </div>
                        <span
                          className={`w-full truncate text-center pf-fs-11 leading-tight ${
                            isSelected
                              ? "text-[var(--pf-primary)] font-semibold"
                              : "text-[var(--pf-muted)] font-medium"
                          }`}
                        >
                          {st}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 px-4 py-1">
                {styleOptions.map(st => {
                  const isSelected = selectedStyle === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleSelectStyle(st)}
                      className={`h-10 px-3 rounded-xl text-left flex items-center justify-between gap-2 pf-fs-13 cursor-pointer pf-press ${
                        isSelected
                          ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] ring-1.5 ring-[var(--pf-primary)] font-semibold"
                          : "bg-[var(--pf-bg-4)] hover:bg-[var(--pf-bg-6)] text-[var(--pf-i-80)] font-medium"
                      }`}
                    >
                      <span className="truncate">{st}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" weight="bold" />}
                    </button>
                  );
                })}
              </div>
            )
          )}

          {/* 2. 配色（全宽通栏色点 / 色样缩略图，无裁切） */}
          {activeParamTab === "color" && (
            <div
              className={`w-full overflow-x-auto overflow-y-hidden no-scrollbar px-4 py-2 ${
                asSheet ? "min-h-full flex items-center" : ""
              }`}
              style={{ touchAction: "pan-x" }}
            >
              <div className="flex w-max items-start gap-3.5">
                {visibleColors.map(col => {
                  const isSelected = selectedColorName === col.name;
                  const swatchUrl = colorSwatchMap.get(col.name);
                  return (
                    <button
                      key={col.name}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        setDialEditDirty(true);
                        setSelectedColorName(col.name);
                      }}
                      className="flex w-[56px] shrink-0 flex-col items-center gap-1.5 cursor-pointer pf-press"
                    >
                      <span
                        className={`relative w-11 h-11 rounded-full overflow-hidden flex items-center justify-center transition-all ${
                          isSelected
                            ? "ring-2 ring-[var(--pf-primary)] ring-offset-2 ring-offset-[var(--pf-card)]"
                            : "ring-1 ring-[var(--pf-bd-10)]"
                        }`}
                        style={!swatchUrl ? { backgroundColor: col.hex } : undefined}
                      >
                        {swatchUrl ? (
                          <img
                            src={swatchUrl}
                            alt={col.name}
                            draggable={false}
                            className="w-full h-full object-cover"
                          />
                        ) : null}
                        {isSelected && (
                          <span className="absolute inset-0 bg-black/20 flex items-center justify-center">
                            <Check className="w-4 h-4 text-white drop-shadow-sm" weight="bold" />
                          </span>
                        )}
                      </span>
                      <span
                        className={`w-full truncate text-center pf-fs-11 leading-tight ${
                          isSelected
                            ? "text-[var(--pf-primary)] font-semibold"
                            : "text-[var(--pf-muted)] font-medium"
                        }`}
                      >
                        {col.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. 组件（全宽槽位胶囊与画布高亮框双向联动 + 2 列紧凑选项网格） */}
          {activeParamTab === "components" && activeContainer && (
            <div className="flex flex-col gap-2.5 pb-1">
              {visibleContainers.length > 1 && (
                <div
                  className="w-full overflow-x-auto overflow-y-hidden no-scrollbar px-4 py-0.5"
                  style={{ touchAction: "pan-x" }}
                >
                  <div className="flex w-max items-center gap-1.5">
                    {visibleContainers.map((card, idx) => {
                      const slotIdx = card.slot ?? idx;
                      const active = slotIdx === (activeContainer.slot ?? activeContainerIdx);
                      return (
                        <button
                          key={`slot-pill-${slotIdx}`}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setActiveSlotIndex(slotIdx)}
                          className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 pf-press ${
                            active
                              ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] ring-1 ring-[var(--pf-primary)] font-semibold"
                              : "bg-[var(--pf-bg-4)] text-[var(--pf-i-65)] font-medium"
                          }`}
                        >
                          <span className="max-w-[140px] truncate pf-fs-11 leading-none">
                            {card.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 px-4">
                {activeContainer.options.map((con, oi) => {
                  const isSelected =
                    activeContainer.selectedId != null
                      ? activeContainer.ids[oi] === activeContainer.selectedId
                      : activeContainer.selected === con;
                  return (
                    <button
                      key={
                        activeContainer.slot != null
                          ? `${activeContainer.slot}:${activeContainer.ids[oi] ?? oi}`
                          : `${activeContainer.label}:${oi}`
                      }
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => selectContainerAt(activeContainer.slot, activeContainer.label, oi)}
                      className={`h-10 px-3 rounded-xl text-left flex items-center justify-between gap-2 pf-fs-13 cursor-pointer pf-press ${
                        isSelected
                          ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)] ring-1.5 ring-[var(--pf-primary)] font-semibold"
                          : "bg-[var(--pf-bg-4)] hover:bg-[var(--pf-bg-6)] text-[var(--pf-i-80)] font-medium"
                      }`}
                    >
                      <span className="truncate">{con}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" weight="bold" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  };

  return (
    <>
          {/* 7. 表盘编辑页（全功能壁纸预览与快捷切换）。真机上必须先拿到真实留档：
              没有就明确说「不能编辑」，绝不渲染设计稿的演示数据（假表盘）。 */}
          {currentStep === "dial_edit" && editingDial && invoke && dialSessionState !== "ready" && (
            <div className="flex-1 flex flex-col bg-[var(--pf-page)] overflow-hidden relative">
              <SubPageTopBar
                title={editingDial.name}
                onBack={() => {
                  if (dialEditDirty) {
                    dialPoppedHistoryRef.current = false;
                    setDialExitAsk(true);
                  } else {
                    goBackOr("main/manage");
                  }
                }}
              />
              <div className="flex-1 flex items-start justify-center px-6 subpage-top">
                <div className="w-full max-w-[420px] bg-[var(--pf-card)] pf-card-border rounded-2xl shadow-[0_1px_3px_rgba(0,0,0,0.02)] p-5">
                  {!isDeviceConnected || !connected.current.addr ? (
                    <>
                      <div className="pf-fs-16 font-semibold text-[var(--pf-ink)]">设备未连接</div>
                      <div className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1.5 leading-relaxed">
                        连接设备后即可编辑表盘。
                      </div>
                      <button aria-label="去连接"
                        type="button"
                        onClick={openDeviceDrawer}
                        className="w-full mt-4 h-[44px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 pf-press cursor-pointer"
                      >
                        连接
                      </button>
                    </>
                  ) : dialSessionState === "loading" || dialSessionState === "idle" ? (
                    <>
                      <div className="pf-fs-16 font-semibold text-[var(--pf-ink)]">正在载入表盘…</div>
                      <div className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1.5 leading-relaxed">
                        正在读取本地文件，请稍候。
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                        非盘坊安装的表盘暂不支持编辑
                      </div>
                      <div className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-1.5 leading-relaxed">
                        这个表盘不是通过盘坊安装的，本地没有可编辑的文件。用盘坊重新安装后即可编辑。
                      </div>
                      <button aria-label="去我的资源"
                        type="button"
                        onClick={() => pushRoute("paid/dials")}
                        className="w-full mt-4 h-[44px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 pf-press cursor-pointer"
                      >
                        我的资源
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
          {currentStep === "dial_edit" && editingDial && (!invoke || dialSessionState === "ready") && (
            <div className="flex-1 flex flex-col bg-[var(--pf-page)] overflow-hidden relative">
              {/* 顶栏：盘坊同款渐进模糊（悬浮，不占内容流） */}
              <SubPageTopBar
                title={editingDial.name}
                onBack={() => {
                  if (dialEditDirty) {
                    dialPoppedHistoryRef.current = false;
                    setDialExitAsk(true);
                  } else {
                    goBackOr("main/manage");
                  }
                }}
              />

              {/* 顶部固定：主表盘舞台；顶部留出顶栏高度，紧贴顶栏下方居中不遮挡 */}
              <div className="px-6 subpage-top pb-4 flex flex-col items-center shrink-0 z-10 relative">
                  <DialPreviewFrame
                    screen={[canvasScreen.width, canvasScreen.height]}
                    width={previewWidth}
                    height={previewHeight}
                    className="select-none"
                    innerClassName="bg-black flex flex-col justify-between p-3.5"
                  >
                    {renderPreviewUrl ? (
                      /* 真实渲染图：后端按设备像素出图，这里等比显示（contain 不拉伸），圆角由框裁切 */
                      <img
                        src={renderPreviewUrl}
                        alt="表盘预览"
                        className="absolute inset-0 w-full h-full object-contain transition-opacity duration-500"
                        style={
                          canvasImgScale > 1
                            ? { transform: `scale(${canvasImgScale})` }
                            : undefined
                        }
                      />
                    ) : (
                      <>
                        {/* 背景壁纸实时联动预览 */}
                        {editingDial.isPhotoDial ? (
                          <img
                            src={
                              currentWallpaperIndex === -1 && dialDefaultPhoto
                                ? b64ToDataUrl(dialDefaultPhoto.b64, "image/png")
                                : wallpapers[currentWallpaperIndex] || wallpapers[0] || undefined
                            }
                            alt="表盘壁纸"
                            className="absolute inset-0 w-full h-full object-cover opacity-90 transition-all duration-300"
                            style={
                              canvasImgScale > 1
                                ? { transform: `scale(${canvasImgScale})` }
                                : undefined
                            }
                          />
                        ) : (
                          <div 
                            className="absolute inset-0 transition-opacity duration-500 opacity-25"
                            style={{
                              background: `radial-gradient(circle at 50% 35%, ${currentColorHex}, transparent 75%)`
                            }}
                          />
                        )}

                        {selectedStyle.includes("息屏常显") && (
                          <div className="absolute inset-0 bg-[var(--pf-mask)] backdrop-grayscale z-20 flex flex-col items-center justify-center pointer-events-none">
                            <span className="text-[34px] font-bold text-white font-mono tracking-tighter">09:41</span>
                            <span className="text-[11px] text-white/40 font-medium mt-1">AOD 常亮</span>
                          </div>
                        )}

                        {/* 设计稿那层槽位装饰：按 208×248 基准等比缩放进设备框，避免不同比例下走形 */}
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <div
                            className="relative flex flex-col justify-between p-3.5"
                            style={{
                              width: "208px",
                              height: "248px",
                              flex: "none",
                              transform: `scale(${mockScale})`,
                              transformOrigin: "center center"
                            }}
                          >
                            {/* 表盘【容器 1：顶部状态槽位】（演示画布跟着第 1 张容器卡片的选择变） */}
                            <div className="relative z-10">
                              <div 
                                className={`w-full px-2.5 py-1.5 flex items-center justify-between transition-all duration-300 text-[11px] font-semibold ${
                                  mockTopContainer === "玻璃-细" 
                                    ? "bg-white/10 backdrop-blur-md rounded-full text-white/90 border border-white/15" 
                                    : mockTopContainer === "玻璃-粗"
                                    ? "bg-white/25 backdrop-blur-xl rounded-full text-white border border-white/25"
                                    : mockTopContainer === "普通-中"
                                    ? "bg-[var(--pf-media)] rounded-full text-white/85"
                                    : "text-white/80"
                                }`}
                              >
                                <span className="font-mono text-[10px]">10/06 周二</span>
                                <div className="flex items-center gap-1">
                                  <Footprints className="w-3 h-3 text-[var(--pf-ok)]" />
                                  <span className="font-mono text-[10.5px]">6,820</span>
                                </div>
                              </div>
                            </div>

                            {/* 核心时间展示 */}
                            <div className="relative z-10 flex flex-col items-center justify-center my-auto">
                              <div 
                                className="text-[44px] font-extrabold tracking-tighter font-mono leading-none transition-colors duration-300 drop-shadow-sm"
                                style={{ color: currentColorHex }}
                              >
                                09:41
                              </div>
                              <span className="text-[11px] font-bold text-white/80 tracking-widest uppercase mt-0.5">
                                XIAOMI FIT
                              </span>
                            </div>

                            {/* 表盘【容器 2：底部数据槽位】（跟着第 2 张容器卡片的选择变） */}
                            <div className="relative z-10">
                              <div 
                                className={`w-full p-2 flex items-center justify-around transition-all duration-300 ${
                                  mockBottomContainer === "玻璃-细" 
                                    ? "bg-white/10 backdrop-blur-md rounded-2xl border border-white/15 text-white" 
                                    : mockBottomContainer === "玻璃-粗"
                                    ? "bg-white/25 backdrop-blur-xl rounded-2xl border border-white/25 text-white"
                                    : mockBottomContainer === "普通-中"
                                    ? "bg-[var(--pf-media)] rounded-2xl text-white/90"
                                    : "text-white"
                                }`}
                              >
                                <div className="flex items-center gap-1 text-[11px] font-bold">
                                  <Flame className="w-3 h-3 text-[var(--pf-amber)]" />
                                  <span>420 kcal</span>
                                </div>
                                <div className="w-[1px] h-3 bg-white/15" />
                                <div className="flex items-center gap-1 text-[11px] font-bold">
                                  <Heart className="w-3 h-3 text-[#E63946] fill-[#E63946]" />
                                  <span>76 bpm</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    {/* 组件 Tab 激活时在画布上叠放与景深/视频表盘统一的槽位高亮框 */}
                    {showSlotOverlay && (
                      <SlotCanvasOverlay
                        slots={previewSlots}
                        activeSlotIndex={activeContainer?.slot ?? activeContainerIdx}
                        canvasW={canvasScreen.width}
                        canvasH={canvasScreen.height}
                        onSelectSlot={setActiveSlotIndex}
                      />
                    )}
                  </DialPreviewFrame>

                  {/* 表盘与当前设备规格不一致时才给告警（正常情况不占位置） */}
                  {canvasSpecMismatch && (
                    <div className="text-center pf-fs-12 font-medium text-[var(--pf-amber)] mt-1">
                      {`该表盘为 ${canvasSpecMismatch.dial.width}×${canvasSpecMismatch.dial.height}，与当前设备 ${canvasSpecMismatch.device.width}×${canvasSpecMismatch.device.height} 不一致`}
                    </div>
                  )}
              </div>

              {/* 可滑动编辑主体区：按 ① 壁纸（照片表盘最顶上）→ ② 视频/景深 → ③ 样式与组件 严格排序 */}
              <div inert={isPhotoMainMode && editParamsExpanded} className={`flex-1 min-h-0 overflow-hidden relative ${isPhotoMainMode && editParamsExpanded ? "invisible" : ""}`}>
                <div data-rb="y" data-rb-always="1" className="h-full overflow-y-auto no-scrollbar px-3.5 pb-32">
                <div className="flex flex-col gap-2.5">
                  
                  {/* ① 照片表盘最显眼第一区：壁纸墙（非本机视频作品时独占顶部 C 位） */}
                  {isPhotoMainMode && (
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex flex-col gap-3.5">
                      <div className="flex items-center justify-between px-0.5">
                        <div className="flex items-baseline gap-2">
                          <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                            壁纸
                          </span>
                          {(wallpapers.length > 0 || dialDefaultPhoto) && (
                            <span className="pf-fs-12 font-medium text-[var(--pf-muted)]">
                              {wallpapers.length > 0 ? wallpapers.length : 1}
                            </span>
                          )}
                        </div>

                        {wallpapers.length > 0 && (
                          <div className="flex items-center gap-2">
                            {wallManaging && dialDefaultPhoto && (
                              <PfButton aria-label="恢复默认" size="xs" variant="secondary"
                                onClick={() => {
                                  setCurrentWallpaperIndex(-1);
                                  setWallManaging(false);
                                  showToast("已切回默认壁纸，点底部「应用」生效");
                                }}
                              >
                                重置
                              </PfButton>
                            )}
                            <PfButton size="xs" variant={wallManaging ? "primary-soft" : "secondary"}
                              aria-pressed={wallManaging} onClick={() => setWallManaging(v => !v)}>
                              {wallManaging ? "完成" : "管理"}
                            </PfButton>
                          </div>
                        )}
                      </div>

                      {/* 成品表盘壁纸墙：三种设备统一 10px 间距，列宽按容器实测宽度撑满 */}
                      <div
                        ref={wallGridRef}
                        className={`grid ${wallIsCapsule ? "grid-cols-4" : "grid-cols-3"} gap-2.5 justify-items-center py-1`}
                      >
                        {/* 表盘自带的默认照片：不可删除；选中后「应用」= 恢复默认。
                            用户有自制壁纸时收起，让壁纸墙只放自己的成品；删光后自动回到墙上。 */}
                        {wallpapers.length === 0 && dialDefaultPhoto ? (() => {
                          const isSelected = currentWallpaperIndex === -1;
                          const rendered = wallRenderCache[wallCacheKeyOf(-1)];
                          return (
                            <button
                              type="button"
                              onClick={() => setCurrentWallpaperIndex(-1)}
                              aria-label="默认壁纸"
                              style={{ borderRadius: wallTileRadius + 3 }}
                              className={`relative p-[2px] cursor-pointer pf-press ${
                                isSelected
                                  ? "ring-2 ring-[var(--pf-primary)]"
                                  : "opacity-90 hover:opacity-100"
                              }`}
                            >
                              <DialPreviewFrame
                                screen={[canvasScreen.width, canvasScreen.height]}
                                width={wallTileFrame.w}
                                height={wallTileFrame.h}
                                innerClassName="bg-black"
                              >
                                {rendered ? (
                                  <img
                                    src={rendered}
                                    alt="默认表盘预览"
                                    className="absolute inset-0 w-full h-full object-contain"
                                    style={
                                      canvasImgScale > 1
                                        ? { transform: `scale(${canvasImgScale})` }
                                        : undefined
                                    }
                                  />
                                ) : (
                                  <>
                                    <img
                                      src={b64ToDataUrl(dialDefaultPhoto.b64, "image/png")}
                                      alt="默认照片"
                                      className="absolute inset-0 w-full h-full object-cover"
                                      style={
                                        canvasImgScale > 1
                                          ? { transform: `scale(${canvasImgScale})` }
                                          : undefined
                                      }
                                    />
                                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                      <div
                                        className="relative flex flex-col justify-between p-3.5"
                                        style={{
                                          width: "208px",
                                          height: "248px",
                                          flex: "none",
                                          transform: `scale(${wallMockScale})`,
                                          transformOrigin: "center center"
                                        }}
                                      >
                                        <div className="relative z-10 text-center">
                                          <span className="font-mono text-[10px] font-semibold text-white/85">
                                            10/06 周二
                                          </span>
                                        </div>
                                        <div className="relative z-10 flex flex-col items-center justify-center my-auto">
                                          <div
                                            className="text-[44px] font-extrabold tracking-tighter font-mono leading-none drop-shadow-sm"
                                            style={{ color: currentColorHex }}
                                          >
                                            09:41
                                          </div>
                                        </div>
                                        <div className="h-3" />
                                      </div>
                                    </div>
                                  </>
                                )}
                                <span className="absolute inset-x-0 bottom-0 pt-3 pb-1 bg-gradient-to-t from-black/65 to-transparent text-white pf-fs-10 font-medium text-center leading-none">
                                  默认
                                </span>
                                {dialDefaultLoading && (
                                  <span className="absolute inset-0 bg-white/45" aria-hidden="true" />
                                )}
                              </DialPreviewFrame>
                            </button>
                          );
                        })() : (
                          wallpapers.length === 0 && dialDefaultLoading && (
                            <div
                              style={{
                                width: wallTileFrame.w + 4,
                                height: wallTileFrame.h + 4,
                                borderRadius: wallTileRadius + 3
                              }}
                              className="bg-[var(--pf-bg-5)] animate-pulse"
                              aria-hidden="true"
                            />
                          )
                        )}

                        {wallpapers.map((url, idx) => {
                          const isSelected = currentWallpaperIndex === idx;
                          const rendered = wallRenderCache[wallCacheKeyOf(idx)];
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setCurrentWallpaperIndex(idx)}
                              aria-label={`壁纸 ${idx + 1}`}
                              style={{ borderRadius: wallTileRadius + 3 }}
                              className={`relative p-[2px] cursor-pointer pf-press ${
                                isSelected
                                  ? "ring-2 ring-[var(--pf-primary)]"
                                  : "opacity-90 hover:opacity-100"
                              }`}
                            >
                              <DialPreviewFrame
                                screen={[canvasScreen.width, canvasScreen.height]}
                                width={wallTileFrame.w}
                                height={wallTileFrame.h}
                                innerClassName="bg-black"
                              >
                                {rendered ? (
                                  <img
                                    src={rendered}
                                    alt={`壁纸预览 ${idx + 1}`}
                                    className="absolute inset-0 w-full h-full object-contain"
                                    style={
                                      canvasImgScale > 1
                                        ? { transform: `scale(${canvasImgScale})` }
                                        : undefined
                                    }
                                  />
                                ) : (
                                  <>
                                    <img
                                      src={url}
                                      alt={`壁纸 ${idx + 1}`}
                                      className="absolute inset-0 w-full h-full object-cover opacity-90"
                                      style={
                                        canvasImgScale > 1
                                          ? { transform: `scale(${canvasImgScale})` }
                                          : undefined
                                      }
                                    />
                                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                      <div
                                        className="relative flex flex-col justify-between p-3.5"
                                        style={{
                                          width: "208px",
                                          height: "248px",
                                          flex: "none",
                                          transform: `scale(${wallMockScale})`,
                                          transformOrigin: "center center"
                                        }}
                                      >
                                        <div className="relative z-10 text-center">
                                          <span className="font-mono text-[10px] font-semibold text-white/85">
                                            10/06 周二
                                          </span>
                                        </div>
                                        <div className="relative z-10 flex flex-col items-center justify-center my-auto">
                                          <div
                                            className="text-[44px] font-extrabold tracking-tighter font-mono leading-none drop-shadow-sm"
                                            style={{ color: currentColorHex }}
                                          >
                                            09:41
                                          </div>
                                        </div>
                                        <div className="h-3" />
                                      </div>
                                    </div>
                                  </>
                                )}
                              </DialPreviewFrame>

                              {/* 管理态才显示删除按钮，平时零干扰 */}
                              {wallManaging && (
                                <span
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleRemoveWallpaper(idx);
                                  }}
                                  className="absolute -top-1 -right-1 z-10 w-6 h-6 rounded-full bg-[var(--pf-danger-solid)] text-white flex items-center justify-center shadow-sm pf-press cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5 stroke-[2.5]" />
                                </span>
                              )}
                            </button>
                          );
                        })}

                        {/* 新增壁纸格：纯图标自解释，零废话 */}
                        <button
                          type="button"
                          onClick={handleAddWallpaper}
                          aria-label="制作壁纸"
                          style={{
                            width: wallTileFrame.w + 4,
                            height: wallTileFrame.h + 4,
                            borderRadius: wallTileRadius + 3
                          }}
                          className="border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-bg-2)] hover:bg-[var(--pf-bg-5)] text-[var(--pf-muted)] flex items-center justify-center pf-press cursor-pointer"
                        >
                          <Plus className="w-6 h-6 stroke-[2]" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ② 第二优先级：视频表盘 / 景深表盘（上下合成一张白卡，中间一条细线分开） */}
                  {editingVideoProject ? (
                    <button
                      type="button"
                      onClick={() => {
                        setVideoOpenTemplateId("");
                        setVideoOpenId(editingVideoProject.id);
                        pushRoute("video");
                      }}
                      className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3 pf-press-card cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                          <VideoCamera className="w-5 h-5" weight="bold" />
                        </span>
                        <div className="min-w-0">
                          <div className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                            视频表盘编辑
                          </div>
                          {editingVideoProject.title && (
                            <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-0.5 truncate">
                              {editingVideoProject.title}
                            </p>
                          )}
                        </div>
                      </div>
                      <CaretRight className="w-5 h-5 text-[var(--pf-i-50)] shrink-0" />
                    </button>
                  ) : (() => {
                    const showVideoEntry = !!(editingDialFeature?.videoTemplateId && deviceVendor() !== "vivo");
                    const showDepthEntry = !!(deviceVendor() !== "vivo" && (editingDepthProject || editingDialFeature?.supportsDepth));
                    if (!showVideoEntry && !showDepthEntry) return null;
                    return (
                      <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                        {showVideoEntry && (
                          <button
                            type="button"
                            onClick={() =>
                              openVideoFlow({ templateId: editingDialFeature!.videoTemplateId })
                            }
                            className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                                <VideoCamera className="w-5 h-5" weight="bold" />
                              </span>
                              <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight truncate">
                                视频表盘
                              </span>
                            </div>
                            <CaretRight className="w-5 h-5 text-[var(--pf-i-50)] shrink-0" />
                          </button>
                        )}

                        {showDepthEntry && (
                          editingDepthProject ? (
                            <button
                              type="button"
                              onClick={() => openDepthFlow({ projectId: editingDepthProject.id })}
                              className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer ${
                                showVideoEntry ? "border-t border-[var(--pf-bd-5)]" : ""
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                                  <Stack className="w-5 h-5" weight="bold" />
                                </span>
                                <div className="min-w-0">
                                  <div className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight truncate">
                                    景深表盘编辑
                                  </div>
                                  {editingDepthProject.title && (
                                    <p className="pf-fs-13 font-normal text-[var(--pf-muted)] mt-0.5 truncate">
                                      {editingDepthProject.title}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <CaretRight className="w-5 h-5 text-[var(--pf-i-50)] shrink-0" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openDepthFlow({ openTemplates: true })}
                              className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer ${
                                showVideoEntry ? "border-t border-[var(--pf-bd-5)]" : ""
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                                  <Stack className="w-5 h-5" weight="bold" />
                                </span>
                                <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight truncate">
                                  景深表盘
                                </span>
                              </div>
                              <CaretRight className="w-5 h-5 text-[var(--pf-i-50)] shrink-0" />
                            </button>
                          )
                        )}
                      </div>
                    );
                  })()}

                  {/* ③ 次要优先级：样式与组件（照片表盘收敛为摘要卡→唤起半屏工作台；普通表盘直接展示分段工作台） */}
                  {hasAnyParam && (
                    isPhotoMainMode ? (
                      <button
                        type="button"
                        ref={adjustRef}
                        aria-expanded={editParamsExpanded}
                        onClick={() => setEditParamsExpanded(true)}
                        className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3 pf-press-card cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                            <SlidersHorizontal className="w-5 h-5" weight="bold" />
                          </span>
                          <div className="min-w-0">
                            <div className="pf-fs-15 font-semibold text-[var(--pf-ink)] tracking-tight">
                              样式与组件
                            </div>
                            {paramSummaryText && (
                              <p className="pf-fs-12 font-normal text-[var(--pf-muted)] mt-0.5 truncate">
                                {paramSummaryText}
                              </p>
                            )}
                          </div>
                        </div>
                        <span className="shrink-0 h-8 px-3 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] pf-fs-12 font-medium inline-flex items-center">
                          调整
                        </span>
                      </button>
                    ) : (
                      renderWorkbench(false)
                    )
                  )}

                </div>
              </div>
              </div>

              {/* 照片表盘的半屏无遮挡工作台：常驻挂载 + GPU 双向滑入滑出动效，不盖住上方表盘画布 */}
              {isPhotoMainMode && hasAnyParam && (
                <div
                  inert={!editParamsExpanded}
                  aria-hidden={!editParamsExpanded}
                  className={`absolute inset-x-0 bottom-0 z-40 will-change-transform ${
                    editParamsExpanded ? "pointer-events-auto" : "pointer-events-none"
                  }`}
                  style={{
                    transform: editParamsExpanded
                      ? "translate3d(0, 0, 0)"
                      : "translate3d(0, 100%, 0)",
                    opacity: editParamsExpanded ? 1 : 0,
                    transition: editParamsExpanded
                      ? "transform 300ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms ease-out"
                      : "transform 220ms cubic-bezier(0.4, 0, 1, 1), opacity 180ms ease-in",
                  }}
                >
                  {renderWorkbench(true)}
                </div>
              )}

              {/* 3. 底部固定主按钮「应用」（不透明纯色底 + 原有分隔线） */}
              <div inert={isPhotoMainMode && editParamsExpanded} data-pf-bottombar className="absolute bottom-0 left-0 right-0 p-5 safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col pt-3 z-30">
                <button aria-label={isApplying ? "同步中" : appliedSuccess ? "已应用到手表" : "应用到手表"}
                  type="button"
                  onClick={handleApplyDialConfig}
                  disabled={isApplying || appliedSuccess}
                  className="w-full h-[44px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-ok-solid)] text-white font-semibold pf-fs-16 pf-press cursor-pointer flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(0,0,0,0.10)]"
                >
                  {isApplying ? (
                    <>
                      <CircleNotch className="w-5 h-5 animate-spin" />
                      <span>同步中</span>
                    </>
                  ) : appliedSuccess ? (
                    <>
                      <Check className="w-5 h-5 stroke-[2]" />
                      <span>已应用</span>
                    </>
                  ) : (
                    <span>应用</span>
                  )}
                </button>
              </div>

            </div>
          )}


    </>
  );
}
