import AwosCover from "../components/AwosCover";
import CollectionCover, { useCoverPlayback } from "../components/CollectionCover";
import { prefetchMarketShowcase } from "../components/MarketShowcase";
import { PreviewGrid } from "../components/PageElements";
import { PfListActions, type PfListActionVariant } from "../components/Button";
import React from "react";
import { AppIconFrame, previewCornerRadius, previewImageScale } from "../DialPreviewFrame";
import { invoke, type MarketFace } from "../tauri";
import { Package } from "@phosphor-icons/react";
import type { ActionMenuItem } from "../app/types";
import {
  marketAppBrief,
  marketInstallLabel,
  marketInstallState,
  isMarketFaceOwned,
  isMarketQuickAppInstalled,
} from "../app/marketUtils";
import { resourcePurpose, resourcePurposeLabels } from "../app/resourceProfile";
import { isPaidMarketFace, resourcePackage } from "../app/firmwareResources";
import { MarketCardPrice } from "../components/AppSubComponents";
import { useAppCtx } from "../app/AppContext";

import { assetUrl } from "../app/marketDiscovery";

// 百分比圆角分别以宽、高为基准，缩放到任意列宽后仍是同一个物理半径。
export function MarketThumbnail({ face, height, width, children }: {
  face: MarketFace;
  height: number;
  width?: number;
  children?: React.ReactNode;
}) {
  const [w, h] = face.screen;
  const r = previewCornerRadius(face.screen, w);
  const scale = Math.max(previewImageScale(face.screen), 1 + 4 / Math.min(w, h));
  return (
    <span className="market-thumbnail" style={{
      width: width ?? height * w / h, height,
      borderRadius: (100 * r / w) + "% / " + (100 * r / h) + "%",
    }}>
      <span className="absolute top-0 left-0 size-full" style={{ transform: "scale(" + scale + ")" }}>
        {children ?? <img className="block size-full object-cover" src={face.coverUrl} alt="" draggable={false} />}
      </span>
    </span>
  );
}

export function AnimatedFace({ face }: { face: MarketFace }) {
  const ref = React.useRef<HTMLImageElement>(null);
  const { active } = useCoverPlayback(ref, "");
  const [failed, setFailed] = React.useState<string>();
  const url = active && face.animationUrl !== failed ? face.animationUrl : undefined;
  return (
    <img
      ref={ref}
      src={assetUrl(url) || face.coverUrl}
      alt=""
      className="block size-full object-cover"
      onError={() => {
        if (url) setFailed(url);
      }}
    />
  );
}

type CardProps = {
  face: MarketFace;
  ownedProducts: Parameters<typeof isMarketFaceOwned>[1];
  memberTier: "top" | "basic" | null;
  onOpenFace: (face: MarketFace) => void;
};

type FeaturedCardProps = Pick<CardProps, "face" | "onOpenFace">;

export function featuredFaceSize([w, h]: [number, number]) {
  const height = 141;
  const width = Math.round(height * w / h);
  return { width, height, cardWidth: Math.max(80, width + 10) };
}

function CardName({ name }: { name: string }) {
  return <div className="mt-2 w-full pf-fs-14 font-semibold text-center text-[var(--pf-ink)] leading-snug truncate">{name}</div>;
}

export function FeaturedAppCard({ face, onOpenFace }: FeaturedCardProps) {
  return (
    <button type="button" className="market-shelf-app pf-card-border pf-press" onClick={() => onOpenFace(face)}>
      <AppIconFrame src={face.coverUrl} size={60} />
      <CardName name={face.name} />
    </button>
  );
}

type FaceCardProps = { faceIndex: number } & (
  | (FeaturedCardProps & { featured: true })
  | (CardProps & { featured?: false; cellWidth: number; maxH: number })
);

