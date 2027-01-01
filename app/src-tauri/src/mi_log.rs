//! 免小米账号连接：解析小米运动健康导出的日志（Download/wearablelog）提取设备名称、MAC 与 AuthKey，
//! 并在日志 MAC 被脱敏/缺失时，自动结合系统已配对的小米穿戴蓝牙设备补全真实地址。

use crate::authkey::{self, AuthkeyClass};
use crate::bridge::AppState;
use crate::paid;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_INPUT_FILE_BYTES: u64 = 40 * 1024 * 1024;
const MAX_LOG_TEXT_BYTES: usize = 32 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 256;
const MAX_CANDIDATE_DEVICES: usize = 512;
const MAX_RETURNED_DEVICES: usize = 32;
const MAX_JSON_NEST_DEPTH: usize = 8;

/// RAII 临时文件清理守卫：无论解析成功、报错还是 panic，都保证立即删除含明文密钥的临时日志。
#[cfg(target_os = "android")]
struct TempFileGuard(std::path::PathBuf);

#[cfg(target_os = "android")]
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MiLogDevice {
    pub name: String,
    pub model: String,
    pub mac: String,
    pub authkey: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiLogReadResult {
    pub file_name: String,
    pub devices: Vec<MiLogDevice>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedLogDevice {
    pub name: String,
    #[serde(default)]
    pub model: String,
    pub mac: String,
    pub authkey: String,
    #[serde(default)]
    pub beaconkey: String,
    #[serde(default, rename = "fwVer")]
    pub fw_ver: String,
    #[serde(default)]
    pub identifier: String,
    #[serde(default = "default_status")]
    pub status: u64,
}

fn default_status() -> u64 {
    1
}

fn log_devices_path(state: &AppState) -> Option<(PathBuf, PathBuf)> {
    let root = state.app_data_dir.as_ref()?;
    let pdir = paid::paid_dir(root);
    Some((pdir.clone(), pdir.join("mi_log_devices.enc")))
}

/// 清除已持久化的免账号日志设备（退出登录时调用）。
pub(crate) fn clear_saved_log_devices(state: &AppState) {
    if let Some((_, path)) = log_devices_path(state) {
        let _ = fs::remove_file(path);
    }
}

fn save_log_devices_to_dir(
    pdir: &Path,
    incoming: Vec<SavedLogDevice>,
) -> Result<Vec<SavedLogDevice>, String> {
    let mut existing = load_log_devices_from_dir(pdir);
    for mut dev in incoming {
        let Some(mac) = normalize_mac_candidate(&dev.mac) else {
            continue;
        };
        let Some(key) = valid_key(&dev.authkey) else {
            continue;
        };
        dev.mac = mac.clone();
        dev.authkey = key;
        if dev.name.trim().is_empty() {
            dev.name = "小米穿戴设备".to_string();
        }
        if dev.identifier.trim().is_empty() {
            dev.identifier = format!("log:{mac}");
        }
        if let Some(slot) = existing.iter_mut().find(|d| d.mac.eq_ignore_ascii_case(&mac)) {
            *slot = dev;
        } else {
            existing.push(dev);
        }
    }
    existing.truncate(MAX_RETURNED_DEVICES);
    let plain = serde_json::to_vec(&existing).map_err(|e| format!("序列化设备失败: {e}"))?;
    let sealed = paid::seal_archive(pdir, &plain).map_err(|e| format!("加密设备列表失败: {e}"))?;
    paid::atomic_write(&pdir.join("mi_log_devices.enc"), &sealed)
        .map_err(|e| format!("保存设备列表失败: {e}"))?;
    Ok(existing)
}

fn load_log_devices_from_dir(pdir: &Path) -> Vec<SavedLogDevice> {
    let path = pdir.join("mi_log_devices.enc");
    let Ok(blob) = fs::read(&path) else {
        return Vec::new();
    };
    let Ok(plain) = paid::open_archive(pdir, &blob) else {
        return Vec::new();
    };
    serde_json::from_slice::<Vec<SavedLogDevice>>(&plain).unwrap_or_default()
}

/// 加密保存免账号日志导入的手环列表（按 MAC 合并去重，重开 App 自动恢复）。
#[tauri::command]
pub async fn xiaomi_log_devices_save(
    state: tauri::State<'_, AppState>,
    devices: Vec<SavedLogDevice>,
) -> Result<Vec<SavedLogDevice>, String> {
    let Some((pdir, _)) = log_devices_path(&state) else {
        return Err("本机数据目录尚未就绪".to_string());
    };
    save_log_devices_to_dir(&pdir, devices)
}

/// 读取已加密保存的免账号日志导入手环列表。
#[tauri::command]
pub async fn xiaomi_log_devices_load(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<SavedLogDevice>, String> {
    let Some((pdir, _)) = log_devices_path(&state) else {
        return Ok(Vec::new());
    };
    Ok(load_log_devices_from_dir(&pdir))
}

/// 清除已保存的免账号日志导入手环列表。
#[tauri::command]
pub async fn xiaomi_log_devices_clear(
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    clear_saved_log_devices(&state);
    Ok(())
}

#[tauri::command]
pub async fn xiaomi_open_mi_fitness(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        return app.conn_keep().open_mi_fitness();
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("仅安卓端支持直接打开小米运动健康".to_string())
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BondedBtItem {
    pub name: String,
    pub addr: String,
}

/// 返回系统已配对的小米/红米穿戴蓝牙设备（屏蔽耳机、散热背夹、音箱、车载等非穿戴设备）。
#[tauri::command]
pub async fn xiaomi_list_bonded_bt(app: tauri::AppHandle) -> Result<Vec<BondedBtItem>, String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        let handle = app.clone();
        let list = tauri::async_runtime::spawn_blocking(move || {
            handle.conn_keep().list_bonded_bluetooth_devices()
        })
        .await
        .map_err(|e| format!("读取已配对蓝牙异常: {e}"))??;
        let items: Vec<BondedBtItem> = list
            .into_iter()
            .filter_map(|d| {
                let addr = normalize_mac_candidate(&d.addr)?;
                if !is_xiaomi_wearable_bt(&d.name) {
                    return None;
                }
                Some(BondedBtItem {
                    name: clean_bt_display_name(&d.name),
                    addr,
                })
            })
            .collect();
        return Ok(items);
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(Vec::new())
    }
}

/// 读取并解析小米运动健康导出日志：
/// - 安卓端自动调用 connkeep 插件直达 `Download/wearablelog` 读取最新日志（解析后无论成功/异常立即删临时缓存）
/// - 若日志中有设备的 MAC 缺失或被脱敏，自动静默读取系统已配对蓝牙设备完成智能匹配（只匹配小米穿戴设备）
/// - 桌面端或传了本地路径时可直接解析指定路径（同样受 40 MiB 大小限制）
#[tauri::command]
pub async fn xiaomi_read_log_keys(
    app: tauri::AppHandle,
    path: Option<String>,
    force_pick: Option<bool>,
) -> Result<MiLogReadResult, String> {
    if let Some(p) = path.filter(|s| !s.trim().is_empty()) {
        let p_buf = Path::new(p.trim()).to_path_buf();
        let name = p_buf
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("log")
            .to_string();
        let devices = tauri::async_runtime::spawn_blocking(move || parse_log_path(&p_buf))
            .await
            .map_err(|e| format!("解析日志任务异常: {e}"))??;
        return Ok(MiLogReadResult {
            file_name: name,
            devices,
        });
    }

    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        let handle = app.clone();
        let force = force_pick.unwrap_or(false);
        let file = tauri::async_runtime::spawn_blocking(move || {
            handle.conn_keep().read_mi_fitness_log(force)
        })
        .await
        .map_err(|e| format!("读取日志任务异常: {e}"))??;
        let tmp_path = Path::new(&file.path).to_path_buf();
        let handle_bt = app.clone();
        let devices = tauri::async_runtime::spawn_blocking(move || {
            let _guard = TempFileGuard(tmp_path.clone());
            let mut parsed = parse_log_path_internal(&tmp_path)?;
            if parsed.iter().any(|d| d.mac.is_empty()) {
                if let Ok(raw_bt) = handle_bt.conn_keep().list_bonded_bluetooth_devices() {
                    let bonded: Vec<BondedBtItem> = raw_bt
                        .into_iter()
                        .filter_map(|d| {
                            let addr = normalize_mac_candidate(&d.addr)?;
                            Some(BondedBtItem { name: d.name, addr })
                        })
                        .collect();
                    resolve_missing_macs_with_bonded(&mut parsed, &bonded);
                }
            }
            Ok::<Vec<MiLogDevice>, String>(finalize_devices(parsed))
        })
        .await
        .map_err(|e| format!("解析日志任务异常: {e}"))??;
        return Ok(MiLogReadResult {
            file_name: file.file_name,
            devices,
        });
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, force_pick);
        Err("请提供导出的日志文件路径".to_string())
    }
}

