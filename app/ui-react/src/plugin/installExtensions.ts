/**
 * 盘坊创作者插件系统 — Phase 4 `install_extensions` 自定义后缀匹配、保留后缀拦截与外部文件确认队列
 *
 * 精确对齐：
 * - `server/src/creator/plugin_inspect.rs::valid_install_extension`（保留后缀集合与字符校验）；
 * - `docs/方案-创作者插件系统完整落地方案.md` §3.6 & §4.5：
 *   - 绝不无条件自动安装外部文件；
 *   - 匹配 1 个或多个已启用插件时，先弹确认与选择器弹窗（展示文件名、后缀、接管插件与风险提示）；
 *   - 用户确认后再触发 Rust 暂存与 `on-install`（`provider="LocalFile"`, `resourceType="other"`,
 *     `data=JSON.stringify({ fileName, path })`），完成/失败/取消一律清理临时文件。
 */

import { hasTauri, invoke, listen } from "../tauri.ts";
import {
  dispatchPluginResourceInstall,
  LOCAL_FILE_PROVIDER,
  type PluginInstallDecision,
  type ResourceInstallInvoker,
} from "./resourceInstallBridge.ts";
import type {
  ExternalFileOpenRequest,
  InstalledPluginInfo,
  InstallExtensionPluginMatch,
} from "./types";

export const EXTERNAL_FILE_OPEN_EVENTS = [
  "panfang://external-file/open",
  "astrobox://external-file/open",
] as const;

/** 平台保留后缀，与 Rust 外部暂存和市场插件声明校验共用。 */
export const RESERVED_INSTALL_EXTENSIONS: ReadonlySet<string> = new Set([
  "abp",
  "crpack",
  "canopus",
  "rpk",
  "face",
  "bin",
  "zip",
  "pkg",
  "mwz",
  "abtheme",
]);

/** 归一化文件扩展名（去除单个前导点并转小写） */
export function normalizeExtension(raw: string): string {
  const trimmed = raw.trim();
  const stripped = trimmed.startsWith(".") ? trimmed.slice(1) : trimmed;
  return stripped.toLowerCase();
}

/** 判定扩展名是否属于平台保留后缀（禁止插件抢占） */
export function isReservedInstallExtension(raw: string): boolean {
  const ext = normalizeExtension(raw);
  return RESERVED_INSTALL_EXTENSIONS.has(ext);
}

/** 校验扩展名是否为合法的自定义插件接管后缀（对齐服务端 1..=32 字符 + ASCII 字母数字/_/- + 非保留后缀） */
export function isValidCustomInstallExtension(raw: string): boolean {
  const ext = normalizeExtension(raw);
  if (ext.length < 1 || ext.length > 32) return false;
  if (!/^[a-z0-9_-]+$/.test(ext)) return false;
  if (RESERVED_INSTALL_EXTENSIONS.has(ext)) return false;
  return true;
}

/** 从文件名或路径中提取归一化后的最后一段扩展名（无后缀返回空串） */
export function extractFileExtension(fileNameOrPath: string): string {
  const clean = fileNameOrPath.trim().split(/[\\/]/).pop() ?? "";
  const dotIdx = clean.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return "";
  return clean.slice(dotIdx + 1).toLowerCase();
}

/**
 * 为目标文件名/扩展名匹配所有可用的已安装插件：
 * - 平台保留后缀（`.bin`/`.rpk`/`.abp` 等）直接返回空数组，严禁被插件劫持；
 * - 仅匹配已启用、未被 Kill Switch 停用、API Level >= 4 且未显式禁用 `storage_dirs` 的插件；
 * - 忽略插件 manifest 中夹带的非法或保留后缀。
 */
export function matchInstallExtensionPlugins(
  fileNameOrExt: string,
  installedPlugins: readonly InstalledPluginInfo[],
  blockedPluginIds?: ReadonlySet<string>,
): InstallExtensionPluginMatch[] {
  const ext = fileNameOrExt.includes(".")
    ? extractFileExtension(fileNameOrExt) || normalizeExtension(fileNameOrExt)
    : normalizeExtension(fileNameOrExt);

  if (!isValidCustomInstallExtension(ext)) {
    return [];
  }

  const matches: InstallExtensionPluginMatch[] = [];
  for (const plugin of installedPlugins) {
    if (!plugin.enabled || plugin.blocked || blockedPluginIds?.has(plugin.pluginId)) {
      continue;
    }
    if (plugin.apiLevel < 4) continue;
    if (plugin.manifest.storage_dirs === false) continue;

    const declared = plugin.manifest.install_extensions;
    if (!Array.isArray(declared) || declared.length === 0) continue;

    const hit = declared.find(
      (item) =>
        typeof item === "string" &&
        isValidCustomInstallExtension(item) &&
        normalizeExtension(item) === ext,
    );
    if (hit) {
      matches.push({
        plugin,
        matchedExtension: ext,
      });
    }
  }
  return matches;
}

