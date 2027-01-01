//! 视频表盘（动态表盘）客户端：
//! - 模板列表 / 任务提交 / 状态轮询 / 成品下载（全部走本机登录态，JS 不接触令牌）
//! - 手机端抽好的 PNG 帧先落到临时目录，提交时原生打成 zip 上传，避免 WebView 里做 zip
//! - 本地留档三件套（视频 / 帧包 / 成品）全部用设备密钥加密（`paid::seal_archive`），
//!   与付费表盘留档同一套 WFENC1 格式，只有本机能解开。
//!
//! 约束：成品体积按画布分档（432×514 35MB / 336×480 与 212×520 30MB / 其余 25MB）、
//! 播放时长 = 帧数 / fps ≤ 5 秒（服务端与 worker 都会再校验）。

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::bridge::AppState;
use crate::paid;

const MAX_FRAMES: usize = 300;
const MAX_TEMP_PNG: usize = 12 * 1024 * 1024;
const MAX_VIDEO: usize = 80 * 1024 * 1024;
// 432×514 的成品上限已放宽到 35MB，180 帧的帧包可能到 70MB 以上（< nginx 的 96m）。
const MAX_FRAMES_ZIP: usize = 80 * 1024 * 1024;
/// 成品体积上限（与 server/src/video_jobs.rs 的 max_bin_bytes 保持一致）。
fn max_bin_for_canvas(cw: u32, ch: u32) -> usize {
    let mb = match (cw, ch) {
        (432, _) => 35,
        (336, _) | (212, _) => 30,
        _ => 25,
    };
    mb * 1024 * 1024
}

fn b64d(s: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD
        .decode(s.trim().as_bytes())
        .map_err(|_| "数据不是合法 base64".to_string())
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn app_data(state: &AppState) -> Result<PathBuf, String> {
    state
        .app_data_dir
        .clone()
        .ok_or_else(|| "应用数据目录不可用".to_string())
}

fn safe_id(id: &str) -> Result<(), String> {
    if id.len() < 8
        || id.len() > 64
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("项目 ID 非法".into());
    }
    Ok(())
}

/// 词法归一：不碰文件系统。
///
/// 以前这里用 canonicalize(parent)：抽帧目录 `video_tmp/<id>/frames` 的父目录还不存在，
/// canonicalize 失败后退回原路径，再和已解析的 root 比就误判成「路径越界」
/// （2026-11-18 真机：生成按钮永远停在第一步）。
fn clean_path(p: &Path) -> PathBuf {
    use std::path::Component;
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Prefix(x) => out.push(x.as_os_str()),
            Component::RootDir => out.push(std::path::MAIN_SEPARATOR.to_string()),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(x) => out.push(x),
        }
    }
    out
}

fn safe_under(root: &Path, p: PathBuf) -> Result<PathBuf, String> {
    let r = clean_path(root);
    let t = clean_path(&p);
    if t != r && !t.starts_with(&r) {
        return Err("路径越界".into());
    }
    Ok(p)
}

fn project_dir(state: &AppState, id: &str) -> Result<PathBuf, String> {
    safe_id(id)?;
    let root = app_data(state)?.join("video_projects");
    std::fs::create_dir_all(&root).map_err(|e| format!("创建项目目录失败: {e}"))?;
    safe_under(&root, root.join(id))
}

fn temp_project_dir(state: &AppState, id: &str) -> Result<PathBuf, String> {
    safe_id(id)?;
    let root = app_data(state)?.join("video_tmp");
    std::fs::create_dir_all(&root).map_err(|e| format!("创建临时目录失败: {e}"))?;
    safe_under(&root, root.join(id))
}

static PROJECT_META: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[cfg(test)]
thread_local! {
    // 同一线程内实测首页读取的 (索引字节, 完整项目字节)，不混入并行测试。
    static OVERVIEW_BYTES: std::cell::Cell<(usize, usize)> = const { std::cell::Cell::new((0, 0)) };
}

fn read_project_bytes(path: &Path) -> std::io::Result<Vec<u8>> {
    let raw = std::fs::read(path)?;
    #[cfg(test)]
    OVERVIEW_BYTES.with(|bytes| {
        let (index, meta) = bytes.get();
        bytes.set(if path.ends_with(OVERVIEW_FILE) {
            (index + raw.len(), meta)
        } else {
            (index, meta + raw.len())
        });
    });
    Ok(raw)
}

fn read_meta(dir: &Path) -> Result<Value, String> {
    let raw = read_project_bytes(&dir.join("meta.json")).map_err(|e| format!("读取项目失败: {e}"))?;
    serde_json::from_slice(&raw).map_err(|e| format!("项目数据损坏: {e}"))
}

fn write_meta(dir: &Path, meta: &Value) -> Result<(), String> {
    let raw = serde_json::to_vec_pretty(meta).map_err(|e| e.to_string())?;
    paid::atomic_write(&dir.join("meta.json"), &raw).map_err(|e| format!("保存项目失败: {e}"))?;
    maintain_overview(dir, Some(meta));
    Ok(())
}

const OVERVIEW_FILE: &str = "overview-v1.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct OverviewEntry {
    modified: SystemTime,
    size: u64,
    // 草稿只计数。明确列出允许落盘的字段，不能复制预览、素材或账号。
    job: Option<OverviewJob>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct OverviewJob {
    id: Option<String>,
    job_id: String,
    job_status: Option<String>,
    has_bin: bool,
    pending_submit: bool,
    draft_changed: Option<bool>,
    job_created_at: Option<i64>,
    created_at: Option<i64>,
    updated_at: Option<i64>,
}

impl OverviewEntry {
    fn new(file: &std::fs::Metadata, meta: &Value) -> Result<Self, String> {
        if !meta.is_object() {
            return Err("作品数据损坏".into());
        }
        let job = meta["job_id"].as_str().filter(|id| !id.is_empty()).map(|id| OverviewJob {
            id: meta["id"].as_str().map(str::to_owned),
            job_id: id.to_owned(),
            job_status: meta["job_status"].as_str().map(str::to_owned),
            // 索引只记录归属，每次返回前另查成品是否仍在。
            has_bin: bin_matches_job(meta),
            pending_submit: meta["pending_submission"]["ready"] == true,
            draft_changed: meta["draft_changed"].as_bool(),
            job_created_at: meta["job_created_at"].as_i64(),
            created_at: meta["created_at"].as_i64(),
            updated_at: meta["updated_at"].as_i64(),
        });
        Ok(Self {
            modified: file.modified().map_err(|e| format!("读取项目时间失败: {e}"))?,
            size: file.len(),
            job,
        })
    }
}

type OverviewEntries = BTreeMap<String, OverviewEntry>;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct OverviewIndex<T> {
    entries: T,
    checksum: String,
}

fn load_overview(path: &Path) -> Option<OverviewEntries> {
    let index: OverviewIndex<OverviewEntries> = serde_json::from_slice(&read_project_bytes(path).ok()?).ok()?;
    let checksum = paid::sha256_hex(&serde_json::to_vec(&index.entries).ok()?);
    (index.checksum == checksum).then_some(index.entries)
}

fn save_overview(path: &Path, entries: &OverviewEntries) -> std::io::Result<()> {
    let checksum = paid::sha256_hex(&serde_json::to_vec(entries)?);
    paid::atomic_write(path, &serde_json::to_vec(&OverviewIndex { entries, checksum })?)
}

// 调用方持有 PROJECT_META。作品是唯一数据源；索引写失败不可让已落盘的提交被重试。
fn maintain_overview(dir: &Path, meta: Option<&Value>) {
    let Some(root) = dir.parent() else { return };
    let path = root.join(OVERVIEW_FILE);
    let update = || -> Result<(), String> {
        let cached = load_overview(&path);
        let rebuild = cached.is_none();
        let mut entries = cached.unwrap_or_default();
        let key = dir.file_name().and_then(|s| s.to_str()).ok_or("项目目录名称无效")?;
        if let Some(meta) = meta {
            let file = std::fs::metadata(dir.join("meta.json")).map_err(|e| e.to_string())?;
            entries.insert(key.to_owned(), OverviewEntry::new(&file, meta)?);
        } else {
            entries.remove(key);
        }
        if rebuild {
            // 升级后首次操作也可能是保存。直接复用刚写入的摘要，补齐其余旧作品。
            refresh_overview(root, entries, true)?;
            Ok(())
        } else {
            save_overview(&path, &entries).map_err(|e| e.to_string())
        }
    };
    if let Err(e) = update() {
        let _ = std::fs::remove_file(path);
        log::warn!("视频作品摘要待重建: {e}");
    }
}

// 即使目录时间没变，手工覆盖 meta.json 也要生效。命中时只查文件属性，不打开作品。
fn refresh_overview(
    root: &Path,
    mut cached: OverviewEntries,
    mut dirty: bool,
) -> Result<(OverviewEntries, Vec<String>), String> {
    let previous_count = cached.len();
    let mut entries = OverviewEntries::new();
    let mut errors = Vec::new();
    for item in std::fs::read_dir(root).map_err(|e| format!("读取作品目录失败: {e}"))? {
        let read_entry = || -> Result<(), String> {
            let item = item.map_err(|e| format!("读取作品目录失败: {e}"))?;
            if !item.file_type().map_err(|e| e.to_string())?.is_dir() {
                return Ok(());
            }
            let dir = item.path();
            let key = item.file_name().into_string().map_err(|_| "项目目录名称无效")?;
            let file = std::fs::metadata(dir.join("meta.json")).map_err(|e| format!("读取项目失败: {e}"))?;
            let entry = match cached.remove(&key) {
                Some(entry) if file.len() == entry.size && file.modified().ok() == Some(entry.modified) => entry,
                _ => {
                    let entry = OverviewEntry::new(&file, &read_meta(&dir)?)?;
                    dirty = true;
                    entry
                }
            };
            entries.insert(key, entry);
            Ok(())
        };
        if let Err(e) = read_entry() {
            errors.push(e);
        }
    }
    // 已删除或变得不可读的作品也要移出索引，下次仍按真实目录尝试恢复。
    if dirty || entries.len() != previous_count {
        if let Err(e) = save_overview(&root.join(OVERVIEW_FILE), &entries) {
            log::warn!("保存视频作品摘要失败: {e}");
        }
    }
    Ok((entries, errors))
}

fn read_project_overview(root: &Path) -> Result<Value, String> {
    let _guard = PROJECT_META.lock();
    if !root.try_exists().map_err(|e| format!("读取作品目录失败: {e}"))? {
        return Ok(json!({ "items": [], "count": 0 }));
    }
    let cached = load_overview(&root.join(OVERVIEW_FILE));
    let rebuild = cached.is_none();
    let (entries, mut errors) = refresh_overview(root, cached.unwrap_or_default(), rebuild)?;
    if entries.is_empty() && !errors.is_empty() {
        return Err(errors.remove(0));
    }
    let count = entries.len();
    let mut items = Vec::new();
    for (key, entry) in entries {
        if let Some(mut job) = entry.job {
            job.has_bin = job.has_bin && root.join(key).join("bin.enc").is_file();
            items.push(job);
        }
    }
    items.sort_by_key(|job| std::cmp::Reverse(job.updated_at.unwrap_or(0)));
    Ok(json!({ "items": items, "count": count, "read_errors": errors.len() }))
}

fn file_size(p: &Path) -> i64 {
    std::fs::metadata(p).map(|m| m.len() as i64).unwrap_or(0)
}

fn archive_path(dir: &Path, meta: &Value, file: &str) -> PathBuf {
    if matches!(file, "frames.enc" | "bg.enc") {
        if let Some(id) = meta["job_archive_request_id"].as_str().filter(|id| safe_id(id).is_ok()) {
            return dir.join("submissions").join(id).join(file);
        }
    }
    dir.join(file)
}

