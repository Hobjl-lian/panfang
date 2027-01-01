import type { Dispatch, RefObject, SetStateAction } from "react";
import { invoke, type MarketList, type MarketFace, type MarketBanner } from "../../tauri";
import type { DeviceItem } from "../types";
import { marketReadGuard, readMarketScreen, type useMarketPager } from "../useMarketPager";
import { catalogueRequest } from "../catalogueRequest";
import { DEMO_MARKET_APPS } from "../constants";
import { startPerf } from "../perf";
import { readMarketAppsCache, readMarketFacesCache, writeMarketAppsCache, writeMarketFacesCache } from "../marketCache";

type Pager = Pick<ReturnType<typeof useMarketPager>, "start" | "fail">;
type Setter<T> = Dispatch<SetStateAction<T>>;

interface MarketInputs {
  selectedDevice: DeviceItem;
  isDeviceConnected: boolean;
  connected: RefObject<{ addr: string | null; name: string | null }>;
  deviceVendor: () => "xiaomi" | "vivo";
  connectToken: RefObject<number>;
  resourceModel: string;
  resourceFirmware: string | null;
  resourceCode: string | null;
  roundScreenModel: string | null;
  resourceBucket: string;
  memberTier: "top" | "basic" | null;
  marketScope: string;
  marketScopeRef: RefObject<string>;
  getMarketBucket: () => string;
  marketScreenReads: RefObject<Map<string, Promise<[number, number] | null>>>;
  marketListRequest: RefObject<number>;
  marketAppsRequest: RefObject<number>;
  marketAppsCacheKey: RefObject<string>;
  marketAppsPendingKey: RefObject<string>;
  marketInflightKeyRef: RefObject<string | null>;
  pagedFacesKey: RefObject<string | null>;
  pagedAppsKey: RefObject<string | null>;
  facePager: Pager;
  appPager: Pager;
  marketFaces: MarketFace[];
  marketLoaded: boolean;
  marketApps: MarketFace[];
  marketAppsLoaded: boolean;
  setMarketFaces: Setter<MarketFace[]>;
  setMarketBanners: Setter<MarketBanner[]>;
  setMarketLoaded: Setter<boolean>;
  setMarketLoading: Setter<boolean>;
  setMarketError: Setter<string | null>;
  setMarketDetail: Setter<MarketFace | null>;
  setMarketScreen: Setter<[number, number] | null>;
  setMarketNinePro: Setter<boolean>;
  setMarketDeviceCode: Setter<string | null>;
  setMarketRevision: Setter<number | undefined>;
  setFaceSnapshot: Setter<string | undefined>;
  setAppSnapshot: Setter<string | undefined>;
  setMarketApps: Setter<MarketFace[]>;
  setAppCatalogue: Setter<{ hasCanopusModules: boolean | undefined; hasResourcePacks: boolean | undefined; }>;
  setMarketAppsLoaded: Setter<boolean>;
  setMarketAppsLoading: Setter<boolean>;
  setMarketAppsError: Setter<string | null>;
}

