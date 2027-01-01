import { useEffect, useState } from "react";
import { Watch, CaretRight, ArrowsClockwise, BatteryHigh, HardDrive, Clock, Translate, MusicNotes, Microphone, FileArrowDown, Check, CircleNotch } from "@phosphor-icons/react";
import { useAppCtx } from "../app/AppContext";
import { formatCleanDeviceName, inferDeviceScreen } from "../app/helpers";
import { invoke } from "../tauri";
import { parseStorage } from "../app/deviceStorage";
import { PfButton, PfButtonGroup, PfIconButton } from "../components/Button";

import { BottomSheet, SheetHeader } from "../components/ModalSheet";
import { BoundedScroll, LoadError } from "../components/PageElements";
import { deviceTools, languageName, type ToolKey } from "../app/deviceTools";
import { useTools } from "../app/DeviceToolsContext";
import { Meter, SaveFile, toolCard, toolList, toolName, toolPage, TransferProgress } from "./DeviceToolElements";
import "./DeviceDetailPage.css";

interface StorageInfo { addr: string; free: number; total: number }

export function useDeviceStorage(addr: string | null, active: boolean, busy: { current: boolean }, revision: number) {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!addr || !invoke) { setInfo(null); setLoading(false); return; }
    if (!active) return;
    const inv = invoke;
    let stale = false;
    setLoading(true);
    void (async () => {
      try {
        for (let attempt = 0; attempt < 5 && !stale; attempt++) {
          if (busy.current || (await inv("device_link_state"))?.busy || busy.current) {
            await new Promise(resolve => setTimeout(resolve, 500));
            continue;
          }
          if (stale) return;
          const data = parseStorage(await inv("device_get_data", { addr, dataType: "storage" }));
          if (!stale) setInfo(data ? { addr, ...data } : null);
          break;
        }
      } catch {
        if (!stale) setInfo(null);
      } finally {
        if (!stale) setLoading(false);
      }
    })();
    return () => { stale = true; };
  }, [addr, active, busy, revision]);
  return { storage: info?.addr === addr ? info : null, loading };
}

function capacity(bytes: number) {
  const unit = Math.min(4, Math.max(0, Math.floor(Math.log(bytes || 1) / Math.log(1024))));
  const value = bytes / 1024 ** unit;
  return [Number(value.toFixed(value < 100 ? 1 : 0)), ["B", "KB", "MB", "GB", "TB"][unit]] as const;
}

const labels = {
  syncTime: ["同步时间", Clock], language: ["设置语言", Translate], music: ["手表音乐", MusicNotes],
  recordings: ["手表录音", Microphone], deviceLog: ["导出日志", FileArrowDown],
} as const;

