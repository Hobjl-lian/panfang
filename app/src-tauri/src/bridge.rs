//! 设备桥接层：把 bluetooth(StdImp) 传输层接到 corelib 的 ECS 设备栈上，
//! 并暴露连接 / 安装 / 表盘管理等 Tauri 命令。接线方式复刻 app_wasm 的公开实现。

use bluetooth::btinterface::{self, ConnectType};
use corelib::device::xiaomi::components::install::InstallComponent;
use corelib::device::xiaomi::packet::dispatcher;
use corelib::device::xiaomi::packet::mass::MassDataType;
use corelib::device::xiaomi::resutils::{FileType, get_file_type};
use corelib::device::xiaomi::r#type::ConnectType as CoreConnectType;
use corelib::device::xiaomi::SendError as CoreSend;
use corelib::device::{DeviceConnectionInfo, DeviceKind, create_device};
use corelib::ecs::{self, Component};
use corelib::ecs::runtime::Runtime;
use std::collections::HashMap;
use std::io::Read;
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::{Emitter, State};

pub struct AppState {
    /// corelib 专用 ECS/异步运行时（必须长期存活）
    #[allow(dead_code)]
    pub core_runtime: tokio::runtime::Runtime,
    pub core_handle: tokio::runtime::Handle,
    pub mi_token: parking_lot::Mutex<Option<account::xiaomi::MiAccountToken>>,
    pub mi_2fa: parking_lot::Mutex<Option<crate::cloud::TwoFaState>>,
    /// 移动端受控浏览器会话 id（2FA 验证页）
    pub mi_2fa_browser: parking_lot::Mutex<Option<u32>>,
    pub app_data_dir: Option<std::path::PathBuf>,
}

fn bt() -> anyhow::Result<&'static dyn btinterface::BluetoothInterface> {
    bluetooth::get_interface().ok_or_else(|| anyhow::anyhow!("蓝牙接口未初始化"))
}

fn map_send_error(err: btinterface::SendError) -> CoreSend {
    match err {
        btinterface::SendError::Disconnected => CoreSend::Disconnected,
        other => CoreSend::Io(other.to_string()),
    }
}

// ---------- 推送诊断：corelib 自带的传输层 profiler ----------
//
// 我们只管「开 / 关 / 汇总」，记录本身在 corelib 的 SAR、MASS、sender 里已经埋好
// （nak_received / data_retransmit / flow_wait / send_batch_spp …）。
// 每次安装自动跑一遍，结束后落一行日志，完整报告存起来给 `transport_profile_last` 取。

static LAST_TRANSPORT_PROFILE: std::sync::OnceLock<parking_lot::Mutex<Option<serde_json::Value>>> =
    std::sync::OnceLock::new();

fn last_transport_profile_slot() -> &'static parking_lot::Mutex<Option<serde_json::Value>> {
    LAST_TRANSPORT_PROFILE.get_or_init(|| parking_lot::Mutex::new(None))
}

async fn xiaomi_transport_profiler(
    addr: &str,
) -> Option<corelib::device::xiaomi::transport_profiler::TransportProfilerHandle> {
    let owner = addr.to_string();
    ecs::with_rt_mut(move |rt: &mut Runtime| {
        rt.with_device_mut(&owner, |world, entity| {
            world
                .get::<corelib::device::xiaomi::XiaomiDevice>(entity)
                .map(|dev| dev.transport_profiler.clone())
        })
        .flatten()
    })
    .await
}

#[derive(Default)]
struct ProfileAgg {
    count: u64,
    packets: u64,
    bytes: u64,
    duration_ms: u64,
}

fn summarize_transport_profile(
    report: &corelib::device::xiaomi::transport_profiler::TransportProfilerReport,
) -> serde_json::Value {
    use std::collections::BTreeMap;

    let mut by_label: BTreeMap<String, ProfileAgg> = BTreeMap::new();
    let mut mass_setup = None;
    for event in &report.events {
        let agg = by_label
            .entry(format!("{}/{}", event.phase, event.label))
            .or_default();
        agg.count += 1;
        agg.packets += u64::from(event.packets.unwrap_or(0));
        agg.bytes += event.bytes.unwrap_or(0);
        agg.duration_ms += event.duration_ms.unwrap_or(0);
        if mass_setup.is_none() && event.phase == "mass" && event.label == "send_setup" {
            mass_setup = event.detail.clone();
        }
    }

    let sent_bytes = by_label
        .get("transport/send_batch_spp")
        .map(|agg| agg.bytes)
        .unwrap_or(0);
    let sent_kb_per_s = if report.duration_ms == 0 {
        0
    } else {
        sent_bytes * 1000 / report.duration_ms / 1024
    };
    let labels: serde_json::Map<String, serde_json::Value> = by_label
        .into_iter()
        .map(|(key, agg)| {
            (
                key,
                serde_json::json!({
                    "count": agg.count,
                    "packets": agg.packets,
                    "bytes": agg.bytes,
                    "duration_ms": agg.duration_ms,
                }),
            )
        })
        .collect();

    serde_json::json!({
        "duration_ms": report.duration_ms,
        "event_count": report.event_count,
        "dropped_event_count": report.dropped_event_count,
        "sent_bytes": sent_bytes,
        "sent_kb_per_s": sent_kb_per_s,
        "mass_setup": mass_setup,
        "labels": labels,
    })
}

fn record_transport_profile(
    report: &corelib::device::xiaomi::transport_profiler::TransportProfilerReport,
    file_len: usize,
    ok: bool,
) {
    let summary = summarize_transport_profile(report);
    let label = |key: &str| summary["labels"].get(key).cloned().unwrap_or(serde_json::Value::Null);
    let count = |key: &str| label(key)["count"].as_u64().unwrap_or(0);
    let duration = |key: &str| label(key)["duration_ms"].as_u64().unwrap_or(0);

    log::info!(
        "[transport-profile] ok={ok} file={}KB {}ms sent={}KB {}KB/s \
         nak={} retransmit={} flow_wait={}({}ms) ack={} batches={} setup={}",
        file_len / 1024,
        summary["duration_ms"],
        summary["sent_bytes"].as_u64().unwrap_or(0) / 1024,
        summary["sent_kb_per_s"],
        count("sar/nak_received"),
        count("sar/data_retransmit"),
        count("mass/flow_wait"),
        duration("mass/flow_wait"),
        count("sar/ack_received"),
        count("mass/flush_batch"),
        summary["mass_setup"].as_str().unwrap_or("-"),
    );
    log::debug!("[transport-profile] summary={summary}");
    crate::diag::trace::stage("xiaomi_transport", serde_json::json!({
        "duration_ms": summary["duration_ms"], "sent_bytes": summary["sent_bytes"],
        "acks": count("sar/ack_received"), "naks": count("sar/nak_received"),
        "retransmits": count("sar/data_retransmit"), "flow_wait_ms": duration("mass/flow_wait"),
        "setup": summary["mass_setup"],
    }));
    *last_transport_profile_slot().lock() = Some(summary);
}

/// 上一次安装的传输层报告（没跑过安装时返回 null）。
#[tauri::command]
pub async fn transport_profile_last() -> Result<serde_json::Value, String> {
    Ok(last_transport_profile_slot()
        .lock()
        .clone()
        .unwrap_or(serde_json::Value::Null))
}

// ---------- ECS 访问辅助（复刻 app_wasm，适配原生多线程） ----------

pub(crate) async fn with_device_system<S, F, R>(addr: &str, f: F) -> anyhow::Result<R>
where
    S: Component,
    F: FnOnce(&mut S) -> R + Send + 'static,
    R: Send + 'static,
{
    let owned = addr.to_string();
    let result: Result<R, String> = ecs::with_rt_mut(move |rt: &mut Runtime| {
        rt.with_device_mut(&owned, |world, entity| {
            let mut sys = world
                .get_mut::<S>(entity)
                .ok_or_else(|| "组件未就绪（设备可能未连接）".to_string())?;
            Ok(f(&mut sys))
        })
        .ok_or_else(|| "设备不存在".to_string())?
    })
    .await;
    result.map_err(|e| anyhow::anyhow!(e))
}

pub(crate) async fn await_oneshot<T, E: std::fmt::Display>(
    rx: tokio::sync::oneshot::Receiver<Result<T, E>>,
    missing: &'static str,
) -> anyhow::Result<T> {
    let r = tokio::time::timeout(std::time::Duration::from_secs(30), rx)
        .await
        .map_err(|_| anyhow::anyhow!("设备响应超时，请确认手环在附近并保持连接"))?
        .map_err(|_| anyhow::anyhow!(missing))?;
    r.map_err(|e| anyhow::anyhow!("{e}"))
}

// ---------- 命令：扫描 ----------

#[tauri::command]
pub async fn start_scan(channel: Channel<btinterface::BluetoothDevice>) -> Result<(), String> {
    // stdimp 内部用 tauri::async_runtime::block_on，必须在阻塞线程执行
    tauri::async_runtime::spawn_blocking(move || {
        bt()
            .and_then(|iface| {
                iface
                    .start_scan(channel, Some(ConnectType::BLE))
                    .map_err(|e| anyhow::anyhow!("{e}"))
            })
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn stop_scan() -> Result<Vec<btinterface::BluetoothDevice>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        bt()
            .and_then(|iface| iface.stop_scan().map_err(|e| anyhow::anyhow!("{e}")))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- 命令：连接 / 断开 ----------

fn emit_connect_started(app: &tauri::AppHandle, addr: &str, request_id: Option<&str>) {
    if let Some(request_id) = request_id
        && let Err(err) = app.emit(
            "wf-connect-started",
            serde_json::json!({ "addr": addr, "requestId": request_id }),
        )
    {
        log::warn!("[device_connect] 发送建链开始事件失败：{err}");
    }
}

#[tauri::command]
pub async fn device_connect(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    name: String,
    addr: String,
    authkey: String,
    // "xiaomi"（缺省）| "vivo"。旧前端不带这个参数时按小米处理。
    brand: Option<String>,
    target_model: Option<String>,
    request_id: Option<String>,
) -> Result<DeviceConnectionInfo, String> {
    if brand.as_deref() == Some("vivo") {
        // vivo 没有 authkey：openId 由本地记录 / 只读探测拿，走 corelib 的 vivo 栈。
        emit_connect_started(&app, &addr, request_id.as_deref());
        let info = crate::vivo::connect(&app, &state.core_handle, &name, &addr, None).await?;
        if let Some(sup) = crate::conn::get() {
            sup.arm_vivo(&addr, &name);
        }
        return Ok(info);
    }

    const PHASE: &str = "manual_preflight";
    xiaomi_authkey_preflight(&authkey, target_model.as_deref(), PHASE)?;
    let queue_start = std::time::Instant::now();
    let supervisor = crate::conn::get();
    let _manual = supervisor.as_ref().map(|sup| sup.preempt_reconnect());
    let _connection = crate::conn::XIAOMI_CONNECTION.lock().await;
    let queued_ms = queue_start.elapsed().as_millis();
    if queued_ms >= 200 {
        log::info!("[device_connect] 等待连接锁 addr={addr} queued_ms={queued_ms}");
    }

    // 刚出现过「连上又秒断」的话，手环多半正被小米运动健康/另一台手机抢着。
    // 这时手动连接也直接先解除系统配对再连，把占用方顶掉（买家已确认这个代价可以接受）。
    let bond = if supervisor.as_ref().is_some_and(|sup| sup.in_flap_episode()) {
        BondPolicy::UnpairFirst
    } else {
        // 常规手动连接：允许在保留配对失败时解一次旧配对再试
        BondPolicy::UnpairOnFailure
    };
    emit_connect_started(&app, &addr, request_id.as_deref());
    let info = connect_inner(
        state.core_handle.clone(),
        name.clone(),
        addr.clone(),
        authkey.clone(),
        bond,
        target_model.as_deref(),
        PHASE,
        None,
    )
    .await?;
    // 连接成功 → 登记期望连接：拉起前台服务保活（防后台冻结）+ 允许掉线自动重连。
    // 连接状态由 Rust 侧维持（后台 WebView 的定时器会被节流），前端只负责显示。
    if let Some(sup) = supervisor {
        sup.arm(&addr, &name, &authkey, target_model);
    }
    Ok(info)
}

/// 连接前确保「附近的设备」权限齐全（Android 12+ 的 SCAN + CONNECT）。
///
/// 单独一条命令、在 device_connect 之前调：系统权限弹窗等待用户选择期间不计入
/// 前端的 15 秒连接超时，用户慢慢点也不会被误判成「连接失败」。
/// 桌面端没有这套权限，直接返回 true。
#[tauri::command]
pub async fn device_ensure_bt_permissions(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        tauri::async_runtime::spawn_blocking(move || app.conn_keep().ensure_bt_permissions())
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(true)
    }
}

/// 小米运动健康/Zepp Life/vivo 健康的安装与「强制停止」状态。
///
/// 只能读到 Android 允许公共应用读的东西：是否安装、版本、`FLAG_STOPPED`。
/// 「是否正在运行/是否连着手环」没有公开 API（见 ConnKeepPlugin.kt 的注释）。
#[tauri::command]
pub async fn mi_fitness_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        let st = tauri::async_runtime::spawn_blocking(move || app.conn_keep().mi_fitness_status())
            .await
            .map_err(|e| e.to_string())??;
        serde_json::to_value(st).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(serde_json::json!({ "apps": [] }))
    }
}

/// 打开小米运动健康/Zepp Life/vivo 健康的「应用信息」页（用户去点「强行停止」）。
#[tauri::command]
pub async fn open_package_settings(
    app: tauri::AppHandle,
    package_name: String,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        tauri::async_runtime::spawn_blocking(move || {
            app.conn_keep().open_package_settings(&package_name)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, package_name);
        Err("仅安卓可用".into())
    }
}

/// 单次 SPP 建链的失败：超时和普通失败分开。
/// 超时意味着底层阻塞调用可能还在系统栈里跑，**不能立刻再发第二次**（会互相踩 socket）。
enum ConnectFail {
    Timeout(String),
    Failed(String),
}

const RECONNECT_CANCELLED: &str = "后台重连已作废";

/// 单次 SPP 建链（带硬超时）。
///
/// 底层 Kotlin 有 12 秒建链预算（到点 close socket 真正打断阻塞的 connect），
/// 这里再加 20 秒保险：即使插件没按预期返回，前端也能拿到一句明确的错误，而不是永远转圈。
/// `unpair_first = true` 表示先解除系统里的旧配对再连（换机/手环重置后的失效 bond 会卡住连接）。
async fn transport_connect(
    addr: String,
    connect_type: ConnectType,
    unpair_first: bool,
    reconnect: Option<&crate::conn::ReconnectAttempt>,
) -> Result<(), ConnectFail> {
    let display_addr = addr.clone();
    let display_addr_in = display_addr.clone();
    let mut call = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let iface = bt().map_err(|e| format!("蓝牙接口未初始化：{e}"))?;
        iface
            .connect(addr, connect_type, vec![], Some(unpair_first))
            .map_err(|e| match e {
                btinterface::ConnectError::DeviceNotFound => format!(
                    "手机没有发现这台手环（{display_addr_in}）。\
                     请确认手环停在「连接新手机」界面，并且本应用的「附近的设备」权限已允许"
                ),
                btinterface::ConnectError::TargetRejected => format!(
                    "手环没有接受连接（{display_addr_in}）。\
                     请确认手环仍停在「连接新手机」界面，且没有别的手机或小米运动健康占着它"
                ),
                // Kotlin 插件给的具体原因（超时 / 权限 / 无可用通道）——原样带上去
                btinterface::ConnectError::Failed(msg) => {
                    format!("蓝牙连接失败（{display_addr_in}）：{msg}")
                }
            })
    });
    let joined = tokio::time::timeout(std::time::Duration::from_secs(20), &mut call).await;
    if joined.is_err() && reconnect.is_some_and(crate::conn::ReconnectAttempt::is_cancelled) {
        // 被抢占时不能让旧原生调用在让锁后才返回并写入 socket。前端有独立的排队兜底。
        log::warn!("[device_connect] 已作废的原生建链超出 20 秒，等待退出 addr={display_addr}");
        let _ = call.await;
    }
    let joined = joined.map_err(|_| {
        ConnectFail::Timeout(format!(
            "连接超时（20 秒）：手机没有完成与手环（{display_addr}）的蓝牙通道。\
             请确认手环停在「连接新手机」界面，且没有别的手机占用它"
        ))
    })?;
    joined
        .map_err(|e| ConnectFail::Failed(e.to_string()))?
        .map_err(ConnectFail::Failed)
}

/// 首次建链时如何处理系统里的旧配对。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BondPolicy {
    /// 保留系统配对直接连（普通自动重连）。
    Keep,
    /// 先保留配对连；失败后再解除旧配对重试一次（常规手动连接）。
    UnpairOnFailure,
    /// 先解除系统配对再连；失败后再保留配对重试一次（短命掉线后的第一次重连）。
    ///
    /// 解配对会把同时占着手环的小米运动健康/另一台手机顶掉，代价是用户的系统配对会没。
    /// 只在已经出现「连上几秒就被掐」的证据后才用，平时不碰用户的配对。
    UnpairFirst,
}

async fn connect_transport<F>(
    bond: BondPolicy,
    cancelled: impl Fn() -> bool,
    mut connect: impl FnMut(bool) -> F,
) -> Result<(), String>
where
    F: std::future::Future<Output = Result<(), ConnectFail>>,
{
    let msg = match connect(bond == BondPolicy::UnpairFirst).await {
        Ok(()) => return Ok(()),
        // 底层调用可能还卡在系统栈里，这时再发第二次会互相踩 socket。
        Err(ConnectFail::Timeout(msg)) => return Err(msg),
        Err(ConnectFail::Failed(msg)) => msg,
    };
    if cancelled() {
        return Err(RECONNECT_CANCELLED.into());
    }
    let unpair = match bond {
        BondPolicy::Keep => {
            log::warn!("[device_connect] 保留配对连接失败：{msg}（自动重连不解配对）");
            return Err(msg);
        }
        BondPolicy::UnpairOnFailure => {
            log::warn!("[device_connect] 保留配对连接失败：{msg}；改为解除旧配对后重试");
            true
        }
        BondPolicy::UnpairFirst => {
            log::warn!("[device_connect] 解除旧配对后连接失败：{msg}；改为保留配对重试");
            false
        }
    };
    match connect(unpair).await {
        Ok(()) => {
            log::info!("[device_connect] 重试连接成功（unpair={unpair}）");
            Ok(())
        }
        Err(ConnectFail::Timeout(msg) | ConnectFail::Failed(msg)) => {
            Err(format!("{msg}（已自动尝试解除旧配对）"))
        }
    }
}

#[cfg(test)]
mod manual_reconnect_tests {
    use super::*;
    use std::cell::Cell;
    use std::future::ready;

    #[tokio::test]
    async fn generation_change_skips_the_alternate_bond_attempt() {
        for bond in [BondPolicy::UnpairFirst, BondPolicy::UnpairOnFailure] {
            let generation = Cell::new(7);
            let result = connect_transport(
                bond,
                || generation.get() != 7,
                |unpair| {
                    assert_eq!(generation.get(), 7, "must not start a second attempt");
                    assert_eq!(unpair, bond == BondPolicy::UnpairFirst);
                    generation.set(8);
                    ready(Err(ConnectFail::Failed("native connect timed out".into())))
                },
            )
            .await;
            assert_eq!(result, Err(RECONNECT_CANCELLED.into()));
        }
    }

    #[tokio::test]
    async fn live_attempt_tries_the_other_bond_policy_after_a_native_failure() {
        for bond in [BondPolicy::UnpairFirst, BondPolicy::UnpairOnFailure] {
            let mut calls = Vec::new();
            let result = connect_transport(
                bond,
                || false,
                |unpair| {
                    calls.push(unpair);
                    ready(if calls.len() == 1 {
                        Err(ConnectFail::Failed("native connect timed out".into()))
                    } else {
                        Ok(())
                    })
                },
            )
            .await;
            assert!(result.is_ok());
            assert_eq!(
                calls,
                [bond == BondPolicy::UnpairFirst, bond != BondPolicy::UnpairFirst]
            );
        }
    }
}

const AUTHKEY_HMAC_MISMATCH: &str = "AUTHKEY_HMAC_MISMATCH:";

