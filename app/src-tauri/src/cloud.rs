//! 小米云端补丁：登录（含 2FA）+ 拉取设备列表（含 authkey）+ 凭证持久化。
//! 登录与加密调用框架来自 AstroBox-NG account 模块（AGPL-3.0，署名要求见 README）；
//! get_source_list 调用形态参照环表工具箱的实现。

use crate::authkey::{self, AuthkeyClass};
use account::xiaomi::MiAccountToken;
use anyhow::Context;
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use tauri::State;

mod xiaomi_session;
use xiaomi_session::{AccountCookies, Failure};

pub const LOGIN_UA: &str =
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

#[derive(Clone, Serialize)]
pub struct CloudDevice {
    pub name: String,
    pub model: String,
    pub mac: String,
    pub authkey: String,
    #[serde(rename = "beaconkey")]
    pub beacon_key: String,
    #[serde(rename = "fwVer")]
    pub fw_ver: String,
    pub identifier: String,
    pub status: u64,
}

impl CloudDevice {
    fn from_info(info: account::xiaomi::DeviceInfo) -> Option<Self> {
        let mac = normalize_mac(&info.detail.mac);
        let authkey = info.detail.token.trim().to_owned();
        let shape = authkey::analyze(&authkey);
        let skip = mac.is_empty();
        if skip || shape.class != AuthkeyClass::ValidHex32 {
            log::warn!(
                "[get_source_list] phase=cloud_device model={:?} mac_missing={} skipped={skip} {shape}",
                info.model,
                mac.is_empty()
            );
        }
        if skip {
            return None;
        }
        Some(Self {
            name: info.name,
            model: info.model,
            mac,
            authkey,
            beacon_key: info.detail.beaconkey,
            fw_ver: info.detail.fw_ver,
            identifier: info.identifier,
            status: info.status,
        })
    }
}

pub(crate) fn normalize_mac(mac: &str) -> String {
    mac.chars()
        .filter(|ch| !ch.is_whitespace())
        .map(|ch| ch.to_ascii_uppercase())
        .collect()
}

pub(crate) fn replacement_authkey<'a>(
    devices: &'a [CloudDevice],
    address: &str,
    previous_key: &str,
) -> Result<&'a CloudDevice, &'static str> {
    let mac = normalize_mac(address);
    let device = devices
        .iter()
        .find(|device| normalize_mac(&device.mac) == mac)
        .ok_or("device_not_in_list")?;
    if authkey::analyze(&device.authkey).class != AuthkeyClass::ValidHex32 {
        return Err("invalid_key");
    }
    if device.authkey.eq_ignore_ascii_case(previous_key) {
        return Err("same_key");
    }
    Ok(device)
}

struct DeviceGroup {
    preferred: CloudDevice,
    count: usize,
    has_valid_key: bool,
    valid_conflict: bool,
}

fn deduplicate_devices(devices: impl IntoIterator<Item = CloudDevice>) -> Vec<DeviceGroup> {
    let mut group_indices: HashMap<String, usize> = HashMap::new();
    let mut groups: Vec<DeviceGroup> = Vec::new();
    for device in devices {
        let mac = normalize_mac(&device.mac);
        let valid = authkey::analyze(&device.authkey).class == AuthkeyClass::ValidHex32;
        if let Some(&index) = group_indices.get(&mac) {
            let group = &mut groups[index];
            group.count += 1;
            // 接口查询已带 status=1，响应的 status 没有已知的新旧优先级。
            // 保留组在列表里的原位置，组内选第一条合法记录；都不合法时保留第一条。
            if valid && !group.has_valid_key {
                group.preferred = device;
                group.has_valid_key = true;
            } else if valid && !device.authkey.eq_ignore_ascii_case(&group.preferred.authkey) {
                group.valid_conflict = true;
            }
        } else {
            group_indices.insert(mac, groups.len());
            groups.push(DeviceGroup {
                preferred: device,
                count: 1,
                has_valid_key: valid,
                valid_conflict: false,
            });
        }
    }
    groups
}

// ---------- 小米云端加密原语（与 account 模块实现一致，AGPL） ----------

mod mi_crypto {
    use base64::engine::general_purpose::STANDARD as B64;
    use base64::Engine as _;
    use cipher::{KeyInit, StreamCipher};
    use rand::rngs::OsRng;
    use rand::RngCore;
    use rc4::{Rc4, consts::U32};
    use sha1::{Digest as _, Sha1};
    use sha2::Sha256;
    use std::collections::HashMap;

    pub fn calc_signed_nonce(ssecurity: &str, nonce: &str) -> anyhow::Result<String> {
        let mut hasher = Sha256::default();
        hasher.update(B64.decode(ssecurity)?);
        hasher.update(B64.decode(nonce)?);
        Ok(B64.encode(hasher.finalize()))
    }

    pub fn generate_nonce(millis: u64) -> String {
        let mut rand_part = [0u8; 8];
        OsRng.fill_bytes(&mut rand_part);
        let mut buf = Vec::with_capacity(12);
        buf.extend_from_slice(&rand_part);
        buf.extend_from_slice(&((millis / 60_000) as u32).to_be_bytes());
        B64.encode(buf)
    }

