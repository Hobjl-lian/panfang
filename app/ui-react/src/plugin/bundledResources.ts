import { bundleKey, normalizeBundledSpecRaw } from "./bundleSpec.ts";
import { bundleInstallPause } from "../app/installIssues.ts";
import { meetsVersion } from "../app/resourceRequirements.ts";
import type {
  BundledResourceMode,
  BundledResourceSpec,
  InstalledPluginInfo,
} from "./types";

export type BundledItemStatus =
  | "pending"
  | "installing"
  | "succeeded"
  | "failed"
  | "skipped"
  | "rolled_back"
  | "retained";

export interface BundledDagNode extends BundledResourceSpec {
  key: string;
  name: string;
  kind: string;
  dependencies: string[];
  isRequired: boolean;
  recommended: boolean;
  installAfterRoot: boolean;
}

interface BundleEdge {
  from: string;
  to: string;
  unavailableReason?: string;
  mode: BundledResourceMode;
  minVersion?: string | null;
  versionCode?: number | null;
}

export type BundleStatus = { state: "ready" | "installed" | "unavailable" | "purchase_required"; reason?: string };
export type BundleCheck = (node: BundledDagNode) => BundleStatus;

export interface BundledPlanResult {
  ok: boolean;
  rootId: string;
  rootKey: string;
  edges: BundleEdge[];
  /** 拓扑排序后的依赖列表（不包含 rootId 本身；被依赖项在前，依赖项在后） */
  ordered: BundledDagNode[];
  /** 按 ID 去重统计 */
  dedupedCount: number;
  /** 检测到环时的精确环路（如 ["A", "B", "A"]） */
  cyclePath: string[] | null;
  error: string | null;
}

export interface BundledNodeHealthIssue {
  id: string;
  name: string;
  mode: BundledResourceMode;
  severity: "blocking" | "warning";
  reason: string;
}

export interface BundledExecutionItemState {
  key?: string;
  id: string;
  name: string;
  mode: BundledResourceMode;
  status: BundledItemStatus;
  detail?: string;
  error?: string;
}

export interface BundledExecutionResult {
  ok: boolean;
  paused?: boolean;
  /** 仅由本次主作品的成功回执触发，保留前置项的真实执行结果。 */
  resumeAfterRoot?: () => Promise<BundledExecutionResult>;
  abortedBeforeRoot: boolean;
  items: BundledExecutionItemState[];
  rolledBackIds: string[];
  error: string | null;
}

export type BundledDependencyLookup = (
  resourceId: string, spec: BundledResourceSpec,
) => readonly BundledResourceSpec[] | undefined;

