//! 付费表盘客户端（App 侧）：设备密钥、绑定、列表、下载解密、直装。
//!
//! 与 `docs/接口契约-授权服务-v1.md` v1.2 对应。要点：
//! - **明文不落盘**：下载的是密文，密钥包裹用设备私钥解开，解密在内存完成，直接喂给安装通道
//! - 设备身份：本机生成一对 X25519 密钥（`device.key`）+ 一个随机 `device_uuid`；
//!   `device_fp = sha256(device_uuid)`，公钥随每次请求上报（服务端用它包裹文件钥匙）
//! - 登录态：绑定成功后拿到 `license_token`，用**设备私钥派生**的密钥加密后存盘（`session.enc`）
//!
//! 设备私钥保存在应用私有目录，文件访问由系统应用沙箱隔离。

use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use aes_gcm::aead::{Aead, AeadInPlace, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use hkdf::Hkdf;
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};

use crate::bridge::AppState;

mod batch;

/// 密钥包裹的 KDF 上下文，必须与服务端一致（`server/src/crypto.rs`）
const WRAP_INFO: &[u8] = b"wf-cek-wrap-v1";
const SESSION_INFO: &[u8] = b"wf-session-v1";
/// 本地留档（已装表盘的 .bin）加解密用；与「会话」分开的上下文，避免密钥复用
const ARCHIVE_INFO: &[u8] = b"wf-archive-v1";
/// 留档密文头：老版本存的是明文（没有这个头）→ 读取时自动兼容
const ARCHIVE_MAGIC: &[u8] = b"WFENC1\0";
const DEFAULT_BASE: &str = "https://api.hobjl-shop.top";

// ---------------------------------------------------------------- 小工具

fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}
fn b64d(s: &str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(s.trim().as_bytes())
        .context("base64 解码失败")
}
pub fn sha256_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

/// 原子写文件（同目录写 `.tmp` → `sync_all` → `rename`），防止移动端强杀/断电截断半截 JSON 或密文。
pub fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|s| s.to_str()).unwrap_or("dat")
    ));
    {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        let _ = f.sync_all();
    }
    std::fs::rename(&tmp, path)
}

/// 与授权服务通信用的 HTTP 客户端（付费链路与 App 自更新共用连接池）。
pub(crate) fn http() -> Result<reqwest::Client> {
    pooled_http(false)
}

// Only negotiate compression for JSON. Keep byte offsets and lengths intact for downloads.
pub(crate) fn json_http() -> Result<reqwest::Client> {
    pooled_http(true)
}

fn pooled_http(gzip: bool) -> Result<reqwest::Client> {
    type Pool = OnceLock<std::result::Result<reqwest::Client, String>>;
    static RAW: Pool = OnceLock::new();
    static JSON: Pool = OnceLock::new();
    let pool = if gzip { &JSON } else { &RAW };
    let res = pool.get_or_init(|| {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("X-Panfang-Capabilities", reqwest::header::HeaderValue::from_static("runtime-min-v1,paid-supplement-v1"));
        reqwest::Client::builder()
            .default_headers(headers)
            .gzip(gzip)
            .user_agent(concat!("Panfang/", env!("CARGO_PKG_VERSION"), " (watchface-installer)"))
            .timeout(std::time::Duration::from_secs(120))
            .build()
            .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
    });
    res.as_ref().cloned().map_err(|e| anyhow!("{e}"))
}

// ---------------------------------------------------------------- 登录态

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Session {
    pub license_token: String,
    pub expires_at: i64,
    pub mi_user_id: String,
    pub display: String,
    /// 爱发电 user_id（`a5d5fa40…`）：账号页要给买家截图用的唯一标识。
    /// `#[serde(default)]`：老登录态没有这两个字段，缺了不能让 session.enc 读不出来。
    #[serde(default)]
    pub afdian_user_id: String,
    /// 爱发电昵称（只有走 OAuth 绑定时拿得到；老绑定是空串，页面退回显示 user_id）。
    #[serde(default)]
    pub afdian_name: String,
    /// 会话来源：`"afdian"`（正式爱发电绑定，含老版本空串默认）或 `"order_claim"`（仅匿名订单号激活）。
    #[serde(default)]
    pub auth_kind: String,
}

// ---------------------------------------------------------------- 本机身份与状态

pub struct Ctx {
    pub dir: PathBuf,
    pub base: String,
    pub secret: StaticSecret,
    pub pub_b64: String,
    pub fp: String,
    pub session: Option<Session>,
    // 只存在于当前进程。新尝试、订单认领和退出都会使上一轮回执失效。
    delivery_session: uuid::Uuid,
    binding_revision: u64,
    oauth_state: Option<String>,
    pending_session: Option<Session>,
}

impl Ctx {
    /// 载入或创建：设备密钥、设备 id、已保存的登录态。
    pub fn load_or_create(dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&dir);
        let key_path = dir.join("device.key");
        let secret = match std::fs::read(&key_path) {
            Ok(raw) if raw.len() == 32 => {
                let mut k = [0u8; 32];
                k.copy_from_slice(&raw);
                StaticSecret::from(k)
            }
            _ => {
                let mut k = [0u8; 32];
                rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut k);
                let _ = std::fs::write(&key_path, k);
                StaticSecret::from(k)
            }
        };
        let pub_b64 = b64(PublicKey::from(&secret).as_bytes());

        let id_path = dir.join("device_uuid");
        let uuid = match std::fs::read_to_string(&id_path) {
            Ok(s) if !s.trim().is_empty() => s.trim().to_string(),
            _ => {
                let mut raw = [0u8; 16];
                rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut raw);
                let s = hex::encode(raw);
                let _ = std::fs::write(&id_path, &s);
                s
            }
        };
        let fp = match std::fs::read_to_string(dir.join("android_id"))
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            // 跨卸载重装稳定：Kotlin 插件启动时把系统的 ANDROID_ID 写到 paid/android_id，
            // 原始值只在本机参与哈希，服务端只见到 sha256 结果。
            Some(id) => sha256_hex(format!("android:{id}").as_bytes()),
            None => sha256_hex(uuid.as_bytes()),
        };

        let base = std::fs::read_to_string(dir.join("base.txt"))
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .filter(|s| cfg!(debug_assertions) || s.starts_with("https://"))
            .unwrap_or_else(|| DEFAULT_BASE.to_string());

        let mut ctx = Self {
            dir,
            base,
            secret,
            pub_b64,
            fp,
            session: None,
            delivery_session: uuid::Uuid::new_v4(),
            binding_revision: 0,
            oauth_state: None,
            pending_session: None,
        };
        ctx.session = ctx.load_session();
        ctx
    }

    fn session_key(&self) -> [u8; 32] {
        let hk = Hkdf::<Sha256>::new(None, self.secret.as_bytes());
        let mut k = [0u8; 32];
        hk.expand(SESSION_INFO, &mut k).expect("hkdf");
        k
    }

    fn load_session(&self) -> Option<Session> {
        let raw = std::fs::read(self.dir.join("session.enc")).ok()?;
        if raw.len() < 13 {
            return None;
        }
        let key = self.session_key();
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        let plain = cipher
            .decrypt(Nonce::from_slice(&raw[..12]), Payload { msg: &raw[12..], aad: &[] })
            .ok()?;
        serde_json::from_slice(&plain).ok()
    }

    pub fn save_session(&mut self, s: Session) -> Result<()> {
        let key = self.session_key();
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| anyhow!("AES: {e}"))?;
        let mut nonce = [0u8; 12];
        rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut nonce);
        let plain = serde_json::to_vec(&s)?;
        let mut out = nonce.to_vec();
        out.extend_from_slice(
            &cipher
                .encrypt(Nonce::from_slice(&nonce), Payload { msg: &plain, aad: &[] })
                .map_err(|_| anyhow!("登录态加密失败"))?,
        );
        atomic_write(&self.dir.join("session.enc"), &out)?;
        if self.token() != Some(s.license_token.as_str()) {
            self.revoke_deliveries();
        }
        self.session = Some(s);
        Ok(())
    }

    fn reset_binding(&mut self) -> u64 {
        self.binding_revision += 1;
        self.oauth_state = None;
        self.pending_session = None;
        self.binding_revision
    }

    fn check_binding(&self, attempt: u64) -> Result<()> {
        if attempt != self.binding_revision || attempt == 0 {
            bail!("绑定流程已结束，请重新授权");
        }
        Ok(())
    }

    fn cancel_binding(&mut self, attempt: u64) {
        if self.binding_revision == attempt {
            self.reset_binding();
        }
    }

    fn stage_binding(&mut self, attempt: u64, session: Session) -> Result<()> {
        self.check_binding(attempt)?;
        self.pending_session = Some(session);
        self.oauth_state = None;
        Ok(())
    }

    fn confirm_binding(&mut self, attempt: u64) -> Result<Value> {
        self.check_binding(attempt)?;
        let s = self.pending_session.as_ref().ok_or_else(|| anyhow!("请先完成授权"))?.clone();
        self.save_session(s.clone()).map_err(|_| anyhow!("本机保存失败，请检查存储空间后重试"))?;
        self.reset_binding();
        Ok(json!({
            "bound": true, "afdian_bound": true, "display": s.display,
            "afdian_user_id": s.afdian_user_id, "afdian_name": s.afdian_name,
            "expires_at": s.expires_at,
        }))
    }

    fn revoke_deliveries(&mut self) {
        let old = std::mem::replace(&mut self.delivery_session, uuid::Uuid::new_v4());
        crate::plugin::revoke_deliveries(old);
    }

    fn clear_session(&mut self) -> Result<()> {
        self.revoke_deliveries();
        self.reset_binding();
        if let Err(e) = std::fs::remove_file(self.dir.join("session.enc")) {
            if e.kind() != std::io::ErrorKind::NotFound {
                bail!("本机登录信息未清除，请重试退出");
            }
        }
        self.session = None;
        Ok(())
    }

    /// 登录态是否可用（未过期）
    pub fn token(&self) -> Option<&str> {
        let s = self.session.as_ref()?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        if s.expires_at > now && !s.license_token.is_empty() {
            Some(s.license_token.as_str())
        } else {
            None
        }
    }
}

/// 付费模块的数据目录（设备密钥、登录态都放这里）
pub fn paid_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("paid")
}

// ---------------------------------------------------------------- 本机安装记录（更新提醒用）

/// 一次安装的账：某个设备行（variant）上次装到手环上的**是哪个版本**。
/// `sha` = 那次装的包体内容指纹（与服务端 `/v1/me` 的 `latest_sha` 同算法），判「可更新」比它；
/// `version` 只用于界面显示 —— 版本号是人工填的字符串，管理页「强制替换」可以不改版本号换内容。
/// 安装时某个包的内容指纹。身份优先用**表盘 id**（跨版本稳定；重传/换包都不会变），
/// 无 id（空或全零）的老包退回文件名。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct InstalledPackage {
    #[serde(default)]
    pub watchface_id: String,
    #[serde(default)]
    pub file_name: String,
    /// 这个包在安装时的 `sha256_plain`
    #[serde(default)]
    pub sha: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct InstallRecord {
    #[serde(default)]
    pub device: String,
    pub product_id: String,
    pub variant_id: String,
    pub version: String,
    /// 整行内容指纹（全量包体聚合）。老 App/老记录用它；新逻辑优先用 `packages`。
    pub sha: String,
    /// 这次装上车机（手环）的表盘 id：管理页标「可更新」时按它对上
    #[serde(default)]
    pub dials: Vec<String>,
    /// 安装时**最新版全部包**的快照（不只是这次勾选安装的几个）：
    /// 逐包判断「哪个包有更新」用。老记录没有这个字段 → 空，
    /// `paid_list` 会尝试用本机留档还原；还原不到再退回整行 `sha` 比较。
    #[serde(default)]
    pub packages: Vec<InstalledPackage>,
    /// 安装时间（unix 秒）
    pub at: i64,
}

/// 包的身份键：有有效表盘 id 用 id，否则用文件名。
fn package_key(watchface_id: Option<&str>, file_name: &str) -> String {
    let wid = watchface_id.unwrap_or("").trim();
    if wid.is_empty() || wid == "000000000000" {
        format!("name:{file_name}")
    } else {
        format!("id:{wid}")
    }
}

fn installed_package_key(p: &InstalledPackage) -> String {
    package_key(Some(&p.watchface_id), &p.file_name)
}

// 旧账没有设备标识，只接受这台设备留档与安装指纹一致的表盘。
// 留档不会跟随卸载删除，因此每台设备只迁移一次，后续完全以分渠道记录为准。
fn migrate_legacy_installs(state: &AppState, addr: &str) {
    let _ = migrate_legacy_in(&dir_of(state), addr);
}

// 账本不可读时整批暂缓。单个留档异常只重试该项，不阻塞已核实的其他安装记录。
fn migrate_legacy_in(dir: &Path, addr: &str) -> Result<()> {
    if addr.trim().is_empty() { return Ok(()); }
    let device = crate::market::device_key(addr);
    let marker = dir.join(format!("migrated-{device}"));
    if marker.try_exists()? { return Ok(()); }
    let Some(root) = dir.parent() else { return Ok(()); };
    let mac: String = addr.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    let archive = root.join("watchface_archive").join(mac);
    let mut imported = Vec::new();
    let records = crate::market::read_records::<InstallRecord>(&installs_path(dir))?;
    let market = root.join("market");
    let excluded = crate::market::legacy_exclusions(&market, &marker, &device)?;
    let mut complete = true;
    for rec in records.into_iter().filter(|r| r.device.is_empty()) {
        for id in &rec.dials {
            if id.is_empty() || excluded.contains(id) || !id.bytes().all(|b| b.is_ascii_alphanumeric()) { continue; }
            let raw = match std::fs::read(archive.join(format!("{id}.bin"))) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => { complete = false; continue; }
                Ok(raw) => raw,
            };
            let Ok(bytes) = open_archive(dir, &raw) else {
                complete = false;
                continue;
            };
            let sha = sha256_hex(&bytes);
            let package = rec.packages.iter().find(|p| p.watchface_id == *id);
            let matches = match package {
                Some(p) => sha == p.sha,
                None => rec.packages.is_empty() && rec.dials.len() == 1 && sha256_hex(sha.as_bytes()) == rec.sha,
            };
            if !matches { continue; }
            imported.push(crate::market::MarketInstall {
                channel: "formal".into(), device: device.clone(), product_id: rec.product_id.clone(),
                variant_id: rec.variant_id.clone(), watchface_id: id.clone(), file_id: format!("legacy-{id}"),
                name: package.map(|p| p.file_name.clone()).unwrap_or_default(),
                version: rec.version.clone(), sha, latest_sha: rec.sha.clone(), at: rec.at,
                current: true, ..Default::default()
            });
        }
    }
    crate::market::import_legacy(&market, &marker, imported, complete)?;
    Ok(())
}

/// 逐包比较：返回与 `latest` 一一对应的 `(needs_update, is_new)`。
/// `installed` 为空时调用方应退回整行指纹比较（老记录且留档还原失败）。
fn package_flags(latest: &[Value], installed: &[InstalledPackage]) -> Vec<(bool, bool)> {
    latest
        .iter()
        .map(|p| {
            let key = package_key(
                p["watchface_id"].as_str(),
                p["file_name"].as_str().unwrap_or(""),
            );
            let latest_sha = p["sha256_plain"].as_str().unwrap_or("");
            // 创作者重新上传会改变存储文件名。同一设备行的单包内容相同即已安装。
            if latest.len() == 1 && installed.len() == 1 && !latest_sha.is_empty()
                && installed[0].sha == latest_sha
            {
                return (false, false);
            }
            match installed.iter().find(|x| installed_package_key(x) == key) {
                Some(old) => (old.sha != latest_sha, false),
                None => (true, true),
            }
        })
        .collect()
}

fn installs_path(dir: &Path) -> PathBuf {
    dir.join("installs.json")
}

/// 版本内容指纹：按文件顺序把各包 `sha256_plain` 用 `|` 连起来再 sha256。
/// ⚠️ 必须与服务端 `subject_products` 的 `latest_sha` 用同一套算法（顺序、分隔符都要一致），
/// 否则界面会一直显示「可更新」。
fn manifest_sha(files: &[Value]) -> String {
    let joined = files
        .iter()
        .map(|f| f["sha256_plain"].as_str().unwrap_or(""))
        .collect::<Vec<_>>()
        .join("|");
    hex::encode(Sha256::digest(joined.as_bytes()))
}

static CTX: OnceLock<Mutex<Option<Ctx>>> = OnceLock::new();

/// 取本机上下文（首次调用时按数据目录初始化）。
///
/// ⚠️ 入参是**付费模块的数据目录**（`paid_dir(app_data_dir)`，不是 app_data_dir 本身）。
/// 这是进程级 `OnceLock`：**第一个调用者决定用哪个目录**，传错就会读到/新建另一个
/// `device.key`，于是留档与登录态全都解不开（2026-10-08 真机踩过：诊断打点模块先跑、
/// 少传了一层 `paid/`）。现在启动时会先用正确目录初始化一次，之后调用者传什么都不再影响结果。
pub fn ctx(dir: &Path) -> &'static Mutex<Option<Ctx>> {
    CTX.get_or_init(|| Mutex::new(Some(Ctx::load_or_create(dir.to_path_buf()))))
}

