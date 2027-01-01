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
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::time::Instant;
use serde_json::json;
use crate::diag::trace;
use tauri::ipc::Channel;
use tauri::State;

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

#[derive(Debug)]
enum DeviceSystemUnavailable {
    MissingDevice,
    MissingComponent,
}

impl std::fmt::Display for DeviceSystemUnavailable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::MissingDevice => "设备不存在",
            Self::MissingComponent => "组件未就绪（设备可能未连接）",
        })
    }
}

impl std::error::Error for DeviceSystemUnavailable {}

pub(crate) async fn with_device_system<S, F, R>(addr: &str, f: F) -> anyhow::Result<R>
where
    S: Component,
    F: FnOnce(&mut S) -> R + Send + 'static,
    R: Send + 'static,
{
    let owned = addr.to_string();
    let result: Result<R, DeviceSystemUnavailable> = ecs::with_rt_mut(move |rt: &mut Runtime| {
        rt.with_device_mut(&owned, |world, entity| {
            let mut sys = world
                .get_mut::<S>(entity)
                .ok_or(DeviceSystemUnavailable::MissingComponent)?;
            Ok(f(&mut sys))
        })
        .ok_or(DeviceSystemUnavailable::MissingDevice)?
    })
    .await;
    result.map_err(anyhow::Error::new)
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
    if let Some(request_id) = request_id {
        crate::conn::emit_if_available(
            app,
            "wf-connect-started",
            serde_json::json!({ "addr": addr, "requestId": request_id }),
        );
    }
}

pub(crate) const CONNECT_BUDGET: Duration = Duration::from_secs(43);
const SPP_ROUND: Duration = Duration::from_millis(15_500);
const BLE_ROUND: Duration = Duration::from_secs(8);
const AUTH_BUDGET: Duration = Duration::from_secs(8);
const AUTH_RESERVE: Duration = Duration::from_secs(5);
const CLEANUP_RESERVE: Duration = Duration::from_millis(800);
const SUBSCRIBE_BUDGET: Duration = Duration::from_millis(2500);
static ATTEMPT_SEQUENCE: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TransportPreference {
    Auto,
    Spp,
    Ble,
}

impl TransportPreference {
    fn parse(value: Option<&str>) -> Result<Self, String> {
        match value.unwrap_or("auto") {
            "auto" => Ok(Self::Auto),
            "spp" => Ok(Self::Spp),
            "ble" => Ok(Self::Ble),
            _ => Err("BT_BAD_TRANSPORT: transport 必须是 auto、spp 或 ble".into()),
        }
    }

    fn first(self, model: Option<&str>) -> ConnectType {
        let needs_ble = model.is_some_and(|m| {
            let model = m.trim().to_ascii_lowercase();
            let model = model.strip_prefix("xiaomi.").unwrap_or(&model);
            model.starts_with("m2239")
                || model.starts_with("m2333")
                || matches!(model, "m66" | "m67" | "lchz.watch.m67" | "xmb8" | "xmb8p")
        });
        if self == Self::Ble || self == Self::Auto && needs_ble {
            ConnectType::BLE
        } else {
            ConnectType::SPP
        }
    }
}

fn transport_name(kind: ConnectType) -> &'static str {
    match kind {
        ConnectType::SPP => "spp",
        ConnectType::BLE => "ble",
    }
}

fn attempt_metadata(
    request: Option<&str>,
    brand: &str,
    model: Option<&str>,
    name: &str,
    transport: &str,
) -> serde_json::Value {
    let sequence = ATTEMPT_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let attempt_id = request
        .filter(|id| {
            id.len() <= 64
                && id.split(':').count() == 3
                && id
                    .split(':')
                    .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
        })
        .map(str::to_owned)
        .unwrap_or_else(|| format!("connect-{sequence}"));
    json!({"attempt_id": attempt_id, "sequence": sequence, "target_brand": brand,
        "target_model": model, "target_name": name, "transport": transport})
}

#[tauri::command]
pub async fn device_connect(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    name: String,
    addr: String,
    authkey: String,
    brand: Option<String>,
    target_model: Option<String>,
    request_id: Option<String>,
    transport: Option<String>,
    restore_addr: Option<String>,
) -> Result<DeviceConnectionInfo, String> {
    let deadline = Instant::now() + CONNECT_BUDGET;
    let vivo = brand.as_deref() == Some("vivo");
    let (brand, brand_name) = if vivo {
        (crate::conn::DevBrand::Vivo, "vivo")
    } else {
        (crate::conn::DevBrand::Xiaomi, "xiaomi")
    };
    let metadata = attempt_metadata(
        request_id.as_deref(),
        brand_name,
        target_model.as_deref(),
        &name,
        if vivo {
            "ble"
        } else {
            transport.as_deref().unwrap_or("auto")
        },
    );
    let preference = TransportPreference::parse(transport.as_deref());
    let supervisor = crate::conn::get().ok_or("连接总管未初始化")?;
    let preflight = preference.and_then(|preference| {
        if !vivo {
            xiaomi_authkey_preflight(&authkey, target_model.as_deref(), "manual_preflight")?;
        }
        Ok(preference)
    });
    let (attempt, preference) = match preflight.and_then(|preference| {
        supervisor
            .begin_manual(&addr, request_id.clone(), brand, restore_addr.as_deref())
            .map(|attempt| (attempt, preference))
    }) {
        Ok(selection) => selection,
        Err(error) => {
            let error = trace::run("device_connect", metadata, async {
                trace::stage("preflight", json!({}));
                Err::<(), _>(error)
            })
            .await
            .unwrap_err();
            return Err(legacy_cancel_error(error));
        }
    };

    let sequence = metadata["sequence"].as_u64().unwrap_or_default();
    let core_handle = state.core_handle.clone();
    let worker_attempt = attempt.clone();
    let worker = tauri::async_runtime::spawn(async move {
        trace::run("device_connect", metadata.clone(), async {
            let attempt = &worker_attempt;
            let attempt_id = metadata["attempt_id"].as_str().unwrap_or_default();
            trace::stage("preflight", json!({"authkey_format_checked": !vivo}));
            emit_connect_started(&app, &addr, request_id.as_deref());
            trace::stage("waiting_for_previous_session", json!({}));
            let _serial =
                wait_connect_lock(attempt, deadline, crate::conn::selection_lock()).await?;
            for previous in supervisor.take_retired_targets() {
                let _previous = crate::conn::connection_lock(&previous).lock_owned().await;
                teardown_device(&previous).await;
            }
            let _connection =
                wait_connect_lock(attempt, deadline, crate::conn::connection_lock(&addr)).await?;
            ensure_native_cleanup_finished(&addr)?;
            teardown_device(&addr).await;
            if attempt.is_cancelled() {
                return Err(attempt.cancellation_code().into());
            }
            let result = if vivo {
                trace::stage("native_connect", json!({"transport":"auto"}));
                let connect = connect_vivo(&app, &core_handle, &name, &addr, attempt, attempt_id);
                tokio::pin!(connect);
                tokio::select! {
                    result = &mut connect => result,
                    _ = tokio::time::sleep_until(deadline - CLEANUP_RESERVE) => {
                        attempt.expire();
                        let _ = connect.await;
                        Err("BT_CONNECT_TIMEOUT: vivo 连接已达到总时限".into())
                    }
                }
            } else {
                connect_xiaomi(
                    core_handle,
                    name.clone(),
                    addr.clone(),
                    authkey.clone(),
                    BondPolicy::UnpairOnFailure,
                    target_model.as_deref(),
                    "manual_preflight",
                    attempt,
                    preference,
                    attempt_id,
                    deadline,
                )
                .await
            };
            if result.is_ok()
                && supervisor.arm_manual(
                    attempt,
                    &addr,
                    &name,
                    &authkey,
                    brand,
                    target_model,
                    preference,
                )
            {
                trace::stage("connected", json!({}));
                return result;
            }
            if !result.as_ref().is_err_and(|error| native_cleanup_error(error)) {
                teardown_device(&addr).await;
            }
            if attempt.is_cancelled() {
                Err(attempt.cancellation_code().into())
            } else if let Some(reason) = attempt.link_loss() {
                result.and_then(|_| Err(format_xiaomi_link_dropped(&reason)))
            } else {
                result
            }
        })
        .await
    });
    let result = tokio::select! {
        biased;
        _ = attempt.cancelled() => Err(attempt.cancellation_code().into()),
        result = tokio::time::timeout_at(deadline, worker) => match result {
            Ok(joined) => joined.map_err(|error| error.to_string())?,
            Err(_) => {
                attempt.expire();
                Err("BT_CONNECT_TIMEOUT: 连接已达到总时限".into())
            }
        },
    };
    result.map_err(|error| {
        crate::diag::mark_connection_failure(sequence, &error);
        let error = legacy_cancel_error(error);
        if error == CONNECT_CANCELLED {
            error
        } else {
            attempt.with_transport_details(error)
        }
    })
}

async fn wait_connect_lock(
    attempt: &crate::conn::ConnectionAttempt,
    deadline: Instant,
    lock: Arc<tokio::sync::Mutex<()>>,
) -> Result<tokio::sync::OwnedMutexGuard<()>, String> {
    tokio::select! {
        biased;
        _ = attempt.cancelled() => Err(attempt.cancellation_code().into()),
        result = tokio::time::timeout_at(deadline - CLEANUP_RESERVE, lock.lock_owned()) =>
            result.map_err(|_| "BT_CONNECT_TIMEOUT: 等待旧会话释放超时".into()),
    }
}

// Installed frontends recognize this sentinel. The report retains the precise cancellation code.
fn legacy_cancel_error(error: String) -> String {
    match connection_error_code(&error) {
        "CANCELLED_BY_USER" | "PREEMPTED" => CONNECT_CANCELLED.into(),
        _ => error,
    }
}

pub(crate) fn connection_error_code(error: &str) -> &str {
    let code = error.split(':').next().unwrap_or_default().trim();
    if !code.is_empty()
        && code
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    {
        code
    } else {
        error
            .split(|ch: char| !(ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_'))
            .find(|part| {
                matches!(
                    *part,
                    "BT_ADAPTER_OFF"
                        | "BT_PERMISSION_DENIED"
                        | "BT_BAD_ADDRESS"
                        | "RFCOMM_SOCKET_CREATE_FAILED"
                        | "RFCOMM_CANDIDATES_EXHAUSTED"
                        | "RFCOMM_CONNECT_DEADLINE"
                        | "GATT_CONNECT_FAILED"
                        | "GATT_SERVICE_MISSING"
                        | "GATT_SUBSCRIBE_FAILED"
                        | "PROTO_HELLO_WRITE_FAILED"
                        | "AUTH_RESPONSE_TIMEOUT"
                        | "AUTH_HMAC_MISMATCH"
                        | "LINK_DROPPED"
                        | "CANCELLED_BY_USER"
                        | "PREEMPTED"
                )
            })
            .unwrap_or("CONNECT_FAILED")
    }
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

pub(crate) const CONNECT_CANCELLED: &str = "CONNECT_CANCELLED";

#[derive(Clone)]
struct TransportRound {
    addr: String,
    kind: ConnectType,
    #[cfg(target_os = "android")]
    native: bluetooth::stdimp::android_session::Session,
}

struct TransportFailure {
    error: String,
    bond_conflict: bool,
}

impl From<String> for TransportFailure {
    fn from(error: String) -> Self {
        Self {
            error,
            bond_conflict: false,
        }
    }
}

fn native_connect_error(kind: ConnectType, error: impl std::fmt::Display) -> String {
    let error = error.to_string();
    let code = connection_error_code(&error);
    if code != "CONNECT_FAILED" {
        return error;
    }
    let default = match kind {
        ConnectType::SPP => "RFCOMM_CANDIDATES_EXHAUSTED",
        ConnectType::BLE => "GATT_CONNECT_FAILED",
    };
    format!("{default}: {error}")
}

const NATIVE_CLEANUP_TIMEOUT: &str = "BT_SESSION_CLEANUP_TIMEOUT: 蓝牙旧会话尚未释放，请稍后重试";

impl TransportRound {
    async fn cleanup<T: Send + 'static>(
        &self,
        worker: Option<tokio::task::JoinHandle<T>>,
        session_id: Option<u64>,
        operation: &'static str,
        elapsed: Duration,
    ) -> Result<(), String> {
        let started = Instant::now();
        let round = self.clone();
        let guard = crate::conn::native_cleanup_lock(&self.addr)
            .try_lock_owned()
            .map_err(|_| NATIVE_CLEANUP_TIMEOUT.to_string())?;
        // Keep the address reserved while the old call and close drain.
        let cleanup = tokio::spawn(async move {
            let _guard = guard;
            #[cfg(target_os = "android")]
            let close = round.close().await;
            if let Some(worker) = worker {
                let _ = worker.await;
            }
            #[cfg(not(target_os = "android"))]
            let close = round.close().await;
            close
        });
        let result: Result<(), String> = match tokio::time::timeout_at(started + CLEANUP_RESERVE, cleanup).await {
            Ok(Ok(Ok(()))) => Ok(()),
            Ok(_) => Err("BT_SESSION_CLEANUP_FAILED: 蓝牙旧会话释放失败".into()),
            Err(_) => Err(NATIVE_CLEANUP_TIMEOUT.into()),
        };
        crate::diag::record_native_cleanup(
            transport_name(self.kind), session_id, operation, elapsed, started.elapsed(),
            result.as_ref().err().map(|error| connection_error_code(error)),
        );
        result
    }

    async fn close(&self) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let native = self.native.clone();
            tokio::task::spawn_blocking(move || native.close())
                .await
                .map_err(|error| error.to_string())?
        }
        #[cfg(not(target_os = "android"))]
        {
            disconnect_transport(&self.addr).await;
            Ok(())
        }
    }

    async fn subscribe(
        &self,
        attempt: &crate::conn::ConnectionAttempt,
        deadline: Instant,
        callback: Arc<dyn Fn(Result<Vec<u8>, String>) + Send + Sync>,
    ) -> Result<(), String> {
        #[cfg(target_os = "android")]
        let mut worker = {
            let native = self.native.clone();
            let budget = deadline
                .saturating_duration_since(Instant::now())
                .as_millis() as u64;
            tokio::task::spawn_blocking(move || {
                native
                    .subscribe(budget.max(1), callback)
                    .map_err(|error| error.to_string())
            })
        };
        #[cfg(not(target_os = "android"))]
        let mut worker = {
            let addr = self.addr.clone();
            tokio::task::spawn_blocking(move || {
                bt().map_err(|error| error.to_string())?
                    .subscribe(&addr, callback, None)
                    .map_err(|error| error.to_string())
            })
        };
        let started = Instant::now();
        tokio::select! {
            biased;
            result = &mut worker => return result.map_err(|error| error.to_string())?,
            _ = attempt.cancelled() => {}
            _ = tokio::time::sleep_until(deadline) => {}
        }
        self.cleanup(Some(worker), None, "subscribe", started.elapsed()).await?;
        if attempt.is_cancelled() {
            Err(attempt.cancellation_code().into())
        } else {
            Err(if self.kind == ConnectType::BLE {
                "GATT_SUBSCRIBE_FAILED: 订阅超时"
            } else {
                "LINK_DROPPED: SPP 读通道启动超时"
            }
            .into())
        }
    }

    async fn send(&self, data: Vec<Vec<u8>>) -> Result<(), btinterface::SendError> {
        #[cfg(target_os = "android")]
        {
            let native = self.native.clone();
            tokio::task::spawn_blocking(move || native.send(data))
                .await
                .map_err(|error| btinterface::SendError::Native(error.to_string()))?
        }
        #[cfg(not(target_os = "android"))]
        {
            bluetooth::get_interface()
                .ok_or(btinterface::SendError::Disconnected)?
                .send_many_async(&self.addr, data, None)
                .await
        }
    }
}

async fn transport_connect(
    addr: &str,
    kind: ConnectType,
    unpair: bool,
    attempt: &crate::conn::ConnectionAttempt,
    attempt_id: &str,
    budget: Duration,
) -> Result<(TransportRound, Option<usize>), TransportFailure> {
    let session_id = btinterface::next_session_id();
    trace::stage(
        "native_connect",
        json!({
            "transport": transport_name(kind), "session_id": session_id, "remove_bond": unpair,
            "budget_ms": budget.as_millis() as u64,
        }),
    );
    if attempt.is_cancelled() {
        return Err(attempt.cancellation_code().to_owned().into());
    }
    let round = TransportRound {
        addr: addr.to_owned(),
        kind,
        #[cfg(target_os = "android")]
        native: bluetooth::stdimp::android_session::Session::reserve(
            addr, attempt_id, session_id, kind, true,
        )?,
    };
    #[cfg(not(target_os = "android"))]
    let _ = attempt_id;
    attempt.record_transport(kind);
    let started = Instant::now();
    let native_deadline = started + budget;
    let mut worker = tokio::task::spawn_blocking({
        let round = round.clone();
        let attempt = attempt.clone();
        move || {
            if attempt.is_cancelled() {
                return Err(attempt.cancellation_code().to_owned());
            }
            #[cfg(target_os = "android")]
            {
                let remaining = native_deadline
                    .saturating_duration_since(Instant::now())
                    .as_millis() as u64;
                if remaining == 0 {
                    return Err("BT_CONNECT_TIMEOUT: 原生建链未在预算内启动".into());
                }
                let reply = round
                    .native
                    .connect(remaining, unpair, Vec::new())
                    .map_err(|error| native_connect_error(kind, error))?;
                let error = reply
                    .error
                    .filter(|_| !reply.ok)
                    .or_else(|| (!reply.ok).then(|| native_connect_error(kind, "连接被拒绝")));
                let details = json!({"summary": reply.details, "candidates": reply.candidates,
                    "remove_bond_result": reply.remove_bond_result});
                Ok((error, details, reply.retry_bond, reply.max_send_len))
            }
            #[cfg(not(target_os = "android"))]
            {
                let iface = bt().map_err(|error| native_connect_error(kind, error))?;
                iface
                    .connect(round.addr.clone(), kind, vec![], Some(unpair))
                    .map_err(|error| native_connect_error(kind, error))?;
                Ok((
                    None,
                    json!({}),
                    false,
                    iface.max_send_len(&round.addr, None),
                ))
            }
        }
    });
    // Let Android return its own per-candidate trace at the round deadline.
    let outcome = tokio::select! {
        biased;
        _ = attempt.cancelled() => None,
        result = tokio::time::timeout_at(native_deadline + Duration::from_millis(250), &mut worker) => result.ok(),
    };
    let result = match outcome {
        Some(Ok(Ok((error, details, bond_conflict, max_len)))) => {
            trace::stage(
                "native_candidates",
                json!({
                    "transport": transport_name(kind), "session_id": session_id,
                    "result": if error.is_some() { "failed" } else { "connected" },
                    "error_code": error.as_deref().map(connection_error_code),
                    "connect_elapsed_ms": started.elapsed().as_millis() as u64,
                    "details": details,
                }),
            );
            match error {
                Some(error) => Err(TransportFailure {
                    error,
                    bond_conflict,
                }),
                None => return Ok((round, max_len)),
            }
        }
        Some(Ok(Err(error))) => Err(error.into()),
        Some(Err(err)) => Err(native_connect_error(kind, err).into()),
        None => {
            round.cleanup(Some(worker), Some(session_id), "connect", started.elapsed()).await?;
            let error: String = if attempt.is_cancelled() {
                attempt.cancellation_code().into()
            } else if kind == ConnectType::BLE {
                "GATT_CONNECT_FAILED: Android 建链调用达到预算".into()
            } else {
                "RFCOMM_CONNECT_DEADLINE: SPP 建链达到单轮时限".into()
            };
            return Err(TransportFailure::from(error));
        }
    };
    round.cleanup::<()>(None, Some(session_id), "connect", started.elapsed()).await?;
    result
}