    pub fn generate_enc_signature(
        url_path: &str,
        method: &str,
        signed_nonce: &str,
        params: &HashMap<String, String>,
    ) -> String {
        let mut keys: Vec<&String> = params.keys().collect();
        keys.sort();
        let mut pieces = Vec::with_capacity(2 + keys.len() + 1);
        pieces.push(method.to_uppercase());
        pieces.push(url_path.to_owned());
        for k in keys {
            pieces.push(format!("{k}={}", params.get(k).unwrap()));
        }
        pieces.push(signed_nonce.to_owned());
        let raw = pieces.join("&");
        let mut sha1 = Sha1::default();
        sha1.update(raw.as_bytes());
        B64.encode(sha1.finalize())
    }

    /// Xiaomi 风格 RC4-DROP-1024（对称：加解密同一函数）。
    pub fn rc4_drop(signed_nonce: &str, data: &[u8]) -> anyhow::Result<Vec<u8>> {
        let key_bytes = B64.decode(signed_nonce)?;
        let mut cipher = Rc4::<U32>::new(rc4::Key::<U32>::from_slice(&key_bytes));
        let mut drop_buf = [0u8; 1024];
        cipher.apply_keystream(&mut drop_buf);
        let mut out = data.to_vec();
        cipher.apply_keystream(&mut out);
        Ok(out)
    }

    pub fn rc4_encrypt_params(
        signed_nonce: &str,
        params_plain: &HashMap<String, String>,
    ) -> anyhow::Result<HashMap<String, String>> {
        let mut keys: Vec<&String> = params_plain.keys().collect();
        keys.sort();
        let mut encrypted = HashMap::new();
        for k in keys {
            let data = params_plain.get(k).unwrap().as_bytes().to_vec();
            encrypted.insert(k.to_string(), B64.encode(rc4_drop(signed_nonce, &data)?));
        }
        Ok(encrypted)
    }
}

/// 设备列表响应的宽松版本。
///
/// 账号下没有绑过设备时接口返回 `"result":{"list":null}`，account 模块的
/// `DeviceListRespone`（`list: Vec<...>`）遇到 null 直接解析失败——登录明明是成功的，
/// 却在最后一步报「解析设备列表失败」把人挡回登录页（2026-10-30 线上日志实证）。
#[derive(serde::Deserialize)]
struct LenientDeviceList {
    code: u64,
    #[serde(default)]
    result: Option<LenientDeviceListResult>,
}

#[derive(serde::Deserialize)]
struct LenientDeviceListResult {
    #[serde(default)]
    list: Option<Vec<serde_json::Value>>,
}

/// get_source_list 调用——逐字节对齐环表工具箱的可行实现：
/// 只带 cUserId / serviceToken / locale 三个 cookie，不附加任何多余头。
async fn get_source_list_call(token: &MiAccountToken) -> anyhow::Result<LenientDeviceList> {
    use base64::Engine as _;
    const PATH: &str = "/app/v1/source/get_source_list";

    if !xiaomi_session::valid_cookie_value(&token.c_user_id) {
        return Err(Failure::new("device_list", "invalid_c_user_id").into());
    }
    if !xiaomi_session::valid_cookie_value(&token.service_token) {
        return Err(Failure::new("device_list", "invalid_service_token").into());
    }
    if token.ssecurity.is_empty() {
        return Err(Failure::new("device_list", "missing_ssecurity").into());
    }

    let mut plain: HashMap<String, String> = HashMap::new();
    plain.insert("data".to_string(), r#"{"page_size":50,"status":1}"#.to_string());

    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_millis() as u64;
    let nonce = mi_crypto::generate_nonce(millis);
    let signed_nonce = mi_crypto::calc_signed_nonce(&token.ssecurity, &nonce)
        .map_err(|_| Failure::new("device_list", "invalid_ssecurity"))?;

    let mut form = plain.clone();
    form.insert(
        "rc4_hash__".to_string(),
        mi_crypto::generate_enc_signature(PATH, "POST", &signed_nonce, &plain),
    );
    let mut encrypted = mi_crypto::rc4_encrypt_params(&signed_nonce, &form)?;
    encrypted.insert(
        "signature".to_string(),
        mi_crypto::generate_enc_signature(PATH, "POST", &signed_nonce, &encrypted),
    );
    encrypted.insert("_nonce".to_string(), nonce);

    let mut cookie_header = reqwest::header::HeaderValue::from_str(&format!(
        "cUserId={}; serviceToken={}; locale=en_us;",
        token.c_user_id, token.service_token
    ))
    .map_err(|_| Failure::new("device_list", "invalid_cookie_header"))?;
    cookie_header.set_sensitive(true);

    static MI_HTTP: std::sync::OnceLock<std::result::Result<reqwest::Client, String>> =
        std::sync::OnceLock::new();
    let client = MI_HTTP
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(LOGIN_UA)
                .timeout(std::time::Duration::from_secs(30))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
        })
        .as_ref()
        .map_err(|e| anyhow::anyhow!("{e}"))?
        .clone();
    let resp = client
        .post(xiaomi_session::DEVICE_LIST_URL)
        .header("Cookie", cookie_header)
        .form(&encrypted)
        .send()
        .await
        .context("get_source_list 网络请求失败")?;

    let resp = resp.error_for_status().context("设备列表请求失败")?;
    if !resp.status().is_success() {
        return Err(Failure::new("device_list", "http_status")
            .with_number("status", resp.status().as_u16().into())
            .into());
    }
    let body = resp.text().await.context("读取设备列表响应失败")?;

    // 小米有时直接返回未加密的业务错误，保留错误码供登录诊断。
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) {
        if let Some(code) = value["code"].as_u64().filter(|code| *code != 0) {
            return Err(Failure::new("device_list", "xiaomi_rejected")
                .with_number("code", code)
                .into());
        }
    }
    let encrypted = base64::engine::general_purpose::STANDARD
        .decode(body.trim().trim_matches('"'))
        .map_err(|_| Failure::new("device_list", "invalid_base64_response"))?;
    let decrypted = mi_crypto::rc4_drop(&signed_nonce, &encrypted)
        .map_err(|_| Failure::new("device_list", "decrypt_response"))?;
    let json = String::from_utf8_lossy(&decrypted).into_owned();

    let parsed: LenientDeviceList = serde_json::from_str(&json)
        .map_err(|_| Failure::new("device_list", "invalid_json_response"))?;
    Ok(parsed)
}

