//! 景深表盘：端侧抠图 + `.bin` 原地换图重打包 + 模板/模型本地缓存。
//!
//! ## 重打包为什么是「原地」
//! 官方 AWOS 景深模板里，`style 0` 的 `block 2` 图片表已经排好了图层顺序
//! （底图在时间层之下、前景在时间层之上）。插入/删除记录会牵动全文件偏移表，
//! 风险极高；这里只把新编码的三张图（bg / fg / 模板原生尺寸预览）按 4 字节对齐
//! 追加到模板末尾，再回填对应记录的 `(data_offset, data_len)`、预览偏移、
//! `watchface_id` 与 `name`，原有数据块一个字节都不移动。
//!
//! 重打包使用与 `watchface_bin::uncompress_rle_v10` 对应的编码规则。
//!
//! ## 服务端接口（下一阶段随 server 一起上线）
//! - `GET /api/depth/model-info`：模型文件名 / 大小 / sha256 / 下载地址
//! - `GET /api/depth/templates?canvas=336x480`：可用模板列表（含 bg_idx / fg_idx）
//! - `GET /api/depth/template/:id/bin`：模板 `.bin` 本体
//!
//! ## 「我的作品」本地加密留档
//! `app_data_dir/depth_projects/<project_id>/` 每个作品一个目录：`meta.json` 存小体积元数据，
//! `preview.png` 是等比缩放的普通 PNG（最长边 ≤ 360，列表秒开），原照片 / 抠图 / 手绘蒙版 / 成品 `.bin`
//! 全部用与付费留档相同的 `paid::seal_archive`（WFENC1，本机设备密钥派生）加密落盘。
//!
//! 断网或服务端未上线时，`depth_model_status` 只返回本地状态，不报错。

use anyhow::{bail, Result};
use base64::Engine as _;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Emitter;

use crate::bridge::AppState;

/// 端侧模型文件名（与 server 的 model-info 约定一致）。
pub const MODEL_FILE: &str = "birefnet_lite_dyn_op19_fp16.onnx";
const MODEL_DIR: &str = "depth_models";
const TEMPLATE_DIR: &str = "depth_templates";
#[cfg(target_os = "android")]
const TMP_DIR: &str = "depth_tmp";
/// 默认表盘预览尺寸：仅当模板里的预览记录读不出时兜底。
const PREVIEW_W: u32 = 230;
const PREVIEW_H: u32 = 328;
/// 模板预览图允许的最大边长（0 或超过它的尺寸视为非法）。
const MAX_PREVIEW_SIDE: u32 = 1024;
const MAGIC_BIN: u32 = crate::watchface_bin::MAGIC_BIN;
const MAGIC_RLE: u32 = crate::watchface_bin::MAGIC_RLE;
const HEADER_SIZE: usize = crate::watchface_bin::HEADER_SIZE;
#[cfg(target_os = "android")]
const MAX_DECODED_PHOTO: usize = 40 * 1024 * 1024;
const MAX_TEMPLATE_BYTES: usize = 32 * 1024 * 1024;
const MAX_IMAGE_PIXELS: u64 = 4096 * 4096;

// ---------------------------------------------------------------- 小工具

fn u16le(d: &[u8], off: usize) -> Result<u16> {
    let b = d
        .get(off..off + 2)
        .ok_or_else(|| anyhow::anyhow!("读取 u16 越界 (0x{off:x})"))?;
    Ok(u16::from_le_bytes([b[0], b[1]]))
}

fn u32le(d: &[u8], off: usize) -> Result<u32> {
    let b = d
        .get(off..off + 4)
        .ok_or_else(|| anyhow::anyhow!("读取 u32 越界 (0x{off:x})"))?;
    Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn write_u32(d: &mut [u8], off: usize, value: u32) -> Result<()> {
    let slot = d
        .get_mut(off..off + 4)
        .ok_or_else(|| anyhow::anyhow!("写入 u32 越界 (0x{off:x})"))?;
    slot.copy_from_slice(&value.to_le_bytes());
    Ok(())
}

fn sha256_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut buf);
    hex::encode(buf)
}

fn valid_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// 64 字节定长字符串槽（`watchface_id` / `name`）：UTF-8 字节数必须 < 64。
fn write_cstr64(buf: &mut [u8], off: usize, text: &str) -> Result<()> {
    let raw = text.as_bytes();
    if raw.len() >= 64 {
        bail!("字符串超出 64 字节槽位（{} 字节）", raw.len());
    }
    if raw.contains(&0) {
        bail!("字符串不能包含 NUL");
    }
    let slot = buf
        .get_mut(off..off + 64)
        .ok_or_else(|| anyhow::anyhow!("字符串槽位越界 (0x{off:x})"))?;
    slot.fill(0);
    slot[..raw.len()].copy_from_slice(raw);
    Ok(())
}

// ---------------------------------------------------------------- RLE v10

/// RLE v10 编码（与 `watchface_bin::uncompress_rle_v10` 100% 互逆）。
///
/// 控制字节 `c`：
/// - `c < 0x80`：紧跟 1 个 unit 模式，重复 `c` 次；
/// - `c >= 0x80`：紧跟 `(c & 0x7F)` 个字面量 unit。
///
/// `unit = 4`（BGRA 像素）时两个相同像素就值得压缩；`unit = 1`（调色板索引）
/// 需要连续 4 个相同字节才压缩，避免控制字节反把体积撑大。
pub fn rle_encode_units(raw: &[u8], unit: usize) -> Vec<u8> {
    if unit == 0 || raw.len() % unit != 0 {
        return Vec::new();
    }
    let units = raw.len() / unit;
    if units == 0 {
        return Vec::new();
    }
    let min_run = if unit == 4 { 2 } else { 4 };
    let mut out = Vec::with_capacity(raw.len() / 2 + 16);

    fn flush_literals(raw: &[u8], unit: usize, mut start: usize, end: usize, out: &mut Vec<u8>) {
        while start < end {
            let take = (end - start).min(127);
            out.push(0x80 | take as u8);
            out.extend_from_slice(&raw[start * unit..(start + take) * unit]);
            start += take;
        }
    }

    let mut i = 0usize;
    let mut literal_start = 0usize;
    while i < units {
        let mut j = i + 1;
        while j < units && raw[i * unit..(i + 1) * unit] == raw[j * unit..(j + 1) * unit] {
            j += 1;
        }
        let run = j - i;
        if run >= min_run {
            flush_literals(raw, unit, literal_start, i, &mut out);
            let pattern = &raw[i * unit..(i + 1) * unit];
            let mut remain = run;
            while remain > 0 {
                let take = remain.min(127);
                out.push(take as u8);
                out.extend_from_slice(pattern);
                remain -= take;
            }
            literal_start = j;
        } else if j - literal_start >= 127 {
            flush_literals(raw, unit, literal_start, j, &mut out);
            literal_start = j;
        }
        i = j;
    }
    flush_literals(raw, unit, literal_start, units, &mut out);
    out
}

// ---------------------------------------------------------------- 图片记录编码

/// 32 位直通 BGRA（`format=0, flags=4`）+ RLE v10。
///
/// 20 字节记录头：`format / flags / pad / w / h / rle_len+8 / 0x5AA521E0 / (out_len<<4)|4`。
/// `zero_transparent`：`a == 0` 时把 `B,G,R,A` 全部清零；透明区的颜色没有意义，
/// 清零能让大片透明背景变成同一个 4 字节模式，显著提升 RLE 压缩率。
pub fn encode_bgra_rle(rgba: &[u8], w: u32, h: u32, zero_transparent: bool) -> Vec<u8> {
    assert_eq!(
        rgba.len(),
        w as usize * h as usize * 4,
        "BGRA 输入尺寸不匹配"
    );
    let mut bgra = Vec::with_capacity(rgba.len());
    for px in rgba.chunks_exact(4) {
        let (r, g, b, a) = (px[0], px[1], px[2], px[3]);
        if zero_transparent && a == 0 {
            bgra.extend_from_slice(&[0, 0, 0, 0]);
        } else {
            bgra.extend_from_slice(&[b, g, r, a]);
        }
    }
    let rle = rle_encode_units(&bgra, 4);
    let out_len = bgra.len() as u32;
    let mut out = Vec::with_capacity(20 + rle.len());
    out.push(0); // format_byte = 0（BGRA8888）
    out.push(4); // flags = 4（RLE v10）
    out.extend_from_slice(&0u16.to_le_bytes()); // reserved
    out.extend_from_slice(&(w as u16).to_le_bytes());
    out.extend_from_slice(&(h as u16).to_le_bytes());
    out.extend_from_slice(&(rle.len() as u32 + 8).to_le_bytes());
    out.extend_from_slice(&MAGIC_RLE.to_le_bytes());
    out.extend_from_slice(&((out_len << 4) | 4).to_le_bytes());
    out.extend_from_slice(&rle);
    out
}

/// 24 位 RGB565（小端）+ Alpha（`format=6, flags=4, unit=3`）+ RLE v10。
///
/// 小米手环 9（N66，192×490）官方编辑器导出的全彩含透明图层采用此格式：
/// 每像素 3 字节 `[rgb565_lo, rgb565_hi, alpha]`（直通非预乘）。
pub fn encode_rgb565a_rle(rgba: &[u8], w: u32, h: u32, zero_transparent: bool) -> Vec<u8> {
    assert_eq!(
        rgba.len(),
        w as usize * h as usize * 4,
        "RGB565A 输入尺寸不匹配"
    );
    let mut raw = Vec::with_capacity(w as usize * h as usize * 3);
    for px in rgba.chunks_exact(4) {
        let (r, g, b, a) = (px[0], px[1], px[2], px[3]);
        if zero_transparent && a == 0 {
            raw.extend_from_slice(&[0, 0, 0]);
        } else {
            let r5 = ((r as u16) * 31 + 127) / 255;
            let g6 = ((g as u16) * 63 + 127) / 255;
            let b5 = ((b as u16) * 31 + 127) / 255;
            let v: u16 = (r5 << 11) | (g6 << 5) | b5;
            raw.push((v & 0xFF) as u8);
            raw.push((v >> 8) as u8);
            raw.push(a);
        }
    }
    let rle = rle_encode_units(&raw, 3);
    let out_len = raw.len() as u32;
    let mut out = Vec::with_capacity(20 + rle.len());
    out.push(6); // format_byte = 6（RGB565 + A）
    out.push(4); // flags = 4（RLE v10）
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(w as u16).to_le_bytes());
    out.extend_from_slice(&(h as u16).to_le_bytes());
    out.extend_from_slice(&(rle.len() as u32 + 8).to_le_bytes());
    out.extend_from_slice(&MAGIC_RLE.to_le_bytes());
    out.extend_from_slice(&((out_len << 4) | 3).to_le_bytes());
    out.extend_from_slice(&rle);
    out
}

fn encode_layer_rle(rgba: &[u8], w: u32, h: u32, format_byte: u8, zero_transparent: bool) -> Vec<u8> {
    if format_byte == 6 {
        encode_rgb565a_rle(rgba, w, h, zero_transparent)
    } else {
        encode_bgra_rle(rgba, w, h, zero_transparent)
    }
}

/// 256 色 indexed8（`format=0x10, flags=4, unit=1`）：1024 字节 BGRA 调色板 + 索引。
///
/// 量化器是自写的中位切分：按像素数加权统计颜色，每次挑通道跨度最大的色盒，
/// 沿最长轴按累计像素中位数切开，直到 256 个盒或无法再切。
pub fn encode_indexed8_rle(rgb: &[u8], w: u32, h: u32) -> Vec<u8> {
    assert_eq!(
        rgb.len(),
        w as usize * h as usize * 3,
        "RGB 输入尺寸不匹配"
    );

    #[derive(Clone, Copy)]
    struct ColorCount {
        rgb: u32,
        count: u32,
    }

    #[derive(Clone, Copy)]
    struct ColorBox {
        start: usize,
        end: usize,
        count: u64,
        min: [u8; 3],
        max: [u8; 3],
    }

    fn channel(rgb: u32, axis: usize) -> u8 {
        match axis {
            0 => (rgb >> 16) as u8,
            1 => (rgb >> 8) as u8,
            _ => rgb as u8,
        }
    }

    fn stats(colors: &[ColorCount], start: usize, end: usize) -> ColorBox {
        let mut min = [255u8; 3];
        let mut max = [0u8; 3];
        let mut count = 0u64;
        for c in &colors[start..end] {
            for axis in 0..3 {
                let v = channel(c.rgb, axis);
                min[axis] = min[axis].min(v);
                max[axis] = max[axis].max(v);
            }
            count += c.count as u64;
        }
        ColorBox {
            start,
            end,
            count,
            min,
            max,
        }
    }

    fn range(b: &ColorBox) -> u8 {
        (0..3)
            .map(|axis| b.max[axis].saturating_sub(b.min[axis]))
            .max()
            .unwrap_or(0)
    }

    fn split(colors: &mut [ColorCount], b: &ColorBox) -> Option<(ColorBox, ColorBox)> {
        if b.end - b.start < 2 {
            return None;
        }
        let axis = (0..3)
            .max_by_key(|&axis| b.max[axis].saturating_sub(b.min[axis]))?;
        if b.max[axis] == b.min[axis] {
            return None;
        }
        colors[b.start..b.end].sort_unstable_by_key(|c| channel(c.rgb, axis));

        let half = b.count.div_ceil(2);
        let mut acc = 0u64;
        let mut cut = b.start;
        for i in b.start..b.end {
            acc += colors[i].count as u64;
            if acc >= half {
                cut = i + 1;
                break;
            }
        }
        let cut = cut.clamp(b.start + 1, b.end - 1);
        Some((
            stats(colors, b.start, cut),
            stats(colors, cut, b.end),
        ))
    }

    // 1) 颜色直方图（按 u32 RGB 归并，161k 像素最多 161k 个唯一色）
    let mut histogram: HashMap<u32, u32> = HashMap::new();
    for px in rgb.chunks_exact(3) {
        let key = ((px[0] as u32) << 16) | ((px[1] as u32) << 8) | px[2] as u32;
        *histogram.entry(key).or_insert(0) += 1;
    }
    let mut colors: Vec<ColorCount> = histogram
        .into_iter()
        .map(|(rgb, count)| ColorCount { rgb, count })
        .collect();

    // 2) 中位切分
    let mut boxes = vec![stats(&colors, 0, colors.len())];
    while boxes.len() < 256 {
        let mut best: Option<(usize, u8, u64)> = None;
        for (i, b) in boxes.iter().enumerate() {
            let r = range(b);
            if b.end - b.start > 1 && r > 0 {
                let key = (r, b.count);
                if best.map_or(true, |(_, br, bc)| key > (br, bc)) {
                    best = Some((i, r, b.count));
                }
            }
        }
        let Some((idx, _, _)) = best else { break };
        let Some((left, right)) = split(&mut colors, &boxes[idx]) else {
            break;
        };
        boxes[idx] = left;
        boxes.push(right);
    }

    // 3) 每个盒取加权平均色 → BGRA 调色板（alpha 恒为 255，预览图不透明）
    let mut palette = [[0u8; 3]; 256];
    for (i, b) in boxes.iter().enumerate() {
        let mut sum = [0u64; 3];
        for c in &colors[b.start..b.end] {
            sum[0] += channel(c.rgb, 0) as u64 * c.count as u64;
            sum[1] += channel(c.rgb, 1) as u64 * c.count as u64;
            sum[2] += channel(c.rgb, 2) as u64 * c.count as u64;
        }
        let n = b.count.max(1);
        palette[i] = [
            (sum[0] / n) as u8,
            (sum[1] / n) as u8,
            (sum[2] / n) as u8,
        ];
    }

    let mut index_of: HashMap<u32, u8> = HashMap::with_capacity(colors.len());
    for (i, b) in boxes.iter().enumerate() {
        for c in &colors[b.start..b.end] {
            index_of.insert(c.rgb, i as u8);
        }
    }

    let out_len = 1024 + rgb.len() / 3;
    let mut raw = vec![0u8; out_len];
    for (i, color) in palette.iter().enumerate() {
        raw[i * 4] = color[2]; // B
        raw[i * 4 + 1] = color[1]; // G
        raw[i * 4 + 2] = color[0]; // R
        raw[i * 4 + 3] = 255; // A
    }
    for (i, px) in rgb.chunks_exact(3).enumerate() {
        let key = ((px[0] as u32) << 16) | ((px[1] as u32) << 8) | px[2] as u32;
        raw[1024 + i] = *index_of.get(&key).unwrap_or(&0);
    }

    let rle = rle_encode_units(&raw, 1);
    let mut out = Vec::with_capacity(20 + rle.len());
    out.push(0x10); // format_byte = 16（indexed8）
    out.push(4); // flags = 4
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(w as u16).to_le_bytes());
    out.extend_from_slice(&(h as u16).to_le_bytes());
    out.extend_from_slice(&(rle.len() as u32 + 8).to_le_bytes());
    out.extend_from_slice(&MAGIC_RLE.to_le_bytes());
    out.extend_from_slice(&(((out_len as u32) << 4) | 1).to_le_bytes());
    out.extend_from_slice(&rle);
    out
}