pub(crate) fn is_xiaomi_authkey_mismatch(message: &str) -> bool {
    message.trim_start().starts_with(AUTHKEY_HMAC_MISMATCH)
        || message.to_ascii_lowercase().contains("auth hmac mismatch")
}

#[cfg(test)]
#[test]
fn identifies_wrapped_xiaomi_hmac_mismatch() {
    for message in [
        "Auth HMAC mismatch, This usually means your AuthKey is wrong.",
        "authentication failed at auth.rs: AUTH hmac MISMATCH",
        " AUTHKEY_HMAC_MISMATCH: 设备密钥和手表不匹配",
    ] {
        assert!(is_xiaomi_authkey_mismatch(message));
    }
    for message in ["AUTHKEY_INVALID: 设备密钥格式异常", "已连上蓝牙但认证失败：timeout"] {
        assert!(!is_xiaomi_authkey_mismatch(message));
    }
}

pub(crate) fn xiaomi_authkey_preflight(
    authkey: &str,
    model: Option<&str>,
    phase: &str,
) -> Result<(), String> {
    use crate::authkey::AuthkeyClass;

    let shape = crate::authkey::analyze(authkey);
    let (code, message) = match shape.class {
        AuthkeyClass::ValidHex32 => return Ok(()),
        AuthkeyClass::Empty => (
            "authkey_missing",
            "AUTHKEY_MISSING: 缺少设备密钥，请重新导入设备列表",
        ),
        AuthkeyClass::BadLen | AuthkeyClass::NonHex => (
            "authkey_invalid",
            "AUTHKEY_INVALID: 设备密钥格式异常，请重新导入设备列表",
        ),
    };
    crate::diag::report_authkey_preflight(code, phase, shape, model);
    Err(message.to_owned())
}

/// 连接一台小米设备（手动连接与自动重连共用）。
/// stdimp 内部使用 tauri::async_runtime::block_on，必须在阻塞线程上调用。
///
/// `bond` 决定怎么处理系统里的旧配对，见 [`BondPolicy`]。
pub(crate) async fn connect_inner(
    core_handle: tokio::runtime::Handle,
    name: String,
    addr: String,
    authkey: String,
    bond: BondPolicy,
    target_model: Option<&str>,
    phase: &str,
    reconnect: Option<&crate::conn::ReconnectAttempt>,
) -> Result<DeviceConnectionInfo, String> {
    xiaomi_authkey_preflight(&authkey, target_model, phase)?;

    // 经典蓝牙 SPP 通道（channel 5）——与 AstroBox、环表工具箱完全一致的方案：
    // 手环「连接新手机」模式即经典蓝牙可被发现模式，SPP 连接稳定成熟。
    // （此前尝试的 BLE 路径为弯路：上游安卓 BLE 实现存在多处缺陷。）
    let connect_type = ConnectType::SPP;
    let cancelled = || reconnect.is_some_and(crate::conn::ReconnectAttempt::is_cancelled);

    log::info!("[device_connect] begin addr={addr} type={connect_type:?} bond={bond:?}");
    if cancelled() {
        return Err(RECONNECT_CANCELLED.into());
    }
    // 原生 connect 是阻塞调用。即使被抢占，也要等已启动的一次返回，再清理 socket。
    let transport = connect_transport(bond, cancelled, |unpair| {
        transport_connect(addr.clone(), connect_type, unpair, reconnect)
    })
    .await;
    if cancelled() {
        teardown_device(&addr).await;
        return Err(RECONNECT_CANCELLED.into());
    }
    transport?;
    log::info!("[device_connect] transport connected");

    // 订阅通知 → 喂给 corelib 分发器（认证握手在 create_device 内自动发起）
    let packet_handle = core_handle.clone();
    let sub_addr = addr.clone();
    let sub_cb_addr = addr.clone();
    type InstallDisconnect = Box<dyn Fn(String) + Send + Sync>;
    let install_disconnect = Arc::new(parking_lot::Mutex::new(
        None::<Result<InstallDisconnect, String>>,
    ));
    let sub_install_disconnect = install_disconnect.clone();
    let sub_cb: Arc<dyn Fn(Result<Vec<u8>, String>) + Send + Sync> = Arc::new(move |res| match res {
        Ok(data) => dispatcher::on_packet(packet_handle.clone(), sub_addr.clone(), data),
        Err(err) => {
            log::warn!("[ble] notify error: {err}");
            {
                let mut disconnect = sub_install_disconnect.lock();
                match disconnect.as_ref() {
                    Some(Ok(handler)) => handler(err.clone()),
                    _ => *disconnect = Some(Err(err.clone())),
                }
            }
            // 通知通道报错 = 链路已死：立刻交给连接总管（界面马上如实显示 + 自动重连）
            if let Some(sup) = crate::conn::get() {
                sup.note_lost(&sub_cb_addr, &format!("蓝牙通道断开: {err}"), true);
            }
        }
    });
    let sub_addr2 = addr.clone();
    log::info!("[device_connect] subscribing notifications");
    let subscribed = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let iface = bt().map_err(|e| e.to_string())?;
        iface
            .subscribe(&sub_addr2, sub_cb, None)
            .map_err(|e| format!("订阅蓝牙通知失败: {e}"))
    })
    .await;
    if cancelled() {
        teardown_device(&addr).await;
        return Err(RECONNECT_CANCELLED.into());
    }
    subscribed.map_err(|e| e.to_string())??;
    log::info!("[device_connect] subscribed");

    let core_handle = core_handle.clone();
    let send_addr = addr.clone();
    let sender = move |data: Vec<Vec<u8>>| {
        let addr = send_addr.clone();
        async move {
            let Some(iface) = bluetooth::get_interface() else {
                log::warn!("[sender] bluetooth interface missing");
                return Err(CoreSend::Disconnected);
            };
            log::info!(
                "[sender] send_many_async to {addr} packets={} total_len={}",
                data.len(),
                data.iter().map(|d| d.len()).sum::<usize>()
            );
            let result = iface.send_many_async(&addr, data, None).await;
            log::info!("[sender] result ok={}", result.is_ok());
            if let Err(e) = &result {
                // 发送失败 = socket 已死：上报连接总管（重连流程会处理；未连续时是空操作）
                if let Some(sup) = crate::conn::get() {
                    sup.note_lost(&addr, &format!("发送失败: {e:?}"), true);
                }
            }
            result.map_err(map_send_error)
        }
    };

    // 传输参数：SPP 用 977 帧宽（AstroBox 同款，安卓/桌面一致）
    let (ct_core, chunk_spp, chunk_ble) = (CoreConnectType::SPP, Some(977usize), None);

    log::info!("[device_connect] creating corelib device");
    // create_device 内部会等待认证握手完成；认证包发送失败时上游不通知等待者会永久挂起。
    // 15 秒兜底：前两步建链（保留配对 + 解配对重试）各最多 12 秒，加上这里仍小于前端的
    // 45 秒宽限 —— 否则前端已经判失败并 releaseStaleConnection，后面即使连上也白连。
    let authenticate = tokio::time::timeout(
        std::time::Duration::from_secs(15),
        create_device(
            core_handle,
            DeviceKind::Xiaomi,
            name,
            addr.clone(),
            authkey,
            2, // sar_version，参照 app_wasm/BandBurg 默认值
            ct_core,
            None,
            chunk_spp,
            chunk_ble,
            false,
            sender,
        ),
    );
    let auth_result = if let Some(reconnect) = reconnect {
        tokio::select! {
            biased;
            _ = reconnect.cancelled() => {
                teardown_device(&addr).await;
                return Err(RECONNECT_CANCELLED.into());
            }
            result = authenticate => result,
        }
    } else {
        authenticate.await
    };
    if cancelled() {
        teardown_device(&addr).await;
        return Err(RECONNECT_CANCELLED.into());
    }
    let auth_result = auth_result.map_err(|_| {
        "已连上蓝牙，但手环 15 秒内没有完成认证。请在手环上重新进入「连接新手机」后重试".to_string()
    })?;
    let info = match auth_result {
        Ok(info) => info,
        Err(err) => {
            if err.chain().any(|cause| is_xiaomi_authkey_mismatch(&cause.to_string())) {
                crate::diag::report_authkey_hmac_mismatch(phase, target_model);
                // 核心库认证失败时仍留着 SPP 会话；刷新期间与下次握手都不复用它。
                teardown_device(&addr).await;
                return Err(format!("{AUTHKEY_HMAC_MISMATCH} 设备密钥和手表不匹配"));
            }
            return Err(format!("已连上蓝牙但认证失败：{err}"));
        }
    };
    let install_disconnect_addr = addr.clone();
    ecs::with_rt_mut(move |rt| {
        let _ = rt.with_device_mut(&install_disconnect_addr, |world, entity| {
            if let Some(comp) = world.get::<InstallComponent>(entity) {
                let handler = comp.disconnect_handler();
                let mut disconnect = install_disconnect.lock();
                if let Some(Err(reason)) = disconnect.take() {
                    handler(reason);
                }
                *disconnect = Some(Ok(Box::new(handler)));
            }
        });
    }).await;
    log::info!("[device_connect] corelib device ready, auth done");
    Ok(info)
}

#[tauri::command]
pub async fn device_disconnect(_state: State<'_, AppState>, addr: String) -> Result<(), String> {
    // 用户主动断开 / 切设备 / 清残留会话：撤销期望连接（停前台服务、作废在飞的重连）
    if let Some(sup) = crate::conn::get() {
        sup.disarm(&addr);
    }
    teardown_device(&addr).await;
    Ok(())
}

/// 拆掉一条连接：关 socket + 从 ECS 移除设备 + 清缓存状态。
/// **不含 disarm** —— 「期望连接」的撤销由调用方决定（用户主动断开要撤销；
/// 自动重连跑到一半、用户已经不要这条连接了，则拆掉不留活 socket）。
pub(crate) async fn teardown_device(addr: &str) {
    let disconnect_addr = addr.to_string();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        if let Ok(iface) = bt() {
            let _ = iface.disconnect(&disconnect_addr);
        }
    })
    .await;
    let owned = addr.to_string();
    let kind = corelib::ecs::with_rt_mut(move |rt: &mut Runtime| {
        rt.component_ref::<corelib::device::Device>(&owned)
            .map(|d| d.kind())
    })
    .await;
    // 先清等待槽再 remove_device：组件一起被删的话，调用方只能拿到「receiver dropped」，
    // 拿不到「设备已断开」这条更有用的话。
    if let Some(kind) = kind {
        corelib::device::cleanup_device_state(kind, addr);
    }
    let remove_addr = addr.to_string();
    let _ = corelib::ecs::with_rt_mut(move |rt: &mut Runtime| {
        rt.remove_device(&remove_addr);
    })
    .await;
}

// ---------- 命令：设备数据 ----------

#[tauri::command]
pub async fn device_get_data(
    addr: String,
    data_type: String,
) -> Result<serde_json::Value, String> {
    use corelib::device::xiaomi::components::info::InfoSystem;
    // vivo 的信息/状态走它自己的组件（结构体与小米同源，JSON 形状一致）
    let vivo = crate::vivo::is_vivo(&addr).await;
    // 三个请求的返回类型不同，分支间独立收发（与 app_wasm 一致）
    match data_type.as_str() {
        "info" => {
            if vivo {
                return crate::vivo::device_info(&addr)
                    .await
                    .map_err(|e| e.to_string());
            }
            let v = xiaomi_device_info(&addr).await?;
            if let Ok(mut target)=DIAG_TARGET.lock(){
                *target=Some((addr.clone(),v.model.clone(),v.firmware_version.clone()));
            }
            let mut info = serde_json::to_value(&v).map_err(|e| e.to_string())?;
            // 保留命令原有字段，同时固定 App 使用的字段名。
            info["model"] = v.model.into();
            info["firmwareVersion"] = v.firmware_version.into();
            info["serialNumber"] = v.serial_number.into();
            info["productDevice"] = v.product_device.into();
            Ok(info)
        }
        "status" => {
            if vivo {
                let v = crate::vivo::device_status(&addr)
                    .await
                    .map_err(|e| e.to_string())?;
                return serde_json::to_value(&v).map_err(|e| e.to_string());
            }
            let rx = with_device_system::<InfoSystem, _, _>(&addr, |sys| sys.request_device_status())
                .await
                .map_err(|e| e.to_string())?;
            let v = await_oneshot(rx, "设备未返回状态").await.map_err(|e| e.to_string())?;
            serde_json::to_value(&v).map_err(|e| e.to_string())
        }
        "storage" => {
            if vivo {
                let v = crate::vivo::device_storage(&addr)
                    .await
                    .map_err(|e| e.to_string())?;
                return serde_json::to_value(&v).map_err(|e| e.to_string());
            }
            let rx = with_device_system::<InfoSystem, _, _>(&addr, |sys| sys.request_device_storage())
                .await
                .map_err(|e| e.to_string())?;
            let v = await_oneshot(rx, "设备未返回存储信息").await.map_err(|e| e.to_string())?;
            serde_json::to_value(&v).map_err(|e| e.to_string())
        }
        other => Err(format!("不支持的数据类型: {other}")),
    }
}

// 地址只用于本机比对，切换设备时不沿用上次的固件信息。
static DIAG_TARGET: std::sync::Mutex<Option<(String,String,String)>> = std::sync::Mutex::new(None);
async fn xiaomi_device_info(addr: &str) -> Result<pb::xiaomi::protocol::DeviceInfo, String> {
    use corelib::device::xiaomi::components::info::InfoSystem;
    let rx = with_device_system::<InfoSystem, _, _>(addr, |sys| sys.request_device_info())
        .await
        .map_err(|e| e.to_string())?;
    await_oneshot(rx, "设备未返回信息").await.map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareTarget {
    pub device_code: String,
    pub model: String,
    pub product_device: String,
    pub firmware_version: String,
}

impl FirmwareTarget {
    pub(crate) async fn verify(&self, addr: &str) -> Result<(), String> {
        let info = xiaomi_device_info(addr).await?;
        if self.firmware_version.is_empty()
            || info.firmware_version != self.firmware_version
            || info.model != self.model
            || info.product_device != self.product_device
        {
            return Err("设备型号或固件已变化，请重新选择安装包".into());
        }
        Ok(())
    }
}

/// 轻量探测：查一次设备状态，返回电量（连不上 / 没回有效状态都算失败）。
/// 连接总管的心跳用它；`device_get_data("status")` 与它同一条链路。
pub(crate) async fn probe_device_status(addr: &str) -> Result<u32, String> {
    use corelib::device::xiaomi::components::info::InfoSystem;
    if crate::vivo::is_vivo(addr).await {
        let status = crate::vivo::device_status(addr)
            .await
            .map_err(|e| e.to_string())?;
        return Ok(status.battery.capacity.max(0) as u32);
    }
    let rx = with_device_system::<InfoSystem, _, _>(addr, |sys| sys.request_device_status())
        .await
        .map_err(|e| e.to_string())?;
    let status = await_oneshot(rx, "设备未返回状态").await.map_err(|e| e.to_string())?;
    Ok(status.battery.capacity)
}

// ---------- 命令：连接状态（保活 / 自动重连）----------

/// 连接总管状态快照：界面启动 / WebView 重建后**用真实状态**重新挂载
/// （前台服务保活后连接可能比界面活得久，不能靠内存里的旧地址猜）
#[tauri::command]
pub async fn device_link_state() -> Result<serde_json::Value, String> {
    match crate::conn::get() {
        Some(sup) => serde_json::to_value(sup.state()).map_err(|e| e.to_string()),
        None => Ok(serde_json::json!({
            "addr": null,
            "name": null,
            "connected": false,
            "retrying": false,
            "gaveUp": false,
            "busy": false
        })),
    }
}

/// 重新连一次（回到前台 / 用户点「重新连接」）：重新武装退避重连，结果走 wf-link-* 事件。
/// 已经连着时是空操作（不会拆掉好链路）。
/// 返回 `{armed, retrying}`：**armed=false** 表示总管手里根本没有「要保住的连接」
/// （用户主动断开过）—— 前端据此把「重连中…」收掉，也不会再自动重连。
/// `force`：只有「探测成功但界面还是未连接」这种有活着证据的场合才传 true（无视 give-up 复核一次）；
/// 自动兜底（60 秒探测失败 / 回前台）传 false，放弃后不再点火。
#[tauri::command]
pub async fn device_relink(force: Option<bool>) -> Result<serde_json::Value, String> {
    match crate::conn::get() {
        Some(sup) => {
            sup.relink(force.unwrap_or(false));
            let st = sup.state();
            Ok(serde_json::json!({
                "armed": st.addr.is_some(),
                "retrying": st.retrying,
                "connected": st.connected,
                "gaveUp": st.gave_up
            }))
        }
        None => Ok(serde_json::json!({
            "armed": false,
            "retrying": false,
            "connected": false,
            "gaveUp": false
        })),
    }
}

/// 「后台保持连接」一键入口（设置页那一行）：插件按最能帮到用户的一步走，
/// 返回实际做了什么 —— `already`（已允许）/ `dialog`（弹了系统对话框）/ `settings`（开了应用信息页）/ `failed`。
/// 前端按 result 给一句对应的提示（保证每次点都看得见反馈）。
#[tauri::command]
pub async fn device_open_battery_settings(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        use connkeep::ConnKeepExt;
        let result = app.conn_keep().battery_help()?;
        Ok(serde_json::json!({ "result": result }))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("仅安卓版可用".to_string())
    }
}

// ---------- 命令：安装 ----------

const MAX_LOCAL_INSTALL_BYTES: usize = 64 * 1024 * 1024;
const MAX_LOCAL_ZIP_BYTES: u64 = 128 * 1024 * 1024;

fn check_local_install_size(size: usize) -> Result<(), String> {
    if size > MAX_LOCAL_INSTALL_BYTES {
        Err("本地安装文件不能超过 64 MB".into())
    } else {
        Ok(())
    }
}

fn validate_local_install_package(bytes: &[u8]) -> Result<(), String> {
    check_local_install_size(bytes.len())?;
    if !bytes.starts_with(b"PK") {
        return Ok(());
    }
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|e| format!("读取安装压缩包失败: {e}"))?;
    let mut remaining = MAX_LOCAL_ZIP_BYTES;
    for index in 0..zip.len() {
        let entry = zip.by_index(index).map_err(|e| format!("读取压缩包条目失败: {e}"))?;
        let size = entry.size();
        if size > remaining || size > MAX_LOCAL_INSTALL_BYTES as u64 {
            return Err("安装压缩包解压后太大".into());
        }
        if std::io::copy(&mut entry.take(size + 1), &mut std::io::sink())
            .map_err(|e| format!("校验安装压缩包失败: {e}"))? != size
        {
            return Err("安装压缩包条目大小不正确".into());
        }
        remaining -= size;
    }
    Ok(())
}

fn decode_local_install_payload(data_b64: &str) -> Result<Vec<u8>, String> {
    use base64::Engine as _;
    if data_b64.len() > MAX_LOCAL_INSTALL_BYTES.div_ceil(3) * 4 {
        return Err("本地安装文件不能超过 64 MB".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_b64)
        .map_err(|e| format!("安装数据解码失败: {e}"))?;
    validate_local_install_package(&bytes)?;
    Ok(bytes)
}

fn extract_install_watchface_bin(data: &[u8]) -> Option<Vec<u8>> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(data)).ok()?;
    let mut root_bin = None;
    let mut any_bin = None;
    for index in 0..archive.len() {
        let entry = archive.by_index(index).ok()?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_ascii_lowercase();
        if !name.ends_with(".bin") {
            continue;
        }
        if !name.contains('/') {
            root_bin.get_or_insert(index);
        }
        any_bin.get_or_insert(index);
    }
    let index = root_bin.or(any_bin)?;
    let entry = archive.by_index(index).ok()?;
    let size = entry.size();
    if size > MAX_LOCAL_INSTALL_BYTES as u64 {
        return None;
    }
    let mut out = Vec::new();
    entry.take(size + 1).read_to_end(&mut out).ok()?;
    (out.len() as u64 == size).then_some(out)
}