/// 拉取账号下已绑定设备列表（含密钥）。
pub async fn fetch_device_list(token: MiAccountToken) -> anyhow::Result<Vec<CloudDevice>> {
    log::info!(
        "[get_source_list] token shape: ssecurity_len={} service_token_len={} user_id_set={} c_user_id_set={} device_id_set={}",
        token.ssecurity.len(),
        token.service_token.len(),
        !token.user_id.is_empty(),
        !token.c_user_id.is_empty(),
        !token.device_id.is_empty()
    );

    let resp = get_source_list_call(&token).await?;
    if resp.code != 0 {
        return Err(Failure::new("device_list", "xiaomi_rejected")
            .with_number("code", resp.code)
            .into());
    }

    let devices = resp
        .result
        .and_then(|r| r.list)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|entry| {
            // 某一台设备的字段类型异常时，继续处理列表中的其余设备。
            match serde::Deserialize::deserialize(&entry) {
                Ok(info) => CloudDevice::from_info(info),
                Err(_) => {
                    let model = entry.get("model").and_then(serde_json::Value::as_str);
                    log::warn!(
                        "[get_source_list] phase=cloud_device model={model:?} class=invalid_device_entry skipped=true"
                    );
                    None
                }
            }
        });
    Ok(deduplicate_devices(devices)
        .into_iter()
        .map(|group| {
            let class = if group.valid_conflict {
                Some("duplicate_mac_valid_conflict")
            } else if group.count > 1 && !group.has_valid_key {
                Some("duplicate_mac_no_valid_key")
            } else {
                None
            };
            if let Some(class) = class {
                log::warn!(
                    "[get_source_list] phase=cloud_device class={class} model={:?} count={}",
                    group.preferred.model,
                    group.count
                );
            }
            group.preferred
        })
        .collect())
}

/// 小米账号密码登录；返回 None 表示需要 2FA（状态已存入应用状态，等待完成验证）。
async fn login(
    state: &State<'_, crate::bridge::AppState>,
    username: String,
    password: String,
) -> Result<Option<Vec<CloudDevice>>, Failure> {
    // 持久化 deviceId：同一"设备"重复登录可显著降低触发短信验证的概率
    let device_id = load_or_create_device_id(state);
    let token = match account::xiaomi::login_mi_account_with_options(
        username,
        password,
        LOGIN_UA.to_string(),
        None,
        Some(device_id),
    )
    .await
    {
        Ok(token) => token,
        Err(err) => {
            // account 模块把 2FA 中间态打包进错误消息（"2-f-a=..." 多行载荷）
            let text = format!("{err:#}");
            if let Some(twofa) = TwoFaState::parse(&text) {
                *state.mi_2fa.lock() = Some(twofa);
                return Ok(None);
            }
            // 账号模块的错误消息可能包含响应正文，只传递已识别的错误分类。
            let failure = if let Some(http) = err.downcast_ref::<reqwest::Error>() {
                Failure::request("password_login", http)
            } else if text.contains("87001")
                || text.contains("manMachine")
                || text.contains("验证码输入错误")
            {
                Failure::new("password_login", "verification_required")
            } else if text.contains("70016")
                || text.contains("credential challenge again")
                || text.contains("用户名或密码错误")
            {
                Failure::new("password_login", "invalid_credentials")
            } else {
                Failure::new("password_login", "xiaomi_rejected")
            };
            return Err(failure);
        }
    };
    let devices = finish_with_token(state, token)
        .await
        .map_err(login_device_list_failure)?;
    Ok(Some(devices))
}

/// 读取或创建持久化的小米设备标识（6 位小写字母，与 account 模块随机格式一致）。
fn load_or_create_device_id(state: &State<'_, crate::bridge::AppState>) -> String {
    use rand::Rng;
    let generate = || -> String {
        let mut rng = rand::thread_rng();
        (0..6)
            .map(|_| (b'a' + rng.gen_range(0..26u8)) as char)
            .collect()
    };
    if let Some(dir) = &state.app_data_dir {
        let path = dir.join("mi_device_id");
        if let Ok(text) = std::fs::read_to_string(&path) {
            let trimmed = text.trim().to_string();
            if !trimmed.is_empty() {
                return trimmed;
            }
        }
        let id = generate();
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::write(&path, &id);
        return id;
    }
    generate()
}