// ---------------------------------------------------------------- 暂存与清理（对接 Phase 1 Rust 命令，优雅降级）

function isMissingTauriCommandError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /not found|unknown command|command .* not found|unimplemented/i.test(msg);
}

export interface StagedExternalFile {
  path: string;
  fileName: string;
  size: number;
  temporary: boolean;
}

/** 将外部 URI / 路径暂存到私有 staging cache（确认后才调用） */
export async function stageExternalFileForPlugin(args: {
  uriOrPath: string;
  fileName: string;
}): Promise<StagedExternalFile> {
  if (!hasTauri || !invoke) {
    return {
      path: args.uriOrPath,
      fileName: args.fileName,
      size: 0,
      temporary: false,
    };
  }
  try {
    const raw = (await invoke("plugin_stage_external_file", {
      uri: args.uriOrPath,
      fileName: args.fileName,
    })) as Partial<StagedExternalFile> | null;
    if (raw && typeof raw.path === "string" && raw.path.trim()) {
      return {
        path: raw.path,
        fileName: raw.fileName || args.fileName,
        size: typeof raw.size === "number" ? raw.size : 0,
        temporary: Boolean(raw.temporary ?? true),
      };
    }
  } catch (err) {
    if (!isMissingTauriCommandError(err)) {
      throw err;
    }
    // Phase 1 命令未注册时：若是 content:// 尝试复用已有 staging 插件能力，否则直接使用原路径
    if (/^content:\/\//i.test(args.uriOrPath)) {
      try {
        const raw = (await invoke("plugin:pluginwebview|stage_abp_uri", {
          request: { uri: args.uriOrPath },
        })) as Partial<StagedExternalFile> | null;
        if (raw && typeof raw.path === "string" && raw.path.trim()) {
          return {
            path: raw.path,
            fileName: raw.fileName || args.fileName,
            size: typeof raw.size === "number" ? raw.size : 0,
            temporary: Boolean(raw.temporary ?? true),
          };
        }
      } catch {
        /* 继续降级返回原 URI 并在分发阶段给出明确提示 */
      }
    }
  }
  return {
    path: args.uriOrPath,
    fileName: args.fileName,
    size: 0,
    temporary: false,
  };
}

/** 清理暂存的外部临时文件（完成 / 取消 / 超时一律调用） */
export async function cleanupStagedExternalFile(path: string): Promise<boolean> {
  if (!hasTauri || !invoke || !path.trim()) return false;
  try {
    const raw = (await invoke("plugin_cleanup_staged_file", { path })) as {
      removed?: boolean;
    } | null;
    return Boolean(raw?.removed ?? true);
  } catch (err) {
    if (isMissingTauriCommandError(err)) {
      try {
        const raw = (await invoke("plugin:pluginwebview|cleanup_staged_abp", {
          request: { path },
        })) as { removed?: boolean } | null;
        return Boolean(raw?.removed);
      } catch {
        return false;
      }
    }
    return false;
  }
}

