import { downloadAuthorizationResponseError, guideUpgrade, issueText, parseError, specificIssue } from "./errorDisplay.ts";
import { cancelledByUser, installErrorMessage, installIssue, purchaseIssue } from "./installIssues.ts";

export const QUICKAPP_LIMIT_TITLE = "快应用安装数量已达上限";
export const MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN =
  "未能获取下载凭证，下载还没开始。请点「一键智能排查」并把排查码发给盘坊技术支持";

export function createErrorMessages(
  isBound: () => boolean,
  diagReport: (step: string, code: string, message: unknown) => void,
) {
  // 带专用提示的安装入口不再经过 humanize，在显示前同样记录一次原始失败。
  const customInstallError = (err: unknown, message: string, step = "install", fallbackCode = "other") => {
    const { raw, source } = parseError(err);
    if (cancelledByUser(raw)) return "已取消本次安装";
    const code = purchaseIssue(err, isBound()) ? "not_licensed" : installIssue(err)?.code;
    diagReport(step, code ?? fallbackCode, source);
    return message;
  };

  /**
   * 错误上屏一律只给「一句人话」——后端原始错误（含 Rust 文件路径 / MAC / 内部术语）只进 console。
   * （用户定的铁律：报错只给一句操作指引，技术细节只进 console。细节同时进开发者后台。）
   * 第二参数 `step` 只用于失败打点，不影响屏幕文案。
   */
  const humanize = (err: unknown, step?: string, xiaomiQuickApp = false): string => {
    const { raw, prefix, source } = parseError(err);
    if (cancelledByUser(raw)) return "已取消本次安装";
    const report = (code: string) => {
      if (step) diagReport(step, code, source);
    };
    const upgrade = guideUpgrade(err);
    if (upgrade) {
      report("client_upgrade_required");
      return prefix + upgrade;
    }
    // HTTP 状态码只在首行报错里认：后面是调用栈，行号里也会出现 401
    const head = raw.split("\n")[0];
    // 安装页能直接排查凭证异常，先于通用的下载重试提示处理。
    const authorizeReason = /^market_download_authorize_(timeout|connect|unknown):/.exec(head)?.[1]
      ?? (head.startsWith("download_authorize_body_timeout:") ? "timeout"
        : step?.startsWith("install") && downloadAuthorizationResponseError.test(head) ? "unknown" : undefined);
    if (authorizeReason) {
      report(`market_download_authorize_${authorizeReason}`);
      if (authorizeReason === "timeout") return prefix + "获取下载凭证超时，下载还没开始。请稍等片刻后再试一次";
      if (authorizeReason === "connect") return prefix + "连不上盘坊下载服务，下载还没开始。请切换手机网络后再试一次";
      return prefix + MARKET_DOWNLOAD_AUTHORIZE_UNKNOWN;
    }
    if (step?.startsWith("install") || step === "pick_file") {
      const message = installErrorMessage(err, isBound(), report);
      if (message) return message;
    }
    const exact = specificIssue(err);
    if (exact) {
      report(step === "update_check" && raw.includes("安装包校验失败") ? "update_checksum" : exact.code ?? "other");
      return issueText(exact);
    }
    const massPrepare = /mass data prepare was not ready(?:\s*\(([^,)]+))?/i.exec(raw);
    const prepareStatus = massPrepare ? massPrepare[1]?.trim() ?? "" : raw;
    console.error("[err]", raw);
    let code = "other";
    let msg = "操作失败，请重试";
    const batteryWarning = /手环电量较低（当前 \d+%），为避免安装中断请先充电至 \d+% 以上再试/.exec(head);
    const storageWarning = /手环剩余空间不足（约 [\d.]+ [KM]B，该原生应用需要约 [\d.]+ [KM]B），请先在管理页删除不需要的表盘再试/.exec(head);
    if (head.includes("trial_quota_exceeded")) {
      code = "trial_quota_exceeded";
      msg = "今天的试用名额已用完，已试用的作品仍可重装";
    } else if (head.includes("试用版已更新")) {
      code = "trial_changed";
      msg = "试用版已更新，请返回详情页重新选择";
    } else if (raw.startsWith("本地成品已损坏并清理")) {
      code = "dial_local_archive_corrupt";
      msg = "本地成品已损坏并清理，请重新生成";
    } else if (batteryWarning) {
      code = "low_battery";
      msg = batteryWarning[0];
    } else if (storageWarning || /^(?:install_low_storage:|手环剩余空间不足)/.test(head)) {
      code = "low_storage";
      msg = storageWarning?.[0] ?? "手环剩余空间不足，请先在管理页删除不需要的表盘再试";
    } else if (step?.startsWith("install") && /^(?:安装失败：)?(?:DEVICE_INFO_TIMEOUT\b|设备未返回信息|设备响应超时)/.test(head)) {
      code = "device_unresponsive";
      msg = "设备没有及时响应，请把设备靠近手机，确认蓝牙连接正常后再试一次";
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
    } else if (purchaseIssue(raw, isBound())) {
      code = "not_licensed";
      msg = purchaseIssue(raw, isBound())!;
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
    } else if (step?.startsWith("install") && /^(?:安装失败：)?Transport send failed: (?:Disconnected|Io\("LINK_DROPPED:)/.test(head)) {
      code = "install_preflight_disconnected";
      msg = "安装准备时设备已断开，请重新连接后再安装";
    } else if (step === "install_local" && /^(?:安装失败：)?invalid watchface id(?:\s|$)/.test(head)) {
      code = "invalid_watchface_id";
      msg = "无法识别这个表盘文件，请重新选择适配当前机型的完整文件";
    } else if (/dial_transfer_lost/i.test(head) ||
      (/failed to send MASS payload/i.test(head) && /\b(?:LINK_DROPPED|Disconnected|socket closed|broken pipe|connection reset)\b/i.test(head))) {
      code = "dial_transfer_lost";
      msg = "安装时连接中断，请将设备靠近手机，重新连接后再安装";
    } else if (raw.includes("手表剩余空间不足")) {
      // 后端预检已经算好「约 X MB / 需要约 Y MB」，直接把这句给用户，别再套一层「操作失败」
      code = "low_storage";
      msg = head.match(/手表剩余空间不足（约 [\d.]+ MB，这个表盘需要约 [\d.]+ MB）/)?.[0] || "手表剩余空间不足，请先清理不用的表盘";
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
    } else if (raw.includes("Vivo set-current dial response not received")) {
      code = "dial_switch_timeout";
      msg = "手表没有回复，请先在手表上查看是否已切换表盘";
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
    report(code);
    return prefix + msg;
  };

  return { customInstallError, humanize };
}

/**
 * 登录表单失败：后端给的中文提示可以原样上屏（「账号或密码不正确」这类能照做）；
 * anyhow 链 / 英文传输错误只给人话 —— 与 humanize 同一条铁律。
 */
export const loginMessage = (err: unknown): string => {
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
