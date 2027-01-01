import { CheckCircle, CircleNotch, Package, Watch } from "@phosphor-icons/react";
import { AppIconFrame } from "../DialPreviewFrame";
import { useAppCtx } from "../app/AppContext";
import { resourcePackage } from "../app/firmwareResources";
import type { MarketUpdate, MarketUpdateStatus } from "../app/marketUpdates";
import { resourcePurpose, resourcePurposeLabels } from "../app/resourceProfile";
import { PfButton } from "../components/Button";
import { EmptyState, LoadError, LoadingState } from "../components/PageElements";
import { PluginIconFrame } from "../plugin/pluginUiHelpers";
import { MarketThumbnail } from "./MarketCards";

function preview(row: MarketUpdate) {
  if (row.kind === "plugin") return <PluginIconFrame src={row.local.iconUrl || row.item.iconUrl} size={48} />;
  const { face } = row;
  const purpose = resourcePurpose(face);
  if (purpose === "resource_pack") return face.coverUrl
    ? <img className="size-13 rounded-xl object-contain" alt="" src={face.coverUrl} />
    : <Package size={32} />;
  if (purpose !== "watchface") return <AppIconFrame src={face.coverUrl} size={48} />;
  const [w, h] = face.screen;
  return face.coverUrl && w && h
    ? <MarketThumbnail face={face} height={Math.min(72, 52 * h / w)} />
    : <Watch size={32} />;
}

function versionLabel(current?: string | null, next?: string | null) {
  const version = (value?: string | null) => value?.trim().replace(/^v(?=\d)/i, "");
  const from = version(current);
  const to = version(next);
  if (!to) return "";
  return from && from !== to ? `v${from} → v${to}` : `v${to}`;
}

export function MarketUpdates({ rows, status }: { rows: MarketUpdate[]; status: MarketUpdateStatus }) {
  const ctx = useAppCtx();
  const { marketPlugins, installPreparing, updatingResourceKey } = ctx;
  if (!rows.length) {
    if (status === "offline") return (
      <EmptyState title="连接设备后查看手表资源更新" icon={<Watch />}>
        <PfButton size="sm" variant="secondary" onClick={ctx.openDeviceDrawer}>连接设备</PfButton>
      </EmptyState>
    );
    if (status === "failed") return (
      <LoadError message="检查更新失败，请检查网络和设备连接后重试" onRetry={ctx.retryMarketUpdates} />
    );
    if (status === "latest") return (
      <EmptyState title="全部已是最新" icon={<CheckCircle />} />
    );
    return <LoadingState label="正在检查更新…" />;
  }

  return (
    <>
    {status === "list-offline" && (
      <div className="flex items-center justify-between gap-2 pt-3 pf-note">
        <span>连接设备后可同时检查手表资源更新</span>
        <PfButton size="xs" variant="secondary" className="shrink-0" onClick={ctx.openDeviceDrawer}>连接设备</PfButton>
      </div>
    )}
    <ul className="flex flex-col gap-3 pt-3">
      {rows.map(row => {
        const plugin = row.kind === "plugin";
        const paid = row.kind === "paid";
        const name = plugin ? row.item.displayName : paid ? row.product.name : row.face.name;
        const label = plugin ? "插件" : resourcePurposeLabels[resourcePurpose(row.face)];
        const latest = plugin ? null : (paid ? row.product.latestChangelog : null) ?? row.face.latestChangelog;
        const summary = (plugin ? row.update?.changelog : latest?.summary)?.trim();
        const pkg = !plugin && !paid && ctx.quickAppsLive && resourcePackage(row.face);
        const current = pkg ? ctx.quickApps.find(app => app.packageName === pkg)?.version : null;
        const version = plugin
          ? versionLabel(row.local.version, row.update?.version || row.item.version)
          : versionLabel(paid ? row.variant.installed_version : current,
              (paid && row.variant.latest_version) || latest?.version || row.face.appVersion || row.face.officialComponent?.version);
        const preparing = !plugin && installPreparing === (paid ? row.product.product_id : row.face.id);
        const updating = plugin ? marketPlugins.busyMarketId === row.item.id : updatingResourceKey === row.key;
        const action = preparing ? "准备中" : updating ? "更新中" : "更新";
        const open = () => plugin
          ? ctx.openMarketPluginDetail(row.item.id, row.local.pluginId)
          : ctx.openMarketFace(row.face);
        const update = () => {
          if (plugin) void marketPlugins.handleUpdateMarketPlugin(row.item, row.update?.versionId);
          else if (paid) ctx.runPaidInstall(row.product, row.variant);
          else ctx.startMarketInstall(row.face);
        };
        return (
          <li key={row.key} className="relative flex items-center gap-3 max-[359px]:gap-2 rounded-[20px] bg-[var(--pf-card)] pf-card-border p-3">
            <div className="flex w-13 shrink-0 justify-center text-[var(--pf-muted)]">{preview(row)}</div>
            <div className="min-w-0 flex-1">
              <button type="button" className="block max-w-full truncate text-left pf-title after:absolute after:inset-0 after:rounded-[20px]" onClick={open}>
                {name}
              </button>
              <p className="mt-1 flex items-center gap-2 pf-meta">
                <span className="shrink-0">{label}</span>
                {version && <span className="truncate tabular-nums">{version}</span>}
              </p>
              {summary && <p className="mt-1.5 line-clamp-2 text-pretty pf-fs-13 leading-snug text-[var(--pf-i-75)] [overflow-wrap:anywhere]">{summary}</p>}
            </div>
            <PfButton size="xs" variant="update" className="z-10" aria-label={action + name} aria-busy={preparing || updating}
              disabled={!!marketPlugins.busyMarketId || !!installPreparing || ctx.installSheetPhase === "installing"}
              onClick={update}>
              {preparing || updating ? <CircleNotch className="size-4 motion-safe:animate-spin" /> : action}
            </PfButton>
          </li>
        );
      })}
    </ul>
    </>
  );
}
