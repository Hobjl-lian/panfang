import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "../tauri";

export function useWatchfaceDeviceScreen(
  addr: string,
  model: string,
  name: string,
  connected: boolean,
) {
  const key = JSON.stringify([addr, model, name, connected]);
  const [lookup, setLookup] = useState<{ key: string; size: [number, number] | null }>();
  const screen = lookup?.key === key ? lookup.size : null;
  const resolving = !!invoke && !!(addr || model || name) && lookup?.key !== key;
  const message = resolving ? "正在识别当前设备，请稍后再试" : "当前设备暂未适配";

  useEffect(() => {
    if (!invoke || !(addr || model || name)) return;
    let alive = true;
    void invoke("paid_device_screen", {
      addr: addr || null,
      model: model || null,
      device: name || null,
    })
      .then((result: { screen?: [number, number] | null } | null) => {
        const size = result?.screen;
        if (alive) setLookup({
          key,
          size: size && size[0] > 0 && size[1] > 0 ? size : null,
        });
      })
      .catch(() => {
        if (alive) setLookup({ key, size: null });
      });
    return () => { alive = false; };
  }, [addr, model, name, key]);

  // 安装浮层可能在设备状态变化后重试原任务。
  const installLookup = useRef<typeof lookup>(undefined);
  useLayoutEffect(() => {
    installLookup.current = connected && addr && screen ? lookup : undefined;
    return () => { installLookup.current = undefined; };
  }, [addr, connected, lookup, screen]);
  const ensureCurrentScreen = () => {
    if (!screen || installLookup.current !== lookup) {
      throw new Error("设备连接状态已变化，请确认当前设备后重新安装");
    }
  };
  return { screen, resolving, message, ensureCurrentScreen };
}
