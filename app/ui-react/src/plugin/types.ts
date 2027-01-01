/**
 * 盘坊（Wristry）创作者插件系统 — Phase 0B 前端类型定义
 *
 * 与轨道 A（`app/src-tauri/src/plugin/lifecycle.rs` / `permissions.rs` / `store.rs`）、
 * 轨道 B（`app/src-tauri/plugins/pluginwebview/src/models.rs`）及上游 FrontBridge / PluginSystem 精确对齐。
 */

/** 权限风险分级（对齐 shared/plugin-permissions.json 与方案 4.3 节） */
export type PluginRiskLevel =
  | "normal"
  | "sensitive"
  | "high_risk"
  | "unknown_permission";

/** 权限审批策略（对齐 permissions.rs::Approval） */
export type PluginPermissionApproval =
  | "rememberable"
  | "scoped_session_or_once"
  | "always_confirm";

/** 权限元数据规则（对齐 shared/plugin-permissions.json 与 PermissionDefinition） */
export interface PluginPermissionRule {
  /** 规范权限名（如 "socket.tcp.listen" / "device" / "mass" / "queue.firmware"） */
  raw_name: string;
  /** 历史兼容别名 */
  aliases: string[];
  /** 对应 WIT 接口名 */
  wit_name: string;
  /** 运行时操作名 */
  operation: string;
  /** 风险等级 */
  risk: PluginRiskLevel;
  /** 审批策略 */
  approval: PluginPermissionApproval;
  /** 中文展示名 */
  name_zh: string;
  /** 风险提示与能力说明 */
  description_zh: string;
  /** 支持的 API Level 列表 */
  api_levels: number[];
  /** manifest 中声明名（如 queue.firmware -> queue） */
  declared_as?: string | null;
}

/** 权限生效范围（对齐 store.rs::PermissionScope） */
export type PluginPermissionScope =
  | { kind: "session" }
  | { kind: "remembered" }
  | { kind: "scoped"; device: string };

/** 单条权限授权记录（对齐 store.rs::PermissionGrant） */
export interface PluginPermissionGrant {
  permission: string;
  scope: PluginPermissionScope;
}

/** 单插件权限快照（对齐 lifecycle.rs::PluginPermissionSnapshot） */
export interface PluginPermissionSnapshot {
  pluginId: string;
  failClosed: boolean;
  definitions: PluginPermissionRule[];
  unknownPermissions: string[];
  unknownPermissionClassification: string;
  grants: PluginPermissionGrant[];
}

/** 上游 PluginManifest 子集（对齐 pluginsystem/src/manifest.rs） */
export interface PluginManifestInfo {
  id?: string | null;
  storage_dirs?: boolean | null;
  install_extensions?: string[];
  name: string;
  icon: string;
  version: string;
  description: string;
  author: string;
  website: string;
  entry: string;
  wasi_version: number;
  api_level: number;
  permissions: string[];
  additional_files?: string[];
  enableSettingsButton?: boolean | null;
  disable_default_padding?: boolean | null;
  web_entry?: string | null;
  runtime?: unknown;
}

/** 插件运行状态（对齐 lifecycle.rs::installed_info） */
export type InstalledPluginStatus =
  | "blocked"
  | "disabled"
  | "running"
  | "waiting_runtime"
  | "installed";

/** 已安装插件信息（精确对齐 lifecycle.rs::InstalledPluginInfo） */
export interface InstalledPluginInfo {
  pluginId: string;
  name: string;
  version: string;
  apiLevel: number;
  enabled: boolean;
  loaded: boolean;
  blocked: boolean;
  status: InstalledPluginStatus | string;
  packageSha256?: string | null;
  iconUrl?: string | null;
  manifest: PluginManifestInfo;
}

/** `plugin_frontend_ready` 握手返回值（精确对齐 lifecycle.rs::PluginReadyResult） */
export interface PluginReadyResult {
  ready: boolean;
  generation: number;
  initializing: boolean;
  failClosed: boolean;
  errors: string[];
}

