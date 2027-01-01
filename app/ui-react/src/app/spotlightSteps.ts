import { CrownSimple, SlidersHorizontal, Sparkle, Storefront, Watch } from "@phosphor-icons/react";
import type { SpotlightStep } from "../SpotlightTour";

export const SPOTLIGHT_STEPS: SpotlightStep[] = [
  {
    id: "device",
    selector: '[data-tour="device"]',
    icon: Watch,
    title: "查看设备状态",
    desc: "这里显示当前设备、连接状态和电量。点一下就能切换或重连设备。",
  },
  {
    id: "paid",
    selector: '[data-tour="paid"]',
    icon: CrownSimple,
    title: "安装已购资源",
    desc: "绑定爱发电，同步并一键安装已购表盘、应用和资源包。",
  },
  {
    id: "creative",
    selector: '[data-tour="creative"]',
    icon: Sparkle,
    title: "做一款自己的表盘",
    desc: "选一段视频或几张照片，制作视频表盘、景深表盘或相册表盘。",
  },
  {
    id: "market",
    selector: '[data-tour="market"]',
    icon: Storefront,
    title: "逛逛集市",
    desc: "集市会按当前设备筛选原创表盘、腕上快应用、扩展美化和插件。",
  },
  {
    id: "manage",
    selector: '[data-tour="manage"]',
    icon: SlidersHorizontal,
    title: "在「设备」里管理资源",
    desc: "在这里切换或编辑表盘，查看快应用和扩展，卸载不再用的资源。",
  },
];
