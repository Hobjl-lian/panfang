/**
 * 盘坊创作者插件系统 — CPython 3.15.2 运行时懒下载与 API 2–4 UI 通道适配层
 *
 * 为 Phase 1 Rust 后端预留标准 Tauri 命令与事件契约：
 * - CPython 资产命令：
 *   - `plugin_runtime_status` -> 返回 CPython 资产当前阶段、已下载字节数、SHA-256 校验态
 *   - `plugin_runtime_download_cpython` -> 触发单飞下载 + SHA-256 强校验 + 原子解压
 *   - `plugin_runtime_cancel_cpython` -> 取消进行中的下载并允许后续干净恢复
 * - API 2–4 UI 通道命令：
 *   - `plugin_trigger_ui_render` -> 触发插件 `on_ui_render(viewId)`
 *   - `plugin_dispatch_ui_event` -> 派发白名单校验通过后的 `(eventId, eventType, payload)`
 *   - `plugin_list_cards` -> 查询插件已注册的 `CardRegistration` 列表
 *   - `plugin_stop_execution` -> 中断超时/卡死的 API 2–4 插件执行
 *
 * 若当前连接的 Rust 后端尚未实现上述 Phase 1 命令，所有调用均优雅降级返回状态说明，绝不崩溃。
 */

import { hasTauri, invoke, listen } from "../tauri";
import { fetchMarketRuntimeAssets } from "./pluginMarketApi";
import type {
  CardRegistration,
  CpythonRuntimeAssetStatus,
  CpythonRuntimeProgressEvent,
  CpythonRuntimeStage,
  PluginUiEventType,
  PluginUiRenderEvent,
  PluginUiTextCardEvent,
  RuntimeAssetEntry,
} from "./types";

export const CPYTHON_VERSION = "3.15.2";
export const CPYTHON_EXPECTED_BYTES = 15_528_008;
export const RUNTIME_PROGRESS_EVENT = "astrobox://pluginsystem/runtime-progress";
export const PLUGIN_UI_RENDER_EVENT = "plugin-ui-render";
export const PLUGIN_UI_TEXT_CARD_EVENT = "plugin-ui-render-to-text-card";

const VALID_STAGES: ReadonlySet<CpythonRuntimeStage> = new Set([
  "idle",
  "checking",
  "waiting_runtime",
  "downloading",
  "verifying",
  "ready",
  "canceled",
  "error",
  "unsupported",
]);

function isMissingTauriCommandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not found|unknown command|command .* not found|unimplemented/i.test(msg);
}

function normalizeStage(raw: unknown): CpythonRuntimeStage {
  if (typeof raw === "string" && VALID_STAGES.has(raw as CpythonRuntimeStage)) {
    return raw as CpythonRuntimeStage;
  }
  return "waiting_runtime";
}

export function createInitialCpythonStatus(): CpythonRuntimeAssetStatus {
  return {
    stage: "waiting_runtime",
    version: CPYTHON_VERSION,
    expectedSha256: "",
    expectedBytes: CPYTHON_EXPECTED_BYTES,
    downloadedBytes: 0,
    progress: 0,
    message: "Python 类插件需要按需下载 CPython 3.15.2 运行环境（约 14.8 MB）",
    error: null,
    backendAvailable: true,
    updatedAt: Date.now(),
  };
}

