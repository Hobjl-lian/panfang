import { PfButton, PfButtonGroup } from "./Button"
import { useEffect, useId, useState } from "react";
import { CaretLeft, CaretRight, CircleNotch, Watch, X } from "@phosphor-icons/react";
import { invoke, type CloudDevice } from "../tauri";
import { formatCleanDeviceName, formatDeviceAddr } from "../app/helpers";
import { BottomSheet } from "./ModalSheet";

interface MiLogDevice {
  name: string;
  model: string;
  mac: string;
  authkey: string;
}

interface MiLogReadResult {
  fileName: string;
  devices: MiLogDevice[];
}

interface BondedWearable {
  name: string;
  addr: string;
}

function toCloudDevices(selected: MiLogDevice[]): CloudDevice[] {
  return selected.map((d, idx) => ({
    name: formatCleanDeviceName(d.name, d.model) || d.name || "小米穿戴设备",
    model: d.model || "",
    mac: d.mac,
    authkey: d.authkey,
    beaconkey: "",
    fwVer: "",
    identifier: `log:${d.mac || idx}`,
    status: 1,
  }));
}

export function MiLogConnectSheet({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (devices: CloudDevice[]) => void;
}) {
  const titleId = useId();
  const [openedFitness, setOpenedFitness] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canRepickDir, setCanRepickDir] = useState(false);

  // 仅当极端情况（日志所有设备都缺 MAC 且无法自动唯一匹配已配对穿戴蓝牙）才进入兜底子视图
  const [fallbackDevices, setFallbackDevices] = useState<MiLogDevice[]>([]);
  const [pendingKeyDev, setPendingKeyDev] = useState<MiLogDevice | null>(null);
  const [wearableBtList, setWearableBtList] = useState<BondedWearable[]>([]);

  useEffect(() => {
    if (!open) {
      setOpenedFitness(false);
      setReading(false);
      setError(null);
      setCanRepickDir(false);
      setFallbackDevices([]);
      setPendingKeyDev(null);
      setWearableBtList([]);
    }
  }, [open]);

  const finishImport = (selected: MiLogDevice[]) => {
    onImported(toCloudDevices(selected));
    onClose();
  };

  const handleOpenMiFitness = async () => {
    setError(null);
    if (!invoke) return;
    try {
      await invoke("xiaomi_open_mi_fitness");
      setOpenedFitness(true);
    } catch (err) {
      setError(String(err).replace(/^Error:\s*/, "") || "未检测到小米运动健康");
    }
  };

  const handleRecognize = async (forcePick = false) => {
    if (reading) return;
    setError(null);
    setCanRepickDir(false);
    setFallbackDevices([]);
    setPendingKeyDev(null);
    setWearableBtList([]);
    setReading(true);

    try {
      if (!invoke) {
        setError("请在手机端使用识别手环功能");
        return;
      }

      // 先静默确保蓝牙权限，这样后端读取日志时就能直接结合系统已配对的小米穿戴蓝牙自动补全 MAC
      const btGranted = (await invoke("device_ensure_bt_permissions").catch(() => true)) as boolean;

      const res = (await invoke("xiaomi_read_log_keys", { forcePick })) as MiLogReadResult;
      const list = Array.isArray(res?.devices) ? res.devices : [];
      if (list.length === 0) {
        setCanRepickDir(true);
        setError("没在日志里找到手环信息，请先在小米运动健康连一次手环后再导出日志");
        return;
      }

      // 优先直接把所有已经拿到完整 MAC 的设备导入，立刻跳入统一的「选择设备」整页
      const ready = list.filter(d => !!d.mac?.trim());
      if (ready.length > 0) {
        finishImport(ready);
        return;
      }

      // 极端兜底：日志里的 MAC 全部缺失且后端未能自动唯一匹配
      if (btGranted === false) {
        setError("日志未包含蓝牙地址，请允许「附近的设备」蓝牙权限后重试");
        return;
      }

      const btList = ((await invoke("xiaomi_list_bonded_bt").catch(() => [])) as BondedWearable[] | null) ?? [];
      const validBt = btList.filter(item => !!item?.addr);

      // 如果过滤后的小米穿戴蓝牙只有 1 台且日志也只有 1 台，直接自动绑定进设备列表
      if (list.length === 1 && validBt.length === 1) {
        finishImport([
          {
            ...list[0],
            name: list[0].name || validBt[0].name || "小米穿戴设备",
            mac: validBt[0].addr,
          },
        ]);
        return;
      }

      if (validBt.length === 0) {
        setCanRepickDir(true);
        setError("日志未包含手环蓝牙地址，且本机未找到已配对的小米手环，请先确认手机蓝牙已开启并配对手环");
        return;
      }

      setWearableBtList(validBt);
      if (list.length === 1) {
        setPendingKeyDev(list[0]);
      } else {
        setFallbackDevices(list);
      }
    } catch (err) {
      const msg = String(err).replace(/^Error:\s*/, "") || "读取导出日志失败";
      if (!msg.includes("已取消")) {
        setCanRepickDir(true);
        setError(msg);
      }
    } finally {
      setReading(false);
    }
  };

  const inFallbackStep = Boolean(pendingKeyDev) || fallbackDevices.length > 0;

  return (
    <BottomSheet open={open} onClose={onClose} zIndexClass="z-[135]" maxWidthClass="max-w-md" labelledBy={titleId}>
      <div className="px-5 pt-5 pb-5 safe-bottom max-h-[82vh] overflow-y-auto no-scrollbar">
        {/* 顶栏：统一左对齐标题 + 轻量关闭钮；兜底子视图展示返回钮 */}
        <div className="flex items-center justify-between gap-3 px-0.5 mb-4">
          {inFallbackStep ? (
            <button
              type="button"
              onClick={() => {
                if (pendingKeyDev && fallbackDevices.length > 1) {
                  setPendingKeyDev(null);
                } else {
                  setPendingKeyDev(null);
                  setFallbackDevices([]);
                }
              }}
              aria-label="返回"
              className="size-11 -ml-1 shrink-0 rounded-full flex items-center justify-center text-[var(--pf-i-75)] hover:bg-[var(--pf-bg-5)] pf-press cursor-pointer"
            >
              <CaretLeft className="w-5 h-5" weight="bold" />
            </button>
          ) : null}

          <h2 id={titleId} className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight truncate flex-1">
            {pendingKeyDev
              ? "选择对应手环"
              : fallbackDevices.length > 0
                ? "选择手环"
                : "导入手环 Key"}
          </h2>

          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="size-11 shrink-0 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-55)] flex items-center justify-center pf-press cursor-pointer"
          >
            <X className="w-4 h-4" weight="bold" />
          </button>
        </div>

        {/* 主视图：两步精炼单行引导（同心圆角）+ 清晰主次胶囊按钮 */}
        {!inFallbackStep && (
          <>
            <div className="rounded-2xl bg-[var(--pf-page)] px-4 py-3.5">
              <div className="flex items-start gap-3">
                <span className="w-5 h-5 mt-0.5 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-12 font-semibold flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="min-w-0 flex-1">
                  <p className="pf-fs-15 font-semibold text-[var(--pf-ink)] leading-snug">
                    导出运动健康日志
                  </p>
                  <p className="pf-note mt-1">
                    在「我的 → 关于」连点顶部图标 5 次
                  </p>
                </div>
              </div>

              <div className="h-px bg-[var(--pf-bd-5)] my-3 ml-8" />

              <div className="flex items-start gap-3">
                <span className="w-5 h-5 mt-0.5 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-12 font-semibold flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="min-w-0 flex-1">
                  <p className="pf-fs-15 font-semibold text-[var(--pf-ink)] leading-snug">
                    回到盘坊识别手环
                  </p>
                  <p className="pf-note mt-1">
                    首次授权请选择「使用此文件夹」
                  </p>
                </div>
              </div>
            </div>

            <PfButtonGroup className="mt-4">
              <PfButton aria-label="打开小米运动健康" variant={openedFitness ? "secondary" : "primary"} disabled={reading} onClick={() => void handleOpenMiFitness()}>
                打开
              </PfButton>
              <PfButton variant={openedFitness ? "primary" : "secondary"} disabled={reading} onClick={() => void handleRecognize(false)}>
                {reading && <CircleNotch className="animate-spin" />}
                {reading ? "识别中" : "识别"}
              </PfButton>
            </PfButtonGroup>

            {error && (
              <div className="mt-4 text-center space-y-1">
                <p role="alert" className="pf-fs-13 font-medium text-[var(--pf-danger)] leading-relaxed">
                  {error}
                </p>
                {canRepickDir && (
                  <button aria-label="重新选择日志文件夹"
                    type="button"
                    disabled={reading}
                    onClick={() => void handleRecognize(true)}
                    className="min-h-[40px] px-3 inline-flex items-center justify-center pf-fs-13 font-medium text-[var(--pf-primary)] whitespace-nowrap active:opacity-60 disabled:opacity-40 cursor-pointer"
                  >
                    换目录
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* 极端兜底子视图 1：多台缺 MAC 的日志设备 */}
        {!pendingKeyDev && fallbackDevices.length > 0 && (
          <div className="space-y-2.5">
            <p className="pf-note [overflow-wrap:anywhere] mb-3">
              日志未记录蓝牙地址，先选择要导入的设备
            </p>
            {fallbackDevices.map(dev => {
              const title = formatCleanDeviceName(dev.name, dev.model) || dev.name || "小米穿戴设备";
              return (
                <button
                  key={`${dev.authkey}-${dev.mac}`}
                  type="button"
                  onClick={() => setPendingKeyDev(dev)}
                  className="w-full rounded-2xl bg-[var(--pf-page)] px-4 py-3.5 flex items-center gap-3 text-left pf-press-card cursor-pointer"
                >
                  <div className="w-10 h-10 shrink-0 rounded-xl bg-[var(--pf-card)] text-[var(--pf-i-60)] flex items-center justify-center">
                    <Watch className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] [overflow-wrap:anywhere] tracking-tight">
                      {title}
                    </p>
                    <p className="pf-meta mt-0.5 [overflow-wrap:anywhere]">
                      关联已配对的手环
                    </p>
                  </div>
                  <CaretRight className="w-4 h-4 shrink-0 text-[var(--pf-i-25)]" />
                </button>
              );
            })}
          </div>
        )}

        {/* 极端兜底子视图 2：仅列出过滤后的小米/红米穿戴蓝牙设备 */}
        {pendingKeyDev && (
          <div className="space-y-2.5">
            <p className="pf-note [overflow-wrap:anywhere] mb-3">
              为「{formatCleanDeviceName(pendingKeyDev.name, pendingKeyDev.model) || pendingKeyDev.name || "手环"}」选择对应的小米穿戴蓝牙
            </p>
            {wearableBtList.map(bt => (
              <button
                key={bt.addr}
                type="button"
                onClick={() =>
                  finishImport([
                    {
                      ...pendingKeyDev,
                      name: pendingKeyDev.name && pendingKeyDev.name !== "小米穿戴设备"
                        ? pendingKeyDev.name
                        : bt.name || "小米穿戴设备",
                      mac: bt.addr,
                    },
                  ])
                }
                className="w-full rounded-2xl bg-[var(--pf-page)] px-4 py-3.5 flex items-center gap-3 text-left pf-press-card cursor-pointer"
              >
                <div className="w-10 h-10 shrink-0 rounded-xl bg-[var(--pf-card)] text-[var(--pf-primary)] flex items-center justify-center">
                  <Watch className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="pf-fs-16 font-semibold text-[var(--pf-ink)] [overflow-wrap:anywhere] tracking-tight">
                    {formatCleanDeviceName(bt.name) || bt.name || "小米穿戴设备"}
                  </p>
                  <p className="pf-meta mt-0.5 [overflow-wrap:anywhere]">
                    {formatDeviceAddr(bt.addr) || bt.addr}
                  </p>
                </div>
                <CaretRight className="w-4 h-4 shrink-0 text-[var(--pf-i-25)]" />
              </button>
            ))}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
