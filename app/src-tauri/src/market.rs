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
use crate::paid::{self, http, sha256_hex, RuntimeMinRequirement};

/// 单包上限：正常表盘最大 20MB 左右，留足余量但别让异常响应吃光内存
const MAX_BYTES: u64 = 128 * 1024 * 1024;

// General device families (o66, p67, etc.) cannot distinguish hardware revisions.
fn official_hardware(target: &crate::bridge::FirmwareTarget) -> Result<String> {
    let mut found = None;
    for field in [&target.model, &target.product_device] {
        let model = field.trim().to_ascii_uppercase();
        if matches!(model.as_bytes(), [b'M', b'0'..=b'9', b'0'..=b'9', b'0'..=b'9', b'0'..=b'9', b'B'|b'W', b'1'..=b'9']) {
            if found.as_ref().is_some_and(|old| old != &model) {
                bail!("手环硬件型号不一致，请重新检测");
            }
            found = Some(model);
        }
    }
    found.ok_or_else(|| anyhow!("未读取到具体硬件型号，暂不能安装官方组件"))
}

pub(crate) async fn download_canopus(
    state: &AppState,
    variant: &str,
    target: &crate::bridge::FirmwareTarget,
    runtime: Option<&corelib::device::canopus::CanopusDeviceInfo>,
) -> Result<(Vec<u8>, RuntimeMinRequirement), String> {
    let base = paid::service_base(state)?;
    let (secret, fp, public) = paid::device_identity(state).map_err(|e| e.to_string())?;
    let (bytes, _, minimum) = fetch_decrypt(
        &base, &secret, &fp, &public, "盘坊 App", Some(&target.model),
        Some(target), Some(&target.device_code), variant, None, runtime, |_, _| {},
    ).await.map_err(|e| e.to_string())?;
    Ok((bytes, minimum))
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
    preview_unconnected: Option<bool>,
    page: Option<(usize, Option<&str>)>,
) -> Result<Value> {
    let mut url = format!("{}/v1/market/list", base.trim_end_matches('/'));
    let mut sep = '?';
    if let (Some(w), Some(h)) = (w, h) {
        url.push_str(&format!("{sep}w={w}&h={h}"));
        sep = '&';
    }
    url.push_str(&format!("{sep}app={}&order_mode=server", urlencode(app)));
    if let Some(preview) = preview_unconnected {
        url.push_str(if preview { "&preview_unconnected=1" } else { "&preview_unconnected=0" });
    }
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
    trial: Option<&TrialFile>,
    runtime: Option<&corelib::device::canopus::CanopusDeviceInfo>,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<(Vec<u8>, String, RuntimeMinRequirement)> {
    crate::integrity::resource_check().map_err(anyhow::Error::msg)?;
    let route = if trial.is_some() { "/v1/market/trial/download" } else { "/v1/market/download" };
    let mut body = json!({
        "device_fp": device_fp,
        "device_pubkey": device_pub_b64,
        "device_name": device_name,
        "device_model": device_model,
    });
    if let Some(file) = trial {
        body["trial_variant_id"] = variant_id.into();
        body["file_id"] = file.id.as_str().into();
        body["device_firmware"] = file.device_firmware.clone().into();
        body["vendor"] = file.vendor.as_str().into();
        body["w"] = file.w.into();
        body["h"] = file.h.into();
    } else {
        body["variant_id"] = variant_id.into();
    }
    if variant_id.starts_with("official-corona-") {
        let info = runtime.filter(|i| !i.safe_mode && i.error_code == 0 && i.framework_revision != 0
            && i.target_id.as_deref().is_some_and(|id| !id.is_empty()))
            .ok_or_else(|| anyhow!("请先激活所需的 Canopus 管理器并重新检测"))?;
        body["canopus_runtime"] = json!({"frameworkRevision":info.framework_revision,
            "targetId":info.target_id,"safeMode":info.safe_mode,"errorCode":info.error_code});
    }
    if let Some(code) = device_code.filter(|s| !s.is_empty()) {
        body["device_code"] = code.into();
    }
    if let Some(target) = firmware_target {
        body["device_code"] = target.device_code.as_str().into();
        body["device_firmware"] = target.firmware_version.as_str().into();
        body["device_model"] = target.download_device_model().into();
    }
    if variant_id.starts_with("official-") {
        let target = firmware_target.ok_or_else(|| anyhow!("请先连接手环并检测实际硬件型号"))?;
        body["device_model"] = official_hardware(target)?.into();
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
    let mut d = paid::read_download_authorization(r, route).await?;
    // 兼容集市的嵌套凭证与试用版的扁平凭证，两者使用同一套设备密钥。
    if trial.is_some() && d["url"].is_null() {
        d["url"] = d["download_url"].clone();
    }
    let url = paid::authorized_download_url(&d, route)?;
    let minimum = RuntimeMinRequirement::from_authorization(&d)?;
    let meta = d.get("file").unwrap_or(&d);
    if let Some(info) = runtime {
        let expected = &meta["manager_runtime"];
        if expected["frameworkRevision"] != info.framework_revision || expected["targetId"].as_str() != info.target_id.as_deref() {
            bail!("未能核实 Corona 所需的管理器版本，请刷新详情后重试");
        }
    }
    let sha_plain = meta["sha256_plain"].as_str().unwrap_or_default().to_string();
    let total = meta["size"].as_u64().unwrap_or(0);
    if let Some(file) = trial {
        let kind = meta.get("package_kind").or_else(|| d.get("package_kind")).and_then(Value::as_str);
        if file.sha.len() != 64 || file.sha != sha_plain || total == 0 || total > MAX_BYTES
            || kind != Some(file.package_kind.as_str())
        {
            bail!("试用版已更新，请刷新后再试");
        }
    }

    let cipher = paid::download_cipher(&http()?, url, total, Some(MAX_BYTES), &mut on_progress).await?;
    on_progress(cipher.len() as u64, total.max(cipher.len() as u64));

    crate::diag::trace::stage("verify_package", json!({"cipher_bytes": cipher.len()}));
    if let Some(hash) = meta.get("sha256_cipher").unwrap_or(&d["sha256_cipher"]).as_str().filter(|hash| !hash.is_empty()) {
        if sha256_hex(&cipher) != hash { bail!("下载文件校验失败，请重试"); }
    }
    let wrap = d.get("key_wrap").unwrap_or(&d["cek_wrapped"]);
    let decoded;
    let wrap = if let Some(raw) = wrap.as_str() {
        decoded = serde_json::from_str(raw)?;
        &decoded
    } else { wrap };
    let plain = paid::unwrap_and_decrypt_owned(
        secret,
        wrap,
        d["file_nonce"].as_str().unwrap_or_default(),
        cipher,
    )?;
    if !sha_plain.is_empty() && sha256_hex(&plain) != sha_plain {
        bail!("文件校验失败（内容与服务端不一致）");
    }
    let sha = if sha_plain.is_empty() {
        sha256_hex(&plain)
    } else {
        sha_plain
    };
    Ok((plain, sha, minimum))
}

// ---------------------------------------------------------------- 本机安装记录（更新提示用）

/// 一次集市安装：记住装的是哪个资源、哪个设备行、哪个内容指纹。
/// 下次拉列表时比对服务端的 `sha`，不一致就是「可更新」。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct MarketInstall {
    pub device: String,
    pub channel: String,
    pub file_id: String,
    pub app_package: String,
    pub module_id: String,
    pub theme_id: String,
    pub current: bool,
    pub updated_at: i64,
    pub version: String,
    pub latest_sha: String,
    // 只缓存核对结果，不覆盖被移出试用清单的历史安装版本和归属。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trial_check: Option<TrialCheck>,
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
    read_records(&installs_path(dir)).unwrap_or_default()
}

// 展示可以降级为空列表，写入前只有文件确实不存在才能从空列表开始。
pub(crate) fn read_records<T: serde::de::DeserializeOwned>(path: &Path) -> std::io::Result<Vec<T>> {
    match std::fs::read(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        bytes => Ok(serde_json::from_slice(&bytes?)?),
    }
}

// 所有渠道共享当前归属，保留被覆盖的各包历史。旧记录没有设备，不能据此认定当前安装。
static INSTALLS: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

pub(crate) fn device_key(addr: &str) -> String {
    sha256_hex(addr.trim().to_ascii_lowercase().as_bytes())
}

impl MarketInstall {
    fn same_target(&self, other: &Self) -> bool {
        (!self.watchface_id.is_empty() && self.watchface_id == other.watchface_id)
            || (!self.app_package.is_empty() && self.app_package == other.app_package)
            || (!self.module_id.is_empty() && self.module_id == other.module_id)
            || (!self.theme_id.is_empty() && self.theme_id == other.theme_id)
    }
}

fn update_installs(dir: &Path, change: impl FnOnce(&mut Vec<MarketInstall>)) -> bool {
    let _guard = INSTALLS.lock();
    update_locked(dir, change).is_ok()
}

fn update_locked(dir: &Path, change: impl FnOnce(&mut Vec<MarketInstall>)) -> std::io::Result<()> {
    let mut all = read_records(&installs_path(dir))?;
    change(&mut all);
    paid::atomic_write(&installs_path(dir), &serde_json::to_vec(&all)?)
}

pub(crate) fn legacy_exclusions(dir: &Path, marker: &Path, device: &str) -> std::io::Result<std::collections::HashSet<String>> {
    let _guard = INSTALLS.lock();
    let removed = read_records::<String>(&marker.with_extension("removed"))?;
    let existing = read_records::<MarketInstall>(&installs_path(dir))?;
    Ok(removed.into_iter().chain(existing.into_iter()
        .filter(|r| r.device == device).map(|r| r.watchface_id)).collect())
}

pub(crate) fn import_legacy(dir: &Path, marker: &Path, mut imports: Vec<MarketInstall>, complete: bool) -> std::io::Result<()> {
    let _guard = INSTALLS.lock();
    if marker.try_exists()? { return Ok(()); }
    let pending = marker.with_extension("removed");
    if !imports.is_empty() {
        // 核验留档期间用户可能已经卸载或重装，落盘前再检查一次。
        let removed = read_records::<String>(&pending)?;
        let mut all = read_records::<MarketInstall>(&installs_path(dir))?;
        let original_len = all.len();
        imports.sort_by_key(|r| std::cmp::Reverse(r.at));
        for rec in imports {
            if !removed.contains(&rec.watchface_id)
                && !all.iter().any(|r| r.device == rec.device && r.same_target(&rec)) {
                all.push(rec);
            }
        }
        if all.len() != original_len {
            paid::atomic_write(&installs_path(dir), &serde_json::to_vec(&all)?)?;
        }
    }
    if complete {
        paid::atomic_write(marker, &[])?;
        let _ = std::fs::remove_file(pending);
    }
    Ok(())
}

fn record_install(dir: &Path, mut rec: MarketInstall) {
    rec.current = true;
    update_installs(dir, |all| {
        all.retain(|r| !(r.device == rec.device && r.channel == rec.channel
            && r.variant_id == rec.variant_id && r.file_id == rec.file_id));
        for r in all.iter_mut().filter(|r| r.device == rec.device && r.same_target(&rec)) {
            r.current = false;
        }
        all.push(rec);
    });
}

pub(crate) fn installed(state: &AppState, addr: &str, mut rec: MarketInstall) {
    rec.device = device_key(addr);
    rec.at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64).unwrap_or_default();
    record_install(&market_dir(state), rec);
}