/// 从快应用 .rpk（zip）里的 manifest.json 读出包名。
/// 设备安装快应用时「准备安装」请求必须带 package_name（corelib 的 ThirdPartyApp 分支
/// 拿不到就直接拒绝），包名不对也一样装不上。
pub(crate) fn rpk_package_name(data: &[u8]) -> Option<String> {
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(data)).ok()?;
    let mut nested = None;
    let mut root = None;
    for i in 0..archive.len().min(500) {
        let Ok(mut file) = archive.by_index(i) else {
            continue;
        };
        if file.size() > 1024 * 1024 {
            continue;
        }
        let is_manifest = std::path::Path::new(file.name())
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.eq_ignore_ascii_case("manifest.json"))
            .unwrap_or(false);
        if !is_manifest {
            continue;
        }
        let at_root = file.name().eq_ignore_ascii_case("manifest.json");
        let mut buf = Vec::new();
        if file.read_to_end(&mut buf).is_err() {
            continue;
        }
        // 导出工具偶尔带 BOM，serde_json 不认
        let body = buf.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&buf);
        let Ok(manifest) = serde_json::from_slice::<serde_json::Value>(body) else {
            continue;
        };
        let Some(pkg) = manifest
            .get("package")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if at_root {
            root = Some(pkg.to_string());
            break;
        }
        nested.get_or_insert(pkg.to_string());
    }
    root.or(nested)
}

async fn resolve_watchface_id(addr: &str, file_data: &[u8]) -> Option<String> {
    let install_data =
        extract_install_watchface_bin(file_data).unwrap_or_else(|| file_data.to_vec());
    corelib::device::watchface::resolve_xiaomi_watchface_id(addr.to_string(), install_data)
        .await
        .ok()
        .flatten()
}

/// 安装核心：字节数据 + 全局事件上报进度（发射事件 wf-install-progress）。
/// 本地安装只当提示文案用（「安装完成」）；付费安装走下面那个返回表盘 id 的版本。
pub(crate) async fn install_file_bytes(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    ext: String,
) -> Result<String, String> {
    install_file_bytes_id(app, addr, file_data, ext, None)
        .await
        .map(|_| "安装完成".to_string())
}

/// 复写表盘 ID 的合法形态：与 AstroBox 的 `is_valid_watchface_id_str` 完全一致
/// （9 或 12 位 ASCII 字母数字）。在售表盘都是 12 位数字，9 位是更早的机型。
pub(crate) fn valid_watchface_id(s: &str) -> bool {
    let b = s.as_bytes();
    matches!(b.len(), 9 | 12) && b.iter().all(u8::is_ascii_alphanumeric)
}

/// vivo 安装入口：按**内容**分流。
///  - `manifest.json` 里有 `router.watchfaces` → 表盘（DialInstall）；
///  - 其余 `.rpk` → 快应用（file_v2 + BleAppInstallReq）。
/// 扩展名不可靠，两者同为 rpk，必须先看内容。
async fn install_vivo_payload(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    ext: &str,
    rewrite_watchface_id: Option<String>,
) -> Result<Option<String>, String> {
    if crate::vivo::is_dial_rpk(&file_data) {
        return install_vivo_dial(app, addr, file_data, ext, rewrite_watchface_id).await;
    }
    if ext.eq_ignore_ascii_case("rpk") {
        // 小米快应用也是 rpk + manifest.json：包里有 `<包名>.vru` 才算 vivo 的，否则别发出去
        if !crate::vivo::is_quick_app_rpk(&file_data) {
            return Err("这个 rpk 不是 vivo 的快应用（包里缺少应用本体），请确认文件来源".to_string());
        }
        return install_vivo_quick_app(app, addr, file_data, rewrite_watchface_id).await;
    }
    Err("当前连接的是 vivo 手表，只能安装 vivo 表盘或快应用（.rpk）".to_string())
}

/// vivo 安装进度事件（与小米同一条 `wf-install-progress`）。
/// 节流：每 1% 或最后一条才发（vivo 分片多，不节流会把 WebView 淹掉）。
fn vivo_progress_sink(app: &tauri::AppHandle) -> Option<Arc<dyn Fn(u64, u64) + Send + Sync>> {

    let app_handle = app.clone();
    let last_emit = std::sync::atomic::AtomicU64::new(0);
    Some(Arc::new(move |sent, total| {
        let pct = if total > 0 {
            (sent as f64 / total as f64) as f32
        } else {
            0.0
        };
        let bucket = (pct * 100.0) as u64;
        let prev = last_emit.load(std::sync::atomic::Ordering::Relaxed);
        if bucket > prev || sent >= total {
            last_emit.store(bucket, std::sync::atomic::Ordering::Relaxed);
            emit_install_event(
                &app_handle,
                "wf-install-progress",
                serde_json::json!({ "progress": pct, "sent": sent, "total": total }),
            );
        }
    }))
}

/// vivo 安装阶段 → UI 事件（百分比仍走 wf-install-progress，这里只报阶段）。
///
/// `last_stage` 是给诊断用的：失败时 `phase` 会被改写成 `failed`，
/// 不带这一份就看不到到底卡在 push / trigger / wait 哪一步。
fn vivo_stage_sink(
    app: &tauri::AppHandle,
    base: serde_json::Value,
    last_stage: Arc<std::sync::Mutex<Option<&'static str>>>,
) -> corelib::device::watchface::VivoStageCb {
    use corelib::device::watchface::VivoInstallStage;
    let app = app.clone();
    Arc::new(move |stage| {
        let name = match stage {
            VivoInstallStage::PushStarted => "push",
            VivoInstallStage::PushFinished => "push_done",
            VivoInstallStage::TriggerSent => "trigger",
            VivoInstallStage::WaitStarted => "wait",
            VivoInstallStage::Done => "done",
        };
        if let Ok(mut slot) = last_stage.lock() {
            *slot = Some(name);
        }
        let mut ctx = base.clone();
        if let Some(obj) = ctx.as_object_mut() {
            obj.insert("phase".to_string(), serde_json::json!(name));
        }
        crate::diag::set_context("install", ctx);
        emit_install_event(
            &app,
            "wf-install-stage",
            serde_json::json!({ "stage": name }),
        );
    })
}

/// 把 core 的稳定错误前缀翻成买家能照着做的一句话。
fn humanize_vivo_install_error(err: &str) -> String {
    if let Some(rest) = err.split("vivo_install:watch_rejected code=").nth(1) {
        let code: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        let code = if code.is_empty() { "?" } else { code.as_str() };
        return if code == "5" {
            "手表拒绝安装：可能空间不足或签名不一致。请先卸载同 ID 表盘或清理空间后重试"
                .to_string()
        } else {
            format!("手表拒绝安装（code={code}）")
        };
    }
    if err.contains("vivo_install:ack_timeout") {
        let stage = if err.contains("stage=setup") {
            "准备阶段"
        } else if err.contains("stage=end") {
            "收尾阶段"
        } else {
            "传输阶段"
        };
        return format!("传输中断：手表没有确认数据（{stage}）。请重连后重试");
    }
    if err.contains("vivo_install:result_timeout") {
        return "安装未确认：手表没有在 30 秒内回结果。请先重启手表，暂时不要切换表盘，确认表盘列表稳定后再重试"
            .to_string();
    }
    if err.contains("response not received")
        || err.contains("receiver dropped")
        || err.contains("Disconnected")
        || err.contains("disconnected")
    {
        return "连接断开，安装没有完成。请重连后重试".to_string();
    }
    let short: String = err.chars().take(160).collect();
    if err.chars().count() > 160 {
        format!("{short}…")
    } else {
        err.to_string()
    }
}

/// 安装失败的机器可读分类。
///
/// 为什么单独抽出来：`install_vivo_dial` 在返回前已经把错误翻成中文，
/// `paid.rs` 再按 `vivo_install:result_timeout` 这种原始前缀去匹配永远匹配不到，
/// 导致「超时后核实」形同虚设。这里同时认原始前缀和最终文案，两边改文案都不容易漏。
pub(crate) fn vivo_install_error_kind(raw: &str) -> Option<&'static str> {
    if raw.contains("vivo_install:result_timeout")
        || raw.contains("手表 30 秒没有返回安装结果")
        || raw.contains("安装未确认")
    {
        return Some("result_timeout");
    }
    if raw.contains("vivo_install:ack_timeout") || raw.contains("传输中断") {
        return Some("ack_timeout");
    }
    if raw.contains("vivo_install:watch_rejected") || raw.contains("手表拒绝安装") {
        return Some("watch_rejected");
    }
    if raw.contains("Disconnected")
        || raw.contains("disconnected")
        || raw.contains("连接断开")
        || raw.contains("安装没有完成")
    {
        return Some("disconnected");
    }
    None
}

/// vivo 表盘安装：只吃 rpk（manifest 里有 router.watchfaces），走 file_v2 + DialInstall。
async fn install_vivo_dial(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    _ext: &str,
    rewrite_watchface_id: Option<String>,
) -> Result<Option<String>, String> {
    if rewrite_watchface_id.is_some() {
        return Err("vivo 表盘不支持复写表盘 ID".to_string());
    }
    let (dial_id, package, version_name, version_code) =
        crate::vivo::inspect_dial(&file_data).map_err(|e| format!("表盘文件解析失败：{e:#}"))?;
    if dial_id == 0 {
        return Err("表盘文件缺少有效的表盘 ID".to_string());
    }
    log::info!(
        "[vivo/install] addr={addr} dial_id={dial_id} package={package} version={version_name}({version_code}) len={}",
        file_data.len()
    );

    let base = serde_json::json!({
        "target": "dial",
        "dial_id": dial_id,
        "package": package,
        "version_name": version_name,
        "version_code": version_code,
        "bytes": file_data.len(),
        "phase": "push",
    });
    crate::diag::set_context("install", base.clone());

    let progress = vivo_progress_sink(app);
    let last_stage: Arc<std::sync::Mutex<Option<&'static str>>> =
        Arc::new(std::sync::Mutex::new(None));
    let stage = Some(vivo_stage_sink(
        app,
        base.clone(),
        Arc::clone(&last_stage),
    ));
    crate::vivo::install_dial(addr, file_data, progress, stage)
        .await
        .map_err(|e| {
            let mapped = humanize_vivo_install_error(&format!("{e:#}"));
            let mut ctx = base.clone();
            if let Some(obj) = ctx.as_object_mut() {
                obj.insert("phase".to_string(), serde_json::json!("failed"));
                obj.insert("error_code".to_string(), serde_json::json!(mapped));
                if let Some(stage) = last_stage.lock().ok().and_then(|g| *g) {
                    obj.insert("last_stage".to_string(), serde_json::json!(stage));
                }
            }
            crate::diag::set_context("install", ctx);
            format!("安装失败：{mapped}")
        })?;
    Ok(Some(dial_id.to_string()))
}

/// vivo 快应用安装：file_v2 把 rpk 推到手表 `/sdcard/apps/apparch/<包名>.rpk`，
/// 再发 BleAppInstallReq 让手表就地安装。装完不在手表上「设为当前」（快应用没有这个概念）。
async fn install_vivo_quick_app(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    rewrite_watchface_id: Option<String>,
) -> Result<Option<String>, String> {
    if rewrite_watchface_id.is_some() {
        return Err("vivo 快应用不支持复写表盘 ID".to_string());
    }
    let manifest = crate::vivo::inspect_quick_app(&file_data)
        .map_err(|e| format!("不是有效的 vivo 快应用包：{e:#}"))?;
    log::info!(
        "[vivo/quickapp] addr={addr} package={} name={} version={}({}) len={}",
        manifest.package,
        manifest.name,
        manifest.version_name,
        manifest.version_code,
        file_data.len()
    );

    let base = serde_json::json!({
        "target": "quickapp",
        "kind": "quickapp",
        "package": manifest.package,
        "package_name": manifest.package,
        "name": manifest.name,
        "version_name": manifest.version_name,
        "version_code": manifest.version_code,
        "bytes": file_data.len(),
        "phase": "push",
    });
    crate::diag::update_context("install", base.clone());
    crate::diag::trace::stage("vivo_quickapp_push", serde_json::json!({
        "package_name": crate::diag::trace::safe_text(&manifest.package, 160),
        "version_code": manifest.version_code, "bytes": file_data.len(),
    }));
    let stats = Arc::new(parking_lot::Mutex::new((0, 0)));
    let progress = vivo_progress_sink(app);
    let progress_stats = stats.clone();
    let result = crate::vivo::install_quick_app(addr, file_data, Some(Arc::new(move |sent, total| {
        *progress_stats.lock() = (sent, total);
        if let Some(report) = &progress {
            report(sent, total);
        }
    }))).await;
    let (sent, total) = *stats.lock();
    crate::diag::trace::stage("vivo_quickapp_result", serde_json::json!({
        "ok": result.is_ok(), "sent_bytes": sent, "total_bytes": total,
        "error": result.as_ref().err().map(|error| crate::diag::trace::safe_text(&format!("{error:#}"), 450)),
    }));
    result
        .map_err(|e| {
            let mapped = humanize_vivo_install_error(&format!("{e:#}"));
            let mut ctx = base.clone();
            if let Some(obj) = ctx.as_object_mut() {
                obj.insert("phase".to_string(), serde_json::json!("failed"));
                obj.insert("error_code".to_string(), serde_json::json!(mapped));
            }
            crate::diag::update_context("install", ctx);
            format!("安装失败：{mapped}")
        })?;
    let mut done = base;
    if let Some(obj) = done.as_object_mut() {
        obj.insert("phase".to_string(), serde_json::json!("done"));
    }
    crate::diag::update_context("install", done);
    Ok(None)
}

/// 安装并返回**装上去的表盘 id**（非表盘类型返回 None）。
/// 付费安装用它：一批多个包时，把**最后一个包**的表盘设为当前。
///
/// `rewrite_watchface_id`：用户在本地安装确认页选的「复写表盘 ID」。
/// 给了就先把文件里的 ID 改掉（`.bin` 改头部、`.mwz` 连内部 bin 与 description.xml 一起改），
/// 安装请求也用这个新 ID —— 语义是**装成一张新表盘**，不碰手环上原有的同名表盘。
/// **付费安装路径永远传 None**（付费资源不允许复写 ID，也不会走本地通道）。
pub(crate) async fn install_file_bytes_id(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    ext: String,
    rewrite_watchface_id: Option<String>,
) -> Result<Option<String>, String> {
    install_file_bytes_with_recovery(app, addr, file_data, ext, rewrite_watchface_id, false).await
}

pub(crate) async fn install_file_bytes_with_recovery(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    ext: String,
    rewrite_watchface_id: Option<String>,
    protect_previous: bool,
) -> Result<Option<String>, String> {
    install_file_bytes_inner(app, addr, file_data, ext, rewrite_watchface_id, protect_previous, None).await
}

pub(crate) async fn install_native_bin(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    target: &FirmwareTarget,
) -> Result<Option<String>, String> {
    install_file_bytes_inner(app, addr, file_data, "bin".into(), None, false, Some(target)).await
}

