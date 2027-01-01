//! 表盘编辑模型：从 .bin / 设备信息推导「编辑器需要的数据」。
//!
//! 组成（与 AstroBox 的 capability 等价，但数据来源是我们自己的 .bin 解析）：
//! - canvas：画布尺寸 —— 优先用设备型号的屏幕尺寸（型号表见下），
//!   本地预览时退化为「背景图尺寸 / 预览图长宽比推算」
//! - styles：样式列表（名称 + 预览图 PNG + 图片数）
//! - wallpaper：相册/背景图槽位矩形 —— 取「样式里面积最大的静态元素」，
//!   其 TargetId 指向的 Image（AWOS 实测：192×490 的元素 #0 = 整画布）
//! - widgets：数据项组件（形状/数据源/九宫格位）
//!
//! 型号表来源：AstroBox 前端内置表（逐条核对过），imageFormat 全部为 6 = PNG。

use anyhow::{anyhow, Result};
use serde::Serialize;

use crate::watchface_bin::{self, BinHeader, BlockRecord, StyleSection};

/// 一条「设备名/代号 → 画布」规则。
///
/// - `hit`  任一子串命中即算命中
/// - `need` 必须同时包含（空 = 不要求）
/// - `not`  一个都不能包含（空 = 不限制）
struct ScreenRule {
    hit: &'static [&'static str],
    need: &'static [&'static str],
    not: &'static [&'static str],
    screen: (u32, u32),
}

