import {
  CaretDown,
  CaretRight,
  DotsThree,
  PencilSimple,
  Plus,
} from "@phosphor-icons/react"
import { useState } from "react"
import type { ReactNode, Ref, UIEventHandler } from "react"
import { BottomBar } from "./BottomBar"
import { PfButton, PfPillButton } from "./Button"
import { BottomSheet, BusyOverlay } from "./ModalSheet"
import { TopBar } from "./TopBar"

/** 作品网格列数：小尺寸手环（宽 ≤220）一行 4 个，其余设备一行 3 个 */
export function worksGridColsForCanvas(
  canvasW?: number | null,
): 3 | 4 {
  return canvasW && canvasW > 0 && canvasW <= 220 ? 4 : 3
}

/** 按列数计算网格 class 与单格最大宽度，保证 3/4 列都能紧凑排满 */
export function worksGridLayout(cols: 3 | 4): {
  gridClass: string
  cellMaxW: number
} {
  const winW = typeof window !== "undefined" ? window.innerWidth : 393
  const availW = Math.min(winW, 430) - 28
  if (cols === 4) {
    const gap = 10
    return {
      gridClass: "grid grid-cols-4 items-start gap-x-2.5 gap-y-3.5",
      cellMaxW: Math.max(60, Math.floor((availW - 3 * gap) / 4) - 4),
    }
  }
  const gap = 12
  return {
    gridClass: "grid grid-cols-3 items-start gap-x-3 gap-y-4",
    cellMaxW: Math.max(84, Math.floor((availW - 2 * gap) / 3) - 4),
  }
}

const DEVICE_LABEL_BY_CANVAS: Record<string, string> = {
  "432x514": "红米手表 5",
  "336x480": "小米手环 9 Pro",
  "212x520": "小米手环 10",
  "192x490": "小米手环 9",
  "466x466": "圆形手表",
}

const DEVICE_LABEL_BY_CODE: Record<string, string> = {
  O65: "红米手表 5",
  N67: "小米手环 9 Pro",
  O66: "小米手环 10",
  N66: "小米手环 9",
}

/** 由画布尺寸或设备代号解析设备名，用作「不支持作品」的分组标题 */
export function deviceLabelForCanvas(
  w?: number | null,
  h?: number | null,
  fallbackDevice?: string | null,
): string {
  if (w && h) {
    const byCanvas = DEVICE_LABEL_BY_CANVAS[`${w}x${h}`]
    if (byCanvas) return byCanvas
  }
  const device = fallbackDevice?.trim()
  if (device) {
    const match = device
      .toUpperCase()
      .match(/(?:^|[^A-Z0-9])(O65|N67|O66|N66)(?:$|[^A-Z0-9])/)
    if (match && DEVICE_LABEL_BY_CODE[match[1]]) {
      return DEVICE_LABEL_BY_CODE[match[1]]
    }
  }
  if (w && h) return `${w}×${h}`
  return "其他设备"
}

/** 按设备画布尺寸分组；尺寸缺失时退回设备代号，保持作品原始顺序 */
export function groupWorksByDevice<T>(
  items: T[],
  getCanvas: (item: T) => [number, number],
  getDevice?: (item: T) => string | undefined,
): Array<{ key: string; label: string; cols: 3 | 4; items: T[] }> {
  const groups = new Map<
    string,
    { key: string; label: string; cols: 3 | 4; items: T[] }
  >()
  for (const item of items) {
    const canvas = getCanvas(item)
    const w = Number(canvas?.[0]) || 0
    const h = Number(canvas?.[1]) || 0
    const device = getDevice?.(item)?.trim() || ""
    const hasCanvas = w > 0 && h > 0
    const key = hasCanvas ? `${w}x${h}` : device ? `device:${device}` : "unknown"
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        label: deviceLabelForCanvas(
          hasCanvas ? w : null,
          hasCanvas ? h : null,
          device || null,
        ),
        cols: worksGridColsForCanvas(hasCanvas ? w : null),
        items: [],
      }
      groups.set(key, group)
    }
    group.items.push(item)
  }
  return [...groups.values()]
}

