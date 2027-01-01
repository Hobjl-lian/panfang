/**
 * 盘坊创作者插件系统 — FrontBridge 完整前端中枢与 API 5 WebView RPC 桥接
 *
 * 与轨道 A（`app/src-tauri/src/plugin/lifecycle.rs`）与轨道 B（`app/src-tauri/plugins/pluginwebview`）严格对齐：
 * 1. 单例防重入初始化，严格按照「注册全部监听 → 发射 ready-generation → 调用 plugin_frontend_ready」顺序握手；
 * 2. 完整路由全部 13 个上游 `invoke_frontend` 方法，严格校验 `deadlineAt` 与 `readinessGeneration`；
 * 3. 页面卸载 / WebView 重载时拒绝全部未完成弹窗并主动通知 Rust `plugin_cancel_all_pending`；
 * 4. 桥接独立无 IPC WebView 的 `pluginwebview://rpc-request` 与 `pluginwebview://lifecycle` 事件。
 */

import { hasTauri, invoke, listen } from "../tauri.ts";
import { API5_RPC_TIMEOUT_MS, api5HostController } from "./api5Runtime.ts";
import { permissionRequestQueue, requestRuntimePermission } from "./permissions.ts";
import type {
  CleanupStagedAbpResult,
  FileAddToQueuePayload,
  FrontFilePickerPayload,
  FrontInvokeRequest,
  FrontInvokeResponse,
  I18nLoadJsonPayload,
  InstalledPluginInfo,
  LocalStorageAck,
  LocalStorageGetPayload,
  LocalStorageSetPayload,
  PermissionRequestPayload,
  PermissionResponsePayload,
  PluginDialogButton,
  PluginDialogRequest,
  PluginDialogResult,
  PluginListChangedEvent,
  PluginPermissionScope,
  PluginPermissionSnapshot,
  PluginProgressEvent,
  PluginReadyResult,
  PluginWebEntryPayload,
  PluginWebResponse,
  PluginWebViewLifecycleEvent,
  PluginWebViewRpcRequest,
  PluginWebViewStatus,
  QueueAddPluginInstallPayload,
  QueueAddPluginInstallResponse,
  QueueCancelPluginTaskPayload,
  RenderSizeRequestPayload,
  RenderSizeResponse,
  SafeAreaInsets,
  StagedAbpFile,
  StoredDeviceRecord,
} from "./types";

// ---------------------------------------------------------------- 事件名与常量（精确对齐上游与轨道 B）

export const FRONT_INVOKE_REQUEST_EVENT = "astrobox://frontinvoke/request";
export const FRONT_INVOKE_RESPONSE_EVENT = "astrobox://frontinvoke/response";
export const FRONTEND_READY_GENERATION_EVENT = "astrobox://frontend/ready-generation";
export const PLUGINSYSTEM_READY_EVENT = "astrobox://pluginsystem/ready";
export const PLUGINSYSTEM_PROGRESS_EVENT = "astrobox://pluginsystem/progress";
export const PLUGIN_LIST_CHANGED_EVENT = "astrobox:plugin-list-changed";

export const PLUGIN_WEBVIEW_RPC_REQUEST_EVENT = "pluginwebview://rpc-request";
export const PLUGIN_WEBVIEW_LIFECYCLE_EVENT = "pluginwebview://lifecycle";
export const SECURITY_PROBE_PLUGIN_ID = "__security_probe__";

const STORAGE_NS_PREFIX = "panfang.plugin.kv.";
const MAX_STORAGE_VALUE_BYTES = 64 * 1024;
const GENERATION_SESSION_KEY = "panfang.plugin.frontbridge.generation";
const MAX_WEB_RPC_PAYLOAD_BYTES = 256 * 1024;
const QUEUE_NOT_READY_ERROR =
  "QUEUE_NOT_READY_IN_PHASE_0B: 安装队列将在 Phase 1 接入，已拒绝入队以保护源文件";

// ---------------------------------------------------------------- Tauri 全局轻量桥接（不依赖外部 npm 包）

interface TauriExtendedGlobal {
  core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
  event?: {
    listen?: (
      event: string,
      handler: (ev: { payload: unknown }) => void,
    ) => Promise<() => void>;
    emit?: (event: string, payload?: unknown) => Promise<void>;
  };
  dialog?: {
    open?: (options?: Record<string, unknown>) => Promise<string | string[] | null>;
  };
}

function getTauriGlobal(): TauriExtendedGlobal | undefined {
  if (typeof globalThis === "undefined") return undefined;
  return (globalThis as { __TAURI__?: TauriExtendedGlobal }).__TAURI__;
}

/** 通过 Tauri 全局事件通道或核心命令发射事件 */
export async function emitTauriEvent(event: string, payload?: unknown): Promise<void> {
  const g = getTauriGlobal();
  if (typeof g?.event?.emit === "function") {
    await g.event.emit(event, payload);
    return;
  }
  if (invoke) {
    await invoke("plugin:event|emit", { event, payload });
  }
}

export interface FilePickerOptions {
  title?: string;
  multiple?: boolean;
  directory?: boolean;
  filters?: Array<{ name: string; extensions: string[] }>;
  defaultPath?: string;
}

/** 调起 Tauri 原生文件选择器（兼容 window.__TAURI__.dialog.open 与 plugin:dialog|open） */
export async function pickLocalFile(options: FilePickerOptions = {}): Promise<string[]> {
  const g = getTauriGlobal();
  let raw: unknown = null;
  if (typeof g?.dialog?.open === "function") {
    raw = await g.dialog.open(options as Record<string, unknown>);
  } else if (invoke) {
    raw = await invoke("plugin:dialog|open", { options });
  } else {
    return [];
  }

  if (typeof raw === "string") {
    return raw.trim() ? [raw] : [];
  }
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  }
  return [];
}