pub fn parse_log_path(path: &Path) -> Result<Vec<MiLogDevice>, String> {
    let entries = parse_log_path_internal(path)?;
    Ok(finalize_devices(entries))
}

fn parse_log_path_internal(path: &Path) -> Result<Vec<ParsedLogEntry>, String> {
    let meta = fs::metadata(path).map_err(|e| format!("读取日志文件失败: {e}"))?;
    if meta.len() > MAX_INPUT_FILE_BYTES {
        return Err("日志文件超过 40 MB 上限，无法解析".to_string());
    }
    let f = fs::File::open(path).map_err(|e| format!("读取日志文件失败: {e}"))?;
    let mut bytes = Vec::new();
    f.take(MAX_INPUT_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取日志文件失败: {e}"))?;
    if bytes.len() as u64 > MAX_INPUT_FILE_BYTES {
        return Err("日志文件超过 40 MB 上限，无法解析".to_string());
    }
    if bytes.is_empty() {
        return Err("日志文件为空，请重新在小米运动健康导出日志".to_string());
    }
    let devices = if bytes.len() >= 4 && &bytes[..4] == b"PK\x03\x04" {
        parse_zip_bytes_internal(&bytes)?
    } else {
        let text = String::from_utf8_lossy(&bytes);
        parse_log_text_internal(&text)
    };
    if devices.is_empty() {
        return Err(
            "没在日志里找到手环信息，请先在小米运动健康连接一次手环后再导出日志".to_string(),
        );
    }
    Ok(devices)
}

#[allow(dead_code)]
fn parse_zip_bytes(bytes: &[u8]) -> Result<Vec<MiLogDevice>, String> {
    Ok(finalize_devices(parse_zip_bytes_internal(bytes)?))
}

fn parse_zip_bytes_internal(bytes: &[u8]) -> Result<Vec<ParsedLogEntry>, String> {
    let cursor = std::io::Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor).map_err(|e| format!("日志压缩包损坏: {e}"))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err("日志压缩包条目过多，无法解析".to_string());
    }
    let mut candidate_indices: Vec<(u8, usize)> = Vec::new();
    for i in 0..archive.len() {
        let Ok(entry) = archive.by_index(i) else {
            continue;
        };
        if entry.is_dir() {
            continue;
        }
        let lower = entry.name().to_ascii_lowercase();
        let prio = if lower.ends_with("xiaomifit.device.log") {
            0
        } else if lower.ends_with("xiaomifit.main.log") {
            1
        } else if lower.ends_with(".log") || lower.ends_with(".txt") {
            2
        } else {
            continue;
        };
        candidate_indices.push((prio, i));
    }
    candidate_indices.sort_by_key(|(prio, idx)| (*prio, *idx));

    let mut all_entries: Vec<ParsedLogEntry> = Vec::new();
    let mut hints = LogHints::default();
    let mut total_read = 0usize;
    for (_, idx) in candidate_indices {
        let Ok(entry) = archive.by_index(idx) else {
            continue;
        };
        let remaining = MAX_LOG_TEXT_BYTES.saturating_sub(total_read);
        if remaining == 0 {
            break;
        }
        let mut buf = Vec::new();
        if entry.take(remaining as u64).read_to_end(&mut buf).is_err() {
            continue;
        }
        total_read += buf.len();
        let text = String::from_utf8_lossy(&buf);
        collect_from_text(&text, &mut all_entries, &mut hints);
    }
    Ok(merge_and_enrich(all_entries, &hints))
}

pub fn parse_log_text(text: &str) -> Vec<MiLogDevice> {
    finalize_devices(parse_log_text_internal(text))
}

fn parse_log_text_internal(text: &str) -> Vec<ParsedLogEntry> {
    let mut entries = Vec::new();
    let mut hints = LogHints::default();
    collect_from_text(text, &mut entries, &mut hints);
    merge_and_enrich(entries, &hints)
}

fn collect_from_text(text: &str, out: &mut Vec<ParsedLogEntry>, hints: &mut LogHints) {
    for slice in iter_json_objects(text) {
        if let Ok(val) = serde_json::from_str::<Value>(slice) {
            let mut ctx = JsonContext::default();
            collect_from_json(&val, &mut ctx, 0, out, hints);
        }
    }
    collect_from_kv_lines(text, out, hints);
}

/// 6 字节 MAC 掩码：每个字节要么已知（`Some(byte)`），要么被脱敏（`None`，如 `**` 或 `XX`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct MacPattern {
    bytes: [Option<u8>; 6],
}

impl MacPattern {
    fn known_count(&self) -> usize {
        self.bytes.iter().filter(|b| b.is_some()).count()
    }

    fn matches(&self, full_mac: &str) -> bool {
        let Some(target) = parse_full_mac_bytes(full_mac) else {
            return false;
        };
        if self.known_count() < 2 {
            return false;
        }
        for i in 0..6 {
            if let Some(expected) = self.bytes[i] {
                if target[i] != expected {
                    return false;
                }
            }
        }
        true
    }
}

#[derive(Debug, Clone)]
struct ParsedLogEntry {
    name: String,
    model: String,
    did: String,
    mac: String,
    mac_hint: Option<MacPattern>,
    authkey: String,
}

#[derive(Default)]
struct LogHints {
    did_to_mac: HashMap<String, String>,
    did_to_hint: HashMap<String, MacPattern>,
    did_to_name: HashMap<String, String>,
    did_to_model: HashMap<String, String>,
    model_to_macs: HashMap<String, HashSet<String>>,
    all_full_macs: HashSet<String>,
}

impl LogHints {
    fn record(
        &mut self,
        did: Option<&str>,
        name: Option<&str>,
        model: Option<&str>,
        mac: Option<&str>,
        mac_hint: Option<MacPattern>,
    ) {
        if let Some(m) = mac.filter(|s| !s.is_empty()) {
            self.all_full_macs.insert(m.to_string());
            if let Some(mod_str) = model.filter(|s| !s.is_empty()) {
                self.model_to_macs
                    .entry(mod_str.to_ascii_lowercase())
                    .or_default()
                    .insert(m.to_string());
            }
        }
        if let Some(d) = did.filter(|s| !s.is_empty()) {
            let key = d.to_ascii_lowercase();
            if let Some(m) = mac.filter(|s| !s.is_empty()) {
                self.did_to_mac.entry(key.clone()).or_insert_with(|| m.to_string());
            }
            if let Some(h) = mac_hint {
                self.did_to_hint
                    .entry(key.clone())
                    .and_modify(|cur| {
                        if h.known_count() > cur.known_count() {
                            *cur = h;
                        }
                    })
                    .or_insert(h);
            }
            if let Some(n) = name.filter(|s| !s.is_empty() && !is_generic_device_name(s)) {
                self.did_to_name
                    .entry(key.clone())
                    .or_insert_with(|| n.to_string());
            }
            if let Some(mod_str) = model.filter(|s| !s.is_empty()) {
                self.did_to_model
                    .entry(key)
                    .or_insert_with(|| mod_str.to_string());
            }
        }
    }
}

