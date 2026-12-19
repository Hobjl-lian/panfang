import { version as installedVersion } from "../../package.json";
import { hasTauri, type AppUpdateCheck } from "../tauri";

const MANDATORY_UPDATE_KEY = "panfang.mandatoryUpdate";

export function readMandatoryUpdate(): AppUpdateCheck | null {
  if (!hasTauri) return null;
  try {
    const update = JSON.parse(localStorage.getItem(MANDATORY_UPDATE_KEY) ?? "null") as AppUpdateCheck | null;
    // 覆盖安装会保留 WebView 存储，只恢复为当前已安装版本保存的强制更新。
    if (update?.current === installedVersion && update.available === true && update.mandatory === true) {
      return update;
    }
  } catch {
    // 存储不可用时，启动检查仍会从服务端确认是否需要更新。
  }
  return null;
}

export function rememberMandatoryUpdate(update: AppUpdateCheck) {
  try {
    if (update.available && update.mandatory) {
      localStorage.setItem(MANDATORY_UPDATE_KEY, JSON.stringify(update));
    } else {
      localStorage.removeItem(MANDATORY_UPDATE_KEY);
    }
  } catch {
    // 存储不可用时，本次会话仍保留检查结果。
  }
}
