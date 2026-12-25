import type { FirmwareResource, MarketFace } from "../tauri";

export const resourcePurposeLabels = {
  watchface: "表盘",
  app: "应用",
  extension: "扩展",
  resource_pack: "资源包",
} as const;
export type ResourcePurpose = keyof typeof resourcePurposeLabels;
export type ResourceRequirement = {
  resourceId?: string;
  name: string;
  role: "required" | "feature" | "recommended";
  target: "phone" | "watch";
  minVersion?: string;
  feature?: string;
};

export interface ResourceProfile {
  purpose: ResourcePurpose;
  entries?: string[];
  activation?: string;
  restart?: string;
  verification?: string;
  impact?: string;
  restore?: string;
  installMode?: "direct" | "supplement" | "plugin";
  pluginUse?: "none" | "optional" | "feature" | "required";
  pluginFeature?: string;
  requirements?: ResourceRequirement[];
  themeId?: string;
  trialOverwrite?: boolean;
  source?: { author: string; license: string; homepage: string; repository: string; build?: string; changes?: string };
}

type Resource = FirmwareResource & Partial<Pick<MarketFace, "restype" | "name" | "tags" | "officialComponent">> & {
  resourceProfile?: ResourceProfile;
};

const kindOf = (item: Resource) => item.resourceKind ?? item.resource_kind ?? item.restype ?? item.kind;

export function resourceProfile(item?: Resource | null): ResourceProfile | undefined {
  if (!item) return;
  const profile = item.ext?.resourceProfile ?? item.resourceProfile;
  const origin = item.officialComponent;
  if (origin) {
    return {
      ...profile, purpose: "extension",
      source: {
        author: origin.author, license: origin.license, homepage: origin.homepage,
        repository: origin.sourceUrl, build: origin.buildNotes, changes: origin.changes,
      },
    };
  }
  if (!profile || !Object.prototype.hasOwnProperty.call(resourcePurposeLabels, profile.purpose)) return;
  if (profile.entries && (!Array.isArray(profile.entries) || !profile.entries.every(entry => typeof entry === "string"))) return;
  if (profile.requirements && (!Array.isArray(profile.requirements) || !profile.requirements.every(r =>
    r && typeof r.name === "string" && ["phone", "watch"].includes(r.target) &&
    ["required", "feature", "recommended"].includes(r.role)))) return;
  return profile;
}

/** 作品按用途归类。没有审核过的入口时，沿用原有类别，绝不按图标或名称推断。 */
export function resourcePurpose(item: Resource): ResourcePurpose {
  if (item.officialComponent) return "extension";
  const kind = kindOf(item);
  const purpose = resourceProfile(item)?.purpose;
  if (kind === "resource_pack") return "resource_pack";
  if (kind === "watchface") return "watchface";
  if (kind === "canopus_module") return purpose === "app" ? "app" : "extension";
  if (kind === "quickapp") return "app";
  if (kind === "native_bin") return purpose === "extension" ? "extension" : "app";
  return purpose ?? "watchface";
}

export function resourceSearchText(item: Resource): string {
  const profile = resourceProfile(item);
  const kind = kindOf(item);
  return [
    item.name, ...(item.tags ?? []), resourcePurposeLabels[resourcePurpose(item)],
    kind === "canopus_module" ? "Canopus 模块" : kind === "native_bin" ? "表盘原生应用" :
      kind === "quickapp" ? "快应用" : kind === "resource_pack" ? "Corona" : "",
    ...(profile?.entries ?? []), profile?.verification, profile?.pluginFeature,
  ].filter(Boolean).join(" ").toLowerCase();
}

export const packReloadGuide = "在手环打开 Corona，将主题排在系统资源前，按需调整混搭，回到首页点「重载」。";
export const packUpdateGuide = "切回默认主题，取消使用这个主题的素材，再点「重载」。";

export function resourceInstructions(item: Resource): string[] {
  const profile = resourceProfile(item);
  const kind = kindOf(item);
  if (kind === "resource_pack") return [packReloadGuide];
  const opening = profile?.entries?.filter(Boolean) ?? [];
  if (!opening.length && !profile?.verification) {
    if (kind === "quickapp") opening.push("在手环应用列表打开");
    else if (kind === "watchface") opening.push("在手环表盘列表选择");
  }
  return [...new Set([
    profile?.activation || (kind === "canopus_module" ? "在手环激活 Canopus 并启用模块" : ""),
    ...opening, profile?.verification, profile?.restart,
  ].filter((line): line is string => !!line))];
}