// ---------------------------------------------------------------- 插件对话框串行队列（供 PluginDialogModal 订阅）

export interface QueuedDialogPrompt {
  id: string;
  plugin: string;
  dialogType: "alert" | "input";
  title: string;
  content: string;
  buttons: PluginDialogButton[];
  deadlineAt?: number;
  generation?: number;
  createdAt: number;
}

interface InternalDialogQueueEntry {
  prompt: QueuedDialogPrompt;
  resolve: (result: PluginDialogResult) => void;
  reject: (err: Error) => void;
}

export interface DialogQueueSnapshot {
  current: QueuedDialogPrompt | null;
  pendingCount: number;
}

class DialogRequestQueue {
  private entries: InternalDialogQueueEntry[] = [];
  private listeners = new Set<() => void>();
  private seq = 1;
  private snapshot: DialogQueueSnapshot = { current: null, pendingCount: 0 };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): DialogQueueSnapshot => {
    return this.snapshot;
  };

  private emitChange(): void {
    const now = Date.now();
    while (this.entries.length > 0) {
      const head = this.entries[0];
      if (typeof head.prompt.deadlineAt === "number" && head.prompt.deadlineAt <= now) {
        this.entries.shift();
        head.reject(new Error("dialog request deadline expired"));
      } else {
        break;
      }
    }
    this.snapshot = {
      current: this.entries[0]?.prompt ?? null,
      pendingCount: this.entries.length,
    };
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[plugin/frontbridge] dialog queue listener error:", err);
      }
    }
  }

  enqueue(
    req: PluginDialogRequest,
    meta?: { deadlineAt?: number; generation?: number },
  ): Promise<PluginDialogResult> {
    if (typeof meta?.deadlineAt === "number" && meta.deadlineAt <= Date.now()) {
      return Promise.reject(new Error("dialog request deadline expired"));
    }

    const buttons: PluginDialogButton[] =
      Array.isArray(req.info?.buttons) && req.info.buttons.length > 0
        ? req.info.buttons.map((b, idx) => ({
            id: typeof b.id === "string" && b.id.trim() ? b.id : `btn-${idx}`,
            primary: Boolean(b.primary),
            content: typeof b.content === "string" && b.content.trim() ? b.content : "确定",
          }))
        : [{ id: "ok", primary: true, content: "确定" }];

    const prompt: QueuedDialogPrompt = {
      id: `dlg-${Date.now()}-${this.seq++}`,
      plugin: typeof req.plugin === "string" && req.plugin.trim() ? req.plugin.trim() : "插件",
      dialogType: req.dialogType === "input" ? "input" : "alert",
      title: typeof req.info?.title === "string" ? req.info.title : "",
      content: typeof req.info?.content === "string" ? req.info.content : "",
      buttons,
      deadlineAt: meta?.deadlineAt,
      generation: meta?.generation,
      createdAt: Date.now(),
    };

    return new Promise<PluginDialogResult>((resolve, reject) => {
      this.entries.push({ prompt, resolve, reject });
      this.emitChange();
    });
  }

  resolveCurrent(promptId: string, result: PluginDialogResult): void {
    const head = this.entries[0];
    if (!head || head.prompt.id !== promptId) return;
    this.entries.shift();
    head.resolve({
      clickedBtnId: typeof result.clickedBtnId === "string" ? result.clickedBtnId : "",
      inputResult: typeof result.inputResult === "string" ? result.inputResult : "",
    });
    this.emitChange();
  }

  rejectAll(reason = "webview_reloaded"): number {
    if (this.entries.length === 0) return 0;
    const drained = this.entries.splice(0, this.entries.length);
    for (const entry of drained) {
      entry.reject(new Error(reason));
    }
    this.emitChange();
    return drained.length;
  }
}

/** 全局单例对话框请求队列 */
export const dialogRequestQueue = new DialogRequestQueue();

// ---------------------------------------------------------------- FrontBridge 依赖注入与运行时状态

export interface FrontBridgeDeps {
  /** 读取已保存设备列表（严格仅返回已保存设备，不混用实时连接状态） */
  getSavedDevices?: () => StoredDeviceRecord[];
  /** 当前界面语言（默认 "zh-CN"） */
  getLanguage?: () => string;
  /** 当前外观主题（默认读取 document.documentElement.dataset.theme） */
  getAppearance?: () => "light" | "dark";
  /** 同步获取插件渲染容器宽高（需在 800ms 超时内快速返回） */
  getRenderSize?: (plugin: string) => RenderSizeResponse | null;
  /** Phase 1 队列钩子：host/file/add_to_queue */
  onAddFilesToQueue?: (files: string[]) => Promise<boolean> | boolean;
  /** Phase 1 队列钩子：host/queue/add_plugin_install */
  onAddPluginInstall?: (
    payload: QueueAddPluginInstallPayload,
  ) => Promise<QueueAddPluginInstallResponse> | QueueAddPluginInstallResponse;
  /** Phase 1 队列钩子：host/queue/cancel_plugin_task */
  onCancelPluginTask?: (payload: QueueCancelPluginTaskPayload) => Promise<boolean> | boolean;
  /** i18n JSON 加载通知 */
  onI18nJsonLoaded?: (bundle: Record<string, unknown>) => void;
  /** API 5 独立 WebView 生命周期事件通知 */
  onWebViewLifecycle?: (event: PluginWebViewLifecycleEvent) => void;
}

export interface PluginFrontBridgeHandle {
  readonly generation: number;
  readonly readyPromise: Promise<PluginReadyResult>;
  getReadyState: () => PluginReadyResult;
  dispose: () => Promise<void>;
}

// ---------------------------------------------------------------- 单例状态与外部订阅

let activeDeps: FrontBridgeDeps = {};
let activeGeneration = 0;
let activeHandle: PluginFrontBridgeHandle | null = null;
let readyState: PluginReadyResult = {
  ready: false,
  generation: 0,
  initializing: false,
  failClosed: false,
  errors: [],
};

