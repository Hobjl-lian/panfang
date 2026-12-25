import { resourcePurpose, type ResourcePurpose } from "./app/resourceProfile";
import { marketUsesDial, paidPurpose } from "./app/marketUtils";
import {useMarketPager} from "./app/useMarketPager";
import { useGrowth } from "./app/useGrowth";
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useId, useMemo, lazy, Suspense } from "react";
import appIcon from "./assets/app-icon.png";
import afdianIcon from "./assets/afdian-icon.svg";
import DialPreviewFrame, { AppIconFrame, previewCornerRadius, previewImageScale } from "./DialPreviewFrame";
import {
  equivalentS3S4Canvas,
  getXiaomiDeviceCode,
  isFirmwareBound,
  isMarketQuickApp,
  matchesBlockedModel,
  matchesXiaomiDeviceCode,
  isPaidMarketFace,
  isPaidQuickApp,
  paidQuickAppStatus,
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
  type GenConfig,
  type GenParams,
  type GenPhoto,
  type GenPlan,
  defaultGenParams,
  genericGenPlan,
  isGenHexColor,
  genLocksOf,
  applyGenLocks,
  resolveCtl,
  rotateVec,
  randomWatchfaceId,
  formatBytes,
  type LocalPayloadProbe,
  type MarketFace,
  type MarketTrialManifest,
  type MarketTrialFile,
  type TrialSelection,
  type MarketBanner,
  type MarketList
} from "./tauri";
import { PHOTO_ACCEPT } from "./mediaSource";
import { drawClampedBlur } from "./canvasBlur";
import { BottomSheet, InstallSheet, FlipToggleRow, PfButton, PfButtonGroup, PfTextButton, drawEmptyLayerGrid, type InstallSheetPhase } from "./components";
import { PF_LARGE_ACTION_CLASS } from "./components/Button";
import type { InstallRecoveryAction } from "./components/InstallSheet";
import { FlapRescueSheet } from "./components/FlapRescueSheet";
import MarketFilterPopover from "./components/MarketFilterPopover";
import { OrderClaimSheet, type OrderClaimResult } from "./components/OrderClaimSheet";
import { MiLogConnectSheet } from "./components/MiLogConnectSheet";
import {
  SecondaryOptionGuardSheet,
  type SecondaryOptionGuardKind,
} from "./components/SecondaryOptionGuardSheet";
import {
  getDiagTicket, readLastDiagTicket, saveLastDiagTicket, uploadDiagTicket, type DiagScene, type DiagTicket,
  type SavedDiagTicket,
} from "./smartDiag";
import { useFitnessAppStatus } from "./components/useFitnessAppStatus";
import SpotlightTour, { type SpotlightStep } from "./SpotlightTour";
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
  Lightning, CaretRight, FolderOpen, Check, House, SlidersHorizontal, Watch,
  CircleNotch, CaretLeft, X, ArrowsClockwise, Flame, Heart,
  Footprints, CaretDown, Plus, GearSix, ArrowSquareOut,
  Info, ShieldCheck, FileText, Scroll, Code, DotsThree, ArrowClockwise,
  ArrowCounterClockwise, MagnifyingGlassPlus, MagnifyingGlass, SunDim, Palette, Drop, IconContext,
  LockSimple, VideoCamera, Images, Stack,
  User, Storefront, Copy, CopySimple, CrownSimple,
  Package, WarningCircle, ChatCircleDots, DownloadSimple
} from "@phosphor-icons/react";

import type {
  SmartDiagRequest,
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
  DIAG_BANNER_TIMEOUT_MS,
  DIAG_BANNER_EXIT_MS,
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
  DEMO_MARKET_APPS,
  APP_UPDATE_SNOOZE_MS,
  VIDEO_NOTICE_ACK_KEY,
  TAB_TITLES,
  TOPBAR_H,
  TITLE_END_TOP,
  TITLE_SWITCH_AT,
  SECONDARY_PAGES,
  HIDDEN_DEVICES_KEY,
  ROUTES,
  KNOWN_ROUTES,
  PREVIEW_MAX_H,
  WEBVIEW_MIN_MAJOR,
  SPOTLIGHT_STEPS,
} from "./app/constants";
import {
  readStoredFlag,
  storeFlag,
  readStoredList,
  storeList,
  readUpdateSnooze,
  storeOnboarding,
  readVivoDevices,
  storeVivoDevices,
  parseRoute,
  readPersistedUi,
  writePersistedUi,
  sanitizeBootStack,
} from "./app/storage";
import {
  formatShortDeviceLabel,
  inferDeviceScreen,
  roundRectPath,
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
  marketAppBrief,
  marketTagOptions,
  visibleMarketTags,
  findOwnedPaidForMarketFace,
  marketRotateRefresh,
  shuffleMarketApps,
  marketInstallState,
  isMarketQuickAppInstalled,
} from "./app/marketUtils";
import { createPaidInstallReader } from "./app/paidInstalls";
import { scrollBehavior, transitionPage, usePageMotion, useTabMotion } from "./hooks/usePageMotion";
import { useRubberBand } from "./hooks/useRubberBand";
import {
  DiagSupportActions,
  GenSwatchGrid,
  SubPageTopBar,
  MarketCardPrice,
  DeviceCard,
  WebViewGateScreen,
} from "./components/AppSubComponents";

import { AppContext } from "./app/AppContext";
import { OnboardingPages } from "./pages/OnboardingPages";
import { startPerf, measurePerf } from "./app/perf";
import {
  deviceDialKey, emptyDeviceSnapshot, forgetDeviceSnapshots, normalizeMac,
  readDeviceSnapshot, updateDeviceSnapshot, type DeviceSnapshot
} from "./app/deviceStore";
import { paidAccountKey, paidCacheBucketKey, readPaidDisplay, writePaidDisplay } from "./app/paidCache";
import {
  marketCacheBucketKey,
  readMarketAppsCache,
  readMarketFacesCache,
  writeMarketAppsCache,
  writeMarketFacesCache,
} from "./app/marketCache";
import { isCanopusModule, isResourcePack, resourceCreator } from "./app/firmwareResources";
import { packReloadGuide, packUpdateGuide, resourceProfile } from "./app/resourceProfile";
import { meetsVersion, missingRequirement, officialHardwareMatches, verifiedManager } from "./app/resourceRequirements";
import { parseDeviceRuntime } from "./app/deviceSections";
import { sameInstalledApp, sameInstalledDial, sameSession, type RemovalSession } from "./app/deviceRemoval";
import { readResourceRecords, recordResource, completeSupplement, supplementReady, forgetInstalledResource, pruneResourceRecords } from "./app/resourceRecords";
import { grantRequirement, verifiedInstaller, type PaidPluginGrant } from "./plugin/paidAuthorization";
import { selectDeviceSection } from "./app/deviceSections";
import { MainTabsView } from "./pages/MainTabsView";
import { SettingsSubPages } from "./pages/SettingsSubPages";
import { PaidAndPhotoPages } from "./pages/PaidAndPhotoPages";
import { MarketDetailPage } from "./pages/MarketDetailPage";
import { AboutPages } from "./pages/AboutPages";
import { localCheckState, localTitle, freeDialId } from "./app/localInstall";
import { checkLocalTargets, moduleName } from "./app/localTargets";
import { installIssue, missingPurchase, purchaseIssue, rebootNotice, translatedInstallMessage, unknownInstall } from "./app/installIssues";
import { useHighRiskConfirmation } from "./app/useHighRiskConfirmation";
import { AppOverlays } from "./components/AppOverlays";
import { ResourceHistorySheet, type HistoryRequest } from "./components/ResourceHistory";
import { AppUpdateSheet } from "./components/AppUpdateSheet";
import {
  buildBundledResourcesPlan,
  bundledDeviceInstallRollback,
  cancelCanopusQueueTask,
  cleanupStagedExternalFile,
  clearTwoStageProgress,
  getTwoStageInstallState,
  subscribeTwoStageInstallState,
  completeQueuedCanopusCompanionInstall,
  clearStandalonePluginQueueState,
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
  getPluginReadyState,
  getPluginSyncState,
  hasRealEntityPackage,
  initPluginFrontBridge,
  installExtensionQueue,
  permissionRequestQueue,
  isPlaceholderPluginVariantId,
  isPurePluginDeliveryProduct,
  matchInstallExtensionPlugins,
  normalizeResourcePluginExt,
  phase4InstallOverlayStore,
  PluginDetailPage,
  PluginHostOverlays,
  PluginManagePage,
  PluginRunPage,
  resolveCanopusExactFirmwares,
  setPluginClientAppVersion,
  startTwoStageProgress,
  subscribeExternalFileOpenEvents,
  subscribePluginQueueTaskEvents,
  subscribePluginReadyState,
  syncPluginUpdatesAndKillSwitch,
  updateTwoStageProgress,
  validateBundledPluginHealth,
  waitForPluginQueueTask,
  type BundledInstallNodeResult,
  type InstalledPluginInfo,
  type ResourcePluginExt,
  type ResourcePluginInstallConfig,
} from "./plugin";
import { readMandatoryUpdate, rememberMandatoryUpdate } from "./app/updateStorage";
import { deferUpdatePrompt } from "./app/updatePolicy";

const VideoWatchface = lazy(() => import("./VideoWatchface"));
import PhotoTrialPage from "./pages/PhotoTrialPage";
const DepthWatchface = lazy(() => import("./DepthWatchface"));
const DialEditorPage = lazy(() => import("./pages/DialEditorPage").then(module => ({ default: module.DialEditorPage })));
const WallpaperGenPage = lazy(() => import("./pages/WallpaperGenPage").then(module => ({ default: module.WallpaperGenPage })));

const agreementVersion = "2026-12-22-r2";
const CONNECT_SOFT_TIMEOUT_HINT = "连接未完成，请在手环上进入「连接新手机」后重试";
const QUICKAPP_LIMIT_TITLE = "快应用安装数量已达上限";
const MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN =
  "未能获取下载凭证，下载还没开始。请点「一键智能排查」并把排查码发给盘坊技术支持";

import { usePluginInstallSheet } from "./plugin/usePluginInstallSheet";
import { useRequiredPlugin } from "./plugin/useRequiredPlugin";
import { indexAppRequirements, linkKey, readLink, writeLink, type AppRequirement, type PluginLink } from "./plugin/requiredPlugin";
import DeviceDetailPage, { useDeviceStorage } from "./pages/DeviceDetailPage";

