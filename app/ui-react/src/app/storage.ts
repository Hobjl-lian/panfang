import { APP_UPDATE_SNOOZE_KEY, APP_UPDATE_SNOOZE_MS, KNOWN_ROUTES, ONBOARDING_KEY, ROUTE_LOOKUP, UI_STORE_KEY, VIVO_DEVICES_KEY } from "./constants";
import type { DeviceItem, FlowStep, OnboardingSource, PersistedUi, TabKey } from "./types";

export function readStoredFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

/** 写入本地持久化开关 */
export function storeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* 忽略：无 localStorage 时只在内存生效 */
  }
}

/** 读取本地持久化的字符串列表（无 localStorage / 坏数据一律当空） */
export function readStoredList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const arr = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 写入本地持久化的字符串列表（失败静默：无 localStorage 时只在内存生效） */
export function storeList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* 忽略 */
  }
}

/** 点叉关闭时记住的版本（同一版本静默 24 小时，强制更新不受限） */

export function readUpdateSnooze(): { version: string; at: number } | null {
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

export function snoozeUpdate(version: string | undefined) {
  if (!version) return;
  try {
    localStorage.setItem(APP_UPDATE_SNOOZE_KEY, JSON.stringify({ version, at: Date.now() }));
  } catch {
    /* 存不下就本次会话生效，下次开屏会再弹一次 */
  }
}

// ================= 页面栈 / 页面恢复（逐级返回 + 退出 App 后回到上次页面） =================

const LAST_CONNECTED_BRAND = "panfang.lastConnectedBrand";

function readBrand(key: string): OnboardingSource | null {
  try {
    const v = localStorage.getItem(key);
    return v === "xiaomi" || v === "vivo" ? v : null;
  } catch {
    return null;
  }
}

export const readOnboarding = () => readBrand(ONBOARDING_KEY);
export const readLastConnectedBrand = () => readBrand(LAST_CONNECTED_BRAND);

export function storeLastConnectedBrand(brand: OnboardingSource) {
  try {
    localStorage.setItem(LAST_CONNECTED_BRAND, brand);
  } catch { /* 本次会话仍可用 */ }
}

export function storeOnboarding(src: OnboardingSource) {
  try {
    localStorage.setItem(ONBOARDING_KEY, src);
  } catch {
    /* 忽略：无 localStorage 时只在本次会话内生效 */
  }
}

export function readVivoDevices(): DeviceItem[] {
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

export function storeVivoDevices(list: DeviceItem[]) {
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

export function parseRoute(route: string): { step: FlowStep; tab: TabKey } {
  const hit = ROUTE_LOOKUP[route];
  return hit ? { step: hit.step, tab: hit.tab } : { step: "main", tab: "home" };
}

/** 已知路由集合（持久化恢复白名单）：从表里推，不再手抄一份 */

export function readPersistedUi(): PersistedUi | null {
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
export function writePersistedUi(v: PersistedUi) {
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
export function migratedPluginTab(p: PersistedUi | null) {
  return [...(p?.stack ?? [])].reverse().find(r => typeof r === "string" && r.startsWith("main/")) === "main/plugins";
}

export function sanitizeBootStack(p: PersistedUi | null): string[] {
  const raw = (p?.stack || []).map(r => r === "main/plugins" ? "main/market" : r).filter(r => KNOWN_ROUTES.includes(r));
  const lastMain = [...raw].reverse().find(r => r.startsWith("main/"));
  const rest = raw.filter(r => !r.startsWith("main/"));
  // 恢复旧版模板页时补齐展柜。vivo 不保留相册页及其下游编辑现场。
  const photo = rest.findIndex(route => ["photo-home", "photo-templates", "photo-trial"].includes(route));
  if (photo >= 0) {
    if (p?.device?.brand === "vivo") rest.splice(photo);
    else if (rest[photo] === "photo-templates") rest.splice(photo, 0, "photo-home");
  }
  const stack = (lastMain ? [lastMain, ...rest] : rest).slice(-20);
  if (!stack.length) return ["welcome"];
  // 登录页不再是根页面：旧存档以 login 为根时补一层首屏，返回/侧滑能退回首屏
  if (stack[0] === "login") stack.unshift("welcome");
  // Key 用户、移除最后一台设备的老用户仍可回到主界面。主动退出小米账号会重置到 welcome。
  const loggedIn = !!p?.profile?.nickname;
  if (
    !loggedIn &&
    !readLastConnectedBrand() &&
    !(lastMain && (readOnboarding() || p?.device?.id)) &&
    !(readOnboarding() === "vivo" && readVivoDevices().length > 0) &&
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