fn summary(dir: &Path, meta: &Value) -> Value {
    let mut v = meta.clone();
    if let Some(obj) = v.as_object_mut() {
        obj.insert("video_size".into(), json!(file_size(&dir.join("video.enc"))));
        obj.insert("frames_size".into(), json!(file_size(&archive_path(dir, meta, "frames.enc"))));
        obj.insert("bin_size".into(), json!(file_size(&dir.join("bin.enc"))));
        obj.insert("has_video".into(), json!(dir.join("video.enc").exists()));
        obj.insert("has_frames".into(), json!(archive_path(dir, meta, "frames.enc").exists()));
        obj.insert("has_bin".into(), json!(bin_ready(dir, meta)));
        obj.remove("editor_preview_b64");
        obj.remove("source_revision");
        obj.remove("draft_revision");
        obj.remove("bg_photo_revision");
        obj.remove("job_archive_request_id");
        obj.remove("job_account");
        obj.remove("cloud_job_accounts");
        obj.remove("pending_submission");
        obj.insert("pending_submit".into(), json!(meta["pending_submission"]["ready"] == true));
        obj.insert(
            "has_bg_photo".into(),
            json!(dir.join("bg_photo.enc").exists()),
        );
        obj.insert("has_bg".into(), json!(archive_path(dir, meta, "bg.enc").exists()));
        if let Some(preview) = meta["editor_preview_b64"].as_str().filter(|s| !s.is_empty()) {
            obj.insert("preview_b64".into(), json!(preview));
            obj.insert("preview_composited".into(), json!(true));
        } else if meta["draft_changed"] != true
            && (meta["bin_job_id"].as_str().is_none() || meta["bin_job_id"] == meta["job_id"])
        {
            let preview = std::fs::read(dir.join("preview.png")).ok();
            if let Some(png) = preview {
            obj.insert(
                "preview_b64".into(),
                    json!(base64::engine::general_purpose::STANDARD.encode(png)),
                );
            }
        }
    }
    v
}

fn touch(meta: &mut Value) {
    if let Some(obj) = meta.as_object_mut() {
        obj.insert("updated_at".into(), json!(now()));
    }
}

fn png_size(head: &[u8]) -> Option<(u32, u32)> {
    if head.len() < 24 || &head[..8] != b"\x89PNG\r\n\x1a\n" || &head[12..16] != b"IHDR" {
        return None;
    }
    Some((
        u32::from_be_bytes([head[16], head[17], head[18], head[19]]),
        u32::from_be_bytes([head[20], head[21], head[22], head[23]]),
    ))
}

// ---------------------------------------------------------------- HTTP

fn token(state: &AppState) -> Result<String, String> {
    paid::license_token(state)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "请先在账号页绑定爱发电".to_string())
}

/// 未绑定也能请求的接口用：没 token 就不带 bearer，服务端按「未解锁」返回模板。
fn auth_token(state: &AppState) -> Option<String> {
    paid::license_token(state).ok().flatten()
}

#[derive(Debug, Serialize)]
struct VideoError {
    status: Option<u16>,
    error_code: Option<String>,
    error: Option<String>,
    message: String,
}

impl VideoError {
    fn http(status: u16, text: &str) -> Self {
        let body: Value = serde_json::from_str(text).unwrap_or_default();
        Self {
            status: Some(status),
            error_code: body["error_code"].as_str().map(str::to_owned),
            error: body["error"].as_str().map(str::to_owned),
            message: body["message"].as_str().unwrap_or(text).to_owned(),
        }
    }

    fn local(code: &str, message: impl Into<String>) -> Self {
        Self {
            status: None, error_code: Some(code.to_owned()), error: None, message: message.into(),
        }
    }

    fn code(&self) -> Option<&str> {
        self.error_code.as_deref()
    }

    fn ipc(self) -> String {
        json!(self).to_string()
    }
}

async fn json_or_err(resp: reqwest::Response) -> Result<Value, VideoError> {
    let status = resp.status();
    let text = match resp.text().await {
        Ok(text) => text,
        Err(e) if !status.is_success() => return Err(VideoError::http(status.as_u16(), &e.to_string())),
        Err(e) => return Err(VideoError::local("NETWORK", format!("读取响应失败: {e}"))),
    };
    if !status.is_success() {
        return Err(VideoError::http(status.as_u16(), &text));
    }
    serde_json::from_str(&text).map_err(|e| VideoError::local("INVALID_RESPONSE", format!("服务端响应无效: {e}")))
}

/// 帧包/成品都是几十 MB，手机上行慢时 120 秒不够。
fn http_long() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Panfang/0.2 (watchface-installer)")
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

struct VideoAccount {
    base: String,
    token: String,
    id: String,
}

async fn video_account(state: &AppState) -> Result<VideoAccount, String> {
    let base = paid::service_base(state)?;
    let token = token(state)?;
    // /v1/me 返回账号标识。令牌仅作为缓存键的哈希输入，作品归属不随续签改变。
    type AccountCache = Option<(String, String, std::time::Instant)>;
    static CACHE: tokio::sync::Mutex<AccountCache> = tokio::sync::Mutex::const_new(None);
    let key = paid::sha256_hex(format!("{base}\n{token}").as_bytes());
    let mut cache = CACHE.lock().await;
    let id = if let Some((_, id, _)) = cache.as_ref().filter(|(k, _, at)| {
        *k == key && at.elapsed().as_secs() < 60
    }) {
        id.clone()
    } else {
        let resp = paid::http().map_err(|e| e.to_string())?
            .get(format!("{}/v1/me", base.trim_end_matches('/')))
            .bearer_auth(&token)
            .send().await
            .map_err(|e| VideoError::local("NETWORK", format!("读取账号失败: {e}")).ipc())?;
        let me = json_or_err(resp).await.map_err(VideoError::ipc)?;
        let mi = me["subject"]["mi_user_id"].as_str().filter(|s| !s.is_empty())
            .ok_or_else(|| "授权服务未返回账号标识".to_string())?;
        let afdian = me["afdian"]["user_id"].as_str().unwrap_or_default();
        let id = paid::sha256_hex(json!([base.trim_end_matches('/'), mi, afdian]).to_string().as_bytes());
        *cache = Some((key, id.clone(), std::time::Instant::now()));
        id
    };
    Ok(VideoAccount { base, token, id })
}

fn check_owner(meta: &Value, account: &VideoAccount) -> Result<(), VideoError> {
    if meta["job_account"].as_str().is_some_and(|id| id != account.id) {
        return Err(VideoError::local("ACCOUNT_MISMATCH", "请切换回提交这个作品时使用的账号"));
    }
    Ok(())
}

/// 模板列表允许未绑定访问：没 token 也照发（服务端按未解锁返回）。
async fn get_json_optional(state: &AppState, path: &str) -> Result<Value, String> {
    let base = paid::service_base(state)?;
    let mut req = paid::json_http()
        .map_err(|e| e.to_string())?
        .get(format!("{}/{}", base.trim_end_matches('/'), path.trim_start_matches('/')));
    if let Some(t) = auth_token(state) {
        req = req.bearer_auth(t);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {e}"))?;
    json_or_err(resp).await.map_err(VideoError::ipc)
}

// ---------------------------------------------------------------- 模板

#[tauri::command]
pub async fn video_templates(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    get_json_optional(&state, "/v1/video/templates").await
}

/// GET /v1/video/style/:id/frame/:color —— 相框 PNG（编辑页实时预览用）。
/// 相框是试做素材。保留可选凭据，兼容仍要求登录的旧服务端。
#[tauri::command]
pub async fn video_frame_asset(
    state: tauri::State<'_, AppState>,
    style_id: String,
    color: String,
) -> Result<Value, String> {
    let sid = style_id.trim();
    let ok_id = !sid.is_empty()
        && sid.len() <= 64
        && sid
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !ok_id {
        return Err("样式 ID 非法".into());
    }
    let c = color.trim();
    if c.is_empty() || c.len() > 8 || !c.chars().all(|ch| ch.is_ascii_digit()) {
        return Err("相框颜色非法".into());
    }
    let base = paid::service_base(&state)?;
    let mut req = paid::http()
        .map_err(|e| e.to_string())?
        .get(format!(
            "{}/v1/video/style/{}/frame/{}",
            base.trim_end_matches('/'),
            sid,
            c
        ));
    if let Some(t) = auth_token(&state) {
        req = req.bearer_auth(t);
    }
    let resp = req.send()
        .await
        .map_err(|e| format!("网络请求失败：{e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        let msg = v["message"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(&text);
        return Err(msg.to_string());
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取相框失败：{e}"))?;
    if bytes.len() > 4 * 1024 * 1024 {
        return Err("相框超过 4MB".into());
    }
    Ok(json!({
        "b64": base64::engine::general_purpose::STANDARD.encode(&bytes),
        "size": bytes.len(),
    }))
}

// ---------------------------------------------------------------- 项目留档

#[tauri::command]
pub async fn video_project_create(
    state: tauri::State<'_, AppState>,
    meta_json: String,
    video_b64: Option<String>,
) -> Result<Value, String> {
    let draft: Value =
        serde_json::from_str(&meta_json).map_err(|e| format!("项目参数损坏: {e}"))?;
    let id = draft["id"].as_str().unwrap_or("").to_string();
    let dir = project_dir(&state, &id)?;
    let _guard = PROJECT_META.lock();
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建项目失败: {e}"))?;
    let mut meta = if dir.join("meta.json").is_file() { read_meta(&dir)? } else { json!({}) };
    if let (Some(dst), Some(src)) = (meta.as_object_mut(), draft.as_object()) {
        dst.extend(src.clone());
    }
    if let Some(b) = video_b64.filter(|s| !s.trim().is_empty()) {
        let raw = b64d(&b)?;
        if raw.len() > MAX_VIDEO {
            return Err("素材超过 80MB，请先在相册里裁剪到 5 秒以内再试".into());
        }
        let sealed =
            paid::seal_archive(&paid::paid_dir(&app_data(&state)?), &raw).map_err(|e| e.to_string())?;
        paid::atomic_write(&dir.join("video.enc"), &sealed).map_err(|e| format!("保存素材失败: {e}"))?;
        let _ = std::fs::remove_file(dir.join("preview.png"));
        if let Some(obj) = meta.as_object_mut() {
            obj.remove("editor_preview_b64");
            obj.insert("draft_changed".into(), json!(dir.join("bin.enc").is_file()));
            obj.insert("video_bytes".into(), json!(raw.len()));
            obj.insert("source_revision".into(), json!(paid::sha256_hex(&raw)));
            obj.insert("draft_revision".into(), json!(new_request_id()));
        }
    }
    touch(&mut meta);
    write_meta(&dir, &meta)?;
    Ok(summary(&dir, &meta))
}

/// 抽帧临时目录超过 24 小时就当废弃（App 被杀/用户中途退出留下的明文 PNG）。
fn cleanup_temp(state: &AppState) {
    let Ok(root) = app_data(state).map(|d| d.join("video_tmp")) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(&root) else {
        return;
    };
    let cutoff = now() - 86_400;
    for e in entries.flatten() {
        let p = e.path();
        if !p.is_dir() {
            continue;
        }
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| (d.as_secs() as i64) < cutoff)
            .unwrap_or(false);
        if old {
            let _ = std::fs::remove_dir_all(p);
        }
    }
}

#[tauri::command]
pub async fn video_project_list(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    cleanup_temp(&state);
    read_project_list(app_data(&state)?, false).await
}

#[tauri::command]
pub async fn video_projects_overview(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    read_project_list(app_data(&state)?, true).await
}

async fn read_project_list(app: PathBuf, overview: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = app.join("video_projects");
        if overview {
            return read_project_overview(&root);
        }
        let paid_dir = paid::paid_dir(&app);
        let mut count = 0usize;
        let mut out = Vec::new();
        let mut errors = Vec::new();
        let entries = match std::fs::read_dir(&root) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!({ "items": [], "count": 0 })),
            Err(e) => return Err(format!("读取作品目录失败: {e}")),
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(e) => { errors.push(format!("读取作品目录失败: {e}")); continue; }
            };
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let _guard = PROJECT_META.lock();
            let mut meta = match read_meta(&dir) {
                Ok(meta) if meta.is_object() => meta,
                Ok(_) => { errors.push("作品数据损坏".to_string()); continue; }
                Err(e) => { errors.push(e); continue; }
            };
            count += 1;
            if let Some(id) = dir.file_name().and_then(|name| name.to_str()) {
                let lock = project_lock(id, ProjectOperation::Download);
                if let Ok(_download) = lock.try_lock() {
                    cleanup_parts(&dir, meta["job_id"].as_str());
                };
            }
            // 旧版作品没有预览图时补一次。无法解密的成品会移除并重新下载。
            if meta["editor_preview_b64"].as_str().is_none()
                && !dir.join("preview.png").exists()
                && bin_ready(&dir, &meta)
                && !dir.join("preview.bad").exists()
            {
                let backfill = (|| -> Result<(), String> {
                    let plain = open_project_bin(&dir, &paid_dir, &mut meta)?;
                    let info = crate::watchface_bin::inspect(&plain).map_err(|e| e.to_string())?;
                    let p = info.preview.ok_or_else(|| "成品里没有预览图".to_string())?;
                    let png = b64d(&p.png_base64)?;
                    paid::atomic_write(&dir.join("preview.png"), &png).map_err(|e| e.to_string())
                })();
                if backfill.is_err() && bin_ready(&dir, &meta) {
                    let _ = std::fs::write(dir.join("preview.bad"), b"");
                }
            }
            out.push(summary(&dir, &meta));
        }
        out.sort_by_key(|item| std::cmp::Reverse(item["updated_at"].as_i64().unwrap_or(0)));
        if count == 0 && !errors.is_empty() {
            return Err(errors.remove(0));
        }
        Ok(json!({ "items": out, "count": count, "read_errors": errors.len() }))
    }).await.map_err(|e| format!("读取作品列表失败: {e}"))?
}

