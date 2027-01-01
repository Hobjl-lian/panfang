//! 失败打点：把「哪一步失败了、什么码、什么机型」送到自己的服务器。
//!
//! 为什么要有它：管理页原来只看得到**成功**（激活数、下载数、订单），买家装不上时
//! 卖家这边什么都收不到——那是整条付费链路上唯一完全瞎的一环。
//!
//! 边界（与既定原则一致）：
//!   · 界面上仍然只给一句操作指引，技术细节进 console；这里只是把同一份细节**也**送给开发者；
//!   · 上报绝不能变成新的失败点：节流、短超时、失败只进脱敏补发队列、不冒泡；
//!   · 不采集与排障无关的东西（没有账号密码、没有表盘内容、没有照片）。

use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};

pub(crate) mod trace;
mod outcomes;
mod delivery;
mod ring;

pub(crate) fn init_logger(dir: Option<PathBuf>) {
    ring::init(dir);
}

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
    (unix_now_ms() / 1000) as i64
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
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
    tauri::async_runtime::spawn(async {
        tokio::time::sleep(Duration::from_secs(15)).await;
        loop {
            tokio::join!(outcomes::flush(), delivery::flush());
            tokio::time::sleep(Duration::from_secs(120)).await;
        }
    });
}

/// 启动时登记手机型号/系统（安卓由 connkeep 插件读 Build.*；桌面不调）。
pub fn set_phone_info(model: &str, os: &str) {
    let _ = PHONE.set((redact_text(model), redact_text(os)));
}

/// 界面能正常显示所需的最低 WebView 主版本 —— 与前端 `App.tsx` 的 `WEBVIEW_MIN_MAJOR` 对齐。
const WEBVIEW_MIN_MAJOR: u32 = 83;

/// 读安卓侧启动时写的 WebView 探测结果（`MainActivity.writeWebViewProbe`），
/// 仅在主版本低于最低要求时上报兼容性信息。
///
/// 旧版 WebView 可能无法解析前端脚本，导致界面和命令桥无法初始化。
/// 原生侧通过文件读取探测结果，不依赖前端启动。
/// 上报结果用于评估受影响的系统版本和机型范围。
pub fn report_webview_probe(dir: &std::path::Path) {
    let Ok(text) = std::fs::read_to_string(dir.join("webview_probe")) else {
        return;
    };
    let Some(major) = webview_major(&text) else { return };
    // 跳过已满足最低版本要求的 WebView。
    if major >= WEBVIEW_MIN_MAJOR {
        return;
    }
    let ua = probe_field(&text, "ua=").unwrap_or_default();
    let provider = probe_field(&text, "provider=").unwrap_or_default();
    // 此时 connkeep 的异步机型探测可能尚未完成。
    // 使用安卓侧随探测结果写入的机型填充消息和 device_model。
    let model = probe_field(&text, "model=").unwrap_or_default();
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
        if model.is_empty() { None } else { Some(model) },
    );
}

fn probe_field<'a>(probe: &'a str, key: &str) -> Option<&'a str> {
    probe
        .lines()
        .find_map(|line| line.strip_prefix(key))
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn webview_major(probe: &str) -> Option<u32> {
    // Kotlin 会写入算好的主版本，老探测文件也可以从 UA 取。
    probe_field(probe, "major=")
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| *value > 0)
        .or_else(|| {
            let (_, version) = probe_field(probe, "ua=")?.split_once("Chrome/")?;
            let end = version
                .find(|ch: char| !ch.is_ascii_digit())
                .unwrap_or(version.len());
            version[..end].parse::<u32>().ok().filter(|value| *value > 0)
        })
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

pub(crate) fn report_authkey_preflight(
    code: &str,
    phase: &str,
    shape: crate::authkey::AuthkeyShape,
    model: Option<&str>,
) {
    // 使用现有事件结构。消息只含阶段和形态统计，机型走既有字段。
    log::warn!("[connect] phase={phase} model={:?} {shape}", model.map(redact_text));
    report("connect", code, &format!("phase:{phase} {shape}"), model);
}

pub(crate) fn report_authkey_hmac_mismatch(phase: &str, model: Option<&str>) {
    report(
        "connect",
        "authkey_hmac_mismatch",
        &format!("phase:{phase} class:hmac_mismatch"),
        model,
    );
}

/// 上报一条信息（不是失败，但值得知道，如「留档已升级为密文」）。
pub fn info(step: &str, code: &str, message: &str, device_model: Option<&str>) {
    report_kind("info", step, code, message, device_model)
}

// 在截断和长串处理前识别凭据，避免 Authorization=Bearer 先被长串规则吞掉、留下短令牌。
fn scrub_credentials(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    let is_word = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_');
    while let Some(start) = rest.find(is_word) {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let end = rest.find(|c| !is_word(c)).unwrap_or(rest.len());
        let key = &rest[..end];
        rest = &rest[end..];
        if !(3..=32).contains(&key.len()) {
            out.push_str(key);
            continue;
        }
        let lower = key.to_ascii_lowercase();
        if !matches!(lower.as_str(),
            "bearer" | "basic" | "token" | "access_token" | "refresh_token" | "authorization"
            | "cookie" | "set-cookie" | "secret" | "api_key" | "apikey" | "api-key" | "session"
            | "session_id" | "sessionid" | "sid" | "password" | "ssecurity" | "ticket"
            | "authkey" | "auth_key" | "auth-key" | "beaconkey" | "beacon_key" | "beacon-key"
            | "servicetoken" | "service_token" | "service-token" | "passtoken" | "pass_token" | "pass-token"
        ) {
            out.push_str(key);
            continue;
        }
        let after_key = rest.trim_start_matches('\\').strip_prefix(['"', '\'']).unwrap_or(rest);
        let trimmed = after_key.trim_start();
        let value = if let Some(tail) = trimmed.strip_prefix([':', '：', '=', '＝']) {
            tail.trim_start()
        } else if trimmed.len() < after_key.len() {
            trimmed
        } else {
            out.push_str(key);
            continue;
        };
        let header = matches!(lower.as_str(), "cookie" | "set-cookie" | "authorization");
        let unescaped = value.trim_start_matches('\\');
        let tail = if let Some(quote @ ('"' | '\'')) = unescaped.chars().next() {
            // 嵌套 JSON 的左右引号有相同层数的反斜杠。值内转义的引号不能提前结束遮盖。
            let depth = value.len() - unescaped.len();
            let body = &unescaped[1..];
            body.match_indices(quote)
                .find(|(i, _)| body[..*i].bytes().rev().take_while(|&b| b == b'\\').count() == depth)
                .map_or("", |(i, _)| &body[i + 1..])
        } else if header {
            // 请求头可包含多个空格或分号分隔的值。
            &value[value.find(['\n', '\r']).unwrap_or(value.len())..]
        } else {
            let boundary = |c: char| {
                c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | '&' | '，' | '；' | '、' | '。' | '}')
            };
            let end = value.find(boundary).unwrap_or(value.len());
            let (first, tail) = value.split_at(end);
            if tail.starts_with(char::is_whitespace)
                && (first.eq_ignore_ascii_case("bearer") || first.eq_ignore_ascii_case("basic"))
            {
                let token = tail.trim_start();
                &token[token.find(boundary).unwrap_or(token.len())..]
            } else {
                tail
            }
        };
        // ticket 也可能指排查工单，仅放行格式完整的排查码，链接里的票据仍隐藏。
        let raw = &value[..value.len() - tail.len()];
        if lower == "ticket" && !out.ends_with(['?', '&']) {
            let code = if unescaped.starts_with(['"', '\'']) {
                let delimiter = &value[..value.len() - unescaped.len() + 1];
                raw[delimiter.len()..].strip_suffix(delimiter).unwrap_or("")
            } else {
                raw
            };
            if is_ticket_code(code) {
                out.push_str(key);
                out.push_str(&rest[..rest.len() - tail.len()]);
                rest = tail;
                continue;
            }
        }
        // 补发时已有的遮盖标记不能再次被当成长凭据。
        let long_assignment = raw != "[已隐藏]" && rest.starts_with('=') && key.len() + rest.len() - tail.len() >= 20;
        if !header && !long_assignment {
            out.push_str(key);
            out.push('=');
        }
        out.push_str("[已隐藏]");
        rest = tail;
    }
    out.push_str(rest);
    out
}

