type PerfMeta = Record<string, string | number | boolean>;
type PerfEntry = { name: string; ms: number; meta?: PerfMeta };

const entries: PerfEntry[] = [];

declare global {
  interface Window {
    __pfPerf?: readonly PerfEntry[];
  }
}

if (typeof window !== "undefined") window.__pfPerf = entries;

export function startPerf(name: string, meta?: PerfMeta) {
  const start = performance.now();
  return (result?: PerfMeta) => {
    const ms = Math.round((performance.now() - start) * 10) / 10;
    entries.push({ name, ms, meta: result ? { ...meta, ...result } : meta });
    if (entries.length > 80) entries.shift();
    console.info(`[pf-perf] ${name} ${ms}ms`);
  };
}

export async function measurePerf<T>(name: string, run: () => Promise<T>): Promise<T> {
  const end = startPerf(name);
  try {
    const result = await run();
    end({ ok: true });
    return result;
  } catch (err) {
    end({ ok: false });
    throw err;
  }
}
