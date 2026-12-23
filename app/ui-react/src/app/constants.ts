import wp01 from "../assets/wallpapers/wp-01.svg";
import wp02 from "../assets/wallpapers/wp-02.svg";
import wp03 from "../assets/wallpapers/wp-03.svg";
import wp04 from "../assets/wallpapers/wp-04.svg";
import wp05 from "../assets/wallpapers/wp-05.svg";
import wp06 from "../assets/wallpapers/wp-06.svg";
import wp07 from "../assets/wallpapers/wp-07.svg";
import wp08 from "../assets/wallpapers/wp-08.svg";
import wp09 from "../assets/wallpapers/wp-09.svg";
import wp10 from "../assets/wallpapers/wp-10.svg";
import wp11 from "../assets/wallpapers/wp-11.svg";
import wp12 from "../assets/wallpapers/wp-12.svg";
import type { MarketFace } from "../tauri";
import type { SpotlightStep } from "../SpotlightTour";
import type { ContainerCard, DeviceItem, FlowStep, TabKey } from "./types";

export const DIAG_BANNER_TIMEOUT_MS = 10_000;
export const DIAG_BANNER_EXIT_MS = 170; // Same duration as .pf-mask-out.

export const DIAG_SUPPORT_CARD = "bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)]";
export const SETTINGS_ROW = "group grid w-full grid-cols-[2.25rem_minmax(0,1fr)_1.25rem] items-center gap-3 pf-gutter text-left active:bg-[var(--pf-bg-5)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--pf-primary)]";
export const DIAG_SUPPORT_ROW = `${SETTINGS_ROW} py-3.5`;
export const DIAG_SUPPORT_ICON = "grid size-9 place-items-center rounded-xl";
export const DIAG_SUPPORT_TITLE = "block pf-fs-16 font-semibold leading-tight text-[var(--pf-ink)]";
export const DIAG_SUPPORT_SUBTITLE = "mt-0.5 block pf-fs-13 leading-normal text-[var(--pf-muted)]";
export const DIAG_SUPPORT_TRAILING = "size-5 text-[var(--pf-i-50)] group-hover:text-[var(--pf-i-60)]";
export const DIALOG_ACTION_PAIR = "grid shrink-0 grid-cols-2 gap-3 px-5 pb-5";


export const DEVICE_CODE_LABELS: Record<string, string> = {
  xmb9p: "小米手环 9 Pro",
  xmb10p: "小米手环 10 Pro",
  xmb11: "小米手环 11",
  xmb10: "小米手环 10",
  xmb9: "小米手环 9",
  xmrw5: "红米手表 5",
  xmrw5xring: "红米手表 5 eSIM",
  xmrw6: "红米手表 6",
  xmws3: "Xiaomi Watch S3",
  xmws4: "Xiaomi Watch S4",
  xmws5: "小米 Watch S5"
};

/** 代号 → 展示名；认不出回落到「当前设备」（只用于文案，不参与任何匹配） */
export const deviceCodeLabel = (code?: string | null) =>
  (code && DEVICE_CODE_LABELS[code]) || "当前设备";

/**
 * 画一条圆角矩形路径（预览画布用；`roundRect` 是 Chrome 99+，旧内核走这条兜底）
 */

export const LEGAL_BASE = "https://api.hobjl-shop.top";

/** App 备案号（工信部要求：在 App 显著位置标明编号，并链接备案管理系统） */
export const APP_BEIAN_NO = "粤ICP备2026135374号-2A";
export const BEIAN_URL = "https://beian.miit.gov.cn/";

/**
 * 页面状态：停在那里画哪一屏。和下面的路由表分工不同 ——
 * 路由表说「用户能停在哪」（几条路、落在哪个 Tab、要不要恢复），这里说「停在那儿渲染什么」。
 * 路由表里每一行的 step 必须是这里的值（ROUTES 用 satisfies 卡着），写错名字编译就报错。
 * 安装过程不再占页面：统一由底部 <InstallSheet /> 浮层呈现（进度 → 成功 → 自动收起）。
 */
/** 剩余时间口语化：45 秒 / 2 分 30 秒 / 超过 1 小时。按 5 秒取整，免得数字一直跳。 */

