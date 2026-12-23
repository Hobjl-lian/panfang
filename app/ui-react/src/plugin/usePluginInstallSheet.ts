import { pluginErrorText } from "./displayError";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { InstallSheetPhase, InstallSheetProps } from "../components/InstallSheet";
import { invoke } from "../tauri";
import {
  clearTwoStageProgress, dismissStandalonePluginQueueTask, getStandalonePluginQueueState,
  getTwoStageInstallState, subscribeStandalonePluginQueueState, subscribeTwoStageInstallState,
  type StandalonePluginQueueTask,
} from "./resourceInstallBridge";
import { phase4InstallOverlayStore } from "./phase4OverlayStore";
import type { useRequiredPlugin } from "./useRequiredPlugin";

// 插件包在手机安装，不占手表传输锁，也不伪造百分比。
const listeners = new Set<() => void>();
let localSheet: InstallSheetProps | null = null;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(sheet: InstallSheetProps | null) {
  localSheet = sheet;
  listeners.forEach(listener => listener());
}

export async function installPluginPackage<T extends { ok: boolean; message: string }>(
  title: string,
  run: (stage: (message: string) => void) => Promise<T>,
): Promise<T | null> {
  if (localSheet?.phase === "installing") return null;
  const base = { title, kind: "plugin" as const, onClose: () => publish(null) };
  const stage = (statusText: string) => publish({ ...base, phase: "installing", progress: 0, statusText });
  stage("正在准备插件…");
  try {
    const result = await run(stage);
    if (!result.ok) throw new Error(result.message);
    publish({ ...base, phase: "done", progress: 100, statusText: "插件已安装到盘坊" });
    return result;
  } catch (err) {
    publish({ ...base, phase: "error", progress: 0, statusText: "插件安装未完成",
      error: pluginErrorText(err, "无法安装此插件，请检查文件或重新下载") });
    return null;
  }
}

function selectTask(tasks: readonly StandalonePluginQueueTask[]) {
  // 事件按最新在前保存。优先显示实际在传输的任务，排队时取最早的一项。
  return tasks.find(t => t.status === "installing" || t.status === "running")
    ?? tasks.find(t => t.status === "waiting_device")
    ?? [...tasks].reverse().find(t => t.status === "pending")
    ?? tasks.find(t => t.status === "failed")
    ?? tasks[0];
}