/** API 5 插件网页入口载荷（精确对齐 lifecycle.rs::PluginWebEntryPayload） */
export interface PluginWebEntryPayload {
  sessionId: string;
  pluginId: string;
  pluginName: string;
  runtimeGeneration: number;
  generation: number;
  html: string;
  title?: string;
  entryPath?: string | null;
}

/** 暂存后的 `.abp` 本地文件信息（精确对齐 pluginwebview/src/models.rs::StagedAbpFile） */
export interface StagedAbpFile {
  path: string;
  fileName: string;
  size: number;
  temporary: boolean;
}

/** 清理暂存 `.abp` 临时文件结果（精确对齐 pluginwebview/src/models.rs::CleanupStagedAbpResult） */
export interface CleanupStagedAbpResult {
  removed: boolean;
}

/** API 5 `plugin_web_request` 响应（精确对齐 lifecycle.rs::PluginWebResponse） */
export interface PluginWebResponse {
  payload: string;
}

/** 安全区边距（精确对齐 pluginwebview/src/models.rs::SafeAreaInsets） */
export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** 独立隔离 WebView 命令状态（精确对齐 pluginwebview/src/models.rs::PluginWebViewStatus） */
export interface PluginWebViewStatus {
  supported: boolean;
  active: boolean;
  platform: string;
  sessionId?: string | null;
  message?: string | null;
}

/**
 * Rust → 前端 FrontBridge 请求载荷
 * 精确对齐 `repos/AstroBox-NG/src-tauri/modules/frontbridge/src/lib.rs::FrontInvokeRequest`
 */
export interface FrontInvokeRequest {
  id: number;
  method: string;
  clientId?: string;
  requestId: string;
  /** 绝对 UNIX 毫秒时间戳；前端收包或完成时若已过期直接拒收 */
  deadlineAt?: number;
  /** 调用方观测到的前端就绪代次；不匹配时丢弃旧代次响应 */
  readinessGeneration?: number;
  payload?: unknown;
}

/**
 * 前端 → Rust FrontBridge 响应载荷
 * 精确对齐 `repos/AstroBox-NG/src-tauri/modules/frontbridge/src/lib.rs::FrontInvokeResponse`
 */
export interface FrontInvokeResponse {
  id: number;
  success: boolean;
  data?: unknown;
  error?: string;
  readinessGeneration?: number;
}

/**
 * 独立无 IPC WebView 发出的 RPC 请求事件（`pluginwebview://rpc-request`）
 * 精确对齐 `pluginwebview/src/models.rs::RpcRequestEvent`
 */
export interface PluginWebViewRpcRequest {
  sessionId: string;
  pluginId: string;
  generation: number;
  requestId: string;
  method: string;
  /** UTF-8 JSON 字符串负载（<= 256 KiB） */
  payload: string;
}

/**
 * 独立无 IPC WebView 生命周期与攻防事件（`pluginwebview://lifecycle`）
 * 精确对齐 `pluginwebview/src/models.rs::LifecycleEvent`
 */
export interface PluginWebViewLifecycleEvent {
  sessionId: string;
  pluginId: string;
  generation: number;
  event:
    | "opened"
    | "ready"
    | "connected"
    | "probe_result"
    | "navigation_state"
    | "closing"
    | "error"
    | "closed"
    | "destroyed"
    | string;
  detail?: unknown;
}

/** API 5 独立 WebView 攻防测试单项结果 */
export interface SecurityProbeItem {
  id: string;
  name: string;
  group?: "A" | "B" | string;
  passed: boolean;
  detail?: string;
}

/** API 5 独立 WebView 攻防测试汇总报告 */
export interface SecurityProbeReport {
  allPassed: boolean;
  passedCount: number;
  totalCount: number;
  items: SecurityProbeItem[];
  timestamp: number;
  raw?: unknown;
}

// ---------------------------------------------------------------- FrontBridge 13 个方法协议载荷

/** `host/device/get_device_list` 单条已保存设备记录 */
export interface StoredDeviceRecord {
  name: string;
  addr: string;
}

/** `host/storage/local/get_json` 请求 */
export interface LocalStorageGetPayload {
  key: string;
}