export const MOCK_DEVICES: DeviceItem[] = [
  // id 就是蓝牙地址（真机也是这么用的）：演示态写成 MAC 形状，界面上的地址行才是真样式
  { id: "74:FB:17:AD:FF:A6", name: "Xiaomi 手环 10", model: "主力设备", battery: 78 },
  { id: "3C:AF:B7:F4:C6:75", name: "Xiaomi 手环 9 Pro", model: "备用", battery: 45 },
  { id: "E8:E6:09:10:46:FD", name: "Redmi Watch 5", model: "家庭", battery: 92 }
];

/** 管理页的「视频表盘 ID → 本地作品」映射（一个作品可能对应多个历史成品 ID） */

/** 已购资源 ID → 景深 / 视频模板功能映射缓存（离线进编辑页也能认出） */
export const DIAL_FEATURE_MAP_KEY = "pf_dial_feature_map_v1";

export const LARGE_STYLES = [
  "亮屏-玻璃拟物", "亮屏-极简线条", "亮屏-像素怀旧", "亮屏-数字排版",
  "亮屏-赛博霓虹", "亮屏-钛金质感", "息屏常显-极暗", "息屏常显-空心字",
  "息屏常显-单色红", "息屏常显-单色绿", "节电夜览-微光"
];

// 选项文案统一为「配色 1 / 配色 2 ...」，不使用色名与色板色块
export const LARGE_COLORS = [
  { name: "配色 1", hex: "#4361EE" },
  { name: "配色 2", hex: "#22252A" },
  { name: "配色 3", hex: "#D4973B" },
  { name: "配色 4", hex: "#4D8B6F" },
  { name: "配色 5", hex: "#9EABB8" },
  { name: "配色 6", hex: "#E85D04" },
  { name: "配色 7", hex: "#7209B7" },
  { name: "配色 8", hex: "#E63946" },
  { name: "配色 9", hex: "#2D6A4F" },
  { name: "配色 10", hex: "#DDBEA9" },
  { name: "配色 11", hex: "#1D3557" },
  { name: "配色 12", hex: "#70C1B3" }
];

export const LARGE_CONTAINERS_TOP = [
  "玻璃-细", "玻璃-粗", "普通-中", "无边框",
  "胶囊微光", "金属磨砂", "线条镂空", "双层重叠",
  "圆角矩阵", "极简单行", "色块底板"
];

export const LARGE_CONTAINERS_BOTTOM = [
  "玻璃-细", "玻璃-粗", "普通-中", "无边框",
  "三段切分", "大圆角卡", "双环仪表", "独立卡片",
  "心率优先", "能量环形", "步数进度"
];

// 多达 10+ 张正方形高精壁纸库预设（离线：本地渐变占位素材，不联网）
export const INITIAL_WALLPAPERS = [
  wp01, wp02, wp03, wp04, wp05, wp06,
  wp07, wp08, wp09, wp10, wp11, wp12
];

/**
 * 编辑页的一张「容器 N - 槽位名」卡片。
 * 卡片数量**跟着模型里的可编辑槽位走**（有几个槽位就几张，不写死两个、不限两个）。
 */

export const DEMO_CONTAINERS: ContainerCard[] = [
  { slot: null, label: "顶部槽位", options: LARGE_CONTAINERS_TOP, ids: [], selectedId: null, selected: LARGE_CONTAINERS_TOP[0], touched: false },
  { slot: null, label: "底部数据槽", options: LARGE_CONTAINERS_BOTTOM, ids: [], selectedId: null, selected: LARGE_CONTAINERS_BOTTOM[1], touched: false }
];

