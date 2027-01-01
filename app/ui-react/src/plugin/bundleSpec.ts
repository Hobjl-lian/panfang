import type { BundledResourceSpec, RequiredPlugin } from "./types";

const str = (value: unknown) => typeof value === "string" ? value.trim() || undefined : undefined;

export function normalizeBundledSpecRaw(raw: unknown, depth = 1, defaultMode?: "required"): BundledResourceSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id = str(o.id) || str(o.resourceId) || str(o.resource_id);
  if (!id) return null;
  const plugin = o.type === "plugin" || o.kind === "plugin";
  const pluginId = str(o.pluginId) || str(o.plugin_id) || (plugin ? id : null);
  const mode = o.mode == null ? defaultMode : str(o.mode)?.toLowerCase();
  const spec = o.pluginInstallSpec as RequiredPlugin | undefined;
  const nested = o.bundledResources ?? o.bundled_resources;
  const dependencies = Array.isArray(o.dependencies) ? o.dependencies : [];
  // 编号保留原有简写。对象与显式子捆绑一起递归解析，只有 dependencies 里的对象默认必装。
  const children: BundledResourceSpec[] = [];
  if (depth <= 8) {
    for (const value of dependencies) {
      if (typeof value === "string") continue;
      const child = normalizeBundledSpecRaw(value, depth + 1, "required");
      if (child) children.push(child);
    }
    if (Array.isArray(nested)) {
      for (const value of nested) {
        const child = normalizeBundledSpecRaw(value, depth + 1);
        if (child) children.push(child);
      }
    }
  }
  return {
    id, type: plugin ? "plugin" : "resource",
    collection: plugin ? "plugins" : o.collection === "products" || (!o.collection && o.paid) ? "products" : "market",
    name: str(o.name), kind: str(o.kind) || (plugin ? "plugin" : undefined),
    mode: mode === "required" ? "required" : "recommend",
    invalidMode: !!o.invalidMode || !mode || !["required", "recommend", "recommended"].includes(mode),
    pluginId, manifestId: str(o.manifestId ?? o.manifest_id), manifestName: str(o.manifestName ?? o.manifest_name),
    minVersion: str(o.minVersion ?? o.min_version), versionCode: typeof o.versionCode === "number" ? o.versionCode : null,
    paid: typeof o.paid === "boolean" ? o.paid : undefined, priceText: str(o.priceText),
    iconUrl: str(o.iconUrl), feature: str(o.feature),
    available: typeof o.available === "boolean" ? o.available : undefined, unavailableReason: str(o.unavailableReason),
    pluginInstallSpec: spec && plugin && spec.pluginId === pluginId && str(spec.versionId) && str(spec.version) &&
      str(spec.sha256Plain) && str(spec.pluginName) ? { ...spec } : null,
    dependencies: Array.isArray(o.dependencies) ? dependencies.map(str).filter((v): v is string => !!v) : undefined,
    bundledResources: children.length || (Array.isArray(nested) && depth <= 8) ? children : undefined,
  };
}

export function bundleKey(spec: Pick<BundledResourceSpec, "id" | "type" | "kind" | "collection" | "paid">) {
  const plugin = spec.type === "plugin" || spec.kind === "plugin";
  return (plugin ? "plugin:plugins:" : spec.collection === "products" || (!spec.collection && spec.paid)
    ? "resource:products:" : "resource:market:") + spec.id.trim();
}
