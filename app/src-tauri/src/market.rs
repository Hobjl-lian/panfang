//! 集市（免费表盘）客户端：列表、下载解密、直装。
//!
//! 与付费链路的关系：**通道完全相同**（服务端把 CEK 用本机设备公钥重新包裹，
//! 这里在内存里解密，明文不落盘），只是不需要授权令牌；安装仍然走
//! `bridge::install_file_bytes_id`，所以装完同样会自动留档、可在管理页继续编辑。

use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use x25519_dalek::StaticSecret;

use crate::bridge::AppState;
use crate::paid::{self, http, sha256_hex, unwrap_and_decrypt};

/// 单包上限：正常表盘最大 20MB 左右，留足余量但别让异常响应吃光内存
const MAX_BYTES: u64 = 128 * 1024 * 1024;

pub(crate) async fn download_canopus(
    state: &AppState,
    variant: &str,
    target: &crate::bridge::FirmwareTarget,
) -> Result<Vec<u8>, String> {
    let base = paid::service_base(state)?;
    let (secret, fp, public) = paid::device_identity(state).map_err(|e| e.to_string())?;
    let (bytes, _) = fetch_decrypt(
        &base, &secret, &fp, &public, "盘坊 App", Some(&target.model),
        Some(target), Some(&target.device_code), variant, None, |_, _| {},
    ).await.map_err(|e| e.to_string())?;
    Ok(bytes)
}

/// GET /v1/market/list —— 免费内容，不需要登录态；`w/h` 给当前设备画布。
/// `app` 是本机版本：服务端据此决定要不要把付费条目放进来（老版本只会显示「安装」）。
/// `model` 是设备型号（小米云端给的值，形如 `miwear.watch.n67cn`）：9 Pro 与 10 Pro
/// 同屏，服务端只能靠它把「屏蔽 9 Pro」的资源筛掉。
pub async fn list(
    base: &str,
    w: Option<u32>,
    h: Option<u32>,
    app: &str,
    model: Option<&str>,
    device: Option<&str>,
    member: Option<&str>,
    vendor: Option<&str>,
    restype: Option<&str>,
    device_code: Option<&str>,
    device_firmware: Option<&str>,
    page: Option<(usize, Option<&str>)>,
) -> Result<Value> {
    let mut url = format!("{}/v1/market/list", base.trim_end_matches('/'));
    let mut sep = '?';
    if let (Some(w), Some(h)) = (w, h) {
        url.push_str(&format!("{sep}w={w}&h={h}"));
        sep = '&';
    }
    url.push_str(&format!("{sep}app={}", urlencode(app)));
    // 资源类型：不带 = 表盘（旧版行为）；快应用分类显式带 quickapp
    if let Some(t) = restype.map(str::trim).filter(|s| !s.is_empty()) {
        url.push_str(&format!("&restype={}", urlencode(t)));
    }
    if let Some(m) = model.map(str::trim).filter(|s| !s.is_empty()) {
        url.push_str(&format!("&model={}", urlencode(m)));
    }
    if let Some(d) = device.map(str::trim).filter(|s| !s.is_empty()) {
        url.push_str(&format!("&device={}", urlencode(d)));
    }
    // 品牌：同屏跨品牌各看各的（vivo 432×514 与红米 5/6 撞屏）
    if let Some(v) = vendor.map(str::trim).filter(|s| !s.is_empty()) {
        url.push_str(&format!("&vendor={}", urlencode(v)));
    }
    // 会员档位：top = 尊享/金主，basic = 轻悦。服务端只拿它算「显示价」
    if let Some(m) = member.map(str::trim).filter(|s| !s.is_empty()) {
        url.push_str(&format!("&member={}", urlencode(m)));
    }
    for (key, value) in [("device_code", device_code), ("device_firmware", device_firmware)] {
        if let Some(value) = value.filter(|value| !value.is_empty()) {
            url.push_str(&format!("&{key}={}", urlencode(value)));
        }
    }
    if let Some((offset, snapshot)) = page {
        let mut paged=url.replace("/v1/market/list?", "/v1/market/page?");
        paged.push_str(&format!("&offset={offset}"));
        if let Some(id)=snapshot {paged.push_str(&format!("&snapshot={}",urlencode(id)));}
        match paid::get_json_url(&paged,None,"加载失败").await {
            Ok(v)=>return Ok(v),
            Err(e) if offset>0=>return Err(e),
            Err(_)=>{} // Older servers only have the original list route.
        }
    }
    paid::get_json_url(&url, None, "加载失败").await
}

