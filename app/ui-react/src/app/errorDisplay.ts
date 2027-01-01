/** 只保留可重建的进度和序号。原始异常仅用于识别，不作为回退文案。 */
export function parseError(error: unknown) {
  const data = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const status = data.httpStatus ?? data.status;
  const source = typeof error === "string" ? error : [data.code, data.error_code, data.message,
    /^\d{3}$/.test(String(status)) ? "HTTP " + status : ""].filter(Boolean).join(" ");
  let raw = source.trim(), prefix = "";
  for (;;) {
    const wrap = /^(?:Error\s*[:：]|安装失败\s*[:：]|(已安装 \d+\/\d+ 个。)|(第\s*\d+\s*\/\s*\d+\s*个(?:表盘|快应用|应用))\s*(?:安装失败\s*[:：]|[:：]|(?=安装未确认)))\s*/i.exec(raw);
    if (!wrap) break;
    if (wrap[1]) prefix += wrap[1];
    if (wrap[2]) prefix += wrap[2] + "安装失败：";
    raw = raw.slice(wrap[0].length);
  }
  return { raw, prefix, source };
}

export const upgradeText = "当前盘坊版本过旧，请先更新到最新版本后重试";
export function needsUpgrade(error: unknown) {
  const { raw } = parseError(error);
  return raw.includes(upgradeText) || /client_upgrade_required|(?:^|HTTP(?:[_\s-]*status)?\s*[:=]?\s*)426\b/i.test(raw);
}

// 只在异步操作失败时调用。渲染期间只读取提示，避免重复弹窗。
export function guideUpgrade(error: unknown) {
  if (!needsUpgrade(error)) return;
  if (typeof window !== "undefined") window.dispatchEvent(new Event("panfang-upgrade-required"));
  return upgradeText;
}

