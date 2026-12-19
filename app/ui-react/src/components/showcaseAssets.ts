/**
 * 动态展柜全局素材缓存池与优先级解码调度器：
 * - 已解码图片按 URL 做 LRU 内存缓存（封面解完点进详情直接 0ms 复用，不重复拉图解码）；
 * - 全局同时最多解码 3 张图片，防止一屏多张付费表盘同时 decode 阻塞主线程；
 * - 详情页（"high"）始终插队优先于集市列表封面（"normal"）；
 * - 卡片滚出视口或切页时可通过 AbortSignal 取消队列中尚未开始的解码任务。
 *
 * 注意保持 Chrome 83 旧 WebView 兼容：不使用 AbortSignal.any / structuredClone 等新 API。
 */

export type DecodePriority = "high" | "normal";

const MAX_IMAGE_CACHE = 120;
// 限制为 2 路并发解码，为同域名的免费表盘静态封面 302 留出充足浏览器连接池，防止免费图被堵死在黑框占位
const MAX_CONCURRENT_DECODES = 2;

const decodedCache = new Map<string, HTMLImageElement>();
const inflightImages = new Map<string, Promise<HTMLImageElement>>();

type DecodeJob = {
  url: string;
  priority: DecodePriority;
  resolve: (img: HTMLImageElement) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  cleanup?: () => void;
  cancelled: boolean;
};

const highQueue: DecodeJob[] = [];
const normalQueue: DecodeJob[] = [];
let activeDecodes = 0;

function touchCache(url: string, img: HTMLImageElement) {
  if (decodedCache.has(url)) decodedCache.delete(url);
  decodedCache.set(url, img);
  while (decodedCache.size > MAX_IMAGE_CACHE) {
    const oldest = decodedCache.keys().next().value;
    if (!oldest) break;
    decodedCache.delete(oldest);
  }
}

export function getCachedShowcaseImage(url?: string | null): HTMLImageElement | null {
  if (!url) return null;
  const hit = decodedCache.get(url);
  if (!hit) return null;
  // 刷新 LRU 热度
  decodedCache.delete(url);
  decodedCache.set(url, hit);
  return hit;
}

function decodeOnce(url: string): Promise<HTMLImageElement> {
  const existing = inflightImages.get(url);
  if (existing) return existing;
  const task = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    const finish = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        touchCache(url, img);
        resolve(img);
      } else {
        reject(new Error(`Empty image: ${url}`));
      }
    };
    if (typeof img.decode === "function") {
      img.decode().then(finish, () => {
        // 某些旧版 Android WebView 对已缓存图片 decode() 偶发 reject，兜底看 onload/complete
        if (img.complete && img.naturalWidth > 0) {
          finish();
        } else {
          reject(new Error(`Decode failed: ${url}`));
        }
      });
    } else {
      img.onload = finish;
      img.onerror = () => reject(new Error(`Load failed: ${url}`));
    }
  }).finally(() => {
    inflightImages.delete(url);
  });
  inflightImages.set(url, task);
  return task;
}

function pumpQueue() {
  while (activeDecodes < MAX_CONCURRENT_DECODES) {
    const job = highQueue.shift() ?? normalQueue.shift();
    if (!job) return;
    if (job.cleanup) job.cleanup();
    if (job.cancelled || job.signal?.aborted) continue;

    const cached = getCachedShowcaseImage(job.url);
    if (cached) {
      job.resolve(cached);
      continue;
    }

    activeDecodes++;
    decodeOnce(job.url)
      .then(
        img => {
          if (!job.cancelled && !job.signal?.aborted) job.resolve(img);
        },
        err => {
          if (!job.cancelled && !job.signal?.aborted) job.reject(err);
        }
      )
      .finally(() => {
        activeDecodes = Math.max(0, activeDecodes - 1);
        pumpQueue();
      });
  }
}

export function loadShowcaseImage(
  url: string,
  priority: DecodePriority = "normal",
  signal?: AbortSignal
): Promise<HTMLImageElement> {
  if (!url) return Promise.reject(new Error("Empty image url"));
  const cached = getCachedShowcaseImage(url);
  if (cached) return Promise.resolve(cached);
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));

  // 如果同一个 URL 已经在解码中，直接复用 in-flight Promise，不额外占名额
  const inflight = inflightImages.get(url);
  if (inflight) {
    if (!signal) return inflight;
    return new Promise<HTMLImageElement>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      inflight.then(
        img => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          resolve(img);
        },
        err => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          reject(err);
        }
      );
    });
  }

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const job: DecodeJob = { url, priority, resolve, reject, signal, cancelled: false };
    const queue = priority === "high" ? highQueue : normalQueue;
    if (signal) {
      const onAbort = () => {
        job.cancelled = true;
        const idx = queue.indexOf(job);
        if (idx >= 0) queue.splice(idx, 1);
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      job.cleanup = () => signal.removeEventListener("abort", onAbort);
    }
    queue.push(job);
    pumpQueue();
  });
}
