//! 失败打点：把「哪一步失败了、什么码、什么机型」送到自己的服务器。
//!
//! 为什么要有它：管理页原来只看得到**成功**（激活数、下载数、订单），买家装不上时
//! 卖家这边什么都收不到——那是整条付费链路上唯一完全瞎的一环。
//!
//! 边界（与既定原则一致）：
//!   · 界面上仍然只给一句操作指引，技术细节进 console；这里只是把同一份细节**也**送给开发者；
//!   · 上报绝不能变成新的失败点：节流、短超时、失败静默丢弃、不重试、不冒泡；
//!   · 不采集与排障无关的东西（没有账号密码、没有表盘内容、没有照片）。

use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};

/// 「反馈」页要复制给开发者的最近几条
const RECENT_MAX: usize = 30;
/// 同一 (step, code) 的最小上报间隔（秒）：重试循环不会灌爆服务器
const THROTTLE_SECS: i64 = 30;

static DIR: OnceLock<PathBuf> = OnceLock::new();
static RECENT: OnceLock<Mutex<Vec<Value>>> = OnceLock::new();
static LAST_SENT: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
/// 本机安装标识：App 第一次启动时随机生成后落盘，之后每次上报都带。
/// 用途只有一个 —— 后台把「同一台手机的一次安装」和别的手机分开，不至于把两个人看成一个人。
static DEVICE_FP: OnceLock<String> = OnceLock::new();
/// 手机厂商/型号与系统（启动时由 connkeep 插件从 Build 里取；取不到就留空）。
static PHONE: OnceLock<(String, String)> = OnceLock::new();

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 启动时登记数据目录（命令行诊断信息也在付费模块的 ctx 里取 base/token）。
///
/// 顺带准备「本机安装标识」：已有就复用，没有就随机生成后落盘。
/// 只用于后台区分不同手机，不含任何账号信息；重装 App 会变成新标识（这是预期）。
pub fn init(dir: PathBuf) {
    let path = dir.join("diag_device_fp");
    let fp = std::fs::read_to_string(&path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            let generated = format!("{:016x}", rand::random::<u64>());
            let _ = std::fs::write(&path, &generated);
            generated
        });
    let _ = DEVICE_FP.set(fp);
    let _ = DIR.set(dir);
}

/// 启动时登记手机型号/系统（安卓由 connkeep 插件读 Build.*；桌面不调）。
pub fn set_phone_info(model: &str, os: &str) {
    let _ = PHONE.set((model.to_string(), os.to_string()));
}

/// 界面能正常显示所需的最低 WebView 主版本 —— 与前端 `App.tsx` 的 `WEBVIEW_MIN_MAJOR` 对齐。
const WEBVIEW_MIN_MAJOR: u32 = 83;

/// 读安卓侧启动时写的 WebView 探测结果（`MainActivity.writeWebViewProbe`），
/// 版本够不着界面门槛就上报一次。
///
/// 为什么走文件、为什么这事必须在这里做：这一档 WebView 可能连前端 JS 都解析不了，
/// 界面根本没机会跑起来 —— 命令桥与打点接口对它全是空的，只有原生侧能说话。
/// 上报的价值是「到底几台手机踩了这个坑」：一个人就帮他自己修，一批人才值得做兼容构建。
pub fn report_webview_probe(dir: &std::path::Path) {
    let Ok(text) = std::fs::read_to_string(dir.join("webview_probe")) else {
        return;
    };
    let field = |key: &str| {
        text.lines()
            .find_map(|line| line.strip_prefix(key))
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    };
    let ua = field("ua=").unwrap_or_default();
    // Kotlin 侧已经把主版本算好了；万一没有就自己从 UA 里抠一次（两边同一个正则）。
    let major = field("major=")
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| *value > 0)
        .or_else(|| {
            let rest = ua.split_once("Chrome/")?.1;
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse().ok()
        });
    let Some(major) = major else { return };
    // 版本够用的用户不报：省上报量，也只关心够不着门槛的这一群。
    if major >= WEBVIEW_MIN_MAJOR {
        return;
    }
    let provider = field("provider=").unwrap_or_default();
    // 机型是 Kotlin 侧一起写进来的（Rust 这边登记手机型号要等 connkeep 的异步探测，
    // 这条上报赶在它前面），既进正文也当 device_model，后台不用再靠 IP 猜是谁。
    let model = field("model=").unwrap_or_default();
    // 同一台手机、同一套版本组合只报一次 —— 进程重启后节流表是空的，
    // 不靠这个标记的话每启动一次就重发一次。
    let marker = dir.join("webview_probe_reported");
    let signature = format!("{major}|{provider}|{model}");
    if std::fs::read_to_string(&marker)
        .map(|old| old.trim() == signature)
        .unwrap_or(false)
    {
        return;
    }
    let _ = std::fs::write(&marker, &signature);
    let detail = if provider.is_empty() {
        format!("系统 WebView 只有 Chrome {major}，盘坊的界面无法显示。UA：{ua}")
    } else {
        format!(
            "系统 WebView 只有 Chrome {major}，盘坊的界面无法显示。组件：{provider}；UA：{ua}"
        )
    };
    info(
        "webview",
        &format!("too_old_{major}"),
        &detail,
        if model.is_empty() { None } else { Some(model.as_str()) },
    );
}