type Action = "update" | "connect" | "manage" | "close" | "choose" | "retry";
export type DisplayIssue = {
  reason: string; hint: string; action?: Action; pending?: boolean; code?: string; device?: boolean;
};
type Rule = [RegExp, string, string, Action, boolean?, string?];
const reconnect = "请重新连接原来的设备，再确认安装。";
const contact = "请联系作者获取修正后的文件。";
const redownload = "请重新下载完整文件，仍有问题请联系作者。";
export const downloadAuthorizationResponseError = /download_authorize_(?:(?:json|body)_failed|missing_url)|下载凭证响应.*(?:异常|失败)/;
const rules: Rule[] = [
  [/安装未确认.*已出现这张表盘/, "安装未确认，手表上已出现这张表盘", "请先重启手表，暂时不要切换表盘或重复安装。", "manage", true, "dial_no_result"],
  // 表盘可能只写入了一部分。保留可再次识别的原因，避免安装页二次分类时落入通用提示。
  [/安装未确认.*暂时不要切换表盘|vivo_install:result_timeout\b(?!\s*\(quickapp\))|Vivo dial install response not received/i,
    "安装未确认，手表没有及时回复表盘安装结果", "请先重启手表，暂时不要切换表盘，确认表盘列表稳定后再重试。", "manage", true, "dial_no_result"],
  [/install_result_unknown|vivo_install:result_timeout|安装未确认|没有返回安装结果|waiting[ _]for[ _](?:final[ _])?install[ _]result|install result (?:message missing|timeout|disconnected)|Vivo (?:dial install|BleAppInstallReq) response not received|(?:等待.*安装结果|传输已?完成).*(?:超时|断开|断连|未返回)/i,
    "传输已完成但手表未返回结果，请先在手表上查看是否已装上，避免重复安装", "确认没有装上后，再重新安装。", "manage", true, "dial_no_result"],
  [/无法确认重连后的设备|无法确认穿戴设备身份/, "无法确认重连后是否还是原来的设备，已停止安装", reconnect, "connect"],
  [/设备品牌已变化/, "设备品牌已变化，请刷新后重新选择试用版", "请确认试用版支持当前手表。", "close"],
  [/设备已切换.*重新选择文件/, "选择文件时设备已切换，请重新选择文件", "请先核对当前设备。", "choose"],
  [/install_target_changed|设备已切换|设备连接已变化|所选设备已变化/, "原来的设备连接已变化，安装已停止", reconnect, "connect"],
  [/install_session_not_ready|session-not-ready|设备会话未就绪|请重新连接原来的设备/, "设备还没准备好，请重新连接后再试", "请等设备显示已连接再继续。", "connect"],
  [/无法核对设备上的应用清单/, "无法核对设备上的应用列表，已暂停卸载", "请重新连接设备，刷新应用列表后再卸载。", "connect"],
  [/暂不支持(?:表盘)?原生应用/, "这台设备暂不支持原生应用", "请改用支持原生应用的设备。", "close"],
  [/无法读取手环硬件型号|未能读取精确型号与固件|未读取到具体硬件型号|无法确认设备型号和固件|设备未返回固件版本|请先连接适配设备并读取型号和固件/, "未能读取设备的准确型号或系统版本", "请重新连接设备，刷新设备信息后再试。", "connect"],
  [/原生应用需要核对固件|缺少固件核对/, "还没核对原生应用需要的系统版本", "请连接设备并刷新设备信息，再选择匹配的版本。", "connect"],
  [/设备型号或固件已变化|设备固件版本已变化/, "设备型号或系统版本已变化", "请重新选择适配当前设备的版本。", "choose", false, "device_mismatch"],
  [/firmware_mismatch|要求精确匹配设备固件版本/, "这个资源不适配当前设备的系统版本", "请核对系统版本并选择对应文件。", "choose", false, "firmware_mismatch"],
  [/试用包不适配|试用版不适配/, "这个试用版不适配当前设备", "请在作品详情选择适合当前机型的试用版。", "close"],
  [/表盘编号不匹配|表盘编号不符/, "表盘编号与所选作品不一致", "请返回详情页重新选择，仍不一致请联系作者。", "close"],
  [/不是有效的\s*vivo\s*快应用包|不是 vivo 的快应用|vivo 快应用格式错误/i, "这不是有效的 vivo 快应用包", "请重新下载适用于 vivo 手表的快应用。", "choose", false, "quickapp_invalid"],
  [/这是 vivo 手表/, "这是 vivo 手表的文件，请先连接 vivo 手表", "也可以选择适用于当前设备的文件。", "connect", false, "wrong_vendor"],
  [/无法识别 vivo 表盘|不是有效的 vivo 表盘/, "无法识别这份 vivo 表盘文件", "请重新下载适合这款 vivo 手表的表盘。", "choose"],
  [/当前连接的是 vivo 手表/, "这份文件不适用于当前的 vivo 手表", "请选择 vivo 表盘或快应用。", "choose"],
  [/表盘格式有误|表盘文件解析失败/, "无法识别表盘文件的格式", redownload, "choose"],
  [/快应用文件不完整|快应用(?:包)?格式(?:错误|有误)/, "快应用文件不完整或格式错误", redownload, "choose", false, "quickapp_invalid"],
  [/盘坊安装信息与官方版本不符|盘坊.*完整性异常|安装包来源(?:异常|不明确)|app_integrity_failed/, "无法确认盘坊安装包来自官方，请重新安装官方版盘坊", "请从盘坊官方夸克分享重新下载安装。", "close"],
  [/暂时无法核实盘坊安装信息/, "暂时无法核实盘坊安装信息", "请重新打开盘坊，仍无法核实时请重装官方版盘坊。", "close"],
  [/不支持此资源包格式|资源包格式版本不支持/, "盘坊暂不支持这个资源包的格式版本", "请向作者索取兼容版本。", "choose"],
  [/资源包压缩文件损坏|资源包压缩包损坏/, "资源包压缩文件已损坏或格式不正确", redownload, "choose"],
  [/资源包素材(?:损坏|校验失败)/, "资源包中的素材校验失败", redownload, "choose"],
  [/资源包背景.*无效|背景缺少图片路径|未知的背景区域/, "资源包的背景设置有误", contact, "choose"],
  [/资源包主题.*无效|主题配置无效|没有可用的替换规则或主题配置/, "资源包的主题设置有误", contact, "choose"],
  [/download_forbidden|下载失败（HTTP 403）/, "下载请求被拒绝，文件还没下载", "请重新打开作品，核对账号和下载权限后再试。", "close", false, "download_forbidden"],
  [/下载失败（HTTP (?:5\d\d|408)）|读取资源下载响应(?:失败|超时)|下载请求超时/, "下载中断，文件还没下完", "请检查手机网络后重新下载。", "retry"],
  [/download_authorize_request_failed/, "没有连上下载服务，下载还没开始", "请检查手机网络后再试。", "retry"],
  [downloadAuthorizationResponseError, "未能读取下载许可，下载还没开始", "请稍后重试，仍无法下载请联系盘坊技术支持。", "retry"],
  [/HTTP(?:[_\s-]*status)?\s*[:=]?\s*403\b|\b403 Forbidden\b/i, "当前请求未获许可", "请核对账号和作品授权，仍有问题请联系盘坊技术支持。", "close", false, "http_403"],
  [/(?:下载文件|插件安装包|安装包|文件|成品)\s*(?:SHA-?256\s*)?校验失败/i, "下载的文件校验失败，已停止安装", redownload, "retry", false, "download_checksum"],
  [/(?:文件|插件|安装包|成品)解密失败/, "下载的文件无法解密", "请重新下载，仍然打不开请联系盘坊技术支持。", "retry", false, "decrypt_failed"],
  [/手表拒绝安装.*快应用|vivo quick-app v1 install rejected/i, "手表拒绝安装这个快应用", "请检查剩余空间，并确认这款快应用支持当前手表。", "manage", false, "quickapp_install"],
  [/手表拒绝安装.*冲突|vivo_install:watch_rejected\s+code=5\b/i, "手表拒绝安装，可能是空间不足或与已装表盘冲突", "请核对剩余空间和已安装的表盘，再决定是否更换旧版。", "manage"],
  [/vivo_install:watch_rejected|手表拒绝安装/i, "手表拒绝安装，请核对机型和剩余空间", "请确认文件适用于当前手表。", "manage"],
  [/vivo_install:ack_timeout.*stage=setup|prepare response channel closed|timed[ _]out[ _]waiting[ _]for[ _]install[ _]prepare[ _]response/i, "准备安装时手表没有及时回复", reconnect, "connect", false, "device_prepare_no_response"],
  [/传输中断，手表在准备阶段/, "传输中断，手表在准备阶段没有回复", reconnect, "connect"],
  [/传输中断，手表在传输阶段/, "传输中断，手表在传输阶段没有回复", reconnect, "connect"],
  [/传输中断，手表在收尾阶段/, "传输中断，手表在收尾阶段没有回复", reconnect, "connect"],
  [/vivo_install:ack_timeout|install connection interrupted|传输中断|连接断开，安装没有完成/i, "传输中断，手表没有接收完文件", reconnect, "connect", false, "dial_transfer_lost"],
];