fn dir_of(state: &AppState) -> PathBuf {
    state
        .app_data_dir
        .clone()
        .unwrap_or_else(std::env::temp_dir)
        .join("paid")
}

pub(crate) fn with_ctx<T>(state: &AppState, f: impl FnOnce(&mut Ctx) -> Result<T>) -> Result<T> {
    let m = ctx(&dir_of(state));
    let mut g = m.lock();
    let c = g.as_mut().ok_or_else(|| anyhow!("付费模块未初始化"))?;
    f(c)
}

/// 设备身份（集市下载也用）：私钥、设备指纹、公钥（base64）。
pub(crate) fn device_identity(
    state: &AppState,
) -> Result<(StaticSecret, String, String)> {
    with_ctx(state, |c| Ok((c.secret.clone(), c.fp.clone(), c.pub_b64.clone())))
}

/// 当前授权服务地址（App 自更新也用它 —— 与付费链路同一个 base，联调时改一处即可）。
pub fn service_base(state: &AppState) -> Result<String, String> {
    with_ctx(state, |c| Ok(c.base.clone())).map_err(|e| e.to_string())
}

/// 视频表盘任务用：拿当前登录态（没绑定时返回 None，调用方给「先绑定爱发电」的提示）。
pub(crate) fn license_token(state: &AppState) -> Result<Option<String>> {
    with_ctx(state, |c| Ok(c.token().map(|t| t.to_string())))
}

// ---------------------------------------------------------------- 服务端交互

/// 服务端错误体是 `{ error, message }`：`message` 是给买家的中文说明，`error` 是稳定的机器码
/// （前端 `humanize` 靠它选文案/分类）。只取 message 会让 `device_limit`、`license_revoked`
/// 这类已知失败退化成「操作失败，请重试」——2026-10-17 真机上踩过。
pub(crate) fn api_error_text(v: &Value, fallback: &str) -> String {
    if v["error"] == "client_upgrade_required" {
        crate::integrity::request_upgrade();
    }
    let msg = v["message"].as_str().unwrap_or(fallback);
    match v["error"].as_str() {
        Some(code) if !code.is_empty() => format!("{msg}（{code}）"),
        _ => msg.to_string(),
    }
}

/// GET /v1/bind/mode —— 绑定页显示什么（oauth / dev / none）+ 店铺链接
pub async fn bind_mode(base: &str) -> Result<Value> {
    let r = http()?
        .get(format!("{}/v1/bind/mode", base.trim_end_matches('/')))
        .send()
        .await?;
    Ok(r.json().await?)
}

/// POST /v1/bind/dev —— 联调绑定（服务端需开启 WF_DEV_BIND=1）
pub async fn bind_dev(base: &str, mi_user_id: &str, pub_b64: &str, device_name: &str) -> Result<Session> {
    let r = http()?
        .post(format!("{}/v1/bind/dev", base.trim_end_matches('/')))
        .json(&json!({
            "mi_user_id": mi_user_id,
            "device_fp": "",
            "device_pubkey": pub_b64,
            "device_name": device_name,
        }))
        .send()
        .await?;
    let status = r.status();
    let v: Value = r.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        bail!("绑定失败：{}", api_error_text(&v, "服务端未开放联调绑定"));
    }
    Ok(Session {
        license_token: v["license_token"].as_str().unwrap_or_default().to_string(),
        expires_at: v["expires_at"].as_i64().unwrap_or(0),
        mi_user_id: v["subject"]["mi_user_id"].as_str().unwrap_or_default().to_string(),
        display: v["subject"]["display"].as_str().unwrap_or_default().to_string(),
        ..Default::default()
    })
}

/// 进程内轻量 HTTP ETag 协商缓存（按完整 URL + 令牌指纹隔离，避免切号串台）。
fn etag_cache() -> &'static Mutex<std::collections::HashMap<(String, String), (String, Value)>> {
    static CACHE: OnceLock<Mutex<std::collections::HashMap<(String, String), (String, Value)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

fn clear_authed_etag_cache() {
    etag_cache().lock().retain(|(_, token_key), _| token_key.is_empty());
}

pub(crate) async fn get_json_url(
    url: &str,
    token: Option<&str>,
    fallback_err: &str,
) -> Result<Value> {
    let token_key = token.map(|t| sha256_hex(t.as_bytes())[..16].to_string()).unwrap_or_default();
    let cache_key = (url.to_string(), token_key);
    let cached = etag_cache().lock().get(&cache_key).cloned();

    let mut req = json_http()?.get(url);
    if reqwest::Url::parse(url).is_ok_and(|url| {
        matches!(
            url.path(),
            "/v1/me" | "/v1/market/list" | "/v1/market/page" | "/v1/market/trial/manifest" | "/v1/manifest" | "/v1/resources/changelogs"
        )
    }) {
        req = req.header("X-Panfang-App-Version", PLUGIN_RESOURCE_CLIENT_VERSION);
    }
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    if let Some((ref etag, _)) = cached {
        req = req.header(reqwest::header::IF_NONE_MATCH, etag.as_str());
    }
    let r = req.send().await?;
    let status = r.status();
    if status == reqwest::StatusCode::NOT_MODIFIED {
        if let Some((_, val)) = cached {
            return Ok(val);
        }
    }
    if status.as_u16() == 401 {
        etag_cache().lock().remove(&cache_key);
        bail!("登录已过期，请重新绑定");
    }
    let new_etag = r
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let v: Value = r.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        bail!("{}", api_error_text(&v, fallback_err));
    }
    if let Some(etag) = new_etag {
        let mut cache = etag_cache().lock();
        if cache.len() >= 48 && !cache.contains_key(&cache_key) {
            cache.clear();
        }
        cache.insert(cache_key, (etag, v.clone()));
    }
    Ok(v)
}

async fn get_json(base: &str, path: &str, token: Option<&str>) -> Result<Value> {
    let url = format!("{}{}", base.trim_end_matches('/'), path);
    get_json_url(&url, token, "请求失败").await
}

pub(crate) fn wearable_id(info: &Value, vivo: bool) -> Option<String> {
    let raw = info["serialNumber"].as_str().or_else(|| info["serial_number"].as_str())?;
    let sn = raw.trim().to_ascii_uppercase();
    if !(6..=96).contains(&sn.len()) || !sn.bytes().all(|b| b.is_ascii_graphic())
        || sn.bytes().all(|b| b == sn.as_bytes()[0])
        || matches!(sn.as_str(), "UNKNOWN" | "DEFAULT" | "UNDEFINED" | "1234567890") {
        return None;
    }
    let brand = if vivo { "vivo" } else { "xiaomi" };
    Some(sha256_hex(format!("wristry/{brand}/sn/v1:{sn}").as_bytes()))
}

#[tauri::command]
pub async fn paid_wearables(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    let (base, token) = with_ctx(&state, |c| Ok((c.base.clone(), c.token().map(str::to_owned))))
        .map_err(|e| e.to_string())?;
    let token = token.ok_or_else(|| "请先登录或激活订单".to_string())?;
    get_json(&base, "/v1/wearables", Some(&token)).await.map_err(|e| e.to_string())
}

/// 每次插件接管付费作品前在线核对。只用当前连接实际返回的设备身份和固件。
#[derive(Clone)]
pub(crate) struct DeliverySession {
    pub(crate) session: uuid::Uuid,
    pub(crate) request: Value,
}

impl DeliverySession {
    fn current(&self, ctx: &Ctx) -> bool {
        self.session == ctx.delivery_session && ctx.token().is_some()
    }

    pub(crate) fn verify(&self) -> Result<(), String> {
        if CTX
            .get()
            .is_some_and(|ctx| ctx.lock().as_ref().is_some_and(|c| self.current(c)))
        {
            Ok(())
        } else {
            Err("账号已变化，请重新同步已购资源".into())
        }
    }

    pub(crate) async fn recheck(&self) -> Result<(), String> {
        let changed = "作品授权或安装配置已变化，请重新确认";
        let (base, token) = {
            let guard = CTX.get().ok_or(changed)?.lock();
            let c = guard.as_ref().filter(|c| self.current(c)).ok_or(changed)?;
            (c.base.clone(), c.token().ok_or(changed)?.to_owned())
        };
        const ROUTE: &str = "/v1/plugin-install/authorize";
        let response = http()
            .map_err(|_| changed)?
            .post(format!("{}{ROUTE}", base.trim_end_matches('/')))
            .header("X-Panfang-App-Version", PLUGIN_RESOURCE_CLIENT_VERSION)
            .timeout(DOWNLOAD_IDLE_LIMIT)
            .bearer_auth(token)
            .json(&self.request)
            .send()
            .await
            .map_err(|_| "无法联网复核已购权益")?;
        let reply = read_download_authorization(response, ROUTE)
            .await
            .map_err(|_| changed)?;
        if reply["ok"] != true
            || reply["product_id"] != self.request["product_id"]
            || reply["delivery_config_digest"] != self.request["verify_config"]
        {
            return Err(changed.into());
        }
        self.verify()
    }
}

#[tauri::command]
pub async fn paid_plugin_authorize(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    addr: String,
    product_id: String,
    plugin_id: String,
    device_code: String,
    device_model: Option<String>,
    device_firmware: Option<String>,
    prepare_only: bool,
    delivery_permit: Option<String>,
) -> Result<Value, String> {
    if window.label() != "main"
        || product_id.trim().is_empty()
        || plugin_id.trim().is_empty()
        || device_code.trim().is_empty()
    {
        return Err("请从作品详情重新确认安装".into());
    }
    let observed = crate::integrity::resource_check()?;
    let (base, token, fp, session) = with_ctx(&state, |c| {
        Ok((
            c.base.clone(),
            c.token().map(str::to_owned),
            c.fp.clone(),
            c.delivery_session,
        ))
    })
    .map_err(|e| e.to_string())?;
    let token = token.ok_or("请先登录并同步已购资源")?;
    let supervisor = crate::conn::get().ok_or("请先连接设备")?;
    let generation = supervisor.install_generation(&addr).ok_or("请先连接设备")?;
    let link = supervisor.install_link_started_at().ok_or("请先连接设备")?;
    let verify =
        || {
            if !supervisor.install_link_ready(&addr, generation)
                || supervisor.install_link_started_at() != Some(link)
            {
                return Err("设备连接已变化，请重新确认安装".to_owned());
            }
            if !with_ctx(&state, |c| {
                Ok(c.delivery_session == session
                    && c.base == base
                    && c.token() == Some(token.as_str()))
            })
            .map_err(|_| "无法确认登录状态")?
            {
                return Err("账号已变化，请重新同步已购资源".to_owned());
            }
            Ok(())
        };
    if crate::vivo::is_vivo(&addr).await {
        return Err("当前插件安装仅支持小米设备".into());
    }
    let info = crate::bridge::device_get_data(addr.clone(), "info".into()).await?;
    let model = info["model"].as_str().unwrap_or_default();
    let product = info["productDevice"]
        .as_str()
        .or_else(|| info["product_device"].as_str())
        .unwrap_or_default();
    let firmware = info["firmwareVersion"]
        .as_str()
        .or_else(|| info["firmware_version"].as_str())
        .unwrap_or_default();
    if (model.is_empty() && product.is_empty())
        || firmware.is_empty()
        || device_firmware
            .as_deref()
            .is_some_and(|f| !f.is_empty() && f != firmware)
        || device_model.as_deref().is_some_and(|m| {
            !m.is_empty()
                && m != model
                && m != product
                && crate::bridge::xiaomi_hardware_device_code(m, "") != Some(&device_code)
        })
    {
        return Err("暂时无法确认设备型号和固件，请重连后再试".into());
    }
    let target = crate::bridge::FirmwareTarget {
        device_code: device_code.clone(),
        model: model.into(),
        product_device: product.into(),
        firmware_version: firmware.into(),
    };
    if crate::bridge::xiaomi_hardware_device_code(model, product) != Some(&device_code) {
        return Err("当前设备与作品适配范围不一致，请核对机型".into());
    }
    let digest = wearable_id(&info, false).ok_or("无法确认穿戴设备身份，请重新连接")?;
    verify()?;
    const ROUTE: &str = "/v1/plugin-install/authorize";
    let mut request = json!({
        "product_id":product_id, "plugin_id":plugin_id, "prepare_only":prepare_only,
        "device_code":device_code, "device_model":target.download_device_model(),
        "device_firmware":firmware, "wearable_digest":digest, "device_fp":fp,
        "debugger_observed":observed, "delivery_permit":delivery_permit,
    });
    let response = http()
        .map_err(|e| e.to_string())?
        .post(format!("{}{ROUTE}", base.trim_end_matches('/')))
        .header("X-Panfang-App-Version", PLUGIN_RESOURCE_CLIENT_VERSION)
        .timeout(DOWNLOAD_IDLE_LIMIT)
        .bearer_auth(&token)
        .json(&request)
        .send()
        .await
        .map_err(|_| "无法联网核对已购权益，请稍后重试")?;
    let mut permit = read_download_authorization(response, ROUTE)
        .await
        .map_err(|e| e.to_string())?;
    verify()?;
    if permit["ok"] != true
        || permit["product_id"] != product_id
        || permit["plugin_id"] != plugin_id
    {
        return Err("作品或插件授权信息已变化，请刷新后重试".into());
    }
    if !prepare_only {
        let identity = crate::plugin::PaidPlugin::capture(&permit).await?;
        let device = supervisor.plugin_link(&addr)?;
        verify()?;
        request["prepare_only"] = json!(true);
        request.as_object_mut().unwrap().remove("delivery_permit");
        request["verify_config"] = permit["delivery_config_digest"].clone();
        let binding = DeliverySession { session, request };
        // 签发与退出使用同一把锁，避免旧请求在清空授权后写回。
        let id = with_ctx(&state, |ctx| {
            if !binding.current(ctx) {
                bail!("账号已变化，请重新同步已购资源");
            }
            crate::plugin::issue_module_delivery(
                &permit,
                device,
                device_code,
                firmware,
                identity,
                binding,
            )
            .map_err(anyhow::Error::msg)
        })
        .map_err(|e| e.to_string())?;
        if let Some(ext) = permit["ext"].as_object_mut() {
            ext.remove("installData");
            if let Some(nested) = ext.get_mut("pluginInstall").and_then(Value::as_object_mut) {
                nested.remove("data");
                nested.remove("installData");
            }
        }
        permit["paid_delivery_id"] = json!(id);
        permit["module_delivery_id"] = json!(id);
    }
    Ok(permit)
}

/// GET /v1/me —— 我买到的资源（只含有包体的设备行）
pub async fn me(base: &str, token: &str) -> Result<Value> {
    get_json(base, "/v1/me", Some(token)).await
}

/// GET /v1/manifest —— 某设备行的版本清单
pub async fn manifest(base: &str, token: &str, product_id: &str, variant_id: &str) -> Result<Value> {
    manifest_for_device(base, token, product_id, variant_id, None).await
}

pub(crate) async fn paid_module_manifest(
    state: &AppState, product: &str, variant: &str, device: &str,
) -> Result<Value, String> {
    let base = service_base(state)?;
    let token = license_token(state).map_err(|e| e.to_string())?.ok_or("请先登录并同步已购资源")?;
    let reply = manifest_for_device(&base, &token, product, variant, Some(device))
        .await.map_err(|e| e.to_string())?;
    if service_base(state)? != base || license_token(state).map_err(|e| e.to_string())?.as_ref() != Some(&token) {
        return Err("账号已变化，请重新同步已购资源".into());
    }
    Ok(reply)
}

async fn manifest_for_device(base: &str, token: &str, product_id: &str, variant_id: &str, device: Option<&str>) -> Result<Value> {
    get_json(
        base,
        &format!(
            "/v1/manifest?product_id={}&variant_id={}&device_code={}",
            urlencode(product_id),
            urlencode(variant_id),
            urlencode(device.unwrap_or_default())
        ),
        Some(token),
    )
    .await
}

// 只从当次下载授权读取，不接受前端入队参数或历史安装记录作为凭据。
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RuntimeMinRequirement {
    #[serde(alias = "canopus_framework_revision")]
    pub canopus_framework_revision: Option<u32>,
    #[serde(alias = "corona_version")]
    pub corona_version: Option<u32>,
}

impl RuntimeMinRequirement {
    pub(crate) fn from_authorization(reply: &Value) -> Result<Self> {
        let mut minimum = Self::default();
        for source in [reply, &reply["file"]] {
            if let Some(value) = source.get("min_runtime").or_else(|| source.get("minRuntime")).filter(|v| !v.is_null()) {
                let req: Self = serde_json::from_value(value.clone())
                    .map_err(|_| anyhow!("无法核实运行环境要求，请刷新作品后重试"))?;
                minimum.canopus_framework_revision = minimum.canopus_framework_revision.max(req.canopus_framework_revision);
                minimum.corona_version = minimum.corona_version.max(req.corona_version);
            }
        }
        Ok(minimum)
    }
}

