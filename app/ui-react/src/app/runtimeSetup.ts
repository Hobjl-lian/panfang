import type { MarketFace } from "../tauri";
import type { BundleReply } from "./bundleCatalogue";
import { parseDeviceRuntime } from "./deviceSections.ts";
import { isPaidMarketFace, resourceKind, selectFirmwareVariant, type XiaomiDeviceInfo } from "./firmwareResources.ts";
import { officialHardwareMatches, verifiedManager, type RuntimeMinRequirement } from "./resourceRequirements.ts";
import { bundleKey } from "../plugin/bundleSpec.ts";

export const runtimeMessages = {
  canopus_missing_or_inactive: "Canopus 状态未知。如已安装，请在 Canopus 表盘点 Run 激活。",
  canopus_read_failed: "无法读取 Canopus 状态。请检查连接，等手环空闲后重试。",
  canopus_activation_required: "检测到安装记录。请在 Canopus 表盘点 Run 激活后重试。",
  canopus_unhealthy: "Canopus 状态异常，请到设备页的「扩展」中检查并修复。",
  canopus_version_low: "扩展管理器版本过低，请先更新。",
  corona_version_low: "主题引擎版本过低，请先更新。",
  canopus_mismatch: "Canopus 与主题引擎版本不匹配。请更新管理器。",
  corona_missing: "需要先安装 Corona 主题引擎。",
  corona_inactive: "请在手环的 Canopus 中启用 Corona。重启后需重新激活。",
};
type Reason = keyof typeof runtimeMessages;
export class RuntimeProblem extends Error {
  readonly reason: Reason;
  readonly minReq?: RuntimeMinRequirement;
  constructor(reason: Reason, minReq?: RuntimeMinRequirement) {
    super(runtimeMessages[reason]);
    this.reason = reason;
    this.minReq = minReq;
  }
}

export function requireRuntime(value: unknown, pack: boolean, component?: MarketFace["officialComponent"],
  minReq?: RuntimeMinRequirement) {
  if (value && typeof value === "object" && "absent" in value && value.absent === true)
    throw new RuntimeProblem("canopus_missing_or_inactive", minReq);
  const runtime = parseDeviceRuntime(value);
  if (!runtime) throw new RuntimeProblem("canopus_read_failed");
  if (runtime.safeMode || runtime.errorCode !== 0) throw new RuntimeProblem("canopus_unhealthy");
  if (!verifiedManager(runtime, component)) throw new RuntimeProblem("canopus_mismatch", minReq);
  if (minReq?.canopusFrameworkRevision && runtime.frameworkRevision < minReq.canopusFrameworkRevision)
    throw new RuntimeProblem("canopus_version_low", minReq);
  if (pack) {
    const corona = runtime.modules.find(m => m.moduleId === "corona");
    if (!corona) throw new RuntimeProblem("corona_missing", minReq);
    if (corona.activationError || corona.enabled !== true || corona.active !== true) throw new RuntimeProblem("corona_inactive");
    if (minReq?.coronaVersion && corona.version < minReq.coronaVersion)
      throw new RuntimeProblem("corona_version_low", minReq);
  }
  return runtime;
}

export interface RuntimeScope {
  connection: number;
  addr: string;
  code: string;
  hardware: string;
  firmware: string;
  page: readonly string[];
  work: string;
}

export function sameRuntimeScope(original: RuntimeScope, current: RuntimeScope) {
  return !!current.addr && !!current.code && !!current.firmware &&
    original.connection === current.connection && original.addr === current.addr && original.code === current.code && original.hardware === current.hardware &&
    original.firmware === current.firmware && original.page === current.page && original.work === current.work;
}

export type RuntimeSetup = {
  name: string;
  scope: RuntimeScope;
  reason: Reason;
  minReq?: RuntimeMinRequirement;
  resume: () => void;
  installed?: "canopus" | "corona" | "reboot";
};

export function neededComponent(reason: Reason) {
  if (reason === "corona_missing" || reason === "corona_version_low") return "corona";
  if (reason === "canopus_missing_or_inactive" || reason === "canopus_mismatch" || reason === "canopus_version_low") return "canopus";
}

export type RuntimeOffer = { state: "ready"; face: MarketFace } | { state: "unavailable" | "hardware" | "failed" | "version_insufficient" };

export function matchOfficialComponent(reply: BundleReply, component: "canopus" | "corona", device: XiaomiDeviceInfo | null,
  minReq?: RuntimeMinRequirement): RuntimeOffer {
  const id = "official-" + component;
  const row = reply?.items?.find(item => item.key === bundleKey({ id }));
  if (!row || typeof row.found !== "boolean" || typeof row.available !== "boolean") return { state: "failed" };
  if (!row.found || !row.available) return { state: "unavailable" };
  const face = row.face;
  if (!face?.variantId || face.id !== id || isPaidMarketFace(face) || face.officialComponent?.component !== component ||
      resourceKind(face) !== (component === "canopus" ? "native_bin" : "canopus_module"))
    return { state: "failed" };
  if (!officialHardwareMatches(face.officialComponent, device)) return { state: "hardware" };
  if (!selectFirmwareVariant(face, [face], device, true, "xiaomi").variant) return { state: "unavailable" };
  // 主题引擎只能配合指定的管理器运行，两项要求必须能同时满足。
  const meetsMinimum = (version: number | null | undefined, minimum?: number) => !minimum ||
    (typeof version === "number" && Number.isInteger(version) && version >= minimum && version <= 0xffffffff);
  if (!meetsMinimum(face.officialComponent.managerRuntime?.frameworkRevision, minReq?.canopusFrameworkRevision) ||
      (component === "corona" && !meetsMinimum(face.appVersionCode, minReq?.coronaVersion)))
    return { state: "version_insufficient" };
  if (!face.officialComponent.version?.trim())
    return { state: minReq?.canopusFrameworkRevision || minReq?.coronaVersion ? "version_insufficient" : "failed" };
  return { state: "ready", face };
}