/// 上报前把可能混进来的密钥长串与敏感参数洗掉（`authkey`/`serviceToken`/`ssecurity`/`passToken`/邮箱/长凭据 → [已隐藏]）。
fn scrub_secretish(s: &str) -> String {
    let s = scrub_credentials(s);
    let mut out = String::with_capacity(s.len());
    let mut run = String::new();
    let flush_run = |buf: &mut String, dest: &mut String| {
        // 只放行完整的固定故障码，带前后缀或凭据赋值的长串仍然隐藏。
        if !matches!(buf.as_str(),
            "authkey_refresh_reconnect_stopped"
            | "market_download_authorize_timeout"
            | "market_download_authorize_connect"
            | "market_download_authorize_unknown"
            | "install_quickapp_transfer_failed")
            && buf.len() >= 20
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

    // 脱敏常见敏感键值查询参数（passToken= / ticket= / serviceToken= / ssecurity= / authkey= / token= / code=），
    // 但保留协议和设备返回的短数字错误码（如 code=2、code=5、code=255）。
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
            let after = &rest[pos + key.len()..];
            if let Some(tail) = after.strip_prefix("[已隐藏]") {
                res.push_str("[已隐藏]");
                rest = tail;
                continue;
            }
            let end = after
                .find(|c: char| {
                    matches!(c, '&' | ' ' | '\n' | '\r' | '"' | '\'' | ',' | ';' | '，' | '；' | '、' | '。' | ')' | ']' | '}')
                })
                .unwrap_or(after.len());
            let value = &after[..end];
            let preserve_code = !rest[..pos].ends_with(['?', '&'])
                && ((key == "code=" && is_device_error_code(value))
                    || (key == "ticket=" && is_ticket_code(value)));
            if preserve_code {
                res.push_str(value);
            } else {
                res.push_str("[已隐藏]");
            }
            rest = &after[end..];
        }
        res.push_str(rest);
        out = res;
    }
    out
}

