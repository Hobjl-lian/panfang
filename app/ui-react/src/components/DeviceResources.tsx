import { ArrowsClockwise, CaretDown, CaretRight, WarningCircle, Wrench } from "@phosphor-icons/react";
import { SelectionMarker } from "./SelectionMarker";
import { EmptyState, LoadingState } from "./PageElements";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { confirmSupplementByUser, supplementStatus } from "../app/resourceRecords";
import { useAppCtx } from "../app/AppContext";
import { affectedWorks, type DeviceWork } from "../app/deviceInventory";
import { moduleAction, moduleStatus, recordTime, type RepairAction } from "../app/deviceSections";
import { packReloadGuide, packUpdateGuide, resourceInstructions, resourcePurposeLabels } from "../app/resourceProfile";
import type { DeviceResources, ModuleAction } from "../app/useDeviceResources";
import { motionList } from "../hooks/listMotion";
import { PfButton, PfButtonGroup, PfListActions, PfSwitch, PfTextButton } from "./Button";
import { BottomSheet, ConfirmDialog, SheetHeader } from "./ModalSheet";

export function DeviceSections({ model }: { model: DeviceResources }) {
  return (
    <div className="pf-segments flex gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)] mb-4"
      role="group" aria-label="设备资源分类">
      <SelectionMarker selected={model.section} options={model.available} />
      {model.available.map(value => {
        const active = value === model.section;
        return <button key={value} type="button" aria-pressed={active} onClick={() => model.change(value)}
          className={`relative flex-1 min-h-9 rounded-full pf-fs-14 cursor-pointer whitespace-nowrap after:absolute after:inset-x-0 after:-inset-y-1 ${
            active ? "text-[var(--pf-ink)]" : "text-[var(--pf-muted)] font-medium"
          }`}>
          {resourcePurposeLabels[value]}
        </button>;
      })}
    </div>
  );
}

function workStatus(work: DeviceWork, model: DeviceResources) {
  if (work.record?.stage === "supplement") return supplementStatus(work.record);
  if (work.kind === "resource_pack") return model.status.packs ? "已导入" : "上次已导入";
  if (work.mod || work.kind === "canopus_module") {
    if (model.rebootRequired) return "重启后重新检测";
    return model.status.runtime ? moduleStatus(work.mod) : "上次记录";
  }
  if (work.component === "canopus") return model.status.runtime ? "已连接" : "激活表盘";
  if (work.dial) return !model.dialsLive ? "上次记录" : work.dial.isCurrent ? "使用中" : "原生应用";
  return model.appsLive ? "快应用" : "上次记录";
}

function ResourceGroup({ title, rows, model, refresh, children }: { title: string; rows: DeviceWork[]; model: DeviceResources; refresh?: boolean; children?: React.ReactNode }) {
  if (!rows.length && model.section !== "app") return null;
  return <section data-device-apps={model.section === "app" ? "" : undefined} data-tab-list="" ref={motionList} className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden mb-4">
    <div className="px-4 py-3 flex items-center justify-between gap-2">
      <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)]">{title}</h3>
      {refresh && <RefreshResources model={model} />}
    </div>
    {rows.map(work => (
      <div key={work.key} className="px-4 py-3 flex items-center gap-3 border-t border-[var(--pf-bd-5)]">
        <div className="min-w-0 flex-1">
          <div className="pf-fs-14 font-semibold text-[var(--pf-ink)] pf-scroll-name no-scrollbar">{work.name}</div>
          <div className="pf-meta mt-0.5 flex flex-wrap gap-x-2">
            <span>{workStatus(work, model)}</span>
            {work.version && <span className="pf-scroll-name no-scrollbar">v{work.version}</span>}
          </div>
        </div>
        <PfListActions name={work.name} label={work.kind === "resource_pack" || !model.online ? "查看" : "管理"}
          onAction={() => model.reveal(work)} />
      </div>
    ))}
    {children}
  </section>;
}

function RefreshResources({ model }: { model: DeviceResources }) {
  if (!model.online || !model.capable) return null;
  return <PfButton size="xs" variant="secondary" disabled={model.status.busy || model.writing}
    onClick={model.refresh}>{model.status.busy ? "读取中" : model.writing ? "处理中" : "刷新"}</PfButton>;
}

