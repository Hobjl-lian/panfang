//! 快应用通信换壁纸引擎（`hiddenmode.face2` v1 协议）。
//!
//! 职责：
//! 1. 将前端裁剪/调参后的成品背景图处理为手表端严格要求的非交错 8-bit PNG（背景图 + 带圆角与时间叠加层的预览图）；
//! 2. 通过盘坊底层 L2 `thirdparty_app::send_message` + `corelib::events::CoreEvent::InterconnectMessage`
//!    执行 Stop-and-Wait 分片传输（384 字节/片、IEEE CRC32 校验、5 秒超时重试、取消自动发 abort）；
//! 3. 向前端发送实时进度事件 `quickapp-wallpaper-progress`，并支持 `reset`（恢复默认壁纸）与 `status` 查询。

use std::io::Cursor;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use base64::Engine as _;
use image::imageops::FilterType;
use image::{ColorType, DynamicImage, ImageEncoder, RgbaImage};
use serde_json::{json, Value};
use tauri::Emitter;

const CHANNEL: &str = "hiddenmode.face2";
const CHUNK_BYTES: usize = 384;
const ACK_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_RETRIES: u8 = 3;

const OVERLAY_9P_PNG: &[u8] = include_bytes!("../assets/quickapp_overlays/9p_preview_overlay.png");
const OVERLAY_MB10_PNG: &[u8] =
    include_bytes!("../assets/quickapp_overlays/mb10_preview_overlay.png");

static CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy)]
enum DeviceProfile {
    /// 小米手环 9 Pro / 10 Pro
    BandPro,
    /// 小米手环 10 / 11
    BandStd,
}

impl DeviceProfile {
    fn from_key(key: &str) -> Result<Self, String> {
        match key {
            "band_pro" | "9p" | "10p" => Ok(Self::BandPro),
            "band_std" | "10" | "11" => Ok(Self::BandStd),
            other => Err(format!("不支持的设备规格: {other}")),
        }
    }

    fn background_size(self) -> (u32, u32) {
        match self {
            Self::BandPro => (336, 480),
            Self::BandStd => (212, 520),
        }
    }

    fn preview_size(self) -> (u32, u32) {
        match self {
            Self::BandPro => (230, 328),
            Self::BandStd => (134, 328),
        }
    }

    fn preview_radius(self) -> f32 {
        match self {
            Self::BandPro => 35.0,
            Self::BandStd => 67.0,
        }
    }

    fn max_background_bytes(self) -> usize {
        match self {
            Self::BandPro => 768 * 1024,
            Self::BandStd => 512 * 1024,
        }
    }

    fn max_preview_bytes(self) -> usize {
        match self {
            Self::BandPro => 384 * 1024,
            Self::BandStd => 256 * 1024,
        }
    }

