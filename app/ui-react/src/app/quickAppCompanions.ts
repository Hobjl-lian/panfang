import type { ScreenInfo } from "../tauri";

export type QuickAppProfileKey = "band_pro" | "band_std";

export interface QuickAppWallpaperProfile {
  key: QuickAppProfileKey;
  label: string;
  screen: ScreenInfo;
}

export interface QuickAppCompanion {
  packageNames: string[];
  actionLabel: string;
  title: string;
  launchPage: string;
  supportsReset: boolean;
}

export interface QuickAppGenTarget {
  packageName: string;
  appName: string;
  profileKey: QuickAppProfileKey;
  launchPage: string;
  supportsReset: boolean;
  screen: ScreenInfo;
}

export interface QuickAppSendProgress {
  stage: string;
  acknowledgedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface QuickAppSendState {
  open: boolean;
  sending: boolean;
  done: boolean;
  stage: string;
  percent: number;
  error: string | null;
  needManualOpen: boolean;
}

/**
 * 支持与盘坊 APP 通信编辑的快应用注册表（按包名索引）。
 * 后续新增合作快应用或官方快应用时，直接往这里追加一条配置即可。
 */
export const QUICKAPP_COMPANIONS: QuickAppCompanion[] = [
  {
    packageNames: ["com.hiddenmode.sixone.hobjl"],
    actionLabel: "编辑",
    title: "更换壁纸",
    launchPage: "pages/index",
    supportsReset: true,
  },
];

export function findQuickAppCompanion(
  packageName?: string | null,
): QuickAppCompanion | null {
  const pkg = packageName?.trim();
  if (!pkg) return null;
  return (
    QUICKAPP_COMPANIONS.find((item) => item.packageNames.includes(pkg)) ?? null
  );
}

/**
 * 解析当前已连接设备对应的伪装模式壁纸规格：
 * - 小米手环 9 Pro / 10 Pro → 336×480 (R52)
 * - 小米手环 10 / 11 → 212×520 (R106)
 */
export function resolveQuickAppWallpaperProfile(
  device: { model?: string | null; name?: string | null; brand?: string | null } | null | undefined,
): QuickAppWallpaperProfile | null {
  if (!device || device.brand === "vivo") return null;
  const raw = `${device.model ?? ""} ${device.name ?? ""}`.toLowerCase();
  if (
    /band\s*(9|10)\s*pro|手环\s*(9|10)\s*pro|\bm2402|\bn67|\bp67|\bxmb(9|10)p\b/.test(
      raw,
    )
  ) {
    return {
      key: "band_pro",
      label: "小米手环 9 Pro / 10 Pro",
      screen: { width: 336, height: 480, radius: 52, shape: "square" },
    };
  }
  if (
    /band\s*(10|11)\b|手环\s*(10|11)\b|\bm2457|\bo66|\bq66|\bxmb(10|11)\b/.test(raw)
  ) {
    return {
      key: "band_std",
      label: "小米手环 10 / 11",
      screen: { width: 212, height: 520, radius: 106, shape: "square" },
    };
  }
  return null;
}

export function quickAppStageLabel(stage: string, percent: number): string {
  switch (stage) {
    case "preparing":
      return "正在处理背景与预览图…";
    case "launching":
      return "正在唤醒手表上的快应用…";
    case "handshake":
      return "正在与手表快应用握手…";
    case "background":
      return `正在传输壁纸背景 (${percent}%)…`;
    case "preview":
      return `正在传输预览缩略图 (${percent}%)…`;
    case "committing":
      return "正在写入并应用到手表…";
    case "committed":
      return "壁纸已更新到手表";
    default:
      return percent > 0 ? `正在传输壁纸 (${percent}%)…` : "准备发送…";
  }
}