pub(crate) async fn download_canopus(
    state: &AppState,
    resource: &str,
    variant: &str,
    target: &crate::bridge::FirmwareTarget,
    wearable: &Value,
    expected_kind: &str,
) -> Result<(Vec<u8>, crate::market::MarketInstall, RuntimeMinRequirement), String> {
    let (base, token) = with_ctx(state, |context| {
        Ok((context.base.clone(), context.token().map(str::to_owned)))
    }).map_err(|e| e.to_string())?;
    let token = token.ok_or("请先登录并同步已购资源")?;
    let manifest = manifest(&base, &token, resource, variant).await.map_err(|e| e.to_string())?;
    if manifest["resource_kind"].as_str() != Some(expected_kind)
        || manifest["product_id"] != resource || manifest["variant_id"] != variant
    {
        return Err("作品或安装包类型已变化，请刷新后重试".into());
    }
    let versions = manifest["versions"].as_array().ok_or("当前作品没有可下载版本")?;
    let version = versions.iter().find(|v| v["is_latest"] == json!(true))
        .or_else(|| versions.first()).ok_or("当前作品没有可下载版本")?;
    let files = version["files"].as_array().filter(|files| files.len() == 1)
        .ok_or("此版本须对应一个安装包")?;
    let file = &files[0];
    let cap = if expected_kind == "resource_pack" { crate::resource_pack::MAX_ARCHIVE } else { 128 * 1024 * 1024 };
    if !file["size"].as_u64().is_some_and(|size| size > 0 && size <= cap as u64) {
        return Err("安装包大小无效".into());
    }
    let file_id = file["file_id"].as_str().ok_or("安装包缺少文件编号")?;
    let digest = validate_wearable_info(Ok(wearable.clone()), false)?;
    let (secret, fp, public) = device_identity(state).map_err(|e| e.to_string())?;
    let (bytes, minimum) = fetch_decrypt_checked(
        &base, &token, &secret, &fp, &public, "盘坊 App", file_id, Some(target),
        Some(&target.device_code), Some(&digest), None, |_, _| {},
    ).await.map_err(|e| e.to_string())?;
    if bytes.len() > cap {
        return Err("安装包大小无效".into());
    }
    let rec = crate::market::MarketInstall {
        product_id: resource.into(), variant_id: variant.into(), channel: "formal".into(),
        file_id: file_id.into(), name: file["file_name"].as_str().unwrap_or_default().into(),
        sha: sha256_hex(&bytes), version: version["version"].as_str().unwrap_or_default().into(),
        latest_sha: manifest_sha(files), ..Default::default()
    };
    Ok((bytes, rec, minimum))
}

fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// 设备密钥解包 + 内存解密（返回明文 + 与服务端一致的哈希校验）
pub fn unwrap_and_decrypt(
    secret: &StaticSecret,
    key_wrap: &Value,
    file_nonce_b64: &str,
    cipher: &[u8],
) -> Result<Vec<u8>> {
    unwrap_and_decrypt_owned(secret, key_wrap, file_nonce_b64, cipher.to_vec())
}

pub(crate) fn unwrap_and_decrypt_owned(
    secret: &StaticSecret,
    key_wrap: &Value,
    file_nonce_b64: &str,
    cipher: Vec<u8>,
) -> Result<Vec<u8>> {
    let epk: [u8; 32] = b64d(key_wrap["epk"].as_str().unwrap_or_default())?
        .try_into()
        .map_err(|_| anyhow!("设备公钥长度异常"))?;
    let salt = b64d(key_wrap["salt"].as_str().unwrap_or_default())?;
    let wrap_nonce = b64d(key_wrap["wrap_nonce"].as_str().unwrap_or_default())?;
    let wrapped = b64d(key_wrap["cipher"].as_str().unwrap_or_default())?;
    if wrap_nonce.len() != 12 {
        bail!("密钥包裹格式异常");
    }

    let shared = secret.diffie_hellman(&PublicKey::from(epk));
    let hk = Hkdf::<Sha256>::new(Some(&salt), shared.as_bytes());
    let mut kek = zeroize::Zeroizing::new([0u8; 32]);
    hk.expand(WRAP_INFO, &mut *kek).map_err(|_| anyhow!("派生失败"))?;

    let cipher_kek = Aes256Gcm::new_from_slice(&*kek).map_err(|e| anyhow!("AES: {e}"))?;
    let cek = zeroize::Zeroizing::new(cipher_kek
        .decrypt(Nonce::from_slice(&wrap_nonce), Payload { msg: &wrapped, aad: &[] })
        .map_err(|_| anyhow!("解不开密钥（设备不匹配？）"))?);
    if cek.len() != 32 {
        bail!("密钥长度异常");
    }

    let nonce = b64d(file_nonce_b64)?;
    if nonce.len() != 12 {
        bail!("文件随机数异常");
    }
    let cipher_file = Aes256Gcm::new_from_slice(&cek).map_err(|e| anyhow!("AES: {e}"))?;
    let mut cipher = zeroize::Zeroizing::new(cipher);
    cipher_file
        .decrypt_in_place(Nonce::from_slice(&nonce), b"wf-file-v1", &mut *cipher)
        .map_err(|_| anyhow!("文件解密失败"))?;
    Ok(std::mem::take(&mut *cipher))
}

/// 下载一个文件并解密（内存），校验后返回明文。
pub async fn fetch_decrypt(
    base: &str,
    token: &str,
    secret: &StaticSecret,
    device_fp: &str,
    device_pub_b64: &str,
    device_name: &str,
    file_id: &str,
    firmware_target: Option<&crate::bridge::FirmwareTarget>,
    device_code: Option<&str>,
    wearable_digest: Option<&str>,
    on_progress: impl FnMut(u64, u64),
) -> Result<Vec<u8>> {
    fetch_decrypt_checked(
        base, token, secret, device_fp, device_pub_b64, device_name, file_id, firmware_target,
        device_code, wearable_digest, None, on_progress,
    ).await.map(|(bytes, _)| bytes)
}

async fn fetch_decrypt_checked(
    base: &str,
    token: &str,
    secret: &StaticSecret,
    device_fp: &str,
    device_pub_b64: &str,
    device_name: &str,
    file_id: &str,
    firmware_target: Option<&crate::bridge::FirmwareTarget>,
    device_code: Option<&str>,
    wearable_digest: Option<&str>,
    expected_sha: Option<&str>,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<(Vec<u8>, RuntimeMinRequirement)> {
    let observed = crate::integrity::resource_check().map_err(anyhow::Error::msg)?;
    // Mint a fresh grant for each package. Never cache it in a manifest or a trace.
    let mut body = json!({
        "file_id": file_id,
        "wearable_digest": wearable_digest,
        "device_fp": device_fp,
        "device_pubkey": device_pub_b64,
        "device_name": device_name,
    });
    if let Some(code) = device_code {
        body["device_code"] = code.into();
    }
    if let Some(target) = firmware_target {
        body["device_code"] = target.device_code.as_str().into();
        body["device_firmware"] = target.firmware_version.as_str().into();
        body["device_model"] = target.download_device_model().into();
    }
    let trace = crate::diag::trace::current_id().unwrap_or_default();
    body["debugger_observed"] = json!(observed);
    const PERMIT: &str = "/v1/install-permit";
    let response = http()?
        .post(format!("{}{PERMIT}", base.trim_end_matches('/')))
        .header("X-Panfang-App-Version", PLUGIN_RESOURCE_CLIENT_VERSION)
        .header("X-Install-Trace", &trace)
        .timeout(DOWNLOAD_IDLE_LIMIT)
        .bearer_auth(token)
        .json(&body)
        .send().await
        .map_err(|e| anyhow!("申请安装许可失败，请稍后重试: {}", e.without_url()))?;
    let grant = read_download_authorization(response, PERMIT).await?;
    let permit = grant["permit"].as_str().filter(|s| s.len() == 43)
        .ok_or_else(|| anyhow!("未取得安装许可，请稍后重试"))?;
    body["permit"] = json!(permit);
    const ROUTE: &str = "/v1/download";
    crate::diag::trace::stage("download_authorize", json!({"route": ROUTE}));
    let r = http()?
        .post(format!("{}/v1/download", base.trim_end_matches('/')))
        .header("X-Panfang-App-Version", PLUGIN_RESOURCE_CLIENT_VERSION)
        .header("X-Install-Trace", &trace)
        .timeout(DOWNLOAD_IDLE_LIMIT)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|error| {
            crate::diag::trace::stage("download_authorize_failed", json!({
                "route": ROUTE, "reason": if error.is_timeout() { "timeout" } else if error.is_connect() { "connect" } else { "request" },
            }));
            anyhow!("download_authorize_request_failed: 获取下载凭证失败: {}", error.without_url())
        })?;
    let d = read_download_authorization(r, ROUTE).await?;
    let minimum = RuntimeMinRequirement::from_authorization(&d)?;
    let url = authorized_download_url(&d, ROUTE)?;
    let sha_plain = d["file"]["sha256_plain"].as_str().unwrap_or_default().to_string();
    // A package can change between reading the manifest and requesting this file.
    // Check before downloading, then use the existing content verification below.
    if expected_sha.is_some_and(|sha| sha != sha_plain) {
        bail!(batch::CHANGED);
    }
    let total = d["file"]["size"].as_u64().unwrap_or(0);

    // 2) 下载密文（流式，报进度）
    on_progress(0, total);
    let cipher = download_cipher(&http()?, url, total, Some(128 * 1024 * 1024), &mut on_progress).await?;
    on_progress(cipher.len() as u64, total.max(cipher.len() as u64));

    // 3) 设备私钥解包 + 内存解密 + 校验
    crate::diag::trace::stage("verify_package", json!({"cipher_bytes": cipher.len()}));
    let plain = unwrap_and_decrypt(secret, &d["key_wrap"], d["file_nonce"].as_str().unwrap_or_default(), &cipher)?;
    if !sha_plain.is_empty() && sha256_hex(&plain) != sha_plain {
        bail!("文件校验失败（内容与服务端不一致）");
    }
    Ok((plain, minimum))
}

pub(crate) async fn read_download_authorization(
    response: reqwest::Response,
    route: &str,
) -> Result<Value> {
    let status = response.status();
    if status.as_u16() == 426 {
        crate::integrity::request_upgrade();
        bail!("client_upgrade_required");
    }
    let body = response.bytes().await.map_err(|error| {
        crate::diag::trace::stage("download_authorize_body_failed", json!({
            "route": route, "http_status": status.as_u16(), "timeout": error.is_timeout(),
        }));
        if error.is_timeout() {
            return anyhow!("download_authorize_body_timeout: 读取下载凭证响应超时");
        }
        anyhow!("download_authorize_body_failed: 读取下载凭证响应失败")
    })?;
    let data: Value = serde_json::from_slice(&body).map_err(|_| {
        crate::diag::trace::stage("download_authorize_json_failed", json!({
            "route": route, "http_status": status.as_u16(),
        }));
        anyhow!("download_authorize_json_failed: 下载凭证响应格式异常（HTTP {}）", status.as_u16())
    })?;
    let code = data["error"].as_str().filter(|code| {
        !code.is_empty() && code.len() <= 80
            && code.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    });
    crate::diag::trace::stage("download_authorize_response", json!({
        "route": route, "http_status": status.as_u16(), "error_code": code,
    }));
    if !status.is_success() {
        crate::diag::update_context("install", json!({
            "phase": "authorization", "http_status": status.as_u16(), "error_code": code,
        }));
        if status.as_u16() == 403 && code.is_none() {
            bail!("download_forbidden: HTTP 403");
        }
        let message = api_error_text(&data, "获取下载凭证失败");
        bail!("{}", crate::diag::trace::safe_text(&message, 450));
    }
    Ok(data)
}

pub(crate) fn authorized_download_url<'a>(data: &'a Value, route: &str) -> Result<&'a str> {
    data["url"].as_str().filter(|url| !url.trim().is_empty()).ok_or_else(|| {
        crate::diag::trace::stage("download_authorize_missing_url", json!({"route": route}));
        anyhow!("download_authorize_missing_url: 响应缺少下载地址")
    })
}

// 单次无数据等待短于安装界面的 35 秒看门狗。
pub(crate) const PLUGIN_RESOURCE_CLIENT_VERSION: &str = env!("CARGO_PKG_VERSION");
pub(crate) const DOWNLOAD_IDLE_LIMIT: std::time::Duration = std::time::Duration::from_secs(15);

pub(crate) async fn download_cipher(
    client: &reqwest::Client,
    url: &str,
    total: u64,
    max_bytes: Option<u64>,
    on_progress: &mut impl FnMut(u64, u64),
) -> Result<Vec<u8>> {
    use tokio::time::{error::Elapsed, timeout};

    let mut attempt = 1;
    loop {
        crate::diag::trace::stage("download_request", json!({
            "attempt": attempt, "expected_plain_bytes": (total > 0).then_some(total),
        }));
        let mut retry_status = false;
        let result = async {
            // 在原授权地址上追加参数，不能复用重定向后的 OSS 签名地址。
            let mut request = client.get(url);
            if attempt > 1 {
                request = request.query(&[("mirror_origin", "1")]);
            }
            let mut response = timeout(DOWNLOAD_IDLE_LIMIT, request.send()).await??;
            let content_length = response.content_length();
            crate::diag::trace::stage("download_response", json!({
                "http_status": response.status().as_u16(), "content_length": content_length,
            }));
            if !response.status().is_success() {
                retry_status = matches!(response.status().as_u16(), 408 | 429 | 500..=599)
                    || response.url().as_str() != url;
                bail!("下载失败（HTTP {}）", response.status().as_u16());
            }
            let mut cipher = Vec::new();
            while let Some(chunk) = timeout(DOWNLOAD_IDLE_LIMIT, response.chunk()).await?? {
                if max_bytes.is_some_and(|max| (cipher.len() + chunk.len()) as u64 > max) {
                    bail!("文件过大，已停止下载");
                }
                cipher.extend_from_slice(&chunk);
                crate::diag::trace::progress("download_progress", json!({
                    "received_bytes": cipher.len(), "content_length": content_length,
                }));
                on_progress(cipher.len() as u64, total);
            }
            Ok(cipher)
        }
        .await;
        let Err(error) = result else { return result };
        let request_error = error.downcast_ref::<reqwest::Error>();
        let idle_timeout = error.is::<Elapsed>();
        let retryable = retry_status || idle_timeout || request_error.is_some_and(|e| {
            e.is_connect() || e.is_timeout() || e.is_body() || e.is_decode()
                || (e.is_request() && !e.is_builder() && !e.is_redirect())
        });
        if attempt == 1 && retryable {
            // 同一条签名直链可以重读。丢弃半包，避免再次请求授权或记录下载。
            attempt += 1;
            crate::diag::trace::stage("download_retry", json!({
                "idle_timeout": idle_timeout,
                "error": request_error.map(|error| crate::diag::trace::safe_text(
                    error.to_string().split(" for url").next().unwrap_or_default(), 200
                )),
            }));
            on_progress(0, total);
            continue;
        }
        if idle_timeout {
            bail!("读取资源下载响应超时（尝试 {attempt} 次）");
        }
        match error.downcast::<reqwest::Error>() {
            Ok(error) => bail!("读取资源下载响应失败（尝试 {attempt} 次）: {}", error.without_url()),
            Err(error) => return Err(error),
        }
    }
}