fn recent_buf() -> &'static Mutex<Vec<Value>> {
    RECENT.get_or_init(|| Mutex::new(Vec::new()))
}

/// 最近几条打点（新的在前）——「反馈」页原样复制给开发者。
pub fn recent() -> Vec<Value> {
    recent_buf().lock().map(|v| v.clone()).unwrap_or_default()
}

/// 上报一次失败（界面上那句「操作指引」之外的细节走这里）。
pub fn report(step: &str, code: &str, message: &str, device_model: Option<&str>) {
    report_kind("fail", step, code, message, device_model)
}

/// 上报一条信息（不是失败，但值得知道，如「留档已升级为密文」）。
pub fn info(step: &str, code: &str, message: &str, device_model: Option<&str>) {
    report_kind("info", step, code, message, device_model)
}

/// 上报前把可能混进来的密钥长串与敏感参数洗掉（`authkey`/`serviceToken`/`ssecurity`/`passToken`/邮箱/长凭据 → [已隐藏]）。
fn scrub_secretish(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut run = String::new();
    let flush_run = |buf: &mut String, dest: &mut String| {
        if buf.len() >= 20
            && (buf.len() >= 32
                || buf.bytes().all(|b| b.is_ascii_hexdigit())
                || (buf.contains('+') || buf.contains('/') || buf.contains('=')))
        {
            dest.push_str("[已隐藏]");
        } else {
            dest.push_str(buf);
        }
        buf.clear();
    };
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '+' | '/' | '=') {
            run.push(ch);
            continue;
        }
        flush_run(&mut run, &mut out);
        out.push(ch);
    }
    flush_run(&mut run, &mut out);

    // 脱敏常见敏感键值查询参数（passToken= / ticket= / serviceToken= / ssecurity= / authkey= / token= / code=）
    for key in [
        "serviceToken=",
        "passToken=",
        "ssecurity=",
        "authkey=",
        "beaconkey=",
        "ticket=",
        "token=",
        "code=",
    ] {
        let mut res = String::with_capacity(out.len());
        let mut rest = out.as_str();
        while let Some(pos) = rest.find(key) {
            res.push_str(&rest[..pos + key.len()]);
            res.push_str("[已隐藏]");
            let after = &rest[pos + key.len()..];
            let end = after
                .find(|c: char| matches!(c, '&' | ' ' | '\n' | '\r' | '"' | '\'' | ',' | ';'))
                .unwrap_or(after.len());
            rest = &after[end..];
        }
        res.push_str(rest);
        out = res;
    }
    out
}

