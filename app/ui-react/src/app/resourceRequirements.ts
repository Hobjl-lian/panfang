import type { DeviceRuntime } from "./deviceSections";
import type { MarketFace } from "../tauri";
import type { ResourcePluginExt } from "../plugin/types";

/** 与平台约定：1–4 段非负整数。缺版本或格式未知时不推断为已满足。 */
export function meetsVersion(current: string | null | undefined, minimum?: string | null) {
  if (!minimum) return true;
  const parse = (value?: string | null) => {
    const raw = value?.trim().replace(/^v/i, "");
    if (!raw || !/^\d+(?:\.\d+){0,3}$/.test(raw)) return;
    const parts = raw.split(".").map(Number);
    return parts.every(Number.isSafeInteger) ? parts : undefined;
  };
  const have = parse(current);
  const need = parse(minimum);
  if (!have || !need) return false;
  for (let i = 0; i < 4; i++) {
    const difference = (have[i] ?? 0) - (need[i] ?? 0);
    if (difference) return difference > 0;
  }
  return true;
}

/** 只能用平台核准的实测映射。框架内部编号不能当作管理器发行版本。 */
export function verifiedManager(runtime: DeviceRuntime, component?: MarketFace["officialComponent"]) {
  if (component?.component !== "corona") return true;
  const expected = component.managerRuntime;
  return !!component.managerVersion && !!expected?.targetId && !runtime.safeMode && runtime.errorCode === 0 &&
    runtime.frameworkRevision === expected.frameworkRevision && runtime.targetId === expected.targetId;
}

export function officialHardwareMatches(component: MarketFace["officialComponent"], device?: {
  model?: string; productDevice?: string;
} | null) {
  if (!component) return true;
  const hardware = new Set([device?.model, device?.productDevice]
    .map(value => value?.trim().toUpperCase() || "").filter(value => /^M\d{4}[BW]1$/.test(value)));
  return hardware.size === 1 && !!component.hardwareModels?.some(model => hardware.has(model));
}

export function missingRequirement(ext: ResourcePluginExt | null | undefined, kind: string | null | undefined,
  component?: MarketFace["officialComponent"]) {
  for (const item of ext?.resourceProfile?.requirements ?? []) {
    if (item.role !== "required") continue;
    const id = item.resourceId?.trim();
    if (item.target === "phone") {
      const takeover = ext?.deliveryMode === "plugin_generated" || ext?.deliveryMode === "plugin_authorized";
      const plugin = takeover && ext?.installerPlugin?.pluginId === ext?.pluginId ? ext?.installerPlugin : ext?.requiredPlugin;
      if (!plugin || !id || id !== plugin.pluginId || !meetsVersion(plugin.version, item.minVersion)) return item.name;
    } else if (!id) {
      if (component?.component === "corona" && item.name === "Canopus 模块管理器" &&
          item.minVersion && item.minVersion === component.managerVersion && component.managerRuntime) continue;
      // 内置前置组件由实时设备检测负责，其他任意名称都不能代替已核准的依赖编号。
      const builtin = (kind === "resource_pack" && /^Corona(?: 主题引擎)?$/i.test(item.name)) ||
        ((kind === "canopus_module" || kind === "resource_pack") && /^Canopus(?: 底座| 管理器)?$/i.test(item.name));
      if (!builtin || item.minVersion) return item.name;
    } else if (!ext?.bundledResources?.some(spec => spec.id === id && spec.mode !== "recommend" &&
      meetsVersion(typeof spec.minVersion === "string" ? spec.minVersion : null, item.minVersion))) {
      return item.name;
    }
  }
}
