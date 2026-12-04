import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import developerAvatar from "./assets/developer-avatar.png";
import appIcon from "./assets/app-icon.png";
import afdianIcon from "./assets/afdian-icon.svg";
import wp01 from "./assets/wallpapers/wp-01.svg";
import wp02 from "./assets/wallpapers/wp-02.svg";
import wp03 from "./assets/wallpapers/wp-03.svg";
import wp04 from "./assets/wallpapers/wp-04.svg";
import wp05 from "./assets/wallpapers/wp-05.svg";
import wp06 from "./assets/wallpapers/wp-06.svg";
import wp07 from "./assets/wallpapers/wp-07.svg";
import wp08 from "./assets/wallpapers/wp-08.svg";
import wp09 from "./assets/wallpapers/wp-09.svg";
import wp10 from "./assets/wallpapers/wp-10.svg";
import wp11 from "./assets/wallpapers/wp-11.svg";
import wp12 from "./assets/wallpapers/wp-12.svg";
import DialPreviewFrame, { AppIconFrame, previewCornerRadius, previewImageScale } from "./DialPreviewFrame";
import {
  invoke,
  listen,
  bytesToB64,
  b64ToBytes,
  b64ToDataUrl,
  dataUrlToB64,
  sniffImageMime,
  isPhotoDialBinSummary,
  normalizeWfList,
  frameSizeFor,
  DEMO_SCREEN,
  type CloudDevice,
  type WfListItem,
  type ArchiveEntry,
  type ArchiveData,
  type SavedPhoto,
  type BinStyleSection,
  type LayerModelDoc,
  type ScreenInfo,
  type PhotoCrop,
  setInstallBackLock,
  setKeepScreenOn,
  openWebViewSettings,
  androidWebViewMajor,
  appUpdateCheck,
  appUpdateDownload,
  appUpdateInstall,
  type AppUpdateCheck,
  type GenConfig,
  type GenColorEntry,
  type GenNumCtl,
  type GenParams,
  type GenPhoto,
  type GenPlan,
  defaultGenParams,
  genericGenPlan,
  genSolidDefaultColor,
  genRefFrameOf,
  genLocksOf,
  applyGenLocks,
  resolveCtl,
  rotateVec,
  randomWatchfaceId,
  isValidWatchfaceId,
  formatBytes,
  type LocalPayloadProbe,
  type MarketFace,
  type MarketPreviewPackage,
  type MarketBanner,
  type MarketList
} from "./tauri";
import { PHOTO_ACCEPT } from "./mediaSource";
import { drawClampedBlur } from "./canvasBlur";
import { DragSlider, GenCustomColorPanel, GenSlider } from "./Slider";
import VideoWatchface from "./VideoWatchface";
import DepthWatchface from "./DepthWatchface";
import { InstallSheet, FlipToggleRow, type InstallSheetPhase } from "./components";
import { FlapRescueSheet } from "./components/FlapRescueSheet";
import MarketFilterPopover from "./components/MarketFilterPopover";
import { MarketPreviewPicker } from "./components/MarketPreviewPicker";
import { OnboardingGuideWizard } from "./components/OnboardingGuideWizard";
import { useFitnessAppStatus } from "./components/useFitnessAppStatus";
import SpotlightTour, { type SpotlightStep } from "./SpotlightTour";
import { readScroll, resetScroll, useScrollMemory } from "./useScrollMemory";
import {
  applyTheme,
  readThemeMode,
  saveThemeMode,
  watchSystemTheme,
  type ThemeMode
} from "./theme";
import {
  applyFontSize,
  readFontSizeMode,
  saveFontSizeMode,
  type FontSizeMode
} from "./font";
import {
  Lightning, CaretRight, FolderOpen, Check, House, SlidersHorizontal, Watch,
  CircleNotch, CaretLeft, X, ArrowsClockwise, Flame, Heart,
  Footprints, CaretDown, Plus, GearSix, ArrowSquareOut,
  Info, ShieldCheck, FileText, Scroll, Code, DotsThree, ArrowClockwise,
  ArrowCounterClockwise, MagnifyingGlassPlus, MagnifyingGlass, SunDim, Palette, Drop, IconContext,
  LockSimple, VideoCamera, Images, Stack,
  User, Storefront, Copy, CopySimple, CrownSimple,
  Package, WarningCircle
} from "@phosphor-icons/react";

/** 已购列表的设备型号简写：避免长设备名或双设备并排时挤占空间（如 小米手环 9 Pro / 10 Pro → Mi9P/Mi10P） */
function formatShortDeviceLabel(raw: string): string {
  const parts = raw
    .split(/[/、|｜,+]+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return raw;

  let lastSeries: "Mi" | "RW" | "MiS" | "vW" | "" = "";

  const shortenOne = (name: string): string => {
    const s = name.replace(/\s+/g, " ").trim();
    let m: RegExpMatchArray | null;
    if ((m = s.match(/(?:小米|Xiaomi)?\s*(?:智能)?(?:手环|Smart\s*Band|Band)\s*(\d+)\s*Pro/i))) {
      lastSeries = "Mi";
      return `Mi${m[1]}P`;
    }
    if ((m = s.match(/(?:小米|Xiaomi)?\s*(?:智能)?(?:手环|Smart\s*Band|Band)\s*(\d+)/i))) {
      lastSeries = "Mi";
      return `Mi${m[1]}`;
    }
    if ((m = s.match(/(?:红米|REDMI|Redmi)\s*(?:手表|Watch)\s*(\d+)\s*(?:青春版|Lite)/i))) {
      lastSeries = "RW";
      return `RW${m[1]}L`;
    }
    if ((m = s.match(/(?:红米|REDMI|Redmi)\s*(?:手表|Watch)\s*(\d+)/i))) {
      lastSeries = "RW";
      return `RW${m[1]}`;
    }
    if ((m = s.match(/(?:小米|Xiaomi)\s*(?:手表|Watch)\s*S(\d+)/i))) {
      lastSeries = "MiS";
      return `MiS${m[1]}`;
    }
    if (/iQOO\s*WATCH\s*GT\s*2/i.test(s)) return "iQGT2";
    if (/iQOO\s*WATCH\s*GT/i.test(s)) return "iQGT";
    if (/iQOO\s*WATCH/i.test(s)) return "iQW";
    if (/vivo\s*WATCH\s*GT\s*2/i.test(s)) return "vGT2";
    if (/vivo\s*WATCH\s*GT/i.test(s)) return "vGT";
    if ((m = s.match(/vivo\s*WATCH\s*(\d+)/i))) {
      lastSeries = "vW";
      return `vW${m[1]}`;
    }
    // 组合名称后半段省略系列名时的兜底（如 "小米手环 9 Pro / 10 Pro"、"红米手表 5 / 6"）
    if ((m = s.match(/^(\d+)\s*Pro$/i))) {
      const prefix = lastSeries || "Mi";
      return `${prefix}${m[1]}P`;
    }
    if ((m = s.match(/^(\d+)\s*(?:青春版|Lite)$/i))) {
      const prefix = lastSeries || "RW";
      return `${prefix}${m[1]}L`;
    }
    if ((m = s.match(/^(\d+)$/)) && lastSeries) {
      return `${lastSeries}${m[1]}`;
    }
    if ((m = s.match(/^S(\d+)$/i))) {
      lastSeries = "MiS";
      return `MiS${m[1]}`;
    }
    return s;
  };

  return Array.from(new Set(parts.map(shortenOne))).join("/");
}

/** 归类为整洁简短的标准设备名（去掉蓝牙后缀如 NFC版 / 陶瓷版 / (2)，避免管理页被截出省略号） */
function formatCleanDeviceName(name?: string | null, model?: string | null): string {
  const src = `${name || ""} ${model || ""}`.replace(/\s+/g, " ").trim();
  if (!src) return "未知设备";
  const rules: Array<[RegExp, string]> = [
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*10\s*pro/i, "小米手环 10 Pro"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*9\s*pro|\bm2402|\bn67\b/i, "小米手环 9 Pro"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*8\s*pro|\bm2333|\bm67\b/i, "小米手环 8 Pro"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*10\b|\bm2457|\bo62\b/i, "小米手环 10"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*9\b|\bm2345|\bn62\b/i, "小米手环 9"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*8\b|\bm2239/i, "小米手环 8"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*6\b|\bm2445|\bxmrw6\b/i, "红米手表 6"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*5\s*(?:青春版|lite)/i, "红米手表 5 青春版"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*5\b|\bm2428|\bxmrw5\b/i, "红米手表 5"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*4\b|\bm2315/i, "红米手表 4"],
    [/(?:小米|xiaomi)\s*(?:手表|watch)\s*s4\b/i, "小米手表 S4"],
    [/(?:小米|xiaomi)\s*(?:手表|watch)\s*s3\b/i, "小米手表 S3"],
    [/iqoo\s*watch\s*gt\s*2/i, "iQOO Watch GT 2"],
    [/iqoo\s*watch\s*gt/i, "iQOO Watch GT"],
    [/vivo\s*watch\s*gt\s*2/i, "vivo Watch GT 2"],
    [/vivo\s*watch\s*gt/i, "vivo Watch GT"]
  ];
  for (const [re, label] of rules) {
    if (re.test(src)) return label;
  }
  const cleaned = (name || model || "")
    .replace(/\s*(?:NFC版?|陶瓷版?|标准版?|蓝牙版?|eSIM版?)/gi, "")
    .replace(/\s*[（(]\d+[)）]\s*$/g, "")
    .trim();
  return cleaned || (name || model || "未知设备");
}

/**
 * AstroBox 设备代号 → 展示名。
 *
 * 服务端有一份同样内容的 `model_display_name`（生成接口文案用）；这里是给本地 toast 用的。
 * **加机型时两边一起加**——服务端那份在 `server/src/market.rs` 的 `MODEL_RULES`。
 */
const DEVICE_CODE_LABELS: Record<string, string> = {
  xmb9p: "小米手环 9 Pro",
  xmb10p: "小米手环 10 Pro",
  xmb11: "小米手环 11",
  xmb10: "小米手环 10",
  xmb9: "小米手环 9",
  xmrw5: "红米手表 5",
  xmrw6: "红米手表 6"
};

/** 代号 → 展示名；认不出回落到「当前设备」（只用于文案，不参与任何匹配） */
const deviceCodeLabel = (code?: string | null) =>
  (code && DEVICE_CODE_LABELS[code]) || "当前设备";

/**
 * 画一条圆角矩形路径（预览画布用；`roundRect` 是 Chrome 99+，旧内核走这条兜底）
 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

/** 大小写不敏感地比较两个 #RRGGBB */
function sameHexColor(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}

/** 层卡片/浮层上的短标签：背景照片 → 背景，相框内照片 → 相框内 */
function genSlotLabel(photo: GenPhoto, count: number) {
  const s = (photo.label || "").replace(/照片|图片/g, "").trim();
  if (s) return s;
  if (count === 1) return "照片";
  return photo.base === "frame" ? "相框内" : "背景";
}

/**
 * 色板（纯色预设 / 相框色号共用同一个组件，保证两处观感完全一致）。
 *
 * - 8 列网格，圆球尺寸一致；
 * - 容器可滚 + 吃掉 overscroll：颜色多时能滚，且不会带着整页跑；
 * - 内边距给选中环留位置，避免环被容器裁掉（之前横向滚动条切掉了球顶）；
 * - 每个球逐个弹出（延迟递增），像一串珠子被弹开，不是「啪」地一下全出来。
 */
function GenSwatchGrid(props: {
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
const LEGAL_BASE = "https://api.hobjl-shop.top";

/** App 备案号（工信部要求：在 App 显著位置标明编号，并链接备案管理系统） */
const APP_BEIAN_NO = "粤ICP备2026135374号-2A";
const BEIAN_URL = "https://beian.miit.gov.cn/";

/**
 * 页面状态：停在那里画哪一屏。和下面的路由表分工不同 ——
 * 路由表说「用户能停在哪」（几条路、落在哪个 Tab、要不要恢复），这里说「停在那儿渲染什么」。
 * 路由表里每一行的 step 必须是这里的值（ROUTES 用 satisfies 卡着），写错名字编译就报错。
 * 安装过程不再占页面：统一由底部 <InstallSheet /> 浮层呈现（进度 → 成功 → 自动收起）。
 */
/** 剩余时间口语化：45 秒 / 2 分 30 秒 / 超过 1 小时。按 5 秒取整，免得数字一直跳。 */
function formatEta(seconds: number): string {
  const rounded = Math.max(5, Math.ceil(seconds / 5) * 5);
  if (rounded < 60) return `${rounded} 秒`;
  if (rounded >= 3600) return "超过 1 小时";
  const minutes = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
}

type FlowStep = "welcome" | "vivo_scan" | "login" | "device_select" | "main" | "paid_bind" | "paid_dials" | "connect_help" | "onboarding_guide" | "dial_edit" | "about_app" | "about_developer" | "open_source_licenses" | "install_confirm" | "photo_generator" | "settings_account" | "settings_device" | "settings_appearance" | "market_detail" | "video_watchface" | "depth_watchface" | "photo_templates";

/** 逐包更新状态（服务端 packages + App 安装快照逐包比较后补上 needs_update/new） */
interface PaidPackageStatus {
  file_id: string;
  file_name?: string;
  watchface_id?: string | null;
  version?: string | null;
  /** bin（小米）/ rpk（vivo） */
  format?: "bin" | "rpk" | string;
  needs_update?: boolean;
  new?: boolean;
}

/** 付费资源（服务端 /v1/me 的返回，只含有包体的设备行） */
interface PaidVariant {
  variant_id: string;
  name: string;
  device_models: string[];
  screen: [number | null, number | null];
  /** xiaomi / vivo（老服务端没有这个字段，按包体扩展名兜底） */
  vendor?: "xiaomi" | "vivo" | string;
  latest_version: string | null;
  /** 最新版本的**整行内容指纹**（老口径；新逻辑优先用 packages 逐包比较） */
  latest_sha?: string | null;
  /** 最新版每个包的指纹与逐包更新状态 */
  packages?: PaidPackageStatus[];
  /** 真正需要下载/安装的包（变化或新增）；更新时默认只勾这些 */
  update_file_ids?: string[];
  /** 下面三个由 App 侧（paid_list 命令）按本机安装记录补上 */
  installed?: boolean;
  installed_version?: string | null;
  has_update?: boolean;
}
interface PaidProduct {
  product_id: string;
  name: string;
  variants: PaidVariant[];
}

/**
 * `paid_list` 的响应（服务端 `/v1/me` 原样返回）：
 * 除了已购资源，还带一条「我是谁」——账号页要显示爱发电身份给卖家认人。
 * 老服务端没有 `afdian` 段，所以是可选。
 */
interface PaidListResponse {
  products?: PaidProduct[];
  afdian?: { user_id?: string; name?: string } | null;
  /** 会员档位（老服务端没有这段）：top = 尊享/金主，basic = 轻悦；口径是历史上买过就算
   *  `name` 是具体称呼（尊享 / 金主 / 轻悦）；老服务端没有，按 tier 兜底 */
  member?: { is_member?: boolean; tier?: "top" | "basic" | null; name?: string | null } | null;
}

/** 一个版本里的包体（`paid_latest_file` 的 files 项；勾选安装用 file_id） */
interface PaidFile {
  file_id: string;
  file_name?: string;
  size?: number;
  watchface_id?: string | null;
  version?: string | null;
}

/** 本机安装记录（`paid_installs_get`）：某个设备行上次装的是哪个版本 + 装出来的表盘 id */
interface PaidInstallRecord {
  product_id: string;
  variant_id: string;
  version: string;
  sha: string;
  dials: string[];
  at: number;
}

interface DeviceItem {
  id: string;
  name: string;
  model: string;
  /** 电量：未连接设备时拿不到真值 → null（界面显示 --%） */
  battery: number | null;
  /** 设备品牌：缺省当小米（兼容旧数据）；vivo 设备只在本机存在，不来自小米云端 */
  brand?: "xiaomi" | "vivo";
}

interface InstalledDial {
  id: string;
  name: string;
  isCurrent: boolean;
  isPhotoDial?: boolean;
}

interface InstalledQuickApp {
  packageName: string;
  name: string;
  version?: string;
  /** 集市快应用条目：带上它就按集市卸载，顺带清掉本机安装记录 */
  marketApp?: MarketFace;
}

const MOCK_DEVICES: DeviceItem[] = [
  // id 就是蓝牙地址（真机也是这么用的）：演示态写成 MAC 形状，界面上的地址行才是真样式
  { id: "74:FB:17:AD:FF:A6", name: "Xiaomi 手环 10", model: "主力设备", battery: 78 },
  { id: "3C:AF:B7:F4:C6:75", name: "Xiaomi 手环 9 Pro", model: "备用", battery: 45 },
  { id: "E8:E6:09:10:46:FD", name: "Redmi Watch 5", model: "家庭", battery: 92 }
];

/** 管理页的「视频表盘 ID → 本地作品」映射（一个作品可能对应多个历史成品 ID） */
type VideoDialProject = {
  id: string;
  title?: string;
  style_id?: string;
  style_name?: string;
  canvas_w?: number;
  canvas_h?: number;
  preview_b64?: string;
  preview_composited?: boolean;
  preview_url?: string;
};

const LARGE_STYLES = [
  "亮屏-玻璃拟物", "亮屏-极简线条", "亮屏-像素怀旧", "亮屏-数字排版",
  "亮屏-赛博霓虹", "亮屏-钛金质感", "息屏常显-极暗", "息屏常显-空心字",
  "息屏常显-单色红", "息屏常显-单色绿", "节电夜览-微光"
];

// 选项文案统一为「配色 1 / 配色 2 ...」，不使用色名与色板色块
const LARGE_COLORS = [
  { name: "配色 1", hex: "#4361EE" },
  { name: "配色 2", hex: "#22252A" },
  { name: "配色 3", hex: "#D4973B" },
  { name: "配色 4", hex: "#4D8B6F" },
  { name: "配色 5", hex: "#9EABB8" },
  { name: "配色 6", hex: "#E85D04" },
  { name: "配色 7", hex: "#7209B7" },
  { name: "配色 8", hex: "#E63946" },
  { name: "配色 9", hex: "#2D6A4F" },
  { name: "配色 10", hex: "#DDBEA9" },
  { name: "配色 11", hex: "#1D3557" },
  { name: "配色 12", hex: "#70C1B3" }
];

const LARGE_CONTAINERS_TOP = [
  "玻璃-细", "玻璃-粗", "普通-中", "无边框",
  "胶囊微光", "金属磨砂", "线条镂空", "双层重叠",
  "圆角矩阵", "极简单行", "色块底板"
];

const LARGE_CONTAINERS_BOTTOM = [
  "玻璃-细", "玻璃-粗", "普通-中", "无边框",
  "三段切分", "大圆角卡", "双环仪表", "独立卡片",
  "心率优先", "能量环形", "步数进度"
];

// 多达 10+ 张正方形高精壁纸库预设（离线：本地渐变占位素材，不联网）
const INITIAL_WALLPAPERS = [
  wp01, wp02, wp03, wp04, wp05, wp06,
  wp07, wp08, wp09, wp10, wp11, wp12
];

/**
 * 编辑页的一张「容器 N - 槽位名」卡片。
 * 卡片数量**跟着模型里的可编辑槽位走**（有几个槽位就几张，不写死两个、不限两个）。
 */
interface ContainerCard {
  /** 模型里的槽位序号（演示态没有真实槽位 → null，只做界面预览） */
  slot: number | null;
  /** 槽位名（顶部槽位 / 底部数据槽 / 槽位 N） */
  label: string;
  /** 候选文案（界面显示这一列；重名时会带「(2)」这种后缀） */
  options: string[];
  /** 候选对应的真实动作序号（与 options 一一对应，下发用；演示态为空） */
  ids: number[];
  /**
   * 当前选中的候选**动作序号**——容器的身份只认它，不认名字：
   * .bin 里两个不同动作可以同名（内容不同），按名字会「一起选中」且选中的那个下发不出去。
   */
  selectedId: number | null;
  /** 当前选中的文案（只用于显示） */
  selected: string;
  /**
   * 用户是否**点过**这张卡片。下发判据是它，而不是「选中的是不是默认项」——
   * 列表第一项就是该槽位的默认项，用「等于默认项＝没改动」会让**第一项永远发不出去**
   * （2026-10-07 用户报的「第一个怎么点都应用不上」就是这么来的）。
   */
  touched: boolean;
}

/**
 * 候选名字去重：同一个槽位里出现重复名字时，给第 2、3… 个加「(2)」「(3)」后缀。
 * 为什么需要：文件里两个候选同名时界面完全分不清谁是谁（身份仍走动作序号，这里只管看得见）。
 */
function dedupeNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    let label = n;
    let k = 1;
    while (used.has(label)) {
      k += 1;
      label = `${n} (${k})`;
    }
    used.add(label);
    return label;
  });
}

/**
 * 槽位名：模型里的槽位（SlotModel）只有序号没有名字 → 前两个沿用设计稿的
 * 「顶部槽位 / 底部数据槽」，其余按序号给通用名（槽位 3、槽位 4 …）。
 */
function slotLabelFor(order: number): string {
  if (order === 0) return "顶部槽位";
  if (order === 1) return "底部数据槽";
  return `槽位 ${order + 1}`;
}

/** 演示态（未连接设备 / 浏览器预览）的两张容器卡片：与设计稿的默认选择完全一致 */
const DEMO_CONTAINERS: ContainerCard[] = [
  { slot: null, label: "顶部槽位", options: LARGE_CONTAINERS_TOP, ids: [], selectedId: null, selected: LARGE_CONTAINERS_TOP[0], touched: false },
  { slot: null, label: "底部数据槽", options: LARGE_CONTAINERS_BOTTOM, ids: [], selectedId: null, selected: LARGE_CONTAINERS_BOTTOM[1], touched: false }
];

/** 快应用图标占位（浏览器预览用）：纯色圆角方块 + 首字 */
const demoAppIcon = (bg: string, ch: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="22" fill="${bg}"/><text x="48" y="63" font-size="40" font-family="-apple-system,sans-serif" font-weight="600" fill="#fff" text-anchor="middle">${ch}</text></svg>`
  )}`;

/** 快应用列表的一句话简介：取完整简介（已去群号/链接）的第一句，最多 42 字 */
function marketAppBrief(desc?: string | null): string {
  const s = (desc || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const first = s.split(/[。！？!?]/)[0] || s;
  return first.length > 42 ? `${first.slice(0, 42)}…` : first;
}


const DEMO_MARKET_APPS: MarketFace[] = [
  {
    id: "demo_app_1", variantId: "demo_v_1", name: "节拍器",
    description: "可调速的节拍器，支持重音和震动提示，适合练琴和节奏训练。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#d97757", "节"),
    restype: "quickapp", author: "Zeora315", appVersion: "1.2.0", appVersionCode: 12, size: 180224
  },
  {
    id: "demo_app_2", variantId: "demo_v_2", name: "进制转换器",
    description: "二进制、八进制、十进制、十六进制相互转换，支持大数。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#4f7a6a", "进"),
    restype: "quickapp", author: "DDlhy", appVersion: "1.0.0", appVersionCode: 3, size: 20480,
    installed: true
  },
  {
    id: "demo_app_3", variantId: "demo_v_3", name: "2048N",
    description: "经典 2048 数字合并游戏，支持手势滑动与最高分记录。",
    tags: ["游戏"], screen: [212, 520], coverUrl: demoAppIcon("#c9a227", "2"),
    restype: "quickapp", author: "CJackHwang", appVersion: "2.1.0", appVersionCode: 21, size: 111616,
    has_update: true
  },
  {
    id: "demo_app_4", variantId: "demo_v_4", name: "矩阵计算器",
    description: "矩阵加减乘、转置、行列式与求逆，理工科随手腕计算。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#5b6bd6", "矩"),
    restype: "quickapp", author: "jes-benjamin", appVersion: "1.4.2", appVersionCode: 14, size: 171008
  },
  {
    id: "demo_app_5", variantId: "demo_v_5", name: "羊了个羊",
    description: "层层消除的休闲小游戏，一关比一关难。",
    tags: ["游戏"], screen: [212, 520], coverUrl: demoAppIcon("#3f8f5b", "羊"),
    restype: "quickapp", author: "HazeNoTea", appVersion: "1.0.3", appVersionCode: 3, size: 187392
  },
  {
    id: "demo_app_6", variantId: "demo_v_6", name: "ATRI",
    description: "基于 ATRI 主题的互动小应用，包含立绘与剧情片段。",
    tags: ["其他"], screen: [212, 520], coverUrl: demoAppIcon("#b2567a", "A"),
    restype: "quickapp", author: "liuyuze61", appVersion: "2.0.0", appVersionCode: 20, size: 4513792
  },
  {
    id: "demo_app_7", variantId: "demo_v_7", name: "腕上词典",
    description: "离线英汉词典，支持模糊匹配与生词本。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#6b5b8a", "词"),
    restype: "quickapp", author: "pcai7296", appVersion: "1.1.0", appVersionCode: 11, size: 2010112
  },
  {
    id: "demo_app_8", variantId: "demo_v_8", name: "天空消消乐",
    description: "三消玩法，支持连锁消除与道具，适合碎片时间。",
    tags: ["游戏"], screen: [212, 520], coverUrl: demoAppIcon("#4a8fb5", "消"),
    restype: "quickapp", author: "HazeNoTea", appVersion: "1.0.5", appVersionCode: 5, size: 209920
  }
];

/** 容器卡片的展开态：一个卡片一个（`container-<下标>`） */
type AccordionSection = "style" | "color" | `container-${number}` | null;

/** 读取本地持久化开关（无 localStorage / 无值时退回默认值） */
function readStoredFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

/** 写入本地持久化开关 */
function storeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* 忽略：无 localStorage 时只在内存生效 */
  }
}

/** 读取本地持久化的字符串列表（无 localStorage / 坏数据一律当空） */
function readStoredList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const arr = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 写入本地持久化的字符串列表（失败静默：无 localStorage 时只在内存生效） */
function storeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* 忽略 */
  }
}

/** 「稍后」记住的版本（同一版本静默 24 小时，强制更新不受限） */
const APP_UPDATE_SNOOZE_KEY = "panfang.updateSnoozed";
const APP_UPDATE_SNOOZE_MS = 24 * 3600 * 1000;

/** 视频表盘首次进入的使用说明：点过「我已知晓」后不再弹 */
const VIDEO_NOTICE_ACK_KEY = "panfang.videoNoticeAck.v1";

function readUpdateSnooze(): { version: string; at: number } | null {
  try {
    const raw = localStorage.getItem(APP_UPDATE_SNOOZE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { version?: unknown; at?: unknown };
    if (typeof v.version !== "string" || typeof v.at !== "number") return null;
    return { version: v.version, at: v.at };
  } catch {
    return null;
  }
}

function snoozeUpdate(version: string | undefined) {
  if (!version) return;
  try {
    localStorage.setItem(APP_UPDATE_SNOOZE_KEY, JSON.stringify({ version, at: Date.now() }));
  } catch {
    /* 存不下就本次会话生效，下次开屏会再弹一次 */
  }
}

// ================= 页面栈 / 页面恢复（逐级返回 + 退出 App 后回到上次页面） =================

/** 主界面 Tab（与 activeTab 同口径） */
type TabKey = "home" | "market" | "manage" | "settings";

/**
 * 一级页的标题（首页没有大标题，只有设备胶囊）。
 * 标题渲染在全局顶栏里：初始在内容流的 68px 处、32px 大标题；往上滚时缩小并滑到顶部居中。
 */
const TAB_TITLES: Record<TabKey, string | null> = {
  home: null,
  market: "集市",
  manage: "设备管理",
  settings: "设置",
};

/**
 * 折叠标题的几何口径（参考微信顶栏：标题离状态栏/挖孔留一段，但不把顶栏抬太高）：
 *   顶栏高 82；内容起点 = 顶栏高 + 12 = 94；收起后小标题顶 = 54（19px 字，下沿 73）。
 * 2026-11-24：整体下移 12px，给系统状态栏多留一点距离。
 * 标题只有两态：大标题在起点、小标题在顶部居中；中间不做位移与缩放。
 * 不用 env(safe-area-inset-top)：这台机器的 WebView 会把它报成整个状态栏高度，
 * 叠加后会多出一大截空白（2026-10-30 试过，页面被顶下去太多）。
 */
const HEADER_H = 82;
const TOPBAR_H = "calc(var(--pf-status-bar-h, 38px) + 48px)";
const TITLE_END_TOP = "calc(var(--pf-status-bar-h, 38px) + 12px)";
/** 大标题回归滚动流后，scrollTop 与橡皮筋上推之和超过 44px（迟滞 32px）自动切换为小标题 */
const TITLE_SWITCH_AT = 44;

/**
 * 二级页统一顶栏：渲染在页面滚动容器**外面**（App 根层的绝对定位覆盖层），
 * 因此滚动、overscroll 回弹都不会带走它。内容顶部由 subpage-top 留出状态栏 + 56px。
 * 无遮罩 2 层裁切高度纯渐进模糊底 + 左侧返回 + 屏幕正中 17px 标题（与一级页折叠后的小标题同一水平线）。
 */
function SubPageTopBar({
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
const SECONDARY_PAGES: Record<string, { title: string; back: string }> = {
  vivo_scan: { title: "连接 VIVO 手表", back: "welcome" },
  login: { title: "连接小米设备", back: "welcome" },
  settings_appearance: { title: "个性化", back: "main/settings" },
  settings_account: { title: "账号", back: "main/settings" },
  settings_device: { title: "设备与连接", back: "main/settings" },
  connect_help: { title: "怎么连上手环", back: "main/home" },
  onboarding_guide: { title: "使用指引", back: "main/home" },
  paid_bind: { title: "绑定爱发电", back: "main/home" },
  paid_dials: { title: "我的表盘", back: "main/home" },
  photo_templates: { title: "照片表盘", back: "main/home" },
  market_detail: { title: "表盘详情", back: "main/market" },
  install_confirm: { title: "确认安装", back: "main/home" },
  about_app: { title: "关于应用", back: "main/settings" },
  about_developer: { title: "关于开发者", back: "about" },
  open_source_licenses: { title: "开源许可与致谢", back: "about" }
};

/** 界面态持久化的键（登录凭证由 Rust 侧本地文件持久化，这里只存界面） */
const UI_STORE_KEY = "panfang.ui";

/**
 * 已从设备列表移除的设备 id（mac）。
 * 小米账号里的设备删不掉也不该删 —— 这里只记住「列表里别再出现它」；
 * 「重新导入设备列表」会清空这个名单，把账号下的设备重新拉全（用户 2026-10-08 要求）。
 */
const HIDDEN_DEVICES_KEY = "panfang.hiddenDevices";

/**
 * 本机记住的 vivo 设备（扫描发现、连接成功后写入）。
 * vivo 没有云端设备列表，刷新账号设备时不能被冲掉，所以单独存一份。
 * 只记地址与名字，openId 由 Rust 侧按地址保存在应用数据目录，前端不碰。
 */
const VIVO_DEVICES_KEY = "panfang.vivoDevices";

/**
 * 首次启动在首屏选了哪一类手表（"xiaomi" / "vivo"）。
 * 只影响「启动时该不该强制登录」：vivo 不需要小米账号，选过 vivo 且本机有表就允许直接进主界面。
 */
const ONBOARDING_KEY = "panfang.onboarding";

type OnboardingSource = "xiaomi" | "vivo";

function readOnboarding(): OnboardingSource | null {
  try {
    const v = localStorage.getItem(ONBOARDING_KEY);
    return v === "xiaomi" || v === "vivo" ? v : null;
  } catch {
    return null;
  }
}

function storeOnboarding(src: OnboardingSource) {
  try {
    localStorage.setItem(ONBOARDING_KEY, src);
  } catch {
    /* 忽略：无 localStorage 时只在本次会话内生效 */
  }
}

function readVivoDevices(): DeviceItem[] {
  try {
    const raw = localStorage.getItem(VIVO_DEVICES_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(
        (x): x is { id: string; name?: string } =>
          !!x && typeof (x as { id?: unknown }).id === "string"
      )
      .map(x => ({
        id: x.id,
        name: x.name || "vivo 手表",
        model: "vivo 手表",
        battery: null,
        brand: "vivo" as const
      }));
  } catch {
    return [];
  }
}

function storeVivoDevices(list: DeviceItem[]) {
  try {
    localStorage.setItem(
      VIVO_DEVICES_KEY,
      JSON.stringify(
        list
          .filter(d => d.brand === "vivo")
          .map(d => ({ id: d.id, name: d.name }))
      )
    );
  } catch {
    /* 忽略：无 localStorage 时只在本次会话内生效 */
  }
}

/**
 * 路由表 —— 「App 有哪些页面」的唯一真相。
 *
 * 加一个页面 = 在这里加一行；下面三样都从这张表长出来，不用再各记一遍：
 *   step     渲染哪一屏（必须是 FlowStep 里的值，写错名字编译就报错）
 *   tab      停在哪一栏（底部 Tab 高亮、顶栏大标题都看它）
 *   persist  退到后台 / 重启后允不允许恢复到这一页；false = 瞬时过程，回来退回进来之前那一页
 */
const ROUTES = {
  welcome: { step: "welcome", tab: "home", persist: true },
  "vivo-scan": { step: "vivo_scan", tab: "home", persist: false },
  login: { step: "login", tab: "home", persist: true },
  devices: { step: "device_select", tab: "home", persist: true },
  paid: { step: "paid_bind", tab: "home", persist: true },
  "paid/dials": { step: "paid_dials", tab: "home", persist: true },
  "photo-templates": { step: "photo_templates", tab: "home", persist: true },
  "settings/account": { step: "settings_account", tab: "settings", persist: true },
  "settings/device": { step: "settings_device", tab: "settings", persist: true },
  "settings/appearance": { step: "settings_appearance", tab: "settings", persist: true },
  "connect-help": { step: "connect_help", tab: "home", persist: true },
  guide: { step: "onboarding_guide", tab: "home", persist: true },
  // 安装本身不再占路由（底部浮层呈现）；确认页仍是页面，重启后回到进来之前那一页
  "install-confirm": { step: "install_confirm", tab: "home", persist: false },
  "dial-edit": { step: "dial_edit", tab: "manage", persist: true },
  generator: { step: "photo_generator", tab: "manage", persist: true },
  video: { step: "video_watchface", tab: "home", persist: true },
  depth: { step: "depth_watchface", tab: "home", persist: true },
  about: { step: "about_app", tab: "settings", persist: true },
  "about/developer": { step: "about_developer", tab: "settings", persist: true },
  "about/licenses": { step: "open_source_licenses", tab: "settings", persist: true },
  // 集市表盘详情：从集市列表进来，重启后回集市列表
  "market/item": { step: "market_detail", tab: "market", persist: false },
  "main/home": { step: "main", tab: "home", persist: true },
  "main/market": { step: "main", tab: "market", persist: true },
  "main/manage": { step: "main", tab: "manage", persist: true },
  "main/settings": { step: "main", tab: "settings", persist: true }
} as const satisfies Record<string, { step: FlowStep; tab: TabKey; persist: boolean }>;

const ROUTE_LOOKUP: Partial<Record<string, { step: FlowStep; tab: TabKey }>> = ROUTES;

/** 路由字符串 → 页面状态（恢复与返回时用）；认不出的路由一律回首页 */
function parseRoute(route: string): { step: FlowStep; tab: TabKey } {
  const hit = ROUTE_LOOKUP[route];
  return hit ? { step: hit.step, tab: hit.tab } : { step: "main", tab: "home" };
}

/** 已知路由集合（持久化恢复白名单）：从表里推，不再手抄一份 */
const KNOWN_ROUTES: string[] = Object.entries(ROUTES)
  .filter(([, r]) => r.persist)
  .map(([name]) => name);

/**
 * 退出 App 时持久化的界面态 —— **只允许页面级状态**，列表就是全部白名单：
 *   页面栈 / 账号资料 / 当前设备 / 表盘列表 / 编辑中的表盘。
 * **绝不写入任何瞬时状态**：连接中（connectingId / connectToken / connectSettled）、
 * 加载中（isApplying / isLoggingIn / installProgress）、浮层（抽屉 / 菜单 / 各种确认框）、
 * 错误文案、deviceBusy / 心跳计数 —— 它们跨进程恢复只会把界面「卡」在上一次的状态里。
 * （`writePersistedUi` 与 `readPersistedUi` 都只认白名单字段，旧版本多写进去的键会在首次写入时被清掉。）
 */
interface PersistedUi {
  /** 页面栈（栈底 = 根页面：登录页或一级界面） */
  stack: string[];
  profile: { nickname: string; phoneTail: string; avatarInitial: string } | null;
  device: DeviceItem | null;
  dials: InstalledDial[];
  editingDial: InstalledDial | null;
}

/** 读取上次退出时的界面态（无 localStorage / 坏数据一律当没有） */
function readPersistedUi(): PersistedUi | null {
  try {
    const raw = localStorage.getItem(UI_STORE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<PersistedUi> | null;
    if (!p || typeof p !== "object") return null;
    return {
      stack: Array.isArray(p.stack) ? (p.stack as string[]).filter(r => typeof r === "string") : [],
      profile: p.profile && typeof p.profile === "object" ? p.profile : null,
      device: p.device && typeof p.device === "object" ? p.device : null,
      dials: Array.isArray(p.dials) ? p.dials : [],
      editingDial: p.editingDial && typeof p.editingDial === "object" ? p.editingDial : null
    };
  } catch {
    return null;
  }
}

/** 写入界面态（失败静默：无 localStorage 时只在本次会话内生效） */
function writePersistedUi(v: PersistedUi) {
  try {
    localStorage.setItem(UI_STORE_KEY, JSON.stringify(v));
  } catch {
    /* 忽略 */
  }
}

/**
 * 恢复出来的页面栈要体检一遍：
 * - 一级界面（main/*）只保留最后一次的那条，并放到栈底（第三轮 4c：一级界面之间切换不产生返回记录）；
 * - 栈底必须是根页面（登录页 / 一级界面）——只有根页面才允许退出 App；
 * - 裁剪页的现场（待裁剪照片）在内存里，重启恢复不了 → 退到编辑页；
 * - 编辑页要有「编辑中的表盘」对象，没有就退到管理页。
 */
function sanitizeBootStack(p: PersistedUi | null): string[] {
  const raw = (p?.stack || []).filter(r => KNOWN_ROUTES.includes(r));
  const lastMain = [...raw].reverse().find(r => r.startsWith("main/"));
  const rest = raw.filter(r => !r.startsWith("main/"));
  const stack = (lastMain ? [lastMain, ...rest] : rest).slice(-20);
  if (!stack.length) return ["welcome"];
  // 登录页不再是根页面：旧存档以 login 为根时补一层首屏，返回/侧滑能退回首屏
  if (stack[0] === "login") stack.unshift("welcome");
  // 「登录过小米账号」或「选过 vivo 且本机有手表」都算完成接入；否则只允许首屏/登录/选设备
  const loggedIn = !!p?.profile?.nickname;
  const vivoReady = readOnboarding() === "vivo" && readVivoDevices().length > 0;
  if (
    !loggedIn &&
    !vivoReady &&
    stack.some(r => r !== "welcome" && r !== "login" && r !== "devices")
  ) {
    return ["welcome"];
  }
  if (stack[0] !== "welcome" && stack[0] !== "login" && !stack[0].startsWith("main/")) {
    return ["welcome"];
  }
  // 编辑页/制作壁纸页的现场（留档字节、图层模型、照片）都在内存里，重启恢复不了：
  // 一律退回去 —— 否则编辑页会拿设计稿的演示数据充数（真机上出现过「假表盘」就是这个）。
  while (
    stack.length > 1 &&
    (stack[stack.length - 1] === "generator" ||
      stack[stack.length - 1] === "dial-edit")
  ) {
    stack.pop();
  }
  return stack;
}

/**
 * 登录账号 → 界面上的账号资料（掩码形态，不编造：拿不到就留空）。
 * 手机号 → `138****8888`；邮箱 → `abc***@xx.com`（@ 前保留首 3 位 + `***`）；
 * 头像字母 = 账号首字符。`phoneTail` 只给「小米账号 - 尾号 xxxx」这一句用。
 */
function profileFromAccount(acc: string): { nickname: string; phoneTail: string; avatarInitial: string } {
  const t = acc.trim();
  if (!t) return { nickname: "", phoneTail: "", avatarInitial: "" };
  if (t.includes("@")) {
    const [local, domain = ""] = t.split("@");
    return {
      nickname: `${local.slice(0, 3)}***@${domain}`,
      phoneTail: "",
      avatarInitial: (local[0] || "").toUpperCase()
    };
  }
  const digits = t.replace(/\D/g, "");
  if (digits.length >= 8) {
    return {
      nickname: `${digits.slice(0, 3)}****${digits.slice(-4)}`,
      phoneTail: digits.slice(-4),
      avatarInitial: digits[0]
    };
  }
  return { nickname: t, phoneTail: "", avatarInitial: t[0].toUpperCase() };
}

/** 电量显示：拿不到真值时显示 --%（设计稿的 `{N}` 位） */
function fmtBattery(battery: number | null | undefined): string {
  return battery === null || battery === undefined ? "--" : String(battery);
}

/**
 * 包体大小（勾选安装时让用户心里有数）：< 1MB 用 KB，其余一位小数 MB。
 * 拿不到大小（老服务端没有 size）返回空串，界面就不显示这一列。
 */
function fmtSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / 1024 / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/**
 * 集市筛选用标签：付费/免费永远排最前面（它们是资源性质，不是风格），
 * 其余按出现次数降序（大家用得多的先露头）。
 */
function marketTagOptions(faces: MarketFace[]): string[] {
  const counts = new Map<string, number>();
  for (const f of faces) {
    for (const t of f.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
  }
  // 前三颗固定：付费/免费是资源性质，照片表盘按用户要求紧跟其后
  const head = ["付费", "免费", "照片表盘"];
  const rank = (t: string) => {
    const i = head.indexOf(t);
    return i < 0 ? head.length : i;
  };
  return [...counts.keys()].sort(
    (a, b) => rank(a) - rank(b) || (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b)
  );
}

/**
 * 集市预览图的最大高度（一排 3 个时按这个高度算自然宽度）。
 * 列宽放不下就等比缩，所以 336/432 这种宽画布不会撑出列。
 */
const PREVIEW_MAX_H = 200;

/**
 * 集市卡片名称下的那一行：免费固定「免费」，付费拼 `¥{价}`。
 * 服务端的价格已经是「3.9」这种短字符串；没填就只显示「付费」。
 */
function marketPriceLabel(face: MarketFace): string {
  if (face.kind !== "paid") return "免费";
  const p = (face.price || "").trim();
  return p ? `¥${p}` : "付费";
}

/**
 * 集市条目对应的已购资源：只有付费条目才匹配。
 * 新服务端带 paidProductId，直接按 product_id 对上；老服务端没有这个字段时按名称兜底
 *（卖家改过名前的老条目会对不上，宁可当没买过，也不误判成已解锁）。
 */
function findOwnedPaidForMarketFace(
  face: MarketFace,
  paidProducts: PaidProduct[]
): PaidProduct | undefined {
  if (face.kind !== "paid") return undefined;
  const productId = (face.paidProductId || "").trim();
  if (productId) return paidProducts.find(p => p.product_id === productId);
  const name = face.name.trim();
  return paidProducts.find(p => (p.name || "").trim() === name);
}

/**
 * 集市卡片名称下那一行：已购优先「已解锁」；会员价 / 尊享免费按档位展示；
 * 其余保持原来的浅灰价格文案。
 */
function MarketCardPrice(props: {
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
const MARKET_ROTATE_MS = 60 * 60 * 1000;
let marketRotateState: { win: number; seed: number } | null = null;

/** 本机安装标识（一次性随机后落盘）：让不同手机排出来的顺序不同 */
function marketDeviceSeed(): number {
  try {
    const key = "market_rotate_seed";
    let v = localStorage.getItem(key);
    if (!v) {
      v = String(Math.floor(Math.random() * 0xffffffff));
      localStorage.setItem(key, v);
    }
    return Number(v) >>> 0;
  } catch {
    return 0x9e3779b9;
  }
}

/** 读当前排序种子：渲染时只读，绝不在这里换批（否则用户盯着列表，跨过整点会自己跳一下） */
function marketRotateSeed(): number {
  return marketRotateState ? marketRotateState.seed : marketRotateRefresh();
}

/** 换批的唯一入口：只在「进集市 / 刷新列表」时调，且同一窗口内不变 */
function marketRotateRefresh(): number {
  const win = Math.floor(Date.now() / MARKET_ROTATE_MS);
  if (marketRotateState && marketRotateState.win === win) return marketRotateState.seed;
  const seed = (win ^ marketDeviceSeed()) >>> 0;
  marketRotateState = { win, seed };
  return seed;
}

/** mulberry32：极小、够用的确定性伪随机（同一 seed 得到同一串数） */
function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32 位字符串哈希（FNV-1a）：同一 id 每次得到同一个数，给确定性洗牌当抖动种子 */
function hashStr32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 加权确定性排序：新品、下载热度、人工置顶 + 每台设备固定的抖动。
 * 同一 seed 下顺序稳定；换窗口 seed 整体换一批，但权重高的更容易留在前排。
 */
function weightedShuffleBySeed(arr: MarketFace[], seed: number): MarketFace[] {
  const nowSec = Date.now() / 1000;
  const scored = arr.map(f => {
    let newBoost = 0;
    if (typeof f.createdAt === "number" && f.createdAt > 0) {
      const ageDays = Math.max(0, (nowSec - f.createdAt) / 86400);
      if (ageDays < 14) newBoost = 3.0 * (1 - ageDays / 14);
    }
    const hotBoost = Math.min(1.6, Math.log10((f.downloads || 0) + 1) * 0.7);
    const pinBoost = typeof f.sortOrder === "number" && f.sortOrder < 0 ? 5.0 : 0;
    const jitter = mulberry32((seed ^ hashStr32(f.id)) >>> 0)() * 2.2;
    return { f, score: newBoost + hotBoost + pinBoost + jitter };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map(x => x.f);
}

/** 5:1 穿插：每放 5 个主推，插 1 个次推；任一方放完就把另一方剩余依次接上 */
function interleaveRatio<T>(primary: T[], secondary: T[], ratio = 5): T[] {
  const out: T[] = [];
  let pi = 0;
  let si = 0;
  while (pi < primary.length || si < secondary.length) {
    for (let k = 0; k < ratio && pi < primary.length; k++) out.push(primary[pi++]);
    if (si < secondary.length) out.push(secondary[si++]);
  }
  return out;
}

/**
 * 集市排序：**自家付费优先，其次自家免费，最后第三方免费**。
 *
 * 用户要求（2026-11-13）：
 *   1. 自家付费表盘尽量多推、排在最前；
 *   2. 其次是自家做的免费表盘；
 *   3. 第三方免费表盘尽量往后靠。
 *
 * 默认推荐流（没选标签、没搜索）在分组基础上再叠推流权重：
 *   未购自家付费按 5:1 穿插自家免费，已购付费与第三方免费排在后面；
 *   新品 / 热度 / 人工置顶都参与加权，组内仍按窗口种子确定性排序。
 */
function marketGroup(f: MarketFace): number {
  const isOwn = (f.source || "own") === "own";
  if (isOwn && f.kind === "paid") return 0;
  if (isOwn) return 1;
  return 2;
}

/**
 * 按标签 + 搜索词筛（空选 = 全部），再按推荐流 / 筛选流排序。
 * 多选标签按交集（AND）过滤：表盘必须同时包含所有已选标签。
 * 筛选在本地做，集市条目只有几十个。
 * 搜索匹配表盘名与标签（关键字），不分大小写。
 */
function filterMarketFaces(
  faces: MarketFace[],
  selectedTags: string[],
  query = "",
  paidProducts: PaidProduct[] = []
): MarketFace[] {
  const q = query.trim().toLowerCase();
  const hit = faces.filter(f => {
    if (selectedTags.length > 0 && !selectedTags.every(t => (f.tags || []).includes(t))) return false;
    if (!q) return true;
    const hay = [f.name || "", ...(f.tags || [])].join(" ").toLowerCase();
    return hay.includes(q);
  });
  const seed = marketRotateSeed();

  // 默认推荐流：自家未购付费 + 自家免费（5:1 穿插），已购与第三方免费靠后
  if (selectedTags.length === 0 && !q) {
    const ownUnpaidPaid: MarketFace[] = [];
    const ownFree: MarketFace[] = [];
    const ownOwnedPaid: MarketFace[] = [];
    const extFree: MarketFace[] = [];
    for (const f of hit) {
      const isOwn = (f.source || "own") === "own";
      if (!isOwn) {
        extFree.push(f);
      } else if (f.kind === "paid") {
        if (findOwnedPaidForMarketFace(f, paidProducts)) ownOwnedPaid.push(f);
        else ownUnpaidPaid.push(f);
      } else {
        ownFree.push(f);
      }
    }
    return [
      ...interleaveRatio(
        weightedShuffleBySeed(ownUnpaidPaid, seed),
        weightedShuffleBySeed(ownFree, seed),
        5
      ),
      ...weightedShuffleBySeed(ownOwnedPaid, seed),
      ...weightedShuffleBySeed(extFree, seed)
    ];
  }

  // 有标签或搜索词：保留原来的三组结构，组内按推流权重排
  const groups: MarketFace[][] = [[], [], []];
  for (const f of hit) groups[marketGroup(f)].push(f);
  return groups.flatMap(g => weightedShuffleBySeed(g, seed));
}

/**
 * 界面能正常显示所需的最低 WebView 主版本。
 *
 * 2026-11-05 起产物整体降到 Chrome 83 打包（vite.config.ts 的 `PF_LEGACY_WEBVIEW`，默认开启）：
 * 逻辑赋值、`@layer`、逻辑属性简写、`100dvh` 都在构建期抹平了，所以门槛跟着从 111 降到 83。
 * 低于 83（Android 7~10 里那些从没更新过 WebView 的机器）仍然拦，那档没验过。
 */
const WEBVIEW_MIN_MAJOR = 83;

/**
 * 切换设备的排序：**当前设备永远排第一条**，其余保持账号里的原顺序。
 * 列表只有几台，稳定排序比按最近使用更好理解（用户要找的就是「现在这台」）。
 */
function orderDevicesForSwitch(devices: DeviceItem[], currentId: string | null): DeviceItem[] {
  if (!currentId) return devices;
  const current = devices.find(device => device.id === currentId);
  if (!current) return devices;
  return [current, ...devices.filter(device => device.id !== currentId)];
}

/** 蓝牙地址：真机是 MAC（大写冒号分隔）；浏览器演示态的假 id 不显示这一行 */
function formatDeviceAddr(addr: string): string | null {
  return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(addr) ? addr.toUpperCase() : null;
}

/**
 * 设备卡：一台一张，显示设备名 + 蓝牙地址，右侧「⋯」开操作菜单。
 *
 * 2026-11-05 按用户给的参考图重做：
 * - 不要左侧图标 —— 每张卡图形都一样，等于没有信息量；
 * - 名字下面显示蓝牙地址 —— 同名设备只能靠它区分（小米账号里 "(2)" 这种后缀不是唯一凭据）；
 * - 当前设备排最上面（排序由调用方负责），用蓝字 + 描边 + 一行「当前设备，状态」标注；
 * - 连接/断开/删除三个动作里，连接是点卡片（主操作），另两个收进「⋯」。
 */
function DeviceCard({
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
function useRubberBand(onTabOverscroll: (offsetY: number) => void) {
  const onTabOverscrollRef = useRef(onTabOverscroll);
  onTabOverscrollRef.current = onTabOverscroll;

  useEffect(() => {
    type SpringState = {
      anim: Animation;
      A: number;
      B: number;
      omega: number;
      durationMs: number;
      axis: "x" | "y";
      headerTimer: number | null;
    };
    const activeSprings = new WeakMap<HTMLElement, SpringState>();
    const runningSet = new Set<HTMLElement>();

    let node: HTMLElement | null = null;
    let root: HTMLElement | null = null;
    let target: HTMLElement | null = null;
    let axis: "x" | "y" = "y";
    let startX = 0;
    let startY = 0;
    let prevCur = 0;
    let prevScrollPos = 0;
    let rawDrag = 0;
    let currentPos = 0;
    let overscrollSign = 0;
    let releaseVel = 0;
    let lastMoveTime = 0;
    let lockedAxis = false;
    let always = false;
    let cachedScrollable = false;
    let cachedMax = 0;
    let cachedRange = 360;
    let dragVel = 0;
    let lastDragTime = 0;
    let flingCleanup: (() => void) | null = null;

    const calcEmaVel = (prevVel: number, prevTs: number, deltaPos: number) => {
      const now = performance.now();
      const dt = (now - prevTs) / 1000;
      if (dt <= 0.001) return null;
      const inst = Math.max(-6000, Math.min(6000, deltaPos / dt));
      return { vel: prevVel * 0.45 + inst * 0.55, ts: now };
    };

    const updateVel = (deltaPos: number) => {
      const next = calcEmaVel(releaseVel, lastMoveTime, deltaPos);
      if (next) {
        releaseVel = next.vel;
        lastMoveTime = next.ts;
      }
    };

    const updateDragVel = (deltaPos: number) => {
      const next = calcEmaVel(dragVel, lastDragTime, deltaPos);
      if (next) {
        dragVel = next.vel;
        lastDragTime = next.ts;
      }
    };

    const stopFlingWatch = () => {
      if (flingCleanup) {
        flingCleanup();
        flingCleanup = null;
      }
    };

    const rangeOf = (el: HTMLElement, ax: "x" | "y") =>
      ax === "y" ? Math.max(360, el.clientHeight) : Math.max(240, el.clientWidth);

    /** Miuix SpringMath.obtainDampingDistance: (x - x^2 + x^3/3) * range, x in [0, 1] */
    const miuixDamping = (raw: number, range: number) => {
      if (raw === 0) return 0;
      const x = Math.min(1, Math.max(0, Math.abs(raw) / range));
      return Math.sign(raw) * (x - x * x + (x * x * x) / 3) * range;
    };

    /** Miuix SpringMath.obtainTouchDistance: 三次阻尼精确反函数，回弹中途接住时无跳变 */
    const miuixTouchDistance = (offset: number, range: number) => {
      const maxOffset = range / 3;
      const abs = Math.min(Math.abs(offset), maxOffset);
      if (abs <= 0) return 0;
      const inner = range - 3 * abs;
      const term =
        Math.pow(range, 2 / 3) * Math.sign(inner) * Math.pow(Math.abs(inner), 1 / 3);
      return Math.sign(offset) * (range - term);
    };

    const find = (el: HTMLElement | null, want: "x" | "y") => {
      while (el && el !== document.body) {
        if (el.dataset.rb === want) {
          if (el.dataset.rbAlways === "1") return el;
          const max =
            want === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
          if (max > 2) return el;
        }
        el = el.parentElement;
      }
      return null;
    };

    const notifyTabOffset = (offsetY: number) => {
      onTabOverscrollRef.current(offsetY);
    };

    const evalSpringPos = (st: SpringState): number => {
      const ct = st.anim.currentTime;
      const tMs = typeof ct === "number" ? ct : 0;
      const t = Math.max(0, Math.min(st.durationMs, tMs)) / 1000;
      return (st.A + st.B * t) * Math.exp(-st.omega * t);
    };

    const stopSpring = (el: HTMLElement): { pos: number; axis: "x" | "y" } | null => {
      const st = activeSprings.get(el);
      if (!st) return null;
      const pos = evalSpringPos(st);
      if (st.headerTimer !== null) {
        window.clearTimeout(st.headerTimer);
      }
      activeSprings.delete(el);
      runningSet.delete(el);
      st.anim.cancel();
      return { pos, axis: st.axis };
    };

    const startSpring = (el: HTMLElement, initPos: number, initVel: number, ax: "x" | "y") => {
      stopSpring(el);
      const isTab = el.dataset.rbTab === "1";
      if (Math.abs(initPos) < 0.3 && Math.abs(initVel) < 120) {
        el.style.transition = "";
        el.style.transform = "";
        if (isTab && ax === "y") notifyTabOffset(0);
        return;
      }
      if (typeof el.animate !== "function") {
        el.style.transition = "";
        el.style.transform = "";
        if (isTab && ax === "y") notifyTabOffset(0);
        return;
      }

      // Miuix SpringMath 临界阻尼（zeta = 1.0）精确解析解：x(t) = (A + B*t) * e^(-omega*t)
      const clampVel = Math.max(-2500, Math.min(2500, Math.abs(initVel) < 80 ? 0 : initVel));
      const period = Math.abs(clampVel) > 1800 ? 0.52 : 0.4;
      const omega = (2 * Math.PI) / period;
      // 反向松手（手指正把橡皮筋往回带）时，速度不超过「刚好回到 0」所需的 omega*A：
      // 否则 B 变号，位移会先冲过 0 再弹回来，看着像往反方向又抽了一下。
      const springVel =
        initPos * clampVel < 0
          ? Math.sign(clampVel) * Math.min(Math.abs(clampVel), omega * Math.abs(initPos))
          : clampVel;
      const A = initPos;
      const B = springVel + omega * initPos;

      let durationSec = 0.56;
      for (let t = 0.24; t <= 0.56; t += 0.02) {
        const expTerm = Math.exp(-omega * t);
        const x = (A + B * t) * expTerm;
        const v = (springVel - omega * B * t) * expTerm;
        if (Math.abs(x) < 0.5 && Math.abs(v) < 15) {
          durationSec = t;
          break;
        }
      }
      const durationMs = Math.round(durationSec * 1000);

      const SAMPLES = 40;
      const keyframes: Keyframe[] = [];
      for (let i = 0; i < SAMPLES; i++) {
        const t = (i / SAMPLES) * durationSec;
        const x = (A + B * t) * Math.exp(-omega * t);
        keyframes.push({
          transform:
            ax === "y" ? `translate3d(0, ${x.toFixed(2)}px, 0)` : `translate3d(${x.toFixed(2)}px, 0, 0)`,
        });
      }
      keyframes.push({
        transform: ax === "y" ? "translate3d(0, 0px, 0)" : "translate3d(0px, 0, 0)",
      });

      // 不使用 fill: "forwards"，避免动画结束后遗留合成层；启动同时清除内联样式交由合成器接管
      const anim = el.animate(keyframes, { duration: durationMs, easing: "linear" });
      el.style.transition = "";
      el.style.transform = "";

      const st: SpringState = {
        anim,
        A,
        B,
        omega,
        durationMs,
        axis: ax,
        headerTimer: null,
      };
      activeSprings.set(el, st);
      runningSet.add(el);

      if (isTab && ax === "y") {
        if (initPos < -32) {
          let expandMs = durationMs;
          const stepSec = 0.008;
          for (let t = stepSec; t <= durationSec; t += stepSec) {
            const x = (A + B * t) * Math.exp(-omega * t);
            if (x >= -32) {
              expandMs = Math.round(t * 1000);
              break;
            }
          }
          st.headerTimer = window.setTimeout(() => {
            if (activeSprings.get(el) === st) {
              st.headerTimer = null;
              notifyTabOffset(0);
            }
          }, expandMs);
        } else {
          notifyTabOffset(0);
        }
      }

      anim.onfinish = () => {
        if (activeSprings.get(el) !== st) return;
        if (st.headerTimer !== null) {
          window.clearTimeout(st.headerTimer);
          st.headerTimer = null;
        }
        activeSprings.delete(el);
        runningSet.delete(el);
        el.style.transition = "";
        el.style.transform = "";
        if (isTab && ax === "y") notifyTabOffset(0);
      };
    };

    function attach(el: HTMLElement) {
      detach();
      root = el;
      el.addEventListener("touchmove", onMove, { passive: true });
      el.addEventListener("touchend", onEnd, { passive: true });
      el.addEventListener("touchcancel", onEnd, { passive: true });
    }

    function detach() {
      if (!root) return;
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onEnd);
      root = null;
    }

    const watchFling = (
      el: HTMLElement,
      ax: "x" | "y",
      fingerVel: number
    ) => {
      stopFlingWatch();
      const flingDir = fingerVel > 0 ? 1 : -1;
      const startTs = performance.now();
      const initPos = ax === "y" ? el.scrollTop : el.scrollLeft;
      const initMax = Math.max(
        0,
        ax === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
      );
      if (initMax <= 2) return;

      // data-rb-soft 的容器（详情页这类短内容页）：滑行到边界自然停住，不做触边回弹；
      // 拖动到边界的阻尼回弹不受影响（那套在 onEnd 里，一级页面与详情页共用）。
      const softEdge = el.dataset.rbSoft === "1";

      // 松手瞬间已贴死边界且余速足够大：直接转化为边界溢出弹性回弹
      if ((flingDir > 0 && initPos <= 0.5) || (flingDir < 0 && initPos >= initMax - 1.5)) {
        if (softEdge) return;
        const impactVel = Math.min(1800, Math.abs(fingerVel) * 0.45);
        if (Math.abs(fingerVel) > 450 && impactVel >= 200) {
          startSpring(el, 0, flingDir * impactVel, ax);
        }
        return;
      }

      let prevPos = initPos;
      let prevTs = startTs;
      let scrollSpeed = 0;
      let sampleCount = 0;
      let idleTimer = 0;
      let rafCheck = 0;

      const finish = () => {
        if (idleTimer) window.clearTimeout(idleTimer);
        if (rafCheck) cancelAnimationFrame(rafCheck);
        el.removeEventListener("scroll", onFlingScroll);
        if (flingCleanup === finish) flingCleanup = null;
      };

      const checkEdge = (cur: number, now: number) => {
        if (
          sampleCount >= 1 &&
          ((flingDir > 0 && cur <= 0.5) || (flingDir < 0 && initMax > 2 && cur >= initMax - 1.5))
        ) {
          const sinceSample = Math.max(0, (now - prevTs) / 1000);
          const sinceStart = Math.max(0, (now - startTs) / 1000);
          const rawRemain =
            sampleCount >= 2 && scrollSpeed > 0
              ? scrollSpeed * Math.exp(-2.5 * sinceSample)
              : Math.abs(fingerVel) * Math.exp(-3.0 * sinceStart);
          finish();
          // 详情页这类短内容页：滑到边界自然停住，不弹（拖拽回弹在 onEnd 里，不受影响）
          if (softEdge) return true;
          const impactVel = Math.min(1800, rawRemain * 0.48);
          if (impactVel >= 200 && el.isConnected && !activeSprings.has(el)) {
            startSpring(el, 0, flingDir * impactVel, ax);
          }
          return true;
        }
        return false;
      };

      const resetIdle = () => {
        if (idleTimer) window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(finish, 110);
      };

      const onFlingScroll = () => {
        if (!el.isConnected) {
          finish();
          return;
        }
        const now = performance.now();
        const cur = ax === "y" ? el.scrollTop : el.scrollLeft;
        const dt = (now - prevTs) / 1000;
        const moved = cur - prevPos;
        if (dt > 0.004 && moved * flingDir < 0) {
          const inst = Math.min(6000, Math.abs(moved) / dt);
          scrollSpeed = sampleCount === 0 ? inst : scrollSpeed * 0.4 + inst * 0.6;
          sampleCount++;
          prevPos = cur;
          prevTs = now;
        }
        if (checkEdge(cur, now)) return;
        resetIdle();
      };

      flingCleanup = finish;
      el.addEventListener("scroll", onFlingScroll, { passive: true });
      resetIdle();
      rafCheck = requestAnimationFrame(() => {
        rafCheck = 0;
        if (flingCleanup !== finish || !el.isConnected) return;
        const cur = ax === "y" ? el.scrollTop : el.scrollLeft;
        checkEdge(cur, performance.now());
      });
    };

    /* ---------- 越界后接管滚动（照 Miuix `OverScrollOutOfBound` 的语义） ----------
     * 原生滚动器和橡皮筋互不知情：手指一反向，浏览器就先把位移滚掉，橡皮筋再跟着缩，
     * 视觉上就是「页面抢跑 / 内容丢失」。Miuix 能干净是因为它的 `onPreScroll` 先把反向
     * delta 从滚动器手里扣走（`Overscroll.kt`：拿掉 actualConsumed，剩下的才给滚动）。
     * 这里等价的做法分两步：越界那一刻先把容器切成不可原生滚动（`overflow: hidden`），
     * 再用 `preventDefault()` + 自己写 `scrollTop` 接管；橡皮筋先吃 delta、吃不完的才滚动。
     * 只 preventDefault 不行：合成器仍会滚一帧，两边来回抢就是卡顿与内容被吞。
     */
    let owning = false;
    let ownEl: HTMLElement | null = null;
    let ownHandler: ((e: TouchEvent) => void) | null = null;
    let ownOverflowProp: "overflowY" | "overflowX" | null = null;
    let scrollPos = 0;
    let scrollMax = 0;
    let flingRaf = 0;

    const stopOwnFling = () => {
      if (flingRaf) {
        cancelAnimationFrame(flingRaf);
        flingRaf = 0;
      }
    };

    const releaseOwn = () => {
      if (ownEl && ownHandler) ownEl.removeEventListener("touchmove", ownHandler);
      if (ownEl && ownOverflowProp) ownEl.style[ownOverflowProp] = "";
      ownEl = null;
      ownHandler = null;
      ownOverflowProp = null;
      owning = false;
    };

    const writeScroll = (el: HTMLElement, v: number) => {
      if (axis === "y") el.scrollTop = v;
      else el.scrollLeft = v;
    };

    /** 把橡皮筋画到容器上（接管态与被动态共用） */
    const paintBand = (el: HTMLElement) => {
      const off = miuixDamping(rawDrag, cachedRange);
      updateVel(off - currentPos);
      currentPos = off;
      el.style.transition = "none";
      el.style.transform =
        axis === "y"
          ? `translate3d(0, ${off.toFixed(2)}px, 0)`
          : `translate3d(${off.toFixed(2)}px, 0, 0)`;
      if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(off);
    };

    /** 接管态的一帧：橡皮筋先吃反向位移，吃不下的才变成滚动（Miuix onPreScroll） */
    const ownDelta = (el: HTMLElement, d: number) => {
      let free = d;
      if (rawDrag !== 0 && rawDrag * d < 0) {
        const absorbed = Math.abs(rawDrag) <= Math.abs(d) ? -rawDrag : d;
        rawDrag += absorbed;
        if (Math.abs(rawDrag) < 0.01) rawDrag = 0;
        free = d - absorbed;
      } else if (rawDrag !== 0) {
        // 同向：还在边界外，位移全进橡皮筋
        rawDrag += d;
        free = 0;
      }

      if (free !== 0) {
        const want = -free;
        const next = Math.min(scrollMax, Math.max(0, scrollPos + want));
        const applied = next - scrollPos;
        scrollPos = next;
        if (applied !== 0) updateDragVel(applied);
        const rest = want - applied;
        if (rest !== 0) {
          // 滚到另一侧边界：剩下的位移转成那一侧的橡皮筋
          rawDrag += -rest;
        }
      }
      // 无条件回写：原生滚动可能已经抢跑一帧，接管期间滚动位置只能听我们的
      writeScroll(el, scrollPos);
      paintBand(el);
    };

    /** 接管开始时先落一帧，避免第一帧看着没反应 */
    const beginOwn = (el: HTMLElement, extra: number) => {
      owning = true;
      ownEl = el;
      scrollMax = Math.max(
        0,
        axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
      );
      scrollPos = axis === "y" ? el.scrollTop : el.scrollLeft;
      rawDrag += extra;
      // ★ 只靠 preventDefault 停不住合成器：它照样在底下滚，我们再写回来，一帧赢一帧输，
      // 表现就是页面来回抽、顶部内容被一点点吃掉、顶栏标题在阈值上来回闪。
      // 把容器本身切成不可原生滚动，抢的源头就没了（hidden 仍可被 JS 写 scrollTop）。
      ownOverflowProp = axis === "y" ? "overflowY" : "overflowX";
      el.style[ownOverflowProp] = "hidden";
      // 接管前记的是「手指速度」，接管后记的是「滚动速度」，方向相反：清掉重记，
      // 否则松手时拿到的余速方向是错的，惯性会往反方向窜。
      dragVel = 0;
      releaseVel = 0;
      lastDragTime = performance.now();
      lastMoveTime = lastDragTime;
      stopSpring(el);
      stopFlingWatch();
      stopOwnFling();
      ownHandler = (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        e.preventDefault();
        const cur = axis === "y" ? e.touches[0].clientY : e.touches[0].clientX;
        const d = cur - prevCur;
        prevCur = cur;
        ownDelta(el, d);
      };
      el.addEventListener("touchmove", ownHandler, { passive: false });
      writeScroll(el, scrollPos);
      paintBand(el);
    };

    /** 接管态的惯性滑行（原生滚动已被 preventDefault 停掉，得自己跑） */
    const startOwnFling = (el: HTMLElement, v0: number) => {
      stopOwnFling();
      let v = v0;
      let last = performance.now();
      const step = () => {
        flingRaf = 0;
        if (!el.isConnected) return;
        const now = performance.now();
        const dt = Math.max(0.001, Math.min(0.05, (now - last) / 1000));
        last = now;
        const next = Math.min(scrollMax, Math.max(0, scrollPos + v * dt));
        const applied = next - scrollPos;
        scrollPos = next;
        if (applied !== 0) writeScroll(el, scrollPos);
        if (Math.abs(applied) < 0.1) {
          // 贴边停下：余速变成那一侧的橡皮筋（顶=往下推、底=往上推）
          const impact = Math.min(1800, Math.abs(v) * 0.45);
          if (impact >= 200 && Math.abs(v0) > 450 && el.dataset.rbSoft !== "1") {
            startSpring(el, 0, -Math.sign(v) * impact, axis);
          }
          return;
        }
        v *= Math.exp(-2.6 * dt);
        if (Math.abs(v) < 30) return;
        flingRaf = requestAnimationFrame(step);
      };
      flingRaf = requestAnimationFrame(step);
    };

    const onStart = (event: TouchEvent) => {
      detach();
      stopFlingWatch();
      stopOwnFling();
      releaseOwn();
      node = null;
      rawDrag = 0;
      currentPos = 0;
      prevScrollPos = 0;
      overscrollSign = 0;
      releaseVel = 0;
      dragVel = 0;
      lockedAxis = false;
      lastMoveTime = performance.now();
      lastDragTime = lastMoveTime;
      target =
        event.touches.length === 1 && event.target instanceof Element
          ? (event.target as HTMLElement)
          : null;
      if (!target) return;
      if (target.closest("input, textarea, [contenteditable='true'], [role='slider'], [data-no-rb]")) {
        target = null;
        return;
      }

      let box: HTMLElement | null = target;
      let resuming: { el: HTMLElement; spring: SpringState } | null = null;
      let rbContainer: HTMLElement | null = null;
      while (box && box !== document.body) {
        if (box.dataset.rb) {
          if (!rbContainer) rbContainer = box;
          const sp = activeSprings.get(box);
          if (sp) {
            const curSpringPos = evalSpringPos(sp);
            const spPos = sp.axis === "y" ? box.scrollTop : box.scrollLeft;
            const spMax = Math.max(
              0,
              sp.axis === "y" ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth
            );
            const atSpringEdge =
              spMax <= 2 ||
              (curSpringPos > 0 && spPos <= 1) ||
              (curSpringPos < 0 && spPos >= spMax - 1.5);
            if (Math.abs(curSpringPos) < 4 || !atSpringEdge) {
              stopSpring(box);
              box.style.transition = "";
              box.style.transform = "";
              if (box.dataset.rbTab === "1" && sp.axis === "y") notifyTabOffset(0);
            } else {
              resuming = { el: box, spring: sp };
              break;
            }
          }
        }
        box = box.parentElement;
      }
      if (!rbContainer) {
        target = null;
        return;
      }

      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;

      if (resuming) {
        const sp = stopSpring(resuming.el)!;
        node = resuming.el;
        axis = sp.axis;
        always = node.dataset.rbAlways === "1";
        cachedMax = Math.max(
          0,
          axis === "y"
            ? node.scrollHeight - node.clientHeight
            : node.scrollWidth - node.clientWidth
        );
        cachedScrollable = cachedMax > 2;
        cachedRange = rangeOf(node, axis);
        prevScrollPos = axis === "y" ? node.scrollTop : node.scrollLeft;
        currentPos = sp.pos;
        rawDrag = miuixTouchDistance(sp.pos, cachedRange);
        overscrollSign = sp.pos >= 0 ? 1 : -1;
        prevCur = axis === "y" ? startY : startX;
        lockedAxis = true;
        node.style.transition = "none";
        node.style.transform =
          axis === "y"
            ? `translate3d(0, ${currentPos.toFixed(2)}px, 0)`
            : `translate3d(${currentPos.toFixed(2)}px, 0, 0)`;
        if (node.dataset.rbTab === "1" && axis === "y") notifyTabOffset(currentPos);
        attach(resuming.el);
        return;
      }

      attach(rbContainer);
    };

    const onMove = (event: TouchEvent) => {
      if (!target || event.touches.length !== 1) return;
      if (owning) return; // 接管后由 ownHandler 独占处理，别重复喂 delta
      const curX = event.touches[0].clientX;
      const curY = event.touches[0].clientY;

      if (!lockedAxis) {
        const dx = curX - startX;
        const dy = curY - startY;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 3) return;
        const want: "x" | "y" = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        const el = find(target, want);
        if (!el) {
          target = null;
          detach();
          return;
        }
        const sp = stopSpring(el);
        node = el;
        axis = want;
        always = el.dataset.rbAlways === "1";
        cachedMax = Math.max(
          0,
          axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
        );
        cachedScrollable = cachedMax > 2;
        cachedRange = rangeOf(el, axis);
        prevScrollPos = axis === "y" ? el.scrollTop : el.scrollLeft;
        prevCur = axis === "y" ? startY : startX;
        const atSpringEdge =
          !cachedScrollable ||
          (sp && sp.pos > 0 && prevScrollPos <= 1) ||
          (sp && sp.pos < 0 && prevScrollPos >= cachedMax - 1.5);
        if (sp && Math.abs(sp.pos) >= 4 && atSpringEdge) {
          currentPos = sp.pos;
          rawDrag = miuixTouchDistance(sp.pos, cachedRange);
          overscrollSign = sp.pos >= 0 ? 1 : -1;
          el.style.transition = "none";
          el.style.transform =
            axis === "y"
              ? `translate3d(0, ${currentPos.toFixed(2)}px, 0)`
              : `translate3d(${currentPos.toFixed(2)}px, 0, 0)`;
        } else if (sp) {
          el.style.transition = "";
          el.style.transform = "";
        }
        lockedAxis = true;
      }

      const el = node;
      if (!el) return;
      const cur = axis === "y" ? curY : curX;
      const step = cur - prevCur;
      prevCur = cur;
      const pos = axis === "y" ? el.scrollTop : el.scrollLeft;

      // 竖向 + 有原生滚动的容器：走「越界后接管」的 Miuix 路径。
      // 橡皮筋先吃反向位移，滚动只有一个来源，不会出现两边同时消耗导致的抢跑。
      if (axis === "y" && cachedScrollable) {
        if (rawDrag !== 0) {
          // 回弹进行中被手指接住：立刻接管，按 Miuix 的消耗规则继续
          beginOwn(el, 0);
          ownDelta(el, step);
          return;
        }
        const wantScroll = -step; // 手指上移 → 滚动位置要增加
        const gotScroll = pos - prevScrollPos; // 浏览器这一帧实际滚了多少
        prevScrollPos = pos;
        const leftover = wantScroll - gotScroll; // 没被滚动吃掉的位移
        const topEdge = pos <= 0.5 && leftover < -0.5;
        const bottomEdge = pos >= cachedMax - 1.5 && leftover > 0.5;
        if (topEdge || bottomEdge) {
          beginOwn(el, -leftover);
          return;
        }
        updateDragVel(step);
        return;
      }

      if (rawDrag === 0) {
        if (!cachedScrollable) {
          if (!always) {
            prevScrollPos = pos;
            return;
          }
          overscrollSign = step >= 0 ? 1 : -1;
          rawDrag = step;
        } else {
          const atTop = pos <= 0.5 && prevScrollPos <= 0.5;
          // 连续两帧都在底部就算到底。★ 不要加「这一帧没滚动」的条件（以前有）：
          // 那会让到底后先白卡一帧，下一帧才突然跟进一截，手感就是「停一下、猛地弹一下」。
          const atBottom = pos >= cachedMax - 1.5 && prevScrollPos >= cachedMax - 1.5;
          if (atTop && step > 0) {
            const consumed = Math.max(0, prevScrollPos - pos);
            const excess = step - consumed;
            if (excess <= 0) {
              prevScrollPos = pos;
              return;
            }
            const activeSp = stopSpring(el);
            const baseRaw =
              activeSp && activeSp.pos > 0 ? miuixTouchDistance(activeSp.pos, cachedRange) : 0;
            overscrollSign = 1;
            rawDrag = baseRaw + excess;
          } else if (atBottom && step < 0) {
            const consumed = Math.max(0, pos - prevScrollPos);
            const excess = step + consumed;
            if (excess >= 0) {
              prevScrollPos = pos;
              return;
            }
            const activeSp = stopSpring(el);
            const baseRaw =
              activeSp && activeSp.pos < 0 ? miuixTouchDistance(activeSp.pos, cachedRange) : 0;
            overscrollSign = -1;
            rawDrag = baseRaw + excess;
          } else {
            updateDragVel(step);
            prevScrollPos = pos;
            return;
          }
        }
        el.style.transition = "none";
        lastMoveTime = performance.now();
        releaseVel = 0;
      } else {
        if (cachedScrollable && step * overscrollSign < 0) {
          // 横向容器（轮播/横滑卡，带 scroll-snap）和竖向不同：这里没有接管滚动，
          // 手指一往回挪就整段交还原生滚动，snap 才能正常工作。
          const leftEdge = overscrollSign > 0 ? pos > 2 : pos < cachedMax - 2;
          if (leftEdge) {
            stopSpring(el);
            el.style.transition =
              Math.abs(currentPos) > 1 ? "transform 140ms cubic-bezier(0.22, 1, 0.36, 1)" : "";
            el.style.transform = "";
            if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(0);
            rawDrag = 0;
            currentPos = 0;
            releaseVel = 0;
            prevScrollPos = pos;
            return;
          }
        }
        rawDrag += step;
        if (cachedScrollable && overscrollSign * rawDrag <= 0) {
          rawDrag = 0;
          currentPos = 0;
          releaseVel = 0;
          el.style.transition = "";
          el.style.transform = "";
          if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(0);
          prevScrollPos = pos;
          return;
        }
      }
      prevScrollPos = pos;

      const nextPos = miuixDamping(rawDrag, cachedRange);
      updateVel(nextPos - currentPos);
      currentPos = nextPos;
      el.style.transform =
        axis === "y"
          ? `translate3d(0, ${nextPos.toFixed(2)}px, 0)`
          : `translate3d(${nextPos.toFixed(2)}px, 0, 0)`;
      if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(nextPos);
    };

    const onEnd = () => {
      target = null;
      const el = node;
      node = null;

      // 接管态收尾：橡皮筋回弹 + 自己跑惯性（原生滚动已被 preventDefault 停掉）
      if (owning && el) {
        const now = performance.now();
        const vScroll = now - lastDragTime > 60 ? 0 : dragVel; // 正 = 往页面下方滚
        const vBand = now - lastMoveTime > 45 ? 0 : releaseVel; // 正 = 继续往外拉
        releaseOwn();
        prevScrollPos = scrollPos;
        if (Math.abs(currentPos) > 0.3) {
          const towardContent = currentPos > 0 ? vScroll > 0 : vScroll < 0;
          startSpring(el, currentPos, vBand, axis);
          // 手指正把橡皮筋往回带：余速按 Miuix 的 /2.133 衰减后交给内容滚动
          if (towardContent && Math.abs(vScroll) > 400) startOwnFling(el, vScroll * 0.53);
        } else {
          notifyTabOffset(0);
          if (Math.abs(vScroll) > 160) startOwnFling(el, vScroll);
        }
        rawDrag = 0;
        currentPos = 0;
        prevScrollPos = 0;
        dragVel = 0;
        releaseVel = 0;
        detach();
        return;
      }

      if (el) {
        if (Math.abs(currentPos) > 0.3) {
          const vel = performance.now() - lastMoveTime > 45 ? 0 : releaseVel;
          startSpring(el, currentPos, vel, axis);
        } else {
          if (el.style.transition) el.style.transition = "";
          if (el.style.transform) el.style.transform = "";
          notifyTabOffset(0);
          const fVel = performance.now() - lastDragTime > 60 ? 0 : dragVel;
          if (cachedScrollable && Math.abs(fVel) > 160) {
            watchFling(el, axis, fVel);
          }
        }
      } else {
        notifyTabOffset(0);
      }
      rawDrag = 0;
      currentPos = 0;
      prevScrollPos = 0;
      dragVel = 0;
      detach();
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      stopFlingWatch();
      stopOwnFling();
      releaseOwn();
      runningSet.forEach(el => {
        const st = activeSprings.get(el);
        if (st) {
          if (st.headerTimer !== null) window.clearTimeout(st.headerTimer);
          st.anim.cancel();
        }
        activeSprings.delete(el);
      });
      runningSet.clear();
      notifyTabOffset(0);
      detach();
    };
  }, []);
}

/**
 * 系统 WebView 过旧时的说明页（安卓专有；桌面与浏览器预览走不到这里）。
 * 为什么要有：低版本 WebView 上界面是「半透明面整片消失 + 滚动区失效」，用户只会以为
 * App 坏了。这里给一句人话 + 一个「去更新」的直达入口（原生打开系统 WebView 的应用详情页），
 * 同时允许强行继续（有些内核版本号低但显示没问题）。
 */
function WebViewGateScreen({ major, onContinue }: { major: number; onContinue: () => void }) {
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

const SPOTLIGHT_STEPS: SpotlightStep[] = [
  {
    id: "device",
    selector: '[data-tour="device"]',
    title: "先看设备状态",
    desc: "这里显示电量和连接状态，点一下可以切换或重连设备。"
  },
  {
    id: "paid",
    selector: '[data-tour="paid"]',
    title: "已购表盘从这里装",
    desc: "绑定爱发电后，买过的表盘会自动同步，一键装进手表。"
  },
  {
    id: "manage",
    selector: '[data-tour="manage"]',
    title: "在管理里编辑表盘",
    desc: "设备上已装的表盘都在这里，可以切换、卸载或自定义样式。"
  }
];

export default function App() {
  // 全页 Miuix 物理橡皮筋：Tab 上拉越过顶部/底部时同步回传竖向位移，联动大小标题平滑切换
  useRubberBand(offsetY => {
    if (rbOffsetYRef.current === offsetY) return;
    rbOffsetYRef.current = offsetY;
    updateTabHeader();
  });

  // 启动时读一次上次退出时的界面态：页面栈 + 账号资料 / 设备 / 表盘列表 / 编辑中的表盘
  const [boot] = useState(() => {
    const saved = readPersistedUi();
    const stack = sanitizeBootStack(saved);
    const top = parseRoute(stack[stack.length - 1]);
    return {
      saved,
      stack,
      step: top.step,
      tab: top.tab,
      profile: saved?.profile ?? null,
      device: saved?.device ?? null,
      dials: saved?.dials ?? [],
      editingDial: saved?.editingDial ?? null
    };
  });

  // 当前页面：从恢复出来的页面栈顶开始（恢复不了就是登录页）
  const [currentStep, setCurrentStep] = useState<FlowStep>(boot.step);

  // 主题：默认跟随系统，可在「设置 › 外观」里锁定浅色/深色。
  // 首帧由 main.tsx 在渲染前应用；这里负责后续切换与系统主题联动。
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readThemeMode());
  useEffect(() => {
    applyTheme(themeMode);
    if (themeMode !== "system") return;
    return watchSystemTheme(() => applyTheme("system"));
  }, [themeMode]);

  const changeThemeMode = (mode: ThemeMode) => {
    setThemeMode(mode);
    saveThemeMode(mode);
  };

  // 字号：三档（小 / 标准 / 大），落在 <html> 的 --pf-fs-scale 上，刻度在 type.css。
  // 首帧由 main.tsx 在渲染前应用；这里负责后续切换。
  const [fontSizeMode, setFontSizeMode] = useState<FontSizeMode>(() => readFontSizeMode());
  useEffect(() => {
    applyFontSize(fontSizeMode);
  }, [fontSizeMode]);

  const changeFontSizeMode = (mode: FontSizeMode) => {
    setFontSizeMode(mode);
    saveFontSizeMode(mode);
  };

  /**
   * 系统 WebView 版本门禁（安卓）：产物按 Tailwind v4 的基线打包，界面在旧内核上不是
   * 「丑一点」而是真的坏 —— 根容器用 `100dvh` 且没有 vh 兜底（拿不到高度 → 滚动区失效），
   * 半透明工具类的 color-mix、@property 注册、flex gap / :where / inset 也各有一道版本门槛。
   * （color-mix 这一项 Tailwind 4.3 起自带 hex 兜底，已经不再是最先坏的地方。）
   * 取不到版本号一律放行（桌面端 / 浏览器预览 / UA 里没有 Chrome 标记的内核）；
   * 更低的一档（< 88，前端 JS 可能根本解析不了）没法在 JS 里提示：MainActivity 会先
   * 问引擎能不能解析成品用到的那几个运算符，确认跑不起来才弹原生对话框。
   */
  const [webViewTooOld, setWebViewTooOld] = useState<number | null>(null);
  useEffect(() => {
    // 预览门禁页用：dev server 下加 ?pf_gate=1 强制显示（生产包不含这段）
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("pf_gate")) {
      setWebViewTooOld(105);
      return;
    }
    const major = androidWebViewMajor();
    if (major !== null && major < WEBVIEW_MIN_MAJOR) setWebViewTooOld(major);
  }, []);

  // 账号资料：登录时按输入的小米账号推导（手机号取尾号 4 位 / 邮箱取 @ 前一段）
  const [userProfile, setUserProfile] = useState(() => boot.profile ?? profileFromAccount(""));

  // 登录输入一律留空：只显示 placeholder 提示（不预填演示值，真机与浏览器演示同样留空）
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // 设备连接态
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [connectedId, setConnectedId] = useState<string | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<DeviceItem>(boot.device ?? MOCK_DEVICES[0]);
  /** 反复断连弹窗：记住这次要重连的地址（事件回调里读最新 selectedDevice） */
  const [flapRescueOpen, setFlapRescueOpen] = useState(false);
  const [flapRescueAddr, setFlapRescueAddr] = useState<string | null>(null);
  const selectedDeviceRef = useRef(selectedDevice);
  selectedDeviceRef.current = selectedDevice;
  const [isDeviceDrawerOpen, setIsDeviceDrawerOpen] = useState(false);
  const [isDeviceSwitchingAnim, setIsDeviceSwitchingAnim] = useState(false);
  /**
   * 设备**真实**连接状态（第三轮 3）：杀后台/走远后连接其实断了，界面不能继续显示「已连接」。
   * 启动一律从 false 开始（不继承上次会话），之后由心跳 + 回到前台时的探测维持。
   */
  const [isDeviceConnected, setIsDeviceConnected] = useState(false);
  /** 心跳：连续失败次数（连续两次才判死，避免单次抖动误报掉线） */
  const heartbeatFailures = useRef(0);
  /** 心跳：同一时间只允许一个探测在飞 */
  const heartbeatInFlight = useRef(false);
  /** 正在安装 / 正在应用配置期间不探连接状态（把「忙」当成掉线会误报红点） */
  const deviceBusy = useRef(false);
  /**
   * 心跳兜底间隔与单次探测超时。
   * 主心跳已经搬到 Rust 连接总管（15s 一次，后台也跑，掉线会主动推 wf-link-* 事件）；
   * 前端的 60 秒兜底只防「总管万一没跑起来」，以及给界面留一条自己也能探活的路。
   */
  const HEARTBEAT_MS = 60000;
  const STATUS_PROBE_TIMEOUT_MS = 8000;
  /** 掉线后正在自动重连（Rust 接管）：设备行显示「重连中…」而不是「未连接设备」 */
  const [linkRetrying, setLinkRetrying] = useState(false);
  /** vivo 设置页展示：绑定状态 / 上次通道 / 固件（只在 settings_device 打开时刷新） */
  const [vivoBindState, setVivoBindState] = useState<{
    label?: string;
    channel?: string | null;
    isAuthed?: boolean | null;
  } | null>(null);
  const [vivoDeviceInfo, setVivoDeviceInfo] = useState<{
    model?: string;
    firmwareVersion?: string;
    osVersion?: string;
  } | null>(null);

  // 设置 › 设备与连接：vivo 用户打开页面时拉一次绑定状态与固件信息（失败静默）
  useEffect(() => {
    if (currentStep !== "settings_device" || deviceVendor() !== "vivo" || !isDeviceConnected) {
      setVivoBindState(null);
      setVivoDeviceInfo(null);
      return;
    }
    const addr = selectedDevice.id;
    let alive = true;
    void (async () => {
      try {
        const [bind, info] = await Promise.all([
          invoke?.("vivo_binding_state", { addr }),
          invoke?.("device_get_data", { addr, dataType: "info" }),
        ]);
        if (!alive) return;
        setVivoBindState((bind as { label?: string; channel?: string | null } | null) ?? null);
        setVivoDeviceInfo((info as typeof vivoDeviceInfo) ?? null);
      } catch (err) {
        if (alive) console.error("[settings_device] 读取 vivo 信息失败：", err);
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentStep, isDeviceConnected, selectedDevice.id]);
  /** 连接状态的镜像（事件回调里读它，不用可能陈旧的 state —— 铁律③：用真实状态判断） */
  const connectedStateRef = useRef(false);
  /** 掉线信号：安装/应用期间掉线 → 立刻失败，不等停滞看门狗（25 秒） */
  const linkLostRejects = useRef<Array<(err: Error) => void>>([]);
  /** 「后台保持连接」引导只提示一次 */
  const LINK_HELP_FLAG = "panfang.linkHelpShown";
  /** 首页「第一次用？4 步上手」卡片：点开看过一次就不再出现（设置里仍可随时打开） */
  const ONBOARDING_FLAG = "panfang.onboardingSeen";
  /** 3 步聚光灯界面引导：看过一次就不再自动弹出 */
  const SPOTLIGHT_FLAG = "panfang.spotlightSeen";

  // 连接竞态控制：每次点设备生成递增令牌，只有最新一次尝试能改界面（旧请求的成功/失败/超时一律忽略）
  const connectToken = useRef(0);
  /** 最新一次尝试是否已结算（成功 / 失败 / 超时已发生） */
  const connectSettled = useRef(true);
  /** 单次连接的超时定时器（换目标或结算时必须清掉，绝不留转圈） */
  const connectTimer = useRef<number | null>(null);
  /** 单次连接超时上限（毫秒）：到点即作废这次尝试，屏幕只留一句短提示 */
  /** 转圈与「给引导」的上限：到点先告诉用户怎么做（手环慢的话后台还会继续试） */
  const CONNECT_TIMEOUT_MS = 15000;
  /** 宽限上限：超过它才真正判失败（15~45s 之间连上了照样算成功） */
  const CONNECT_GRACE_MS = 45000;
  /**
   * 连接/扫描失败时**唯一的屏幕提示**（技术细节只进 console，长文与 MAC 不上屏）。
   * 手环不在「连接新手机」模式时后端各种失败原因都会归结到这一句可操作的话上。
   */
  const CONNECT_HINT = "请在设备上打开「设置 → 系统管理 → 连接新手机」，进入该模式后才能扫描到设备";

  /**
   * 连接失败时上屏的**一句操作指引**（按原因给，不再一律「请进连接新手机」）：
   * 超时 / 没发现设备 / 认证没通过，这三种情况用户要做的事不一样。
   * 技术细节（MAC、后端原文、堆栈）仍然只进 console 与后台打点。
   */
  const connectHintFor = (raw: string): string => {
    // vivo 的绑定信息问题要原样告诉用户：这不是「没进连接模式」，而是手表绑在别的手机上
    if (
      raw.includes("绑定信息") ||
      raw.includes("openId") ||
      raw.includes("openid") ||
      raw.includes("握手")
    ) {
      return "手表的绑定信息和本机对不上。请先用「vivo 健康」正常绑定这台手表，退出 vivo 健康后再回来连接";
    }
    if (raw.includes("认证") || raw.includes("创建设备") || raw.includes("session-not-ready")) {
      return "已连上蓝牙但手环认证没通过，请重启手环后重新进入「连接新手机」再试";
    }
    if (raw.includes("未发现") || raw.includes("device not found") || raw.includes("Invalid MAC")) {
      return "没发现这台手环，请确认它停在「连接新手机」界面，并且已允许「附近的设备」权限";
    }
    if (
      raw.includes("超时") ||
      raw.includes("timeout") ||
      raw.includes("没有接受连接") ||
      raw.includes("target rejected")
    ) {
      // 占用蓝牙的官方 App 跟品牌走：vivo 用户被「小米运动健康」这句会看懵
      const holder = deviceVendor() === "vivo" ? "vivo 健康" : "小米运动健康";
      const word = deviceVendor() === "vivo" ? "手表" : "手环";
      return `连接超时：${word}没有回应，请确认它没被别的手机或${holder}占用`;
    }
    return CONNECT_HINT;
  };

  /**
   * 失败打点：把「哪一步失败了、后端原话是什么」送给开发者后台（管理页「客户端诊断」）。
   * 屏幕上的文案完全不变（仍是 humanize 那句），这里只是让卖家第一次能看见失败——
   * 以前这类信号只进这台手机的 console，卖家那边什么都收不到。
   * 只发排障字段（步骤/错误码/原始错误/机型），不含账号、不含表盘内容；发不出去就算了。
   */
  const diagReport = (step: string, code: string, message: string, model?: string | null) => {
    try {
      void invoke?.("diag_report", {
        step,
        code,
        message: String(message).slice(0, 400),
        // vivo 设备通常没有独立 model，只有用户可见的设备名（如「iQOO WATCH GT2 276」）；
        // 打点时退到 name，否则安装失败事件里 device_model 永远是空，排障只能靠猜。
        deviceModel: model ?? connected.current.model ?? connected.current.name ?? null,
      })?.catch(() => {});
    } catch {
      /* 上报绝不能影响主流程 */
    }
  };

  /**
   * 装到设备这类长操作的**停滞看门狗**：只要还有进度事件就不算超时；
   * 超过 INSTALL_STALL_MS 一点动静都没有，就判这次操作失败。
   *
   * 为什么必须有：手环被别的 App（如「小米运动健康」）占用时，传输会挂在半路——
   * **既不报错也不返回**。实测表现就是卡在进度页出不来，而且因为安装期间不探连接状态，
   * 连「已掉线」都不会告诉你（2026-10-08 真机踩到）。
   *
   * 阈值必须**大于传输层自己的超时**（MASS 等 ACK 上限 30 秒）：以前 25 秒会抢在 30 秒前面
   * 报「设备长时间无响应（安装停滞）」，把「链路已断开」的真实原因盖掉（2026-10-17 一位 9 Pro 买家）。
   */
  const INSTALL_STALL_MS = 35000;
  /** 最近一次收到安装/传输进度事件的时刻（看门狗据此判断「还在动」） */
  const installBeat = useRef(0);
  /** 停滞超过 25 秒时允许用户主动取消安装，防止底层链路死等时完全卡死在安装浮层里 */
  const [installStallCanCancel, setInstallStallCanCancel] = useState(false);
  const installStallAbortRef = useRef<(() => void) | null>(null);
  const withStallGuard = <T,>(p: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const startedAt = Date.now();
      setInstallStallCanCancel(false);
      let settled = false;
      const cleanup = () => {
        window.clearInterval(timer);
        setInstallStallCanCancel(false);
        installStallAbortRef.current = null;
      };
      installStallAbortRef.current = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("已取消安装（设备长时间无响应）"));
      };
      const timer = window.setInterval(() => {
        if (settled) return;
        const beat = Math.max(installBeat.current, startedAt);
        const idle = Date.now() - beat;
        if (idle >= 25000) setInstallStallCanCancel(true);
        if (idle > INSTALL_STALL_MS) {
          settled = true;
          cleanup();
          reject(new Error("设备长时间无响应（安装停滞）"));
        }
      }, 1000);
      p.then(
        v => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(v);
        },
        e => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(e);
        }
      );
    });

  /**
   * 错误上屏一律只给「一句人话」——后端原始错误（含 Rust 文件路径 / MAC / 内部术语）只进 console。
   * （用户定的铁律：报错只给一句操作指引，技术细节只进 console。细节同时进开发者后台。）
   * 第二参数 `step` 只用于失败打点，不影响屏幕文案。
   */
  const humanize = (err: unknown, step?: string): string => {
    const raw = String(err);
    // HTTP 状态码只在首行报错里认：后面是调用栈，行号里也会出现 401
    const head = raw.split("\n")[0];
    console.error("[err]", raw);
    let code = "other";
    let msg = "操作失败，请重试";
    if (raw.includes("已取消安装")) {
      // 用户主动取消或停滞看门狗中止：这不是失败，绝不能再落到「操作失败，请重试」
      code = "cancelled";
      msg = "已取消本次安装";
    } else if (
      /\b401\b/.test(head) ||
      raw.includes("登录已过期") ||
      /auth[ _-]?token|access_token/i.test(raw)
    ) {
      // 只认明确的鉴权过期；普通传输里的 token/超时不能再冒充登录失效
      code = "token";
      msg = "登录已过期，请重新绑定";
    } else if (raw.includes("NOT_BOUND")) {
      code = "not_bound";
      msg = "请先绑定爱发电";
    } else if (raw.includes("device_limit")) {
      code = "device_limit";
      msg = "已达到设备数量上限，请联系开发者解绑";
    } else if (
      raw.includes("license_revoked") ||
      raw.includes("没有该产品的授权") ||
      raw.includes("授权已被回收")
    ) {
      code = "not_licensed";
      msg = "这份表盘不在你的授权里，请确认已用购买它的爱发电账号完成绑定";
    } else if (raw.includes("face_offline") || raw.includes("这个表盘已下架")) {
      code = "face_offline";
      msg = "这个表盘已经下架了，看看别的吧";
    } else if (raw.includes("快应用文件不完整")) {
      code = "quickapp_invalid";
      msg = "这个快应用文件不完整，请重新下载后再试";
    } else if (raw.includes("不是有效的 vivo 快应用包")) {
      code = "quickapp_invalid";
      msg = "这个安装包文件不是有效的 vivo 快应用，请重新下载后再试";
    } else if (raw.includes("不是 vivo 的快应用")) {
      code = "quickapp_invalid";
      msg = "这个文件不能装到 vivo 手表，请确认是 vivo 的表盘或快应用";
    } else if (raw.includes("这是 vivo 手表")) {
      // 连着小米却拿了 vivo 的表盘/快应用
      code = "wrong_vendor";
      msg = "这是 vivo 手表的文件，请先连接 vivo 手表";
    } else if (raw.includes("vivo quick-app v1 install rejected")) {
      // vivo 手表拒绝安装（签名/版本/包体不适配）
      code = "quickapp_install";
      msg = "手表没有通过这个快应用，请换一个适配你设备的文件";
    } else if (raw.includes("third-party app install failed")) {
      // 手环对快应用的两种拒绝：校验不通过（签名/包体不适配）与安装失败
      code = "quickapp_install";
      msg = raw.includes("VerifyFailed")
        ? "手环没有通过这个快应用的校验，请换一个适配你设备的文件"
        : "快应用安装失败，请确认这个文件适配你的手环";
    } else if (raw.includes("watchface install failed: InstallFailed")) {
      // 手环收完包之后自己判定的安装失败（安装结果码 1）：传输没问题，
      // 多数是表盘/存储满了，或者这份包和手环固件不匹配。原样重试同一张意义不大。
      code = "dial_install_failed";
      msg = "手环拒绝了这张表盘：表盘或存储可能已满，也可能这张表和手环的系统版本不匹配。先删掉几个不用的表盘再试";
    } else if (raw.includes("watchface install failed: VerifyFailed")) {
      // 结果码 0：手环校验没通过，常见是文件没下完整
      code = "dial_verify_failed";
      msg = "手环没通过这张表盘的校验，多半是文件没下完整，重新下载一次再装";
    } else if (raw.includes("failed to send MASS payload")) {
      // 传输层写失败（链路抖动/手环离太远），跟表盘本身无关
      code = "dial_transfer_lost";
      msg = "传输中断：手环没接收完文件，请把手机靠近手环、保持 App 在前台后重试";
    } else if (
      raw.includes("install result message missing") ||
      raw.includes("timed out waiting for install result")
    ) {
      // 包发完了但没等到结果：设备侧可能还在写盘，别让买家以为「已经装好」
      code = "dial_no_result";
      msg = "手环没有回复安装结果，这次安装大概率没完成，重连后再试一次";
    } else if (raw.includes("ExceedQuantityLimit")) {
      // 手环侧表盘数量上限（prepare 状态码 7）：重试没用，得先腾位置
      code = "dial_limit";
      msg = "手环里表盘已装满，请先卸载几个表盘，再回来安装";
    } else if (raw.includes("LowStorage")) {
      code = "low_storage";
      msg = "手环存储空间不足，请先删掉一些表盘或文件再安装";
    } else if (raw.includes("LowBattery")) {
      code = "low_battery";
      msg = "手环电量过低，请先充电再安装";
    } else if (raw.includes("手表剩余空间不足")) {
      // 后端预检已经算好「约 X MB / 需要约 Y MB」，直接把这句给用户，别再套一层「操作失败」
      code = "low_storage";
      msg = raw.split("\n")[0].trim();
    } else if (
      raw.includes("删除手表上的旧表盘失败") ||
      raw.includes("手表上只有这张表盘") ||
      raw.includes("切换手表当前表盘失败") ||
      raw.includes("切换表盘后没能刷新")
    ) {
      // 同 ID 先删后装失败：按后端原因给一句能照做的提示
      code = "vivo_uninstall_failed";
      msg = raw.includes("手表上只有这张表盘")
        ? "手表上只有这张表盘，无法删除当前表盘；请先在手表上切到别的表盘再回来重试"
        : raw.includes("切换手表当前表盘失败")
          ? "切换手表当前表盘失败，请先在手表上切到别的表盘再回来重试"
          : raw.includes("切换表盘后没能刷新")
            ? "切换表盘后没能刷新手表列表，请重试"
            : "删除手表上的旧表盘失败，请先在手表上手动删除它再重新安装";
    } else if (raw.includes("vivo dial install rejected by watch: code=5")) {
      // App 已经先删同 ID 再装，仍被拒就多半是空间不足或旧表盘没删干净
      code = "vivo_dial_rejected";
      msg = "手表拒绝了这张表盘（可能空间不足或旧表盘没删干净），请先在手表上删除这张表盘再试";
    } else if (raw.includes("安装未确认")) {
      // vivo 大包超时：后端已经查过手表列表，但没收到安装结果。
      // 半成品表盘会让手表在切换时崩掉，所以先让用户重启，别去点它。
      code = "vivo_dial_unconfirmed";
      msg = "安装未确认：请先重启手表，暂时不要切换表盘，确认表盘列表稳定后再试";
    } else if (
      raw.includes("Vivo dial install response not received") ||
      raw.includes("Vivo set-current dial response not received")
    ) {
      // 大包 + 手表忙/BLE 掉线时回包会丢；后端会先核实是否其实已经装上
      code = "vivo_dial_timeout";
      msg = "手表没有及时响应（可能空间不足或正在安装），请重启手表、删掉不用的表盘后再试";
    } else if (raw.includes("Downgrade")) {
      code = "downgrade";
      msg = "设备已有同款表盘，请先在管理页卸载后再安装";
    } else if (raw.includes("Duplicated")) {
      code = "duplicated";
      msg = "手环上已有同名表盘，请先卸载再装";
    } else if (raw.includes("OpNotSupport")) {
      code = "not_support";
      msg = "手环不支持安装这份文件";
    } else if (raw.includes("prepare failed with status: Busy")) {
      code = "busy";
      msg = "手环正忙，请稍等片刻再试";
    } else if (raw.includes("相框素材还没下载好")) {
      code = "gen_asset";
      msg = "相框素材还没下载好，请连网重开一次";
    } else if (raw.includes("方案读不出来") || raw.includes("方案不合法")) {
      code = "gen_config";
      msg = "这个表盘的壁纸方案有问题，请稍后再试";
    } else if (raw.includes("照片解码失败") || raw.includes("照片读不出来")) {
      // 后端解码不了这张图（HEIC/GIF 等）：别让用户只看到「操作失败，请重试」
      code = "photo_format";
      msg = "这张照片格式不支持，请换一张 JPG、PNG 或 WebP 照片";
    } else if (raw.includes("停滞")) {
      code = "stalled";
      msg = "手环没有响应，请让手环进入「连接新手机」后重新连接，再试一次";
    } else if (raw.includes("连接已断开")) {
      // 掉线自动重连（连接总管）期间的操作失败：正在重连，稍后重试即可
      code = "link_lost";
      msg = "手环连接已断开，正在自动重连，请稍后重试";
    } else if (
      /timeout|超时/i.test(raw) &&
      /http|fetch|api|请求|下载/i.test(raw)
    ) {
      // 网络请求超时（接口、下载）：跟蓝牙链路无关，别让用户去重连手环
      code = "network_timeout";
      msg = "网络请求超时，请检查网络后重试";
    } else if (raw.includes("Disconnected") || raw.includes("未连接") || /timeout|超时/i.test(raw)) {
      // 剩下的超时只可能是蓝牙传输/会话层：按断连处理
      code = "disconnected";
      msg = "手环连接已断开，请重连后再试";
    } else if (raw.includes("安装包校验失败")) {
      code = "update_checksum";
      msg = "安装包下载不完整，请重试";
    } else if (raw.includes("连不上更新服务器")) {
      // 检查更新阶段的网络失败：不能说「下载失败」（用户点的是检查）
      code = "update_check_net";
      msg = "连不上更新服务器，请检查网络后重试";
    } else if (raw.includes("下载安装包失败")) {
      code = "update_download";
      msg = "下载失败，请检查网络后重试";
    } else if (raw.includes("NEED_INSTALL_PERMISSION")) {
      code = "update_permission";
      msg = "请先允许盘坊安装应用，然后回来再点一次更新";
    } else if (raw.includes("APK_SIGNATURE_MISMATCH") || raw.includes("签名或包名校验不通过")) {
      // 手机上的盘坊不是官方安装包（老密钥、测试包或改版）→ 系统不允许覆盖安装。
      // 重试多少遍都没用，只能卸载重装，所以别让它落到「操作失败，请重试」。
      code = "update_signature";
      msg = "这个更新包装不上：手机上的盘坊和官方包不一致，请卸载后重新安装";
    } else if (raw.includes("更新服务正忙")) {
      code = "update_busy";
      msg = "更新服务正忙，请稍后重试";
    } else if (raw.includes("更新服务器返回 HTTP")) {
      code = "update_http";
      msg = "更新服务暂时不可用，请稍后重试";
    } else if (raw.includes("更新信息解析失败")) {
      code = "update_parse";
      msg = "更新信息读取失败，请稍后重试";
    } else if (raw.includes("error sending request") || raw.includes("error decoding response body")) {
      // 传输层偶发失败（DNS/连接/TLS 抖动；本 App 每次调用都新建连接，更易撞上）——重试通常就好
      code = "network";
      msg = "网络不太稳定，请重试";
    }
    // 拆包安装失败时保留「第 N/M 个表盘」上下文（一句话说清是哪一包失败）
    const pkg = raw.match(/第 \d+\/\d+ 个表盘/);
    if (step) diagReport(step, code, raw);
    return pkg ? `${pkg[0]}安装失败：${msg}` : msg;
  };

  /**
   * 登录表单失败：后端给的中文提示可以原样上屏（「账号或密码不正确」这类能照做）；
   * anyhow 链 / 英文传输错误只给人话 —— 与 humanize 同一条铁律。
   */
  const loginMessage = (err: unknown): string => {
    const raw = String(err);
    console.error("[login]", raw);
    const first = raw.split("\n")[0].trim();
    const human =
      /[\u4e00-\u9fa5]/.test(first) && first.length <= 30 && !/error|caused by|https?:|url/i.test(first);
    // 同一件事（密码不对）会分别从两条路进来：模块直接给中文，或者只给 70016 的英文原文。
    // 两句话统一成一句，别让买家看到两种说法。
    if (human) return /用户名或密码错误/.test(first) ? "账号或密码不正确，请确认后重试" : first;
    // 小米把「账号或密码不对」回成 code=70016 + 一个固定的 _sign，账号模块认不出是密码问题，
    // 只报「credential challenge again」。这句原文会被下面兜底成「请登录您的小米账号」——
    // 买家明明正在登录，看起来就像点了没反应（2026-10-30 线上集中出现）。
    if (/70016|credential challenge/i.test(raw)) {
      return "账号或密码不正确，请确认后重试";
    }
    // 连续几次不对后小米会改要人机验证码（87001 / manMachine）：App 里没有输验证码的地方，
    // 只能让买家先去官方渠道把账号密码确认好。
    if (/87001|manMachine|验证码输入错误/i.test(raw)) {
      return "小米要求人机验证，请稍后再试或先重置密码";
    }
    if (/error sending request|error decoding|timeout|dns|connect/i.test(raw)) {
      return "网络不太好，请检查网络后重试";
    }
    return "请登录您的小米账号";
  };
  /** 每次点击至少让转圈显示这么久：否则「点不动」和「秒失败」在屏幕上看不出区别（排查困难） */
  const MIN_SPIN_MS = 400;
  /** 浮窗与底栏（Tab 栏/编辑页应用栏/裁剪页面板）的固定间距（px） */
  const TOAST_GAP = 16;

  const [activeTab, setActiveTab] = useState<TabKey>(boot.tab);
  /**
   * 全局浮窗：success=绿勾（操作完成）；info=蓝色提示（下一步怎么做）；
   * error=红叉（失败/拒绝）。
   */
  const [toast, setToast] = useState<{ msg: string; kind: "success" | "info" | "error" } | null>(null);
  /** 当前提示条的自动关闭定时器：每次新提示先清旧的，避免连续 Toast 互相掐灭 */
  const toastTimerRef = useRef<number | null>(null);
  /** 当前页面底栏高度（px）：浮窗据此定位，与底栏保持固定间距 */
  const [bottomBarH, setBottomBarH] = useState(0);

  // 页面切换后测量底栏（data-pf-bottombar）高度：底栏低浮窗就低、底栏高浮窗跟着抬，
  // 两者间距恒定（TOAST_GAP）。无底栏页面按 80px 的基础位置显示。
  useEffect(() => {
    const measure = () => {
      const el = document.querySelector("[data-pf-bottombar]");
      setBottomBarH(el ? Math.round(el.getBoundingClientRect().height) : 0);
    };
    measure();
    const t = window.setTimeout(measure, 120); // 等页面进场动画/布局稳定后复测一次
    return () => window.clearTimeout(t);
  }, [currentStep, activeTab]);

  // 设置项状态（本地持久化：localStorage）
  // 「本地资源安装」入口默认关闭（用户要求：首页默认只显示兑换付费表盘）
  const [enableLocalInstall, setEnableLocalInstall] = useState(() => readStoredFlag("panfang.enableLocalInstall", false));
  /** 首页「4 步上手」入口是否已看过（真实状态判断：走过一次就不再打扰） */
  const [onboardingSeen, setOnboardingSeen] = useState(() => readStoredFlag(ONBOARDING_FLAG, false));
  /** 3 步聚光灯引导是否看过 */
  const [spotlightSeen, setSpotlightSeen] = useState(() => readStoredFlag(SPOTLIGHT_FLAG, false));
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  /** 关闭聚光灯：记已读；顺手把旧的新手卡也收掉，避免首页还留着一张过时入口 */
  const closeSpotlight = () => {
    setSpotlightOpen(false);
    setSpotlightSeen(true);
    storeFlag(SPOTLIGHT_FLAG, true);
    if (!onboardingSeen) {
      setOnboardingSeen(true);
      storeFlag(ONBOARDING_FLAG, true);
    }
  };

  // 付费表盘：绑定态 / 已购列表 / 本机设备屏幕（判断"能不能装"）
  const [paidBound, setPaidBound] = useState(false);
  const [paidDisplay, setPaidDisplay] = useState<string | null>(null);
  /**
   * 爱发电 / 小米账号的「能给卖家看」的身份：
   * 买家报障时只会发一张账号页截图，卖家得靠这些把人对上（尾号 4 位对不上任何人）。
   * 老登录态里可能还没有 afdian_user_id —— 拉一次已购列表就会由 `/v1/me` 补上。
   */
  const [paidAfdianId, setPaidAfdianId] = useState("");
  const [paidAfdianName, setPaidAfdianName] = useState("");
  const [miUserId, setMiUserId] = useState("");
  /**
   * 会员档位：`top` = 尊享 / 金主（8 元及以上），`basic` = 轻悦（6 元）。
   * 只用于集市显示会员价，真正扣款按爱发电那边配的会员价。
   */
  const [memberTier, setMemberTier] = useState<"top" | "basic" | null>(null);
  /**
   * 会员称呼（尊享 / 金主 / 轻悦）：金主与尊享权限相同，只换文案。
   * 老服务端不下发 `member.name`，按 tier 兜底成尊享 / 轻悦。
   */
  const [memberTierName, setMemberTierName] = useState<"尊享" | "金主" | "轻悦" | null>(null);
  /** 集市徽章 / 权益弹窗用的会员称呼（金主会员 / 尊享会员 / 轻悦会员） */
  const memberTitle =
    memberTier === "top"
      ? memberTierName === "金主"
        ? "金主会员"
        : "尊享会员"
      : memberTier === "basic"
        ? "轻悦会员"
        : null;
  /**
   * 从 `paid_list`（= 服务端 `/v1/me`）的响应里取爱发电身份与会员档位。
   * 老服务端没有 `afdian` 段就什么都不做，保持原值（账号页退回显示尾号）。
   */
  const applyAfdianIdentity = (d: PaidListResponse | null) => {
    // 会员档位（集市显示会员价用）：老服务端没有 `member` 段 → 按非会员处理
    const tier = d?.member?.tier === "top" ? "top" : d?.member?.tier === "basic" ? "basic" : null;
    setMemberTier(tier);
    // 称呼：金主与尊享同权限，只换文案；老服务端没有 `name` → 沿用尊享 / 轻悦
    setMemberTierName(
      tier === "top"
        ? d?.member?.name === "金主"
          ? "金主"
          : "尊享"
        : tier === "basic"
          ? "轻悦"
          : null
    );
    if (!d?.afdian) return;
    setPaidAfdianId(d.afdian.user_id ?? "");
    setPaidAfdianName(d.afdian.name ?? "");
  };
  const [paidProducts, setPaidProducts] = useState<PaidProduct[]>([]);
  /**
   * 有新版本的已购表盘数（首页卡片角标 + 文案用）：
   * 单位是**资源**（一个购买链接一个），行内有任一设备行可更新就算一个。
   */
  const paidUpdateCount = paidProducts.reduce(
    (n, p) => n + (p.variants.some(v => v.has_update) ? 1 : 0),
    0
  );
  const [paidShopUrl, setPaidShopUrl] = useState<string | null>(null);
  /** 绑定方式：oauth（爱发电授权页，正式） / dev（联调） / none（未开放） */
  const [paidMode, setPaidMode] = useState<"oauth" | "dev" | "none" | null>(null);
  /** 正在等浏览器里完成授权时的会话号（null = 没在等） */
  const paidOauthState = useRef<string | null>(null);
  const paidOauthTimer = useRef<number | null>(null);
  /**
   * 等待授权期间的授权页地址。
   * 系统浏览器没被唤起（部分机型、纯净模式、没设默认浏览器）时，用户可以把这条链接
   * 复制出来自己到浏览器里打开 —— 2026-11-05 买家反馈「卡在等待授权，跳不过去」。
   */
  const [paidOauthUrl, setPaidOauthUrl] = useState<string | null>(null);
  /** 刚点过复制：图标换成对勾，两秒后回退 */
  const [paidOauthCopied, setPaidOauthCopied] = useState(false);
  const [paidScreen, setPaidScreen] = useState<[number, number] | null>(null);
  /** 本机安装记录（纯本地读）：管理页把「设备上的表盘」对上资源、标「可更新」用 */
  const [paidInstalls, setPaidInstalls] = useState<PaidInstallRecord[]>([]);
  const [paidLoaded, setPaidLoaded] = useState(false);
  /** 「暂不支持当前设备」折叠组：默认收起，别挤占首屏 */
  const [paidUnsupportedOpen, setPaidUnsupportedOpen] = useState(false);
  const [paidBusy, setPaidBusy] = useState(false);
  /** 等待授权时手动「立即检查」：只查一次，不销毁当前授权会话 */
  const [paidChecking, setPaidChecking] = useState(false);
  /** 付费安装失败后「重试安装」用：重试装的就是上次勾的那几个包体（fileIds=null = 整组装） */
  const paidTarget = useRef<{
    product: PaidProduct;
    variant: PaidVariant;
    fileIds: string[] | null;
  } | null>(null);
  /** 多包体安装前的「勾选包体」浮层：files = 该版本全部包体（顺序即表盘1..N），picked = 勾选状态 */
  const [installPicker, setInstallPicker] = useState<{
    product: PaidProduct;
    variant: PaidVariant;
    files: PaidFile[];
    picked: boolean[];
    /** true = 更新（默认只勾变化的包，未变的标「已是最新」）；false = 全新安装 */
    updateMode: boolean;
    /** 与 files 一一对应：normal / update / new / latest */
    status: ("normal" | "update" | "new" | "latest")[];
  } | null>(null);
  /** 点了安装、正在读包体列表的资源（按钮转「准备中…」；与 installBusyRef 一起挡连点） */
  const [installPreparing, setInstallPreparing] = useState<string | null>(null);

  // —— 全局折叠标题与顶栏模糊 ——
  // —— 全局折叠标题 ——
  // 大标题在滚动流内部 1:1 跟手滚动；有效上推距离（scrollTop + 橡皮筋向上位移动量）超过阈值时平滑切换为居中顶栏小标题，
  // 静止或轻滑（<44px）保持大标题不误切，短页继续上推越过顶栏也能正常切成小标题而不被白推出屏幕。
  const collapseTitleRef = useRef<HTMLHeadingElement | null>(null);
  const collapseSmallRef = useRef<HTMLDivElement | null>(null);
  /** 当前是不是「小标题」态：只在翻转时写一次 DOM */
  const collapseCollapsedRef = useRef(false);
  const collapseScrollRef = useRef(0);
  const rbOffsetYRef = useRef(0);

  /** 根据 scrollTop + 橡皮筋上推量同步大小标题显隐（迟滞：>44px 折叠，<=32px 展开） */
  const updateTabHeader = () => {
    const effective = collapseScrollRef.current + Math.max(0, -rbOffsetYRef.current);
    const wasCollapsed = collapseCollapsedRef.current;
    const collapsed = wasCollapsed ? effective > 32 : effective > TITLE_SWITCH_AT;
    if (collapsed === wasCollapsed) return;
    collapseCollapsedRef.current = collapsed;
    const big = collapseTitleRef.current;
    const small = collapseSmallRef.current;
    if (big) big.dataset.hide = collapsed ? "1" : "0";
    if (small) small.dataset.show = collapsed ? "1" : "0";
  };

  const handleTabScroll = (e: React.UIEvent<HTMLDivElement>) => {
    collapseScrollRef.current = e.currentTarget.scrollTop;
    updateTabHeader();
  };

  // 切 Tab / 回到主界面：大小标题按该 Tab 记住的滚动位置复位（列表回到原位后标题也保持折叠态）
  useEffect(() => {
    if (currentStep !== "main") return;
    collapseScrollRef.current = readScroll(`main/${activeTab}`);
    rbOffsetYRef.current = 0;
    updateTabHeader();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, currentStep]);

  const installBusyRef = useRef(false);
  /** 全站安装浮层的阶段：所有安装（集市/付费/本地/外部模块）都走这一层 */
  const [installSheetPhase, setInstallSheetPhase] = useState<InstallSheetPhase>("idle");
  /** 外部模块（视频/景深等）交给浮层的安装任务：失败重试时按它重跑 */
  const customInstallTaskRef = useRef<{
    name: string;
    kind?: "watchface" | "quickapp";
    run: () => Promise<void>;
    onSuccess?: () => void;
    errorMessage?: (err: unknown) => string;
  } | null>(null);
  /** 这次本地安装装的是什么：表盘有「设为当前」那一步，快应用没有 → 进度文案要分开 */
  const installKindRef = useRef<"watchface" | "quickapp">("watchface");
  const [installProgress, setInstallProgress] = useState(0);
  /** 安装剩余时间（秒）：按最近十几秒的进度增量估；还没攒够样本时是 null */
  const [installEtaSec, setInstallEtaSec] = useState<number | null>(null);
  /** 进度采样：只留最近 ~12 秒，进度回退 = 新的一轮（付费下载 → 传输会回到 0） */
  const etaSamples = useRef<{ t: number; p: number }[]>([]);
  const resetInstallEta = () => {
    etaSamples.current = [];
    setInstallEtaSec(null);
  };
  /** 喂一次进度（0~1）。传输/编辑传图的进度都按分片计，和字节数线性对应，可直接外推剩余时间。 */
  const noteInstallEta = (ratio: number) => {
    if (!Number.isFinite(ratio)) return;
    if (ratio <= 0) {
      resetInstallEta();
      return;
    }
    const now = Date.now();
    const samples = etaSamples.current;
    const last = samples[samples.length - 1];
    if (last && ratio + 1e-6 < last.p) samples.length = 0;
    samples.push({ t: now, p: ratio });
    while (samples.length > 2 && now - samples[0].t > 12_000) samples.shift();
    const first = samples[0];
    const spanSec = (now - first.t) / 1000;
    // 至少 3 秒的样本才给数字：第一批是满窗口突发，太早外推会低估（显示 20 秒、实际 3 分钟）
    if (spanSec >= 3 && ratio > first.p) {
      const rate = (ratio - first.p) / spanSec;
      if (rate > 0) setInstallEtaSec((1 - ratio) / rate);
    }
  };
  const [progressPhase, setProgressPhase] = useState("正在验证兑换凭证...");
  const [dialName, setDialName] = useState("雾屿蓝");
  /** 这次安装来自哪里：付费 / 本地 .bin / 集市 /（视频、景深等）外部模块 → 决定失败后「重试安装」怎么重试 */
  const [installSource, setInstallSource] = useState<"paid" | "local" | "market" | "custom">("paid");
  /** 本地安装的待装文件（失败重试要用同一份字节或作品 ID，不再让用户重选文件） */
  const localInstall = useRef<{
    addr: string;
    b64?: string;
    projectId?: string;
    ext: string;
    rewriteId?: string;
  } | null>(null);

  // —— 集市（免费表盘）：列表按当前设备画布刷新；详情页用 marketDetail ——
  const [marketFaces, setMarketFaces] = useState<MarketFace[]>([]);
  const [marketBanners, setMarketBanners] = useState<MarketBanner[]>([]);
  const [marketLoaded, setMarketLoaded] = useState(false);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  /** 有更新的免费表盘数（集市 Tab 的小圆点 + 管理页标记用） */
  const [marketUpdateCount, setMarketUpdateCount] = useState(0);
  const [marketDetail, setMarketDetail] = useState<MarketFace | null>(null);
  /** 当前设备画布（认不出型号时为 null = 不过滤） */
  const [marketScreen, setMarketScreen] = useState<[number, number] | null>(null);
  /** 当前设备是不是小米手环 9 Pro（服务端判定后回传；用于把屏蔽项按钮置灰） */
  const [marketNinePro, setMarketNinePro] = useState(false);
  /** 当前设备的 AstroBox 代号（如 xmrw5 = 红米手表 5）：与 face.blockModels 比对 */
  const [marketDeviceCode, setMarketDeviceCode] = useState<string | null>(null);
  /** 后台按型号屏蔽（红米手表 5 等）：当前设备代号命中就不能装 */
  const marketBlockedForDevice = (face: MarketFace) =>
    !!marketDeviceCode &&
    (face.blockModels || "")
      .split(",")
      .map(s => s.trim())
      .includes(marketDeviceCode);
  /** 标签筛选（空数组 = 全部）；多选按交集过滤，付费/免费互斥 */
  const [marketTagsSelected, setMarketTagsSelected] = useState<string[]>([]);
  /** 标签菜单展开状态：标签多，收起来只占一行，展开后流式铺开 */
  const [marketTagMenu, setMarketTagMenu] = useState(false);
  /** 搜索框和筛选按钮这一行，用于定位筛选浮窗 */
  const marketTagWrapRef = useRef<HTMLDivElement | null>(null);
  /** 搜索框：按表盘名 / 标签关键字过滤（与标签筛选叠加） */
  const [marketQuery, setMarketQuery] = useState("");
  const [marketBannerIndex, setMarketBannerIndex] = useState(0);
  const marketBannerRef = useRef<HTMLDivElement | null>(null);
  /** 「我已购买」轻确认弹窗：未绑定爱发电时从详情页触发 */
  const [marketOwnedAsk, setMarketOwnedAsk] = useState(false);
  /** 「刷新授权」进行中：按钮转「刷新中…」并禁用，避免连点 */
  const [marketOwnedRefreshing, setMarketOwnedRefreshing] = useState(false);
  /** 会员权益说明弹窗（点集市标题右侧会员微章打开） */
  const [memberBenefitOpen, setMemberBenefitOpen] = useState(false);
  /** 集市卡片网格与实测可用的图片宽度（一排 3 个，宽画布要等比缩） */
  const marketGridRef = useRef<HTMLDivElement | null>(null);
  const [marketCardInnerW, setMarketCardInnerW] = useState(0);
  // —— 集市「快应用」分类（2026-11-30）：与表盘分开一套列表状态，切换时互不干扰 ——
  const [marketMode, setMarketMode] = useState<"watchface" | "quickapp">("watchface");
  /** 切换分类前那一刻的滚动位置：切换后保持在这个位置（同一个页面，只是内容替换） */
  const marketSwitchScrollRef = useRef(0);
  /** 上一次的集市分类：识别「这次刷新是不是分类切换」，切换那次走静默刷新 */
  const marketModePrevRef = useRef<"watchface" | "quickapp">("watchface");
  const [marketApps, setMarketApps] = useState<MarketFace[]>([]);
  const [marketAppsLoaded, setMarketAppsLoaded] = useState(false);
  const [marketAppsLoading, setMarketAppsLoading] = useState(false);
  const [marketAppsError, setMarketAppsError] = useState<string | null>(null);
  /** 快应用搜索词与表盘的 marketQuery 分开记 */
  const [marketAppQuery, setMarketAppQuery] = useState("");
  /** 快应用分类筛选（null = 全部；tags[0] 是服务端归好的 工具/游戏/其他） */
  const [marketAppCat, setMarketAppCat] = useState<string | null>(null);
  /** 快应用分类浮层展开状态 */
  const [marketAppCatMenu, setMarketAppCatMenu] = useState(false);
  /** 正在卸载的快应用资源 id：按钮显示「卸载中」并禁用，防连点 */
  const [uninstallingId, setUninstallingId] = useState<string | null>(null);
  /**
   * 量一次集市卡片的内宽：列宽 = (网格宽 - 两个 gap) / 3，再减卡片左右 padding。
   * 用 ResizeObserver 而不是 CSS aspect-ratio —— 降级构建要跑 Chrome 83（aspect-ratio 要 88+）。
   */
  useLayoutEffect(() => {
    if (currentStep !== "main" || activeTab !== "market") return;
    const el = marketGridRef.current;
    if (!el) return;
    const measure = () => {
      // 没有白卡、也没有卡片内边距：列宽 = (网格宽 - 两个 gap) / 3
      const w = Math.floor((el.clientWidth - 24) / 3);
      if (w > 0) setMarketCardInnerW(prev => (w === prev ? prev : w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, activeTab, marketLoaded]);
  /** 集市安装失败后「重试安装」用 */
  const marketTarget = useRef<{ face: MarketFace; addr: string } | null>(null);
  const [previewPicker, setPreviewPicker] = useState<{ face: MarketFace; addr: string } | null>(null);
  const previewResume = useRef<{ face: MarketFace; addr: string; packages: MarketPreviewPackage[] } | null>(null);
  const previewProgressLabel = useRef("");

  const closeMarketFilters = () => {
    setMarketTagMenu(false);
    setMarketAppCatMenu(false);
  };

  /**
   * 切换一个筛选标签：null = 清空全部；已选中则移除，未选中则加入。
   * 「付费 / 免费」是资源性质，互斥：选一个就自动取消另一个。
   */
  const toggleMarketTag = (tag: string | null) => {
    if (tag === null) {
      setMarketTagsSelected([]);
      return;
    }
    setMarketTagsSelected(prev => {
      if (prev.includes(tag)) return prev.filter(t => t !== tag);
      const next = tag === "付费" ? prev.filter(t => t !== "免费") : tag === "免费" ? prev.filter(t => t !== "付费") : prev;
      return [...next, tag];
    });
  };

  /** 本地安装确认页：选完文件先停在这里（显示文件信息 + 可选的「复写表盘 ID」） */
  const [pendingLocal, setPendingLocal] = useState<{
    addr: string;
    b64: string;
    ext: string;
    name: string;
    size: number;
    kind: LocalPayloadProbe["kind"];
    originalId: string | null;
    /** vivo 快应用才有：manifest 里的应用名 / 包名 / 版本 */
    appName: string | null;
    appPackage: string | null;
    appVersion: string | null;
  } | null>(null);
  /** 是否复写 ID（默认关：不改文件的行为和以前一致，用户自己选） */
  const [rewriteIdOn, setRewriteIdOn] = useState(false);
  /** 复写用的新 ID（默认随机生成，用户可改） */
  const [rewriteId, setRewriteId] = useState("");
  /** 手环上已有的表盘 ID（只用于确认页提前提示冲突；null = 还没取到） */
  const [deviceIdList, setDeviceIdList] = useState<string[] | null>(null);
  /** 列表没取到（断链/超时）：确认页如实说「安装时再查一遍」，不假装已核对 */
  const [deviceIdFailed, setDeviceIdFailed] = useState(false);

  const [dials, setDials] = useState<InstalledDial[]>(() => boot.dials);
  /** 当前连接设备上已安装的快应用（设备管理页「我的快应用」卡片） */
  const [quickApps, setQuickApps] = useState<InstalledQuickApp[]>([]);
  const [quickAppsLoading, setQuickAppsLoading] = useState(false);
  const [uninstallingQuickAppPkg, setUninstallingQuickAppPkg] = useState<string | null>(null);
  const [uninstallConfirmApp, setUninstallConfirmApp] = useState<InstalledQuickApp | null>(null);
  /** 首次进首页且设备 / 爱发电 / 表盘都还没齐：延迟 450ms 自动打开聚光灯引导 */
  useEffect(() => {
    if (
      currentStep !== "main" ||
      activeTab !== "home" ||
      spotlightSeen ||
      spotlightOpen ||
      (isDeviceConnected && paidBound && dials.length > 0)
    ) {
      return;
    }
    const t = window.setTimeout(() => setSpotlightOpen(true), 450);
    return () => window.clearTimeout(t);
  }, [currentStep, activeTab, spotlightSeen, spotlightOpen, isDeviceConnected, paidBound, dials.length]);
  /** 本地视频表盘作品：按成品表盘 ID 索引，管理页据此标「视频」并接回制作页 */
  const [videoDialProjects, setVideoDialProjects] = useState<
    Record<string, VideoDialProject>
  >({});
  /** 视频表盘模板样式 ID → 透明时钟叠层 URL（管理页给视频表盘缩略图补齐真实时间图层） */
  const [videoOverlayByStyle, setVideoOverlayByStyle] = useState<Record<string, string>>({});
  /** 管理页「我的表盘」白卡是否处于管理模式（显露启用/卸载按钮） */
  const [manageEditing, setManageEditing] = useState(false);
  const manageLongPressRef = useRef<number | null>(null);
  const manageLongPressedRef = useRef(false);
  const manageLongPressStartRef = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    setManageEditing(false);
    manageLongPressedRef.current = false;
    manageLongPressStartRef.current = null;
    if (manageLongPressRef.current !== null) {
      window.clearTimeout(manageLongPressRef.current);
      manageLongPressRef.current = null;
    }
  }, [currentStep, activeTab, selectedDevice.id]);
  /** 从管理页点开某个已装视频表盘时，交给视频表盘页直接打开的作品 ID */
  const [videoOpenId, setVideoOpenId] = useState("");
  const [editingDial, setEditingDial] = useState<InstalledDial | null>(boot.editingDial);

  // —— 页面滚动位置记忆 ——
  // 一级 Tab：切 Tab / 进二级页都保留各自位置（前进进入别的页面不会动它们）。
  // 二级列表：前进进入时由 applyRoute 里的 resetScroll 清零，返回时由 hook 恢复。
  const tabHomeScroll = useScrollMemory("main/home", {
    active: currentStep === "main" && activeTab === "home"
  });
  const tabMarketScroll = useScrollMemory("main/market", {
    active: currentStep === "main" && activeTab === "market",
    ready: marketLoaded,
    itemCount: marketFaces.length
  });
  const tabManageScroll = useScrollMemory("main/manage", {
    active: currentStep === "main" && activeTab === "manage",
    itemCount: dials.length
  });
  const tabSettingsScroll = useScrollMemory("main/settings", {
    active: currentStep === "main" && activeTab === "settings"
  });
  /** 已购表盘列表：点安装会升起底部浮层，返回要回到原来的位置 */
  const paidDialsScroll = useScrollMemory("paid/dials", {
    active: currentStep === "paid_dials",
    ready: paidLoaded,
    itemCount: paidProducts.length
  });
  /** 集市详情：从详情里点安装再返回，也要回到原位置 */
  const marketDetailScroll = useScrollMemory("market/item", {
    active: currentStep === "market_detail" && !!marketDetail
  });
  /** 设置 › 账号：会压一层登录页；设置 › 设备：会压 vivo 扫描 / 连接帮助 */
  const settingsAccountScroll = useScrollMemory("settings/account", {
    active: currentStep === "settings_account"
  });
  const settingsDeviceScroll = useScrollMemory("settings/device", {
    active: currentStep === "settings_device"
  });
  /** 关于页：可以继续进开发者 / 开源许可 */
  const aboutScroll = useScrollMemory("about", { active: currentStep === "about_app" });
  /** 选择设备：切换小米账号会压一层登录页 */
  const deviceSelectScroll = useScrollMemory("devices", {
    active: currentStep === "device_select"
  });

  /** 换设备 = 各 Tab 的列表内容整个变了：记住的位置作废，下次进入从顶部开始 */
  const scrollMemoryDeviceId = useRef(selectedDevice.id);
  useEffect(() => {
    if (scrollMemoryDeviceId.current === selectedDevice.id) return;
    scrollMemoryDeviceId.current = selectedDevice.id;
    resetScroll("main/home");
    resetScroll("main/market");
    resetScroll("main/manage");
    resetScroll("main/settings");
  }, [selectedDevice.id]);

  // 动作表（Action Sheet）状态
  const [activeActionSheetDial, setActiveActionSheetDial] = useState<InstalledDial | null>(null);
  /**
   * 「⋯」菜单的屏幕坐标（视口坐标）。
   * 菜单**不能**渲染在表盘卡片内部：卡片带 `contain: paint`（pf-list-item），
   * 会把超出卡片的浮层裁掉。这里记下按钮位置，浮层统一画在页面顶层。
   */
  const [actionSheetPos, setActionSheetPos] = useState<{ left: number; top: number } | null>(null);
  const [uninstallConfirmDial, setUninstallConfirmDial] = useState<InstalledDial | null>(null);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [xiaomiLoggingOut, setXiaomiLoggingOut] = useState(false);
  /** 爱发电账号的二次确认框：退出登录 / 换账号（换账号 = 退出后直接去授权页） */
  const [paidAccountConfirm, setPaidAccountConfirm] = useState<null | "logout" | "switch">(null);
  /** 从设备列表移除的二次确认（只移除列表项，小米账号不动） */
  const [deviceRemoveConfirm, setDeviceRemoveConfirm] = useState<DeviceItem | null>(null);
  /** 设备卡右侧「⋯」弹出的操作菜单（贴着按钮的位置：x/y 是视口坐标） */
  const [deviceMenu, setDeviceMenu] = useState<
    { device: DeviceItem; x: number; y: number } | null
  >(null);

  // App 自更新（安卓）：检查结果 / 「发现新版本」对话框 / 下载进度浮层
  const [appUpdate, setAppUpdate] = useState<AppUpdateCheck | null>(null);
  const [appUpdatePrompt, setAppUpdatePrompt] = useState(false);
  const [appUpdatePhase, setAppUpdatePhase] = useState<{ step: "downloading" | "installing"; percent: number } | null>(null);
  /** 首次进入视频表盘：使用建议与风险说明（固定弹窗，点遮罩不关） */
  const [videoNoticeOpen, setVideoNoticeOpen] = useState(false);
  /** 上次检查到的新版本号（localStorage 记住）：关于页在没有实时结果时也能显示「有新版本」 */
  const [appUpdateKnown, setAppUpdateKnown] = useState<string | null>(() => {
    try {
      return localStorage.getItem("panfang.updateKnown") || null;
    } catch {
      return null;
    }
  });

  /**
   * 检查更新。
   * - startup：开屏自动查，查到新版本直接弹窗（就是「开屏更新通知」）；查不到或失败都不打扰
   * - manual：关于页手动点，没新版本也给一条浮窗
   */
  const runAppUpdateCheck = async (mode: "startup" | "manual") => {
    const silent = mode === "startup";
    if (!invoke) {
      if (!silent) showToast("浏览器预览里没有更新检查", "error");
      return;
    }
    try {
      const r = await appUpdateCheck();
      setAppUpdate(r);
      try {
        localStorage.setItem("panfang.updateCheckedAt", String(Date.now()));
      } catch {
        /* 存不下就算了，只是节流无效 */
      }
      // 灰度版：启动检查不弹窗、不落“有新版本”角标；只有手动检查才提示。
      if (r.available && r.silent && silent) {
        setAppUpdate(null);
        setAppUpdateKnown(null);
        try {
          localStorage.removeItem("panfang.updateKnown");
        } catch {
          /* 同上 */
        }
        return;
      }
      if (!r.available) {
        setAppUpdateKnown(null);
        try {
          localStorage.removeItem("panfang.updateKnown");
        } catch {
          /* 同上 */
        }
        if (!silent) showToast(`已是最新版本 v${r.current}`);
        return;
      }
      const vn = r.version_name || "";
      setAppUpdateKnown(vn || null);
      try {
        localStorage.setItem("panfang.updateKnown", vn);
      } catch {
        /* 同上 */
      }
      // 开屏弹窗：刚点过「稍后」的同一版本 24 小时内不再打扰（强制更新每次都弹）
      if (silent && !r.mandatory) {
        const snoozed = readUpdateSnooze();
        if (snoozed && snoozed.version === vn && Date.now() - snoozed.at < APP_UPDATE_SNOOZE_MS) {
          return;
        }
      }
      setAppUpdatePrompt(true);
    } catch (err) {
      if (!silent) showToast(humanize(err, "update_check"), "error");
    }
  };

  /** 点「立即更新」：下载（进度浮层 + 保持屏幕常亮）→ 校验 → 调系统安装器。 */
  const startAppUpdate = async () => {
    setAppUpdatePrompt(false);
    setAppUpdatePhase({ step: "downloading", percent: 0 });
    // 下载期间不熄屏：息屏后进程可能被 ROM 冻结，下载就断在半路（与装表盘同一条经验）
    setKeepScreenOn(true);
    let off: (() => void) | null = null;
    try {
      if (listen) {
        off = await listen("wf-app-update-progress", ev => {
          const p = (ev.payload || {}) as { percent?: number };
          setAppUpdatePhase(prev =>
            prev ? { step: "downloading", percent: typeof p.percent === "number" ? p.percent : prev.percent } : prev
          );
        });
      }
      const dl = await appUpdateDownload();
      setAppUpdatePhase({ step: "installing", percent: 100 });
      const r = await appUpdateInstall(dl.path);
      if (r?.needs_permission) {
        showToast("请先允许盘坊安装应用，然后回来再点一次更新", "error");
      } else {
        showToast("安装器已打开，按提示点「安装」即可");
      }
    } catch (err) {
      showToast(humanize(err, "update"), "error");
    } finally {
      setKeepScreenOn(false);
      setAppUpdatePhase(null);
      off?.();
    }
  };

  // 开屏检查更新：每次启动都问一次（10 分钟节流只为挡同一进程内的重挂载）。
  // 查到新版本直接弹「发现新版本」——这是买家侧最主要的更新提醒入口；
  // 之前只往「关于应用」挂一个小角标，买家基本看不到。
  useEffect(() => {
    if (!invoke) return;
    let last = 0;
    try {
      last = Number(localStorage.getItem("panfang.updateCheckedAt") || 0) || 0;
    } catch {
      /* 读不到就当没查过 */
    }
    if (Date.now() - last < 10 * 60 * 1000) return;
    // 等首屏出来再查：弹窗要落在登录页/首页之上，而不是和启动恢复抢同一帧
    const t = window.setTimeout(() => {
      void runAppUpdateCheck("startup");
    }, 1200);
    return () => window.clearTimeout(t);
    // 只在启动时挂一次：节流与「稍后」都在检查逻辑里
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 第一次进视频表盘：先说明推荐设置和风险，必须点「我已知晓」才能继续。
  useEffect(() => {
    if (currentStep !== "video_watchface") return;
    try {
      if (localStorage.getItem(VIDEO_NOTICE_ACK_KEY) === "1") return;
    } catch {
      /* 读不到就弹，宁可多提示一次 */
    }
    setVideoNoticeOpen(true);
  }, [currentStep]);

  const ackVideoNotice = () => {
    try {
      localStorage.setItem(VIDEO_NOTICE_ACK_KEY, "1");
    } catch {
      /* 存不下就只关这一次 */
    }
    setVideoNoticeOpen(false);
  };

  // 登录页状态规范化（按单独交付版文档）
  const [loginButtonText, setLoginButtonText] = useState("登录");
  const [showLoginFallback, setShowLoginFallback] = useState(false); // 状态 B - 异常兜底
  const [loginError, setLoginError] = useState<string | null>(null); // 状态 C - 错误行内提示

  // 错误态样例状态（行内红色提示）
  const [paidError, setPaidError] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  /** 本页点过重连后才展示「还是没连上」：刚进来时的旧错误不该先吓用户一跳 */
  const [helpRetried, setHelpRetried] = useState(false);
  /** 最近一次连不上的设备（失败引导卡与帮助页的「重新连接」都用它，避免用户回去重找） */
  const [failedDevice, setFailedDevice] = useState<DeviceItem | null>(null);
  /** 连续失败次数（连上即清零）：到 3 次主动问一句「要不要看看怎么连」 */
  const connectFailStreak = useRef(0);
  const [showConnectHelpPrompt, setShowConnectHelpPrompt] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  /** 多包体安装中：用户可以「装完当前就停」（只有一次装多个包时才出现） */
  const [installStoppable, setInstallStoppable] = useState(false);
  /** 已经点了「装完当前就停」（按钮变成等待态，别再重复点） */
  const [installStopRequested, setInstallStopRequested] = useState(false);
  /** 中断后的安装结果：成功浮层要说清「装了 N/M 个」，不能假装全装完 */
  const [installPartial, setInstallPartial] = useState<{ installed: number; total: number } | null>(null);

  // 空态样例触发与展示状态
  const [mockDevicesList, setMockDevicesList] = useState<DeviceItem[]>(() => {
    // 真机上先挂本机记住的 vivo 设备（小米设备等账号恢复后再填）；
    // 浏览器预览仍用演示设备。
    if (invoke) return readVivoDevices();
    return MOCK_DEVICES;
  });
  // —— vivo 扫描（附近的手表）——
  const [vivoScanning, setVivoScanning] = useState(false);
  /** 这一轮是否已经搜过（搜完没结果时按钮要变成「重新搜索」并给提示） */
  const [vivoSearched, setVivoSearched] = useState(false);
  const [vivoFound, setVivoFound] = useState<{ id: string; name: string }[]>([]);
  const vivoScanTimer = useRef<number | null>(null);
  /** 已从设备列表移除的设备 id（mac）：小米账号里不动，只在本机记住「别再列出来」 */
  const [hiddenDeviceIds, setHiddenDeviceIds] = useState<string[]>(() => readStoredList(HIDDEN_DEVICES_KEY));
  /** 移除名单的最新值（applyCloudDevices 会被启动/登录/2FA 等多处旧闭包调用，闭包里读 state 会拿到旧值） */
  const hiddenDeviceIdsRef = useRef(hiddenDeviceIds);
  hiddenDeviceIdsRef.current = hiddenDeviceIds;

  // ================= 页面栈：按「层级」返回（不是操作历史） =================
  // 单一事实来源：navStack（栈顶 = 当前页面）。规则（第三轮 4c）：
  //   - 一级界面（首页/管理/设置）之间切换**不产生返回记录** —— 栈里永远只有一条 `main/<tab>`，
  //     只把栈顶那条改写成当前 tab（replaceState），所以在任何一级界面按返回都直接退出 App；
  //   - 二级/三级页面（选择设备/编辑页/裁剪/关于/许可/开发者/兑换/安装）才 push 一层，返回按层级退。
  // 返回键（popstate）只做一件事：栈深 > 1 就退一格；栈里只剩根页面时不拦截（由系统退出 App）。

  /** 页面栈（栈底 = 根页面，从恢复出来的栈或登录页开始） */
  const navStack = useRef<string[]>([]);
  if (!navStack.current.length) navStack.current = boot.stack;
  /** 每次真正换 step 递增，给视口换 key，确保动画重新触发 */
  const [pageAnimSeq, setPageAnimSeq] = useState(0);
  /** 上一条路由的 step：同一个 step 内只换 Tab 时不重放页面动画 */
  const pageAnimStep = useRef<FlowStep>(boot.step);
  // 渲染时同步一次，applyRoute 里比较才不会用到旧值（安装浮层不换页面，也不影响这里）
  pageAnimStep.current = currentStep;
  /** 已压入浏览器历史的条目数（= 栈深 - 1） */
  const navDepth = useRef(0);
  /**
   * 应用内返回 / 关浮窗自己同步历史时，要忽略的那几次 popstate（记登记时间 + 落点路由）。
   * 用时间戳是因为 history.back() 在「历史已到底」时是同步空操作、**不会**产生 popstate：
   * 只记次数的话那次永远等不到消费，会泄漏下去吞掉用户的下一次真返回（真机上的「必须重启才好」）。
   */
  const ignorePop = useRef<Array<{ at: number; route: string }>>([]);
  /** 重置页面栈时挂起的根路由：popstate 到达后把落点条目改写成它 */
  const pendingReset = useRef<string | null>(null);
  /** 重置落点处理完之后还要再压在根页面上的那一层（例：装完直接进编辑页） */
  const pendingPush = useRef<string | null>(null);
  /** 启动时把页面栈镜像进浏览器历史只做一次 */
  const bootNavDone = useRef(false);

  /** 栈顶路由（当前页面） */
  const currentRoute = () => navStack.current[navStack.current.length - 1] || "login";

  /**
   * 路由 → 界面状态（所有换页的唯一出口）。
   * direction：forward = 前进进入（目标页从顶部开始，清掉上次离开时的位置）；
   *            back = 返回（保留目标页记住的位置，由页面里的 useScrollMemory 恢复）。
   * 一级 Tab 之间切换不吃 reset：各 Tab 都保留自己的位置。
   */
  const applyRoute = (route: string, direction: "forward" | "back" = "forward") => {
    const { step, tab } = parseRoute(route);
    if (step !== pageAnimStep.current) {
      pageAnimStep.current = step;
      setPageAnimSeq(seq => seq + 1);
    }
    if (direction === "forward" && step !== "main") resetScroll(route);
    setActiveTab(tab);
    setCurrentStep(step);
    // 换页时顺手收掉页面上的临时浮层：返回键切页后不该把「⋯」菜单/弹层留在新页面上
    setActiveActionSheetDial(null);
    setUninstallConfirmDial(null);
    setShowLogoutConfirm(false);
    setPaidAccountConfirm(null);
    setDeviceRemoveConfirm(null);
    setShowConnectHelpPrompt(false);
    setDeviceMenu(null);
    setGenExitAsk(false);
    closeMarketFilters();
    setMarketOwnedAsk(false);
    setPreviewPicker(null);
    setMemberBenefitOpen(false);
    // 从「怎么连上手环」返回 → 把设备浮窗还回去（它才是上一级界面，用户 2026-10-07 要求）
    if (helpFromDrawer.current && step !== "connect_help") {
      helpFromDrawer.current = false;
      setIsDeviceDrawerOpen(true);
      topIsOverlay.current = true;
    } else {
      setIsDeviceDrawerOpen(false);
    }
  };

  /** 登记一次「应用自己触发的 popstate」，并记下它应该落到的页面（popstate 里凭这两条认领） */
  const expectSelfPop = (route: string) => {
    ignorePop.current = [...ignorePop.current, { at: Date.now(), route }];
  };
  /** 撤销登记（history.back() 同步抛错、根本不会有 popstate 时） */
  const cancelSelfPop = () => {
    ignorePop.current = ignorePop.current.slice(0, -1);
  };

  /**
   * 一级界面之间切换（首页 / 管理 / 设置）：**不入栈**，只把栈顶那条改写成目标 tab。
   * 这样切来切去历史里始终只有一条 main 记录，返回键在一级界面直接退出 App。
   */
  const switchTab = (tab: TabKey) => {
    const route = `main/${tab}`;
    const stack = navStack.current;
    if (route === currentRoute()) {
      setActiveTab(tab);
      return;
    }
    navStack.current = [...stack.slice(0, -1), route];
    try {
      window.history.replaceState({ panfang: true, route }, "", `#${route}`);
    } catch {
      /* 忽略 */
    }
    applyRoute(route);
  };

  /** 进入二级/三级页面：压一层栈 + 压一条浏览器历史（按层级返回） */
  const pushRoute = (route: string) => {
    if (route === currentRoute()) return;
    navStack.current = [...navStack.current, route];
    topIsOverlay.current = false; // 新压的是一层真页面
    if (modalSentinelRef.current) {
      // 弹窗内直接跳转新页面：接管弹窗占用的 history 哨兵槽位，
      // 避免关闭弹窗的 useEffect 随后异步 window.history.back() 把新页面弹回去。
      modalSentinelRef.current = false;
      try {
        window.history.replaceState({ panfang: true, route }, "", `#${route}`);
      } catch {
        /* 忽略 */
      }
    } else {
      navDepth.current += 1;
      try {
        window.history.pushState({ panfang: true, route }, "", `#${route}`);
      } catch {
        /* 无 history（极少数环境）：返回键退化成系统默认行为 */
      }
    }
    applyRoute(route);
  };

  /** 当前历史栈顶是不是「设备浮窗」那一层（返回键据此只关浮窗、不跳页） */
  const topIsOverlay = useRef(false);
  /** 「怎么连上手环」是不是从浮窗进来的（返回时要把浮窗还回去） */
  const helpFromDrawer = useRef(false);

  /**
   * 打开设备浮窗 —— **当成一层覆盖层**：压一条历史条目。
   * 这样返回键/侧滑只会关掉浮窗、页面停在本页（用户 2026-10-07 要求）。
   */
  const openDeviceDrawer = () => {
    closeMarketFilters();
    setIsDeviceDrawerOpen(true);
    navDepth.current += 1;
    topIsOverlay.current = true;
    try {
      window.history.pushState(
        { panfang: true, route: currentRoute(), overlay: "device-drawer" },
        "",
        `#${currentRoute()}`
      );
    } catch {
      /* 无 history（极少数环境）：退化成原来的行为 */
    }
  };

  /** 点 X / 点遮罩关闭浮窗：顺手把那条历史消费掉，避免影响后面的返回 */
  const closeDeviceDrawer = () => {
    setIsDeviceDrawerOpen(false);
    if (navDepth.current > 0) {
      navDepth.current -= 1;
      expectSelfPop(currentRoute());
      try {
        window.history.back();
      } catch {
        cancelSelfPop();
      }
    }
    topIsOverlay.current = false;
  };

  // —— 托盘的下滑关闭动画 ——
  // 三个用途：点 ×、点遮罩、系统返回/侧滑。三者的区别只在「要不要动 history」，
  // 动画本身统一走 animateCloseDeviceDrawer，避免某条路径瞬间消失。
  const [sheetDrag, setSheetDrag] = useState(0);
  const [sheetDragging, setSheetDragging] = useState(false);
  const [sheetClosing, setSheetClosing] = useState(false);
  const sheetDragStart = useRef<number | null>(null);
  /** 用 ref 而不是 state：popstate 回调拿到的闭包是旧的，读 state 会误判 */
  const sheetClosingRef = useRef(false);

  /** 播完下滑动画再执行 afterUnmount（历史条目动不动由调用方决定） */
  const animateCloseDeviceDrawer = (afterUnmount: () => void) => {
    if (sheetClosingRef.current) return;
    sheetClosingRef.current = true;
    setSheetClosing(true);
    window.setTimeout(() => {
      sheetClosingRef.current = false;
      setSheetClosing(false);
      setSheetDrag(0);
      afterUnmount();
    }, 260);
  };

  /** 用户主动关（× / 遮罩）：动画结束后顺手消费掉那条历史条目 */
  const requestCloseDeviceDrawer = () => animateCloseDeviceDrawer(closeDeviceDrawer);

  // 每次进入「怎么连上手环」都从「还没重试」开始：红字只为本页的重连失败负责
  useEffect(() => {
    if (currentStep === "connect_help") setHelpRetried(false);
  }, [currentStep]);

  /** 打开「4 步上手」：首页入口看过一次就不再出现（设置里可随时再看） */
  const openOnboardingGuide = () => {
    if (!onboardingSeen) {
      setOnboardingSeen(true);
      storeFlag(ONBOARDING_FLAG, true);
    }
    pushRoute("guide");
  };

  /** 返回上一页（返回到栈里上一层；栈里没有上一层时退回 fallback 并把它当根页面） */
  const goBackOr = (fallback: string) => {
    if (navStack.current.length <= 1) {
      resetStackTo(fallback, undefined, "back");
      return;
    }
    navStack.current = navStack.current.slice(0, -1);
    applyRoute(currentRoute(), "back");
    if (navDepth.current > 0) {
      // 历史里确实还有一层：同步退回一格，并忽略它带来的这次 popstate
      navDepth.current -= 1;
      expectSelfPop(currentRoute());
      try {
        window.history.back();
      } catch {
        cancelSelfPop();
      }
    }
  };

  /**
   * 重置页面栈（登录成功 → 首页 / 退出登录 → 登录页）：目标页面成为新的根页面。
   * 栈底以上的浏览器历史条目一次性回退掉，再把落点条目改写成新根（popstate 里收尾）。
   *
   * `thenRoute` = 重置完成后再压在根页面上的那一层（例：安装成功浮层「去做壁纸」=
   * 根换成管理页 + 上面一层编辑页）。**必须和重置一起做**：history.go() 是异步的，
   * 外面如果紧跟一次 pushRoute 的 pushState，那条新条目会插进还没走完的回退里，
   * 最终落在历史第一条 → canGoBack=false → 侧滑直接退出 App（真机 bug）。
   */
  const resetStackTo = (
    route: string,
    thenRoute?: string,
    direction: "forward" | "back" = "forward"
  ) => {
    modalSentinelRef.current = false;
    modalClosedByPopRef.current = false;
    navStack.current = thenRoute ? [route, thenRoute] : [route];
    const depth = navDepth.current;
    pendingReset.current = route;
    pendingPush.current = thenRoute ?? null;
    navDepth.current = 0;
    topIsOverlay.current = false; // 落点是真页面，不是浮窗层
    if (depth > 0) {
      try {
        window.history.go(-depth);
      } catch {
        // 没有 history 环境：退不了就当场改写成新根（宁可多一层历史，也别丢页面）
        pendingReset.current = null;
        pendingPush.current = null;
        try {
          window.history.replaceState({ panfang: true, route }, "", `#${route}`);
          if (thenRoute) {
            window.history.pushState({ panfang: true, route: thenRoute }, "", `#${thenRoute}`);
            navDepth.current = 1;
          }
        } catch {
          /* 忽略 */
        }
      }
    } else {
      pendingReset.current = null;
      pendingPush.current = null;
      try {
        window.history.replaceState({ panfang: true, route }, "", `#${route}`);
        if (thenRoute) {
          window.history.pushState({ panfang: true, route: thenRoute }, "", `#${thenRoute}`);
          navDepth.current = 1;
        }
      } catch {
        /* 忽略 */
      }
    }
    applyRoute(thenRoute ?? route, direction);
  };

  // —— 真实链路（Tauri）会话态：浏览器里没有 window.__TAURI__ 时全程退回演示数据 ——
  /** 账号下云端设备（含 mac / authkey / model）→ 设备列表与连接用 */
  const accountDevices = useRef<CloudDevice[]>([]);
  /** 当前连接：addr = 设备 mac，model = 型号（喂给渲染/裁剪），name = 显示名 */
  const connected = useRef<{ addr: string | null; model: string | null; name: string | null }>({
    addr: null,
    model: null,
    name: null
  });
  /** 各设备最近一次读到的电量（按 mac 缓存，刷新设备列表时不丢） */
  const batteryOf = useRef<Record<string, number>>({});
  /** 最近一次 watchface_get_list 的原始项（设备当前样式 / 配色 / 槽位） */
  const wfItems = useRef<WfListItem[]>([]);
  /** 留档 .bin → 是否照片表盘（只算一次，避免重复读留档） */
  const photoDialCache = useRef<Record<string, boolean>>({});
  /** 留档预览项：data URL + 图片真实宽高（管理页按真实比例算预览框） */
  type ArchivePreviewEntry = { url: string; width: number; height: number };
  /** 本地留档表盘内嵌预览图缓存（key = `${addr}:${faceId}`；null = 该表盘没有可用预览） */
  const archivePreviewCache = useRef<Record<string, ArchivePreviewEntry | null>>({});
  const [archivePreviews, setArchivePreviews] = useState<Record<string, ArchivePreviewEntry>>({});
  /** 设备上有本地留档（= 本 APP 装过、可编辑）的表盘 id：没有留档的不让进编辑页 */
  const archivedIds = useRef<Record<string, boolean>>({});
  /** 其中有留档但属于 Lua 图层的表盘：能装不能编辑，管理页要如实标出来 */
  const luaIds = useRef<Record<string, boolean>>({});
  /** 编辑页当前会话：表盘源码定位（留档句柄或视频作品 ID，大文件走 Rust 侧 LRU 缓存） + 图层模型 */
  const binSession = useRef<{
    faceId: string;
    dataB64?: string;
    archiveAddr?: string;
    archiveFaceId?: string;
    videoProjectId?: string;
    model: LayerModelDoc | null;
  } | null>(null);
  const binSourceArgs = (s: NonNullable<typeof binSession.current>) =>
    s.videoProjectId
      ? { videoProjectId: s.videoProjectId }
      : s.archiveAddr && s.archiveFaceId
        ? { archiveAddr: s.archiveAddr, archiveFaceId: s.archiveFaceId }
        : { dataB64: s.dataB64 ?? null };
  const dialPreviewSeq = useRef(0); // 预览渲染序号：只让最新一次请求的结果上画布
  const dialSessionSeq = useRef(0); // 编辑会话序号：快速切换表盘时只让最后一次载入落在界面上
  /** 编辑页选项与真实 id 的对应关系（界面只显示文案，下发要用真实序号） */
  const dialOptions = useRef<{
    /** 亮屏样式的主题序号（与 styleLabels 一一对应，按下标取，避免同名样式串位） */
    styleIds: number[];
    /** 界面上的样式标签（重名样式会带「(2)」后缀） */
    styleLabels: string[];
    /** 给设备发的原始样式名（手环的 style 字段认名字，不能带后缀） */
    styleRawNames: string[];
    colorNames: string[];
    colorIds: number[];
    /** 可编辑槽位：槽位序号 + 每个候选的真实动作序号 + 默认动作序号（names 仅用于显示） */
    slots: Array<{ slot: number; names: string[]; ids: number[]; defaultId: number }>;
    startStyleColorIndex: number | null;
  } | null>(null);
  /** 壁纸列表对应的原始字节与变换（下标与 wallpapers 一一对应）。
   *  `generated: true` = 生成器出的成品（相框已烙在图里），应用时直接用、不再走裁剪合成。 */
  const wallpaperMeta = useRef<Array<{ b64: string; crop: PhotoCrop | null; name: string; generated?: boolean }>>([]);
  /** 真实渲染出的表盘预览图（PNG data URL） */
  const [renderPreviewUrl, setRenderPreviewUrl] = useState<string | null>(null);
  /** 表盘自身屏幕 / 当前连接设备的屏幕（模型里带；演示态为 null → 用 DEMO_SCREEN） */
  const [dialScreens, setDialScreens] = useState<{ dial: ScreenInfo | null; device: ScreenInfo | null }>({
    dial: null,
    device: null
  });
  /** 换设备立刻清掉旧设备编辑页残留的屏幕规格，别把旧比例带到新设备 */
  useEffect(() => {
    setDialScreens({ dial: null, device: null });
  }, [selectedDevice.id]);
  /** 真实 App 版本（app_version 命令；浏览器演示保持设计稿文案） */
  const [appVersion, setAppVersion] = useState<string | null>(null);

  // 编辑页选项（沿用设计稿的组件与排版，只换数组内容；初始 = 原演示数组）
  const [styleOptions, setStyleOptions] = useState<string[]>(LARGE_STYLES);
  const [colorOptions, setColorOptions] = useState<Array<{ name: string; hex: string }>>(LARGE_COLORS);

  const [selectedStyle, setSelectedStyle] = useState(LARGE_STYLES[0]);
  const [selectedColorName, setSelectedColorName] = useState(LARGE_COLORS[0].name);
  /** 容器卡片：数量由模型的槽位数决定（演示态 = 设计稿那两张） */
  const [containers, setContainers] = useState<ContainerCard[]>(DEMO_CONTAINERS);

  /**
   * 编辑页的真实数据状态：真机上只有 ready 才渲染编辑内容。
   * 其余状态一律显示「载入中 / 没有可编辑的留档」——**不许拿设计稿的演示数据充数**
   * （2026-10-07 真机上出现过一次「假表盘」：重启恢复页面栈时跳过了留档载入）。
   */
  const [dialSessionState, setDialSessionState] = useState<"idle" | "loading" | "ready" | "failed">("idle");

  const [openSection, setOpenSection] = useState<AccordionSection>(null);

  // 多图壁纸状态（成品表盘网格墙 + 管理态切换 + 真实 .bin 缩略图缓存）
  const [wallpapers, setWallpapers] = useState<string[]>(INITIAL_WALLPAPERS);
  const [currentWallpaperIndex, setCurrentWallpaperIndex] = useState(0);
  const [wallManaging, setWallManaging] = useState(false);
  const [wallRenderCache, setWallRenderCache] = useState<Record<string, string>>({});
  const wallRenderCacheRef = useRef<Record<string, string>>({});
  /**
   * 表盘自带的默认照片（从留档 .bin 的背景图取出来）。
   * `key` = 样式序号:配色序号：换样式/配色后图会重新取，应用时靠它确认手上这张是当前那版。
   * 选中它时 currentWallpaperIndex = -1。
   */
  const [dialDefaultPhoto, setDialDefaultPhoto] = useState<{ b64: string; key: string } | null>(null);
  const [dialDefaultLoading, setDialDefaultLoading] = useState(false);
  const dialDefaultSeq = useRef(0);
  /** 照片表盘编辑页下方的「样式与组件」总折叠（默认收起，进页/换表盘时重置） */
  const [editParamsExpanded, setEditParamsExpanded] = useState(false);
  /** 壁纸网格的真实宽度：按列宽把预览图撑到最大 */
  const wallGridRef = useRef<HTMLDivElement | null>(null);
  const [wallGridWidth, setWallGridWidth] = useState(0);

  // ---------------------- 壁纸生成器（照片表盘统一走这一页：有无模板由方案决定） ----------------------
  /** 当前表盘的壁纸方案（null = 还没取到 / 取不到） */
  const [genPlan, setGenPlan] = useState<GenPlan | null>(null);
  /** 取方案失败时的原因（断网首次 / 画布对不上）：入口处如实提示，不静默降级 */
  const [genPlanError, setGenPlanError] = useState<string | null>(null);
  /** 每层的用户值（下标与方案里的 photos 一一对应） */
  const [genParams, setGenParams] = useState<GenParams[]>([]);
  /** 每层的照片：prev = 预览用的缩图（data URL），full = 原图字节（生成时用） */
  const [genLayers, setGenLayers] = useState<Array<{ prev: string; full: string }>>([]);
  /** 当前在调哪一层（拍立得有两层） */
  const [genActive, setGenActive] = useState(0);
  /** 相框色号（配置里的 i） */
  const [genColor, setGenColor] = useState<number | null>(null);
  /**
   * 当前配色锁死的层（照片层 id → 强制纯色）。
   * 方案给某几个配色写了 `locks`：选到它时那一层只画这个纯色，界面不给编辑。
   */
  const genLockFills = genPlan?.config ? genLocksOf(genPlan.config, genColor) : {};
  const genHasLocks = Object.keys(genLockFills).length > 0;
  /** 真正拿去预览/生成的参数（在用户值上叠加配色锁） */
  const genEffParams =
    genHasLocks && genPlan?.config
      ? applyGenLocks(genPlan.config, genColor, genParams)
      : genParams;
  /** 合成结果（PNG data URL） */
  const [genRendering, setGenRendering] = useState(false);
  /** 这次合成是「保存」触发的（按钮上转圈用） */
  const [genSaving, setGenSaving] = useState(false);
  /** 预览画布（在 WebView 里直接画：拖动/滑杆要跟手） */
  const genCanvasRef = useRef<HTMLCanvasElement | null>(null);
  /** 照片位图缓存（同一个 data URL 只解码一次）与相框素材 */
  const genImgs = useRef<Map<string, HTMLImageElement>>(new Map());
  const genFrame = useRef<{ key: string; img: HTMLImageElement | null }>({ key: "", img: null });
  /** 壁纸制作页的真实表盘透明前景叠层（时间样板 + 组件 + 表盘自带前景元素，由 .bin 渲染） */
  const [genOverlayUrl, setGenOverlayUrl] = useState<string | null>(null);
  const genOverlaySeq = useRef(0);
  /** 相框或用户照片解码完成时递增，触发使用最新 React 状态的 drawGenPreview 重绘（避免异步 onload 旧闭包） */
  const [genFrameTick, setGenFrameTick] = useState(0);
  /** 拖动中的实时位移（不经过 React 状态，松手才写回） */
  const genLiveDrag = useRef<{ layer: number; dx: number; dy: number } | null>(null);
  /** 每层最近一次选的纯色：切回「照片」再切回来时恢复，不清空 */
  const genLastFill = useRef<Record<number, string>>({});
  /**
   * 纯色里「自定义颜色」展开在哪一层（null = 都没展开）。
   *
   * 2026-11-07 二次改版：**去掉所有弹出托盘**。用户反馈托盘会盖住表盘预览、
   * 每次弹出高度还不一样。现在是「预览固定 + 分区滚动 + 底部固定按钮」的单页结构，
   * 内容区自己滚，预览永远露着，高度不会跳。
   * 纯色也不再折叠：切到纯色就直接给色相/深浅两根滑杆。
   */
  /** 进这一页时的壁纸数量：返回时问「是否保存」要靠它区分「这次做的」 */
  const genEntryCount = useRef<number | null>(null);
  const [genExitAsk, setGenExitAsk] = useState(false);
  const genDrag = useRef({ active: false, x: 0, y: 0, moved: false });

  const [isApplying, setIsApplying] = useState(false);
  const [appliedSuccess, setAppliedSuccess] = useState(false);
  /** 刚装完的表盘如果有壁纸方案 → 成功浮层给一个「去做壁纸」的快捷入口 */
  const [installedGenPlan, setInstalledGenPlan] = useState<{ id: string } | null>(null);
  /** 照片表盘页点「已解锁未安装 / 需重装」时弹出的安装确认对象 */
  const [photoInstallAsk, setPhotoInstallAsk] = useState<{
    face: MarketFace;
    reinstall: boolean;
    ownedPaid?: PaidProduct;
    ownedVariant?: PaidVariant;
  } | null>(null);
  /** 从「照片表盘」页发起安装时记下表盘 ID，安装成功浮层直接给出「去编辑壁纸」入口（通用照片表盘也显示） */
  const photoInstallTargetRef = useRef<string | null>(null);

  const currentColorHex = colorOptions.find(c => c.name === selectedColorName)?.hex || "#4361EE";
  /** 演示画布上那两处容器装饰，跟着第 1/2 张容器卡片的选择变（与设计稿 mock 一致） */
  const mockTopContainer = containers[0]?.selected ?? "";
  const mockBottomContainer = containers[1]?.selected ?? "";

  // —— 画布尺寸参数化（docs/设计稿v2-对照与UI实施要点.md §5.2）——
  /**
   * 连接设备的型号/名称 → 权威屏幕规格（与 Rust `watchface_edit` 的机型表对齐）。
   * 切设备瞬间就能拿到新比例，不用等编辑页模型回来。
   */
  const inferDeviceScreen = (
    device: { model?: string; name?: string } | null | undefined
  ): ScreenInfo | null => {
    const raw = `${device?.model ?? ""} ${device?.name ?? ""}`.toLowerCase();
    if (!raw.trim()) return null;
    // 青春版是另一块屏，必须先于「红米手表 5/6」判断
    if (/redmi watch 5 lite|红米手表\s*5\s*(青春|lite)/.test(raw)) {
      return { width: 410, height: 502, radius: 116, shape: "square" };
    }
    if (/redmi watch [56]|红米手表\s*[56]|m2428|m2445|xmrw5|xmrw6|vivo watch|iqoo watch/.test(raw)) {
      return { width: 432, height: 514, radius: 112, shape: "square" };
    }
    if (/redmi watch 4|红米手表\s*4|m2315/.test(raw)) {
      return { width: 390, height: 450, radius: 90, shape: "square" };
    }
    // Pro 手环必须先于普通手环判断
    if (/band\s*(8|9|10)\s*pro|手环\s*(8|9|10)\s*pro|m2333|m2402|n67|m67/.test(raw)) {
      return { width: 336, height: 480, radius: 52, shape: "square" };
    }
    if (/band\s*(9|10)|手环\s*(9|10)|m2345|m2457|n62|o62/.test(raw)) {
      return { width: 212, height: 520, radius: 106, shape: "square" };
    }
    if (/band\s*8|手环\s*8|m2239/.test(raw)) {
      return { width: 192, height: 490, radius: 96, shape: "square" };
    }
    if (/watch\s*s[34]|手表\s*s[34]/.test(raw)) {
      return { width: 466, height: 466, radius: 233, shape: "circle" };
    }
    return null;
  };

  /** 已知屏幕尺寸 → ScreenInfo（给「型号认不出但预览图带真实宽高」的场景兜底） */
  const screenInfoFromSize = (width: number, height: number): ScreenInfo => {
    const known: Record<string, { radius: number; shape: string }> = {
      "410x502": { radius: 116, shape: "square" },
      "432x514": { radius: 112, shape: "square" },
      "390x450": { radius: 90, shape: "square" },
      "336x480": { radius: 52, shape: "square" },
      "212x520": { radius: 106, shape: "square" },
      "192x490": { radius: 96, shape: "square" },
      "466x466": { radius: 233, shape: "circle" }
    };
    const hit = known[`${width}x${height}`];
    if (hit) return { width, height, ...hit };
    const circle = width === height;
    return {
      width,
      height,
      radius: circle ? Math.round(width / 2) : Math.round(Math.min(width, height) * 0.13),
      shape: circle ? "circle" : "square"
    };
  };

  // 屏幕来源：优先当前连接设备，其次表盘自身画布，最后演示默认（212×520 跑道屏）。
  const canvasScreen: ScreenInfo = dialScreens.device ?? dialScreens.dial ?? DEMO_SCREEN;
  /** 当前编辑的是不是本机某个视频作品：图片区换成「视频表盘编辑」，隐藏普通图层编辑项 */
  const editingVideoProject = editingDial ? videoDialProjects[editingDial.id] : undefined;
  /** 编辑页主画布框：照片表盘略放大作为视觉主体，同时给下方成品表盘墙留足呼吸空间 */
  const canvasFrame = frameSizeFor(
    canvasScreen,
    editingDial?.isPhotoDial ? 148 : 134,
    editingDial?.isPhotoDial ? 190 : 174
  );
  /** 成品表盘墙缩略图尺寸：按网格真实宽度精确分配列宽，预览图尽量撑满 */
  const wallIsCapsule = canvasScreen.height / canvasScreen.width > 2.1;
  const wallCols = wallIsCapsule ? 4 : 3;
  const wallGap = 10;
  const availW = wallGridWidth > 120
    ? wallGridWidth
    : Math.min(typeof window !== "undefined" ? window.innerWidth : 393, 430) - 52;
  const cellMaxW = Math.max(48, Math.floor((availW - wallGap * (wallCols - 1)) / wallCols) - 6);
  const wallTileFrame = frameSizeFor(canvasScreen, cellMaxW, Math.round(cellMaxW * 2.55));
  const wallTileRadius = previewCornerRadius([canvasScreen.width, canvasScreen.height], wallTileFrame.w);
  const wallMockScale = Math.min(wallTileFrame.w / 208, wallTileFrame.h / 248);
  /** 表盘与当前设备规格不一致时给出告警 */
  const canvasSpecMismatch =
    dialScreens.dial && dialScreens.device &&
    (dialScreens.dial.width !== dialScreens.device.width || dialScreens.dial.height !== dialScreens.device.height)
      ? { dial: dialScreens.dial, device: dialScreens.device }
      : null;
  /** 演示/无渲染图时，设计稿那层 mock 内容按 208×248 基准等比缩放进设备框 */
  const mockScale = Math.min(canvasFrame.w / 208, canvasFrame.h / 248);
  /** 胶囊屏真图微放大裁黑边；mock 装饰层保持原比例，不跟着放大 */
  const canvasImgScale = previewImageScale([canvasScreen.width, canvasScreen.height]);

  const showToast = (msg: string, kind: "success" | "info" | "error" = "success") => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast({ msg, kind });
    // 长句多留一会儿；短句不赖着不走。定时器归本次提示所有，旧提示不会再把它关掉。
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, msg.length > 20 ? 3800 : 2600);
  };

  // 卸载时收掉未触发的定时器，避免回调落到已卸载的组件上
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    },
    []
  );

  // ================= 真实链路（Tauri）数据源 =================
  // 以下函数只在 App（window.__TAURI__ 存在）里真正调用后端命令；
  // 浏览器预览（invoke === null）时它们不产生任何效果，界面继续走演示数据。

  /** 登录 / 2FA 完成 → 用云端设备填充「选择设备」列表（保留已选设备与已读到的电量） */
  const applyCloudDevices = (list: CloudDevice[] | null | undefined) => {
    const devs = Array.isArray(list) ? list : [];
    accountDevices.current = devs;
    /** 账号下的设备（id 与原始下标绑定，先映射再过滤，避免下标错位） */
    const all: DeviceItem[] = devs.map((d, i) => {
      const id = d.mac || `cloud-${i}`;
      return {
        id,
        name: d.name || d.model || d.mac || `设备 ${i + 1}`,
        model: d.model || "",
        // 未连接时拿不到电量 → null（界面显示 --%）；连上后由 device_get_data(status) 补真值
        battery: batteryOf.current[id] ?? null
      };
    });
    // 用户手动移除过的设备不再出现在列表里（重新导入设备列表会清掉这个名单）
    const hidden = new Set(hiddenDeviceIdsRef.current);
    const mapped = all.filter(d => !hidden.has(d.id));
    // vivo 设备不在小米账号里：本机记着的那几台要并回去，别被账号刷新冲掉
    //（用户删掉的也要按「已移除」名单过滤，否则重新拉一次设备就又会冒出来）
    const vivoSaved = readVivoDevices().filter(v => !hidden.has(v.id));
    const merged = [...mapped, ...vivoSaved.filter(v => !mapped.some(m => m.id === v.id))];
    setMockDevicesList(merged);
    if (!merged.length) return;
    setSelectedDevice(prev => merged.find(d => d.id === prev.id) ?? merged[0]);
  };

  /**
   * 从设备列表移除一台设备：只在本机记住「别再列出来」——
   * 小米账号下的设备列表不归我们管，也不该动（用户 2026-10-08 要求）。
   * 移除的正好是当前连接的那台 → 一并断开（不能留「已连接到一台不在列表里的设备」）。
   */
  const removeDeviceFromList = (device: DeviceItem) => {
    const next = hiddenDeviceIdsRef.current.includes(device.id)
      ? hiddenDeviceIdsRef.current
      : [...hiddenDeviceIdsRef.current, device.id];
    hiddenDeviceIdsRef.current = next;
    setHiddenDeviceIds(next);
    storeList(HIDDEN_DEVICES_KEY, next);
    // vivo 设备只存在本机这一份名单里：删了要真的从名单里删掉，否则重开 App 又回来
    if (device.brand === "vivo") {
      storeVivoDevices(readVivoDevices().filter(d => d.id !== device.id));
    }
    setMockDevicesList(prev => prev.filter(d => d.id !== device.id));
    if (connected.current.addr === device.id) {
      releaseStaleConnection(device.id);
      connected.current = { addr: null, model: null, name: null };
      setIsDeviceConnected(false);
      connectedStateRef.current = false;
      setLinkRetrying(false);
      reportedLoss.current = false;
      setDials([]);
    }
  };

  /** 重新导入：先清掉「已移除」名单，再把账号下的设备全拉回来（用户要求的找回方式） */
  const clearHiddenDevices = () => {
    hiddenDeviceIdsRef.current = [];
    setHiddenDeviceIds([]);
    storeList(HIDDEN_DEVICES_KEY, []);
  };

  /** 电量写回设备列表与当前选中设备（null = 掉线/拿不到真值 → 界面显示 --%） */
  const patchBattery = (addr: string, capacity: number | null) => {
    if (capacity === null) delete batteryOf.current[addr];
    else batteryOf.current[addr] = capacity;
    setMockDevicesList(prev => prev.map(d => (d.id === addr ? { ...d, battery: capacity } : d)));
    setSelectedDevice(prev => (prev.id === addr ? { ...prev, battery: capacity } : prev));
  };

  /** 连接状态的镜像 effect：事件回调读 ref，判断依据永远是当前的真心话 */
  useEffect(() => {
    connectedStateRef.current = isDeviceConnected;
  }, [isDeviceConnected]);

  /**
   * 统一的「链路可用」入口：连接成功 / 前端探测成功 / 总管报 wf-link-restored 都走这里。
   * 返回 true = 之前界面显示的是未连接（= 刚发生一次「重连恢复」，调用方据此决定提示与刷新）。
   * 不是当前这台设备的信号一律忽略（切换设备期间的迟到事件）。
   */
  const applyLinkConnected = (addr: string | null | undefined, battery?: number | null): boolean => {
    if (addr && connected.current.addr && addr !== connected.current.addr) return false;
    const wasRed = !connectedStateRef.current;
    setIsDeviceConnected(true);
    connectedStateRef.current = true;
    heartbeatFailures.current = 0;
    reportedLoss.current = false;
    setLinkRetrying(false);
    if (addr && typeof battery === "number") patchBattery(addr, Math.round(battery));
    return wasRed;
  };

  /** 掉线信号发给所有在等的长任务（安装/应用）：立刻失败，不再干等停滞看门狗 */
  const fireLinkLost = () => {
    const list = linkLostRejects.current;
    linkLostRejects.current = [];
    list.forEach(f => f(new Error("手环连接已断开，安装已中断")));
  };

  /**
   * 让「等待设备操作」与「掉线」赛跑：链路一断就不再干等（原来要等 25 秒停滞看门狗）。
   * 用法：withStallGuard(linkLostRace(inv("device_install_payload", {...})))
   */
  const linkLostRace = <T,>(p: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const onLost = (err: Error) => reject(err);
      linkLostRejects.current.push(onLost);
      const drop = () => {
        const i = linkLostRejects.current.indexOf(onLost);
        if (i >= 0) linkLostRejects.current.splice(i, 1);
      };
      p.then(
        v => {
          drop();
          resolve(v);
        },
        e => {
          drop();
          reject(e);
        }
      );
    });

  /** 后台保活引导（一次性）：国产 ROM 会把后台进程冻死/杀掉，给一句能照做的话 */
  const maybeShowLinkHelp = () => {
    if (readStoredFlag(LINK_HELP_FLAG, false)) return;
    storeFlag(LINK_HELP_FLAG, true);
    showToast("可在「设置 → 后台保持连接」里允许盘坊后台运行", "info");
  };

  /** 「照片」角标判据：由 Rust 批量检查留档并仅返回布尔映射，避免把整包 .bin 搬运到 WebView */
  const markPhotoDials = async (addr: string, faceIds: string[]) => {
    if (!invoke) return;
    const pending = faceIds.filter(faceId => photoDialCache.current[faceId] === undefined);
    if (!pending.length) return;
    try {
      const flags = (await invoke("watchface_archive_photo_flags", {
        addr,
        faceIds: pending
      })) as Record<string, boolean> | null;
      const hits: Record<string, boolean> = {};
      for (const faceId of pending) {
        const isPhoto = !!flags?.[faceId];
        photoDialCache.current[faceId] = isPhoto;
        if (isPhoto) hits[faceId] = true;
      }
      if (Object.keys(hits).length > 0) {
        setDials(prev => prev.map(d => (hits[d.id] ? { ...d, isPhotoDial: true } : d)));
      }
    } catch {
      for (const faceId of pending) photoDialCache.current[faceId] = false;
    }
  };

  /**
   * 批量取留档表盘的内嵌预览图（Rust 侧解码成 PNG base64，只回传缩略图）。
   * 已经算过的 id 直接走缓存，避免每次刷新列表都重复读留档。
   */
  const loadArchivePreviews = async (addr: string, faceIds: string[]) => {
    if (!invoke || !addr || faceIds.length === 0) return;
    const pending = faceIds.filter(id => archivePreviewCache.current[`${addr}:${id}`] === undefined);
    const hits: Record<string, ArchivePreviewEntry> = {};
    for (const id of faceIds) {
      const cached = archivePreviewCache.current[`${addr}:${id}`];
      if (cached) hits[`${addr}:${id}`] = cached;
    }
    if (pending.length === 0) {
      if (Object.keys(hits).length > 0) setArchivePreviews(prev => ({ ...prev, ...hits }));
      return;
    }
    try {
      const res = (await invoke("watchface_archive_previews", {
        addr,
        faceIds: pending
      })) as Record<string, { pngB64?: string; width?: number; height?: number } | string> | null;
      for (const id of pending) {
        const raw = res?.[id];
        let entry: ArchivePreviewEntry | null = null;
        if (typeof raw === "string") {
          // 旧后端只回 base64 字符串：仍能显示，宽高交给设备规格兜底
          if (raw) entry = { url: b64ToDataUrl(raw, "image/png"), width: 0, height: 0 };
        } else if (raw?.pngB64) {
          entry = {
            url: b64ToDataUrl(raw.pngB64, "image/png"),
            width: Number(raw.width) || 0,
            height: Number(raw.height) || 0
          };
        }
        archivePreviewCache.current[`${addr}:${id}`] = entry;
        if (entry) hits[`${addr}:${id}`] = entry;
      }
      if (Object.keys(hits).length > 0) {
        setArchivePreviews(prev => ({ ...prev, ...hits }));
      }
    } catch {
      /* 预览图只是锦上添花：失败就让画廊走兜底图标，不打扰用户 */
    }
  };

  /** 壁纸改过后让该表盘的留档预览缓存失效：回到设备管理页会重新拉取合成缩略图 */
  const invalidateArchivePreview = (faceId: string) => {
    if (!faceId) return;
    for (const key of Object.keys(archivePreviewCache.current)) {
      if (key === faceId || key.endsWith(`:${faceId}`)) delete archivePreviewCache.current[key];
    }
    setArchivePreviews(prev => {
      let changed = false;
      const next: Record<string, ArchivePreviewEntry> = {};
      for (const [key, value] of Object.entries(prev)) {
        if (key === faceId || key.endsWith(`:${faceId}`)) {
          changed = true;
          continue;
        }
        next[key] = value;
      }
      return changed ? next : prev;
    });
  };

  /** 管理页某块表盘的真实预览图：视频作品成品预览 > 留档内嵌预览 > 集市封面 */
  const getManageDialPreview = (dial: InstalledDial): string | null => {
    const vp = videoDialProjects[dial.id];
    // 视频作品有成品预览就只认它，避免再掉到留档/集市的默认图
    if (vp?.preview_b64) return b64ToDataUrl(vp.preview_b64, "image/png");
    const addr = connected.current.addr || selectedDevice.id || "";
    const cached = archivePreviews[`${addr}:${dial.id}`] || archivePreviews[dial.id];
    if (cached?.url) return cached.url;
    const mf = marketFaces.find(f => f.watchfaceId && f.watchfaceId === dial.id);
    if (mf?.coverUrl) return mf.coverUrl;
    return null;
  };

  /** 管理页某块表盘的预览框规格：视频工程画布 > 留档真实宽高 > 集市规格 > 设备兜底 */
  const getManageDialScreen = (
    dial: InstalledDial,
    fallbackScreen: [number, number]
  ): [number, number] => {
    const vp = videoDialProjects[dial.id];
    if (vp?.canvas_w && vp?.canvas_h && vp.canvas_w > 0 && vp.canvas_h > 0) {
      return [vp.canvas_w, vp.canvas_h];
    }
    const addr = connected.current.addr || selectedDevice.id || "";
    const entry = archivePreviews[`${addr}:${dial.id}`] || archivePreviews[dial.id];
    if (entry && entry.width > 0 && entry.height > 0) {
      return [entry.width, entry.height];
    }
    const mf = marketFaces.find(f => f.watchfaceId && f.watchfaceId === dial.id);
    if (mf?.screen && mf.screen[0] > 0 && mf.screen[1] > 0) {
      return [mf.screen[0], mf.screen[1]];
    }
    return fallbackScreen;
  };

  /** 只有未合成组件的视频预览才需要模板叠层。 */
  const getManageDialOverlay = (dial: InstalledDial): string | null => {
    const vp = videoDialProjects[dial.id];
    if (!vp?.preview_b64 || vp.preview_composited || !vp.style_id) return null;
    return videoOverlayByStyle[vp.style_id] || null;
  };

  /** 设为当前手环表盘：先本地乐观切换，真实链路再下发（失败回读列表纠正） */
  const handleSetCurrentDial = (dial: InstalledDial) => {
    setDials(prev => prev.map(d => ({ ...d, isCurrent: d.id === dial.id })));
    setActiveActionSheetDial(null);
    if (invoke && connected.current.addr) {
      const addr = connected.current.addr;
      invoke("watchface_set_current", { addr, watchfaceId: dial.id })
        .then(() => showToast(`已将「${dial.name}」设为当前手环表盘`))
        .catch(err => {
          showToast(humanize(err, "set_current"), "error");
          void refreshDials(addr);
        });
      return;
    }
    showToast(`已将「${dial.name}」设为当前手环表盘`);
  };

  /** 卸载入口：设备上只剩这一张当前表盘时先拦住，避免没有可用表盘 */
  const requestUninstallDial = (dial: InstalledDial) => {
    if (dial.isCurrent && dials.length <= 1) {
      showToast("请先启用其他表盘再卸载", "info");
      return;
    }
    setUninstallConfirmDial(dial);
  };

  /** 「⋯」更多操作菜单：顶部主卡 / 画廊卡 / 紧凑行共用同一套弹层坐标 */
  const openDialActionMenu = (e: React.MouseEvent<HTMLButtonElement>, dial: InstalledDial) => {
    e.stopPropagation();
    if (activeActionSheetDial?.id === dial.id) {
      setActiveActionSheetDial(null);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    const MENU_W = 144;
    const MENU_H = 132;
    const gap = 8;
    setActionSheetPos({
      left: Math.max(gap, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - gap)),
      top: r.bottom + 4 + MENU_H > window.innerHeight - gap ? Math.max(gap, r.top - MENU_H - 4) : r.bottom + 4
    });
    setActiveActionSheetDial(dial);
  };

  /** 设备管理页：拉当前设备已安装的快应用（失败静默，保持现状） */
  const refreshQuickApps = async (addr: string) => {
    if (!invoke || !addr) return;
    setQuickAppsLoading(true);
    try {
      const res = (await invoke("quickapp_get_list", { addr })) as unknown;
      const arr: unknown[] = Array.isArray(res)
        ? res
        : Array.isArray((res as { list?: unknown })?.list)
          ? ((res as { list: unknown[] }).list)
          : Array.isArray((res as { apps?: unknown })?.apps)
            ? ((res as { apps: unknown[] }).apps)
            : Array.isArray((res as { items?: unknown })?.items)
              ? ((res as { items: unknown[] }).items)
              : [];
      const seen = new Set<string>();
      const list: InstalledQuickApp[] = [];
      for (const raw of arr) {
        const it = raw as Record<string, unknown> | null;
        const packageName = String(it?.packageName || it?.package_name || it?.pkg || it?.id || "").trim();
        if (!packageName || seen.has(packageName)) continue;
        seen.add(packageName);
        const name = String(it?.appName || it?.app_name || it?.name || packageName).trim();
        const version = String(it?.versionName || it?.version_name || it?.version || "").trim() || undefined;
        list.push({ packageName, name: name || packageName, version });
      }
      setQuickApps(list);
    } catch {
      /* 快应用列表只是展示：拉不到就保持现状，不打扰用户 */
    } finally {
      setQuickAppsLoading(false);
    }
  };

  /** 卸载当前设备的快应用：成功后同步集市卡片的已安装状态 */
  const handleConfirmUninstallQuickApp = async (app: InstalledQuickApp) => {
    const inv = invoke;
    const addr = connected.current.addr;
    if (!inv || !addr) {
      showToast("请先连接设备", "error");
      return;
    }
    setUninstallingQuickAppPkg(app.packageName);
    try {
      await inv("quickapp_uninstall", { addr, packageName: app.packageName });
      setQuickApps(prev => prev.filter(a => a.packageName !== app.packageName));
      setMarketApps(prev =>
        prev.map(m => ((m.appPackage || "").trim() === app.packageName ? { ...m, installed: false } : m))
      );
      showToast(`已卸载「${app.name}」`);
    } catch (err) {
      showToast(humanize(err, "uninstall"), "error");
    } finally {
      setUninstallingQuickAppPkg(null);
    }
  };

  /** 管理页表盘列表：watchface_get_list（使用中 = isCurrent）+ 本地留档（能否编辑 / 照片角标） */
  const refreshDials = async (addr: string) => {
    if (!invoke) return;
    try {
      const items = normalizeWfList(await invoke("watchface_get_list", { addr }));
      wfItems.current = items;
      const archived: Record<string, boolean> = {};
      const lua: Record<string, boolean> = {};
      try {
        const arr = (await invoke("watchface_archive_list", { addr })) as ArchiveEntry[] | null;
        for (const a of arr || []) {
          if (!a?.id) continue;
          archived[a.id] = true;
          if (a.lua) lua[a.id] = true;
        }
      } catch {
        /* 无留档目录 = 全部没有留档 */
      }
      const mapped: InstalledDial[] = items.map(wf => ({
        id: wf.id,
        name: wf.name || wf.id,
        isCurrent: !!wf.isCurrent,
        isPhotoDial: photoDialCache.current[wf.id] ?? false
      }));
      // 记下哪些表盘有留档（= 可编辑）：轻触无留档的表盘不进编辑页（F 项）
      archivedIds.current = archived;
      luaIds.current = lua;
      setDials(mapped);
      // 角标判定不阻塞列表显示：仅对本设备有留档的表盘读 .bin（每个只算一次）
      void markPhotoDials(addr, mapped.map(d => d.id).filter(id => archived[id]));
      // 管理页画廊：给有留档且不是 Lua 的表盘补真实内嵌预览图（同样异步，不挡列表）
      void loadArchivePreviews(addr, mapped.map(d => d.id).filter(id => archived[id] && !lua[id]));
    } catch (err) {
      // 后台自动刷新失败不上屏（技术细节进 console）：连接状态胶囊会如实反映问题
      console.error("[refreshDials]", err);
    }
  };

  /** 连接成功后拉一次真值：电量 + 表盘列表（握手需要时间，与 legacy 同样延迟 3s） */
  /**
   * 连接后的**会话验证**：蓝牙连上 ≠ 握手成功。
   * 手环没进「连接新手机」时，device_connect 可能返回成功但会话是死的——
   * 这里连查几次设备状态，拿到电量才算真的连上；否则按失败处理（红点 + 未连接）。
   */
  const verifySession = async (addr: string, tries = 4): Promise<number | null> => {
    const inv = invoke;
    if (!inv) return null;
    for (let i = 0; i < tries; i++) {
      try {
        const st = (await Promise.race([
          inv("device_get_data", { addr, dataType: "status" }) as Promise<{
            battery?: { capacity?: number };
          } | null>,
          new Promise<null>(res => window.setTimeout(() => res(null), 2500))
        ])) as { battery?: { capacity?: number } } | null;
        const cap = Number(st?.battery?.capacity);
        if (st && Number.isFinite(cap)) return Math.round(cap);
      } catch {
        /* 这次没通，继续下一次 */
      }
      await new Promise(res => window.setTimeout(res, 900));
    }
    return null;
  };

  const refreshDeviceData = async (addr: string) => {    if (!invoke) return;
    try {
      const st = (await invoke("device_get_data", { addr, dataType: "status" })) as
        | { battery?: { capacity?: number } }
        | null;
      const cap = Number(st?.battery?.capacity);
      if (Number.isFinite(cap)) patchBattery(addr, Math.round(cap));
    } catch {
      /* 认证未完成 / 设备未上报 → 保持原值 */
    }
    await refreshDials(addr);
  };

  /** 掉线只提示一次（心跳每 12~15 秒一次，别刷屏）；重新探测成功即复位 */
  const reportedLoss = useRef(false);

  /**
   * 探测一次设备连接状态（心跳 / 回到前台时调）：
   * - 成功 → 已连接 + 刷新电量；
   * - 失败或超时 → 计数 +1，**连续两次**才判掉线（红点 + 未连接 + 电量 --%），避免一次抖动就误报。
   * 后端没有断线事件（只有 wf-2fa / wf-edit-progress / wf-install-progress），所以以前端心跳为准。
   */
  const probeDeviceStatus = async () => {
    const inv = invoke;
    const addr = connected.current.addr;
    if (!inv || !addr || heartbeatInFlight.current || deviceBusy.current) return;
    heartbeatInFlight.current = true;
    let timer: number | null = null;
    try {
      // JS 的 deviceBusy 可能在看门狗/掉线 reject 后被提前清掉，但 Rust 的安装/应用命令
      // 还在跑（busy_guard 未释放）。这时插一个状态探测会和 MASS 传输抢同一条 SPP，
      // 手环直接关 socket → 真掉线。以 Rust 的 busy 为准，忙就不探（2026-10-18 排障）。
      try {
        const link = (await inv("device_link_state")) as { busy?: boolean } | null;
        if (link?.busy) return;
      } catch {
        /* 读不到状态就按原逻辑探测 */
      }
      const status = (await Promise.race([
        inv("device_get_data", { addr, dataType: "status" }),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error("status 探测超时")), STATUS_PROBE_TIMEOUT_MS);
        })
      ])) as { battery?: { capacity?: number } } | null;
      const cap = Number(status?.battery?.capacity);
      // 只有真的拿回设备状态（含电量）才算「已连接」：RPC 没抛错但没带回电量时，
      // 说明这条链路并没有真的通 —— 手环被「小米运动健康」占用时实测就是这个形态
      // （先是假的绿点 + 电量 --%，几十秒后才变回未连接）。
      if (!status || !Number.isFinite(cap)) throw new Error("设备无有效状态回复");
      const wasRed = applyLinkConnected(addr, cap);
      if (wasRed) {
        // 界面本来是红的、探测却成功了 → 让 Rust 连接总管也复核一次（它才是连接状态的持有者）。
        // force=true：这次有「链路还活着」的证据，即使已经放弃自动重连也允许复核一次。
        void inv("device_relink", { force: true });
        void refreshDials(addr);
      }
    } catch {
      // 探测期间可能已经切走/断开 → 只统计当前这台
      if (connected.current.addr !== addr) return;
      const wasRed = !connectedStateRef.current;
      heartbeatFailures.current += 1;
      if (heartbeatFailures.current >= 2) {
        const firstNotice = !reportedLoss.current;
        reportedLoss.current = true;
        setIsDeviceConnected(false);
        connectedStateRef.current = false;
        setLinkRetrying(true);
        patchBattery(addr, null); // 电量回 --%
        fireLinkLost(); // 长任务（安装/应用）立刻失败，不等停滞看门狗
        // 掉线不吭声是最难受的：给一句能照做的提示，同时记进开发者后台
        if (firstNotice) {
          diagReport("connect", "lost", "心跳连续两次探测失败，判定掉线");
          showToast("手环连接已断开，正在自动重连…", "error");
        }
      }
      if (heartbeatFailures.current >= 2 || wasRed) {
        // 请连接总管复核 →（真断了就）自动重连；已经红着还探失败 → 立刻再武装一轮，
        // 这样「蓝牙重新打开」不必等下一次 60 秒兜底就能接上。
        // 总管回 armed=false = 用户主动断开过（手里没有「要保住的连接」）→ 收掉「重连中…」，
        // 也不再自动重连（用户 2026-10-10 明确要求）。
        void inv("device_relink")
          .then((r: { armed?: boolean } | null) => {
            if (r && r.armed === false) {
              setLinkRetrying(false);
              reportedLoss.current = false;
              connected.current = { addr: null, model: null, name: null };
            }
          })
          .catch(() => {});
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
      heartbeatInFlight.current = false;
    }
  };

  /**
   * 安装停滞（看门狗超时）= 这条链路已经不可用了：立刻把连接状态改回真实样子
   * （红点 + 电量 --%）。不然用户会对着一个假的「已连接」等心跳——那要 30 秒才判掉线。
   * 屏幕提示已经由安装页的行内错误给了（humanize 那句），这里只修状态，不重复打扰。
   */
  const noteLinkDeadIfStalled = (err: unknown, addr: string | null) => {
    if (!addr || !String(err).includes("停滞")) return;
    heartbeatFailures.current = 2;
    reportedLoss.current = true;
    setIsDeviceConnected(false);
    patchBattery(addr, null);
  };

  /** 照片表盘的本地相册存档 → 壁纸列表 */
  const loadDialAlbum = async (faceId: string, stillCurrent?: () => boolean) => {
    if (!invoke) return;
    try {
      const saved = (await invoke("watchface_photos_load", { faceId })) as SavedPhoto[] | null;
      // 用户已经又点了别的表盘：这份旧相册不能再往界面上写（编辑页会挂错数据）
      if (stillCurrent && !stillCurrent()) return;
      const list = Array.isArray(saved) ? saved : [];
      const urls: string[] = [];
      wallpaperMeta.current = [];
      for (const p of list) {
        const mime = sniffImageMime(b64ToBytes(p.b64)) || "image/png";
        urls.push(b64ToDataUrl(p.b64, mime));
        wallpaperMeta.current.push({
          b64: p.b64,
          crop: (p.crop as PhotoCrop) || null,
          name: p.name || "照片"
        });
      }
      setWallpapers(urls);
      setCurrentWallpaperIndex(0);
    } catch {
      /* 没有存档 → 空列表（设计稿空态） */
    }
  };

  /** 用系统浏览器打开外部链接（App 内；浏览器演示让 <a> 自己开新标签） */
  const openLink = (e: React.MouseEvent, url: string) => {
    const inv = invoke;
    if (!inv) return;
    e.preventDefault();
    // 只放行 http(s)：链接来自后台配置/服务端，别让奇怪的 scheme 进系统意图
    if (!/^https?:\/\//i.test(url)) return;
    inv("open_external", { url }).catch(() => {
      /* 打不开就算了：不打断用户 */
    });
  };

  /** 诊断信息正文（版本 + 机型 + 最近几条问题）：买家找开发者时不用自己描述现象 */
  const [diagText, setDiagText] = useState<string | null>(null);
  const copyDiag = async () => {
    const lines: string[] = [];
    try {
      const d = (await invoke?.("diag_recent")) as
        | {
            app_version?: string;
            recent?: { ts?: number; step?: string; code?: string; message?: string }[];
          }
        | null;
      lines.push(`盘坊 v${d?.app_version ?? appVersion ?? "?"}`);
      const name = connected.current.name || connected.current.model;
      lines.push(
        `设备：${name || "未连接"}${connected.current.name && connected.current.model ? `（${connected.current.model}）` : ""}`
      );
      const all = d?.recent || [];
      const stampOf = (r: { ts?: number }) => {
        const t = r.ts ? new Date(r.ts * 1000) : null;
        return t
          ? `${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")} ` +
            `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`
          : "";
      };
      // 断链原因单列一行：它常被后面成串的「应用失败 / 安装停滞」挤到列表外，
      // 而它才是排障真正要看的那一条（2026-10-17 一位 9 Pro 买家就是这样丢的）。
      const lastLoss = all.find(r => r.code === "lost_auto" || r.code === "lost" || r.code === "relink_give_up");
      if (lastLoss) {
        lines.push(`最近一次断链：${stampOf(lastLoss)} ${lastLoss.message || lastLoss.code || ""}`.trim());
      }
      // 20 条：以前只带 6 条，真因（lost_auto）永远是第 7 条，买家复制出来看不到。
      const rec = all.slice(0, 20);
      if (rec.length) {
        lines.push("最近问题：");
        for (const [i, r] of rec.entries()) {
          lines.push(
            `${i + 1}. ${stampOf(r)} ${r.step || ""} ${r.code || ""} ${r.message || ""}`.replace(/\s+/g, " ").trim()
          );
        }
      } else {
        lines.push("最近没有问题记录");
      }
    } catch (err) {
      console.error("[diag_recent] 读取失败：", err);
      lines.push("（本机诊断信息读取失败）");
    }
    const text = lines.join("\n");
    setDiagText(text);
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制，粘贴给开发者即可", "success");
    } catch {
      // WebView 不给剪贴板时不要装作成功：让用户长按下面的文字自己复制
      showToast("请长按下方文字复制", "error");
    }
  };

  /** 导出诊断包：Rust 侧生成脱敏 zip，安卓走系统分享、桌面弹另存为；失败退回复制。 */
  const [diagBusy, setDiagBusy] = useState(false);
  const exportDiag = async () => {
    if (diagBusy) return;
    setDiagBusy(true);
    try {
      const extra = {
        device_name: connected.current.name || null,
        device_model: connected.current.model || null,
        connected: isDeviceConnected,
      };
      const r = (await invoke?.("diag_export", { extra })) as { path?: string } | null;
      if (!r?.path) throw new Error("诊断包生成失败");
      const shared = await invoke?.("diag_share", { path: r.path });
      if (shared !== false) {
        showToast("诊断包已生成，请发送给开发者", "success");
      }
    } catch (err) {
      console.error("[diag_export]", err);
      showToast("导出失败，已改为复制诊断信息", "error");
      await copyDiag();
    } finally {
      setDiagBusy(false);
    }
  };

  /**
   * 连接失败引导卡（**设备抽屉与「选择设备」整页共用**）。
   * 放抽屉里时必须位于列表上方：列表长，卡片在列表下方会被挤出可视区（2026-10-07 踩过）。
   */
  const connectGuideCard = connectError ? (
    <div className="bg-[var(--pf-page)] rounded-2xl p-4 mb-3 text-center">
      <div className="flex flex-col items-center gap-2">
        <div className="w-8 h-8 rounded-full bg-[var(--pf-danger-10)] text-[var(--pf-danger)] flex items-center justify-center shrink-0">
          <WarningCircle className="w-4 h-4" weight="fill" />
        </div>
        <div className="min-w-0">
          <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
            没连上{failedDevice?.name ? `「${failedDevice.name}」` : ""}
          </p>
          <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1 leading-snug">
            {connectError?.trim() || "请先让设备进入「连接新手机」模式"}
          </p>
        </div>
      </div>
      <div className="flex gap-2 mt-3">
        <button
          type="button"
          onClick={() => {
            helpFromDrawer.current = true; // 返回时把浮窗还回去
            pushRoute("connect-help");
          }}
          className="flex-1 h-[40px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-13 active:scale-[0.98] transition-all cursor-pointer"
        >
          看怎么连
        </button>
        <button
          type="button"
          onClick={() => failedDevice && handleSelectDevice(failedDevice)}
          className="flex-1 h-[40px] rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all cursor-pointer"
        >
          重试
        </button>
      </div>
      <div className="flex justify-center mt-2">
        <button
          type="button"
          disabled={diagBusy}
          onClick={() => void exportDiag()}
          className="pf-fs-12 font-medium text-[var(--pf-i-40)] hover:text-[var(--pf-i-60)] transition-colors cursor-pointer disabled:opacity-50"
        >
          {diagBusy ? "正在导出…" : "导出诊断包"}
        </button>
      </div>
    </div>
  ) : null;

  /** 用户改动过的容器选择（槽位序号 → 动作序号）；没改动不下发，避免误改设备上的容器 */
  const slotChoicesFor = (cards: ContainerCard[]) => {
    const opt = dialOptions.current;
    if (!opt) return null;
    const out: Record<number, number> = {};
    for (const card of cards) {
      if (card.slot == null || card.selectedId == null) continue;
      // 判据是「用户点过这张卡」，不是「选中的是不是默认项」：
      // 第一项就是默认项，用默认项判「没改动」会让第一项永远发不出去（用户实测踩到）。
      if (!card.touched) continue;
      const s = opt.slots.find(x => x.slot === card.slot);
      const aid = card.selectedId;
      if (s && s.ids.includes(aid)) out[card.slot] = aid;
    }
    return Object.keys(out).length ? out : null;
  };

  /** 全部槽位的默认动作序号（下发时把设备没上报的槽位也补上，避免元素错位） */
  const slotDefaultsOf = () => {
    const opt = dialOptions.current;
    if (!opt?.slots.length) return null;
    const out: Record<number, number> = {};
    for (const s of opt.slots) out[s.slot] = s.defaultId;
    return out;
  };

  /** 界面上的样式标签 → 后端主题序号（按**位置**解析；同名样式也不会串到第一个） */
  const themeIndexOf = (label: string) => {
    const opt = dialOptions.current;
    const i = opt?.styleLabels.indexOf(label) ?? -1;
    if (opt && i >= 0) return opt.styleIds[i];
    const normals = (binSession.current?.model?.themes || []).filter(t => t.kind === "normal");
    return normals[0]?.index ?? 0;
  };

  /** 界面样式标签 → 发给设备的原始样式名；标签不认识时返回 null（不下发样式，避免改坏设备） */
  const rawStyleNameOf = (label: string) => {
    const opt = dialOptions.current;
    const i = opt?.styleLabels.indexOf(label) ?? -1;
    if (opt && i >= 0) return opt.styleRawNames[i] ?? null;
    return null;
  };

  /** 当前样式在留档模型里的主题：容器/配色编辑项都按它过滤（每个样式有自己的容器和配色） */
  const currentEditTheme = (() => {
    const themes = binSession.current?.model?.themes;
    if (!themes) return null;
    const idx = themeIndexOf(selectedStyle);
    return (
      themes.find(t => t.kind === "normal" && t.index === idx) ||
      themes.find(t => t.kind === "normal") ||
      null
    );
  })();

  /** 当前样式可用的配色（模型没给数据/演示态时全显示） */
  const visibleColors = (() => {
    const cgs = currentEditTheme?.colorGroups;
    const opt = dialOptions.current;
    if (!cgs || !cgs.length || !opt) return colorOptions;
    return colorOptions.filter(col => {
      const ci = opt.colorNames.indexOf(col.name);
      if (ci < 0) return false;
      const cid = opt.colorIds[ci];
      return cid != null && cgs.includes(cid);
    });
  })();

  /** 当前样式实际用到的容器卡片（样式没引用的槽位不显示；演示槽位 null 恒显示） */
  const visibleContainers = (() => {
    const slots = currentEditTheme?.slots;
    if (!slots || !slots.length) return containers;
    return containers.filter(c => c.slot == null || slots.includes(c.slot));
  })();

  /** 成品表盘墙缓存键：按「表盘 + 样式 + 配色 + 槽位 + 具体壁纸」定位，确保换样式后自动刷新 */
  const wallCacheKeyOf = (
    wallIdx: number,
    over?: { styleName?: string; colorName?: string }
  ) => {
    const opt = dialOptions.current;
    const styleName = over?.styleName ?? selectedStyle;
    const colorName = over?.colorName ?? selectedColorName;
    const ci = opt ? opt.colorNames.indexOf(colorName) : -1;
    const cg = ci >= 0 && opt ? opt.colorIds[ci] : -1;
    const slotSig = JSON.stringify(slotChoicesFor(containers) ?? {});
    const prefix = `${editingDial?.id || "demo"}|${themeIndexOf(styleName)}|${cg}|${slotSig}`;
    if (wallIdx === -1) return `${prefix}|default|${dialDefaultPhoto?.key || ""}`;
    const meta = wallpaperMeta.current[wallIdx];
    const sig = meta?.b64
      ? `${meta.b64.length}:${meta.b64.slice(0, 24)}:${meta.b64.slice(-16)}`
      : (wallpapers[wallIdx] || "").slice(-32);
    return `${prefix}|u|${wallIdx}|${sig}`;
  };

  /** 真实预览图：留档 .bin + 样式/配色/容器/照片 → PNG（填进编辑页画布背景并同步写入成品墙缓存） */
  const renderDialPreview = async (over?: { styleName?: string; colorName?: string; wallIdx?: number }) => {
    const session = binSession.current;
    const opt = dialOptions.current;
    if (!invoke || !session?.model || !opt) return;
    const m = session.model;
    const styleName = over?.styleName ?? selectedStyle;
    const colorName = over?.colorName ?? selectedColorName;
    const wallIdx = over?.wallIdx ?? currentWallpaperIndex;
    const ci = opt.colorNames.indexOf(colorName);
    const colorGroup = ci >= 0 ? opt.colorIds[ci] : null;
    const meta = wallpaperMeta.current[wallIdx] || null;
    const isPhoto = !!m.photoAlbum;
    const mySeq = ++dialPreviewSeq.current;
    try {
      const png = (await invoke("watchface_render_preview", {
        ...binSourceArgs(session),
        themeIndex: themeIndexOf(styleName),
        photoB64: isPhoto && meta?.b64 ? meta.b64 : null,
        deviceModel: connected.current.model || null,
        slotChoices: slotChoicesFor(containers),
        photoTransform: isPhoto && meta?.crop ? meta.crop : null,
        colorGroup: (m.colorGroups || []).length > 1 ? colorGroup : null
      })) as string | null;
      // 渲染期间用户又改了别的选项 → 已有更新的请求在途，这次旧结果直接丢弃（防旧图覆盖新图）
      if (mySeq !== dialPreviewSeq.current) return;
      if (typeof png === "string" && png) {
        const url = b64ToDataUrl(png, "image/png");
        setRenderPreviewUrl(url);
        if (isPhoto) {
          const cacheKey = wallCacheKeyOf(wallIdx, { styleName, colorName });
          wallRenderCacheRef.current[cacheKey] = url;
          setWallRenderCache(prev => (prev[cacheKey] === url ? prev : { ...prev, [cacheKey]: url }));
        }
      }
    } catch {
      /* 渲染失败：保持上一张预览 */
    }
  };

  // 预览画布实时更新：样式 / 配色 / 壁纸（切换与增删）/ 容器任一变化都重新渲染
  useEffect(() => {
    if (currentStep !== "dial_edit") return;
    void renderDialPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, selectedStyle, selectedColorName, currentWallpaperIndex, containers, wallpapers]);

  // 成品表盘壁纸墙后台逐张渲染真实 .bin 预览并缓存（切换样式/退出时自动取消上一轮）
  useEffect(() => {
    if (currentStep !== "dial_edit") {
      setWallManaging(false);
      return;
    }
    const session = binSession.current;
    const opt = dialOptions.current;
    if (!invoke || !editingDial?.isPhotoDial || dialSessionState !== "ready" || !session?.model?.photoAlbum || !opt) {
      return;
    }
    let cancelled = false;
    const m = session.model;
    const ci = opt.colorNames.indexOf(selectedColorName);
    const colorGroup = (m.colorGroups || []).length > 1 && ci >= 0 ? opt.colorIds[ci] : null;
    const themeIdx = themeIndexOf(selectedStyle);
    const slotChoices = slotChoicesFor(containers);
    const targets: number[] = [];
    if (dialDefaultPhoto) targets.push(-1);
    for (let i = 0; i < wallpapers.length; i += 1) targets.push(i);

    (async () => {
      for (const idx of targets) {
        if (cancelled) return;
        const key = wallCacheKeyOf(idx);
        if (wallRenderCacheRef.current[key]) continue;
        const meta = idx >= 0 ? wallpaperMeta.current[idx] || null : null;
        try {
          const png = (await invoke("watchface_render_preview", {
            ...binSourceArgs(session),
            themeIndex: themeIdx,
            photoB64: meta?.b64 || null,
            deviceModel: connected.current.model || null,
            slotChoices,
            photoTransform: meta?.crop || null,
            colorGroup
          })) as string | null;
          if (cancelled) return;
          if (typeof png === "string" && png) {
            const url = b64ToDataUrl(png, "image/png");
            wallRenderCacheRef.current[key] = url;
            setWallRenderCache(prev => (prev[key] === url ? prev : { ...prev, [key]: url }));
          }
        } catch {
          /* 单张渲染失败时保留回退预览 */
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, editingDial?.id, dialSessionState, selectedStyle, selectedColorName, containers, wallpapers, dialDefaultPhoto]);

  // 照片表盘：进编辑页 / 换表盘 / 离开时，把下方参数总折叠收起
  useEffect(() => {
    setEditParamsExpanded(false);
  }, [currentStep, editingDial?.id]);

  // 照片表盘：实时量壁纸网格真实宽度，列宽直接决定预览图大小
  useEffect(() => {
    if (currentStep !== "dial_edit" || !editingDial?.isPhotoDial || editingVideoProject) return;
    const el = wallGridRef.current;
    if (!el) return;
    const measure = () => setWallGridWidth(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [currentStep, editingDial?.id, editingDial?.isPhotoDial, editingVideoProject, dialSessionState]);

  /** 默认照片对应的「样式:配色」标识：换样式/配色后拿来判断手上的图是不是最新的 */
  const dialDefaultPhotoKey = () => {
    const m = binSession.current?.model;
    if (!m) return "";
    const pos = (dialOptions.current?.colorNames || []).indexOf(selectedColorName);
    const cg = pos >= 0 ? dialOptions.current!.colorIds[pos] : null;
    const useCg = (m.colorGroups || []).length > 1 ? cg : null;
    return `${themeIndexOf(selectedStyle)}:${useCg ?? -1}`;
  };

  // 默认照片：进编辑页 / 换样式 / 换配色时，从留档 .bin 的背景图取当前这一版。
  // 不另存一份：留档 .bin 就是安装时留下的原件，用户换过壁纸之后原图还在里面。
  useEffect(() => {
    if (currentStep !== "dial_edit") return;
    const session = binSession.current;
    const m = session?.model;
    if (
      !invoke ||
      !session ||
      (!session.dataB64 && !session.videoProjectId && !(session.archiveAddr && session.archiveFaceId)) ||
      !m?.photoAlbum
    ) {
      setDialDefaultPhoto(null);
      setDialDefaultLoading(false);
      return;
    }
    const themeIndex = themeIndexOf(selectedStyle);
    const pos = (dialOptions.current?.colorNames || []).indexOf(selectedColorName);
    const cg = pos >= 0 ? dialOptions.current!.colorIds[pos] : null;
    const useCg = (m.colorGroups || []).length > 1 ? cg : null;
    const key = `${themeIndex}:${useCg ?? -1}`;
    const mySeq = ++dialDefaultSeq.current;
    setDialDefaultLoading(true);
    void (async () => {
      try {
        const png = (await invoke("watchface_default_wallpaper", {
          ...binSourceArgs(session),
          themeIndex,
          deviceModel: connected.current.model || null,
          colorGroup: useCg
        })) as string | null;
        if (mySeq !== dialDefaultSeq.current) return;
        setDialDefaultPhoto(png ? { b64: png, key } : null);
      } catch {
        // 取不到就不显示「默认」：不影响页面的其它操作
        if (mySeq === dialDefaultSeq.current) setDialDefaultPhoto(null);
      } finally {
        if (mySeq === dialDefaultSeq.current) setDialDefaultLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, dialSessionState, selectedStyle, selectedColorName]);

  /** 编辑页入口：留档 .bin → 图层模型 → 选项数组 / 相册 / 预览图
   *  （**真机上不许拿设计稿的演示数据充数**：没连设备/拿不到留档时留成 failed，界面会明确提示） */
  const loadDialSession = async (dial: InstalledDial, videoProject?: VideoDialProject) => {
    const addr = connected.current.addr;
    if (!invoke) return; // 浏览器预览：保持演示数据（设计稿那套）
    if (!addr || !isDeviceConnected) {
      // 断连态由编辑页失败卡片说明，不再弹重复的 Toast
      setDialSessionState("failed");
      return;
    }
    setDialSessionState("loading");
    const mySeq = ++dialSessionSeq.current;
    const stale = () => mySeq !== dialSessionSeq.current;
    const deviceModel = connected.current.model;
    try {
      // 直接在 Rust 侧通过句柄读取本地视频成品 / 留档 .bin（不在 WebView 内存搬运大体积 Base64）
      const sourceSession: NonNullable<typeof binSession.current> = videoProject
        ? { faceId: dial.id, videoProjectId: videoProject.id, model: null }
        : { faceId: dial.id, archiveAddr: addr, archiveFaceId: dial.id, model: null };
      if (!videoProject) {
        const a = (await invoke("watchface_archive_get", { addr, faceId: dial.id })) as ArchiveData | null;
        if (!a?.size) throw new Error("本地文件为空");
      }
      if (stale()) return; // 期间又点了别的表盘 → 这次结果作废
      const model = (await invoke("watchface_layer_model", {
        ...binSourceArgs(sourceSession),
        deviceModel: deviceModel || null
      })) as LayerModelDoc | null;
      if (stale()) return;
      binSession.current = { ...sourceSession, model };
      // 壁纸方案：照片表盘一律进生成器（有方案套模板，没方案用本地通用方案）
      setGenPlan(null);
      setGenPlanError(null);
      if (model?.photoAlbum) {
        void loadGenPlan(model.watchfaceId, model.width, model.height, model.screen);
      }

      const dev = wfItems.current.find(x => x.id === dial.id);
      // 1) 表盘样式：只列亮屏样式（kind === 'normal'）；设备当前样式优先选中，避免一应用就换样式
      const normals = ((model?.themes) || []).filter(t => t.kind === "normal");
      const styleNames = normals.map((t, i) => t.name || `样式 ${i + 1}`);
      // 亮屏样式重名时也给后缀：身份走 styleIds 的下标，显示才用这个标签
      const styleLabels = dedupeNames(styleNames);
      const devStyle = (dev?.style || "").trim();
      const devStylePos = devStyle ? styleNames.indexOf(devStyle) : -1;
      const startStyle = styleLabels[devStylePos >= 0 ? devStylePos : 0];
      // 2) 主题配色：数量用真实值，文案统一「配色 N」（与设计稿一致）
      const groups = model?.colorGroups || [];
      const colorNames = groups.map((_, i) => `配色 ${i + 1}`);
      const devColorIdx = Number.isFinite(dev?.styleColorIndex) ? (dev?.styleColorIndex as number) : null;
      const startColorPos = devColorIdx != null ? groups.findIndex(g => g.index === devColorIdx) : -1;
      // 3) 可编辑容器：**有几个槽位就往下排几张卡片**（不写死、不限两个），选项 = 候选动作名
      const slots = (model?.slots || []).filter(s => (s.actions || []).length > 1);
      const actionName = (aid: number) => model?.actions.find(x => x.index === aid)?.name || `候选 #${aid}`;
      dialOptions.current = {
        styleIds: normals.map(t => t.index),
        styleLabels,
        styleRawNames: styleNames,
        colorNames,
        colorIds: groups.map(g => g.index),
        slots: slots.map(s => ({
          slot: s.index,
          // 显示用名字（同槽位重名时加「(2)」后缀）；下发一律用 ids，不拿名字反查
          names: dedupeNames(s.actions.map(actionName)),
          ids: s.actions,
          defaultId: s.actions[0]
        })),
        startStyleColorIndex: devColorIdx
      };

      if (styleLabels.length) {
        setStyleOptions(styleLabels);
        setSelectedStyle(startStyle || styleLabels[0]);
      }
      if (colorNames.length) {
        setColorOptions(
          colorNames.map((name, i) => ({
            name,
            // .bin 里没有配色色值：氛围渐变的色样沿用设计稿色板
            hex: LARGE_COLORS[i % LARGE_COLORS.length].hex
          }))
        );
        setSelectedColorName(colorNames[startColorPos >= 0 ? startColorPos : 0]);
      }
      // 每个槽位一张卡片；初始选中沿用原口径（第 N 张卡取第 N 个候选，不够就取最后一个）
      if (slots.length) {
        setContainers(
          slots.map((s, order) => {
            const names = dedupeNames(s.actions.map(actionName));
            const startPos = Math.min(order, names.length - 1);
            return {
              slot: s.index,
              label: slotLabelFor(order),
              options: names,
              ids: s.actions,
              selectedId: s.actions[startPos] ?? null,
              selected: names[startPos],
              touched: false
            };
          })
        );
      }

      // 照片表盘以模型为准（回写列表角标与编辑页状态）
      const isPhoto = !!model?.photoAlbum;
      photoDialCache.current[dial.id] = isPhoto;
      // 画布/裁剪按设备屏幕参数化（连接设备优先，型号未知则退回表盘自身画布）
      setDialScreens({ dial: model?.screen ?? null, device: model?.deviceScreen ?? null });
      setDials(prev => prev.map(d => (d.id === dial.id ? { ...d, isPhotoDial: isPhoto } : d)));
      setEditingDial(prev => (prev && prev.id === dial.id ? { ...prev, isPhotoDial: isPhoto } : prev));

      if (isPhoto) {
        await loadDialAlbum(dial.id, () => !stale());
        // 自己的相册是空的：默认照片就是唯一能用的壁纸，直接选中它（应用 = 恢复默认）
        if (!wallpaperMeta.current.length && !stale()) setCurrentWallpaperIndex(-1);
      }
      await renderDialPreview({ styleName: startStyle, colorName: colorNames[startColorPos >= 0 ? startColorPos : 0], wallIdx: 0 });
      if (stale()) return;
      setDialSessionState("ready");
    } catch (err) {
      if (stale()) return; // 旧请求的失败不打扰新页面
      setDialSessionState("failed");
      // 没有本地文件属于预期分支，失败卡片会说明，不再叠一条笼统的 Toast
      if (!String(err).includes("本地文件为空")) showToast(humanize(err, "edit_load"), "error");
    }
  };

  /**
   * 断连时误入编辑页：连上设备后自动重载一次。
   * 只依赖连接状态，真正的「读不到本地文件」失败不会反复重试。
   */
  useEffect(() => {
    if (currentStep !== "dial_edit" || !editingDial || !invoke) return;
    if (!isDeviceConnected || !connected.current.addr) return;
    if (dialSessionState !== "failed") return;
    void loadDialSession(editingDial, videoDialProjects[editingDial.id]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, isDeviceConnected, editingDial?.id]);

  // ---------------------- 页面栈：浏览器历史镜像 + 返回键 ----------------------

  // 启动时把恢复出来的页面栈镜像进浏览器历史：栈底写在当前条目上、栈底以上逐条压入，
  // 这样安卓 WebView 的 canGoBack()/goBack() 与页面栈严格一一对应（返回键才能逐级返回）。
  useEffect(() => {
    if (bootNavDone.current) return;
    bootNavDone.current = true;
    const stack = navStack.current;
    try {
      window.history.replaceState({ panfang: true, route: stack[0] }, "", `#${stack[0]}`);
      for (let i = 1; i < stack.length; i++) {
        window.history.pushState({ panfang: true, route: stack[i] }, "", `#${stack[i]}`);
      }
      navDepth.current = stack.length - 1;
    } catch {
      /* 无 history：返回键退化成系统默认行为（安卓上仍是 goBack / 退出） */
    }
  }, []);

  // 返回键（安卓系统返回 / 侧滑 / 浏览器后退）：栈深 > 1 就退一格；
  // 已在根页面时不拦，这次返回继续交给系统 → 只有根页面才允许退出 App。
  /** 安装进行中（浮层处于 installing）：返回键与界面都锁住，装完/出错才放开 */
  const installLockRef = useRef(false);
  /** 制作壁纸页有东西没保存时：系统返回/侧滑先弹「是否保存」，别直接退走（返回 true = 已拦下） */
  const genBackGuardRef = useRef<(() => boolean) | null>(null);
  const genPoppedHistoryRef = useRef(false);
  /** 视频表盘页的内部层级（模板/编辑/进度/详情）：返回 true = 已在页内退了一级 */
  const videoBackGuardRef = useRef<(() => boolean) | null>(null);
  /** 景深表盘页的内部层级（选择模板/编辑）：返回 true = 已在页内退了一级 */
  const depthBackGuardRef = useRef<(() => boolean) | null>(null);
  /** 弹窗/菜单的硬件返回拦截器：当前打开了顶部浮层时按返回键仅收起浮层 */
  const closeTopModalRef = useRef<(() => boolean) | null>(null);
  const modalSentinelRef = useRef(false);
  const modalClosedByPopRef = useRef(false);

  const hasModalOverlay = !!(
    spotlightOpen ||
    deviceMenu ||
    uninstallConfirmDial ||
    activeActionSheetDial ||
    paidAccountConfirm ||
    deviceRemoveConfirm ||
    showLogoutConfirm ||
    showConnectHelpPrompt ||
    (appUpdatePrompt && !appUpdate?.mandatory) ||
    marketOwnedAsk ||
    previewPicker ||
    memberBenefitOpen
  );
  closeTopModalRef.current = () => {
    if (spotlightOpen) {
      modalClosedByPopRef.current = true;
      closeSpotlight();
      return true;
    }
    if (deviceMenu) {
      modalClosedByPopRef.current = true;
      setDeviceMenu(null);
      return true;
    }
    if (uninstallConfirmDial) {
      modalClosedByPopRef.current = true;
      setUninstallConfirmDial(null);
      return true;
    }
    if (activeActionSheetDial) {
      modalClosedByPopRef.current = true;
      setActiveActionSheetDial(null);
      return true;
    }
    if (paidAccountConfirm) {
      modalClosedByPopRef.current = true;
      setPaidAccountConfirm(null);
      return true;
    }
    if (marketOwnedAsk) {
      modalClosedByPopRef.current = true;
      setMarketOwnedAsk(false);
      return true;
    }
    if (previewPicker) {
      modalClosedByPopRef.current = true;
      setPreviewPicker(null);
      return true;
    }
    if (memberBenefitOpen) {
      modalClosedByPopRef.current = true;
      setMemberBenefitOpen(false);
      return true;
    }
    if (deviceRemoveConfirm) {
      modalClosedByPopRef.current = true;
      setDeviceRemoveConfirm(null);
      return true;
    }
    if (showLogoutConfirm) {
      modalClosedByPopRef.current = true;
      setShowLogoutConfirm(false);
      return true;
    }
    if (showConnectHelpPrompt) {
      modalClosedByPopRef.current = true;
      setShowConnectHelpPrompt(false);
      return true;
    }
    if (appUpdatePrompt && !appUpdate?.mandatory) {
      modalClosedByPopRef.current = true;
      setAppUpdatePrompt(false);
      return true;
    }
    return false;
  };
  useEffect(() => {
    if (hasModalOverlay && !modalSentinelRef.current) {
      modalSentinelRef.current = true;
      modalClosedByPopRef.current = false;
      navDepth.current += 1;
      try {
        window.history.pushState(
          { panfang: true, route: currentRoute(), overlay: "modal" },
          "",
          `#${currentRoute()}`
        );
      } catch {
        /* 忽略 */
      }
    } else if (!hasModalOverlay && modalSentinelRef.current) {
      modalSentinelRef.current = false;
      if (modalClosedByPopRef.current) {
        modalClosedByPopRef.current = false;
      } else if (navDepth.current > 0) {
        navDepth.current -= 1;
        expectSelfPop(currentRoute());
        try {
          window.history.back();
        } catch {
          cancelSelfPop();
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasModalOverlay]);
  useEffect(() => {
    // 安装浮层处于「安装中」才锁返回、锁屏幕：装完/出错/收起后立刻放开
    const locked = installSheetPhase === "installing";
    installLockRef.current = locked;
    // 原生侧同时锁：系统返回与侧滑手势在 Android 里不走 popstate，必须让原生吞掉
    setInstallBackLock(locked);
    // 同时保持屏幕常亮：用户放着不动等安装时屏幕会按系统超时熄掉，
    // 息屏后 App 进入 cached 状态、进程可能被冻结，传输停在半路（同一生命周期，一起开一起关）
    setKeepScreenOn(locked);
  }, [installSheetPhase]);
  /** 安装中每次拦下返回都弹一条「安装中，请勿退出」：
   *  原生吞掉返回时会回调这个全局函数（插件/MainActivity 侧 evaluateJavascript），
   *  用户每划一下就看见一条，才知道为什么退不出去。 */
  useEffect(() => {
    const w = window as unknown as { __pfBackBlocked?: () => void };
    w.__pfBackBlocked = () => {
      if (installLockRef.current) showToast("安装中，请勿退出", "error");
    };
    return () => {
      delete w.__pfBackBlocked;
    };
    // showToast 只 setState + 定时器，闭包不依赖任何会变的状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** 管理页每次进入都重拉设备表盘列表（用户可能在手环上删了/换了表盘，旧清单是错的） */
  useEffect(() => {
    if (currentStep === "main" && activeTab === "manage" && isDeviceConnected && !deviceBusy.current) {
      const addr = connected.current.addr;
      if (addr) {
        void refreshDials(addr);
        void refreshQuickApps(addr);
      }
    }
  }, [currentStep, activeTab, isDeviceConnected]);
  /** 换设备 / 未连接 / 退出登录：上一台设备的快应用列表立即作废 */
  useEffect(() => {
    if (!isDeviceConnected || !connected.current.addr) setQuickApps([]);
  }, [selectedDevice.id, isDeviceConnected]);
  /** 管理页拉一次本地视频作品，给已装表盘标类型（不联网，只读本机密文索引） */
  useEffect(() => {
    if (currentStep !== "main" || activeTab !== "manage" || !invoke) return;
    let alive = true;
    void (async () => {
      try {
        // 叠层映射独立拉取，不阻塞下面的作品列表
        void (async () => {
          try {
            const tpl = (await invoke("video_templates")) as { items?: any[] };
            const overlay: Record<string, string> = {};
            for (const t of tpl?.items || []) {
              for (const s of t?.styles || []) {
                if (!s?.id || !s?.overlay_url) continue;
                const raw = String(s.overlay_url);
                overlay[String(s.id)] = /^https?:/i.test(raw)
                  ? raw
                  : `https://api.hobjl-shop.top${raw}`;
              }
            }
            if (alive) setVideoOverlayByStyle(overlay);
          } catch {
            /* 离线/未登录：不叠加时间图层 */
          }
        })();

        const v = (await invoke("video_project_list")) as { items?: any[] };
        const map: Record<string, VideoDialProject> = {};
        const items = Array.isArray(v?.items) ? [...v.items] : [];
        // 同一个成品 ID 可能被多个作品占用：按时间升序写入，最新的作品覆盖旧作品
        items.sort(
          (a, b) =>
            Number(a?.updated_at || a?.created_at || 0) -
            Number(b?.updated_at || b?.created_at || 0)
        );
        for (const p of items) {
          const ids = Array.from(
            new Set(
              [
                ...(Array.isArray(p?.watchface_ids) ? p.watchface_ids : []),
                ...(p?.watchface_id ? [p.watchface_id] : [])
              ]
                .filter(Boolean)
                .map(String)
            )
          );
          for (const wid of ids) {
            map[wid] = {
              id: String(p.id),
              title: p.title,
              style_id: p?.style_id ? String(p.style_id) : undefined,
              style_name: p.style_name,
              canvas_w: p.canvas_w,
              canvas_h: p.canvas_h,
              preview_b64: p.preview_b64,
              preview_composited: p.preview_composited === true,
              preview_url: p.preview_url,
            };
          }
        }
        if (alive) setVideoDialProjects(map);
      } catch {
        /* 本地没有作品目录：保持空表 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentStep, activeTab, dials.length]);
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      // 应用自己触发的返回先认领：安装刚开始时从确认页退回上一页的那次 popstate
      // 不能当成用户按返回，否则会弹「安装中，请勿退出」并把栈深多扣一层。
      if (ignorePop.current.length) {
        const expected = ignorePop.current[ignorePop.current.length - 1];
        const target = (event.state as { route?: string } | null)?.route ?? null;
        // 只有「刚登记过、且落点就是应用内返回要去的那一页」才认作自己触发的那一次；
        // 落点对不上 / 登记太旧（history.back() 在历史到底时是空操作，不会有 popstate）
        // 说明这是一次真实的系统返回，不能吞。
        if (Date.now() - expected.at < 1000 && (target == null || target === expected.route)) {
          ignorePop.current = ignorePop.current.slice(0, -1);
          return;
        }
        ignorePop.current = [];
      }
      // 安装中锁死返回键：硬件/侧滑已在原生侧通过 InstallBackLock 拦截；若历史仍触发 popstate，只提示、不重推 history
      if (installLockRef.current) {
        showToast("安装中，请勿退出", "error");
        navDepth.current = Math.max(0, navDepth.current - 1);
        return;
      }
      // 顶部弹窗/菜单处于打开状态：系统返回先收起浮层（哨兵历史已被弹出）
      if (closeTopModalRef.current?.()) {
        navDepth.current = Math.max(0, navDepth.current - 1);
        return;
      }
      // 制作壁纸页还有没保存的东西：不再在 popstate 里重推 history，只同步减 depth，并在用户取消退出时恢复历史
      if (genBackGuardRef.current?.()) {
        genPoppedHistoryRef.current = true;
        navDepth.current = Math.max(0, navDepth.current - 1);
        return;
      }
      // 视频表盘页内的层级：它自己已经退了一屏并同步了 navDepth；
      // 这条历史本来就是页内压进去的，不要再补一条（补历史会让安卓 canGoBack 误判）。
      if (videoBackGuardRef.current?.()) return;
      // 景深表盘页内的层级：同上，自己已经退了一屏并同步了 navDepth
      if (depthBackGuardRef.current?.()) return;
      // 设备浮窗那一层：**只关浮窗，页面保持不变**（停在本页）
      if (topIsOverlay.current) {
        topIsOverlay.current = false;
        navDepth.current = Math.max(0, navDepth.current - 1);
        // 侧滑/返回键关托盘也要有下滑动画。这里历史条目已经被系统弹掉了，
        // 所以只播动画、不再调 closeDeviceDrawer（那会再 back 一次，多弹一层）。
        animateCloseDeviceDrawer(() => setIsDeviceDrawerOpen(false));
        return;
      }
      if (pendingReset.current) {
        const r = pendingReset.current;
        const next = pendingPush.current;
        pendingReset.current = null;
        pendingPush.current = null;
        // 重置页面栈的落点条目 = 新的根页面；有 pendingPush 就在它上面再压一层
        // （两步都在这里收尾，避免和异步回退抢历史条目）
        try {
          window.history.replaceState({ panfang: true, route: r }, "", `#${r}`);
          if (next) {
            window.history.pushState({ panfang: true, route: next }, "", `#${next}`);
            navDepth.current = 1;
          } else {
            navDepth.current = 0;
          }
        } catch {
          /* 忽略 */
        }
        return;
      }
      if (navStack.current.length > 1) {
        navStack.current = navStack.current.slice(0, -1);
        navDepth.current = Math.max(0, navDepth.current - 1);
        applyRoute(currentRoute(), "back");
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /**
   * 启动复位（本轮修复「连接卡死」的关键一条）：**所有瞬时状态一律清零，绝不跨会话继承**。
   * 这些字段本来就不在持久化白名单里（见 PersistedUi），这里再显式复位一遍——哪怕以后有人
   * 往持久化里加了字段、或 WebView 复用了上一次的 JS 内存，界面也不会卡在「正在连接 / 转圈 /
   * 弹层开着」这种状态里（那种状态下点击会被误判成「没反应」）。
   */
  useEffect(() => {
    // 连接相关：令牌、结算标志、超时定时器、忙标志、心跳计数
    connectToken.current = 0;
    connectSettled.current = true;
    if (connectTimer.current !== null) {
      window.clearTimeout(connectTimer.current);
      connectTimer.current = null;
    }
    deviceBusy.current = false;
    heartbeatFailures.current = 0;
    heartbeatInFlight.current = false;
    // 界面态：连接中/已连接、加载中、行内错误、各种浮层
    setConnectingId(null);
    setConnectedId(null);
    setIsDeviceConnected(false);
    setIsDeviceSwitchingAnim(false);
    setConnectError(null);
    setIsDeviceDrawerOpen(false);
    setFlapRescueOpen(false);
    setFlapRescueAddr(null);
    setActiveActionSheetDial(null);
    setUninstallConfirmDial(null);
    setShowLogoutConfirm(false);
    setIsApplying(false);
    setAppliedSuccess(false);
    setIsLoggingIn(false);
    setShowLoginFallback(false);
    setLoginError(null);
    setInstallError(null);
  }, []);

  // 界面态持久化：页面栈 + 恢复界面所需的必要状态（退出 App 再打开回到上次所在页面）
  useEffect(() => {
    writePersistedUi({
      stack: navStack.current,
      profile: userProfile,
      device: selectedDevice,
      dials,
      editingDial
    });
  }, [currentStep, activeTab, userProfile, selectedDevice, dials, editingDial]);

  // 连接心跳：主心跳已经搬到 Rust 连接总管（15s 一次、后台也跑、掉线主动推 wf-link-* 事件）；
  // 这里只留两件事：① 回到前台立刻探一次（用户马上看到真实状态）② 60 秒兜底探一次。
  // 回前台若界面显示未连接 → 请总管复核/重连一次（结果仍走 wf-link-* 事件，界面不自己拍板）。
  useEffect(() => {
    const inv = invoke;
    if (!inv) return;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      void probeDeviceStatus();
    };
    const timer = window.setInterval(tick, HEARTBEAT_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      tick();
      if (!connectedStateRef.current && connected.current.addr) {
        void inv("device_relink").catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // 事件订阅 + 启动时本地凭证免登录（只在 Tauri 里注册；浏览器预览不订阅）
  useEffect(() => {
    const inv = invoke;
    const lis = listen;
    if (!inv || !lis) return;
    let alive = true;
    const unsubs: Array<() => void> = [];
    const track = (u: () => void) => {
      if (alive) unsubs.push(u);
      else u();
    };
    void (async () => {
      // 登录二次验证：verifying / done（带设备列表）/ error
      track(
        await lis("wf-2fa", ev => {
          const p = (ev.payload || {}) as { phase?: string; message?: string; devices?: CloudDevice[] };
          if (p.phase === "verifying") {
            setIsLoggingIn(true);
            setLoginButtonText("正在完成安全验证…");
            return;
          }
          if (p.phase === "done") {
            applyCloudDevices(p.devices);
            setIsLoggingIn(false);
            setLoginButtonText("登录");
            setShowLoginFallback(false);
            setLoginError(null);
            pushRoute("devices");
            return;
          }
          if (p.phase === "error") {
            setIsLoggingIn(false);
            setLoginButtonText("登录");
            setShowLoginFallback(true);
            diagReport("login", "2fa_failed", p.message || "二次验证失败");
            setLoginError(p.message || "请在验证窗口里走完小米账号验证，窗口会自动关闭");
          }
        })
      );
      // 表盘编辑进度：映射到设计稿的进度文案 / 进度条
      track(
        await lis("wf-edit-progress", ev => {
          // 编辑应用也在传图/写配置：这个进度必须喂给停滞看门狗，否则「应用」超过 35 秒
          // 就会被误判成「设备长时间无响应」，而 Rust 侧其实还在正常传（2026-10-18 线上
          // edit_apply/stalled 集中爆发的根因）。
          installBeat.current = Date.now();
          const p = (ev.payload || {}) as {
            phase?: string;
            detail?: string;
            sent?: number | null;
            total?: number | null;
          };
          let text = p.detail || p.phase || "";
          if (p.total && p.total > 0) {
            const ratio = (p.sent || 0) / p.total;
            noteInstallEta(ratio);
            const pct = Math.min(100, Math.round(ratio * 100));
            setInstallProgress(pct);
            text = `${text} ${pct}%`;
          }
          if (text) setProgressPhase(text);
        })
      );
      // 本地资源安装进度：Rust 侧 install_file_bytes 推的 SendMassCallbackData
      // （字段是 snake_case：progress 0~1、total_parts / current_part_num 分片号、
      //  actual_data_payload_len 本次分片字节数；语义与兑换流程的假进度完全不同）
      track(
        await lis("wf-install-progress", ev => {
          installBeat.current = Date.now(); // 还在动 → 看门狗别判停滞
          const p = (ev.payload || {}) as {
            progress?: number;
            total_parts?: number;
            current_part_num?: number;
            actual_data_payload_len?: number;
          };
          const ratio = Number(p.progress);
          if (!Number.isFinite(ratio)) return;
          noteInstallEta(ratio);
          const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
          if (pct >= 100) {
            setInstallEtaSec(null);
            setInstallProgress(100);
            // 传输 100% ≠ 装完：vivo 还要等手表回安装结果（阶段事件随后会覆盖这句）
            setProgressPhase(
              `${previewProgressLabel.current}${installKindRef.current === "quickapp" ? "安装完成" : "传输完成，等待手表确认…"}`
            );
            return;
          }
          setInstallProgress(pct);
          setProgressPhase(`${previewProgressLabel.current}正在传输至手环 ${pct}%...`);
        })
      );
      // vivo 安装阶段：push → trigger → wait → done（百分比仍由 wf-install-progress 报）
      track(
        await lis("wf-install-stage", ev => {
          installBeat.current = Date.now(); // 阶段在动 → 停滞看门狗别误判
          const stage = String((ev.payload as { stage?: string } | null)?.stage || "");
          switch (stage) {
            case "push":
              setProgressPhase("正在传输至手表…");
              break;
            case "push_done":
              setProgressPhase("传输完成，正在通知手表安装…");
              break;
            case "trigger":
              setProgressPhase("正在通知手表安装…");
              break;
            case "wait":
              setProgressPhase("手表正在安装，请稍候…");
              break;
            case "done":
              setInstallProgress(100);
              setProgressPhase("安装完成");
              break;
          }
        })
      );
      // 付费表盘进度：验证授权 → 下载（按字节）→ 解密 → 传输（交给 wf-install-progress 报百分比）
      track(
        await lis("wf-paid-progress", ev => {
          installBeat.current = Date.now(); // 还在动 → 看门狗别判停滞
          const p = (ev.payload || {}) as {
            phase?: string;
            detail?: string;
            percent?: number | null;
          };
          switch (p.phase) {
            case "auth":
              setProgressPhase(p.detail || "正在验证授权…");
              break;
            case "download": {
              const pct = typeof p.percent === "number" ? p.percent : 0;
              setInstallProgress(pct);
              // detail 里带「第 N/M 个表盘」（拆包版本依次安装），优先用它
              setProgressPhase(`${previewProgressLabel.current}${p.detail || "正在下载表盘"} ${pct}%`);
              break;
            }
            case "decrypt":
              setProgressPhase(p.detail || "正在准备…");
              break;
            case "transfer":
              setProgressPhase(`${previewProgressLabel.current}${p.detail || "正在传输至手环…"}`);
              break;
            case "done":
              setInstallProgress(100);
              setProgressPhase(p.detail || "安装完成，正在激活…");
              break;
            case "error":
              setInstallError(p.detail || "安装失败");
              break;
            default:
              if (p.detail) setProgressPhase(p.detail);
          }
        })
      );
      // 掉线（Rust 连接总管判定：通知通道断开 / 发送失败 / 心跳连续失败）：
      // 界面立刻如实（红点 + 电量 --%），长任务立刻失败；重连由总管按退避表自己跑。
      track(
        await lis("wf-link-lost", ev => {
          const p = (ev.payload || {}) as {
            addr?: string;
            reason?: string;
            willRetry?: boolean;
            flap?: boolean;
          };
          const addr = p.addr || connected.current.addr;
          if (addr && connected.current.addr && addr !== connected.current.addr) return;
          const firstNotice = !reportedLoss.current;
          reportedLoss.current = true;
          heartbeatFailures.current = 2;
          setIsDeviceConnected(false);
          connectedStateRef.current = false;
          setLinkRetrying(!!p.willRetry);
          if (addr) patchBattery(addr, null);
          fireLinkLost(); // 安装/应用立刻失败，不再干等 25 秒
          // 带上「当时在干什么」：只看 bt socket closed 分不清是空闲掉线还是传输中被掐。
          // installBusyRef = 付费安装；deviceBusy = 编辑应用/本地安装这类长写操作。
          // sinceBeat = 距离上一次进度事件多久（毫秒，-1 = 本次没有进度事件）。
          if (p.reason && !p.flap) {
            const op = installBusyRef.current ? "install" : deviceBusy.current ? "device_write" : "idle";
            const sinceBeat = installBeat.current ? Date.now() - installBeat.current : -1;
            diagReport("connect", "lost_auto", `${p.reason} [op=${op} sinceBeat=${sinceBeat}ms]`);
          }
          if (firstNotice && !p.flap) {
            showToast(p.willRetry ? "手环连接已断开，正在自动重连…" : "手环连接已断开", "error");
          }
          // 后台里掉的（App 在后台时被系统冻结/断链）→ 提示一次后台保活开关
          if (document.visibilityState === "hidden") maybeShowLinkHelp();
        })
      );
      // 总管正在退避重试（第 N 次）：界面维持「重连中…」
      track(
        await lis("wf-link-retry", ev => {
          const p = (ev.payload || {}) as {
            addr?: string;
            attempt?: number;
            unpair?: boolean;
          };
          setLinkRetrying(true);
          // 短命掉线后的第一次重连会先解除系统配对（顶掉小米运动健康/另一台手机）。
          // 打点便于线上确认这条兜底路径真的跑到了。
          if (p.unpair) {
            diagReport("connect", "relink_unpair", `attempt=${p.attempt ?? 1}`);
          }
        })
      );
      // 自动重连成功（或复核发现链路其实还在）→ 恢复如实状态 + 刷新表盘列表
      track(
        await lis("wf-link-restored", ev => {
          const p = (ev.payload || {}) as { addr?: string; name?: string };
          const wasRed = applyLinkConnected(p.addr, null);
          if (wasRed) {
            showToast("已重新连接到手环");
            const a = p.addr || connected.current.addr;
            if (a) void refreshDials(a);
          }
        })
      );
      // 退避跑完仍连不上：给一句能照做的指引（少数情况要手环进「连接新手机」）
      track(
        await lis("wf-link-give-up", ev => {
          const p = (ev.payload || {}) as { addr?: string; reason?: string; flap?: boolean };
          setLinkRetrying(false);
          connectFailStreak.current = 0;
          if (p.reason) diagReport("connect", p.flap ? "flap_give_up" : "relink_give_up", String(p.reason));
          if (p.flap) {
            // 反复断开不再只弹 3 秒 Toast：留下一个能照着做、并能直接重连的弹窗
            const addr = p.addr || connected.current.addr || selectedDeviceRef.current.id || null;
            setFlapRescueAddr(addr);
            setFlapRescueOpen(true);
            return;
          }
          showToast("无法自动重连，请让手环进入「连接新手机」后重新连接", "error");
        })
      );
      // 保活心跳（Rust 侧每 15s 一次）：刷新电量，顺带确认链路仍真实可用
      track(
        await lis("wf-device-status", ev => {
          const p = (ev.payload || {}) as { addr?: string; battery?: number };
          if (!p.addr || (connected.current.addr && p.addr !== connected.current.addr)) return;
          const wasRed = applyLinkConnected(p.addr, typeof p.battery === "number" ? p.battery : null);
          if (wasRed && p.addr) void refreshDials(p.addr);
        })
      );
      // 启动时用本地凭证后台续期（第三轮 2）：
      // - 成功 → 填设备列表，**保持当前页面不动**；
      // - 失败 → **留在应用内，绝不自动跳登录页**：设备列表走设计稿空态（「账号下暂无设备…」+
      //   「重新导入」），胶囊显示「未连接设备」，再提示一句去设置里重新登录。
      //   登录只做一次：只有用户主动点「重新登录小米账号 / 重新导入设备」才需要再登录。
      try {
        const devices = (await inv("xiaomi_restore")) as CloudDevice[] | null;
        applyCloudDevices(devices);
      } catch (err) {
        console.error("[xiaomi_restore] 本地登录凭证续期失败：", err);
        // 空态：不把演示设备当成账号下的设备；但本机记住的 vivo 设备要留下
        //（以前这里直接清空列表 → vivo 用户重开 App 手表就从列表里"消失"了）
        applyCloudDevices([]);
        setIsDeviceConnected(false);
        connected.current = { addr: null, model: null, name: null };
        // 只有**主动选了「我是小米用户」**才提示登录：首屏还没选、或选了 vivo 时，
        // 一进来就弹「请登录您的小米账号」会让人以为必须登录（用户 2026-11-15 反馈）。
        // 已经停在登录页时也不弹——登录页本身就是那句提示。
        if (readOnboarding() === "xiaomi" && currentRoute() !== "login") {
          showToast("请登录您的小米账号", "error");
        }
      }
      // WebView 重建（进程还活着、前台服务保活的连接也还活着）：用后端的**真实状态**重新挂载，
      // 而不是一律当未连接 —— 否则用户会遇到「其实连着，界面却说未连接」。
      try {
        const st = (await inv("device_link_state")) as {
          addr?: string | null;
          name?: string | null;
          connected?: boolean;
          retrying?: boolean;
        } | null;
        if (st?.addr) {
          // 设备行按地址找回（云端设备列表里 mac 匹配；账号列表可能还没回来 → 用后端给的 name 兜底）
          const dev = accountDevices.current.find(d => d.mac === st.addr);
          // ★ 品牌必须一起找回：丢了 brand 就会被当成小米 → 集市/已购按小米设备行匹配，
          //   vivo 用户冷启动后会看到小米表盘、自己的 vivo 资源却「暂不支持」（2026-11-15 真机踩到）
          const savedVivo = readVivoDevices().find(v => v.id === st.addr);
          const devName = st.name || dev?.name || savedVivo?.name || dev?.model || "设备";
          setSelectedDevice({
            id: st.addr,
            name: devName,
            model: dev?.model || savedVivo?.model || "",
            battery: batteryOf.current[st.addr] ?? null,
            brand: savedVivo ? "vivo" : dev ? "xiaomi" : undefined
          });
          if (st.connected) {
            connected.current = {
              addr: st.addr,
              model: dev?.model || savedVivo?.model || null,
              name: devName
            };
            setIsDeviceConnected(true);
            connectedStateRef.current = true;
            heartbeatFailures.current = 0;
            void refreshDials(st.addr);
          } else if (st.retrying) {
            // 上次的连接还惦记着但还没连上：界面进「重连中…」，总管继续自己按退避表重试
            connected.current = {
              addr: st.addr,
              model: dev?.model || savedVivo?.model || null,
              name: devName
            };
            setLinkRetrying(true);
          }
        }
      } catch {
        /* 拿不到就当未连接（宁红勿假绿） */
      }
      // 真实版本号（关于页 / 设置页页脚）
      try {
        const v = (await inv("app_version")) as string | null;
        if (v) setAppVersion(String(v));
      } catch {
        /* 拿不到就保持设计稿文案 */
      }
      // 本机安装记录（本地文件，不联网）：管理页把表盘对上资源、标「可更新」用
      void refreshPaidInstalls();
      // 免费表盘也查一次更新（不依赖爱发电绑定；静默失败）
      void refreshMarketUpdatesBg();
      // 有爱发电登录态时后台问一次「买过的表盘有没有新版本」：首页卡片的角标就靠它
      // （这是本 App 里唯一的「主动提醒」—— 不做系统通知，见 docs/付费资源-进度与待办.md）
      void (async () => {
        try {
          const st = (await inv("paid_status")) as {
            bound?: boolean;
            display?: string;
            afdian_user_id?: string;
            afdian_name?: string;
            mi_user_id?: string;
          } | null;
          // 小米 ID 与绑定状态无关：没绑爱发电也要能显示（账号页截图里卖家要用它定位）
          setMiUserId(st?.mi_user_id ?? "");
          if (!st?.bound) return;
          setPaidBound(true);
          paidBoundRef.current = true;
          setPaidDisplay(st?.display ?? null);
          setPaidAfdianId(st?.afdian_user_id ?? "");
          setPaidAfdianName(st?.afdian_name ?? "");
          await refreshPaidProductsBg();
        } catch {
          /* 静默：没绑/网络差都不该在启动时打扰用户 */
        }
      })();
    })();
    return () => {
      alive = false;
      unsubs.forEach(u => u());
    };
  }, []);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!account.trim() || !password.trim() || isLoggingIn) return;
    
    setLoginError(null);
    setShowLoginFallback(false);
    setIsLoggingIn(true);
    setLoginButtonText("正在登录…");
    // 账号资料按输入推导（不编造）：手机号 → 尾号 4 位；邮箱 → @ 前一段
    setUserProfile(profileFromAccount(account.trim()));

    // —— 真实登录（App 内）：xiaomi_login；requires2fa → 自动开验证窗，由 wf-2fa 事件收尾 ——
    if (invoke) {
      const username = account.trim();
      void (async () => {
        try {
          const resp = (await invoke("xiaomi_login", { username, password })) as
            | { requires2fa?: boolean; devices?: CloudDevice[] }
            | null;
          if (resp?.requires2fa) {
            setLoginButtonText("正在完成安全验证…");
            await invoke("xiaomi_2fa_open");
            return; // 收尾交给 wf-2fa（verifying / done / error）
          }
          applyCloudDevices(resp?.devices);
          setIsLoggingIn(false);
          setLoginButtonText("登录");
          pushRoute("devices");
        } catch (err) {
          setIsLoggingIn(false);
          setLoginButtonText("登录");
          diagReport("login", "failed", String(err));
          setLoginError(loginMessage(err));
        }
      })();
      return;
    }

    // —— 浏览器演示：以下魔法值与延时保持原样（离线预览用） ——

    // 错误输入演示
    if (account.trim() === "error") {
      setTimeout(() => {
        setIsLoggingIn(false);
        setLoginButtonText("登录");
        setLoginError("账号或密码错误，请重新输入");
      }, 700);
      return;
    }

    if (account.trim() === "network") {
      setTimeout(() => {
        setIsLoggingIn(false);
        setLoginButtonText("登录");
        setLoginError("网络异常，请检查网络后重试");
      }, 700);
      return;
    }

    // 异常兜底演示（输入 fallback 时触发）
    if (account.trim() === "fallback") {
      setTimeout(() => {
        setLoginButtonText("正在完成安全验证…");
        setTimeout(() => {
          setIsLoggingIn(false);
          setLoginButtonText("登录");
          setShowLoginFallback(true);
          setLoginError("请在验证窗口里走完小米账号验证，窗口会自动关闭");
        }, 1200);
      }, 800);
      return;
    }

    // 正常主路径：自动进入「正在完成安全验证…」，然后自动完成跳「选择设备」
    setTimeout(() => {
      setLoginButtonText("正在完成安全验证…");
      setTimeout(() => {
        setIsLoggingIn(false);
        setLoginButtonText("登录");
        pushRoute("devices");
      }, 1000);
    }, 800);
  };

  /**
   * 尽力而为地清掉某个地址上的蓝牙会话（连接前 / 连接失败后各调一次）。
   * 后端 `device_disconnect` → 插件 `BTSpp.disconnect()` 会真的关掉 socket，
   * 这样上一次失败可能留在系统层的半开 SPP 连接不会把下一次连接拖住。
   * 没连过 / 已断开时它会报错，忽略即可。
   */
  const releaseStaleConnection = (addr: string) => {
    const inv = invoke;
    if (!inv || !addr) return;
    inv("device_disconnect", { addr }).catch(() => {
      /* 本来就没连上 → 忽略 */
    });
  };

  /**
   * 主动断开当前设备（用户在设备列表里点「已连接」的那台）。
   * 语义是「我真的不要这条连接了」：
   *  - 后端 `device_disconnect` → 总管 disarm：撤销期望连接、停前台服务、作废在飞的重连
   *    → **不会**再自动重连（用户 2026-10-10 明确要求）；
   *  - 界面立刻回到未连接，只给一句确认，**不报任何「没连上」的错误**（那是给连接失败用的）。
   */
  const handleDisconnectDevice = (device: DeviceItem) => {
    const addr = connected.current.addr || device.id;
    // 作废可能还在飞的那次连接尝试（点了连接又想断开时，别让它回头改界面）
    connectToken.current += 1;
    connectSettled.current = true;
    if (connectTimer.current !== null) {
      clearTimeout(connectTimer.current);
      connectTimer.current = null;
    }
    releaseStaleConnection(addr);
    connected.current = { addr: null, model: null, name: null };
    setIsDeviceConnected(false);
    connectedStateRef.current = false;
    setLinkRetrying(false);
    reportedLoss.current = false;
    heartbeatFailures.current = 0;
    setConnectError(null);
    setFailedDevice(null);
    setDials([]);
    patchBattery(addr, null);
    console.info("[disconnect] 用户主动断开", addr);
    showToast(`已断开「${device.name}」`);
  };

  /**
   * 「⋯」菜单：**贴着按钮弹出**（不是居中弹窗），位置用按钮的视口坐标算，
   * 再夹到窗口内，保证贴边或列表最后一条时不会跑出屏幕。
   */
  const openDeviceMenu = (device: DeviceItem, anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect();
    const width = 176;
    const height = 104;
    const x = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
    const y = Math.min(rect.bottom + 6, window.innerHeight - height - 12);
    setDeviceMenu({ device, x, y });
  };

  /**
   * 设备列表的橡皮筋统一交给全局 useRubberBand（容器上标了 data-rb）。
   * 设备多的时候照常原生滚动，滚到顶/底后继续拖才回弹。
   */

  /**
   * 托盘横杠的拖拽：按住可以把整个托盘跟手往下拉，松手超过 96px 就关，否则弹回。
   * （关闭动画与历史处理在 closeDeviceDrawer 那一块，点 × / 遮罩 / 系统返回共用。）
   */
  const onHandlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    sheetDragStart.current = event.clientY;
    setSheetDragging(true);
  };

  const onHandlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (sheetDragStart.current === null) return;
    setSheetDrag(Math.max(0, event.clientY - sheetDragStart.current));
  };

  const onHandlePointerUp = () => {
    if (sheetDragStart.current === null) return;
    sheetDragStart.current = null;
    setSheetDragging(false);
    if (sheetDrag > 96) requestCloseDeviceDrawer();
    else setSheetDrag(0);
  };

  const handleSelectDevice = (device: DeviceItem) => {
    // —— 连接竞态：这次点击领一个递增令牌，只有令牌还是最新的一次尝试有权改界面 ——
    const token = ++connectToken.current;
    connectSettled.current = false;
    if (connectTimer.current !== null) {
      clearTimeout(connectTimer.current);
      connectTimer.current = null;
    }
    const startedAt = Date.now();
    // 新点击立刻打断旧请求的 UI 状态：转圈换到新目标、清掉旧错误
    setConnectingId(device.id);
    setConnectError(null);
    // 这次要连的地址（真实模式用云端 mac，演示态用 id）
    const cloud = invoke ? accountDevices.current.find(d => d.mac === device.id) : undefined;
    const addr = cloud?.mac || device.id;
    const authkey = cloud?.authkey || "";
    /** 诊断用：这次连的是哪台（屏幕上不显示 MAC，但后台需要知道「在连哪台」） */
    const diagTarget = `${cloud?.name || device.name}（${addr}）`;
    /** 诊断用：目标手环型号——第一次连不上时 connected.current.model 是空的，必须从这里带 */
    const targetModel = cloud?.model || device.model || null;
    // 连接前先尽力清掉同一个地址上的残留会话：上一次失败可能留下系统层半开 SPP 连接，
    // 会让新连接「不发给手环、直接失败/挂住」。失败无所谓，清理本身不会报错。
    if (invoke) {
      void releaseStaleConnection(addr);
    }

    /** 这次尝试是否仍是最新且未结算 */
    const isLive = () => connectToken.current === token && !connectSettled.current;
    /** 结算这次尝试（成功/失败/超时各只算一次）：过期尝试返回 false，调用方据此整段忽略 */
    const settle = (): boolean => {
      if (!isLive()) return false;
      connectSettled.current = true;
      if (connectTimer.current !== null) {
        clearTimeout(connectTimer.current);
        connectTimer.current = null;
      }
      return true;
    };
    /**
     * 收掉转圈：至少让本次尝试被看见 MIN_SPIN_MS，否则「点不动」和「秒失败」在屏幕上长得一样。
     * 只在这次尝试仍是最新时收（新一轮自己会收，绝不会留死转圈）。
     */
    const hideSpinner = () => {
      const rest = Math.max(0, MIN_SPIN_MS - (Date.now() - startedAt));
      if (rest === 0) {
        setConnectingId(null);
        return;
      }
      window.setTimeout(() => {
        if (connectToken.current === token) setConnectingId(null);
      }, rest);
    };

    // 连接成功后的界面过渡（与演示完全一致：收起抽屉 → 主界面 → 连接高亮 → 提示）
    const finishSwitch = () => {
      if (!settle()) return; // 已被更晚的点击取代 / 已超时 → 这次成功一律忽略
      setConnectingId(null);
      setConnectedId(device.id);
      // 电量要带上**刚测到的真值**：`device` 是点连接前的列表快照（battery 可能还是 null），
      // 直接 setSelectedDevice(device) 会把 patchBattery 刚写进去的电量又盖回去 ——
      // 真机实测就是「显示已连接、电量却是 --%」（2026-10-08）。
      setSelectedDevice({ ...device, battery: batteryOf.current[addr] ?? device.battery ?? null });
      setFailedDevice(null);
      setConnectError(null);
      connectFailStreak.current = 0; // 连上了：连续失败清零
      // 真连上了：绿点 + 已连接（心跳从这里开始维持真实状态）
      setIsDeviceConnected(true);
      connectedStateRef.current = true;
      setLinkRetrying(false);
      heartbeatFailures.current = 0;
      reportedLoss.current = false;

      // 连上后再验两次（2.5s / 5s）：手环被别的 App 占用时握手能过、链路几秒后就死，
      // 这样能把「假绿点」的窗口从 ~30 秒压到几秒；两次都失败才判掉线，
      // 就算误判，下一次心跳探测成功也会自动变回已连接（自愈）。
      window.setTimeout(() => void probeDeviceStatus(), 2500);
      window.setTimeout(() => void probeDeviceStatus(), 5000);

      setTimeout(() => {
        setIsDeviceDrawerOpen(false);
        setIsDeviceSwitchingAnim(true);
        if (
          currentStep === "welcome" ||
          currentStep === "login" ||
          currentStep === "device_select" ||
          currentStep === "vivo_scan"
        ) {
          // 只在初始引导页连上时才回首页；「我的表盘」等业务页留在原页，只收起设备托盘
          resetStackTo("main/home");
        }
        showToast(`已连接并同步 ${device.name}`);

        setTimeout(() => {
          setIsDeviceSwitchingAnim(false);
          setConnectedId(null);
        }, 600);
      }, 500);
    };

    // 15 秒没回音 → **先给引导**（不放弃尝试）：手环慢的时候 20 秒也能连上，
    // 所以后台继续试到宽限期（CONNECT_GRACE_MS）才真正判失败。
    // 注意：真实连接要等系统权限弹窗，弹窗期间不能计时（用户慢慢点会被误判超时），
    // 所以计时器由下面各自的分支在「真正开始建链」时启动。
    const beginConnectTimers = () => {
      connectTimer.current = window.setTimeout(() => {
        if (!isLive()) return;
        hideSpinner();
        console.warn("[device_connect] 15 秒未返回：先给引导，后台继续尝试");
        diagReport(
          "connect",
          "timeout15s",
          `连接 15 秒未返回：目标 ${diagTarget}（后台继续试到 45 秒）`,
          targetModel
        );
        setConnectError(CONNECT_HINT);
        setFailedDevice(device);
        showToast("连接未完成，请在手环上进入「连接新手机」后重试", "error");
        connectFailStreak.current += 1;
        if (connectFailStreak.current >= 3) {
          connectFailStreak.current = 0;
          setShowConnectHelpPrompt(true);
        }
        connectTimer.current = window.setTimeout(() => {
          if (!settle()) return;
          console.warn("[device_connect] 宽限期结束，判定失败");
          // 这一条以前是**空的**：45 秒放弃时不打点，后台永远只看到 timeout15s，
          // 既不知道到底卡了多久，也不知道连的是哪台。现在补上（带目标机型）。
          diagReport(
            "connect",
            "giveup45s",
            `45 秒宽限期结束仍未连上：目标 ${diagTarget}（本次会话已释放）`,
            targetModel
          );
          void releaseStaleConnection(addr);
          setIsDeviceConnected(false);
          setLinkRetrying(false); // 这次连接已经判失败：别留着「重连中…」（那个是掉线自动重连的态）
          reportedLoss.current = false;
          // 同上：该地址的会话在尝试开头就被清掉了，失败 = 真没了 → 心跳别再去探它
          if (connected.current.addr === addr) {
            connected.current = { addr: null, model: null, name: null };
          }
        }, CONNECT_GRACE_MS - CONNECT_TIMEOUT_MS);
      }, CONNECT_TIMEOUT_MS);
    };

    // —— 真实连接（App 内）：device_connect（云端设备自带 mac / authkey）——
    if (invoke) {
      void (async () => {
        try {
          // 先把「附近的设备」权限（SCAN + CONNECT）要齐再建链：Android 12+ 只授权
          // CONNECT 时，部分 ROM（实测 vivo）SDP/RFCOMM 通道探测会直接失败，
          // 上层只能看到「未发现设备」——表现就是清数据/重装后哪个手环都连不上。
          let btAllowed = true;
          try {
            btAllowed = (await invoke("device_ensure_bt_permissions")) as boolean;
          } catch (permErr) {
            console.warn("[device_connect] 蓝牙权限申请失败，继续尝试连接", permErr);
          }
          if (!isLive()) return; // 等弹窗期间又点了别的设备 / 已断开
          if (!btAllowed) {
            if (!settle()) return;
            hideSpinner();
            setConnectError("请在系统设置中允许「附近的设备」权限后重试");
            setFailedDevice(device);
            showToast("需要「附近的设备」权限才能连接手环", "error");
            return;
          }
          beginConnectTimers();
          const info = (await invoke("device_connect", {
            name: cloud?.name || device.name,
            addr,
            authkey,
            // 小米缺省；vivo 走另一条握手（没有 authkey，openId 由后端读取）
            brand: device.brand ?? "xiaomi"
          })) as { name?: string } | null;
          if (!isLive()) return; // 令牌已过期（又点了别的设备 / 已超时）→ 成功结果也忽略
          // 关键：蓝牙连上不代表握手成功（手环没进「连接新手机」时最常见）→ 用状态查询验证会话
          const cap = await verifySession(addr);
          if (!isLive()) return;
          if (cap === null) {
            throw new Error("session-not-ready");
          }
          connected.current = { addr, model: cloud?.model || null, name: info?.name || device.name };
          patchBattery(addr, cap);
          finishSwitch();
          // 表盘列表随后台刷新（失败只进 console）
          setTimeout(() => {
            if (connectToken.current !== token) return; // 期间又切了设备 → 别拿旧设备的数据刷界面
            void refreshDials(addr);
          }, 1500);
        } catch (err) {
          const raw = String(err);
          // 技术细节（真实错误对象 / 后端原文与 MAC）只进 console，不上屏
          console.error("[device_connect] 连接失败：", err);
          if (!settle()) {
            // 过期尝试的失败：界面不再改，但**真实原因必须送后台**——
            // 以前这里直接 return，后台永远只看到 timeout15s，根本不知道底层报了什么。
            diagReport("connect", "failed_late", `目标 ${diagTarget}：${raw}`, targetModel);
            return;
          }
          const hint = connectHintFor(raw);
          diagReport("connect", "failed", `目标 ${diagTarget}：${raw}`, targetModel);
          hideSpinner();
          setConnectError(hint);
          setFailedDevice(device);
          // 抽屉可能是被自动收起的（假成功路径），这里再明确提示一次
          showToast(hint, "error");
          connectFailStreak.current += 1;
          if (connectFailStreak.current >= 3) {
            connectFailStreak.current = 0;
            setShowConnectHelpPrompt(true);
          }
          // 失败后再清一次这条地址上的残留会话，避免下一次连接被系统层半开连接拖住
          void releaseStaleConnection(addr);
          setIsDeviceConnected(false);
          setLinkRetrying(false); // 连接失败 → 不显示「重连中…」（那是掉线自动重连的态）
          reportedLoss.current = false;
          // 这次尝试开头就把该地址上的会话清掉了：连接失败 = 它真的没了。
          // 必须把 addr 也清掉 —— 不然心跳会一直探一台已经断开的设备，
          // 反复判「掉线」并要总管重连，而总管手里没有「要保住的连接」→ 界面卡在「重连中…」。
          if (connected.current.addr === addr) {
            connected.current = { addr: null, model: null, name: null };
          }
        }
      })();
      return;
    }

    // —— 浏览器演示：延时后视为连接成功（同样受令牌保护：连点两台以最后一次为准）——
    beginConnectTimers();
    setTimeout(() => {
      finishSwitch();
    }, 700);
  };

  // ================= vivo：扫描附近的手表 =================
  // 小米设备来自云端账号；vivo 没有账号体系，靠 BLE 扫描发现（插件已只上报 vivo/iQOO 广播）。
  // 扫描结果只在本机记地址与名字，openId 由 Rust 按地址保存。

  /** 停止扫描并收掉「正在扫描」的转圈（不弹提示，静默收尾） */
  const stopVivoScan = () => {
    if (vivoScanTimer.current !== null) {
      window.clearTimeout(vivoScanTimer.current);
      vivoScanTimer.current = null;
    }
    setVivoScanning(false);
    if (invoke) void invoke("stop_scan").catch(() => {});
  };

  /** 开始扫描：结果通过 Tauri Channel 逐条推过来 */
  const startVivoScan = () => {
    if (!invoke) {
      showToast("浏览器预览不支持扫描", "error");
      return;
    }
    const ChannelCtor = (
      globalThis as { __TAURI__?: { core?: { Channel?: new () => { onmessage: ((d: unknown) => void) | null } } } }
    ).__TAURI__?.core?.Channel;
    if (!ChannelCtor) {
      showToast("当前系统不支持扫描，请稍后重试", "error");
      return;
    }
    setVivoFound([]);
    setVivoSearched(true);
    setVivoScanning(true);
    const ch = new ChannelCtor();
    ch.onmessage = (raw: unknown) => {
      const d = raw as { name?: string; addr?: string } | null;
      const addr = d?.addr?.trim();
      if (!addr) return;
      setVivoFound(prev =>
        prev.some(v => v.id === addr) ? prev : [...prev, { id: addr, name: d?.name || "vivo 手表" }]
      );
    };
    void (async () => {
      try {
        // 扫描前先要把「附近的设备」权限要齐（Android 12+）；拒绝也继续试
        try {
          await invoke("device_ensure_bt_permissions");
        } catch {
          /* 权限弹窗失败不拦扫描，扫描本身会给出提示 */
        }
        await invoke("start_scan", { channel: ch });
      } catch (err) {
        console.error("[start_scan]", err);
        showToast("扫描没有启动，请确认蓝牙与「附近的设备」权限", "error");
        setVivoScanning(false);
      }
    })();
    // 转圈只转 12 秒（扫描本身继续跑，结果还会陆续到）
    if (vivoScanTimer.current !== null) window.clearTimeout(vivoScanTimer.current);
    vivoScanTimer.current = window.setTimeout(() => {
      vivoScanTimer.current = null;
      setVivoScanning(false);
    }, 12000);
  };

  /** 选一台扫描到的手表：记进本机列表 → 直接走统一连接流程 */
  const handlePickVivoDevice = (item: { id: string; name: string }) => {
    stopVivoScan();
    const dev: DeviceItem = {
      id: item.id,
      name: item.name,
      model: "vivo 手表",
      battery: null,
      brand: "vivo"
    };
    setMockDevicesList(prev => {
      const next = prev.some(d => d.id === dev.id)
        ? prev.map(d => (d.id === dev.id ? { ...d, ...dev } : d))
        : [...prev, dev];
      storeVivoDevices(next);
      return next;
    });
    setSelectedDevice(dev);
    handleSelectDevice(dev);
  };

  // 离开「连接 VIVO 手表」页就停扫描（别让扫描在后台空转耗电）
  useEffect(() => {
    if (currentStep !== "vivo_scan" && vivoScanning) stopVivoScan();
  }, [currentStep, vivoScanning]);

  // 每次进「连接 VIVO 手表」页都从干净状态开始（结果与「已搜过」标记清零）
  useEffect(() => {
    if (currentStep === "vivo_scan") {
      setVivoFound([]);
      setVivoSearched(false);
    }
  }, [currentStep]);

  /**
   * 打开编辑页。`fromRoot` = 从别处重置过来时的根页面（安装成功浮层「去做壁纸」用）：
   * 这时整段栈要换成「根页面 → 编辑页」，必须由 resetStackTo 一次做完，
   * 不能 resetStackTo 之后再 pushRoute（异步回退和同步 pushState 会打架）。
   */
  const handleOpenDialEdit = (dial: InstalledDial, fromRoot?: string) => {
    // 视频表盘：也进普通编辑页；图片区会换成「视频表盘编辑」卡片（见编辑页里的分支）
    const videoProject = videoDialProjects[dial.id];
    // F：只支持编辑本 APP 装过的表盘（设备上的表盘无法回读，没有留档就没有可编辑的图层模型）
    //    视频作品有自己的本地工程，不受「没有留档」限制
    if (invoke && !archivedIds.current[dial.id] && !videoProject) {
      showToast("非盘坊安装的表盘暂不支持编辑", "error");
      return;
    }
    if (invoke && luaIds.current[dial.id]) {
      showToast("该表盘暂不支持编辑", "error");
      return;
    }
    setEditingDial(dial);
    // 选项先回到设计稿的演示数组；连了设备就从留档 .bin 的图层模型换成真实候选
    setDialSessionState("idle");
    setStyleOptions(LARGE_STYLES);
    setColorOptions(LARGE_COLORS);
    setSelectedStyle(LARGE_STYLES[0]);
    setSelectedColorName(LARGE_COLORS[0].name);
    setContainers(DEMO_CONTAINERS);
    setOpenSection(null);
    // 每次进入编辑页都重新给一次预览差异提示（永久收起过的除外）
    setWallManaging(false);
    setCurrentWallpaperIndex(0);
    setIsApplying(false);
    setAppliedSuccess(false);
    setRenderPreviewUrl(null);
    // 默认照片不能带到下一个表盘：先清空，等这一页的 .bin 读出来再取
    setDialDefaultPhoto(null);
    setDialDefaultLoading(!!invoke);
    setDialScreens({ dial: null, device: null });
    binSession.current = null;
    dialOptions.current = null;
    if (invoke) {
      // 真实模式：壁纸库按表盘从本地相册存档载入（先清空，避免带入上一个表盘的照片）
      setWallpapers([]);
      wallpaperMeta.current = [];
    }
    if (fromRoot) resetStackTo(fromRoot, "dial-edit");
    else pushRoute("dial-edit"); // 进编辑页 = 压一层页面栈
    void loadDialSession(dial, videoProject);
  };

  const toggleSection = (section: AccordionSection) => {
    setOpenSection(prev => {
      const next = prev === section ? null : section;
      if (next) {
        // 展开后把这张卡滚到滚动区顶部：靠底部的卡片展开后选项会被固定的「应用」栏
        // 盖住（点样式2/3 没反应的元凶），先滚上来再点
        window.setTimeout(() => {
          document.getElementById(`acc-${next}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 60);
      }
      return next;
    });
  };

  /** 选中某张容器卡片的第 i 个候选：**身份记动作序号**（下载到设备就靠它），文案只用于显示。
   *  卡片按「槽位 id」（演示卡按槽位名）定位而不是可见列表下标——样式过滤后可见下标 ≠ 全量容器下标，
   *  按下标写会改到别的（被过滤隐藏的）卡片，看起来就是「点了没反应」。 */
  const selectContainerAt = (slot: number | null, label: string, optionIndex: number) => {
    setContainers(prev =>
      prev.map(c => {
        const hit = slot == null ? c.slot == null && c.label === label : c.slot === slot;
        if (!hit) return c;
        return {
          ...c,
          selected: c.options[optionIndex] ?? c.selected,
          selectedId: c.ids[optionIndex] ?? null,
          touched: true
        };
      })
    );
  };

  // 添加新照片：App 内走系统选图（读成 data URL），浏览器演示用本地素材
  /** 删除第 idx 张壁纸：列表与元数据同步移除，选中索引收到合法范围，相册存档即时更新 */
  const handleRemoveWallpaper = (idx: number) => {
    const nextList = wallpapers.filter((_, i) => i !== idx);
    wallpaperMeta.current = wallpaperMeta.current.filter((_, i) => i !== idx);
    setWallpapers(nextList);
    if (nextList.length === 0) setWallManaging(false);
    setCurrentWallpaperIndex(prev => {
      if (nextList.length === 0) return dialDefaultPhoto ? -1 : 0;
      let next = prev > idx ? prev - 1 : prev;
      return Math.max(0, Math.min(next, nextList.length - 1));
    });
    // 相册存档立即重写（下次进编辑页按这份载入）
    const session = binSession.current;
    if (invoke && session) {
      void invoke("watchface_photos_save", {
        faceId: session.faceId,
        photos: wallpaperMeta.current.map(p => ({ name: p.name, b64: p.b64, crop: p.crop }))
      }).catch(() => {});
      invalidateArchivePreview(session.faceId);
    }
  };

  const handleAddWallpaper = () => {
    // 照片表盘统一走「制作壁纸」：有方案（含本地通用方案）就进生成器；
    // 方案取不到（断网首次 / 画布对不上）如实提示，**不再退回老裁剪页**。
    if (genPlan?.config) {
      pushRoute("generator");
      return;
    }
    showToast(genPlanError || "壁纸方案还在加载，请稍后再点一次", "error");
  };

  // ================= 付费表盘：绑定 → 我的表盘 → 安装 =================

  /** 绑定成功后要去哪：默认「我的表盘」；从视频表盘 / 景深表盘 / 集市详情进来的话回原页面 */
  const afterBindRef = useRef<null | "video" | "market_detail" | "depth">(null);

  /** 进列表页（从绑定页过来时把栈顶改写成列表页，返回键直接回首页） */
  const goToList = () => {
    if (afterBindRef.current === "video") {
      afterBindRef.current = null;
      setVideoOpenId("");
      if (currentRoute() === "paid") {
        navStack.current = [...navStack.current.slice(0, -1), "video"];
        applyRoute("video");
      } else {
        pushRoute("video");
      }
      return;
    }
    if (afterBindRef.current === "depth") {
      afterBindRef.current = null;
      if (currentRoute() === "paid") {
        navStack.current = [...navStack.current.slice(0, -1), "depth"];
        applyRoute("depth");
      } else {
        pushRoute("depth");
      }
      return;
    }
    if (afterBindRef.current === "market_detail") {
      afterBindRef.current = null;
      const stack = navStack.current;
      if (currentRoute() === "paid") {
        // 栈里前一项已经是详情页：直接弹掉绑定页，返回键不会再经过详情页
        if (stack.length >= 2 && stack[stack.length - 2] === "market/item") {
          navStack.current = stack.slice(0, -1);
          applyRoute("market/item", "back");
          if (navDepth.current > 0) {
            navDepth.current -= 1;
            expectSelfPop("market/item");
            try {
              window.history.back();
            } catch {
              cancelSelfPop();
            }
          }
        } else {
          navStack.current = [...stack.slice(0, -1), "market/item"];
          try {
            window.history.replaceState({ panfang: true, route: "market/item" }, "", "#market/item");
          } catch {
            /* 无 history：只改页面状态 */
          }
          applyRoute("market/item");
        }
      } else {
        applyRoute("market/item");
      }
      // 回流后静默刷新已购列表与会员档位：买过的直接变「安装」，
      // 没匹配到就提示一句，别让用户以为「绑了却没生效」。
      void (async () => {
        const inv = invoke;
        if (!inv) return;
        try {
          const d = (await inv("paid_list")) as PaidListResponse | null;
          const products = d?.products ?? [];
          setPaidProducts(products);
          applyAfdianIdentity(d);
          if (marketDetail && !findOwnedPaidForMarketFace(marketDetail, products)) {
            showToast("已绑定，暂未在该账号下找到此表盘的购买记录", "info");
          }
        } catch {
          /* 静默：回流已经完成，列表稍后进「我的表盘」还会再拉一次 */
        }
      })();
      return;
    }
    if (currentRoute() === "paid") {
      navStack.current = [...navStack.current.slice(0, -1), "paid/dials"];
      applyRoute("paid/dials");
    } else {
      pushRoute("paid/dials");
    }
    void loadPaidList();
  };

  /** 绑定方式与店铺链接（绑定页主按钮 + 空态「去爱发电看看」用） */
  const loadPaidMode = async () => {
    const inv = invoke;
    if (!inv) return;
    try {
      const m = (await inv("paid_bind_mode")) as { mode?: string; shop_url?: string } | null;
      setPaidShopUrl(m?.shop_url ?? null);
      const mode = m?.mode === "oauth" || m?.mode === "dev" ? m.mode : "none";
      setPaidMode(mode);
    } catch {
      /* 拿不到就不显示空态跳转 */
    }
  };

  /** 首页主卡入口：已绑定 → 我的表盘；未绑定 → 绑定页 */
  const openPaidFlow = () => {
    const inv = invoke;
    if (!inv) {
      showToast("安装已购表盘：真机可用", "error");
      return;
    }
    setPaidError(null);
    void (async () => {
      // 跳转判据用**这次刚读到的值**：setPaidBound 是异步的，紧接着读 paidBoundRef
      // 拿到的是上一帧的旧值 —— 已绑定的用户会被送进「绑定爱发电」页（用户 2026-10-08 报的现象）。
      // 要求是：有爱发电登录态就直接进「我的表盘」，那张绑定页只在第一次绑定时出现。
      let bound = paidBoundRef.current;
      try {
        const st = (await inv("paid_status")) as {
          bound?: boolean;
          display?: string;
          afdian_user_id?: string;
          afdian_name?: string;
          mi_user_id?: string;
        } | null;
        bound = !!st?.bound;
        setPaidBound(bound);
        setPaidDisplay(st?.display ?? null);
        setPaidAfdianId(st?.afdian_user_id ?? "");
        setPaidAfdianName(st?.afdian_name ?? "");
        setMiUserId(st?.mi_user_id ?? "");
      } catch {
        /* 状态读不到：按当前界面态走，别把已绑定的人挡在门外 */
      }
      void loadPaidMode();
      if (bound) {
        pushRoute("paid/dials");
        void loadPaidList();
      } else {
        pushRoute("paid");
      }
    })();
  };
  /** 绑定态的最新值（openPaidFlow 里要读，避免闭包拿到旧 state） */
  const paidBoundRef = useRef(false);
  paidBoundRef.current = paidBound;

  /**
   * 首页「视频表盘制作」入口：未绑定爱发电先走绑定页，绑完直接进制作页。
   * 判据和「安装已购表盘」一致（现场读 paid_status，不看上一帧的 state）。
   */
  const openPhotoTemplatesFlow = () => {
    resetScroll("photo-templates");
    pushRoute("photo-templates");
  };

  const openDepthFlow = () => {
    pushRoute("depth");
  };

  const openVideoFlow = () => {
    if (deviceVendor() === "vivo") {
      showToast("视频表盘仅支持小米设备", "error");
      return;
    }
    const inv = invoke;
    if (!inv) {
      // 浏览器预览没有原生桥：直接进页面，方便对界面
      setVideoOpenId("");
      pushRoute("video");
      return;
    }
    setPaidError(null);
    // 未绑定也允许先进模板页浏览：现场读一次绑定态，页内再决定「绑定解锁」还是「去购买」
    void (async () => {
      try {
        const st = (await inv("paid_status")) as {
          bound?: boolean;
          display?: string;
          afdian_user_id?: string;
          afdian_name?: string;
          mi_user_id?: string;
        } | null;
        setPaidBound(!!st?.bound);
        setPaidDisplay(st?.display ?? null);
        setPaidAfdianId(st?.afdian_user_id ?? "");
        setPaidAfdianName(st?.afdian_name ?? "");
        setMiUserId(st?.mi_user_id ?? "");
      } catch {
        /* 状态读不到：按当前界面态走 */
      }
      setVideoOpenId("");
      pushRoute("video");
    })();
  };

  /** 停掉等待授权的轮询（离开绑定页 / 成功 / 超时都走这里） */
  const stopPaidOauthPoll = () => {
    paidOauthState.current = null;
    if (paidOauthTimer.current !== null) {
      window.clearInterval(paidOauthTimer.current);
      paidOauthTimer.current = null;
    }
    // 链接只在「正在等」时有意义：停轮询后它已经过期，别留在界面上误导
    setPaidOauthUrl(null);
    setPaidOauthCopied(false);
  };

  /**
   * 正式绑定：打开爱发电授权页 → 用户授权 → 服务端收回调 → 这里轮询取结果。
   * 用户整个过程中在本机浏览器里，App 只是等着，所以每 2 秒问一次。
   *
   * 唤起浏览器可能失败（部分机型丢 ACTION_VIEW、纯净模式拦截、没设默认浏览器），
   * 所以**不把「唤起成功」当成前提**：地址始终摆在页面上，用户可以自己复制去浏览器打开。
   */
  const handlePaidOauth = () => {
    const inv = invoke;
    if (!inv) return;
    setPaidBusy(true);
    setPaidError(null);
    void (async () => {
      try {
        const r = (await inv("paid_bind_oauth_start", {
          deviceName: connected.current.name || null
        })) as { state?: string; url?: string } | null;
        const st = r?.state ?? "";
        const url = r?.url ?? "";
        if (!st || !url) throw new Error("暂时无法发起爱发电授权，请稍后再试");
        const startedAt = Date.now();
        stopPaidOauthPoll();
        paidOauthState.current = st;
        setPaidOauthUrl(url);
        paidOauthTimer.current = window.setInterval(() => {
          void (async () => {
            const cur = paidOauthState.current;
            if (!cur) return;
            // 服务端会话 15 分钟有效：这里留 10 分钟给「复制链接 → 浏览器里登录」的慢路径
            if (Date.now() - startedAt > 10 * 60 * 1000) {
              stopPaidOauthPoll();
              // 用户可能已经授权完、只是最后一次轮询没赶上：落定前再问一次本机绑定态
              try {
                const s = (await inv("paid_status")) as {
                  bound?: boolean;
                  display?: string;
                  afdian_user_id?: string;
                  afdian_name?: string;
                } | null;
                if (s?.bound) {
                  setPaidBound(true);
                  paidBoundRef.current = true;
                  setPaidDisplay(s?.display ?? null);
                  setPaidAfdianId(s?.afdian_user_id ?? "");
                  setPaidAfdianName(s?.afdian_name ?? "");
                  setPaidBusy(false);
                  showToast("已绑定");
                  goToList();
                  return;
                }
              } catch {
                /* 读不到就按超时处理 */
              }
              setPaidBusy(false);
              setPaidError("授权超时，请重新点一次");
              return;
            }
            try {
              const p = (await inv("paid_bind_oauth_poll", { stateKey: cur })) as {
                status?: string;
                display?: string;
                afdian_user_id?: string;
                afdian_name?: string;
                message?: string;
              } | null;
              if (p?.status === "ok") {
                stopPaidOauthPoll();
                setPaidBound(true);
                paidBoundRef.current = true;
                setPaidDisplay(p?.display ?? null);
                setPaidAfdianId(p?.afdian_user_id ?? "");
                setPaidAfdianName(p?.afdian_name ?? "");
                setPaidBusy(false);
                showToast("已绑定");
                goToList();
              } else if (p?.status === "error") {
                stopPaidOauthPoll();
                setPaidBusy(false);
                setPaidError("授权没成功，请重试");
              }
            } catch {
              /* 网络抖动：下一次轮询再说，别打断用户 */
            }
          })();
        }, 2000);
        // 轮询起来之后再唤起浏览器：唤起失败不影响等待，用户还能手动打开链接
        try {
          await inv("open_external", { url });
          showToast("请在浏览器里完成授权", "info");
        } catch (err) {
          // 唤起失败不打断等待（用户还能复制链接），但要留痕：
          // 这类机型以后还会来，管理页「客户端诊断」里得看得见是哪一步断的
          diagReport("bind", "open_external", String(err));
        }
      } catch (err) {
        stopPaidOauthPoll();
        setPaidBusy(false);
        setPaidError(humanize(err, "bind"));
      }
    })();
  };

  /**
   * 等待授权时：点一下复制图标就把授权页地址放进剪贴板。
   * navigator.clipboard 在部分 WebView 上被拒（非安全上下文 / 没给用户手势），
   * 所以再走一遍 textarea + execCommand 的老路，两条都失败才让用户长按复制。
   */
  const copyPaidOauthUrl = async () => {
    const url = paidOauthUrl;
    if (!url) return;
    const legacyCopy = (): boolean => {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, url.length);
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      ok = legacyCopy();
    }
    if (ok) {
      setPaidOauthCopied(true);
      showToast("链接已复制，粘贴到浏览器打开");
      window.setTimeout(() => setPaidOauthCopied(false), 2000);
    } else {
      // 两条复制路径都没成（极少数 WebView）：别让用户以为已经复制好了
      showToast("复制没成功，请再点一次", "error");
    }
  };

  /**
   * 等待授权时：重新发起一次绑定。
   * 不做「再打开一次同一个链接」——第一次没唤起浏览器，再点同一个 Intent 注定还是失败，
   * 只会让用户以为还有救。重新发起会拿到新会话并再试一次唤起浏览器。
   */
  const restartPaidOauth = () => {
    handlePaidOauth();
  };

  /**
   * 等待授权时：用户说「我已经授权了」，就现在问一次结果。
   * 用当前 stateKey 查，**不重新发起、不作废旧会话**；查不到再读一次本机绑定态兜底。
   */
  const checkPaidAuthorization = () => {
    const inv = invoke;
    if (!inv || paidChecking) return;
    setPaidError(null);
    setPaidChecking(true);
    void (async () => {
      try {
        const stateKey = paidOauthState.current;
        if (stateKey) {
          const p = (await inv("paid_bind_oauth_poll", { stateKey })) as {
            status?: string;
            display?: string;
            afdian_user_id?: string;
            afdian_name?: string;
          } | null;
          if (p?.status === "ok") {
            stopPaidOauthPoll();
            setPaidBound(true);
            paidBoundRef.current = true;
            setPaidDisplay(p?.display ?? null);
            setPaidAfdianId(p?.afdian_user_id ?? "");
            setPaidAfdianName(p?.afdian_name ?? "");
            setPaidBusy(false);
            showToast("已绑定");
            goToList();
            return;
          }
          if (p?.status === "error") {
            setPaidError("授权没成功，请重试");
            return;
          }
        }
        // 会话可能刚过期：只要本机已有绑定态就直接放行
        const st = (await inv("paid_status")) as {
          bound?: boolean;
          display?: string;
          afdian_user_id?: string;
          afdian_name?: string;
        } | null;
        if (st?.bound) {
          stopPaidOauthPoll();
          setPaidBound(true);
          paidBoundRef.current = true;
          setPaidDisplay(st?.display ?? null);
          setPaidAfdianId(st?.afdian_user_id ?? "");
          setPaidAfdianName(st?.afdian_name ?? "");
          setPaidBusy(false);
          showToast("已绑定");
          goToList();
          return;
        }
        showToast("还没检测到授权，请在浏览器里完成后再试", "info");
      } catch (err) {
        showToast(humanize(err, "bind"), "error");
      } finally {
        setPaidChecking(false);
      }
    })();
  };

  /** 绑定方式读成 none 时：重新检测一次，不把用户卡在「暂不可用」 */
  const retryPaidMode = () => {
    setPaidError(null);
    void loadPaidMode();
    showToast("正在重新检测绑定方式", "info");
  };

  /** 绑定爱发电（联调模式：直接用已登录的小米账号，不跳浏览器） */
  const handlePaidBind = () => {
    const inv = invoke;
    if (!inv) return;
    setPaidBusy(true);
    setPaidError(null);
    void (async () => {
      try {
        const r = (await inv("paid_bind", {
          miUserId: "",
          deviceName: connected.current.name || null
        })) as { bound?: boolean; display?: string } | null;
        setPaidBound(!!r?.bound);
        paidBoundRef.current = !!r?.bound;
        setPaidDisplay(r?.display ?? null);
        showToast("已绑定");
        goToList();
      } catch (err) {
        setPaidError(humanize(err, "paid_list"));
      } finally {
        setPaidBusy(false);
      }
    })();
  };

  /** 绑定页主按钮：正式（oauth）走授权页，联调（dev）直接绑 */
  const handlePaidPrimary = () => {
    if (paidMode === "oauth") {
      handlePaidOauth();
      return;
    }
    if (paidMode === "dev") {
      handlePaidBind();
      return;
    }
    if (paidMode === null) {
      // 绑定方式还没读回来（网络慢 / 刚进页面就点了）：这里以前会落进联调分支，
      // 调已关闭的 /v1/bind/dev 拿到「该接口未启用」，买家只看到「操作失败，请重试」。
      // 补读一次，让用户再点；不自动发起授权，避免误触。
      setPaidError(null);
      void loadPaidMode();
      showToast("正在读取绑定方式，请稍候再点一次", "error");
      return;
    }
    // paidMode === "none"：服务端没有开通绑定
    showToast("当前暂未开放绑定，请稍后再试", "error");
  };

  /**
   * 进绑定页统一走这里：先把绑定方式读回来，否则按钮会停在「暂不可用」。
   * replace = 就地替换当前页 —— 从「账号」页点「重新绑定」时用，这样返回键直接回设置页
   *（否则会退回那张还显示着旧账号信息的页面）。
   */
  const goPaidBindPage = (replace = false) => {
    setPaidError(null);
    void loadPaidMode();
    if (replace && currentRoute() === "settings/account") {
      navStack.current = [...navStack.current.slice(0, -1), "paid"];
      applyRoute("paid");
      return;
    }
    pushRoute("paid");
  };

  /**
   * 退出爱发电绑定（设置 → 爱发电账号）：
   * - logout —— 只退出（回设置页，账号管理项会显示「未绑定」）；
   * - switch —— 换账号：退完直接去授权页，让用户用新的爱发电账号登录。
   */
  const doPaidUnbind = (mode: "logout" | "switch") => {
    setPaidAccountConfirm(null);
    const inv = invoke;
    void (async () => {
      if (inv) {
        try {
          await inv("paid_unbind");
        } catch (err) {
          showToast(humanize(err, "bind"), "error");
          return;
        }
      }
      // 本机界面态一并清掉：已购列表与绑定态都不再属于这个账号
      setPaidBound(false);
      paidBoundRef.current = false;
      setPaidDisplay(null);
      setPaidAfdianId("");
      setPaidAfdianName("");
      setPaidProducts([]);
      setMemberTier(null);
      setMemberTierName(null);
      setPaidLoaded(false);
      setPaidError(null);
      setPaidOauthUrl(null);
      if (mode === "switch") {
        goPaidBindPage(true);
        showToast("请用新的爱发电账号登录", "info");
        return;
      }
      // 在「账号」页退出时不必跳走：那张卡会当场变成「未绑定」
      if (currentRoute() !== "settings/account") goBackOr("main/settings");
    })();
  };

  // 离开绑定页就别再轮询了（成功/超时各自会停）；顺手清掉「绑完去视频表盘」的待办，
  // 否则用户退出绑定页后再从「安装已购表盘」绑定，会被错误地带去视频页。
  useEffect(() => {
    if (currentStep !== "paid_bind") {
      stopPaidOauthPoll();
      afterBindRef.current = null;
    }
  }, [currentStep]);

  /**
   * 已有爱发电登录态时**不进「绑定爱发电」页**（用户要求：这张页只在第一次绑定完成后出现，
   * 之后只要 App 里还登录着就直接进「我的表盘」；账号管理去设置里做）。
   * 兜住「上次退出时停在绑定页」的重启恢复这类边角入口。
   */
  useEffect(() => {
    if (currentStep !== "paid_bind" || !invoke) return;
    let alive = true;
    void (async () => {
      try {
        const st = (await invoke("paid_status")) as { bound?: boolean; display?: string } | null;
        if (!alive || !st?.bound) return;
        setPaidBound(true);
        paidBoundRef.current = true;
        setPaidDisplay(st?.display ?? null);
        showToast("已绑定");
        goToList();
      } catch {
        /* 读不到状态就照常显示绑定页（用户还能自己点一次绑定） */
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentStep]);

  /** 设置页要显示「爱发电账号」这一项：切到设置时同步一次绑定态（本机状态，秒回） */
  useEffect(() => {
    if (!invoke || currentStep !== "main" || activeTab !== "settings") return;
    void (async () => {
      try {
        const st = (await invoke("paid_status")) as { bound?: boolean; display?: string } | null;
        setPaidBound(!!st?.bound);
        paidBoundRef.current = !!st?.bound;
        setPaidDisplay(st?.display ?? null);
      } catch {
        /* 读不到就保持现有显示 */
      }
    })();
  }, [currentStep, activeTab]);

  /** 我的表盘：拉已购资源 + 判断本机设备屏幕 */
  const loadPaidList = async () => {
    const inv = invoke;
    if (!inv) return;
    setPaidError(null);
    setPaidLoaded(false);
    try {
      // 每次进列表都重认一次本机屏幕：型号表认不出来就是空，
      // 卡片按「暂不支持你的设备」展示，绝不拿上一台设备/别的型号去凑。
      try {
        const s = (await inv("paid_device_screen", {
          model: connected.current.model || "",
          // vivo 的型号表认不出时，后端会先按设备名认、再向手表要 device_info.model
          addr: connected.current.addr || null,
          device: connected.current.name || null
        })) as { screen?: [number, number] | null } | null;
        setPaidScreen(s?.screen ?? null);
      } catch {
        setPaidScreen(null);
      }
      const d = (await inv("paid_list")) as PaidListResponse | null;
      setPaidProducts(d?.products ?? []);
      applyAfdianIdentity(d);
      setPaidLoaded(true);
    } catch (err) {
      // 传输层偶发失败（DNS/连接/TLS 抖动）先静默重试一次：每次调用都新建连接，这类失败重试即好。
      // （2026-10-15 真机：绑定成功后的第一次 /v1/me 撞上瞬断，手动点重试即恢复——不该把这个甩给用户。）
      let lastErr: unknown = err;
      let msg = String(err);
      if (msg.includes("error sending request") || msg.includes("error decoding response body")) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        try {
          const d = (await inv("paid_list")) as PaidListResponse | null;
          setPaidProducts(d?.products ?? []);
          applyAfdianIdentity(d);
          setPaidLoaded(true);
          return;
        } catch (err2) {
          lastErr = err2;
          msg = String(err2);
        }
      }
      if (msg.includes("NOT_BOUND")) {
        setPaidBound(false);
        paidBoundRef.current = false;
        setPaidProducts([]);
        setPaidLoaded(true);
        return;
      }
      setPaidError(humanize(lastErr, "paid_list"));
      setPaidLoaded(true);
    }
  };

  /**
   * 后台刷一次已购列表（首页角标要它）：失败静默 —— 这里只是提前量，
   * 真正打开「我的表盘」时 loadPaidList 会把错误如实显示出来。
   */
  const refreshPaidProductsBg = async () => {
    const inv = invoke;
    if (!inv) return;
    try {
      const d = (await inv("paid_list")) as PaidListResponse | null;
      setPaidProducts(d?.products ?? []);
      applyAfdianIdentity(d);
    } catch {
      /* 静默 */
    }
  };

  /**
   * 详情页「刷新授权」：重新拉一次已购列表与会员档位。
   * 认到了就提示一句（界面会自动切成「安装」）；没认到也明说，别让用户反复点。
   */
  const refreshMarketOwned = async () => {
    const inv = invoke;
    if (!inv || marketOwnedRefreshing) return;
    setMarketOwnedRefreshing(true);
    try {
      const d = (await inv("paid_list")) as PaidListResponse | null;
      const products = d?.products ?? [];
      setPaidProducts(products);
      applyAfdianIdentity(d);
      if (marketDetail && findOwnedPaidForMarketFace(marketDetail, products)) {
        showToast("已识别到购买记录");
      } else {
        showToast("暂未在当前爱发电账号下找到此表盘的购买记录", "error");
      }
    } catch (err) {
      showToast(humanize(err, "paid_list"), "error");
    } finally {
      setMarketOwnedRefreshing(false);
    }
  };

  /** 读本机安装记录（本地文件，每次安装后都会变）—— 管理页标「可更新」靠它 */
  const refreshPaidInstalls = async () => {
    const inv = invoke;
    if (!inv) return;
    try {
      const r = (await inv("paid_installs_get")) as PaidInstallRecord[] | null;
      setPaidInstalls(Array.isArray(r) ? r : []);
    } catch {
      /* 静默：读不到就当作「都没装过」，宁可不标也不乱标 */
    }
  };

  /**
   * 接上 / 换设备后重新认一次本机屏幕。
   * `paidScreen` 是「我的表盘」匹配设备行的唯一依据：换设备后沿用它，就会拿上一台
   * 手表的屏幕去配包（也和 2026-11-12 的错发同一类）。认不出型号就留空 → 列表显示
   * 「暂不支持你的设备」，不再退而求其次。
   */
  useEffect(() => {
    const inv = invoke;
    if (!inv) return;
    if (!isDeviceConnected) {
      setPaidScreen(null);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const s = (await inv("paid_device_screen", {
          model: connected.current.model || "",
          addr: connected.current.addr || null,
          device: connected.current.name || null
        })) as { screen?: [number, number] | null } | null;
        if (alive) setPaidScreen(s?.screen ?? null);
      } catch {
        if (alive) setPaidScreen(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [invoke, isDeviceConnected, connectedId]);

  // ================= 集市（免费表盘） =================

  /**
   * 拉集市列表。过滤口径 = **当前设备**：优先已连接的那台，否则用设备列表里选中的那台。
   * 型号认不出时不带画布参数（服务端会返回全部，详情页仍会按已知屏幕拦不匹配的）。
   */
  const loadMarket = async (silent = false) => {
    const inv = invoke;
    if (!inv) {
      setMarketLoaded(true);
      return;
    }
    if (!silent) {
      setMarketLoading(true);
      setMarketError(null);
    }
    try {
      const model =
        (isDeviceConnected ? connected.current.model || selectedDevice.model : selectedDevice.model) ||
        "";
      let screen: [number, number] | null = null;
      try {
        const s = (await inv("paid_device_screen", {
          model,
          addr: connected.current.addr || null,
          device: connected.current.name || selectedDevice.name || null
        })) as {
          screen?: [number, number] | null;
        } | null;
        if (s?.screen) screen = s.screen;
      } catch {
        /* 认不出型号：不按画布过滤 */
      }
      setMarketScreen(screen);
      // 型号一起带上：9 Pro 与 10 Pro 同屏 336×480，服务端要靠型号才能把
      // 「屏蔽小米手环 9 Pro」的资源筛掉。名字兜底给只有名字没有型号的上报路径。
      const marketDeviceName = isDeviceConnected ? connected.current.name : null;
      const marketArgs: Record<string, string | number | null> = {
        model: model || null,
        device: marketDeviceName || null,
        // 同屏跨品牌各看各的（vivo 432 与红米 432×514 撞屏）
        vendor: deviceVendor(),
        // 会员档位：服务端据此把付费条目换成 ¥1 / ¥0（只影响显示）
        member: memberTier || null
      };
      if (screen) {
        marketArgs.w = screen[0];
        marketArgs.h = screen[1];
      }
      // 进集市 / 换设备都算一次「打开」：只有非静默加载允许换一批排序
      // （分类来回切换是静默刷新，顺序不能变，否则切回表盘像换了个列表）
      if (!silent) marketRotateRefresh();
      const d = (await inv("market_list", marketArgs)) as MarketList | null;
      const faces = Array.isArray(d?.faces) ? d.faces : [];
      setMarketNinePro(!!d?.ninePro);
      setMarketDeviceCode(d?.deviceCode ?? null);
      setMarketFaces(faces);
      // 换设备后原来筛的标签可能一个都没有了：留着会看到空白页，直接剔除
      setMarketTagsSelected(prev =>
        prev.filter(t => faces.some(f => (f.tags || []).includes(t)))
      );
      setMarketUpdateCount(faces.filter(f => f.has_update).length);
      // 详情页开着时，把它也换成最新那份（更新/已安装标记跟着走）；
      // 换成 9 Pro 后这条被屏蔽时列表里已经没有它，旧对象留着但按钮会置灰
      setMarketDetail(prev => (prev ? faces.find(f => f.id === prev.id) ?? prev : prev));
      setMarketBanners(Array.isArray(d?.banners) ? d.banners : []);
      setMarketLoaded(true);
    } catch (err) {
      console.error("[market_list]", err);
      if (!silent) setMarketError("加载失败，请检查网络后重试");
      setMarketLoaded(true);
    } finally {
      if (!silent) setMarketLoading(false);
    }
  };

  /** 后台静默问一次（启动时把「免费表盘有更新」的角标点亮，不打扰界面） */
  const refreshMarketUpdatesBg = () => loadMarket(true);

  /** 集市快应用：与表盘同一套设备画布/型号参数，额外带 restype=quickapp */
  const loadMarketApps = async (silent = false) => {
    const inv = invoke;
    if (!inv) {
      // 浏览器预览：直接用演示数据（画布与演示设备一致，详情页才能正常出安装按钮）
      setMarketScreen([212, 520]);
      setMarketApps(DEMO_MARKET_APPS);
      setMarketAppsLoaded(true);
      return;
    }
    if (!silent) {
      setMarketAppsLoading(true);
      setMarketAppsError(null);
    }
    try {
      const model =
        (isDeviceConnected ? connected.current.model || selectedDevice.model : selectedDevice.model) ||
        "";
      let screen: [number, number] | null = null;
      try {
        const s = (await inv("paid_device_screen", {
          model,
          addr: connected.current.addr || null,
          device: connected.current.name || selectedDevice.name || null
        })) as {
          screen?: [number, number] | null;
        } | null;
        if (s?.screen) screen = s.screen;
      } catch {
        /* 认不出型号：不按画布过滤 */
      }
      setMarketScreen(screen);
      const marketDeviceName = isDeviceConnected ? connected.current.name : null;
      const args: Record<string, string | number | null> = {
        model: model || null,
        device: marketDeviceName || null,
        vendor: deviceVendor(),
        member: memberTier || null,
        restype: "quickapp"
      };
      if (screen) {
        args.w = screen[0];
        args.h = screen[1];
      }
      const d = (await inv("market_list", args)) as MarketList | null;
      setMarketApps(Array.isArray(d?.faces) ? d.faces : []);
      setMarketAppsLoaded(true);
    } catch (err) {
      console.error("[market_list/quickapp]", err);
      if (!silent) setMarketAppsError("加载失败，请检查网络后重试");
      setMarketAppsLoaded(true);
    } finally {
      if (!silent) setMarketAppsLoading(false);
    }
  };

  /** 集市两个分类切换：先记住当前滚动位置，切完恢复到目标分类上次的位置 */
  const switchMarketMode = (mode: "watchface" | "quickapp") => {
    if (mode === marketMode) return;
    closeMarketFilters();
    const el = tabMarketScroll.ref.current;
    // 页面位置保持连续：切到另一个分类时停在原来的滚动高度（内容不足时由浏览器夹到底部）
    marketSwitchScrollRef.current = el ? el.scrollTop : 0;
    setMarketMode(mode);
  };

  /**
   * 分类切换后，在浏览器绘制之前把滚动位置放回切换前的高度。
   * 用 useLayoutEffect（不是 rAF）：新列表已经渲染、高度已确定，设置 scrollTop 的
   * 中间态不会被画出来 —— 之前用 rAF 会先闪一帧「回到顶部」再跳回去。
   */
  useLayoutEffect(() => {
    if (currentStep !== "main" || activeTab !== "market") return;
    const el = tabMarketScroll.ref.current;
    if (!el) return;
    const target = marketSwitchScrollRef.current;
    if (target > 0 && el.scrollTop !== target) el.scrollTop = target;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketMode]);

  /** 进集市、切设备（连接状态或选中设备变了）都刷新一次；会员档位到手后也要重算价格 */
  useEffect(() => {
    if (currentStep !== "main" || activeTab !== "market") return;
    // ★ 只有「切换分类」这一次用静默刷新：不显示「正在加载」、不清空旧列表，
    // 否则内容瞬间变矮 → 滚动位置被浏览器夹回顶部 → 看起来「抽搐一下闪回最顶上」。
    // 进集市 / 切设备 / 会员档位到手仍走原来的非静默加载（会换一批排序、显示加载态）。
    const modeChanged = marketModePrevRef.current !== marketMode;
    marketModePrevRef.current = marketMode;
    if (marketMode === "quickapp") {
      void loadMarketApps(modeChanged);
    } else {
      void loadMarket(modeChanged);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, activeTab, isDeviceConnected, selectedDevice.id, memberTier, marketMode]);

  /**
   * 已绑定用户进集市时，已购列表为空就静默补拉一次：
   * 卡片「已解锁」、会员价和详情页「安装」都靠它。
   * 每个「进集市」周期只试一次（失败不重试），离开集市再进来才允许重试。
   */
  const marketPaidBootstrapRef = useRef(false);
  useEffect(() => {
    if (activeTab !== "market") {
      marketPaidBootstrapRef.current = false;
      return;
    }
    if (!paidBound || paidProducts.length > 0) return;
    if (marketPaidBootstrapRef.current) return;
    marketPaidBootstrapRef.current = true;
    void refreshPaidProductsBg();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, paidBound, paidProducts.length]);

  /**
   * 进「我的表盘」时按**当前设备**重拉一次集市列表（卡片封面、点卡片看详情都复用集市数据）。
   *
   * 为什么不能只在列表为空时补一次：`market_list` 是按设备画布（w/h）过滤的，
   * 212 设备下拿到的列表里没有 432 的封面 —— 换设备后沿用旧列表，卡片左边就会
   * 一直显示上一台设备的预览图（2026-12-01 用户报的「切设备后预览图不刷新」）。
   * 这里用「设备标识」当钥匙：进页面时设备没变就不重复拉，一变就立刻换一批。
   */
  const paidMarketBootstrapRef = useRef<string | null>(null);
  const paidMarketKey = [
    isDeviceConnected ? "on" : "off",
    connectedId ?? "-",
    selectedDevice.id ?? "-",
    selectedDevice.brand ?? "-",
    connected.current.model ?? "-",
    connected.current.name ?? "-"
  ].join("|");
  useEffect(() => {
    if (currentStep !== "paid_dials") {
      paidMarketBootstrapRef.current = null;
      return;
    }
    if (marketLoading) return;
    if (paidMarketBootstrapRef.current === paidMarketKey) return;
    paidMarketBootstrapRef.current = paidMarketKey;
    void loadMarket(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, marketLoading, paidMarketKey]);

  /** 照片表盘页与「我的表盘」同一套设备钥匙：换设备立刻按新画布重拉集市 */
  const photoTemplatesBootstrapRef = useRef<string | null>(null);
  useEffect(() => {
    if (currentStep !== "photo_templates") {
      photoTemplatesBootstrapRef.current = null;
      return;
    }
    if (photoTemplatesBootstrapRef.current === paidMarketKey) return;
    photoTemplatesBootstrapRef.current = paidMarketKey;
    void loadMarket(marketFaces.length > 0);
    if (paidBound) void refreshPaidProductsBg();
    const addr = connected.current.addr;
    if (isDeviceConnected && addr && dials.length === 0) void refreshDials(addr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, paidMarketKey, paidBound, isDeviceConnected, dials.length]);

  /** 点表盘卡 → 详情页（详情对象在内存里；重启后回到集市列表） */
  const openMarketFace = (face: MarketFace) => {
    closeMarketFilters();
    // 表盘和快应用共用一页详情：不沿用上一个资源的滚动位置（否则长文案会互相串位置）
    resetScroll("market/item");
    setMarketDetail(face);
    pushRoute("market/item");
  };

  /** 点 Banner：配了链接就去浏览器，没配就去付费表盘页 */
  const openMarketBanner = (e: React.MouseEvent, banner: MarketBanner) => {
    if (banner.linkUrl) {
      openLink(e, banner.linkUrl);
      return;
    }
    openPaidFlow();
  };

  /**
   * 升起全站统一的安装浮层。
   * 不再跳转全屏安装页：正停在安装确认页时先退回它之前那一页，其余页面原地不动。
   */
  const openInstallSheet = () => {
    if (currentRoute() === "install-confirm") goBackOr("main/home");
    setInstallSheetPhase("installing");
  };

  /** 外部模块接进来的安装失败：沿用一句话人话规则，打点算在 install 上 */
  const friendlyInstallError = (err: unknown): string => humanize(err, "install");

  /**
   * 全局统一安装入口：视频/景深等外部模块把任务交给这里，
   * 进度由 Rust 侧的 wf-install-progress 事件驱动，界面统一用底部浮层。
   * 返回 true = 安装成功，false = 失败或已有安装在进行。
   */
  const runInstallTask = async (task: {
    name: string;
    kind?: "watchface" | "quickapp";
    run: () => Promise<void>;
    onSuccess?: () => void;
    errorMessage?: (err: unknown) => string;
  }): Promise<boolean> => {
    if (installBusyRef.current) return false;
    installBusyRef.current = true;
    customInstallTaskRef.current = task;
    setInstallSource("custom");
    installKindRef.current = task.kind ?? "watchface";
    setDialName(task.name);
    setInstallError(null);
    setInstallPartial(null);
    setInstalledGenPlan(null);
    setInstallStoppable(false);
    setInstallStopRequested(false);
    setInstallProgress(2);
    resetInstallEta();
    setProgressPhase("正在传输到手表…");
    openInstallSheet();
    deviceBusy.current = true;
    installBeat.current = Date.now();
    try {
      await task.run();
      setInstallProgress(100);
      setProgressPhase(
        task.kind === "quickapp" ? "已装到你的手环" : "已应用到你的手环"
      );
      setInstallSheetPhase("done");
      setIsDeviceConnected(true);
      heartbeatFailures.current = 0;
      task.onSuccess?.();
      return true;
    } catch (err) {
      setInstallError(task.errorMessage?.(err) ?? friendlyInstallError(err));
      setInstallSheetPhase("error");
      return false;
    } finally {
      installBusyRef.current = false;
      deviceBusy.current = false;
    }
  };

  /** 应急取消：让 withStallGuard 直接 reject，流程会落到失败态 */
  const cancelStalledInstall = () => installStallAbortRef.current?.();

  /** 失败浮层里的「重试」：按这次安装的来源重跑同一份任务 */
  const retryInstall = () => {
    if (installSource === "local") {
      const pending = localInstall.current;
      if (pending) {
        runLocalInstall({ ...pending, name: dialName });
        return;
      }
    } else if (installSource === "paid") {
      const paid = paidTarget.current;
      if (paid) {
        startPaidInstall(paid.product, paid.variant, paid.fileIds);
        return;
      }
    } else if (installSource === "market") {
      const market = marketTarget.current;
      if (market) {
        startMarketInstall(market.face);
        return;
      }
    } else if (installSource === "custom") {
      const task = customInstallTaskRef.current;
      if (task) {
        void runInstallTask(task);
        return;
      }
    }
    setInstallError(null);
    setInstallSheetPhase("idle");
  };

  /**
   * 安装失败后的主操作按原因分流，别让所有错误都只剩一个无意义的「重试」：
   * 断连→重新连接，空间满→去管理表盘，登录过期→去绑定爱发电，
   * 电量低/已下架/不适配/已取消→不摆重试；其余传输与网络错误才照常重试。
   */
  const installFailureUi: { retryLabel?: string; onRetry?: () => void } = (() => {
    if (installSheetPhase !== "error" || !installError) {
      return { retryLabel: "重试", onRetry: retryInstall };
    }
    const err = installError;
    const closeSheet = () => {
      setInstallError(null);
      setInstallSheetPhase("idle");
    };
    if (!isDeviceConnected || /连接已断开|重连|断连|Disconnected|未连接/.test(err)) {
      return {
        retryLabel: "重新连接",
        onRetry: () => {
          closeSheet();
          openDeviceDrawer();
        }
      };
    }
    if (err.includes("满") || err.includes("空间不足") || err.includes("存储")) {
      return {
        retryLabel: "去管理表盘",
        onRetry: () => {
          closeSheet();
          resetStackTo("main/manage");
        }
      };
    }
    if (err.includes("登录已过期") || err.includes("请先绑定") || err.includes("授权")) {
      return {
        retryLabel: "去绑定爱发电",
        onRetry: () => {
          closeSheet();
          afterBindRef.current = null;
          pushRoute("paid_bind");
        }
      };
    }
    if (
      err.includes("电量过低") ||
      err.includes("下架") ||
      err.includes("适配") ||
      err.includes("不支持") ||
      err.includes("已取消")
    ) {
      return { onRetry: undefined };
    }
    return { retryLabel: "重试", onRetry: retryInstall };
  })();

  /**
   * 装完自动收起浮层：没有「去做壁纸」下一步就 1.2 秒后收起（有部分安装则 1.8 秒）；
   * 期间 checkInstalledGenerator 异步查到壁纸方案会自动清掉定时器，停在浮层里等用户选择。
   */
  useEffect(() => {
    if (installSheetPhase !== "done") return;
    if (installedGenPlan) return;
    const timer = window.setTimeout(
      () => setInstallSheetPhase("idle"),
      installPartial ? 1800 : 1200
    );
    return () => window.clearTimeout(timer);
  }, [installSheetPhase, installedGenPlan, installPartial]);

  const installMarketPreview = (
    face: MarketFace,
    addr: string,
    packages: MarketPreviewPackage[]
  ) => {
    const inv = invoke;
    if (!inv || installBusyRef.current || !packages.length) return;
    const requireSameWatch = () => {
      if (!connectedStateRef.current || connected.current.addr !== addr) {
        throw new Error("请重新连接原来的手表");
      }
    };
    let completed = 0;
    previewResume.current = { face, addr, packages };
    void runInstallTask({
      name: `${face.name}（预览版）`,
      run: async () => {
        completed = 0;
        requireSameWatch();
        try {
          const existing = normalizeWfList(await withStallGuard(
            linkLostRace(inv("watchface_get_list", { addr }))
          ));
          const watchIds = new Set(existing.map(item => item.id));
          let lastId = "";
          for (const pkg of packages) {
            requireSameWatch();
            previewProgressLabel.current = packages.length > 1
              ? `第 ${completed + 1}/${packages.length} 个，`
              : "";
            setProgressPhase(`${previewProgressLabel.current}正在准备预览版…`);
            setInstallProgress(0);
            resetInstallEta();
            installBeat.current = Date.now();
            lastId = await withStallGuard(linkLostRace(inv("market_preview_install", {
              addr,
              variantId: face.variantId,
              package: pkg,
              deviceModel: connected.current.model || null,
              deviceName: connected.current.name || null,
              alreadyOnWatch: watchIds.has(pkg.watchfaceId)
            }))) as string;
            completed++;
          }
          requireSameWatch();
          setProgressPhase("正在应用预览版…");
          await linkLostRace(inv("watchface_set_current", { addr, watchfaceId: lastId }));
          await refreshDials(addr);
        } finally {
          previewProgressLabel.current = "";
        }
      },
      errorMessage: err => {
        const raw = String(err);
        let message = raw.includes("原来的手表") ? "请重新连接原来的手表" : friendlyInstallError(err);
        if (raw.includes("预览包已更新")) {
          message = "预览包已更新或下架，请刷新后再试";
          previewResume.current = null;
          void loadMarket(true);
        }
        return completed ? `已安装 ${completed}/${packages.length} 个。${message}` : message;
      },
      onSuccess: () => { previewResume.current = null; }
    });
  };

  const requestMarketPreview = (face: MarketFace) => {
    const addr = connected.current.addr;
    const packages = face.previewPackages;
    if (!packages?.length || installBusyRef.current) return;
    if (!isDeviceConnected || !addr) {
      showToast("请先连接设备", "info");
      openDeviceDrawer();
      return;
    }
    if (
      deviceVendor() !== "xiaomi" || !marketScreen ||
      face.screen[0] !== marketScreen[0] || face.screen[1] !== marketScreen[1] ||
      (face.block9Pro && marketNinePro) || marketBlockedForDevice(face)
    ) {
      showToast("预览版不适配当前设备", "error");
      return;
    }
    const pending = previewResume.current;
    if (pending?.addr === addr && pending.face.variantId === face.variantId &&
        pending.packages.every(pkg => packages.some(current => current.id === pkg.id))) {
      installMarketPreview(face, addr, pending.packages);
    } else if (packages.length === 1) {
      installMarketPreview(face, addr, packages);
    } else {
      setPreviewPicker({ face, addr });
    }
  };

  /** 集市安装：下载 → 内存解密 → 直装（安装通道按表盘 id 自动留档，之后可编辑） */
  const startMarketInstall = (face: MarketFace) => {
    const inv = invoke;
    if (!inv) return;
    // 付费表盘不进安装通道：它只能从爱发电买，按钮在详情页直接跳过去
    if (face.kind === "paid") {
      showToast("付费表盘请到爱发电购买", "error");
      return;
    }
    // 后台屏蔽了 9 Pro：列表里看不到它，这里兜住旧详情页/旧卡片
    if (face.block9Pro && marketNinePro) {
      showToast("这个表盘不支持小米手环 9 Pro", "error");
      return;
    }
    // 后台按型号屏蔽（目前是红米手表 5，与红米 6 同屏只能靠代号区分）
    if (marketBlockedForDevice(face)) {
      showToast(`这个表盘不支持${deviceCodeLabel(marketDeviceCode)}`, "error");
      return;
    }
    const addr = connected.current.addr;
    if (!isDeviceConnected || !addr) {
      // 顺手拉起设备托盘：别让用户为了找连接入口满页翻
      showToast("请先连接设备", "info");
      openDeviceDrawer();
      return;
    }
    // 认不出本机屏幕（新型号不在型号表里）：没有匹配依据就不装，
    // 否则只能盲发一个包过去，等手表用 OpNotSupport 拒绝（2026-11-12 事故）。
    if (!marketScreen) {
      showToast("暂不支持你的设备", "error");
      return;
    }
    if (face.screen[0] !== marketScreen[0] || face.screen[1] !== marketScreen[1]) {
      showToast("这个表盘不适配你的设备", "error");
      return;
    }
    if (installBusyRef.current) return;
    installBusyRef.current = true;
    const isApp = face.restype === "quickapp";
    marketTarget.current = { face, addr };
    customInstallTaskRef.current = null;
    setInstallSource("market");
    installKindRef.current = isApp ? "quickapp" : "watchface";
    setDialName(face.name);
    setInstallError(null);
    // 集市安装是单包，没有中断出口；上一次付费安装的「部分完成」提示不能带到成功浮层
    setInstallStoppable(false);
    setInstallStopRequested(false);
    setInstallPartial(null);
    setInstallProgress(2);
    resetInstallEta();
    setProgressPhase(isApp ? "正在下载快应用…" : "正在下载表盘…");
    // 不跳全屏安装页：原地升起底部浮层（确认页先退回去）
    openInstallSheet();
    deviceBusy.current = true;
    installBeat.current = Date.now();
    setInstalledGenPlan(null);
    void (async () => {
      try {
        const installedId = (await withStallGuard(
          linkLostRace(
            inv("market_install", {
              addr,
              variantId: face.variantId,
              productId: face.id,
              deviceName: connected.current.name || null,
              deviceModel: connected.current.model || null,
              faceName: face.name,
              restype: face.restype || "watchface"
            })
          )
        )) as string | null;
        setInstallProgress(100);
        setProgressPhase(isApp ? "安装完成" : "安装完成，正在激活...");
        if (!isApp && installedId) {
          try {
            await inv("watchface_set_current", { addr, watchfaceId: installedId });
          } catch {
            /* 忽略：用户也可以在管理页手动设为当前 */
          }
        }
        if (!isApp) await refreshDials(addr);
        // 本地安装记录已在 Rust 侧写好；界面先把这张卡的状态落下去，再后台拉一次校准
        const markInstalled = (f: MarketFace) =>
          f.id === face.id ? { ...f, installed: true, has_update: false } : f;
        if (isApp) {
          setMarketApps(prev => prev.map(markInstalled));
          void loadMarketApps(true);
        } else {
          setMarketFaces(prev => prev.map(markInstalled));
          if (face.has_update) setMarketUpdateCount(prev => Math.max(0, prev - 1));
          void loadMarket(true);
        }
        setMarketDetail(prev =>
          prev && prev.id === face.id ? { ...prev, installed: true, has_update: false } : prev
        );
        // 从照片表盘页发起的安装：成功浮层直接给「去做壁纸」，不依赖服务端是否配了方案
        const photoTarget = photoInstallTargetRef.current;
        if (photoTarget) {
          setInstalledGenPlan({ id: installedId || photoTarget });
          photoInstallTargetRef.current = null;
        }
        setInstallProgress(100);
        setProgressPhase(isApp ? "已装到你的手环" : "已应用到你的手环");
        setInstallSheetPhase("done");
        if (!isApp && installedId) void checkInstalledGenerator(installedId);
        setIsDeviceConnected(true);
        heartbeatFailures.current = 0;
      } catch (err) {
        photoInstallTargetRef.current = null;
        setInstallError(humanize(err, "install_market"));
        setInstallSheetPhase("error");
        noteLinkDeadIfStalled(err, addr);
      } finally {
        deviceBusy.current = false;
        installBusyRef.current = false;
      }
    })();
  };

  /** 集市快应用点「卸载」：先走确认弹窗，确认后才真的从设备删除 */
  const requestUninstallMarketApp = (app: MarketFace) => {
    setUninstallConfirmApp({
      packageName: (app.appPackage || "").trim(),
      name: app.name,
      version: app.appVersion || undefined,
      marketApp: app
    });
  };

  /** 卸载集市装过的快应用：按包名让手表删除，成功后把列表/详情里的「已安装」状态清掉 */
  const uninstallMarketApp = (app: MarketFace) => {
    const inv = invoke;
    if (!inv || uninstallingId) return;
    const addr = connected.current.addr;
    if (!isDeviceConnected || !addr) {
      showToast("请先连接设备", "error");
      return;
    }
    const pkg = (app.appPackage || "").trim();
    if (!pkg) {
      showToast("这个应用缺少包名，无法卸载", "error");
      return;
    }
    setUninstallingId(app.id);
    void (async () => {
      try {
        await inv("market_uninstall", {
          addr,
          variantId: app.variantId,
          packageName: pkg
        });
        showToast("已卸载");
        const clear = (f: MarketFace) =>
          f.id === app.id ? { ...f, installed: false, has_update: false } : f;
        setMarketApps(prev => prev.map(clear));
        setMarketFaces(prev => prev.map(clear));
        setMarketDetail(prev =>
          prev && prev.id === app.id ? { ...prev, installed: false, has_update: false } : prev
        );
      } catch (err) {
        console.error("[market_uninstall]", err);
        showToast("卸载失败，请确认设备已连接后重试", "error");
      } finally {
        setUninstallingId(null);
      }
    })();
  };

  /**
   * 「设备上的表盘」里属于**有新版本的已购资源**的那些：表盘 id → 该资源与设备行。
   * 数据来源 = 本机安装记录（表盘 id）+ 已购列表的**逐包** has_update。
   * 只标真正变化的那个表盘（以前是整行可更新 → 一条链接的两个包都会被标）。
   */
  const paidUpdateDials = (() => {
    const map = new Map<string, { product: PaidProduct; variant: PaidVariant }>();
    for (const p of paidProducts) {
      for (const v of p.variants) {
        if (!v.has_update) continue;
        // 需要更新的包的表盘 id；老服务端没有逐包信息时只能整行标
        const needIds = new Set(
          (v.packages ?? [])
            .filter(pkg => pkg.needs_update)
            .map(pkg => (pkg.watchface_id ?? "").trim())
            .filter(Boolean)
        );
        const precise = needIds.size > 0;
        for (const r of paidInstalls) {
          if (r.product_id !== p.product_id || r.variant_id !== v.variant_id) continue;
          for (const id of r.dials) {
            if (!precise || needIds.has(id)) map.set(id, { product: p, variant: v });
          }
        }
      }
    }
    return map;
  })();

  /**
   * 「设备上的表盘」里属于**有新版本的免费集市表盘**的那些：表盘 id → 集市条目。
   * 数据来源 = 集市列表的 has_update + 包内 watchface_id；点「可更新」直接走集市安装。
   */
  const marketUpdateDials = (() => {
    const map = new Map<string, MarketFace>();
    for (const f of marketFaces) {
      if (!f.has_update) continue;
      const wid = (f.watchfaceId ?? "").trim();
      if (wid) map.set(wid, f);
    }
    return map;
  })();

  /**
   * 当前设备品牌。同屏跨品牌（vivo 432×514 与红米 5/6）必须靠它选设备行，
   * 只看屏幕会把 .bin 发给 vivo、把 .rpk 发给小米。
   * 已连接时以连接地址对应的设备为准，避免 selectedDevice 还是默认小米设备时误判。
   */
  const deviceVendor = (): "xiaomi" | "vivo" => {
    const addr = connected.current.addr;
    if (isDeviceConnected && addr) {
      const dev = mockDevicesList.find((d) => d.id === addr);
      if (dev?.brand === "vivo") return "vivo";
      if (dev?.brand === "xiaomi") return "xiaomi";
      if (readVivoDevices().some((v) => v.id === addr)) return "vivo";
      if (selectedDevice.id === addr && selectedDevice.brand === "vivo") return "vivo";
    }
    return selectedDevice.brand === "vivo" ? "vivo" : "xiaomi";
  };

  /** 本机记着的 vivo 设备：账号页「VIVO 设备」卡与各处文案按品牌分流用 */
  const vivoDeviceList = mockDevicesList.filter(d => d.brand === "vivo");

  // 「连不上帮助页」打开时才查询官方健康 App 状态；离开页面后停止监听，回到前台自动刷新
  const connectHelpFitness = useFitnessAppStatus({
    vendor: deviceVendor(),
    enabled: currentStep === "connect_help",
  });

  // 视频页只在小米设备上展示；连接/切到 vivo 时如果还停在视频页，直接退回首页
  useEffect(() => {
    if (currentStep === "video_watchface" && deviceVendor() === "vivo") {
      showToast("视频表盘仅支持小米设备", "error");
      goBackOr("main/home");
    }
  }, [currentStep, isDeviceConnected, selectedDevice.id, selectedDevice.brand, mockDevicesList]);

  /** 这个设备行是不是当前品牌的（服务端没给 vendor 时按包体扩展名兜底） */
  const variantMatchesVendor = (v: PaidVariant, vendor: "xiaomi" | "vivo"): boolean => {
    if (v.vendor === "vivo" || v.vendor === "xiaomi") return v.vendor === vendor;
    const first = (v.packages?.[0]?.file_name || "").toLowerCase();
    if (first.endsWith(".rpk")) return vendor === "vivo";
    if (first.endsWith(".bin") || first.endsWith(".mwz")) return vendor === "xiaomi";
    return true; // 老数据/认不出格式：保持旧行为
  };

  /**
   * 这个资源里能装哪个设备行（按本机屏幕 + 品牌匹配）。
   * 认不出屏幕（新型号不在型号表里）时**绝不猜**：宁可显示「暂不支持你的设备」，
   * 也不能取第一行 —— 那会把别的型号的包发给用户（2026-11-12 红米手表6 活力版
   * q65acn 被发成手环 10/11，装一次失败一次）。
   */
  const matchPaidVariant = (p: PaidProduct): { variant: PaidVariant | null; screenKnown: boolean } => {
    if (!paidScreen) return { variant: null, screenKnown: false };
    const vendor = deviceVendor();
    const hit = p.variants.find(
      v =>
        v.screen?.[0] === paidScreen[0] &&
        v.screen?.[1] === paidScreen[1] &&
        variantMatchesVendor(v, vendor)
    );
    return { variant: hit ?? null, screenKnown: true };
  };

  /**
   * 已购资源对应的集市条目：卡片封面与「点卡片看详情」都复用集市数据。
   * 优先按 paidProductId 匹配；服务端没给 id 时按同名兜底。
   * 同一个资源有多条（多屏/多品牌）时，先挑和当前设备行（或本机屏幕）一致的那条。
   * 屏幕已知却挑不到同屏条目时**不退回第一条**：那多半是列表还是上一台设备拉的那批，
   * 显示出来就是错型号的预览图；宁可退回手表占位图标，等列表刷新到位再出图。
   */
  const findMarketFaceForPaid = (
    p: PaidProduct,
    variant?: PaidVariant | null
  ): MarketFace | undefined => {
    let screen: [number, number] | null = paidScreen;
    const vs = variant?.screen;
    if (vs && vs[0] && vs[1]) screen = [vs[0], vs[1]];
    const pick = (list: MarketFace[]) => {
      if (screen) {
        const hit = list.find(
          f => f.screen[0] === screen[0] && f.screen[1] === screen[1]
        );
        if (hit) return hit;
        // 屏幕已知却没有同屏条目：列表多半还是上一台设备的（换设备瞬间），
        // 返回 undefined 让卡片先退回占位图标，不拿别的型号的封面顶上。
        return undefined;
      }
      return list[0];
    };
    const byId = marketFaces.filter(
      f => !!f.paidProductId && f.paidProductId === p.product_id
    );
    if (byId.length > 0) return pick(byId);
    // 老服务端可能没带 paidProductId：按同名兜底（只认付费条目，别误伤免费表盘）
    const name = p.name.trim();
    if (!name) return undefined;
    const byName = marketFaces.filter(f => f.kind !== "free" && f.name.trim() === name);
    return byName.length > 0 ? pick(byName) : undefined;
  };

  /**
   * 点安装/更新：先读该版本的包体列表。
   * 更新时按逐包指纹只默认勾选真正变化的包（单包变化直接装、不弹框）；
   * 全新安装仍是多包体弹「选择要安装的表盘」（默认全选）。
   */
  const runPaidInstall = (product: PaidProduct, variant: PaidVariant) => {
    const inv = invoke;
    if (!inv) return;
    const addr = connected.current.addr;
    if (!isDeviceConnected || !addr) {
      showToast("请先连接设备", "info");
      openDeviceDrawer();
      return;
    }
    // 型号防呆（防御性兜底）：设备行屏幕 ≠ 本机屏幕就拦下
    // （列表页本来就按本机屏幕过滤，这里是防止误点了别的型号的行）
    // 认不出本机屏幕（新型号不在型号表里）同样拦下：没有匹配依据就不装。
    const vs = variant.screen;
    if (!paidScreen) {
      showToast("暂不支持你的设备", "error");
      return;
    }
    if (vs?.[0] && vs[1] && (vs[0] !== paidScreen[0] || vs[1] !== paidScreen[1])) {
      showToast("该表盘不适配你的设备，请选择正确型号的表盘后再试。", "error");
      return;
    }
    if (!variantMatchesVendor(variant, deviceVendor())) {
      showToast("该表盘不适配你的设备品牌，请选择对应设备的表盘。", "error");
      return;
    }
    if (installBusyRef.current) return;
    installBusyRef.current = true;
    setInstallPreparing(product.product_id);
    void (async () => {
      try {
        const info = (await inv("paid_latest_file", {
          productId: product.product_id,
          variantId: variant.variant_id
        })) as { files?: PaidFile[] } | null;
        const files = (info?.files ?? []).filter((f): f is PaidFile => !!f && !!f.file_id);
        if (files.length === 0) throw new Error("该设备暂无可用款式");

        const updateIds = new Set(variant.update_file_ids ?? []);
        const updateMode = !!variant.has_update && updateIds.size > 0;
        if (!updateMode) {
          if (files.length === 1) {
            startPaidInstall(product, variant, null);
            return;
          }
          // 全新安装：多包体弹勾选列表（默认全选）
          setInstallPicker({
            product,
            variant,
            files,
            picked: files.map(() => true),
            updateMode: false,
            status: files.map(() => "normal")
          });
          return;
        }

        // 更新：只勾真正变化的包；没变的默认不勾（仍可手动勾选重装）
        const picked = files.map(f => updateIds.has(f.file_id));
        const needCount = picked.filter(Boolean).length;
        if (needCount === 0) {
          // 列表里的 file_id 与最新清单对不上（刚刷新过）→ 让后台重新核对
          installBusyRef.current = false;
          showToast("已是最新版本");
          void refreshPaidProductsBg();
          return;
        }
        // 只更新一个包：直接装，不弹选择框（不碰没变的那个包）
        if (needCount === 1) {
          const only = files.find((_, i) => picked[i]);
          if (only) {
            startPaidInstall(product, variant, [only.file_id]);
            return;
          }
        }
        const pkgByFile = new Map((variant.packages ?? []).map(p => [p.file_id, p]));
        setInstallPicker({
          product,
          variant,
          files,
          picked,
          updateMode: true,
          status: files.map(f => {
            const p = pkgByFile.get(f.file_id);
            if (!p) return "normal";
            if (p.new) return "new";
            return p.needs_update ? "update" : "latest";
          })
        });
      } catch (err) {
        installBusyRef.current = false;
        showToast(humanize(err, "install_paid"), "error");
      } finally {
        setInstallPreparing(null);
      }
    })();
  };

  /** 勾选浮层：点一行切换勾选；「全选」在更新模式下只全选可更新的包（没变的不动） */
  const toggleInstallPick = (idx: number) =>
    setInstallPicker(p => (p ? { ...p, picked: p.picked.map((on, i) => (i === idx ? !on : on)) } : p));
  const toggleInstallPickAll = () =>
    setInstallPicker(p => {
      if (!p) return p;
      const selectable = p.files.map((_, i) => !p.updateMode || p.status[i] !== "latest");
      const allOn = p.files.every((_, i) => !selectable[i] || p.picked[i]);
      return { ...p, picked: p.picked.map((on, i) => (selectable[i] ? !allOn : on)) };
    });
  const cancelInstallPicker = () => {
    setInstallPicker(null);
    installBusyRef.current = false;
  };
  const confirmInstallPicker = () => {
    const p = installPicker;
    if (!p) return;
    const ids = p.files.filter((_, i) => p.picked[i]).map(f => f.file_id);
    if (ids.length === 0) return; // 按钮置灰兜底：一个都不选不给装
    setInstallPicker(null);
    startPaidInstall(p.product, p.variant, ids);
  };

  /** 安装：下载 → 解密（内存）→ 传输 → 自动设为当前表盘（fileIds=null = 整组装；重试沿用上次勾的包体） */
  const startPaidInstall = (product: PaidProduct, variant: PaidVariant, fileIds: string[] | null) => {
    const inv = invoke;
    if (!inv) return;
    const addr = connected.current.addr;
    if (!isDeviceConnected || !addr) {
      installBusyRef.current = false;
      showToast("请先连接设备", "error");
      return;
    }
    installBusyRef.current = true;
    paidTarget.current = { product, variant, fileIds };
    customInstallTaskRef.current = null;
    setInstallSource("paid");
    installKindRef.current = "watchface";
    setDialName(product.name);
    setInstallError(null);
    // 一次装多个包才给中断出口（单包没得中断）；重试时状态一起复位
    setInstallStoppable(!!fileIds && fileIds.length > 1);
    setInstallStopRequested(false);
    setInstallPartial(null);
    setInstallProgress(2);
    resetInstallEta();
    setProgressPhase("正在验证授权…");
    // 不跳全屏安装页：原地升起底部浮层（确认页先退回去）
    openInstallSheet();
    deviceBusy.current = true;
    installBeat.current = Date.now();
    setInstalledGenPlan(null);
    void (async () => {
      try {
        const r = (await withStallGuard(
          linkLostRace(
            inv("paid_install", {
              addr,
              productId: product.product_id,
              variantId: variant.variant_id,
              deviceName: connected.current.name || null,
              fileIds
            })
          )
        )) as {
          lastId?: string | null;
          installed?: number;
          total?: number;
          doneIds?: string[];
          cancelled?: boolean;
        } | null;
        const installedId = r?.lastId ?? null;
        // 用户选了「装完当前就停」：成功浮层要如实说装了几个（不能假装全装完）
        setInstallPartial(
          r?.cancelled ? { installed: r.installed ?? 0, total: r.total ?? fileIds?.length ?? 0 } : null
        );
        setInstallProgress(100);
        setProgressPhase("安装完成，正在激活...");
        // 装完自动设为当前表盘（失败不打断：表盘已经装上了）
        if (installedId) {
          try {
            await inv("watchface_set_current", { addr, watchfaceId: installedId });
          } catch {
            /* 忽略：用户也可以在管理页手动设为当前 */
          }
        }
        await refreshDials(addr);
        // 装完后：只有把「需要更新/新增」的包都装了才清掉可更新标记；
        // 用户手动取消或中途停止时保留角标，后台再按逐包指纹核对一次
        const doneIds = r?.doneIds ?? fileIds ?? [];
        const stillPending = (variant.update_file_ids ?? []).filter(id => !doneIds.includes(id));
        setPaidProducts(prev => prev.map(pp => pp.product_id !== product.product_id ? pp : {
          ...pp,
          variants: pp.variants.map(vv => vv.variant_id !== variant.variant_id ? vv : {
            ...vv,
            installed: true,
            installed_version: variant.latest_version ?? vv.installed_version ?? null,
            has_update: stillPending.length > 0
          })
        }));
        void refreshPaidProductsBg();
        void refreshPaidInstalls();
        // 从照片表盘页发起的安装：即使没有服务端相框方案，也直接给「去做壁纸」
        const photoTarget = photoInstallTargetRef.current;
        setInstalledGenPlan(photoTarget ? { id: installedId || photoTarget } : null);
        if (photoTarget) photoInstallTargetRef.current = null;
        setInstallProgress(100);
        setProgressPhase("已应用到你的手环");
        setInstallSheetPhase("done");
        // 照片表盘的快捷入口：这个表盘要是有壁纸方案，成功浮层多一个「去做壁纸」
        if (installedId) void checkInstalledGenerator(installedId);
        setIsDeviceConnected(true);
        heartbeatFailures.current = 0;
      } catch (err) {
        photoInstallTargetRef.current = null;
        setInstallError(humanize(err, "install_paid"));
        setInstallSheetPhase("error");
        noteLinkDeadIfStalled(err, addr);
      } finally {
        deviceBusy.current = false;
        installBusyRef.current = false;
        setInstallStoppable(false);
      }
    })();
  };

  /**
   * 「装完当前就停」：只打标记，Rust 在**包与包之间**检查 ——
   * 正在下载/传输的那个包会完整装完，未开始的一个都不装。
   */
  const requestStopPaidInstall = () => {
    if (!invoke || installStopRequested) return;
    setInstallStopRequested(true);
    // 按钮与说明文字会立刻改成「已收到」，不再弹 toast（会和底部按钮叠在一起）
    void invoke("paid_install_stop_after_current").catch(() => {
      setInstallStopRequested(false);
      showToast("没能发送停止指令，请稍后再试", "error");
    });
  };

  /**
   * 本地 .bin / .mwz / .rpk 安装：进度与结果统一交给全局底部 <InstallSheet />，
   * 不再跳转全屏安装页。失败留在浮层里给行内错误 + 「重试」（用同一份字节重试）。
   */
  const runLocalInstall = (payload: {
    addr: string;
    b64?: string;
    projectId?: string;
    ext: string;
    name: string;
    /** 文件类型（watchface / quickapp / unknown）：决定进度文案，也区分 vivo 表盘与小米快应用 */
    kind?: string;
    /** 用户在确认页选的「复写表盘 ID」（不传 = 保持文件原 ID） */
    rewriteId?: string;
  }) => {
    const inv = invoke;
    if (!inv) return;
    if (installBusyRef.current) return;
    installBusyRef.current = true;
    localInstall.current = {
      addr: payload.addr,
      b64: payload.b64,
      projectId: payload.projectId,
      ext: payload.ext,
      rewriteId: payload.rewriteId
    };
    customInstallTaskRef.current = null;
    setInstallSource("local");
    // 注意：vivo 表盘也是 .rpk，不能只看扩展名（会被当成快应用）
    const isQuickApp = payload.kind ? payload.kind === "quickapp" : payload.ext === "rpk";
    installKindRef.current = isQuickApp ? "quickapp" : "watchface";
    setDialName(payload.name);
    setInstallError(null);
    // 本地安装是单文件，没有中断出口；上一次付费安装的「部分完成」提示不能带到成功浮层
    setInstallStoppable(false);
    setInstallStopRequested(false);
    setInstallPartial(null);
    setInstallProgress(6);
    resetInstallEta();
    setProgressPhase(isQuickApp ? "正在校验快应用文件..." : "正在校验表盘文件...");
    // 不跳全屏安装页：原地升起底部浮层（确认页先退回去）
    openInstallSheet();
    deviceBusy.current = true; // 传输期间不探连接状态（忙 ≠ 掉线）
    installBeat.current = Date.now();
    setInstalledGenPlan(null);
    // 顺手记下这个文件的表盘 id（防呆那步已经解析过，不额外解析一遍）
    let seenWfId = "";
    void (async () => {
      try {
        // 型号防呆：文件画布 ≠ 本机屏幕 → 直接阻断
        // （例：小米手环10 Pro（336×480）不能装手环10（212×520）或红米手表5（432×514）的表盘）
        // 只识别 .bin；.mwz/.rpk 是容器格式，这里不解析（交给安装流程）。
        if (payload.ext === "bin" && payload.b64) {
          try {
            const info = (await inv("bin_inspect_info", { dataB64: payload.b64 })) as {
              canvas?: [number, number] | null;
              watchfaceId?: string | null;
            } | null;
            // 复写了 ID 时，装上去的是新 ID（成功浮层「去做壁纸」要按它查方案）
            seenWfId = payload.rewriteId || info?.watchfaceId || "";
            let dev: [number, number] | null = paidScreen;
            if (!dev) {
              const s = (await inv("paid_device_screen", {
                model: connected.current.model || ""
              })) as { screen?: [number, number] | null } | null;
              dev = s?.screen ?? null;
            }
            const c = info?.canvas ?? null;
            if (c && dev && (c[0] !== dev[0] || c[1] !== dev[1])) {
              // 屏幕上一句话，尺寸细节只进 console（铁律：报错只给操作指引）
              console.error(
                `[model] 画布 ${c[0]}×${c[1]} ≠ 设备「${connected.current.name || "手环"}」${dev[0]}×${dev[1]}`
              );
              setInstallError("该表盘不适配你的设备，请选择正确型号的表盘后再试。");
              setInstallSheetPhase("error");
              deviceBusy.current = false;
              return;
            }
          } catch {
            /* 画布认不出来就不拦，交给安装流程报错 */
          }
        }
        const msg = (await withStallGuard(
          linkLostRace(
            payload.projectId && !payload.b64
              ? inv("video_project_install", {
                  addr: payload.addr,
                  projectId: payload.projectId
                })
              : inv("device_install_payload", {
                  addr: payload.addr,
                  dataB64: payload.b64 ?? "",
                  ext: payload.ext,
                  rewriteWatchfaceId: payload.rewriteId ?? null
                })
          )
        )) as string | null;
        setInstallProgress(100);
        setProgressPhase(isQuickApp ? "已装到你的手环" : "已应用到你的手环");
        // 装完刷新表盘列表（首页/管理页跟着更新；新装的表盘也会有留档 → 可编辑）
        await refreshDials(payload.addr);
        setInstallSheetPhase("done");
        // 装完的快捷入口：这个表盘要是有壁纸方案，成功浮层就给「去做壁纸」
        // （只多一次请求；没有方案/取不到就什么都不显示，绝不打扰）
        if (seenWfId) void checkInstalledGenerator(seenWfId);
        setIsDeviceConnected(true);
        heartbeatFailures.current = 0;
        if (msg) showToast(msg);
      } catch (err) {
        setInstallError(humanize(err, "install_local"));
        setInstallSheetPhase("error");
        noteLinkDeadIfStalled(err, payload.addr);
      } finally {
        deviceBusy.current = false;
        installBusyRef.current = false;
      }
    })();
  };

  /**
   * 首页「本地资源安装」：选 .bin / .mwz / .rpk → device_install_payload（字节直传，安卓通用）。
   * 真机走上面的安装浮层；浏览器演示没有真实链路，保持原来的提示文案。
   */
  const handleLocalInstall = () => {
    const inv = invoke;
    if (!inv) {
      showToast("浏览器预览里没有文件选择器", "error");
      return;
    }
    const addr = connected.current.addr;
    // 未连接（用心跳维持的真实状态判断，不认残留的旧地址）→ 直接浮窗提示，不进安装流程
    if (!isDeviceConnected || !addr) {
      showToast("请先连接设备", "error");
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".bin,.mwz,.rpk,application/octet-stream";
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("cancel", () => input.remove());
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      void (async () => {
        try {
          if (file.size > 64 * 1024 * 1024) {
            showToast("本地安装文件不能超过 64 MB", "error");
            return;
          }
          const u8 = new Uint8Array(await file.arrayBuffer());
          const ext = (file.name.split(".").pop() || "").toLowerCase();
          // 安装浮层标题用文件名（去掉扩展名），与集市显示表盘名同一个位置
          const name =
            (file.name || "").replace(/\.[^.]+$/, "") ||
            (ext === "rpk" ? "本地快应用" : "本地表盘");
          const b64 = bytesToB64(u8);
          // 先看文件本身（类型 / 表盘 ID / 大小）→ 进确认页；确认后才真正开始安装
          const probe = (await inv("local_payload_probe", {
            dataB64: b64,
            ext
          })) as LocalPayloadProbe | null;
          setPendingLocal({
            addr,
            b64,
            ext,
            name,
            size: probe?.size ?? u8.length,
            kind: probe?.kind ?? "unknown",
            originalId: probe?.watchfaceId ? String(probe.watchfaceId) : null,
            appName: probe?.appName ?? null,
            appPackage: probe?.appPackage ?? null,
            appVersion: probe?.appVersion ?? null
          });
          setRewriteIdOn(false);
          setRewriteId(randomWatchfaceId());
          setDeviceIdList(null);
          setDeviceIdFailed(false);
          pushRoute("install-confirm");
          // 后台拉一次手环上的表盘 ID：确认页提前标出「这个 ID 已经有了」
          void (async () => {
            try {
              const list = normalizeWfList(await inv("watchface_get_list", { addr }));
              setDeviceIdList(list.map(x => x.id));
            } catch {
              setDeviceIdFailed(true);
              /* 取不到就不提前标；安装时 Rust 还会再查一遍 */
            }
          })();
        } catch (err) {
          showToast(humanize(err, "pick_file"), "error");
        }
      })();
    });
    input.click();
  };

  /** 复写 ID 的候选：随机一个、避开手环上已有的 ID 与文件自己的 ID */
  const nextFreeRandomId = (): string => {
    const used = new Set<string>(deviceIdList || []);
    if (pendingLocal?.originalId) used.add(pendingLocal.originalId);
    for (let i = 0; i < 30; i++) {
      const id = randomWatchfaceId();
      if (!used.has(id)) return id;
    }
    return randomWatchfaceId();
  };

  /** 确认页「开始安装」：校验复写 ID → 进安装流程 */
  const confirmLocalInstall = () => {
    const p = pendingLocal;
    if (!p) return;
    let rewrite: string | undefined;
    if (p.kind === "watchface" && rewriteIdOn && selectedDevice.brand !== "vivo") {
      const id = rewriteId.trim();
      if (!isValidWatchfaceId(id)) {
        showToast("表盘 ID 需要 9 或 12 位字母数字", "error");
        return;
      }
      if (deviceIdList?.includes(id)) {
        showToast("这个 ID 手环上已经有了，请换一个", "error");
        return;
      }
      rewrite = id;
    }
    setPendingLocal(null);
    runLocalInstall({
      addr: p.addr,
      b64: p.b64,
      ext: p.ext,
      name: p.name,
      kind: p.kind,
      rewriteId: rewrite
    });
  };

  // 离开确认页（取消 / 已开始安装）就把待装字节释放掉（可能是几十 MB）
  useEffect(() => {
    if (currentStep !== "install_confirm") setPendingLocal(null);
  }, [currentStep]);

  // ---------------------- 壁纸生成器：取方案 / 画布预览 / 生成进列表 ----------------------

  /**
   * 取这个表盘的壁纸方案。**照片表盘一律走生成器**：
   * - 服务端有方案 → 用它（模板/相框都由方案决定）；
   * - 服务端说没有（`code: "none"`）→ 本地长一份通用方案（一张照片、不套模板）；
   * - 取不到（断网首次 / 画布对不上）→ 记错误，入口处如实提示，不拿错方案硬套。
   */
  const loadGenPlan = async (
    watchfaceId: string,
    canvasW: number,
    canvasH: number,
    screen: { width: number; height: number; radius?: number } | null | undefined
  ) => {
    const inv = invoke;
    if (!inv) return;
    const apply = (p: GenPlan) => {
      const cfg = p.config!;
      setGenPlan(p);
      // 界面初始值 = 方案里的默认值（几张照片各一份）
      setGenParams(cfg.photos.map(ph => defaultGenParams(ph)));
      setGenLayers(cfg.photos.map(() => ({ prev: "", full: "" })));
      setGenColor(cfg.frame?.colors?.[0]?.i ?? null);
      {
        const frameIdx = cfg.photos.findIndex(ph => ph.base === "frame");
        setGenActive(frameIdx >= 0 ? frameIdx : 0);
      }
      genImgs.current = new Map();
      genFrame.current = { key: "", img: null };
      genLastFill.current = {};
      // 重进这一页不能继承上一次没走完的手势（否则重画一直套着旧位移）
      genLiveDrag.current = null;
      genDrag.current.active = false;
    };
    try {
      const p = watchfaceId
        ? ((await inv("watchface_generator_plan", {
            watchfaceId,
            canvasW,
            canvasH
          })) as GenPlan | null)
        : null;
      if (p?.enabled && p.config) {
        setGenPlanError(null);
        apply(p);
        if (p.missing?.length) console.warn("[gen] 素材没下齐:", p.missing);
        return;
      }
      if (!p || p.code === "none") {
        // 这个表盘没有配方案：通用方案（照片 + 六个基础功能，不套模板）
        setGenPlanError(null);
        apply(genericGenPlan(screen, watchfaceId || undefined));
        return;
      }
      console.warn("[gen] 方案不可用:", p.code, p.reason);
      setGenPlan(null);
      setGenPlanError(p.reason || "壁纸方案加载失败，请连网重开这一页");
    } catch (err) {
      console.warn("[gen] 取方案失败:", err);
      setGenPlan(null);
      setGenPlanError("壁纸方案加载失败，请连网重开这一页");
    }
  };

  /**
   * 装完一个表盘后顺手看一眼：它有壁纸方案吗？
   * 有 → 成功浮层给「去做壁纸」入口；没有/取不到 → 什么都不做（不打扰）。
   */
  const checkInstalledGenerator = async (watchfaceId: string) => {
    const inv = invoke;
    if (!inv) return;
    try {
      const p = (await inv("watchface_generator_plan", {
        watchfaceId,
        canvasW: null,
        canvasH: null
      })) as GenPlan | null;
      if (p?.enabled && p.config) setInstalledGenPlan({ id: watchfaceId });
    } catch {
      /* 拿不到就不给入口 */
    }
  };

  /** 成功浮层「去做壁纸」：直接进刚装那个表盘的编辑页（壁纸卡片那儿就是入口） */
  const goMakeWallpaper = () => {
    const id = installedGenPlan?.id;
    const wf = wfItems.current.find(x => x.id === id) || null;
    // 管理页那套 InstalledDial（名字兜底 id、当前表盘标记跟着列表）
    const dial: InstalledDial | null = wf
      ? {
          id: wf.id,
          name: wf.name || wf.id,
          isCurrent: !!wf.isCurrent,
          isPhotoDial: photoDialCache.current[wf.id] ?? true
        }
      : null;
    if (dial == null) {
      // 列表还没刷到它（极少见）：退回管理页，让用户自己点开
      resetStackTo("main/manage");
      showToast("点开刚装的表盘，就能做壁纸", "info");
      return;
    }
    handleOpenDialEdit(dial, "main/manage");
    showToast("在这儿做壁纸：选好照片就能生成", "info");
  };

  /** 照片缩一份给预览用（预览在画布上画，缩图就够；生成时才用原图） */
  const shrinkForPreview = (dataUrl: string, maxSide = 1200): Promise<string> =>
    new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        if (k >= 1) {
          resolve(dataUrl);
          return;
        }
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        const ctx = c.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.92));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });

  /** 生成器里给某一层选照片（原图留着出图，另缩一份给预览画布） */
  const pickGenPhoto = (layerIdx: number) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = PHOTO_ACCEPT;
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("cancel", () => input.remove());
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      void (async () => {
        try {
          const u8 = new Uint8Array(await file.arrayBuffer());
          // 选择器被第三方文件管理器无视时，这里按文件头兜底：只收浏览器能解码的静态图
          const mime = sniffImageMime(u8);
          if (!mime || mime === "image/gif") {
            showToast("这里只能选静态图片（JPG、PNG、WebP）", "error");
            return;
          }
          const b64 = bytesToB64(u8);
          const raw = b64ToDataUrl(b64, mime);
          // 原图直接进合成 = 按手机原图分辨率解码（4000 万像素 ≈ 160MB RGBA，还会再拷一份），
          // 低内存手机上应用会被系统杀掉。成品最大边只到设备屏宽（≤520），2048 已经过剩。
          const capped = await shrinkForPreview(raw, 2048);
          const prev = await shrinkForPreview(capped, 1200);
          setGenLayers(cur => {
            const next = [...cur];
            next[layerIdx] = { prev, full: dataUrlToB64(capped) || b64 };
            return next;
          });
          setGenActive(layerIdx);
        } catch (err) {
          showToast(humanize(err, "generator"), "error");
        }
      })();
    });
    input.click();
  };

  /** 改某一层的参数（缺参数时用默认值补齐） */
  const setGenParam = (layerIdx: number, patch: Partial<GenParams>) => {
    setGenParams(cur => {
      const next = [...cur];
      const photo = genPlan?.config?.photos[layerIdx];
      next[layerIdx] = { ...(photo ? defaultGenParams(photo) : {}), ...(next[layerIdx] || {}), ...patch };
      return next;
    });
  };

  /** 某一层恢复默认（不是「重置全部」——拍立得两张图各管各的） */
  const resetGenLayer = (layerIdx: number) => {
    const photo = genPlan?.config?.photos[layerIdx];
    setGenParams(cur => {
      const next = [...cur];
      next[layerIdx] = photo ? defaultGenParams(photo) : {};
      return next;
    });
  };

  /** 切换某一层的来源：照片 / 纯色。切到纯色时优先恢复上次颜色，否则用方案预设的第一个 */
  const setGenSolidMode = (layerIdx: number, solid: boolean) => {
    const cfg = genPlan?.config;
    if (!cfg) return;
    if (solid) {
      const color = genLastFill.current[layerIdx] || genSolidDefaultColor(cfg);
      genLastFill.current[layerIdx] = color;
      setGenParam(layerIdx, { fill: color });
    } else {
      setGenParam(layerIdx, { fill: undefined });
    }
  };

  /** 选一个纯色（色板或自定义）：立即生效，并记住这一层上次的颜色 */
  const setGenFillColor = (layerIdx: number, color: string) => {
    genLastFill.current[layerIdx] = color;
    setGenParam(layerIdx, { fill: color });
  };

  /**
   * 预览：**与 Rust 合成同一套语义，但画在 WebView 的画布上**。
   *
   * 为什么不用 Rust 预览：每动一下滑杆都要「合成 → 编码 PNG → 过 IPC → <img> 解码」，
   * 手指拖动画像时根本跟不上（用户 2026-10-16 反馈「几乎没法用」）。
   * 这里跟底图网站同一套做法（canvas 2D 直接画），拖动 60 帧跟手；
   * **点「生成」仍然走 Rust** —— 成品图的尺寸与质量以 Rust 那条为准。
   *
   * 语义对照（改一边要改另一边）：
   *   - cover×1.15 基准：底图按整画布、框内照片按画框窗口（`genRefFrameOf`）
   *   - 相框自带的倾角 → 框内照片跟着转；用户的旋转是在它之上叠加
   *   - 压暗 = 在图片范围上盖黑（与网站 `drawUserImage` 一致）
   *   - 模糊 = 画布像素的高斯（Chromium 直接给 ctx.filter 做）
   *   - 位移记在各自参考框的旋转坐标系里（拖动时反旋转，见 genDragDelta）
   *   - 最后按方案的画布圆角裁一遍：手环 9/10 圆角到顶 = 跑道屏
   */
  const drawGenPreview = () => {
    const cv = genCanvasRef.current;
    const cfg = genPlan?.config;
    if (!cv || !cfg) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const W = cfg.canvas.w;
    const H = cfg.canvas.h;
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // 深色表盘空态底：白色时间样板图层与浅色相框在未选图 / 只选了一层时也要清晰可见
    ctx.fillStyle = "#262A33";
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = "none";
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    cfg.photos.forEach((photo, i) => {
      const p = { ...defaultGenParams(photo), ...(genEffParams[i] || {}) };
      const win = photo.base === "frame" ? cfg.frame?.window || null : null;
      // 纯色：裁进这一层的形状后整块填色，不参与照片的六个基础功能
      // （与 Rust `compose` 的 fill 分支同一套语义）
      if (p.fill) {
        ctx.save();
        if (win) {
          const r = Math.max(0, Math.min(win.radius || 0, win.w / 2, win.h / 2));
          ctx.beginPath();
          ctx.save();
          ctx.translate(win.x + win.w / 2, win.y + win.h / 2);
          ctx.rotate(((win.rot || 0) * Math.PI) / 180);
          roundRectPath(ctx, -win.w / 2, -win.h / 2, win.w, win.h, r);
          ctx.restore();
          ctx.clip();
        }
        ctx.fillStyle = p.fill;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        return;
      }
      const url = genLayers[i]?.prev || "";
      const img = url ? genImgs.current.get(url) : null;
      if (!img || !img.complete || !img.naturalWidth) return;
      // 拖动中：用实时位移画（不经过 React 状态，手指停/松才写回去）
      const live = genLiveDrag.current;
      if (live && live.layer === i) {
        p.dx = live.dx;
        p.dy = live.dy;
      }
      const c = photo.controls;
      const ref = win ? { x: win.x, y: win.y, w: win.w, h: win.h } : { x: 0, y: 0, w: W, h: H };
      const baseRot = win ? win.rot || 0 : 0;
      const cover = Math.max(ref.w / img.naturalWidth, ref.h / img.naturalHeight) * 1.15;
      const sc = cover * Math.max(0.02, resolveCtl(c.scale, p.scale));
      const darken = Math.min(1, Math.max(0, resolveCtl(c.darken, p.darken)));
      const blur = Math.max(0, resolveCtl(c.blur, p.blur));
      const rot = baseRot + resolveCtl(c.rotation, p.rotation);

      ctx.save();
      // 框内那张：先裁进画框的圆角（裁完的路径是画布坐标，再画图片）
      if (win) {
        const r = Math.max(0, Math.min(win.radius || 0, win.w / 2, win.h / 2));
        ctx.beginPath();
        ctx.save();
        ctx.translate(win.x + win.w / 2, win.y + win.h / 2);
        ctx.rotate(((win.rot || 0) * Math.PI) / 180);
        roundRectPath(ctx, -win.w / 2, -win.h / 2, win.w, win.h, r);
        ctx.restore();
        ctx.clip();
      }
      const cx = ref.x + ref.w / 2;
      const cy = ref.y + ref.h / 2;
      // 模糊在画布像素上做（与 Rust 一致）：边缘先延展再模糊，避免画布四周透出黑边
      drawClampedBlur(ctx, W, H, blur, c => {
        c.save();
        c.translate(cx + (p.dx || 0), cy + (p.dy || 0));
        c.rotate((rot * Math.PI) / 180);
        c.scale(sc * (p.flipX ? -1 : 1), sc * (p.flipY ? -1 : 1));
        c.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        if (darken > 0) {
          // 压暗盖在图片范围上（同一个变换里），与网站一致
          c.globalAlpha = darken;
          c.fillStyle = "#000000";
          c.fillRect(-img.naturalWidth / 2, -img.naturalHeight / 2, img.naturalWidth, img.naturalHeight);
          c.globalAlpha = 1;
        }
        c.restore();
      });
      ctx.restore();
    });

    // 没选照片时的空态由上面的深色底兜住；有模板时盖模板
    // （用户 2026-10-16：「默认加载第一个配色的模板、照片位空着」）。
    const fimg = genFrame.current.img;
    // 相框素材盖在最上层（尺寸不一致就居中，与 Rust 的 blit 一致）
    if (fimg && fimg.complete && fimg.naturalWidth) {
      ctx.drawImage(
        fimg,
        (W - fimg.naturalWidth) / 2,
        (H - fimg.naturalHeight) / 2,
        fimg.naturalWidth,
        fimg.naturalHeight
      );
    }

    // 屏幕圆角裁切交给外层 DialPreviewFrame 的 Squircle，
    // 画布内不再做 destination-in 裁切，避免两层圆角叠出细黑缝。
  };

  /** 照片位图缓存：同一个 data URL 只解码一次（解码完回调重画） */
  const ensureGenImg = (url: string): HTMLImageElement | null => {
    if (!url) return null;
    const hit = genImgs.current.get(url);
    if (hit) return hit.complete && hit.naturalWidth ? hit : null;
    const im = new Image();
    im.onload = () => setGenFrameTick(t => t + 1);
    im.onerror = () => genImgs.current.delete(url);
    im.src = url;
    genImgs.current.set(url, im);
    return null;
  };

  /** 取相框素材（按色号）：走 Rust 从本机缓存读，只拿一次，切色号才重取 */
  const loadGenFrame = async () => {
    const inv = invoke;
    const plan = genPlan;
    const session = binSession.current;
    const wfid = plan?.watchfaceId || session?.model?.watchfaceId;
    if (!inv || !plan?.config || !wfid) return;
    const key = `${wfid}#${genColor ?? "first"}`;
    if (genFrame.current.key === key) return;
    genFrame.current = { key, img: null };
    try {
      const url = (await inv("watchface_generator_frame", {
        watchfaceId: wfid,
        configJson: JSON.stringify(plan.config),
        colorI: genColor
      })) as string | null;
      if (!url) return;
      const im = new Image();
      im.onload = () => {
        if (genFrame.current.key === key) {
          genFrame.current = { key, img: im };
          setGenFrameTick(t => t + 1);
        }
      };
      im.src = url;
    } catch (err) {
      console.warn("[gen] 相框素材取不到:", err);
    }
  };

  /**
   * 预览里拖动 = 平移当前层照片。
   * 相框有倾角时把屏幕位移**反旋转**再累加（照抄底图网站的 getDragDelta）——
   * 位移记在画框自己的坐标系里，所以拖起来是「顺着画面」的。
   * 拖动过程只重画画布（不经过 React 状态），松手才把值写回去：手指跟得上。
   */
  const genDragStart = useRef({ x: 0, y: 0, dx: 0, dy: 0 });

  const genDragDelta = (clientX: number, clientY: number) => {
    const cv = genCanvasRef.current;
    const cfg = genPlan?.config;
    const photo = cfg?.photos[genActive];
    if (!cv || !cfg || !photo) return;
    // 纯色层没有位移，拖动不响应
    if (genEffParams[genActive]?.fill) return;
    const rect = cv.getBoundingClientRect();
    if (rect.width <= 0) return;
    const k = cfg.canvas.w / rect.width; // CSS px → 画布 px
    const win = photo.base === "frame" ? cfg.frame?.window : null;
    const r = rotateVec(
      (clientX - genDragStart.current.x) * k,
      (clientY - genDragStart.current.y) * k,
      win && win.rot ? -win.rot : 0
    );
    genLiveDrag.current = {
      layer: genActive,
      dx: genDragStart.current.dx + r.x,
      dy: genDragStart.current.dy + r.y
    };
    drawGenPreview();
  };

  const genDragCommit = () => {
    const live = genLiveDrag.current;
    if (live) {
      genLiveDrag.current = null;
      setGenParam(live.layer, { dx: live.dx, dy: live.dy });
    }
  };

  /** 按当前参数合成一张成品（不上列表）：「生成」与「保存」共用同一条 */
  const genRenderOnce = async (): Promise<string | null> => {
    const inv = invoke;
    const plan = genPlan;
    const session = binSession.current;
    if (!inv || !plan?.config || !session?.model) return null;
    return (await inv("watchface_generator_render", {
      watchfaceId: session.model.watchfaceId,
      configJson: JSON.stringify(plan.config),
      paramsJson: JSON.stringify(genEffParams),
      // 纯色层不传照片：Rust 见 fill 就按遮罩填色
      photosB64: genLayers.map((l, i) => (genEffParams[i]?.fill ? "" : (l.full || l.prev || ""))),
      colorI: genColor
    })) as string | null;
  };

  /** 成品进壁纸列表（列表是头插的：最新的在最前） */
  const genPushWallpaper = (png: string) => {
    const total = wallpapers.length + 1;
    setWallpapers(prev => [`data:image/png;base64,${png}`, ...prev]);
    wallpaperMeta.current = [
      { b64: png, crop: null, name: `生成壁纸 ${total}`, generated: true },
      ...wallpaperMeta.current
    ];
    setCurrentWallpaperIndex(0);
    return total;
  };

  /** 生成/保存之后把这一页的编辑现场清干净（照片、参数、拖拽、解码缓存） */
  const resetGenEditing = (cfg: GenConfig) => {
    setGenLayers(cfg.photos.map(() => ({ prev: "", full: "" })));
    setGenParams(cfg.photos.map(ph => defaultGenParams(ph)));
    {
      const frameIdx = cfg.photos.findIndex(ph => ph.base === "frame");
      setGenActive(frameIdx >= 0 ? frameIdx : 0);
    }
    genImgs.current = new Map();
    genLiveDrag.current = null;
    genLastFill.current = {};
  };

  /** 生成器「生成壁纸」：用原图合成一张成品 → 进壁纸列表，并把现场清干净做下一张 */
  const handleGenerateWallpaper = async () => {
    const plan = genPlan;
    if (!plan?.config) return;
    if (!plan.config.photos.every((_, i) => !!genEffParams[i]?.fill || !!genLayers[i]?.full)) {
      showToast("还有位置没选照片或颜色", "error");
      return;
    }
    setGenRendering(true);
    try {
      const png = await genRenderOnce();
      if (!png) throw new Error("合成失败");
      const total = genPushWallpaper(png);
      // 生成完把现场清干净（用户 2026-10-16：不清掉会以为还没做完）：
      // 照片清空、参数回默认 → 直接引导选下一张
      resetGenEditing(plan.config);
      showToast(`已生成第 ${total} 张，继续做下一张，或点「保存」回去`);
    } catch (err) {
      showToast(humanize(err, "generator"), "error");
    } finally {
      setGenRendering(false);
    }
  };

  /** 进/出这一页时记下壁纸数量：用来区分「这次做的」与「进来之前就有的」 */
  useEffect(() => {
    if (currentStep === "photo_generator") {
      if (genEntryCount.current === null) genEntryCount.current = wallpapers.length;
    } else {
      genEntryCount.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep]);

  /** 这次进来新做了几张（0 = 没什么可保存的） */
  const genSessionMade = Math.max(0, wallpapers.length - (genEntryCount.current ?? wallpapers.length));
  /** 照片或纯色都齐了、但还没点「生成」——保存时要顺手把它生成出来（别让用户觉得丢了东西） */
  const genPendingEdit =
    !!genPlan?.config &&
    genPlan.config.photos.every((_, i) => !!genEffParams[i]?.fill || !!genLayers[i]?.full);
  /** 这一页有需要问「是否保存」东西：做好的 + 还没生成的 */
  const genDirty = genSessionMade > 0 || genPendingEdit;

  const restoreGenPoppedHistory = () => {
    if (!genPoppedHistoryRef.current) return;
    genPoppedHistoryRef.current = false;
    navDepth.current += 1;
    try {
      window.history.pushState({ panfang: true, route: "generator" }, "", "#generator");
    } catch {
      /* 忽略 */
    }
  };

  const cancelGenExitAsk = () => {
    setGenExitAsk(false);
    restoreGenPoppedHistory();
  };

  const leavePhotoGeneratorPage = (toastMsg: string) => {
    genBackGuardRef.current = null;
    if (genPoppedHistoryRef.current) {
      genPoppedHistoryRef.current = false;
      if (navStack.current.length <= 1) {
        resetStackTo("main/manage");
      } else {
        navStack.current = navStack.current.slice(0, -1);
        applyRoute(currentRoute(), "back");
      }
    } else {
      goBackOr("main/manage");
    }
    showToast(toastMsg, "info");
  };

  /**
   * 保存：**没生成的先按当前编辑生成一张**，再回编辑页（用户 2026-10-16：
   * 「点了保存却没生成，会觉得东西丢了」）。生成失败就留在本页给报错，不走。
   */
  const saveGenWallpapers = async () => {
    const plan = genPlan;
    if (genPendingEdit) {
      setGenSaving(true);
      setGenRendering(true);
      try {
        const png = await genRenderOnce();
        if (!png) throw new Error("合成失败");
        genPushWallpaper(png);
        // 保存 = 按当前编辑生成一张并离开：把现场清掉，
        // 否则返回守卫会把「刚保存过」误判成「还有没生成的」再弹一次窗。
        if (plan?.config) resetGenEditing(plan.config);
      } catch (err) {
        showToast(humanize(err, "generator"), "error");
        setGenRendering(false);
        setGenSaving(false);
        restoreGenPoppedHistory();
        return;
      }
      setGenRendering(false);
      setGenSaving(false);
    }
    const n = genSessionMade + (genPendingEdit ? 1 : 0);
    // 主动返回（不是系统返回/侧滑）：不要触发「是否保存」守卫。
    // 守卫只在用户自己按返回时问；保存动作已经生成并清场了。
    leavePhotoGeneratorPage(n > 0 ? `已保存 ${n} 张壁纸，在编辑页点「应用」推到手环` : "已返回");
  };

  /** 不保存 = 把这次做的从列表里去掉，回编辑页 */
  const discardGenWallpapers = () => {
    const keep = genEntryCount.current ?? wallpapers.length;
    const drop = Math.max(0, wallpapers.length - keep);
    if (drop > 0) {
      setWallpapers(prev => prev.slice(drop));
      wallpaperMeta.current = wallpaperMeta.current.slice(drop);
      setCurrentWallpaperIndex(0);
    }
    // 用户已经明确选了「不保存」：这是主动离开，不要再次被返回守卫拦下
    leavePhotoGeneratorPage(drop > 0 ? "已放弃这次做的壁纸" : "已返回");
  };

  /** 制作壁纸页有东西没保存时：系统返回/侧滑先弹「是否保存」（原生那侧的返回也走 popstate） */
  useEffect(() => {
    if (currentStep === "photo_generator" && genDirty) {
      genBackGuardRef.current = () => {
        setGenExitAsk(true);
        return true;
      };
    } else {
      genBackGuardRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, genDirty]);

  /** 参数/照片/色号一变：补素材 → 重画预览 */
  useEffect(() => {
    if (currentStep !== "photo_generator" || !genPlan?.config) return;
    void loadGenFrame();
    genLayers.forEach(l => ensureGenImg(l?.prev || ""));
    drawGenPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, genPlan, genParams, genLayers, genColor, genFrameTick]);

  /** 壁纸制作页：渲染表盘真实透明前景叠层（时间样板 / 日期 / 组件），叠加在裁剪画布上 */
  useEffect(() => {
    if (currentStep !== "photo_generator") return;
    const session = binSession.current;
    const opt = dialOptions.current;
    if (!invoke || !session?.model || !opt) {
      setGenOverlayUrl(null);
      return;
    }
    const m = session.model;
    const ci = opt.colorNames.indexOf(selectedColorName);
    const colorGroup = (m.colorGroups || []).length > 1 && ci >= 0 ? opt.colorIds[ci] : null;
    const mySeq = ++genOverlaySeq.current;
    void (async () => {
      try {
        const png = (await invoke("watchface_render_preview", {
          ...binSourceArgs(session),
          themeIndex: themeIndexOf(selectedStyle),
          photoB64: null,
          deviceModel: connected.current.model || null,
          slotChoices: slotChoicesFor(containers),
          photoTransform: null,
          colorGroup,
          overlayOnly: true
        })) as string | null;
        if (mySeq !== genOverlaySeq.current) return;
        setGenOverlayUrl(typeof png === "string" && png ? b64ToDataUrl(png, "image/png") : null);
      } catch {
        if (mySeq === genOverlaySeq.current) setGenOverlayUrl(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, editingDial?.id, selectedStyle, selectedColorName, containers, genPlan?.watchfaceId]);

  // 切表盘时先清掉旧叠层，避免新表盘上瞬间闪一下上一张的时间样板
  useEffect(() => {
    setGenOverlayUrl(null);
  }, [editingDial?.id]);


  const handleApplyDialConfig = () => {
    if (!editingDial) return;

    // —— 真实应用（App 内）：合成壁纸 → watchface_apply_edit（两阶段 EditRequest + 图片上传）——
    if (invoke) {
      const addr = connected.current.addr;
      const session = binSession.current;
      if (!addr || !session?.model) {
        showToast("请先连接设备并载入这个表盘的本地文件", "error");
        return;
      }
      // 选中「默认」但图还没取回来/已过期：别把空相册发下去
      if (
        currentWallpaperIndex === -1 &&
        (!dialDefaultPhoto?.b64 || dialDefaultPhoto.key !== dialDefaultPhotoKey())
      ) {
        showToast("默认照片还没读出来，请稍后再点应用", "error");
        return;
      }
      const opt = dialOptions.current;
      const styleName = selectedStyle;
      setIsApplying(true);
      deviceBusy.current = true; // 合成/上传期间不探连接状态（忙 ≠ 掉线）
      setKeepScreenOn(true); // 应用期间可能传多张壁纸/写配置，锁屏会暂停 JS 定时器并加剧掉链
      void (async () => {
        try {
          const m = session.model as LayerModelDoc;
          // 1) 逐张合成待下发壁纸（照片 + 该张自己的裁剪变换，画布尺寸；表盘元素由设备绘制）
          const photosPngB64: string[] = [];
          if (m.photoAlbum) {
            // 选中「默认」：把表盘自带的那张放第一张（设备按第一张显示），
            // 自己的壁纸照旧全部保留在相册里，不会因为恢复默认被清掉。
            if (currentWallpaperIndex === -1 && dialDefaultPhoto) {
              photosPngB64.push(dialDefaultPhoto.b64);
            }
            for (let i = 0; i < wallpapers.length; i++) {
              const meta = wallpaperMeta.current[i];
              if (!meta?.b64) continue;
              // 生成器出的成品：相框已经烙在图里了，直接用（再走一次裁剪合成会把它盖掉）
              if (meta.generated) {
                photosPngB64.push(meta.b64);
                continue;
              }
              const png = (await invoke("watchface_compose_photo", {
                ...binSourceArgs(session),
                themeIndex: themeIndexOf(styleName),
                photoB64: meta.b64,
                photoTransform: meta.crop,
                deviceModel: connected.current.model || null
              })) as string | null;
              if (png) photosPngB64.push(png);
            }
          }
          // 2) 应用：样式 / 配色 / 容器 / 壁纸（配色与容器只在用户改过时才下发）
          const colorPos = (opt?.colorNames || []).indexOf(selectedColorName);
          const colorId = colorPos >= 0 ? opt!.colorIds[colorPos] : null;
          const colorChanged =
            colorId != null && opt!.startStyleColorIndex != null && colorId !== opt!.startStyleColorIndex;
          const report = (await withStallGuard(
            linkLostRace(
              invoke("watchface_apply_edit", {
                addr,
                faceId: session.faceId,
                // 给设备发原始样式名（手环的 style 字段认名字，不能带「(2)」后缀）
                style: rawStyleNameOf(styleName),
                styleColorIndex: colorChanged ? colorId : null,
                slotChoices: slotChoicesFor(containers),
                slotDefaults: slotDefaultsOf(),
                photosPngB64: photosPngB64.length ? photosPngB64 : null,
                albumMode: "append",
                setCurrent: true
              })
            )
          )) as { uploaded?: number; finalCode?: number; imageCode?: number | null } | null;

          // 3) 本地相册存档（跨重启保留；下次进编辑页自动载入）
          if (photosPngB64.length) {
            try {
              await invoke("watchface_photos_save", {
                faceId: session.faceId,
                photos: wallpaperMeta.current.map(p => ({ name: p.name, b64: p.b64, crop: p.crop }))
              });
              invalidateArchivePreview(session.faceId);
            } catch {
              /* 存不上不影响本次应用 */
            }
          }

          setIsApplying(false);
          deviceBusy.current = false;
          setIsDeviceConnected(true); // 能下发说明还连着
          heartbeatFailures.current = 0;
          setAppliedSuccess(true);
          setDials(prev =>
            prev.map(d => ({
              ...d,
              isCurrent: d.id === editingDial.id
            }))
          );
          // 壁纸被设备拒绝时要说清楚，别把失败报成成功（其余情况沿用设计稿文案）
          const imgOk = report?.imageCode === null || report?.imageCode === undefined || report.imageCode === 0;
          if (imgOk) {
            showToast(
              currentWallpaperIndex === -1
                ? "已恢复默认照片"
                : `已应用「${editingDial.name}」配置`
            );
          } else {
            console.error("[watchface_apply_edit] 壁纸未通过设备校验", {
              faceId: session.faceId,
              imageCode: report?.imageCode
            });
            showToast("样式已生效，壁纸未通过设备校验，请换图或重连后重试", "error");
          }
          // 按钮绿一下、停留给用户看清反馈，再变回蓝色「应用」—— 留在编辑页继续调整
          setTimeout(() => {
            setAppliedSuccess(false);
          }, 1600);
        } catch (err) {
          setIsApplying(false);
          deviceBusy.current = false;
          showToast(humanize(err, "edit_apply"), "error");
        } finally {
          setKeepScreenOn(false);
        }
      })();
      return;
    }

    // —— 浏览器演示：延时进度 ——
    setIsApplying(true);

    setTimeout(() => {
      setIsApplying(false);
      setAppliedSuccess(true);

      setDials(prev =>
        prev.map(d => ({
          ...d,
          isCurrent: d.id === editingDial.id
        }))
      );

      setTimeout(() => {
        setAppliedSuccess(false); // 绿一下回蓝，留在编辑页（演示态同样不退出）
        showToast(`已应用「${editingDial.name}」配置`);
      }, 1600);
    }, 1200);
  };

  // 系统 WebView 过旧：整棵界面不渲染，只给说明页（否则用户看到的是"坏了"的界面）
  if (webViewTooOld !== null) {
    return <WebViewGateScreen major={webViewTooOld} onContinue={() => setWebViewTooOld(null)} />;
  }

  // 设备托盘底栏排序：登了小米账号或列表里有小米设备时，小米相关操作排上方
  const drawerXiaomiFirst =
    !!userProfile.nickname || mockDevicesList.some(d => d.brand !== "vivo");
  // 从视频 / 景深页进来绑定：文案要说「解锁模板权限」，别让人以为只同步已购表盘
  const paidBindForTemplate =
    afterBindRef.current === "video" || afterBindRef.current === "depth";
  // 浏览器授权等待中（轮询在跑）：主按钮改成「我已授权，立即检查」
  const paidAwaiting = !paidBound && paidMode === "oauth" && !!paidOauthUrl;

  // 主界面（底部 4 个 Tab）不整体播放动效：底栏稳住不动，由内部当前 Tab 播放一次缩放淡入；
  // 其余页面（进入或返回上一级子页）整体播放一次原版缩放淡入。
  const pageAnimClass = currentStep === "main" ? "" : "page-enter-anim";

  /** 反复断连弹窗里要重连的那台：优先按事件地址找，找不到就退回当前选中设备 */
  const flapDevice =
    mockDevicesList.find(device => device.id === flapRescueAddr) ||
    (selectedDevice.id === flapRescueAddr ? selectedDevice : null) ||
    selectedDevice;
  const flapVendor: "xiaomi" | "vivo" =
    flapDevice.brand === "vivo" || readVivoDevices().some(device => device.id === flapRescueAddr)
      ? "vivo"
      : deviceVendor();
  const flapDevWord =
    flapVendor === "vivo" || /watch|手表/i.test(flapDevice.name) ? "手表" : "手环";

  const reconnectFlapDevice = () => {
    setFlapRescueOpen(false);
    const addr = flapRescueAddr;
    const device =
      mockDevicesList.find(item => item.id === addr) ||
      (selectedDevice.id === addr ? selectedDevice : null);
    if (device) {
      handleSelectDevice(device);
      return;
    }
    openDeviceDrawer();
  };

  return (
    <IconContext.Provider value={{ weight: "bold" }}>
    <div
      className={`min-h-screen bg-[var(--pf-page)] ${
        invoke ? "" : "md:bg-[#0C0D0E] md:p-6"
      } flex items-center justify-center p-0 select-none font-sans`}
    >
      {/* 手机容器：400px 上限只给桌面浏览器预览；Android/桌面打包端直接全屏铺满 */}
      <div
        className={`w-full h-[100dvh] ${
          invoke
            ? ""
            : "md:max-w-[400px] md:h-[844px] md:rounded-[44px] md:shadow-[0_20px_50px_rgba(0,0,0,0.3)]"
        } bg-[var(--pf-page)] relative flex flex-col overflow-hidden`}
      >
        
        {/* 核心内容视口容器（普通滚动，不再有全局拖拽形变；顶部假 iOS 状态栏已删） */}
        <div
          key={`page-${currentStep}-${pageAnimSeq}`}
          className={`page-view-anim flex-1 flex flex-col overflow-hidden relative ${pageAnimClass}`}
        >

          {/* 0. 首屏：选手表（只有两台都没接过的首次启动才出现） */}
          {currentStep === "welcome" && (
            <div className="flex-1 flex flex-col px-6 safe-top pb-10">
              <div className="pt-10">
                <h1 className="pf-fs-34 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                  连接手表
                </h1>
                <p className="pf-fs-16 font-normal text-[var(--pf-i-45)] mt-2">
                  先告诉我你戴的是哪一种
                </p>
              </div>

              <div className="flex-1 flex flex-col justify-center gap-5">
                <button
                  type="button"
                  onClick={() => {
                    storeOnboarding("xiaomi");
                    // 推入而不是替换：登录页左上角返回 / 侧滑都回到首屏
                    pushRoute("login");
                  }}
                  className="relative w-full h-[200px] text-left rounded-[30px] p-6 bg-[var(--pf-card)] pf-card-border overflow-hidden flex flex-col shadow-[inset_0_1px_0_var(--pf-card-hi),0_2px_4px_rgba(0,0,0,0.03),0_16px_38px_rgba(0,0,0,0.09)] cursor-pointer active:scale-[0.985] transition-transform duration-200"
                >
                  {/* 品牌淡渐变铺满整卡：角部径向光 + 对角线性底色，单色相、峰值叠加约 20% */}
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ background: "var(--pf-tint-xiaomi)" }}
                    aria-hidden="true"
                  />
                  <div className="relative">
                    <div className="font-brand-serif pf-fs-25 text-[var(--pf-ink)] leading-tight">
                      我是小米 / 红米用户
                    </div>
                    <div className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1">
                      小米手环、Redmi Watch
                    </div>
                  </div>
                  <div className="relative mt-auto self-end w-9 h-9 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center">
                    <CaretRight className="w-4 h-4 text-[var(--pf-i-45)]" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    storeOnboarding("vivo");
                    // 进专门的连接引导页：先讲两步准备，再开始搜索
                    pushRoute("vivo-scan");
                  }}
                  className="relative w-full h-[200px] text-left rounded-[30px] p-6 bg-[var(--pf-card)] pf-card-border overflow-hidden flex flex-col shadow-[inset_0_1px_0_var(--pf-card-hi),0_2px_4px_rgba(0,0,0,0.03),0_16px_38px_rgba(0,0,0,0.09)] cursor-pointer active:scale-[0.985] transition-transform duration-200"
                >
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ background: "var(--pf-tint-vivo)" }}
                    aria-hidden="true"
                  />
                  <div className="relative">
                    <div className="font-brand-serif pf-fs-25 text-[var(--pf-ink)] leading-tight">
                      我是 VIVO 用户
                    </div>
                    <div className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1">
                      搜索附近的设备
                    </div>
                  </div>
                  <div className="relative mt-auto self-end w-9 h-9 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center">
                    <CaretRight className="w-4 h-4 text-[var(--pf-i-45)]" />
                  </div>
                </button>
              </div>

              {/* 底部：低权重出口 + 备案号。手环没带在身边也能先进首页看看 */}
              <div className="pb-1 text-center space-y-2">
                <button
                  type="button"
                  onClick={() => resetStackTo("main/home")}
                  className="pf-fs-13 font-medium text-[var(--pf-i-35)] active:opacity-60 transition-opacity cursor-pointer"
                >
                  暂不连接，先看看
                </button>
                {/* App 备案要求显著位置可点开工信部系统 */}
                <div>
                  <a
                    href={BEIAN_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      openLink(e, BEIAN_URL);
                    }}
                    className="inline-flex items-center gap-1 pf-fs-12 font-medium text-[var(--pf-i-35)] hover:text-[var(--pf-primary)] transition-colors cursor-pointer"
                  >
                    <span>{APP_BEIAN_NO}</span>
                    <ArrowSquareOut className="w-3 h-3 stroke-[2]" />
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* 0b. vivo 连接引导：先讲两步准备，再开始搜索 */}
          {currentStep === "vivo_scan" && (
            <div data-rb="y" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 pb-10 subpage-top">

              <div>
                <p className="pf-fs-17 font-normal text-[var(--pf-i-45)]">
                  先做两步准备，再来搜索
                </p>
              </div>

              <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 mt-6 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                <div className="flex gap-3.5">
                  <div className="w-7 h-7 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center justify-center shrink-0">
                    1
                  </div>
                  <div className="min-w-0">
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                      退出「vivo 健康」
                    </p>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1 leading-relaxed">
                      从最近任务里把它划掉，别让它占着手表
                    </p>
                  </div>
                </div>
                <div className="h-px bg-[var(--pf-bg-6)] my-4 ml-[42px]" />
                <div className="flex gap-3.5">
                  <div className="w-7 h-7 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-13 font-medium flex items-center justify-center shrink-0">
                    2
                  </div>
                  <div className="min-w-0">
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                      手表进入「连接新手机」
                    </p>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1 leading-relaxed">
                      手表「设置」→「系统管理」→「连接新手机」
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5">
                {vivoScanning && !vivoFound.length ? (
                  <div className="w-full h-[52px] rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] font-medium pf-fs-17 flex items-center justify-center gap-2">
                    <CircleNotch className="w-5 h-5 animate-spin" />
                    正在搜索附近的手表…
                  </div>
                ) : vivoFound.length ? null : vivoSearched ? (
                  <>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] text-center leading-relaxed mb-3">
                      没有发现手表。确认两步都做好后，再搜一次
                    </p>
                    <button
                      type="button"
                      onClick={startVivoScan}
                      className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer"
                    >
                      重新搜索
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={startVivoScan}
                    className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    开始搜索
                  </button>
                )}
              </div>

              {vivoFound.length > 0 && (
                <div className="mt-6 flex flex-col gap-2.5">
                  <p className="pf-fs-17 font-normal text-[var(--pf-i-45)]">
                    发现 {vivoFound.length} 台，点按连接
                  </p>
                  {vivoFound.map(v => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handlePickVivoDevice(v)}
                      className="w-full bg-[var(--pf-card)] pf-card-border rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer active:scale-[0.99] transition-all shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                    >
                      <div className="min-w-0">
                        <div className="pf-fs-16 font-semibold text-[var(--pf-ink)] truncate">{v.name}</div>
                        <div className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          {connectingId === v.id ? "正在连接…" : v.id}
                        </div>
                      </div>
                      <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-20)]" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={startVivoScan}
                    className="mt-1 h-[44px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-16 active:scale-95 transition-all cursor-pointer"
                  >
                    重新搜索
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 1. 登录页 */}
          {currentStep === "login" && (
            <div data-rb="y" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-7 pb-12 subpage-top">
              <div>
                <p className="pf-fs-17 font-normal text-[var(--pf-i-45)]">
                  登录小米账号以连接手环
                </p>
              </div>

              <form onSubmit={handleLogin} className="flex flex-col my-auto">
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-2 flex flex-col divide-y divide-[var(--pf-bd-5)] shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                  <div className="px-5 py-4">
                    <input
                      type="text"
                      value={account}
                      onChange={(e) => {
                        setAccount(e.target.value);
                        if (loginError) setLoginError(null);
                      }}
                      placeholder="小米账号 / 手机号 / 邮箱"
                      className="w-full pf-fs-17 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-i-25)] outline-none bg-transparent"
                    />
                  </div>
                  <div className="px-5 py-4">
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (loginError) setLoginError(null);
                      }}
                      placeholder="密码"
                      className="w-full pf-fs-17 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-i-25)] outline-none bg-transparent"
                    />
                  </div>
                </div>

                {/* 登录按钮：高度 52，全圆角，白字 17/700，禁用 = black/10 底 + black/25 字 */}
                <button
                  type="submit"
                  disabled={!account.trim() || !password.trim() || isLoggingIn}
                  className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-25)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 mt-5 tracking-tight"
                >
                  <span>{loginButtonText}</span>
                </button>

                {/* 状态 C - 错误（行内提示，不弹窗，13px，#FF3B30） */}
                {loginError && (
                  <p className="pf-fs-13 text-[var(--pf-danger)] text-center font-medium mt-3 animate-in fade-in">
                    {loginError}
                  </p>
                )}

                {/* 状态 B - 异常兜底（平时不可见，只有异常才出现，一行行内次级动作） */}
                {showLoginFallback && (
                  <div className="flex items-center justify-center gap-3 mt-3.5 pf-fs-13 font-medium text-[var(--pf-i-80)] animate-in fade-in">
                    <button
                      type="button"
                      onClick={() => {
                        setShowLoginFallback(false);
                        setLoginError(null);
                        setLoginButtonText("正在登录…");
                        setIsLoggingIn(true);
                        // App 内：重新拉起受控验证窗口，收尾交给 wf-2fa 事件
                        if (invoke) {
                          void (async () => {
                            setLoginButtonText("正在完成安全验证…");
                            try {
                              await invoke("xiaomi_2fa_open");
                            } catch (err) {
                              setIsLoggingIn(false);
                              setLoginButtonText("登录");
                              setShowLoginFallback(true);
                              console.error("[2fa]", err);
                              setLoginError("请在验证窗口里走完小米账号验证，窗口会自动关闭");
                            }
                          })();
                          return;
                        }
                        setTimeout(() => {
                          setLoginButtonText("正在完成安全验证…");
                          setTimeout(() => {
                            setIsLoggingIn(false);
                            setLoginButtonText("登录");
                            pushRoute("devices");
                          }, 1000);
                        }, 800);
                      }}
                      className="text-[var(--pf-primary)] font-medium hover:underline cursor-pointer active:scale-95 transition-all"
                    >
                      重新验证
                    </button>
                  </div>
                )}
                {/* 次要出口：vivo 用户不需要小米账号，别把人堵在登录页 */}
                <button
                  type="button"
                  onClick={() => {
                    storeOnboarding("vivo");
                    // 首屏 → 连接引导页（返回键回到首屏）
                    resetStackTo("welcome", "vivo-scan");
                  }}
                  className="mt-5 pf-fs-13 font-medium text-[var(--pf-primary)] text-center cursor-pointer active:scale-95 transition-all"
                >
                  我是 VIVO 用户
                </button>
              </form>

              <div className="text-center space-y-2">
                {/* 白话说明账号用途：只读本机凭证，不上传密码 */}
                <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] leading-relaxed">
                  仅用于读取本机设备连接凭证
                </p>
                {/* 取得同意的落点：登录前必须能看到协议与政策（也放进「关于应用」页） */}
                <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] leading-relaxed">
                  登录即表示同意
                  <button
                    type="button"
                    onClick={(e) => { openLink(e, `${LEGAL_BASE}/terms`); }}
                    className="text-[var(--pf-primary)] font-medium cursor-pointer"
                  >
                    《用户协议》
                  </button>
                  与
                  <button
                    type="button"
                    onClick={(e) => { openLink(e, `${LEGAL_BASE}/privacy`); }}
                    className="text-[var(--pf-primary)] font-medium cursor-pointer"
                  >
                    《隐私政策》
                  </button>
                </p>
              </div>
            </div>
          )}

          {/* 2. 设备连接页 */}
          {currentStep === "device_select" && (
            <div className="flex-1 flex flex-col min-h-0 px-7 pb-8 relative">
              {/* 顶部悬浮渐进模糊：大标题随列表一起滚，设备列表滑过时不生硬裁切 */}
              <div
                className="absolute top-0 left-0 right-0 z-40 pointer-events-none"
                style={{ height: TOPBAR_H }}
              >
                <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
                  <span className="pf-frost pf-frost-1" />
                  <span className="pf-frost pf-frost-2" />
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-hidden -mx-1">
                <div
                  ref={deviceSelectScroll.ref}
                  onScroll={deviceSelectScroll.onScroll}
                  data-rb="y" data-rb-always="1"
                 
                  className="h-full overflow-y-auto no-scrollbar subpage-top px-1"
                >
                  <div className="shrink-0">
                    <h1 className="pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                      选择设备
                    </h1>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1.5">
                      点按连接腕上设备
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 pb-6 mt-6">
                  {mockDevicesList.length === 0 ? (
                    /* C5. 空态样例 1：无设备 */
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col items-center text-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] leading-relaxed mb-4">
                        {userProfile.nickname
                          ? "账号下暂无设备，可以重新导入小米账号设备"
                          : "还没有设备，点下方扫描附近的 vivo 手表即可连接"}
                      </p>
                      {/* 重新导入是小米账号专属：没登录不出现（vivo 用户不需要小米账号） */}
                      {userProfile.nickname && (
                        <button
                          type="button"
                          onClick={() => {
                            // 重新导入 = 把账号下的设备全拉回来：先清掉「已移除」名单
                            clearHiddenDevices();
                            // App 内：重新拉一次账号下的设备（本地凭证续期）
                            if (invoke) {
                              void (async () => {
                                try {
                                  const devices = (await invoke("xiaomi_restore")) as CloudDevice[] | null;
                                  applyCloudDevices(devices);
                                } catch (err) {
                                  console.error("[xiaomi_restore] 重新导入失败：", err);
                                  showToast("重新导入失败，请稍后重试", "error");
                                }
                              })();
                              return;
                            }
                            setMockDevicesList(MOCK_DEVICES);
                          }}
                          className="h-[44px] px-5 rounded-full bg-[var(--pf-xiaomi-10)] hover:bg-[var(--pf-xiaomi-15)] text-[var(--pf-xiaomi-ink)] font-medium pf-fs-16 cursor-pointer active:scale-95 transition-all"
                        >
                          重新导入小米设备
                        </button>
                      )}
                    </div>
                  ) : (
                    orderDevicesForSwitch(mockDevicesList, connectedId).map(device => (
                      <DeviceCard
                        key={device.id}
                        device={device}
                        isCurrent={!!connectedId && connectedId === device.id}
                        isConnecting={connectingId === device.id}
                        isConnected={!!connectedId && connectedId === device.id}
                        surface="page"
                        onSelect={handleSelectDevice}
                        onMore={openDeviceMenu}
                      />
                    ))
                  )}

                  {connectGuideCard}

                  {/* vivo 没有账号体系：附近的手表靠扫描发现（插件只上报 vivo / iQOO 广播）。
                      小米账号用户这里不出现，避免和账号设备混在一起。 */}
                  {!userProfile.nickname && (
                    <button
                      type="button"
                      onClick={startVivoScan}
                      className="w-full h-[52px] rounded-2xl border border-dashed border-[var(--pf-bd-15)] text-[var(--pf-i-60)] font-medium pf-fs-16 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition-all"
                    >
                      <Watch className="w-4 h-4" />
                      扫描附近的手表
                    </button>
                  )}
                </div>
              </div>
            </div>

              {/* 「切换账号」只对小米账号有意义；底部始终留一条低权重出口，手环不在身边也能进首页 */}
              <div className="shrink-0 pt-4 flex flex-col items-center gap-3">
                {userProfile.nickname && (
                  <button
                    type="button"
                    onClick={() => pushRoute("login")}
                    className="h-11 px-5 rounded-full bg-[var(--pf-card)] border border-[var(--pf-bd-5)] pf-fs-16 font-medium text-[var(--pf-primary)] shadow-[0_1px_3px_rgba(0,0,0,0.02)] cursor-pointer active:scale-95 transition-all"
                  >
                    切换小米账号
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => resetStackTo("main/home")}
                  className="pf-fs-13 font-medium text-[var(--pf-i-35)] active:opacity-60 transition-opacity cursor-pointer"
                >
                  暂不连接，先看看
                </button>
              </div>
            </div>
          )}

          {/* 3. 主界面 (首页 + 管理 + 设置 Tab) */}
          {currentStep === "main" && (
            <div className="flex-1 flex flex-col overflow-hidden relative">

              {/* 全局顶栏：无遮罩 2 层裁切高度纯渐进模糊（常驻热备不销毁离屏缓冲），
                  大标题回归滚动流内部 1:1 滚动，这里只留折叠后居中的小标题。 */}
              <div className="pf-topbar-blur" style={{ height: TOPBAR_H }} aria-hidden="true">
                <span className="pf-frost pf-frost-1" />
                <span className="pf-frost pf-frost-2" />
              </div>
              {TAB_TITLES[activeTab] && (
                <div
                  ref={collapseSmallRef}
                  className="pf-title-small absolute z-[31] pointer-events-none whitespace-nowrap pf-fs-19 font-semibold text-[var(--pf-ink)] tracking-tight leading-none"
                  style={{ top: TITLE_END_TOP, left: 0, right: 0, textAlign: "center" }}
                >
                  {TAB_TITLES[activeTab]}
                </div>
              )}
              
              {/* Tab 1: 首页 */}
              {activeTab === "home" && (
                <div key="tab-home" ref={tabHomeScroll.ref} onScroll={e => {
                  tabHomeScroll.onScroll(e);
                  handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-6 safe-top-tab pb-24">
                  {/* 首屏没有大标题：内容从 68px 起点开始 */}
                  <div>
                    <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={openDeviceDrawer}
                      data-tour="device"
                      className={`inline-flex items-center gap-2 px-3.5 h-[40px] bg-[var(--pf-card)] rounded-full cursor-pointer active:scale-95 transition-all shadow-[0_1px_3px_rgba(0,0,0,0.02)] border border-[var(--pf-bd-5)] ${
                        isDeviceSwitchingAnim ? "ring-2 ring-[var(--pf-primary)] scale-105" : ""
                      }`}
                    >
                      {/* 连接状态：绿点=已连接，红点=未连接；掉线自动重连中显示「重连中…」 */}
                      <span className={`w-2 h-2 rounded-full ${isDeviceConnected ? "bg-[var(--pf-ok-solid)]" : linkRetrying ? "bg-[var(--pf-amber-solid)]" : "bg-[var(--pf-danger-solid)]"}`} />
                      <span className="pf-fs-13 font-medium text-[var(--pf-ink)] tracking-tight">
                        {isDeviceConnected ? selectedDevice.name : linkRetrying ? "重连中…" : "未连接设备"}
                      </span>
                      <div className="flex items-center gap-1 pl-0.5 pf-fs-12 font-medium text-[var(--pf-i-40)]">
                        <Lightning className="w-3.5 h-3.5 text-[var(--pf-amber)] fill-[var(--pf-amber)]" />
                        <span>{isDeviceConnected ? `${fmtBattery(selectedDevice.battery)}%` : "--%"}</span>
                      </div>
                      <CaretRight className="w-3.5 h-3.5 text-[var(--pf-i-25)] stroke-[2] ml-0.5" />
                    </button>
                    </div>
                  </div>

                  <div className="my-auto py-4">
                    {/* 全屏唯一品牌主色 Hero：「安装已购表盘」是首页第一动作 */}
                    <button
                      type="button"
                      onClick={openPaidFlow}
                      data-tour="paid"
                      className="w-full min-h-[168px] rounded-3xl p-6 bg-[var(--pf-primary-solid)] text-white shadow-[0_10px_28px_rgba(67,97,238,0.22)] flex flex-col justify-between text-left active:scale-[0.99] transition-all cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <h2 className="pf-fs-22 font-bold text-white tracking-tight leading-tight">
                            安装已购表盘
                          </h2>
                          <p className="pf-fs-13 font-medium text-white/75 mt-1.5">
                            {paidBound
                              ? paidUpdateCount > 0
                                ? `${paidUpdateCount} 个表盘可更新`
                                : "查看并一键安装"
                              : "绑定爱发电同步已购"}
                          </p>
                        </div>
                        <span className="w-11 h-11 shrink-0 rounded-2xl bg-white/15 text-white flex items-center justify-center">
                          {paidBound ? (
                            <Watch weight="bold" className="w-5 h-5" />
                          ) : (
                            <CrownSimple weight="bold" className="w-5 h-5" />
                          )}
                        </span>
                      </div>

                      <span className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-white text-[var(--pf-primary)] pf-fs-13 font-semibold self-start">
                        {paidBound
                          ? paidUpdateCount > 0
                            ? `立即更新（${paidUpdateCount}）`
                            : "查看已购表盘"
                          : "去绑定爱发电"}
                        <CaretRight className="w-3.5 h-3.5 stroke-[2.5]" />
                      </span>
                    </button>

                    {/* 中间：视频 / 景深 / 照片入口；vivo 不支持这些，首页只留「安装已购表盘」。
                        三卡退居第二梯队：中性图标 + 收紧高度，品牌蓝留给主卡独占。 */}
                    {deviceVendor() !== "vivo" && (
                      <div className="mt-4 grid grid-cols-2 grid-rows-2 gap-3 h-[132px]">
                        <button
                          type="button"
                          onClick={openVideoFlow}
                          data-tour="video"
                          className="relative overflow-hidden row-span-2 h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 flex flex-col justify-between active:scale-[0.97] transition-all duration-200 cursor-pointer group"
                        >
                          <span className="w-11 h-11 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                            <VideoCamera className="w-5 h-5" weight="bold" />
                          </span>
                          <h3 className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-tight">
                            视频表盘
                          </h3>
                        </button>

                        <button
                          type="button"
                          onClick={openDepthFlow}
                          data-tour="depth"
                          className="h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 flex items-center justify-between gap-2 active:scale-[0.97] transition-all duration-200 cursor-pointer group"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                              <Stack className="w-5 h-5" weight="bold" />
                            </span>
                            <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)] tracking-tight leading-tight whitespace-nowrap">
                              景深表盘
                            </h3>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={openPhotoTemplatesFlow}
                          data-tour="photo"
                          className="h-full min-w-0 text-left bg-[var(--pf-card)] pf-card-border rounded-3xl px-4 flex items-center justify-between gap-2 active:scale-[0.97] transition-all duration-200 cursor-pointer group"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 shrink-0 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] flex items-center justify-center">
                              <Images className="w-5 h-5" weight="bold" />
                            </span>
                            <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)] tracking-tight leading-tight whitespace-nowrap">
                              照片表盘
                            </h3>
                          </div>
                        </button>
                      </div>
                    )}

                    {/* 底部：本地资源安装次级横条（受开关控制） */}
                    {enableLocalInstall && (
                      <button
                        type="button"
                        onClick={handleLocalInstall}
                        className="mt-3 w-full flex items-center justify-between px-5 h-[52px] rounded-3xl bg-[var(--pf-card)] pf-card-border active:scale-[0.98] transition-all cursor-pointer shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                      >
                        <div className="flex items-center gap-3">
                          <FolderOpen className="w-5 h-5 text-[var(--pf-i-70)]" weight="bold" />
                          <span className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                            本地资源安装
                          </span>
                        </div>
                        <span className="pf-fs-13 font-normal text-[var(--pf-i-40)]">
                          表盘 / 快应用
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Tab 2: 集市（免费表盘） */}
              {activeTab === "market" && (() => {
                const marketTags = marketTagOptions(marketFaces);
                const filteredMarketFaces = filterMarketFaces(marketFaces, marketTagsSelected, marketQuery, paidProducts);
                // 快应用：按名称/作者/描述搜索 + 工具/游戏/其他分类
                // 服务端 tags 里混着「免费」，分类名按内容找，不能取第一个
                const appCatOf = (a: MarketFace) =>
                  (a.tags || []).find(t => t === "工具" || t === "游戏" || t === "其他") || "其他";
                const filteredMarketApps = marketApps.filter(a => {
                  if (marketAppCat && appCatOf(a) !== marketAppCat) return false;
                  const q = marketAppQuery.trim().toLowerCase();
                  if (!q) return true;
                  return [a.name, a.author || "", a.description || ""].some(s =>
                    s.toLowerCase().includes(q)
                  );
                });
                const tagLabel =
                  marketTagsSelected.length === 0
                    ? "全部"
                    : marketTagsSelected.length === 1
                      ? marketTagsSelected[0]
                      : `已选 ${marketTagsSelected.length}`;
                return (
                <div key="tab-market" ref={tabMarketScroll.ref} onScroll={e => {
                  tabMarketScroll.onScroll(e);
                  handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 safe-top-tab pb-24">
                  {/* 大标题行：与其他页面同一套写法（h1 自带 60px 高、文字顶部对齐），会员微章右侧居中 */}
                  <div className="h-[60px] shrink-0 flex items-start justify-between gap-3">
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big h-[60px] shrink-0 pl-2 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.market}
                    </h1>
                    {(memberTier === "top" || memberTier === "basic") && (
                      <button
                        type="button"
                        onClick={() => setMemberBenefitOpen(true)}
                        className="mt-0.5 h-8 px-3 rounded-full bg-[var(--pf-amber-10)] border border-[var(--pf-amber-15)] text-[var(--pf-amber)] pf-fs-12 font-medium flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer shrink-0"
                      >
                        <CrownSimple className="w-3.5 h-3.5" />
                        {memberTitle}
                      </button>
                    )}
                  </div>

                  {/* 分类切换：表盘 | 快应用（整行两段等宽；搜索词、滚动位置各自保留） */}
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)] mb-3 shrink-0">
                    {(["watchface", "quickapp"] as const).map(m => {
                      const active = marketMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => switchMarketMode(m)}
                          className={`h-9 rounded-full pf-fs-14 transition-colors cursor-pointer ${
                            active
                              ? "bg-[var(--pf-seg-on)] text-[var(--pf-ink)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] font-semibold"
                              : "text-[var(--pf-i-40)] font-medium"
                          }`}
                        >
                          {m === "watchface" ? "表盘" : "快应用"}
                        </button>
                      );
                    })}
                  </div>

                    {/* 搜索 + 筛选胶囊同一排（高度统一 h-9） */}
                    <div ref={marketTagWrapRef} className="relative z-30 flex items-center gap-2 mb-5 shrink-0">
                      <div className="relative flex-1 min-w-0">
                        <MagnifyingGlass className="w-4 h-4 text-[var(--pf-i-25)] stroke-[2] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          value={marketMode === "quickapp" ? marketAppQuery : marketQuery}
                          onChange={e =>
                            (marketMode === "quickapp" ? setMarketAppQuery : setMarketQuery)(e.target.value)
                          }
                          placeholder={marketMode === "quickapp" ? "搜索快应用" : "搜索表盘"}
                          inputMode="search"
                          enterKeyHint="search"
                          className="w-full h-9 pl-9 pr-9 rounded-full bg-[var(--pf-control-bg)] border border-[var(--pf-control-bd)] pf-fs-14 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-i-30)] outline-none"
                        />
                        {(marketMode === "quickapp" ? marketAppQuery : marketQuery).length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              (marketMode === "quickapp" ? setMarketAppQuery : setMarketQuery)("")
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[var(--pf-bg-6)] flex items-center justify-center text-[var(--pf-i-40)] active:scale-95 transition-transform cursor-pointer"
                          >
                            <X className="w-3 h-3 stroke-[2.4]" />
                          </button>
                        )}
                      </div>
                      {marketMode === "watchface" ? (
                        !marketError && marketLoaded && marketTags.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setMarketTagMenu(v => !v)}
                            aria-haspopup="dialog"
                            aria-expanded={marketTagMenu}
                            aria-controls={marketTagMenu ? "market-filter-panel" : undefined}
                            className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center justify-center gap-1.5 pf-fs-13 font-medium tracking-tight active:scale-[0.98] transition-all cursor-pointer ${
                              marketTagsSelected.length > 0
                                ? "border-[var(--pf-primary-25)] bg-[var(--pf-primary-5)] text-[var(--pf-primary)]"
                                : "border-[var(--pf-control-bd)] bg-[var(--pf-control-bg)] text-[var(--pf-ink)]"
                            }`}
                          >
                            <span className="truncate">{tagLabel}</span>
                            <CaretDown
                              className={`w-3.5 h-3.5 stroke-[2] shrink-0 transition-transform duration-200 ${
                                marketTagsSelected.length > 0
                                  ? "text-[var(--pf-primary)]"
                                  : "text-[var(--pf-i-30)]"
                              } ${marketTagMenu ? "rotate-180" : ""}`}
                            />
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => setMarketAppCatMenu(v => !v)}
                          aria-haspopup="dialog"
                          aria-expanded={marketAppCatMenu}
                          aria-controls={marketAppCatMenu ? "market-filter-panel" : undefined}
                          className={`shrink-0 h-9 px-3.5 rounded-full border flex items-center justify-center gap-1.5 pf-fs-13 font-medium tracking-tight active:scale-[0.98] transition-all cursor-pointer ${
                            marketAppCat
                              ? "border-[var(--pf-primary-25)] bg-[var(--pf-primary-5)] text-[var(--pf-primary)]"
                              : "border-[var(--pf-control-bd)] bg-[var(--pf-control-bg)] text-[var(--pf-ink)]"
                          }`}
                        >
                          <span className="truncate">{marketAppCat ?? "全部"}</span>
                          <CaretDown
                            className={`w-3.5 h-3.5 stroke-[2] shrink-0 transition-transform duration-200 ${
                              marketAppCat ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-30)]"
                            } ${marketAppCatMenu ? "rotate-180" : ""}`}
                          />
                        </button>
                      )}

                      {marketMode === "watchface" &&
                        !marketError &&
                        marketLoaded &&
                        marketTagMenu &&
                        marketTags.length > 0 && (
                        <MarketFilterPopover anchor={marketTagWrapRef} label="筛选表盘" onClose={closeMarketFilters}>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleMarketTag(null)}
                              className={`h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap transition-colors active:scale-95 cursor-pointer ${
                                marketTagsSelected.length === 0
                                  ? "bg-[var(--pf-primary-solid)] text-white"
                                  : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                              }`}
                            >
                              全部
                            </button>
                            {marketTags.map(tag => {
                              const active = marketTagsSelected.includes(tag);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() => toggleMarketTag(tag)}
                                  className={`h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap transition-colors active:scale-95 cursor-pointer ${
                                    active
                                      ? "bg-[var(--pf-primary-solid)] text-white"
                                      : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                                  }`}
                                >
                                  {tag}
                                </button>
                              );
                            })}
                            {marketTagsSelected.length > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleMarketTag(null)}
                                className="h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap border border-[var(--pf-bd-10)] text-[var(--pf-i-55)] transition-colors active:scale-95 cursor-pointer"
                              >
                                重置
                              </button>
                            )}
                          </div>
                        </MarketFilterPopover>
                      )}

                      {/* 快应用分类浮层：全部 / 工具 / 游戏 / 其他 */}
                      {marketMode === "quickapp" && marketAppCatMenu && (
                        <MarketFilterPopover anchor={marketTagWrapRef} label="筛选快应用" compact onClose={closeMarketFilters}>
                          <div className="flex items-center gap-1.5">
                            {(["全部", "工具", "游戏", "其他"] as const).map(cat => {
                              const active = cat === "全部" ? marketAppCat === null : marketAppCat === cat;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => {
                                    setMarketAppCat(cat === "全部" ? null : cat);
                                    setMarketAppCatMenu(false);
                                  }}
                                  className={`h-8 px-3 rounded-full pf-fs-12 font-medium whitespace-nowrap transition-colors active:scale-95 cursor-pointer ${
                                    active
                                      ? "bg-[var(--pf-primary-solid)] text-white"
                                      : "bg-[var(--pf-bg-4)] text-[var(--pf-i-60)]"
                                  }`}
                                >
                                  {cat}
                                </button>
                              );
                            })}
                          </div>
                        </MarketFilterPopover>
                      )}
                    </div>

                  {/* Banner：后台配置，滑动切换；点它去付费表盘（或后台填的链接）—— 只在表盘分类显示 */}
                  {marketMode === "watchface" && marketBanners.length > 0 && (
                    <div className="mb-6">
                      <div
                        ref={marketBannerRef}
                        onScroll={() => {
                          const el = marketBannerRef.current;
                          if (!el) return;
                          const step = el.clientWidth + 12;
                          setMarketBannerIndex(
                            Math.max(0, Math.min(marketBanners.length - 1, Math.round(el.scrollLeft / step)))
                          );
                        }}
                        data-rb="x" className="flex gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory"
                      >
                        {marketBanners.map(b => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={e => openMarketBanner(e, b)}
                            className="shrink-0 w-full snap-center rounded-3xl overflow-hidden bg-[var(--pf-bg-5)] cursor-pointer active:scale-[0.99] transition-transform"
                          >
                            <div className="w-full aspect-[2.35/1]">
                              <img
                                src={b.imageUrl}
                                alt=""
                                loading="lazy"
                                className="w-full h-full block object-cover"
                              />
                            </div>
                          </button>
                        ))}
                      </div>
                      {marketBanners.length > 1 && (
                        <div className="flex justify-center items-center gap-1.5 mt-2.5">
                          {marketBanners.map((b, i) => (
                            <span
                              key={b.id}
                              className={`h-1.5 rounded-full transition-all duration-200 ${
                                i === marketBannerIndex ? "w-4 bg-[var(--pf-primary-solid)]" : "w-1.5 bg-[var(--pf-bg-15)]"
                              }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* —— 快应用：一行一个卡片，整卡点进详情，右侧按钮单独安装 —— */}
                  {marketMode === "quickapp" && (
                    <>
                      {marketAppsLoading && !marketAppsLoaded && (
                        <p className="pf-fs-13 font-medium text-[var(--pf-i-40)] text-center py-10">正在加载…</p>
                      )}

                      {marketAppsError && (
                        <div className="px-1 py-8 text-center">
                          <p className="pf-fs-13 font-medium text-[var(--pf-danger)]">{marketAppsError}</p>
                          <button
                            type="button"
                            onClick={() => void loadMarketApps()}
                            className="mt-3 h-[40px] px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all cursor-pointer"
                          >
                            重试
                          </button>
                        </div>
                      )}

                      {!marketAppsError && marketAppsLoaded && filteredMarketApps.length === 0 && (
                        <div className="py-16 text-center">
                          <p className="pf-fs-16 font-medium text-[var(--pf-i-40)]">
                            {marketAppQuery.trim()
                              ? "没有找到相关快应用"
                              : marketAppCat
                                ? "该分类暂无快应用"
                                : "这台设备暂时没有可装的快应用"}
                          </p>
                          {!!marketAppCat && !marketAppQuery.trim() && (
                            <button
                              type="button"
                              onClick={() => {
                                setMarketAppCat(null);
                                setMarketAppCatMenu(false);
                              }}
                              className="mt-4 h-[40px] px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all cursor-pointer"
                            >
                              查看全部
                            </button>
                          )}
                        </div>
                      )}

                      {!marketAppsError && filteredMarketApps.length > 0 && (
                        <div className="flex flex-col">
                          {filteredMarketApps.map(app => {
                            const uninstalling = uninstallingId === app.id;
                            return (
                            <div
                              key={app.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => openMarketFace(app)}
                              className="w-full flex items-center gap-4 py-3.5 text-left active:opacity-60 transition-opacity cursor-pointer"
                            >
                              <AppIconFrame src={app.coverUrl} size={56} />
                              <div className="flex-1 min-w-0">
                                <div className="pf-fs-17 font-semibold text-[var(--pf-ink)] truncate">
                                  {app.name}
                                </div>
                                {marketAppBrief(app.description) && (
                                  <div
                                    className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1 leading-snug"
                                    style={{
                                      display: "-webkit-box",
                                      WebkitLineClamp: 2,
                                      WebkitBoxOrient: "vertical",
                                      overflow: "hidden"
                                    } as React.CSSProperties}
                                  >
                                    {marketAppBrief(app.description)}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={uninstalling}
                                onClick={e => {
                                  e.stopPropagation();
                                  // 已安装且没有更新 → 卸载（先确认）；有更新 → 更新；没装 → 安装
                                  if (app.installed && !app.has_update) requestUninstallMarketApp(app);
                                  else startMarketInstall(app);
                                }}
                                className={`shrink-0 w-[76px] h-9 rounded-full pf-fs-13 active:scale-95 transition-all cursor-pointer flex items-center justify-center disabled:opacity-60 disabled:active:scale-100 ${
                                  app.installed && !app.has_update
                                    ? "bg-[var(--pf-bg-6)] text-[var(--pf-i-45)] font-medium"
                                    : "bg-[var(--pf-primary-solid)] text-white font-semibold"
                                }`}
                              >
                                {uninstalling
                                  ? "卸载中"
                                  : app.installed
                                    ? app.has_update
                                      ? "更新"
                                      : "卸载"
                                    : "安装"}
                              </button>
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {marketMode === "watchface" && (
                    <>
                  {marketLoading && !marketLoaded && (
                    <p className="pf-fs-13 font-medium text-[var(--pf-i-40)] text-center py-10">正在加载…</p>
                  )}

                  {marketError && (
                    <div className="px-1 py-8 text-center">
                      <p className="pf-fs-13 font-medium text-[var(--pf-danger)]">{marketError}</p>
                      <button
                        type="button"
                        onClick={() => void loadMarket()}
                        className="mt-3 h-[40px] px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all cursor-pointer"
                      >
                        重试
                      </button>
                    </div>
                  )}

                  {!marketError && marketLoaded && filteredMarketFaces.length === 0 && (
                    <div className="py-16 text-center">
                      <p className="pf-fs-16 font-medium text-[var(--pf-i-40)]">
                        {marketQuery.trim()
                          ? "没有找到相关表盘"
                          : marketTagsSelected.length >= 2
                            ? "所选标签下还没有表盘"
                            : marketTagsSelected.length === 1
                              ? "这个标签下还没有表盘"
                              : "还没有适配这台设备的表盘"}
                      </p>
                    </div>
                  )}

                  {!marketError && filteredMarketFaces.length > 0 && (
                    <>
                      <div ref={marketGridRef} className="grid grid-cols-3 gap-x-3 gap-y-5">
                        {filteredMarketFaces.map(face => {
                          // 一排 3 个、没有白卡：预览按「高 200 的自然宽度」算，列宽放不下就等比缩
                          const naturalW = Math.max(
                            1,
                            Math.round((face.screen[0] * PREVIEW_MAX_H) / face.screen[1])
                          );
                          const previewW =
                            marketCardInnerW > 0 ? Math.min(naturalW, marketCardInnerW) : naturalW;
                          const previewH = Math.max(
                            1,
                            Math.round((previewW * face.screen[1]) / face.screen[0])
                          );
                          const imgScale = previewImageScale(face.screen);
                          const ownedPaid = findOwnedPaidForMarketFace(face, paidProducts);
                          return (
                            <button
                              key={face.id}
                              type="button"
                              onClick={() => openMarketFace(face)}
                              className="pf-market-item min-w-0 flex flex-col items-center text-center cursor-pointer active:scale-[0.97] transition-transform"
                            >
                              <DialPreviewFrame
                                screen={face.screen}
                                width={previewW}
                                height={previewH}
                                className="shrink-0"
                              >
                                <img
                                  src={face.coverUrl}
                                  alt=""
                                  width={previewW}
                                  height={previewH}
                                  loading="lazy"
                                  decoding="async"
                                  style={imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined}
                                  className="w-full h-full block"
                                />
                                {face.has_update && (
                                  <span className="absolute top-1 right-1 h-5 px-1.5 rounded-full bg-[var(--pf-card)] pf-card-border pf-fs-10 font-medium text-[var(--pf-amber)] shadow-[0_1px_3px_rgba(0,0,0,0.10)] flex items-center z-10">
                                    可更新
                                  </span>
                                )}
                              </DialPreviewFrame>
                              <div className="mt-2 w-full pf-fs-14 font-semibold text-[var(--pf-ink)] leading-snug truncate">
                                {face.name}
                              </div>
                              <MarketCardPrice face={face} ownedPaid={ownedPaid} memberTier={memberTier} />
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                    </>
                  )}
                </div>
                );
              })()}

              {/* Tab 3: 管理 */}
              {activeTab === "manage" && (() => {
                /** 可编辑：非 Lua、非 vivo，且有本机留档（视频作品有自己的工程） */
                const isDialEditable = (d: InstalledDial) =>
                  !luaIds.current[d.id] &&
                  selectedDevice.brand !== "vivo" &&
                  (!invoke || !!archivedIds.current[d.id] || !!videoDialProjects[d.id]);
                const currentDial = dials.find(d => d.isCurrent) || null;
                const otherDials = dials.filter(d => d.id !== currentDial?.id);
                // 「我的表盘」严格只放可编辑表盘：不可编辑的一律沉到下方紧凑列表
                const galleryDials = otherDials.filter(d => isDialEditable(d));
                const compactDials = otherDials.filter(d => !isDialEditable(d));
                /**
                 * 管理页自己的实时设备屏幕：型号/名称能推算就立刻用新规格，
                 * 否则用已加载留档预览的真实宽高，再兜底集市规格 / 演示屏。
                 * 不读编辑页的 canvasScreen，避免切换设备时沿用旧设备比例。
                 */
                const manageBaseScreen: ScreenInfo = (() => {
                  const inferred = inferDeviceScreen({
                    model: connected.current.model || selectedDevice.model,
                    name: selectedDevice.name
                  });
                  if (inferred) return inferred;
                  const addr = connected.current.addr || selectedDevice.id || "";
                  for (const d of dials) {
                    const entry = archivePreviews[`${addr}:${d.id}`] || archivePreviews[d.id];
                    if (entry && entry.width > 0 && entry.height > 0) {
                      return screenInfoFromSize(entry.width, entry.height);
                    }
                  }
                  if (marketScreen && marketScreen[0] > 0 && marketScreen[1] > 0) {
                    return screenInfoFromSize(marketScreen[0], marketScreen[1]);
                  }
                  return DEMO_SCREEN;
                })();
                const manageFallbackScreen: [number, number] = [
                  manageBaseScreen.width,
                  manageBaseScreen.height
                ];
                /** 主舞台按当前主表盘的真实规格走，居中更大气 */
                const heroScreenTuple = currentDial
                  ? getManageDialScreen(currentDial, manageFallbackScreen)
                  : manageFallbackScreen;
                const heroScreen = screenInfoFromSize(heroScreenTuple[0], heroScreenTuple[1]);
                const heroFrame = frameSizeFor(heroScreen, 108, 144);
                const heroImgScale = previewImageScale(heroScreenTuple);
                const hasUpdate = (d: InstalledDial) =>
                  paidUpdateDials.has(d.id) || marketUpdateDials.has(d.id);
                /** 「可更新」橙色胶囊：顶卡、画廊、紧凑行共用 */
                const renderUpdatePill = (d: InstalledDial) => {
                  if (paidUpdateDials.has(d.id)) {
                    return (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          const hit = paidUpdateDials.get(d.id);
                          if (hit) runPaidInstall(hit.product, hit.variant);
                        }}
                        className="shrink-0 whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-0.5 cursor-pointer active:scale-95 transition-all"
                      >
                        可更新
                      </button>
                    );
                  }
                  if (marketUpdateDials.has(d.id)) {
                    return (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          const hit = marketUpdateDials.get(d.id);
                          if (hit) startMarketInstall(hit);
                        }}
                        className="shrink-0 whitespace-nowrap pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-0.5 cursor-pointer active:scale-95 transition-all"
                      >
                        可更新
                      </button>
                    );
                  }
                  return null;
                };
                /** 主卡与画廊共用的真实预览图（视频作品再补一层透明时间叠层） */
                const renderPreview = (d: InstalledDial, imgScale: number) => {
                  const src = getManageDialPreview(d);
                  const overlay = getManageDialOverlay(d);
                  if (!src) {
                    return (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <Watch className="w-7 h-7 text-white/30" />
                      </div>
                    );
                  }
                  return (
                    <>
                      <img
                        src={src}
                        alt={d.name}
                        draggable={false}
                        className="absolute inset-0 w-full h-full object-cover"
                        style={imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined}
                      />
                      {overlay && (
                        <img
                          src={overlay}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
                          style={imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined}
                        />
                      )}
                    </>
                  );
                };
                /** 长按表盘：在元素下方弹出操作菜单（450ms，移动超过 8px 取消） */
                const openDialMenuAtRect = (dial: InstalledDial, r: DOMRect) => {
                  const MENU_W = 144;
                  const MENU_H = 132;
                  const gap = 8;
                  setActionSheetPos({
                    left: Math.max(gap, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - gap)),
                    top:
                      r.bottom + 4 + MENU_H > window.innerHeight - gap
                        ? Math.max(gap, r.top - MENU_H - 4)
                        : r.bottom + 4
                  });
                  setActiveActionSheetDial(dial);
                };
                const cancelDialLongPress = () => {
                  if (manageLongPressRef.current !== null) {
                    window.clearTimeout(manageLongPressRef.current);
                    manageLongPressRef.current = null;
                  }
                  manageLongPressStartRef.current = null;
                };
                const startDialLongPress = (
                  e: React.PointerEvent<HTMLDivElement>,
                  dial: InstalledDial
                ) => {
                  if (manageEditing) return;
                  manageLongPressedRef.current = false;
                  manageLongPressStartRef.current = { x: e.clientX, y: e.clientY };
                  const el = e.currentTarget;
                  if (manageLongPressRef.current !== null) {
                    window.clearTimeout(manageLongPressRef.current);
                  }
                  manageLongPressRef.current = window.setTimeout(() => {
                    manageLongPressRef.current = null;
                    manageLongPressedRef.current = true;
                    openDialMenuAtRect(dial, el.getBoundingClientRect());
                  }, 450);
                };
                const moveDialLongPress = (e: React.PointerEvent<HTMLDivElement>) => {
                  const start = manageLongPressStartRef.current;
                  if (!start) return;
                  if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) {
                    cancelDialLongPress();
                  }
                };
                const refetchDials = () => {
                  if (invoke && connected.current.addr) void refreshDials(connected.current.addr);
                };
                return (
                  <div key="tab-manage" ref={tabManageScroll.ref} onScroll={e => {
                    tabManageScroll.onScroll(e);
                    handleTabScroll(e);
                  }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col overflow-y-auto no-scrollbar px-4 safe-top-tab pb-24">
                    {/* 顶行：与其他一级页完全同款的大标题（60px 高、文字顶对齐、左边距 32px） */}
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big h-[60px] shrink-0 pl-4 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none whitespace-nowrap"
                    >
                      {TAB_TITLES.manage}
                    </h1>

                    {!isDeviceConnected ? (
                      <div className="flex-1 flex flex-col items-center justify-center gap-3 py-12">
                        {/* 状态只展示不可点：唯一的操作是下面那颗按钮，避免两个入口打架 */}
                        <div className="inline-flex items-center gap-2 pf-fs-15 font-medium text-[var(--pf-i-55)]">
                          {linkRetrying ? (
                            <CircleNotch className="w-4 h-4 animate-spin" />
                          ) : (
                            <Watch className="w-4 h-4" weight="duotone" />
                          )}
                          <span>{linkRetrying ? "正在自动重连" : "未连接设备"}</span>
                        </div>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)]">
                          {linkRetrying ? "正在自动重连，稍等一下" : "请连接设备后再查看表盘列表"}
                        </p>
                        <button
                          type="button"
                          onClick={openDeviceDrawer}
                          className={
                            linkRetrying
                              ? "h-10 px-5 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                              : "h-10 px-5 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-13 font-semibold active:scale-95 transition-all cursor-pointer"
                          }
                        >
                          {linkRetrying ? "手动切换设备" : "连接设备"}
                        </button>
                      </div>
                    ) : (
                      <div className={`transition-opacity duration-300 ${isDeviceSwitchingAnim ? "opacity-75" : "opacity-100"}`}>
                        {/* 区块 1：无白卡，左侧定宽居中表盘舞台 + 右侧等高设备信息列。
                            原来整组重心偏左：左侧内边距 4px → 20px，整组右移 16px。
                            舞台定宽居中会自带一圈空白，信息列离预览图太远：
                            舞台 44% → 43% 并把信息列的 pl-3 收平，整块左移约 14px。 */}
                        <div className="flex items-center pl-5 pr-1 pt-2 pb-7">
                          <div className="w-[43%] shrink-0 flex items-center justify-center">
                            <DialPreviewFrame
                              screen={heroScreenTuple}
                              width={heroFrame.w}
                              height={heroFrame.h}
                              innerClassName="bg-[#181B22]"
                              className={`shrink-0 ${currentDial && isDialEditable(currentDial) ? "cursor-pointer active:scale-[0.97] transition-transform" : ""}`}
                              onClick={() => {
                                if (currentDial && isDialEditable(currentDial)) handleOpenDialEdit(currentDial);
                              }}
                            >
                              {currentDial ? (
                                renderPreview(currentDial, heroImgScale)
                              ) : (
                                <div className="absolute inset-0 flex items-center justify-center">
                                  <Watch className="w-8 h-8 text-white/25" />
                                </div>
                              )}
                            </DialPreviewFrame>
                          </div>

                          <div className="flex-1 min-w-0 flex flex-col items-start justify-center">
                            <button
                              type="button"
                              onClick={openDeviceDrawer}
                              className={`inline-flex items-center gap-1.5 max-w-full cursor-pointer active:opacity-70 transition-opacity ${
                                isDeviceSwitchingAnim ? "opacity-60" : ""
                              }`}
                            >
                              <span className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug whitespace-nowrap">
                                {formatCleanDeviceName(selectedDevice.name, connected.current.model || selectedDevice.model)}
                              </span>
                              <CaretDown weight="fill" className="w-3.5 h-3.5 text-[var(--pf-ink)] shrink-0" />
                            </button>

                            <div className="mt-1.5 flex items-center gap-2.5 pf-fs-13 font-normal text-[var(--pf-i-50)] leading-snug">
                              <span>{linkRetrying ? "重连中" : "已连接"}</span>
                              <span>电量 {fmtBattery(selectedDevice.battery)}%</span>
                            </div>

                            {currentDial && (
                              <div className="mt-1 flex items-center gap-1.5 max-w-full pf-fs-13 font-normal text-[var(--pf-i-50)] leading-snug">
                                <span className="truncate">{currentDial.name}</span>
                                {renderUpdatePill(currentDial)}
                              </div>
                            )}

                            {dials.length === 0 ? (
                              <button
                                type="button"
                                onClick={refetchDials}
                                className="mt-4 h-9 px-5 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-75)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                              >
                                刷新表盘列表
                              </button>
                            ) : currentDial && isDialEditable(currentDial) ? (
                              <div className="mt-4 flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleOpenDialEdit(currentDial)}
                                  className="h-9 px-6 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-14 font-medium active:scale-95 transition-all cursor-pointer"
                                >
                                  编辑表盘
                                </button>
                                <button
                                  type="button"
                                  onClick={e => openDialActionMenu(e, currentDial)}
                                  aria-label="更多操作"
                                  className="w-9 h-9 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-50)] hover:bg-[var(--pf-bg-10)] flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                                >
                                  <DotsThree className="w-5 h-5" weight="bold" />
                                </button>
                              </div>
                            ) : currentDial ? (
                              <button
                                type="button"
                                onClick={e => openDialActionMenu(e, currentDial)}
                                className="mt-4 h-9 px-5 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-65)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                              >
                                更多操作
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {/* 区块 2：我的表盘（白色圆角卡片，只放可编辑表盘） */}
                        {galleryDials.length > 0 && (
                          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                            <div className="flex items-center justify-between mb-3.5 px-0.5">
                              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">我的表盘</h3>
                              <button
                                type="button"
                                onClick={() => {
                                  cancelDialLongPress();
                                  manageLongPressedRef.current = false;
                                  setManageEditing(v => !v);
                                }}
                                className={`px-3 h-[30px] rounded-full pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer ${
                                  manageEditing
                                    ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                                    : "bg-[var(--pf-bg-5)] text-[var(--pf-i-65)] hover:bg-[var(--pf-bg-10)]"
                                }`}
                              >
                                {manageEditing ? "完成" : "管理"}
                              </button>
                            </div>
                            <div className="grid grid-cols-3 gap-x-3 gap-y-4 justify-items-center">
                              {galleryDials.map(dial => {
                                const gTuple = getManageDialScreen(dial, manageFallbackScreen);
                                const gScreen = screenInfoFromSize(gTuple[0], gTuple[1]);
                                const gFrame = frameSizeFor(gScreen, 92, 130);
                                const gImgScale = previewImageScale(gTuple);
                                return (
                                <div key={dial.id} className="w-full min-w-0 flex flex-col items-center">
                                  <div className="relative">
                                    <DialPreviewFrame
                                      screen={gTuple}
                                      width={gFrame.w}
                                      height={gFrame.h}
                                      innerClassName="bg-[#181B22]"
                                      className="cursor-pointer active:scale-[0.96] transition-transform select-none"
                                      onPointerDown={e => startDialLongPress(e, dial)}
                                      onPointerMove={moveDialLongPress}
                                      onPointerUp={cancelDialLongPress}
                                      onPointerCancel={cancelDialLongPress}
                                      onPointerLeave={cancelDialLongPress}
                                      onClick={() => {
                                        if (manageLongPressedRef.current) {
                                          manageLongPressedRef.current = false;
                                          return;
                                        }
                                        if (!manageEditing) handleOpenDialEdit(dial);
                                      }}
                                    >
                                      {renderPreview(dial, gImgScale)}
                                    </DialPreviewFrame>
                                    {!manageEditing && hasUpdate(dial) && (
                                      <div className="absolute -top-1.5 -right-1.5">
                                        {renderUpdatePill(dial)}
                                      </div>
                                    )}
                                    {manageEditing && (
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          requestUninstallDial(dial);
                                        }}
                                        aria-label="卸载表盘"
                                        className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-[var(--pf-danger-solid)] text-white flex items-center justify-center shadow-sm active:scale-90 cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" weight="bold" />
                                      </button>
                                    )}
                                  </div>
                                  <div className="mt-2 w-full px-0.5 text-center pf-fs-12 font-semibold text-[var(--pf-ink)] leading-snug line-clamp-2">
                                    {dial.name}
                                  </div>
                                  {manageEditing && (
                                    <button
                                      type="button"
                                      onClick={() => handleSetCurrentDial(dial)}
                                      className="mt-1.5 h-6 px-3 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-70)] pf-fs-11 font-medium active:scale-95 cursor-pointer"
                                    >
                                      启用
                                    </button>
                                  )}
                                </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* 区块 2.5：我的快应用（展示当前连接设备已安装的快应用，单行列表风格与「其他表盘」一致） */}
                        <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                          <div className="px-4 pt-3.5 pb-2 flex items-baseline justify-between">
                            <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)]">我的快应用</h3>
                          </div>
                          {quickAppsLoading && quickApps.length === 0 ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] flex items-center gap-2 pf-fs-13 text-[var(--pf-i-40)]">
                              <CircleNotch className="w-4 h-4 animate-spin" />
                              <span>正在读取已安装快应用</span>
                            </div>
                          ) : quickApps.length === 0 ? (
                            <div className="px-4 py-4 border-t border-[var(--pf-bd-5)] pf-fs-13 font-normal text-[var(--pf-i-35)]">
                              暂无已安装的快应用
                            </div>
                          ) : (
                            quickApps.map(app => {
                              const busy = uninstallingQuickAppPkg === app.packageName;
                              return (
                                <div
                                  key={app.packageName}
                                  className="px-4 py-3 flex items-center justify-between gap-3 border-t border-[var(--pf-bd-5)]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] truncate">
                                      {app.name}
                                    </div>
                                    {app.version ? (
                                      <div className="pf-fs-11 text-[var(--pf-i-35)] mt-0.5 truncate">
                                        v{app.version}
                                      </div>
                                    ) : null}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setUninstallConfirmApp(app)}
                                    className="h-7 px-3 rounded-full bg-[var(--pf-danger-10)] text-[var(--pf-danger)] pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                                  >
                                    {busy ? "卸载中" : "卸载"}
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>

                        {/* 区块 3：其他表盘（不可编辑表盘统一沉底，独立白卡） */}
                        {compactDials.length > 0 && (
                          <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4">
                            <div className="px-4 pt-3.5 pb-2 flex items-baseline justify-between">
                              <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)]">其他表盘</h3>
                            </div>
                            {compactDials.map(dial => (
                              <div
                                key={dial.id}
                                className="px-4 py-3 flex items-center justify-between gap-3 border-t border-[var(--pf-bd-5)]"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] truncate">
                                    {dial.name}
                                  </div>
                                  <div className="pf-fs-11 text-[var(--pf-i-35)] mt-0.5">
                                    {luaIds.current[dial.id]
                                      ? "暂不支持编辑"
                                      : selectedDevice.brand === "vivo"
                                        ? "已安装"
                                        : "不支持编辑"}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {renderUpdatePill(dial)}
                                  <button
                                    type="button"
                                    onClick={e => openDialActionMenu(e, dial)}
                                    aria-label="更多操作"
                                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--pf-i-30)] hover:bg-[var(--pf-bg-5)] active:scale-95 cursor-pointer"
                                  >
                                    <DotsThree className="w-5 h-5 stroke-[2]" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSetCurrentDial(dial)}
                                    className="h-7 px-3 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-70)] pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer"
                                  >
                                    启用
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Tab 3: 设置（极简纯列表页） */}
              {activeTab === "settings" && (
                <div key="tab-settings" ref={tabSettingsScroll.ref} onScroll={e => {
                  tabSettingsScroll.onScroll(e);
                  handleTabScroll(e);
                }} data-rb="y" data-rb-always="1" data-rb-tab="1" className="page-enter-anim flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 safe-top-tab pb-24">
                  <div>
                    {/* 大标题回归滚动流：1:1 跟手滚出顶栏，短页不折叠 */}
                    <h1
                      ref={collapseTitleRef}
                      className="pf-title-big h-[60px] shrink-0 pl-2 pf-fs-32 font-bold text-[var(--pf-ink)] tracking-tight leading-none"
                    >
                      {TAB_TITLES.settings}
                    </h1>

                    {/* 使用指引（4 步上手）：做成与「安装已购表盘」同尺寸的大卡，第一眼就能看到 */}
                    <div className="mb-3">
                      <button
                        type="button"
                        onClick={openOnboardingGuide}
                        className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-6 shadow-[0_1px_3px_rgba(0,0,0,0.02)] active:scale-[0.97] transition-all duration-200 cursor-pointer group flex flex-col justify-between min-h-[168px]"
                      >
                        <div>
                          <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight leading-tight">
                            使用指引
                          </h2>
                          <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5">
                            4 步把已购表盘装上设备
                          </p>
                        </div>
                        <div className="flex justify-end">
                          <span className="w-8 h-8 rounded-full bg-[var(--pf-bg-4)] text-[var(--pf-i-30)] flex items-center justify-center group-hover:bg-[var(--pf-bg-6)] group-hover:translate-x-0.5 transition-all">
                            <CaretRight className="w-4 h-4" />
                          </span>
                        </div>
                      </button>
                    </div>

                    {/* 账号：二级页（爱发电账号 / 小米账号 / 退出登录） */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("settings/account")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="8" r="4" />
                              <path d="M4 21a8 8 0 0 1 16 0" />
                            </svg>
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              账号
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                              {paidBound
                                ? userProfile.nickname
                                  ? "爱发电、小米已绑定"
                                  : "爱发电已绑定"
                                : userProfile.nickname
                                  ? "爱发电未绑定"
                                  : "绑定爱发电，同步已购表盘"}
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>

                    {/* 设备与连接：二级页（当前设备 / 重新导入 / 后台保持连接） */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("settings/device")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <Watch className="w-5 h-5 stroke-[2]" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              设备与连接
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                              {isDeviceConnected
                                ? `已连接：${selectedDevice.name}`
                                : linkRetrying
                                  ? `重连中：${selectedDevice.name}`
                                  : "未连接"}
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>

                    {/* 个性化：外观 / 字号 / 本地资源安装 */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("settings/appearance")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <Palette className="w-5 h-5 stroke-[2]" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              个性化
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5 truncate">
                              主题、字号、本地安装
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>

                    {/* 关于应用 */}
                    <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                      <button
                        type="button"
                        onClick={() => pushRoute("about")}
                        className="w-full py-[15px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                            <Info className="w-5 h-5 stroke-[2]" />
                          </div>
                          <div className="min-w-0">
                            <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                              关于应用
                            </h4>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                              检查更新与联系开发者
                            </p>
                          </div>
                        </div>
                        <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-45)] transition-colors" />
                      </button>
                    </div>

                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3.39 设置 › 个性化（二级页）：外观 / 字号 / 本地资源安装 */}
          {currentStep === "settings_appearance" && (
            <div data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 pb-10 subpage-top">
              <div>

                {/* 外观：跟随系统 / 深色 / 浅色 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)] mt-5">
                  <div className="px-5 pt-3 pb-2">
                    <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">外观</h2>
                  </div>
                  {([
                    { key: "system", label: "跟随系统" },
                    { key: "dark", label: "深色" },
                    { key: "light", label: "浅色" }
                  ] as const).map(row => (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => changeThemeMode(row.key)}
                      className="w-full px-5 py-[12px] flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <span className="pf-fs-15 font-medium text-[var(--pf-ink)]">{row.label}</span>
                      {themeMode === row.key && (
                        <Check className="w-5 h-5 shrink-0 text-[var(--pf-primary)] stroke-[2.4]" />
                      )}
                    </button>
                  ))}
                </div>

                {/* 字号 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)] mt-3">
                  <div className="px-5 pt-3 pb-2">
                    <h2 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">字号</h2>
                  </div>
                  {([
                    { key: "small", label: "小" },
                    { key: "standard", label: "标准" },
                    { key: "large", label: "大" }
                  ] as const).map(row => (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => changeFontSizeMode(row.key)}
                      className="w-full px-5 py-[12px] flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <span className="pf-fs-15 font-medium text-[var(--pf-ink)]">{row.label}</span>
                      {fontSizeMode === row.key && (
                        <Check className="w-5 h-5 shrink-0 text-[var(--pf-primary)] stroke-[2.4]" />
                      )}
                    </button>
                  ))}
                </div>

                {/* 本地资源安装：开关（原设置页那一组，挪到这里） */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)] mt-3">
                  <div className="px-5 py-[12px] flex items-center justify-between">
                    <div className="pr-3 min-w-0">
                      <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                        本地资源安装
                      </h4>
                      <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                        开启后首页底部显示本地文件安装入口
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !enableLocalInstall;
                        setEnableLocalInstall(next);
                        storeFlag("panfang.enableLocalInstall", next);
                      }}
                      className={`w-[52px] h-[30px] rounded-full p-1 transition-colors duration-200 cursor-pointer flex items-center shrink-0 ${
                        enableLocalInstall ? "bg-[var(--pf-ok-solid)]" : "bg-[var(--pf-bg-10)]"
                      }`}
                    >
                      <div
                        className={`w-[22px] h-[22px] rounded-full bg-white shadow-xs transition-transform duration-200 ${
                          enableLocalInstall ? "translate-x-[22px]" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3.4 设置 › 账号（二级页）：爱发电账号 / 小米账号 / 退出登录 */}
          {currentStep === "settings_account" && (
            <div ref={settingsAccountScroll.ref} onScroll={settingsAccountScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 pb-10 subpage-top">
              <div>

                {/* ① 爱发电账号：所有用户都要绑，放在最上面、做得最醒目（用户 2026-11-15 要求）。
                    买家报障时截这一张图，卖家就能把人对上。 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                  <div className="px-5 pt-6 pb-5">
                    <div className="flex items-center gap-2.5">
                      {/* 爱发电 brand 图标（Figma 里画的真商标：紫底 + 白色 logo） */}
                      <img
                        src={afdianIcon}
                        alt=""
                        className="w-8 h-8 shrink-0 rounded-xl"
                      />
                      <p className="pf-fs-13 font-medium text-[var(--pf-i-40)]">爱发电账号</p>
                    </div>
                    {paidBound ? (
                      <>
                        <p className="pf-fs-22 font-bold text-[var(--pf-ink)] mt-3 truncate">
                          {paidAfdianName || "已绑定"}
                        </p>
                        {/* 昵称可能重名、也可能是空的，唯一的这个才是卖家能查的 */}
                        {(paidAfdianId || paidDisplay) && (
                          <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-1 break-all">
                            爱发电 ID {paidAfdianId || `…${paidDisplay}`}
                          </p>
                        )}
                        <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-1">
                          买过的表盘都会同步到这里
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="pf-fs-22 font-bold text-[var(--pf-ink)] mt-3">未绑定</p>
                        <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-1">
                          绑定后同步你在爱发电买过的表盘
                        </p>
                      </>
                    )}
                  </div>
                  <div
                    className={`border-t border-[var(--pf-bd-5)] ${
                      paidBound ? "grid grid-cols-2 divide-x divide-[var(--pf-bd-5)]" : ""
                    }`}
                  >
                    {paidBound ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setPaidAccountConfirm("switch")}
                          className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                        >
                          重新绑定
                        </button>
                        <button
                          type="button"
                          onClick={() => setPaidAccountConfirm("logout")}
                          className="py-3.5 pf-fs-16 font-medium text-[var(--pf-danger)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                        >
                          退出绑定
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => goPaidBindPage()}
                        className="w-full py-3.5 pf-fs-16 font-semibold text-[var(--pf-primary)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                      >
                        绑定爱发电账号
                      </button>
                    )}
                  </div>
                </div>

                {/* ② 小米账号（可选）：只为连接小米设备。放在爱发电下面、做成紧凑卡，
                    vivo 用户不会误以为「必须登录小米账号」（用户 2026-11-15 反馈）。 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                  <div className="px-5 pt-4 pb-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="w-7 h-7 shrink-0 rounded-lg bg-[var(--pf-bg-5)] flex items-center justify-center">
                        <User className="w-4 h-4 text-[var(--pf-i-45)] stroke-[2]" />
                      </div>
                      <p className="pf-fs-13 font-medium text-[var(--pf-i-40)]">小米账号</p>
                      <span className="ml-auto pf-fs-12 font-medium text-[var(--pf-i-25)]">可选</span>
                    </div>
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] mt-2 truncate">
                      {userProfile.nickname || "未登录"}
                    </p>
                    {/* 小米 ID：卖家在订单表里就是按这个（miUserId）认人的 */}
                    {miUserId && (
                      <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-0.5 break-all">
                        小米 ID {miUserId}
                      </p>
                    )}
                    {!userProfile.nickname && (
                      <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-0.5">
                        仅连接小米手环 / 手表时需要
                      </p>
                    )}
                  </div>
                  {userProfile.nickname ? (
                    <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                      <button
                        type="button"
                        onClick={() => pushRoute("login")} // 登录页压在账号页上，返回能回账号页
                        className="py-3 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                      >
                        切换账号
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLogoutConfirm(true)}
                        className="py-3 pf-fs-16 font-medium text-[var(--pf-danger)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                      >
                        退出登录
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => pushRoute("login")}
                      className="w-full py-3 pf-fs-16 font-semibold text-[var(--pf-primary)] border-t border-[var(--pf-bd-5)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                    >
                      去登录小米账号
                    </button>
                  )}
                </div>

                {/* ③ VIVO 设备（无需账号）：只在本机记着设备、没有云端账号 —— 对应小米账号的「身份」位置。
                    纯小米用户看不到这张卡，避免多一个选项。 */}
                {(vivoDeviceList.length > 0 || deviceVendor() === "vivo" || readOnboarding() === "vivo") && (
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-3">
                    <div className="px-5 pt-4 pb-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 shrink-0 rounded-lg bg-[var(--pf-primary-10)] flex items-center justify-center">
                          <Watch className="w-4 h-4 text-[var(--pf-primary)] stroke-[2]" />
                        </div>
                        <p className="pf-fs-13 font-medium text-[var(--pf-i-40)]">VIVO 设备</p>
                        <span className="ml-auto pf-fs-12 font-medium text-[var(--pf-i-25)]">无需账号</span>
                      </div>
                      <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] mt-2 truncate">
                        {vivoDeviceList.length > 0
                          ? vivoDeviceList.map(d => d.name).join("、")
                          : "还没有连接过"}
                      </p>
                      <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-0.5">
                        {vivoDeviceList.length > 0
                          ? `已绑定 ${vivoDeviceList.length} 台，扫描即可连接新的手表`
                          : "扫描附近的设备即可连接"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => pushRoute("vivo-scan")}
                      className="w-full py-3 pf-fs-16 font-semibold text-[var(--pf-primary)] border-t border-[var(--pf-bd-5)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                    >
                      {vivoDeviceList.length > 0 ? "扫描新的手表" : "扫描附近的设备"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3.45 设置 › 设备与连接（二级页）：当前设备 / 重新导入 / 后台保持连接 */}
          {currentStep === "settings_device" && (
            <div ref={settingsDeviceScroll.ref} onScroll={settingsDeviceScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-6 pb-10 subpage-top">
              <div>

                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] mb-4 divide-y divide-[var(--pf-bd-5)]">
                  {/* 当前设备：点按打开设备浮窗（全局覆盖层，返回只关浮窗） */}
                  <button
                    type="button"
                    onClick={openDeviceDrawer}
                    className="w-full py-[18px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                        当前设备
                      </h4>
                      <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1 truncate">
                        {isDeviceConnected
                          ? `已连接：${selectedDevice.name}`
                          : linkRetrying
                            ? `重连中：${selectedDevice.name}`
                            : "未连接"}
                      </p>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2]" />
                  </button>

                  {/* vivo 绑定状态：型号/固件、绑到哪台手机、上次成功通道（失败静默，不占页面） */}
                  {deviceVendor() === "vivo" && (vivoBindState || vivoDeviceInfo) && (
                    <div className="px-5 py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="pf-fs-13 font-normal text-[var(--pf-i-40)]">型号 / 系统版本</span>
                        <span className="pf-fs-13 font-medium text-[var(--pf-i-70)] text-right truncate">
                          {[vivoDeviceInfo?.model, vivoDeviceInfo?.firmwareVersion]
                            .filter(Boolean)
                            .join("，") || "—"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="pf-fs-13 font-normal text-[var(--pf-i-40)]">绑定状态</span>
                        <span className="pf-fs-13 font-medium text-[var(--pf-i-70)] text-right">
                          {vivoBindState?.label || "未知"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="pf-fs-13 font-normal text-[var(--pf-i-40)]">连接通道</span>
                        <span className="pf-fs-13 font-medium text-[var(--pf-i-70)] text-right">
                          {vivoBindState?.channel === "ble"
                            ? "低功耗蓝牙"
                            : vivoBindState?.channel === "spp"
                              ? "经典蓝牙"
                              : "—"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 重新导入设备：与设备抽屉里的「重新导入小米设备」同一口径。
                      小米账号专属 —— 没登录就不出现，vivo 用户不需要它。 */}
                  {userProfile.nickname && (
                    <button
                      type="button"
                      onClick={() => {
                        clearHiddenDevices();
                        if (invoke) {
                          void (async () => {
                            try {
                              const devices = (await invoke("xiaomi_restore")) as CloudDevice[] | null;
                              applyCloudDevices(devices);
                              openDeviceDrawer();
                            } catch (err) {
                              console.error("[xiaomi_restore] 重新导入失败：", err);
                              showToast("重新导入失败，请稍后重试", "error");
                            }
                          })();
                          return;
                        }
                        setMockDevicesList(MOCK_DEVICES);
                        openDeviceDrawer();
                      }}
                      className="w-full py-[18px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <div className="pr-3">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          重新导入小米设备
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1">
                          从小米账号重新拉取设备列表
                        </p>
                      </div>
                      <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2]" />
                    </button>
                  )}

                  {/* vivo 没有账号体系：这里给一个直接去扫描的入口（仅当前是 vivo / 没有小米账号时显示） */}
                  {(userProfile.nickname === "" || deviceVendor() === "vivo") && (
                    <button
                      type="button"
                      onClick={() => pushRoute("vivo-scan")}
                      className="w-full py-[18px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                    >
                      <div className="pr-3">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          扫描附近的 vivo 手表
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1">
                          无需账号，手表进「连接新手机」即可连上
                        </p>
                      </div>
                      <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2]" />
                    </button>
                  )}

                  {/* 后台保活：连接期间有前台服务（常驻一条静默通知）；被 ROM 省电策略冻死会断连 */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!invoke) {
                        showToast("浏览器预览里没有系统设置", "error");
                        return;
                      }
                      // 后端按「最能帮到用户的一步」走并回报做了什么（already/dialog/settings/failed）——
                      // 每次点都必须有可见反馈，否则「点了没反应」会被当成坏了（2026-10-10 用户反馈）
                      void invoke("device_open_battery_settings")
                        .then((r: { result?: string } | null) => {
                          switch (r?.result) {
                            case "already":
                              showToast("盘坊已被系统允许后台运行");
                              break;
                            case "dialog":
                              showToast("请在系统弹窗里选择「允许」", "info");
                              break;
                            case "settings":
                              showToast("请在「电池」里把盘坊设为不受限制", "info");
                              break;
                            default:
                              showToast("请到 系统设置 → 应用 → 盘坊 → 电池 里允许后台运行", "error");
                          }
                        })
                        .catch(() => {
                          showToast("请在系统设置里允许盘坊后台运行", "error");
                        });
                    }}
                    className="w-full py-[18px] px-5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer"
                  >
                    <div className="pr-3">
                      <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                        后台保持连接
                      </h4>
                      <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1">
                        打开系统的电池设置，允许盘坊在后台运行
                      </p>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2]" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3.5 怎么连上手环（连接失败后的自助帮助页） */}
          {currentStep === "connect_help" && (() => {
            const devName = failedDevice?.name || selectedDevice.name || "手环";
            const isWatch = /watch|手表/i.test(devName);
            /** 文案里的设备称呼跟机型走（手表/手环），别一会儿手表一会儿手环 */
            const devWord = isWatch ? "手表" : "手环";
            const connecting = connectingId !== null;
            const healthAppName = connectHelpFitness.detected
              ? connectHelpFitness.appName
              : deviceVendor() === "vivo"
                ? "vivo 健康"
                : "小米运动健康";
            const steps: { title: string; desc: string }[] = [
              {
                title: "关掉官方健康 App",
                desc: `点「强行停止」并关闭「自启动」，别让${healthAppName}占着蓝牙。再确认手机蓝牙和「附近的设备」权限已开启`
              },
              {
                title: `在${devWord}上打开「连接新手机」`,
                desc: "设置 → 系统（部分版本为系统操作）→ 连接新手机"
              },
              {
                title: `${devWord}放在手机旁边`,
                desc: "保持 1 米内，电量充足"
              },
              {
                title: `确认${devWord}没连着别的手机`,
                desc: "如果连过其他手机，先在那里断开连接"
              }
            ];
            return (
              <div className="flex-1 flex flex-col min-h-0">
                <div
                  data-rb="y" data-rb-always="1"
                  className="flex-1 overflow-y-auto no-scrollbar px-7 subpage-top"
                >
                  <div className="min-h-full flex flex-col justify-center py-4">
                    <div className="space-y-3">
                      {steps.map((s, i) => (
                        <div
                          key={i}
                          className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-start gap-3.5"
                        >
                          <span className="w-8 h-8 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-14 font-medium flex items-center justify-center shrink-0">
                            {i + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                                {s.title}
                              </h3>
                              {i === 0 && connectHelpFitness.stopped && (
                                <span className="inline-flex items-center h-5 px-1.5 rounded-full bg-[var(--pf-ok-12)] text-[var(--pf-ok)] pf-fs-11 font-medium">
                                  已强停
                                </span>
                              )}
                            </div>
                            <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1 leading-snug">
                              {s.desc}
                            </p>
                            {i === 0 && connectHelpFitness.detected && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await connectHelpFitness.openSettings();
                                  if (!ok) {
                                    showToast(
                                      `打不开「${connectHelpFitness.appName}」的应用信息，请在系统设置里手动打开`,
                                      "error"
                                    );
                                  }
                                }}
                                className="mt-2 inline-flex items-center pf-fs-13 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
                              >
                                {connectHelpFitness.stopped
                                  ? "再次打开应用信息 →"
                                  : `去关闭${connectHelpFitness.appName} →`}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-4 leading-snug">
                      不同系统版本的菜单名称可能略有差异，找到「连接新手机」即可。
                    </p>

                    {helpRetried && connectError && !connecting && (
                      <p className="pf-fs-13 font-medium text-[var(--pf-danger)] mt-4">
                        还是没连上，请确认{devWord}正处于「连接新手机」界面
                      </p>
                    )}

                    {diagText && (
                      <textarea
                        readOnly
                        value={diagText}
                        rows={Math.min(8, diagText.split("\n").length + 1)}
                        className="w-full mt-3 pf-fs-12 font-normal text-[var(--pf-i-55)] bg-[var(--pf-bg-3)] rounded-2xl p-3 outline-none resize-none select-text leading-relaxed"
                      />
                    )}
                  </div>
                </div>

                <div className="shrink-0 bg-[var(--pf-page)] px-7 pt-2 pb-6 safe-bottom">
                  <div className="flex items-center justify-center gap-5 mb-4">
                    <button
                      type="button"
                      onClick={(e) => {
                        openLink(e, paidShopUrl || "https://afdian.com/a/Hobjl");
                      }}
                      className="pf-fs-13 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
                    >
                      联系开发者
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyDiag()}
                      className="pf-fs-13 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer"
                    >
                      复制诊断信息
                    </button>
                    <button
                      type="button"
                      disabled={diagBusy}
                      onClick={() => void exportDiag()}
                      className="pf-fs-13 font-medium text-[var(--pf-primary)] active:opacity-60 transition-opacity cursor-pointer disabled:opacity-50"
                    >
                      {diagBusy ? "正在导出…" : "导出诊断包"}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => {
                      if (failedDevice) {
                        setHelpRetried(true);
                        handleSelectDevice(failedDevice);
                        return;
                      }
                      openDeviceDrawer();
                    }}
                    className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-25)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center tracking-tight"
                  >
                    {connecting
                      ? "正在连接…"
                      : failedDevice
                        ? "我已设置好，重新连接"
                        : "去选择设备"}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* 3.6 4 步上手（新手引导；首页卡片与设置「使用指引」共用） */}
          {currentStep === "onboarding_guide" && (() => {
            const guideVendor =
              readOnboarding() === "vivo" || deviceVendor() === "vivo" ? "vivo" : "xiaomi";
            const guideDevWord =
              guideVendor === "vivo" || /watch|手表/i.test(selectedDevice.name)
                ? "手表"
                : "手环";
            return (
              <OnboardingGuideWizard
                vendor={guideVendor}
                devWord={guideDevWord}
                isDeviceConnected={isDeviceConnected}
                paidBound={paidBound}
                hasInstalledDials={dials.length > 0}
                onOpenDeviceDrawer={openDeviceDrawer}
                onOpenPaidFlow={openPaidFlow}
                onOpenManage={() => switchTab("manage")}
                onOpenConnectHelp={() => pushRoute("connect-help")}
                onFinish={() => resetStackTo("main/home")}
                onToast={showToast}
              />
            );
          })()}

          {/* 4. 绑定爱发电（付费表盘入口） */}
          {currentStep === "paid_bind" && (
            <div className="flex-1 flex flex-col justify-between px-7 pb-12 subpage-top">
              <div>
              </div>

              <div className="my-auto flex flex-col items-center text-center">
                {/* 爱发电 brand 图标（Figma 里画的真商标：紫底 + 白色 logo）；
                    圆角按本页标准由 rounded-2xl 给（56px → 16px），资源里也预裁了 28.5% 兜底 */}
                <img
                  src={afdianIcon}
                  alt=""
                  className="w-14 h-14 shrink-0 rounded-2xl mb-6"
                />

                {paidBound ? (
                  <>
                    <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight">
                      已绑定
                    </h2>
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5">
                      爱发电账号{paidAfdianName ? `（${paidAfdianName}）` : ""}
                    </p>
                    {paidAfdianId && (
                      <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-1.5 break-all max-w-[280px]">
                        ID {paidAfdianId}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight">
                      {paidBindForTemplate ? "绑定爱发电解锁" : "同步已购表盘"}
                    </h2>
                    {/* 等待授权期间这段就是状态说明：别把解释塞到按钮下面，
                        那里只留操作，底部才不至于两行灰字贴在一起。 */}
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5 max-w-[260px]">
                      {paidBindForTemplate
                        ? "绑定后即可同步你的已购模板权限"
                        : paidOauthUrl
                          ? "页面没反应或跳转失败，就复制授权链接，手动粘到浏览器里打开"
                          : "绑定你在爱发电买过的表盘，之后每次购买也会自动到账"}
                    </p>
                  </>
                )}

                {paidError && (
                  <p className="pf-fs-13 text-[var(--pf-danger)] font-medium mt-4">{paidError}</p>
                )}
              </div>

              <div>
                {/* 等待授权时主按钮改成「我已授权，立即检查」：只查当前会话，不作废旧授权；
                    重新发起降到最下面一行文字按钮，需要时才用。 */}
                <button
                  type="button"
                  disabled={paidAwaiting ? paidChecking : !paidBound && paidBusy}
                  onClick={
                    paidBound
                      ? goToList
                      : paidAwaiting
                        ? checkPaidAuthorization
                        : paidMode === "none"
                          ? retryPaidMode
                          : handlePaidPrimary
                  }
                  className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] disabled:bg-[var(--pf-bg-10)] disabled:text-[var(--pf-i-25)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 tracking-tight"
                >
                  {paidAwaiting ? (
                    <>
                      {paidChecking && <CircleNotch className="w-[18px] h-[18px] animate-spin" />}
                      {paidChecking ? "正在检查…" : "我已授权，立即检查"}
                    </>
                  ) : paidBusy ? (
                    paidMode === "oauth" ? "等待授权…" : "正在绑定…"
                  ) : paidBound ? (
                    "查看我的表盘"
                  ) : paidMode === "none" ? (
                    "重新检测"
                  ) : paidMode === "oauth" ? (
                    "用爱发电账号登录"
                  ) : (
                    "去绑定爱发电"
                  )}
                </button>
                {!paidBound && paidMode === "oauth" && !paidOauthUrl && (
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] text-center mt-3 leading-snug">
                    会打开爱发电的授权页，登录自己的账号即可
                  </p>
                )}
                {/* 等待授权：轮询照常跑，这个按钮把链接交到用户手上 */}
                {paidAwaiting && (
                  <>
                    <button
                      type="button"
                      onClick={() => void copyPaidOauthUrl()}
                      className="mt-3 w-full h-[52px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] font-medium pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 tracking-tight"
                    >
                      {paidOauthCopied ? (
                        <Check className="w-[18px] h-[18px] text-[var(--pf-ok)] stroke-[3]" />
                      ) : (
                        <Copy className="w-[18px] h-[18px]" />
                      )}
                      {paidOauthCopied ? "已复制" : "复制授权链接"}
                    </button>
                    <button
                      type="button"
                      onClick={restartPaidOauth}
                      className="mt-2.5 w-full h-10 rounded-full text-[var(--pf-i-45)] pf-fs-13 font-medium active:opacity-60 transition-opacity cursor-pointer"
                    >
                      重新发起绑定
                    </button>
                  </>
                )}
                {/* 取得同意的落点（付费页）：购买与使用即表示接受用户协议 */}
                <p className="pf-fs-12 font-normal text-[var(--pf-i-35)] text-center mt-2 leading-snug">
                  购买与使用即表示同意
                  <button
                    type="button"
                    onClick={(e) => { openLink(e, `${LEGAL_BASE}/terms`); }}
                    className="text-[var(--pf-primary)] font-medium cursor-pointer"
                  >
                    《用户协议》
                  </button>
                </p>
              </div>
            </div>
          )}

          {/* 4.5 我的表盘（已购资源列表） */}
          {currentStep === "paid_dials" && (
            <div ref={paidDialsScroll.ref} onScroll={paidDialsScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col overflow-y-auto no-scrollbar px-7 pb-12 subpage-top">
              {/* 顶部账号条：当前绑定的爱发电昵称 + 刷新 / 换号 */}
              <div className="mb-3 shrink-0 min-h-12 py-2 rounded-2xl bg-[var(--pf-card)] pf-card-border px-3.5 flex items-center justify-between gap-2.5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img src={afdianIcon} alt="" className="w-5 h-5 rounded-md shrink-0" />
                  <span className="pf-fs-14 font-semibold text-[var(--pf-ink)] truncate">
                    {paidBound ? paidAfdianName || "已绑定爱发电" : "未绑定爱发电"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label="刷新"
                    disabled={!paidLoaded}
                    onClick={() => void loadPaidList()}
                    className="w-8 h-8 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-65)] flex items-center justify-center active:scale-95 transition-all cursor-pointer disabled:opacity-45"
                  >
                    <ArrowsClockwise className={`w-4 h-4 ${!paidLoaded ? "animate-spin" : ""}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaidAccountConfirm("switch")}
                    className="h-8 px-3 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] pf-fs-12 font-medium active:scale-95 transition-all cursor-pointer"
                  >
                    换号
                  </button>
                </div>
              </div>

              {!isDeviceConnected && (
                <div className="mb-3 shrink-0 rounded-2xl bg-[var(--pf-card)] pf-card-border px-4 py-3 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center shrink-0">
                    <Watch className="w-5 h-5" weight="duotone" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="pf-fs-14 font-semibold text-[var(--pf-ink)]">未连接设备</p>
                    <p className="pf-fs-12 font-normal text-[var(--pf-i-40)] mt-0.5">
                      连上设备后就能安装已购表盘
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openDeviceDrawer}
                    className="shrink-0 h-8 px-3.5 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-12 font-semibold active:scale-95 transition-all cursor-pointer"
                  >
                    去连接
                  </button>
                </div>
              )}

              {paidError && (
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 text-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                  <p className="pf-fs-13 text-[var(--pf-danger)] font-medium">{paidError}</p>
                  <div className="mt-3 flex justify-center">
                    <button
                      type="button"
                      onClick={() => void loadPaidList()}
                      className="h-[40px] px-4 rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] text-[var(--pf-i-75)] font-medium pf-fs-13 active:scale-95 transition-all flex items-center justify-center"
                    >
                      重试
                    </button>
                  </div>
                </div>
              )}

              {!paidError && !paidLoaded && (
                <p className="pf-fs-13 font-medium text-[var(--pf-i-40)] text-center mt-10">正在同步…</p>
              )}

              {!paidError && paidLoaded && paidProducts.length === 0 && (
                <div className="my-auto flex flex-col items-center text-center pb-16">
                  <div className="w-14 h-14 rounded-2xl bg-[var(--pf-bg-5)] text-[var(--pf-i-25)] flex items-center justify-center mb-6">
                    <Package className="w-6 h-6" weight="duotone" />
                  </div>
                  <h2 className="pf-fs-22 font-bold text-[var(--pf-ink)] tracking-tight">
                    还没有可安装的表盘
                  </h2>
                  <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-1.5">
                    去爱发电看看有没有喜欢的
                  </p>
                  {paidShopUrl && (
                    <a
                      href={paidShopUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={e => openLink(e, paidShopUrl)}
                      className="mt-6 w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all flex items-center justify-center tracking-tight"
                    >
                      去爱发电看看
                    </a>
                  )}
                  <div className="mt-3 flex items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={!paidLoaded}
                      onClick={() => void loadPaidList()}
                      className="h-9 px-4 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-default"
                    >
                      刷新
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaidAccountConfirm("switch")}
                      className="h-9 px-4 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                    >
                      切换账号
                    </button>
                  </div>
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-3 leading-relaxed">
                    刚购买请点刷新，或确认是否登录了付款时的爱发电账号
                  </p>
                </div>
              )}

              {!paidError && paidLoaded && paidProducts.length > 0 && (() => {
                /** 只有「已连接且认得出屏幕」时才谈适配：没连设备就把已购表盘全部正常列出 */
                const linkedScreen = isDeviceConnected && !!paidScreen;
                const rows = paidProducts.map(p => {
                  const m = isDeviceConnected
                    ? matchPaidVariant(p)
                    : { variant: null, screenKnown: false };
                  return { p, v: m.variant, face: findMarketFaceForPaid(p, m.variant) };
                });
                /** 当前可用：可更新的排最前，其次是未安装 / 已是最新 */
                const supported = rows
                  .filter(r => !linkedScreen || !!r.v)
                  .sort((a, b) => Number(!!b.v?.has_update) - Number(!!a.v?.has_update));
                const unsupported = linkedScreen ? rows.filter(r => !r.v) : [];
                const updateCount = supported.filter(r => !!r.v?.has_update).length;

                /** 一张紧凑卡：左封面 / 中间名称与适配信息 / 右操作按钮 */
                const renderCard = (row: {
                  p: PaidProduct;
                  v: PaidVariant | null;
                  face: MarketFace | undefined;
                }) => {
                  const { p, v, face } = row;
                  const thumbH = 72;
                  const thumbW = face
                    ? Math.max(28, Math.round((thumbH * face.screen[0]) / face.screen[1]))
                    : 48;
                  const imgScale = face ? previewImageScale(face.screen) : 1;
                  const versionText = !v
                    ? ""
                    : v.installed &&
                        v.installed_version &&
                        v.latest_version &&
                        v.installed_version !== v.latest_version
                      ? `${v.installed_version} → ${v.latest_version}`
                      : v.latest_version
                        ? `v${v.latest_version}`
                        : "";
                  const adaptText = v
                    ? formatShortDeviceLabel(v.name)
                    : !isDeviceConnected
                      ? "连接设备后即可安装"
                      : paidScreen
                        ? "暂不支持当前设备"
                        : "暂时无法识别当前设备";
                  const preparing = installPreparing === p.product_id;
                  return (
                    <div
                      key={p.product_id}
                      onClick={() => {
                        // 准备安装时别让点卡片再压一层详情页，避免安装流程把栈带乱
                        if (face && !preparing) openMarketFace(face);
                      }}
                      className={`pf-list-item bg-[var(--pf-card)] pf-card-border rounded-2xl px-3.5 py-3 mb-2.5 flex items-center gap-3.5 ${
                        face ? "cursor-pointer active:scale-[0.995] transition-transform duration-150" : ""
                      }`}
                    >
                      {/* 左：集市封面（认不出就退回手表占位） */}
                      <div className="shrink-0 h-[72px] flex items-center justify-center">
                        {face ? (
                          <DialPreviewFrame screen={face.screen} width={thumbW} height={thumbH}>
                            <img
                              src={face.coverUrl}
                              alt={face.name}
                              draggable={false}
                              style={
                                imgScale > 1 ? { transform: `scale(${imgScale})` } : undefined
                              }
                              className="w-full h-full block"
                            />
                          </DialPreviewFrame>
                        ) : (
                          <div className="w-12 h-[68px] rounded-xl bg-[var(--pf-bg-5)] text-[var(--pf-i-25)] flex items-center justify-center">
                            <Watch className="w-6 h-6" />
                          </div>
                        )}
                      </div>

                      {/* 中：名称独占上方空间；状态标签、版本、适配设备在下方自然换行 */}
                      <div className="flex-1 min-w-0">
                        <h3
                          className={`pf-fs-15 font-semibold tracking-tight leading-snug line-clamp-2 ${
                            v ? "text-[var(--pf-ink)]" : "text-[var(--pf-i-40)]"
                          }`}
                        >
                          {p.name}
                        </h3>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                          {v?.has_update ? (
                            <span className="shrink-0 pf-fs-12 font-medium text-[var(--pf-amber)] bg-[var(--pf-amber-15)] rounded-full px-2 py-[2px] leading-none">
                              可更新
                            </span>
                          ) : v?.installed ? (
                            <span className="shrink-0 pf-fs-12 font-medium text-[var(--pf-i-45)] bg-[var(--pf-bg-5)] rounded-full px-2 py-[2px] leading-none">
                              已安装
                            </span>
                          ) : null}
                          {versionText && (
                            <span className="shrink-0 pf-fs-12 font-normal text-[var(--pf-i-45)] leading-snug">
                              {versionText}
                            </span>
                          )}
                          <span
                            className={`pf-fs-12 font-normal leading-snug break-words ${
                              v ? "text-[var(--pf-i-40)]" : "text-[var(--pf-i-30)]"
                            }`}
                          >
                            {adaptText}
                          </span>
                        </div>
                      </div>

                      {/* 右：操作 */}
                      {!isDeviceConnected ? (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            openDeviceDrawer();
                          }}
                          className="shrink-0 h-9 px-3 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-12 font-semibold active:scale-95 transition-all cursor-pointer"
                        >
                          连接后安装
                        </button>
                      ) : v ? (
                        <button
                          type="button"
                          disabled={preparing}
                          onClick={e => {
                            e.stopPropagation();
                            runPaidInstall(p, v);
                          }}
                          className={`shrink-0 h-9 px-4 rounded-full pf-fs-13 active:scale-95 transition-all cursor-pointer disabled:cursor-default ${
                            v.has_update || !v.installed
                              ? preparing
                                ? "bg-[var(--pf-primary-60)] text-white font-semibold"
                                : "bg-[var(--pf-primary-solid)] text-white font-semibold"
                              : "bg-[var(--pf-bg-5)] text-[var(--pf-i-70)] border border-[var(--pf-bd-5)] font-medium"
                          }`}
                        >
                          {preparing
                            ? "准备中…"
                            : v.has_update
                              ? "更新"
                              : v.installed
                                ? "重装"
                                : "安装"}
                        </button>
                      ) : (
                        <span className="shrink-0 pf-fs-12 font-medium text-[var(--pf-i-30)]">
                          {paidScreen ? "暂不支持" : "无法识别"}
                        </span>
                      )}
                    </div>
                  );
                };

                return (
                  <div className="pb-4">
                    {updateCount > 0 && (
                      <div className="flex items-center gap-2 rounded-xl bg-[var(--pf-amber-15)] px-3 py-2 mb-2.5">
                        <ArrowClockwise className="w-4 h-4 shrink-0 text-[var(--pf-amber)]" weight="bold" />
                        <span className="pf-fs-12 font-medium text-[var(--pf-amber)]">
                          有 {updateCount} 个表盘可更新
                        </span>
                      </div>
                    )}

                    {supported.map(row => renderCard(row))}

                    {unsupported.length > 0 && (
                      <div className="mt-1">
                        <button
                          type="button"
                          aria-expanded={paidUnsupportedOpen}
                          onClick={() => setPaidUnsupportedOpen(open => !open)}
                          className="w-full flex items-center justify-between gap-2 px-1 py-2.5 cursor-pointer text-[var(--pf-i-40)] hover:text-[var(--pf-i-60)] transition-colors"
                        >
                          <span className="pf-fs-13 font-medium">
                            暂不支持当前设备（{unsupported.length} 个）
                          </span>
                          <CaretDown
                            className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                              paidUnsupportedOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                        {paidUnsupportedOpen && (
                          <div className="pt-0.5">{unsupported.map(row => renderCard(row))}</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* 4.8 照片表盘：按当前设备列出可编辑 / 可安装的照片表盘 */}
          {currentStep === "photo_templates" && (() => {
            type PhotoTemplateState = "editable" | "reinstall" | "install" | "locked";
            interface PhotoTemplateItem {
              key: string;
              name: string;
              screen: [number, number];
              state: PhotoTemplateState;
              face?: MarketFace;
              dial?: InstalledDial;
              preview: string | null;
              ownedPaid?: PaidProduct;
              ownedVariant?: PaidVariant;
            }
            const stateRank: Record<PhotoTemplateState, number> = {
              editable: 0,
              reinstall: 1,
              install: 2,
              locked: 3
            };
            const fallbackScreen: [number, number] = marketScreen ?? [
              canvasScreen.width,
              canvasScreen.height
            ];
            const items: PhotoTemplateItem[] = [];
            const seenWatchfaceIds = new Set<string>();
            for (const face of marketFaces) {
              if (face.restype === "quickapp") continue;
              if ((face.source || "own") !== "own") continue;
              if (!(face.tags || []).some(t => t === "照片表盘" || t.includes("照片"))) continue;
              if ((!!face.block9Pro && marketNinePro) || marketBlockedForDevice(face)) continue;
              if (face.watchfaceId) seenWatchfaceIds.add(face.watchfaceId);
              const isPaid = face.kind === "paid";
              const ownedPaid = findOwnedPaidForMarketFace(face, paidProducts);
              const ownedVariant = ownedPaid
                ? ownedPaid.variants.find(
                    v =>
                      v.screen?.[0] === face.screen[0] &&
                      v.screen?.[1] === face.screen[1] &&
                      variantMatchesVendor(v, deviceVendor())
                  )
                : undefined;
              const unlocked = !isPaid || !!ownedPaid;
              const matchedDial = face.watchfaceId
                ? dials.find(d => d.id === face.watchfaceId)
                : undefined;
              const isInstalledOnWatch = !!matchedDial;
              const hasLocalArchive =
                !!matchedDial &&
                !luaIds.current[matchedDial.id] &&
                (!invoke || !!archivedIds.current[matchedDial.id]);
              const state: PhotoTemplateState =
                isInstalledOnWatch && hasLocalArchive
                  ? "editable"
                  : unlocked
                    ? isInstalledOnWatch
                      ? "reinstall"
                      : "install"
                    : "locked";
              items.push({
                key: `face:${face.id}`,
                name: face.name,
                screen: face.screen,
                state,
                face,
                dial: matchedDial,
                preview: face.coverUrl,
                ownedPaid,
                ownedVariant
              });
            }
            items.sort((a, b) => stateRank[a.state] - stateRank[b.state]);
            // 兜底：已装且有留档的自有照片表盘，即使不在集市里也排到最前面，保证一个不漏
            const extraItems: PhotoTemplateItem[] = [];
            for (const dial of dials) {
              if (!dial.isPhotoDial) continue;
              if (
                luaIds.current[dial.id] ||
                !archivedIds.current[dial.id] ||
                videoDialProjects[dial.id]
              ) continue;
              if (seenWatchfaceIds.has(dial.id)) continue;
              const face = marketFaces.find(f => f.watchfaceId === dial.id);
              extraItems.push({
                key: `dial:${dial.id}`,
                name: dial.name,
                screen: face?.screen ?? fallbackScreen,
                state: "editable",
                face,
                dial,
                preview: getManageDialPreview(dial)
              });
            }
            const list = [...extraItems, ...items];
            const openPhotoItem = (item: PhotoTemplateItem) => {
              if (item.state === "editable") {
                if (item.dial) handleOpenDialEdit(item.dial, "photo-templates");
                return;
              }
              if (item.state === "locked") {
                if (item.face) openMarketFace(item.face);
                return;
              }
              const face = item.face;
              if (!face) return;
              if (!isDeviceConnected) {
                showToast("请先连接设备", "info");
                openDeviceDrawer();
                return;
              }
              if (face.kind === "paid" && !item.ownedVariant) {
                showToast("已购买，暂未适配当前设备", "error");
                return;
              }
              setPhotoInstallAsk({
                face,
                reinstall: item.state === "reinstall",
                ownedPaid: item.ownedPaid,
                ownedVariant: item.ownedVariant
              });
            };
            return (
              <div className="flex-1 flex flex-col overflow-hidden bg-[var(--pf-page)]">
                <div
                  data-rb="y"
                  data-rb-always="1"
                  className="flex-1 overflow-y-auto no-scrollbar subpage-top px-3.5 pb-10"
                >
                  {marketLoading && list.length === 0 ? (
                    <div className="min-h-[260px] flex items-center justify-center">
                      <CircleNotch className="w-6 h-6 text-[var(--pf-i-30)] animate-spin" />
                    </div>
                  ) : list.length === 0 ? (
                    <div className="min-h-[260px] flex flex-col items-center justify-center gap-4">
                      <p className="pf-fs-15 font-medium text-[var(--pf-i-40)]">
                        当前设备暂无可用照片表盘
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadMarket(false)}
                        className="h-[36px] px-4 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-fs-13 font-medium active:scale-95 transition-all cursor-pointer"
                      >
                        刷新
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-x-3 gap-y-5 pt-2 justify-items-center">
                      {list.map(item => {
                        const s = item.screen;
                        const frame = frameSizeFor(
                          {
                            width: s[0],
                            height: s[1],
                            radius: Math.round(Math.min(s[0], s[1]) * 0.13),
                            shape: "square"
                          },
                          104,
                          146
                        );
                        const imgScale = previewImageScale(s);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => openPhotoItem(item)}
                            className="w-full min-w-0 flex flex-col items-center text-center cursor-pointer active:scale-[0.97] transition-transform"
                          >
                            <div className="relative shrink-0">
                              <DialPreviewFrame screen={s} width={frame.w} height={frame.h}>
                                {item.preview ? (
                                  <img
                                    src={item.preview}
                                    alt={item.name}
                                    width={frame.w}
                                    height={frame.h}
                                    loading="lazy"
                                    decoding="async"
                                    style={
                                      imgScale > 1
                                        ? { transform: `scale(${imgScale})` }
                                        : undefined
                                    }
                                    className="w-full h-full block object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center">
                                    <Watch className="w-6 h-6 text-white/30" />
                                  </div>
                                )}
                              </DialPreviewFrame>
                              {item.state === "locked" && (
                                <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center">
                                  <LockSimple className="w-3.5 h-3.5" weight="bold" />
                                </span>
                              )}
                            </div>
                            <div className="mt-2 w-full pf-fs-12 font-semibold text-[var(--pf-ink)] truncate text-center">
                              {item.name}
                            </div>
                            {item.state === "editable" ? (
                              <span className="pf-fs-11 font-medium text-[var(--pf-ok)]">
                                已安装
                              </span>
                            ) : item.state === "reinstall" ? (
                              <span className="pf-fs-11 font-medium text-[var(--pf-primary)]">
                                需重装
                              </span>
                            ) : item.state === "install" ? (
                              <span className="pf-fs-11 font-medium text-[var(--pf-i-40)]">
                                未安装
                              </span>
                            ) : (
                              <span className="pf-fs-11 font-medium text-[var(--pf-i-45)]">
                                {item.face ? marketPriceLabel(item.face) : "付费"}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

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
            const showUnlocked =
              isPaid &&
              !!ownedPaid &&
              !face.has_update &&
              !face.installed &&
              !ownedVariant?.has_update;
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
            const topFreeDial = isPaid && !ownedPaid && memberTier === "top" && !!face.memberOnly && priceText === "0";
            const memberOneYuan =
              isPaid && !ownedPaid && (memberTier === "top" || memberTier === "basic") && !face.memberOnly && priceText === "1";
            const payCtaLabel = topFreeDial
              ? "尊享免费获取"
              : memberOneYuan
                ? "会员 1 元购买"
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

                  {(face.has_update || face.installed || showUnlocked) && (
                    <div className="flex items-center justify-center gap-2 mt-3">
                      {face.has_update ? (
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

                  {/* 价格：非会员也看得到原价，会员价照旧划线对比 */}
                  {isPaid && !ownedPaid && !!detailPrice && (
                    <div className="flex items-center justify-center gap-2 mt-2.5">
                      {memberOneYuan ? (
                        <>
                          <span className="pf-fs-14 font-medium text-[var(--pf-amber)]">会员价 ¥1</span>
                          {!!detailListPrice && (
                            <span className="pf-fs-12 font-normal text-[var(--pf-i-30)] line-through">
                              ¥{detailListPrice}
                            </span>
                          )}
                        </>
                      ) : detailPrice === "0" ? (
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
                  )}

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
                    <div className="flex items-center gap-2.5">
                      {canPreview ? (
                        <button
                          type="button"
                          onClick={() => requestMarketPreview(face)}
                          className="flex-1 min-w-0 h-[52px] rounded-full bg-[var(--pf-bg-6)] text-[var(--pf-i-75)] font-medium pf-fs-15 active:scale-[0.98] transition-all cursor-pointer"
                        >
                          下载预览版
                        </button>
                      ) : paidBound ? (
                        <button
                          type="button"
                          disabled={marketOwnedRefreshing}
                          onClick={() => void refreshMarketOwned()}
                          className="w-[38%] shrink-0 h-[52px] rounded-full bg-[var(--pf-bg-6)] text-[var(--pf-i-75)] font-medium pf-fs-15 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center disabled:opacity-60 disabled:cursor-default"
                        >
                          {marketOwnedRefreshing ? "刷新中…" : "刷新授权"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setMarketOwnedAsk(true)}
                          className="w-[38%] shrink-0 h-[52px] rounded-full bg-[var(--pf-bg-6)] text-[var(--pf-i-75)] font-medium pf-fs-15 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center"
                        >
                          我已购买
                        </button>
                      )}
                      <a
                        href={buyUrl}
                        onClick={e => openLink(e, buyUrl)}
                        className="flex-1 min-w-0 h-[52px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 tracking-tight"
                      >
                        <img src={afdianIcon} alt="" className="w-5 h-5 rounded shrink-0" />
                        {payCtaLabel}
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

          {/* 7. 表盘编辑页（全功能壁纸预览与快捷切换）。真机上必须先拿到真实留档：
              没有就明确说「不能编辑」，绝不渲染设计稿的演示数据（假表盘）。 */}
          {currentStep === "dial_edit" && editingDial && invoke && dialSessionState !== "ready" && (
            <div className="flex-1 flex flex-col bg-[var(--pf-page)] overflow-hidden relative">
              <SubPageTopBar title={editingDial.name} onBack={() => goBackOr("main/manage")} />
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
              <SubPageTopBar title={editingDial.name} onBack={() => goBackOr("main/manage")} />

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
                  
                  {/* 视频表盘：图片区换成「视频表盘编辑」入口（打开作品详情） */}
                  {editingVideoProject ? (
                    <button
                      type="button"
                      onClick={() => {
                        setVideoOpenId(editingVideoProject.id);
                        pushRoute("video");
                      }}
                      className="w-full text-left bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] flex items-center justify-between active:scale-[0.99] transition-all cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                          视频表盘编辑
                        </div>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-1 truncate">
                          {editingVideoProject.title || "视频表盘"}
                        </p>
                      </div>
                      <CaretRight className="w-5 h-5 text-[var(--pf-i-25)] shrink-0" />
                    </button>
                  ) : editingDial.isPhotoDial && (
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
                                onClick={() => setSelectedColorName(col.name)}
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
                            <div className="flex-1 flex items-stretch gap-2">
                              <button
                                type="button"
                                onClick={() => syncFramePhotoToLayer(i)}
                                className="flex-1 h-14 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] hover:bg-[var(--pf-primary-15)] active:scale-[0.99] transition-all pf-fs-13 font-medium cursor-pointer"
                              >
                                同步相框图
                              </button>
                              <button
                                type="button"
                                onClick={() => pickGenPhoto(i)}
                                className="flex-1 h-14 rounded-xl bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] active:scale-[0.99] transition-all pf-fs-13 font-medium text-[var(--pf-i-70)] cursor-pointer"
                              >
                                更换照片
                              </button>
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

          {/* 视频表盘：只给小米设备；vivo 连接时整页不渲染，入口也由 deviceVendor 拦住 */}
          {currentStep === "video_watchface" && deviceVendor() !== "vivo" && (
            <VideoWatchface
              onBack={() => goBackOr("main/home")}
              deviceAddr={selectedDevice.id}
              deviceName={selectedDevice.name}
              deviceModel={connected.current.model || selectedDevice.model || ""}
              deviceConnected={isDeviceConnected}
              initialProjectId={videoOpenId || undefined}
              backGuardRef={videoBackGuardRef}
              onInternalDepthChange={(delta) => {
                navDepth.current = Math.max(0, navDepth.current + delta);
              }}
              onInstallTask={runInstallTask}
              onInstalled={() => {
                const addr = connected.current.addr;
                if (addr) void refreshDials(addr);
              }}
              onOpenPaid={() => {
                afterBindRef.current = "video";
                goPaidBindPage();
              }}
              paidBound={paidBound}
              showToast={showToast}
            />
          )}

          {currentStep === "depth_watchface" && (
            <DepthWatchface
              onBack={() => goBackOr("main/home")}
              deviceAddr={selectedDevice.id}
              deviceName={selectedDevice.name}
              deviceModel={connected.current.model || selectedDevice.model || ""}
              deviceConnected={isDeviceConnected}
              deviceScreen={paidScreen}
              paidBound={paidBound}
              onOpenPaid={() => {
                afterBindRef.current = "depth";
                goPaidBindPage();
              }}
              backGuardRef={depthBackGuardRef}
              onInstallTask={runInstallTask}
              onInternalDepthChange={(delta) => {
                navDepth.current = Math.max(0, navDepth.current + delta);
              }}
              onInstalled={() => {
                const addr = connected.current.addr;
                if (addr) void refreshDials(addr);
              }}
              showToast={showToast}
            />
          )}

          {/* 8. 关于应用主页（一级页面，简约清晰） */}
          {currentStep === "about_app" && (
            <div ref={aboutScroll.ref} onScroll={aboutScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-6 pb-4 select-none subpage-top">
              <div>
                {/* 顶部返回导航 */}

                {/* 应用主视觉：图标 + 盘坊 + v0.1.0 */}
                <div className="flex flex-col items-center text-center pt-3 pb-4">
                  {/* 参考参考图风格重新设计的应用图标：清透蓝青双色微光背景 + 悬浮白透毛玻璃表盘 + 立体卷角折纸与核心刻度 */}
                  {/* 应用图标：与桌面图标同一套手绘设计稿（Figma 节点 21:77 导出，白底 + 内容 62%） */}
                  <div className="w-24 h-24 rounded-[24px] overflow-hidden relative mb-4 select-none shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
                    <img src={appIcon} alt="盘坊" className="w-full h-full object-cover" />
                  </div>
                  <h2 className="pf-fs-24 font-bold text-[var(--pf-ink)] tracking-tight">
                    盘坊
                  </h2>
                </div>

                {/* 功能与详情列表组（包含关于开发者与开源许可） */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)]">
                  {/* 一级入口：检查更新（App 自更新通道；发现新版本时副标题变蓝） */}
                  <button
                    type="button"
                    onClick={() => void runAppUpdateCheck("manual")}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center">
                        <ArrowClockwise className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          检查更新
                        </h4>
                        <p
                          className={`pf-fs-13 font-normal mt-0.5 ${
                            appUpdateKnown ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-40)]"
                          }`}
                        >
                          {appUpdateKnown
                            ? `有新版本 v${appUpdateKnown}`
                            : `当前版本 v${appVersion ?? "0.4.38"}`}
                        </p>
                      </div>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 二级入口：关于开发者 */}
                  <button
                    type="button"
                    onClick={() => pushRoute("about/developer")}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <img
                        src={developerAvatar}
                        alt="Hobjl"
                        className="w-9 h-9 shrink-0 rounded-full object-cover ring-2 ring-[var(--pf-primary-15)] shadow-sm"
                      />
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          关于开发者
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          Hobjl，小米官方表盘设计师
                        </p>
                      </div>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 二级入口：开源许可与致谢 */}
                  <button
                    type="button"
                    onClick={() => pushRoute("about/licenses")}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-70)]">
                        <FileText className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          开源许可与致谢
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          AGPL-3.0 协议及 AstroBox-NG 致谢
                        </p>
                      </div>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 外部链接：隐私政策（挂在已备案域名上，App 内只做跳转） */}
                  <button
                    type="button"
                    onClick={(e) => {
                      openLink(e, `${LEGAL_BASE}/privacy`);
                    }}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-70)]">
                        <ShieldCheck className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          隐私政策
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          数据怎么处理
                        </p>
                      </div>
                    </div>
                    <ArrowSquareOut className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 外部链接：用户协议 */}
                  <button
                    type="button"
                    onClick={(e) => {
                      openLink(e, `${LEGAL_BASE}/terms`);
                    }}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-70)]">
                        <Scroll className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          用户协议
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          付费与使用规则
                        </p>
                      </div>
                    </div>
                    <ArrowSquareOut className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>
                </div>
              </div>

              {/* 底部极简版权 + 备案号（工信部要求：显著位置标明编号并链接备案管理系统） */}
              <div className="text-center pt-6 pb-2">
                <div className="mb-3">
                  <a
                    href="https://github.com/Hobjl-lian/panfang"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      openLink(e, "https://github.com/Hobjl-lian/panfang");
                    }}
                    className="inline-flex items-center gap-1 pf-fs-12 font-medium text-[var(--pf-i-25)] hover:text-[var(--pf-primary)] transition-colors group cursor-pointer"
                  >
                    <span className="whitespace-nowrap">本应用以 AGPL-3.0 分发，点击查看源码</span>
                    <ArrowSquareOut className="w-3 h-3 stroke-[2] text-[var(--pf-i-20)] group-hover:text-[var(--pf-primary)]" />
                  </a>
                </div>
                <a
                  href={BEIAN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    openLink(e, BEIAN_URL);
                  }}
                  className="inline-flex items-center gap-1 pf-fs-12 font-medium text-[var(--pf-i-30)] hover:text-[var(--pf-primary)] transition-colors cursor-pointer"
                >
                  <span>{APP_BEIAN_NO}</span>
                  <ArrowSquareOut className="w-3 h-3 stroke-[2]" />
                </a>
                <p className="pf-fs-12 font-normal text-[var(--pf-i-25)] mt-1.5">
                  Designed & Developed by Hobjl
                </p>
              </div>
            </div>
          )}

          {/* 9. 关于开发者界面（二级页：克制、留白的 Apple 极简风格） */}
          {currentStep === "about_developer" && (
            <div className="flex-1 flex flex-col justify-between px-7 pb-12 select-none subpage-top">
              {/* 顶部返回导航 */}

              {/* 中间核心留白信息区 */}
              <div className="flex flex-col items-center text-center my-auto px-2">
                {/* 开发者头像 */}
                <div className="mb-6">
                  <img
                    src={developerAvatar}
                    alt="Hobjl"
                    className="w-24 h-24 rounded-full object-cover shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                  />
                </div>

                {/* 名字 */}
                <h2 className="pf-fs-26 font-bold text-[var(--pf-ink)] tracking-tight">
                  Hobjl
                </h2>

                {/* 身份小标签 */}
                <p className="pf-fs-13 font-medium text-[var(--pf-primary)] mt-1.5">
                  开发者
                </p>

                {/* 简介文案：自然留白，纯净排版 */}
                <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] leading-relaxed mt-6 max-w-[270px]">
                  小米官方表盘设计师，米坛社区认证创作者。无论是否发电，希望你开心。
                </p>
              </div>

              {/* 底部极简交互区：跳转爱发电 */}
              <div className="w-full">
                <a
                  href="https://afdian.com/a/Hobjl?utm_source=copylink&utm_medium=link"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    openLink(e, "https://afdian.com/a/Hobjl?utm_source=copylink&utm_medium=link");
                  }}
                  className="w-full h-[52px] rounded-full bg-[var(--pf-primary-solid)] hover:bg-[var(--pf-primary-strong)] text-white font-semibold pf-fs-17 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.10)] tracking-tight"
                >
                  <span>前往爱发电</span>
                  <ArrowSquareOut className="w-5 h-5 stroke-[2]" />
                </a>
                {/* 找开发者时先把「版本 + 机型 + 最近问题」带上（比描述现象有用得多） */}
                <div className="flex justify-center items-center gap-4 mt-4">
                  <button
                    type="button"
                    onClick={() => void copyDiag()}
                    className="pf-fs-13 font-medium text-[var(--pf-i-45)] hover:text-[var(--pf-i-70)] transition-colors cursor-pointer"
                  >
                    复制诊断信息
                  </button>
                  <button
                    type="button"
                    disabled={diagBusy}
                    onClick={() => void exportDiag()}
                    className="pf-fs-13 font-medium text-[var(--pf-i-45)] hover:text-[var(--pf-i-70)] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {diagBusy ? "正在导出…" : "导出诊断包"}
                  </button>
                </div>
                {diagText && (
                  <textarea
                    readOnly
                    value={diagText}
                    rows={Math.min(8, diagText.split("\n").length + 1)}
                    className="w-full mt-3 pf-fs-12 font-normal text-[var(--pf-i-55)] bg-[var(--pf-bg-3)] rounded-2xl p-3 outline-none resize-none select-text leading-relaxed"
                  />
                )}
              </div>
            </div>
          )}

          {/* 10. 开源许可与致谢（二级页：长文本可滚动、严格规范排版） */}
          {currentStep === "open_source_licenses" && (
            <div data-rb="y" data-rb-always="1" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-6 pb-10 subpage-top">
              <div>
                {/* 顶部返回导航 */}

                <div className="space-y-4 mt-3">
                  {/* 致谢项目：AstroBox-NG */}
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--pf-bd-5)]">
                      <div>
                        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight">
                          AstroBox-NG
                        </h3>
                        <p className="pf-fs-12 font-medium text-[var(--pf-primary)] mt-0.5">
                          AGPL-3.0 + 附加署名条款
                        </p>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-[var(--pf-primary-10)] flex items-center justify-center text-[var(--pf-primary)]">
                        <Code className="w-4 h-4 stroke-[2]" />
                      </div>
                    </div>

                    <div className="pt-3.5 space-y-2.5 pf-fs-13">
                      <div>
                        <span className="text-[var(--pf-i-40)] block pf-fs-12 font-medium">作者</span>
                        <span className="font-medium text-[var(--pf-i-80)]">AstralSight Studios</span>
                      </div>
                      <div>
                        <span className="text-[var(--pf-i-40)] block pf-fs-12 font-medium">仓库地址</span>
                        <a
                          href="https://github.com/AstralSightStudios/AstroBox-NG"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => {
                            openLink(e, "https://github.com/AstralSightStudios/AstroBox-NG");
                          }}
                          className="font-medium text-[var(--pf-primary)] break-all inline-flex items-center gap-1 hover:underline"
                        >
                          <span>https://github.com/AstralSightStudios/AstroBox-NG</span>
                          <ArrowSquareOut className="w-3.5 h-3.5 stroke-[2] shrink-0" />
                        </a>
                      </div>
                      <div className="bg-[var(--pf-page)] rounded-2xl p-3 pf-fs-13 text-[var(--pf-i-45)] leading-relaxed mt-2">
                        遵循其 AGPL-3.0 附加署名条款，特此明确保留原项目仓库地址及作者 AstralSight Studios 署名，由衷感谢开源社区的杰出贡献。
                      </div>
                    </div>
                  </div>

                  {/* 本项目源码许可：GNU AGPL-3.0 */}
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--pf-bd-5)]">
                      <div>
                        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight">
                          GNU AGPL-3.0
                        </h3>
                        <p className="pf-fs-12 font-medium text-[var(--pf-i-40)] mt-0.5">
                          GNU Affero General Public License v3.0
                        </p>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-40)]">
                        <ShieldCheck className="w-4 h-4 stroke-[2]" />
                      </div>
                    </div>

                    <div className="pt-3.5 pf-fs-13 text-[var(--pf-i-45)] leading-relaxed space-y-2.5">
                      <p>
                        本项目「盘坊」源码遵循 GNU Affero General Public License v3.0 协议分发。
                      </p>
                      <p>
                        任何人均有权自由运行、研究、修改及分发本软件代码。若通过网络向用户提供修改后的版本服务，必须向该网络服务的所有使用者公开对应版本的完整源代码。
                      </p>
                      <div className="pt-1">
                        <a
                          href="https://www.gnu.org/licenses/agpl-3.0.html"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => openLink(e, "https://www.gnu.org/licenses/agpl-3.0.html")}
                          className="inline-flex items-center gap-1 pf-fs-13 font-medium text-[var(--pf-primary)] hover:underline"
                        >
                          <span>阅读 GNU AGPL-3.0 完整条款 (gnu.org)</span>
                          <ArrowSquareOut className="w-3.5 h-3.5 stroke-[2]" />
                        </a>
                      </div>
                    </div>
                  </div>

                  {/* 内嵌字体：思源宋体子集（只用于首屏卡片标题） */}
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--pf-bd-5)]">
                      <div>
                        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight">
                          Noto Serif SC
                        </h3>
                        <p className="pf-fs-12 font-medium text-[var(--pf-i-40)] mt-0.5">
                          SIL Open Font License 1.1
                        </p>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-40)]">
                        <FileText className="w-4 h-4 stroke-[2]" />
                      </div>
                    </div>

                    <div className="pt-3.5 pf-fs-13 text-[var(--pf-i-45)] leading-relaxed space-y-2.5">
                      <p>
                        首屏卡片标题内嵌的思源宋体子集仅包含标题用字，遵循 SIL Open Font License 1.1 分发，许可全文随源码仓库提供。
                      </p>
                      <div className="pt-1">
                        <a
                          href="https://openfontlicense.org/open-font-license-official-text/"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) =>
                            openLink(e, "https://openfontlicense.org/open-font-license-official-text/")
                          }
                          className="inline-flex items-center gap-1 pf-fs-13 font-medium text-[var(--pf-primary)] hover:underline"
                        >
                          <span>阅读 SIL OFL 1.1 完整条款</span>
                          <ArrowSquareOut className="w-3.5 h-3.5 stroke-[2]" />
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="pt-6">
                <button
                  type="button"
                  onClick={() => goBackOr("about")}
                  className="w-full h-[44px] rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] active:scale-[0.98] transition-all text-[var(--pf-i-75)] font-medium pf-fs-16 cursor-pointer flex items-center justify-center tracking-tight"
                >
                  返回关于应用
                </button>
              </div>
            </div>
          )}

        </div>

        {/* 「⋯」菜单的全屏透明遮罩：点任意空白处即关闭 */}
        {currentStep === "main" && activeActionSheetDial && (
          <div
            className="fixed inset-0 z-[58] cursor-default"
            onClick={() => setActiveActionSheetDial(null)}
          />
        )}

        {/* 表盘卡的「⋯」菜单：画在页面顶层（fixed，贴着按钮坐标），
            **不能**放回卡片里 —— 卡片带 contain: paint，会把浮层裁成卡片大小。 */}
        {currentStep === "main" && activeActionSheetDial && actionSheetPos && (() => {
          const dial = activeActionSheetDial;
          return (
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed z-[59] w-36 bg-[var(--pf-sheet)] backdrop-blur-2xl rounded-2xl shadow-[0_8px_24px_rgba(0,0,0,0.10)] border border-[var(--pf-bd-10)] p-1.5 flex flex-col gap-0.5 pf-pop-in origin-top-right"
              style={{ left: actionSheetPos.left, top: actionSheetPos.top }}
            >
              {!dial.isCurrent && (
                <button
                  type="button"
                  onClick={() => handleSetCurrentDial(dial)}
                  className="w-full px-3 py-2 text-left pf-fs-13 font-medium text-[var(--pf-ink)] hover:bg-[var(--pf-bg-5)] rounded-xl transition-colors cursor-pointer"
                >
                  设为当前
                </button>
              )}

              {/* vivo 表盘没有可编辑的图层模型；Lua / 无留档表盘也进不了编辑器 */}
              {selectedDevice.brand !== "vivo" &&
                !luaIds.current[dial.id] &&
                (!invoke || !!archivedIds.current[dial.id] || !!videoDialProjects[dial.id]) && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveActionSheetDial(null);
                      handleOpenDialEdit(dial);
                    }}
                    className="w-full px-3 py-2 text-left pf-fs-13 font-medium text-[var(--pf-ink)] hover:bg-[var(--pf-bg-5)] rounded-xl transition-colors cursor-pointer"
                  >
                    编辑表盘
                  </button>
                )}

              <button
                type="button"
                onClick={() => {
                  setActiveActionSheetDial(null);
                  requestUninstallDial(dial);
                }}
                className="w-full px-3 py-2 text-left pf-fs-13 font-medium text-[var(--pf-danger)] hover:bg-[var(--pf-danger-10)] rounded-xl transition-colors cursor-pointer"
              >
                卸载表盘
              </button>
            </div>
          );
        })()}

        {/* 二级页统一顶栏（全局层，滚动与回弹都带不走） */}
        {(() => {
          const page = SECONDARY_PAGES[currentStep];
          if (!page) return null;
          return (
            <SubPageTopBar
              title={
                currentStep === "market_detail" && marketDetail?.restype === "quickapp"
                  ? "应用详情"
                  : page.title
              }
              onBack={() => goBackOr(page.back)}
              action={
                currentStep === "onboarding_guide"
                  ? {
                      label: "重看引导",
                      onClick: () => {
                        resetStackTo("main/home");
                        window.setTimeout(() => setSpotlightOpen(true), 220);
                      }
                    }
                  : undefined
              }
            />
          );
        })()}

        {/* 底部 Tab 栏（半透明底 + 均匀模糊 + 0.5px 发丝线，Miuix 式） */}
        {currentStep === "main" && (
          <div data-pf-bottombar className="pf-bottombar pf-hairline-top absolute bottom-0 left-0 right-0 px-2 pt-2.5 safe-bottom flex items-center justify-around z-30">
            <button
              type="button"
              onClick={() => switchTab("home")}
              className={`flex-1 flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                activeTab === "home" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
              }`}
            >
              <House className="w-6 h-6 stroke-[2.2]" />
              <span className="pf-fs-12 font-medium">首页</span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("market")}
              className="flex-1 flex items-center justify-center cursor-pointer"
            >
              <span
                data-tour="market"
                className={`flex flex-col items-center gap-1 px-4 py-1 rounded-2xl transition-colors ${
                  activeTab === "market" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
                }`}
              >
                <span className="relative">
                  <Storefront className="w-6 h-6 stroke-[2.2]" />
                  {marketUpdateCount > 0 && (
                    <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--pf-amber-solid)] ring-2 ring-[var(--pf-card)]" />
                  )}
                </span>
                <span className="pf-fs-12 font-medium">集市</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("manage")}
              className="flex-1 flex items-center justify-center cursor-pointer"
            >
              <span
                data-tour="manage"
                className={`flex flex-col items-center gap-1 px-4 py-1 rounded-2xl transition-colors ${
                  activeTab === "manage" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
                }`}
              >
                <SlidersHorizontal className="w-6 h-6 stroke-[2.2]" />
                <span className="pf-fs-12 font-medium">管理</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("settings")}
              className={`flex-1 flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                activeTab === "settings" ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-35)] hover:text-[var(--pf-i-60)]"
              }`}
            >
              <GearSix className="w-6 h-6 stroke-[2.2]" />
              <span className="pf-fs-12 font-medium">设置</span>
            </button>
          </div>
        )}

        {/* 设备切换托盘（底部弹出） */}
        {isDeviceDrawerOpen && (
          <div
            className="absolute inset-0 z-50 flex flex-col justify-end"
            onClick={requestCloseDeviceDrawer}
          >
            {/* 遮罩：跟着托盘下拽变淡，关闭时一起淡出。
                这里**故意不用 backdrop-blur** —— 托盘滑出、卡片进场的整段时间里，
                背景模糊每帧都要重算，安卓 WebView 上就是「一卡一顿」的抽动源头。 */}
            <div
              className="absolute inset-0 transition-opacity duration-200"
              style={{ opacity: sheetClosing ? 0 : Math.max(0, 1 - sheetDrag / 360) }}
            >
              {/* pf-mask-in 带 fill-mode，会盖掉外层的拖动透明度，所以单独一层做入场淡入 */}
              <div className="absolute inset-0 bg-[var(--pf-mask)] pf-mask-in" />
            </div>
            {/* 底部托盘：宽度铺满屏幕，只有上方两个圆角（参考用户给的样式，颜色/圆角用我们自己的） */}
            <div
              className="relative bg-[var(--pf-card)] pf-card-border rounded-t-[28px] max-h-[88%] flex flex-col overflow-hidden sheet-up"
              style={{
                transform: sheetClosing
                  ? "translateY(100%)"
                  : sheetDrag
                    ? `translateY(${sheetDrag}px)`
                    : undefined,
                transition: sheetDragging ? "none" : "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)"
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* 抓手：按住会变深变宽，并且可以把托盘跟手拉下来 */}
              <div
                className="flex justify-center pt-2.5 pb-1.5 shrink-0 touch-none cursor-grab active:cursor-grabbing"
                onPointerDown={onHandlePointerDown}
                onPointerMove={onHandlePointerMove}
                onPointerUp={onHandlePointerUp}
                onPointerCancel={onHandlePointerUp}
              >
                <span
                  className={`h-1 rounded-full transition-all duration-150 ${
                    sheetDragging ? "w-11 bg-[var(--pf-bd-15)]" : "w-9 bg-[var(--pf-bg-15)]"
                  }`}
                />
              </div>

              {/* 标题 */}
              <div className="px-5 pt-1.5 pb-3 flex items-center justify-between shrink-0">
                <h3 className="pf-fs-20 font-semibold text-[var(--pf-ink)] tracking-tight">切换设备</h3>
                <button
                  type="button"
                  onClick={requestCloseDeviceDrawer}
                  aria-label="关闭"
                  className="-mr-2 w-10 h-10 rounded-full flex items-center justify-center text-[var(--pf-i-40)] cursor-pointer active:bg-[var(--pf-bg-5)] active:scale-95 transition-all shrink-0"
                >
                  <X className="w-5 h-5 stroke-[2]" />
                </button>
              </div>

              {/* 设备列表：当前设备排第一。橡皮筋交给全局 useRubberBand。 */}
              <div
                data-rb="y"
                data-rb-always="1"
                className="px-4 pb-4 overflow-y-auto no-scrollbar overscroll-contain min-h-0"
              >
                <div className="flex flex-col gap-2.5 py-5">
                  {/* 连不上时的引导卡：放在列表**上方**，保证一眼能看到（列表会把下方内容挤出屏幕） */}
                  {connectGuideCard}

                  {mockDevicesList.length === 0 && (
                    <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] text-center py-3 leading-relaxed">
                      {userProfile.nickname
                        ? "列表里没有设备了，点下方「重新导入小米设备」找回"
                        : "还没有设备，点下方扫描附近的手表"}
                    </p>
                  )}

                  {/* 排序与标注都按「选中的设备」而不是「已连接的设备」：
                      没连上的时候也该看得出当前盯的是哪一台（参考图里就是「当前设备 / 未连接」）。
                      每张卡延迟 30ms 依次进场，视觉上是被托盘甩出来、间距一段段拉开。 */}
                  {orderDevicesForSwitch(mockDevicesList, selectedDevice.id).map((device, index) => (
                    <div
                      key={device.id}
                      className="card-in"
                      style={{ animationDelay: `${40 + index * 30}ms` }}
                    >
                      <DeviceCard
                        device={device}
                        isCurrent={selectedDevice.id === device.id}
                        isConnecting={connectingId === device.id}
                        isConnected={isDeviceConnected && selectedDevice.id === device.id}
                        onSelect={d => {
                          // 点已连接的那台只收托盘，绝不静默断连；断开留在右侧「⋯」菜单里
                          if (isDeviceConnected && selectedDevice.id === d.id) {
                            requestCloseDeviceDrawer();
                            return;
                          }
                          handleSelectDevice(d);
                        }}
                        onMore={openDeviceMenu}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* 底部：扫描 / 重新导入 / 登录（托盘的收尾操作，固定不滚动）
                  两个按钮同一层级，靠品牌色区分：蓝色=vivo（无需账号），橙色=小米（要素材来自小米账号）。
                  「重新导入」是小米账号专属，没登录就整个不出现 —— 否则 vivo 用户会以为它是个通用功能，
                  点下去却被送去登录小米账号（用户 2026-11-15 反馈）。
                  已登小米账号或列表里有小米设备时，小米操作排在 vivo 扫描上方；没登录补登录入口。 */}
              <div className="px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom,0px))] border-t border-[var(--pf-bd-5)] shrink-0 flex flex-col gap-2">
                {(() => {
                  const vivoButton = (
                    <button
                      type="button"
                      onClick={() => {
                        // 先收托盘再进连接引导页：两个底部面板不要叠着
                        requestCloseDeviceDrawer();
                        window.setTimeout(() => pushRoute("vivo-scan"), 260);
                      }}
                      className="w-full h-[44px] rounded-full bg-[var(--pf-primary-10)] hover:bg-[var(--pf-primary-15)] text-[var(--pf-primary)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Watch className="w-4 h-4 stroke-[2]" />
                      <span>扫描附近的 vivo 手表</span>
                    </button>
                  );
                  const xiaomiButton = userProfile.nickname ? (
                    <button
                      type="button"
                      onClick={() => {
                        // 重新导入 = 把小米账号下的设备**全拉回来**：先清掉「已移除」名单，再拉一次
                        clearHiddenDevices();
                        // App 内：重新拉一次账号设备 / 已连接设备则刷新表盘列表
                        if (invoke) {
                          const addr = connected.current.addr;
                          void (async () => {
                            try {
                              if (addr) await refreshDials(addr);
                              const devices = (await invoke("xiaomi_restore")) as CloudDevice[] | null;
                              applyCloudDevices(devices);
                            } catch (err) {
                              console.error("[xiaomi_restore] 重新导入失败：", err);
                              showToast("重新导入失败，请稍后重试", "error");
                            }
                          })();
                          return;
                        }
                        // 浏览器预览：把演示列表恢复原样（删除过的设备一并回来）
                        setMockDevicesList(MOCK_DEVICES);
                      }}
                      className="w-full h-[44px] rounded-full bg-[var(--pf-xiaomi-10)] hover:bg-[var(--pf-xiaomi-15)] text-[var(--pf-xiaomi-ink)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <ArrowsClockwise className="w-4 h-4 stroke-[2]" />
                      <span>重新导入小米设备</span>
                    </button>
                  ) : null;
                  return drawerXiaomiFirst ? (
                    <>
                      {xiaomiButton}
                      {vivoButton}
                    </>
                  ) : (
                    <>
                      {vivoButton}
                      {xiaomiButton}
                    </>
                  );
                })()}
                {!userProfile.nickname && (
                  <button
                    type="button"
                    onClick={() => {
                      requestCloseDeviceDrawer();
                      window.setTimeout(() => pushRoute("login"), 260);
                    }}
                    className="w-full h-[44px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <User className="w-4 h-4 stroke-[2]" />
                    <span>登录小米账号</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 卸载表盘二次确认：精致居中 Apple 风格 Alert 对话框 */}
        {uninstallConfirmDial && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setUninstallConfirmDial(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  卸载「{uninstallConfirmDial.name}」？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  卸载后将从设备移除此表盘，通过盘坊获取的表盘可随时重装
                </p>
              </div>

              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => setUninstallConfirmDial(null)}
                  className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = uninstallConfirmDial.id;
                    const name = uninstallConfirmDial.name;
                    setUninstallConfirmDial(null);
                    // App 内：等设备真的卸载成功再移除列表项，失败则回读列表纠正显示
                    if (invoke && connected.current.addr) {
                      const addr = connected.current.addr;
                      invoke("watchface_uninstall", { addr, watchfaceId: id })
                        .then(() => {
                          setDials((prev) => prev.filter((d) => d.id !== id));
                          showToast(`已从手环卸载「${name}」`);
                          void refreshDials(addr);
                        })
                        .catch((err) => {
                          showToast(humanize(err, "uninstall"), "error");
                          void refreshDials(addr);
                        });
                      return;
                    }
                    setDials((prev) => prev.filter((d) => d.id !== id));
                    showToast(`已从手环卸载「${name}」`);
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-danger)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
                >
                  卸载
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 卸载快应用二次确认：与表盘卸载同款简洁 Alert */}
        {uninstallConfirmApp && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setUninstallConfirmApp(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  卸载快应用
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  确定从当前设备卸载「{uninstallConfirmApp.name}」吗？
                </p>
              </div>

              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => setUninstallConfirmApp(null)}
                  className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const app = uninstallConfirmApp;
                    setUninstallConfirmApp(null);
                    if (app.marketApp) uninstallMarketApp(app.marketApp);
                    else void handleConfirmUninstallQuickApp(app);
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-danger)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
                >
                  确认卸载
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 照片表盘页的安装确认：需先安装到手表，装完才能编辑壁纸 */}
        {photoInstallAsk && (() => {
          const ask = photoInstallAsk;
          return (
            <div
              className="absolute inset-0 z-[110] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
              onClick={() => setPhotoInstallAsk(null)}
            >
              <div
                className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center p-6"
                onClick={(e) => e.stopPropagation()}
              >
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  {ask.reinstall ? "重新安装表盘" : "安装照片表盘"}
                </h3>
                <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] mt-2 leading-relaxed">
                  {ask.reinstall
                    ? `需通过盘坊重新安装一次「${ask.face.name}」才能编辑壁纸，是否立即安装？`
                    : `编辑壁纸前需要先安装「${ask.face.name}」，是否立即安装？`}
                </p>
                <div className="flex gap-3 mt-6">
                  <button
                    type="button"
                    onClick={() => setPhotoInstallAsk(null)}
                    className="flex-1 h-[44px] rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] font-medium pf-fs-16 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoInstallAsk(null);
                      photoInstallTargetRef.current = ask.face.watchfaceId || ask.face.id;
                      if (ask.ownedPaid && ask.ownedVariant) {
                        runPaidInstall(ask.ownedPaid, ask.ownedVariant);
                      } else {
                        startMarketInstall(ask.face);
                      }
                    }}
                    className="flex-1 h-[44px] rounded-full bg-[var(--pf-primary-solid)] text-white font-semibold pf-fs-16 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    立即安装
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* 退出登录确认：精致居中 Apple 风格 Alert 对话框 */}
        {/* 连续 3 次连不上：主动问一句要不要看帮助（样式与「退出登录确认」同一套） */}
        {showConnectHelpPrompt && (
          <div
            className="absolute inset-0 z-[60] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setShowConnectHelpPrompt(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  连了 3 次都没成功
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  要不要看看正确的连接方法？
                </p>
              </div>
              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => setShowConnectHelpPrompt(false)}
                  className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  再试一次
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowConnectHelpPrompt(false);
                    helpFromDrawer.current = true;
                    pushRoute("connect-help");
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-primary)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  看看怎么连
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 爱发电账号二次确认：退出 / 换账号 */}
        {paidAccountConfirm && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setPaidAccountConfirm(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  {paidAccountConfirm === "switch" ? "换一个爱发电账号？" : "退出爱发电账号？"}
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  {paidAccountConfirm === "switch"
                    ? "将退出当前账号，并打开爱发电授权页，用新账号重新登录"
                    : "退出后需重新绑定，才能查看已购表盘"}
                </p>
              </div>

              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => setPaidAccountConfirm(null)}
                  className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => doPaidUnbind(paidAccountConfirm)}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-danger)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
                >
                  {paidAccountConfirm === "switch" ? "继续" : "退出"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 移除设备二次确认：只从列表移除，小米账号不动 */}
        {/* 设备卡右侧「⋯」：贴着按钮弹出的小浮窗（只有两项，不遮挡整屏）。
            连接是主操作（点卡片），断开与删除是次要操作，放这里避免误触。 */}
        {deviceMenu && (
          <>
            {/* 点空白处关掉：透明遮罩，不压暗背景（这是小浮窗不是弹窗） */}
            <div className="fixed inset-0 z-[58]" onClick={() => setDeviceMenu(null)} />
            <div
              className="fixed z-[59] w-[176px] rounded-2xl overflow-hidden bg-[var(--pf-card)] pf-card-border shadow-[0_10px_30px_rgba(0,0,0,0.16)] pf-pop-in origin-top-right"
              style={{ left: deviceMenu.x, top: deviceMenu.y }}
            >
              <button
                type="button"
                disabled={!(isDeviceConnected && selectedDevice.id === deviceMenu.device.id)}
                onClick={() => {
                  const dev = deviceMenu.device;
                  setDeviceMenu(null);
                  // 断开连接 = 断开且**不再自动重连**（与点已连接那台同一套语义）
                  handleDisconnectDevice(dev);
                }}
                className="w-full text-left px-4 py-3 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer disabled:text-[var(--pf-i-20)] disabled:cursor-default disabled:active:bg-transparent"
              >
                断开连接
              </button>

              <button
                type="button"
                onClick={() => {
                  const dev = deviceMenu.device;
                  setDeviceMenu(null);
                  setDeviceRemoveConfirm(dev);
                }}
                className="w-full text-left px-4 py-3 pf-fs-16 font-medium text-[var(--pf-danger)] border-t border-[var(--pf-bd-5)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
              >
                删除设备
              </button>
            </div>
          </>
        )}

        {deviceRemoveConfirm && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setDeviceRemoveConfirm(null)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  从列表移除「{deviceRemoveConfirm.name}」？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  {deviceRemoveConfirm.brand === "vivo"
                    ? "移除后需要重新扫描才能连回来"
                    : "小米账号里的设备不受影响；点「重新导入小米设备」即可找回来"}
                </p>
              </div>

              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => setDeviceRemoveConfirm(null)}
                  className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const dev = deviceRemoveConfirm;
                    setDeviceRemoveConfirm(null);
                    removeDeviceFromList(dev);
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-danger)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
                >
                  移除
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 视频表盘首次进入：使用建议与风险说明（固定弹窗，点遮罩不关，必须点按钮） */}
        {videoNoticeOpen && currentStep === "video_watchface" && (
          <div className="absolute inset-0 z-[90] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in">
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5 overflow-y-auto no-scrollbar min-h-0">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight text-center">
                  视频表盘使用说明
                </h3>
                <div className="mt-3 space-y-1.5 pf-fs-13 font-normal text-[var(--pf-i-50)] leading-relaxed text-center">
                  <p>1. 视频不超过 3 秒</p>
                  <p>2. 优先选择「省电」或「标准」档</p>
                  <p>3. 播放方式选择「播放 1 次」</p>
                </div>
                <div className="mt-4 space-y-1.5 pf-fs-13 font-normal text-[var(--pf-i-50)] leading-relaxed text-center">
                  <p>不按推荐设置，可能耗电加快、滑动卡顿。</p>
                  <p>在表盘界面，或同时运行比较占内存的应用时，手环可能重启；重启只会释放内存，不会损坏表盘或系统。</p>
                </div>
              </div>
              <button
                type="button"
                onClick={ackVideoNotice}
                className="w-full shrink-0 py-3.5 border-t border-[var(--pf-bd-5)] pf-fs-16 font-semibold text-[var(--pf-primary)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
              >
                我已知晓
              </button>
            </div>
          </div>
        )}

        {/* App 更新：发现新版本（开屏自动弹出；样式与「退出登录确认」同一套 Apple 风格） */}
        {appUpdatePrompt && appUpdate && (
          <div className="absolute inset-0 z-[60] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in">
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5 overflow-y-auto no-scrollbar min-h-0">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  发现新版本 v{appUpdate.version_name}
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-45)] font-normal mt-1.5 leading-relaxed whitespace-pre-line">
                  {appUpdate.notes?.trim() || "建议更新到最新版本，体验会更好"}
                </p>
                {appUpdate.mandatory && (
                  <p className="pf-fs-12 font-medium text-[var(--pf-danger)] mt-2">
                    当前版本过旧，更新后才能继续使用
                  </p>
                )}
                {appUpdate.size ? (
                  <p className="pf-fs-12 font-normal text-[var(--pf-i-30)] mt-2">
                    {Math.round((appUpdate.size / 1048576) * 10) / 10} MB，当前 v{appUpdate.current}
                  </p>
                ) : null}
              </div>
              <div
                className={`shrink-0 border-t border-[var(--pf-bd-5)] ${
                  appUpdate.mandatory ? "" : "grid grid-cols-2 divide-x divide-[var(--pf-bd-5)]"
                }`}
              >
                {!appUpdate.mandatory && (
                  <button
                    type="button"
                    onClick={() => {
                      snoozeUpdate(appUpdate.version_name);
                      setAppUpdatePrompt(false);
                    }}
                    className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                  >
                    跳过
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void startAppUpdate()}
                  className="w-full py-3.5 pf-fs-16 font-semibold text-[var(--pf-primary)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  立即更新
                </button>
              </div>
            </div>
          </div>
        )}

        {/* App 更新：下载 / 调起安装器的进度浮层（下载期间保持屏幕常亮） */}
        {appUpdatePhase && (
          <div className="absolute inset-0 z-[70] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in">
            <div className="pf-sheet-in w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] p-6 shadow-2xl text-center">
              <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                {appUpdatePhase.step === "downloading"
                  ? `正在下载 v${appUpdate?.version_name ?? ""}`
                  : "正在打开安装器"}
              </h3>
              <div className="mt-4 h-2 rounded-full bg-[var(--pf-bg-8)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--pf-primary-solid)] transition-all duration-200"
                  style={{ width: `${appUpdatePhase.step === "downloading" ? appUpdatePhase.percent : 100}%` }}
                />
              </div>
              <p className="pf-fs-12 font-normal text-[var(--pf-i-40)] mt-2.5">
                {appUpdatePhase.step === "downloading"
                  ? `${appUpdatePhase.percent}%，请保持应用在前台`
                  : "随后按系统提示点「安装」"}
              </p>
            </div>
          </div>
        )}

        {previewPicker && (
          <MarketPreviewPicker
            packages={previewPicker.face.previewPackages ?? []}
            onCancel={() => setPreviewPicker(null)}
            onInstall={packages => {
              setPreviewPicker(null);
              installMarketPreview(previewPicker.face, previewPicker.addr, packages);
            }}
          />
        )}

        {/* 全站统一安装浮层：集市/付费/本地/视频/景深都走这一层，不再跳全屏安装页 */}
        <InstallSheet
          phase={installSheetPhase}
          title={dialName}
          statusText={
            installSheetPhase === "done"
              ? installPartial
                ? `已安装 ${installPartial.installed}/${installPartial.total} 个，其余已按你的选择停止`
                : installKindRef.current === "quickapp"
                  ? "已装到你的手环"
                  : "已应用到你的手环"
              : installSheetPhase === "error"
                ? "安装没有完成"
                : progressPhase
          }
          progress={installProgress}
          etaText={
            installSheetPhase === "installing" && installProgress < 100 && installEtaSec != null
              ? `预计还需 ${formatEta(installEtaSec)}`
              : null
          }
          kind={installKindRef.current}
          error={installError}
          errorHint={
            installError?.includes("安装未确认")
              ? "重试会先删除手表上的半成品表盘，再重新安装"
              : null
          }
          stoppable={installStoppable}
          stopRequested={installStopRequested}
          onRequestStop={requestStopPaidInstall}
          canStallCancel={installStallCanCancel}
          onStallCancel={cancelStalledInstall}
          nextActionLabel={installedGenPlan ? "去做壁纸" : null}
          onNextAction={() => {
            setInstallSheetPhase("idle");
            goMakeWallpaper();
          }}
          retryLabel={installFailureUi.retryLabel}
          onRetry={installFailureUi.onRetry}
          onExportDiag={() => void exportDiag()}
          diagBusy={diagBusy}
          onClose={() => {
            setInstallError(null);
            setInstallSheetPhase("idle");
          }}
        />

        {/* 制作壁纸页「返回」时的保存确认（只在这一页新做了壁纸时才问） */}
        {genExitAsk && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={cancelGenExitAsk}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={e => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  要保存这次做的壁纸吗？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  {genPendingEdit
                    ? `这次做了 ${genSessionMade} 张，还有 1 张没生成，点保存会一起生成`
                    : `这次做了 ${genSessionMade} 张`}
                </p>
              </div>
              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => {
                    setGenExitAsk(false);
                    discardGenWallpapers();
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[#C7332B] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  不保存
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGenExitAsk(false);
                    saveGenWallpapers();
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-primary)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  保存
                </button>
              </div>
            </div>
          </div>
        )}

        {showLogoutConfirm && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setShowLogoutConfirm(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  退出当前小米账号？
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                  退出后将断开当前小米设备，已绑定的爱发电账号和已购表盘不受影响
                </p>
              </div>

              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => setShowLogoutConfirm(false)}
                  className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={xiaomiLoggingOut}
                  onClick={async () => {
                    setXiaomiLoggingOut(true);
                    try {
                      const keepVivo = invoke ? (await invoke("xiaomi_logout")) === true : false;
                      if (invoke) {
                        accountDevices.current = [];
                        setMockDevicesList(devices => devices.filter(device => device.brand === "vivo"));
                        if (!keepVivo) {
                          connected.current = { addr: null, model: null, name: null };
                          batteryOf.current = {};
                          binSession.current = null;
                          dialOptions.current = null;
                          wfItems.current = [];
                          photoDialCache.current = {};
                          archivePreviewCache.current = {};
                          setArchivePreviews({});
                          setDials([]);
                          setRenderPreviewUrl(null);
                          setConnectedId(null);
                          setIsDeviceDrawerOpen(false);
                        }
                      }
                      setUserProfile(profileFromAccount(""));
                      if (!keepVivo) {
                        setEditingDial(null);
                        setIsDeviceConnected(false);
                        resetStackTo("welcome");
                      }
                      setShowLogoutConfirm(false);
                      showToast("已安全退出");
                    } catch (e) {
                      showToast(humanize(e, "xiaomi_logout"), "error");
                    } finally {
                      setXiaomiLoggingOut(false);
                    }
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-danger)] active:bg-[var(--pf-danger-10)] transition-colors cursor-pointer"
                >
                  {xiaomiLoggingOut ? "正在退出…" : "退出登录"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 多包体安装：勾选要装哪些（表盘1..N = 安装顺序；默认全选，支持全选） */}
        {installPicker && (() => {
          const pickedCount = installPicker.picked.filter(Boolean).length;
          // 已选包体合计大小（用户最关心「这一装要传多少」）
          const pickedBytes = installPicker.files.reduce(
            (sum, f, i) => sum + (installPicker.picked[i] ? (f.size ?? 0) : 0),
            0
          );
          const pickedSize = fmtSize(pickedBytes);
          // 更新模式：没变的包不参与「全选」，默认也不勾（仍可手动勾选重装）
          const selectable = installPicker.files.map(
            (_, i) => !installPicker.updateMode || installPicker.status[i] !== "latest"
          );
          const selectableCount = selectable.filter(Boolean).length;
          const checkedSelectable = installPicker.picked.filter(
            (on, i) => selectable[i] && on
          ).length;
          const allOn = selectableCount > 0 && checkedSelectable === selectableCount;
          const someOn = checkedSelectable > 0 && !allOn;
          return (
            <div
              className="absolute inset-0 z-[80] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
              onClick={cancelInstallPicker}
            >
              <div
                className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="pt-6 px-6 pb-3 text-center">
                  <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                    {installPicker.updateMode ? "选择要更新的表盘" : "选择要安装的表盘"}
                  </h3>
                  <p className="pf-fs-13 text-[var(--pf-i-40)] font-normal mt-1.5 leading-relaxed">
                    {installPicker.updateMode
                      ? "默认只选有更新的款式，没变的可以不装"
                      : "默认全部安装，可以只勾选需要的"}
                  </p>
                </div>

                <div data-rb="y" className="max-h-[46vh] overflow-y-auto px-2 pb-1 min-h-0">
                  <button
                    type="button"
                    onClick={toggleInstallPickAll}
                    className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                  >
                    <span
                      className={`w-[22px] h-[22px] rounded-lg flex items-center justify-center shrink-0 border-2 ${
                        allOn || someOn ? "bg-[var(--pf-primary-solid)] border-[var(--pf-primary)]" : "bg-[var(--pf-card)] border-[var(--pf-bd-20)]"
                      }`}
                    >
                      {allOn ? (
                        <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                      ) : someOn ? (
                        <span className="w-2.5 h-[2px] bg-[var(--pf-card)] pf-card-border rounded-full" />
                      ) : null}
                    </span>
                    <span className="pf-fs-16 font-semibold text-[var(--pf-ink)]">
                      {installPicker.updateMode ? "全选可更新" : "全选"}
                    </span>
                  </button>
                  <div className="h-px bg-[var(--pf-bg-5)] mx-4" />
                  {installPicker.files.map((f, i) => {
                    const st = installPicker.status[i] ?? "normal";
                    return (
                      <button
                        key={f.file_id}
                        type="button"
                        onClick={() => toggleInstallPick(i)}
                        className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                      >
                        <span
                          className={`w-[22px] h-[22px] rounded-lg flex items-center justify-center shrink-0 border-2 ${
                            installPicker.picked[i] ? "bg-[var(--pf-primary-solid)] border-[var(--pf-primary)]" : "bg-[var(--pf-card)] border-[var(--pf-bd-20)]"
                          }`}
                        >
                          {installPicker.picked[i] && (
                            <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                          )}
                        </span>
                        <span className="flex-1 min-w-0 text-left">
                          <span
                            className={`block pf-fs-16 font-medium ${
                              st === "latest" ? "text-[var(--pf-i-45)]" : "text-[var(--pf-ink)]"
                            }`}
                          >
                            表盘{i + 1}
                            {f.version && (
                              <span className="ml-1.5 pf-fs-12 font-normal text-[var(--pf-i-35)]">
                                v{f.version}
                              </span>
                            )}
                          </span>
                          {installPicker.updateMode && st !== "normal" && (
                            <span
                              className={`block pf-fs-12 font-normal mt-0.5 ${
                                st === "latest"
                                  ? "text-[var(--pf-i-35)]"
                                  : st === "new"
                                    ? "text-[var(--pf-primary)]"
                                    : "text-[var(--pf-amber)]"
                              }`}
                            >
                              {st === "latest" ? "已是最新" : st === "new" ? "新增款式" : "有更新"}
                            </span>
                          )}
                        </span>
                        {/* 单个包体大小：多包体（比如 4 个配色近 40MB）装之前先有个数 */}
                        <span className="shrink-0 pf-fs-12 font-normal text-[var(--pf-i-35)] tabular-nums">
                          {fmtSize(f.size)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 已选合计：个数 + 大小（多包体一次装几十 MB，先让用户看清） */}
                <p className="px-6 pb-3 text-center pf-fs-12 font-normal text-[var(--pf-i-35)]">
                  {pickedCount > 0
                    ? `已选 ${pickedCount} 个表盘${pickedSize ? `，共 ${pickedSize}` : ""}`
                    : "至少选一个表盘"}
                </p>

                <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)] shrink-0">
                  <button
                    type="button"
                    onClick={cancelInstallPicker}
                    className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={confirmInstallPicker}
                    disabled={pickedCount === 0}
                    className={`py-3.5 pf-fs-16 font-semibold transition-colors ${
                      pickedCount === 0
                        ? "text-[var(--pf-i-25)] cursor-default"
                        : "text-[var(--pf-primary)] active:bg-[var(--pf-primary-10)] cursor-pointer"
                    }`}
                  >
                    {installPicker.updateMode
                      ? pickedCount > 1
                        ? `更新 ${pickedCount} 个表盘`
                        : "更新这个表盘"
                      : "开始安装"}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* 「我已购买」轻确认：未绑定爱发电时引导去绑定，绑完回原表盘详情页 */}
        {marketOwnedAsk && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setMarketOwnedAsk(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={e => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5 text-center">
                <div className="mx-auto w-11 h-11 rounded-full bg-[var(--pf-primary-7)] flex items-center justify-center mb-3">
                  <LockSimple className="w-5 h-5 text-[var(--pf-primary)]" weight="bold" />
                </div>
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug text-center">
                  绑定爱发电账号
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-45)] font-normal mt-1.5 leading-relaxed text-center">
                  绑定购买该表盘的爱发电账号后，系统会自动识别你已购的全部表盘并直接安装。
                </p>
              </div>
              <div className="grid grid-cols-2 border-t border-[var(--pf-bd-5)] divide-x divide-[var(--pf-bd-5)]">
                <button
                  type="button"
                  onClick={() => setMarketOwnedAsk(false)}
                  className="py-3.5 pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
                >
                  暂不
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMarketOwnedAsk(false);
                    afterBindRef.current = "market_detail";
                    goPaidBindPage();
                  }}
                  className="py-3.5 pf-fs-16 font-semibold text-[var(--pf-primary)] active:bg-[var(--pf-primary-10)] transition-colors cursor-pointer"
                >
                  去绑定爱发电
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 会员权益说明：点集市标题右侧的会员微章打开 */}
        {memberBenefitOpen && (
          <div
            className="absolute inset-0 z-50 bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 pb-5 safe-bottom pf-sheet-layer pf-mask-in"
            onClick={() => setMemberBenefitOpen(false)}
          >
            <div
              className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-[26px] shadow-2xl overflow-hidden max-h-[84vh] flex flex-col pf-sheet-in text-center"
              onClick={e => e.stopPropagation()}
            >
              <div className="pt-6 px-6 pb-5">
                <div className="mx-auto w-11 h-11 rounded-full bg-[var(--pf-amber-10)] flex items-center justify-center mb-3">
                  <CrownSimple className="w-5 h-5 text-[var(--pf-amber)]" weight="fill" />
                </div>
                <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug">
                  {memberTitle ?? "会员"}权益
                </h3>
                <p className="pf-fs-13 text-[var(--pf-i-45)] font-normal mt-1.5 leading-relaxed">
                  {memberTier === "top"
                    ? "全场普通付费表盘享 1 元会员价，尊享会员免费表盘可免费获取。"
                    : "全场普通付费表盘享 1 元会员价，不含尊享会员免费表盘（尊享免费表盘按原价计费）。"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMemberBenefitOpen(false)}
                className="w-full py-3.5 border-t border-[var(--pf-bd-5)] pf-fs-16 font-medium text-[var(--pf-ink)] active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer"
              >
                知道了
              </button>
            </div>
          </div>
        )}

        {/* 反复断开：先确认官方健康 App 状态，再给「强停 → 重连」的最短路径 */}
        <FlapRescueSheet
          open={flapRescueOpen}
          vendor={flapVendor}
          devWord={flapDevWord}
          onClose={() => setFlapRescueOpen(false)}
          onReconnect={reconnectFlapDevice}
          onToast={showToast}
        />

        {/* 3 步聚光灯界面引导：全屏遮罩 + 精准圆角镂空 */}
        <SpotlightTour open={spotlightOpen} steps={SPOTLIGHT_STEPS} onClose={closeSpotlight} />

        {/* 悬浮全局提示条：规范高 44，全圆角，底 #0C0D0E，白字 13/700
            error 用红叉，info 用蓝色信息，success 用绿勾；fixed + z-[200] 保证压在安装浮层之上 */}
        {toast && (
          <div
            className="fixed left-6 right-6 z-[200] flex justify-center pointer-events-none"
            // 浮窗跟随底栏：底栏低就往下、底栏高（编辑页应用栏/裁剪页面板）跟着抬，
            // 与底栏顶边恒定间隔 TOAST_GAP；无底栏页面用 80px 基础位置
            style={{ bottom: bottomBarH > 0 ? bottomBarH + TOAST_GAP : 80 }}
          >
            <div className="bg-[var(--pf-toast)] text-white pf-fs-13 font-medium min-h-[44px] max-w-full px-5 py-2.5 rounded-2xl flex items-center gap-2 text-center animate-in fade-in slide-in-from-bottom-2 duration-200 shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
              {toast.kind === "error" ? (
                <X className="w-4 h-4 text-[var(--pf-danger)] stroke-[2.5] shrink-0" />
              ) : toast.kind === "info" ? (
                <Info weight="fill" className="w-4 h-4 text-[var(--pf-primary)] shrink-0" />
              ) : (
                <Check className="w-4 h-4 text-[var(--pf-ok)] stroke-[2.5] shrink-0" />
              )}
              <span className="min-w-0 whitespace-normal break-words leading-snug">{toast.msg}</span>
            </div>
          </div>
        )}

      </div>
    </div>
    </IconContext.Provider>
  );
}
