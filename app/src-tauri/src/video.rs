//! 视频表盘（动态表盘）客户端：
//! - 模板列表 / 任务提交 / 状态轮询 / 成品下载（全部走本机登录态，JS 不接触令牌）
//! - 手机端抽好的 PNG 帧先落到临时目录，提交时原生打成 zip 上传，避免 WebView 里做 zip
//! - 本地留档三件套（视频 / 帧包 / 成品）全部用设备密钥加密（`paid::seal_archive`），
//!   与付费表盘留档同一套 WFENC1 格式，只有本机能解开。
//!
//! 约束：成品体积按画布分档（432×514 35MB / 336×480 与 212×520 30MB / 其余 25MB）、
//! 播放时长 = 帧数 / fps ≤ 5 秒（服务端与 worker 都会再校验）。

use base64::Engine as _;
use serde_json::{json, Value};
use std::collections::HashMap;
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

fn temp_frames_dir(state: &AppState, id: &str) -> Result<PathBuf, String> {
    safe_id(id)?;
    let root = app_data(state)?.join("video_tmp");
    std::fs::create_dir_all(&root).map_err(|e| format!("创建临时目录失败: {e}"))?;
    safe_under(&root, root.join(id).join("frames"))
}

static PROJECT_META: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn read_meta(dir: &Path) -> Result<Value, String> {
    let raw = std::fs::read(dir.join("meta.json")).map_err(|e| format!("读取项目失败: {e}"))?;
    serde_json::from_slice(&raw).map_err(|e| format!("项目数据损坏: {e}"))
}

fn write_meta(dir: &Path, meta: &Value) -> Result<(), String> {
    let raw = serde_json::to_vec_pretty(meta).map_err(|e| e.to_string())?;
    paid::atomic_write(&dir.join("meta.json"), &raw).map_err(|e| format!("保存项目失败: {e}"))
}

fn file_size(p: &Path) -> i64 {
    std::fs::metadata(p).map(|m| m.len() as i64).unwrap_or(0)
}