/// URL 查询参数编码：按 UTF-8 字节百分号编码（设备名可能是中文，逐字符编码会写坏）。
fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
            out.push(c);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn download_authorize_error(route: &str, error: anyhow::Error) -> anyhow::Error {
    let reason = match error.downcast_ref::<reqwest::Error>() {
        Some(error) if error.is_timeout() => "timeout",
        Some(error) if error.is_connect() => "connect",
        _ => "unknown",
    };
    crate::diag::trace::stage("download_authorize_failed", json!({"route": route, "reason": reason}));
    anyhow!("market_download_authorize_{reason}: 获取下载凭证失败: {error}")
}

/// 换直链 → 下载密文 → 设备私钥解包 → 内存解密 + 校验
async fn fetch_decrypt(
    base: &str,
    secret: &StaticSecret,
    device_fp: &str,
    device_pub_b64: &str,
    device_name: &str,
    device_model: Option<&str>,
    firmware_target: Option<&crate::bridge::FirmwareTarget>,
    device_code: Option<&str>,
    variant_id: &str,
    preview_id: Option<&str>,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<(Vec<u8>, String)> {
    crate::integrity::resource_check().map_err(anyhow::Error::msg)?;
    let route = if preview_id.is_some() { "/v1/market/preview/download" } else { "/v1/market/download" };
    let mut body = json!({
        "variant_id": variant_id,
        "package_id": preview_id,
        "device_fp": device_fp,
        "device_pubkey": device_pub_b64,
        "device_name": device_name,
        "device_model": device_model,
    });
    if let Some(code) = device_code {
        body["device_code"] = code.into();
    }
    if let Some(target) = firmware_target {
        body["device_code"] = target.device_code.as_str().into();
        body["device_firmware"] = target.firmware_version.as_str().into();
        body["device_model"] = target.download_device_model().into();
    }
    crate::diag::trace::stage("download_authorize", json!({"route": route}));
    let r = http()
        .map_err(|error| download_authorize_error(route, error))?
        .post(format!("{}{route}", base.trim_end_matches('/')))
        .header("X-Panfang-App-Version", crate::paid::PLUGIN_RESOURCE_CLIENT_VERSION)
        .header("X-Install-Trace",crate::diag::trace::current_id().unwrap_or_default())
        .timeout(paid::DOWNLOAD_IDLE_LIMIT)
        .json(&body)
        .send()
        .await
        .map_err(|error| download_authorize_error(route, error.without_url().into()))?;
    let d = paid::read_download_authorization(r, route).await?;
    let url = paid::authorized_download_url(&d, route)?;
    let sha_plain = d["file"]["sha256_plain"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let total = d["file"]["size"].as_u64().unwrap_or(0);

    let cipher = paid::download_cipher(&http()?, url, total, Some(MAX_BYTES), &mut on_progress).await?;
    on_progress(cipher.len() as u64, total.max(cipher.len() as u64));

    crate::diag::trace::stage("verify_package", json!({"cipher_bytes": cipher.len()}));
    let plain = unwrap_and_decrypt(
        secret,
        &d["key_wrap"],
        d["file_nonce"].as_str().unwrap_or_default(),
        &cipher,
    )?;
    if !sha_plain.is_empty() && sha256_hex(&plain) != sha_plain {
        bail!("文件校验失败（内容与服务端不一致）");
    }
    let sha = if sha_plain.is_empty() {
        sha256_hex(&plain)
    } else {
        sha_plain
    };
    Ok((plain, sha))
}

// ---------------------------------------------------------------- 本机安装记录（更新提示用）

/// 一次集市安装：记住装的是哪个资源、哪个设备行、哪个内容指纹。
/// 下次拉列表时比对服务端的 `sha`，不一致就是「可更新」。
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MarketInstall {
    /// 资源 id（market_products.id）
    #[serde(default)]
    pub product_id: String,
    /// 设备行 id（market_variants.id）：更新判断按它对
    pub variant_id: String,
    pub watchface_id: String,
    pub sha: String,
    pub name: String,
    pub at: i64,
}

fn market_dir(state: &AppState) -> PathBuf {
    state
        .app_data_dir
        .clone()
        .unwrap_or_else(std::env::temp_dir)
        .join("market")
}

fn installs_path(dir: &Path) -> PathBuf {
    dir.join("installs.json")
}

fn load_installs(dir: &Path) -> Vec<MarketInstall> {
    std::fs::read(installs_path(dir))
        .ok()
        .and_then(|b| serde_json::from_slice::<Vec<MarketInstall>>(&b).ok())
        .unwrap_or_default()
}

/// 记下/覆盖一条安装记录。失败不影响安装本身（用户已经装好了）。
fn record_install(dir: &Path, rec: MarketInstall) {
    let mut all = load_installs(dir);
    all.retain(|r| r.variant_id != rec.variant_id);
    all.push(rec);
    if let Ok(b) = serde_json::to_vec_pretty(&all) {
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::write(installs_path(dir), b);
    }
}

/// 删掉一条安装记录（卸载成功后调用，让「已安装」状态立刻消失）。
fn forget_install(dir: &Path, variant_id: &str) {
    let mut all = load_installs(dir);
    let before = all.len();
    all.retain(|r| r.variant_id != variant_id);
    if all.len() != before {
        if let Ok(b) = serde_json::to_vec_pretty(&all) {
            let _ = std::fs::write(installs_path(dir), b);
        }
    }
}

/// 按表盘 ID 清除集市安装记录（供卸载表盘 / 表盘载体原生应用时同步清理）。
pub(crate) fn forget_install_by_watchface_id_in(dir: &Path, watchface_id: &str) {
    let wid = watchface_id.trim();
    if wid.is_empty() {
        return;
    }
    let mut all = load_installs(dir);
    let before = all.len();
    all.retain(|r| r.watchface_id.trim() != wid);
    if all.len() != before {
        if let Ok(b) = serde_json::to_vec_pretty(&all) {
            let _ = std::fs::write(installs_path(dir), b);
        }
    }
}

pub(crate) fn forget_install_by_watchface_id(app: &tauri::AppHandle, watchface_id: &str) {
    use tauri::Manager;
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    forget_install_by_watchface_id_in(&market_dir(&state), watchface_id);
}

/// 卸载集市里装的快应用：先按手表实装清单确认，已不存在则直接清理本机记录并告知前端。
#[tauri::command]
pub async fn market_uninstall(
    state: tauri::State<'_, AppState>,
    addr: String,
    variant_id: String,
    package_name: String,
) -> Result<Value, String> {
    let pkg = package_name.trim().to_string();
    if pkg.is_empty() {
        return Err("缺少包名，无法卸载".to_string());
    }
    let outcome = crate::bridge::quickapp_uninstall_checked(addr, pkg).await?;
    forget_install(&market_dir(&state), &variant_id);
    let already_absent = outcome == crate::bridge::QuickAppUninstallOutcome::AlreadyAbsent;
    Ok(json!({
        "status": if already_absent { "already_absent" } else { "removed" },
        "alreadyAbsent": already_absent,
    }))
}

/// 给服务端列表补上 `installed` / `has_update`：UI 只读这两个字段。
/// 列表里一条 = 一个资源 + 当前设备对应的设备行，安装记录按 `variantId` 对。
fn annotate_installs(v: &mut Value, dir: &Path) {
    let records = load_installs(dir);
    let Some(faces) = v["faces"].as_array_mut() else {
        return;
    };
    for f in faces.iter_mut() {
        let variant_id = f["variantId"].as_str().unwrap_or("").to_string();
        let sha = f["sha"].as_str().unwrap_or("").to_string();
        let rec = records.iter().find(|r| r.variant_id == variant_id);
        let has_update = rec
            .map(|r| !sha.is_empty() && !r.sha.is_empty() && r.sha != sha)
            .unwrap_or(false);
        f["installed"] = json!(rec.is_some());
        f["has_update"] = json!(has_update);
    }
}

#[tauri::command]
pub async fn growth_pulse(app: tauri::AppHandle, state: tauri::State<'_, AppState>, mut payload: Value) -> Result<(),String> {
    let base = paid::service_base(&state)?;
    let fields = payload.as_object_mut().ok_or("invalid pulse")?;
    fields.insert("version".into(), json!(app.package_info().version.to_string()));
    paid::http().map_err(|_| "client")?.post(format!("{}/v1/growth",base.trim_end_matches('/')))
        .timeout(std::time::Duration::from_secs(6)).json(&payload).send().await
        .and_then(|r| r.error_for_status()).map_err(|_| "stats unavailable")?;
    Ok(())
}

#[tauri::command]
pub async fn market_list(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    w: Option<u32>,
    h: Option<u32>,
    model: Option<String>,
    device: Option<String>,
    member: Option<String>,
    // 设备品牌：xiaomi（缺省）/ vivo。同屏跨品牌（vivo 432 与红米 432×514）必须靠它区分，
    // 不传就按小米看（与老版本行为一致）。
    vendor: Option<String>,
    // 资源类型：watchface（缺省）/ quickapp
    restype: Option<String>,
    device_code: Option<String>,
    device_firmware: Option<String>,
    market_offset: Option<usize>,
    market_snapshot: Option<String>,
) -> Result<Value, String> {
    let base = paid::service_base(&state)?;
    let version = app.package_info().version.to_string();
    // The two legacy canvas aliases require a complete deduplicated merge.
    let dual = vendor.as_deref() != Some("vivo") && matches!(device_code.as_deref(),Some("xmws3" | "xmws4"))
        && matches!((w,h),(Some(464),Some(464))|(Some(466),Some(466)));
    let mut v = list(
        &base,
        w,
        h,
        &version,
        model.as_deref(),
        device.as_deref(),
        member.as_deref(),
        vendor.as_deref(),
        restype.as_deref(),
        device_code.as_deref(),
        device_firmware.as_deref(),
        market_offset.filter(|_| !dual).map(|n|(n,market_snapshot.as_deref())),
    )
    .await
    .map_err(|e| e.to_string())?;
    if vendor.as_deref() != Some("vivo") && matches!(device_code.as_deref(), Some("xmws3" | "xmws4")) {
        let alternate = match (w, h) {
            (Some(464), Some(464)) => Some(466),
            (Some(466), Some(466)) => Some(464),
            _ => None,
        };
        if let Some(size) = alternate {
            if let Ok(other) = list(
                &base, Some(size), Some(size), &version, model.as_deref(), device.as_deref(),
                member.as_deref(), vendor.as_deref(), restype.as_deref(),
                device_code.as_deref(), device_firmware.as_deref(), None,
            ).await {
                if let (Some(faces), Some(alternate_faces)) = (v["faces"].as_array_mut(), other["faces"].as_array()) {
                    for face in alternate_faces {
                        let code = face["device_code"].as_str().or_else(|| face["deviceCode"].as_str());
                        if code == device_code.as_deref() && !faces.iter().any(|current| current["id"] == face["id"]) {
                            faces.push(face.clone());
                        }
                    }
                }
            }
        }
    }
    let dir = market_dir(&state);
    annotate_installs(&mut v, &dir);
    Ok(v)
}

/// 下载 → 解密（内存）→ 装到设备（安装通道会按表盘 id 自动留档，之后可编辑）。
#[tauri::command]
pub async fn market_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    variant_id: String,
    product_id: Option<String>,
    device_name: Option<String>,
    device_model: Option<String>,
    face_name: Option<String>,
    // 资源类型：watchface（缺省）/ quickapp。快应用按 rpk 交给安装通道，没有表盘 id。
    restype: Option<String>,
    firmware_target: Option<crate::bridge::FirmwareTarget>,
    device_code: Option<String>,
) -> Result<Option<String>, String> {
    let metadata = json!({
        "variant_id": crate::diag::trace::safe_text(&variant_id, 100),
        "quickapp": restype.as_deref() == Some("quickapp"),
    });
    crate::diag::trace::run(
        "install_market",
        metadata,
        market_install_inner(
            app, state, addr, variant_id, product_id, device_name, device_model,
            face_name, restype, firmware_target, device_code,
        ),
    )
    .await
}

async fn market_install_inner(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    variant_id: String,
    product_id: Option<String>,
    device_name: Option<String>,
    device_model: Option<String>,
    face_name: Option<String>,
    // 资源类型：watchface（缺省）/ quickapp。快应用按 rpk 交给安装通道，没有表盘 id。
    restype: Option<String>,
    firmware_target: Option<crate::bridge::FirmwareTarget>,
    device_code: Option<String>,
) -> Result<Option<String>, String> {
    crate::diag::trace::stage("check_target", serde_json::Value::Null);
    let is_app = restype.as_deref() == Some("quickapp");
    crate::diag::set_context("install", json!({
        "source": "market", "restype": if is_app { "quickapp" } else { "watchface" },
        "phase": "download", "variant_id": &variant_id,
    }));
    if let Some(target) = &firmware_target {
        target.verify(&addr).await?;
        crate::bridge::check_native_battery_ready(&addr).await?;
    }
    let base = paid::service_base(&state)?;
    let (secret, fp, pub_b64) = paid::device_identity(&state).map_err(|e| e.to_string())?;

    paid::emit_progress(&app, "download", "开始下载…", Some(0), None);
    let (plain, sha) = {
        let app2 = app.clone();
        let mut last_emit = std::time::Instant::now();
        let r = fetch_decrypt(
            &base,
            &secret,
            &fp,
            &pub_b64,
            device_name.as_deref().unwrap_or("盘坊 App"),
            device_model.as_deref(),
            firmware_target.as_ref(),
            device_code.as_deref(),
            &variant_id,
            None,
            |sent, total| {
                if sent == 0 || last_emit.elapsed().as_millis() >= 120 || sent == total {
                    last_emit = std::time::Instant::now();
                    paid::emit_progress(&app2, "download", "下载中…", Some(sent), Some(total));
                }
            },
        )
        .await;
        match r {
            Ok((p, s)) => (p, s),
            Err(e) => {
                paid::emit_progress(&app, "error", &format!("{e}"), None, None);
                return Err(e.to_string());
            }
        }
    };
    paid::emit_progress(&app, "decrypt", "解密完成，校验通过", None, None);
    paid::emit_progress(&app, "transfer", "正在传输到手环…", None, None);

    // 安装前先认头：记安装账号（更新提示）要用表盘 id 与名称。
    // 复用了 .bin 头部，不另外让界面传。快应用没有 .bin 头，跳过。
    let header = if is_app {
        None
    } else {
        crate::watchface_bin::parse_header(&plain).ok()
    };
    let watchface_id = header
        .as_ref()
        .map(|h| h.watchface_id.clone())
        .unwrap_or_default();
    let name = face_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            header
                .as_ref()
                .map(|h| h.name.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_default();

    // 诊断：先把这一单的身份写进安装现场。安装核心随后补包大小/剩余空间，
    // 失败时补结果码 —— 导出的 report.json 里才能对上「是哪个表盘、为什么被拒」。
    crate::diag::set_context(
        "install",
        serde_json::json!({
            "source": "market",
            "restype": if is_app { "quickapp" } else { "watchface" },
            "product_id": &product_id,
            "variant_id": &variant_id,
            "face_name": &name,
            "watchface_id": &watchface_id,
            "sha": &sha,
            "bytes": plain.len(),
            "mb": plain.len() / 1_048_576,
        }),
    );

    // 表盘传 "bin"；快应用传 "rpk"（安装通道按扩展名走快应用分支）
    let ext = if is_app { "rpk" } else { "bin" };
    let installed = match &firmware_target {
        Some(target) => crate::bridge::install_native_bin(&app, &addr, plain, target).await,
        None => crate::bridge::install_file_bytes_id(&app, &addr, plain, ext.to_string(), None).await,
    };
    let id = installed.map_err(|e| {
        let msg = format!("安装失败：{e}");
        paid::emit_progress(&app, "error", &msg, None, None);
        msg
    })?;

    // 安装成功才记账：内容指纹用于「可更新」判断（与付费资源的 has_update 同一套语义）
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    record_install(
        &market_dir(&state),
        MarketInstall {
            product_id: product_id.unwrap_or_default(),
            variant_id,
            watchface_id,
            sha,
            name,
            at,
        },
    );

    paid::emit_progress(
        &app,
        "done",
        if is_app || firmware_target.is_some() {
            "安装完成"
        } else {
            "安装完成，正在激活…"
        },
        None,
        None,
    );
    Ok(id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewPackage {
    id: String,
    watchface_id: String,
    sha: String,
}

/// The list of installed IDs comes from the connected watch at the start of the batch.
/// Trust an ID for resuming only if this app also received confirmation for the same bytes.
#[tauri::command]
pub async fn market_preview_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    variant_id: String,
    package: PreviewPackage,
    device_name: Option<String>,
    device_model: Option<String>,
    already_on_watch: bool,
) -> Result<String, String> {
    static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = INSTALL.try_lock().map_err(|_| "上一个预览包正在结束，请稍后重试")?;
    if package.watchface_id.len() != 12
        || !package.watchface_id.starts_with("997")
        || !package.watchface_id.bytes().all(|b| b.is_ascii_digit())
        || package.sha.len() != 64
        || !package.sha.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("预览包信息无效，请返回集市刷新".into());
    }
    if crate::vivo::is_vivo(&addr).await {
        return Err("预览版不适配当前设备".into());
    }
    let dir = market_dir(&state).join("previews").join(sha256_hex(addr.as_bytes()));
    let record = dir.join(&package.watchface_id);
    if already_on_watch
        && std::fs::read_to_string(&record).ok().as_deref() == Some(package.sha.as_str())
    {
        return Ok(package.watchface_id);
    }

    let base = paid::service_base(&state)?;
    let (secret, fp, pubkey) = paid::device_identity(&state).map_err(|e| e.to_string())?;
    paid::emit_progress(&app, "download", "正在下载预览版…", Some(0), None);
    let mut last_emit = std::time::Instant::now();
    let (plain, sha) = fetch_decrypt(
        &base, &secret, &fp, &pubkey, device_name.as_deref().unwrap_or("盘坊 App"),
        device_model.as_deref(), None, None, &variant_id, Some(&package.id),
        |sent, total| {
            if last_emit.elapsed().as_millis() >= 120 || sent == total {
                last_emit = std::time::Instant::now();
                paid::emit_progress(&app, "download", "正在下载预览版…", Some(sent), Some(total));
            }
        },
    ).await.map_err(|e| e.to_string())?;
    let header = crate::watchface_bin::parse_header(&plain).map_err(|e| e.to_string())?;
    if sha != package.sha || header.watchface_id != package.watchface_id {
        return Err("预览包已更新，请返回集市刷新".into());
    }
    crate::diag::set_context("install", json!({
        "source": "market_preview",
        "variant_id": variant_id,
        "file_id": package.id,
        "watchface_id": package.watchface_id,
        "bytes": plain.len(),
    }));
    paid::emit_progress(&app, "transfer", "正在传输预览版…", None, None);
    let installed = crate::bridge::install_file_bytes_id(&app, &addr, plain, "bin".into(), None)
        .await
        .map_err(|e| e.to_string())?;
    if installed.as_deref() != Some(&package.watchface_id) {
        return Err("手表没有确认预览包的安装结果".into());
    }
    if let Err(error) = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&record, &sha)) {
        eprintln!("[market] 保存预览包安装记录失败：{error}");
    }
    Ok(package.watchface_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(variant_id: &str, sha: &str) -> MarketInstall {
        MarketInstall {
            product_id: "mkt_test".to_string(),
            variant_id: variant_id.to_string(),
            watchface_id: "466000107".to_string(),
            sha: sha.to_string(),
            name: "香".to_string(),
            at: 1,
        }
    }

    #[test]
    fn annotate_installs_marks_update_only_when_sha_changed() {
        let dir = std::env::temp_dir().join(format!("market-installs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        record_install(&dir, rec("mv_a", "old"));
        let mut v = json!({
            "faces": [
                {"id": "mkt_a", "variantId": "mv_a", "sha": "new"},
                {"id": "mkt_b", "variantId": "mv_b", "sha": "x"},
            ]
        });
        annotate_installs(&mut v, &dir);
        assert_eq!(v["faces"][0]["installed"], json!(true));
        assert_eq!(v["faces"][0]["has_update"], json!(true));
        assert_eq!(v["faces"][1]["installed"], json!(false));
        assert_eq!(v["faces"][1]["has_update"], json!(false));

        // 装到最新后：installed 仍为 true，has_update 变 false
        record_install(&dir, rec("mv_a", "new"));
        annotate_installs(&mut v, &dir);
        assert_eq!(v["faces"][0]["installed"], json!(true));
        assert_eq!(v["faces"][0]["has_update"], json!(false));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn forget_install_by_watchface_id_clears_matching_entries() {
        let dir = std::env::temp_dir().join(format!("market-forget-wfid-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let mut a = rec("mv_a", "s1");
        a.watchface_id = "379103301".to_string();
        let mut b = rec("mv_b", "s2");
        b.watchface_id = "466000107".to_string();
        record_install(&dir, a);
        record_install(&dir, b);

        forget_install_by_watchface_id_in(&dir, " 379103301 ");
        let left = load_installs(&dir);
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].variant_id, "mv_b");

        forget_install_by_watchface_id_in(&dir, "");
        assert_eq!(load_installs(&dir).len(), 1);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