export function buildBundledResourcesPlan(
  rootId: string, bundled: readonly BundledResourceSpec[],
  lookupNested?: BundledDependencyLookup, collection: "market" | "products" = "market",
): BundledPlanResult {
  const rootKey = bundleKey({ id: rootId, collection });
  const nodes = new Map<string, BundledDagNode>();
  const edges: BundleEdge[] = [];
  const result: BundledPlanResult = { ok: true, rootId, rootKey, edges, ordered: [], dedupedCount: 0, cyclePath: null, error: null };
  function fail(error: string): BundledPlanResult {
    return { ...result, ok: false, ordered: [], error };
  }
  const queue = [{ from: rootKey, specs: bundled, depth: 1 }];
  for (const { from, specs, depth } of queue) {
    for (const spec of specs) {
      if (!spec.id?.trim()) continue;
      if (spec.invalidMode || !["recommend", "required"].includes(spec.mode)) return fail("捆绑资源的安装方式无效，请联系作者");
      const key = bundleKey(spec);
      if (edges.length >= 256) return fail("捆绑依赖关系超过 256 条");
      edges.push({ from, to: key, mode: spec.mode, minVersion: spec.minVersion, versionCode: spec.versionCode,
        unavailableReason: spec.available === false ? spec.unavailableReason || "暂不可用" : undefined });
      if (key === rootKey) continue;
      let node = nodes.get(key);
      if (!node) {
        if (nodes.size >= 64) return fail("捆绑资源超过 64 项");
        if (depth > 8) return fail("捆绑资源嵌套超过 8 层");
        const plugin = spec.type === "plugin" || spec.kind === "plugin";
        node = { ...spec, key, id: spec.id.trim(), name: spec.name?.trim() || spec.id,
          type: plugin ? "plugin" : "resource", collection: plugin ? "plugins" : spec.collection ?? (spec.paid ? "products" : "market"),
          pluginId: spec.pluginId || (plugin ? spec.id : null), kind: spec.kind || (plugin ? "plugin" : "other"),
          available: undefined, unavailableReason: undefined, dependencies: [], installAfterRoot: false,
          isRequired: false, recommended: false, minVersion: null, versionCode: null };
        nodes.set(key, node);
        const extra = lookupNested?.(node.id, node);
        if (extra?.length) queue.push({ from: key, specs: extra, depth: depth + 1 });
      } else {
        result.dedupedCount++;
        for (const [field, value] of Object.entries(spec)) {
          if (["mode", "minVersion", "versionCode", "dependencies", "bundledResources", "available", "unavailableReason"].includes(field)) continue;
          if (value != null && (Reflect.get(node, field) == null || (field === "name" && node.name === node.id) ||
              (field === "kind" && node.kind === "other"))) Reflect.set(node, field, value);
        }
      }
      if (spec.mode === "recommend") node.recommended = true;
      if (spec.dependencies?.length) queue.push({ from: key, depth: depth + 1,
        specs: spec.dependencies.map(dep => typeof dep === "string"
          ? { id: dep, mode: "required" as const }
          : normalizeBundledSpecRaw(dep, depth + 1, "required"))
          .filter((item): item is BundledResourceSpec => !!item) });
      if (spec.bundledResources?.length) queue.push({ from: key, depth: depth + 1, specs: spec.bundledResources });
    }
  }
  const hard = (key: string) => [...new Set(edges.filter(e => e.from === key && e.mode === "required").map(e => e.to))];
  const required = new Set([rootKey]);
  for (const key of required) for (const dep of hard(key)) required.add(dep);
  const visiting: string[] = [];
  const done = new Set<string>();
  function visit(key: string): boolean {
    if (done.has(key)) return true;
    const start = visiting.indexOf(key);
    if (start >= 0) {
      result.cyclePath = [...visiting.slice(start), key].map(k => nodes.get(k)?.id || rootId);
      return false;
    }
    visiting.push(key);
    const deps = hard(key);
    for (const dep of deps) if (!visit(dep)) return false;
    visiting.pop();
    done.add(key);
    const node = nodes.get(key);
    if (node) {
      node.dependencies = deps;
      node.installAfterRoot = deps.some(dep => dep === rootKey || nodes.get(dep)?.installAfterRoot);
      node.isRequired = required.has(key);
      node.mode = node.isRequired ? "required" : "recommend";
      result.ordered.push(node);
    }
    return true;
  }
  for (const key of [rootKey, ...nodes.keys()]) {
    if (!visit(key)) return fail("检测到捆绑资源循环依赖：" + result.cyclePath?.join(" → "));
  }
  // 共享节点可能先从短路径到达，仍需限制较长路径。回到访问中的推荐项时停止展开。
  const deepest = new Map<string, number>();
  function exceedsDepth(key: string, depth: number): boolean {
    if (visiting.includes(key) || depth <= (deepest.get(key) ?? -1)) return false;
    if (depth > 8) return true;
    deepest.set(key, depth);
    visiting.push(key);
    const tooDeep = edges.some(e => e.from === key && exceedsDepth(e.to, depth + 1));
    visiting.pop();
    return tooDeep;
  }
  if (exceedsDepth(rootKey, 0)) return fail("捆绑资源嵌套超过 8 层");
  result.ordered = deriveBundleSelection(result, new Set()).ordered;
  return result;
}

