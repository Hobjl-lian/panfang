/**
 * 盘坊创作者插件系统 — Phase 4 资源捆绑清单、插件激活（redeem）提示与手动回退弹窗
 *
 * 严格遵循盘坊视觉风格：简体中文、Phosphor 图标、--pf-* 主题变量、零毛玻璃。
 */

import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import {
  CheckCircle,
  CircleNotch,
  LockSimple,
  Prohibit,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { PfButton, PfButtonGroup } from "../components/Button";
import { SheetLayer, SheetPresence } from "../components/ModalSheet";
import {
  computeLockedDependencyIds,
  expandSelectedWithHardDependencies,
  type BundledExecutionItemState,
} from "./bundledResources";
import {
  phase4InstallOverlayStore,
  type BundledConfirmPrompt,
  type PluginFailedFallbackPrompt,
  type PluginRedeemPrompt,
} from "./phase4OverlayStore";
export {
  phase4InstallOverlayStore,
  type BundledConfirmPrompt,
  type PluginFailedFallbackPrompt,
  type PluginRedeemPrompt,
};

// ---------------------------------------------------------------- UI 子组件

function BundledConfirmCard({ prompt }: { prompt: BundledConfirmPrompt }) {
  const titleId = useId();
  const [selectedRecommend, setSelectedRecommend] = useState<Set<string>>(() => {
    const set = new Set<string>();
    for (const node of prompt.plan.ordered) {
      if (!node.isRequired) set.add(node.id);
    }
    return set;
  });

  useEffect(() => {
    const set = new Set<string>();
    for (const node of prompt.plan.ordered) {
      if (!node.isRequired) set.add(node.id);
    }
    setSelectedRecommend(set);
  }, [prompt.id, prompt.plan]);

  // 实时计算硬依赖锁定集合：被任何必选项或已勾选项依赖的前置项不可取消勾选
  const lockedIds = useMemo(
    () => computeLockedDependencyIds(prompt.plan, selectedRecommend),
    [prompt.plan, selectedRecommend],
  );

  const blockingIssues = prompt.healthIssues.filter((i) => i.severity === "blocking");
  const isFinished = prompt.confirmed && !prompt.executing;
  const canProceed =
    prompt.plan.ok && blockingIssues.length === 0 && !prompt.executing && !prompt.confirmed;

  const toggleRecommend = (id: string) => {
    if (prompt.executing || prompt.confirmed || lockedIds.has(id)) return;
    setSelectedRecommend((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        return next;
      }
      next.add(id);
      return expandSelectedWithHardDependencies(prompt.plan, next);
    });
  };

  const statusBadge = (status?: BundledExecutionItemState["status"]) => {
    switch (status) {
      case "pending":
        return { label: "等待中", cls: "bg-[var(--pf-bg-6)] text-[var(--pf-muted)]" };
      case "installing":
        return { label: "安装中", cls: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" };
      case "succeeded":
        return { label: "已完成", cls: "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]" };
      case "failed":
        return { label: "失败", cls: "bg-[var(--pf-danger-10)] text-[var(--pf-danger)]" };
      case "rolled_back":
        return { label: "已撤销", cls: "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]" };
      case "retained":
        return { label: "需手动核对", cls: "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]" };
      case "skipped":
        return { label: "已跳过", cls: "bg-[var(--pf-bg-6)] text-[var(--pf-muted)]" };
      default:
        return null;
    }
  };

  const handleDismiss = () => {
    if (prompt.executing) return;
    if (prompt.confirmed) {
      phase4InstallOverlayStore.closeBundledSheet();
    } else {
      phase4InstallOverlayStore.resolveBundledConfirm(false);
    }
  };

  return (
    <SheetLayer
      className="fixed inset-0 z-[107] bg-[var(--pf-mask)] flex items-end justify-center px-4 safe-bottom pf-sheet-layer"
      onClick={handleDismiss}
      onEscape={handleDismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 flex flex-col gap-4">
          <h3 id={titleId} className="text-center pf-fs-17 font-semibold text-balance [overflow-wrap:anywhere]">
            {isFinished ? "配套资源安装结果" : `与「${prompt.resourceName}」一起安装`}
          </h3>

          {!prompt.plan.ok && (
            <div className="rounded-2xl bg-[var(--pf-danger-8)] px-3.5 py-3 flex items-start gap-2 pf-fs-12 text-[var(--pf-danger)] leading-relaxed">
              <Prohibit weight="fill" className="size-4 shrink-0 mt-0.5" />
              <span>配套资源配置有误，请联系作者</span>
            </div>
          )}

          {prompt.healthIssues.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {prompt.healthIssues.map((issue) => (
                <div
                  key={`${issue.id}-${issue.reason}`}
                  className={`rounded-2xl px-3 py-2 flex items-start gap-2 pf-fs-12 leading-relaxed ${
                    issue.severity === "blocking"
                      ? "bg-[var(--pf-danger-8)] text-[var(--pf-danger)]"
                      : "bg-[var(--pf-warn-weak)] text-[var(--pf-warn-ink)]"
                  }`}
                >
                  <WarningCircle weight="fill" className="size-4 shrink-0 mt-0.5" />
                  <span>{issue.reason}</span>
                </div>
              ))}
            </div>
          )}

          {prompt.plan.ordered.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-col gap-1.5">
                {prompt.plan.ordered.map((node) => {
                  const exec = prompt.executionItems.find((e) => e.id === node.id);
                  const badge = statusBadge(exec?.status);
                  const isLocked = lockedIds.has(node.id);
                  const checked = isLocked || selectedRecommend.has(node.id);
                  const canToggle = !isLocked && !prompt.executing && !prompt.confirmed;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      aria-pressed={checked}
                      disabled={!canToggle}
                      onClick={() => toggleRecommend(node.id)}
                      className={`w-full text-left rounded-2xl px-3 py-2.5 border flex items-center justify-between gap-2 transition-colors ${
                        checked
                          ? "bg-[var(--pf-bg-4)] border-[var(--pf-bd-10)]"
                          : "bg-[var(--pf-bg-4)] border-transparent opacity-65"
                      } ${canToggle ? "cursor-pointer" : "cursor-default"}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="pf-fs-14 font-medium text-[var(--pf-ink)] [overflow-wrap:anywhere]">
                            {node.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md pf-fs-11 font-medium ${
                              node.isRequired
                                ? "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
                                : isLocked
                                  ? "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]"
                                  : "bg-[var(--pf-bg-6)] text-[var(--pf-muted)]"
                            }`}
                          >
                            {isLocked ? "必选" : "可选"}
                          </span>
                          {badge && (
                            <span
                              className={`px-1.5 py-0.5 rounded-md pf-fs-11 font-medium ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          )}
                        </div>
                      </div>
                      {exec?.status === "installing" ? (
                        <CircleNotch className="size-5 shrink-0 animate-spin text-[var(--pf-primary)]" />
                      ) : exec?.status === "failed" ? (
                        <XCircle weight="fill" className="size-5 shrink-0 text-[var(--pf-danger)]" />
                      ) : isLocked && !node.isRequired && !prompt.confirmed ? (
                        <LockSimple
                          weight="fill"
                          className="size-4 shrink-0 text-[var(--pf-amber)]"
                        />
                      ) : (
                        <CheckCircle
                          weight={checked ? "fill" : "regular"}
                          className={`size-5 shrink-0 ${
                            exec?.status === "succeeded"
                              ? "text-[var(--pf-ok)]"
                              : checked
                                ? "text-[var(--pf-primary)]"
                                : "text-[var(--pf-i-35)]"
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {isFinished && (prompt.executionError || prompt.executionItems.some(item => item.status === "failed")) && <div role="alert" className="rounded-2xl bg-[var(--pf-danger-8)] p-4 pf-fs-14 leading-relaxed [overflow-wrap:anywhere]">
            {prompt.executionItems.filter(item => item.status === "failed").map(item =>
              <p key={item.id} className="text-[var(--pf-danger)]">「{item.name}」安装失败</p>)}
            <p>已装好　{prompt.executionItems.filter(item => item.status === "succeeded" || item.status === "retained").map(item => item.name).join("、") || "暂无"}</p>
            <p className="pf-note mt-2">{prompt.executionError ? "请检查设备连接，补装未完成的组件后，再回到作品详情继续安装。" : "可选组件可以稍后补装。你可以继续安装作品。"}</p>
          </div>}

          {isFinished ? (
            <PfButtonGroup columns={1}>
              <PfButton
                variant="primary"
                onClick={() => {
                  phase4InstallOverlayStore.closeBundledSheet(!prompt.executionError);
                }}
              >
                {prompt.executionError ? "关闭" : "继续安装"}
              </PfButton>
            </PfButtonGroup>
          ) : (
            <PfButtonGroup columns={2}>
              <PfButton
                variant="secondary"
                disabled={prompt.executing}
                onClick={() => phase4InstallOverlayStore.resolveBundledConfirm(false)}
              >
                取消
              </PfButton>
              <PfButton
                variant="primary"
                disabled={!canProceed}
                onClick={() => {
                  const finalSelected = expandSelectedWithHardDependencies(
                    prompt.plan,
                    selectedRecommend,
                  );
                  phase4InstallOverlayStore.resolveBundledConfirm(true, Array.from(finalSelected));
                }}
              >
                {prompt.executing ? (
                  <>
                    <CircleNotch className="size-4 animate-spin" />
                    正在安装…
                  </>
                ) : (
                  "安装"
                )}
              </PfButton>
            </PfButtonGroup>
          )}
        </div>
      </div>
    </SheetLayer>
  );
}

function ManualFallbackCard({ prompt }: { prompt: PluginFailedFallbackPrompt }) {
  const titleId = useId();

  return (
    <SheetLayer
      className="fixed inset-0 z-[107] bg-[var(--pf-mask)] flex items-end justify-center px-4 safe-bottom pf-sheet-layer"
      onClick={() => phase4InstallOverlayStore.resolveManualFallback(false)}
      onEscape={() => phase4InstallOverlayStore.resolveManualFallback(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 flex flex-col gap-4">
          <div className="text-center [overflow-wrap:anywhere]">
            <h3 id={titleId} className="pf-fs-17 font-semibold text-balance">改用盘坊安装？</h3>
            <p className="mt-2 pf-note">「{prompt.pluginName}」未能安装「{prompt.resourceName}」</p>
          </div>

          <PfButtonGroup columns={2}>
            <PfButton
              variant="secondary"
              onClick={() => phase4InstallOverlayStore.resolveManualFallback(false)}
            >
              取消
            </PfButton>
            <PfButton
              variant="primary"
              onClick={() => phase4InstallOverlayStore.resolveManualFallback(true)}
            >
              继续安装
            </PfButton>
          </PfButtonGroup>
        </div>
      </div>
    </SheetLayer>
  );
}

function RedeemPromptCard({
  prompt,
  onOpenPluginRun,
}: {
  prompt: PluginRedeemPrompt;
  onOpenPluginRun?: (pluginId: string) => void;
}) {
  const titleId = useId();
  const handleClose = () => phase4InstallOverlayStore.closeRedeem();

  return (
    <SheetLayer
      className="fixed inset-0 z-[107] bg-[var(--pf-mask)] flex items-end justify-center px-4 safe-bottom pf-sheet-layer"
      onClick={handleClose}
      onEscape={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 flex flex-col gap-4">
          <div className="text-center [overflow-wrap:anywhere]">
            <h3 id={titleId} className="pf-fs-17 font-semibold text-balance">激活「{prompt.resourceName}」</h3>
            <p className="mt-2 pf-note">请前往「{prompt.pluginName}」完成激活</p>
          </div>
          {prompt.message && prompt.message !== `请先打开插件「${prompt.pluginName}」完成激活或授权` && (
            <p className="pf-note text-center [overflow-wrap:anywhere]">{prompt.message}</p>
          )}

          <PfButtonGroup columns={prompt.pluginId && onOpenPluginRun ? 2 : 1}>
            <PfButton variant="secondary" onClick={handleClose}>
              我知道了
            </PfButton>
            {prompt.pluginId && onOpenPluginRun && (
              <PfButton
                variant="primary"
                onClick={() => {
                  const pid = prompt.pluginId!;
                  handleClose();
                  onOpenPluginRun(pid);
                }}
              >
                打开插件
              </PfButton>
            )}
          </PfButtonGroup>
        </div>
      </div>
    </SheetLayer>
  );
}

export function PluginInstallOverlays({
  onOpenPluginRun,
}: {
  onOpenPluginRun?: (pluginId: string) => void;
}) {
  const overlay = useSyncExternalStore(
    phase4InstallOverlayStore.subscribe,
    phase4InstallOverlayStore.getSnapshot,
    phase4InstallOverlayStore.getSnapshot,
  );
  return (
    <>
      {!overlay.bundled?.executing && <SheetPresence>
        {overlay.bundled && (
          <BundledConfirmCard key={overlay.bundled.id} prompt={overlay.bundled} />
        )}
      </SheetPresence>}
      <SheetPresence>
        {overlay.manualFallback && (
          <ManualFallbackCard
            key={overlay.manualFallback.id}
            prompt={overlay.manualFallback}
          />
        )}
      </SheetPresence>
      <SheetPresence>
        {overlay.redeem && (
          <RedeemPromptCard
            key={overlay.redeem.id}
            prompt={overlay.redeem}
            onOpenPluginRun={onOpenPluginRun}
          />
        )}
      </SheetPresence>
    </>
  );
}