#[cfg(test)]
mod download_tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    #[tokio::test]
    async fn gzip_negotiation_is_scoped_to_json() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/list", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for compressed in [true, false] {
                let (mut stream, _) = listener.accept().unwrap();
                let headers = BufReader::new(&stream).lines()
                    .map(|line| line.unwrap().to_ascii_lowercase())
                    .take_while(|line| !line.is_empty()).collect::<Vec<_>>();
                assert!(headers.iter().any(|line| line == "x-panfang-capabilities: runtime-min-v1,paid-supplement-v1"));
                assert_eq!(headers.iter().any(|line| line.starts_with("accept-encoding:")
                    && line.contains("gzip")), compressed);
                // gzip-compressed empty JSON object.
                let body: &[u8] = if compressed {
                    &[31,139,8,0,0,0,0,0,0,3,171,174,5,0,67,191,166,163,2,0,0,0]
                } else { b"{}" };
                let encoding = if compressed { "Content-Encoding: gzip\r\n" } else { "" };
                write!(stream, "HTTP/1.1 200 OK\r\n{encoding}Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()).unwrap();
                stream.write_all(body).unwrap();
            }
        });
        for client in [json_http().unwrap(), http().unwrap()] {
            let response = client.get(&url).send().await.unwrap();
            assert_eq!(response.bytes().await.unwrap().as_ref(), b"{}");
        }
        server.join().unwrap();
    }

    #[test]
    fn runtime_minimum_comes_from_flat_or_nested_download_authorization() {
        let parse = |reply| RuntimeMinRequirement::from_authorization(&reply);
        for reply in [json!({}), json!({"min_runtime":null}), json!({"file":{"min_runtime":{}}})] {
            assert_eq!(parse(reply).unwrap(), RuntimeMinRequirement::default());
        }
        let expected = RuntimeMinRequirement { canopus_framework_revision: Some(3), corona_version: Some(7) };
        for reply in [
            json!({"min_runtime":{"canopusFrameworkRevision":3, "coronaVersion":7}}),
            json!({"file":{"min_runtime":{"canopus_framework_revision":3, "corona_version":7}}}),
            json!({"min_runtime":{"canopusFrameworkRevision":3}, "file":{"min_runtime":{"canopusFrameworkRevision":2, "coronaVersion":7}}}),
        ] {
            assert_eq!(parse(reply).unwrap(), expected);
        }
        for value in [json!(-1), json!(4294967296_u64), json!("3"), json!(1.5)] {
            assert!(parse(json!({"min_runtime":{"coronaVersion":value}})).is_err());
        }
    }

    #[tokio::test]
    async fn authorization_distinguishes_rejection_body_json_and_missing_url() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/download?sig=private-query", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (status, body, missing_bytes) in [
                ("429 Too Many Requests", r#"{"error":"download_burst_limited","message":"请稍后再试"}"#, 0),
                ("403 Forbidden", r#"{"error":"wearable_limit"}"#, 0),
                ("403 Forbidden", "{}", 0),
                ("426 Upgrade Required", "not json", 0),
                ("200 OK", "{}", 4),
                ("200 OK", "{", 0),
                ("200 OK", "{}", 0),
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                let length = body.len() + missing_bytes;
                for line in BufReader::new(&socket).lines() {
                    if line.unwrap().is_empty() {
                        break;
                    }
                }
                write!(socket, "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}").unwrap();
            }
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        for code in [
            "download_burst_limited", "wearable_limit", "download_forbidden", "client_upgrade_required",
            "download_authorize_body_failed",
            "download_authorize_json_failed", "download_authorize_missing_url",
        ] {
            let response = client.get(&url).send().await.unwrap();
            let error = read_download_authorization(response, "/v1/download").await
                .and_then(|data| authorized_download_url(&data, "/v1/download").map(str::to_owned))
                .unwrap_err().to_string();
            assert!(error.contains(code), "{error}");
            assert!(!error.contains("private-query"));
        }
        server.join().unwrap();
    }

    #[tokio::test]
    async fn authorization_timeout_after_headers_keeps_timeout_guidance() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1/market/download", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            for line in BufReader::new(&socket).lines() {
                if line.unwrap().is_empty() {
                    break;
                }
            }
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n").unwrap();
            socket // 保持连接打开，只返回响应头。
        });
        let client = reqwest::Client::builder().no_proxy()
            .read_timeout(std::time::Duration::from_millis(500)).build().unwrap();
        let response = client.get(url).send().await.unwrap();
        let _socket = server.join().unwrap();
        let error = read_download_authorization(response, "/v1/market/download").await.unwrap_err();
        assert!(error.to_string().starts_with("download_authorize_body_timeout:"));
    }

    #[tokio::test]
    async fn truncated_download_restarts_from_zero() {
        check_origin_retry("200 OK").await;
    }

    #[tokio::test]
    async fn unavailable_mirror_retries_at_origin() {
        check_origin_retry("503 Service Unavailable").await;
    }

    async fn check_origin_retry(first_status: &'static str) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/dl/test?sig=test", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for body in ["old", "complete"] {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = BufReader::new(&socket);
                let mut line = String::new();
                request.read_line(&mut line).unwrap();
                let (suffix, status) = if body == "old" {
                    ("", first_status)
                } else {
                    ("&mirror_origin=1", "200 OK")
                };
                assert!(line.starts_with(&format!("GET /dl/test?sig=test{suffix} ")));
                while !line.is_empty() && line != "\r\n" {
                    line.clear();
                    request.read_line(&mut line).unwrap();
                }
                write!(socket, "HTTP/1.1 {status}\r\nContent-Length: 8\r\nConnection: close\r\n\r\n{body}").unwrap();
            }
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let mut progress = Vec::new();
        let cipher = download_cipher(&client, &url, 8, None, &mut |sent, _| progress.push(sent))
            .await
            .unwrap();
        server.join().unwrap();
        assert_eq!(cipher, b"complete");
        assert_eq!(progress.iter().filter(|&&sent| sent == 0).count(), 1);
    }
}

// ------------------------------------------------------- Tauri 命令（供界面调用）

pub(crate) fn emit_progress(app: &tauri::AppHandle, phase: &str, detail: &str, sent: Option<u64>, total: Option<u64>) {
    let percent = match (sent, total) {
        // 密文比明文多 16 字节校验码，先算出的比例可能略超 100% → 封顶
        (Some(s), Some(t)) if t > 0 => Some((((s as f64 / t as f64) * 100.0).min(100.0)).round() as u64),
        _ => None,
    };
    crate::conn::emit_if_available(
        app,
        "wf-paid-progress",
        json!({ "phase": phase, "detail": detail, "sent": sent, "total": total, "percent": percent }),
    );
}

/// 设备型号（代号，如 o66）→ 屏幕尺寸；列表页用它判断「这份表盘能不能装」
// ---------------------------------------------------------------- 本地留档加解密

fn archive_key(secret: &StaticSecret) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(None, secret.as_bytes());
    let mut k = [0u8; 32];
    hk.expand(ARCHIVE_INFO, &mut k).expect("hkdf");
    k
}

/// 留档落盘前加密：WFENC1\0 || nonce(12) || AES-256-GCM(明文)`。
/// 密钥由**设备密钥**派生，所以留档只在装它的这台手机上能解开。
pub fn seal_archive(paid_dir: &Path, plain: &[u8]) -> Result<Vec<u8>> {
    seal_archive_owned(paid_dir, plain.to_vec())
}

pub(crate) fn seal_archive_owned(paid_dir: &Path, mut plain: Vec<u8>) -> Result<Vec<u8>> {
    let key = archive_device_key(paid_dir)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| anyhow!("AES: {e}"))?;
    let mut nonce = [0u8; 12];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut nonce);
    let prefix = ARCHIVE_MAGIC.len() + nonce.len();
    plain.reserve(prefix + 16);
    cipher.encrypt_in_place(Nonce::from_slice(&nonce), ARCHIVE_MAGIC, &mut plain)
        .map_err(|_| anyhow!("留档加密失败"))?;
    let cipher_len = plain.len();
    plain.resize(cipher_len + prefix, 0);
    plain.copy_within(..cipher_len, prefix);
    plain[..ARCHIVE_MAGIC.len()].copy_from_slice(ARCHIVE_MAGIC);
    plain[ARCHIVE_MAGIC.len()..prefix].copy_from_slice(&nonce);
    Ok(plain)
}

fn archive_device_key(paid_dir: &Path) -> Result<[u8; 32]> {
    let g = ctx(paid_dir).lock();
    let c = g.as_ref().ok_or_else(|| anyhow!("付费模块未初始化"))?;
    Ok(archive_key(&c.secret))
}

/// 这段字节是不是「已加密的留档」（带 WFENC1 头）。用来顺手把老的明文留档升级成密文。
pub fn is_sealed(blob: &[u8]) -> bool {
    blob.starts_with(ARCHIVE_MAGIC)
}

/// 读留档：带密文头 → 解密；没头（老版本明文留档）→ 原样返回。
pub fn open_archive(paid_dir: &Path, blob: &[u8]) -> Result<Vec<u8>> {
    open_archive_owned(paid_dir, blob.to_vec())
}

pub(crate) fn open_archive_owned(paid_dir: &Path, mut blob: Vec<u8>) -> Result<Vec<u8>> {
    if !is_sealed(&blob) {
        return Ok(blob);
    }
    let prefix = ARCHIVE_MAGIC.len() + 12;
    if blob.len() < prefix + 16 {
        bail!("留档数据损坏");
    }
    let key = archive_device_key(paid_dir)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| anyhow!("AES: {e}"))?;
    let nonce: [u8; 12] = blob[ARCHIVE_MAGIC.len()..prefix].try_into()?;
    blob.copy_within(prefix.., 0);
    blob.truncate(blob.len() - prefix);
    cipher.decrypt_in_place(Nonce::from_slice(&nonce), ARCHIVE_MAGIC, &mut blob)
        .map_err(|_| anyhow!("留档无法解密（设备密钥已变化？）"))?;
    Ok(blob)
}

#[tauri::command]
pub async fn paid_device_screen(
    model: Option<String>,
    addr: Option<String>,
    device: Option<String>,
) -> Result<Value, String> {
    use crate::watchface_edit::{is_non_vivo_device, vivo_model_screen};
    let model = model.as_deref().unwrap_or_default();
    let device = device.as_deref().unwrap_or_default();
    let mut scr = screen_from_device_identity(model, device);
    if scr.is_none() && ![model, device].into_iter().any(is_non_vivo_device) {
        if let Some(a) = addr.as_deref() {
            if crate::vivo::is_vivo(a).await {
                match crate::vivo::device_info(a).await {
                    Ok(info) => {
                        let m = info.get("model").and_then(Value::as_str).unwrap_or("");
                        scr = vivo_model_screen(m);
                        log::info!("[paid] vivo 读设备信息成功，匹配到屏幕规格={}", scr.is_some());
                    }
                    Err(_) => log::warn!("[paid] 读 vivo 设备信息失败"),
                }
            }
        }
    }
    Ok(json!({ "screen": scr.map(|(w, h)| vec![w, h]) }))
}

#[cfg(test)]
mod screen_tests {
    use super::*;

    #[tokio::test]
    async fn paid_screen_respects_device_identity() {
        for (model, device) in [
            ("miwear.watch.q65acn", "vivo WATCH 6"),
            ("miwear.watch.unknown", "vivo WATCH 6"),
            ("p65cn", "REDMI Watch 6 活力版   "),
            ("", "REDMI Watch 5 Lite"),
            ("", "REDMI Watch 5 Active"),
            ("", "HUAWEI WATCH 5"),
            ("", "Galaxy Watch 6"),
        ] {
            let answer = paid_device_screen(Some(model.into()), None, Some(device.into()))
                .await
                .unwrap();
            assert_eq!(answer["screen"], Value::Null, "{model} / {device}");
        }
        for (model, device, screen) in [
            ("miwear.watch.q63", "Xiaomi Watch S5", [464, 464]),
            ("Xiaomi Watch S5", "小米 Watch S5 41mm", [464, 464]),
            ("Xiaomi Watch S5", "M2607W1", [464, 464]),
            ("M2530W1", "Xiaomi Watch S5 41mm", [480, 480]),
            ("miwear.watch.o61", "Xiaomi Watch 5", [480, 480]),
            ("", "Redmi Watch 5", [432, 514]),
            ("", "Redmi Watch 5 eSIM", [432, 514]),
            ("", "Redmi Watch 6", [432, 514]),
            ("miwear.watch.n65bcn", "REDMI Watch 5 Lite", [410, 502]),
            ("vivo WATCH 5", "", [466, 466]),
            ("", "iQOO WATCH GT 2", [432, 514]),
        ] {
            let answer = paid_device_screen(Some(model.into()), None, Some(device.into()))
                .await
                .unwrap();
            assert_eq!(answer["screen"], json!(screen), "{model} / {device}");
        }
    }
}

fn screen_from_device_identity(model: &str, device: &str) -> Option<(u32, u32)> {
    use crate::watchface_edit::{
        device_screen, is_non_vivo_device, is_redmi_watch_6_active, vivo_device_screen,
    };
    if [model, device].into_iter().any(is_redmi_watch_6_active) {
        return None;
    }
    // 旧连接记录可能只保存了系列名，不能让它盖过硬件型号或明确的小表款名称。
    if crate::bridge::xiaomi_hardware_device_code(model, "").is_none() {
        let small_s5 = crate::bridge::xiaomi_watch_name_code(model) == Some("xmws5")
            && crate::bridge::xiaomi_watch_name_code(device) == Some("xmws541");
        if small_s5 || crate::bridge::xiaomi_hardware_device_code(device, "").is_some() {
            if let Some(screen) = device_screen(device) {
                return Some(screen);
            }
        }
    }
    device_screen(model).or_else(|| {
        if [model, device].into_iter().any(is_non_vivo_device) {
            device_screen(device)
        } else {
            vivo_device_screen(model)
                .or_else(|| vivo_device_screen(device))
                .or_else(|| device_screen(device))
        }
    })
}