function Tools() {
  const { showToast } = useAppCtx();
  const { target, keys, caps, failure, reload, open, busy, progress, run, receive, log, recordings, saving } = useTools();
  const [sheet, setSheet] = useState<"language" | "deviceLog">();
  const [locale, select] = useState("");
  const [error, setError] = useState("");
  const close = () => { setSheet(undefined); setError(""); select(""); };
  const hasLog = !!log;
  useEffect(() => {
    if (!hasLog || sheet === "language") close();
  }, [target, hasLog]);
  function choose(key: ToolKey) {
    if (key === "music" || key === "recordings") open(key);
    else if (key === "syncTime") void run(key, deviceTools.syncTime, () => showToast("已发送校时请求"));
    else setSheet(key);
  }
  if (!keys.length && !failure && !log && !recordings.length) return null;
  return <>
    <section className="mt-6 space-y-3">
      <h2 className="pf-title ml-1">设备工具</h2>
      {failure && <LoadError message={failure} onRetry={reload} />}
      {keys.length > 0 && <div className="pf-device-grid">
        {keys.map(key => {
          const [name, Icon] = labels[key];
          const processing = busy === key;
          return <button type="button" key={key} aria-label={name}
            disabled={!target || (!!busy && !(processing && key === "deviceLog")) || (key === "deviceLog" && !!log)}
            onClick={() => choose(key)}
            className={toolCard + " pf-device-tool pf-press-card flex flex-wrap gap-x-2 gap-y-3 items-center text-left disabled:opacity-55"}>
            <Icon size={24} weight="duotone" />
            <span className="ml-auto text-[var(--pf-muted)]">
              {processing ? <CircleNotch size={18} className="motion-safe:animate-spin" /> : <CaretRight size={16} />}
            </span>
            <span className="w-full font-medium">{processing ? "处理中" : name}</span>
          </button>;
        })}
      </div>}
      {progress && sheet !== "deviceLog" && <div className={toolCard}><TransferProgress /></div>}
      {log && sheet !== "deviceLog" && <div className={toolCard}><SaveFile pending={log} /></div>}
      {recordings.map(file => <div key={file.file.exportId} className={toolCard}><SaveFile pending={file} /></div>)}
    </section>
    <BottomSheet plainMask open={sheet === "language" && !!target} locked={busy === "language"} onClose={close}>
      <div className="flex flex-col min-h-0 p-4 pt-2 gap-3">
        <SheetHeader onClose={close} disabled={busy === "language"}>设置语言</SheetHeader>
        <BoundedScroll viewportClassName="min-h-0 shrink" className="no-scrollbar divide-y divide-[var(--pf-bd-5)]">
          {caps?.language.locales.map(code => <button type="button" key={code} disabled={!!busy}
            aria-pressed={locale === code} onClick={() => { select(code); setError(""); }}
            className="relative w-full min-h-13 py-3 px-7 text-center text-balance pf-fs-16 pf-press">
            {languageName(code)}{locale === code && <Check size={20} className="absolute right-1 top-1/2 -translate-y-1/2" />}
          </button>)}
        </BoundedScroll>
        {error && <p className="pf-note text-center" role="alert">{error}</p>}
        <PfButtonGroup>
          <PfButton disabled={!locale || !!busy} onClick={() => run("language", t => deviceTools.language(t, locale),
            () => { close(); showToast("已发送语言设置请求"); }, setError)}>{busy ? "发送中" : "确认"}</PfButton>
        </PfButtonGroup>
      </div>
    </BottomSheet>
    <BottomSheet plainMask open={sheet === "deviceLog"} onClose={close} locked={!!saving}>
      <div className="px-5 pt-2 pb-5 space-y-4">
        <SheetHeader onClose={close} disabled={!!saving}>导出日志</SheetHeader>
        {log ? <SaveFile pending={log} /> : busy === "deviceLog" ? <TransferProgress /> : <>
          <p className="pf-note text-center text-balance" role={error ? "alert" : undefined}>
            {error || "日志可能含设备信息，请妥善保管。"}</p>
          <PfButtonGroup columns={2}>
            <PfButton variant="secondary" onClick={close}>取消</PfButton>
            <PfButton onClick={() => receive(undefined, setError)} disabled={!target || !!busy}>{error ? "重试" : "导出"}</PfButton>
          </PfButtonGroup>
        </>}
      </div>
    </BottomSheet>
  </>;
}

