// 只输出固定提示，原始错误可能包含文档地址、文件路径和用户信息。
const replaceFile = "请重新下载完整文件，再重新选择文件。";
export const rebootNotice = "模块已安装，请先重启手环并重新激活";
export const unknownInstall = "暂时无法确认安装结果，请到设备页查看是否已装好";

export const missingPurchase = "当前账号没有这件作品，请确认购买时使用的账号";
export const withdrawn = "这件作品的授权已撤回，请联系作者或客服";

export function purchaseIssue(error: unknown, bound: boolean) {
  const raw = String(error);
  // 两种情况共用 license_revoked，先识别服务器给出的具体原因。
  if (/没有该产品的授权|not_licensed|license_not_found|当前账号没有这件作品/.test(raw))
    return bound ? missingPurchase : "请先绑定购买时使用的爱发电账号";
  if (/没有该机型规格的授权/.test(raw)) return "这件作品的授权不适用于当前机型，请联系作者或客服";
  if (/license_revoked|授权已被回收|授权已撤销|授权已撤回/.test(raw)) return withdrawn;
}

// 只接受后端已翻译的安全短句，不透传路径、地址或原始异常。
export function translatedInstallMessage(err: unknown) {
  const message = (err instanceof Error ? err.message : String(err)).replace(/^(?:Error:\s*)?(?:安装失败：)?/, "");
  const safePrefixes = [
    "手表拒绝安装，", "安装未确认，手表没有及时回复。", "传输中断，手表在", "连接断开，安装没有完成。",
    "无法识别安装包，请重新下载适配", "安装失败，请检查手表连接", "暂时无法确认 Canopus 状态",
    "请先在手环安装 Corona", "请先在手环启用并激活 Corona", "Canopus 状态异常", "当前 Canopus 未返回",
    "Canopus 运行状态已变化", "无法读取资源包，请在手环确认 Corona", "Canopus 暂时不能安装",
    "当前 Canopus 与主题引擎", "需要先安装 Corona", "请在手环的 Canopus 管理器中启用 Corona",
    "请在手环激活匹配的 Canopus 管理器", "请先激活 Canopus",
  ];
  if (safePrefixes.some(prefix => message.startsWith(prefix)) &&
    message.length <= 120 && /^[一-龥A-Za-z ，。、]+$/.test(message)) return message;
}