/** `host/storage/local/set_json` 请求 */
export interface LocalStorageSetPayload {
  key: string;
  value: unknown;
}

/** `host/storage/local/set_json` 响应 */
export interface LocalStorageAck {
  success: boolean;
}

/** `host/dialog/show_dialog` 按钮定义 */
export interface PluginDialogButton {
  id: string;
  primary: boolean;
  content: string;
}

/** `host/dialog/show_dialog` 请求（对齐 dialog.rs WebsiteDialogPayload） */
export interface PluginDialogRequest {
  plugin: string;
  dialogType: "alert" | "input";
  info: {
    title: string;
    content: string;
    buttons: PluginDialogButton[];
  };
}

/** `host/dialog/show_dialog` 响应（对齐 dialog.rs WebsiteDialogResult） */
export interface PluginDialogResult {
  clickedBtnId: string;
  inputResult: string;
}

/** `host/file/open_picker` 请求 */
export interface FrontFilePickerPayload {
  context?: string;
  options?: {
    multiple?: boolean;
    directory?: boolean;
    filters?: Array<{ name: string; extensions: string[] }>;
    defaultPath?: string;
  };
}

/** `host/i18n/load_json` 请求 */
export interface I18nLoadJsonPayload {
  content: string;
}

/** `host/register/request_permission` 请求 */
export interface PermissionRequestPayload {
  operation: string;
  params?: Record<string, unknown>;
}

/** `host/register/request_permission` 响应 */
export interface PermissionResponsePayload {
  granted: boolean;
}

/** `host/ui/render_size` 请求与响应 */
export interface RenderSizeRequestPayload {
  plugin: string;
}

export interface RenderSizeResponse {
  width: number;
  height: number;
}

/** `host/file/add_to_queue` 请求 */
export interface FileAddToQueuePayload {
  files: string[];
}

/** `host/queue/add_plugin_install` 请求 */
export interface QueueAddPluginInstallPayload {
  plugin: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  deviceAddr: string;
  resourceType: "quickapp" | "watchface" | "firmware" | "canopus" | "res_pack" | string;
  path: string;
  watchfaceId?: string | null;
}

/** `host/queue/add_plugin_install` 响应 */
export interface QueueAddPluginInstallResponse {
  taskId: string;
}

/** `host/queue/cancel_plugin_task` 请求 */
export interface QueueCancelPluginTaskPayload {
  plugin: string;
  taskId: string;
}

/** 插件安装进度事件（`astrobox://pluginsystem/progress`） */
export interface PluginProgressEvent {
  plugin: string;
  stage: string;
  detail?: string | null;
}

/** 插件列表变更事件（`astrobox:plugin-list-changed`） */
export interface PluginListChangedEvent {
  name: string;
  action: string;
  version?: string | null;
  loaded: boolean;
  disabled: boolean;
  generation: number;
}

// ---------------------------------------------------------------- Phase 2：API 2–4 元素树与卡片协议

/** 上游 AstroBox API 2–4 白名单组件类型（43 类 WIT ElementType + TEXT 文本卡片原语 = 44 类） */
export type PluginElementType =
  | "BUTTON"
  | "INPUT"
  | "TEXTAREA"
  | "SWITCH"
  | "SLIDER"
  | "PROGRESS"
  | "SELECT"
  | "OPTION"
  | "IMAGE"
  | "VIDEO"
  | "AUDIO"
  | "SVG"
  | "DIV"
  | "SPAN"
  | "P"
  | "TEXT"
  | "GRID"
  | "SCROLL_AREA"
  | "CODE"
  | "CARD"
  | "TABS_ROOT"
  | "TABS_LIST"
  | "TABS_TRIGGER"
  | "TABS_CONTENT"
  | "CONTEXT_MENU_ROOT"
  | "CONTEXT_MENU_TRIGGER"
  | "CONTEXT_MENU_CONTENT"
  | "CONTEXT_MENU_ITEM"
  | "CONTEXT_MENU_SEPARATOR"
  | "DIALOG_ROOT"
  | "DIALOG_TRIGGER"
  | "DIALOG_CONTENT"
  | "DIALOG_TITLE"
  | "DIALOG_DESCRIPTION"
  | "DIALOG_CLOSE"
  | "DROPDOWN_MENU_ROOT"
  | "DROPDOWN_MENU_TRIGGER"
  | "DROPDOWN_MENU_CONTENT"
  | "DROPDOWN_MENU_ITEM"
  | "DROPDOWN_MENU_SEPARATOR"
  | "TOOLTIP"
  | "CHECKBOX"
  | "SEPARATOR"
  | "BADGE";