/// 用 token 拉设备列表并持久化凭证。
pub async fn finish_with_token(
    state: &State<'_, crate::bridge::AppState>,
    token: MiAccountToken,
) -> anyhow::Result<Vec<CloudDevice>> {
    let devices = fetch_device_list(token.clone()).await?;
    *state.mi_token.lock() = Some(token.clone());
    save_token_file(state, &token);
    Ok(devices)
}

// ---------- 2FA：应用内 webview 完成流程（两种验证类型通用） ----------

const XIAOMI_WEB_LOGIN_URL: &str = "https://account.xiaomi.com/pass/serviceLogin?sid=miothealth&callback=https%3A%2F%2Fsts-hlth.io.mi.com%2Fhealthapp%2Fsts";

/// 手机验证码 / 小米官方网页安全登录：
/// 直接借用受控内置浏览器打开小米健康官方登录页（支持短信验证码/密码/扫码），
/// 登录成功后命中 STS 跳转自动关窗，走与 2FA 相同的 cookie 换凭证与拉设备链路。
#[tauri::command]
pub async fn xiaomi_web_login_start(
    app: tauri::AppHandle,
    state: State<'_, crate::bridge::AppState>,
) -> Result<Option<u32>, String> {
    let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
    #[cfg(desktop)]
    {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("2fa") {
            let _ = window.set_focus();
            return Ok(None);
        }
    }
    let device_id = load_or_create_device_id(&state);
    *state.mi_2fa.lock() = Some(TwoFaState {
        url: XIAOMI_WEB_LOGIN_URL.to_string(),
        user_id: String::new(),
        device_id,
        ssecurity: String::new(),
        c_user_id: String::new(),
        location: String::new(),
        nonce: 0,
        psecurity: String::new(),
        pass_token: String::new(),
    });
    open_2fa_browser(&app, &state).await
}

/// 打开应用内验证窗口/受控浏览器（验证会话的 cookie 会留在里面，供完成后读取）。
/// 注意：必须是 async 命令——同步命令在主线程执行，创建窗口会死锁（窗口黑屏、应用未响应）。
///
/// 返回受控浏览器 id（仅移动端；桌面端为 None）——前端用它过滤**过期**的 `wf-2fa` 事件
/// （用户点「重新验证」会开新窗口，旧窗口关闭时会推一条「未完成」，不该盖掉新流程）。
#[tauri::command]
pub async fn xiaomi_2fa_open(
    app: tauri::AppHandle,
    state: State<'_, crate::bridge::AppState>,
) -> Result<Option<u32>, String> {
    let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
    open_2fa_browser(&app, &state).await
}

async fn open_2fa_browser(
    app: &tauri::AppHandle,
    state: &State<'_, crate::bridge::AppState>,
) -> Result<Option<u32>, String> {
    let Some(twofa) = state.mi_2fa.lock().clone() else {
        return Err("没有进行中的二次验证".to_string());
    };

    #[cfg(mobile)]
    {
        use inappbrowser::InappbrowserExt;
        let browser = app.inappbrowser();
        // 先关闭上一次未收尾的受控验证窗口，避免旧窗口迟到事件干扰新登录
        close_2fa_browser(app, state).await;
        let is_web_login = twofa.url == XIAOMI_WEB_LOGIN_URL;
        let request = inappbrowser::OpenControlledRequest {
            url: twofa.url.clone(),
            title: Some(
                if is_web_login {
                    "小米账号登录"
                } else {
                    "小米账号验证"
                }
                .to_string(),
            ),
            user_agent: Some(LOGIN_UA.to_string()),
            intercept_prefixes: vec![xiaomi_session::STS_CALLBACK.to_string()],
            // 读取当前 WebView 的会话后再关窗，兼容非持久化 Cookie 存储。
            close_on_intercept: false,
            ephemeral: true,
            width: None,
            height: None,
        };
        let id = browser
            .open_controlled(request)
            .await
            .map_err(|_| "打开小米登录窗口失败，请重试".to_string())?;
        *state.mi_2fa_browser.lock() = Some(id);
        // ★ 自动收尾：用户不需要点任何「我已完成验证」（2026-10-06 用户要求）
        spawn_2fa_auto_complete(app.clone(), id, is_web_login);
        Ok(Some(id))
    }

    #[cfg(desktop)]
    {
        use std::sync::atomic::{AtomicU32, Ordering};
        use tauri::Manager;
        static NEXT_ID: AtomicU32 = AtomicU32::new(1);
        if let Some(existing) = app.get_webview_window("2fa") {
            let _ = existing.set_focus();
            return Ok(None);
        }
        let url = twofa.url.parse().map_err(|_| "小米登录页面地址无效")?;
        tauri::webview::WebviewWindowBuilder::new(app, "2fa", tauri::WebviewUrl::External(url))
            .title("小米账号验证")
            .user_agent(LOGIN_UA)
            .incognito(true)
            .inner_size(430.0, 740.0)
            .build()
            .map_err(|_| "打开小米登录窗口失败，请重试".to_string())?;
        // 桌面端同理：轮询验证窗口里的会话 cookie，拿到就自动完成（不用点按钮）
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        *state.mi_2fa_browser.lock() = Some(id);
        spawn_2fa_auto_complete_desktop(app.clone(), id);
        Ok(None)
    }
}

