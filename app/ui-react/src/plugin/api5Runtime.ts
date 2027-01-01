import { reportFailure } from "../app/diagnosticEvents.ts";
/**
 * 盘坊创作者插件系统 — Phase 2 完整 API 5 宿主运行时控制器
 *
 * 完整落实方案 4.1 节与 SDK v5 约束：
 * 1. 30s 启动握手超时（ready / connected 门禁），超时自动清理并报错可重试；
 * 2. 15s 单次 RPC 请求超时；
 * 3. 单会话最大并发 8 排队限流（含队列上限防 OOM），销毁时立刻拒绝全部挂起/排队请求；
 * 4. 安全区参数（SafeAreaInsets）同步与屏幕尺寸变更自适应；
 * 5. Android 返回手势拦截：支持插件声明 `navigation_state.canGoBack` 时下发 `navigate-back`，
 *    以及侧滑进度 `back-progress`（0..1）同步与 `title` 120 字符安全截断；
 * 6. 页面离开 / 组件卸载 / 宿主重载时自动销毁原生隔离 WebView 并回收全部资源。
 */

import type {
  Api5SessionPhase,
  Api5SessionSnapshot,
  PluginWebViewLifecycleEvent,
  SafeAreaInsets,
} from "./types";

export const API5_HANDSHAKE_TIMEOUT_MS = 30_000;
export const API5_RPC_TIMEOUT_MS = 15_000;
export const API5_MAX_CONCURRENT_RPC = 8;
export const API5_MAX_QUEUED_RPC = 32;
export const API5_MAX_TITLE_CHARS = 120;
export const API5_MAX_PAYLOAD_BYTES = 256 * 1024;

/** 按 Unicode 字符数截断标题至 120 字符（对齐 pluginwebview/src/models.rs::truncate_title） */
export function truncateApi5Title(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  const chars = Array.from(trimmed);
  return chars.length > API5_MAX_TITLE_CHARS
    ? chars.slice(0, API5_MAX_TITLE_CHARS).join("")
    : trimmed;
}

/** 钳制返回手势进度至 [0, 1] */
export function clampBackProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/** 从当前宿主视口估算安全区边距（兼容 --pf-status-bar-h 与桌面/Android 视口） */
export function measureHostSafeAreaInsets(): SafeAreaInsets {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const rootStyle = window.getComputedStyle(document.documentElement);
  const statusBarRaw = rootStyle.getPropertyValue("--pf-status-bar-h").trim();
  const topPx = Number.parseFloat(statusBarRaw);
  const bottomRaw = rootStyle.getPropertyValue("--pf-safe-bottom").trim();
  const bottomPx = Number.parseFloat(bottomRaw);
  return {
    top: Number.isFinite(topPx) && topPx >= 0 ? Math.round(topPx) : 0,
    right: 0,
    bottom: Number.isFinite(bottomPx) && bottomPx >= 0 ? Math.round(bottomPx) : 0,
    left: 0,
  };
}

// ---------------------------------------------------------------- 最大并发 8 + 15s 单请求超时调度器（纯逻辑可单测）

interface QueuedRpcJob<T = unknown> {
  execute: (signal: AbortSignal) => Promise<T>;
  timeoutMs: number;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
  queueTimer?: ReturnType<typeof setTimeout> | null;
}

interface SessionRpcBucket {
  inFlight: Set<AbortController>;
  queue: QueuedRpcJob[];
}

export class Api5RpcScheduler {
  private buckets = new Map<string, SessionRpcBucket>();
  private readonly maxConcurrent: number;
  private readonly maxQueued: number;
  private readonly defaultTimeoutMs: number;
  private onStatsChange?: (sessionId: string, inFlight: number, queued: number) => void;

  constructor(options?: {
    maxConcurrent?: number;
    maxQueued?: number;
    defaultTimeoutMs?: number;
    onStatsChange?: (sessionId: string, inFlight: number, queued: number) => void;
  }) {
    this.maxConcurrent = Math.max(1, options?.maxConcurrent ?? API5_MAX_CONCURRENT_RPC);
    this.maxQueued = Math.max(0, options?.maxQueued ?? API5_MAX_QUEUED_RPC);
    this.defaultTimeoutMs = Math.max(100, options?.defaultTimeoutMs ?? API5_RPC_TIMEOUT_MS);
    this.onStatsChange = options?.onStatsChange;
  }