fn open_project_bin(dir: &Path, paid_dir: &Path, meta: &mut Value) -> Result<Vec<u8>, String> {
    let path = dir.join("bin.enc");
    let raw = std::fs::read(&path).map_err(|e| format!("读取成品失败: {e}"))?;
    let decoded = paid::open_archive_owned(paid_dir, raw).map_err(|e| e.to_string());
    let result = decoded.and_then(|bytes| {
        if let Some(sha) = meta["bin_sha256"].as_str() {
            if !paid::sha256_hex(&bytes).eq_ignore_ascii_case(sha) {
                return Err("成品校验失败".into());
            }
        } else {
            crate::watchface_bin::inspect(&bytes).map_err(|e| e.to_string())?;
        }
        Ok(bytes)
    });
    result.map_err(|e| {
        log::warn!("本地视频成品损坏: {e}");
        if let Err(remove) = std::fs::remove_file(&path) {
            return format!("成品损坏且清理失败，请在作品详情清理成品后重试（{remove}）");
        }
        let _ = std::fs::remove_file(dir.join("preview.bad"));
        if meta["job_error_code"] == "EXPIRED" {
            meta["job_status"] = json!("expired");
            meta["job_error_http_status"] = json!(404);
        } else if meta["job_id"].is_string() {
            meta["job_status"] = json!("done");
        }
        meta.as_object_mut().unwrap().remove("bin_job_id");
        meta.as_object_mut().unwrap().remove("bin_sha256");
        if let Err(save) = write_meta(dir, meta) {
            log::warn!("保存本地成品已清理状态失败: {save}");
        }
        "本地成品已损坏并清理，请返回作品详情重新下载".to_string()
    })
}

fn read_current_bin(dir: &Path, paid_dir: &Path, expected_job: Option<&str>) -> Result<Vec<u8>, String> {
    let _guard = PROJECT_META.lock();
    let mut meta = read_meta(dir)?;
    if expected_job.is_some_and(|id| meta["job_id"].as_str() != Some(id)) || !bin_ready(dir, &meta) {
        return Err("当前版本成品还没准备好，请等待下载完成或重新生成".into());
    }
    open_project_bin(dir, paid_dir, &mut meta)
}

/// Rust 内部读取视频项目解密后的成品 `.bin`（不跨 IPC 吐给 WebView）。
pub(crate) fn read_video_project_bin(state: &AppState, project_id: &str) -> Result<Vec<u8>, String> {
    read_video_job_bin(state, project_id, None)
}

pub(crate) fn read_video_job_bin(state: &AppState, project_id: &str, job_id: Option<&str>) -> Result<Vec<u8>, String> {
    let dir = project_dir(state, project_id)?;
    let result = read_current_bin(&dir, &paid::paid_dir(&app_data(state)?), job_id);
    if result.is_err() {
        crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    }
    result
}

#[tauri::command]
pub async fn video_project_get(
    state: tauri::State<'_, AppState>,
    project_id: String,
    kind: String,
) -> Result<Value, String> {
    if !matches!(kind.as_str(), "video" | "bg" | "bg_photo" | "preview_frame") {
        return Err("成品表盘与帧包不允许直接导出".into());
    }
    let dir = project_dir(&state, &project_id)?;
    let paid_dir = paid::paid_dir(&app_data(&state)?);
    // bg 是双槽位合成好的整画布底图（PNG），让作品详情页也能实时播映拍立得类表盘
    let file_name = match kind.as_str() {
        "bg" => "bg.enc",
        "bg_photo" => "bg_photo.enc",
        "preview_frame" => "frames.enc",
        _ => "video.enc",
    };
    tauri::async_runtime::spawn_blocking(move || {
        let path = archive_path(&dir, &read_meta(&dir)?, file_name);
        let raw = std::fs::read(path).map_err(|_| "本地没有这份留档".to_string())?;
        let mut plain = paid::open_archive_owned(&paid_dir, raw)
            .map_err(|e| format!("留档解密失败: {e:#}"))?;
        if kind == "preview_frame" {
            let mut zip = zip::ZipArchive::new(std::io::Cursor::new(plain))
                .map_err(|e| format!("读取首帧失败: {e}"))?;
            let frame = zip.by_name("f000.png").map_err(|e| format!("首帧不存在: {e}"))?;
            plain = Vec::new();
            frame.take(MAX_TEMP_PNG as u64 + 1).read_to_end(&mut plain).map_err(|e| e.to_string())?;
            if plain.len() > MAX_TEMP_PNG || png_size(&plain).is_none() {
                return Err("首帧无效".to_string());
            }
        }
        Ok(json!({
            "kind": kind,
            "size": plain.len(),
            "data_b64": base64::engine::general_purpose::STANDARD.encode(plain),
        }))
    })
    .await
    .map_err(|e| format!("读取留档失败: {e}"))?
}

#[tauri::command]
pub async fn video_project_recovery_available(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    project_id: String,
) -> Result<bool, String> {
    let dir = project_dir(&state, &project_id)?;
    let meta = read_meta(&dir)?;
    Ok(meta["watchface_id"].as_str()
        .is_some_and(|id| crate::bridge::replacement_backup(&app, &addr, id).is_some()))
}

/// 在 Rust 侧直接解密成品 `.bin` 并安装到设备（不经 JS 中转明文）。
#[tauri::command]
pub async fn video_project_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    project_id: String,
    job_id: Option<String>,
    recover_previous: Option<bool>,
) -> Result<String, String> {
    crate::diag::trace::run("install_video", serde_json::json!({"recover_previous": recover_previous == Some(true)}), async {
        crate::diag::set_context("install", serde_json::json!({"source": "video", "phase": "read_video_project"}));
        crate::diag::trace::stage("read_video_project", Value::Null);
        let paid_dir = paid::paid_dir(&app_data(&state)?);
        let dir = project_dir(&state, &project_id)?;
        let recovery_app = app.clone();
        let recovery_addr = addr.clone();
        let (bytes, ext) = tauri::async_runtime::spawn_blocking(move || {
            if recover_previous == Some(true) {
                let meta = read_meta(&dir)?;
                let id = meta["watchface_id"].as_str().ok_or_else(|| "作品没有可恢复的旧版".to_string())?;
                return crate::bridge::read_replacement_backup(&recovery_app, &recovery_addr, id);
            }
            read_current_bin(&dir, &paid_dir, job_id.as_deref()).map(|bytes| (bytes, "bin".to_string()))
        })
        .await
        .map_err(|e| format!("读取成品失败: {e}"))?
        .inspect_err(|_| crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}")))?;
        // 视频作品的成品 .bin 也走同一条安装通道：留下作品 id，失败时才对得上是哪一支
        crate::diag::set_context(
            "install",
            serde_json::json!({
                "source": "video",
                "project_id": &project_id,
                "bytes": bytes.len(),
                "mb": bytes.len() / 1_048_576,
            }),
        );
        crate::bridge::install_file_bytes_with_recovery(&app, &addr, bytes, ext, None, true)
            .await
            .map(|_| "安装完成".to_string())
    }).await
}

#[tauri::command]
pub async fn video_project_clear(
    state: tauri::State<'_, AppState>,
    project_id: String,
    kinds: Vec<String>,
) -> Result<Value, String> {
    let dir = project_dir(&state, &project_id)?;
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let _guard = PROJECT_META.lock();
    clear_project_files(&dir, &project_id, &kinds)
}

fn clear_project_files(dir: &Path, project_id: &str, kinds: &[String]) -> Result<Value, String> {
    let mut meta = read_meta(dir)?;
    let mut clear_bin = false;
    for k in kinds {
        let file = match k.as_str() {
            "video" => "video.enc",
            "frames" => "frames.enc",
            "bg" => "bg.enc",
            "bg_photo" => "bg_photo.enc",
            "bin" => {
                clear_bin = true;
                continue;
            }
            _ => continue,
        };
        remove_if_present(&archive_path(dir, &meta, file))?;
    }
    if clear_bin {
        remove_if_present(&dir.join("bin.enc"))?;
        crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
        if let Some(obj) = meta.as_object_mut() {
            obj.insert("job_status".into(), json!("cleared"));
        }
        touch(&mut meta);
        write_meta(dir, &meta)?;
    }
    Ok(summary(dir, &meta))
}

fn remove_if_present(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("部分文件未能清理，请稍后重试".into()),
    }
}