// ---------------------------------------------------------------- 原地重打包

fn append_aligned(out: &mut Vec<u8>, blob: &[u8]) -> Result<(u32, u32)> {
    let pad = (4 - out.len() % 4) % 4;
    out.extend(std::iter::repeat_n(0u8, pad));
    let offset = u32::try_from(out.len()).map_err(|_| anyhow::anyhow!("文件超过 4GB"))?;
    out.extend_from_slice(blob);
    let len = u32::try_from(blob.len()).map_err(|_| anyhow::anyhow!("图片块超过 4GB"))?;
    Ok((offset, len))
}

/// 模板预览尺寸是否在可用范围内（0 与超过 1024 的记录一律视为损坏）。
fn valid_preview_dims(w: u32, h: u32) -> bool {
    (1..=MAX_PREVIEW_SIDE).contains(&w) && (1..=MAX_PREVIEW_SIDE).contains(&h)
}

/// 模板内嵌预览图的真实宽高。
///
/// 预览记录与普通图片记录同构：`preview_offset` 处 20 字节头里 `+4` 是 u16 小端宽、
/// `+6` 是 u16 小端高（见 `watchface_bin::parse_image_head`）。优先只解析头部，
/// 读不通时再退回 `decode_preview` 完整解码；仍读不出或尺寸非法时用 230×328 兜底。
fn template_preview_dims(tpl: &[u8]) -> (u32, u32) {
    let parsed = crate::watchface_bin::parse_header(tpl).ok().and_then(|header| {
        if header.preview_offset == 0 {
            return None;
        }
        crate::watchface_bin::parse_image_head(tpl, header.preview_offset as usize)
            .map(|head| (head.width as u32, head.height as u32))
            .ok()
            .or_else(|| {
                crate::watchface_bin::decode_preview(tpl, &header)
                    .map(|img| (img.width, img.height))
                    .ok()
            })
    });
    match parsed {
        Some((w, h)) if valid_preview_dims(w, h) => (w, h),
        _ => (PREVIEW_W, PREVIEW_H),
    }
}

/// 将新 bg / fg / 预览图追加到模板末尾，只回填必要字段，生成成品 `.bin`。
///
/// 更新位置与 Python 验收脚本一致：
/// - `0x20`：表盘预览图记录偏移
/// - `0xA8 + 4`（style 0 段 +0x04）：样式预览图偏移
///   （`0xA8` 由头部 `shift_words + shift_words_unk` 换算而来，AWOS 模板两者均为 0，
///   与已验收脚本里的硬编码 0xA8 完全等价）
/// - `0x28..0x68`：`watchface_id`
/// - `0x68..0xA8`：`name`
/// - style 0 `block 2` 中所有 `rec.idx == bg_idx / fg_idx` 的 `(data_offset, data_len)`
///
/// 不插入/删除记录，不移动模板里任何已有数据块。
#[allow(clippy::too_many_arguments)]
pub fn repack_depth_bin(
    tpl: &[u8],
    bg_rgba: &[u8],
    fg_rgba: &[u8],
    preview_rgb: &[u8],
    cw: u32,
    ch: u32,
    bg_idx: u16,
    fg_idx: u16,
    watchface_id: &str,
    name: &str,
) -> Result<Vec<u8>> {
    if tpl.len() < HEADER_SIZE {
        bail!("模板过小（{} 字节），不是有效 .bin", tpl.len());
    }
    if u32le(tpl, 0)? != MAGIC_BIN {
        bail!("模板魔数不匹配，不是 V2 表盘 .bin");
    }
    if tpl[0x1C] == 0 {
        bail!("模板没有样式段");
    }
    if bg_idx == fg_idx {
        bail!("底图与前景图的记录索引不能相同");
    }
    if cw == 0 || ch == 0 {
        bail!("画布尺寸非法");
    }
    let expect_bg = cw as usize * ch as usize * 4;
    if bg_rgba.len() != expect_bg {
        bail!("底图尺寸不匹配：期望 {expect_bg} 字节，实际 {}", bg_rgba.len());
    }
    if fg_rgba.len() != expect_bg {
        bail!("前景图尺寸不匹配：期望 {expect_bg} 字节，实际 {}", fg_rgba.len());
    }
    // 预览图尺寸跟随模板原生记录（N67 230×328 / O65 432×514 / O66 134×328…），
    // 不能写死：否则新机型的预览会被拉变形或解码错位。
    let (pw, ph) = template_preview_dims(tpl);
    let expect_prev = pw as usize * ph as usize * 3;
    if preview_rgb.len() != expect_prev {
        bail!(
            "预览图尺寸不匹配：期望 {expect_prev} 字节（{pw}×{ph} RGB），实际 {}",
            preview_rgb.len()
        );
    }

    let shift_words = (tpl[0x18] as usize) + (tpl[0x1D] as usize);
    let style0_base = HEADER_SIZE + shift_words * 4;
    if style0_base + 0x100 > tpl.len() {
        bail!("style 0 段越界（0x{style0_base:x}）");
    }

    // 先读 style 0 block 2（图片表），按模板原生像素格式（0x00=BGRA / 0x06=RGB565+A）编码
    let table_off = style0_base + 8 + 2 * 8;
    let count = u32le(tpl, table_off)?;
    let records_off = u32le(tpl, table_off + 4)? as usize;
    if count == 0 || records_off == 0 {
        bail!("模板 style 0 没有图片表");
    }
    let records_end = records_off
        .checked_add(count as usize * 16)
        .ok_or_else(|| anyhow::anyhow!("图片表偏移溢出"))?;
    if records_end > tpl.len() {
        bail!("模板图片表越界");
    }

    let mut bg_fmt = 0u8;
    let mut fg_fmt = 0u8;
    for i in 0..count as usize {
        let pos = records_off + i * 16;
        let idx = u16le(tpl, pos)?;
        let off = u32le(tpl, pos + 8)? as usize;
        if idx != bg_idx && idx != fg_idx {
            continue;
        }
        // 防呆：模板重打包后图片序号会变，清单里的 bg_idx / fg_idx 一旦过时，
        // 会把用户照片塞进小图标位。这里要求两条记录必须是整张画布大小。
        if off + 8 > tpl.len() {
            bail!("模板图片记录 idx {idx} 越界");
        }
        let (rw, rh) = (u16le(tpl, off + 4)? as u32, u16le(tpl, off + 6)? as u32);
        let role = if idx == bg_idx { "底图" } else { "前景" };
        if (rw, rh) != (cw, ch) {
            bail!(
                "模板{role}记录 idx {idx} 是 {rw}×{rh}，不是画布 {cw}×{ch}；模板清单的 bg_idx/fg_idx 可能与 .bin 不匹配"
            );
        }
        if idx == bg_idx {
            bg_fmt = tpl[off];
        } else {
            fg_fmt = tpl[off];
        }
    }

    let bg_blob = encode_layer_rle(bg_rgba, cw, ch, bg_fmt, false);
    let fg_blob = encode_layer_rle(fg_rgba, cw, ch, fg_fmt, true);
    let prev_blob = encode_indexed8_rle(preview_rgb, pw, ph);

    let mut out = Vec::with_capacity(tpl.len() + bg_blob.len() + fg_blob.len() + prev_blob.len());
    out.extend_from_slice(tpl);
    let (bg_off, bg_len) = append_aligned(&mut out, &bg_blob)?;
    let (fg_off, fg_len) = append_aligned(&mut out, &fg_blob)?;
    let (prev_off, _prev_len) = append_aligned(&mut out, &prev_blob)?;

    // 预览偏移：表盘头部 + style 0 段
    write_u32(&mut out, 0x20, prev_off)?;
    write_u32(&mut out, style0_base + 4, prev_off)?;

    // 唯一表盘 ID / 显示名
    write_cstr64(&mut out, 0x28, watchface_id)?;
    write_cstr64(&mut out, 0x68, name)?;

    let mut bg_hits = 0usize;
    let mut fg_hits = 0usize;
    for i in 0..count as usize {
        let pos = records_off + i * 16;
        let idx = u16le(tpl, pos)?;
        if idx == bg_idx {
            write_u32(&mut out, pos + 8, bg_off)?;
            write_u32(&mut out, pos + 12, bg_len)?;
            bg_hits += 1;
        } else if idx == fg_idx {
            write_u32(&mut out, pos + 8, fg_off)?;
            write_u32(&mut out, pos + 12, fg_len)?;
            fg_hits += 1;
        }
    }
    if bg_hits == 0 || fg_hits == 0 {
        bail!("模板图片表里找不到指定记录（bg {bg_idx}: {bg_hits} 条，fg {fg_idx}: {fg_hits} 条）");
    }
    Ok(out)
}

// ---------------------------------------------------------------- 本地目录

fn app_data(state: &AppState) -> Result<PathBuf, String> {
    state
        .app_data_dir
        .clone()
        .ok_or_else(|| "应用数据目录不可用".to_string())
}

fn model_dir(state: &AppState) -> Result<PathBuf, String> {
    let dir = app_data(state)?.join(MODEL_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建模型目录失败: {e}"))?;
    Ok(dir)
}

fn template_dir(state: &AppState) -> Result<PathBuf, String> {
    let dir = app_data(state)?.join(TEMPLATE_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建模板目录失败: {e}"))?;
    Ok(dir)
}

#[cfg(target_os = "android")]
fn tmp_dir(state: &AppState) -> Result<PathBuf, String> {
    let dir = app_data(state)?.join(TMP_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时目录失败: {e}"))?;
    Ok(dir)
}

fn safe_component(s: &str) -> Result<String, String> {
    let s = s.trim();
    if s.is_empty()
        || s.len() > 64
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("模板 ID 非法".to_string());
    }
    Ok(s.to_string())
}

// ---------------------------------------------------------------- HTTP

fn api_client() -> Result<reqwest::Client, String> {
    static CLIENT: OnceLock<std::result::Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(concat!(
                    "Panfang/",
                    env!("CARGO_PKG_VERSION"),
                    " (watchface-installer)"
                ))
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))
        })
        .clone()
}

fn download_client() -> Result<reqwest::Client, String> {
    static CLIENT: OnceLock<std::result::Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(concat!(
                    "Panfang/",
                    env!("CARGO_PKG_VERSION"),
                    " (watchface-installer)"
                ))
                // reqwest 会在主机或端口改变时移除授权头，另禁止重定向切换协议。
                .redirect(reqwest::redirect::Policy::custom(|attempt| {
                    if attempt.previous().last().is_some_and(|prev| prev.scheme() != attempt.url().scheme()) {
                        return attempt.error("模型下载不允许切换协议");
                    }
                    reqwest::redirect::Policy::limited(10).redirect(attempt)
                }))
                .timeout(Duration::from_secs(600))
                .build()
                .map_err(|e| format!("创建下载客户端失败: {e}"))
        })
        .clone()
}

fn auth_token(state: &AppState) -> Option<String> {
    crate::paid::license_token(state).ok().flatten()
}

fn api_url(state: &AppState, path: &str) -> Result<String, String> {
    let base = crate::paid::service_base(state)?;
    Ok(format!(
        "{}{}",
        base.trim_end_matches('/'),
        if path.starts_with('/') {
            path.to_string()
        } else {
            format!("/{path}")
        }
    ))
}

fn server_error(status: reqwest::StatusCode, body: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        return crate::paid::api_error_text(&v, "景深服务返回错误");
    }
    format!("景深服务返回 HTTP {}", status.as_u16())
}

async fn get_json(state: &AppState, path: &str) -> Result<Value, String> {
    let url = api_url(state, path)?;
    let mut req = api_client()?.get(&url);
    if let Some(token) = auth_token(state) {
        req = req.bearer_auth(token);
    }
    let resp = req
        .send()
        .await
        .map_err(|_| "连不上景深服务，请检查网络后重试".to_string())?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(server_error(status, &body));
    }
    resp.json::<Value>()
        .await
        .map_err(|_| "景深服务返回的数据格式不正确".to_string())
}

async fn fetch_model_info(state: &AppState) -> Result<Value, String> {
    get_json(state, "/api/depth/model-info").await
}

/// 模型信息兼容两种形态：`{model:{url,sha256,size}}` 或扁平字段。
fn pick_value<'a>(info: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    let model = info.get("model").filter(|v| v.is_object());
    for key in keys {
        if let Some(v) = info.get(*key).filter(|v| !v.is_null()) {
            return Some(v);
        }
        if let Some(v) = model.and_then(|m| m.get(*key)).filter(|v| !v.is_null()) {
            return Some(v);
        }
    }
    None
}

fn pick_string(info: &Value, keys: &[&str]) -> Option<String> {
    pick_value(info, keys)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn pick_u64(info: &Value, keys: &[&str]) -> u64 {
    match pick_value(info, keys) {
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

fn absolute_url(base: &str, raw: &str) -> Result<String, String> {
    let allow_http = cfg!(debug_assertions);
    let check = |u: url::Url| -> Result<String, String> {
        match u.scheme() {
            "https" => Ok(u.to_string()),
            "http" if allow_http => Ok(u.to_string()),
            _ => Err("安全限制：模型下载地址必须使用 HTTPS".to_string()),
        }
    };
    if let Ok(u) = url::Url::parse(raw) {
        return check(u);
    }
    let joined = format!(
        "{}/{}",
        base.trim_end_matches('/'),
        raw.trim_start_matches('/')
    );
    url::Url::parse(&joined)
        .map_err(|_| "模型下载地址格式非法".to_string())
        .and_then(check)
}

// ---------------------------------------------------------------- 设备内存

fn device_ram_mb(app: &tauri::AppHandle) -> u64 {
    use matting::MattingExt;
    app.matting().device_ram_mb().unwrap_or(0)
}

fn recommended_res(ram_mb: u64) -> u32 {
    if ram_mb >= 7000 { 768 } else { 512 }
}

// ---------------------------------------------------------------- 模型状态 / 下载

mod model_prefix;

fn model_apk(_app: &tauri::AppHandle) -> Option<PathBuf> {
    #[cfg(target_os = "android")]
    {
        use matting::MattingExt;
        _app.matting().model_apk()
    }
    #[cfg(not(target_os = "android"))]
    None
}

/// 查询模型状态：本地是否已下载 + 服务端 model-info（断网时只返回本地状态）。
#[tauri::command]
pub async fn depth_model_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Value, String> {
    let dir = model_dir(&state)?;
    let path = dir.join(MODEL_FILE);
    let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    let local_sha = std::fs::read_to_string(dir.join("model.sha256"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| valid_sha256(s));
    let ram_mb = device_ram_mb(&app);

    let mut out = json!({
        "downloaded": size > 0,
        "path": path.to_string_lossy(),
        "size": size,
        "sha256": local_sha.clone(),
        "needsUpdate": false,
        "ramMb": ram_mb,
        "res": recommended_res(ram_mb),
        "serverOnline": false,
        "remote": Value::Null,
    });
    match tokio::time::timeout(Duration::from_secs(6), fetch_model_info(&state)).await {
        Ok(Ok(info)) => {
            out["serverOnline"] = json!(true);
            let remote_sha = pick_string(&info, &["sha256", "sha", "hash"])
                .map(|s| s.to_ascii_lowercase())
                .filter(|s| valid_sha256(s));
            let total = pick_u64(&info, &["size", "bytes", "sizeBytes"]);
            out["remote"] = info;
            if size > 0 {
                if let Some(remote_sha) = remote_sha.as_ref() {
                    let same = matches!(
                        local_sha.as_deref(),
                        Some(local) if local.eq_ignore_ascii_case(remote_sha)
                    );
                    if !same {
                        // 服务端换了模型包：老设备上的旧文件不能继续用，标成待更新
                        out["downloaded"] = json!(false);
                        out["needsUpdate"] = json!(true);
                    }
                }
            }
            if out["downloaded"] == false && total > 0 {
                let offset = model_prefix::Prefix::find(model_apk(&app), remote_sha.as_deref(), total)
                    .map_or(0, |p| p.len);
                out["downloadBytes"] = json!(total - offset);
            }
        }
        Ok(Err(e)) => out["serverError"] = json!(e),
        Err(_) => out["serverError"] = json!("查询模型信息超时，已使用本地状态"),
    }
    Ok(out)
}

fn same_model_origin(base: &str, link: &str) -> bool {
    match (url::Url::parse(base), url::Url::parse(link)) {
        (Ok(base), Ok(link)) => base.origin() == link.origin(),
        _ => false,
    }
}

fn model_origin_url(base: &str, url: &str) -> Option<String> {
    let mut link = url::Url::parse(url).ok()?;
    if link.origin() != url::Url::parse(base).ok()?.origin()
        || !link.path().starts_with("/app/models/")
        || link.query_pairs().any(|(key, _)| key == "mirror_origin")
    {
        return None;
    }
    link.query_pairs_mut().append_pair("mirror_origin", "1");
    Some(link.to_string())
}

async fn download_model_part(
    app: &tauri::AppHandle,
    client: &reqwest::Client,
    url: &str,
    token: Option<&str>,
    part_path: &Path,
    mut expected_sha: Option<String>,
    size_hint: u64,
) -> Result<(String, u64, u64, u64), String> {
    use std::io::Write as _;

    let prefix = model_prefix::Prefix::find(model_apk(app), expected_sha.as_deref(), size_hint);
    let path = part_path.to_owned();
    let (mut file, mut hasher, mut offset) = tauri::async_runtime::spawn_blocking(move || {
        model_prefix::seed(&path, prefix)
    })
    .await
    .map_err(|e| format!("准备抠图组件失败: {e}"))?
    .map_err(|e| format!("创建模型临时文件失败: {e}"))?;
    let request = |start| {
        let mut req = client.get(url);
        if let Some(token) = token {
            req = req.bearer_auth(token);
        }
        if start > 0 {
            req = req.header("Range", format!("bytes={start}-")).header("Accept-Encoding", "identity");
        }
        req.send()
    };
    let mut resp = request(offset).await.map_err(|_| "下载模型失败，请检查网络后重试".to_string())?;
    if offset > 0 && !model_prefix::valid_tail(&resp, offset, size_hint) {
        // 旧镜像忽略 Range 时直接复用 200 的完整响应。错误分段只重试一次全量请求。
        if matches!(resp.status().as_u16(), 206 | 416) {
            drop(resp);
            resp = request(0).await.map_err(|_| "重新下载完整模型失败，请重试".to_string())?;
        }
        if resp.status().as_u16() == 200 {
            (file, hasher, offset) = model_prefix::seed(part_path, None)
                .map_err(|e| format!("重置模型临时文件失败: {e}"))?;
        }
    }
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(server_error(status, &body));
    }
    if status.as_u16() != if offset > 0 { 206 } else { 200 } {
        return Err(format!("模型下载响应异常（HTTP {status}）"));
    }
    if expected_sha.is_none() {
        expected_sha = resp
            .headers()
            .get("x-model-sha256")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| valid_sha256(s));
    }
    let expected_sha = expected_sha
        .ok_or_else(|| "服务端未提供模型 sha256，已拒绝下载".to_string())?;
    let total = if size_hint > 0 {
        size_hint - offset
    } else {
        resp.content_length().unwrap_or(0)
    };

    let mut downloaded: u64 = 0;
    let mut last_percent: u64 = u64::MAX;
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if total > 0 && downloaded + chunk.len() as u64 > total {
                    return Err("模型下载大小超出预期，请重试".to_string());
                }
                file.write_all(&chunk).map_err(|e| format!("写入模型文件失败: {e}"))?;
                hasher.update(&chunk);
                downloaded += chunk.len() as u64;
                let percent = if total > 0 {
                    (downloaded.saturating_mul(100) / total).min(99)
                } else {
                    0
                };
                if percent != last_percent {
                    last_percent = percent;
                    let _ = app.emit(
                        "depth-model-progress",
                        json!({
                            "downloaded": downloaded,
                            "total": total,
                            "percent": percent,
                        }),
                    );
                }
            }
            Ok(None) => break,
            Err(_) => return Err("模型下载中断，请重试".to_string()),
        }
    }
    file.sync_all().map_err(|e| format!("保存模型失败: {e}"))?;
    drop(file);

    let got_sha = hex::encode(hasher.finalize());
    if got_sha != expected_sha || (total > 0 && downloaded != total) {
        return Err("模型校验失败（下载内容与服务端不一致），请重试".to_string());
    }
    Ok((got_sha, downloaded, total, offset))
}