  private getOrCreateBucket(sessionId: string): SessionRpcBucket {
    let bucket = this.buckets.get(sessionId);
    if (!bucket) {
      bucket = { inFlight: new Set(), queue: [] };
      this.buckets.set(sessionId, bucket);
    }
    return bucket;
  }

  private emitStats(sessionId: string): void {
    const bucket = this.buckets.get(sessionId);
    this.onStatsChange?.(sessionId, bucket?.inFlight.size ?? 0, bucket?.queue.length ?? 0);
  }

  getStats(sessionId: string): { inFlight: number; queued: number } {
    const bucket = this.buckets.get(sessionId);
    return {
      inFlight: bucket?.inFlight.size ?? 0,
      queued: bucket?.queue.length ?? 0,
    };
  }

  schedule<T>(
    sessionId: string,
    execute: (signal: AbortSignal) => Promise<T>,
    timeoutMs = this.defaultTimeoutMs,
  ): Promise<T> {
    const bucket = this.getOrCreateBucket(sessionId);

    if (bucket.inFlight.size >= this.maxConcurrent && bucket.queue.length >= this.maxQueued) {
      return Promise.reject(
        new Error(
          `RPC_CONCURRENCY_LIMIT: 单会话并发请求超过上限（并发 ${this.maxConcurrent} / 排队 ${this.maxQueued}）`,
        ),
      );
    }

    const effectiveTimeoutMs = Math.max(50, timeoutMs);

    return new Promise<T>((resolve, reject) => {
      const job: QueuedRpcJob<T> = {
        execute,
        timeoutMs: effectiveTimeoutMs,
        resolve,
        reject,
        queueTimer: null,
      };
      bucket.queue.push(job as QueuedRpcJob);
      this.emitStats(sessionId);
      this.drain(sessionId);

      // 若仍在排队（说明所有并发槽位都被真正在途请求占用），设置排队等待超时，绝不越过并发上限提前启动
      if (bucket.queue.includes(job as QueuedRpcJob)) {
        job.queueTimer = setTimeout(() => {
          job.queueTimer = null;
          const idx = bucket.queue.indexOf(job as QueuedRpcJob);
          if (idx === -1) return;
          bucket.queue.splice(idx, 1);
          if (this.buckets.get(sessionId) === bucket) {
            this.emitStats(sessionId);
            if (bucket.inFlight.size === 0 && bucket.queue.length === 0) {
              this.buckets.delete(sessionId);
            }
          }
          job.reject(
            new Error(
              `RPC_QUEUE_TIMEOUT_${Math.round(effectiveTimeoutMs / 1000)}S: 并发通道繁忙，排队等待超时`,
            ),
          );
        }, effectiveTimeoutMs);
      }
    });
  }

  private drain(sessionId: string): void {
    const bucket = this.buckets.get(sessionId);
    if (!bucket) return;

    while (bucket.inFlight.size < this.maxConcurrent && bucket.queue.length > 0) {
      const job = bucket.queue.shift()!;
      if (job.queueTimer) {
        clearTimeout(job.queueTimer);
        job.queueTimer = null;
      }

      const controller = new AbortController();
      bucket.inFlight.add(controller);
      this.emitStats(sessionId);

      // 分离“调用方已结算（超时/取消）”与“底层 Promise 真正 settle（释放并发名额）”：
      // 严禁在底层 invoke 尚未 settle 时提前释放并发槽位，避免突破 maxConcurrent 上限。
      let callerSettled = false;

      const timer = setTimeout(() => {
        if (callerSettled) return;
        callerSettled = true;
        controller.abort(new Error("RPC_TIMEOUT"));
        job.reject(new Error(`RPC_TIMEOUT_${Math.round(job.timeoutMs / 1000)}S: 插件单次请求超时`));
      }, job.timeoutMs);

      const onAbort = () => {
        if (callerSettled) return;
        callerSettled = true;
        clearTimeout(timer);
        const reason =
          controller.signal.reason instanceof Error
            ? controller.signal.reason
            : new Error(String(controller.signal.reason ?? "SESSION_CLOSED"));
        job.reject(reason);
      };
      controller.signal.addEventListener("abort", onAbort, { once: true });

      Promise.resolve()
        .then(() => job.execute(controller.signal))
        .then(
          (value) => {
            if (!callerSettled) {
              callerSettled = true;
              job.resolve(value);
            }
          },
          (err) => {
            if (!callerSettled) {
              callerSettled = true;
              job.reject(err instanceof Error ? err : new Error(String(err)));
            }
          },
        )
        .finally(() => {
          clearTimeout(timer);
          controller.signal.removeEventListener("abort", onAbort);
          bucket.inFlight.delete(controller);
          if (this.buckets.get(sessionId) === bucket) {
            this.emitStats(sessionId);
            this.drain(sessionId);
            if (bucket.inFlight.size === 0 && bucket.queue.length === 0) {
              this.buckets.delete(sessionId);
            }
          }
        });
    }

    if (bucket.inFlight.size === 0 && bucket.queue.length === 0) {
      this.buckets.delete(sessionId);
    }
  }

