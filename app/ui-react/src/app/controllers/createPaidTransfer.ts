import type { RefObject } from "react";
import { invoke } from "../../tauri";
import {
  completeTwoStageCompanionInstall, evaluateInstalledPluginsKillSwitch, fetchInstalledPlugins,
  getPluginSyncState, phase4InstallOverlayStore, type ResourcePluginInstallConfig,
} from "../../plugin";
import { afterBundleRoot, type ResourcePluginExt } from "../../plugin/types";
import type { useRequiredPlugin } from "../../plugin/useRequiredPlugin";
import { linkKey, writeLink, type PluginLink } from "../../plugin/requiredPlugin";
import { redeemPaidInstaller, grantRequirement, type PaidPluginGrant } from "../../plugin/paidAuthorization";
import type { DeviceItem, PaidVariant, PaidProduct, PaidFile } from "../types";
import { absentPaidDials, paidBatchSelection, paidSelectionChanged, paidTargetChanged, type PaidBatch } from "../paidBatch";
import { isPaidQuickApp, resourceDeviceCode, resourceKind, resourcePackage, type XiaomiDeviceInfo } from "../firmwareResources";
import { resourceProfile } from "../resourceProfile";
import { recordResource, forgetInstalledResource } from "../resourceRecords";
import { purchaseIssue } from "../installIssues";

export interface PaidInstallPicker {
  product: PaidProduct;
  variant: PaidVariant;
  files: PaidFile[];
  onBundlePick?: (ids: string[] | null) => void;
  batch: PaidBatch;
  picked: boolean[];
  /** true = 更新（默认只勾变化的包，未变的标「已是最新」）；false = 全新安装 */
  updateMode: boolean;
  /** 与 files 一一对应：normal / update / new / latest */
  status: ("normal" | "update" | "new" | "latest")[];
  companionTakeover?: ResourcePluginInstallConfig;
}

interface PaidTransferInput {
  selectedDevice: DeviceItem;
  connected: RefObject<{ addr: string | null; model: string | null; name: string | null }>;
  connectedStateRef: RefObject<boolean>;
  xiaomiDeviceInfo: XiaomiDeviceInfo | null;
  xiaomiDeviceCode: string | null;
  infoAddr: string | null;
  confirmedDialIds: ReadonlySet<string> | null;
  paidAfdianBound: boolean;
  isActiveConnection: (addr: string) => boolean;
  requiredFlow: Pick<ReturnType<typeof useRequiredPlugin>, "prepare">;
  withStallGuard: <T>(promise: Promise<T>, requestCancel?: () => Promise<unknown>) => Promise<T>;
  discardPaidBatch: (batch?: PaidBatch) => void;
  finishQueuedBundleRoot: (
    companion: Awaited<ReturnType<typeof completeTwoStageCompanionInstall>>,
    afterRoot?: () => Promise<void>,
  ) => Promise<void>;
  runPhase4PreInstall: (args: {
    paid: true;
    resourceId: string;
    resourceName: string;
    resourceKind: string;
    hasEntityPackage: false;
    ext: ResourcePluginExt;
    addr: string;
    authorizedInstaller: { authorize: () => Promise<PaidPluginGrant>; initial: PaidPluginGrant; localId: string };
  }) => Promise<unknown>;
  setDialName: (name: string) => void;
  setInstallSource: (source: "paid") => void;
  setInstallError: (message: string) => void;
  setInstallSheetPhase: (phase: "error") => void;
}