export function specificIssue(error: unknown): DisplayIssue | null {
  const { raw, prefix } = parseError(error);
  if (needsUpgrade(raw)) return { reason: prefix + upgradeText, hint: "请到「设置」检查更新。", action: "update", code: "client_upgrade_required" };
  if (/^dial_replacement_interrupted:|^旧表盘已从手表卸载。|^请在手表上确认旧表盘是否仍在。/.test(raw)) {
    const backup = raw.includes("恢复旧版到手表") || raw.includes("旧表盘备份");
    if (/install_result_unknown|新版安装结果待确认/.test(raw)) {
      return {
        reason: prefix.replace("安装失败：", "：") + "旧表盘已从手表卸载。新版安装结果待确认。" + (backup ? "本机保留了旧表盘备份。" : ""),
        hint: "传输已完成但手表未返回结果，请先在手表上查看是否已装上，避免重复安装。" +
          (backup ? "如需恢复，请重连后到作品详情点「恢复旧版到手表」。" : ""),
        action: "manage", pending: true, code: "dial_replacement_interrupted",
      };
    }
    const status = raw.includes("旧表盘已从手表卸载") ? "旧表盘已从手表卸载。新版未装成功。" : "请在手表上确认旧表盘是否仍在。";
    const hint = backup ? "请重新连接手表，进入作品详情点「恢复旧版到手表」。" : "请重新连接手表，确认旧版状态后再安装新版。";
    return { reason: prefix + status + (backup ? "本机保留了旧表盘备份。" : ""), hint, action: "close", code: "dial_replacement_interrupted" };
  }
  const match = rules.find(([pattern, reason]) => raw.startsWith(reason) || pattern.test(raw));
  if (!match) return null;
  const [, reason, hint, action, pending, code] = match;
  return { reason: (pending ? prefix.replace("安装失败：", "：") : prefix) + reason, hint, action, pending, code };
}

export function issueText(issue: DisplayIssue) {
  return issue.reason + (issue.reason.endsWith("。") ? "" : "。") + issue.hint;
}

export function vivoConnectHint(raw: string) {
  if (/绑定信息.*(?:对不上|不一致)|open_?id.*(?:mismatch|does not match)|bind reset/i.test(raw))
    return "手表的绑定信息和本机对不上。请先用「vivo 健康」绑定这台手表，退出后再连接";
  if (/解析绑定(?:握手|信息)回包失败/.test(raw)) return "没能读懂手表的回复，请退出 vivo 健康，重启手表后再连接";
  if (/手表拒绝绑定握手/.test(raw)) return "手表拒绝了连接请求，请确认手表允许连接，再退出 vivo 健康重试";
  if (/绑定握手超时|手表未响应绑定握手|手表未返回绑定信息/.test(raw)) return "手表没有及时回应，请把手表靠近手机，退出 vivo 健康后再连接";
  if (/握手|绑定信息|open_?id/i.test(raw)) return "未能完成手表连接，请退出 vivo 健康后重新连接";
}