export interface CreatorHomePageProps {
  title: string
  heroTitle: string
  heroIcon: ReactNode
  worksIcon: ReactNode
  worksCountLabel: string
  worksBadge?: ReactNode
  onBack: () => void
  onStart: () => void
  onOpenWorks: () => void
  scrollRef?: Ref<HTMLDivElement>
  onScroll?: UIEventHandler<HTMLDivElement>
  animClass?: string
  busy?: string | null
}

/** 制作入口页：主操作大白卡 + 作品入口卡 */
export function CreatorHomePage({
  title,
  heroTitle,
  heroIcon,
  worksIcon,
  worksCountLabel,
  worksBadge,
  onBack,
  onStart,
  onOpenWorks,
  scrollRef,
  onScroll,
  animClass,
  busy,
}: CreatorHomePageProps) {
  return (
    <div
      className={`flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] ${
        animClass ?? ""
      } select-none relative`}
    >
      <TopBar title={title} onBack={onBack} />

      <div className="flex-1 min-h-0 overflow-hidden relative">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          data-rb="y"
          data-rb-always="1"
          className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-10"
        >
          <div className="min-h-full flex flex-col justify-center gap-3.5">
            <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
              <div className="w-12 h-12 rounded-2xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center">
                {heroIcon}
              </div>
              <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight mt-4">
                {heroTitle}
              </h2>
              <button
                type="button"
                onClick={onStart}
                className="mt-4 w-full h-12 rounded-2xl bg-[var(--pf-primary-solid)] text-white pf-fs-16 font-semibold active:scale-[0.99] transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <Plus className="w-5 h-5 stroke-[2.4]" />
                开始制作
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenWorks}
              className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex items-center gap-3.5 active:scale-[0.99] transition-all cursor-pointer shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
            >
              <div className="w-12 h-12 rounded-2xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                {worksIcon}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] leading-snug tracking-tight">
                  我的作品
                </h3>
                <p className="pf-fs-12 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                  {worksCountLabel}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {worksBadge}
                <CaretRight className="w-5 h-5 text-[var(--pf-i-25)] stroke-[2]" />
              </div>
            </button>
          </div>
        </div>
      </div>

      <BusyOverlay text={busy ?? null} />
    </div>
  )
}

export interface WorksGridPageProps {
  title?: string
  animClass?: string
  onBack: () => void
  manageMode: boolean
  onToggleManage: () => void
  canManage: boolean
  scrollRef?: Ref<HTMLDivElement>
  onScroll?: UIEventHandler<HTMLDivElement>
  allSelected: boolean
  onToggleSelectAll: () => void
  selectedCount: number
  selectedSizeText?: string
  onRequestDelete: () => void
  children: ReactNode
  busy?: string | null
  extraOverlay?: ReactNode
  unsupportedCount?: number
  unsupportedContent?: ReactNode
  emptyCurrentLabel?: string
}