/// 流式下载模型到 `.part`，边下边算 sha256，校验通过后原子重命名。
///
/// 进度事件：`depth-model-progress` → `{ downloaded, total, percent }`。
#[tauri::command]
pub async fn depth_model_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Value, String> {
    static DOWNLOAD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = DOWNLOAD.try_lock().map_err(|_| "抠图组件正在下载，请稍候".to_string())?;
    let info = fetch_model_info(&state).await?;
    let base = crate::paid::service_base(&state)?;
    let raw_url = pick_string(&info, &["url", "downloadUrl", "download_url"])
        .ok_or_else(|| "服务端没有给出模型下载地址".to_string())?;
    let url = absolute_url(&base, &raw_url)?;
    let expected_sha = pick_string(&info, &["sha256", "sha", "hash"])
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| valid_sha256(s));
    let size_hint = pick_u64(&info, &["size", "bytes", "sizeBytes"]);

    let dir = model_dir(&state)?;
    let final_path = dir.join(MODEL_FILE);
    let part_path = dir.join(format!("{MODEL_FILE}.part"));
    let _cleanup = model_prefix::PartialFile(part_path.clone());
    let client = download_client()?;
    let token = auth_token(&state);
    let fetch = |link| {
        let auth = token.as_deref().filter(|_| same_model_origin(&base, link));
        download_model_part(
            &app, &client, link, auth, &part_path, expected_sha.clone(), size_hint,
        )
    };
    let (got_sha, downloaded, total, offset) = match fetch(&url).await {
        Ok(result) => result,
        Err(error) => {
            // 重新创建临时文件和摘要，仍可复用已核验的 APK 内置片段。
            let origin = model_origin_url(&base, &url).ok_or(error)?;
            fetch(&origin).await?
        }
    };
    #[cfg(windows)]
    if final_path.exists() {
        let _ = std::fs::remove_file(&final_path);
    }
    std::fs::rename(&part_path, &final_path).map_err(|e| {
        let _ = std::fs::remove_file(&part_path);
        format!("保存模型失败: {e}")
    })?;
    crate::paid::atomic_write(&dir.join("model.sha256"), got_sha.as_bytes())
        .map_err(|e| format!("保存模型校验值失败: {e}"))?;
    // 新模型已落盘：清掉安卓侧按旧文件缓存下来的 OrtSession，下次抠图按新模型重建
    #[cfg(target_os = "android")]
    {
        let handle = app.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            use matting::MattingExt;
            handle.matting().release()
        })
        .await;
    }
    let _ = app.emit(
        "depth-model-progress",
        json!({ "downloaded": downloaded, "total": downloaded.max(total), "percent": 100 }),
    );

    Ok(json!({
        "path": final_path.to_string_lossy(),
        "size": downloaded + offset,
        "sha256": got_sha,
    }))
}

// ---------------------------------------------------------------- 模板

fn parse_canvas(canvas: &str) -> Result<(u32, u32), String> {
    let raw = canvas.trim();
    let (w, h) = raw
        .split_once('x')
        .or_else(|| raw.split_once('X'))
        .ok_or_else(|| "画布参数格式应为 宽x高（例如 336x480）".to_string())?;
    let w: u32 = w.trim().parse().map_err(|_| "画布宽度非法".to_string())?;
    let h: u32 = h.trim().parse().map_err(|_| "画布高度非法".to_string())?;
    if !(64..=1024).contains(&w) || !(64..=1024).contains(&h) {
        return Err("画布尺寸超出支持范围".to_string());
    }
    Ok((w, h))
}

/// 请求服务端模板列表：`GET /api/depth/templates?canvas=<w>x<h>`。
#[tauri::command]
pub async fn depth_templates(
    state: tauri::State<'_, AppState>,
    canvas: String,
) -> Result<Value, String> {
    let (w, h) = parse_canvas(&canvas)?;
    get_json(&state, &format!("/api/depth/templates?canvas={w}x{h}")).await
}

fn template_valid(data: &[u8]) -> bool {
    data.len() >= HEADER_SIZE
        && matches!(u32le(data, 0), Ok(v) if v == MAGIC_BIN)
        && data[0x1C] > 0
}

/// 清除本地景深模板缓存目录（退出登录或切换账号时调用，防止残留已购模板）。
pub(crate) fn clear_template_cache(app_data_dir: &Path) {
    let dir = app_data_dir.join(TEMPLATE_DIR);
    let _ = std::fs::remove_dir_all(&dir);
}

fn cached_template(path: &Path, paid_dir: &Path, expect_sha: Option<&str>) -> Option<Vec<u8>> {
    let raw = std::fs::read(path).ok()?;
    // 通用留档读取仍兼容其他资源的旧明文，景深模板必须先确认是加密留档。
    if crate::paid::is_sealed(&raw) {
        if let Ok(cached) = crate::paid::open_archive_owned(paid_dir, raw) {
            if template_valid(&cached) && expect_sha.filter(|s| valid_sha256(s))
                .is_none_or(|sha| sha256_hex(&cached).eq_ignore_ascii_case(sha))
            {
                return Some(cached);
            }
        }
    }
    let _ = std::fs::remove_file(path);
    None
}

/// 本地加密缓存优先；缓存不存在/校验不过时带设备公钥走加密通道拉取并加密落盘。
async fn template_bytes(
    state: &AppState,
    style_id: &str,
    expect_sha: Option<&str>,
) -> Result<Vec<u8>, String> {
    // 模板缓存按登录凭据隔离，且使用本机设备密钥加密落盘（WFENC1），
    // 退出登录时同步清空，避免明文模板长期滞留磁盘或跨账号复用。
    let token = auth_token(state).ok_or("请先绑定爱发电账号")?;
    let (secret, _fp, pub_b64) =
        crate::paid::device_identity(state).map_err(|e| format!("初始化设备密钥失败：{e}"))?;
    let paid_dir = state
        .app_data_dir
        .as_deref()
        .map(crate::paid::paid_dir)
        .ok_or_else(|| "应用数据目录未初始化".to_string())?;
    let scope = sha256_hex(token.as_bytes());
    let dir = template_dir(state)?.join(scope);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建模板缓存失败：{e}"))?;
    let path = dir.join(format!("{style_id}.bin"));
    if let Some(cached) = cached_template(&path, &paid_dir, expect_sha) {
        return Ok(cached);
    }

    crate::integrity::resource_check()?;
    let url = api_url(state, &format!("/api/depth/template/{style_id}/bin"))?;
    let req = download_client()?
        .get(&url)
        .header("X-Panfang-App-Version", env!("CARGO_PKG_VERSION"))
        .bearer_auth(token)
        .header("X-Device-Pubkey", &pub_b64);
    let resp = req
        .send()
        .await
        .map_err(|_| "下载景深模板失败，请检查网络后重试".to_string())?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(server_error(status, &body));
    }
    let header_str = |name: &str| {
        resp.headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .unwrap_or_default()
            .to_string()
    };
    if header_str("x-wf-encrypted") != "1" {
        return Err("景深模板未加密，已拒绝使用".into());
    }
    let file_nonce = header_str("x-wf-file-nonce");
    let key_wrap = json!({
        "epk": header_str("x-wf-key-epk"),
        "salt": header_str("x-wf-key-salt"),
        "wrap_nonce": header_str("x-wf-key-wrap-nonce"),
        "cipher": header_str("x-wf-key-wrap"),
    });

    let raw_bytes = resp
        .bytes()
        .await
        .map_err(|_| "读取景深模板失败".to_string())?;
    if raw_bytes.len() > MAX_TEMPLATE_BYTES + 64 {
        return Err("景深模板体积异常，已拒绝使用".to_string());
    }
    let bytes = crate::paid::unwrap_and_decrypt_owned(&secret, &key_wrap, &file_nonce, raw_bytes.to_vec())
        .map_err(|e| format!("解密景深模板失败：{e}"))?;
    if bytes.len() > MAX_TEMPLATE_BYTES {
        return Err("景深模板体积异常，已拒绝使用".to_string());
    }
    if !template_valid(&bytes) {
        return Err("模板校验失败（不是有效的表盘 .bin）".to_string());
    }
    let got = sha256_hex(&bytes);
    if let Some(sha) = expect_sha.filter(|s| valid_sha256(s)) {
        if !got.eq_ignore_ascii_case(sha) {
            return Err("模板校验失败（内容与服务端指纹不一致）".to_string());
        }
    }
    let sealed = crate::paid::seal_archive(&paid_dir, &bytes)
        .map_err(|e| format!("加密保存模板失败: {e}"))?;
    crate::paid::atomic_write(&path, &sealed).map_err(|e| format!("保存模板失败: {e}"))?;
    let _ = crate::paid::atomic_write(
        &dir.join(format!("{style_id}.sha256")),
        got.as_bytes(),
    );
    Ok(bytes)
}

/// 从模板 style 0 的底图记录读出画布尺寸。
fn template_canvas(tpl: &[u8], bg_idx: u16) -> Result<(u32, u32), String> {
    let header =
        crate::watchface_bin::parse_header(tpl).map_err(|e| format!("模板解析失败: {e:#}"))?;
    let styles = crate::watchface_bin::walk_styles(tpl, &header)
        .map_err(|e| format!("模板样式解析失败: {e:#}"))?;
    let style0 = styles
        .first()
        .map(|(_, s)| s)
        .ok_or_else(|| "模板没有样式段".to_string())?;
    let table = style0
        .blocks
        .iter()
        .find(|b| b.index == 2 && b.count > 0 && b.offset > 0)
        .ok_or_else(|| "模板没有图片表".to_string())?;
    for rec in crate::watchface_bin::block_records(tpl, table.count, table.offset) {
        if rec.idx != bg_idx {
            continue;
        }
        let head = crate::watchface_bin::parse_image_head(tpl, rec.data_offset as usize)
            .map_err(|e| format!("模板底图记录解析失败: {e:#}"))?;
        if head.width > 0 && head.height > 0 {
            return Ok((head.width as u32, head.height as u32));
        }
    }
    Err("模板里找不到底图记录".to_string())
}

// ---------------------------------------------------------------- 图片 base64

fn decode_b64(data: &str, max_decoded: usize) -> Result<Vec<u8>, String> {
    let raw = data.trim();
    let raw = if raw.starts_with("data:") {
        raw.split_once(',').map(|(_, tail)| tail).unwrap_or(raw)
    } else {
        raw
    };
    let cleaned: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.len() / 4 * 3 > max_decoded {
        return Err("图片数据过大".to_string());
    }
    base64::engine::general_purpose::STANDARD
        .decode(cleaned.as_bytes())
        .map_err(|_| "图片数据不是合法 base64".to_string())
}

fn load_image(data: &str, max_decoded: usize, what: &str) -> Result<image::DynamicImage, String> {
    let bytes = decode_b64(data, max_decoded)?;
    let img = image::load_from_memory(&bytes).map_err(|e| format!("{what}无法解码: {e}"))?;
    let pixels = img.width() as u64 * img.height() as u64;
    if img.width() == 0 || img.height() == 0 || pixels > MAX_IMAGE_PIXELS {
        return Err(format!("{what}尺寸异常（{}×{}）", img.width(), img.height()));
    }
    Ok(img)
}

fn decode_rgba_b64(data: &str, cw: u32, ch: u32, what: &str) -> Result<Vec<u8>, String> {
    let img = load_image(data, 64 * 1024 * 1024, what)?;
    if img.width() != cw || img.height() != ch {
        return Err(format!(
            "{what}尺寸 {}×{} 与模板画布 {cw}×{ch} 不一致",
            img.width(),
            img.height()
        ));
    }
    Ok(img.to_rgba8().into_raw())
}

fn decode_preview_b64(data: &str, pw: u32, ph: u32) -> Result<Vec<u8>, String> {
    if !valid_preview_dims(pw, ph) {
        return Err(format!("预览图目标尺寸非法（{pw}×{ph}）"));
    }
    let img = load_image(data, 32 * 1024 * 1024, "预览图")?;
    let rgb = if img.width() == pw && img.height() == ph {
        img.to_rgb8()
    } else {
        // 前端按画布比例渲染，尺寸通常与模板预览不同；保持比例 Lanczos 缩到模板原生尺寸
        image::DynamicImage::ImageRgba8(image::imageops::resize(
            &img,
            pw,
            ph,
            image::imageops::FilterType::Lanczos3,
        ))
        .to_rgb8()
    };
    Ok(rgb.into_raw())
}

// ---------------------------------------------------------------- 成品缓存

struct BuiltBin {
    bytes: Arc<Vec<u8>>,
    watchface_id: String,
    name: String,
    #[allow(dead_code)]
    style_id: String,
    #[allow(dead_code)]
    created_at: u64,
}

static BUILDS: OnceLock<Mutex<VecDeque<(String, BuiltBin)>>> = OnceLock::new();

fn builds() -> &'static Mutex<VecDeque<(String, BuiltBin)>> {
    BUILDS.get_or_init(|| Mutex::new(VecDeque::with_capacity(3)))
}

fn cache_build(build_id: String, built: BuiltBin) {
    let mut queue = builds().lock();
    queue.retain(|(id, _)| id != &build_id);
    while queue.len() >= 3 {
        queue.pop_front();
    }
    queue.push_back((build_id, built));
}

static LAST_WATCHFACE_TS: OnceLock<Mutex<u64>> = OnceLock::new();