export function archiveIssue(error: unknown): DisplayIssue {
  const { raw } = parseError(error);
  const hint = "请用盘坊重新安装这张表盘后再编辑。";
  if (/archive_missing|本地没有.*的留档/.test(raw)) return { reason: "本机没有这张表盘的留档", hint: "非盘坊安装的表盘无法直接编辑。" + hint };
  if (/留档数据损坏|留档损坏|本地文件为空|truncated|unexpected end|invalid magic/i.test(raw)) return { reason: "这张表盘的本地留档已损坏", hint };
  if (/留档.*解密/.test(raw)) return { reason: "本机无法解密这张表盘的留档", hint };
  if (/archive_parse_failed|解析任务失败|不支持.*格式/.test(raw)) return { reason: "暂时无法解析这张表盘的格式", hint: "请检查盘坊更新，仍无法编辑请联系作者。", action: "close" };
  return { reason: "暂时无法读取表盘留档", hint: "请检查手机存储是否可用，再重新打开编辑页。", action: "close" };
}

export function safeMessage(error: unknown, fallback: string) {
  const { raw } = parseError(error);
  if (needsUpgrade(error)) return upgradeText;
  // 仅保留简短中文和产品名，不截断后回显异常、路径、地址或服务响应。
  if (raw.length > 100 || !/[一-龥]/.test(raw) ||
      !/^[一-龥\d ，。！？（）「」、“”～%…]+$/.test(raw.replace(/Canopus|Corona|vivo|Run|JPG|PNG|WebP|MB|GIF|\b[A-Z]\b/g, "")) ||
      /\d{7}|接口|令牌|堆栈|密钥|硬依赖|捆绑|清单/.test(raw)) return fallback;
  return raw;
}

export function depthError(error: unknown) {
  const { raw } = parseError(error);
  if (needsUpgrade(error)) return upgradeText;
  const issue = specificIssue(error);
  if (issue) return issueText(issue);
  if (/memory|\boom\b|内存不足|内存不够|bad_alloc|分配内存/i.test(raw)) return "手机可用内存不足，请关闭其他应用或缩小照片后再试";
  if (/抠图组件正在下载/.test(raw)) return "抠图组件正在下载，请稍候";
  if (/模型不存在|模型校验失败|模型下载|组件下载/.test(raw)) return "抠图组件没有下载完整，请检查网络后重新下载";
  if (/照片无法解码|照片尺寸异常|照片解码|图片解码|图片格式|照片格式/.test(raw)) return "照片打不开，请换一张可以正常查看的照片";
  if (/未识别.*主体|没有.*主体/.test(raw)) return "无法识别照片中的主体，请换一张主体清晰的照片";
  if (/ort_|onnx|segment|抠图|模型|model|推理/i.test(raw)) return "抠图组件运行异常，请重新打开盘坊，仍有问题请检查更新";
  if (/timeout|network|fetch|connection|dns|502|503|超时|网络/i.test(raw)) return "网络不太稳，请检查网络后再试";
  return safeMessage(error, "景深表盘制作未完成，请重新打开作品后再试");
}

export function bindingError(error: unknown) {
  const upgrade = guideUpgrade(error);
  if (upgrade) return upgrade;
  const { raw } = parseError(error);
  if (/授权超时|授权已过期/.test(raw)) return "授权已过期，请重新授权";
  if (/绑定功能暂不可用/.test(raw)) return "爱发电绑定暂不可用，请稍后再试";
  if (/拒绝授权|取消授权|access_denied/.test(raw)) return "爱发电授权已取消，如需绑定请重新授权";
  return safeMessage(raw.replace(/回到 App /g, "回到盘坊"), "爱发电授权未完成，请重新发起授权");
}

export function orderClaimError(error: unknown): string {
  const reason = parseError(error).raw;
  const upgrade = guideUpgrade(error);
  if (upgrade) return upgrade;
  // 服务端的查单超时也含 timeout，先按明确的错误码提示处理方式。
  if (reason.includes("buyer_review_required")) return "这笔订单的归属需要人工核实，请联系盘坊技术支持。";
  if (reason.includes("buyer_mismatch")) return "请确认登录的是购买时使用的爱发电账号。若账号无误，请联系盘坊技术支持。";
  if (/order_lookup_unavailable|order_lookup_timeout/.test(reason)) return "暂时无法核实爱发电订单，请稍后再试。";
  if (/timeout|network|connect|网络|超时/i.test(reason)) return "暂时无法连接，请检查网络后重试。";
  if (/已绑定|已关联|已使用|claimed/i.test(reason)) return "订单已关联账号，请登录购买时使用的爱发电账号。";
  if (/频繁|too many|429/i.test(reason)) return "尝试次数较多，请稍后再试。";
  return "激活失败，请核对爱发电订单号后重试。";
}