pub(crate) fn current_installs(state: &AppState, addr: &str) -> Vec<MarketInstall> {
    let device = device_key(addr);
    load_installs(&market_dir(state)).into_iter()
        .filter(|r| r.current && r.device == device).collect()
}

/// 相册编辑只认当前设备上最后一次有效安装，历史记录和试用版不能证明正式版归属。
#[tauri::command]
pub fn watchface_install_sources(state: tauri::State<'_, AppState>, addr: String) -> Value {
    let mut sources = serde_json::Map::new();
    for row in current_installs(&state, &addr) {
        if row.watchface_id.is_empty() { continue; }
        // 有冲突的旧账本无法确定归属。
        sources.entry(row.watchface_id).and_modify(|v| *v = Value::Null).or_insert_with(|| json!({
            "channel": row.channel, "productId": row.product_id,
            "variantId": row.variant_id, "fileId": row.file_id,
        }));
    }
    Value::Object(sources)
}

/// 只在手环确认返回完整清单后对齐当前标记。断线、部分清单和安全模式不清除记录。
pub(crate) fn reconcile_runtime(
    state: &AppState, addr: &str, kind: RuntimeKind, present: std::collections::HashSet<&str>,
) {
    invalidate_runtime_records(&market_dir(state), addr, kind, |id| !present.contains(id));
}

