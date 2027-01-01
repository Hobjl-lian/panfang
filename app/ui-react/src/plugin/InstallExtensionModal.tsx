/**
 * 盘坊创作者插件系统 — Phase 4 `install_extensions` 自定义后缀多插件选择器与安全确认弹窗
 *
 * 严格遵循方案 §3.6 & §4.5：
 * - 外部自定义后缀文件绝不静默自动安装；
 * - 明确展示文件名、大小、来源提醒与候选插件；
 * - 匹配多个已启用插件时提供单选列表由用户挑选；
 * - 用户确认后触发 Rust 暂存与插件处理；用户取消时立即清理临时暂存文件；
 * - 盘坊视觉风格：简体中文、Phosphor 图标、--pf-* 主题变量、严禁使用毛玻璃。
 */

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import {
  CheckCircle,
  CircleNotch,
} from "@phosphor-icons/react";
import { PfButton, PfButtonGroup } from "../components/Button";
import { SheetLayer, SheetPresence } from "../components/ModalSheet";
import { formatBytes } from "../tauri";
import {
  cleanupStagedExternalFile,
  confirmAndDispatchExternalFile,
  installExtensionQueue,
  type QueuedInstallExtensionPrompt,
} from "./installExtensions";

function InstallExtensionPromptCard({
  prompt,
  onToast,
}: {
  prompt: QueuedInstallExtensionPrompt;
  onToast?: (msg: string, tone?: "info" | "success" | "error") => void;
}) {
  const titleId = useId();
  const [selectedPluginId, setSelectedPluginId] = useState<string>(
    prompt.matches[0]?.plugin.pluginId ?? "",
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelectedPluginId(prompt.matches[0]?.plugin.pluginId ?? "");
    setBusy(false);
  }, [prompt.request.id, prompt.matches]);

  const selectedMatch =
    prompt.matches.find((m) => m.plugin.pluginId === selectedPluginId) ?? prompt.matches[0] ?? null;

  const handleCancel = async () => {
    if (busy) return;
    setBusy(true);
    if (prompt.request.temporary) {
      await cleanupStagedExternalFile(prompt.request.uriOrPath).catch(() => {});
    }
    installExtensionQueue.resolveCurrent(prompt.request.id, { confirmed: false });
  };

  const handleConfirm = async () => {
    if (busy || !selectedMatch) return;
    setBusy(true);
    try {
      const decision = await confirmAndDispatchExternalFile({
        request: prompt.request,
        plugin: selectedMatch.plugin,
        deviceAddr: prompt.deviceAddr,
        deviceCode: prompt.deviceCode,
        deviceModel: prompt.deviceModel,
      });
      onToast?.(
        decision.message,
        decision.action === "queued"
          ? "success"
          : decision.action === "failed" || decision.action === "blocked"
            ? "error"
            : "info",
      );
      installExtensionQueue.resolveCurrent(prompt.request.id, {
        confirmed: true,
        selectedPluginId: selectedMatch.plugin.pluginId,
        decision,
      });
    } catch {
      onToast?.("无法打开文件，请检查文件后重试", "error");
      if (prompt.request.temporary) {
        await cleanupStagedExternalFile(prompt.request.uriOrPath).catch(() => {});
      }
      installExtensionQueue.resolveCurrent(prompt.request.id, { confirmed: false });
    } finally {
      setBusy(false);
    }
  };

  const isMulti = prompt.matches.length > 1;

  return (
    <SheetLayer
      className="fixed inset-0 z-[108] bg-[var(--pf-mask)] flex items-end justify-center px-4 safe-bottom pf-sheet-layer"
      onClick={() => void handleCancel()}
      onEscape={() => void handleCancel()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col text-center pf-sheet-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 flex flex-col gap-4">
          <div className="text-center [overflow-wrap:anywhere]">
            <h3 id={titleId} className="pf-fs-17 font-semibold text-balance">
              {isMulti ? "选择打开方式" : `用「${selectedMatch?.plugin.name}」打开？`}
            </h3>
            <p className="mt-2 pf-note">{prompt.request.fileName}
              {!!prompt.request.size && `（${formatBytes(prompt.request.size)}）`}
            </p>
          </div>
          {isMulti && (
            <div role="radiogroup" aria-label="选择插件" className="divide-y divide-[var(--pf-bd-5)]">
              {prompt.matches.map(({ plugin }) => {
                const active = selectedMatch?.plugin.pluginId === plugin.pluginId;
                return (
                  <button key={plugin.pluginId} type="button" role="radio" aria-checked={active}
                    disabled={busy} onClick={() => setSelectedPluginId(plugin.pluginId)}
                    className="flex gap-3 items-center justify-between w-full min-h-12 py-2 text-center text-balance">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="block pf-fs-15 font-medium">{plugin.name}</span>
                      {plugin.manifest.author && <span className="block pf-meta">{plugin.manifest.author}</span>}
                    </span>
                    <CheckCircle weight={active ? "fill" : "regular"}
                      className={`size-5 shrink-0 ${active ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"}`} />
                  </button>
                );
              })}
            </div>
          )}
          <p className="pf-note text-center">仅打开来源可信的文件</p>

          {/* 操作按钮 */}
          <PfButtonGroup columns={2}>
            <PfButton
              variant="secondary"
              disabled={busy}
              onClick={() => void handleCancel()}
            >
              取消
            </PfButton>
            <PfButton
              variant="primary"
              disabled={busy || !selectedMatch}
              onClick={() => void handleConfirm()}
            >
              {busy ? (
                <>
                  <CircleNotch className="size-4 animate-spin" />
                  处理中…
                </>
              ) : (
                "打开"
              )}
            </PfButton>
          </PfButtonGroup>
        </div>
      </div>
    </SheetLayer>
  );
}

/** 全局挂载的自定义后缀接管选择与确认弹窗 */
export function InstallExtensionModal({
  onToast,
}: {
  onToast?: (msg: string, tone?: "info" | "success" | "error") => void;
}) {
  const { current } = useSyncExternalStore(
    installExtensionQueue.subscribe,
    installExtensionQueue.getSnapshot,
    installExtensionQueue.getSnapshot,
  );

  return (
    <SheetPresence>
      {current && (
        <InstallExtensionPromptCard
          key={current.request.id}
          prompt={current}
          onToast={onToast}
        />
      )}
    </SheetPresence>
  );
}