function faceCardSize(props: FaceCardProps) {
  if (props.featured) return featuredFaceSize(props.face.screen);
  const [w, h] = props.face.screen;
  const width = Math.min(Math.max(1, Math.round(w * props.maxH / h)), props.cellWidth);
  return { width, height: Math.max(1, Math.round(width * h / w)), cardWidth: undefined };
}

export function MarketFaceCard(props: FaceCardProps) {
  const { face, faceIndex, onOpenFace } = props;
  const { width: previewW, height: previewH, cardWidth } = faceCardSize(props);
  return (
    <button
      type="button"
      onPointerDown={() => {
        if (face.showcaseUrl) void prefetchMarketShowcase(face.showcaseUrl);
      }}
      onClick={() => onOpenFace(face)}
      className={`pf-market-item min-w-0 flex flex-col items-center text-center cursor-pointer pf-press ${props.featured ? "market-shelf-face" : "w-full"}`}
      style={props.featured ? { width: cardWidth } : undefined}
    >
      <span className="relative shrink-0 max-w-full">
        <MarketThumbnail face={face} height={previewH} width={props.featured ? previewW : undefined}>
          {face.paidProductId === "p_jgrf0i51hcyt" && face.showcaseUrl ? (
            <AwosCover key={face.showcaseUrl} url={face.showcaseUrl} fallback={face.coverUrl} />
          ) : face.showcaseUrl ? (
            <CollectionCover key={face.showcaseUrl} url={face.showcaseUrl} fallback={face.coverUrl} />
          ) : face.animationUrl ? (
            <AnimatedFace face={face} />
          ) : (
            <img
              src={face.coverUrl}
              alt=""
              width={previewW}
              height={previewH}
              loading={faceIndex < 24 ? "eager" : "lazy"}
              fetchPriority={faceIndex < 15 ? "high" : "auto"}
              decoding="async"
              className="w-full h-full block object-cover"
            />
          )}
        </MarketThumbnail>
      </span>
      <CardName name={face.name} />
      {!props.featured && (isMarketFaceOwned(face, props.ownedProducts) ? (
        <div className="pf-fs-13 font-medium text-[var(--pf-ok)]">已解锁</div>
      ) : (
        <MarketCardPrice face={face} ownedPaid={undefined} memberTier={props.memberTier} />
      ))}
    </button>
  );
}

export const MarketFaceGrid = React.memo(function MarketFaceGrid({
  columns, maxH = 146, faces, ...props
}: Omit<CardProps, "face"> & { columns: 2 | 3; maxH?: number; faces: MarketFace[] }) {
  return (
    <PreviewGrid columns={columns} maxWidth={maxH}>
      {(cellWidth) => faces.map((face, faceIndex) => (
        <MarketFaceCard key={face.id} {...props} face={face} faceIndex={faceIndex} cellWidth={cellWidth} maxH={maxH} />
      ))}
    </PreviewGrid>
  );
});

