import { flushSync } from "react-dom";
import { hasSheetLayer, subscribeLayers, topSheetLayer } from "./app/visibleLayers";
import { collectMarketUpdates, marketUpdateStatus, quickAppUpdates, quickAppsAfterInstall, updateCheck, updateDialIds } from "./app/marketUpdates";
import { MarketSecondary } from "./pages/MarketBrowser";
import { type MarketChannel, type MarketPage, type MarketSession, channels } from "./app/marketDiscovery";
import { useMarketPlugins } from "./plugin/PluginMarketTab";
import type { MarketHome } from "./tauri";
import { bundleKey } from "./plugin/bundleSpec";
import { InterruptedPack, packPhase, watchInstallQueue, type InstallQueueTask } from "./plugin/resourceInstallBridge";
import { bundleChoices, type BundleStatus, type BundledDagNode } from "./plugin/bundledResources";
import { bundleQueryMessage, faceKey, loadBundleCatalogue, pluginBundleStatus, type BundleReply } from "./app/bundleCatalogue";
import { afterBundleRoot, installedBundleIds, type BundledResourceSpec } from "./plugin/types";
import { archiveIssue, bindingError, guideUpgrade, safeMessage } from "./app/errorDisplay";
import { pluginErrorText } from "./plugin/displayError";
import { resourcePurpose, type ResourcePurpose } from "./app/resourceProfile";
import { marketUsesDial, paidPurpose } from "./app/marketUtils";
import { syncMarketTier, useMarketPager } from "./app/useMarketPager";
import { useGrowth } from "./app/useGrowth";
import { paidBatchIssue, paidTargetChanged, type PaidBatch } from "./app/paidBatch";
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useId, useMemo, lazy, Suspense } from "react";
import appIcon from "./assets/app-icon.png";
import afdianIcon from "./assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewCornerRadius, previewImageScale } from "./DialPreviewFrame";
import {
  equivalentS3S4Canvas,
  getXiaomiDeviceCode,
  isFirmwareBound,
  isMarketQuickApp,
  marketModelBlocked,
  matchesResourceCode,
  matchesResourceScreen,
  isPaidMarketFace,
  isPaidQuickApp,
  paidMaintenanceNotice,
  paidQuickAppStatus,
  paidVariantPaused,
  resolvePaidResources,
  selectPaidVariant,
  variantMatchesVendor,
  selectFirmwareVariant,
  parseVersionCode,
  resourceDeviceCode,
  resourceKind,
  resourcePackage,
  resourceVersionCode,
  type XiaomiDeviceInfo,
} from "./app/firmwareResources";
import {
  invoke,
  listen,
  bytesToB64,
  b64ToBytes,
  b64ToDataUrl,
  dataUrlToB64,
  sniffImageMime,
  normalizeWfList,
  frameSizeFor,
  DEMO_SCREEN,
  type CloudDevice,
  type WfListItem,
  type ArchiveEntry,
  type ArchiveData,
  type SavedPhoto,
  type LayerModelDoc,
  type ScreenInfo,
  type PhotoCrop,
  setInstallBackLock,
  setMandatoryUpdateBackLock,
  setKeepScreenOn,
  openWebViewSettings,
  androidWebViewMajor,
  appUpdateCheck,
  type AppUpdateCheck,
  type GenParams,
  type GenPhoto,
  type GenPlan,
  defaultGenParams,
  genericGenPlan,
  genLocksOf,
  applyGenLocks,
  randomWatchfaceId,
  formatBytes,
  type LocalPayloadProbe,
  type MarketFace,
  type MarketTrialManifest,
  type MarketTrialFile,
  type TrialSelection,
  type MarketBanner,
  launchQuickApp,
} from "./tauri";
import { BottomSheet, InstallSheet, FlipToggleRow, PfButton, PfButtonGroup, PfTextButton, type InstallSheetPhase } from "./components";
import { PF_LARGE_ACTION_CLASS } from "./components/Button";
import type { InstallRecoveryAction } from "./components/InstallSheet";
import { FlapRescueSheet } from "./components/FlapRescueSheet";
import { OrderClaimSheet, type OrderClaimResult } from "./components/OrderClaimSheet";
import { MiLogConnectSheet } from "./components/MiLogConnectSheet";
import {
  SecondaryOptionGuardSheet,
  type SecondaryOptionGuardKind,
} from "./components/SecondaryOptionGuardSheet";
import { useFitnessAppStatus } from "./components/useFitnessAppStatus";
import { resetScroll, useScrollMemory } from "./useScrollMemory";
import {
  applyTheme,
  readThemeMode,
  saveThemeMode,
  watchSystemTheme,
  type ThemeMode
} from "./theme";
import {
  applyFontSize,
  readFontSizeMode,
  saveFontSizeMode,
  type FontSizeMode
} from "./font";
import {
  Lightning, CaretRight, FolderOpen, House, SlidersHorizontal, Watch,
  CircleNotch, CaretLeft, X, ArrowsClockwise, Flame, Heart,
  Footprints, CaretDown, Plus, GearSix, ArrowSquareOut,
  Info, ShieldCheck, FileText, Scroll, Code, DotsThree, ArrowClockwise,
  ArrowCounterClockwise, MagnifyingGlassPlus, MagnifyingGlass, SunDim, Palette, Drop, IconContext,
  LockSimple, VideoCamera, Images, Stack,
  User, Storefront, Copy, CopySimple, CrownSimple,
  Package, DownloadSimple
} from "@phosphor-icons/react";

import type {
  FlowStep,
  PaidPackageStatus,
  PaidVariant,
  PaidProduct,
  PaidListResponse,
  PaidFile,
  PaidInstallRecord,
  DeviceItem,
  InstalledDial,
  InstalledQuickApp,
  VideoDialProject,
  DepthDialProject,
  DialFeatureEntry,
  ContainerCard,
  AccordionSection,
  TabKey,
  OnboardingSource,
  ActionMenuItem,
  ActionMenuState,
  PersistedUi,
} from "./app/types";
import {
  DIAG_SUPPORT_CARD,
  DIAG_SUPPORT_ROW,
  DIAG_SUPPORT_ICON,
  DIAG_SUPPORT_TITLE,
  DIAG_SUPPORT_SUBTITLE,
  DIAG_SUPPORT_TRAILING,
  DIALOG_ACTION_PAIR,
  DEVICE_CODE_LABELS,
  deviceCodeLabel,
  LEGAL_BASE,
  BEIAN_URL,
  MOCK_DEVICES,
  DIAL_FEATURE_MAP_KEY,
  LARGE_STYLES,
  LARGE_COLORS,
  LARGE_CONTAINERS_TOP,
  LARGE_CONTAINERS_BOTTOM,
  INITIAL_WALLPAPERS,
  DEMO_CONTAINERS,
  APP_UPDATE_SNOOZE_MS,
  VIDEO_NOTICE_ACK_KEY,
  TAB_TITLES,
  TOPBAR_H,
  TITLE_END_TOP,
  TITLE_SWITCH_AT,
  HIDDEN_DEVICES_KEY,
  ROUTES,
  KNOWN_ROUTES,
  PREVIEW_MAX_H,
  WEBVIEW_MIN_MAJOR,
} from "./app/constants";
import {
  readStoredFlag,
  storeFlag,
  readStoredList,
  storeList,
  readUpdateSnooze,
  readOnboarding, storeOnboarding, readLastConnectedBrand, storeLastConnectedBrand,
  readVivoDevices,
  storeVivoDevices,
  parseRoute,
  readPersistedUi,
  writePersistedUi,
  sanitizeBootStack, migratedPluginTab,
} from "./app/storage";
import { displayBrand, devicesOfBrand, emptySelection, restoreSelection, xiaomiAction } from "./app/deviceBrand";
import {
  formatShortDeviceLabel,
  inferDeviceScreen,
  genSlotLabel,
  formatEta,
  dedupeNames,
  slotLabelFor,
  profileFromAccount,
  fmtBattery,
  fmtSize,
  orderDevicesForSwitch,
  formatDeviceAddr,
} from "./app/helpers";
import {
  findOwnedPaidForMarketFace,
  marketInstallState,
  isMarketQuickAppInstalled,
} from "./app/marketUtils";
import { catalogueRequest } from "./app/catalogueRequest";
import { createOrderScope } from "./app/marketOrder";
import { PhotoCatalogPage } from "./pages/PhotoCatalogPage";
import { belongsToPhoto, installedPhotoId, isAlbumFace, photoFiles, type PhotoSources } from "./app/photoTemplates";
import { createPaidInstallReader } from "./app/paidInstalls";
import { createNavigationHistory } from "./app/navigationHistory";
import { creatorFor, scrollBehavior, transitionPage, useRouteMotion } from "./hooks/usePageMotion";
import { useRubberBand } from "./hooks/useRubberBand";
import {
  GenSwatchGrid,
  DeviceCard,
  WebViewGateScreen,
} from "./components/AppSubComponents";

import { AppContext } from "./app/AppContext";
import { OnboardingPages } from "./pages/OnboardingPages";
import { startPerf, measurePerf } from "./app/perf";
import {
  deviceDialKey, emptyDeviceSnapshot, forgetDeviceSnapshots, normalizeMac,
  deviceSnapshotAddresses, readDeviceSnapshot, updateDeviceSnapshot, type DeviceSnapshot
} from "./app/deviceStore";
import { paidAccountKey, paidCacheBucketKey, readPaidDisplay, writePaidDisplay } from "./app/paidCache";
import {
  marketCacheBucketKey,
  invalidateMarketCatalogue,
  readMarketAppsCache,
  readMarketFacesCache,
} from "./app/marketCache";
import { isCanopusModule, isResourcePack, resourceCreator } from "./app/firmwareResources";
import { packReloadGuide, packUpdateGuide, resourceProfile } from "./app/resourceProfile";
import { matchOfficialComponent, neededComponent, requireRuntime, RuntimeProblem, sameRuntimeScope,
  type RuntimeOffer, type RuntimeScope, type RuntimeSetup } from "./app/runtimeSetup";
import { extractRuntimeMinRequirement, meetsVersion, missingRequirement, officialHardwareMatches, type RuntimeMinRequirement } from "./app/resourceRequirements";
import { sameInstalledApp, sameInstalledDial, sameSession, type RemovalSession } from "./app/deviceRemoval";
import { usePaidSupplement } from "./app/controllers/usePaidSupplement";
import { paidSupplementRecord, readResourceRecords, recordResource, completeSupplement, supplementReady, forgetInstalledResource, pruneResourceRecords } from "./app/resourceRecords";
import { grantRequirement, verifiedInstaller, type PaidPluginGrant } from "./plugin/paidAuthorization";
import { selectDeviceSection } from "./app/deviceSections";
import { MainTabsView } from "./pages/MainTabsView";
import { SettingsSubPages } from "./pages/SettingsSubPages";
import { PaidAndPhotoPages } from "./pages/PaidAndPhotoPages";
import { MarketDetailPage } from "./pages/MarketDetailPage";
import { AboutPages } from "./pages/AboutPages";
import { localCheckState, localTitle, freeDialId } from "./app/localInstall";
import { checkLocalTargets, moduleName } from "./app/localTargets";
import { bundleInstallPause, installIssue, missingPurchase, purchaseIssue, rebootNotice, translatedInstallMessage, unknownInstall } from "./app/installIssues";
import { useHighRiskConfirmation } from "./app/useHighRiskConfirmation";
import { SheetLayer } from "./components/ModalSheet";
import { ExternalLinkSheet } from "./components/ExternalLinkSheet";
import { useBottomBarHeight } from "./hooks/useBottomBarHeight";
import { PagePlaceholder } from "./components/PagePlaceholder";
import { PageTopBar } from "./components/PageTopBar";
import { AppOverlays } from "./components/AppOverlays";
import { ResourceHistorySheet, type HistoryRequest } from "./components/ResourceHistory";
import { AppUpdateSheet } from "./components/AppUpdateSheet";
import {
  bundledDeviceInstallRollback,
  cancelCanopusQueueTask,
  clearTwoStageProgress,
  getTwoStageInstallState,
  subscribeTwoStageInstallState,
  completeQueuedCanopusCompanionInstall,
  dismissStandalonePluginQueueTask,
  completeDirectTakeoverInstall,
  completeTwoStageCompanionInstall,
  dispatchPluginResourceInstall,
  enqueueCanopusModuleInstall,
  evaluateInstalledPluginsKillSwitch,
  evaluatePurePluginCompatibility,
  executeBundledInstallPlan,
  fetchInstalledPlugins,
  findTargetTakeoverPlugin,
  getPluginSyncState,
  hasRealEntityPackage,
  installExtensionQueue,
  dialogRequestQueue,
  permissionRequestQueue,
  isPlaceholderPluginVariantId,
  isPurePluginDeliveryProduct,
  normalizeResourcePluginExt,
  phase4InstallOverlayStore,
  PluginDetailPage,
  PluginHostOverlays,
  PluginManagePage,
  PluginRunPage,
  resolveCanopusExactFirmwares,
  setPluginClientAppVersion,
  startTwoStageProgress,
  syncPluginUpdatesAndKillSwitch,
  updateTwoStageProgress,
  waitForPluginQueueTask,
  type BundledInstallNodeResult,
  type InstalledPluginInfo,
  type ResourcePluginExt,
  type ResourcePluginInstallConfig,
} from "./plugin";
import { readMandatoryUpdate, rememberMandatoryUpdate } from "./app/updateStorage";
import { diagnosticModel } from "./app/diagnosticModel";
import { reportFailure, setDiagnosticScene } from "./app/diagnosticEvents.ts";
import { deferUpdatePrompt, shareUpdateCheck, type PendingUpdateCheck } from "./app/updatePolicy";

import { CreatorPlaybackPaused } from "./components/CreatorPlayback";
import { loadDepthStudio, loadVideoStudio, useCreatorWarmup } from "./hooks/useCreatorWarmup";
const VideoWatchface = lazy(loadVideoStudio);
import PhotoTrialPage, { WallpaperGenPage } from "./pages/PhotoTrialPage";
const DepthWatchface = lazy(loadDepthStudio);
const DialEditorPage = lazy(() => import("./pages/DialEditorPage").then(module => ({ default: module.DialEditorPage })));

const agreementVersion = "2026-12-22-r2";
const CONNECT_SOFT_TIMEOUT_HINT = "连接未完成，请在手环上进入「连接新手机」后重试";

import { usePluginInstallSheet } from "./plugin/usePluginInstallSheet";
import { useRequiredPlugin } from "./plugin/useRequiredPlugin";
import { indexAppRequirements, linkKey, readLink, writeLink, type AppRequirement, type PluginLink } from "./plugin/requiredPlugin";
import { DeviceToolsProvider } from "./app/DeviceToolsContext";
import DeviceMusicPage from "./pages/DeviceMusicPage";
import DeviceRecordingsPage from "./pages/DeviceRecordingsPage";
import DeviceDetailPage, { useDeviceStorage } from "./pages/DeviceDetailPage";
import {
  AUTHKEY_SYNC_HINT, AUTHKEY_MISSING_HINT, AUTHKEY_INVALID_HINT, AUTHKEY_DEVICE_MISSING_HINT,
  authkeyPreflightHint, isValidAuthkey, cloudRefreshFailure, findCloudDevice, connectHintFor,
} from "./app/connectionMessages";
import { createErrorMessages, loginMessage, QUICKAPP_LIMIT_TITLE, MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN } from "./app/errorMessages";
import { usePluginFrontBridge } from "./app/controllers/usePluginFrontBridge";
import { useDiagnosticsController } from "./app/controllers/useDiagnosticsController";
import { registerInstallProgress } from "./app/controllers/registerInstallProgress";
import { useWallpaperPreview } from "./app/controllers/useWallpaperPreview";
import { createMarketLoaders } from "./app/controllers/createMarketLoaders";
import { createPaidTransfer, type PaidInstallPicker } from "./app/controllers/createPaidTransfer";

function useAppController() {
  // 启动时读一次上次退出时的界面态：页面栈 + 账号资料 / 设备 / 表盘列表 / 编辑中的表盘
  const [boot] = useState(() => {
    const saved = readPersistedUi();
    const lastBrand = readLastConnectedBrand();
    const { device, previousBrand } = restoreSelection(
      saved?.device ?? null, lastBrand, readOnboarding(), readVivoDevices(),
      deviceSnapshotAddresses(), readStoredList(HIDDEN_DEVICES_KEY), readDeviceSnapshot
    );
    if (saved && device !== saved.device) {
      saved.device = device;
      saved.dials = [];
      saved.editingDial = null;
    }
    const stack = sanitizeBootStack(saved);
    const top = parseRoute(stack[stack.length - 1]);
    return {
      saved,
      stack,
      step: top.step,
      tab: top.tab,
      profile: saved?.profile ?? null,
      lastBrand,
      previousBrand,
      device,
      dials: saved?.device ? saved.dials ?? [] : [],
      deviceSnapshot: device ? readDeviceSnapshot(device.id) : undefined,
      editingDial: saved?.editingDial ?? null
    };
  });

  // 当前页面：从恢复出来的页面栈顶开始（恢复不了就是登录页）
  const [currentStep, setCurrentStep] = useState<FlowStep>(boot.step);

  // 主题：默认跟随系统，可在「设置 › 外观」里锁定浅色/深色。
  // 首帧由 main.tsx 在渲染前应用；这里负责后续切换与系统主题联动。
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readThemeMode());
  useEffect(() => {
    applyTheme(themeMode);
    if (themeMode !== "system") return;
    return watchSystemTheme(() => applyTheme("system"));
  }, [themeMode]);

  const changeThemeMode = (mode: ThemeMode) => {
    setThemeMode(mode);
    saveThemeMode(mode);
  };

  // 字号：三档（小 / 标准 / 大），落在 <html> 的 --pf-fs-scale 上，刻度在 type.css。
  // 首帧由 main.tsx 在渲染前应用；这里负责后续切换。
  const [fontSizeMode, setFontSizeMode] = useState<FontSizeMode>(() => readFontSizeMode());
  useEffect(() => {
    applyFontSize(fontSizeMode);
  }, [fontSizeMode]);

  const changeFontSizeMode = (mode: FontSizeMode) => {
    setFontSizeMode(mode);
    saveFontSizeMode(mode);
  };

  /**
   * 系统 WebView 版本门禁（安卓）：产物按 Tailwind v4 的基线打包，界面在旧内核上不是
   * 「丑一点」而是真的坏 —— 根容器用 `100dvh` 且没有 vh 兜底（拿不到高度 → 滚动区失效），
   * 半透明工具类的 color-mix、@property 注册、flex gap / :where / inset 也各有一道版本门槛。
   * （color-mix 这一项 Tailwind 4.3 起自带 hex 兜底，已经不再是最先坏的地方。）
   * 取不到版本号一律放行（桌面端 / 浏览器预览 / UA 里没有 Chrome 标记的内核）；
   * 更低的一档（< 88，前端 JS 可能根本解析不了）没法在 JS 里提示：MainActivity 会先
   * 问引擎能不能解析成品用到的那几个运算符，确认跑不起来才弹原生对话框。
   */
  const [webViewTooOld, setWebViewTooOld] = useState<number | null>(null);
  useEffect(() => {
    // 预览门禁页用：dev server 下加 ?pf_gate=1 强制显示（生产包不含这段）
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("pf_gate")) {
      setWebViewTooOld(105);
      return;
    }
    const major = androidWebViewMajor();
    if (major !== null && major < WEBVIEW_MIN_MAJOR) setWebViewTooOld(major);
  }, []);

  // 账号资料：登录时按输入的小米账号推导（手机号取尾号 4 位 / 邮箱取 @ 前一段）
  const [userProfile, setUserProfile] = useState(() => boot.profile ?? profileFromAccount(""));

  // 登录输入一律留空：只显示 placeholder 提示（不预填演示值，真机与浏览器演示同样留空）
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginMethod, setLoginMethod] = useState<"web" | "password" | null>(null);
  const active2faBrowserIdRef = useRef<number | null>(null);

  // 设备连接态
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [connectedId, setConnectedId] = useState<string | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<DeviceItem>(boot.device ?? (invoke ? { id: "", name: "", model: "", battery: null } : MOCK_DEVICES[0]));
  /** 反复断连弹窗：记住这次要重连的地址（事件回调里读最新 selectedDevice） */
  const [flapRescueOpen, setFlapRescueOpen] = useState(false);
  const [flapRescueAddr, setFlapRescueAddr] = useState<string | null>(null);
  const selectedDeviceRef = useRef(selectedDevice);
  selectedDeviceRef.current = selectedDevice;
  const [isDeviceDrawerOpen, setIsDeviceDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<OnboardingSource | "brands" | null>(null);
  const [onboarding, setOnboarding] = useState(readOnboarding);
  const [lastBrand, setLastBrand] = useState(boot.lastBrand);
  const chooseOnboarding = (brand: OnboardingSource) => {
    setOnboarding(brand);
    storeOnboarding(brand);
  };
  const [isDeviceSwitchingAnim, setIsDeviceSwitchingAnim] = useState(false);
  /**
   * 设备**真实**连接状态（第三轮 3）：杀后台/走远后连接其实断了，界面不能继续显示「已连接」。
   * 启动一律从 false 开始（不继承上次会话），之后由心跳 + 回到前台时的探测维持。
   */
  const [isDeviceConnected, setIsDeviceConnected] = useState(false);
  /** 心跳：连续失败次数（连续两次才判死，避免单次抖动误报掉线） */
  const heartbeatFailures = useRef(0);
  /** 心跳：同一时间只允许一个探测在飞 */
  const heartbeatInFlight = useRef(false);
  /** 正在安装 / 正在应用配置期间不探连接状态（把「忙」当成掉线会误报红点） */
  const deviceBusy = useRef(false);
  /**
   * 心跳兜底间隔与单次探测超时。
   * 主心跳已经搬到 Rust 连接总管（15s 一次，后台也跑，掉线会主动推 wf-link-* 事件）；
   * 前端的 60 秒兜底只防「总管万一没跑起来」，以及给界面留一条自己也能探活的路。
   */
  const HEARTBEAT_MS = 60000;
  const STATUS_PROBE_TIMEOUT_MS = 8000;
  /** 掉线后正在自动重连（Rust 接管）：设备行显示「重连中…」而不是「未连接设备」 */
  const [linkRetrying, setLinkRetrying] = useState(false);
  /** vivo 设置页展示：绑定状态 / 上次通道 */
  const [vivoBindState, setVivoBindState] = useState<{
    label?: string;
    channel?: string | null;
    isAuthed?: boolean | null;
  } | null>(null);
  // 设置 › 设备与连接：vivo 用户打开页面时拉一次绑定状态（失败静默）
  useEffect(() => {
    setVivoBindState(null);
    if ((currentStep !== "settings_device" && currentStep !== "device_detail") || deviceVendor() !== "vivo" || !isDeviceConnected) return;
    const addr = selectedDevice.id;
    let alive = true;
    void (async () => {
      try {
        const bind = await invoke?.("vivo_binding_state", { addr });
        if (!alive) return;
        setVivoBindState((bind as { label?: string; channel?: string | null } | null) ?? null);
      } catch (err) {
        if (alive) console.error("[settings_device] 读取 vivo 信息失败：", err);
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentStep, isDeviceConnected, selectedDevice.id]);
  /** 连接状态的镜像（事件回调里读它，不用可能陈旧的 state —— 铁律③：用真实状态判断） */
  const connectedStateRef = useRef(false);
  /** 掉线信号：安装/应用期间掉线 → 立刻失败，不等停滞看门狗（25 秒） */
  /** 「后台保持连接」引导只提示一次 */
  const LINK_HELP_FLAG = "panfang.linkHelpShown";
  /** 首页「第一次用？4 步上手」卡片：点开看过一次就不再出现（设置里仍可随时打开） */
  const ONBOARDING_FLAG = "panfang.onboardingSeen";
  /** 3 步聚光灯界面引导：看过一次就不再自动弹出 */
  const SPOTLIGHT_FLAG = "panfang.spotlightSeen";

  // 连接竞态控制：每次点设备生成递增令牌，只有最新一次尝试能改界面（旧请求的成功/失败/超时一律忽略）
  const connectToken = useRef(0);
  /** 最新一次尝试是否已结算（成功 / 失败 / 超时已发生） */
  const connectSettled = useRef(true);
  type PendingConnect = {
    addr: string;
    requestId?: string;
    previous?: { device: DeviceItem; wasOnline: boolean };
  };
  const pendingConnect = useRef<PendingConnect | null>(null);
  /** 排队兜底或建链硬超时，以及建链期间的软超时。 */
  const connectTimer = useRef<number | null>(null);
  const connectSoftTimer = useRef<number | null>(null);
  const connectStartUnlisten = useRef<(() => void) | null>(null);
  const connectBrand = useRef<"xiaomi" | "vivo" | null>(null);
  /** 冻结最近一次连接尝试的目标快照，连接失败时诊断上传不再丢失机型或串台 */
  const lastConnectTarget = useRef<{
    brand: "xiaomi" | "vivo";
    model: string | null;
    name: string | null;
    addr: string;
    attemptId: string;
    transport: "auto" | "spp" | "ble";
  } | null>(null);
  /** 清理旧会话、排队或漏收建链事件时的兜底。 */
  const CONNECT_START_FALLBACK_MS = 60000;
  /** 软进度提示阈值：15 秒只做温和提示，不判错、不累加失败次数 */
  const CONNECT_TIMEOUT_MS = 15000;
  /** 硬宽限上限：对齐后端 43 秒单一预算 + 调度余量，避免提前掐断仍可成功的连接 */
  const CONNECT_GRACE_MS = 48000;
  const clearConnectTimer = () => {
    for (const timer of [connectTimer, connectSoftTimer]) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    }
    const unlisten = connectStartUnlisten.current;
    connectStartUnlisten.current = null;
    unlisten?.();
  };


  /**
   * 失败打点：把「哪一步失败了、后端原话是什么」送给开发者后台（管理页「客户端诊断」）。
   * 屏幕上的文案完全不变（仍是 humanize 那句），这里只是让卖家第一次能看见失败——
   * 以前这类信号只进这台手机的 console，卖家那边什么都收不到。
   * 只发排障字段（步骤/错误码/脱敏错误/机型），发不出去不影响主流程。
   */
  const diagReport = (step: string, code: string, message: unknown, model?: string | null, info?: boolean) => {
    reportFailure(step, code, message, model === undefined ? connected.current.model : model, info);
  };

  const { customInstallError, humanize } = createErrorMessages(() => paidAfdianBound, diagReport);

  /** 原生命令返回前保留忙碌状态，进度停顿只更新等待提示。 */
  const INSTALL_STALL_MS = 35000;
  const installBeat = useRef(0);
  const [installStallCanCancel, setInstallStallCanCancel] = useState(false);
  const [installWaitStatus, setInstallWaitStatus] = useState<string | null>(null);
  const installStallCancelRef = useRef<(() => void) | null>(null);
  const [resourceTask, setResourceTask] = useState<InstallQueueTask | null>(null);
  const activeResourceTask = useRef<symbol | null>(null);
  const watchResourceQueue = (addr: string) => watchInstallQueue(addr, activeResourceTask, setResourceTask);
  const [cancelingSession, setCancelingSession] = useState<symbol | null>(null);
  const cancelingResource = cancelingSession === resourceTask?.session;
  const cancelResource = async () => {
    if (!invoke || !resourceTask || activeResourceTask.current !== resourceTask.session ||
        resourceQueue !== "queued" || cancelingResource) return;
    const { id } = resourceTask;
    setCancelingSession(resourceTask.session);
    try {
      await cancelCanopusQueueTask(id, invoke);
    } catch {
      // 排队与开始写入可能恰好同时发生，由状态查询校正。
      setResourceTask(prev => prev?.session === resourceTask.session ? { ...prev, status: "running" } : prev);
    } finally { setCancelingSession(prev => prev === resourceTask.session ? null : prev); }
  };
  const withStallGuard = async <T,>(promise: Promise<T>, requestCancel?: () => Promise<unknown>): Promise<T> => {
    const startedAt = Date.now();
    let cancelRequested = false;
    const cancel = async () => {
      if (!requestCancel || cancelRequested) return;
      cancelRequested = true;
      setInstallStallCanCancel(false);
      setInstallWaitStatus("正在等待本次安装停止…");
      try {
        const accepted = await requestCancel();
        if (accepted === false && installStallCancelRef.current === cancel) {
          cancelRequested = false;
          setInstallWaitStatus("当前无法取消，正在等待安装结果…");
        }
      } catch {
        if (installStallCancelRef.current === cancel) {
          cancelRequested = false;
          setInstallWaitStatus("当前无法取消，正在等待安装结果…");
        }
      }
    };
    installStallCancelRef.current = requestCancel ? cancel : null;
    const timer = window.setInterval(() => {
      if (cancelRequested) return;
      const idle = Date.now() - Math.max(installBeat.current, startedAt);
      setInstallStallCanCancel(!!requestCancel && idle >= INSTALL_STALL_MS);
      setInstallWaitStatus(idle >= INSTALL_STALL_MS ? "这一步等得有点久，正在等待安装结果…" : null);
    }, 1000);
    try {
      return await promise;
    } finally {
      window.clearInterval(timer);
      installStallCancelRef.current = null;
      setInstallStallCanCancel(false);
      setInstallWaitStatus(null);
    }
  };

  /** 每次点击至少让转圈显示这么久：否则「点不动」和「秒失败」在屏幕上看不出区别（排查困难） */
  const MIN_SPIN_MS = 400;
  /** 浮窗与底栏（Tab 栏/编辑页应用栏/裁剪页面板）的固定间距（px） */
  const TOAST_GAP = 16;

  const [activeTab, setActiveTab] = useState<TabKey>(boot.tab);
  useLayoutEffect(() => setDiagnosticScene(currentStep, activeTab), [currentStep, activeTab]);
  /**
   * 全局浮窗：success=绿勾（操作完成）；info=蓝色提示（下一步怎么做）；
   * error=红叉（失败/拒绝）。
   */
  const [toast, setToast] = useState<{ msg: string; kind: "success" | "info" | "error" } | null>(null);
  /** 当前提示条的自动关闭定时器：每次新提示先清旧的，避免连续 Toast 互相掐灭 */
  const toastTimerRef = useRef<number | null>(null);
  const { bottomBarH, mainBarH } = useBottomBarHeight(currentStep);

  // 设置项状态（本地持久化：localStorage）
  // 「本地资源安装」入口默认关闭（用户要求：首页默认只显示兑换付费表盘）
  const [enableLocalInstall, setEnableLocalInstall] = useState(() => readStoredFlag("panfang.enableLocalInstall", false));
  // 用户协议与隐私政策共用确认版本，使用统计单独记录。
  const agreementKey = "panfang.agreementVersion";
  const [agreementState, setAgreementState] = useState<{ open: boolean; isUpdate: boolean }>(() => {
    try {
      const saved = localStorage.getItem(agreementKey);
      if (saved === agreementVersion) return { open: false, isUpdate: false };
      return { open: true, isUpdate: Boolean(saved) };
    } catch {
      return { open: true, isUpdate: false };
    }
  });
  const agreementNotice = agreementState.open;
  const [statsChoice, setStatsChoice] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem("pf.stats.optin");
      return saved === null ? null : saved === "1";
    } catch {
      return null;
    }
  });
  const statsOptIn = statsChoice === true;
  const chooseStats = (on: boolean) => {
    setStatsChoice(on);
    storeFlag("pf.stats.optin", on);
    if (!on) {
      try {
        localStorage.removeItem("pf.stats.id");
        localStorage.removeItem("pf.stats.today");
      } catch { /* Storage may be unavailable. The in-memory switch still applies. */ }
    }
  };
  const [agreementDeclined, setAgreementDeclined] = useState(false);
  const [onboardingSeen, setOnboardingSeen] = useState(() => readStoredFlag(ONBOARDING_FLAG, false));
  /** 首页聚光灯引导是否看过 */
  const [spotlightSeen, setSpotlightSeen] = useState(() => readStoredFlag(SPOTLIGHT_FLAG, false));
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  /** 关闭聚光灯：记已读；顺手把旧的新手卡也收掉，避免首页还留着一张过时入口 */
  const closeSpotlight = () => {
    setSpotlightOpen(false);
    setSpotlightSeen(true);
    storeFlag(SPOTLIGHT_FLAG, true);
    if (!onboardingSeen) {
      setOnboardingSeen(true);
      storeFlag(ONBOARDING_FLAG, true);
    }
  };

  // 付费表盘：绑定态 / 已购列表 / 本机设备屏幕（判断"能不能装"）
  // paidBound = 有可用授权令牌（含仅订单号激活的匿名会话）；paidAfdianBound = 已正式绑定爱发电账号
  const [paidBound, setPaidBound] = useState(false);
  const [paidAfdianBound, setPaidAfdianBound] = useState(false);
  const [paidDisplay, setPaidDisplay] = useState<string | null>(null);
  const paidListGenRef = useRef(0);
  const [paidRead, setPaidRead] = useState<number | null>(null);
  const [paidStatusKnown, setPaidStatusKnown] = useState(false);
  const paidSessionRevision = useRef(0);
  const paidUnbinding = useRef(false);
  const paidListForeground = useRef<number | null>(null);
  const [bootBucket] = useState(() => marketCacheBucketKey({
    vendor: selectedDevice.brand === "vivo" ? "vivo" : "xiaomi",
    deviceId: selectedDevice.id,
    deviceCode: selectedDevice.brand === "vivo" ? null : getXiaomiDeviceCode(null, selectedDevice.model),
    model: selectedDevice.model,
  }));
  const [bootMarketCache] = useState(() => ({
    faces: readMarketFacesCache(bootBucket),
    apps: readMarketAppsCache(bootBucket),
  }));
  const [bootPaidBucket] = useState(() => {
    const screen = bootMarketCache.faces?.screen ?? bootMarketCache.apps?.screen;
    const code = selectedDevice.brand === "vivo" ? null : getXiaomiDeviceCode(null, selectedDevice.model);
    return paidCacheBucketKey(bootBucket, {
      deviceCode: code ?? bootMarketCache.faces?.deviceCode, w: screen?.[0], h: screen?.[1],
    });
  });
  const [paidSnapshot, setPaidSnapshot] = useState(() => readPaidDisplay(bootPaidBucket));
  const paidAccount = useRef(paidSnapshot?.accountKey ?? null);
  const [paidSnapshotStatus, setPaidSnapshotStatus] =
    useState<"idle" | "cached" | "confirmed" | "error">(() => paidSnapshot ? "cached" : "idle");
  /**
   * 爱发电 / 小米账号的「能给卖家看」的身份：
   * 买家报障时只会发一张账号页截图，卖家得靠这些把人对上（尾号 4 位对不上任何人）。
   * 老登录态里可能还没有 afdian_user_id —— 拉一次已购列表就会由 `/v1/me` 补上。
   */
  const [paidAfdianId, setPaidAfdianId] = useState("");
  const [paidAfdianName, setPaidAfdianName] = useState("");
  const [miUserId, setMiUserId] = useState("");
  /**
   * 会员档位：`top` = 尊享 / 金主（8 元及以上），`basic` = 轻悦（6 元）。
   * 只用于集市显示会员价，真正扣款按爱发电那边配的会员价。
   */
  const [memberTier, setMemberTier] = useState<"top" | "basic" | null>(() => paidSnapshot?.memberTier ?? null);
  /**
   * 从 `paid_list`（= 服务端 `/v1/me`）的响应里取爱发电身份与会员档位。
   * 老服务端没有 `afdian` 段就什么都不做，保持原值（账号页退回显示尾号）。
   */
  const applyAfdianIdentity = (d: PaidListResponse | null) => {
    // 会员档位（集市显示会员价用）：老服务端没有 `member` 段 → 按非会员处理
    const tier = d?.member?.tier === "top" ? "top" : d?.member?.tier === "basic" ? "basic" : null;
    setMemberTier(tier);
    if (typeof d?.afdian_bound === "boolean") {
      setPaidAfdianBound(d.afdian_bound);
    } else if (d?.auth_kind === "order_claim") {
      setPaidAfdianBound(false);
    } else if (d?.afdian?.user_id) {
      setPaidAfdianBound(true);
    }
    if (!d?.afdian) return;
    setPaidAfdianId(d.afdian.user_id ?? "");
    setPaidAfdianName(d.afdian.name ?? "");
  };
  const [paidProducts, setPaidProducts] = useState<PaidProduct[]>(() => paidSnapshot?.fullProducts ?? []);
  const paidProductsRef = useRef<PaidProduct[]>(paidProducts);
  paidProductsRef.current = paidProducts;
  const marketOwnedProducts = useMemo(() => {
    const live = paidProducts.map(p => ({
      product_id: p.product_id,
      name: p.name,
      hasCreator: !!resourceCreator(p) || p.variants.some(resourceCreator),
    }));
    return paidSnapshotStatus === "confirmed" ? live : (paidSnapshot?.products ?? live);
  }, [paidSnapshotStatus, paidSnapshot, paidProducts]);
  const [paidShopUrl, setPaidShopUrl] = useState<string | null>(null);
  /** 绑定方式：oauth（爱发电授权页，正式） / dev（联调） / none（未开放） */
  const [paidMode, setPaidMode] = useState<"oauth" | "dev" | "none" | null>(null);
  type BindingAttempt = { cancel: () => void; check?: () => void };
  const paidAttempt = useRef<BindingAttempt | null>(null);
  const paidBeginQueue = useRef(Promise.resolve());
  /**
   * 等待授权期间的授权页地址。
   * 系统浏览器没被唤起（部分机型、纯净模式、没设默认浏览器）时，用户可以把这条链接
   * 复制出来自己到浏览器里打开 —— 2026-11-05 买家反馈「卡在等待授权，跳不过去」。
   */
  const [paidOauthUrl, setPaidOauthUrl] = useState<string | null>(null);
  /** 刚点过复制：图标换成对勾，两秒后回退 */
  const [paidOauthCopied, setPaidOauthCopied] = useState(false);
  const [paidScreen, setPaidScreen] = useState<[number, number] | null>(null);
  const [paidScreenCheck, setPaidScreenCheck] = useState<"checking" | "ready" | "failed">("checking");
  const [screenRetry, setScreenRetry] = useState(0);
  /** 本机安装记录（纯本地读）：管理页把「设备上的表盘」对上资源、标「可更新」用 */
  const [paidInstalls, setPaidInstalls] = useState<PaidInstallRecord[]>([]);
  const [paidLoaded, setPaidLoaded] = useState(() => !!(paidSnapshot?.fullProducts && paidSnapshot.fullProducts.length > 0));
  /** 「暂不支持当前设备」折叠组：默认收起，别挤占首屏 */
  const [paidUnsupportedOpen, setPaidUnsupportedOpen] = useState(false);
  const [paidBusy, setPaidBusy] = useState(false);
  /** 等待授权时手动「立即检查」：只查一次，不销毁当前授权会话 */
  const [paidChecking, setPaidChecking] = useState(false);
  /** 表盘重试复用本次预览和勾选，快应用、固件包不走表盘清单。 */
  const paidTarget = useRef<{
    product: PaidProduct;
    variant: PaidVariant;
    fileIds: string[] | null;
    batch?: PaidBatch;
    companionTakeover?: ResourcePluginInstallConfig;
  } | null>(null);
  /** 多包体安装前的「勾选包体」浮层：files = 该版本全部包体（顺序即表盘1..N），picked = 勾选状态 */
  const [installPicker, setInstallPicker] = useState<PaidInstallPicker | null>(null);
  /** 点了安装、正在读包体列表的资源（按钮转「准备中…」；与 installBusyRef 一起挡连点） */
  const [installPreparing, setInstallPreparing] = useState<string | null>(null);

  // —— 全局折叠标题与顶栏模糊 ——
  // —— 全局折叠标题 ——
  // 大标题在滚动流内部 1:1 跟手滚动；有效上推距离（scrollTop + 橡皮筋向上位移动量）超过阈值时平滑切换为居中顶栏小标题，
  // 静止或轻滑（<44px）保持大标题不误切，短页继续上推越过顶栏也能正常切成小标题而不被白推出屏幕。
  const collapseTitleRef = useRef<HTMLHeadingElement | null>(null);
  const collapseSmallRef = useRef<HTMLDivElement | null>(null);
  /** 当前是不是「小标题」态：只在翻转时写一次 DOM */
  const collapseCollapsedRef = useRef(false);
  const collapseScrollRef = useRef(0);
  const rbOffsetYRef = useRef(0);

  // 切页时停掉旧滚动容器上的惯性与回弹，再同步可见标题。
  useRubberBand(offsetY => {
    if (rbOffsetYRef.current === offsetY) return;
    rbOffsetYRef.current = offsetY;
    updateTabHeader();
  }, `${currentStep}/${activeTab}`);

  /** 根据 scrollTop + 橡皮筋上推量同步大小标题显隐（迟滞：>44px 折叠，<=32px 展开）。
   *  force = 强制写一次 DOM：切 Tab / 从二级页返回时大小标题是刚挂载的，元素上的 dataset
   *  还没有值，不能因为「状态没翻转」就跳过写入，否则滚动位置恢复了、标题却还留在展开态。 */
  const updateTabHeader = (force = false) => {
    const effective = collapseScrollRef.current + Math.max(0, -rbOffsetYRef.current);
    const wasCollapsed = collapseCollapsedRef.current;
    const collapsed = wasCollapsed ? effective > 32 : effective > TITLE_SWITCH_AT;
    if (!force && collapsed === wasCollapsed) return;
    collapseCollapsedRef.current = collapsed;
    const big = collapseTitleRef.current;
    const small = collapseSmallRef.current;
    if (big) big.dataset.hide = collapsed ? "1" : "0";
    if (small) small.dataset.show = collapsed ? "1" : "0";
  };

  const handleTabScroll = (e: React.UIEvent<HTMLDivElement>) => {
    collapseScrollRef.current = e.currentTarget.scrollTop;
    updateTabHeader();
  };

  const installBusyRef = useRef(false);
  /** 全站安装浮层的阶段：所有安装（集市/付费/本地/外部模块）都走这一层 */
  const [installSheetPhase, setInstallSheetPhase] = useState<InstallSheetPhase>("idle");
  /** 外部模块（视频/景深等）交给浮层的安装任务：失败重试时按它重跑 */
  type InstallTask = {
    runtimeScope?: RuntimeScope;
    setup?: RuntimeSetup;
    name: string;
    localFile?: boolean;
    updateKey?: string;
    nativeApp?: boolean;
    kind?: "watchface" | "quickapp" | "device" | "module" | "pack";
    resumable?: boolean;
    run: (onInstall: (step: "install_video" | "install_depth") => void, scope?: RuntimeScope) => Promise<void>;
    onSuccess?: () => void;
    errorMessage?: (err: unknown) => string;
  };
  const customInstallTaskRef = useRef<InstallTask | null>(null);
  /** 这次本地安装装的是什么：表盘有「设为当前」那一步，快应用没有 → 进度文案要分开 */
  const installKindRef = useRef<"watchface" | "quickapp" | "device" | "module" | "pack">("watchface");
  const [installProgress, setInstallProgress] = useState(0);
  /** 安装剩余时间（秒）：按最近十几秒的进度增量估；还没攒够样本时是 null */
  const [installEtaSec, setInstallEtaSec] = useState<number | null>(null);
  /** 进度采样：只留最近 ~12 秒，进度回退 = 新的一轮（付费下载 → 传输会回到 0） */
  const etaSamples = useRef<{ t: number; p: number }[]>([]);
  const resetInstallEta = () => {
    etaSamples.current = [];
    setInstallEtaSec(null);
  };
  /** 喂一次进度（0~1）。传输/编辑传图的进度都按分片计，和字节数线性对应，可直接外推剩余时间。 */
  const noteInstallEta = (ratio: number) => {
    if (!Number.isFinite(ratio)) return;
    if (ratio <= 0) {
      resetInstallEta();
      return;
    }
    const now = Date.now();
    const samples = etaSamples.current;
    const last = samples[samples.length - 1];
    if (last && ratio + 1e-6 < last.p) samples.length = 0;
    samples.push({ t: now, p: ratio });
    while (samples.length > 2 && now - samples[0].t > 12_000) samples.shift();
    const first = samples[0];
    const spanSec = (now - first.t) / 1000;
    // 至少 3 秒的样本才给数字：第一批是满窗口突发，太早外推会低估（显示 20 秒、实际 3 分钟）
    if (spanSec >= 3 && ratio > first.p) {
      const rate = (ratio - first.p) / spanSec;
      if (rate > 0) setInstallEtaSec((1 - ratio) / rate);
    }
  };
  const [progressPhase, setProgressPhase] = useState("正在验证兑换凭证...");
  const [dialName, setDialName] = useState("雾屿蓝");
  /** 这次安装来自哪里：付费 / 本地 .bin / 集市 /（视频、景深等）外部模块 → 决定失败后「重试安装」怎么重试 */
  const [installSource, setInstallSource] = useState<"paid" | "local" | "market" | "custom">("paid");
  /** 本地安装的待装文件（失败重试要用同一份字节或作品 ID，不再让用户重选文件） */
  const localInstall = useRef<{
    addr: string;
    appPackage?: string | null;
    b64?: string;
    projectId?: string;
    ext: string;
    kind?: string;
    rewriteId?: string;
    isNativeApp?: boolean;
  } | null>(null);

  // —— 集市（免费表盘）：启动时同步恢复上次设备快照，杀后台重开点进集市秒出列表 ——
  const [marketFaces, setMarketFaces] = useState<MarketFace[]>(() => bootMarketCache.faces?.faces ?? []);
  const [marketBanners, setMarketBanners] = useState<MarketBanner[]>(() => bootMarketCache.faces?.banners ?? []);
  const [marketLoaded, setMarketLoaded] = useState(() => !!bootMarketCache.faces);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [marketDetail, setMarketDetail] = useState<MarketFace | null>(null);
  // 导航可连续预订多层详情，画面和滚动记忆只读取已提交的这一层。
  type DetailPage = { depth: number; scrollKey: string };
  const marketDetailHistory = useRef(new Map<number, { page: DetailPage; face: MarketFace }>());
  const [marketDetailEntry, setMarketDetailEntry] = useState<DetailPage | null>(null);
  useLayoutEffect(() => {
    // 刷新或安装后只更新本层，不能覆盖同一深度下刚刚预订的新作品。
    if (!marketDetailEntry || !marketDetail) return;
    const entry = marketDetailHistory.current.get(marketDetailEntry.depth);
    if (entry?.page === marketDetailEntry) entry.face = marketDetail;
  }, [marketDetailEntry, marketDetail]);
  /** 当前设备画布（认不出型号时为 null = 不过滤） */
  const [marketScreen, setMarketScreen] = useState<[number, number] | null>(
    () => bootMarketCache.faces?.screen ?? bootMarketCache.apps?.screen ?? null
  );
  const marketColumns = isDeviceConnected && marketScreen && marketScreen[0] === marketScreen[1] ? 2 : 3;
  const [catalogueNinePro, setMarketNinePro] = useState(() => bootMarketCache.faces?.ninePro ?? false);
  /** 当前设备的 AstroBox 代号（如 xmrw5 = 红米手表 5）：与 face.blockModels 比对 */
  const [marketDeviceCode, setMarketDeviceCode] = useState<string | null>(
    () => bootMarketCache.faces?.deviceCode ?? null
  );
  useGrowth(!agreementNotice && statsOptIn, currentStep, activeTab, installSheetPhase, marketDeviceCode);
  const [faceSnapshot, setFaceSnapshot] = useState(bootMarketCache.faces?.snapshot);
  const [appSnapshot, setAppSnapshot] = useState(bootMarketCache.apps?.snapshot);
  const [marketTagMenuOpen, setMarketTagMenu] = useState(false);
  /** 「我已购买」轻确认弹窗：未绑定爱发电时从详情页触发 */
  const [marketOwnedAsk, setMarketOwnedAsk] = useState(false);
  /** 原生应用安装前二次确认弹窗 */
  const [runtimeSetup, setRuntimeSetup] = useState<RuntimeSetup | null>(null);
  const [runtimeOffer, setRuntimeOffer] = useState<RuntimeOffer | null>(null);
  const [nativeInstallAsk, setNativeInstallAsk] = useState<{
    setup?: RuntimeSetup;
    name: string;
    deviceLabel: string;
    firmwareVersion: string;
    pack?: boolean;
    module?: boolean;
    notice?: string;
    onCancel?: () => void;
    onConfirm: () => void;
  } | null>(null);
  /** 「刷新授权」进行中：按钮转「刷新中…」并禁用，避免连点 */
  const [marketOwnedRefreshing, setMarketOwnedRefreshing] = useState(false);
  const marketOwnedAskTitleId = useId();
  const [marketChannel, setMarketChannel] = useState<MarketChannel>(() => migratedPluginTab(boot.saved) ? "plugin" : "featured");
  const marketMode: ResourcePurpose = marketChannel === "app" ? "app" : marketChannel === "ext_theme" ? "extension" : "watchface";
  const [marketSubPage, setMarketSubPage] = useState<MarketPage | null>(null);
  const marketTagMenu = marketTagMenuOpen && (currentStep === "main"
    ? activeTab === "market" && marketChannel !== "featured"
    : !!marketSubPage && marketSubPage.kind !== "updates" && marketSubPage.kind !== "categories");
  const marketPages = useRef(new Map<number, MarketPage>());
  const [marketHome, setMarketHome] = useState<MarketHome | null>(null);
  const [marketRevision, setMarketRevision] = useState<number>();
  const [marketSessions] = useState(() => new Map<string, MarketSession>());
  const marketPlugins = useMarketPlugins(activeTab === "market", !agreementNotice && !!invoke);
  /** 当前查看/运行的插件 ID（供 plugin/detail 与 plugin/run 页面使用） */
  const [activePluginId, setActivePluginId] = useState<string | null>(null);
  const [marketApps, setMarketApps] = useState<MarketFace[]>(() => bootMarketCache.apps?.apps ?? []);
  // 首屏分页未必有每一类作品，栏目随目录快照更新，不能由搜索结果决定。
  const [appCatalogue, setAppCatalogue] = useState(() => ({
    hasCanopusModules: bootMarketCache.apps?.hasCanopusModules,
    hasResourcePacks: bootMarketCache.apps?.hasResourcePacks,
  }));
  const [marketAppsLoaded, setMarketAppsLoaded] = useState(() => !!bootMarketCache.apps);
  const [marketAppsLoading, setMarketAppsLoading] = useState(false);
  const [marketAppsError, setMarketAppsError] = useState<string | null>(null);
  /** 正在卸载的快应用资源 id：按钮显示「卸载中」并禁用，防连点 */
  const [uninstallingId, setUninstallingId] = useState<string | null>(null);
  /** 集市安装失败后「重试安装」用 */
  const marketTarget = useRef<{
    setup?: RuntimeSetup;
    face: MarketFace;
    addr: string;
    companionTakeover?: ResourcePluginInstallConfig;
  } | null>(null);
  const [trialPicker, setTrialPicker] = useState<TrialSelection | null>(null);
  const [trialLoading, setTrialLoading] = useState(false);
  const trialRequest = useRef(0);
  const trialProgressLabel = useRef("");
  useEffect(() => {
    trialRequest.current++;
    setTrialPicker(null);
    setTrialLoading(false);
  }, [currentStep, marketDetail?.id, selectedDevice.id, !!(marketDetail && findOwnedPaidForMarketFace(marketDetail, paidProducts))]);

  const closeMarketFilters = () => setMarketTagMenu(false);

  /** 文件保留到确认或退出，避免二次读取。 */
  const [pendingLocal, setPendingLocal] = useState<{
    addr: string;
    b64: string;
    ext: string;
    name: string;
    size: number;
    kind: LocalPayloadProbe["kind"];
    originalId: string | null;
    /** 快应用的安装标识和版本 */
    appPackage: string | null;
    appVersion: string | null;
    isNativeApp: boolean;
  } | null>(null);
  const localCheck = useRef(0);
  const [rewriteIdOn, setRewriteIdOn] = useState(false);
  const [deviceIdList, setDeviceIdList] = useState<string[] | null>(null);
  const [deviceIdFailed, setDeviceIdFailed] = useState(false);

  const [dials, setDials] = useState<InstalledDial[]>(() => boot.deviceSnapshot?.dials ?? boot.dials);
  /** 当前连接设备上已安装的快应用（设备管理页「我的快应用」卡片） */
  const [quickApps, setQuickApps] = useState<InstalledQuickApp[]>(() => boot.deviceSnapshot?.quickApps ?? []);
  const activeDeviceAddr = useRef(boot.device?.id ?? "");
  const deviceViewRevision = useRef(0);
  const manageRequest = useRef(0);
  const [liveDialsAddr, setLiveDialsAddr] = useState<string | null>(null);
  // 刷新失败会禁用设备页操作，但不会推翻本次连接已核实的表盘清单。
  const [confirmedDialsAddr, setConfirmedDialsAddr] = useState<string | null>(null);
  const [dialReadFailed, setDialReadFailed] = useState(false);
  const [dialsLoading, setDialsLoading] = useState(false);
  const [appReadFailed, setAppReadFailed] = useState(false);
  const dialsReqSeq = useRef(new Map<string, number>());
  const quickAppsReqSeq = useRef(new Map<string, number>());
  const quickAppsPending = useRef(new Map<string, { view: number; connection: number; done: Promise<InstalledQuickApp[] | undefined> }>());
  const quickAppsAddr = useRef<string | null>(null);
  const [quickAppsLoading, setQuickAppsLoading] = useState(false);
  const [uninstallingQuickAppPkg, setUninstallingQuickAppPkg] = useState<string | null>(null);
  const [uninstallConfirmApp, showUninstallApp] = useState<(InstalledQuickApp & { session: RemovalSession }) | null>(null);
  /** 本地视频表盘作品：按成品表盘 ID 索引，管理页据此标「视频」并接回制作页 */
  const [videoDialProjects, setVideoDialProjects] = useState<
    Record<string, VideoDialProject>
  >({});
  /** 本地景深表盘作品：按成品表盘 ID 索引，编辑页据此直达对应作品 */
  const [depthDialProjects, setDepthDialProjects] = useState<
    Record<string, DepthDialProject>
  >({});
  /** 已购资源 ID → 景深 / 视频模板映射缓存（离线进编辑页也能认出） */
  const [dialFeatureMap, setDialFeatureMap] = useState<
    Record<string, DialFeatureEntry>
  >(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(DIAL_FEATURE_MAP_KEY) || "{}");
      return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    } catch {
      return {};
    }
  });
  /** 视频表盘模板样式 ID → 透明时钟叠层 URL（管理页给视频表盘缩略图补齐真实时间图层） */
  const [videoOverlayByStyle, setVideoOverlayByStyle] = useState<Record<string, string>>({});
  /** 管理页「我的表盘」白卡是否处于管理模式（显露启用/卸载按钮） */
  const [manageEditing, setManageEditing] = useState(false);
  const manageLongPressRef = useRef<number | null>(null);
  const manageLongPressedRef = useRef(false);
  const manageLongPressStartRef = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    setManageEditing(false);
    manageLongPressedRef.current = false;
    manageLongPressStartRef.current = null;
    if (manageLongPressRef.current !== null) {
      window.clearTimeout(manageLongPressRef.current);
      manageLongPressRef.current = null;
    }
  }, [currentStep, activeTab, selectedDevice.id]);
  /** 从管理页点开某个已装视频表盘时，交给视频表盘页直接打开的作品 ID */
  const trialLayoutRef = useRef<{watchfaceId:string; theme:number; choices:Record<number,number>} | null>(null);
  const trialAlbumRef = useRef<string[]>([]);
  const [trialWorkId, setTrialWorkId] = useState<string>();
  const [trialSession, setTrialSession] = useState(0);
  const [trialFace, setTrialFace] = useState<MarketFace | null>(null);
  const [creatorCanvas, setCreatorCanvas] = useState<[number, number]>();
  const [videoOpenId, setVideoOpenId] = useState("");
  /** 从编辑页或安装完成浮层直达视频表盘模板列表时，自动展开的模板 ID */
  const [videoOpenTemplateId, setVideoOpenTemplateId] = useState("");
  /** 从编辑页直达景深表盘作品详情时，打开的本地作品 ID */
  const [depthOpenId, setDepthOpenId] = useState("");
  /** 从编辑页或安装完成浮层快捷进入景深表盘时，直接落到选择模板页 */
  const [depthOpenTemplates, setDepthOpenTemplates] = useState(false);
  const [editingDial, setEditingDial] = useState<InstalledDial | null>(boot.editingDial);

  // —— 页面滚动位置记忆 ——
  // 一级 Tab：切 Tab / 进二级页都保留各自位置（前进进入别的页面不会动它们）。
  // 二级列表：前进进入时由 applyRoute 里的 resetScroll 清零，返回时由 hook 恢复。
  const tabHomeScroll = useScrollMemory("main/home", {
    retained: true,
    active: currentStep === "main" && activeTab === "home"
  });
  const tabMarketScroll = useScrollMemory("main/market/" + marketChannel, {
    retained: true,
    active: currentStep === "main" && activeTab === "market",
    ready: marketMode !== "watchface" ? marketAppsLoaded : marketLoaded,
    itemCount: marketApps.length + marketFaces.length + marketPlugins.items.length,
  });
  const tabManageScroll = useScrollMemory("main/manage", {
    retained: true,
    active: currentStep === "main" && activeTab === "manage",
    itemCount: dials.length
  });
  const tabSettingsScroll = useScrollMemory("main/settings", {
    retained: true,
    active: currentStep === "main" && activeTab === "settings"
  });
  const navigationTiming = useRef<{ route: string; end: ReturnType<typeof startPerf> } | null>(null);
  useLayoutEffect(() => {
    if (currentStep === "main") {
      const scroller = { home: tabHomeScroll, market: tabMarketScroll, manage: tabManageScroll, settings: tabSettingsScroll }[activeTab];
      collapseScrollRef.current = scroller.ref.current?.scrollTop ?? 0;
      rbOffsetYRef.current = 0;
      collapseCollapsedRef.current = collapseSmallRef.current?.dataset.show === "1";
      updateTabHeader(true);
    }
    const timing = navigationTiming.current;
    if (timing?.route === currentRoute()) {
      navigationTiming.current = null;
      timing.end();
    }
  }, [currentStep, activeTab]);
  /** 已购资源列表：点安装会升起底部浮层，返回要回到原来的位置 */
  const paidDialsScroll = useScrollMemory("paid/dials", {
    active: currentStep === "paid_dials",
    ready: paidLoaded,
    itemCount: paidProducts.length
  });
  /** 集市详情：从详情里点安装再返回，也要回到原位置 */
  const marketDetailScroll = useScrollMemory(marketDetailEntry?.scrollKey ?? "market/item", {
    active: currentStep === "market_detail" && !!marketDetail, retained: true,
  });
  /** 照片表盘模板列表：点模板会进编辑页 / 集市详情，返回要回到原来的位置 */
  const photoCenter = useRef<string | null>(null);
  const photoDraftsOpen = useRef(false);
  const photoTemplatesScroll = useScrollMemory("photo-templates", {
    active: currentStep === "photo_templates",
    ready: marketLoaded || paidLoaded || dials.length > 0,
    itemCount: marketFaces.length + paidProducts.length + dials.length
  });
  /** 设置 › 账号：会压一层登录页；设置 › 设备：会压 vivo 扫描 / 连接帮助 */
  const settingsAccountScroll = useScrollMemory("settings/account", {
    active: currentStep === "settings_account"
  });
  const settingsDeviceScroll = useScrollMemory("settings/device", {
    active: currentStep === "settings_device"
  });
  /** 关于页：可以继续进开源许可 */
  const aboutScroll = useScrollMemory("about", { active: currentStep === "about_app" });
  /** 选择设备：切换小米账号会压一层登录页 */
  const deviceSelectScroll = useScrollMemory("devices", {
    active: currentStep === "device_select"
  });

  /** 换设备 = 各 Tab 的列表内容整个变了：记住的位置作废，下次进入从顶部开始 */
  const scrollMemoryDeviceId = useRef(selectedDevice.id);
  useLayoutEffect(() => {
    if (scrollMemoryDeviceId.current === selectedDevice.id) return;
    scrollMemoryDeviceId.current = selectedDevice.id;
    resetScroll("main/home");
    channels.forEach(channel => resetScroll("main/market/" + channel));
    marketSessions.clear();
    resetScroll("main/manage");
    resetScroll("main/settings");
    const scroller = { home: tabHomeScroll, market: tabMarketScroll, manage: tabManageScroll, settings: tabSettingsScroll }[activeTab];
    if (currentStep === "main" && scroller.ref.current) {
      scroller.ref.current.scrollTop = 0;
      collapseScrollRef.current = 0;
      updateTabHeader(true);
    }
  }, [selectedDevice.id]);

  // 动作表（Action Sheet）状态
  const [actionSheetDial, setActiveActionSheetDial] = useState<InstalledDial | null>(null);
  const [actionMenu, setActionMenu] = useState<ActionMenuState | null>(null);
  /**
   * 「⋯」菜单的屏幕坐标（视口坐标）。
   * 菜单**不能**渲染在表盘卡片内部：卡片带 `contain: paint`（pf-list-item），
   * 会把超出卡片的浮层裁掉。这里记下按钮位置，浮层统一画在页面顶层。
   */
  const [actionSheetPos, setActionSheetPos] = useState<{ left: number; top: number } | null>(null);
  const activeActionSheetDial = currentStep === "main" && actionSheetPos ? actionSheetDial : null;
  const [uninstallConfirmDial, setUninstallConfirmDial] = useState<(InstalledDial & { session: RemovalSession }) | null>(null);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [xiaomiLoggingOut, setXiaomiLoggingOut] = useState(false);
  /** 爱发电账号的二次确认框：退出登录 / 换账号（换账号 = 退出后直接去授权页） */
  const [paidAccountConfirm, setPaidAccountConfirm] = useState<null | "logout" | "switch">(null);
  const [orderClaimOpen, setOrderClaimOpen] = useState(false);
  const [miLogSheetOpen, setMiLogSheetOpen] = useState(false);
  /** 未登录/未绑定直接点击次级入口（订单号激活 / 导入手环 Key）时的强制阅读提示 */
  const [secondaryGuard, setSecondaryGuard] = useState<{
    kind: SecondaryOptionGuardKind;
  } | null>(null);
  /** 从设备列表移除的二次确认（只移除列表项，小米账号不动） */
  const [deviceRemoveConfirm, setDeviceRemoveConfirm] = useState<DeviceItem | null>(null);
  /** 设备卡右侧「⋯」弹出的操作菜单（贴着按钮的位置：x/y 是视口坐标） */
  const [deviceMenu, setDeviceMenu] = useState<
    { device: DeviceItem; x: number; y: number } | null
  >(null);

  // App 自更新（安卓）：检查结果和「发现新版本」对话框
  const [appUpdate, setAppUpdate] = useState<AppUpdateCheck | null>(readMandatoryUpdate);
  const [optionalUpdatePrompt, setAppUpdatePrompt] = useState(false);
  const appUpdatePrompt = !!appUpdate && (appUpdate.mandatory || optionalUpdatePrompt);
  const appUpdateCheckRef = useRef<PendingUpdateCheck | null>(null);
  /** 首次进入视频表盘：使用建议与风险说明（固定弹窗，点遮罩不关） */
  const [videoNoticePending, setVideoNoticePending] = useState(false);
  const videoNoticeShown = useRef(false);
  const videoNoticeOpen = videoNoticePending && currentStep === "video_watchface";
  /** 上次检查到的新版本号（localStorage 记住）：关于页在没有实时结果时也能显示「有新版本」 */
  const [appUpdateKnown, setAppUpdateKnown] = useState<string | null>(() => {
    try {
      return localStorage.getItem("panfang.updateKnown") || null;
    } catch {
      return null;
    }
  });

  /**
   * 检查更新。
   * - startup：开屏自动查，查到新版本直接弹窗（就是「开屏更新通知」）；查不到或失败都不打扰
   * - manual：关于页手动点，没新版本也给一条浮窗
   */
  const runAppUpdateCheck = async (mode: "startup" | "manual" | "required"): Promise<void> => {
    const manual = mode === "manual";
    if (!invoke) {
      if (manual) showToast("浏览器预览里没有更新检查", "error");
      return;
    }
    return shareUpdateCheck(appUpdateCheckRef, mode, performAppUpdateCheck);
  };

  const performAppUpdateCheck = async (check: { manual: boolean }) => {
    try {
      const r = await appUpdateCheck();
      // 短时查不到发布信息不能清掉已经确认过的强制更新。
      if (r.no_release) {
        if (check.manual) showToast("暂时无法获取更新信息，请稍后重试", "error");
        return;
      }
      rememberMandatoryUpdate(r);
      // 强制更新不受灰度或下载链接可用性的影响，普通更新沿用原来的提示条件。
      if (!r.available || (!r.mandatory && (!r.quark_share_url || (r.silent && !check.manual)))) {
        setAppUpdate(null);
        setAppUpdatePrompt(false);
        setAppUpdateKnown(null);
        try {
          localStorage.removeItem("panfang.updateKnown");
        } catch {
          /* 同上 */
        }
        if (check.manual) {
          if (r.available) {
            showToast("夸克下载链接暂未提供，请稍后再检查更新", "error");
          } else {
            showToast(`已是最新版本 v${r.current}`);
          }
        }
        return;
      }
      setAppUpdate(r);
      const vn = r.version_name || "";
      setAppUpdateKnown(vn || null);
      try {
        localStorage.setItem("panfang.updateKnown", vn);
      } catch {
        /* 同上 */
      }
      // 开屏弹窗：点叉关闭后，同一版本 24 小时内不再打扰（强制更新每次都弹）
      const snoozed = !check.manual && readUpdateSnooze();
      setAppUpdatePrompt(!r.mandatory && !(snoozed && snoozed.version === vn &&
        Date.now() - snoozed.at < APP_UPDATE_SNOOZE_MS));
    } catch (err) {
      if (check.manual) showToast(humanize(err, "update_check"), "error");
    }
  };

  // 新开 WebView 和回到前台都检查；多种前台事件共用正在进行的检查。
  useEffect(() => {
    if (!invoke) return;
    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") void runAppUpdateCheck("startup");
    };
    void runAppUpdateCheck("startup");
    document.addEventListener("visibilitychange", checkWhenVisible);
    window.addEventListener("focus", checkWhenVisible);
    window.addEventListener("online", checkWhenVisible);
    return () => {
      document.removeEventListener("visibilitychange", checkWhenVisible);
      window.removeEventListener("focus", checkWhenVisible);
      window.removeEventListener("online", checkWhenVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 返回只关闭本次说明，只有明确点击「我已知晓」才记录。
  useEffect(() => {
    if (currentStep !== "video_watchface") {
      if (currentStep !== "paid_bind" || afterBindRef.current !== "video") videoNoticeShown.current = false;
      return;
    }
    if (videoNoticeShown.current) return;
    videoNoticeShown.current = true;
    try {
      if (localStorage.getItem(VIDEO_NOTICE_ACK_KEY) === "1") return;
    } catch {
      /* 读不到就弹，宁可多提示一次 */
    }
    setVideoNoticePending(true);
  }, [currentStep]);

  const dismissVideoNotice = () => setVideoNoticePending(false);

  const ackVideoNotice = () => {
    try {
      localStorage.setItem(VIDEO_NOTICE_ACK_KEY, "1");
    } catch {
      /* 存不下就只关这一次 */
    }
    setVideoNoticePending(false);
  };

  // 登录页状态规范化（按单独交付版文档）
  const [loginButtonText, setLoginButtonText] = useState("登录");
  const [showLoginFallback, setShowLoginFallback] = useState(false); // 状态 B - 异常兜底
  const [loginError, setLoginError] = useState<string | null>(null); // 状态 C - 错误行内提示

  // 错误态样例状态（行内红色提示）
  const [paidError, setPaidError] = useState<string | null>(null);
  const [connectFailure, setConnectFailure] = useState<{
    device: DeviceItem | null;
    hint: string | null;
    authkey?: boolean;
    retryAddress?: string;
    transportPreference?: "auto" | "spp" | "ble";
    attemptedTransport?: "spp" | "ble";
  } | null>(null);
  const connectError = connectFailure?.hint ?? null;
  const failedDevice = connectFailure?.device ?? null;
  const needsXiaomiReimport = !!invoke && connectFailure?.authkey === true;
  /** 本页点过重连后才展示「还是没连上」：刚进来时的旧错误不该先吓用户一跳 */
  const [helpRetried, setHelpRetried] = useState(false);
  /** 连续失败次数（连上即清零）：到 3 次主动问一句「要不要看看怎么连」 */
  const connectFailStreak = useRef(0);
  const [showConnectHelpPrompt, setShowConnectHelpPrompt] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  /** 多包体安装中：用户可以「装完当前就停」（只有一次装多个包时才出现） */
  const [installStoppable, setInstallStoppable] = useState(false);
  /** 已经点了「装完当前就停」（按钮变成等待态，别再重复点） */
  const [installStopRequested, setInstallStopRequested] = useState(false);
  /** 中断后的安装结果：成功浮层要说清「装了 N/M 个」，不能假装全装完 */
  const [installPartial, setInstallPartial] = useState<{ installed: number; total: number } | null>(null);

  // 空态样例触发与展示状态
  const [mockDevicesList, setMockDevicesList] = useState<DeviceItem[]>(() => {
    // 真机上先挂本机记住的 vivo 设备（小米设备等账号恢复后再填）；
    // 浏览器预览仍用演示设备。
    if (invoke) return readVivoDevices();
    return MOCK_DEVICES;
  });
  // —— vivo 扫描（附近的手表）——
  const [vivoScanning, setVivoScanning] = useState(false);
  /** 这一轮是否已经搜过（搜完没结果时按钮要变成「重新搜索」并给提示） */
  const [vivoSearched, setVivoSearched] = useState(false);
  const [vivoFound, setVivoFound] = useState<{ id: string; name: string }[]>([]);
  const vivoScanTimer = useRef<number | null>(null);
  /** 已从设备列表移除的设备 id（mac）：小米账号里不动，只在本机记住「别再列出来」 */
  const [hiddenDeviceIds, setHiddenDeviceIds] = useState<string[]>(() => readStoredList(HIDDEN_DEVICES_KEY));
  /** 移除名单的最新值（applyCloudDevices 会被启动/登录/2FA 等多处旧闭包调用，闭包里读 state 会拿到旧值） */
  const hiddenDeviceIdsRef = useRef(hiddenDeviceIds);
  hiddenDeviceIdsRef.current = hiddenDeviceIds;

  // ================= 页面栈：按「层级」返回（不是操作历史） =================
  // 单一事实来源：navStack（栈顶 = 当前页面）。规则（第三轮 4c）：
  //   - 一级界面（首页/管理/设置）之间切换**不产生返回记录** —— 栈里永远只有一条 `main/<tab>`，
  //     只把栈顶那条改写成当前 tab（replaceState），所以在任何一级界面按返回都直接退出 App；
  //   - 二级/三级页面（选择设备/编辑页/裁剪/关于/许可/兑换/安装）才 push 一层，返回按层级退。
  // 返回键（popstate）只做一件事：栈深 > 1 就退一格；栈里只剩根页面时不拦截（由系统退出 App）。

  /** 页面栈（栈底 = 根页面，从恢复出来的栈或登录页开始） */
  const navStack = useRef<string[]>([]);
  if (!navStack.current.length) navStack.current = boot.stack;
  /** 每次真正换 step 递增，给视口换 key，确保动画重新触发 */
  const routeMotion = useRouteMotion();
  const movePage = routeMotion.move;
  /** 上一条路由的 step：同一个 step 内只换 Tab 时不重放页面动画 */
  const pageAnimStep = useRef<FlowStep>(boot.step);
  // 渲染时同步一次，applyRoute 里比较才不会用到旧值（安装浮层不换页面，也不影响这里）
  pageAnimStep.current = currentStep;
  const [navigation] = useState(() => createNavigationHistory(window.history));
  /** 启动时把页面栈镜像进浏览器历史只做一次 */
  const bootNavDone = useRef(false);

  /** 栈顶路由（当前页面） */
  const currentRoute = () => navStack.current[navStack.current.length - 1] || "login";

  /**
   * 路由 → 界面状态（所有换页的唯一出口）。
   * direction：forward = 前进进入（目标页从顶部开始，清掉上次离开时的位置）；
   *            back = 返回（保留目标页记住的位置，由页面里的 useScrollMemory 恢复）。
   * 一级 Tab 之间切换不吃 reset：各 Tab 都保留自己的位置。
   */
  const applyRoute = (route: string, direction: "forward" | "back" = "forward", silent = false) => {
    const { step, tab } = parseRoute(route);
    const depth = navStack.current.length;
    const details = marketDetailHistory.current;
    for (const key of details.keys()) {
      if (key > depth || navStack.current[key - 1] !== "market/item") details.delete(key);
    }
    const detail = details.get(depth);
    for (const key of marketPages.current.keys()) {
      if (key > depth || navStack.current[key - 1] !== "market/" + marketPages.current.get(key)?.kind) marketPages.current.delete(key);
    }
    const marketPage = marketPages.current.get(depth) ?? null;
    const changingPage = step !== pageAnimStep.current || (step !== "main" && (step === "market_detail" || !!marketPage));
    if (direction === "forward" && step !== "main" && !detail) resetScroll(route);
    if (step === "main" && (changingPage || tab !== activeTab)) {
      navigationTiming.current = {
        route,
        end: startPerf(changingPage && tab === "market" && direction === "back" ? "returnMarket" : "switchTab", { tab }),
      };
    }
    // 重置到根页（登录成功、详情失效等）与返回使用相同的前景退场。
    const motionDirection = step === "main" ? "back" : direction;
    transitionPage(silent ? "instant" : changingPage ? motionDirection : "tab", animate => {
      if (changingPage) {
        movePage(motionDirection, pageAnimStep.current, activeTab, animate);
        pageAnimStep.current = step;
      }
      if (detail) {
        if (direction === "forward") resetScroll(detail.page.scrollKey);
        setMarketDetailEntry(detail.page);
        setMarketDetail(detail.face);
      }
      setMarketSubPage(marketPage);
      setActiveTab(tab);
      setCurrentStep(step);
    });
    // 换页时顺手收掉页面上的临时浮层：返回键切页后不该把「⋯」菜单/弹层留在新页面上
    setActiveActionSheetDial(null);
    setActionMenu(null);
    setUninstallConfirmDial(null);
    setShowLogoutConfirm(false);
    setPaidAccountConfirm(null);
    setDeviceRemoveConfirm(null);
    setShowConnectHelpPrompt(false);
    setDeviceMenu(null);
    setGenExitAsk(false);
    closeMarketFilters();
    setMarketOwnedAsk(false);
    nativeInstallAsk?.onCancel?.();
    setNativeInstallAsk(null);
    setNativeUninstallRebootTip(null);
    setTrialPicker(null);
    // 从「连接帮助」返回 → 把设备浮窗还回去（它才是上一级界面，用户 2026-10-07 要求）
    if (helpFromDrawer.current && step !== "connect_help") {
      helpFromDrawer.current = false;
      setIsDeviceDrawerOpen(true);
      topIsOverlay.current = true;
    } else {
      setIsDeviceDrawerOpen(false);
    }
  };

  const replaceRoute = (route: string) => {
    navStack.current = [...navStack.current.slice(0, -1), route];
    navigation.replace(route);
    applyRoute(route);
  };

  /**
   * 一级界面之间切换（首页 / 管理 / 设置）：**不入栈**，只把栈顶那条改写成目标 tab。
   * 这样切来切去历史里始终只有一条 main 记录，返回键在一级界面直接退出 App。
   */
  const switchTab = (tab: TabKey) => {
    // 带黄点从其他主页面进入时先露出入口，从详情返回仍恢复原滚动位置。
    if (tab === "market" && activeTab !== tab && marketUpdates.length) resetScroll("main/market/" + marketChannel);
    const route = `main/${tab}`;
    const stack = navStack.current;
    if (stack.includes("market/item")) {
      resetStackTo(route);
      return;
    }
    if (route === currentRoute()) {
      setActiveTab(tab);
      return;
    }
    replaceRoute(route);
  };

  /** 进入二级/三级页面：压一层栈 + 压一条浏览器历史（按层级返回） */
  const pushRoute = (route: string, replaceDrawer = false) => {
    if (route === currentRoute() && route !== "market/item" && !marketPages.current.has(navStack.current.length + 1)) return;
    // 从设备抽屉直接进入登录或扫描时，原位接管这条历史，避免延迟 back 与新页面竞争。
    const reuseDrawerEntry = replaceDrawer && topIsOverlay.current;
    navStack.current = [...navStack.current, route];
    topIsOverlay.current = false; // 新压的是一层真页面
    if (reuseDrawerEntry || modalSentinelRef.current) {
      // 弹窗内直接跳转新页面：接管弹窗占用的 history 哨兵槽位，
      // 避免关闭弹窗的 useEffect 随后异步 window.history.back() 把新页面弹回去。
      modalSentinelRef.current = false;
      navigation.replace(route);
    } else {
      navigation.push(route);
    }
    applyRoute(route);
  };

  /** 当前历史栈顶是不是「设备浮窗」那一层（返回键据此只关浮窗、不跳页） */
  const topIsOverlay = useRef(false);
  /** 「连接帮助」是不是从浮窗进来的（返回时要把浮窗还回去） */
  const helpFromDrawer = useRef(false);

  /**
   * 打开设备浮窗 —— **当成一层覆盖层**：压一条历史条目。
   * 这样返回键/侧滑只会关掉浮窗、页面停在本页（用户 2026-10-07 要求）。
   */
  const showDeviceDrawer = (mode: typeof drawerMode) => {
    if (topIsOverlay.current) return;
    closeMarketFilters();
    setDrawerMode(mode);
    setIsDeviceDrawerOpen(true);
    topIsOverlay.current = true;
    navigation.push(currentRoute(), "device-drawer");
  };

  const openDeviceDrawer = () => showDeviceDrawer(null);

  /** 点 X / 点遮罩关闭浮窗：顺手把那条历史消费掉，避免影响后面的返回 */
  const closeDeviceDrawer = () => {
    setIsDeviceDrawerOpen(false);
    if (topIsOverlay.current) navigation.back();
    topIsOverlay.current = false;
  };

  const requestCloseDeviceDrawer = () => {
    if (topIsOverlay.current) closeDeviceDrawer();
  };

  // 每次进入「连接帮助」都从「还没重试」开始：红字只为本页的重连失败负责
  useEffect(() => {
    if (currentStep === "connect_help") setHelpRetried(false);
  }, [currentStep]);

  /** 打开「4 步上手」：首页入口看过一次就不再出现（设置里可随时再看） */
  const openOnboardingGuide = () => {
    if (!onboardingSeen) {
      setOnboardingSeen(true);
      storeFlag(ONBOARDING_FLAG, true);
    }
    pushRoute("guide");
  };

  /** 返回上一页（返回到栈里上一层；栈里没有上一层时退回 fallback 并把它当根页面） */
  const goBackOr = (fallback: string, nativeExit = false) => {
    if (nativeExit && currentRoute() !== "plugin/run") return;
    if (navStack.current.length <= 1) {
      resetStackTo(fallback, undefined, "back", nativeExit);
      return;
    }
    navStack.current = navStack.current.slice(0, -1);
    navigation.back();
    applyRoute(currentRoute(), "back", nativeExit);
  };

  /**
   * 重置页面栈（登录成功 → 首页 / 退出登录 → 登录页）：目标页面成为新的根页面。
   * 栈底以上的浏览器历史条目一次性回退掉，再把落点条目改写成新根（popstate 里收尾）。
   *
   * `thenRoute` = 重置完成后再压在根页面上的那一层（例：安装成功浮层「去做壁纸」=
   * 根换成管理页 + 上面一层编辑页）。**必须和重置一起做**：history.go() 是异步的，
   * 外面如果紧跟一次 pushRoute 的 pushState，那条新条目会插进还没走完的回退里，
   * 最终落在历史第一条 → canGoBack=false → 侧滑直接退出 App（真机 bug）。
   */
  const resetStackTo = (
    route: string,
    thenRoute?: string,
    direction: "forward" | "back" = "forward",
    silent = false,
  ) => {
    marketDetailHistory.current.clear();
    modalSentinelRef.current = false;
    modalClosedByPopRef.current = false;
    navStack.current = thenRoute ? [route, thenRoute] : [route];
    topIsOverlay.current = false;
    navigation.reset(navStack.current);
    applyRoute(thenRoute ?? route, direction, silent);
  };

  /** 重看聚光灯引导：先回首页，等页面栈稳定后再打开 */
  const replaySpotlight = () => {
    resetStackTo("main/home");
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setSpotlightOpen(true);
    else window.setTimeout(() => setSpotlightOpen(true), 200);
  };

  // —— 真实链路（Tauri）会话态：浏览器里没有 window.__TAURI__ 时全程退回演示数据 ——
  /** 账号下云端设备（含 mac / authkey / model）→ 设备列表与连接用 */
  const cloudRows = useRef<CloudDevice[]>([]);
  const importedRows = useRef<CloudDevice[]>([]);
  const [xiaomiSync, setXiaomiSync] = useState<"loading" | "ready" | "error" | "expired">(invoke ? "loading" : "ready");
  const accountDevices = useRef<CloudDevice[]>([]);
  const xiaomiSessionRevision = useRef(0);
  const cloudRestoreSequence = useRef(0);
  const lastAppliedCloudRestore = useRef(0);
  const xiaomiReimportPending = useRef(false);
  const [xiaomiReimporting, setXiaomiReimporting] = useState(false);
  /** 当前连接：addr = 设备 mac，model = 型号（喂给渲染/裁剪），name = 显示名 */
  const connected = useRef<{ addr: string | null; model: string | null; name: string | null }>({
    addr: null,
    model: null,
    name: null
  });

  // 老版本没有成功记录时才参考启动资料。后续搜索、登录和试连不参与兜底。
  const previousBrand = boot.previousBrand;
  const [bootHistory, setBootHistory] = useState<Pick<DeviceItem, "brand">[]>(() =>
    boot.device?.id ? [...mockDevicesList, boot.device] : boot.profile?.nickname ? [] : mockDevicesList
  );
  const uiBrand = displayBrand({
    active: (isDeviceConnected || linkRetrying) && selectedDevice.id ? deviceVendor() : null,
    lastConnected: lastBrand, onboarding, previous: previousBrand, history: bootHistory
  });
  const uiBrandRef = useRef(uiBrand);
  uiBrandRef.current = uiBrand;
  const resourceVendor = deviceVendor();
  useEffect(() => {
    if (!isDeviceConnected || !connected.current.addr || lastBrand === resourceVendor) return;
    setLastBrand(resourceVendor);
    storeLastConnectedBrand(resourceVendor);
  }, [isDeviceConnected, resourceVendor, lastBrand]);

  const drawerBrand = drawerMode === "xiaomi" || drawerMode === "vivo" ? drawerMode : uiBrand;
  const xiaomiDevices = devicesOfBrand(mockDevicesList, "xiaomi");
  const miAction = xiaomiAction(!!userProfile.nickname, xiaomiSync, xiaomiReimporting, !xiaomiDevices.length);
  const changeDeviceBrand = (brand: OnboardingSource) => {
    if (brand === uiBrand) {
      requestCloseDeviceDrawer();
      return;
    }
    if (!lastBrand && !isDeviceConnected && !linkRetrying) {
      if (!previousBrand) chooseOnboarding(brand);
      else if (!onboarding) chooseOnboarding(previousBrand);
    }
    if (devicesOfBrand(mockDevicesList, brand).length) setDrawerMode(brand);
    else pushRoute(brand === "vivo" ? "vivo-scan" : miAction.login ? "login" : "devices", true);
  };
  const infoAddr = isDeviceConnected ? connected.current.addr : null;
  const [deviceInfo, setDeviceInfo] = useState<{
    addr: string;
    info: XiaomiDeviceInfo & { osVersion?: string; firmware_version?: string };
  } | null>(null);
  const currentInfo = deviceInfo && deviceInfo.addr === infoAddr ? deviceInfo.info : null;
  const xiaomiDeviceInfo = resourceVendor === "xiaomi" ? currentInfo : null;
  const vivoDeviceInfo = resourceVendor === "vivo" ? currentInfo : null;
  const xiaomiSavedModel = connected.current.model || connected.current.name || undefined;
  const xiaomiDeviceCode = infoAddr && resourceVendor === "xiaomi"
    ? getXiaomiDeviceCode(xiaomiDeviceInfo, xiaomiSavedModel)
    : null;
  const resourceModel = (isDeviceConnected && connected.current.model) || selectedDevice.model || "";
  const resourceFirmware = currentInfo?.firmwareVersion || currentInfo?.firmware_version || null;
  const resourceCode = resourceVendor === "xiaomi" ? xiaomiDeviceCode ?? getXiaomiDeviceCode(null, resourceModel) : null;
  const localMarketCode = resourceCode ?? (resourceVendor === "xiaomi" ? getXiaomiDeviceCode(null, selectedDevice.model) : null);
  const marketNinePro = catalogueNinePro || localMarketCode === "xmb9p" || marketDeviceCode === "xmb9p";
  const marketBlockedForDevice = useCallback((face: MarketFace) =>
    marketModelBlocked(face, marketDeviceCode ?? localMarketCode, marketNinePro, paidScreen ?? marketScreen),
    [marketDeviceCode, localMarketCode, marketNinePro, paidScreen, marketScreen]);
  // 旧配对可能只写了系列名。圆表连接后以实机版本为准，重新读取屏幕并切换资源缓存。
  const roundScreenModel = xiaomiDeviceCode && /^(?:xmws|xmw5)/.test(xiaomiDeviceCode) ? xiaomiDeviceCode : null;
  const resourceBucket = marketCacheBucketKey({
    vendor: resourceVendor,
    deviceId: (isDeviceConnected && connected.current.addr) || selectedDevice.id,
    deviceCode: resourceCode,
    model: resourceModel,
    firmware: resourceFirmware,
  });
  const historyDeviceFilters = (currentScreen: [number, number] | null) => {
    const screen = currentScreen && marketDetail && currentStep === "market_detail" &&
      equivalentS3S4Canvas(resourceCode, currentScreen, marketDetail.screen) ? marketDetail.screen : currentScreen;
    return {
      vendor: resourceVendor, model: resourceModel || null, deviceCode: resourceCode ?? marketDeviceCode,
      w: screen?.[0], h: screen?.[1],
    };
  };
  const paidFilters = historyDeviceFilters(paidScreen ?? marketScreen);
  const paidBucket = paidCacheBucketKey(resourceBucket, paidFilters);
  // 启动和安装后的异步回调可能早于设备信息就绪，按发请求时的设备写回。
  const resourceDevice = {
    bucket: resourceBucket, paidBucket, paidArgs: { ...paidFilters, deviceFirmware: resourceFirmware, addr: connected.current.addr || selectedDevice.id },
  };
  const resourceDeviceRef = useRef(resourceDevice);
  resourceDeviceRef.current = resourceDevice;

  useEffect(() => {
    setDeviceInfo(null);
    const inv = invoke;
    if (!infoAddr || !inv) return;
    let cancelled = false;
    const read = async () => {
      try {
        const info = await inv("device_get_data", { addr: infoAddr, dataType: "info" });
        if (!cancelled && connected.current.addr === infoAddr && info) {
          setDeviceInfo({ addr: infoAddr, info });
        }
      } catch {
        // 普通资源不依赖固件号；设备信息读取失败时只拦截固件绑定的资源。
      }
    };
    void read();
    return () => { cancelled = true; };
  }, [infoAddr]);

  /** 各设备最近一次读到的电量（按 mac 缓存，刷新设备列表时不丢） */
  const batteryOf = useRef<Record<string, number>>({});
  /** 最近一次 watchface_get_list 的原始项（设备当前样式 / 配色 / 槽位） */
  const wfItems = useRef<WfListItem[]>([]);
  /** 留档 .bin → 是否照片表盘（只算一次，避免重复读留档） */
  const photoDialCache = useRef<Record<string, boolean>>({});
  /** 留档预览项：data URL + 图片真实宽高（管理页按真实比例算预览框） */
  type ArchivePreviewEntry = { url: string; width: number; height: number };
  const archivePreviewRequests = useRef(new Map<string, number>());
  const [archivePreviews, setArchivePreviews] = useState<Record<string, ArchivePreviewEntry>>({});
  /** 设备上有本地留档（= 本 APP 装过、可编辑）的表盘 id：没有留档的不让进编辑页 */
  const dialSources = useRef<{ addr: string; rows: PhotoSources } | null>(null);
  const archivedIds = useRef<Record<string, boolean>>(boot.deviceSnapshot?.archivedIds ?? Object.create(null));
  /** 其中有留档但属于 Lua 图层的表盘：能装不能编辑，管理页要如实标出来 */
  const luaIds = useRef<Record<string, boolean>>(boot.deviceSnapshot?.luaIds ?? Object.create(null));
  /** 原生应用表盘 id：不留档编辑，管理页标为「原生应用」并提供快捷切回 */
  const nativeIds = useRef<Record<string, boolean>>(boot.deviceSnapshot?.nativeIds ?? Object.create(null));
  /** 编辑页当前会话：表盘源码定位（留档句柄或视频作品 ID，大文件走 Rust 侧 LRU 缓存） + 图层模型 */
  const binSession = useRef<{
    faceId: string;
    dataB64?: string;
    archiveAddr?: string;
    archiveFaceId?: string;
    videoProjectId?: string;
    model: LayerModelDoc | null;
  } | null>(null);
  const binSourceArgs = (s: NonNullable<typeof binSession.current>) =>
    s.videoProjectId
      ? { videoProjectId: s.videoProjectId }
      : s.archiveAddr && s.archiveFaceId
        ? { archiveAddr: s.archiveAddr, archiveFaceId: s.archiveFaceId }
        : { dataB64: s.dataB64 ?? null };
  const dialPreviewSeq = useRef(0); // 预览渲染序号：只让最新一次请求的结果上画布
  const dialSessionSeq = useRef(0); // 编辑会话序号：快速切换表盘时只让最后一次载入落在界面上
  /** 编辑页选项与真实 id 的对应关系（界面只显示文案，下发要用真实序号） */
  const dialOptions = useRef<{
    /** 亮屏样式的主题序号（与 styleLabels 一一对应，按下标取，避免同名样式串位） */
    styleIds: number[];
    /** 界面上的样式标签（重名样式会带「(2)」后缀） */
    styleLabels: string[];
    /** 给设备发的原始样式名（手环的 style 字段认名字，不能带后缀） */
    styleRawNames: string[];
    colorNames: string[];
    colorIds: number[];
    /** 可编辑槽位：槽位序号 + 每个候选的真实动作序号 + 默认动作序号（names 仅用于显示） */
    slots: Array<{ slot: number; names: string[]; ids: number[]; defaultId: number }>;
    startStyleColorIndex: number | null;
  } | null>(null);
  /** 壁纸列表对应的原始字节与变换（下标与 wallpapers 一一对应）。
   *  `generated: true` = 生成器出的成品（相框已烙在图里），应用时直接用、不再走裁剪合成。 */
  const wallpaperMeta = useRef<Array<{ b64: string; crop: PhotoCrop | null; name: string; generated?: boolean }>>([]);
  /** 真实渲染出的表盘预览图（PNG data URL） */
  const [renderPreviewUrl, setRenderPreviewUrl] = useState<string | null>(null);
  /** 表盘自身屏幕 / 当前连接设备的屏幕（模型里带；演示态为 null → 用 DEMO_SCREEN） */
  const [dialScreens, setDialScreens] = useState<{ dial: ScreenInfo | null; device: ScreenInfo | null }>({
    dial: null,
    device: null
  });
  /** 换设备立刻清掉旧设备编辑页残留的屏幕规格，别把旧比例带到新设备 */
  useEffect(() => {
    setDialScreens({ dial: null, device: null });
  }, [selectedDevice.id]);
  /** 真实 App 版本（app_version 命令；浏览器演示保持设计稿文案） */
  const [appVersion, setAppVersion] = useState<string | null>(null);

  // 编辑页选项（沿用设计稿的组件与排版，只换数组内容；初始 = 原演示数组）
  const [styleOptions, setStyleOptions] = useState<string[]>(LARGE_STYLES);
  const [colorOptions, setColorOptions] = useState<Array<{ name: string; hex: string }>>(LARGE_COLORS);

  const [selectedStyle, setSelectedStyle] = useState(LARGE_STYLES[0]);
  const [selectedColorName, setSelectedColorName] = useState(LARGE_COLORS[0].name);
  /** 容器卡片：数量由模型的槽位数决定（演示态 = 设计稿那两张） */
  const [containers, setContainers] = useState<ContainerCard[]>(DEMO_CONTAINERS);

  /**
   * 编辑页的真实数据状态：真机上只有 ready 才渲染编辑内容。
   * 其余状态一律显示「载入中 / 没有可编辑的留档」——**不许拿设计稿的演示数据充数**
   * （2026-10-07 真机上出现过一次「假表盘」：重启恢复页面栈时跳过了留档载入）。
   */
  const [dialLoadIssue, setDialLoadIssue] = useState(() => archiveIssue(null));
  const [dialSessionState, setDialSessionState] = useState<"idle" | "loading" | "ready" | "failed">("idle");

  const [openSection, setOpenSection] = useState<AccordionSection>(null);

  // 多图壁纸状态（成品表盘网格墙 + 管理态切换 + 真实 .bin 缩略图缓存）
  const [wallpapers, setWallpapers] = useState<string[]>(INITIAL_WALLPAPERS);
  const [currentWallpaperIndex, setCurrentWallpaperIndex] = useState(0);
  const [wallManaging, setWallManaging] = useState(false);
  const [wallRenderCache, setWallRenderCache] = useState<Record<string, string>>({});
  const wallRenderCacheRef = useRef<Record<string, string>>({});
  /**
   * 表盘自带的默认照片（从留档 .bin 的背景图取出来）。
   * `key` = 样式序号:配色序号：换样式/配色后图会重新取，应用时靠它确认手上这张是当前那版。
   * 选中它时 currentWallpaperIndex = -1。
   */
  const [dialDefaultPhoto, setDialDefaultPhoto] = useState<{ b64: string; key: string } | null>(null);
  const [dialDefaultLoading, setDialDefaultLoading] = useState(false);
  const dialDefaultSeq = useRef(0);
  /** 照片表盘编辑页下方的「样式与组件」总折叠（默认收起，进页/换表盘时重置） */
  const [editParamsExpanded, setEditParamsExpanded] = useState(false);
  /** 照片表盘编辑页是否有尚未应用到手表的改动（如刚从壁纸合成器保存回来的壁纸） */
  const [dialEditDirty, setDialEditDirty] = useState(false);
  const [dialExitAsk, setDialExitAsk] = useState(false);
  /** 壁纸网格的真实宽度：按列宽把预览图撑到最大 */
  const wallGridRef = useRef<HTMLDivElement | null>(null);
  const [wallGridWidth, setWallGridWidth] = useState(0);

  // ---------------------- 壁纸生成器（照片表盘统一走这一页：有无模板由方案决定） ----------------------
  /** 当前表盘的壁纸方案（null = 还没取到 / 取不到） */
  const [genPlan, setGenPlan] = useState<GenPlan | null>(null);
  /** 取方案失败时的原因（断网首次 / 画布对不上）：入口处如实提示，不静默降级 */
  const [genPlanError, setGenPlanError] = useState<string | null>(null);
  /** 每层的用户值（下标与方案里的 photos 一一对应） */
  const [genParams, setGenParams] = useState<GenParams[]>([]);
  /** 纯色面板可以在用户尚未选色时打开。 */
  const [genSolidModes, setGenSolidModes] = useState<boolean[]>([]);
  /** 每层的照片：prev = 预览用的缩图（data URL），full = 原图字节（生成时用） */
  const [genLayers, setGenLayers] = useState<Array<{ prev: string; full: string }>>([]);
  /** 当前在调哪一层（拍立得有两层） */
  const [genActive, setGenActive] = useState(0);
  /** 相框色号（配置里的 i） */
  const [genColor, setGenColor] = useState<number | null>(null);
  /**
   * 当前配色锁死的层（照片层 id → 强制纯色）。
   * 方案给某几个配色写了 `locks`：选到它时那一层只画这个纯色，界面不给编辑。
   */
  const genLockFills = genPlan?.config ? genLocksOf(genPlan.config, genColor) : {};
  const genHasLocks = Object.keys(genLockFills).length > 0;
  /** 真正拿去预览/生成的参数（在用户值上叠加配色锁） */
  const genEffParams =
    genHasLocks && genPlan?.config
      ? applyGenLocks(genPlan.config, genColor, genParams)
      : genParams;
  /** 合成结果（PNG data URL） */
  const [genRendering, setGenRendering] = useState(false);
  /** 这次合成是「保存」触发的（按钮上转圈用） */
  const [genSaving, setGenSaving] = useState(false);
  /** 预览画布（在 WebView 里直接画：拖动/滑杆要跟手） */
  const genCanvasRef = useRef<HTMLCanvasElement | null>(null);
  /** 照片位图缓存（同一个 data URL 只解码一次）与相框素材 */
  const genImgs = useRef<Map<string, HTMLImageElement>>(new Map());
  const genFrame = useRef<{ key: string; img: HTMLImageElement | null }>({ key: "", img: null });
  /** 壁纸制作页的真实表盘透明前景叠层（时间样板 + 组件 + 表盘自带前景元素，由 .bin 渲染） */
  const [genOverlayUrl, setGenOverlayUrl] = useState<string | null>(null);
  const genOverlaySeq = useRef(0);
  /** 相框或用户照片解码完成时递增，触发使用最新 React 状态的 drawGenPreview 重绘（避免异步 onload 旧闭包） */
  const [genFrameTick, setGenFrameTick] = useState(0);
  /** 拖动中的实时位移（不经过 React 状态，松手才写回） */
  const genLiveDrag = useRef<{ layer: number; dx: number; dy: number } | null>(null);
  /** 每层最近一次选的纯色：切回「照片」再切回来时恢复，不清空 */
  const genLastFill = useRef<Record<number, string>>({});
  /**
   * 纯色里「自定义颜色」展开在哪一层（null = 都没展开）。
   *
   * 2026-11-07 二次改版：**去掉所有弹出托盘**。用户反馈托盘会盖住表盘预览、
   * 每次弹出高度还不一样。现在是「预览固定 + 分区滚动 + 底部固定按钮」的单页结构，
   * 内容区自己滚，预览永远露着，高度不会跳。
   * 纯色也不再折叠：切到纯色就直接给色相/深浅两根滑杆。
   */
  /** 进这一页时的壁纸数量：返回时问「是否保存」要靠它区分「这次做的」 */
  const genEntryCount = useRef<number | null>(null);
  const [genExitAsk, setGenExitAsk] = useState(false);
  const genDrag = useRef({ active: false, x: 0, y: 0, moved: false });

  const [isApplying, setIsApplying] = useState(false);
  const [appliedSuccess, setAppliedSuccess] = useState(false);
  /** 刚装完的表盘如果有壁纸方案 → 成功浮层给一个「去做壁纸」的快捷入口 */
  const [installedGenPlan, setInstalledGenPlan] = useState<{ id: string; addr: string; photo?: boolean } | null>(null);
  const [installedFeatureAction, setInstalledFeatureAction] = useState<
    | { kind: "video"; templateId: string }
    | { kind: "depth" }
    | null
  >(null);
  /** 表盘载体原生应用安装完成后的三步激活引导卡 */
  const [installedNativeGuide, setInstalledNativeGuide] = useState<{
    name: string;
    status?: string;
    steps?: Array<{ title: string; desc: string }>;
  } | null>(null);
  /** 卸载原生应用载体表盘后的重启手环提醒 */
  const [nativeUninstallRebootTip, setNativeUninstallRebootTip] = useState<{
    name: string;
  } | null>(null);
  /** 照片表盘页点「已解锁未安装 / 需重装」时弹出的安装确认对象 */
  const [photoInstallAsk, setPhotoInstallAsk] = useState<{
    face: MarketFace;
    reinstall: boolean;
    preferred?: string;
    ownedPaid?: PaidProduct;
    ownedVariant?: PaidVariant;
  } | null>(null);
  /** 从「照片表盘」页发起安装时记下表盘 ID，安装成功浮层直接给出「去编辑壁纸」入口（通用照片表盘也显示） */
  const photoInstallTargetRef = useRef<{ resource: MarketFace | PaidVariant; preferred?: string; files?: PaidFile[] } | null>(null);

  const currentColorHex = colorOptions.find(c => c.name === selectedColorName)?.hex || "#4361EE";
  /** 演示画布上那两处容器装饰，跟着第 1/2 张容器卡片的选择变（与设计稿 mock 一致） */
  const mockTopContainer = containers[0]?.selected ?? "";
  const mockBottomContainer = containers[1]?.selected ?? "";

  // —— 画布尺寸参数化（docs/设计稿v2-对照与UI实施要点.md §5.2）——
  /** 已知屏幕尺寸 → ScreenInfo（给「型号认不出但预览图带真实宽高」的场景兜底） */
  const screenInfoFromSize = (width: number, height: number): ScreenInfo => {
    const known: Record<string, { radius: number; shape: string }> = {
      "410x502": { radius: 116, shape: "square" },
      "432x514": { radius: 112, shape: "square" },
      "390x450": { radius: 90, shape: "square" },
      "336x480": { radius: 52, shape: "square" },
      "212x520": { radius: 106, shape: "square" },
      "192x490": { radius: 96, shape: "square" },
      "464x464": { radius: 232, shape: "circle" },
      "466x466": { radius: 233, shape: "circle" },
      "480x480": { radius: 240, shape: "circle" }
    };
    const hit = known[`${width}x${height}`];
    if (hit) return { width, height, ...hit };
    const circle = width === height;
    return {
      width,
      height,
      radius: circle ? Math.round(width / 2) : Math.round(Math.min(width, height) * 0.13),
      shape: circle ? "circle" : "square"
    };
  };

  // 屏幕来源：优先当前连接设备，其次表盘自身画布，最后演示默认（212×520 跑道屏）。
  const canvasScreen: ScreenInfo = dialScreens.device ?? dialScreens.dial ?? DEMO_SCREEN;
  /** 当前编辑的是不是本机某个视频作品：图片区换成「视频表盘编辑」，隐藏普通图层编辑项 */
  const editingVideoProject = editingDial ? videoDialProjects[editingDial.id] : undefined;
  /** 当前编辑的是不是本机某个景深作品 */
  const editingDepthProject = editingDial ? depthDialProjects[editingDial.id] : undefined;
  /** 当前编辑表盘对应的已购创作能力（视频模板 / 景深） */
  const editingDialFeature = editingDial ? dialFeatureMap[editingDial.id] : undefined;
  /** 编辑页主画布框：照片表盘略放大作为视觉主体，同时给下方成品表盘墙留足呼吸空间 */
  const canvasFrame = frameSizeFor(
    canvasScreen,
    editingDial?.isPhotoDial ? 148 : 134,
    editingDial?.isPhotoDial ? 190 : 174
  );
  /** 成品表盘墙缩略图尺寸：按网格真实宽度精确分配列宽，预览图尽量撑满 */
  const wallIsCapsule = canvasScreen.height / canvasScreen.width > 2.1;
  const wallCols = wallIsCapsule ? 4 : 3;
  const wallGap = 10;
  const availW = wallGridWidth > 120
    ? wallGridWidth
    : Math.min(typeof window !== "undefined" ? window.innerWidth : 393, 430) - 52;
  const cellMaxW = Math.max(48, Math.floor((availW - wallGap * (wallCols - 1)) / wallCols) - 6);
  const wallTileFrame = frameSizeFor(canvasScreen, cellMaxW, Math.round(cellMaxW * 2.55));
  const wallTileRadius = previewCornerRadius([canvasScreen.width, canvasScreen.height], wallTileFrame.w);
  const wallMockScale = Math.min(wallTileFrame.w / 208, wallTileFrame.h / 248);
  /** 表盘与当前设备规格不一致时给出告警 */
  const canvasSpecMismatch =
    dialScreens.dial && dialScreens.device &&
    (dialScreens.dial.width !== dialScreens.device.width || dialScreens.dial.height !== dialScreens.device.height)
      ? { dial: dialScreens.dial, device: dialScreens.device }
      : null;
  /** 演示/无渲染图时，设计稿那层 mock 内容按 208×248 基准等比缩放进设备框 */
  const mockScale = Math.min(canvasFrame.w / 208, canvasFrame.h / 248);
  /** 胶囊屏真图微放大裁黑边；mock 装饰层保持原比例，不跟着放大 */
  const canvasImgScale = previewImageScale([canvasScreen.width, canvasScreen.height]);

  const showToast = useCallback((msg: string, kind: "success" | "info" | "error" = "success") => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast({ msg, kind });
    // 长句多留一会儿；短句不赖着不走。定时器归本次提示所有，旧提示不会再把它关掉。
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, msg.length > 20 ? Math.min(12000, 4400 + msg.length * 85) : kind === "error" ? 4400 : 2600);
  }, []);

  // 卸载时收掉未触发的定时器，避免回调落到已卸载的组件上
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    },
    []
  );

  // ================= 真实链路（Tauri）数据源 =================
  // 以下函数只在 App（window.__TAURI__ 存在）里真正调用后端命令；
  // 浏览器预览（invoke === null）时它们不产生任何效果，界面继续走演示数据。

  // 主列表凭证有效时优先保留，按蓝牙地址补齐缺失项，避免旧本地密钥覆盖云端新密钥。
  const mergeXiaomiDevices = (primary: CloudDevice[], fallback: CloudDevice[]) => {
    const rows = [...primary];
    for (const device of fallback) {
      const mac = device.mac;
      if (!mac) continue;
      const index = rows.findIndex(row => row.mac && normalizeMac(row.mac) === normalizeMac(mac));
      if (index < 0) rows.push(device);
      else if (!isValidAuthkey(rows[index].authkey ?? "") && isValidAuthkey(device.authkey ?? "")) {
        rows[index] = { ...rows[index], authkey: device.authkey };
      }
    }
    return rows;
  };

  /** 登录 / 2FA 完成 → 用云端设备填充「选择设备」列表（保留已选设备与已读到的电量） */
  const applyCloudDevices = (list: CloudDevice[] | null | undefined) => {
    if (!invoke) return;
    cloudRows.current = list ?? [];
    const devs = mergeXiaomiDevices(cloudRows.current, importedRows.current);
    accountDevices.current = devs;
    // 自然掉线后总管仍可能恢复同一台设备，主动断开、移除或真正切换时才会清空地址。
    const linked = connected.current.addr;
    const activeAddr = linked && isActiveDevice(linked) ? linked : pendingConnect.current?.previous?.device.id;
    const activeMac = activeAddr ? normalizeMac(activeAddr) : null;
    /** 账号下的设备（id 与原始下标绑定，先映射再过滤，避免下标错位） */
    const all: DeviceItem[] = devs.map((d, i) => {
      const id = d.mac && activeAddr && normalizeMac(d.mac) === activeMac
        ? activeAddr : d.mac || `cloud-${i}`;
      return {
        id,
        name: d.name || d.model || d.mac || `设备 ${i + 1}`,
        model: d.model || "",
        // 未连接时拿不到电量 → null（界面显示 --%）；连上后由 device_get_data(status) 补真值
        battery: batteryOf.current[id] ?? null,
        brand: "xiaomi"
      };
    });
    // 用户手动移除过的设备不再出现在列表里（重新导入设备列表会清掉这个名单）
    const hidden = new Set(hiddenDeviceIdsRef.current);
    const hiddenMacs = new Set(hiddenDeviceIdsRef.current.map(normalizeMac));
    const mapped = all.filter(d => !hiddenMacs.has(normalizeMac(d.id)));
    // vivo 设备不在小米账号里：本机记着的那几台要并回去，别被账号刷新冲掉
    //（用户删掉的也要按「已移除」名单过滤，否则重新拉一次设备就又会冒出来）
    const vivoSaved = readVivoDevices().filter(v => !hidden.has(v.id));
    const merged = [...mapped, ...vivoSaved.filter(v => !mapped.some(m => m.id === v.id))];
    // 云端名单可能暂缺当前设备。只保留展示行，不把旧凭证补回账号。
    const selected = selectedDeviceRef.current;
    if (activeMac && normalizeMac(selected.id) === activeMac &&
        !hiddenMacs.has(activeMac) && !merged.some(row => normalizeMac(row.id) === activeMac)) {
      merged.unshift(selected);
    }
    setMockDevicesList(merged);
    const mappedByMac = new Map(mapped.map(d => [normalizeMac(d.id), d]));
    setConnectFailure(prev => {
      if (!prev || prev.device?.brand === "vivo") return prev;
      const addr = prev.device?.id ?? prev.retryAddress;
      if (!addr) return prev;
      const cloud = findCloudDevice(devs, addr);
      const replacement = mappedByMac.get(normalizeMac(addr));
      if (!replacement || !cloud) {
        return prev.authkey
          ? { ...prev, device: null, retryAddress: addr, hint: AUTHKEY_DEVICE_MISSING_HINT }
          : null;
      }
      if (!isValidAuthkey(cloud.authkey ?? "")) return prev;
      return { ...prev, device: replacement, hint: prev.authkey ? null : prev.hint, authkey: false };
    });
    setSelectedDevice(prev => {
      const mac = normalizeMac(prev.id);
      if (activeMac === mac) return prev;
      if (!prev.id && uiBrandRef.current !== "xiaomi") return prev;
      if (prev.brand === "vivo" && prev.id) return vivoSaved.find(d => d.id === prev.id) ?? prev;
      // 小米空名单不能选中合并进来的 vivo，原设备仍用于离线匹配和管理资料。
      return mappedByMac.get(mac) ?? mapped[0] ?? prev;
    });
  };

  // 退出账号或移除原表时保留跨品牌试连，连上后才切换资料。预检尚未结束也不能再记回原表。
  const revokePendingRestore = (device: DeviceItem) => {
    const attempt = pendingConnect.current;
    const brand = device.brand ?? "xiaomi";
    if (!attempt || !device.id || connectBrand.current === brand ||
        normalizeMac(attempt.previous?.device.id ?? selectedDeviceRef.current.id) !== normalizeMac(device.id)) return false;
    attempt.previous = { device: emptySelection(brand), wasOnline: false };
    return true;
  };

  /**
   * 从设备列表移除一台设备：只在本机记住「别再列出来」——
   * 小米账号下的设备列表不归我们管，也不该动（用户 2026-10-08 要求）。
   * 移除的正好是当前连接的那台 → 一并断开（不能留「已连接到一台不在列表里的设备」）。
   */
  const removeDeviceFromList = (device: DeviceItem) => {
    const keepAttempt = revokePendingRestore(device);
    const next = hiddenDeviceIdsRef.current.includes(device.id)
      ? hiddenDeviceIdsRef.current
      : [...hiddenDeviceIdsRef.current, device.id];
    hiddenDeviceIdsRef.current = next;
    setHiddenDeviceIds(next);
    storeList(HIDDEN_DEVICES_KEY, next);
    if (!lastBrand && onboarding !== uiBrand) chooseOnboarding(uiBrand);
    // vivo 设备只存在本机这一份名单里：删了要真的从名单里删掉，否则重开 App 又回来
    if (device.brand === "vivo") {
      storeVivoDevices(readVivoDevices().filter(d => d.id !== device.id));
    }
    setMockDevicesList(prev => prev.filter(d => d.id !== device.id));
    setSelectedDevice(prev => prev.id === device.id ? emptySelection(lastBrand ?? uiBrand) : prev);
    setConnectFailure(prev => {
      const failedAddr = prev?.device?.id ?? prev?.retryAddress;
      return failedAddr && normalizeMac(failedAddr) === normalizeMac(device.id) ? null : prev;
    });
    const removingActive = isActiveDevice(device.id);
    if ((removingActive && !keepAttempt) || (pendingConnect.current &&
        normalizeMac(pendingConnect.current.addr) === normalizeMac(device.id))) {
      connectToken.current++;
      connectSettled.current = true;
      cancelPendingConnect(pendingConnect.current, !removingActive);
      pendingConnect.current = null;
      clearConnectTimer();
      setConnectingId(null);
    }
    if (removingActive) {
      releaseStaleConnection(device.id);
      connected.current = { addr: null, model: null, name: null };
      setIsDeviceConnected(false);
      connectedStateRef.current = false;
      setLinkRetrying(false);
      reportedLoss.current = false;
    }
    resetDeviceManagement([device.id]);
  };

  /** 重新导入：先清掉「已移除」名单，再把账号下的设备全拉回来（用户要求的找回方式） */
  const clearHiddenDevices = () => {
    hiddenDeviceIdsRef.current = [];
    setHiddenDeviceIds([]);
    storeList(HIDDEN_DEVICES_KEY, []);
  };

  const restoreCloudDevices = async (savedOnly: boolean, isCurrent: () => boolean, unhide = false) => {
    if (!invoke) return null;
    const session = xiaomiSessionRevision.current;
    const sequence = ++cloudRestoreSequence.current;
    const list = (await invoke("xiaomi_restore", { useSavedSession: savedOnly })) as CloudDevice[] | null;
    if (!isCurrent() || session !== xiaomiSessionRevision.current) return null;
    const devices = sequence < lastAppliedCloudRestore.current ? cloudRows.current : list ?? [];
    setXiaomiSync("ready");
    if (unhide) clearHiddenDevices();
    if (unhide || sequence >= lastAppliedCloudRestore.current) applyCloudDevices(devices);
    lastAppliedCloudRestore.current = Math.max(lastAppliedCloudRestore.current, sequence);
    return devices;
  };

  const invalidateXiaomiSession = (logout = false) => {
    xiaomiSessionRevision.current += 1;
    if (logout) {
      const original = pendingConnect.current?.previous?.device ?? selectedDeviceRef.current;
      if (original.brand !== "vivo") revokePendingRestore(original);
    }
    if (connectBrand.current !== "xiaomi" || connectSettled.current) return;
    connectToken.current += 1;
    connectSettled.current = true;
    cancelPendingConnect(pendingConnect.current);
    pendingConnect.current = null;
    clearConnectTimer();
    setConnectingId(null);
  };

  const vivoAfterLogout = (backendVivo: boolean) => {
    // 验证失败后底层可能尚未取消连接。只保留当前已选中且仍在跟踪的 vivo。
    const pending = connectBrand.current === "vivo" && !!pendingConnect.current?.previous;
    const selected = selectedDeviceRef.current;
    const selectedVivo = selected.brand === "vivo" && !!selected.id && selected.id === connected.current.addr;
    return { pending, keepVivo: !pending && selectedVivo && (backendVivo || connectedStateRef.current) };
  };

  const reimportXiaomiDevices = async (showDevices = false) => {
    if (!invoke) {
      clearHiddenDevices();
      setXiaomiSync("ready");
      setMockDevicesList(prev => [...devicesOfBrand(MOCK_DEVICES, "xiaomi"), ...devicesOfBrand(prev, "vivo")]);
      if (showDevices) showDeviceDrawer("xiaomi");
      return;
    }
    if (xiaomiReimportPending.current) return;
    xiaomiReimportPending.current = true;
    setXiaomiReimporting(true);
    const session = xiaomiSessionRevision.current;
    const route = currentRoute();
    try {
      const devices = await restoreCloudDevices(false, () => true, true);
      if (!devices) return;
      showToast(devices.length ? "已重新导入小米设备" : "未找到设备，请核对小米账号或导入手环 Key", devices.length ? "success" : "info");
      if (showDevices && currentRoute() === route && !topIsOverlay.current) showDeviceDrawer("xiaomi");
    } catch (error) {
      if (session !== xiaomiSessionRevision.current || currentRoute() !== route) return;
      const reason = cloudRefreshFailure(error);
      setXiaomiSync(reason === "session_missing" || reason === "session_expired" ? "expired" : "error");
      if (reason === "session_missing" || reason === "session_expired") {
        closeSmartDiag();
        showToast("请登录小米账号，再导入手表", "info");
        pushRoute("login", true);
      } else {
        showToast("没能重新导入小米设备，请检查网络后再试", "error");
      }
    } finally {
      xiaomiReimportPending.current = false;
      setXiaomiReimporting(false);
    }
  };

  /** 电量写回设备列表与当前选中设备（null = 掉线/拿不到真值 → 界面显示 --%） */
  const patchBattery = (addr: string, capacity: number | null) => {
    if (capacity === null) delete batteryOf.current[addr];
    else batteryOf.current[addr] = capacity;
    setMockDevicesList(prev => prev.map(d => (d.id === addr ? { ...d, battery: capacity } : d)));
    setSelectedDevice(prev => (prev.id === addr ? { ...prev, battery: capacity } : prev));
  };

  /** 连接状态的镜像 effect：事件回调读 ref，判断依据永远是当前的真心话 */
  useEffect(() => {
    connectedStateRef.current = isDeviceConnected;
  }, [isDeviceConnected]);

  /**
   * 统一的「链路可用」入口：连接成功 / 前端探测成功 / 总管报 wf-link-restored 都走这里。
   * 返回 true = 之前界面显示的是未连接（= 刚发生一次「重连恢复」，调用方据此决定提示与刷新）。
   * 不是当前这台设备的信号一律忽略（切换设备期间的迟到事件）。
   */
  const applyLinkConnected = (addr: string | null | undefined, battery?: number | null): boolean => {
    const linked = connected.current.addr;
    if (!linked || !isActiveDevice(linked) || pendingConnect.current?.requestId ||
        (addr && normalizeMac(addr) !== normalizeMac(linked))) return false;
    const wasRed = !connectedStateRef.current;
    setIsDeviceConnected(true);
    connectedStateRef.current = true;
    heartbeatFailures.current = 0;
    reportedLoss.current = false;
    setLinkRetrying(false);
    if (addr && typeof battery === "number") patchBattery(addr, Math.round(battery));
    return wasRed;
  };

  /** 后台保活引导（一次性）：国产 ROM 会把后台进程冻死/杀掉，给一句能照做的话 */
  const maybeShowLinkHelp = () => {
    if (readStoredFlag(LINK_HELP_FLAG, false)) return;
    storeFlag(LINK_HELP_FLAG, true);
    showToast("可在「设置 → 后台保持连接」里允许盘坊后台运行", "info");
  };

  const isActiveDevice = (addr: string) =>
    !!addr && normalizeMac(activeDeviceAddr.current) === normalizeMac(addr);

  const isActiveConnection = (addr: string) =>
    isActiveDevice(addr) && connectedStateRef.current &&
    normalizeMac(connected.current.addr ?? "") === normalizeMac(addr);

  const publishDialSnapshot = (snapshot: DeviceSnapshot) => {
    archivedIds.current = snapshot.archivedIds;
    luaIds.current = snapshot.luaIds;
    nativeIds.current = snapshot.nativeIds;
    setDials(snapshot.dials);
  };

  const writeDeviceDials = (
    addr: string,
    patch: (previous: DeviceSnapshot) => Partial<DeviceSnapshot>
  ) => {
    dialsReqSeq.current.set(normalizeMac(addr), ++manageRequest.current);
    const snapshot = updateDeviceSnapshot(addr, patch);
    if (isActiveDevice(addr)) {
      setDialsLoading(false);
      publishDialSnapshot(snapshot);
    }
  };

  const markPhotoDials = async (addr: string, faceIds: string[], request: number, view: number) => {
    if (!invoke) return;
    const pending = faceIds.filter(id => photoDialCache.current[deviceDialKey(addr, id)] === undefined);
    if (!pending.length) return;
    try {
      const flags = await invoke("watchface_archive_photo_flags", { addr, faceIds: pending }) as Record<string, boolean>;
      if (dialsReqSeq.current.get(normalizeMac(addr)) !== request ||
          (isActiveDevice(addr) && deviceViewRevision.current !== view)) return;
      for (const id of pending) {
        photoDialCache.current[deviceDialKey(addr, id)] = flags[id] === true;
      }
      const snapshot = updateDeviceSnapshot(addr, prev => ({
        dials: prev.dials.map(dial => {
          const isPhotoDial = photoDialCache.current[deviceDialKey(addr, dial.id)];
          return isPhotoDial === undefined ? dial : { ...dial, isPhotoDial };
        })
      }));
      if (deviceViewRevision.current === view && isActiveDevice(addr)) publishDialSnapshot(snapshot);
    } catch {
      // 保留当前角标，下一次刷新可重试。
    }
  };

  /** 由 Rust 校验磁盘指纹，每次刷新都允许同 ID 的新留档替换旧图。 */
  const loadArchivePreviews = async (addr: string, faceIds: string[], dialsRequest?: number) => {
    if (!invoke || !isActiveDevice(addr) || !faceIds.length) return;
    const view = deviceViewRevision.current;
    const seq = ++manageRequest.current;
    const ids = Array.from(new Set(faceIds));
    for (const id of ids) archivePreviewRequests.current.set(deviceDialKey(addr, id), seq);
    const end = startPerf("loadArchivePreviews", { count: ids.length });
    let ok = false;
    try {
      const res = await invoke("watchface_archive_previews", { addr, faceIds: ids }) as
        Record<string, { pngB64?: string; width?: number; height?: number; isPhoto?: boolean } | string> | null;
      ok = true;
      if (deviceViewRevision.current !== view || !isActiveDevice(addr)) return;
      const flags = new Map<string, boolean>();
      for (const id of ids) {
        if (archivePreviewRequests.current.get(deviceDialKey(addr, id)) !== seq) continue;
        const raw = res?.[id];
        if (typeof raw === "object" && typeof raw?.isPhoto === "boolean") {
          flags.set(id, raw.isPhoto);
          photoDialCache.current[deviceDialKey(addr, id)] = raw.isPhoto;
        }
      }
      if (flags.size) {
        const snapshot = updateDeviceSnapshot(addr, prev => ({
          dials: prev.dials.map(d => flags.has(d.id) ? { ...d, isPhotoDial: flags.get(d.id) } : d)
        }));
        publishDialSnapshot(snapshot);
      }
      setArchivePreviews(prev => {
        const next = { ...prev };
        for (const id of ids) {
          const key = deviceDialKey(addr, id);
          if (archivePreviewRequests.current.get(key) !== seq) continue;
          const raw = res?.[id];
          if (typeof raw === "string" && raw) {
            next[key] = { url: b64ToDataUrl(raw, "image/png"), width: 0, height: 0 };
          } else if (typeof raw === "object" && raw?.pngB64) {
            next[key] = {
              url: b64ToDataUrl(raw.pngB64, "image/png"),
              width: Number(raw.width) || 0,
              height: Number(raw.height) || 0
            };
          } else {
            delete next[key];
          }
        }
        return next;
      });
    } catch {
      // 已显示的有效预览可继续使用，下一次刷新重试。
    } finally {
      if (dialsRequest !== undefined && deviceViewRevision.current === view &&
          dialsReqSeq.current.get(normalizeMac(addr)) === dialsRequest) {
        const pending = ids.filter(id => archivePreviewRequests.current.get(deviceDialKey(addr, id)) === seq);
        void markPhotoDials(addr, pending, dialsRequest, view);
      }
      end({ ok });
    }
  };

  const reloadArchivePreview = (addr: string, faceId: string) => {
    if (!isActiveDevice(addr)) return;
    const key = deviceDialKey(addr, faceId);
    archivePreviewRequests.current.delete(key);
    setArchivePreviews(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    void loadArchivePreviews(addr, [faceId]);
  };

  const restoreDeviceSnapshot = (addr: string, snapshot = readDeviceSnapshot(addr, true)) => {
    const end = startPerf("switchDeviceRestore", { cached: !!snapshot });
    activeDeviceAddr.current = addr;
    deviceViewRevision.current++;
    const restored = snapshot ?? emptyDeviceSnapshot();
    setDialsLoading(false);
    setLiveDialsAddr(null);
    setConfirmedDialsAddr(null);
    setDialReadFailed(false);
    setAppReadFailed(false);
    quickAppsAddr.current = null;
    wfItems.current = [];
    archivePreviewRequests.current.clear();
    setArchivePreviews({});
    setQuickAppsLoading(false);
    setQuickApps(restored.quickApps);
    publishDialSnapshot(restored);
    end({ dials: restored.dials.length, quickApps: restored.quickApps.length });
    void loadArchivePreviews(addr, restored.dials.filter(dial => restored.archivedIds[dial.id]).map(dial => dial.id));
  };

  const resetDeviceManagement = (addresses: string[]) => {
    forgetDeviceSnapshots(addresses);
    for (const addr of addresses) {
      const key = normalizeMac(addr);
      dialsReqSeq.current.delete(key);
      quickAppsReqSeq.current.delete(key);
      quickAppsPending.current.delete(key);
      for (const photoKey of Object.keys(photoDialCache.current)) {
        if (photoKey.startsWith(`${key}:`)) delete photoDialCache.current[photoKey];
      }
    }
    if (addresses.some(isActiveDevice)) restoreDeviceSnapshot("");
  };

  useEffect(() => {
    if (!boot.device || !isActiveDevice(boot.device.id)) return;
    const snapshot = readDeviceSnapshot(boot.device.id, true);
    if (snapshot) restoreDeviceSnapshot(boot.device.id, snapshot);
  }, []);

  /** 有设备留档时用其真实预览，避免同 ID 的本地视频作品覆盖另一台设备的成品。 */
  const getManageDialPreview = (dial: InstalledDial): string | null => {
    const cached = archivedIds.current[dial.id] && archivePreviews[deviceDialKey(activeDeviceAddr.current, dial.id)];
    if (cached && cached.url) return cached.url;
    const vp = !invoke && videoDialProjects[dial.id];
    if (vp && vp.preview_b64) return b64ToDataUrl(vp.preview_b64, "image/png");
    const mf = marketFaces.find(f => f.watchfaceId && f.watchfaceId === dial.id);
    if (mf?.coverUrl) return mf.coverUrl;
    return null;
  };

  /** 管理页预览框与当前展示的图片使用同一份规格。 */
  const getManageDialScreen = (
    dial: InstalledDial,
    fallbackScreen: [number, number]
  ): [number, number] => {
    const vp = !invoke && videoDialProjects[dial.id];
    if (vp && vp.canvas_w && vp.canvas_h && vp.canvas_w > 0 && vp.canvas_h > 0) {
      return [vp.canvas_w, vp.canvas_h];
    }
    const entry = archivedIds.current[dial.id] && archivePreviews[deviceDialKey(activeDeviceAddr.current, dial.id)];
    if (entry && entry.width > 0 && entry.height > 0) {
      return [entry.width, entry.height];
    }
    const mf = marketFaces.find(f => f.watchfaceId && f.watchfaceId === dial.id);
    if (mf?.screen && mf.screen[0] > 0 && mf.screen[1] > 0) {
      return [mf.screen[0], mf.screen[1]];
    }
    return fallbackScreen;
  };

  /** 只有未合成组件的视频预览才需要模板叠层。 */
  const getManageDialOverlay = (dial: InstalledDial): string | null => {
    const vp = videoDialProjects[dial.id];
    if (invoke || !vp?.preview_b64 || vp.preview_composited || !vp.style_id) return null;
    return videoOverlayByStyle[vp.style_id] || null;
  };

  /** 设为当前手环表盘：先本地乐观切换，真实链路再下发（失败回读列表纠正） */
  const handleSetCurrentDial = (dial: InstalledDial) => {
    const isNativeDial = !!nativeIds.current[dial.id];
    const doneMsg = isNativeDial
      ? "请在设备上点击激活"
      : `已将「${dial.name}」设为当前手环表盘`;
    const addr = connected.current.addr;
    if (invoke && (!addr || !isActiveConnection(addr))) {
      showToast("请先连接设备", "error");
      return;
    }
    const select = (list: InstalledDial[]) => list.map(d => ({ ...d, isCurrent: d.id === dial.id }));
    setDials(select);
    setActiveActionSheetDial(null);
    if (invoke && addr) {
      // 作废命令发出前已读到旧「使用中」标记的列表请求。
      setDialsLoading(false);
      dialsReqSeq.current.set(normalizeMac(addr), ++manageRequest.current);
      invoke("watchface_set_current", { addr, watchfaceId: dial.id })
        .then(() => {
          writeDeviceDials(addr, prev => ({ dials: select(prev.dials) }));
          if (isActiveDevice(addr)) showToast(doneMsg);
        })
        .catch(err => {
          if (isActiveDevice(addr)) showToast(humanize(err, "set_current"), "error");
          void refreshDials(addr);
        });
      return;
    }
    showToast(doneMsg);
  };

  // 菜单、二次确认和执行绑定同一台设备及同一次连接。旧界面的回调不能接管新连接。
  const removalSession = (): RemovalSession => ({
    addr: connected.current.addr || "", connection: connectToken.current, view: deviceViewRevision.current,
  });
  const displayedSession = removalSession();
  const validRemovalSession = (session: RemovalSession) =>
    sameSession(session, removalSession()) && isActiveConnection(session.addr);
  const removalChanged = () => showToast("设备或安装清单已变化，请重新确认", "info");
  const launchRef = useRef<{ session: RemovalSession; pkg: string } | null>(null);
  const [launching, setLaunching] = useState<typeof launchRef.current>(null);
  const launchingQuickAppPkg = launching && sameSession(launching.session, displayedSession) ? launching.pkg : null;
  const openQuickApp = async (app: InstalledQuickApp) => {
    if (uninstallingQuickAppPkg || (launchRef.current && validRemovalSession(launchRef.current.session))) return;
    if (!validRemovalSession(displayedSession) || quickAppsAddr.current !== displayedSession.addr ||
      !sameInstalledApp(app, quickApps)) return removalChanged();
    const request = { session: displayedSession, pkg: app.packageName };
    launchRef.current = request;
    setLaunching(request);
    try {
      await launchQuickApp(request.session.addr, request.pkg);
      if (validRemovalSession(request.session)) showToast("已向手表发送打开指令", "success");
    } catch (error) {
      if (validRemovalSession(request.session)) showToast(safeMessage(error, "打开失败，请检查手表连接后重试"), "error");
    } finally {
      if (launchRef.current === request) {
        launchRef.current = null;
        setLaunching(null);
      }
    }
  };
  const setUninstallConfirmApp = (app: InstalledQuickApp | null) => {
    if (!app) { showUninstallApp(null); return; }
    if (launchRef.current?.pkg === app.packageName && validRemovalSession(launchRef.current.session)) return;
    const installed = quickApps.find(item => item.packageName === app.packageName);
    if (invoke && (!validRemovalSession(displayedSession) || quickAppsAddr.current !== displayedSession.addr || !installed)) {
      removalChanged();
      return;
    }
    showUninstallApp({ ...app, ...installed, marketApp: app.marketApp, session: displayedSession });
  };

  /** 卸载入口：设备上只剩这一张当前表盘时先拦住，避免没有可用表盘 */
  const requestUninstallDial = (dial: InstalledDial) => {
    if (dial.isCurrent && dials.length <= 1) {
      showToast("请先启用其他表盘再卸载", "info");
      return;
    }
    if (invoke && (!validRemovalSession(displayedSession) || liveDialsAddr !== displayedSession.addr ||
      !sameInstalledDial(dial, dials))) {
      removalChanged();
      return;
    }
    setUninstallConfirmDial({ ...dial, session: displayedSession });
  };

  /** 「⋯」更多操作菜单：顶部主卡 / 画廊卡 / 紧凑行共用同一套弹层坐标 */
  const openDialActionMenu = (e: React.MouseEvent<HTMLButtonElement>, dial: InstalledDial) => {
    e.stopPropagation();
    if (activeActionSheetDial?.id === dial.id) {
      setActiveActionSheetDial(null);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    const MENU_W = 144;
    const MENU_H = 152;
    const gap = 8;
    setActionSheetPos({
      left: Math.max(gap, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - gap)),
      top: r.bottom + 4 + MENU_H > window.innerHeight - gap ? Math.max(gap, r.top - MENU_H - 4) : r.bottom + 4
    });
    setActiveActionSheetDial(dial);
  };

  const openActionMenu = (
    anchor: HTMLElement | DOMRect,
    id: string,
    label: string,
    items: ActionMenuItem[],
  ) => {
    if (items.length === 0) return;
    if (actionMenu?.id === id) {
      setActionMenu(null);
      return;
    }
    const r = anchor instanceof DOMRect ? anchor : anchor.getBoundingClientRect();
    const MENU_W = 144;
    const MENU_H = Math.max(56, items.length * 46 + 12);
    const gap = 8;
    setActionMenu({
      id,
      label,
      items,
      pos: {
        left: Math.max(gap, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - gap)),
        top: r.bottom + 4 + MENU_H > window.innerHeight - gap
          ? Math.max(gap, r.top - MENU_H - 4)
          : r.bottom + 4,
      },
    });
  };

  /** 设备管理页：拉当前设备已安装的快应用（失败静默，保持现状） */
  const refreshQuickApps = (addr: string, afterInstall = false) => {
    const inv = invoke;
    if (!inv || !isActiveConnection(addr)) return;
    const key = normalizeMac(addr);
    const view = deviceViewRevision.current;
    const pending = quickAppsPending.current.get(key);
    const connection = connectToken.current;
    if (!afterInstall && pending?.view === view && pending.connection === connection) return pending.done;
    const request = ++manageRequest.current;
    quickAppsReqSeq.current.set(key, request);
    const onScreen = () => isActiveDevice(addr) && deviceViewRevision.current === view;
    const startedAt = Date.now();
    let ok = false;
    // 同一连接读取期间保留上次确认的清单，断连和切换设备时统一失效。
    setQuickAppsLoading(true);
    const done = Promise.resolve().then(async () => {
      try {
        const res = await inv("quickapp_get_list", { addr }) as unknown;
        const arr = Array.isArray(res)
          ? res
          : Array.isArray((res as { list?: unknown })?.list)
            ? ((res as { list: unknown[] }).list)
            : Array.isArray((res as { apps?: unknown })?.apps)
              ? ((res as { apps: unknown[] }).apps)
              : Array.isArray((res as { items?: unknown })?.items)
                ? ((res as { items: unknown[] }).items)
                : null;
        if (!arr) return;
        const seen = new Set<string>();
        const list: InstalledQuickApp[] = [];
        for (const raw of arr) {
          const it = raw as Record<string, unknown> | null;
          const packageName = String(it?.packageName || it?.package_name || it?.pkg || it?.id || "").trim();
          if (!packageName || seen.has(packageName)) return;
          seen.add(packageName);
          const name = String(it?.appName || it?.app_name || it?.name || packageName).trim();
          const version = String(it?.versionName || it?.version_name || it?.version || "").trim() || undefined;
          list.push({
            packageName, name: name || packageName, version,
            versionCode: parseVersionCode(it?.versionCode ?? it?.version_code),
          });
        }
        if (quickAppsPending.current.get(key)?.done !== done ||
          quickAppsReqSeq.current.get(key) !== request || connection !== connectToken.current ||
          !onScreen() || !isActiveConnection(addr)) return;
        pruneResourceRecords(addr, "appPackage", seen, startedAt);
        updateDeviceSnapshot(addr, { quickApps: list });
        if (onScreen()) {
          if (isActiveConnection(addr)) quickAppsAddr.current = connected.current.addr;
          setQuickApps(list);
          ok = true;
        }
        return list;
      } catch {
        /* 快应用列表只是展示：拉不到就保持现状，不打扰用户 */
      } finally {
        if (quickAppsPending.current.get(key)?.done === done) {
          quickAppsPending.current.delete(key);
          if (onScreen()) {
            if (quickAppsReqSeq.current.get(key) === request && connection === connectToken.current && isActiveConnection(addr)) {
              setAppReadFailed(!ok);
            }
            setQuickAppsLoading(false);
          }
        }
      }
    });
    quickAppsPending.current.set(key, { view, connection, done });
    return done;
  };

  const confirmQuickApp = (addr: string, pkg: string | null, name: string, code?: number, version?: string | null) => {
    if (!pkg || !isActiveConnection(addr) || quickAppsAddr.current !== connected.current.addr) return;
    setQuickApps(prev => quickAppsAfterInstall(prev, pkg, name, code, version));
  };

  const removeDeviceQuickApp = (addr: string, packageName: string) => {
    forgetInstalledResource(addr, "appPackage", packageName);
    writeLink(linkKey(addr, "app", packageName), null);
    const key = normalizeMac(addr);
    quickAppsReqSeq.current.set(key, ++manageRequest.current);
    quickAppsPending.current.delete(key);
    const snapshot = updateDeviceSnapshot(addr, prev => ({
      quickApps: prev.quickApps.filter(app => app.packageName !== packageName)
    }));
    if (isActiveDevice(addr)) {
      setQuickApps(snapshot.quickApps);
      setQuickAppsLoading(false);
    }
  };

  /** 卸载当前设备的快应用：成功后同步集市卡片的已安装状态 */
  const handleConfirmUninstallQuickApp = async (app: InstalledQuickApp & { session: RemovalSession }) => {
    const inv = invoke;
    const { addr } = app.session;
    const market = app.marketApp;
    if (!inv || !validRemovalSession(app.session) || uninstallingQuickAppPkg || uninstallingId ||
      (launchRef.current?.pkg === app.packageName && validRemovalSession(launchRef.current.session))) {
      removalChanged();
      return;
    }
    setUninstallingQuickAppPkg(app.packageName);
    if (market) setUninstallingId(market.id);
    try {
      const list = await refreshQuickApps(addr, true);
      if (!validRemovalSession(app.session) || !sameInstalledApp(app, list)) {
        removalChanged();
        return;
      }
      const res = (await (market
        ? inv("market_uninstall", { addr, variantId: market.variantId, packageName: app.packageName })
        : inv("quickapp_uninstall", { addr, packageName: app.packageName }))) as {
        alreadyAbsent?: boolean;
        status?: string;
      } | null;
      const alreadyAbsent = !!res?.alreadyAbsent || res?.status === "already_absent";
      removeDeviceQuickApp(addr, app.packageName);
      if (paidBound) void refreshPaidProductsBg();
      if (!isActiveDevice(addr)) return;
      const clear = (m: MarketFace) =>
        m.id === market?.id || resourcePackage(m) === app.packageName
          ? { ...m, installed: false, has_update: false }
          : m;
      setMarketApps(prev => prev.map(clear));
      if (market) setMarketFaces(prev => prev.map(clear));
      setMarketDetail(prev => (prev ? clear(prev) : prev));
      showToast(
        alreadyAbsent ? `手表上已无「${app.name}」，已更新列表` : `已卸载「${app.name}」`,
        alreadyAbsent ? "info" : "success"
      );
    } catch (err) {
      showToast(humanize(err, "uninstall"), "error");
    } finally {
      setUninstallingQuickAppPkg(null);
      if (market) setUninstallingId(null);
    }
  };

  /** 管理页表盘列表：watchface_get_list（使用中 = isCurrent）+ 本地留档（能否编辑 / 照片角标） */
  const refreshDials = async (addr: string, afterInstall = false, background = false) => {
    if (!invoke || !addr) return;
    const key = normalizeMac(addr);
    const request = ++manageRequest.current;
    dialsReqSeq.current.set(key, request);
    const view = deviceViewRevision.current;
    const onScreen = () => isActiveDevice(addr) && deviceViewRevision.current === view;
    const connection = connectToken.current;
    const startedAt = Date.now();
    if (onScreen()) {
      setDialsLoading(true);
      if (!background) setLiveDialsAddr(null);
    }
    const end = startPerf("refreshDials");
    let ok = false;
    try {
      const [rawItems, entries, sources] = await Promise.all([
        invoke("watchface_get_list", { addr }),
        (invoke("watchface_archive_list", { addr }) as Promise<ArchiveEntry[] | null>).catch(() => null),
        catalogueRequest(invoke("watchface_install_sources", { addr }) as Promise<PhotoSources | null>).catch(() => null)
      ]);
      if (dialsReqSeq.current.get(key) !== request || connection !== connectToken.current ||
        !onScreen() || !isActiveConnection(addr)) return;
      if (!Array.isArray(rawItems) && !Array.isArray(rawItems?.list)) return false;
      const items = normalizeWfList(rawItems);
      if (!items.every(item => typeof item?.id === "string" && item.id) ||
          new Set(items.map(item => item.id)).size !== items.length) return false;
      pruneResourceRecords(addr, "watchfaceId", new Set(items.map(item => item.id)), startedAt);
      const previous = readDeviceSnapshot(addr);
      const archives = entries === null && previous ? {
        archivedIds: previous.archivedIds,
        luaIds: previous.luaIds,
        nativeIds: previous.nativeIds
      } : { archivedIds: Object.create(null), luaIds: Object.create(null), nativeIds: Object.create(null) };
      for (const entry of entries || []) {
        if (!entry?.id) continue;
        if (entry.native) {
          archives.nativeIds[entry.id] = true;
        } else {
          archives.archivedIds[entry.id] = true;
          if (entry.lua) archives.luaIds[entry.id] = true;
        }
      }
      if (afterInstall) {
        for (const id of Object.keys(archives.archivedIds)) delete photoDialCache.current[deviceDialKey(addr, id)];
      }
      const previousFlags = new Map(previous?.dials.map(d => [d.id, d.isPhotoDial]));
      const mapped: InstalledDial[] = items.map(wf => ({
        id: wf.id,
        name: wf.name || wf.id,
        isCurrent: !!wf.isCurrent,
        isPhotoDial: !!archives.archivedIds[wf.id] &&
          (photoDialCache.current[deviceDialKey(addr, wf.id)] ?? previousFlags.get(wf.id) ?? false)
      }));
      dialSources.current = sources && entries ? { addr, rows: sources } : null;
      const snapshot = updateDeviceSnapshot(addr, { ...archives, dials: mapped });
      const ids = mapped.filter(dial => archives.archivedIds[dial.id]).map(dial => dial.id);
      if (onScreen()) {
        wfItems.current = items;
        setLiveDialsAddr(addr);
        setConfirmedDialsAddr(addr);
        publishDialSnapshot(snapshot);
        // 预览命中时连同照片角标一起返回，不再额外解密留档。
        void loadArchivePreviews(addr, ids, request);
      } else {
        void markPhotoDials(addr, ids, request, view);
      }
      ok = true;
      return mapped;
    } catch (err) {
      console.error("[refreshDials]", err);
      return dialsReqSeq.current.get(key) !== request ? undefined : false;
    } finally {
      if (dialsReqSeq.current.get(key) === request && connection === connectToken.current && onScreen() && isActiveConnection(addr)) {
        if (!ok) setLiveDialsAddr(null);
        setDialsLoading(false);
        setDialReadFailed(!ok);
      }
      end({ ok });
    }
  };

  const removeDeviceDial = (addr: string, id: string, nextCurrent?: string) => {
    forgetInstalledResource(addr, "watchfaceId", id);
    writeLink(linkKey(addr, "dial", id), null);
    writeDeviceDials(addr, prev => {
      const native = { ...prev.nativeIds };
      delete native[id];
      return {
        nativeIds: native,
        dials: prev.dials.filter(dial => dial.id !== id).map(dial =>
          nextCurrent ? { ...dial, isCurrent: dial.id === nextCurrent } : dial
        )
      };
    });
  };

  /**
   * 连接后的**会话验证**：蓝牙连上 ≠ 握手成功。
   * 手环没进「连接新手机」时，device_connect 可能返回成功但会话是死的——
   * 这里连查几次设备状态，拿到电量才算真的连上；否则按失败处理（红点 + 未连接）。
   */
  const verifySession = async (addr: string, tries = 4, isLive = () => true): Promise<number | null> => {
    const inv = invoke;
    if (!inv) return null;
    for (let i = 0; i < tries && isLive(); i++) {
      try {
        const st = (await Promise.race([
          inv("device_get_data", { addr, dataType: "status" }) as Promise<{
            battery?: { capacity?: number };
          } | null>,
          new Promise<null>(res => window.setTimeout(() => res(null), 2500))
        ])) as { battery?: { capacity?: number } } | null;
        const cap = Number(st?.battery?.capacity);
        if (st && Number.isFinite(cap)) return Math.round(cap);
      } catch {
        /* 这次没通，继续下一次 */
      }
      if (isLive()) await new Promise(res => window.setTimeout(res, 900));
    }
    return null;
  };

  /** 掉线只提示一次（心跳每 12~15 秒一次，别刷屏）；重新探测成功即复位 */
  const reportedLoss = useRef(false);

  /**
   * 探测一次设备连接状态（心跳 / 回到前台时调）：
   * - 成功 → 已连接 + 刷新电量；
   * - 失败或超时 → 计数 +1，**连续两次**才判掉线（红点 + 未连接 + 电量 --%），避免一次抖动就误报。
   * 后端没有断线事件（只有 wf-2fa / wf-edit-progress / wf-install-progress），所以以前端心跳为准。
   */
  const probeDeviceStatus = async (manual = false) => {
    const inv = invoke;
    const addr = connected.current.addr;
    if (!inv || !addr || heartbeatInFlight.current || deviceBusy.current) {
      if (manual) showToast("设备正忙，请稍后再刷新", "info");
      return;
    }
    const connection = connectToken.current;
    heartbeatInFlight.current = true;
    let timer: number | null = null;
    try {
      // JS 的 deviceBusy 可能在看门狗/掉线 reject 后被提前清掉，但 Rust 的安装/应用命令
      // 还在跑（busy_guard 未释放）。这时插一个状态探测会和 MASS 传输抢同一条 SPP，
      // 手环直接关 socket → 真掉线。以 Rust 的 busy 为准，忙就不探（2026-10-18 排障）。
      try {
        const link = (await inv("device_link_state")) as { busy?: boolean } | null;
        if (link?.busy) {
          if (manual) showToast("设备正忙，请稍后再刷新", "info");
          return;
        }
      } catch {
        /* 读不到状态就按原逻辑探测 */
      }
      const status = (await Promise.race([
        inv("device_get_data", { addr, dataType: "status" }),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error("status 探测超时")), STATUS_PROBE_TIMEOUT_MS);
        })
      ])) as { battery?: { capacity?: number } } | null;
      const cap = Number(status?.battery?.capacity);
      // 只有真的拿回设备状态（含电量）才算「已连接」：RPC 没抛错但没带回电量时，
      // 说明这条链路并没有真的通 —— 手环被「小米运动健康」占用时实测就是这个形态
      // （先是假的绿点 + 电量 --%，几十秒后才变回未连接）。
      if (!status || !Number.isFinite(cap)) throw new Error("设备无有效状态回复");
      if (connection !== connectToken.current) return;
      const wasRed = applyLinkConnected(addr, cap);
      if (wasRed) {
        // 界面本来是红的、探测却成功了 → 让 Rust 连接总管也复核一次（它才是连接状态的持有者）。
        // force=true：这次有「链路还活着」的证据，即使已经放弃自动重连也允许复核一次。
        void inv("device_relink", { force: true });
        void refreshDials(addr);
      }
    } catch {
      // 探测期间可能已经切走/断开 → 只统计当前这台
      if (connection !== connectToken.current || connected.current.addr !== addr) return;
      const wasRed = !connectedStateRef.current;
      if (manual && (wasRed || heartbeatFailures.current === 0)) showToast("设备信息刷新失败，请确认连接后重试", "error");
      heartbeatFailures.current += 1;
      if (heartbeatFailures.current >= 2) {
        const firstNotice = !reportedLoss.current;
        reportedLoss.current = true;
        setIsDeviceConnected(false);
        connectedStateRef.current = false;
        // 已断开时由实际重试事件驱动，避免每次探测失败都重启已结束的转圈。
        if (!wasRed) setLinkRetrying(true);
        patchBattery(addr, null); // 电量回 --%
        // 掉线不吭声是最难受的：给一句能照做的提示，同时记进开发者后台
        if (firstNotice) {
          diagReport("connect", "lost", "心跳连续两次探测失败，判定掉线");
          showToast("手环连接已断开，正在自动重连…", "error");
        }
      }
      if (heartbeatFailures.current >= 2 || wasRed) {
        // 请连接总管复核 →（真断了就）自动重连；已经红着还探失败 → 立刻再武装一轮，
        // 这样「蓝牙重新打开」不必等下一次 60 秒兜底就能接上。
        // 总管回 armed=false = 用户主动断开过（手里没有「要保住的连接」）→ 收掉「重连中…」，
        // 也不再自动重连（用户 2026-10-10 明确要求）。
        void inv("device_relink")
          .then((r: { armed?: boolean; gaveUp?: boolean } | null) => {
            if (connection !== connectToken.current || connected.current.addr !== addr || connectedStateRef.current) return;
            if (r && r.armed === false) {
              setLinkRetrying(false);
              reportedLoss.current = false;
              connected.current = { addr: null, model: null, name: null };
            } else if (r?.gaveUp) {
              setLinkRetrying(false);
            }
          })
          .catch(() => {});
      }
    } finally {
      if (timer !== null) clearTimeout(timer);
      heartbeatInFlight.current = false;
    }
  };

  /** 照片表盘的本地相册存档 → 壁纸列表 */
  const loadDialAlbum = async (addr: string, faceId: string, stillCurrent?: () => boolean) => {
    if (!invoke) return;
    try {
      const saved = (await invoke("watchface_photos_load", { addr, faceId })) as SavedPhoto[] | null;
      // 用户已经又点了别的表盘：这份旧相册不能再往界面上写（编辑页会挂错数据）
      if (stillCurrent && !stillCurrent()) return;
      const list = Array.isArray(saved) ? saved : [];
      const urls: string[] = [];
      wallpaperMeta.current = [];
      for (const p of list) {
        const mime = sniffImageMime(b64ToBytes(p.b64)) || "image/png";
        urls.push(b64ToDataUrl(p.b64, mime));
        wallpaperMeta.current.push({
          b64: p.b64,
          crop: (p.crop as PhotoCrop) || null,
          name: p.name || "照片"
        });
      }
      setWallpapers(urls);
      setCurrentWallpaperIndex(0);
    } catch {
      /* 没有存档 → 空列表（设计稿空态） */
    }
  };

  const [failedLink, setFailedLink] = useState<string | null>(null);
  // 协议和强制更新都不能返回，盖在协议上方的外链复制框可以先关闭。
  const noticeBackLocked = agreementNotice ? !failedLink : !!appUpdate?.mandatory;
  const noticeBackLockRef = useRef(noticeBackLocked);
  useLayoutEffect(() => {
    noticeBackLockRef.current = noticeBackLocked;
    if (!noticeBackLocked) return;
    setMandatoryUpdateBackLock(true);
    return () => setMandatoryUpdateBackLock(false);
  }, [noticeBackLocked]);
  // 夸克更新与账号授权保留各自的错误提示和复制流程。
  const openExternal = async (url: string) => {
    if (!/^https?:\/\//i.test(url)) throw new Error("链接不可用");
    if (invoke) {
      await invoke("open_external", { url });
    } else {
      // 带 noopener 的 window.open 即使成功也会返回 null。先开空白页，再隔离来源。
      const tab = window.open("about:blank", "_blank");
      if (!tab) throw new Error("无法打开浏览器");
      tab.opener = null;
      const link = tab.document.createElement("a");
      link.rel = "noreferrer noopener";
      link.href = url;
      link.click();
    }
  };
  const openPublicLink = async (url: string) => {
    try {
      await openExternal(url);
    } catch {
      setFailedLink(url);
    }
  };
  const openLink = (e: React.MouseEvent, url: string) => {
    e.preventDefault();
    void openPublicLink(url);
  };

  const {
    diagText, copyDiag, diagBusy, exportDiag, smartDiag, diagBanner, dismissDiagBanner,
    closeSmartDiag, openSmartDiag, startSmartDiag, diagBannerView, diagBannerMessage, diagSupportActions,
  } = useDiagnosticsController({
    connected, connectBrand, lastConnectTarget, isDeviceConnected, xiaomiDeviceInfo,
    paidBound, installBusyRef, appVersion, showToast,
  });

  /**
   * 连接失败引导卡（**设备抽屉与「选择设备」整页共用**）。
   * 放抽屉里时必须位于列表上方：列表长，卡片在列表下方会被挤出可视区（2026-10-07 踩过）。
   */
  const retryTransport = connectFailure?.transportPreference;
  const attemptedTransport = connectFailure?.attemptedTransport;
  const failureBrand = failedDevice?.brand ?? "xiaomi";
  const connectGuideCard = connectError && failureBrand === (isDeviceDrawerOpen ? drawerBrand : "xiaomi") ? (
    <div className="bg-[var(--pf-page)] rounded-2xl p-4 mb-3 text-center">
      <p className="pf-title [overflow-wrap:anywhere]">未能连接{failedDevice?.name || "设备"}</p>
      <p role="alert" className="pf-note mt-1 [overflow-wrap:anywhere]">
        {connectError.trim() || "请先让设备进入「连接新手机」模式"}
      </p>
      <PfButtonGroup columns={failedDevice && !needsXiaomiReimport ? 2 : 1} className="mt-4">
        <PfButton aria-label="智能排查" variant={needsXiaomiReimport ? "secondary" : "primary"} onClick={() => startSmartDiag("connect")}>
          <MagnifyingGlass aria-hidden="true" />排查
        </PfButton>
        {failedDevice && !needsXiaomiReimport && (
          <PfButton variant="secondary" onClick={() => handleSelectDevice(failedDevice, true, retryTransport)}>
            {retryTransport === "ble" ? "用 BLE 重连" : attemptedTransport === "ble" ? "自动重连" : "重连"}
          </PfButton>
        )}
      </PfButtonGroup>
      {!needsXiaomiReimport && (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5">
          {failedDevice && (failedDevice.brand ?? "xiaomi") === "xiaomi" && attemptedTransport === "spp" && (
            <PfTextButton
              aria-label="使用 BLE 兼容模式重连"
              onClick={() => handleSelectDevice(failedDevice, true, "ble")}
            >
              换用 BLE 兼容模式重试
            </PfTextButton>
          )}
          {failedDevice && retryTransport === "ble" && (
            <PfTextButton onClick={() => handleSelectDevice(failedDevice, true, "auto")}>
              改用自动选路
            </PfTextButton>
          )}
          <PfTextButton aria-label="查看连接步骤" onClick={() => {
            helpFromDrawer.current = isDeviceDrawerOpen;
            pushRoute("connect-help");
          }}>步骤</PfTextButton>
        </div>
      )}
    </div>
  ) : null;

  /** 用户改动过的容器选择（槽位序号 → 动作序号）；没改动不下发，避免误改设备上的容器 */
  const slotChoicesFor = (cards: ContainerCard[]) => {
    const opt = dialOptions.current;
    if (!opt) return null;
    const out: Record<number, number> = {};
    for (const card of cards) {
      if (card.slot == null || card.selectedId == null) continue;
      // 判据是「用户点过这张卡」，不是「选中的是不是默认项」：
      // 第一项就是默认项，用默认项判「没改动」会让第一项永远发不出去（用户实测踩到）。
      if (!card.touched) continue;
      const s = opt.slots.find(x => x.slot === card.slot);
      const aid = card.selectedId;
      if (s && s.ids.includes(aid)) out[card.slot] = aid;
    }
    return Object.keys(out).length ? out : null;
  };

  /** 全部槽位的默认动作序号（下发时把设备没上报的槽位也补上，避免元素错位） */
  const slotDefaultsOf = () => {
    const opt = dialOptions.current;
    if (!opt?.slots.length) return null;
    const out: Record<number, number> = {};
    for (const s of opt.slots) out[s.slot] = s.defaultId;
    return out;
  };

  /** 界面上的样式标签 → 后端主题序号（按**位置**解析；同名样式也不会串到第一个） */
  const themeIndexOf = (label: string) => {
    const opt = dialOptions.current;
    const i = opt?.styleLabels.indexOf(label) ?? -1;
    if (opt && i >= 0) return opt.styleIds[i];
    const normals = (binSession.current?.model?.themes || []).filter(t => t.kind === "normal");
    return normals[0]?.index ?? 0;
  };

  /** 界面样式标签 → 发给设备的原始样式名；标签不认识时返回 null（不下发样式，避免改坏设备） */
  const rawStyleNameOf = (label: string) => {
    const opt = dialOptions.current;
    const i = opt?.styleLabels.indexOf(label) ?? -1;
    if (opt && i >= 0) return opt.styleRawNames[i] ?? null;
    return null;
  };

  /** 当前样式在留档模型里的主题：容器/配色编辑项都按它过滤（每个样式有自己的容器和配色） */
  const currentEditTheme = (() => {
    const themes = binSession.current?.model?.themes;
    if (!themes) return null;
    const idx = themeIndexOf(selectedStyle);
    return (
      themes.find(t => t.kind === "normal" && t.index === idx) ||
      themes.find(t => t.kind === "normal") ||
      null
    );
  })();

  /** 当前样式可用的配色（模型没给数据/演示态时全显示） */
  const visibleColors = (() => {
    const cgs = currentEditTheme?.colorGroups;
    const opt = dialOptions.current;
    if (!cgs || !cgs.length || !opt) return colorOptions;
    return colorOptions.filter(col => {
      const ci = opt.colorNames.indexOf(col.name);
      if (ci < 0) return false;
      const cid = opt.colorIds[ci];
      return cid != null && cgs.includes(cid);
    });
  })();

  /** 当前样式实际用到的容器卡片（样式没引用的槽位不显示；演示槽位 null 恒显示） */
  const visibleContainers = (() => {
    const slots = currentEditTheme?.slots;
    if (!slots || !slots.length) return containers;
    return containers.filter(c => c.slot == null || slots.includes(c.slot));
  })();

  /** 成品表盘墙缓存键：按「表盘 + 样式 + 配色 + 槽位 + 具体壁纸」定位，确保换样式后自动刷新 */
  const wallCacheKeyOf = (
    wallIdx: number,
    over?: { styleName?: string; colorName?: string }
  ) => {
    const opt = dialOptions.current;
    const styleName = over?.styleName ?? selectedStyle;
    const colorName = over?.colorName ?? selectedColorName;
    const ci = opt ? opt.colorNames.indexOf(colorName) : -1;
    const cg = ci >= 0 && opt ? opt.colorIds[ci] : -1;
    const slotSig = JSON.stringify(slotChoicesFor(containers) ?? {});
    const prefix = `${editingDial?.id || "demo"}|${themeIndexOf(styleName)}|${cg}|${slotSig}`;
    if (wallIdx === -1) return `${prefix}|default|${dialDefaultPhoto?.key || ""}`;
    const meta = wallpaperMeta.current[wallIdx];
    const sig = meta?.b64
      ? `${meta.b64.length}:${meta.b64.slice(0, 24)}:${meta.b64.slice(-16)}`
      : (wallpapers[wallIdx] || "").slice(-32);
    return `${prefix}|u|${wallIdx}|${sig}`;
  };

  /** 真实预览图：留档 .bin + 样式/配色/容器/照片 → PNG（填进编辑页画布背景并同步写入成品墙缓存） */
  const renderDialPreview = async (over?: { styleName?: string; colorName?: string; wallIdx?: number }) => {
    const session = binSession.current;
    const opt = dialOptions.current;
    if (!invoke || !session?.model || !opt) return;
    const m = session.model;
    const styleName = over?.styleName ?? selectedStyle;
    const colorName = over?.colorName ?? selectedColorName;
    const wallIdx = over?.wallIdx ?? currentWallpaperIndex;
    const ci = opt.colorNames.indexOf(colorName);
    const colorGroup = ci >= 0 ? opt.colorIds[ci] : null;
    const meta = wallpaperMeta.current[wallIdx] || null;
    const isPhoto = !!m.photoAlbum;
    const mySeq = ++dialPreviewSeq.current;
    try {
      const png = (await invoke("watchface_render_preview", {
        ...binSourceArgs(session),
        themeIndex: themeIndexOf(styleName),
        photoB64: isPhoto && meta?.b64 ? meta.b64 : null,
        deviceModel: connected.current.model || null,
        slotChoices: slotChoicesFor(containers),
        photoTransform: isPhoto && meta?.crop ? meta.crop : null,
        colorGroup: (m.colorGroups || []).length > 1 ? colorGroup : null
      })) as string | null;
      // 渲染期间用户又改了别的选项 → 已有更新的请求在途，这次旧结果直接丢弃（防旧图覆盖新图）
      if (mySeq !== dialPreviewSeq.current) return;
      if (typeof png === "string" && png) {
        const url = b64ToDataUrl(png, "image/png");
        setRenderPreviewUrl(url);
        if (isPhoto) {
          const cacheKey = wallCacheKeyOf(wallIdx, { styleName, colorName });
          wallRenderCacheRef.current[cacheKey] = url;
          setWallRenderCache(prev => (prev[cacheKey] === url ? prev : { ...prev, [cacheKey]: url }));
        }
      }
    } catch (err) {
      if (mySeq === dialPreviewSeq.current) diagReport("album", "preview", err);
    }
  };

  // 预览画布实时更新：样式 / 配色 / 壁纸（切换与增删）/ 容器任一变化都重新渲染
  useEffect(() => {
    if (currentStep !== "dial_edit") return;
    void renderDialPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, selectedStyle, selectedColorName, currentWallpaperIndex, containers, wallpapers]);

  // 成品表盘壁纸墙后台逐张渲染真实 .bin 预览并缓存（切换样式/退出时自动取消上一轮）
  useEffect(() => {
    if (currentStep !== "dial_edit") {
      setWallManaging(false);
      return;
    }
    const session = binSession.current;
    const opt = dialOptions.current;
    if (!invoke || !editingDial?.isPhotoDial || dialSessionState !== "ready" || !session?.model?.photoAlbum || !opt) {
      return;
    }
    let cancelled = false;
    const m = session.model;
    const ci = opt.colorNames.indexOf(selectedColorName);
    const colorGroup = (m.colorGroups || []).length > 1 && ci >= 0 ? opt.colorIds[ci] : null;
    const themeIdx = themeIndexOf(selectedStyle);
    const slotChoices = slotChoicesFor(containers);
    const targets: number[] = [];
    if (dialDefaultPhoto) targets.push(-1);
    for (let i = 0; i < wallpapers.length; i += 1) targets.push(i);

    (async () => {
      for (const idx of targets) {
        if (cancelled) return;
        const key = wallCacheKeyOf(idx);
        if (wallRenderCacheRef.current[key]) continue;
        const meta = idx >= 0 ? wallpaperMeta.current[idx] || null : null;
        try {
          const png = (await invoke("watchface_render_preview", {
            ...binSourceArgs(session),
            themeIndex: themeIdx,
            photoB64: meta?.b64 || null,
            deviceModel: connected.current.model || null,
            slotChoices,
            photoTransform: meta?.crop || null,
            colorGroup
          })) as string | null;
          if (cancelled) return;
          if (typeof png === "string" && png) {
            const url = b64ToDataUrl(png, "image/png");
            wallRenderCacheRef.current[key] = url;
            setWallRenderCache(prev => (prev[key] === url ? prev : { ...prev, [key]: url }));
          }
        } catch (err) {
          if (!cancelled) diagReport("album", "thumbnail", err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, editingDial?.id, dialSessionState, selectedStyle, selectedColorName, containers, wallpapers, dialDefaultPhoto]);

  // 照片表盘：进编辑页 / 换表盘 / 离开时，把下方参数总折叠收起
  useEffect(() => {
    setEditParamsExpanded(false);
  }, [currentStep, editingDial?.id]);

  // 照片表盘：实时量壁纸网格真实宽度，列宽直接决定预览图大小
  useEffect(() => {
    if (currentStep !== "dial_edit" || !editingDial?.isPhotoDial || editingVideoProject) return;
    const el = wallGridRef.current;
    if (!el) return;
    const measure = () => setWallGridWidth(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [currentStep, editingDial?.id, editingDial?.isPhotoDial, editingVideoProject, dialSessionState]);

  /** 默认照片对应的「样式:配色」标识：换样式/配色后拿来判断手上的图是不是最新的 */
  const dialDefaultPhotoKey = () => {
    const m = binSession.current?.model;
    if (!m) return "";
    const pos = (dialOptions.current?.colorNames || []).indexOf(selectedColorName);
    const cg = pos >= 0 ? dialOptions.current!.colorIds[pos] : null;
    const useCg = (m.colorGroups || []).length > 1 ? cg : null;
    return `${themeIndexOf(selectedStyle)}:${useCg ?? -1}`;
  };

  // 默认照片：进编辑页 / 换样式 / 换配色时，从留档 .bin 的背景图取当前这一版。
  // 不另存一份：留档 .bin 就是安装时留下的原件，用户换过壁纸之后原图还在里面。
  useEffect(() => {
    if (currentStep !== "dial_edit") return;
    const session = binSession.current;
    const m = session?.model;
    if (
      !invoke ||
      !session ||
      (!session.dataB64 && !session.videoProjectId && !(session.archiveAddr && session.archiveFaceId)) ||
      !m?.photoAlbum
    ) {
      setDialDefaultPhoto(null);
      setDialDefaultLoading(false);
      return;
    }
    const themeIndex = themeIndexOf(selectedStyle);
    const pos = (dialOptions.current?.colorNames || []).indexOf(selectedColorName);
    const cg = pos >= 0 ? dialOptions.current!.colorIds[pos] : null;
    const useCg = (m.colorGroups || []).length > 1 ? cg : null;
    const key = `${themeIndex}:${useCg ?? -1}`;
    const mySeq = ++dialDefaultSeq.current;
    setDialDefaultLoading(true);
    void (async () => {
      try {
        const png = (await invoke("watchface_default_wallpaper", {
          ...binSourceArgs(session),
          themeIndex,
          deviceModel: connected.current.model || null,
          colorGroup: useCg
        })) as string | null;
        if (mySeq !== dialDefaultSeq.current) return;
        setDialDefaultPhoto(png ? { b64: png, key } : null);
      } catch {
        // 取不到就不显示「默认」：不影响页面的其它操作
        if (mySeq === dialDefaultSeq.current) setDialDefaultPhoto(null);
      } finally {
        if (mySeq === dialDefaultSeq.current) setDialDefaultLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, dialSessionState, selectedStyle, selectedColorName]);

  /** 编辑页入口：留档 .bin → 图层模型 → 选项数组 / 相册 / 预览图
   *  （**真机上不许拿设计稿的演示数据充数**：没连设备/拿不到留档时留成 failed，界面会明确提示） */
  const loadDialSession = async (dial: InstalledDial, videoProject?: VideoDialProject, trialAlbum?: string[]) => {
    const addr = connected.current.addr;
    if (!invoke) return; // 浏览器预览：保持演示数据（设计稿那套）
    if (!addr || !isActiveConnection(addr)) {
      // 断连态由编辑页失败卡片说明，不再弹重复的 Toast
      setDialSessionState("failed");
      return;
    }
    setDialSessionState("loading");
    const mySeq = ++dialSessionSeq.current;
    const view = deviceViewRevision.current;
    const stale = () => mySeq !== dialSessionSeq.current || deviceViewRevision.current !== view;
    const deviceModel = connected.current.model;
    try {
      // 直接在 Rust 侧通过句柄读取本地视频成品 / 留档 .bin（不在 WebView 内存搬运大体积 Base64）
      const sourceSession: NonNullable<typeof binSession.current> = videoProject
        ? { faceId: dial.id, videoProjectId: videoProject.id, model: null }
        : { faceId: dial.id, archiveAddr: addr, archiveFaceId: dial.id, model: null };
      if (!videoProject) {
        const a = (await invoke("watchface_archive_get", { addr, faceId: dial.id })) as ArchiveData | null;
        if (!a?.size) throw new Error("本地文件为空");
      }
      if (stale()) return; // 期间又点了别的表盘 → 这次结果作废
      const model = (await invoke("watchface_layer_model", {
        ...binSourceArgs(sourceSession),
        deviceModel: deviceModel || null
      })) as LayerModelDoc | null;
      if (stale()) return;
      binSession.current = { ...sourceSession, model };
      // 壁纸方案：照片表盘一律进生成器（有方案套模板，没方案用本地通用方案）
      setGenPlan(null);
      setGenPlanError(null);
      if (model?.photoAlbum) {
        void loadGenPlan(model.watchfaceId, model.width, model.height, model.screen, stale);
      }

      const dev = wfItems.current.find(x => x.id === dial.id);
      // 1) 表盘样式：只列亮屏样式（kind === 'normal'）；设备当前样式优先选中，避免一应用就换样式
      const normals = ((model?.themes) || []).filter(t => t.kind === "normal");
      const styleNames = normals.map((t, i) => t.name || `样式 ${i + 1}`);
      // 亮屏样式重名时也给后缀：身份走 styleIds 的下标，显示才用这个标签
      const styleLabels = dedupeNames(styleNames);
      const devStyle = (dev?.style || "").trim();
      const devStylePos = devStyle ? styleNames.indexOf(devStyle) : -1;
      const layout = trialAlbum && trialLayoutRef.current?.watchfaceId === model?.watchfaceId ? trialLayoutRef.current : null;
      const trialPos = layout ? normals.findIndex(t => t.index === layout.theme) : -1;
      const startStyle = styleLabels[trialPos >= 0 ? trialPos : devStylePos >= 0 ? devStylePos : 0];
      // 2) 主题配色：数量用真实值，文案统一「配色 N」（与设计稿一致）
      const groups = model?.colorGroups || [];
      const colorNames = groups.map((_, i) => `配色 ${i + 1}`);
      const devColorIdx = Number.isFinite(dev?.styleColorIndex) ? (dev?.styleColorIndex as number) : null;
      const startColorPos = devColorIdx != null ? groups.findIndex(g => g.index === devColorIdx) : -1;
      // 3) 可编辑容器：**有几个槽位就往下排几张卡片**（不写死、不限两个），选项 = 候选动作名
      const slots = (model?.slots || []).filter(s => (s.actions || []).length > 1);
      const actionName = (aid: number) => model?.actions.find(x => x.index === aid)?.name || `候选 #${aid}`;
      dialOptions.current = {
        styleIds: normals.map(t => t.index),
        styleLabels,
        styleRawNames: styleNames,
        colorNames,
        colorIds: groups.map(g => g.index),
        slots: slots.map(s => ({
          slot: s.index,
          // 显示用名字（同槽位重名时加「(2)」后缀）；下发一律用 ids，不拿名字反查
          names: dedupeNames(s.actions.map(actionName)),
          ids: s.actions,
          defaultId: s.actions[0]
        })),
        startStyleColorIndex: devColorIdx
      };

      if (styleLabels.length) {
        setStyleOptions(styleLabels);
        setSelectedStyle(startStyle || styleLabels[0]);
      }
      if (colorNames.length) {
        setColorOptions(
          colorNames.map((name, i) => ({
            name,
            // .bin 里没有配色色值：氛围渐变的色样沿用设计稿色板
            hex: LARGE_COLORS[i % LARGE_COLORS.length].hex
          }))
        );
        setSelectedColorName(colorNames[startColorPos >= 0 ? startColorPos : 0]);
      }
      // 每个槽位一张卡片；初始选中沿用原口径（第 N 张卡取第 N 个候选，不够就取最后一个）
      if (slots.length) {
        setContainers(
          slots.map((s, order) => {
            const names = dedupeNames(s.actions.map(actionName));
            const selected = layout ? s.actions.indexOf(layout.choices[s.index]) : -1;
            const startPos = selected >= 0 ? selected : Math.min(order, names.length - 1);
            return {
              slot: s.index,
              label: slotLabelFor(order),
              options: names,
              ids: s.actions,
              selectedId: s.actions[startPos] ?? null,
              selected: names[startPos],
              touched: selected >= 0
            };
          })
        );
      }

      // 照片表盘以模型为准（回写列表角标与编辑页状态）
      const isPhoto = !!model?.photoAlbum;
      photoDialCache.current[deviceDialKey(addr, dial.id)] = isPhoto;
      // 画布/裁剪按设备屏幕参数化（连接设备优先，型号未知则退回表盘自身画布）
      setDialScreens({ dial: model?.screen ?? null, device: model?.deviceScreen ?? null });
      const snapshot = updateDeviceSnapshot(addr, prev => ({
        dials: prev.dials.map(d => d.id === dial.id ? { ...d, isPhotoDial: isPhoto } : d)
      }));
      if (snapshot.dials.length) publishDialSnapshot(snapshot);
      setEditingDial(prev => (prev && prev.id === dial.id ? { ...prev, isPhotoDial: isPhoto } : prev));

      if (isPhoto) {
        await loadDialAlbum(addr, dial.id, () => !stale());
        if (!stale() && trialAlbum?.length && model?.photoAlbum) {
          const additions = trialAlbum.filter(url => !wallpaperMeta.current.some(p => p.b64 === dataUrlToB64(url)));
          wallpaperMeta.current.unshift(...additions.map((url, i) => ({
            b64: dataUrlToB64(url)!, crop: null, generated: true, name: "生成壁纸 " + (i + 1)
          })));
          setWallpapers(prev => [...additions, ...prev]);
          if (additions.length) setDialEditDirty(true);
        }
        // 自己的相册是空的：默认照片就是唯一能用的壁纸，直接选中它（应用 = 恢复默认）
        if (!wallpaperMeta.current.length && !stale()) setCurrentWallpaperIndex(-1);
      }
      await renderDialPreview({ styleName: startStyle, colorName: colorNames[startColorPos >= 0 ? startColorPos : 0], wallIdx: 0 });
      if (stale()) return;
      setDialSessionState("ready");
    } catch (err) {
      if (stale()) return; // 旧请求的失败不打扰新页面
      setDialSessionState("failed");
      setDialLoadIssue(archiveIssue(err));
      diagReport("edit_load", "archive", String(err));
    }
  };

  /**
   * 断连时误入编辑页：连上设备后自动重载一次。
   * 只依赖连接状态，真正的「读不到本地文件」失败不会反复重试。
   */
  useEffect(() => {
    if (currentStep !== "dial_edit" || !editingDial || !invoke) return;
    if (!isDeviceConnected || !connected.current.addr) return;
    if (dialSessionState !== "failed") return;
    void loadDialSession(editingDial, videoDialProjects[editingDial.id]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, isDeviceConnected, editingDial?.id]);

  // ---------------------- 页面栈：浏览器历史镜像 + 返回键 ----------------------

  // 启动时把恢复出来的页面栈镜像进浏览器历史：栈底写在当前条目上、栈底以上逐条压入，
  // 这样安卓 WebView 的 canGoBack()/goBack() 与页面栈严格一一对应（返回键才能逐级返回）。
  useEffect(() => {
    if (bootNavDone.current) return;
    bootNavDone.current = true;
    navigation.reset(navStack.current);
  }, []);

  // 返回键（安卓系统返回 / 侧滑 / 浏览器后退）：栈深 > 1 就退一格；
  // 已在根页面时不拦，这次返回继续交给系统 → 只有根页面才允许退出 App。
  /** 安装进行中（浮层处于 installing）：返回键与界面都锁住，装完/出错才放开 */
  const installLockRef = useRef(false);
  /** 制作壁纸页有东西没保存时：系统返回/侧滑先弹「是否保存」，别直接退走（返回 true = 已拦下） */
  const genBackGuardRef = useRef<(() => boolean) | null>(null);
  /** 表盘编辑页有未应用到手表的改动时：返回/侧滑先弹确认，防止壁纸和设置直接丢失 */
  const dialBackGuardRef = useRef<(() => boolean) | null>(null);
  /** 视频表盘页的内部层级（模板/编辑/进度/详情）：返回 true = 已在页内退了一级 */
  const videoBackGuardRef = useRef<(() => boolean) | null>(null);
  /** 景深表盘页的内部层级（选择模板/编辑）：返回 true = 已在页内退了一级 */
  const depthBackGuardRef = useRef<(() => boolean) | null>(null);
  /** 插件运行页的返回手势拦截器（API 5 插件内返回或退出确认） */
  const pluginDetailBackGuardRef = useRef<(() => boolean) | null>(null);
  const pluginRunBackGuardRef = useRef<(() => boolean) | null>(null);
  /** 弹窗/菜单的硬件返回拦截器：当前打开了顶部浮层时按返回键仅收起浮层 */
  const closeTopModalRef = useRef<(() => boolean) | null>(null);
  const modalSentinelRef = useRef(false);
  const modalClosedByPopRef = useRef(false);

  const [resourceHistory, setResourceHistory] = useState<HistoryRequest | null>(null);
  const openResourceHistory = (collection: "market" | "products", productId: string, name: string, channel: "release" | "trial" = "release") => {
    setResourceHistory({ name, query: {
      collection, productId, channel, firmwareVersion: resourceFirmware,
      ...(collection === "products" ? paidFilters : historyDeviceFilters(marketScreen)),
    } });
  };
  const sheetVisible = React.useSyncExternalStore(subscribeLayers, hasSheetLayer);
  const [modalRevision, refreshModalHistory] = React.useReducer(n => n + 1, 0);
  const photoBackGuardRef = useRef<(() => boolean) | null>(null);
  const requiredFlow = useRequiredPlugin(() => getPluginSyncState().killSwitch.rules, isActiveConnection);
  const [bundleTask, setBundleTask] = useState<InstallQueueTask | null>(null);
  const activeBundleTask = useRef<symbol | null>(null);
  const watchBundleQueue = (addr: string) => watchInstallQueue(addr, activeBundleTask, setBundleTask);
  const currentBundleTask = bundleTask?.addr === infoAddr ? bundleTask : null;
  const pluginSheet = usePluginInstallSheet(
    installSheetPhase, requiredFlow, section => {
      if (section) selectDeviceSection(selectedDevice.id, section);
      resetStackTo("main/manage");
    }, () => closeInstallSheet(), INSTALL_STALL_MS, currentBundleTask?.id, currentBundleTask?.status,
  );
  const pluginInstalling = pluginSheet?.phase === "installing";
  const updatePromptDeferred = deferUpdatePrompt(agreementNotice, installSheetPhase, pluginSheet?.phase);
  const { bundled: bundlePrompt, manualFallback, redeem } = React.useSyncExternalStore(
    phase4InstallOverlayStore.subscribe, phase4InstallOverlayStore.getSnapshot,
  );
  const bundleModalOpen = !!bundlePrompt && !bundlePrompt.executing;
  // 联装进行到选款、设备确认或结果页时，返回应交给上层弹窗，传输期间仍锁定。
  const bundleWaitingForInput = bundleModalOpen || !!(bundlePrompt?.executing &&
    (installPicker?.onBundlePick || nativeInstallAsk || requiredFlow.prompt));
  const permissionPrompt = React.useSyncExternalStore(
    permissionRequestQueue.subscribe, permissionRequestQueue.getSnapshot,
  ).current;
  const pluginDialog = React.useSyncExternalStore(dialogRequestQueue.subscribe, dialogRequestQueue.getSnapshot).current;
  const extensionPrompt = React.useSyncExternalStore(installExtensionQueue.subscribe, installExtensionQueue.getSnapshot).current;
  const otherModalOpen = !!(
    permissionPrompt ||
    bundleModalOpen ||
    (pluginSheet && !pluginInstalling) ||
    resourceHistory ||
    pluginDialog || extensionPrompt || manualFallback || redeem || flapRescueOpen || videoNoticeOpen || photoInstallAsk ||
    (!bundlePrompt && (installSheetPhase === "done" || installSheetPhase === "error")) ||
    smartDiag?.open ||
    deviceMenu ||
    uninstallConfirmDial ||
    uninstallConfirmApp ||
    activeActionSheetDial ||
    actionMenu ||
    paidAccountConfirm ||
    deviceRemoveConfirm ||
    showLogoutConfirm ||
    showConnectHelpPrompt ||
    (appUpdatePrompt && !appUpdate?.mandatory && !updatePromptDeferred) ||
    marketOwnedAsk ||
    requiredFlow.prompt ||
    nativeInstallAsk ||
    nativeUninstallRebootTip ||
    installPicker ||
    (trialPicker && !appUpdate?.mandatory) ||
    marketTagMenu
  );
  // 页面被其他浮层遮挡时，引导既不抢焦点，也不计入「已看过」。
  const spotlightReady = currentStep === "main" && activeTab === "home" &&
    !otherModalOpen && (!sheetVisible || spotlightOpen) && !isDeviceDrawerOpen && !miLogSheetOpen && !orderClaimOpen && !secondaryGuard &&
    installSheetPhase === "idle" && !flapRescueOpen && !uninstallConfirmApp &&
    !agreementNotice && !appUpdatePrompt;
  const showSpotlight = spotlightOpen && spotlightReady;
  useEffect(() => {
    if (!spotlightReady || spotlightSeen || spotlightOpen ||
        (isDeviceConnected && paidBound && dials.length > 0)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setSpotlightOpen(true);
      return;
    }
    const timer = window.setTimeout(() => setSpotlightOpen(true), 450);
    return () => window.clearTimeout(timer);
  }, [spotlightReady, spotlightSeen, spotlightOpen, isDeviceConnected, paidBound, dials.length]);

  const { request: highRisk, respond: respondHighRisk } = useHighRiskConfirmation();
  const hasModalOverlay = !!failedLink || !!highRisk || otherModalOpen || showSpotlight ||
    miLogSheetOpen || orderClaimOpen || !!secondaryGuard;
  closeTopModalRef.current = () => {
    if (failedLink) { modalClosedByPopRef.current = true; setFailedLink(null); return true; }
    if (highRisk) { modalClosedByPopRef.current = true; respondHighRisk(false); return true; }
    if (permissionPrompt) {
      modalClosedByPopRef.current = true;
      permissionRequestQueue.resolveCurrent(permissionPrompt.id, {
        granted: false, remember: false, reason: "user_denied",
      });
      return true;
    }
    if (bundleModalOpen && phase4InstallOverlayStore.dismissVisibleBundle()) {
      modalClosedByPopRef.current = true;
      return true;
    }
    if (pluginSheet && !pluginInstalling) {
      modalClosedByPopRef.current = true;
      pluginSheet.onClose();
      return true;
    }
    if (secondaryGuard) {
      modalClosedByPopRef.current = true;
      setSecondaryGuard(null);
      return true;
    }
    if (miLogSheetOpen || orderClaimOpen) {
      modalClosedByPopRef.current = true;
      if (miLogSheetOpen) setMiLogSheetOpen(false);
      else setOrderClaimOpen(false);
      return true;
    }
    if (smartDiag?.open) {
      modalClosedByPopRef.current = true;
      closeSmartDiag();
      return true;
    }
    if (showSpotlight) {
      modalClosedByPopRef.current = true;
      closeSpotlight();
      return true;
    }
    if (deviceMenu) {
      modalClosedByPopRef.current = true;
      setDeviceMenu(null);
      return true;
    }
    if (uninstallConfirmApp) {
      modalClosedByPopRef.current = true;
      showUninstallApp(null);
      return true;
    }
    if (uninstallConfirmDial) {
      modalClosedByPopRef.current = true;
      setUninstallConfirmDial(null);
      return true;
    }
    if (activeActionSheetDial) {
      modalClosedByPopRef.current = true;
      setActiveActionSheetDial(null);
      return true;
    }
    if (actionMenu) {
      modalClosedByPopRef.current = true;
      setActionMenu(null);
      return true;
    }
    if (paidAccountConfirm) {
      modalClosedByPopRef.current = true;
      setPaidAccountConfirm(null);
      return true;
    }
    if (resourceHistory) {
      modalClosedByPopRef.current = true;
      setResourceHistory(null);
      return true;
    }
    if (marketOwnedAsk) {
      modalClosedByPopRef.current = true;
      setMarketOwnedAsk(false);
      return true;
    }
    if (requiredFlow.prompt) {
      modalClosedByPopRef.current = true;
      requiredFlow.close();
      return true;
    }
    if (nativeInstallAsk) {
      modalClosedByPopRef.current = true;
      nativeInstallAsk.onCancel?.();
      setNativeInstallAsk(null);
      return true;
    }
    if (nativeUninstallRebootTip) {
      modalClosedByPopRef.current = true;
      setNativeUninstallRebootTip(null);
      return true;
    }
    if (photoInstallAsk) {
      modalClosedByPopRef.current = true;
      setPhotoInstallAsk(null);
      return true;
    }
    if (installPicker) {
      modalClosedByPopRef.current = true;
      cancelInstallPicker();
      return true;
    }
    if (trialPicker && !appUpdate?.mandatory) {
      modalClosedByPopRef.current = true;
      setTrialPicker(null);
      return true;
    }
    if (deviceRemoveConfirm) {
      modalClosedByPopRef.current = true;
      setDeviceRemoveConfirm(null);
      return true;
    }
    if (showLogoutConfirm) {
      modalClosedByPopRef.current = true;
      setShowLogoutConfirm(false);
      return true;
    }
    if (showConnectHelpPrompt) {
      modalClosedByPopRef.current = true;
      setShowConnectHelpPrompt(false);
      return true;
    }
    if (appUpdatePrompt && !appUpdate?.mandatory && !updatePromptDeferred) {
      modalClosedByPopRef.current = true;
      setAppUpdatePrompt(false);
      return true;
    }
    if (marketTagMenu) {
      modalClosedByPopRef.current = true;
      closeMarketFilters();
      return true;
    }
    return false;
  };
  // 即使上层换成下层时布尔值未变，也要在本次提交中重新保护仍可见的浮层。
  useLayoutEffect(() => {
    // 子层在本轮提交才注销，渲染时的 sheetVisible 可能仍是上一帧，按提交后的结果判断。
    const protect = hasModalOverlay || (currentStep === "main" && !agreementNotice && hasSheetLayer());
    if (protect && !modalSentinelRef.current) {
      modalSentinelRef.current = true;
      modalClosedByPopRef.current = false;
      navigation.push(currentRoute(), "modal");
    } else if (!protect && modalSentinelRef.current) {
      modalSentinelRef.current = false;
      if (modalClosedByPopRef.current) {
        modalClosedByPopRef.current = false;
      } else {
        navigation.back();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasModalOverlay, modalRevision, sheetVisible, currentStep, agreementNotice]);
  useLayoutEffect(() => {
    // 安装浮层处于「安装中」才锁返回、锁屏幕：装完/出错/收起后立刻放开
    const locked = !bundleWaitingForInput && (installSheetPhase === "installing" || pluginInstalling);
    installLockRef.current = locked;
    // 原生侧同时锁：系统返回与侧滑手势在 Android 里不走 popstate，必须让原生吞掉
    setInstallBackLock(locked);
    // 同时保持屏幕常亮：用户放着不动等安装时屏幕会按系统超时熄掉，
    // 息屏后 App 进入 cached 状态、进程可能被冻结，传输停在半路（同一生命周期，一起开一起关）
    setKeepScreenOn(locked);
  }, [installSheetPhase, pluginInstalling, bundleWaitingForInput]);
  /** 安装中每次拦下返回都弹一条「安装中，请勿退出」：
   *  原生吞掉返回时会回调这个全局函数（插件/MainActivity 侧 evaluateJavascript），
   *  用户每划一下就看见一条，才知道为什么退不出去。 */
  useEffect(() => {
    const w = window as unknown as { __pfBackBlocked?: () => void };
    w.__pfBackBlocked = () => {
      if (installLockRef.current) showToast("安装中，请勿退出", "error");
    };
    return () => {
      delete w.__pfBackBlocked;
    };
    // showToast 只 setState + 定时器，闭包不依赖任何会变的状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [storageRevision, invalidateStorage] = useState(0);
  const deviceStorage = useDeviceStorage(isDeviceConnected ? connected.current.addr : null,
    (currentStep === "device_detail" || (currentStep === "main" && activeTab === "manage")) && installSheetPhase === "idle",
    deviceBusy, storageRevision);
  const deviceCounts = {
    dials: isDeviceConnected && (liveDialsAddr && liveDialsAddr === connected.current.addr || !invoke) ? dials.length : null,
    apps: isDeviceConnected && (quickAppsAddr.current && quickAppsAddr.current === connected.current.addr || !invoke) ? quickApps.length : null,
  };
  const refreshDeviceDetails = async () => {
    const addr = connected.current.addr;
    if (!addr || !invoke || !isActiveConnection(addr)) return showToast("请先连接设备再刷新", "info");
    if (deviceBusy.current || (await invoke("device_link_state").catch(() => null))?.busy) return showToast("设备正忙，请稍后再刷新", "info");
    if (!isActiveConnection(addr)) return;
    await probeDeviceStatus(true);
    if (!isActiveConnection(addr) || deviceBusy.current) return;
    invalidateStorage(n => n + 1);
    const [dials, apps] = await Promise.all([refreshDials(addr, false, true), refreshQuickApps(addr)]);
    if (isActiveConnection(addr) && (dials === false || !apps)) {
      showToast("部分设备信息未能刷新，请确认连接后再试", "error");
    }
  };
  const sectionTarget = useRef<"apps" | "dials" | null>(null);
  const goToDeviceSection = (key: "apps" | "dials") => {
    selectDeviceSection(selectedDevice.id, key === "apps" ? "app" : "watchface");
    sectionTarget.current = key;
    const stack = navStack.current;
    if (stack[stack.length - 2] === "main/manage") goBackOr("main/manage");
    else resetStackTo("main/manage");
  };
  useEffect(() => {
    if (!sectionTarget.current || currentStep !== "main" || activeTab !== "manage") return;
    const target = sectionTarget.current;
    const timer = requestAnimationFrame(() => {
      const root = tabManageScroll.ref.current;
      const element = root?.querySelector<HTMLElement>(target === "apps" ? "[data-device-apps]" : "[data-device-dials]");
      if (root) root.scrollTop = element ? root.scrollTop + element.getBoundingClientRect().top - root.getBoundingClientRect().top - 82 : 0;
      sectionTarget.current = null;
    });
    return () => cancelAnimationFrame(timer);
  }, [currentStep, activeTab]);

  const hasPaidQuickApps = paidProducts.some(p => isPaidQuickApp(p));
  // 每次连接后静默核实一次，和当前页面共用同一笔读取。安装占用连接时等它结束。
  const readConnectedQuickApps = () => {
    if (!infoAddr || !invoke || quickAppsAddr.current === infoAddr) return;
    const connection = connectToken.current;
    let timer: number | undefined;
    const read = () => {
      if (connection !== connectToken.current || !isActiveConnection(infoAddr) || quickAppsAddr.current === infoAddr) return;
      if (deviceBusy.current) timer = window.setTimeout(read, 500);
      else void refreshQuickApps(infoAddr);
    };
    read();
    return () => window.clearTimeout(timer);
  };
  useEffect(readConnectedQuickApps, [infoAddr]);
  /** 管理页每次进入都重拉设备表盘列表（用户可能在手环上删了/换了表盘，旧清单是错的） */
  useEffect(() => {
    const addr = connected.current.addr;
    if (!addr || !isDeviceConnected || deviceBusy.current) return;
    if (currentStep === "device_detail") {
      // 可在详情页直接连接或切换设备，此时不一定经过管理首页。
      if (liveDialsAddr !== addr) void refreshDials(addr);
      if (quickAppsAddr.current !== addr) void refreshQuickApps(addr);
    } else if (currentStep === "main" && activeTab === "manage") {
      // 同一连接回访时保留已确认的清单。换表、断连、安装后仍须重新确认。
      void refreshDials(addr, false, true);
      void refreshQuickApps(addr);
    } else if (currentStep === "paid_dials" && hasPaidQuickApps) {
      void refreshQuickApps(addr);
    }
  }, [currentStep, activeTab, isDeviceConnected, selectedDevice.id, connected.current.addr, hasPaidQuickApps]);
  useEffect(() => {
    if (!isDeviceConnected) {
      quickAppsAddr.current = null;
      quickAppsPending.current.clear();
      setDialsLoading(false);
      setActiveActionSheetDial(null);
      setLiveDialsAddr(null);
      setConfirmedDialsAddr(null);
      setDialReadFailed(false);
      setAppReadFailed(false);
      setQuickAppsLoading(false);
      setUninstallConfirmDial(null);
      showUninstallApp(null);
    }
  }, [isDeviceConnected]);
  /** 管理页拉一次本地视频作品，给已装表盘标类型（不联网，只读本机密文索引） */
  useEffect(() => {
    if (currentStep !== "main" || activeTab !== "manage" || !invoke) return;
    let alive = true;
    void (async () => {
      try {
        // 叠层映射独立拉取，不阻塞下面的作品列表
        void (async () => {
          try {
            const tpl = (await invoke("video_templates")) as { items?: any[] };
            const overlay: Record<string, string> = {};
            for (const t of tpl?.items || []) {
              for (const s of t?.styles || []) {
                if (!s?.id || !s?.overlay_url) continue;
                const raw = String(s.overlay_url);
                overlay[String(s.id)] = /^https?:/i.test(raw)
                  ? raw
                  : `https://api.hobjl-shop.top${raw}`;
              }
            }
            if (alive) setVideoOverlayByStyle(overlay);
          } catch {
            /* 离线/未登录：不叠加时间图层 */
          }
        })();

        const v = (await invoke("video_project_list")) as { items?: any[] };
        const map: Record<string, VideoDialProject> = {};
        const items = Array.isArray(v?.items) ? [...v.items] : [];
        // 同一个成品 ID 可能被多个作品占用：按时间升序写入，最新的作品覆盖旧作品
        items.sort(
          (a, b) =>
            Number(a?.updated_at || a?.created_at || 0) -
            Number(b?.updated_at || b?.created_at || 0)
        );
        for (const p of items) {
          const ids = Array.from(
            new Set(
              [
                ...(Array.isArray(p?.watchface_ids) ? p.watchface_ids : []),
                ...(p?.watchface_id ? [p.watchface_id] : [])
              ]
                .filter(Boolean)
                .map(String)
            )
          );
          for (const wid of ids) {
            map[wid] = {
              id: String(p.id),
              title: p.title,
              style_id: p?.style_id ? String(p.style_id) : undefined,
              style_name: p.style_name,
              canvas_w: p.canvas_w,
              canvas_h: p.canvas_h,
              preview_b64: p.preview_b64,
              preview_composited: p.preview_composited === true,
              preview_url: p.preview_url,
            };
          }
        }
        if (alive) setVideoDialProjects(map);
      } catch {
        /* 本地没有作品目录：保持空表 */
      }
      try {
        const dv = (await invoke("depth_projects_list")) as { items?: any[] };
        const dmap: Record<string, DepthDialProject> = {};
        const ditems = Array.isArray(dv?.items) ? [...dv.items] : [];
        ditems.sort(
          (a, b) =>
            Number(a?.updated_at || a?.created_at || 0) -
            Number(b?.updated_at || b?.created_at || 0)
        );
        for (const p of ditems) {
          if (!p?.watchface_id || !p?.id) continue;
          dmap[String(p.watchface_id)] = {
            id: String(p.id),
            title: p.title,
            style_id: p?.style_id ? String(p.style_id) : undefined,
            style_name: p.style_name,
            canvas_w: p.canvas_w,
            canvas_h: p.canvas_h,
            preview_b64: p.preview_b64,
          };
        }
        if (alive) setDepthDialProjects(dmap);
      } catch {
        /* 本地没有景深作品目录：保持空表 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentStep, activeTab, dials.length]);

  /** 同步已购资源里的景深 / 视频模板关联到本地缓存，编辑页离线也能识别 */
  useEffect(() => {
    if (!paidProducts.length) return;
    setDialFeatureMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const p of paidProducts) {
        const supportsDepth = !!p.supports_depth;
        const videoTemplateId = p.video_template_id ? String(p.video_template_id) : undefined;
        if (!supportsDepth && !videoTemplateId) continue;
        for (const v of p.variants || []) {
          for (const pkg of v.packages || []) {
            const wid = pkg?.watchface_id ? String(pkg.watchface_id).trim() : "";
            if (!wid) continue;
            const cur = next[wid];
            if (
              cur?.supportsDepth === (supportsDepth || undefined) &&
              cur?.videoTemplateId === videoTemplateId
            ) {
              continue;
            }
            next[wid] = {
              ...(supportsDepth ? { supportsDepth: true } : {}),
              ...(videoTemplateId ? { videoTemplateId } : {}),
            };
            changed = true;
          }
        }
      }
      if (!changed) return prev;
      try {
        localStorage.setItem(DIAL_FEATURE_MAP_KEY, JSON.stringify(next));
      } catch {
        /* 存储已满时忽略 */
      }
      return next;
    });
  }, [paidProducts]);
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      // 先认领应用已处理过的返回，再分发真实系统返回，避免误触安装锁或下层页面。
      if (navigation.consume(event.state)) return;
      if (noticeBackLockRef.current) {
        navigation.push(currentRoute(), modalSentinelRef.current ? "modal" : undefined);
        return;
      }
      // 原生锁通常已拦截手势，浏览器仍发送返回时也不能丢掉当前历史。
      if (installLockRef.current) {
        navigation.push(currentRoute(), modalSentinelRef.current ? "modal" : undefined);
        showToast("安装中，请勿退出", "error");
        return;
      }
      const route = currentRoute();
      // 插件详情已有独立的面板守卫。抽屉占用独立历史，页内浮层则复用所在页。
      const layer = topSheetLayer();
      if (layer !== "drawer" && (layer || modalSentinelRef.current)) {
        const hadSentinel = modalSentinelRef.current;
        modalSentinelRef.current = false;
        if (!hadSentinel) navigation.push(route);
        flushSync(() => {
          if (!hadSentinel && route === "plugin/detail" && pluginDetailBackGuardRef.current?.()) return;
          if (layer) layer();
          else closeTopModalRef.current?.();
          // 异步清理、锁定的确认框、连续同类型弹窗都可能不触发父组件更新。
          if (hadSentinel) refreshModalHistory();
        });
        return;
      }
      if (topIsOverlay.current) {
        topIsOverlay.current = false;
        flushSync(() => setIsDeviceDrawerOpen(false));
        return;
      }
      // 半屏工作台和编辑确认只消费手势，保留编辑页自身的返回记录。
      if ((route === "generator" && genBackGuardRef.current?.()) ||
          (route === "dial-edit" && dialBackGuardRef.current?.()) ||
          (route === "photo-trial" && photoBackGuardRef.current?.())) {
        navigation.push(route);
        return;
      }
      // 视频表盘页内的层级：它自己已经退了一屏；
      // 这条历史本来就是页内压进去的，不要再补一条（补历史会让安卓 canGoBack 误判）。
      if (currentRoute() === "video" && videoBackGuardRef.current?.()) return;
      // 景深表盘页内的层级：同上，自己已经退了一屏
      if (currentRoute() === "depth-watchface" && depthBackGuardRef.current?.()) return;
      // 插件内部先关闭面板或处理返回手势，保留当前页面。
      const pluginRoute = currentRoute();
      if ((pluginRoute === "plugin/run" && pluginRunBackGuardRef.current?.()) ||
          (pluginRoute === "plugin/detail" && pluginDetailBackGuardRef.current?.())) {
        navigation.push(pluginRoute);
        return;
      }
      if (navStack.current.length > 1) {
        navStack.current = navStack.current.slice(0, -1);
        applyRoute(currentRoute(), "back");
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /**
   * 启动复位（本轮修复「连接卡死」的关键一条）：**所有瞬时状态一律清零，绝不跨会话继承**。
   * 这些字段本来就不在持久化白名单里（见 PersistedUi），这里再显式复位一遍——哪怕以后有人
   * 往持久化里加了字段、或 WebView 复用了上一次的 JS 内存，界面也不会卡在「正在连接 / 转圈 /
   * 弹层开着」这种状态里（那种状态下点击会被误判成「没反应」）。
   */
  useEffect(() => {
    // 连接相关：令牌、结算标志、超时定时器、忙标志、心跳计数
    connectToken.current += 1;
    connectSettled.current = true;
    clearConnectTimer();
    deviceBusy.current = false;
    heartbeatFailures.current = 0;
    heartbeatInFlight.current = false;
    // 界面态：连接中/已连接、加载中、行内错误、各种浮层
    setConnectingId(null);
    setConnectedId(null);
    setIsDeviceConnected(false);
    setIsDeviceSwitchingAnim(false);
    setConnectFailure(null);
    setIsDeviceDrawerOpen(false);
    setFlapRescueOpen(false);
    setFlapRescueAddr(null);
    setActiveActionSheetDial(null);
    setActionMenu(null);
    setUninstallConfirmDial(null);
    setShowLogoutConfirm(false);
    setIsApplying(false);
    setAppliedSuccess(false);
    setIsLoggingIn(false);
    setShowLoginFallback(false);
    setLoginError(null);
    setInstallError(null);
    return () => {
      connectToken.current += 1;
      connectSettled.current = true;
      clearConnectTimer();
    };
  }, []);

  // 界面态持久化：页面栈 + 恢复界面所需的必要状态（退出 App 再打开回到上次所在页面）
  useEffect(() => {
    writePersistedUi({
      stack: navStack.current,
      profile: userProfile,
      device: selectedDevice,
      dials,
      editingDial
    });
  }, [currentStep, activeTab, userProfile, selectedDevice, dials, editingDial]);

  // 连接心跳：主心跳已经搬到 Rust 连接总管（15s 一次、后台也跑、掉线主动推 wf-link-* 事件）；
  // 这里只留两件事：① 回到前台立刻探一次（用户马上看到真实状态）② 60 秒兜底探一次。
  // 回前台若界面显示未连接 → 请总管复核/重连一次（结果仍走 wf-link-* 事件，界面不自己拍板）。
  useEffect(() => {
    const inv = invoke;
    if (!inv) return;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      void probeDeviceStatus();
    };
    const timer = window.setInterval(tick, HEARTBEAT_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      tick();
      if (!connectedStateRef.current && connected.current.addr) {
        void inv("device_relink").catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // 事件订阅 + 启动时本地凭证免登录（只在 Tauri 里注册；浏览器预览不订阅）
  useEffect(() => {
    const inv = invoke;
    const lis = listen;
    if (!inv || !lis) return;
    let alive = true;
    const unsubs: Array<() => void> = [];
    const track = (registration: Promise<() => void>) => {
      void registration.then(u => {
        if (alive) unsubs.push(u);
        else u();
      }).catch(err => console.warn("[startup/listen]", err));
    };
    const requestUpgrade = () => { if (alive) void runAppUpdateCheck("required"); };
    window.addEventListener("panfang-upgrade-required", requestUpgrade);
    track(lis("panfang-upgrade-required", () => {
      if (alive) void runAppUpdateCheck("required");
    }));
    {
      // 登录二次验证：verifying / done（带设备列表）/ error
      track(
        lis("wf-2fa", ev => {
          const p = (ev.payload || {}) as {
            phase?: string;
            message?: string;
            browserId?: number | null;
            devices?: CloudDevice[];
            userId?: string | null;
            diagnostic?: string | null;
          };
          // 丢弃旧窗口迟到事件，防止新登录/已导入设备被旧窗口干扰
          if (
            p.browserId != null &&
            active2faBrowserIdRef.current != null &&
            p.browserId !== active2faBrowserIdRef.current
          ) {
            return;
          }
          if (p.phase === "verifying") {
            setIsLoggingIn(true);
            setLoginButtonText(p.message || "登录成功，正在读取设备…");
            return;
          }
          if (p.phase === "done") {
            active2faBrowserIdRef.current = null;
            setXiaomiSync("ready");
            applyCloudDevices(p.devices);
            const uid = (p.userId || "").trim();
            if (uid) {
              setMiUserId(uid);
              setUserProfile({ nickname: `小米账号 ${uid}`, phoneTail: "", avatarInitial: "米" });
            } else {
              setUserProfile(prev => (prev.nickname ? prev : { nickname: "已登录小米账号", phoneTail: "", avatarInitial: "米" }));
            }
            setIsLoggingIn(false);
            setLoginMethod(null);
            setLoginButtonText("登录小米账号");
            setShowLoginFallback(false);
            setLoginError(null);
            pushRoute("devices");
            return;
          }
          if (p.phase === "error") {
            active2faBrowserIdRef.current = null;
            setIsLoggingIn(false);
            setLoginMethod(null);
            setLoginButtonText("登录小米账号");
            setShowLoginFallback(false);
            diagReport("login", "2fa_failed", p.diagnostic || p.message || "未完成小米账号登录");
            setLoginError(p.message || "尚未完成登录，请点击上方按钮重试");
          }
        })
      );
      registerInstallProgress(lis, track, {
        installBeat, installBusyRef, trialProgressLabel, paidTarget, noteInstallEta, resetInstallEta,
        setInstallEtaSec, setInstallProgress, setProgressPhase, setInstallStoppable,
      });
      // 掉线（Rust 连接总管判定：通知通道断开 / 发送失败 / 心跳连续失败）：
      // 界面立刻如实更新，重连由总管负责，进行中的命令自行返回结果。
      track(
        lis("wf-link-lost", ev => {
          const p = (ev.payload || {}) as {
            addr?: string;
            reason?: string;
            willRetry?: boolean;
            flap?: boolean;
          };
          const addr = p.addr || connected.current.addr;
          if (!addr || !isActiveDevice(addr) || !connected.current.addr ||
              normalizeMac(addr) !== normalizeMac(connected.current.addr)) return;
          const firstNotice = !reportedLoss.current;
          reportedLoss.current = true;
          heartbeatFailures.current = 2;
          setIsDeviceConnected(false);
          connectedStateRef.current = false;
          setLinkRetrying(!!p.willRetry);
          if (addr) patchBattery(addr, null);
          // 带上「当时在干什么」：只看 bt socket closed 分不清是空闲掉线还是传输中被掐。
          // installBusyRef = 付费安装；deviceBusy = 编辑应用/本地安装这类长写操作。
          // sinceBeat = 距离上一次进度事件多久（毫秒，-1 = 本次没有进度事件）。
          if (p.reason && !p.flap) {
            const op = installBusyRef.current ? "install" : deviceBusy.current ? "device_write" : "idle";
            const sinceBeat = installBeat.current ? Date.now() - installBeat.current : -1;
            diagReport("connect", "lost_auto", `${p.reason} [op=${op} sinceBeat=${sinceBeat}ms]`);
          }
          if (firstNotice && !p.flap) {
            showToast(p.willRetry ? "设备连接已断开，正在自动重连…" : "设备连接已断开", "error");
          }
          // 后台里掉的（App 在后台时被系统冻结/断链）→ 提示一次后台保活开关
          if (document.visibilityState === "hidden") maybeShowLinkHelp();
        })
      );
      // 总管正在退避重试（第 N 次）：界面维持「重连中…」
      track(
        lis("wf-link-retry", ev => {
          const p = (ev.payload || {}) as {
            addr?: string;
            attempt?: number;
            unpair?: boolean;
          };
          if (!p.addr || !connected.current.addr ||
              normalizeMac(p.addr) !== normalizeMac(connected.current.addr)) return;
          setLinkRetrying(true);
          // 短命掉线后的第一次重连会先解除系统配对（顶掉小米运动健康/另一台手机）。
          // 打点便于线上确认这条兜底路径真的跑到了。
          if (p.unpair) {
            diagReport("connect", "relink_unpair", `attempt=${p.attempt ?? 1}`);
          }
        })
      );
      // 自动重连成功（或复核发现链路其实还在）→ 恢复如实状态 + 刷新表盘列表
      track(
        lis("wf-link-restored", ev => {
          const p = (ev.payload || {}) as { addr?: string; name?: string };
          const wasRed = applyLinkConnected(p.addr, null);
          if (wasRed) {
            showToast("已重新连接到设备");
            const a = p.addr || connected.current.addr;
            if (a && !installBusyRef.current) void refreshDials(a);
          }
        })
      );
      // 退避跑完仍连不上：给一句能照做的指引（少数情况要手环进「连接新手机」）
      track(
        lis("wf-link-give-up", ev => {
          const p = (ev.payload || {}) as { addr?: string; reason?: string; flap?: boolean };
          const activeAddr = connected.current.addr;
          if (p.addr && (!isActiveDevice(p.addr) || !activeAddr ||
              normalizeMac(p.addr) !== normalizeMac(activeAddr))) return;
          const authkeyHint = authkeyPreflightHint(p.reason ?? "");
          if (authkeyHint && !connectSettled.current) return;
          setLinkRetrying(false);
          connectFailStreak.current = 0;
          if (authkeyHint) {
            const selected = selectedDeviceRef.current;
            const addr = p.addr ?? activeAddr ?? selected.id;
            if (connectedStateRef.current || (!activeAddr && normalizeMac(addr) !== normalizeMac(selected.id))) return;
            const cloud = findCloudDevice(accountDevices.current, addr);
            const device: DeviceItem = cloud ? {
              id: cloud.mac || addr, name: cloud.name || cloud.model || "手表",
              model: cloud.model || "", battery: null, brand: "xiaomi"
            } : selected.brand !== "vivo" && normalizeMac(selected.id) === normalizeMac(addr)
              ? selected : { id: addr, name: "手表", model: "", battery: null, brand: "xiaomi" };
            if (activeAddr && normalizeMac(addr) === normalizeMac(activeAddr) && !connectedStateRef.current) {
              connected.current = { addr: null, model: null, name: null };
            }
            setConnectFailure({ device, hint: authkeyHint, authkey: true });
            showToast(authkeyHint, "error");
            return;
          }
          if (p.reason) diagReport("connect", p.flap ? "flap_give_up" : "relink_give_up", String(p.reason));
          if (p.flap) {
            // 反复断开不再只弹 3 秒 Toast：留下一个能照着做、并能直接重连的弹窗
            const addr = p.addr || connected.current.addr || selectedDeviceRef.current.id || null;
            setFlapRescueAddr(addr);
            setFlapRescueOpen(true);
            return;
          }
          showToast("无法自动重连，请让手环进入「连接新手机」后重新连接", "error");
        })
      );
      // 保活心跳（Rust 侧每 15s 一次）：刷新电量，顺带确认链路仍真实可用
      track(
        lis("wf-device-status", ev => {
          const p = (ev.payload || {}) as { addr?: string; battery?: number };
          if (!p.addr || (connected.current.addr && p.addr !== connected.current.addr)) return;
          const wasRed = applyLinkConnected(p.addr, typeof p.battery === "number" ? p.battery : null);
          if (wasRed && p.addr) void refreshDials(p.addr);
        })
      );
    }

    void inv("app_version").then(v => {
      if (alive && v) {
        const ver = String(v);
        setAppVersion(ver);
        setPluginClientAppVersion(ver);
      }
    }).catch(() => {});
    void refreshMarketUpdatesBg(() => alive);
    // 快应用列表也在后台拉一次：集市小圆点、「我的快应用」的更新标记都靠它
    void loadMarketApps(true);
    void (async () => {
      const revision = paidSessionRevision.current;
      try {
        const st = await readPaidStatus(() => alive);
        if (alive && st?.bound) await refreshPaidProductsBg(() => alive);
      } catch {
        if (alive && revision === paidSessionRevision.current) {
          setPaidSnapshotStatus(prev => prev === "confirmed" ? prev : "error");
        }
      }
    })();

    // 蓝牙状态恢复需先拿到设备资料，用于匹配型号和品牌。
    void (async () => {
      const startupSession = xiaomiSessionRevision.current;
      const startupConnect = connectToken.current;
      const sameSession = () => alive && startupSession === xiaomiSessionRevision.current;
      const stillStarting = () => sameSession()
        && startupConnect === connectToken.current;
      const initialImports = importedRows.current;
      try {
        const saved = await inv("xiaomi_log_devices_load") as CloudDevice[];
        if (alive && startupSession === xiaomiSessionRevision.current && initialImports === importedRows.current && saved?.length) {
          importedRows.current = saved;
          applyCloudDevices(cloudRows.current);
        }
      } catch { /* 没有可用的本地凭证，继续恢复账号 */ }
      try {
        await measurePerf("restoreCloudDevices", () => restoreCloudDevices(false, sameSession));
      } catch (err) {
        if (sameSession()) {
          const reason = cloudRefreshFailure(err);
          setXiaomiSync(reason === "session_missing" || reason === "session_expired" ? "expired" : "error");
        }
      }
      // WebView 重建（进程还活着、前台服务保活的连接也还活着）：用后端的**真实状态**重新挂载，
      // 而不是一律当未连接 —— 否则用户会遇到「其实连着，界面却说未连接」。
      try {
        if (!stillStarting()) return;
        const st = (await measurePerf("device_link_state", () => inv("device_link_state"))) as {
          addr?: string | null;
          name?: string | null;
          connected?: boolean;
          retrying?: boolean;
        } | null;
        if (!stillStarting()) return;
        if (st?.addr && (st.connected || st.retrying)) {
          if (!isActiveDevice(st.addr)) restoreDeviceSnapshot(st.addr);
          // 设备行按地址找回（云端设备列表里 mac 匹配；账号列表可能还没回来 → 用后端给的 name 兜底）
          const dev = findCloudDevice(accountDevices.current, st.addr);
          // ★ 品牌必须一起找回：丢了 brand 就会被当成小米 → 集市/已购按小米设备行匹配，
          //   vivo 用户冷启动后会看到小米表盘、自己的 vivo 资源却「暂不支持」（2026-11-15 真机踩到）
          const savedVivo = readVivoDevices().find(v => v.id === st.addr);
          const devName = st.name || dev?.name || savedVivo?.name || dev?.model || "设备";
          const restored: DeviceItem = {
            id: st.addr,
            name: devName,
            model: dev?.model || savedVivo?.model || "",
            battery: batteryOf.current[st.addr] ?? null,
            brand: savedVivo ? "vivo" : dev ? "xiaomi" : undefined
          };
          setSelectedDevice(restored);
          setMockDevicesList(list => list.some(d => d.id === restored.id) ? list : [restored, ...list]);
          if (st.connected) {
            connected.current = {
              addr: st.addr,
              model: dev?.model || savedVivo?.model || null,
              name: devName
            };
            setIsDeviceConnected(true);
            connectedStateRef.current = true;
            heartbeatFailures.current = 0;
            void refreshDials(st.addr);
          } else if (st.retrying) {
            // 上次的连接还惦记着但还没连上：界面进「重连中…」，总管继续自己按退避表重试
            connected.current = {
              addr: st.addr,
              model: dev?.model || savedVivo?.model || null,
              name: devName
            };
            setLinkRetrying(true);
          }
        }
      } catch {
        /* 拿不到就当未连接（宁红勿假绿） */
      }
      // 等两份名单和真实连接都恢复完，再判断旧版是否只有一个品牌。
      if (stillStarting() && !lastBrand && !onboarding && !previousBrand) {
        const hasXiaomi = accountDevices.current.length || (boot.device?.id && boot.device.brand !== "vivo");
        setBootHistory(hasXiaomi ? [{ brand: "xiaomi" }] : readVivoDevices());
      }
    })();
    return () => {
      window.removeEventListener("panfang-upgrade-required", requestUpgrade);
      alive = false;
      unsubs.forEach(u => u());
    };
  }, []);

  const handleWebLogin = async () => {
    if (isLoggingIn) return;
    setLoginError(null);
    setShowLoginFallback(false);
    setLoginMethod("web");
    setIsLoggingIn(true);
    setLoginButtonText("正在打开小米登录页…");
    if (!invoke) {
      setTimeout(() => {
        setIsLoggingIn(false);
        setLoginMethod(null);
        setLoginButtonText("登录小米账号");
        setXiaomiSync("ready");
        setUserProfile(prev => (prev.nickname ? prev : { nickname: "已登录小米账号", phoneTail: "", avatarInitial: "米" }));
        pushRoute("devices");
      }, 600);
      return;
    }
    invalidateXiaomiSession();
    try {
      setLoginButtonText("请在小米页面完成登录…");
      const bid = (await invoke("xiaomi_web_login_start")) as number | null | undefined;
      active2faBrowserIdRef.current = typeof bid === "number" ? bid : null;
    } catch (err) {
      active2faBrowserIdRef.current = null;
      setIsLoggingIn(false);
      setLoginMethod(null);
      setLoginButtonText("登录小米账号");
      diagReport("login", "web_login_failed", String(err));
      setLoginError(loginMessage(err));
    }
  };

  const handleLogDevicesImported = (list: CloudDevice[]) => {
    if (!list.length) return;
    if (!lastBrand && !previousBrand && !isDeviceConnected && !linkRetrying) chooseOnboarding("xiaomi");
    active2faBrowserIdRef.current = null;
    setIsLoggingIn(false);
    setLoginMethod(null);
    const incoming = new Set(list.map(d => normalizeMac(d.mac ?? "")));
    const hidden = hiddenDeviceIdsRef.current.filter(id => !incoming.has(normalizeMac(id)));
    hiddenDeviceIdsRef.current = hidden;
    setHiddenDeviceIds(hidden);
    storeList(HIDDEN_DEVICES_KEY, hidden);
    const imports = mergeXiaomiDevices(list, importedRows.current);
    importedRows.current = imports;
    applyCloudDevices(cloudRows.current);
    if (invoke) {
      void invoke("xiaomi_log_devices_save", { devices: list })
        .then(saved => {
          if (imports === importedRows.current && Array.isArray(saved) && saved.length) {
            importedRows.current = saved as CloudDevice[];
            applyCloudDevices(cloudRows.current);
          }
        })
        .catch(() => showToast("设备仅本次可用，未能保存手环 Key", "error"));
    }
    setLoginError(null);
    if (currentStep !== "device_select") pushRoute("devices");
    showToast(`已导入 ${list.length} 台手环`, "success");
  };

  const handleOrderClaimSuccess = async (res: OrderClaimResult) => {
    const origin = navStack.current;
    if (res.token && !paidBoundRef.current) {
      paidSessionRevision.current++;
      paidListGenRef.current++;
      clearPaidDisplay();
      setPaidBound(true);
      paidBoundRef.current = true;
      setPaidAfdianBound(false);
      if (res.display) {
        setPaidDisplay(res.display);
      }
    }
    const ok = await loadPaidList();
    if (origin !== navStack.current) return;
    const productCount = res.claimed_products?.length ?? 0;
    const templateCount = res.claimed_templates?.length ?? 0;
    const totalCount = productCount + templateCount;
    if (!ok) {
      showToast("订单已激活，列表同步失败请点刷新重试", "info");
    } else if (res.already_owned) {
      showToast("该订单已在你的账号里，已刷新资源", "success");
    } else if (productCount === 0 && templateCount > 0) {
      showToast(paidBindForTemplate
        ? "模板已解锁" : "已解锁模板权限，请到首页对应模板页使用", "success");
    } else if (totalCount > 0) {
      showToast(`已激活 ${totalCount} 项资源`, "success");
    } else {
      showToast("订单已激活", "success");
    }
    if (currentStep === "paid_bind" && (paidBindForTemplate || !(productCount === 0 && templateCount > 0))) {
      setOrderClaimOpen(false);
      goToList();
    }
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!account.trim() || !password.trim() || isLoggingIn) return;
    
    setLoginError(null);
    setShowLoginFallback(false);
    setLoginMethod("password");
    setIsLoggingIn(true);
    setLoginButtonText("正在登录…");
    // 账号资料按输入推导（不编造）：手机号 → 尾号 4 位；邮箱 → @ 前一段
    setUserProfile(profileFromAccount(account.trim()));

    // —— 真实登录（App 内）：xiaomi_login；requires2fa → 自动开验证窗，由 wf-2fa 事件收尾 ——
    if (invoke) {
      invalidateXiaomiSession();
      const username = account.trim();
      void (async () => {
        try {
          const resp = (await invoke("xiaomi_login", { username, password })) as
            | { requires2fa?: boolean; devices?: CloudDevice[] }
            | null;
          if (resp?.requires2fa) {
            setLoginButtonText("正在完成安全验证…");
            const bid = (await invoke("xiaomi_2fa_open")) as number | null | undefined;
            active2faBrowserIdRef.current = typeof bid === "number" ? bid : null;
            return; // 收尾交给 wf-2fa（verifying / done / error）
          }
          active2faBrowserIdRef.current = null;
          setXiaomiSync("ready");
          applyCloudDevices(resp?.devices);
          setIsLoggingIn(false);
          setLoginMethod(null);
          setLoginButtonText("登录");
          pushRoute("devices");
        } catch (err) {
          setIsLoggingIn(false);
          setLoginButtonText("登录");
          diagReport("login", "failed", String(err));
          setLoginError(loginMessage(err));
        }
      })();
      return;
    }

    // —— 浏览器演示：以下魔法值与延时保持原样（离线预览用） ——

    // 错误输入演示
    if (account.trim() === "error") {
      setTimeout(() => {
        setIsLoggingIn(false);
        setLoginButtonText("登录");
        setLoginError("账号或密码错误，请重新输入");
      }, 700);
      return;
    }

    if (account.trim() === "network") {
      setTimeout(() => {
        setIsLoggingIn(false);
        setLoginButtonText("登录");
        setLoginError("网络异常，请检查网络后重试");
      }, 700);
      return;
    }

    // 异常兜底演示（输入 fallback 时触发）
    if (account.trim() === "fallback") {
      setTimeout(() => {
        setLoginButtonText("正在完成安全验证…");
        setTimeout(() => {
          setIsLoggingIn(false);
          setLoginButtonText("登录");
          setShowLoginFallback(true);
          setLoginError("请在验证窗口里走完小米账号验证，窗口会自动关闭");
        }, 1200);
      }, 800);
      return;
    }

    // 正常主路径：自动进入「正在完成安全验证…」，然后自动完成跳「选择设备」
    setTimeout(() => {
      setLoginButtonText("正在完成安全验证…");
      setTimeout(() => {
        setIsLoggingIn(false);
        setLoginButtonText("登录");
        pushRoute("devices");
      }, 1000);
    }, 800);
  };

  /**
   * 尽力而为地清掉某个地址上的蓝牙会话（连接前 / 连接失败后各调一次）。
   * 后端 `device_disconnect` → 插件 `BTSpp.disconnect()` 会真的关掉 socket，
   * 这样上一次失败可能留在系统层的半开 SPP 连接不会把下一次连接拖住。
   * 没连过 / 已断开时它会报错，忽略即可。
   */
  const releaseStaleConnection = (addr: string) => {
    const inv = invoke;
    if (!inv || !addr) return;
    return inv("device_disconnect", { addr }).catch(() => {
      /* 本来就没连上 → 忽略 */
    });
  };

  /**
   * 主动断开当前设备（用户在设备菜单里选择断开）。
   * 语义是「我真的不要这条连接了」：
   *  - 后端 `device_disconnect` → 总管 disarm：撤销期望连接、停前台服务、作废在飞的重连
   *    → **不会**再自动重连（用户 2026-10-10 明确要求）；
   *  - 界面立刻回到未连接，只给一句确认，**不报任何「没连上」的错误**（那是给连接失败用的）。
   */
  const handleDisconnectDevice = (device: DeviceItem) => {
    const addr = connected.current.addr || device.id;
    // 作废可能还在飞的那次连接尝试（点了连接又想断开时，别让它回头改界面）
    connectToken.current += 1;
    connectSettled.current = true;
    cancelPendingConnect(pendingConnect.current, false);
    pendingConnect.current = null;
    clearConnectTimer();
    setConnectingId(null);
    releaseStaleConnection(addr);
    connected.current = { addr: null, model: null, name: null };
    setIsDeviceConnected(false);
    connectedStateRef.current = false;
    setLinkRetrying(false);
    reportedLoss.current = false;
    heartbeatFailures.current = 0;
    setConnectFailure(null);
    restoreDeviceSnapshot("");
    patchBattery(addr, null);
    console.info("[disconnect] 用户主动断开", addr);
    showToast(`已断开「${device.name}」`);
  };

  /**
   * 「⋯」菜单：**贴着按钮弹出**（不是居中弹窗），位置用按钮的视口坐标算，
   * 再夹到窗口内，保证贴边或列表最后一条时不会跑出屏幕。
   */
  const openDeviceMenu = (device: DeviceItem, anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect();
    const width = 176;
    const height = 104;
    const x = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
    const y = Math.min(rect.bottom + 6, window.innerHeight - height - 12);
    setDeviceMenu({ device, x, y });
  };

  const cancelPendingConnect = (attempt: PendingConnect | null, restore = true) => {
    if (!attempt?.requestId || !invoke) return;
    const previous = restore && attempt.previous?.wasOnline ? attempt.previous.device : null;
    if (previous && isActiveDevice(previous.id)) {
      // 这里只恢复事件监听目标，在线状态仍等总管真实重连或探测成功。
      connected.current = { addr: previous.id, model: previous.model || null, name: previous.name };
    }
    void invoke("device_cancel_connect", {
      addr: attempt.addr, requestId: attempt.requestId, restoreAddr: previous?.id
    }).catch(error => {
      console.warn("[device_cancel_connect]", error);
    });
  };

  const handleSelectDevice = (requested: DeviceItem, restart = false, transport: "auto" | "spp" | "ble" = "auto") => {
    const brand = requested.brand ?? "xiaomi";
    const isXiaomi = !!invoke && brand === "xiaomi";
    let cloud = isXiaomi
      ? findCloudDevice(accountDevices.current, requested.id)
      : undefined;
    const resolveDevice = (row: CloudDevice | undefined) => row
      ? { ...requested, id: row.mac || requested.id, name: row.name || requested.name, model: row.model || requested.model }
      : requested;
    let device = resolveDevice(cloud);
    let addr = device.id;
    let targetModel = device.model || null;
    let authkey = cloud?.authkey ?? "";
    // —— 连接竞态：这次点击领一个递增令牌，只有令牌还是最新的一次尝试有权改界面 ——
    const oldAttempt = connectSettled.current ? null : pendingConnect.current;
    const token = ++connectToken.current;
    clearConnectTimer();
    cancelPendingConnect(oldAttempt);
    if (oldAttempt) {
      setToast(current => current?.msg === CONNECT_SOFT_TIMEOUT_HINT ? null : current);
      setShowConnectHelpPrompt(false);
    }
    if (!restart && oldAttempt && normalizeMac(oldAttempt.addr) === normalizeMac(addr)) {
      pendingConnect.current = null;
      connectSettled.current = true;
      setConnectingId(null);
      setConnectFailure(null);
      showToast("已取消连接", "info");
      return;
    }
    const attempt: PendingConnect = { addr };
    pendingConnect.current = attempt;
    connectBrand.current = brand;
    connectSettled.current = false;
    const startedAt = performance.now();
    const requestTime = Math.floor(performance.timeOrigin + startedAt);
    // 预检不影响旧连接。开始建链后底层会拆掉旧连接，跨品牌时保留原选择和资料，
    // 直到新设备通过会话验证。失败或取消时由总管尝试恢复原连接。
    let switched = false;
    const beginSwitch = () => {
      if (switched) return;
      switched = true;
      const sameDevice = isActiveDevice(addr);
      const previous = selectedDeviceRef.current;
      if (!attempt.previous && (previous.id ? (previous.brand ?? "xiaomi") : uiBrand) !== brand) {
        const wasOnline = !!previous.id && connected.current.addr === previous.id &&
          (connectedStateRef.current || oldAttempt?.previous?.wasOnline === true || linkRetrying);
        attempt.previous = { device: previous, wasOnline };
        if (attempt.previous.wasOnline) patchBattery(previous.id, null);
      }
      connected.current = { addr: null, model: null, name: null };
      connectedStateRef.current = false;
      setIsDeviceConnected(false);
      setLinkRetrying(false);
      if (!attempt.previous) {
        setSelectedDevice(device);
        restoreDeviceSnapshot(addr);
      }
      if (!sameDevice) {
        binSession.current = null;
        dialOptions.current = null;
        setEditingDial(null);
        setInstalledGenPlan(null);
        if (currentStep === "dial_edit" || currentStep === "photo_generator") resetStackTo("main/manage");
      }
    };
    setActionMenu(null);
    setActiveActionSheetDial(null);
    setUninstallConfirmDial(null);
    setUninstallConfirmApp(null);
    setManageEditing(false);
    if (manageLongPressRef.current !== null) {
      window.clearTimeout(manageLongPressRef.current);
      manageLongPressRef.current = null;
    }
    // 新点击立刻打断旧请求的 UI 状态：转圈换到新目标、清掉旧错误
    setConnectingId(device.id);
    setConnectedId(null);
    setIsDeviceSwitchingAnim(false);
    setConnectFailure(null);

    /** 这次尝试是否仍是最新且未结算 */
    const isLive = () => connectToken.current === token && !connectSettled.current;
    /** 结算这次尝试（成功/失败/超时各只算一次）：过期尝试返回 false，调用方据此整段忽略 */
    const settle = (): boolean => {
      if (!isLive()) return false;
      connectSettled.current = true;
      pendingConnect.current = null;
      clearConnectTimer();
      return true;
    };
    /**
     * 收掉转圈：至少让本次尝试被看见 MIN_SPIN_MS，否则「点不动」和「秒失败」在屏幕上长得一样。
     * 只在这次尝试仍是最新时收（新一轮自己会收，绝不会留死转圈）。
     */
    const hideSpinner = () => {
      const rest = Math.max(0, MIN_SPIN_MS - (performance.now() - startedAt));
      if (rest === 0) {
        setConnectingId(null);
        return;
      }
      window.setTimeout(() => {
        if (connectToken.current === token) setConnectingId(null);
      }, rest);
    };

    // 连接成功后的界面过渡（与演示完全一致：收起抽屉 → 主界面 → 连接高亮 → 提示）
    const finishSwitch = () => {
      if (!settle()) return; // 已被更晚的点击取代 / 已超时 → 这次成功一律忽略
      setConnectingId(null);
      setConnectedId(device.id);
      if (attempt.previous) restoreDeviceSnapshot(addr);
      // 电量要带上**刚测到的真值**：`device` 是点连接前的列表快照（battery 可能还是 null），
      // 直接 setSelectedDevice(device) 会把 patchBattery 刚写进去的电量又盖回去 ——
      // 真机实测就是「显示已连接、电量却是 --%」（2026-10-08）。
      const verifiedDevice = { ...device, battery: batteryOf.current[addr] ?? device.battery ?? null };
      // 退出结果可能在下一次渲染前抵达，和真实连接状态同步更新选中设备。
      selectedDeviceRef.current = verifiedDevice;
      setSelectedDevice(verifiedDevice);
      setConnectFailure(null);
      connectFailStreak.current = 0; // 连上了：连续失败清零
      // 真连上了：绿点 + 已连接（心跳从这里开始维持真实状态）
      setIsDeviceConnected(true);
      connectedStateRef.current = true;
      setLinkRetrying(false);
      heartbeatFailures.current = 0;
      reportedLoss.current = false;

      // 连上后再验两次（2.5s / 5s）：手环被别的 App 占用时握手能过、链路几秒后就死，
      // 这样能把「假绿点」的窗口从 ~30 秒压到几秒；两次都失败才判掉线，
      // 就算误判，下一次心跳探测成功也会自动变回已连接（自愈）。
      for (const delay of [2500, 5000]) {
        window.setTimeout(() => {
          if (connectToken.current === token) void probeDeviceStatus();
        }, delay);
      }

      setIsDeviceSwitchingAnim(true);
      if (
        currentStep === "welcome" ||
        currentStep === "login" ||
        currentStep === "device_select" ||
        currentStep === "vivo_scan"
      ) {
        resetStackTo("main/home");
      } else {
        requestCloseDeviceDrawer();
      }
      showToast(`已连接并同步 ${device.name}`);

      window.setTimeout(() => {
        if (connectToken.current !== token) return;
        setIsDeviceSwitchingAnim(false);
        setConnectedId(null);
      }, 600);
    };

    // 15 秒没回音 → **先给引导**（不放弃尝试）：手环慢的时候 20 秒也能连上，
    // 所以后台继续试到宽限期（CONNECT_GRACE_MS）才真正判失败。
    // 注意：真实连接要等系统权限弹窗，弹窗期间不能计时（用户慢慢点会被误判超时），
    // 所以计时器由下面各自的分支在「真正开始建链」时启动。
    const clearDisconnectedTarget = () => {
      if (!switched || attempt.previous?.wasOnline) return;
      if (connected.current.addr && normalizeMac(connected.current.addr) !== normalizeMac(addr)) return;
      connected.current = { addr: null, model: null, name: null };
      setIsDeviceConnected(false);
      connectedStateRef.current = false;
      setLinkRetrying(false);
      reportedLoss.current = false;
    };

    const finishAuthkeyFailure = (hint: string, target: DeviceItem | null = device) => {
      if (!settle()) return;
      hideSpinner();
      cancelPendingConnect(attempt);
      clearDisconnectedTarget();
      setConnectFailure({ device: target, retryAddress: addr, hint, authkey: true });
      showToast(hint, "error");
    };

    const countConnectFailure = () => {
      connectFailStreak.current += 1;
      if (connectFailStreak.current >= 3) {
        connectFailStreak.current = 0;
        setShowConnectHelpPrompt(true);
      }
    };

    const beginConnectTimers = (afterKeyRefresh = false) => {
      if (afterKeyRefresh) {
        connectTimer.current = window.setTimeout(() => {
          if (!isLive()) return;
          diagReport("connect", "authkey_retry_failed", "phase:manual_retry class:timeout", targetModel);
          finishAuthkeyFailure(AUTHKEY_SYNC_HINT);
        }, CONNECT_GRACE_MS);
        return;
      }
      connectSoftTimer.current = window.setTimeout(() => {
        if (!isLive()) return;
        connectSoftTimer.current = null;
        console.info("[device_connect] 15 秒仍在建链：仅提示耐心等待，不判失败");
        showToast("正在努力连接手环，请保持停在「连接新手机」界面…", "info");
      }, CONNECT_TIMEOUT_MS);
      connectTimer.current = window.setTimeout(() => {
        if (!settle()) return;
        hideSpinner();
        console.warn("[device_connect] 宽限期结束，判定失败");
        diagReport(
          "connect",
          "giveup48s",
          "48 秒内未完成连接",
          targetModel
        );
        const hint = "连接超时，请将设备靠近手机后重试";
        setConnectFailure({ device, retryAddress: addr, hint, transportPreference: transport });
        showToast(hint, "error");
        countConnectFailure();
        cancelPendingConnect(attempt);
        clearDisconnectedTarget();
      }, CONNECT_GRACE_MS);
    };

    const beginConnectStartFallback = (afterKeyRefresh: boolean, cleanup?: () => void) => {
      connectTimer.current = window.setTimeout(() => {
        if (!settle()) return;
        const hint = afterKeyRefresh
          ? "已刷新设备密钥，但连接等待超时，请重试"
          : "连接等待超时，请重试";
        diagReport("connect", "connect_start_timeout", `after_key_refresh=${afterKeyRefresh}`, targetModel);
        hideSpinner();
        setConnectFailure({ device, retryAddress: addr, hint, authkey: afterKeyRefresh });
        showToast(hint, "error");
        cleanup?.();
      }, CONNECT_START_FALLBACK_MS);
    };

    // —— 真实连接（App 内）：device_connect（云端设备自带 mac / authkey）——
    if (invoke) {
      const recoverAuthkey = async (hint: string, canRefresh: boolean) => {
        if (!isLive()) return false;
        clearConnectTimer();
        if (!canRefresh) {
          diagReport("connect", "authkey_retry_failed", "phase:manual_retry class:authkey", targetModel);
          finishAuthkeyFailure(hint);
          return false;
        }

        setConnectingId(device.id);
        setConnectFailure(null);
        let outcome: string;
        try {
          const devices = await restoreCloudDevices(true, isLive);
          if (!devices || !isLive()) return false;
          const replacement = findCloudDevice(devices, requested.id);
          const key = replacement?.authkey ?? "";
          if (!replacement) {
            outcome = "device_not_in_list";
            hint = AUTHKEY_DEVICE_MISSING_HINT;
          } else if (!isValidAuthkey(key)) {
            outcome = key ? "invalid_key" : "empty";
            hint = key ? AUTHKEY_INVALID_HINT : AUTHKEY_MISSING_HINT;
          } else if (key.toLowerCase() === authkey.toLowerCase()) {
            outcome = "same_key";
            hint = `小米账号里的设备密钥还没更新。${AUTHKEY_SYNC_HINT}`;
          } else {
            cloud = replacement;
            authkey = key;
            device = resolveDevice(replacement);
            addr = device.id;
            attempt.addr = addr;
            targetModel = device.model || null;
            setConnectingId(addr);
            diagReport("connect", "authkey_refreshed_retry", "phase:manual_refresh class:changed_key", targetModel, true);
            return true;
          }
        } catch (error) {
          if (!isLive()) return false;
          outcome = cloudRefreshFailure(error);
          if (outcome === "session_missing" || outcome === "session_expired") {
            hint = `重新导入时需要登录小米账号。${hint}`;
          } else if (outcome === "network_failed") {
            hint = `暂时连不上小米服务。${hint}`;
          }
        }
        diagReport("connect", "authkey_refresh_stopped", `phase:manual_refresh class:${outcome}`, targetModel);
        finishAuthkeyFailure(hint, outcome === "device_not_in_list" ? null : device);
        return false;
      };

      void (async () => {
        let permissionsChecked = false;
        for (const afterKeyRefresh of [false, true]) {
          if (isXiaomi && (!cloud || !isValidAuthkey(authkey))) {
            const byteLen = new TextEncoder().encode(authkey).length;
            const kind = !cloud ? "device_not_in_list"
              : /^\p{White_Space}*$/u.test(authkey) ? "empty"
                : byteLen !== 32 ? "bad_len" : "non_hex";
            const hint = !cloud ? AUTHKEY_DEVICE_MISSING_HINT
              : kind === "empty" ? AUTHKEY_MISSING_HINT : AUTHKEY_INVALID_HINT;
            diagReport("connect", "authkey_preflight",
              `phase:frontend_preflight class:${kind} byte_len:${byteLen}`, targetModel);
            if (await recoverAuthkey(hint, !afterKeyRefresh)) continue;
            return;
          }
          if (!permissionsChecked) {
            // 系统权限弹窗期间暂停计时，等用户选择后再开始建链。
            let btAllowed = true;
            try {
              btAllowed = (await invoke("device_ensure_bt_permissions")) as boolean;
            } catch (permErr) {
              console.warn("[device_connect] 蓝牙权限申请失败，继续尝试连接", permErr);
            }
            if (!isLive()) return;
            if (!btAllowed) {
              if (!settle()) return;
              hideSpinner();
              setConnectFailure({ device, hint: "请在系统设置中允许「附近的设备」权限后重试" });
              showToast("需要「附近的设备」权限才能连接设备", "error");
              return;
            }
            permissionsChecked = true;
          }
          const attemptAddr = addr;
          const requestId = `${requestTime}:${token}:${afterKeyRefresh ? 2 : 1}`;
          beginConnectStartFallback(afterKeyRefresh, () => {
            cancelPendingConnect(attempt);
            clearDisconnectedTarget();
          });
          try {
            if (listen) {
              let waiting = true;
              let unlisten: (() => void) | undefined;
              connectStartUnlisten.current = () => {
                waiting = false;
                unlisten?.();
              };
              const off = await listen("wf-connect-started", ev => {
                if (!waiting || !isLive()) return;
                const p = ev.payload as { addr?: string; requestId?: string } | null;
                if (p?.requestId !== requestId || typeof p.addr !== "string"
                  || normalizeMac(p.addr) !== normalizeMac(attemptAddr)) return;
                clearConnectTimer();
                beginConnectTimers(afterKeyRefresh);
              }).catch(error => {
                console.warn("[device_connect] 无法监听建链开始事件", error);
                return undefined;
              });
              if (!waiting || !isLive()) {
                off?.();
                return;
              }
              unlisten = off;
            }
            if (!isLive()) return;
            beginSwitch();
            attempt.requestId = requestId;
            lastConnectTarget.current = {
              brand,
              model: targetModel,
              name: device.name || null,
              addr: attemptAddr,
              attemptId: requestId,
              transport,
            };
            const info = (await invoke("device_connect", {
              name: device.name, addr: attemptAddr, authkey, brand, targetModel, requestId, transport,
              restoreAddr: attempt.previous?.wasOnline ? attempt.previous.device.id : undefined
            })) as { name?: string } | null;
            if (!isLive()) return;
            const cap = await verifySession(addr, 4, isLive);
            if (!isLive()) return;
            if (cap === null) throw new Error("session-not-ready");
            connected.current = { addr, model: cloud?.model || null, name: info?.name || device.name };
            patchBattery(addr, cap);
            finishSwitch();
            if (attempt.previous?.wasOnline) {
              void invoke("device_confirm_connect", { addr, requestId }).catch(error => {
                console.warn("[device_confirm_connect]", error);
              });
            }
            void refreshDials(addr).then(result => {
              if (result !== false) return;
              const key = normalizeMac(addr);
              const request = dialsReqSeq.current.get(key);
              window.setTimeout(() => {
                if (connectToken.current === token && connectedStateRef.current
                    && dialsReqSeq.current.get(key) === request) void refreshDials(addr);
              }, 1000);
            });
            return;
          } catch (error) {
            if (!isLive()) return;
            const raw = error instanceof Error ? error.message : String(error);
            if (raw === "CONNECT_CANCELLED") {
              if (settle()) {
                setConnectingId(null);
                cancelPendingConnect(attempt);
              }
              return;
            }
            const authkeyHint = isXiaomi ? authkeyPreflightHint(raw) : null;
            if (authkeyHint) {
              if (await recoverAuthkey(authkeyHint, !afterKeyRefresh)) continue;
              return;
            }
            if (afterKeyRefresh) {
              if (!isLive()) return;
              diagReport("connect", "authkey_retry_failed", "phase:manual_retry class:connect_failed", targetModel);
              finishAuthkeyFailure(`已刷新设备密钥，但还是没连上。${connectHintFor(raw, brand)}`);
              return;
            }
            console.error("[device_connect] 连接失败：", error);
            if (!settle()) {
              diagReport("connect", "failed_late", raw, targetModel);
              return;
            }
            const hint = connectHintFor(raw, brand);
            diagReport("connect", "failed", raw, targetModel);
            hideSpinner();
            const usedBle = transport === "ble" || /\[(?:transport=ble|ble_attempted=true)\]|\bGATT_/i.test(raw);
            const usedSpp = /\[transport=spp\]|\bRFCOMM_|\bSPP\b/i.test(raw);
            setConnectFailure({
              device,
              hint,
              transportPreference: transport,
              attemptedTransport: usedBle ? "ble" : usedSpp ? "spp" : undefined,
            });
            showToast(hint, "error");
            countConnectFailure();
            cancelPendingConnect(attempt);
            clearDisconnectedTarget();
            return;
          }
        }
      })();
      return;
    }

    // —— 浏览器演示：延时后视为连接成功（同样受令牌保护：连点两台以最后一次为准）——
    beginSwitch();
    beginConnectTimers();
    setTimeout(() => {
      finishSwitch();
    }, 700);
  };

  // ================= vivo：扫描附近的手表 =================
  // 小米设备来自云端账号；vivo 没有账号体系，靠 BLE 扫描发现（插件已只上报 vivo/iQOO 广播）。
  // 扫描结果只在本机记地址与名字，openId 由 Rust 按地址保存。

  /** 停止扫描并收掉「正在扫描」的转圈（不弹提示，静默收尾） */
  const stopVivoScan = () => {
    if (vivoScanTimer.current !== null) {
      window.clearTimeout(vivoScanTimer.current);
      vivoScanTimer.current = null;
    }
    setVivoScanning(false);
    if (invoke) void invoke("stop_scan").catch(() => {});
  };

  /** 开始扫描：结果通过 Tauri Channel 逐条推过来 */
  const startVivoScan = () => {
    if (!invoke) {
      showToast("浏览器预览不支持扫描", "error");
      return;
    }
    const ChannelCtor = (
      globalThis as { __TAURI__?: { core?: { Channel?: new () => { onmessage: ((d: unknown) => void) | null } } } }
    ).__TAURI__?.core?.Channel;
    if (!ChannelCtor) {
      showToast("当前系统不支持扫描，请稍后重试", "error");
      return;
    }
    setVivoFound([]);
    setVivoSearched(true);
    setVivoScanning(true);
    const ch = new ChannelCtor();
    ch.onmessage = (raw: unknown) => {
      const d = raw as { name?: string; addr?: string } | null;
      const addr = d?.addr?.trim();
      if (!addr) return;
      setVivoFound(prev =>
        prev.some(v => v.id === addr) ? prev : [...prev, { id: addr, name: d?.name || "vivo 手表" }]
      );
    };
    void (async () => {
      try {
        // 扫描前先要把「附近的设备」权限要齐（Android 12+）；拒绝也继续试
        try {
          await invoke("device_ensure_bt_permissions");
        } catch {
          /* 权限弹窗失败不拦扫描，扫描本身会给出提示 */
        }
        await invoke("start_scan", { channel: ch });
      } catch (err) {
        console.error("[start_scan]", err);
        showToast("扫描没有启动，请确认蓝牙与「附近的设备」权限", "error");
        setVivoScanning(false);
      }
    })();
    // 转圈只转 12 秒（扫描本身继续跑，结果还会陆续到）
    if (vivoScanTimer.current !== null) window.clearTimeout(vivoScanTimer.current);
    vivoScanTimer.current = window.setTimeout(() => {
      vivoScanTimer.current = null;
      setVivoScanning(false);
    }, 12000);
  };

  /** 选一台扫描到的手表：记进本机列表 → 直接走统一连接流程 */
  const handlePickVivoDevice = (item: { id: string; name: string }) => {
    stopVivoScan();
    const hidden = hiddenDeviceIdsRef.current.filter(id => normalizeMac(id) !== normalizeMac(item.id));
    if (hidden.length !== hiddenDeviceIdsRef.current.length) {
      hiddenDeviceIdsRef.current = hidden;
      setHiddenDeviceIds(hidden);
      storeList(HIDDEN_DEVICES_KEY, hidden);
    }
    const dev: DeviceItem = {
      id: item.id,
      name: item.name,
      model: "vivo 手表",
      battery: null,
      brand: "vivo"
    };
    setMockDevicesList(prev => {
      const next = prev.some(d => d.id === dev.id)
        ? prev.map(d => (d.id === dev.id ? { ...d, ...dev } : d))
        : [...prev, dev];
      storeVivoDevices(next);
      return next;
    });
    handleSelectDevice(dev);
  };

  // 离开「连接 VIVO 手表」页就停扫描（别让扫描在后台空转耗电）
  useEffect(() => {
    if (currentStep !== "vivo_scan" && vivoScanning) stopVivoScan();
  }, [currentStep, vivoScanning]);

  // 每次进「连接 VIVO 手表」页都从干净状态开始（结果与「已搜过」标记清零）
  useEffect(() => {
    if (currentStep === "vivo_scan") {
      setVivoFound([]);
      setVivoSearched(false);
    }
  }, [currentStep]);

  /**
   * 打开编辑页。`fromRoot` = 从别处重置过来时的根页面（安装成功浮层「去做壁纸」用）：
   * 这时整段栈要换成「根页面 → 编辑页」，必须由 resetStackTo 一次做完，
   * 不能 resetStackTo 之后再 pushRoute（异步回退和同步 pushState 会打架）。
   */
  const handleOpenDialEdit = (dial: InstalledDial, fromRoot?: string, trialAlbum?: string[]) => {
    const editor = !fromRoot && !currentStep.startsWith("photo_") && editorFor("dial", dial.id);
    if (editor) { void openLinkedEditor(editor); return; }
    // 视频表盘：也进普通编辑页；图片区会换成「视频表盘编辑」卡片（见编辑页里的分支）
    const videoProject = videoDialProjects[dial.id];
    // F：只支持编辑本 APP 装过的表盘（设备上的表盘无法回读，没有留档就没有可编辑的图层模型）
    //    视频作品有自己的本地工程，不受「没有留档」限制
    if (invoke && nativeIds.current[dial.id]) {
      showToast("原生应用不支持表盘编辑", "error");
      return;
    }
    if (invoke && luaIds.current[dial.id]) {
      showToast("该表盘暂不支持编辑", "error");
      return;
    }
    setEditingDial(dial);
    // 选项先回到设计稿的演示数组；连了设备就从留档 .bin 的图层模型换成真实候选
    setDialSessionState("idle");
    setStyleOptions(LARGE_STYLES);
    setColorOptions(LARGE_COLORS);
    setSelectedStyle(LARGE_STYLES[0]);
    setSelectedColorName(LARGE_COLORS[0].name);
    setContainers(DEMO_CONTAINERS);
    setOpenSection(null);
    // 每次进入编辑页都重新给一次预览差异提示（永久收起过的除外）
    setWallManaging(false);
    setCurrentWallpaperIndex(0);
    setIsApplying(false);
    setAppliedSuccess(false);
    setDialEditDirty(false);
    setDialExitAsk(false);
    setRenderPreviewUrl(null);
    // 默认照片不能带到下一个表盘：先清空，等这一页的 .bin 读出来再取
    setDialDefaultPhoto(null);
    setDialDefaultLoading(!!invoke);
    setDialScreens({ dial: null, device: null });
    binSession.current = null;
    dialOptions.current = null;
    if (invoke) {
      // 真实模式：壁纸库按表盘从本地相册存档载入（先清空，避免带入上一个表盘的照片）
      setWallpapers([]);
      wallpaperMeta.current = [];
    }
    if (fromRoot) resetStackTo(fromRoot, "dial-edit");
    else if (trialAlbum && currentStep === "photo_trial") {
      releaseBindingModal();
      replaceRoute("dial-edit");
    }
    else pushRoute("dial-edit"); // 进编辑页 = 压一层页面栈
    void loadDialSession(dial, videoProject, trialAlbum);
  };

  const toggleSection = (section: AccordionSection) => {
    setOpenSection(prev => {
      const next = prev === section ? null : section;
      if (next) {
        // 展开后把这张卡滚到滚动区顶部：靠底部的卡片展开后选项会被固定的「应用」栏
        // 盖住（点样式2/3 没反应的元凶），先滚上来再点
        window.setTimeout(() => {
          document.getElementById(`acc-${next}`)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        }, 60);
      }
      return next;
    });
  };

  /** 选中某张容器卡片的第 i 个候选：**身份记动作序号**（下载到设备就靠它），文案只用于显示。
   *  卡片按「槽位 id」（演示卡按槽位名）定位而不是可见列表下标——样式过滤后可见下标 ≠ 全量容器下标，
   *  按下标写会改到别的（被过滤隐藏的）卡片，看起来就是「点了没反应」。 */
  const selectContainerAt = (slot: number | null, label: string, optionIndex: number) => {
    setDialEditDirty(true);
    setContainers(prev =>
      prev.map(c => {
        const hit = slot == null ? c.slot == null && c.label === label : c.slot === slot;
        if (!hit) return c;
        return {
          ...c,
          selected: c.options[optionIndex] ?? c.selected,
          selectedId: c.ids[optionIndex] ?? null,
          touched: true
        };
      })
    );
  };

  // 添加新照片：App 内走系统选图（读成 data URL），浏览器演示用本地素材
  /** 删除第 idx 张壁纸：列表与元数据同步移除，选中索引收到合法范围，相册存档即时更新 */
  const handleRemoveWallpaper = (idx: number) => {
    setDialEditDirty(true);
    const nextList = wallpapers.filter((_, i) => i !== idx);
    wallpaperMeta.current = wallpaperMeta.current.filter((_, i) => i !== idx);
    setWallpapers(nextList);
    if (nextList.length === 0) setWallManaging(false);
    setCurrentWallpaperIndex(prev => {
      if (nextList.length === 0) return dialDefaultPhoto ? -1 : 0;
      let next = prev > idx ? prev - 1 : prev;
      return Math.max(0, Math.min(next, nextList.length - 1));
    });
    // 相册存档立即重写（下次进编辑页按这份载入）
    const session = binSession.current;
    const addr = connected.current.addr;
    if (invoke && session && addr && isActiveConnection(addr)) {
      void invoke("watchface_photos_save", {
        addr,
        faceId: session.faceId,
        photos: wallpaperMeta.current.map(p => ({ name: p.name, b64: p.b64, crop: p.crop }))
      }).then(() => reloadArchivePreview(addr, session.faceId)).catch(() => {});
    }
  };

  const handleAddWallpaper = () => {
    // 照片表盘统一走「制作壁纸」：有方案（含本地通用方案）就进生成器；
    // 方案取不到（断网首次 / 画布对不上）如实提示，**不再退回老裁剪页**。
    if (genPlan?.config) {
      pushRoute("generator");
      return;
    }
    showToast(genPlanError || "壁纸方案还在加载，请稍后再点一次", "error");
  };

  // ================= 付费表盘：绑定 → 我的资源 → 安装 =================

  /** 绑定成功后要去哪：默认「我的资源」；从视频表盘 / 景深表盘 / 集市详情进来的话回原页面 */
  const afterBindRef = useRef<null | "video" | "market_detail" | "depth" | "photo">(null);

  const openMarketTab = () => {
    resetStackTo("main/market");
  };

  // 订单号弹窗 / 换绑确认可能尚未执行关闭副作用。先消费它，再动下面的页面。
  const releaseBindingModal = () => {
    if (!modalSentinelRef.current) return;
    modalSentinelRef.current = false;
    modalClosedByPopRef.current = false;
    navigation.back();
  };

  const returnToCreator = () => {
    const creator = afterBindRef.current;
    if (currentRoute() !== "paid" || !creator || creator === "market_detail") return false;
    releaseBindingModal();
    goBackOr(creator === "video" ? "video" : creator === "depth" ? "depth-watchface" : "photo-trial");
    return true;
  };

  const goToList = () => {
    if (currentRoute() !== "paid") return;
    const creator = afterBindRef.current;
    const stack = navStack.current;
    const previous = stack[stack.length - 2];
    // 来源由离开绑定页后的布局副作用统一清理，快照提交前不能卸载创作页。
    if (returnToCreator()) {
      if (creator === "photo") void refreshPaidProductsBg();
      return;
    }
    releaseBindingModal();
    if (creator === "market_detail" && previous === "market/item") {
      goBackOr("main/market");
      // 回流后静默刷新已购列表与会员档位：买过的直接变「安装」，
      // 没匹配到就提示一句，别让用户以为「绑了却没生效」。
      void (async () => {
        const inv = invoke;
        if (!inv) return;
        try {
          const products = await refreshPaidProductsBg();
          if (products && marketDetail && !findOwnedPaidForMarketFace(marketDetail, products)) {
            showToast("已绑定，暂未在该账号下找到此资源的购买记录", "info");
          }
        } catch {
          /* 静默：回流已经完成，列表稍后进「我的资源」还会再拉一次 */
        }
      })();
      return;
    }
    if (previous === "photo-home" || previous === "photo-templates") {
      goBackOr("main/home");
      return;
    }
    if (previous === "paid/dials") goBackOr("main/home");
    else replaceRoute("paid/dials");
    void loadPaidList(true);
  };

  /** 绑定方式与店铺链接（绑定页主按钮 + 空态「去爱发电看看」用） */
  const loadPaidMode = async () => {
    const inv = invoke;
    if (!inv) return;
    try {
      const m = (await inv("paid_bind_mode")) as { mode?: string; shop_url?: string } | null;
      setPaidShopUrl(m?.shop_url ?? null);
      const mode = m?.mode === "oauth" || m?.mode === "dev" ? m.mode : "none";
      setPaidMode(mode);
    } catch {
      /* 拿不到就不显示空态跳转 */
    }
  };

  // 同一页连续点不同入口也只放行最后一次。页面栈每次导航都会换引用，离开再回来同样失效。
  const entryRequest = useRef(0);
  const withEntryStatus = async (open: (bound: boolean) => void) => {
    const request = ++entryRequest.current;
    const origin = navStack.current;
    const device = selectedDeviceRef.current.id;
    const connection = connectToken.current;
    const account = xiaomiSessionRevision.current;
    let revision = paidSessionRevision.current;
    const current = () => request === entryRequest.current && origin === navStack.current &&
      device === selectedDeviceRef.current.id && connection === connectToken.current &&
      account === xiaomiSessionRevision.current && revision === paidSessionRevision.current && !paidUnbinding.current;
    try {
      // 本次读取本身也可能首次识别账号，接纳它产生的新代次，其他请求换号仍会拦截。
      await readPaidStatus(current, () => { revision = paidSessionRevision.current; });
    } catch {
      // 读取失败时仅在原会话仍有效的情况下沿用本机状态。
    }
    if (current()) open(paidBoundRef.current);
  };

  /** 首页主卡入口：已绑定 → 我的资源；未绑定 → 绑定页 */
  const openPaidFlow = () => {
    const inv = invoke;
    if (!inv) {
      showToast("请在设备端安装已购资源", "error");
      return;
    }
    setPaidError(null);
    void withEntryStatus(bound => {
      void loadPaidMode();
      if (bound) {
        pushRoute("paid/dials");
        void loadPaidList(true);
      } else {
        pushRoute("paid");
      }
    });
  };
  /** 绑定态的最新值（openPaidFlow 里要读，避免闭包拿到旧 state） */
  const paidBoundRef = useRef(false);
  paidBoundRef.current = paidBound;

  const openPhotoTrial = (face: MarketFace, workId?: string) => {
    if (deviceVendor() === "vivo") return;
    // 退场中的旧作品仍挂载。只在主动打开时换实例，绑定页往返沿用原草稿。
    setTrialSession(previous => previous + 1);
    setTrialWorkId(workId);
    trialLayoutRef.current = null;
    trialAlbumRef.current = [];
    setGenPlan(null);
    setGenPlanError(null);
    setTrialFace(face);
    pushRoute("photo-trial");
  };

  const leaveDeletedPhoto = () => {
    if (currentRoute() !== "photo-trial") return;
    if (navStack.current[navStack.current.length - 2] === "photo-templates") goBackOr("photo-templates");
    else replaceRoute("photo-templates");
  };

  const openPhotoHome = () => {
    if (deviceVendor() === "vivo") return;
    photoCenter.current = null;
    pushRoute("photo-home");
  };

  const openPhotoTemplatesFlow = () => {
    if (deviceVendor() === "vivo") return;
    photoDraftsOpen.current = false;
    resetScroll("photo-templates");
    pushRoute("photo-templates");
  };

  const openDepthFlow = (opts?: { projectId?: string; openTemplates?: boolean } | unknown) => {
    const projectId =
      opts && typeof opts === "object" && "projectId" in opts && typeof (opts as { projectId?: unknown }).projectId === "string"
        ? (opts as { projectId: string }).projectId
        : "";
    const openTemplates = Boolean(
      opts && typeof opts === "object" && "openTemplates" in opts && (opts as { openTemplates?: unknown }).openTemplates === true
    );
    setCreatorCanvas(openTemplates && currentRoute() === "market/item" ? marketDetail?.screen : undefined);
    setDepthOpenId(projectId);
    setDepthOpenTemplates(!projectId && openTemplates);
    pushRoute("depth-watchface");
  };

  const openVideoFlow = (opts?: { projectId?: string; templateId?: string } | unknown) => {
    if (deviceVendor() === "vivo") {
      showToast("视频表盘仅支持小米设备", "error");
      return;
    }
    const projectId =
      opts && typeof opts === "object" && "projectId" in opts && typeof (opts as { projectId?: unknown }).projectId === "string"
        ? (opts as { projectId: string }).projectId
        : "";
    const templateId =
      opts && typeof opts === "object" && "templateId" in opts && typeof (opts as { templateId?: unknown }).templateId === "string"
        ? (opts as { templateId: string }).templateId
        : "";
    const open = () => {
      setCreatorCanvas(templateId && currentRoute() === "market/item" ? marketDetail?.screen : undefined);
      setVideoOpenId(projectId);
      setVideoOpenTemplateId(templateId);
      pushRoute("video");
    };
    if (!invoke) return open();
    setPaidError(null);
    void withEntryStatus(open);
  };

  const stopPaidOauthPoll = () => {
    const active = paidAttempt.current;
    paidAttempt.current = null;
    active?.cancel();
    setPaidBusy(false);
    setPaidChecking(false);
    setPaidOauthUrl(null);
    setPaidOauthCopied(false);
  };

  // 每次发起都有独立的取消和查询状态。旧请求不操作新一轮的计时器、页面或本机账号。
  const startPaidBinding = async (dev: boolean) => {
    const inv = invoke;
    if (!inv || paidUnbinding.current) return;
    stopPaidOauthPoll();
    setPaidBusy(true);
    setPaidError(null);
    let attempt: number | undefined;
    let unsubscribe: (() => void) | undefined;
    const cancelNative = () => {
      if (attempt !== undefined) void inv("paid_binding_cancel", { attempt }).catch(() => {});
    };
    const active: BindingAttempt = {
      cancel() {
        unsubscribe?.();
        cancelNative();
      },
    };
    paidAttempt.current = active;
    const current = () => paidAttempt.current === active && currentRoute() === "paid";
    const fail = (message: string) => {
      if (!current()) return;
      stopPaidOauthPoll();
      if (returnToCreator()) showToast(message, "error");
      else setPaidError(message);
    };
    const confirm = async () => {
      if (!current()) return;
      try {
        const status = await inv("paid_binding_confirm", { attempt }) as PaidStatus;
        if (!current()) return;
        attempt = undefined; // 本机已提交，无需再取消
        stopPaidOauthPoll();
        paidSessionRevision.current++;
        paidListGenRef.current++;
        acceptPaidStatus(status);
        void refreshPaidProductsBg();
        showToast("已绑定");
        goToList();
      } catch (err) {
        if (current()) diagReport("bind", "save_session", err);
        fail("未能保存本机登录信息，请重新绑定");
      }
    };
    try {
      // 只排队分配本机编号，重新发起无需等待旧网络请求。
      const begin = paidBeginQueue.current.then(() => current() ? inv("paid_binding_begin") : undefined);
      paidBeginQueue.current = begin.then(() => {}, () => {});
      attempt = await begin;
      if (!current()) { cancelNative(); return; }
      const deviceName = connected.current.name || null;
      if (dev) {
        await inv("paid_bind", { attempt, miUserId: "", deviceName });
        await confirm();
        return;
      }
      const { url } = await inv("paid_bind_oauth_start", { attempt, deviceName });
      if (!current()) return;
      if (!url) throw new Error("暂时无法发起爱发电授权，请稍后再试");
      setPaidOauthUrl(url);
      const startedAt = Date.now();
      let polling = false;
      let manual = false;
      const pollOnce = async (requested = false) => {
        if (!current()) return;
        if (requested) {
          manual = true;
          setPaidChecking(true);
          setPaidError(null);
        }
        // 自动和手动查询共享一次性回执，手动点击只追加结果提示。
        if (polling) return;
        if (Date.now() - startedAt > 10 * 60 * 1000) {
          diagReport("bind", "oauth_timeout", "poll deadline 600s");
          fail("授权超时，请重新点一次");
          return;
        }
        polling = true;
        try {
          const p = await inv("paid_bind_oauth_poll", { attempt });
          if (!current()) return;
          if (p?.status === "ok") await confirm();
          else if (p?.status === "error") {
            diagReport("bind", "oauth_rejected", p.message || p.status);
            fail(bindingError(p));
          } else if (manual) showToast("还没检测到授权，请在浏览器里完成后再试", "info");
        } catch (err) {
          if (!current()) return;
          if (manual) showToast(humanize(err, "bind"), "error");
          else diagReport("bind", "oauth_poll", err);
        } finally {
          polling = false;
          if (manual && current()) setPaidChecking(false);
          manual = false;
        }
      };
      active.check = () => void pollOnce(true);
      const timer = window.setInterval(() => void pollOnce(), 1500);
      const onResume = () => {
        if (document.visibilityState === "visible") void pollOnce();
      };
      document.addEventListener("visibilitychange", onResume);
      window.addEventListener("focus", onResume);
      unsubscribe = () => {
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", onResume);
        window.removeEventListener("focus", onResume);
      };
      try {
        await inv("open_external", { url });
        if (current()) showToast("请在浏览器里完成授权", "info");
      } catch (err) {
        if (current()) {
          diagReport("bind", "open_external", err);
          showToast("未能打开浏览器，请复制授权链接到浏览器打开", "error");
        }
      }
    } catch (err) {
      if (current()) fail(humanize(err, "bind"));
    }
  };
  const handlePaidOauth = () => void startPaidBinding(false);

  // 本机退出后远端回执可能还在路上，此时不能按页面上的旧账号激活订单。
  const beginOrderClaim = (confirmed: boolean) => {
    if (paidUnbinding.current) {
      showToast("正在退出，请稍后再试", "info");
      return;
    }
    if (!confirmed && !paidAfdianBound) {
      setSecondaryGuard({ kind: "order_claim" });
      return;
    }
    stopPaidOauthPoll();
    setOrderClaimOpen(true);
  };

  /**
   * 等待授权时：点一下复制图标就把授权页地址放进剪贴板。
   * navigator.clipboard 在部分 WebView 上被拒（非安全上下文 / 没给用户手势），
   * 所以再走一遍 textarea + execCommand 的老路，两条都失败才让用户长按复制。
   */
  const copyPaidOauthUrl = async () => {
    const active = paidAttempt.current;
    const url = paidOauthUrl;
    if (!url) return;
    const legacyCopy = (): boolean => {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, url.length);
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      ok = legacyCopy();
    }
    if (!active || paidAttempt.current !== active) return;
    if (ok) {
      setPaidOauthCopied(true);
      showToast("链接已复制，粘贴到浏览器打开");
      window.setTimeout(() => { if (paidAttempt.current === active) setPaidOauthCopied(false); }, 2000);
    } else {
      // 两条复制路径都没成（极少数 WebView）：别让用户以为已经复制好了
      showToast("复制没成功，请再点一次", "error");
    }
  };

  /**
   * 等待授权时：重新发起一次绑定。
   * 不做「再打开一次同一个链接」——第一次没唤起浏览器，再点同一个 Intent 注定还是失败，
   * 只会让用户以为还有救。重新发起会拿到新会话并再试一次唤起浏览器。
   */
  const restartPaidOauth = () => {
    handlePaidOauth();
  };

  const checkPaidAuthorization = () => paidAttempt.current?.check?.();

  /** 绑定方式读成 none 时：重新检测一次，不把用户卡在「暂不可用」 */
  const retryPaidMode = () => {
    setPaidError(null);
    void loadPaidMode();
    showToast("正在重新检测绑定方式", "info");
  };

  type PaidStatus = {
    bound?: boolean;
    afdian_bound?: boolean;
    display?: string | null;
    afdian_user_id?: string | null;
    afdian_name?: string | null;
    mi_user_id?: string | null;
  };

  const clearPaidDisplay = () => {
    paidAccount.current = null;
    setPaidSnapshot(null);
    writePaidDisplay(null, paidBucket);
    setPaidSnapshotStatus("idle");
    setPaidProducts([]);
    setMemberTier(null);
    setPaidLoaded(false);
  };

  const acceptPaidStatus = (st: PaidStatus) => {
    setPaidStatusKnown(true);
    const bound = !!st.bound;
    const afdianBound = bound && (st.afdian_bound ?? true);
    const account = afdianBound ? paidAccountKey(st.afdian_user_id) : null;
    if (!bound || account !== paidAccount.current) {
      paidSessionRevision.current++;
      paidListGenRef.current++;
      clearPaidDisplay();
      paidAccount.current = account;
    }
    paidBoundRef.current = bound;
    setPaidBound(bound);
    setPaidAfdianBound(afdianBound);
    setPaidDisplay(st.display ?? null);
    setPaidAfdianId(afdianBound ? st.afdian_user_id ?? "" : "");
    setPaidAfdianName(afdianBound ? st.afdian_name ?? "" : "");
    if ("mi_user_id" in st) setMiUserId(st.mi_user_id ?? "");
  };

  const readPaidStatus = async (isCurrent = () => true, onAccepted?: () => void) => {
    const inv = invoke;
    if (!inv || paidUnbinding.current) return null;
    const revision = paidSessionRevision.current;
    const st = await measurePerf("paid_status", () => catalogueRequest(inv("paid_status"))) as PaidStatus | null;
    if (!isCurrent() || revision !== paidSessionRevision.current || !st) return null;
    acceptPaidStatus(st);
    onAccepted?.();
    return st;
  };

  const applyPaidProducts = (d: PaidListResponse, bucket: string) => {
    const afdianBound = d.afdian_bound ?? (d.auth_kind !== "order_claim");
    const account = afdianBound
      ? paidAccountKey(d.afdian?.user_id) ?? paidAccount.current
      : null;
    if (account !== paidAccount.current) {
      paidSessionRevision.current++;
      clearPaidDisplay();
      paidAccount.current = account;
    }
    const products = d.products!;
    const snapshot = account ? {
      accountKey: account,
      afdianBound: true as const,
      memberTier: d.member?.tier === "top" || d.member?.tier === "basic" ? d.member.tier : null,
      memberName: d.member?.name ?? null,
      products: products.map(p => ({
        product_id: p.product_id,
        name: p.name,
        hasCreator: !!resourceCreator(p) || p.variants.some(resourceCreator),
      })),
      fullProducts: products,
      updatedAt: Date.now(),
    } : null;
    setPaidProducts(products);
    applyAfdianIdentity(d);
    setPaidSnapshot(snapshot);
    setPaidSnapshotStatus("confirmed");
    writePaidDisplay(snapshot, bucket);
    return products;
  };

  const handlePaidListError = (err: unknown) => {
    const message = String(err);
    if (message === "NOT_BOUND" || message === "登录已过期，请重新绑定") {
      acceptPaidStatus({ bound: false });
    } else {
      setPaidSnapshotStatus("error");
    }
  };

  const handlePaidBind = () => void startPaidBinding(true);

  /** 绑定页主按钮：正式（oauth）走授权页，联调（dev）直接绑 */
  const handlePaidPrimary = () => {
    if (paidMode === "oauth") {
      handlePaidOauth();
      return;
    }
    if (paidMode === "dev") {
      handlePaidBind();
      return;
    }
    if (paidMode === null) {
      // 绑定方式还没读回来（网络慢 / 刚进页面就点了）：这里以前会落进联调分支，
      // 调已关闭的 /v1/bind/dev 拿到「该接口未启用」，买家只看到「操作失败，请重试」。
      // 补读一次，让用户再点；不自动发起授权，避免误触。
      setPaidError(null);
      void loadPaidMode();
      showToast("正在读取绑定方式，请稍候再点一次", "error");
      return;
    }
    // paidMode === "none"：服务端没有开通绑定
    showToast("当前暂未开放绑定，请稍后再试", "error");
  };

  /**
   * 进绑定页统一走这里：先把绑定方式读回来，否则按钮会停在「暂不可用」。
   * replace = 就地替换当前页 —— 从「账号」页点「重新绑定」时用，这样返回键直接回设置页
   *（否则会退回那张还显示着旧账号信息的页面）。
   */
  const goPaidBindPage = (replace = false) => {
    // 安装失败的重新绑定也从当前真实路由取得来源，不能依赖按钮是否主动标记。
    const source = currentRoute();
    if (source === "paid") return;
    afterBindRef.current = source === "video" ? "video" :
      source === "depth-watchface" ? "depth" : source === "photo-trial" ? "photo" :
      source === "market/item" ? "market_detail" : null;
    setPaidError(null);
    void loadPaidMode();
    if (replace && currentRoute() === "settings/account") {
      releaseBindingModal();
      replaceRoute("paid");
      return;
    }
    pushRoute("paid");
  };

  /**
   * 退出爱发电绑定（设置 → 爱发电账号）：
   * - logout —— 只退出（回设置页，账号管理项会显示「未绑定」）；
   * - switch —— 换账号：退完直接去授权页，让用户用新的爱发电账号登录。
   */
  const doPaidUnbind = (mode: "logout" | "switch") => {
    setPaidAccountConfirm(null);
    if (paidUnbinding.current) return;
    stopPaidOauthPoll();
    const origin = navStack.current;
    paidUnbinding.current = true;
    paidSessionRevision.current++;
    paidListGenRef.current++;
    const inv = invoke;
    void (async () => {
      try {
        if (inv) await inv("paid_unbind");
      } catch {
        showToast("本机登录信息未清除，请重试退出", "error");
        return;
      } finally {
        paidUnbinding.current = false;
      }
      acceptPaidStatus({ bound: false });
      setPaidError(null);
      setPaidOauthUrl(null);
      if (origin !== navStack.current) return;
      if (mode === "switch") {
        goPaidBindPage(true);
        showToast("请用新的爱发电账号登录", "info");
        return;
      }
      // 在「账号」页退出时不必跳走：那张卡会当场变成「未绑定」
      if (currentRoute() !== "settings/account") goBackOr("main/settings");
    })();
  };

  // 离开绑定页就别再轮询了（成功/超时各自会停）；顺手清掉「绑完去视频表盘」的待办，
  // 否则用户退出绑定页后再从「安装已购资源」绑定，会被错误地带去视频页。
  useLayoutEffect(() => {
    if (currentStep === "paid_bind") return stopPaidOauthPoll;
    afterBindRef.current = null;
  }, [currentStep]);

  /**
   * 已有爱发电登录态时**不进「绑定爱发电」页**（用户要求：这张页只在第一次绑定完成后出现，
   * 之后只要 App 里还登录着就直接进「我的资源」；账号管理去设置里做）。
   * 兜住「上次退出时停在绑定页」的重启恢复这类边角入口。
   */
  useEffect(() => {
    if (currentStep !== "paid_bind" || !invoke) return;
    let alive = true;
    void (async () => {
      try {
        const st = await readPaidStatus(() => alive && currentRoute() === "paid" && !paidAttempt.current);
        if (!alive || paidAttempt.current || !st?.bound || st.afdian_bound === false) return;
        showToast("已绑定");
        goToList();
      } catch {
        /* 读不到状态就照常显示绑定页（用户还能自己点一次绑定） */
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentStep]);

  /** 设置页要显示「爱发电账号」这一项：切到设置时同步一次绑定态（本机状态，秒回） */
  useEffect(() => {
    if (!invoke || currentStep !== "main" || activeTab !== "settings") return;
    let alive = true;
    void readPaidStatus(() => alive).catch(() => {});
    return () => { alive = false; };
  }, [currentStep, activeTab]);

  const requestPaidProducts = async (isCurrent: () => boolean, retry = false) => {
    const gen = paidListGenRef.current;
    setPaidRead(gen);
    try {
      return await fetchPaidProducts(isCurrent, retry);
    } finally {
      setPaidRead(prev => prev === gen ? null : prev);
    }
  };

  const fetchPaidProducts = async (isCurrent: () => boolean, retry: boolean) => {
    const inv = invoke;
    if (!inv || paidUnbinding.current || !isCurrent()) return null;
    const { paidBucket: bucket, paidArgs } = resourceDeviceRef.current;
    const request = () => catalogueRequest(inv("paid_list", paidArgs)) as Promise<PaidListResponse | null>;
    let data: PaidListResponse | null;
    try {
      data = await request();
    } catch (err) {
      const msg = String(err);
      if (!retry || !(msg.includes("error sending request") || msg.includes("error decoding response body"))) throw err;
      await new Promise(resolve => setTimeout(resolve, 500));
      if (!isCurrent()) return null;
      data = await request();
    }
    if (!isCurrent()) return null;
    if (!Array.isArray(data?.products)) throw new Error("已购资源列表格式异常");
    if (resourceDeviceRef.current.paidBucket !== bucket) return null;
    return applyPaidProducts(data, bucket);
  };

  /** 拉取已购资源。设备画布由连接状态单独刷新。silent=true 且已有缓存时保持当前画面秒开、后台静默更新。 */
  const loadPaidList = async (silent = false): Promise<boolean> => {
    if (!invoke) return true;
    if (paidUnbinding.current) return false;
    const gen = ++paidListGenRef.current;
    paidListForeground.current = gen;
    const isCurrent = () => gen === paidListGenRef.current;
    setPaidError(null);
    if (!silent || paidProductsRef.current.length === 0) {
      setPaidLoaded(false);
    }
    try {
      return (await requestPaidProducts(isCurrent, true)) !== null;
    } catch (err) {
      if (isCurrent()) {
        handlePaidListError(err);
        if (String(err) !== "NOT_BOUND" && (!silent || paidProductsRef.current.length === 0)) {
          setPaidError(humanize(err, "paid_list"));
        }
      }
      return false;
    } finally {
      if (paidListForeground.current === gen) paidListForeground.current = null;
      if (isCurrent() || !paidBoundRef.current) setPaidLoaded(true);
    }
  };

  const refreshPaidProductsBg = async (isActive = () => true) => {
    if (!invoke || paidUnbinding.current || paidListForeground.current === paidListGenRef.current ||
        !isActive()) return null;
    const gen = ++paidListGenRef.current;
    const isCurrent = () => isActive() && gen === paidListGenRef.current;
    try {
      return await measurePerf("refreshPaidProductsBg", () => requestPaidProducts(isCurrent));
    } catch (err) {
      if (isCurrent()) handlePaidListError(err);
      return null;
    }
  };

  // 仅在从购买页返回时补拉授权。已有其他已购资源时，进集市的空列表补拉不会触发。
  const marketPurchasePending = useRef(false);
  const openMarketPurchase = (face: MarketFace) => {
    const url = face.buyUrl?.trim() || (isMarketQuickApp(face) && !resourceCreator(face) &&
      (!face.source || face.source === "own") ? paidShopUrl?.trim() || "https://afdian.com/a/Hobjl" : null);
    if (!url) return showToast("作者暂未提供购买链接", "info");
    marketPurchasePending.current = paidBound;
    void openExternal(url).catch(() => {
      marketPurchasePending.current = false;
      setFailedLink(url);
    });
  };

  useEffect(() => {
    const onReturn = () => {
      if (!marketPurchasePending.current || document.visibilityState !== "visible") return;
      marketPurchasePending.current = false;
      if (paidBoundRef.current) void refreshPaidProductsBg();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [xiaomiDeviceCode, xiaomiDeviceInfo?.firmwareVersion]);

  /**
   * 详情页「刷新授权」：重新拉一次已购列表与会员档位。
   * 认到了就提示一句（界面会自动切成「安装」）；没认到也明说，别让用户反复点。
   */
  const refreshMarketOwned = async () => {
    const inv = invoke;
    if (!inv || marketOwnedRefreshing) return;
    setMarketOwnedRefreshing(true);
    const gen = ++paidListGenRef.current;
    paidListForeground.current = gen;
    const isCurrent = () => gen === paidListGenRef.current;
    try {
      const products = await requestPaidProducts(isCurrent);
      if (!products) return;
      if (marketDetail && findOwnedPaidForMarketFace(marketDetail, products)) {
        showToast("已识别到购买记录");
      } else {
        showToast("暂未在当前爱发电账号下找到此资源的购买记录", "error");
      }
    } catch (err) {
      if (isCurrent()) {
        handlePaidListError(err);
        showToast(humanize(err, "paid_list"), "error");
      }
    } finally {
      if (paidListForeground.current === gen) paidListForeground.current = null;
      setMarketOwnedRefreshing(false);
    }
  };

  const [paidInstallReader] = useState(() => createPaidInstallReader(
    async addr => invoke?.("paid_installs_get", { addr }), setPaidInstalls,
  ));
  const refreshPaidInstalls = paidInstallReader.refresh;
  // 本机记录不依赖授权或屏幕信息，切换、断开与重连都在绘制前撤下旧记录。
  useLayoutEffect(() => {
    if (invoke) return paidInstallReader.select(infoAddr || selectedDevice.id);
  }, [paidInstallReader, selectedDevice.id, infoAddr, isDeviceConnected]);

  /**
   * 接上 / 换设备后重新认一次本机屏幕。
   * `paidScreen` 是「我的资源」匹配设备行的唯一依据：换设备后沿用它，就会拿上一台
   * 手表的屏幕去配包（也和 2026-11-12 的错发同一类）。认不出型号就留空 → 列表显示
   * 「暂不支持你的设备」，不再退而求其次。
   */
  useLayoutEffect(() => {
    const inv = invoke;
    if (!inv) return;
    setPaidScreen(null);
    setPaidScreenCheck("checking");
    if (!isDeviceConnected) return;
    let alive = true;
    void (async () => {
      try {
        const s = (await inv("paid_device_screen", {
          model: roundScreenModel || connected.current.model || "",
          addr: connected.current.addr || null,
          device: roundScreenModel ? null : connected.current.name || null
        })) as { screen?: [number, number] | null } | null;
        if (alive) {
          setPaidScreen(s?.screen ?? null);
          setPaidScreenCheck("ready");
        }
      } catch {
        if (alive) setPaidScreenCheck("failed");
      }
    })();
    return () => {
      alive = false;
    };
  }, [invoke, isDeviceConnected, infoAddr, roundScreenModel, screenRetry]);

  // ================= 集市（免费表盘） =================

  const facePager = useMarketPager();
  const appPager = useMarketPager();
  // 账号只参与内存中的请求判定。同档位换号也要撤回旧分页和在途响应。
  const marketAccount = paidAccount.current ?? (paidBound ? "order" : null);
  const marketScope = JSON.stringify([resourceBucket, memberTier, marketAccount]);
  const marketScopeRef = useRef(marketScope);
  marketScopeRef.current = marketScope;
  const marketScreenReads = useRef(new Map<string, Promise<[number, number] | null>>());
  const marketListRequest = useRef(0);
  const marketAppsRequest = useRef(0);
  const marketAppsCacheKey = useRef("");
  const marketAppsPendingKey = useRef("");

  /**
   * 拉集市列表。过滤口径 = **当前设备**：优先已连接的那台，否则用设备列表里选中的那台。
   * 型号认不出时不带画布参数。同设备在途请求自动复用，避免冷启动刚发出的请求被进集市打断重发。
   */
  const marketInflightKeyRef = useRef<string | null>(null);
  const pagedFacesKey = useRef<string | null>(null);
  const pagedAppsKey = useRef<string | null>(null);
  const { queryMarketScreen, loadMarket, refreshMarketUpdatesBg, loadMarketApps } = createMarketLoaders({
    selectedDevice, isDeviceConnected, connected, deviceVendor: () => deviceVendor(), connectToken,
    resourceModel, resourceFirmware, resourceCode, roundScreenModel, resourceBucket, memberTier,
    marketScope, marketScopeRef, getMarketBucket: () => marketBucket, marketScreenReads,
    marketListRequest, marketAppsRequest, marketAppsCacheKey, marketAppsPendingKey,
    marketInflightKeyRef, pagedFacesKey, pagedAppsKey, facePager, appPager,
    marketFaces, marketLoaded, marketApps, marketAppsLoaded,
    setMarketFaces, setMarketBanners, setMarketLoaded, setMarketLoading, setMarketError,
    setMarketDetail, setMarketScreen, setMarketNinePro, setMarketDeviceCode, setMarketRevision,
    setFaceSnapshot, setAppSnapshot, setMarketApps, setAppCatalogue, setMarketAppsLoaded,
    setMarketAppsLoading, setMarketAppsError,
  });

  const openMarketPage = (page: Omit<MarketPage, "session" | "scrollKey">) => {
    const depth = navStack.current.length + 1;
    const route = "market/" + page.kind;
    const last = marketPages.current.get(depth - 1);
    if (currentRoute() === route && last?.code === page.code && last?.channel === page.channel) return;
    const scrollKey = route + "/" + depth;
    resetScroll(scrollKey);
    marketPages.current.set(depth, { ...page, session: {}, scrollKey });
    pushRoute(route);
  };

  const editorFor = (kind: "app" | "dial", id: string) => {
    const addr = connected.current.addr;
    return addr && isDeviceConnected ? readLink(linkKey(addr, kind, id)) : null;
  };
  const appRequirements = useMemo(() => indexAppRequirements(paidProducts, marketApps), [paidProducts, marketApps]);
  const requiredPluginForApp = (packageName: string) => appRequirements.get(packageName) ?? null;
  const openRequiredAppPlugin = async (app: { packageName: string; name?: string }, req: AppRequirement) => {
    const addr = connected.current.addr;
    if (!addr || !isActiveConnection(addr)) return;
    const link = await requiredFlow.prepare(req.plugin, app.name || req.appName, addr, true);
    if (!link || !isActiveConnection(addr)) return;
    writeLink(linkKey(addr, "app", app.packageName), link);
    openPluginRun(link.localId);
  };
  const openLinkedEditor = async (link: PluginLink) => {
    const origin = navStack.current;
    const addr = connected.current.addr;
    const list = await fetchInstalledPlugins().catch(() => null);
    if (origin !== navStack.current) return;
    if (!list) { showToast("无法读取插件列表，请稍后重试", "error"); return; }
    if (!addr || !isActiveConnection(addr)) return;
    const plugin = list.find(p => p.pluginId === link.localId);
    if (plugin?.enabled && !plugin.blocked && plugin.packageSha256?.toLowerCase() === link.digest.toLowerCase()) {
      openPluginRun(link.localId);
    } else {
      openMarketPluginDetail(link.marketId, plugin?.pluginId);
    }
  };
  const finishRequired = (addr: string, name: string, link: PluginLink, supplement = false) => {
    closeInstallSheet();
    if (supplement) {
      showToast("本体已安装，请在配套插件中继续传入素材", "info");
      if (isActiveConnection(addr)) void openLinkedEditor(link);
    } else if (isActiveConnection(addr)) openMarketPluginDetail(link.marketId, link.localId, name);
    else showToast("作品已安装，可在「集市」的「插件」中继续操作", "success");
  };

  const paidSupplement = usePaidSupplement(selectedDevice.id, isActiveConnection);
  const companionDevice = useRef<{ deviceId: string; resourceId: string; variantId?: string } | null>(null);
  useEffect(() => subscribeTwoStageInstallState(() => {
    const stage = getTwoStageInstallState();
    const pending = companionDevice.current;
    if (pending && stage?.phase === "completed" && stage.deliveryMode === "companion" && pending.resourceId === stage.resourceId) {
      completeSupplement(pending.deviceId, pending.resourceId, pending.variantId);
      companionDevice.current = null;
    }
  }), []);

  const refreshCanopusInstalls = useRef(() => {});
  refreshCanopusInstalls.current = () => {
    pagedAppsKey.current = null;
    void loadMarketApps(true);
    if (paidBound) void refreshPaidProductsBg();
  };

  const checkRuntime = async (addr: string, pack: boolean, component?: MarketFace["officialComponent"], minReq?: RuntimeMinRequirement) => {
    let reply: unknown;
    try {
      reply = await invoke?.("resource_runtime", { deviceAddr: addr });
    } catch {
      throw new RuntimeProblem("canopus_read_failed");
    }
    if (!isActiveConnection(addr)) throw new Error("请重新连接原来的设备");
    return requireRuntime(reply, pack, component, minReq);
  };

  // 安装记录只用于避免重复推荐，继续安装仍需手环重新确认运行状态。
  const knownCanopus = (addr: string, manager?: MarketFace) => {
    if (readResourceRecords(addr).some(row => row.officialComponent === "canopus" || row.id === "official-canopus")) return true;
    const snapshot = readDeviceSnapshot(addr);
    const ids = (infoAddr === addr && confirmedDialIds) || new Set(snapshot?.dials.map(d => d.id));
    const installed = (face: MarketFace) => face.officialComponent?.component === "canopus" &&
      !!face.watchfaceId && ids.has(face.watchfaceId);
    return !!(manager && installed(manager)) || marketApps.some(installed) || marketFaces.some(installed);
  };

  const resourceQueue = resourceTask && resourceTask.addr === infoAddr &&
    customInstallTaskRef.current?.runtimeScope?.addr === infoAddr ? resourceTask.status : null;
  const runtimeScope: RuntimeScope = {
    connection: connectToken.current,
    addr: infoAddr || "", code: xiaomiDeviceCode || "", firmware: resourceFirmware || "",
    hardware: [xiaomiDeviceInfo?.model, xiaomiDeviceInfo?.productDevice].join("/"),
    page: navStack.current,
    work: currentStep === "market_detail" && marketDetail ? faceKey(marketDetail) + "/" + marketDetail.variantId : "",
  };
  const liveRuntimeScope = useRef(runtimeScope);
  liveRuntimeScope.current = runtimeScope;
  const validRuntimeScope = (scope: RuntimeScope) => isActiveConnection(scope.addr) &&
    scope.connection === connectToken.current && scope.page === navStack.current && sameRuntimeScope(scope, liveRuntimeScope.current);
  const closeRuntimeSetup = () => {
    if (marketTarget.current?.setup) marketTarget.current = null;
    setRuntimeSetup(null);
    setRuntimeOffer(null);
  };
  const expireRuntimeSetup = () => {
    closeRuntimeSetup();
    if (nativeInstallAsk?.setup) setNativeInstallAsk(null);
    showToast("设备或作品已变更，请重新选择要安装的作品", "info");
  };
  const prepareRuntime = (setup: RuntimeSetup) => {
    if (!validRuntimeScope(setup.scope)) return expireRuntimeSetup();
    setRuntimeOffer(null);
    setRuntimeSetup(setup.reason === "canopus_missing_or_inactive" && knownCanopus(setup.scope.addr)
      ? { ...setup, reason: "canopus_activation_required" } : setup);
  };
  useEffect(() => {
    if (runtimeSetup && !validRuntimeScope(runtimeSetup.scope)) expireRuntimeSetup();
  }, [runtimeSetup, runtimeScope.connection, runtimeScope.addr, runtimeScope.code, runtimeScope.hardware, runtimeScope.firmware, runtimeScope.page, runtimeScope.work]);
  const queryRuntimeOffer = () => {
    if (!runtimeSetup || runtimeSetup.installed || !validRuntimeScope(runtimeSetup.scope)) return;
    const component = neededComponent(runtimeSetup.reason);
    if (!component) return;
    let canceled = false;
    void resolveBundle([{ type: "resource", collection: "market", id: "official-" + component, mode: "required" }])
      .then(reply => matchOfficialComponent(reply, component, xiaomiDeviceInfo, runtimeSetup.minReq))
      .catch(() => ({ state: "failed" } as const))
      .then(offer => {
        if (canceled || !validRuntimeScope(runtimeSetup.scope)) return;
        if (runtimeSetup.reason === "canopus_missing_or_inactive" && offer.state === "ready" &&
            knownCanopus(runtimeSetup.scope.addr, offer.face)) {
          setRuntimeSetup(prev => prev === runtimeSetup ? { ...prev, reason: "canopus_activation_required" } : prev);
          return;
        }
        setRuntimeOffer(offer);
      });
    return () => { canceled = true; };
  };
  useEffect(queryRuntimeOffer, [runtimeSetup]);
  const resumeRuntime = () => {
    if (!runtimeSetup || installBusyRef.current) return;
    if (!validRuntimeScope(runtimeSetup.scope)) return expireRuntimeSetup();
    const { resume } = runtimeSetup;
    closeRuntimeSetup();
    resume();
  };
  const installRuntime = () => {
    if (!runtimeSetup || runtimeSetup.installed || runtimeOffer?.state !== "ready" || installBusyRef.current ||
        neededComponent(runtimeSetup.reason) !== runtimeOffer.face.officialComponent?.component) return;
    if (!validRuntimeScope(runtimeSetup.scope)) return expireRuntimeSetup();
    startMarketInstall(runtimeOffer.face, false, false, undefined, runtimeSetup);
  };

  const nativeGuide = (name: string, profile?: ReturnType<typeof resourceProfile>) => ({
    name,
    steps: [
      { title: "在手环上激活", desc: profile?.activation || "请在对应表盘上点击激活，按提示完成设置。" },
      ...((profile?.entries?.[0] || profile?.verification) ? [{ title: "使用作品", desc: profile.entries?.[0] || profile.verification! }] : []),
      ...(profile?.restart ? [{ title: "重启后", desc: profile.restart }] : []),
    ],
  });

  const packNotice = (themeId?: string | null) =>
    themeId && readDeviceSnapshot(selectedDevice.id)?.packs?.some(p => p.themeId === themeId)
      ? "设备上已有同编号主题，导入会覆盖原有素材。" + packUpdateGuide
      : "请确认资源包来自可信来源。";

  const trialPackNotice = ({ face, manifest }: TrialSelection, files: MarketTrialFile[]) => {
    const profile = resourceProfile(face);
    const trialProfile = manifest.ext?.resourceProfile;
    const themeIds = new Set(files.map(file => file.appPackage));
    const overwrite = profile?.trialOverwrite || trialProfile?.trialOverwrite ||
      files.some(file => file.idRelation === "same_package_overwrite" || file.idRelation === "same_id_overwrite" ||
        file.appPackage === profile?.themeId || file.appPackage === trialProfile?.themeId || file.appPackage === resourcePackage(face)) ||
      readDeviceSnapshot(selectedDevice.id)?.packs?.some(pack => themeIds.has(pack.themeId)) ||
      readResourceRecords(selectedDevice.id).some(row => row.kind === "resource_pack" && row.themeId && themeIds.has(row.themeId));
    return overwrite
      ? "导入试用版会覆盖设备上同编号的正式主题。请先" + packUpdateGuide + "如需恢复，请重新导入正式版并重载。"
      : "请确认资源包来自可信来源。";
  };

  const showDeviceGuide = (
    name: string, pack: boolean, detail?: string, reboot = false,
    partialTrial?: { completed: number; total: number },
  ) => {
    setInstalledNativeGuide({
      name,
      status: partialTrial
        ? `已安装 ${partialTrial.completed}/${partialTrial.total} 个模块，请先重启手环`
        : pack ? "资源包已导入" : reboot ? rebootNotice : "模块已安装",
      steps: pack ? [
        { title: "在手环应用主题", desc: packReloadGuide },
      ] : [
        reboot ? { title: "请重启手环并重新激活", desc: "切到 Canopus 表盘点 Run，重连后在设备页重新检测。" }
          : { title: "检查模块是否启用", desc: "在手环的 Canopus 管理器查看模块。若提示重启，请重启并重新激活，再检查启用状态。" },
        ...(partialTrial ? [{
          title: "继续安装剩余模块",
          desc: `回到作品详情页，打开试用版，勾选剩余 ${partialTrial.total - partialTrial.completed} 个模块继续安装。`,
        }] : []),
        ...(!reboot && detail ? [{ title: "使用作品", desc: detail }] : []),
      ],
    });
  };

  // 收到设备成功确认后立即更新本机状态，后台再校准。多包表盘仍按实际完成的包逐项核对。
  const markPaidResourceUpdated = (id: string, variantId: string) => {
    setPaidProducts(prev => prev.map(p => p.product_id !== id ? p : {
      ...p, variants: p.variants.map(v => v.variant_id !== variantId ? v : {
        ...v, installed: true, installed_version: v.latest_version, has_update: false,
      }),
    }));
  };

  const queueDeviceResource = async (
    request: Parameters<typeof enqueueCanopusModuleInstall>[0],
    item: Parameters<typeof recordResource>[1], required?: ResourcePluginExt["requiredPlugin"],
    setup?: RuntimeSetup,
  ) => {
    const { name, deviceAddr: addr, resourceId } = request;
    if (installBusyRef.current || !isActiveConnection(addr)) return;
    const pack = request.packageKind === "resource_pack";
    let confirmed = !pack;
    let confirmedId: string | undefined;
    let reboot = false;
    let editor: PluginLink | null = null;
    if (required) {
      installBusyRef.current = true;
      try {
        editor = await requiredFlow.prepare(required, name, addr, !item.ext?.paidSupplement && resourceProfile(item)?.installMode === "supplement");
        if (!editor || !isActiveConnection(addr)) return;
      } catch (err) {
        showToast(humanize(err, "install"), "error");
        return;
      } finally { installBusyRef.current = false; }
    }
    await runInstallTask({
      runtimeScope, setup, name, kind: pack ? "pack" : "module", localFile: request.source === "local",
      updateKey: request.source + ":" + resourceId,
      run: async (_, scope = runtimeScope) => {
        if (!isActiveConnection(addr)) throw new Error("请重新连接原来的设备");
        if (pack && !request.themeId) throw new Error("缺少主题编号，请刷新作品后重试");
        setProgressPhase(pack ? "正在检查主题引擎…" : "正在检查 Canopus…");
        await checkRuntime(addr, pack, item.officialComponent, request.source === "local" ? undefined :
          extractRuntimeMinRequirement(item.ext, request.packageKind));
        if (!validRuntimeScope(scope)) throw new Error("设备或作品已变更，请重新选择");
        if (request.source === "paid") {
          const product = paidProductsRef.current.find(p => p.product_id === resourceId);
          const variant = product && paidFirmwareMatch(product)?.variant;
          if (!product || !variant || variant.variant_id !== request.variantId) throw new Error(missingPurchase);
          if (paidVariantPaused(paidProductsRef.current, resourceId, variant)) throw new Error(paidMaintenanceNotice);
        }
        const { result, terminal } = await waitForPluginQueueTask(
          () => {
            const approved = confirmed;
            confirmed = false;
            return enqueueCanopusModuleInstall(request, approved);
          }, res => res.ok ? res.taskId : null, {
            ...watchResourceQueue(addr), resourcePack: pack,
            onProgress: ratio => {
              installBeat.current = Date.now();
              setInstallProgress(Math.round(ratio * 100));
              setProgressPhase(pack ? packPhase(ratio) : "正在传输模块…");
            },
          });
        if (!result) throw new Error(unknownInstall);
        if (result.taskId && !terminal?.unconfirmed) dismissStandalonePluginQueueTask(result.taskId);
        if (pack && terminal?.resumable === true && !terminal.unconfirmed) throw new InterruptedPack();
        if (!result.ok || !terminal?.ok) throw new Error(terminal?.message || (result.ok ? "未收到设备确认，请先查看设备上的记录" : result.message));
        confirmedId = pack ? terminal.themeId || request.themeId : terminal.moduleId;
        reboot = terminal.rebootRequired === true;
      },
      errorMessage: err => customInstallError(err,
        guideUpgrade(err) || purchaseIssue(err, paidAfdianBound) || pluginErrorText(err, "资源安装未完成，请重新打开作品后再试")),
      onSuccess: async () => {
        const row = recordResource(selectedDevice.id, item, resourceId, name, confirmedId);
        if (request.source === "paid" && item.ext?.paidSupplement) {
          closeInstallSheet();
          if (request.variantId) markPaidResourceUpdated(resourceId, request.variantId);
          refreshCanopusInstalls.current();
          if (!row) { showToast("本体已装，无法保存补传记录", "error"); return; }
          if (await paidSupplement.transfer(row, reboot)) await item.ext[afterBundleRoot]?.();
          return;
        }
        if (setup) {
          closeInstallSheet();
          setRuntimeSetup(prev => prev === setup ? { ...setup, installed: reboot ? "reboot" : "corona" } : prev);
        } else showDeviceGuide(name, pack, resourceProfile(item)?.entries?.[0] || resourceProfile(item)?.verification, reboot);
        if (!isActiveConnection(addr)) return;
        if (request.source === "free") {
          const mark = (f: MarketFace) => f.id === resourceId && f.variantId === request.variantId
            ? { ...f, installed: true, has_update: false } : f;
          setMarketApps(prev => prev.map(mark));
          setMarketDetail(prev => prev && mark(prev));
        } else if (request.source === "paid" && request.variantId) {
          markPaidResourceUpdated(resourceId, request.variantId);
        }
        refreshCanopusInstalls.current();
        if (!reboot) await item.ext?.[afterBundleRoot]?.();
        if (editor && !reboot) finishRequired(addr, name, editor, resourceProfile(item)?.installMode === "supplement");
      },
    });
  };

  const openPluginManage = () => {
    pushRoute("plugin/installed");
  };

  const [pluginContext, setPluginContext] = useState<{ marketId?: string; installedResourceName?: string }>({});
  const pluginPages = useRef(new Map<number, { id: string | null; context: typeof pluginContext }>());
  const pushPluginPage = (route: "plugin/run" | "plugin/detail", id: string | null, context: typeof pluginContext) => {
    const depth = navStack.current.length;
    const parent = pluginPages.current.get(depth);
    // 集市详情可能直到加载完本地清单、点运行时才知道插件 ID。
    if (route === "plugin/run" && currentRoute() === "plugin/detail" && parent && !parent.id) parent.id = id;
    const targetDepth = currentRoute() === route ? depth : depth + 1;
    pluginPages.current.set(targetDepth, { id, context });
    setPluginContext(context);
    setActivePluginId(id);
    pushRoute(route);
  };
  const openMarketPluginDetail = (marketId: string, localId?: string, installedResourceName?: string) => {
    pushPluginPage("plugin/detail", localId ?? null, { marketId, installedResourceName });
  };

  const openPluginDetail = (pluginId: string) => {
    pushPluginPage("plugin/detail", pluginId, {});
  };

  const openPluginRun = (pluginId: string) => {
    pushPluginPage("plugin/run", pluginId, pluginContext);
  };

  const leaveUninstalledPlugin = (pluginId: string) => {
    const stack = navStack.current;
    let depth = stack.length;
    while (depth && (stack[depth - 1] === "plugin/run" || stack[depth - 1] === "plugin/detail")) {
      const page = pluginPages.current.get(depth);
      if (!page) break;
      const matches = page.id ? page.id === pluginId : page.context === pluginContext;
      if (!matches) break;
      pluginPages.current.delete(depth);
      depth--;
    }
    if (depth === stack.length) return;
    if (!depth) return resetStackTo("plugin/installed", undefined, "back");
    const parent = pluginPages.current.get(depth);
    if (parent && (stack[depth - 1] === "plugin/run" || stack[depth - 1] === "plugin/detail")) {
      setActivePluginId(parent.id);
      setPluginContext(parent.context);
    }
    navStack.current = stack.slice(0, depth);
    navigation.back(stack.length - depth);
    applyRoute(currentRoute(), "back");
  };

  const paidMarketKey = [
    isDeviceConnected ? "on" : "off",
    selectedDevice.id ?? "-",
    selectedDevice.brand ?? "-",
    connected.current.model ?? "-",
    connected.current.name ?? "-",
    xiaomiDeviceCode ?? "-",
    resourceBucket,
  ].join("|");

  // Revalidate metadata on entry and whenever either catalogue observes a new revision.
  const inDiscovery = activeTab === "market" && (currentStep === "main" || !!marketSubPage);
  useEffect(() => {
    if (!inDiscovery || !invoke) return;
    let cancelled = false;
    let request = 0;
    const inv = invoke;
    const refresh = async () => {
      const id = ++request;
      const screen = await queryMarketScreen(inv).catch(() => null);
      if (cancelled) return;
      const home: MarketHome | null = await inv("market_v2_home", {
        vendor: deviceVendor(), deviceCode: resourceCode, model: resourceModel,
        deviceFirmware: resourceFirmware, device: connected.current.name || selectedDevice.name,
        addr: connected.current.addr || selectedDevice.id, w: screen?.[0], h: screen?.[1],
      }).catch(() => null);
      if (cancelled || id !== request || marketScopeRef.current !== marketScope) return;
      setMarketHome(home);
      const revision = home?.configRevision;
      if (revision == null) return;
      const visible = () => !cancelled && id === request && marketScopeRef.current === marketScope;
      if (readMarketFacesCache(resourceBucket)?.configRevision !== revision) void facePager.refresh(visible);
      if (readMarketAppsCache(resourceBucket)?.configRevision !== revision) void appPager.refresh(visible);
    };
    void refresh();
    const resume = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", resume);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", resume); };
  }, [inDiscovery, marketScope, marketRevision]);

  const marketViewRequest = useRef<{ device: string; tier: typeof memberTier } | null>(null);
  const marketTabActiveRef = useRef(false);
  /** 离开集市分类后记下状态，下次再进入要重新拉一次列表 */
  useEffect(() => {
    if (activeTab !== "market") marketTabActiveRef.current = false;
  }, [activeTab]);

  /** 进集市、切设备（连接状态或选中设备变了）都刷新一次；会员档位到手后也要重算价格 */
  useEffect(() => {
    if (currentStep !== "main" || activeTab !== "market") return;
    const enteredMarket = !marketTabActiveRef.current;
    marketTabActiveRef.current = true;
    // Only actual tab re-entry revalidates the paged catalogues. Returning from
    // details or switching categories keeps the existing order and scroll position.
    if (enteredMarket) {
      const visible = () => marketTabActiveRef.current && marketScopeRef.current === marketScope;
      if (pagedFacesKey.current === marketScope) void facePager.refresh(visible);
      if (pagedAppsKey.current === marketScope) void appPager.refresh(visible);
    }
    const curBucketKey = resourceBucket;
    if (!marketAppsLoading && (enteredMarket || !marketAppsLoaded || marketAppsError || marketAppsCacheKey.current !== marketScope)) {
      void loadMarketApps(marketApps.length > 0 && !marketAppsError);
    }
    const previous = marketViewRequest.current;
    const deviceChanged = previous !== null && previous.device !== paidMarketKey;
    if (enteredMarket || !previous || deviceChanged || previous.tier !== memberTier || marketError) {
      marketViewRequest.current = { device: paidMarketKey, tier: memberTier };
      let hasCachedFaces = !deviceChanged && marketFaces.length > 0;
      if (deviceChanged || !hasCachedFaces) {
        const cachedFaces = readMarketFacesCache(curBucketKey);
        if (cachedFaces) {
          setFaceSnapshot(cachedFaces.snapshot);
          setMarketFaces(cachedFaces.faces);
          setMarketBanners(cachedFaces.banners);
          setMarketScreen(cachedFaces.screen);
          setMarketNinePro(cachedFaces.ninePro);
          setMarketDeviceCode(cachedFaces.deviceCode);
          setMarketLoaded(true);
          hasCachedFaces = cachedFaces.faces.length > 0;
        }
      }
      const silent = !marketError && hasCachedFaces;
      void loadMarket(silent);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, activeTab, paidMarketKey, memberTier, marketMode]);

  // 集市快应用列表先显示本机记录。实装状态独立查询，写入结束后也能补拉。
  useEffect(() => {
    const addr = connected.current.addr;
    if ((currentStep === "market_updates" || (currentStep === "main" && activeTab === "market")) &&
        isDeviceConnected && addr && !deviceBusy.current && installSheetPhase !== "installing") {
      // 集市与设备页共用在途读取，不能在进入精选时撤掉同一连接的已确认清单。
      void refreshQuickApps(addr);
      if (liveDialsAddr !== addr) void refreshDials(addr);
    }
  }, [currentStep, activeTab, marketChannel, isDeviceConnected, connected.current.addr, installSheetPhase]);

  // 详情页也要重取服务端为当前固件选出的设备行；快应用详情页按手表实装清单刷新已安装状态。
  useEffect(() => {
    if (currentStep !== "market_detail" || !marketDetail) return;
    if (isFirmwareBound(marketDetail)) void loadMarketApps(true);
    const addr = connected.current.addr;
    if (isMarketQuickApp(marketDetail) && isDeviceConnected && addr && !deviceBusy.current) {
      void refreshQuickApps(addr);
    } else if (marketUsesDial(marketDetail) && isDeviceConnected && addr && liveDialsAddr !== addr && !deviceBusy.current) {
      void refreshDials(addr);
    }
  }, [currentStep, marketDetail?.id, isDeviceConnected, selectedDevice.id, xiaomiDeviceInfo]);

  /**
   * 已绑定用户进集市时，已购列表为空就静默补拉一次：
   * 卡片「已解锁」、会员价和详情页「安装」都靠它。
   * 每个「进集市」周期只试一次（失败不重试），离开集市再进来才允许重试。
   */
  const marketPaidBootstrapRef = useRef(false);
  useEffect(() => {
    if (activeTab !== "market") {
      marketPaidBootstrapRef.current = false;
      return;
    }
    if (!paidBound || paidProducts.length > 0) return;
    if (marketPaidBootstrapRef.current) return;
    marketPaidBootstrapRef.current = true;
    void refreshPaidProductsBg();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, paidBound, paidProducts.length]);

  /**
   * 进「我的资源」时按**当前设备**重拉一次集市列表（卡片封面、点卡片看详情都复用集市数据）。
   *
   * 为什么不能只在列表为空时补一次：`market_list` 是按设备画布（w/h）过滤的，
   * 212 设备下拿到的列表里没有 432 的封面 —— 换设备后沿用旧列表，卡片左边就会
   * 一直显示上一台设备的预览图（2026-12-01 用户报的「切设备后预览图不刷新」）。
   * 这里用「设备标识」当钥匙：进页面时设备没变就不重复拉，一变就立刻换一批。
   */
  const paidMarketBootstrapRef = useRef<string | null>(null);
  useEffect(() => {
    if (currentStep !== "paid_dials") {
      paidMarketBootstrapRef.current = null;
      return;
    }
    if (marketLoading) return;
    if (paidMarketBootstrapRef.current === paidMarketKey) return;
    paidMarketBootstrapRef.current = paidMarketKey;
    void loadMarket(true);
    void loadMarketApps(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, marketLoading, paidMarketKey]);

  const [marketBucket, setMarketBucket] = useState(bootBucket);
  const previousMarketAccount = useRef(marketAccount);
  useLayoutEffect(() => {
    const accountChanged = previousMarketAccount.current !== marketAccount;
    if (!invoke || (!accountChanged && marketBucket === resourceBucket)) return;
    previousMarketAccount.current = marketAccount;
    if (accountChanged) invalidateMarketCatalogue();
    setMarketBucket(resourceBucket);
    setResourceHistory(null);
    setMarketDetail(prev => prev ? {
      ...prev, latestChangelog: null, installed: false, has_update: false,
      hasTrial: false, trialSummary: undefined, trialUpdate: false, trialNeedsCheck: false,
    } : prev);
    // 切换设备/固件时撤掉上个设备的在途请求和内存列表，避免慢响应覆盖当前设备。
    marketListRequest.current++;
    marketAppsRequest.current++;
    marketInflightKeyRef.current = null;
    marketAppsPendingKey.current = marketAppsCacheKey.current = "";
    pagedFacesKey.current = pagedAppsKey.current = null;
    const faces = accountChanged ? null : readMarketFacesCache(resourceBucket);
    const apps = accountChanged ? null : readMarketAppsCache(resourceBucket);
    setFaceSnapshot(faces?.snapshot);
    setAppSnapshot(apps?.snapshot);
    setMarketFaces(faces?.faces ?? []);
    setMarketBanners(faces?.banners ?? []);
    setMarketScreen(faces?.screen ?? apps?.screen ?? null);
    setMarketNinePro(faces?.ninePro ?? false);
    setMarketDeviceCode(faces?.deviceCode ?? resourceCode);
    setMarketLoaded(!!faces);
    setMarketLoading(false);
    setMarketError(null);
    setMarketAppsError(null);
    setMarketApps(apps?.apps ?? []);
    setAppCatalogue({ hasCanopusModules: apps?.hasCanopusModules, hasResourcePacks: apps?.hasResourcePacks });
    setMarketAppsLoaded(!!apps);
    setMarketAppsLoading(false);
    void loadMarket(!accountChanged);
    void loadMarketApps(!accountChanged);
    setMarketHome(null);
    setMarketRevision(undefined);
  }, [resourceBucket, marketAccount]);

  // 账号、设备地址和目录快照只用于本机隔离，不发送给排序服务。
  const orderDevice = isDeviceConnected ? connected.current.name || undefined : undefined;
  const previewUnconnected = resourceVendor === "xiaomi" && !isDeviceConnected && !connected.current.addr &&
    !resourceCode && !resourceModel && !selectedDevice.id && !selectedDevice.name;
  const catalogueRevision = Math.max(marketRevision ?? 0, marketHome?.configRevision ?? 0);
  const orderScope = useMemo(() => createOrderScope({
    vendor: resourceVendor, model: resourceModel || undefined, device: orderDevice,
    member: memberTier ?? undefined, deviceCode: resourceCode ?? undefined,
    deviceFirmware: resourceFirmware ?? undefined, previewUnconnected: previewUnconnected || undefined,
    w: marketScreen?.[0], h: marketScreen?.[1],
  }, catalogueRevision), [marketScope, catalogueRevision, orderDevice,
    previewUnconnected, marketScreen?.[0], marketScreen?.[1]]);
  const marketOrdering = {
    scope: orderScope,
    faceSnapshot, appSnapshot,
    ready: !!invoke && marketBucket === resourceBucket && previousMarketAccount.current === marketAccount,
    discovery: inDiscovery,
  };

  const previousMarketTier = useRef(memberTier);
  useLayoutEffect(() => {
    if (invoke) syncMarketTier(previousMarketTier, memberTier, loadMarket, loadMarketApps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberTier]);

  const lastPaidBucket = useRef(bootPaidBucket);
  useLayoutEffect(() => {
    // 换设备时先等集市画布和代号切换完成，避免把上一台的尺寸带入新请求。
    if (!invoke || marketBucket !== resourceBucket || lastPaidBucket.current === paidBucket) return;
    lastPaidBucket.current = paidBucket;
    const snapshot = readPaidDisplay(paidBucket);
    const products = snapshot?.accountKey === paidAccount.current ? snapshot?.fullProducts : undefined;
    setPaidProducts(products ?? []);
    setPaidSnapshotStatus(snapshot ? "cached" : "idle");
    setPaidLoaded(!!products);
    paidListGenRef.current++;
    if (paidBoundRef.current) void loadPaidList(!!products);
  }, [marketBucket, resourceBucket, paidBucket]);

  /** 照片表盘页与「我的资源」同一套设备钥匙：换设备立刻按新画布重拉集市 */
  const photoTemplatesBootstrapRef = useRef<string | null>(null);
  const [photoRetry, setPhotoRetry] = useState(false);
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const photoReady = !invoke || paidStatusKnown && (!paidBound || paidSnapshotStatus === "confirmed");
  const inPhotoCatalog = currentStep === "photo_home" || currentStep === "photo_templates";
  // 跨页面的已购刷新可能被切设备、账号或另一轮刷新取代。即使没有回调也必须能重新确认。
  useEffect(() => {
    setPhotoRetry(false);
    if (!inPhotoCatalog || photoReady) return;
    const timer = setTimeout(() => setPhotoRetry(true), 12000);
    return () => clearTimeout(timer);
  }, [inPhotoCatalog, photoReady, paidMarketKey, photoAttempt]);
  const retryPhotoAccess = async () => {
    setPhotoRetry(false);
    setPhotoAttempt(n => n + 1);
    if (!paidStatusKnown) {
      setPaidSnapshotStatus("idle");
      const status = await readPaidStatus().catch(() => null);
      if (!status) { setPhotoRetry(true); return null; }
      // 首次识别为已绑定时，下面的入口副作用负责拉取清单。
      if (!paidBound) return null;
    }
    return paidBoundRef.current ? refreshPaidProductsBg() : null;
  };
  useEffect(() => {
    if ((currentStep !== "photo_home" && currentStep !== "photo_templates") || deviceVendor() === "vivo") {
      photoTemplatesBootstrapRef.current = null;
      return;
    }
    const key = paidMarketKey + ":" + paidBound;
    if (photoTemplatesBootstrapRef.current === key) return;
    photoTemplatesBootstrapRef.current = key;
    void loadMarket(marketFaces.length > 0);
    if (paidBound) void refreshPaidProductsBg();
    else if (invoke && !paidStatusKnown) {
      const revision = paidSessionRevision.current;
      void readPaidStatus().catch(() => null).then(status => {
        if (!status && revision === paidSessionRevision.current) setPaidSnapshotStatus("error");
      });
    }
    const addr = connected.current.addr;
    if (isDeviceConnected && addr && !dialsLoading) void refreshDials(addr, false, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, paidMarketKey, paidBound, isDeviceConnected, dials.length]);

  /** 点表盘卡 → 详情页（详情对象在内存里；重启后回到集市列表） */
  const openMarketFaceNow = (face: MarketFace) => {
    closeMarketFilters();
    const depth = navStack.current.length;
    const current = marketDetailHistory.current.get(depth);
    if (current && faceKey(current.face) === faceKey(face)) return;
    const page = { depth: depth + 1, scrollKey: `market/item/${depth + 1}` };
    marketDetailHistory.current.set(page.depth, { page, face });
    navigationTiming.current = { route: "market/item", end: startPerf("openMarketFace") };
    pushRoute("market/item");
  };
  // Keep retained market cards stable while using the current navigation state.
  const openMarketFaceRef = useRef(openMarketFaceNow);
  useLayoutEffect(() => { openMarketFaceRef.current = openMarketFaceNow; });
  const openMarketFace = useCallback((face: MarketFace) => openMarketFaceRef.current(face), []);


  /** 点 Banner：配了链接就去浏览器，没配就去付费表盘页 */
  const openMarketBanner = (e: React.MouseEvent, banner: MarketBanner) => {
    if (banner.linkUrl) {
      openLink(e, banner.linkUrl);
      return;
    }
    openPaidFlow();
  };

  /**
   * 升起全站统一的安装浮层。
   * 不再跳转全屏安装页：正停在安装确认页时先退回它之前那一页，其余页面原地不动。
   */
  const openInstallSheet = () => {
    if (currentRoute() === "install-confirm") goBackOr("main/home");
    setInstalledFeatureAction(null);
    setInstalledNativeGuide(null);
    setInstallSheetPhase("installing");
  };

  /** 外部模块接进来的安装失败：沿用一句话人话规则，打点算在 install 上 */
  const friendlyInstallError = (err: unknown): string => humanize(err, "install");

  /**
   * 全局统一安装入口：视频/景深等外部模块把任务交给这里，
   * 进度由 Rust 侧的 wf-install-progress 事件驱动，界面统一用底部浮层。
   * 返回 true = 安装成功，false = 失败或已有安装在进行。
   */
  const runInstallTask = async (task: InstallTask): Promise<boolean> => {
    if (installBusyRef.current) return false;
    if (task.runtimeScope && !validRuntimeScope(task.runtimeScope)) {
      closeInstallSheet();
      expireRuntimeSetup();
      return false;
    }
    let problem: RuntimeProblem | undefined;
    installBusyRef.current = true;
    task.resumable = false;
    customInstallTaskRef.current = task;
    setInstallSource("custom");
    installKindRef.current = task.kind ?? "watchface";
    setDialName(task.name);
    setInstallError(null);
    setInstallPartial(null);
    setInstalledGenPlan(null);
    setInstallStoppable(false);
    setInstallStopRequested(false);
    setInstallProgress(0);
    resetInstallEta();
    setProgressPhase("正在准备安装…");
    openInstallSheet();
    deviceBusy.current = true;
    installBeat.current = Date.now();
    // 生成、预检或重试失败时，不能借用上一轮安装的追踪编号。
    let step = "install";
    try {
      await withStallGuard(task.run(source => { step = source; }, task.runtimeScope));
      setInstallProgress(100);
      setProgressPhase(
        (task.kind === "device" || task.kind === "module" || task.kind === "pack") ? "设备已接收" : task.kind === "quickapp" ? "快应用已安装" : "表盘已安装"
      );
      setInstallSheetPhase("done");
      await task.onSuccess?.();
      return true;
    } catch (err) {
      if (task.setup && (String(err).includes(unknownInstall) || installIssue(err)?.pending)) closeRuntimeSetup();
      if (task.runtimeScope && err instanceof RuntimeProblem) {
        problem = err;
        return false;
      }
      if (/已取消|用户取消|取消确认/.test(String(err))) { setInstallSheetPhase("idle"); return false; }
      if (task.kind === "pack" && err instanceof InterruptedPack) {
        task.resumable = true;
        setInstallError(err.message);
      } else setInstallError(task.errorMessage?.(err) ?? humanize(err, step));
      setInstallSheetPhase("error");
      return false;
    } finally {
      installBusyRef.current = false;
      deviceBusy.current = false;
      if (problem && task.runtimeScope) {
        closeInstallSheet();
        // 补装 Corona 时若还需更新管理器，始终保留最初的作品。
        prepareRuntime({
          name: task.setup?.name ?? task.name, scope: task.runtimeScope, reason: problem.reason,
          minReq: task.setup?.minReq ?? problem.minReq,
          resume: task.setup?.resume ?? (() => { void runInstallTask(task); }),
        });
      }
    }
  };

  const cancelStalledInstall = () => { void installStallCancelRef.current?.(); };

  /** 失败浮层里的「重试」：按这次安装的来源重跑同一份任务 */
  const retryInstall = () => {
    if (getTwoStageInstallState()?.phase === "failed") {
      updateTwoStageProgress({phase: "stage1_installing", taskId: null, progress: null, error: null});
    }
    if (installSource === "local") {
      const pending = localInstall.current;
      if (pending) {
        runLocalInstall({ ...pending, name: dialName });
        return;
      }
    } else if (installSource === "paid") {
      const paid = paidTarget.current;
      if (paid) {
        startPaidInstall(
          paid.product,
          paid.variant,
          paid.fileIds,
          true,
          paid.companionTakeover,
          paid.batch,
        );
        return;
      }
    } else if (installSource === "market") {
      const market = marketTarget.current;
      if (market) {
        startMarketInstall(
          market.face,
          true,
          true,
          market.companionTakeover,
          market.setup,
        );
        return;
      }
    } else if (installSource === "custom") {
      const task = customInstallTaskRef.current;
      if (task) {
        // 仅用户明确继续同一资源包时允许原表重连，仍由原检查核对设备、固件、页面和作品。
        if (task.resumable && task.runtimeScope) {
          task.runtimeScope = { ...task.runtimeScope, connection: connectToken.current };
        }
        void runInstallTask(task);
        return;
      }
    }
    setInstallError(null);
    setInstallSheetPhase("idle");
  };

  /**
   * 安装失败后的主操作按原因分流，别让所有错误都只剩一个无意义的「重试」：
   * 断连→重新连接，空间满→去管理表盘，登录过期→去绑定爱发电，
   * 电量低/已下架/不适配/已取消→不摆重试；其余传输与网络错误才照常重试。
   */
  const discardPaidBatch = (batch?: PaidBatch) => {
    if (batch && invoke) void invoke("discard_paid_batch", { batchId: batch.batchId }).catch(() => {});
  };
  const closeInstallSheet = () => {
    discardPaidBatch(paidTarget.current?.batch);
    paidTarget.current = null;
    if (getTwoStageInstallState()?.phase === "failed") clearTwoStageProgress();
    setInstallError(null);
    setInstalledNativeGuide(null);
    customInstallTaskRef.current = null;
    setInstallSheetPhase("idle");
  };
  const installErrorText = installError ?? "";
  const isQuickAppLimit = installErrorText === QUICKAPP_LIMIT_TITLE;
  const installNeedsDiagnosis = /连接中断|传输中断|传输失败|连接已断开|断连|未连接|请先连接|disconnected|停滞|超时|没有及时响应|没有回复安装结果|timeout|timed out/i.test(installErrorText);
  const fileIssue = installIssue(installErrorText);
  const installHasLocalFix = !!fileIssue || !installNeedsDiagnosis && (
    (installSource === "paid" && !!paidBatchIssue(installErrorText)) ||
    /电量过低|下架|适配|不支持|已取消|重启手表|授权已撤回|这个文件仅支持|模块缺少必要的设备信息/.test(installErrorText) ||
    (installSource === "local" && /重新下载|重新选择文件/.test(installErrorText))
  );
  const installRecovery: InstallRecoveryAction | undefined = (() => {
    if (installSheetPhase !== "error" || installErrorText.endsWith(MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN)) return;
    const err = installErrorText;
    const task = installSource === "custom" ? customInstallTaskRef.current : null;
    if (task?.kind === "pack" && task.resumable && !fileIssue?.pending && !err.includes(unknownInstall)) {
      return { kind: "resume", label: "继续导入", run: () => {
        if (!task.runtimeScope || !isActiveConnection(task.runtimeScope.addr)) {
          showToast("请先重新连接原来的手表", "info");
          return;
        }
        retryInstall();
      } };
    }
    if (fileIssue?.action === "update") return { kind: "update", label: "检查更新", run: () => { closeInstallSheet(); void runAppUpdateCheck("required"); } };
    if (fileIssue?.action === "close") return;
    if (fileIssue?.action === "connect") {
      const batch = installSource === "paid" ? paidTarget.current?.batch : undefined;
      if (batch && isActiveConnection(batch.addr) && /传输中断|准备安装时/.test(err)) {
        return { kind: "install", label: "重试", run: retryInstall };
      }
      return { kind: "connect", label: "重连", run: () => { closeInstallSheet(); openDeviceDrawer(); } };
    }
    if (fileIssue?.action === "retry") return { kind: "install", label: "重试", run: retryInstall };
    if (err.includes("请联系作者或客服")) return;
    if (err.includes(missingPurchase)) {
      return { kind: "bind", label: "切换账号", run: () => { closeInstallSheet(); setPaidAccountConfirm("switch"); },
        retryLabel: "刷新已购", retry: async () => {
          closeInstallSheet();
          const products = await refreshPaidProductsBg();
          showToast(products ? "已刷新已购资源" : "暂时无法刷新已购，请稍后再试", products ? "success" : "error");
        } };
    }
    const manage = (section: ResourcePurpose, label = "管理"): InstallRecoveryAction => ({
      kind: "manage", label, run: () => {
        closeInstallSheet();
        selectDeviceSection(selectedDevice.id, section);
        resetStackTo("main/manage");
      },
    });
    const nativeApp = installSource === "market" ? resourceKind(marketTarget.current?.face ?? {}) === "native_bin"
      : installSource === "paid" ? resourceKind(paidTarget.current?.variant ?? {}) === "native_bin"
      : installSource === "local" ? localInstall.current?.isNativeApp : customInstallTaskRef.current?.nativeApp;
    const section = fileIssue?.code === "pack_unconfirmed" || installKindRef.current === "pack" ? "resource_pack" : installKindRef.current === "module" ? "extension"
      : nativeApp || installKindRef.current === "quickapp" ? "app" : "watchface";
    if (!fileIssue && /Canopus|Corona|到扩展中查看/.test(err)) return manage("extension", "查看扩展");
    if (fileIssue?.device || fileIssue?.action === "manage" || err.includes(unknownInstall)) return manage(section, section === "extension" ? "查看扩展" : fileIssue?.pending ? "查看设备" : "管理");
    if ((fileIssue || /重新选择文件|这个文件不支持你的|这个文件仅支持|模块缺少必要的设备信息/.test(err)) && (installSource === "local" || (installSource === "custom" && customInstallTaskRef.current?.localFile))) {
      return { kind: "install", label: "重新选择文件", run: () => { closeInstallSheet(); handleLocalInstall(); } };
    }
    if (isQuickAppLimit || (!installNeedsDiagnosis && /已满|装满|空间不足|存储不足|存储满|请先卸载|表盘数量上限|表盘已[到达]上限|在管理页|「设备管理」|切到别的表盘|删除手表上的旧表盘/.test(err))) {
      return manage(section, isQuickAppLimit ? "去管理" : "管理");
    }
    if (!installNeedsDiagnosis && /登录(?:已)?过期|请先绑定|重新绑定|授权/.test(err)) {
      return {
        kind: "bind",
        label: "绑定",
        run: () => {
          closeInstallSheet();
          goPaidBindPage();
        }
      };
    }
    if (installHasLocalFix || err.includes("请联系开发者") || err.includes("换绑请联系")) {
      return;
    }
    // 自动重连后旧报错仍然在。原表已连回时保留批次，让重试再次核对账号、设备和清单。
    const batch = installSource === "paid" ? paidTarget.current?.batch : undefined;
    const lostConnection = /连接中断|连接已断开|重新连接|重连|断连|disconnected|未连接|请先连接/i.test(err);
    if (!isDeviceConnected || (lostConnection && !(batch && isActiveConnection(batch.addr)))) {
      return {
        kind: "connect",
        label: "重连",
        run: () => {
          closeInstallSheet();
          openDeviceDrawer();
        }
      };
    }
    const pending = {
      local: localInstall.current,
      paid: paidTarget.current,
      market: marketTarget.current,
      custom: customInstallTaskRef.current,
    }[installSource];
    if (pending) return { kind: "install", label: "重试", run: retryInstall };
  })();
  const hideInstallSmartDiag = (installRecovery?.kind === "manage" && !isQuickAppLimit) ||
    installRecovery?.kind === "bind" || installRecovery?.kind === "resume" || installHasLocalFix;

  const openDiagSettings = async (command: "diag_open_bt_settings" | "diag_open_app_settings", tip: string) => {
    showToast(tip, "info");
    if (invoke) {
      try {
        await invoke(command);
        return;
      } catch {
        // 桌面端和无法打开设置的设备使用连接引导。
      }
    }
    if (installSheetPhase === "error") closeInstallSheet();
    if (currentStep === "connect_help") {
      if (isDeviceDrawerOpen) closeDeviceDrawer();
    } else {
      helpFromDrawer.current = isDeviceDrawerOpen;
      pushRoute("connect-help");
    }
  };

  /**
   * 装完自动收起浮层：没有「去做壁纸」下一步就 1.2 秒后收起（有部分安装则 1.8 秒）；
   * 期间 checkInstalledGenerator 异步查到壁纸方案会自动清掉定时器，停在浮层里等用户选择。
   */
  useEffect(() => {
    if (installSheetPhase !== "done" || pluginSheet) return;
    if (installedGenPlan || installedFeatureAction || installedNativeGuide) return;
    const timer = window.setTimeout(
      () => setInstallSheetPhase("idle"),
      installPartial ? 1800 : 1200
    );
    return () => window.clearTimeout(timer);
  }, [installSheetPhase, pluginSheet, installedGenPlan, installedFeatureAction, installedNativeGuide, installPartial]);

  const installMarketTrial = async (selection: TrialSelection, files: MarketTrialFile[], confirmed = false) => {
    const { addr, manifest } = selection;
    let { face } = selection;
    const inv = invoke;
    if (!inv || installBusyRef.current || !files.length || findOwnedPaidForMarketFace(face, paidProductsRef.current)) return;
    const kind = manifest.packageKind;
    const isApp = kind === "quickapp";
    const pack = kind === "resource_pack";
    const isCanopus = kind === "canopus_module" || pack;
    if (pack !== isResourcePack(face) || (pack && files.some(file => !file.appPackage))) {
      showToast("试用资源类型或主题编号不匹配，请刷新后重试", "error");
      return;
    }
    const bound = kind === "native_bin" || isCanopus;
    const trialName = kind === "canopus_module" ? moduleName(face.name, files[0]?.moduleId || resourcePackage(face)) : face.name;
    const target = bound && xiaomiDeviceInfo && xiaomiDeviceCode ? {
      model: xiaomiDeviceInfo.model, productDevice: xiaomiDeviceInfo.productDevice,
      deviceCode: xiaomiDeviceCode, firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
    } : null;
    if (!isActiveConnection(addr) || deviceVendor() !== manifest.brand) {
      showToast("请重新连接原来的设备", "error");
      return;
    }
    if (bound) {
      if (!target || target.firmwareVersion !== manifest.firmwareVersion ||
          !matchesResourceCode(target.deviceCode, manifest.deviceCode, kind)) {
        showToast("设备型号或固件不匹配，请刷新后再试", "error");
        return;
      }
      if (!confirmed) {
        setNativeInstallAsk({
          pack, module: isCanopus && !pack, notice: pack
            ? trialPackNotice(selection, files)
            : isCanopus ? "需先激活 Canopus。不兼容的模块可能导致设备反复重启。" : undefined,
          name: `${trialName}（试用版）`, deviceLabel: deviceCodeLabel(target.deviceCode),
          firmwareVersion: target.firmwareVersion,
          onConfirm: () => {
            setNativeInstallAsk(null);
            void installMarketTrial(selection, files, true);
          },
        });
        return;
      }
    }
    const missing = missingRequirement(face.ext, kind);
    if (missing) { showToast("无法核实必装组件「" + missing + "」，请刷新作品后重试", "error"); return; }
    let afterTrial: (() => Promise<void>) | undefined;
    if (face.ext?.bundledResources?.length) {
      const pre = await runPhase4PreInstall({
        paid: true, resourceId: manifest.productId, resourceName: face.name, resourceKind: kind, addr,
        hasEntityPackage: true, ext: { bundledResources: face.ext.bundledResources },
      });
      if (!pre.proceedNative || !isActiveConnection(addr)) return;
      afterTrial = pre.afterRoot;
      face = { ...face, ext: { ...face.ext, [installedBundleIds]: pre.dependencies } };
    }
    const required = face.ext?.requiredPlugin;
    let link: PluginLink | null = null;
    if (required) {
      installBusyRef.current = true;
      try {
        link = await requiredFlow.prepare(required, face.name, addr);
        if (!link || !isActiveConnection(addr)) return;
      } catch (err) {
        showToast(humanize(err, "install"), "error");
        return;
      } finally {
        installBusyRef.current = false;
      }
    }
    let completed = 0;
    let reboot = false;
    const refresh = () => {
      if (!isActiveConnection(addr)) return;
      if (isApp) void refreshQuickApps(addr, true);
      else if (!isCanopus) void refreshDials(addr, true);
      if (isMarketQuickApp(face) || isFirmwareBound(face)) {
        pagedAppsKey.current = null;
        void loadMarketApps(true);
      } else {
        pagedFacesKey.current = null;
        void loadMarket(true);
      }
      void refreshPaidInstalls();
      if (paidBound) void refreshPaidProductsBg();
    };
    let approvedBatch = confirmed;
    const name = `${trialName}（试用版）`;
    await runInstallTask({
      name,
      runtimeScope: isCanopus ? runtimeScope : undefined,
      nativeApp: kind === "native_bin",
      kind: isCanopus ? pack ? "pack" : "module" : isApp ? "quickapp" : "watchface",
      run: async (_, scope = runtimeScope) => {
        const firstAttempt = approvedBatch;
        let lastId: string | null = null;
        try {
          for (const file of files.slice(completed)) {
            if (!isActiveConnection(addr)) throw new Error("请重新连接原来的设备");
            if (findOwnedPaidForMarketFace(face, paidProductsRef.current)) throw new Error("已购买此作品，请安装正式版");
            trialProgressLabel.current = files.length > 1 ? `第 ${completed + 1}/${files.length} 个，` : "";
            setProgressPhase(`${trialProgressLabel.current}正在准备试用版…`);
            setInstallProgress(0);
            resetInstallEta();
            installBeat.current = Date.now();
            const trialFile = {
              ...file, version: manifest.version, updatedAt: manifest.updatedAt,
              ...historyDeviceFilters(marketScreen),
              latestSha: manifest.latestSha,
            };
            if (isCanopus && target) {
              await checkRuntime(addr, pack, undefined, extractRuntimeMinRequirement(face.ext, kind));
              if (!validRuntimeScope(scope)) throw new Error("设备或作品已变更，请重新选择");
              approvedBatch = false;
              const { result, terminal } = await waitForPluginQueueTask(() => enqueueCanopusModuleInstall({
                source: "trial", deviceAddr: addr, resourceId: manifest.productId,
                variantId: manifest.trialVariantId, name,
                deviceCode: target.deviceCode, firmwareVersion: target.firmwareVersion,
                exactFirmwares: [target.firmwareVersion],
                packageKind: pack ? "resource_pack" : "canopus_module", themeId: pack ? file.appPackage : undefined,
                trialFile: { ...trialFile, packageKind: pack ? "resource_pack" : "canopus_module", deviceFirmware: target.firmwareVersion },
              }, !pack && firstAttempt), queued => queued.ok ? queued.taskId : null, {
                ...watchResourceQueue(addr), resourcePack: pack,
                onProgress: ratio => {
                  installBeat.current = Date.now();
                  setInstallProgress(Math.round(ratio * 100));
                  setProgressPhase(`${trialProgressLabel.current}${pack ? packPhase(ratio) : "正在传输试用版…"}`);
                },
              });
              if (!result) throw new Error(unknownInstall);
              if (pack && terminal?.resumable === true && !terminal.unconfirmed) throw new InterruptedPack();
              if (!result.ok || !terminal?.ok) throw new Error(terminal?.message || result.message);
              if (result.taskId && !terminal?.unconfirmed) dismissStandalonePluginQueueTask(result.taskId);
              reboot ||= terminal.rebootRequired === true;
              recordResource(selectedDevice.id, { ...face, appVersion: file.appVersion, resource_kind: kind },
                "trial:" + manifest.trialVariantId, name, pack ? terminal.themeId || file.appPackage : terminal.moduleId || file.moduleId);
            } else {
              lastId = await inv("market_trial_install", {
                addr, productId: manifest.productId, trialVariantId: manifest.trialVariantId,
                deviceCode: resourceCode ?? marketDeviceCode ?? manifest.deviceCode, deviceName: connected.current.name || null,
                deviceModel: connected.current.model || null, firmwareTarget: target,
                file: { ...trialFile, packageKind: kind, deviceFirmware: resourceFirmware },
              }) as string | null;
            }
            completed++;
            if (reboot) break;
            const id = isApp ? file.appPackage : lastId;
            if (!pack && !isCanopus && id) {
              forgetInstalledResource(addr, isApp ? "appPackage" : "watchfaceId", id);
              writeLink(linkKey(addr, isApp ? "app" : "dial", id), link);
              // 试用包保持不落盘留档，但为表盘原生应用单独登记设备确认后的管理身份，避免设备页应用栏找不到。
              if (bound && !isApp) {
                recordResource(selectedDevice.id, { ...face, appVersion: file.appVersion, resource_kind: "native_bin", watchfaceId: id },
                  "trial:" + manifest.trialVariantId, name, id);
              }
            }
          }
        } finally {
          trialProgressLabel.current = "";
          if (completed) refresh();
        }
      },
      errorMessage: err => {
        const message = friendlyInstallError(err);
        return completed ? `已安装 ${completed}/${files.length} 个。${message}` : message;
      },
      onSuccess: async () => {
        if (isCanopus) {
          const partial = reboot && completed < files.length ? { completed, total: files.length } : undefined;
          showDeviceGuide(name, pack, resourceProfile(face)?.entries?.[0], reboot, partial);
        } else if (bound && !isApp) setInstalledNativeGuide(nativeGuide(name));
        if (!reboot && completed === files.length) await afterTrial?.();
        if (link && !reboot) finishRequired(addr, name, link);
      },
    });
  };

  const readTrialManifest = async (face: MarketFace, addr: string) => {
    if (!invoke) throw new Error("当前环境未连接客户端内核");
    return await invoke("market_trial_manifest", {
      ...historyDeviceFilters(marketScreen), addr, productId: face.paidProductId || face.id,
      trialVariantId: face.trialSummary?.trialVariantId ?? null, deviceFirmware: resourceFirmware,
    }) as MarketTrialManifest;
  };

  // 摘要只能说明整份清单变了。仅打开详情时核对已装的包，避免列表逐项请求。
  useEffect(() => {
    const face = marketDetail;
    if (!invoke || currentStep !== "market_detail" || !face?.trialNeedsCheck ||
        !face.trialSummary || findOwnedPaidForMarketFace(face, paidProductsRef.current)) return;
    let active = true;
    const request = trialRequest.current;
    void readTrialManifest(face, infoAddr || selectedDevice.id).then(manifest => {
      if (!active || request !== trialRequest.current ||
          manifest.trialVariantId !== face.trialSummary?.trialVariantId) return;
      const trialUpdate = manifest.files.some(file => file.hasUpdate);
      setMarketDetail(prev => prev === face ? { ...prev, trialUpdate, trialNeedsCheck: false } : prev);
    }).catch(() => { /* 静默核对失败时仍可点击试用版重试 */ });
    return () => { active = false; };
  }, [currentStep, marketDetail, infoAddr, selectedDevice.id, resourceBucket, marketScreen]);

  const requestMarketTrial = async (face: MarketFace) => {
    const addr = connected.current.addr;
    if (!invoke || trialLoading || installBusyRef.current || findOwnedPaidForMarketFace(face, paidProductsRef.current)) return;
    if (!addr || !isActiveConnection(addr)) {
      showToast("请先连接设备", "info");
      openDeviceDrawer();
      return;
    }
    const request = ++trialRequest.current;
    setTrialLoading(true);
    try {
      const manifest = await readTrialManifest(face, addr);
      if (request !== trialRequest.current || !isActiveConnection(addr) || findOwnedPaidForMarketFace(face, paidProductsRef.current)) return;
      if (!manifest?.files?.length || manifest.brand !== deviceVendor()) {
        showToast("当前设备暂无适配的试用版", "error");
        return;
      }
      // 自营表盘的集市镜像有独立编号，只有直连规格才能直接核对正式包编号。
      if ((manifest.formalVariantId && face.id.startsWith("paid-app:") && manifest.formalVariantId !== face.variantId) ||
          (face.trialSummary?.trialVariantId && manifest.trialVariantId !== face.trialSummary.trialVariantId)) {
        showToast("适配版本已变化，请刷新作品后重试", "error");
        return;
      }
      const selection = { addr, face: manifest.formalVariantId ? { ...face, ext: manifest.ext ?? null } : face, manifest };
      if (manifest.files.length === 1) void installMarketTrial(selection, manifest.files);
      else setTrialPicker(selection);
    } catch (err) {
      if (request === trialRequest.current) showToast(humanize(err, "install"), "error");
    } finally {
      if (request === trialRequest.current) setTrialLoading(false);
    }
  };

  const marketFirmwareMatch = (face: MarketFace) => {
    if (!isFirmwareBound(face)) return null;
    const candidates = new Map<string, MarketFace>();
    for (const item of [...marketFaces, ...marketApps]) {
      if (item.id === face.id && isPaidMarketFace(item) === isPaidMarketFace(face) && isFirmwareBound(item)) {
        candidates.set(item.variantId, item);
      }
    }
    return selectFirmwareVariant(face, candidates.size ? [...candidates.values()] : [face],
      xiaomiDeviceInfo, isDeviceConnected, deviceVendor(), xiaomiSavedModel);
  };

  const marketMatchesDevice = (face: MarketFace): boolean => {
    if (
      isPlaceholderPluginVariantId(face.variantId) &&
      normalizeResourcePluginExt(face.ext).pluginInstall
    ) {
      return evaluatePurePluginCompatibility(face.ext, {
        isDeviceConnected,
        vendor: deviceVendor(),
        xiaomiDeviceInfo,
        xiaomiSavedModel,
      }).compatible;
    }
    // 集市目录尚未返回时，已购详情仍可使用当前设备已核对的画布。
    const screen = marketScreen ?? (face.paidProductId ? paidScreen : null);
    if (!screen) return !isDeviceConnected;
    if (!isDeviceConnected || deviceVendor() !== "xiaomi") {
      return face.screen[0] === screen[0] && face.screen[1] === screen[1];
    }
    return matchesResourceScreen(xiaomiDeviceCode, screen, face, resourceDeviceCode(face),
      resourceKind(face) ?? face.restype ?? "watchface");
  };

  const resolveBundle = async (nodes: BundledResourceSpec[]) => {
    if (!invoke) throw new Error("请在盘坊客户端查看");
    return await invoke("market_resolve_bundle", {
      ...historyDeviceFilters(marketScreen ?? paidScreen), firmwareVersion: resourceFirmware,
      items: nodes.map(({ id, type, collection }) => ({ id, type, collection })),
    }) as BundleReply;
  };

  const openBundleDetail = async (node: BundledResourceSpec, known?: MarketFace) => {
    if (node.type === "plugin" || node.kind === "plugin") {
      openMarketPluginDetail(node.pluginId || node.id);
      return;
    }
    const key = bundleKey(node);
    const local = known || [...marketFaces, ...marketApps].find(f => faceKey(f) === key);
    const token = connectToken.current;
    const origin = navStack.current;
    let row: BundleReply["items"][number] | undefined;
    try {
      if (!local) row = (await resolveBundle([node])).items.find(r => r.key === key);
    } catch (error) {
      if (token === connectToken.current && origin === navStack.current) showToast(bundleQueryMessage(error), "info");
      return;
    }
    const target = local || row?.face;
    if (token !== connectToken.current || origin !== navStack.current) return;
    if (!target || faceKey(target) !== key) {
      showToast(row?.reason || "暂时无法打开这件作品，请稍后重试", "info");
      return;
    }
    openMarketFace(target);
  };

  const loadBundle = async (id: string, paid: boolean, specs: BundledResourceSpec[], liveAddr?: string) => {
    const { plan, faces, queryError } = await loadBundleCatalogue(id, paid, specs, [...marketFaces, ...marketApps],
      resolveBundle, face => {
        const owned = findOwnedPaidForMarketFace(face, paidProductsRef.current);
        const variant = owned && matchPaidVariant(owned).variant;
        return normalizeResourcePluginExt({ ...face.ext, ...owned?.ext, ...variant?.ext }).bundledResources;
      });
    const needsPlugins = plan.ordered.some(n => n.type === "plugin" || normalizeResourcePluginExt(faces.get(n.key)?.ext).pluginInstall);
    const [plugins, apps, rawDials] = await Promise.all([
      needsPlugins ? fetchInstalledPlugins().catch(() => null) : [],
      liveAddr ? refreshQuickApps(liveAddr, true)?.catch(() => null) : liveQuickApps,
      liveAddr ? invoke?.("watchface_get_list", { addr: liveAddr }).catch(() => null) : null,
    ]);
    const installedPackages = apps ? new Set(apps.map(app => app.packageName)) : null;
    const installedDialIds = Array.isArray(rawDials) || Array.isArray((rawDials as { list?: unknown } | null)?.list)
      ? new Set(normalizeWfList(rawDials).map(d => d.id)) : null;
    const rules = getPluginSyncState().killSwitch.rules;
    const blockedSet = new Set(evaluateInstalledPluginsKillSwitch(plugins ?? [], rules).blockedPluginIds);
    const check = (node: BundledDagNode): BundleStatus => {
      const unavailable = (reason: string): BundleStatus => ({ state: "unavailable", reason });
      if (node.available === false) return unavailable(node.unavailableReason || "暂不可用");
      if (node.type === "plugin") return pluginBundleStatus(node, plugins, blockedSet, rules);
      const face = faces.get(node.key);
      if (!face) return unavailable("暂时无法核实此作品");
      const st = marketInstallState(face, {
        paidProducts: paidProductsRef.current, paidFirmwareMatch, marketFirmwareMatch, isDeviceConnected, matchPaidVariant,
        variantMatchesVendor, deviceVendor, marketMatchesDevice, marketNinePro, marketBlockedForDevice,
        xiaomiDeviceInfo, selectedDevice,
      });
      const paid = isPaidMarketFace(face);
      const v = st.ownedVariant;
      if (paid && !st.ownedPaid) return { state: "purchase_required", reason: "查看作品详情了解获取方式" };
      if (st.firmwareReason || st.blockedHere || !st.compatible || (paid && !v))
        return unavailable(st.firmwareReason || "不适配当前设备");
      const ext = { ...face.ext, ...st.ownedPaid?.ext, ...v?.ext };
      const missing = missingRequirement(ext, resourceKind(v || face), face.officialComponent);
      if (missing) return unavailable("无法核实必装组件「" + missing + "」");
      const supplement = !!ext.paidSupplement || resourceProfile({ ...face, ext })?.installMode === "supplement";
      const delivery = normalizeResourcePluginExt(ext).pluginInstall;
      const companion = delivery?.deliveryMode === "companion";
      if (supplement && !(paid && (companion || ext.paidSupplement)) && !supplementReady(selectedDevice.id, face))
        return unavailable("请先在作品详情完成素材补传");
      if (paid && delivery && !companion && !ext.paidSupplement && delivery.deliveryMode !== "entity_package")
        return unavailable("请在作品详情完成插件授权与安装");
      const pkg = resourcePackage(v || face);
      const app = apps?.find(item => item.packageName === pkg);
      const enough = (version?: string | null, code?: number | null) => meetsVersion(version, node.minVersion) &&
        (node.versionCode == null || (code ?? -1) >= node.versionCode);
      if (isMarketQuickApp(face)) {
        if (!supplement && app && enough(app.version, app.versionCode) && (!paid || v?.installed)) return { state: "installed" };
      } else if (!supplement && !isCanopusModule(face) && !isResourcePack(face) && !face.officialComponent) {
        const wid = v?.watchface_id || face.watchfaceId;
        const installed = paid ? v?.installed : face.installed;
        if ((liveAddr ? wid && installedDialIds?.has(wid) && (!paid || installed) : installed) &&
          enough(v?.installed_version || (face.installed && !face.has_update ? face.appVersion : null),
            !face.has_update && face.installed ? face.appVersionCode : null)) return { state: "installed" };
      }
      if (!enough(v?.latest_version || face.appVersion, v ? resourceVersionCode(v) : face.appVersionCode))
        return unavailable("当前机型没有符合版本要求的安装包");
      if (paid && v && st.ownedPaid && paidVariantPaused(paidProductsRef.current, st.ownedPaid.product_id, v))
        return unavailable(paidMaintenanceNotice);
      if (!paid && isResourcePack(face)) return unavailable("请从作品详情单独导入资源包");
      return { state: "ready" };
    };
    const choices = bundleChoices(plan, check);
    const view = (node: BundledDagNode) => void openBundleDetail(node, faces.get(node.key));
    return { plan, faces, choices, view, check, plugins, blockedSet, apps, installedPackages, installedDialIds,
      queryError: queryError || (plugins === null ? "无法读取本机插件列表，请稍后重试" : undefined) };
  };

  /**
   * 单个捆绑集市资源的完整安装入口：
   * 保留 `ext.pluginInstall` 接管校验（含 Kill Switch）、精确固件匹配、`canopus_module` 独立分流、
   * 机型屏蔽校验与标准 `market_install`（携带真实 `firmwareTarget`），并返回可回滚的产物记录。
   */
  const installSingleBundledMarketResource = async (args: {
    marketHit: MarketFace;
    addr: string;
    isCurrent: () => boolean;
    installedPlugins: readonly InstalledPluginInfo[];
    blockedSet: ReadonlySet<string>;
    installedPackages: ReadonlySet<string> | null;
    installedDialIds: ReadonlySet<string> | null;
  }): Promise<BundledInstallNodeResult> => {
    const inv = invoke;
    if (!inv) {
      return { ok: false, error: "当前环境未连接客户端内核，无法安装依赖资源" };
    }
    let target = args.marketHit;

    // 1. 保留子资源自身的插件接管检查（含纯插件设备/固件适配与 Kill Switch 拦截）
    if (target.ext) {
      const childExt = normalizeResourcePluginExt(target.ext);
      const config = childExt.pluginInstall;
      if (config) {
        const childHasEntity = hasRealEntityPackage(target.variantId);
        if (!childHasEntity) {
          const childCompat = evaluatePurePluginCompatibility(target.ext, {
            isDeviceConnected,
            vendor: deviceVendor(),
            xiaomiDeviceInfo,
            xiaomiSavedModel,
          });
          if (!childCompat.compatible) {
            return { ok: false, error: childCompat.reason ?? `依赖「${target.name}」暂不支持当前设备` };
          }
        }
        const { result, terminal } = await waitForPluginQueueTask(
          () => dispatchPluginResourceInstall({
            config,
            moduleSource: { market: target.variantId },
            resourceId: target.id,
            resourceName: target.name,
            resourceKind: resourceKind(target) ?? target.restype ?? "watchface",
            compatibleDevices: target.compatible_devices,
            version: target.appVersion ?? "1.0.0",
            versionCode: target.appVersionCode ?? null,
            deviceAddr: args.addr,
            deviceCode: xiaomiDeviceCode,
            deviceModel: connected.current.model || selectedDevice.model || null,
            isUpdate: Boolean(target.has_update),
            hasEntityPackage: childHasEntity,
            installedPlugins: args.installedPlugins,
            blockedPluginIds: args.blockedSet,
          }),
          ({ decision }) => decision.outcome.kind === "queued" ? decision.outcome.taskId : null,
          watchBundleQueue(args.addr),
        );
        if (!result) return { ok: false, pause: unknownInstall };
        const { decision } = result;
        if (decision.action === "queued") {
          if (!terminal?.unconfirmed && decision.outcome.kind === "queued" && decision.outcome.taskId) {
            dismissStandalonePluginQueueTask(decision.outcome.taskId);
          }
          if (!terminal?.ok) {
            if (!terminal || terminal.unconfirmed) return { ok: false, pause: unknownInstall };
            return { ok: false, error: terminal.message };
          }
          if (terminal.rebootRequired) return { ok: true, pause: rebootNotice };
          const packageName = resourcePackage(target);
          return {
            ok: true,
            detail: terminal.message,
            rollback: packageName && args.installedPackages?.has(packageName)
              ? undefined
              : async () => "插件接管的资源已保留，请在插件或设备管理中手动处理",
          };
        }
        if (decision.action === "redeem") {
          phase4InstallOverlayStore.showRedeem({
            resourceName: target.name,
            pluginId: decision.pluginId,
            pluginName: decision.pluginName,
            message: decision.message,
          });
          return { ok: false, error: decision.message };
        }
        if (decision.action === "blocked" || decision.action === "failed") {
          return { ok: false, error: decision.message };
        }
        // decision.action === "fallback" 时继续走下方完整原生安装流程
      }
    }

    // 2. 保留精确固件匹配与变体选择
    const firmwareMatch = marketFirmwareMatch(target);
    if (firmwareMatch) {
      if (!firmwareMatch.variant) {
        return { ok: false, error: firmwareMatch.reason ?? `依赖「${target.name}」没有适配当前固件的安装包` };
      }
      target = { ...firmwareMatch.variant, ext: { ...firmwareMatch.variant.ext, [installedBundleIds]: target.ext?.[installedBundleIds] } };
      if (!xiaomiDeviceInfo || !xiaomiDeviceCode) {
        return { ok: false, error: "尚未读取到完整设备型号或固件版本，无法安装固件绑定依赖" };
      }
    }

    const required = target.ext?.requiredPlugin;
    const editor = required ? await requiredFlow.prepare(required, target.name, args.addr) : null;
    if (required && !editor) return { ok: false, pause: "已取消配套插件安装" };
    if (!args.isCurrent()) return { ok: false, pause: "设备连接已变更，请重新安装" };

    // 3. 保留 Canopus 模块独立队列分流
    if (isResourcePack(target)) return { ok: false, error: "请从作品详情单独导入资源包，确认使用范围" };
    if (isCanopusModule(target)) {
      if (!xiaomiDeviceInfo || !xiaomiDeviceCode) {
        return { ok: false, error: "尚未读取到完整设备型号或固件版本，无法安装 Canopus 依赖" };
      }
      const deviceCode = xiaomiDeviceCode;
      const { firmwareVersion } = xiaomiDeviceInfo;
      const moduleId = resourcePackage(target);
      const versionCode = target.appVersionCode;
      if (!moduleId || versionCode == null) return { ok: false, error: "无法核实模块编号和版本，请刷新集市后重试" };
      try {
        const runtime = await checkRuntime(args.addr, false, target.officialComponent,
          extractRuntimeMinRequirement(target.ext, "canopus_module"));
        const existing = runtime.modules.find(mod => mod.moduleId === moduleId);
        if (existing) {
          if (existing.version < versionCode) return { ok: false, error: "请先在扩展中更新「" + target.name + "」" };
          if (existing.active !== true || existing.enabled !== true || existing.activationError) {
            return { ok: false, error: "请在手环启用「" + target.name + "」，如需重启请重新激活后再试" };
          }
          return { ok: true, detail: "已启用" };
        }
      } catch (e) { return { ok: false, error: pluginErrorText(e, "请先激活 Canopus") }; }
      if (!args.isCurrent()) return { ok: false, pause: "设备连接已变更，请重新安装" };
      const { result: res, terminal } = await waitForPluginQueueTask(() => enqueueCanopusModuleInstall({
        source: "free",
        deviceAddr: args.addr,
        resourceId: target.id,
        variantId: target.variantId,
        name: moduleName(target.name, moduleId),
        deviceCode,
        firmwareVersion,
        exactFirmwares: resolveCanopusExactFirmwares(target, target.ext),
        pluginId: null,
      }), (queued) => queued.ok ? queued.taskId : null, watchBundleQueue(args.addr));
      if (!res) return { ok: false, pause: unknownInstall };
      if (!res.ok) {
        return { ok: false, error: res.message };
      }
      const taskId = res.taskId;
      if (taskId && !terminal?.unconfirmed) dismissStandalonePluginQueueTask(taskId);
      if (!taskId || !terminal?.ok) {
        if (!taskId || !terminal || terminal.unconfirmed) return { ok: false, pause: unknownInstall };
        return { ok: false, error: terminal.message };
      }
      if (terminal.moduleId !== moduleId) return { ok: false, error: "模块编号未确认，请在设备页重新检测" };
      recordResource(selectedDevice.id, target, target.id, target.name, terminal.moduleId);
      if (terminal.rebootRequired) return { ok: true, pause: rebootNotice };
      try {
        const runtime = await checkRuntime(args.addr, false, target.officialComponent,
          extractRuntimeMinRequirement(target.ext, "canopus_module"));
        const mod = runtime.modules.find(m => m.moduleId === moduleId);
        if (!mod?.active || !mod.enabled || mod.activationError || mod.version < versionCode) {
          return { ok: false, error: "请先在手环确认「" + target.name + "」已启用，再继续安装" };
        }
      } catch (e) { return { ok: false, error: pluginErrorText(e, "请先激活 Canopus") }; }
      return { ok: true, detail: "已启用" };
    }

    // 4. 机型屏蔽与屏幕适配守卫
    if (target.block9Pro && marketNinePro) {
      return { ok: false, error: `依赖「${target.name}」不支持小米手环 9 Pro` };
    }
    if (marketBlockedForDevice(target)) {
      return { ok: false, error: `依赖「${target.name}」不支持${deviceCodeLabel(marketDeviceCode)}` };
    }
    if (!firmwareMatch && !marketScreen) {
      return { ok: false, error: "暂不支持当前设备" };
    }
    if (!firmwareMatch && !marketMatchesDevice(target)) {
      return { ok: false, error: `依赖「${target.name}」不适配当前设备` };
    }

    // 5. 执行完整 market_install（携带真实 firmwareTarget）
    const firmwareTarget =
      firmwareMatch && xiaomiDeviceInfo && xiaomiDeviceCode
        ? {
            model: xiaomiDeviceInfo.model,
            productDevice: xiaomiDeviceInfo.productDevice,
            firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
            deviceCode: xiaomiDeviceCode,
          }
        : null;
    const isNative = !!firmwareTarget;
    const isApp = !isNative && isMarketQuickApp(target);
    const installedId = (await inv("market_install", {
      addr: args.addr,
      variantId: target.variantId,
      productId: target.id,
      deviceName: connected.current.name || null,
      deviceModel: connected.current.model || null,
      faceName: target.name,
      restype: isApp ? "quickapp" : "watchface",
      firmwareTarget,
      deviceCode: xiaomiDeviceCode ?? resourceDeviceCode(target),
    })) as string | null;

    const markInstalled = (f: MarketFace) =>
      faceKey(f) === faceKey(target) ? { ...f, installed: true, has_update: false } : f;
    if (isApp || isNative) {
      setMarketApps((prev) => prev.map(markInstalled));
      if (isApp) {
        confirmQuickApp(args.addr, resourcePackage(target) ?? installedId, target.name, resourceVersionCode(target), target.appVersion);
        void refreshQuickApps(args.addr, true);
      }
    } else {
      setMarketFaces((prev) => prev.map(markInstalled));
      void refreshDials(args.addr, true);
    }

    const packageName = isApp ? resourcePackage(target) ?? installedId : null;
    const actualId = isApp ? packageName : installedId;
    if (actualId) writeLink(linkKey(args.addr, isApp ? "app" : "dial", actualId), editor);
    recordResource(selectedDevice.id, target, target.id, target.name, actualId);
    if (target.officialComponent) return { ok: false, error: "请切到 Canopus 激活表盘，点 Run 后再继续安装" };
    const rollback = target.installed || target.has_update ? undefined : bundledDeviceInstallRollback(
      isApp ? args.installedPackages : args.installedDialIds,
      isApp ? packageName : installedId,
      async () => {
        if (args.addr !== displayedSession.addr || !validRemovalSession(displayedSession)) {
          throw new Error("设备已切换，未自动移除配套组件");
        }
        if (isApp) {
          const list = await refreshQuickApps(args.addr, true);
          if (!packageName || !list?.some(item => item.packageName === packageName) || !validRemovalSession(displayedSession)) {
            throw new Error("无法确认当前设备的配套应用，已保留");
          }
          await inv("market_uninstall", { addr: args.addr, variantId: target.variantId, packageName });
          if (packageName) removeDeviceQuickApp(args.addr, packageName);
        } else {
          const list = await refreshDials(args.addr, true);
          if (!installedId || !list || !list.some(item => item.id === installedId && !item.isCurrent) ||
              !validRemovalSession(displayedSession)) throw new Error("无法确认可移除的配套表盘，已保留");
          await inv("watchface_uninstall", { addr: args.addr, watchfaceId: installedId });
          removeDeviceDial(args.addr, installedId);
          if (isActiveDevice(args.addr)) clearDialInstallState(installedId);
          void refreshDials(args.addr, true);
        }
        const revert = (f: MarketFace) => faceKey(f) === faceKey(target) ? { ...f, installed: false } : f;
        setMarketApps((prev) => prev.map(revert));
        setMarketFaces((prev) => prev.map(revert));
      },
    );
    return { ok: true, detail: "已安装到设备", rollback };
  };

  // 插件接管和补传只认本次任务的成功终态。排队、交给插件自行处理、切换任务都不能放行。
  const finishQueuedBundleRoot = async (
    { decision }: Awaited<ReturnType<typeof completeDirectTakeoverInstall>>,
    afterRoot?: () => Promise<void>,
  ) => {
    if (!afterRoot || decision.action !== "queued" || decision.outcome.kind !== "queued") return;
    const taskId = decision.outcome.taskId?.trim();
    if (!taskId) return;
    const success = await new Promise<boolean>(resolve => {
      const check = () => {
        const state = getTwoStageInstallState();
        if (state?.taskId === taskId && state.phase === "stage2_running") return;
        unsubscribe();
        resolve(state?.taskId === taskId && state.phase === "completed");
      };
      const unsubscribe = subscribeTwoStageInstallState(check);
      check();
    });
    if (success) await afterRoot();
  };

  /**
   * Phase 4 安装前编排：处理 `ext.bundledResources`（DAG 去重/环检测/按序执行/失败回退）
   * 与 `ext.pluginInstall`（Kill Switch 拦截、5 种 outcome 与 `fallbackMode` 分流、`failed` 手动回退与 `companion` 两段式准备）。
   */
  const runPhase4PreInstall = async (args: {
    paid?: boolean;
    variantId?: string;
    resourceId: string;
    resourceName: string;
    resourceKind?: string | null;
    compatibleDevices?: readonly string[] | null;
    version?: string | null;
    versionCode?: number | string | null;
    ext?: ResourcePluginExt | null;
    isUpdate?: boolean;
    hasEntityPackage: boolean;
    authorizedInstaller?: { authorize: () => Promise<PaidPluginGrant>; initial: PaidPluginGrant; localId: string };
    addr: string;
  }): Promise<{
    proceedNative: boolean;
    dependencies?: string[];
    afterRoot?: () => Promise<void>;
    companionTakeover?: ResourcePluginInstallConfig;
  }> => {
    let dependencies: string[] = [];
    let afterRoot: (() => Promise<void>) | undefined;
    const missing = missingRequirement(args.ext, args.resourceKind);
    if (missing) {
      showToast("无法核实必装组件「" + missing + "」，请刷新作品后重试", "error");
      return { proceedNative: false };
    }
    const normalized = normalizeResourcePluginExt(args.ext);
    const hasBundled = normalized.bundledResources.length > 0;
    const hasPluginTakeover = Boolean(normalized.pluginInstall);
    if (!hasBundled && !hasPluginTakeover) {
      return { proceedNative: true, dependencies };
    }

    // 主作品为纯插件交付时，在执行任何捆绑依赖之前先核对当前设备与固件适配
    if (!args.hasEntityPackage) {
      const mainCompat = evaluatePurePluginCompatibility(args.ext, {
        isDeviceConnected,
        vendor: deviceVendor(),
        xiaomiDeviceInfo,
        xiaomiSavedModel,
      });
      if (!mainCompat.compatible) {
        showToast(mainCompat.reason ?? "该作品暂不支持当前设备", "error");
        return { proceedNative: false };
      }
    }

    let installedPlugins = hasPluginTakeover ? await fetchInstalledPlugins().catch(() => null) : [];
    if (!installedPlugins) {
      showToast("无法读取本机插件列表，请稍后重试", "error");
      return { proceedNative: false };
    }
    const blockedSet = new Set(evaluateInstalledPluginsKillSwitch(installedPlugins, getPluginSyncState().killSwitch.rules).blockedPluginIds);

    // 1. `ext.bundledResources` DAG 拓扑排序、去重、环检测与确认编排
    if (hasBundled) {
      const wasBusy = installBusyRef.current;
      if (wasBusy && !args.authorizedInstaller) return { proceedNative: false };
      installBusyRef.current = true;
      setInstallPreparing(args.resourceId);
      const token = connectToken.current;
      const current = () => token === connectToken.current && isActiveConnection(args.addr);
      try {
        const ask = async () => {
          const catalogue = await loadBundle(args.resourceId, !!args.paid, normalized.bundledResources, args.addr);
          if (!current()) return;
          const { plan, choices, check, view, queryError } = catalogue;
          const healthIssues = plan.ordered.flatMap(n => {
            const status = choices.get(n.key)!;
            return n.isRequired && (status.state === "unavailable" || status.state === "purchase_required")
              ? [{ id: n.key, name: n.name, mode: n.mode, severity: "blocking" as const,
                reason: "必装项「" + n.name + "」" + (status.reason || "暂不可用") }] : [];
          });
          const confirm = await phase4InstallOverlayStore.requestBundledConfirm({
            resourceName: args.resourceName, plan, healthIssues, choices, check, view, queryError,
          });
          return { catalogue, confirm, healthIssues };
        };
        let reply = await ask();
        while (reply?.confirm.retry && current()) reply = await ask();
        if (!reply?.confirm.confirmed) return { proceedNative: false };
        const { catalogue, confirm, healthIssues } = reply;
        const { plan, faces, check, plugins, apps, installedPackages, installedDialIds } = catalogue;
        if (plugins?.length) {
          installedPlugins = plugins;
          for (const id of evaluateInstalledPluginsKillSwitch(plugins, getPluginSyncState().killSwitch.rules).blockedPluginIds)
            blockedSet.add(id);
        }
        if (!current() || healthIssues.length) {
          phase4InstallOverlayStore.closeBundledSheet();
          if (!current()) showToast("设备连接已变更，请重新安装", "info");
          return { proceedNative: false };
        }
        const selectedRecSet = new Set(confirm.selectedRecommendIds);
        const completed = new Map<string, string>();
        const execResult = await executeBundledInstallPlan({
          plan,
          selectedRecommendIds: selectedRecSet,
          onProgress: (items) => {
            phase4InstallOverlayStore.updateBundledProgress(items, true);
          },
          isCurrent: current,
          installNode: async (node) => {
            const status = check(node);
            if (status.state === "unavailable" || status.state === "purchase_required")
              return { ok: false, error: status.reason || "暂不可用" };
            if (status.state === "installed") return { ok: true, detail: "已安装" };
            if (node.type === "plugin") {
              if (!node.pluginInstallSpec) return { ok: false, error: "未找到插件安装包" };
              try {
                await requiredFlow.ensureInstalled(node.pluginInstallSpec, args.addr);
                installedPlugins = await fetchInstalledPlugins();
                const blocked = evaluateInstalledPluginsKillSwitch(installedPlugins, getPluginSyncState().killSwitch.rules);
                for (const id of blocked.blockedPluginIds) blockedSet.add(id);
                completed.set(node.key, node.id);
                return { ok: true, detail: "插件已安装" };
              } catch (err) {
                return { ok: false, error: pluginErrorText(err, "插件安装未完成，请稍后重试") };
              }
            }
            const marketHit = faces.get(node.key);
            if (marketHit) {
              const childIds = node.dependencies.flatMap(key => completed.get(key) ?? []);
              if (isPaidMarketFace(marketHit)) {
                const result = await installBundledPaid(marketHit, args.addr, childIds);
                if (result.ok) completed.set(node.key, node.id);
                return result;
              }
              const pkg = resourcePackage(marketHit);
              // 补传结果只对这台设备、这个包及同一插件有效。不能将本体已装当作素材已到。
              if (resourceProfile(marketHit)?.installMode === "supplement") {
                const pending = { ok: false, error: "请先在「" + marketHit.name + "」完成素材补传，并在设备页确认结果" };
                if (!supplementReady(selectedDevice.id, marketHit)) return pending;
                if (isCanopusModule(marketHit)) {
                  const runtime = await checkRuntime(args.addr, false, marketHit.officialComponent,
                    extractRuntimeMinRequirement(marketHit.ext, "canopus_module"));
                  const mod = runtime.modules.find(m => m.moduleId === pkg);
                  if (!mod?.active || !mod.enabled || mod.activationError || mod.version !== marketHit.appVersionCode) return pending;
                } else if (isMarketQuickApp(marketHit)) {
                  const app = apps?.find(value => value.packageName === pkg);
                  if (!app || !meetsVersion(app.version, node.minVersion) ||
                      (marketHit.appVersionCode != null && app.versionCode !== marketHit.appVersionCode)) return pending;
                } else if (!marketHit.watchfaceId || !installedDialIds?.has(marketHit.watchfaceId)) return pending;
                return { ok: true, detail: "已确认补传" };
              }
              const wid = marketHit.watchfaceId?.trim();
              if (marketHit.officialComponent?.component === "canopus") {
                const expected = marketHit.officialComponent.managerRuntime;
                const runtime = await checkRuntime(args.addr, false).catch(err => {
                  if (err instanceof RuntimeProblem && err.reason === "canopus_missing_or_inactive") return;
                  throw err;
                });
                if (runtime && expected && runtime.errorCode === 0 && !runtime.safeMode && runtime.targetId === expected.targetId &&
                    runtime.frameworkRevision === expected.frameworkRevision && isActiveConnection(args.addr)) {
                  return { ok: true, detail: "已激活" };
                }
                if (!installedDialIds || !wid || installedDialIds.has(wid) || runtime || knownCanopus(args.addr, marketHit)) {
                  return { ok: false, error: "请在手环激活匹配的 Canopus 管理器，再继续安装" };
                }
              }
              const result = await installSingleBundledMarketResource({
                marketHit: { ...marketHit, ext: { ...marketHit.ext, [installedBundleIds]: childIds } },
                addr: args.addr, isCurrent: current, installedPlugins: installedPlugins ?? [], blockedSet, installedPackages, installedDialIds,
              });
              if (result.ok) completed.set(node.key, node.id);
              return result;
            }
            return {
              ok: false,
              error: `未找到可自动安装的依赖「${node.name}」，请先在集市或插件市场安装`,
            };
          },
        });
        const dependencyError = execResult.items.find(item => item.status === "failed" &&
          item.error && /Canopus|Corona/.test(item.error))?.error;
        if (!execResult.ok && !execResult.paused && dependencyError) {
          phase4InstallOverlayStore.closeBundledSheet();
          setDialName(args.resourceName);
          installKindRef.current = "module";
          setInstallError(customInstallError(dependencyError,
            translatedInstallMessage(dependencyError) || "请在设备页检查 Canopus 和 Corona 的状态"));
          setInstallSheetPhase("error");
          return { proceedNative: false };
        }
        phase4InstallOverlayStore.updateBundledProgress(
          execResult.items,
          false,
          execResult.error,
          execResult.paused,
        );
        if (!execResult.ok) {
          return { proceedNative: false };
        }
        if (execResult.items.some(item => item.status === "failed")) {
          const proceed = await phase4InstallOverlayStore.waitForPartialDecision();
          if (!proceed || !isActiveConnection(args.addr)) return { proceedNative: false };
        }
        phase4InstallOverlayStore.closeBundledSheet();
        if (!current()) return { proceedNative: false };
        dependencies = [...completed.values()];
        const resume = execResult.resumeAfterRoot;
        if (resume) {
          afterRoot = async () => {
            if (!current()) {
              showToast("设备连接已变更，未安装后续推荐项", "info");
              return;
            }
            const busy = installBusyRef.current;
            installBusyRef.current = true;
            completed.set(plan.rootKey, args.resourceId);
            phase4InstallOverlayStore.startBundledFollowUp(args.resourceName, plan, confirm.selectedRecommendIds);
            try {
              const result = await resume();
              const failed = result.items.some(item => item.status === "failed");
              if (result.error || failed) {
                phase4InstallOverlayStore.updateBundledProgress(result.items, false,
                  result.error || "主作品已安装，未完成的推荐项可稍后补装", result.paused);
              } else {
                phase4InstallOverlayStore.closeBundledSheet();
              }
            } catch (error) {
              phase4InstallOverlayStore.closeBundledSheet();
              showToast(pluginErrorText(error, "主作品已安装，推荐项未装完"), "error");
            } finally {
              installBusyRef.current = busy;
            }
          };
        }
      } catch (err) {
        phase4InstallOverlayStore.closeBundledSheet();
        showToast(pluginErrorText(err, "未能核实捆绑资源，请稍后重试"), "error");
        return { proceedNative: false };
      } finally {
        installBusyRef.current = wasBusy;
        setInstallPreparing(null);
      }
    }

    // 2. `ext.pluginInstall` 接管与两段式模式分流
    if (args.paid && args.ext?.paidSupplement && args.hasEntityPackage) {
      return { proceedNative: true, dependencies, afterRoot };
    }
    let pi = normalized.pluginInstall;
    let moduleDeliveryId: string | undefined;
    let available = installedPlugins;
    if (!args.authorizedInstaller && args.ext?.installerPlugin && pi && pi.deliveryMode !== "companion") {
      const installer = args.ext.installerPlugin;
      const link = await requiredFlow.prepare(installer, args.resourceName, args.addr);
      if (!link || !isActiveConnection(args.addr)) return { proceedNative: false };
      const verifiedList = await fetchInstalledPlugins().catch(() => null);
      if (!verifiedList) {
        showToast("无法读取本机插件列表，请稍后重试", "error");
        return { proceedNative: false };
      }
      available = verifiedList.filter(p =>
        p.pluginId === link.localId && p.packageSha256?.toLowerCase() === installer.sha256Plain.toLowerCase());
      if (available.length !== 1 || !isActiveConnection(args.addr)) {
        showToast("无法核实接管插件版本，请重新安装", "error");
        return { proceedNative: false };
      }
      pi = { ...pi, pluginId: link.localId };
    }
    if (args.authorizedInstaller) {
      const { initial, authorize, localId } = args.authorizedInstaller;
      // 安装依赖和等用户确认可能耗时较长，实际交付前重新核对订单及插件版本。
      const plugin = grantRequirement(initial, args.resourceId, initial.plugin_id);
      if (!isActiveConnection(args.addr)) throw new Error("设备已切换，请重新选择作品");
      verifiedInstaller(initial, plugin, await fetchInstalledPlugins(), localId);
      const grant = await authorize();
      grantRequirement(grant, args.resourceId, plugin.pluginId);
      if (!isActiveConnection(args.addr)) throw new Error("设备已切换，请重新选择作品");
      const verified = verifiedInstaller(grant, plugin, await fetchInstalledPlugins(), localId);
      available = [verified];
      const fresh = normalizeResourcePluginExt(grant.ext);
      if (!fresh.pluginInstall || !["plugin_authorized", "plugin_generated"].includes(fresh.pluginInstall.deliveryMode) ||
          JSON.stringify(normalized.bundledResources) !== JSON.stringify(fresh.bundledResources) ||
          grant.resource_kind !== initial.resource_kind || !isActiveConnection(args.addr)) {
        throw new Error("交付要求已变更，请同步后重试");
      }
      moduleDeliveryId = grant.paid_delivery_id || grant.module_delivery_id;
      if (!moduleDeliveryId) throw new Error("无法核实安装授权，请重新确认安装");
      pi = { ...fresh.pluginInstall, pluginId: verified.pluginId, fallbackMode: "block" };
    }
    if (!pi) {
      return { proceedNative: true, dependencies, afterRoot };
    }

    if (pi.deliveryMode === "companion") {
      companionDevice.current = { deviceId: selectedDevice.id, resourceId: args.resourceId, variantId: args.variantId };
      startTwoStageProgress({
        resourceId: args.resourceId,
        resourceName: args.resourceName,
        deliveryMode: "companion",
        pluginName: pi.pluginName,
        phase: "stage1_installing",
        detail: "正在安装主程序…",
      });
      return { proceedNative: true, dependencies, afterRoot, companionTakeover: pi };
    }

    const takeover = await completeDirectTakeoverInstall({
      moduleDeliveryId,
      moduleSource: args.variantId && !args.authorizedInstaller
        ? (args.paid ? { paid: args.variantId } : { market: args.variantId }) : undefined,
      config: pi,
      resourceId: args.resourceId,
      resourceName: args.resourceName,
      resourceKind: args.resourceKind,
      compatibleDevices: args.compatibleDevices,
      version: args.version,
      versionCode: args.versionCode,
      deviceAddr: args.addr,
      deviceCode: xiaomiDeviceCode,
      deviceModel: connected.current.model || selectedDevice.model || null,
      isUpdate: args.isUpdate,
      hasEntityPackage: args.hasEntityPackage,
      installedPlugins: available,
      blockedPluginIds: blockedSet,
    });

    const { decision } = takeover;
    switch (decision.action) {
      case "queued":
        if (afterRoot) {
          const busy = installBusyRef.current;
          installBusyRef.current = true;
          try { await finishQueuedBundleRoot(takeover, afterRoot); }
          finally { installBusyRef.current = busy; }
        }
        return { proceedNative: false };
      case "redeem":
        phase4InstallOverlayStore.showRedeem({
          resourceName: args.resourceName,
          pluginId: decision.pluginId,
          pluginName: decision.pluginName,
          message: decision.message,
        });
        return { proceedNative: false };
      case "fallback":
        showToast(decision.message, "info");
        return { proceedNative: true, dependencies, afterRoot };
      case "failed":
        if (decision.canOfferManualFallback) {
          const useStandard = await phase4InstallOverlayStore.requestManualFallback({
            resourceName: args.resourceName,
            pluginName: decision.pluginName,
            message: decision.message,
            canFallback: true,
          });
          if (useStandard) {
            showToast("已改用盘坊标准安装", "info");
            return { proceedNative: true, dependencies, afterRoot };
          }
          return { proceedNative: false };
        }
        showToast(pluginErrorText(decision.message, "插件未能接管安装，请重新打开插件后再试"), "error");
        return { proceedNative: false };
      case "blocked":
        showToast(pluginErrorText(decision.message, "插件未能接管安装，请重新打开插件后再试"), "error");
        return { proceedNative: false };
    }
  };

  /** 集市安装：下载 → 内存解密 → 直装（安装通道按表盘 id 自动留档，之后可编辑） */
  const startMarketInstall = (
    face: MarketFace,
    skipNativeConfirm = false,
    skipPhase4 = false,
    companionTakeover?: ResourcePluginInstallConfig,
    setup?: RuntimeSetup,
  ) => {
    const inv = invoke;
    if (!inv) return;
    if (setup && !validRuntimeScope(setup.scope)) return expireRuntimeSetup();
    // 付费资源统一走 runPaidInstall，不能走免费安装通道
    if (isPaidMarketFace(face)) {
      showToast("请在详情页查看购买方式", "error");
      return;
    }
    const addr = connected.current.addr;
    if (!isDeviceConnected || !addr) {
      // 顺手拉起设备托盘：别让用户为了找连接入口满页翻
      showToast("请先连接设备", "info");
      openDeviceDrawer();
      return;
    }
    if (!officialHardwareMatches(face.officialComponent, xiaomiDeviceInfo)) {
      showToast("当前硬件型号尚未验证，暂不能安装此组件", "error");
      return;
    }
    const missing = missingRequirement(face.ext, resourceKind(face), face.officialComponent);
    if (missing) { showToast("无法核实必装组件「" + missing + "」，请刷新作品后重试", "error"); return; }
    if (!skipPhase4 && face.ext) {
      const normalized = normalizeResourcePluginExt(face.ext);
      if (normalized.pluginInstall || normalized.bundledResources.length > 0) {
        if (installBusyRef.current) return;
        void (async () => {
          const pre = await runPhase4PreInstall({
            variantId: face.variantId,
            resourceId: face.id,
            resourceName: face.name,
            resourceKind: resourceKind(face) ?? face.restype ?? "watchface",
            compatibleDevices: face.compatible_devices,
            version: face.appVersion ?? "1.0.0",
            versionCode: face.appVersionCode ?? null,
            ext: face.ext,
            isUpdate: Boolean(face.has_update),
            hasEntityPackage: hasRealEntityPackage(face.variantId),
            addr,
          });
          if (pre.proceedNative) {
            const prepared = { ...face, ext: { ...face.ext, [installedBundleIds]: pre.dependencies, [afterBundleRoot]: pre.afterRoot } };
            if (photoInstallTargetRef.current?.resource === face) photoInstallTargetRef.current.resource = prepared;
            startMarketInstall(
              prepared,
              skipNativeConfirm,
              true,
              pre.companionTakeover, setup,
            );
          }
        })();
        return;
      }
    }
    const firmwareMatch = setup
      ? selectFirmwareVariant(face, [face], xiaomiDeviceInfo, isDeviceConnected, deviceVendor())
      : marketFirmwareMatch(face);
    if (firmwareMatch) {
      if (!firmwareMatch.variant) {
        showToast(firmwareMatch.reason ?? "没有适配包", "error");
        return;
      }
      face = { ...firmwareMatch.variant, ext: { ...firmwareMatch.variant.ext,
        [installedBundleIds]: face.ext?.[installedBundleIds], [afterBundleRoot]: face.ext?.[afterBundleRoot] } };
    }
    if (firmwareMatch && (!xiaomiDeviceInfo || !xiaomiDeviceCode)) {
      showToast("尚未读取到完整设备型号或固件版本，请稍后再试", "error");
      return;
    }
    // Canopus 模块走独立队列命令（精确固件校验 + 显式二次确认后入队，不走普通表盘通道）
    if (isCanopusModule(face) || isResourcePack(face)) {
      const pack = isResourcePack(face);
      if (!xiaomiDeviceInfo || !xiaomiDeviceCode) {
        showToast("尚未读取到完整设备型号或固件版本，请稍后再试", "error");
        return;
      }
      if (!skipNativeConfirm) {
        setNativeInstallAsk({
          setup,
          name: pack ? face.name : moduleName(face.name, resourcePackage(face)), pack, module: !pack,
          notice: pack ? packNotice(resourceProfile(face)?.themeId || resourcePackage(face)) : "需先激活 Canopus。模块会改变系统行为，不兼容的版本可能导致设备反复重启。",
          deviceLabel: deviceCodeLabel(xiaomiDeviceCode),
          firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
          onConfirm: () => {
            setNativeInstallAsk(null);
            startMarketInstall(face, true, true, companionTakeover, setup);
          },
        });
        return;
      }
      const { firmwareVersion } = xiaomiDeviceInfo;
      void queueDeviceResource({
        packageKind: pack ? "resource_pack" : "canopus_module",
        themeId: pack ? resourceProfile(face)?.themeId || resourcePackage(face) || undefined : undefined,
        source: "free",
        deviceAddr: addr,
        resourceId: face.id,
        variantId: face.variantId,
        name: pack ? face.name : moduleName(face.name, resourcePackage(face)),
        deviceCode: xiaomiDeviceCode,
        firmwareVersion,
        exactFirmwares: resolveCanopusExactFirmwares(face, face.ext),
        pluginId: null,
      }, face, face.ext?.requiredPlugin, setup);
      return;
    }
    const firmwareTarget = firmwareMatch && xiaomiDeviceInfo && xiaomiDeviceCode ? {
      model: xiaomiDeviceInfo.model,
      productDevice: xiaomiDeviceInfo.productDevice,
      firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
      deviceCode: xiaomiDeviceCode,
    } : null;
    // 后台屏蔽了 9 Pro：列表里看不到它，这里兜住旧详情页/旧卡片
    if (face.block9Pro && marketNinePro) {
      showToast("这个表盘不支持小米手环 9 Pro", "error");
      return;
    }
    // 后台按型号屏蔽（目前是红米手表 5，与红米 6 同屏只能靠代号区分）
    if (marketBlockedForDevice(face)) {
      showToast(`这个表盘不支持${deviceCodeLabel(marketDeviceCode)}`, "error");
      return;
    }
    // 认不出本机屏幕（新型号不在型号表里）：没有匹配依据就不装，
    // 否则只能盲发一个包过去，等手表用 OpNotSupport 拒绝（2026-11-12 事故）。
    if (!firmwareMatch && !marketScreen) {
      showToast("暂不支持你的设备", "error");
      return;
    }
    if (!firmwareMatch && !marketMatchesDevice(face)) {
      showToast("这个表盘不适配你的设备", "error");
      return;
    }
    if (installBusyRef.current) return;
    if (firmwareTarget && !skipNativeConfirm && xiaomiDeviceInfo) {
      setNativeInstallAsk({
        setup,
        name: face.name,
        deviceLabel: deviceCodeLabel(xiaomiDeviceCode),
        firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
        onConfirm: () => {
          setNativeInstallAsk(null);
          startMarketInstall(face, true, true, companionTakeover, setup);
        },
      });
      return;
    }
    installBusyRef.current = true;
    const isNative = !!firmwareTarget;
    const isApp = !isNative && isMarketQuickApp(face);
    const xiaomiQuickApp = isApp && deviceVendor() === "xiaomi";
    marketTarget.current = { face, addr, companionTakeover, setup };
    customInstallTaskRef.current = null;
    setInstallSource("market");
    installKindRef.current = isApp ? "quickapp" : "watchface";
    setDialName(face.name);
    setInstallError(null);
    // 集市安装是单包，没有中断出口；上一次付费安装的「部分完成」提示不能带到成功浮层
    setInstallStoppable(false);
    setInstallStopRequested(false);
    setInstallPartial(null);
    setInstallProgress(2);
    resetInstallEta();
    setProgressPhase(isApp ? "正在下载快应用…" : isNative ? "正在下载原生应用…" : "正在下载表盘…");
    // 不跳全屏安装页：原地升起底部浮层（确认页先退回去）
    void (async () => {
      try {
        const required = face.ext?.requiredPlugin;
        const link = required ? await requiredFlow.prepare(required, face.name, addr, resourceProfile(face)?.installMode === "supplement") : null;
        if (required && !link) return;
        openInstallSheet();
        deviceBusy.current = true;
        installBeat.current = Date.now();
        setInstalledGenPlan(null);
        const installedId = (await withStallGuard(
          inv("market_install", {
            addr,
            variantId: face.variantId,
            productId: face.id,
            deviceName: connected.current.name || null,
            deviceModel: connected.current.model || null,
            faceName: face.name,
            restype: isApp ? "quickapp" : "watchface",
            firmwareTarget,
            deviceCode: xiaomiDeviceCode ?? resourceDeviceCode(face)
          })
        )) as string | null;
        setInstallProgress(100);
        if (!isApp) await refreshDials(addr, true);
        // 本地安装记录已在 Rust 侧写好；界面先把这张卡的状态落下去，再后台拉一次校准
        const markInstalled = (f: MarketFace) =>
          f.id === face.id ? { ...f, installed: true, has_update: false } : f;
        if (isApp || isNative) {
          setMarketApps(prev => prev.map(markInstalled));
          void loadMarketApps(true);
          if (isApp) {
            confirmQuickApp(addr, resourcePackage(face) ?? installedId, face.name, resourceVersionCode(face), face.appVersion);
            void refreshQuickApps(addr, true);
          }
        } else {
          setMarketFaces(prev => prev.map(markInstalled));
          void loadMarket(true);
        }
        setMarketDetail(prev =>
          prev && prev.id === face.id ? { ...prev, installed: true, has_update: false } : prev
        );
        // 从照片表盘页发起的安装：成功浮层直接给「去做壁纸」，不依赖服务端是否配了方案
        const photoTarget = photoInstallTargetRef.current;
        if (photoTarget?.resource === face && !isNative && isActiveDevice(addr)) {
          const id = installedId || face.watchfaceId;
          if (id) setInstalledGenPlan({ id, addr, photo: true });
        }
        photoInstallTargetRef.current = null;
        if (paidBound) void refreshPaidProductsBg();
        void refreshPaidInstalls();
        if (!setup && face.officialComponent?.component === "canopus") {
          setInstalledNativeGuide({
            name: face.name, status: "Canopus 已安装，等待激活",
            steps: [{ title: "请在手环点 Run", desc: "切到 Canopus 激活表盘，点 Run，再回到原作品继续安装。" }],
          });
        } else if (!setup && isNative) {
          setInstalledNativeGuide(nativeGuide(face.name, resourceProfile(face)));
        }
        setInstallProgress(100);
        setProgressPhase(isNative ? "安装完成，请在手环上激活" : isApp ? "快应用已安装" : "表盘已安装");
        const linkedId = isApp ? resourcePackage(face) ?? installedId : installedId;
        if (linkedId) forgetInstalledResource(addr, isApp ? "appPackage" : "watchfaceId", linkedId);
        if (isNative || face.officialComponent || resourceProfile(face) || companionTakeover || face.ext?.[installedBundleIds]?.length) {
          recordResource(selectedDevice.id, face, face.id, face.name, linkedId, companionTakeover ? "supplement" : undefined);
        }
        if (linkedId) writeLink(linkKey(addr, isApp ? "app" : "dial", linkedId), link);
        if (!companionTakeover) await face.ext?.[afterBundleRoot]?.();
        if (link) { finishRequired(addr, face.name, link, resourceProfile(face)?.installMode === "supplement"); return; }
        if (companionTakeover) updateTwoStageProgress({ phase: "stage1_succeeded" });
        if (setup) {
          closeInstallSheet();
          setRuntimeSetup(prev => prev === setup ? { ...setup, installed: "canopus" } : prev);
          return;
        }
        setInstallSheetPhase("done");
        if (companionTakeover) {
          const installedPlugins = await fetchInstalledPlugins().catch(() => null);
          if (!installedPlugins) {
            updateTwoStageProgress({ phase: "failed", error: "主程序已安装，无法读取本机插件列表，请稍后补装配套素材" });
            return;
          }
          const ksSnapshot = getPluginSyncState().killSwitch;
          const { blockedPluginIds } = evaluateInstalledPluginsKillSwitch(
            installedPlugins,
            ksSnapshot.rules,
          );
          const companion = await completeTwoStageCompanionInstall({
            config: companionTakeover,
            resourceId: face.id,
            resourceName: face.name,
            resourceKind: resourceKind(face) ?? face.restype ?? "other",
            compatibleDevices: face.compatible_devices,
            version: face.appVersion ?? "1.0.0",
            versionCode: face.appVersionCode ?? null,
            deviceAddr: addr,
            deviceCode: xiaomiDeviceCode,
            deviceModel: connected.current.model || selectedDevice.model || null,
            isUpdate: Boolean(face.has_update),
            installedPlugins,
            blockedPluginIds: new Set(blockedPluginIds),
            onRedeem: (decision) => {
              phase4InstallOverlayStore.showRedeem({
                resourceName: face.name,
                pluginId: decision.pluginId,
                pluginName: decision.pluginName,
                message: decision.message,
              });
            },
          });
          await finishQueuedBundleRoot(companion, face.ext?.[afterBundleRoot]);
        }
        if (photoTarget?.resource !== face && !isApp && !isNative && installedId) void checkInstalledGenerator(addr, installedId);
      } catch (err) {
        // humanize 同时记录失败事件，两个界面共用一次结果。
        const error = humanize(err, "install_market", xiaomiQuickApp);
        if (companionTakeover) updateTwoStageProgress({ phase: "failed", error });
        setInstallError(error);
        setInstallSheetPhase("error");
      } finally {
        deviceBusy.current = false;
        installBusyRef.current = false;
      }
    })();
  };

  /** 集市快应用点「卸载」：先走确认弹窗，确认后才真的从设备删除 */
  const requestUninstallMarketApp = (app: MarketFace, pkgOverride?: string) => {
    const pkg = (pkgOverride || resourcePackage(app) || "").trim();
    const paid = isPaidMarketFace(app);
    setUninstallConfirmApp({
      packageName: pkg,
      name: app.name,
      version: app.appVersion || undefined,
      marketApp: paid ? undefined : (pkg && !app.appPackage ? { ...app, appPackage: pkg } : app),
    });
  };

  const clearDialInstallState = (id: string) => {
    void refreshPaidInstalls();
    if (paidBound) void refreshPaidProductsBg();
    const clear = (f: MarketFace) =>
      (f.watchfaceId || "").trim() === id ? { ...f, installed: false, has_update: false } : f;
    setMarketFaces(prev => prev.map(clear));
    setMarketApps(prev => prev.map(clear));
    setMarketDetail(prev => (prev ? clear(prev) : prev));
    const matchedKeys = new Set(
      paidInstalls
        .filter(r => r.dials.some(d => d.trim() === id))
        .map(r => `${r.product_id}:${r.variant_id}`),
    );
    setPaidProducts(prev =>
      prev.map(pp => ({
        ...pp,
        variants: pp.variants.map(vv => {
          const matchesPkg = (vv.packages ?? []).some(p => (p.watchface_id || "").trim() === id);
          const matchesRec = matchedKeys.has(`${pp.product_id}:${vv.variant_id}`);
          return matchesPkg || matchesRec ? { ...vv, installed: false, has_update: false } : vv;
        }),
      })),
    );
  };

  const photoSources = liveDialsAddr && dialSources.current?.addr === liveDialsAddr && isActiveConnection(liveDialsAddr)
    ? dialSources.current.rows : undefined;
  const findInstalledDialForMarketFace = (
    face: MarketFace,
    ownedPaid?: PaidProduct,
    ownedVariant?: PaidVariant | null,
  ): InstalledDial | null => {
    if (invoke && (!validRemovalSession(displayedSession) || liveDialsAddr !== displayedSession.addr)) return null;
    const candidateIds = new Set<string>();
    const directId = (face.watchfaceId || "").trim();
    if (directId) candidateIds.add(directId);
    for (const pkg of ownedVariant?.packages ?? []) {
      const wid = (pkg.watchface_id || "").trim();
      if (wid) candidateIds.add(wid);
    }
    if (ownedPaid && ownedVariant) {
      for (const rec of paidInstalls) {
        if (rec.product_id === ownedPaid.product_id && rec.variant_id === ownedVariant.variant_id) {
          for (const id of rec.dials) {
            const wid = id.trim();
            if (wid) candidateIds.add(wid);
          }
        }
      }
    }
    if (candidateIds.size === 0) return null;
    const matches = (d: InstalledDial) => candidateIds.has(d.id) &&
      (!(isAlbumFace(face) || d.isPhotoDial) || belongsToPhoto(photoSources?.[d.id], face, ownedPaid, ownedVariant, d.id));
    return dials.find(d => d.isCurrent && matches(d)) ?? dials.find(matches) ?? null;
  };

  const isDialEditableOnDevice = (d: InstalledDial) =>
    !!editorFor("dial", d.id) || !luaIds.current[d.id] &&
    !nativeIds.current[d.id] &&
    selectedDevice.brand !== "vivo" &&
    (!invoke || !!archivedIds.current[d.id] || !!videoDialProjects[d.id]);

  /**
   * 当前设备品牌。同屏跨品牌（vivo 432×514 与红米 5/6）必须靠它选设备行，
   * 只看屏幕会把 .bin 发给 vivo、把 .rpk 发给小米。
   * 已连接时以连接地址对应的设备为准，避免 selectedDevice 还是默认小米设备时误判。
   */
  function deviceVendor(): "xiaomi" | "vivo" {
    const addr = connected.current.addr;
    if (isDeviceConnected && addr) {
      const dev = mockDevicesList.find((d) => d.id === addr);
      if (dev?.brand === "vivo") return "vivo";
      if (dev?.brand === "xiaomi") return "xiaomi";
      if (readVivoDevices().some((v) => v.id === addr)) return "vivo";
      if (selectedDevice.id === addr && selectedDevice.brand === "vivo") return "vivo";
    }
    return selectedDevice.id ? selectedDevice.brand ?? "xiaomi" : uiBrand;
  }

  const helpBrand = connectFailure ? failureBrand : connectingId && connectBrand.current ? connectBrand.current : uiBrand;
  const openConnectionHelp = () => {
    setConnectFailure(null);
    helpFromDrawer.current = false;
    pushRoute("connect-help");
  };

  // 「连不上帮助页」打开时才查询官方健康 App 状态；离开页面后停止监听，回到前台自动刷新
  const connectHelpFitness = useFitnessAppStatus({
    vendor: helpBrand,
    enabled: currentStep === "connect_help",
  });

  // 视频页只在小米设备上展示；连接/切到 vivo 时如果还停在视频页，直接退回首页
  useEffect(() => {
    if (deviceVendor() === "vivo" && ["photo_home", "photo_templates", "photo_trial"].includes(currentStep)) {
      setPhotoInstallAsk(null);
      resetStackTo("main/home");
      return;
    }
    if (currentStep === "video_watchface" && deviceVendor() === "vivo") {
      showToast("视频表盘仅支持小米设备", "error");
      goBackOr("main/home");
    }
  }, [currentStep, isDeviceConnected, selectedDevice.id, selectedDevice.brand, mockDevicesList]);

  /**
   * 这个资源里能装哪个设备行（按本机屏幕 + 品牌匹配）。
   * 认不出屏幕（新型号不在型号表里）时**绝不猜**：宁可显示「暂不支持你的设备」，
   * 也不能取第一行 —— 那会把别的型号的包发给用户（2026-11-12 红米手表6 活力版
   * q65acn 被发成手环 10/11，装一次失败一次）。
   */
  const paidFirmwareMatch = useCallback((p: PaidProduct) => {
    if (isPurePluginDeliveryProduct(p)) return null;
    if (!isFirmwareBound(p) && !p.variants.some(isFirmwareBound)) return null;
    return selectFirmwareVariant(p, p.variants, xiaomiDeviceInfo, isDeviceConnected, resourceVendor, xiaomiSavedModel);
  }, [xiaomiDeviceInfo, isDeviceConnected, resourceVendor, xiaomiSavedModel]);

  const liveQuickApps = infoAddr && quickAppsAddr.current === infoAddr ? quickApps : null;
  const matchPaidVariant = useCallback((p: PaidProduct) => {
    const firmwareMatch = paidFirmwareMatch(p);
    if (firmwareMatch) return firmwareMatch;
    if (!paidScreen) return { variant: null };
    const hit = selectPaidVariant(p, paidScreen, resourceVendor, xiaomiDeviceInfo, xiaomiSavedModel);
    if (!hit || !isPaidQuickApp(p, hit)) return { variant: hit };
    const pkg = resourcePackage(hit) ?? resourcePackage(p);
    const installed = liveQuickApps?.find(app => app.packageName === pkg);
    const latest = resourceVersionCode(hit) ?? resourceVersionCode(p) ?? parseVersionCode(hit.latest_version);
    return { variant: paidQuickAppStatus(hit, latest, installed) };
  }, [paidFirmwareMatch, paidScreen, resourceVendor, xiaomiDeviceInfo, xiaomiSavedModel, liveQuickApps]);

  const paidResources = useMemo(
    () => resolvePaidResources(paidProducts, isDeviceConnected, matchPaidVariant),
    [paidProducts, isDeviceConnected, matchPaidVariant],
  );

  const confirmedDialIds = useMemo(() =>
    isDeviceConnected && (!invoke || (infoAddr && confirmedDialsAddr === infoAddr))
      ? new Set(dials.map(d => d.id)) : null,
    [isDeviceConnected, invoke, infoAddr, confirmedDialsAddr, dials]);
  const { marketUpdates, paidUpdateDials, marketUpdateDials } = useMemo(() => {
    const paidUpdateDials = new Map<string, { product: PaidProduct; variant: PaidVariant }>();
    const marketUpdateDials = new Map<string, MarketFace>();
    const stateCtx = {
      paidProducts, paidFirmwareMatch, marketFirmwareMatch, isDeviceConnected, matchPaidVariant,
      variantMatchesVendor, deviceVendor, marketMatchesDevice, marketNinePro, marketBlockedForDevice,
      xiaomiDeviceInfo, selectedDevice,
    };
    const marketUpdates = collectMarketUpdates({
      faces: marketFaces, apps: marketApps, paid: paidResources.rows, plugins: marketPlugins.candidates,
      connected: isDeviceConnected, screen: paidScreen ?? marketScreen,
      device: { vivo: resourceVendor === "vivo", code: marketDeviceCode, info: xiaomiDeviceInfo, model: selectedDevice.model },
      installState: face => marketInstallState(face, stateCtx),
      installed: (face, product, variant) => {
        if (!isFirmwareBound(face) && isMarketQuickApp(face)) {
          const pkg = resourcePackage(variant) ?? resourcePackage(product) ?? resourcePackage(face);
          return isMarketQuickAppInstalled(pkg, !!(variant ?? face).installed, { quickApps, quickAppsLive: !!liveQuickApps });
        }
        if (isFirmwareBound(face) && !(variant ?? face).installed) return false;
        if (!marketUsesDial(face)) return true;
        const ids = updateDialIds(face, product, variant, paidInstalls, confirmedDialIds);
        if (!ids) return true;
        for (const id of ids) {
          if (product && variant) paidUpdateDials.set(id, { product, variant });
          else marketUpdateDials.set(id, face);
        }
        return ids.length > 0;
      },
    });
    return { marketUpdates, paidUpdateDials, marketUpdateDials };
  }, [marketFaces, marketApps, paidResources, marketPlugins.candidates, isDeviceConnected, paidScreen, marketScreen,
    resourceVendor, marketDeviceCode, xiaomiDeviceInfo, selectedDevice, marketNinePro, xiaomiDeviceCode,
    quickApps, liveQuickApps, confirmedDialIds, paidInstalls, marketBlockedForDevice,
    displayedSession.addr, displayedSession.connection, displayedSession.view]);

  // 设备页只将同一份清单按应用包名 / 表盘编号建立索引，不另算更新。
  const updatesByPackage = useMemo(() => quickAppUpdates(marketUpdates), [marketUpdates]);
  const paidUpdateCount = marketUpdates.filter(row => row.kind === "paid").length;

  const paidCheck = updateCheck(paidRead === paidListGenRef.current,
    paidSnapshotStatus === "error", paidStatusKnown && (!paidBound || paidSnapshotStatus === "confirmed"));
  const dialCheck = updateCheck(dialsLoading, dialReadFailed, deviceCounts.dials != null);
  const appCheck = updateCheck(quickAppsLoading, appReadFailed, deviceCounts.apps != null);
  const { syncState, marketState, installed: installedPlugins } = marketPlugins;
  const hasPlugins = installedPlugins.length > 0;
  const pluginCheck = updateCheck(
    marketPlugins.readingInstalled || marketPlugins.loading || (hasPlugins && syncState.syncing),
    marketPlugins.listFailed || (marketState !== "idle" && marketState !== "ok") || (hasPlugins && !!syncState.lastError),
    !hasPlugins || (marketState === "ok" && syncState.lastSyncedAt != null),
  );
  const screenCheck = paidScreenCheck === "ready" && ![paidScreen, marketScreen].some(s => s && s[0] > 0 && s[1] > 0)
    ? "failed" : paidScreenCheck;
  const updatesStatus = marketUpdateStatus(marketUpdates.length, isDeviceConnected, invoke
    ? [facePager.check, appPager.check, paidCheck, screenCheck, dialCheck, appCheck, pluginCheck] : []);
  const retryMarketUpdates = () => {
    if (screenCheck === "failed") setScreenRetry(n => n + 1);
    if (facePager.check === "failed") void loadMarket();
    if (appPager.check === "failed") void loadMarketApps();
    if (paidCheck === "failed") {
      if (paidBound) void loadPaidList(true);
      else {
        setPaidSnapshotStatus("idle");
        void readPaidStatus().then(st => {
          if (st?.bound) void loadPaidList(true);
        }).catch(() => setPaidSnapshotStatus("error"));
      }
    }
    if (infoAddr && isActiveConnection(infoAddr) && !deviceBusy.current) {
      if (dialCheck === "failed") void refreshDials(infoAddr);
      if (appCheck === "failed") void refreshQuickApps(infoAddr);
    }
    if (pluginCheck === "failed") {
      if (marketPlugins.listFailed) void marketPlugins.loadInstalled();
      if (marketState !== "ok") void marketPlugins.loadMarket();
      if (hasPlugins && syncState.lastError) void syncPluginUpdatesAndKillSwitch({ installed: installedPlugins });
    }
  };

  /**
   * 已购资源对应的集市条目：卡片封面与「点卡片看详情」都复用集市数据。
   * 优先按 paidProductId 匹配；服务端没给 id 时按同名兜底。
   * 同一个资源有多条（多屏/多品牌）时，先挑和当前设备行（或本机屏幕）一致的那条。
   * 屏幕已知却挑不到同屏条目时**不退回第一条**：那多半是列表还是上一台设备拉的那批，
   * 显示出来就是错型号的预览图；宁可退回手表占位图标，等列表刷新到位再出图。
   */
  const findMarketFaceForPaid = (
    p: PaidProduct,
    variant?: PaidVariant | null
  ): MarketFace | undefined => {
    if (variant?.maintenance) return undefined;
    const purpose = paidPurpose(p, variant);
    let screen: [number, number] | null = paidScreen;
    const vs = variant?.screen;
    if (vs && vs[0] && vs[1]) screen = [vs[0], vs[1]];
    const pick = (list: MarketFace[]) => {
      if (screen) {
        const hit = list.find(
          f => f.screen[0] === screen[0] && f.screen[1] === screen[1]
        );
        if (hit) return hit;
        // 屏幕已知却没有同屏条目：列表多半还是上一台设备的（换设备瞬间），
        // 返回 undefined 让卡片先退回占位图标，不拿别的型号的封面顶上。
        return undefined;
      }
      return list[0];
    };
    const catalogue = purpose === "watchface" ? marketFaces : marketApps;
    const byId = catalogue.filter(
      f => !!f.paidProductId && f.paidProductId === p.product_id && resourcePurpose(f) === purpose
    );
    if (byId.length > 0) return pick(byId);
    // 应用、扩展和资源包只按作品 ID 关联，不能靠同名把不同授权合并。
    if (purpose !== "watchface") return;
    if (p.creatorName || p.creator_name || p.variants.some(v => v.creatorName || v.creator_name)) return undefined;
    // 老服务端可能没带 paidProductId：按同名兜底（只认付费条目，别误伤免费表盘）
    const name = p.name.trim();
    if (!name) return undefined;
    const byName = marketFaces.filter(f => f.kind !== "free" && f.name.trim() === name);
    return byName.length > 0 ? pick(byName) : undefined;
  };

  const {
    paidCompanionRequest, dispatchPaidCompanion, authorizePaidInstaller,
    showPaidAccessIssue, readPaidSelection, transferPaidResource,
  } = createPaidTransfer({
    selectedDevice, connected, connectedStateRef, xiaomiDeviceInfo, xiaomiDeviceCode,
    infoAddr, confirmedDialIds, paidAfdianBound, isActiveConnection, requiredFlow,
    withStallGuard, discardPaidBatch, finishQueuedBundleRoot, runPhase4PreInstall,
    setDialName, setInstallSource, setInstallError, setInstallSheetPhase,
  });

  const installBundledPaid = async (face: MarketFace, addr: string, dependencies: string[]): Promise<BundledInstallNodeResult> => {
    const product = findOwnedPaidForMarketFace(face, paidProductsRef.current);
    const variant = product && matchPaidVariant(product).variant;
    if (!product || !variant || paidVariantPaused(paidProductsRef.current, product.product_id, variant))
      return { ok: false, error: "请刷新已购授权并核对设备适配" };
    const ext = { ...product.ext, ...variant.ext };
    const config = normalizeResourcePluginExt(ext).pluginInstall;
    const companion = config?.deliveryMode === "companion" ? config : undefined;
    const finish = async (): Promise<BundledInstallNodeResult> => {
      if (ext.paidSupplement) {
        const row = paidSupplementRecord(selectedDevice.id, product.product_id, variant.variant_id, ext.paidSupplement);
        if (!row || !current()) return { ok: false, pause: "请先核对本体安装记录" };
        return await paidSupplement.transfer(row, false, true) ? { ok: true, detail: "补传完成" } :
          { ok: false, pause: "补传尚未确认，请在设备详情复核" };
      }
      if (!companion) return { ok: true, detail: "已安装正式版" };
      const request = await paidCompanionRequest(product, variant, companion, addr, xiaomiDeviceCode ?? resourceDeviceCode(variant));
      if (!current()) return { ok: false, pause: paidTargetChanged };
      const { result, terminal } = await waitForPluginQueueTask(
        () => dispatchPluginResourceInstall({ ...request, hasEntityPackage: true }),
        ({ decision }) => decision.outcome.kind === "queued" ? decision.outcome.taskId : null,
        watchBundleQueue(addr),
      );
      if (!result) return { ok: false, pause: unknownInstall };
      const { decision } = result;
      if (!terminal?.unconfirmed && decision.outcome.kind === "queued" && decision.outcome.taskId) dismissStandalonePluginQueueTask(decision.outcome.taskId);
      if (!terminal?.ok) {
        if (terminal?.message === unknownInstall || decision.outcome.kind === "queued" && !terminal)
          return { ok: false, pause: unknownInstall };
        return { ok: false, error: terminal?.message || decision.message || "配套素材未传送完成" };
      }
      completeSupplement(selectedDevice.id, product.product_id, variant.variant_id);
      return { ok: true, detail: "配套素材已传送", pause: terminal.rebootRequired ? rebootNotice : undefined };
    };
    const firmware = paidFirmwareMatch(product);
    const firmwareTarget = firmware && xiaomiDeviceCode && xiaomiDeviceInfo ? {
      model: xiaomiDeviceInfo.model, productDevice: xiaomiDeviceInfo.productDevice,
      firmwareVersion: xiaomiDeviceInfo.firmwareVersion, deviceCode: xiaomiDeviceCode,
    } : null;
    const cancelled = { ok: false, pause: "已取消配套资源安装" };
    const token = connectToken.current;
    const current = () => token === connectToken.current && isActiveConnection(addr);
    const pack = isResourcePack(variant) || isResourcePack(product);
    const module = isCanopusModule(variant) || isCanopusModule(product);
    let batch: PaidBatch | undefined;
    let fileIds: string[] | null = null;
    try {
      if (ext.paidSupplement && variant.installed && !variant.has_update &&
        paidSupplementRecord(selectedDevice.id, product.product_id, variant.variant_id, ext.paidSupplement)) {
        if (ext.requiredPlugin && !await requiredFlow.prepare(ext.requiredPlugin, product.name, addr)) return cancelled;
        return await finish();
      }
      if (firmware) {
        if (!firmwareTarget || firmware.variant?.variant_id !== variant.variant_id)
          return { ok: false, error: firmware.reason || "当前固件不适配" };
        const approved = await new Promise<boolean>(resolve => setNativeInstallAsk({
          name: product.name, pack, module, deviceLabel: deviceCodeLabel(firmwareTarget.deviceCode),
          firmwareVersion: firmwareTarget.firmwareVersion,
          notice: pack ? packNotice(ext.resourceProfile?.themeId || resourcePackage(variant)) :
            module ? "需先激活 Canopus。模块会改变系统行为，不兼容的版本可能导致设备反复重启。" : undefined,
          onConfirm: () => { setNativeInstallAsk(null); resolve(true); }, onCancel: () => resolve(false),
        }));
        if (!approved) return cancelled;
      } else if (!isPaidQuickApp(product, variant)) {
        const selection = await readPaidSelection(product, variant, addr);
        batch = selection.batch;
        fileIds = selection.autoInstall ? selection.selected :
          await new Promise<string[] | null>(resolve => setInstallPicker({ ...selection.picker, onBundlePick: resolve }));
        if (!fileIds) { batch = undefined; return cancelled; }
      }
      if (!current()) return { ok: false, pause: paidTargetChanged };
      const link = ext.requiredPlugin ? await requiredFlow.prepare(ext.requiredPlugin, product.name, addr) : null;
      if (ext.requiredPlugin && !link) return cancelled;
      const latest = findOwnedPaidForMarketFace(face, paidProductsRef.current);
      if (!latest || latest.product_id !== product.product_id || matchPaidVariant(latest).variant?.variant_id !== variant.variant_id ||
        paidVariantPaused(paidProductsRef.current, product.product_id, variant) || !current())
        return { ok: false, pause: "授权或设备已变更，请重新安装" };
      if (firmwareTarget && (module || pack)) {
        await checkRuntime(addr, pack, undefined, extractRuntimeMinRequirement(ext, pack ? "resource_pack" : "canopus_module"));
        if (!current()) return { ok: false, pause: paidTargetChanged };
        const { result, terminal } = await waitForPluginQueueTask(() => enqueueCanopusModuleInstall({
          packageKind: pack ? "resource_pack" : "canopus_module", source: "paid", deviceAddr: addr,
          themeId: pack ? ext.resourceProfile?.themeId || resourcePackage(variant) || undefined : undefined,
          resourceId: product.product_id, variantId: variant.variant_id, name: product.name,
          deviceCode: firmwareTarget.deviceCode, firmwareVersion: firmwareTarget.firmwareVersion,
          exactFirmwares: resolveCanopusExactFirmwares(variant, ext), pluginId: null,
        }, !pack), value => value.ok ? value.taskId : null, watchBundleQueue(addr));
        if (!result) return { ok: false, pause: unknownInstall };
        if (result.taskId && !terminal?.unconfirmed) dismissStandalonePluginQueueTask(result.taskId);
        if (result.ok && (!terminal || terminal.unconfirmed)) return { ok: false, pause: terminal?.message || unknownInstall };
        if (!terminal?.ok) return { ok: false, error: terminal?.message || result.message };
        recordResource(selectedDevice.id, { ...variant, resourceKind: pack ? "resource_pack" : "canopus_module", ext }, product.product_id, product.name,
          pack ? terminal.themeId : terminal.moduleId, companion ? "supplement" : undefined, dependencies);
        if (terminal.rebootRequired) {
          if (ext.paidSupplement) {
            const row = paidSupplementRecord(selectedDevice.id, product.product_id, variant.variant_id, ext.paidSupplement);
            if (row) await paidSupplement.transfer(row, true, true);
            return { ok: false, pause: rebootNotice };
          }
          return { ok: true, pause: rebootNotice };
        }
        return await finish();
      }
      deviceBusy.current = true;
      installBeat.current = Date.now();
      const { r } = await transferPaidResource(product, variant, addr, fileIds, batch, firmwareTarget, link, companion, dependencies);
      if (r?.cancelled) return cancelled;
      const total = Math.max(1, fileIds?.length ?? 0, r?.total ?? 0);
      if (!r?.installed) return { ok: false, pause: unknownInstall };
      if (r.installed < total)
        return { ok: false, pause: `已确认安装 ${r.installed}/${total} 款，请先在手表上核对其余款式，避免重复安装` };
      batch = undefined;
      void refreshPaidProductsBg();
      void refreshPaidInstalls();
      return await finish();
    } catch (error) {
      const pause = bundleInstallPause(error);
      if (pause) return { ok: false, pause };
      const message = paidBatchIssue(error) || purchaseIssue(error, paidAfdianBound) || humanize(error, "install_paid");
      if (!current()) return { ok: false, pause: paidTargetChanged };
      if (/CANCELLED_BY_USER|已取消/.test(String(error))) return cancelled;
      return { ok: false, error: message };
    } finally {
      discardPaidBatch(batch);
      deviceBusy.current = false;
    }
  };

  const runPaidInstall = (
    product: PaidProduct,
    variant: PaidVariant | null,
    skipPhase4 = false,
    companionTakeover?: ResourcePluginInstallConfig,
    skipCanopusConfirm = false,
  ) => {
    const inv = invoke;
    if (!inv) return;
    const addr = connected.current.addr;
    if (!isDeviceConnected || !addr) {
      showToast("请先连接设备", "info");
      openDeviceDrawer();
      return;
    }
    if (paidVariantPaused(paidProductsRef.current, product.product_id, variant)) {
      if (companionTakeover) updateTwoStageProgress({ phase: "failed", error: paidMaintenanceNotice });
      showToast(paidMaintenanceNotice, "info");
      return;
    }
    const mergedExt = { ...product.ext, ...variant?.ext };
    const missing = missingRequirement(mergedExt, variant ? resourceKind(variant) : resourceKind(product));
    if (missing) { showToast("无法核实必装组件「" + missing + "」，请刷新作品后重试", "error"); return; }
    if (isPurePluginDeliveryProduct(product)) {
      if (installBusyRef.current) return;
      installBusyRef.current = true;
      setInstallPreparing(product.product_id);
      void authorizePaidInstaller(product, addr, normalizeResourcePluginExt(product.ext).pluginInstall?.pluginId || "")
        .catch(err => {
          const error = customInstallError(err, guideUpgrade(err) || pluginErrorText(err, "无法核实配套插件授权，请核对购买账号后重试"), "install_paid");
          if (!showPaidAccessIssue(product, err)) showToast(error, "error");
        })
        .finally(() => { installBusyRef.current = false; setInstallPreparing(null); });
      return;
    }
    if (!skipPhase4) {
      const normalized = normalizeResourcePluginExt(mergedExt);
      if (normalized.pluginInstall || normalized.bundledResources.length > 0) {
        if (installBusyRef.current) return;
        void (async () => {
          const pre = await runPhase4PreInstall({
            paid: true, resourceId: product.product_id, variantId: variant?.variant_id,
            resourceName: product.name,
            resourceKind: (variant ? resourceKind(variant) : null) ?? resourceKind(product) ?? "watchface",
            compatibleDevices: variant?.compatible_devices,
            version: variant?.latest_version ?? "1.0.0",
            versionCode: variant?.versionCode ?? variant?.version_code ?? null,
            ext: mergedExt,
            isUpdate: Boolean(variant?.has_update),
            hasEntityPackage: hasRealEntityPackage(variant?.variant_id),
            addr,
          });
          if (pre.proceedNative) {
            if (!variant) {
              showToast("该纯插件作品没有可回退的实体安装包", "error");
              return;
            }
            const prepared = { ...variant, ext: { ...variant.ext,
              [installedBundleIds]: pre.dependencies, [afterBundleRoot]: pre.afterRoot } };
            if (photoInstallTargetRef.current?.resource === variant) photoInstallTargetRef.current.resource = prepared;
            runPaidInstall(product, prepared, true, pre.companionTakeover, skipCanopusConfirm);
          }
        })();
        return;
      }
    }
    if (!variant) {
      showToast("该作品暂无适配当前设备的实体安装包", "error");
      return;
    }
    const firmwareMatch = paidFirmwareMatch(product);
    if (firmwareMatch) {
      if (!firmwareMatch.variant) {
        if (companionTakeover) {
          updateTwoStageProgress({
            phase: "failed",
            error: firmwareMatch.reason ?? "没有适配包",
          });
        }
        showToast(firmwareMatch.reason ?? "没有适配包", "error");
        return;
      }
      const matchedVariant = { ...firmwareMatch.variant, ext: { ...firmwareMatch.variant.ext,
        [installedBundleIds]: variant.ext?.[installedBundleIds], [afterBundleRoot]: variant.ext?.[afterBundleRoot] } };
      const pack = isResourcePack(matchedVariant) || isResourcePack(product);
      if (isCanopusModule(firmwareMatch.variant) || isCanopusModule(product) || pack) {
        if (!xiaomiDeviceInfo || !xiaomiDeviceCode) {
          if (companionTakeover) {
            updateTwoStageProgress({
              phase: "failed",
              error: "尚未读取到完整设备型号或固件版本，请稍后再试",
            });
          }
          showToast("尚未读取到完整设备型号或固件版本，请稍后再试", "error");
          return;
        }
        const deviceCode = xiaomiDeviceCode;
        const { firmwareVersion } = xiaomiDeviceInfo;
        if (!skipCanopusConfirm) {
          setNativeInstallAsk({
            name: pack ? product.name : moduleName(product.name, resourcePackage(matchedVariant)), pack, module: !pack,
            notice: pack ? packNotice(mergedExt.resourceProfile?.themeId || resourcePackage(matchedVariant)) : "需先激活 Canopus。模块会改变系统行为，不兼容的版本可能导致设备反复重启。",
            deviceLabel: deviceCodeLabel(deviceCode),
            firmwareVersion,
            onConfirm: () => {
              setNativeInstallAsk(null);
              runPaidInstall(product, matchedVariant, true, companionTakeover, true);
            },
          });
          return;
        }
        const request: Parameters<typeof enqueueCanopusModuleInstall>[0] = {
          packageKind: pack ? "resource_pack" : "canopus_module",
          themeId: pack ? mergedExt.resourceProfile?.themeId || resourcePackage(matchedVariant) || undefined : undefined,
          source: "paid",
          deviceAddr: addr,
          resourceId: product.product_id,
          variantId: matchedVariant.variant_id,
          name: pack ? product.name : moduleName(product.name, resourcePackage(matchedVariant)),
          deviceCode,
          firmwareVersion,
          exactFirmwares: resolveCanopusExactFirmwares(matchedVariant, mergedExt),
          pluginId: null,
        };
        if (companionTakeover) {
          if (installBusyRef.current) return;
          installBusyRef.current = true;
          updateTwoStageProgress({ resourceName: request.name });
          let problem: RuntimeProblem | undefined;
          void checkRuntime(addr, pack, undefined, extractRuntimeMinRequirement(mergedExt, request.packageKind)).then(() => completeQueuedCanopusCompanionInstall(
            async () => {
              if (!validRuntimeScope(runtimeScope)) throw new Error("设备或作品已变更，请重新选择");
              return enqueueCanopusModuleInstall(request, !pack && skipCanopusConfirm);
            },
            () => {
              recordResource(selectedDevice.id, { ...matchedVariant, ext: mergedExt }, product.product_id, product.name, null, "supplement");
              return dispatchPaidCompanion(product, matchedVariant, companionTakeover, addr, deviceCode);
            }, { deviceAddr: addr },
          )).then(result => {
            if (result.message === rebootNotice) {
              recordResource(selectedDevice.id, { ...matchedVariant, ext: mergedExt }, product.product_id, request.name, null, "supplement");
              refreshCanopusInstalls.current();
            } else if (!result.ok && purchaseIssue(result.message, paidAfdianBound)) {
              showPaidAccessIssue(product, customInstallError(result.message, result.message, "install_paid"));
            }
          }).catch(err => {
            if (!(err instanceof RuntimeProblem)) {
              updateTwoStageProgress({ phase: "failed", error: humanize(err, "install") });
              return;
            }
            problem = err;
            clearTwoStageProgress();
          }).finally(() => {
            installBusyRef.current = false;
            if (problem) prepareRuntime({
              scope: runtimeScope, name: request.name, reason: problem.reason, minReq: problem.minReq,
              resume: () => {
                const current = paidProductsRef.current.find(p => p.product_id === product.product_id);
                const target = current && paidFirmwareMatch(current)?.variant;
                if (!current || !target || target.variant_id !== request.variantId) return showToast(missingPurchase, "info");
                runPaidInstall(current, target, false, undefined, true);
              },
            });
          });
        } else {
          void queueDeviceResource(request, { ...matchedVariant, resourceKind: pack ? "resource_pack" : "canopus_module", ext: mergedExt }, mergedExt?.requiredPlugin);
        }
        return;
      }
      if (!installBusyRef.current) {
        startPaidInstall(product, matchedVariant, null, false, companionTakeover);
      }
      return;
    }
    if (matchPaidVariant(product).variant?.variant_id !== variant.variant_id) {
      if (companionTakeover) {
        updateTwoStageProgress({ phase: "failed", error: "该作品不适配当前设备" });
      }
      showToast("该作品不适配当前设备", "error");
      return;
    }
    if (installBusyRef.current) return;
    if (isPaidQuickApp(product, variant)) {
      startPaidInstall(product, variant, null, false, companionTakeover);
      return;
    }
    installBusyRef.current = true;
    setInstallPreparing(product.product_id);
    void (async () => {
      let batch: PaidBatch | undefined;
      try {
        const selection = await readPaidSelection(product, variant, addr);
        batch = selection.batch;
        const photo = photoInstallTargetRef.current;
        if (photo?.resource === variant) {
          const picker = selection.picker;
          const files = photoFiles(picker.files, variant, id =>
            !!(luaIds.current[id] || nativeIds.current[id] || videoDialProjects[id]));
          if (!files.length) throw Error("当前设备暂无可编辑的相册款式");
          photo.files = files;
          const preferred = files.find(file => file.watchface_id && file.watchface_id === photo.preferred);
          const allowed = new Set(files.map(file => file.file_id));
          picker.status = picker.status.filter((_, i) => allowed.has(picker.files[i].file_id));
          picker.files = files;
          picker.picked = files.map(file => preferred ? file === preferred : selection.selected.includes(file.file_id));
          selection.selected = files.filter((_, i) => picker.picked[i]).map(file => file.file_id);
          selection.autoInstall = files.length === 1 && selection.selected.length === 1;
        }
        if (selection.autoInstall) {
          startPaidInstall(product, variant, selection.selected, false, companionTakeover, batch);
          return;
        }
        setInstallPicker({ ...selection.picker, companionTakeover });
      } catch (err) {
        installBusyRef.current = false;
        discardPaidBatch(batch);
        const issue = guideUpgrade(err) || paidBatchIssue(err);
        if (issue) void refreshPaidProductsBg();
        const error = issue ? customInstallError(err, issue, "install_paid") : humanize(err, "install_paid");
        if (companionTakeover) updateTwoStageProgress({ phase: "failed", error });
        if (!showPaidAccessIssue(product, err)) showToast(error, "error");
      } finally {
        setInstallPreparing(null);
      }
    })();
  };

  /** 勾选浮层：点一行切换勾选；「全选」在更新模式下只全选可更新的包（没变的不动） */
  const toggleInstallPick = (idx: number) =>
    setInstallPicker(p => (p ? { ...p, picked: p.picked.map((on, i) => (i === idx ? !on : on)) } : p));
  const toggleInstallPickAll = () =>
    setInstallPicker(p => {
      if (!p) return p;
      const selectable = p.files.map((_, i) => !p.updateMode || p.status[i] !== "latest");
      const allOn = p.files.every((_, i) => !selectable[i] || p.picked[i]);
      return { ...p, picked: p.picked.map((on, i) => (selectable[i] ? !allOn : on)) };
    });
  const cancelInstallPicker = () => {
    photoInstallTargetRef.current = null;
    installPicker?.onBundlePick?.(null);
    discardPaidBatch(installPicker?.batch);
    if (installPicker?.companionTakeover) {
      clearTwoStageProgress();
    }
    setInstallPicker(null);
    installBusyRef.current = false;
  };
  const confirmInstallPicker = () => {
    const p = installPicker;
    if (!p) return;
    const ids = p.files.filter((_, i) => p.picked[i]).map(f => f.file_id);
    if (ids.length === 0) return; // 按钮置灰兜底：一个都不选不给装
    setInstallPicker(null);
    if (p.onBundlePick) { p.onBundlePick(ids); return; }
    startPaidInstall(p.product, p.variant, ids, false, p.companionTakeover, p.batch);
  };

  /** 安装：下载 → 解密（内存）→ 传输 → 自动设为当前表盘（fileIds=null = 整组装；重试沿用上次勾的包体） */
  const startPaidInstall = (
    product: PaidProduct,
    variant: PaidVariant,
    fileIds: string[] | null,
    skipNativeConfirm = false,
    companionTakeover?: ResourcePluginInstallConfig,
    batch?: PaidBatch,
  ) => {
    const inv = invoke;
    if (!inv) return;
    const addr = connected.current.addr;
    if (batch && (addr !== batch.addr || !connectedStateRef.current)) {
      discardPaidBatch(batch);
      paidTarget.current = null;
      installBusyRef.current = false;
      if (companionTakeover) clearTwoStageProgress();
      setInstallSheetPhase("idle");
      showToast(paidTargetChanged, "error");
      return;
    }
    if (!isDeviceConnected || !addr) {
      installBusyRef.current = false;
      discardPaidBatch(batch);
      if (companionTakeover) {
        updateTwoStageProgress({ phase: "failed", error: "请先连接设备" });
      }
      showToast("请先连接设备", "error");
      return;
    }
    const firmwareMatch = paidFirmwareMatch(product);
    if (paidVariantPaused(paidProductsRef.current, product.product_id, variant)) {
      installBusyRef.current = false;
      discardPaidBatch(batch);
      paidTarget.current = null;
      setInstallSheetPhase("idle");
      if (companionTakeover) updateTwoStageProgress({ phase: "failed", error: paidMaintenanceNotice });
      showToast(paidMaintenanceNotice, "info");
      return;
    }
    if (firmwareMatch && firmwareMatch.variant?.variant_id !== variant.variant_id) {
      installBusyRef.current = false;
      if (companionTakeover) {
        updateTwoStageProgress({
          phase: "failed",
          error: firmwareMatch.reason ?? "设备已切换，请重新选择安装包",
        });
      }
      showToast(firmwareMatch.reason ?? "设备已切换，请重新选择安装包", "error");
      return;
    }
    const isApp = isPaidQuickApp(product, variant);
    const xiaomiQuickApp = isApp && deviceVendor() === "xiaomi";
    const code = resourceDeviceCode(variant) ?? resourceDeviceCode(product);
    if (!firmwareMatch && (isApp || code) &&
        matchPaidVariant(product).variant?.variant_id !== variant.variant_id) {
      installBusyRef.current = false;
      discardPaidBatch(batch);
      if (companionTakeover) {
        updateTwoStageProgress({ phase: "failed", error: "设备已切换，请重新选择安装包" });
      }
      showToast("设备已切换，请重新选择安装包", "error");
      return;
    }
    if (firmwareMatch && (!xiaomiDeviceInfo || !xiaomiDeviceCode)) {
      installBusyRef.current = false;
      if (companionTakeover) {
        updateTwoStageProgress({
          phase: "failed",
          error: "尚未读取到完整设备型号或固件版本，请稍后再试",
        });
      }
      showToast("尚未读取到完整设备型号或固件版本，请稍后再试", "error");
      return;
    }
    const firmwareTarget = firmwareMatch && xiaomiDeviceInfo && xiaomiDeviceCode ? {
      model: xiaomiDeviceInfo.model,
      productDevice: xiaomiDeviceInfo.productDevice,
      firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
      deviceCode: xiaomiDeviceCode,
    } : null;
    if (firmwareTarget && !skipNativeConfirm && xiaomiDeviceInfo) {
      installBusyRef.current = false;
      setNativeInstallAsk({
        name: product.name,
        deviceLabel: deviceCodeLabel(xiaomiDeviceCode),
        firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
        onConfirm: () => {
          setNativeInstallAsk(null);
          startPaidInstall(product, variant, fileIds, true, companionTakeover);
        },
      });
      return;
    }
    installBusyRef.current = true;
    paidTarget.current = { product, variant, fileIds, companionTakeover, batch };
    customInstallTaskRef.current = null;
    setInstallSource("paid");
    installKindRef.current = isApp ? "quickapp" : "watchface";
    setDialName(product.name);
    setInstallError(null);
    // 一次装多个包才给中断出口（单包没得中断）；重试时状态一起复位
    setInstallStoppable(!!fileIds && fileIds.length > 1);
    setInstallStopRequested(false);
    setInstallPartial(null);
    setInstallProgress(2);
    resetInstallEta();
    setProgressPhase("正在验证授权…");
    // 不跳全屏安装页：原地升起底部浮层（确认页先退回去）
    void (async () => {
      try {
        const required = variant.ext?.requiredPlugin === undefined ? product.ext?.requiredPlugin : variant.ext.requiredPlugin;
        const link = required ? await requiredFlow.prepare(required, product.name, addr) : null;
        if (required && !link) {
          discardPaidBatch(batch);
          paidTarget.current = null;
          return;
        }
        openInstallSheet();
        deviceBusy.current = true;
        installBeat.current = Date.now();
        setInstalledGenPlan(null);
        const { r, installedId } = await transferPaidResource(product, variant, addr, fileIds, batch, firmwareTarget,
          link, companionTakeover, variant.ext?.[installedBundleIds]);
        paidTarget.current = null;
        const editor = link && !r?.cancelled && (r?.installed ?? 0) > 0 ? link : null;
        const asset = variant.ext?.paidSupplement ?? product.ext?.paidSupplement;
        const confirmed = !r?.cancelled && (r?.installed ?? 0) >= Math.max(1, fileIds?.length ?? 0, r?.total ?? 0);
        const afterRoot = variant.ext?.[afterBundleRoot];
        if ((afterRoot || variant.ext?.[installedBundleIds]) && !r?.cancelled && !confirmed) {
          discardPaidBatch(batch);
          throw new Error(unknownInstall);
        }
        if (afterRoot && confirmed && !companionTakeover && !asset) {
          setInstallStoppable(false);
          await afterRoot();
        }
        // 用户选了「装完当前就停」：成功浮层要如实说装了几个（不能假装全装完）
        setInstallPartial(
          r?.cancelled ? { installed: r.installed ?? 0, total: r.total ?? fileIds?.length ?? 0 } : null
        );
        setInstallProgress(100);
        const finishPaidSupplement = async () => {
          if (!asset) return false;
          closeInstallSheet();
          if (!confirmed) { showToast("请先核对本体安装结果", "info"); return true; }
          const row = paidSupplementRecord(selectedDevice.id, product.product_id, variant.variant_id, asset);
          if (!row) { showToast("本体已装，无法读取补传记录", "error"); return true; }
          if (await paidSupplement.transfer(row)) await afterRoot?.();
          return true;
        };
        const dispatchPaidCompanionStage2 = async () => {
          if (!companionTakeover) return;
          if (r?.cancelled || (afterRoot && !confirmed)) {
            updateTwoStageProgress({
              phase: "failed",
              error: "主程序安装已停止，配套素材未传送",
            });
            return;
          }
          updateTwoStageProgress({ phase: "stage1_succeeded" });
          try {
            await dispatchPaidCompanion(product, variant, companionTakeover, addr, xiaomiDeviceCode ?? code);
          } catch (error) {
            updateTwoStageProgress({ phase: "failed", error: pluginErrorText(error, "主程序已安装，请稍后补装配套素材") });
          }
        };

        if (isApp) {
          setProgressPhase("快应用安装完成");
          if (confirmed && isActiveConnection(addr)) {
            markPaidResourceUpdated(product.product_id, variant.variant_id);
            confirmQuickApp(addr, resourcePackage(variant) ?? resourcePackage(product), product.name,
              resourceVersionCode(variant) ?? resourceVersionCode(product) ?? parseVersionCode(variant.latest_version),
              variant.latest_version);
          }
          void refreshQuickApps(addr, true);
          void refreshPaidProductsBg();
          void refreshPaidInstalls();
          if (asset && await finishPaidSupplement()) return;
          if (editor) { finishRequired(addr, product.name, editor); return; }
          setInstallSheetPhase("done");
          await dispatchPaidCompanionStage2();
          return;
        }
        await refreshDials(addr, true);
        // 装完后：只有把「需要更新/新增」的包都装了才清掉可更新标记；
        // 用户手动取消或中途停止时保留角标，后台再按逐包指纹核对一次
        const doneIds = r?.doneIds ?? fileIds ?? [];
        const stillPending = (variant.update_file_ids ?? []).filter(id => !doneIds.includes(id));
        setPaidProducts(prev => prev.map(pp => pp.product_id !== product.product_id ? pp : {
          ...pp,
          variants: pp.variants.map(vv => vv.variant_id !== variant.variant_id ? vv : {
            ...vv,
            installed: true,
            installed_version: variant.latest_version ?? vv.installed_version ?? null,
            has_update: stillPending.length > 0
          })
        }));
        if (firmwareTarget) {
          const markPaidNative = (f: MarketFace) =>
            f.paidProductId === product.product_id || f.id === `paid-app:${product.product_id}`
              ? { ...f, installed: true, has_update: false }
              : f;
          setMarketApps(prev => prev.map(markPaidNative));
          setMarketDetail(prev => (prev ? markPaidNative(prev) : prev));
          setInstalledNativeGuide(nativeGuide(product.name, resourceProfile(variant) ?? resourceProfile(product)));
        }
        void refreshPaidProductsBg();
        void refreshPaidInstalls();
        // 从照片表盘页发起的安装：即使没有服务端相框方案，也直接给「去做壁纸」
        const photoTarget = photoInstallTargetRef.current?.resource === variant ? photoInstallTargetRef.current : null;
        if (isActiveDevice(addr)) {
          const id = photoTarget && !firmwareTarget && installedPhotoId(photoTarget.files ?? [],
            r?.doneIds ?? (confirmed ? doneIds : []), photoTarget.preferred, installedId, r?.installedIds);
          setInstalledGenPlan(id ? { id, addr, photo: true } : null);
        }
        if (photoTarget) photoInstallTargetRef.current = null;
        // 同步本次安装的表盘 ID 到功能映射缓存，并在完成浮层提供直达入口
        if (!firmwareTarget && installedId && (product.supports_depth || product.video_template_id)) {
          const entry: DialFeatureEntry = {
            ...(product.supports_depth ? { supportsDepth: true } : {}),
            ...(product.video_template_id ? { videoTemplateId: String(product.video_template_id) } : {}),
          };
          setDialFeatureMap((prev) => {
            const next = { ...prev, [installedId]: entry };
            try {
              localStorage.setItem(DIAL_FEATURE_MAP_KEY, JSON.stringify(next));
            } catch {
              /* 忽略 */
            }
            return next;
          });
        }
        if (!photoTarget && !firmwareTarget && deviceVendor() !== "vivo") {
          if (product.video_template_id) {
            setInstalledFeatureAction({ kind: "video", templateId: String(product.video_template_id) });
          } else if (product.supports_depth) {
            setInstalledFeatureAction({ kind: "depth" });
          }
        }
        setInstallProgress(100);
        setProgressPhase(firmwareTarget ? "安装完成，请在手环上激活" : "表盘已安装");
        if (asset && await finishPaidSupplement()) return;
        if (editor) { finishRequired(addr, product.name, editor); return; }
        setInstallSheetPhase("done");
        await dispatchPaidCompanionStage2();
        // 照片表盘的快捷入口：这个表盘要是有壁纸方案，成功浮层多一个「去做壁纸」
        if (!photoTarget && !firmwareTarget && installedId) void checkInstalledGenerator(addr, installedId);
      } catch (err) {
        // 保留本次请求的选款，失败后原地重试仍能回到正确的编辑器。
        const issue = guideUpgrade(err) || paidBatchIssue(err);
        // vivo 同号表盘先卸再装，传输中止时旧包可能已经不在手表上。
        const refreshVivo = !isApp && deviceVendor() === "vivo" && connected.current.addr === addr;
        if (refreshVivo) {
          void refreshPaidInstalls();
          void refreshPaidProductsBg(() => connected.current.addr === addr);
        }
        if (issue || String(err).includes("CANCELLED_BY_USER")) {
          discardPaidBatch(batch);
          paidTarget.current = null;
          if (issue && !refreshVivo) void refreshPaidProductsBg();
        }
        const error = issue ? customInstallError(err, issue, "install_paid") : humanize(err, "install_paid", xiaomiQuickApp);
        if (companionTakeover) updateTwoStageProgress({ phase: "failed", error });
        setInstallError(error);
        setInstallSheetPhase("error");
      } finally {
        deviceBusy.current = false;
        installBusyRef.current = false;
        setInstallStoppable(false);
      }
    })();
  };

  /**
   * 「装完当前就停」：只打标记，Rust 在**包与包之间**检查 ——
   * 正在下载/传输的那个包会完整装完，未开始的一个都不装。
   */
  const requestStopPaidInstall = () => {
    if (!invoke || installStopRequested) return;
    setInstallStopRequested(true);
    // 按钮与说明文字会立刻改成「已收到」，不再弹 toast（会和底部按钮叠在一起）
    void invoke("paid_install_stop_after_current").catch(() => {
      setInstallStopRequested(false);
      showToast("没能发送停止指令，请稍后再试", "error");
    });
  };

  /**
   * 本地 .bin / .mwz / .rpk 安装：进度与结果统一交给全局底部 <InstallSheet />，
   * 不再跳转全屏安装页。失败留在浮层里给行内错误 + 「重试」（用同一份字节重试）。
   */
  const runLocalInstall = (payload: {
    addr: string;
    appPackage?: string | null;
    b64?: string;
    projectId?: string;
    ext: string;
    name: string;
    /** 文件类型（watchface / quickapp / unknown）：决定进度文案，也区分 vivo 表盘与小米快应用 */
    kind?: string;
    /** 用户在确认页选的「复写表盘 ID」（不传 = 保持文件原 ID） */
    rewriteId?: string;
    isNativeApp?: boolean;
  }) => {
    const inv = invoke;
    if (!inv) return;
    if (installBusyRef.current) return;
    installBusyRef.current = true;
    localInstall.current = {
      addr: payload.addr,
      appPackage: payload.appPackage,
      b64: payload.b64,
      projectId: payload.projectId,
      ext: payload.ext,
      kind: payload.kind,
      rewriteId: payload.rewriteId,
      isNativeApp: payload.isNativeApp,
    };
    customInstallTaskRef.current = null;
    setInstallSource("local");
    // 注意：vivo 表盘也是 .rpk，不能只看扩展名（会被当成快应用）
    const isQuickApp = payload.kind ? payload.kind === "quickapp" : payload.ext === "rpk";
    const xiaomiQuickApp = isQuickApp && deviceVendor() === "xiaomi";
    installKindRef.current = isQuickApp ? "quickapp" : "watchface";
    setDialName(payload.name);
    setInstallError(null);
    // 本地安装是单文件，没有中断出口；上一次付费安装的「部分完成」提示不能带到成功浮层
    setInstallStoppable(false);
    setInstallStopRequested(false);
    setInstallPartial(null);
    setInstallProgress(6);
    resetInstallEta();
    setProgressPhase(isQuickApp ? "正在校验快应用文件..." : "正在校验表盘文件...");
    // 不跳全屏安装页：原地升起底部浮层（确认页先退回去）
    openInstallSheet();
    deviceBusy.current = true; // 传输期间不探连接状态（忙 ≠ 掉线）
    installBeat.current = Date.now();
    setInstalledGenPlan(null);
    // 顺手记下这个文件的表盘 id（防呆那步已经解析过，不额外解析一遍）
    let seenWfId = "";
    void (async () => {
      try {
        // 型号防呆：文件画布 ≠ 本机屏幕 → 直接阻断
        // （例：小米手环10 Pro（336×480）不能装手环10（212×520）或红米手表5（432×514）的表盘）
        // 只识别 .bin；.mwz/.rpk 是容器格式，这里不解析（交给安装流程）。
        if (payload.ext === "bin" && payload.b64) {
          try {
            const info = (await inv("bin_inspect_info", { dataB64: payload.b64 })) as {
              canvas?: [number, number] | null;
              watchfaceId?: string | null;
            } | null;
            // 复写了 ID 时，装上去的是新 ID（成功浮层「去做壁纸」要按它查方案）
            seenWfId = payload.rewriteId || info?.watchfaceId || "";
            let dev: [number, number] | null = paidScreen;
            if (!dev) {
              const s = (await inv("paid_device_screen", {
                model: roundScreenModel || connected.current.model || ""
              })) as { screen?: [number, number] | null } | null;
              dev = s?.screen ?? null;
            }
            const c = info?.canvas ?? null;
            if (c && dev && (c[0] !== dev[0] || c[1] !== dev[1]) && !equivalentS3S4Canvas(xiaomiDeviceCode, dev, c)) {
              // 屏幕上一句话，尺寸细节只进 console（铁律：报错只给操作指引）
              console.error(
                `[model] 画布 ${c[0]}×${c[1]} ≠ 设备「${connected.current.name || "手环"}」${dev[0]}×${dev[1]}`
              );
              diagReport("pick_file", "canvas_mismatch", "canvas=" + c.join("x") + " screen=" + dev.join("x"));
              setInstallError("该表盘不适配你的设备，请选择正确型号的表盘后再试。");
              setInstallSheetPhase("error");
              deviceBusy.current = false;
              return;
            }
          } catch {
            /* 画布认不出来就不拦，交给安装流程报错 */
          }
        }
        const rawRes = (await withStallGuard(
          payload.projectId && !payload.b64
            ? inv("video_project_install", {
                addr: payload.addr,
                projectId: payload.projectId
              })
            : inv("device_install_payload", {
                addr: payload.addr,
                dataB64: payload.b64 ?? "",
                ext: payload.ext,
                rewriteWatchfaceId: payload.rewriteId ?? null
              })
        )) as string | { message?: string; watchfaceId?: string | null } | null;
        const resObj = typeof rawRes === "object" && rawRes !== null ? rawRes : null;
        const msg = typeof rawRes === "string" ? rawRes : resObj?.message ?? null;
        const finalWfId = resObj?.watchfaceId || seenWfId || "";
        const replacedId = isQuickApp ? payload.appPackage : finalWfId;
        if (replacedId) {
          forgetInstalledResource(payload.addr, isQuickApp ? "appPackage" : "watchfaceId", replacedId);
          writeLink(linkKey(payload.addr, isQuickApp ? "app" : "dial", replacedId), null);
        }
        setInstallProgress(100);
        // 装完刷新表盘列表（首页/管理页跟着更新；新装的表盘也会有留档 → 可编辑）
        if (isQuickApp) void refreshQuickApps(payload.addr, true);
        else await refreshDials(payload.addr, true);
        if (isActiveDevice(payload.addr)) {
          void refreshPaidInstalls();
          if (paidBound) void refreshPaidProductsBg();
          if (isQuickApp || payload.isNativeApp) {
            pagedAppsKey.current = null;
            void loadMarketApps(true);
          } else {
            pagedFacesKey.current = null;
            void loadMarket(true);
          }
        }
        if (payload.isNativeApp) {
          setInstalledNativeGuide(nativeGuide(payload.name));
          setProgressPhase("安装完成，请在手环上激活");
        } else {
          setProgressPhase(isQuickApp ? "快应用已安装" : "表盘已安装");
        }
        setInstallSheetPhase("done");
        // 装完的快捷入口：这个表盘要是有壁纸方案，成功浮层就给「去做壁纸」
        // （只多一次请求；没有方案/取不到就什么都不显示，绝不打扰）
        if (!payload.isNativeApp && finalWfId) void checkInstalledGenerator(payload.addr, finalWfId);
        if (msg && !payload.isNativeApp) showToast(msg);
      } catch (err) {
        setInstallError(humanize(err, payload.projectId && !payload.b64 ? "install_video" : "install_local", xiaomiQuickApp));
        setInstallSheetPhase("error");
      } finally {
        deviceBusy.current = false;
        installBusyRef.current = false;
      }
    })();
  };

  /**
   * 首页「本地资源安装」：选 .bin / .mwz / .rpk → device_install_payload（字节直传，安卓通用）。
   * 真机走上面的安装浮层；浏览器演示没有真实链路，保持原来的提示文案。
   */
  const localPackReading = useRef(false);
  const localFileError = (err: unknown, reason?: string, code = "file_validate") => {
    if (installBusyRef.current) return;
    localInstall.current = null;
    setInstallSource("local");
    installKindRef.current = "device";
    setDialName("本地文件");
    setInstalledNativeGuide(null);
    setInstallError(customInstallError(err ?? reason, reason || installIssue(err)?.reason || "无法读取安装文件，请重新选择文件", "pick_file", code));
    setInstallSheetPhase("error");
  };
  const openLocalPack = useRef<(source: { dataB64?: string; path?: string }, module?: boolean) => Promise<void>>(async () => {});
  openLocalPack.current = async (source, module = false) => {
    const addr = connected.current.addr;
    const deviceCode = xiaomiDeviceCode;
    const firmwareVersion = xiaomiDeviceInfo?.firmwareVersion;
    if (!invoke || !addr || !isActiveConnection(addr) || deviceVendor() !== "xiaomi" || !deviceCode || !firmwareVersion) {
      showToast("请先连接小米设备并读取完整型号和固件", "info");
      return;
    }
    if (installBusyRef.current || localPackReading.current || nativeInstallAsk || runtimeSetup || installSheetPhase !== "idle") {
      showToast("请先完成当前安装操作", "info");
      return;
    }
    localPackReading.current = true;
    try {
      const item = await invoke(module ? "inspect_canopus_module" : "inspect_resource_pack", source) as {
        themeId?: string; moduleId?: string; name: string; version?: string | number; versionCode?: number | null; targets?: string[]; archiveSha256: string;
      };
      const id = module ? item?.moduleId : item?.themeId;
      if (!isActiveConnection(addr)) throw new Error("设备已切换，请重新选择文件");
      if (!id || !item.name || !/^[0-9a-f]{64}$/i.test(item.archiveSha256)) {
        throw new Error("无法确认作品或目标设备，请重新选择文件");
      }
      const packageKind = module ? "canopus_module" : "resource_pack";
      const resourceId = "local:" + id;
      const deviceLabel = connected.current.name || deviceCodeLabel(deviceCode);
      const snapshot = readDeviceSnapshot(selectedDevice.id);
      const check = checkLocalTargets(module, item.targets ?? [], {
        deviceCode, deviceLabel, firmwareVersion, targetId: snapshot?.runtime?.targetId,
      });
      if (check.error) return localFileError(null, check.error);
      const name = module ? moduleName(item.name, id) : item.name;
      const updating = !module && snapshot?.packs?.some(p => p.themeId === id);
      setNativeInstallAsk({
        name, deviceLabel, firmwareVersion, pack: !module, module,
        notice: [check.notice, module ? "模块可能导致设备异常或反复重启。" : updating ? packNotice(id) : ""].filter(Boolean).join(" "),
        onConfirm: () => {
          setNativeInstallAsk(null);
          if (!isActiveConnection(addr)) { showToast("设备已切换，请重新选择文件", "error"); return; }
          void queueDeviceResource({
            ...source, source: "local", resourceId, packageKind, archiveSha256: item.archiveSha256,
            name, themeId: item.themeId, deviceAddr: addr, deviceCode, firmwareVersion,
            exactFirmwares: [firmwareVersion],
          }, { resource_kind: packageKind, appPackage: id, appVersion: (item.version ?? item.versionCode)?.toString() });
        },
      });
    } catch (err) {
      localFileError(err);
    } finally { localPackReading.current = false; }
  };

  const handleLocalInstall = () => {
    const inv = invoke;
    if (!inv) {
      showToast("浏览器预览里没有文件选择器", "error");
      return;
    }
    const addr = connected.current.addr;
    // 未连接（用心跳维持的真实状态判断，不认残留的旧地址）→ 直接浮窗提示，不进安装流程
    if (!isDeviceConnected || !addr) {
      showToast("请先连接设备", "error");
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".bin,.mwz,.rpk,.crpack,.canopus,application/octet-stream";
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("cancel", () => input.remove());
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      void (async () => {
        let stage = "file_read";
        try {
          if (!file.size) return localFileError("空文件", undefined, "file_empty");
          const ext = (file.name.split(".").pop() || "").toLowerCase();
          if ((ext === "crpack" || ext === "canopus") && file.size > 35 * 1024 * 1024) {
            localFileError("超过 35 MB", undefined, "file_too_large");
            return;
          }
          if (file.size > 64 * 1024 * 1024) {
            diagReport("pick_file", "file_too_large", "payload > 64 MiB");
            showToast("本地安装文件不能超过 64 MB", "error");
            return;
          }
          const u8 = new Uint8Array(await file.arrayBuffer());
          stage = "file_validate";
          if (!isActiveConnection(addr)) throw new Error("设备已切换，请重新选择文件");
          if (ext === "crpack" || ext === "canopus") return openLocalPack.current({ dataB64: bytesToB64(u8) }, ext === "canopus");
          const b64 = bytesToB64(u8);
          // 先看文件本身（类型 / 表盘 ID / 大小）→ 进确认页；确认后才真正开始安装
          const probe = (await inv("local_payload_probe", {
            dataB64: b64,
            ext
          })) as LocalPayloadProbe | null;
          if (String(probe?.kind) === "canopus_module") return openLocalPack.current({ dataB64: b64 }, true);
          if (String(probe?.kind) === "resource_pack") return openLocalPack.current({ dataB64: b64 });
          const isNativeApp = !!probe?.isNativeApp;
          setPendingLocal({
            addr,
            b64,
            ext,
            name: localTitle(probe, file.name),
            size: probe?.size ?? u8.length,
            kind: probe?.kind ?? "unknown",
            originalId: probe?.watchfaceId ? String(probe.watchfaceId) : null,
            appPackage: probe?.appPackage ?? null,
            appVersion: probe?.appVersion ?? null,
            isNativeApp,
          });
          setRewriteIdOn(false);
          setDeviceIdList(null);
          setDeviceIdFailed(false);
          if (currentStep !== "install_confirm") pushRoute("install-confirm");
          if (probe?.kind === "watchface" && !isNativeApp && deviceVendor() !== "vivo") void checkLocalDials(addr);
        } catch (err) {
          localFileError(err, undefined, stage);
        }
      })();
    });
    input.click();
  };

  const checkLocalDials = async (addr: string) => {
    const seq = ++localCheck.current;
    setDeviceIdFailed(false);
    setDeviceIdList(null);
    setRewriteIdOn(false);
    try {
      if (!invoke || !isActiveConnection(addr)) throw new Error();
      const raw = await invoke("watchface_get_list", { addr });
      if (seq !== localCheck.current) return;
      if (!isActiveConnection(addr) || !(Array.isArray(raw) || Array.isArray((raw as { list?: unknown })?.list))) throw new Error();
      const ids = normalizeWfList(raw).map(x => x.id);
      if (ids.some(id => typeof id !== "string" || !id)) throw new Error();
      setDeviceIdList(ids);
    } catch (err) {
      if (seq === localCheck.current) {
        diagReport("pick_file", "device_list", err);
        setDeviceIdFailed(true);
      }
    }
  };

  /** 确认页「开始安装」：校验复写 ID → 进安装流程 */
  const confirmLocalInstall = () => {
    const p = pendingLocal;
    if (!p || installBusyRef.current) return;
    if (!isActiveConnection(p.addr)) { showToast("设备连接已变化，请重新选择文件", "error"); return; }
    const state = localCheckState(p, deviceVendor() === "vivo", deviceIdList, deviceIdFailed);
    if (state !== "ready" && state !== "conflict") return;
    if (p.isNativeApp && !xiaomiDeviceInfo?.firmwareVersion) return;
    let rewrite: string | undefined;
    if (rewriteIdOn && state === "conflict" && deviceIdList) {
      rewrite = freeDialId(deviceIdList, randomWatchfaceId);
      if (!rewrite) { showToast("未能保留两份，请重新检查", "error"); return; }
    }
    setPendingLocal(null);
    runLocalInstall({
      addr: p.addr,
      appPackage: p.appPackage,
      b64: p.b64,
      ext: p.ext,
      name: p.name,
      kind: p.kind,
      rewriteId: rewrite,
      isNativeApp: p.isNativeApp,
    });
  };

  // 离开确认页（取消 / 已开始安装）就把待装字节释放掉（可能是几十 MB）
  useEffect(() => {
    if (currentStep !== "install_confirm") { localCheck.current++; setPendingLocal(null); }
  }, [currentStep]);

  // ---------------------- 壁纸生成器：取方案 / 画布预览 / 生成进列表 ----------------------

  /**
   * 取这个表盘的壁纸方案。**照片表盘一律走生成器**：
   * - 服务端有方案 → 用它（模板/相框都由方案决定）；
   * - 服务端说没有（`code: "none"`）→ 本地长一份通用方案（一张照片、不套模板）；
   * - 取不到（断网首次 / 画布对不上）→ 记错误，入口处如实提示，不拿错方案硬套。
   */
  const loadGenPlan = async (
    watchfaceId: string,
    canvasW: number,
    canvasH: number,
    screen: { width: number; height: number; radius?: number } | null | undefined,
    stale: () => boolean,
    switchingAlbum = false
  ) => {
    const inv = invoke;
    if (!inv) return;
    const apply = (p: GenPlan) => {
      const cfg = p.config!;
      // 零 UI 的三种尺寸共用一份分层方案。底图与框内图独立，色框不替用户选择底图。
      if (["170434881673","123520567000","124560007850"].includes(watchfaceId)) {
        const bg = cfg.photos.find(ph => ph.id === "bg" && ph.base === "canvas");
        if (bg) {
          cfg.frameBehindPhoto = true;
          for (const ph of cfg.photos) {
            if (ph.base !== "frame") continue;
            ph.controls.blur.default = 0;
            ph.controls.darken.default = 0;
          }
          bg.controls.blur.default = 8;
          bg.controls.darken.default = 0.15;
          for (const color of cfg.frame?.colors ?? []) if (color.locks) delete color.locks.bg;
        }
      }
      setGenPlan(p);
      // 界面初始值 = 方案里的默认值（几张照片各一份）
      setGenParams(cfg.photos.map(ph => defaultGenParams(ph)));
      setGenSolidModes(cfg.photos.map(() => false));
      const frameIdx = cfg.photos.findIndex(ph => ph.base === "frame");
      const initial = Math.max(0, frameIdx);
      // 同款跨包切换时优先保留框内主照片，避免把它换成底图。
      const previous = switchingAlbum ? genPlan?.config?.photos : undefined;
      const main = previous?.findIndex(ph => ph.base === "frame") ?? -1;
      setGenLayers(cfg.photos.map((ph,i) => {
        const old = i === initial ? Math.max(0,main) : previous?.findIndex(item => item.id === ph.id);
        return previous && old != null && old >= 0 && (i === initial || old !== Math.max(0,main))
          ? genLayers[old] ?? {prev:"",full:""} : { prev:"", full:"" };
      }));
      setGenColor(cfg.frame?.colors?.[0]?.i ?? null);
      setGenActive(initial);
      genImgs.current = new Map();
      genFrame.current = { key: "", img: null };
      genLastFill.current = {};
      // 重进这一页不能继承上一次没走完的手势（否则重画一直套着旧位移）
      genLiveDrag.current = null;
      genDrag.current.active = false;
    };
    try {
      const p = watchfaceId
        ? ((await inv("watchface_generator_plan", {
            watchfaceId,
            canvasW,
            canvasH
          })) as GenPlan | null)
        : null;
      if (stale()) return;
      if (p?.missing?.length || p?.code === "assets") {
        setGenPlan(null);
        diagReport("wallpaper", "asset_download", p.reason || "missing assets");
        setGenPlanError("相框素材下载失败，请检查网络和手机存储后重新打开编辑页");
        return;
      }
      if (p?.enabled && p.config) {
        setGenPlanError(null);
        apply(p);
        return;
      }
      if (!p || p.code === "none") {
        // 这个表盘没有配方案：通用方案（照片 + 六个基础功能，不套模板）
        setGenPlanError(null);
        apply(genericGenPlan(screen, watchfaceId || undefined));
        return;
      }
      diagReport("wallpaper", "plan_invalid", p.reason || p.code || "invalid plan");
      console.warn("[gen] 方案不可用:", p.code, p.reason);
      setGenPlan(null);
      setGenPlanError(guideUpgrade(p.reason) || (p.code === "mismatch" ? "壁纸尺寸与当前表盘不匹配，请联系作者" :
        p.code === "bad" ? "壁纸方案有误，请联系作者" : "壁纸方案加载失败，请检查网络后重新打开编辑页"));
    } catch (err) {
      if (stale()) return;
      diagReport("wallpaper", "plan_load", err);
      console.warn("[gen] 取方案失败:", err);
      setGenPlan(null);
      setGenPlanError(guideUpgrade(err) || "壁纸方案加载失败，请连网重开这一页");
    }
  };

  /**
   * 装完一个表盘后顺手看一眼：它有壁纸方案吗？
   * 有 → 成功浮层给「去做壁纸」入口；没有/取不到 → 什么都不做（不打扰）。
   */
  const checkInstalledGenerator = async (addr: string, watchfaceId: string) => {
    const inv = invoke;
    if (!inv) return;
    try {
      const p = (await inv("watchface_generator_plan", {
        watchfaceId,
        canvasW: null,
        canvasH: null
      })) as GenPlan | null;
      if (p?.enabled && p.config && isActiveDevice(addr)) setInstalledGenPlan({ id: watchfaceId, addr });
    } catch {
      /* 拿不到就不给入口 */
    }
  };

  /** 成功浮层「去做壁纸」：直接进刚装那个表盘的编辑页（壁纸卡片那儿就是入口） */
  const goMakeWallpaper = () => {
    if (!installedGenPlan || !isActiveConnection(installedGenPlan.addr)) {
      showToast("请先连接原来的手表", "error");
      return;
    }
    const { id, addr } = installedGenPlan;
    const wf = wfItems.current.find(x => x.id === id) || null;
    // 管理页那套 InstalledDial（名字兜底 id、当前表盘标记跟着列表）
    const dial: InstalledDial | null = wf
      ? {
          id: wf.id,
          name: wf.name || wf.id,
          isCurrent: !!wf.isCurrent,
          isPhotoDial: photoDialCache.current[deviceDialKey(addr, wf.id)] ?? true
        }
      : null;
    if (dial == null) {
      void refreshDials(addr, true);
      showToast("正在刷新手表，请稍后点开刚安装的款式", "info");
      return;
    }
    const album = currentStep === "photo_trial" ? trialAlbumRef.current : undefined;
    if (deviceVendor() === "vivo") return;
    handleOpenDialEdit(dial, installedGenPlan.photo ? undefined : "main/manage", album);
    showToast(album?.length ? "已带入作品壁纸，确认后即可应用" : "选好照片就能制作壁纸", "info");
  };

  const {
    processingPhoto, processingPhotoRef, pickGenPhoto, setGenParam, resetGenLayer, setGenSolidMode,
    setGenFillColor, drawGenPreview, ensureGenImg, loadGenFrame, genDragStart, genDragDelta,
    genDragCommit, genRenderOnce, genPushWallpaper, resetGenEditing,
  } = useWallpaperPreview({
    genPlan, genLayers, genActive, genColor, genEffParams, genCanvasRef, genImgs, genFrame,
    genLiveDrag, genLastFill, setGenLayers, setGenActive, setGenParams, setGenSolidModes,
    setGenFrameTick, currentStep, binSession, wallpapers, wallpaperMeta, setWallpapers,
    setCurrentWallpaperIndex, showToast, humanize, diagReport,
  });

  /** 生成器「生成壁纸」：用原图合成一张成品 → 进壁纸列表，并把现场清干净做下一张 */
  const handleGenerateWallpaper = async () => {
    const plan = genPlan;
    if (!plan?.config) return;
    if (!plan.config.photos.every((_, i) => !!genEffParams[i]?.fill || !!genLayers[i]?.full)) {
      showToast("还有位置没选照片或颜色", "error");
      return;
    }
    setGenRendering(true);
    try {
      const png = await genRenderOnce();
      if (!png) throw new Error("合成失败");
      const total = genPushWallpaper(png);
      // 生成完把现场清干净（用户 2026-10-16：不清掉会以为还没做完）：
      // 照片清空、参数回默认 → 直接引导选下一张
      resetGenEditing(plan.config);
      showToast(`已生成第 ${total} 张，可继续制作或保存返回`);
    } catch (err) {
      showToast(humanize(err, "generator"), "error");
    } finally {
      setGenRendering(false);
    }
  };

  /** 进/出这一页时记下壁纸数量：用来区分「这次做的」与「进来之前就有的」 */
  useEffect(() => {
    if (currentStep === "photo_generator") {
      if (genEntryCount.current === null) genEntryCount.current = wallpapers.length;
    } else {
      genEntryCount.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep]);

  /** 这次进来新做了几张（0 = 没什么可保存的） */
  const genSessionMade = Math.max(0, wallpapers.length - (genEntryCount.current ?? wallpapers.length));
  /** 照片或纯色都齐了、但还没点「生成」——保存时要顺手把它生成出来（别让用户觉得丢了东西） */
  const genPendingEdit =
    !!genPlan?.config &&
    genPlan.config.photos.every((_, i) => !!genEffParams[i]?.fill || !!genLayers[i]?.full);
  // 锁定层自带的填色不算用户输入。未填齐时不能把返回当作保存成功。
  const genPartial = !genPendingEdit && !!genPlan?.config?.photos.some((ph, i) =>
    !genLockFills[ph.id] && (!!genParams[i]?.fill || !!genLayers[i]?.full)
  );
  const genDirty = genSessionMade > 0 || genPendingEdit || genPartial;

  const cancelGenExitAsk = () => setGenExitAsk(false);

  const leavePhotoGeneratorPage = (toastMsg: string) => {
    genBackGuardRef.current = null;
    goBackOr("main/manage");
    showToast(toastMsg, "info");
  };

  /**
   * 保存：**没生成的先按当前编辑生成一张**，再回编辑页（用户 2026-10-16：
   * 「点了保存却没生成，会觉得东西丢了」）。生成失败就留在本页给报错，不走。
   */
  const saveGenWallpapers = async (keepCompletedOnly = false) => {
    const plan = genPlan;
    if (genPartial && !keepCompletedOnly) {
      setGenExitAsk(true);
      return;
    }
    if (genPartial && plan?.config) resetGenEditing(plan.config);
    if (genPendingEdit) {
      setGenSaving(true);
      setGenRendering(true);
      try {
        const png = await genRenderOnce();
        if (!png) throw new Error("合成失败");
        genPushWallpaper(png);
        // 保存 = 按当前编辑生成一张并离开：把现场清掉，
        // 否则返回守卫会把「刚保存过」误判成「还有没生成的」再弹一次窗。
        if (plan?.config) resetGenEditing(plan.config);
      } catch (err) {
        showToast(humanize(err, "generator"), "error");
        setGenRendering(false);
        setGenSaving(false);
        return;
      }
      setGenRendering(false);
      setGenSaving(false);
    }
    const n = genSessionMade + (genPendingEdit ? 1 : 0);
    if (n > 0) setDialEditDirty(true);
    // 主动返回（不是系统返回/侧滑）：不要触发「是否保存」守卫。
    // 守卫只在用户自己按返回时问；保存动作已经生成并清场了。
    leavePhotoGeneratorPage(n > 0 ? `已保存 ${n} 张壁纸，在编辑页点「应用」同步到手表` : "已返回");
  };

  /** 不保存 = 把这次做的从列表里去掉，回编辑页 */
  const discardGenWallpapers = () => {
    if (genPlan?.config) resetGenEditing(genPlan.config);
    const keep = genEntryCount.current ?? wallpapers.length;
    const drop = Math.max(0, wallpapers.length - keep);
    if (drop > 0) {
      setWallpapers(prev => prev.slice(drop));
      wallpaperMeta.current = wallpaperMeta.current.slice(drop);
      setCurrentWallpaperIndex(0);
    }
    // 用户已经明确选了「不保存」：这是主动离开，不要再次被返回守卫拦下
    leavePhotoGeneratorPage(drop > 0 ? "已放弃这次做的壁纸" : "已返回");
  };

  /** 制作壁纸页有东西没保存时：系统返回/侧滑先弹「是否保存」（原生那侧的返回也走 popstate） */
  useLayoutEffect(() => {
    if (currentStep === "photo_generator" && (genDirty || genRendering)) {
      genBackGuardRef.current = () => {
        if (!genRendering) setGenExitAsk(true);
        return true;
      };
    } else {
      genBackGuardRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, genDirty, genRendering]);

  const cancelDialExitAsk = () => setDialExitAsk(false);

  const leaveDialEditPage = () => {
    dialBackGuardRef.current = null;
    setDialEditDirty(false);
    setDialExitAsk(false);
    goBackOr("main/manage");
  };

  useLayoutEffect(() => {
    dialBackGuardRef.current = currentStep !== "dial_edit" ? null : () => {
      if (editParamsExpanded) setEditParamsExpanded(false);
      else if (dialEditDirty) setDialExitAsk(true);
      else return false;
      return true;
    };
  }, [currentStep, editParamsExpanded, dialEditDirty]);

  /** 参数/照片/色号一变：补素材 → 重画预览 */
  useEffect(() => {
    if ((currentStep !== "photo_generator" && currentStep !== "photo_trial") || !genPlan?.config) return;
    void loadGenFrame();
    genLayers.forEach(l => ensureGenImg(l?.prev || ""));
    drawGenPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, genPlan, genParams, genLayers, genColor, genFrameTick]);

  /** 壁纸制作页：渲染表盘真实透明前景叠层（时间样板 / 日期 / 组件），叠加在裁剪画布上 */
  useEffect(() => {
    if (currentStep !== "photo_generator") return;
    const session = binSession.current;
    const opt = dialOptions.current;
    if (!invoke || !session?.model || !opt) {
      setGenOverlayUrl(null);
      return;
    }
    const m = session.model;
    const ci = opt.colorNames.indexOf(selectedColorName);
    const colorGroup = (m.colorGroups || []).length > 1 && ci >= 0 ? opt.colorIds[ci] : null;
    const mySeq = ++genOverlaySeq.current;
    void (async () => {
      try {
        const png = (await invoke("watchface_render_preview", {
          ...binSourceArgs(session),
          themeIndex: themeIndexOf(selectedStyle),
          photoB64: null,
          deviceModel: connected.current.model || null,
          slotChoices: slotChoicesFor(containers),
          photoTransform: null,
          colorGroup,
          overlayOnly: true
        })) as string | null;
        if (mySeq !== genOverlaySeq.current) return;
        setGenOverlayUrl(typeof png === "string" && png ? b64ToDataUrl(png, "image/png") : null);
      } catch (err) {
        if (mySeq !== genOverlaySeq.current) return;
        diagReport("wallpaper", "overlay_preview", err);
        setGenOverlayUrl(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, editingDial?.id, selectedStyle, selectedColorName, containers, genPlan?.watchfaceId]);

  // 切表盘时先清掉旧叠层，避免新表盘上瞬间闪一下上一张的时间样板
  useEffect(() => {
    setGenOverlayUrl(null);
  }, [editingDial?.id]);


  const handleApplyDialConfig = () => {
    if (!editingDial) return;

    // —— 真实应用（App 内）：合成壁纸 → watchface_apply_edit（两阶段 EditRequest + 图片上传）——
    if (invoke) {
      const addr = connected.current.addr;
      const session = binSession.current;
      if (!addr || !session?.model || !isActiveConnection(addr)) {
        showToast("请先连接设备并载入这个表盘的本地文件", "error");
        return;
      }
      // 选中「默认」但图还没取回来/已过期：别把空相册发下去
      if (
        currentWallpaperIndex === -1 &&
        (!dialDefaultPhoto?.b64 || dialDefaultPhoto.key !== dialDefaultPhotoKey())
      ) {
        diagReport("album", "default_missing", "default photo unavailable");
        showToast("默认照片还没读出来，请稍后再点应用", "error");
        return;
      }
      const opt = dialOptions.current;
      const styleName = selectedStyle;
      const connection = connectToken.current;
      const album = wallpaperMeta.current.slice();
      const deviceModel = connected.current.model;
      const editTheme = themeIndexOf(styleName);
      setIsApplying(true);
      deviceBusy.current = true; // 合成/上传期间不探连接状态（忙 ≠ 掉线）
      setKeepScreenOn(true); // 应用期间可能传多张壁纸/写配置，锁屏会暂停 JS 定时器并加剧掉链
      void (async () => {
        try {
          const m = session.model as LayerModelDoc;
          // 1) 逐张合成待下发壁纸（照片 + 该张自己的裁剪变换，画布尺寸；表盘元素由设备绘制）
          const photosPngB64: string[] = [];
          if (m.photoAlbum) {
            // 选中「默认」：把表盘自带的那张放第一张（设备按第一张显示），
            // 自己的壁纸照旧全部保留在相册里，不会因为恢复默认被清掉。
            if (currentWallpaperIndex === -1 && dialDefaultPhoto) {
              photosPngB64.push(dialDefaultPhoto.b64);
            }
            for (const meta of album) {
              if (!meta?.b64) continue;
              // 生成器出的成品：相框已经烙在图里了，直接用（再走一次裁剪合成会把它盖掉）
              if (meta.generated) {
                photosPngB64.push(meta.b64);
                continue;
              }
              const png = (await invoke("watchface_compose_photo", {
                ...binSourceArgs(session),
                themeIndex: editTheme,
                photoB64: meta.b64,
                photoTransform: meta.crop,
                deviceModel
              })) as string | null;
              if (png) photosPngB64.push(png);
            }
          }
          // 2) 应用：样式 / 配色 / 容器 / 壁纸（配色与容器只在用户改过时才下发）
          const colorPos = (opt?.colorNames || []).indexOf(selectedColorName);
          const colorId = colorPos >= 0 ? opt!.colorIds[colorPos] : null;
          const colorChanged =
            colorId != null && opt!.startStyleColorIndex != null && colorId !== opt!.startStyleColorIndex;
          if (connection !== connectToken.current || !isActiveConnection(addr)) {
            throw new Error("请重新连接原来的手表");
          }
          const report = (await invoke("watchface_apply_edit", {
            addr,
            faceId: session.faceId,
            // 给设备发原始样式名（手环的 style 字段认名字，不能带「(2)」后缀）
            style: rawStyleNameOf(styleName),
            styleColorIndex: colorChanged ? colorId : null,
            slotChoices: slotChoicesFor(containers),
            slotDefaults: slotDefaultsOf(),
            photosPngB64: photosPngB64.length ? photosPngB64 : null,
            albumMode: "append",
            setCurrent: true
          })) as { uploaded?: number; finalCode?: number; imageCode?: number | null } | null;

          const imgOk = report?.imageCode === null || report?.imageCode === undefined || report?.imageCode === 0;
          // 保存成功应用的相册、样式和配色供管理页重绘。
          if (m.photoAlbum && imgOk) {
            try {
              await invoke("watchface_photos_save", {
                addr,
                faceId: session.faceId,
                photos: album.map(p => ({ name: p.name, b64: p.b64, crop: p.crop })),
                appearance: {
                  themeIndex: editTheme,
                  colorGroup: colorChanged ? colorId : opt?.startStyleColorIndex ?? colorId,
                  showDefault: currentWallpaperIndex === -1
                }
              });
              reloadArchivePreview(addr, session.faceId);
            } catch {
              /* 存不上不影响本次应用 */
            }
          }

          setIsApplying(false);
          deviceBusy.current = false;
          writeDeviceDials(addr, prev => ({
            dials: prev.dials.map(d => ({ ...d, isCurrent: d.id === editingDial.id }))
          }));
          if (connection !== connectToken.current || !isActiveConnection(addr)) return;
          setAppliedSuccess(true);
          // 壁纸被设备拒绝时要说清楚，别把失败报成成功（其余情况沿用设计稿文案）
          if (imgOk) {
            setDialEditDirty(false);
            showToast(
              currentWallpaperIndex === -1
                ? "已恢复默认照片"
                : `已应用「${editingDial.name}」配置`
            );
          } else {
            diagReport("wallpaper", "device_rejected", "imageCode=" + report?.imageCode);
            console.error("[watchface_apply_edit] 壁纸未通过设备校验", {
              faceId: session.faceId,
              imageCode: report?.imageCode
            });
            showToast("样式已生效，壁纸未通过设备校验，请换图或重连后重试", "error");
          }
          // 按钮绿一下、停留给用户看清反馈，再变回蓝色「应用」—— 留在编辑页继续调整
          setTimeout(() => {
            setAppliedSuccess(false);
          }, 1600);
        } catch (err) {
          setIsApplying(false);
          deviceBusy.current = false;
          showToast(humanize(err, "edit_apply"), "error");
        } finally {
          setKeepScreenOn(false);
        }
      })();
      return;
    }

    // —— 浏览器演示：延时进度 ——
    setIsApplying(true);

    setTimeout(() => {
      setIsApplying(false);
      setAppliedSuccess(true);

      setDials(prev =>
        prev.map(d => ({
          ...d,
          isCurrent: d.id === editingDial.id
        }))
      );

      setTimeout(() => {
        setAppliedSuccess(false); // 绿一下回蓝，留在编辑页（演示态同样不退出）
        showToast(`已应用「${editingDial.name}」配置`);
      }, 1600);
    }, 1200);
  };

  // 从视频 / 景深 / 相册页进来绑定：文案要说「解锁模板权限」，别让人以为只同步已购资源
  const paidBindForTemplate =
    afterBindRef.current === "video" || afterBindRef.current === "depth" || afterBindRef.current === "photo";
  // 浏览器授权等待中（轮询在跑）：主按钮改成「我已授权，立即检查」
  const paidAwaiting = !paidAfdianBound && paidMode === "oauth" && !!paidOauthUrl;

  /** 反复断连弹窗里要重连的那台：优先按事件地址找，找不到就退回当前选中设备 */
  const flapDevice =
    mockDevicesList.find(device => device.id === flapRescueAddr) ||
    (selectedDevice.id === flapRescueAddr ? selectedDevice : null) ||
    selectedDevice;
  const flapVendor: "xiaomi" | "vivo" =
    flapDevice.brand === "vivo" || readVivoDevices().some(device => device.id === flapRescueAddr)
      ? "vivo"
      : deviceVendor();
  const flapDevWord =
    flapVendor === "vivo" || /watch|手表/i.test(flapDevice.name) ? "手表" : "手环";

  const reconnectFlapDevice = () => {
    setFlapRescueOpen(false);
    const addr = flapRescueAddr;
    const device =
      mockDevicesList.find(item => item.id === addr) ||
      (selectedDevice.id === addr ? selectedDevice : null);
    if (device) {
      handleSelectDevice(device);
      return;
    }
    openDeviceDrawer();
  };


  return {
    currentStep,
    themeMode,
    changeThemeMode,
    fontSizeMode,
    changeFontSizeMode,
    userProfile,
    setUserProfile,
    account,
    setAccount,
    password,
    setPassword,
    isLoggingIn,
    setIsLoggingIn,
    loginMethod,
    setLoginMethod,
    connectingId,
    connectedId,
    setConnectedId,
    selectedDevice,
    flapRescueOpen,
    setFlapRescueOpen,
    isDeviceDrawerOpen,
    setIsDeviceDrawerOpen,
    isDeviceSwitchingAnim,
    isDeviceConnected,
    setIsDeviceConnected,
    linkRetrying,
    vivoBindState,
    vivoDeviceInfo,
    xiaomiDeviceInfo,
    deviceCounts,
    deviceStorage,
    connectToken,
    refreshDeviceDetails,
    goToDeviceSection,
    installStallCanCancel: !resourceQueue && installStallCanCancel,
    resourceQueueCancel: resourceQueue === "queued" ? { pending: cancelingResource, run: cancelResource } : undefined,
    humanize,
    TOAST_GAP,
    activeTab,
    toast,
    bottomBarH,
    mainBarH,
    enableLocalInstall,
    setEnableLocalInstall,
    spotlightOpen: showSpotlight,
    closeSpotlight,
    paidBound,
    paidAfdianBound,
    paidDisplay,
    paidAfdianId,
    paidAfdianName,
    miUserId,
    memberTier,
    paidProducts,
    marketOwnedProducts,
    paidSnapshotStatus,
    marketOrdering,
    paidMarketKey,
    paidResources,
    paidUpdateCount,
    paidShopUrl,
    paidMode,
    paidOauthUrl,
    paidOauthCopied,
    paidScreen,
    paidLoaded,
    paidUnsupportedOpen,
    setPaidUnsupportedOpen,
    paidBusy,
    paidChecking,
    installPicker,
    installPreparing,
    collapseTitleRef,
    collapseSmallRef,
    handleTabScroll,
    installSheetPhase,
    pluginSheet,
    setInstallSheetPhase,
    installKindRef,
    installProgress,
    installEtaSec: installWaitStatus ? null : installEtaSec,
    progressPhase: resourceQueue === "running" ? "正在安装，请保持连接"
      : resourceQueue === "queued" ? "正在排队…" : installWaitStatus ?? progressPhase,
    dialName,
    facePager, appPager,
    marketFaces,
    marketBanners,
    marketLoaded,
    marketLoading,
    marketError,
    marketUpdates,
    updatesStatus,
    retryMarketUpdates,
    updatingResourceKey: installSheetPhase !== "installing" ? null
      : installSource === "paid" ? "paid:" + paidTarget.current?.product.product_id
      : installSource === "market" ? "free:" + marketTarget.current?.face.id
      : installSource === "custom" ? customInstallTaskRef.current?.updateKey : null,
    marketDetail,
    resourceHistory,
    setResourceHistory,
    openResourceHistory,
    marketScreen,
    marketColumns,
    marketNinePro,
    marketDeviceCode,
    marketBlockedForDevice,
    marketTagMenu, setMarketTagMenu,
    marketOwnedAsk,
    setMarketOwnedAsk,
    marketOwnedRefreshing,
    marketOwnedAskTitleId,
    marketMode,
    activePluginId,
    openPluginManage,
    openMarketPluginDetail, openBundleDetail, loadBundle, resourceBucket,
    pluginContext,
    requiredFlow,
    editorFor,
    requiredPluginForApp,
    openRequiredAppPlugin,
    openLinkedEditor, paidSupplement,
    openPluginDetail,
    openPluginRun,
    leaveUninstalledPlugin,
    pluginRunBackGuardRef,
    pluginDetailBackGuardRef,
    marketApps,
    appCatalogue,
    marketAppsLoaded,
    marketAppsLoading,
    marketAppsError,
    uninstallingId,
    trialPicker,
    setTrialPicker,
    closeMarketFilters,
    pendingLocal,
    rewriteIdOn,
    setRewriteIdOn,
    deviceIdList, checkLocalDials,
    deviceIdFailed,
    dials,
    setDials,
    quickApps,
    quickAppsLive: isDeviceConnected && !!connected.current.addr && quickAppsAddr.current === connected.current.addr,
    quickAppsLoading,
    dialReadFailed, appReadFailed,
    uninstallingQuickAppPkg, launchingQuickAppPkg, openQuickApp,
    uninstallConfirmApp,
    setUninstallConfirmApp,
    videoDialProjects,
    manageEditing,
    setManageEditing,
    manageLongPressRef,
    manageLongPressedRef,
    manageLongPressStartRef,
    videoOpenId,
    setVideoOpenId,
    editingDial,
    setEditingDial,
    tabHomeScroll,
    tabMarketScroll,
    tabManageScroll,
    tabSettingsScroll,
    paidDialsScroll,
    marketDetailScroll,
    photoTemplatesScroll, photoCenter, photoDraftsOpen, paidInstalls, photoSources,
    photoAccess: (photoReady ? "ready" : photoRetry || paidSnapshotStatus === "error" && paidRead == null
      ? "retry" : "checking") as "ready" | "retry" | "checking",
    retryPhotoAccess,
    settingsAccountScroll,
    settingsDeviceScroll,
    aboutScroll,
    deviceSelectScroll,
    activeActionSheetDial,
    setActiveActionSheetDial,
    actionMenu,
    setActionMenu,
    openActionMenu,
    actionSheetPos,
    setActionSheetPos,
    uninstallConfirmDial,
    setUninstallConfirmDial,
    showLogoutConfirm,
    setShowLogoutConfirm,
    xiaomiLoggingOut,
    setXiaomiLoggingOut,
    paidAccountConfirm,
    setPaidAccountConfirm,
    deviceRemoveConfirm,
    setDeviceRemoveConfirm,
    deviceMenu,
    setDeviceMenu,
    appUpdate,
    appUpdatePrompt,
    updatePromptDeferred,
    tabBarBlocked: hasModalOverlay || sheetVisible || isDeviceDrawerOpen || agreementNotice ||
      (!!appUpdate?.mandatory && !updatePromptDeferred) ||
      (!bundlePrompt && installSheetPhase !== "idle") || pluginInstalling || dialExitAsk || genExitAsk,
    setAppUpdatePrompt,
    videoNoticeOpen,
    appUpdateKnown,
    runAppUpdateCheck,
    ackVideoNotice,
    dismissVideoNotice,
    loginButtonText,
    setLoginButtonText,
    showLoginFallback,
    setShowLoginFallback,
    loginError,
    setLoginError,
    paidError,
    connectError,
    helpRetried,
    setHelpRetried,
    failedDevice,
    showConnectHelpPrompt,
    setShowConnectHelpPrompt,
    installErrorStatus: isQuickAppLimit ? QUICKAPP_LIMIT_TITLE :
      fileIssue?.pending || installErrorText.includes(unknownInstall) ? "请确认安装结果" :
      installErrorText.includes("已安装并正在运行") ? "无需重复安装" : "安装没有完成",
    installError: isQuickAppLimit ? "请先卸载一些不常用的快应用或表盘，再重新安装。" : installError,
    installStoppable,
    installStopRequested,
    installPartial,
    mockDevicesList,
    setMockDevicesList,
    vivoScanning,
    vivoSearched,
    vivoFound,
    routeMotion,
    navigation,
    switchTab,
    pushRoute,
    helpFromDrawer,
    openDeviceDrawer,
    requestCloseDeviceDrawer,
    openOnboardingGuide,
    goBackOr,
    resetStackTo,
    replaySpotlight,
    accountDevices,
    importedRows,
    cloudRows,
    xiaomiSync,
    hasHiddenXiaomi: accountDevices.current.some(d => d.mac && hiddenDeviceIds.some(id => normalizeMac(id) === normalizeMac(d.mac!))),
    openOrderActivation: () => beginOrderClaim(true),
    requestOrderClaim: () => beginOrderClaim(false),
    secondaryGuard,
    setSecondaryGuard,
    connected,
    batteryOf,
    wfItems,
    archivePreviews,
    resetDeviceManagement,
    isActiveConnection,
    isActiveDevice,
    removeDeviceDial,
    archivedIds,
    luaIds,
    nativeIds,
    binSession,
    dialOptions,
    renderPreviewUrl,
    setRenderPreviewUrl,
    appVersion,
    styleOptions,
    selectedStyle,
    setSelectedStyle,
    selectedColorName,
    setSelectedColorName,
    dialSessionState,
    dialLoadIssue,
    openSection,
    setOpenSection,
    wallpapers,
    currentWallpaperIndex,
    setCurrentWallpaperIndex,
    wallManaging,
    setWallManaging,
    wallRenderCache,
    dialDefaultPhoto,
    dialDefaultLoading,
    editParamsExpanded,
    setEditParamsExpanded,
    dialEditDirty,
    setDialEditDirty,
    dialExitAsk,
    setDialExitAsk,
    wallGridRef,
    genPlan,
    genLayers,
    setGenLayers,
    genActive,
    setGenActive,
    genColor,
    setGenColor,
    genLockFills,
    genEffParams,
    genSolidModes,
    genRendering,
    genSaving,
    genCanvasRef,
    genOverlayUrl,
    genLiveDrag,
    genExitAsk,
    setGenExitAsk,
    genDrag,
    isApplying,
    appliedSuccess,
    installedGenPlan,
    photoInstallAsk,
    setPhotoInstallAsk,
    runtimeSetup: installSheetPhase === "idle" && !nativeInstallAsk && !highRisk ? runtimeSetup : null,
    runtimeOffer, resumeRuntime, installRuntime, closeRuntimeSetup,
    retryRuntimeOffer: () => { if (runtimeSetup) prepareRuntime({ ...runtimeSetup }); },
    nativeInstallAsk, highRisk, respondHighRisk,
    setNativeInstallAsk,
    photoInstallTargetRef,
    currentColorHex,
    mockTopContainer,
    mockBottomContainer,
    inferDeviceScreen,
    screenInfoFromSize,
    canvasScreen,
    editingVideoProject,
    editingDepthProject,
    editingDialFeature,
    installedFeatureAction,
    setInstalledFeatureAction,
    installedNativeGuide,
    nativeUninstallRebootTip,
    setNativeUninstallRebootTip,
    videoOpenTemplateId,
    setVideoOpenTemplateId,
    depthOpenId,
    setDepthOpenId,
    depthOpenTemplates,
    setDepthOpenTemplates,
    canvasFrame,
    wallIsCapsule,
    wallTileFrame,
    wallTileRadius,
    wallMockScale,
    canvasSpecMismatch,
    mockScale,
    canvasImgScale,
    showToast,
    needsXiaomiReimport,
    reimportXiaomiDevices,
    xiaomiReimporting,
    invalidateXiaomiSession,
    vivoAfterLogout,
    removeDeviceFromList,
    getManageDialPreview,
    getManageDialScreen,
    getManageDialOverlay,
    handleSetCurrentDial,
    requestUninstallDial,
    openDialActionMenu,
    handleConfirmUninstallQuickApp,
    clearDialInstallState,
    findInstalledDialForMarketFace,
    isDialEditableOnDevice,
    refreshDials, refreshQuickApps,
    openExternal,
    openPublicLink,
    failedLink,
    setFailedLink,
    openMarketPurchase,
    openLink,
    diagText,
    copyDiag,
    diagBusy,
    exportDiag,
    smartDiag,
    diagBanner,
    dismissDiagBanner,
    closeSmartDiag,
    openSmartDiag,
    startSmartDiag,
    diagBannerView,
    diagBannerMessage,
    diagSupportActions,
    connectGuideCard,
    themeIndexOf,
    visibleColors,
    visibleContainers,
    wallCacheKeyOf,
    videoBackGuardRef,
    depthBackGuardRef,
    handleLogin,
    handleWebLogin,
    orderClaimOpen,
    setOrderClaimOpen,
    handleOrderClaimSuccess,
    miLogSheetOpen,
    setMiLogSheetOpen,
    importKeyFromDrawer: () => {
      // 直接接管抽屉的返回记录，避免 history.back 与导入弹层竞争。
      if (topIsOverlay.current) {
        topIsOverlay.current = false;
        modalSentinelRef.current = true;
        modalClosedByPopRef.current = false;
      }
      setIsDeviceDrawerOpen(false);
      setMiLogSheetOpen(true);
    },
    requestMiKeyImport: (fromDrawer = false) => {
      if (fromDrawer) {
        if (topIsOverlay.current) {
          topIsOverlay.current = false;
          modalSentinelRef.current = true;
          modalClosedByPopRef.current = false;
        }
        setIsDeviceDrawerOpen(false);
      }
      if (userProfile.nickname) {
        setMiLogSheetOpen(true);
        return;
      }
      setSecondaryGuard({ kind: "mi_key" });
    },
    handleLogDevicesImported,
    handleDisconnectDevice,
    openDeviceMenu,
    handleSelectDevice,
    startVivoScan,
    handlePickVivoDevice,
    handleOpenDialEdit,
    toggleSection,
    selectContainerAt,
    handleRemoveWallpaper,
    handleAddWallpaper,
    afterBindRef,
    goToList,
    openMarketTab,
    openPaidFlow,
    trialFace,
    snapshotAlbumLayers: () => ({
      layers: genLayers,
      params: genParams,
      color: genColor,
      solidModes: genSolidModes,
      lastFills: { ...genLastFill.current },
    }),
    restoreAlbumLayers: (prior: {
      layers: typeof genLayers;
      params: GenParams[];
      color: number | null;
      solidModes: boolean[];
      lastFills: Record<number, string>;
    }) => {
      setGenLayers(prior.layers);
      setGenParams(prior.params);
      setGenColor(prior.color);
      setGenSolidModes(prior.solidModes);
      genLastFill.current = { ...prior.lastFills };
    },
    trialLayoutRef,
    trialAlbumRef,
    trialWorkId, setTrialWorkId,
    trialSession,
    genPlanError,
    genRenderOnce,
    resetGenEditing,
    loadGenPlan,
    drawGenPreview,
    openPhotoTrial,
    creatorCanvas,
    photoBackGuardRef,
    leaveDeletedPhoto,
    refreshCanopusInstalls,
    refreshPaidProductsBg,
    openPhotoHome, openPhotoTemplatesFlow,
    openDepthFlow,
    openVideoFlow,
    copyPaidOauthUrl,
    restartPaidOauth,
    checkPaidAuthorization,
    retryPaidMode,
    handlePaidPrimary,
    goPaidBindPage,
    doPaidUnbind,
    loadPaidList,
    refreshMarketOwned,
    loadMarket,
    loadMarketApps,
    marketChannel, setMarketChannel, marketPlugins, marketHome, marketSessions, marketSubPage, openMarketPage,
    openMarketFace,
    openMarketBanner,
    runInstallTask,
    cancelStalledInstall,
    closeInstallSheet,
    installRecovery,
    hideInstallSmartDiag,
    openDiagSettings,
    installMarketTrial,
    requestMarketTrial,
    trialLoading,
    startMarketInstall,
    requestUninstallMarketApp,
    validRemovalSession,
    paidUpdateDials,
    marketUpdateDials,
    updatesByPackage,
    deviceVendor,
    uiBrand, drawerBrand, drawerMode, xiaomiDevices, miAction, helpBrand,
    chooseOnboarding, changeDeviceBrand, openConnectionHelp,
    openBrandPicker: () => showDeviceDrawer("brands"),
    resetXiaomiConnection: () => {
      setLinkRetrying(false);
      setConnectFailure(null);
      if (selectedDeviceRef.current.brand === "vivo") return;
      setSelectedDevice(emptySelection(lastBrand ?? "xiaomi"));
      chooseOnboarding("xiaomi");
    },
    connectHelpFitness,
    variantMatchesVendor,
    matchPaidVariant,
    isPaidQuickApp,
    paidFirmwareMatch,
    marketFirmwareMatch,
    marketMatchesDevice,
    findMarketFaceForPaid,
    runPaidInstall,
    toggleInstallPick,
    toggleInstallPickAll,
    cancelInstallPicker,
    confirmInstallPicker,
    requestStopPaidInstall,
    openLocalPack,
    handleLocalInstall,
    confirmLocalInstall,
    goMakeWallpaper,
    processingPhoto,
    processingPhotoRef,
    pickGenPhoto,
    setGenParam,
    resetGenLayer,
    setGenSolidMode,
    setGenFillColor,
    genDragStart,
    genDragDelta,
    genDragCommit,
    handleGenerateWallpaper,
    genSessionMade,
    genPendingEdit,
    genPartial,
    genDirty,
    cancelGenExitAsk,
    saveGenWallpapers,
    discardGenWallpapers,
    cancelDialExitAsk,
    leaveDialEditPage,
    handleApplyDialConfig,
    paidBindForTemplate,
    paidAwaiting,
    flapVendor,
    flapDevWord,
    reconnectFlapDevice,
    webViewTooOld,
    setWebViewTooOld,
    showAgreementNotice: agreementNotice,
    agreementIsUpdate: agreementState.isUpdate,
    agreementDeclined, statsOptIn, chooseStats, needsStatsChoice: statsChoice === null,
    setAgreementDeclined,
    acknowledgeAgreement: (shareStats: boolean) => {
      chooseStats(shareStats);
      try {
        localStorage.setItem(agreementKey, agreementVersion);
      } catch {
        // 存储不可用时，本次会话仍可关闭提示。
      }
      setAgreementDeclined(false);
      setAgreementState({ open: false, isUpdate: false });
    },
  };
}

export type AppCtx = ReturnType<typeof useAppController>;

export default function App() {
  const ctx = useAppController();
  const pageTransitioning = !!ctx.routeMotion.slide;
  useCreatorWarmup(ctx.currentStep === "main" && ctx.activeTab === "home" &&
    !pageTransitioning && !ctx.tabBarBlocked && !ctx.connectingId && !ctx.linkRetrying && !ctx.isDeviceSwitchingAnim &&
    ctx.webViewTooOld === null && ctx.deviceVendor() !== "vivo");
  const tabViewport = useRef<HTMLDivElement>(null);
  const agreementWasOpen = useRef(ctx.showAgreementNotice);
  useLayoutEffect(() => {
    // 首次启动没有弹窗触发按钮。等背景解除隔离后，把焦点交给当前页面的首个入口。
    if (agreementWasOpen.current && !ctx.showAgreementNotice && document.activeElement === document.body) {
      const controls = tabViewport.current?.querySelectorAll<HTMLElement>("button:enabled, a[href]");
      Array.from(controls ?? []).find(el => !el.closest("[inert]") && el.getClientRects().length)
        ?.focus({ preventScroll: true });
    }
    agreementWasOpen.current = ctx.showAgreementNotice;
  }, [ctx.showAgreementNotice, tabViewport]);
  usePluginFrontBridge(ctx);
  if (ctx.webViewTooOld !== null && !ctx.appUpdate?.mandatory) {
    return <WebViewGateScreen major={ctx.webViewTooOld} onContinue={() => ctx.setWebViewTooOld(null)} />;
  }
  const {
    currentStep,
    routeMotion,
    deviceVendor,
    goBackOr,
    selectedDevice,
    connected,
    isDeviceConnected,
    videoOpenId,
    videoOpenTemplateId,
    depthOpenId,
    depthOpenTemplates,
    videoBackGuardRef,
    navigation,
    runInstallTask,
    refreshDials,
    afterBindRef,
    goPaidBindPage,
    paidBound,
    paidAfdianBound,
    showToast,
    paidScreen,
    depthBackGuardRef,
  } = ctx;

  // 绑定页覆盖在制作页上。保留视频解码节点、照片和裁剪参数，返回时只更新权限。
  const binding = currentStep === "paid_bind";
  const { slide, className, leavingClass } = routeMotion;
  const departingCreator = creatorFor(slide?.from);
  const creator = creatorFor(currentStep) ?? departingCreator ?? (binding ? afterBindRef.current : null);
  const creatorCovered = binding || !!departingCreator;

  return (
    <AppContext.Provider value={ctx}>
      <DeviceToolsProvider>
      <IconContext.Provider value={{ weight: "bold" }}>
        <div
          className={`min-h-screen bg-[var(--pf-page)] ${
            invoke ? "" : "md:bg-[#0C0D0E] md:p-6"
          } flex items-center justify-center p-0 select-none font-sans`}
        >
          {/* 正式端横屏和宽屏收住内容宽度，桌面浏览器保留手机预览 */}
          <div
            ref={tabViewport}
            className={`w-full h-[100dvh] ${
              invoke
                ? "pf-app-viewport"
                : "md:max-w-[400px] md:h-[844px] md:rounded-[44px] md:shadow-[0_20px_50px_rgba(0,0,0,0.3)]"
            } bg-[var(--pf-page)] relative flex flex-col overflow-hidden`}
          >
            {ctx.failedLink && <ExternalLinkSheet url={ctx.failedLink} onClose={() => ctx.setFailedLink(null)} />}
            {ctx.showAgreementNotice && (
              <SheetLayer
                label={ctx.agreementIsUpdate ? "用户协议与隐私政策已更新" : "用户协议与隐私政策"}
                className="absolute inset-0 z-[130] bg-[var(--pf-mask)] backdrop-blur-[3px] flex items-center justify-center px-5"
              >
                <div className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] p-6 text-center text-balance">
                  <h3 className="pf-fs-18 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug text-center">
                    {ctx.agreementIsUpdate ? "协议与隐私政策已更新" : "欢迎使用盘坊"}
                  </h3>
                  <div className="mt-3 pf-fs-13 text-[var(--pf-ink)] leading-relaxed space-y-2">
                    <p>交易与退款请联系原店铺，授权和安装问题可找盘坊。部分普通作品免于逐件预审，安装前请核对机型和固件。</p>
                    <p>店铺主账号可查本店订单和买家爱发电账号标识。投诉私信也可能由智能客服处理，请勿直接发送证件。</p>
                    <p>视频表盘的画面帧另行留档，不随成品在 48 小时后自动删除，可联系盘坊申请清除。</p>
                  </div>
                  <p className="mt-3 pf-fs-13 text-[var(--pf-muted)] leading-relaxed">
                    在继续使用前，请完整阅读并确认同意
                    <a
                      href={`${LEGAL_BASE}/terms?v=${agreementVersion}`}
                      target="_blank" rel="noopener noreferrer"
                      onClick={(e) => ctx.openLink(e, e.currentTarget.href)}
                      className="text-[var(--pf-primary)] font-medium cursor-pointer mx-0.5"
                    >
                      《用户协议》
                    </a>
                    与
                    <a
                      href={`${LEGAL_BASE}/privacy?v=${agreementVersion}`}
                      target="_blank" rel="noopener noreferrer"
                      onClick={(e) => ctx.openLink(e, e.currentTarget.href)}
                      className="text-[var(--pf-primary)] font-medium cursor-pointer mx-0.5"
                    >
                      《隐私政策》
                    </a>
                    。
                  </p>
                  <p className="mt-3 pf-fs-13 text-[var(--pf-muted)] leading-relaxed">
                    {ctx.needsStatsChoice
                      ? "点「同意并开启统计」后，盘坊会记录随机安装标识、活跃时间、版本、穿戴设备型号、功能使用和安装结果，用于改进体验。可在「关于应用」关闭，不影响使用。"
                      : `使用统计将保持${ctx.statsOptIn ? "开启" : "关闭"}，可在「关于应用」随时更改。`}
                  </p>
                  {ctx.agreementDeclined && (
                    <p role="alert" className="mt-2.5 pf-fs-12 text-[var(--pf-danger)] leading-relaxed">
                      您可关闭应用，已有订单、投诉和隐私请求仍可通过协议文末的联系方式处理。
                    </p>
                  )}
                  <PfButtonGroup className="mt-5">
                    <PfButton onClick={() => ctx.acknowledgeAgreement(ctx.needsStatsChoice || ctx.statsOptIn)}>
                      {ctx.needsStatsChoice ? "同意并开启统计" : "同意并继续"}
                    </PfButton>
                    {ctx.needsStatsChoice && (
                      <PfButton variant="secondary" onClick={() => ctx.acknowledgeAgreement(false)}>
                        仅同意协议
                      </PfButton>
                    )}
                  </PfButtonGroup>
                  <div className="flex justify-center">
                    <PfTextButton onClick={() => ctx.setAgreementDeclined(true)}>暂不同意协议</PfTextButton>
                  </div>
                </div>
              </SheetLayer>
            )}
            <div className="contents" inert={ctx.showAgreementNotice} aria-hidden={ctx.showAgreementNotice || undefined}>
            {/* 核心内容视口容器：MainTabsView 常驻底层不走 display:none（防止顶栏 backdrop-filter 离屏缓冲被销毁闪烁），子页覆盖在上方 */}
            <div className="flex-1 relative overflow-hidden">
            <MainTabsView />
            {slide?.mount && <div ref={routeMotion.exit} inert aria-hidden="true"
              data-pf-exit={slide.from} className={`pf-page ${leavingClass}`} />}
            {deviceVendor() !== "vivo" && (currentStep === "photo_home" || slide?.from === "photo_home") && (
              <div inert={currentStep !== "photo_home"} aria-hidden={currentStep !== "photo_home" || undefined}
                data-pf-current={currentStep === "photo_home" ? currentStep : undefined}
                data-pf-exit={currentStep !== "photo_home" ? "photo_home" : undefined}
                className={`pf-page ${currentStep === "photo_home" ? className : leavingClass}`}>
                <CreatorPlaybackPaused.Provider value={pageTransitioning || !!ctx.tabBarBlocked || currentStep !== "photo_home"}>
                  <PhotoCatalogPage home />
                </CreatorPlaybackPaused.Provider>
              </div>
            )}
            {currentStep !== "main" && currentStep !== "photo_home" && !creatorFor(currentStep) && <div
              key={`page-${currentStep}-${routeMotion.seq}`}
              data-pf-current={currentStep} className={`pf-page ${className}`}
            >
              <PageTopBar />
              <OnboardingPages />
              <SettingsSubPages />
              {currentStep === "device_detail" && <DeviceDetailPage />}
              {(currentStep === "device_music" || currentStep === "device_playlist") && <DeviceMusicPage />}
              {currentStep === "device_recordings" && <DeviceRecordingsPage />}
              <PaidAndPhotoPages />
              {currentStep === "photo_templates" && deviceVendor() !== "vivo" && <PhotoCatalogPage home={false} />}
              {ctx.marketSubPage && <MarketSecondary page={ctx.marketSubPage} />}
              <MarketDetailPage />
              <Suspense fallback={<PagePlaceholder
                title={currentStep === "dial_edit" ? ctx.editingDial?.name || "编辑表盘" : "制作壁纸"}
                onBack={() => goBackOr("main/manage")} />}>
              {currentStep === "dial_edit" && <DialEditorPage />}
              {currentStep === "photo_generator" && <WallpaperGenPage />}
              </Suspense>
              {currentStep === "plugin_manage" && (
                <PluginManagePage
                  onBack={() => goBackOr("main/market")}
                  onOpenDetail={ctx.openPluginDetail}
                  onToast={showToast}
                />
              )}
              {currentStep === "plugin_detail" && (
                <PluginDetailPage
                  marketId={ctx.pluginContext.marketId}
                  installedResourceName={ctx.pluginContext.installedResourceName}
                  pluginId={ctx.activePluginId}
                  onBack={() => goBackOr("plugin/installed")}
                  onOpenRun={ctx.openPluginRun}
                  onUninstalled={ctx.leaveUninstalledPlugin}
                  backGuardRef={ctx.pluginDetailBackGuardRef}
                  onOpenExternalUrl={ctx.openPublicLink}
                  onToast={showToast}
                />
              )}
              {currentStep === "plugin_run" && (
                <PluginRunPage
                  pluginId={ctx.activePluginId}
                  onBack={() => goBackOr("plugin/installed")}
                  onNativeExit={() => goBackOr("plugin/installed", true)}
                  onOpenDetail={ctx.openPluginDetail}
                  backGuardRef={ctx.pluginRunBackGuardRef}
                  onToast={showToast}
                />
              )}
              <AboutPages />
            </div>}
            {creator && creator !== "market_detail" && (
              <div inert={creatorCovered} aria-hidden={creatorCovered || undefined}
                data-pf-current={creatorCovered ? undefined : currentStep}
                data-pf-exit={departingCreator ? slide?.from : undefined}
                className={binding && !departingCreator ? "hidden" : `pf-page ${departingCreator ? leavingClass : className}`}>
              <CreatorPlaybackPaused.Provider value={pageTransitioning || creatorCovered || !!ctx.tabBarBlocked}>
              <Suspense fallback={<PagePlaceholder
                title={creator === "video" ? "视频表盘" : creator === "depth" ? "景深表盘" : "相册表盘"}
                onBack={() => goBackOr("main/home")} />}>
              {creator === "photo" && deviceVendor() !== "vivo" && ctx.trialFace && <PhotoTrialPage key={ctx.trialSession} face={ctx.trialFace} />}
          {/* 视频表盘：只给小米设备；vivo 连接时整页不渲染，入口也由 deviceVendor 拦住 */}
          {creator === "video" && deviceVendor() !== "vivo" && (
            <VideoWatchface
              onBack={() => goBackOr("main/home")}
              deviceAddr={selectedDevice.id}
              deviceName={selectedDevice.name}
              deviceModel={connected.current.model || selectedDevice.model || ""}
              deviceConnected={isDeviceConnected}
              initialCanvas={ctx.creatorCanvas}
              initialProjectId={videoOpenId || undefined}
              initialTemplateId={videoOpenTemplateId || undefined}
              backGuardRef={videoBackGuardRef}
              navigation={navigation}
              onInstallTask={runInstallTask}
              onInstalled={() => {
                const addr = selectedDevice.id;
                if (addr) void refreshDials(addr, true);
              }}
              suspended={creatorCovered}
              onOpenPaid={() => goPaidBindPage()}
              paidBound={paidBound}
              showToast={showToast}
            />
          )}

          {creator === "depth" && (
            <DepthWatchface
              onBack={() => goBackOr("main/home")}
              deviceAddr={selectedDevice.id}
              deviceName={selectedDevice.name}
              deviceModel={connected.current.model || selectedDevice.model || ""}
              deviceConnected={isDeviceConnected}
              initialCanvas={ctx.creatorCanvas}
              initialProjectId={depthOpenId || undefined}
              initialScreen={depthOpenTemplates ? "templates" : undefined}
              paidBound={paidBound}
              suspended={creatorCovered}
              onOpenPaid={() => goPaidBindPage()}
              backGuardRef={depthBackGuardRef}
              onInstallTask={runInstallTask}
              navigation={navigation}
              onInstalled={() => {
                const addr = selectedDevice.id;
                if (addr) void refreshDials(addr, true);
              }}
              showToast={showToast}
            />
          )}

              </Suspense>
              </CreatorPlaybackPaused.Provider>
              </div>
            )}
            </div>

            <AppOverlays />
            <ResourceHistorySheet history={ctx.resourceHistory} onClose={() => ctx.setResourceHistory(null)} />
            <PluginHostOverlays
              onOpenPluginRun={ctx.openPluginRun}
              onToast={showToast}
            />
            {!ctx.updatePromptDeferred && (
              <AppUpdateSheet />
            )}
            <OrderClaimSheet
              open={ctx.orderClaimOpen}
              accountId={ctx.paidAfdianId}
              account={ctx.paidAfdianBound ? ctx.paidAfdianName || ctx.paidAfdianId || "已绑定的爱发电账号" : null}
              onSwitch={() => {
                ctx.setOrderClaimOpen(false);
                ctx.setPaidAccountConfirm("switch");
              }}
              onClose={() => ctx.setOrderClaimOpen(false)}
              onSuccess={ctx.handleOrderClaimSuccess}
            />
            <MiLogConnectSheet
              open={ctx.miLogSheetOpen}
              onClose={() => ctx.setMiLogSheetOpen(false)}
              onImported={ctx.handleLogDevicesImported}
            />
            <SecondaryOptionGuardSheet
              kind={ctx.secondaryGuard?.kind ?? null}
              onClose={() => ctx.setSecondaryGuard(null)}
              onPrimary={() => {
                const kind = ctx.secondaryGuard?.kind;
                ctx.setSecondaryGuard(null);
                if (kind === "order_claim") {
                  if (ctx.currentStep === "paid_bind") {
                    if (ctx.paidAwaiting) void ctx.checkPaidAuthorization();
                    else if (ctx.paidMode === "none") ctx.retryPaidMode();
                    else ctx.handlePaidPrimary();
                  } else {
                    ctx.goPaidBindPage();
                  }
                } else if (kind === "mi_key") {
                  if (ctx.currentStep === "login") {
                    void ctx.handleWebLogin();
                  } else {
                    ctx.pushRoute("login");
                  }
                }
              }}
              onConfirmSecondary={() => {
                const kind = ctx.secondaryGuard?.kind;
                ctx.setSecondaryGuard(null);
                if (kind === "order_claim") {
                  void ctx.openOrderActivation();
                } else if (kind === "mi_key") {
                  ctx.setMiLogSheetOpen(true);
                }
              }}
            />
            </div>
          </div>
        </div>
      </IconContext.Provider>
      </DeviceToolsProvider>
    </AppContext.Provider>
  );
}
