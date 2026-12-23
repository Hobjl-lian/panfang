import type { fetchMarketPluginDetail } from "./pluginMarketApi";

// 仅供详情页展示。短期复用列表预取和点击产生的请求，不缓存失败、权限或安装状态。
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