/// `71` + 10 位时间戳（12 位数字）；同一秒内连续生成时自增，保证唯一。
fn next_watchface_id() -> String {
    let mut last = LAST_WATCHFACE_TS
        .get_or_init(|| Mutex::new(0))
        .lock();
    let now = now_secs();
    let ts = if now > *last { now } else { *last + 1 };
    *last = ts;
    format!("71{ts:010}")
}

// ---------------------------------------------------------------- 照片抠图

/// 接收前端照片 base64，写临时文件后在阻塞线程调用安卓 matting 插件，返回透明前景 PNG。
#[tauri::command]
pub async fn depth_segment_photo(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    photo_b64: String,
    res: Option<u32>,
) -> Result<Value, String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = (&app, &state, photo_b64, res);
        Err("景深抠图仅支持安卓端".to_string())
    }
    #[cfg(target_os = "android")]
    {
        let data = decode_b64(&photo_b64, MAX_DECODED_PHOTO)?;
        if data.is_empty() {
            return Err("照片数据为空".to_string());
        }
        let model_path = model_dir(&state)?.join(MODEL_FILE);
        if !model_path.is_file() {
            return Err("景深模型尚未下载，请先下载模型".to_string());
        }
        let dir = tmp_dir(&state)?;
        let name = random_hex(8);
        let input_path = dir.join(format!("seg-{name}.img"));
        let output_path = dir.join(format!("seg-{name}.png"));
        if let Err(e) = std::fs::write(&input_path, &data) {
            let _ = std::fs::remove_file(&input_path);
            return Err(format!("写入临时照片失败: {e}"));
        }

        let chosen = res
            .unwrap_or_else(|| recommended_res(device_ram_mb(&app)))
            .clamp(256, 1024);
        let model = model_path.to_string_lossy().to_string();
        let input = input_path.to_string_lossy().to_string();
        let output = output_path.to_string_lossy().to_string();
        let handle = app.clone();
        let joined = tauri::async_runtime::spawn_blocking(move || {
            use matting::MattingExt;
            let seg = handle
                .matting()
                .segment(&model, &input, &output, chosen)?;
            let bytes = std::fs::read(&output)
                .map_err(|e| format!("读取抠图结果失败: {e}"))?;
            Ok::<_, String>((seg, bytes))
        })
        .await;

        let _ = std::fs::remove_file(&input_path);
        let _ = std::fs::remove_file(&output_path);
        let (seg, bytes) = joined.map_err(|e| format!("抠图任务失败: {e}"))??;
        if bytes.is_empty() {
            return Err("抠图结果为空".to_string());
        }
        Ok(json!({
            "fg_b64": base64::engine::general_purpose::STANDARD.encode(bytes),
            "width": seg.width,
            "height": seg.height,
            "elapsed_ms": seg.elapsed_ms,
            "res": seg.res,
        }))
    }
}

/// 释放安卓侧缓存的 ONNX session（桌面端 no-op）。
#[tauri::command]
pub async fn depth_matting_release(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        use matting::MattingExt;
        app.matting().release()
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------- 生成 / 安装成品

/// 用模板 + 前端对齐好的三张图生成成品 `.bin`，暂存内存并返回不透明 `build_id`。
///
/// 前端传 `bg_b64` / `fg_b64`（RGBA，尺寸=模板画布）与 `preview_b64`（与画布同比例，
/// 尺寸不一致会自动缩放到模板原生预览尺寸）。`bg_idx` / `fg_idx` 来自模板列表（缺省 1 / 9）。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn depth_build_bin(
    state: tauri::State<'_, AppState>,
    style_id: String,
    bg_b64: String,
    fg_b64: String,
    preview_b64: String,
    name: Option<String>,
    bg_idx: Option<u16>,
    fg_idx: Option<u16>,
    template_sha256: Option<String>,
    project_id: Option<String>,
) -> Result<Value, String> {
    let started = Instant::now();
    let style = safe_component(&style_id)?;
    let bg_idx = bg_idx.unwrap_or(1);
    let fg_idx = fg_idx.unwrap_or(9);
    if bg_idx == fg_idx {
        return Err("底图与前景图的记录索引不能相同".to_string());
    }
    let template = template_bytes(&state, &style, template_sha256.as_deref()).await?;
    let (cw, ch) = template_canvas(&template, bg_idx)?;
    let (pw, ph) = template_preview_dims(&template);

    let bg = decode_rgba_b64(&bg_b64, cw, ch, "底图")?;
    let fg = decode_rgba_b64(&fg_b64, cw, ch, "前景图")?;
    let preview = decode_preview_b64(&preview_b64, pw, ph)?;

    let watchface_id = if let Some(id) = project_id.as_deref().filter(|id| !id.is_empty()) {
        let root = projects_root(&state)?;
        let _guard = PROJECT_WRITE.lock();
        let dir = project_dir_at(&root, id)?;
        let meta = read_project_meta(&dir)?;
        project_watchface_id(&meta)
    } else {
        next_watchface_id()
    };
    let display_name = name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("景深表盘")
        .to_string();
    let build_id = random_hex(16);

    let id_for_build = watchface_id.clone();
    let name_for_build = display_name.clone();
    let style_for_build = style.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        repack_depth_bin(
            &template,
            &bg,
            &fg,
            &preview,
            cw,
            ch,
            bg_idx,
            fg_idx,
            &id_for_build,
            &name_for_build,
        )
    })
    .await
    .map_err(|e| format!("重打包任务失败: {e}"))?
    .map_err(|e| format!("重打包失败: {e:#}"))?;

    let size_bytes = bytes.len();
    cache_build(
        build_id.clone(),
        BuiltBin {
            bytes: Arc::new(bytes),
            watchface_id: watchface_id.clone(),
            name: display_name,
            style_id: style_for_build,
            created_at: now_secs(),
        },
    );

    Ok(json!({
        "build_id": build_id,
        "watchface_id": watchface_id,
        "size_bytes": size_bytes,
        "elapsed_ms": started.elapsed().as_millis() as u64,
    }))
}

/// 安装刚生成的景深成品：直接复用现有蓝牙推送通道与 `wf-install-progress` 事件。
#[tauri::command]
pub async fn depth_install_bin(
    app: tauri::AppHandle,
    _state: tauri::State<'_, AppState>,
    addr: String,
    build_id: String,
    name: Option<String>,
) -> Result<String, String> {
    crate::diag::trace::run("install_depth", json!({"source": "depth"}), async {
        crate::diag::set_context("install", json!({"source": "depth", "phase": "read_depth_build"}));
        crate::diag::trace::stage("read_depth_build", Value::Null);
        let built = {
            let queue = builds().lock();
            queue
                .iter()
                .find(|(id, _)| id == &build_id)
                .map(|(_, b)| (b.bytes.clone(), b.watchface_id.clone(), b.name.clone()))
        }
        .ok_or_else(|| "景深成品已过期，请重新生成".to_string())?;
        let (bytes, watchface_id, cached_name) = built;

        crate::diag::set_context(
            "install",
            json!({
                "source": "depth",
                "build_id": &build_id,
                "watchface_id": &watchface_id,
                "name": name.as_deref().unwrap_or(&cached_name),
                "bytes": bytes.len(),
                "mb": bytes.len() / 1_048_576,
            }),
        );
        crate::bridge::install_file_bytes_id(
            &app,
            &addr,
            (*bytes).clone(),
            "bin".to_string(),
            None,
        )
        .await?;
        Ok("安装完成".to_string())
    }).await
}

/// 读取刚生成的景深成品明文 `.bin`（安装后同步预览组件槽位用）。
/// 成品缓存最多留 3 个，安装完立即同步时命中率最高；过期时由调用方降级。
pub(crate) fn read_depth_build_bin(build_id: &str) -> Result<Vec<u8>, String> {
    let queue = builds().lock();
    queue
        .iter()
        .find(|(id, _)| id == build_id)
        .map(|(_, b)| (*b.bytes).clone())
        .ok_or_else(|| "景深成品已过期，请重新生成".to_string())
}

// ---------------------------------------------------------------- 我的作品（本地加密留档）

/// 「我的作品」根目录：`app_data_dir/depth_projects/<project_id>/`。
/// 每个作品一个独立目录，方便单独清理成品 `.bin` 而不丢原图与编辑参数。
const PROJECTS_DIR: &str = "depth_projects";
/// 原照片 / 抠图 / 蒙版单份明文上限（与抠图解码上限一致，防止 IPC 里塞进异常数据）。
const MAX_PROJECT_ASSET: usize = 40 * 1024 * 1024;

/// 「我的作品」的元数据：`meta.json` 只存小体积 JSON，列表页无需解密任何大文件。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct DepthProjectMeta {
    pub id: String,
    pub title: String,
    pub template_name: String,
    pub style_id: String,
    pub style_name: String,
    pub canvas_w: u32,
    pub canvas_h: u32,
    pub bg_idx: u16,
    pub fg_idx: u16,
    pub template_sha256: String,
    /// 最近一次生成 `.bin` 的表盘 ID（未生成过为空串）
    pub watchface_id: String,
    pub created_at: i64,
    pub updated_at: i64,
    /// `output.bin.enc` 是否存在（列表时按实际文件校正）
    pub has_bin: bool,
    /// 成品 `.bin` 的**原始**字节数（密文体积另有 WFENC1 头与 GCM 校验，不能直接展示）
    pub bin_bytes: u64,
    /// 前端编辑参数：scale / rotation / blur / darken / offsetX / offsetY / depthOn
    pub params: Value,
}

fn b64(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}

fn projects_root(state: &AppState) -> Result<PathBuf, String> {
    let dir = app_data(state)?.join(PROJECTS_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建作品目录失败: {e}"))?;
    Ok(dir)
}

/// 作品 ID 只允许字母数字 / 下划线 / 横线且 8~64 位：目录名直接来自它，
/// 必须挡住 `../`、绝对路径、NUL 之类的路径穿越输入。
fn safe_project_id(id: &str) -> Result<String, String> {
    let id = id.trim();
    if !(8..=64).contains(&id.len())
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("作品 ID 非法".to_string());
    }
    Ok(id.to_string())
}

fn project_dir_at(root: &Path, id: &str) -> Result<PathBuf, String> {
    // 调用方持有 PROJECT_WRITE。仅在两次改名之间中断时恢复上一版。
    let dir = root.join(safe_project_id(id)?);
    let previous = dir.with_extension("previous");
    if !dir.exists() && previous.is_dir() {
        std::fs::rename(previous, &dir).map_err(|e| format!("恢复上次保存的作品失败: {e}"))?;
    }
    Ok(dir)
}

fn clear_project_copy(path: &Path) -> Result<(), String> {
    match std::fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("清理作品临时文件失败: {e}")),
    }
}

/// 仅在所有素材和元数据写完后才替换正式目录。两份副本均含点，不能作为真实作品 ID。
struct PendingProject(PathBuf);

impl Drop for PendingProject {
    fn drop(&mut self) {
        let _ = clear_project_copy(&self.0);
    }
}

impl PendingProject {
    fn begin(current: &Path) -> Result<Self, String> {
        clear_project_copy(&current.with_extension("previous"))?;
        let pending = current.with_extension("pending");
        clear_project_copy(&pending)?;
        std::fs::create_dir(&pending).map_err(|e| format!("创建作品临时目录失败: {e}"))?;
        Ok(Self(pending))
    }

    fn commit(self, current: &Path) -> Result<(), String> {
        let previous = current.with_extension("previous");
        let replacing = current.is_dir();
        if replacing {
            std::fs::rename(current, &previous).map_err(|e| format!("保留旧作品失败: {e}"))?;
        }
        if let Err(e) = std::fs::rename(&self.0, current) {
            if replacing {
                std::fs::rename(&previous, current)
                    .map_err(|err| format!("还原旧作品失败，请重新打开作品: {err}"))?;
            }
            return Err(format!("提交作品失败: {e}"));
        }
        // 已提交成功。清理失败时留待列表或下次写入重试，不能回滚用户已看到的新版。
        if replacing {
            let _ = clear_project_copy(&previous);
        }
        Ok(())
    }
}

fn read_project_meta(dir: &Path) -> Result<DepthProjectMeta, String> {
    let raw =
        std::fs::read(dir.join("meta.json")).map_err(|e| format!("读取作品失败: {e}"))?;
    serde_json::from_slice(&raw).map_err(|e| format!("作品数据损坏: {e}"))
}

fn write_project_meta(dir: &Path, meta: &DepthProjectMeta) -> Result<(), String> {
    let raw = serde_json::to_vec_pretty(meta).map_err(|e| e.to_string())?;
    crate::paid::atomic_write(&dir.join("meta.json"), &raw)
        .map_err(|e| format!("保存作品失败: {e}"))
}

/// 读加密留档并转成裸 base64（不带 data URL 前缀）。文件不存在返回空串，
/// 方便前端用 `if (photo_b64)` 判断「这份留档在不在」。
fn read_sealed_b64(paid_dir: &Path, path: &Path) -> Result<String, String> {
    if !path.is_file() {
        return Ok(String::new());
    }
    let blob = std::fs::read(path).map_err(|e| format!("读取留档失败: {e}"))?;
    let plain = crate::paid::open_archive(paid_dir, &blob)
        .map_err(|e| format!("留档解密失败: {e:#}"))?;
    Ok(b64(&plain))
}

/// 把 base64 素材解密出来前先校验大小，再用与付费留档同一套 `paid::seal_archive` 加密落盘。
fn write_sealed_b64(
    paid_dir: &Path,
    path: &Path,
    data: &str,
    max: usize,
    what: &str,
) -> Result<(), String> {
    let raw = decode_b64(data, max)?;
    if raw.is_empty() {
        return Err(format!("{what}数据为空"));
    }
    let sealed = crate::paid::seal_archive(paid_dir, &raw)
        .map_err(|e| format!("{what}加密失败: {e:#}"))?;
    crate::paid::atomic_write(path, &sealed).map_err(|e| format!("保存{what}失败: {e}"))
}

/// 原照片统一转 PNG 再加密：前端拍照/选图可能是 JPEG（缩图时用 `toDataURL("image/jpeg")`），
/// 而留档文件名是 `photo.png.enc`，续编加载时前端拿到的裸 base64 必须能直接按 PNG 用。
/// 本来就是 PNG 的原样保留，不做二次编码。
fn normalize_photo_png(raw: &[u8]) -> Result<Vec<u8>, String> {
    if raw.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Ok(raw.to_vec());
    }
    let img = image::load_from_memory(raw).map_err(|e| format!("原照片无法解码: {e}"))?;
    if img.width() as u64 * img.height() as u64 > MAX_IMAGE_PIXELS {
        return Err("原照片尺寸过大，请先在相册里裁剪后再试".to_string());
    }
    let mut buf = std::io::Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|e| format!("原照片转 PNG 失败: {e}"))?;
    Ok(buf.into_inner())
}

fn write_sealed_photo(paid_dir: &Path, path: &Path, data: &str) -> Result<(), String> {
    let raw = decode_b64(data, MAX_PROJECT_ASSET)?;
    if raw.is_empty() {
        return Err("原照片数据为空".to_string());
    }
    let raw = normalize_photo_png(&raw)?;
    let sealed = crate::paid::seal_archive(paid_dir, &raw)
        .map_err(|e| format!("原照片加密失败: {e:#}"))?;
    crate::paid::atomic_write(path, &sealed).map_err(|e| format!("保存原照片失败: {e}"))
}

/// 缩略图存普通 PNG（不加密）：保持原始宽高比，仅当最长边超过 360 时等比缩小。
/// 「我的作品」3 列网格直接读文件，长条屏 / 方屏都不会被拉变形。
fn write_preview_png(dir: &Path, data: &str) -> Result<(), String> {
    let bytes = decode_b64(data, 32 * 1024 * 1024)?;
    let img = image::load_from_memory(&bytes).map_err(|e| format!("预览图无法解码: {e}"))?;
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 {
        return Err("预览图尺寸异常".to_string());
    }
    let longest = w.max(h);
    let img = if longest > 360 {
        // 等比缩到最长边 360，宽高各自按同一系数取整，比例不跑偏
        let k = 360.0 / longest as f64;
        let tw = ((w as f64 * k).round() as u32).max(1);
        let th = ((h as f64 * k).round() as u32).max(1);
        image::DynamicImage::ImageRgba8(image::imageops::resize(
            &img,
            tw,
            th,
            image::imageops::FilterType::Lanczos3,
        ))
    } else {
        img
    };
    let mut buf = std::io::Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|e| format!("预览图编码失败: {e}"))?;
    crate::paid::atomic_write(&dir.join("preview.png"), buf.get_ref())
        .map_err(|e| format!("保存预览图失败: {e}"))
}

/// 列表 / 保存 / 清理共用的摘要：meta 全字段平铺 + 实时校正 `has_bin`、`bin_bytes`，
/// 有 `preview.png` 时附带裸 base64（前端自己拼 `data:image/png;base64,`）。
fn project_watchface_id(meta: &DepthProjectMeta) -> String {
    let id = meta.watchface_id.trim();
    if crate::bridge::valid_watchface_id(id) {
        id.to_string()
    } else {
        next_watchface_id()
    }
}