  /** 终止某个会话的全部在途与排队请求（容器销毁 / 页面卸载时调用） */
  abortSession(sessionId: string, reason = "SESSION_CLOSED"): number {
    const bucket = this.buckets.get(sessionId);
    if (!bucket) return 0;

    let aborted = 0;
    const queued = bucket.queue.splice(0, bucket.queue.length);
    for (const job of queued) {
      if (job.queueTimer) {
        clearTimeout(job.queueTimer);
        job.queueTimer = null;
      }
      aborted++;
      job.reject(new Error(reason));
    }

    const active = Array.from(bucket.inFlight);
    for (const ctrl of active) {
      aborted++;
      ctrl.abort(new Error(reason));
    }

    this.buckets.delete(sessionId);
    this.onStatsChange?.(sessionId, 0, 0);
    return aborted;
  }

  abortAll(reason = "HOST_TEARDOWN"): number {
    let total = 0;
    for (const sessionId of Array.from(this.buckets.keys())) {
      total += this.abortSession(sessionId, reason);
    }
    return total;
  }
}

// ---------------------------------------------------------------- API 5 完整宿主会话控制器

export interface Api5TransportAdapter {
  openWebView: (args: {
    sessionId: string;
    pluginId: string;
    generation: number;
    html: string;
    title: string;
    safeArea: SafeAreaInsets;
  }) => Promise<{ supported: boolean; platform: string; message?: string | null }>;
  closeWebView: (sessionId: string) => Promise<void>;
  updateSafeArea: (sessionId: string, safeArea: SafeAreaInsets) => Promise<void>;
  postEvent: (sessionId: string, eventType: string, payload: string) => Promise<void>;
  cancelAllPending?: (reason: string) => Promise<void>;
}

function createIdleSnapshot(): Api5SessionSnapshot {
  return {
    sessionId: null,
    pluginId: null,
    pluginName: null,
    runtimeGeneration: 0,
    generation: 0,
    phase: "idle",
    supported: true,
    platform: "unknown",
    title: "",
    canGoBack: false,
    inFlightRpcCount: 0,
    queuedRpcCount: 0,
    maxConcurrentRpc: API5_MAX_CONCURRENT_RPC,
    handshakeDeadlineAt: null,
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    lastError: null,
    startedAt: null,
  };
}

export class Api5HostController {
  private snapshot: Api5SessionSnapshot = createIdleSnapshot();
  private listeners = new Set<() => void>();
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly handshakeTimeoutMs: number;
  private adapter: Api5TransportAdapter | null = null;
  private launchToken = 0;
  private earlyHostEvents: string[] = [];
  private closingSession: Promise<void> | null = null;
  /** 追踪尚未 resolve 的 openWebView 调用，用于在 close/timeout/reset 后触发补偿 closeWebView */
  private pendingOpens = new Set<{ sessionId: string; closedBeforeOpen: boolean }>();
  public readonly rpcScheduler: Api5RpcScheduler;