fn summary(dir: &Path, meta: &Value) -> Value {
    let mut v = meta.clone();
    if let Some(obj) = v.as_object_mut() {
        obj.insert("video_size".into(), json!(file_size(&dir.join("video.enc"))));
        obj.insert("frames_size".into(), json!(file_size(&dir.join("frames.enc"))));
        obj.insert("bin_size".into(), json!(file_size(&dir.join("bin.enc"))));
        obj.insert("has_video".into(), json!(dir.join("video.enc").exists()));
        obj.insert("has_frames".into(), json!(dir.join("frames.enc").exists()));
        obj.insert("has_bin".into(), json!(bin_ready(dir, meta)));
        obj.remove("editor_preview_b64");
        obj.insert(
            "has_bg_photo".into(),
            json!(dir.join("bg_photo.enc").exists()),
        );
        obj.insert("has_bg".into(), json!(dir.join("bg.enc").exists()));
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

async fn json_or_err(resp: reqwest::Response) -> Result<Value, String> {
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("读取响应失败: {e}"))?;
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if !status.is_success() {
        let msg = v["message"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(&text);
        return Err(msg.to_string());
    }
    Ok(v)
}

/// 帧包/成品都是几十 MB，手机上行慢时 120 秒不够；任务接口单独用长超时。
fn http_long() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Panfang/0.2 (watchface-installer)")
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
}

async fn get_json(state: &AppState, path: &str) -> Result<Value, String> {
    let base = paid::service_base(state)?;
    let t = token(state)?;
    let resp = paid::http()
        .map_err(|e| e.to_string())?
        .get(format!("{}/{}", base.trim_end_matches('/'), path.trim_start_matches('/')))
        .bearer_auth(t)
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {e}"))?;
    json_or_err(resp).await
}

/// 模板列表允许未绑定访问：没 token 也照发（服务端按未解锁返回）。
async fn get_json_optional(state: &AppState, path: &str) -> Result<Value, String> {
    let base = paid::service_base(state)?;
    let mut req = paid::http()
        .map_err(|e| e.to_string())?
        .get(format!("{}/{}", base.trim_end_matches('/'), path.trim_start_matches('/')));
    if let Some(t) = auth_token(state) {
        req = req.bearer_auth(t);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {e}"))?;
    json_or_err(resp).await
}

// ---------------------------------------------------------------- 模板

#[tauri::command]
pub async fn video_templates(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    get_json_optional(&state, "/v1/video/templates").await
}

/// GET /v1/video/style/:id/frame/:color —— 相框 PNG（编辑页实时预览用）。
/// 服务端会校验 license 与购买状态；这里只把字节转 base64 回前端。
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
    let t = token(&state)?;
    let resp = paid::http()
        .map_err(|e| e.to_string())?
        .get(format!(
            "{}/v1/video/style/{}/frame/{}",
            base.trim_end_matches('/'),
            sid,
            c
        ))
        .bearer_auth(t)
        .send()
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
    let app = app_data(&state)?;
    let paid_dir = paid::paid_dir(&app);
    let root = app.join("video_projects");
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for e in entries.flatten() {
            if !e.path().is_dir() {
                continue;
            }
            let dir = e.path();
            // 旧版本下载的成品没有 preview.png：列表时补一次。
            // 失败写 preview.bad，避免每 4 秒轮询都重复解密 20MB 的成品。
            let Ok(meta) = read_meta(&dir) else { continue };
            if meta["editor_preview_b64"].as_str().is_none()
                && !dir.join("preview.png").exists()
                && bin_ready(&dir, &meta)
                && !dir.join("preview.bad").exists()
            {
                let backfill = || -> Result<(), String> {
                    let blob =
                        std::fs::read(dir.join("bin.enc")).map_err(|e| e.to_string())?;
                    let plain = paid::open_archive(&paid_dir, &blob)
                        .map_err(|e| format!("{e:#}"))?;
                    let sum = crate::watchface_bin::inspect(&plain)
                        .map_err(|e| format!("{e:#}"))?;
                    let p = sum.preview.ok_or_else(|| "成品里没有预览图".to_string())?;
                    let png = b64d(&p.png_base64)?;
                    std::fs::write(dir.join("preview.png"), png)
                        .map_err(|e| e.to_string())?;
                    Ok(())
                };
                if backfill().is_err() {
                    let _ = std::fs::write(dir.join("preview.bad"), b"");
                }
            }
            out.push(summary(&dir, &meta));
        }
    }
    out.sort_by(|a, b| {
        b["updated_at"]
            .as_i64()
            .unwrap_or(0)
            .cmp(&a["updated_at"].as_i64().unwrap_or(0))
    });
    Ok(json!({ "items": out }))
}

fn read_current_bin(dir: &Path, expected_job: Option<&str>) -> Result<Vec<u8>, String> {
    let _guard = PROJECT_META.lock();
    let meta = read_meta(dir)?;
    if expected_job.is_some_and(|id| meta["job_id"].as_str() != Some(id)) || !bin_ready(dir, &meta) {
        return Err("当前版本成品还没准备好，请等待下载完成或重新生成".to_string());
    }
    std::fs::read(dir.join("bin.enc")).map_err(|e| format!("读取成品失败: {e}"))
}

/// Rust 内部读取视频项目解密后的成品 `.bin`（不跨 IPC 吐给 WebView）。
pub(crate) fn read_video_project_bin(state: &AppState, project_id: &str) -> Result<Vec<u8>, String> {
    read_video_job_bin(state, project_id, None)
}

pub(crate) fn read_video_job_bin(state: &AppState, project_id: &str, job_id: Option<&str>) -> Result<Vec<u8>, String> {
    let dir = project_dir(state, project_id)?;
    let raw = read_current_bin(&dir, job_id)?;
    paid::open_archive(&paid::paid_dir(&app_data(state)?), &raw)
        .map_err(|e| format!("成品留档解密失败: {e:#}"))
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
        let raw = std::fs::read(dir.join(file_name)).map_err(|_| "本地没有这份留档".to_string())?;
        let mut plain = paid::open_archive(&paid_dir, &raw)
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

/// 在 Rust 侧直接解密成品 `.bin` 并安装到设备（不经 JS 中转明文）。
#[tauri::command]
pub async fn video_project_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    project_id: String,
    job_id: Option<String>,
) -> Result<String, String> {
    let st_dir = app_data(&state)?;
    let paid_dir = paid::paid_dir(&st_dir);
    let dir = project_dir(&state, &project_id)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let raw = read_current_bin(&dir, job_id.as_deref())?;
        paid::open_archive(&paid_dir, &raw).map_err(|e| format!("成品解密失败: {e:#}"))
    })
    .await
    .map_err(|e| format!("读取成品失败: {e}"))??;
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
    crate::bridge::install_file_bytes_id(&app, &addr, bytes, "bin".to_string(), None)
        .await
        .map(|_| "安装完成".to_string())
}

