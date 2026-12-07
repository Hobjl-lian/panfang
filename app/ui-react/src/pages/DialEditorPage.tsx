import React from "react";
import DialPreviewFrame from "../DialPreviewFrame";
import { invoke, b64ToDataUrl } from "../tauri";
import { CaretRight, Check, CircleNotch, X, Flame, Heart, Footprints, CaretDown, Plus, VideoCamera, Stack } from "@phosphor-icons/react";
import type { AccordionSection } from "../app/types";
import { SubPageTopBar } from "../components/AppSubComponents";
import { useAppCtx } from "../app/AppContext";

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
    openSection,
    setOpenSection,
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
    toggleSection,
    selectContainerAt,
    handleRemoveWallpaper,
    handleAddWallpaper,
    handleApplyDialConfig,
  } = useAppCtx();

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
                      <div className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5 leading-relaxed">
                        连接设备后即可编辑表盘。
                      </div>
                      <button
                        type="button"
                        onClick={openDeviceDrawer}
                        className="w-full mt-4 h-[44px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 active:scale-[0.98] transition-all cursor-pointer"
                      >
                        去连接
                      </button>
                    </>
                  ) : dialSessionState === "loading" || dialSessionState === "idle" ? (
                    <>
                      <div className="pf-fs-16 font-semibold text-[var(--pf-ink)]">正在载入表盘…</div>
                      <div className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5 leading-relaxed">
                        正在读取本地文件，请稍候。
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                        非盘坊安装的表盘暂不支持编辑
                      </div>
                      <div className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5 leading-relaxed">
                        这个表盘不是通过盘坊安装的，本地没有可编辑的文件。用盘坊重新安装后即可编辑。
                      </div>
                      <button
                        type="button"
                        onClick={() => pushRoute("paid/dials")}
                        className="w-full mt-4 h-[44px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 active:scale-[0.98] transition-all cursor-pointer"
                      >
                        去我的表盘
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
                    width={canvasFrame.w}
                    height={canvasFrame.h}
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

                  </DialPreviewFrame>

                  {/* 表盘与当前设备规格不一致时才给告警（正常情况不占位置） */}
                  {canvasSpecMismatch && (
                    <div className="text-center pf-fs-12 font-medium text-[var(--pf-amber)] mt-1">
                      {`该表盘为 ${canvasSpecMismatch.dial.width}×${canvasSpecMismatch.dial.height}，与当前设备 ${canvasSpecMismatch.device.width}×${canvasSpecMismatch.device.height} 不一致`}
                    </div>
                  )}
              </div>

              {/* 可滑动编辑主体区：只滚下面的配置卡片 */}
              <div className="flex-1 min-h-0 overflow-hidden relative">
                <div data-rb="y" data-rb-always="1" className="h-full overflow-y-auto no-scrollbar px-3.5 pb-32">
                {/* 2. 手风琴式展开配置区（收紧版间距） */}
                <div className="flex flex-col gap-2.5">
                  
                  {/* 视频表盘：本机作品直达作品详情；已购模板直达视频表盘模板列表 */}
                  {editingVideoProject ? (
                    <button
                      type="button"
                      onClick={() => {
                        setVideoOpenTemplateId("");
                        setVideoOpenId(editingVideoProject.id);
                        pushRoute("video");
                      }}
                      className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3 active:scale-[0.99] transition-all cursor-pointer"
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
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                              {editingVideoProject.title}
                            </p>
                          )}
                        </div>
                      </div>
                      <CaretRight className="w-5 h-5 text-[var(--pf-i-25)] shrink-0" />
                    </button>
                  ) : (
                    <>
                      {editingDialFeature?.videoTemplateId && deviceVendor() !== "vivo" && (
                        <button
                          type="button"
                          onClick={() =>
                            openVideoFlow({ templateId: editingDialFeature.videoTemplateId })
                          }
                          className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3 active:scale-[0.99] transition-all cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                              <VideoCamera className="w-5 h-5" weight="bold" />
                            </span>
                            <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight truncate">
                              视频表盘
                            </span>
                          </div>
                          <CaretRight className="w-5 h-5 text-[var(--pf-i-25)] shrink-0" />
                        </button>
                      )}

                      {deviceVendor() !== "vivo" &&
                        (editingDepthProject ? (
                          <button
                            type="button"
                            onClick={() => openDepthFlow({ projectId: editingDepthProject.id })}
                            className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3 active:scale-[0.99] transition-all cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                                <Stack className="w-5 h-5" weight="bold" />
                              </span>
                              <div className="min-w-0">
                                <div className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                                  景深表盘编辑
                                </div>
                                {editingDepthProject.title && (
                                  <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                                    {editingDepthProject.title}
                                  </p>
                                )}
                              </div>
                            </div>
                            <CaretRight className="w-5 h-5 text-[var(--pf-i-25)] shrink-0" />
                          </button>
                        ) : editingDialFeature?.supportsDepth ? (
                          <button
                            type="button"
                            onClick={() => openDepthFlow()}
                            className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3 active:scale-[0.99] transition-all cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                                <Stack className="w-5 h-5" weight="bold" />
                              </span>
                              <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight truncate">
                                景深表盘
                              </span>
                            </div>
                            <CaretRight className="w-5 h-5 text-[var(--pf-i-25)] shrink-0" />
                          </button>
                        ) : null)}

                      {editingDial.isPhotoDial && (
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-3 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex flex-col gap-3.5">
                      <div className="flex items-center justify-between px-0.5">
                        <div className="flex items-baseline gap-2">
                          <span className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                            壁纸
                          </span>
                          {(wallpapers.length > 0 || dialDefaultPhoto) && (
                            <span className="pf-fs-12 font-medium text-[var(--pf-i-35)]">
                              {wallpapers.length > 0 ? wallpapers.length : 1}
                            </span>
                          )}
                        </div>

                        {wallpapers.length > 0 && (
                          <div className="flex items-center gap-2">
                            {wallManaging && dialDefaultPhoto && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCurrentWallpaperIndex(-1);
                                  setWallManaging(false);
                                  showToast("已切回默认壁纸，点底部「应用」生效");
                                }}
                                className="px-3 h-[30px] rounded-full pf-fs-12 font-medium bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] hover:bg-[var(--pf-bg-10)] active:scale-95 transition-all cursor-pointer"
                              >
                                恢复默认
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setWallManaging(v => !v)}
                              className={`px-3 h-[30px] rounded-full pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer ${
                                wallManaging
                                  ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                                  : "bg-[var(--pf-bg-5)] text-[var(--pf-i-65)] hover:bg-[var(--pf-bg-10)]"
                              }`}
                            >
                              {wallManaging ? "完成" : "管理"}
                            </button>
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
                              className={`relative p-[2px] transition-all cursor-pointer active:scale-95 ${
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
                              className={`relative p-[2px] transition-all cursor-pointer active:scale-95 ${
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
                                  className="absolute -top-1 -right-1 z-10 w-6 h-6 rounded-full bg-[var(--pf-danger-solid)] text-white flex items-center justify-center shadow-sm active:scale-90 transition-transform cursor-pointer"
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
                          className="border border-dashed border-[var(--pf-bd-15)] bg-[var(--pf-bg-2)] hover:bg-[var(--pf-bg-5)] text-[var(--pf-i-40)] flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                        >
                          <Plus className="w-6 h-6 stroke-[2]" />
                        </button>
                      </div>
                    </div>
                      )}
                    </>
                  )}

                  {editingDial.isPhotoDial && !editingVideoProject && (
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-2xl shadow-[0_1px_3px_rgba(0,0,0,0.02)] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setEditParamsExpanded(v => !v)}
                        className="w-full text-left p-3.5 flex items-center justify-between cursor-pointer"
                      >
                        <span className="pf-fs-15 font-semibold text-[var(--pf-ink)]">样式与组件</span>
                        <div className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform duration-300 ${
                          editParamsExpanded ? "rotate-180 text-[var(--pf-primary)]" : "text-[var(--pf-i-30)]"
                        }`}>
                          <CaretDown className="w-4 h-4 stroke-[2.2]" />
                        </div>
                      </button>
                    </div>
                  )}

                  {(!editingDial.isPhotoDial || editingVideoProject || editParamsExpanded) && (
                    <>
                  {/* 卡片 1：表盘样式 */}
                  <div
                    id="acc-style"
                    className={`pf-card-border rounded-2xl transition-all duration-300 overflow-hidden ${
                      openSection === "style"
                        ? "bg-[var(--pf-card)] ring-2 ring-[var(--pf-primary)]"
                        : "bg-[var(--pf-card)] pf-card-border shadow-[0_1px_3px_rgba(0,0,0,0.02)] hover:bg-[var(--pf-sheet)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSection("style")}
                      className="w-full text-left p-3.5 flex items-center justify-between cursor-pointer"
                    >
                      <div>
                        <span className={`pf-fs-12 font-medium block transition-colors ${
                          openSection === "style" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-45)]"
                        }`}>
                          表盘样式
                        </span>
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] mt-0.5">
                          {selectedStyle}
                        </h4>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`pf-fs-12 font-medium px-2 py-0.5 rounded-full transition-colors ${
                          openSection === "style" ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "text-[var(--pf-i-35)]"
                        }`}>
                          {`${styleOptions.length} 种样式`}
                        </span>
                        <div className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform duration-300 ${
                          openSection === "style" ? "rotate-180 text-[var(--pf-primary)]" : "text-[var(--pf-i-30)]"
                        }`}>
                          <CaretDown className="w-4 h-4 stroke-[2.2]" />
                        </div>
                      </div>
                    </button>

                    {openSection === "style" && (
                      <div className="px-4.5 pb-4 pt-1 border-t border-[var(--pf-bd-5)] animate-in fade-in slide-in-from-top-2 duration-200">
                        <div data-rb="y" className="max-h-[200px] overflow-y-auto no-scrollbar flex flex-col gap-1 py-1">
                          {styleOptions.map((st) => {
                            const isSelected = selectedStyle === st;
                            return (
                              <button
                                key={st}
                                type="button"
                                onClick={() => {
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
                                }}
                                className={`w-full py-2 px-3 rounded-xl text-left flex items-center justify-between pf-fs-13 transition-all cursor-pointer ${
                                  isSelected
                                    ? "bg-[var(--pf-primary-solid)] text-white font-semibold"
                                    : "bg-[var(--pf-page)] hover:bg-[var(--pf-elev)] text-[var(--pf-i-80)] font-medium"
                                }`}
                              >
                                <span>{st}</span>
                                {isSelected && <Check className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => setOpenSection(null)}
                          className="w-full mt-1.5 py-1.5 text-center pf-fs-12 font-medium text-[var(--pf-primary)] hover:bg-[var(--pf-primary-5)] rounded-lg transition-colors cursor-pointer"
                        >
                          收起选项
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 卡片 2：主题配色 —— 只有一种配色的表盘/样式不显示这张卡 */}
                  {visibleColors.length >= 2 && (
                  <div
                    id="acc-color"
                    className={`pf-card-border rounded-2xl transition-all duration-300 overflow-hidden ${
                      openSection === "color"
                        ? "bg-[var(--pf-card)] ring-2 ring-[var(--pf-primary)]"
                        : "bg-[var(--pf-card)] pf-card-border shadow-[0_1px_3px_rgba(0,0,0,0.02)] hover:bg-[var(--pf-sheet)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSection("color")}
                      className="w-full text-left p-3.5 flex items-center justify-between cursor-pointer"
                    >
                      <div>
                        <span className={`pf-fs-12 font-medium block transition-colors ${
                          openSection === "color" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-45)]"
                        }`}>
                          主题配色
                        </span>
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] mt-0.5">
                          {selectedColorName}
                        </h4>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`pf-fs-12 font-medium px-2 py-0.5 rounded-full transition-colors ${
                          openSection === "color" ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "text-[var(--pf-i-35)]"
                        }`}>
                          {`${visibleColors.length} 种配色`}
                        </span>
                        <div className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform duration-300 ${
                          openSection === "color" ? "rotate-180 text-[var(--pf-primary)]" : "text-[var(--pf-i-30)]"
                        }`}>
                          <CaretDown className="w-4 h-4 stroke-[2.2]" />
                        </div>
                      </div>
                    </button>

                    {openSection === "color" && (
                      <div className="px-4.5 pb-4 pt-1 border-t border-[var(--pf-bd-5)] animate-in fade-in slide-in-from-top-2 duration-200">
                        <div data-rb="y" className="max-h-[200px] overflow-y-auto no-scrollbar flex flex-col gap-1 py-1">
                          {visibleColors.map((col) => {
                            const isSelected = selectedColorName === col.name;
                            return (
                              <button
                                key={col.name}
                                type="button"
                                onClick={() => {
                                  setDialEditDirty(true);
                                  setSelectedColorName(col.name);
                                }}
                                className={`w-full py-2 px-3 rounded-xl text-left flex items-center justify-between pf-fs-13 transition-all cursor-pointer ${
                                  isSelected
                                    ? "bg-[var(--pf-primary-solid)] text-white font-semibold"
                                    : "bg-[var(--pf-page)] hover:bg-[var(--pf-elev)] text-[var(--pf-i-80)] font-medium"
                                }`}
                              >
                                <span>{col.name}</span>
                                {isSelected && <Check className="w-4 h-4 stroke-[2.5]" />}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => setOpenSection(null)}
                          className="w-full mt-1.5 py-1.5 text-center pf-fs-12 font-medium text-[var(--pf-primary)] hover:bg-[var(--pf-primary-5)] rounded-lg transition-colors cursor-pointer"
                        >
                          收起选项
                        </button>
                      </div>
                    )}
                  </div>
                  )}

                  {/* 卡片 3..N：容器卡片 —— 只渲染当前样式引用的槽位（每个样式有自己的容器集合），下滑可见数量不写死 */}
                  {visibleContainers.map((card, idx) => {
                    // 手风琴 id / key 按槽位定位：切换样式后列表成员变化，按可见下标会串卡
                    const section: AccordionSection = `container-${card.slot ?? idx}`;
                    const isOpen = openSection === section;
                    return (
                      <div
                        key={`container-${card.slot ?? idx}`}
                        id={`acc-container-${card.slot ?? idx}`}
                        className={`pf-card-border rounded-2xl transition-all duration-300 overflow-hidden ${
                          isOpen
                            ? "bg-[var(--pf-card)] ring-2 ring-[var(--pf-primary)]"
                            : "bg-[var(--pf-card)] pf-card-border shadow-[0_1px_3px_rgba(0,0,0,0.02)] hover:bg-[var(--pf-sheet)]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSection(section)}
                          className="w-full text-left p-3.5 flex items-center justify-between cursor-pointer"
                        >
                          <div>
                            <span className={`pf-fs-12 font-medium block transition-colors ${
                              isOpen ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-45)]"
                            }`}>
                              {`小组件 ${idx + 1}｜${card.label}`}
                            </span>
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] mt-0.5">
                              {card.selected}
                            </h4>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`pf-fs-12 font-medium px-2 py-0.5 rounded-full transition-colors ${
                              isOpen ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" : "text-[var(--pf-i-35)]"
                            }`}>
                              {`${card.options.length} 种小组件`}
                            </span>
                            <div className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform duration-300 ${
                              isOpen ? "rotate-180 text-[var(--pf-primary)]" : "text-[var(--pf-i-30)]"
                            }`}>
                              <CaretDown className="w-4 h-4 stroke-[2.2]" />
                            </div>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="px-4.5 pb-4 pt-1 border-t border-[var(--pf-bd-5)] animate-in fade-in slide-in-from-top-2 duration-200">
                            <div data-rb="y" className="max-h-[200px] overflow-y-auto no-scrollbar flex flex-col gap-1 py-1">
                              {card.options.map((con, oi) => {
                                // 选中判定按**动作序号**：两个候选同名时也能各自独立高亮
                                const isSelected =
                                  card.selectedId != null
                                    ? card.ids[oi] === card.selectedId
                                    : card.selected === con;
                                return (
                                  <button
                                    key={card.slot != null ? `${card.slot}:${card.ids[oi] ?? oi}` : `${card.label}:${oi}`}
                                    type="button"
                                    onClick={() => selectContainerAt(card.slot, card.label, oi)}
                                    className={`w-full py-2 px-3 rounded-xl text-left flex items-center justify-between pf-fs-13 transition-all cursor-pointer ${
                                      isSelected
                                        ? "bg-[var(--pf-primary-solid)] text-white font-semibold"
                                        : "bg-[var(--pf-page)] hover:bg-[var(--pf-elev)] text-[var(--pf-i-80)] font-medium"
                                    }`}
                                  >
                                    <span>{con}</span>
                                    {isSelected && <Check className="w-4 h-4 stroke-[2.5]" />}
                                  </button>
                                );
                              })}
                            </div>
                            <button
                              type="button"
                              onClick={() => setOpenSection(null)}
                              className="w-full mt-1.5 py-1.5 text-center pf-fs-12 font-medium text-[var(--pf-primary)] hover:bg-[var(--pf-primary-5)] rounded-lg transition-colors cursor-pointer"
                            >
                              收起选项
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                    </>
                  )}

                </div>
              </div>
              </div>

              {/* 3. 底部固定主按钮「应用」（不透明纯色底 + 原有分隔线） */}
              <div data-pf-bottombar className="absolute bottom-0 left-0 right-0 p-5 safe-bottom-bar bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] flex flex-col pt-3 z-30">
                <button
                  type="button"
                  onClick={handleApplyDialConfig}
                  disabled={isApplying || appliedSuccess}
                  className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-ok-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(0,0,0,0.10)]"
                >
                  {isApplying ? (
                    <>
                      <CircleNotch className="w-5 h-5 animate-spin" />
                      <span>正在同步到手环...</span>
                    </>
                  ) : appliedSuccess ? (
                    <>
                      <Check className="w-5 h-5 stroke-[2]" />
                      <span>已应用至手环</span>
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