export function createPaidTransfer({
  selectedDevice, connected, connectedStateRef, xiaomiDeviceInfo, xiaomiDeviceCode,
  infoAddr, confirmedDialIds, paidAfdianBound, isActiveConnection, requiredFlow,
  withStallGuard, discardPaidBatch, finishQueuedBundleRoot, runPhase4PreInstall,
  setDialName, setInstallSource, setInstallError, setInstallSheetPhase,
}: PaidTransferInput) {
  const paidCompanionRequest = async (
    product: PaidProduct,
    variant: PaidVariant,
    config: ResourcePluginInstallConfig,
    addr: string,
    deviceCode: string | null,
  ) => {
    const installedPlugins = await fetchInstalledPlugins().catch(() => null);
    if (!installedPlugins) throw new Error("主程序已安装，无法读取本机插件列表，请稍后补装配套素材");
    const { blockedPluginIds } = evaluateInstalledPluginsKillSwitch(
      installedPlugins,
      getPluginSyncState().killSwitch.rules,
    );
    return {
      config,
      resourceId: product.product_id,
      resourceName: product.name,
      resourceKind: resourceKind(variant) ?? resourceKind(product) ?? "other",
      compatibleDevices: variant.compatible_devices,
      version: variant.latest_version ?? "1.0.0",
      versionCode: variant.versionCode ?? variant.version_code ?? null,
      deviceAddr: addr,
      deviceCode,
      deviceModel: connected.current.model || selectedDevice.model || null,
      isUpdate: Boolean(variant.has_update),
      installedPlugins,
      blockedPluginIds: new Set(blockedPluginIds),
    };
  };

  const dispatchPaidCompanion = async (...args: Parameters<typeof paidCompanionRequest>) => {
    const [product] = args;
    const companion = await completeTwoStageCompanionInstall({
      ...await paidCompanionRequest(...args),
      onRedeem: (decision) => {
        phase4InstallOverlayStore.showRedeem({
          resourceName: product.name,
          pluginId: decision.pluginId,
          pluginName: decision.pluginName,
          message: decision.message,
        });
      },
    });
    await finishQueuedBundleRoot(companion, args[1].ext?.[afterBundleRoot]);
    return companion;
  };

  /**
   * 点安装/更新：先读该版本的包体列表。
   * 更新时按逐包指纹只默认勾选真正变化的包（单包变化直接装、不弹框）；
   * 全新安装仍是多包体弹「选择要安装的表盘」（默认全选）。
   */
  const authorizePaidInstaller = async (product: PaidProduct, addr: string, pluginId: string) => {
    if (!invoke || !pluginId || !isActiveConnection(addr) || !xiaomiDeviceCode || !xiaomiDeviceInfo?.firmwareVersion) {
      throw new Error("请先连接适配设备并读取型号和固件");
    }
    const authorize = async (prepareOnly = false, deliveryPermit?: string | null) => {
      if (!invoke || !isActiveConnection(addr)) throw new Error("请重新连接原来的设备");
      return await invoke("paid_plugin_authorize", {
        addr, productId: product.product_id, pluginId, prepareOnly,
        deliveryPermit: deliveryPermit ?? null,
        deviceCode: xiaomiDeviceCode,
        deviceModel: xiaomiDeviceInfo.productDevice || xiaomiDeviceInfo.model, deviceFirmware: xiaomiDeviceInfo.firmwareVersion,
      }) as PaidPluginGrant;
    };
    const initial = await authorize(true);
    const required = grantRequirement(initial, product.product_id, pluginId);
    if (!isActiveConnection(addr)) throw new Error("设备已切换，请重新选择作品");
    const link = await requiredFlow.prepare(required, product.name, addr);
    if (!link) return;
    await runPhase4PreInstall({
      paid: true, resourceId: product.product_id, resourceName: product.name, resourceKind: initial.resource_kind,
      hasEntityPackage: false, ext: initial.ext, addr,
      authorizedInstaller: {
        authorize: () => redeemPaidInstaller(initial, authorize),
        initial,
        localId: link.localId,
      },
    });
  };

  const showPaidAccessIssue = (product: PaidProduct, error: unknown) => {
    const message = purchaseIssue(error, paidAfdianBound);
    if (!message) return false;
    setDialName(product.name);
    setInstallSource("paid");
    setInstallError(message);
    setInstallSheetPhase("error");
    return true;
  };

  // 正式安装与捆绑共用同一份选包快照。选包取消、设备变更和异常都要释放批次。
  const readPaidSelection = async (product: PaidProduct, variant: PaidVariant, addr: string) => {
    const inv = invoke;
    if (!inv) throw new Error("请在盘坊客户端安装");
    let batch: PaidBatch | undefined;
    try {
      const info = (await inv("paid_latest_file", {
        addr,
        deviceCode: xiaomiDeviceCode,
        productId: product.product_id,
        variantId: variant.variant_id
      })) as { files?: PaidFile[]; batchId?: number } | null;
      if (!info?.batchId) throw new Error(paidSelectionChanged);
      batch = { addr, batchId: info.batchId };
      if (connected.current.addr !== addr || !connectedStateRef.current) throw new Error(paidTargetChanged);
      const files = info.files ?? [];
      const removed = absentPaidDials(variant, infoAddr === addr ? confirmedDialIds : null);
      const { picked, selected, updateMode } = paidBatchSelection(
        files, variant.has_update ? (variant.update_file_ids ?? []) : [], removed,
      );
      const pkgByFile = new Map((variant.packages ?? []).map(p => [p.file_id, p]));
      const picker: PaidInstallPicker = {
        product,
        variant,
        batch,
        files,
        picked,
        updateMode,
        status: files.map(f => {
          const p = updateMode ? pkgByFile.get(f.file_id) : undefined;
          if (!p || removed.has(f.file_id)) return "normal";
          if (p.new) return "new";
          return p.needs_update ? "update" : "latest";
        }),
      };
      // 排除已删款式后即使只剩一项，也让用户有机会手动选回。
      return { batch, selected, picker, autoInstall: selected.length === 1 && !removed.size };
    } catch (error) {
      discardPaidBatch(batch);
      throw error;
    }
  };

  const transferPaidResource = async (
    product: PaidProduct, variant: PaidVariant, addr: string, fileIds: string[] | null, batch: PaidBatch | undefined,
    firmwareTarget: { model?: string | null; productDevice?: string | null; firmwareVersion: string; deviceCode: string } | null,
    link: PluginLink | null, companionTakeover?: ResourcePluginInstallConfig, dependencies: readonly string[] = [],
  ) => {
    const inv = invoke;
    if (!inv || !isActiveConnection(addr)) throw new Error(paidTargetChanged);
    const isApp = isPaidQuickApp(product, variant);
    const code = resourceDeviceCode(variant) ?? resourceDeviceCode(product);
    const r = (await withStallGuard(
      inv("paid_install", {
        addr,
        productId: product.product_id,
        variantId: variant.variant_id,
        deviceName: connected.current.name || null,
        fileIds,
        batchId: batch?.batchId ?? null,
        firmwareTarget,
        deviceCode: xiaomiDeviceCode ?? code,
        resourceKind: isApp ? "quickapp" : null,
        packageName: isApp ? resourcePackage(variant) ?? resourcePackage(product) : null
      }),
      () => inv("cancel_paid_install")
    )) as {
      lastId?: string | null;
      installedIds?: string[];
      installed?: number;
      total?: number;
      doneIds?: string[];
      cancelled?: boolean;
    } | null;

    const installedId = r?.lastId ?? null;
    const linkedIds = isApp ? [resourcePackage(variant) ?? resourcePackage(product) ?? installedId] : r?.installedIds ?? [installedId];
    if (!isApp || (r?.installed ?? 0) > 0) {
      for (const id of linkedIds) if (id) {
        forgetInstalledResource(addr, isApp ? "appPackage" : "watchfaceId", id);
        writeLink(linkKey(addr, isApp ? "app" : "dial", id), link);
      }
    }
    if (!r?.cancelled && (r?.installed ?? 0) > 0 && (variant.ext?.paidSupplement || product.ext?.paidSupplement || firmwareTarget || resourceProfile(variant) || resourceProfile(product) || companionTakeover || dependencies.length)) {
      recordResource(selectedDevice.id, { ...variant,
        resourceKind: isApp ? "quickapp" : firmwareTarget ? "native_bin" : "watchface",
        ext: { ...product.ext, ...variant.ext } },
        product.product_id, product.name, linkedIds[0], companionTakeover ? "supplement" : undefined, dependencies);
    }
    return { r, installedId };
  };

  return {
    paidCompanionRequest, dispatchPaidCompanion, authorizePaidInstaller,
    showPaidAccessIssue, readPaidSelection, transferPaidResource,
  };
}