const repairs = {
  safe_disable_all: ["停用全部模块并退出", "退出安全模式并停用全部模块。已安装的模块会保留。", "停用", "停用全部模块，保留安装。"],
  safe_keep: ["保持状态重试", "按原设置启动。故障未消除时会再进安全模式。", "重试", "按原设置重试，可能再进安全模式。"],
  safe_rollback_all: ["回退上一版并退出", "仅回退有旧版的模块。其余不变，随后退出安全模式。", "回退", "仅回退有旧版的模块。"],
  scan: ["重新扫描模块", "重新扫描并更新模块清单。", "扫描"],
  pin: ["开启开机自动保持", "开机后自动运行管理器。已停用的模块保持停用。", "开启"],
  unpin: ["关闭开机自动保持", "下次开机后可能需要手动激活扩展管理器。", "关闭"],
} as const;

function ExtensionRepair({ model }: { model: DeviceResources }) {
  const { status, runRepair, readBoot } = model;
  const safe = !!status.safeRuntime;
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<RepairAction>();
  const [boot, setBoot] = useState<boolean | null | "loading" | "failed">("loading");
  const [retry, setRetry] = useState(0);
  useLayoutEffect(() => {
    if (!open || !status.runtime || safe) return;
    let stale = false;
    setBoot("loading");
    void readBoot().then(value => { if (!stale) setBoot(value); },
      () => { if (!stale) setBoot("failed"); });
    return () => { stale = true; };
  }, [open, status.runtime, safe, retry]);
  const close = () => { setOpen(false); setAsk(undefined); };
  const disabled = model.writing || model.rebootRequired || status.busy;
  const confirmation = ask && repairs[ask];
  return <>
    {safe ? <section role="alert" className="bg-[var(--pf-card)] rounded-3xl p-4 mb-4">
      <h3 className="flex items-center gap-2 pf-fs-16 font-semibold"><WarningCircle aria-hidden="true" size={22} />手环处于安全模式</h3>
      <p className="pf-note mt-2">模块操作已暂停，请先修复。</p>
      <PfButton fullWidth className="mt-3" disabled={disabled} onClick={() => setOpen(true)}>立即修复</PfButton>
    </section> : <div className="flex justify-end mb-3">
      <PfButton size="sm" variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>
        <Wrench aria-hidden="true" />扩展修复
      </PfButton>
    </div>}
    {typeof document !== "undefined" && createPortal(<>
      <BottomSheet plainMask open={open && !ask} onClose={close}>
        <section className="px-5 pt-3 pb-5 text-center text-balance [overflow-wrap:anywhere]">
          <div className="mb-4"><SheetHeader onClose={close}>扩展修复</SheetHeader></div>
          {safe ? <div className="space-y-4">
            {(["safe_disable_all", "safe_keep", "safe_rollback_all"] as const).map(action =>
              <div key={action} className="flex items-center gap-3">
                <p className="pf-note flex-1 text-balance">{repairs[action][3]}</p>
                <PfButton variant={action === "safe_disable_all" ? "primary" : action === "safe_keep" ? "secondary" : "danger-soft"}
                  onClick={() => setAsk(action)}>{repairs[action][2]}</PfButton>
              </div>)}
          </div> : status.runtime ? <>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-2 items-center mb-4">
              <span className="pf-fs-16 whitespace-nowrap">开机自动保持</span>
              {typeof boot === "boolean" ? <PfSwitch label="开机自动保持" checked={boot}
                onChange={value => setAsk(value ? "pin" : "unpin")} />
                : boot === "failed" ? <div className="flex w-full justify-center items-center gap-2">
                  <span className="pf-note">读取失败</span>
                  <PfButton size="xs" variant="secondary" onClick={() => setRetry(n => n + 1)}>重试</PfButton>
                </div> : <span role="status" className="pf-note">{boot === null ? "暂不支持" : "读取中"}</span>}
            </div>
            <p className="pf-note mb-3">重新查找并更新模块清单。</p>
            <PfButton fullWidth onClick={() => setAsk("scan")}><ArrowsClockwise aria-hidden="true" />扫描</PfButton>
          </> : <>
            <p className="pf-note mb-4">{status.message || "未检测到管理器。请在手环激活后重试。"}</p>
            <PfButton fullWidth onClick={() => { close(); model.refresh(); }}>重新检测</PfButton>
          </>}
        </section>
      </BottomSheet>
      <ConfirmDialog open={!!ask} title={confirmation ? confirmation[0] + "？" : ""}
        description={confirmation?.[1]} confirmLabel={confirmation?.[2]}
        danger={ask === "safe_disable_all" || ask === "safe_rollback_all"}
        onCancel={() => setAsk(undefined)}
        onConfirm={() => { close(); if (ask) void runRepair(ask); }} />
    </>, document.body)}
  </>;
}