function selectedKeys(plan: BundledPlanResult, ids: ReadonlySet<string>) {
  // 旧调用只传裸 ID 时，仅在可以唯一定位的情况下兼容。
  return new Set(plan.ordered.filter(n => ids.has(n.key) ||
    (ids.has(n.id) && plan.ordered.filter(v => v.id === n.id).length === 1)).map(n => n.key));
}

export function deriveBundleSelection(plan: BundledPlanResult, choices: ReadonlySet<string>) {
  const selected = selectedKeys(plan, choices);
  const active = new Set([plan.rootKey, ...selected]);
  const locked = new Set<string>();
  const versions = new Map<string, Pick<BundledResourceSpec, "minVersion" | "versionCode" | "available" | "unavailableReason">>();
  for (const key of active) {
    for (const edge of plan.edges) {
      if (edge.from !== key) continue;
      if (edge.mode === "required") {
        active.add(edge.to);
        if (edge.to !== plan.rootKey) locked.add(edge.to);
      } else if (!selected.has(edge.to)) continue;
      const version = versions.get(edge.to) ?? {};
      if (edge.minVersion && !meetsVersion(version.minVersion, edge.minVersion)) version.minVersion = edge.minVersion;
      if (edge.versionCode != null && (version.versionCode ?? -1) < edge.versionCode) version.versionCode = edge.versionCode;
      if (edge.unavailableReason) {
        version.available = false;
        version.unavailableReason = edge.unavailableReason;
      }
      versions.set(edge.to, version);
    }
  }
  // 仅由后置推荐带入的组件也等主作品成功。与前置项共享时，按最早需要它的顺序安装一次。
  const before = new Set(plan.ordered.filter(n => n.isRequired || (selected.has(n.key) && !n.installAfterRoot))
    .map(n => n.key));
  for (const key of before) {
    for (const edge of plan.edges) if (edge.from === key && edge.mode === "required") before.add(edge.to);
  }
  const ordered = plan.ordered.map(node => {
    const version = versions.get(node.key);
    const installAfterRoot = node.installAfterRoot || (active.has(node.key) && !before.has(node.key));
    return { ...node, installAfterRoot, minVersion: null, versionCode: null, ...version };
  });
  const preRootOrder = ordered.filter(n => active.has(n.key) && !n.installAfterRoot);
  const postRootOrder = ordered.filter(n => active.has(n.key) && n.installAfterRoot);
  return { active, locked, ordered, preRootOrder, postRootOrder };
}

export function bundleChoices(plan: BundledPlanResult, check: BundleCheck) {
  const choices = new Map<string, BundleStatus>();
  for (const candidate of plan.ordered) {
    const { ordered, active } = deriveBundleSelection(plan, new Set(candidate.isRequired ? [] : [candidate.key]));
    const statuses = new Map<string, BundleStatus>();
    for (const node of ordered) {
      if (!active.has(node.key)) continue;
      let status = check(node);
      const missing = node.dependencies.find(key => ["unavailable", "purchase_required"].includes(statuses.get(key)?.state ?? ""));
      if (missing && status.state !== "purchase_required") {
        status = { state: "unavailable", reason: "需要「" + ordered.find(n => n.key === missing)?.name + "」：" +
          (statuses.get(missing)?.reason || "暂不可用") };
      }
      statuses.set(node.key, status);
    }
    choices.set(candidate.key, statuses.get(candidate.key)!);
  }
  return choices;
}

/**
 * 校验捆绑依赖中的插件健康与版本兼容性：
 * - 检查插件是否被 Kill Switch 封禁 / 用户停用 / 版本过低；
 * - `required` 依赖异常标为 `blocking`，`recommend` 依赖异常标为 `warning`。
 */