#[tauri::command]
pub async fn video_project_clear(
    state: tauri::State<'_, AppState>,
    project_id: String,
    kinds: Vec<String>,
) -> Result<Value, String> {
    let dir = project_dir(&state, &project_id)?;
    let _guard = PROJECT_META.lock();
    let mut clear_bin = false;
    for k in &kinds {
        let file = match k.as_str() {
            "video" => "video.enc",
            "frames" => "frames.enc",
            "bg" => "bg.enc",
            "bg_photo" => "bg_photo.enc",
            "bin" => {
                clear_bin = true;
                "bin.enc"
            }
            _ => continue,
        };
        let _ = std::fs::remove_file(dir.join(file));
    }
    let mut meta = read_meta(&dir)?;
    if clear_bin {
        crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
        if let Some(obj) = meta.as_object_mut() {
            obj.insert("job_status".into(), json!("cleared"));
        }
        touch(&mut meta);
        write_meta(&dir, &meta)?;
    }
    Ok(summary(&dir, &meta))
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
    std::fs::remove_dir_all(dir).map_err(|e| format!("删除项目失败: {e}"))?;
    crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    if let Ok(tmp) = temp_frames_dir(&state, &project_id) {
        if let Some(parent) = tmp.parent() {
            let _ = std::fs::remove_dir_all(parent);
        }
    }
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
    let meta = read_meta(&dir)?;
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
        std::fs::write(&dst, sealed).map_err(|e| format!("保存底图照片失败: {e}"))?;
    } else {
        let _ = std::fs::remove_file(&dst);
    }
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
) -> Result<Value, String> {
    use crate::wallpaper_gen as wgen;
    if canvas_w < 16 || canvas_h < 16 || canvas_w > 4096 || canvas_h > 4096 {
        return Err(format!("画布尺寸异常: {canvas_w}x{canvas_h}"));
    }
    let dir = project_dir(&state, &project_id)?;
    let params: wgen::GenParams =
        serde_json::from_str(&params_json).map_err(|e| format!("底图参数损坏: {e}"))?;
    let paid_dir = paid::paid_dir(&app_data(&state)?);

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

    let png_b64 = tauri::async_runtime::spawn_blocking(move || {
        let inputs = vec![wgen::PhotoInput {
            rgba: decoded_photo
                .as_ref()
                .map(|(d, w, h)| (d.as_slice(), *w, *h)),
            params,
        }];
        let (rgba, w, h) = wgen::compose(&cfg, &inputs, None)?;
        crate::watchface_bin::encode_png_pub(&rgba, w, h)
    })
    .await
    .map_err(|e| format!("底图合成任务失败: {e}"))?
    .map_err(|e| format!("底图合成失败: {e:#}"))?;

    let png_bytes = b64d(&png_b64)?;
    let size = png_bytes.len();
    let sealed = paid::seal_archive(&paid_dir, &png_bytes).map_err(|e| e.to_string())?;
    paid::atomic_write(&dir.join("bg.enc"), &sealed)
        .map_err(|e| format!("保存底图成品失败: {e}"))?;
    Ok(json!({ "ok": true, "size": size }))
}

// ---------------------------------------------------------------- 抽帧临时目录