  constructor(options?: {
    handshakeTimeoutMs?: number;
    rpcTimeoutMs?: number;
    maxConcurrentRpc?: number;
    adapter?: Api5TransportAdapter;
  }) {
    this.handshakeTimeoutMs = Math.max(200, options?.handshakeTimeoutMs ?? API5_HANDSHAKE_TIMEOUT_MS);
    this.adapter = options?.adapter ?? null;
    this.rpcScheduler = new Api5RpcScheduler({
      maxConcurrent: options?.maxConcurrentRpc ?? API5_MAX_CONCURRENT_RPC,
      defaultTimeoutMs: options?.rpcTimeoutMs ?? API5_RPC_TIMEOUT_MS,
      onStatsChange: (sessionId, inFlight, queued) => {
        if (this.snapshot.sessionId === sessionId) {
          this.updateSnapshot({ inFlightRpcCount: inFlight, queuedRpcCount: queued });
        }
      },
    });
  }

  setAdapter(adapter: Api5TransportAdapter): void {
    this.adapter = adapter;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): Api5SessionSnapshot => this.snapshot;

  /** 校验 `sessionId` 是否匹配当前有效活跃会话（用于 RPC 入队前与发起 invoke 前的会话守卫） */
  isActiveSession(sessionId: string): boolean {
    if (!sessionId || this.snapshot.sessionId !== sessionId) return false;
    return (
      this.snapshot.phase === "opening" ||
      this.snapshot.phase === "waiting_handshake" ||
      this.snapshot.phase === "ready"
    );
  }

  forwardHostEvent(ev: { plugin: string; generation: number; topic: string; payload: string }): void {
    const { sessionId, pluginName, runtimeGeneration, phase } = this.snapshot;
    if (!sessionId || !this.isActiveSession(sessionId) || !pluginName ||
        !Number.isSafeInteger(runtimeGeneration) || runtimeGeneration <= 0 ||
        ev?.plugin !== pluginName || ev.generation !== runtimeGeneration ||
        typeof ev.topic !== "string" || !/^[a-zA-Z0-9._:-]{1,96}$/.test(ev.topic) ||
        typeof ev.payload !== "string" || ev.payload.length > API5_MAX_PAYLOAD_BYTES ||
        new TextEncoder().encode(ev.payload).length > API5_MAX_PAYLOAD_BYTES) return;

    const message = JSON.stringify({ topic: ev.topic, payload: ev.payload });
    if (phase === "ready") {
      this.postHostEvent(sessionId, message);
    } else if (this.earlyHostEvents.length < 32) {
      this.earlyHostEvents.push(message);
    }
  }

  private postHostEvent(sessionId: string, message: string): void {
    if (!this.isActiveSession(sessionId)) return;
    void this.adapter?.postEvent(sessionId, "host-event", message).catch(() => undefined);
  }

  /** 带活跃会话校验的 RPC 调度入口：入队前与真正执行前双校验 sessionId */
  executeSessionRpc<T>(
    sessionId: string,
    execute: (signal: AbortSignal) => Promise<T>,
    timeoutMs = API5_RPC_TIMEOUT_MS,
  ): Promise<T> {
    if (!this.isActiveSession(sessionId)) {
      return Promise.reject(
        new Error(`SESSION_INACTIVE: 会话 ${sessionId || "(empty)"} 已失效或不匹配当前活跃容器`),
      );
    }
    return this.rpcScheduler.schedule(
      sessionId,
      async (signal) => {
        if (signal.aborted || !this.isActiveSession(sessionId)) {
          throw new Error(`SESSION_INACTIVE: 会话 ${sessionId} 在发起调用前已关闭或切换`);
        }
        return await execute(signal);
      },
      timeoutMs,
    );
  }