export function validateBundledPluginHealth(
  ordered: readonly BundledDagNode[],
  installedPlugins: readonly InstalledPluginInfo[],
  blockedPluginIds?: ReadonlySet<string>,
): BundledNodeHealthIssue[] {
  const issues: BundledNodeHealthIssue[] = [];

  for (const node of ordered) {
    const isPluginNode =
      node.kind === "plugin" || Boolean(node.pluginId || node.manifestId || node.manifestName);
    if (!isPluginNode) continue;

    const match = installedPlugins.find((p) => {
      if (node.pluginId && p.pluginId.toLowerCase() === node.pluginId.toLowerCase()) return true;
      if (
        node.manifestId &&
        p.manifest.id &&
        p.manifest.id.toLowerCase() === node.manifestId.toLowerCase()
      ) {
        return true;
      }
      if (
        node.manifestName &&
        (p.manifest.name.toLowerCase() === node.manifestName.toLowerCase() ||
          p.name.toLowerCase() === node.manifestName.toLowerCase())
      ) {
        return true;
      }
      return false;
    });

    const severity: "blocking" | "warning" = node.isRequired ? "blocking" : "warning";
    if (!match) continue;

    if (match.blocked || blockedPluginIds?.has(match.pluginId)) {
      issues.push({
        id: node.id,
        name: node.name,
        mode: node.mode,
        severity,
        reason: `平台已暂停使用「${match.name}」`,
      });
      continue;
    }

    if (!match.enabled) {
      issues.push({
        id: node.id,
        name: node.name,
        mode: node.mode,
        severity,
        reason: `请先启用「${match.name}」`,
      });
      continue;
    }

    if (!meetsVersion(match.version, node.minVersion)) {
      issues.push({
        id: node.id,
        name: node.name,
        mode: node.mode,
        severity,
        reason: `「${match.name}」版本低于要求，请先更新`,
      });
    }
  }

  return issues;
}

type BundledRollback = () => Promise<void | string>;

export interface BundledInstallNodeResult {
  /** 手环要求先重启或状态待核实时，保留此前已装好的资源，不再执行后续步骤。 */
  pause?: string;
  ok: boolean;
  detail?: string;
  error?: string;
  /** 回退成功时无返回值。保留资源时返回给用户的说明。 */
  rollback?: BundledRollback;
}

export function bundledDeviceInstallRollback(
  previouslyInstalled: ReadonlySet<string> | null,
  installedId: string | null | undefined,
  uninstall: () => Promise<void>,
): BundledRollback | undefined {
  if (installedId && previouslyInstalled?.has(installedId)) return undefined;
  if (!previouslyInstalled || !installedId) {
    return async () => "已保留，请在设备管理中核对安装记录";
  }
  return uninstall;
}

export interface ExecuteBundledPlanOptions {
  plan: BundledPlanResult;
  isCurrent?: () => boolean;
  /** 用户勾选要安装的 `recommend` 资源 ID 集合（`required` 始终强制执行） */
  selectedRecommendIds?: ReadonlySet<string>;
  /** 逐项安装执行回调（抛出异常或返回 `{ ok: false, error }` 表示失败） */
  installNode: (
    node: BundledDagNode,
  ) => Promise<BundledInstallNodeResult>;
  /** 逐项进度变更通知（用于渲染实时安装清单） */
  onProgress?: (items: BundledExecutionItemState[]) => void;
}

export interface MissingHardDependency {
  dependentId: string;
  dependentName: string;
  missingDepId: string;
  missingDepName: string;
}

export interface BundledSelectionValidation {
  ok: boolean;
  missingDependencies: MissingHardDependency[];
  error: string | null;
}

export function computeLockedDependencyIds(plan: BundledPlanResult, selected: ReadonlySet<string> = new Set()) {
  return deriveBundleSelection(plan, selected).locked;
}

export function expandSelectedWithHardDependencies(plan: BundledPlanResult, selected: ReadonlySet<string>) {
  const keys = deriveBundleSelection(plan, selected).active;
  keys.delete(plan.rootKey);
  return keys;
}

/**
 * 执行器强校验：确保所有必选项与已勾选项的直接/传递前置硬依赖均已被包含，
 * 若缺失任一硬依赖则阻断安装并返回详细报错，绝不允许跳过硬依赖继续安装。
 */
