import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { generateRequestId } from "../plugin/resourceInstallBridge";
import { normalizeMac } from "./deviceStore";
import { useAppCtx } from "./AppContext";
import {
  availableTools, deviceTools, listenProgress, matchesTask, saveExport, toolError,
  type DeviceExport, type DeviceTarget, type DeviceToolCapabilities, type DeviceToolProgress,
  type Playlist, type ToolKey,
} from "./deviceTools";

type Connection = { id: string; token: number; addr: string; caps: DeviceToolCapabilities };
export type Pending = { id: string; file: DeviceExport; recordKey?: string; retry?: boolean; error?: string };

/** 传输与手机上的待保存文件独立于子页生命周期。切页时只卸载列表。 */
function useToolSession() {
  const { currentStep, isDeviceConnected, selectedDevice, connected, isActiveConnection, connectToken,
    pushRoute, showToast } = useAppCtx();
  const id = selectedDevice.id;
  const addr = isDeviceConnected ? connected.current.addr : null;
  const token = connectToken.current;
  const active = currentStep.startsWith("device_") && currentStep !== "device_select";
  const [connection, setConnection] = useState<Connection>();
  const [revision, refresh] = useState(0);
  const [failure, setFailure] = useState("");
  const [opened, setOpened] = useState<DeviceTarget>();
  const [playlist, setPlaylist] = useState<Playlist>();
  const [busy, setBusy] = useState<ToolKey>();
  const [progress, setProgress] = useState<DeviceToolProgress>();
  const [files, setFiles] = useState<Pending[]>([]);
  const pending = files.filter(item => item.id === id);
  const log = pending.find(item => item.recordKey === undefined);
  const recordings = pending.filter(item => item.recordKey !== undefined);
  const [saving, setSaving] = useState<string>();
  const saveLock = useRef(false);
  const operation = useRef<symbol | null>(null);
  const caps = connection?.id === id ? connection.caps : null;
  // 重读同一连接的能力不应重置页面或中断传输。
  const generation = addr && connection?.addr === addr && connection.token === token ? caps?.connectionGeneration : null;
  const canonicalAddr = caps?.addr || addr;
  const target = useMemo<DeviceTarget | null>(() => canonicalAddr && generation != null
    ? { addr: canonicalAddr, connectionGeneration: generation } : null, [canonicalAddr, generation, id, token]);
  const live = useRef(target);
  const current = (t: DeviceTarget) => live.current === t && connectToken.current === token && isActiveConnection(t.addr);

  useLayoutEffect(() => {
    live.current = target;
    return () => { live.current = null; };
  }, [target]);

  useEffect(() => {
    if (!addr || (!active && !operation.current)) {
      // 离线只保留同一设备最后确认过的入口，不能再沿用其连接。
      setConnection(old => old && { ...old, addr: "" });
      setFailure("");
      return;
    }
    if (!active) return;
    let stale = false;
    let sequence = 0;
    let retryTimer: number | undefined;
    const valid = () => !stale && token === connectToken.current && isActiveConnection(addr);
    const read = async (attempt = 0) => {
      window.clearTimeout(retryTimer);
      if (attempt > 0 && !valid()) return;
      const request = ++sequence;
      try {
        const data = await deviceTools.capabilities(addr);
        if (!valid() || request !== sequence) return;
        if (!Number.isSafeInteger(data.connectionGeneration) || (data.addr && normalizeMac(data.addr) !== normalizeMac(addr)))
          throw { code: "deviceChanged" };
        setConnection({ id, token, addr, caps: data });
        setFailure("");
      } catch (error) {
        if (!valid() || request !== sequence) return;
        const code = (error as { code?: string })?.code;
        // 唤醒时的能力读取可能与本次传输争用设备，不能因此丢失正在接收的文件。
        if (code === "busy") {
          if (live.current) return;
          if (attempt < 4) {
            retryTimer = window.setTimeout(() => void read(attempt + 1), 600);
            return;
          }
        }
        setConnection(undefined);
        setFailure(code === "unsupported" ? "" : toolError(error));
      }
    };
    if (!live.current) setFailure("");
    if (!live.current || currentStep === "device_detail") void read();
    const resume = () => { if (!document.hidden) void read(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      stale = true;
      window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [active, currentStep, addr, token, id, revision]);

  useLayoutEffect(() => {
    if (operation.current) {
      operation.current = null;
      setBusy(undefined);
      setProgress(undefined);
      showToast("连接已变化，请重新操作", "info");
    }
    if (!target) setPlaylist(undefined);
  }, [target, showToast]);

  function open(key: "music" | "recordings") {
    if (!target || !current(target)) return;
    setOpened(target);
    setPlaylist(undefined);
    pushRoute("device/" + key);
  }

  async function run<T>(key: ToolKey, work: (t: DeviceTarget) => Promise<T>, done: (result: T) => void,
    fail?: (message: string) => void) {
    if (!target || !current(target)) return showToast("连接已变化，请重新操作", "info");
    if (operation.current) return showToast(toolError({ code: "busy" }), "info");
    const tag = operation.current = Symbol();
    setBusy(key);
    try {
      const value = await work(target);
      if (current(target) && operation.current === tag) done(value);
    } catch (error) {
      if (!current(target) || operation.current !== tag) return;
      const message = toolError(error);
      if (fail) fail(message);
      else showToast(message, "error");
      if (["deviceChanged", "disconnected"].includes((error as { code?: string })?.code ?? "")) {
        setConnection(undefined);
        refresh(n => n + 1);
      }
    } finally {
      if (operation.current === tag) {
        operation.current = null;
        setBusy(undefined);
        setProgress(undefined);
      }
    }
  }

  async function transfer<T>(t: DeviceTarget, kind: DeviceToolProgress["kind"], send: (taskId: string) => Promise<T>) {
    if (!current(t)) throw { code: "deviceChanged" };
    const task = { ...t, kind, taskId: generateRequestId() };
    const tag = operation.current;
    const valid = () => current(t) && operation.current === tag;
    let version = 0;
    const update = (event: DeviceToolProgress | null) => {
      if (valid() && event && matchesTask(task, event) && event.kind === kind) {
        version++;
        setProgress(event);
      }
    };
    setProgress({ ...task, phase: "preparing" });
    const stop = await listenProgress(update)?.catch(() => undefined);
    const resume = async () => {
      if (document.hidden || !valid()) return;
      const before = version;
      const snapshot = await deviceTools.status(task.taskId).catch(() => null);
      if (version === before) update(snapshot);
    };
    document.addEventListener("visibilitychange", resume);
    const timer = !stop ? window.setInterval(resume, 1000) : undefined;
    try {
      if (!valid()) throw { code: "deviceChanged" };
      return await send(task.taskId);
    } finally {
      stop?.();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    }
  }

  function receive(recordKey?: string, fail?: (message: string) => void) {
    const log = recordKey === undefined;
    return run(log ? "deviceLog" : "recordings",
      t => transfer(t, log ? "logExport" : "recordingExport", taskId =>
        log ? deviceTools.logExport(t, taskId) : deviceTools.recordingExport(t, recordKey, taskId)),
      file => setFiles(old => [...old, { id, recordKey, file }]), fail);
  }

  // 保存只依赖已接收的文件，不再向设备发指令，也不检查蓝牙。
  async function save(item: Pending) {
    if (saveLock.current) return;
    saveLock.current = true;
    setSaving(item.file.exportId);
    const remove = () => setFiles(old => old.filter(entry => entry !== item));
    const retry = (error?: string) => setFiles(old => old.map(entry =>
      entry === item ? { ...entry, retry: true, error } : entry));
    try {
      if (await saveExport(item.file)) retry();
      else { remove(); showToast("已保存"); }
    } catch (error) {
      const reason = error as { code?: string; message?: string };
      if (reason?.code === "invalidFile" || (reason?.code === "saveFailed" && reason.message?.includes("过期"))) {
        remove();
        showToast("文件已过期，请重新导出", "error");
      } else retry(toolError(error));
    } finally {
      saveLock.current = false;
      setSaving(undefined);
    }
  }

  return { target, current, caps, keys: availableTools(caps), failure, reload: () => refresh(n => n + 1),
    open, opened, playlist, setPlaylist, busy, progress, run, transfer, receive, log, recordings, saving, save };
}

const Context = createContext<ReturnType<typeof useToolSession> | null>(null);
export function DeviceToolsProvider({ children }: { children: ReactNode }) {
  const session = useToolSession();
  return <Context.Provider value={session}>{children}</Context.Provider>;
}
export const useTools = () => useContext(Context)!;