async fn install_file_bytes_inner(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    ext: String,
    rewrite_watchface_id: Option<String>,
    protect_previous: bool,
    firmware_target: Option<&FirmwareTarget>,
) -> Result<Option<String>, String> {
    static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    static INSTALL_ATTEMPT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    crate::diag::trace::stage("wait_install_lock", serde_json::Value::Null);
    let _install = INSTALL.lock().await;
    crate::diag::trace::stage("inspect_package", serde_json::json!({"bytes": file_data.len()}));
    if let Some(target) = firmware_target {
        target.verify(addr).await?;
    }
    let mut file_data = file_data;
    log::info!(
        "[install] addr={addr} ext={ext} len={} rewrite_id={:?}",
        file_data.len(),
        rewrite_watchface_id
    );
    // 长任务开始：心跳让路（把「忙」当掉线会误报），自动重连也等它收尾
    let mut busy = crate::conn::busy_guard();

    // vivo 走完全不同的一条安装链：rpk（manifest 里有 router.watchfaces）→ file_v2 + DialInstall。
    // 必须在下面「.rpk 一律当快应用」的判定之前拦掉，否则会被当小米快应用装。
    let vivo_dev = crate::vivo::is_vivo(addr).await;
    if vivo_dev {
        crate::diag::trace::stage("check_device_session", serde_json::json!({"platform": "vivo"}));
        // 握手闸门：ECS 实体可能残留在「连过但没认证」的状态，不能直接发安装请求。
        if !crate::vivo::is_handshake_ok(addr).await {
            return Err("连接尚未准备好（握手未完成），请重新连接后再安装".to_string());
        }
        return install_vivo_payload(app, addr, file_data, &ext, rewrite_watchface_id).await;
    }
    // 反过来也要拦：连着小米却收到 vivo 表盘（付费/集市匹配错品牌时会出现），
    // 不能让它落进下面的快应用判定、按 MASS 发出去。
    if crate::vivo::is_dial_rpk(&file_data) {
        return Err("这是 vivo 手表表盘，请连接 vivo 手表后再安装".to_string());
    }
    // vivo 快应用（包里有 `<包名>.vru`）在小米链路上同样发不进去，提前给一句说明。
    if crate::vivo::is_quick_app_rpk(&file_data) {
        return Err("这是 vivo 手表的快应用，请连接 vivo 手表后再安装".to_string());
    }

    // 内容级文件类型识别（zip 容器按扩展名/内容细分，与 app_wasm 一致）
    // .rpk = 快应用：内容特征（toolkit / manifest-watch.json）不总命中，按扩展名兜底，
    // 否则会落到「普通 zip」被 MassDataType 判成非法类型。
    let mut file_type = get_file_type(&file_data);
    if ext.eq_ignore_ascii_case("rpk") {
        file_type = FileType::ThirdPartyApp;
    } else if file_type == FileType::Zip {
        if ext.eq_ignore_ascii_case("mwz") {
            file_type = FileType::WatchFace;
        } else if extract_install_watchface_bin(&file_data).is_some() {
            file_type = FileType::WatchFace;
        }
    }
    log::info!("[install] detected type={file_type:?}");
    let data_type = MassDataType::try_from(file_type as u8).map_err(|e| e.to_string())?;
    // 快应用必须带包名（从 manifest.json 的 package 读）；读不到就是这个包不完整
    let package_name = if matches!(data_type, MassDataType::ThirdPartyApp) {
        Some(
            rpk_package_name(&file_data)
                .ok_or_else(|| "快应用文件不完整（缺少包信息），请重新下载".to_string())?,
        )
    } else {
        None
    };
    if let Some(pkg) = package_name.as_deref() {
        log::info!("[install] quickapp package={pkg}");
    }
    let original_id = if matches!(data_type, MassDataType::Watchface) {
        resolve_watchface_id(addr, &file_data).await
    } else {
        None
    };
    if let Some(id) = original_id.as_deref() {
        if id.trim().starts_with("1209") {
            return Err("表盘文件已损坏".to_string());
        }
    }

    // 复写表盘 ID（本地安装确认页选的）：文件里的 ID 改掉，安装请求也用新 ID。
    // 复用 AstroBox 的 `set_watchface_id_vec`：`.bin` 改头部字段、`.mwz` 连内部 bin、
    // description.xml / manifest.xml 与文件名一起改。
    let want_rewrite = matches!(data_type, MassDataType::Watchface)
        && rewrite_watchface_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_some();
    let watchface_id = if matches!(data_type, MassDataType::Watchface) {
        match rewrite_watchface_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(new_id) => {
                if !valid_watchface_id(new_id) {
                    return Err("表盘 ID 需要 9 或 12 位字母数字".to_string());
                }
                let res_config = corelib::device::xiaomi::config::ResConfig::default();
                corelib::device::xiaomi::resutils::set_watchface_id_vec(
                    &mut file_data,
                    &res_config,
                    new_id,
                )
                .map_err(|e| format!("复写表盘 ID 失败：{e}"))?;
                log::info!(
                    "[install] 表盘 ID 复写：{:?} → {new_id}",
                    original_id.as_deref().unwrap_or("(读不出来)")
                );
                Some(new_id.to_string())
            }
            None => original_id.clone(),
        }
    } else {
        None
    };

    // 安装现场进诊断：这次装的是什么、多大、手环还剩多少空间。
    // 「手环回了 InstallFailed」时，只有把包大小和剩余空间摆在一起，才分得清是空间/数量满了，
    // 还是这份包和手环固件不匹配 —— 否则诊断包里只剩一句带源码路径的英文。
    let is_watchface = matches!(data_type, MassDataType::Watchface);
    let is_quickapp = matches!(data_type, MassDataType::ThirdPartyApp);
    let install_attempt = INSTALL_ATTEMPT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let install_bytes = file_data.len();
    let target=DIAG_TARGET.lock().ok().and_then(|v| v.as_ref().filter(|t|t.0==addr).map(|t|(t.1.clone(),t.2.clone()))).unwrap_or_default();
    let before = if is_quickapp {
        tokio::time::timeout(std::time::Duration::from_millis(1200),device_quick_apps(addr)).await.ok().and_then(Result::ok)
    } else {None};
    crate::diag::trace::stage("probe_device_space", serde_json::json!({
        "platform": "xiaomi", "quickapp": is_quickapp,
        "package_name": package_name.as_deref().map(|name| crate::diag::trace::safe_text(name, 160)),
    }));
    let free_before = if is_watchface || is_quickapp {
        device_free_bytes(addr).await
    } else {
        None
    };
    crate::diag::update_context(
        "install",
        serde_json::json!({
            "platform": "xiaomi",
            "kind": if is_watchface { "watchface" } else if is_quickapp { "quickapp" } else { "other" },
            "attempt": install_attempt,
            "model":target.0,"firmware":target.1,
            "package_hash": if is_quickapp {Some(crate::paid::sha256_hex(&file_data))} else {None},
            "quickapp_count_before":before.as_ref().map(Vec::len),
            "quickapp_present_before":before.as_ref().zip(package_name.as_ref()).map(|(apps,pkg)|apps.iter().any(|a| &a.package_name==pkg)),
            "ext": &ext,
            "bytes": install_bytes,
            "mb": install_bytes / 1_048_576,
            "watchface_id": &watchface_id,
            "package_name": &package_name,
            "free_before_bytes": free_before,
            "free_before_mb": free_before.map(|v| v / 1_048_576),
        }),
    );

    crate::diag::trace::stage("device_space", serde_json::json!({"free_bytes": free_before}));
    // 留档：安装成功后把 .bin 存到 <data>/watchface_archive/<MAC>/<id>.bin
    // （编辑「已装表盘」的唯一数据源：设备上的表盘无法回读，必须安装时留档）
    // **必须在复写 ID 之后取**：留档要与真正装上去的那份字节一致。
    let archive_copy: Option<Vec<u8>> = if matches!(data_type, MassDataType::Watchface) {
        Some(file_data.clone())
    } else {
        None
    };

    // 同 ID 表盘处理：
    // - **没复写**：先卸载再装（corelib 的 version_code 写死 65536，同 ID 重装必然 Downgrade）
    // - **复写了**：新 ID 必须没被占用 —— 占用就明确拒绝，**绝不卸载别人的表盘**
    //   （这正是这次要解决的问题：撞 ID 时把另一张顶掉）
    let mut removed_previous = false;
    let mut recovery_available = false;
    if let Some(id) = watchface_id.clone() {
        if want_rewrite {
            match device_watchface_ids(addr).await {
                Ok(ids) => {
                    if ids.iter().any(|x| x == &id) {
                        return Err("这个表盘 ID 手环上已经有了，请返回换一个再装".to_string());
                    }
                }
                Err(e) => {
                    log::warn!("[install] 复写 ID 前取表盘列表失败: {e}");
                    return Err("读不到手环上的表盘列表，请重连后再试".to_string());
                }
            }
        } else if protect_previous {
            match device_watchface_ids(addr).await {
                Ok(ids) if ids.iter().any(|existing| existing == &id) => {
                    let app = app.clone();
                    let addr_owned = addr.to_owned();
                    let old_id = id.clone();
                    recovery_available = tauri::async_runtime::spawn_blocking(move || {
                        preserve_install_archive(&app, &addr_owned, &old_id)
                    }).await.map_err(|e| format!("保留旧表盘任务失败: {e}"))??;
                    if let Err(e) = uninstall_xiaomi_watchface(addr, &id).await {
                        return Err(replacement_error(false, recovery_available, &e.to_string()));
                    }
                    removed_previous = true;
                }
                Ok(_) => {
                    recovery_available = replacement_backup(app, addr, &id).is_some();
                }
                Err(e) => {
                    log::warn!("[install] 重装前读取表盘列表失败: {e}");
                    return Err("读不到手环上的表盘列表，请重连后再安装".into());
                }
            }
        } else {
            match uninstall_if_exists(addr, &id).await {
                Ok(true) => log::info!("[install] 设备已有同 ID 表盘 {id}，已先卸载再安装"),
                Ok(false) => {}
                Err(e) => log::warn!("[install] 预处理（同 ID 卸载）失败，继续尝试安装: {e}"),
            }
        }
    }

    let supervisor = crate::conn::get();
    let generation = supervisor
        .as_ref()
        .and_then(|sup| sup.install_generation(addr));
    let mut link_started_at = supervisor
        .as_ref()
        .and_then(|sup| sup.install_link_started_at());
    // 表盘已有留档副本，其余类型保留原始字节，重试时可直接重发。
    let mut retry_bytes = (!is_watchface).then(|| file_data.clone());
    let mut result = send_xiaomi_install(
        app,
        addr,
        data_type,
        file_data,
        package_name.as_deref(),
        watchface_id.as_deref(),
    )
    .await;
    if let (Err(reason), Some(sup), Some(generation), Some(bytes)) = (
        &result,
        supervisor.as_ref(),
        generation,
        if is_quickapp { retry_bytes.as_ref() } else { archive_copy.as_ref() },
    ) {
        if install_transfer_lost(reason)
            || (reason.contains("timed out waiting for install prepare response")
                && !sup.install_link_ready(addr, generation))
        {
            log::warn!("[install] transfer interrupted; waiting for reconnect: {reason}");
            emit_install_event(app, "wf-install-stage", serde_json::json!({ "stage": "reconnecting" }));
            if sup.install_generation(addr) == Some(generation)
                && sup.install_link_started_at() == link_started_at
            {
                sup.note_lost(addr, reason, true);
            }
            // Allow the supervisor to replace the socket while the install waits.
            drop(busy.take());
            result = Err(format!("dial_transfer_lost: {reason}"));
            crate::diag::trace::stage("wait_reconnect", serde_json::Value::Null);
            let reconnected = sup.wait_for_install_reconnect(addr, generation).await;
            crate::diag::trace::stage("reconnect_result", serde_json::json!({"ready": reconnected}));
            if reconnected {
                // Let the supervisor finish publishing the restored connection before writing.
                let connection = tokio::time::timeout(
                    std::time::Duration::from_secs(2),
                    crate::conn::XIAOMI_CONNECTION.lock(),
                )
                .await;
                if connection.is_ok()
                    && sup.install_link_ready(addr, generation)
                    && crate::conn::activity_available()
                {
                    busy = crate::conn::busy_guard();
                    drop(connection);
                    if let Some(target) = firmware_target {
                        target.verify(addr).await?;
                    }
                    link_started_at = sup.install_link_started_at();
                    emit_install_event(app, "wf-install-stage", serde_json::json!({ "stage": "retrying" }));
                    result = send_xiaomi_install(
                        app,
                        addr,
                        data_type,
                        bytes.clone(),
                        package_name.as_deref(),
                        watchface_id.as_deref(),
                    )
                    .await;
                }
            }
        }
    }

    // 协议回包拒绝时忙碌 guard 继续持有，设备空下来后用同一条链路再发一次。
    if let Some(reason) = result.as_ref().err().filter(|reason| mass_prepare_can_retry(reason)) {
        crate::diag::trace::stage("wait_device_prepare_retry", serde_json::Value::Null);
        log::warn!("[install] 设备暂未就绪，等待 2 秒后在当前连接重试一次: {reason}");
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        let same_link = supervisor.as_ref().is_none_or(|sup| {
            generation.is_some_and(|generation| {
                sup.install_link_started_at() == link_started_at
                    && sup.install_link_ready(addr, generation)
            })
        });
        if same_link {
            if let Some(bytes) = retry_bytes.take().or_else(|| archive_copy.clone()) {
                emit_install_event(app, "wf-install-stage", serde_json::json!({ "stage": "retrying" }));
                result = send_xiaomi_install(
                    app,
                    addr,
                    data_type,
                    bytes,
                    package_name.as_deref(),
                    watchface_id.as_deref(),
                )
                .await;
            }
        }
    }
    let _busy = busy;

    // 失败现场：先记原始结果码（InstallFailed / VerifyFailed 就在这句里），
    // 再后台补采手环剩余空间，以及表盘或快应用是否已经装上。
    // 后台做是为了不把设备查询叠到已经失败的安装上 —— 买家点重试不该多等十几秒。
    if let Err(err) = &result {
        let raw = err.to_string();
        log::warn!("[install] 失败：{raw}");
        crate::diag::update_context(
            "install",
            serde_json::json!({ "error": raw, "failed": true }),
        );
        if (is_watchface || is_quickapp) && !install_transfer_lost(&raw) {
            let addr_after = addr.to_string();
            let id_after = watchface_id.clone();
            let package_after = package_name.clone();
            tauri::async_runtime::spawn(async move {
                let (free_after, mut details) = tokio::join!(device_free_bytes(&addr_after), async {
                    if let Some(package) = package_after.as_deref() {
                        let apps = device_quick_apps(&addr_after).await.ok();
                        serde_json::json!({
                            "quickapp_count_after_failure": apps.as_ref().map(Vec::len),
                            "quickapp_present_after_failure": apps.as_ref().map(|items| {
                                items.iter().any(|item| item.package_name == package)
                            }),
                        })
                    } else {
                        let ids = device_watchface_ids(&addr_after).await.ok();
                        let present = ids.as_ref().zip(id_after.as_ref())
                            .map(|(ids, id)| ids.contains(id));
                        serde_json::json!({ "present_after_failure": present })
                    }
                });
                details["free_after_bytes"] = serde_json::json!(free_after);
                details["free_after_mb"] = serde_json::json!(free_after.map(|v| v / 1_048_576));
                crate::diag::update_install_failure_context(install_attempt, details);
            });
        }
    }

    if result.is_ok() && is_quickapp {
        let addr_after=addr.to_string();
        let package=package_name.clone();
        tauri::async_runtime::spawn(async move {
            let (free,apps)=tokio::join!(device_free_bytes(&addr_after),device_quick_apps(&addr_after));
            let apps=apps.ok();
            crate::diag::update_install_failure_context(install_attempt,serde_json::json!({
                "free_after_bytes":free,
                "quickapp_count_after":apps.as_ref().map(Vec::len),
                "quickapp_present_after":apps.as_ref().zip(package.as_ref()).map(|(items,p)|items.iter().any(|a| &a.package_name==p))
            }));
        });
    }
    let mut resolved_id = watchface_id;
    if result.is_ok() {
        // 表盘 id 是设备往返解析出来的，偶发失败不该让「装成功」变成「失败」：
        // 装完再补两次（留档与「设为当前」都靠它；都没有就只是少这两步，安装结果不受影响）
        if resolved_id.is_none() {
            if let Some(bytes) = archive_copy.as_ref() {
                for _ in 0..2 {
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    if let Some(id) = resolve_watchface_id(addr, bytes).await {
                        resolved_id = Some(id);
                        break;
                    }
                }
            }
        }
        if let (Some(bytes), Some(id)) = (archive_copy, resolved_id.as_deref()) {
            let is_native = firmware_target.is_some();
            let app_clone = app.clone();
            let addr = addr.to_owned();
            let id = id.to_owned();
            let addr_for_backup = addr.clone();
            let id_for_backup = id.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                if is_native {
                    let dir = archive_dir(&app_clone, &addr)?;
                    std::fs::create_dir_all(&dir)?;
                    let _guard = ARCHIVE_WRITE.lock();
                    crate::paid::atomic_write(&dir.join(format!("{id}.native")), b"")?;
                    crate::binface_cmd::invalidate_bin_source(&format!("archive:{addr}:{id}"));
                    Ok(())
                } else {
                    archive_watchface(&app_clone, &addr, &id, &bytes, &ext)
                }
            }).await;
            match result {
                Ok(Ok(())) => {
                    if let Some(path) = replacement_backup(app, &addr_for_backup, &id_for_backup) {
                        let _ = std::fs::remove_file(path);
                    }
                }
                Ok(Err(e)) => log::warn!("[install] 留档失败: {e:#}"),
                Err(e) => log::warn!("[install] 留档任务失败: {e}"),
            }
        }
    }
    result.map(|()| resolved_id).map_err(|error| {
        if removed_previous || recovery_available {
            replacement_error(removed_previous, recovery_available, &error)
        } else {
            error
        }
    })
}

fn emit_install_event(app: &tauri::AppHandle, event: &str, payload: serde_json::Value) {
    use tauri::Emitter;
    if crate::conn::activity_available() {
        let _ = app.emit(event, payload);
    }
}

const MASS_PREPARE_NOT_READY: &str = "mass data prepare was not ready";

fn install_transfer_lost(reason: &str) -> bool {
    let reason = reason.to_ascii_lowercase();
    if reason.contains(MASS_PREPARE_NOT_READY) {
        return false;
    }
    [
        "prepare response channel closed",
        "install connection interrupted",
        "failed to send mass payload",
        "connection reset by peer",
        "dial_transfer_lost",
    ]
    .iter()
    .any(|marker| reason.contains(marker))
}

fn mass_prepare_can_retry(reason: &str) -> bool {
    let reason = reason.to_ascii_lowercase();
    let Some((_, status)) = reason.split_once(MASS_PREPARE_NOT_READY) else {
        return false;
    };
    // MASS uses the PrepareStatus variant name. Legacy errors may omit the status.
    let status = status
        .trim_start()
        .strip_prefix('(')
        .and_then(|status| status.split([',', ')']).next());
    !matches!(
        status,
        Some(
            "duplicated"
                | "lowstorage"
                | "lowbattery"
                | "downgrade"
                | "opnotsupport"
                | "exceedquantitylimit"
                | "invalid"
                | "permissiondenied"
        )
    )
}

#[cfg(test)]
mod install_error_tests {
    use super::{install_transfer_lost, mass_prepare_can_retry};

    #[test]
    fn identifies_transfer_loss_without_treating_prepare_rejections_as_disconnects() {
        for error in [
            "prepare response channel closed unexpectedly",
            "install connection interrupted: SAR link aborted",
            "failed to send MASS payload: send failed",
            "Connection reset by peer",
            "dial_transfer_lost: timed out waiting for install prepare response",
        ] {
            assert!(install_transfer_lost(error), "{error}");
            assert!(!mass_prepare_can_retry(error), "{error}");
        }

        assert!(!install_transfer_lost("third-party app install failed: InstallFailed"));
        assert!(!mass_prepare_can_retry("third-party app install failed: InstallFailed"));

        for status in [
            "",
            " (Busy, code=1)",
            " (NetworkError, code=8)",
            " (Failed, code=255)",
            " (Unknown, code=401)",
        ] {
            let error = format!("failed to send MASS payload: Mass data prepare was not READY{status} [mass.rs:445]");
            assert!(!install_transfer_lost(&error), "{error}");
            assert!(mass_prepare_can_retry(&error), "{error}");
        }

        for status in [
            "Duplicated, code=2",
            "LowStorage, code=3",
            "LowBattery, code=4",
            "Downgrade, code=5",
            "OpNotSupport, code=6",
            "ExceedQuantityLimit, code=7",
            "Invalid",
            "PermissionDenied",
        ] {
            let error = format!("failed to send MASS payload: Mass data prepare was not READY ({status})");
            assert!(!install_transfer_lost(&error), "{error}");
            assert!(!mass_prepare_can_retry(&error), "{error}");
        }
    }
}