pub fn report_kind(kind: &str, step: &str, code: &str, message: &str, device_model: Option<&str>) {
    let ts = unix_now();
    let scrubbed = scrub_secretish(message);
    let message: &str = &scrubbed;
    // 1) console 永远有（logcat / app.log 是排障第一现场）
    log::warn!("[diag] {step} {code}: {message}");
    // 2) 内存里留一份（反馈页复制用；不落盘，重启即清空）
    let entry = json!({
        "ts": ts,
        "kind": kind,
        "step": step,
        "code": code,
        "message": message,
        "device_model": device_model,
    });
    if let Ok(mut buf) = recent_buf().lock() {
        buf.insert(0, entry);
        buf.truncate(RECENT_MAX);
    }
    // 3) 节流后发给服务器
    if !throttled(ts, step, code) {
        return;
    }
    let Some((base, token)) = transport() else { return };
    // 「是谁」：设备指纹 + 手机型号/系统。第一次连不上时 device_model 还是空的，
    // 以前后台只能靠 IP 猜人（CGNAT 下两个买家会同 IP）——现在至少分得开不同手机。
    let device_fp = DEVICE_FP.get().map(|s| s.as_str());
    let (phone_model, phone_os) = PHONE
        .get()
        .map(|(m, o)| (Some(m.as_str()), Some(o.as_str())))
        .unwrap_or((None, None));
    let body = json!({ "events": [ {
        "kind": kind,
        "step": step,
        "code": code,
        "message": message,
        "device_model": device_model,
        "device_fp": device_fp,
        "phone_model": phone_model,
        "phone_os": phone_os,
        "app_version": env!("CARGO_PKG_VERSION"),
    } ] })
    .to_string();

    // 后台发，绝不阻塞调用方（连手环的操作都在这条路径上，慢一点都不行）
    tauri::async_runtime::spawn(async move {
        let client = match reqwest::Client::builder()
            .user_agent(concat!("Panfang/", env!("CARGO_PKG_VERSION"), " (watchface-installer)"))
            .timeout(std::time::Duration::from_secs(6))
            .build()
        {
            Ok(c) => c,
            Err(_) => return,
        };
        let mut req = client
            .post(format!("{}/v1/events", base.trim_end_matches('/')))
            .header("content-type", "application/json")
            .body(body);
        if let Some(t) = token {
            req = req.bearer_auth(t);
        }
        let _ = req.send().await; // 失败就算了：上报本身不该有任何存在感
    });
}

/// 同一 (step, code) 在节流窗口内只上报一次；顺带清掉过期条目，避免 map 无限增长。
fn throttled(ts: i64, step: &str, code: &str) -> bool {
    let key = format!("{step}|{code}");
    let m = LAST_SENT.get_or_init(|| Mutex::new(HashMap::new()));
    let Ok(mut g) = m.lock() else { return true };
    if let Some(last) = g.get(&key) {
        if ts - *last < THROTTLE_SECS {
            return false;
        }
    }
    if g.len() > 200 {
        g.retain(|_, v| ts - *v < THROTTLE_SECS);
    }
    g.insert(key, ts);
    true
}

/// 从付费模块的上下文里取「服务器地址 + 登录态」（没登录也要能上报）。
///
/// 注意：`paid::ctx` 收的是**付费目录**（`paid_dir`），它与付费模块共用同一个进程级上下文；
/// 少传一层 `paid/` 会让谁先调用谁定音、留档与登录态全解不开（2026-10-08 真机踩过）。
fn transport() -> Option<(String, Option<String>)> {
    let dir = DIR.get()?;
    let m = crate::paid::ctx(&crate::paid::paid_dir(dir));
    let g = m.lock(); // 付费模块用的是 parking_lot（无 poisoning），直接拿 guard
    let c = g.as_ref()?;
    let token = c.token().map(|s| s.to_string());
    Some((c.base.clone(), token))
}

// ---------- 诊断导出（本地 zip，手动分享） ----------

/// 进程级“现场上下文”：连接/安装阶段由各模块写入，导出时进 report.json。
static CONTEXT: OnceLock<Mutex<serde_json::Map<String, Value>>> = OnceLock::new();

fn context_buf() -> &'static Mutex<serde_json::Map<String, Value>> {
    CONTEXT.get_or_init(|| Mutex::new(serde_json::Map::new()))
}

/// 覆盖式写入一个上下文键（watch / connection / install）。
pub fn set_context(key: &str, value: Value) {
    if let Ok(mut m) = context_buf().lock() {
        m.insert(key.to_string(), value);
    }
}