#[tauri::command]
pub async fn video_frame_reset(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<(), String> {
    let dir = temp_frames_dir(&state, &project_id)?;
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时帧目录失败: {e}"))
}

#[tauri::command]
pub async fn video_frame_put(
    state: tauri::State<'_, AppState>,
    project_id: String,
    start_index: usize,
    frames_b64: Vec<String>,
) -> Result<usize, String> {
    let dir = temp_frames_dir(&state, &project_id)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时帧目录失败: {e}"))?;
    let pdir = project_dir(&state, &project_id)?;
    let meta = read_meta(&pdir)?;
    let cw = meta["canvas_w"].as_u64().unwrap_or(0) as u32;
    let ch = meta["canvas_h"].as_u64().unwrap_or(0) as u32;
    let fw = meta["sprite_w"]
        .as_u64()
        .filter(|&v| v > 0)
        .unwrap_or(cw as u64) as u32;
    let fh = meta["sprite_h"]
        .as_u64()
        .filter(|&v| v > 0)
        .unwrap_or(ch as u64) as u32;
    let paid_dir = paid::paid_dir(&app_data(&state)?);
    for (i, s) in frames_b64.iter().enumerate() {
        let idx = start_index + i;
        if idx >= MAX_FRAMES {
            return Err(format!("帧数超过 {MAX_FRAMES} 上限"));
        }
        let bytes = b64d(s)?;
        if bytes.len() > MAX_TEMP_PNG {
            return Err("单帧图片过大".into());
        }
        let (w, h) = png_size(&bytes).ok_or_else(|| "帧不是有效 PNG".to_string())?;
        if fw > 0 && fh > 0 && (w != fw || h != fh) {
            return Err(format!("帧尺寸 {w}×{h} 与模板 {fw}×{fh} 不一致"));
        }
        // 临时帧也不落明文：每帧单独用设备密钥加密，提交时在内存里解开再打 zip。
        let sealed = paid::seal_archive(&paid_dir, &bytes).map_err(|e| e.to_string())?;
        std::fs::write(dir.join(format!("f{idx:03}.png.enc")), sealed)
            .map_err(|e| format!("写入帧失败: {e}"))?;
    }
    let count = std::fs::read_dir(&dir)
        .map(|it| {
            it.flatten()
                .filter(|e| {
                    let n = e.file_name();
                    let n = n.to_string_lossy();
                    n.starts_with('f') && n.ends_with(".png.enc")
                })
                .count()
        })
        .unwrap_or(0);
    Ok(count)
}

// ---------------------------------------------------------------- 提交任务

#[tauri::command]
pub async fn video_job_create(
    state: tauri::State<'_, AppState>,
    project_id: String,
    style_id: String,
    count: usize,
    fps: f64,
    mode: String,
    frame_color: Option<String>,
    dual_slot: Option<bool>,
    slot_picks: Option<Value>,
    editor_preview_b64: Option<String>,
) -> Result<Value, String> {
    if count == 0 || count > MAX_FRAMES {
        return Err(format!("帧数需在 1~{MAX_FRAMES}"));
    }
    if !(fps >= 1.0 && fps <= 60.0) {
        return Err("帧率需在 1~60".into());
    }
    if count as f64 / fps > 5.001 {
        return Err("素材时长不能超过 5 秒".into());
    }
    let mode = if mode == "once" { "once" } else { "loop" };
    let frame_color = frame_color
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(c) = &frame_color {
        if c.len() > 8 || !c.chars().all(|ch| ch.is_ascii_digit()) {
            return Err("相框颜色非法".into());
        }
    }
    let pdir = project_dir(&state, &project_id)?;
    let lock = project_lock(&project_id, ProjectOperation::Write);
    let _operation = lock.lock().await;
    let mut meta = read_meta(&pdir)?;
    let cw = meta["canvas_w"].as_u64().unwrap_or(0) as u32;
    let ch = meta["canvas_h"].as_u64().unwrap_or(0) as u32;
    let fdir = temp_frames_dir(&state, &project_id)?;
    let paid_dir = paid::paid_dir(&app_data(&state)?);
    let mut files: Vec<PathBuf> = std::fs::read_dir(&fdir)
        .map_err(|_| "还没抽帧（临时目录不存在）".to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|x| x.to_str())
                .map(|x| x.starts_with('f') && x.ends_with(".png.enc"))
                .unwrap_or(false)
        })
        .collect();
    files.sort();
    if files.len() < count {
        return Err(format!("抽到的帧不够：需要 {count}，实际 {}", files.len()));
    }

    // 原生打 zip（PNG 已压缩，用 store 模式；不打乱文件名顺序）。
    let mut zw = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::FileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .unix_permissions(0o644);
    for (i, p) in files.iter().take(count).enumerate() {
        let sealed = std::fs::read(p).map_err(|e| format!("读取帧失败: {e}"))?;
        let bytes = paid::open_archive(&paid_dir, &sealed)
            .map_err(|e| format!("帧解密失败: {e:#}"))?;
        zw.start_file(format!("f{i:03}.png"), opts)
            .map_err(|e| format!("打包帧失败: {e}"))?;
        zw.write_all(&bytes)
            .map_err(|e| format!("打包帧失败: {e}"))?;
    }
    let zip_bytes = zw
        .finish()
        .map_err(|e| format!("打包帧失败: {e}"))?
        .into_inner();
    if zip_bytes.len() > MAX_FRAMES_ZIP {
        return Err(format!(
            "帧包 {:.1}MB，超过 {}MB 上限。请减少帧数或缩短素材后重试",
            zip_bytes.len() as f64 / 1048576.0,
            MAX_FRAMES_ZIP / 1024 / 1024
        ));
    }
    // 成品体积预检：等 worker 导出完再报「超过上限」要白等 2~5 分钟。
    // 实测成品 ≈ 0.5 × 帧包（同一批 PNG 的 RLE 压缩比），超限直接拦在提交前。
    let limit = max_bin_for_canvas(cw, ch);
    let est = (zip_bytes.len() as f64 * 0.5) as usize + 1024 * 1024;
    if cw > 0 && ch > 0 && est > limit {
        return Err("预计成品会超过本机型上限，请把流畅度调低一档，或缩短素材后重试。".into());
    }

    // 帧包留档（密文）先落盘：即使上传失败，用户重试/重新制作也不用再抽一次。
    let sealed_frames =
        paid::seal_archive(&paid::paid_dir(&app_data(&state)?), &zip_bytes).map_err(|e| e.to_string())?;
    // 帧包等任务提交成功后再留档，以免失败的上传替换上一版首帧。

    let base = paid::service_base(&state)?;
    let t = token(&state)?;
    // 成品只给创建任务的这台手机解：公钥随任务落库，服务端下载时用它包裹 CEK。
    let (_, _, device_pub) =
        paid::device_identity(&state).map_err(|e| format!("读取设备密钥失败: {e}"))?;
    let mut form = reqwest::multipart::Form::new()
        .text("style_id", style_id.clone())
        .text("count", count.to_string())
        .text("fps", fps.to_string())
        .text("mode", mode.to_string())
        .text("device_pubkey", device_pub);
    // 同一个作品继续制作：复用原来的表盘 ID，装到表上会顶掉旧版而不是新增一张
    if let Some(wid) = meta["watchface_id"].as_str().filter(|s| !s.trim().is_empty()) {
        form = form.text("watchface_id", wid.trim().to_string());
    }
    if let Some(c) = &frame_color {
        form = form.text("frame_color", c.clone());
    }
    let is_dual = dual_slot.unwrap_or_else(|| meta["has_slot"].as_bool().unwrap_or(false));
    if is_dual {
        let enc_bg = std::fs::read(pdir.join("bg.enc"))
            .map_err(|_| "还没有合成底层背景，请先在编辑页选择背景".to_string())?;
        let bg_bytes = paid::open_archive(&paid_dir, &enc_bg)
            .map_err(|e| format!("读取底层背景失败: {e:#}"))?;
        let (bw, bh) = png_size(&bg_bytes).ok_or_else(|| "底图不是有效 PNG".to_string())?;
        if cw > 0 && ch > 0 && (bw != cw || bh != ch) {
            return Err(format!("底图尺寸 {bw}×{bh} 与画布 {cw}×{ch} 不一致"));
        }
        form = form.part(
            "bg_image",
            reqwest::multipart::Part::bytes(bg_bytes)
                .file_name("bg.png")
                .mime_str("image/png")
                .map_err(|e| e.to_string())?,
        );
    }
    let form = form.part(
            "file",
            reqwest::multipart::Part::bytes(zip_bytes)
                .file_name("frames.zip")
                .mime_str("application/zip")
                .map_err(|e| e.to_string())?,
        );
    let resp = http_long()?
        .post(format!("{}/v1/video/jobs", base.trim_end_matches('/')))
        .bearer_auth(t)
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("上传帧包失败: {e}"))?;
    let v = json_or_err(resp).await?;
    let job = &v["job"];
    let _guard = PROJECT_META.lock();
    meta = read_meta(&pdir)?;
    if let Err(err) = paid::atomic_write(&pdir.join("frames.enc"), &sealed_frames) {
        log::warn!("任务已提交，保存本机帧包失败: {err}");
        let _ = std::fs::remove_file(pdir.join("frames.enc"));
    }
    if let Some(obj) = meta.as_object_mut() {
        if let Some(picks) = slot_picks {
            obj.insert("job_slot_picks".into(), picks.clone());
            obj.insert("slot_picks".into(), picks);
        } else {
            obj.remove("job_slot_picks");
        }
        obj.insert("bin_job_id_required".into(), json!(true));
        obj.insert("draft_changed".into(), json!(false));
        obj.remove("editor_preview_b64");
        if let Some(preview) = editor_preview_b64.filter(|s| !s.is_empty()) {
            obj.insert("editor_preview_b64".into(), json!(preview));
        }
        let mut jobs = obj.get("cloud_job_ids").and_then(Value::as_array).cloned().unwrap_or_default();
        for id in [obj.get("job_id").and_then(Value::as_str), job["id"].as_str()].into_iter().flatten() {
            if !id.is_empty() && !jobs.iter().any(|value| value.as_str() == Some(id)) {
                jobs.push(json!(id));
            }
        }
        obj.insert("cloud_job_ids".into(), json!(jobs));
        obj.insert("job_id".into(), job["id"].clone());
        obj.insert("job_status".into(), job["status"].clone());
        obj.insert("job_created_at".into(), job["created_at"].clone());
        obj.remove("job_error");
        obj.insert("watchface_id".into(), job["watchface_id"].clone());
        // 历史成品 ID 全部保留：老版本重做会生成新 ID，旧 ID 可能已经装在表上，
        // 管理页还要靠它把这张表盘认回这个作品。
        if let Some(wid) = job["watchface_id"].as_str() {
            let mut ids = obj
                .get("watchface_ids")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            if !ids.iter().any(|v| v.as_str() == Some(wid)) {
                ids.push(json!(wid));
            }
            obj.insert("watchface_ids".into(), json!(ids));
        }
        obj.insert("frame_count".into(), json!(count));
        obj.insert("fps".into(), json!(fps));
        obj.insert("mode".into(), json!(mode));
        obj.insert("style_id".into(), json!(style_id));
        if let Some(c) = &frame_color {
            obj.insert("frame_color".into(), json!(c));
        }
    }
    touch(&mut meta);
    write_meta(&pdir, &meta)?;
    crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    let _ = std::fs::remove_file(pdir.join("preview.png"));
    let _ = std::fs::remove_file(pdir.join("preview.bad"));
    // 临时帧已进密文留档，删掉明文临时目录。
    let _ = std::fs::remove_dir_all(&fdir);
    Ok(v)
}