#[tauri::command]
pub async fn video_project_delete(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<(), String> {
    let dir = project_dir(&state, &project_id)?;
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let meta = read_meta(&dir)?;
    delete_project_jobs(&state, &meta).await?;
    let _guard = PROJECT_META.lock();
    remove_project(&dir)?;
    crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    if let Ok(tmp) = temp_project_dir(&state, &project_id) {
        let _ = std::fs::remove_dir_all(tmp);
    }
    Ok(())
}

fn remove_project(dir: &Path) -> Result<(), String> {
    std::fs::remove_dir_all(dir).map_err(|e| format!("删除项目失败: {e}"))?;
    maintain_overview(dir, None);
    Ok(())
}

#[tauri::command]
pub async fn video_project_update_meta(
    state: tauri::State<'_, AppState>,
    project_id: String,
    patch_json: String,
    preview_guard: Option<Value>,
) -> Result<Value, String> {
    let dir = project_dir(&state, &project_id)?;
    let _guard = PROJECT_META.lock();
    let mut meta = read_meta(&dir)?;
    let was_ready = bin_ready(&dir, &meta);
    let patch: Value =
        serde_json::from_str(&patch_json).map_err(|e| format!("参数损坏: {e}"))?;
    if let Some(guard) = preview_guard {
        if meta["editor_preview_b64"].is_string() || meta["draft_changed"] == true
            || meta["job_id"] != guard["job_id"] || meta["slot_picks"] != guard["slot_picks"]
        {
            return Ok(summary(&dir, &meta));
        }
        if let Some(preview) = patch["editor_preview_b64"].as_str() {
            meta["editor_preview_b64"] = json!(preview);
        }
    } else {
        if let (Some(dst), Some(src)) = (meta.as_object_mut(), patch.as_object()) {
            dst.extend(src.clone());
            dst.insert("draft_revision".into(), json!(new_request_id()));
        }
        touch(&mut meta);
    }
    write_meta(&dir, &meta)?;
    if was_ready && !bin_ready(&dir, &meta) {
        crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    }
    Ok(summary(&dir, &meta))
}

/// 保存/清除项目底图原始照片（加密存为 bg_photo.enc，供再次编辑恢复）。
#[tauri::command]
pub async fn video_bg_photo_put(
    state: tauri::State<'_, AppState>,
    project_id: String,
    photo_b64: Option<String>,
) -> Result<Value, String> {
    let dir = project_dir(&state, &project_id)?;
    let _guard = PROJECT_META.lock();
    let mut meta = read_meta(&dir)?;
    let dst = dir.join("bg_photo.enc");
    if let Some(b) = photo_b64.filter(|s| !s.trim().is_empty()) {
        let raw = b64d(&b)?;
        if raw.len() > 16 * 1024 * 1024 {
            return Err("底图照片过大，请换一张再试".into());
        }
        let dims = image::ImageReader::new(std::io::Cursor::new(&raw))
            .with_guessed_format()
            .map_err(|e| format!("照片读不出来: {e}"))?
            .into_dimensions()
            .map_err(|e| format!("照片解码失败: {e}"))?;
        if dims.0 as u64 * dims.1 as u64 > 24_000_000 {
            return Err("照片像素过大，请换一张再试".into());
        }
        let sealed = paid::seal_archive(&paid::paid_dir(&app_data(&state)?), &raw)
            .map_err(|e| e.to_string())?;
        paid::atomic_write(&dst, &sealed).map_err(|e| format!("保存底图照片失败: {e}"))?;
        meta["bg_photo_revision"] = json!(paid::sha256_hex(&raw));
    } else {
        let _ = std::fs::remove_file(&dst);
        meta["bg_photo_revision"] = Value::Null;
    }
    meta["draft_revision"] = json!(new_request_id());
    write_meta(&dir, &meta)?;
    Ok(summary(&dir, &meta))
}

/// 用壁纸生成器引擎把底图（照片 + 模糊/压暗/旋转/翻转，或纯色）合成为整画布 PNG 并加密落盘 `bg.enc`。
#[tauri::command]
pub async fn video_compose_bg(
    state: tauri::State<'_, AppState>,
    project_id: String,
    canvas_w: u32,
    canvas_h: u32,
    photo_b64: Option<String>,
    params_json: String,
    request_id: Option<String>,
) -> Result<Value, String> {
    use crate::wallpaper_gen as wgen;
    if canvas_w < 16 || canvas_h < 16 || canvas_w > 4096 || canvas_h > 4096 {
        return Err(format!("画布尺寸异常: {canvas_w}x{canvas_h}"));
    }
    let dir = project_dir(&state, &project_id)?;
    let params: wgen::GenParams =
        serde_json::from_str(&params_json).map_err(|e| format!("底图参数损坏: {e}"))?;
    let paid_dir = paid::paid_dir(&app_data(&state)?);

    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let dst = match request_id {
        Some(id) => submission_dir(&state, &project_id, &id)?.join("bg.enc"),
        None => dir.join("bg.enc"),
    };
    tauri::async_runtime::spawn_blocking(move || {
    let decoded_photo: Option<(Vec<u8>, u32, u32)> = if params.fill.is_some() {
        None
    } else {
        let raw = if let Some(b) = photo_b64.filter(|s| !s.trim().is_empty()) {
            b64d(&b)?
        } else {
            let enc = std::fs::read(dir.join("bg_photo.enc"))
                .map_err(|_| "请先选择底图照片或纯色".to_string())?;
            paid::open_archive(&paid_dir, &enc)
                .map_err(|e| format!("读取底图照片失败: {e:#}"))?
        };
        let dims = image::ImageReader::new(std::io::Cursor::new(&raw))
            .with_guessed_format()
            .map_err(|e| format!("底图照片读不出来: {e}"))?
            .into_dimensions()
            .map_err(|e| format!("底图照片解码失败: {e}"))?;
        if dims.0 as u64 * dims.1 as u64 > 24_000_000 {
            return Err("底图照片太大了，请换一张再试".into());
        }
        let im = image::load_from_memory(&raw).map_err(|e| format!("底图照片解码失败: {e}"))?;
        let rgba = im.to_rgba8();
        let (w, h) = rgba.dimensions();
        Some((rgba.into_raw(), w, h))
    };

    let cfg = wgen::GenConfig {
        frame_behind_photo: false,
        version: 1,
        canvas: wgen::GenCanvas {
            w: canvas_w,
            h: canvas_h,
            radius: 0.0,
        },
        photos: vec![wgen::GenPhoto {
            id: "bg".into(),
            label: "背景".into(),
            base: "canvas".into(),
            controls: wgen::GenControls::default(),
        }],
        frame: None,
        solid_colors: vec![],
    };

    let inputs = vec![wgen::PhotoInput {
        rgba: decoded_photo.as_ref().map(|(d, w, h)| (d.as_slice(), *w, *h)),
        params,
    }];
    let (rgba, w, h) = wgen::compose(&cfg, &inputs, None)
        .map_err(|e| format!("底图合成失败: {e:#}"))?;
    let png_b64 = crate::watchface_bin::encode_png_pub(&rgba, w, h)
        .map_err(|e| format!("底图编码失败: {e:#}"))?;
    let png_bytes = b64d(&png_b64)?;
    let size = png_bytes.len();
    let sealed = paid::seal_archive_owned(&paid_dir, png_bytes).map_err(|e| e.to_string())?;
    paid::atomic_write(&dst, &sealed).map_err(|e| format!("保存底图成品失败: {e}"))?;
    Ok(json!({ "ok": true, "size": size }))
    }).await.map_err(|e| format!("底图合成任务失败: {e}"))?
}

// ---------------------------------------------------------------- 提交快照与抽帧

fn new_request_id() -> String {
    hex::encode(rand::random::<[u8; 16]>())
}

#[derive(Deserialize, Serialize)]
struct Submission {
    id: String,
    account: String,
    snapshot: Value,
    source_revision: Value,
    bg_photo_revision: Value,
    draft_revision: Value,
    watchface_id: Option<String>,
    ready: bool,
    #[serde(default)]
    rejected: bool,
    preview: Option<String>,
}

fn pending_submission(meta: &Value) -> Result<Option<Submission>, String> {
    serde_json::from_value(meta["pending_submission"].clone())
        .map_err(|e| format!("读取待提交作品失败: {e}"))
}

fn round_dir(dir: &Path, id: &str) -> Result<PathBuf, String> {
    safe_id(id)?;
    Ok(dir.join("submissions").join(id))
}

fn submission_dir(state: &AppState, project_id: &str, id: &str) -> Result<PathBuf, String> {
    let dir = project_dir(state, project_id)?;
    let pending = pending_submission(&read_meta(&dir)?)?;
    if !pending.is_some_and(|p| p.id == id && !p.ready) {
        return Err("抽帧轮次已结束，请重新打开作品".into());
    }
    round_dir(&dir, id)
}

fn prepare_submission(meta: &mut Value, account: &str, snapshot: Value) -> Result<(Submission, Option<String>), String> {
    let pending = pending_submission(meta)?;
    if let Some(p) = pending.as_ref() {
        if p.account == account && p.snapshot == snapshot
            && p.source_revision == meta["source_revision"] && p.bg_photo_revision == meta["bg_photo_revision"]
        {
            return Ok((serde_json::from_value(meta["pending_submission"].clone()).map_err(|e| e.to_string())?, None));
        }
        if p.ready && !p.rejected {
            return Err(VideoError::local("PENDING_SUBMISSION",
                "这个作品还有一笔待确认的提交，请在作品详情恢复上次提交").ipc());
        }
    }
    let submission = Submission {
        id: new_request_id(),
        account: account.to_owned(),
        snapshot,
        source_revision: meta["source_revision"].clone(),
        bg_photo_revision: meta["bg_photo_revision"].clone(),
        draft_revision: meta["draft_revision"].clone(),
        watchface_id: meta["watchface_id"].as_str().filter(|id| !id.is_empty()).map(str::to_owned),
        ready: false,
        rejected: false,
        preview: None,
    };
    meta["pending_submission"] = json!(&submission);
    Ok((submission, pending.map(|p| p.id)))
}

/// 网络请求之前保存完整快照。相同输入重复进入时复用请求 ID 和已准备好的密文。
#[tauri::command]
pub async fn video_job_prepare(
    state: tauri::State<'_, AppState>,
    project_id: String,
    snapshot: Value,
) -> Result<Value, String> {
    let account = video_account(&state).await?;
    let dir = project_dir(&state, &project_id)?;
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let (submission, replaced) = {
        let _guard = PROJECT_META.lock();
        let mut meta = read_meta(&dir)?;
        let result = prepare_submission(&mut meta, &account.id, snapshot)?;
        write_meta(&dir, &meta)?;
        result
    };
    std::fs::create_dir_all(round_dir(&dir, &submission.id)?)
        .map_err(|e| format!("创建抽帧目录失败: {e}"))?;
    if let Some(id) = replaced {
        let _ = std::fs::remove_dir_all(round_dir(&dir, &id)?);
    }
    Ok(json!({"request_id": submission.id, "ready": submission.ready}))
}

#[tauri::command]
pub async fn video_frame_reset(
    state: tauri::State<'_, AppState>,
    project_id: String,
    request_id: String,
) -> Result<(), String> {
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let dir = submission_dir(&state, &project_id, &request_id)?.join("frames");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时帧目录失败: {e}"))
}

#[tauri::command]
pub async fn video_frame_put(
    state: tauri::State<'_, AppState>,
    project_id: String,
    request_id: String,
    start_index: usize,
    frames_b64: Vec<String>,
) -> Result<usize, String> {
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let dir = submission_dir(&state, &project_id, &request_id)?.join("frames");
    let pdir = project_dir(&state, &project_id)?;
    let meta = read_meta(&pdir)?;
    let snapshot = &meta["pending_submission"]["snapshot"];
    let fw = snapshot["sprite_w"].as_u64().unwrap_or(0) as u32;
    let fh = snapshot["sprite_h"].as_u64().unwrap_or(0) as u32;
    let paid_dir = paid::paid_dir(&app_data(&state)?);
    if start_index >= MAX_FRAMES || frames_b64.len() > MAX_FRAMES - start_index {
        return Err(format!("帧数超过 {MAX_FRAMES} 上限"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let count = frames_b64.len();
        for (i, s) in frames_b64.into_iter().enumerate() {
            let bytes = b64d(&s)?;
            if bytes.len() > MAX_TEMP_PNG {
                return Err("单帧图片过大".into());
            }
            let (w, h) = png_size(&bytes).ok_or_else(|| "帧不是有效 PNG".to_string())?;
            if (w, h) != (fw, fh) {
                return Err(format!("帧尺寸 {w}×{h} 与模板 {fw}×{fh} 不一致"));
            }
            let sealed = paid::seal_archive_owned(&paid_dir, bytes).map_err(|e| e.to_string())?;
            let idx = start_index + i;
            std::fs::write(dir.join(format!("f{idx:03}.png.enc")), sealed)
                .map_err(|e| format!("写入帧失败: {e}"))?;
        }
        Ok(start_index + count)
    }).await.map_err(|e| format!("抽帧落盘失败: {e}"))?
}

fn pack_frames(round: &Path, paid_dir: &Path, count: usize, cw: u32, ch: u32) -> Result<(), String> {
    let opts = zip::write::FileOptions::default()
        .compression_method(zip::CompressionMethod::Stored).unix_permissions(0o644);
    let mut zip_size = 22;
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..count {
        let frame = round.join("frames").join(format!("f{i:03}.png.enc"));
        let sealed = std::fs::read(frame).map_err(|e| format!("读取第 {} 帧失败: {e}", i + 1))?;
        let bytes = paid::open_archive_owned(paid_dir, sealed).map_err(|e| format!("帧解密失败: {e:#}"))?;
        zip_size += bytes.len() + 92; // local header + central directory + 文件名
        if zip_size > MAX_FRAMES_ZIP {
            return Err("帧包超过 80MB，请减少帧数或缩短素材后重试".into());
        }
        if zip_size / 2 + 1024 * 1024 > max_bin_for_canvas(cw, ch) {
            return Err("预计成品会超过本机型上限，请把流畅度调低一档，或缩短素材后重试。".into());
        }
        writer.start_file(format!("f{i:03}.png"), opts).map_err(|e| format!("打包帧失败: {e}"))?;
        writer.write_all(&bytes).map_err(|e| format!("打包帧失败: {e}"))?;
    }
    let zip = writer.finish().map_err(|e| format!("打包帧失败: {e}"))?.into_inner();
    let sealed = paid::seal_archive_owned(paid_dir, zip).map_err(|e| e.to_string())?;
    paid::atomic_write(&round.join("frames.enc"), &sealed).map_err(|e| format!("保存帧包失败: {e}"))
}

fn apply_receipt(meta: &mut Value, submission: &Submission, job: &Value) -> Result<(), String> {
    let id = job["id"].as_str().filter(|id| safe_id(id).is_ok())
        .ok_or_else(|| "服务端未返回有效任务 ID，请在作品详情恢复上次提交".to_string())?;
    if !matches!(job["status"].as_str(), Some("queued" | "running" | "done" | "failed")) {
        return Err("服务端未返回有效任务状态，请在作品详情恢复上次提交".into());
    }
    let same_draft = submission.draft_revision == meta["draft_revision"];
    // 首次重做旧作品时，把无标记的 bin 明确归到其上一份任务。
    if meta["bin_job_id"].is_null() && meta["bin_job_id_required"] != true {
        meta["bin_job_id"] = meta["job_id"].clone();
    }
    if same_draft {
        let obj = meta.as_object_mut().ok_or_else(|| "作品元数据损坏".to_string())?;
        if let Some(snapshot) = submission.snapshot.as_object() {
            obj.extend(snapshot.clone());
        }
        meta["draft_changed"] = json!(false);
        meta["editor_preview_b64"] = json!(&submission.preview);
    }
    meta["job_slot_picks"] = submission.snapshot["slot_picks"].clone();
    meta["job_canvas_w"] = submission.snapshot["canvas_w"].clone();
    meta["job_canvas_h"] = submission.snapshot["canvas_h"].clone();
    meta["job_archive_request_id"] = json!(&submission.id);
    meta["bin_job_id_required"] = json!(true);
    meta["job_id"] = json!(id);
    meta["job_account"] = json!(&submission.account);
    if !meta["cloud_job_accounts"].is_object() {
        meta["cloud_job_accounts"] = json!({});
    }
    meta["cloud_job_accounts"][id] = json!(&submission.account);
    meta["job_created_at"] = job["created_at"].clone();
    update_job_meta(meta, job);
    meta["watchface_id"] = job["watchface_id"].clone();
    for (key, value) in [("cloud_job_ids", id), ("watchface_ids", job["watchface_id"].as_str().unwrap_or_default())] {
        let mut ids = meta[key].as_array().cloned().unwrap_or_default();
        if !value.is_empty() && !ids.iter().any(|v| v == value) {
            ids.push(json!(value));
        }
        meta[key] = json!(ids);
    }
    meta.as_object_mut().unwrap().remove("pending_submission");
    touch(meta);
    Ok(())
}

#[tauri::command]
pub async fn video_job_create(
    state: tauri::State<'_, AppState>,
    project_id: String,
    request_id: Option<String>,
    editor_preview_b64: Option<String>,
) -> Result<Value, String> {
    let account = video_account(&state).await?;
    let pdir = project_dir(&state, &project_id)?;
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let mut pending = pending_submission(&read_meta(&pdir)?)?
        .ok_or_else(|| "这个作品没有待确认的提交".to_string())?;
    if request_id.as_ref().is_some_and(|id| *id != pending.id) {
        return Err("提交轮次已变化，请重新打开作品".into());
    }
    if pending.account != account.id {
        return Err(VideoError::local("ACCOUNT_MISMATCH", "请切换回上次提交时使用的账号").ipc());
    }
    if !pending.ready && request_id.is_none() {
        return Err("抽帧尚未完成，请回到编辑页重新生成".into());
    }
    let snapshot = &pending.snapshot;
    let count = snapshot["frame_count"].as_u64().unwrap_or(0) as usize;
    let fps = snapshot["fps"].as_f64().unwrap_or(0.0);
    if !(1..=MAX_FRAMES).contains(&count) {
        return Err(format!("帧数需在 1~{MAX_FRAMES}"));
    }
    if !(1.0..=60.0).contains(&fps) {
        return Err("帧率需在 1~60".into());
    }
    if count as f64 / fps > 5.001 {
        return Err("素材时长不能超过 5 秒".into());
    }
    let mode = if snapshot["mode"] == "once" { "once" } else { "loop" };
    let style_id = snapshot["style_id"].as_str().filter(|s| !s.is_empty())
        .ok_or_else(|| "缺少模板样式".to_string())?.to_owned();
    let frame_color = snapshot["frame_color"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    if frame_color.as_ref().is_some_and(|c| c.len() > 8 || !c.bytes().all(|ch| ch.is_ascii_digit())) {
        return Err("相框颜色非法".into());
    }
    let cw = snapshot["canvas_w"].as_u64().unwrap_or(0) as u32;
    let ch = snapshot["canvas_h"].as_u64().unwrap_or(0) as u32;
    let dual = snapshot["has_slot"] == true;
    let round = round_dir(&pdir, &pending.id)?;
    let paid_dir = paid::paid_dir(&app_data(&state)?);
    let round_files = round.clone();
    let ready = pending.ready;
    let (zip, bg) = tauri::async_runtime::spawn_blocking(move || {
        if !ready {
            pack_frames(&round_files, &paid_dir, count, cw, ch)?;
        }
        let zip = std::fs::read(round_files.join("frames.enc")).map_err(|e| format!("读取帧包失败: {e}"))?;
        let zip = paid::open_archive_owned(&paid_dir, zip).map_err(|e| format!("帧包解密失败: {e:#}"))?;
        let bg = if dual {
            let enc = std::fs::read(round_files.join("bg.enc")).map_err(|e| format!("读取底图失败: {e}"))?;
            let bytes = paid::open_archive_owned(&paid_dir, enc).map_err(|e| format!("底图解密失败: {e:#}"))?;
            if png_size(&bytes) != Some((cw, ch)) {
                return Err("底图尺寸与画布不一致".into());
            }
            Some(bytes)
        } else {
            None
        };
        Ok::<_, String>((zip, bg))
    }).await.map_err(|e| format!("准备上传帧包失败: {e}"))??;
    // ready 标记和完整快照先于网络写入。上传或回执落盘失败时可原样重试。
    if !pending.ready {
        pending.preview = editor_preview_b64.filter(|s| !s.is_empty());
        pending.ready = true;
        let _guard = PROJECT_META.lock();
        let mut meta = read_meta(&pdir)?;
        meta["pending_submission"] = json!(&pending);
        write_meta(&pdir, &meta)?;
    }
    let _ = std::fs::remove_dir_all(round.join("frames"));
    let (_, _, device_pub) = paid::device_identity(&state).map_err(|e| format!("读取设备密钥失败: {e}"))?;
    let mut form = reqwest::multipart::Form::new()
        .text("style_id", style_id)
        .text("count", count.to_string())
        .text("fps", fps.to_string())
        .text("mode", mode.to_owned())
        .text("device_pubkey", device_pub);
    if let Some(wid) = &pending.watchface_id {
        form = form.text("watchface_id", wid.clone());
    }
    if let Some(c) = frame_color {
        form = form.text("frame_color", c);
    }
    if let Some(bg) = bg {
        form = form.part("bg_image", reqwest::multipart::Part::bytes(bg)
            .file_name("bg.png").mime_str("image/png").map_err(|e| e.to_string())?);
    }
    let form = form.part("file", reqwest::multipart::Part::bytes(zip)
        .file_name("frames.zip").mime_str("application/zip").map_err(|e| e.to_string())?);
    let resp = http_long()?
        .post(format!("{}/v1/video/jobs", account.base.trim_end_matches('/')))
        .bearer_auth(&account.token)
        .header("X-Client-Request-Id", &pending.id)
        .multipart(form)
        .send()
        .await
        .map_err(|e| VideoError::local("NETWORK", format!("上传帧包失败: {e}")).ipc())?;
    let result = match json_or_err(resp).await {
        Ok(result) => result,
        Err(error) => {
            if matches!(error.status, Some(400 | 403 | 413 | 422 | 429))
                || matches!(error.code(), Some("TEMPLATE_ERROR" | "QUOTA_EXCEEDED"))
            {
                let _guard = PROJECT_META.lock();
                let mut meta = read_meta(&pdir)?;
                meta["pending_submission"]["rejected"] = json!(true);
                if let Err(e) = write_meta(&pdir, &meta) {
                    log::warn!("保存提交被拒状态失败: {e}");
                }
            }
            return Err(error.ipc());
        }
    };
    let previous = {
        let _guard = PROJECT_META.lock();
        let mut meta = read_meta(&pdir)?;
        let previous = meta["job_archive_request_id"].as_str().map(str::to_owned);
        apply_receipt(&mut meta, &pending, &result["job"])?;
        write_meta(&pdir, &meta).map_err(|e| VideoError::local("PENDING_SUBMISSION",
            format!("已收到任务回执，本机保存失败。请在作品详情恢复上次提交（{e}）")).ipc())?;
        let _ = std::fs::remove_file(pdir.join("preview.png"));
        let _ = std::fs::remove_file(pdir.join("preview.bad"));
        previous
    };
    if let Some(id) = previous.filter(|id| id != &pending.id) {
        if let Ok(previous) = round_dir(&pdir, &id) {
            let _ = std::fs::remove_dir_all(previous);
        }
    } else {
        let _ = std::fs::remove_file(pdir.join("frames.enc"));
        let _ = std::fs::remove_file(pdir.join("bg.enc"));
    }
    crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    Ok(result)
}

#[tauri::command]
pub async fn video_job_status(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_job_id: Option<String>,
) -> Result<Value, String> {
    let pdir = project_dir(&state, &project_id)?;
    let old_meta = read_meta(&pdir)?;
    let job_id = old_meta["job_id"].as_str().filter(|s| !s.is_empty())
        .ok_or_else(|| "这个项目还没有提交过任务".to_string())?;
    safe_id(job_id)?;
    if expected_job_id.as_deref().is_some_and(|expected| expected != job_id) {
        return Err("作品任务已变化，请刷新后再试".into());
    }
    let account = video_account(&state).await?;
    check_owner(&old_meta, &account).map_err(VideoError::ipc)?;
    let resp = paid::http().map_err(|e| e.to_string())?
        .get(format!("{}/v1/video/jobs/{job_id}", account.base.trim_end_matches('/')))
        .bearer_auth(&account.token)
        .send().await
        .map_err(|e| VideoError::local("NETWORK", format!("查询任务失败: {e}")).ipc())?;
    let mut result = match json_or_err(resp).await {
        Ok(v) => v,
        Err(error) => {
            persist_download_error(&pdir, job_id, &account, &error)?;
            return Err(error.ipc());
        }
    };
    let _guard = PROJECT_META.lock();
    let mut meta = current_job_meta(&pdir, job_id)?;
    check_owner(&meta, &account).map_err(VideoError::ipc)?;
    let job = &mut result["job"];
    if job["id"] != job_id {
        return Err("服务端返回了其他任务，请重试".into());
    }
    if matches!(meta["job_status"].as_str(), Some("done" | "failed" | "expired"))
        && matches!(job["status"].as_str(), Some("queued" | "running"))
        && job["error_code"] != "EXPIRED"
    {
        job["status"] = meta["job_status"].clone();
        job["error"] = meta["job_error"].clone();
        job["error_code"] = meta["job_error_code"].clone();
        job["result_size"] = meta["result_size"].clone();
        return Ok(result);
    }
    update_job_meta(&mut meta, job);
    if bin_ready(&pdir, &meta) && meta["job_status"] == "expired" {
        meta["job_status"] = json!("done");
    }
    job["status"] = meta["job_status"].clone();
    meta["job_account"] = json!(&account.id);
    write_meta(&pdir, &meta)?;
    Ok(result)
}

fn update_job_meta(meta: &mut Value, job: &Value) {
    meta["job_status"] = if job["error_code"] == "EXPIRED" { json!("expired") } else { job["status"].clone() };
    meta["job_error"] = job["error"].clone();
    meta["job_error_code"] = job["error_code"].clone();
    meta["job_error_http_status"] = Value::Null;
    meta["job_error_message"] = Value::Null;
    meta["result_size"] = job["result_size"].clone();
}

fn terminal_job_error(meta: &Value, account: &VideoAccount, error: &VideoError) -> Option<&'static str> {
    // 相同的 404 也可能来自另一个账号，旧版本没有归属的项目要等一次成功查询再补记。
    if meta["job_account"].as_str() != Some(account.id.as_str()) {
        return None;
    }
    match error.code() {
        Some("EXPIRED") => Some("expired"),
        Some("EXPORT_FAILED" | "TEMPLATE_ERROR" | "TIMEOUT") => Some("failed"),
        _ => None,
    }
}

fn persist_download_error(dir: &Path, job_id: &str, account: &VideoAccount, error: &VideoError) -> Result<(), String> {
    let _guard = PROJECT_META.lock();
    let mut meta = current_job_meta(dir, job_id)?;
    if let Some(status) = terminal_job_error(&meta, account, error) {
        if !bin_ready(dir, &meta) {
            meta["job_status"] = json!(status);
        }
        meta["job_error"] = json!(&error.error);
        meta["job_error_code"] = json!(&error.error_code);
        meta["job_error_message"] = json!(&error.message);
        meta["job_error_http_status"] = json!(error.status);
        write_meta(dir, &meta).map_err(|e| log::warn!("保存任务终态失败: {e}")).ok();
    }
    Ok(())
}

/// 同一个项目同一时刻只允许一个下载在跑。
///
/// 轮询、历史页回前台、安装按钮三处都会调 `video_job_fetch`；以前它们会各发一份
/// 25MB 的整包请求（2026-11-21 17:10 服务端被压到 load 66 的直接成因）。
#[derive(Clone, Copy, Eq, Hash, PartialEq)]
enum ProjectOperation {
    Download,
    Write,
}

fn project_lock(project_id: &str, operation: ProjectOperation) -> Arc<tokio::sync::Mutex<()>> {
    type Locks = HashMap<(String, ProjectOperation), Arc<tokio::sync::Mutex<()>>>;
    static LOCKS: OnceLock<StdMutex<Locks>> = OnceLock::new();
    let map = LOCKS.get_or_init(|| StdMutex::new(HashMap::new()));
    let mut g = map.lock().unwrap_or_else(|e| e.into_inner());
    g.entry((project_id.to_string(), operation))
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone()
}

/// 已下载的成品必须属于当前任务。允许从没有任务标记的旧已完成作品安装。
fn bin_ready(dir: &Path, meta: &Value) -> bool {
    dir.join("bin.enc").is_file() && bin_matches_job(meta)
}

fn bin_matches_job(meta: &Value) -> bool {
    if matches!(meta["job_status"].as_str(), Some("cleared" | "deleted")) {
        return false;
    }
    match meta["bin_job_id"].as_str() {
        Some(id) => meta["job_id"].as_str() == Some(id),
        None => meta["bin_job_id_required"] != true
            && (meta["job_id"].as_str().is_none_or(str::is_empty) || meta["job_status"] == "done"),
    }
}

fn current_job_meta(dir: &Path, job_id: &str) -> Result<Value, String> {
    let meta = read_meta(dir)?;
    if meta["job_id"].as_str() != Some(job_id) || meta["job_status"] == "cleared" || meta["job_status"] == "deleted" {
        return Err("作品任务已变化，请刷新后再试".into());
    }
    Ok(meta)
}

/// 服务端 `/download` 响应头里的解密参数。
struct DlHead {
    size: u64,
    sha256: String,
    cipher_sha256: Option<String>,
    file_nonce: String,
    key_wrap: Value,
}

fn part_etag(part: &Path) -> PathBuf {
    part.with_extension("part.etag")
}

fn part_generation(part: &Path) -> PathBuf {
    part.with_extension("part.gen")
}

fn strong_etag(value: &str) -> bool {
    value.len() > 2 && value.starts_with('"') && value.ends_with('"')
        && value[1..value.len() - 1].bytes().all(|b| (0x21..=0x7e).contains(&b) && b != b'"')
}

fn discard_part(part: &Path) {
    let _ = std::fs::remove_file(part);
    let _ = std::fs::remove_file(part_etag(part));
    let _ = std::fs::remove_file(part_generation(part));
}

fn cleanup_parts(dir: &Path, current: Option<&str>) {
    let keep = current.map(|id| format!("bin-{id}.part"));
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue; };
            let name_without_etag = name
                .strip_suffix(".etag")
                .or_else(|| name.strip_suffix(".gen"))
                .unwrap_or(name);
            if name_without_etag.starts_with("bin-") && name_without_etag.ends_with(".part")
                && keep.as_deref() != Some(name_without_etag)
            {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

fn download_request(client: &reqwest::Client, url: &str, token: &str, part: &Path) -> (reqwest::RequestBuilder, u64, Option<String>) {
    let req = client.get(url).bearer_auth(token)
        .header("X-Panfang-App-Version", env!("CARGO_PKG_VERSION"));
    let offset = std::fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    let etag = std::fs::read_to_string(part_etag(part)).ok().filter(|v| strong_etag(v));
    if let Some(etag) = etag.filter(|_| offset > 0) {
        (req.header(reqwest::header::RANGE, format!("bytes={offset}-"))
            .header(reqwest::header::IF_RANGE, &etag), offset, Some(etag))
    } else {
        (req, 0, None)
    }
}

fn open_download_part(part: &Path, status: reqwest::StatusCode, size: u64, offset: u64,
    requested_etag: Option<&str>, etag: &str, content_range: &str) -> Result<std::fs::File, VideoError>
{
    let opened = match status {
        reqwest::StatusCode::PARTIAL_CONTENT if offset > 0 && offset < size
            && requested_etag == Some(etag)
            && content_range == format!("bytes {offset}-{}/{size}", size - 1) =>
                std::fs::OpenOptions::new().append(true).open(part),
        reqwest::StatusCode::OK => {
            // 先移除旧版验证器，再截断。中途退出只会丢失续传机会，不会拼接两代。
            match std::fs::remove_file(part_etag(part)) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(VideoError::local("DISK", format!("清除旧续传标记失败: {e}"))),
            }
            let file = std::fs::File::create(part);
            if file.is_ok() && strong_etag(etag) {
                paid::atomic_write(&part_etag(part), etag.as_bytes())
                    .map_err(|e| VideoError::local("DISK", format!("保存续传标记失败: {e}")))?;
            }
            file
        }
        _ => {
            discard_part(part);
            return Err(VideoError::local("RESTART_DOWNLOAD", "下载版本已变化，正在从头重试"));
        }
    };
    opened.map_err(|e| VideoError::local("DISK", format!("打开临时文件失败: {e}")))
}

async fn fetch_cipher(url: &str, token: &str, part: &Path, limit: usize) -> Result<DlHead, VideoError> {
    use tokio::io::AsyncWriteExt;

    let client = http_long().map_err(|e| VideoError::local("NETWORK", e))?;
    let (req, offset, requested_etag) = download_request(&client, url, token, part);
    let mut resp = req.send().await.map_err(|e| VideoError::local("NETWORK", format!("下载连接失败: {e}")))?;
    let status = resp.status();
    if !status.is_success() {
        if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
            discard_part(part);
        }
        return Err(json_or_err(resp).await.unwrap_err());
    }
    let hdr = |k: &str| resp.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or_default();
    let head = DlHead {
        size: hdr("x-wf-size").parse().unwrap_or(0),
        sha256: hdr("x-wf-sha256").to_owned(),
        cipher_sha256: None,
        file_nonce: hdr("x-wf-file-nonce").to_owned(),
        key_wrap: json!({
            "epk": hdr("x-wf-key-epk"), "salt": hdr("x-wf-key-salt"),
            "wrap_nonce": hdr("x-wf-key-wrap-nonce"), "cipher": hdr("x-wf-key-wrap"),
        }),
    };
    if head.size <= 16 || head.size > limit as u64 + 16 {
        discard_part(part);
        return Err(VideoError::local("INVALID_RESPONSE", "服务端返回的成品大小无效"));
    }
    let file = open_download_part(part, status, head.size, offset,
        requested_etag.as_deref(), hdr("etag"), hdr("content-range"))?;
    let mut file = tokio::fs::File::from_std(file);
    let mut got = if status == reqwest::StatusCode::PARTIAL_CONTENT { offset } else { 0 };
    while let Some(chunk) = resp.chunk().await
        .map_err(|e| VideoError::local("NETWORK", format!("接收数据中断: {e}")))?
    {
        got += chunk.len() as u64;
        if got > head.size {
            drop(file);
            discard_part(part);
            return Err(VideoError::local("INVALID_RESPONSE", "下载长度超出服务端声明"));
        }
        file.write_all(&chunk).await.map_err(|e| VideoError::local("DISK", format!("写入临时文件失败: {e}")))?;
    }
    file.flush().await.map_err(|e| VideoError::local("DISK", format!("写入临时文件失败: {e}")))?;
    if got != head.size {
        return Err(VideoError::local("NETWORK", format!("下载不完整（{got}/{}），继续重试", head.size)));
    }
    Ok(head)
}

/// 服务端下载清单：新版优先从私有 OSS 取密文，解密参数不再依赖响应头。
#[derive(Debug, Deserialize)]
struct DlManifest {
    #[serde(default)]
    url: String,
    #[serde(default)]
    generation: String,
    #[serde(default)]
    cipher_size: u64,
    #[serde(default)]
    cipher_sha256: String,
    #[serde(default)]
    sha256: String,
    #[serde(default)]
    file_nonce: String,
    #[serde(default)]
    key_wrap: Value,
}

async fn fetch_manifest(
    base: &str,
    token: &str,
    job_id: &str,
    limit: usize,
) -> Result<Option<DlManifest>, VideoError> {
    let client = http_long().map_err(|e| VideoError::local("NETWORK", e))?;
    let resp = client
        .get(format!(
            "{}/v1/video/jobs/{job_id}/download-url",
            base.trim_end_matches('/')
        ))
        .header("X-Panfang-App-Version", env!("CARGO_PKG_VERSION"))
        .bearer_auth(token)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| VideoError::local("NETWORK", format!("读取下载清单失败: {e}")))?;
    if !resp.status().is_success() {
        // 旧服务端没有这个接口，或任务未就绪：走原流式下载。
        return Ok(None);
    }
    let value: Value = resp
        .json()
        .await
        .map_err(|e| VideoError::local("INVALID_RESPONSE", format!("下载清单无效: {e}")))?;
    if value["mode"].as_str() != Some("oss") {
        return Ok(None);
    }
    let manifest: DlManifest = serde_json::from_value(value)
        .map_err(|e| VideoError::local("INVALID_RESPONSE", format!("下载清单字段无效: {e}")))?;
    let valid = manifest.cipher_size > 16
        && manifest.cipher_size <= limit as u64 + 64
        && manifest.generation.len() == 32
        && manifest.generation.bytes().all(|b| b.is_ascii_hexdigit())
        && !manifest.url.is_empty()
        && !manifest.file_nonce.is_empty()
        && manifest.key_wrap["cipher"]
            .as_str()
            .is_some_and(|value| !value.is_empty());
    Ok(valid.then_some(manifest))
}