const readyListeners = new Set<() => void>();
const listChangedListeners = new Set<(ev: PluginListChangedEvent) => void>();
const progressListeners = new Set<(ev: PluginProgressEvent) => void>();
const webViewLifecycleListeners = new Set<(ev: PluginWebViewLifecycleEvent) => void>();

const i18nBundles: Record<string, unknown>[] = [];
let webSessionSeq = 1;

function setReadyState(next: PluginReadyResult): void {
  readyState = next;
  for (const listener of readyListeners) {
    try {
      listener();
    } catch (err) {
      console.error("[plugin/frontbridge] ready listener error:", err);
    }
  }
}

function dispatchWebViewLifecycle(ev: PluginWebViewLifecycleEvent): void {
  activeDeps.onWebViewLifecycle?.(ev);
  for (const listener of webViewLifecycleListeners) {
    try {
      listener(ev);
    } catch (err) {
      console.error("[plugin/frontbridge] webview lifecycle listener error:", err);
    }
  }
}

export function getPluginReadyState(): PluginReadyResult {
  return readyState;
}

export function subscribePluginReadyState(listener: () => void): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

export function subscribePluginListChanged(
  listener: (ev: PluginListChangedEvent) => void,
): () => void {
  listChangedListeners.add(listener);
  return () => {
    listChangedListeners.delete(listener);
  };
}

export function subscribePluginProgress(
  listener: (ev: PluginProgressEvent) => void,
): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

export function subscribePluginWebViewLifecycle(
  listener: (ev: PluginWebViewLifecycleEvent) => void,
): () => void {
  webViewLifecycleListeners.add(listener);
  return () => {
    webViewLifecycleListeners.delete(listener);
  };
}

// ---------------------------------------------------------------- 工具函数

function allocateNextGeneration(): number {
  let prev = activeGeneration;
  try {
    const raw = sessionStorage.getItem(GENERATION_SESSION_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isSafeInteger(parsed) && parsed > prev) {
        prev = parsed;
      }
    }
  } catch {
    /* sessionStorage 不可用时退回内存计数 */
  }
  const next = prev + 1;
  try {
    sessionStorage.setItem(GENERATION_SESSION_KEY, String(next));
  } catch {
    /* 忽略写入失败 */
  }
  return next;
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str).byteLength;
  }
  return str.length * 2;
}

function readSavedDevicesFallback(): StoredDeviceRecord[] {
  // 仅从本地持久化记录读取已保存小米设备，绝不混用实时蓝牙连接状态
  const records: StoredDeviceRecord[] = [];
  try {
    const rawUi = localStorage.getItem("panfang.ui.v1");
    if (rawUi) {
      const parsed = JSON.parse(rawUi) as {
        device?: { id?: string; name?: string; brand?: string };
      };
      const dev = parsed?.device;
      if (
        dev &&
        typeof dev.id === "string" &&
        dev.id.trim() &&
        typeof dev.name === "string" &&
        dev.name.trim() &&
        dev.brand !== "vivo"
      ) {
        records.push({ name: dev.name.trim(), addr: dev.id.trim() });
      }
    }
  } catch {
    /* 忽略损坏缓存 */
  }
  return records;
}

function pluginStorageKey(pluginId: unknown, key: unknown): string {
  if (typeof pluginId !== "string" || !pluginId.trim() || typeof key !== "string" || !key.trim()) {
    throw new Error("invalid plugin storage identity or key");
  }
  // 插件 ID 可以含点号，键名转义分隔符，避免 a + b.c 与 a.b + c 重名。
  const cleanKey = key.trim().replace(/%/g, "%25").replace(/\./g, "%2E");
  return `${STORAGE_NS_PREFIX}${encodeURIComponent(pluginId)}.${cleanKey}`;
}

