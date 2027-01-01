import type { GenPhoto, ScreenInfo } from "../tauri";
import type { DeviceItem } from "./types";
import { DEVICE_CODE_LABELS, smallRoundCanvas, xiaomiCodeFromSources } from "./xiaomiModels.ts";

export function formatShortDeviceLabel(raw: string): string {
  const parts = raw
    .split(/[/、|｜,+]+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return raw;

  let lastSeries: "Mi" | "RW" | "MiS" | "vW" | "" = "";

  const shortenOne = (name: string): string => {
    const s = name.replace(/\s+/g, " ").trim().replace(/((?:手环|band)\s*1[01])\s*NFC\s*版?$/i, "$1");
    let m: RegExpMatchArray | null;
    if (/NFC|eSIM|Sport|\d+mm|周年|玄戒|透明/i.test(s)) {
      return s.replace(/^(?:小米|Xiaomi)\s*(?:手表|Watch)\s*/i, "Mi ")
        .replace(/^(?:小米|Xiaomi)\s*(?:手环|Smart\s*Band)\s*/i, "Mi")
        .replace(/^(?:红米|Redmi)\s*(?:手表|Watch)\s*/i, "RW");
    }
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

const REDMI_WATCH_VARIANT = /(?:红米(?:手表)?|redmi(?:watch)?|xmrw|rw)([56])(?:[()（）【】]*)(活力(?:版)?|青春(?:版)?|lite|active)/i;
const REDMI_WATCH_STANDARD = /(?:红米(?:手表)?|redmi(?:watch)?|xmrw|rw)[56](?!\d)/i;

function compactDeviceIdentity(raw: string): string {
  return raw.toLowerCase().replace(/[\s_\/-]+/g, "");
}

export function isUnsupportedRedmiWatchName(raw: string): boolean {
  const normalized = compactDeviceIdentity(raw);
  return normalized.includes("q65acn") || REDMI_WATCH_VARIANT.test(normalized);
}

function displayCode(model?: string | null, name?: string | null) {
  // 蓝牙广播名称可能带有四位设备尾号，仅在显示和预览时去掉。
  return xiaomiCodeFromSources([model, name?.replace(/\s+[0-9a-f]{4}$/i, "")]);
}

/** 归类为简短的标准设备名，保留会改变兼容性或用于区分机型的后缀。 */
export function formatCleanDeviceName(name?: string | null, model?: string | null): string {
  const src = `${name || ""} ${model || ""}`.replace(/\s+/g, " ").trim();
  if (!src) return "未知设备";
  const normalized = compactDeviceIdentity(src);
  if (normalized.includes("q65acn")) return "红米手表 6 活力版";
  const variant = normalized.match(REDMI_WATCH_VARIANT);
  if (variant) {
    const suffix = /^(?:活力|active)/.test(variant[2]) ? "活力版" : "青春版";
    return `红米手表 ${variant[1]} ${suffix}`;
  }
  const code = displayCode(model, name);
  if (code) return DEVICE_CODE_LABELS[code];
  const rules: Array<[RegExp, string]> = [
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*10\s*pro|\bp67/i, "小米手环 10 Pro"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*9\s*pro|\bm2402|\bn67/i, "小米手环 9 Pro"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*8\s*pro|\bm2333|\bm67/i, "小米手环 8 Pro"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*11\b|\bq66|\bxmb11\b/i, "小米手环 11"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*10\b|\bm2457|\bo66|\bxmb10\b/i, "小米手环 10"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*9\b|\bm2345|\bn66|\bxmb9\b/i, "小米手环 9"],
    [/(?:小米|xiaomi)?\s*(?:智能)?(?:手环|smart\s*band|band)\s*8\b|\bm2239|\bm66/i, "小米手环 8"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*6\b|\bm2445|\bp65|\bxmrw6\b/i, "红米手表 6"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*5\s*esim|\bo65m(?:cn)?\b|\bxmrw5xring\b/i, "红米手表 5 eSIM"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*5\b|\bm2428|\bo65|\bxmrw5\b/i, "红米手表 5"],
    [/(?:红米|redmi)\s*(?:手表|watch)\s*4\b|\bm2315|\bn65/i, "红米手表 4"],
    [/(?:小米|xiaomi)\s*(?:手表|watch)\s*s5\b|\bp62|\bxmws5\b|\bxms5\b/i, "小米 Watch S5 46mm"],
    [/(?:小米|xiaomi)\s*(?:手表|watch)\s*5\b|\bo61|\bxmw5\b/i, "小米 Watch 5"],
    [/(?:小米|xiaomi)\s*(?:手表|watch)\s*s4\b|\bo62|\bxmws4\b/i, "Xiaomi Watch S4 47mm"],
    [/(?:小米|xiaomi)\s*(?:手表|watch)\s*s3\b|\bn62|\bxmws3\b/i, "Xiaomi Watch S3"],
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

/** 连接设备的型号和名称用于编辑页的即时预览，安装前由 Rust 确认尺寸。 */
export function inferDeviceScreen(
  device: { model?: string; name?: string } | null | undefined,
): ScreenInfo | null {
  const raw = `${device?.model ?? ""} ${device?.name ?? ""}`.toLowerCase();
  const normalized = compactDeviceIdentity(raw);
  const variant = normalized.match(REDMI_WATCH_VARIANT);
  if (normalized.includes("q65acn") || (variant?.[1] === "6" && /^(?:活力|active)/.test(variant[2]))) {
    return null;
  }
  if (/n65b/i.test(device?.model ?? "")) {
    return { width: 410, height: 502, radius: 116, shape: "square" };
  }
  if (variant) return null;
  const code = displayCode(device?.model, device?.name);
  if (smallRoundCanvas(code)) return { width: 464, height: 464, radius: 232, shape: "circle" };
  if (code === "xmws5" || code === "xmw5") return { width: 480, height: 480, radius: 240, shape: "circle" };
  if (code === "xmb10" || code === "xmb10nfc" || code === "xmb11" || code === "xmb11nfc") {
    return { width: 212, height: 520, radius: 106, shape: "run" };
  }
  if (/(?:vivo|iqoo)\s*watch\s*gt\s*2|wa2536/.test(raw)) {
    return { width: 432, height: 514, radius: 104, shape: "square" };
  }
  if (/(?:vivo|iqoo)\s*watch\s*gt\b/.test(raw)) {
    return { width: 390, height: 450, radius: 90, shape: "square" };
  }
  if (/vivo\s*watch\s*[356]\b|iqoo\s*watch\b/.test(raw)) {
    return { width: 466, height: 466, radius: 233, shape: "circle" };
  }
  if (REDMI_WATCH_STANDARD.test(normalized) || /m2428|m2445|o65m?|p65/.test(raw)) {
    return { width: 432, height: 514, radius: 104, shape: "square" };
  }
  if (/redmi watch 4|红米手表\s*4|m2315|n65(?!a|b)/.test(raw)) {
    return { width: 390, height: 450, radius: 90, shape: "square" };
  }
  if (/band\s*(8|9|10)\s*pro|手环\s*(8|9|10)\s*pro|m2333|m2402|n67|m67|p67|xmb(?:8|9|10)p/.test(raw)) {
    return { width: 336, height: 480, radius: 45, shape: "square" };
  }
  if (/band\s*(10|11)|手环\s*(10|11)|m2457|o66|q66|xmb1[01]/.test(raw)) {
    return { width: 212, height: 520, radius: 106, shape: "run" };
  }
  if (/band\s*[89]\b|手环\s*[89](?!\d)|m2239|m2345|m66|n66|xmb9\b/.test(raw)) {
    return { width: 192, height: 490, radius: 96, shape: "run" };
  }
  if (/(?:小米|xiaomi)\s*(?:手表|watch)\s*s?5\b|p62|o61|q61|l61|xmws5|xms5/.test(raw)) {
    return { width: 480, height: 480, radius: 240, shape: "circle" };
  }
  if (/watch\s*s[34]|手表\s*s[34]|n62|o62|o63|q63|xmws[34]/.test(raw)) {
    return { width: 464, height: 464, radius: 232, shape: "circle" };
  }
  return null;
}

/**
 * AstroBox 设备代号 → 展示名。
 *
 * 服务端有一份同样内容的 `model_display_name`（生成接口文案用）；这里是给本地 toast 用的。
 * **加机型时两边一起加**——服务端那份在 `server/src/market.rs` 的 `MODEL_RULES`。
 */

export function roundRectPath(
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

/** 层卡片/浮层上的短标签：背景照片 → 背景，相框内照片 → 相框内 */
export function genSlotLabel(photo: GenPhoto, count: number) {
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

export function formatEta(seconds: number): string {
  const rounded = Math.max(5, Math.ceil(seconds / 5) * 5);
  if (rounded < 60) return `${rounded} 秒`;
  if (rounded >= 3600) return "超过 1 小时";
  const minutes = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
}


export function dedupeNames(names: string[]): string[] {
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
export function slotLabelFor(order: number): string {
  if (order === 0) return "顶部槽位";
  if (order === 1) return "底部数据槽";
  return `槽位 ${order + 1}`;
}

/** 演示态（未连接设备 / 浏览器预览）的两张容器卡片：与设计稿的默认选择完全一致 */

export function profileFromAccount(acc: string): { nickname: string; phoneTail: string; avatarInitial: string } {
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
export function fmtBattery(battery: number | null | undefined): string {
  return battery === null || battery === undefined ? "--" : String(battery);
}

/**
 * 包体大小（勾选安装时让用户心里有数）：< 1MB 用 KB，其余一位小数 MB。
 * 拿不到大小（老服务端没有 size）返回空串，界面就不显示这一列。
 */
export function fmtSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / 1024 / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/**
 * 集市筛选用标签：付费/免费永远排最前面（它们是资源性质，不是风格），
 * 其余按出现次数降序（大家用得多的先露头）。
 */

export function orderDevicesForSwitch(devices: DeviceItem[], currentId: string | null): DeviceItem[] {
  if (!currentId) return devices;
  const current = devices.find(device => device.id === currentId);
  if (!current) return devices;
  return [current, ...devices.filter(device => device.id !== currentId)];
}

/** 蓝牙地址：真机是 MAC（大写冒号分隔）；浏览器演示态的假 id 不显示这一行 */
export function formatDeviceAddr(addr: string): string | null {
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