/// 合并式写入一个上下文键：保留已有字段，只覆盖同名字段。
///
/// 安装现场由几层依次补：集市/本地入口写「这是哪个表盘」，安装核心写「包多大、手环剩多少空间」，
/// 失败后再补「失败后的空间与表盘是否落地」。用覆盖式写会让后写的把前面的身份信息冲掉。
pub fn update_context(key: &str, patch: Value) {
    let Ok(mut m) = context_buf().lock() else { return };
    let entry = m.entry(key.to_string()).or_insert_with(|| Value::Object(Default::default()));
    match (entry.as_object_mut(), patch.as_object()) {
        (Some(obj), Some(p)) => {
            for (k, v) in p {
                obj.insert(k.clone(), v.clone());
            }
        }
        _ => *entry = patch,
    }
}

pub fn clear_context(key: &str) {
    if let Ok(mut m) = context_buf().lock() {
        m.remove(key);
    }
}

#[derive(Serialize)]
pub struct ExportResult {
    pub path: String,
    pub file_name: String,
    pub bytes: u64,
}

const EXPORT_LOG_LINES: usize = 2000;

/// 导出诊断包：现场上下文 + 最近事件 + 日志尾部。只写本地，不上传。
#[tauri::command]
pub fn diag_export(app: tauri::AppHandle, extra: Option<Value>) -> Result<ExportResult, String> {
    let dir = DIR.get().ok_or_else(|| "诊断目录未初始化".to_string())?;
    let ctx = context_buf().lock().map(|m| m.clone()).unwrap_or_default();

    let report = json!({
        "meta": {
            "app_version": env!("CARGO_PKG_VERSION"),
            "version_code": version_code(&app),
            "package": "com.wristry.app",
            "platform": std::env::consts::OS,
            "exported_at": unix_now(),
            "device_fp": DEVICE_FP.get().map(|s| s.as_str()),
        },
        "phone": PHONE
            .get()
            .map(|(m, o)| json!({ "model": m, "os": o }))
            .unwrap_or(Value::Null),
        "watch": ctx.get("watch").cloned().unwrap_or(Value::Null),
        "connection": ctx.get("connection").cloned().unwrap_or(Value::Null),
        "install": ctx.get("install").cloned().unwrap_or(Value::Null),
        // vivo 空间快照：剩余空间 / 本包大小 / 需要多少 / 表盘数量。
        // 买家报「装不上」时，先看这一组数就知道是不是空间问题。
        "vivo": ctx.get("vivo").cloned().unwrap_or(Value::Null),
        "ui": extra.unwrap_or(Value::Null),
        "session": { "recent_events": recent().len() },
    });

    let report_text =
        redact_text(&serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?);
    let events_text =
        redact_text(&serde_json::to_string_pretty(&recent()).map_err(|e| e.to_string())?);
    let log_text = redact_text(&collect_log_tail(&app));

    let out_dir = dir.join("diag");
    std::fs::create_dir_all(&out_dir).map_err(|e| format!("创建导出目录失败：{e}"))?;
    let file_name = format!("panfang-diag-{}.zip", unix_now());
    let zip_path = out_dir.join(&file_name);
    {
        let file = std::fs::File::create(&zip_path).map_err(|e| format!("创建诊断包失败：{e}"))?;
        let mut zw = zip::ZipWriter::new(file);
        let opts = zip::write::FileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, text) in [
            ("report.json", report_text.as_str()),
            ("events.json", events_text.as_str()),
            ("app.log", log_text.as_str()),
        ] {
            zw.start_file(name, opts)
                .map_err(|e| format!("写入诊断包失败：{e}"))?;
            zw.write_all(text.as_bytes())
                .map_err(|e| format!("写入诊断包失败：{e}"))?;
        }
        zw.finish().map_err(|e| format!("完成诊断包失败：{e}"))?;
    }
    let bytes = std::fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0);
    info("diag", "export", &format!("bytes={bytes}"), None);
    Ok(ExportResult {
        path: zip_path.to_string_lossy().to_string(),
        file_name,
        bytes,
    })
}