/** 上游 AstroBox API 2–4 全部 14 类 UI 事件 */
export type PluginUiEventType =
  | "CLICK"
  | "HOVER"
  | "CHANGE"
  | "INPUT"
  | "FOCUS"
  | "BLUR"
  | "MOUSEENTER"
  | "MOUSELEAVE"
  | "POINTERDOWN"
  | "POINTERUP"
  | "POINTERMOVE"
  | "KEY-DOWN"
  | "KEY-UP"
  | "LONG-PRESS";

/** 单个元素挂载的事件监听 */
export interface PluginEventListener {
  id: string;
  event: PluginUiEventType;
}

/** 原始元素树节点（兼容 API 2 无 props 历史格式与 API 3/4 含 props 格式） */
export interface RawPluginElementNode {
  id?: string;
  type?: string;
  content?: string | null;
  event_listeners?: Array<{ id?: string; event?: string }> | null;
  /** API 2 历史节点可能省略 props */
  props?: Record<string, unknown> | null;
  styles?: Record<string, unknown> | null;
  width?: number | null;
  height?: number | null;
  without_default_styles?: boolean | null;
  children?: RawPluginElementNode[] | null;
}

/** `plugin-ui-render` 事件载荷（对齐 pluginsystem ui.rs / v3/ui.rs / v4/host/ui.rs） */
export interface PluginUiRenderEvent {
  name: string;
  id: string;
  /** 序列化后的 Element JSON 字符串（亦兼容对象形式） */
  ui: string | RawPluginElementNode;
}

/** `plugin-ui-render-to-text-card` 事件载荷 */
export interface PluginUiTextCardEvent {
  name: string;
  id: string;
  text: string;
}

/** 卡片注册信息（对齐 pluginsystem CardRegistration / CardType） */
export type PluginCardType = "ELEMENT" | "TEXT";

export interface CardRegistration {
  id: string;
  name: string;
  cardType: PluginCardType;
  pluginId?: string;
}

// ---------------------------------------------------------------- Phase 2：API 5 宿主运行态与控制

/** API 5 隔离 WebView 会话阶段 */
export type Api5SessionPhase =
  | "idle"
  | "opening"
  | "waiting_handshake"
  | "closing"
  | "ready"
  | "timeout"
  | "error"
  | "closed";

/** API 5 插件上报的导航态（title 按协议截断至 120 字符） */
export interface Api5NavigationState {
  title: string;
  canGoBack: boolean;
}

/** API 5 隔离容器运行态快照 */
export interface Api5SessionSnapshot {
  sessionId: string | null;
  pluginId: string | null;
  pluginName: string | null;
  runtimeGeneration: number;
  generation: number;
  phase: Api5SessionPhase;
  supported: boolean;
  platform: string;
  title: string;
  canGoBack: boolean;
  inFlightRpcCount: number;
  queuedRpcCount: number;
  maxConcurrentRpc: number;
  handshakeDeadlineAt: number | null;
  safeArea: SafeAreaInsets;
  lastError: string | null;
  startedAt: number | null;
}

// ---------------------------------------------------------------- Phase 2：CPython 懒下载运行环境

export type CpythonRuntimeStage =
  | "idle"
  | "checking"
  | "waiting_runtime"
  | "downloading"
  | "verifying"
  | "ready"
  | "canceled"
  | "error"
  | "unsupported";

export interface CpythonRuntimeAssetStatus {
  stage: CpythonRuntimeStage;
  version: string;
  expectedSha256: string;
  expectedBytes: number;
  downloadedBytes: number;
  progress: number;
  message?: string | null;
  error?: string | null;
  backendAvailable: boolean;
  updatedAt: number;
}