    fn overlay_png(self) -> &'static [u8] {
        match self {
            Self::BandPro => OVERLAY_9P_PNG,
            Self::BandStd => OVERLAY_MB10_PNG,
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperSendProgress {
    pub stage: String,
    pub acknowledged_bytes: usize,
    pub total_bytes: usize,
    pub percent: u8,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperSendResult {
    pub active_id: String,
    pub total_bytes: usize,
    pub background_bytes: usize,
    pub preview_bytes: usize,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperStatusResult {
    pub active_id: Option<String>,
    pub busy: bool,
    pub chunk_bytes: usize,
}

/// 标准 IEEE 802.3 CRC32（与 `crc32fast::hash` / 手表端 JS CRC32 一致）
fn ieee_crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn decode_b64_payload(s: &str) -> Result<Vec<u8>, String> {
    let raw = s.split_once(',').map(|(_, b)| b).unwrap_or(s).trim();
    base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|e| format!("图片 Base64 解码失败: {e}"))
}

fn encode_rgb8_png(img: &image::RgbImage) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    let encoder = image::codecs::png::PngEncoder::new_with_quality(
        &mut out,
        image::codecs::png::CompressionType::Best,
        image::codecs::png::FilterType::Adaptive,
    );
    encoder
        .write_image(img.as_raw(), img.width(), img.height(), ColorType::Rgb8.into())
        .map_err(|e| format!("背景 PNG 编码失败: {e}"))?;
    Ok(out.into_inner())
}

fn encode_rgba8_png(img: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    let encoder = image::codecs::png::PngEncoder::new_with_quality(
        &mut out,
        image::codecs::png::CompressionType::Best,
        image::codecs::png::FilterType::Adaptive,
    );
    encoder
        .write_image(
            img.as_raw(),
            img.width(),
            img.height(),
            ColorType::Rgba8.into(),
        )
        .map_err(|e| format!("预览 PNG 编码失败: {e}"))?;
    Ok(out.into_inner())
}

/// 对预览图施加平滑抗锯齿圆角遮罩（匹配手表选表盘页的圆角/胶囊形态）
fn apply_rounded_mask(img: &mut RgbaImage, radius: f32) {
    let w = img.width() as f32;
    let h = img.height() as f32;
    let r = radius.min(w * 0.5).min(h * 0.5);
    if r <= 0.0 {
        return;
    }
    for y in 0..img.height() {
        let py = y as f32 + 0.5;
        let dy = if py < r {
            r - py
        } else if py > h - r {
            py - (h - r)
        } else {
            0.0
        };
        if dy == 0.0 {
            continue;
        }
        for x in 0..img.width() {
            let px = x as f32 + 0.5;
            let dx = if px < r {
                r - px
            } else if px > w - r {
                px - (w - r)
            } else {
                0.0
            };
            if dx == 0.0 {
                continue;
            }
            let dist = (dx * dx + dy * dy).sqrt();
            if dist >= r + 0.5 {
                img.get_pixel_mut(x, y).0[3] = 0;
            } else if dist > r - 0.5 {
                let coverage = (r + 0.5 - dist).clamp(0.0, 1.0);
                let px_rgba = img.get_pixel_mut(x, y);
                px_rgba.0[3] = (px_rgba.0[3] as f32 * coverage).round() as u8;
            }
        }
    }
}

/// 将透明叠加层按标准 Porter-Duff Source-Over 合成到预览图上
fn composite_overlay(dst: &mut RgbaImage, overlay: &RgbaImage) {
    let w = dst.width().min(overlay.width());
    let h = dst.height().min(overlay.height());
    for y in 0..h {
        for x in 0..w {
            let src = overlay.get_pixel(x, y).0;
            let sa = src[3] as u32;
            if sa == 0 {
                continue;
            }
            let d = dst.get_pixel_mut(x, y);
            if sa == 255 {
                d.0 = src;
                continue;
            }
            let inv = 255 - sa;
            let da = d.0[3] as u32;
            let out_a = sa + (da * inv + 127) / 255;
            if out_a == 0 {
                continue;
            }
            for c in 0..3 {
                let sc = src[c] as u32;
                let dc = d.0[c] as u32;
                let numer = sc * sa * 255 + dc * da * inv;
                d.0[c] = ((numer + out_a * 127) / (out_a * 255)).min(255) as u8;
            }
            d.0[3] = out_a.min(255) as u8;
        }
    }
}

fn prepare_assets(
    background_png_b64: &str,
    profile: DeviceProfile,
) -> Result<(Vec<u8>, Vec<u8>), String> {
    let raw = decode_b64_payload(background_png_b64)?;
    let decoded = image::load_from_memory(&raw).map_err(|e| format!("图片解析失败: {e}"))?;

    let (bg_w, bg_h) = profile.background_size();
    let bg_img = if decoded.width() == bg_w && decoded.height() == bg_h {
        decoded
    } else {
        decoded.resize_to_fill(bg_w, bg_h, FilterType::Lanczos3)
    };

    // 背景图无透明需求，编码为 8-bit RGB PNG（比 RGBA 体积小约 25%，手表端完全兼容）
    let bg_rgb = bg_img.to_rgb8();
    let bg_bytes = encode_rgb8_png(&bg_rgb)?;
    if bg_bytes.len() > profile.max_background_bytes() {
        return Err(format!(
            "背景图编码后体积过大（{} KiB，上限 {} KiB），请尝试开启轻微模糊或换一张图",
            bg_bytes.len() / 1024,
            profile.max_background_bytes() / 1024
        ));
    }

    // 预览图：缩放到目标尺寸 → 平滑圆角遮罩 → 叠加对应机型时间预览层 → 编码为 8-bit RGBA PNG
    let (pv_w, pv_h) = profile.preview_size();
    let mut pv_rgba = DynamicImage::ImageRgb8(bg_rgb)
        .resize_exact(pv_w, pv_h, FilterType::Lanczos3)
        .to_rgba8();
    apply_rounded_mask(&mut pv_rgba, profile.preview_radius());
    if let Ok(ov) = image::load_from_memory(profile.overlay_png()) {
        let ov_rgba = if ov.width() == pv_w && ov.height() == pv_h {
            ov.to_rgba8()
        } else {
            ov.resize_exact(pv_w, pv_h, FilterType::Lanczos3).to_rgba8()
        };
        composite_overlay(&mut pv_rgba, &ov_rgba);
    }
    let pv_bytes = encode_rgba8_png(&pv_rgba)?;
    if pv_bytes.len() > profile.max_preview_bytes() {
        return Err(format!(
            "预览图编码后体积过大（{} KiB，上限 {} KiB）",
            pv_bytes.len() / 1024,
            profile.max_preview_bytes() / 1024
        ));
    }

    Ok((bg_bytes, pv_bytes))
}

fn envelope(id: &str, seq: u32, op: &str) -> Value {
    json!({
        "channel": CHANNEL,
        "version": 1,
        "id": id,
        "seq": seq,
        "type": op,
    })
}

fn gen_transfer_id() -> String {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let r: u32 = rand::random();
    format!("pf{ts:x}_{r:08x}")
}

/// 容错拆包手表发来的 Interconnect 消息：兼容裸 JSON、JSON 字符串二次包裹、以及 `{"data": ...}` 包裹。
fn parse_interconnect_reply(payload: &[u8]) -> Option<Value> {
    if payload.len() > 4096 {
        return None;
    }
    let text = std::str::from_utf8(payload).ok()?;
    let mut value: Value = serde_json::from_str(text).ok()?;
    if let Value::String(inner) = value {
        value = serde_json::from_str(&inner).ok()?;
    }
    if value.get("channel").is_none() {
        if let Some(data) = value.get("data") {
            match data {
                Value::Object(_) => value = data.clone(),
                Value::String(inner) => {
                    if let Ok(parsed) = serde_json::from_str::<Value>(inner) {
                        value = parsed;
                    }
                }
                _ => {}
            }
        }
    }
    value.is_object().then_some(value)
}

/// 发送单条协议消息并等待匹配 `id` + `seq` 的手表端回包（可配置单次超时与重试次数）
async fn exchange_message_with(
    addr: &str,
    package_name: &str,
    rx: &mut tokio::sync::broadcast::Receiver<corelib::events::CoreEvent>,
    request: &Value,
    ack_timeout: Duration,
    max_retries: u8,
) -> Result<Value, String> {
    let payload_str = request.to_string();
    let payload_bytes = payload_str.into_bytes();

    for attempt in 0..=max_retries {
        if CANCEL_FLAG.load(Ordering::Relaxed) {
            return Err("CANCELLED".into());
        }
        crate::bridge::quickapp_send_message(
            addr.to_string(),
            package_name.to_string(),
            payload_bytes.clone(),
        )
        .await
        .map_err(|e| format!("蓝牙发送失败: {e}"))?;

        let deadline = Instant::now() + ack_timeout;
        let mut busy = false;

        while Instant::now() < deadline {
            if CANCEL_FLAG.load(Ordering::Relaxed) {
                return Err("CANCELLED".into());
            }
            let remain = deadline.saturating_duration_since(Instant::now());
            let step = remain.min(Duration::from_millis(120));
            match tokio::time::timeout(step, rx.recv()).await {
                Ok(Ok(corelib::events::CoreEvent::InterconnectMessage(msg))) => {
                    if !msg.pkg_name.is_empty() && msg.pkg_name != package_name {
                        continue;
                    }
                    let Some(reply) = parse_interconnect_reply(&msg.payload) else {
                        continue;
                    };
                    if reply["channel"] != CHANNEL
                        || reply["version"] != 1
                        || reply["id"] != request["id"]
                        || reply["seq"] != request["seq"]
                    {
                        continue;
                    }
                    if reply["type"] == "error" {
                        let code = reply["code"].as_str().unwrap_or("unknown");
                        let message = reply["message"].as_str().unwrap_or("");
                        if code.eq_ignore_ascii_case("BUSY") && attempt < max_retries {
                            busy = true;
                            break;
                        }
                        return Err(format!("手表返回错误 ({code}): {message}"));
                    }
                    if reply["type"] != "ack" || reply["op"] != request["type"] {
                        return Err("手表返回了不匹配的应答帧".into());
                    }
                    return Ok(reply);
                }
                Ok(Ok(_)) => continue,
                Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => continue,
                Ok(Err(tokio::sync::broadcast::error::RecvError::Closed)) => {
                    return Err("设备事件通道已关闭".into());
                }
                Err(_) => continue,
            }
        }

        if busy {
            tokio::time::sleep(Duration::from_millis(80)).await;
        }
    }

    Err("TIMEOUT".into())
}

/// 发送单条协议消息并等待匹配 `id` + `seq` 的手表端回包（内置默认超时重传与 BUSY 退避）
async fn exchange_message(
    addr: &str,
    package_name: &str,
    rx: &mut tokio::sync::broadcast::Receiver<corelib::events::CoreEvent>,
    request: &Value,
) -> Result<Value, String> {
    exchange_message_with(addr, package_name, rx, request, ACK_TIMEOUT, MAX_RETRIES).await
}

fn emit_progress(
    app: &tauri::AppHandle,
    stage: &str,
    acknowledged_bytes: usize,
    total_bytes: usize,
) {
    let percent = if total_bytes == 0 {
        0
    } else {
        ((acknowledged_bytes as u64 * 100) / total_bytes as u64).min(100) as u8
    };
    let _ = app.emit(
        "quickapp-wallpaper-progress",
        WallpaperSendProgress {
            stage: stage.to_string(),
            acknowledged_bytes,
            total_bytes,
            percent,
        },
    );
}

#[tauri::command]
pub fn quickapp_wallpaper_cancel() {
    CANCEL_FLAG.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn quickapp_wallpaper_send(
    app: tauri::AppHandle,
    addr: String,
    package_name: String,
    profile_key: String,
    background_png_b64: String,
    launch_page: Option<String>,
) -> Result<WallpaperSendResult, String> {
    CANCEL_FLAG.store(false, Ordering::Relaxed);
    // 持住连接总管的忙碌锁：长传图期间防止 15s 心跳探测插队或误判掉线
    let _busy = crate::conn::busy_guard();
    let profile = DeviceProfile::from_key(&profile_key)?;

    emit_progress(&app, "preparing", 0, 0);

    let (bg_bytes, pv_bytes) =
        tauri::async_runtime::spawn_blocking(move || prepare_assets(&background_png_b64, profile))
            .await
            .map_err(|e| format!("图片处理线程失败: {e}"))??;

    if CANCEL_FLAG.load(Ordering::Relaxed) {
        return Err("CANCELLED".into());
    }

    let total_bytes = bg_bytes.len() + pv_bytes.len();
    let mut rx = corelib::events::subscribe();

    // 先做一次快速 status 探测：快应用本来就开在前台时不再重复拉起；没应答再按需唤醒
    if let Some(page) = launch_page.filter(|p| !p.trim().is_empty()) {
        let probe_id = gen_transfer_id();
        let awake = exchange_message_with(
            &addr,
            &package_name,
            &mut rx,
            &envelope(&probe_id, 0, "status"),
            Duration::from_millis(1200),
            0,
        )
        .await
        .is_ok();
        if CANCEL_FLAG.load(Ordering::Relaxed) {
            return Err("CANCELLED".into());
        }
        if !awake {
            emit_progress(&app, "launching", 0, total_bytes);
            if let Err(e) =
                crate::bridge::quickapp_launch(addr.clone(), package_name.clone(), page).await
            {
                log::warn!("[quickapp_wallpaper] auto launch failed (continuing): {e}");
            } else {
                tokio::time::sleep(Duration::from_millis(700)).await;
            }
        }
    }

    let id = gen_transfer_id();
    let mut seq: u32 = 0;

    let run_result: Result<(), String> = async {
        // 1. begin
        emit_progress(&app, "handshake", 0, total_bytes);
        let mut begin = envelope(&id, 0, "begin");
        begin["assets"] = json!({
            "background": { "size": bg_bytes.len(), "crc32": ieee_crc32(&bg_bytes) },
            "preview": { "size": pv_bytes.len(), "crc32": ieee_crc32(&pv_bytes) },
        });
        let begin_ack = exchange_message(&addr, &package_name, &mut rx, &begin).await?;
        if let Some(chunk_sz) = begin_ack.get("chunkBytes").and_then(Value::as_u64) {
            if chunk_sz != CHUNK_BYTES as u64 {
                return Err(format!("手表端分片大小不兼容: {chunk_sz}"));
            }
        }

        // 2. background + preview chunks
        let mut acknowledged: usize = 0;
        let mut last_percent: u8 = 255;
        seq = 1;
        for (asset, bytes, stage) in [
            ("background", bg_bytes.as_slice(), "background"),
            ("preview", pv_bytes.as_slice(), "preview"),
        ] {
            emit_progress(&app, stage, acknowledged, total_bytes);
            for (index, chunk) in bytes.chunks(CHUNK_BYTES).enumerate() {
                let offset = index * CHUNK_BYTES;
                let mut req = envelope(&id, seq, "chunk");
                req["asset"] = json!(asset);
                req["offset"] = json!(offset);
                req["data"] = json!(base64::engine::general_purpose::STANDARD.encode(chunk));

                let reply = exchange_message(&addr, &package_name, &mut rx, &req).await?;
                if reply["asset"] != asset
                    || reply["offset"].as_u64() != Some((offset + chunk.len()) as u64)
                {
                    return Err("手表返回的分片偏移校验不一致".into());
                }
                acknowledged += chunk.len();
                let pct = ((acknowledged as u64 * 100) / total_bytes as u64).min(100) as u8;
                if pct != last_percent {
                    last_percent = pct;
                    emit_progress(&app, stage, acknowledged, total_bytes);
                }
                seq += 1;
            }
        }

        // 3. commit
        emit_progress(&app, "committing", total_bytes, total_bytes);
        let commit_ack =
            exchange_message(&addr, &package_name, &mut rx, &envelope(&id, seq, "commit")).await?;
        if commit_ack["activeId"] != id {
            return Err("手表提交壁纸时返回了异常的 activeId".into());
        }
        emit_progress(&app, "committed", total_bytes, total_bytes);
        Ok(())
    }
    .await;

    if run_result.is_err() {
        let abort_payload = envelope(&id, seq + 1, "abort").to_string().into_bytes();
        let _ = crate::bridge::quickapp_send_message(addr, package_name, abort_payload).await;
    }

    run_result?;

    Ok(WallpaperSendResult {
        active_id: id,
        total_bytes,
        background_bytes: bg_bytes.len(),
        preview_bytes: pv_bytes.len(),
    })
}

#[tauri::command]
pub async fn quickapp_wallpaper_reset(
    addr: String,
    package_name: String,
    launch_page: Option<String>,
) -> Result<(), String> {
    CANCEL_FLAG.store(false, Ordering::Relaxed);
    let _busy = crate::conn::busy_guard();
    let mut rx = corelib::events::subscribe();
    if let Some(page) = launch_page.filter(|p| !p.trim().is_empty()) {
        let probe_id = gen_transfer_id();
        let awake = exchange_message_with(
            &addr,
            &package_name,
            &mut rx,
            &envelope(&probe_id, 0, "status"),
            Duration::from_millis(1200),
            0,
        )
        .await
        .is_ok();
        if !awake
            && crate::bridge::quickapp_launch(addr.clone(), package_name.clone(), page)
                .await
                .is_ok()
        {
            tokio::time::sleep(Duration::from_millis(600)).await;
        }
    }
    let id = gen_transfer_id();
    exchange_message(&addr, &package_name, &mut rx, &envelope(&id, 0, "reset")).await?;
    Ok(())
}

#[tauri::command]
pub async fn quickapp_wallpaper_status(
    addr: String,
    package_name: String,
) -> Result<WallpaperStatusResult, String> {
    CANCEL_FLAG.store(false, Ordering::Relaxed);
    let mut rx = corelib::events::subscribe();
    let id = gen_transfer_id();
    let reply =
        exchange_message(&addr, &package_name, &mut rx, &envelope(&id, 0, "status")).await?;
    let active_id = reply
        .get("activeId")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let busy = reply["busy"].as_bool().unwrap_or(false);
    let chunk_bytes = reply["chunkBytes"]
        .as_u64()
        .unwrap_or(CHUNK_BYTES as u64) as usize;
    Ok(WallpaperStatusResult {
        active_id,
        busy,
        chunk_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_matches_standard_vector() {
        assert_eq!(ieee_crc32(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn parse_interconnect_reply_unwraps_all_formats() {
        let raw = r#"{"channel":"hiddenmode.face2","version":1,"id":"t1","seq":0,"type":"ack","op":"status"}"#;
        let v1 = parse_interconnect_reply(raw.as_bytes()).expect("plain json");
        assert_eq!(v1["op"], "status");

        let double_encoded = serde_json::to_string(raw).unwrap();
        let v2 = parse_interconnect_reply(double_encoded.as_bytes()).expect("double json string");
        assert_eq!(v2["id"], "t1");

        let wrapped_obj = serde_json::json!({ "data": serde_json::from_str::<Value>(raw).unwrap() }).to_string();
        let v3 = parse_interconnect_reply(wrapped_obj.as_bytes()).expect("wrapped data obj");
        assert_eq!(v3["type"], "ack");

        let wrapped_str = serde_json::json!({ "data": raw }).to_string();
        let v4 = parse_interconnect_reply(wrapped_str.as_bytes()).expect("wrapped data str");
        assert_eq!(v4["channel"], CHANNEL);
    }

    #[test]
    fn overlays_decode_and_match_dimensions() {
        let ov9p = image::load_from_memory(OVERLAY_9P_PNG).expect("9p overlay");
        assert_eq!((ov9p.width(), ov9p.height()), (230, 328));
        let ov10 = image::load_from_memory(OVERLAY_MB10_PNG).expect("mb10 overlay");
        assert_eq!((ov10.width(), ov10.height()), (134, 328));
    }

    #[test]
    fn prepare_assets_produces_valid_pngs_for_both_profiles() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(400, 600, image::Rgb([30, 80, 140])));
        let mut buf = Cursor::new(Vec::new());
        img.write_to(&mut buf, image::ImageFormat::Png).unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());

        for profile in [DeviceProfile::BandPro, DeviceProfile::BandStd] {
            let (bg, pv) = prepare_assets(&b64, profile).expect("prepare_assets");
            // Verify non-interlaced 8-bit RGB/RGBA PNG header & IEND
            for bytes in [&bg, &pv] {
                assert_eq!(bytes.get(24), Some(&8));
                assert!(matches!(bytes.get(25), Some(2 | 6)));
                assert_eq!(bytes.get(26..29), Some(&[0, 0, 0][..]));
                assert!(bytes.ends_with(&[0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]));
            }
            let d_bg = image::load_from_memory(&bg).unwrap();
            let d_pv = image::load_from_memory(&pv).unwrap();
            assert_eq!((d_bg.width(), d_bg.height()), profile.background_size());
            assert_eq!((d_pv.width(), d_pv.height()), profile.preview_size());
        }
    }
}