pub(crate) fn mark_replaced_locally(state: &AppState, addr: &str, kind: RuntimeKind, replaced: &str) {
    invalidate_runtime_records(&market_dir(state), addr, kind, |id| id == replaced);
}

fn invalidate_runtime_records(
    dir: &Path, addr: &str, kind: RuntimeKind, stale: impl Fn(&str) -> bool,
) {
    let device = device_key(addr);
    let absent = |r: &MarketInstall| {
        let id = match kind {
            RuntimeKind::Module => &r.module_id,
            RuntimeKind::Theme => &r.theme_id,
        };
        r.current && r.device == device && !id.is_empty() && stale(id)
    };
    if load_installs(dir).iter().any(&absent) {
        update_installs(dir, |all| {
            for rec in all.iter_mut().filter(|r| absent(r)) {
                rec.current = false;
            }
        });
    }
}

#[derive(Clone, Copy)]
pub(crate) enum RuntimeKind { Module, Theme }

// 等待旧账恢复时卸载过的表盘，不能在重试时凭残留的留档重新标为已装。
fn remember_legacy_removal(dir: &Path, device: &str, wid: &str) -> std::io::Result<()> {
    let Some(root) = dir.parent() else { return Ok(()); };
    let paid_dir = root.join("paid");
    let marker = paid_dir.join(format!("migrated-{device}"));
    if marker.try_exists()? || matches!(paid_dir.join("installs.json").try_exists(), Ok(false)) {
        return Ok(());
    }
    let pending = marker.with_extension("removed");
    let mut removed = read_records::<String>(&pending)?;
    if !removed.iter().any(|id| id == wid) {
        removed.push(wid.to_owned());
        paid::atomic_write(&pending, &serde_json::to_vec(&removed)?)?;
    }
    Ok(())
}