/** 快应用图标占位（浏览器预览用）：纯色圆角方块 + 首字 */
export const demoAppIcon = (bg: string, ch: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="22" fill="${bg}"/><text x="48" y="63" font-size="40" font-family="-apple-system,sans-serif" font-weight="600" fill="#fff" text-anchor="middle">${ch}</text></svg>`
  )}`;

/** 快应用列表的一句话简介：取完整简介（已去群号/链接）的第一句，最多 42 字 */

export const DEMO_MARKET_APPS: MarketFace[] = [
  {
    id: "demo_app_1", variantId: "demo_v_1", name: "节拍器",
    description: "可调速的节拍器，支持重音和震动提示，适合练琴和节奏训练。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#d97757", "节"),
    restype: "quickapp", author: "Zeora315", appVersion: "1.2.0", appVersionCode: 12, size: 180224
  },
  {
    id: "demo_app_2", variantId: "demo_v_2", name: "进制转换器",
    description: "二进制、八进制、十进制、十六进制相互转换，支持大数。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#4f7a6a", "进"),
    restype: "quickapp", author: "DDlhy", appVersion: "1.0.0", appVersionCode: 3, size: 20480,
    installed: true
  },
  {
    id: "demo_app_3", variantId: "demo_v_3", name: "2048N",
    description: "经典 2048 数字合并游戏，支持手势滑动与最高分记录。",
    tags: ["游戏"], screen: [212, 520], coverUrl: demoAppIcon("#c9a227", "2"),
    restype: "quickapp", author: "CJackHwang", appVersion: "2.1.0", appVersionCode: 21, size: 111616,
    has_update: true
  },
  {
    id: "demo_app_4", variantId: "demo_v_4", name: "矩阵计算器",
    description: "矩阵加减乘、转置、行列式与求逆，理工科随手腕计算。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#5b6bd6", "矩"),
    restype: "quickapp", author: "jes-benjamin", appVersion: "1.4.2", appVersionCode: 14, size: 171008
  },
  {
    id: "demo_app_5", variantId: "demo_v_5", name: "羊了个羊",
    description: "层层消除的休闲小游戏，一关比一关难。",
    tags: ["游戏"], screen: [212, 520], coverUrl: demoAppIcon("#3f8f5b", "羊"),
    restype: "quickapp", author: "HazeNoTea", appVersion: "1.0.3", appVersionCode: 3, size: 187392
  },
  {
    id: "demo_app_6", variantId: "demo_v_6", name: "ATRI",
    description: "基于 ATRI 主题的互动小应用，包含立绘与剧情片段。",
    tags: ["其他"], screen: [212, 520], coverUrl: demoAppIcon("#b2567a", "A"),
    restype: "quickapp", author: "liuyuze61", appVersion: "2.0.0", appVersionCode: 20, size: 4513792
  },
  {
    id: "demo_app_7", variantId: "demo_v_7", name: "腕上词典",
    description: "离线英汉词典，支持模糊匹配与生词本。",
    tags: ["工具"], screen: [212, 520], coverUrl: demoAppIcon("#6b5b8a", "词"),
    restype: "quickapp", author: "pcai7296", appVersion: "1.1.0", appVersionCode: 11, size: 2010112
  },
  {
    id: "demo_app_8", variantId: "demo_v_8", name: "天空消消乐",
    description: "三消玩法，支持连锁消除与道具，适合碎片时间。",
    tags: ["游戏"], screen: [212, 520], coverUrl: demoAppIcon("#4a8fb5", "消"),
    restype: "quickapp", author: "HazeNoTea", appVersion: "1.0.5", appVersionCode: 5, size: 209920
  }
];

/** 容器卡片的展开态：一个卡片一个（`container-<下标>`） */

export const APP_UPDATE_SNOOZE_KEY = "panfang.updateSnoozed";
export const APP_UPDATE_SNOOZE_MS = 24 * 3600 * 1000;

/** 视频表盘首次进入的使用说明：点过「我已知晓」后不再弹 */
export const VIDEO_NOTICE_ACK_KEY = "panfang.videoNoticeAck.v1";


export const TAB_TITLES: Record<TabKey, string | null> = {
  home: null,
  market: "集市",
  plugins: "插件",
  manage: "设备管理",
  settings: "设置",
};

/**
 * 折叠标题的几何口径（参考微信顶栏：标题离状态栏/挖孔留一段，但不把顶栏抬太高）：
 *   顶栏高 82；内容起点 = 顶栏高 + 12 = 94；收起后小标题顶 = 54（19px 字，下沿 73）。
 * 2026-11-24：整体下移 12px，给系统状态栏多留一点距离。
 * 标题只有两态：大标题在起点、小标题在顶部居中；中间不做位移与缩放。
 * 不用 env(safe-area-inset-top)：这台机器的 WebView 会把它报成整个状态栏高度，
 * 叠加后会多出一大截空白（2026-10-30 试过，页面被顶下去太多）。
 */
export const TOPBAR_H = "calc(var(--pf-status-bar-h, 38px) + 48px)";
export const TITLE_END_TOP = "calc(var(--pf-status-bar-h, 38px) + 12px)";
/** 大标题回归滚动流后，scrollTop 与橡皮筋上推之和超过 44px（迟滞 32px）自动切换为小标题 */
export const TITLE_SWITCH_AT = 44;

