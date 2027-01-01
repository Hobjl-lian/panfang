import { guideUpgrade } from "../app/errorDisplay";
import { pluginErrorText } from "./displayError";
import { useRef, useState } from "react";
import { fetchInstalledPlugins } from "./frontbridge";
import { evaluateInstalledPluginsKillSwitch } from "./killSwitchSync";
import { installPluginFromUrl, requestPluginDownloadManifest } from "./pluginMarketApi";
import { matchingPlugin, validateDownload, type PluginLink } from "./requiredPlugin";
import type { PluginKillSwitchRule, RequiredPlugin } from "./types";

type Prompt = { opensPlugin: boolean; name: string; plugin: RequiredPlugin; busy?: boolean; error?: string; accept: () => void };

export function useRequiredPlugin(rules: () => PluginKillSwitchRule[], connected: (addr: string) => boolean) {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const pending = useRef<((link: PluginLink | null) => void) | null>(null);
  const executing = useRef(false);
  function close(link: PluginLink | null = null) {
    if (executing.current) return;
    const resolve = pending.current;
    pending.current = null;
    setPrompt(null);
    resolve?.(link);
  }
  async function find(plugin: RequiredPlugin) {
    const list = await fetchInstalledPlugins();
    return matchingPlugin(plugin, list, evaluateInstalledPluginsKillSwitch(list, rules()).blockedPluginIds);
  }
  // 用户已在联装清单确认，复用配套插件的加密下载、校验与重读流程。
  async function ensureInstalled(plugin: RequiredPlugin, addr: string) {
    const checkDevice = () => {
      if (!connected(addr)) throw new Error("设备连接已变更，请返回作品重新安装");
    };
    checkDevice();
    let local = await find(plugin);
    if (!local) {
      const response = await requestPluginDownloadManifest(plugin.versionId);
      if (response.status !== "ok") throw new Error(guideUpgrade(response) || response.message || "配套插件暂时无法下载");
      const manifest = response.data;
      validateDownload(plugin, manifest);
      checkDevice();
      const result = await installPluginFromUrl({
        ...manifest,
        pluginId: plugin.pluginId, versionId: plugin.versionId,
        sha256Plain: plugin.sha256Plain, fileName: "companion-" + plugin.sha256Plain + ".abp",
      });
      if (!result.ok) throw new Error(result.message);
      local = await find(plugin);
    }
    if (!local) throw new Error("未能确认配套插件的安装结果，请重试");
    checkDevice();
    return local;
  }
  function prepare(plugin: RequiredPlugin, name: string, addr: string, opensPlugin = false): Promise<PluginLink | null> {
    if (pending.current) return Promise.resolve(null);
    return new Promise(resolve => {
      pending.current = resolve;
      const accept = async () => {
        if (executing.current || pending.current !== resolve) return;
        executing.current = true;
        setPrompt({ opensPlugin, name, plugin, accept, busy: true });
        try {
          const local = await ensureInstalled(plugin, addr);
          executing.current = false;
          close({ localId: local.pluginId, marketId: plugin.pluginId, digest: plugin.sha256Plain });
        } catch (error) {
          executing.current = false;
          setPrompt({ opensPlugin, name, plugin, accept, error: pluginErrorText(error, "无法核实配套插件，请稍后重试") });
        }
      };
      // 相同发布包已经安装且可用时，无须再让用户确认一次。
      void find(plugin).then(local => {
        if (pending.current !== resolve) return;
        if (local && connected(addr)) {
          close({ localId: local.pluginId, marketId: plugin.pluginId, digest: plugin.sha256Plain });
        } else setPrompt({ opensPlugin, name, plugin, accept });
      }).catch(error => setPrompt({ opensPlugin, name, plugin, accept, error: pluginErrorText(error, "无法核实配套插件，请稍后重试") }));
    });
  }
  return { prepare, ensureInstalled, prompt, close };
}