fn forget_install_by_watchface_id_in(dir: &Path, addr: &str, watchface_id: &str) {
    let wid = watchface_id.trim();
    if wid.is_empty() { return; }
    let device = device_key(addr);
    let _guard = INSTALLS.lock();
    let _ = remember_legacy_removal(dir, &device, wid);
    let _ = update_locked(dir, |all| all.retain(|r| r.device != device || r.watchface_id.trim() != wid));
}

pub(crate) fn forget_install_by_watchface_id(app: &tauri::AppHandle, addr: &str, watchface_id: &str) {
    use tauri::Manager;
    if let Some(state) = app.try_state::<AppState>() {
        forget_install_by_watchface_id_in(&market_dir(&state), addr, watchface_id);
    }
}

pub(crate) fn forget_package(state: &AppState, addr: &str, pkg: &str) {
    if pkg.is_empty() { return; }
    let device = device_key(addr);
    update_installs(&market_dir(state), |all| all.retain(|r| r.device != device || r.app_package != pkg));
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
    let outcome = crate::bridge::quickapp_uninstall_checked(addr.clone(), pkg.clone()).await?;
    let device = device_key(&addr);
    update_installs(&market_dir(&state), |all| all.retain(|r| r.device != device
        || !(r.app_package == pkg || (r.channel == "free" && r.variant_id == variant_id))));
    let already_absent = outcome == crate::bridge::QuickAppUninstallOutcome::AlreadyAbsent;
    Ok(json!({
        "status": if already_absent { "already_absent" } else { "removed" },
        "alreadyAbsent": already_absent,
    }))
}