#[tauri::command]
pub async fn paid_status(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    // 小米账号 ID 取自**登录态**（与爱发电绑定无关）：账号页要显示它，买家用截图报障时
    // 卖家才能在订单表里按 miUserId 对上人。登录态里没有才退回登录会话里存的那份。
    let mi_uid_live = current_mi_uid(&state);
    with_ctx(&state, |c| {
        let mi_uid = if mi_uid_live.is_empty() {
            c.session
                .as_ref()
                .map(|s| s.mi_user_id.clone())
                .filter(|s| !s.starts_with("device:"))
        } else {
            Some(mi_uid_live.clone())
        };
        let has_token = c.token().is_some();
        let auth_kind = c
            .session
            .as_ref()
            .map(|s| {
                if s.auth_kind == "order_claim" {
                    "order_claim"
                } else {
                    "afdian"
                }
            })
            .unwrap_or("");
        let afdian_bound = has_token && auth_kind != "order_claim";
        Ok(json!({
            "base": c.base,
            "device_fp": c.fp,
            "bound": has_token,
            "afdian_bound": afdian_bound,
            "auth_kind": auth_kind,
            "mi_user_id": mi_uid,
            "display": c.session.as_ref().map(|s| s.display.clone()),
            "afdian_user_id": c.session.as_ref().map(|s| s.afdian_user_id.clone()),
            "afdian_name": c.session.as_ref().map(|s| s.afdian_name.clone()),
            "expires_at": c.session.as_ref().map(|s| s.expires_at),
        }))
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn paid_bind_mode(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    let base = with_ctx(&state, |c| Ok(c.base.clone())).map_err(|e| e.to_string())?;
    bind_mode(&base).await.map_err(|e| e.to_string())
}

/// 切换授权服务地址（**开发期命令**：联调时把 App 指向本机服务器用，正式包关闭）
#[tauri::command]
pub async fn paid_set_base(state: tauri::State<'_, AppState>, base: String) -> Result<(), String> {
    crate::dev_only("切换服务地址")?;
    with_ctx(&state, |c| {
        if c.base != base { c.revoke_deliveries(); }
        c.base = base.clone();
        let _ = std::fs::write(c.dir.join("base.txt"), &base);
        Ok(())
    })
    .map_err(|e| e.to_string())
}

/// 同步分配本轮编号，网络请求的返回次序不能决定哪一次绑定生效。
#[tauri::command]
pub fn paid_binding_begin(state: tauri::State<'_, AppState>) -> Result<u64, String> {
    with_ctx(&state, |c| Ok(c.reset_binding())).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn paid_binding_cancel(state: tauri::State<'_, AppState>, attempt: u64) -> Result<(), String> {
    with_ctx(&state, |c| {
        c.cancel_binding(attempt);
        Ok(())
    }).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn paid_binding_confirm(state: tauri::State<'_, AppState>, attempt: u64) -> Result<Value, String> {
    with_ctx(&state, |c| c.confirm_binding(attempt)).map_err(|e| e.to_string())
}

/// 绑定（仅开发联调模式可用；正式包禁用）
#[tauri::command]
pub async fn paid_bind(
    state: tauri::State<'_, AppState>,
    attempt: u64,
    mi_user_id: String,
    device_name: Option<String>,
) -> Result<Value, String> {
    crate::dev_only("联调绑定")?;
    // 没显式给 UID 就用当前登录的小米账号；vivo 用户没有小米账号时用本机稳定主体键
    let mi_user_id = if mi_user_id.trim().is_empty() {
        current_subject_id(&state)?
    } else {
        mi_user_id.trim().to_string()
    };
    let (base, pub_b64) = with_ctx(&state, |c| {
        c.check_binding(attempt)?;
        Ok((c.base.clone(), c.pub_b64.clone()))
    })
        .map_err(|e| e.to_string())?;
    let s = bind_dev(
        &base,
        &mi_user_id,
        &pub_b64,
        device_name.as_deref().unwrap_or("盘坊 App"),
    )
    .await
    .map_err(|e| e.to_string())?;
    with_ctx(&state, |c| c.stage_binding(attempt, s))
        .map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true }))
}

/// 当前登录的小米账号 UID（绑定的主体就是它）
fn current_mi_uid(state: &tauri::State<'_, AppState>) -> String {
    state
        .mi_token
        .lock()
        .as_ref()
        .map(|t| t.user_id.clone())
        .unwrap_or_default()
}

/// 付费主体键：有小米登录就用小米 UID；vivo 用户没有小米账号时用本机稳定指纹。
///
/// 服务端只把它当字符串主键。`device:` 前缀让后台与账号页能区分「这不是小米 ID」，
/// 不会冒充小米账号；同一台手机重装后指纹稳定（Android ID 派生），权益还能找回。
fn current_subject_id(state: &tauri::State<'_, AppState>) -> Result<String, String> {
    // 已有会话主体优先：买过一次之后不因为「后来登录小米账号」而换主体，
    // 否则旧授权还挂在原主体上，新主体看不到已购（vivo 先买、后加小米手环就会踩到）。
    let existing = with_ctx(state, |c| {
        Ok(c.session
            .as_ref()
            .map(|s| s.mi_user_id.trim().to_string())
            .filter(|v| !v.is_empty()))
    })
    .unwrap_or(None);
    if let Some(v) = existing {
        return Ok(v);
    }
    let mi = current_mi_uid(state);
    if !mi.is_empty() {
        return Ok(mi);
    }
    with_ctx(state, |c| {
        let tail: String = c.fp.chars().take(16).collect();
        Ok(format!("device:{tail}"))
    })
    .map_err(|e| e.to_string())
}

/// POST /v1/afdian/oauth/start —— 发起爱发电授权：拿到让用户去点的授权页地址 + 会话号。
/// 若当前已有匿名订单认领令牌（existing_token），一并作为 Bearer 透传，供服务端在 OAuth 回调中事务合并资源。
pub async fn bind_oauth_start(
    base: &str,
    mi_user_id: &str,
    fp: &str,
    pub_b64: &str,
    device_name: &str,
    existing_token: Option<&str>,
) -> Result<Value> {
    let mut req = http()?
        .post(format!("{}/v1/afdian/oauth/start", base.trim_end_matches('/')))
        .json(&json!({
            "mi_user_id": mi_user_id,
            "device_fp": fp,
            "device_pubkey": pub_b64,
            "device_name": device_name,
        }));
    if let Some(tok) = existing_token {
        req = req.bearer_auth(tok);
    }
    let r = req.send().await?;
    let status = r.status();
    let v: Value = r.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        bail!("{}", api_error_text(&v, "暂时无法发起爱发电授权"));
    }
    Ok(v)
}

/// GET /v1/afdian/oauth/poll?state=… —— 用户在浏览器里授权完没有
pub async fn bind_oauth_poll(base: &str, state: &str) -> Result<Value> {
    let v = get_json(
        base,
        &format!("/v1/afdian/oauth/poll?state={}", urlencode(state)),
        None,
    )
    .await?;
    Ok(v)
}

fn oauth_session(v: &Value) -> Result<Session> {
    let s = Session {
        license_token: v["license_token"].as_str().unwrap_or_default().to_string(),
        expires_at: v["expires_at"].as_i64().unwrap_or(0),
        mi_user_id: v["mi_user_id"].as_str().unwrap_or_default().to_string(),
        display: v["display"].as_str().unwrap_or_default().to_string(),
        afdian_user_id: v["afdian_user_id"].as_str().unwrap_or_default().to_string(),
        afdian_name: v["afdian_name"].as_str().unwrap_or_default().to_string(),
        auth_kind: "afdian".to_string(),
    };
    if s.license_token.is_empty() {
        bail!("授权结果不完整，请重试");
    }
    Ok(s)
}

/// 会话号仅保存在原生端，前端用系统浏览器打开授权地址。
#[tauri::command]
pub async fn paid_bind_oauth_start(
    state: tauri::State<'_, AppState>,
    attempt: u64,
    device_name: Option<String>,
) -> Result<Value, String> {
    let mi_uid = current_subject_id(&state)?;
    let (base, fp, pub_b64, existing_token) = with_ctx(&state, |c| {
        c.check_binding(attempt)?;
        Ok((
            c.base.clone(),
            c.fp.clone(),
            c.pub_b64.clone(),
            c.token().map(|t| t.to_string()),
        ))
    })
    .map_err(|e| e.to_string())?;
    let v = bind_oauth_start(
        &base,
        &mi_uid,
        &fp,
        &pub_b64,
        device_name.as_deref().unwrap_or("盘坊 App"),
        existing_token.as_deref(),
    )
    .await
    .map_err(|e| e.to_string())?;
    with_ctx(&state, |c| {
        c.check_binding(attempt)?;
        let key = v["state"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| anyhow!("未收到授权会话"))?;
        c.oauth_state = Some(key.to_owned());
        Ok(json!({ "url": v["url"] }))
    }).map_err(|e| e.to_string())
}

/// 一次性回执只暂存在本机内存，界面仍在等待同一轮绑定时才确认写入。
#[tauri::command]
pub async fn paid_bind_oauth_poll(
    state: tauri::State<'_, AppState>,
    attempt: u64,
) -> Result<Value, String> {
    let (base, state_key) = with_ctx(&state, |c| {
        c.check_binding(attempt)?;
        let key = c.oauth_state.clone().ok_or_else(|| anyhow!("当前没有待确认的授权"))?;
        Ok((c.base.clone(), key))
    }).map_err(|e| e.to_string())?;
    let v = bind_oauth_poll(&base, &state_key)
        .await
        .map_err(|e| e.to_string())?;
    if v["status"] == json!("ok") {
        with_ctx(&state, |c| c.stage_binding(attempt, oauth_session(&v)?))
            .map_err(|e| e.to_string())?;
        return Ok(json!({ "status": "ok" }));
    }
    Ok(json!({
        "status": v["status"].as_str().unwrap_or("pending"),
        "message": v["message"].as_str().unwrap_or(""),
    }))
}

fn is_valid_uuid_v4(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b[14] == b'4'
        && matches!(b[19], b'8' | b'9' | b'a' | b'b' | b'A' | b'B')
        && b.iter().enumerate().all(|(i, &c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

/// 读取或生成独立的匿名认领标识（标准 UUID v4，不复用设备指纹），
/// 并在联网前原子落盘；写入失败时直接返回错误，避免提交后凭据丢失导致下次冲突。
fn load_or_create_claim_install_id(dir: &Path) -> Result<String> {
    use rand::RngCore;
    let path = dir.join("order_claim_install_id");
    if let Ok(text) = std::fs::read_to_string(&path) {
        let trimmed = text.trim();
        if is_valid_uuid_v4(trimmed) {
            return Ok(trimmed.to_ascii_lowercase());
        }
    }
    // 兼容上个版本写在 app_data_dir 根目录下的文件，迁移到 paid/ 目录
    if let Some(parent) = dir.parent() {
        let legacy = parent.join("order_claim_install_id");
        if let Ok(text) = std::fs::read_to_string(&legacy) {
            let trimmed = text.trim();
            if is_valid_uuid_v4(trimmed) {
                let normalized = trimmed.to_ascii_lowercase();
                atomic_write(&path, normalized.as_bytes())?;
                return Ok(normalized);
            }
        }
    }
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let id = format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    );
    atomic_write(&path, id.as_bytes())?;
    Ok(id)
}

/// POST /v1/orders/claim —— 爱发电订单号激活兜底：
/// 已绑爱发电时合并认领到当前账号；未绑爱发电时按独立 UUID v4 建立临时主体并严格落盘 token。
#[tauri::command]
pub async fn paid_claim_order(
    state: tauri::State<'_, AppState>,
    out_trade_no: String,
) -> Result<Value, String> {
    let trimmed = out_trade_no.trim();
    if trimmed.is_empty() {
        return Err("请输入爱发电订单号".to_string());
    }
    let (base, existing_token, install_id, revision) = with_ctx(&state, |c| {
        let id = load_or_create_claim_install_id(&c.dir)?;
        Ok((c.base.clone(), c.token().map(|t| t.to_string()), id, c.reset_binding()))
    })
    .map_err(|e| format!("初始化本机认领标识失败: {e}"))?;

    let mut req = http()
        .map_err(|e| e.to_string())?
        .post(format!("{}/v1/orders/claim", base.trim_end_matches('/')))
        .json(&json!({
            "out_trade_no": trimmed,
            "install_id": install_id,
        }));
    if let Some(tok) = existing_token.as_deref() {
        req = req.bearer_auth(tok);
    }

    let r = req.send().await.map_err(|e| format!("网络请求失败: {e}"))?;
    let status = r.status();
    if status.as_u16() == 426 {
        crate::integrity::request_upgrade();
        return Err("client_upgrade_required".into());
    }
    let v: Value = r.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        return Err(api_error_text(&v, "订单激活失败，请核对订单号后重试"));
    }

    // 未绑定爱发电直接用订单号激活时，服务端会签发新的匿名客户端 token，必须确认落盘成功
    if existing_token.is_none() {
        if let Some(new_token) = v["token"].as_str().filter(|s| !s.trim().is_empty()) {
            let s = Session {
                license_token: new_token.to_string(),
                expires_at: v["expires_at"].as_i64().unwrap_or(0),
                mi_user_id: String::new(),
                display: v["display"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("订单激活")
                    .to_string(),
                afdian_user_id: String::new(),
                afdian_name: String::new(),
                auth_kind: "order_claim".to_string(),
            };
            with_ctx(&state, |c| {
                c.check_binding(revision)?;
                if c.token().is_some() {
                    return Ok(());
                }
                c.save_session(s)
            })
            .map_err(|e| format!("订单已认领但保存本地会话失败，请重试: {e}"))?;
        }
    }

    Ok(v)
}

/// POST /v1/unbind —— 通知服务端把当前登录态作废（尽力而为：失败不报错，本地退出照常进行）。
async fn unbind_remote(base: &str, token: &str) -> Result<()> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()?
        .post(format!("{}/v1/unbind", base.trim_end_matches('/')))
        .bearer_auth(token)
        .send()
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn paid_unbind(state: tauri::State<'_, AppState>) -> Result<(), String> {
    // 本机清理成功才报告退出。网络回执不再清除正在使用的新会话。
    let (base, token) = with_ctx(&state, |c| {
        let token = c.token().map(str::to_owned);
        c.clear_session()?;
        Ok((c.base.clone(), token))
    }).map_err(|e| e.to_string())?;
    clear_authed_etag_cache();
    if let Some(app_dir) = state.app_data_dir.as_deref() {
        crate::depth::clear_template_cache(app_dir);
    }
    if let Some(t) = token {
        let _ = unbind_remote(&base, &t).await;
    }
    Ok(())
}

/// 从 `/v1/me` 的 `afdian` 段补齐本机登录态里的爱发电身份（老服务端没有这一段就跳过）。
/// 只在值有变化时重写 session.enc，免得每次拉列表都落一次盘。
fn sync_identity_from_me(state: &tauri::State<'_, AppState>, token: &str, v: &Value) {
    let afdian = &v["afdian"];
    let uid = afdian["user_id"].as_str().unwrap_or("").trim().to_string();
    let name = afdian["name"].as_str().unwrap_or("").trim().to_string();
    let server_auth_kind = v["auth_kind"].as_str().unwrap_or("").trim().to_string();
    let server_afdian_bound = v["afdian_bound"].as_bool();
    if uid.is_empty() && name.is_empty() && server_auth_kind.is_empty() && server_afdian_bound.is_none() {
        return;
    }
    let _ = with_ctx(state, |c| {
        if c.token() != Some(token) {
            return Ok(());
        }
        let Some(mut s) = c.session.clone() else {
            return Ok(());
        };
        let mut changed = false;
        if !uid.is_empty() && s.afdian_user_id != uid {
            s.afdian_user_id = uid.clone();
            changed = true;
        }
        if !name.is_empty() && s.afdian_name != name {
            s.afdian_name = name.clone();
            changed = true;
        }
        let target_kind = if !server_auth_kind.is_empty() {
            Some(server_auth_kind.as_str())
        } else if server_afdian_bound == Some(true) || !uid.is_empty() {
            Some("afdian")
        } else if server_afdian_bound == Some(false) {
            Some("order_claim")
        } else {
            None
        };
        if let Some(kind) = target_kind {
            if s.auth_kind != kind {
                s.auth_kind = kind.to_string();
                changed = true;
            }
        }
        if changed {
            c.save_session(s)?;
        }
        Ok(())
    });
}

// 从逐包记录还原既有已购视图。旧快照仍可读取，但没有设备归属时不作为当前安装证明。
fn device_installs(state: &AppState, addr: &str) -> Vec<InstallRecord> {
    migrate_legacy_installs(state, addr);
    let device = crate::market::device_key(addr);
    let mut result: Vec<InstallRecord> = Vec::new();
    for r in crate::market::current_installs(state, addr).into_iter().filter(|r| r.channel == "formal") {
        let index = result.iter().position(|p| p.variant_id == r.variant_id && p.product_id == r.product_id)
            .unwrap_or_else(|| {
                result.push(InstallRecord {
                    device: device.clone(), product_id: r.product_id, variant_id: r.variant_id,
                    version: String::new(), sha: String::new(), dials: Vec::new(), packages: Vec::new(), at: 0,
                });
                result.len()-1
            });
        let rec = &mut result[index];
        rec.at = r.at;
        rec.version = r.version;
        rec.sha = r.latest_sha;
        if !r.watchface_id.is_empty() { rec.dials.push(r.watchface_id.clone()); }
        rec.packages.push(InstalledPackage { watchface_id: r.watchface_id, file_name: r.name, sha: r.sha });
    }
    result
}

/// 我买到的资源列表（App 列表页的数据源）。
/// 顺手把**本机安装记录**贴到每个设备行上：界面据此显示「可更新 / 已装 vX」。
#[tauri::command]
pub async fn paid_list(
    state: tauri::State<'_, AppState>,
    addr: Option<String>,
    device_code: Option<String>,
    device_firmware: Option<String>,
    vendor: Option<String>,
    w: Option<u32>,
    h: Option<u32>,
    model: Option<String>,
) -> Result<Value, String> {
    let (base, token) = with_ctx(&state, |c| {
        Ok((
            c.base.clone(),
            c.token().map(|t| t.to_string()),
        ))
    })
    .map_err(|e| e.to_string())?;
    let token = token.ok_or_else(|| "NOT_BOUND".to_string())?;
    let mut path = "/v1/me".to_string();
    for (key, value) in [
        ("device_code", device_code),
        ("device_firmware", device_firmware),
        ("vendor", vendor),
        ("w", w.map(|n| n.to_string())),
        ("h", h.map(|n| n.to_string())),
        ("model", model),
    ] {
        if let Some(value) = value.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            path.push(if path.contains('?') { '&' } else { '?' });
            path.push_str(key);
            path.push('=');
            path.push_str(&urlencode(value));
        }
    }
    let mut v = get_json(&base, &path, Some(&token)).await.map_err(|e| e.to_string())?;
    // 顺手把「我是谁」补进本机登录态：`/v1/me` 现在带 `afdian { user_id, name }`，
    // 这样 0.3.47 之前绑定的老登录态（里面只有尾号 4 位）也能在账号页显示爱发电 ID。
    sync_identity_from_me(&state, &token, &v);
    let records = device_installs(&state, addr.as_deref().unwrap_or_default());
    if let Some(products) = v["products"].as_array_mut() {
        for p in products.iter_mut() {
            let pid = p["product_id"].as_str().unwrap_or("").to_string();
            let Some(vars) = p["variants"].as_array_mut() else { continue };
            for var in vars.iter_mut() {
                let vid = var["variant_id"].as_str().unwrap_or("").to_string();
                let rec = records
                    .iter()
                    .find(|r| r.product_id == pid && r.variant_id == vid)
                    .cloned();
                // 服务端下发的逐包指纹（老服务端没有这个字段）
                let latest_pkgs = var["packages"].as_array().cloned().unwrap_or_default();
                let (installed, installed_version, has_update) = match rec {
                    None => (false, Value::Null, false),
                    Some(r) => {
                        let latest_sha = var["latest_sha"].as_str().unwrap_or("");
                        let latest_ver = var["latest_version"].as_str().unwrap_or("");

                        // 老口径：整行内容指纹（或版本号）比较
                        let fallback_up = || {
                            if !latest_sha.is_empty() && !r.sha.is_empty() {
                                latest_sha != r.sha
                            } else {
                                !latest_ver.is_empty() && latest_ver != r.version
                            }
                        };

                        let up = if !latest_pkgs.is_empty() && !r.packages.is_empty() {
                            // 精确到包：只有 sha 变了的包才需要更新；新包也算需要安装
                            let flags = package_flags(&latest_pkgs, &r.packages);
                            let has = flags.iter().any(|(needs, _)| *needs);
                            let pkgs: Vec<Value> = latest_pkgs
                                .iter()
                                .zip(flags.iter())
                                .map(|(lp, (needs, is_new))| {
                                    json!({
                                        "file_id": lp["file_id"],
                                        "file_name": lp["file_name"],
                                        "watchface_id": lp["watchface_id"],
                                        "version": lp["version"],
                                        "needs_update": needs,
                                        "new": is_new,
                                    })
                                })
                                .collect();
                            var["packages"] = json!(pkgs);
                            var["update_file_ids"] = json!(latest_pkgs
                                .iter()
                                .zip(flags.iter())
                                .filter(|(_, (needs, _))| *needs)
                                .map(|(lp, _)| lp["file_id"].clone())
                                .collect::<Vec<_>>());
                            has
                        } else if !latest_pkgs.is_empty() {
                            // 连一个包都没还原出来：退回整行指纹（老行为），所有包都算要更新
                            let up = fallback_up();
                            let pkgs: Vec<Value> = latest_pkgs
                                .iter()
                                .map(|lp| {
                                    json!({
                                        "file_id": lp["file_id"],
                                        "file_name": lp["file_name"],
                                        "watchface_id": lp["watchface_id"],
                                        "version": lp["version"],
                                        "needs_update": up,
                                        "new": false,
                                    })
                                })
                                .collect();
                            var["packages"] = json!(pkgs);
                            var["update_file_ids"] = json!(latest_pkgs
                                .iter()
                                .map(|lp| lp["file_id"].clone())
                                .collect::<Vec<_>>());
                            up
                        } else {
                            // 服务端还是老版本（没有逐包信息）：维持整行比较
                            fallback_up()
                        };
                        (true, json!(r.version), up)
                    }
                };
                var["installed"] = json!(installed);
                var["installed_version"] = installed_version;
                var["has_update"] = json!(has_update);
            }
        }
    }
    Ok(v)
}

/// 本机安装记录（**纯本地读，不联网**）。
/// 管理页据此把「设备上的表盘」对应的资源 id / 设备行 id 对上，标记哪些表盘有新版本可更新。
#[tauri::command]
pub async fn paid_installs_get(state: tauri::State<'_, AppState>, addr: Option<String>) -> Result<Value, String> {
    let records = device_installs(&state, addr.as_deref().unwrap_or_default());
    serde_json::to_value(records).map_err(|e| e.to_string())
}

/// 某设备行最新版本的**全部包**（App 点安装时用）。
/// 一个版本可能有多个包：同一设备因内存限制拆成两个独立表盘，按 sort_order 依次安装。
#[tauri::command]
pub async fn paid_latest_file(
    state: tauri::State<'_, AppState>,
    addr: String,
    product_id: String,
    variant_id: String,
    device_code: Option<String>,
) -> Result<Value, String> {
    let (base, token) = with_ctx(&state, |c| Ok((c.base.clone(), c.token().map(|t| t.to_string()))))
        .map_err(|e| e.to_string())?;
    let token = token.ok_or_else(|| "NOT_BOUND".to_string())?;
    let m = manifest_for_device(&base, &token, &product_id, &variant_id, device_code.as_deref())
        .await
        .map_err(|e| e.to_string())?;
    let latest = m["versions"]
        .as_array()
        .and_then(|a| a.iter().find(|v| v["is_latest"] == json!(true)))
        .or_else(|| m["versions"].as_array().and_then(|a| a.first()))
        .cloned()
        .ok_or_else(|| "该设备暂无可用包体".to_string())?;
    let files = latest["files"]
        .as_array()
        .cloned()
        .ok_or_else(|| "该版本没有文件".to_string())?;
    if files.is_empty() {
        return Err("该版本没有文件".to_string());
    }
    let batch_id = batch::Preview::new(
        &addr, &token, &product_id, &variant_id, latest["version"].as_str().unwrap_or(""), &files,
    )?.register();
    let total: u64 = files.iter().filter_map(|f| f["size"].as_u64()).sum();
    Ok(json!({
        "batchId": batch_id,
        "version": latest["version"],
        "count": files.len(),
        "totalSize": total,
        "file": files[0],
        "files": files,
    }))
}

#[tauri::command]
pub fn discard_paid_batch(batch_id: u64) {
    batch::discard(batch_id);
}

/// 「装完当前就停」的中断标记：付费安装一次只允许一个（前端有 busy 锁），
/// 用全局标记就够。进入 `paid_install` 时清零，循环里**每个包开始前**检查 ——
/// 点了停止也不会打断正在传输的那个包（用户要求：当前这个装完再停）。
static PAID_STOP_AFTER_CURRENT: AtomicBool = AtomicBool::new(false);

/// 请求「装完当前这个表盘就停」（多包体安装时的中断出口）。
#[tauri::command]
pub async fn paid_install_stop_after_current() -> Result<(), String> {
    PAID_STOP_AFTER_CURRENT.store(true, Ordering::SeqCst);
    Ok(())
}

pub(crate) const CANCELLED_BY_USER: &str = "CANCELLED_BY_USER: 已取消安装";

#[derive(Clone, Copy, PartialEq, Eq)]
enum PaidInstallPhase {
    Preparing,
    Writing,
    Cancelled,
    Finished,
}

#[derive(Clone)]
pub(crate) struct PaidInstallControl(std::sync::Arc<tokio::sync::watch::Sender<PaidInstallPhase>>);

impl PaidInstallControl {
    fn new() -> Self {
        Self(std::sync::Arc::new(tokio::sync::watch::Sender::new(PaidInstallPhase::Preparing)))
    }

    fn cancel(&self) -> bool {
        self.0.send_if_modified(|phase| {
            if *phase == PaidInstallPhase::Preparing {
                *phase = PaidInstallPhase::Cancelled;
                true
            } else {
                false
            }
        });
        self.is_cancelled()
    }

    fn is_cancelled(&self) -> bool {
        *self.0.borrow() == PaidInstallPhase::Cancelled
    }

    pub(crate) fn begin_write(&self) -> Result<(), String> {
        self.0.send_if_modified(|phase| {
            if *phase == PaidInstallPhase::Preparing {
                *phase = PaidInstallPhase::Writing;
                true
            } else {
                false
            }
        });
        match *self.0.borrow() {
            PaidInstallPhase::Writing => Ok(()),
            PaidInstallPhase::Cancelled => Err(CANCELLED_BY_USER.into()),
            _ => Err("PAID_INSTALL_FINISHED: 本次安装已结束".into()),
        }
    }

    fn finish(&self) {
        self.0.send_if_modified(|phase| {
            if *phase == PaidInstallPhase::Cancelled {
                false
            } else {
                *phase = PaidInstallPhase::Finished;
                true
            }
        });
    }

    fn prepare_next_package(&self) {
        self.0.send_if_modified(|phase| {
            if *phase == PaidInstallPhase::Writing {
                *phase = PaidInstallPhase::Preparing;
                true
            } else {
                false
            }
        });
    }

    pub(crate) async fn until_cancelled<T>(&self, work: impl std::future::Future<Output = T>) -> Result<T, String> {
        let mut phase = self.0.subscribe();
        tokio::select! {
            biased;
            _ = phase.wait_for(|phase| *phase == PaidInstallPhase::Cancelled) => Err(CANCELLED_BY_USER.into()),
            result = work => Ok(result),
        }
    }
}

static ACTIVE_PAID_INSTALL: Mutex<Option<PaidInstallControl>> = Mutex::new(None);

struct ActivePaidInstall(PaidInstallControl);

impl ActivePaidInstall {
    fn start() -> Result<Self, String> {
        let mut active = ACTIVE_PAID_INSTALL.lock();
        if active.is_some() {
            return Err("PAID_INSTALL_BUSY: 上一次已购安装仍在处理".into());
        }
        let control = PaidInstallControl::new();
        *active = Some(control.clone());
        PAID_STOP_AFTER_CURRENT.store(false, Ordering::SeqCst);
        Ok(Self(control))
    }
}

impl Drop for ActivePaidInstall {
    fn drop(&mut self) {
        *ACTIVE_PAID_INSTALL.lock() = None;
    }
}

/// Returns true once native code accepts cancellation before a device write.
#[tauri::command]
pub async fn cancel_paid_install() -> bool {
    ACTIVE_PAID_INSTALL.lock().as_ref().is_some_and(PaidInstallControl::cancel)
}

fn validate_wearable_info(info: Result<Value, String>, vivo: bool) -> Result<String, String> {
    wearable_id(&info?, vivo).ok_or_else(|| {
        "设备未提供有效序列号，请重新连接或联系技术支持（wearable_required）".into()
    })
}

async fn read_wearable_for_install(
    addr: &str,
    vivo: bool,
    supervisor: &std::sync::Arc<crate::conn::Supervisor>,
    generation: u64,
) -> Result<(String, Option<std::time::Instant>), String> {
    let previous = supervisor.install_link_started_at();
    let mut reading_link = previous;
    let mut info = crate::bridge::device_get_data(addr.to_owned(), "info".into()).await;
    if let Err(error) = &info {
        let code = crate::bridge::connection_error_code(error);
        let disconnected = code == "DEVICE_INFO_DISCONNECTED";
        let reconnecting = !supervisor.install_link_ready(addr, generation)
            || supervisor.install_link_started_at() != previous;
        if disconnected || (code == "DEVICE_INFO_TIMEOUT" && reconnecting) {
            if disconnected {
                supervisor.request_install_reconnect(addr, generation, previous, error);
            }
            crate::diag::trace::stage("device_info_wait_reconnect", json!({"error_code": code}));
            if supervisor.wait_for_install_reconnect(addr, generation, previous).await {
                crate::diag::trace::stage("read_device_info", json!({"attempt": 2}));
                reading_link = supervisor.install_link_started_at();
                info = crate::bridge::device_get_data(addr.to_owned(), "info".into()).await;
            }
        }
    }
    if supervisor.install_generation(addr) != Some(generation) {
        return Err("install_target_changed: 所选设备连接已变化，请重新选择后再安装".into());
    }
    let digest = validate_wearable_info(info, vivo)?;
    if reading_link != supervisor.install_link_started_at() {
        return Err("install_target_changed: 读取设备时连接已变化，请重试".into());
    }
    Ok((digest, reading_link))
}

#[derive(Clone, Copy)]
pub(crate) struct PaidTarget<'a> {
    digest: &'a str,
    vivo: bool,
    verified_link: Option<std::time::Instant>,
}

impl PaidTarget<'_> {
    pub(crate) async fn verify(&mut self, addr:&str, supervisor:&std::sync::Arc<crate::conn::Supervisor>, generation:u64) -> Result<(), String> {
        if supervisor.install_generation(addr) != Some(generation) {
            return Err("install_target_changed: 所选设备已变化，请重新选择后安装".into());
        }
        if self.verified_link.is_some() && self.verified_link == supervisor.install_link_started_at()
            && supervisor.install_link_ready(addr, generation) {
            return Ok(());
        }
        let (actual, link) = read_wearable_for_install(addr, self.vivo, supervisor, generation).await?;
        self.accept(&actual,link)?;
        Ok(())
    }

    fn accept(&mut self, actual:&str, link:Option<std::time::Instant>) -> Result<(), String> {
        if actual != self.digest || link.is_none() {
            return Err("install_target_changed: 无法确认重连后的设备与原设备一致，安装已停止".into());
        }
        self.verified_link = link;
        Ok(())
    }
}

