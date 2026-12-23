//! 小米表盘 .bin（V2 家族，魔数 5A A5 34 12）解析与图片解码。
//!
//! 格式与算法来源（均为独立实现，仅依据格式事实）：
//! - 容器布局：UnpackMiColorFace（m0tral，C#）的解析逻辑 + `XiaomiWatch.Common.dll` 的 IL 反汇编
//! - RLE v10 语义与 indexed8（BGRA 调色板 + 8bit 索引）：同上 IL，并经 UnpackMiColorFace 输出逐像素回归验证
//! - 详见 `docs/表盘bin格式-逆向笔记.md`
//!
//! 已验证：手环 9 Pro 照片表盘样例 12 条图片记录全部正确解码（11/12 与参考工具逐像素 100% 一致，
//! 第 12 条的差异已定位为参考工具自身的缓冲区边界瑕疵）。

use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;

pub const MAGIC_BIN: u32 = 0x1234_A55A;
pub const MAGIC_RLE: u32 = 0x5AA5_21E0;
pub const HEADER_SIZE: usize = 0xA8;
pub const STYLE_STRIDE: usize = 0xA0;
pub const BLOCK_TABLE_COUNT: usize = 10;

/// 已知的块表含义（对应样式段内 10 张 {count, offset} 表）
pub const BLOCK_NAMES: [&str; BLOCK_TABLE_COUNT] = [
    "elements",  // 0 静态元素 {targetId, x, y}
    "unknown1",  // 1
    "images",    // 2 单张图片
    "imageLists",// 3 图片组（数字/图标序列）
    "unknown4",  // 4
    "apps",      // 5 跳转应用
    "unknown6",  // 6
    "widgets",   // 7 组件（数据项）
    "unknown8",  // 8
    "actions",   // 9 动作按钮
];

fn u16le(d: &[u8], off: usize) -> Result<u16> {
    let b = d
        .get(off..off + 2)
        .ok_or_else(|| anyhow!("读取 u16 越界 (0x{off:x})"))?;
    Ok(u16::from_le_bytes([b[0], b[1]]))
}