#[cfg(all(test, not(target_os = "android")))]
#[tokio::test]
async fn timed_out_native_cleanup_keeps_the_address_reserved() {
    let round = TransportRound {
        addr: "test-cleanup-address".into(),
        kind: ConnectType::SPP,
    };
    let (release, blocked) = tokio::sync::oneshot::channel();
    let worker = tokio::spawn(async move { blocked.await.unwrap() });
    let error = round.cleanup(Some(worker), Some(1), "connect", Duration::ZERO).await;
    assert_eq!(error, Err(NATIVE_CLEANUP_TIMEOUT.into()));
    assert!(ensure_native_cleanup_finished(&round.addr).is_err());

    release.send(()).unwrap();
    let guard = tokio::time::timeout(
        Duration::from_secs(2), crate::conn::native_cleanup_lock(&round.addr).lock_owned(),
    ).await.unwrap();
    drop(guard);
    assert!(ensure_native_cleanup_finished(&round.addr).is_ok());
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BondPolicy {
    Keep,
    UnpairOnFailure,
}

fn spp_allows_ble_fallback(error: &str) -> bool {
    matches!(
        connection_error_code(error),
        "RFCOMM_SOCKET_CREATE_FAILED" | "RFCOMM_CANDIDATES_EXHAUSTED" | "RFCOMM_CONNECT_DEADLINE"
    )
}

async fn select_transport(
    addr: &str,
    preference: TransportPreference,
    model: Option<&str>,
    bond: BondPolicy,
    attempt: &crate::conn::ConnectionAttempt,
    attempt_id: &str,
    deadline: Instant,
) -> Result<(TransportRound, Option<usize>), String> {
    let first = preference.first(model);
    trace::stage(
        "permission_adapter_address_check",
        json!({"transport": transport_name(first)}),
    );
    let budget = |cap: Duration, reserve: Duration| {
        deadline
            .saturating_duration_since(Instant::now())
            .saturating_sub(reserve + CLEANUP_RESERVE)
            .min(cap)
    };
    let cap = if first == ConnectType::SPP {
        SPP_ROUND
    } else {
        BLE_ROUND
    };
    let keep_auth = AUTH_RESERVE + SUBSCRIBE_BUDGET;
    let initial_budget = budget(cap, keep_auth);
    if initial_budget < Duration::from_secs(1) {
        return Err("BT_CONNECT_TIMEOUT: 等待旧会话释放后建链预算不足".into());
    }
    let mut failure =
        match transport_connect(addr, first, false, attempt, attempt_id, initial_budget).await {
            Ok(link) => return Ok(link),
            Err(failure) => failure,
        };
    let auto_ble = cfg!(target_os = "android") && preference == TransportPreference::Auto;
    if first == ConnectType::BLE {
        // A model family can ship more than one GATT profile. Keep its
        // existing SPP route available when Android rejects the BLE profile.
        let spp_budget = budget(SPP_ROUND, keep_auth);
        if auto_ble
            && spp_budget >= Duration::from_secs(8)
            && matches!(
                connection_error_code(&failure.error),
                "GATT_SERVICE_MISSING" | "GATT_CONNECT_FAILED"
            )
        {
            trace::stage(
                "spp_fallback",
                json!({"transport":"spp","ble_error_code":connection_error_code(&failure.error)}),
            );
            return transport_connect(
                addr,
                ConnectType::SPP,
                false,
                attempt,
                attempt_id,
                spp_budget,
            )
            .await
            .map_err(|failure| failure.error);
        }
        return Err(failure.error);
    }
    let ble_reserve = if auto_ble {
        Duration::from_secs(6)
    } else {
        Duration::ZERO
    };
    let retry_budget = budget(SPP_ROUND, keep_auth + ble_reserve);
    if bond == BondPolicy::UnpairOnFailure
        && failure.bond_conflict
        && connection_error_code(&failure.error) == "RFCOMM_CANDIDATES_EXHAUSTED"
        && retry_budget >= Duration::from_secs(14)
    {
        trace::stage("bond_retry", json!({"reason": "bonded_socket_conflict"}));
        failure =
            match transport_connect(addr, first, true, attempt, attempt_id, retry_budget).await {
                Ok(link) => return Ok(link),
                Err(failure) => failure,
            };
    }
    let fallback_budget = budget(BLE_ROUND, keep_auth);
    if auto_ble
        && spp_allows_ble_fallback(&failure.error)
        && fallback_budget >= Duration::from_secs(3)
    {
        trace::stage(
            "ble_fallback",
            json!({"transport":"ble","spp_error_code":connection_error_code(&failure.error)}),
        );
        return transport_connect(
            addr,
            ConnectType::BLE,
            false,
            attempt,
            attempt_id,
            fallback_budget,
        )
        .await
        .map_err(|failure| failure.error);
    }
    Err(failure.error)
}

#[cfg(test)]
#[test]
fn transport_policy_limits_ble_fallback_to_spp_build_failures() {
    assert_eq!(
        TransportPreference::Auto.first(Some("xiaomi.m2239b1")),
        ConnectType::BLE
    );
    assert_eq!(
        TransportPreference::Spp.first(Some("m2239b1")),
        ConnectType::SPP
    );
    for model in ["m67", "xiaomi.m67", " LCHZ.WATCH.M67 "] {
        assert_eq!(TransportPreference::Auto.first(Some(model)), ConnectType::BLE);
        assert_eq!(TransportPreference::Spp.first(Some(model)), ConnectType::SPP);
    }
    assert_eq!(TransportPreference::Auto.first(Some("lchz.watch.m670")), ConnectType::SPP);
    assert_eq!(TransportPreference::Auto.first(None), ConnectType::SPP);
    assert!(spp_allows_ble_fallback(
        "RFCOMM_CANDIDATES_EXHAUSTED: socket refused"
    ));
    for code in [
        "AUTH_HMAC_MISMATCH",
        "BT_ADAPTER_OFF",
        "BT_PERMISSION_DENIED",
        "PREEMPTED",
        "GATT_CONNECT_FAILED",
    ] {
        assert!(!spp_allows_ble_fallback(code));
    }
}

const AUTH_HMAC_MISMATCH: &str = "AUTH_HMAC_MISMATCH:";
const LINK_DROPPED: &str = "LINK_DROPPED:";

pub(crate) fn is_xiaomi_authkey_mismatch(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    message.contains(AUTH_HMAC_MISMATCH)
        || message.contains("AUTHKEY_HMAC_MISMATCH:")
        || lower.contains("auth hmac mismatch")
        || lower.contains("hmac mismatch")
        || lower.contains("authkey mismatch")
        || lower.contains("auth key mismatch")
}

#[derive(Debug, PartialEq, Eq)]
enum XiaomiHandshakeError {
    AuthkeyMismatch,
    ExplicitAuth(String),
    DeviceRejected(Option<u32>),
    LinkDropped(String),
    ResponseTimeout,
    Protocol(String),
}

fn is_xiaomi_transport_disconnect(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    [
        "link_dropped:",
        "disconnected",
        "socket closed",
        "broken pipe",
        "connection reset",
        "connection aborted",
        "not connected",
        "channel closed",
        "unexpected eof",
        "蓝牙通道断开",
        "连接已断开",
        "设备已断开",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn is_xiaomi_explicit_auth_error(message: &str) -> bool {
    if is_xiaomi_authkey_mismatch(message) {
        return true;
    }
    if is_xiaomi_transport_disconnect(message) {
        return false;
    }
    let lower = message.to_ascii_lowercase();
    if lower.contains("timeout") || lower.contains("timed out") || lower.contains("超时") {
        return false;
    }
    [
        "auth failed",
        "authentication failed",
        "verify failed",
        "invalid auth",
        "auth rejected",
        "auth error",
        "nonce",
        "signature",
        "decrypt",
        "密钥",
        "认证失败",
        "认证未通过",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn format_xiaomi_link_dropped(reason: &str) -> String {
    let reason = reason.trim();
    if reason.is_empty() {
        format!(
            "{LINK_DROPPED} 已连上蓝牙但连接很快断开，可能连接未稳定或被小米运动健康、其他手机占用"
        )
    } else {
        format!(
            "{LINK_DROPPED} 已连上蓝牙但连接很快断开，可能连接未稳定或被小米运动健康、其他手机占用（{reason}）"
        )
    }
}

fn classify_xiaomi_handshake_error(
    causes: &[String],
    link_dropped: Option<&str>,
) -> XiaomiHandshakeError {
    if causes.iter().any(|cause| is_xiaomi_authkey_mismatch(cause)) {
        return XiaomiHandshakeError::AuthkeyMismatch;
    }
    for cause in causes {
        if let Some((_, code)) = cause.split_once("Device rejected authentication: account error ") {
            let code = code.split(|ch: char| !ch.is_ascii_digit()).next();
            return XiaomiHandshakeError::DeviceRejected(code.and_then(|code| code.parse().ok()));
        }
        if cause.contains("Device rejected authentication confirmation") {
            return XiaomiHandshakeError::DeviceRejected(None);
        }
    }
    let detail = causes
        .first()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("");
    let has_disconnect = causes
        .iter()
        .any(|cause| is_xiaomi_transport_disconnect(cause));
    if !has_disconnect
        && causes
            .iter()
            .any(|cause| is_xiaomi_explicit_auth_error(cause))
    {
        return XiaomiHandshakeError::ExplicitAuth(format!("已连上蓝牙但认证失败：{detail}"));
    }
    if let Some(reason) = link_dropped.map(str::trim).filter(|s| !s.is_empty()) {
        return XiaomiHandshakeError::LinkDropped(format_xiaomi_link_dropped(reason));
    }
    if has_disconnect {
        return XiaomiHandshakeError::LinkDropped(format_xiaomi_link_dropped(detail));
    }
    if causes.iter().any(|cause| {
        let lower = cause.to_ascii_lowercase();
        lower.contains("timed out")
            || lower.contains("timeout")
            || lower.contains("await response not received")
    }) {
        XiaomiHandshakeError::ResponseTimeout
    } else {
        XiaomiHandshakeError::Protocol(format!(
            "AUTH_PROTOCOL_ERROR: {}",
            trace::safe_text(detail, 240)
        ))
    }
}

#[cfg(test)]
#[test]
fn identifies_wrapped_xiaomi_hmac_mismatch() {
    for message in [
        "Auth HMAC mismatch, This usually means your AuthKey is wrong.",
        "authentication failed at auth.rs: AUTH hmac MISMATCH",
        " AUTHKEY_HMAC_MISMATCH: 设备密钥和手表不匹配",
        "连接失败：AUTHKEY_HMAC_MISMATCH: 设备密钥和手表不匹配",
        "handshake verify failed: HMAC mismatch",
        "device rejected authkey mismatch",
    ] {
        assert!(is_xiaomi_authkey_mismatch(message), "{message}");
    }
    for message in [
        "AUTHKEY_INVALID: 设备密钥格式异常",
        "已连上蓝牙但认证失败：timeout",
    ] {
        assert!(!is_xiaomi_authkey_mismatch(message), "{message}");
    }
}

#[cfg(test)]
#[test]
fn preserves_xiaomi_device_rejection_code() {
    assert_eq!(
        classify_xiaomi_handshake_error(
            &["handshake failed".into(), "Device rejected authentication: account error 402 [auth.rs:165]".into()],
            Some("socket closed"),
        ),
        XiaomiHandshakeError::DeviceRejected(Some(402)),
    );
    assert_eq!(
        classify_xiaomi_handshake_error(&["Device rejected authentication confirmation".into()], None),
        XiaomiHandshakeError::DeviceRejected(None),
    );
}

#[cfg(test)]
#[test]
fn classifies_xiaomi_handshake_disconnect_separately_from_auth_errors() {
    assert_eq!(
        classify_xiaomi_handshake_error(
            &["Auth HMAC mismatch, This usually means your AuthKey is wrong.".into()],
            Some("bt socket closed"),
        ),
        XiaomiHandshakeError::AuthkeyMismatch
    );
    assert!(matches!(
        classify_xiaomi_handshake_error(
            &["auth verify failed: invalid signature".into()],
            None,
        ),
        XiaomiHandshakeError::ExplicitAuth(msg) if msg.contains("已连上蓝牙但认证失败")
    ));
    assert!(matches!(
        classify_xiaomi_handshake_error(
            &["authentication failed".into(), "Broken pipe".into()],
            None,
        ),
        XiaomiHandshakeError::LinkDropped(msg) if msg.starts_with(LINK_DROPPED) && !msg.contains("认证失败")
    ));
    assert!(matches!(
        classify_xiaomi_handshake_error(
            &["authentication failed: timed out".into()],
            Some("bt socket closed"),
        ),
        XiaomiHandshakeError::LinkDropped(msg) if msg.starts_with(LINK_DROPPED) && msg.contains("bt socket closed")
    ));
    assert!(matches!(
        classify_xiaomi_handshake_error(&["unexpected empty packet".into()], None),
        XiaomiHandshakeError::Protocol(msg) if msg.starts_with("AUTH_PROTOCOL_ERROR:")
    ));
    assert_eq!(
        classify_xiaomi_handshake_error(&["Xiaomi authentication timed out".into()], None),
        XiaomiHandshakeError::ResponseTimeout,
    );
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

/// Automatic reconnect uses the same connection budget and transport selection.
pub(crate) async fn connect_inner(
    core_handle: tokio::runtime::Handle,
    name: String,
    addr: String,
    authkey: String,
    bond: BondPolicy,
    target_model: Option<&str>,
    phase: &str,
    attempt: &crate::conn::ConnectionAttempt,
    preference: TransportPreference,
) -> Result<DeviceConnectionInfo, String> {
    let metadata = attempt_metadata(
        None,
        "xiaomi",
        target_model,
        &name,
        transport_name(preference.first(target_model)),
    );
    let deadline = Instant::now() + CONNECT_BUDGET;
    trace::run("device_connect", metadata.clone(), async {
        trace::stage("preflight", json!({"mode":"reconnect"}));
        ensure_native_cleanup_finished(&addr)?;
        teardown_device(&addr).await;
        let result = connect_xiaomi(
            core_handle,
            name,
            addr.clone(),
            authkey,
            bond,
            target_model,
            phase,
            attempt,
            preference,
            metadata["attempt_id"].as_str().unwrap_or_default(),
            deadline,
        )
        .await;
        match &result {
            Ok(_) => trace::stage("connected", json!({})),
            Err(error) if !native_cleanup_error(error) => teardown_device(&addr).await,
            Err(_) => {}
        }
        result
    })
    .await
}

#[derive(Clone)]
enum HelloState {
    Pending,
    Retrying,
    Written,
    Failed(String),
}

async fn connect_xiaomi(
    core_handle: tokio::runtime::Handle,
    name: String,
    addr: String,
    authkey: String,
    bond: BondPolicy,
    target_model: Option<&str>,
    phase: &str,
    attempt: &crate::conn::ConnectionAttempt,
    preference: TransportPreference,
    attempt_id: &str,
    deadline: Instant,
) -> Result<DeviceConnectionInfo, String> {
    use corelib::device::xiaomi::{SPP_HELLO, SPP_HELLO_ATTEMPTS};

    attempt.reset_link();
    xiaomi_authkey_preflight(&authkey, target_model, phase)?;
    let (transport, max_send_len) = select_transport(
        &addr,
        preference,
        target_model,
        bond,
        attempt,
        attempt_id,
        deadline,
    )
    .await?;
    let connect_type = transport.kind;
    let just_spp = connect_type == ConnectType::SPP;
    trace::stage(
        "subscribe",
        json!({"transport": transport_name(connect_type)}),
    );

    type InstallDisconnect = Box<dyn Fn(String) + Send + Sync>;
    let install_disconnect = Arc::new(parking_lot::Mutex::new(None::<InstallDisconnect>));
    let (link_drop, mut link_events) = tokio::sync::watch::channel::<Option<String>>(None);
    let (hello, mut hello_events) = tokio::sync::watch::channel(HelloState::Pending);
    let notify_loss = {
        let addr = addr.clone();
        let attempt = attempt.clone();
        let install_disconnect = install_disconnect.clone();
        Arc::new(move |reason: String| {
            if attempt.is_cancelled() {
                return;
            }
            if !link_drop.send_if_modified(|slot| {
                if slot.is_some() {
                    false
                } else {
                    *slot = Some(reason.clone());
                    true
                }
            }) {
                return;
            }
            attempt.record_link_loss(&reason);
            if let Some(handler) = install_disconnect.lock().as_ref() {
                handler(reason.clone());
            }
            if let Some(supervisor) = crate::conn::get() {
                supervisor.note_lost_from_attempt(
                    &addr,
                    &format!("LINK_DROPPED: {reason}"),
                    &attempt,
                );
            }
        })
    };
    let sub_callback = {
        let addr = addr.clone();
        let handle = core_handle.clone();
        let attempt = attempt.clone();
        let notify_loss = notify_loss.clone();
        Arc::new(move |result| {
            if attempt.is_cancelled() {
                return;
            }
            match result {
                Ok(data) => dispatcher::on_packet(handle.clone(), addr.clone(), data),
                Err(error) => {
                    let notify_loss = notify_loss.clone();
                    dispatcher::enqueue_after_pending_frames(&addr, move || notify_loss(error));
                }
            }
        })
    };
    let operation_end = deadline - CLEANUP_RESERVE;
    transport
        .subscribe(
            attempt,
            (Instant::now() + SUBSCRIBE_BUDGET).min(operation_end),
            sub_callback,
        )
        .await?;

    let send_attempt = attempt.clone();
    let send_addr = addr.clone();
    let hello_writes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let sender = move |packets: Vec<Vec<u8>>| {
        let attempt = send_attempt.clone();
        let addr = send_addr.clone();
        let transport = transport.clone();
        let notify_loss = notify_loss.clone();
        let hello = hello.clone();
        let hello_writes = hello_writes.clone();
        async move {
            if attempt.is_cancelled() {
                return Err(CoreSend::Disconnected);
            }
            let is_hello = just_spp && packets.len() == 1 && packets[0] == SPP_HELLO;
            let result = transport.send(packets).await;
            if is_hello {
                let count = hello_writes.fetch_add(1, Ordering::Relaxed) + 1;
                hello.send_replace(match &result {
                    Ok(()) => HelloState::Written,
                    Err(_) if count < SPP_HELLO_ATTEMPTS => HelloState::Retrying,
                    Err(error) => HelloState::Failed(trace::safe_text(&error.to_string(), 240)),
                });
            } else if let Err(error) = &result {
                if matches!(error, btinterface::SendError::Disconnected)
                    || error.to_string().starts_with("LINK_DROPPED:")
                {
                    let notify_loss = notify_loss.clone();
                    let reason = error.to_string();
                    // 与订阅断连一致，排在该连接已收到的 L1 帧之后执行，且早于返回给 SAR 写任务的错误触发清理
                    dispatcher::enqueue_after_pending_frames(&addr, move || notify_loss(reason));
                }
            }
            result.map_err(map_send_error)
        }
    };
    let (core_type, chunk_spp, chunk_ble) = if just_spp {
        trace::stage("hello_write", json!({}));
        (CoreConnectType::SPP, Some(977), None)
    } else {
        trace::stage("authenticate", json!({}));
        (
            CoreConnectType::BLE,
            None,
            Some(max_send_len.unwrap_or(20).clamp(1, 512)),
        )
    };
    let auth_deadline = (Instant::now() + AUTH_BUDGET).min(operation_end);
    let authenticate = create_device(
        core_handle,
        DeviceKind::Xiaomi,
        name,
        addr.clone(),
        authkey,
        2,
        core_type,
        None,
        chunk_spp,
        chunk_ble,
        false,
        sender,
    );
    tokio::pin!(authenticate);
    let link_loss = async {
        let reason = link_events
            .wait_for(|reason| reason.is_some())
            .await
            .ok()
            .and_then(|reason| reason.clone());
        if let Some(reason) = reason {
            // Give a received explicit rejection a chance to reach the auth waiter.
            tokio::time::sleep(Duration::from_millis(180)).await;
            return reason;
        }
        std::future::pending().await
    };
    tokio::pin!(link_loss);
    let mut watch_hello = just_spp;
    let auth_result = loop {
        tokio::select! {
            biased;
            _ = attempt.cancelled() => return Err(attempt.cancellation_code().into()),
            hello_changed = hello_events.changed(), if watch_hello => {
                if hello_changed.is_err() {
                    watch_hello = false;
                    continue;
                }
                match hello_events.borrow_and_update().clone() {
                    HelloState::Pending => {}
                    HelloState::Retrying => trace::stage("hello_retry", json!({})),
                    HelloState::Written => {
                        watch_hello = false;
                        trace::stage("hello_written", json!({}));
                        trace::stage("authenticate", json!({}));
                    }
                    HelloState::Failed(detail) => return Err(format!("PROTO_HELLO_WRITE_FAILED: {detail}")),
                }
            }
            result = &mut authenticate => break result,
            reason = &mut link_loss => return Err(format_xiaomi_link_dropped(&reason)),
            _ = tokio::time::sleep_until(auth_deadline) => {
                if just_spp && !matches!(*hello_events.borrow(), HelloState::Written) {
                    return Err("PROTO_HELLO_WRITE_FAILED: SPP Hello 写出未完成".into());
                }
                if let Some(reason) = attempt.link_loss() {
                    return Err(format_xiaomi_link_dropped(&reason));
                }
                return Err("AUTH_RESPONSE_TIMEOUT: 已建立蓝牙通道，未收到认证响应".into());
            }
        }
    };
    let info = match auth_result {
        Ok(info) => info,
        Err(error) => {
            let causes: Vec<_> = error.chain().map(ToString::to_string).collect();
            return Err(
                match classify_xiaomi_handshake_error(&causes, attempt.link_loss().as_deref()) {
                    XiaomiHandshakeError::AuthkeyMismatch => {
                        crate::diag::report_authkey_hmac_mismatch(phase, target_model);
                        format!("{AUTH_HMAC_MISMATCH} 设备密钥和手表不匹配（Auth HMAC mismatch）")
                    }
                    XiaomiHandshakeError::ResponseTimeout => {
                        "AUTH_RESPONSE_TIMEOUT: 未收到设备认证响应".into()
                    }
                    XiaomiHandshakeError::DeviceRejected(code) => {
                        trace::stage("auth_device_rejected", json!({
                            "error_code": "AUTH_DEVICE_REJECTED", "device_error_code": code,
                        }));
                        match code {
                            Some(code) => format!("AUTH_DEVICE_REJECTED: 设备拒绝认证（设备回码 {code}）"),
                            None => "AUTH_DEVICE_REJECTED: 设备拒绝确认认证".into(),
                        }
                    }
                    XiaomiHandshakeError::ExplicitAuth(message)
                    | XiaomiHandshakeError::Protocol(message)
                    | XiaomiHandshakeError::LinkDropped(message) => message,
                },
            );
        }
    };
    let hook_addr = addr.clone();
    let hook_attempt = attempt.clone();
    ecs::with_rt_mut(move |rt| {
        let _ = rt.with_device_mut(&hook_addr, |world, entity| {
            if let Some(comp) = world.get::<InstallComponent>(entity) {
                let handler = comp.disconnect_handler();
                let mut hook = install_disconnect.lock();
                if let Some(reason) = hook_attempt.link_loss() {
                    handler(reason);
                }
                *hook = Some(Box::new(handler));
            }
        });
    })
    .await;
    if let Some(reason) = attempt.link_loss() {
        return Err(format_xiaomi_link_dropped(&reason));
    }
    trace::stage("authenticated", json!({}));
    Ok(info)
}

#[tauri::command]
pub fn device_confirm_connect(addr: String, request_id: String) {
    if let Some(sup) = crate::conn::get() {
        sup.confirm_manual(&addr, &request_id);
    }
}

#[tauri::command]
pub async fn device_cancel_connect(
    addr: String, request_id: String, restore_addr: Option<String>,
) -> Result<(), String> {
    if let Some(sup) = crate::conn::get() {
        if sup.cancel_manual(&addr, &request_id, restore_addr.as_deref()) {
            release_cancelled_device(sup, addr);
        }
    }
    Ok(())
}

fn release_cancelled_device(supervisor: Arc<crate::conn::Supervisor>, addr: String) {
    let connection = crate::conn::connection_lock(&addr);
    tauri::async_runtime::spawn(async move {
        let _connection = connection.lock_owned().await;
        // A new attempt on this address cleans its own residual session.
        if !supervisor.is_manual_target(&addr) {
            teardown_device(&addr).await;
        }
    });
}

#[tauri::command]
pub async fn device_disconnect(_state: State<'_, AppState>, addr: String) -> Result<(), String> {
    disconnect_device(&addr).await;
    Ok(())
}

#[tauri::command]
pub async fn miwear_disconnect(window: tauri::WebviewWindow, addr: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("该命令仅供主窗口调用".into());
    }
    let current = crate::conn::get().and_then(|supervisor| supervisor.state().addr);
    let addr = current.filter(|actual| {
        crate::plugin::normalize_device_addr(actual) == crate::plugin::normalize_device_addr(&addr)
    }).unwrap_or(addr);
    disconnect_device(&addr).await;
    Ok(())
}

pub(crate) async fn disconnect_device(addr: &str) {
    let supervisor = crate::conn::get();
    if let Some(sup) = supervisor.as_ref() {
        sup.disarm(addr);
    }
    let _serial = crate::conn::selection_lock().lock_owned().await;
    let _connection = crate::conn::connection_lock(addr).lock_owned().await;
    if supervisor
        .as_ref()
        .is_none_or(|sup| !sup.is_manual_target(addr))
    {
        teardown_device(addr).await;
    }
}

pub(crate) async fn connect_vivo(
    app: &tauri::AppHandle,
    core: &tokio::runtime::Handle,
    name: &str,
    addr: &str,
    attempt: &crate::conn::ConnectionAttempt,
    attempt_id: &str,
) -> Result<DeviceConnectionInfo, String> {
    #[cfg(target_os = "android")]
    let _intent = bluetooth::stdimp::android_session::set_intent(addr, attempt_id, {
        let attempt = attempt.clone();
        move || attempt.is_cancelled()
    });
    #[cfg(not(target_os = "android"))]
    let _ = attempt_id;
    ensure_native_cleanup_finished(addr)?;
    let connect = crate::vivo::connect(app, core, name, addr, None, attempt);
    let result = if trace::current_id().is_some() {
        connect.await
    } else {
        // 自动重连没有手动连接的外层轨迹，也要保留各通道的原始失败原因。
        let metadata = attempt_metadata(None, "vivo", None, name, "auto");
        trace::run("device_connect", metadata, connect).await
    };
    if attempt.is_cancelled() {
        Err(attempt.cancellation_code().into())
    } else {
        result
    }
}

pub(crate) async fn subscribe_transport(
    addr: &str,
    connect_type: ConnectType,
    attempt: &crate::conn::ConnectionAttempt,
    callback: Arc<dyn Fn(Result<Vec<u8>, String>) + Send + Sync>,
) -> Result<(), String> {
    attempt.reset_link();
    trace::stage(
        "subscribe",
        json!({"transport":transport_name(connect_type)}),
    );
    let active_attempt = attempt.clone();
    let callback = Arc::new(move |result: Result<Vec<u8>, String>| {
        if active_attempt.is_cancelled() {
            return;
        }
        if let Err(error) = &result {
            active_attempt.record_link_loss(error);
        }
        callback(result);
    });
    let sub_addr = addr.to_owned();
    let native_attempt = attempt.clone();
    let mut call = tauri::async_runtime::spawn_blocking(move || {
        if native_attempt.is_cancelled() {
            return Err(CONNECT_CANCELLED.into());
        }
        bt().map_err(|error| error.to_string())?
            .subscribe(&sub_addr, callback, None)
            .map_err(|error| format!("订阅蓝牙通知失败: {error}"))
    });
    let result = tokio::select! {
        biased;
        _ = attempt.cancelled() => {
            interrupt_transport(addr, connect_type).await;
            let _ = call.await;
            return Err(CONNECT_CANCELLED.into());
        }
        result = &mut call => result,
    };
    result.map_err(|error| error.to_string())?
}

/// Interrupt the Android operation while retaining the transport routing entry
/// until the native worker returns and the address can be cleaned up.
pub(crate) async fn interrupt_transport(addr: &str, connect_type: ConnectType) {
    #[cfg(target_os = "android")]
    {
        let addr = addr.to_owned();
        let _ = tokio::task::spawn_blocking(move || {
            bluetooth::stdimp::android_session::interrupt(&addr)
        })
        .await;
        let _ = connect_type;
    }
    #[cfg(not(target_os = "android"))]
    let _ = (addr, connect_type);
}

pub(crate) async fn disconnect_transport(addr: &str) {
    let disconnect_addr = addr.to_owned();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        if let Ok(iface) = bt() {
            let _ = iface.disconnect(&disconnect_addr);
        }
    })
    .await;
}

fn native_cleanup_error(error: &str) -> bool {
    matches!(connection_error_code(error), "BT_SESSION_CLEANUP_TIMEOUT" | "BT_SESSION_CLEANUP_FAILED")
}

fn ensure_native_cleanup_finished(addr: &str) -> Result<(), String> {
    crate::conn::native_cleanup_lock(addr)
        .try_lock_owned()
        .map(|_| ())
        .map_err(|_| NATIVE_CLEANUP_TIMEOUT.into())
}

/// Close the native session, fail pending requests and remove its ECS device.
pub(crate) async fn teardown_device(addr: &str) {
    if ensure_native_cleanup_finished(addr).is_ok() {
        disconnect_transport(addr).await;
    }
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
                    .map_err(|error| classify_device_info_error(&format!("{error:#}")).message());
            }
            let link = crate::conn::get().and_then(|s| s.plugin_link(&addr).ok());
            let v = xiaomi_device_info(&addr).await?;
            if let Some(link) = link {
                crate::device_tools::remember_model(&link, &v.model, &v.product_device);
            }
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
#[derive(Debug, PartialEq, Eq)]
enum DeviceInfoFailure {
    Disconnected,
    Timeout,
    Failed,
}

impl DeviceInfoFailure {
    fn message(self) -> String {
        match self {
            Self::Disconnected => "DEVICE_INFO_DISCONNECTED: 读取设备信息时蓝牙已断开，请重连后再试",
            Self::Timeout => "DEVICE_INFO_TIMEOUT: 读取设备信息超时，请保持设备连接后再试",
            Self::Failed => "DEVICE_INFO_READ_FAILED: 无法读取设备信息，请重连后再试",
        }.into()
    }
}

fn classify_device_info_error(error: &str) -> DeviceInfoFailure {
    if is_xiaomi_transport_disconnect(error)
        || ["设备不存在", "组件未就绪", "设备未返回信息"].iter().any(|reason| error.contains(reason))
    {
        DeviceInfoFailure::Disconnected
    } else {
        let lower = error.to_ascii_lowercase();
        if ["timeout", "timed out", "超时"].iter().any(|reason| lower.contains(reason)) {
            DeviceInfoFailure::Timeout
        } else {
            DeviceInfoFailure::Failed
        }
    }
}

async fn xiaomi_device_info(addr: &str) -> Result<pb::xiaomi::protocol::DeviceInfo, String> {
    use corelib::device::xiaomi::components::info::InfoSystem;
    let rx = with_device_system::<InfoSystem, _, _>(addr, |sys| sys.request_device_info())
        .await
        .map_err(|_| DeviceInfoFailure::Disconnected.message())?;
    await_oneshot(rx, "设备未返回信息")
        .await
        .map_err(|error| classify_device_info_error(&format!("{error:#}")).message())
}

#[test]
fn distinguishes_device_info_disconnect_and_timeout() {
    assert_eq!(classify_device_info_error("Transport send failed: Disconnected"), DeviceInfoFailure::Disconnected);
    assert_eq!(classify_device_info_error("设备未返回信息"), DeviceInfoFailure::Disconnected);
    assert_eq!(classify_device_info_error("设备响应超时"), DeviceInfoFailure::Timeout);
    assert_eq!(classify_device_info_error("invalid device info message"), DeviceInfoFailure::Failed);
}

fn xiaomi_hardware_token(value: &str) -> Option<String> {
    let value = value.trim().to_ascii_lowercase();
    for prefix in ["miwear.watch.", "mijia.watch.", "lchz.watch."] {
        if let Some(token) = value.strip_prefix(prefix) {
            return Some(token.to_owned());
        }
    }
    match value.as_bytes() {
        [b'a'..=b'z', b'0'..=b'9', b'0'..=b'9', ..]
            if value.bytes().all(|byte| byte.is_ascii_alphanumeric()) => Some(value),
        _ => None,
    }
}

fn xiaomi_code_from_hardware_token(token: &str) -> Option<&'static str> {
    let mut base = token;
    while let Some(stripped) = ["lte", "cn", "gl", "tc", "in", "lj", "ys", "u"]
        .into_iter()
        .find_map(|suffix| base.strip_suffix(suffix))
    {
        base = stripped;
    }
    match base {
        "n66" | "n66nfc" | "m2345b1" | "m2346b1" => Some("xmb9"),
        "n67" | "n67nfc" | "m2401b1" | "m2402b1" => Some("xmb9p"),
        "o66" | "m2457b1" | "m2458b1" | "m2459b1" => Some("xmb10"),
        "o66nfc" | "m2456b1" => Some("xmb10nfc"),
        "p67" | "p67nfc" | "m2551b1" | "m2552b1" | "m2553b1" => Some("xmb10p"),
        "q66" | "m2616b1" | "m2618b1" | "m2619b1" => Some("xmb11"),
        "q66nfc" | "m2617b1" => Some("xmb11nfc"),
        "o65" | "m2427w1" => Some("xmrw5"),
        "o65m" | "m2428w1" => Some("xmrw5xring"),
        "p65" | "m2445w1" | "m2523w1" | "m2560w1" => Some("xmrw6"),
        "n62" | "m2313w1" | "m2311w1" | "m2323w1" => Some("xmws3"),
        "n62s" | "n62sw" | "m2312w1" => Some("xmws4sport"),
        "o62" | "m2425w1" | "m2424w1" => Some("xmws4"),
        "o62m" | "m2426w1" => Some("xmws4xring"),
        "o63" | "o63w" | "m2502w1" => Some("xmws441"),
        "p62" | "m2530w1" | "m2517w1" => Some("xmws5"),
        "q63" | "m2606w1" | "m2607w1" => Some("xmws541"),
        "o61" | "o61w" | "m2501w1" | "m2505w1" => Some("xmw5"),
        _ => None,
    }
}

fn xiaomi_firmware_code_for_device_code(code: &str) -> Option<&'static str> {
    match code {
        "xmb9" => Some("n66"),
        "xmb9p" => Some("n67"),
        "xmb10" => Some("o66"),
        "xmb10nfc" => Some("o66nfc"),
        "xmb10p" => Some("p67"),
        "xmb11" => Some("q66"),
        "xmb11nfc" => Some("q66nfc"),
        "xmrw5" => Some("o65"),
        "xmrw5xring" => Some("o65m"),
        "xmrw6" => Some("p65"),
        "xmws3" => Some("n62"),
        "xmws4" => Some("o62"),
        "xmws4sport" => Some("n62s"),
        "xmws4xring" => Some("o62m"),
        "xmws441" => Some("o63"),
        "xmws5" => Some("p62"),
        "xmws541" => Some("q63"),
        "xmw5" => Some("o61"),
        _ => None,
    }
}

fn is_xiaomi_cm_model_token(value: &str) -> bool {
    let Some(token) = xiaomi_hardware_token(value) else {
        return false;
    };
    let bytes = token.as_bytes();
    bytes.len() == 7
        && bytes[0] == b'm'
        && bytes[1..5].iter().all(|b| b.is_ascii_digit())
        && matches!(bytes[5], b'b' | b'w')
        && bytes[6].is_ascii_digit()
}

pub(crate) fn xiaomi_hardware_device_code(model: &str, product_device: &str) -> Option<&'static str> {
    match (xiaomi_hardware_token(model), xiaomi_hardware_token(product_device)) {
        (Some(model), Some(product_device)) => {
            let a = xiaomi_code_from_hardware_token(&model)?;
            let b = xiaomi_code_from_hardware_token(&product_device)?;
            // NFC 手环也会上报同代通用产品代号。只有通用代号可细化，两个具体硬件型号冲突时拒绝。
            match (a, b) {
                ("xmb10", "xmb10nfc") | ("xmb11", "xmb11nfc") if !is_xiaomi_cm_model_token(&model) => Some(b),
                ("xmb10nfc", "xmb10") | ("xmb11nfc", "xmb11") if !is_xiaomi_cm_model_token(&product_device) => Some(a),
                _ => (a == b).then_some(a),
            }
        }
        (Some(token), None) | (None, Some(token)) => xiaomi_code_from_hardware_token(&token),
        (None, None) => None,
    }
}