/// 全部机型规则，**从上往下取第一条命中**。
///
/// 加机型就在这里加一行；顺序敏感的地方都写在注释里（长代号在短代号前、Pro 在非 Pro 前）。
const SCREEN_RULES: &[ScreenRule] = &[
    // ── 厂商内部代号（云端 model 字段里直接带）──
    // 长代号在前，避免 n65 抢先匹配 n65a/n65b/n65c
    ScreenRule { hit: &["n62s"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["n62"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["o62m"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["o62"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["o63"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["q63"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["m62"], need: &[], not: &[], screen: (466, 466) },
    ScreenRule { hit: &["n60"], need: &[], not: &[], screen: (466, 466) },
    ScreenRule { hit: &["q61"], need: &[], not: &[], screen: (480, 480) },
    ScreenRule { hit: &["l61"], need: &[], not: &[], screen: (480, 480) },
    ScreenRule { hit: &["o61"], need: &[], not: &[], screen: (480, 480) },
    ScreenRule { hit: &["p62"], need: &[], not: &[], screen: (480, 480) },
    // 红米手表（方）
    ScreenRule { hit: &["m65s"], need: &[], not: &[], screen: (390, 450) },
    ScreenRule { hit: &["n65a"], need: &[], not: &[], screen: (320, 385) },
    ScreenRule { hit: &["n65b"], need: &[], not: &[], screen: (410, 502) },
    ScreenRule { hit: &["n65c"], need: &[], not: &[], screen: (390, 450) },
    ScreenRule { hit: &["n65"], need: &[], not: &[], screen: (390, 450) },
    ScreenRule { hit: &["o65m"], need: &[], not: &[], screen: (432, 514) },
    ScreenRule { hit: &["o65"], need: &[], not: &[], screen: (432, 514) },
    ScreenRule { hit: &["p65"], need: &[], not: &[], screen: (432, 514) },
    ScreenRule { hit: &["l67"], need: &[], not: &[], screen: (280, 456) },
    ScreenRule { hit: &["m67"], need: &[], not: &[], screen: (336, 480) },
    ScreenRule { hit: &["n67"], need: &[], not: &[], screen: (336, 480) },
    ScreenRule { hit: &["p67"], need: &[], not: &[], screen: (336, 480) },
    // 手环（长条）
    ScreenRule { hit: &["m66"], need: &[], not: &[], screen: (192, 490) },
    ScreenRule { hit: &["n66"], need: &[], not: &[], screen: (192, 490) },
    ScreenRule { hit: &["o66"], need: &[], not: &[], screen: (212, 520) },
    ScreenRule { hit: &["q66"], need: &[], not: &[], screen: (212, 520) },

    // ── 兼容用户手输/商品名里的 AstroBox 代号 ──
    ScreenRule { hit: &["xmb8p", "xmb9p", "xmb10p"], need: &[], not: &[], screen: (336, 480) },
    // 中文商品名：先判 Pro（「手环9 Pro」不能被下面的「手环9」抢走）
    ScreenRule { hit: &["手环", "band"], need: &["pro"], not: &[], screen: (336, 480) },
    ScreenRule {
        hit: &["xmb9", "手环9", "手环 9", "band 9", "band9"],
        need: &[],
        not: &["pro"],
        screen: (192, 490),
    },
    // 手环 10 / 11 同族（212×520 跑道屏，用户 2026-10-06 确认）
    ScreenRule {
        hit: &[
            "xmb10", "xmb11", "手环10", "手环 10", "手环11", "手环 11", "band 10", "band10", "band 11",
            "band11",
        ],
        need: &[],
        not: &[],
        screen: (212, 520),
    },
    ScreenRule { hit: &["xmrw4"], need: &[], not: &[], screen: (390, 450) },
    ScreenRule { hit: &["xmws541"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["xms5", "xmws5", "xmw5"], need: &[], not: &[], screen: (480, 480) },
    ScreenRule { hit: &["xmws3", "xmws4", "watch s3", "watch s4"], need: &[], not: &[], screen: (464, 464) },
    ScreenRule { hit: &["xmh1"], need: &[], not: &[], screen: (466, 466) },
];

/// 设备型号/代号 → (宽, 高)。
///
/// 代号表来源：设计流水线的 `xiaomi-watchface-skill/data/devices.json`（28 个型号，2026-10-06 逐条校正）。
/// 手表 S3/S4 系列实际为 **464×464**（旧表误写 466）。
pub fn device_screen(model: &str) -> Option<(u32, u32)> {
    let m = model.to_ascii_lowercase();
    if is_redmi_watch_6_active(model) {
        return None;
    }
    let compact = compact_device_name(&m);
    let code = crate::bridge::xiaomi_hardware_device_code(model, "")
        .or_else(|| crate::bridge::xiaomi_watch_name_code(&compact));
    match code {
        Some("xmws3" | "xmws4" | "xmws441" | "xmws4xring" | "xmws4sport" | "xmws541") => return Some((464, 464)),
        Some("xmws5" | "xmw5") => return Some((480, 480)),
        Some("xmb10" | "xmb10nfc" | "xmb11" | "xmb11nfc") => return Some((212, 520)),
        _ => {}
    }
    if ["红米手表", "redmiwatch", "xmrw"].iter().any(|prefix| {
        compact.match_indices(prefix).any(|(i, _)| {
            let suffix = &compact[i + prefix.len()..];
            suffix.strip_prefix(['5', '6']).is_some_and(|rest| {
                let variant = rest.trim_start_matches(['(', '（', '[', '【']);
                !rest.starts_with(|c: char| c.is_ascii_digit())
                    && !["青春", "活力", "lite", "active", "pro"]
                        .iter()
                        .any(|suffix| variant.starts_with(suffix))
            })
        })
    }) {
        return Some((432, 514));
    }
    SCREEN_RULES
        .iter()
        .find(|r| {
            r.hit.iter().any(|id| m.contains(*id))
                && r.need.iter().all(|id| m.contains(*id))
                && !r.not.iter().any(|id| m.contains(*id))
        })
        .map(|r| r.screen)
}

fn compact_device_name(name: &str) -> String {
    name.to_ascii_lowercase()
        .replace(|c: char| c.is_whitespace() || matches!(c, '_' | '-'), "")
}

pub(crate) fn is_redmi_watch_6_active(name: &str) -> bool {
    let name = compact_device_name(name);
    name.contains("q65acn")
        || ["红米手表6", "红米6", "redmiwatch6", "redmi6"]
            .iter()
            .any(|prefix| {
                name.match_indices(prefix).any(|(i, _)| {
                    let suffix = name[i + prefix.len()..].trim_start_matches(['(', '（', '[', '【']);
                    suffix.starts_with("活力") || suffix.starts_with("active")
                })
            })
}

pub(crate) fn is_non_vivo_device(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["miwear", "xiaomi", "redmi", "q65", "小米", "红米", "华为", "荣耀", "三星"]
        .iter()
        .any(|brand| name.contains(brand))
        || name.split(|c: char| !c.is_ascii_alphanumeric()).any(|word| {
            matches!(word, "huawei" | "honor" | "galaxy" | "samsung" | "apple" | "oppo" | "oneplus" | "amazfit" | "garmin")
        })
}

/// vivo 蓝河手表型号 → (宽, 高)。
///
/// 依据 `蓝河表盘/docs/VIVO蓝河表盘调研报告.md` 与在售机型：
/// - WATCH GT 2 / iQOO WATCH GT 2：432×514（两款同屏同机身，合成一个设备组；
///   与红米手表 5/6 同分辨率，靠 vendor 区分）
/// - WATCH GT（一代）：390×450
/// - WATCH 3 / 5 / 6、iQOO WATCH：466×466（圆表）
///
/// 认不出就返回 None，前端会让用户手动选屏幕，**不猜**。
pub fn vivo_device_screen(name: &str) -> Option<(u32, u32)> {
    let lowercase = name.to_ascii_lowercase();
    let branded = lowercase.split(|c: char| !c.is_ascii_alphanumeric()).any(|word| {
        matches!(word, "vivo" | "iqoo")
            || word.starts_with("vivowatch")
            || word.starts_with("iqoowatch")
    });
    if !branded || is_non_vivo_device(&lowercase) {
        return None;
    }
    vivo_model_screen(name)
}

/// 匹配品牌已确认的设备名或由 vivo 协议读到的内部型号。
pub(crate) fn vivo_model_screen(model: &str) -> Option<(u32, u32)> {
    let m = compact_device_name(model);
    if m.contains("watchgt2") || m == "gt2" {
        return Some((432, 514));
    }
    // 官方设备型号：vivo WATCH GT 2 = WA2536B（iQOO 版形如 iWA2536B）。
    // 广播名只有「iQOO WATCH」时靠它仍能认出是 GT 2 那块方屏。
    if m.contains("wa2536") {
        return Some((432, 514));
    }
    if m.contains("watchgt") {
        return Some((390, 450));
    }
    if m.contains("watch3")
        || m.contains("watch5")
        || m.contains("watch6")
        || m.contains("iqoowatch")
    {
        return Some((466, 466));
    }
    None
}

/// 设备屏幕：宽高 + 圆角 + 形状 —— 编辑页预览框与裁剪蒙版按它等比缩放/裁切。
///
/// 圆角取**外壳物理圆角**：设计流水线《设计稿交付映射规范》写明
/// 「336×480 族 R45 / 432×514 族 R104」，工具机型表（devices.json）里的 48/103/108
/// 是工具自己那套数值，**不是**用户看到的屏幕圆角，别混用。
/// 跑道屏 / 圆表给的是「大值」，CSS `border-radius` 会自动截到半圆 / 正圆，不用自己 clamp。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenInfo {
    pub width: u32,
    pub height: u32,
    /// 外壳物理圆角（px）
    pub radius: u32,
    /// `circle`（圆表）| `run`（跑道屏）| `square`（方屏）
    pub shape: &'static str,
}

/// 型号 → 屏幕信息（型号不在表里时返回 None，调用方可用 .bin 推出的尺寸兜底）。
pub fn device_screen_info(model: &str) -> Option<ScreenInfo> {
    let (width, height) = device_screen(model)?;
    Some(screen_info_for_size(width, height))
}

/// 尺寸 → 形状/圆角。按**尺寸**判定（不按型号），这样表里没有的新机型
/// （如手环 11）只要规格与某代同族，圆角/形状也能自动对上。
pub fn screen_info_for_size(width: u32, height: u32) -> ScreenInfo {
    let shape = if width == height {
        "circle"
    } else if (width, height) == (212, 520) || (width, height) == (192, 490) {
        "run"
    } else {
        "square"
    };
    let radius = match (width, height) {
        (212, 520) => 104, // 手环 10 / 11 族：两端半圆
        (192, 490) => 280, // 手环 8 / 9：R280（= 设计稿规范定稿表）
        (336, 480) => 45,  // 手环 8 Pro / 9 Pro / 10 Pro
        (432, 514) => 104, // 红米手表 5 / 5 esim / 6
        (390, 450) => 90,  // 红米手表 4 等
        (320, 385) => 82,
        (410, 502) => 116,
        (280, 456) => 36,  // 无权威值：按短边 13% 估
        _ if width == height => width / 2, // 圆表：正圆
        _ => ((width.min(height) as f64) * 0.13).round() as u32, // 兜底：短边 13%
    };
    ScreenInfo {
        width,
        height,
        radius,
        shape,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StyleInfo {
    pub index: usize,
    pub name: String,
    pub image_count: usize,
    pub preview_png_base64: Option<String>,
    pub preview_width: u32,
    pub preview_height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetInfo {
    pub index: usize,
    pub shape: u8,
    pub data_src: u8,
    pub digits: u8,
    pub type_id: u8,
    pub align: u8,
    pub x: u32,
    pub y: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditModel {
    pub watchface_id: String,
    pub name: String,
    pub canvas_width: u32,
    pub canvas_height: u32,
    /// 画布尺寸来源：device（型号表）/ background（背景图）
    pub canvas_source: String,
    pub style_count: usize,
    pub styles: Vec<StyleInfo>,
    /// 相册/背景图槽位（相册表盘换壁纸用）
    pub wallpaper: Option<Rect>,
    pub wallpaper_image_id: Option<u32>,
    pub image_format: u32,
    pub widgets: Vec<WidgetInfo>,
}

pub fn resolve_image_size(
    d: &[u8],
    style: &StyleSection,
    image_id_low: u32,
) -> Option<(u32, u32)> {
    // 在块表 2（images）里按 idx 找
    let block = style.blocks.iter().find(|b| b.index == 2 && b.count > 0 && b.offset > 0)?;
    for rec in watchface_bin::block_records(d, block.count, block.offset) {
        if rec.idx as u32 == image_id_low {
            if let Ok(head) = watchface_bin::parse_image_head(d, rec.data_offset as usize) {
                return Some((head.width as u32, head.height as u32));
            }
        }
    }
    None
}

/// 从样式元素里找相册/背景图槽位：
/// 元素 = {u32 targetId, u16 x, u16 y}；targetId 低 24 位为资源 idx（高字节 0x02=图片 / 0x08=槽位）。
/// 取面积最大的「图片元素」作为壁纸区域（AWOS 实测：唯一图片元素 = 整画布背景）。
fn find_wallpaper(d: &[u8], style: &StyleSection) -> Option<(Rect, u32)> {
    let block = style.blocks.iter().find(|b| b.index == 0 && b.count > 0 && b.offset > 0)?;
    let mut best: Option<(Rect, u32)> = None;
    for rec in watchface_bin::block_records(d, block.count, block.offset) {
        let off = rec.data_offset as usize;
        if off + 8 > d.len() {
            continue;
        }
        let target = u32::from_le_bytes([d[off], d[off + 1], d[off + 2], d[off + 3]]);
        let x = u16::from_le_bytes([d[off + 4], d[off + 5]]) as u32;
        let y = u16::from_le_bytes([d[off + 6], d[off + 7]]) as u32;
        // 高字节 0x02（或带 0x80 标志位）= 图片引用
        let kind = (target >> 24) & 0x7F;
        if kind != 0x02 {
            continue;
        }
        let low = target & 0x00FF_FFFF;
        let Some((w, h)) = resolve_image_size(d, style, low) else {
            continue;
        };
        let area = (w as u64) * (h as u64);
        let rect = Rect { x, y, w, h };
        match &best {
            Some((r, _)) if (r.w as u64) * (r.h as u64) >= area => {}
            _ => best = Some((rect, low)),
        }
    }
    // 兜底：样式头的 backImageId 也是图片引用（0x82xxxxxx → 低 24 位）
    if best.is_none() && style.back_image_id != 0 && style.back_image_id != 0x8000_0000 {
        let low = style.back_image_id & 0x00FF_FFFF;
        if let Some((w, h)) = resolve_image_size(d, style, low) {
            best = Some((Rect { x: 0, y: 0, w, h }, low));
        }
    }
    best
}

fn parse_widgets(d: &[u8], style: &StyleSection) -> Vec<WidgetInfo> {
    let mut out = Vec::new();
    let Some(block) = style.blocks.iter().find(|b| b.index == 7 && b.count > 0 && b.offset > 0) else {
        return out;
    };
    for rec in watchface_bin::block_records(d, block.count, block.offset) {
        let off = rec.data_offset as usize;
        if off.checked_add(4).is_none_or(|e| e > d.len()) {
            continue;
        }
        let shape = d[off];
        let data_src = d[off + 1];
        let digits = d[off + 2];
        let flags = d[off + 3];
        let (x, y) = if rec.data_len >= 0x18 && off.checked_add(0x18).is_some_and(|e| e <= d.len()) {
            (
                u16::from_le_bytes([d[off + 0x14], d[off + 0x15]]) as u32,
                u16::from_le_bytes([d[off + 0x16], d[off + 0x17]]) as u32,
            )
        } else {
            (0, 0)
        };
        out.push(WidgetInfo {
            index: rec.idx as usize,
            shape,
            data_src,
            digits,
            type_id: flags >> 4,
            align: flags & 0x03,
            x,
            y,
        });
    }
    out
}

/// 构建编辑模型
/// - `model`: 设备型号/代号（如 n67、xmb10），有则用型号表定画布
/// - `style_index`: 当前样式（用于取壁纸槽位与组件）
pub fn build_edit_model(
    d: &[u8],
    model: Option<&str>,
    style_index: usize,
) -> Result<EditModel> {
    let header: BinHeader = watchface_bin::parse_header(d)?;
    let styles_raw = watchface_bin::walk_styles(d, &header)?;
    if styles_raw.is_empty() {
        return Err(anyhow!("没有样式段"));
    }
    let style_index = style_index.min(styles_raw.len() - 1);

    // 每个样式的预览图 + 图片数
    let mut styles = Vec::new();
    for (_, st) in &styles_raw {
        let (preview_png_base64, pw, ph) = match watchface_bin::decode_preview_for_style(d, st) {
            Ok((rgba, w, h)) => {
                let png = watchface_bin::encode_png_pub(&rgba, w, h).ok();
                (png, w, h)
            }
            Err(_) => (None, 0, 0),
        };
        let image_count = st
            .blocks
            .iter()
            .find(|b| b.index == 2)
            .map(|b| b.count as usize)
            .unwrap_or(0);
        styles.push(StyleInfo {
            index: st.index,
            name: st.name.clone(),
            image_count,
            preview_png_base64,
            preview_width: pw,
            preview_height: ph,
        });
    }

    let (_, cur_style) = &styles_raw[style_index];
    let wallpaper = find_wallpaper(d, cur_style);
    let widgets = parse_widgets(d, cur_style);

    // 画布尺寸：型号表优先；否则用壁纸图尺寸；再否则用预览图尺寸
    // 画布尺寸优先级：背景图（文件内自洽，保证与壁纸区域一致）>
    // 设备型号（仅当文件里没有明确背景图时兜底）> 预览图 > 默认
    let (canvas_width, canvas_height, canvas_source) = if let Some((rect, _)) = &wallpaper {
        (rect.w, rect.h, "background".to_string())
    } else if let Some((w, h)) = model.and_then(device_screen) {
        (w, h, "device".to_string())
    } else if let Some(s) = styles.iter().find(|s| s.index == style_index && s.preview_width > 0) {
        (s.preview_width, s.preview_height, "preview".to_string())
    } else {
        (466, 466, "default".to_string())
    };

    Ok(EditModel {
        watchface_id: header.watchface_id,
        name: header.name,
        canvas_width,
        canvas_height,
        canvas_source,
        style_count: styles_raw.len(),
        styles,
        wallpaper: wallpaper.as_ref().map(|(r, _)| r.clone()),
        wallpaper_image_id: wallpaper.map(|(_, id)| id),
        image_format: 6, // PNG（全部设备一致，见型号表）
        widgets,
    })
}

/// 供未来设备端使用：从设备表盘列表条目里拿型号（占位，见 bridge）
pub fn model_from_device_name(name: &str) -> Option<(u32, u32)> {
    device_screen(name)
}

#[allow(dead_code)]
fn unused(_: &BlockRecord) {}

#[cfg(test)]
mod tests {
    use super::{device_screen, vivo_device_screen, vivo_model_screen};

    #[test]
    fn vivo_gt2_and_iqoo_gt2_share_the_same_screen() {
        for model in [
            "vivo WATCH GT 2",
            "vivo WATCH GT2",
            "iQOO WATCH GT 2",
            "iQOO WATCH GT2",
        ] {
            assert_eq!(vivo_device_screen(model), Some((432, 514)), "{model}");
        }
        for model in ["WA2536B", "iWA2536B", "WATCH GT 2"] {
            assert_eq!(vivo_model_screen(model), Some((432, 514)), "{model}");
            assert_eq!(vivo_device_screen(model), None, "{model}");
        }
    }

    #[test]
    fn other_vivo_watches_keep_their_own_screen() {
        assert_eq!(vivo_device_screen("vivo WATCH GT"), Some((390, 450)));
        assert_eq!(vivo_device_screen("iQOO WATCH GT"), Some((390, 450)));
        assert_eq!(vivo_device_screen("vivo WATCH 5"), Some((466, 466)));
        assert_eq!(vivo_device_screen("iQOO WATCH"), Some((466, 466)));
        assert_eq!(vivo_model_screen("WATCH 6"), Some((466, 466)));
        for name in [
            "REDMI Watch 6 活力版   ",
            "REDMI Watch 5 Lite",
            "REDMI Watch 5 Active",
            "HUAWEI WATCH 5",
            "Galaxy Watch 6",
            "AVIVO WATCH 5",
            "Huawei Watch GT2 vivo",
        ] {
            assert_eq!(vivo_device_screen(name), None, "{name}");
        }
    }

    /// 画布匹配的回归网：改 `SCREEN_RULES` 时跑一遍。
    /// 重点盯三处顺序敏感：n65a/n65b/n65c 在 n65 之前、Pro 在非 Pro 之前、青春版被单独排除。
    #[test]
    fn device_screen_regression_table() {
        let cases: &[(&str, Option<(u32, u32)>)] = &[
            // 厂商内部代号
            ("miwear.watch.n65bcn", Some((410, 502))),
            ("miwear.watch.n65cn", Some((390, 450))),
            ("miwear.watch.o65mcn", Some((432, 514))),
            ("miwear.watch.o65cn", Some((432, 514))),
            ("miwear.watch.p65cn", Some((432, 514))),
            ("miwear.watch.n67cn", Some((336, 480))),
            ("miwear.watch.p67cn", Some((336, 480))),
            ("miwear.watch.o66cn", Some((212, 520))),
            ("miwear.watch.n66cn", Some((192, 490))),
            ("miwear.watch.q61cn", Some((480, 480))),
            ("miwear.watch.q63gl", Some((464, 464))),
            ("M2606W1", Some((464, 464))),
            ("M2607W1", Some((464, 464))),
            ("M2502W1", Some((464, 464))),
            ("M2530W1", Some((480, 480))),
            ("M2501W1", Some((480, 480))),
            ("M2456B1", Some((212, 520))),
            ("M2617B1", Some((212, 520))),
            ("xmws541", Some((464, 464))),
            ("xmws5", Some((480, 480))),
            ("xmw5", Some((480, 480))),
            ("小米手表 S5 41 mm", Some((464, 464))),
            ("Xiaomi Watch S5 46mm", Some((480, 480))),
            ("Xiaomi Watch 5", Some((480, 480))),
            // AstroBox 代号
            ("xmb10p", Some((336, 480))),
            ("xmb11", Some((212, 520))),
            ("xmrw6", Some((432, 514))),
            // 商品名：Pro 不能被非 Pro 抢走
            ("Xiaomi Smart Band 9 Pro", Some((336, 480))),
            ("小米手环9 Pro", Some((336, 480))),
            ("小米手环9", Some((192, 490))),
            ("小米手环10", Some((212, 520))),
            ("小米手环11", Some((212, 520))),
            ("红米手表 5", Some((432, 514))),
            ("Redmi Watch 5", Some((432, 514))),
            ("Redmi Watch 5 eSIM", Some((432, 514))),
            ("Redmi Watch 6", Some((432, 514))),
            // 青春版是另一块屏，不能并进红米 5
            ("红米手表 5 青春版", None),
            ("miwear.watch.q65acn", None),
            ("REDMI Watch 6 活力版   ", None),
            ("REDMI Watch 6 (Active)", None),
            ("REDMI Watch 5 Lite", None),
            ("REDMI Watch 5 (Lite)", None),
            ("REDMI Watch 5 Active", None),
            ("HUAWEI WATCH 5", None),
            ("Galaxy Watch 6", None),
            // 认不出返回 None（前端让用户手选，不猜）
            ("某台不认识的设备", None),
        ];
        for (input, want) in cases {
            assert_eq!(device_screen(input), *want, "输入：{input}");
        }
    }
}