#[derive(Default, Clone)]
struct JsonContext {
    name: Option<String>,
    model: Option<String>,
    did: Option<String>,
    mac: Option<String>,
    mac_hint: Option<MacPattern>,
}

const NAME_KEYS: &[&str] = &[
    "name",
    "deviceName",
    "device_name",
    "btName",
    "bt_name",
    "nickName",
    "nickname",
    "productName",
    "product_name",
    "displayName",
    "display_name",
    "alias",
];

const MODEL_KEYS: &[&str] = &[
    "model",
    "productModel",
    "product_model",
    "deviceModel",
    "device_model",
];

const DID_KEYS: &[&str] = &["did", "deviceId", "device_id", "miDid", "mi_did"];

const MAC_KEYS: &[&str] = &[
    "mac",
    "btMac",
    "bt_mac",
    "address",
    "macAddress",
    "mac_address",
    "btAddress",
    "bt_address",
    "bleMac",
    "ble_mac",
    "deviceMac",
    "device_mac",
    "devMac",
    "dev_mac",
    "bluetoothAddress",
    "bluetooth_address",
    "classicMac",
    "classic_mac",
];

const KEY_KEYS: &[&str] = &[
    "encryptKey",
    "encrypt_key",
    "authKey",
    "auth_key",
    "authkey",
];

fn collect_from_json(
    val: &Value,
    parent: &mut JsonContext,
    depth: usize,
    out: &mut Vec<ParsedLogEntry>,
    hints: &mut LogHints,
) {
    if out.len() >= MAX_CANDIDATE_DEVICES || depth > MAX_JSON_NEST_DEPTH {
        return;
    }
    match val {
        Value::Object(map) => {
            let mut cur = parent.clone();
            if let Some(n) = extract_str(map, NAME_KEYS) {
                if !is_generic_device_name(&n) || cur.name.is_none() {
                    cur.name = Some(n);
                }
            }
            if let Some(m) = extract_str(map, MODEL_KEYS) {
                cur.model = Some(m);
            }
            if let Some(did) = extract_str_or_num(map, DID_KEYS) {
                if cur.mac.is_none() {
                    if let Some(eui_mac) = mac_from_eui64(&did) {
                        cur.mac = Some(eui_mac);
                    }
                }
                cur.did = Some(did);
            }
            if let Some(raw_mac) = extract_str(map, MAC_KEYS) {
                if let Some(full) = normalize_mac_candidate(&raw_mac)
                    .or_else(|| normalize_compact_mac(&raw_mac))
                {
                    cur.mac = Some(full);
                } else if let Some(pat) = parse_masked_mac(&raw_mac) {
                    if cur
                        .mac_hint
                        .map_or(true, |old| pat.known_count() > old.known_count())
                    {
                        cur.mac_hint = Some(pat);
                    }
                }
            }

            hints.record(
                cur.did.as_deref(),
                cur.name.as_deref(),
                cur.model.as_deref(),
                cur.mac.as_deref(),
                cur.mac_hint,
            );

            // 不匹配宽泛的 "token"，避免把登录态/无关 32 位 hex 误判成设备 AuthKey
            if let Some(key) = extract_str(map, KEY_KEYS).and_then(|s| valid_key(&s)) {
                out.push(ParsedLogEntry {
                    name: cur.name.clone().unwrap_or_default(),
                    model: cur.model.clone().unwrap_or_default(),
                    did: cur.did.clone().unwrap_or_default(),
                    mac: cur.mac.clone().unwrap_or_default(),
                    mac_hint: cur.mac_hint,
                    authkey: key,
                });
            }

            for child in map.values() {
                if out.len() >= MAX_CANDIDATE_DEVICES {
                    break;
                }
                collect_from_json(child, &mut cur, depth + 1, out, hints);
            }
        }
        Value::Array(items) => {
            for item in items {
                if out.len() >= MAX_CANDIDATE_DEVICES {
                    break;
                }
                collect_from_json(item, parent, depth + 1, out, hints);
            }
        }
        // 小米日志常把 detail 字段存成转义 JSON 字符串（如 `"detail": "{\"mac\":...,\"encryptKey\":...}"`）
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.len() >= 12
                && trimmed.len() <= 128 * 1024
                && ((trimmed.starts_with('{') && trimmed.ends_with('}'))
                    || (trimmed.starts_with('[') && trimmed.ends_with(']')))
            {
                if let Ok(nested) = serde_json::from_str::<Value>(trimmed) {
                    let mut nested_ctx = parent.clone();
                    collect_from_json(&nested, &mut nested_ctx, depth + 1, out, hints);
                }
            }
        }
        _ => {}
    }
}