/**
 * 二级页统一顶栏：渲染在页面滚动容器**外面**（App 根层的绝对定位覆盖层），
 * 因此滚动、overscroll 回弹都不会带走它。内容顶部由 subpage-top 留出状态栏 + 56px。
 * 无遮罩 2 层裁切高度纯渐进模糊底 + 左侧返回 + 屏幕正中 17px 标题（与一级页折叠后的小标题同一水平线）。
 */

export const SECONDARY_PAGES: Record<string, { title: string; back: string }> = {
  vivo_scan: { title: "连接 vivo 手表", back: "welcome" },
  login: { title: "", back: "welcome" },
  settings_appearance: { title: "个性化", back: "main/settings" },
  settings_account: { title: "账号", back: "main/settings" },
  settings_device: { title: "设备与连接", back: "main/settings" },
  connect_help: { title: "怎么连上手环", back: "main/home" },
  onboarding_guide: { title: "使用指引", back: "main/home" },
  paid_bind: { title: "绑定爱发电", back: "main/home" },
  paid_dials: { title: "我的资源", back: "main/home" },
  photo_templates: { title: "相册表盘", back: "main/home" },
  device_detail: { title: "设备详情", back: "main/manage" },
  market_detail: { title: "资源详情", back: "main/market" },
  install_confirm: { title: "确认安装", back: "main/home" },
  about_app: { title: "关于应用", back: "main/settings" },
  about_developer: { title: "关于开发者", back: "about" },
  open_source_licenses: { title: "开源许可与致谢", back: "about" }
};

/** 生态阵营合作标识（集中配置，后续调整或下线只需改此处） */
export const ECOSYSTEM_PARTNER = {
  enabled: true,
  name: "SIXONE",
  badge: "SIXONE 生态成员",
  roleLabel: "生态阵营",
  summary: "盘坊已加入 SIXONE 生态阵营，携手拓展可穿戴设备体验，产品研发与技术支持由 Hobjl 独立负责。"
} as const;

/** 界面态持久化的键（登录凭证由 Rust 侧本地文件持久化，这里只存界面） */
export const UI_STORE_KEY = "panfang.ui";

/**
 * 已从设备列表移除的设备 id（mac）。
 * 小米账号里的设备删不掉也不该删 —— 这里只记住「列表里别再出现它」；
 * 「重新导入设备列表」会清空这个名单，把账号下的设备重新拉全（用户 2026-10-08 要求）。
 */
export const HIDDEN_DEVICES_KEY = "panfang.hiddenDevices";

/**
 * 本机记住的 vivo 设备（扫描发现、连接成功后写入）。
 * vivo 没有云端设备列表，刷新账号设备时不能被冲掉，所以单独存一份。
 * 只记地址与名字，openId 由 Rust 侧按地址保存在应用数据目录，前端不碰。
 */
export const VIVO_DEVICES_KEY = "panfang.vivoDevices";

/**
 * 首次启动在首屏选了哪一类手表（"xiaomi" / "vivo"）。
 * 只影响「启动时该不该强制登录」：vivo 不需要小米账号，选过 vivo 且本机有表就允许直接进主界面。
 */
export const ONBOARDING_KEY = "panfang.onboarding";


