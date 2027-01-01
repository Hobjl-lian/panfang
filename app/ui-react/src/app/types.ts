import type { DiagScene, DiagTicket } from "../smartDiag";
import type { FirmwareResource, PhotoDetection, LatestChangelog, MarketFace } from "../tauri";

export type SmartDiagRequest = {
  scene: DiagScene;
  startedAt: number;
  result: Promise<DiagTicket | null>;
};


export type FlowStep = "welcome" | "vivo_scan" | "login" | "device_select" | "main" | "paid_bind" | "paid_dials" | "connect_help" | "onboarding_guide" | "dial_edit" | "about_app" | "open_source_licenses" | "install_confirm" | "photo_generator" | "settings_account" | "settings_device" | "settings_appearance" | "device_detail" | "device_music" | "device_playlist" | "device_recordings" | "plugin_manage" | "plugin_detail" | "plugin_run" | "market_quick" | "market_categories" | "market_category" | "market_ranking" | "market_updates" | "market_detail" | "video_watchface" | "depth_watchface" | "photo_home" | "photo_templates" | "photo_trial";

/** 逐包更新状态（服务端 packages + App 安装快照逐包比较后补上 needs_update/new） */
export interface PaidPackageStatus extends PhotoDetection {
  file_id: string;
  file_name?: string;
  watchface_id?: string | null;
  version?: string | null;
  /** bin（小米）/ rpk（vivo） */
  format?: "bin" | "rpk" | string;
  needs_update?: boolean;
  new?: boolean;
}

/** 付费资源（服务端 /v1/me 的返回，只含有包体的设备行） */
export interface PaidVariant extends FirmwareResource {
  variant_id: string;
  /** 保留已购记录和设备匹配，维护期间暂停下载与更新。 */
  maintenance?: boolean;
  watchface_id?: string | null;
  name: string;
  device_models: string[];
  coverUrl?: string | null;
  cover_url?: string | null;
  screen: [number | null, number | null];
  /** xiaomi / vivo（老服务端没有这个字段，按包体扩展名兜底） */
  vendor?: "xiaomi" | "vivo" | string;
  latest_version: string | null;
  /** 最新版本的**整行内容指纹**（老口径；新逻辑优先用 packages 逐包比较） */
  latest_sha?: string | null;
  /** 最新版每个包的指纹与逐包更新状态 */
  packages?: PaidPackageStatus[];
  /** 真正需要下载/安装的包（变化或新增）；更新时默认只勾这些 */
  update_file_ids?: string[];
  /** 下面三个由 App 侧（paid_list 命令）按本机安装记录补上 */
  installed?: boolean;
  installed_version?: string | null;
  has_update?: boolean;
}
export interface PaidProduct extends FirmwareResource {
  block9Pro?: boolean;
  blockModels?: string | null;
  latestChangelog?: LatestChangelog | null;
  product_id: string;
  name: string;
  description?: string | null;
  tags?: string[];
  variants: PaidVariant[];
  coverUrl?: string | null;
  cover_url?: string | null;
  supports_depth?: boolean;
  video_template_id?: string | null;
}

/** 表盘 ID 对应的创作功能入口（由已购资源同步并缓存，供编辑页与安装浮层直达） */
export type DialFeatureEntry = {
  supportsDepth?: boolean;
  videoTemplateId?: string;
};

export type DepthDialProject = {
  id: string;
  title?: string;
  style_id?: string;
  style_name?: string;
  canvas_w?: number;
  canvas_h?: number;
  preview_b64?: string;
};

/**
 * `paid_list` 的响应（服务端 `/v1/me` 原样返回）：
 * 除了已购资源，还带一条「我是谁」——账号页要显示爱发电身份给卖家认人。
 * 老服务端没有 `afdian` 段，所以是可选。
 */
export interface PaidListResponse {
  products?: PaidProduct[];
  afdian?: { user_id?: string; name?: string } | null;
  afdian_bound?: boolean;
  auth_kind?: string;
  /** 会员档位（老服务端没有这段）：top = 尊享/金主，basic = 轻悦；口径是历史上买过就算
   *  `name` 是具体称呼（尊享 / 金主 / 轻悦）；老服务端没有，按 tier 兜底 */
  member?: { is_member?: boolean; tier?: "top" | "basic" | null; name?: string | null } | null;
}