/// 分享诊断包：安卓走系统分享面板；桌面弹另存为。返回 false 表示用户取消。
#[tauri::command]
pub fn diag_share(app: tauri::AppHandle, path: String) -> Result<bool, String> {
    let dir = DIR.get().ok_or_else(|| "诊断目录未初始化".to_string())?;
    let allowed = dir
        .join("diag")
        .canonicalize()
        .map_err(|e| format!("诊断目录不可用：{e}"))?;
    let src = PathBuf::from(&path)
        .canonicalize()
        .map_err(|e| format!("诊断包不存在：{e}"))?;
    if !src.starts_with(&allowed) {
        return Err("诊断包路径不合法".to_string());
    }

    #[cfg(target_os = "android")]
    {
        use apkinstaller::ApkInstallerExt;
        app.apk_installer()
            .share_file(&src.to_string_lossy(), "application/zip")?;
        Ok(true)
    }
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let name = src
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("panfang-diag.zip");
        let Some(picked) = app.dialog().file().set_file_name(name).blocking_save_file() else {
            return Ok(false);
        };
        let dest = picked.into_path().map_err(|e| e.to_string())?;
        std::fs::copy(&src, &dest).map_err(|e| format!("保存失败：{e}"))?;
        Ok(true)
    }
}

fn version_code(app: &tauri::AppHandle) -> i64 {
    #[cfg(target_os = "android")]
    {
        use apkinstaller::ApkInstallerExt;
        app.apk_installer()
            .status()
            .map(|s| s.version_code)
            .unwrap_or(0)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        0
    }
}

fn collect_log_tail(app: &tauri::AppHandle) -> String {
    #[cfg(target_os = "android")]
    {
        use apkinstaller::ApkInstallerExt;
        if let Ok(text) = app.apk_installer().read_logcat(EXPORT_LOG_LINES) {
            if !text.trim().is_empty() {
                return text;
            }
        }
        String::new()
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        DIR.get()
            .map(|d| read_tail(&d.join("app.log"), EXPORT_LOG_LINES))
            .unwrap_or_default()
    }
}

#[cfg(not(target_os = "android"))]
fn read_tail(path: &std::path::Path, max_lines: usize) -> String {
    let Ok(text) = std::fs::read_to_string(path) else {
        return String::new();
    };
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(max_lines);
    lines[start..].join("\n")
}

/// 导出前统一脱敏：长密钥、MAC、手机号、本应用数据目录。
pub fn redact_text(input: &str) -> String {
    let mut s = scrub_secretish(input);
    s = redact_macs(&s);
    s = redact_phones(&s);
    if let Some(dir) = DIR.get() {
        let p = dir.to_string_lossy();
        if !p.is_empty() {
            s = s.replace(p.as_ref(), "<app_data>");
        }
    }
    s
}

fn redact_macs(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_hexdigit() {
            if let Some(len) = mac_len_at(&bytes[i..]) {
                let mac = &s[i..i + len];
                out.push_str(&mac[0..2]);
                out.push(':');
                out.push_str(&mac[3..5]);
                out.push_str(":**:**:**:");
                out.push_str(&mac[15..17]);
                i += len;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn mac_len_at(bytes: &[u8]) -> Option<usize> {
    if bytes.len() < 17 {
        return None;
    }
    for g in 0..6 {
        let i = g * 3;
        if !bytes[i].is_ascii_hexdigit() || !bytes[i + 1].is_ascii_hexdigit() {
            return None;
        }
        if g < 5 {
            let sep = bytes[i + 2];
            if sep != b':' && sep != b'-' && sep != b'.' {
                return None;
            }
        }
    }
    if bytes.len() > 17 && bytes[17].is_ascii_hexdigit() {
        return None;
    }
    Some(17)
}

fn redact_phones(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() && (i == 0 || !bytes[i - 1].is_ascii_digit()) {
            let mut j = i;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            let len = j - i;
            let tail_ok = j == bytes.len() || !bytes[j].is_ascii_digit();
            if len == 11 && tail_ok && bytes[i] == b'1' && matches!(bytes[i + 1], b'3'..=b'9') {
                out.push_str(&s[i..i + 3]);
                out.push_str("****");
                out.push_str(&s[i + 7..i + 11]);
                i = j;
                continue;
            }
            out.push_str(&s[i..j]);
            i = j;
            continue;
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}