fn extract_str(map: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    for target in keys {
        if let Some(v) = map.get(*target).and_then(|v| v.as_str()) {
            let t = v.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    for (k, v) in map {
        if let Some(s) = v.as_str() {
            let t = s.trim();
            if !t.is_empty() && keys.iter().any(|target| k.eq_ignore_ascii_case(target)) {
                return Some(t.to_string());
            }
        }
    }
    None
}

fn extract_str_or_num(map: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    if let Some(s) = extract_str(map, keys) {
        return Some(s);
    }
    for target in keys {
        if let Some(n) = map.get(*target).and_then(|v| v.as_i64()) {
            return Some(n.to_string());
        }
        if let Some(n) = map.get(*target).and_then(|v| v.as_u64()) {
            return Some(n.to_string());
        }
    }
    None
}

/// 扫描 KV / Kotlin `Device(...)` 格式行：支持同一行内出现多台设备，并同步收集跨行 MAC 线索。
fn collect_from_kv_lines(text: &str, out: &mut Vec<ParsedLogEntry>, hints: &mut LogHints) {
    for line in text.lines() {
        // 先收集行内全局 MAC / did 线索（哪怕这行没有 authKey，也可能带有某台设备的真实 MAC）
        if let Some(line_mac) = find_first_mac(line) {
            let did = find_kv_field(line, DID_KEYS);
            let model = find_kv_field(line, MODEL_KEYS);
            let name = find_kv_field(line, NAME_KEYS);
            hints.record(
                did.as_deref(),
                name.as_deref(),
                model.as_deref(),
                Some(&line_mac),
                None,
            );
        }

        if out.len() >= MAX_CANDIDATE_DEVICES {
            continue;
        }

        let key_positions = find_all_key_positions(line);
        if key_positions.is_empty() {
            continue;
        }

        for (idx, &pos) in key_positions.iter().enumerate() {
            if out.len() >= MAX_CANDIDATE_DEVICES {
                break;
            }
            let after = &line[pos..];
            let Some(hex_key) = find_first_hex32(after) else {
                continue;
            };

            // 切出当前设备对应的局部上下文窗口，避免单行多设备串台
            let prev_bound = if idx > 0 { key_positions[idx - 1] } else { 0 };
            let next_bound = if idx + 1 < key_positions.len() {
                key_positions[idx + 1]
            } else {
                line.len()
            };
            let win_start = find_segment_start(line, prev_bound, pos);
            let win_end = find_segment_end(line, pos, next_bound);
            let segment = &line[win_start..win_end];

            let did = find_kv_field(segment, DID_KEYS).unwrap_or_default();
            let raw_mac_field = find_kv_field(segment, MAC_KEYS);
            let mut mac = raw_mac_field
                .as_deref()
                .and_then(|s| normalize_mac_candidate(s).or_else(|| normalize_compact_mac(s)))
                .or_else(|| find_first_mac(segment))
                .or_else(|| mac_from_eui64(&did))
                .unwrap_or_default();
            let mac_hint = if mac.is_empty() {
                raw_mac_field
                    .as_deref()
                    .and_then(parse_masked_mac)
                    .or_else(|| find_first_masked_mac(segment))
            } else {
                None
            };
            // 如果局部片段没拿到 MAC 且整行只有这一个 key，兜底扫整行
            if mac.is_empty() && key_positions.len() == 1 {
                if let Some(m) = find_first_mac(line) {
                    mac = m;
                }
            }
            let model = find_kv_field(segment, MODEL_KEYS).unwrap_or_default();
            let name = find_kv_field(segment, NAME_KEYS).unwrap_or_default();

            hints.record(
                (!did.is_empty()).then_some(did.as_str()),
                (!name.is_empty()).then_some(name.as_str()),
                (!model.is_empty()).then_some(model.as_str()),
                (!mac.is_empty()).then_some(mac.as_str()),
                mac_hint,
            );

            out.push(ParsedLogEntry {
                name,
                model,
                did,
                mac,
                mac_hint,
                authkey: hex_key,
            });
        }
    }
}

fn find_all_key_positions(line: &str) -> Vec<usize> {
    let bytes = line.as_bytes();
    let needles: &[&[u8]] = &[b"encryptkey", b"authkey", b"encrypt_key", b"auth_key"];
    let mut positions = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let mut matched_len = 0usize;
        for needle in needles {
            if i + needle.len() <= bytes.len()
                && bytes[i..i + needle.len()]
                    .iter()
                    .zip(needle.iter())
                    .all(|(a, b)| a.to_ascii_lowercase() == *b)
            {
                // 确保前面不是字母，避免误命中奇怪长单词中间
                let prev_alpha = i > 0 && bytes[i - 1].is_ascii_alphabetic();
                if !prev_alpha && needle.len() > matched_len {
                    matched_len = needle.len();
                }
            }
        }
        if matched_len > 0 {
            positions.push(i);
            i += matched_len;
        } else {
            i += 1;
        }
    }
    positions
}

fn find_segment_start(line: &str, min_bound: usize, key_pos: usize) -> usize {
    let prefix = &line[min_bound..key_pos];
    if let Some(rel) = prefix.rfind("Device(") {
        return min_bound + rel;
    }
    if let Some(rel) = prefix.rfind('{') {
        return min_bound + rel;
    }
    min_bound
}

fn find_segment_end(line: &str, key_pos: usize, max_bound: usize) -> usize {
    let suffix = &line[key_pos..max_bound];
    if let Some(rel) = suffix.find("Device(") {
        return key_pos + rel;
    }
    max_bound
}

fn find_first_hex32(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut start = None;
    for (i, &b) in bytes.iter().enumerate() {
        if b.is_ascii_hexdigit() {
            if start.is_none() {
                start = Some(i);
            }
        } else if let Some(st) = start.take() {
            if i - st == 32 {
                return valid_key(&s[st..i]);
            }
        }
    }
    if let Some(st) = start {
        if bytes.len() - st == 32 {
            return valid_key(&s[st..]);
        }
    }
    None
}

/// 纯字节扫描 ASCII MAC 地址（XX:XX:XX:XX:XX:XX 或 XX-XX-XX-XX-XX-XX）。
fn find_first_mac(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    if bytes.len() < 17 {
        return None;
    }
    for i in 0..=bytes.len() - 17 {
        let win = &bytes[i..i + 17];
        let sep = win[2];
        if sep != b':' && sep != b'-' {
            continue;
        }
        let mut ok = true;
        for (idx, &b) in win.iter().enumerate() {
            if idx % 3 == 2 {
                if b != sep {
                    ok = false;
                    break;
                }
            } else if !b.is_ascii_hexdigit() {
                ok = false;
                break;
            }
        }
        if !ok {
            continue;
        }
        let prev_hex = i > 0 && bytes[i - 1].is_ascii_hexdigit();
        let next_hex = i + 17 < bytes.len() && bytes[i + 17].is_ascii_hexdigit();
        if prev_hex || next_hex {
            continue;
        }
        let mac: String = win
            .iter()
            .enumerate()
            .map(|(idx, &b)| {
                if idx % 3 == 2 {
                    ':'
                } else {
                    (b as char).to_ascii_uppercase()
                }
            })
            .collect();
        if mac != "00:00:00:00:00:00" && mac != "FF:FF:FF:FF:FF:FF" {
            return Some(mac);
        }
    }
    None
}

/// 扫描形如 `E4:**:**:**:C7:6E`、`**:**:**:**:C7:6E`、`E3:A5:65:XX:XX:XX` 的脱敏 MAC。
fn find_first_masked_mac(s: &str) -> Option<MacPattern> {
    let bytes = s.as_bytes();
    if bytes.len() < 17 {
        return None;
    }
    for i in 0..=bytes.len() - 17 {
        let win = &bytes[i..i + 17];
        let sep = win[2];
        if sep != b':' && sep != b'-' {
            continue;
        }
        if win[5] != sep || win[8] != sep || win[11] != sep || win[14] != sep {
            continue;
        }
        let prev_alnum = i > 0 && (bytes[i - 1].is_ascii_hexdigit() || bytes[i - 1] == b'*');
        let next_alnum =
            i + 17 < bytes.len() && (bytes[i + 17].is_ascii_hexdigit() || bytes[i + 17] == b'*');
        if prev_alnum || next_alnum {
            continue;
        }
        if let Ok(seg) = std::str::from_utf8(win) {
            if let Some(pat) = parse_masked_mac(seg) {
                return Some(pat);
            }
        }
    }
    None
}

fn parse_masked_mac(raw: &str) -> Option<MacPattern> {
    let trimmed = raw.trim();
    let sep = if trimmed.contains(':') {
        ':'
    } else if trimmed.contains('-') {
        '-'
    } else {
        return None;
    };
    let parts: Vec<&str> = trimmed.split(sep).collect();
    if parts.len() != 6 {
        return None;
    }
    let mut bytes = [None; 6];
    let mut masked_any = false;
    let mut known = 0usize;
    for (idx, part) in parts.iter().enumerate() {
        let p = part.trim();
        if p.len() == 2 && p.as_bytes().iter().all(|b| b.is_ascii_hexdigit()) {
            if let Ok(v) = u8::from_str_radix(p, 16) {
                bytes[idx] = Some(v);
                known += 1;
            } else {
                return None;
            }
        } else if !p.is_empty()
            && p.len() <= 2
            && p.as_bytes()
                .iter()
                .all(|b| matches!(*b, b'*' | b'x' | b'X' | b'?'))
        {
            bytes[idx] = None;
            masked_any = true;
        } else {
            return None;
        }
    }
    if masked_any && known >= 2 {
        Some(MacPattern { bytes })
    } else {
        None
    }
}

fn parse_full_mac_bytes(mac: &str) -> Option<[u8; 6]> {
    let norm = normalize_mac_candidate(mac)?;
    let mut out = [0u8; 6];
    for (idx, part) in norm.split(':').enumerate() {
        out[idx] = u8::from_str_radix(part, 16).ok()?;
    }
    Some(out)
}

fn normalize_compact_mac(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() != 12 || !trimmed.as_bytes().iter().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let upper = trimmed.to_ascii_uppercase();
    if upper == "000000000000" || upper == "FFFFFFFFFFFF" {
        return None;
    }
    Some(format!(
        "{}:{}:{}:{}:{}:{}",
        &upper[0..2],
        &upper[2..4],
        &upper[4..6],
        &upper[6..8],
        &upper[8..10],
        &upper[10..12]
    ))
}

/// 从 EUI-64 格式 `deviceId`（例如 `E3A565FFFE789538`）还原 6 字节 MAC（`E3:A5:65:78:95:38`）。
fn mac_from_eui64(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() != 16 || !trimmed.as_bytes().iter().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let upper = trimmed.to_ascii_uppercase();
    if &upper[6..10] != "FFFE" {
        return None;
    }
    let compact = format!("{}{}", &upper[0..6], &upper[10..16]);
    normalize_compact_mac(&compact)
}

fn find_kv_field(line: &str, keys: &[&str]) -> Option<String> {
    for key in keys {
        let mut search_from = 0usize;
        while let Some(rel) = line[search_from..].find(key) {
            let idx = search_from + rel;
            search_from = idx + key.len();
            // 避免把 "deviceName" 当成 "name" 截断，确认前一位不是字母
            if idx > 0 && line.as_bytes()[idx - 1].is_ascii_alphabetic() {
                continue;
            }
            let rest = line[idx + key.len()..].trim_start();
            let Some(rest) = rest
                .strip_prefix('=')
                .or_else(|| rest.strip_prefix(':'))
                .map(str::trim_start)
            else {
                continue;
            };
            let rest = rest.trim_start_matches(['"', '\'']);
            let end = rest
                .find([',', ';', '}', ']', ')', '"', '\'', '\r', '\n'])
                .unwrap_or(rest.len());
            let val = rest[..end].trim();
            if !val.is_empty() && val.len() <= 64 && !val.eq_ignore_ascii_case("null") {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn valid_key(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if authkey::analyze(trimmed).class == AuthkeyClass::ValidHex32 {
        Some(trimmed.to_ascii_lowercase())
    } else {
        None
    }
}

fn normalize_mac_candidate(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() != 17 {
        return None;
    }
    let sep = trimmed.as_bytes()[2];
    if sep != b':' && sep != b'-' {
        return None;
    }
    for (idx, b) in trimmed.as_bytes().iter().enumerate() {
        if idx % 3 == 2 {
            if *b != sep {
                return None;
            }
        } else if !b.is_ascii_hexdigit() {
            return None;
        }
    }
    let mac = trimmed.replace('-', ":").to_ascii_uppercase();
    if mac == "00:00:00:00:00:00" || mac == "FF:FF:FF:FF:FF:FF" {
        return None;
    }
    Some(mac)
}

fn is_generic_device_name(name: &str) -> bool {
    let t = name.trim();
    t.is_empty() || t == "小米穿戴设备" || t == "未知设备"
}

fn merge_and_enrich(items: Vec<ParsedLogEntry>, hints: &LogHints) -> Vec<ParsedLogEntry> {
    let mut by_key: HashMap<String, ParsedLogEntry> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    let mut seen_order: HashSet<String> = HashSet::new();

    for mut item in items {
        let key = item.authkey.to_ascii_lowercase();
        item.authkey = key.clone();
        if let Some(existing) = by_key.get_mut(&key) {
            if existing.mac.is_empty() && !item.mac.is_empty() {
                existing.mac = item.mac;
            }
            if existing.did.is_empty() && !item.did.is_empty() {
                existing.did = item.did;
            }
            if (is_generic_device_name(&existing.name)) && !is_generic_device_name(&item.name) {
                existing.name = item.name;
            }
            if existing.model.is_empty() && !item.model.is_empty() {
                existing.model = item.model;
            }
            if let Some(h) = item.mac_hint {
                if existing
                    .mac_hint
                    .map_or(true, |old| h.known_count() > old.known_count())
                {
                    existing.mac_hint = Some(h);
                }
            }
        } else {
            if seen_order.insert(key.clone()) {
                order.push(key.clone());
            }
            by_key.insert(key, item);
        }
    }

    let mut merged: Vec<ParsedLogEntry> = order
        .into_iter()
        .take(MAX_RETURNED_DEVICES)
        .filter_map(|k| by_key.remove(&k))
        .collect();

    // 跨行线索补全：按 did -> 脱敏掩码匹配日志中完整 MAC -> 唯一 model 对应 MAC
    for entry in &mut merged {
        if !entry.did.is_empty() {
            let dk = entry.did.to_ascii_lowercase();
            if entry.mac.is_empty() {
                if let Some(m) = hints.did_to_mac.get(&dk) {
                    entry.mac = m.clone();
                }
            }
            if entry.mac_hint.is_none() {
                if let Some(&h) = hints.did_to_hint.get(&dk) {
                    entry.mac_hint = Some(h);
                }
            }
            if is_generic_device_name(&entry.name) {
                if let Some(n) = hints.did_to_name.get(&dk) {
                    entry.name = n.clone();
                }
            }
            if entry.model.is_empty() {
                if let Some(m) = hints.did_to_model.get(&dk) {
                    entry.model = m.clone();
                }
            }
        }
        if entry.mac.is_empty() {
            if let Some(pat) = entry.mac_hint {
                let matches: Vec<&String> = hints
                    .all_full_macs
                    .iter()
                    .filter(|m| pat.matches(m))
                    .collect();
                if matches.len() == 1 {
                    entry.mac = matches[0].clone();
                }
            }
        }
        if entry.mac.is_empty() && !entry.model.is_empty() {
            if let Some(set) = hints.model_to_macs.get(&entry.model.to_ascii_lowercase()) {
                if set.len() == 1 {
                    if let Some(only) = set.iter().next() {
                        entry.mac = only.clone();
                    }
                }
            }
        }
    }

    merged
}

/// 判断已配对蓝牙设备名是否为小米/红米手环或手表（严格过滤耳机、散热背夹、音箱、车载等无关设备）。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) fn is_xiaomi_wearable_bt(raw_name: &str) -> bool {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();

    // 明确非穿戴黑名单（包含常见耳机、散热器、音箱、其他品牌等）
    const DENY_TOKENS: &[&str] = &[
        "tws",
        "buds",
        "airpods",
        "earbud",
        "earphone",
        "headphone",
        "headset",
        "speaker",
        "cooler",
        "magcooler",
        "edifier",
        "sound",
        "audio",
        "mouse",
        "keyboard",
        "pencil",
        "stylus",
        "gamepad",
        "car",
        "vivo",
        "iqoo",
        "oppo",
        "oneplus",
        "realme",
        "huawei",
        "honor",
        "samsung",
        "galaxy",
        "apple",
        "garmin",
        "amazfit",
        "black shark",
        "耳机",
        "音箱",
        "音响",
        "散热",
        "背夹",
        "车载",
        "鼠标",
        "键盘",
        "手柄",
        "漫步者",
        "网易智造",
    ];
    if DENY_TOKENS.iter().any(|tok| lower.contains(tok)) {
        return false;
    }

    // 小米/红米穿戴白名单
    const ALLOW_TOKENS: &[&str] = &[
        "xiaomi smart band",
        "mi smart band",
        "xiaomi band",
        "mi band",
        "redmi band",
        "redmi watch",
        "xiaomi watch",
        "mi watch",
        "xiaomi color",
        "小米手环",
        "小米手表",
        "红米手表",
        "红米手环",
        "小米穿戴",
    ];
    if ALLOW_TOKENS.iter().any(|tok| lower.contains(tok)) {
        return true;
    }

    // 兜底匹配带 Xiaomi / Redmi + Band / Watch 的变体（如 "Xiaomi Watch S4 8A2F"）
    let has_brand = lower.contains("xiaomi") || lower.contains("redmi") || lower.contains("小米") || lower.contains("红米");
    let has_wearable = lower.contains("band") || lower.contains("watch") || lower.contains("手环") || lower.contains("手表");
    has_brand && has_wearable
}

/// 去掉蓝牙广播名末尾附带的 4 位 MAC 尾号（如 `Xiaomi Smart Band 10 C76E` → `Xiaomi Smart Band 10`）。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn clean_bt_display_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some((head, tail)) = trimmed.rsplit_once(' ') {
        if tail.len() == 4 && tail.as_bytes().iter().all(|b| b.is_ascii_hexdigit()) {
            let h = head.trim();
            if !h.is_empty() {
                return h.to_string();
            }
        }
    }
    trimmed.to_string()
}

/// 把中文/英文/代号归一化为统一的小米穿戴家族键，方便日志条目与系统已配对穿戴蓝牙一对一匹配。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn wearable_family_key(name: &str, model: &str) -> Option<String> {
    let joined = format!("{} {}", name, model).to_ascii_lowercase();
    let compact: String = joined
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '_' && *c != '-')
        .collect();
    if compact.is_empty() {
        return None;
    }

    let hardware_code = crate::bridge::xiaomi_hardware_device_code(model, "")
        .or_else(|| crate::bridge::xiaomi_hardware_device_code(name, ""))
        .or_else(|| crate::bridge::xiaomi_watch_name_code(&compact));
    let hardware_family = match hardware_code {
        Some("xmb9") => Some("mi-band-9"),
        Some("xmb9p") => Some("mi-band-9-pro"),
        Some("xmb10") => Some("mi-band-10"),
        Some("xmb10nfc") => Some("mi-band-10-nfc"),
        Some("xmb10p") => Some("mi-band-10-pro"),
        Some("xmb11") => Some("mi-band-11"),
        Some("xmb11nfc") => Some("mi-band-11-nfc"),
        Some("xmrw5") => Some("redmi-watch-5"),
        Some("xmrw5xring") => Some("redmi-watch-5-esim"),
        Some("xmrw6") => Some("redmi-watch-6"),
        Some("xmws3") => Some("xiaomi-watch-s3"),
        Some("xmws4") => Some("xiaomi-watch-s4"),
        Some("xmws441") => Some("xiaomi-watch-s4-41mm"),
        Some("xmws4xring") => Some("xiaomi-watch-s4-xring"),
        Some("xmws4sport") => Some("xiaomi-watch-s4-sport"),
        Some("xmws5") => Some("xiaomi-watch-s5"),
        Some("xmws541") => Some("xiaomi-watch-s5-41mm"),
        Some("xmw5") => Some("xiaomi-watch-5"),
        _ => None,
    };
    if let Some(family) = hardware_family {
        return Some(family.to_owned());
    }

    // 按更具体（Pro / eSIM / 青春版 / 活力版）优先的顺序判断
    let is_pro = compact.contains("pro");
    let is_esim = compact.contains("esim");
    let is_lite = compact.contains("lite") || compact.contains("青春");
    let is_active = compact.contains("active") || compact.contains("活力");

    if compact.contains("m2457") {
        return Some("mi-band-10".to_string());
    }
    if compact.contains("m2402") {
        return Some("mi-band-9-pro".to_string());
    }
    if compact.contains("m2345") {
        return Some("mi-band-9".to_string());
    }
    if compact.contains("m2333") || compact.contains(".m67") || compact.ends_with("m67") {
        return Some("mi-band-8-pro".to_string());
    }
    if compact.contains("m2239") {
        return Some("mi-band-8".to_string());
    }
    if compact.contains("m2445") || compact.contains("xmrw6") {
        return Some(if is_active {
            "redmi-watch-6-active".to_string()
        } else {
            "redmi-watch-6".to_string()
        });
    }
    if compact.contains("m2428") || compact.contains("xmrw5") {
        return Some(if is_esim || compact.contains("xmrw5xring") {
            "redmi-watch-5-esim".to_string()
        } else if is_lite {
            "redmi-watch-5-lite".to_string()
        } else {
            "redmi-watch-5".to_string()
        });
    }
    if compact.contains("m2315") {
        return Some("redmi-watch-4".to_string());
    }

    // 通用名称提取：手环 / Smart Band / Band + 数字
    if let Some(num) = extract_series_number(&compact, &["小米手环", "xiaomismartband", "mismartband", "xiaomiband", "miband", "smartband"]) {
        return Some(if is_pro {
            format!("mi-band-{num}-pro")
        } else if matches!(num.as_str(), "10" | "11") && compact.contains("nfc") {
            format!("mi-band-{num}-nfc")
        } else if is_active {
            format!("mi-band-{num}-active")
        } else {
            format!("mi-band-{num}")
        });
    }
    if let Some(num) = extract_series_number(&compact, &["红米手表", "redmiwatch"]) {
        return Some(if is_esim {
            format!("redmi-watch-{num}-esim")
        } else if is_active {
            format!("redmi-watch-{num}-active")
        } else if is_lite {
            format!("redmi-watch-{num}-lite")
        } else {
            format!("redmi-watch-{num}")
        });
    }
    if let Some(num) = extract_series_number(&compact, &["红米手环", "redmiband"]) {
        return Some(if is_pro {
            format!("redmi-band-{num}-pro")
        } else {
            format!("redmi-band-{num}")
        });
    }
    if let Some(num) = extract_series_number(&compact, &["小米手表s", "小米watchs", "xiaomiwatchs", "miwatchs"]) {
        return Some(format!("xiaomi-watch-s{num}"));
    }
    None
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn extract_series_number(compact: &str, prefixes: &[&str]) -> Option<String> {
    for prefix in prefixes {
        if let Some(idx) = compact.find(prefix) {
            let rest = &compact[idx + prefix.len()..];
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if !digits.is_empty() && digits.len() <= 2 {
                return Some(digits);
            }
        }
    }
    None
}

/// 自动结合系统已配对蓝牙设备，给缺 MAC 的日志设备回填真实蓝牙地址。
///
/// 匹配优先级：
/// 1. 日志脱敏 MAC 掩码（`mac_hint`）逐字节精确匹配（不受改名影响）；
/// 2. 仅限小米/红米穿戴蓝牙设备：按标准机型家族键一对一匹配；
/// 3. 仅限小米/红米穿戴蓝牙设备：按清洗名称匹配；
/// 4. 仅限小米/红米穿戴蓝牙设备：若剩余缺 MAC 设备与剩余穿戴蓝牙各只剩 1 台（或仅有 1 台未命名的日志设备 + 1 台未占用穿戴蓝牙），直接绑定。
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn resolve_missing_macs_with_bonded(entries: &mut [ParsedLogEntry], all_bonded: &[BondedBtItem]) {
    if all_bonded.is_empty() || entries.iter().all(|e| !e.mac.is_empty()) {
        return;
    }

    let mut used_macs: HashSet<String> = entries
        .iter()
        .filter(|e| !e.mac.is_empty())
        .map(|e| e.mac.to_ascii_uppercase())
        .collect();

    // 第 1 级：脱敏 MAC 掩码精确匹配（可跨所有已配对设备，防止用户改过手环蓝牙名）
    for entry in entries.iter_mut() {
        if !entry.mac.is_empty() {
            continue;
        }
        let Some(pat) = entry.mac_hint else {
            continue;
        };
        let hits: Vec<&BondedBtItem> = all_bonded
            .iter()
            .filter(|bt| {
                !used_macs.contains(&bt.addr.to_ascii_uppercase()) && pat.matches(&bt.addr)
            })
            .collect();
        if hits.len() == 1 {
            assign_bt_to_entry(entry, hits[0], &mut used_macs);
        }
    }

    // 后续级别严格只看小米/红米穿戴蓝牙设备，彻底屏蔽耳机、散热背夹、音箱等无关设备
    let wearables: Vec<&BondedBtItem> = all_bonded
        .iter()
        .filter(|bt| is_xiaomi_wearable_bt(&bt.name))
        .collect();
    if wearables.is_empty() {
        return;
    }

    // 第 2 级：机型家族键一对一匹配（例如 "小米手环10" ↔ "Xiaomi Smart Band 10 C76E"）
    let mut entry_families: HashMap<String, Vec<usize>> = HashMap::new();
    for (idx, entry) in entries.iter().enumerate() {
        if !entry.mac.is_empty() {
            continue;
        }
        if let Some(fam) = wearable_family_key(&entry.name, &entry.model) {
            entry_families.entry(fam).or_default().push(idx);
        }
    }
    for (fam, indices) in entry_families {
        if indices.len() != 1 {
            continue;
        }
        let hits: Vec<&BondedBtItem> = wearables
            .iter()
            .copied()
            .filter(|bt| {
                !used_macs.contains(&bt.addr.to_ascii_uppercase())
                    && wearable_family_key(&bt.name, "").as_deref() == Some(fam.as_str())
            })
            .collect();
        if hits.len() == 1 {
            assign_bt_to_entry(&mut entries[indices[0]], hits[0], &mut used_macs);
        }
    }

    // 第 3 级：清洗后名称完全一致或唯一包含
    for entry in entries.iter_mut() {
        if !entry.mac.is_empty() || is_generic_device_name(&entry.name) {
            continue;
        }
        let target = clean_bt_display_name(&entry.name).to_ascii_lowercase();
        let hits: Vec<&BondedBtItem> = wearables
            .iter()
            .copied()
            .filter(|bt| {
                if used_macs.contains(&bt.addr.to_ascii_uppercase()) {
                    return false;
                }
                let bn = clean_bt_display_name(&bt.name).to_ascii_lowercase();
                !bn.is_empty() && (bn == target || bn.contains(&target) || target.contains(&bn))
            })
            .collect();
        if hits.len() == 1 {
            assign_bt_to_entry(entry, hits[0], &mut used_macs);
        }
    }

    // 第 4 级：独苗兜底 —— 剩下的穿戴蓝牙只有 1 台时：
    //   a) 缺 MAC 的日志条目也只有 1 台 → 直接绑定；
    //   b) 缺 MAC 的日志条目里恰有 1 台没名字（"小米穿戴设备"，常见于新版日志未写名称的当前活跃设备），
    //      且其余缺 MAC 条目明确是另一代机型（family_key 与这台穿戴蓝牙不同） → 直接绑定给该无名条目。
    let remaining_bt: Vec<&BondedBtItem> = wearables
        .iter()
        .copied()
        .filter(|bt| !used_macs.contains(&bt.addr.to_ascii_uppercase()))
        .collect();
    if remaining_bt.len() == 1 {
        let only_bt = remaining_bt[0];
        let missing_indices: Vec<usize> = entries
            .iter()
            .enumerate()
            .filter_map(|(i, e)| e.mac.is_empty().then_some(i))
            .collect();
        if missing_indices.len() == 1 {
            assign_bt_to_entry(&mut entries[missing_indices[0]], only_bt, &mut used_macs);
        } else if missing_indices.len() > 1 {
            let bt_fam = wearable_family_key(&only_bt.name, "");
            let generic_indices: Vec<usize> = missing_indices
                .iter()
                .copied()
                .filter(|&i| is_generic_device_name(&entries[i].name) && entries[i].model.is_empty())
                .collect();
            let others_conflict = missing_indices.iter().all(|&i| {
                if generic_indices.contains(&i) {
                    return true;
                }
                match (&bt_fam, wearable_family_key(&entries[i].name, &entries[i].model)) {
                    (Some(bf), Some(ef)) => bf != &ef,
                    _ => false,
                }
            });
            if generic_indices.len() == 1 && others_conflict {
                assign_bt_to_entry(&mut entries[generic_indices[0]], only_bt, &mut used_macs);
            }
        }
    }
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn assign_bt_to_entry(
    entry: &mut ParsedLogEntry,
    bt: &BondedBtItem,
    used_macs: &mut HashSet<String>,
) {
    let mac = bt.addr.to_ascii_uppercase();
    entry.mac = mac.clone();
    used_macs.insert(mac);
    if is_generic_device_name(&entry.name) {
        let pretty = clean_bt_display_name(&bt.name);
        if !pretty.is_empty() {
            entry.name = pretty;
        }
    }
}

fn finalize_devices(entries: Vec<ParsedLogEntry>) -> Vec<MiLogDevice> {
    let mut ready = Vec::new();
    let mut unresolved = Vec::new();
    for mut d in entries {
        if is_generic_device_name(&d.name) {
            d.name = if !d.model.is_empty() {
                d.model.clone()
            } else {
                "小米穿戴设备".to_string()
            };
        }
        let item = MiLogDevice {
            name: d.name,
            model: d.model,
            mac: d.mac,
            authkey: d.authkey,
        };
        if item.mac.is_empty() {
            unresolved.push(item);
        } else {
            ready.push(item);
        }
    }
    ready.extend(unresolved);
    ready.truncate(MAX_RETURNED_DEVICES);
    ready
}

/// 在混杂日志行里扫描顶层花括号 JSON 对象。
fn iter_json_objects(text: &str) -> Vec<&str> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut depth = 0usize;
    let mut start = None;
    let mut in_str = false;
    let mut escape = false;

    for (i, &b) in bytes.iter().enumerate() {
        if in_str {
            if escape {
                escape = false;
            } else if b == b'\\' {
                escape = true;
            } else if b == b'"' {
                in_str = false;
            }
            continue;
        }
        match b {
            b'"' => in_str = true,
            b'{' => {
                if depth == 0 {
                    start = Some(i);
                }
                depth += 1;
            }
            b'}' => {
                if depth > 0 {
                    depth -= 1;
                    if depth == 0 {
                        if let Some(st) = start.take() {
                            if i + 1 - st <= 256 * 1024 {
                                out.push(&text[st..=i]);
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn matches_watch_and_band_hardware_to_the_correct_bluetooth_family() {
        for (model, paired_name, expected) in [
            ("miwear.watch.n66nfc", "小米手环 9 NFC 版", "mi-band-9"),
            ("miwear.watch.o66lj", "Xiaomi Smart Band 10", "mi-band-10"),
            ("miwear.watch.p67tc", "Xiaomi Smart Band 10 Pro", "mi-band-10-pro"),
            ("miwear.watch.q66ys", "小米手环 11 原神版", "mi-band-11"),
            ("miwear.watch.n62s", "Xiaomi Watch S4 Sport", "xiaomi-watch-s4-sport"),
            ("M2456B1", "小米手环 10 NFC", "mi-band-10-nfc"),
            ("miwear.watch.q66nfc", "Xiaomi Smart Band 11 NFC", "mi-band-11-nfc"),
            ("miwear.watch.o63", "Xiaomi Watch S4 41mm", "xiaomi-watch-s4-41mm"),
            ("miwear.watch.o62m", "小米手表 S4 eSIM 15周年纪念版", "xiaomi-watch-s4-xring"),
            ("miwear.watch.q63", "小米 Watch S5 41 mm", "xiaomi-watch-s5-41mm"),
            ("miwear.watch.o61", "Xiaomi Watch 5", "xiaomi-watch-5"),
            ("mijia.watch.o62", "Xiaomi Watch S4", "xiaomi-watch-s4"),
            ("miwear.watch.p62lte", "小米 Watch S5", "xiaomi-watch-s5"),
            ("miwear.watch.o65cn", "REDMI Watch 5", "redmi-watch-5"),
            ("miwear.watch.o65mcn", "REDMI Watch 5 eSIM", "redmi-watch-5-esim"),
        ] {
            assert_eq!(wearable_family_key("", model).as_deref(), Some(expected), "{model}");
            assert_eq!(wearable_family_key(paired_name, "").as_deref(), Some(expected), "{paired_name}");
        }
        assert_eq!(wearable_family_key("小米手环 10", "mijia.watch.o62").as_deref(), Some("xiaomi-watch-s4"));
        assert_eq!(wearable_family_key("q66ys", "").as_deref(), Some("mi-band-11"));
        assert_eq!(wearable_family_key("Xiaomi Watch S5", "miwear.watch.q63").as_deref(), Some("xiaomi-watch-s5-41mm"));
    }

    #[test]
    fn parses_json_encrypt_key_and_mac() {
        let log = r#"2026-12-10 INFO sync: {"deviceName":"Xiaomi Smart Band 10 Pro","model":"miwear.watch.p67","detail":{"mac":"aa:bb:cc:dd:ee:ff","encryptKey":"0123456789abcdef0123456789ABCDEF"}}"#;
        let list = parse_log_text(log);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Xiaomi Smart Band 10 Pro");
        assert_eq!(list[0].model, "miwear.watch.p67");
        assert_eq!(list[0].mac, "AA:BB:CC:DD:EE:FF");
        assert_eq!(list[0].authkey, "0123456789abcdef0123456789abcdef");
    }

    #[test]
    fn parses_escaped_detail_json_string() {
        let log = r#"{"name":"小米手环 10","model":"miwear.watch.o62","detail":"{\"mac\":\"11:22:33:44:C7:6E\",\"encryptKey\":\"0123456789abcdef0123456789abcdef\"}"}"#;
        let list = parse_log_text(log);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "小米手环 10");
        assert_eq!(list[0].mac, "11:22:33:44:C7:6E");
        assert_eq!(list[0].authkey, "0123456789abcdef0123456789abcdef");
    }

    #[test]
    fn parses_kv_authkey_line_and_multiple_devices_on_one_line() {
        let log = "requestBindDeviceList bindDevices is [Device(did='d1', model='miwear.watch.n62', name='小米手环9', detail=Detail(mac=11:22:33:44:55:66, authKey=abcdef0123456789abcdef0123456789)), Device(did='d2', model='miwear.watch.o62', name='小米手环10', detail=Detail(mac=aa:bb:cc:dd:ee:ff, authKey=0123456789abcdef0123456789abcdef))]";
        let list = parse_log_text(log);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "小米手环9");
        assert_eq!(list[0].mac, "11:22:33:44:55:66");
        assert_eq!(list[1].name, "小米手环10");
        assert_eq!(list[1].mac, "AA:BB:CC:DD:EE:FF");
    }

    #[test]
    fn matches_masked_mac_and_filters_non_wearable_bt() {
        let log = r#"
            {"name":"小米手环7 NFC版","encryptKey":"11111111111111111111111111111111"}
            {"name":"小米手环11 陶瓷版","mac":"AA:**:**:**:11:22","encryptKey":"22222222222222222222222222222222"}
            {"encryptKey":"33333333333333333333333333333333"}
        "#;
        let mut entries = parse_log_text_internal(log);
        let bonded = vec![
            BondedBtItem {
                name: "vivo TWS Air3".into(),
                addr: "12:34:56:78:31:33".into(),
            },
            BondedBtItem {
                name: "Black Shark MagCooler 4".into(),
                addr: "12:34:56:78:78:DB".into(),
            },
            BondedBtItem {
                name: "EDIFIER Fit900NB".into(),
                addr: "12:34:56:78:F3:48".into(),
            },
            BondedBtItem {
                name: "网易智造 N9".into(),
                addr: "12:34:56:78:5D:5D".into(),
            },
            BondedBtItem {
                name: "Xiaomi Smart Band 10 C76E".into(),
                addr: "E4:AA:BB:CC:C7:6E".into(),
            },
            BondedBtItem {
                name: "Xiaomi Smart Band 11 1122".into(),
                addr: "AA:10:20:30:11:22".into(),
            },
        ];
        resolve_missing_macs_with_bonded(&mut entries, &bonded);
        let out = finalize_devices(entries);
        // 有 MAC 的排在前面：手环 11（掩码匹配）和手环 10（独苗自动匹配并自动补名）
        assert_eq!(out[0].name, "小米手环11 陶瓷版");
        assert_eq!(out[0].mac, "AA:10:20:30:11:22");
        assert_eq!(out[1].name, "Xiaomi Smart Band 10");
        assert_eq!(out[1].mac, "E4:AA:BB:CC:C7:6E");
        assert_eq!(out[2].name, "小米手环7 NFC版");
        assert_eq!(out[2].mac, "");
    }

    #[test]
    fn wearable_bt_filter_excludes_earbuds_and_coolers() {
        assert!(!is_xiaomi_wearable_bt("vivo TWS Air3"));
        assert!(!is_xiaomi_wearable_bt("Black Shark MagCooler 4 Pro"));
        assert!(!is_xiaomi_wearable_bt("EDIFIER Fit900NB"));
        assert!(!is_xiaomi_wearable_bt("网易智造 N9"));
        assert!(!is_xiaomi_wearable_bt("Xiaomi Buds 5"));
        assert!(is_xiaomi_wearable_bt("Xiaomi Smart Band 10 C76E"));
        assert!(is_xiaomi_wearable_bt("Redmi Watch 5"));
        assert!(is_xiaomi_wearable_bt("小米手环 9 Pro"));
    }

    #[test]
    fn parses_zip_archive_and_merges_duplicates() {
        let mut cursor = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut cursor);
            let opts = zip::write::FileOptions::default();
            zip.start_file("logs/XiaomiFit.main.log", opts).unwrap();
            zip.write_all(
                br#"{"name":"Band 11","encryptKey":"fedcba9876543210fedcba9876543210"}
                {"mac":"12:34:56:78:9a:bc","encryptKey":"fedcba9876543210fedcba9876543210"}"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }
        let list = parse_zip_bytes(&cursor.into_inner()).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Band 11");
        assert_eq!(list[0].mac, "12:34:56:78:9A:BC");
        assert_eq!(list[0].authkey, "fedcba9876543210fedcba9876543210");
    }

    #[test]
    fn rejects_invalid_or_empty_log() {
        let list = parse_log_text("no keys here authKey=short123");
        assert!(list.is_empty());
    }

    #[test]
    fn handles_chinese_chars_without_utf8_panic() {
        let log = "2026-12-11 设备名称=小米手环10 Pro 蓝牙地址=aa:bb:cc:dd:ee:ff encryptKey=0123456789abcdef0123456789abcdef";
        let list = parse_log_text(log);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].mac, "AA:BB:CC:DD:EE:FF");
        assert_eq!(list[0].authkey, "0123456789abcdef0123456789abcdef");

        // 含中文且完全没有 MAC 时也不能 panic
        let no_mac = "2026-12-11 我的小米手环 authKey=0123456789abcdef0123456789abcdef 结束";
        let list2 = parse_log_text(no_mac);
        assert_eq!(list2.len(), 1);
        assert_eq!(list2[0].mac, "");
    }

    #[test]
    fn ignores_generic_token_field_in_json() {
        let log = r#"{"name":"Session","token":"0123456789abcdef0123456789abcdef"}"#;
        assert!(parse_log_text(log).is_empty());
    }

    #[test]
    fn encrypted_log_devices_roundtrip() {
        let dir = std::env::temp_dir().join(format!("wf-milog-save-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let dev = SavedLogDevice {
            name: "小米手环 10 Pro".into(),
            model: "miwear.watch.p67".into(),
            mac: "aa:bb:cc:dd:ee:ff".into(),
            authkey: "0123456789abcdef0123456789ABCDEF".into(),
            beaconkey: String::new(),
            fw_ver: String::new(),
            identifier: "log:AA:BB:CC:DD:EE:FF".into(),
            status: 1,
        };
        let saved = save_log_devices_to_dir(&dir, vec![dev]).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].mac, "AA:BB:CC:DD:EE:FF");
        assert_eq!(saved[0].authkey, "0123456789abcdef0123456789abcdef");
        // 确认磁盘文件是密文，不含明文 authkey
        let raw = fs::read(dir.join("mi_log_devices.enc")).unwrap();
        assert!(!raw.windows(16).any(|w| w == b"0123456789abcdef"));
        let loaded = load_log_devices_from_dir(&dir);
        assert_eq!(loaded, saved);
        let _ = fs::remove_dir_all(&dir);
    }
}
