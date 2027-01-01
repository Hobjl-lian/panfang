import { pluginErrorText } from "./displayError";
/**
 * 盘坊创作者插件系统 — Phase 4 资源捆绑清单、插件激活（redeem）提示与手动回退弹窗
 *
 * 严格遵循盘坊视觉风格：简体中文、Phosphor 图标、--pf-* 主题变量、零毛玻璃。
 */

import { useId, useMemo, useState, useSyncExternalStore } from "react";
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
  deriveBundleSelection,
  bundleStatusLabel,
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
    if (prompt.selectedRecommendIds) return new Set(prompt.selectedRecommendIds);
    return new Set(prompt.plan.ordered.filter(node => !node.isRequired && node.recommended &&
      (prompt.choices?.get(node.key)?.state ?? "ready") === "ready").map(node => node.key));
  });

  // 实时计算硬依赖锁定集合：被任何必选项或已勾选项依赖的前置项不可取消勾选
  const { locked: lockedIds, ordered } = useMemo(
    () => deriveBundleSelection(prompt.plan, selectedRecommend),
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
      return next;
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
        return { label: "失败", cls: "bg-[var(--pf-danger-10)] text-[var(--pf-bundle-error)]" };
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
    phase4InstallOverlayStore.dismissVisibleBundle();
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
        className="min-w-0 w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-hidden max-h-[84vh] flex flex-col text-center pf-sheet-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 min-w-0 min-h-0 overflow-y-auto flex flex-col gap-4 [&>*]:shrink-0">
          <h3 id={titleId} className="text-center pf-fs-17 font-semibold text-balance line-clamp-2 [overflow-wrap:anywhere]">
            {prompt.paused ? "联装已暂停" : isFinished ? "配套资源安装结果" : `与「${prompt.resourceName}」一起安装`}
          </h3>
          {prompt.paused && <div role="alert" className="min-w-0 rounded-2xl bg-[var(--pf-warn-weak)] text-[var(--pf-warn-ink)] p-3 pf-fs-14 [overflow-wrap:anywhere]">
            <p>{prompt.afterRoot ? "主作品已装好，后续推荐项已暂停。" : "主作品尚未安装，后续项目已暂停。"}</p>
            <p>{prompt.executionError}</p>
          </div>}

          {!prompt.confirmed && prompt.queryError && <button type="button"
            className="min-w-0 pf-note text-center text-balance [overflow-wrap:anywhere]"
            onClick={() => phase4InstallOverlayStore.retryBundleQuery()}>
            {prompt.queryError} <span className="text-[var(--pf-primary)]">点此重试</span>
          </button>}
          {!prompt.plan.ok && (
            <div className="min-w-0 [overflow-wrap:anywhere] rounded-2xl bg-[var(--pf-danger-8)] px-3.5 py-3 flex items-start gap-2 pf-fs-12 text-[var(--pf-bundle-error)] leading-relaxed">
              <Prohibit weight="fill" className="size-4 shrink-0 mt-0.5" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{prompt.plan.error || "配套资源配置有误，请联系作者"}</span>
            </div>
          )}

          {prompt.healthIssues.length > 0 && (
            <div className="min-w-0 flex flex-col gap-1.5">
              {prompt.healthIssues.map((issue) => (
                <div
                  key={`${issue.id}-${issue.reason}`}
                  className={`min-w-0 [overflow-wrap:anywhere] rounded-2xl px-3 py-2 flex items-start gap-2 pf-fs-12 leading-relaxed ${
                    issue.severity === "blocking"
                      ? "bg-[var(--pf-danger-8)] text-[var(--pf-bundle-error)]"
                      : "bg-[var(--pf-warn-weak)] text-[var(--pf-warn-ink)]"
                  }`}
                >
                  <WarningCircle weight="fill" className="size-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{issue.reason}</span>
                </div>
              ))}
            </div>
          )}

          {[true, false].map(required => {
            const nodes = ordered.filter(n => (!isFinished || prompt.executionItems.some(item => item.key === n.key)) &&
              lockedIds.has(n.key) === required &&
              (required || n.recommended || prompt.confirmed));
            return nodes.length > 0 && <section key={String(required)} className="flex flex-col gap-2">
              <h4 className="pf-fs-14 font-semibold">{required ? "必装项" : "推荐项"}</h4>
              {nodes.map(node => {
                const exec = prompt.executionItems.find(e => e.key === node.key);
                const badge = statusBadge(exec?.status);
                const status = required && prompt.check ? prompt.check(node) :
                  prompt.choices?.get(node.key) ?? { state: "ready" as const };
                const checked = required || selectedRecommend.has(node.key);
                const toggle = !required && !prompt.confirmed && status.state === "ready";
                return <div key={node.key} className="rounded-2xl bg-[var(--pf-bg-4)] px-3 flex items-center gap-2">
                  <button type="button" aria-pressed={checked} disabled={!toggle}
                    onClick={() => toggleRecommend(node.key)}
                    className="min-w-0 flex-1 text-center text-balance flex items-center gap-2 py-3">
                    {exec?.status === "failed" ? <XCircle className="size-5 shrink-0 text-[var(--pf-danger)]" /> :
                      required ? <LockSimple className="size-4 shrink-0 text-[var(--pf-primary)]" /> :
                      <CheckCircle weight={checked ? "fill" : "regular"}
                        className={`size-5 shrink-0 ${checked ? "text-[var(--pf-primary)]" : "text-[var(--pf-muted)]"}`} />}
                    <span className="min-w-0 flex flex-col gap-1 [overflow-wrap:anywhere]">
                      <span className="line-clamp-2 pf-fs-14 font-medium">{node.name}</span>
                      <span className="pf-fs-12 text-[var(--pf-muted)]">{node.type === "plugin" ? "手机插件" : "手表资源"}　
                        <span className={badge?.cls ?? "text-[var(--pf-primary)]"}>{badge?.label ?? bundleStatusLabel(node, status)}</span>
                      </span>
                      {!badge && node.installAfterRoot && status.state === "ready" && <span className="pf-note">主作品装好后安装</span>}
                      {!badge && status.reason && <span className="pf-note">{status.reason}</span>}
                    </span>
                  </button>
                  {prompt.view && !prompt.confirmed && <button type="button" className="shrink-0 py-3 pf-fs-13 text-[var(--pf-primary)]"
                    aria-label={`查看${node.name}详情`} onClick={() => { handleDismiss(); prompt.view?.(node); }}>查看详情</button>}
                </div>;
              })}
            </section>;
          })}
          {isFinished && !prompt.paused && (prompt.executionError || prompt.executionItems.some(item => item.status === "failed")) && <div role="alert" className="rounded-2xl bg-[var(--pf-danger-8)] p-4 pf-fs-14 leading-relaxed [overflow-wrap:anywhere]">
            {prompt.executionItems.filter(item => item.status === "failed").map(item =>
              <p key={item.key || item.id} className="text-[var(--pf-bundle-error)]">「{item.name}」{pluginErrorText(item.error, "安装失败，请稍后重试")}</p>)}
            <p>已装好　{prompt.executionItems.filter(item => item.status === "succeeded").map(item => item.name).join("、") || "暂无"}</p>
            <p className="pf-note mt-2">{prompt.executionError ? pluginErrorText(prompt.executionError, "请补装未完成的组件后，再回到作品详情继续安装。") : "可选组件可以稍后补装。你可以继续安装作品。"}</p>
          </div>}

        </div>
        <div className="shrink-0 px-5 pb-5 pt-1">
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
                  phase4InstallOverlayStore.resolveBundledConfirm(true, Array.from(selectedRecommend));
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
        className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col text-center pf-sheet-in"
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
        className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col text-center pf-sheet-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 flex flex-col gap-4">
          <div className="text-center [overflow-wrap:anywhere]">
            <h3 id={titleId} className="pf-fs-17 font-semibold text-balance">激活「{prompt.resourceName}」</h3>
            <p className="mt-2 pf-note">请前往「{prompt.pluginName}」完成激活</p>
          </div>
          {prompt.message && prompt.message !== `请先打开插件「${prompt.pluginName}」完成激活或授权` && (
            <p className="pf-note text-center [overflow-wrap:anywhere]">{pluginErrorText(prompt.message, "请打开配套插件完成激活或授权")}</p>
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
