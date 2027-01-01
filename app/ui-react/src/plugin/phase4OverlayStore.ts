/**
 * 盘坊创作者插件系统 — Phase 4 全局安装浮层状态仓库（纯 TypeScript，零 React 依赖，便于单测）
 *
 * 托管三类交互浮层：
 * 1. `redeem`：插件授权/激活提示；
 * 2. `bundled`：捆绑依赖确认与实时进度（确认后保留弹层并实时刷新每项 pending → installing → succeeded/failed）；
 * 3. `manualFallback`：当 `ext.pluginInstall` 返回 `failed` 且 `fallbackMode` 允许回退时的「改用盘坊标准安装」手动回退弹窗。
 */

import type {
  BundledExecutionItemState,
  BundledNodeHealthIssue,
  BundledPlanResult, BundleStatus, BundledDagNode, BundleCheck,
} from "./bundledResources";

export interface PluginRedeemPrompt {
  id: string;
  resourceName: string;
  pluginId: string | null;
  pluginName: string;
  message: string;
}

export interface PluginFailedFallbackPrompt {
  id: string;
  resourceName: string;
  pluginName: string;
  message: string;
  canFallback: boolean;
}

export interface BundledConfirmPrompt {
  id: string;
  resourceName: string;
  plan: BundledPlanResult;
  healthIssues: BundledNodeHealthIssue[];
  choices?: ReadonlyMap<string, BundleStatus>;
  check?: BundleCheck;
  view?: (node: BundledDagNode) => void;
  queryError?: string;
  /** 实时执行状态（确认前为空数组；确认后保持弹层并持续更新各项进度） */
  executionItems: BundledExecutionItemState[];
  executing: boolean;
  confirmed: boolean;
  selectedRecommendIds?: string[];
  executionError: string | null;
  paused?: boolean;
  afterRoot?: boolean;
}

type BundleDecision = { confirmed: boolean; selectedRecommendIds: string[]; retry?: boolean };
interface InternalBundledEntry {
  prompt: BundledConfirmPrompt;
  resolved: boolean;
  resolvePartial?: (proceed: boolean) => void;
  resolve: (result: BundleDecision) => void;
}

interface InternalManualFallbackEntry {
  prompt: PluginFailedFallbackPrompt;
  resolve: (useStandardInstall: boolean) => void;
}

export interface Phase4InstallOverlaySnapshot {
  redeem: PluginRedeemPrompt | null;
  bundled: BundledConfirmPrompt | null;
  manualFallback: PluginFailedFallbackPrompt | null;
}

export class Phase4InstallOverlayStore {
  private redeemPrompt: PluginRedeemPrompt | null = null;
  private bundledEntry: InternalBundledEntry | null = null;
  private manualFallbackEntry: InternalManualFallbackEntry | null = null;
  private listeners = new Set<() => void>();
  private snapshot: Phase4InstallOverlaySnapshot = {
    redeem: null,
    bundled: null,
    manualFallback: null,
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): Phase4InstallOverlaySnapshot => this.snapshot;

