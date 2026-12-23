/**
 * 盘坊创作者插件系统 — Phase 4 `ext.bundledResources` DAG 依赖编排器
 *
 * 完整实现方案 §4.5 与 Phase 4 规范：
 * 1. 按资源 ID 去重（同一 ID 多次出现时合并依赖；任一处声明 `required` 即提升为 `required`）；
 * 2. DAG 拓扑排序（被依赖项严格排在依赖者之前，所有 `required` 完成后才放行主资源）；
 * 3. 循环依赖检测（包括自环 `A -> A`、主资源回环 `root -> A -> root` 及任意长环 `A -> B -> C -> A`，
 *    直接报错阻断并输出精确环路，绝不死循环）；
 * 4. 插件依赖健康预检（检测停用 / Kill Switch / 沙盒隔离 / 版本不兼容）；
 * 5. 执行引擎支持逐项状态回传与失败回退（`required` 失败中止主资源并触发已暂存项回滚，`recommend` 失败不阻断主资源）。
 */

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

export interface BundledDagNode {
  id: string;
  name: string;
  mode: BundledResourceMode;
  kind: string;
  pluginId: string | null;
  manifestId: string | null;
  manifestName: string | null;
  minVersion: string | null;
  versionCode: number | null;
  /** 该节点直接依赖的资源 ID 列表（去重后） */
  dependencies: string[];
  /** 是否由主资源或必选链条推导为必选 */
  isRequired: boolean;
}

export interface BundledPlanResult {
  ok: boolean;
  rootId: string;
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
  id: string;
  name: string;
  mode: BundledResourceMode;
  status: BundledItemStatus;
  detail?: string;
  error?: string;
}

export interface BundledExecutionResult {
  ok: boolean;
  abortedBeforeRoot: boolean;
  items: BundledExecutionItemState[];
  rolledBackIds: string[];
  error: string | null;
}

export type BundledDependencyLookup = (
  resourceId: string,
) => readonly BundledResourceSpec[] | undefined;

/**
 * 构建 `ext.bundledResources` 的去重 DAG 并完成环检测与拓扑排序。
 *
 * - `rootId`: 当前要安装的主资源 ID（用于拦截主资源自身形成循环依赖）；
 * - `bundled`: 主资源声明的 `ext.bundledResources` 列表；
 * - `lookupNested`: 可选回调，允许从本地/集市目录继续展开子资源的 `bundledResources`；
 * - 遇到任何循环依赖立即返回 `{ ok: false, cyclePath, error }`，绝不死循环。
 */