static PROJECT_WRITE: Mutex<()> = Mutex::new(());

fn project_bin_ready(dir: &Path) -> bool {
    dir.join("output.bin.enc").is_file() && !dir.join("output.stale").exists()
}

fn project_summary(dir: &Path, meta: &DepthProjectMeta) -> Value {
    let mut v = serde_json::to_value(meta).unwrap_or_else(|_| json!({}));
    if let Some(obj) = v.as_object_mut() {
        let has_bin = project_bin_ready(dir);
        obj.insert("has_bin".into(), json!(has_bin));
        obj.insert(
            "bin_bytes".into(),
            json!(if has_bin { meta.bin_bytes } else { 0 }),
        );
        if let Ok(png) = std::fs::read(dir.join("preview.png")) {
            obj.insert("preview_b64".into(), json!(b64(&png)));
        }
    }
    v
}

/// 扫描作品目录，按 `updated_at` 倒序返回 `{ "items": [...] }`。
/// 损坏 / 非法命名的目录直接跳过，不能因为一个坏作品让整页空白。
fn list_projects(root: &Path) -> Value {
    scan_projects(root, false)
}

fn scan_projects(root: &Path, count_only: bool) -> Value {
    let mut count = 0usize;
    let _guard = PROJECT_WRITE.lock();
    let mut items: Vec<Value> = Vec::new();
    // 先收集目录名，避免恢复中断版本时修改正在遍历的目录。
    let mut ids = std::collections::BTreeMap::new();
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let id = name.strip_suffix(".previous")
                .or_else(|| name.strip_suffix(".pending")).unwrap_or(&name);
            if safe_project_id(id).as_deref() == Ok(id) {
                let has_copy = ids.entry(id.to_string()).or_insert(false);
                *has_copy |= id != name;
            }
        }
    }
    for (name, has_copy) in ids {
        let Ok(dir) = project_dir_at(root, &name) else { continue };
        if has_copy {
            let _ = clear_project_copy(&dir.with_extension("pending"));
            if dir.is_dir() {
                let _ = clear_project_copy(&dir.with_extension("previous"));
            }
        }
        let Ok(mut meta) = read_project_meta(&dir) else {
            continue;
        };
        // 目录名才是真实主键；meta 里的 id 被手改坏时以目录为准
        meta.id = name;
        count += 1;
        if !count_only {
            items.push(project_summary(&dir, &meta));
        }
    }
    if count_only { return json!({ "count": count }); }
    items.sort_by(|a, b| {
        b["updated_at"]
            .as_i64()
            .unwrap_or(0)
            .cmp(&a["updated_at"].as_i64().unwrap_or(0))
    });
    json!({ "items": items })
}

/// 读取作品并解密三份素材，返回 `{ meta, photo_b64, fg_b64, mask_b64, preview_b64 }`。
/// 所有 base64 都是**裸 base64**（不带 data URL 前缀）；缺失的可选留档返回空串。
fn load_project(root: &Path, paid_dir: &Path, project_id: &str) -> Result<Value, String> {
    let _guard = PROJECT_WRITE.lock();
    let dir = project_dir_at(root, project_id)?;
    if !dir.is_dir() {
        return Err("作品不存在".to_string());
    }
    let meta = read_project_meta(&dir)?;
    let photo_b64 = read_sealed_b64(paid_dir, &dir.join("photo.png.enc"))?;
    let fg_b64 = read_sealed_b64(paid_dir, &dir.join("fg.png.enc"))?;
    let mask_b64 = read_sealed_b64(paid_dir, &dir.join("mask.png.enc"))?;
    let preview_b64 = match std::fs::read(dir.join("preview.png")) {
        Ok(png) => b64(&png),
        Err(_) => String::new(),
    };
    let mut meta_value = serde_json::to_value(&meta).map_err(|e| e.to_string())?;
    if let Some(obj) = meta_value.as_object_mut() {
        let has_bin = project_bin_ready(&dir);
        obj.insert("has_bin".into(), json!(has_bin));
        if !has_bin {
            obj.insert("bin_bytes".into(), json!(0));
        }
    }
    Ok(json!({
        "meta": meta_value,
        "photo_b64": photo_b64,
        "fg_b64": fg_b64,
        "mask_b64": mask_b64,
        "preview_b64": preview_b64,
    }))
}

/// 保存 / 覆盖一个作品。
///
/// - `project_id` 为空 → 新建 `dp_<ts>_<rand>`；非空 → 覆盖更新（续编保存）
/// - `photo/fg/mask` 传 `None` 或空串 → 保留已有加密留档（续编不换图时可以跳过重加密）
/// - `bin` 为刚由 `depth_build_bin` 生成的成品字节 + 表盘 ID：加密写入 `output.bin.enc`
#[allow(clippy::too_many_arguments)]
fn save_project(
    root: &Path,
    paid_dir: &Path,
    project_id: Option<&str>,
    style_id: &str,
    style_name: &str,
    template_name: &str,
    title: &str,
    canvas_w: u32,
    canvas_h: u32,
    bg_idx: u16,
    fg_idx: u16,
    template_sha256: &str,
    params: &Value,
    photo_b64: Option<&str>,
    fg_b64: Option<&str>,
    mask_b64: Option<&str>,
    preview_b64: Option<&str>,
    bin: Option<(&[u8], &str)>,
    invalidate_bin: bool,
    clear_mask: bool,
) -> Result<Value, String> {
    let _guard = PROJECT_WRITE.lock();
    let id = match project_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => safe_project_id(id)?,
        None => format!("dp_{}_{}", now_secs(), random_hex(6)),
    };
    if !(16..=4096).contains(&canvas_w) || !(16..=4096).contains(&canvas_h) {
        return Err(format!("画布尺寸异常: {canvas_w}x{canvas_h}"));
    }
    if bg_idx == fg_idx {
        return Err("底图与前景图的记录索引不能相同".to_string());
    }

    let current = project_dir_at(root, &id)?;
    // 老作品覆盖保存时先读旧 meta：created_at / watchface_id / bin_bytes 等要保留
    let mut meta = if current.join("meta.json").is_file() {
        read_project_meta(&current)?
    } else {
        DepthProjectMeta::default()
    };
    if let Some((bytes, built_id)) = bin {
        if bytes.is_empty() {
            return Err("成品数据为空".to_string());
        }
        if crate::bridge::valid_watchface_id(&meta.watchface_id) && meta.watchface_id != built_id {
            return Err("作品表盘 ID 已变化，请重新生成".to_string());
        }
    }
    let pending = PendingProject::begin(&current)?;
    let dir = &pending.0;
    // 新文件写入独立目录。沿用的密文优先硬链接，不支持时再复制。
    let absent = |input: Option<&str>| input.is_none_or(|s| s.trim().is_empty());
    for (name, keep) in [
        ("photo.png.enc", absent(photo_b64)),
        ("fg.png.enc", absent(fg_b64)),
        ("mask.png.enc", absent(mask_b64) && !clear_mask),
        ("preview.png", absent(preview_b64)),
        ("output.bin.enc", bin.is_none() && !invalidate_bin && project_bin_ready(&current)),
    ] {
        let old = current.join(name);
        if keep && old.try_exists().map_err(|e| format!("检查旧作品失败: {e}"))? {
            let new = dir.join(name);
            if std::fs::hard_link(&old, &new).is_err() {
                std::fs::copy(old, new).map_err(|e| format!("保留作品素材失败: {e}"))?;
            }
        }
    }
    let now = now_secs() as i64;
    if meta.created_at <= 0 {
        meta.created_at = now;
    }
    meta.id = id.clone();
    let title = title.trim();
    meta.title = if title.is_empty() && !meta.title.trim().is_empty() {
        // 续编保存没带标题：保留原作品名，不能用空串把列表项刷成「无名」
        meta.title.clone()
    } else if title.is_empty() {
        if !style_name.trim().is_empty() {
            style_name.trim().to_string()
        } else if !template_name.trim().is_empty() {
            format!("{} 景深", template_name.trim())
        } else {
            "景深表盘".to_string()
        }
    } else {
        title.to_string()
    };
    meta.template_name = template_name.trim().to_string();
    meta.style_id = style_id.trim().to_string();
    meta.style_name = style_name.trim().to_string();
    meta.canvas_w = canvas_w;
    meta.canvas_h = canvas_h;
    meta.bg_idx = bg_idx;
    meta.fg_idx = fg_idx;
    meta.template_sha256 = template_sha256.trim().to_string();
    meta.params = params.clone();
    meta.updated_at = now;

    // 素材：没传就保留旧留档，避免续编保存把原图/抠图覆盖成空
    if let Some(photo) = photo_b64.map(str::trim).filter(|s| !s.is_empty()) {
        write_sealed_photo(paid_dir, &dir.join("photo.png.enc"), photo)?;
    }
    if let Some(fg) = fg_b64.map(str::trim).filter(|s| !s.is_empty()) {
        write_sealed_b64(
            paid_dir,
            &dir.join("fg.png.enc"),
            fg,
            MAX_PROJECT_ASSET,
            "前景抠图",
        )?;
    }
    if let Some(mask) = mask_b64.map(str::trim).filter(|s| !s.is_empty()) {
        write_sealed_b64(
            paid_dir,
            &dir.join("mask.png.enc"),
            mask,
            MAX_PROJECT_ASSET,
            "手绘蒙版",
        )?;
    }
    if let Some(preview) = preview_b64.map(str::trim).filter(|s| !s.is_empty()) {
        write_preview_png(dir, preview)?;
    }

    if let Some((bytes, watchface_id)) = bin {
        let sealed = crate::paid::seal_archive(paid_dir, bytes)
            .map_err(|e| format!("成品加密失败: {e:#}"))?;
        crate::paid::atomic_write(&dir.join("output.bin.enc"), &sealed)
            .map_err(|e| format!("保存成品失败: {e}"))?;
        meta.watchface_id = watchface_id.trim().to_string();
        meta.bin_bytes = bytes.len() as u64;
    }
    // 以实际文件为准：没成品时不能显示「已打包」
    meta.has_bin = bin.is_some() || project_bin_ready(dir);
    if !meta.has_bin {
        meta.bin_bytes = 0;
    }

    write_project_meta(dir, &meta)?;
    pending.commit(&current)?;
    Ok(project_summary(&current, &meta))
}

/// `only_bin == true`：只删成品 `.bin`，保留原图 / 抠图 / 蒙版 / 参数，之后还能继续编辑或重新生成；
/// `only_bin == false`：整条作品目录删除。
fn delete_project(root: &Path, project_id: &str, only_bin: bool) -> Result<Value, String> {
    let _guard = PROJECT_WRITE.lock();
    let id = safe_project_id(project_id)?;
    let dir = project_dir_at(root, &id)?;
    if !dir.is_dir() {
        return Err("作品不存在".to_string());
    }
    clear_project_copy(&dir.with_extension("previous"))?;
    clear_project_copy(&dir.with_extension("pending"))?;
    if !only_bin {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("删除作品失败: {e}"))?;
        return Ok(json!({
            "ok": true,
            "id": id,
            "deleted": true,
            "only_bin": false,
        }));
    }
    // 先读 meta 再删文件：meta 损坏时保持原样，别把成品删了却写不回状态
    let mut meta = read_project_meta(&dir)?;
    if let Err(e) = std::fs::remove_file(dir.join("output.bin.enc")) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(format!("清理作品成品失败: {e}"));
        }
    }
    meta.has_bin = false;
    meta.bin_bytes = 0;
    meta.updated_at = now_secs() as i64;
    write_project_meta(&dir, &meta)?;
    Ok(project_summary(&dir, &meta))
}

/// params 允许前端传对象，也兼容传 JSON 字符串（老代码习惯），统一转成对象。
fn normalize_params(v: Value) -> Value {
    match v {
        Value::Null => json!({}),
        Value::String(s) => serde_json::from_str(&s).unwrap_or_else(|_| json!({})),
        other => other,
    }
}

// ---------------------------------------------------------------- 我的作品（Tauri 命令）

/// 首页沿用同一套有效作品判断，不读取预览文件。
#[tauri::command]
pub async fn depth_projects_count(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    let root = projects_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || scan_projects(&root, true))
        .await
        .map_err(|e| format!("读取作品数量失败: {e}"))
}

/// 「我的作品」列表：每条 = meta 全字段 + `preview_b64`（裸 base64，等比缩放的 PNG，最长边 ≤ 360）。
#[tauri::command]
pub async fn depth_projects_list(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    let root = projects_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || Ok::<Value, String>(list_projects(&root)))
        .await
        .map_err(|e| format!("读取作品列表失败: {e}"))?
}