export default function DeviceDetailPage() {
  const { selectedDevice: device, isDeviceConnected: online, connected, connectingId, linkRetrying,
    xiaomiDeviceInfo, vivoDeviceInfo, deviceStorage: { storage, loading }, deviceCounts,
    refreshDeviceDetails, openDeviceDrawer, goToDeviceSection } = useAppCtx();
  const { busy, reload } = useTools();
  const model = (online && connected.current.model) || device.model;
  const screen = inferDeviceScreen({ model, name: device.name });
  const info = online ? device.brand === "vivo" ? vivoDeviceInfo : xiaomiDeviceInfo : null;
  const battery = online ? device.battery : null;
  const unavailable = online ? "暂不可用" : "未连接";
  const [refreshing, setRefreshing] = useState(false);
  const fields = [
    ["设备型号", model],
    ["固件版本", info?.firmwareVersion, toolName],
    ["屏幕分辨率", screen && screen.width + " × " + screen.height],
    ["设备代号", online && device.brand !== "vivo" && xiaomiDeviceInfo?.productDevice !== model && xiaomiDeviceInfo?.productDevice],
    ["蓝牙地址", device.id],
  ] as const;
  const free = online && !loading && storage ? capacity(storage.free) : null;
  const status = online ? "已连接" : linkRetrying ? "重连中" : connectingId ? "连接中" : "未连接";
  return <div data-rb="y" data-rb-always="1" className={toolPage}>
    <div className="flex items-center gap-3 py-5">
      <div className="shrink-0 grid place-items-center size-14 rounded-2xl bg-[var(--pf-card)] pf-card-border">
        <Watch size={32} weight="duotone" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="pf-heading text-balance [overflow-wrap:anywhere]">{formatCleanDeviceName(device.name, model)}</h2>
        <div className="pf-note mt-1">{status}</div>
      </div>
      {online ? <PfIconButton aria-label="刷新设备信息" disabled={refreshing || loading || !!busy}
        onClick={async () => { setRefreshing(true); try { await refreshDeviceDetails(); reload(); } finally { setRefreshing(false); } }}>
        <ArrowsClockwise size={22} className={refreshing || loading ? "motion-safe:animate-spin" : ""}/>
      </PfIconButton> : <PfButton size="sm" onClick={openDeviceDrawer}>连接</PfButton>}
    </div>
    <section className="pf-device-grid" aria-label="设备状态">
      <div className={toolCard + " flex flex-col gap-3"}>
        <h3 className="flex items-center gap-2 font-medium"><BatteryHigh size={20} weight="duotone" />电量</h3>
        <div className="pf-heading tabular-nums">{battery == null ? unavailable : battery + "%"}</div>
        {battery != null && <div className="mt-auto"><Meter value={battery} label="电量" /></div>}
      </div>
      <div className={toolCard + " flex flex-col gap-3"}>
        <h3 className="flex items-center gap-2 font-medium"><HardDrive size={20} weight="duotone" />可用空间</h3>
        {free && storage ? <>
          <div>
            <div className="pf-device-amount pf-heading">{free[0]}<span className="pf-fs-14 font-medium">{free[1]}</span></div>
            <div className="pf-note tabular-nums mt-1">共 {capacity(storage.total).join(" ")}</div>
          </div>
          <div className="mt-auto"><Meter value={storage.free / storage.total * 100} label="可用空间" /></div>
        </> : <div className="pf-heading">{online && loading ? "读取中" : unavailable}</div>}
      </div>
    </section>
    <section className="pf-device-grid mt-3" aria-label="快捷管理">
      {(["dials", "apps"] as const).map(key => <button type="button" key={key}
        onClick={() => goToDeviceSection(key)} className={toolCard + " flex items-center gap-2 text-left pf-press-card"}>
        <span className="flex-1">
          <span className="block font-medium">{key === "dials" ? "已装表盘" : "已装快应用"}</span>
          <span className="block mt-1 pf-note tabular-nums">{deviceCounts[key] == null ? unavailable : deviceCounts[key] + " 个"}</span>
        </span>
        <CaretRight size={16} className="text-[var(--pf-muted)]" />
      </button>)}
    </section>
    <Tools />
    <h2 className="mt-6 mb-3 pf-title ml-1">设备信息</h2>
    <section className={toolList}>
      {fields.map(([title, value, scrollName]) => value && <div key={title}
        className={"flex justify-between gap-x-3 gap-y-1 py-4 first:pt-1 last:pb-1 " + (scrollName ? "items-baseline" : "flex-wrap")}>
        <span className="pf-fs-16 shrink-0">{title}</span>
        <span className={"pf-note select-text " + (scrollName || "break-all")}>{value}</span>
      </div>)}
    </section>
  </div>;
}