function getStorageJson(pluginId: unknown, key: unknown): unknown {
  try {
    const raw = localStorage.getItem(pluginStorageKey(pluginId, key));
    if (raw === null || utf8ByteLength(raw) > MAX_STORAGE_VALUE_BYTES) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function setStorageJson(pluginId: unknown, key: unknown, value: unknown): LocalStorageAck {
  try {
    const fullKey = pluginStorageKey(pluginId, key);
    if (value === undefined) {
      localStorage.removeItem(fullKey);
    } else {
      const raw = JSON.stringify(value);
      if (raw === undefined || utf8ByteLength(raw) > MAX_STORAGE_VALUE_BYTES) {
        return { success: false };
      }
      localStorage.setItem(fullKey, raw);
    }
    return { success: true };
  } catch {
    return { success: false };
  }
}

function getAppearanceFallback(): "light" | "dark" {
  if (typeof document !== "undefined") {
    if (document.documentElement.dataset.theme === "dark") return "dark";
    if (document.documentElement.dataset.theme === "light") return "light";
  }
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

function clampDim(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function measureRenderSizeSync(plugin: string): RenderSizeResponse {
  const fromDeps = activeDeps.getRenderSize?.(plugin);
  if (fromDeps) {
    return {
      width: clampDim(fromDeps.width),
      height: clampDim(fromDeps.height),
    };
  }
  if (typeof document !== "undefined") {
    const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(plugin)
      : plugin.replace(/["\\]/g, "\\$&");
    const container =
      document.querySelector<HTMLElement>(`[data-plugin-render-container="${escaped}"]`) ??
      document.querySelector<HTMLElement>("[data-plugin-render-container]");
    if (container) {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        return {
          width: clampDim(rect.width),
          height: clampDim(rect.height),
        };
      }
    }
  }
  if (typeof window !== "undefined") {
    return {
      width: clampDim(window.innerWidth),
      height: clampDim(window.innerHeight),
    };
  }
  return { width: 0, height: 0 };
}

function normalizeReadyResult(raw: unknown, generation: number): PluginReadyResult {
  if (!raw || typeof raw !== "object") {
    return {
      ready: true,
      generation,
      initializing: false,
      failClosed: false,
      errors: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const failClosed = Boolean(obj.failClosed ?? obj.fail_closed);
  const ready = Boolean(obj.ready ?? !failClosed) && !failClosed;
  const initializing = Boolean(obj.initializing);
  const errors = Array.isArray(obj.errors)
    ? obj.errors.filter((e): e is string => typeof e === "string")
    : [];
  const respGen = typeof obj.generation === "number" ? obj.generation : generation;

  return {
    ready,
    generation: respGen,
    initializing,
    failClosed,
    errors,
  };
}

/** 将 Rust PermissionScope 序列化回 `plugin_set_permission` 接受的字符串格式 */
export function serializePermissionScope(scope: PluginPermissionScope): string {
  switch (scope.kind) {
    case "remembered":
      return "remembered";
    case "session":
      return "session";
    case "scoped":
      return `scoped:${scope.device}`;
  }
}

// ---------------------------------------------------------------- 13 个 FrontBridge 方法路由

async function dispatchFrontInvokeMethod(
  // 仅信任宿主事件外层的身份。旧版请求没有 pluginId，不能从插件参数或 clientId 推断。
  req: FrontInvokeRequest & { pluginId?: string },
  generation: number,
): Promise<unknown> {
  const payload = req.payload;

  switch (req.method) {
    // 1. 已保存设备列表（不混用实时连接状态）
    case "host/device/get_device_list": {
      const list = activeDeps.getSavedDevices
        ? activeDeps.getSavedDevices()
        : readSavedDevicesFallback();
      return list
        .filter(
          (item) =>
            item &&
            typeof item.name === "string" &&
            item.name.trim().length > 0 &&
            typeof item.addr === "string" &&
            item.addr.trim().length > 0,
        )
        .map((item) => ({
          name: item.name.trim(),
          addr: item.addr.trim(),
        }));
    }

    // 2. 本地键值读 JSON
    case "host/storage/local/get_json": {
      const p = (payload ?? {}) as Partial<LocalStorageGetPayload>;
      return getStorageJson(req.pluginId, p.key);
    }

    // 3. 本地键值写 JSON
    case "host/storage/local/set_json": {
      const p = (payload ?? {}) as Partial<LocalStorageSetPayload>;
      return setStorageJson(req.pluginId, p.key, p.value);
    }

    // 4. 插件交互对话框（alert / input）
    case "host/dialog/show_dialog": {
      const p = payload as PluginDialogRequest | undefined;
      if (!p || !p.info) {
        throw new Error("invalid dialog payload");
      }
      return await dialogRequestQueue.enqueue(p, {
        deadlineAt: req.deadlineAt,
        generation,
      });
    }

    // 5. 文件选择器
    case "host/file/open_picker": {
      const p = (payload ?? {}) as FrontFilePickerPayload;
      return await pickLocalFile({
        multiple: Boolean(p.options?.multiple),
        directory: Boolean(p.options?.directory),
        filters: Array.isArray(p.options?.filters) ? p.options.filters : undefined,
        defaultPath:
          typeof p.options?.defaultPath === "string" && p.options.defaultPath.trim()
            ? p.options.defaultPath
            : undefined,
      });
    }

    // 6. 插件 i18n JSON 注入
    case "host/i18n/load_json": {
      const p = (payload ?? {}) as Partial<I18nLoadJsonPayload>;
      if (typeof p.content !== "string" || !p.content.trim()) {
        return { success: false };
      }
      try {
        const parsed: unknown = JSON.parse(p.content);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { success: false };
        }
        const bundle = parsed as Record<string, unknown>;
        i18nBundles.push(bundle);
        activeDeps.onI18nJsonLoaded?.(bundle);
        return { success: true };
      } catch {
        return { success: false };
      }
    }

    // 7. 宿主语言
    case "host/os/astrobox_language": {
      const lang = activeDeps.getLanguage?.();
      if (lang && lang.trim()) return lang.trim();
      if (typeof navigator !== "undefined" && navigator.language) {
        return navigator.language;
      }
      return "zh-CN";
    }

    // 8. 宿主外观主题
    case "host/os/appearance": {
      return activeDeps.getAppearance?.() ?? getAppearanceFallback();
    }

    // 9. 运行时权限确认弹窗（高危权限严禁记住；未知权限默认拒绝）
    case "host/register/request_permission": {
      const p = (payload ?? {}) as Partial<PermissionRequestPayload>;
      const operation = typeof p.operation === "string" ? p.operation : "";
      const params =
        p.params && typeof p.params === "object" && !Array.isArray(p.params)
          ? (p.params as Record<string, unknown>)
          : {};
      if (!operation.trim()) {
        return { granted: false } satisfies PermissionResponsePayload;
      }

      const granted = await requestRuntimePermission({
        operation, params, deadlineAt: req.deadlineAt, generation,
      }, {
        snapshot: api5HostController.getSnapshot(),
        isActive: sid => activeGeneration === generation && api5HostController.isActiveSession(sid),
        confirm: request => invoke!("plugin:pluginwebview|confirm_permission", { request }),
        save: setPluginPermission,
      });
      return { granted } satisfies PermissionResponsePayload;
    }

    // 10. 插件容器渲染尺寸（必须在 800ms 超时内同步快速返回）
    case "host/ui/render_size": {
      const p = (payload ?? {}) as Partial<RenderSizeRequestPayload>;
      const plugin = typeof p.plugin === "string" ? p.plugin : "";
      return measureRenderSizeSync(plugin);
    }

    // 11. 老接口：将本地文件加入队列（Phase 1 接入前明确拒绝以防假成功丢文件）
    case "host/file/add_to_queue": {
      if (!activeDeps.onAddFilesToQueue) {
        throw new Error(QUEUE_NOT_READY_ERROR);
      }
      const p = (payload ?? {}) as Partial<FileAddToQueuePayload>;
      const files = Array.isArray(p.files)
        ? p.files.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
        : [];
      if (files.length === 0) return false;
      return Boolean(await activeDeps.onAddFilesToQueue(files));
    }

    // 12. 插件自建安装任务入队（Phase 1 接入前明确拒绝，触发上游归还暂存文件）
    case "host/queue/add_plugin_install": {
      if (!activeDeps.onAddPluginInstall) {
        throw new Error(QUEUE_NOT_READY_ERROR);
      }
      const p = payload as QueueAddPluginInstallPayload | undefined;
      if (!p || typeof p.plugin !== "string" || typeof p.path !== "string" || !p.path.trim()) {
        throw new Error("invalid plugin install queue payload");
      }
      return await activeDeps.onAddPluginInstall(p);
    }

    // 13. 插件取消自己尚未开始的队列任务（Phase 1 接入前明确拒绝）
    case "host/queue/cancel_plugin_task": {
      if (!activeDeps.onCancelPluginTask) {
        throw new Error(QUEUE_NOT_READY_ERROR);
      }
      const p = (payload ?? {}) as Partial<QueueCancelPluginTaskPayload>;
      if (typeof p.plugin !== "string" || typeof p.taskId !== "string" || !p.taskId.trim()) {
        return false;
      }
      return Boolean(
        await activeDeps.onCancelPluginTask({ plugin: p.plugin, taskId: p.taskId }),
      );
    }

    default:
      throw new Error(`unsupported frontbridge method: ${req.method}`);
  }
}

// ---------------------------------------------------------------- API 5 独立 WebView RPC 转发

async function postWebViewRpcResponse(args: {
  sessionId: string;
  requestId: string;
  ok: boolean;
  payload: string;
}): Promise<void> {
  if (!invoke) return;
  try {
    // 严格对齐 pluginwebview/src/lib.rs::post_response(request: PostWebResponseRequest)
    await invoke("plugin:pluginwebview|post_response", {
      request: {
        sessionId: args.sessionId,
        requestId: args.requestId,
        ok: args.ok,
        payload: args.payload,
      },
    });
  } catch (err) {
    console.error("[plugin/frontbridge] post_response failed:", err);
  }
}

async function handlePluginWebViewRpcRequest(rawReq: unknown): Promise<void> {
  if (!rawReq || typeof rawReq !== "object") return;
  const req = rawReq as Partial<PluginWebViewRpcRequest> & { plugin?: string };
  const sessionId = typeof req.sessionId === "string" ? req.sessionId : "";
  const requestId = typeof req.requestId === "string" ? req.requestId : "";
  const pluginId =
    typeof req.pluginId === "string"
      ? req.pluginId
      : typeof req.plugin === "string"
        ? req.plugin
        : "";
  const generation = typeof req.generation === "number" ? req.generation : 0;
  const method = typeof req.method === "string" ? req.method.trim() : "";
  const payload =
    typeof req.payload === "string"
      ? req.payload
      : req.payload !== undefined
        ? JSON.stringify(req.payload)
        : "null";

  if (!sessionId || !requestId || !method) {
    return;
  }

  // 协议红线：payload 固定为 UTF-8 JSON 字符串且 <= 256 KiB
  if (utf8ByteLength(payload) > MAX_WEB_RPC_PAYLOAD_BYTES) {
    await postWebViewRpcResponse({
      sessionId,
      requestId,
      ok: false,
      payload: JSON.stringify({ error: "web rpc payload exceeds 256 KiB limit" }),
    });
    return;
  }

  // 攻防测试页专用探活通道（兼容 probe.ping 与 probe.html 的 ping）
  if (
    method === "probe.ping" ||
    (pluginId === SECURITY_PROBE_PLUGIN_ID && method === "ping")
  ) {
    await postWebViewRpcResponse({
      sessionId,
      requestId,
      ok: true,
      payload: JSON.stringify({ pong: true, ts: Date.now() }),
    });
    return;
  }

  // 攻防测试页结果回传通道（probe.html 通过 sendRpc("probe_result", summaryPayload) 上报）
  if (method === "probe_result" && pluginId === SECURITY_PROBE_PLUGIN_ID) {
    let parsedDetail: unknown = payload;
    try {
      parsedDetail = JSON.parse(payload) as unknown;
    } catch {
      /* 保留原始字符串 */
    }
    dispatchWebViewLifecycle({
      sessionId,
      pluginId,
      generation,
      event: "probe_result",
      detail: parsedDetail,
    });
    await postWebViewRpcResponse({
      sessionId,
      requestId,
      ok: true,
      payload: JSON.stringify({ ack: true, ts: Date.now() }),
    });
    return;
  }

  if (!invoke) {
    await postWebViewRpcResponse({
      sessionId,
      requestId,
      ok: false,
      payload: JSON.stringify({ error: "tauri runtime unavailable" }),
    });
    return;
  }

  // 排队前校验：必须匹配当前有效活跃 API 5 会话，防止旧会话残留请求占用新会话并发名额
  if (!api5HostController.isActiveSession(sessionId)) {
    await postWebViewRpcResponse({
      sessionId,
      requestId,
      ok: false,
      payload: JSON.stringify({
        error: "SESSION_INACTIVE: 请求携带的 sessionId 不匹配当前有效活跃会话，已拒绝",
      }),
    });
    return;
  }

  const invokeFn = invoke;
  try {
    // 严格通过 API 5 会话守卫 + 并发 8 真正在途限流与 15s 单请求超时调度器执行
    const rawResp = await api5HostController.executeSessionRpc(
      sessionId,
      async (signal) => {
        // 真正发起 invoke 前二次校验活跃会话，防止排队期间会话已关闭或切换
        if (signal.aborted || !api5HostController.isActiveSession(sessionId)) {
          throw new Error("SESSION_INACTIVE: 会话在发起调用前已关闭或切换");
        }
        return (await invokeFn("plugin_web_request", {
          pluginId,
          generation,
          method,
          payload,
        })) as PluginWebResponse | string;
      },
      API5_RPC_TIMEOUT_MS,
    );

    if (!api5HostController.isActiveSession(sessionId)) {
      return;
    }

    const respPayload =
      typeof rawResp === "string"
        ? rawResp
        : rawResp && typeof rawResp.payload === "string"
          ? rawResp.payload
          : JSON.stringify(rawResp ?? null);

    if (utf8ByteLength(respPayload) > MAX_WEB_RPC_PAYLOAD_BYTES) {
      await postWebViewRpcResponse({
        sessionId,
        requestId,
        ok: false,
        payload: JSON.stringify({ error: "web rpc response exceeds 256 KiB limit" }),
      });
      return;
    }

    await postWebViewRpcResponse({
      sessionId,
      requestId,
      ok: true,
      payload: respPayload,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await postWebViewRpcResponse({
      sessionId,
      requestId,
      ok: false,
      payload: JSON.stringify({ error: errMsg }),
    });
  }
}

// ---------------------------------------------------------------- FrontBridge 初始化（单例防重入）

/**
 * 初始化盘坊插件系统 FrontBridge 中枢与 API 5 WebView 事件桥接。
 *
 * - 单例防重入：重复调用只刷新 `deps` 并返回现有句柄，不重复注册监听；
 * - 严格按顺序完成监听注册 → 发射 `ready-generation` → 调用 `plugin_frontend_ready`；
 * - 返回 `dispose()` 以便测试或卸载时完整清理。
 */
export function initPluginFrontBridge(deps: FrontBridgeDeps = {}): PluginFrontBridgeHandle {
  activeDeps = { ...activeDeps, ...deps };

  if (activeHandle) {
    return activeHandle;
  }

  const generation = allocateNextGeneration();
  activeGeneration = generation;

  let disposed = false;
  let unloadCancelSent = false;
  const unlisteners: Array<() => void> = [];
  const inFlightRequestIds = new Set<string>();

  setReadyState({
    ready: false,
    generation,
    initializing: true,
    failClosed: false,
    errors: [],
  });

  const emitFrontResponse = async (resp: FrontInvokeResponse): Promise<void> => {
    try {
      await emitTauriEvent(FRONT_INVOKE_RESPONSE_EVENT, resp);
    } catch (err) {
      console.error("[plugin/frontbridge] failed to emit response:", err);
    }
  };

  const handleFrontInvokeRequest = async (rawPayload: unknown): Promise<void> => {
    if (disposed || !rawPayload || typeof rawPayload !== "object") return;
    const req = rawPayload as FrontInvokeRequest;
    if (typeof req.id !== "number" || typeof req.method !== "string") return;

    // 1. 校验 readinessGeneration：旧代次请求直接拒收
    if (
      typeof req.readinessGeneration === "number" &&
      req.readinessGeneration !== generation
    ) {
      await emitFrontResponse({
        id: req.id,
        success: false,
        error: `obsolete readinessGeneration ${req.readinessGeneration} (current ${generation})`,
        readinessGeneration: generation,
      });
      return;
    }

    // 2. 校验 deadlineAt：已过期直接拒收
    if (typeof req.deadlineAt === "number" && req.deadlineAt <= Date.now()) {
      await emitFrontResponse({
        id: req.id,
        success: false,
        error: `frontbridge request ${req.method} deadline expired`,
        readinessGeneration: generation,
      });
      return;
    }

    // 3. 同一 requestId 在途幂等去重
    const dedupKey = typeof req.requestId === "string" && req.requestId ? req.requestId : "";
    if (dedupKey && inFlightRequestIds.has(dedupKey)) {
      return;
    }
    if (dedupKey) inFlightRequestIds.add(dedupKey);

    try {
      const data = await dispatchFrontInvokeMethod(req, generation);

      // 二次校验：处理期间若已卸载、代次变更或过期，丢弃旧代次/过期响应
      if (disposed || activeGeneration !== generation) {
        return;
      }
      if (typeof req.deadlineAt === "number" && req.deadlineAt <= Date.now()) {
        await emitFrontResponse({
          id: req.id,
          success: false,
          error: `frontbridge request ${req.method} expired before response`,
          readinessGeneration: generation,
        });
        return;
      }

      await emitFrontResponse({
        id: req.id,
        success: true,
        data,
        readinessGeneration: generation,
      });
    } catch (err) {
      if (disposed || activeGeneration !== generation) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      await emitFrontResponse({
        id: req.id,
        success: false,
        error: message,
        readinessGeneration: generation,
      });
    } finally {
      if (dedupKey) inFlightRequestIds.delete(dedupKey);
    }
  };

  // 绑定全局 API 5 宿主控制器适配器（支持 30s 握手超时、并发 8、安全区同步、返回手势与自动销毁）
  api5HostController.setAdapter({
    openWebView: async (args) => {
      const { status } = await openPluginWebView(args);
      return {
        supported: status.supported,
        platform: status.platform,
        message: status.message,
      };
    },
    closeWebView: async (sessionId) => {
      await closePluginWebView(sessionId);
    },
    updateSafeArea: async (sessionId, safeArea) => {
      await updatePluginWebViewSafeArea(sessionId, safeArea);
    },
    postEvent: async (sessionId, eventType, payload) => {
      await postPluginWebViewEvent(sessionId, eventType, payload);
    },
    // 关闭单个 API 5 WebView / 攻防探针时仅关闭该隔离容器，严禁调用 plugin_cancel_all_pending 重置主窗口握手代次
  });

  const notifyUnload = (reason = "webview_reloaded") => {
    if (unloadCancelSent) return;
    unloadCancelSent = true;
    permissionRequestQueue.rejectAll(reason);
    dialogRequestQueue.rejectAll(reason);
    void api5HostController.closeSession(reason);
    if (invoke) {
      void invoke("plugin_cancel_all_pending", { reason }).catch(() => undefined);
    }
  };

  const onBeforeUnload = () => notifyUnload("webview_reloaded");
  const onPageHide = (ev: PageTransitionEvent) => {
    // Android 切后台 / 打开独立原生覆盖层或系统浏览器时若 persisted=true，并非真正卸载主 WebView
    if (ev.persisted) return;
    notifyUnload("webview_reloaded");
  };
  const onPageShow = () => {
    const inv = invoke;
    if (!unloadCancelSent || disposed || !hasTauri || !inv) return;
    unloadCancelSent = false;
    const nextGen = allocateNextGeneration();
    void emitTauriEvent(FRONTEND_READY_GENERATION_EVENT, { generation: nextGen })
      .then(() => inv("plugin_frontend_ready", { generation: nextGen }))
      .then((rawReady) => {
        if (!disposed) {
          setReadyState(normalizeReadyResult(rawReady, nextGen));
        }
      })
      .catch(() => undefined);
  };

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
  }

  const readyPromise: Promise<PluginReadyResult> = (async () => {
    if (!hasTauri || !listen || !invoke) {
      const previewState: PluginReadyResult = {
        ready: false,
        generation,
        initializing: false,
        failClosed: false,
        errors: ["浏览器预览模式（无 Tauri 原生宿主）"],
      };
      setReadyState(previewState);
      return previewState;
    }

    try {
      // 第一步：注册全部前端监听器（确保启动插件前 FrontBridge 已完全就绪）
      const unlistenInvoke = await listen(FRONT_INVOKE_REQUEST_EVENT, (ev) => {
        void handleFrontInvokeRequest(ev.payload);
      });
      unlisteners.push(unlistenInvoke);

      unlisteners.push(await listen("plugin-web-message", (ev) => {
        if (!disposed) api5HostController.forwardHostEvent(ev.payload);
      }));

      const unlistenWebRpc = await listen(PLUGIN_WEBVIEW_RPC_REQUEST_EVENT, (ev) => {
        if (disposed) return;
        void handlePluginWebViewRpcRequest(ev.payload);
      });
      unlisteners.push(unlistenWebRpc);

      const unlistenWebLifecycle = await listen(PLUGIN_WEBVIEW_LIFECYCLE_EVENT, (ev) => {
        if (disposed || !ev.payload || typeof ev.payload !== "object") return;
        const lifecycleEv = ev.payload as PluginWebViewLifecycleEvent;
        api5HostController.handleLifecycleEvent(lifecycleEv);
        dispatchWebViewLifecycle(lifecycleEv);
      });
      unlisteners.push(unlistenWebLifecycle);

      const unlistenSystemReady = await listen(PLUGINSYSTEM_READY_EVENT, (ev) => {
        if (disposed) return;
        const payload = ev.payload as { ok?: boolean; errors?: string[] } | undefined;
        if (!payload) return;
        const nextErrors = Array.isArray(payload.errors) ? payload.errors : [];
        if (!readyState.failClosed) {
          setReadyState({
            ...readyState,
            ready: Boolean(payload.ok ?? true),
            initializing: false,
            errors: nextErrors.length > 0 ? nextErrors : readyState.errors,
          });
        }
      });
      unlisteners.push(unlistenSystemReady);

      const unlistenProgress = await listen(PLUGINSYSTEM_PROGRESS_EVENT, (ev) => {
        if (disposed || !ev.payload || typeof ev.payload !== "object") return;
        const progressEv = ev.payload as PluginProgressEvent;
        for (const listener of progressListeners) {
          try {
            listener(progressEv);
          } catch (err) {
            console.error("[plugin/frontbridge] progress listener error:", err);
          }
        }
      });
      unlisteners.push(unlistenProgress);

      const unlistenListChanged = await listen(PLUGIN_LIST_CHANGED_EVENT, (ev) => {
        if (disposed || !ev.payload || typeof ev.payload !== "object") return;
        const changedEv = ev.payload as PluginListChangedEvent;
        for (const listener of listChangedListeners) {
          try {
            listener(changedEv);
          } catch (err) {
            console.error("[plugin/frontbridge] list-changed listener error:", err);
          }
        }
      });
      unlisteners.push(unlistenListChanged);

      if (disposed) {
        return readyState;
      }

      // 第二步：发射 ready-generation 通知 Rust FrontBridge 刷新代次并废除旧请求
      await emitTauriEvent(FRONTEND_READY_GENERATION_EVENT, { generation });

      // 第三步：主动调用 plugin_frontend_ready 触发 Rust 侧安全启动插件
      const rawReady = await invoke("plugin_frontend_ready", { generation });
      const normalized = normalizeReadyResult(rawReady, generation);
      if (!disposed) {
        setReadyState(normalized);
      }
      return normalized;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failResult: PluginReadyResult = {
        ready: false,
        generation,
        initializing: false,
        failClosed: true,
        errors: [message],
      };
      if (!disposed) {
        setReadyState(failResult);
      }
      return failResult;
    }
  })();

  const dispose = async (): Promise<void> => {
    if (disposed) return;
    disposed = true;
    if (activeHandle && activeHandle.generation === generation) {
      activeHandle = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    }
    for (const unlisten of unlisteners.splice(0, unlisteners.length)) {
      try {
        unlisten();
      } catch {
        /* 忽略清理异常 */
      }
    }
    permissionRequestQueue.rejectAll("webview_reloaded");
    dialogRequestQueue.rejectAll("webview_reloaded");
    await api5HostController.closeSession("webview_reloaded").catch(() => undefined);
    if (invoke && !unloadCancelSent) {
      unloadCancelSent = true;
      await invoke("plugin_cancel_all_pending", { reason: "webview_reloaded" }).catch(
        () => undefined,
      );
    }
  };

  activeHandle = {
    generation,
    readyPromise,
    getReadyState: () => readyState,
    dispose,
  };
  return activeHandle;
}

// ---------------------------------------------------------------- 轨道 A / 轨道 B Tauri 命令封装

export async function fetchInstalledPlugins(): Promise<InstalledPluginInfo[]> {
  if (!invoke) return [];
  const raw = await invoke("plugin_list_installed");
  if (!Array.isArray(raw) || raw.some(item => typeof item?.pluginId !== "string" || !item.pluginId.trim())) {
    throw new Error("无法读取本机插件列表，请稍后重试");
  }
  return raw as InstalledPluginInfo[];
}

export async function installPluginFromFile(path: string): Promise<InstalledPluginInfo> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  return (await invoke("plugin_install_from_file", { path })) as InstalledPluginInfo;
}

export {
  installPluginFromUrl,
  type InstallPluginFromUrlRequest,
  type InstallPluginFromUrlResult,
} from "./pluginMarketApi.ts";

export async function stageAbpUri(uri: string): Promise<StagedAbpFile> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  return (await invoke("plugin:pluginwebview|stage_abp_uri", {
    request: { uri },
  })) as StagedAbpFile;
}

export async function cleanupStagedAbp(path: string): Promise<CleanupStagedAbpResult> {
  if (!invoke) return { removed: false };
  return (await invoke("plugin:pluginwebview|cleanup_staged_abp", {
    request: { path },
  })) as CleanupStagedAbpResult;
}

export async function setPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  await invoke("plugin_set_enabled", { pluginId, enabled });
}

export async function uninstallPlugin(pluginId: string): Promise<void> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  await invoke("plugin_uninstall", { pluginId });
}

export async function fetchPluginPermissions(pluginId: string): Promise<PluginPermissionSnapshot> {
  if (!invoke) {
    return {
      pluginId,
      failClosed: false,
      definitions: [],
      unknownPermissions: [],
      unknownPermissionClassification: "unknown_permission",
      grants: [],
    };
  }
  return (await invoke("plugin_get_permissions", { pluginId })) as PluginPermissionSnapshot;
}

export async function setPluginPermission(args: {
  pluginId: string;
  permission: string;
  scope: string;
  granted: boolean;
}): Promise<void> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  await invoke("plugin_set_permission", args);
}

export async function revokeAllPluginPermissions(pluginId: string): Promise<void> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  await invoke("plugin_revoke_all_permissions", { pluginId });
}

export async function fetchPluginWebEntry(pluginId: string): Promise<PluginWebEntryPayload> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  return (await invoke("plugin_open_web_entry", { pluginId })) as PluginWebEntryPayload;
}