export function usePluginInstallSheet(
  nativePhase: InstallSheetPhase,
  flow: ReturnType<typeof useRequiredPlugin>,
  onManage: () => void,
  closeNative: () => void,
  stallMs: number,
): InstallSheetProps | null {
  const required = flow.prompt;
  const local = useSyncExternalStore(subscribe, () => localSheet);
  const stage = useSyncExternalStore(subscribeTwoStageInstallState, getTwoStageInstallState);
  const tasks = useSyncExternalStore(subscribeStandalonePluginQueueState, getStandalonePluginQueueState);
  const prompts = useSyncExternalStore(phase4InstallOverlayStore.subscribe, phase4InstallOverlayStore.getSnapshot);
  const [canceling, setCanceling] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const task = selectTask(tasks);
  const waiting = task?.status === "pending" || task?.status === "waiting_device";
  const activeStage = stage && stage.phase !== "idle" &&
    (stage.phase !== "stage1_installing" || stage.taskId);
  const blocked = prompts.bundled || prompts.manualFallback || prompts.redeem;
  const source = required ? "required"
    : prompts.bundled?.executing ? "bundle"
    : nativePhase === "installing" || nativePhase === "error" || blocked ? null
    : activeStage ? "stage" : nativePhase !== "idle" ? null
    : local ? "local" : task ? "queue" : null;

  // 传输中不能强行取消。若底层迟迟没有事件，允许收起，之后仍能收到真实结果。
  const [stalledTask, setStalledTask] = useState<StandalonePluginQueueTask | null>(null);
  useEffect(() => {
    if (source !== "queue" || (task.status !== "running" && task.status !== "installing")) return;
    const timer = window.setTimeout(() => setStalledTask(task), stallMs);
    return () => window.clearTimeout(timer);
  }, [source, task, stallMs]);

  // 底座成功后继续用同一张托盘。第二步完成才展示原有激活指引或制作入口。
  useEffect(() => {
    if (nativePhase === "done" && stage?.phase === "completed") clearTwoStageProgress();
  }, [nativePhase, stage]);

  const finished = source === "local" && local?.phase === "done" ? local
    : source === "stage" && stage?.phase === "completed" ? stage
    : source === "queue" && task?.status === "succeeded" ? task : null;
  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(() => {
      if (source === "local" && localSheet === finished) publish(null);
      if (source === "stage" && getTwoStageInstallState() === finished) clearTwoStageProgress();
      if (source === "queue" && getStandalonePluginQueueState().includes(task)) {
        dismissStandalonePluginQueueTask(task.taskId);
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [source, finished, task]);

  if (required) {
    if (!required.busy) return {
      phase: "confirm", title: "安装作品和配套插件", statusText: required.name, progress: 0,
      companion: { name: required.plugin.pluginName, accept: required.accept },
      error: required.error && pluginErrorText(required.error, "无法安装配套插件，请稍后重试"), onClose: () => flow.close(),
    };
    return { kind: "plugin", phase: "installing", title: required.plugin.pluginName,
      statusText: "正在安装配套插件…", progress: 0, onClose: () => {} };
  }
  if (source === "bundle" && prompts.bundled) {
    const current = prompts.bundled.executionItems.find(item => item.status === "installing");
    return { kind: "device", phase: "installing", title: prompts.bundled.resourceName,
      statusText: current ? `正在安装「${current.name}」` : "正在准备配套资源…",
      progress: 0, onClose: () => {} };
  }
  if (source === "local") return local;
  if (source === "stage" && stage) {
    const onClose = () => {
      clearTwoStageProgress();
      if (nativePhase === "done") closeNative();
    };
    const base = { kind: "device" as const, title: stage.resourceName, progress: 0, onClose };
    switch (stage.phase) {
      case "failed":
        return { ...base, phase: "error", statusText: "安装未完成", error: pluginErrorText(stage.error, "请重新打开插件后再试") };
      case "stage2_handed_off":
        return { ...base, phase: "notice", statusText: "已交给插件处理，请在插件或手表上确认安装结果" };
      case "completed":
        return nativePhase === "done" ? null : { ...base, phase: "done", statusText: "安装完成", progress: 100 };
      default:
        return { ...base, phase: "installing", progress: (stage.progress ?? 0) * 100,
          statusText: stage.phase === "stage1_installing" ? "正在准备安装…"
            : stage.deliveryMode === "companion" ? "正在安装配套内容…" : "正在安装到手表…" };
    }
  }
  if (source !== "queue" || !task) return null;
  const id = task.taskId;
  const onClose = () => dismissStandalonePluginQueueTask(id);
  const base = { kind: "device" as const, title: task.name, progress: 0, onClose };
  if (task.status === "failed") {
    return { ...base, phase: "error", statusText: "安装未完成", error: pluginErrorText(task.error, "请检查设备连接后重试"),
      recovery: task.needsManageCleanup ? {
        kind: "manage", label: "去设备管理清理", run: () => { onClose(); onManage(); },
      } : undefined };
  }
  if (task.status === "canceled") return { ...base, phase: "notice", statusText: "已取消安装" };
  if (task.status === "succeeded") return { ...base, phase: "done", progress: 100, statusText: "安装完成" };

  async function cancel() {
    if (!invoke || canceling === id) return;
    setCanceling(id);
    try {
      if (!await invoke("plugin_cancel_queue_task", { taskId: id })) setCancelError(id);
    } catch {
      setCancelError(id);
    } finally {
      setCanceling(null);
    }
  }
  const pending = tasks.filter(t => t.taskId !== id && (t.status === "pending" || t.status === "waiting_device")).length;
  return { ...base, phase: "installing",
    statusText: task.status === "waiting_device" ? "等待设备重新连接…"
      : waiting ? "正在排队…" : task.status === "running" ? "正在准备安装…"
      : task.progress === 1 ? "等待手表确认…" : "正在传输到手表…",
    progress: (task.progress ?? 0) * 100,
    etaText: waiting && cancelError === id ? "暂时无法取消，请稍后重试" : pending ? `另有 ${pending} 项排队中` : null,
    queueCancel: waiting ? { pending: canceling === id, run: cancel } : undefined,
    onHide: waiting || task === stalledTask ? onClose : undefined,
  };
}