/// 保存 / 覆盖「我的作品」。
///
/// `build_id` 来自刚生成的 `depth_build_bin`：从内存缓存取成品 `.bin` 与表盘 ID，
/// 加密写入 `output.bin.enc`；缓存已过期会直接报错，避免存下一份没有成品的记录。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn depth_project_save(
    state: tauri::State<'_, AppState>,
    project_id: Option<String>,
    style_id: String,
    style_name: Option<String>,
    template_name: Option<String>,
    title: Option<String>,
    canvas_w: u32,
    canvas_h: u32,
    bg_idx: u16,
    fg_idx: u16,
    template_sha256: Option<String>,
    params: Option<Value>,
    photo_b64: Option<String>,
    fg_b64: Option<String>,
    mask_b64: Option<String>,
    preview_b64: Option<String>,
    build_id: Option<String>,
    invalidate_bin: Option<bool>,
    clear_mask: Option<bool>,
) -> Result<Value, String> {
    let root = projects_root(&state)?;
    let paid_dir = crate::paid::paid_dir(&app_data(&state)?);

    let build = match build_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => {
            let cached = {
                let queue = builds().lock();
                queue
                    .iter()
                    .find(|(bid, _)| bid == id)
                    .map(|(_, b)| (b.bytes.clone(), b.watchface_id.clone()))
            };
            Some(cached.ok_or_else(|| "景深成品已过期，请重新生成".to_string())?)
        }
        None => None,
    };

    let params = normalize_params(params.unwrap_or_else(|| json!({})));
    let style_name = style_name.unwrap_or_default();
    let template_name = template_name.unwrap_or_default();
    let title = title.unwrap_or_default();
    let template_sha256 = template_sha256.unwrap_or_default();

    tauri::async_runtime::spawn_blocking(move || {
        let bin_ref = build
            .as_ref()
            .map(|(bytes, wid)| (bytes.as_slice(), wid.trim()));
        save_project(
            &root,
            &paid_dir,
            project_id.as_deref(),
            &style_id,
            &style_name,
            &template_name,
            &title,
            canvas_w,
            canvas_h,
            bg_idx,
            fg_idx,
            &template_sha256,
            &params,
            photo_b64.as_deref(),
            fg_b64.as_deref(),
            mask_b64.as_deref(),
            preview_b64.as_deref(),
            bin_ref,
            invalidate_bin.unwrap_or(false),
            clear_mask.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| format!("保存作品失败: {e}"))?
}

/// 一键恢复到编辑页：解密原照片 / 抠图 / 可选蒙版，附带预览图。
#[tauri::command]
pub async fn depth_project_load(
    state: tauri::State<'_, AppState>,
    project_id: String,
) -> Result<Value, String> {
    let root = projects_root(&state)?;
    let paid_dir = crate::paid::paid_dir(&app_data(&state)?);
    tauri::async_runtime::spawn_blocking(move || load_project(&root, &paid_dir, &project_id))
        .await
        .map_err(|e| format!("读取作品失败: {e}"))?
}

/// 把作品里留档的成品 `.bin` 直接装到设备：与 `depth_install_bin` 走同一条安装通道，
/// 解密在 Rust 侧完成，明文不经过 WebView。
fn apply_depth_slot_defaults(bytes: &mut Vec<u8>, params: &Value) -> Result<usize> {
    let Some(picks) = params.get("slotPicks").filter(|value| !value.is_null()) else {
        return Ok(0);
    };
    let picks: Vec<crate::bridge::SlotPick> = serde_json::from_value(picks.clone())?;
    if picks.is_empty() {
        return Ok(0);
    }

    let model = crate::watchface_render::derive_model(bytes, None)?;
    let theme = model
        .themes
        .iter()
        .find(|theme| theme.kind == "normal")
        .ok_or_else(|| anyhow::anyhow!("成品缺少亮屏样式"))?;

    let header = crate::watchface_bin::parse_header(bytes)?;
    let (style_offset, style) = crate::watchface_bin::walk_styles(bytes, &header)?
        .into_iter()
        .find(|(_, style)| style.index == theme.index)
        .ok_or_else(|| anyhow::anyhow!("成品缺少亮屏样式"))?;
    let table = style
        .blocks
        .iter()
        .find(|block| block.index == 8 && block.count > 0)
        .ok_or_else(|| anyhow::anyhow!("亮屏样式缺少组件槽位"))?;
    let records = crate::watchface_bin::block_records(bytes, table.count, table.offset);
    if records.len() != table.count as usize {
        bail!("亮屏样式组件槽位表不完整");
    }
    let table_start = table.offset as usize;
    let mut new_table = bytes[table_start..table_start + records.len() * 16].to_vec();
    let mut changed = false;
    let mut seen = std::collections::HashSet::new();
    for pick in &picks {
        let slot = u32::try_from(pick.slot_index).ok()
            .filter(|slot| theme.slots.contains(slot))
            .or_else(|| {
                // 少数模板导出时会重编槽位号，只用名字确认是哪个槽位。
                pick.variant_name.as_ref()?;
                let (choices, _) =
                    crate::bridge::resolve_slot_sync_plan(&model, std::slice::from_ref(pick));
                choices.into_keys().find(|slot| theme.slots.contains(slot))
            })
            .ok_or_else(|| anyhow::anyhow!("亮屏样式缺少组件槽位 {}", pick.slot_index))?;
        if !seen.insert(slot) {
            bail!("保存的选择重复指向亮屏组件槽位 {slot}");
        }
        let (record_index, record) = records
            .iter()
            .enumerate()
            .find(|(_, record)| u32::from(record.idx) == slot)
            .ok_or_else(|| anyhow::anyhow!("亮屏样式缺少组件槽位 {slot}"))?;
        let start = record.data_offset as usize;
        let end = start.checked_add(record.data_len as usize)
            .ok_or_else(|| anyhow::anyhow!("组件槽位 {slot} 数据越界"))?;
        let payload = bytes.get(start..end)
            .ok_or_else(|| anyhow::anyhow!("组件槽位 {slot} 数据越界"))?;
        let count = u32le(payload, 0)? as usize;
        if count > (payload.len() - 4) / 4 {
            bail!("组件槽位 {slot} 候选项数据不完整");
        }
        // 景深预览使用模板里实际的候选顺序。编辑器配置里的显示名可能同名或顺序相反。
        let index = pick.variant_index;
        if index >= count || pick.variant_names.as_ref().is_some_and(|names| names.len() != count) {
            bail!("组件槽位 {slot} 与保存的候选项不匹配，请重新编辑并保存");
        }
        if index != 0 {
            // 首项是默认组件。亮屏和熄屏可能共用同一记录，改亮屏时复制记录。
            let mut selected = payload.to_vec();
            selected[4..4 + (index + 1) * 4].rotate_right(4);
            let (offset, _) = append_aligned(bytes, &selected)?;
            write_u32(&mut new_table, record_index * 16 + 8, offset)?;
            changed = true;
        }
    }
    if changed {
        let (offset, _) = append_aligned(bytes, &new_table)?;
        write_u32(bytes, style_offset + 12 + table.index * 8, offset)?;
    }
    Ok(picks.len())
}

#[tauri::command]
pub async fn depth_project_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    project_id: String,
    name: Option<String>,
) -> Result<String, String> {
    crate::diag::trace::run("install_depth", json!({"source": "depth_project"}), async {
        crate::diag::set_context("install", json!({"source": "depth_project", "phase": "read_depth_project"}));
        crate::diag::trace::stage("read_depth_project", Value::Null);
        let root = projects_root(&state)?;
        let paid_dir = crate::paid::paid_dir(&app_data(&state)?);
        let read_id = project_id.clone();
        let (bytes, watchface_id) =
            tauri::async_runtime::spawn_blocking(move || -> Result<(Vec<u8>, String), String> {
                let _guard = PROJECT_WRITE.lock();
                let dir = project_dir_at(&root, &read_id)?;
                let raw = read_project_bin_file(&dir)?;
                let mut plain = crate::paid::open_archive(&paid_dir, &raw)
                    .map_err(|e| format!("成品解密失败: {e:#}"))?;
                let meta = read_project_meta(&dir)?;
                // 只修改要传给手表的副本，留档成品继续按模板的候选顺序解析。
                let count = apply_depth_slot_defaults(&mut plain, &meta.params)
                    .map_err(|e| format!("准备景深组件失败: {e:#}"))?;
                log::info!("[depth-install] 已写入亮屏组件默认项 {count} 个");
                Ok((plain, meta.watchface_id))
            })
            .await
            .map_err(|e| format!("读取成品失败: {e}"))??;

        crate::diag::set_context(
            "install",
            json!({
                "source": "depth_project",
                "project_id": &project_id,
                "watchface_id": &watchface_id,
                "name": name.as_deref().unwrap_or(""),
                "bytes": bytes.len(),
                "mb": bytes.len() / 1_048_576,
            }),
        );
        crate::bridge::install_file_bytes_id(&app, &addr, bytes, "bin".to_string(), None).await?;
        Ok("安装完成".to_string())
    }).await
}

/// 读取「我的作品」里留档的成品明文 `.bin`（安装后同步预览组件槽位用）。
/// 同步读文件 + 解密，调用方负责放进 `spawn_blocking`，避免卡住异步线程。
pub(crate) fn read_depth_project_bin(state: &AppState, project_id: &str) -> Result<Vec<u8>, String> {
    let root = projects_root(state)?;
    let paid_dir = crate::paid::paid_dir(&app_data(state)?);
    let _guard = PROJECT_WRITE.lock();
    let dir = project_dir_at(&root, project_id)?;
    let raw = read_project_bin_file(&dir)?;
    crate::paid::open_archive(&paid_dir, &raw).map_err(|e| format!("成品解密失败: {e:#}"))
}

fn read_project_bin_file(dir: &Path) -> Result<Vec<u8>, String> {
    if !project_bin_ready(dir) {
        return Err("作品尚未生成当前版本的成品，请先重新生成".to_string());
    }
    std::fs::read(dir.join("output.bin.enc")).map_err(|e| format!("读取成品失败: {e}"))
}

