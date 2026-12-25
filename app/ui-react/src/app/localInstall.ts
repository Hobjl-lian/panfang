import type { LocalPayloadProbe } from "../tauri";

export function localTitle(probe: LocalPayloadProbe | null, file: string) {
  const name = probe?.kind === "quickapp" ? probe.appName : probe?.watchfaceName;
  const clean = name?.trim();
  if (clean && !/^(?:0+|null|undefined|unknown)$/i.test(clean)) return clean;
  return file.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "").trim() || "本地文件";
}

export function localCheckState(
  item: { kind: LocalPayloadProbe["kind"]; originalId: string | null; isNativeApp: boolean },
  vivo: boolean, ids: string[] | null, failed: boolean,
) {
  if (item.kind === "quickapp") return "ready";
  if (item.kind !== "watchface") return "unknown";
  if (item.isNativeApp || vivo) return "ready";
  if (!item.originalId) return "unknown";
  if (failed) return "failed";
  if (!ids) return "checking";
  return ids.includes(item.originalId) ? "conflict" : "ready";
}

export function freeDialId(ids: string[], generate: () => string) {
  const used = new Set(ids);
  for (let i = 0; i < 30; i++) {
    const id = generate();
    if (!used.has(id)) return id;
  }
}
