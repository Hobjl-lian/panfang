import { beginPackCheck } from "../plugin/resourceInstallBridge";
import { safeMessage } from "./errorDisplay";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { invoke } from "../tauri";
import { useAppCtx } from "./AppContext";
import { readDeviceSnapshot, saveDeviceResources } from "./deviceStore";
import { buildDeviceInventory, type DeviceWork } from "./deviceInventory";
import {
  deviceSection, deviceSections, parseDevicePacks, parseDeviceRuntime, recordTime,
  selectDeviceSection, subscribeDeviceSection, runtimeForDisplay, repairCommand, type RepairAction, type DeviceRuntime,
} from "./deviceSections";
import { getXiaomiDeviceCode, isNativeBinSupportedDevice } from "./firmwareResources";
import { readResourceRecords, pruneResourceRecords } from "./resourceRecords";
import type { ResourcePurpose } from "./resourceProfile";

export type ModuleAction = "enable" | "activate" | "disable" | "remove";
type Detection = {
  id: string;
  packView?: boolean;
  safeRuntime?: DeviceRuntime;
  runtime: boolean;
  packs: boolean;
  busy?: boolean;
  absent?: boolean;
  message?: string;
  hint?: string;
};
const unknown = (id: string): Detection => ({ id, runtime: false, packs: false });

type ProbeCache = {
  key: string;
  runtime: boolean;
  packs: boolean;
  coronaActive: boolean;
  coronaInstalled: boolean;
  absent?: boolean;
  runtimeError?: string;
  safeRuntime?: DeviceRuntime;
  packsError?: string;
};