export function createMarketLoaders({
  selectedDevice, isDeviceConnected, connected, deviceVendor, connectToken,
  resourceModel, resourceFirmware, resourceCode, roundScreenModel, resourceBucket, memberTier,
  marketScope, marketScopeRef, getMarketBucket, marketScreenReads,
  marketListRequest, marketAppsRequest, marketAppsCacheKey, marketAppsPendingKey,
  marketInflightKeyRef, pagedFacesKey, pagedAppsKey, facePager, appPager,
  marketFaces, marketLoaded, marketApps, marketAppsLoaded,
  setMarketFaces, setMarketBanners, setMarketLoaded, setMarketLoading, setMarketError,
  setMarketDetail, setMarketScreen, setMarketNinePro, setMarketDeviceCode, setMarketRevision,
  setFaceSnapshot, setAppSnapshot, setMarketApps, setAppCatalogue, setMarketAppsLoaded,
  setMarketAppsLoading, setMarketAppsError,
}: MarketInputs) {
  const queryMarketScreen = (inv: NonNullable<typeof invoke>) => {
    const args = {
      model: roundScreenModel || resourceModel,
      addr: connected.current.addr || null,
      device: roundScreenModel ? null : connected.current.name || selectedDevice.name || null,
    };
    return readMarketScreen(marketScreenReads.current, resourceBucket, connectToken.current, args, async () => {
      const result = await catalogueRequest(inv("paid_device_screen", args), 2500) as { screen?: [number, number] | null } | null;
      return result?.screen ?? null;
    });
  };

  const loadMarket = async (silent = false, isCurrent = () => true) => {
    const inv = invoke;
    if (!inv) {
      setMarketLoaded(true);
      return;
    }
    if (marketScopeRef.current !== marketScope) return;
    const model = resourceModel;
    const inflightKey = marketScope;
    if (marketInflightKeyRef.current === inflightKey) {
      // 同一设备的请求已在路上（例如冷启动后台已发起），直接等待其落地不作废重发
      if (!silent && !marketLoaded) setMarketLoading(true);
      return;
    }
    // A background tab refresh must not truncate a paged list under the user's scroll position.
    if (silent && pagedFacesKey.current === inflightKey) return;
    pagedFacesKey.current = null;
    facePager.start();
    const activeRequest = marketReadGuard(marketScopeRef, marketScope, marketListRequest);
    marketInflightKeyRef.current = inflightKey;
    const current = () => isCurrent() && activeRequest();
    const end = startPerf("loadMarket", { silent });
    let ok = false;
    if (!silent || getMarketBucket() !== resourceBucket || !marketLoaded) {
      setMarketLoading(true);
      setMarketError(null);
    }
    try {
      let screen: [number, number] | null = null;
      const previewUnconnected = deviceVendor() === "xiaomi" && !isDeviceConnected && !connected.current.addr &&
        !resourceCode && !model && !selectedDevice.id && !selectedDevice.name;
      try {
        if (!previewUnconnected) screen = await queryMarketScreen(inv);
      } catch {
        /* 认不出型号：不按画布过滤 */
      }
      if (!current()) return;
      setMarketScreen(screen);
      // 型号一起带上：9 Pro 与 10 Pro 同屏 336×480，服务端要靠型号才能把
      // 「屏蔽小米手环 9 Pro」的资源筛掉。名字兜底给只有名字没有型号的上报路径。
      const marketDeviceName = isDeviceConnected ? connected.current.name : null;
      const marketArgs: Record<string, string | number | boolean | null> = {
        deviceCode: resourceCode,
        deviceFirmware: resourceFirmware,
        model: model || null,
        addr: connected.current.addr || selectedDevice.id,
        device: marketDeviceName || null,
        // 同屏跨品牌各看各的（vivo 432 与红米 432×514 撞屏）
        vendor: deviceVendor(),
        // 会员档位：服务端据此把付费条目换成 ¥1 / ¥0（只影响显示）
        member: memberTier || null
      };
      if (previewUnconnected) {
        // 安卓命令使用 camelCase，转发给集市时对应 preview_unconnected。
        marketArgs.previewUnconnected = true;
      }
      if (screen) {
        marketArgs.w = screen[0];
        marketArgs.h = screen[1];
      }
      const d = (await catalogueRequest(inv("market_list", {...marketArgs, marketOffset:0}))) as MarketList | null;
      if (!current()) return;
      if (!Array.isArray(d?.faces)) throw new Error("表盘目录格式异常");
      if (d?.configRevision != null) setMarketRevision(d.configRevision);
      const faces = d.faces;
      const banners = Array.isArray(d?.banners) ? d.banners : [];
      const ninePro = !!d?.ninePro;
      const devCode = d?.deviceCode ?? (typeof marketArgs.deviceCode === "string" ? marketArgs.deviceCode : null);
      setMarketNinePro(ninePro);
      setMarketDeviceCode(devCode);
      setFaceSnapshot(d.snapshot);
      setMarketFaces(faces);
      pagedFacesKey.current = d?.nextOffset ? inflightKey : null;
      facePager.start(d, {
        current: activeRequest,
        load: async (marketOffset,marketSnapshot) => await catalogueRequest(inv("market_list",{...marketArgs,marketOffset,marketSnapshot: marketSnapshot || undefined})) as MarketList,
        append: rows => {
          setMarketFaces(prev=>prev.concat(rows));
          setMarketDetail(prev=>prev ? rows.find(f=>f.id===prev.id)??prev : prev);
        },
        reset: (page, batches) => {
          if (page.configRevision != null) setMarketRevision(page.configRevision);
          const all = page.faces.concat(...batches);
          setFaceSnapshot(page.snapshot);
          setMarketFaces(all);
          setMarketBanners(page.banners);
          setMarketDetail(prev => prev ? all.find(f => f.id === prev.id) ?? prev : prev);
          pagedFacesKey.current = page.nextOffset ? inflightKey : null;
          writeMarketFacesCache(resourceBucket, {
            faces: page.faces, snapshot: page.snapshot, configRevision: page.configRevision, banners: page.banners, screen, ninePro, deviceCode: devCode, updatedAt: Date.now(),
          });
        },
      });
      ok = true;
      // 写入本设备集市快照，下次杀后台重开秒出列表
      writeMarketFacesCache(
        resourceBucket,
        { faces, banners, snapshot: d.snapshot, configRevision: d?.configRevision, screen, ninePro, deviceCode: devCode, updatedAt: Date.now() }
      );
      // 详情页开着时，把它也换成最新那份（更新/已安装标记跟着走）；
      // 换成 9 Pro 后这条被屏蔽时列表里已经没有它，旧对象留着但按钮会置灰
      setMarketDetail(prev => (prev ? faces.find(f => f.id === prev.id) ?? prev : prev));
      setMarketBanners(banners);
      setMarketError(null);
      setMarketLoaded(true);
    } catch (err) {
      if (!current()) return;
      console.error("[market_list]", err);
      facePager.fail();
      // A foreground visit can join the cold-start request. Without visible
      // data, a failed background request must still offer a retry.
      const visible = getMarketBucket() === resourceBucket ? marketFaces : readMarketFacesCache(resourceBucket)?.faces;
      if (!silent || !visible?.length) setMarketError("加载失败，请检查网络后重试");
      setMarketLoaded(true);
    } finally {
      end({ ok, stale: !current() });
      if (marketInflightKeyRef.current === inflightKey && activeRequest()) {
        marketInflightKeyRef.current = null;
      }
      if (current()) setMarketLoading(false);
    }
  };

  /** 后台静默问一次（启动时把「免费表盘有更新」的角标点亮，不打扰界面） */
  const refreshMarketUpdatesBg = (isCurrent?: () => boolean) => loadMarket(true, isCurrent);

  /** 集市快应用：与表盘同一套设备画布/型号参数，额外带 restype=quickapp */
  const loadMarketApps = async (silent = false) => {
    const inv = invoke;
    const cacheKey = marketScope;
    if (!inv) {
      // 浏览器预览：直接用演示数据（画布与演示设备一致，详情页才能正常出安装按钮）
      setMarketScreen([212, 520]);
      marketAppsCacheKey.current = cacheKey;
      setMarketApps(DEMO_MARKET_APPS);
      setAppCatalogue({ hasCanopusModules: false, hasResourcePacks: false });
      setMarketAppsLoaded(true);
      return;
    }
    if (marketScopeRef.current !== marketScope || marketAppsPendingKey.current === cacheKey) return;
    if (silent && pagedAppsKey.current === cacheKey) return;
    pagedAppsKey.current = null;
    const end = startPerf("loadMarketApps", { silent });
    let ok = false;
    marketAppsPendingKey.current = cacheKey;
    appPager.start();
    const current = marketReadGuard(marketScopeRef, marketScope, marketAppsRequest);
    setMarketAppsLoading(!silent || getMarketBucket() !== resourceBucket || !marketAppsLoaded);
    setMarketAppsError(null);
    try {
      const model = resourceModel;
      let screen: [number, number] | null = null;
      try {
        screen = await queryMarketScreen(inv);
      } catch {
        /* 认不出型号：不按画布过滤 */
      }
      if (!current()) return;
      const marketDeviceName = isDeviceConnected ? connected.current.name : null;
      const args: Record<string, string | number | null> = {
        deviceCode: resourceCode,
        deviceFirmware: resourceFirmware,
        model: model || null,
        addr: connected.current.addr || selectedDevice.id,
        device: marketDeviceName || null,
        vendor: deviceVendor(),
        member: memberTier || null,
        restype: "quickapp"
      };
      if (screen) {
        args.w = screen[0];
        args.h = screen[1];
      }
      const d = (await inv("market_list", {...args, marketOffset:0})) as MarketList | null;
      if (!current()) return;
      if (!Array.isArray(d?.faces)) throw new Error("应用目录格式异常");
      if (d?.configRevision != null) setMarketRevision(d.configRevision);
      const nextApps = d.faces;
      setMarketScreen(screen);
      marketAppsCacheKey.current = cacheKey;
      setAppSnapshot(d.snapshot);
      setMarketApps(nextApps);
      const sections = { hasCanopusModules: d?.hasCanopusModules, hasResourcePacks: d?.hasResourcePacks };
      setAppCatalogue(sections);
      pagedAppsKey.current = d?.nextOffset ? cacheKey : null;
      appPager.start(d, {
        current,
        load: async (marketOffset,marketSnapshot) => await inv("market_list",{...args,marketOffset,marketSnapshot: marketSnapshot || undefined}) as MarketList,
        append: rows => {
          setMarketApps(prev=>prev.concat(rows));
          setMarketDetail(prev=>prev ? rows.find(f=>f.id===prev.id)??prev : prev);
        },
        reset: (page, batches) => {
          if (page.configRevision != null) setMarketRevision(page.configRevision);
          const apps = page.faces;
          const all = apps.concat(...batches);
          const sections = { hasCanopusModules: page.hasCanopusModules, hasResourcePacks: page.hasResourcePacks };
          setAppSnapshot(page.snapshot);
          setMarketApps(all);
          setMarketDetail(prev => prev ? all.find(f => f.id === prev.id) ?? prev : prev);
          setAppCatalogue(sections);
          pagedAppsKey.current = page.nextOffset ? cacheKey : null;
          writeMarketAppsCache(resourceBucket, { ...sections, apps, snapshot: page.snapshot, configRevision: page.configRevision, screen, updatedAt: Date.now() });
        },
      });
      ok = true;
      writeMarketAppsCache(
        resourceBucket,
        { ...sections, snapshot: d.snapshot, configRevision: d?.configRevision, apps: nextApps, screen, updatedAt: Date.now() }
      );
      setMarketDetail(prev => (prev ? nextApps.find(f => f.id === prev.id) ?? prev : prev));
      setMarketAppsLoaded(true);
    } catch (err) {
      if (!current()) return;
      console.error("[market_list/quickapp]", err);
      appPager.fail();
      const visible = getMarketBucket() === resourceBucket ? marketApps : readMarketAppsCache(resourceBucket)?.apps;
      if (!silent || !visible?.length) setMarketAppsError("加载失败，请检查网络后重试");
      setMarketAppsLoaded(true);
    } finally {
      end({ ok, stale: !current() });
      if (current()) {
        marketAppsPendingKey.current = "";
        setMarketAppsLoading(false);
      }
    }
  };

  return { queryMarketScreen, loadMarket, refreshMarketUpdatesBg, loadMarketApps };
}