/** 作品网格页，管理态带底部选择栏 */
export function WorksGridPage({
  title = "我的作品",
  animClass,
  onBack,
  manageMode,
  onToggleManage,
  canManage,
  scrollRef,
  onScroll,
  allSelected,
  onToggleSelectAll,
  selectedCount,
  selectedSizeText,
  onRequestDelete,
  children,
  busy,
  extraOverlay,
  unsupportedCount,
  unsupportedContent,
  emptyCurrentLabel,
}: WorksGridPageProps) {
  const [unsupportedOpen, setUnsupportedOpen] = useState(false)

  return (
    <div
      className={`flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] ${
        animClass ?? ""
      } select-none relative`}
    >
      <TopBar
        title={title}
        onBack={onBack}
        right={
          canManage ? (
            <button
              type="button"
              onClick={onToggleManage}
              className={`-mr-1 h-8 px-3 rounded-full whitespace-nowrap pf-fs-12 font-medium cursor-pointer active:scale-95 transition-all ${
                manageMode
                  ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                  : "bg-[var(--pf-bg-5)] text-[var(--pf-i-70)]"
              }`}
            >
              {manageMode ? "完成" : "管理"}
            </button>
          ) : undefined
        }
      />

      <div className="flex-1 min-h-0 overflow-hidden relative">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          data-rb="y"
          data-rb-always="1"
          className="h-full overflow-y-auto no-scrollbar subpage-top px-3.5 pb-10"
        >
          {children}
          {emptyCurrentLabel ? (
            <p className="py-10 text-center pf-fs-13 font-normal text-[var(--pf-i-40)]">
              {emptyCurrentLabel}
            </p>
          ) : null}
          {unsupportedCount && unsupportedCount > 0 && unsupportedContent ? (
            <div className="mt-4">
              <button
                type="button"
                aria-expanded={unsupportedOpen}
                onClick={() => setUnsupportedOpen((open) => !open)}
                className="w-full py-2.5 px-3 rounded-2xl bg-[var(--pf-bg-4)] flex items-center justify-center gap-1.5 pf-fs-12 font-medium text-[var(--pf-i-50)] active:opacity-70 transition-all cursor-pointer"
              >
                当前设备不支持这些作品（{unsupportedCount}）
                <CaretDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    unsupportedOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
              {unsupportedOpen ? (
                <div className="mt-3">{unsupportedContent}</div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {manageMode && canManage ? (
        <div
          data-pf-bottombar
          className="px-3.5 pt-2.5 safe-bottom-panel bg-[var(--pf-card)] border-t border-[var(--pf-bd-5)] shrink-0 z-30 flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between">
            <PfPillButton variant="secondary" onClick={onToggleSelectAll}>
              {allSelected ? "取消全选" : "全选"}
            </PfPillButton>
            <span className="pf-fs-12 font-normal text-[var(--pf-i-45)]">
              {`已选 ${selectedCount} 项${
                selectedSizeText ? `，${selectedSizeText}` : ""
              }`}
            </span>
          </div>
          <PfButton
            variant="danger"
            size="md"
            fullWidth
            disabled={selectedCount === 0}
            onClick={onRequestDelete}
          >
            {selectedCount > 0 ? `删除（${selectedCount}）` : "删除"}
          </PfButton>
        </div>
      ) : null}

      {extraOverlay}
      <BusyOverlay text={busy ?? null} />
    </div>
  )
}

export interface WorkDetailStorageRow {
  key: string
  label: string
  sizeText: string
  has: boolean
  onClear?: () => void
}

export interface WorkDetailPageProps {
  title: string
  animClass?: string
  onBack: () => void
  scrollRef?: Ref<HTMLDivElement>
  onScroll?: UIEventHandler<HTMLDivElement>
  preview: ReactNode
  statusBanner?: ReactNode
  primaryLabel: string
  primaryIcon?: ReactNode
  primaryDisabled?: boolean
  onPrimaryClick: () => void
  secondaryLabel?: string
  onSecondaryClick: () => void
  storageTitle?: string
  storageTotalText?: string
  storageRows: WorkDetailStorageRow[]
  deleteDisabled?: boolean
  onRequestDelete: () => void
  moreOpen: boolean
  setMoreOpen: (open: boolean) => void
  extraOverlay?: ReactNode
  busy?: string | null
}

/** 作品详情页：居中预览 + 底部主次操作 + 本地占用托盘 */
export function WorkDetailPage({
  title,
  animClass,
  onBack,
  scrollRef,
  onScroll,
  preview,
  statusBanner,
  primaryLabel,
  primaryIcon,
  primaryDisabled = false,
  onPrimaryClick,
  secondaryLabel = "编辑",
  onSecondaryClick,
  storageTitle = "本地占用",
  storageTotalText,
  storageRows,
  deleteDisabled = false,
  onRequestDelete,
  moreOpen,
  setMoreOpen,
  extraOverlay,
  busy,
}: WorkDetailPageProps) {
  return (
    <div
      className={`flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)] ${
        animClass ?? ""
      } select-none relative`}
    >
      <TopBar
        title={title}
        onBack={onBack}
        right={
          <button
            type="button"
            aria-label="更多"
            onClick={() => setMoreOpen(true)}
            className="-mr-1 w-11 h-11 rounded-full flex items-center justify-center text-[var(--pf-i-80)] hover:bg-[var(--pf-bg-5)] active:scale-95 transition-all cursor-pointer"
          >
            <DotsThree weight="bold" className="w-6 h-6" />
          </button>
        }
      />

      <div className="flex-1 min-h-0 overflow-hidden relative">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          data-rb="y"
          data-rb-always="1"
          className="h-full overflow-y-auto no-scrollbar subpage-top px-6 pb-28 flex flex-col"
        >
          <div className="flex-1 flex flex-col items-center justify-center gap-5 py-4">
            {preview}
            {statusBanner}
          </div>
        </div>
      </div>

      <BottomBar>
        <button
          type="button"
          disabled={primaryDisabled}
          onClick={onPrimaryClick}
          className={`flex-1 h-[52px] rounded-full pf-fs-16 font-semibold active:scale-[0.98] transition-all flex items-center justify-center gap-2 ${
            primaryDisabled
              ? "bg-[var(--pf-bg-5)] text-[var(--pf-i-25)]"
              : "bg-[var(--pf-primary-solid)] text-white cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.10)]"
          }`}
        >
          {primaryIcon}
          {primaryLabel}
        </button>
        <button
          type="button"
          onClick={onSecondaryClick}
          className="h-[52px] px-5 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-75)] pf-fs-15 font-medium cursor-pointer active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 shrink-0"
        >
          <PencilSimple className="w-4 h-4 stroke-[2]" />
          {secondaryLabel}
        </button>
      </BottomBar>

      <BottomSheet open={moreOpen} onClose={() => setMoreOpen(false)}>
        <div className="p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
              {storageTitle}
            </h3>
            {storageTotalText ? (
              <span className="pf-fs-12 font-normal text-[var(--pf-i-40)] tabular-nums">
                {storageTotalText}
              </span>
            ) : null}
          </div>

          {storageRows.length > 0 ? (
            <div className="flex flex-col divide-y divide-[var(--pf-bd-5)]">
              {storageRows.map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between h-11 gap-3"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="pf-fs-13 font-semibold text-[var(--pf-i-70)] truncate">
                      {row.label}
                    </span>
                    <span className="pf-fs-12 font-normal text-[var(--pf-i-35)] tabular-nums shrink-0">
                      {row.sizeText}
                    </span>
                  </div>
                  {row.has ? (
                    row.onClear ? (
                      <PfPillButton
                        variant="secondary"
                        onClick={row.onClear}
                        className="shrink-0"
                      >
                        清理
                      </PfPillButton>
                    ) : null
                  ) : (
                    <span className="pf-fs-12 font-normal text-[var(--pf-i-20)] shrink-0">
                      无
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : null}

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              disabled={deleteDisabled}
              onClick={() => {
                setMoreOpen(false)
                onRequestDelete()
              }}
              className={`h-11 rounded-2xl pf-fs-14 font-medium active:scale-[0.99] transition-all ${
                deleteDisabled
                  ? "bg-[var(--pf-bg-5)] text-[var(--pf-i-25)]"
                  : "bg-[var(--pf-danger-8)] text-[var(--pf-danger)] cursor-pointer"
              }`}
            >
              删除作品
            </button>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              className="h-11 rounded-2xl bg-[var(--pf-bg-5)] pf-fs-14 font-medium text-[var(--pf-i-65)] cursor-pointer active:scale-[0.99] transition-all"
            >
              取消
            </button>
          </div>
        </div>
      </BottomSheet>

      {extraOverlay}
      <BusyOverlay text={busy ?? null} />
    </div>
  )
}