/// 调用方持有 XIAOMI_CONNECTION。
async fn close_2fa_browser(app: &tauri::AppHandle, state: &State<'_, crate::bridge::AppState>) {
    let active_browser = state.mi_2fa_browser.lock().take();
    #[cfg(mobile)]
    {
        use inappbrowser::InappbrowserExt;
        if let Some(id) = active_browser {
            let _ = app.inappbrowser().close_controlled(id).await;
        }
    }
    #[cfg(desktop)]
    {
        use tauri::Manager;
        let _ = active_browser;
        if let Some(window) = app.get_webview_window("2fa") {
            let _ = window.close();
        }
    }
}

/// 2FA 进度事件（`wf-2fa`）。诊断字段只包含阶段、原因和数字错误码。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TwoFaProgress {
    pub phase: String,
    pub message: String,
    pub browser_id: Option<u32>,
    pub devices: Option<Vec<CloudDevice>>,
    pub user_id: Option<String>,
    pub diagnostic: Option<String>,
}

impl TwoFaProgress {
    fn emit(self, app: &tauri::AppHandle) {
        use tauri::Emitter;
        let _ = app.emit("wf-2fa", self);
    }

    fn done(
        app: &tauri::AppHandle,
        state: &State<'_, crate::bridge::AppState>,
        browser_id: Option<u32>,
        devices: Vec<CloudDevice>,
    ) {
        let user_id = state
            .mi_token
            .lock()
            .as_ref()
            .map(|token| token.user_id.trim().to_owned())
            .filter(|id| !id.is_empty());
        Self {
            phase: "done".into(),
            message: format!("已登录，找到 {} 台设备", devices.len()),
            browser_id,
            devices: Some(devices),
            user_id,
            diagnostic: None,
        }
        .emit(app);
    }

    fn failed(app: &tauri::AppHandle, browser_id: Option<u32>, error: Failure) {
        log::warn!("[xiaomi_login] {error}");
        Self {
            phase: "error".into(),
            message: error.message().into(),
            browser_id,
            devices: None,
            user_id: None,
            diagnostic: Some(error.to_string()),
        }
        .emit(app);
    }
}

#[cfg(mobile)]
async fn wait_2fa_callback(app: &tauri::AppHandle, id: u32) -> Result<(), Failure> {
    use inappbrowser::{Error, InappbrowserExt};

    let hit = app
        .inappbrowser()
        .wait_for_intercept(id, Some(300_000))
        .await
        .map_err(|error| {
            let reason = match error {
                Error::Browser(ref msg) if msg == "timed out" => "wait_timeout",
                Error::Browser(ref msg) if msg == "browser was closed" => "closed",
                _ => "wait_failed",
            };
            Failure::new("browser", reason)
        })?;
    if !url::Url::parse(&hit).is_ok_and(|url| xiaomi_session::is_sts_callback(&url)) {
        return Err(Failure::new("browser", "invalid_callback"));
    }
    Ok(())
}

/// 等待回调时不占用连接锁，命中后才读取 Cookie 并完成登录。
#[cfg(mobile)]
fn spawn_2fa_auto_complete(app: tauri::AppHandle, id: u32, is_web_login: bool) {
    use tauri::Manager;

    tauri::async_runtime::spawn(async move {
        let callback = wait_2fa_callback(&app, id).await;
        let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
        let state = app.state::<crate::bridge::AppState>();
        if *state.mi_2fa_browser.lock() != Some(id) {
            return;
        }
        if callback.is_ok() {
            TwoFaProgress {
                phase: "verifying".into(),
                message: if is_web_login {
                    "登录成功，正在读取设备…"
                } else {
                    "验证通过，正在完成登录…"
                }
                .into(),
                browser_id: Some(id),
                devices: None,
                user_id: None,
                diagnostic: None,
            }
            .emit(&app);
        }
        let result = complete_mobile_2fa(&app, &state, id, callback).await;
        match result {
            Ok(devices) => TwoFaProgress::done(&app, &state, Some(id), devices),
            Err(error) => TwoFaProgress::failed(&app, Some(id), error),
        }
    });
}

#[cfg(desktop)]
fn spawn_2fa_auto_complete_desktop(app: tauri::AppHandle, id: u32) {
    use tauri::Manager;

    tauri::async_runtime::spawn(async move {
        for _ in 0..150 {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
            let state = app.state::<crate::bridge::AppState>();
            if *state.mi_2fa_browser.lock() != Some(id) {
                return;
            }
            let Some(window) = app.get_webview_window("2fa") else {
                *state.mi_2fa_browser.lock() = None;
                TwoFaProgress::failed(&app, None, Failure::new("browser", "closed"));
                return;
            };
            let cookies = collect_webview_cookies(&window);
            if cookies.validate().is_err() {
                continue;
            }
            let result = complete_2fa_inner(&state, cookies).await;
            *state.mi_2fa_browser.lock() = None;
            let _ = window.close();
            match result {
                Ok(devices) => TwoFaProgress::done(&app, &state, None, devices),
                Err(error) => TwoFaProgress::failed(&app, None, error),
            }
            return;
        }
        let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
        let state = app.state::<crate::bridge::AppState>();
        if *state.mi_2fa_browser.lock() == Some(id) {
            *state.mi_2fa_browser.lock() = None;
            if let Some(window) = app.get_webview_window("2fa") {
                let _ = window.close();
            }
            TwoFaProgress::failed(&app, None, Failure::new("browser", "wait_timeout"));
        }
    });
}