/// 给服务端列表补上 `installed` / `has_update`：UI 只读这两个字段。
/// 列表里一条 = 一个资源 + 当前设备对应的设备行，安装记录按 `variantId` 对。
fn annotate_installs(v: &mut Value, records: &[MarketInstall]) {
    let Some(faces) = v["faces"].as_array_mut() else {
        return;
    };
    for f in faces.iter_mut() {
        let variant_id = f["variantId"].as_str().unwrap_or("").to_string();
        let sha = f["sha"].as_str().unwrap_or("").to_string();
        let rec = records.iter().find(|r| r.channel == "free" && r.variant_id == variant_id);
        if let Some(summary) = f.get("trialSummary") {
            let (has_update, needs_check) = trial::summary_status(summary, records);
            f["trialUpdate"] = json!(has_update);
            f["trialNeedsCheck"] = json!(needs_check);
        }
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

/// 公开的正式版更新记录，仅供展示，与安装和下载通道独立。
#[tauri::command]
pub async fn resource_changelogs(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    collection: Option<String>,
    product_id: String,
    channel: Option<String>,
    device_code: Option<String>,
    firmware_version: Option<String>,
    w: Option<u32>,
    h: Option<u32>,
    model: Option<String>,
    vendor: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<Value, String> {
    let base = paid::service_base(&state)?;
    let mut url = reqwest::Url::parse(&format!(
        "{}/v1/resources/changelogs",
        base.trim_end_matches('/')
    ))
    .map_err(|_| "服务地址无效".to_string())?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("product_id", product_id.trim());
        query.append_pair("app", &app.package_info().version.to_string());
        for (key, value) in [
            ("collection", collection),
            ("channel", channel),
            ("device_code", device_code),
            ("firmware_version", firmware_version),
            ("model", model),
            ("vendor", vendor),
        ] {
            if let Some(value) = value.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                query.append_pair(key, value);
            }
        }
        if let Some(w) = w {
            query.append_pair("w", &w.to_string());
        }
        if let Some(h) = h {
            query.append_pair("h", &h.to_string());
        }
        if let Some(limit) = limit {
            query.append_pair("limit", &limit.clamp(1, 100).to_string());
        }
        if let Some(offset) = offset {
            query.append_pair("offset", &offset.to_string());
        }
    }
    paid::get_json_url(url.as_str(), None, "更新历史加载失败")
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn market_v2_home(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    vendor: Option<String>,
    device_code: Option<String>,
    w: Option<u32>,
    h: Option<u32>,
    model: Option<String>,
    device: Option<String>,
    device_firmware: Option<String>,
) -> Result<Value, String> {
    let base = paid::service_base(&state)?;
    let version = app.package_info().version.to_string();
    let response = paid::json_http().map_err(|e| e.to_string())?
        .get(format!("{}/v1/market/v2/home", base.trim_end_matches('/')))
        .header("X-Panfang-App-Version", &version)
        .query(&[("app", version.as_str()), ("vendor", vendor.as_deref().unwrap_or("xiaomi"))])
        .query(&[("device_code", device_code), ("model", model), ("device", device),
            ("device_firmware", device_firmware)])
        .query(&[("w", w), ("h", h)])
        .send().await.map_err(|e| e.to_string())?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(Value::Null);
    }
    response.error_for_status().map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())
}

// 列表与分页保留完整 JSON，包括 configRevision 和每件作品的动图、分类、飙升分。
#[tauri::command]
pub async fn market_order(
    state: tauri::State<'_, AppState>,
    mut request: Value,
) -> Result<Value, String> {
    let base = paid::service_base(&state)?;
    let version = paid::PLUGIN_RESOURCE_CLIENT_VERSION;
    request.as_object_mut().ok_or("请求格式异常")?.insert("app".into(), json!(version));
    let response = paid::json_http().map_err(|e| e.to_string())?
        .post(format!("{}/v1/market/order", base.trim_end_matches('/')))
        .header("X-Panfang-App-Version", version)
        .json(&request)
        .send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    if status.as_u16() == 401 {
        return Err("登录已过期，请重新绑定".into());
    }
    let body: Value = response.json().await.map_err(|_| "加载失败")?;
    if !status.is_success() {
        return Err(paid::api_error_text(&body, "加载失败"));
    }
    Ok(body)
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
    addr: Option<String>,
    preview_unconnected: Option<bool>,
    market_offset: Option<usize>,
    market_snapshot: Option<String>,
) -> Result<Value, String> {
    let base = paid::service_base(&state)?;
    let version = app.package_info().version.to_string();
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
        preview_unconnected,
        market_offset.map(|n|(n,market_snapshot.as_deref())),
    )
    .await
    .map_err(|e| e.to_string())?;
    annotate_installs(&mut v, &current_installs(&state, addr.as_deref().unwrap_or_default()));
    Ok(v)
}

#[derive(Deserialize, Serialize)]
pub struct ResolveBundleItem {
    id: String,
    #[serde(rename = "type", default = "default_bundle_item_type")]
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    collection: Option<String>,
}

fn default_bundle_item_type() -> String {
    "resource".into()
}