/// OSS 直链下载：清单已经给出长度和校验值，这里只负责断点续传和写盘。
async fn fetch_cipher_oss(
    url: &str,
    part: &Path,
    manifest: &DlManifest,
) -> Result<DlHead, VideoError> {
    use tokio::io::AsyncWriteExt;

    let client = http_long().map_err(|e| VideoError::local("NETWORK", e))?;
    let total = manifest.cipher_size;
    let generation_side = part_generation(part);
    let same_generation = std::fs::read_to_string(&generation_side)
        .ok()
        .is_some_and(|value| value.trim() == manifest.generation);
    let mut offset = if same_generation {
        std::fs::metadata(part)
            .map(|meta| meta.len())
            .unwrap_or(0)
            .min(total)
    } else {
        discard_part(part);
        0
    };
    let mut req = client
        .get(url)
        .timeout(std::time::Duration::from_secs(600));
    if offset > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={offset}-"));
    }
    let mut resp = req
        .send()
        .await
        .map_err(|e| VideoError::local("NETWORK", format!("下载连接失败: {e}")))?;
    let status = resp.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        discard_part(part);
        return Err(VideoError::local(
            "RESTART_DOWNLOAD",
            "下载版本已变化，正在从头重试",
        ));
    }
    if !status.is_success() {
        return Err(json_or_err(resp).await.unwrap_err());
    }
    // OSS 若忽略 Range 返回 200，必须从头覆盖，不能把两段拼在一起。
    if status == reqwest::StatusCode::OK && offset > 0 {
        discard_part(part);
        offset = 0;
    }
    if status == reqwest::StatusCode::PARTIAL_CONTENT {
        let expected = format!("bytes {offset}-{}/{total}", total - 1);
        let matches = resp
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            == Some(expected.as_str());
        if offset == 0 || !matches {
            discard_part(part);
            return Err(VideoError::local(
                "RESTART_DOWNLOAD",
                "续传位置不匹配，正在从头重试",
            ));
        }
    } else if status != reqwest::StatusCode::OK {
        discard_part(part);
        return Err(VideoError::local(
            "INVALID_RESPONSE",
            format!("下载返回了异常状态: {status}"),
        ));
    } else if let Some(length) = resp.content_length() {
        if length != total {
            discard_part(part);
            return Err(VideoError::local(
                "INVALID_RESPONSE",
                "下载长度与服务端清单不符",
            ));
        }
    }

    let file = if offset > 0 {
        std::fs::OpenOptions::new().append(true).open(part)
    } else {
        let _ = std::fs::remove_file(&generation_side);
        let file = std::fs::File::create(part);
        if file.is_ok() {
            let _ = paid::atomic_write(&generation_side, manifest.generation.as_bytes());
        }
        file
    }
    .map_err(|e| VideoError::local("DISK", format!("打开临时文件失败: {e}")))?;
    let mut file = tokio::fs::File::from_std(file);
    let mut got = offset;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| VideoError::local("NETWORK", format!("接收数据中断: {e}")))?
    {
        got += chunk.len() as u64;
        if got > total {
            drop(file);
            discard_part(part);
            return Err(VideoError::local(
                "INVALID_RESPONSE",
                "下载长度超出服务端声明",
            ));
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| VideoError::local("DISK", format!("写入临时文件失败: {e}")))?;
    }
    file.flush()
        .await
        .map_err(|e| VideoError::local("DISK", format!("写入临时文件失败: {e}")))?;
    if got != total {
        return Err(VideoError::local(
            "NETWORK",
            format!("下载不完整（{got}/{total}），继续重试"),
        ));
    }
    Ok(DlHead {
        size: total,
        sha256: manifest.sha256.clone(),
        cipher_sha256: (!manifest.cipher_sha256.is_empty())
            .then(|| manifest.cipher_sha256.clone()),
        file_nonce: manifest.file_nonce.clone(),
        key_wrap: manifest.key_wrap.clone(),
    })
}