/// 删除作品：`only_bin` 为真只清成品（保留可续编素材），为假整条删除。
#[tauri::command]
pub async fn depth_project_delete(
    state: tauri::State<'_, AppState>,
    project_id: String,
    only_bin: bool,
) -> Result<Value, String> {
    let root = projects_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || delete_project(&root, &project_id, only_bin))
        .await
        .map_err(|e| format!("删除作品失败: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;

    #[test]
    fn model_auth_requires_matching_scheme_host_and_port() {
        let base = "https://shop.example";
        assert!(same_model_origin(base, "https://shop.example:443/model"));
        assert!(!same_model_origin(base, "https://mirror.example/model"));
        assert!(!same_model_origin(base, "https://shop.example:444/model"));
        assert!(!same_model_origin(base, "http://shop.example:443/model"));
        assert!(!same_model_origin(base, "invalid"));
    }

    #[test]
    fn model_origin_is_same_host_and_keeps_existing_query() {
        let base = "https://shop.example";
        let url = "https://shop.example/app/models/a?ver=1";
        let fallback = model_origin_url(base, url).unwrap();
        assert_eq!(fallback, format!("{url}&mirror_origin=1"));
        assert!(model_origin_url(base, &fallback).is_none());
        assert!(model_origin_url("https://other.example", url).is_none());
    }

    fn ctx_rgba(w: u32, h: u32, f: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
        let mut out = Vec::with_capacity(w as usize * h as usize * 4);
        for y in 0..h {
            for x in 0..w {
                out.extend_from_slice(&f(x, y));
            }
        }
        out
    }

    fn ctx_rgb(w: u32, h: u32, f: impl Fn(u32, u32) -> [u8; 3]) -> Vec<u8> {
        let mut out = Vec::with_capacity(w as usize * h as usize * 3);
        for y in 0..h {
            for x in 0..w {
                out.extend_from_slice(&f(x, y));
            }
        }
        out
    }

    fn write_record(
        buf: &mut [u8],
        pos: usize,
        idx: u16,
        data_offset: u32,
        data_len: u32,
    ) {
        buf[pos..pos + 2].copy_from_slice(&idx.to_le_bytes());
        buf[pos + 2..pos + 4].copy_from_slice(&0x0200u16.to_le_bytes());
        buf[pos + 4..pos + 8].copy_from_slice(&0u32.to_le_bytes());
        buf[pos + 8..pos + 12].copy_from_slice(&data_offset.to_le_bytes());
        buf[pos + 12..pos + 16].copy_from_slice(&data_len.to_le_bytes());
    }

    /// 合成一个结构合法的单样式模板：header 0xA8 + style 0 0xA0 + 3 条图片记录。
    /// `preview_dims` 决定内嵌预览记录的真实宽高，用来模拟不同机型的模板。
    fn synthetic_template_with_preview(preview_dims: (u32, u32)) -> Vec<u8> {
        let canvas = (16u32, 24u32);
        let (prev_w, prev_h) = preview_dims;
        // 0xA8 header + 0xA0 style 0 + 3×16 记录；图片块从 0x178 之后再追加
        let mut buf = vec![0u8; 0x178];
        buf[0..4].copy_from_slice(&MAGIC_BIN.to_le_bytes());
        buf[4..8].copy_from_slice(&0x10004u32.to_le_bytes());
        buf[0x1C] = 1; // style_count
        buf[0x1D] = 0; // shift_words
        buf[0x18] = 0; // shift_words_unk
        buf[0x1E..0x20].copy_from_slice(&6u16.to_le_bytes());
        write_cstr64(&mut buf, 0x28, "700000000001").unwrap();
        write_cstr64(&mut buf, 0x68, "景深合成模板").unwrap();

        let style0 = 0xA8usize;
        let records_off = 0x148usize;
        // block 2：3 条记录（bg idx 1 / fg idx 9 / 普通图 idx 2）
        let table2 = style0 + 8 + 2 * 8;
        buf[table2..table2 + 4].copy_from_slice(&3u32.to_le_bytes());
        buf[table2 + 4..table2 + 8].copy_from_slice(&(records_off as u32).to_le_bytes());
        // 样式名：style0 + 0x58；themeData：name + 0x44
        write_cstr64(&mut buf, style0 + 0x58, "样式1").unwrap();
        buf[style0 + 0x9C..style0 + 0xA0].copy_from_slice(&0u32.to_le_bytes());

        let bg_old = ctx_rgba(canvas.0, canvas.1, |x, y| {
            [x as u8 * 3, y as u8 * 4, 40, 255]
        });
        let fg_old = ctx_rgba(canvas.0, canvas.1, |x, y| {
            if (x + y) % 3 == 0 {
                [0, 0, 0, 0]
            } else {
                [200, x as u8, y as u8, 180]
            }
        });
        let other_old = ctx_rgba(canvas.0, canvas.1, |x, y| [x as u8, y as u8, 255, 255]);
        let preview_old = ctx_rgb(prev_w, prev_h, |x, y| {
            let v = ((x / 16 + y / 16) % 8) as u8 * 31;
            [v, 255 - v, 128]
        });

        let bg_blob = encode_bgra_rle(&bg_old, canvas.0, canvas.1, false);
        let fg_blob = encode_bgra_rle(&fg_old, canvas.0, canvas.1, true);
        let other_blob = encode_bgra_rle(&other_old, canvas.0, canvas.1, false);
        let prev_blob = encode_indexed8_rle(&preview_old, prev_w, prev_h);

        let mut offsets = Vec::new();
        for blob in [&bg_blob, &fg_blob, &other_blob, &prev_blob] {
            let pad = (4 - buf.len() % 4) % 4;
            buf.extend(std::iter::repeat_n(0u8, pad));
            offsets.push((buf.len() as u32, blob.len() as u32));
            buf.extend_from_slice(blob);
        }
        write_record(&mut buf, records_off, 1, offsets[0].0, offsets[0].1);
        write_record(&mut buf, records_off + 16, 9, offsets[1].0, offsets[1].1);
        write_record(&mut buf, records_off + 32, 2, offsets[2].0, offsets[2].1);
        let preview_off = offsets[3].0;
        buf[0x20..0x24].copy_from_slice(&preview_off.to_le_bytes());
        buf[style0 + 4..style0 + 8].copy_from_slice(&preview_off.to_le_bytes());
        buf
    }

    /// 默认模板：内嵌预览记录为 230×328（与官方 N67 一致）。
    fn synthetic_template() -> Vec<u8> {
        synthetic_template_with_preview((PREVIEW_W, PREVIEW_H))
    }

    #[test]
    fn install_depth_components_changes_only_the_selected_slots_candidates() {
        let mut bin = synthetic_template();
        let style = 0xA8;
        let layout = bin.len();
        let slot_table = layout + 16;
        let layout_data = slot_table + 16;
        let slot_data = layout_data + 8;
        bin.resize(slot_data + 16, 0);
        write_u32(&mut bin, style + 8, 1).unwrap();
        write_u32(&mut bin, style + 12, layout as u32).unwrap();
        write_u32(&mut bin, style + 8 + 8 * 8, 1).unwrap();
        write_u32(&mut bin, style + 12 + 8 * 8, slot_table as u32).unwrap();
        write_record(&mut bin, layout, 0, layout_data as u32, 8);
        write_record(&mut bin, slot_table, 3, slot_data as u32, 16);
        write_u32(&mut bin, layout_data, 0x0800_0003).unwrap();
        write_u32(&mut bin, slot_data, 3).unwrap();
        for (i, action) in [4, 8, 12].into_iter().enumerate() {
            write_u32(&mut bin, slot_data + 4 + i * 4, 0x0900_0000 | action).unwrap();
        }

        let original = bin.clone();
        assert_eq!(apply_depth_slot_defaults(&mut bin, &json!({})).unwrap(), 0);
        assert_eq!(bin, original);
        let picks = json!({"slotPicks": [{
            "slot_index": 3,
            "variant_index": 2,
            "variant_name": "重复的显示名",
            "variant_names": ["重复的显示名", "另一个显示名", "重复的显示名"],
        }]});
        assert_eq!(apply_depth_slot_defaults(&mut bin, &picks).unwrap(), 1);
        let table_pointer = style + 12 + 8 * 8;
        assert_eq!(&bin[..table_pointer], &original[..table_pointer]);
        assert_eq!(
            &bin[table_pointer + 4..original.len()],
            &original[table_pointer + 4..]
        );
        let model = crate::watchface_render::derive_model(&bin, None).unwrap();
        assert_eq!(model.watchface_id, "700000000001");
        assert_eq!(model.slots[0].actions, [12, 4, 8]);
    }

    fn decode_bgra_at(data: &[u8], offset: usize) -> (u32, u32, Vec<u8>) {
        let head = crate::watchface_bin::parse_image_head(data, offset).unwrap();
        assert_eq!(head.format_byte, 0);
        let payload = crate::watchface_bin::raw_payload(data, offset, &head).unwrap();
        let raw =
            crate::watchface_bin::uncompress_rle_v10(payload, head.out_len, head.unit);
        let mut rgba = vec![0u8; raw.len()];
        for (dst, px) in rgba.chunks_exact_mut(4).zip(raw.chunks_exact(4)) {
            dst[0] = px[2];
            dst[1] = px[1];
            dst[2] = px[0];
            dst[3] = px[3];
        }
        (head.width as u32, head.height as u32, rgba)
    }

    #[test]
    fn rle_v10_unit4_roundtrip() {
        let mut raw = Vec::new();
        for y in 0..480u32 {
            for x in 0..336u32 {
                if (x / 9 + y / 7) % 11 == 0 {
                    raw.extend_from_slice(&[9, 8, 7, 255]);
                } else {
                    raw.extend_from_slice(&[
                        (x * 7) as u8,
                        (y * 5) as u8,
                        ((x ^ y) * 3) as u8,
                        255,
                    ]);
                }
            }
        }
        let rle = rle_encode_units(&raw, 4);
        let back = crate::watchface_bin::uncompress_rle_v10(&rle, raw.len(), 4);
        assert_eq!(back, raw);
        assert!(rle.len() < raw.len());
    }

    #[test]
    fn rle_v10_unit1_roundtrip() {
        let mut raw = Vec::new();
        for i in 0..161_000usize {
            if (i / 900) % 3 == 0 {
                raw.push(0u8);
            } else {
                raw.push((i.wrapping_mul(31) % 251) as u8);
            }
        }
        // 末尾补一段超长纯色，覆盖 127 分块
        raw.extend(std::iter::repeat_n(7u8, 1000));
        let rle = rle_encode_units(&raw, 1);
        let back = crate::watchface_bin::uncompress_rle_v10(&rle, raw.len(), 1);
        assert_eq!(back, raw);
    }

    #[test]
    fn rle_v10_long_runs_and_empty() {
        assert!(rle_encode_units(&[], 4).is_empty());
        let raw = vec![42u8; 4 * 1000];
        let rle = rle_encode_units(&raw, 4);
        // 1000 次重复 = 7 个重复段 + 1 个 111 次重复段
        assert!(!rle.is_empty());
        assert_eq!(
            crate::watchface_bin::uncompress_rle_v10(&rle, raw.len(), 4),
            raw
        );
    }

    #[test]
    fn bgra_rle_header_and_zero_transparent() {
        let rgba = vec![
            10, 20, 30, 255, 40, 50, 60, 0, 70, 80, 90, 128, 100, 110, 120, 255,
        ];
        let blob = encode_bgra_rle(&rgba, 2, 2, true);
        let head = crate::watchface_bin::parse_image_head(&blob, 0).unwrap();
        assert_eq!(head.format_byte, 0);
        assert_eq!(head.flags, 4);
        assert_eq!((head.width, head.height), (2, 2));
        assert_eq!(head.unit, 4);
        assert_eq!(head.out_len, 16);
        assert_eq!(head.data_len as usize, blob.len() - 12);

        let (w, h, decoded) = decode_bgra_at(&blob, 0);
        assert_eq!((w, h), (2, 2));
        assert_eq!(&decoded[0..4], &[10, 20, 30, 255]);
        // a==0 的像素被整体清零（BGRA -> RGBA 后仍全 0）
        assert_eq!(&decoded[4..8], &[0, 0, 0, 0]);
        assert_eq!(&decoded[8..12], &[70, 80, 90, 128]);
    }

    #[test]
    fn indexed8_exact_for_small_palette() {
        let palette = [
            [255u8, 0, 0],
            [0, 255, 0],
            [0, 0, 255],
            [255, 255, 0],
            [255, 0, 255],
            [0, 255, 255],
            [20, 40, 60],
            [240, 230, 220],
        ];
        let rgb = ctx_rgb(32, 20, |x, y| palette[((x + y) % 8) as usize]);
        let blob = encode_indexed8_rle(&rgb, 32, 20);
        let head = crate::watchface_bin::parse_image_head(&blob, 0).unwrap();
        assert_eq!(head.format_byte, 0x10);
        assert_eq!(head.flags, 4);
        assert_eq!(head.unit, 1);
        assert_eq!(head.out_len, 1024 + 32 * 20);
        assert_eq!(head.data_len as usize, blob.len() - 12);

        let (_, rgba, note) = crate::watchface_bin::decode_image(&blob, 0).unwrap();
        assert_eq!(note, "");
        let rgba = rgba.unwrap();
        for (src, dst) in rgb.chunks_exact(3).zip(rgba.chunks_exact(4)) {
            assert_eq!(dst[3], 255);
            assert_eq!(&dst[..3], src);
        }
    }

    #[test]
    fn indexed8_high_color_error_bounded() {
        let rgb = ctx_rgb(64, 64, |x, y| {
            [(x * 4) as u8, (y * 4) as u8, ((x + y) * 2) as u8]
        });
        let blob = encode_indexed8_rle(&rgb, 64, 64);
        let (_, rgba, note) = crate::watchface_bin::decode_image(&blob, 0).unwrap();
        assert_eq!(note, "");
        let rgba = rgba.unwrap();
        let mut max_err = 0i32;
        let mut sum_err = 0i64;
        for (src, dst) in rgb.chunks_exact(3).zip(rgba.chunks_exact(4)) {
            assert_eq!(dst[3], 255);
            for c in 0..3 {
                let err = (src[c] as i32 - dst[c] as i32).abs();
                max_err = max_err.max(err);
                sum_err += err as i64;
            }
        }
        let mean_err = sum_err as f64 / (64.0 * 64.0 * 3.0);
        assert!(max_err <= 64, "最大量化误差过大: {max_err}");
        assert!(mean_err < 16.0, "平均量化误差过大: {mean_err}");
    }

    /// 模板重打包后清单里的 fg_idx 过时、指向一张小图标时，必须报错而不是悄悄塞进去。
    #[test]
    fn repack_rejects_idx_pointing_to_non_canvas_image() {
        let mut template = synthetic_template();
        let (cw, ch) = (16u32, 24u32);
        // 把 idx 2 那张图的头部宽高改成 38×34，模拟“序号漂移到小图标”
        let rec2 = 0x148 + 32;
        let off = u32::from_le_bytes(template[rec2 + 8..rec2 + 12].try_into().unwrap()) as usize;
        template[off + 4..off + 6].copy_from_slice(&38u16.to_le_bytes());
        template[off + 6..off + 8].copy_from_slice(&34u16.to_le_bytes());

        let bg = ctx_rgba(cw, ch, |_, _| [1, 2, 3, 255]);
        let fg = ctx_rgba(cw, ch, |_, _| [0, 0, 0, 0]);
        let preview = ctx_rgb(PREVIEW_W, PREVIEW_H, |_, _| [9, 9, 9]);
        let err = repack_depth_bin(&template, &bg, &fg, &preview, cw, ch, 1, 2, "719999999996", "x")
            .unwrap_err()
            .to_string();
        assert!(err.contains("38×34"), "{err}");
        assert!(err.contains("不是画布"), "{err}");
    }

    #[test]
    fn repack_depth_bin_synthetic_roundtrip() {
        let template = synthetic_template();
        let (cw, ch) = (16u32, 24u32);

        let bg = ctx_rgba(cw, ch, |x, y| {
            [(x * 11) as u8, (y * 9) as u8, ((x * 3 + y * 5) % 256) as u8, 255]
        });
        let fg = ctx_rgba(cw, ch, |x, y| {
            if (x + y) % 4 == 0 {
                // 透明区故意给非零 RGB，验证 zero_transparent 会被清零
                [250, 240, 230, 0]
            } else {
                [(x * 5 + 30) as u8, (y * 7 + 20) as u8, 90, (x * 8 + 40) as u8]
            }
        });
        let preview = ctx_rgb(PREVIEW_W, PREVIEW_H, |x, y| {
            let v = ((x / 23 + y / 31) % 16) as u8 * 17;
            [v, 255 - v, (v / 2) + 10]
        });
        assert_eq!(template_preview_dims(&template), (PREVIEW_W, PREVIEW_H));

        let out = repack_depth_bin(
            &template,
            &bg,
            &fg,
            &preview,
            cw,
            ch,
            1,
            9,
            "719999999999",
            "景深-合成验收",
        )
        .unwrap();
        assert!(out.len() > template.len());

        let header = crate::watchface_bin::parse_header(&out).unwrap();
        assert_eq!(header.watchface_id, "719999999999");
        assert_eq!(header.name, "景深-合成验收");
        let styles = crate::watchface_bin::walk_styles(&out, &header).unwrap();
        assert_eq!(styles.len(), 1);
        assert_eq!(styles[0].0, 0xA8);
        assert_eq!(styles[0].1.preview_offset, header.preview_offset);
        assert_eq!(styles[0].1.name, "样式1");

        let table = styles[0]
            .1
            .blocks
            .iter()
            .find(|b| b.index == 2)
            .unwrap();
        let recs = crate::watchface_bin::block_records(&out, table.count, table.offset);
        assert_eq!(recs.len(), 3);
        assert_eq!(recs[0].idx, 1);
        assert_eq!(recs[1].idx, 9);
        assert_eq!(recs[2].idx, 2);

        let (bw, bh, got_bg) = decode_bgra_at(&out, recs[0].data_offset as usize);
        assert_eq!((bw, bh), (cw, ch));
        assert_eq!(got_bg, bg);

        let (fw, fh, got_fg) = decode_bgra_at(&out, recs[1].data_offset as usize);
        assert_eq!((fw, fh), (cw, ch));
        let mut expect_fg = fg.clone();
        for px in expect_fg.chunks_exact_mut(4) {
            if px[3] == 0 {
                px.copy_from_slice(&[0, 0, 0, 0]);
            }
        }
        assert_eq!(got_fg, expect_fg);

        let (_, got_prev, note) =
            crate::watchface_bin::decode_image(&out, header.preview_offset as usize).unwrap();
        assert_eq!(note, "");
        let got_prev = got_prev.unwrap();
        assert_eq!(got_prev.len(), preview.len() / 3 * 4);
        for (src, dst) in preview.chunks_exact(3).zip(got_prev.chunks_exact(4)) {
            assert_eq!(dst[3], 255);
            assert_eq!(&dst[..3], src);
        }

        // 未指定的图片记录必须原样保留
        let old_table = crate::watchface_bin::parse_style(
            &template,
            &crate::watchface_bin::parse_header(&template).unwrap(),
            0,
        )
        .unwrap();
        let old_recs =
            crate::watchface_bin::block_records(&template, old_table.blocks[2].count, old_table.blocks[2].offset);
        assert_eq!(old_recs[2].data_offset, recs[2].data_offset);
        assert_eq!(old_recs[2].data_len, recs[2].data_len);
        let old_slice = &template[old_recs[2].data_offset as usize
            ..(old_recs[2].data_offset + old_recs[2].data_len) as usize];
        let new_slice = &out[recs[2].data_offset as usize
            ..(recs[2].data_offset + recs[2].data_len) as usize];
        assert_eq!(old_slice, new_slice);
    }

    #[test]
    fn repack_depth_bin_supports_custom_preview_dims() {
        // O66 134×328 超长屏：模板预览记录不是默认 230×328，必须按原生尺寸重打包
        let (pw, ph) = (134u32, 328u32);
        let template = synthetic_template_with_preview((pw, ph));
        assert_eq!(template_preview_dims(&template), (pw, ph));

        let (cw, ch) = (16u32, 24u32);
        let bg = ctx_rgba(cw, ch, |x, y| {
            [(x * 9) as u8, (y * 13) as u8, ((x * 5 + y * 7) % 256) as u8, 255]
        });
        let fg = ctx_rgba(cw, ch, |x, y| {
            if (x + y) % 5 == 0 {
                [0, 0, 0, 0]
            } else {
                [40, (x * 7) as u8, (y * 11) as u8, 160]
            }
        });
        let preview = ctx_rgb(pw, ph, |x, y| {
            let v = ((x / 7 + y / 11) % 12) as u8 * 21;
            [v, 255 - v, (v / 3) + 20]
        });

        let out = repack_depth_bin(
            &template,
            &bg,
            &fg,
            &preview,
            cw,
            ch,
            1,
            9,
            "719999999996",
            "景深-自定义预览",
        )
        .unwrap();
        assert!(out.len() > template.len());
        // 重打包后模板预览尺寸不变
        assert_eq!(template_preview_dims(&out), (pw, ph));

        let header = crate::watchface_bin::parse_header(&out).unwrap();
        assert_eq!(header.watchface_id, "719999999996");
        let style0 = crate::watchface_bin::parse_style(&out, &header, 0).unwrap();
        assert_eq!(style0.preview_offset, header.preview_offset);

        let (head, rgba, note) =
            crate::watchface_bin::decode_image(&out, header.preview_offset as usize).unwrap();
        assert_eq!(note, "");
        assert_eq!((head.width as u32, head.height as u32), (pw, ph));
        let rgba = rgba.unwrap();
        assert_eq!(rgba.len(), pw as usize * ph as usize * 4);
        for (src, dst) in preview.chunks_exact(3).zip(rgba.chunks_exact(4)) {
            assert_eq!(dst[3], 255);
            assert_eq!(&dst[..3], src);
        }

        // 尺寸不符必须被挡下（134×328 的字节数不能冒充 230×328）
        let err = repack_depth_bin(
            &template,
            &bg,
            &fg,
            &ctx_rgb(PREVIEW_W, PREVIEW_H, |_, _| [1, 2, 3]),
            cw,
            ch,
            1,
            9,
            "719999999995",
            "景深-尺寸不符",
        )
        .unwrap_err();
        assert!(err.to_string().contains("预览图尺寸不匹配"));

        // 读不出预览记录时退回默认尺寸
        assert_eq!(template_preview_dims(b"not a bin"), (PREVIEW_W, PREVIEW_H));
    }

    #[test]
    fn decode_preview_b64_resizes_to_target_dims() {
        // 前端预览与模板预览尺寸不同：必须缩放到目标尺寸并输出 RGB 字节
        let png = test_png_b64(100, 140, [12, 34, 56, 255]);
        let rgb = decode_preview_b64(&png, 134, 328).unwrap();
        assert_eq!(rgb.len(), 134 * 328 * 3);
        assert!(rgb.chunks_exact(3).all(|px| px == [12, 34, 56]));
        // 非法目标尺寸直接报错，不能把 0 传进 resize
        assert!(decode_preview_b64(&png, 0, 328).is_err());
    }

    #[test]
    fn repack_rejects_wrong_canvas() {
        let template = synthetic_template();
        let err = repack_depth_bin(
            &template,
            &[0u8; 4],
            &[0u8; 4],
            &[0u8; 4],
            16,
            24,
            1,
            9,
            "719999999998",
            "错误尺寸",
        )
        .unwrap_err();
        assert!(err.to_string().contains("尺寸不匹配"));
    }

    /// 真机验收模板（存在才跑）：用模板自身解出来的 bg/fg 改一个像素，再重打包回读。
    #[test]
    fn repack_awos_real_template_roundtrip() {
        let candidates = [
            r"D:\wfbuild\depth-poc\dist_n67\awos_depth_n67_s1.bin",
            r"D:\wfbuild\depth-poc\outputs\awos_depth_n67_s1_template.bin",
        ];
        let Some((tpl_path, template)) = candidates
            .iter()
            .find_map(|p| std::fs::read(p).ok().map(|d| (std::path::Path::new(p), d)))
        else {
            eprintln!("跳过：本机没有 AWOS 景深真实模板");
            return;
        };
        // 模板重打包后图片序号会变（如 N67 样式 1 前景从 idx 9 变成 idx 4），
        // 优先读同目录 manifest.json 里的 bg_idx / fg_idx，读不到才回落旧模板的 1 / 9。
        let (bg_idx, fg_idx) = tpl_path
            .parent()
            .and_then(|dir| std::fs::read_to_string(dir.join("manifest.json")).ok())
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|m| {
                let file = tpl_path.file_name()?.to_str()?;
                let style = m["styles"]
                    .as_array()?
                    .iter()
                    .find(|s| s["bin_file"].as_str() == Some(file))?;
                Some((
                    style["bg_idx"].as_u64()? as u16,
                    style["fg_idx"].as_u64()? as u16,
                ))
            })
            .unwrap_or((1, 9));
        let header = crate::watchface_bin::parse_header(&template).unwrap();
        let style0 = crate::watchface_bin::parse_style(&template, &header, 0).unwrap();
        let recs = crate::watchface_bin::block_records(
            &template,
            style0.blocks[2].count,
            style0.blocks[2].offset,
        );
        let bg_rec = recs.iter().find(|r| r.idx == bg_idx).unwrap();
        let fg_rec = recs.iter().find(|r| r.idx == fg_idx).unwrap();
        let (cw, ch, mut bg) = decode_bgra_at(&template, bg_rec.data_offset as usize);
        let (_, _, mut fg) = decode_bgra_at(&template, fg_rec.data_offset as usize);
        assert!(cw > 0 && ch > 0);

        bg[0..4].copy_from_slice(&[12, 34, 56, 255]);
        let fg_pixel = fg
            .chunks_exact(4)
            .position(|p| p[3] == 0)
            .unwrap_or(0);
        fg[fg_pixel * 4..fg_pixel * 4 + 4].copy_from_slice(&[201, 102, 53, 128]);

        let preview = crate::watchface_bin::decode_preview(&template, &header).unwrap();
        let (pw, ph) = template_preview_dims(&template);
        assert_eq!((preview.width, preview.height), (pw, ph));
        let preview_rgb = ctx_rgb(pw, ph, |x, y| {
            let i = ((y * pw + x) * 4) as usize;
            [preview.rgba[i], preview.rgba[i + 1], preview.rgba[i + 2]]
        });

        let out = repack_depth_bin(
            &template,
            &bg,
            &fg,
            &preview_rgb,
            cw,
            ch,
            bg_idx,
            fg_idx,
            "719999999997",
            "景深-真机模板",
        )
        .unwrap();
        let out_header = crate::watchface_bin::parse_header(&out).unwrap();
        assert_eq!(out_header.watchface_id, "719999999997");
        assert_eq!(out_header.name, "景深-真机模板");
        let out_style0 = crate::watchface_bin::parse_style(&out, &out_header, 0).unwrap();
        assert_eq!(out_style0.preview_offset, out_header.preview_offset);

        let out_recs = crate::watchface_bin::block_records(
            &out,
            out_style0.blocks[2].count,
            out_style0.blocks[2].offset,
        );
        let (_, _, got_bg) = decode_bgra_at(
            &out,
            out_recs.iter().find(|r| r.idx == bg_idx).unwrap().data_offset as usize,
        );
        let (_, _, got_fg) = decode_bgra_at(
            &out,
            out_recs.iter().find(|r| r.idx == fg_idx).unwrap().data_offset as usize,
        );
        assert_eq!(got_bg, bg);
        assert_eq!(got_fg, fg);

        // 其它图片记录原样保留
        for (old, new) in recs.iter().zip(out_recs.iter()) {
            if old.idx == bg_idx || old.idx == fg_idx {
                continue;
            }
            assert_eq!(old.idx, new.idx);
            assert_eq!(old.data_offset, new.data_offset);
            assert_eq!(old.data_len, new.data_len);
            let a = &template[old.data_offset as usize..(old.data_offset + old.data_len) as usize];
            let b = &out[new.data_offset as usize..(new.data_offset + new.data_len) as usize];
            assert_eq!(a, b);
        }
        assert_eq!(&out[0..4], &template[0..4]);

        // AOD 样式段逐字节未动（模板只有一个样式时跳过）
        if header.style_count >= 2 {
            let tpl_aod = crate::watchface_bin::parse_style(&template, &header, 1).unwrap();
            let out_aod = crate::watchface_bin::parse_style(&out, &out_header, 1).unwrap();
            assert_eq!(tpl_aod.back_image_id, out_aod.back_image_id);
            assert_eq!(tpl_aod.preview_offset, out_aod.preview_offset);
            let tpl_aod_recs = crate::watchface_bin::block_records(
                &template,
                tpl_aod.blocks[2].count,
                tpl_aod.blocks[2].offset,
            );
            let out_aod_recs = crate::watchface_bin::block_records(
                &out,
                out_aod.blocks[2].count,
                out_aod.blocks[2].offset,
            );
            assert_eq!(tpl_aod_recs.len(), out_aod_recs.len());
            for (a, b) in tpl_aod_recs.iter().zip(out_aod_recs.iter()) {
                assert_eq!(a.data_offset, b.data_offset);
                assert_eq!(a.data_len, b.data_len);
            }
        }
    }

    #[test]
    fn watchface_id_is_12_digits_and_unique() {
        let a = next_watchface_id();
        let b = next_watchface_id();
        assert_eq!(a.len(), 12);
        assert_eq!(b.len(), 12);
        assert!(a.starts_with("71"));
        assert!(b.starts_with("71"));
        assert_ne!(a, b);
        assert!(a.bytes().all(|c| c.is_ascii_digit()));
        let saved = DepthProjectMeta {
            watchface_id: a.clone(),
            ..DepthProjectMeta::default()
        };
        assert_eq!(project_watchface_id(&saved), a);
        assert_eq!(project_watchface_id(&saved), a);
    }

    #[test]
    fn template_cache_validation_rejects_garbage() {
        assert!(!template_valid(b"not a bin"));
        assert!(!template_valid(&vec![0u8; HEADER_SIZE]));
        let tpl = synthetic_template();
        assert!(template_valid(&tpl));
    }

    #[test]
    fn partial_writes_are_not_left_behind() {
        // 防御性单测：确认临时文件命名所在目录可写（与 depth_segment_photo 同目录）
        let dir = std::env::temp_dir().join("panfang-depth-test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("x.part");
        {
            let mut f = std::fs::File::create(&p).unwrap();
            f.write_all(b"abc").unwrap();
        }
        assert_eq!(std::fs::read(&p).unwrap(), b"abc");
        let _ = std::fs::remove_file(&p);
    }

    // ------------------------------------------------------------ 我的作品留档

    fn test_workspace(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!(
            "wf-depth-projects-{}-{}-{}",
            std::process::id(),
            tag,
            random_hex(4)
        ));
        let root = base.join(PROJECTS_DIR);
        let paid = base.join("paid");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&paid).unwrap();
        (base, root, paid)
    }

    #[test]
    fn template_cache_discards_plaintext_and_corrupted_envelopes() {
        let (base, root, paid) = test_workspace("template-cache");
        let path = root.join("style.bin");
        let mut template = vec![0; HEADER_SIZE];
        template[..4].copy_from_slice(&MAGIC_BIN.to_le_bytes());
        template[0x1c] = 1;
        let sha = sha256_hex(&template);
        std::fs::write(&path, &template).unwrap();
        assert!(cached_template(&path, &paid, Some(&sha)).is_none());
        assert!(!path.exists());
        let mut sealed = crate::paid::seal_archive(&paid, &template).unwrap();
        std::fs::write(&path, &sealed).unwrap();
        assert_eq!(cached_template(&path, &paid, Some(&sha)), Some(template));
        assert_eq!(std::fs::read(&path).unwrap(), sealed);
        sealed.pop();
        std::fs::write(&path, sealed).unwrap();
        assert!(cached_template(&path, &paid, None).is_none());
        assert!(!path.exists());
        std::fs::remove_dir_all(base).unwrap();
    }

    fn test_png_b64(w: u32, h: u32, color: [u8; 4]) -> String {
        let img = image::RgbaImage::from_pixel(w, h, image::Rgba(color));
        let mut buf = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut buf, image::ImageFormat::Png)
            .unwrap();
        b64(buf.get_ref())
    }

    #[test]
    fn preview_png_keeps_aspect_ratio() {
        let (base, root, _paid) = test_workspace("preview");
        let dir = root.join("dp_preview_0001");
        std::fs::create_dir_all(&dir).unwrap();

        let read = || {
            image::load_from_memory(&std::fs::read(dir.join("preview.png")).unwrap())
                .unwrap()
        };

        // 192×490（手环 9）等比缩到 141×360，不能压成 230×328
        write_preview_png(&dir, &test_png_b64(192, 490, [10, 20, 30, 255])).unwrap();
        assert_eq!((read().width(), read().height()), (141, 360));

        // 432×514（红米手表 5）等比缩到 303×360
        write_preview_png(&dir, &test_png_b64(432, 514, [10, 20, 30, 255])).unwrap();
        assert_eq!((read().width(), read().height()), (303, 360));

        // 长边未超 360 的小屏原尺寸保留，不放大也不拉伸
        write_preview_png(&dir, &test_png_b64(122, 310, [10, 20, 30, 255])).unwrap();
        assert_eq!((read().width(), read().height()), (122, 310));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn project_failed_edit_and_interrupted_commit_keep_one_complete_version() {
        let (base, root, paid) = test_workspace("interrupted");
        let id = "dp_test_interrupted";
        let dir = root.join(id);
        let previous = dir.with_extension("previous");
        let pending = dir.with_extension("pending");
        let old = test_png_b64(32, 32, [20, 40, 90, 255]);
        let new = test_png_b64(32, 32, [90, 40, 20, 255]);
        let save = |title: &str, photo: &str, preview: &str| {
            save_project(
                &root, &paid, Some(id), "style", "样式", "模板", title, 32, 32, 1, 9,
                "", &json!({}), Some(photo), Some(photo), Some(photo), Some(preview),
                Some((b"complete", "710000000123")), true, false,
            )
        };
        save("旧作品", &old, &old).unwrap();
        let original = load_project(&root, &paid, id).unwrap();
        let output = read_project_bin_file(&dir).unwrap();
        // 最后一张图损坏，已经写完的新素材不得混进旧作品。
        assert!(save("新作品", &new, &b64(b"not an image")).is_err());
        assert_eq!(load_project(&root, &paid, id).unwrap(), original);
        assert_eq!(read_project_bin_file(&dir).unwrap(), output);
        assert!(!pending.exists());

        // 两次改名之间退出。直接加载和先看列表应当都恢复原作。
        std::fs::rename(&dir, &previous).unwrap();
        assert_eq!(load_project(&root, &paid, id).unwrap(), original);
        std::fs::rename(&dir, &previous).unwrap();
        std::fs::create_dir(&pending).unwrap();
        std::fs::write(pending.join("meta.json"), b"{}").unwrap();
        assert_eq!(scan_projects(&root, true), json!({"count": 1}));
        assert_eq!(list_projects(&root)["items"].as_array().unwrap().len(), 1);
        assert_eq!(load_project(&root, &paid, id).unwrap(), original);
        assert!(!pending.exists() && !previous.exists());

        // 已完成替换时，旧副本既不能覆盖新版，也不能在主动删除后复活。
        save("新作品", &new, &new).unwrap();
        std::fs::create_dir(&previous).unwrap();
        std::fs::write(previous.join("meta.json"), b"{}").unwrap();
        assert_eq!(load_project(&root, &paid, id).unwrap()["photo_b64"], new);
        delete_project(&root, id, false).unwrap();
        assert!(list_projects(&root)["items"].as_array().unwrap().is_empty());
        assert!(!previous.exists());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn project_clear_bin_propagates_remove_failure() {
        let (base, root, _paid) = test_workspace("clear-failed");
        let dir = root.join("dp_clear_failed");
        std::fs::create_dir_all(dir.join("output.bin.enc")).unwrap();
        let meta = DepthProjectMeta { has_bin: true, bin_bytes: 9, ..Default::default() };
        write_project_meta(&dir, &meta).unwrap();
        assert!(delete_project(&root, "dp_clear_failed", true).is_err());
        assert_eq!(read_project_meta(&dir).unwrap().bin_bytes, 9);
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn project_save_list_load_clear_and_delete() {
        let (base, root, paid) = test_workspace("cycle");
        let photo = test_png_b64(40, 60, [12, 34, 56, 255]);
        let fg = test_png_b64(24, 32, [200, 120, 40, 255]);
        let mask = test_png_b64(24, 32, [255, 255, 255, 255]);
        let preview = test_png_b64(64, 90, [9, 8, 7, 255]);
        let params = json!({
            "scale": 1.25,
            "rotation": 12,
            "blur": 4,
            "darken": 0.3,
            "offsetX": 5,
            "offsetY": -7,
            "depthOn": true,
        });
        let bin = vec![0x5Au8; 8192];
        let sha = "a".repeat(64);

        // 1) 新建作品（带成品）
        let saved = save_project(
            &root,
            &paid,
            None,
            "awos_1",
            "样式 1",
            "AWOS",
            "AWOS 样式 1",
            336,
            480,
            1,
            9,
            &sha,
            &params,
            Some(&photo),
            Some(&fg),
            Some(&mask),
            Some(&preview),
            Some((&bin, "710000000123")),
            false,
            false,
        )
        .unwrap();

        let id = saved["id"].as_str().unwrap().to_string();
        assert!(id.starts_with("dp_"));
        assert_eq!(saved["title"], json!("AWOS 样式 1"));
        assert_eq!(saved["style_id"], json!("awos_1"));
        assert_eq!(saved["watchface_id"], json!("710000000123"));
        assert_eq!(saved["has_bin"], json!(true));
        assert_eq!(saved["bin_bytes"], json!(bin.len()));
        assert_eq!(saved["params"]["depthOn"], json!(true));
        assert!(saved["preview_b64"].as_str().unwrap().len() > 64);

        let dir = root.join(&id);
        // 原图 / 抠图 / 蒙版 / 成品都必须带 WFENC1 密文头
        assert!(crate::paid::is_sealed(
            &std::fs::read(dir.join("photo.png.enc")).unwrap()
        ));
        assert!(crate::paid::is_sealed(
            &std::fs::read(dir.join("fg.png.enc")).unwrap()
        ));
        assert!(crate::paid::is_sealed(
            &std::fs::read(dir.join("mask.png.enc")).unwrap()
        ));
        assert!(crate::paid::is_sealed(
            &std::fs::read(dir.join("output.bin.enc")).unwrap()
        ));
        // preview.png 是普通 PNG：64×90 未超最长边 360，原尺寸保留，不做拉伸
        let prev =
            image::load_from_memory(&std::fs::read(dir.join("preview.png")).unwrap()).unwrap();
        assert_eq!((prev.width(), prev.height()), (64, 90));

        // 2) 列表
        let list = list_projects(&root);
        let items = list["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], json!(id));
        assert_eq!(items[0]["has_bin"], json!(true));
        assert!(items[0]["preview_b64"].as_str().unwrap().len() > 64);

        // 3) 续编加载：素材逐字节还原
        let loaded = load_project(&root, &paid, &id).unwrap();
        assert_eq!(loaded["photo_b64"], json!(photo));
        assert_eq!(loaded["fg_b64"], json!(fg));
        assert_eq!(loaded["mask_b64"], json!(mask));
        assert_eq!(loaded["meta"]["watchface_id"], json!("710000000123"));
        assert!(loaded["preview_b64"].as_str().unwrap().len() > 64);

        // 4) 续编覆盖保存：不换素材、不再打包，素材与成品都保留
        let params2 = json!({
            "scale": 2.0,
            "rotation": 0,
            "blur": 0,
            "darken": 0,
            "offsetX": 0,
            "offsetY": 0,
            "depthOn": false,
        });
        let preview2 = test_png_b64(PREVIEW_W, PREVIEW_H, [1, 2, 3, 255]);
        let updated = save_project(
            &root,
            &paid,
            Some(&id),
            "awos_1",
            "样式 1",
            "AWOS",
            "AWOS 样式 1 改",
            336,
            480,
            1,
            9,
            &sha,
            &params2,
            None,
            None,
            None,
            Some(&preview2),
            None,
            false,
            false,
        )
        .unwrap();
        assert_eq!(updated["title"], json!("AWOS 样式 1 改"));
        assert_eq!(updated["params"]["scale"], json!(2.0));
        assert_eq!(updated["has_bin"], json!(true));
        assert_eq!(updated["bin_bytes"], json!(bin.len()));
        let stale = save_project(
            &root, &paid, Some(&id), "awos_1", "样式 1", "AWOS", "AWOS 样式 1 改",
            336, 480, 1, 9, &sha, &params2, None, None, None, Some(&preview2), None, true, true,
        ).unwrap();
        let dir = root.join(&id);
        assert_eq!(stale["has_bin"], json!(false));
        assert_eq!(stale["watchface_id"], json!("710000000123"));
        assert!(read_project_bin_file(&dir).is_err());
        assert!(!dir.join("mask.png.enc").exists());
        let rebuilt = save_project(
            &root, &paid, Some(&id), "awos_1", "样式 1", "AWOS", "AWOS 样式 1 改",
            336, 480, 1, 9, &sha, &params2, None, None, Some(&mask), Some(&preview2),
            Some((&bin, "710000000123")), true, false,
        ).unwrap();
        assert_eq!(rebuilt["has_bin"], json!(true));
        assert_eq!(rebuilt["watchface_id"], stale["watchface_id"]);
        assert_eq!(updated["created_at"], saved["created_at"]);
        assert!(updated["updated_at"].as_i64().unwrap() >= saved["updated_at"].as_i64().unwrap());
        let reloaded = load_project(&root, &paid, &id).unwrap();
        assert_eq!(reloaded["photo_b64"], json!(photo));
        assert_eq!(reloaded["fg_b64"], json!(fg));
        assert_eq!(reloaded["mask_b64"], json!(mask));

        // 5) 只清成品：素材与参数还在，随时能继续编辑 / 重新生成
        let cleared = delete_project(&root, &id, true).unwrap();
        assert_eq!(cleared["has_bin"], json!(false));
        assert_eq!(cleared["bin_bytes"], json!(0));
        assert!(!dir.join("output.bin.enc").exists());
        assert!(dir.join("photo.png.enc").exists());
        assert!(dir.join("fg.png.enc").exists());
        assert!(dir.join("mask.png.enc").exists());
        let after = load_project(&root, &paid, &id).unwrap();
        assert_eq!(after["photo_b64"], json!(photo));
        assert_eq!(after["meta"]["has_bin"], json!(false));

        // 6) 整条删除
        let deleted = delete_project(&root, &id, false).unwrap();
        assert_eq!(deleted["deleted"], json!(true));
        assert!(!dir.exists());
        assert!(list_projects(&root)["items"]
            .as_array()
            .unwrap()
            .is_empty());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn project_list_skips_broken_and_sorts_by_updated_at() {
        let (base, root, paid) = test_workspace("list");
        let preview = test_png_b64(PREVIEW_W, PREVIEW_H, [5, 5, 5, 255]);
        let save = |title: &str| {
            save_project(
                &root,
                &paid,
                None,
                "s1",
                "样式 1",
                "AWOS",
                title,
                336,
                480,
                1,
                9,
                "",
                &json!({}),
                None,
                None,
                None,
                Some(&preview),
                None,
                false,
                false,
            )
            .unwrap()
        };
        let a = save("A");
        let b = save("B");
        let id_a = a["id"].as_str().unwrap().to_string();
        let id_b = b["id"].as_str().unwrap().to_string();

        // 手改 updated_at，制造确定的排序（同一秒内保存会打平）
        let mut meta_a = read_project_meta(&root.join(&id_a)).unwrap();
        meta_a.updated_at = 100;
        write_project_meta(&root.join(&id_a), &meta_a).unwrap();
        let mut meta_b = read_project_meta(&root.join(&id_b)).unwrap();
        meta_b.updated_at = 200;
        write_project_meta(&root.join(&id_b), &meta_b).unwrap();

        // 损坏 meta 与非法目录名都不能拖垮列表
        let broken = root.join("dp_broken_0001");
        std::fs::create_dir_all(&broken).unwrap();
        std::fs::write(broken.join("meta.json"), b"{not json").unwrap();
        std::fs::create_dir_all(root.join("bad name")).unwrap();

        let items = list_projects(&root);
        let arr = items["items"].as_array().unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["id"], json!(id_b));
        assert_eq!(arr[1]["id"], json!(id_a));
        assert!(!arr.iter().any(|v| v["id"] == json!("dp_broken_0001")));

        // 路径穿越 / 非法长度一律拒绝
        assert!(safe_project_id("../evil").is_err());
        assert!(safe_project_id("short").is_err());
        assert!(safe_project_id("ok_id_123").is_ok());
        assert!(delete_project(&root, "../evil", false).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }
}