#[tauri::command]
pub async fn market_resolve_bundle(
    state: tauri::State<'_, AppState>,
    items: Vec<ResolveBundleItem>,
    w: Option<i64>,
    h: Option<i64>,
    device_code: Option<String>,
    firmware_version: Option<String>,
    model: Option<String>,
    vendor: Option<String>,
) -> Result<Value, String> {
    if items.is_empty() {
        return Ok(json!({ "items": [] }));
    }
    if items.len() > 32 {
        return Err("一次最多查询 32 项资源".into());
    }

    let device = device_code
        .as_deref()
        .map(str::trim)
        .filter(|code| !code.is_empty())
        .or_else(|| model.as_deref().map(str::trim));
    resolve_bundle(&state, items, device, firmware_version.as_deref(), vendor.as_deref(), w, h).await
}

pub(crate) async fn resolve_free_module(
    state: &AppState, id: &str, device: &str, firmware: &str,
) -> Result<Value, String> {
    let item = ResolveBundleItem { id: id.into(), kind: "resource".into(), collection: Some("market".into()) };
    let mut reply = resolve_bundle(state, vec![item], Some(device), Some(firmware), Some("xiaomi"), None, None).await?;
    let row = reply["items"].get_mut(0).ok_or("无法核实模块信息，请刷新作品后重试")?;
    if row["available"] != true || row["key"] != format!("resource:market:{id}") {
        return Err("当前设备或固件暂无可用的模块，请刷新作品后重试".into());
    }
    Ok(row["face"].take())
}

async fn resolve_bundle(
    state: &AppState, items: Vec<ResolveBundleItem>, device: Option<&str>,
    firmware_version: Option<&str>, vendor: Option<&str>, w: Option<i64>, h: Option<i64>,
) -> Result<Value, String> {
    let base = paid::service_base(state)?;
    let response = paid::json_http()
        .map_err(|e| e.to_string())?
        .post(format!(
            "{}/v1/market/resolve-bundle",
            base.trim_end_matches('/')
        ))
        .header("X-Panfang-App-Version", paid::PLUGIN_RESOURCE_CLIENT_VERSION)
        .json(&json!({
            "items": items,
            "device": device.unwrap_or_default(),
            "firmware": firmware_version.unwrap_or_default(),
            "vendor": vendor,
            "screen_w": w.unwrap_or_default(),
            "screen_h": h.unwrap_or_default(),
        }))
        .send()
        .await
        .map_err(|e| e.without_url().to_string())?;
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("登录已过期，请重新绑定".into());
    }
    let body = response.json::<Value>().await;
    if !status.is_success() {
        return Err(paid::api_error_text(
            &body.unwrap_or_default(),
            "资源详情加载失败",
        ));
    }
    body.map_err(|e| e.without_url().to_string())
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
    if matches!(restype.as_deref(), Some("resource_pack" | "canopus_module")) {
        return Err("此作品需要通过 Canopus 安装，请返回作品详情重试".into());
    }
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
            Ok((p, s, _)) => (p, s),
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
    let app_package = if is_app {
        crate::bridge::rpk_package_name(&plain).unwrap_or_default()
    } else { String::new() };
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
    self::installed(&state, &addr, MarketInstall {
        product_id: product_id.unwrap_or_default(),
        file_id: variant_id.clone(),
        variant_id,
        channel: "free".into(),
        watchface_id: id.clone().unwrap_or(watchface_id),
        app_package,
        sha,
        name,
        ..Default::default()
    });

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