/** 查询 CPython 3.15.2 运行时资产状态（Rust 未就绪时优雅降级） */
export async function fetchCpythonRuntimeStatus(): Promise<CpythonRuntimeAssetStatus> {
  if (!hasTauri || !invoke) {
    return {
      ...createInitialCpythonStatus(),
      stage: "unsupported",
      backendAvailable: false,
      message: "当前处于浏览器预览模式，无法下载本地 CPython 运行环境",
    };
  }

  try {
    const raw = (await invoke("plugin_runtime_status")) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") {
      return createInitialCpythonStatus();
    }
    const expectedBytes =
      typeof raw.expectedBytes === "number" && raw.expectedBytes > 0
        ? raw.expectedBytes
        : CPYTHON_EXPECTED_BYTES;
    const downloadedBytes =
      typeof raw.downloadedBytes === "number" && raw.downloadedBytes >= 0
        ? raw.downloadedBytes
        : 0;
    const progress =
      typeof raw.progress === "number" && Number.isFinite(raw.progress)
        ? Math.max(0, Math.min(1, raw.progress))
        : expectedBytes > 0
          ? Math.min(1, downloadedBytes / expectedBytes)
          : 0;

    return {
      stage: normalizeStage(raw.stage),
      version: typeof raw.version === "string" && raw.version ? raw.version : CPYTHON_VERSION,
      expectedSha256: typeof raw.expectedSha256 === "string" ? raw.expectedSha256 : "",
      expectedBytes,
      downloadedBytes,
      progress,
      message: typeof raw.message === "string" ? raw.message : null,
      error: typeof raw.error === "string" ? raw.error : null,
      backendAvailable: true,
      updatedAt: Date.now(),
    };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return {
        ...createInitialCpythonStatus(),
        stage: "waiting_runtime",
        backendAvailable: false,
        message: "等待 Rust 后端（Phase 1）接入 CPython 资产下载命令 `plugin_runtime_status`",
      };
    }
    return {
      ...createInitialCpythonStatus(),
      stage: "error",
      backendAvailable: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** 从服务端 `GET /v1/plugins/runtime-assets` 拉取 CPython 运行时资产元数据（SHA-256 / 直链 / 回退链） */
export async function fetchServerCpythonRuntimeAsset(options?: {
  baseUrl?: string;
  signal?: AbortSignal;
}): Promise<RuntimeAssetEntry | null> {
  const res = await fetchMarketRuntimeAssets({
    baseUrl: options?.baseUrl,
    signal: options?.signal,
  });
  if (res.status !== "ok") return null;
  return res.data.cpython ?? null;
}

/** 触发或重试下载 CPython 3.15.2 运行环境并执行 SHA-256 强校验 */
export async function startCpythonRuntimeDownload(options?: {
  forceRedownload?: boolean;
  downloadUrl?: string;
  fallbackUrl?: string | null;
  expectedSha256?: string;
}): Promise<CpythonRuntimeAssetStatus> {
  if (!hasTauri || !invoke) {
    return {
      ...createInitialCpythonStatus(),
      stage: "unsupported",
      backendAvailable: false,
      error: "当前环境未连接原生宿主，无法执行下载",
    };
  }

  try {
    let downloadUrl = options?.downloadUrl;
    let fallbackUrl = options?.fallbackUrl ?? null;
    let expectedSha256 = options?.expectedSha256;

    if (!downloadUrl || !expectedSha256) {
      const serverAsset = await fetchServerCpythonRuntimeAsset().catch(() => null);
      if (serverAsset) {
        downloadUrl = downloadUrl || serverAsset.downloadUrl;
        fallbackUrl = fallbackUrl ?? serverAsset.fallbackUrl ?? null;
        expectedSha256 = expectedSha256 || serverAsset.sha256;
      }
    }

    const raw = (await invoke("plugin_runtime_download_cpython", {
      forceRedownload: Boolean(options?.forceRedownload),
      downloadUrl: downloadUrl || undefined,
      fallbackUrl: fallbackUrl || undefined,
      expectedSha256: expectedSha256 || undefined,
    })) as Record<string, unknown> | null;
    return {
      ...createInitialCpythonStatus(),
      stage: normalizeStage(raw?.stage ?? "ready"),
      expectedSha256:
        typeof raw?.expectedSha256 === "string" && raw.expectedSha256
          ? raw.expectedSha256
          : expectedSha256 || "",
      downloadedBytes:
        typeof raw?.downloadedBytes === "number" ? raw.downloadedBytes : CPYTHON_EXPECTED_BYTES,
      progress: typeof raw?.progress === "number" ? raw.progress : 1,
      message: typeof raw?.message === "string" ? raw.message : "CPython 运行环境已就绪",
      error: null,
      backendAvailable: true,
      updatedAt: Date.now(),
    };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return {
        ...createInitialCpythonStatus(),
        stage: "waiting_runtime",
        backendAvailable: false,
        error: "Rust 后端尚未启用 `plugin_runtime_download_cpython`（将在 Phase 1 对接）",
      };
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    const canceled = /cancel/i.test(errMsg);
    return {
      ...createInitialCpythonStatus(),
      stage: canceled ? "canceled" : "error",
      backendAvailable: true,
      message: canceled ? "已取消下载，可随时重新继续" : null,
      error: canceled ? null : errMsg,
      updatedAt: Date.now(),
    };
  }
}

/** 取消正在进行的 CPython 下载任务 */
export async function cancelCpythonRuntimeDownload(): Promise<boolean> {
  if (!hasTauri || !invoke) return false;
  try {
    await invoke("plugin_runtime_cancel_cpython");
    return true;
  } catch (err) {
    if (isMissingTauriCommandError(err)) return false;
    throw err;
  }
}

/** 订阅 CPython 下载/校验进度事件 */
export async function subscribeCpythonRuntimeProgress(
  handler: (ev: CpythonRuntimeProgressEvent) => void,
): Promise<() => void> {
  if (!hasTauri || !listen) return () => {};
  return await listen(RUNTIME_PROGRESS_EVENT, (ev) => {
    if (!ev.payload || typeof ev.payload !== "object") return;
    handler(ev.payload as CpythonRuntimeProgressEvent);
  });
}

// ---------------------------------------------------------------- API 2–4 UI 命令与事件适配层

export interface CommandResult<T = void> {
  ok: boolean;
  supported: boolean;
  data?: T;
  error?: string;
}

/** 请求 Rust 宿主触发 API 2–4 插件的 `on_ui_render(viewId)` */
export async function triggerPluginUiRender(
  pluginId: string,
  viewId = "main",
): Promise<CommandResult> {
  if (!hasTauri || !invoke) {
    return { ok: false, supported: false, error: "当前环境未连接原生宿主" };
  }
  try {
    await invoke("plugin_trigger_ui_render", { pluginId, viewId });
    return { ok: true, supported: true };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return {
        ok: false,
        supported: false,
        error: "等待 Rust 后端（Phase 1）接入 `plugin_trigger_ui_render`",
      };
    }
    return {
      ok: false,
      supported: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** 派发经白名单校验后的 API 2–4 元素事件到 Rust 插件运行时 */
export async function dispatchPluginUiEvent(args: {
  pluginId: string;
  eventId: string;
  eventType: PluginUiEventType;
  payload: string;
}): Promise<CommandResult> {
  if (!hasTauri || !invoke) {
    return { ok: false, supported: false, error: "当前环境未连接原生宿主" };
  }
  try {
    await invoke("plugin_dispatch_ui_event", args);
    return { ok: true, supported: true };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return {
        ok: false,
        supported: false,
        error: "等待 Rust 后端（Phase 1）接入 `plugin_dispatch_ui_event`",
      };
    }
    return {
      ok: false,
      supported: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** 中断超时/无响应的插件执行 */
export async function stopPluginExecution(pluginId: string): Promise<CommandResult> {
  if (!hasTauri || !invoke) {
    return { ok: false, supported: false, error: "当前环境未连接原生宿主" };
  }
  try {
    await invoke("plugin_stop_execution", { pluginId });
    return { ok: true, supported: true };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return {
        ok: false,
        supported: false,
        error: "等待 Rust 后端（Phase 1）接入 `plugin_stop_execution`",
      };
    }
    return {
      ok: false,
      supported: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** 读取插件通过 `register_card` 注册的卡片列表 */
export async function fetchPluginRegisteredCards(
  pluginId: string,
): Promise<CommandResult<CardRegistration[]>> {
  if (!hasTauri || !invoke) {
    return { ok: true, supported: false, data: [] };
  }
  try {
    const raw = await invoke("plugin_list_cards", { pluginId });
    const list = Array.isArray(raw) ? (raw as CardRegistration[]) : [];
    return { ok: true, supported: true, data: list };
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      return { ok: true, supported: false, data: [] };
    }
    return {
      ok: false,
      supported: true,
      data: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** 订阅 API 2–4 `plugin-ui-render` 与 `plugin-ui-render-to-text-card` 事件 */
export async function subscribePluginUiEvents(handlers: {
  onRender: (ev: PluginUiRenderEvent) => void;
  onTextCard: (ev: PluginUiTextCardEvent) => void;
}): Promise<() => void> {
  if (!hasTauri || !listen) return () => {};
  const unsub1 = await listen(PLUGIN_UI_RENDER_EVENT, (ev) => {
    if (!ev.payload || typeof ev.payload !== "object") return;
    handlers.onRender(ev.payload as PluginUiRenderEvent);
  });
  const unsub2 = await listen(PLUGIN_UI_TEXT_CARD_EVENT, (ev) => {
    if (!ev.payload || typeof ev.payload !== "object") return;
    handlers.onTextCard(ev.payload as PluginUiTextCardEvent);
  });
  return () => {
    unsub1();
    unsub2();
  };
}