function useAppController() {
  // 启动时读一次上次退出时的界面态：页面栈 + 账号资料 / 设备 / 表盘列表 / 编辑中的表盘
  const [boot] = useState(() => {
    const saved = readPersistedUi();
    const stack = sanitizeBootStack(saved);
    const top = parseRoute(stack[stack.length - 1]);
    return {
      saved,
      stack,
      step: top.step,
      tab: top.tab,
      profile: saved?.profile ?? null,
      device: saved?.device ?? null,
      dials: saved?.device ? saved.dials ?? [] : [],
      deviceSnapshot: saved?.device ? readDeviceSnapshot(saved.device.id) : undefined,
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
  const [selectedDevice, setSelectedDevice] = useState<DeviceItem>(boot.device ?? MOCK_DEVICES[0]);
  /** 反复断连弹窗：记住这次要重连的地址（事件回调里读最新 selectedDevice） */
  const [flapRescueOpen, setFlapRescueOpen] = useState(false);
  const [flapRescueAddr, setFlapRescueAddr] = useState<string | null>(null);
  const selectedDeviceRef = useRef(selectedDevice);
  selectedDeviceRef.current = selectedDevice;
  const [isDeviceDrawerOpen, setIsDeviceDrawerOpen] = useState(false);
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
    if ((currentStep !== "settings_device" && currentStep !== "device_detail") || deviceVendor() !== "vivo" || !isDeviceConnected) {
      setVivoBindState(null);
      return;
    }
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
  const pendingConnect = useRef<{ addr: string; requestId?: string } | null>(null);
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
  /**
   * 连接/扫描失败时**唯一的屏幕提示**（技术细节只进 console，长文与 MAC 不上屏）。
   * 手环不在「连接新手机」模式时后端各种失败原因都会归结到这一句可操作的话上。
   */
  const CONNECT_HINT = "请在设备上打开「设置 → 系统管理 → 连接新手机」，进入该模式后才能扫描到设备";
  const AUTHKEY_SYNC_HINT = "恢复出厂设置、换账号或重新绑定后，手表密钥会更新。请核对盘坊登录的是否为小米运动健康同一个小米账号，在小米运动健康重新绑定并同步后，再点「同步设备」或「切换小米账号」。";
  const AUTHKEY_MISSING_HINT = `缺少设备密钥。${AUTHKEY_SYNC_HINT}`;
  const AUTHKEY_INVALID_HINT = `设备密钥格式有误。${AUTHKEY_SYNC_HINT}`;
  const AUTHKEY_DEVICE_MISSING_HINT = "当前小米账号列表里找不到这台设备，请核对是否登录了与小米运动健康相同的小米账号（必要时点「切换小米账号」），重新绑定并同步后再导入设备。";
  const authkeyPreflightHint = (raw: string): string | null => {
    if (raw.startsWith("AUTHKEY_HMAC_MISMATCH:") || /auth\s*hmac\s*mismatch/i.test(raw)) return AUTHKEY_SYNC_HINT;
    if (raw.startsWith("AUTHKEY_MISSING:")) return AUTHKEY_MISSING_HINT;
    if (raw.startsWith("AUTHKEY_INVALID:")) return AUTHKEY_INVALID_HINT;
    return null;
  };
  const isValidAuthkey = (key: string) => key.length === 32 && !/[^0-9a-f]/i.test(key);
  const cloudRefreshFailure = (error: unknown) => {
    const message = String(error);
    if (message.startsWith("XIAOMI_SESSION_MISSING:")) return "session_missing";
    if (message.startsWith("XIAOMI_SESSION_EXPIRED:")) return "session_expired";
    if (message.startsWith("XIAOMI_NETWORK_FAILED:")) return "network_failed";
    return "cloud_refresh_failed";
  };
  const findCloudDevice = (devices: CloudDevice[], addr: string) => {
    const mac = normalizeMac(addr);
    return devices.find(d => d.mac && normalizeMac(d.mac) === mac);
  };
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
   * 连接失败时上屏的**一句操作指引**（按原因给，不再一律「请进连接新手机」）：
   * 超时 / 没发现设备 / 认证没通过，这三种情况用户要做的事不一样。
   * 技术细节（MAC、后端原文、堆栈）仍然只进 console 与后台打点。
   */
  const connectHintFor = (raw: string, brand: "xiaomi" | "vivo"): string => {
    const authkeyHint = brand === "xiaomi" ? authkeyPreflightHint(raw) : null;
    if (authkeyHint) return authkeyHint;
    if (brand === "xiaomi" && (raw.includes("invalid authkey hex len") || raw.includes("invalid authkey non-hex char"))) {
      return AUTHKEY_INVALID_HINT;
    }
    const holder = brand === "vivo" ? "vivo 健康" : "小米运动健康";
    const word = brand === "vivo" ? "手表" : "手环";
    if (raw.includes("BT_ADAPTER_OFF") || raw.includes("手机蓝牙未开启")) {
      return "手机蓝牙未开启，请先打开蓝牙后再试";
    }
    if (raw.includes("BT_PERMISSION_DENIED")) {
      return "缺少「附近的设备」蓝牙权限，请在系统设置中允许后重试";
    }
    if (raw.includes("BT_BAD_ADDRESS")) {
      return "设备蓝牙地址异常，请重新同步设备列表后再试";
    }
    if (raw.includes("AUTH_HMAC_MISMATCH")) {
      return AUTHKEY_SYNC_HINT;
    }
    if (/\bAUTH_RESPONSE_TIMEOUT\b/i.test(raw)) {
      return `蓝牙已连上，但${word}没有回应认证请求。请重启${word}，回到「连接新手机」界面后再试`;
    }
    if (/\bAUTH_DEVICE_REJECTED\b|device rejected authentication/i.test(raw)) {
      const subcode = raw.match(/(?:设备回码|account error)\s*(\d+)\b/i)?.[1];
      return `${word}拒绝了本次认证${subcode ? `（错误码 ${subcode}）` : ""}。请在${holder}中确认绑定的是这台设备，同步设备后再试`;
    }
    if (raw.includes("PROTO_HELLO_WRITE_FAILED")) {
      return `已连上蓝牙但握手包发送失败，请关闭${holder}并重启${word}后重试`;
    }
    if (/\bGATT_SERVICE_MISSING\b/i.test(raw)) {
      return `蓝牙已连上，但没有找到${word}的兼容服务。请重新进入「连接新手机」后重试，仍失败时检查${word}系统更新`;
    }
    if (/\bGATT_(?:SERVICE_DISCOVERY|DISCOVERY)_(?:FAILED|TIMEOUT)\b|\bGATT_CONNECT_FAILED:\s*discovery\b/i.test(raw)) {
      return `蓝牙已连上，但未能读取${word}的蓝牙服务。请关闭手机蓝牙再打开，让${word}停在「连接新手机」界面后重试`;
    }
    if (/\bGATT_SUBSCRIBE_FAILED\b/i.test(raw)) {
      return `蓝牙已连上，但手机未能接收${word}的蓝牙通知。请重启手机蓝牙，让${word}回到「连接新手机」界面后重试`;
    }
    if (/\bGATT_CONNECT_FAILED\b/i.test(raw)) {
      return `手机未能与${word}建立低功耗蓝牙连接。请将设备靠近手机，让它停在「连接新手机」界面后重试`;
    }
    if (/\bRFCOMM_CONNECT_DEADLINE\b|没有和手环建立 SPP 通道/i.test(raw)) {
      return `建立蓝牙连接超时，请让${word}停在「连接新手机」界面，并确认它没有连着其他手机后重试`;
    }
    if (/\bRFCOMM_(?:CANDIDATES_EXHAUSTED|SOCKET_CREATE_FAILED)\b|无法建立手环 SPP 蓝牙通道/i.test(raw)) {
      return `手机未能与${word}建立经典蓝牙连接，请让${word}停在「连接新手机」界面，并确认它没有连着其他手机后重试`;
    }
    if (/\bAUTH_LINK_DROPPED\b/i.test(raw) || /\bLINK_DROPPED\b.*(?:认证|已连上蓝牙但连接很快断开)/i.test(raw)) {
      return `蓝牙在认证期间断开。请把${word}靠近手机，退出${holder}后回到「连接新手机」界面再试`;
    }
    if (
      raw.startsWith("BT_LINK_UNSTABLE:") ||
      raw === "session-not-ready" ||
      /LINK_DROPPED|蓝牙已断开|蓝牙通道断开|连接很快断开|连接已断开|连接未稳定|socket closed|broken pipe|connection reset|disconnected|channel closed/i.test(raw)
    ) {
      return `蓝牙连接未能保持，请把${word}靠近手机，确认它没有连着其他手机后再试`;
    }
    // vivo 的绑定信息问题要原样告诉用户：这不是「没进连接模式」，而是手表绑在别的手机上
    if (
      brand === "vivo" && (
        raw.includes("绑定信息") ||
        raw.includes("openId") ||
        raw.includes("openid") ||
        raw.includes("握手")
      )
    ) {
      return "手表的绑定信息和本机对不上。请先用「vivo 健康」正常绑定这台手表，退出 vivo 健康后再回来连接";
    }
    if (raw.includes("认证") || raw.includes("创建设备")) {
      return "已连上蓝牙但手环认证没通过，请重启手环后重新进入「连接新手机」再试";
    }
    if (raw.includes("未发现") || raw.includes("device not found") || raw.includes("Invalid MAC")) {
      return "没发现这台手环，请确认它停在「连接新手机」界面，并且已允许「附近的设备」权限";
    }
    if (
      raw.includes("超时") ||
      raw.includes("timeout") ||
      raw.includes("没有接受连接") ||
      raw.includes("target rejected")
    ) {
      // 占用蓝牙的官方 App 跟品牌走：vivo 用户被「小米运动健康」这句会看懵
      return `连接超时：${word}没有回应，请确认它没被别的手机或${holder}占用`;
    }
    return CONNECT_HINT;
  };

  /**
   * 失败打点：把「哪一步失败了、后端原话是什么」送给开发者后台（管理页「客户端诊断」）。
   * 屏幕上的文案完全不变（仍是 humanize 那句），这里只是让卖家第一次能看见失败——
   * 以前这类信号只进这台手机的 console，卖家那边什么都收不到。
   * 只发排障字段（步骤/错误码/原始错误/机型），不含账号、不含表盘内容；发不出去就算了。
   */
  const diagReport = (step: string, code: string, message: string, model?: string | null, info?: boolean) => {
    try {
      void invoke?.("diag_report", {
        step,
        code,
        message: String(message).slice(0, 400),
        // vivo 设备通常没有独立 model，只有用户可见的设备名（如「iQOO WATCH GT2 276」）；
        // 打点时退到 name，否则安装失败事件里 device_model 永远是空，排障只能靠猜。
        deviceModel: model === undefined ? connected.current.model ?? connected.current.name ?? null : model,
        info,
      })?.catch(() => {});
    } catch {
      /* 上报绝不能影响主流程 */
    }
  };

  /** 原生命令返回前保留忙碌状态，进度停顿只更新等待提示。 */
  const INSTALL_STALL_MS = 35000;
  const installBeat = useRef(0);
  const [installStallCanCancel, setInstallStallCanCancel] = useState(false);
  const [installWaitStatus, setInstallWaitStatus] = useState<string | null>(null);
  const installStallCancelRef = useRef<(() => void) | null>(null);
  const [resourceQueue, setResourceQueue] = useState<"queued" | "running" | null>(null);
  const activeResourceTask = useRef<string | null>(null);
  const [cancelingResource, setCancelingResource] = useState(false);
  const cancelResource = async () => {
    const id = activeResourceTask.current;
    if (!invoke || !id || resourceQueue !== "queued" || cancelingResource) return;
    setCancelingResource(true);
    try {
      await cancelCanopusQueueTask(id, invoke);
    } catch {
      // 排队与开始写入可能恰好同时发生，由状态查询校正。
      if (activeResourceTask.current === id) setResourceQueue("running");
    } finally { setCancelingResource(false); }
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

  /**
   * 错误上屏一律只给「一句人话」——后端原始错误（含 Rust 文件路径 / MAC / 内部术语）只进 console。
   * （用户定的铁律：报错只给一句操作指引，技术细节只进 console。细节同时进开发者后台。）
   * 第二参数 `step` 只用于失败打点，不影响屏幕文案。
   */
  const humanize = (err: unknown, step?: string, xiaomiQuickApp = false): string => {
    const raw = String(err);
    if (step?.startsWith("install") || step === "pick_file") {
      const translated = purchaseIssue(err, paidAfdianBound) || translatedInstallMessage(err);
      if (translated) return translated;
      const issue = installIssue(err);
      if (issue) return issue.reason;
    }
    // HTTP 状态码只在首行报错里认：后面是调用栈，行号里也会出现 401
    const head = raw.split("\n")[0];
    if (/\bCANCELLED_BY_USER\b|(?:^|[:：])\s*cancelled\b|已取消安装/i.test(head)) {
      return "已取消本次安装";
    }
    const massPrepare = /mass data prepare was not ready(?:\s*\(([^,)]+))?/i.exec(raw);
    const prepareStatus = massPrepare ? massPrepare[1]?.trim() ?? "" : raw;
    console.error("[err]", raw);
    let code = "other";
    let msg = "操作失败，请重试";
    const authorizeFailure = /^market_download_authorize_(timeout|connect|unknown):/.exec(head);
    const batteryWarning = /手环电量较低（当前 \d+%），为避免安装中断请先充电至 \d+% 以上再试/.exec(head);
    const storageWarning = /手环剩余空间不足（约 [\d.]+ [KM]B，该原生应用需要约 [\d.]+ [KM]B），请先在管理页删除不需要的表盘再试/.exec(head);
    if (head.includes("trial_quota_exceeded")) {
      code = "trial_quota_exceeded";
      msg = "今天的试用名额已用完，已试用的作品仍可重装";
    } else if (head.includes("试用版已更新")) {
      code = "trial_changed";
      msg = "试用版已更新，请返回详情页重新选择";
    } else if (head.includes("client_upgrade_required")) {
      code = "client_upgrade_required";
      msg = "请更新盘坊后再安装";
    } else if (authorizeFailure) {
      const reason = authorizeFailure[1];
      code = `market_download_authorize_${reason}`;
      if (reason === "timeout") {
        msg = "获取下载凭证超时，下载还没开始。请稍等片刻后再试一次";
      } else if (reason === "connect") {
        msg = "连不上盘坊下载服务，下载还没开始。请切换手机网络后再试一次";
      } else {
        msg = MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN;
      }
    } else if (raw.startsWith("旧表盘已从手表卸载。") || raw.startsWith("请在手表上确认旧表盘是否仍在。")) {
      code = "dial_replacement_interrupted";
      msg = head;
    } else if (raw.startsWith("本地成品已损坏并清理")) {
      code = "dial_local_archive_corrupt";
      msg = head;
    } else if (batteryWarning) {
      code = "low_battery";
      msg = batteryWarning[0];
    } else if (storageWarning) {
      code = "low_storage";
      msg = storageWarning[0];
    } else if (step?.startsWith("install") && /^(?:安装失败：)?(?:设备未返回信息|设备响应超时)/.test(head)) {
      code = "device_unresponsive";
      msg = "设备没有及时响应，请把设备放在手机旁边，确认已连接后再试一次";
    } else if (/\bExceedQuantityLimit\b/i.test(prepareStatus)) {
      code = "dial_limit";
      msg = xiaomiQuickApp ? QUICKAPP_LIMIT_TITLE : "手环里的表盘或快应用已达数量上限，请先卸载几个不需要的再安装";
    } else if (/\bLowStorage\b/i.test(prepareStatus)) {
      code = "low_storage";
      msg = "手环提示存储空间不足，请先清理不需要的表盘或快应用再安装";
    } else if (/\bLowBattery\b/i.test(prepareStatus)) {
      code = "low_battery";
      msg = "手环电量过低，请先充电再安装";
    } else if (
      raw.includes("device_mismatch") ||
      raw.includes("该包体不适配当前设备型号") ||
      raw.includes("原生应用包体不适配当前设备型号") ||
      raw.includes("该快应用仅支持适配的小米设备")
    ) {
      code = "device_mismatch";
      msg = "这个资源不适配当前设备，请核对设备型号并选择对应版本";
    } else if (raw.includes("设备型号或固件已变化")) {
      code = "device_mismatch";
      msg = "当前设备型号或固件已变化，请核对设备并重新选择适配版本";
    } else if (raw.includes("firmware_mismatch") || raw.includes("该包体要求精确匹配设备固件版本")) {
      code = "firmware_mismatch";
      msg = "这个资源不适配当前设备固件版本，请核对固件版本并选择对应版本";
    } else if (massPrepare && prepareStatus.toLowerCase() === "busy") {
      code = "busy";
      msg = "手环正忙，请等 10～30 秒再安装，仍提示忙时请重启手环并重新连接";
    } else if (massPrepare) {
      switch (prepareStatus.toLowerCase()) {
        case "downgrade":
          code = "quickapp_install";
          msg = "手环里已有更高或相同版本，请先在「设备管理」里卸载旧版再安装";
          break;
        case "duplicated":
          code = "quickapp_install";
          msg = "手环里已有相同安装包或残留记录，请在「设备管理」里卸载旧版，或重启手环后再试";
          break;
        case "opnotsupport":
          code = "not_support";
          msg = "手环不支持安装这份文件";
          break;
        case "failed":
          code = xiaomiQuickApp ? "quickapp_prepare_failed" : "device_prepare_not_ready";
          msg = xiaomiQuickApp
            ? "手环还没开始接收快应用。请先等手环回到表盘，重启手环并重新连接后再试一次。仍然失败可点「一键智能排查」"
            : "手环暂时收不了文件，可能还在处理上一次安装。请等 10～30 秒或重启手环后再试，先别频繁点重试";
          break;
        default:
          code = "device_prepare_not_ready";
          msg = "手环暂时收不了文件，可能还在处理上一次安装。请等 10～30 秒或重启手环后再试，先别频繁点重试";
      }
    } else if (
      /\b401\b/.test(head) ||
      raw.includes("登录已过期") ||
      /auth[ _-]?token|access_token/i.test(raw)
    ) {
      // 只认明确的鉴权过期；普通传输里的 token/超时不能再冒充登录失效
      code = "token";
      msg = "登录已过期，请重新绑定";
    } else if (raw.includes("NOT_BOUND")) {
      code = "not_bound";
      msg = "请先绑定爱发电";
    } else if (raw.includes("wearable_limit")) {
      code = "wearable_limit";
      msg = "该资源已绑定其他手环或手表，换绑请联系盘坊技术支持";
    } else if (raw.includes("wearable_model_mismatch") || raw.includes("该资源已绑定其他机型穿戴设备")) {
      code = "wearable_model_mismatch";
      msg = "该资源已绑定其他机型穿戴设备，换绑请联系盘坊技术支持";
    } else if (raw.includes("wearable_required")) {
      code = "wearable_required";
      msg = "未读取到穿戴设备序列号，请更新盘坊并重新连接，仍失败请联系技术支持";
    } else if (raw.includes("wearable_review")) {
      code = "wearable_review";
      msg = "新增穿戴设备需要复核，请联系盘坊技术支持";
    } else if (raw.includes("buyer_mismatch")) {
      code = "buyer_mismatch";
      msg = "请登录购买订单时使用的爱发电账号，跨账号合并请联系技术支持";
    } else if (raw.includes("device_limit")) {
      code = "device_limit";
      msg = "请更新盘坊并连接原穿戴设备，仍无法安装请联系技术支持";
    } else if (purchaseIssue(raw, paidAfdianBound)) {
      code = "not_licensed";
      msg = purchaseIssue(raw, paidAfdianBound)!;
    } else if (/\bdownload_burst_limited\b/i.test(head)) {
      code = "download_burst_limited";
      msg = "下载请求过于频繁，请等约 1 分钟再试";
    } else if (/\bdownload_rate_limited\b|下载请求过于频繁|下载次数(?:过多|已达上限)/i.test(head)) {
      code = "download_rate_limited";
      msg = "请求过于频繁，请稍后再试";
    } else if (/\bHTTP(?:[_\s-]*status)?\s*[:=]?\s*429\b|\b429\s+too\s+many\s+requests\b|^(?:Error:\s*)?429\b/i.test(head)) {
      code = "http_429";
      msg = "请求过于频繁，请稍后再试";
    } else if (raw.includes("face_offline") || raw.includes("这个表盘已下架")) {
      code = "face_offline";
      msg = "这个表盘已经下架了，看看别的吧";
    } else if (raw.includes("快应用文件不完整")) {
      code = "quickapp_invalid";
      msg = "这个快应用文件不完整，请重新下载后再试";
    } else if (raw.includes("不是有效的 vivo 快应用包")) {
      code = "quickapp_invalid";
      msg = "这个安装包文件不是有效的 vivo 快应用，请重新下载后再试";
    } else if (raw.includes("不是 vivo 的快应用")) {
      code = "quickapp_invalid";
      msg = "这个文件不能装到 vivo 手表，请确认是 vivo 的表盘或快应用";
    } else if (raw.includes("这是 vivo 手表")) {
      // 连着小米却拿了 vivo 的表盘/快应用
      code = "wrong_vendor";
      msg = "这是 vivo 手表的文件，请先连接 vivo 手表";
    } else if (raw.includes("vivo quick-app v1 install rejected")) {
      // vivo 手表拒绝安装（签名/版本/包体不适配）
      code = "quickapp_install";
      msg = "手表没有通过这个快应用，请换一个适配你设备的文件";
    } else if (raw.includes("third-party app install failed")) {
      // 通用失败只调整用户指引，诊断仍按原错误码和原文上报。
      code = "quickapp_install";
      msg = raw.includes("VerifyFailed")
        ? "手环没有通过这个快应用的校验，请换一个适配你设备的文件"
        : "手环返回安装失败。请先在「设备管理」核对应用版本和剩余空间，确认机型适配后再试。仍然失败可点「一键智能排查」";
    } else if (raw.includes("watchface install failed: InstallFailed")) {
      // 手环收完包之后自己判定的安装失败（安装结果码 1）：传输没问题，
      // 多数是表盘/存储满了，或者这份包和手环固件不匹配。原样重试同一张意义不大。
      code = "dial_install_failed";
      msg = "手环拒绝了这张表盘：表盘或存储可能已满，也可能这张表和手环的系统版本不匹配。先删掉几个不用的表盘再试";
    } else if (raw.includes("watchface install failed: VerifyFailed")) {
      // 结果码 0：手环校验没通过，常见是文件没下完整
      code = "dial_verify_failed";
      msg = "手环没通过这张表盘的校验，多半是文件没下完整，重新下载一次再装";
    } else if (/timed[ _]out[ _]waiting[ _]for[ _]install[ _]prepare[ _]response|prepare response channel closed/i.test(head)) {
      code = "device_prepare_no_response";
      msg = "手环没有回复安装准备请求，请将设备靠近手机，确认连接后再安装";
    } else if (step?.startsWith("install") && /^(?:安装失败：)?Transport send failed: (?:Disconnected|Io\("LINK_DROPPED:)/.test(head)) {
      code = "install_preflight_disconnected";
      msg = "安装准备时设备已断开，请重新连接后再安装";
    } else if (step === "install_local" && /^(?:安装失败：)?invalid watchface id(?:\s|$)/.test(head)) {
      code = "invalid_watchface_id";
      msg = "无法识别这个表盘文件，请重新选择适配当前机型的完整文件";
    } else if (/install connection interrupted|dial_transfer_lost/i.test(head) ||
      (/failed to send MASS payload/i.test(head) && /\b(?:LINK_DROPPED|Disconnected|socket closed|broken pipe|connection reset)\b/i.test(head))) {
      code = "dial_transfer_lost";
      msg = "安装时连接中断，请将设备靠近手机，重新连接后再安装";
    } else if (/install result message missing|timed[ _]out[ _]waiting[ _]for[ _]install[ _]result/i.test(head)) {
      code = "dial_no_result";
      msg = "等待安装结果超时，请先在手表上确认是否已装好，再决定是否重试";
    } else if (raw.includes("手表剩余空间不足")) {
      // 后端预检已经算好「约 X MB / 需要约 Y MB」，直接把这句给用户，别再套一层「操作失败」
      code = "low_storage";
      msg = raw.split("\n")[0].trim();
    } else if (
      raw.includes("删除手表上的旧表盘失败") ||
      raw.includes("手表上只有这张表盘") ||
      raw.includes("切换手表当前表盘失败") ||
      raw.includes("切换表盘后没能刷新")
    ) {
      // 同 ID 先删后装失败：按后端原因给一句能照做的提示
      code = "vivo_uninstall_failed";
      msg = raw.includes("手表上只有这张表盘")
        ? "手表上只有这张表盘，无法删除当前表盘；请先在手表上切到别的表盘再回来重试"
        : raw.includes("切换手表当前表盘失败")
          ? "切换手表当前表盘失败，请先在手表上切到别的表盘再回来重试"
          : raw.includes("切换表盘后没能刷新")
            ? "切换表盘后没能刷新手表列表，请重试"
            : "删除手表上的旧表盘失败，请先在手表上手动删除它再重新安装";
    } else if (raw.includes("vivo dial install rejected by watch: code=5")) {
      // App 已经先删同 ID 再装，仍被拒就多半是空间不足或旧表盘没删干净
      code = "vivo_dial_rejected";
      msg = "手表拒绝了这张表盘（可能空间不足或旧表盘没删干净），请先在手表上删除这张表盘再试";
    } else if (raw.includes("安装未确认")) {
      // vivo 大包超时：后端已经查过手表列表，但没收到安装结果。
      // 半成品表盘会让手表在切换时崩掉，所以先让用户重启，别去点它。
      code = "vivo_dial_unconfirmed";
      msg = "安装未确认：请先重启手表，暂时不要切换表盘，确认表盘列表稳定后再试";
    } else if (
      raw.includes("Vivo dial install response not received") ||
      raw.includes("Vivo set-current dial response not received")
    ) {
      // 大包 + 手表忙/BLE 掉线时回包会丢；后端会先核实是否其实已经装上
      code = "vivo_dial_timeout";
      msg = "手表没有及时响应（可能空间不足或正在安装），请重启手表、删掉不用的表盘后再试";
    } else if (raw.includes("Downgrade")) {
      code = "downgrade";
      msg = "设备已有同款表盘，请先在管理页卸载后再安装";
    } else if (raw.includes("Duplicated")) {
      code = "duplicated";
      msg = "手环上已有同名表盘，请先卸载再装";
    } else if (raw.includes("OpNotSupport")) {
      code = "not_support";
      msg = "手环不支持安装这份文件";
    } else if (/prepare failed with status:\s*busy\b/i.test(raw)) {
      code = "busy";
      msg = "手环正忙，请等 10～30 秒再安装，仍提示忙时请重启手环并重新连接";
    } else if (raw.includes("相框素材还没下载好")) {
      code = "gen_asset";
      msg = "相框素材还没下载好，请连网重开一次";
    } else if (raw.includes("方案读不出来") || raw.includes("方案不合法")) {
      code = "gen_config";
      msg = "这个表盘的壁纸方案有问题，请稍后再试";
    } else if (raw.includes("照片解码失败") || raw.includes("照片读不出来")) {
      // 后端解码不了这张图（HEIC/GIF 等）：别让用户只看到「操作失败，请重试」
      code = "photo_format";
      msg = "这张照片格式不支持，请换一张 JPG、PNG 或 WebP 照片";
    } else if (raw.includes("停滞")) {
      code = "stalled";
      msg = "安装进度长时间没有更新，请先在手表上确认安装结果";
    } else if (head.includes("连接已断开")) {
      // 掉线自动重连（连接总管）期间的操作失败：正在重连，稍后重试即可
      code = "link_lost";
      msg = "手环连接已断开，正在自动重连，请稍后重试";
    } else if (
      /timeout|timed out|超时/i.test(head) &&
      /\b(?:http|https|fetch|api|request)\b|请求|下载/i.test(head)
    ) {
      // 网络请求超时（接口、下载）：跟蓝牙链路无关，别让用户去重连手环
      code = "network_timeout";
      msg = "网络请求超时，请检查网络后重试";
    } else if (/\b(?:Disconnected|LINK_DROPPED|socket closed|broken pipe)\b|未连接|蓝牙(?:已|通道)?断开|(?:设备|手环|手表)已断开/i.test(head)) {
      code = "disconnected";
      msg = "手环连接已断开，请重连后再试";
    } else if (/timeout|timed out|超时/i.test(head)) {
      code = "operation_timeout";
      msg = "操作超时，请稍后再试";
    } else if (raw.includes("安装包校验失败")) {
      code = "update_checksum";
      msg = "安装包下载不完整，请重试";
    } else if (raw.includes("连不上更新服务器")) {
      // 检查更新阶段的网络失败：不能说「下载失败」（用户点的是检查）
      code = "update_check_net";
      msg = "连不上更新服务器，请检查网络后重试";
    } else if (raw.includes("下载安装包失败")) {
      code = "update_download";
      msg = "下载失败，请检查网络后重试";
    } else if (raw.includes("NEED_INSTALL_PERMISSION")) {
      code = "update_permission";
      msg = "请先允许盘坊安装应用，然后回来再点一次更新";
    } else if (raw.includes("APK_SIGNATURE_MISMATCH") || raw.includes("签名或包名校验不通过")) {
      // 手机上的盘坊不是官方安装包（老密钥、测试包或改版）→ 系统不允许覆盖安装。
      // 重试多少遍都没用，只能卸载重装，所以别让它落到「操作失败，请重试」。
      code = "update_signature";
      msg = "这个更新包装不上：手机上的盘坊和官方包不一致，请卸载后重新安装";
    } else if (raw.includes("更新服务正忙")) {
      code = "update_busy";
      msg = "更新服务正忙，请稍后重试";
    } else if (raw.includes("更新服务器返回 HTTP")) {
      code = "update_http";
      msg = "更新服务暂时不可用，请稍后重试";
    } else if (raw.includes("更新信息解析失败")) {
      code = "update_parse";
      msg = "更新信息读取失败，请稍后重试";
    } else if (raw.includes("error sending request") || raw.includes("error decoding response body")) {
      // 传输层偶发失败（DNS/连接/TLS 抖动；本 App 每次调用都新建连接，更易撞上）——重试通常就好
      code = "network";
      msg = "网络不太稳定，请重试";
    }
    // 拆包安装失败时保留「第 N/M 个表盘」上下文（一句话说清是哪一包失败）
    const pkg = xiaomiQuickApp ? null : raw.match(/第 \d+\/\d+ 个表盘/);
    if (step) diagReport(step, code, raw);
    return pkg ? `${pkg[0]}安装失败：${msg}` : msg;
  };

  /**
   * 登录表单失败：后端给的中文提示可以原样上屏（「账号或密码不正确」这类能照做）；
   * anyhow 链 / 英文传输错误只给人话 —— 与 humanize 同一条铁律。
   */
  const loginMessage = (err: unknown): string => {
    const raw = String(err);
    console.error("[login]", raw);
    const first = raw.split("\n")[0].trim();
    const human =
      /[\u4e00-\u9fa5]/.test(first) && first.length <= 30 && !/error|caused by|https?:|url/i.test(first);
    // 同一件事（密码不对）会分别从两条路进来：模块直接给中文，或者只给 70016 的英文原文。
    // 两句话统一成一句，别让买家看到两种说法。
    if (human) return /用户名或密码错误/.test(first) ? "账号或密码不正确，请确认后重试" : first;
    // 小米把「账号或密码不对」回成 code=70016 + 一个固定的 _sign，账号模块认不出是密码问题，
    // 只报「credential challenge again」。这句原文会被下面兜底成「请登录您的小米账号」——
    // 买家明明正在登录，看起来就像点了没反应（2026-10-30 线上集中出现）。
    if (/70016|credential challenge/i.test(raw)) {
      return "账号或密码不正确，请确认后重试";
    }
    // 连续几次不对后小米会改要人机验证码（87001 / manMachine）：App 里没有输验证码的地方，
    // 只能让买家先去官方渠道把账号密码确认好。
    if (/87001|manMachine|验证码输入错误/i.test(raw)) {
      return "小米要求人机验证，请稍后再试或先重置密码";
    }
    if (/error sending request|error decoding|timeout|dns|connect/i.test(raw)) {
      return "网络不太好，请检查网络后重试";
    }
    return "请登录您的小米账号";
  };
  /** 每次点击至少让转圈显示这么久：否则「点不动」和「秒失败」在屏幕上看不出区别（排查困难） */
  const MIN_SPIN_MS = 400;
  /** 浮窗与底栏（Tab 栏/编辑页应用栏/裁剪页面板）的固定间距（px） */
  const TOAST_GAP = 16;

  const [activeTab, setActiveTab] = useState<TabKey>(boot.tab);
  /**
   * 全局浮窗：success=绿勾（操作完成）；info=蓝色提示（下一步怎么做）；
   * error=红叉（失败/拒绝）。
   */
  const [toast, setToast] = useState<{ msg: string; kind: "success" | "info" | "error" } | null>(null);
  /** 当前提示条的自动关闭定时器：每次新提示先清旧的，避免连续 Toast 互相掐灭 */
  const toastTimerRef = useRef<number | null>(null);
  /** 当前页面底栏高度（px）：浮窗据此定位，与底栏保持固定间距 */
  const [bottomBarH, setBottomBarH] = useState(0);

  // 页面切换后测量底栏（data-pf-bottombar）高度：底栏低浮窗就低、底栏高浮窗跟着抬，
  // 两者间距恒定（TOAST_GAP）。无底栏页面按 80px 的基础位置显示。
  useEffect(() => {
    const measure = () => {
      const el = document.querySelector("[data-pf-bottombar]");
      setBottomBarH(el ? Math.round(el.getBoundingClientRect().height) : 0);
    };
    measure();
    const t = window.setTimeout(measure, 120); // 等页面进场动画/布局稳定后复测一次
    return () => window.clearTimeout(t);
  }, [currentStep, activeTab]);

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
  const paidSessionRevision = useRef(0);
  const paidUnbinding = useRef(false);
  const paidListForeground = useRef<number | null>(null);
  const [bootBucket] = useState(() => marketCacheBucketKey({
    vendor: selectedDevice.brand === "vivo" ? "vivo" : "xiaomi",
    deviceId: selectedDevice.id,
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
  /** 正在等浏览器里完成授权时的会话号（null = 没在等） */
  const paidOauthState = useRef<string | null>(null);
  const pendingOauthPoll = useRef<Promise<unknown> | null>(null);
  const paidOauthTimer = useRef<number | null>(null);
  /**
   * 等待授权期间的授权页地址。
   * 系统浏览器没被唤起（部分机型、纯净模式、没设默认浏览器）时，用户可以把这条链接
   * 复制出来自己到浏览器里打开 —— 2026-11-05 买家反馈「卡在等待授权，跳不过去」。
   */
  const [paidOauthUrl, setPaidOauthUrl] = useState<string | null>(null);
  /** 刚点过复制：图标换成对勾，两秒后回退 */
  const [paidOauthCopied, setPaidOauthCopied] = useState(false);
  const [paidScreen, setPaidScreen] = useState<[number, number] | null>(null);
  /** 本机安装记录（纯本地读）：管理页把「设备上的表盘」对上资源、标「可更新」用 */
  const [paidInstalls, setPaidInstalls] = useState<PaidInstallRecord[]>([]);
  const [paidLoaded, setPaidLoaded] = useState(() => !!(paidSnapshot?.fullProducts && paidSnapshot.fullProducts.length > 0));
  /** 「暂不支持当前设备」折叠组：默认收起，别挤占首屏 */
  const [paidUnsupportedOpen, setPaidUnsupportedOpen] = useState(false);
  const [paidBusy, setPaidBusy] = useState(false);
  /** 等待授权时手动「立即检查」：只查一次，不销毁当前授权会话 */
  const [paidChecking, setPaidChecking] = useState(false);
  /** 付费安装失败后「重试安装」用：重试装的就是上次勾的那几个包体（fileIds=null = 整组装） */
  const paidTarget = useRef<{
    product: PaidProduct;
    variant: PaidVariant;
    fileIds: string[] | null;
    companionTakeover?: ResourcePluginInstallConfig;
  } | null>(null);
  /** 多包体安装前的「勾选包体」浮层：files = 该版本全部包体（顺序即表盘1..N），picked = 勾选状态 */
  const [installPicker, setInstallPicker] = useState<{
    product: PaidProduct;
    variant: PaidVariant;
    files: PaidFile[];
    picked: boolean[];
    /** true = 更新（默认只勾变化的包，未变的标「已是最新」）；false = 全新安装 */
    updateMode: boolean;
    /** 与 files 一一对应：normal / update / new / latest */
    status: ("normal" | "update" | "new" | "latest")[];
    companionTakeover?: ResourcePluginInstallConfig;
  } | null>(null);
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
  const customInstallTaskRef = useRef<{
    name: string;
    localFile?: boolean;
    nativeApp?: boolean;
    kind?: "watchface" | "quickapp" | "device" | "module" | "pack";
    run: () => Promise<void>;
    onSuccess?: () => void;
    errorMessage?: (err: unknown) => string;
  } | null>(null);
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
  /** 有更新的免费表盘数（集市 Tab 的小圆点 + 管理页标记用） */
  const [marketUpdateCount, setMarketUpdateCount] = useState(0);
  const [marketDetail, setMarketDetail] = useState<MarketFace | null>(null);
  /** 当前设备画布（认不出型号时为 null = 不过滤） */
  const [marketScreen, setMarketScreen] = useState<[number, number] | null>(
    () => bootMarketCache.faces?.screen ?? bootMarketCache.apps?.screen ?? null
  );
  const marketColumns = isDeviceConnected && marketScreen && marketScreen[0] === marketScreen[1] ? 2 : 3;
  /** 当前设备是不是小米手环 9 Pro（服务端判定后回传；用于把屏蔽项按钮置灰） */
  const [marketNinePro, setMarketNinePro] = useState(() => bootMarketCache.faces?.ninePro ?? false);
  /** 当前设备的 AstroBox 代号（如 xmrw5 = 红米手表 5）：与 face.blockModels 比对 */
  const [marketDeviceCode, setMarketDeviceCode] = useState<string | null>(
    () => bootMarketCache.faces?.deviceCode ?? null
  );
  /** 后台按型号屏蔽（红米手表 5 及 eSIM 等）：当前设备代号命中就不能装 */
  const marketBlockedForDevice = (face: MarketFace) =>
    matchesBlockedModel(face.blockModels, marketDeviceCode ?? xiaomiDeviceCode);
  /** 标签筛选（空数组 = 全部）；多选按交集过滤，付费/免费互斥 */
  useGrowth(!agreementNotice && statsOptIn, currentStep, activeTab, installSheetPhase, marketDeviceCode);
  const [marketSortRevision, setMarketSortRevision] = useState(0);
  const [marketTagsSelected, setMarketTagsSelected] = useState<string[]>([]);
  /** 标签菜单展开状态：标签多，收起来只占一行，展开后流式铺开 */
  const [marketTagMenu, setMarketTagMenu] = useState(false);
  /** 搜索框和筛选按钮这一行，用于定位筛选浮窗 */
  const marketTagWrapRef = useRef<HTMLDivElement | null>(null);
  /** 搜索框：按表盘名 / 标签关键字过滤（与标签筛选叠加） */
  const [marketQuery, setMarketQuery] = useState("");
  const [marketBannerIndex, setMarketBannerIndex] = useState(0);
  const marketBannerRef = useRef<HTMLDivElement | null>(null);
  /** 「我已购买」轻确认弹窗：未绑定爱发电时从详情页触发 */
  const [marketOwnedAsk, setMarketOwnedAsk] = useState(false);
  /** 原生应用安装前二次确认弹窗 */
  const [nativeInstallAsk, setNativeInstallAsk] = useState<{
    name: string;
    deviceLabel: string;
    firmwareVersion: string;
    pack?: boolean;
    module?: boolean;
    notice?: string;
    onConfirm: () => void;
  } | null>(null);
  /** 「刷新授权」进行中：按钮转「刷新中…」并禁用，避免连点 */
  const [marketOwnedRefreshing, setMarketOwnedRefreshing] = useState(false);
  const marketOwnedAskTitleId = useId();
  // —— 集市按用途分栏。非表盘作品共用一份目录 ——
  const [marketMode, setMarketMode] = useState<ResourcePurpose>("watchface");
  /** 切换分类前那一刻的滚动位置：切换后保持在这个位置（同一个页面，只是内容替换） */
  const marketSwitchScrollRef = useRef(0);
  /** 上一次的集市分类：识别「这次刷新是不是分类切换」，切换那次走静默刷新 */
  const marketModePrevRef = useRef<ResourcePurpose>("watchface");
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
  /** 快应用搜索词与表盘的 marketQuery 分开记 */
  const [marketAppQuery, setMarketAppQuery] = useState("");
  /** 快应用分类筛选（null = 全部；tags[0] 是服务端归好的 工具/游戏/其他） */
  const [marketAppCat, setMarketAppCat] = useState<string | null>(null);
  /** 快应用分类浮层展开状态 */
  const [marketAppCatMenu, setMarketAppCatMenu] = useState(false);
  /** 正在卸载的快应用资源 id：按钮显示「卸载中」并禁用，防连点 */
  const [uninstallingId, setUninstallingId] = useState<string | null>(null);
  /** 集市安装失败后「重试安装」用 */
  const marketTarget = useRef<{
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

  const closeMarketFilters = () => {
    setMarketTagMenu(false);
    setMarketAppCatMenu(false);
  };

  /**
   * 切换一个筛选标签：null = 清空全部；已选中则移除，未选中则加入。
   * 「付费 / 免费」是资源性质，互斥：选一个就自动取消另一个。
   */
  const toggleMarketTag = (tag: string | null) => {
    if (tag === null) {
      setMarketTagsSelected([]);
      return;
    }
    setMarketTagsSelected(prev => {
      if (prev.includes(tag)) return prev.filter(t => t !== tag);
      const next = tag === "付费" ? prev.filter(t => t !== "免费") : tag === "免费" ? prev.filter(t => t !== "付费") : prev;
      return [...next, tag];
    });
  };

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
  const dialsReqSeq = useRef(new Map<string, number>());
  const quickAppsReqSeq = useRef(new Map<string, number>());
  const quickAppsPending = useRef(new Map<string, { view: number; done: Promise<InstalledQuickApp[] | undefined> }>());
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
  const tabMarketScroll = useScrollMemory("main/market", {
    retained: true,
    active: currentStep === "main" && activeTab === "market",
    ready: marketMode !== "watchface" ? marketAppsLoaded : marketLoaded,
    itemCount: marketMode !== "watchface" ? marketApps.length : marketFaces.length,
  });
  const tabPluginsScroll = useScrollMemory("main/plugins", {
    retained: true,
    active: currentStep === "main" && activeTab === "plugins",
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
      const scroller = { home: tabHomeScroll, market: tabMarketScroll, plugins: tabPluginsScroll, manage: tabManageScroll, settings: tabSettingsScroll }[activeTab];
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
  const marketDetailScroll = useScrollMemory("market/item", {
    active: currentStep === "market_detail" && !!marketDetail
  });
  /** 照片表盘模板列表：点模板会进编辑页 / 集市详情，返回要回到原来的位置 */
  const photoTemplatesScroll = useScrollMemory("photo-templates", {
    active: currentStep === "photo_templates",
    ready: marketLoaded,
    itemCount: marketFaces.length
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
    resetScroll("main/market");
    resetScroll("main/plugins");
    resetScroll("main/manage");
    resetScroll("main/settings");
    const scroller = { home: tabHomeScroll, market: tabMarketScroll, plugins: tabPluginsScroll, manage: tabManageScroll, settings: tabSettingsScroll }[activeTab];
    if (currentStep === "main" && scroller.ref.current) {
      scroller.ref.current.scrollTop = 0;
      collapseScrollRef.current = 0;
      updateTabHeader(true);
    }
  }, [selectedDevice.id]);

  // 动作表（Action Sheet）状态
  const [activeActionSheetDial, setActiveActionSheetDial] = useState<InstalledDial | null>(null);
  const [actionMenu, setActionMenu] = useState<ActionMenuState | null>(null);
  /**
   * 「⋯」菜单的屏幕坐标（视口坐标）。
   * 菜单**不能**渲染在表盘卡片内部：卡片带 `contain: paint`（pf-list-item），
   * 会把超出卡片的浮层裁掉。这里记下按钮位置，浮层统一画在页面顶层。
   */
  const [actionSheetPos, setActionSheetPos] = useState<{ left: number; top: number } | null>(null);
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
  const appUpdatePrompt = !!appUpdate?.mandatory || optionalUpdatePrompt;
  const appUpdateCheckRef = useRef<{ manual: boolean; refresh: boolean } | null>(null);
  /** 首次进入视频表盘：使用建议与风险说明（固定弹窗，点遮罩不关） */
  const [videoNoticeOpen, setVideoNoticeOpen] = useState(false);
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
    if (appUpdateCheckRef.current) {
      if (manual) appUpdateCheckRef.current.manual = true;
      if (mode === "required") appUpdateCheckRef.current.refresh = true;
      return;
    }
    const check = { manual, refresh: false };
    appUpdateCheckRef.current = check;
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
    } finally {
      appUpdateCheckRef.current = null;
      // 资源请求遇到强更时，之前已发出的版本检查可能还拿到旧结果。
      if (check.refresh) void runAppUpdateCheck("startup");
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

  const mandatoryUpdate = !!appUpdate?.mandatory;
  useLayoutEffect(() => {
    if (!mandatoryUpdate || agreementNotice) return;
    setMandatoryUpdateBackLock(true);
    return () => setMandatoryUpdateBackLock(false);
  }, [mandatoryUpdate, agreementNotice]);

  // 第一次进视频表盘：先说明推荐设置和风险，必须点「我已知晓」才能继续。
  useEffect(() => {
    if (currentStep !== "video_watchface") return;
    try {
      if (localStorage.getItem(VIDEO_NOTICE_ACK_KEY) === "1") return;
    } catch {
      /* 读不到就弹，宁可多提示一次 */
    }
    setVideoNoticeOpen(true);
  }, [currentStep]);

  const ackVideoNotice = () => {
    try {
      localStorage.setItem(VIDEO_NOTICE_ACK_KEY, "1");
    } catch {
      /* 存不下就只关这一次 */
    }
    setVideoNoticeOpen(false);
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
  const { seq: pageAnimSeq, className: pageAnimClass, move: movePage } = usePageMotion();
  /** 上一条路由的 step：同一个 step 内只换 Tab 时不重放页面动画 */
  const pageAnimStep = useRef<FlowStep>(boot.step);
  // 渲染时同步一次，applyRoute 里比较才不会用到旧值（安装浮层不换页面，也不影响这里）
  pageAnimStep.current = currentStep;
  /** 已压入浏览器历史的条目数（= 栈深 - 1） */
  const navDepth = useRef(0);
  /**
   * 应用内返回 / 关浮窗自己同步历史时，要忽略的那几次 popstate（记登记时间 + 落点路由）。
   * 用时间戳是因为 history.back() 在「历史已到底」时是同步空操作、**不会**产生 popstate：
   * 只记次数的话那次永远等不到消费，会泄漏下去吞掉用户的下一次真返回（真机上的「必须重启才好」）。
   */
  const ignorePop = useRef<Array<{ at: number; route: string }>>([]);
  /** 重置页面栈时挂起的根路由：popstate 到达后把落点条目改写成它 */
  const pendingReset = useRef<string | null>(null);
  /** 重置落点处理完之后还要再压在根页面上的那一层（例：装完直接进编辑页） */
  const pendingPush = useRef<string | null>(null);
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
  const applyRoute = (route: string, direction: "forward" | "back" = "forward") => {
    const { step, tab } = parseRoute(route);
    const changingPage = step !== pageAnimStep.current;
    if (direction === "forward" && step !== "main") resetScroll(route);
    if (step === "main" && (changingPage || tab !== activeTab)) {
      navigationTiming.current = {
        route,
        end: startPerf(changingPage && tab === "market" && direction === "back" ? "returnMarket" : "switchTab", { tab }),
      };
    }
    transitionPage(changingPage ? direction : "tab", () => {
      if (changingPage) {
        pageAnimStep.current = step;
        movePage(direction);
      }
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
    setNativeInstallAsk(null);
    setNativeUninstallRebootTip(null);
    setTrialPicker(null);
    // 从「怎么连上手环」返回 → 把设备浮窗还回去（它才是上一级界面，用户 2026-10-07 要求）
    if (helpFromDrawer.current && step !== "connect_help") {
      helpFromDrawer.current = false;
      setIsDeviceDrawerOpen(true);
      topIsOverlay.current = true;
    } else {
      setIsDeviceDrawerOpen(false);
    }
  };

  /** 登记一次「应用自己触发的 popstate」，并记下它应该落到的页面（popstate 里凭这两条认领） */
  const expectSelfPop = (route: string) => {
    ignorePop.current = [...ignorePop.current, { at: Date.now(), route }];
  };
  /** 撤销登记（history.back() 同步抛错、根本不会有 popstate 时） */
  const cancelSelfPop = () => {
    ignorePop.current = ignorePop.current.slice(0, -1);
  };

  /**
   * 一级界面之间切换（首页 / 管理 / 设置）：**不入栈**，只把栈顶那条改写成目标 tab。
   * 这样切来切去历史里始终只有一条 main 记录，返回键在一级界面直接退出 App。
   */
  const switchTab = (tab: TabKey) => {
    const route = `main/${tab}`;
    const stack = navStack.current;
    if (route === currentRoute()) {
      setActiveTab(tab);
      return;
    }
    navStack.current = [...stack.slice(0, -1), route];
    try {
      window.history.replaceState({ panfang: true, route }, "", `#${route}`);
    } catch {
      /* 忽略 */
    }
    applyRoute(route);
  };

  /** 进入二级/三级页面：压一层栈 + 压一条浏览器历史（按层级返回） */
  const pushRoute = (route: string, replaceDrawer = false) => {
    if (route === currentRoute()) return;
    // 从设备抽屉直接进入登录或扫描时，原位接管这条历史，避免延迟 back 与新页面竞争。
    const reuseDrawerEntry = replaceDrawer && topIsOverlay.current;
    navStack.current = [...navStack.current, route];
    topIsOverlay.current = false; // 新压的是一层真页面
    if (reuseDrawerEntry || modalSentinelRef.current) {
      // 弹窗内直接跳转新页面：接管弹窗占用的 history 哨兵槽位，
      // 避免关闭弹窗的 useEffect 随后异步 window.history.back() 把新页面弹回去。
      modalSentinelRef.current = false;
      try {
        window.history.replaceState({ panfang: true, route }, "", `#${route}`);
      } catch {
        /* 忽略 */
      }
    } else {
      navDepth.current += 1;
      try {
        window.history.pushState({ panfang: true, route }, "", `#${route}`);
      } catch {
        /* 无 history（极少数环境）：返回键退化成系统默认行为 */
      }
    }
    applyRoute(route);
  };

  /** 当前历史栈顶是不是「设备浮窗」那一层（返回键据此只关浮窗、不跳页） */
  const topIsOverlay = useRef(false);
  /** 「怎么连上手环」是不是从浮窗进来的（返回时要把浮窗还回去） */
  const helpFromDrawer = useRef(false);

  /**
   * 打开设备浮窗 —— **当成一层覆盖层**：压一条历史条目。
   * 这样返回键/侧滑只会关掉浮窗、页面停在本页（用户 2026-10-07 要求）。
   */
  const openDeviceDrawer = () => {
    if (topIsOverlay.current) return;
    closeMarketFilters();
    setIsDeviceDrawerOpen(true);
    navDepth.current += 1;
    topIsOverlay.current = true;
    try {
      window.history.pushState(
        { panfang: true, route: currentRoute(), overlay: "device-drawer" },
        "",
        `#${currentRoute()}`
      );
    } catch {
      /* 无 history（极少数环境）：退化成原来的行为 */
    }
  };

  /** 点 X / 点遮罩关闭浮窗：顺手把那条历史消费掉，避免影响后面的返回 */
  const closeDeviceDrawer = () => {
    setIsDeviceDrawerOpen(false);
    if (navDepth.current > 0) {
      navDepth.current -= 1;
      expectSelfPop(currentRoute());
      try {
        window.history.back();
      } catch {
        cancelSelfPop();
      }
    }
    topIsOverlay.current = false;
  };

  const requestCloseDeviceDrawer = () => {
    if (topIsOverlay.current) closeDeviceDrawer();
  };

  // 每次进入「怎么连上手环」都从「还没重试」开始：红字只为本页的重连失败负责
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
  const goBackOr = (fallback: string) => {
    if (navStack.current.length <= 1) {
      resetStackTo(fallback, undefined, "back");
      return;
    }
    navStack.current = navStack.current.slice(0, -1);
    applyRoute(currentRoute(), "back");
    if (navDepth.current > 0) {
      // 历史里确实还有一层：同步退回一格，并忽略它带来的这次 popstate
      navDepth.current -= 1;
      expectSelfPop(currentRoute());
      try {
        window.history.back();
      } catch {
        cancelSelfPop();
      }
    }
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
    direction: "forward" | "back" = "forward"
  ) => {
    modalSentinelRef.current = false;
    modalClosedByPopRef.current = false;
    navStack.current = thenRoute ? [route, thenRoute] : [route];
    const depth = navDepth.current;
    pendingReset.current = route;
    pendingPush.current = thenRoute ?? null;
    navDepth.current = 0;
    topIsOverlay.current = false; // 落点是真页面，不是浮窗层
    if (depth > 0) {
      try {
        window.history.go(-depth);
      } catch {
        // 没有 history 环境：退不了就当场改写成新根（宁可多一层历史，也别丢页面）
        pendingReset.current = null;
        pendingPush.current = null;
        try {
          window.history.replaceState({ panfang: true, route }, "", `#${route}`);
          if (thenRoute) {
            window.history.pushState({ panfang: true, route: thenRoute }, "", `#${thenRoute}`);
            navDepth.current = 1;
          }
        } catch {
          /* 忽略 */
        }
      }
    } else {
      pendingReset.current = null;
      pendingPush.current = null;
      try {
        window.history.replaceState({ panfang: true, route }, "", `#${route}`);
        if (thenRoute) {
          window.history.pushState({ panfang: true, route: thenRoute }, "", `#${thenRoute}`);
          navDepth.current = 1;
        }
      } catch {
        /* 忽略 */
      }
    }
    applyRoute(thenRoute ?? route, direction);
  };

  /** 重看聚光灯引导：先回首页，等页面栈稳定后再打开 */
  const replaySpotlight = () => {
    resetStackTo("main/home");
    window.setTimeout(() => setSpotlightOpen(true), 200);
  };

  // —— 真实链路（Tauri）会话态：浏览器里没有 window.__TAURI__ 时全程退回演示数据 ——
  /** 账号下云端设备（含 mac / authkey / model）→ 设备列表与连接用 */
  const cloudRows = useRef<CloudDevice[]>([]);
  const importedRows = useRef<CloudDevice[]>([]);
  const [xiaomiSync, setXiaomiSync] = useState<"loading" | "ready" | "error" | "expired">("loading");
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
  const resourceVendor = deviceVendor();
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
  const [installedGenPlan, setInstalledGenPlan] = useState<{ id: string; addr: string } | null>(null);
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
    ownedPaid?: PaidProduct;
    ownedVariant?: PaidVariant;
  } | null>(null);
  /** 从「照片表盘」页发起安装时记下表盘 ID，安装成功浮层直接给出「去编辑壁纸」入口（通用照片表盘也显示） */
  const photoInstallTargetRef = useRef<string | null>(null);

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
    const activeAddr = connectedStateRef.current ? connected.current.addr : null;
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
      if (prev.brand === "vivo") return vivoSaved.find(d => d.id === prev.id) ?? prev;
      const mac = normalizeMac(prev.id);
      if (activeMac === mac) return prev;
      return mappedByMac.get(mac) ?? merged[0] ?? { id: "", name: "", model: "", battery: null };
    });
  };

  /**
   * 从设备列表移除一台设备：只在本机记住「别再列出来」——
   * 小米账号下的设备列表不归我们管，也不该动（用户 2026-10-08 要求）。
   * 移除的正好是当前连接的那台 → 一并断开（不能留「已连接到一台不在列表里的设备」）。
   */
  const removeDeviceFromList = (device: DeviceItem) => {
    const next = hiddenDeviceIdsRef.current.includes(device.id)
      ? hiddenDeviceIdsRef.current
      : [...hiddenDeviceIdsRef.current, device.id];
    hiddenDeviceIdsRef.current = next;
    setHiddenDeviceIds(next);
    storeList(HIDDEN_DEVICES_KEY, next);
    // vivo 设备只存在本机这一份名单里：删了要真的从名单里删掉，否则重开 App 又回来
    if (device.brand === "vivo") {
      storeVivoDevices(readVivoDevices().filter(d => d.id !== device.id));
    }
    setMockDevicesList(prev => prev.filter(d => d.id !== device.id));
    if (isActiveDevice(device.id)) {
      connectToken.current++;
      connectSettled.current = true;
      cancelPendingConnect(pendingConnect.current);
      pendingConnect.current = null;
      clearConnectTimer();
      setConnectingId(null);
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

  const invalidateXiaomiSession = () => {
    xiaomiSessionRevision.current += 1;
    if (connectBrand.current !== "xiaomi" || connectSettled.current) return;
    connectToken.current += 1;
    connectSettled.current = true;
    cancelPendingConnect(pendingConnect.current);
    pendingConnect.current = null;
    clearConnectTimer();
    setConnectingId(null);
  };

  const reimportXiaomiDevices = async (showDevices = false) => {
    if (!invoke) {
      clearHiddenDevices();
      setXiaomiSync("ready");
      setMockDevicesList(MOCK_DEVICES);
      if (showDevices) openDeviceDrawer();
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
      if (showDevices && currentRoute() === route && !topIsOverlay.current) openDeviceDrawer();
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
    if (!linked || !isActiveDevice(linked) || !connectSettled.current ||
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
    if (isActiveDevice(addr)) publishDialSnapshot(snapshot);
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
    setLiveDialsAddr(null);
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
  const setUninstallConfirmApp = (app: InstalledQuickApp | null) => {
    if (!app) { showUninstallApp(null); return; }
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
    if (!inv || !addr) return;
    const key = normalizeMac(addr);
    const view = deviceViewRevision.current;
    const pending = quickAppsPending.current.get(key);
    if (!afterInstall && pending?.view === view) return pending.done;
    const request = ++manageRequest.current;
    quickAppsReqSeq.current.set(key, request);
    const onScreen = () => isActiveDevice(addr) && deviceViewRevision.current === view;
    const connection = connectToken.current;
    const startedAt = Date.now();
    if (onScreen()) {
      quickAppsAddr.current = null;
      setQuickAppsLoading(true);
    }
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
        if (quickAppsReqSeq.current.get(key) !== request || connection !== connectToken.current ||
          !onScreen() || !isActiveConnection(addr)) return;
        pruneResourceRecords(addr, "appPackage", seen, startedAt);
        updateDeviceSnapshot(addr, { quickApps: list });
        if (onScreen()) {
          if (isActiveConnection(addr)) quickAppsAddr.current = connected.current.addr;
          setQuickApps(list);
        }
        return list;
      } catch {
        /* 快应用列表只是展示：拉不到就保持现状，不打扰用户 */
      } finally {
        if (quickAppsPending.current.get(key)?.done === done) {
          quickAppsPending.current.delete(key);
          if (onScreen()) setQuickAppsLoading(false);
        }
      }
    });
    quickAppsPending.current.set(key, { view, done });
    return done;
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
    if (!inv || !validRemovalSession(app.session) || uninstallingQuickAppPkg || uninstallingId) {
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
  const refreshDials = async (addr: string, afterInstall = false) => {
    if (!invoke || !addr) return;
    const key = normalizeMac(addr);
    const request = ++manageRequest.current;
    dialsReqSeq.current.set(key, request);
    const view = deviceViewRevision.current;
    const onScreen = () => isActiveDevice(addr) && deviceViewRevision.current === view;
    const connection = connectToken.current;
    const startedAt = Date.now();
    if (onScreen()) setLiveDialsAddr(null);
    const end = startPerf("refreshDials");
    let ok = false;
    try {
      const [rawItems, entries] = await Promise.all([
        invoke("watchface_get_list", { addr }),
        (invoke("watchface_archive_list", { addr }) as Promise<ArchiveEntry[] | null>).catch(() => null)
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
      const snapshot = updateDeviceSnapshot(addr, { ...archives, dials: mapped });
      const ids = mapped.filter(dial => archives.archivedIds[dial.id]).map(dial => dial.id);
      if (onScreen()) {
        wfItems.current = items;
        setLiveDialsAddr(addr);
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
  const probeDeviceStatus = async () => {
    const inv = invoke;
    const addr = connected.current.addr;
    if (!inv || !addr || heartbeatInFlight.current || deviceBusy.current) return;
    const connection = connectToken.current;
    heartbeatInFlight.current = true;
    let timer: number | null = null;
    try {
      // JS 的 deviceBusy 可能在看门狗/掉线 reject 后被提前清掉，但 Rust 的安装/应用命令
      // 还在跑（busy_guard 未释放）。这时插一个状态探测会和 MASS 传输抢同一条 SPP，
      // 手环直接关 socket → 真掉线。以 Rust 的 busy 为准，忙就不探（2026-10-18 排障）。
      try {
        const link = (await inv("device_link_state")) as { busy?: boolean } | null;
        if (link?.busy) return;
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
      heartbeatFailures.current += 1;
      if (heartbeatFailures.current >= 2) {
        const firstNotice = !reportedLoss.current;
        reportedLoss.current = true;
        setIsDeviceConnected(false);
        connectedStateRef.current = false;
        setLinkRetrying(true);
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
          .then((r: { armed?: boolean } | null) => {
            if (r && r.armed === false) {
              setLinkRetrying(false);
              reportedLoss.current = false;
              connected.current = { addr: null, model: null, name: null };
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

  /** 用系统浏览器打开外部链接（App 内；浏览器演示让 <a> 自己开新标签） */
  const openExternal = async (url: string) => {
    if (!/^https?:\/\//i.test(url)) throw new Error("链接不可用");
    if (invoke) {
      await invoke("open_external", { url });
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };
  const openLink = (e: React.MouseEvent, url: string) => {
    if (!invoke) return;
    e.preventDefault();
    void openExternal(url).catch(() => {
      /* 打不开就算了：不打断用户 */
    });
  };

  /** 诊断信息正文（版本 + 机型 + 最近几条问题）：买家找开发者时不用自己描述现象 */
  const [diagText, setDiagText] = useState<string | null>(null);
  const copyDiag = async () => {
    const lines: string[] = [];
    try {
      const d = (await invoke?.("diag_recent")) as
        | {
            app_version?: string;
            recent?: { ts?: number; step?: string; code?: string; message?: string }[];
          }
        | null;
      lines.push(`盘坊 v${d?.app_version ?? appVersion ?? "?"}`);
      const name = connected.current.name || connected.current.model;
      lines.push(
        `设备：${name || "未连接"}${connected.current.name && connected.current.model ? `（${connected.current.model}）` : ""}`
      );
      const all = d?.recent || [];
      const stampOf = (r: { ts?: number }) => {
        const t = r.ts ? new Date(r.ts * 1000) : null;
        return t
          ? `${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")} ` +
            `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`
          : "";
      };
      // 断链原因单列一行：它常被后面成串的「应用失败 / 安装停滞」挤到列表外，
      // 而它才是排障真正要看的那一条（2026-10-17 一位 9 Pro 买家就是这样丢的）。
      const lastLoss = all.find(r => r.code === "lost_auto" || r.code === "lost" || r.code === "relink_give_up");
      if (lastLoss) {
        lines.push(`最近一次断链：${stampOf(lastLoss)} ${lastLoss.message || lastLoss.code || ""}`.trim());
      }
      // 20 条：以前只带 6 条，真因（lost_auto）永远是第 7 条，买家复制出来看不到。
      const rec = all.slice(0, 20);
      if (rec.length) {
        lines.push("最近问题：");
        for (const [i, r] of rec.entries()) {
          lines.push(
            `${i + 1}. ${stampOf(r)} ${r.step || ""} ${r.code || ""} ${r.message || ""}`.replace(/\s+/g, " ").trim()
          );
        }
      } else {
        lines.push("最近没有问题记录");
      }
    } catch (err) {
      console.error("[diag_recent] 读取失败：", err);
      lines.push("（本机诊断信息读取失败）");
    }
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setDiagText(null);
      showToast("已复制，粘贴给盘坊技术支持即可", "success");
    } catch {
      // WebView 不给剪贴板时不要装作成功：让用户长按下面的文字自己复制
      setDiagText(text);
      showToast("请长按下方文字复制", "error");
    }
  };

  const diagExtra = () => {
    const target = !isDeviceConnected ? lastConnectTarget.current : null;
    return {
      device_brand: target?.brand || connectBrand.current || null,
      device_name: connected.current.name || target?.name || null,
      device_model: connected.current.model || target?.model || null,
      device_firmware: xiaomiDeviceInfo?.firmwareVersion || null,
      connected: isDeviceConnected,
      attempt_id: target?.attemptId || null,
      transport: target?.transport || null,
    };
  };

  /** 导出诊断包：Rust 侧生成脱敏 zip，安卓走系统分享、桌面弹另存为；失败退回复制。 */
  const [diagBusy, setDiagBusy] = useState(false);
  const exportDiag = async () => {
    if (diagBusy) return;
    setDiagBusy(true);
    try {
      const r = (await invoke?.("diag_export", { extra: diagExtra() })) as { path?: string } | null;
      if (!r?.path) throw new Error("诊断包生成失败");
      const shared = await invoke?.("diag_share", { path: r.path });
      if (shared !== false) {
        showToast("诊断包已生成，请发送给盘坊技术支持", "success");
      }
    } catch (err) {
      console.error("[diag_export]", err);
      showToast("导出失败，已改为复制排查信息", "error");
      await copyDiag();
    } finally {
      setDiagBusy(false);
    }
  };

  const [smartDiag, setSmartDiag] = useState<(SmartDiagRequest & {
    id: number;
    open: boolean;
    savedTicket?: SavedDiagTicket;
    initialTicket?: DiagTicket | null;
  }) | null>(null);
  const [diagBanner, setDiagBanner] = useState<{
    request: SmartDiagRequest;
    ticket: DiagTicket | null;
    exiting?: boolean;
  } | null>(null);
  const [lastDiagTicket, setLastDiagTicket] = useState(readLastDiagTicket);
  const smartDiagId = useRef(0);
  const smartDiagOpen = useRef(false);
  const diagUpload = useRef<(SmartDiagRequest & { key: string }) | null>(null);

  useEffect(() => {
    if (!diagBanner) return;
    const timer = window.setTimeout(() => {
      setDiagBanner(current => {
        if (current !== diagBanner) return current;
        return current.exiting ? null : { ...current, exiting: true };
      });
    }, diagBanner.exiting ? DIAG_BANNER_EXIT_MS : DIAG_BANNER_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [diagBanner]);

  /**
   * 手动收起横幅：和 10 秒自动收起走同一条退场动画（先 exiting 再卸载），
   * 避免点 X 时整条横幅「啪」地消失。已经退场中则保持原样。
   */
  const dismissDiagBanner = useCallback(() => {
    setDiagBanner(current => (current && !current.exiting ? { ...current, exiting: true } : current));
  }, []);

  const closeSmartDiag = useCallback(() => {
    smartDiagOpen.current = false;
    setSmartDiag(prev => prev && { ...prev, open: false });
  }, []);

  const openSmartDiag = (request: SmartDiagRequest & {
    savedTicket?: SavedDiagTicket;
    initialTicket?: DiagTicket | null;
  }) => {
    smartDiagOpen.current = true;
    setDiagBanner(null);
    setDiagText(null);
    setSmartDiag({ ...request, id: ++smartDiagId.current, open: true });
  };

  const startSmartDiag = (scene: DiagScene, issue?: { package: string; version: string; category: string }) => {
    const targetKey = connected.current.addr || lastConnectTarget.current?.attemptId || lastConnectTarget.current?.addr || "";
    const key = JSON.stringify([scene, targetKey, issue, paidBound]);
    if (diagUpload.current?.key !== key) {
      const startedAt = Date.now();
      const extra = issue ? { ...diagExtra(), quickapp_feedback: issue } : diagExtra();
      const result = uploadDiagTicket(extra, scene).then(ticket => {
        if (diagUpload.current !== request) return ticket;
        const prev = readLastDiagTicket();
        const token = ticket.access_token ?? (prev?.code === ticket.ticket_code ? prev.accessToken : null);
        const saved = { code: ticket.ticket_code, accessToken: token };
        saveLastDiagTicket(saved);
        setLastDiagTicket(saved);
        return { ...ticket, access_token: token };
      }).catch(() => null);
      const request = { scene, startedAt, result, key };
      diagUpload.current = request;
      void result.then(ticket => {
        if (diagUpload.current !== request) return;
        diagUpload.current = null;
        if (!smartDiagOpen.current) setDiagBanner({ request, ticket });
      });
    }
    openSmartDiag(diagUpload.current);
  };

  const openLastSmartDiag = () => {
    if (!lastDiagTicket) return;
    openSmartDiag({
      scene: "other",
      savedTicket: lastDiagTicket,
      startedAt: Date.now(),
      result: getDiagTicket(lastDiagTicket.code, lastDiagTicket.accessToken).catch(() => null),
    });
  };

  // 只在前台跟进最近一张单。缓存用于去重，不将回复正文写进本地存储。
  useEffect(() => {
    if (!lastDiagTicket || !invoke) return;
    const { code, accessToken } = lastDiagTicket;
    const key = "panfang.diagLastUpdate";
    let stopped = false;
    let timer: number;
    let seen = "";
    try { seen = localStorage.getItem(key) ?? ""; } catch { /* 会话内去重 */ }
    const check = async () => {
      if (stopped) return;
      if (!document.hidden && !smartDiagOpen.current && !diagUpload.current && !installBusyRef.current) {
        try {
          const ticket = await getDiagTicket(code, accessToken);
          if (stopped || ["solved", "ignored"].includes(ticket.status)) return;
          if ((ticket.status === "human_replied" || ticket.progress?.includes("安装成功")) &&
              !document.hidden && !smartDiagOpen.current && !diagUpload.current && !installBusyRef.current) {
            const text = JSON.stringify([ticket.status, ticket.progress, ticket.human_reply]);
            let signature = 0;
            for (let i = 0; i < text.length; i++) signature = Math.imul(31, signature) + text.charCodeAt(i) | 0;
            const marker = code + ":" + signature;
            if (marker !== seen) {
              seen = marker;
              try { localStorage.setItem(key, marker); } catch { /* 会话内去重 */ }
              setDiagBanner({ request: { scene: "other", startedAt: Date.now(), result: Promise.resolve(ticket) }, ticket });
            }
          }
        } catch { /* 离线后下轮再查 */ }
      }
      if (!stopped) timer = window.setTimeout(check, 180000);
    };
    timer = window.setTimeout(check, 20000);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [lastDiagTicket]);

  const diagBannerView: {
    title: string;
    detail: string;
    Icon: React.ElementType;
    tone: string;
  } | null = !diagBanner
    ? null
    : !diagBanner.ticket
      ? {
        title: "智能排查未连上服务",
        detail: "点此改用离线排查",
        Icon: WarningCircle,
        tone: "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]"
      }
      : diagBanner.ticket.status === "human_replied" || diagBanner.ticket.progress
        ? {
          title: "上次排查有新进展",
          detail: "点此查看并确认是否解决",
          Icon: ChatCircleDots,
          tone: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
        }
      : diagBanner.ticket.status === "auto_answered" && diagBanner.ticket.resolved_by === "confirm"
        ? {
          title: "需要你确认问题是否还在",
          detail: "点此查看或申请进一步排查",
          Icon: ChatCircleDots,
          tone: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
        }
      : diagBanner.ticket.status === "auto_answered"
        ? {
          title: "智能排查已完成",
          detail: "点此查看处理步骤",
          Icon: Check,
          tone: "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
        }
        : {
          title: "已生成排查码",
          detail: `#${diagBanner.ticket.ticket_code}，点此查看`,
          Icon: ChatCircleDots,
          tone: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
        };
  const diagBannerMessage = diagBannerView ? `${diagBannerView.title}，${diagBannerView.detail}` : "";

  const diagSupportActions = (
    <DiagSupportActions
      onStart={scene => startSmartDiag(scene)}
      onViewLast={lastDiagTicket ? openLastSmartDiag : undefined}
      onCopy={() => void copyDiag()}
      onExport={() => void exportDiag()}
      exportBusy={diagBusy}
      diagText={diagText}
    />
  );

  /**
   * 连接失败引导卡（**设备抽屉与「选择设备」整页共用**）。
   * 放抽屉里时必须位于列表上方：列表长，卡片在列表下方会被挤出可视区（2026-10-07 踩过）。
   */
  const retryTransport = connectFailure?.transportPreference;
  const attemptedTransport = connectFailure?.attemptedTransport;
  const connectGuideCard = connectError ? (
    <div className="bg-[var(--pf-page)] rounded-2xl p-4 mb-3 text-center">
      <p className="pf-title [overflow-wrap:anywhere]">未能连接{failedDevice?.name || "设备"}</p>
      <p role="alert" className="pf-note mt-1 [overflow-wrap:anywhere]">
        {connectError.trim() || "请先让设备进入「连接新手机」模式"}
      </p>
      <PfButtonGroup columns={needsXiaomiReimport || failedDevice ? 2 : 1} className="mt-4">
        {needsXiaomiReimport && (
          <PfButton disabled={xiaomiReimporting} onClick={() => void reimportXiaomiDevices()}>
            {xiaomiReimporting ? "同步中" : "同步设备"}
          </PfButton>
        )}
        <PfButton aria-label="智能排查" variant={needsXiaomiReimport ? "secondary" : "primary"} onClick={() => startSmartDiag("connect")}>
          <MagnifyingGlass aria-hidden="true" />排查
        </PfButton>
        {failedDevice && !needsXiaomiReimport && (
          <PfButton variant="secondary" onClick={() => handleSelectDevice(failedDevice, true, retryTransport)}>
            {retryTransport === "ble" ? "用 BLE 重连" : attemptedTransport === "ble" ? "自动重连" : "重连"}
          </PfButton>
        )}
      </PfButtonGroup>
      {needsXiaomiReimport ? (
        <PfTextButton aria-label="切换小米账号" className="mt-1" onClick={() => pushRoute("login", isDeviceDrawerOpen)}>
          切换小米账号
        </PfTextButton>
      ) : (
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
    } catch {
      /* 渲染失败：保持上一张预览 */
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
        } catch {
          /* 单张渲染失败时保留回退预览 */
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
      // 没有本地文件属于预期分支，失败卡片会说明，不再叠一条笼统的 Toast
      if (!String(err).includes("本地文件为空")) showToast(humanize(err, "edit_load"), "error");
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
    const stack = navStack.current;
    try {
      window.history.replaceState({ panfang: true, route: stack[0] }, "", `#${stack[0]}`);
      for (let i = 1; i < stack.length; i++) {
        window.history.pushState({ panfang: true, route: stack[i] }, "", `#${stack[i]}`);
      }
      navDepth.current = stack.length - 1;
    } catch {
      /* 无 history：返回键退化成系统默认行为（安卓上仍是 goBack / 退出） */
    }
  }, []);

  // 返回键（安卓系统返回 / 侧滑 / 浏览器后退）：栈深 > 1 就退一格；
  // 已在根页面时不拦，这次返回继续交给系统 → 只有根页面才允许退出 App。
  /** 安装进行中（浮层处于 installing）：返回键与界面都锁住，装完/出错才放开 */
  const installLockRef = useRef(false);
  /** 制作壁纸页有东西没保存时：系统返回/侧滑先弹「是否保存」，别直接退走（返回 true = 已拦下） */
  const genBackGuardRef = useRef<(() => boolean) | null>(null);
  const genPoppedHistoryRef = useRef(false);
  /** 表盘编辑页有未应用到手表的改动时：返回/侧滑先弹确认，防止壁纸和设置直接丢失 */
  const dialBackGuardRef = useRef<(() => boolean) | null>(null);
  const dialPoppedHistoryRef = useRef(false);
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
  const [dismissCreatorSheet, setDismissCreatorSheet] = useState<(() => void) | null>(null);
  const requiredFlow = useRequiredPlugin(() => getPluginSyncState().killSwitch.rules, isActiveConnection);
  const [bundleStatus, setBundleStatus] = useState<"queued" | "running" | null>(null);
  const [bundleTaskId, setBundleTaskId] = useState<string | null>(null);
  const pluginSheet = usePluginInstallSheet(
    installSheetPhase, requiredFlow, section => {
      if (section) selectDeviceSection(selectedDevice.id, section);
      resetStackTo("main/manage");
    }, () => closeInstallSheet(), INSTALL_STALL_MS, bundleTaskId, bundleStatus,
  );
  const pluginInstalling = pluginSheet?.phase === "installing";
  const permissionPrompt = React.useSyncExternalStore(
    permissionRequestQueue.subscribe, permissionRequestQueue.getSnapshot,
  ).current;
  const otherModalOpen = !!(
    permissionPrompt ||
    (pluginSheet && !pluginInstalling) ||
    resourceHistory ||
    dismissCreatorSheet ||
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
    (appUpdatePrompt && !appUpdate?.mandatory) ||
    marketOwnedAsk ||
    requiredFlow.prompt ||
    nativeInstallAsk ||
    nativeUninstallRebootTip ||
    trialPicker
  );
  // 页面被其他浮层遮挡时，引导既不抢焦点，也不计入「已看过」。
  const spotlightReady = currentStep === "main" && activeTab === "home" &&
    !otherModalOpen && !isDeviceDrawerOpen && !miLogSheetOpen && !orderClaimOpen && !secondaryGuard &&
    !installPicker && installSheetPhase === "idle" && !flapRescueOpen && !uninstallConfirmApp &&
    !agreementNotice && !appUpdatePrompt;
  const showSpotlight = spotlightOpen && spotlightReady;
  useEffect(() => {
    if (!spotlightReady || spotlightSeen || spotlightOpen ||
        (isDeviceConnected && paidBound && dials.length > 0)) return;
    const timer = window.setTimeout(() => setSpotlightOpen(true), 450);
    return () => window.clearTimeout(timer);
  }, [spotlightReady, spotlightSeen, spotlightOpen, isDeviceConnected, paidBound, dials.length]);

  const { request: highRisk, respond: respondHighRisk } = useHighRiskConfirmation();
  const hasModalOverlay = !!highRisk || otherModalOpen || showSpotlight || miLogSheetOpen || orderClaimOpen || !!secondaryGuard;
  closeTopModalRef.current = () => {
    if (highRisk) { modalClosedByPopRef.current = true; respondHighRisk(false); return true; }
    if (permissionPrompt) {
      modalClosedByPopRef.current = true;
      permissionRequestQueue.resolveCurrent(permissionPrompt.id, {
        granted: false, remember: false, reason: "user_denied",
      });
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
      setMiLogSheetOpen(false);
      setOrderClaimOpen(false);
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
    if (dismissCreatorSheet) {
      modalClosedByPopRef.current = true;
      dismissCreatorSheet();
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
      setNativeInstallAsk(null);
      return true;
    }
    if (nativeUninstallRebootTip) {
      modalClosedByPopRef.current = true;
      setNativeUninstallRebootTip(null);
      return true;
    }
    if (trialPicker) {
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
    if (appUpdatePrompt && !appUpdate?.mandatory) {
      modalClosedByPopRef.current = true;
      setAppUpdatePrompt(false);
      return true;
    }
    return false;
  };
  useEffect(() => {
    if (hasModalOverlay && !modalSentinelRef.current) {
      modalSentinelRef.current = true;
      modalClosedByPopRef.current = false;
      navDepth.current += 1;
      try {
        window.history.pushState(
          { panfang: true, route: currentRoute(), overlay: "modal" },
          "",
          `#${currentRoute()}`
        );
      } catch {
        /* 忽略 */
      }
    } else if (!hasModalOverlay && modalSentinelRef.current) {
      modalSentinelRef.current = false;
      if (modalClosedByPopRef.current) {
        modalClosedByPopRef.current = false;
      } else if (navDepth.current > 0) {
        navDepth.current -= 1;
        expectSelfPop(currentRoute());
        try {
          window.history.back();
        } catch {
          cancelSelfPop();
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasModalOverlay]);
  useEffect(() => {
    // 安装浮层处于「安装中」才锁返回、锁屏幕：装完/出错/收起后立刻放开
    const locked = installSheetPhase === "installing" || pluginInstalling;
    installLockRef.current = locked;
    // 原生侧同时锁：系统返回与侧滑手势在 Android 里不走 popstate，必须让原生吞掉
    setInstallBackLock(locked);
    // 同时保持屏幕常亮：用户放着不动等安装时屏幕会按系统超时熄掉，
    // 息屏后 App 进入 cached 状态、进程可能被冻结，传输停在半路（同一生命周期，一起开一起关）
    setKeepScreenOn(locked);
  }, [installSheetPhase, pluginInstalling]);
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
    if (!addr || deviceBusy.current || !invoke) return;
    if ((await invoke("device_link_state").catch(() => null))?.busy || !isActiveConnection(addr)) return;
    await probeDeviceStatus();
    if (!isActiveConnection(addr) || deviceBusy.current) return;
    invalidateStorage(n => n + 1);
    await Promise.all([refreshDials(addr), refreshQuickApps(addr)]);
  };
  const sectionTarget = useRef<"apps" | "dials" | null>(null);
  const goToDeviceSection = (key: "apps" | "dials") => {
    selectDeviceSection(selectedDevice.id, key === "apps" ? "app" : "watchface");
    sectionTarget.current = key;
    goBackOr("main/manage");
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
  /** 管理页每次进入都重拉设备表盘列表（用户可能在手环上删了/换了表盘，旧清单是错的） */
  useEffect(() => {
    const addr = connected.current.addr;
    if (!addr || !isDeviceConnected || deviceBusy.current) return;
    if (currentStep === "device_detail") {
      // 可在详情页直接连接或切换设备，此时不一定经过管理首页。
      if (liveDialsAddr !== addr) void refreshDials(addr);
      if (quickAppsAddr.current !== addr) void refreshQuickApps(addr);
    } else if (currentStep === "main" && activeTab === "manage") {
      void refreshDials(addr);
      void refreshQuickApps(addr);
    } else if (currentStep === "paid_dials" && hasPaidQuickApps) {
      void refreshQuickApps(addr);
    }
  }, [currentStep, activeTab, isDeviceConnected, selectedDevice.id, connected.current.addr, hasPaidQuickApps]);
  useEffect(() => {
    if (!isDeviceConnected) {
      quickAppsAddr.current = null;
      quickAppsPending.current.clear();
      setActiveActionSheetDial(null);
      setLiveDialsAddr(null);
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
      // 应用自己触发的返回先认领：安装刚开始时从确认页退回上一页的那次 popstate
      // 不能当成用户按返回，否则会弹「安装中，请勿退出」并把栈深多扣一层。
      if (ignorePop.current.length) {
        const expected = ignorePop.current[ignorePop.current.length - 1];
        const target = (event.state as { route?: string } | null)?.route ?? null;
        // 只有「刚登记过、且落点就是应用内返回要去的那一页」才认作自己触发的那一次；
        // 落点对不上 / 登记太旧（history.back() 在历史到底时是空操作，不会有 popstate）
        // 说明这是一次真实的系统返回，不能吞。
        if (Date.now() - expected.at < 1000 && (target == null || target === expected.route)) {
          ignorePop.current = ignorePop.current.slice(0, -1);
          return;
        }
        ignorePop.current = [];
      }
      // 安装中锁死返回键：硬件/侧滑已在原生侧通过 InstallBackLock 拦截；若历史仍触发 popstate，只提示、不重推 history
      if (installLockRef.current) {
        showToast("安装中，请勿退出", "error");
        navDepth.current = Math.max(0, navDepth.current - 1);
        return;
      }
      // 顶部弹窗/菜单处于打开状态：系统返回先收起浮层（哨兵历史已被弹出）
      if (closeTopModalRef.current?.()) {
        navDepth.current = Math.max(0, navDepth.current - 1);
        return;
      }
      // 制作壁纸页还有没保存的东西：不再在 popstate 里重推 history，只同步减 depth，并在用户取消退出时恢复历史
      if (genBackGuardRef.current?.()) {
        genPoppedHistoryRef.current = true;
        navDepth.current = Math.max(0, navDepth.current - 1);
        return;
      }
      // 表盘编辑页有尚未应用到手表的改动：同样先拦截 popstate，让用户确认是否离开
      if (dialBackGuardRef.current?.()) {
        dialPoppedHistoryRef.current = true;
        navDepth.current = Math.max(0, navDepth.current - 1);
        return;
      }
      // 视频表盘页内的层级：它自己已经退了一屏并同步了 navDepth；
      // 这条历史本来就是页内压进去的，不要再补一条（补历史会让安卓 canGoBack 误判）。
      if (currentRoute() === "video" && videoBackGuardRef.current?.()) return;
      // 景深表盘页内的层级：同上，自己已经退了一屏并同步了 navDepth
      if (currentRoute() === "depth-watchface" && depthBackGuardRef.current?.()) return;
      // 插件内部先关闭面板或处理返回手势，保留当前页面。
      const pluginRoute = currentRoute();
      if ((pluginRoute === "plugin/run" && pluginRunBackGuardRef.current?.()) ||
          (pluginRoute === "plugin/detail" && pluginDetailBackGuardRef.current?.())) {
        try {
          window.history.pushState({ panfang: true, route: pluginRoute }, "", "#" + pluginRoute);
        } catch {
          /* 忽略 */
        }
        return;
      }
      // 设备浮窗那一层：**只关浮窗，页面保持不变**（停在本页）
      if (topIsOverlay.current) {
        topIsOverlay.current = false;
        navDepth.current = Math.max(0, navDepth.current - 1);
        // 侧滑/返回键关托盘也要有下滑动画。这里历史条目已经被系统弹掉了，
        // 所以只播动画、不再调 closeDeviceDrawer（那会再 back 一次，多弹一层）。
        setIsDeviceDrawerOpen(false);
        return;
      }
      if (pendingReset.current) {
        const r = pendingReset.current;
        const next = pendingPush.current;
        pendingReset.current = null;
        pendingPush.current = null;
        // 重置页面栈的落点条目 = 新的根页面；有 pendingPush 就在它上面再压一层
        // （两步都在这里收尾，避免和异步回退抢历史条目）
        try {
          window.history.replaceState({ panfang: true, route: r }, "", `#${r}`);
          if (next) {
            window.history.pushState({ panfang: true, route: next }, "", `#${next}`);
            navDepth.current = 1;
          } else {
            navDepth.current = 0;
          }
        } catch {
          /* 忽略 */
        }
        return;
      }
      if (navStack.current.length > 1) {
        navStack.current = navStack.current.slice(0, -1);
        navDepth.current = Math.max(0, navDepth.current - 1);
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
      // 表盘编辑进度：映射到设计稿的进度文案 / 进度条
      track(
        lis("wf-edit-progress", ev => {
          installBeat.current = Date.now();
          const p = (ev.payload || {}) as {
            phase?: string;
            detail?: string;
            sent?: number | null;
            total?: number | null;
          };
          let text = p.detail || p.phase || "";
          if (p.total && p.total > 0) {
            const ratio = (p.sent || 0) / p.total;
            noteInstallEta(ratio);
            const pct = Math.min(100, Math.round(ratio * 100));
            setInstallProgress(pct);
            text = `${text} ${pct}%`;
          }
          if (text) setProgressPhase(text);
        })
      );
      // 本地资源安装进度：Rust 侧 install_file_bytes 推的 SendMassCallbackData
      // （字段是 snake_case：progress 0~1、total_parts / current_part_num 分片号、
      //  actual_data_payload_len 本次分片字节数；语义与兑换流程的假进度完全不同）
      track(
        lis("wf-install-progress", ev => {
          if (!installBusyRef.current) return;
          const p = (ev.payload || {}) as {
            progress?: number;
            total_parts?: number;
            current_part_num?: number;
            actual_data_payload_len?: number;
          };
          const ratio = Number(p.progress);
          if (!Number.isFinite(ratio)) return;
          installBeat.current = Date.now();
          noteInstallEta(ratio);
          const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
          if (pct >= 100) {
            setInstallEtaSec(null);
            setInstallProgress(100);
            setProgressPhase(`${trialProgressLabel.current}传输完成，等待手表确认…`);
            return;
          }
          setInstallProgress(pct);
          setProgressPhase(`${trialProgressLabel.current}正在传输至手环 ${pct}%...`);
        })
      );
      // vivo 安装阶段：push → trigger → wait → done（百分比仍由 wf-install-progress 报）
      track(
        lis("wf-install-stage", ev => {
          if (!installBusyRef.current) return;
          installBeat.current = Date.now();
          const stage = String((ev.payload as { stage?: string } | null)?.stage || "");
          switch (stage) {
            case "waiting_busy":
              resetInstallEta();
              setInstallProgress(0);
              setProgressPhase("手环正忙，正在等待重试…");
              break;
            case "retrying_busy":
              resetInstallEta();
              setInstallProgress(0);
              setProgressPhase("手环已空出，正在重试安装…");
              break;
            case "reconnecting":
            case "retrying":
              resetInstallEta();
              setInstallProgress(0);
              setProgressPhase(stage === "reconnecting" ? "连接中断，正在重新连接…" : "已重新连接，正在重试安装…");
              break;
            case "push":
              setProgressPhase("正在传输至手表…");
              break;
            case "push_done":
              setProgressPhase("传输完成，正在通知手表安装…");
              break;
            case "trigger":
              setProgressPhase("正在通知手表安装…");
              break;
            case "wait":
              setProgressPhase("手表正在安装，请稍候…");
              break;
            case "done":
              setInstallProgress(100);
              setProgressPhase("正在核对安装结果…");
              break;
          }
        })
      );
      // 付费表盘进度：验证授权 → 下载（按字节）→ 解密 → 传输（交给 wf-install-progress 报百分比）
      track(
        lis("wf-paid-progress", ev => {
          if (!installBusyRef.current) return;
          installBeat.current = Date.now();
          const p = (ev.payload || {}) as {
            phase?: string;
            detail?: string;
            percent?: number | null;
          };
          switch (p.phase) {
            case "auth":
              setProgressPhase(p.detail || "正在验证授权…");
              break;
            case "download": {
              const pct = typeof p.percent === "number" ? p.percent : 0;
              setInstallProgress(pct);
              // detail 里带「第 N/M 个表盘」（拆包版本依次安装），优先用它
              setProgressPhase(`${trialProgressLabel.current}${p.detail || "正在下载表盘"} ${pct}%`);
              break;
            }
            case "decrypt":
              setProgressPhase(p.detail || "正在准备…");
              break;
            case "transfer":
              setProgressPhase(`${trialProgressLabel.current}${p.detail || "正在传输至手环…"}`);
              break;
            case "done":
              setInstallProgress(100);
              setProgressPhase("正在核对安装结果…");
              break;
            case "error":
              break;
            default:
              if (p.detail) setProgressPhase(p.detail);
          }
        })
      );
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
            showToast(p.willRetry ? "手环连接已断开，正在自动重连…" : "手环连接已断开", "error");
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
            showToast("已重新连接到手环");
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
        if (st?.addr) {
          if (!isActiveDevice(st.addr)) restoreDeviceSnapshot(st.addr);
          // 设备行按地址找回（云端设备列表里 mac 匹配；账号列表可能还没回来 → 用后端给的 name 兜底）
          const dev = findCloudDevice(accountDevices.current, st.addr);
          // ★ 品牌必须一起找回：丢了 brand 就会被当成小米 → 集市/已购按小米设备行匹配，
          //   vivo 用户冷启动后会看到小米表盘、自己的 vivo 资源却「暂不支持」（2026-11-15 真机踩到）
          const savedVivo = readVivoDevices().find(v => v.id === st.addr);
          const devName = st.name || dev?.name || savedVivo?.name || dev?.model || "设备";
          setSelectedDevice({
            id: st.addr,
            name: devName,
            model: dev?.model || savedVivo?.model || "",
            battery: batteryOf.current[st.addr] ?? null,
            brand: savedVivo ? "vivo" : dev ? "xiaomi" : undefined
          });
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
    })();
    return () => {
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
    const productCount = res.claimed_products?.length ?? 0;
    const templateCount = res.claimed_templates?.length ?? 0;
    const totalCount = productCount + templateCount;
    if (!ok) {
      showToast("订单已激活，列表同步失败请点刷新重试", "info");
    } else if (res.already_owned) {
      showToast("该订单已在你的账号里，已刷新资源", "success");
    } else if (productCount === 0 && templateCount > 0) {
      showToast(afterBindRef.current === "video" || afterBindRef.current === "depth"
        ? "模板已解锁" : "已解锁模板权限，请到首页对应模板页使用", "success");
    } else if (totalCount > 0) {
      showToast(`已激活 ${totalCount} 项资源`, "success");
    } else {
      showToast("订单已激活", "success");
    }
    if (currentStep === "paid_bind" && (afterBindRef.current === "video" || afterBindRef.current === "depth" || !(productCount === 0 && templateCount > 0))) {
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
    cancelPendingConnect(pendingConnect.current);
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

  const cancelPendingConnect = (attempt: { addr: string; requestId?: string } | null) => {
    if (!attempt?.requestId || !invoke) return;
    void invoke("device_cancel_connect", { addr: attempt.addr, requestId: attempt.requestId }).catch(error => {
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
    const attempt: { addr: string; requestId?: string } = { addr };
    pendingConnect.current = attempt;
    connectBrand.current = brand;
    connectSettled.current = false;
    const startedAt = performance.now();
    const requestTime = Math.floor(performance.timeOrigin + startedAt);
    const sameDevice = isActiveDevice(addr);
    connected.current = { addr: null, model: null, name: null };
    connectedStateRef.current = false;
    setIsDeviceConnected(false);
    setLinkRetrying(false);
    setSelectedDevice(device);
    restoreDeviceSnapshot(addr);
    if (!sameDevice) {
      binSession.current = null;
      dialOptions.current = null;
      setEditingDial(null);
      setInstalledGenPlan(null);
      if (currentStep === "dial_edit" || currentStep === "photo_generator") resetStackTo("main/manage");
    }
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
      // 电量要带上**刚测到的真值**：`device` 是点连接前的列表快照（battery 可能还是 null），
      // 直接 setSelectedDevice(device) 会把 patchBattery 刚写进去的电量又盖回去 ——
      // 真机实测就是「显示已连接、电量却是 --%」（2026-10-08）。
      setSelectedDevice({ ...device, battery: batteryOf.current[addr] ?? device.battery ?? null });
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
      setConnectFailure({ device: target, retryAddress: addr, hint, authkey: true });
      showToast(hint, "error");
    };

    const beginConnectTimers = (afterKeyRefresh = false) => {
      if (afterKeyRefresh) {
        connectTimer.current = window.setTimeout(() => {
          if (!isLive()) return;
          diagReport("connect", "authkey_retry_failed", "phase:manual_retry class:timeout", targetModel);
          finishAuthkeyFailure(AUTHKEY_SYNC_HINT);
          cancelPendingConnect(attempt);
          clearDisconnectedTarget();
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
            attempt.requestId = undefined;
            if (!isActiveDevice(addr)) {
              setSelectedDevice(device);
              restoreDeviceSnapshot(addr);
            }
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
              showToast("需要「附近的设备」权限才能连接手环", "error");
              return;
            }
            permissionsChecked = true;
          }
          const attemptAddr = addr;
          const requestId = `${requestTime}:${token}:${afterKeyRefresh ? 2 : 1}`;
          lastConnectTarget.current = {
            brand,
            model: targetModel,
            name: device.name || null,
            addr: attemptAddr,
            attemptId: requestId,
            transport,
          };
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
            attempt.requestId = requestId;
            const info = (await invoke("device_connect", {
              name: device.name, addr: attemptAddr, authkey, brand, targetModel, requestId, transport
            })) as { name?: string } | null;
            if (!isLive()) return;
            const cap = await verifySession(addr, 4, isLive);
            if (!isLive()) return;
            if (cap === null) throw new Error("session-not-ready");
            connected.current = { addr, model: cloud?.model || null, name: info?.name || device.name };
            patchBattery(addr, cap);
            finishSwitch();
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
              if (settle()) setConnectingId(null);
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
              cancelPendingConnect(attempt);
              clearDisconnectedTarget();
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
            connectFailStreak.current += 1;
            if (connectFailStreak.current >= 3) {
              connectFailStreak.current = 0;
              setShowConnectHelpPrompt(true);
            }
            cancelPendingConnect(attempt);
            clearDisconnectedTarget();
            return;
          }
        }
      })();
      return;
    }

    // —— 浏览器演示：延时后视为连接成功（同样受令牌保护：连点两台以最后一次为准）——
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
    const editor = !fromRoot && editorFor("dial", dial.id);
    if (editor) { void openLinkedEditor(editor); return; }
    // 视频表盘：也进普通编辑页；图片区会换成「视频表盘编辑」卡片（见编辑页里的分支）
    const videoProject = videoDialProjects[dial.id];
    // F：只支持编辑本 APP 装过的表盘（设备上的表盘无法回读，没有留档就没有可编辑的图层模型）
    //    视频作品有自己的本地工程，不受「没有留档」限制
    if (invoke && nativeIds.current[dial.id]) {
      showToast("原生应用不支持表盘编辑", "error");
      return;
    }
    if (invoke && !archivedIds.current[dial.id] && !videoProject) {
      showToast("非盘坊安装的表盘暂不支持编辑", "error");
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
    dialPoppedHistoryRef.current = false;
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

  /** 进列表页（从绑定页过来时把栈顶改写成列表页，返回键直接回首页） */
  const goToList = () => {
    const creator = afterBindRef.current;
    if (creator === "video" || creator === "depth" || creator === "photo") {
      afterBindRef.current = null;
      const route = creator === "video" ? "video" : creator === "depth" ? "depth-watchface" : "photo-trial";
      if (currentRoute() === "paid") goBackOr(route);
      if (creator === "photo") void refreshPaidProductsBg();
      return;
    }
    if (afterBindRef.current === "market_detail") {
      afterBindRef.current = null;
      const stack = navStack.current;
      if (currentRoute() === "paid") {
        // 栈里前一项已经是详情页：直接弹掉绑定页，返回键不会再经过详情页
        if (stack.length >= 2 && stack[stack.length - 2] === "market/item") {
          navStack.current = stack.slice(0, -1);
          applyRoute("market/item", "back");
          if (navDepth.current > 0) {
            navDepth.current -= 1;
            expectSelfPop("market/item");
            try {
              window.history.back();
            } catch {
              cancelSelfPop();
            }
          }
        } else {
          navStack.current = [...stack.slice(0, -1), "market/item"];
          try {
            window.history.replaceState({ panfang: true, route: "market/item" }, "", "#market/item");
          } catch {
            /* 无 history：只改页面状态 */
          }
          applyRoute("market/item");
        }
      } else {
        pushRoute("market/item");
      }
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
    if (currentRoute() === "paid") {
      navStack.current = [...navStack.current.slice(0, -1), "paid/dials"];
      applyRoute("paid/dials");
    } else {
      pushRoute("paid/dials");
    }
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

  /** 首页主卡入口：已绑定 → 我的资源；未绑定 → 绑定页 */
  const openPaidFlow = () => {
    const inv = invoke;
    if (!inv) {
      showToast("请在设备端安装已购资源", "error");
      return;
    }
    setPaidError(null);
    void (async () => {
      // 跳转判据用**这次刚读到的值**：setPaidBound 是异步的，紧接着读 paidBoundRef
      // 拿到的是上一帧的旧值 —— 已绑定的用户会被送进「绑定爱发电」页（用户 2026-10-08 报的现象）。
      // 要求是：有爱发电登录态就直接进「我的资源」，那张绑定页只在第一次绑定时出现。
      let bound = paidBoundRef.current;
      try {
        const st = await readPaidStatus();
        bound = !!st?.bound || paidBoundRef.current;
      } catch {
        /* 状态读不到：按当前界面态走，别把已绑定的人挡在门外 */
      }
      void loadPaidMode();
      if (bound) {
        pushRoute("paid/dials");
        void loadPaidList(true);
      } else {
        pushRoute("paid");
      }
    })();
  };
  /** 绑定态的最新值（openPaidFlow 里要读，避免闭包拿到旧 state） */
  const paidBoundRef = useRef(false);
  paidBoundRef.current = paidBound;

  const openPhotoTrial = (face: MarketFace, workId?: string) => {
    setTrialWorkId(workId);
    trialLayoutRef.current = null;
    trialAlbumRef.current = [];
    setGenPlan(null);
    setGenPlanError(null);
    setTrialFace(face);
    pushRoute("photo-trial");
  };

  const openPhotoTemplatesFlow = () => {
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
    setCreatorCanvas(templateId && currentRoute() === "market/item" ? marketDetail?.screen : undefined);
    const inv = invoke;
    if (!inv) {
      // 浏览器预览没有原生桥：直接进页面，方便对界面
      setVideoOpenId(projectId);
      setVideoOpenTemplateId(templateId);
      pushRoute("video");
      return;
    }
    setPaidError(null);
    // 未绑定也允许先进模板页浏览：现场读一次绑定态，页内再决定「绑定解锁」还是「去购买」
    void (async () => {
      try {
        await readPaidStatus();
      } catch {
        /* 状态读不到：按当前界面态走 */
      }
      setVideoOpenId(projectId);
      setVideoOpenTemplateId(templateId);
      pushRoute("video");
    })();
  };

  /** 停掉等待授权的轮询（离开绑定页 / 成功 / 超时都走这里） */
  const paidOauthCleanupRef = useRef<(() => void) | null>(null);
  const stopPaidOauthPoll = () => {
    paidOauthState.current = null;
    if (paidOauthTimer.current !== null) {
      window.clearInterval(paidOauthTimer.current);
      paidOauthTimer.current = null;
    }
    if (paidOauthCleanupRef.current) {
      paidOauthCleanupRef.current();
      paidOauthCleanupRef.current = null;
    }
    // 链接只在「正在等」时有意义：停轮询后它已经过期，别留在界面上误导
    setPaidOauthUrl(null);
    setPaidOauthCopied(false);
  };

  /**
   * 正式绑定：打开爱发电授权页 → 用户授权 → 服务端收回调 → 这里轮询取结果。
   * 除定时轮询外，用户从浏览器切回前台的瞬间也会立刻触发一次查询，避免干等轮询周期。
   */
  const handlePaidOauth = () => {
    const inv = invoke;
    if (!inv) return;
    setPaidBusy(true);
    setPaidError(null);
    void (async () => {
      try {
        const r = (await inv("paid_bind_oauth_start", {
          deviceName: connected.current.name || null
        })) as { state?: string; url?: string } | null;
        const st = r?.state ?? "";
        const url = r?.url ?? "";
        if (!st || !url) throw new Error("暂时无法发起爱发电授权，请稍后再试");
        const startedAt = Date.now();
        stopPaidOauthPoll();
        paidOauthState.current = st;
        setPaidOauthUrl(url);
        const pollOnce = () => {
          void (async () => {
            const cur = paidOauthState.current;
            if (!cur || pendingOauthPoll.current) return;
            // 服务端会话 15 分钟有效：这里留 10 分钟给「复制链接 → 浏览器里登录」的慢路径
            if (Date.now() - startedAt > 10 * 60 * 1000) {
              stopPaidOauthPoll();
              // 用户可能已经授权完、只是最后一次轮询没赶上：落定前再问一次本机绑定态
              try {
                const s = await readPaidStatus();
                if (s?.bound && (s?.afdian_bound ?? true)) {
                  setPaidBusy(false);
                  void refreshPaidProductsBg();
                  showToast("已绑定");
                  goToList();
                  return;
                }
              } catch {
                /* 读不到就按超时处理 */
              }
              setPaidBusy(false);
              setPaidError("授权超时，请重新点一次");
              return;
            }
            try {
              const poll = inv("paid_bind_oauth_poll", { stateKey: cur });
              pendingOauthPoll.current = poll;
              const p = (await poll) as {
                status?: string;
                display?: string;
                afdian_user_id?: string;
                afdian_name?: string;
                message?: string;
              } | null;
              if (p?.status === "ok") {
                stopPaidOauthPoll();
                paidSessionRevision.current++;
                paidListGenRef.current++;
                acceptPaidStatus({ ...p, bound: true, afdian_bound: true });
                // 绑定成功瞬间立即后台拉取已购订单与会员档位，不等跳转页再慢悠悠触发
                void refreshPaidProductsBg();
                setPaidBusy(false);
                showToast("已绑定");
                goToList();
              } else if (p?.status === "error") {
                stopPaidOauthPoll();
                setPaidBusy(false);
                setPaidError("授权没成功，请重试");
              }
            } catch {
              /* 网络抖动：下一次轮询再说，别打断用户 */
            } finally {
              pendingOauthPoll.current = null;
            }
          })();
        };
        paidOauthTimer.current = window.setInterval(pollOnce, 1500);
        const onResume = () => {
          if (document.visibilityState === "visible") pollOnce();
        };
        document.addEventListener("visibilitychange", onResume);
        window.addEventListener("focus", onResume);
        paidOauthCleanupRef.current = () => {
          document.removeEventListener("visibilitychange", onResume);
          window.removeEventListener("focus", onResume);
        };
        // 轮询起来之后再唤起浏览器：唤起失败不影响等待，用户还能手动打开链接
        try {
          await inv("open_external", { url });
          showToast("请在浏览器里完成授权", "info");
        } catch (err) {
          // 唤起失败不打断等待（用户还能复制链接），但要留痕：
          // 这类机型以后还会来，管理页「客户端诊断」里得看得见是哪一步断的
          diagReport("bind", "open_external", String(err));
        }
      } catch (err) {
        stopPaidOauthPoll();
        setPaidBusy(false);
        setPaidError(humanize(err, "bind"));
      }
    })();
  };

  /**
   * 等待授权时：点一下复制图标就把授权页地址放进剪贴板。
   * navigator.clipboard 在部分 WebView 上被拒（非安全上下文 / 没给用户手势），
   * 所以再走一遍 textarea + execCommand 的老路，两条都失败才让用户长按复制。
   */
  const copyPaidOauthUrl = async () => {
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
    if (ok) {
      setPaidOauthCopied(true);
      showToast("链接已复制，粘贴到浏览器打开");
      window.setTimeout(() => setPaidOauthCopied(false), 2000);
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

  /**
   * 等待授权时：用户说「我已经授权了」，就现在问一次结果。
   * 用当前 stateKey 查，**不重新发起、不作废旧会话**；查不到再读一次本机绑定态兜底。
   */
  const checkPaidAuthorization = () => {
    const inv = invoke;
    if (!inv || paidChecking) return;
    setPaidError(null);
    setPaidChecking(true);
    void (async () => {
      try {
        const stateKey = paidOauthState.current;
        if (stateKey) {
          const p = (await inv("paid_bind_oauth_poll", { stateKey })) as {
            status?: string;
            display?: string;
            afdian_user_id?: string;
            afdian_name?: string;
          } | null;
          if (p?.status === "ok") {
            stopPaidOauthPoll();
            paidSessionRevision.current++;
            paidListGenRef.current++;
            acceptPaidStatus({ ...p, bound: true, afdian_bound: true });
            void refreshPaidProductsBg();
            setPaidBusy(false);
            showToast("已绑定");
            goToList();
            return;
          }
          if (p?.status === "error") {
            setPaidError("授权没成功，请重试");
            return;
          }
        }
        // 会话可能刚过期：只要本机已有绑定态就直接放行
        const st = await readPaidStatus();
        if (st?.bound && (st?.afdian_bound ?? true)) {
          stopPaidOauthPoll();
          void refreshPaidProductsBg();
          setPaidBusy(false);
          showToast("已绑定");
          goToList();
          return;
        }
        showToast("还没检测到授权，请在浏览器里完成后再试", "info");
      } catch (err) {
        showToast(humanize(err, "bind"), "error");
      } finally {
        setPaidChecking(false);
      }
    })();
  };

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

  const readPaidStatus = async (isCurrent = () => true) => {
    const inv = invoke;
    if (!inv || paidUnbinding.current) return null;
    const revision = paidSessionRevision.current;
    const st = await measurePerf("paid_status", () => inv("paid_status")) as PaidStatus | null;
    if (!isCurrent() || revision !== paidSessionRevision.current || !st) return null;
    acceptPaidStatus(st);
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

  /** 绑定爱发电（联调模式：直接用已登录的小米账号，不跳浏览器） */
  const handlePaidBind = () => {
    const inv = invoke;
    if (!inv) return;
    setPaidBusy(true);
    setPaidError(null);
    void (async () => {
      try {
        const r = (await inv("paid_bind", {
          miUserId: "",
          deviceName: connected.current.name || null
        })) as { bound?: boolean; display?: string } | null;
        paidSessionRevision.current++;
        paidListGenRef.current++;
        acceptPaidStatus(r ?? { bound: false });
        showToast("已绑定");
        goToList();
      } catch (err) {
        setPaidError(humanize(err, "paid_list"));
      } finally {
        setPaidBusy(false);
      }
    })();
  };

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
    setPaidError(null);
    void loadPaidMode();
    if (replace && currentRoute() === "settings/account") {
      navStack.current = [...navStack.current.slice(0, -1), "paid"];
      applyRoute("paid");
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
    paidUnbinding.current = true;
    paidSessionRevision.current++;
    paidListGenRef.current++;
    const inv = invoke;
    void (async () => {
      try {
        if (inv) await inv("paid_unbind");
      } catch (err) {
        showToast(humanize(err, "bind"), "error");
        return;
      } finally {
        paidUnbinding.current = false;
      }
      acceptPaidStatus({ bound: false });
      setPaidError(null);
      setPaidOauthUrl(null);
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
  useEffect(() => {
    if (currentStep !== "paid_bind") {
      stopPaidOauthPoll();
      setPaidBusy(false);
      afterBindRef.current = null;
    }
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
        const st = await readPaidStatus(() => alive);
        if (!alive || !st?.bound || st.afdian_bound === false) return;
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
    const inv = invoke;
    if (!inv || paidUnbinding.current || !isCurrent()) return null;
    const { paidBucket: bucket, paidArgs } = resourceDeviceRef.current;
    const request = () => inv("paid_list", paidArgs) as Promise<PaidListResponse | null>;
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
    const url = face.buyUrl?.trim() || paidShopUrl?.trim() || "https://afdian.com/a/Hobjl";
    marketPurchasePending.current = paidBound;
    void openExternal(url).catch(() => {
      marketPurchasePending.current = false;
      showToast("无法打开爱发电，请稍后重试", "error");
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
    if (!isDeviceConnected) return;
    let alive = true;
    void (async () => {
      try {
        const s = (await inv("paid_device_screen", {
          model: connected.current.model || "",
          addr: connected.current.addr || null,
          device: connected.current.name || null
        })) as { screen?: [number, number] | null } | null;
        if (alive) setPaidScreen(s?.screen ?? null);
      } catch {
        if (alive) setPaidScreen(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [invoke, isDeviceConnected, connectedId]);

  // ================= 集市（免费表盘） =================

  const facePager = useMarketPager();
  const appPager = useMarketPager();
  const marketListRequest = useRef(0);
  const marketAppsRequest = useRef(0);
  /** 快应用列表按表盘轮换时间窗、设备和会员状态缓存 */
  const marketAppsCacheKey = useRef("");
  const marketAppsPendingKey = useRef("");
  const marketAppsKey = (seed: number) => JSON.stringify([
    seed, resourceBucket, memberTier,
  ]);

  /**
   * 拉集市列表。过滤口径 = **当前设备**：优先已连接的那台，否则用设备列表里选中的那台。
   * 型号认不出时不带画布参数。同设备在途请求自动复用，避免冷启动刚发出的请求被进集市打断重发。
   */
  const marketInflightKeyRef = useRef<string | null>(null);
  const pagedFacesKey = useRef<string | null>(null);
  const pagedAppsKey = useRef<string | null>(null);
  const loadMarket = async (silent = false, isCurrent = () => true) => {
    const inv = invoke;
    if (!inv) {
      setMarketLoaded(true);
      return;
    }
    if (resourceDeviceRef.current.bucket !== resourceBucket) return;
    const model = resourceModel;
    const inflightKey = JSON.stringify([resourceBucket, memberTier]);
    if (marketInflightKeyRef.current === inflightKey) {
      // 同一设备的请求已在路上（例如冷启动后台已发起），直接等待其落地不作废重发
      if (!silent && !marketLoaded) setMarketLoading(true);
      return;
    }
    // A background tab refresh must not truncate a paged list under the user's scroll position.
    if (silent && pagedFacesKey.current === inflightKey) return;
    pagedFacesKey.current = null;
    facePager.start();
    const request = ++marketListRequest.current;
    marketInflightKeyRef.current = inflightKey;
    const current = () => isCurrent() && request === marketListRequest.current;
    const end = startPerf("loadMarket", { silent });
    let ok = false;
    if (!silent) setMarketSortRevision(n => n + 1);
    if (!silent) {
      setMarketLoading(true);
      setMarketError(null);
    }
    try {
      let screen: [number, number] | null = null;
      try {
        const s = (await inv("paid_device_screen", {
          model,
          addr: connected.current.addr || null,
          device: connected.current.name || selectedDevice.name || null
        })) as {
          screen?: [number, number] | null;
        } | null;
        if (s?.screen) screen = s.screen;
      } catch {
        /* 认不出型号：不按画布过滤 */
      }
      if (!current()) return;
      setMarketScreen(screen);
      // 型号一起带上：9 Pro 与 10 Pro 同屏 336×480，服务端要靠型号才能把
      // 「屏蔽小米手环 9 Pro」的资源筛掉。名字兜底给只有名字没有型号的上报路径。
      const marketDeviceName = isDeviceConnected ? connected.current.name : null;
      const marketArgs: Record<string, string | number | null> = {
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
      if (screen) {
        marketArgs.w = screen[0];
        marketArgs.h = screen[1];
      }
      // 进集市 / 换设备都算一次「打开」：只有非静默加载允许换一批排序
      // （分类来回切换是静默刷新，顺序不能变，否则切回表盘像换了个列表）
      if (!silent) marketRotateRefresh();
      const d = (await inv("market_list", {...marketArgs, marketOffset:0})) as MarketList | null;
      if (!current()) return;
      const faces = Array.isArray(d?.faces) ? d.faces : [];
      const banners = Array.isArray(d?.banners) ? d.banners : [];
      const ninePro = !!d?.ninePro;
      const devCode = d?.deviceCode ?? (typeof marketArgs.deviceCode === "string" ? marketArgs.deviceCode : null);
      setMarketNinePro(ninePro);
      setMarketDeviceCode(devCode);
      setMarketFaces(faces);
      pagedFacesKey.current = d?.nextOffset ? inflightKey : null;
      facePager.start(d, {
        current: () => request === marketListRequest.current,
        load: async (marketOffset,marketSnapshot) => await inv("market_list",{...marketArgs,marketOffset,marketSnapshot}) as MarketList,
        append: rows => {
          setMarketFaces(prev=>prev.concat(rows));
          setMarketUpdateCount(n=>n+rows.filter(f=>f.has_update).length);
          setMarketDetail(prev=>prev ? rows.find(f=>f.id===prev.id)??prev : prev);
        },
        reset: page => {
          setMarketFaces(page.faces);
          setMarketBanners(page.banners);
          setMarketUpdateCount(page.faces.filter(f=>f.has_update).length);
        },
      });
      ok = true;
      // 写入本设备集市快照，下次杀后台重开秒出列表
      writeMarketFacesCache(
        resourceBucket,
        { faces, banners, screen, ninePro, deviceCode: devCode, updatedAt: Date.now() }
      );
      // 换设备后原来筛的标签可能一个都没有了：留着会看到空白页，直接剔除
      if (!d?.nextOffset) setMarketTagsSelected(prev =>
        {
          const next = prev.filter(t => faces.some(f => visibleMarketTags(f).includes(t)));
          return next.length === prev.length ? prev : next;
        }
      );
      setMarketUpdateCount(faces.filter(f => f.has_update).length);
      // 详情页开着时，把它也换成最新那份（更新/已安装标记跟着走）；
      // 换成 9 Pro 后这条被屏蔽时列表里已经没有它，旧对象留着但按钮会置灰
      setMarketDetail(prev => (prev ? faces.find(f => f.id === prev.id) ?? prev : prev));
      setMarketBanners(banners);
      setMarketLoaded(true);
    } catch (err) {
      if (!current()) return;
      console.error("[market_list]", err);
      if (!silent) setMarketError("加载失败，请检查网络后重试");
      setMarketLoaded(true);
    } finally {
      end({ ok, stale: !current() });
      if (marketInflightKeyRef.current === inflightKey && request === marketListRequest.current) {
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
    const seed = marketRotateRefresh();
    const cacheKey = marketAppsKey(seed);
    if (!inv) {
      // 浏览器预览：直接用演示数据（画布与演示设备一致，详情页才能正常出安装按钮）
      setMarketScreen([212, 520]);
      marketAppsCacheKey.current = cacheKey;
      setMarketApps(shuffleMarketApps(DEMO_MARKET_APPS, seed));
      setAppCatalogue({ hasCanopusModules: false, hasResourcePacks: false });
      setMarketAppsLoaded(true);
      return;
    }
    if (resourceDeviceRef.current.bucket !== resourceBucket || marketAppsPendingKey.current === cacheKey) return;
    if (silent && pagedAppsKey.current === cacheKey) return;
    pagedAppsKey.current = null;
    const end = startPerf("loadMarketApps", { silent });
    let ok = false;
    marketAppsPendingKey.current = cacheKey;
    appPager.start();
    const request = ++marketAppsRequest.current;
    setMarketAppsLoading(!silent || !marketAppsLoaded);
    setMarketAppsError(null);
    try {
      const model = resourceModel;
      let screen: [number, number] | null = null;
      try {
        const s = (await inv("paid_device_screen", {
          model,
          addr: connected.current.addr || null,
          device: connected.current.name || selectedDevice.name || null
        })) as {
          screen?: [number, number] | null;
        } | null;
        if (s?.screen) screen = s.screen;
      } catch {
        /* 认不出型号：不按画布过滤 */
      }
      if (request !== marketAppsRequest.current) return;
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
      if (request !== marketAppsRequest.current) return;
      const nextApps = shuffleMarketApps(Array.isArray(d?.faces) ? d.faces : [], seed);
      setMarketScreen(screen);
      marketAppsCacheKey.current = cacheKey;
      setMarketApps(nextApps);
      const sections = { hasCanopusModules: d?.hasCanopusModules, hasResourcePacks: d?.hasResourcePacks };
      setAppCatalogue(sections);
      pagedAppsKey.current = d?.nextOffset ? cacheKey : null;
      appPager.start(d, {
        current:()=>request===marketAppsRequest.current,
        load: async (marketOffset,marketSnapshot) => await inv("market_list",{...args,marketOffset,marketSnapshot}) as MarketList,
        append: rows => {
          setMarketApps(prev=>prev.concat(shuffleMarketApps(rows,seed)));
          setMarketDetail(prev=>prev ? rows.find(f=>f.id===prev.id)??prev : prev);
        },
        reset: page => {
          setMarketApps(shuffleMarketApps(page.faces, seed));
          setAppCatalogue({ hasCanopusModules: page.hasCanopusModules, hasResourcePacks: page.hasResourcePacks });
        },
      });
      ok = true;
      writeMarketAppsCache(
        resourceBucket,
        { ...sections, apps: nextApps, screen, updatedAt: Date.now() }
      );
      setMarketDetail(prev => (prev ? nextApps.find(f => f.id === prev.id) ?? prev : prev));
      setMarketAppsLoaded(true);
    } catch (err) {
      if (request !== marketAppsRequest.current) return;
      console.error("[market_list/quickapp]", err);
      if (!silent || marketApps.length === 0) setMarketAppsError("加载失败，请检查网络后重试");
      setMarketAppsLoaded(true);
    } finally {
      end({ ok, stale: request !== marketAppsRequest.current });
      if (request === marketAppsRequest.current) {
        marketAppsPendingKey.current = "";
        setMarketAppsLoading(false);
      }
    }
  };

  /** 栏目切换时清除上个栏目的筛选条件，避免在另一栏得到空列表 */
  const switchMarketMode = (mode: ResourcePurpose) => {
    if (mode === marketMode) return;
    closeMarketFilters();
    setMarketAppCat(null);
    setMarketAppQuery("");
    const el = tabMarketScroll.ref.current;
    // 页面位置保持连续：切到另一个分类时停在原来的滚动高度（内容不足时由浏览器夹到底部）
    marketSwitchScrollRef.current = el ? el.scrollTop : 0;
    setMarketMode(mode);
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
    const addr = connected.current.addr;
    const list = await fetchInstalledPlugins().catch(() => null);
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
    else showToast("作品已安装，可在「插件」中继续操作", "success");
  };

  const companionDevice = useRef<{ deviceId: string; resourceId: string } | null>(null);
  useEffect(() => subscribeTwoStageInstallState(() => {
    const stage = getTwoStageInstallState();
    const pending = companionDevice.current;
    if (pending && stage?.phase === "completed" && stage.deliveryMode === "companion" && pending.resourceId === stage.resourceId) {
      completeSupplement(pending.deviceId, pending.resourceId);
      companionDevice.current = null;
    }
  }), []);

  const refreshCanopusInstalls = useRef(() => {});
  refreshCanopusInstalls.current = () => {
    pagedAppsKey.current = null;
    void loadMarketApps(true);
    if (paidBound) void refreshPaidProductsBg();
  };

  const checkRuntime = async (addr: string, pack: boolean, component?: MarketFace["officialComponent"]) => {
    const runtime = parseDeviceRuntime(await invoke?.("resource_runtime", { deviceAddr: addr }).catch(err => {
      const message = translatedInstallMessage(err);
      if (message) throw new Error(message);
      return null;
    }));
    if (!isActiveConnection(addr)) throw new Error("请重新连接原来的设备");
    if (!runtime) throw new Error("暂时无法确认 Canopus 状态。请切到激活表盘点 Run 后重试。若未安装，请到扩展中查看运行环境。");
    if (runtime.safeMode || runtime.errorCode !== 0) throw new Error("Canopus 暂时不能安装，请先在手环恢复正常运行");
    if (!verifiedManager(runtime, component)) {
      throw new Error("当前 Canopus 与主题引擎要求的版本不匹配，请到扩展中查看运行环境。");
    }
    if (pack) {
      const corona = runtime.modules.find(m => m.moduleId === "corona");
      if (!corona) throw new Error("需要先安装 Corona 主题引擎，请到扩展中查看");
      if (corona.activationError || corona.enabled !== true || corona.active !== true) {
        throw new Error("请在手环的 Canopus 管理器中启用 Corona。如提示重启，请重新激活后重试。");
      }
    }
    return runtime;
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

  const showDeviceGuide = (name: string, pack: boolean, detail?: string, reboot = false) => {
    setInstalledNativeGuide({
      name,
      status: pack ? "资源包已导入" : reboot ? rebootNotice : "模块已安装",
      steps: pack ? [
        { title: "在手环应用主题", desc: packReloadGuide },
      ] : [
        reboot ? { title: "请重启手环并重新激活", desc: "切到 Canopus 表盘点 Run，重连后在设备页重新检测。" }
          : { title: "检查模块是否启用", desc: "在手环的 Canopus 管理器查看模块。若提示重启，请重启并重新激活，再检查启用状态。" },
        ...(!reboot && detail ? [{ title: "使用作品", desc: detail }] : []),
      ],
    });
  };

  const queueDeviceResource = async (
    request: Parameters<typeof enqueueCanopusModuleInstall>[0],
    item: Parameters<typeof recordResource>[1], required?: ResourcePluginExt["requiredPlugin"],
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
        editor = await requiredFlow.prepare(required, name, addr, resourceProfile(item)?.installMode === "supplement");
        if (!editor || !isActiveConnection(addr)) return;
      } catch (err) {
        showToast(humanize(err, "install"), "error");
        return;
      } finally { installBusyRef.current = false; }
    }
    await runInstallTask({
      name, kind: pack ? "pack" : "module", localFile: request.source === "local",
      run: async () => {
        if (!isActiveConnection(addr)) throw new Error("请重新连接原来的设备");
        if (pack && !request.themeId) throw new Error("缺少主题编号，请刷新作品后重试");
        setProgressPhase(pack ? "正在检查主题引擎…" : "正在检查 Canopus…");
        await checkRuntime(addr, pack, item.officialComponent);
        const { result, terminal } = await waitForPluginQueueTask(
          () => {
            const approved = confirmed;
            confirmed = false;
            return enqueueCanopusModuleInstall(request, approved);
          }, res => res.ok ? res.taskId : null, {
            onStatus: setResourceQueue,
            onTask: id => { activeResourceTask.current = id; },
            onProgress: ratio => {
              installBeat.current = Date.now();
              setInstallProgress(Math.round(ratio * 100));
              setProgressPhase(pack ? "正在导入资源包…" : "正在传输模块…");
            },
          });
        if (result.taskId) dismissStandalonePluginQueueTask(result.taskId);
        if (!result.ok || !terminal?.ok) throw new Error(terminal?.message || (result.ok ? "未收到设备确认，请先查看设备上的记录" : result.message));
        confirmedId = pack ? terminal.themeId || request.themeId : terminal.moduleId;
        reboot = terminal.rebootRequired === true;
      },
      errorMessage: err => purchaseIssue(err, paidAfdianBound) || installIssue(err)?.reason || (err instanceof Error ? err.message : humanize(err, "install")),
      onSuccess: () => {
        recordResource(selectedDevice.id, item, resourceId, name, confirmedId);
        showDeviceGuide(name, pack, resourceProfile(item)?.entries?.[0] || resourceProfile(item)?.verification, reboot);
        if (!isActiveConnection(addr)) return;
        refreshCanopusInstalls.current();
        if (editor && !reboot) finishRequired(addr, name, editor, resourceProfile(item)?.installMode === "supplement");
      },
    });
  };

  const openPluginManage = () => {
    pushRoute("plugin/installed");
  };

  const [pluginContext, setPluginContext] = useState<{ marketId?: string; installedResourceName?: string }>({});
  const openMarketPluginDetail = (marketId: string, localId?: string, installedResourceName?: string) => {
    setPluginContext({ marketId, installedResourceName });
    setActivePluginId(localId ?? null);
    pushRoute("plugin/detail");
  };

  const openPluginDetail = (pluginId: string) => {
    setPluginContext({});
    setActivePluginId(pluginId);
    pushRoute("plugin/detail");
  };

  const openPluginRun = (pluginId: string) => {
    setActivePluginId(pluginId);
    pushRoute("plugin/run");
  };

  /**
   * 分类切换后，在浏览器绘制之前把滚动位置放回切换前的高度。
   * 用 useLayoutEffect（不是 rAF）：新列表已经渲染、高度已确定，设置 scrollTop 的
   * 中间态不会被画出来 —— 之前用 rAF 会先闪一帧「回到顶部」再跳回去。
   */
  useLayoutEffect(() => {
    if (currentStep !== "main" || activeTab !== "market") return;
    const el = tabMarketScroll.ref.current;
    if (!el) return;
    const target = marketSwitchScrollRef.current;
    if (target > 0 && el.scrollTop !== target) el.scrollTop = target;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketMode]);

  const paidMarketKey = [
    isDeviceConnected ? "on" : "off",
    connectedId ?? "-",
    selectedDevice.id ?? "-",
    selectedDevice.brand ?? "-",
    connected.current.model ?? "-",
    connected.current.name ?? "-",
    xiaomiDeviceCode ?? "-",
    resourceBucket,
  ].join("|");

  const marketViewRequest = useRef<{ device: string; tier: typeof memberTier; seed: number } | null>(null);
  const marketTabActiveRef = useRef(false);
  /** 离开集市分类后记下状态，下次再进入要重新拉一次列表（同一小时排序种子不变） */
  useEffect(() => {
    if (activeTab !== "market") marketTabActiveRef.current = false;
  }, [activeTab]);

  /** 进集市、切设备（连接状态或选中设备变了）都刷新一次；会员档位到手后也要重算价格 */
  useEffect(() => {
    if (currentStep !== "main" || activeTab !== "market") return;
    const enteredMarket = !marketTabActiveRef.current;
    marketTabActiveRef.current = true;
    // 分类或会员档位变化时静默刷新已有列表，保留滚动位置。
    // 设备变化需要重新匹配画布和固件，因此走完整的加载状态。
    const modeChanged = (marketModePrevRef.current === "watchface") !== (marketMode === "watchface");
    marketModePrevRef.current = marketMode;
    const curBucketKey = resourceBucket;
    if (marketMode !== "watchface") {
      // 详情返回沿用列表；重新进入集市、跨整点或适配条件变化时重新请求，图标等资料才能及时更新。
      const key = marketAppsKey(marketRotateRefresh());
      if (enteredMarket || modeChanged || !marketAppsLoaded || marketAppsError || marketAppsCacheKey.current !== key) {
        let hasCachedApps = marketAppsLoaded && marketApps.length > 0;
        if (!hasCachedApps) {
          const cachedApps = readMarketAppsCache(curBucketKey);
          if (cachedApps) {
            setMarketApps(cachedApps.apps);
            setAppCatalogue({ hasCanopusModules: cachedApps.hasCanopusModules, hasResourcePacks: cachedApps.hasResourcePacks });
            if (cachedApps.screen) setMarketScreen(cachedApps.screen);
            setMarketAppsLoaded(true);
            hasCachedApps = cachedApps.apps.length > 0;
          }
        }
        // 只有已有可展示的作品才静默刷新。上次请求结束不等于拿到了列表。
        void loadMarketApps(hasCachedApps && !marketAppsError);
      } else {
        if (marketAppsPendingKey.current && marketAppsPendingKey.current !== key) {
          // 切回缓存对应的设备后，丢弃上一台设备尚未返回的请求。
          marketAppsRequest.current++;
          marketAppsPendingKey.current = "";
          setMarketAppsLoading(false);
        }
      }
    } else {
      if (enteredMarket && !marketAppsLoading) void loadMarketApps(true);
      const seed = marketRotateRefresh();
      const previous = marketViewRequest.current;
      const deviceChanged = previous !== null && previous.device !== paidMarketKey;
      if (enteredMarket || !previous || deviceChanged || previous.tier !== memberTier || previous.seed !== seed || modeChanged || marketError) {
        marketViewRequest.current = { device: paidMarketKey, tier: memberTier, seed };
        let hasCachedFaces = !deviceChanged && marketFaces.length > 0;
        if (deviceChanged || !hasCachedFaces) {
          const cachedFaces = readMarketFacesCache(curBucketKey);
          if (cachedFaces) {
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
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, activeTab, paidMarketKey, memberTier, marketMode]);

  // 集市快应用列表先显示本机记录。实装状态独立查询，写入结束后也能补拉。
  useEffect(() => {
    const addr = connected.current.addr;
    if (currentStep === "main" && activeTab === "market" && (marketMode === "app" || marketMode === "extension") &&
        isDeviceConnected && addr && !deviceBusy.current && installSheetPhase !== "installing") {
      void refreshQuickApps(addr);
      if (liveDialsAddr !== addr) void refreshDials(addr);
    }
  }, [currentStep, activeTab, marketMode, isDeviceConnected, connected.current.addr, installSheetPhase]);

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
  useLayoutEffect(() => {
    if (!invoke || marketBucket === resourceBucket) return;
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
    const faces = readMarketFacesCache(resourceBucket);
    const apps = readMarketAppsCache(resourceBucket);
    setMarketFaces(faces?.faces ?? []);
    setMarketBanners(faces?.banners ?? []);
    setMarketUpdateCount(faces?.faces.filter(f => f.has_update).length ?? 0);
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
    const inMarket = currentStep === "main" && activeTab === "market";
    if (!inMarket || marketMode !== "watchface") void loadMarket(true);
    if (!inMarket || marketMode === "watchface") void loadMarketApps(true);
    setMarketAppCat(null);
    setMarketAppQuery("");
  }, [resourceBucket]);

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
  useEffect(() => {
    if (currentStep !== "photo_templates") {
      photoTemplatesBootstrapRef.current = null;
      return;
    }
    if (photoTemplatesBootstrapRef.current === paidMarketKey) return;
    photoTemplatesBootstrapRef.current = paidMarketKey;
    void loadMarket(marketFaces.length > 0);
    if (paidBound) void refreshPaidProductsBg();
    const addr = connected.current.addr;
    if (isDeviceConnected && addr && dials.length === 0) void refreshDials(addr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, paidMarketKey, paidBound, isDeviceConnected, dials.length]);

  /** 点表盘卡 → 详情页（详情对象在内存里；重启后回到集市列表） */
  const openMarketFaceNow = (face: MarketFace) => {
    closeMarketFilters();
    // 表盘和快应用共用一页详情：不沿用上一个资源的滚动位置（否则长文案会互相串位置）
    resetScroll("market/item");
    setMarketDetail(face);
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
  const runInstallTask = async (task: {
    name: string;
    localFile?: boolean;
    nativeApp?: boolean;
    kind?: "watchface" | "quickapp" | "device" | "module" | "pack";
    run: () => Promise<void>;
    onSuccess?: () => void;
    errorMessage?: (err: unknown) => string;
  }): Promise<boolean> => {
    if (installBusyRef.current) return false;
    installBusyRef.current = true;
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
    try {
      await withStallGuard(task.run());
      setInstallProgress(100);
      setProgressPhase(
        (task.kind === "device" || task.kind === "module" || task.kind === "pack") ? "设备已接收" : task.kind === "quickapp" ? "快应用已安装" : "表盘已安装"
      );
      setInstallSheetPhase("done");
      task.onSuccess?.();
      return true;
    } catch (err) {
      if (/已取消|用户取消|取消确认/.test(String(err))) { setInstallSheetPhase("idle"); return false; }
      setInstallError(task.errorMessage?.(err) ?? friendlyInstallError(err));
      setInstallSheetPhase("error");
      return false;
    } finally {
      installBusyRef.current = false;
      deviceBusy.current = false;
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
        );
        return;
      }
    } else if (installSource === "custom") {
      const task = customInstallTaskRef.current;
      if (task) {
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
  const closeInstallSheet = () => {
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
    /电量过低|下架|适配|不支持|已取消|重启手表|授权已撤回|这个文件仅支持|模块缺少必要的设备信息/.test(installErrorText) ||
    (installSource === "local" && /重新下载|重新选择文件/.test(installErrorText))
  );
  const installRecovery: InstallRecoveryAction | undefined = (() => {
    if (installSheetPhase !== "error" || installErrorText === MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN) return;
    const err = installErrorText;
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
    const section = installKindRef.current === "pack" ? "resource_pack" : installKindRef.current === "module" ? "extension"
      : nativeApp || installKindRef.current === "quickapp" ? "app" : "watchface";
    if (!fileIssue && /Canopus|Corona|到扩展中查看/.test(err)) return manage("extension", "查看扩展");
    if (fileIssue?.device || err.includes(unknownInstall)) return manage(section, section === "extension" ? "查看扩展" : "管理");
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
          afterBindRef.current = null;
          pushRoute("paid_bind");
        }
      };
    }
    if (installHasLocalFix || err.includes("请联系开发者") || err.includes("换绑请联系")) {
      return;
    }
    if (!isDeviceConnected || /连接中断|连接已断开|重新连接|重连|断连|disconnected|未连接|请先连接/i.test(err)) {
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
    installRecovery?.kind === "bind" || installHasLocalFix;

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
    const { face, addr, manifest } = selection;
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
      if (!target || target.firmwareVersion !== manifest.firmwareVersion || target.deviceCode !== manifest.deviceCode) {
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
    if (face.ext?.bundledResources?.length) {
      const pre = await runPhase4PreInstall({
        resourceId: manifest.productId, resourceName: face.name, resourceKind: kind, addr,
        hasEntityPackage: true, ext: { bundledResources: face.ext.bundledResources },
      });
      if (!pre.proceedNative || !isActiveConnection(addr)) return;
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
      nativeApp: kind === "native_bin",
      kind: isCanopus ? pack ? "pack" : "module" : isApp ? "quickapp" : "watchface",
      run: async () => {
        const firstAttempt = approvedBatch;
        approvedBatch = false;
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
              await checkRuntime(addr, pack);
              const { result, terminal } = await waitForPluginQueueTask(() => enqueueCanopusModuleInstall({
                source: "trial", deviceAddr: addr, resourceId: manifest.productId,
                variantId: manifest.trialVariantId, name,
                deviceCode: target.deviceCode, firmwareVersion: target.firmwareVersion,
                exactFirmwares: [target.firmwareVersion],
                packageKind: pack ? "resource_pack" : "canopus_module", themeId: pack ? file.appPackage : undefined,
                trialFile: { ...trialFile, packageKind: pack ? "resource_pack" : "canopus_module", deviceFirmware: target.firmwareVersion },
              }, !pack && firstAttempt), queued => queued.ok ? queued.taskId : null, {
                onStatus: setResourceQueue,
                onTask: id => { activeResourceTask.current = id; },
                onProgress: ratio => {
                  installBeat.current = Date.now();
                  setInstallProgress(Math.round(ratio * 100));
                  setProgressPhase(`${trialProgressLabel.current}正在传输试用版…`);
                },
              });
              if (!result.ok || !terminal?.ok) throw new Error(terminal?.message || result.message);
              if (result.taskId) dismissStandalonePluginQueueTask(result.taskId);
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
      onSuccess: () => {
        if (isCanopus) showDeviceGuide(name, pack, resourceProfile(face)?.entries?.[0], reboot);
        else if (bound && !isApp) setInstalledNativeGuide(nativeGuide(name));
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
    const code = resourceDeviceCode(face);
    if (code && isDeviceConnected && deviceVendor() === "xiaomi" &&
        !matchesXiaomiDeviceCode(xiaomiDeviceInfo, code, !isFirmwareBound(face), xiaomiSavedModel)) return false;
    if (!marketScreen) return !isDeviceConnected;
    return (face.screen[0] === marketScreen[0] && face.screen[1] === marketScreen[1]) ||
      (!!code && equivalentS3S4Canvas(xiaomiDeviceCode, marketScreen, face.screen));
  };

  /**
   * 单个捆绑集市资源的完整安装入口：
   * 保留 `ext.pluginInstall` 接管校验（含 Kill Switch）、精确固件匹配、`canopus_module` 独立分流、
   * 机型屏蔽校验与标准 `market_install`（携带真实 `firmwareTarget`），并返回可回滚的产物记录。
   */
  const installSingleBundledMarketResource = async (args: {
    marketHit: MarketFace;
    addr: string;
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
        const { result: { decision }, terminal } = await waitForPluginQueueTask(
          () => dispatchPluginResourceInstall({
            config,
            resourceId: target.id,
            resourceName: target.name,
            resourceKind: resourceKind(target) ?? target.restype ?? "watchface",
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
          { onTask: setBundleTaskId, onStatus: setBundleStatus },
        );
        if (decision.action === "queued") {
          if (decision.outcome.kind === "queued" && decision.outcome.taskId) {
            dismissStandalonePluginQueueTask(decision.outcome.taskId);
          }
          if (!terminal?.ok) {
            if (terminal?.message === unknownInstall) return { ok: false, pause: unknownInstall };
            return { ok: false, error: terminal?.message ?? "插件入队未返回任务 ID，无法确认依赖安装结果" };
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
      target = firmwareMatch.variant;
      if (!xiaomiDeviceInfo || !xiaomiDeviceCode) {
        return { ok: false, error: "尚未读取到完整设备型号或固件版本，无法安装固件绑定依赖" };
      }
    }

    const required = target.ext?.requiredPlugin;
    const editor = required ? await requiredFlow.prepare(required, target.name, args.addr) : null;
    if (required && !editor) return { ok: false, error: "已取消配套插件安装" };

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
        const runtime = await checkRuntime(args.addr, false, target.officialComponent);
        const existing = runtime.modules.find(mod => mod.moduleId === moduleId);
        if (existing) {
          if (existing.version < versionCode) return { ok: false, error: "请先在扩展中更新「" + target.name + "」" };
          if (existing.active !== true || existing.enabled !== true || existing.activationError) {
            return { ok: false, error: "请在手环启用「" + target.name + "」，如需重启请重新激活后再试" };
          }
          return { ok: true, detail: "已启用" };
        }
      } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "请先激活 Canopus" }; }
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
      }), (queued) => queued.ok ? queued.taskId : null, { onTask: setBundleTaskId, onStatus: setBundleStatus });
      if (!res.ok) {
        return { ok: false, error: res.message };
      }
      const taskId = res.taskId;
      if (taskId) dismissStandalonePluginQueueTask(taskId);
      if (!taskId || !terminal?.ok) {
        if (terminal?.message === unknownInstall) return { ok: false, pause: unknownInstall };
        return { ok: false, error: terminal?.message ?? "Canopus 入队未返回任务 ID，无法确认依赖安装结果" };
      }
      if (terminal.moduleId !== moduleId) return { ok: false, error: "模块编号未确认，请在设备页重新检测" };
      recordResource(selectedDevice.id, target, target.id, target.name, terminal.moduleId);
      if (terminal.rebootRequired) return { ok: true, pause: rebootNotice };
      try {
        const runtime = await checkRuntime(args.addr, false, target.officialComponent);
        const mod = runtime.modules.find(m => m.moduleId === moduleId);
        if (!mod?.active || !mod.enabled || mod.activationError || mod.version < versionCode) {
          return { ok: false, error: "请先在手环确认「" + target.name + "」已启用，再继续安装" };
        }
      } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "请先激活 Canopus" }; }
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
      f.id === target.id ? { ...f, installed: true, has_update: false } : f;
    if (isApp || isNative) {
      setMarketApps((prev) => prev.map(markInstalled));
      if (isApp) void refreshQuickApps(args.addr, true);
    } else {
      setMarketFaces((prev) => prev.map(markInstalled));
      void refreshDials(args.addr, true);
    }

    const packageName = isApp ? resourcePackage(target) ?? installedId : null;
    const actualId = isApp ? packageName : installedId;
    if (actualId) writeLink(linkKey(args.addr, isApp ? "app" : "dial", actualId), editor);
    recordResource(selectedDevice.id, target, target.id, target.name, actualId);
    if (target.officialComponent) return { ok: false, error: "请切到 Canopus 激活表盘，点 Run 后再继续安装" };
    const rollback = bundledDeviceInstallRollback(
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
        const revert = (f: MarketFace) => f.id === target.id ? { ...f, installed: false } : f;
        setMarketApps((prev) => prev.map(revert));
        setMarketFaces((prev) => prev.map(revert));
      },
    );
    return { ok: true, detail: "已安装到设备", rollback };
  };

  /**
   * Phase 4 安装前编排：处理 `ext.bundledResources`（DAG 去重/环检测/按序执行/失败回退）
   * 与 `ext.pluginInstall`（Kill Switch 拦截、5 种 outcome 与 `fallbackMode` 分流、`failed` 手动回退与 `companion` 两段式准备）。
   */
  const runPhase4PreInstall = async (args: {
    resourceId: string;
    resourceName: string;
    resourceKind?: string | null;
    version?: string | null;
    versionCode?: number | string | null;
    ext?: ResourcePluginExt | null;
    isUpdate?: boolean;
    hasEntityPackage: boolean;
    authorizedInstaller?: { authorize: () => Promise<PaidPluginGrant>; initial: PaidPluginGrant; localId: string };
    addr: string;
  }): Promise<{
    proceedNative: boolean;
    companionTakeover?: ResourcePluginInstallConfig;
  }> => {
    const missing = missingRequirement(args.ext, args.resourceKind);
    if (missing) {
      showToast("无法核实必装组件「" + missing + "」，请刷新作品后重试", "error");
      return { proceedNative: false };
    }
    const normalized = normalizeResourcePluginExt(args.ext);
    const hasBundled = normalized.bundledResources.length > 0;
    const hasPluginTakeover = Boolean(normalized.pluginInstall);
    if (!hasBundled && !hasPluginTakeover) {
      return { proceedNative: true };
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

    const installedPlugins = await fetchInstalledPlugins().catch(() => []);
    const ksSnapshot = getPluginSyncState().killSwitch;
    const { blockedPluginIds } = evaluateInstalledPluginsKillSwitch(
      installedPlugins,
      ksSnapshot.rules,
    );
    const blockedSet = new Set(blockedPluginIds);

    // 1. `ext.bundledResources` DAG 拓扑排序、去重、环检测与确认编排
    if (hasBundled) {
      const catalogue = new Map([...marketFaces, ...marketApps]
        .filter(f => !isPaidMarketFace(f)).map(f => [f.id, f]));
      const plan = buildBundledResourcesPlan(args.resourceId, normalized.bundledResources,
        id => normalizeResourcePluginExt(catalogue.get(id)?.ext).bundledResources);
      const healthIssues = plan.ok
        ? validateBundledPluginHealth(plan.ordered, installedPlugins, blockedSet)
        : [];
      const confirm = await phase4InstallOverlayStore.requestBundledConfirm({
        resourceName: args.resourceName,
        plan,
        healthIssues,
      });
      if (!confirm.confirmed) {
        return { proceedNative: false };
      }

      const selectedRecSet = new Set(confirm.selectedRecommendIds);
      // 只信任安装前向当前设备读取的清单。读取失败时保留资源，避免误卸载。
      const [apps, rawDials] = await Promise.all([
        refreshQuickApps(args.addr, true),
        invoke?.("watchface_get_list", { addr: args.addr }).catch(() => null),
      ]);
      const installedPackages = apps ? new Set(apps.map((app) => app.packageName)) : null;
      const installedDialIds = Array.isArray(rawDials) || Array.isArray((rawDials as { list?: unknown } | null)?.list)
        ? new Set(normalizeWfList(rawDials).map((dial) => dial.id))
        : null;

      const execResult = await executeBundledInstallPlan({
        plan,
        selectedRecommendIds: selectedRecSet,
        onProgress: (items) => {
          phase4InstallOverlayStore.updateBundledProgress(items, true);
        },
        installNode: async (node) => {
          if (!isActiveConnection(args.addr)) return { ok: false, error: "请重新连接原来的设备" };
          // 若该依赖属于已安装且启用插件，直接视为就绪
          const hitPlugin = installedPlugins.find(
            (p) =>
              (node.pluginId && p.pluginId.toLowerCase() === node.pluginId.toLowerCase()) ||
              (node.manifestId &&
                p.manifest.id &&
                p.manifest.id.toLowerCase() === node.manifestId.toLowerCase()) ||
              (node.manifestName &&
                (p.name.toLowerCase() === node.manifestName.toLowerCase() ||
                  p.manifest.name.toLowerCase() === node.manifestName.toLowerCase())),
          );
          if (hitPlugin) {
            if (!hitPlugin.enabled || hitPlugin.blocked || blockedSet.has(hitPlugin.pluginId)) {
              return { ok: false, error: `依赖插件「${hitPlugin.name}」未启用或已被安全停用` };
            }
            if (!meetsVersion(hitPlugin.version, node.minVersion)) {
              return { ok: false, error: "请先更新插件「" + node.name + "」" };
            }
            return { ok: true, detail: `已就绪（v${hitPlugin.version}）` };
          }
          // 走完整单资源安装入口（保留固件匹配、Canopus 分流与插件接管检查）
          const marketHit = catalogue.get(node.id);
          if (marketHit && node.kind !== "plugin") {
            const childMissing = missingRequirement(marketHit.ext, resourceKind(marketHit), marketHit.officialComponent);
            if (!officialHardwareMatches(marketHit.officialComponent, xiaomiDeviceInfo)) {
              return { ok: false, error: "当前硬件型号尚未验证，暂不能安装此组件" };
            }
            if (childMissing) return { ok: false, error: "无法确认必装组件「" + childMissing + "」" };
            if (!meetsVersion(marketHit.appVersion, node.minVersion) ||
              (node.versionCode != null && (marketHit.appVersionCode ?? -1) < node.versionCode)) {
              return { ok: false, error: "当前机型没有符合版本要求的「" + node.name + "」" };
            }
            const pkg = resourcePackage(marketHit);
            // 补传结果只对这台设备、这个包及同一插件有效。不能将本体已装当作素材已到。
            if (resourceProfile(marketHit)?.installMode === "supplement") {
              const pending = { ok: false, error: "请先在「" + marketHit.name + "」完成素材补传，并在设备页确认结果" };
              if (!supplementReady(selectedDevice.id, marketHit)) return pending;
              if (isCanopusModule(marketHit)) {
                const runtime = await checkRuntime(args.addr, false);
                const mod = runtime.modules.find(m => m.moduleId === pkg);
                if (!mod?.active || !mod.enabled || mod.activationError || mod.version !== marketHit.appVersionCode) return pending;
              } else if (isMarketQuickApp(marketHit)) {
                const app = apps?.find(value => value.packageName === pkg);
                if (!app || !meetsVersion(app.version, node.minVersion) ||
                    (marketHit.appVersionCode != null && app.versionCode !== marketHit.appVersionCode)) return pending;
              } else if (!marketHit.watchfaceId || !installedDialIds?.has(marketHit.watchfaceId)) return pending;
              return { ok: true, detail: "已确认补传" };
            }
            if (isMarketQuickApp(marketHit) && pkg && installedPackages?.has(pkg)) {
              const app = apps?.find(value => value.packageName === pkg);
              if (app && meetsVersion(app.version, node.minVersion) && (node.versionCode == null || (app.versionCode ?? -1) >= node.versionCode)) {
                return { ok: true, detail: "已安装" };
              }
            }
            const wid = marketHit.watchfaceId?.trim();
            if (marketHit.officialComponent?.component === "canopus") {
              const expected = marketHit.officialComponent.managerRuntime;
              const runtime = parseDeviceRuntime(await invoke?.("resource_runtime", { deviceAddr: args.addr }).catch(() => null));
              if (runtime && expected && runtime.errorCode === 0 && !runtime.safeMode && runtime.targetId === expected.targetId &&
                  runtime.frameworkRevision === expected.frameworkRevision && isActiveConnection(args.addr)) {
                return { ok: true, detail: "已激活" };
              }
              if (!installedDialIds || !wid || installedDialIds.has(wid) || runtime) {
                return { ok: false, error: "请在手环激活匹配的 Canopus 管理器，再继续安装" };
              }
            }
            if (wid && !isCanopusModule(marketHit) && !isResourcePack(marketHit) && !isMarketQuickApp(marketHit) &&
                installedDialIds?.has(wid) && !node.minVersion && !node.versionCode) {
              return { ok: true, detail: "已安装" };
            }
            return installSingleBundledMarketResource({
              marketHit,
              addr: args.addr,
              installedPlugins,
              blockedSet,
              installedPackages,
              installedDialIds,
            });
          }
          return {
            ok: false,
            error: `未找到可自动安装的依赖「${node.name}」，请先在集市或插件市场安装`,
          };
        },
      });
      const dependencyError = execResult.items.find(item => item.status === "failed" &&
        item.error && /Canopus|Corona/.test(item.error))?.error;
      if (execResult.error === rebootNotice || execResult.error === unknownInstall || (!execResult.ok && dependencyError)) {
        phase4InstallOverlayStore.closeBundledSheet();
        setDialName(args.resourceName);
        installKindRef.current = "module";
        if (execResult.error === rebootNotice) {
          showDeviceGuide(args.resourceName, false, undefined, true);
          setInstallSheetPhase("done");
        } else {
          setInstallError(dependencyError ? translatedInstallMessage(dependencyError) || "请在设备页检查 Canopus 和 Corona 的状态" : unknownInstall);
          setInstallSheetPhase("error");
        }
        return { proceedNative: false };
      }
      phase4InstallOverlayStore.updateBundledProgress(
        execResult.items,
        false,
        execResult.error,
      );
      if (!execResult.ok) {
        return { proceedNative: false };
      }
      if (execResult.items.some(item => item.status === "failed")) {
        const proceed = await phase4InstallOverlayStore.waitForPartialDecision();
        if (!proceed || !isActiveConnection(args.addr)) return { proceedNative: false };
      }
      // 全部依赖安装成功后关闭依赖清单浮层，把舞台交回主资源安装流程
      phase4InstallOverlayStore.closeBundledSheet();
    }

    // 2. `ext.pluginInstall` 接管与两段式模式分流
    let pi = normalized.pluginInstall;
    let available = installedPlugins;
    if (!args.authorizedInstaller && args.ext?.installerPlugin && pi && pi.deliveryMode !== "companion") {
      const installer = args.ext.installerPlugin;
      const link = await requiredFlow.prepare(installer, args.resourceName, args.addr);
      if (!link || !isActiveConnection(args.addr)) return { proceedNative: false };
      available = (await fetchInstalledPlugins().catch(() => [])).filter(p =>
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
      pi = { ...fresh.pluginInstall, pluginId: verified.pluginId, fallbackMode: "block" };
    }
    if (!pi) {
      return { proceedNative: true };
    }

    if (pi.deliveryMode === "companion") {
      companionDevice.current = { deviceId: selectedDevice.id, resourceId: args.resourceId };
      startTwoStageProgress({
        resourceId: args.resourceId,
        resourceName: args.resourceName,
        deliveryMode: "companion",
        pluginName: pi.pluginName,
        phase: "stage1_installing",
        detail: "正在安装主程序…",
      });
      return { proceedNative: true, companionTakeover: pi };
    }

    const { decision } = await completeDirectTakeoverInstall({
      config: pi,
      resourceId: args.resourceId,
      resourceName: args.resourceName,
      resourceKind: args.resourceKind,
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

    switch (decision.action) {
      case "queued":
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
        return { proceedNative: true };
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
            return { proceedNative: true };
          }
          return { proceedNative: false };
        }
        showToast(decision.message, "error");
        return { proceedNative: false };
      case "blocked":
        showToast(decision.message, "error");
        return { proceedNative: false };
    }
  };

  /** 集市安装：下载 → 内存解密 → 直装（安装通道按表盘 id 自动留档，之后可编辑） */
  const startMarketInstall = (
    face: MarketFace,
    skipNativeConfirm = false,
    skipPhase4 = false,
    companionTakeover?: ResourcePluginInstallConfig,
  ) => {
    const inv = invoke;
    if (!inv) return;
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
            resourceId: face.id,
            resourceName: face.name,
            resourceKind: resourceKind(face) ?? face.restype ?? "watchface",
            version: face.appVersion ?? "1.0.0",
            versionCode: face.appVersionCode ?? null,
            ext: face.ext,
            isUpdate: Boolean(face.has_update),
            hasEntityPackage: hasRealEntityPackage(face.variantId),
            addr,
          });
          if (pre.proceedNative) {
            startMarketInstall(
              face,
              skipNativeConfirm,
              true,
              pre.companionTakeover,
            );
          }
        })();
        return;
      }
    }
    const firmwareMatch = marketFirmwareMatch(face);
    if (firmwareMatch) {
      if (!firmwareMatch.variant) {
        showToast(firmwareMatch.reason ?? "没有适配包", "error");
        return;
      }
      face = firmwareMatch.variant;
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
          name: pack ? face.name : moduleName(face.name, resourcePackage(face)), pack, module: !pack,
          notice: pack ? packNotice(resourceProfile(face)?.themeId || resourcePackage(face)) : "需先激活 Canopus。模块会改变系统行为，不兼容的版本可能导致设备反复重启。",
          deviceLabel: deviceCodeLabel(xiaomiDeviceCode),
          firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
          onConfirm: () => {
            setNativeInstallAsk(null);
            startMarketInstall(face, true, true, companionTakeover);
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
      }, face, face.ext?.requiredPlugin);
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
        name: face.name,
        deviceLabel: deviceCodeLabel(xiaomiDeviceCode),
        firmwareVersion: xiaomiDeviceInfo.firmwareVersion,
        onConfirm: () => {
          setNativeInstallAsk(null);
          startMarketInstall(face, true, true, companionTakeover);
        },
      });
      return;
    }
    installBusyRef.current = true;
    const isNative = !!firmwareTarget;
    const isApp = !isNative && isMarketQuickApp(face);
    const xiaomiQuickApp = isApp && deviceVendor() === "xiaomi";
    marketTarget.current = { face, addr, companionTakeover };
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
            void refreshQuickApps(addr, true);
          }
        } else {
          setMarketFaces(prev => prev.map(markInstalled));
          if (face.has_update) setMarketUpdateCount(prev => Math.max(0, prev - 1));
          void loadMarket(true);
        }
        setMarketDetail(prev =>
          prev && prev.id === face.id ? { ...prev, installed: true, has_update: false } : prev
        );
        // 从照片表盘页发起的安装：成功浮层直接给「去做壁纸」，不依赖服务端是否配了方案
        const photoTarget = photoInstallTargetRef.current;
        if (photoTarget && !isNative) {
          if (isActiveDevice(addr)) setInstalledGenPlan({ id: installedId || photoTarget, addr });
        }
        photoInstallTargetRef.current = null;
        if (paidBound) void refreshPaidProductsBg();
        void refreshPaidInstalls();
        if (face.officialComponent?.component === "canopus") {
          setInstalledNativeGuide({
            name: face.name, status: "Canopus 已安装，等待激活",
            steps: [{ title: "请在手环点 Run", desc: "切到 Canopus 激活表盘，点 Run，再回到原作品继续安装。" }],
          });
        } else if (isNative) {
          setInstalledNativeGuide(nativeGuide(face.name, resourceProfile(face)));
        }
        setInstallProgress(100);
        setProgressPhase(isNative ? "安装完成，请在手环上激活" : isApp ? "快应用已安装" : "表盘已安装");
        const linkedId = isApp ? resourcePackage(face) ?? installedId : installedId;
        if (linkedId) forgetInstalledResource(addr, isApp ? "appPackage" : "watchfaceId", linkedId);
        if (isNative || face.officialComponent || resourceProfile(face) || companionTakeover) {
          recordResource(selectedDevice.id, face, face.id, face.name, linkedId, companionTakeover ? "supplement" : undefined);
        }
        if (linkedId) writeLink(linkKey(addr, isApp ? "app" : "dial", linkedId), link);
        if (link) { finishRequired(addr, face.name, link, resourceProfile(face)?.installMode === "supplement"); return; }
        if (companionTakeover) updateTwoStageProgress({ phase: "stage1_succeeded" });
        setInstallSheetPhase("done");
        if (companionTakeover) {
          const installedPlugins = await fetchInstalledPlugins().catch(() => []);
          const ksSnapshot = getPluginSyncState().killSwitch;
          const { blockedPluginIds } = evaluateInstalledPluginsKillSwitch(
            installedPlugins,
            ksSnapshot.rules,
          );
          await completeTwoStageCompanionInstall({
            config: companionTakeover,
            resourceId: face.id,
            resourceName: face.name,
            resourceKind: resourceKind(face) ?? face.restype ?? "other",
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
        }
        if (!isApp && !isNative && installedId) void checkInstalledGenerator(addr, installedId);
      } catch (err) {
        photoInstallTargetRef.current = null;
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
    return dials.find(d => d.isCurrent && candidateIds.has(d.id)) ?? dials.find(d => candidateIds.has(d.id)) ?? null;
  };

  const isDialEditableOnDevice = (d: InstalledDial) =>
    !!editorFor("dial", d.id) || !luaIds.current[d.id] &&
    !nativeIds.current[d.id] &&
    selectedDevice.brand !== "vivo" &&
    (!invoke || !!archivedIds.current[d.id] || !!videoDialProjects[d.id]);

  /**
   * 「设备上的表盘」里属于**有新版本的免费集市表盘**的那些：表盘 id → 集市条目。
   * 数据来源 = 集市列表的 has_update + 包内 watchface_id；点「可更新」直接走集市安装。
   */
  const marketUpdateDials = (() => {
    const map = new Map<string, MarketFace>();
    for (const f of marketFaces) {
      if (!f.has_update) continue;
      const wid = (f.watchfaceId ?? "").trim();
      if (wid) map.set(wid, f);
    }
    // 免费原生应用走「快应用」分类，装到手表上也是载体表盘：同样按表盘 id 对上管理页
    for (const f of marketApps) {
      if (!f.has_update || isPaidMarketFace(f) || !isFirmwareBound(f) || !marketUsesDial(f)) continue;
      const wid = (f.watchfaceId ?? "").trim();
      if (wid) map.set(wid, f);
    }
    return map;
  })();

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
    return selectedDevice.brand === "vivo" ? "vivo" : "xiaomi";
  }

  /** 本机记着的 vivo 设备：账号页「VIVO 设备」卡与各处文案按品牌分流用 */
  const vivoDeviceList = mockDevicesList.filter(d => d.brand === "vivo");

  // 「连不上帮助页」打开时才查询官方健康 App 状态；离开页面后停止监听，回到前台自动刷新
  const connectHelpFitness = useFitnessAppStatus({
    vendor: deviceVendor(),
    enabled: currentStep === "connect_help",
  });

  // 视频页只在小米设备上展示；连接/切到 vivo 时如果还停在视频页，直接退回首页
  useEffect(() => {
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

  /**
   * 「设备上的表盘」里属于**有新版本的已购资源**的那些：表盘 id → 该资源与设备行。
   * 数据来源 = 本机安装记录（表盘 id）+ 已购列表的**逐包** has_update。
   * 只标真正变化的那个表盘（以前是整行可更新 → 一条链接的两个包都会被标）。
   */
  const paidUpdateDials = (() => {
    const map = new Map<string, { product: PaidProduct; variant: PaidVariant }>();
    for (const { p, v, hasUpdate } of paidResources.rows) {
      if (!hasUpdate || !v) continue;
      // 需要更新的包的表盘 id；老服务端没有逐包信息时只能整行标
      const needIds = new Set(
        (v.packages ?? [])
          .filter(pkg => pkg.needs_update)
          .map(pkg => (pkg.watchface_id ?? "").trim())
          .filter(Boolean)
      );
      const precise = needIds.size > 0;
      for (const r of paidInstalls) {
        if (r.product_id !== p.product_id || r.variant_id !== v.variant_id) continue;
        for (const id of r.dials) {
          if (!precise || needIds.has(id)) map.set(id, { product: p, variant: v });
        }
      }
    }
    return map;
  })();

  /**
   * 集市「快应用」分类里「已装 + 有新版本 + 当前设备装得上」的条目（含原生应用）。
   * 口径与列表行一致：免费条目看本机安装记录的 has_update，已购付费条目看已购设备行的 has_update。
   * - count：集市 Tab 小圆点与「快应用」分类标签的小点用；
   * - byPackage：「我的快应用」按包名对上，标「可更新」并直接走更新（付费走已购安装通道）。
   */
  const marketAppUpdates = (() => {
    const byPackage = new Map<string, { face: MarketFace; paid: { product: PaidProduct; variant: PaidVariant } | null }>();
    const purposes = new Set<ResourcePurpose>();
    let count = 0;
    const stateCtx = {
      paidProducts, paidFirmwareMatch, marketFirmwareMatch, isDeviceConnected, matchPaidVariant,
      variantMatchesVendor, deviceVendor, marketMatchesDevice, marketNinePro, marketBlockedForDevice,
      xiaomiDeviceInfo, selectedDevice,
    };
    const liveCtx = {
      quickApps,
      quickAppsLive: isDeviceConnected && !!connected.current.addr && quickAppsAddr.current === connected.current.addr,
    };
    for (const app of marketApps) {
      const paid = isPaidMarketFace(app);
      const isNative = isFirmwareBound(app);
      const st = marketInstallState(app, stateCtx);
      // 装不了的更新不亮点（列表行上按钮是置灰的，点了也只会弹提示）
      if (st.firmwareReason || st.blockedHere || !st.compatible) continue;
      if (!(paid ? st.ownedVariant?.has_update : app.has_update)) continue;
      let pkg: string | null = null;
      let installed: boolean;
      if (!marketUsesDial(app) && (isNative || !isMarketQuickApp(app))) {
        installed = !!(paid ? st.ownedVariant?.installed : app.installed);
      } else if (isNative) {
        const installedDial = findInstalledDialForMarketFace(app, st.ownedPaid, st.ownedVariant);
        const hasKnownDialId = !!(app.watchfaceId || "").trim() ||
          (st.ownedVariant?.packages ?? []).some(p => (p.watchface_id || "").trim());
        installed = !!(paid ? st.ownedVariant?.installed : app.installed) &&
          (!isDeviceConnected || !dials.length || !hasKnownDialId || !!installedDial);
      } else {
        pkg = ((paid && st.ownedPaid && st.ownedVariant
          ? (resourcePackage(st.ownedVariant) ?? resourcePackage(st.ownedPaid))
          : null) ?? resourcePackage(app)) || null;
        installed = !!isMarketQuickAppInstalled(pkg, !!(paid ? st.ownedVariant?.installed : app.installed), liveCtx);
      }
      if (!installed) continue;
      count += 1;
      purposes.add(resourcePurpose(app));
      if (pkg) {
        byPackage.set(pkg, {
          face: app,
          paid: paid && st.ownedPaid && st.ownedVariant ? { product: st.ownedPaid, variant: st.ownedVariant } : null,
        });
      }
    }
    return { count, byPackage, purposes };
  })();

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

  const dispatchPaidCompanion = async (
    product: PaidProduct,
    variant: PaidVariant,
    config: ResourcePluginInstallConfig,
    addr: string,
    deviceCode: string | null,
  ) => {
    const installedPlugins = await fetchInstalledPlugins().catch(() => []);
    const { blockedPluginIds } = evaluateInstalledPluginsKillSwitch(
      installedPlugins,
      getPluginSyncState().killSwitch.rules,
    );
    return completeTwoStageCompanionInstall({
      config,
      resourceId: product.product_id,
      resourceName: product.name,
      resourceKind: resourceKind(variant) ?? resourceKind(product) ?? "other",
      version: variant.latest_version ?? "1.0.0",
      versionCode: variant.versionCode ?? variant.version_code ?? null,
      deviceAddr: addr,
      deviceCode,
      deviceModel: connected.current.model || selectedDevice.model || null,
      isUpdate: Boolean(variant.has_update),
      installedPlugins,
      blockedPluginIds: new Set(blockedPluginIds),
      onRedeem: (decision) => {
        phase4InstallOverlayStore.showRedeem({
          resourceName: product.name,
          pluginId: decision.pluginId,
          pluginName: decision.pluginName,
          message: decision.message,
        });
      },
    });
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
      resourceId: product.product_id, resourceName: product.name, resourceKind: initial.resource_kind,
      hasEntityPackage: false, ext: initial.ext, addr,
      authorizedInstaller: {
        authorize: () => authorize(false, initial.delivery_permit),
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
    const mergedExt = { ...product.ext, ...variant?.ext };
    const missing = missingRequirement(mergedExt, variant ? resourceKind(variant) : resourceKind(product));
    if (missing) { showToast("无法核实必装组件「" + missing + "」，请刷新作品后重试", "error"); return; }
    if (isPurePluginDeliveryProduct(product)) {
      if (installBusyRef.current) return;
      installBusyRef.current = true;
      setInstallPreparing(product.product_id);
      void authorizePaidInstaller(product, addr, normalizeResourcePluginExt(product.ext).pluginInstall?.pluginId || "")
        .catch(err => {
          if (!showPaidAccessIssue(product, err)) showToast(err instanceof Error ? err.message : humanize(err, "install"), "error");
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
            resourceId: product.product_id,
            resourceName: product.name,
            resourceKind: (variant ? resourceKind(variant) : null) ?? resourceKind(product) ?? "watchface",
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
            runPaidInstall(product, variant, true, pre.companionTakeover, skipCanopusConfirm);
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
      const pack = isResourcePack(firmwareMatch.variant) || isResourcePack(product);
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
        const matchedVariant = firmwareMatch.variant;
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
          void completeQueuedCanopusCompanionInstall(
            async () => {
              await checkRuntime(addr, pack);
              return enqueueCanopusModuleInstall(request, !pack && skipCanopusConfirm);
            },
            () => {
              recordResource(selectedDevice.id, { ...matchedVariant, ext: mergedExt }, product.product_id, product.name, null, "supplement");
              return dispatchPaidCompanion(product, matchedVariant, companionTakeover, addr, deviceCode);
            },
          ).then(result => {
            if (result.message === rebootNotice) {
              recordResource(selectedDevice.id, { ...matchedVariant, ext: mergedExt }, product.product_id, request.name, null, "supplement");
              refreshCanopusInstalls.current();
            } else if (!result.ok && purchaseIssue(result.message, paidAfdianBound)) {
              showPaidAccessIssue(product, result.message);
            }
          }).finally(() => {
            installBusyRef.current = false;
          });
        } else {
          void queueDeviceResource(request, { ...matchedVariant, ext: mergedExt }, mergedExt?.requiredPlugin);
        }
        return;
      }
      if (!installBusyRef.current) {
        startPaidInstall(product, firmwareMatch.variant, null, false, companionTakeover);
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
      try {
        const info = (await inv("paid_latest_file", {
          deviceCode: xiaomiDeviceCode,
          productId: product.product_id,
          variantId: variant.variant_id
        })) as { files?: PaidFile[] } | null;
        const files = (info?.files ?? []).filter((f): f is PaidFile => !!f && !!f.file_id);
        if (files.length === 0) throw new Error("该设备暂无可用款式");

        const updateIds = new Set(variant.update_file_ids ?? []);
        const updateMode = !!variant.has_update && updateIds.size > 0;
        if (!updateMode) {
          if (files.length === 1) {
            startPaidInstall(product, variant, null, false, companionTakeover);
            return;
          }
          // 全新安装：多包体弹勾选列表（默认全选）
          setInstallPicker({
            product,
            variant,
            files,
            picked: files.map(() => true),
            updateMode: false,
            status: files.map(() => "normal"),
            companionTakeover,
          });
          return;
        }

        // 更新：只勾真正变化的包；没变的默认不勾（仍可手动勾选重装）
        const picked = files.map(f => updateIds.has(f.file_id));
        const needCount = picked.filter(Boolean).length;
        if (needCount === 0) {
          // 列表里的 file_id 与最新清单对不上（刚刷新过）→ 让后台重新核对
          installBusyRef.current = false;
          if (companionTakeover) clearTwoStageProgress();
          showToast("已是最新版本");
          void refreshPaidProductsBg();
          return;
        }
        // 只更新一个包：直接装，不弹选择框（不碰没变的那个包）
        if (needCount === 1) {
          const only = files.find((_, i) => picked[i]);
          if (only) {
            startPaidInstall(product, variant, [only.file_id], false, companionTakeover);
            return;
          }
        }
        const pkgByFile = new Map((variant.packages ?? []).map(p => [p.file_id, p]));
        setInstallPicker({
          product,
          variant,
          files,
          picked,
          updateMode: true,
          status: files.map(f => {
            const p = pkgByFile.get(f.file_id);
            if (!p) return "normal";
            if (p.new) return "new";
            return p.needs_update ? "update" : "latest";
          }),
          companionTakeover,
        });
      } catch (err) {
        installBusyRef.current = false;
        const error = humanize(err, "install_paid");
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
    startPaidInstall(p.product, p.variant, ids, false, p.companionTakeover);
  };

  /** 安装：下载 → 解密（内存）→ 传输 → 自动设为当前表盘（fileIds=null = 整组装；重试沿用上次勾的包体） */
  const startPaidInstall = (
    product: PaidProduct,
    variant: PaidVariant,
    fileIds: string[] | null,
    skipNativeConfirm = false,
    companionTakeover?: ResourcePluginInstallConfig,
  ) => {
    const inv = invoke;
    if (!inv) return;
    const addr = connected.current.addr;
    if (!isDeviceConnected || !addr) {
      installBusyRef.current = false;
      if (companionTakeover) {
        updateTwoStageProgress({ phase: "failed", error: "请先连接设备" });
      }
      showToast("请先连接设备", "error");
      return;
    }
    const firmwareMatch = paidFirmwareMatch(product);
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
    paidTarget.current = { product, variant, fileIds, companionTakeover };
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
        if (required && !link) return;
        openInstallSheet();
        deviceBusy.current = true;
        installBeat.current = Date.now();
        setInstalledGenPlan(null);
        const r = (await withStallGuard(
          inv("paid_install", {
            addr,
            productId: product.product_id,
            variantId: variant.variant_id,
            deviceName: connected.current.name || null,
            fileIds,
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
        if (!r?.cancelled && (r?.installed ?? 0) > 0 && (firmwareTarget || resourceProfile(variant) || resourceProfile(product) || companionTakeover)) {
          recordResource(selectedDevice.id, { ...variant, ext: { ...product.ext, ...variant.ext } },
            product.product_id, product.name, linkedIds[0], companionTakeover ? "supplement" : undefined);
        }
        const editor = link && !r?.cancelled && (r?.installed ?? 0) > 0 ? link : null;
        // 用户选了「装完当前就停」：成功浮层要如实说装了几个（不能假装全装完）
        setInstallPartial(
          r?.cancelled ? { installed: r.installed ?? 0, total: r.total ?? fileIds?.length ?? 0 } : null
        );
        setInstallProgress(100);
        const dispatchPaidCompanionStage2 = async () => {
          if (!companionTakeover) return;
          if (r?.cancelled) {
            updateTwoStageProgress({
              phase: "failed",
              error: "主程序安装已停止，配套素材未传送",
            });
            return;
          }
          updateTwoStageProgress({ phase: "stage1_succeeded" });
          await dispatchPaidCompanion(product, variant, companionTakeover, addr, xiaomiDeviceCode ?? code);
        };

        if (isApp) {
          setProgressPhase("快应用安装完成");
          void refreshQuickApps(addr, true);
          void refreshPaidProductsBg();
          void refreshPaidInstalls();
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
        const photoTarget = photoInstallTargetRef.current;
        if (isActiveDevice(addr)) {
          setInstalledGenPlan(photoTarget && !firmwareTarget ? { id: installedId || photoTarget, addr } : null);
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
        if (editor) { finishRequired(addr, product.name, editor); return; }
        setInstallSheetPhase("done");
        await dispatchPaidCompanionStage2();
        // 照片表盘的快捷入口：这个表盘要是有壁纸方案，成功浮层多一个「去做壁纸」
        if (!firmwareTarget && installedId) void checkInstalledGenerator(addr, installedId);
      } catch (err) {
        photoInstallTargetRef.current = null;
        const error = humanize(err, "install_paid", xiaomiQuickApp);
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
                model: connected.current.model || ""
              })) as { screen?: [number, number] | null } | null;
              dev = s?.screen ?? null;
            }
            const c = info?.canvas ?? null;
            if (c && dev && (c[0] !== dev[0] || c[1] !== dev[1])) {
              // 屏幕上一句话，尺寸细节只进 console（铁律：报错只给操作指引）
              console.error(
                `[model] 画布 ${c[0]}×${c[1]} ≠ 设备「${connected.current.name || "手环"}」${dev[0]}×${dev[1]}`
              );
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
        setInstallError(humanize(err, "install_local", xiaomiQuickApp));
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
  const localFileError = (err: unknown, reason?: string) => {
    if (installBusyRef.current) return;
    localInstall.current = null;
    setInstallSource("local");
    installKindRef.current = "device";
    setDialName("本地文件");
    setInstalledNativeGuide(null);
    setInstallError(reason || installIssue(err)?.reason || "无法读取安装文件，请重新选择文件");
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
    if (installBusyRef.current || localPackReading.current || nativeInstallAsk || installSheetPhase !== "idle") {
      showToast("请先完成当前安装操作", "info");
      return;
    }
    localPackReading.current = true;
    try {
      const item = await invoke(module ? "inspect_canopus_module" : "inspect_resource_pack", source) as {
        themeId?: string; moduleId?: string; name: string; version?: string | number; versionCode?: number | null; targets?: string[]; archiveSha256: string;
      };
      const id = module ? item?.moduleId : item?.themeId;
      if (!id || !item.name || !/^[0-9a-f]{64}$/i.test(item.archiveSha256) || !isActiveConnection(addr)) {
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
        try {
          if (!file.size) return localFileError("空文件");
          const ext = (file.name.split(".").pop() || "").toLowerCase();
          if ((ext === "crpack" || ext === "canopus") && file.size > 35 * 1024 * 1024) {
            localFileError("超过 35 MB");
            return;
          }
          if (file.size > 64 * 1024 * 1024) {
            showToast("本地安装文件不能超过 64 MB", "error");
            return;
          }
          const u8 = new Uint8Array(await file.arrayBuffer());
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
          localFileError(err);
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
    } catch {
      if (seq === localCheck.current) setDeviceIdFailed(true);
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
      if (p?.enabled && p.config) {
        setGenPlanError(null);
        apply(p);
        if (p.missing?.length) console.warn("[gen] 素材没下齐:", p.missing);
        return;
      }
      if (!p || p.code === "none") {
        // 这个表盘没有配方案：通用方案（照片 + 六个基础功能，不套模板）
        setGenPlanError(null);
        apply(genericGenPlan(screen, watchfaceId || undefined));
        return;
      }
      console.warn("[gen] 方案不可用:", p.code, p.reason);
      setGenPlan(null);
      setGenPlanError(p.reason || "壁纸方案加载失败，请连网重开这一页");
    } catch (err) {
      if (stale()) return;
      console.warn("[gen] 取方案失败:", err);
      setGenPlan(null);
      setGenPlanError("壁纸方案加载失败，请连网重开这一页");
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
      // 列表还没刷到它（极少见）：退回管理页，让用户自己点开
      resetStackTo("main/manage");
      showToast("点开刚装的表盘，就能做壁纸", "info");
      return;
    }
    const album = currentStep === "photo_trial" ? trialAlbumRef.current : undefined;
    handleOpenDialEdit(dial, "main/manage", album);
    showToast(album?.length ? "已带入作品壁纸，确认后即可应用" : "选好照片就能制作壁纸", "info");
  };

  /** 照片缩一份给预览用（预览在画布上画，缩图就够；生成时才用原图） */
  const shrinkForPreview = (dataUrl: string, maxSide = 1200): Promise<string> =>
    new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        if (k >= 1) {
          resolve(dataUrl);
          return;
        }
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        const ctx = c.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.92));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });

  /** 生成器里给某一层选照片（原图留着出图，另缩一份给预览画布） */
  const pickGenPhoto = (layerIdx: number) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = PHOTO_ACCEPT;
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("cancel", () => input.remove());
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      void (async () => {
        try {
          const u8 = new Uint8Array(await file.arrayBuffer());
          // 选择器被第三方文件管理器无视时，这里按文件头兜底：只收浏览器能解码的静态图
          const mime = sniffImageMime(u8);
          if (!mime || mime === "image/gif") {
            showToast("这里只能选静态图片（JPG、PNG、WebP）", "error");
            return;
          }
          const b64 = bytesToB64(u8);
          const raw = b64ToDataUrl(b64, mime);
          // 原图直接进合成 = 按手机原图分辨率解码（4000 万像素 ≈ 160MB RGBA，还会再拷一份），
          // 低内存手机上应用会被系统杀掉。成品最大边只到设备屏宽（≤520），2048 已经过剩。
          const capped = await shrinkForPreview(raw, 2048);
          const prev = await shrinkForPreview(capped, 1200);
          setGenLayers(cur => {
            const next = [...cur];
            next[layerIdx] = { prev, full: dataUrlToB64(capped) || b64 };
            return next;
          });
          setGenActive(layerIdx);
        } catch (err) {
          showToast(humanize(err, "generator"), "error");
        }
      })();
    });
    input.click();
  };

  /** 改某一层的参数（缺参数时用默认值补齐） */
  const setGenParam = (layerIdx: number, patch: Partial<GenParams>) => {
    setGenParams(cur => {
      const next = [...cur];
      const photo = genPlan?.config?.photos[layerIdx];
      next[layerIdx] = { ...(photo ? defaultGenParams(photo) : {}), ...(next[layerIdx] || {}), ...patch };
      return next;
    });
  };

  /** 某一层恢复默认（不是「重置全部」——拍立得两张图各管各的） */
  const resetGenLayer = (layerIdx: number) => {
    const photo = genPlan?.config?.photos[layerIdx];
    setGenParams(cur => {
      const next = [...cur];
      next[layerIdx] = photo ? defaultGenParams(photo) : {};
      return next;
    });
  };

  const setGenSolidMode = (layerIdx: number, solid: boolean) => {
    if (!genPlan?.config?.photos[layerIdx]) return;
    setGenSolidModes(cur => {
      const next = [...cur];
      next[layerIdx] = solid;
      return next;
    });
    const lastFill = genLastFill.current[layerIdx];
    if (!solid) {
      setGenParam(layerIdx, { fill: undefined });
    } else if (isGenHexColor(lastFill)) {
      setGenParam(layerIdx, { fill: lastFill });
    }
  };

  /** 选一个纯色（色板或自定义）：立即生效，并记住这一层上次的颜色 */
  const setGenFillColor = (layerIdx: number, color: string) => {
    if (!isGenHexColor(color)) return;
    genLastFill.current[layerIdx] = color;
    setGenSolidMode(layerIdx, true);
  };

  /**
   * 预览：**与 Rust 合成同一套语义，但画在 WebView 的画布上**。
   *
   * 为什么不用 Rust 预览：每动一下滑杆都要「合成 → 编码 PNG → 过 IPC → <img> 解码」，
   * 手指拖动画像时根本跟不上（用户 2026-10-16 反馈「几乎没法用」）。
   * 这里跟底图网站同一套做法（canvas 2D 直接画），拖动 60 帧跟手；
   * **点「生成」仍然走 Rust** —— 成品图的尺寸与质量以 Rust 那条为准。
   *
   * 语义对照（改一边要改另一边）：
   *   - cover×1.15 基准：底图按整画布、框内照片按画框窗口（`genRefFrameOf`）
   *   - 相框自带的倾角 → 框内照片跟着转；用户的旋转是在它之上叠加
   *   - 压暗 = 在图片范围上盖黑（与网站 `drawUserImage` 一致）
   *   - 模糊 = 画布像素的高斯（Chromium 直接给 ctx.filter 做）
   *   - 位移记在各自参考框的旋转坐标系里（拖动时反旋转，见 genDragDelta）
   *   - 最后按方案的画布圆角裁一遍：手环 9/10 圆角到顶 = 跑道屏
   */
  const drawGenPreview = () => {
    const cv = genCanvasRef.current;
    const cfg = genPlan?.config;
    if (!cv || !cfg) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const W = cfg.canvas.w;
    const H = cfg.canvas.h;
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = "none";
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    if (cfg.photos.some((photo, i) =>
      photo.base === "canvas" && !genLayers[i]?.full && !genEffParams[i]?.fill
    )) {
      drawEmptyLayerGrid(ctx, W, H);
    } else {
      ctx.fillStyle = "#262A33";
      ctx.fillRect(0, 0, W, H);
    }

    const drawFrame = () => {
      const fimg = genFrame.current.img;
      // 相框素材尺寸不一致就居中，与 Rust 的 blit 一致
      if (fimg && fimg.complete && fimg.naturalWidth) {
        ctx.drawImage(
          fimg,
          (W - fimg.naturalWidth) / 2,
          (H - fimg.naturalHeight) / 2,
          fimg.naturalWidth,
          fimg.naturalHeight
        );
      }
    };
    let frameDrawn = false;
    cfg.photos.forEach((photo, i) => {
      const p = { ...defaultGenParams(photo), ...(genEffParams[i] || {}) };
      if (cfg.frameBehindPhoto && !frameDrawn && photo.base === "frame") {
        drawFrame();
        frameDrawn = true;
      }
      const win = photo.base === "frame" ? cfg.frame?.window || null : null;
      // 纯色：裁进这一层的形状后整块填色，不参与照片的六个基础功能
      // （与 Rust `compose` 的 fill 分支同一套语义）
      if (p.fill) {
        ctx.save();
        if (win) {
          const r = Math.max(0, Math.min(win.radius || 0, win.w / 2, win.h / 2));
          ctx.beginPath();
          ctx.save();
          ctx.translate(win.x + win.w / 2, win.y + win.h / 2);
          ctx.rotate(((win.rot || 0) * Math.PI) / 180);
          roundRectPath(ctx, -win.w / 2, -win.h / 2, win.w, win.h, r);
          ctx.restore();
          ctx.clip();
        }
        ctx.fillStyle = p.fill;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        return;
      }
      const url = genLayers[i]?.prev || "";
      const img = url ? genImgs.current.get(url) : null;
      if (!img || !img.complete || !img.naturalWidth) return;
      // 拖动中：用实时位移画（不经过 React 状态，手指停/松才写回去）
      const live = genLiveDrag.current;
      if (live && live.layer === i) {
        p.dx = live.dx;
        p.dy = live.dy;
      }
      const c = photo.controls;
      const ref = win ? { x: win.x, y: win.y, w: win.w, h: win.h } : { x: 0, y: 0, w: W, h: H };
      const baseRot = win ? win.rot || 0 : 0;
      const cover = Math.max(ref.w / img.naturalWidth, ref.h / img.naturalHeight) * 1.15;
      const sc = cover * Math.max(0.02, resolveCtl(c.scale, p.scale));
      const darken = Math.min(1, Math.max(0, resolveCtl(c.darken, p.darken)));
      const blur = Math.max(0, resolveCtl(c.blur, p.blur));
      const rot = baseRot + resolveCtl(c.rotation, p.rotation);

      ctx.save();
      // 框内那张：先裁进画框的圆角（裁完的路径是画布坐标，再画图片）
      if (win) {
        const r = Math.max(0, Math.min(win.radius || 0, win.w / 2, win.h / 2));
        ctx.beginPath();
        ctx.save();
        ctx.translate(win.x + win.w / 2, win.y + win.h / 2);
        ctx.rotate(((win.rot || 0) * Math.PI) / 180);
        roundRectPath(ctx, -win.w / 2, -win.h / 2, win.w, win.h, r);
        ctx.restore();
        ctx.clip();
      }
      const cx = ref.x + ref.w / 2;
      const cy = ref.y + ref.h / 2;
      // 模糊在画布像素上做（与 Rust 一致）：边缘先延展再模糊，避免画布四周透出黑边
      drawClampedBlur(ctx, W, H, blur, c => {
        c.save();
        c.translate(cx + (p.dx || 0), cy + (p.dy || 0));
        c.rotate((rot * Math.PI) / 180);
        c.scale(sc * (p.flipX ? -1 : 1), sc * (p.flipY ? -1 : 1));
        c.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        if (darken > 0) {
          // 压暗盖在图片范围上（同一个变换里），与网站一致
          c.globalAlpha = darken;
          c.fillStyle = "#000000";
          c.fillRect(-img.naturalWidth / 2, -img.naturalHeight / 2, img.naturalWidth, img.naturalHeight);
          c.globalAlpha = 1;
        }
        c.restore();
      });
      ctx.restore();
    });

    if (!frameDrawn) drawFrame();

    // 屏幕圆角裁切交给外层 DialPreviewFrame 的 Squircle，
    // 画布内不再做 destination-in 裁切，避免两层圆角叠出细黑缝。
  };

  /** 照片位图缓存：同一个 data URL 只解码一次（解码完回调重画） */
  const ensureGenImg = (url: string): HTMLImageElement | null => {
    if (!url) return null;
    const hit = genImgs.current.get(url);
    if (hit) return hit.complete && hit.naturalWidth ? hit : null;
    const im = new Image();
    im.onload = () => setGenFrameTick(t => t + 1);
    im.onerror = () => genImgs.current.delete(url);
    im.src = url;
    genImgs.current.set(url, im);
    return null;
  };

  /** 取相框素材（按色号）：走 Rust 从本机缓存读，只拿一次，切色号才重取 */
  const loadGenFrame = async () => {
    const inv = invoke;
    const plan = genPlan;
    const session = binSession.current;
    const wfid = plan?.watchfaceId || session?.model?.watchfaceId;
    if (!inv || !plan?.config || !wfid) return;
    const key = `${wfid}#${genColor ?? "first"}`;
    if (genFrame.current.key === key) return;
    genFrame.current = { key, img: null };
    try {
      const url = (await inv("watchface_generator_frame", {
        watchfaceId: wfid,
        configJson: JSON.stringify(plan.config),
        colorI: genColor
      })) as string | null;
      if (!url) return;
      const im = new Image();
      im.onload = () => {
        if (genFrame.current.key === key) {
          genFrame.current = { key, img: im };
          setGenFrameTick(t => t + 1);
        }
      };
      im.src = url;
    } catch (err) {
      console.warn("[gen] 相框素材取不到:", err);
    }
  };

  /**
   * 预览里拖动 = 平移当前层照片。
   * 相框有倾角时把屏幕位移**反旋转**再累加（照抄底图网站的 getDragDelta）——
   * 位移记在画框自己的坐标系里，所以拖起来是「顺着画面」的。
   * 拖动过程只重画画布（不经过 React 状态），松手才把值写回去：手指跟得上。
   */
  const genDragStart = useRef({ x: 0, y: 0, dx: 0, dy: 0 });

  const genDragDelta = (clientX: number, clientY: number) => {
    const cv = genCanvasRef.current;
    const cfg = genPlan?.config;
    const photo = cfg?.photos[genActive];
    if (!cv || !cfg || !photo) return;
    // 纯色层没有位移，拖动不响应
    if (genEffParams[genActive]?.fill) return;
    const rect = cv.getBoundingClientRect();
    if (rect.width <= 0) return;
    const k = cfg.canvas.w / rect.width; // CSS px → 画布 px
    const win = photo.base === "frame" ? cfg.frame?.window : null;
    const r = rotateVec(
      (clientX - genDragStart.current.x) * k,
      (clientY - genDragStart.current.y) * k,
      win && win.rot ? -win.rot : 0
    );
    genLiveDrag.current = {
      layer: genActive,
      dx: genDragStart.current.dx + r.x,
      dy: genDragStart.current.dy + r.y
    };
    drawGenPreview();
  };

  const genDragCommit = () => {
    const live = genLiveDrag.current;
    if (live) {
      genLiveDrag.current = null;
      setGenParam(live.layer, { dx: live.dx, dy: live.dy });
    }
  };

  /** 按当前参数合成一张成品（不上列表）：「生成」「保存」与「快应用换壁纸」共用同一条 */
  const genRenderOnce = async (): Promise<string | null> => {
    const inv = invoke;
    const plan = genPlan;
    const session = binSession.current;
    if (!inv || !plan?.config) return null;
    const trial = currentStep === "photo_trial";
    if (!trial && !session?.model) return null;
    return (await inv("watchface_generator_render", {
      watchfaceId: trial ? plan.watchfaceId || "" : session?.model?.watchfaceId || "",
      configJson: JSON.stringify(plan.config),
      paramsJson: JSON.stringify(genEffParams),
      // 纯色层不传照片：Rust 见 fill 就按遮罩填色
      photosB64: genLayers.map((l, i) => (genEffParams[i]?.fill ? "" : (l.full || l.prev || ""))),
      colorI: genColor
    })) as string | null;
  };

  /** 成品进壁纸列表（列表是头插的：最新的在最前） */
  const genPushWallpaper = (png: string) => {
    const total = wallpapers.length + 1;
    setWallpapers(prev => [`data:image/png;base64,${png}`, ...prev]);
    wallpaperMeta.current = [
      { b64: png, crop: null, name: `生成壁纸 ${total}`, generated: true },
      ...wallpaperMeta.current
    ];
    setCurrentWallpaperIndex(0);
    return total;
  };

  /** 生成/保存之后把这一页的编辑现场清干净（照片、参数、拖拽、解码缓存） */
  const resetGenEditing = (cfg: GenConfig) => {
    setGenLayers(cfg.photos.map(() => ({ prev: "", full: "" })));
    setGenParams(cfg.photos.map(ph => defaultGenParams(ph)));
    setGenSolidModes(cfg.photos.map(() => false));
    {
      const frameIdx = cfg.photos.findIndex(ph => ph.base === "frame");
      setGenActive(frameIdx >= 0 ? frameIdx : 0);
    }
    genImgs.current = new Map();
    genLiveDrag.current = null;
    genLastFill.current = {};
  };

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

  const restoreGenPoppedHistory = () => {
    if (!genPoppedHistoryRef.current) return;
    genPoppedHistoryRef.current = false;
    navDepth.current += 1;
    try {
      window.history.pushState({ panfang: true, route: "generator" }, "", "#generator");
    } catch {
      /* 忽略 */
    }
  };

  const cancelGenExitAsk = () => {
    setGenExitAsk(false);
    restoreGenPoppedHistory();
  };

  const leavePhotoGeneratorPage = (toastMsg: string) => {
    genBackGuardRef.current = null;
    if (genPoppedHistoryRef.current) {
      genPoppedHistoryRef.current = false;
      if (navStack.current.length <= 1) {
        resetStackTo("main/manage", undefined, "back");
      } else {
        navStack.current = navStack.current.slice(0, -1);
        applyRoute(currentRoute(), "back");
      }
    } else {
      goBackOr("main/manage");
    }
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
        restoreGenPoppedHistory();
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
  useEffect(() => {
    if (currentStep === "photo_generator" && genDirty) {
      genBackGuardRef.current = () => {
        setGenExitAsk(true);
        return true;
      };
    } else {
      genBackGuardRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStep, genDirty]);

  const restoreDialPoppedHistory = () => {
    if (!dialPoppedHistoryRef.current) return;
    dialPoppedHistoryRef.current = false;
    navDepth.current += 1;
    try {
      window.history.pushState({ panfang: true, route: "dial-edit" }, "", "#dial-edit");
    } catch {
      /* 忽略 */
    }
  };

  const cancelDialExitAsk = () => {
    setDialExitAsk(false);
    restoreDialPoppedHistory();
  };

  const leaveDialEditPage = () => {
    dialBackGuardRef.current = null;
    setDialEditDirty(false);
    setDialExitAsk(false);
    if (dialPoppedHistoryRef.current) {
      dialPoppedHistoryRef.current = false;
      if (navStack.current.length <= 1) {
        resetStackTo("main/manage", undefined, "back");
      } else {
        navStack.current = navStack.current.slice(0, -1);
        applyRoute(currentRoute(), "back");
      }
    } else {
      goBackOr("main/manage");
    }
  };

  useEffect(() => {
    if (currentStep === "dial_edit" && dialEditDirty) {
      dialBackGuardRef.current = () => {
        setDialExitAsk(true);
        return true;
      };
    } else {
      dialBackGuardRef.current = null;
    }
  }, [currentStep, dialEditDirty]);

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
      } catch {
        if (mySeq === genOverlaySeq.current) setGenOverlayUrl(null);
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

  // 从视频 / 景深页进来绑定：文案要说「解锁模板权限」，别让人以为只同步已购资源
  const paidBindForTemplate =
    afterBindRef.current === "video" || afterBindRef.current === "depth";
  // 浏览器授权等待中（轮询在跑）：主按钮改成「我已授权，立即检查」
  const paidAwaiting = !paidAfdianBound && paidMode === "oauth" && !!paidOauthUrl;

  // 主界面（底部 4 个 Tab）不整体播放动效：底栏稳住不动，由内部当前 Tab 播放一次缩放淡入；
  // 其余页面（进入或返回上一级子页）整体播放一次原版缩放淡入。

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
    refreshDeviceDetails,
    goToDeviceSection,
    installStallCanCancel: !resourceQueue && installStallCanCancel,
    resourceQueueCancel: resourceQueue === "queued" ? { pending: cancelingResource, run: cancelResource } : undefined,
    humanize,
    TOAST_GAP,
    activeTab,
    toast,
    bottomBarH,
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
    marketSortRevision,
    paidMarketKey,
    paidResources,
    paidUpdateCount: paidResources.updates.all,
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
    marketUpdateCount,
    marketDetail,
    resourceHistory,
    setResourceHistory,
    openResourceHistory,
    marketScreen,
    marketColumns,
    marketNinePro,
    marketDeviceCode,
    marketBlockedForDevice,
    marketTagsSelected,
    marketTagMenu,
    setMarketTagMenu,
    marketTagWrapRef,
    marketQuery,
    setMarketQuery,
    marketBannerIndex,
    setMarketBannerIndex,
    marketBannerRef,
    marketOwnedAsk,
    setMarketOwnedAsk,
    marketOwnedRefreshing,
    marketOwnedAskTitleId,
    marketMode,
    activePluginId,
    openPluginManage,
    openMarketPluginDetail,
    pluginContext,
    requiredFlow,
    editorFor,
    requiredPluginForApp,
    openRequiredAppPlugin,
    openLinkedEditor,
    openPluginDetail,
    openPluginRun,
    pluginRunBackGuardRef,
    pluginDetailBackGuardRef,
    marketApps,
    appCatalogue,
    marketAppsLoaded,
    marketAppsLoading,
    marketAppsError,
    marketAppQuery,
    setMarketAppQuery,
    marketAppCat,
    setMarketAppCat,
    marketAppCatMenu,
    setMarketAppCatMenu,
    uninstallingId,
    trialPicker,
    setTrialPicker,
    closeMarketFilters,
    toggleMarketTag,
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
    uninstallingQuickAppPkg,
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
    tabPluginsScroll,
    tabManageScroll,
    tabSettingsScroll,
    paidDialsScroll,
    marketDetailScroll,
    photoTemplatesScroll,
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
    setAppUpdatePrompt,
    videoNoticeOpen,
    appUpdateKnown,
    runAppUpdateCheck,
    ackVideoNotice,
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
      installErrorText.includes(unknownInstall) ? "请确认安装结果" :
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
    pageAnimSeq,
    navDepth,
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
    openOrderActivation: async () => {
      // 授权轮询成功时原生端会写入会话，等正在执行的请求结束后再展示激活账号。
      stopPaidOauthPoll();
      setPaidBusy(false);
      const route = currentRoute();
      await pendingOauthPoll.current?.catch(() => undefined);
      if (currentRoute() === route) setOrderClaimOpen(true);
    },
    requestOrderClaim: () => {
      if (paidAfdianBound) {
        stopPaidOauthPoll();
        setPaidBusy(false);
        const route = currentRoute();
        void pendingOauthPoll.current?.catch(() => undefined).then(() => {
          if (currentRoute() === route) setOrderClaimOpen(true);
        });
        if (!pendingOauthPoll.current) setOrderClaimOpen(true);
        return;
      }
      setSecondaryGuard({ kind: "order_claim" });
    },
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
    genPoppedHistoryRef,
    dialPoppedHistoryRef,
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
    trialWorkId,
    genPlanError,
    genRenderOnce,
    resetGenEditing,
    loadGenPlan,
    drawGenPreview,
    openPhotoTrial,
    creatorCanvas,
    setDismissCreatorSheet,
    refreshCanopusInstalls,
    refreshPaidProductsBg,
    openPhotoTemplatesFlow,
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
    switchMarketMode,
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
    marketAppUpdates,
    deviceVendor,
    vivoDeviceList,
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
    pageAnimClass,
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
  const tabViewport = useTabMotion(
    ctx.currentStep === "main" ? ctx.activeTab : null,
    ctx.marketMode,
    ctx.marketMode !== "watchface" ? ctx.marketAppsLoaded : ctx.marketLoaded,
  );
  useEffect(() => {
    const bridge = initPluginFrontBridge({
      getSavedDevices: () =>
        ctx.accountDevices.current
          .filter((d): d is typeof d & { mac: string } => Boolean(d.mac))
          .map(d => ({
            name: d.name || d.model || d.mac,
            addr: d.mac,
          })),
      getAppearance: () =>
        document.documentElement.classList.contains("dark") ? "dark" : "light",
    });

    let disposed = false;
    let unsubExternalFile: (() => void) | null = null;
    let unsubQueueTask: (() => void) | null = null;
    let lastKillSwitchRefreshAt = 0;
    let killSwitchRefreshInFlight = false;
    const KILL_SWITCH_MIN_INTERVAL_MS = 5 * 60_000;

    const triggerBackgroundKillSwitchSync = (force = false) => {
      if (disposed || killSwitchRefreshInFlight) return;
      const now = Date.now();
      if (!force && now - lastKillSwitchRefreshAt < KILL_SWITCH_MIN_INTERVAL_MS) return;
      killSwitchRefreshInFlight = true;
      lastKillSwitchRefreshAt = now;
      void fetchInstalledPlugins()
        .catch(() => [] as InstalledPluginInfo[])
        .then((installed) => {
          if (disposed) return;
          return syncPluginUpdatesAndKillSwitch({ installed });
        })
        .catch(() => {})
        .finally(() => {
          killSwitchRefreshInFlight = false;
        });
    };

    const unsubReadySync = subscribePluginReadyState(() => {
      const readyState = getPluginReadyState();
      if (readyState.ready && !readyState.failClosed) {
        triggerBackgroundKillSwitchSync(lastKillSwitchRefreshAt === 0);
      }
    });
    const onVisibilitySync = () => {
      if (document.visibilityState === "visible") {
        triggerBackgroundKillSwitchSync(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibilitySync);

    void subscribeExternalFileOpenEvents((req) => {
      if (disposed) return;
      if (/\.(crpack|canopus)$/i.test(req.fileName)) {
        if (/^content:\/\//i.test(req.uriOrPath)) void ctx.openLocalPack.current({ path: req.uriOrPath }, /\.canopus$/i.test(req.fileName));
        else {
          if (req.temporary) void cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          ctx.showToast("请从盘坊的本地安装入口选择文件", "info");
        }
        return;
      }
      void (async () => {
        const installed = await fetchInstalledPlugins().catch(() => null);
        if (!installed) {
          if (!disposed) ctx.showToast("无法读取插件列表，请稍后重试", "error");
          if (req.temporary) await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          return;
        }
        if (disposed) {
          if (req.temporary) await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          return;
        }
        const ksSnapshot = getPluginSyncState().killSwitch;
        const { blockedPluginIds } = evaluateInstalledPluginsKillSwitch(
          installed,
          ksSnapshot.rules,
        );
        const matches = matchInstallExtensionPlugins(
          req.fileName,
          installed,
          new Set(blockedPluginIds),
        );
        if (matches.length === 0) {
          if (req.temporary) {
            await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          }
          ctx.showToast(
            `没有可用的插件能打开此文件`,
            "info",
          );
          return;
        }
        const addr = ctx.connected.current.addr || ctx.selectedDevice.id || "";
        if (!addr) {
          if (req.temporary) {
            await cleanupStagedExternalFile(req.uriOrPath).catch(() => {});
          }
          ctx.showToast("请先连接支持此文件的小米设备", "info");
          return;
        }
        void installExtensionQueue.enqueue({
          request: req,
          matches,
          deviceAddr: addr,
          deviceCode: ctx.marketDeviceCode,
          deviceModel: ctx.connected.current.model || ctx.selectedDevice.model || null,
        });
      })();
    }).then((fn) => {
      if (disposed) fn();
      else unsubExternalFile = fn;
    });

    void subscribePluginQueueTaskEvents((ev) => {
      const status = ev.status?.toLowerCase();
      if (status === "succeeded" || status === "completed") {
        const addr = ctx.connected.current.addr || ctx.selectedDevice.id || "";
        if (addr) void ctx.refreshDials(addr, true);
        if (!ev.plugin) ctx.refreshCanopusInstalls.current();
      }
    }).then((fn) => {
      if (disposed) fn();
      else unsubQueueTask = fn;
    });

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilitySync);
      unsubReadySync();
      unsubExternalFile?.();
      unsubQueueTask?.();
      installExtensionQueue.cancelAll();
      phase4InstallOverlayStore.resetAll();
      clearStandalonePluginQueueState();
      void bridge.dispose();
    };
  }, [ctx.accountDevices]);
  if (ctx.webViewTooOld !== null && !ctx.appUpdate?.mandatory) {
    return <WebViewGateScreen major={ctx.webViewTooOld} onContinue={() => ctx.setWebViewTooOld(null)} />;
  }
  const {
    currentStep,
    pageAnimSeq,
    pageAnimClass,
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
    navDepth,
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
  const creator = binding ? afterBindRef.current :
    currentStep === "video_watchface" ? "video" :
    currentStep === "depth_watchface" ? "depth" :
    currentStep === "photo_trial" ? "photo" : null;

  return (
    <AppContext.Provider value={ctx}>
      <IconContext.Provider value={{ weight: "bold" }}>
        <div
          className={`min-h-screen bg-[var(--pf-page)] ${
            invoke ? "" : "md:bg-[#0C0D0E] md:p-6"
          } flex items-center justify-center p-0 select-none font-sans`}
        >
          {/* 手机容器：400px 上限只给桌面浏览器预览；Android/桌面打包端直接全屏铺满 */}
          <div
            ref={tabViewport}
            className={`w-full h-[100dvh] ${
              invoke
                ? ""
                : "md:max-w-[400px] md:h-[844px] md:rounded-[44px] md:shadow-[0_20px_50px_rgba(0,0,0,0.3)]"
            } bg-[var(--pf-page)] relative flex flex-col overflow-hidden`}
          >
            {ctx.showAgreementNotice && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={ctx.agreementIsUpdate ? "用户协议与隐私政策已更新" : "用户协议与隐私政策"}
                className="absolute inset-0 z-[130] bg-[var(--pf-mask)] backdrop-blur-[3px] flex items-center justify-center px-5"
              >
                <div className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] p-6 text-left">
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
              </div>
            )}
            {/* 核心内容视口容器：MainTabsView 常驻底层不走 display:none（防止顶栏 backdrop-filter 离屏缓冲被销毁闪烁），子页覆盖在上方 */}
            <div className="flex-1 relative overflow-hidden">
            <MainTabsView />
            {currentStep !== "main" && (!creator || binding) && <div
              key={`page-${currentStep}-${pageAnimSeq}`}
              className={`absolute inset-0 z-10 flex flex-col overflow-hidden bg-[var(--pf-page)] ${pageAnimClass}`}
            >
              <OnboardingPages />
              <SettingsSubPages />
              {currentStep === "device_detail" && <DeviceDetailPage />}
              <PaidAndPhotoPages />
              <MarketDetailPage />
              <Suspense fallback={null}>
              {currentStep === "dial_edit" && <DialEditorPage />}
              {currentStep === "photo_generator" && <WallpaperGenPage />}
              </Suspense>
              {currentStep === "plugin_manage" && (
                <PluginManagePage
                  onBack={() => goBackOr("main/plugins")}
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
                  onUninstalled={() => goBackOr("plugin/installed")}
                  backGuardRef={ctx.pluginDetailBackGuardRef}
                  onOpenExternalUrl={ctx.openExternal}
                  onToast={showToast}
                />
              )}
              {currentStep === "plugin_run" && (
                <PluginRunPage
                  pluginId={ctx.activePluginId}
                  onBack={() => goBackOr("plugin/installed")}
                  onOpenDetail={ctx.openPluginDetail}
                  backGuardRef={ctx.pluginRunBackGuardRef}
                  onToast={showToast}
                />
              )}
              <AboutPages />
            </div>}
            {creator && creator !== "market_detail" && (
              <div className={binding ? "hidden" : `absolute inset-0 z-10 flex flex-col overflow-hidden bg-[var(--pf-page)] ${pageAnimClass}`}>
              <Suspense fallback={null}>
              {creator === "photo" && ctx.trialFace && <PhotoTrialPage face={ctx.trialFace} />}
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
              onInternalDepthChange={(delta) => {
                navDepth.current = Math.max(0, navDepth.current + delta);
              }}
              onInstallTask={runInstallTask}
              onInstalled={() => {
                const addr = selectedDevice.id;
                if (addr) void refreshDials(addr, true);
              }}
              onOpenPaid={() => {
                afterBindRef.current = "video";
                goPaidBindPage();
              }}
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
              onOpenPaid={() => {
                afterBindRef.current = "depth";
                goPaidBindPage();
              }}
              backGuardRef={depthBackGuardRef}
              onInstallTask={runInstallTask}
              onInternalDepthChange={(delta) => {
                navDepth.current = Math.max(0, navDepth.current + delta);
              }}
              onInstalled={() => {
                const addr = selectedDevice.id;
                if (addr) void refreshDials(addr, true);
              }}
              showToast={showToast}
            />
          )}

              </Suspense>
              </div>
            )}
            </div>

            <AppOverlays />
            <ResourceHistorySheet history={ctx.resourceHistory} onClose={() => ctx.setResourceHistory(null)} />
            <PluginHostOverlays
              onOpenPluginRun={ctx.openPluginRun}
              onToast={showToast}
            />
            {!deferUpdatePrompt(ctx.showAgreementNotice, ctx.installSheetPhase, ctx.pluginSheet?.phase) && (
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
      </IconContext.Provider>
    </AppContext.Provider>
  );
}