/// 仅用于扫描配对与屏幕预览。安装原生包时不能以蓝牙商品名替代硬件型号。
pub(crate) fn xiaomi_watch_name_code(value: &str) -> Option<&'static str> {
    let compact = value.to_ascii_lowercase().replace(|c: char| c.is_whitespace() || matches!(c, '_' | '-'), "");
    let name = ["小米手表", "小米watch", "xiaomiwatch", "miwatch"]
        .into_iter().find_map(|prefix| compact.strip_prefix(prefix))?;
    match name {
        n if n.starts_with("s4") && n.contains("41mm") => Some("xmws441"),
        n if n.starts_with("s4") && (n.contains("15周年") || n.contains("15th") || n.contains("玄戒")) => Some("xmws4xring"),
        n if n.starts_with("s4sport") => Some("xmws4sport"),
        n if n.starts_with("s4") => Some("xmws4"),
        n if n.starts_with("s5") && (n.contains("41mm") || n.contains("透明版")) => Some("xmws541"),
        n if n.starts_with("s5") => Some("xmws5"),
        n if n.starts_with('5') => Some("xmw5"),
        _ => None,
    }
}

pub(crate) fn supports_native_bin(code: &str) -> bool {
    matches!(code, "xmb9" | "xmb9p" | "xmb10" | "xmb10nfc" | "xmb10p" | "xmb11" | "xmb11nfc"
        | "xmrw5" | "xmrw5xring" | "xmrw6")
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
        let info = xiaomi_device_info(addr).await.map_err(|error| {
            if error.starts_with("DEVICE_INFO_DISCONNECTED:") {
                format!("install_preflight_disconnected: {error}")
            } else {
                error
            }
        })?;
        self.verify_info(&info.model, &info.product_device, &info.firmware_version)
    }

    fn verify_info(&self, model: &str, product_device: &str, firmware_version: &str) -> Result<(), String> {
        if self.firmware_version.is_empty()
            || firmware_version != self.firmware_version
            || model != self.model
            || product_device != self.product_device
        {
            return Err("设备型号或固件已变化，请重新选择安装包".into());
        }
        let expected_code = match self.device_code.as_str() {
            "xmb9nfc" | "xmb9tc" => "xmb9",
            "xmb9pnfc" | "xmb9ptc" => "xmb9p",
            "xmb10tc" => "xmb10",
            "xmb10pnfc" | "xmb10ptc" => "xmb10p",
            "xmb11tc" => "xmb11",
            code => code,
        };
        let resolved = xiaomi_hardware_device_code(model, product_device);
        match resolved {
            Some(code) if supports_native_bin(code) && code == expected_code => Ok(()),
            _ => Err(format!(
                "原生应用包体不适配当前设备型号（resolved={resolved:?}, expected={expected_code}, model={model}, product_device={product_device}）"
            )),
        }
    }

    /// 调用方先用实时蓝牙返回值验证 target，再发送其中可识别的硬件代号。
    /// 若蓝牙只返回 MxxxxB1/W1 硬件型号码且 product_device 为空，归一为内部固件代号，
    /// 保证在旧版服务端尚未收录该 Mxxxx 型号码时也能正常通过下载校验。
    pub(crate) fn download_device_model(&self) -> &str {
        let resolved = xiaomi_hardware_device_code(&self.model, &self.product_device);
        if resolved.is_some() && xiaomi_hardware_device_code("", &self.product_device) == resolved
            && !is_xiaomi_cm_model_token(&self.product_device)
        {
            &self.product_device
        } else if resolved.is_some() && xiaomi_hardware_device_code(&self.model, "") == resolved
            && !is_xiaomi_cm_model_token(&self.model)
        {
            &self.model
        } else if let Some(code) = resolved.and_then(xiaomi_firmware_code_for_device_code)
        {
            code
        } else if xiaomi_hardware_device_code("", &self.product_device).is_some() {
            &self.product_device
        } else {
            &self.model
        }
    }
}