const deviceRules: [RegExp, string, string][] = [
  [/已安装并正在运行/, "该模块已安装并正在运行，无需重复安装", "可在设备页查看模块状态。"],
  [/正在运行，请先/, "该模块正在运行，请先在设备页停用并重启手环后再更新", "重新激活后再安装新版本。"],
  [/手环未接受安装/, "手环未接受安装，请在设备页检查模块状态", "请确认模块是否正在运行。"],
  [/手环(?:未|没有)及时回复|手环.*回复超时|(?:模块|Canopus|手环安装|安装结果).*超时|Canopus.*(?:timed out|timeout)/i, "手环没有及时回复，请先在设备页查看是否已装好", "确认没有安装成功后再试。"],
  [/暂时无法确认安装结果/, unknownInstall, "确认没有安装成功后再试。"],
  [/模块安装未完成，请检查设备连接和模块状态/, "模块安装未完成，请检查设备连接和模块状态", "可在设备页查看模块状态。"],
  [/模块已安装，请先重启/, rebootNotice, "在激活表盘点 Run 后，再继续安装。"],
];
const rules: [RegExp, string, string][] = [
  [/模块清单不能超过 1 Mi?B/, "模块清单不能超过 1 MB", "请向作者获取修正后的模块。"],
  [/缺少适配信息|缺少精确固件信息/, "模块缺少必要的设备信息，请向作者获取完整版本", "请选择包含适用机型和系统版本的文件。"],
  [/模块内的素材不能超过 256 个/, "模块内的素材不能超过 256 个", "请向作者获取精简版。"],
  [/解压.*64\s*Mi?B/i, "解压后总大小超过 64 MB 限制", "请向作者获取解压后总大小不超过 64 MB 的版本。"],
  [/不支持当前(?:机型|设备型号|系统版本)|没有.*精确目标/, "文件不支持当前机型或系统版本", "请选择适用于当前设备和系统版本的文件。"],
  [/表盘压缩包内编号不一致或缺少有效表盘文件/, "表盘压缩包内编号不一致或缺少有效表盘文件，已停止安装", "请向作者获取修正后的表盘压缩包。"],
  [/确认后.*(?:变化|变更|改变|修改)|文件.*(?:已变化|已变更|被替换)|archive.*(?:changed|mismatch)|sha256.*不一致/i, "确认后文件已变化", "请确认文件来源，再重新选择文件。"],
  [/权限.*(?:失效|过期|拒绝)|无权读取|没有.*读取权限|permission denied|SecurityException|NotReadableError|NotAllowedError|EACCES|无法打开.*文件|文件访问.*失效/i, "文件读取权限已失效", "请重新选择文件并允许盘坊读取。"],
  [/重复.*(?:路径|条目|文件名|文件)|路径.*重复|duplicate.*(?:entry|path|file)/i, "安装包中有重复路径", replaceFile],
  [/保留.*(?:目录|路径|文件)|目录.*(?:保留|冲突)|reserved.*(?:path|dir|file)/i, "安装包与系统保留目录冲突", "请向作者获取修正后的文件。"],
  [/(?:非法|越界|绝对|危险|不安全|无效).*路径|路径.*(?:非法|越界|不合法|无效|不安全|穿越|不允许|超出|逃逸)|(?:invalid|unsafe|absolute|illegal).*path|path traversal/i, "安装包包含不安全的文件路径", "已阻止安装，请从可信来源重新获取文件。"],
  [/(?:缺少|缺失|找不到|未找到|没有|不包含).*(?:清单|manifest)|(?:清单|manifest).*(?:缺失|不存在|missing|not found)|missing.*manifest/i, "安装包缺少必要的清单", replaceFile],
  [/清单.*(?:错误|解析|无效|损坏|不合法|格式)|manifest.*(?:invalid|parse|格式|错误|损坏)|(?:invalid|parse).*manifest/i, "安装包清单格式有误", "请向作者获取修正后的文件。"],
  [/(?:素材|资源文件).*(?:缺失|缺少|不存在|为空)|(?:缺少|没有|找不到|未找到).*(?:素材|资源文件)|missing.*asset|未包含.*素材|没有可导入.*资源/i, "资源包缺少必要素材", replaceFile],
  [/64\s*(?:Mi?B|兆)/i, "文件超过 64 MB 限制", "请选择不超过 64 MB 的文件。"],
  [/程序文件格式无效或超过 4 Mi?B/, "模块内的程序文件格式无效或超过 4 MB", replaceFile],
  [/(?:^|\D)4\s*(?:Mi?B|兆)/i, "安装包内单个文件超过 4 MB 限制", "请向作者获取单个文件不超过 4 MB 的版本。"],
  [/35\s*(?:Mi?B|兆)/i, "文件超过 35 MB 限制", "请选择不超过 35 MB 的文件。"],
  [/空文件|文件.*为空|内容为空|大小为 0|empty (?:file|archive)|(?:资源包|安装包|模块包)为空/i, "选择的文件为空", replaceFile],
  [/固件.*(?:不匹配|不支持|不一致|不适配)|firmware.*mismatch/i, "文件与当前固件不匹配", "请对照设备的机型和固件版本重新选择文件。"],
  [/(?:机型|型号).*(?:不匹配|不支持|不一致|不适配)|不适配你的设备|model.*mismatch/i, "文件与当前机型不匹配", "请选择适用于当前机型的文件。"],
  [/模块.*(?:无效|损坏|格式|不完整|无法解析)|(?:无效|损坏).*模块|invalid.*(?:canopus|module)|不是.*(?:Canopus|模块)|无法识别.*模块/i, "模块文件已损坏或格式不正确", replaceFile],
  [/压缩包|压缩文件|解压失败|invalid zip|zip.*(?:error|invalid|格式|损坏)|central directory|文件.*(?:损坏|格式错误|不完整)|无法解析.*(?:文件|资源包)|资源包.*(?:损坏|格式)|无法识别.*表盘文件|不是有效的.*(?:表盘|快应用)|文件格式不支持/i, "安装文件已损坏或格式不正确", replaceFile],
];

export function installIssue(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const device = deviceRules.find(([pattern, reason]) => message.startsWith(reason) || pattern.test(message));
  if (device) return { reason: device[1], hint: device[2], device: true };
  const match = rules.find(([pattern, reason]) => message.startsWith(reason) || pattern.test(message));
  return match ? { reason: match[1], hint: match[2] } : null;
}
