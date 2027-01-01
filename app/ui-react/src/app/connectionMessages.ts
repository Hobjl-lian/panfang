import type { CloudDevice } from "../tauri";
import { normalizeMac } from "./deviceStore.ts";
import { vivoConnectHint } from "./errorDisplay.ts";

/**
 * 连接/扫描失败时**唯一的屏幕提示**（技术细节只进 console，长文与 MAC 不上屏）。
 * 手环不在「连接新手机」模式时后端各种失败原因都会归结到这一句可操作的话上。
 */
const CONNECT_HINT = "请在设备上打开「设置 → 系统管理 → 连接新手机」，进入该模式后才能扫描到设备";
export const AUTHKEY_SYNC_HINT = "恢复出厂设置、换账号或重新绑定后，手表密钥会更新。请核对盘坊登录的是否为小米运动健康同一个小米账号，在小米运动健康重新绑定并同步后，再点「同步设备」或「切换小米账号」。";
export const AUTHKEY_MISSING_HINT = `缺少设备密钥。${AUTHKEY_SYNC_HINT}`;
export const AUTHKEY_INVALID_HINT = `设备密钥格式有误。${AUTHKEY_SYNC_HINT}`;
export const AUTHKEY_DEVICE_MISSING_HINT = "当前小米账号列表里找不到这台设备，请核对是否登录了与小米运动健康相同的小米账号（必要时点「切换小米账号」），重新绑定并同步后再导入设备。";
export const authkeyPreflightHint = (raw: string): string | null => {
  if (raw.startsWith("AUTHKEY_HMAC_MISMATCH:") || /auth\s*hmac\s*mismatch/i.test(raw)) return AUTHKEY_SYNC_HINT;
  if (raw.startsWith("AUTHKEY_MISSING:")) return AUTHKEY_MISSING_HINT;
  if (raw.startsWith("AUTHKEY_INVALID:")) return AUTHKEY_INVALID_HINT;
  return null;
};
export const isValidAuthkey = (key: string) => key.length === 32 && !/[^0-9a-f]/i.test(key);
export const cloudRefreshFailure = (error: unknown) => {
  const message = String(error);
  if (message.startsWith("XIAOMI_SESSION_MISSING:")) return "session_missing";
  if (message.startsWith("XIAOMI_SESSION_EXPIRED:")) return "session_expired";
  if (message.startsWith("XIAOMI_NETWORK_FAILED:")) return "network_failed";
  return "cloud_refresh_failed";
};
export const findCloudDevice = (devices: CloudDevice[], addr: string) => {
  const mac = normalizeMac(addr);
  return devices.find(d => d.mac && normalizeMac(d.mac) === mac);
};

/**
 * 连接失败时上屏的**一句操作指引**（按原因给，不再一律「请进连接新手机」）：
 * 超时 / 没发现设备 / 认证没通过，这三种情况用户要做的事不一样。
 * 技术细节（MAC、后端原文、堆栈）仍然只进 console 与后台打点。
 */