/** 一个版本里的包体（`paid_latest_file` 的 files 项；勾选安装用 file_id） */
export interface PaidFile {
  displayName?: string;
  display_name?: string;
  name?: string;
  file_id: string;
  file_name?: string;
  size?: number;
  watchface_id?: string | null;
  version?: string | null;
}

/** 本机安装记录（`paid_installs_get`）：某个设备行上次装的是哪个版本 + 装出来的表盘 id */
export interface PaidInstallRecord {
  product_id: string;
  variant_id: string;
  version: string;
  sha: string;
  dials: string[];
  at: number;
}

export interface DeviceItem {
  id: string;
  name: string;
  model: string;
  /** 电量：未连接设备时拿不到真值 → null（界面显示 --%） */
  battery: number | null;
  /** 设备品牌：缺省当小米（兼容旧数据）；vivo 设备只在本机存在，不来自小米云端 */
  brand?: "xiaomi" | "vivo";
}

export interface InstalledDial {
  id: string;
  name: string;
  isCurrent: boolean;
  isPhotoDial?: boolean;
}

export interface InstalledQuickApp {
  packageName: string;
  name: string;
  version?: string;
  versionCode?: number;
  /** 集市快应用条目：带上它就按集市卸载，顺带清掉本机安装记录 */
  marketApp?: MarketFace;
}


export type VideoDialProject = {
  id: string;
  title?: string;
  style_id?: string;
  style_name?: string;
  canvas_w?: number;
  canvas_h?: number;
  preview_b64?: string;
  preview_composited?: boolean;
  preview_url?: string;
};


export interface ContainerCard {
  /** 模型里的槽位序号（演示态没有真实槽位 → null，只做界面预览） */
  slot: number | null;
  /** 槽位名（顶部槽位 / 底部数据槽 / 槽位 N） */
  label: string;
  /** 候选文案（界面显示这一列；重名时会带「(2)」这种后缀） */
  options: string[];
  /** 候选对应的真实动作序号（与 options 一一对应，下发用；演示态为空） */
  ids: number[];
  /**
   * 当前选中的候选**动作序号**——容器的身份只认它，不认名字：
   * .bin 里两个不同动作可以同名（内容不同），按名字会「一起选中」且选中的那个下发不出去。
   */
  selectedId: number | null;
  /** 当前选中的文案（只用于显示） */
  selected: string;
  /**
   * 用户是否**点过**这张卡片。下发判据是它，而不是「选中的是不是默认项」——
   * 列表第一项就是该槽位的默认项，用「等于默认项＝没改动」会让**第一项永远发不出去**
   * （2026-10-07 用户报的「第一个怎么点都应用不上」就是这么来的）。
   */
  touched: boolean;
}

/**
 * 候选名字去重：同一个槽位里出现重复名字时，给第 2、3… 个加「(2)」「(3)」后缀。
 * 为什么需要：文件里两个候选同名时界面完全分不清谁是谁（身份仍走动作序号，这里只管看得见）。
 */

export type AccordionSection = "style" | "color" | `container-${number}` | null;

/** 读取本地持久化开关（无 localStorage / 无值时退回默认值） */

export type TabKey = "home" | "market" | "manage" | "settings";

/**
 * 一级页的标题（首页没有大标题，只有设备胶囊）。
 * 标题渲染在全局顶栏里：初始在内容流的 68px 处、32px 大标题；往上滚时缩小并滑到顶部居中。
 */

export type OnboardingSource = "xiaomi" | "vivo";


export interface ActionMenuItem {
  label: string;
  ariaLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ActionMenuState {
  id: string;
  label: string;
  items: ActionMenuItem[];
  pos: { left: number; top: number };
}

export interface PersistedUi {
  /** 页面栈（栈底 = 根页面：登录页或一级界面） */
  stack: string[];
  profile: { nickname: string; phoneTail: string; avatarInitial: string } | null;
  device: DeviceItem | null;
  dials: InstalledDial[];
  editingDial: InstalledDial | null;
}

/** 读取上次退出时的界面态（无 localStorage / 坏数据一律当没有） */
