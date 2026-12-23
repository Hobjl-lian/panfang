import { useEffect, useState } from "react";
import { Watch, CaretRight, ArrowsClockwise } from "@phosphor-icons/react";
import { useAppCtx } from "../app/AppContext";
import { formatCleanDeviceName, inferDeviceScreen } from "../app/helpers";
import { formatBytes, invoke } from "../tauri";
import { parseStorage } from "../app/deviceStorage";
import { PfButton } from "../components/Button";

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

const card = "bg-[var(--pf-card)] pf-card-border rounded-3xl px-4";
function Meter({ title, value, percentage }: { title: string; value: string; percentage?: number }) {
  return <div>
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
      <span className="pf-fs-15 font-medium">{title}</span>
      <span className="pf-fs-14 text-[var(--pf-i-65)] tabular-nums">{value}</span>
    </div>
    {percentage != null && <div className="mt-2 h-1.5 bg-[var(--pf-bg-7)] rounded-full overflow-hidden">
      <div className="h-full rounded-full bg-[var(--pf-primary-solid)]" style={{ width: Math.min(100, Math.max(0, percentage)) + "%" }} />
    </div>}
  </div>;
}

export default function DeviceDetailPage() {
  const { selectedDevice: device, isDeviceConnected: online, connected, connectingId, linkRetrying,
    xiaomiDeviceInfo, vivoDeviceInfo, deviceStorage: { storage, loading }, deviceCounts,
    refreshDeviceDetails, openDeviceDrawer, goToDeviceSection } = useAppCtx();
  const model = connected.current.model || device.model;
  const screen = inferDeviceScreen({ model, name: device.name });
  const info = online ? device.brand === "vivo" ? vivoDeviceInfo : xiaomiDeviceInfo : null;
  const battery = online ? device.battery : null;
  const unavailable = online ? "暂不可用" : "未连接";
  const [refreshing, setRefreshing] = useState(false);
  const fields = [
    ["设备型号", model],
    ["固件版本", info?.firmwareVersion],
    ["屏幕分辨率", screen && screen.width + " × " + screen.height],
    ["设备代号", online && device.brand !== "vivo" && xiaomiDeviceInfo?.productDevice !== model && xiaomiDeviceInfo?.productDevice],
    ["蓝牙地址", device.id],
  ];
  return <div data-rb="y" data-rb-always="1" className="flex-1 overflow-y-auto no-scrollbar pf-gutter subpage-top pb-10 text-[var(--pf-ink)]">
    <div className="flex items-center gap-3 px-1 py-5">
      <div className="shrink-0 grid place-items-center size-14 rounded-2xl bg-[var(--pf-card)] text-[var(--pf-primary)]">
        <Watch size={32} weight="duotone" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="pf-fs-20 font-semibold break-words">{formatCleanDeviceName(device.name, model)}</h2>
        <div className="pf-note mt-1">{online ? "已连接" : linkRetrying ? "重连中" : connectingId ? "连接中" : "未连接"}</div>
      </div>
      {online ? <button type="button" aria-label="刷新设备信息" disabled={refreshing || loading}
        className="grid size-11 place-items-center rounded-full text-[var(--pf-primary)] pf-press"
        onClick={async () => { setRefreshing(true); try { await refreshDeviceDetails(); } finally { setRefreshing(false); } }}>
        <ArrowsClockwise size={22} className={refreshing || loading ? "animate-spin" : ""}/>
      </button> : <PfButton size="sm" onClick={openDeviceDrawer}>连接</PfButton>}
    </div>
    <section className={card + " py-5 space-y-5"}>
      <Meter title="电量" value={battery == null ? unavailable : battery + "%"} percentage={battery ?? undefined}/>
      <Meter title="可用空间" value={storage ? formatBytes(storage.free) + " / " + formatBytes(storage.total) : loading ? "读取中" : unavailable}
        percentage={storage ? storage.free / storage.total * 100 : undefined}/>
    </section>
    <section className={card + " mt-4 divide-y divide-[var(--pf-bd-5)]"}>
      {(["dials", "apps"] as const).map(key => <button type="button" key={key}
        onClick={() => goToDeviceSection(key)} className="w-full flex items-center gap-1 min-h-14 py-3 pf-press">
        <span className="mr-auto pf-fs-15 font-medium">{key === "dials" ? "已装表盘" : "已装快应用"}</span>
        <span className="pf-note">{deviceCounts[key] == null ? unavailable : deviceCounts[key] + " 个"}</span>
        <CaretRight size={16} className="text-[var(--pf-i-50)]" />
      </button>)}
    </section>
    <section className={card + " mt-4 divide-y divide-[var(--pf-bd-5)]"}>
      {fields.map(([title, value]) => value && <div key={String(title)} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-4">
        <span className="pf-fs-15">{title}</span><span className="pf-note select-text break-all">{value}</span>
      </div>)}
    </section>
  </div>;
}