fn verified_oss_cipher(part: &Path, want: &str) -> Result<Option<Vec<u8>>, String> {
    let bytes = std::fs::read(part).map_err(|e| format!("读取下载文件失败: {e}"))?;
    Ok(paid::sha256_hex(&bytes).eq_ignore_ascii_case(want).then_some(bytes))
}

#[tauri::command]
pub async fn video_job_fetch(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_job_id: Option<String>,
) -> Result<Value, String> {
    let pdir = project_dir(&state, &project_id)?;
    let lock = project_lock(&project_id, ProjectOperation::Download);
    let _guard = lock.lock().await;
    let meta = read_meta(&pdir)?;
    let job_id = meta["job_id"].as_str().filter(|s| !s.is_empty())
        .ok_or_else(|| "这个项目还没有提交过任务".to_string())?;
    safe_id(job_id)?;
    if expected_job_id.as_deref().is_some_and(|expected| expected != job_id) {
        return Err("作品任务已变化，请刷新后再试".into());
    }
    cleanup_parts(&pdir, Some(job_id));
    if bin_ready(&pdir, &meta) {
        return Ok(json!({ "ok": true, "cached": true }));
    }
    current_job_meta(&pdir, job_id)?;
    let account = video_account(&state).await?;
    check_owner(&meta, &account).map_err(VideoError::ipc)?;
    crate::integrity::resource_check()?;
    let old_url = format!("{}/v1/video/jobs/{job_id}/download", account.base.trim_end_matches('/'));
    let part = pdir.join(format!("bin-{job_id}.part"));
    let limit = max_bin_for_canvas(
        meta["job_canvas_w"].as_u64().or_else(|| meta["canvas_w"].as_u64()).unwrap_or(0) as u32,
        meta["job_canvas_h"].as_u64().or_else(|| meta["canvas_h"].as_u64()).unwrap_or(0) as u32,
    );
    // 新版优先走私有 OSS 直链；清单不可用、开关关闭或下载失败时回退主站流式。
    let mut head = None;
    let mut verified_cipher = None;
    let mut oss_tried = false;
    for _ in 0..2 {
        let manifest = match fetch_manifest(&account.base, &account.token, job_id, limit).await {
            Ok(Some(manifest)) => manifest,
            Ok(None) => break,
            Err(error) => {
                eprintln!("[video] 下载清单不可用，回退主站: {}", error.message);
                break;
            }
        };
        oss_tried = true;
        match fetch_cipher_oss(&manifest.url, &part, &manifest).await {
            Ok(value) => {
                if let Some(want) = value.cipher_sha256.as_deref() {
                    let path = part.clone();
                    let want = want.to_owned();
                    verified_cipher = tauri::async_runtime::spawn_blocking(move || {
                        verified_oss_cipher(&path, &want)
                    }).await.map_err(|e| format!("校验密文失败: {e}"))??;
                    if verified_cipher.is_none() {
                        // 完整但已损坏的文件不能续传，直接切换主站。
                        break;
                    }
                }
                head = Some(value);
                break;
            }
            // 签名过期或网络抖动：重新拉一次清单，带上已有进度继续。
            Err(error) => eprintln!("[video] OSS 直链下载失败，准备重试: {}", error.message),
        }
    }
    if head.is_none() && oss_tried {
        discard_part(&part);
    }
    let head = if let Some(head) = head {
        head
    } else {
        let mut attempts = 0;
        loop {
            attempts += 1;
            match fetch_cipher(&old_url, &account.token, &part, limit).await {
                Ok(head) => break head,
                Err(error) if attempts < 3 &&
                    (matches!(error.code(), Some("NETWORK" | "RESTART_DOWNLOAD"))
                        || matches!(error.status, Some(416 | 500..=599))) =>
                {
                    tokio::time::sleep(std::time::Duration::from_secs(if attempts == 1 { 2 } else { 5 })).await;
                }
                Err(error) => {
                    persist_download_error(&pdir, job_id, &account, &error)?;
                    return Err(error.ipc());
                }
            }
        }
    };
    let (secret, _, _) = paid::device_identity(&state).map_err(|e| format!("读取设备密钥失败: {e}"))?;
    let paid_dir = paid::paid_dir(&app_data(&state)?);
    let (sealed, size, sha, mut preview) = tauri::async_runtime::spawn_blocking(move || {
        let cipher = match verified_cipher {
            Some(bytes) => bytes,
            None => std::fs::read(&part).map_err(|e| format!("读取下载文件失败: {e}"))?,
        };
        let decoded = paid::unwrap_and_decrypt_owned(&secret, &head.key_wrap, &head.file_nonce, cipher);
        discard_part(&part);
        let bytes = decoded.map_err(|e| format!("解密成品失败: {e:#}"))?;
        let size = bytes.len();
        if size > limit {
            return Err("成品超出本机型上限，已拒绝保存。".into());
        }
        let sha = paid::sha256_hex(&bytes);
        if !head.sha256.is_empty() && !sha.eq_ignore_ascii_case(&head.sha256) {
            return Err("成品校验失败（内容与服务端不一致）".into());
        }
        let preview = crate::watchface_bin::inspect(&bytes).ok()
            .and_then(|s| s.preview).and_then(|p| b64d(&p.png_base64).ok());
        let sealed = paid::seal_archive_owned(&paid_dir, bytes).map_err(|e| e.to_string())?;
        Ok::<_, String>((sealed, size, sha, preview))
    }).await.map_err(|e| format!("校验成品失败: {e}"))??;
    if meta["editor_preview_b64"].as_str().is_none() {
        if let Ok(r) = paid::http().map_err(|e| e.to_string())?
            .get(format!("{}/v1/video/jobs/{job_id}/preview", account.base.trim_end_matches('/')))
            .bearer_auth(&account.token)
            .timeout(std::time::Duration::from_secs(8))
            .send().await
        {
            if r.status().is_success() {
                if let Ok(png) = r.bytes().await {
                    preview = Some(png.to_vec());
                }
            }
        }
    }
    let job_id = job_id.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let _commit = PROJECT_META.lock();
        let mut meta = current_job_meta(&pdir, &job_id)?;
        check_owner(&meta, &account).map_err(VideoError::ipc)?;
        paid::atomic_write(&pdir.join("bin.enc"), &sealed).map_err(|e| format!("保存成品失败: {e}"))?;
        if let Some(png) = preview {
            let _ = paid::atomic_write(&pdir.join("preview.png"), &png);
        }
        crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
        meta["job_status"] = json!("done");
        meta["job_account"] = json!(&account.id);
        meta["result_size"] = json!(size);
        meta["bin_job_id"] = json!(&job_id);
        meta["bin_sha256"] = json!(sha);
        touch(&mut meta);
        write_meta(&pdir, &meta)?;
        Ok(json!({ "ok": true, "size": size }))
    }).await.map_err(|e| format!("保存成品失败: {e}"))?
}