export function validateSelectedBundledDependencies(
  plan: BundledPlanResult,
  selectedRecommendIds?: ReadonlySet<string>,
): BundledSelectionValidation {
  const { active: effectiveIds } = deriveBundleSelection(plan, selectedRecommendIds ?? new Set());
  const byId = new Map(plan.ordered.map(node => [node.key, node]));
  const missingDependencies: MissingHardDependency[] = [];
  for (const node of plan.ordered) {
    if (!effectiveIds.has(node.key)) continue;
    for (const depId of node.dependencies) {
      if (!effectiveIds.has(depId)) {
        const depNode = byId.get(depId);
        missingDependencies.push({
          dependentId: node.id,
          dependentName: node.name,
          missingDepId: depId,
          missingDepName: depNode?.name ?? depId,
        });
      }
    }
  }

  if (missingDependencies.length > 0) {
    const first = missingDependencies[0];
    return {
      ok: false,
      missingDependencies,
      error: `缺少必要组件「${first.missingDepName}」（「${first.dependentName}」需要此组件），请先安装`,
    };
  }

  return { ok: true, missingDependencies: [], error: null };
}

/**
 * 按拓扑顺序执行 `ext.bundledResources` 安装编排：
 * - 计划含环（`!plan.ok`）直接阻断返回；
 * - 根据用户选择自动加入必装前置项，仅应用实际选中分支的版本约束；
 * - 未勾选且未被依赖的 `recommend` 项标记 `skipped`；
 * - 任意 `required` 项失败：立即中止后续安装，并逆序执行已安装项提供的回退操作；
 * - `recommend` 项失败：记录失败状态，跳过依赖它的后续推荐项，但不阻断主资源安装。
 */
export async function executeBundledInstallPlan(
  options: ExecuteBundledPlanOptions,
): Promise<BundledExecutionResult> {
  const { plan, selectedRecommendIds } = options;

  if (!plan.ok) {
    return {
      ok: false,
      abortedBeforeRoot: true,
      items: [],
      rolledBackIds: [],
      error: plan.error ?? "捆绑依赖编排失败",
    };
  }

  const selection = deriveBundleSelection(plan, selectedRecommendIds ?? new Set());
  const succeededIds = new Set<string>();
  // 保留未勾选项的 skipped 状态，后置项只在收到主作品成功回执后进入执行清单。
  const pre = await executeBundlePhase(options, selection.ordered.filter(n => !n.installAfterRoot || !selection.active.has(n.key)),
    selection.active, succeededIds);
  if (!pre.ok || !selection.postRootOrder.length) return pre;
  let resumed: Promise<BundledExecutionResult> | undefined;
  return { ...pre, resumeAfterRoot: () => {
    succeededIds.add(plan.rootKey);
    return resumed ??= executeBundlePhase(options, selection.postRootOrder, selection.active, succeededIds);
  } };
}