export function buildBundledResourcesPlan(
  rootId: string,
  bundled: readonly BundledResourceSpec[],
  lookupNested?: BundledDependencyLookup,
): BundledPlanResult {
  const cleanRootId = rootId.trim() || "__root__";
  const nodes = new Map<string, BundledDagNode>();
  // adj: dependentId -> Set<dependencyId> (A depends on B means edge A -> B; install B before A)
  const depsOf = new Map<string, Set<string>>();
  depsOf.set(cleanRootId, new Set());

  let totalSeenEntries = 0;
  const expandedLookupIds = new Set<string>();

  const ensureNode = (spec: BundledResourceSpec, inheritedRequired: boolean): BundledDagNode => {
    const id = spec.id.trim();
    const effectiveMode: BundledResourceMode =
      spec.mode === "required" || inheritedRequired ? "required" : "recommend";

    const existing = nodes.get(id);
    if (existing) {
      if (effectiveMode === "required") {
        existing.mode = "required";
        existing.isRequired = true;
      }
      if (!existing.name || existing.name === existing.id) {
        if (spec.name?.trim()) existing.name = spec.name.trim();
      }
      if (!existing.pluginId && spec.pluginId) existing.pluginId = spec.pluginId;
      if (!existing.manifestId && spec.manifestId) existing.manifestId = spec.manifestId;
      if (!existing.manifestName && spec.manifestName) existing.manifestName = spec.manifestName;
      if (!existing.minVersion && spec.minVersion) existing.minVersion = spec.minVersion;
      if (existing.versionCode === null && typeof spec.versionCode === "number") {
        existing.versionCode = spec.versionCode;
      }
      return existing;
    }

    const created: BundledDagNode = {
      id,
      name: spec.name?.trim() || id,
      mode: effectiveMode,
      kind: spec.kind?.trim() || "other",
      pluginId: spec.pluginId ?? null,
      manifestId: spec.manifestId ?? null,
      manifestName: spec.manifestName ?? null,
      minVersion: spec.minVersion ?? null,
      versionCode: typeof spec.versionCode === "number" ? spec.versionCode : null,
      dependencies: [],
      isRequired: effectiveMode === "required",
    };
    nodes.set(id, created);
    if (!depsOf.has(id)) depsOf.set(id, new Set());
    return created;
  };

  const addEdge = (fromId: string, depId: string) => {
    let set = depsOf.get(fromId);
    if (!set) {
      set = new Set();
      depsOf.set(fromId, set);
    }
    set.add(depId);
  };

  const ingest = (
    parentId: string,
    specs: readonly BundledResourceSpec[],
    parentIsRequired: boolean,
  ) => {
    for (const spec of specs) {
      const id = spec.id?.trim();
      if (!id) continue;
      totalSeenEntries++;
      addEdge(parentId, id);

      // 若显式指回主资源自身，记录边但不把 rootId 塞进 nodes，交由下方 DFS 精确报环
      if (id === cleanRootId) {
        continue;
      }

      const node = ensureNode(spec, parentIsRequired && spec.mode === "required");
      const childRequired = node.isRequired;

      // 显式声明的 dependencies 列表（A 依赖 B：先装 B 再装 A）
      if (Array.isArray(spec.dependencies)) {
        for (const rawDep of spec.dependencies) {
          const depId = rawDep.trim();
          if (!depId) continue;
          addEdge(id, depId);
          if (depId !== cleanRootId) {
            if (!nodes.has(depId)) {
              ensureNode({ id: depId, mode: childRequired ? "required" : "recommend" }, childRequired);
            } else if (childRequired) {
              const existingDep = nodes.get(depId)!;
              existingDep.mode = "required";
              existingDep.isRequired = true;
            }
          }
        }
      }

      // 嵌套 bundledResources 数组
      if (Array.isArray(spec.bundledResources) && spec.bundledResources.length > 0) {
        ingest(id, spec.bundledResources, childRequired);
      }

      // 通过外部目录解析该依赖自身的捆绑依赖（防重复展开死循环）
      if (lookupNested && !expandedLookupIds.has(id)) {
        expandedLookupIds.add(id);
        const extra = lookupNested(id);
        if (extra && extra.length > 0) {
          ingest(id, extra, childRequired);
        }
      }
    }
  };

  ingest(cleanRootId, bundled, true);

  // 同步节点 dependencies 字段
  for (const [id, node] of nodes) {
    node.dependencies = Array.from(depsOf.get(id) ?? []);
  }

  // 传递闭包提升：任何被必选（required）节点直接或间接依赖的前置项，强制提升为 required（硬依赖，绝不可跳过）
  const promoteQueue: string[] = [];
  for (const [id, node] of nodes) {
    if (node.isRequired) promoteQueue.push(id);
  }
  while (promoteQueue.length > 0) {
    const curId = promoteQueue.shift()!;
    const deps = depsOf.get(curId);
    if (!deps) continue;
    for (const depId of deps) {
      const depNode = nodes.get(depId);
      if (depNode && !depNode.isRequired) {
        depNode.isRequired = true;
        depNode.mode = "required";
        promoteQueue.push(depId);
      }
    }
  }

  // 三色 DFS：既做环检测（返回精确环路），又做后序拓扑排序（被依赖项先出栈）
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=visited
  const stack: string[] = [];
  const orderedIds: string[] = [];
  let detectedCycle: string[] | null = null;

  const dfs = (u: string): boolean => {
    color.set(u, 1);
    stack.push(u);

    const deps = depsOf.get(u);
    if (deps) {
      for (const v of deps) {
        const c = color.get(v) ?? 0;
        if (c === 1) {
          const idx = stack.indexOf(v);
          detectedCycle = [...stack.slice(idx), v];
          return false;
        }
        if (c === 0) {
          if (!dfs(v)) return false;
        }
      }
    }

    stack.pop();
    color.set(u, 2);
    if (u !== cleanRootId && nodes.has(u)) {
      orderedIds.push(u);
    }
    return true;
  };

  if (!dfs(cleanRootId)) {
    const pathText = (detectedCycle ?? []).join(" → ");
    return {
      ok: false,
      rootId: cleanRootId,
      ordered: [],
      dedupedCount: Math.max(0, totalSeenEntries - nodes.size),
      cyclePath: detectedCycle,
      error: `检测到捆绑资源循环依赖（${pathText}），已中止安装以防死循环`,
    };
  }

  // 检查是否还有孤立子图未访问（防御性）
  for (const id of nodes.keys()) {
    if ((color.get(id) ?? 0) === 0) {
      if (!dfs(id)) {
        const pathText = (detectedCycle ?? []).join(" → ");
        return {
          ok: false,
          rootId: cleanRootId,
          ordered: [],
          dedupedCount: Math.max(0, totalSeenEntries - nodes.size),
          cyclePath: detectedCycle,
          error: `检测到捆绑资源循环依赖（${pathText}），已中止安装以防死循环`,
        };
      }
    }
  }

  const ordered = orderedIds
    .map((id) => nodes.get(id))
    .filter((n): n is BundledDagNode => Boolean(n));

  return {
    ok: true,
    rootId: cleanRootId,
    ordered,
    dedupedCount: Math.max(0, totalSeenEntries - nodes.size),
    cyclePath: null,
    error: null,
  };
}