export function AppRow({
  app,
  mixedKinds = false,
  rank,
}: {
  app: MarketFace;
  mixedKinds?: boolean;
  rank?: number;
}) {
  const ctx = useAppCtx();
  const {
    findInstalledDialForMarketFace,
    uninstallingId,
    uninstallingQuickAppPkg,
    isDeviceConnected,
    showToast,
    openMarketFace,
    openMarketPurchase,
    startMarketInstall,
    openDeviceDrawer,
    runPaidInstall,
    handleSetCurrentDial,
    requestUninstallDial,
    quickAppsLive,
    requestUninstallMarketApp,
    openActionMenu,
  } = ctx;
  const paid = isPaidMarketFace(app);
  const method = marketInstallLabel(app);
  const isNative = method === "表盘原生应用";
  const isQuick = method === "快应用";
  const { ownedPaid, ownedVariant, isPurePluginPaid, firmwareReason, blockedHere, compatible } = marketInstallState(
    app,
    ctx,
  );
  const buying = paid && !ownedPaid;
  const pkg = isQuick
    ? ((paid && ownedPaid && ownedVariant ? (resourcePackage(ownedVariant) ?? resourcePackage(ownedPaid)) : null) ??
      resourcePackage(app))
    : null;
  const quickAppInstalled = isMarketQuickAppInstalled(pkg, !!(paid ? ownedVariant?.installed : app.installed), ctx);
  const installedDial = isNative ? findInstalledDialForMarketFace(app, ownedPaid, ownedVariant) : null;
  const hasKnownDialId =
    !!(app.watchfaceId || "").trim() || !!(ownedVariant?.packages ?? []).some((p) => (p.watchface_id || "").trim());
  const isNativeLiveKnown = isNative && (ctx.deviceCounts.dials != null || !invoke) && hasKnownDialId;
  const isInstalled = isNative
    ? !!(paid ? ownedVariant?.installed : app.installed) && (!isNativeLiveKnown || !!installedDial)
    : isQuick
      ? quickAppInstalled
      : !!(paid ? ownedVariant?.installed : app.installed);
  const hasUpdate =
    !ownedVariant?.maintenance && isInstalled && (paid ? !!ownedVariant?.has_update : !!app.has_update);
  const uninstalling = uninstallingId === app.id || (!!pkg && uninstallingQuickAppPkg === pkg);
  const reason =
    firmwareReason ||
    (blockedHere ||
    (isDeviceConnected && !compatible) ||
    (ownedPaid && isDeviceConnected && !ownedVariant && !isPurePluginPaid)
      ? ownedPaid
        ? "已购，暂不适配此设备"
        : "暂不适配此设备"
      : null);
  const mixed = mixedKinds;
  const brief = reason || (mixed ? method : marketAppBrief(app.description)) || (isQuick ? "暂无简介" : method);
  const triggerInstall = () => {
    if (reason) showToast(reason, "error");
    else if (buying && (!isQuick || app.ext?.resourceProfile)) openMarketFace(app);
    else if (buying) openMarketPurchase(app);
    else if (!paid) startMarketInstall(app);
    else if (!isDeviceConnected) {
      showToast("请先连接设备", "info");
      openDeviceDrawer();
    } else if (ownedPaid && (ownedVariant || isPurePluginPaid)) {
      runPaidInstall(ownedPaid, ownedVariant ?? null);
    }
  };
  const canReinstall =
    !buying && !reason && (!paid || !isDeviceConnected || (!!ownedPaid && (!!ownedVariant || isPurePluginPaid)));
  const moreItems: ActionMenuItem[] = [];
  if (isNative && isInstalled && !buying) {
    if (installedDial && !installedDial.isCurrent) {
      moreItems.push({
        label: "去激活",
        ariaLabel: `去激活 ${app.name}`,
        onSelect: () => handleSetCurrentDial(installedDial),
      });
    }
    if (canReinstall) {
      moreItems.push({
        label: "重新安装",
        ariaLabel: `重新安装 ${app.name}`,
        onSelect: triggerInstall,
      });
    }
    if (installedDial) {
      moreItems.push({
        label: "卸载",
        ariaLabel: `卸载 ${app.name}`,
        danger: true,
        onSelect: () => requestUninstallDial(installedDial),
      });
    }
  } else if (isQuick && isInstalled && !buying) {
    if (canReinstall) {
      moreItems.push({
        label: "重新安装",
        ariaLabel: `重新安装 ${app.name}`,
        onSelect: triggerInstall,
      });
    }
    if (pkg && (!invoke || (quickAppsLive && ctx.quickApps.some((item) => item.packageName === pkg)))) {
      moreItems.push({
        label: "卸载",
        ariaLabel: `卸载 ${app.name}`,
        danger: true,
        onSelect: () => requestUninstallMarketApp(app, pkg),
      });
    }
  }

  let actionLabel: string | undefined;
  let actionVariant: PfListActionVariant = "primary";
  let onAction: ((e: React.MouseEvent<HTMLButtonElement>) => void) | undefined;
  let actionDisabled = false;
  let actionSoftDisabled = false;
  if (isDeviceConnected && ownedVariant?.maintenance) {
    actionLabel = "维护中";
    actionVariant = "secondary";
    actionDisabled = true;
  } else if (buying && (reason || !isDeviceConnected)) {
    actionLabel = "查看详情";
    actionVariant = "secondary";
    onAction = (e) => {
      e.stopPropagation();
      openMarketFace(app);
    };
  } else if (buying) {
    actionLabel = !isQuick || app.ext?.resourceProfile ? "查看详情" : "去爱发电";
    actionVariant = "gold-soft";
    actionDisabled = uninstalling;
    actionSoftDisabled = !uninstalling && !!reason;
    onAction = (e) => {
      e.stopPropagation();
      triggerInstall();
    };
  } else if (isNative && isInstalled && !hasUpdate) {
    if (installedDial && !installedDial.isCurrent) {
      actionLabel = "去激活";
      actionVariant = "secondary";
      actionDisabled = uninstalling;
      onAction = (e) => {
        e.stopPropagation();
        handleSetCurrentDial(installedDial);
      };
    }
  } else if (!isInstalled || hasUpdate) {
    actionLabel = isInstalled && hasUpdate ? "更新" : "安装";
    actionVariant = hasUpdate ? "update" : paid && ownedPaid ? "owned" : "primary";
    actionDisabled = uninstalling;
    actionSoftDisabled = !uninstalling && !!reason;
    onAction = (e) => {
      e.stopPropagation();
      triggerInstall();
    };
  }

  return (
    <div key={app.id} className="market-row relative flex items-center gap-3 text-left">
      {rank && <strong className="place">{rank}</strong>}
      <AppIconFrame src={app.coverUrl} size={48} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => openMarketFace(app)}
            className="block min-w-0 text-left pf-title truncate after:absolute after:inset-0"
          >
            {app.name}
          </button>
        </div>
        <p className="pf-meta mt-1 truncate">
          {mixed ? resourcePurposeLabels[resourcePurpose(app)] + "　" : ""}
          {brief}
        </p>
      </div>
      <PfListActions
        className="relative z-10"
        name={app.name}
        label={uninstalling ? "卸载中" : actionLabel}
        variant={actionVariant}
        disabled={actionDisabled}
        softDisabled={actionSoftDisabled}
        moreDisabled={uninstalling}
        title={reason ?? undefined}
        onAction={onAction}
        onMore={
          moreItems.length > 0
            ? (e) => {
                e.stopPropagation();
                openActionMenu(e.currentTarget, `market-qa:${app.id}`, "快应用操作", moreItems);
              }
            : undefined
        }
      />
    </div>
  );
}

