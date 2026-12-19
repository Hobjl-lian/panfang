import type { PaidProduct } from "./types";

const KEY = "pf.paidDisplay.v1";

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

export function readPaidDisplay(): PaidDisplaySnapshot | null {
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
    if (data.fullProducts !== undefined && !Array.isArray(data.fullProducts)) {
      delete data.fullProducts;
    }
    return data;
  } catch {
    return null;
  }
}

export function writePaidDisplay(snapshot: PaidDisplaySnapshot | null) {
  try {
    if (snapshot) localStorage.setItem(KEY, JSON.stringify({ version: 1, ...snapshot }));
    else localStorage.removeItem(KEY);
  } catch {
    /* 存储不可用时仅保留当前界面的数据 */
  }
}

export function paidAccountKey(userId?: string | null) {
  return userId?.trim() ? `afdian:${userId.trim()}` : null;
}