#[tauri::command]
pub async fn video_job_status(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected_job_id: Option<String>,
) -> Result<Value, String> {
    let pdir = project_dir(&state, &project_id)?;
    let job_id = read_meta(&pdir)?["job_id"].as_str().unwrap_or("").to_string();
    if job_id.is_empty() {
        return Err("这个项目还没有提交过任务".into());
    }
    if expected_job_id.as_deref().is_some_and(|expected| expected != job_id) {
        return Err("作品任务已变化，请刷新后再试".into());
    }
    let v = match get_json(&state, &format!("/v1/video/jobs/{job_id}")).await {
        Ok(v) => v,
        Err(e) => {
            if e.contains("任务不存在") {
                let _guard = PROJECT_META.lock();
                let mut meta = current_job_meta(&pdir, &job_id)?;
                if bin_ready(&pdir, &meta) {
                    return Err(e);
                }
                if let Some(obj) = meta.as_object_mut() {
                    obj.insert("job_status".into(), json!("failed"));
                    obj.insert(
                        "job_error".into(),
                        json!("成品已过期（服务端保留 48 小时），请重新生成"),
                    );
                }
                touch(&mut meta);
                write_meta(&pdir, &meta)?;
            }
            return Err(e);
        }
    };
    let mut v = v;
    let _guard = PROJECT_META.lock();
    let mut meta = current_job_meta(&pdir, &job_id)?;
    let job = &mut v["job"];
    if matches!(meta["job_status"].as_str(), Some("done" | "failed"))
        && matches!(job["status"].as_str(), Some("queued" | "running"))
    {
        job["status"] = meta["job_status"].clone();
        job["error"] = meta["job_error"].clone();
        job["result_size"] = meta["result_size"].clone();
        return Ok(v);
    }
    if let Some(obj) = meta.as_object_mut() {
        obj.insert(
            "job_status".into(),
            job["status"].clone(),
        );
        if let Some(created) = job["created_at"].as_i64() {
            obj.insert("job_created_at".into(), json!(created));
        }
        if let Some(sz) = job["result_size"].as_i64() {
            obj.insert("result_size".into(), json!(sz));
        }
        if let Some(err) = job["error"].as_str() {
            obj.insert("job_error".into(), json!(err));
        }
    }
    touch(&mut meta);
    write_meta(&pdir, &meta)?;
    Ok(v)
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
    if !dir.join("bin.enc").is_file() || meta["draft_changed"] == true
        || matches!(meta["job_status"].as_str(), Some("cleared" | "deleted"))
    {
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
    file_nonce: String,
    key_wrap: Value,
}

/// 拉一次密文到 `part`（半截文件）。
///
/// - 有半截就发 `Range: bytes=N-`，服务端 206 只补缺的那段；
/// - 服务端回 200（不带 Range）时从头覆盖写；
/// - 拿到的长度必须等于响应头 `x-wf-size`，否则算失败，留给上层重试。
async fn fetch_cipher(url: &str, token: &str, part: &Path) -> Result<DlHead, String> {
    let offset = std::fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    let mut req = http_long()?.get(url).bearer_auth(token);
    if offset > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={offset}-"));
    }
    let resp = req.send().await.map_err(|e| format!("{e}"))?;
    let status = resp.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        let _ = std::fs::remove_file(part);
        return Err("续传位置已失效，已从头重试".into());
    }
    if !status.is_success() {
        let v = json_or_err(resp).await.unwrap_or(Value::Null);
        return Err(v["message"]
            .as_str()
            .unwrap_or("成品还没准备好")
            .to_string());
    }
    let hdr = |k: &str| -> String {
        resp.headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string()
    };
    let head = DlHead {
        size: hdr("x-wf-size").parse().unwrap_or(0),
        sha256: hdr("x-wf-sha256"),
        file_nonce: hdr("x-wf-file-nonce"),
        key_wrap: json!({
            "epk": hdr("x-wf-key-epk"),
            "salt": hdr("x-wf-key-salt"),
            "wrap_nonce": hdr("x-wf-key-wrap-nonce"),
            "cipher": hdr("x-wf-key-wrap"),
        }),
    };
    let resume = status == reqwest::StatusCode::PARTIAL_CONTENT && offset > 0;
    let mut f = if resume {
        std::fs::OpenOptions::new()
            .append(true)
            .open(part)
            .map_err(|e| format!("打开临时文件失败: {e}"))?
    } else {
        std::fs::File::create(part).map_err(|e| format!("创建临时文件失败: {e}"))?
    };
    let mut got = if resume { offset } else { 0 };
    let mut resp = resp;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("接收数据中断: {e}"))?
    {
        f.write_all(&chunk)
            .map_err(|e| format!("写入临时文件失败: {e}"))?;
        got += chunk.len() as u64;
    }
    drop(f);
    if head.size > 0 && got != head.size {
        return Err(format!("下载不完整（{got}/{}），继续重试", head.size));
    }
    Ok(head)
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
        .ok_or_else(|| "这个项目还没有提交过任务".to_string())?.to_string();
    if expected_job_id.as_deref().is_some_and(|expected| expected != job_id) {
        return Err("作品任务已变化，请刷新后再试".into());
    }
    if bin_ready(&pdir, &meta) {
        return Ok(json!({ "ok": true, "cached": true }));
    }
    if meta["draft_changed"] == true || meta["job_status"] == "cleared" {
        return Err("请先重新生成作品成品".into());
    }

    let base = paid::service_base(&state)?;
    let t = token(&state)?;
    let url = format!(
        "{}/v1/video/jobs/{job_id}/download",
        base.trim_end_matches('/')
    );
    // 半截密文留在项目目录：断网/切后台后重新进来接着下，不用从 0 开始
    safe_id(&job_id)?;
    let part = pdir.join(format!("bin-{job_id}.part"));
    let mut last_err = String::new();
    let mut head: Option<DlHead> = None;
    for attempt in 0..3u32 {
        if attempt > 0 {
            let wait = if attempt == 1 { 2 } else { 5 };
            tokio::time::sleep(std::time::Duration::from_secs(wait)).await;
        }
        match fetch_cipher(&url, &t, &part).await {
            Ok(h) => {
                head = Some(h);
                break;
            }
            Err(e) => last_err = e,
        }
    }
    let head = head.ok_or_else(|| format!("下载成品失败（已重试 3 次）：{last_err}"))?;
    let cipher = std::fs::read(&part).map_err(|e| format!("读取下载文件失败: {e}"))?;

    // 服务端只回「密文 + 设备公钥包裹的 CEK」，私钥不出本机。
    let (secret, _, _) =
        paid::device_identity(&state).map_err(|e| format!("读取设备密钥失败: {e}"))?;
    let bytes = paid::unwrap_and_decrypt(&secret, &head.key_wrap, &head.file_nonce, &cipher)
        .map_err(|e| {
            let _ = std::fs::remove_file(&part);
            format!("解密成品失败: {e:#}")
        })?;
    let limit = max_bin_for_canvas(
        meta["canvas_w"].as_u64().unwrap_or(0) as u32,
        meta["canvas_h"].as_u64().unwrap_or(0) as u32,
    );
    if bytes.len() > limit {
        let _ = std::fs::remove_file(&part);
        return Err("成品超出本机型上限，已拒绝保存。".into());
    }
    if !head.sha256.is_empty() && paid::sha256_hex(&bytes) != head.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err("成品校验失败（内容与服务端不一致）".into());
    }
    let _ = std::fs::remove_file(&part);
    let mut preview = crate::watchface_bin::inspect(&bytes).ok()
        .and_then(|s| s.preview)
        .and_then(|p| b64d(&p.png_base64).ok());
    if meta["editor_preview_b64"].as_str().is_none() {
        if let Ok(r) = paid::http().map_err(|e| e.to_string())?
            .get(format!("{}/v1/video/jobs/{job_id}/preview", base.trim_end_matches('/')))
            .bearer_auth(&t)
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
    let sealed =
        paid::seal_archive(&paid::paid_dir(&app_data(&state)?), &bytes).map_err(|e| e.to_string())?;
    let _commit = PROJECT_META.lock();
    let mut meta = current_job_meta(&pdir, &job_id)?;
    if meta["draft_changed"] == true {
        return Err("作品已经重新编辑，请重新生成".into());
    }
    paid::atomic_write(&pdir.join("bin.enc"), &sealed).map_err(|e| format!("保存成品失败: {e}"))?;
    if let Some(png) = preview {
        let _ = paid::atomic_write(&pdir.join("preview.png"), &png);
    }
    crate::binface_cmd::invalidate_bin_source(&format!("video:{project_id}"));
    if let Some(obj) = meta.as_object_mut() {
        obj.insert("job_status".into(), json!("done"));
        obj.insert("result_size".into(), json!(bytes.len()));
        // 记下「bin.enc 对应哪个任务」：这是本地判断成品是否已下载的唯一依据
        obj.insert("bin_job_id".into(), json!(job_id));
    }
    touch(&mut meta);
    write_meta(&pdir, &meta)?;
    Ok(json!({ "ok": true, "size": bytes.len() }))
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
    let base = paid::service_base(state)?;
    let token = token(state)?;
    let http = paid::http().map_err(|e| e.to_string())?;
    for id in jobs {
        let response = http
            .delete(format!("{}/v1/video/jobs/{id}", base.trim_end_matches('/')))
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|e| format!("删除云端任务失败: {e}"))?;
        if response.status() != reqwest::StatusCode::NOT_FOUND
            && json_or_err(response).await?["ok"] != true
        {
            return Err("云端未确认删除，请稍后重试".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod project_tests {
    use super::*;

    #[test]
    fn old_video_bin_cannot_install_for_a_new_job_or_changed_draft() {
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
        meta["draft_changed"] = json!(true);
        assert!(!bin_ready(&dir, &meta));
        std::fs::remove_file(dir.join("bin.enc")).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