export function createWebViewSessionId(pluginId: string): string {
  const safe = pluginId.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 48) || "plugin";
  return `wv_${safe}_${Date.now()}_${webSessionSeq++}`;
}

export async function openPluginWebView(args: {
  sessionId?: string;
  pluginId: string;
  generation: number;
  html: string;
  title?: string;
  safeArea?: SafeAreaInsets;
}): Promise<{ sessionId: string; status: PluginWebViewStatus }> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  const sessionId = args.sessionId?.trim()
    ? args.sessionId.trim()
    : createWebViewSessionId(args.pluginId);
  const status = (await invoke("plugin:pluginwebview|open", {
    request: {
      sessionId,
      pluginId: args.pluginId,
      generation: args.generation,
      html: args.html,
      title: args.title ?? args.pluginId,
      theme: getAppearanceFallback(),
      safeArea: args.safeArea ?? { top: 0, right: 0, bottom: 0, left: 0 },
    },
  })) as PluginWebViewStatus;
  return { sessionId, status };
}

export async function closePluginWebView(sessionId: string): Promise<PluginWebViewStatus | null> {
  if (!invoke) return null;
  return (await invoke("plugin:pluginwebview|close", {
    request: { sessionId },
  })) as PluginWebViewStatus;
}

export async function updatePluginWebViewSafeArea(
  sessionId: string,
  safeArea: SafeAreaInsets,
): Promise<PluginWebViewStatus | null> {
  if (!invoke) return null;
  return (await invoke("plugin:pluginwebview|update_safe_area", {
    request: { sessionId, safeArea, theme: getAppearanceFallback() },
  })) as PluginWebViewStatus;
}