export function DeviceWorkList({ model, children }: { model: DeviceResources; children?: React.ReactNode }) {
  const { section, status, works, online, snapshot } = model;
  if (section === "watchface") return null;
  const extensions = section === "extension";
  const packs = section === "resource_pack";
  const moduleRows = works.filter(w => w.kind === "canopus_module");
  const showModuleFilter = extensions && moduleRows.length > 0;
  const all = showModuleFilter && model.allModules;
  const rows = works.filter(w => all ? w.kind === "canopus_module" : w.purpose === section && (!w.app || extensions));
  const showDetection = extensions || packs || rows.some(w => w.kind === "canopus_module");
  const live = packs ? status.packs : status.runtime;
  const last = recordTime(packs ? snapshot?.packsAt : snapshot?.runtimeAt);
  const absent = online && status.absent;
  const safe = extensions && !!status.safeRuntime;
  const failure = online && !absent && !safe ? status.message : "";
  const emptyTitle = !online ? "暂无历史记录" :
    !absent && !live ? "读取失败" : packs ? "暂无资源包" : all ? "暂无模块" : "暂无扩展";
  const emptyHint = !online ? "连接设备后可重新读取。" :
    !absent ? "" : packs ? status.hint || "需先在设备安装并启用主题引擎（Corona）后使用。" :
    "未检测到已运行的扩展环境；如已安装 Canopus，请在手环激活后刷新。";
  const showEmptyCard = !safe && !rows.length && section !== "app" && (extensions || packs);
  return <>
    {extensions && online && !model.vivo &&
      <ExtensionRepair key={model.connectedId + ":" + safe} model={model} />}
    {safe && !rows.length && !showModuleFilter && <div className="mb-3 flex justify-end"><RefreshResources model={model} /></div>}
    {showDetection && <>
      {showModuleFilter && <div className="flex flex-wrap items-center justify-between gap-2 px-1 mb-3">
        <div role="group" aria-label="扩展列表范围"
          className="pf-segments flex gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)]">
          <SelectionMarker selected={String(all)} options={["purpose", "all"]} />
          {["按用途显示", "全部模块"].map((title, i) =>
            <button key={title} type="button" aria-pressed={all === !!i} onClick={() => model.setAllModules(!!i)}
              className={"min-h-9 rounded-full px-3 pf-fs-13 font-medium transition-colors " +
                (all === !!i ? "text-[var(--pf-ink)]" : "text-[var(--pf-muted)]")}>
              {title}
            </button>)}
        </div>
        <RefreshResources model={model} />
      </div>}
      {!showEmptyCard && (model.actionNotice || failure || absent || (!live && last)) && (
        <div role="status" className="pf-note px-1 mb-3 [overflow-wrap:anywhere]">
          {model.actionNotice && <p>{model.actionNotice}</p>}
          {failure && <p>{failure}</p>}
          {absent && <p>{status.hint || "未检测到正在运行的扩展环境。"}当前显示上次记录。</p>}
          {!live && last && <p>上次记录 {last}</p>}
        </div>
      )}
      {showEmptyCard && (status.busy || model.writing ? (
        <LoadingState label={model.writing ? "手环正在处理…" : packs ? "正在读取资源包…" : "正在检测手环扩展环境…"} />
      ) : (
        <EmptyState title={failure || emptyTitle} note={
          [emptyHint, model.actionNotice, online && !live && last && "上次读取 " + last]
            .filter(Boolean).join(" ")
        }>
          {online && model.capable && !showModuleFilter && <RefreshResources model={model} />}
        </EmptyState>
      ))}
    </>}
    {all ? <ResourceGroup title="全部模块" rows={rows} model={model} /> : <>
      {extensions && <ResourceGroup title="运行环境" refresh={!showModuleFilter && showDetection && !rows.some(w => !w.component)} rows={rows.filter(w => !!w.component)} model={model} />}
      <ResourceGroup title={extensions ? "系统增强" : packs ? "我的资源包" : "应用"}
        refresh={!showModuleFilter && showDetection} rows={extensions ? rows.filter(w => !w.component) : rows} model={model}>{children}</ResourceGroup>
    </>}
  </>;
}

