import { DotsThree } from "@phosphor-icons/react";
import { SECONDARY_PAGES } from "../app/constants";
import { useAppCtx } from "../app/AppContext";
import { resourcePurpose, resourcePurposeLabels } from "../app/resourceProfile";
import { isMarketQuickAppInstalled, marketUsesDial, marketInstallState } from "../app/marketUtils";
import { isFirmwareBound, isMarketQuickApp, isPaidMarketFace, resourcePackage } from "../app/firmwareResources";
import type { ActionMenuItem } from "../app/types";
import { invoke } from "../tauri";
import { PfIconButton } from "./Button";
import { SubPageTopBar } from "./AppSubComponents";

export function PageTopBar() {
  const ctx = useAppCtx();
  const {
    currentStep, marketDetail, openActionMenu, goBackOr, replaySpotlight,
    findInstalledDialForMarketFace, isDialEditableOnDevice, handleOpenDialEdit,
    handleSetCurrentDial, requestUninstallDial, runPaidInstall, startMarketInstall, uninstallingId,
    uninstallingQuickAppPkg, requestUninstallMarketApp,
  } = ctx;
  const page = SECONDARY_PAGES[currentStep];
  if (!page) return null;
  let detailRight: React.ReactNode;
  if (currentStep === "market_detail" && marketDetail) {
    const face = marketDetail;
    const isRpkApp = isMarketQuickApp(face) && !isFirmwareBound(face);
    const isNativeApp = isFirmwareBound(face);
    const isPaid = isPaidMarketFace(face);
    const { ownedPaid, ownedVariant, firmwareReason, blockedHere, compatible } =
      marketInstallState(face, ctx);
    const canReinstall =
      compatible && !blockedHere && !firmwareReason && (!isPaid || (!!ownedPaid && !!ownedVariant));
    const triggerReinstall = () => {
      if (isPaid && ownedPaid && ownedVariant) runPaidInstall(ownedPaid, ownedVariant);
      else startMarketInstall(face);
    };
    const detailMenuItems: ActionMenuItem[] = [];
    if (isRpkApp) {
      const pkg = (isPaid && ownedPaid && ownedVariant
        ? (resourcePackage(ownedVariant) ?? resourcePackage(ownedPaid))
        : null) ?? resourcePackage(face);
      const isAppInstalled = isMarketQuickAppInstalled(pkg, !!(isPaid ? ownedVariant?.installed : face.installed), ctx);
      if (isAppInstalled) {
        const uninstalling = uninstallingId === face.id || (!!pkg && uninstallingQuickAppPkg === pkg);
        if (canReinstall) {
          detailMenuItems.push({
            label: "重新安装",
            ariaLabel: `重新安装 ${face.name}`,
            disabled: uninstalling,
            onSelect: triggerReinstall,
          });
        }
        if (pkg && (!invoke || ctx.quickAppsLive && ctx.quickApps.some(app => app.packageName === pkg))) {
          detailMenuItems.push({
            label: "卸载",
            ariaLabel: `卸载 ${face.name}`,
            danger: true,
            disabled: uninstalling,
            onSelect: () => requestUninstallMarketApp(face, pkg),
          });
        }
      }
    } else if (marketUsesDial(face)) {
      const installedDial = findInstalledDialForMarketFace(face, ownedPaid, ownedVariant);
      const isFaceInstalled = !!(isPaid ? ownedVariant?.installed : face.installed);
      if (isFaceInstalled) {
        if (installedDial && !installedDial.isCurrent) {
          detailMenuItems.push({
            label: isNativeApp ? "去激活" : "启用",
            ariaLabel: `${isNativeApp ? "去激活" : "启用"} ${face.name}`,
            onSelect: () => handleSetCurrentDial(installedDial),
          });
        }
        if (installedDial && !isNativeApp && isDialEditableOnDevice(installedDial)) {
          detailMenuItems.push({
            label: "编辑",
            ariaLabel: `编辑 ${face.name}`,
            onSelect: () => handleOpenDialEdit(installedDial),
          });
        }
        if (canReinstall) {
          detailMenuItems.push({
            label: "重新安装",
            ariaLabel: `重新安装 ${face.name}`,
            onSelect: triggerReinstall,
          });
        }
        if (installedDial) {
          detailMenuItems.push({
            label: "卸载",
            ariaLabel: `卸载 ${face.name}`,
            danger: true,
            onSelect: () => requestUninstallDial(installedDial),
          });
        }
      }
    }
    if (detailMenuItems.length > 0) {
      detailRight = (
        <PfIconButton
          aria-label="更多操作"
          className="pointer-events-auto -mr-2.5"
          onClick={e => {
            e.stopPropagation();
            openActionMenu(e.currentTarget, `detail:${face.id}`, "更多操作", detailMenuItems);
          }}
        >
          <DotsThree className="size-6" weight="bold" />
        </PfIconButton>
      );
    }
  }
  return (
    <SubPageTopBar
      title={
        currentStep === "market_detail" && marketDetail
          ? resourcePurposeLabels[resourcePurpose(marketDetail)] + "详情"
          : ctx.marketSubPage?.title ?? page.title
      }
      onBack={() => goBackOr(page.back)}
      action={
        currentStep === "onboarding_guide"
          ? {
              label: "首页导览",
              onClick: replaySpotlight
            }
          : undefined
      }
      right={detailRight}
    />
  );
}