mod trial;
pub use trial::*;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_items_default_to_resource_and_preserve_explicit_type_and_collection() {
        let items: Vec<ResolveBundleItem> = serde_json::from_value(json!([
            { "id": "a" },
            { "id": "b", "type": "plugin", "collection": "tools" }
        ]))
        .unwrap();
        assert_eq!(
            json!(items),
            json!([
                { "id": "a", "type": "resource" },
                { "id": "b", "type": "plugin", "collection": "tools" }
            ])
        );
    }

    #[test]
    fn official_hardware_preserves_original_models_and_rejects_unknown_or_conflicting_ids() {
        let target = |model: &str, product: &str| crate::bridge::FirmwareTarget {
            model: model.into(), product_device: product.into(),
            firmware_version: "3.1.28".into(), device_code: "xmb10".into(),
        };
        for model in ["M2456B1", "M2457B1", "M2458B1", "M2459B1"] {
            assert_eq!(official_hardware(&target(model, "o66")).unwrap(), model);
            assert_eq!(official_hardware(&target("o66", &model.to_lowercase())).unwrap(), model);
        }
        assert!(official_hardware(&target("miwear.watch.o66cn", "o66")).is_err());
        assert!(official_hardware(&target("M2456B1", "M2457B1")).is_err());
    }

    fn rec(variant_id: &str, sha: &str) -> MarketInstall {
        MarketInstall {
            product_id: "mkt_test".to_string(),
            variant_id: variant_id.to_string(),
            watchface_id: "466000107".to_string(),
            sha: sha.to_string(),
            name: "香".to_string(),
            at: 1,
            device: device_key("a"),
            channel: "free".into(),
            ..Default::default()
        }
    }

    #[test]
    fn overwrite_changes_current_channel_for_only_one_device_and_one_package() {
        let dir = std::env::temp_dir().join(format!("market-channels-{}", uuid::Uuid::new_v4()));
        for (device, channel, file, dial) in [
            ("a", "formal", "one", "1"), ("a", "formal", "two", "2"),
            ("b", "formal", "one", "1"), ("a", "trial", "one", "1"),
            ("a", "trial", "one", "1"),
        ] {
            record_install(&dir, MarketInstall {
                device:device_key(device), channel:channel.into(), file_id:file.into(), watchface_id:dial.into(),
                ..rec("v", "old")
            });
        }
        let rows = load_installs(&dir);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows.iter().filter(|r| r.current).count(), 3);
        assert_eq!(rows.iter().find(|r| !r.current).unwrap().channel, "formal");
        forget_install_by_watchface_id_in(&dir,"a","1");
        assert!(load_installs(&dir).iter().any(|r| r.device == device_key("b") && r.current));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn local_overwrite_only_retires_current_flag_for_exact_device_and_kind() {
        let dir = std::env::temp_dir().join(format!("market-themes-{}", uuid::Uuid::new_v4()));
        for device in ["a","b"] {
            record_install(&dir, MarketInstall {
                device:device_key(device), channel:"formal".into(), file_id:"formal".into(),
                theme_id:"timer".into(), ..Default::default()
            });
        }
        record_install(&dir, MarketInstall {
            device:device_key("a"), channel:"free".into(), file_id:"free".into(),
            module_id:"timer".into(), ..Default::default()
        });
        invalidate_runtime_records(&dir, "a", RuntimeKind::Theme, |id| id == "timer");
        let rows = load_installs(&dir);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows.iter().filter(|r| r.current).count(), 2);
        assert!(rows.iter().any(|r| !r.current && r.device == device_key("a") && r.theme_id == "timer"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn theme_identity_is_separate_from_modules_and_apps_and_preserves_legacy() {
        let theme = MarketInstall { theme_id: "music".into(), ..Default::default() };
        let module = MarketInstall { module_id: "music".into(), ..Default::default() };
        let app = MarketInstall { app_package: "music".into(), ..Default::default() };
        assert!(theme.same_target(&theme));
        assert!(!theme.same_target(&module));
        assert!(!theme.same_target(&app));
        let legacy: MarketInstall = serde_json::from_value(json!({"module_id":"music"})).unwrap();
        assert!(legacy.same_target(&module));
        assert!(!legacy.same_target(&theme));
    }

    #[test]
    fn same_package_switches_from_trial_to_formal_without_touching_other_apps() {
        let dir = std::env::temp_dir().join(format!("market-app-{}", uuid::Uuid::new_v4()));
        for (device, channel, package) in [
            ("vivo-a", "trial", "one"), ("vivo-a", "free", "two"),
            ("vivo-b", "trial", "one"), ("vivo-a", "formal", "one"),
        ] {
            record_install(&dir, MarketInstall {
                device: device_key(device), channel: channel.into(), file_id: package.into(),
                app_package: package.into(), ..Default::default()
            });
        }
        let rows = load_installs(&dir);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows.iter().filter(|r| r.current).count(), 3);
        let replaced = rows.iter().find(|r| !r.current).unwrap();
        assert_eq!(replaced.device, device_key("vivo-a"));
        assert_eq!(replaced.channel, "trial");
        assert!(rows.iter().any(|r| r.current && r.device == device_key("vivo-a")
            && r.channel == "formal" && r.app_package == "one"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn trial_update_never_sets_free_install_flag() {
        let mut data = json!({"faces":[{"variantId":"v","trialSummary":{"trialVariantId":"v","latestSha":"new"}}]});
        annotate_installs(&mut data, &[MarketInstall {
            channel:"trial".into(), latest_sha:"old".into(),
            trial_check: Some(TrialCheck { manifest_sha:"new".into(), has_update:true }),
            ..rec("v","old")
        }]);
        assert_eq!(data["faces"][0]["trialUpdate"],true);
        assert_eq!(data["faces"][0]["installed"],false);
        assert_eq!(data["faces"][0]["has_update"],false);
    }

    #[test]
    fn annotate_installs_marks_update_only_when_sha_changed() {
        let dir = std::env::temp_dir().join(format!("market-installs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        record_install(&dir, rec("mv_a", "old"));
        let latest = json!({"version": "1.2", "summary": "优化显示", "publishedAt": 123});
        let mut v = json!({
            "faces": [
                {"id": "mkt_a", "variantId": "mv_a", "sha": "new", "latestChangelog": latest},
                {"id": "mkt_b", "variantId": "mv_b", "sha": "x"},
            ]
        });
        annotate_installs(&mut v, &load_installs(&dir));
        assert_eq!(v["faces"][0]["installed"], json!(true));
        assert_eq!(v["faces"][0]["has_update"], json!(true));
        assert_eq!(v["faces"][0]["latestChangelog"], latest);
        assert!(v["faces"][1].get("latestChangelog").is_none());
        assert_eq!(v["faces"][1]["installed"], json!(false));
        assert_eq!(v["faces"][1]["has_update"], json!(false));

        // 装到最新后：installed 仍为 true，has_update 变 false
        record_install(&dir, rec("mv_a", "new"));
        annotate_installs(&mut v, &load_installs(&dir));
        assert_eq!(v["faces"][0]["installed"], json!(true));
        assert_eq!(v["faces"][0]["has_update"], json!(false));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_retry_preserves_history_and_excludes_confirmed_removals() {
        let root = std::env::temp_dir().join(format!("market-retry-{}", uuid::Uuid::new_v4()));
        let dir = root.join("market");
        let paid_dir = root.join("paid");
        let marker = paid_dir.join(format!("migrated-{}", device_key("a")));
        paid::atomic_write(&paid_dir.join("installs.json"), b"[").unwrap();
        paid::atomic_write(&installs_path(&dir), b"[").unwrap();
        let row = |id: &str| MarketInstall {
            device: device_key("a"), watchface_id: id.into(), current: true, ..Default::default()
        };
        assert!(import_legacy(&dir, &marker, vec![row("1")], true).is_err());
        assert!(!marker.exists());
        forget_install_by_watchface_id_in(&dir, "a", "1");
        record_install(&dir, row("2"));
        assert_eq!(std::fs::read(installs_path(&dir)).unwrap(), b"[");
        paid::atomic_write(&installs_path(&dir), b"[]").unwrap();
        import_legacy(&dir, &marker, vec![row("1"), row("2")], false).unwrap();
        assert!(!marker.exists());
        let exclusions = legacy_exclusions(&dir, &marker, &device_key("a")).unwrap();
        assert!(exclusions.contains("1") && exclusions.contains("2"));
        assert!(legacy_exclusions(&dir, &marker.with_file_name("migrated-b"), &device_key("b")).unwrap().is_empty());
        record_install(&dir, MarketInstall { channel:"trial".into(), ..row("2") });
        import_legacy(&dir, &marker, vec![row("1"), row("2")], true).unwrap();
        assert!(marker.exists());
        assert!(!marker.with_extension("removed").exists());
        let rows: Vec<_> = load_installs(&dir).into_iter().filter(|r| r.current).collect();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].watchface_id, "2");
        assert_eq!(rows[0].channel, "trial");
        forget_install_by_watchface_id_in(&dir, "a", "2");
        import_legacy(&dir, &marker, vec![row("2")], true).unwrap();
        assert!(load_installs(&dir).is_empty());
        std::fs::remove_dir_all(root).unwrap();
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

        forget_install_by_watchface_id_in(&dir, "a", " 379103301 ");
        let left = load_installs(&dir);
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].variant_id, "mv_b");

        forget_install_by_watchface_id_in(&dir, "a", "");
        assert_eq!(load_installs(&dir).len(), 1);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