// 同一窗口按顺序发送，防止旧的空闲回执晚于新任务到达。
const closeStateUpdates = new Map<string, Promise<unknown>>();
export async function syncPluginNavigation(sessionId: string, hostNeedsCloseConfirmation: boolean) {
  const send = () => postPluginWebViewEvent(sessionId, "host-close-state", JSON.stringify({ hostNeedsCloseConfirmation }));
  const update = closeStateUpdates.get(sessionId)?.then(send, send) ?? send();
  closeStateUpdates.set(sessionId, update);
  try {
    await update;
  } finally {
    if (closeStateUpdates.get(sessionId) === update) closeStateUpdates.delete(sessionId);
  }
}

export async function postPluginWebViewEvent(
  sessionId: string,
  eventType: string,
  payload = "null",
): Promise<PluginWebViewStatus | null> {
  if (!invoke) return null;
  return (await invoke("plugin:pluginwebview|post_event", {
    request: { sessionId, eventType, payload },
  })) as PluginWebViewStatus;
}

export async function fetchSecurityProbeHtml(): Promise<string> {
  if (!invoke) throw new Error("当前环境未连接 Tauri 原生宿主");
  const html = await invoke("plugin:pluginwebview|get_security_probe_html");
  if (typeof html !== "string" || !html.trim()) {
    throw new Error("未获取到安全攻防测试页 HTML");
  }
  return html;
}
