import type { MarketBanner, MarketFace } from "../tauri";

const FACES_KEY = "pf.marketFacesCache.v1";
const APPS_KEY = "pf.marketAppsCache.v1";
const MAX_BUCKETS = 4;

export type MarketFacesCacheEntry = {
  faces: MarketFace[];
  banners: MarketBanner[];
  screen: [number, number] | null;
  ninePro: boolean;
  deviceCode: string | null;
  updatedAt: number;
};

export type MarketAppsCacheEntry = {
  apps: MarketFace[];
  screen: [number, number] | null;
  updatedAt: number;
};

type CacheStore<T> = {
  version: 1;
  buckets: Record<string, T>;
};

export function marketCacheBucketKey(params: {
  vendor: string;
  deviceId?: string | null;
  model?: string | null;
}): string {
  return [
    params.vendor || "xiaomi",
    (params.deviceId || "").trim().toLowerCase() || "-",
    (params.model || "").trim().toLowerCase() || "-",
  ].join("|");
}

function readStore<T>(storageKey: string): CacheStore<T> {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (parsed && parsed.version === 1 && parsed.buckets && typeof parsed.buckets === "object") {
      return parsed as CacheStore<T>;
    }
  } catch {
    /* 损坏或不可用时忽略缓存 */
  }
  return { version: 1, buckets: {} };
}

function writeStore<T extends { updatedAt: number }>(
  storageKey: string,
  bucketKey: string,
  entry: T
) {
  try {
    const store = readStore<T>(storageKey);
    store.buckets[bucketKey] = entry;
    const keys = Object.keys(store.buckets);
    if (keys.length > MAX_BUCKETS) {
      keys
        .sort((a, b) => (store.buckets[b]?.updatedAt ?? 0) - (store.buckets[a]?.updatedAt ?? 0))
        .slice(MAX_BUCKETS)
        .forEach(oldKey => {
          delete store.buckets[oldKey];
        });
    }
    localStorage.setItem(storageKey, JSON.stringify(store));
  } catch {
    /* 存储空间满时静默降级，仅用内存态 */
  }
}

export function readMarketFacesCache(bucketKey: string): MarketFacesCacheEntry | null {
  const entry = readStore<MarketFacesCacheEntry>(FACES_KEY).buckets[bucketKey];
  if (!entry || !Array.isArray(entry.faces) || !Array.isArray(entry.banners)) return null;
  return entry;
}

export function writeMarketFacesCache(bucketKey: string, entry: MarketFacesCacheEntry) {
  writeStore(FACES_KEY, bucketKey, entry);
}

export function readMarketAppsCache(bucketKey: string): MarketAppsCacheEntry | null {
  const entry = readStore<MarketAppsCacheEntry>(APPS_KEY).buckets[bucketKey];
  if (!entry || !Array.isArray(entry.apps)) return null;
  return entry;
}

export function writeMarketAppsCache(bucketKey: string, entry: MarketAppsCacheEntry) {
  writeStore(APPS_KEY, bucketKey, entry);
}