export const ROUTES = {
  welcome: { step: "welcome", tab: "home", persist: true },
  "vivo-scan": { step: "vivo_scan", tab: "home", persist: false },
  login: { step: "login", tab: "home", persist: true },
  devices: { step: "device_select", tab: "home", persist: true },
  paid: { step: "paid_bind", tab: "home", persist: true },
  "paid/dials": { step: "paid_dials", tab: "home", persist: true },
  "photo-trial": { step: "photo_trial", tab: "home", persist: false },
  "photo-templates": { step: "photo_templates", tab: "home", persist: true },
  "settings/account": { step: "settings_account", tab: "settings", persist: true },
  "settings/device": { step: "settings_device", tab: "settings", persist: true },
  "settings/appearance": { step: "settings_appearance", tab: "settings", persist: true },
  "plugin/installed": { step: "plugin_manage", tab: "plugins", persist: false },
  "plugin/detail": { step: "plugin_detail", tab: "plugins", persist: false },
  "plugin/run": { step: "plugin_run", tab: "plugins", persist: false },
  "connect-help": { step: "connect_help", tab: "home", persist: true },
  guide: { step: "onboarding_guide", tab: "home", persist: true },
  // 安装本身不再占路由（底部浮层呈现）；确认页仍是页面，重启后回到进来之前那一页
  "install-confirm": { step: "install_confirm", tab: "home", persist: false },
  "dial-edit": { step: "dial_edit", tab: "manage", persist: true },
  generator: { step: "photo_generator", tab: "manage", persist: true },
  video: { step: "video_watchface", tab: "home", persist: true },
  "depth-watchface": { step: "depth_watchface", tab: "home", persist: true },
  about: { step: "about_app", tab: "settings", persist: true },
  "about/developer": { step: "about_developer", tab: "settings", persist: true },
  "about/licenses": { step: "open_source_licenses", tab: "settings", persist: true },
  // 集市表盘详情：从集市列表进来，重启后回集市列表
  "market/item": { step: "market_detail", tab: "market", persist: false },
  "main/home": { step: "main", tab: "home", persist: true },
  "main/market": { step: "main", tab: "market", persist: true },
  "main/plugins": { step: "main", tab: "plugins", persist: true },
  "device/detail": { step: "device_detail", tab: "manage", persist: false },
  "main/manage": { step: "main", tab: "manage", persist: true },
  "main/settings": { step: "main", tab: "settings", persist: true }
} as const satisfies Record<string, { step: FlowStep; tab: TabKey; persist: boolean }>;

export const ROUTE_LOOKUP: Partial<Record<string, { step: FlowStep; tab: TabKey }>> = ROUTES;

/** 路由字符串 → 页面状态（恢复与返回时用）；认不出的路由一律回首页 */

export const KNOWN_ROUTES: string[] = Object.entries(ROUTES)
  .filter(([, r]) => r.persist)
  .map(([name]) => name);

/**
 * 退出 App 时持久化的界面态 —— **只允许页面级状态**，列表就是全部白名单：
 *   页面栈 / 账号资料 / 当前设备 / 表盘列表 / 编辑中的表盘。
 * **绝不写入任何瞬时状态**：连接中（connectingId / connectToken / connectSettled）、
 * 加载中（isApplying / isLoggingIn / installProgress）、浮层（抽屉 / 菜单 / 各种确认框）、
 * 错误文案、deviceBusy / 心跳计数 —— 它们跨进程恢复只会把界面「卡」在上一次的状态里。
 * （`writePersistedUi` 与 `readPersistedUi` 都只认白名单字段，旧版本多写进去的键会在首次写入时被清掉。）
 */

export const PREVIEW_MAX_H = 200;

/**
 * 集市卡片名称下的那一行：免费固定「免费」，付费拼 `¥{价}`。
 * 服务端的价格已经是「3.9」这种短字符串；没填就只显示「付费」。
 */

export const MARKET_ROTATE_MS = 60 * 60 * 1000;

/** 本机安装标识（一次性随机后落盘）：让不同手机排出来的顺序不同 */

export const WEBVIEW_MIN_MAJOR = 83;

/**
 * 切换设备的排序：**当前设备永远排第一条**，其余保持账号里的原顺序。
 * 列表只有几台，稳定排序比按最近使用更好理解（用户要找的就是「现在这台」）。
 */

export const SPOTLIGHT_STEPS: SpotlightStep[] = [
  {
    id: "device",
    selector: '[data-tour="device"]',
    title: "先看设备状态",
    desc: "这里显示电量和连接状态，点一下可以切换或重连设备。"
  },
  {
    id: "paid",
    selector: '[data-tour="paid"]',
    title: "已购资源从这里装",
    desc: "绑定爱发电后同步已购资源。"
  },
  {
    id: "creative",
    selector: '[data-tour="creative"]',
    title: "制作自己的表盘",
    desc: "选一段视频或一张照片开始制作。"
  },
  {
    id: "market",
    selector: '[data-tour="market"]',
    title: "逛逛表盘集市",
    desc: "在这里搜索适合设备的表盘和快应用。"
  },
  {
    id: "manage",
    selector: '[data-tour="manage"]',
    title: "在管理里编辑表盘",
    desc: "设备上已装的表盘都在这里，可以切换、卸载或自定义样式。"
  }
];

