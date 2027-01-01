//! 主窗口设备工具。所有设备请求都绑定一次物理连接，文件选择与保存不进入传输队列。
use crate::conn::DevBrand;
use chrono::{Datelike, Timelike};
use parking_lot::Mutex;
use pluginsystem::device_transfer::{DeviceLink, verify_link};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, WebviewWindow};
use tokio::time::timeout;

mod files;
mod music;
mod progress;
pub(crate) use files::*;
pub(crate) use music::*;
pub(crate) use progress::*;

#[derive(Debug, Clone, Serialize)]
pub(crate) struct ToolError {
    code: String,
    message: String,
    retryable: bool,
}
type Result<T> = std::result::Result<T, ToolError>;

fn error(code: &str, message: &str) -> ToolError {
    ToolError {
        code: code.into(),
        message: message.into(),
        retryable: matches!(
            code,
            "busy" | "timeout" | "lowStorage" | "saveFailed" | "unknown" | "disconnected"
        ),
    }
}
fn disconnected() -> ToolError {
    error("disconnected", "设备未连接，请重新连接")
}
fn changed() -> ToolError {
    error("deviceChanged", "设备连接已变化，请刷新后重试")
}
fn busy() -> ToolError {
    error("busy", "设备正忙，请稍后再试")
}
fn timed_out() -> ToolError {
    error("timeout", "设备响应超时，请稍后重试")
}
fn unsupported() -> ToolError {
    error("unsupported", "当前设备不支持此功能")
}
fn invalid_response() -> ToolError {
    error("unknown", "设备返回的信息不完整，请刷新后重试")
}
fn rejected(message: &str) -> ToolError {
    error("rejected", message)
}

fn require_main(window: &WebviewWindow) -> Result<()> {
    crate::plugin::require_main(window).map_err(|_| rejected("请在盘坊主窗口操作"))
}

// 原始异常可能包含本机路径和设备数据，界面与进度事件只使用固定文案。
fn rpc_error(raw: &str) -> ToolError {
    let msg = raw.to_ascii_lowercase();
    let has = |terms: &[&str]| terms.iter().any(|term| msg.contains(term));
    if has(&["device connection changed"]) {
        changed()
    } else if has(&[
        "disconnected",
        "device not found",
        "connection lost",
        "not connected",
    ]) {
        disconnected()
    } else if has(&["仍在等待手表回执"]) {
        error("busy", "上一笔操作尚未收到手表回执，请稍候或重连手表后再试")
    } else if has(&["timed out", "timeout"]) {
        timed_out()
    } else if has(&[
        "low storage",
        "lowstorage",
        "no space left",
        "insufficient space",
    ]) {
        error("lowStorage", "存储空间不足，请清理后重试")
    } else if has(&["busy", "already pending", "already in progress"]) {
        busy()
    } else if has(&["unsupported", "not support", "media system not found"]) {
        unsupported()
    } else if has(&["login required", "not logged in"]) {
        error("loginRequired", "请先登录后再操作")
    } else if has(&["rejected", "refused", "prepare failed"]) {
        rejected("设备拒绝了本次请求")
    } else {
        error("unknown", "操作未完成，请检查设备后重试")
    }
}

