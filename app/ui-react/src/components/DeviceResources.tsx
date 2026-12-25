import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { confirmSupplementByUser, supplementStatus } from "../app/resourceRecords";
import { useAppCtx } from "../app/AppContext";
import { affectedWorks, type DeviceWork } from "../app/deviceInventory";
import { moduleAction, moduleStatus, recordTime } from "../app/deviceSections";
import { packReloadGuide, packUpdateGuide, resourceInstructions, resourcePurposeLabels } from "../app/resourceProfile";
import type { DeviceResources, ModuleAction } from "../app/useDeviceResources";
import { motionList } from "../hooks/listMotion";
import { PfButton, PfButtonGroup, PfListActions, PfTextButton, SheetCloseButton } from "./Button";
import { BottomSheet, ConfirmDialog } from "./ModalSheet";

export function DeviceSections({ model }: { model: DeviceResources }) {
  return (
    <div className="pf-segments flex gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)] mb-4"
      role="group" aria-label="设备资源分类">
      {model.available.map(value => {
        const active = value === model.section;
        return <button key={value} type="button" aria-pressed={active} onClick={() => model.change(value)}
          className={`relative flex-1 min-h-9 rounded-full pf-fs-14 cursor-pointer whitespace-nowrap after:absolute after:inset-x-0 after:-inset-y-1 ${
            active ? "bg-[var(--pf-seg-on)] text-[var(--pf-ink)] shadow-sm font-semibold" : "text-[var(--pf-muted)] font-medium"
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
  const emptyTitle = !online ? "暂无历史记录" :
    status.absent ? status.hint || "未检测到 Canopus" :
    !live ? "读取失败" : packs ? "暂无资源包" : all ? "暂无模块" : "暂无扩展";
  const emptyHint = !online ? "连接设备后可重新读取。" :
    status.absent && !status.hint ? "如已安装，请在手环激活 Canopus 后刷新。" : "";
  const showEmptyCard = !rows.length && section !== "app" && (extensions || packs);
  return <>
    {showDetection && <>
      {showModuleFilter && <div className="flex flex-wrap items-center justify-between gap-2 px-1 mb-3">
        <div role="group" aria-label="扩展列表范围"
          className="pf-segments flex gap-1 p-1 rounded-full bg-[var(--pf-seg-bg)] border border-[var(--pf-control-bd)]">
          {["按用途显示", "全部模块"].map((title, i) =>
            <button key={title} type="button" aria-pressed={all === !!i} onClick={() => model.setAllModules(!!i)}
              className={"min-h-9 rounded-full px-3 pf-fs-13 font-medium transition-colors " +
                (all === !!i ? "bg-[var(--pf-seg-on)] text-[var(--pf-ink)] shadow-sm font-semibold" : "text-[var(--pf-muted)]")}>
              {title}
            </button>)}
        </div>
        <RefreshResources model={model} />
      </div>}
      {!showEmptyCard && (model.actionNotice || status.message || (online && status.absent) || (!live && last)) && (
        <div role="status" className="pf-note px-1 mb-3 [overflow-wrap:anywhere]">
          {model.actionNotice && <p>{model.actionNotice}</p>}
          {status.message && <p>{status.message}</p>}
          {!status.message && online && status.absent && <p>{emptyTitle}，当前显示上次记录。</p>}
          {!live && last && <p>上次记录 {last}</p>}
        </div>
      )}
      {showEmptyCard && (
        <section role="status" className="bg-[var(--pf-card)] pf-card-border rounded-3xl px-5 py-6 mb-4 text-center [overflow-wrap:anywhere]">
          {status.busy ? (
            <p className="pf-fs-14 text-[var(--pf-muted)]">
              {packs ? "正在读取资源包…" : "正在检测手环扩展环境…"}
            </p>
          ) : (
            <>
              <p className="pf-fs-15 font-medium text-[var(--pf-ink)]">
                {status.message || emptyTitle}
              </p>
              {!status.message && emptyHint && (
                <p className="pf-meta mt-1.5 leading-relaxed">{emptyHint}</p>
              )}
              {model.actionNotice && (
                <p className="pf-meta mt-1.5 leading-relaxed">{model.actionNotice}</p>
              )}
              {online && !live && last && (
                <p className="pf-meta mt-1.5">上次读取 {last}</p>
              )}
              {online && model.capable && !showModuleFilter && (
                <div className="mt-4 flex justify-center">
                  <RefreshResources model={model} />
                </div>
              )}
            </>
          )}
        </section>
      )}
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
  const { handleSetCurrentDial, requestUninstallDial, setUninstallConfirmApp, setDismissCreatorSheet,
    selectedDevice, showToast, openLinkedEditor, editorFor, requiredPluginForApp, openRequiredAppPlugin, openMarketPluginDetail } = useAppCtx();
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
    if (!key) return;
    setDismissCreatorSheet(() => close);
    return () => setDismissCreatorSheet(null);
  }, [key, setDismissCreatorSheet]);
  const dial = work?.dial;
  const app = work?.app;
  const mod = work?.mod;
  const toggle = moduleAction(mod);
  const canWrite = model.status.runtime && !model.status.busy && !model.writing &&
    !model.rebootRequired && !model.snapshot?.runtime?.safeMode && toggle;
  const impacted = work ? affectedWorks(work, model.works) : [];
  const warning = impacted.length ? "可能影响" + impacted.map(name => "「" + name + "」").join("、") + "。" :
    work?.component === "canopus" ? "其他模块和主题可能无法使用。" :
      work?.component === "corona" ? "已应用的主题可能无法使用。" : "";
  const profile = work?.record?.resourceProfile;
  const pluginId = work?.record?.pluginId;
  const manual = !!work?.record?.supplementConfirmedByUserAt;
  const supplement = work?.record?.stage === "supplement" && !manual;
  const plugin = dial ? editorFor("dial", dial.id) : app ? editorFor("app", app.packageName) : null;
  const required = app && !plugin ? requiredPluginForApp(app.packageName) : null;
  const ask = (value: ModuleAction) => {
    if (key && mod) setPending({ key, action: value, version: mod.version, state: mod.state });
  };
  return createPortal(<>
    <BottomSheet open={!!work && !action} plainMask onClose={close}>
      {work && <section className="p-5 [overflow-wrap:anywhere]">
        <div className="flex items-center gap-2">
          <h3 className="flex-1 min-w-0 [overflow-wrap:anywhere] pf-fs-18 font-semibold">{work.name}</h3>
          <SheetCloseButton onClick={close} />
        </div>
        <div className="flex items-center flex-wrap gap-x-2">
          <p className="pf-note">{workStatus(work, model)}{work.version && "　v" + work.version}</p>
          {work.record?.stage === "supplement" && <PfTextButton onClick={() => {
            if (!work.record || !confirmSupplementByUser(selectedDevice.id, work.record, !manual)) {
              showToast("记录已变化或无法保存，请重新查看", "error");
            }
          }}>{manual ? "撤销确认" : "我已完成"}</PfTextButton>}
        </div>
        <div className="mt-4 pf-note space-y-2">
          {work.kind === "resource_pack" ? <>
            <p>{packReloadGuide}</p>
            <details><summary className="cursor-pointer py-3 text-[var(--pf-primary)]">使用帮助</summary>
              {work.pack && <p>{packUpdateGuide}之后可在手环的 Corona 中删除资源包。</p>}
              {profile?.impact && <p>{profile.impact}</p>}
              <p>{profile?.restore || "恢复默认主题时，将系统资源排在首位并重载。"}</p>
            </details>
          </> : work.component === "corona" ? <>
            <p>管理手环主题和资源包</p>
            {model.status.runtime && moduleStatus(mod) !== "运行中" && <p>请在手环启用 Corona 后刷新。</p>}
            {model.available.includes("resource_pack") && <PfTextButton onClick={() => model.change("resource_pack")}>查看资源包 ›</PfTextButton>}
          </> : <>
            {(model.status.runtime && mod && moduleStatus(mod) === "运行中"
              ? profile?.entries || [] : resourceInstructions({ kind: work.kind, resourceProfile: profile })).map(line => <p key={line}>{line}</p>)}
            {work.component === "canopus" && !model.status.runtime && <p>在手环切到激活表盘，点 Run 启动 Canopus。</p>}
            {profile?.impact && <p>{profile.impact}</p>}
            {profile?.restore && <p>{profile.restore}</p>}
          </>}
          {profile?.pluginFeature && <p>{profile.pluginFeature}</p>}
          {supplement && <p>请在手环核对素材。如有缺失，请通过配套插件补传。付费内容需要联网重新核验已购权益。</p>}
          {manual && <p>尚未收到设备回执。</p>}
          {supplement && !plugin && !required && !pluginId && <p>原插件信息不完整，请在「插件」中查找配套工具。</p>}
          {impacted.length > 0 && <p>关联 {impacted.length} 个{work.component === "corona" ? "资源包" : "作品"}</p>}
          {!model.online && <p>连接设备并重新检测后才能操作。</p>}
          {model.online && model.rebootRequired && <p>{model.actionNotice}</p>}
          {model.online && !model.rebootRequired && work.kind === "canopus_module" && !canWrite &&
            <p>请在手环的 Canopus 管理器中查看模块，按设备提示操作。</p>}
        </div>
        {dial && model.dialsLive && <PfButtonGroup columns={dial.isCurrent ? 1 : 2} className="mt-5">
          {!dial.isCurrent && <PfButton variant="primary-soft" onClick={() => { close(); handleSetCurrentDial(dial); }}>去激活</PfButton>}
          <PfButton variant="danger-soft" onClick={() => { close(); requestUninstallDial(dial); }}>卸载</PfButton>
        </PfButtonGroup>}
        {app && model.appsLive && <PfButtonGroup className="mt-5">
          <PfButton variant="danger-soft" onClick={() => { close(); setUninstallConfirmApp(app); }}>卸载</PfButton>
        </PfButtonGroup>}
        {model.online && (plugin || (required && app) || pluginId) && <PfButton fullWidth className="mt-3" onClick={() => {
          close();
          if (plugin) void openLinkedEditor(plugin);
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
        warning + (action === "remove" ? "将移除这个模块，其他组件会保留。" : "停用后可能需要重启手环。")}
      confirmLabel={action ? actionLabels[action] : undefined} danger={action === "disable" || action === "remove"}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        if (action && work && pending && canWrite) {
          void model.runAction(work, action, { version: pending.version, state: pending.state });
        }
      }} />
  </>, document.body);
}
