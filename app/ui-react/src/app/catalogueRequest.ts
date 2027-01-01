/** 原生调用未必支持取消。超时后只让新一轮读取交付结果，迟到的值不再传给调用方。 */
export function catalogueRequest<T>(request: Promise<T>, ms = 11000, abort?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("确认超时，请重试"));
      abort?.();
    }, ms);
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

/** 只共享仍在期限内的读取。成功后的缓存交由调用方处理，失败和超时都允许重试。 */
export function sharedCatalogueRead<T>(pending: Map<string, Promise<T>>, key: string,
  load: (signal: AbortSignal) => Promise<T>, ms = 11000) {
  const current = pending.get(key);
  if (current) return current;
  const controller = new AbortController();
  const request = catalogueRequest(load(controller.signal), ms, () => controller.abort())
    .finally(() => { if (pending.get(key) === request) pending.delete(key); });
  pending.set(key, request);
  return request;
}