export const connectHintFor = (raw: string, brand: "xiaomi" | "vivo"): string => {
  const authkeyHint = brand === "xiaomi" ? authkeyPreflightHint(raw) : null;
  if (authkeyHint) return authkeyHint;
  if (brand === "xiaomi" && (raw.includes("invalid authkey hex len") || raw.includes("invalid authkey non-hex char"))) {
    return AUTHKEY_INVALID_HINT;
  }
  const vivoHint = brand === "vivo" && vivoConnectHint(raw);
  if (vivoHint) return vivoHint;
  const holder = brand === "vivo" ? "vivo 健康" : "小米运动健康";
  const word = brand === "vivo" ? "手表" : "手环";
  if (raw.includes("BT_ADAPTER_OFF") || raw.includes("手机蓝牙未开启")) {
    return "手机蓝牙未开启，请先打开蓝牙后再试";
  }
  if (raw.includes("BT_PERMISSION_DENIED")) {
    return "缺少「附近的设备」蓝牙权限，请在系统设置中允许后重试";
  }
  if (raw.includes("BT_BAD_ADDRESS")) {
    return "设备蓝牙地址异常，请重新同步设备列表后再试";
  }
  if (raw.includes("AUTH_HMAC_MISMATCH")) {
    return AUTHKEY_SYNC_HINT;
  }
  if (/\bAUTH_RESPONSE_TIMEOUT\b/i.test(raw)) {
    return `蓝牙已连上，但${word}没有回应认证请求。请重启${word}，回到「连接新手机」界面后再试`;
  }
  if (/\bAUTH_DEVICE_REJECTED\b|device rejected authentication/i.test(raw)) {
    const subcode = raw.match(/(?:设备回码|account error)\s*(\d+)\b/i)?.[1];
    return `${word}拒绝了本次认证${subcode ? `（错误码 ${subcode}）` : ""}。请在${holder}中确认绑定的是这台设备，同步设备后再试`;
  }
  if (raw.includes("PROTO_HELLO_WRITE_FAILED")) {
    return `已连上蓝牙但握手包发送失败，请关闭${holder}并重启${word}后重试`;
  }
  if (/\bGATT_SERVICE_MISSING\b/i.test(raw)) {
    return `蓝牙已连上，但没有找到${word}的兼容服务。请重新进入「连接新手机」后重试，仍失败时检查${word}系统更新`;
  }
  if (/\bGATT_(?:SERVICE_DISCOVERY|DISCOVERY)_(?:FAILED|TIMEOUT)\b|\bGATT_CONNECT_FAILED:\s*discovery\b/i.test(raw)) {
    return `蓝牙已连上，但未能读取${word}的蓝牙服务。请关闭手机蓝牙再打开，让${word}停在「连接新手机」界面后重试`;
  }
  if (/\bGATT_SUBSCRIBE_FAILED\b/i.test(raw)) {
    return `蓝牙已连上，但手机未能接收${word}的蓝牙通知。请重启手机蓝牙，让${word}回到「连接新手机」界面后重试`;
  }
  if (/\bGATT_CONNECT_FAILED\b/i.test(raw)) {
    return `手机未能与${word}建立低功耗蓝牙连接。请将设备靠近手机，让它停在「连接新手机」界面后重试`;
  }
  if (/\bRFCOMM_CONNECT_DEADLINE\b|没有和手环建立 SPP 通道/i.test(raw)) {
    return `建立蓝牙连接超时，请让${word}停在「连接新手机」界面，并确认它没有连着其他手机后重试`;
  }
  if (/\bRFCOMM_(?:CANDIDATES_EXHAUSTED|SOCKET_CREATE_FAILED)\b|无法建立手环 SPP 蓝牙通道/i.test(raw)) {
    return `手机未能与${word}建立经典蓝牙连接，请让${word}停在「连接新手机」界面，并确认它没有连着其他手机后重试`;
  }
  if (/\bAUTH_LINK_DROPPED\b/i.test(raw) || /\bLINK_DROPPED\b.*(?:认证|已连上蓝牙但连接很快断开)/i.test(raw)) {
    return `蓝牙在认证期间断开。请把${word}靠近手机，退出${holder}后回到「连接新手机」界面再试`;
  }
  if (
    raw.startsWith("BT_LINK_UNSTABLE:") ||
    raw === "session-not-ready" ||
    /LINK_DROPPED|蓝牙已断开|蓝牙通道断开|连接很快断开|连接已断开|连接未稳定|socket closed|broken pipe|connection reset|disconnected|channel closed/i.test(raw)
  ) {
    return `蓝牙连接未能保持，请把${word}靠近手机，确认它没有连着其他手机后再试`;
  }
  if (raw.includes("认证") || raw.includes("创建设备")) {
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
    return `连接超时：${word}没有回应，请确认它没被别的手机或${holder}占用`;
  }
  return CONNECT_HINT;
};