export function PackGrid({ visiblePacks }: { visiblePacks: MarketFace[] }) {
  const { openMarketFace, marketOwnedProducts, memberTier } = useAppCtx();
  return (
    <div data-tab-list="" aria-label="资源包" className="grid grid-cols-2 gap-x-3 gap-y-4 mb-4">
      {visiblePacks.map((pack) => (
        <button
          key={pack.id}
          type="button"
          onClick={() => openMarketFace(pack)}
          className="flex flex-col items-center min-w-0 cursor-pointer pf-press"
        >
          <span className="relative w-full block overflow-hidden rounded-2xl pb-[66.6667%]">
            {pack.coverUrl ? (
              <img
                src={pack.coverUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute inset-0 block size-full object-contain"
              />
            ) : (
              <Package className="absolute inset-0 m-auto size-8 text-[var(--pf-muted)]" />
            )}
          </span>
          <span className="mt-2 w-full truncate pf-fs-14 font-semibold">{pack.name}</span>
          {isMarketFaceOwned(pack, marketOwnedProducts) ? (
            <span className="pf-fs-13 text-[var(--pf-ok)]">已解锁</span>
          ) : (
            <MarketCardPrice face={pack} ownedPaid={undefined} memberTier={memberTier} />
          )}
        </button>
      ))}
    </div>
  );
}