async fn send_xiaomi_install(
    app: &tauri::AppHandle,
    addr: &str,
    data_type: MassDataType,
    file_data: Vec<u8>,
    package_name: Option<&str>,
    watchface_id: Option<&str>,
) -> Result<(), String> {
    use corelib::device::xiaomi::components::install::InstallSystem;
    use corelib::device::xiaomi::components::mass::SendMassCallbackData;

    // 传输层诊断：从 Prepare 开始记，直到安装结果回来。结束后自动汇总一行日志；
    // 完整报告可用 `transport_profile_last` 取（判断「是不是 NAK/重传把大文件拖慢」靠它）。
    let profile_file_len = file_data.len();
    crate::diag::trace::stage("xiaomi_prepare", serde_json::json!({"bytes": profile_file_len}));
    let transport_profiler = xiaomi_transport_profiler(addr).await;
    if let Some(profiler) = transport_profiler.as_ref() {
        profiler.start();
    }

    let (progress_tx, mut progress_rx) =
        tokio::sync::mpsc::unbounded_channel::<SendMassCallbackData>();
    let progress_cb: Arc<dyn Fn(SendMassCallbackData) + Send + Sync> = Arc::new(move |payload| {
        let _ = progress_tx.send(payload);
    });

    let addr_owned = addr.to_string();
    let wf_id_for_install = watchface_id.map(str::to_owned);
    let pkg_for_install = package_name.map(str::to_owned);
    let request = with_device_system::<InstallSystem, _, _>(&addr_owned, move |sys| {
        sys.send_install_request_with_progress(
            data_type,
            file_data,
            pkg_for_install.as_deref(),
            progress_cb,
            wf_id_for_install.as_deref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string());
    let install_future = match request {
        Ok(Ok(future)) => future,
        Ok(Err(e)) => {
            if let Some(profiler) = transport_profiler.as_ref() {
                record_transport_profile(&profiler.stop(), profile_file_len, false);
            }
            return Err(e);
        }
        Err(e) => {
            if let Some(profiler) = transport_profiler.as_ref() {
                record_transport_profile(&profiler.stop(), profile_file_len, false);
            }
            return Err(e);
        }
    };

    let transfer = tokio::time::timeout(std::time::Duration::from_secs(600), install_future);
    tokio::pin!(transfer);
    let result = loop {
        tokio::select! {
            result = &mut transfer => {
                break match result {
                    Ok(result) => result.map_err(|e| format!("{e:#}")),
                    Err(_) => Err("表盘传输超时，请确认手环电量与连接后重试".to_string()),
                };
            }
            Some(payload) = progress_rx.recv() => {
                if let Ok(payload) = serde_json::to_value(payload) {
                    crate::diag::trace::progress("xiaomi_mass_progress", payload.clone());
                    emit_install_event(app, "wf-install-progress", payload);
                }
            }
        }
    };
    progress_rx.close();
    while let Ok(payload) = progress_rx.try_recv() {
        if let Ok(payload) = serde_json::to_value(payload) {
            crate::diag::trace::progress("xiaomi_mass_progress", payload.clone());
            emit_install_event(app, "wf-install-progress", payload);
        }
    }
    if let Some(profiler) = transport_profiler.as_ref() {
        record_transport_profile(&profiler.stop(), profile_file_len, result.is_ok());
    }
    let error = result.as_ref().err();
    let prepare_code = error.and_then(|reason| {
        let (_, response) = reason.split_once("Mass data prepare was not READY")?;
        let code = response.split_once("code=")?.1.split(|ch: char| !ch.is_ascii_digit()).next()?;
        code.parse::<u32>().ok()
    });
    crate::diag::trace::stage("xiaomi_install_result", serde_json::json!({
        "ok": result.is_ok(), "device_prepare_code": prepare_code,
        "error": error.map(|text| crate::diag::trace::safe_text(text, 450)),
    }));
    result
}

/// 设备上的表盘 id 列表（「复写 ID 前查占用」与「同 ID 先卸载」共用）。
async fn device_watchface_ids(addr: &str) -> anyhow::Result<Vec<String>> {
    use corelib::device::xiaomi::components::resource::ResourceSystem;

    let list = with_device_system::<ResourceSystem, _, _>(addr, |sys| {
        sys.request_watchface_list()
    })
    .await?;
    let items = await_oneshot(list, "设备未返回表盘列表").await?;
    Ok(items.into_iter().map(|it| it.id).collect())
}

async fn device_quick_apps(addr: &str) -> anyhow::Result<Vec<pb::xiaomi::protocol::AppItem>> {
    use corelib::device::xiaomi::components::resource::ResourceSystem;

    let list = with_device_system::<ResourceSystem, _, _>(addr, |sys| {
        sys.request_quick_app_list()
    })
    .await?;
    await_oneshot(list, "设备未返回应用列表").await
}

/// 小米设备剩余空间（字节）。查不到（老固件 / 链路忙 / 不回包）就返回 None。
///
/// 只进诊断、不拦安装：给「手环回了 InstallFailed」留一份空间快照，
/// 否则只能靠买家描述去猜是空间满了还是包不适配。超时压到 4 秒，
/// 不能让一次设备查询把已经失败的安装再拖长。
async fn device_free_bytes(addr: &str) -> Option<u64> {
    use corelib::device::xiaomi::components::info::InfoSystem;
    let rx = with_device_system::<InfoSystem, _, _>(addr, |sys| sys.request_device_storage())
        .await
        .ok()?;
    let info = tokio::time::timeout(std::time::Duration::from_secs(4), rx)
        .await
        .ok()?
        .ok()?
        .ok()?;
    Some(info.total.saturating_sub(info.used))
}

/// 设备上若已有同 ID 表盘 → 卸载它，返回是否真的卸了。
/// 用于「重装同一个表盘」（设备判 Downgrade）与「更新表盘」两条路径。
async fn uninstall_if_exists(addr: &str, face_id: &str) -> anyhow::Result<bool> {
    let ids = device_watchface_ids(addr).await?;
    if !ids.iter().any(|x| x == face_id) {
        return Ok(false);
    }
    uninstall_xiaomi_watchface(addr, face_id).await?;
    Ok(true)
}

async fn uninstall_xiaomi_watchface(addr: &str, face_id: &str) -> anyhow::Result<()> {
    use corelib::device::xiaomi::components::watchface::WatchfaceSystem;

    let id = face_id.to_string();
    let rx = with_device_system::<WatchfaceSystem, _, _>(addr, move |sys| {
        sys.request_uninstall_watchface(&id)
    }).await?;
    await_oneshot(rx, "设备未确认卸载").await?;
    Ok(())
}

fn replacement_error(removed: bool, backup: bool, detail: &str) -> String {
    let status = if removed { "旧表盘已从手表卸载。" } else { "请在手表上确认旧表盘是否仍在。" };
    let action = if backup {
        "重连后可到作品详情点「恢复旧版到手表」，或重试安装新版。"
    } else {
        "重连后请重试安装新版。"
    };
    log::warn!("[install] 同 ID 重装中断: {detail}");
    format!("{status}{action}")
}

pub(crate) fn replacement_backup(
    app: &tauri::AppHandle,
    addr: &str,
    id: &str,
) -> Option<std::path::PathBuf> {
    let dir = archive_dir(app, addr).ok()?.join("recovery");
    latest_archive(&dir, id)
}

fn preserve_install_archive(app: &tauri::AppHandle, addr: &str, id: &str) -> Result<bool, String> {
    if replacement_backup(app, addr, id).is_some() {
        return Ok(true);
    }
    let root = archive_dir(app, addr).map_err(|e| e.to_string())?;
    if latest_archive(&root, id).is_none() {
        return Ok(false);
    }
    let (bytes, ext) = match read_archive_plain(app, addr, id) {
        Ok(archive) => archive,
        Err(e) => {
            log::warn!("[install] 本机旧表盘留档不可读: {e}");
            return Ok(false);
        }
    };
    let dir = root.join("recovery");
    let paid = paid_dir(app).map_err(|e| e.to_string())?;
    let sealed = crate::paid::seal_archive_owned(&paid, bytes).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir)
        .and_then(|_| crate::paid::atomic_write(&dir.join(format!("{id}.{ext}")), &sealed))
        .map_err(|e| format!("旧版留档保存失败，手表上的旧表盘已保留。请释放手机存储后重试（{e}）"))?;
    Ok(true)
}

pub(crate) fn read_replacement_backup(
    app: &tauri::AppHandle,
    addr: &str,
    id: &str,
) -> Result<(Vec<u8>, String), String> {
    let path = replacement_backup(app, addr, id).ok_or_else(|| "本机没有可恢复的旧版表盘".to_string())?;
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("bin").to_string();
    let raw = std::fs::read(path).map_err(|e| format!("读取旧版留档失败: {e}"))?;
    let dir = paid_dir(app).map_err(|e| e.to_string())?;
    let bytes = crate::paid::open_archive_owned(&dir, raw).map_err(|e| format!("旧版留档无法解密: {e}"))?;
    Ok((bytes, ext))
}

/// 把安装过的表盘写到本地档案（供后续「编辑已装表盘」使用）
static ARCHIVE_WRITE: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn archive_watchface(
    app: &tauri::AppHandle,
    addr: &str,
    id: &str,
    data: &[u8],
    ext: &str,
) -> anyhow::Result<()> {
    let dir = archive_dir(app, addr)?;
    std::fs::create_dir_all(&dir)?;
    let ext = if ext.is_empty() { "bin" } else { ext };
    let path = dir.join(format!("{id}.{ext}"));
    // **留档加密**（付费表盘必须不落明文）：用设备密钥派生，只有本机能解开，
    // 编辑器读取时（watchface_archive_get）在内存里解密。
    let sealed = match crate::paid::seal_archive(&paid_dir(app)?, data) {
        Ok(v) => v,
        Err(e) => {
            log::warn!("[install] 留档加密失败，放弃留档（不写明文）: {e:#}");
            return Err(e);
        }
    };
    let _guard = ARCHIVE_WRITE.lock();
    crate::paid::atomic_write(&path, &sealed)?;
    let _ = std::fs::remove_file(dir.join(format!("{id}.native")));
    crate::binface_cmd::invalidate_bin_source(&format!("archive:{addr}:{id}"));
    // Lua 表盘标记：空文件 `<id>.lua`。管理页据此把编辑入口标成「Lua 表盘」并拦住，
    // 不用为了判断去解密每个留档（列表页要快）。
    let marker = dir.join(format!("{id}.lua"));
    if crate::watchface_bin::is_lua_bin(data) {
        let _ = std::fs::write(&marker, b"");
    } else {
        let _ = std::fs::remove_file(&marker);
    }
    log::info!(
        "[install] 已留档（密文）{} 明文 {} 字节 → 密文 {} 字节",
        path.display(),
        data.len(),
        sealed.len()
    );
    Ok(())
}

/// 付费模块目录（设备密钥所在；留档加解密要用它取设备密钥）
fn paid_dir(app: &tauri::AppHandle) -> anyhow::Result<std::path::PathBuf> {
    use tauri::Manager;
    Ok(crate::paid::paid_dir(&app.path().app_data_dir()?))
}

/// 留档目录：`<app_data>/watchface_archive/<MAC>/`（MAC 里的 ':' 归一化成 '_'）
fn archive_dir(app: &tauri::AppHandle, addr: &str) -> anyhow::Result<std::path::PathBuf> {
    use tauri::Manager;
    let mac = addr
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>();
    Ok(app
        .path()
        .app_data_dir()?
        .join("watchface_archive")
        .join(mac))
}

/// 留档条目（前端用它决定设备表盘列表里哪些能直接「编辑」）
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntry {
    pub id: String,
    pub ext: String,
    pub size: u64,
    /// Lua 图层表盘：能安装、有留档，但当前编辑器渲染不了
    pub lua: bool,
}

/// 列出该设备的本地留档（= 通过本应用安装过的表盘）
#[tauri::command]
pub async fn watchface_archive_list(
    app: tauri::AppHandle,
    addr: String,
) -> Result<Vec<ArchiveEntry>, String> {
    let dir = archive_dir(&app, &addr).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Ok(out); // 目录不存在 = 没留档
    };
    let mut files = Vec::new();
    let mut lua_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
    for e in entries.flatten() {
        let p = e.path();
        if !p.is_file() {
            continue;
        }
        let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("bin")
            .to_string();
        if ext == "native" {
            continue;
        }
        if ext == "lua" {
            // Lua 表盘的标记文件，不是留档本体
            lua_ids.insert(stem.to_string());
            continue;
        }
        let size = e.metadata().map(|m| m.len()).unwrap_or(0);
        files.push((stem.to_string(), ext, size));
    }
    for (id, ext, size) in files {
        if dir.join(format!("{id}.native")).is_file() {
            continue;
        }
        let lua = lua_ids.contains(&id);
        out.push(ArchiveEntry {
            id,
            ext,
            size,
            lua,
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    log::info!("[archive] {addr} 留档 {} 个", out.len());
    Ok(out)
}

/// 留档元数据（不再把解密后的明文 .bin 经 IPC 吐给 WebView，防止被注入/调试直接导出原件）
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveData {
    pub id: String,
    pub ext: String,
    pub size: u64,
}

fn latest_archive(dir: &std::path::Path, face_id: &str) -> Option<std::path::PathBuf> {
    if dir.join(format!("{face_id}.native")).is_file() {
        return None;
    }
    std::fs::read_dir(dir).ok().into_iter().flatten().filter_map(|entry| {
        let entry = entry.ok()?;
        let path = entry.path();
        if path.file_stem().and_then(|s| s.to_str()) != Some(face_id)
            || matches!(path.extension().and_then(|s| s.to_str()), Some("lua" | "native")) {
            return None;
        }
        let meta = entry.metadata().ok()?;
        meta.is_file().then(|| (meta.modified().ok(), path))
    }).max().map(|(_, path)| path)
}

/// 在 Rust 侧解密指定设备的留档 `.bin` 字节（仅内部命令消费，不跨 IPC 暴露给 JS）。
pub(crate) fn read_archive_plain(
    app: &tauri::AppHandle,
    addr: &str,
    face_id: &str,
) -> Result<(Vec<u8>, String), String> {
    let dir = archive_dir(app, addr).map_err(|e| e.to_string())?;
    let _guard = ARCHIVE_WRITE.lock();
    let hit = latest_archive(&dir, face_id);
    let path = hit.ok_or_else(|| {
        format!("本地没有 {face_id} 的留档（该表盘不是通过本应用安装的，请用「选择 .bin 文件」打开它）")
    })?;
    let raw = std::fs::read(&path).map_err(|e| format!("读取留档失败: {e}"))?;
    let was_plain = !crate::paid::is_sealed(&raw);
    let bytes = match paid_dir(app).and_then(|d| crate::paid::open_archive_owned(&d, raw)) {
        Ok(v) => v,
        Err(e) => {
            log::warn!("[archive] 留档解密失败 {}: {e:#}", path.display());
            return Err("本地留档无法解密（通常是重装过应用）。到「我的资源」或「本地表盘安装」重装一次这个表盘，之后就能编辑了".into());
        }
    };
    if was_plain {
        match paid_dir(app).and_then(|d| crate::paid::seal_archive(&d, &bytes)) {
            Ok(sealed) => {
                if let Err(e) = crate::paid::atomic_write(&path, &sealed) {
                    log::warn!("[archive] 留档回写失败（仍是明文）{}: {e}", path.display());
                } else {
                    log::info!("[archive] 明文留档已升级为密文 {}", path.display());
                }
            }
            Err(e) => log::warn!("[archive] 留档升级加密失败（仍是明文）{}: {e:#}", path.display()),
        }
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("bin")
        .to_string();
    Ok((bytes, ext))
}

/// 批量探测留档表盘是否为「照片表盘」（Rust 内存完成解密与模型判定，不把明文送进 WebView）
#[tauri::command]
pub async fn watchface_archive_photo_flags(
    app: tauri::AppHandle,
    addr: String,
    face_ids: Vec<String>,
) -> Result<std::collections::HashMap<String, bool>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = std::collections::HashMap::new();
        for fid in face_ids {
            let is_photo = match read_archive_plain(&app, &addr, &fid) {
                Ok((bytes, _)) => crate::watchface_render::derive_model(&bytes, None)
                    .map(|m| m.photo_album)
                    .unwrap_or(false),
                Err(_) => false,
            };
            out.insert(fid, is_photo);
        }
        out
    })
    .await
    .map_err(|e| format!("探测任务失败: {e}"))
}

/// 留档表盘预览项：PNG base64 + 真实宽高。
/// 前端画廊按宽高算预览框比例，混合机型/未知型号也不会拉伸或裁切。
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivePreviewItem {
    pub png_b64: String,
    pub width: u32,
    pub height: u32,
}

/// 读某个表盘第 1 张本地相册存档（只读文件，不建目录）
fn load_first_saved_photo(
    app: &tauri::AppHandle,
    face_id: &str,
) -> Option<(Vec<u8>, u32, u32, Option<crate::watchface_render::PhotoTransform>)> {
    use base64::Engine;
    use tauri::Manager;
    let index = app
        .path()
        .app_data_dir()
        .ok()?
        .join("watchface_edit_photos")
        .join(face_id)
        .join("index.json");
    let text = std::fs::read_to_string(index).ok()?;
    let list: Vec<SavedPhoto> = serde_json::from_str(&text).ok()?;
    let first = list.into_iter().find(|p| !p.b64.trim().is_empty())?;
    let raw_b64 = first
        .b64
        .rsplit_once(',')
        .map(|(_, tail)| tail)
        .unwrap_or(first.b64.as_str())
        .trim();
    let bytes = base64::engine::general_purpose::STANDARD.decode(raw_b64).ok()?;
    let im = image::load_from_memory(&bytes).ok()?;
    let rgba = im.to_rgba8();
    let (w, h) = rgba.dimensions();
    if w == 0 || h == 0 || w > 12_000 || h > 12_000 {
        return None;
    }
    let transform = first
        .crop
        .and_then(|v| serde_json::from_value::<crate::watchface_render::PhotoTransform>(v).ok());
    Some((rgba.into_raw(), w, h, transform))
}

/// 批量提取留档表盘的内嵌预览图 PNG（base64），供管理页真机画廊展示（不传明文 .bin 给 WebView）
#[tauri::command]
pub async fn watchface_archive_previews(
    app: tauri::AppHandle,
    addr: String,
    face_ids: Vec<String>,
) -> Result<std::collections::HashMap<String, ArchivePreviewItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = std::collections::HashMap::new();
        for fid in face_ids {
            let Ok((bytes, _)) = read_archive_plain(&app, &addr, &fid) else {
                continue;
            };
            // 静态/照片表盘走头部内嵌预览；宽高优先用模型画布（非 0 时）
            let from_extract = |model: Option<&crate::watchface_render::LayerModelDoc>| {
                crate::watchface_bin::extract_preview_png_with_size(&bytes)
                    .ok()
                    .map(|(png_b64, w, h)| {
                        let (width, height) = model
                            .filter(|m| m.width > 0 && m.height > 0)
                            .map(|m| (m.width, m.height))
                            .unwrap_or((w, h));
                        ArchivePreviewItem { png_b64, width, height }
                    })
            };
            // Lua 表盘不含常规图层模型，直接提头部内嵌预览即可
            let item = if crate::watchface_bin::is_lua_bin(&bytes) {
                from_extract(None)
            } else {
                match crate::watchface_render::derive_model(&bytes, None) {
                Ok(model) => {
                    let theme = model
                        .themes
                        .iter()
                        .find(|t| t.kind == "normal")
                        .or_else(|| model.themes.first());
                    let has_sprite = theme
                        .map(|t| t.layers.iter().any(|l| l.kind == "sprite"))
                        .unwrap_or(false);
                    if has_sprite {
                        // 视频表盘的头部预览常是模板默认图（橙子/绿叶），
                        // 改为按真实图层渲染：用户底图/相框色 + 视频第 1 帧 + 真实时钟
                        match crate::watchface_render::render_preview(
                            &bytes,
                            &model,
                            theme.map(|t| t.index).unwrap_or(0),
                            &crate::watchface_render::RenderOpts::default(),
                        ) {
                            Ok((rgba, w, h)) => crate::watchface_bin::encode_png_pub(&rgba, w, h)
                                .ok()
                                .map(|png_b64| ArchivePreviewItem { png_b64, width: w, height: h })
                                .or_else(|| from_extract(Some(&model))),
                            Err(_) => from_extract(Some(&model)),
                        }
                    } else if model.photo_album {
                        // 照片表盘：用户改过壁纸时按第 1 张壁纸（含相框）+ 真实时间/日期/组件合成
                        match load_first_saved_photo(&app, &fid) {
                            Some((px, pw, ph, photo_transform)) => {
                                match crate::watchface_render::render_preview(
                                    &bytes,
                                    &model,
                                    theme.map(|t| t.index).unwrap_or(0),
                                    &crate::watchface_render::RenderOpts {
                                        photo: Some((&px, pw, ph)),
                                        photo_transform,
                                        slot_choices: None,
                                        color_group: None,
                                        overlay_only: false,
                                    },
                                ) {
                                    Ok((rgba, w, h)) => {
                                        crate::watchface_bin::encode_png_pub(&rgba, w, h)
                                            .ok()
                                            .map(|png_b64| ArchivePreviewItem { png_b64, width: w, height: h })
                                            .or_else(|| from_extract(Some(&model)))
                                    }
                                    Err(_) => from_extract(Some(&model)),
                                }
                            }
                            None => from_extract(Some(&model)),
                        }
                    } else {
                        from_extract(Some(&model))
                    }
                }
                Err(_) => from_extract(None),
                }
            };
            if let Some(item) = item {
                out.insert(fid, item);
            }
        }
        out
    })
    .await
    .map_err(|e| format!("预览提取任务失败: {e}"))
}

/// 校验并确认留档存在（返回元信息，不返明文字节）
#[tauri::command]
pub async fn watchface_archive_get(
    app: tauri::AppHandle,
    addr: String,
    face_id: String,
) -> Result<ArchiveData, String> {
    let id_out = face_id.clone();
    let (bytes, ext) = tauri::async_runtime::spawn_blocking(move || {
        read_archive_plain(&app, &addr, &face_id)
    })
    .await
    .map_err(|e| format!("读取留档任务失败: {e}"))??;
    Ok(ArchiveData {
        id: id_out,
        ext,
        size: bytes.len() as u64,
    })
}

/// 安装（路径版；桌面兼容保留）。
#[tauri::command]
pub async fn device_install(
    app: tauri::AppHandle,
    addr: String,
    path: String,
) -> Result<String, String> {
    crate::diag::trace::run("install_local", serde_json::Value::Null, async {
        crate::diag::trace::stage("open_package", serde_json::Value::Null);
        let file = std::fs::File::open(&path).map_err(|e| format!("打开文件失败: {e}"))?;
        let mut file_data = Vec::new();
        file.take(MAX_LOCAL_INSTALL_BYTES as u64 + 1).read_to_end(&mut file_data)
            .map_err(|e| format!("读取文件失败: {e}"))?;
        validate_local_install_package(&file_data)?;
        let ext = std::path::Path::new(&path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        crate::diag::set_context(
            "install",
            serde_json::json!({ "source": "local", "ext": &ext }),
        );
        install_file_bytes(&app, &addr, file_data, ext).await
    }).await
}

/// 安装（字节版）：安卓系统文件选择器返回 content:// URI，无法用文件路径打开；
/// 前端用 <input type="file"> 读取文件字节并 base64 编码后传入（安卓/桌面通用）。
///
/// `rewrite_watchface_id`：本地安装确认页勾选「复写表盘 ID」时传入的新 ID（见上面安装核心）。
#[tauri::command]
pub async fn device_install_payload(
    app: tauri::AppHandle,
    addr: String,
    data_b64: String,
    ext: String,
    rewrite_watchface_id: Option<String>,
) -> Result<String, String> {
    crate::diag::trace::run("install_local", serde_json::Value::Null, async {
        crate::diag::trace::stage("decode_package", serde_json::Value::Null);
        let bytes = decode_local_install_payload(&data_b64)?;
        crate::diag::set_context(
            "install",
            serde_json::json!({ "source": "local", "ext": &ext }),
        );
        install_file_bytes_id(&app, &addr, bytes, ext, rewrite_watchface_id)
            .await
            .map(|_| "安装完成".to_string())
    }).await
}

/// 本地安装确认页用：只看文件本身（不连设备），返回类型、表盘 ID 与大小。
/// 只做展示；真正的复写与占用检查在安装核心（`install_file_bytes_id`）里再做一遍。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPayloadProbe {
    /// watchface / quickapp / unknown
    pub kind: String,
    pub watchface_id: Option<String>,
    pub size: usize,
    /// 快应用才有的展示信息（vivo 取 manifest；小米 rpk 不填）
    pub app_name: Option<String>,
    pub app_package: Option<String>,
    pub app_version: Option<String>,
}