async function executeBundlePhase(
  options: ExecuteBundledPlanOptions, ordered: BundledDagNode[], active: ReadonlySet<string>, succeededIds: Set<string>,
): Promise<BundledExecutionResult> {
  const { plan, installNode, onProgress } = options;
  const states: BundledExecutionItemState[] = ordered.map((node) => ({
    key: node.key, id: node.id,
    name: node.name,
    mode: node.mode,
    status: "pending",
  }));
  const notify = () => onProgress?.(states.map((s) => ({ ...s })));
  notify();

  const rollbacks: { index: number; rollback: BundledRollback }[] = [];
  const rolledBackIds: string[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const node = ordered[i];
    const shouldInstall = active.has(node.key);
    if (!shouldInstall) {
      states[i] = { ...states[i], status: "skipped", detail: "用户未勾选推荐项" };
      notify();
      continue;
    }

    // 运行期二次硬依赖校验：若某个前置依赖未成功完成，绝不跳过它继续安装依赖者
    const failedDepId = node.dependencies.find(depId => !succeededIds.has(depId));
    if (failedDepId) {
      const depName = plan.ordered.find((n) => n.key === failedDepId)?.name ?? failedDepId;
      states[i] = {
        ...states[i],
        status: "failed",
        error: `配套组件「${depName}」未安装成功，已跳过本项`,
      };
      notify();
      if (node.isRequired) {
        return {
          ok: false,
          abortedBeforeRoot: true,
          items: states,
          rolledBackIds,
          error: `必要组件「${node.name}」的前置依赖「${depName}」未就绪，已中止主资源安装`,
        };
      }
      continue;
    }

    states[i] = { ...states[i], status: "installing", detail: "正在安装依赖…" };
    notify();

    let res: BundledInstallNodeResult;
    try {
      res = options.isCurrent && !options.isCurrent() ? { ok: false, pause: "设备连接已变更，请重新安装" }
        : await installNode(node);
    } catch (err) {
      res = { ok: false, pause: bundleInstallPause(err), error: err instanceof Error ? err.message : String(err) };
    }

    if (!res.ok) res.pause ??= bundleInstallPause(res.error);
    if (!res.pause && options.isCurrent && !options.isCurrent()) res.pause = "设备连接已变更，请重新安装";
    if (!res.pause && !res.ok && /已取消|用户取消|CANCELLED_BY_USER/.test(res.error || "")) res.pause = "已取消配套资源安装";
    if (res.pause) {
      states[i] = { ...states[i], status: res.ok ? "succeeded" : /取消|连接已变更/.test(res.pause) ? "skipped" : "retained", detail: res.pause };
      for (let j = i + 1; j < states.length; j++) {
        states[j] = { ...states[j], status: "skipped", detail: "已暂停安装" };
      }
      notify();
      return { ok: false, paused: true, abortedBeforeRoot: !succeededIds.has(plan.rootKey), items: states, rolledBackIds, error: res.pause };
    }

    if (res.ok) {
      if (res.rollback && !node.paid && node.collection !== "products" && node.type !== "plugin") rollbacks.push({ index: i, rollback: res.rollback });
      succeededIds.add(node.key);
      states[i] = { ...states[i], status: "succeeded", detail: res.detail ?? "安装完成" };
      notify();
      continue;
    }

    states[i] = {
      ...states[i],
      status: "failed",
      error: res.error || `依赖「${node.name}」安装失败`,
    };
    notify();

    if (node.isRequired) {
      // 将剩余未执行项标记为 skipped
      for (let j = i + 1; j < states.length; j++) {
        states[j] = { ...states[j], status: "skipped", detail: "必要组件未装好，已跳过" };
      }

      // 逆序回退已成功项（若提供回退钩子）
      for (const { index, rollback } of rollbacks.reverse()) {
        let retainedReason: string | void;
        try {
          retainedReason = await rollback();
        } catch {
          retainedReason = "自动清理失败，请手动处理";
        }
        if (retainedReason) {
          states[index] = { ...states[index], status: "retained", detail: retainedReason };
        } else {
          rolledBackIds.push(states[index].id);
          states[index] = { ...states[index], status: "rolled_back", detail: "已撤销安装" };
        }
      }
      notify();

      return {
        ok: false,
        abortedBeforeRoot: true,
        items: states,
        rolledBackIds,
        error: `必要组件「${node.name}」安装失败：${res.error || "未知错误"}，已中止主资源安装`,
      };
    }
  }

  return {
    ok: true,
    abortedBeforeRoot: false,
    items: states,
    rolledBackIds,
    error: null,
  };
}

export function bundleStatusLabel(node: BundledResourceSpec, status: BundleStatus) {
  switch (status.state) {
    case "installed": return "已安装";
    case "purchase_required": return "需另购" + (node.priceText ? " " + node.priceText : "");
    case "unavailable": return /适配|固件|不支持/.test(status.reason ?? "") ? "不适配当前设备" : "暂不可用";
    case "ready": return node.collection === "products" || node.paid ? "已购" : "可一键安装";
  }
}