fn is_device_error_code(value: &str) -> bool {
    if let Some(hex) = value.strip_prefix("0x").or_else(|| value.strip_prefix("0X")) {
        return !hex.is_empty() && hex.len() <= 8 && hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    let digits = value.strip_prefix('-').unwrap_or(value);
    !digits.is_empty() && digits.len() <= 5 && digits.bytes().all(|b| b.is_ascii_digit())
}

pub fn report_kind(kind: &str, step: &str, code: &str, message: &str, device_model: Option<&str>) {
    report_with_delivery(kind, step, code, message, device_model, None);
}

pub(crate) fn report_panic(message: &str, delivered: Box<dyn FnOnce() + Send>) {
    report_with_delivery(
        "fail",
        "crash",
        "panic",
        message,
        None,
        Some(delivered),
    );
}

fn report_with_delivery(
    kind: &str,
    step: &str,
    code: &str,
    message: &str,
    device_model: Option<&str>,
    delivered: Option<Box<dyn FnOnce() + Send>>,
) {
    // 前端收到命令失败后才上报，此时任务局部的 trace 已结束。
    let trace_id = trace::current_id().or_else(|| trace::recent_failure(step));
    let ts_ms = unix_now_ms();
    let ts = (ts_ms / 1000) as i64;
    // 先处理自由文本，保证日志、离线复制和首次上报拿到同一份脱敏结果。
    let scrubbed = redact_text(message);
    let message: &str = &scrubbed;
    let device_model = device_model.map(redact_text);
    // 1) console 永远有（logcat / app.log 是排障第一现场）
    log::warn!("[diag] {step} {code}: {message}");
    // 2) 内存里留一份（反馈页复制用；不落盘，重启即清空）
    let entry = json!({
        "ts": ts,
        "trace_id": trace_id,
        "ts_ms": ts_ms,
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
    // 不同安装尝试、不同前端异常不能因为错误码相同互相吞掉。
    let signature = match step {
        "frontend_error" | "frontend_crash" => message,
        _ if step.starts_with("install_") => trace_id.as_deref().unwrap_or(""),
        _ => "",
    };
    if !throttled(ts, step, code, signature) {
        return;
    }
    let (phone_model, phone_os) = PHONE.get().map(|(m, o)| (Some(m), Some(o))).unwrap_or_default();
    let event = json!({
        "event_id": format!("{:016x}", rand::random::<u64>()), "occurred_at": ts, "trace_id": trace_id,
        "kind": kind, "step": step, "code": code, "message": message,
        "device_model": device_model, "device_fp": DEVICE_FP.get(),
        "phone_model": phone_model, "phone_os": phone_os, "app_version": env!("CARGO_PKG_VERSION")
    });
    tauri::async_runtime::spawn(delivery::send(event, delivered));
}

/// 同一 (step, code) 在节流窗口内只上报一次；顺带清掉过期条目，避免 map 无限增长。
fn throttled(ts: i64, step: &str, code: &str, signature: &str) -> bool {
    let key = format!("{step}|{code}|{signature}");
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

#[cfg(test)]
pub(crate) fn test_connection_context() -> Value {
    context_buf().lock().unwrap()["connection"].clone()
}

/// 覆盖式写入一个上下文键（watch / connection / install）。
pub fn set_context(key: &str, mut value: Value) {
    if key == "watch" {
        if let Some(object) = value.as_object_mut() {
            object.remove("name");
        }
    }
    if key == "install" {
        if let (Some(id), Some(object)) = (trace::current_id(), value.as_object_mut()) {
            object.insert("trace_id".to_string(), json!(id));
        }
    }
    if let Ok(mut m) = context_buf().lock() {
        if key == "connection"
            && m.get(key).and_then(|entry| entry["sequence"].as_u64()) > value["sequence"].as_u64()
        {
            return;
        }
        m.insert(key.to_string(), value);
    }
}

/// 合并式写入一个上下文键：保留已有字段，只覆盖同名字段。
///
/// 安装现场由几层依次补：集市/本地入口写「这是哪个表盘」，安装核心写「包多大、手环剩多少空间」，
/// 失败后再补「失败后的空间与表盘是否落地」。用覆盖式写会让后写的把前面的身份信息冲掉。
pub fn update_context(key: &str, mut patch: Value) {
    let Ok(mut m) = context_buf().lock() else { return };
    let entry = m.entry(key.to_string()).or_insert_with(|| Value::Object(Default::default()));
    if key == "install" {
        if let (Some(id), Some(object)) = (trace::current_id(), patch.as_object_mut()) {
            if entry["trace_id"] != id {
                *entry = json!({});
            }
            object.insert("trace_id".to_string(), json!(id));
        }
    }
    merge_context(entry, patch);
}

/// 底层阶段回调可能在其他任务里执行，只更新启动它的那次安装。
pub(crate) fn update_install_stage(trace_id: Option<&str>, phase: &str) {
    let Ok(mut context) = context_buf().lock() else { return };
    if let Some(install) = context.get_mut("install").filter(|c| c["trace_id"].as_str() == trace_id) {
        install["phase"] = json!(phase);
    }
}

/// 后台安装采样只补到启动它的那次安装。
pub(crate) fn update_install_failure_context(attempt: u64, patch: Value) {
    let Ok(mut m) = context_buf().lock() else { return };
    if let Some(entry) = m.get_mut("install").filter(|entry| {
        entry.get("attempt").and_then(Value::as_u64) == Some(attempt)
    }) {
        merge_context(entry, patch);
    }
}

/// A superseded worker can finish after a newer attempt has frozen its target.
pub(crate) fn update_connection_attempt(trace_id: &str, patch: Value) {
    let Ok(mut context) = context_buf().lock() else { return };
    if let Some(connection) = context.get_mut("connection").filter(|entry| entry["trace_id"] == trace_id) {
        merge_context(connection, redact_json(patch));
    }
}

pub(crate) fn record_native_cleanup(
    transport: &str,
    session_id: Option<u64>,
    operation: &str,
    operation_elapsed: std::time::Duration,
    cleanup_elapsed: std::time::Duration,
    error_code: Option<&str>,
) {
    let details = json!({
        "transport": transport, "session_id": session_id, "operation": operation,
        "operation_elapsed_ms": operation_elapsed.as_millis() as u64,
        "cleanup_elapsed_ms": cleanup_elapsed.as_millis() as u64,
        "error_code": error_code, "confirmed": error_code.is_none(),
    });
    if let Some(id) = trace::current_id() {
        update_connection_attempt(&id, json!({"native_cleanup": &details}));
    }
    trace::stage("native_cleanup", details);
}

/// The IPC deadline can expire while the worker is still draining its native session.
pub(crate) fn mark_connection_failure(sequence: u64, error: &str) {
    let Ok(mut context) = context_buf().lock() else { return };
    if let Some(connection) = context.get_mut("connection").filter(|entry| {
        entry["sequence"] == sequence && entry["last_error_code"].is_null()
    }) {
        merge_context(connection, json!({
            "outcome": "failed",
            "last_error_code": crate::bridge::connection_error_code(error),
            "last_error": trace::safe_text(error, 600),
        }));
    }
}

fn merge_context(entry: &mut Value, patch: Value) {
    match (entry.as_object_mut(), patch) {
        (Some(obj), Value::Object(patch)) => obj.extend(patch),
        (_, patch) => *entry = patch,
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

#[cfg(any(target_os = "android", test))]
const EXPORT_LOG_LINES: usize = 2000;
#[cfg(all(test, not(target_os = "android")))]
const EXPORT_LOG_BYTES: u64 = 512 * 1024;
const UPLOAD_LOG_BYTES: usize = 350 * 1024;
const TICKET_COLLECTION_TIMEOUT: Duration = Duration::from_secs(8);
const TICKET_UPLOAD_TIMEOUT: Duration = Duration::from_secs(25);

struct DiagBundle {
    report: Value,
    events: Value,
    log_tail: String,
    upload_log_tail: String,
}

fn collect_redacted_bundle(app: &tauri::AppHandle, extra: Option<Value>) -> DiagBundle {
    let ctx = context_buf().lock().map(|m| m.clone()).unwrap_or_default();
    let events = recent();
    let major = DIR
        .get()
        .and_then(|dir| std::fs::read_to_string(dir.join("webview_probe")).ok())
        .and_then(|probe| webview_major(&probe));
    let phone = match (PHONE.get(), major) {
        (Some((model, os)), _) => json!({ "model": model, "os": os, "webview_major": major }),
        (None, Some(major)) => json!({ "webview_major": major }),
        (None, None) => Value::Null,
    };

    let (log_tail, upload_log_tail, log_sources) = collect_log_tail(app);
    let traces = trace::snapshot();
    let mut connection = ctx.get("connection").cloned().unwrap_or(Value::Null);
    let matching_trace = traces.iter().find(|record| {
        record["operation"] == "device_connect"
            && (connection.is_null() || record["id"] == connection["trace_id"])
    });
    if let Some(record) = matching_trace {
        if connection.is_null() {
            connection = record["metadata"].clone();
            connection["trace_id"] = record["id"].clone();
            connection["last_stage"] = record["steps"].as_array()
                .and_then(|steps| steps.last()).map(|step| step["phase"].clone()).unwrap_or(json!("begin"));
            connection["last_error_code"] = record["error_code"].clone();
            connection["last_error"] = record["error"].clone();
            connection["elapsed_ms"] = record["duration_ms"].clone();
            connection["outcome"] = record["outcome"].clone();
            if let Some(transport) = record["steps"].as_array().and_then(|steps| {
                steps.iter().rev().find_map(|step| step["details"]["transport"].as_str())
            }) {
                connection["transport"] = json!(transport);
            }
        }
        connection["steps"] = record["steps"].clone();
    }
    let report = json!({
        "meta": {
            "app_version": env!("CARGO_PKG_VERSION"),
            "version_code": version_code(app),
            "package": "com.wristry.app",
            "platform": std::env::consts::OS,
            "exported_at": unix_now(),
            "device_fp": DEVICE_FP.get().map(|fp| mask_device_fp(fp)),
        },
        "phone": phone,
        "watch": ctx.get("watch").cloned().unwrap_or(Value::Null),
        "connection": connection,
        "install": ctx.get("install").cloned().unwrap_or(Value::Null),
        "operation_traces": traces,
        "log_sources": log_sources,
        // vivo 空间快照：剩余空间 / 本包大小 / 需要多少 / 表盘数量。
        // 买家报「装不上」时，先看这一组数就知道是不是空间问题。
        "vivo": ctx.get("vivo").cloned().unwrap_or(Value::Null),
        // 上次 Rust panic 的位置与消息（见 crash.rs）。release 包的系统崩溃弹窗只有地址，
        // 这一条才是能直接定位到源文件行号的现场。
        "last_panic": DIR.get()
            .and_then(|dir| crate::crash::last_panic(dir))
            .map(|text| json!({ "text": text })),
        "ui": extra.unwrap_or(Value::Null),
        "session": { "recent_events": events.len() },
    });

    DiagBundle {
        report: redact_json(report),
        events: redact_json(Value::Array(events)),
        log_tail,
        upload_log_tail,
    }
}

fn is_sensitive_json_key(key: &str) -> bool {
    let norm: String = key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    [
        "token",
        "secret",
        "password",
        "passwd",
        "apikey",
        "authkey",
        "beaconkey",
        "cookie",
        "openid",
    ]
    .iter()
    .any(|s| norm.ends_with(s))
        || matches!(
            norm.as_str(),
            "authorization"
                | "ssecurity"
                | "ticket"
                | "sid"
                | "redeemcode"
                | "coupon"
                | "cdkey"
                | "activationcode"
                | "credential"
                | "credentials"
                | "email"
                | "emailaddress"
        )
}

// 先脱敏字段再序列化，带引号和反斜杠的日志也能保持有效的 JSON。
fn redact_json(value: Value) -> Value {
    match value {
        Value::String(text) => Value::String(redact_text(&text)),
        Value::Array(items) => Value::Array(items.into_iter().map(redact_json).collect()),
        Value::Object(fields) => Value::Object(
            fields
                .into_iter()
                // 连接记录可能来自旧版缓存。不给服务端一个看似有效的占位机型。
                .filter(|(k, _)| !matches!(k.as_str(), "target_name" | "device_name" | "targetName" | "deviceName"))
                .map(|(k, v)| {
                    let v = if k == "ticket" && v.as_str().is_some_and(is_ticket_code) {
                        v
                    } else if is_sensitive_json_key(&k) && !v.is_null() {
                        Value::String("[已隐藏]".to_string())
                    } else {
                        redact_json(v)
                    };
                    (redact_text(&k), v)
                })
                .collect(),
        ),
        other => other,
    }
}

/// 导出诊断包：现场上下文 + 最近事件 + 日志尾部。只写本地，不上传。
#[tauri::command]
pub fn diag_export(app: tauri::AppHandle, extra: Option<Value>) -> Result<ExportResult, String> {
    let dir = DIR.get().ok_or_else(|| "诊断目录未初始化".to_string())?;
    let bundle = collect_redacted_bundle(&app, extra);
    let report_text = serde_json::to_string_pretty(&bundle.report).map_err(|e| e.to_string())?;
    let events_text = serde_json::to_string_pretty(&bundle.events).map_err(|e| e.to_string())?;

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
            ("app.log", bundle.log_tail.as_str()),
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

fn install_cancelled(t: &Value) -> bool {
    t["steps"].as_array().and_then(|steps| steps.last())
        .is_some_and(|step| step["phase"] == "install_cancelled"
            && step["details"]["error_code"] == "CANCELLED_BY_USER")
}

// 本机检查不打包日志、不发联网请求。只看最近半小时，同类操作以最后一次结果为准。
fn has_recent_failure(events: &[Value], traces: &[Value], panic: Option<&str>, now: i64) -> bool {
    let recent = |ts: i64| (now - 1800..=now).contains(&ts);
    let panic_at = panic.and_then(|s| s.strip_prefix("ts="))
        .and_then(|s| s.split(['.', ' ']).next()?.parse().ok());
    if panic_at.is_some_and(recent) { return true; }
    let recovered = |t: &Value| traces.iter().any(|later| {
        later["operation"] == t["operation"] && later["outcome"] == "ok"
            && later["started_at_ms"].as_i64() > t["started_at_ms"].as_i64()
    });
    traces.iter().any(|t| {
        let end = t["started_at_ms"].as_i64().unwrap_or(0)
            .saturating_add(t["duration_ms"].as_i64().unwrap_or(0));
        t["outcome"] == "failed" && !install_cancelled(t) && recent(end / 1000) && !recovered(t)
    }) || events.iter().any(|e| {
        matches!(e["kind"].as_str(), Some("fail" | "error" | "fatal" | "failed"))
            && e["ts"].as_i64().is_some_and(recent)
            && !traces.iter().any(|t| t["id"].is_string() && t["id"] == e["trace_id"] && recovered(t))
    })
}

#[tauri::command]
pub fn diag_local_check() -> bool {
    let panic = DIR.get().and_then(|dir| crate::crash::last_panic(dir));
    has_recent_failure(&recent(), &trace::snapshot(), panic.as_deref(), unix_now())
}

#[test]
fn manual_check_ignores_stale_errors_and_recovered_operations() {
    let failed = json!({"id":"a","operation":"install","outcome":"failed","started_at_ms":3000000});
    let ok = json!({"operation":"install","outcome":"ok","started_at_ms":3010000});
    let events = [json!({"kind":"fail","ts":3001,"trace_id":"a"})];
    assert!(has_recent_failure(&[], &[failed.clone()], None, 3100));
    assert!(has_recent_failure(&events, &[], None, 3100));
    assert!(!has_recent_failure(&events, &[failed, ok], None, 3100));
    assert!(!has_recent_failure(&events, &[], Some("ts=1.000 panic"), 6000));
    assert!(has_recent_failure(&[], &[], Some("ts=5999.123 panic"), 6000));
    assert!(!has_recent_failure(&[json!({"kind":"info","ts":6000})], &[], None, 6000));
    let cancelled = json!({
        "operation": "install_paid", "outcome": "failed", "started_at_ms": 3_000_000,
        "steps": [{"phase": "install_cancelled", "details": {"error_code": "CANCELLED_BY_USER"}}],
    });
    assert!(!has_recent_failure(&[], &[cancelled], None, 3100));
}

/// 一键智能排查：上传与本地导出相同的脱敏现场，只限制上传日志的长度。
#[tauri::command]
pub async fn diag_upload_ticket(
    app: tauri::AppHandle,
    extra: Option<Value>,
    scene: Option<String>,
    user_tag: Option<String>,
    access_token: Option<String>,
) -> Result<Value, String> {
    tokio::time::timeout(TICKET_UPLOAD_TIMEOUT, async move {
        let request = ticket_request(
            reqwest::Method::POST,
            "/v1/diag/tickets",
            TICKET_UPLOAD_TIMEOUT,
            access_token,
        )?;
        let mut collect = tokio::task::spawn_blocking(move || {
            // 运行反馈不能附带上一次安装、无关日志或崩溃信息。
            if let Some(ui)=extra.as_ref().filter(|v|v.get("quickapp_feedback").is_some()){
                return request.json(&json!({"scene":"other","events":[],"log_tail":"",
                    "report":{"ui":{"quickapp_feedback":ui["quickapp_feedback"],"device_model":ui["device_model"]},
                    "meta":{"app_version":env!("CARGO_PKG_VERSION")}}}));
            }
            let bundle = collect_redacted_bundle(&app, extra);
            let scene = match scene.as_deref() {
                Some(scene @ ("connect" | "install" | "crash")) => scene,
                _ => "other",
            };
            let mut body = json!({
                "report": bundle.report,
                "events": bundle.events,
                "log_tail": bundle.upload_log_tail,
                "scene": scene,
            });
            if let Some(tag) = user_tag {
                body["user_tag"] = Value::String(redact_text(&tag));
            }
            request.json(&body)
        });
        let request = match tokio::time::timeout(TICKET_COLLECTION_TIMEOUT, &mut collect).await {
            Ok(result) => result.map_err(|_| "暂时无法收集排查信息".to_string())?,
            Err(_) => {
                collect.abort(); // 已开始的原生采集可能继续，但不会再发出上传请求。
                return Err("收集排查信息超时，请改用离线排查".to_string());
            }
        };
        send_ticket_request(request).await
    })
    .await
    .map_err(|_| "智能排查请求超时，请稍后再试".to_string())?
}

#[tauri::command]
pub async fn diag_ticket_feedback(
    code: String,
    helpful: bool,
    note: Option<String>,
    access_token: Option<String>,
) -> Result<Value, String> {
    let path = ticket_path(&code)?;
    let request = ticket_request(
        reqwest::Method::POST,
        &format!("{path}/feedback"),
        Duration::from_secs(12),
        access_token,
    )?;
    let note = note.as_deref().map(redact_text);
    send_ticket_request(request.json(&json!({ "helpful": helpful, "note": note }))).await
}

#[tauri::command]
pub async fn diag_ticket_status(code: String, access_token: Option<String>) -> Result<Value, String> {
    let path = ticket_path(&code)?;
    let request = ticket_request(
        reqwest::Method::GET,
        &path,
        Duration::from_secs(10),
        access_token,
    )?;
    send_ticket_request(request).await
}

fn is_ticket_code(code: &str) -> bool {
    code.strip_prefix("D-").is_some_and(|digits| {
        (4..=10).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
    })
}

fn ticket_path(code: &str) -> Result<String, String> {
    if !is_ticket_code(code) {
        return Err("排查码格式有误".to_string());
    }
    Ok(format!("/v1/diag/tickets/{code}"))
}

fn ticket_request(
    method: reqwest::Method,
    path: &str,
    timeout: Duration,
    access_token: Option<String>,
) -> Result<reqwest::RequestBuilder, String> {
    let (base, token) = transport().ok_or_else(|| "排查服务暂未就绪，请稍后再试".to_string())?;
    let fp = DEVICE_FP
        .get()
        .ok_or_else(|| "设备尚未准备好，请稍后再试".to_string())?;
    let client = crate::paid::http().map_err(|_| "暂时无法启动排查请求".to_string())?;
    let mut request = client
        .request(method, format!("{}{path}", base.trim_end_matches('/')))
        .header("X-Device-Fp", fp.as_str())
        .timeout(timeout);
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    if let Some(access_token) = access_token.filter(|token| !token.is_empty()) {
        let mut header = reqwest::header::HeaderValue::from_str(&access_token)
            .map_err(|_| "排查凭据格式有误".to_string())?;
        header.set_sensitive(true);
        request = request.header("X-Diag-Token", header);
    }
    Ok(request)
}

async fn send_ticket_request(request: reqwest::RequestBuilder) -> Result<Value, String> {
    let response = request.send().await.map_err(ticket_network_error)?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "智能排查服务暂时无法处理请求（{}）",
            status.as_u16()
        ));
    }
    response.json().await.map_err(|err| {
        if err.is_decode() {
            "暂时无法读取排查结果，请稍后再试".to_string()
        } else {
            ticket_network_error(err)
        }
    })
}

fn ticket_network_error(err: reqwest::Error) -> String {
    if err.is_timeout() {
        "智能排查请求超时，请稍后再试".to_string()
    } else {
        "暂时连不上智能排查服务，请检查网络后再试".to_string()
    }
}

fn bounded_log_tail(log: &str, max_bytes: usize) -> &str {
    let mut start = log.len().saturating_sub(max_bytes);
    while !log.is_char_boundary(start) {
        start += 1;
    }
    &log[start..]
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

fn collect_log_tail(app: &tauri::AppHandle) -> (String, String, Value) {
    let (rust, rust_status) = ring::snapshot();
    let statuses = json!({"rust": rust_status});
    #[cfg(target_os = "android")]
    let (statuses, bluetooth, logcat) = {
        use apkinstaller::ApkInstallerExt;
        let mut statuses = statuses;
        let mut bluetooth = String::new();
        let mut logcat = String::new();
        let memory = match bluetooth::stdimp::android_session::pending_log() {
            Ok(native) if !native.is_empty() => {
                statuses["btspp_memory"] = json!({"status":"ok","bytes":native.len()});
                native
            }
            Ok(_) => {
                statuses["btspp_memory"] =
                    json!({"status":"empty","missing_reason":"no_unflushed_records"});
                String::new()
            }
            Err(_) => {
                statuses["btspp_memory"] =
                    json!({"status":"missing","missing_reason":"native_command_failed"});
                String::new()
            }
        };
        match app.apk_installer().read_logcat(EXPORT_LOG_LINES) {
            Ok(text) => match serde_json::from_str::<Value>(&text) {
                Ok(native) => {
                    for (source, log) in [("btspp", &mut bluetooth), ("logcat", &mut logcat)] {
                        statuses[source] = native[source]["status"].clone();
                        if let Some(stderr) = statuses[source]["stderr"].as_str() {
                            statuses[source]["stderr"] = json!(trace::safe_text(stderr, 500));
                        }
                        if let Some(text) = native[source]["text"].as_str() {
                            for line in text.lines() {
                                log.push_str(&trace::safe_text(line, 2048));
                                log.push('\n');
                            }
                        }
                    }
                }
                Err(_) => {
                    statuses["android"] =
                        json!({"status":"missing","missing_reason":"invalid_native_reply"})
                }
            },
            Err(_) => {
                statuses["android"] =
                    json!({"status":"missing","missing_reason":"native_command_failed"})
            }
        }
        bluetooth.push_str(&redact_text(&memory));
        (statuses, bluetooth, logcat)
    };
    #[cfg(not(target_os = "android"))]
    let (bluetooth, logcat) = {
        let _ = app;
        (String::new(), String::new())
    };

    let mut local = String::new();
    let mut upload = String::new();
    let logcat = bounded_log_tail(&logcat, 32 * 1024);
    let bt_upload = bounded_log_tail(&bluetooth, 96 * 1024);
    let rust_upload = bounded_log_tail(
        &rust,
        UPLOAD_LOG_BYTES - logcat.len() - bt_upload.len() - 128,
    );
    for (label, full, tail) in [
        ("rust", rust.as_str(), rust_upload),
        ("btspp", bluetooth.as_str(), bt_upload),
        ("logcat", logcat, logcat),
    ] {
        if !full.trim().is_empty() {
            let heading = format!("\n--- {label} ---\n");
            local.push_str(&heading);
            local.push_str(full);
            upload.push_str(&heading);
            upload.push_str(tail);
        }
    }
    if local.is_empty() {
        local = "诊断日志源当前无记录，详见 report.json 中的 log_sources。\n".into();
        upload.clone_from(&local);
    }
    (local, upload, statuses)
}

#[cfg(all(test, not(target_os = "android")))]
fn read_tail(path: &std::path::Path, max_lines: usize) -> String {
    use std::io::{Read, Seek, SeekFrom};

    let read = || -> std::io::Result<String> {
        let mut file = std::fs::File::open(path)?;
        let len = file.metadata()?.len();
        let start = len.saturating_sub(EXPORT_LOG_BYTES);
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        file.take(len - start).read_to_end(&mut bytes)?;
        // 跳过可能被截断的第一行，避免把只剩一半的凭据送去脱敏。
        let bytes = if start == 0 {
            bytes.as_slice()
        } else {
            bytes.splitn(2, |b| *b == b'\n').nth(1).unwrap_or(&[])
        };
        let text = String::from_utf8_lossy(bytes);
        let mut lines: Vec<_> = text.lines().rev().take(max_lines).collect();
        lines.reverse();
        Ok(lines.join("\n"))
    };
    read().unwrap_or_default()
}

fn mask_device_fp(fp: &str) -> String {
    let chars: Vec<_> = fp.chars().collect();
    if chars.len() <= 8 {
        return "***".to_string();
    }
    let prefix: String = chars[..4].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}***{suffix}")
}

/// 导出和上传前统一脱敏，设备指纹原值只留在需要鉴权的请求头。
pub fn redact_text(input: &str) -> String {
    let mut s = input.to_owned();
    if let Some(dir) = DIR.get() {
        let p = dir.to_string_lossy();
        if !p.is_empty() {
            s = s.replace(p.as_ref(), "<app_data>");
        }
    }
    if let Some(fp) = DEVICE_FP.get() {
        s = s.replace(fp, &mask_device_fp(fp));
    }
    s = redact_tokens(
        &s,
        |ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '%' | '+' | '-' | '@' | '\''),
        is_email,
    );
    s = scrub_secretish(&s);
    s = redact_macs(&s);
    s = redact_tokens(&s, |c| c.is_ascii_alphanumeric(), |token| {
        token.len() == 12 && token.bytes().all(|c| c.is_ascii_hexdigit())
    });
    s = redact_tokens(
        &s,
        |ch| ch.is_ascii_alphanumeric() || ch == '-',
        is_redeem_code,
    );
    redact_phones(&s)
}

fn redact_tokens(
    text: &str,
    token_char: impl Fn(char) -> bool,
    is_sensitive: impl Fn(&str) -> bool,
) -> String {
    let mut out = String::with_capacity(text.len());
    for chunk in text.split_inclusive(|ch| !token_char(ch)) {
        let token = chunk.trim_end_matches(|ch| !token_char(ch) || matches!(ch, '.' | '\''));
        if is_sensitive(token) {
            out.push_str("[已隐藏]");
            out.push_str(&chunk[token.len()..]);
        } else {
            out.push_str(chunk);
        }
    }
    out
}

fn is_email(token: &str) -> bool {
    let Some((local, domain)) = token.split_once('@') else { return false };
    let Some((_, tld)) = domain.rsplit_once('.') else { return false };
    !local.is_empty()
        && tld.len() >= 2
        && tld.bytes().all(|b| b.is_ascii_alphabetic())
        && domain.split('.').all(|label| {
            !label.is_empty() && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

fn is_redeem_code(token: &str) -> bool {
    let Some((prefix, rest)) = token.split_once('-') else { return false };
    (2..=8).contains(&prefix.len())
        && prefix.bytes().all(|b| b.is_ascii_uppercase())
        && rest.contains('-')
        && rest.split('-').all(|segment| {
            (3..=8).contains(&segment.len())
                && segment.bytes().all(|b| b.is_ascii_alphanumeric())
        })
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

// 已确定从一段数字的开头匹配。仅接收 3-4-4 组间分隔，避免把其他数字拼成手机号。
fn mobile_span(bytes: &[u8]) -> Option<(usize, usize)> {
    let start = if bytes.starts_with(b"861") { 2 } else { 0 };
    let prefix = bytes.get(start..start + 3)?;
    if prefix[0] != b'1' || !matches!(prefix[1], b'3'..=b'9') || !prefix[2].is_ascii_digit() {
        return None;
    }
    let mut pos = start + 3;
    for _ in 0..2 {
        while matches!(bytes.get(pos), Some(b' ' | b'\t' | b'-')) {
            pos += 1;
        }
        if !bytes.get(pos..pos + 4)?.iter().all(u8::is_ascii_digit) {
            return None;
        }
        pos += 4;
    }
    (!bytes.get(pos).is_some_and(u8::is_ascii_digit)).then_some((start, pos))
}

fn redact_phones(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() && (i == 0 || !bytes[i - 1].is_ascii_digit()) {
            if let Some((start, end)) = mobile_span(&bytes[i..]) {
                out.push_str(&s[i..i + start + 3]);
                out.push_str("****");
                out.push_str(&s[i + end - 4..i + end]);
                i += end;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feedback_redacts_grouped_phone_numbers_and_preserves_ticket_and_error_codes() {
        assert_eq!(redact_text("WF-A138-0013-8000-ABCD 138-0013-8000 D-1234 code=5"),
            "[已隐藏] 138****8000 D-1234 code=5");
        for phone in ["138-0013-8000", "138 0013 8000", "138 00138000", "1380013-8000",
            "+8613800138000", "+86 138 0013 8000", "+86-138-0013-8000"] {
            let masked = redact_text(&format!("联系 {phone} demo@example.invalid D-1234 code=5"));
            assert!(masked.ends_with("138****8000 [已隐藏] D-1234 code=5"));
            assert!(!masked.contains("0013"));
        }
        assert_eq!(redact_phones("138001380001 D-1380013800"), "138001380001 D-1380013800");
    }

    #[test]
    fn recent_event_redacts_contacts_before_copying_and_keeps_device_error() {
        report("connect", "privacy_sample", "断连 demo@example.invalid 13800138000 code=5",
            Some("watch demo@example.invalid"));
        let event = recent().into_iter().find(|e| e["code"] == "privacy_sample").unwrap();
        assert_eq!(event["message"], "断连 [已隐藏] 138****8000 code=5");
        assert_eq!(event["device_model"], "watch [已隐藏]");
        assert_eq!(event["step"], "connect");
    }

    #[test]
    fn fixed_diagnostic_codes_survive_redaction_only_as_exact_values() {
        for code in [
            "market_download_authorize_timeout", "market_download_authorize_connect",
            "market_download_authorize_unknown", "install_quickapp_transfer_failed",
        ] {
            let message = format!("{code}: 操作失败");
            assert_eq!(redact_text(&message), message);
            let event = redact_json(json!({"code": code, "error_code": code, "token": code}));
            assert_eq!(event["code"], code);
            assert_eq!(event["error_code"], code);
            assert_eq!(event["token"], "[已隐藏]");
            for secret in [format!("x{code}"), format!("{code}_extra"), format!("token={code}")] {
                assert_eq!(redact_text(&secret), "[已隐藏]");
            }
        }
        assert_eq!(redact_text(&"x".repeat(32)), "[已隐藏]");
        assert_eq!(redact_text(&"ab".repeat(16)), "[已隐藏]");
    }

    #[test]
    fn diagnostic_bundles_do_not_use_nicknames_as_device_models() {
        let value = redact_json(json!({
            "code": "authkey_refresh_reconnect_stopped",
            "unknown": { "code": "authkey_refresh_reconnect_stopped_extra" },
            "ui": { "device_name": "测试昵称", "device_model": "o65" },
            "connection": { "target_name": "测试昵称", "target_model": "o65" },
        }));
        assert!(!value.to_string().contains("测试昵称"));
        assert_eq!(value["code"], "authkey_refresh_reconnect_stopped");
        assert_eq!(value["unknown"]["code"], "[已隐藏]");
        assert_eq!(value["ui"]["device_model"], "o65");
        assert_eq!(value["connection"]["target_model"], "o65");
    }

    #[test]
    fn authkey_preflight_keeps_redacted_shape_in_recent_events() {
        let shape = crate::authkey::analyze(&"x".repeat(64));
        report_authkey_preflight("authkey_invalid", "reconnect_preflight", shape, Some("o65"));
        let events = recent();
        let event = events
            .iter()
            .find(|event| event["code"] == "authkey_invalid")
            .unwrap();
        assert_eq!(event["device_model"], "o65");
        assert_eq!(
            event["message"],
            "phase:reconnect_preflight class:bad_len byte_len:64 trimmed_byte_len:64 ascii_only:true base64_like:true"
        );
    }

    #[test]
    fn authkey_hmac_mismatch_reports_phase_and_model() {
        report_authkey_hmac_mismatch("reconnect_after_key_refresh", Some("o65"));
        let events = recent();
        let event = events.iter().find(|event| event["code"] == "authkey_hmac_mismatch").unwrap();
        assert_eq!(event["device_model"], "o65");
        assert_eq!(event["message"], "phase:reconnect_after_key_refresh class:hmac_mismatch");
    }

    #[test]
    fn report_redaction_preserves_escaped_text_and_json_types() {
        let report = json!({
            "last_panic": { "text": "token=secret\"异常\" 手机 13800138000" },
            "vivo": { "free_bytes": 123456, "connected": false },
        });
        let redacted = redact_json(report);

        assert_eq!(
            redacted["last_panic"]["text"],
            "token=[已隐藏]\"异常\" 手机 138****8000"
        );
        assert_eq!(
            redacted["vivo"],
            json!({ "free_bytes": 123456, "connected": false })
        );
    }

    #[test]
    fn redaction_masks_emails_redeem_codes_and_fingerprints() {
        assert_eq!(
            redact_text("邮箱：user.name+tag@example.com，兑换码：WF-X3m7-ABCD；备用：PF-ABCD-1234-EFGH"),
            "邮箱：[已隐藏]，兑换码：[已隐藏]；备用：[已隐藏]"
        );
        assert_eq!(
            redact_text("user@example.com. D-1234 AA-BB-CC-DD-EE-FF"),
            "[已隐藏]. D-1234 AA:BB:**:**:**:FF"
        );
        assert_eq!(mask_device_fp("01a3456789bcdeff"), "01a3***deff");
        assert_eq!(mask_device_fp("12345678"), "***");
    }

    #[test]
    fn short_credentials_and_nested_headers_are_redacted_before_delivery() {
        for key in ["Bearer", "bAsIc", "token", "access_token", "refresh_token", "Authorization",
            "cookie", "secret", "api_key", "session", "sid", "ssecurity", "beaconKey", "beacon_key",
            "ticket", "serviceToken", "service_token", "passToken", "pass_token", "authkey", "auth_key"] {
            for separator in [" ", "\t", ":", " = ", "："] {
                let safe = redact_text(&format!("{key}{separator}x!\nmarket_download_authorize_timeout"));
                assert!(!safe.contains("x!"), "{key}");
                assert!(safe.ends_with("market_download_authorize_timeout"));
            }
            let mut text = json!({(key): "stub1 \"stub2\", stub3"}).to_string();
            for _ in 0..3 {
                let safe = redact_text(&text);
                assert!(!safe.contains("stub"), "{key}");
                text = json!({"payload": text}).to_string();
            }
        }
        let nested = json!({"authorization":"Bearer authStub","cookie":"sid=cookieStub; other=moreStub","token":"tokenStub"});
        for step in ["frontend_crash", "plugin"] {
            let message = format!("market_download_authorize_connect\nBearer bareStub token shortStub\n{}", json!({"payload":nested.to_string()}));
            report(step, "credential_test", &message, None);
            let events = recent();
            let event = events.iter()
                .find(|e| e["step"] == step && e["code"] == "credential_test")
                .unwrap();
            let safe = event["message"].as_str().unwrap();
            assert!(!safe.contains("Stub"));
            assert!(safe.contains("market_download_authorize_connect"));
        }
    }

    #[test]
    fn adjacent_credentials_end_at_sentence_and_query_boundaries() {
        for separator in ["。", "&"] {
            for second in ["ssecurity secondStub", "ticket=secondStub", "sid secondStub"] {
                let safe = redact_text(&format!("token firstStub{separator}{second}"));
                assert!(!safe.contains("Stub"));
                assert!(safe.contains(separator));
                assert_eq!(redact_text(&safe), safe);
            }
        }
        let text = "ticket D-1234。ticket=D-5678。install_quickapp_transfer_failed。";
        assert_eq!(redact_text(text), text);
        assert!(!redact_text("token=firstStub&ticket=secondStub").contains("Stub"));
        assert!(!redact_text("token=firstStub&ticket=D-5678。").contains("D-5678"));
    }

    #[test]
    fn xiaomi_credentials_keep_only_diagnostic_identifiers() {
        let codes = "ticket D-1234 market_download_authorize_timeout authkey_refresh_reconnect_stopped";
        let raw = format!(r#"{codes} ssecurity oneStub beaconkey twoStub ticket 12345 sid sidStub {{\"ticket\":\"threeStub\",\\\"beaconkey\\\":\\\"fourStub\\\"}}"#);
        let safe = redact_text(&raw);
        assert!(safe.starts_with(codes));
        assert!(!safe.contains("Stub") && !safe.contains("12345"));
        let fields = redact_json(json!({"ssecurity":"oneStub","ticket":"twoStub","sid":"threeStub"}));
        assert!(!fields.to_string().contains("Stub"));
        assert_eq!(redact_text("ticket=D-123456"), "ticket=D-123456");
        assert!(!redact_text("ticket \"D-1234x").contains("D-1234"));
        assert!(!redact_text("ssecurity oneStub;beaconkey twoStub，ticket threeStub").contains("Stub"));
        assert!(!redact_text("?ticket=D-123456").contains("D-123456"));
    }

    #[test]
    fn redaction_preserves_device_error_codes_and_hides_auth_codes() {
        assert_eq!(
            redact_text("Mass data prepare was not READY (Failed, code=2) vivo_install:watch_rejected code=5"),
            "Mass data prepare was not READY (Failed, code=2) vivo_install:watch_rejected code=5"
        );
        assert_eq!(
            redact_text("https://example.com/cb?code=oauth123&next=1 https://example.com/sms?x=1&code=123456"),
            "https://example.com/cb?code=[已隐藏]&next=1 https://example.com/sms?x=1&code=[已隐藏]"
        );
        assert_eq!(redact_text("code=secret_value"), "code=[已隐藏]");
    }

    #[test]
    fn ticket_code_accepts_only_four_to_ten_ascii_digits() {
        for code in ["D-0000", "D-1234567890"] {
            assert_eq!(ticket_path(code), Ok(format!("/v1/diag/tickets/{code}")));
        }
        for code in ["D-123", "D-12345678901", "D-１２３４", "D-1234\n", "D-1234/x", "d-1234"] {
            assert!(ticket_path(code).is_err(), "{code:?}");
        }
    }

    #[test]
    fn webview_probe_uses_explicit_major_or_falls_back_to_ua() {
        assert_eq!(webview_major("major=120\r\nua=Chrome/98.0"), Some(120));
        assert_eq!(webview_major("major=0\nua=App Chrome/83.1"), Some(83));
        assert_eq!(webview_major("ua=App Chrome/0.0"), None);
        assert_eq!(webview_major("provider=android"), None);
    }

    #[cfg(not(target_os = "android"))]
    #[test]
    fn desktop_log_tail_bounds_bytes_and_lines() {
        let path = std::env::temp_dir().join(format!("panfang-log-{:016x}.txt", rand::random::<u64>()));
        let text = format!("旧日志\n{}\r\n前一行\r\n末行\r\n", "字".repeat(EXPORT_LOG_BYTES as usize / 3 + 1));
        std::fs::write(&path, text).unwrap();
        let bounded = read_tail(&path, EXPORT_LOG_LINES);
        let last_line = read_tail(&path, 1);
        std::fs::remove_file(path).unwrap();
        assert_eq!(bounded, "前一行\n末行");
        assert_eq!(last_line, "末行");
    }

    #[test]
    fn upload_log_limit_keeps_a_valid_utf8_tail() {
        let log = format!("{}末行", "字".repeat(UPLOAD_LOG_BYTES / 3 + 1));
        let tail = bounded_log_tail(&log, UPLOAD_LOG_BYTES);

        assert!(tail.len() <= UPLOAD_LOG_BYTES);
        assert!(tail.len() > UPLOAD_LOG_BYTES - 3);
        assert!(tail.ends_with("末行"));
        assert_eq!(bounded_log_tail("短日志", UPLOAD_LOG_BYTES), "短日志");
    }
}
