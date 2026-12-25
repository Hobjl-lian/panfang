import type { PaidProduct } from "./types";

const KEY = "pf.paidDisplay.v1";

// 集市键已含品牌、设备、型号和固件。已购更新摘要还要区分后补的设备代号和画布。
export function paidCacheBucketKey(resourceBucket: string, filters: {
  deviceCode?: string | null;
  w?: number;
  h?: number;
}): string {
  return JSON.stringify([resourceBucket, filters.deviceCode?.trim() || "", filters.w, filters.h]);
}

export type PaidDisplayProduct = {
  product_id: string;
  name: string;
  hasCreator: boolean;
};

export type PaidDisplaySnapshot = {
  accountKey: string;
  afdianBound: true;
  memberTier: "top" | "basic" | null;
  memberName: string | null;
  products: PaidDisplayProduct[];
  fullProducts?: PaidProduct[];
  updatedAt: number;
};

export function readPaidDisplay(bucketKey: string): PaidDisplaySnapshot | null {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!data || data.version !== 1 || data.afdianBound !== true ||
        typeof data.accountKey !== "string" || !data.accountKey.startsWith("afdian:") ||
        data.accountKey.length <= "afdian:".length ||
        !Number.isFinite(data.updatedAt) || data.updatedAt <= 0 ||
        ![null, "top", "basic"].includes(data.memberTier) ||
        !(data.memberName === null || typeof data.memberName === "string") ||
        !Array.isArray(data.products) ||
        !data.products.every((p: PaidDisplayProduct | null) =>
          p && typeof p.product_id === "string" && typeof p.name === "string" &&
          typeof p.hasCreator === "boolean")) return null;
    // 账号权益可沿用。旧版未按设备区分的规格和更新标记必须等下一次同步。
    const products = data.buckets?.[bucketKey]?.products;
    data.fullProducts = Array.isArray(products) && products.every(p => p && Array.isArray(p.variants))
      ? products : undefined;
    delete data.buckets;
    return data;
  } catch {
    return null;
  }
}

export function writePaidDisplay(snapshot: PaidDisplaySnapshot | null, bucketKey: string) {
  try {
    if (!snapshot) {
      localStorage.removeItem(KEY);
      return;
    }
    const { fullProducts, ...account } = snapshot;
    let buckets: Record<string, { updatedAt: number; products: PaidProduct[] }> = {};
    try {
      const previous = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (previous?.version === 1 && previous.accountKey === account.accountKey && previous.buckets) {
        buckets = { ...previous.buckets };
      }
    } catch { /* 用新快照替换损坏的数据 */ }
    buckets[bucketKey] = { updatedAt: account.updatedAt, products: fullProducts ?? [] };
    Object.keys(buckets).sort((a, b) => buckets[b]?.updatedAt - buckets[a]?.updatedAt)
      .slice(4).forEach(key => delete buckets[key]);
    localStorage.setItem(KEY, JSON.stringify({ version: 1, ...account, buckets }));
  } catch {
    /* 存储不可用时仅保留当前界面的数据 */
  }
}

export function paidAccountKey(userId?: string | null) {
  return userId?.trim() ? `afdian:${userId.trim()}` : null;
}
