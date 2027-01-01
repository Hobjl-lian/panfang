import type { fetchMarketPluginDetail } from "./pluginMarketApi";
import type { InstalledPluginInfo, MarketPluginDetail } from "./types";

// 已安装版可能落后于市场，回滚后版本列表第一项也不一定是当前版。
export function matchingPluginVersion(
  detail: MarketPluginDetail | null,
  installed: Pick<InstalledPluginInfo, "packageSha256" | "version"> | null,
) {
  if (!detail) return null;
  const hash = installed?.packageSha256?.trim().toLowerCase();
  const matches = detail.versions.filter(v => {
    if (!installed) return v.id && v.id === detail.currentVersionId;
    if (hash) return v.sha256Plain.toLowerCase() === hash;
    return installed.version && v.version === installed.version;
  });
  return matches.length === 1 ? matches[0] : null;
}

// 展示时短期复用预取，安装前始终重新查询，不缓存失败、权限或安装状态。
export function createPluginDetailLoader(fetchDetail: typeof fetchMarketPluginDetail) {
  const entries = new Map<string, { time: number; request: ReturnType<typeof fetchDetail> }>();

  function load(id: string, refresh = false) {
    const now = Date.now();
    const entry = entries.get(id);
    if (!refresh && entry && now - entry.time < 30_000) return entry.request;

    const request = fetchDetail(id);
    entries.delete(id);
    entries.set(id, { time: now, request });
    if (entries.size > 12) entries.delete(entries.keys().next().value!);
    const discard = () => {
      if (entries.get(id)?.request === request) entries.delete(id);
    };
    void request.then(result => {
      if (result.status !== "ok" || result.data.killSwitch) discard();
    }, discard);
    return request;
  }

  return {
    load,
    async confirmVersion(id: string, expectedVersionId: string | null | undefined) {
      const result = await load(id, true);
      if (result.status !== "ok") return { ok: false, message: result.message } as const;
      const detail = result.data;
      const versionId = detail.currentVersionId?.trim();
      if (detail.id !== id || !versionId || versionId !== expectedVersionId?.trim()) {
        return { ok: false, message: "插件版本已变化，请核对当前版本后再试" } as const;
      }
      return { ok: true, detail, versionId } as const;
    },
    invalidate(id: string) { entries.delete(id); },
    preload(id?: string) { if (id) void load(id); },
  };
}

// 已安装的插件可使用本机介绍。迟到的结果只留给下一次打开，不再插入当前页面。
export async function withLocalFallback<T>(request: Promise<T>, timeoutMs = 1500) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