#[test]
fn paid_reconnect_checks_identity_before_accepting_new_link() {
    let old=Some(std::time::Instant::now());
    let new=old.map(|t|t+std::time::Duration::from_secs(1));
    let mut target=PaidTarget{digest:"first",vivo:false,verified_link:old};
    assert!(target.accept("other",new).is_err());
    assert!(target.accept("first",None).is_err());
    assert_eq!(target.verified_link,old);
    target.accept("first",new).unwrap();
    assert_eq!(target.verified_link,new);
}

#[tokio::test]
async fn cancelled_paid_download_cannot_enter_write_phase() {
    let control = PaidInstallControl::new();
    assert!(control.cancel());
    assert_eq!(control.until_cancelled(std::future::pending::<()>()).await, Err(CANCELLED_BY_USER.into()));
    assert_eq!(control.begin_write(), Err(CANCELLED_BY_USER.into()));
    control.prepare_next_package();
    assert_eq!(control.begin_write(), Err(CANCELLED_BY_USER.into()));

    let control = PaidInstallControl::new();
    control.begin_write().unwrap();
    assert!(!control.cancel());
    control.prepare_next_package();
    let (started, downloading) = tokio::sync::oneshot::channel();
    let (result, ()) = tokio::join!(
        control.until_cancelled(async {
            started.send(()).unwrap();
            std::future::pending::<()>().await;
        }),
        async {
            downloading.await.unwrap();
            assert!(control.cancel());
        },
    );
    assert_eq!(result, Err(CANCELLED_BY_USER.into()));
    assert_eq!(control.begin_write(), Err(CANCELLED_BY_USER.into()));
}

#[test]
fn wearable_validation_preserves_read_failures() {
    for error in ["DEVICE_INFO_DISCONNECTED: 断开", "DEVICE_INFO_TIMEOUT: 超时"] {
        assert_eq!(validate_wearable_info(Err(error.into()), false), Err(error.into()));
    }
    assert!(validate_wearable_info(Ok(json!({"serialNumber": "UNKNOWN"})), false)
        .unwrap_err().contains("wearable_required"));
    assert!(validate_wearable_info(Ok(json!({"serialNumber": "FAKE1234"})), false).is_ok());
}

#[derive(Clone, Debug)]
struct VivoDialInfo {
    id: String,
    version: Option<u64>,
    is_current: bool,
}

/// vivo 表盘列表快照。查询失败返回 None，不阻断安装。
async fn vivo_dial_snapshot(addr: &str) -> Option<Vec<VivoDialInfo>> {
    // 列表查询也走蓝牙；给它 8 秒上限，别让一次卡住的查询把整轮安装拖到看门狗超时。
    let value = tokio::time::timeout(
        std::time::Duration::from_secs(8),
        crate::vivo::dial_list(addr),
    )
    .await
    .ok()?
    .ok()?;
    let items = value.as_array()?;
    Some(
        items
            .iter()
            .filter_map(|item| {
                let id = item.get("id")?.as_str()?.to_string();
                let version = item.get("versionCode").and_then(|v| v.as_u64());
                let is_current = item.get("isCurrent").and_then(|v| v.as_bool()).unwrap_or(false);
                Some(VivoDialInfo {
                    id,
                    version,
                    is_current,
                })
            })
            .collect(),
    )
}

/// 表盘剩余空间原始值的单位兜底：手表通常回字节；个别固件回 KB。
/// 小于 1MB 的值按 KB 估算（避免把 150000 当成 146KB）。
fn vivo_free_bytes_estimate(raw: u64) -> u64 {
    if raw >= 1_048_576 {
        raw
    } else {
        raw.saturating_mul(1024)
    }
}

/// 把 bridge 已经带上的「安装失败：」前缀剥掉，避免界面出现「安装失败：安装失败：…」。
fn strip_install_prefix(msg: &str) -> &str {
    msg.strip_prefix("安装失败：").unwrap_or(msg)
}

/// 查一次表盘分区剩余空间（8 秒上限）。查不到返回 None（老固件不支持/链路忙），
/// 调用方按「未知」处理 —— 不能因为查不到就不让装。
async fn vivo_dial_free_bytes(addr: &str) -> Option<u64> {
    let raw = tokio::time::timeout(
        std::time::Duration::from_secs(8),
        crate::vivo::dial_free_storage(addr),
    )
    .await
    .ok()
    .and_then(|r| r.ok())?;
    // raw 太小说明不是字节单位（或者手表真的只剩几百字节），按未知处理，不做硬判断。
    if raw < 10_000 {
        log::info!("[paid] vivo 表盘空间单位不确定，按未知处理");
        return None;
    }
    Some(vivo_free_bytes_estimate(raw))
}

/// 单包安装需要的空间：手表要先落一份 rpk、再解包出一份表盘，按 2.5 倍算，另留 8MB 余量。
///
/// 为什么不是整批求和：买家经常只勾一个包，而且每装完一个空间都会掉；
/// 按单包算才跟「这一包能不能装上」对得上。
fn vivo_install_need_bytes(package_size: u64) -> u64 {
    package_size
        .saturating_mul(5)
        .saturating_div(2)
        .saturating_add(8 * 1_048_576)
}

/// 把空间快照写进诊断：买家报「装不上」时，先看这一组数就知道是不是空间问题。
fn diag_vivo_space(
    free: Option<u64>,
    need: u64,
    package_size: u64,
    dial_count: Option<usize>,
) {
    crate::diag::set_context(
        "vivo",
        serde_json::json!({
            "free_bytes": free,
            "free_mb": free.map(|v| v / 1_048_576),
            "package_bytes": package_size,
            "package_mb": package_size / 1_048_576,
            "need_mb": need / 1_048_576,
            "space_known": free.is_some(),
            "dial_count": dial_count,
        }),
    );
}

/// 已验证试用包与设备会话后，在传输锁内沿用正式版的空间预检与同号替换。
pub(crate) async fn prepare_vivo_trial(
    app: &tauri::AppHandle, addr: &str, dial: &str, size: u64, generation: u64,
) -> Result<(), String> {
    let need = vivo_install_need_bytes(size);
    if vivo_dial_free_bytes(addr).await.is_some_and(|free| free < need) {
        return Err("手表剩余空间不足，请先清理不用的表盘".into());
    }
    let dials = vivo_dial_snapshot(addr).await.ok_or("无法读取手表表盘列表，请重试")?;
    if crate::conn::get().and_then(|s| s.install_generation(addr)) != Some(generation) {
        return Err("设备已切换，请重新安装".into());
    }
    if dials.iter().any(|d| d.id == dial) {
        vivo_remove_existing_dial(app, addr, &str::to_owned, dial, &dials).await?;
    }
    Ok(())
}

/// 同 ID 旧表盘先删后装（小米那边就是这条规矩）。
/// vivo 不允许删除当前表盘：如果目标正是当前表盘，先切到列表里另一张，再删。
async fn vivo_remove_existing_dial<F>(
    app: &tauri::AppHandle,
    addr: &str,
    phase: &F,
    target_id: &str,
    dials: &[VivoDialInfo],
) -> Result<Vec<VivoDialInfo>, String>
where
    F: Fn(&str) -> String,
{
    let Some(target) = dials.iter().find(|d| d.id == target_id) else {
        return Ok(dials.to_vec());
    };
    log::info!(
        "[paid] vivo 表盘已在手表上，先卸载再重装，当前正在使用={}",
        target.is_current
    );

    let mut dials_now = dials.to_vec();
    if target.is_current {
        let Some(other) = dials
            .iter()
            .find(|d| d.id != target_id && d.id.parse::<i64>().is_ok())
        else {
            return Err(
                "手表上只有这张表盘，无法删除当前表盘；请先在手表上切到别的表盘再回来重试"
                    .to_string(),
            );
        };
        emit_progress(app, "install", &phase("正在切换到另一张表盘…"), None, None);
        crate::vivo::set_current(addr, &other.id)
            .await
            .map_err(|e| format!("切换手表当前表盘失败：{e}"))?;
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        emit_progress(app, "install", &phase("正在刷新表盘列表…"), None, None);
        let Some(fresh) = vivo_dial_snapshot(addr).await else {
            return Err("切换表盘后没能刷新手表表盘列表，请重试".to_string());
        };
        dials_now = fresh;
    }

    emit_progress(app, "install", &phase("正在删除手表上的旧表盘…"), None, None);
    crate::vivo::uninstall(addr, target_id)
        .await
        .map_err(|e| format!("删除手表上的旧表盘失败：{e}"))?;
    // 正式版与试用版共用卸载结果。后续传输失败也不能继续显示旧包已装。
    crate::market::forget_install_by_watchface_id(app, addr, target_id);
    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    emit_progress(app, "install", &phase("正在刷新表盘列表…"), None, None);
    if let Some(fresh) = vivo_dial_snapshot(addr).await {
        dials_now = fresh;
    }
    Ok(dials_now)
}