/** 经用户确认后执行暂存 → 构造 LocalFile ResourceInstallRequest → 交由目标插件处理 → 失败/未入队一律清理新建暂存副本 */
export async function confirmAndDispatchExternalFile(options: {
  request: ExternalFileOpenRequest;
  plugin: InstalledPluginInfo;
  deviceAddr: string;
  deviceCode?: string | null;
  deviceModel?: string | null;
  blockedPluginIds?: ReadonlySet<string>;
  stageImpl?: (args: { uriOrPath: string; fileName: string }) => Promise<StagedExternalFile>;
  cleanupImpl?: (path: string) => Promise<boolean>;
  invoker?: ResourceInstallInvoker;
}): Promise<PluginInstallDecision> {
  const { request, plugin, deviceAddr, deviceCode, deviceModel } = options;
  const stageFn = options.stageImpl ?? stageExternalFileForPlugin;
  const cleanupFn = options.cleanupImpl ?? cleanupStagedExternalFile;

  const staged = await stageFn({
    uriOrPath: request.uriOrPath,
    fileName: request.fileName,
  });

  let queued = false;
  try {
    const { decision } = await dispatchPluginResourceInstall({
      config: {
        deliveryMode: "plugin_generated",
        pluginId: plugin.pluginId,
        pluginName: plugin.name,
        fallbackMode: "block",
        provider: LOCAL_FILE_PROVIDER,
        data: {
          fileName: staged.fileName || request.fileName,
          path: staged.path,
          extension: request.extension,
        },
      },
      resourceId: `local:${staged.fileName || request.fileName}`,
      resourceName: staged.fileName || request.fileName,
      resourceKind: "other",
      version: "1.0.0",
      deviceAddr,
      deviceCode,
      deviceModel,
      isUpdate: false,
      hasEntityPackage: false,
      installedPlugins: [plugin],
      blockedPluginIds: options.blockedPluginIds,
      invoker: options.invoker,
    });
    queued = decision.action === "queued";
    return decision;
  } finally {
    // 1. 若本次通过 plugin_stage_external_file 新建了暂存副本，但在后续入队/分发失败或未入队（!queued），
    //    务必清理该新建暂存副本，绝不遗留临时文件；
    if (staged.temporary && !queued && staged.path.trim()) {
      await cleanupFn(staged.path).catch(() => {});
    }
    // 2. 若原始请求自身也是临时文件：已产生新副本时立即清理原临时文件；未产生新副本且未入队时亦清理之。
    if (
      request.temporary &&
      request.uriOrPath.trim() &&
      (request.uriOrPath !== staged.path || (!queued && !staged.temporary))
    ) {
      await cleanupFn(request.uriOrPath).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------- 全局多插件选择与确认弹窗队列

export interface QueuedInstallExtensionPrompt {
  request: ExternalFileOpenRequest;
  matches: InstallExtensionPluginMatch[];
  deviceAddr: string;
  deviceCode?: string | null;
  deviceModel?: string | null;
}

export interface InstallExtensionPromptResult {
  confirmed: boolean;
  selectedPluginId?: string;
  decision?: PluginInstallDecision;
}

interface InternalPromptEntry {
  prompt: QueuedInstallExtensionPrompt;
  resolve: (result: InstallExtensionPromptResult) => void;
}

export interface InstallExtensionQueueSnapshot {
  current: QueuedInstallExtensionPrompt | null;
  pendingCount: number;
}

class InstallExtensionPromptQueue {
  private entries: InternalPromptEntry[] = [];
  private listeners = new Set<() => void>();
  private snapshot: InstallExtensionQueueSnapshot = { current: null, pendingCount: 0 };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): InstallExtensionQueueSnapshot => this.snapshot;

  private emit(): void {
    this.snapshot = {
      current: this.entries[0]?.prompt ?? null,
      pendingCount: this.entries.length,
    };
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[plugin/installExtensions] queue listener error:", err);
      }
    }
  }

  enqueue(prompt: QueuedInstallExtensionPrompt): Promise<InstallExtensionPromptResult> {
    return new Promise((resolve) => {
      this.entries.push({ prompt, resolve });
      this.emit();
    });
  }

  resolveCurrent(requestId: string, result: InstallExtensionPromptResult): void {
    const head = this.entries[0];
    if (!head || head.prompt.request.id !== requestId) return;
    this.entries.shift();
    head.resolve(result);
    this.emit();
  }

  cancelAll(): void {
    if (this.entries.length === 0) return;
    const drained = this.entries.splice(0, this.entries.length);
    for (const entry of drained) {
      if (entry.prompt.request.temporary) {
        void cleanupStagedExternalFile(entry.prompt.request.uriOrPath).catch(() => {});
      }
      entry.resolve({ confirmed: false });
    }
    this.emit();
  }
}

export const installExtensionQueue = new InstallExtensionPromptQueue();

/** 监听 Android/桌面外部自定义后缀文件打开事件 */
export async function subscribeExternalFileOpenEvents(
  handler: (req: ExternalFileOpenRequest) => void,
): Promise<() => void> {
  if (!hasTauri || !listen) return () => {};
  const unsubs: Array<() => void> = [];
  for (const eventName of EXTERNAL_FILE_OPEN_EVENTS) {
    const unsub = await listen(eventName, (ev) => {
      if (!ev.payload || typeof ev.payload !== "object") return;
      const p = ev.payload as Record<string, unknown>;
      const uriOrPath =
        typeof p.uri === "string" && p.uri.trim()
          ? p.uri.trim()
          : typeof p.path === "string" && p.path.trim()
            ? p.path.trim()
            : "";
      const fileName =
        typeof p.fileName === "string" && p.fileName.trim()
          ? p.fileName.trim()
          : uriOrPath.split(/[\\/]/).pop() || "";
      if (!uriOrPath || !fileName) return;
      const extension =
        typeof p.extension === "string" && p.extension.trim()
          ? normalizeExtension(p.extension)
          : extractFileExtension(fileName);
      handler({
        id: `extfile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        fileName,
        extension,
        uriOrPath,
        size: typeof p.size === "number" ? p.size : null,
        temporary: Boolean(p.temporary),
        source: "external_intent",
      });
    });
    unsubs.push(unsub);
  }
  return () => {
    for (const u of unsubs) u();
  };
}