#[cfg(desktop)]
fn collect_webview_cookies(window: &tauri::WebviewWindow) -> AccountCookies {
    let mut cookies = AccountCookies::default();
    for &address in xiaomi_session::ACCOUNT_COOKIE_URLS {
        let Ok(url) = url::Url::parse(address) else {
            continue;
        };
        if let Ok(values) = window.cookies_for_url(url) {
            cookies.extend_from_url(
                address,
                values
                    .into_iter()
                    .map(|cookie| (cookie.name().to_owned(), cookie.value().to_owned())),
            );
        }
    }
    cookies
}

#[cfg(mobile)]
async fn collect_verified_cookies(
    app: &tauri::AppHandle,
    id: u32,
) -> Result<AccountCookies, Failure> {
    use inappbrowser::InappbrowserExt;
    let browser = app.inappbrowser();
    let mut cookies = AccountCookies::default();
    for &address in xiaomi_session::ACCOUNT_COOKIE_URLS {
        let values = browser
            .get_cookies(id, address.to_owned())
            .await
            .map_err(|_| Failure::new("browser", "read_cookies"))?;
        cookies.extend_from_url(
            address,
            values.into_iter().map(|cookie| (cookie.name, cookie.value)),
        );
    }
    Ok(cookies)
}

#[cfg(mobile)]
async fn complete_mobile_2fa(
    app: &tauri::AppHandle,
    state: &State<'_, crate::bridge::AppState>,
    id: u32,
    callback: Result<(), Failure>,
) -> Result<Vec<CloudDevice>, Failure> {
    use inappbrowser::InappbrowserExt;
    if *state.mi_2fa_browser.lock() != Some(id) {
        return Err(Failure::new("browser", "session_replaced"));
    }
    let result = match callback {
        Ok(()) => collect_verified_cookies(app, id).await,
        Err(error) => Err(error),
    };
    let _ = app.inappbrowser().close_controlled(id).await;
    *state.mi_2fa_browser.lock() = None;
    complete_2fa_inner(state, result?).await
}

/// 手动收尾入口，和自动收尾共用凭证交换。
#[tauri::command]
pub async fn xiaomi_complete_2fa(
    app: tauri::AppHandle,
    state: State<'_, crate::bridge::AppState>,
) -> Result<Vec<CloudDevice>, String> {
    #[cfg(mobile)]
    {
        let id =
            (*state.mi_2fa_browser.lock()).ok_or_else(|| "请先打开小米登录窗口".to_string())?;
        let callback = wait_2fa_callback(&app, id).await;
        let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
        complete_mobile_2fa(&app, &state, id, callback)
            .await
            .map_err(report_login_error)
    }
    #[cfg(desktop)]
    {
        use tauri::Manager;
        let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
        let window = app
            .get_webview_window("2fa")
            .ok_or_else(|| "请先打开小米登录窗口".to_string())?;
        let cookies = collect_webview_cookies(&window);
        cookies.validate().map_err(report_login_error)?;
        *state.mi_2fa_browser.lock() = None;
        let _ = window.close();
        complete_2fa_inner(&state, cookies)
            .await
            .map_err(report_login_error)
    }
}

/// 调用方持有 XIAOMI_CONNECTION，避免过期浏览器覆盖新会话。
async fn complete_2fa_inner(
    state: &State<'_, crate::bridge::AppState>,
    cookies: AccountCookies,
) -> Result<Vec<CloudDevice>, Failure> {
    let twofa = state
        .mi_2fa
        .lock()
        .clone()
        .ok_or_else(|| Failure::new("browser", "no_pending_login"))?;
    let token = xiaomi_session::exchange(cookies, &twofa.device_id).await?;
    let devices = finish_with_token(state, token)
        .await
        .map_err(login_device_list_failure)?;
    *state.mi_2fa.lock() = None;
    Ok(devices)
}

fn login_device_list_failure(error: anyhow::Error) -> Failure {
    if let Some(http) = error.downcast_ref::<reqwest::Error>() {
        return Failure::request("device_list", http);
    }
    error
        .downcast::<Failure>()
        .unwrap_or_else(|_| Failure::new("device_list", "request_failed"))
}

fn report_login_error(error: Failure) -> String {
    log::warn!("[xiaomi_login] {error}");
    error.message().to_string()
}

/// 备用路径（推送确认型 2FA）：粘贴验证后浏览器地址栏的 STS 链接完成登录。
#[tauri::command]
pub async fn xiaomi_complete_2fa_sts(
    app: tauri::AppHandle,
    state: State<'_, crate::bridge::AppState>,
    sts_url: String,
) -> Result<Vec<CloudDevice>, String> {
    let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
    let Some(twofa) = state.mi_2fa.lock().clone() else {
        return Err("没有进行中的二次验证".to_string());
    };
    let token = xiaomi_session::complete_pasted_sts(twofa, &sts_url)
        .await
        .map_err(report_login_error)?;
    let devices = finish_with_token(&state, token)
        .await
        .map_err(login_device_list_failure)
        .map_err(report_login_error)?;
    *state.mi_2fa.lock() = None;
    close_2fa_browser(&app, &state).await;
    Ok(devices)
}