#[tauri::command]
pub fn local_payload_probe(data_b64: String, ext: String) -> Result<LocalPayloadProbe, String> {
    let bytes = decode_local_install_payload(&data_b64)?;
    let file_type = get_file_type(&bytes);
    // vivo 表盘也是 .rpk：先按内容认（manifest 里有 router.watchfaces），再走小米那套判型
    if ext.eq_ignore_ascii_case("rpk") && crate::vivo::is_dial_rpk(&bytes) {
        let watchface_id = crate::vivo::inspect_dial(&bytes)
            .ok()
            .map(|(id, _, _, _)| id.to_string());
        return Ok(LocalPayloadProbe {
            kind: "watchface".to_string(),
            watchface_id,
            size: bytes.len(),
            app_name: None,
            app_package: None,
            app_version: None,
        });
    }
    // vivo 快应用：同样是 rpk，靠包里的 `<包名>.vru` 认出来，再读 manifest 给确认页看
    if ext.eq_ignore_ascii_case("rpk") && crate::vivo::is_quick_app_rpk(&bytes) {
        let manifest = crate::vivo::inspect_quick_app(&bytes).ok();
        return Ok(LocalPayloadProbe {
            kind: "quickapp".to_string(),
            watchface_id: None,
            size: bytes.len(),
            app_name: manifest.as_ref().map(|m| m.name.clone()),
            app_package: manifest.as_ref().map(|m| m.package.clone()),
            app_version: manifest.as_ref().map(|m| m.version_name.clone()),
        });
    }
    let is_quickapp = ext.eq_ignore_ascii_case("rpk") || file_type == FileType::ThirdPartyApp;
    let is_watchface = if is_quickapp {
        false
    } else if file_type == FileType::Zip {
        ext.eq_ignore_ascii_case("mwz") || extract_install_watchface_bin(&bytes).is_some()
    } else {
        file_type == FileType::WatchFace
    };
    let watchface_id = if is_watchface {
        corelib::device::xiaomi::resutils::get_watchface_id(
            &bytes,
            &corelib::device::xiaomi::config::ResConfig::default(),
        )
    } else {
        None
    };
    Ok(LocalPayloadProbe {
        kind: if is_quickapp {
            "quickapp"
        } else if is_watchface {
            "watchface"
        } else {
            "unknown"
        }
        .to_string(),
        watchface_id,
        size: bytes.len(),
        app_name: None,
        app_package: None,
        app_version: None,
    })
}

// ---------- 命令：表盘管理 ----------

#[tauri::command]
pub async fn watchface_get_list(addr: String) -> Result<serde_json::Value, String> {
    use corelib::device::xiaomi::components::resource::ResourceSystem;
    if crate::vivo::is_vivo(&addr).await {
        return crate::vivo::dial_list(&addr)
            .await
            .map_err(|e| e.to_string());
    }
    let rx = with_device_system::<ResourceSystem, _, _>(&addr, |sys| {
        sys.request_watchface_list()
    })
    .await
    .map_err(|e| e.to_string())?;
    let list = await_oneshot(rx, "设备未返回表盘列表")
        .await
        .map_err(|e| e.to_string())?;
    serde_json::to_value(&list).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn watchface_set_current(
    addr: String,
    watchface_id: String,
) -> Result<(), String> {
    use corelib::device::xiaomi::components::watchface::WatchfaceSystem;
    if crate::vivo::is_vivo(&addr).await {
        return crate::vivo::set_current(&addr, &watchface_id)
            .await
            .map_err(|e| e.to_string());
    }
    let wid = watchface_id.clone();
    let rx = with_device_system::<WatchfaceSystem, _, _>(&addr, move |sys| {
        sys.request_set_watchface(&wid)
    })
    .await
    .map_err(|e| e.to_string())?;
    await_oneshot(rx, "设备未确认切换")
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn watchface_uninstall(
    addr: String,
    watchface_id: String,
) -> Result<(), String> {
    use corelib::device::xiaomi::components::watchface::WatchfaceSystem;
    if crate::vivo::is_vivo(&addr).await {
        return crate::vivo::uninstall(&addr, &watchface_id)
            .await
            .map_err(|e| e.to_string());
    }
    let wid = watchface_id.clone();
    let rx = with_device_system::<WatchfaceSystem, _, _>(&addr, move |sys| {
        sys.request_uninstall_watchface(&wid)
    })
    .await
    .map_err(|e| e.to_string())?;
    await_oneshot(rx, "设备未确认卸载")
        .await
        .map_err(|e| e.to_string())
}

/// 拉取设备上已安装的快应用列表（小米 / vivo 统一走 corelib::device::resource）
#[tauri::command]
pub async fn quickapp_get_list(addr: String) -> Result<serde_json::Value, String> {
    crate::diag::trace::run("quickapp_list", serde_json::Value::Null, async {
        crate::diag::trace::stage("device_list_request", serde_json::Value::Null);
        let list = corelib::device::resource::request_quick_app_list_json(addr)
            .await
            .map_err(|e| e.to_string())?;
        crate::diag::trace::progress("device_list_result", serde_json::json!({
            "count": list.as_array().map(Vec::len),
        }));
        Ok(list)
    }).await
}

/// 卸载快应用（集市用）：先刷新一次应用列表，再按包名让手表删除。
///
/// core 的卸载接口按包名查 ResourceComponent 的 `quick_apps` 缓存，缓存为空会报
/// 「AppInfo not found」；这里先主动拉一次列表再卸，失败也继续尝试（缓存可能本来就有）。
#[tauri::command]
pub async fn quickapp_uninstall(addr: String, package_name: String) -> Result<(), String> {
    crate::diag::trace::run("quickapp_uninstall", serde_json::json!({"package_name": crate::diag::trace::safe_text(&package_name, 160)}), async {
        crate::diag::trace::stage("refresh_device_list", serde_json::Value::Null);
        use corelib::device::xiaomi::components::resource::ResourceSystem;
        if !crate::vivo::is_vivo(&addr).await {
            if let Ok(rx) = with_device_system::<ResourceSystem, _, _>(&addr, move |sys| {
                sys.request_quick_app_list()
            })
            .await
            {
                let result = await_oneshot(rx, "设备未返回应用列表").await;
                crate::diag::trace::stage("refresh_device_list_result", serde_json::json!({
                    "ok": result.is_ok(), "count": result.as_ref().ok().map(Vec::len),
                }));
            }
        }
        crate::diag::trace::stage("device_uninstall_request", serde_json::Value::Null);
        corelib::device::thirdparty_app::uninstall(addr, package_name)
            .await
            .map_err(|e| e.to_string())
    }).await
}

// ---------- 命令：表盘编辑应用（EditRequest 两阶段 + 图片上传）----------

/// 设备上报 id 的格式（.bin 规则：槽位 = 0x08<<24 | idx，动作 = 0x09<<24 | idx）
#[derive(Debug, Clone, Copy, PartialEq)]
enum DeviceIdFormat {
    /// 8 位以内十六进制字符串，如 "09000005"
    Hex,
    /// 完整 u32 十进制字符串，如 "150994945"
    Dec,
}

fn detect_id_format(samples: &[&str]) -> DeviceIdFormat {
    for s in samples {
        let t = s.trim();
        if t.len() > 8 && t.chars().all(|c| c.is_ascii_digit()) {
            return DeviceIdFormat::Dec;
        }
    }
    DeviceIdFormat::Hex
}

fn fmt_device_id(f: DeviceIdFormat, high: u32, idx: u32) -> String {
    let v = (high << 24) | (idx & 0x00FF_FFFF);
    match f {
        DeviceIdFormat::Hex => format!("{v:08x}"),
        DeviceIdFormat::Dec => v.to_string(),
    }
}

/// 把设备 id 解析回低 24 位序号（用于格式校准：与默认候选对照）
fn parse_device_id(s: &str) -> Option<u32> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    if t.len() <= 8 && t.chars().all(|c| c.is_ascii_hexdigit()) {
        if let Ok(v) = u32::from_str_radix(t, 16) {
            return Some(v & 0x00FF_FFFF);
        }
    }
    t.parse::<u32>().ok().map(|v| v & 0x00FF_FFFF)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyEditReport {
    pub first_code: i32,
    pub can_accept_image_count: u32,
    pub slice_length: u32,
    pub uploaded: usize,
    pub image_ids: Vec<String>,
    pub final_code: i32,
    pub support_image_group: bool,
    /// 设备对壁纸上传回的 BgImageResult.code（None = 本次没传图；0 = 成功）
    pub image_code: Option<i32>,
    /// 设备回报的壁纸 md5
    pub image_md5: String,
}

/// 编辑进度事件载荷
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditProgress {
    pub phase: String, // prepare / upload / finalize / done
    pub detail: String,
    pub sent: Option<u64>,
    pub total: Option<u64>,
}

/// 设备上某表盘已有的壁纸（相册）——只能拿到 md5，拿不到图像数据
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumInfo {
    pub support_image_group: bool,
    /// 设备上报的组上限（support_max_count，0 = 未上报）
    pub max_count: u32,
    pub images: Vec<AlbumImageInfo>,
    /// 设备当前配色序号（多配色表盘：编辑页用它预选，避免一进来就默认配色1）
    pub style_color_index: Option<u32>,
    /// 设备当前样式名
    pub style: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumImageInfo {
    /// 图片 id（相册里就是 md5）
    pub id: String,
    /// 组 id / 背景图 md5
    pub bg_md5: String,
    pub pos_index: u32,
    pub size: Option<u32>,
}

/// 当前 App 版本（关于页显示用；Tauri 的 JS 全局 API 不一定带 app 模块，所以走命令）
#[tauri::command]
pub async fn app_version(app: tauri::AppHandle) -> Result<String, String> {
    Ok(app.package_info().version.to_string())
}

/// 用系统浏览器打开外部链接（App 内的「关于 / 开源许可」里的仓库、许可证等）
#[tauri::command]
pub async fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// 本地相册存档（每张照片的原始字节 + 该张自己的裁剪变换）。
/// 与 AstroBox 同款：`<app_data>/watchface_edit_photos/<表盘id>/NNNN.png` + index.json。
/// 用途：① 相册跨 App 重启保留；② 应用时按「整本相册」声明 + 全量重传（设备要求一一对应）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedPhoto {
    pub name: String,
    /// 原始图片（PNG/JPEG）的 base64
    pub b64: String,
    /// 该张的裁剪变换（前端 PhotoTransform 的 JSON，可为 null）
    #[serde(default)]
    pub crop: Option<serde_json::Value>,
}

fn photos_dir(app: &tauri::AppHandle, face_id: &str) -> anyhow::Result<std::path::PathBuf> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()?
        .join("watchface_edit_photos")
        .join(face_id);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// 读本地相册存档
#[tauri::command]
pub async fn watchface_photos_load(
    app: tauri::AppHandle,
    face_id: String,
) -> Result<Vec<SavedPhoto>, String> {
    let dir = photos_dir(&app, &face_id).map_err(|e| e.to_string())?;
    let index = dir.join("index.json");
    if !index.exists() {
        return Ok(Vec::new());
    }
    let text = std::fs::read_to_string(&index).map_err(|e| e.to_string())?;
    let list: Vec<SavedPhoto> = serde_json::from_str(&text).unwrap_or_default();
    log::info!("[photos] 载入本地相册 {} 张（{face_id}）", list.len());
    Ok(list)
}

/// 覆盖保存本地相册存档（仅写 index.json，避免同时写冗余的 NNNN.png 造成双倍存储膨胀）
#[tauri::command]
pub async fn watchface_photos_save(
    app: tauri::AppHandle,
    face_id: String,
    photos: Vec<SavedPhoto>,
) -> Result<(), String> {
    let dir = photos_dir(&app, &face_id).map_err(|e| e.to_string())?;
    // 清理历史版本留下的冗余 .png 文件
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().map(|x| x == "png").unwrap_or(false) {
                let _ = std::fs::remove_file(p);
            }
        }
    }
    let text = serde_json::to_string_pretty(&photos).map_err(|e| e.to_string())?;
    crate::paid::atomic_write(&dir.join("index.json"), text.as_bytes())
        .map_err(|e| e.to_string())?;
    log::info!("[photos] 保存本地相册 {} 张（{face_id}）", photos.len());
    Ok(())
}

/// 读设备上该表盘已存的壁纸（相册）列表：EditRequest 的差量更新需要它
/// （开发期命令：正式包界面不调用；留着是为了排查设备上报状态）
#[tauri::command]
pub async fn watchface_album_get(addr: String, face_id: String) -> Result<AlbumInfo, String> {
    crate::dev_only("读取设备相册状态")?;
    use corelib::device::xiaomi::components::resource::ResourceSystem;
    let list = with_device_system::<ResourceSystem, _, _>(&addr, |sys| {
        sys.request_watchface_list()
    })
    .await
    .map_err(|e| e.to_string())?;
    let items = await_oneshot(list, "设备未返回表盘列表")
        .await
        .map_err(|e| e.to_string())?;
    let item = items
        .iter()
        .find(|it| it.id == face_id)
        .ok_or_else(|| format!("设备上没有表盘 {face_id}"))?;
    // 诊断日志：把设备上报的原始状态打出来（容器/相册/样式），排查排版问题用
    log::info!(
        "[device] face={} style={:?} slots={:?} groups={:?} bg_list={:?} fmt={:?}",
        item.id,
        item.style,
        item.slot_item_list
            .iter()
            .map(|s| (s.slot_id.clone(), s.widget_id.clone()))
            .collect::<Vec<_>>(),
        item.image_group_list
            .as_ref()
            .map(|g| g
                .list
                .iter()
                .map(|x| (x.content_pos_index, x.bg_image.id.clone(), x.bg_image.size))
                .collect::<Vec<_>>()),
        item.background_image_list,
        item.support_image_format
    );
    Ok(album_from_item(item))
}

fn album_from_item(item: &pb::xiaomi::protocol::WatchFaceItem) -> AlbumInfo {
    let mut images = Vec::new();
    let mut max_count = 0;
    if let Some(groups) = item.image_group_list.as_ref() {
        max_count = groups.support_max_count;
        for g in &groups.list {
            images.push(AlbumImageInfo {
                // 相册里「图片 id」就是 md5（无 fg 时 group.id = bg md5）
                id: g.bg_image.id.clone(),
                bg_md5: g.bg_image.id.clone(),
                pos_index: g.content_pos_index,
                size: g.bg_image.size,
            });
        }
    }
    if images.is_empty() {
        for id in &item.background_image_list {
            if id.trim().is_empty() {
                continue;
            }
            images.push(AlbumImageInfo {
                id: id.clone(),
                bg_md5: id.clone(),
                pos_index: images.len() as u32,
                size: None,
            });
        }
    }
    AlbumInfo {
        support_image_group: item.support_image_group.unwrap_or(false),
        max_count,
        images,
        style_color_index: item.style_color_index,
        style: item.style.trim().to_string(),
    }
}