const NATIVE_MIN_BATTERY: u32 = 15;

fn fmt_storage_size(bytes: u64) -> String {
    if bytes < 1_048_576 {
        format!("{} KB", (bytes / 1024).max(1))
    } else {
        format!("{:.1} MB", bytes as f64 / 1_048_576.0)
    }
}

fn check_native_battery(battery: Option<u32>) -> Result<(), String> {
    if let Some(pct) = battery {
        if pct <= 100 && pct < NATIVE_MIN_BATTERY {
            return Err(format!(
                "install_low_battery: 手环电量较低（当前 {pct}%），为避免安装中断请先充电至 {NATIVE_MIN_BATTERY}% 以上再试"
            ));
        }
    }
    Ok(())
}

pub(crate) fn check_native_storage(free_bytes: Option<u64>, package_bytes: usize) -> Result<(), String> {
    if let Some(free) = free_bytes {
        let need = package_bytes as u64;
        if package_bytes > 0 && free < need {
            return Err(format!(
                "install_low_storage: 手环剩余空间不足（约 {}，该原生应用需要约 {}），请先在管理页删除不需要的表盘再试",
                fmt_storage_size(free),
                fmt_storage_size(need)
            ));
        }
    }
    Ok(())
}

pub(crate) async fn check_native_battery_ready(addr: &str) -> Result<(), String> {
    let battery = tokio::time::timeout(
        std::time::Duration::from_secs(4),
        probe_device_status(addr),
    )
    .await
    .ok()
    .and_then(Result::ok);
    check_native_battery(battery)
}

#[cfg(test)]
mod firmware_target_tests {
    use super::{
        check_native_battery, check_native_storage, xiaomi_hardware_device_code, FirmwareTarget,
    };

    #[test]
    fn recognizes_live_hardware_identifiers_from_either_field() {
        for (model, expected) in [
            ("miwear.watch.n66cn", Some("xmb9")),
            ("miwear.watch.n66nfc", Some("xmb9")),
            ("miwear.watch.n66tc", Some("xmb9")),
            ("miwear.watch.n67nfc", Some("xmb9p")),
            ("miwear.watch.o66cn", Some("xmb10")),
            ("miwear.watch.o66nfc", Some("xmb10nfc")),
            ("miwear.watch.o66tc", Some("xmb10")),
            ("miwear.watch.o66lj", Some("xmb10")),
            ("miwear.watch.p67cn", Some("xmb10p")),
            ("miwear.watch.p67tc", Some("xmb10p")),
            ("miwear.watch.q66cn", Some("xmb11")),
            ("miwear.watch.q66nfc", Some("xmb11nfc")),
            ("miwear.watch.q66tc", Some("xmb11")),
            ("miwear.watch.q66u", Some("xmb11")),
            ("miwear.watch.q66ys", Some("xmb11")),
            ("miwear.watch.o65cn", Some("xmrw5")),
            ("miwear.watch.o65m", Some("xmrw5xring")),
            ("miwear.watch.o65mcn", Some("xmrw5xring")),
            ("miwear.watch.p65gl", Some("xmrw6")),
            ("miwear.watch.n62s", Some("xmws4sport")),
            ("M2312W1", Some("xmws4sport")),
            ("mijia.watch.o62", Some("xmws4")),
            ("M2425W1", Some("xmws4")),
            ("M2424W1", Some("xmws4")),
            ("mijia.watch.o62m", Some("xmws4xring")),
            ("M2426W1", Some("xmws4xring")),
            ("miwear.watch.o63gl", Some("xmws441")),
            ("M2502W1", Some("xmws441")),
            ("miwear.watch.p62", Some("xmws5")),
            ("miwear.watch.p62lte", Some("xmws5")),
            ("M2530W1", Some("xmws5")),
            ("M2517W1", Some("xmws5")),
            ("miwear.watch.q63", Some("xmws541")),
            ("miwear.watch.q63gl", Some("xmws541")),
            ("M2606W1", Some("xmws541")),
            ("M2607W1", Some("xmws541")),
            ("miwear.watch.o61", Some("xmw5")),
            ("miwear.watch.o61lte", Some("xmw5")),
            ("M2501W1", Some("xmw5")),
            ("M2505W1", Some("xmw5")),
            ("miwear.watch.q65acn", None),
            ("miwear.watch.q63mystery", None),
            ("lchz.watch.m67", None),
            ("lchz.watch.m66", None),
            ("miwear.watch.p623", None),
            ("miwear.watch.o65mystery", None),
            ("xmb11", None),
            ("小米手环 11", None),
        ] {
            assert_eq!(xiaomi_hardware_device_code(model, ""), expected, "{model}");
            assert_eq!(xiaomi_hardware_device_code("", model), expected, "{model}");
        }
        assert_eq!(xiaomi_hardware_device_code("miwear.watch.o65cn", "o65m"), None);
        assert_eq!(xiaomi_hardware_device_code("miwear.watch.q63", "q66"), None);
        assert_eq!(xiaomi_hardware_device_code("Xiaomi Smart Band 11", "Q66YS"), Some("xmb11"));
        assert_eq!(xiaomi_hardware_device_code("miwear.watch.q66nfccn", "q66"), Some("xmb11nfc"));
        assert_eq!(xiaomi_hardware_device_code("q66", "M2617B1"), Some("xmb11nfc"));
        assert_eq!(xiaomi_hardware_device_code("M2456B1", "o66"), Some("xmb10nfc"));
        assert_eq!(xiaomi_hardware_device_code("M2457B1", "o66nfc"), None);
        assert_eq!(xiaomi_hardware_device_code("M2617B1", "M2616B1"), None);
        assert_eq!(xiaomi_hardware_device_code("M2606W1", "p62"), None);
        assert_eq!(xiaomi_hardware_device_code("Xiaomi Watch S5", "q63"), Some("xmws541"));
    }

    #[test]
    fn firmware_target_checks_live_identity_and_the_native_allowlist() {
        let version = "3.101.043";
        for (device_code, model, product_device, accepted) in [
            ("xmb9nfc", "miwear.watch.n66nfccn", "n66", true),
            ("xmb10nfc", "miwear.watch.o66nfc", "o66", true),
            ("xmb11nfc", "Xiaomi Smart Band 11", "q66ys", false),
            ("xmb11nfc", "M2617B1", "q66", true),
            ("xmb11", "M2617B1", "q66", false),
            ("xmb10", "miwear.watch.o66nfc", "o66", false),
            ("xmb10nfc", "M2457B1", "o66", false),
            ("xmws541", "M2606W1", "q63", false),
            ("xmrw5xring", "miwear.watch.o65mcn", "o65m", true),
            ("xmrw5", "miwear.watch.o65mcn", "o65m", false),
            ("xmb11", "miwear.watch.q66ys", "o66", false),
            ("xmb11", "xmb11", "Xiaomi Smart Band 11", false),
            ("xmb11", "miwear.watch.q63", "", false),
            ("xmws3", "miwear.watch.n62s", "", false),
            ("xmws4", "mijia.watch.o62", "", false),
            ("xmws5", "miwear.watch.p62lte", "", false),
        ] {
            let mut target = FirmwareTarget {
                device_code: device_code.into(),
                model: model.into(),
                product_device: product_device.into(),
                firmware_version: version.into(),
            };
            assert_eq!(target.verify_info(model, product_device, version).is_ok(), accepted, "{device_code} {model}");
            if accepted {
                let download = target.download_device_model();
                assert_eq!(xiaomi_hardware_device_code(download, ""), xiaomi_hardware_device_code(model, product_device));
            }
            assert!(target.verify_info(model, product_device, "3.101.044").is_err());
            assert!(target.verify_info("changed model", product_device, version).is_err());
            assert!(target.verify_info(model, "changed product", version).is_err());
            target.firmware_version.clear();
            assert!(target.verify_info(model, product_device, "").is_err());
        }
        let target = FirmwareTarget {
            device_code: "xmb11".into(),
            model: "miwear.watch.q66ys".into(),
            product_device: String::new(),
            firmware_version: version.into(),
        };
        assert_eq!(target.download_device_model(), "miwear.watch.q66ys");

        for (device_code, model, expected_download) in [
            ("xmb9", "M2345B1", "n66"),
            ("xmb9", "M2346B1", "n66"),
            ("xmb9p", "M2401B1", "n67"),
            ("xmb9p", "M2402B1", "n67"),
            ("xmb10nfc", "M2456B1", "o66nfc"),
            ("xmb10", "M2457B1", "o66"),
            ("xmb10p", "M2551B1", "p67"),
            ("xmb10p", "M2553B1", "p67"),
            ("xmb11", "M2616B1", "q66"),
            ("xmb11nfc", "M2617B1", "q66nfc"),
            ("xmrw5", "M2427W1", "o65"),
            ("xmrw5xring", "M2428W1", "o65m"),
            ("xmrw6", "M2523W1", "p65"),
        ] {
            let cm_target = FirmwareTarget {
                device_code: device_code.into(),
                model: model.into(),
                product_device: String::new(),
                firmware_version: version.into(),
            };
            assert!(cm_target.verify_info(model, "", version).is_ok(), "{device_code} {model}");
            assert_eq!(cm_target.download_device_model(), expected_download, "{device_code} {model}");
        }
    }

    #[test]
    fn native_battery_and_storage_checks_block_unsafe_states_and_allow_unknowns() {
        assert!(check_native_battery(None).is_ok());
        assert!(check_native_battery(Some(101)).is_ok());
        assert!(check_native_battery(Some(15)).is_ok());
        assert!(check_native_battery(Some(80)).is_ok());
        assert!(check_native_battery(Some(100)).is_ok());
        assert!(check_native_battery(Some(0)).is_err());
        assert!(check_native_battery(Some(14)).is_err());

        assert!(check_native_storage(None, 2 * 1_048_576).is_ok());
        assert!(check_native_storage(Some(500 * 1024), 512 * 1024).is_err());
        assert!(check_native_storage(Some(512 * 1024), 512 * 1024).is_ok());
        assert!(check_native_storage(Some(4 * 1_048_576), 2 * 1_048_576).is_ok());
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
    if size == 0 {
        Err("本地安装文件为空".into())
    } else if size > MAX_LOCAL_INSTALL_BYTES {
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
        .map_err(|_| "安装压缩包损坏，无法读取")?;
    let mut remaining = MAX_LOCAL_ZIP_BYTES;
    let mut paths = std::collections::HashSet::new();
    for index in 0..zip.len() {
        let entry = zip.by_index(index).map_err(|_| "压缩包文件损坏或已加密，无法读取")?;
        let name = entry.name().trim_end_matches('/');
        if name.is_empty() || name.starts_with('/') || name.contains(['\\', ':'])
            || name.split('/').any(|part| part == "..") || name.chars().any(char::is_control)
        {
            return Err("压缩包文件路径非法或越界".into());
        }
        if !paths.insert(name.to_owned()) {
            return Err("压缩包文件路径重复或文件与目录同名".into());
        }
        let size = entry.size();
        if size > remaining || size > MAX_LOCAL_INSTALL_BYTES as u64 {
            return Err("安装压缩包解压后太大".into());
        }
        if std::io::copy(&mut entry.take(size + 1), &mut std::io::sink())
            .map_err(|_| "安装压缩包损坏，校验失败")? != size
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
        .map_err(|_| "安装文件数据不完整，无法解码")?;
    validate_local_install_package(&bytes)?;
    Ok(bytes)
}

pub(crate) fn extract_install_watchface_bin(data: &[u8]) -> Option<Vec<u8>> {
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

const INVALID_WATCHFACE_ARCHIVE: &str = "表盘压缩包内编号不一致或缺少有效表盘文件，已停止安装";

struct ArchivedWatchface {
    id: String,
    name: String,
    native: bool,
}

// MWZ 可能已经被识别为 WatchFace。预览、卸载前检查与改号后检查都以实际 bin 为准。
fn archived_watchface(
    bytes: &[u8],
    ext: &str,
    kind: FileType,
) -> Result<Option<ArchivedWatchface>, String> {
    let required = ext.eq_ignore_ascii_case("mwz")
        || (kind == FileType::WatchFace && bytes.starts_with(b"PK"));
    if !required && kind != FileType::Zip {
        return Ok(None);
    }
    let Some(bin) = extract_install_watchface_bin(bytes) else {
        return if required { Err(INVALID_WATCHFACE_ARCHIVE.into()) } else { Ok(None) };
    };
    let header = crate::watchface_bin::parse_header(&bin).map_err(|_| INVALID_WATCHFACE_ARCHIVE)?;
    let config = corelib::device::xiaomi::config::ResConfig::default();
    let read_id = |data: &[u8]| corelib::device::xiaomi::resutils::get_watchface_id(data, &config);
    let id = read_id(&bin).ok_or(INVALID_WATCHFACE_ARCHIVE)?;
    if read_id(bytes).as_ref() != Some(&id) {
        return Err(INVALID_WATCHFACE_ARCHIVE.into());
    }
    Ok(Some(ArchivedWatchface {
        id,
        name: header.name,
        native: crate::watchface_bin::is_native_app_bin(&bin),
    }))
}

/// 从快应用 .rpk（ZIP）里的 manifest.json 读出包名。
pub(crate) fn rpk_package_name(data: &[u8]) -> Option<String> {
    match rpk_package_name_from_reader(std::io::Cursor::new(data)) {
        RpkPackageLookup::Found(package) => Some(package),
        _ => None,
    }
}

/// 已购包在进入通用安装入口前先确认类型，避免同为 .rpk 的表盘进入替换流程。
pub(crate) fn paid_quick_app_package(
    data: &[u8],
    is_vivo: bool,
    manifest_package: Option<&str>,
    selected_package: Option<&str>,
) -> Result<String, String> {
    if crate::vivo::is_dial_rpk(data) {
        return Err("这是 vivo 表盘，不能作为快应用安装".into());
    }
    if crate::vivo::has_vru_entry(data) != is_vivo {
        return Err("该快应用与当前设备品牌不匹配".into());
    }
    let package = if is_vivo {
        crate::vivo::inspect_quick_app(data)
            .map_err(|_| "不是有效的 vivo 快应用包")?
            .package
    } else {
        rpk_package_name(data).ok_or("快应用安装包的包名无效")?
    };
    if [manifest_package, selected_package]
        .into_iter()
        .flatten()
        .any(|name| name != package)
    {
        return Err("快应用安装包的包名不匹配".into());
    }
    Ok(package)
}

pub(crate) enum RpkPackageLookup {
    Found(String),
    MissingManifest,
    InvalidManifest(String),
    InvalidArchive(String),
}

pub(crate) fn rpk_package_name_from_reader(
    reader: impl std::io::Read + std::io::Seek,
) -> RpkPackageLookup {
    use self::RpkPackageLookup::*;
    let manifest = match read_rpk_manifest(reader) {
        Ok(manifest) => manifest,
        Err(error) => return error,
    };
    match manifest.get("package").and_then(|value| value.as_str()).map(str::trim) {
        Some(package) if pluginsystem::device_transfer::valid_quickapp_package_name(package) => {
            Found(package.to_owned())
        }
        _ => InvalidManifest("无法识别小米快应用，请重新下载安装包".into()),
    }
}

fn read_rpk_manifest(
    reader: impl std::io::Read + std::io::Seek,
) -> Result<serde_json::Value, RpkPackageLookup> {
    use self::RpkPackageLookup::*;
    use std::io::Read;

    const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
    let invalid_archive = || InvalidArchive("快应用压缩包损坏，无法读取".into());
    let mut archive = match zip::ZipArchive::new(reader) {
        Ok(archive) => archive,
        Err(_) => return Err(invalid_archive()),
    };
    let mut root = None;
    let mut nested = None;
    for i in 0..archive.len() {
        // Validate each local header without decompressing unrelated entries.
        let file = match archive.by_index_raw(i) {
            Ok(file) => file,
            Err(_) => return Err(invalid_archive()),
        };
        let name = file.name();
        if name.eq_ignore_ascii_case("manifest.json") {
            root.get_or_insert(i);
        } else if std::path::Path::new(name).file_name().and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("manifest.json"))
        {
            nested.get_or_insert(i);
        }
    }
    let Some(index) = root.or(nested) else {
        return Err(MissingManifest);
    };
    let file = match archive.by_index(index) {
        Ok(file) => file,
        Err(_) => return Err(InvalidManifest("无法读取快应用清单".into())),
    };
    let too_large = || InvalidManifest("快应用清单超过 1 MiB".into());
    if file.size() > MAX_MANIFEST_BYTES {
        return Err(too_large());
    }
    let mut buf = Vec::new();
    if file.take(MAX_MANIFEST_BYTES + 1).read_to_end(&mut buf).is_err() {
        return Err(InvalidManifest("快应用清单损坏，无法读取".into()));
    }
    if buf.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(too_large());
    }
    // 导出工具偶尔带 BOM，serde_json 不认。
    let body = buf.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&buf);
    serde_json::from_slice(body)
        .map_err(|_| InvalidManifest("快应用清单格式错误".into()))
}

fn rpk_label(value: &serde_json::Value) -> Option<String> {
    value.as_str().map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control))
        .map(str::to_owned)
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
    install_local_bytes(app, addr, file_data, ext, None)
        .await
        .map(|_| "安装完成".to_string())
}