const actionLabels = { enable: "启用", activate: "激活", disable: "停用", remove: "移除" } as const;

export function DeviceWorkDetails({ model }: { model: DeviceResources }) {
  const { handleSetCurrentDial, requestUninstallDial, setUninstallConfirmApp,
    launchingQuickAppPkg, openQuickApp, uninstallingQuickAppPkg,
    selectedDevice, showToast, paidSupplement, openLinkedEditor, editorFor, requiredPluginForApp, openRequiredAppPlugin, openMarketPluginDetail } = useAppCtx();
  const work = model.selected;
  const [pending, setPending] = useState<{ key: string; action: ModuleAction; version: number; state: number } | null>(null);
  const action =
    pending && pending.key === work?.key && work?.mod &&
    pending.version === work.mod.version && pending.state === work.mod.state
      ? pending.action
      : undefined;
  const { close } = model;
  const key = work?.key;
  useLayoutEffect(() => {
    setPending(null);
  }, [key]);
  const dial = work?.dial;
  const app = work?.app;
  const opening = !!app && launchingQuickAppPkg === app.packageName;
  const removing = !!app && uninstallingQuickAppPkg === app.packageName;
  const mod = work?.mod;
  const toggle = moduleAction(mod);
  const canWrite = model.status.runtime && !model.status.busy && !model.writing &&
    !model.rebootRequired && !model.runtime?.safeMode && toggle;
  const impacted = work ? affectedWorks(work, model.works) : [];
  const warning = impacted.length ? "可能影响" + impacted.map(name => "「" + name + "」").join("、") + "。" :
    work?.component === "canopus" ? "其他模块和主题可能无法使用。" :
      work?.component === "corona" ? "已应用的主题可能无法使用。" : "";
  const profile = work?.record?.resourceProfile;
  const pluginId = work?.record?.pluginId;
  const paid = !!work?.record?.paidSupplement;
  const manual = !paid && !!work?.record?.supplementConfirmedByUserAt;
  const supplement = work?.record?.stage === "supplement" && !manual;
  const plugin = dial ? editorFor("dial", dial.id) : app ? editorFor("app", app.packageName) : null;
  const required = app && !plugin ? requiredPluginForApp(app.packageName) : null;
  const ask = (value: ModuleAction) => {
    if (key && mod) setPending({ key, action: value, version: mod.version, state: mod.state });
  };
  return createPortal(<>
    <BottomSheet open={!!work && !action} plainMask onClose={close}>
      {work && <section className="px-5 pt-3 pb-5 text-center text-balance [overflow-wrap:anywhere]">
        <SheetHeader onClose={close}><span className="block pf-scroll-name pf-confirm-name no-scrollbar">{work.name}</span></SheetHeader>
        <div className="flex items-center justify-center flex-wrap gap-x-2">
          <p className="pf-note">{workStatus(work, model)}{work.version && "　v" + work.version}</p>
          {!paid && work.record?.stage === "supplement" && <PfTextButton onClick={() => {
            if (!work.record || !confirmSupplementByUser(selectedDevice.id, work.record, !manual)) {
              showToast("记录已变化或无法保存，请重新查看", "error");
            }
          }}>{manual ? "撤销确认" : "我已完成"}</PfTextButton>}
        </div>
        <div className="mt-4 pf-note space-y-2">
          {work.kind === "resource_pack" ? <>
            <p>{packReloadGuide}</p>
            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1.5 py-3 text-[var(--pf-primary)] [&::-webkit-details-marker]:hidden">
                使用帮助<CaretDown aria-hidden="true" className="size-4 group-open:rotate-180 motion-safe:transition-transform" />
              </summary>
              {work.pack && <p>{packUpdateGuide}之后可在手环的 Corona 中删除资源包。</p>}
              {profile?.impact && <p>{profile.impact}</p>}
              <p>{profile?.restore || "恢复默认主题时，将系统资源排在首位并重载。"}</p>
            </details>
          </> : work.component === "corona" ? <>
            <p>管理手环主题和资源包</p>
            {model.status.runtime && moduleStatus(mod) !== "运行中" && <p>请在手环启用 Corona 后刷新。</p>}
            {model.available.includes("resource_pack") && <PfTextButton onClick={() => model.change("resource_pack")}>
              查看资源包<CaretRight aria-hidden="true" className="size-4" />
            </PfTextButton>}
          </> : <>
            {(model.status.runtime && mod && moduleStatus(mod) === "运行中"
              ? profile?.entries || [] : resourceInstructions({ kind: work.kind, resourceProfile: profile })).map(line => <p key={line}>{line}</p>)}
            {work.component === "canopus" && !model.status.runtime && <p>在手环切到激活表盘，点 Run 启动 Canopus。</p>}
            {profile?.impact && <p>{profile.impact}</p>}
            {profile?.restore && <p>{profile.restore}</p>}
          </>}
          {profile?.pluginFeature && <p>{profile.pluginFeature}</p>}
          {supplement && <p>{paid ? "补传前会联网核对已购权益。" : "缺少素材时，请用配套插件补传。"}</p>}
          {manual && <p>尚未收到设备回执。</p>}
          {supplement && !plugin && !required && !pluginId && <p>原插件信息不完整，请在「插件」中查找配套工具。</p>}
          {impacted.length > 0 && <p>关联 {impacted.length} 个{work.component === "corona" ? "资源包" : "作品"}</p>}
          {!model.online && <p>连接设备并重新检测后才能操作。</p>}
          {model.online && model.rebootRequired && <p>{model.actionNotice}</p>}
          {model.online && !model.rebootRequired && work.kind === "canopus_module" && !canWrite &&
            <p>{model.status.safeRuntime ? "手环处于安全模式，请到「扩展」中修复。" : "请在手环的 Canopus 管理器中查看模块。"}</p>}
        </div>
        {dial && model.dialsLive && <PfButtonGroup columns={dial.isCurrent ? 1 : 2} className="mt-5">
          {!dial.isCurrent && <PfButton variant="primary-soft" onClick={() => { close(); handleSetCurrentDial(dial); }}>去激活</PfButton>}
          <PfButton variant="danger-soft" onClick={() => { close(); requestUninstallDial(dial); }}>卸载</PfButton>
        </PfButtonGroup>}
        {app && model.appsLive && <PfButtonGroup columns={model.vivo ? 1 : 2} className="mt-5">
          {!model.vivo && <PfButton variant="primary-soft" disabled={!!launchingQuickAppPkg || !!uninstallingQuickAppPkg}
            onClick={() => void openQuickApp(app)}>{opening ? "打开中" : "打开"}</PfButton>}
          <PfButton variant="danger-soft" disabled={opening || removing}
            onClick={() => { close(); setUninstallConfirmApp(app); }}>卸载</PfButton>
        </PfButtonGroup>}
        {model.online && (plugin || (required && app) || pluginId) && <PfButton fullWidth className="mt-3" onClick={() => {
          close();
          if (paid && work.record && supplement) void paidSupplement.transfer(work.record, model.rebootRequired);
          else if (plugin) void openLinkedEditor(plugin);
          else if (required && app) void openRequiredAppPlugin(app, required);
          else if (pluginId) openMarketPluginDetail(pluginId, undefined, work.name);
        }}>{supplement ? "补传素材" : "打开插件"}</PfButton>}
        {canWrite && <PfButtonGroup columns={2} className="mt-5">
          <PfButton variant="secondary" onClick={() => ask(toggle)}>
            {actionLabels[toggle]}
          </PfButton>
          <PfButton variant="danger-soft" onClick={() => ask("remove")}>移除</PfButton>
        </PfButtonGroup>}
      </section>}
    </BottomSheet>
    <ConfirmDialog open={!!(work && action && canWrite)} title={action ? actionLabels[action] + "模块？" : ""}
      itemName={work?.name} description={action === "enable" || action === "activate" ? profile?.impact || "按设备提示重启并重新激活。" :
        warning + (action === "remove" ? "仅移除此模块。" : "停用后可能需重启手环。")}
      confirmLabel={action ? actionLabels[action] : undefined} danger={action === "disable" || action === "remove"}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        if (action && work && pending && canWrite) {
          void model.runAction(work, action, { version: pending.version, state: pending.state });
        }
      }} />
  </>, document.body);
}
