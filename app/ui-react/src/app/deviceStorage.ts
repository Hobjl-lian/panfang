// 小米 protobuf 将 uint64 编码为十进制字符串，其他设备可能直接返回数字。
export function parseStorage(value: { total?: unknown; used?: unknown } | null | undefined) {
  const bytes = (v: unknown) =>
    typeof v === "string" && /^[0-9]+$/.test(v) ? Number(v) : typeof v === "number" ? v : NaN;
  const total = bytes(value?.total);
  const used = bytes(value?.used);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(used) || total <= 0 || used < 0 || used > total) return null;
  return { total, free: total - used };
}