/// 应用表盘编辑：
/// 1) 有壁纸时：逐张合成画布 → 编码成设备格式（手环 10 实测 ARGB_8565_LE=3 字节/像素）
///    → 算 md5（**客户端算**，设备端会回同一 md5）
/// 2) EditRequest：一次性声明整本相册（image_group_list + order_image_list）
/// 3) 逐张上传图片（MassData WatchfaceImage=48），设备按 md5 落盘
///
/// `photo_png_b64`：单张（兼容旧前端）；`photos_png_b64`：多张（相册，按顺序）。
/// 两者都给时以 `photos_png_b64` 为准。前端已把裁剪变换烘进画布 PNG。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn watchface_apply_edit(
    app: tauri::AppHandle,
    addr: String,
    face_id: String,
    style: Option<String>,
    style_color_index: Option<u32>,
    // 可编辑容器的用户选择：模型槽位序号 → 动作序号（设备 id 格式由后端按上报样本自动映射）
    slot_choices: Option<std::collections::HashMap<u32, u32>>,
    // .bin 模型里全部槽位的默认候选：槽位序号 → 动作序号（用于把设备没上报的槽位也补上，
    // 见下面 slot_list 的注释：手环按列表顺序对应样式布局里的槽位，少发槽位会让元素错位）
    slot_defaults: Option<std::collections::HashMap<u32, u32>>,
    photo_png_b64: Option<String>,
    photos_png_b64: Option<Vec<String>>,
    // 相册模式：append（保留设备已有壁纸，追加）/ replace（清空后只留这次上传的）
    album_mode: Option<String>,
    // 清空设备相册（独立操作：deleteAll=true 且**不带任何图片**——实测带图清空时设备会拒绝保存）
    clear_album: Option<bool>,
    set_current: Option<bool>,
) -> Result<ApplyEditReport, String> {
    use corelib::device::watchface::{
        self, WatchfaceEditParams, EditImageGroup, EditSlotItem,
    };
    use corelib::device::xiaomi::components::resource::ResourceSystem;
    use tauri::Emitter;

    // 长任务开始：心跳让路（把「忙」当掉线会误报），自动重连也等它收尾
    let _busy = crate::conn::busy_guard();

    let emit = |phase: &str, detail: String, sent: Option<u64>, total: Option<u64>| {
        let _ = app.emit(
            "wf-edit-progress",
            EditProgress {
                phase: phase.to_string(),
                detail,
                sent,
                total,
            },
        );
    };

    // 0) 拉设备表盘列表，取该表盘的当前状态（style/slot_item_list/背景色/是否支持图组）
    emit("prepare", "读取设备表盘状态…".into(), None, None);
    let list = with_device_system::<ResourceSystem, _, _>(&addr, |sys| {
        sys.request_watchface_list()
    })
    .await
    .map_err(|e| e.to_string())?;
    let items = await_oneshot(list, "设备未返回表盘列表")
        .await
        .map_err(|e| e.to_string())?;
    let device_item = items
        .iter()
        .find(|it| it.id == face_id)
        .ok_or_else(|| format!("设备上没有表盘 {face_id}（请先安装后再编辑）"))?
        .clone();
    let support_group = device_item.support_image_group.unwrap_or(false);
    let style = style.or_else(|| {
        let s = device_item.style.trim();
        (!s.is_empty()).then(|| s.to_string())
    });
    let style_color_index = style_color_index.or(device_item.style_color_index);
    let background_color = {
        let c = device_item.background_color.trim();
        (!c.is_empty()).then(|| c.to_string())
    };
    // 槽位：以设备现值为底，用户选择覆盖。
    // 设备 id 格式未知 → 从上报样本推断（hex/dec），并假设上报顺序 = .bin 槽位序号；
    // 上报条目数不足时按 .bin 规则（0x08<<24|idx）构造。
    let reported = &device_item.slot_item_list;
    let fmt = detect_id_format(
        &reported.iter().map(|it| it.widget_id.as_str()).collect::<Vec<_>>(),
    );
    let mut slot_list: Vec<EditSlotItem> = reported
        .iter()
        .map(|it| EditSlotItem {
            slot_id: it.slot_id.clone(),
            widget_id: it.widget_id.clone(),
        })
        .collect();
    // 容器（可编辑组件）：**必须发全**——手环把列表顺序对应到样式布局里的槽位，
    // 少发一个槽位（实测：样式3 只发 1/3/4、漏了 0）就会让时间/日期丢坐标挤到顶部。
    // AstroBox 的做法也是「累积型」列表（样式3 的请求里仍带着样式1 用过的 slot 0）。
    // 组装顺序：设备上报的现值 → 用 .bin 模型默认候选补齐缺的槽位 → 用户覆盖。
    if let Some(defaults) = &slot_defaults {
        let mut defaults: Vec<_> = defaults.iter().collect();
        defaults.sort_unstable_by_key(|(slot, _)| *slot);
        for (slot_idx, action_idx) in defaults {
            let sid = fmt_device_id(fmt, 0x08, *slot_idx);
            if !slot_list.iter().any(|it| it.slot_id == sid) {
                slot_list.push(EditSlotItem {
                    slot_id: sid,
                    widget_id: fmt_device_id(fmt, 0x09, *action_idx),
                });
            }
        }
    }
    if let Some(choices) = &slot_choices {
        let mut choices: Vec<_> = choices.iter().collect();
        choices.sort_unstable_by_key(|(slot, _)| *slot);
        for (slot_idx, action_idx) in choices {
            let sid = fmt_device_id(fmt, 0x08, *slot_idx);
            match slot_list.iter_mut().find(|it| it.slot_id == sid) {
                Some(it) => it.widget_id = fmt_device_id(fmt, 0x09, *action_idx),
                None => {
                    slot_list.push(EditSlotItem {
                        slot_id: sid,
                        widget_id: fmt_device_id(fmt, 0x09, *action_idx),
                    });
                }
            }
        }
    }
    log::info!(
        "[edit] slot format={fmt:?} choices={slot_choices:?} -> {:?}",
        slot_list.iter().map(|i| (i.slot_id.clone(), i.widget_id.clone())).collect::<Vec<_>>()
    );

    let set_current = set_current.unwrap_or(true);

    // 设备上报的 dataList / 前景色要**原样回传**（AstroBox 的 apply 就是这么做的：
    // `dataList: t.dataList ?? []`、`foregroundColor: t.foregroundColor ?? void 0`）。
    // 留空会让设备以为表盘没有数据项，时间/日期等元素会丢布局（实测：元素挤到顶部）。
    let device_data_list: Vec<i32> = device_item.data_list.clone();
    let device_fg_hex: Option<String> = device_item.foreground_color.as_ref().and_then(|b| match b.len() {
        4 => Some(format!("#{:02x}{:02x}{:02x}", b[1], b[2], b[3])),
        3 => Some(format!("#{:02x}{:02x}{:02x}", b[0], b[1], b[2])),
        _ => None,
    });
    log::info!(
        "[edit] 设备上报 data_list={device_data_list:?} fg={device_fg_hex:?} bg={background_color:?}"
    );

    // 1) 逐张：把画布编码成设备要的像素格式并算 md5（**客户端**算，设备端会回同一 md5）。
    //    设备要求「先声明整本相册（EditRequest）→ 再逐张传图」。
    let mut photo_b64s: Vec<String> = photos_png_b64
        .clone()
        .unwrap_or_default()
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect();
    if photo_b64s.is_empty() {
        if let Some(single) = photo_png_b64.clone().filter(|s| !s.is_empty()) {
            photo_b64s.push(single);
        }
    }
    let fmt = device_item.support_image_format.unwrap_or(7);
    let mut encoded_photos: Vec<(Vec<u8>, String)> = Vec::new();
    for (i, b64) in photo_b64s.iter().enumerate() {
        use base64::Engine as _;
        let png = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| format!("壁纸 #{i} 数据解码失败: {e}"))?;
        let encoded = if fmt == 6 {
            log::info!("[edit] 设备要求 PNG(6)，原样上传 {} 字节", png.len());
            png
        } else {
            // 旧版本存下的相册里可能有未缩过的手机原图（新选图已缩到 2560）：
            // 解码前先挡超大图，否则一张 4000 万像素就 ~160MB，低内存手机上会被系统杀掉。
            let dims = image::ImageReader::new(std::io::Cursor::new(&png))
                .with_guessed_format()
                .map_err(|e| format!("壁纸 #{i} 解析失败: {e}"))?
                .into_dimensions()
                .map_err(|e| format!("壁纸 #{i} 解析失败: {e}"))?;
            if dims.0 as u64 * dims.1 as u64 > 24_000_000 {
                return Err(format!("壁纸 #{i} 分辨率太高，请换一张照片"));
            }
            let img =
                image::load_from_memory(&png).map_err(|e| format!("壁纸 #{i} PNG 解析失败: {e}"))?;
            let rgba = img.to_rgba8();
            let (w, h) = (rgba.width(), rgba.height());
            let bytes = crate::watchface_imgcodec::encode_canvas(rgba.as_raw(), w, h, fmt)
                .map_err(|e| e.to_string())?;
            log::info!(
                "[edit] encoded photo #{i}: {w}x{h} format={fmt} bytes={}",
                bytes.len()
            );
            bytes
        };
        let md5 = crate::watchface_imgcodec::md5_hex(&encoded);
        log::info!("[edit] photo #{i} md5={md5}");
        encoded_photos.push((encoded, md5));
    }

    // 相册现状：设备已有壁纸（md5 列表）——追加模式下要一起写进 order_image_list
    let album_before = album_from_item(&device_item);
    let album_mode = album_mode.unwrap_or_else(|| "append".to_string());
    let replace_all = album_mode == "replace";
    log::info!(
        "[edit] album mode={album_mode} 已有 {} 张 {:?}",
        album_before.images.len(),
        album_before.images.iter().map(|i| i.id.clone()).collect::<Vec<_>>()
    );

    // 2) EditRequest：一次性声明整本相册（图组 + 顺序表）
    emit("prepare", "发送编辑请求…".into(), None, None);
    let mut params = WatchfaceEditParams {
        id: face_id.clone(),
        set_current,
        background_color,
        style: style.clone().unwrap_or_default(),
        style_color_index,
        slot_item_list: slot_list,
        data_list: device_data_list.clone(),
        foreground_color: device_fg_hex.clone(),
        ..Default::default()
    };
    let mut order: Vec<String> = Vec::new();
    if clear_album.unwrap_or(false) {
        // AstroBox 的 `deleteAllImages` 只在「照片列表为空」时为 true：清空 = 一次独立的空请求
        params.delete_all_images = Some(true);
        log::info!("[edit] 清空设备相册（deleteAll=true，不带图片）");
    } else if !encoded_photos.is_empty() {
        // 相册声明规则（2026-10-06 真机结论）：
        //  ① **不能把相册缩小**：手环记着「当前正在看的照片位置」，位置越界时表盘元素会
        //     被挤到顶部（实测：声明 1、2 号位而缺 0 号位 / 相册从 5 张缩到 2 张，都会错位）。
        //     所以默认把设备已有壁纸原样带上（md5+size），新图追加在后。
        //  ② content_pos_index 从 0 连续编号，order_image_list 与 image_group_list 同长同内容
        //     （AstroBox 5 张时：photos=5 image_groups=5 order_list=5）。
        //  ③ 只上传新图（设备按 md5 去重，已有图不必重传）。
        params.delete_all_images = Some(replace_all);
        // 已有壁纸要带上「真实字节数」——设备上报的 size 是空的（None），
        // 之前填 0 会让整次请求的图片保存全部失败（IMAGE_SAVE_FAILED，实测 13:50/13:58）。
        // 同一表盘的图片都是整画布同格式，字节数相同 → 直接用本次编码出的长度。
        // ★ 声明 + 上传 = 同一批（本地相册的全部照片）。
        //   实测：声明了但没上传的图组会让整次保存失败（IMAGE_SAVE_FAILED）——
        //   设备要求「每个声明的图组都要有对应上传」，AstroBox 也是每次都把整本存档重传一遍。
        // ★ content_pos_index 恒为 0：它是「相册里第几个照片容器」而不是第几张照片。
        //   本表盘只有一个照片容器，AstroBox 的 7 张全填 0（设备上报的图组也全是 0）；
        //   之前填 0,1,2…（越界）会让表盘元素丢坐标挤到顶部——这就是错位的真正原因。
        for (encoded, md5) in encoded_photos.iter() {
            if support_group {
                params.image_groups.push(EditImageGroup {
                    id: md5.clone(),
                    content_pos_index: 0,
                    bg_image: md5.clone(),
                    bg_image_size: encoded.len() as u32,
                    fg_image: None,
                    fg_image_size: None,
                });
            } else {
                params.background_image_list.push(md5.clone());
                params
                    .background_image_size_list
                    .push(encoded.len() as u32);
            }
            order.push(md5.clone());
        }
        params.order_image_list = order.clone();
        log::info!(
            "[edit] 相册声明+上传 {} 张（设备上原有 {} 张，本次不保留）",
            order.len(),
            album_before.images.len()
        );
    }
    let first = watchface::edit_watchface(addr.clone(), params)
        .await
        .map_err(|e| format!("{e:#}"))?;
    log::info!(
        "[edit] response: code={} can_accept={} slice={} (support_group={}) order={:?}",
        first.code,
        first.can_accept_image_count,
        first.expected_slice_length,
        support_group,
        order
    );

    // 3) 逐张传图（分片长度取 EditResponse.expected_slice_length，0 时由 core 兜底 4096）
    let mut image_ids: Vec<String> = Vec::new();
    let mut image_code: Option<i32> = None;
    let mut image_md5 = String::new();
    let n_photos = encoded_photos.len();
    for (idx, (encoded, md5)) in encoded_photos.into_iter().enumerate() {
        let total = encoded.len() as u64;
        emit(
            "upload",
            if n_photos > 1 {
                format!("上传壁纸 {}/{}（{} KB）…", idx + 1, n_photos, total / 1024)
            } else {
                format!("上传壁纸（{} KB）…", total / 1024)
            },
            Some(0),
            Some(total),
        );
        let app2 = app.clone();
        let result = watchface::transfer_watchface_image(
            addr.clone(),
            encoded,
            first.expected_slice_length as usize,
            Some(Arc::new(move |d| {
                let _ = app2.emit(
                    "wf-edit-progress",
                    EditProgress {
                        phase: "upload".into(),
                        detail: if n_photos > 1 {
                            format!("壁纸 {}/{} 传输中", idx + 1, n_photos)
                        } else {
                            "壁纸传输中".into()
                        },
                        // progress 是 0.0~1.0；total_parts/current_part_num 是分片序号
                        sent: Some((d.progress * 1000.0) as u64),
                        total: Some(1000),
                    },
                );
            })),
        )
        .await
        .map_err(|e| format!("{e:#}"))?;
        log::info!(
            "[edit] bg image #{idx} result: code={} id={} md5={} (声明 md5={})",
            result.code,
            result.id,
            result.background_image,
            md5
        );
        image_code = Some(result.code);
        if !result.background_image.is_empty() {
            image_md5 = result.background_image.clone();
        }
        if result.code == 0 {
            image_ids.push(if result.background_image.trim().is_empty() {
                md5.clone()
            } else {
                result.background_image.clone()
            });
        }
    }

    emit("done", "应用完成".into(), None, None);

    Ok(ApplyEditReport {
        first_code: first.code,
        can_accept_image_count: first.can_accept_image_count,
        slice_length: first.expected_slice_length,
        uploaded: image_ids.len(),
        image_ids,
        final_code: first.code,
        support_image_group: support_group,
        image_code,
        image_md5,
    })
}

// ---------------------------------------------------------------- 安装后同步预览组件槽位

/// 预览页里用户选中的一个组件：`slot_index` 是预览卡片序号，`variant_index` 是候选序号。
/// `slot_key` / `slot_name` 预留给后续按稳定 key 匹配（当前按序号 + 顺序兜底）。
#[derive(Debug, Clone, serde::Deserialize)]
pub struct SlotPick {
    pub slot_index: usize,
    #[serde(default)]
    #[allow(dead_code)]
    pub slot_key: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    pub slot_name: Option<String>,
    pub variant_index: usize,
    #[serde(default)]
    pub variant_name: Option<String>,
    /// 该槽位全部候选名称（按预览顺序）。视频表盘拆模板后预览槽位编号会与
    /// 成品 `.bin` 的槽位序号错位，用名称集合匹配可以免疫这类偏移。
    #[serde(default)]
    pub variant_names: Option<Vec<String>>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct SlotSyncResult {
    pub synced: bool,
    pub skipped: bool,
    pub verified: bool,
    pub face_id: String,
    pub applied_count: usize,
    pub reason: Option<String>,
}

fn normalized_variant_name(name: &str) -> &str {
    match name.trim() {
        "无" | "隐藏" | "无组件" => "隐藏",
        name => name,
    }
}

fn slot_action_names<'a>(
    model: &'a crate::watchface_render::LayerModelDoc,
    slot: &crate::watchface_render::SlotModel,
) -> Vec<&'a str> {
    slot.actions.iter().map(|id| {
        model.actions.iter().find(|a| a.index == *id)
            .map(|a| normalized_variant_name(&a.name))
            .unwrap_or_default()
    }).collect()
}

fn variant_name_score(names: &[&str], wanted: &[&str], selected: &str) -> usize {
    if selected.is_empty() || !names.contains(&selected) {
        return 0;
    }
    if names == wanted || names.iter().rev().eq(wanted) {
        return 2 + names.len() * 4;
    }
    1 + names.iter().filter(|n| !n.is_empty() && wanted.contains(n)).count()
}

/// Match within the active layout. A slot number breaks name ties, while a
/// unique match by names handles templates whose slot numbers changed on export.
pub fn resolve_slot_sync_plan(
    model: &crate::watchface_render::LayerModelDoc,
    picks: &[SlotPick],
) -> (HashMap<u32, u32>, HashMap<u32, u32>) {
    let defaults = model.slots.iter()
        .filter_map(|s| s.actions.first().map(|first| (s.index, *first)))
        .collect();
    let theme = model.themes.iter().find(|t| t.kind == "normal");
    let mut seen = std::collections::HashSet::new();
    let mut slots: Vec<_> = theme.into_iter().flat_map(|t| {
        // 视频预览按布局记录槽位，导出后的槽位序号可能重新编号。
        t.layers.iter().filter(|layer| layer.kind == "slot").map(|layer| layer.r)
            .chain(t.slots.iter().copied())
    })
        .filter(|idx| seen.insert(*idx))
        .filter_map(|idx| model.slots.iter().find(|s| s.index == idx))
        .filter(|s| s.actions.len() > 1)
        .collect();
    if slots.is_empty() {
        slots.extend(model.slots.iter().filter(|s| s.actions.len() > 1));
    }

    let mut choices = HashMap::new();
    for (order, pick) in picks.iter().enumerate() {
        let selected = pick.variant_name.as_deref().map(normalized_variant_name).unwrap_or_default();
        let wanted: Vec<_> = pick.variant_names.iter().flatten()
            .map(|n| normalized_variant_name(n)).collect();
        let mut best = None;
        let mut tied = false;
        for (position, slot) in slots.iter().copied().enumerate().filter(|(_, s)| !choices.contains_key(&s.index)) {
            let same_index = slot.index as usize == pick.slot_index;
            let names = slot_action_names(model, slot);
            let score = variant_name_score(&names, &wanted, selected);
            if score == 0 && !(selected.is_empty() && same_index) {
                continue;
            }
            let rank = (score, same_index, picks.len() == slots.len() && position == order);
            match best {
                Some((previous, _, _)) if previous == rank => tied = true,
                Some((previous, _, _)) if previous > rank => {}
                _ => {
                    best = Some((rank, slot, names));
                    tied = false;
                }
            }
        }
        if tied {
            continue;
        }

        // Old unnamed records can use ordinal matching when the original slot ID is absent.
        let target = best.map(|(_, slot, names)| (slot, names)).or_else(|| {
            let slot = slots.get(order)?;
            (selected.is_empty() && wanted.is_empty() && !choices.contains_key(&slot.index))
                .then(|| (*slot, Vec::new()))
        });
        let Some((slot, names)) = target else { continue };

        let position = if selected.is_empty() || names == wanted {
            Some(pick.variant_index)
        } else if names.iter().rev().eq(&wanted) {
            // Some AWOS exports reverse the whole list, including duplicate names.
            names.len().checked_sub(1).and_then(|last| last.checked_sub(pick.variant_index))
        } else {
            let mut matches = names.iter().enumerate().filter(|(_, name)| **name == selected);
            matches.next().filter(|_| matches.next().is_none()).map(|(i, _)| i)
        };
        if let Some(action) = position.and_then(|index| slot.actions.get(index)) {
            choices.insert(slot.index, *action);
        }
    }
    (choices, defaults)
}

async fn verify_synced_slots(addr: &str, face_id: &str, choices: &HashMap<u32, u32>) -> Option<bool> {
    use corelib::device::xiaomi::components::resource::ResourceSystem;

    let items = tokio::time::timeout(std::time::Duration::from_secs(3), async {
        let list = with_device_system::<ResourceSystem, _, _>(addr, |sys| sys.request_watchface_list()).await?;
        await_oneshot(list, "设备未返回表盘列表").await
    }).await.ok()?.ok()?;
    let face = items.iter().find(|it| it.id == face_id)?;
    let mut reported = 0;
    for (slot, action) in choices {
        let Some(widget) = face.slot_item_list.iter().find(|item| parse_device_id(&item.slot_id) == Some(*slot)) else {
            continue;
        };
        let Some(actual) = parse_device_id(&widget.widget_id) else { continue };
        if actual != *action {
            return Some(false);
        }
        reported += 1;
    }
    (reported == choices.len()).then_some(true)
}

/// 安装完成后，把预览页里用户选好的组件槽位同步到设备。
///
/// 设计原则：**零风险降级**。任何读取 / 解析 / 下发失败都返回
/// `Ok(SlotSyncResult { synced: false, .. })`，绝不把已经成功的安装误判成失败。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn watchface_sync_slots(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    slot_picks: Vec<SlotPick>,
    depth_build_id: Option<String>,
    depth_project_id: Option<String>,
    video_project_id: Option<String>,
    video_job_id: Option<String>,
    face_id: Option<String>,
) -> Result<SlotSyncResult, String> {
    let face_fallback = face_id.clone().unwrap_or_default();
    if slot_picks.is_empty() {
        return Ok(SlotSyncResult {
            synced: false,
            skipped: true,
            verified: false,
            face_id: face_fallback,
            applied_count: 0,
            reason: None,
        });
    }

    // 1) 读成品明文 .bin：生成缓存优先，其次本地作品 / 视频项目
    let bytes = if let Some(id) = depth_build_id.as_deref().filter(|s| !s.trim().is_empty()) {
        crate::depth::read_depth_build_bin(id)
    } else if let Some(id) = depth_project_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        crate::depth::read_depth_project_bin(state.inner(), id)
    } else if let Some(id) = video_project_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        crate::video::read_video_job_bin(state.inner(), id, video_job_id.as_deref())
    } else {
        Err("缺少成品来源，无法同步组件".to_string())
    };
    let bytes = match bytes {
        Ok(bytes) => bytes,
        Err(err) => {
            log::warn!("[sync-slots] 读取成品失败（已忽略）: {err}");
            return Ok(SlotSyncResult {
                synced: false,
                skipped: false,
                verified: false,
                face_id: face_fallback,
                applied_count: 0,
                reason: Some(err),
            });
        }
    };

    // 2) 解析图层模型（解析是大头，放阻塞线程池）
    let model = match tauri::async_runtime::spawn_blocking(move || {
        crate::watchface_render::derive_model(&bytes, None)
    })
    .await
    {
        Ok(Ok(model)) => model,
        Ok(Err(err)) => {
            let reason = format!("成品解析失败: {err:#}");
            log::warn!("[sync-slots] {reason}（已忽略）");
            return Ok(SlotSyncResult {
                synced: false,
                skipped: false,
                verified: false,
                face_id: face_fallback,
                applied_count: 0,
                reason: Some(reason),
            });
        }
        Err(err) => {
            let reason = format!("成品解析任务失败: {err}");
            log::warn!("[sync-slots] {reason}（已忽略）");
            return Ok(SlotSyncResult {
                synced: false,
                skipped: false,
                verified: false,
                face_id: face_fallback,
                applied_count: 0,
                reason: Some(reason),
            });
        }
    };

    // 3) 目标表盘：**永远优先成品 `.bin` 解析出的真实 ID**。视频表盘每次打包都会
    //    生成新的随机 pkgName，前端缓存的 target?.watchface_id 可能还是上一支表盘的旧值；
    //    用它下发会把组件改到别的表盘上。只有模型里确实没有 ID 时才退回入参。
    let model_face_id = model.watchface_id.trim();
    let target_face_id = if model_face_id.is_empty() {
        face_id
            .as_deref()
            .map(str::trim)
            .unwrap_or_default()
            .to_string()
    } else {
        model_face_id.to_string()
    };
    if target_face_id.is_empty() {
        return Ok(SlotSyncResult {
            synced: false,
            skipped: false,
            verified: false,
            face_id: target_face_id,
            applied_count: 0,
            reason: Some("未能识别表盘 ID".into()),
        });
    }

    // 4) 把预览选择翻译成槽位表；没有可下发的选择就静默跳过
    let (slot_choices, slot_defaults) = resolve_slot_sync_plan(&model, &slot_picks);
    let model_slots: Vec<(u32, usize)> = model
        .slots
        .iter()
        .map(|s| (s.index, s.actions.len()))
        .collect();
    log::info!(
        "[sync-slots] face_id={} model_slots={:?} picks_len={} -> choices={:?}",
        target_face_id,
        model_slots,
        slot_picks.len(),
        slot_choices
    );
    if slot_choices.is_empty() {
        return Ok(SlotSyncResult {
            synced: false,
            skipped: true,
            verified: false,
            face_id: target_face_id,
            applied_count: 0,
            reason: Some("成品中找不到所选组件".into()),
        });
    }

    // 5) 复用现有编辑通道下发；设备未上报 / 刚装完表盘列表还没刷新等失败
    //    先等 900ms 自动重试一次，仍失败才降级返回，绝不影响已经成功的安装结果。
    let mut last_err = String::new();
    for attempt in 0..2 {
        match watchface_apply_edit(
            app.clone(),
            addr.clone(),
            target_face_id.clone(),
            None,
            None,
            Some(slot_choices.clone()),
            Some(slot_defaults.clone()),
            None,
            None,
            None,
            None,
            Some(true),
        )
        .await
        {
            Ok(report) if report.final_code == 0 => {
                let verified = verify_synced_slots(&addr, &target_face_id, &slot_choices).await;
                if verified != Some(false) {
                    let complete = slot_choices.len() == slot_picks.len();
                    return Ok(SlotSyncResult {
                        synced: complete,
                        skipped: false,
                        verified: verified == Some(true),
                        face_id: target_face_id,
                        applied_count: slot_choices.len(),
                        reason: (!complete).then(|| "成品中找不到部分所选组件".into()),
                    });
                }
                last_err = "手表回读的组件与选择不一致".into();
            }
            Ok(report) => last_err = format!("手表拒绝应用组件（{}）", report.final_code),
            Err(err) => last_err = err,
        }
        if attempt == 0 {
            log::warn!("[sync-slots] 表盘 {target_face_id} 首次下发失败: {last_err}");
            tokio::time::sleep(std::time::Duration::from_millis(900)).await;
        }
    }

    log::warn!("[sync-slots] 表盘 {target_face_id} 组件同步失败（已忽略，不影响安装结果）: {last_err}");
    Ok(SlotSyncResult {
        synced: false,
        skipped: false,
        verified: false,
        face_id: target_face_id,
        applied_count: 0,
        reason: Some(last_err),
    })
}