  private emit(): void {
    this.snapshot = {
      redeem: this.redeemPrompt,
      bundled: this.bundledEntry?.prompt ?? null,
      manualFallback: this.manualFallbackEntry?.prompt ?? null,
    };
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[plugin/phase4OverlayStore] listener error:", err);
      }
    }
  }

  // ---- redeem

  showRedeem(prompt: Omit<PluginRedeemPrompt, "id">): void {
    this.redeemPrompt = {
      ...prompt,
      id: `redeem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    this.emit();
  }

  closeRedeem(): void {
    if (!this.redeemPrompt) return;
    this.redeemPrompt = null;
    this.emit();
  }

  // ---- manualFallback (failed + fallbackMode="fallback"/"download")

  requestManualFallback(prompt: Omit<PluginFailedFallbackPrompt, "id">): Promise<boolean> {
    if (this.manualFallbackEntry) {
      this.manualFallbackEntry.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      this.manualFallbackEntry = {
        prompt: {
          ...prompt,
          id: `fallback-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        },
        resolve,
      };
      this.emit();
    });
  }

  resolveManualFallback(useStandardInstall: boolean): void {
    const entry = this.manualFallbackEntry;
    if (!entry) return;
    this.manualFallbackEntry = null;
    this.emit();
    entry.resolve(Boolean(useStandardInstall));
  }

  // ---- bundledResources

  requestBundledConfirm(args: {
    resourceName: string;
    plan: BundledPlanResult;
    healthIssues: BundledNodeHealthIssue[];
    choices?: ReadonlyMap<string, BundleStatus>;
    check?: BundleCheck;
    view?: (node: BundledDagNode) => void;
    queryError?: string;
  }): Promise<BundleDecision> {
    this.bundledEntry?.resolvePartial?.(false);
    if (this.bundledEntry && !this.bundledEntry.resolved) {
      this.bundledEntry.resolved = true;
      this.bundledEntry.resolve({ confirmed: false, selectedRecommendIds: [] });
    }
    return new Promise((resolve) => {
      this.bundledEntry = {
        prompt: {
          id: `bundled-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          resourceName: args.resourceName,
          queryError: args.queryError,
          plan: args.plan,
          healthIssues: args.healthIssues, choices: args.choices, check: args.check, view: args.view,
          executionItems: [],
          executing: false,
          confirmed: false,
          executionError: null,
        },
        resolved: false,
        resolve,
      };
      this.emit();
    });
  }

  updateBundledProgress(
    items: BundledExecutionItemState[],
    executing: boolean,
    executionError: string | null = null,
    paused = false,
  ): void {
    if (!this.bundledEntry) return;
    this.bundledEntry = {
      ...this.bundledEntry,
      prompt: {
        ...this.bundledEntry.prompt,
        executionItems: items.map((item) => ({ ...item })),
        executing,
        executionError,
        paused,
      },
    };
    this.emit();
  }

  /** 主作品已成功，沿用原选择显示后置项进度，无需用户再次确认。 */
  startBundledFollowUp(resourceName: string, plan: BundledPlanResult, selectedRecommendIds: string[]): void {
    this.closeBundledSheet();
    this.bundledEntry = {
      prompt: {
        id: `follow-up-${Date.now()}`, resourceName, plan, selectedRecommendIds, afterRoot: true,
        healthIssues: [], executionItems: [], executing: true, confirmed: true, executionError: null,
      },
      resolved: true, resolve: () => {},
    };
    this.emit();
  }

  retryBundleQuery(): void {
    const entry = this.bundledEntry;
    if (!entry?.prompt.queryError || entry.resolved) return;
    this.bundledEntry = null;
    this.emit();
    entry.resolve({ confirmed: false, selectedRecommendIds: [], retry: true });
  }

  /** 取消时关闭，确认后保留条目以跟踪每一项的结果。 */
  resolveBundledConfirm(confirmed: boolean, selectedRecommendIds: string[] = []): void {
    const entry = this.bundledEntry;
    if (!entry) return;

    if (!confirmed) {
      entry.resolvePartial?.(false);
      this.bundledEntry = null;
      this.emit();
      if (!entry.resolved) {
        entry.resolved = true;
        entry.resolve({ confirmed: false, selectedRecommendIds: [] });
      }
      return;
    }

    if (entry.resolved) return;
    entry.resolved = true;

    const initialItems: BundledExecutionItemState[] = entry.prompt.plan.ordered.map((node) => ({
      key: node.key, id: node.id,
      name: node.name,
      mode: node.mode,
      status: "pending",
    }));

    this.bundledEntry = {
      ...entry,
      prompt: {
        ...entry.prompt,
        confirmed: true, selectedRecommendIds,
        executing: true,
        executionError: null,
        executionItems:
          entry.prompt.executionItems.length > 0 ? entry.prompt.executionItems : initialItems,
      },
    };
    this.emit();
    entry.resolve({ confirmed: true, selectedRecommendIds });
  }

  waitForPartialDecision(): Promise<boolean> {
    const entry = this.bundledEntry;
    if (!entry?.resolved || entry.prompt.executing || entry.prompt.executionError || entry.resolvePartial) {
      return Promise.resolve(false);
    }
    return new Promise(resolve => { entry.resolvePartial = resolve; });
  }

  closeBundledSheet(proceed = false): void {
    const entry = this.bundledEntry;
    if (!entry) return;
    entry.resolvePartial?.(proceed);
    this.bundledEntry = null;
    this.emit();
    if (!entry.resolved) {
      entry.resolved = true;
      entry.resolve({ confirmed: false, selectedRecommendIds: [] });
    }
  }

  dismissVisibleBundle(): boolean {
    if (!this.bundledEntry || this.bundledEntry.prompt.executing) return false;
    this.closeBundledSheet();
    return true;
  }

  /** 清理全部未决浮层（卸载/重置兜底） */
  resetAll(): void {
    this.bundledEntry?.resolvePartial?.(false);
    if (this.bundledEntry && !this.bundledEntry.resolved) {
      this.bundledEntry.resolved = true;
      this.bundledEntry.resolve({ confirmed: false, selectedRecommendIds: [] });
    }
    if (this.manualFallbackEntry) {
      this.manualFallbackEntry.resolve(false);
    }
    this.redeemPrompt = null;
    this.bundledEntry = null;
    this.manualFallbackEntry = null;
    this.emit();
  }
}

export const phase4InstallOverlayStore = new Phase4InstallOverlayStore();