#[tauri::command]
pub async fn video_job_delete(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<Value, String> {
    let pdir = project_dir(&state, &project_id)?;
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    delete_project_jobs(&state, &read_meta(&pdir)?).await?;
    let _guard = PROJECT_META.lock();
    let mut meta = read_meta(&pdir)?;
    if let Some(obj) = meta.as_object_mut() {
        obj.insert("job_status".into(), json!("deleted"));
    }
    touch(&mut meta);
    write_meta(&pdir, &meta)?;
    crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    Ok(json!({ "ok": true }))
}

async fn delete_project_jobs(state: &AppState, meta: &Value) -> Result<(), String> {
    // 先删当前任务。当前任务仍在排队或运行时，服务端会拒绝删除。
    let mut jobs: Vec<&str> = meta["job_id"].as_str().filter(|id| !id.is_empty()).into_iter().collect();
    for id in meta["cloud_job_ids"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        if !id.is_empty() && !jobs.contains(&id) {
            jobs.push(id);
        }
    }
    if jobs.is_empty() {
        return Ok(());
    }
    let account = video_account(state).await?;
    check_owner(meta, &account).map_err(VideoError::ipc)?;
    if meta["cloud_job_accounts"].as_object().is_some_and(|accounts| accounts.values().any(|id| id != &account.id)) {
        return Err(VideoError::local("ACCOUNT_MISMATCH", "这个作品关联了其他账号的任务，请切换回原账号处理").ipc());
    }
    let http = paid::http().map_err(|e| e.to_string())?;
    for id in jobs {
        let response = http
            .delete(format!("{}/v1/video/jobs/{id}", account.base.trim_end_matches('/')))
            .bearer_auth(&account.token)
            .send()
            .await
            .map_err(|e| format!("删除云端任务失败: {e}"))?;
        if response.status() != reqwest::StatusCode::NOT_FOUND
            && json_or_err(response).await.map_err(VideoError::ipc)?["ok"] != true
        {
            return Err("云端未确认删除，请稍后重试".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod project_tests {
    use super::*;

    fn measured_overview(root: &Path) -> (Value, usize, usize) {
        OVERVIEW_BYTES.set((0, 0));
        let result = read_project_overview(root).unwrap();
        let (index, meta) = OVERVIEW_BYTES.get();
        (result, index, meta)
    }

    #[test]
    fn overview_reads_only_the_index_after_saves_job_updates_cleanup_and_deletes() {
        let root = std::env::temp_dir().join(format!("video-index-{}", rand::random::<u64>()));
        let path = root.join(OVERVIEW_FILE);
        let mut total = 0;
        for i in 0..5 {
            let dir = root.join(i.to_string());
            std::fs::create_dir_all(&dir).unwrap();
            let mut meta = json!({
                "id": i.to_string(), "updated_at": i, "job_account": "private",
                "editor_preview_b64": "A".repeat(1024 * 1024)
            });
            if i != 0 {
                meta["job_id"] = json!(format!("job-{i}"));
                meta["job_status"] = json!("running");
            }
            write_meta(&dir, &meta).unwrap();
            total += std::fs::metadata(dir.join("meta.json")).unwrap().len() as usize;
        }
        let (overview, index_bytes, meta_bytes) = measured_overview(&root);
        assert_eq!(overview["count"], 5);
        assert_eq!(overview["items"].as_array().unwrap().len(), 4);
        assert_eq!(overview["items"][0]["id"], "4");
        let index = std::fs::read_to_string(&path).unwrap();
        assert!(!index.contains("preview") && !index.contains("private"));
        assert_eq!(index_bytes, index.len());
        assert!(index_bytes > 0 && index_bytes * 1000 < total);
        assert_eq!(meta_bytes, 0);
        println!("index_bytes={index_bytes} meta_bytes={meta_bytes} total_bytes={total}");

        let dir = root.join("4");
        let mut meta = read_meta(&dir).unwrap();
        update_job_meta(&mut meta, &json!({"status":"done"}));
        meta["bin_job_id"] = json!("job-4");
        std::fs::write(dir.join("bin.enc"), b"bin").unwrap();
        write_meta(&dir, &meta).unwrap();
        let (done, _, bytes) = measured_overview(&root);
        assert_eq!(bytes, 0);
        assert_eq!(done["items"][0]["job_status"], "done");
        assert_eq!(done["items"][0]["has_bin"], true);
        std::fs::remove_file(dir.join("bin.enc")).unwrap();
        assert_eq!(measured_overview(&root).0["items"][0]["has_bin"], false);
        clear_project_files(&dir, "4", &["bin".into()]).unwrap();
        let (cleared, _, bytes) = measured_overview(&root);
        assert_eq!(bytes, 0);
        assert_eq!(cleared["items"][0]["job_status"], "cleared");
        for i in (0..5).rev() {
            remove_project(&root.join(i.to_string())).unwrap();
            assert_eq!(load_overview(&path).unwrap().len(), i);
            let (remaining, _, bytes) = measured_overview(&root);
            assert_eq!(remaining["count"], i);
            assert_eq!(bytes, 0);
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn overview_repairs_legacy_corrupt_and_externally_changed_projects_once() {
        let root = std::env::temp_dir().join(format!("video-rebuild-{}", rand::random::<u64>()));
        let path = root.join(OVERVIEW_FILE);
        let dir = root.join("old");
        let meta = dir.join("meta.json");
        std::fs::create_dir_all(&dir).unwrap();
        let original = r#"{"id":"old","job_id":"a","job_status":"queued"}"#;
        std::fs::write(&meta, original).unwrap();
        for damage in [None, Some("{"), Some("valid-json")] {
            if let Some(damage) = damage {
                let broken = if damage == "valid-json" {
                    std::fs::read_to_string(&path).unwrap().replace("queued", "failed")
                } else {
                    damage.to_owned()
                };
                std::fs::write(&path, broken).unwrap();
            }
            let (rebuilt, _, bytes) = measured_overview(&root);
            assert_eq!(bytes, original.len());
            assert_eq!(rebuilt["items"][0]["job_status"], "queued");
            assert_eq!(measured_overview(&root).2, 0);
        }
        // 同长度覆盖，单靠目录时间和文件大小无法发现。
        std::fs::write(&meta, original.replace("queued", "failed")).unwrap();
        std::fs::File::options().write(true).open(&meta).unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000)).unwrap();
        let (changed, _, bytes) = measured_overview(&root);
        assert_eq!(bytes, original.len());
        assert_eq!(changed["items"][0]["job_status"], "failed");
        let new = root.join("new");
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join("meta.json"), "{}").unwrap();
        let (added, _, bytes) = measured_overview(&root);
        assert_eq!(added["count"], 2);
        assert_eq!(bytes, 2);
        std::fs::write(&meta, "{").unwrap();
        let (partial, _, bytes) = measured_overview(&root);
        assert_eq!(partial["count"], 1);
        assert_eq!(partial["read_errors"], 1);
        assert_eq!(bytes, 1);
        assert!(!load_overview(&path).unwrap().contains_key("old"));
        std::fs::write(&meta, original).unwrap();
        let (restored, _, bytes) = measured_overview(&root);
        assert_eq!(restored["count"], 2);
        assert_eq!(restored["read_errors"], 0);
        assert_eq!(bytes, original.len());
        std::fs::remove_dir_all(dir).unwrap();
        let (removed, _, bytes) = measured_overview(&root);
        assert_eq!(removed["count"], 1);
        assert_eq!(bytes, 0);
        assert_eq!(load_overview(&path).unwrap().len(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn overview_counts_drafts_and_leaves_unreadable_legacy_bin_untouched() {
        let app = std::env::temp_dir().join(format!("video-overview-{}", rand::random::<u64>()));
        let root = app.join("video_projects");
        let old = root.join("old");
        let draft = root.join("draft");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::create_dir_all(&draft).unwrap();
        write_meta(&old, &json!({"id":"old","job_id":"job","job_status":"done","job_account":"private"})).unwrap();
        write_meta(&draft, &json!({"id":"draft","editor_preview_b64":"image"})).unwrap();
        std::fs::write(old.join("bin.enc"), b"legacy").unwrap();
        let result = read_project_list(app.clone(), true).await.unwrap();
        assert_eq!(result["count"], 2);
        assert_eq!(result["items"].as_array().unwrap().len(), 1);
        let task = &result["items"][0];
        assert_eq!(task["has_bin"], true);
        assert_eq!(task["job_status"], "done");
        assert!(task.get("preview_b64").is_none() && task.get("job_account").is_none());
        assert_eq!(std::fs::read(old.join("bin.enc")).unwrap(), b"legacy");
        assert!(!old.join("preview.bad").exists());
        std::fs::remove_dir_all(app).unwrap();
    }

    #[test]
    fn video_cleanup_does_not_claim_success_after_a_file_error() {
        let root = std::env::temp_dir().join(format!("video-clean-{}", rand::random::<u64>()));
        let dir = root.join("test");
        std::fs::create_dir_all(dir.join("bin.enc")).unwrap();
        write_meta(&dir, &json!({"job_status":"done"})).unwrap();
        assert!(clear_project_files(&dir, "test", &["bin".into()]).is_err());
        assert_eq!(read_meta(&dir).unwrap()["job_status"], "done");
        std::fs::remove_dir(dir.join("bin.enc")).unwrap();
        std::fs::write(dir.join("bin.enc"), b"sample").unwrap();
        std::fs::create_dir(dir.join("video.enc")).unwrap();
        let kinds = ["bin".into(), "video".into()];
        assert!(clear_project_files(&dir, "test", &kinds).is_err());
        assert!(dir.join("bin.enc").is_file());
        std::fs::remove_dir(dir.join("video.enc")).unwrap();
        assert_eq!(clear_project_files(&dir, "test", &kinds).unwrap()["job_status"], "cleared");
        assert!(!dir.join("bin.enc").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn corrupt_oss_cipher_is_not_accepted_for_decryption() {
        let part = std::env::temp_dir().join(format!("video-cipher-{}", rand::random::<u64>()));
        std::fs::write(&part, b"valid").unwrap();
        let want = paid::sha256_hex(b"valid");
        assert_eq!(verified_oss_cipher(&part, &want).unwrap().unwrap(), b"valid");
        std::fs::write(&part, b"wrong").unwrap();
        assert!(verified_oss_cipher(&part, &want).unwrap().is_none());
        std::fs::remove_file(part).unwrap();
    }

    #[test]
    fn old_video_bin_cannot_install_for_a_new_job_but_survives_unsent_draft() {
        let dir = std::env::temp_dir().join(format!(
            "panfang-video-job-test-{}-{}",
            std::process::id(),
            rand::random::<u32>()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("bin.enc"), b"old bin").unwrap();
        let mut meta = json!({"job_id": "old", "job_status": "done"});
        assert!(bin_ready(&dir, &meta));
        meta["bin_job_id_required"] = json!(true);
        assert!(!bin_ready(&dir, &meta));
        meta["bin_job_id"] = json!("old");
        meta["job_id"] = json!("new");
        assert!(!bin_ready(&dir, &meta));
        meta["bin_job_id"] = json!("new");
        assert!(bin_ready(&dir, &meta));
        // 草稿修改但新任务尚未提交受理前，旧成品仍保留可安装
        meta["draft_changed"] = json!(true);
        assert!(bin_ready(&dir, &meta));
        meta["job_status"] = json!("cleared");
        assert!(!bin_ready(&dir, &meta));
        std::fs::remove_file(dir.join("bin.enc")).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn strong_etag_rejects_weak_or_malformed_values() {
        assert!(strong_etag("\"abc-123\""));
        assert!(!strong_etag("W/\"abc-123\""));
        assert!(!strong_etag("abc-123"));
        assert!(!strong_etag("\"\""));
        assert!(!strong_etag("\"a b\""));
    }
}