export interface CpythonRuntimeProgressEvent {
  stage: CpythonRuntimeStage | string;
  downloadedBytes?: number;
  totalBytes?: number;
  progress?: number;
  message?: string | null;
  error?: string | null;
}

// ---------------------------------------------------------------- Phase 2/3：插件市场 API 类型（精确对齐 server/src/plugins.rs）

export type PluginResourceInstallStatus =
  | "unsupported"
  | "unknown"
  | "declared"
  | "verified"
  | string;

export interface MarketPluginScreenshot {
  id: string;
  thumb_url?: string;
  url: string;
  w: number;
  h: number;
  sortOrder: number;
}

export interface MarketPluginKillSwitchNotice {
  id: string;
  action: string;
  reason: string;
}

export interface MarketPluginSummary {
  pluginZones?: string[];
  surgeScore?: number;
  id: string;
  manifestId?: string | null;
  manifestName: string;
  displayName: string;
  summary: string;
  category: string;
  iconUrl?: string | null;
  authorAlias: string;
  website?: string | null;
  supportedModels: string[];
  currentVersionId?: string | null;
  version: string;
  releaseSeq: number;
  apiLevel: number;
  runtime: "component" | "javascript" | "python" | string;
  permissions: string[];
  highRiskPermissions: string[];
  unknownPermissions: string[];
  installExtensions: string[];
  resourceInstallStatus?: PluginResourceInstallStatus;
  minAppVersion?: string | null;
  sha256Plain?: string;
  downloads: number;
  packageSize: number;
  updatedAt?: number | null;
}

export interface MarketPluginVersion {
  id: string;
  pluginId?: string;
  version: string;
  releaseSeq: number;
  apiLevel: number;
  runtime: string;
  wasiVersion?: number;
  entryFile?: string;
  webEntry?: string | null;
  packageSize: number;
  sha256Plain: string;
  changelog: string;
  privacyPolicyUrl?: string | null;
  /** 包中检测到的额外普通能力，仅用于提示，不参与授权。 */
  capabilityNotes?: string[];
  permissions: string[];
  highRiskPermissions: string[];
  unknownPermissions: string[];
  installExtensions: string[];
  additionalFiles?: string[];
  storageDirsMode?: string;
  resourceInstallStatus?: PluginResourceInstallStatus;
  minAppVersion?: string | null;
  createdAt?: number | null;
}

export interface MarketPluginDetail extends MarketPluginSummary {
  aliases: string[];
  description: string;
  sourceRepoUrl?: string | null;
  screenshots: MarketPluginScreenshot[];
  currentVersionId?: string | null;
  versions: MarketPluginVersion[];
  /** 与 supportedModels 保持同步，兼容旧消费方 */
  supportedDevices?: string[];
  createdAt?: number | null;
  killSwitch?: MarketPluginKillSwitchNotice | null;
}

export interface MarketPluginListResponse {
  items: MarketPluginSummary[];
  total: number;
  page: number;
  pageSize: number;
  revision?: number;
  etag?: string | null;
  notModified?: boolean;
}

export interface MarketPluginDownloadManifest {
  versionId: string;
  pluginId: string;
  version: string;
  releaseSeq?: number;
  apiLevel?: number;
  runtime?: string;
  sha256Plain: string;
  alg?: string;
  cipherSize?: number;
  sha256Cipher: string;
  fileNonce: string;
  keyWrap: {
    alg?: string;
    epk: string;
    salt: string;
    wrap_nonce: string;
    cipher: string;
  };
  size: number;
  downloadUrl: string;
  fallbackUrl?: string | null;
  expiresAt?: number | null;
}