/** 轻量比较版本号字符串（尽量兼容非严格 SemVer，无法数值比较时返回 0 不误阻断） */
function compareVersionRough(current: string, minRequired: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^[vV]/, "")
      .split(/[.\-_+]/)
      .map((part) => (/^\d+$/.test(part) ? Number(part) : null));
  const a = parse(current);
  const b = parse(minRequired);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i];
    const y = b[i];
    if (x === null || y === null) return 0;
    const xv = x ?? 0;
    const yv = y ?? 0;
    if (xv !== yv) return xv > yv ? 1 : -1;
  }
  return 0;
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

    if (node.minVersion && compareVersionRough(match.version, node.minVersion) < 0) {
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

/**
 * 计算不可取消勾选的硬依赖锁定集合：
 * - 所有 `required` 节点及其传递依赖；
 * - 所有被当前已勾选的 `recommend` 节点直接或间接依赖的前置节点。
 */
export function computeLockedDependencyIds(
  plan: BundledPlanResult,
  selectedRecommendIds?: ReadonlySet<string>,
): Set<string> {
  const byId = new Map<string, BundledDagNode>();
  for (const node of plan.ordered) {
    byId.set(node.id, node);
  }

  const locked = new Set<string>();
  const visitDeps = (startId: string) => {
    const stack = [...(byId.get(startId)?.dependencies ?? [])];
    while (stack.length > 0) {
      const depId = stack.pop()!;
      if (depId === plan.rootId || !byId.has(depId) || locked.has(depId)) continue;
      locked.add(depId);
      const depNode = byId.get(depId);
      if (depNode) {
        for (const next of depNode.dependencies) {
          stack.push(next);
        }
      }
    }
  };

  for (const node of plan.ordered) {
    if (node.isRequired) {
      locked.add(node.id);
      visitDeps(node.id);
    } else if (selectedRecommendIds?.has(node.id)) {
      visitDeps(node.id);
    }
  }

  return locked;
}

/**
 * 勾选指定推荐项集合时，自动展开并并入它们依赖的全部前置推荐项，确保 UI 选择集合自洽。
 */
export function expandSelectedWithHardDependencies(
  plan: BundledPlanResult,
  selectedRecommendIds: ReadonlySet<string>,
): Set<string> {
  const byId = new Map<string, BundledDagNode>();
  for (const node of plan.ordered) {
    byId.set(node.id, node);
  }

  const next = new Set<string>(selectedRecommendIds);
  const stack = Array.from(selectedRecommendIds);
  while (stack.length > 0) {
    const curId = stack.pop()!;
    const node = byId.get(curId);
    if (!node) continue;
    for (const depId of node.dependencies) {
      const depNode = byId.get(depId);
      if (depNode && !depNode.isRequired && !next.has(depId)) {
        next.add(depId);
        stack.push(depId);
      }
    }
  }
  return next;
}

/**
 * 执行器强校验：确保所有必选项与已勾选项的直接/传递前置硬依赖均已被包含，
 * 若缺失任一硬依赖则阻断安装并返回详细报错，绝不允许跳过硬依赖继续安装。
 */
export function validateSelectedBundledDependencies(
  plan: BundledPlanResult,
  selectedRecommendIds?: ReadonlySet<string>,
): BundledSelectionValidation {
  const byId = new Map<string, BundledDagNode>();
  const effectiveIds = new Set<string>();
  for (const node of plan.ordered) {
    byId.set(node.id, node);
    if (node.isRequired || selectedRecommendIds?.has(node.id)) {
      effectiveIds.add(node.id);
    }
  }

  const missingDependencies: MissingHardDependency[] = [];
  for (const node of plan.ordered) {
    if (!effectiveIds.has(node.id)) continue;
    for (const depId of node.dependencies) {
      if (depId === plan.rootId) continue;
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
      error: `缺少硬依赖「${first.missingDepName}」（被「${first.dependentName}」依赖），不可跳过并已阻断安装`,
    };
  }

  return { ok: true, missingDependencies: [], error: null };
}

/**
 * 按拓扑顺序执行 `ext.bundledResources` 安装编排：
 * - 计划含环（`!plan.ok`）直接阻断返回；
 * - 执行前强校验硬依赖闭包：缺少任一硬依赖直接阻断报错，绝不跳过硬依赖；
 * - 未勾选且未被依赖的 `recommend` 项标记 `skipped`；
 * - 任意 `required` 项失败：立即中止后续安装，并逆序执行已安装项提供的回退操作；
 * - `recommend` 项失败：记录失败状态，跳过依赖它的后续推荐项，但不阻断主资源安装。
 */
export async function executeBundledInstallPlan(
  options: ExecuteBundledPlanOptions,
): Promise<BundledExecutionResult> {
  const { plan, selectedRecommendIds, installNode, onProgress } = options;

  if (!plan.ok) {
    return {
      ok: false,
      abortedBeforeRoot: true,
      items: [],
      rolledBackIds: [],
      error: plan.error ?? "捆绑依赖编排失败",
    };
  }

  const depCheck = validateSelectedBundledDependencies(plan, selectedRecommendIds);
  if (!depCheck.ok) {
    const blockedItems: BundledExecutionItemState[] = plan.ordered.map((node) => ({
      id: node.id,
      name: node.name,
      mode: node.mode,
      status: "skipped",
      detail: depCheck.missingDependencies.some((m) => m.missingDepId === node.id)
        ? "缺少该硬依赖，已阻断安装"
        : "硬依赖校验未通过",
    }));
    onProgress?.(blockedItems.map((s) => ({ ...s })));
    return {
      ok: false,
      abortedBeforeRoot: true,
      items: blockedItems,
      rolledBackIds: [],
      error: depCheck.error ?? "缺少必要硬依赖，已阻断安装",
    };
  }

  const states: BundledExecutionItemState[] = plan.ordered.map((node) => ({
    id: node.id,
    name: node.name,
    mode: node.mode,
    status: "pending",
  }));
  const notify = () => onProgress?.(states.map((s) => ({ ...s })));
  notify();

  const rollbacks: { index: number; rollback: BundledRollback }[] = [];
  const succeededIds = new Set<string>();
  const rolledBackIds: string[] = [];

  for (let i = 0; i < plan.ordered.length; i++) {
    const node = plan.ordered[i];
    const shouldInstall =
      node.isRequired || (selectedRecommendIds ? selectedRecommendIds.has(node.id) : false);

    if (!shouldInstall) {
      states[i] = { ...states[i], status: "skipped", detail: "用户未勾选推荐项" };
      notify();
      continue;
    }

    // 运行期二次硬依赖校验：若某个前置依赖未成功完成，绝不跳过它继续安装依赖者
    const failedDepId = node.dependencies.find(
      (depId) => depId !== plan.rootId && !succeededIds.has(depId),
    );
    if (failedDepId) {
      const depName = plan.ordered.find((n) => n.id === failedDepId)?.name ?? failedDepId;
      states[i] = {
        ...states[i],
        status: "failed",
        error: `前置硬依赖「${depName}」未安装成功，已跳过本项`,
      };
      notify();
      if (node.isRequired) {
        return {
          ok: false,
          abortedBeforeRoot: true,
          items: states,
          rolledBackIds,
          error: `必选依赖「${node.name}」的前置依赖「${depName}」未就绪，已中止主资源安装`,
        };
      }
      continue;
    }

    states[i] = { ...states[i], status: "installing", detail: "正在安装依赖…" };
    notify();

    let res: BundledInstallNodeResult;
    try {
      res = await installNode(node);
    } catch (err) {
      res = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (res.ok) {
      if (res.rollback) rollbacks.push({ index: i, rollback: res.rollback });
      succeededIds.add(node.id);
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
        states[j] = { ...states[j], status: "skipped", detail: "前置必选依赖失败已跳过" };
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
          states[index] = { ...states[index], status: "rolled_back", detail: "已回退清理" };
        }
      }
      notify();

      return {
        ok: false,
        abortedBeforeRoot: true,
        items: states,
        rolledBackIds,
        error: `必选依赖「${node.name}」安装失败：${res.error || "未知错误"}，已中止主资源安装`,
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