// ---------------------------------------------------------------- 安装前识别（型号防呆）

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinInfoLite {
    pub name: String,
    pub watchface_id: String,
    pub style_count: usize,
    /// 画布尺寸（= 表盘适配的屏幕）；认不出为 None
    pub canvas: Option<(u32, u32)>,
    /// Lua 图层表盘（能装，但编辑器渲染不了）
    pub lua: bool,
}

/// 轻量识别 .bin：表盘名 / id / **画布尺寸**。
/// 安装前用它做「型号防呆」：文件画布 ≠ 本机屏幕就直接阻断
/// （例如小米手环 10 Pro（336×480）不能装手环 10（212×520）或红米手表 5（432×514）的表盘）。
#[tauri::command]
pub async fn bin_inspect_info(data_b64: String) -> Result<BinInfoLite, String> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_b64.trim())
        .map_err(|e| format!("文件字节不是合法 base64: {e}"))?;
    let h = crate::watchface_bin::parse_header(&bytes).map_err(|e| e.to_string())?;
    let canvas = canvas_of(&bytes, &h);
    Ok(BinInfoLite {
        name: h.name,
        watchface_id: h.watchface_id,
        style_count: h.style_count,
        canvas,
        lua: crate::watchface_bin::is_lua_bin(&bytes),
    })
}

/// 画布尺寸：优先「样式头 back_image_id 指向的图」，其次内嵌预览图，最后取面积最大的图。
/// 与服务端 `server/src/bin_inspect.rs` 的 `canvas_of` 同判据。
///
/// EasyFace/Lua 包的 `backImageId` 是 0，0xA8 后面是 Lua 资源表而不是官方块表，
/// 前两步会失配；它的预览图恰好就是画布尺寸，用预览兜底。
fn canvas_of(d: &[u8], h: &crate::watchface_bin::BinHeader) -> Option<(u32, u32)> {
    use crate::watchface_bin::{block_records, parse_image_head, walk_styles};
    let styles = walk_styles(d, h).ok()?;

    let known_canvas = |w: u32, h2: u32| {
        matches!(
            (w, h2),
            (212, 520)
                | (192, 490)
                | (336, 480)
                | (432, 514)
                | (464, 464)
                | (466, 466)
                | (480, 480)
                | (390, 450)
                | (320, 385)
                | (410, 502)
                | (280, 456)
        )
    };

    for (_, s) in &styles {
        let low = s.back_image_id & 0x00FF_FFFF;
        let hi = (s.back_image_id >> 24) & 0x7F;
        if (hi == 0x02 || hi == 0x82) && low != 0 {
            for bt in &s.blocks {
                if bt.index != 2 && bt.index != 3 {
                    continue;
                }
                for r in block_records(d, bt.count, bt.offset) {
                    if r.idx as u32 == low {
                        if let Ok(head) = parse_image_head(d, r.data_offset as usize) {
                            let (w, h2) = (head.width as u32, head.height as u32);
                            if w > 0 && h2 > 0 && w <= 2048 && h2 <= 2048 {
                                return Some((w, h2));
                            }
                        }
                    }
                }
            }
        }
    }
    // 内嵌预览兜底：尺寸正好是已知屏幕时直接认；官方缩略预览（134×328）按比例还原
    let mut previews = vec![h.preview_offset as usize];
    for (_, s) in &styles {
        previews.push(s.preview_offset as usize);
    }
    for &off in &previews {
        if off == 0 {
            continue;
        }
        if let Ok(head) = parse_image_head(d, off) {
            let (w, h2) = (head.width as u32, head.height as u32);
            if known_canvas(w, h2) {
                return Some((w, h2));
            }
        }
    }
    // 缩略预览：比例能唯一对上某个已知屏幕时才还原（没有背景层的官方包只能靠这一步）
    for &off in &previews {
        if off == 0 {
            continue;
        }
        if let Ok(head) = parse_image_head(d, off) {
            if let Some(canvas) =
                canvas_from_preview_ratio(head.width as u32, head.height as u32)
            {
                return Some(canvas);
            }
        }
    }
    // 退化：取面积最大的图
    let mut best = None;
    let mut best_area = 0u64;
    for (_, s) in &styles {
        for bt in &s.blocks {
            if bt.index != 2 && bt.index != 3 {
                continue;
            }
            for r in block_records(d, bt.count, bt.offset) {
                if let Ok(head) = parse_image_head(d, r.data_offset as usize) {
                    let (w, h2) = (head.width as u32, head.height as u32);
                    if w == 0 || h2 == 0 || w > 2048 || h2 > 2048 {
                        continue;
                    }
                    let area = w as u64 * h2 as u64;
                    if area > best_area {
                        best_area = area;
                        best = Some((w, h2));
                    }
                }
            }
        }
    }
    best
}

/// 缩略预览 → 真实画布：比例不变（212×520 的预览给 134×328），按纵横比反推。
/// 与服务端 `bin_inspect::canvas_from_preview_ratio` 同一套判据：
/// 只认集市支持的四种画布，且恰好命中唯一一个才算数（方形屏 1:1 分不出来就不猜）。
fn canvas_from_preview_ratio(w: u32, h: u32) -> Option<(u32, u32)> {
    if w == 0 || h == 0 {
        return None;
    }
    let ratio = w as f64 / h as f64;
    let mut hit: Option<(u32, u32)> = None;
    for (cw, ch) in [(212u32, 520u32), (192, 490), (336, 480), (432, 514)] {
        if cw < w || ch < h {
            continue;
        }
        let canvas_ratio = cw as f64 / ch as f64;
        if (ratio - canvas_ratio).abs() / canvas_ratio <= 0.005 {
            if hit.is_some() {
                return None;
            }
            hit = Some((cw, ch));
        }
    }
    hit
}

#[cfg(test)]
mod rpk_tests {
    use super::{extract_install_watchface_bin, rpk_package_name, validate_local_install_package};
    use std::io::Write;
    /// 造一个最小 rpk（zip）：entry_name 写入 manifest 内容
    fn make_rpk(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut writer = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
            let opts = zip::write::FileOptions::default();
            for (name, body) in entries {
                writer.start_file(*name, opts).unwrap();
                writer.write_all(body.as_bytes()).unwrap();
            }
            writer.finish().unwrap();
        }
        buf
    }

    #[test]
    fn local_zip_rejects_oversized_declared_bin_before_reading_it() {
        let mut archive = make_rpk(&[("dial.bin", "small valid entry")]);
        validate_local_install_package(&archive).unwrap();
        assert_eq!(extract_install_watchface_bin(&archive).unwrap(), b"small valid entry");
        let central = archive.windows(4).position(|word| word == b"PK\x01\x02").unwrap();
        archive[central + 24..central + 28].copy_from_slice(&(70u32 * 1024 * 1024).to_le_bytes());
        assert!(validate_local_install_package(&archive).is_err());
        assert!(extract_install_watchface_bin(&archive).is_none());
    }

    #[test]
    fn reads_package_from_root_manifest() {
        let data = make_rpk(&[(
            "manifest.json",
            r#"{"package":"com.wristry.demo","versionName":"1.0","versionCode":1}"#,
        )]);
        assert_eq!(rpk_package_name(&data).as_deref(), Some("com.wristry.demo"));
    }

    #[test]
    fn prefers_root_manifest_and_ignores_bom() {
        let data = make_rpk(&[
            ("assets/manifest.json", r#"{"package":"com.nested.app"}"#),
            ("manifest.json", "\u{feff}{\"package\":\"com.root.app\"}"),
        ]);
        assert_eq!(rpk_package_name(&data).as_deref(), Some("com.root.app"));
    }

    #[test]
    fn missing_package_yields_none() {
        let data = make_rpk(&[("manifest.json", r#"{"name":"no-package"}"#)]);
        assert_eq!(rpk_package_name(&data), None);
        assert_eq!(rpk_package_name(b"not a zip"), None);
    }
}

#[cfg(test)]
mod canvas_ratio_tests {
    use super::canvas_from_preview_ratio;

    /// 缩略预览按比例还原画布（与服务端同一套用例）
    #[test]
    fn thumbnail_preview_maps_to_canvas() {
        assert_eq!(canvas_from_preview_ratio(134, 328), Some((212, 520)));
        assert_eq!(canvas_from_preview_ratio(230, 328), Some((336, 480)));
        assert_eq!(canvas_from_preview_ratio(122, 310), Some((192, 490)));
        assert_eq!(canvas_from_preview_ratio(300, 300), None);
        assert_eq!(canvas_from_preview_ratio(164, 198), None);
        assert_eq!(canvas_from_preview_ratio(0, 0), None);
    }
}

#[cfg(test)]
mod watchface_id_tests {
    use super::valid_watchface_id;

    /// 与 AstroBox `is_valid_watchface_id_str` 同一条规则：9 或 12 位 ASCII 字母数字
    #[test]
    fn accepts_9_or_12_alnum_only() {
        assert!(valid_watchface_id("123456789"));
        assert!(valid_watchface_id("156700567401"));
        assert!(valid_watchface_id("AbCdEf123456"));
        assert!(!valid_watchface_id(""));
        assert!(!valid_watchface_id("12345678"));
        assert!(!valid_watchface_id("1234567890"));
        assert!(!valid_watchface_id("1567005674011"));
        assert!(!valid_watchface_id("15670056740!"));
    }

    /// 复写走的是 corelib 的实现（bin 头 0x28 起、9/12 位），这里验证真的改到了字节上
    #[test]
    fn rewrite_patches_bin_header() {
        let mut data = vec![0u8; 200];
        data[..4].copy_from_slice(&[0x5A, 0xA5, 0x34, 0x12]);
        data[40..52].copy_from_slice(b"156700567401");
        let cfg = corelib::device::xiaomi::config::ResConfig::default();
        corelib::device::xiaomi::resutils::set_watchface_id_vec(
            &mut data,
            &cfg,
            "987654321012",
        )
        .unwrap();
        let got = corelib::device::xiaomi::resutils::get_watchface_id(&data, &cfg);
        assert_eq!(got.as_deref(), Some("987654321012"));
        assert_eq!(&data[40..52], b"987654321012");
    }
}

#[cfg(test)]
mod sync_slots_tests {
    use super::{resolve_slot_sync_plan, SlotPick};
    use std::collections::HashMap;
    use crate::watchface_render::{
        ActionModel, LayerModelDoc, SlotModel, ThemeModelV2,
    };

    fn pick(slot_index: usize, variant_index: usize) -> SlotPick {
        SlotPick {
            slot_index,
            slot_key: None,
            slot_name: None,
            variant_index,
            variant_name: None,
            variant_names: None,
        }
    }

    fn slot(index: u32, actions: Vec<u32>) -> SlotModel {
        SlotModel { index, actions }
    }

    fn action(index: u32, name: &str) -> ActionModel {
        ActionModel {
            index,
            name: name.to_string(),
            width: 100,
            height: 40,
            flex_row: false,
            gap: 0,
            preview_image: None,
            items: Vec::new(),
        }
    }

    fn normal_theme(slots: Vec<u32>) -> ThemeModelV2 {
        ThemeModelV2 {
            index: 0,
            name: "样式1".to_string(),
            kind: "normal".to_string(),
            bg_image: None,
            bg_color: None,
            layers: Vec::new(),
            preview_png_base64: None,
            slots,
            color_groups: Vec::new(),
        }
    }

    fn model(
        slots: Vec<SlotModel>,
        themes: Vec<ThemeModelV2>,
        actions: Vec<ActionModel>,
    ) -> LayerModelDoc {
        LayerModelDoc {
            watchface_id: "156700567401".to_string(),
            name: "测试表盘".to_string(),
            width: 212,
            height: 520,
            themes,
            arrays: Vec::new(),
            slots,
            actions,
            data_items: Vec::new(),
            color_groups: Vec::new(),
            photo_album: false,
            screen: crate::watchface_edit::screen_info_for_size(212, 520),
            device_screen: None,
        }
    }

    /// 直接按 .bin 槽位序号命中，并且默认映射覆盖所有有候选的槽位
    #[test]
    fn maps_slot_index_and_fills_all_defaults() {
        let m = model(
            vec![
                slot(0, vec![10, 11, 12]),
                slot(1, vec![20]),
                slot(2, Vec::new()),
            ],
            vec![normal_theme(vec![0, 1])],
            Vec::new(),
        );
        let (choices, defaults) = resolve_slot_sync_plan(&m, &[pick(0, 2)]);

        assert_eq!(choices.len(), 1);
        assert_eq!(choices.get(&0), Some(&12));
        // 空候选槽位不产生默认值，其余全量补齐
        assert_eq!(defaults.len(), 2);
        assert_eq!(defaults.get(&0), Some(&10));
        assert_eq!(defaults.get(&1), Some(&20));
        assert!(!defaults.contains_key(&2));
    }

    /// 显式选择默认项也要下发，才能覆盖设备之前应用的变体。
    #[test]
    fn default_picks_restore_first_variants() {
        let m = model(
            vec![slot(0, vec![10, 11]), slot(1, vec![20, 21])],
            vec![normal_theme(vec![0, 1])],
            Vec::new(),
        );
        let (choices, defaults) = resolve_slot_sync_plan(&m, &[pick(0, 0), pick(1, 0)]);

        assert_eq!(choices, defaults);
        assert_eq!(defaults.len(), 2);
    }

    /// 预览卡片序号 ≠ .bin 槽位序号：按亮屏样式多变体槽位顺序兜底；
    /// 候选序号越界时再用 variant_name 在候选动作里精确匹配。
    #[test]
    fn falls_back_by_theme_order_and_variant_name() {
        let m = model(
            vec![slot(3, vec![30, 31]), slot(5, vec![50, 52])],
            vec![normal_theme(vec![3, 5])],
            vec![action(50, "数字时钟"), action(52, "模拟时钟")],
        );
        let mut p = pick(1, 9);
        p.variant_name = Some("模拟时钟".to_string());
        let (choices, _) = resolve_slot_sync_plan(&m, &[p]);

        assert_eq!(choices.len(), 1);
        assert_eq!(choices.get(&5), Some(&52));
    }

    /// 名字不匹配 / 越界且没给名字：宁可不发，也不能乱选一个动作
    #[test]
    fn out_of_range_without_name_is_ignored() {
        let m = model(
            vec![slot(0, vec![10, 11])],
            vec![normal_theme(vec![0])],
            vec![action(10, "数字"), action(11, "指针")],
        );

        let mut wrong_name = pick(0, 5);
        wrong_name.variant_name = Some("不存在".to_string());
        let (choices, _) =
            resolve_slot_sync_plan(&m, &[wrong_name, pick(0, 5)]);

        assert!(choices.is_empty());
    }

    #[test]
    fn same_named_slots_use_the_requested_slot_and_hidden_alias() {
        let m = model(
            vec![slot(0, vec![10, 11]), slot(1, vec![20, 21])],
            vec![normal_theme(vec![0, 1])],
            vec![action(10, "普通"), action(11, "无"), action(20, "普通"), action(21, "无")],
        );
        let mut selection = pick(1, 1);
        selection.variant_name = Some("隐藏".into());
        selection.variant_names = Some(vec!["普通".into(), "隐藏".into()]);
        let (choices, _) = resolve_slot_sync_plan(&m, &[selection]);
        assert_eq!(choices, HashMap::from([(1, 21)]));
    }

    #[test]
    fn reversed_variant_list_keeps_the_identity_of_repeated_names() {
        let m = model(
            vec![slot(0, vec![13, 12, 11, 10])],
            vec![normal_theme(vec![0])],
            vec![action(10, "细"), action(11, "细"), action(12, "粗"), action(13, "粗")],
        );
        let mut selection = pick(0, 1);
        selection.variant_name = Some("细".into());
        selection.variant_names = Some(vec!["细".into(), "细".into(), "粗".into(), "粗".into()]);
        let (choices, _) = resolve_slot_sync_plan(&m, &[selection]);
        assert_eq!(choices, HashMap::from([(0, 11)]));
    }

    /// 视频表盘：预览卡片序号是 Slot9(8) / Slot11(10)，成品 `.bin` 槽位只有 0/1。
    /// 按候选名称集合 + 选中名称精准命中，不依赖任何编号。
    #[test]
    fn video_watchface_maps_by_variant_names_despite_index_offset() {
        let m = model(
            vec![slot(0, vec![100, 101, 102]), slot(1, vec![200, 201])],
            vec![normal_theme(vec![0, 1])],
            vec![
                action(100, "玻璃-细"),
                action(101, "普通-细"),
                action(102, "玻璃-粗"),
                action(200, "玻璃-日期"),
                action(201, "普通-日期"),
            ],
        );

        let date_pick = SlotPick {
            slot_index: 8,
            slot_key: None,
            slot_name: Some("日期".to_string()),
            variant_index: 1,
            variant_name: Some("普通-日期".to_string()),
            variant_names: Some(vec!["玻璃-日期".into(), "普通-日期".into()]),
        };
        let time_pick = SlotPick {
            slot_index: 10,
            slot_key: None,
            slot_name: Some("时间".to_string()),
            variant_index: 2,
            variant_name: Some("玻璃-粗".to_string()),
            variant_names: Some(vec![
                "玻璃-细".into(),
                "普通-细".into(),
                "玻璃-粗".into(),
            ]),
        };

        let (choices, defaults) =
            resolve_slot_sync_plan(&m, &[date_pick, time_pick]);

        assert_eq!(choices.len(), 2);
        assert_eq!(choices.get(&0), Some(&102)); // 时间槽
        assert_eq!(choices.get(&1), Some(&201)); // 日期槽
        assert_eq!(defaults.get(&0), Some(&100));
        assert_eq!(defaults.get(&1), Some(&200));
    }

    /// 没有候选名字时按相对顺位兜底：slot_index 为 8/10 也不能越界，
    /// 按 picks 顺序依次落到 `.bin` 的 0/1 槽位。
    #[test]
    fn video_watchface_without_names_falls_back_by_order() {
        let m = model(
            vec![slot(0, vec![100, 101, 102]), slot(1, vec![200, 201])],
            vec![normal_theme(vec![0, 1])],
            Vec::new(),
        );

        let (choices, _) =
            resolve_slot_sync_plan(&m, &[pick(8, 1), pick(10, 1)]);

        assert_eq!(choices.len(), 2);
        assert_eq!(choices.get(&0), Some(&101));
        assert_eq!(choices.get(&1), Some(&201));
    }
}