// 外部文件的来源未知。只有传输成功后才撤销相同目标的旧渠道归属。
async fn install_local_bytes(
    app: &tauri::AppHandle,
    addr: &str,
    bytes: Vec<u8>,
    ext: String,
    rewrite: Option<String>,
) -> Result<Option<String>, String> {
    use tauri::Manager;
    let package = if ext.eq_ignore_ascii_case("rpk") && !crate::vivo::is_dial_rpk(&bytes) {
        rpk_package_name(&bytes)
    } else { None };
    let id = install_file_bytes_id(app, addr, bytes, ext, rewrite).await?;
    if let Some(package) = package {
        if let Some(state) = app.try_state::<AppState>() {
            crate::market::forget_package(&state, addr, &package);
        }
    } else if let Some(wid) = id.as_deref() {
        crate::market::forget_install_by_watchface_id(app, addr, wid);
    }
    Ok(id)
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
fn vivo_progress_sink(
    app: &tauri::AppHandle,
    stats: Arc<parking_lot::Mutex<(u64, u64)>>,
) -> Option<Arc<dyn Fn(u64, u64) + Send + Sync>> {
    let app_handle = app.clone();
    let last_emit = std::sync::atomic::AtomicU64::new(0);
    Some(Arc::new(move |sent, total| {
        *stats.lock() = (sent, total);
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
    last_stage: Arc<std::sync::Mutex<Option<&'static str>>>,
) -> corelib::device::watchface::VivoStageCb {
    use corelib::device::watchface::VivoInstallStage;
    let app = app.clone();
    let trace_id = trace::current_id();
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
        crate::diag::update_install_stage(trace_id.as_deref(), name);
        emit_install_event(
            &app,
            "wf-install-stage",
            serde_json::json!({ "stage": name }),
        );
    })
}

/// 把 core 的稳定错误前缀翻成买家能照着做的一句话。
fn humanize_vivo_install_error(err: &str) -> String {
    if err.contains("vivo quick-app v1 install rejected by watch") {
        return "手表拒绝安装，请检查剩余空间，并确认这款快应用支持当前手表".into();
    }
    if let Some((_, rest)) = err.split_once("vivo_install:watch_rejected") {
        return if rest.split_whitespace().next() == Some("code=5") {
            "手表拒绝安装，可能是空间不足或与已装表盘冲突。请先清理空间，若已装过这款表盘，可先卸载旧版再试".into()
        } else {
            "手表拒绝安装，请检查剩余空间，并确认安装包支持这款手表".into()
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
        return format!("传输中断，手表在{stage}没有回复。请重新连接手表后重试");
    }
    if err.contains("Vivo dial install response not received")
        || err.contains("Vivo BleAppInstallReq response not received")
    {
        return "安装未确认，手表没有及时回复。请先在手表上查看是否已装上，避免重复安装".into();
    }
    if err.contains("vivo_install:result_timeout") {
        if err.contains("(quickapp)") {
            return "安装未确认，手表没有及时回复。请先查看手表上的应用列表，确认没装上再重试".into();
        }
        return "安装未确认，手表没有及时回复。请先重启手表，暂时不要切换表盘，确认表盘列表稳定后再重试"
            .to_string();
    }
    if err.contains("response not received")
        || err.contains("receiver dropped")
        || err.contains("Disconnected")
        || err.contains("disconnected")
    {
        return "连接断开，安装没有完成。请重连后重试".to_string();
    }
    if err.contains("manifest") || err.contains("dial_id resolved to 0") {
        return "无法识别安装包，请重新下载适配这款手表的版本".into();
    }
    "安装失败，请检查手表连接和剩余空间后重试".into()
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

pub(crate) fn record_vivo_dial_result(
    stage: &str,
    (sent, total): (u64, u64),
    error: Option<&str>,
) {
    let details = json!({
        "ok": error.is_none(), "last_stage": stage, "sent_bytes": sent, "total_bytes": total,
        "error": error.map(|raw| trace::safe_text(raw, 450)),
    });
    trace::stage("vivo_dial_result", details.clone());
    let mut context = details;
    context["phase"] = json!(if error.is_some() { "failed" } else { "done" });
    context["error_code"] = json!(error.map(|raw| vivo_install_error_kind(raw).unwrap_or("vivo_install_failed")));
    crate::diag::update_context("install", context);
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
    let bytes = file_data.len() as u64;
    let (dial_id, package, version_name, version_code) =
        crate::vivo::inspect_dial(&file_data).map_err(|e| {
            record_vivo_dial_result("inspect", (0, bytes), Some(&format!("{e:#}")));
            format!("表盘文件解析失败：{e:#}")
        })?;
    if dial_id == 0 {
        record_vivo_dial_result("inspect", (0, bytes), Some("dial_id resolved to 0"));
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
    crate::diag::update_context("install", base);
    trace::stage("vivo_dial_push", json!({"bytes": bytes}));
    let stats = Arc::new(parking_lot::Mutex::new((0, bytes)));
    let progress = vivo_progress_sink(app, stats.clone());
    let last_stage: Arc<std::sync::Mutex<Option<&'static str>>> =
        Arc::new(std::sync::Mutex::new(None));
    let stage = Some(vivo_stage_sink(app, Arc::clone(&last_stage)));
    let result = crate::vivo::install_dial(addr, file_data, progress, stage).await;
    let phase = last_stage.lock().ok().and_then(|g| *g).unwrap_or("push");
    let raw = result.err().map(|e| format!("{e:#}"));
    record_vivo_dial_result(phase, *stats.lock(), raw.as_deref());
    if let Some(error) = raw {
        return Err(format!("安装失败：{}", humanize_vivo_install_error(&error)));
    }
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
    let progress = vivo_progress_sink(app, stats.clone());
    let result = crate::vivo::install_quick_app(addr, file_data, progress).await;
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
    install_file_bytes_inner(app, addr, file_data, ext, rewrite_watchface_id, protect_previous, None, None, None).await
}

pub(crate) async fn install_native_bin(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    target: &FirmwareTarget,
) -> Result<Option<String>, String> {
    install_file_bytes_inner(app, addr, file_data, "bin".into(), None, false, Some(target), None, None).await
}

pub(crate) async fn install_paid_bytes(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    ext: String,
    firmware_target: Option<&FirmwareTarget>,
    control: &crate::paid::PaidInstallControl,
    generation: u64,
    target: crate::paid::PaidTarget<'_>,
) -> Result<Option<String>, String> {
    install_file_bytes_inner(app, addr, file_data, ext, None, false, firmware_target, Some((control, generation, target)), None).await
}

const INSTALL_SESSION_NOT_READY: &str = "install_session_not_ready: 设备会话未就绪，请重新连接后再安装";
const INSTALL_TARGET_CHANGED: &str = "install_target_changed: 所选设备连接已变化，请重新选择后再安装";

fn check_install_selection(addr: &str, generation: Option<u64>) -> Result<(), String> {
    if let Some(sup) = crate::conn::get() {
        if generation.is_none() {
            return Err(INSTALL_SESSION_NOT_READY.into());
        }
        if sup.install_generation(addr) != generation {
            return Err(INSTALL_TARGET_CHANGED.into());
        }
    }
    Ok(())
}

fn submit_install_write<T>(
    addr: &str,
    generation: Option<u64>,
    control: Option<&crate::paid::PaidInstallControl>,
    submit: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let submit = || {
        if let Some(control) = control {
            control.begin_write()?;
        }
        submit()
    };
    match crate::conn::get() {
        Some(sup) => sup.with_install_selection(
            addr, generation.ok_or(INSTALL_SESSION_NOT_READY)?, submit,
        ).ok_or(INSTALL_TARGET_CHANGED)?,
        None => submit(),
    }
}

pub(crate) async fn install_trial_bytes(
    app: &tauri::AppHandle,
    addr: &str,
    bytes: Vec<u8>,
    ext: &str,
    target: Option<&FirmwareTarget>,
    generation: u64,
) -> Result<Option<String>, String> {
    install_file_bytes_inner(app, addr, bytes, ext.into(), None, false, target, None, Some(generation)).await
}

async fn install_file_bytes_inner(
    app: &tauri::AppHandle,
    addr: &str,
    file_data: Vec<u8>,
    ext: String,
    rewrite_watchface_id: Option<String>,
    protect_previous: bool,
    firmware_target: Option<&FirmwareTarget>,
    paid: Option<(&crate::paid::PaidInstallControl, u64, crate::paid::PaidTarget<'_>)>,
    trial_generation: Option<u64>,
) -> Result<Option<String>, String> {
    static INSTALL_ATTEMPT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    crate::diag::trace::stage("wait_install_lock", serde_json::Value::Null);
    let supervisor = crate::conn::get();
    let generation = paid.map(|(_, generation, _)| generation).or(trial_generation).or_else(|| {
        supervisor.as_ref().and_then(|sup| sup.install_generation(addr))
    });
    let control = paid.map(|(control, _, _)| control);
    let mut paid_target = paid.map(|(_, _, target)| target);
    let install = crate::plugin::device_transfer_lock(addr);
    let _install = match control {
        Some(control) => control.until_cancelled(install.lock()).await?,
        None => install.lock().await,
    };
    let _transfer = pluginsystem::begin_resource_transfer();
    check_install_selection(addr, generation)?;
    if let Some((control, generation, _)) = paid {
        let sup = supervisor.as_ref().ok_or(INSTALL_SESSION_NOT_READY)?;
        if let Some(target) = paid_target.as_mut() {
            control.until_cancelled(target.verify(addr, sup, generation)).await??;
        }
    }
    let mut link_started_at = supervisor.as_ref().and_then(|sup| sup.install_link_started_at());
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
    let vivo_dev = supervisor.as_ref()
        .and_then(|sup| sup.desired_addr(crate::conn::DevBrand::Vivo))
        .is_some_and(|target| target.eq_ignore_ascii_case(addr))
        || crate::vivo::is_vivo(addr).await;
    if vivo_dev {
        crate::diag::trace::stage("check_device_session", serde_json::json!({"platform": "vivo"}));
        // 握手闸门：ECS 实体可能残留在「连过但没认证」的状态，不能直接发安装请求。
        if !crate::vivo::is_handshake_ok(addr).await {
            return Err(INSTALL_SESSION_NOT_READY.into());
        }
        if let Some(session) = trial_generation {
            if let Ok((id, _, _, _)) = crate::vivo::inspect_dial(&file_data) {
                if id == 0 { return Err("表盘编号无效".into()); }
                crate::paid::prepare_vivo_trial(app, addr, &id.to_string(), file_data.len() as u64, session).await?;
            }
        }
        submit_install_write(addr, generation, control, || Ok(()))?;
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
    if ext.eq_ignore_ascii_case("canopus") || file_type == FileType::Canopus {
        return Err("请通过模块入口安装，先在手环激活 Canopus".into());
    }
    if ext.eq_ignore_ascii_case("crpack") || file_type == FileType::ResourcePack {
        return Err("请通过资源包入口导入，先在手环启用 Corona".into());
    }
    if ext.eq_ignore_ascii_case("rpk") {
        file_type = FileType::ThirdPartyApp;
    }
    let archived = archived_watchface(&file_data, &ext, file_type)?;
    if archived.is_some() {
        file_type = FileType::WatchFace;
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
    let original_id = if let Some(face) = &archived {
        Some(face.id.clone())
    } else if matches!(data_type, MassDataType::Watchface) {
        resolve_watchface_id(addr, &file_data).await
    } else {
        None
    };
    if let Some(id) = original_id.as_deref() {
        if id.trim().starts_with("1209") {
            return Err("watchface_restricted_or_corrupt: 表盘文件已损坏".to_string());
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
                    return Err("invalid_watchface_id: 表盘 ID 需要 9 或 12 位字母数字".to_string());
                }
                let res_config = corelib::device::xiaomi::config::ResConfig::default();
                corelib::device::xiaomi::resutils::set_watchface_id_vec(
                    &mut file_data,
                    &res_config,
                    new_id,
                )
                .map_err(|e| format!("invalid_watchface_id: 复写表盘 ID 失败：{e}"))?;
                if archived.is_some()
                    && !archived_watchface(&file_data, &ext, file_type)?.is_some_and(|f| f.id == new_id)
                {
                    return Err(INVALID_WATCHFACE_ARCHIVE.into());
                }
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
    // 本地导入表盘原生应用：即使未经过线上规格匹配，也必须核对精确机型、可读固件、电量与剩余空间，防止错装。
    let local_native_bin = is_watchface
        && firmware_target.is_none()
        && archived.as_ref().map_or_else(
            || crate::watchface_bin::is_native_app_bin(&file_data), |face| face.native,
        );
    if local_native_bin {
        let info = device_get_data(addr.to_owned(), "info".into())
            .await
            .map_err(|_| "暂时无法读取手环硬件型号和固件，请重连后再安装本地原生应用".to_string())?;
        let model = info["model"].as_str().unwrap_or_default();
        let product = info["productDevice"]
            .as_str()
            .or_else(|| info["product_device"].as_str())
            .unwrap_or_default();
        let fw = info["firmwareVersion"]
            .as_str()
            .or_else(|| info["firmware_version"].as_str())
            .map(str::trim)
            .unwrap_or_default();
        let code = xiaomi_hardware_device_code(model, product);
        let code = code.ok_or("暂时无法读取手环硬件型号和固件")?;
        if !supports_native_bin(code) {
            return Err("当前设备暂不支持表盘原生应用".into());
        }
        if fw.is_empty() {
            return Err("暂时无法读取手环硬件型号和固件".into());
        }
        check_native_battery_ready(addr).await?;
        check_native_storage(free_before, install_bytes)?;
    }
    // 留档：安装成功后把 .bin 存到 <data>/watchface_archive/<MAC>/<id>.bin
    // （编辑「已装表盘」的唯一数据源：设备上的表盘无法回读，必须安装时留档）
    // **必须在复写 ID 之后取**：留档要与真正装上去的那份字节一致。
    let archive_copy: Option<Vec<u8>> = if matches!(data_type, MassDataType::Watchface) {
        Some(file_data.clone())
    } else {
        None
    };

    // 同 ID 表盘处理：
    // - **没复写**：先卸载再装（同版本或降级直接覆盖会被设备拒绝）
    // - **复写了**：新 ID 必须没被占用 —— 占用就明确拒绝，**绝不卸载别人的表盘**
    //   （这正是这次要解决的问题：撞 ID 时把另一张顶掉）
    let mut removed_previous = false;
    let mut removed_same_id = false;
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
                    trace::stage("replacement_uninstall", json!({
                        "uninstall_confirmed": false, "recovery_available": recovery_available,
                    }));
                    let uninstall = uninstall_xiaomi_watchface(addr, &id, generation, control).await;
                    let error = uninstall.as_ref().err().map(|error| trace::safe_text(&format!("{error:#}"), 450));
                    trace::stage("replacement_uninstall_result", json!({
                        "uninstall_confirmed": uninstall.is_ok(), "recovery_available": recovery_available,
                        "error": error,
                    }));
                    if let Some(error) = error {
                        crate::diag::update_context("install", json!({
                            "phase": "failed", "error_code": "dial_replacement_interrupted",
                            "uninstall_confirmed": false, "recovery_available": recovery_available,
                            "replacement_error": &error,
                        }));
                        return Err(replacement_error(false, recovery_available, &error));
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
            match uninstall_if_exists(addr, &id, generation, control).await {
                Ok(true) => {
                    log::info!("[install] 设备已有同 ID 表盘 {id}，已先卸载再安装");
                    removed_same_id = true;
                }
                Ok(false) => {}
                Err(e) => log::warn!("[install] 预处理（同 ID 卸载）失败，继续尝试安装: {e}"),
            }
        }
    }

    if firmware_target.is_some() {
        let effective_free = if removed_same_id {
            device_free_bytes(addr).await
        } else {
            free_before
        };
        check_native_storage(effective_free, install_bytes)?;
    }

    // 表盘已有留档副本，其余类型保留原始字节，重试时可直接重发。
    let retry_bytes = (!is_watchface && generation.is_some()).then(|| file_data.clone());
    let mut result = send_xiaomi_install(
        app,
        addr,
        data_type,
        file_data,
        package_name.as_deref(),
        watchface_id.as_deref(),
        generation,
        control,
    )
    .await;
    let request_unsent = result.as_ref().is_err_and(|error| error == INSTALL_SESSION_NOT_READY);
    if let (Err(reason), Some(sup), Some(generation), Some(bytes)) = (
        &result,
        supervisor.as_ref(),
        generation,
        retry_bytes.as_ref().or(archive_copy.as_ref()),
    ) {
        let transfer_interrupted = (is_watchface || is_quickapp)
            && (install_transfer_lost(reason)
                || (reason.contains("timed out waiting for install prepare response")
                    && !sup.install_link_ready(addr, generation)));
        if request_unsent || transfer_interrupted {
            log::warn!("[install] transfer interrupted; waiting for reconnect: {reason}");
            emit_install_event(app, "wf-install-stage", serde_json::json!({ "stage": "reconnecting" }));
            sup.request_install_reconnect(addr, generation, link_started_at, reason);
            // Allow the supervisor to replace the socket while the install waits.
            drop(busy.take());
            result = Err(if request_unsent { reason.clone() } else { format!("dial_transfer_lost: {reason}") });
            trace::stage("wait_reconnect", json!({"request_unsent": request_unsent}));
            let wait = sup.wait_for_install_reconnect(addr, generation, link_started_at);
            let reconnected = match control {
                Some(control) => control.until_cancelled(wait).await?,
                None => wait.await,
            };
            check_install_selection(addr, Some(generation))?;
            crate::diag::trace::stage("reconnect_result", serde_json::json!({"ready": reconnected}));
            if reconnected {
                // Let the supervisor finish publishing the restored connection before writing.
                let connection = tokio::time::timeout(
                    std::time::Duration::from_secs(2),
                    crate::conn::connection_lock(addr).lock_owned(),
                )
                .await;
                if connection.is_ok()
                    && sup.install_link_ready(addr, generation)
                    && crate::conn::page_available(app)
                {
                    busy = crate::conn::busy_guard();
                    drop(connection);
                    if let Some(target) = paid_target.as_mut() {
                        target.verify(addr, sup, generation).await?;
                    }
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
                        Some(generation),
                        control,
                    )
                    .await;
                }
            }
        }
    }

    // 协议回包暂未就绪或设备正忙时继续持有忙碌 guard，等设备空出后在当前链路等待重试。
    if !request_unsent && let Some(first_reason) = result.as_ref().err().cloned() {
        let delays = prepare_retry_delays(&first_reason);
        for (attempt, delay_secs) in delays.iter().copied().enumerate() {
            let Some(reason) = result.as_ref().err() else {
                break;
            };
            if attempt > 0 && !install_prepare_busy(reason) {
                break;
            }
            let busy_retry = install_prepare_busy(reason);
            crate::diag::trace::stage(
                "wait_device_prepare_retry",
                serde_json::json!({ "attempt": attempt + 1, "delay_secs": delay_secs, "busy": busy_retry }),
            );
            log::warn!(
                "[install] 设备暂未就绪（busy={busy_retry}），等待 {delay_secs} 秒后在当前连接重试第 {} 次: {reason}",
                attempt + 1
            );
            if busy_retry {
                emit_install_event(app, "wf-install-stage", serde_json::json!({ "stage": "waiting_busy" }));
            }
            tokio::time::sleep(std::time::Duration::from_secs(delay_secs)).await;
            let same_link = crate::conn::page_available(app)
                && supervisor.as_ref().is_none_or(|sup| {
                    generation.is_some_and(|generation| {
                        sup.install_link_started_at() == link_started_at
                            && sup.install_link_ready(addr, generation)
                    })
                });
            if !same_link {
                break;
            }
            let Some(bytes) = retry_bytes.as_ref().or(archive_copy.as_ref()).cloned() else {
                break;
            };
            if let Some(target) = firmware_target {
                target.verify(addr).await?;
            }
            emit_install_event(
                app,
                "wf-install-stage",
                serde_json::json!({ "stage": if busy_retry { "retrying_busy" } else { "retrying" } }),
            );
            result = send_xiaomi_install(
                app,
                addr,
                data_type,
                bytes,
                package_name.as_deref(),
                watchface_id.as_deref(),
                generation,
                control,
            )
            .await;
        }
    }
    let _busy = busy;
    if result.as_ref().is_err_and(|error| error == crate::paid::CANCELLED_BY_USER) {
        return Err(crate::paid::CANCELLED_BY_USER.into());
    }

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
        if (is_watchface || is_quickapp)
            && raw != INSTALL_SESSION_NOT_READY
            && raw != INSTALL_TARGET_CHANGED
            && !install_transfer_lost(&raw)
        {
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
        // 试用包只在内存中传输，不写入可编辑的表盘留档。
        if let (Some(bytes), Some(id)) = (archive_copy.filter(|_| trial_generation.is_none()), resolved_id.as_deref()) {
            let is_native = firmware_target.is_some()
                || crate::watchface_bin::is_native_app_bin(&bytes)
                || (bytes.starts_with(b"PK\x03\x04")
                    && extract_install_watchface_bin(&bytes)
                        .as_deref()
                        .is_some_and(crate::watchface_bin::is_native_app_bin));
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
            let details = json!({
                "phase": "failed", "error_code": "dial_replacement_interrupted",
                "uninstall_confirmed": removed_previous, "recovery_available": recovery_available,
                "error": trace::safe_text(&error, 450),
            });
            trace::stage("replacement_install_failed", details.clone());
            crate::diag::update_context("install", details);
            replacement_error(removed_previous, recovery_available, &error)
        } else {
            error
        }
    })
}

fn emit_install_event(app: &tauri::AppHandle, event: &str, payload: serde_json::Value) {
    crate::conn::emit_if_available(app, event, payload);
}

const MASS_PREPARE_NOT_READY: &str = "mass data prepare was not ready";
const INSTALL_PREPARE_FAILED: &str = "install prepare failed with status:";

fn install_transfer_lost(reason: &str) -> bool {
    let reason = reason.to_ascii_lowercase();
    if reason.contains(MASS_PREPARE_NOT_READY) || reason.contains("install_result_unknown:") {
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

fn install_prepare_busy(reason: &str) -> bool {
    let lower = reason.to_ascii_lowercase();
    if let Some((_, status)) = lower.split_once(INSTALL_PREPARE_FAILED) {
        let token = status
            .trim_start()
            .split(|ch: char| !ch.is_ascii_alphanumeric() && ch != '_')
            .next();
        if token == Some("busy") {
            return true;
        }
    }
    if let Some((_, status)) = lower.split_once(MASS_PREPARE_NOT_READY) {
        let token = status
            .trim_start()
            .strip_prefix('(')
            .and_then(|s| s.split([',', ')']).next())
            .map(str::trim);
        if token == Some("busy") {
            return true;
        }
    }
    false
}

fn mass_prepare_can_retry(reason: &str) -> bool {
    if install_prepare_busy(reason) {
        return true;
    }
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

fn prepare_retry_delays(reason: &str) -> &'static [u64] {
    if install_prepare_busy(reason) {
        &[3, 5]
    } else if mass_prepare_can_retry(reason) {
        &[2]
    } else {
        &[]
    }
}

#[cfg(test)]
mod install_error_tests {
    use super::{install_prepare_busy, install_transfer_lost, mass_prepare_can_retry, prepare_retry_delays};

    #[test]
    fn vivo_messages_keep_recovery_hints_and_error_categories() {
        for (raw, kind, hint) in [
            ("vivo_install:watch_rejected code=5 (dial)", "watch_rejected", "清理空间"),
            ("vivo_install:watch_rejected code=51", "watch_rejected", "安装包"),
            ("vivo quick-app v1 install rejected by watch: code=5", "watch_rejected", "快应用"),
            ("vivo_install:ack_timeout stage=end", "ack_timeout", "重新连接"),
            ("vivo_install:result_timeout", "result_timeout", "暂时不要切换表盘"),
            ("vivo_install:result_timeout (quickapp)", "result_timeout", "应用列表"),
            ("Disconnected", "disconnected", "重连"),
        ] {
            let message = super::humanize_vivo_install_error(raw);
            assert!(message.contains(hint) && !message.contains("code") && !message.contains("ID"));
            assert_eq!(super::vivo_install_error_kind(&message), Some(kind));
        }
    }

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
            assert!(prepare_retry_delays(error).is_empty(), "{error}");
        }

        assert!(!install_transfer_lost("install_result_unknown: install connection interrupted"));
        assert!(!install_transfer_lost("third-party app install failed: InstallFailed"));
        assert!(!mass_prepare_can_retry("third-party app install failed: InstallFailed"));

        for error in [
            "install prepare failed with status: Busy",
            "安装失败：install prepare failed with status: Busy [install.rs:88]",
            "failed to send MASS payload: Mass data prepare was not READY (Busy, code=1) [mass.rs:445]",
        ] {
            assert!(!install_transfer_lost(error), "{error}");
            assert!(install_prepare_busy(error), "{error}");
            assert!(mass_prepare_can_retry(error), "{error}");
            assert_eq!(prepare_retry_delays(error), &[3, 5], "{error}");
        }

        assert!(!install_prepare_busy("install prepare failed with status: LowStorage"));
        assert!(!mass_prepare_can_retry("install prepare failed with status: LowStorage"));

        for status in [
            "",
            " (NetworkError, code=8)",
            " (Failed, code=255)",
            " (Unknown, code=401)",
        ] {
            let error = format!("failed to send MASS payload: Mass data prepare was not READY{status} [mass.rs:445]");
            assert!(!install_transfer_lost(&error), "{error}");
            assert!(!install_prepare_busy(&error), "{error}");
            assert!(mass_prepare_can_retry(&error), "{error}");
            assert_eq!(prepare_retry_delays(&error), &[2], "{error}");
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
            assert!(prepare_retry_delays(&error).is_empty(), "{error}");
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
    generation: Option<u64>,
    control: Option<&crate::paid::PaidInstallControl>,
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
    let target_addr = addr_owned.clone();
    let control = control.cloned();
    let request = with_device_system::<InstallSystem, _, _>(&addr_owned, move |sys| {
        submit_install_write(&target_addr, generation, control.as_ref(), || {
            sys.send_install_request_with_progress(
                data_type,
                file_data,
                pkg_for_install.as_deref(),
                progress_cb,
                wf_id_for_install.as_deref(),
            )
            .map_err(|error| {
                let error = format!("{error:#}");
                if error.contains("invalid watchface id") || error.contains("failed to set watchface id") {
                    format!("invalid_watchface_id: {error}")
                } else {
                    error
                }
            })
        })
    })
    .await
    .map_err(|error| {
        if error.is::<DeviceSystemUnavailable>() {
            check_install_selection(addr, generation).err().unwrap_or_else(|| INSTALL_SESSION_NOT_READY.into())
        } else {
            error.to_string()
        }
    });
    let install_future = match request.and_then(|request| request) {
        Ok(future) => future,
        Err(error) => {
            if let Some(profiler) = transport_profiler.as_ref() {
                record_transport_profile(&profiler.stop(), profile_file_len, false);
            }
            trace::stage("install_request_not_sent", json!({
                "error_code": error.split_once(':').map(|(code, _)| code),
                "error": trace::safe_text(&error, 450),
            }));
            return Err(error);
        }
    };

    let transfer = tokio::time::timeout(std::time::Duration::from_secs(600), install_future);
    tokio::pin!(transfer);
    let mut sent = false;
    let result = loop {
        tokio::select! {
            result = &mut transfer => {
                break match result {
                    Ok(result) => result.map_err(|e| format!("{e:#}")),
                    Err(_) => Err("表盘传输超时，请确认手环电量与连接后重试".to_string()),
                };
            }
            Some(payload) = progress_rx.recv() => {
                sent |= payload.progress >= 1.0;
                if let Ok(payload) = serde_json::to_value(payload) {
                    crate::diag::trace::progress("xiaomi_mass_progress", payload.clone());
                    emit_install_event(app, "wf-install-progress", payload);
                }
            }
        }
    };
    progress_rx.close();
    while let Ok(payload) = progress_rx.try_recv() {
        sent |= payload.progress >= 1.0;
        if let Ok(payload) = serde_json::to_value(payload) {
            crate::diag::trace::progress("xiaomi_mass_progress", payload.clone());
            emit_install_event(app, "wf-install-progress", payload);
        }
    }
    if let Some(profiler) = transport_profiler.as_ref() {
        record_transport_profile(&profiler.stop(), profile_file_len, result.is_ok());
    }
    // 同一个断连错误可能发生在准备、传输或收尾。仅收完全部进度后标记结果未知。
    let result = result.map_err(|error| {
        if sent && (error.contains("install connection interrupted")
            || error.contains("install session reset") || error.contains("表盘传输超时")) {
            format!("install_result_unknown: {error}")
        } else {
            error
        }
    });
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
pub(crate) async fn device_watchface_ids(addr: &str) -> anyhow::Result<Vec<String>> {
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
pub(crate) async fn device_free_bytes(addr: &str) -> Option<u64> {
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
async fn uninstall_if_exists(
    addr: &str,
    face_id: &str,
    generation: Option<u64>,
    control: Option<&crate::paid::PaidInstallControl>,
) -> anyhow::Result<bool> {
    let ids = device_watchface_ids(addr).await?;
    if !ids.iter().any(|x| x == face_id) {
        return Ok(false);
    }
    uninstall_xiaomi_watchface(addr, face_id, generation, control).await?;
    Ok(true)
}

async fn uninstall_xiaomi_watchface(
    addr: &str,
    face_id: &str,
    generation: Option<u64>,
    control: Option<&crate::paid::PaidInstallControl>,
) -> anyhow::Result<()> {
    uninstall_xiaomi_watchface_checked(addr, face_id, generation, control, || Ok(())).await
}

/// 复用普通安装的选择锁；插件还要在实际提交卸载时复核授权和物理连接。
pub(crate) async fn uninstall_xiaomi_watchface_checked(
    addr: &str,
    face_id: &str,
    generation: Option<u64>,
    control: Option<&crate::paid::PaidInstallControl>,
    check: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> anyhow::Result<()> {
    use corelib::device::xiaomi::components::watchface::WatchfaceSystem;

    let id = face_id.to_owned();
    let target_addr = addr.to_owned();
    let control = control.cloned();
    let rx = with_device_system::<WatchfaceSystem, _, _>(addr, move |sys| {
        check()?;
        submit_install_write(&target_addr, generation, control.as_ref(), || {
            Ok(sys.request_uninstall_watchface(&id))
        })
    }).await?.map_err(anyhow::Error::msg)?;
    await_oneshot(rx, "设备未确认卸载").await?;
    Ok(())
}

fn replacement_error(removed: bool, backup: bool, detail: &str) -> String {
    let status = if removed { "旧表盘已从手表卸载。" } else { "请在手表上确认旧表盘是否仍在。" };
    if detail.contains("install_result_unknown:") || detail.contains("waiting for install result")
        || detail.contains("install result message missing") {
        return format!("dial_replacement_interrupted: {status}install_result_unknown: {}",
            if backup { "本机保留了旧表盘备份。" } else { "" });
    }
    let action = if backup {
        "重连后可到作品详情点「恢复旧版到手表」，或重试安装新版。"
    } else {
        "重连后请重试安装新版。"
    };
    log::warn!("[install] 同 ID 重装中断: {detail}");
    format!("dial_replacement_interrupted: {status}{action}")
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
    /// 原生应用标记：不留档、不可编辑，用于管理页身份标注与快捷救场
    #[serde(default)]
    pub native: bool,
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
    let mut native_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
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
            native_ids.insert(stem.to_string());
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
            native: false,
        });
    }
    for id in native_ids {
        out.push(ArchiveEntry {
            id,
            ext: "native".to_string(),
            size: 0,
            lua: false,
            native: true,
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
    find_archive(dir, face_id).ok().flatten()
}

// 预览允许没有缓存，主动编辑则要区分没有留档和无法读取。
fn find_archive(dir: &std::path::Path, face_id: &str) -> std::io::Result<Option<std::path::PathBuf>> {
    if dir.join(format!("{face_id}.native")).try_exists()? {
        return Ok(None);
    }
    let entries = match std::fs::read_dir(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        other => other?,
    };
    let mut latest = None;
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if path.file_stem().and_then(|s| s.to_str()) != Some(face_id)
            || matches!(path.extension().and_then(|s| s.to_str()), Some("lua" | "native")) {
            continue;
        }
        let meta = entry.metadata()?;
        if meta.is_file() {
            latest = std::cmp::max(latest, Some((meta.modified().ok(), path)));
        }
    }
    Ok(latest.map(|(_, path)| path))
}

/// 在 Rust 侧解密指定设备的留档 `.bin` 字节（仅内部命令消费，不跨 IPC 暴露给 JS）。
pub(crate) fn read_archive_plain(
    app: &tauri::AppHandle,
    addr: &str,
    face_id: &str,
) -> Result<(Vec<u8>, String), String> {
    read_archive_plain_impl(app, addr, face_id, true)
}

fn read_archive_plain_impl(
    app: &tauri::AppHandle,
    addr: &str,
    face_id: &str,
    upgrade_legacy: bool,
) -> Result<(Vec<u8>, String), String> {
    let dir = archive_dir(app, addr).map_err(|e| e.to_string())?;
    let _guard = ARCHIVE_WRITE.lock();
    let path = find_archive(&dir, face_id).map_err(|_| "读取留档失败")?
        .ok_or("archive_missing: 本机没有这张表盘的留档")?;
    let raw = std::fs::read(&path).map_err(|_| "读取留档失败")?;
    if raw.is_empty() {
        return Err("留档数据损坏".into());
    }
    let was_plain = !crate::paid::is_sealed(&raw);
    let bytes = match paid_dir(app).and_then(|d| crate::paid::open_archive_owned(&d, raw)) {
        Ok(v) => v,
        Err(e) => {
            log::warn!("[archive] 留档解密失败 {}: {e:#}", path.display());
            return Err(if e.to_string().contains("留档数据损坏") {
                "留档数据损坏"
            } else {
                "本地留档无法解密"
            }.into());
        }
    };
    if was_plain && upgrade_legacy {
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
            let is_photo = match read_archive_plain_impl(&app, &addr, &fid, false) {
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
    pub is_photo: bool,
}

fn preview_device_key(addr: &str) -> String {
    let normalized = addr.split_whitespace().collect::<String>().to_uppercase();
    crate::paid::sha256_hex(normalized.as_bytes())
}

fn safe_face_id(face_id: &str) -> bool {
    use std::path::{Component, Path};
    let mut components = Path::new(face_id).components();
    !face_id.contains(['/', '\\', ':'])
        && !face_id.ends_with(['.', ' '])
        && matches!(components.next(), Some(Component::Normal(_)))
        && components.next().is_none()
}

/// 取相册第一张保存的壁纸及其裁剪变换。
fn load_first_saved_photo(
    photos: Vec<SavedPhoto>,
) -> Option<(Vec<u8>, u32, u32, Option<crate::watchface_render::PhotoTransform>)> {
    use base64::Engine;
    let first = photos.into_iter().find(|p| !p.b64.trim().is_empty())?;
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

type PreviewPng = (Vec<u8>, u32, u32, bool);

const PREVIEW_CACHE_VERSION: &str = "v1";
const PREVIEW_CACHE_HEADER_SIZE: usize = 64 + 8 + 1;
const PREVIEW_CACHE_MAX_BYTES: u64 = 64 * 1024 * 1024;
const PREVIEW_CACHE_MAX_ENTRIES: usize = 192;
static PREVIEW_CACHE_WRITE: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn preview_cache_path(root: &std::path::Path, addr: &str, face_id: &str) -> std::path::PathBuf {
    root.join(PREVIEW_CACHE_VERSION)
        .join(preview_device_key(addr))
        .join(format!("{}.preview", crate::paid::sha256_hex(face_id.as_bytes())))
}

fn preview_file_stamp(path: &std::path::Path) -> std::io::Result<(u64, std::time::SystemTime)> {
    let meta = std::fs::metadata(path)?;
    Ok((meta.len(), meta.modified()?))
}

fn archive_source_stamp(path: &std::path::Path) -> Option<String> {
    let stamp = preview_file_stamp(path).ok()?;
    Some(crate::paid::sha256_hex(format!("{path:?} {stamp:?}").as_bytes()))
}

fn preview_fingerprint(
    archive: &std::path::Path,
    photo_index: &std::path::Path,
) -> Option<String> {

    // index.json 同时保存原始壁纸与裁剪 transform。缺失也必须参与比对。
    let photo_stamp = match preview_file_stamp(photo_index) {
        Ok(stamp) => Some(stamp),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => return None,
    };
    let inputs = (PREVIEW_CACHE_VERSION, archive_source_stamp(archive)?, photo_index, photo_stamp);
    Some(crate::paid::sha256_hex(format!("{inputs:?}").as_bytes()))
}

fn prune_preview_cache(root: &std::path::Path) {
    let Ok(devices) = std::fs::read_dir(root.join(PREVIEW_CACHE_VERSION)) else { return };
    let mut entries = Vec::new();
    let mut bytes = 0;
    for device in devices.flatten() {
        if !device.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let Ok(files) = std::fs::read_dir(device.path()) else { continue };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().is_some_and(|ext| ext == "tmp") {
                let _ = std::fs::remove_file(path);
                continue;
            }
            if let Ok(meta) = file.metadata() {
                if meta.is_file() {
                    bytes += meta.len();
                    entries.push((meta.modified().ok(), meta.len(), path));
                }
            }
        }
        let _ = std::fs::remove_dir(device.path()); // 只删除已空的分桶
    }
    entries.sort_unstable();
    let mut count = entries.len();
    for (_, size, path) in entries {
        if bytes <= PREVIEW_CACHE_MAX_BYTES && count <= PREVIEW_CACHE_MAX_ENTRIES {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            bytes -= size;
            count -= 1;
            if let Some(dir) = path.parent() {
                let _ = std::fs::remove_dir(dir);
            }
        }
    }
}

fn cached_archive_preview(
    root: &std::path::Path,
    path: &std::path::Path,
    fingerprint: impl Fn() -> Option<String>,
    render: impl FnOnce() -> Option<PreviewPng>,
) -> Option<PreviewPng> {
    const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
    let before = fingerprint();
    if let Some(key) = &before {
        if let Ok(bytes) = std::fs::read(path) {
            if bytes.get(..64) == Some(key.as_bytes())
                && bytes.get(PREVIEW_CACHE_HEADER_SIZE..).is_some_and(|png| png.starts_with(PNG_SIGNATURE))
                && fingerprint().as_ref() == Some(key)
            {
                let width = u32::from_le_bytes(bytes[64..68].try_into().ok()?);
                let height = u32::from_le_bytes(bytes[68..72].try_into().ok()?);
                if width > 0 && height > 0 {
                    return Some((bytes[PREVIEW_CACHE_HEADER_SIZE..].to_vec(), width, height, bytes[72] == 1));
                }
            }
        }
    }
    let (png, width, height, is_photo) = render()?;
    if let Some(key) = before {
        let _guard = PREVIEW_CACHE_WRITE.lock();
        // A concurrent reinstall or album save may have changed the inputs during rendering.
        // Old results must never be written under the new fingerprint.
        if fingerprint().as_ref() != Some(&key) {
            return None;
        }
        if (png.len() + PREVIEW_CACHE_HEADER_SIZE) as u64 <= PREVIEW_CACHE_MAX_BYTES {
            let mut data = Vec::with_capacity(PREVIEW_CACHE_HEADER_SIZE + png.len());
            data.extend_from_slice(key.as_bytes());
            data.extend_from_slice(&width.to_le_bytes());
            data.extend_from_slice(&height.to_le_bytes());
            data.push(u8::from(is_photo));
            data.extend_from_slice(&png);
            if let Err(err) = crate::paid::atomic_write(path, &data) {
                log::debug!("[archive] 无法保存预览缓存: {err}");
            }
            prune_preview_cache(root);
        }
    }
    Some((png, width, height, is_photo))
}

fn render_archive_preview(
    bytes: &[u8],
    photo_index: &std::path::Path,
    archive: &std::path::Path,
) -> Option<PreviewPng> {
    use crate::{watchface_bin, watchface_render};
    let extract = |model: Option<&watchface_render::LayerModelDoc>| {
        let (png, w, h) = watchface_bin::extract_preview_png_bytes(bytes).ok()?;
        let (width, height) = model
            .filter(|m| m.width > 0 && m.height > 0)
            .map(|m| (m.width, m.height))
            .unwrap_or((w, h));
        Some((png, width, height, model.is_some_and(|m| m.photo_album)))
    };
    if watchface_bin::is_lua_bin(bytes) {
        return extract(None);
    }
    let Ok(model) = watchface_render::derive_model(bytes, None) else {
        return extract(None);
    };
    let theme = model.themes.iter().find(|t| t.kind == "normal").or_else(|| model.themes.first());
    let has_sprite = theme.is_some_and(|t| t.layers.iter().any(|l| l.kind == "sprite"));
    let mut opts = watchface_render::RenderOpts::default();
    let mut theme_index = theme.map_or(0, |t| t.index);
    let saved_photo;
    if !has_sprite {
        if !model.photo_album {
            return extract(Some(&model));
        }
        let (photos, appearance) = read_saved_album(photo_index).unwrap_or_default();
        // 重装同 ID 后，新 .bin 仍使用保存的相册，但原 .bin 的样式/配色索引已失效。
        let appearance = appearance.filter(|saved| {
            saved.archive.is_some() && saved.archive == archive_source_stamp(archive)
        });
        saved_photo = (!appearance.as_ref().is_some_and(|saved| saved.show_default))
            .then(|| load_first_saved_photo(photos)).flatten();
        if let Some((px, pw, ph, transform)) = &saved_photo {
            opts.photo = Some((px, *pw, *ph));
            opts.photo_transform = *transform;
        } else if appearance.is_none() {
            return extract(Some(&model));
        }
        if let Some(appearance) = appearance {
            theme_index = appearance.theme_index;
            opts.color_group = appearance.color_group;
        }
    }
    watchface_render::render_preview(bytes, &model, theme_index, &opts)
        .ok()
        .and_then(|(rgba, w, h)| Some((watchface_bin::encode_png_bytes(&rgba, w, h).ok()?, w, h, model.photo_album)))
        .or_else(|| extract(Some(&model)))
}

/// 批量提取留档表盘的预览 PNG（base64），供管理页画廊展示。
#[tauri::command]
pub async fn watchface_archive_previews(
    app: tauri::AppHandle,
    addr: String,
    face_ids: Vec<String>,
) -> Result<std::collections::HashMap<String, ArchivePreviewItem>, String> {
    use base64::Engine;
    use tauri::Manager;
    let cache_root = app.path().app_data_dir().map_err(|e| e.to_string())?.join("preview_cache");
    let dir = archive_dir(&app, &addr).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = std::collections::HashMap::new();
        for fid in face_ids.into_iter().filter(|id| safe_face_id(id)) {
            let path = preview_cache_path(&cache_root, &addr, &fid);
            let photo_index = || photos_index(&app, Some(&addr), &fid, false).ok();
            let fingerprint = || preview_fingerprint(&latest_archive(&dir, &fid)?, &photo_index()?);
            let preview = cached_archive_preview(&cache_root, &path, fingerprint, || {
                let photo_index = photo_index()?;
                let archive = latest_archive(&dir, &fid)?;
                let (bytes, _) = read_archive_plain_impl(&app, &addr, &fid, false).ok()?;
                render_archive_preview(&bytes, &photo_index, &archive)
            });
            if let Some((png, width, height, is_photo)) = preview {
                let png_b64 = base64::engine::general_purpose::STANDARD.encode(png);
                out.insert(fid, ArchivePreviewItem { png_b64, width, height, is_photo });
            }
        }
        out
    })
    .await
    .map_err(|e| format!("预览提取任务失败: {e}"))
}

#[cfg(test)]
mod archive_preview_cache_tests {
    use super::{cached_archive_preview, preview_cache_path, preview_fingerprint, PreviewPng};
    use std::path::PathBuf;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("panfang-preview-{}", rand::random::<u64>()));
            std::fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn preview(color: u8) -> PreviewPng {
        let png = crate::watchface_bin::encode_png_bytes(&[color, 0, 0, 255], 1, 1).unwrap();
        (png, 1, 1, color == 2)
    }

    #[test]
    fn archive_preview_cache_hit_skips_render() {
        let tmp = TestDir::new();
        let archive = tmp.0.join("face.bin");
        let photo = tmp.0.join("index.json");
        std::fs::write(&archive, b"archive").unwrap();
        let path = preview_cache_path(&tmp.0, "aa:bb", "face");
        let fp = || preview_fingerprint(&archive, &photo);
        assert_eq!(cached_archive_preview(&tmp.0, &path, fp, || Some(preview(1))), Some(preview(1)));
        assert_eq!(
            cached_archive_preview(&tmp.0, &path, fp, || panic!("hit must skip rendering")),
            Some(preview(1)),
        );
    }

    #[test]
    fn archive_preview_cache_tracks_archive_wallpaper_and_transform() {
        let tmp = TestDir::new();
        let archive = tmp.0.join("face.bin");
        let photo = tmp.0.join("index.json");
        let path = preview_cache_path(&tmp.0, "aa:bb", "face");
        let fp = || preview_fingerprint(&archive, &photo);
        let load = |color| cached_archive_preview(&tmp.0, &path, fp, || Some(preview(color)));
        std::fs::write(&archive, b"old").unwrap();
        assert_eq!(load(1), Some(preview(1)));
        // Same byte length, different mtime.
        std::fs::write(&archive, b"new").unwrap();
        let file = std::fs::File::options().write(true).open(&archive).unwrap();
        file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000)).unwrap();
        assert_eq!(load(2), Some(preview(2)));
        std::fs::write(&photo, br#"{"b64":"wallpaper","crop":null}"#).unwrap();
        assert_eq!(load(3), Some(preview(3)));
        std::fs::write(&photo, br#"{"b64":"wallpaper","crop":{"scale":2}}"#).unwrap();
        assert_eq!(load(4), Some(preview(4)));
        std::fs::remove_file(&photo).unwrap();
        assert_eq!(load(5), Some(preview(5)));
    }

    #[test]
    fn archive_preview_cache_partitions_same_id_by_device() {
        let tmp = TestDir::new();
        let archive = tmp.0.join("face.bin");
        let photo = tmp.0.join("index.json");
        std::fs::write(&archive, b"archive").unwrap();
        let fp = || preview_fingerprint(&archive, &photo);
        let a = preview_cache_path(&tmp.0, "aa:bb", "same");
        let b = preview_cache_path(&tmp.0, "aa:cc", "same");
        assert_eq!(a, preview_cache_path(&tmp.0, " AA:BB ", "same"));
        assert_ne!(a, b);
        assert!(preview_cache_path(&tmp.0, "../../", "../same").starts_with(&tmp.0));
        assert_eq!(cached_archive_preview(&tmp.0, &a, fp, || Some(preview(1))), Some(preview(1)));
        assert_eq!(cached_archive_preview(&tmp.0, &b, fp, || Some(preview(2))), Some(preview(2)));
        assert_eq!(cached_archive_preview(&tmp.0, &a, fp, || None), Some(preview(1)));
    }

    #[test]
    fn archive_preview_cache_does_not_publish_during_source_change() {
        let tmp = TestDir::new();
        let archive = tmp.0.join("face.bin");
        let photo = tmp.0.join("index.json");
        let path = preview_cache_path(&tmp.0, "aa:bb", "face");
        std::fs::write(&archive, b"old").unwrap();
        let fp = || preview_fingerprint(&archive, &photo);
        assert_eq!(cached_archive_preview(&tmp.0, &path, fp, || {
            std::fs::write(&archive, b"changed while rendering").unwrap();
            Some(preview(1))
        }), None);
        assert!(!path.exists());
        assert_eq!(cached_archive_preview(&tmp.0, &path, fp, || Some(preview(2))), Some(preview(2)));
    }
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
) -> Result<serde_json::Value, String> {
    crate::diag::trace::run("install_local", serde_json::Value::Null, async {
        crate::diag::trace::stage("decode_package", serde_json::Value::Null);
        let bytes = decode_local_install_payload(&data_b64)?;
        crate::diag::set_context(
            "install",
            serde_json::json!({ "source": "local", "ext": &ext }),
        );
        let watchface_id = install_local_bytes(&app, &addr, bytes, ext, rewrite_watchface_id).await?;
        Ok(serde_json::json!({
            "message": "安装完成",
            "watchfaceId": watchface_id,
        }))
    }).await
}

/// 本地安装确认页用：只看文件本身（不连设备），返回类型、表盘 ID 与大小。
/// 只做展示；真正的复写与占用检查在安装核心（`install_file_bytes_id`）里再做一遍。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPayloadProbe {
    /// watchface / quickapp / canopus_module / resource_pack / unknown
    pub kind: String,
    pub watchface_id: Option<String>,
    pub size: usize,
    /// 快应用、设备模块和资源包的清单展示信息
    pub app_name: Option<String>,
    pub app_package: Option<String>,
    pub app_version: Option<String>,
    /// 是否为表盘载体原生应用（如 Lua 加载原生 ELF 注册启动器条目）
    pub is_native_app: bool,
    /// 从小米表盘头部或 vivo 清单读出的表盘名
    pub watchface_name: Option<String>,
}

#[tauri::command]
pub fn local_payload_probe(data_b64: String, ext: String) -> Result<LocalPayloadProbe, String> {
    let bytes = decode_local_install_payload(&data_b64)?;
    let file_type = get_file_type(&bytes);
    if (ext.eq_ignore_ascii_case("zip") || ext.eq_ignore_ascii_case("mwz"))
        && !bytes.starts_with(b"PK") && file_type != FileType::WatchFace
    {
        return Err("安装压缩包损坏或格式错误".into());
    }
    if ext.eq_ignore_ascii_case("canopus") || file_type == FileType::Canopus {
        let module = crate::plugin::inspect_module_bytes(&bytes)?;
        return Ok(LocalPayloadProbe {
            kind: "canopus_module".into(),
            watchface_id: None,
            size: bytes.len(),
            app_name: Some(module.name),
            app_package: Some(module.module_id),
            app_version: Some(module.version).filter(|s| !s.is_empty()),
            is_native_app: false,
            watchface_name: None,
        });
    }
    if ext.eq_ignore_ascii_case("crpack") || file_type == FileType::ResourcePack {
        let pack = crate::resource_pack::inspect(&bytes)?;
        return Ok(LocalPayloadProbe {
            kind: "resource_pack".into(),
            watchface_id: None,
            size: bytes.len(),
            app_name: Some(pack.name),
            app_package: Some(pack.theme_id),
            app_version: Some(pack.version).filter(|s| !s.is_empty()),
            is_native_app: false,
            watchface_name: None,
        });
    }
    let is_quickapp = ext.eq_ignore_ascii_case("rpk") || file_type == FileType::ThirdPartyApp;
    if is_quickapp {
        let manifest = read_rpk_manifest(std::io::Cursor::new(&bytes)).map_err(|err| match err {
            RpkPackageLookup::InvalidArchive(reason) | RpkPackageLookup::InvalidManifest(reason) => reason,
            _ => "快应用缺少 manifest.json 清单".into(),
        })?;
        let dial = ext.eq_ignore_ascii_case("rpk") && crate::vivo::is_dial_rpk(&bytes);
        if dial {
            let watchface_id = crate::vivo::inspect_dial(&bytes).ok().map(|m| m.0.to_string());
            let watchface_name = rpk_label(&manifest["name"]).or_else(|| {
                let face = manifest["router"]["watchfaces"].as_object()?.values().next()?;
                rpk_label(&face["name"])
            });
            return Ok(LocalPayloadProbe {
                kind: "watchface".into(), watchface_id, size: bytes.len(),
                app_name: None, app_package: None, app_version: None,
                is_native_app: false, watchface_name,
            });
        }
        let vivo = ext.eq_ignore_ascii_case("rpk") && crate::vivo::has_vru_entry(&bytes);
        let (app_name, app_package, app_version) = if vivo {
            let m = crate::vivo::inspect_quick_app(&bytes)
                .map_err(|_| "vivo 快应用清单格式错误")?;
            (Some(m.name), Some(m.package), Some(m.version_name))
        } else {
            (rpk_label(&manifest["name"]), rpk_label(&manifest["package"]),
                rpk_label(&manifest["versionName"]))
        };
        return Ok(LocalPayloadProbe {
            kind: "quickapp".into(), watchface_id: None, size: bytes.len(),
            app_name, app_package, app_version, is_native_app: false, watchface_name: None,
        });
    }
    let archived = archived_watchface(&bytes, &ext, file_type)?;
    let is_watchface = archived.is_some() || file_type == FileType::WatchFace;
    let (watchface_id, is_native_app, watchface_name) = if let Some(face) = archived {
        (Some(face.id), face.native, Some(face.name).filter(|s| !s.is_empty()))
    } else if is_watchface {
        (
            corelib::device::xiaomi::resutils::get_watchface_id(
                &bytes, &corelib::device::xiaomi::config::ResConfig::default(),
            ),
            crate::watchface_bin::is_native_app_bin(&bytes),
            crate::watchface_bin::parse_header(&bytes)
                .ok()
                .map(|h| h.name)
                .filter(|s| !s.is_empty()),
        )
    } else {
        (None, false, None)
    };
    Ok(LocalPayloadProbe {
        kind: if is_watchface {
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
        is_native_app,
        watchface_name,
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
    app: tauri::AppHandle,
    addr: String,
    watchface_id: String,
) -> Result<(), String> {
    use corelib::device::xiaomi::components::watchface::WatchfaceSystem;
    if crate::vivo::is_vivo(&addr).await {
        crate::vivo::uninstall(&addr, &watchface_id)
            .await
            .map_err(|e| e.to_string())?;
        crate::market::forget_install_by_watchface_id(&app, &addr, &watchface_id);
        return Ok(());
    }
    if !safe_face_id(&watchface_id) {
        return Err("无效表盘 ID".into());
    }
    let wid = watchface_id.clone();
    let rx = with_device_system::<WatchfaceSystem, _, _>(&addr, move |sys| {
        sys.request_uninstall_watchface(&wid)
    })
    .await
    .map_err(|e| e.to_string())?;
    await_oneshot(rx, "设备未确认卸载")
        .await
        .map_err(|e| e.to_string())?;
    if let Ok(dir) = archive_dir(&app, &addr) {
        let _ = std::fs::remove_file(dir.join(format!("{watchface_id}.native")));
    }
    crate::market::forget_install_by_watchface_id(&app, &addr, &watchface_id);
    Ok(())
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

fn extract_quickapp_packages(
    value: &serde_json::Value,
) -> Option<std::collections::HashSet<String>> {
    let arr = value
        .as_array()
        .or_else(|| value.get("list").and_then(serde_json::Value::as_array))
        .or_else(|| value.get("apps").and_then(serde_json::Value::as_array))
        .or_else(|| value.get("items").and_then(serde_json::Value::as_array))?;
    let mut pkgs = std::collections::HashSet::new();
    for item in arr {
        let pkg = item
            .get("packageName")
            .or_else(|| item.get("package_name"))
            .or_else(|| item.get("pkg"))
            .or_else(|| item.get("id"))
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(pkg) = pkg {
            pkgs.insert(pkg.to_string());
        }
    }
    Some(pkgs)
}

/// 读取手表当前实装的快应用包名集合（小米同步刷新 ResourceComponent 缓存，vivo 走统一列表接口）。
pub(crate) async fn installed_quickapp_packages(
    addr: &str,
) -> Result<std::collections::HashSet<String>, String> {
    if !crate::vivo::is_vivo(addr).await {
        let items = device_quick_apps(addr).await.map_err(|e| e.to_string())?;
        return Ok(items
            .into_iter()
            .map(|item| item.package_name.trim().to_string())
            .filter(|pkg| !pkg.is_empty())
            .collect());
    }
    let list = corelib::device::resource::request_quick_app_list_json(addr.to_string())
        .await
        .map_err(|e| e.to_string())?;
    extract_quickapp_packages(&list).ok_or_else(|| "设备返回的应用列表格式异常".to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum QuickAppUninstallOutcome {
    Removed,
    AlreadyAbsent,
}

fn quickapp_already_absent_from_snapshot(
    installed: Option<&std::collections::HashSet<String>>,
    package_name: &str,
) -> bool {
    installed.is_some_and(|pkgs| !pkgs.contains(package_name))
}

/// 卸载快应用：先按手表实装清单确认是否仍在设备上。
/// 读清单成功且已不存在时直接返回 AlreadyAbsent，避免 core 报 AppInfo not found 误导重连；
/// 读清单失败时保留原卸载路径，不误判为已不存在。
pub(crate) async fn quickapp_uninstall_checked(
    addr: String,
    package_name: String,
) -> Result<QuickAppUninstallOutcome, String> {
    let pkg = package_name.trim().to_string();
    if pkg.is_empty() {
        return Err("缺少包名，无法卸载".to_string());
    }
    crate::diag::trace::run(
        "quickapp_uninstall",
        serde_json::json!({"package_name": crate::diag::trace::safe_text(&pkg, 160)}),
        async {
            crate::diag::trace::stage("refresh_device_list", serde_json::Value::Null);
            let installed = installed_quickapp_packages(&addr).await;
            crate::diag::trace::stage(
                "refresh_device_list_result",
                serde_json::json!({
                    "ok": installed.is_ok(),
                    "count": installed.as_ref().ok().map(std::collections::HashSet::len),
                    "present": installed.as_ref().ok().map(|pkgs| pkgs.contains(&pkg)),
                }),
            );
            let installed_set = installed.map_err(|_| {
                "暂时无法核对设备上的应用清单，已暂停卸载，请重新连接后再试".to_string()
            })?;
            let already_absent =
                quickapp_already_absent_from_snapshot(Some(&installed_set), &pkg);
            if already_absent {
                crate::diag::trace::stage(
                    "device_uninstall_already_absent",
                    serde_json::Value::Null,
                );
                return Ok(QuickAppUninstallOutcome::AlreadyAbsent);
            }
            crate::diag::trace::stage("device_uninstall_request", serde_json::Value::Null);
            corelib::device::thirdparty_app::uninstall(addr, pkg)
                .await
                .map_err(|e| e.to_string())?;
            Ok(QuickAppUninstallOutcome::Removed)
        },
    )
    .await
}

/// 卸载快应用（管理页/集市共用）：先按手表实装清单确认，已不存在时返回 alreadyAbsent=true。
#[tauri::command]
pub async fn quickapp_uninstall(
    state: tauri::State<'_, AppState>,
    addr: String,
    package_name: String,
) -> Result<serde_json::Value, String> {
    let outcome = quickapp_uninstall_checked(addr.clone(), package_name.clone()).await?;
    crate::market::forget_package(&state, &addr, &package_name);
    let already_absent = outcome == QuickAppUninstallOutcome::AlreadyAbsent;
    Ok(serde_json::json!({
        "status": if already_absent { "already_absent" } else { "removed" },
        "alreadyAbsent": already_absent,
    }))
}

#[cfg(test)]
#[test]
fn extracts_quickapp_packages_and_checks_absence_safely() {
    let parsed = extract_quickapp_packages(&serde_json::json!({
        "apps": [
            {"packageName": "com.demo.one"},
            {"package_name": " com.demo.two "}
        ]
    }))
    .unwrap();
    assert!(parsed.contains("com.demo.one"));
    assert!(parsed.contains("com.demo.two"));
    assert!(quickapp_already_absent_from_snapshot(Some(&parsed), "com.demo.missing"));
    assert!(!quickapp_already_absent_from_snapshot(Some(&parsed), "com.demo.one"));
    // 读取清单失败（None）时绝不能误判为已不存在
    assert!(!quickapp_already_absent_from_snapshot(None, "com.demo.missing"));
    assert!(extract_quickapp_packages(&serde_json::json!({"unexpected": true})).is_none());
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickAppMessageEvent {
    device_addr: String,
    package_name: String,
    payload: Vec<u8>,
    text: Option<String>,
}

/// 启动常驻桥：将手表发来的 `CoreEvent::InterconnectMessage` 转发给前端 `quickapp-message` 事件
pub fn spawn_interconnect_bridge(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut rx = corelib::events::subscribe();
        loop {
            match rx.recv().await {
                Ok(corelib::events::CoreEvent::InterconnectMessage(msg)) => {
                    let text = String::from_utf8(msg.payload.clone()).ok();
                    crate::conn::emit_if_available(
                        &app,
                        "quickapp-message",
                        QuickAppMessageEvent {
                            device_addr: msg.device_addr,
                            package_name: msg.pkg_name,
                            payload: msg.payload,
                            text,
                        },
                    );
                }
                Ok(_) => {}
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });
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
    let link = url::Url::parse(&url).map_err(|_| "链接格式无效".to_string())?;
    if !matches!(link.scheme(), "http" | "https")
        || !link.username().is_empty()
        || link.password().is_some()
    {
        return Err("仅支持不含登录信息的 HTTP 或 HTTPS 链接".into());
    }
    app.opener()
        .open_url(link.as_str(), None::<&str>)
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

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedPhotoAppearance {
    theme_index: usize,
    color_group: Option<u32>,
    show_default: bool,
    #[serde(default)]
    archive: Option<String>,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
enum SavedPhotoAlbum {
    Legacy(Vec<SavedPhoto>),
    WithAppearance { photos: Vec<SavedPhoto>, appearance: SavedPhotoAppearance },
}

fn read_saved_album(
    index: &std::path::Path,
) -> std::io::Result<(Vec<SavedPhoto>, Option<SavedPhotoAppearance>)> {
    let text = match std::fs::read_to_string(index) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok((Vec::new(), None)),
        Err(err) => return Err(err),
    };
    Ok(match serde_json::from_str(&text) {
        Ok(SavedPhotoAlbum::Legacy(photos)) => (photos, None),
        Ok(SavedPhotoAlbum::WithAppearance { photos, appearance }) => (photos, Some(appearance)),
        Err(_) => (Vec::new(), None),
    })
}

fn photos_index(
    app: &tauri::AppHandle,
    addr: Option<&str>,
    face_id: &str,
    writing: bool,
) -> anyhow::Result<std::path::PathBuf> {
    use tauri::Manager;
    anyhow::ensure!(safe_face_id(face_id), "无效表盘 ID");
    let data = app.path().app_data_dir()?;
    if let Some(addr) = addr.filter(|addr| !addr.is_empty()) {
        let scoped = data.join("watchface_edit_photos_by_device")
            .join(preview_device_key(addr))
            .join(crate::paid::sha256_hex(face_id.as_bytes()))
            .join("index.json");
        if writing || scoped.exists() {
            return Ok(scoped);
        }
    }
    Ok(data.join("watchface_edit_photos").join(face_id).join("index.json"))
}

/// 读本地相册存档，旧版按表盘 ID 存的相册仍可载入。
#[tauri::command]
pub async fn watchface_photos_load(
    app: tauri::AppHandle,
    face_id: String,
    addr: Option<String>,
) -> Result<Vec<SavedPhoto>, String> {
    let index = photos_index(&app, addr.as_deref(), &face_id, false).map_err(|e| e.to_string())?;
    let (list, _) = read_saved_album(&index).map_err(|e| e.to_string())?;
    log::info!("[photos] 载入本地相册 {} 张（{face_id}）", list.len());
    Ok(list)
}

/// 覆盖保存本地相册存档（仅写 index.json，避免同时写冗余的 NNNN.png 造成双倍存储膨胀）
#[tauri::command]
pub async fn watchface_photos_save(
    app: tauri::AppHandle,
    face_id: String,
    photos: Vec<SavedPhoto>,
    addr: Option<String>,
    appearance: Option<SavedPhotoAppearance>,
) -> Result<(), String> {
    let index = photos_index(&app, addr.as_deref(), &face_id, true).map_err(|e| e.to_string())?;
    static PHOTO_SAVE: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _guard = PHOTO_SAVE.lock();
    // 清理历史版本留下的冗余 .png 文件
    if let Some(entries) = index.parent().and_then(|dir| std::fs::read_dir(dir).ok()) {
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().is_some_and(|ext| ext == "png") {
                let _ = std::fs::remove_file(p);
            }
        }
    }
    let appearance = appearance.map(|mut saved| {
        saved.archive = addr.as_deref()
            .and_then(|addr| archive_dir(&app, addr).ok())
            .and_then(|dir| latest_archive(&dir, &face_id))
            .and_then(|path| archive_source_stamp(&path));
        saved
    }).or_else(|| read_saved_album(&index).ok().and_then(|(_, appearance)| appearance));
    let album = match appearance {
        Some(appearance) => SavedPhotoAlbum::WithAppearance { photos, appearance },
        None => SavedPhotoAlbum::Legacy(photos),
    };
    let count = match &album {
        SavedPhotoAlbum::WithAppearance { photos, .. } | SavedPhotoAlbum::Legacy(photos) => photos.len(),
    };
    let text = serde_json::to_string_pretty(&album).map_err(|e| e.to_string())?;
    crate::paid::atomic_write(&index, text.as_bytes()).map_err(|e| e.to_string())?;
    log::info!("[photos] 保存本地相册 {count} 张（{face_id}）");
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
    with_edit_lock(&addr, watchface_apply_edit_locked(app, addr.clone(), face_id, style,
        style_color_index, slot_choices, slot_defaults, photo_png_b64, photos_png_b64,
        album_mode, clear_album, set_current)).await
}

async fn with_edit_lock<T>(
    addr: &str,
    edit: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let _lock = crate::plugin::device_transfer_lock(addr).try_lock_owned()
        .map_err(|_| "设备正在传输，请稍后再编辑".to_string())?;
    edit.await
}

// 对没有回传标识的设备，底层按连接隔离超时回执。若回传，必须与这次声明一致。
fn check_uploaded_image(
    result: &corelib::device::watchface::BgImageResultInfo,
    face_id: &str,
    md5: &str,
) -> Result<(), String> {
    if result.code == 0
        && ((!result.id.is_empty() && result.id != face_id)
            || (!result.background_image.is_empty()
                && !result.background_image.eq_ignore_ascii_case(md5)))
    {
        return Err("手表回报的表盘或背景图与本次上传不符，请刷新后重试".into());
    }
    Ok(())
}

#[test]
fn background_success_must_match_the_declared_image_when_identified() {
    use corelib::device::watchface::BgImageResultInfo;
    let result = |id: &str, image: &str| BgImageResultInfo {
        code: 0, id: id.into(), background_image: image.into(),
    };
    assert!(check_uploaded_image(&result("A", "ab"), "B", "ab").is_err());
    assert!(check_uploaded_image(&result("B", "aa"), "B", "ab").is_err());
    assert!(check_uploaded_image(&result("B", "AB"), "B", "ab").is_ok());
    assert!(check_uploaded_image(&result("", ""), "B", "ab").is_ok());
}

fn edit_error(stage: &str, error: &str) -> String {
    if error.contains("timed out") {
        format!("{stage}超时，请检查手表连接后重试")
    } else {
        format!("{stage}失败，{error}")
    }
}

#[tokio::test]
async fn edit_timeout_releases_device_for_immediate_retry() {
    let addr = "edit-timeout-test";
    for stage in ["表盘编辑", "背景图上传"] {
        let result = with_edit_lock(addr, async {
            assert!(crate::plugin::device_transfer_lock(addr).try_lock_owned().is_err());
            tokio::time::timeout(std::time::Duration::ZERO, std::future::pending::<()>())
                .await.map_err(|_| edit_error(stage, "timed out after 30 seconds"))
        }).await;
        assert_eq!(result.unwrap_err(), format!("{stage}超时，请检查手表连接后重试"));
        let pending = with_edit_lock(addr, async {
            Err::<(), _>(edit_error(stage, "上一笔操作仍在等待手表回执，请稍候或重连手表后再试"))
        }).await.unwrap_err();
        assert!(pending.contains("重连手表"));
        with_edit_lock(addr, async { Ok(()) }).await.unwrap();
    }
}

#[allow(clippy::too_many_arguments)]
async fn watchface_apply_edit_locked(
    app: tauri::AppHandle,
    addr: String,
    face_id: String,
    style: Option<String>,
    style_color_index: Option<u32>,
    slot_choices: Option<std::collections::HashMap<u32, u32>>,
    slot_defaults: Option<std::collections::HashMap<u32, u32>>,
    photo_png_b64: Option<String>,
    photos_png_b64: Option<Vec<String>>,
    album_mode: Option<String>,
    clear_album: Option<bool>,
    set_current: Option<bool>,
) -> Result<ApplyEditReport, String> {
    use corelib::device::watchface::{
        self, WatchfaceEditParams, EditImageGroup, EditSlotItem,
    };
    use corelib::device::xiaomi::components::resource::ResourceSystem;

    // 长任务开始：心跳让路（把「忙」当掉线会误报），自动重连也等它收尾
    let _busy = crate::conn::busy_guard();

    let emit = |phase: &str, detail: String, sent: Option<u64>, total: Option<u64>| {
        crate::conn::emit_if_available(
            &app,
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
        .map_err(|e| edit_error("表盘编辑", &format!("{e:#}")))?;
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
                crate::conn::emit_if_available(
                    &app2,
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
        .map_err(|e| edit_error("背景图上传", &format!("{e:#}")))?;
        log::info!(
            "[edit] bg image #{idx} result: code={} id={} md5={} (声明 md5={})",
            result.code,
            result.id,
            result.background_image,
            md5
        );
        check_uploaded_image(&result, &face_id, &md5)?;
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
    // 安装完成后的独立命令，重试与核对共用同一把锁，内部编辑不能重复加锁。
    let _lock = crate::plugin::device_transfer_lock(&addr).lock_owned().await;
    let mut last_err = String::new();
    for attempt in 0..2 {
        match watchface_apply_edit_locked(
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
        make_archive(&entries.iter().map(|(name, body)| (*name, body.as_bytes())).collect::<Vec<_>>())
    }

    fn make_archive(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut writer = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
            let opts = zip::write::FileOptions::default();
            for (name, body) in entries {
                writer.start_file(*name, opts).unwrap();
                writer.write_all(body).unwrap();
            }
            writer.finish().unwrap();
        }
        buf
    }

    fn native_dial() -> Vec<u8> {
        let mut bin = vec![0u8; 0x200];
        bin[..4].copy_from_slice(&crate::watchface_bin::MAGIC_BIN.to_le_bytes());
        bin[0x28..0x31].copy_from_slice(b"123456789");
        bin[0x68..0x6e].copy_from_slice("计时".as_bytes());
        bin.extend_from_slice(b"lua/main.lua /goi-canopus/install");
        bin
    }

    #[test]
    fn preview_and_install_reject_mismatched_missing_or_invalid_mwz_bin() {
        use base64::Engine;
        let manifest = ("description.xml", b"<_id>987654321</_id>".as_slice());
        for bytes in [
            make_archive(&[manifest, ("dial.bin", &native_dial())]),
            make_archive(&[manifest]),
            make_archive(&[manifest, ("dial.bin", b"invalid")]),
        ] {
            let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
            for ext in ["mwz", "zip"] {
                let probe = super::local_payload_probe(data.clone(), ext.into());
                let install = super::archived_watchface(&bytes, ext, super::get_file_type(&bytes));
                assert_eq!(probe.err().as_deref(), Some(super::INVALID_WATCHFACE_ARCHIVE));
                assert_eq!(install.err().as_deref(), Some(super::INVALID_WATCHFACE_ARCHIVE));
            }
        }
    }

    #[test]
    fn preview_reads_native_app_from_mwz_and_zip() {
        use base64::Engine;
        let bin = native_dial();
        for bytes in [
            make_archive(&[("description.xml", b"<_id>123456789</_id>"), ("dial.bin", &bin)]),
            make_archive(&[("nested/dial.bin", &bin)]),
        ] {
            for ext in ["mwz", "zip"] {
                let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
                let probe = super::local_payload_probe(data, ext.into()).unwrap();
                assert!(probe.is_native_app);
                assert_eq!(probe.watchface_name.as_deref(), Some("计时"));
                assert_eq!(probe.watchface_id.as_deref(), Some("123456789"));
            }
        }
    }

    fn preview(entries: &[(&str, &str)]) -> Result<super::LocalPayloadProbe, String> {
        use base64::Engine;
        let data = base64::engine::general_purpose::STANDARD.encode(make_rpk(entries));
        super::local_payload_probe(data, "rpk".into())
    }

    #[test]
    fn local_preview_reads_nested_xiaomi_app_and_vivo_dial_names() {
        let app = preview(&[("demo/manifest.json",
            r#"{"package":"com.demo.app","name":"计时器","versionName":"1.2"}"#)]).unwrap();
        assert_eq!(app.app_name.as_deref(), Some("计时器"));
        assert_eq!(app.app_version.as_deref(), Some("1.2"));
        assert_eq!(app.app_package.as_deref(), Some("com.demo.app"));
        let dial = preview(&[("manifest.json",
            r#"{"name":"晚霞","router":{"watchfaces":{"watchface":{"id":"107475"}}}}"#)]).unwrap();
        assert_eq!(dial.watchface_name.as_deref(), Some("晚霞"));
        assert_eq!(dial.watchface_id.as_deref(), Some("107475"));
    }

    #[test]
    fn local_preview_limits_manifest_and_distinguishes_bad_archives() {
        let large = " ".repeat(1024 * 1024 + 1);
        assert!(preview(&[("manifest.json", &large)]).err().unwrap().contains("超过"));
        assert!(preview(&[("demo", "")]).err().unwrap().contains("缺少"));
        assert!(preview(&[("manifest.json", "{")]).err().unwrap().contains("格式错误"));
        assert!(preview(&[("../private", "")]).err().unwrap().contains("越界"));
        assert!(preview(&[("same", ""), ("same", "")]).err().unwrap().contains("重复"));
        assert!(validate_local_install_package(b"PKbroken").unwrap_err().contains("损坏"));
        assert!(validate_local_install_package(b"").unwrap_err().contains("为空"));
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
    fn paid_quick_apps_check_brand_and_package_before_install() {
        let name = "com.wristry.demo";
        let manifest = ("manifest.json", r#"{"package":"com.wristry.demo","versionCode":1}"#);
        let vivo = make_rpk(&[manifest, ("com.wristry.demo.vru", "vivo union file")]);
        let xiaomi = make_rpk(&[manifest, ("app.js", "")]);
        let dial = make_rpk(&[(
            "manifest.json",
            r#"{"package":"com.wristry.demo","router":{"watchfaces":[]}}"#,
        )]);
        let check = |data: &[u8], is_vivo| {
            super::paid_quick_app_package(data, is_vivo, Some(name), Some(name))
        };
        assert_eq!(check(&vivo, true).unwrap(), name);
        assert!(crate::vivo::is_quick_app_rpk(&vivo));
        // vivo 快应用仍走独立的安装包检查。
        let hyphen = make_rpk(&[
            ("manifest.json", r#"{"package":"com.wristry.vivo-demo","versionCode":1}"#),
            ("com.wristry.vivo-demo.vru", "vivo union file"),
        ]);
        let expected = "com.wristry.vivo-demo";
        assert_eq!(super::paid_quick_app_package(&hyphen, true, Some(expected), None).unwrap(), expected);
        assert_eq!(check(&xiaomi, false).unwrap(), name);
        for package in [
            "com.SkillMan.Xiaomi-Vela.watch.happy-match",
            "com.deathagain.vela.212x520",
            "com.SkillMan.wrist-chessroom",
            "com.openblack.mahjong-next",
            "com.openblack.24point",
            "cn.waijade.Isotope.2048",
        ] {
            let manifest = serde_json::json!({ "package": package, "versionCode": 1 }).to_string();
            let data = make_rpk(&[("manifest.json", &manifest), ("app.js", "")]);
            assert_eq!(rpk_package_name(&data).as_deref(), Some(package));
            assert_eq!(
                super::paid_quick_app_package(&data, false, Some(package), Some(package)).unwrap(),
                package
            );
        }
        for (declared, selected) in [(name, "com.other.app"), ("com.other.app", name)] {
            assert_eq!(
                super::paid_quick_app_package(&xiaomi, false, Some(declared), Some(selected)).unwrap_err(),
                "快应用安装包的包名不匹配"
            );
        }
        assert!(check(&vivo, false).is_err());
        assert!(check(&xiaomi, true).is_err());
        for is_vivo in [true, false] {
            assert!(check(&dial, is_vivo).is_err());
            assert!(check(b"invalid", is_vivo).is_err());
        }
        assert!(super::paid_quick_app_package(&vivo, true, Some("other"), Some(name)).is_err());
        assert!(super::paid_quick_app_package(&vivo, true, Some(name), Some("other")).is_err());
    }

    #[test]
    fn rpk_package_name_trims_manifest_and_rejects_invalid_names() {
        let raw = " com.SkillMan.wrist-chessroom ";
        assert!(!pluginsystem::device_transfer::valid_quickapp_package_name(raw));
        let manifest = serde_json::json!({ "package": raw }).to_string();
        let data = make_rpk(&[("manifest.json", &manifest)]);
        assert_eq!(rpk_package_name(&data).as_deref(), Some(raw.trim()));
        assert_eq!(super::paid_quick_app_package(&data, false, Some(raw.trim()), None).unwrap(), raw.trim());

        let too_long = format!("a.{}", "b".repeat(159));
        for name in ["../com.app", "com.a/b", "com.a\\b", "com.a\0b", "com.a\nb", &too_long] {
            let manifest = serde_json::json!({ "package": name }).to_string();
            let data = make_rpk(&[("manifest.json", &manifest)]);
            assert_eq!(rpk_package_name(&data), None, "{name:?}");
            assert!(super::paid_quick_app_package(&data, false, None, None).is_err());
        }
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