/// 安装超时后回头查表盘列表：如果这张表盘已经在手表上，
/// 说明手表只是没回包（大包、忙、BLE 掉线），不能骗用户再装一遍。
async fn vivo_recover_installed_dial(
    addr: &str,
    expected: &Option<(String, Option<u64>)>,
) -> Option<(String, Vec<VivoDialInfo>)> {
    let (dial_id, expected_version) = expected.as_ref()?;
    let dials = vivo_dial_snapshot(addr).await?;
    let found = dials.iter().find(|d| d.id == *dial_id)?;
    // 版本对不上说明手表上还是旧表盘（很可能卸载没生效），不能按成功糊弄过去。
    if let (Some(expected), Some(installed)) =
        (expected_version.as_ref(), found.version.as_ref())
    {
        if expected != installed {
            log::warn!("[paid] vivo 安装超时后表盘版本不符，不按成功处理");
            return None;
        }
    }
    Some((dial_id.clone(), dials))
}

/// 下载 → 解密（内存）→ 直装到设备；全程发 `wf-paid-progress`，安装阶段另有 `wf-install-progress`。
/// **一批多个包时按顺序依次安装**；用户点「装完当前就停」时，在包与包之间停下。
/// 返回 `{ lastId, installed, total, doneIds, cancelled }`：前端据此设当前表盘与显示「装了 N/M 个」。
/// 表盘 id 是设备往返解析出来的，个别情况下解析不出来 —— 那种情况**安装本身已经成功**，
/// `lastId` 给 None 让界面照常走成功页（不能反过来报「安装失败」骗用户重装）。
/// 普通表盘只装本轮预览并确认的包。快应用和固件包走各自的单包校验。
/// 记账：整行 `sha` 仍按全量包体算（老逻辑兼容）；逐包快照只更新这次**真正装了的**包，
/// 这次没勾（或中断没装）的包保留上次指纹（下次仍会提示它有更新）。
#[tauri::command]
pub async fn paid_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    product_id: String,
    variant_id: String,
    device_name: Option<String>,
    file_ids: Option<Vec<String>>,
    batch_id: Option<u64>,
    firmware_target: Option<crate::bridge::FirmwareTarget>,
    device_code: Option<String>,
    resource_kind: Option<String>,
    package_name: Option<String>,
) -> Result<Value, String> {
    let active = ActivePaidInstall::start()?;
    let metadata = json!({
        "variant_id": crate::diag::trace::safe_text(&variant_id, 100),
        "quickapp": resource_kind.as_deref() == Some("quickapp"),
    });
    crate::diag::trace::run(
        "install_paid",
        metadata,
        async {
            let result = paid_install_inner(
                app, state, addr, product_id, variant_id, device_name, file_ids, batch_id,
                firmware_target, device_code, resource_kind, package_name, &active.0,
            ).await;
            active.0.finish();
            if let Some(id) = batch_id {
                if result.is_ok() || active.0.is_cancelled() {
                    batch::discard(id);
                }
            }
            // 「装完当前就停」仍要把已完成的清单交给界面，统计上同样属于主动停止。
            let stopped = result.as_ref().is_ok_and(|value| value["cancelled"] == true);
            if active.0.is_cancelled() || stopped {
                crate::diag::trace::stage("install_cancelled", json!({"error_code": "CANCELLED_BY_USER"}));
                crate::diag::update_context("install", json!({"phase": "cancelled", "error_code": "CANCELLED_BY_USER"}));
            }
            if active.0.is_cancelled() {
                return Err(CANCELLED_BY_USER.into());
            }
            result
        },
    )
    .await
}