async fn rpc(
    method: &str,
    args: Value,
    progress: Option<corelib::rpc::Progress>,
    seconds: u64,
) -> Result<Value> {
    timeout(
        Duration::from_secs(seconds),
        corelib::rpc::call(method, args, progress),
    )
    .await
    .map_err(|_| timed_out())?
    .map_err(|e| rpc_error(&format!("{e:#}")))
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeviceTarget {
    addr: String,
    connection_generation: u64,
}

fn check_link(
    addr: &str,
    generation: Option<u64>,
    live: Option<(DevBrand, DeviceLink)>,
) -> Result<(DevBrand, DeviceLink)> {
    let (brand, link) = live.ok_or_else(disconnected)?;
    if crate::plugin::normalize_device_addr(addr)
        != crate::plugin::normalize_device_addr(&link.addr)
        || generation.is_some_and(|g| g != link.connection_generation)
    {
        return Err(changed());
    }
    Ok((brand, link))
}

fn current(addr: &str, generation: Option<u64>) -> Result<(DevBrand, DeviceLink)> {
    check_link(
        addr,
        generation,
        crate::conn::get().and_then(|s| s.tool_link()),
    )
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tool {
    Basic,
    Capabilities,
    Music,
    Recording,
    Log,
}

fn supported(brand: DevBrand, code: &str, tool: Tool) -> bool {
    // 只有明确识别的手表才开放媒体工具，不能靠排除已知手环来推断。
    let watch = brand == DevBrand::Xiaomi
        && matches!(
            code,
            "xmws3"
                | "xmws4"
                | "xmws441"
                | "xmws4sport"
                | "xmws4xring"
                | "xmws5"
                | "xmws541"
                | "xmws5xring"
                | "xmw5"
                | "xmrw4"
                | "xmrw5"
                | "xmrw5xring"
                | "xmrw6"
        );
    match tool {
        Tool::Basic | Tool::Capabilities => true,
        Tool::Music => watch,
        Tool::Recording => watch && !matches!(code, "xmws3" | "xmrw5" | "xmrw5xring"),
        Tool::Log => brand == DevBrand::Xiaomi,
    }
}

fn model_code(model: &str, product: &str) -> String {
    if let Some(code) = crate::bridge::xiaomi_hardware_device_code(model, product) {
        return code.to_owned();
    }
    // 部分固件直接上报产品短码。只接受设备实报的硬件字段，绝不使用蓝牙昵称。
    [model, product]
        .into_iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .find(|s| {
            ["xmws", "xmw", "xmrw", "xmb"].iter().any(|prefix| {
                s.strip_prefix(prefix).is_some_and(|rest| {
                    rest.starts_with(|c: char| c.is_ascii_digit())
                        && rest.bytes().all(|c| c.is_ascii_alphanumeric())
                })
            })
        })
        .unwrap_or_default()
}

// 仅保留当前物理连接实报的硬件代号，地址相同的重连也必须重新确认。
static MODEL: Mutex<Option<(DeviceLink, String)>> = Mutex::new(None);

fn cached_model(link: &DeviceLink) -> Option<String> {
    MODEL
        .lock()
        .as_ref()
        .filter(|(key, _)| key == link)
        .map(|(_, code)| code.clone())
}

pub(crate) fn remember_model(link: &DeviceLink, model: &str, product: &str) -> String {
    let code = model_code(model, product);
    if matches!(
        current(&link.addr, Some(link.connection_generation)),
        Ok((DevBrand::Xiaomi, _))
    ) {
        *MODEL.lock() = Some((link.clone(), code.clone()));
    }
    code
}

async fn acquire_tool_lock(addr: &str, tool: Tool) -> Result<tokio::sync::OwnedMutexGuard<()>> {
    let lock = crate::plugin::device_transfer_lock(addr);
    if tool == Tool::Capabilities {
        // 进详情页常与资源列表刷新重叠。只让自动读取排队，用户操作仍即时反馈。
        timeout(Duration::from_secs(5), lock.lock_owned())
            .await
            .map_err(|_| busy())
    } else {
        lock.try_lock_owned().map_err(|_| busy())
    }
}

struct DeviceToolSession {
    target: DeviceTarget,
    brand: DevBrand,
    model: String,
    _busy: crate::conn::BusyGuard,
    _lock: tokio::sync::OwnedMutexGuard<()>,
}

impl DeviceToolSession {
    fn check(&self) -> Result<()> {
        let (brand, link) = current(&self.target.addr, Some(self.target.connection_generation))?;
        if self.brand != brand {
            return Err(changed());
        }
        if brand == DevBrand::Xiaomi {
            verify_link(&link.addr, Some(&link)).map_err(|_| changed())?;
        }
        Ok(())
    }

    async fn start(target: &DeviceTarget, tool: Tool) -> Result<Self> {
        let (brand, link) = current(&target.addr, Some(target.connection_generation))?;
        let lock = acquire_tool_lock(&link.addr, tool).await?;
        let mut session = Self {
            target: DeviceTarget {
                addr: link.addr.clone(),
                connection_generation: link.connection_generation,
            },
            brand,
            model: String::new(),
            _busy: crate::conn::busy_guard().ok_or_else(disconnected)?,
            _lock: lock,
        };
        session.check()?;
        let kind = session.call("device.kind", json!({}), 4).await?;
        match (brand, kind.as_str()) {
            (DevBrand::Xiaomi, Some("Xiaomi")) => {}
            (DevBrand::Vivo, Some("Vivo")) => {
                if !timeout(
                    Duration::from_secs(4),
                    crate::vivo::is_handshake_ok(&session.target.addr),
                )
                .await
                .map_err(|_| timed_out())?
                {
                    return Err(disconnected());
                }
            }
            _ => return Err(changed()),
        }
        if brand == DevBrand::Xiaomi
            && matches!(tool, Tool::Capabilities | Tool::Music | Tool::Recording)
        {
            session.model = if let Some(code) = cached_model(&link) {
                code
            } else {
                let v = session
                    .call("data.request", json!({"type":"Info"}), 12)
                    .await?;
                let model = v["model"].as_str().unwrap_or_default();
                let product = v["productDevice"]
                    .as_str()
                    .or_else(|| v["product_device"].as_str())
                    .unwrap_or_default();
                remember_model(&link, model, product)
            };
        }
        session.check()?;
        if !supported(brand, &session.model, tool) {
            return Err(unsupported());
        }
        Ok(session)
    }

    async fn call(&self, method: &str, args: Value, seconds: u64) -> Result<Value> {
        self.with_progress(method, args, None, seconds).await
    }

    async fn with_progress(
        &self,
        method: &str,
        mut args: Value,
        progress: Option<corelib::rpc::Progress>,
        seconds: u64,
    ) -> Result<Value> {
        args["addr"] = json!(self.target.addr);
        self.check()?;
        let result = rpc(method, args, progress, seconds).await;
        self.check()?;
        result
    }
}

const LOCALES: [&str; 7] = [
    "zh_CN", "zh_TW", "zh_HK", "en_US", "en_GB", "ja_JP", "ko_KR",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DeviceToolCapabilities {
    addr: String,
    connection_generation: u64,
    brand: &'static str,
    sync_time: Value,
    language: Value,
    music: Value,
    recordings: Value,
    device_log: Value,
    watchface_font: Value,
    firmware: Value,
}

fn capabilities(target: DeviceTarget, brand: DevBrand, model: &str) -> DeviceToolCapabilities {
    let available = |tool| {
        if supported(brand, model, tool) {
            "available"
        } else {
            "unsupported"
        }
    };
    let music = supported(brand, model, Tool::Music);
    DeviceToolCapabilities {
        addr: target.addr,
        connection_generation: target.connection_generation,
        brand: if brand == DevBrand::Xiaomi {
            "xiaomi"
        } else {
            "vivo"
        },
        sync_time: json!({"state":"available"}),
        language: json!({"state":"available","locales":LOCALES}),
        music: json!({"state":available(Tool::Music),"upload":music,"playlists":music,"reorder":false,"extensions":["mp3"]}),
        recordings: json!({"state":available(Tool::Recording)}),
        device_log: json!({"state":available(Tool::Log)}),
        watchface_font: json!({"state":"unsupported"}),
        firmware: json!({"state":"unverified"}),
    }
}

#[tauri::command]
pub(crate) async fn device_tool_capabilities(
    window: WebviewWindow,
    addr: String,
) -> Result<DeviceToolCapabilities> {
    require_main(&window)?;
    let (brand, link) = current(&addr, None)?;
    let target = DeviceTarget {
        addr: link.addr.clone(),
        connection_generation: link.connection_generation,
    };
    if brand == DevBrand::Xiaomi {
        if let Some(code) = cached_model(&link) {
            verify_link(&link.addr, Some(&link)).map_err(|_| changed())?;
            return Ok(capabilities(target, brand, &code));
        }
    }
    let session = DeviceToolSession::start(&target, Tool::Capabilities).await?;
    Ok(capabilities(target, session.brand, &session.model))
}

fn timezone_offset(minutes: i32) -> i32 {
    32 + minutes / 15
}

#[tauri::command]
pub(crate) async fn device_sync_time(window: WebviewWindow, target: DeviceTarget) -> Result<Value> {
    require_main(&window)?;
    let session = DeviceToolSession::start(&target, Tool::Basic).await?;
    let id = iana_time_zone::get_timezone()
        .map_err(|_| error("unknown", "无法读取本机时区，请检查时间设置"))?;
    let now = chrono::Local::now();
    let props = json!({
        "date":{"year":now.year(),"month":now.month(),"day":now.day()},
        "time":{"hour":now.hour(),"minute":now.minute(),"second":now.second(),"millisecond":now.timestamp_subsec_millis()},
        "timezone":{"offset":timezone_offset(now.offset().local_minus_utc()/60),"dst_offset":0,"id":id},
        "is_12_hour_format":false
    });
    session.call("sync.time", json!({"props":props}), 8).await?;
    Ok(json!({"status":"sent"}))
}

#[tauri::command]
pub(crate) async fn device_set_language(
    window: WebviewWindow,
    target: DeviceTarget,
    locale: String,
) -> Result<Value> {
    require_main(&window)?;
    if !LOCALES.contains(&locale.as_str()) {
        return Err(rejected("请选择支持的语言"));
    }
    let session = DeviceToolSession::start(&target, Tool::Basic).await?;
    session
        .call("sync.language", json!({"locale":locale}), 8)
        .await?;
    Ok(json!({"status":"sent"}))
}

#[cfg(test)]
mod tests;