#[derive(Debug, Clone, Serialize)]
pub struct TwoFaState {
    pub url: String,
    pub user_id: String,
    pub device_id: String,
    pub ssecurity: String,
    pub c_user_id: String,
    pub location: String,
    pub nonce: u64,
    pub psecurity: String,
    pub pass_token: String,
}

impl TwoFaState {
    /// 解析 account 模块打包在错误消息里的 2FA 载荷：
    /// `2-f-a={url}\nuser-id=...\ndevice-id=...\nssecurity=...\nc-user-id=...\nlocation=...\nnonce=...\npsecurity=...\npass-token=...`
    fn parse(text: &str) -> Option<Self> {
        if !text.contains("2-f-a=") {
            return None;
        }
        let mut map: HashMap<String, String> = HashMap::new();
        for line in text.lines() {
            if let Some((key, value)) = line.split_once('=') {
                map.insert(key.trim().to_string(), value.trim().to_string());
            }
        }
        Some(Self {
            url: map.get("2-f-a")?.clone(),
            user_id: map.get("user-id").cloned().unwrap_or_default(),
            device_id: map.get("device-id").cloned().unwrap_or_default(),
            ssecurity: map.get("ssecurity").cloned().unwrap_or_default(),
            c_user_id: map.get("c-user-id").cloned().unwrap_or_default(),
            location: map.get("location").cloned().unwrap_or_default(),
            nonce: map.get("nonce").and_then(|v| v.parse().ok()).unwrap_or(0),
            psecurity: map.get("psecurity").cloned().unwrap_or_default(),
            pass_token: map.get("pass-token").cloned().unwrap_or_default(),
        })
    }
}

// ---------- 凭证持久化 ----------

fn token_file_path(state: &State<'_, crate::bridge::AppState>) -> Option<PathBuf> {
    let dir = state.app_data_dir.as_ref()?;
    Some(dir.join("mi_token.json"))
}

fn save_token_file(state: &State<'_, crate::bridge::AppState>, token: &MiAccountToken) {
    let Some(dir) = state.app_data_dir.as_ref() else {
        return;
    };
    let Some(path) = token_file_path(state) else {
        return;
    };
    let Ok(plain) = serde_json::to_vec(token) else {
        return;
    };
    let paid_dir = crate::paid::paid_dir(dir);
    let data = crate::paid::seal_archive(&paid_dir, &plain).unwrap_or(plain);
    let _ = crate::paid::atomic_write(&path, &data);
}

fn load_token_file(state: &State<'_, crate::bridge::AppState>) -> Option<MiAccountToken> {
    let dir = state.app_data_dir.as_ref()?;
    let path = token_file_path(state)?;
    let raw = std::fs::read(&path).ok()?;
    let was_plain = !crate::paid::is_sealed(&raw);
    let paid_dir = crate::paid::paid_dir(dir);
    let plain = crate::paid::open_archive(&paid_dir, &raw).ok()?;
    let tok: MiAccountToken = serde_json::from_slice(&plain).ok()?;
    // 兼容老版本明文 mi_token.json，读取成功后顺手加密覆写
    if was_plain {
        if let Ok(sealed) = crate::paid::seal_archive(&paid_dir, &plain) {
            let _ = crate::paid::atomic_write(&path, &sealed);
        }
    }
    Some(tok)
}

// ---------- Tauri 命令 ----------

#[tauri::command]
pub async fn xiaomi_login(
    app: tauri::AppHandle,
    state: State<'_, crate::bridge::AppState>,
    username: String,
    password: String,
) -> Result<serde_json::Value, String> {
    let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
    close_2fa_browser(&app, &state).await;
    *state.mi_2fa.lock() = None;
    match login(&state, username, password).await {
        Ok(Some(devices)) => Ok(serde_json::json!({ "requires2fa": false, "devices": devices })),
        Ok(None) => {
            let s = state
                .mi_2fa
                .lock()
                .clone()
                .ok_or_else(|| "二次验证状态失效，请重新登录".to_string())?;
            Ok(serde_json::json!({ "requires2fa": true, "url": s.url }))
        }
        Err(err) => Err(report_login_error(err)),
    }
}

#[tauri::command]
pub fn xiaomi_2fa_url(state: State<'_, crate::bridge::AppState>) -> Result<String, String> {
    state
        .mi_2fa
        .lock()
        .clone()
        .map(|s| s.url)
        .ok_or_else(|| "没有进行中的二次验证".to_string())
}