export function useDeviceResources(visible: boolean) {
  const {
    selectedDevice, isDeviceConnected, isActiveConnection, deviceCounts, deviceVendor, connected,
    dials, quickApps, nativeIds, xiaomiDeviceInfo, installSheetPhase, setManageEditing, showToast,
  } = useAppCtx();
  const id = selectedDevice.id;
  const vivo = selectedDevice.brand === "vivo" || deviceVendor() === "vivo";
  const online = isDeviceConnected && (!invoke || isActiveConnection(id));
  const dialsLive = online && (deviceCounts.dials != null || !invoke);
  const appsLive = online && (deviceCounts.apps != null || !invoke);
  const [revision, reloadRecords] = useState(0);
  useEffect(() => {
    const update = () => reloadRecords(n => n + 1);
    window.addEventListener("pf-resource-records", update);
    return () => window.removeEventListener("pf-resource-records", update);
  }, []);
  const records = useMemo(() => readResourceRecords(id), [id, revision, visible]);
  const snapshot = readDeviceSnapshot(id);
  const code = getXiaomiDeviceCode(online ? xiaomiDeviceInfo : null, selectedDevice.model);
  const capable = !vivo && isNativeBinSupportedDevice(code);
  const hasModules = !!snapshot?.runtime?.modules.length || records.some(r =>
    r.kind === "canopus_module" || r.officialComponent || r.resourceProfile?.purpose === "extension");
  const hasPacks = !!snapshot?.packs?.length || records.some(r => r.kind === "resource_pack");
  const available = deviceSections(vivo, capable, hasModules, hasPacks);
  const section = useSyncExternalStore(subscribeDeviceSection, () => deviceSection(id, available));
  const [allModules, setAllModules] = useState(false);
  const [detail, setDetail] = useState<{ id: string; key: string } | null>(null);
  const [detected, saveDetection] = useState(() => unknown(id));
  const setDetected = (state: Detection) => saveDetection({ ...state, packView: section === "resource_pack" });
  const [retry, setRetry] = useState(0);
  const [writing, setWriting] = useState(false);
  const [actionNotice, setActionNotice] = useState("");
  const [rebootRequired, setRebootRequired] = useState(false);
  const writingRef = useRef(false);
  const serial = useRef(Promise.resolve());
  const probeCacheRef = useRef<ProbeCache | null>(null);
  const connectedId = connected.current.addr;
  const shouldRead = visible && capable && online && installSheetPhase === "idle" &&
    (section === "extension" || section === "resource_pack" ||
      (section === "app" && hasModules) || !!detail && section === "watchface");
  const wantsPacks = section === "resource_pack" || section === "extension" || section === "watchface";
  const scope = section === "resource_pack";
  const status = detected.id === id && shouldRead && !!detected.packView === scope ? detected : unknown(id);
  const runtime = status.safeRuntime ? runtimeForDisplay(status.safeRuntime, snapshot?.runtime) : snapshot?.runtime;
  const deviceRef = useRef(id);
  const generation = useRef(0);
  useLayoutEffect(() => {
    generation.current++;
    deviceRef.current = id;
    probeCacheRef.current = null;
    setDetail(null);
    setDetected(unknown(id));
    return () => { generation.current++; };
  }, [id, online, visible, connectedId]);
  // 进入配套插件只会暂时隐藏列表，返回时要以原筛选范围恢复滚动位置。
  useLayoutEffect(() => {
    setAllModules(false);
  }, [id, section]);
  useLayoutEffect(() => {
    setActionNotice("");
    setRebootRequired(false);
  }, [id, online]);
  useLayoutEffect(() => {
    const call = invoke;
    if (!call || !shouldRead || writing || !connectedId) {
      setDetected(unknown(id));
      return;
    }
    const cacheKey = `${id}::${connectedId}::${revision}::${retry}`;
    // 结果待核实时，即使同一连接已有旧清单也必须重新读表。
    const checked = scope ? beginPackCheck(connectedId) : undefined;
    const cached = checked ? null : probeCacheRef.current;
    // 同一次连接内刚刚探测过且未检测到 Canopus，或已拿齐所需数据时，切栏直接复用结果，避免反复卡「读取中」。
    if (cached && cached.key === cacheKey) {
      if (cached.absent) {
        setDetected({ ...unknown(id), absent: true });
        return;
      }
      if (cached.runtimeError) {
        setDetected({ ...unknown(id), message: cached.runtimeError, safeRuntime: cached.safeRuntime });
        return;
      }
      if (cached.runtime && (!wantsPacks || !cached.coronaActive || cached.packs || cached.packsError)) {
        const next: Detection = { ...unknown(id), runtime: true, packs: cached.packs };
        if (section === "resource_pack") {
          if (cached.packsError) {
            next.message = cached.packsError;
          } else if (!cached.coronaActive) {
            next.absent = true;
            next.hint = cached.coronaInstalled
              ? "Corona 尚未启用，请在手环启用后刷新。"
              : "尚未安装 Corona，请先安装并启用主题引擎。";
          }
        }
        setDetected(next);
        return;
      }
    }
    let stale = false;
    const current = () => !stale && isActiveConnection(id);
    setDetected({ ...unknown(id), busy: true });
    // 快速切换栏目时让旧读取先退场。设备一次只能处理一个指令。
    serial.current = serial.current.then(async () => {
      if (!current()) return;
      // 排队期间前一个探针可能已完成并写入缓存，先复查一次避免重复超时。
      const latest = probeCacheRef.current;
      if (!checked && latest && latest.key === cacheKey && latest.absent) {
        setDetected({ ...unknown(id), absent: true });
        return;
      }
      const next = unknown(id);
      const markAbsent = () => {
        next.absent = true;
        probeCacheRef.current = {
          key: cacheKey, runtime: false, packs: false, coronaActive: false, coronaInstalled: false, absent: true,
        };
        setDetected(next);
      };
      const startedAt = Date.now();
      let coronaInstalled = false;
      let coronaActive = false;
      try {
        const result = await call("resource_runtime", { deviceAddr: connectedId });
        if (!current()) return;
        if (result && typeof result === "object" && (result as { absent?: unknown }).absent === true) {
          return markAbsent();
        }
        const runtime = parseDeviceRuntime(result);
        if (!runtime) throw new Error("未读到完整的模块清单");
        // 异常启动时手环也可能返回空清单。只有明确正常的清单才能替换快照、清除记录或开放操作。
        if (runtime.safeMode || runtime.errorCode !== 0) {
          const msg = runtime.safeMode ? "手环处于安全模式，请先到扩展页修复。" :
            "扩展管理器运行异常，请在手环上恢复后重试。";
          next.message = msg;
          if (runtime.safeMode) next.safeRuntime = runtime;
          probeCacheRef.current = {
            key: cacheKey, runtime: false, packs: false, coronaActive: false, coronaInstalled: false,
            runtimeError: msg, safeRuntime: next.safeRuntime,
          };
          setDetected(next);
          return;
        }
        saveDeviceResources(id, { runtime, runtimeAt: Date.now() });
        pruneResourceRecords(id, "moduleId", new Set(runtime.modules.map(m => m.moduleId)), startedAt);
        next.runtime = true;
        const corona = runtime.modules.find(m => m.moduleId === "corona");
        coronaInstalled = Boolean(corona);
        coronaActive = Boolean(corona && corona.active === true && corona.enabled === true);
        if (wantsPacks && coronaActive) {
          const packs = parseDevicePacks(await call("resource_packs", { deviceAddr: connectedId }));
          if (!current()) return;
          if (!packs) throw new Error("未读到完整的资源包清单");
          saveDeviceResources(id, { packs, packsAt: Date.now() });
          pruneResourceRecords(id, "themeId", new Set(packs.map(p => p.themeId)), startedAt);
          next.packs = true;
          checked?.();
        } else if (section === "resource_pack") {
          next.absent = true;
          next.hint = coronaInstalled
            ? "Corona 尚未启用，请在手环启用后刷新。"
            : "尚未安装 Corona，请先安装并启用主题引擎。";
        }
        probeCacheRef.current = {
          key: cacheKey, runtime: true, packs: next.packs, coronaActive, coronaInstalled,
        };
      } catch (error) {
        if (!current()) return;
        const raw = String(error);
        if (next.runtime) {
          const msg = "暂时无法读取资源包，请确认 Corona 已启用后刷新。";
          if (section === "resource_pack") next.message = msg;
          probeCacheRef.current = {
            key: cacheKey, runtime: true, packs: false, coronaActive, coronaInstalled, packsError: msg,
          };
        } else if (raw.includes("正在传输")) {
          next.message = "设备正在传输，请稍后点刷新。";
        } else if (!/超时|timeout|timed out|未安装|未启动/i.test(raw)) {
          next.message = section === "resource_pack" ? "资源包读取失败，请检查设备连接后刷新。" : "扩展读取失败，请检查设备连接后刷新。";
        } else {
          // 手环未安装或未启动 Canopus 时不会回包，属正常空态而非应用报错。
          return markAbsent();
        }
      }
      if (current()) setDetected(next);
    });
    return () => { stale = true; };
  }, [id, connectedId, shouldRead, section, wantsPacks, revision, retry, writing]);

  const works = useMemo(() => buildDeviceInventory({
    records, dials, nativeIds: nativeIds.current, apps: quickApps, vivo,
    runtime: snapshot?.runtime, packs: snapshot?.packs,
    runtimeAt: snapshot?.runtimeAt, packsAt: snapshot?.packsAt,
    modulesLive: status.runtime, packsLive: status.packs,
  }), [records, dials, quickApps, nativeIds.current, vivo, snapshot, status.runtime, status.packs]);
  const selected = visible && detail?.id === id ? works.find(work => work.key === detail.key) : undefined;
  const reveal = (work: DeviceWork) => setDetail({ id, key: work.key });
  const close = () => setDetail(null);
  const change = (value: ResourcePurpose) => {
    if (section === value) return;
    setManageEditing(false);
    close();
    selectDeviceSection(id, value);
  };
  const runAction = async (
    work: DeviceWork,
    action: ModuleAction,
    expected?: { version: number; state: number },
  ) => {
    const call = invoke;
    if (!call || !work.mod || runtime?.safeMode || !status.runtime || writingRef.current || status.busy ||
      rebootRequired || !isActiveConnection(id) || id !== deviceRef.current || !connectedId) return;
    writingRef.current = true;
    setWriting(true);
    setActionNotice("");
    close();
    try {
      const result = await call("resource_module_action", {
        deviceAddr: connectedId,
        moduleId: work.mod.moduleId,
        action,
        confirmed: true,
        expectedVersion: expected?.version ?? work.mod.version,
        expectedState: expected?.state ?? work.mod.state,
      });
      if (deviceRef.current !== id || !isActiveConnection(id)) return;
      if (typeof result?.rebootRequired !== "boolean") throw new Error("未收到完整的设备确认");
      if (result.rebootRequired) setRebootRequired(true);
      else showToast("已收到设备回复，正在重新检测", "info");
    } catch (error) {
      if (deviceRef.current === id) setActionNotice(safeMessage(error, "操作结果待确认，请重新检测。"));
    } finally {
      writingRef.current = false;
      setWriting(false);
      setRetry(n => n + 1);
    }
  };
  const readBoot = async () => {
    if (!invoke || !status.runtime || !connectedId || !isActiveConnection(id)) throw new Error();
    const reply = await invoke("resource_boot_persistence", { deviceAddr: connectedId });
    if (typeof reply?.supported !== "boolean" || typeof reply.pinned !== "boolean") throw new Error();
    return reply.supported ? Boolean(reply.pinned) : null;
  };
  const runRepair = async (action: RepairAction) => {
    if (!invoke || writingRef.current || rebootRequired || status.busy || !connectedId ||
      !isActiveConnection(id) || !(action.startsWith("safe_") ? status.safeRuntime : status.runtime)) return;
    const session = generation.current;
    const current = () => session === generation.current && isActiveConnection(id);
    writingRef.current = true;
    setWriting(true);
    setActionNotice("");
    probeCacheRef.current = null;
    try {
      const { command, args } = repairCommand(connectedId, action);
      const result = await invoke(command, args);
      if (!current()) return;
      if (result?.status === "reboot_required") setRebootRequired(true);
      else if (result?.status === "pending") {
        showToast("手环正在处理，稍后自动检测", "info");
        await new Promise(resolve => setTimeout(resolve, 2500));
      } else if (result?.status === "completed") showToast("操作完成，正在重新检测", "success");
      else throw new Error("结果待确认，请重连后重新检测");
    } catch (error) {
      if (current()) setActionNotice(safeMessage(error, "结果待确认，请重连后重新检测"));
    } finally {
      writingRef.current = false;
      setWriting(false);
      if (current()) setRetry(n => n + 1);
    }
  };
  const lastTime = Math.max(snapshot?.updatedAt || 0, snapshot?.runtimeAt || 0, snapshot?.packsAt || 0,
    ...records.map(r => r.updatedAt));
  return {
    section, available, change, works, selected, reveal, close, online, dialsLive, appsLive, vivo,
    runtime, readBoot, runRepair, connectedId,
    status, refresh: () => { probeCacheRef.current = null; setActionNotice(""); setRetry(n => n + 1); },
    allModules, setAllModules, runAction, writing, rebootRequired, capable,
    actionNotice: rebootRequired ? "请重启手环并重新激活 Canopus，重连后再确认结果。" : actionNotice,
    lastTime: recordTime(lastTime, true), snapshot,
    carrier: (dialId: string) => works.find(w => w.dial?.id === dialId),
    quick: (pkg: string) => works.find(w => w.app?.packageName === pkg),
  };
}

export type DeviceResources = ReturnType<typeof useDeviceResources>;