  private updateSnapshot(patch: Partial<Api5SessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    if (patch.phase === "opening" || !this.isActiveSession(this.snapshot.sessionId ?? "")) {
      this.earlyHostEvents = [];
    }
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[plugin/api5] snapshot listener error:", err);
      }
    }
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer !== null) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  /** 启动并托管一个 API 5 独立隔离 WebView 会话（带 30s 启动握手超时） */
  async startSession(args: {
    sessionId: string;
    pluginName: string;
    runtimeGeneration: number;
    pluginId: string;
    generation: number;
    html: string;
    title?: string;
    safeArea?: SafeAreaInsets;
  }): Promise<Api5SessionSnapshot> {
    const launchToken = ++this.launchToken;
    const adapter = this.adapter;
    if (!adapter) {
      throw new Error("API 5 宿主适配器尚未初始化");
    }

    // 先彻底销毁上一个残留会话，防止双容器泄漏
    if (this.closingSession) {
      await this.closingSession;
    } else if (this.snapshot.sessionId && this.snapshot.phase !== "closed" && this.snapshot.phase !== "idle") {
      await this.closeCurrentSession("replaced_by_new_session");
    }
    if (launchToken !== this.launchToken) return this.snapshot;

    const safeArea = args.safeArea ?? measureHostSafeAreaInsets();
    const safeTitle = truncateApi5Title(args.title || args.pluginId);
    const now = Date.now();
    const deadline = now + this.handshakeTimeoutMs;

    this.updateSnapshot({
      sessionId: args.sessionId,
      pluginId: args.pluginId,
      pluginName: args.pluginName,
      runtimeGeneration: args.runtimeGeneration,
      platform: typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent) ? "android" : "unknown",
      generation: args.generation,
      phase: "opening",
      supported: true,
      title: safeTitle,
      canGoBack: false,
      inFlightRpcCount: 0,
      queuedRpcCount: 0,
      handshakeDeadlineAt: deadline,
      safeArea,
      lastError: null,
      startedAt: now,
    });
    if (launchToken !== this.launchToken) return this.snapshot;

    // 进入 opening 阶段即立即启动 30s 启动握手计时器，防止 adapter.openWebView 永不返回时漏触发超时
    this.armHandshakeTimer(args.sessionId);

    const openToken = { sessionId: args.sessionId, closedBeforeOpen: false };
    this.pendingOpens.add(openToken);

    try {
      const status = await adapter.openWebView({
        sessionId: args.sessionId,
        pluginId: args.pluginId,
        generation: args.generation,
        html: args.html,
        title: safeTitle,
        safeArea,
      });

      const sessionInvalidated =
        openToken.closedBeforeOpen ||
        this.snapshot.sessionId !== args.sessionId ||
        this.snapshot.phase === "closed" ||
        this.snapshot.phase === "timeout" ||
        this.snapshot.phase === "idle";

      if (sessionInvalidated) {
        // openWebView 迟到 resolve 且期间已发生关闭/超时/销毁：立即触发补偿 closeWebView，杜绝容器悬空存活
        if (status.supported) {
          await adapter.closeWebView(args.sessionId).catch(() => undefined);
        }
        return this.snapshot;
      }

      if (!status.supported) {
        reportFailure("plugin", "webview_unsupported", status.message || status.platform);
        this.clearHandshakeTimer();
        this.updateSnapshot({
          phase: "error",
          supported: false,
          platform: status.platform,
          handshakeDeadlineAt: null,
          lastError: status.message || `当前平台（${status.platform}）暂不支持 Android 独立隔离容器`,
        });
        return this.snapshot;
      }

      // 若生命周期事件在 open 返回前已提前到达 ready，则不覆盖 ready 状态
      if (this.snapshot.sessionId === args.sessionId && this.snapshot.phase === "opening") {
        this.updateSnapshot({
          phase: "waiting_handshake",
          supported: true,
          platform: status.platform,
        });
      } else if (this.snapshot.phase === "ready") {
        this.updateSnapshot({ platform: status.platform });
      }

      return this.snapshot;
    } catch (err) {
      const sessionInvalidated =
        openToken.closedBeforeOpen ||
        this.snapshot.sessionId !== args.sessionId ||
        this.snapshot.phase === "closed" ||
        this.snapshot.phase === "timeout" ||
        this.snapshot.phase === "idle";
      if (!sessionInvalidated) {
        reportFailure("plugin", "webview_open", err);
        this.clearHandshakeTimer();
        const message = err instanceof Error ? err.message : String(err);
        this.updateSnapshot({
          phase: "error",
          handshakeDeadlineAt: null,
          lastError: message,
        });
      }
      throw err;
    } finally {
      this.pendingOpens.delete(openToken);
    }
  }

  private armHandshakeTimer(sessionId: string): void {
    this.clearHandshakeTimer();
    this.handshakeTimer = setTimeout(() => {
      this.handshakeTimer = null;
      if (this.snapshot.sessionId !== sessionId) return;
      if (this.snapshot.phase !== "opening" && this.snapshot.phase !== "waiting_handshake") {
        return;
      }
      for (const pending of this.pendingOpens) {
        if (pending.sessionId === sessionId) {
          pending.closedBeforeOpen = true;
        }
      }
      reportFailure("plugin", "webview_timeout", "handshake timeout");
      this.rpcScheduler.abortSession(sessionId, "HANDSHAKE_TIMEOUT_30S");
      this.updateSnapshot({
        phase: "timeout",
        handshakeDeadlineAt: null,
        lastError: `启动握手超时（${Math.round(this.handshakeTimeoutMs / 1000)}s 内未收到插件 ready/connected 信号），已自动清理容器`,
      });
      if (this.adapter) {
        void this.adapter.closeWebView(sessionId).catch(() => undefined);
      }
    }, this.handshakeTimeoutMs);
  }

  /** 消费来自 `pluginwebview://lifecycle` 的生命周期事件 */
  handleLifecycleEvent(ev: PluginWebViewLifecycleEvent): void {
    const finishing = this.snapshot.phase === "closing" && (ev.event === "closed" || ev.event === "destroyed");
    if (ev.sessionId !== this.snapshot.sessionId || ev.generation !== this.snapshot.generation ||
        ev.pluginId !== this.snapshot.pluginId || (!finishing && !this.isActiveSession(ev.sessionId))) {
      return;
    }

    switch (ev.event) {
      case "closing": {
        // 原生仍持有画面。停掉握手超时和新请求，等动画结束的 closed 再清理在途任务。
        this.clearHandshakeTimer();
        this.updateSnapshot({ phase: "closing", handshakeDeadlineAt: null, canGoBack: false });
        break;
      }
      case "ready":
      case "connected": {
        this.clearHandshakeTimer();
        this.updateSnapshot({
          phase: "ready",
          handshakeDeadlineAt: null,
          lastError: null,
        });
        for (const message of this.earlyHostEvents.splice(0)) {
          this.postHostEvent(ev.sessionId, message);
        }
        // 握手就绪后立即同步一次最新安全区参数
        void this.syncSafeArea(measureHostSafeAreaInsets());
        break;
      }

      case "navigation_state":
      case "navigation-state": {
        if (ev.detail && typeof ev.detail === "object") {
          const d = ev.detail as Record<string, unknown>;
          const nextTitle =
            typeof d.title === "string" && d.title.trim()
              ? truncateApi5Title(d.title)
              : this.snapshot.title;
          const nextCanGoBack =
            typeof d.canGoBack === "boolean"
              ? d.canGoBack
              : typeof d.can_go_back === "boolean"
                ? d.can_go_back
                : this.snapshot.canGoBack;
          this.updateSnapshot({
            title: nextTitle,
            canGoBack: nextCanGoBack,
          });
        }
        break;
      }

      case "error": {
        reportFailure("plugin", "webview_runtime", ev.detail);
        this.clearHandshakeTimer();
        const errText =
          typeof ev.detail === "string"
            ? ev.detail
            : ev.detail
              ? JSON.stringify(ev.detail)
              : "独立 WebView 运行异常";
        this.updateSnapshot({
          phase: "error",
          handshakeDeadlineAt: null,
          lastError: errText,
        });
        break;
      }

      case "closed":
      case "destroyed": {
        this.clearHandshakeTimer();
        this.rpcScheduler.abortSession(ev.sessionId, "WEBVIEW_CLOSED");
        // 安卓创建窗口失败时也会先发 closed，保留重试入口。
        const failed = (ev.detail as { reason?: string } | null)?.reason === "open_failed";
        if (failed && this.snapshot.phase !== "error") reportFailure("plugin", "webview_open", "open_failed");
        this.updateSnapshot({
          phase: failed ? "error" : "closed",
          handshakeDeadlineAt: null,
          canGoBack: false,
        });
        break;
      }
    }
  }

  /** 运行页卸载时新页面已经提交，留出一次完整绘制，再通知仍在等待的同一窗口。 */
  releaseRunPage(exitingSession: string | null): void {
    if (!exitingSession) {
      void this.closeSession("run_page_unmounted");
      return;
    }
    const { sessionId, generation, phase } = this.snapshot;
    if (sessionId !== exitingSession || phase !== "closing") return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (this.snapshot.sessionId !== sessionId || this.snapshot.generation !== generation ||
          this.snapshot.phase !== "closing") return;
      void this.adapter?.postEvent(sessionId, "host-exit-ready", "null").catch(() => undefined);
    }));
  }

  /** 同步安全区参数到原生隔离 WebView */
  async syncSafeArea(insets?: SafeAreaInsets): Promise<void> {
    const sid = this.snapshot.sessionId;
    if (!sid || !this.adapter) return;
    if (this.snapshot.phase === "closed" || this.snapshot.phase === "idle") return;
    const next = insets ?? measureHostSafeAreaInsets();
    this.updateSnapshot({ safeArea: next });
    try {
      await this.adapter.updateSafeArea(sid, next);
    } catch {
      /* 非 Android 降级或容器已关时静默忽略 */
    }
  }

  /** 发送 Android 预测性返回手势进度（0..1） */
  async sendBackProgress(progress: number): Promise<void> {
    const sid = this.snapshot.sessionId;
    if (!sid || !this.adapter || this.snapshot.phase !== "ready") return;
    const clamped = clampBackProgress(progress);
    try {
      await this.adapter.postEvent(sid, "back-progress", JSON.stringify({ progress: clamped }));
    } catch {
      /* 忽略 */
    }
  }

  /** 已创建的窗口统一交给原生判断内部返回、未完成操作与退出确认。 */
  async handleBackGesture(): Promise<"delegated" | "confirm_exit" | "inactive"> {
    const sid = this.snapshot.sessionId;
    if (
      !sid ||
      this.snapshot.phase === "idle" ||
      this.snapshot.phase === "closed"
    ) {
      return "inactive";
    }
    if (this.snapshot.phase === "closing") return "delegated";
    if (this.isActiveSession(sid) && this.adapter) {
      try {
        await this.adapter.postEvent(sid, "host-request-back", "null");
        return "delegated";
      } catch {
        return "confirm_exit";
      }
    }
    return "confirm_exit";
  }

  /** 主动关闭隔离 WebView 并清理所有在途/排队 RPC 与定时器 */
  closeSession(reason = "user_exit"): Promise<void> {
    this.launchToken += 1;
    return this.closeCurrentSession(reason);
  }

  private closeCurrentSession(reason: string): Promise<void> {
    if (this.closingSession) return this.closingSession;
    this.clearHandshakeTimer();
    for (const pending of this.pendingOpens) {
      pending.closedBeforeOpen = true;
    }
    const sid = this.snapshot.sessionId;
    if (sid) {
      this.rpcScheduler.abortSession(sid, reason);
    }
    const prevPhase: Api5SessionPhase = this.snapshot.phase;
    const adapter = this.adapter;
    this.closingSession = Promise.resolve().then(async () => {
      if (sid && adapter && prevPhase !== "closed" && prevPhase !== "idle") {
        await adapter.closeWebView(sid).catch(() => undefined);
      }
      if (adapter?.cancelAllPending) {
        await adapter.cancelAllPending(reason).catch(() => undefined);
      }
    }).finally(() => {
      this.closingSession = null;
    });
    this.updateSnapshot({
      phase: "closed",
      handshakeDeadlineAt: null,
      canGoBack: false,
      inFlightRpcCount: 0,
      queuedRpcCount: 0,
    });

    return this.closingSession;
  }

  destroy(reason = "destroyed"): Promise<void> {
    return this.closeSession(reason);
  }

  reset(): void {
    this.launchToken += 1;
    this.clearHandshakeTimer();
    for (const pending of this.pendingOpens) {
      pending.closedBeforeOpen = true;
    }
    this.rpcScheduler.abortAll("controller_reset");
    this.earlyHostEvents = [];
    this.snapshot = createIdleSnapshot();
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* 忽略 */
      }
    }
  }
}

/** 全局单例 API 5 宿主控制器 */
export const api5HostController = new Api5HostController();