/// 调用方持有 XIAOMI_CONNECTION。静默刷新用保存的 serviceToken 直接查询一次，
/// 启动和用户主动重新导入则走原来的 passToken 续期流程。
pub(crate) async fn refresh_saved_device_list(
    state: &State<'_, crate::bridge::AppState>,
    use_saved_session: bool,
) -> Result<Vec<CloudDevice>, &'static str> {
    let token = load_token_file(state).ok_or("XIAOMI_SESSION_MISSING: 无本地小米登录凭证")?;
    if use_saved_session {
        return fetch_device_list(token)
            .await
            .map_err(device_list_failure);
    }
    let fallback_device_id = if token.device_id.trim().is_empty() {
        load_or_create_device_id(state)
    } else {
        String::new()
    };
    let refreshed = xiaomi_session::refresh(token, &fallback_device_id)
        .await
        .map_err(|err| {
            log::warn!("[xiaomi_restore] {err}");
            err.restore_message()
        })?;
    finish_with_token(state, refreshed).await.map_err(device_list_failure)
}

fn device_list_failure(err: anyhow::Error) -> &'static str {
    let failure = login_device_list_failure(err);
    log::warn!("[xiaomi_restore] {failure}");
    failure.restore_message()
}

/// 用本地凭证拉取设备列表，成功则免登录。
#[tauri::command]
pub async fn xiaomi_restore(
    state: State<'_, crate::bridge::AppState>,
    use_saved_session: Option<bool>,
) -> Result<Vec<CloudDevice>, String> {
    let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
    refresh_saved_device_list(&state, use_saved_session.unwrap_or(false))
        .await
        .map_err(str::to_owned)
}

#[tauri::command]
pub async fn xiaomi_logout(
    app: tauri::AppHandle,
    state: State<'_, crate::bridge::AppState>,
) -> Result<bool, String> {
    use crate::conn::DevBrand;
    let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
    let supervisor = crate::conn::get();
    if let Some(sup) = &supervisor {
        if let Some(addr) = sup.desired_addr(DevBrand::Xiaomi) {
            sup.disarm(&addr);
            crate::bridge::teardown_device(&addr).await;
        }
    }
    *state.mi_token.lock() = None;
    *state.mi_2fa.lock() = None;
    crate::mi_log::clear_saved_log_devices(&state);
    close_2fa_browser(&app, &state).await;
    if let Some(path) = token_file_path(&state) {
        match std::fs::remove_file(path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("清除小米登录凭证失败: {e}")),
        }
    }
    Ok(supervisor.is_some_and(|sup| sup.desired_addr(DevBrand::Vivo).is_some()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAC: &str = "AA:BB:CC:DD:EE:FF";
    const KEY_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const KEY_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    fn device(mac: &str, key: &str) -> CloudDevice {
        CloudDevice {
            name: String::new(),
            model: String::new(),
            mac: mac.to_owned(),
            authkey: key.to_owned(),
            beacon_key: String::new(),
            fw_ver: String::new(),
            identifier: String::new(),
            status: 1,
        }
    }

    #[test]
    fn prefers_valid_key_after_invalid_key() {
        let groups = deduplicate_devices([device(MAC, "invalid"), device(MAC, KEY_A)]);
        assert_eq!(groups.len(), 1);
        assert!(groups[0].preferred.authkey == KEY_A);
        assert!(!groups[0].valid_conflict);
    }

    #[test]
    fn keeps_valid_key_before_invalid_key() {
        let groups = deduplicate_devices([device(MAC, KEY_A), device(MAC, "")]);
        assert_eq!(groups.len(), 1);
        assert!(groups[0].preferred.authkey == KEY_A);
    }

    #[test]
    fn merges_mac_case_and_whitespace_without_counting_key_case_as_conflict() {
        let groups = deduplicate_devices([
            device(MAC, KEY_A),
            device(" aa:bb:cc: dd:ee:ff\t", &KEY_A.to_ascii_uppercase()),
        ]);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].count, 2);
        assert!(!groups[0].valid_conflict);
    }

    #[test]
    fn flags_different_valid_keys_and_keeps_first_valid_record() {
        let mut second = device(MAC, KEY_B);
        second.status = 2;
        let groups = deduplicate_devices([device(MAC, ""), device(MAC, KEY_A), second]);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].count, 3);
        assert!(groups[0].valid_conflict);
        assert!(groups[0].preferred.authkey == KEY_A);
    }

    #[test]
    fn retains_one_invalid_record_in_its_original_list_position() {
        let other_mac = "AA:BB:CC:DD:EE:01";
        let groups = deduplicate_devices([
            device(MAC, ""),
            device(other_mac, KEY_A),
            device(MAC, "invalid"),
        ]);
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].count, 2);
        assert!(!groups[0].has_valid_key);
        assert!(groups[0].preferred.authkey.is_empty());
        assert_eq!(groups[1].preferred.mac, other_mac);
    }

    #[test]
    fn reconnect_requires_a_changed_valid_key_for_the_matching_mac() {
        let devices = [device(MAC, KEY_A)];
        assert!(replacement_authkey(&devices, " aa:bb:cc:dd:ee:ff ", KEY_B).is_ok());
        assert!(matches!(
            replacement_authkey(&devices, MAC, &KEY_A.to_ascii_uppercase()),
            Err("same_key")
        ));
        assert!(matches!(
            replacement_authkey(&devices, "AA:BB:CC:DD:EE:01", KEY_B),
            Err("device_not_in_list")
        ));
        assert!(matches!(
            replacement_authkey(&[device(MAC, "invalid")], MAC, KEY_B),
            Err("invalid_key")
        ));
    }
}