async fn paid_install_inner(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    product_id: String,
    variant_id: String,
    device_name: Option<String>,
    file_ids: Option<Vec<String>>,
    batch_id: Option<u64>,
    firmware_target: Option<crate::bridge::FirmwareTarget>,
    device_code: Option<String>,
    resource_kind: Option<String>,
    package_name: Option<String>,
    control: &PaidInstallControl,
) -> Result<Value, String> {
    crate::diag::trace::stage("check_target", serde_json::Value::Null);
    let is_app = resource_kind.as_deref() == Some("quickapp");
    if matches!(resource_kind.as_deref(), Some("canopus_module" | "resource_pack")) {
        return Err("此作品需通过 Canopus 安装，请返回详情重试".into());
    }
    crate::diag::set_context("install", json!({
        "source": "paid", "restype": if is_app { "quickapp" } else { "watchface" }, "phase": "authorization",
    }));
    let supervisor = crate::conn::get().ok_or("install_session_not_ready: 请先连接设备")?;
    let generation = supervisor.install_generation(&addr).ok_or("install_session_not_ready: 请先连接设备")?;
    let is_vivo = supervisor.desired_addr(crate::conn::DevBrand::Vivo)
        .is_some_and(|target| target.eq_ignore_ascii_case(&addr));
    if is_app && firmware_target.is_some() {
        return Err("快应用不支持固件安装".to_string());
    }
    if let Some(target) = &firmware_target {
        control.until_cancelled(target.verify(&addr)).await??;
        control.until_cancelled(crate::bridge::check_native_battery_ready(&addr)).await??;
    }
    // 新一轮安装开始：清掉上一轮空间快照。
    crate::diag::clear_context("vivo");
    let (base, token) = with_ctx(&state, |c| Ok((c.base.clone(), c.token().map(|t| t.to_string()))))
        .map_err(|e| e.to_string())?;
    let token = token.ok_or_else(|| "NOT_BOUND".to_string())?;

    emit_progress(&app, "auth", "验证授权…", None, None);
    crate::diag::trace::stage("load_entitlement_manifest", Value::Null);
    let (files, version, expected_package) = {
        let m = control.until_cancelled(manifest_for_device(&base, &token, &product_id, &variant_id, device_code.as_deref()))
            .await?
            .map_err(|e| {
                let message = e.to_string();
                if batch_id.is_some() && (message.ends_with("（not_found）") || message.starts_with("规格不存在")) {
                    batch::CHANGED.to_owned()
                } else {
                    message
                }
            })?;
        if batch_id.is_some() && (m["resource_kind"].as_str().is_some_and(|kind| kind != "watchface")
            || m["product_id"].as_str().is_some_and(|id| id != product_id)
            || m["variant_id"].as_str().is_some_and(|id| id != variant_id))
        {
            return Err(batch::CHANGED.into());
        }
        if m["resource_kind"].as_str().is_some_and(|kind| matches!(kind, "canopus_module" | "resource_pack") || (kind == "quickapp") != is_app) {
            return Err("资源类型已变化，请刷新已购列表后再安装".into());
        }
        let expected_package = m["package_name"].as_str().map(str::to_owned);
        let missing = |reason: &str| if batch_id.is_some() { batch::CHANGED.to_owned() } else { reason.to_owned() };
        let latest = m["versions"]
            .as_array()
            .and_then(|a| a.iter().find(|v| v["is_latest"] == json!(true)))
            .or_else(|| m["versions"].as_array().and_then(|a| a.first()))
            .cloned()
            .ok_or_else(|| missing("该设备暂无可用包体"))?;
        let files = latest["files"]
            .as_array()
            .cloned()
            .ok_or_else(|| missing("该版本没有文件"))?;
        if files.is_empty() {
            return Err(missing("该版本没有文件"));
        }
        if is_app
            && (files.len() != 1
                || !files[0]["file_name"]
                    .as_str()
                    .is_some_and(|name| name.to_ascii_lowercase().ends_with(".rpk")))
        {
            return Err("该版本应对应一个 .rpk 安装包".to_string());
        }
        if firmware_target.is_some()
            && (files.len() != 1
                || !files[0]["file_name"]
                    .as_str()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .ends_with(".bin"))
        {
            return Err("该固件应对应一个 .bin 安装包".to_string());
        }
        let version = latest["version"].as_str().unwrap_or("").to_string();
        (files, version, expected_package)
    };

    // 服务端已按 sort_order（文件名自然序）返回，这里按序装。
    // 勾选安装时只装选中的包，进度里的「第 N/M 个表盘」仍按全量序号报 —— 与选择列表的
    // 表盘1..表盘M 编号一一对应（用户勾的是「表盘2」，进度就报「第 2/M 个」）。
    let total = files.len();
    let install_files = if is_app || firmware_target.is_some() {
        if batch_id.is_some() || file_ids.is_some() {
            return Err(batch::CHANGED.into());
        }
        files.clone()
    } else {
        batch::select(
            batch_id.ok_or(batch::CHANGED)?,
            batch::Preview::new(&addr, &token, &product_id, &variant_id, &version, &files)?,
            &files, file_ids.as_deref().ok_or(batch::CHANGED)?,
        )?
    };

    let is_vivo_dial = is_vivo && !is_app;
    // vivo：先看一眼当前表盘列表（同 ID 先删后装要用）。
    // 剩余空间不在这里按整批算：买家经常一次只勾一个，而且每装完一个空间都会掉，
    // 整批预检算不准 —— 改成进循环后逐包检查（见下面的「逐包空间预检」）。
    if is_vivo_dial {
        // 这些查询也是蓝牙往返，先喂一口进度，别让前端 35 秒停滞看门狗先开枪。
        emit_progress(&app, "auth", "检查手表表盘列表…", None, None);
    }
    let mut vivo_dials = if is_vivo_dial {
        control.until_cancelled(vivo_dial_snapshot(&addr)).await?
    } else {
        None
    };

    let (secret, fp, pub_b64) = with_ctx(&state, |c| {
        Ok((c.secret.clone(), c.fp.clone(), c.pub_b64.clone()))
    })
    .map_err(|e| e.to_string())?;

    // 连续连接只读一次；发生重连后必须再次确认身份。原始序列号不离开本机。
    emit_progress(&app, "auth", "读取设备信息…", None, None);
    crate::diag::trace::stage("read_device_info", json!({"attempt": 1}));
    let (wearable_digest, verified_link) = control.until_cancelled(
        read_wearable_for_install(&addr, is_vivo, &supervisor, generation),
    ).await?.inspect_err(|error| {
        let code = if error.contains("（wearable_required）") {
            "wearable_required"
        } else {
            error.split(':').next().unwrap_or("DEVICE_INFO_READ_FAILED")
        };
        crate::diag::trace::stage("device_info_failed", json!({"error_code": code}));
        crate::diag::update_context("install", json!({"phase": "read_device_info", "error_code": code}));
    })?;
    let mut target = PaidTarget { digest: &wearable_digest, vivo: is_vivo, verified_link };
    let confirmed = match batch_id {
        Some(id) => batch::resume(id, &wearable_digest)?,
        None => Vec::new(),
    };
    let previous = confirmed.len();
    // 这一批装上去的表盘 id（记账用：管理页据此标「可更新」）
    let mut dial_ids: Vec<String> = confirmed.into_iter().flatten().collect();
    let mut last_id = dial_ids.last().cloned();
    // 这次**真正装完**的包（中断时用来记账与回报「装了 N/M 个」）
    let mut completed: Vec<String> = install_files.iter().take(previous)
        .map(|file| file["file_id"].as_str().unwrap_or_default().to_owned()).collect();
    let mut cancelled = false;
    for (idx, file) in install_files.iter().enumerate().skip(previous) {
        // 用户点了「装完当前就停」：上一个包已经完整装完，这里不再开始下一个。
        // 放在取包之前检查，保证不会出现「下到一半掐断」的半成品。
        if idx > previous && PAID_STOP_AFTER_CURRENT.load(Ordering::SeqCst) {
            cancelled = true;
            break;
        }
        if let Some(id) = batch_id {
            crate::conn::emit_if_available(&app, "wf-paid-progress", json!({
                "phase": "batch", "batchId": id, "remaining": install_files.len() - idx,
            }));
        }
        control.prepare_next_package();
        if supervisor.install_generation(&addr) != Some(generation) {
            return Err("install_target_changed: 所选设备连接已变化，请重新选择后再安装".into());
        }
        let file_id = file["file_id"].as_str().unwrap_or_default().to_string();
        let tag = if total > 1 {
            let n = files
                .iter()
                .position(|f| f["file_id"] == file["file_id"])
                .map(|i| i + 1)
                .unwrap_or(idx + 1);
            format!("第 {}/{} 个{}", n, total, if is_app { "应用" } else { "表盘" })
        } else {
            String::new()
        };
        let phase = |base: &str| -> String {
            if tag.is_empty() {
                base.to_string()
            } else {
                format!("{tag} {base}")
            }
        };

        // vivo 逐包空间预检：每装一个都会再吃掉一份 rpk + 一份表盘，整批只查一次算不准。
        // 查不到（老固件/链路忙）就照常装，但要把「未知」写进诊断，别再静默跳过。
        if is_vivo_dial {
            // 进批前那次列表查询可能失败（链路忙）：没有列表就没法做「同 ID 先删后装」，
            // 半成品表盘会留在手表上。装第一个包之前再补一次。
            if vivo_dials.is_none() {
                emit_progress(&app, "auth", &phase("正在读取手表表盘列表…"), None, None);
                vivo_dials = vivo_dial_snapshot(&addr).await;
            }
            let package_size = file["size"].as_u64().unwrap_or(0);
            let need = vivo_install_need_bytes(package_size);
            emit_progress(&app, "auth", &phase("检查手表剩余空间…"), None, None);
            let free = match control.until_cancelled(vivo_dial_free_bytes(&addr)).await {
                Ok(free) => free,
                Err(_) => break,
            };
            diag_vivo_space(
                free,
                need,
                package_size,
                vivo_dials.as_ref().map(|d| d.len()),
            );
            if let Some(free) = free {
                if package_size > 0 && free < need {
                    log::info!("[paid] vivo 表盘空间预检不足");
                    let msg = phase(&format!(
                        "安装失败：手表剩余空间不足（约 {} MB，这个表盘需要约 {} MB）。请先在手表上删掉几个不用的表盘，重启手表后再试",
                        (free / 1_048_576).max(1),
                        (need / 1_048_576).max(1),
                    ));
                    emit_progress(&app, "error", &msg, None, None);
                    return Err(msg);
                }
            }
        }

        crate::diag::trace::stage("select_package", json!({
            "file_id": crate::diag::trace::safe_text(&file_id, 100), "expected_bytes": file["size"],
        }));
        crate::diag::set_context("install", json!({
            "source": "paid", "restype": if is_app { "quickapp" } else { "watchface" },
            "phase": "download", "file_id": &file_id, "bytes": file["size"],
        }));
        emit_progress(
            &app,
            "download",
            &phase("开始下载…"),
            Some(0),
            file["size"].as_u64(),
        );
        let app2 = app.clone();
        let tag2 = tag.clone();
        let plain = {
            let mut last_emit = std::time::Instant::now();
            let r = control.until_cancelled(fetch_decrypt_checked(
                &base,
                &token,
                &secret,
                &fp,
                &pub_b64,
                device_name.as_deref().unwrap_or("盘坊 App"),
                &file_id,
                firmware_target.as_ref(),
                device_code.as_deref(),
                Some(&wearable_digest),
                batch_id.and_then(|_| file["sha256_plain"].as_str()),
                |sent, total_bytes| {
                    if sent == 0 || last_emit.elapsed().as_millis() >= 120 || sent == total_bytes {
                        last_emit = std::time::Instant::now();
                        let p = if tag2.is_empty() {
                            "下载中…".to_string()
                        } else {
                            format!("{tag2} 下载中…")
                        };
                        emit_progress(&app2, "download", &p, Some(sent), Some(total_bytes));
                    }
                },
            ))
            .await;
            match r {
                Ok(Ok((bytes, _))) => bytes,
                Err(_) => break,
                Ok(Err(e)) => {
                    let message = phase(&format!("安装失败：{e}"));
                    emit_progress(&app2, "error", &message, None, None);
                    return Err(message);
                }
            }
        };
        if control.is_cancelled() {
            break;
        }
        // Includes vivo replacement, where removal precedes the transfer lock.
        control.until_cancelled(target.verify(&addr, &supervisor, generation)).await??;
        let app_package = if is_app {
            crate::diag::trace::stage("validate_quickapp_manifest", Value::Null);
            crate::bridge::paid_quick_app_package(
                &plain, is_vivo, expected_package.as_deref(), package_name.as_deref(),
            )?
        } else {
            String::new()
        };
        // vivo：先看这张包的 dial_id/version，用于「同 ID 先删后装」和「超时后核实」。
        let mut vivo_expected: Option<(String, Option<u64>)> = None;
        if is_vivo_dial {
            if let Ok((dial_id, _package, _version_name, version_code)) =
                crate::vivo::inspect_dial(&plain)
            {
                let version = u64::try_from(version_code).ok().filter(|v| *v > 0);
                vivo_expected = Some((dial_id.to_string(), version));
            }
        }

        // 手表上已经有同 ID 的表盘：先删掉再装（与小米一致），不再跳过。
        // 版本不同也删：买家要的是「干净重装」，旧版本留着只会让手表继续拒绝。
        if let Some((dial_id, _)) = &vivo_expected {
            let has_existing = vivo_dials
                .as_ref()
                .map(|d| d.iter().any(|x| x.id == *dial_id))
                .unwrap_or(false);
            if has_existing {
                if supervisor.install_generation(&addr) != Some(generation) {
                    return Err("install_target_changed: 所选设备连接已变化，请重新选择后再安装".into());
                }
                if control.begin_write().is_err() {
                    break;
                }
                let dials = vivo_dials.clone().unwrap_or_default();
                match vivo_remove_existing_dial(&app, &addr, &phase, dial_id, &dials).await {
                    Ok(fresh) => vivo_dials = Some(fresh),
                    Err(e) => {
                        let msg = phase(&format!("安装失败：{e}"));
                        emit_progress(&app, "error", &msg, None, None);
                        return Err(msg);
                    }
                }
            }
        }

        emit_progress(&app, "decrypt", &phase("解密完成，校验通过"), None, None);

        // 交给现有安装通道（它会发 wf-install-progress，并按表盘 id 各自留档 → 两个包可分别编辑）
        emit_progress(&app, "transfer", &phase("正在传输到手环…"), None, None);
        // 付费资源不允许复写 ID（最后一个参数恒为 None）。
        // 扩展名从包体文件名推导：vivo 的 .rpk 与小米 .bin 走同一个安装入口，按内容分派。
        let ext = file["file_name"]
            .as_str()
            .and_then(|n| n.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()))
            .unwrap_or_else(|| "bin".to_string());
        // 诊断现场：付费批量安装也要留下「这次装的是哪个文件」。
        // 不写的话失败后 report.json 里还是上一条安装（可能是集市）的身份，对不上人。
        crate::diag::set_context(
            "install",
            serde_json::json!({
                "source": "paid",
                "restype": if is_app { "quickapp" } else { "watchface" },
                "file_id": &file_id,
                "file_name": file["file_name"],
                "bytes": file["size"],
                "tag": &tag,
            }),
        );
        let install_result = crate::bridge::install_paid_bytes(
            &app, &addr, plain, ext, firmware_target.as_ref(), control, generation, target,
        ).await;
        let installed_id: Option<String> = match install_result {
            Ok(id) => id,
            Err(_) if control.is_cancelled() => break,
            Err(e) => {
                // vivo 的 DialInstall 回包在「大包/手表忙/BLE 掉线」时可能丢；
                // 超时后先查一次列表，看手表上到底有没有这张表盘。
                let raw_msg = e.to_string();
                // 只对「等不到回包」做核实；code=5 是手表明确拒绝，不去猜。
                // 这里必须用 bridge 的分类函数：错误在返回前已经被翻成中文，
                // 按 `vivo_install:result_timeout` 原始前缀匹配永远匹配不到。
                let kind = crate::bridge::vivo_install_error_kind(&raw_msg);
                // 只核实 result_timeout：文件已经推完、DialInstall 也发了，手表可能只是回包丢了。
                // ack_timeout 是传输没完成、根本没走到安装，查列表没有意义，还白等 30 秒。
                let may_have_installed =
                    is_vivo_dial && matches!(kind, Some("result_timeout"));
                let mut found_unconfirmed = None;
                if may_have_installed {
                    emit_progress(&app, "install", &phase("正在确认手表状态…"), None, None);
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    // 手表装 10MB 大包时可能只是暂时忙，列表要过一会儿才更新。
                    // 单次查询容易误判「没装上」，最多查 3 次；每次查询前都喂一口进度，
                    // 别让前端 35 秒停滞看门狗把「未确认」盖成「安装停滞」。
                    for attempt in 0..3u8 {
                        if attempt > 0 {
                            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                        }
                        emit_progress(
                            &app,
                            "install",
                            &phase(if attempt == 0 {
                                "正在读取手表表盘列表…"
                            } else {
                                "正在再次确认手表表盘列表…"
                            }),
                            None,
                            None,
                        );
                        if let Some(found) =
                            vivo_recover_installed_dial(&addr, &vivo_expected).await
                        {
                            found_unconfirmed = Some(found);
                            break;
                        }
                    }
                }
                if let Some((_dial_id, _dials)) = found_unconfirmed {
                    // 列表里有，但没收到安装结果：不能当成功（它可能是半成品），
                    // 也不能让买家去点它 —— 半成品表盘会让手表在切换时直接崩掉。
                    log::warn!("[paid] vivo 安装结果超时，手表已有表盘，按未确认处理");
                    let msg = phase(
                        "安装未确认：手表上已出现这张表盘，但没收到安装完成的结果。请先重启手表，暂时不要切换表盘；重新安装会先删除它再装",
                    );
                    emit_progress(&app, "error", &msg, None, None);
                    return Err(msg);
                }
                let msg = phase(&format!("安装失败：{}", strip_install_prefix(&e)));
                emit_progress(&app, "error", &msg, None, None);
                return Err(msg);
            }
        };
        crate::market::installed(&state, &addr, crate::market::MarketInstall {
            product_id: product_id.clone(), variant_id: variant_id.clone(), file_id: file_id.clone(),
            channel: "formal".into(), app_package,
            watchface_id: if is_app { String::new() } else {
                installed_id.clone().unwrap_or_else(|| file["watchface_id"].as_str().unwrap_or_default().into())
            },
            sha: file["sha256_plain"].as_str().unwrap_or_default().into(),
            name: file["file_name"].as_str().unwrap_or_default().into(),
            version: version.clone(), latest_sha: manifest_sha(&files), ..Default::default()
        });
        if let Some(id) = batch_id {
            batch::confirm(id, installed_id.clone())?;
        }
        if let Some(id) = installed_id {
            dial_ids.push(id.clone());
            last_id = Some(id);
        }
        // 走到这里 = 这个包完整装完了（下载/解密/传输都成功），记账与「装了 N/M 个」只算它
        completed.push(file_id.clone());

        // vivo：给手表一点落盘时间，再刷新列表给下一个包用。
        if is_vivo_dial {
            emit_progress(&app, "install", &phase("手表正在保存表盘…"), None, None);
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            emit_progress(&app, "install", &phase("正在刷新手表表盘列表…"), None, None);
            if let Some(dials) = vivo_dial_snapshot(&addr).await {
                vivo_dials = Some(dials);
            }
        }
    }

    if control.is_cancelled() && completed.is_empty() {
        return Err(CANCELLED_BY_USER.into());
    }

    if is_app {
        emit_progress(&app, "done", "快应用安装完成", None, None);
        return Ok(json!({ "installed": completed.len(), "doneIds": completed }));
    }

    if control.is_cancelled() {
        return Err(CANCELLED_BY_USER.into());
    }

    let done = if cancelled {
        // 用户主动中断：说清「已经装了几个」，别让他以为全装完了
        format!(
            "已安装 {} 个表盘，其余已按你的选择停止",
            completed.len()
        )
    } else if total > 1 {
        format!("已安装 {} 个表盘（{version}）", completed.len())
    } else {
        format!("已安装 {version}")
    };
    emit_progress(&app, "done", &done, None, None);
    Ok(json!({
        "lastId": last_id,
        "installedIds": dial_ids,
        "installed": completed.len(),
        "total": install_files.len(),
        "doneIds": completed,
        "cancelled": cancelled,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delivery_session_cannot_survive_switch_logout_expiry_or_same_account_relogin() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut c = Ctx::load_or_create(dir.clone());
        let login = |name: &str| Session {
            license_token: name.into(),
            expires_at: i64::MAX,
            ..Default::default()
        };
        c.save_session(login("a")).unwrap();
        let capture = |c: &Ctx| DeliverySession {
            session: c.delivery_session,
            request: Value::Null,
        };
        let first = capture(&c);
        c.save_session(login("a")).unwrap();
        assert!(first.current(&c));
        c.save_session(login("b")).unwrap();
        assert!(!first.current(&c));
        let second = capture(&c);
        c.clear_session().unwrap();
        c.save_session(login("b")).unwrap();
        assert!(!second.current(&c));
        let third = capture(&c);
        c.session.as_mut().unwrap().expires_at = 0;
        assert!(!third.current(&c));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn binding_only_commits_the_current_attempt_once() {
        let dir = std::env::temp_dir().join(format!("wf-bind-{}", rand::random::<u64>()));
        let mut c = Ctx::load_or_create(dir.clone());
        let session = |name: &str| Session { display: name.into(), ..Default::default() };
        let a = c.reset_binding();
        c.stage_binding(a, session("first")).unwrap();
        assert!(c.load_session().is_none());
        let b = c.reset_binding();
        c.cancel_binding(a);
        assert!(c.stage_binding(a, session("late")).is_err());
        assert!(c.confirm_binding(a).is_err());
        c.stage_binding(b, session("second")).unwrap();
        let result = c.confirm_binding(b).unwrap();
        assert!(result.get("license_token").is_none());
        assert!(c.confirm_binding(b).is_err());
        assert_eq!(c.load_session().unwrap().display, "second");
        let pending = c.reset_binding();
        c.stage_binding(pending, session("stale")).unwrap();
        c.clear_session().unwrap();
        assert!(c.confirm_binding(pending).is_err());
        assert!(c.load_session().is_none());
        c.clear_session().unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn binding_cleanup_reports_failure_without_exposing_paths() {
        let dir = std::env::temp_dir().join(format!("wf-exit-{}", rand::random::<u64>()));
        let mut c = Ctx::load_or_create(dir.clone());
        c.session = Some(Session::default());
        let path = dir.join("session.enc");
        std::fs::create_dir(&path).unwrap();
        let attempt = c.reset_binding();
        let error = c.clear_session().unwrap_err().to_string();
        assert_eq!(error, "本机登录信息未清除，请重试退出");
        assert!(c.session.is_some());
        assert!(c.stage_binding(attempt, Session::default()).is_err());
        std::fs::remove_dir(path).unwrap();
        c.clear_session().unwrap();
        assert!(c.session.is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn wearable_serial_normalization() {
        let a = json!({"serialNumber":" abc12345 "});
        let b = json!({"serial_number":"ABC12345"});
        assert_eq!(wearable_id(&a,false),wearable_id(&b,false));
        assert_eq!(wearable_id(&a,false).unwrap().len(),64);
        assert_ne!(wearable_id(&a,false),wearable_id(&a,true));
        for sn in ["", "UNKNOWN", "00000000", "undefined", "1234567890"] {
            assert!(wearable_id(&json!({"serialNumber":sn}),false).is_none());
        }
    }

    #[test]
    fn archive_seal_roundtrip() {
        let dir = std::env::temp_dir().join(format!("wf-archive-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let plain = b"PANFANG-FACE-BYTES-0123456789".to_vec();
        let sealed = seal_archive(&dir, &plain).unwrap();
        assert!(sealed.starts_with(ARCHIVE_MAGIC), "应带密文头");
        assert!(!sealed.windows(8).any(|w| w == &plain[..8]), "密文里不该出现明文");
        let back = open_archive(&dir, &sealed).unwrap();
        assert_eq!(back, plain);
        // 老版本明文留档：没头 → 原样返回
        assert_eq!(open_archive(&dir, &plain).unwrap(), plain);
        // is_sealed 用来判断「要不要顺手升级成密文」
        assert!(is_sealed(&sealed));
        assert!(!is_sealed(&plain));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn url_encode_basic() {
        // RFC3986：'.' 属非保留字符，不转义；'@' 要转义
        assert_eq!(urlencode("a@b.c"), "a%40b.c");
    }

    #[test]
    fn vivo_free_bytes_handles_bytes_and_kb() {
        // 字节单位原样用；KB 单位放大 1024；0 仍是 0。
        assert_eq!(vivo_free_bytes_estimate(150_000_000), 150_000_000);
        assert_eq!(vivo_free_bytes_estimate(150_000), 150_000 * 1024);
        assert_eq!(vivo_free_bytes_estimate(0), 0);
    }

    #[test]
    fn vivo_install_need_is_2_5x_plus_8mb() {
        // 空包也要留 8MB 底；10MB 的包按 2.5 倍 + 8MB = 33MB。
        assert_eq!(vivo_install_need_bytes(0), 8 * 1_048_576);
        assert_eq!(vivo_install_need_bytes(10 * 1_048_576), 33 * 1_048_576);
        // 超大值走饱和运算，不 panic、不溢出成小数。
        assert!(vivo_install_need_bytes(u64::MAX) > 1_000_000_000_000);
    }

    #[test]
    fn package_key_falls_back_to_name() {
        assert_eq!(package_key(Some("123"), "x.bin"), "id:123");
        assert_eq!(package_key(Some("000000000000"), "x.bin"), "name:x.bin");
        assert_eq!(package_key(Some("  "), "x.bin"), "name:x.bin");
    }

    #[test]
    fn renamed_single_package_compares_content() {
        let old = [InstalledPackage { watchface_id: String::new(), file_name: "old.rpk".into(), sha: "same".into() }];
        let latest = |sha: &str| json!({"file_name":"new.rpk","sha256_plain":sha});
        assert_eq!(package_flags(&[latest("same")], &old), vec![(false, false)]);
        assert!(package_flags(&[latest("changed")], &old)[0].0);
    }

    /// 只更新第二个包时，只有它标「需要更新」；没变的不标，新包标 new
    #[test]
    fn package_flags_is_per_package() {
        let latest = vec![
            json!({"watchface_id":"111","file_name":"a.bin","sha256_plain":"sha-a"}),
            json!({"watchface_id":"222","file_name":"b.bin","sha256_plain":"sha-b2"}),
            json!({"watchface_id":"333","file_name":"c.bin","sha256_plain":"sha-c"}),
        ];
        let installed = vec![
            InstalledPackage {
                watchface_id: "111".into(),
                file_name: "a.bin".into(),
                sha: "sha-a".into(),
            },
            InstalledPackage {
                watchface_id: "222".into(),
                file_name: "b.bin".into(),
                sha: "sha-b1".into(),
            },
        ];
        assert_eq!(
            package_flags(&latest, &installed),
            vec![(false, false), (true, false), (true, true)]
        );
    }

    #[test]
    fn legacy_import_blocks_bad_ledger_but_retries_archives_individually() {
        let root = std::env::temp_dir().join(format!("paid-retry-{}", uuid::Uuid::new_v4()));
        let dir = root.join("paid");
        let archive = root.join("watchface_archive/demo");
        let marker = dir.join(format!("migrated-{}", crate::market::device_key("demo")));
        let target = root.join("market/installs.json");
        let migrate = || migrate_legacy_in(&dir, "demo");
        atomic_write(&installs_path(&dir), b"[").unwrap();
        assert!(migrate().is_err());
        assert!(!marker.exists());
        let hash = sha256_hex(sha256_hex(b"fixture").as_bytes());
        let old = ["1", "2", "3", "4"].map(|id| json!({
            "product_id":"item", "variant_id":"v", "version":"1", "at":1,
            "dials":[id], "sha":hash
        }));
        atomic_write(&installs_path(&dir), &serde_json::to_vec(&old).unwrap()).unwrap();
        atomic_write(&archive.join("1.bin"), b"fixture").unwrap();
        atomic_write(&archive.join("2.bin"), ARCHIVE_MAGIC).unwrap();
        atomic_write(&archive.join("3.bin"), b"different").unwrap();
        migrate().unwrap();
        assert!(!marker.exists());
        let rows = crate::market::read_records::<crate::market::MarketInstall>(&target).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].watchface_id, "1");
        // 格式化原记录，重复迁移无新结果时不该重写已有内容。
        let existing = serde_json::to_vec_pretty(&rows).unwrap();
        atomic_write(&target, &existing).unwrap();
        migrate().unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), existing);
        // 已成功导入的一项此时即使留档损坏，也不再阻塞其他项收尾。
        atomic_write(&archive.join("1.bin"), ARCHIVE_MAGIC).unwrap();
        atomic_write(&archive.join("2.bin"), b"fixture").unwrap();
        migrate().unwrap();
        migrate().unwrap();
        assert!(marker.exists());
        let rows = crate::market::read_records::<crate::market::MarketInstall>(&target).unwrap();
        assert_eq!(rows.iter().map(|row| row.watchface_id.as_str()).collect::<Vec<_>>(), ["1", "2"]);
        std::fs::remove_dir_all(root).unwrap();
    }

    /// 老版本写的 installs.json 没有 packages 字段，必须还能读出来
    #[test]
    fn old_install_record_deserializes() {
        let old = r#"{"product_id":"p","variant_id":"v","version":"1.0.0","sha":"abc","dials":["111"],"at":1}"#;
        let rec: InstallRecord = serde_json::from_str(old).unwrap();
        assert!(rec.packages.is_empty());
        assert_eq!(rec.dials, vec!["111".to_string()]);
    }
}