export interface PluginKillSwitchRule {
  id: string;
  ruleVersion: number;
  matchType: "manifest_id" | "manifest_name" | "sha256" | string;
  matchValue: string;
  affectedVersions?: string[] | null;
  action: "disable" | "block_install" | string;
  reason: string;
  enabled: boolean;
  expiresAt?: number | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface PluginKillSwitchSnapshot {
  ruleVersion: number;
  fetchedAt: number;
  rules: PluginKillSwitchRule[];
}

export interface PluginUpdateEntry {
  pluginId: string;
  manifestId?: string | null;
  manifestName: string;
  displayName?: string;
  versionId: string;
  releaseSeq: number;
  version: string;
  apiLevel?: number;
  runtime?: string;
  sha256Plain?: string;
  packageSize?: number;
  minAppVersion?: string | null;
  changelog?: string;
}

export interface PluginUpdatesResponse {
  updates: PluginUpdateEntry[];
  killSwitch: PluginKillSwitchSnapshot;
  ruleVersion: number;
}

export interface RuntimeAssetEntry {
  id: string;
  runtime: string;
  version: string;
  sha256: string;
  size: number;
  downloadUrl: string;
  fallbackUrl?: string | null;
}

export interface RuntimeAssetsManifest {
  assets: RuntimeAssetEntry[];
  cpython?: RuntimeAssetEntry | null;
}

// ---------------------------------------------------------------- Phase 4：资源接管、捆绑依赖、自定义后缀与 Canopus 模块

/** 资源交付模式（兼容服务端 plugin_resource_bindings 与前端两段式 companion 模式） */
export type PluginDeliveryMode =
  | "entity_package"
  | "plugin_generated"
  | "plugin_authorized"
  | "companion";

/** 接管回退策略：block 阻断原生安装；fallback（服务端存为 download）允许回退盘坊原生安装 */
export type PluginFallbackMode = "block" | "fallback";

/** AstroBox resource-install 严格资源类型枚举（绝不透传 native_bin / plugin_managed） */
export type ResourceInstallType =
  | "quick_app"
  | "watchface"
  | "firmware"
  | "canopus"
  | "res_pack"
  | "other";

/** 精确对齐上游 AstroBox-NG `ResourceInstallRequest`（camelCase JSON） */
export interface ResourceInstallRequest {
  requestId: string;
  provider: string;
  resourceId: string;
  resourceName: string;
  resourceType: ResourceInstallType;
  downloadKey: string;
  version: string;
  versionCode?: number;
  deviceAddr: string;
  isUpdate: boolean;
  /** 合法 JSON 字符串，缺省为 `"null"`，UTF-8 长度 <= 16 KiB */
  data: string;
}

/** 精确对齐上游 `UnavailableReason`（snake_case） */
export type ResourceInstallUnavailableReason =
  | "missing"
  | "disabled"
  | "not_loaded"
  | "unsupported";

/** 精确对齐上游 `ResourceInstallOutcome`（5 种 outcome，tag="kind"） */
export type ResourceInstallOutcome =
  | { kind: "queued"; taskId?: string }
  | { kind: "redeem"; message: string }
  | { kind: "pass" }
  | { kind: "failed"; message: string }
  | { kind: "unavailable"; reason: ResourceInstallUnavailableReason };

export type BundledResourceMode = "required" | "recommend";

/** 单个捆绑依赖资源声明（对齐 `ext.bundledResources`） */
export interface BundledResourceSpec {
  type?: "resource" | "plugin";
  collection?: "market" | "products" | "plugins";
  paid?: boolean;
  priceText?: string;
  iconUrl?: string;
  feature?: string;
  available?: boolean;
  unavailableReason?: string;
  pluginInstallSpec?: (RequiredPlugin & {
    releaseSeq?: number;
    manifestId?: string | null;
    manifestName?: string;
    iconUrl?: string | null;
  }) | null;
  invalidMode?: boolean;
  id: string;
  name?: string;
  mode: BundledResourceMode;
  kind?: "plugin" | "watchface" | "quickapp" | "native_bin" | "canopus_module" | "other" | string;
  pluginId?: string | null;
  manifestId?: string | null;
  manifestName?: string | null;
  minVersion?: string | null;
  versionCode?: number | null;
  /** 编号和对象均可声明依赖。规范化后对象并入 bundledResources，编号保留在此。 */
  dependencies?: Array<string | (Omit<BundledResourceSpec, "mode"> & { mode?: BundledResourceMode })>;
  /** 嵌套子捆绑资源（自动展平并构图） */
  bundledResources?: BundledResourceSpec[];
}

/** 归一化后的 `ext.pluginInstall` 配置 */
export interface ResourcePluginInstallConfig {
  deliveryMode: PluginDeliveryMode;
  pluginId: string | null;
  pluginName: string;
  /** 原始配置数据，构造请求时会安全序列化为 JSON 字符串（<= 16 KiB） */
  data: unknown;
  fallbackMode: PluginFallbackMode;
  provider?: string;
  downloadKey?: string;
}

/**
 * 资源扩展元数据（兼容服务端 `load_bindings_map` 扁平输出与 AstroBox `ext.pluginInstall` 嵌套结构）
 */
export interface RequiredPlugin {
  pluginId: string;
  pluginName: string;
  versionId: string;
  version: string;
  sha256Plain: string;
}

// 仅随本轮安装对象传递，不接受服务端或缓存声明的安装结果。
export const installedBundleIds = Symbol("installedBundleIds");
export const afterBundleRoot = Symbol("afterBundleRoot");
export interface PaidSupplement {
  assetId: string;
  fileName: string;
  format: string;
  sizePlain: number;
  sha256Plain: string;
  protocolVersion: string | number;
  targetPackage: string;
  pluginId: string;
  pluginVersionId: string;
  pluginSha256Plain: string;
  reviewRevision: string | number;
}
export interface ResourcePluginExt {
  paidSupplement?: PaidSupplement | null;
  [installedBundleIds]?: string[];
  [afterBundleRoot]?: () => Promise<void>;
  resourceProfile?: import("../app/resourceProfile").ResourceProfile;
  featurePlugin?: RequiredPlugin | null;
  installerPlugin?: RequiredPlugin | null;
  requiredPlugin?: RequiredPlugin | null;
  deliveryMode?: PluginDeliveryMode | string;
  pluginId?: string | null;
  pluginName?: string;
  installData?: unknown;
  fallbackMode?: "block" | "download" | "fallback" | string;
  provider?: string;
  downloadKey?: string;
  pluginInstall?: {
    deliveryMode?: PluginDeliveryMode | string;
    pluginId?: string | null;
    pluginName?: string;
    plugin?: string;
    data?: unknown;
    installData?: unknown;
    fallbackMode?: "block" | "download" | "fallback" | string;
    provider?: string;
    downloadKey?: string;
  } | null;
  bundledResources?: Array<Record<string, unknown> | BundledResourceSpec>;
  supportedModels?: string[];
  exactFirmwares?: string[];
}

/** 两段式原生应用安装阶段 */
export type TwoStageInstallPhase =
  | "idle"
  | "stage1_installing"
  | "stage1_succeeded"
  | "stage2_dispatching"
  | "stage2_running"
  | "stage2_handed_off"
  | "completed"
  | "failed";

export interface TwoStageInstallState {
  resourceId: string;
  resourceName: string;
  deliveryMode: PluginDeliveryMode;
  pluginId?: string | null;
  pluginName: string;
  phase: TwoStageInstallPhase;
  queueStatus?: "queued" | "running" | null;
  stage1Label: string;
  stage2Label: string;
  taskId?: string | null;
  progress?: number | null;
  detail?: string | null;
  error?: string | null;
  updatedAt: number;
}

/** 外部自定义后缀文件打开请求 */
export interface ExternalFileOpenRequest {
  id: string;
  fileName: string;
  extension: string;
  uriOrPath: string;
  size?: number | null;
  temporary?: boolean;
  source?: "external_intent" | "local_picker" | string;
}

export interface InstallExtensionPluginMatch {
  plugin: InstalledPluginInfo;
  matchedExtension: string;
}

// ---------------------------------------------------------------- Phase 2：DeepLink 交互提示

export interface PluginDeepLinkNotice {
  scheme: "panfang" | "astrobox" | string;
  targetPlugin?: string | null;
  /** 脱敏后的路径摘要（严禁包含 token / 授权码等敏感查询参数） */
  redactedSummary: string;
  receivedAt: number;
}