fn u32le(d: &[u8], off: usize) -> Result<u32> {
    let b = d
        .get(off..off + 4)
        .ok_or_else(|| anyhow!("读取 u32 越界 (0x{off:x})"))?;
    Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn cstr64(d: &[u8], off: usize) -> String {
    let end = (off + 64).min(d.len());
    let raw = &d[off.min(d.len())..end];
    let cut = raw.iter().position(|&b| b == 0).unwrap_or(raw.len());
    String::from_utf8_lossy(&raw[..cut]).trim().to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinHeader {
    pub version: u32,
    pub style_count: usize,
    pub sub_version: u16,
    pub shift_words: u8,
    pub shift_words_unk: u8,
    pub preview_offset: u32,
    pub watchface_id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockTable {
    pub index: usize,
    pub name: String,
    pub count: u32,
    pub offset: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockRecord {
    pub idx: u16,
    /// 记录项的 u16 字段（+2）：高字节 = 资源类型、低字节的 bit3.. = **配色组序号**
    /// （见 `color_group_of`）。块 0/7/8/9 恒为「类型 << 8」。
    pub unk: u16,
    pub id: u32,
    pub data_offset: u32,
    pub data_len: u32,
}

/// 记录项的配色组序号：`unk`（+2 的 u16）低字节的 bit3 起。
///
/// 实测（工程「测试工程3」的 3 配色表盘，2026-10-06）：
/// - 图片块（2）`unk` = `0x0200 / 0x0208 / 0x0210` → 配色 0 / 1 / 2
/// - 图片组块（3）`unk` = `0x0300 / 0x0308 / 0x0310` → 同理
/// - 引擎侧 uid 同源：`uid = 0x02000000 | (cg << 19) | idx`（工程 `uidmap.map` 的
///   `2000001 / 2080001 / 2100001` 三个系列），即图片/图片组**按配色各存一份记录**，
///   元素/数据项里的引用不带配色位 —— 渲染时用「元素引用 + 当前配色」去取记录。
pub fn color_group_of(unk: u16) -> u32 {
    ((unk >> 3) & 0x1F) as u32
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleSection {
    pub index: usize,
    pub name: String,
    pub back_image_id: u32,
    pub preview_offset: u32,
    pub blocks: Vec<BlockTable>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInfo {
    pub style: usize,
    pub block: usize,
    pub idx: u16,
    /// 配色组序号（`color_group_of(rec.unk)`；0 = 基础配色）
    pub color_group: u32,
    pub id: u32,
    pub offset: u32,
    pub width: u16,
    pub height: u16,
    pub format_byte: u8,
    pub flags: u8,
    pub data_len: u32,
    pub raw_len: usize,
    pub decoded: bool,
    pub note: String,
}

#[derive(Debug, Clone)]
pub struct DecodedImage {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// RLE v10 解压（语义经参考工具逐像素验证，勿改动分支方向）：
/// - `ctrl < 0x80`：重复段 —— 读 `unit` 字节模式，重复 `ctrl` 次，输入位置仅前进 `unit`
/// - `ctrl >= 0x80`：字面量段 —— 顺序复制 `(ctrl & 0x7F)` 组 `unit` 字节
///
/// 以 `out_len` 为输出目标（与设备端一致），不按记录声明长度截断输入。
pub fn uncompress_rle_v10(mut src: &[u8], out_len: usize, unit: usize) -> Vec<u8> {
    // 单张表盘贴图上限 32 MiB，防异常头字段触发 OOM abort
    let safe_out_len = out_len.min(32 * 1024 * 1024);
    let mut out: Vec<u8> = Vec::with_capacity(out_len.min(1024 * 1024));
    if unit == 0 || safe_out_len == 0 {
        return out;
    }
    while let Some((&ctrl, rest)) = src.split_first() {
        if out.len() == safe_out_len {
            break;
        }
        src = rest;
        if ctrl & 0x80 == 0 {
            // 重复段
            let Some((pat, rest)) = src.split_at_checked(unit) else {
                break;
            };
            for _ in 0..ctrl {
                let remaining = safe_out_len - out.len();
                if remaining == 0 {
                    break;
                }
                out.extend_from_slice(&pat[..pat.len().min(remaining)]);
            }
            src = rest;
        } else {
            // 字面量段
            for _ in 0..(ctrl & 0x7F) {
                let Some((literal, rest)) = src.split_at_checked(unit) else {
                    return out;
                };
                let remaining = safe_out_len - out.len();
                out.extend_from_slice(&literal[..literal.len().min(remaining)]);
                if out.len() == safe_out_len {
                    return out;
                }
                src = rest;
            }
        }
    }
    out
}

/// indexed8：1024 字节调色板（256×4，**BGRA** 通道序）+ 宽×高 个 8bit 索引
pub fn indexed8_to_rgba(raw: &[u8], width: u32, height: u32) -> Result<Vec<u8>> {
    let need = 1024 + (width as usize) * (height as usize);
    if raw.len() < need {
        bail!("indexed8 数据不足：需要 {need} 字节，实际 {}", raw.len());
    }
    let pal = &raw[..1024];
    let idx = &raw[1024..need];
    let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
    for (i, &k) in idx.iter().enumerate() {
        let p = (k as usize) * 4;
        let (b, g, r, a) = (pal[p], pal[p + 1], pal[p + 2], pal[p + 3]);
        let o = i * 4;
        rgba[o] = r;
        rgba[o + 1] = g;
        rgba[o + 2] = b;
        rgba[o + 3] = a;
    }
    Ok(rgba)
}

/// BGR888（format 0x06, flags=0）：每像素 3 字节（B, G, R），无透明通道（Alpha 固定 255）
pub fn bgr888_to_rgba(raw: &[u8], width: u32, height: u32) -> Result<Vec<u8>> {
    let pixels = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| anyhow!("BGR888 尺寸溢出（{width}x{height}）"))?;
    let need = pixels
        .checked_mul(3)
        .ok_or_else(|| anyhow!("BGR888 字节数溢出（{width}x{height}）"))?;
    if raw.len() < need {
        bail!("BGR888 数据不足：需要 {need} 字节，实际 {}", raw.len());
    }
    let mut rgba = vec![0u8; pixels * 4];
    for i in 0..pixels {
        let s = i * 3;
        let o = i * 4;
        rgba[o] = raw[s + 2];
        rgba[o + 1] = raw[s + 1];
        rgba[o + 2] = raw[s];
        rgba[o + 3] = 255;
    }
    Ok(rgba)
}

/// RGB565 + Alpha（format 0x06, flags=4 / RLE）：每像素 3 字节 `[rgb565_lo, rgb565_hi, alpha]`
pub fn rgb565a_to_rgba(raw: &[u8], width: u32, height: u32) -> Result<Vec<u8>> {
    let pixels = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| anyhow!("RGB565A 尺寸溢出（{width}x{height}）"))?;
    let need = pixels
        .checked_mul(3)
        .ok_or_else(|| anyhow!("RGB565A 字节数溢出（{width}x{height}）"))?;
    if raw.len() < need {
        bail!("RGB565A 数据不足：需要 {need} 字节，实际 {}", raw.len());
    }
    let mut rgba = vec![0u8; pixels * 4];
    for i in 0..pixels {
        let s = i * 3;
        let o = i * 4;
        let v = u16::from_le_bytes([raw[s], raw[s + 1]]);
        let r5 = ((v >> 11) & 0x1F) as u8;
        let g6 = ((v >> 5) & 0x3F) as u8;
        let b5 = (v & 0x1F) as u8;
        rgba[o] = (r5 << 3) | (r5 >> 2);
        rgba[o + 1] = (g6 << 2) | (g6 >> 4);
        rgba[o + 2] = (b5 << 3) | (b5 >> 2);
        rgba[o + 3] = raw[s + 2];
    }
    Ok(rgba)
}

// ---------------------------------------------------------------- 容器解析

/// 是不是 Lua 图层表盘（EasyFace 的 `lua/main.lua` 或 AstroBox 的 `app_lua/main.lua`）。
/// 这类包能安装、能留档，但当前的样式/图片编辑器渲染不了 Lua 图层。
pub fn is_lua_bin(d: &[u8]) -> bool {
    d.windows(8).any(|w| w == b"main.lua")
}

fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
}

/// 识别「表盘载体原生应用」.bin（如掘地求生 S11：Lua 表盘内部加载原生 ELF 并注册为启动器应用）。
/// 采用前置容器门控 + 分层特征（专属加载通道/系统服务原语，组合固件特征），避免误判普通 Lua 表盘。
pub fn is_native_app_bin(d: &[u8]) -> bool {
    if parse_header(d).is_err() || !is_lua_bin(d) {
        return false;
    }
    const STRONG_SIGNATURES: &[&[u8]] = &[
        b"/goi-canopus/install",
        b"/goi-native/status",
        b"/data/goi-canopus",
        b"/data/canopus/",
        b"/dev/goi-canopus",
        b"/dev/canopus",
        b"GOI_BIND",
        b"svc_launcher_register_app",
        b"svc_quickapp_register_feature",
        b"svc_hook_install",
        b"insmod ",
    ];
    if STRONG_SIGNATURES.iter().any(|sig| contains_bytes(d, sig)) {
        return true;
    }
    const COMBO_SIGNATURES: &[&[u8]] = &[
        b"native_loader",
        b"supervisor.elf",
        b"debug.upvalueid",
        b"mpu_bitmap",
        b"ro.build.version",
        b"exec 0x",
        b"canopus",
    ];
    let combo_hits = COMBO_SIGNATURES
        .iter()
        .filter(|sig| contains_bytes(d, sig))
        .count();
    combo_hits >= 2
}

pub fn parse_header(d: &[u8]) -> Result<BinHeader> {
    if d.len() < HEADER_SIZE {
        bail!("文件过小（{} 字节），不是有效 .bin", d.len());
    }
    let magic = u32le(d, 0)?;
    if magic != MAGIC_BIN {
        bail!("魔数不匹配（0x{magic:08x}），不是 V2 表盘 .bin");
    }
    Ok(BinHeader {
        version: u32le(d, 4)?,
        shift_words_unk: d[0x18],
        style_count: d[0x1C] as usize,
        shift_words: d[0x1D],
        sub_version: u16le(d, 0x1E)?,
        preview_offset: u32le(d, 0x20)?,
        watchface_id: cstr64(d, 0x28),
        name: cstr64(d, 0x68),
    })
}

/// 判断从 `off` 起 8 字节是否像一张块表 {u32 count, u32 offset}。
/// 用于探测样式段里块表的实际数量（见 `walk_styles` 注释）。
fn looks_like_table(d: &[u8], off: usize) -> bool {
    if off + 8 > d.len() {
        return false;
    }
    let count = u32le(d, off).unwrap_or(u32::MAX);
    let offset = u32le(d, off + 4).unwrap_or(u32::MAX) as usize;
    if count > 0x4000 {
        return false;
    }
    if offset % 8 != 0 || offset >= d.len() {
        return false;
    }
    if offset != 0 && offset < off + 8 {
        return false;
    }
    if count > 0 && (offset as u64) + (count as u64) * 0x10 > d.len() as u64 {
        return false;
    }
    true
}

/// 顺序遍历所有样式段，返回 (基址, StyleSection)。
///
/// 样式段长度**不是常数**：实测存在两种布局——
///   · 10 张块表：样式名 @+0x58，步长 0xA0（如 AWOS-照片表盘，ver 0x10002）
///   · 12 张块表：样式名 @+0x68，步长 0xB0（如 时序，ver 0x10004）
/// 统一规律：`步长 = 名字偏移 + 0x48`（名字后 0x44 处是 themeData u32，再 4 字节结尾；
/// themeData 低字节>>2 > 1 时还有额外补充，见下）。
/// 块表数量用 `looks_like_table` 就地探测（样式名的字节不会被误判成表）。
pub fn walk_styles(d: &[u8], h: &BinHeader) -> Result<Vec<(usize, StyleSection)>> {
    let mut base = HEADER_SIZE + (h.shift_words as usize + h.shift_words_unk as usize) * 4;
    let mut out = Vec::with_capacity(h.style_count);
    for index in 0..h.style_count {
        if base + 0x100 > d.len() {
            bail!("样式 {index} 越界（0x{base:x}）");
        }
        // 基础 10 张块表的最小非零数据偏移：一旦探测位置撞进记录区，立刻停止，
        // 避免极简表盘（10 张块表后紧接块 0 记录区）把记录区前 8 字节全 0 误判成额外块表。
        let mut min_record_off = usize::MAX;
        for i in 0..BLOCK_TABLE_COUNT {
            let off = u32le(d, base + 8 + i * 8 + 4)? as usize;
            if off != 0 && off < min_record_off {
                min_record_off = off;
            }
        }
        // 探测块表数量：基础 10 张，后续位置仍像表且未撞进记录区则计入（上限 16 张）
        let mut table_count = BLOCK_TABLE_COUNT;
        while table_count < 16 {
            let off = base + 8 + table_count * 8;
            if off >= min_record_off || !looks_like_table(d, off) {
                break;
            }
            table_count += 1;
        }
        let name_off = base + 8 + table_count * 8;
        let mut blocks = Vec::with_capacity(table_count);
        for i in 0..table_count {
            let off = base + 8 + i * 8;
            blocks.push(BlockTable {
                index: i,
                name: BLOCK_NAMES.get(i).copied().unwrap_or("extra").to_string(),
                count: u32le(d, off)?,
                offset: u32le(d, off + 4)?,
            });
        }
        let style = StyleSection {
            index,
            name: cstr64(d, name_off),
            back_image_id: u32le(d, base)?,
            preview_offset: u32le(d, base + 4)?,
            blocks,
        };
        out.push((base, style));

        // 步进到下一个样式段
        base = name_off + 0x44;
        if base + 4 > d.len() {
            break;
        }
        let theme_data = u32le(d, base)?;
        base += 4;
        let shift_theme = ((theme_data & 0xFF) >> 2) as usize;
        if shift_theme > 1 {
            base += shift_theme * 4;
        }
    }
    Ok(out)
}

/// 兼容旧调用：取第 `index` 个样式段
pub fn parse_style(d: &[u8], h: &BinHeader, index: usize) -> Result<StyleSection> {
    let styles = walk_styles(d, h)?;
    styles
        .into_iter()
        .find(|(_, s)| s.index == index)
        .map(|(_, s)| s)
        .ok_or_else(|| anyhow!("样式 {index} 不存在（共 {} 个）", h.style_count))
}

/// 块表项（16 字节）：{u16 idx, u16 ?, u32 id, u32 dataOffset, u32 dataLen}
pub fn block_records(d: &[u8], count: u32, offset: u32) -> Vec<BlockRecord> {
    let mut out = Vec::new();
    for i in 0..count as usize {
        let off = offset as usize + i * 0x10;
        if off + 0x10 > d.len() {
            break;
        }
        let idx = u16le(d, off).unwrap_or(0);
        let unk = u16le(d, off + 2).unwrap_or(0);
        let id = u32le(d, off + 4).unwrap_or(0);
        let data_offset = u32le(d, off + 8).unwrap_or(0);
        let data_len = u32le(d, off + 0xC).unwrap_or(0);
        out.push(BlockRecord {
            idx,
            unk,
            id,
            data_offset,
            data_len,
        });
    }
    out
}

// ---------------------------------------------------------------- 图片解码

/// 图片记录头（0x14 字节）+ 压缩流：
/// `+0` 格式字节 / `+1` 标志（bit2..5=压缩方式）/ `+4` u16 宽 / `+6` u16 高 /
/// `+8` u32 数据长度 / `+0xC` RLE 魔数 / `+0x10` 流头（unit=低4位, out_len=>>4）/ `+0x14` 压缩流
#[derive(Debug, Clone, Copy)]
pub struct ImageRecordHead {
    pub format_byte: u8,
    pub flags: u8,
    pub width: u16,
    pub height: u16,
    pub data_len: u32,
    pub is_rle: bool,
    pub unit: usize,
    pub out_len: usize,
}

pub fn parse_image_head(d: &[u8], offset: usize) -> Result<ImageRecordHead> {
    let record = d
        .get(offset..)
        .and_then(|tail| tail.first_chunk::<0x14>())
        .ok_or_else(|| anyhow!("图片记录头越界 (0x{offset:x})"))?;
    let data_len = u32le(record, 8)?;
    let magic = u32le(record, 0x0C)?;
    let (is_rle, unit, out_len) = if magic == MAGIC_RLE {
        let hdr = u32le(record, 0x10)?;
        (true, (hdr & 0xF) as usize, (hdr >> 4) as usize)
    } else {
        (false, 0, data_len as usize)
    };
    Ok(ImageRecordHead {
        format_byte: record[0],
        flags: record[1],
        width: u16le(record, 4)?,
        height: u16le(record, 6)?,
        data_len,
        is_rle,
        unit,
        out_len,
    })
}

pub fn raw_payload<'a>(d: &'a [u8], offset: usize, head: &ImageRecordHead) -> Result<&'a [u8]> {
    let record = d
        .get(offset..)
        .ok_or_else(|| anyhow!("图片记录偏移越界 (0x{offset:x})"))?;
    if head.is_rle {
        record
            .get(0x14..)
            .ok_or_else(|| anyhow!("RLE 流越界 (0x{offset:x})"))
    } else {
        record
            .get(0x0C..)
            .and_then(|payload| payload.get(..head.data_len as usize))
            .ok_or_else(|| anyhow!("原始负载越界 (图片记录 0x{offset:x}，长度 {})", head.data_len))
    }
}

#[cfg(test)]
mod bounds_tests {
    use super::*;

    #[test]
    fn truncated_rle_stops_on_a_complete_unit() {
        assert!(uncompress_rle_v10(&[], 8, 2).is_empty());
        assert!(uncompress_rle_v10(&[1, 7], 8, usize::MAX).is_empty());
        assert!(uncompress_rle_v10(&[1, 7], 8, 2).is_empty());
        assert_eq!(uncompress_rle_v10(&[0x82, 7, 8, 9], 8, 2), [7, 8]);
        assert_eq!(uncompress_rle_v10(&[2, 7, 8], 3, 2), [7, 8, 7]);
    }

    #[test]
    fn image_record_offsets_and_declared_payload_are_checked() {
        let mut data = [0; 0x14];
        assert!(parse_image_head(&data, data.len()).is_err());
        assert!(parse_image_head(&data, usize::MAX).is_err());
        assert!(parse_image_head(&data[..data.len() - 1], 0).is_err());
        data[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
        let head = parse_image_head(&data, 0).unwrap();
        assert!(raw_payload(&data, usize::MAX, &head).is_err());
        assert!(raw_payload(&data, 0, &head).is_err());
    }

    #[test]
    fn decode_bgr888_raw_12byte_header() {
        // 3x1 BGR888（共 9 字节像素，总长 12 + 9 = 21 >= 0x14）
        let mut buf = vec![0u8; 12 + 9];
        buf[0] = 0x06; // BGR888
        buf[4..6].copy_from_slice(&3u16.to_le_bytes());
        buf[6..8].copy_from_slice(&1u16.to_le_bytes());
        buf[8..12].copy_from_slice(&9u32.to_le_bytes());
        // 像素 0: B=0x18, G=0x14, R=0x10 -> RGBA (0x10, 0x14, 0x18, 0xFF)
        buf[12..15].copy_from_slice(&[0x18, 0x14, 0x10]);
        // 像素 1: B=0x9f, G=0xd7, R=0xf0 -> RGBA (0xf0, 0xd7, 0x9f, 0xFF)
        buf[15..18].copy_from_slice(&[0x9f, 0xd7, 0xf0]);
        // 像素 2: 纯白
        buf[18..21].copy_from_slice(&[0xff, 0xff, 0xff]);

        let (head, ok, note) = peek_image(&buf, 0).unwrap();
        assert!(ok, "peek_image should succeed, got note: {note}");
        assert!(!head.is_rle);

        let (_, rgba, note) = decode_image(&buf, 0).unwrap();
        let rgba = rgba.expect(&note);
        assert_eq!(
            rgba,
            vec![
                0x10, 0x14, 0x18, 0xff, // px 0
                0xf0, 0xd7, 0x9f, 0xff, // px 1
                0xff, 0xff, 0xff, 0xff, // px 2
            ]
        );
    }

    #[test]
    fn walk_styles_does_not_misread_record_area_as_extra_tables() {
        // 模拟极简 Lua 表盘：HEADER(0xA8) + 10 张块表(0xB0..0x100)，块 0 记录区紧接在 0x100
        let mut bin = vec![0u8; 0x200];
        bin[0..4].copy_from_slice(&MAGIC_BIN.to_le_bytes());
        bin[0x1C] = 1; // style_count = 1
        // tbl[0] @ 0xB0: count=1, offset=0x100
        bin[0xB0..0xB4].copy_from_slice(&1u32.to_le_bytes());
        bin[0xB4..0xB8].copy_from_slice(&0x100u32.to_le_bytes());
        // 0x100 处块 0 记录：前 8 字节全 0，后 8 字节 data_offset=0x120, data_len=0x10
        bin[0x108..0x10C].copy_from_slice(&0x120u32.to_le_bytes());
        bin[0x10C..0x110].copy_from_slice(&0x10u32.to_le_bytes());

        let header = parse_header(&bin).unwrap();
        let styles = walk_styles(&bin, &header).unwrap();
        assert_eq!(styles.len(), 1);
        assert_eq!(styles[0].1.blocks.len(), 10);
    }

    #[test]
    fn walk_styles_preserves_12_block_tables_layout() {
        // 模拟正常 12 张块表：块表在 0xB0..0x110，记录区从 0x180 开始，样式名在 0x110
        let mut bin = vec![0u8; 0x300];
        bin[0..4].copy_from_slice(&MAGIC_BIN.to_le_bytes());
        bin[0x1C] = 1;
        for i in 0..12 {
            let off = 0xB0 + i * 8;
            bin[off..off + 4].copy_from_slice(&0u32.to_le_bytes());
            bin[off + 4..off + 8].copy_from_slice(&0x180u32.to_le_bytes());
        }
        bin[0x110..0x115].copy_from_slice(b"Style");

        let header = parse_header(&bin).unwrap();
        let styles = walk_styles(&bin, &header).unwrap();
        assert_eq!(styles.len(), 1);
        assert_eq!(styles[0].1.blocks.len(), 12);
        assert_eq!(styles[0].1.name, "Style");
    }

    #[test]
    fn decode_rgb565a_rle_roundtrip() {
        // RGB565+A (format=6, flags=4, RLE v10): 2 像素，分别为纯红半透与纯蓝不透
        let p0 = ((0x1Fu16 << 11) as u16).to_le_bytes();
        let p1 = (0x1Fu16).to_le_bytes();
        let raw = [p0[0], p0[1], 128, p1[0], p1[1], 255];
        // literal 段 ctrl = 0x80 | 2 = 0x82
        let mut rle = vec![0x82];
        rle.extend_from_slice(&raw);

        let mut buf = Vec::with_capacity(0x14 + rle.len());
        buf.push(6); // format_byte = 6
        buf.push(4); // flags = 4 (RLE v10)
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&2u16.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&(rle.len() as u32 + 8).to_le_bytes());
        buf.extend_from_slice(&MAGIC_RLE.to_le_bytes());
        buf.extend_from_slice(&(((raw.len() as u32) << 4) | 3).to_le_bytes());
        buf.extend_from_slice(&rle);

        let (head, ok, note) = peek_image(&buf, 0).unwrap();
        assert!(ok, "peek_image should succeed, got note: {note}");
        assert!(head.is_rle);

        let (_, rgba, note) = decode_image(&buf, 0).unwrap();
        let rgba = rgba.expect(&note);
        assert_eq!(rgba, vec![255, 0, 0, 128, 0, 0, 255, 255]);
    }

    #[test]
    fn detects_native_app_bins_without_false_positives() {
        let mut plain_lua = vec![0u8; 0x200];
        plain_lua[0..4].copy_from_slice(&MAGIC_BIN.to_le_bytes());
        plain_lua[0x120..0x140].copy_from_slice(b"_lua/demo/main.lua\nlocal lvgl=1\n");
        assert!(!is_native_app_bin(&plain_lua));

        // 含无效魔数：即便有特征串也必须拦截
        let mut invalid_hdr = plain_lua.clone();
        invalid_hdr[0] = 0;
        invalid_hdr[0x160..0x174].copy_from_slice(b"/goi-canopus/install");
        assert!(!is_native_app_bin(&invalid_hdr));

        // 强特征命中
        let mut strong_canopus = plain_lua.clone();
        strong_canopus[0x160..0x174].copy_from_slice(b"/goi-canopus/install");
        assert!(is_native_app_bin(&strong_canopus));

        let mut strong_band9 = plain_lua.clone();
        strong_band9[0x160..0x172].copy_from_slice(b"/goi-native/status");
        assert!(is_native_app_bin(&strong_band9));

        let mut strong_insmod = plain_lua.clone();
        strong_insmod[0x160..0x167].copy_from_slice(b"insmod ");
        assert!(is_native_app_bin(&strong_insmod));

        // 二级特征：单个不误判，两个及以上命中
        let mut single_combo = plain_lua.clone();
        single_combo[0x160..0x167].copy_from_slice(b"canopus");
        assert!(!is_native_app_bin(&single_combo));

        let mut double_combo = single_combo;
        double_combo[0x170..0x17f].copy_from_slice(b"debug.upvalueid");
        assert!(is_native_app_bin(&double_combo));
    }
}

/// 轻量探测：只解析记录头判断"能否解码"，不做实际解压与调色板展开。
/// （手机端 `inspect` 用；大表盘有数千张图，全解会卡顿）
pub fn peek_image(d: &[u8], offset: usize) -> Result<(ImageRecordHead, bool, String)> {
    let head = parse_image_head(d, offset)?;
    let (w, h) = (head.width as u32, head.height as u32);
    if head.format_byte == 0x10 {
        let expect = 1024 + (w as usize) * (h as usize);
        if head.out_len == expect {
            return Ok((head, true, String::new()));
        }
        return Ok((
            head,
            false,
            format!(
                "indexed8 长度不符：{} / 期望 {}（可能为其他像素格式）",
                head.out_len, expect
            ),
        ));
    }
    if head.format_byte == 0x06 {
        let expect = (w as usize).saturating_mul(h as usize).saturating_mul(3);
        if head.is_rle {
            if head.out_len == expect {
                return Ok((head, true, String::new()));
            }
            return Ok((
                head,
                false,
                format!(
                    "RGB565A 长度不符：{} / 期望 {}（可能为其他像素格式）",
                    head.out_len, expect
                ),
            ));
        }
        if head.flags == 0 {
            if head.out_len == expect {
                return Ok((head, true, String::new()));
            }
            return Ok((
                head,
                false,
                format!(
                    "BGR888 长度不符：{} / 期望 {}（可能为其他像素格式）",
                    head.out_len, expect
                ),
            ));
        }
        return Ok((
            head,
            false,
            format!(
                "像素格式 0x06（flags=0x{:02x}）待实现（{}x{}, {} 字节）",
                head.flags, w, h, head.out_len
            ),
        ));
    }
    Ok((
        head,
        false,
        format!(
            "像素格式 0x{:02x} 待实现（{}x{}, {} 字节）",
            head.format_byte, w, h, head.out_len
        ),
    ))
}

/// 解码一条图片记录为 RGBA。当前支持 indexed8（format 0x10）与 BGR888（format 0x06）；
/// 其他像素格式返回 `Ok(None)` 并给出 note（后续按 IL 逐个补齐）。
pub fn decode_image(d: &[u8], offset: usize) -> Result<(ImageRecordHead, Option<Vec<u8>>, String)> {
    let head = parse_image_head(d, offset)?;
    let payload = raw_payload(d, offset, &head)?;
    let raw = if head.is_rle {
        uncompress_rle_v10(payload, head.out_len, head.unit)
    } else {
        payload.to_vec()
    };
    let (w, h) = (head.width as u32, head.height as u32);
    if head.format_byte == 0x10 {
        let expect = 1024 + (w as usize) * (h as usize);
        if raw.len() == expect {
            let rgba = indexed8_to_rgba(&raw, w, h)?;
            return Ok((head, Some(rgba), String::new()));
        }
        return Ok((
            head,
            None,
            format!(
                "indexed8 长度不符：解出 {} / 期望 {}（可能为其他像素格式）",
                raw.len(),
                expect
            ),
        ));
    }
    if head.format_byte == 0x06 {
        let expect = (w as usize).saturating_mul(h as usize).saturating_mul(3);
        if head.is_rle {
            if raw.len() == expect {
                let rgba = rgb565a_to_rgba(&raw, w, h)?;
                return Ok((head, Some(rgba), String::new()));
            }
            return Ok((
                head,
                None,
                format!(
                    "RGB565A 长度不符：解出 {} / 期望 {}（可能为其他像素格式）",
                    raw.len(),
                    expect
                ),
            ));
        }
        if head.flags == 0 {
            if raw.len() == expect {
                let rgba = bgr888_to_rgba(&raw, w, h)?;
                return Ok((head, Some(rgba), String::new()));
            }
            return Ok((
                head,
                None,
                format!(
                    "BGR888 长度不符：解出 {} / 期望 {}（可能为其他像素格式）",
                    raw.len(),
                    expect
                ),
            ));
        }
        return Ok((
            head,
            None,
            format!(
                "像素格式 0x06（flags=0x{:02x}）待实现（解出 {} 字节, {}x{}）",
                head.flags,
                raw.len(),
                w,
                h
            ),
        ));
    }
    Ok((
        head,
        None,
        format!(
            "像素格式 0x{:02x} 待实现（解出 {} 字节, {}x{}）",
            head.format_byte,
            raw.len(),
            w,
            h
        ),
    ))
}

/// 解码某个样式的预览图（样式段 +0x04 的 previewImageOffset 指向的记录）
pub fn decode_preview_for_style(d: &[u8], style: &StyleSection) -> Result<(Vec<u8>, u32, u32)> {
    let off = style.preview_offset as usize;
    if off == 0 || off + 0x14 > d.len() {
        bail!("样式 {} 没有预览图", style.index);
    }
    let (head, rgba, note) = decode_image(d, off)?;
    let rgba = rgba.ok_or_else(|| anyhow!("样式预览图暂不支持：{note}"))?;
    Ok((rgba, head.width as u32, head.height as u32))
}

/// 解码表盘预览图（头部 0x20 指向的记录，结构与图片记录相同）
pub fn decode_preview(d: &[u8], h: &BinHeader) -> Result<DecodedImage> {
    let off = h.preview_offset as usize;
    let (head, rgba, note) = decode_image(d, off).context("解码预览图")?;
    let rgba = rgba.ok_or_else(|| anyhow!("预览图暂不支持：{note}"))?;
    Ok(DecodedImage {
        width: head.width as u32,
        height: head.height as u32,
        rgba,
    })
}

// ---------------------------------------------------------------- 上层 API

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinSummary {
    pub header: BinHeader,
    pub styles: Vec<StyleSection>,
    pub style_images: Vec<Vec<ImageInfo>>,
    pub preview: Option<PreviewInfo>,
    /// 配色组数量（> 1 = 多配色表盘；图片/图片组块按配色各存一套记录）
    pub color_groups: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewInfo {
    pub width: u32,
    pub height: u32,
    pub png_base64: String,
}

/// 提取表盘内嵌预览图并编码为 PNG base64：
/// 优先用头部预览记录；没有时退回第一个非 AOD 样式的预览图。
/// 管理页画廊只需要一张缩略图，调用方不必关心底层样式遍历。
pub fn extract_preview_png_b64(d: &[u8]) -> Result<String> {
    extract_preview_png_with_size(d).map(|(png, _, _)| png)
}

/// 同 [`extract_preview_png_b64`]，但把预览图的真实宽高一并带回。
/// 管理页画廊要用它按图片真实比例算预览框，避免不同机型混排时被拉伸/裁切。
pub fn extract_preview_png_with_size(d: &[u8]) -> Result<(String, u32, u32)> {
    use base64::Engine;
    let (png, w, h) = extract_preview_png_bytes(d)?;
    Ok((base64::engine::general_purpose::STANDARD.encode(png), w, h))
}

pub(crate) fn extract_preview_png_bytes(d: &[u8]) -> Result<(Vec<u8>, u32, u32)> {
    let header = parse_header(d)?;
    let (rgba, w, h) = decode_preview(d, &header)
        .map(|im| (im.rgba, im.width, im.height))
        .or_else(|_| {
            let styles = walk_styles(d, &header)?;
            let (_, style) = styles
                .iter()
                .find(|(_, s)| !s.name.to_ascii_lowercase().contains("aod"))
                .or_else(|| styles.first())
                .ok_or_else(|| anyhow!("没有可用样式"))?;
            decode_preview_for_style(d, style)
        })?;
    let png = encode_png_bytes(&rgba, w, h)?;
    Ok((png, w, h))
}

pub fn encode_png_pub(rgba: &[u8], width: u32, height: u32) -> Result<String> {
    encode_png(rgba, width, height)
}

fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<String> {
    use base64::Engine;
    Ok(base64::engine::general_purpose::STANDARD.encode(encode_png_bytes(rgba, width, height)?))
}

pub(crate) fn encode_png_bytes(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>> {
    let img = image::RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or_else(|| anyhow!("RGBA 尺寸不匹配"))?;
    let mut buf = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut buf, image::ImageFormat::Png)
        .context("PNG 编码失败")?;
    Ok(buf.into_inner())
}

/// 解析 .bin，返回摘要（含每样式图片元数据与预览图 PNG）
pub fn inspect(d: &[u8]) -> Result<BinSummary> {
    let header = parse_header(d)?;
    let mut styles = Vec::new();
    let mut style_images = Vec::new();
    let mut color_groups = 1usize;
    for (_base, style) in walk_styles(d, &header)? {
        let i = style.index;
        // 只有块表 2（images）是图片记录；其余块（元素/组件/图片组/动作）结构不同
        let images_block = style.blocks.iter().find(|b| b.index == 2 && b.count > 0 && b.offset > 0);
        let mut infos = Vec::new();
        if let Some(b) = images_block {
            for rec in block_records(d, b.count, b.offset) {
                if rec.data_offset as usize + 0x14 > d.len() {
                    continue;
                }
                let (head, decoded, note) = match peek_image(d, rec.data_offset as usize) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if head.width == 0 || head.height == 0 || head.width > 2048 || head.height > 2048 {
                    continue;
                }
                let cg = color_group_of(rec.unk);
                color_groups = color_groups.max(cg as usize + 1);
                infos.push(ImageInfo {
                    style: i,
                    block: b.index,
                    idx: rec.idx,
                    color_group: cg,
                    id: rec.id,
                    offset: rec.data_offset,
                    width: head.width,
                    height: head.height,
                    format_byte: head.format_byte,
                    flags: head.flags,
                    data_len: head.data_len,
                    raw_len: head.out_len,
                    decoded,
                    note,
                });
            }
        }
        styles.push(style);
        style_images.push(infos);
    }
    let preview = decode_preview(d, &header)
        .ok()
        .and_then(|p| {
            encode_png(&p.rgba, p.width, p.height)
                .ok()
                .map(|b64| PreviewInfo {
                    width: p.width,
                    height: p.height,
                    png_base64: b64,
                })
        });
    Ok(BinSummary {
        header,
        styles,
        style_images,
        preview,
        color_groups,
    })
}

/// 缩略图信息（前端图墙用；只有能解码的图片才有 png_base64）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbInfo {
    pub idx: u16,
    /// 配色组序号（多配色表盘用）
    pub color_group: u32,
    pub width: u16,
    pub height: u16,
    pub format_byte: u8,
    pub decoded: bool,
    pub note: String,
    pub png_base64: Option<String>,
}

/// 解出某样式 images 块的全部图片，生成不超过 `thumb_max` 边长的缩略图 PNG（base64）
pub fn style_thumbnails(d: &[u8], style_index: usize, thumb_max: u32) -> Result<Vec<ThumbInfo>> {
    let header = parse_header(d)?;
    let style = parse_style(d, &header, style_index)?;   // 内部走 walk_styles（变长样式段）
    let mut out = Vec::new();
    let block = match style.blocks.iter().find(|b| b.index == 2 && b.count > 0 && b.offset > 0) {
        Some(b) => b,
        None => return Ok(out),
    };
    for rec in block_records(d, block.count, block.offset) {
        let (head, rgba, note) = match decode_image(d, rec.data_offset as usize) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if head.width == 0 || head.height == 0 || head.width > 2048 || head.height > 2048 {
            continue;
        }
        let png_base64 = rgba.and_then(|rgba| {
            let img = image::RgbaImage::from_raw(head.width as u32, head.height as u32, rgba)?;
            let (w, h) = (head.width as u32, head.height as u32);
            let max = thumb_max.max(16);
            let (tw, th) = if w.max(h) <= max {
                (w, h)
            } else if w >= h {
                (max, ((h as f64) * (max as f64) / (w as f64)).round().max(1.0) as u32)
            } else {
                (((w as f64) * (max as f64) / (h as f64)).round().max(1.0) as u32, max)
            };
            let thumb = if (tw, th) == (w, h) {
                image::DynamicImage::ImageRgba8(img)
            } else {
                image::DynamicImage::ImageRgba8(image::imageops::resize(
                    &img,
                    tw,
                    th,
                    image::imageops::FilterType::Triangle,
                ))
            };
            let mut buf = std::io::Cursor::new(Vec::new());
            thumb.write_to(&mut buf, image::ImageFormat::Png).ok()?;
            use base64::Engine;
            Some(base64::engine::general_purpose::STANDARD.encode(buf.get_ref()))
        });
        out.push(ThumbInfo {
            idx: rec.idx,
            color_group: color_group_of(rec.unk),
            width: head.width,
            height: head.height,
            format_byte: head.format_byte,
            decoded: png_base64.is_some(),
            note,
            png_base64,
        });
    }
    Ok(out)
}

/// 导出某样式的全部图片（indexed8 → PNG，其余按原始字节存 .raw），返回 (导出文件数, 报告)
pub fn extract_style_images(
    d: &[u8],
    style_index: usize,
    out_dir: &std::path::Path,
) -> Result<(usize, Vec<ImageInfo>)> {
    let header = parse_header(d)?;
    let style = parse_style(d, &header, style_index)?;   // 内部走 walk_styles（变长样式段）
    std::fs::create_dir_all(out_dir)?;
    let mut written = 0usize;
    let mut report = Vec::new();
    for b in style.blocks.iter().filter(|b| b.index == 2) {
        if b.count == 0 || b.offset == 0 {
            continue;
        }
        for rec in block_records(d, b.count, b.offset) {
            let (head, rgba, note) = match decode_image(d, rec.data_offset as usize) {
                Ok(v) => v,
                Err(_) => continue,
            };
            if head.width == 0 || head.height == 0 {
                continue;
            }
            // 多配色表盘里同一 idx 每个配色一份记录 → 文件名带上配色，避免互相覆盖
            let base = format!("b{}_c{}_{:04}", b.index, color_group_of(rec.unk), rec.idx);
            let decoded = rgba.is_some();
            if let Some(rgba) = rgba {
                let img = image::RgbaImage::from_raw(head.width as u32, head.height as u32, rgba)
                    .ok_or_else(|| anyhow!("RGBA 尺寸不匹配"))?;
                let path = out_dir.join(format!("{base}.png"));
                img.save_with_format(&path, image::ImageFormat::Png)?;
                written += 1;
            } else {
                let raw = raw_payload(d, rec.data_offset as usize, &head)?;
                let path = out_dir.join(format!("{base}.raw"));
                std::fs::write(&path, raw)?;
                written += 1;
            }
            report.push(ImageInfo {
                style: style_index,
                block: b.index,
                idx: rec.idx,
                color_group: color_group_of(rec.unk),
                id: rec.id,
                offset: rec.data_offset,
                width: head.width,
                height: head.height,
                format_byte: head.format_byte,
                flags: head.flags,
                data_len: head.data_len,
                raw_len: head.out_len,
                decoded,
                note,
            });
        }
    }
    Ok((written, report))
}
