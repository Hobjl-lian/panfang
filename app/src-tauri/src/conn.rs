//! 连接总管：掉线检测 + 自动重连 + 保活（前台服务）。
//!
//! 分工：
//!  - **保活**（connkeep 插件的前台服务）钉住进程，让下面这些逻辑在后台也有机会跑；
//!  - **掉线检测**三条线：① 蓝牙通知通道报错（Kotlin 读线程 IOException → 这里）；
//!    ② 发送失败（socket 已死）；③ 心跳（每 15s 查一次设备状态，连续两次失败再复核一次）。
//!  - **自动重连**：确认掉线后按退避表重试（1/3/6/12/20/30s…约 2.4 分钟），
//!    成功发 `wf-link-restored`，全失败发 `wf-link-give-up`（界面给一句操作指引 + 手动重连）。
//!
//! 为什么放在 Rust 而不是前端：后台 WebView 的定时器会被 Chromium 节流，
//! JS 驱动的重连在后台根本不会跑；Rust 线程在前台服务下正常运行。
//!
//! 真机结论（2026-10-10）：手环配对过一次且没被别的 App 占用时，重新连回来**通常不需要**
//! 手环进「连接新手机」；少数连不回来 —— 所以退避表跑完就放弃，把选择权交回用户。
//!
//! 状态一律内存态、不持久化（用户的铁律：瞬时状态不落盘）。

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tokio::runtime::Handle;
use tokio::sync::watch;

use crate::{bridge, cloud, diag};

/// 心跳间隔
const HEARTBEAT: Duration = Duration::from_secs(15);
/// 单次心跳探测超时（设备刚连上/正在拉列表时会忙，别卡太紧 —— 真机实测 8s 偏紧）
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
/// 判死前的复核探测超时（复核要更宽容：宁可多等一下，也别误杀好链路）
const VERIFY_TIMEOUT: Duration = Duration::from_secs(15);
/// 判死前要连续失败几次（每次心跳算一次；避免单次抖动误报）
const FAILS_BEFORE_LOST: u32 = 2;
/// 重连退避（秒）：先快后慢；跑完即放弃（约 2.4 分钟）
const BACKOFF_SECS: &[u64] = &[1, 3, 6, 12, 20, 30, 30, 30];
/// 安装至少等完首轮退避和一次建链，另留两秒给调度和状态发布，不等完整的八轮。
const INSTALL_RECONNECT_LIMIT: Duration = bridge::CONNECT_BUDGET
    .saturating_add(Duration::from_secs(BACKOFF_SECS[0] + 2));
/// 重连前若还有长任务在收尾（安装/应用），最多等这么久
const BUSY_WAIT_LIMIT: Duration = Duration::from_secs(30);
/// 短命连接熔断：连接成功后在这么短时间内又掉线，算一次「空闲反复断开」
/// （买家录屏：连上后约 1 秒就断、再连再断；诊断 30 秒节流后看起来像 60~100 秒一次）
const FLAP_WINDOW: Duration = Duration::from_secs(120);
/// 连续几次短命连接后停止自动重连。买家被小米运动健康/另一台手机占着时，
/// 我们越自动重连越是在抢链路，不如停下并提示用户去关闭占用。
const FLAP_LIMIT: u32 = 3;

fn count_short_disconnect(
    started: &mut Option<Instant>,
    busy: bool,
    count: &AtomicU32,
) -> Option<(Duration, u32)> {
    let alive = started.take()?.elapsed();
    if busy || alive >= FLAP_WINDOW {
        count.store(0, Ordering::SeqCst);
        return None;
    }
    let flaps = count.fetch_add(1, Ordering::SeqCst) + 1;
    (flaps >= FLAP_LIMIT).then_some((alive, flaps))
}

static SUPERVISOR: OnceLock<Arc<Supervisor>> = OnceLock::new();

#[cfg(target_os = "android")]
static ACTIVE_ACTIVITIES: AtomicUsize = AtomicUsize::new(0);

#[cfg(any(target_os = "android", test))]
fn update_activity_available(counter: &AtomicUsize, available: bool) {
    if available {
        counter.fetch_add(1, Ordering::AcqRel);
    } else {
        let _ = counter.fetch_update(Ordering::AcqRel, Ordering::Acquire, |count| {
            Some(count.saturating_sub(1))
        });
    }
}

// MainActivity stays registered while the app is backgrounded and clears this
// before onDestroy hands control to Wry.
#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wristry_app_MainActivity_setNativeActivityAvailable(
    _env: *mut std::ffi::c_void,
    _activity: *mut std::ffi::c_void,
    available: u8,
) {
    update_activity_available(&ACTIVE_ACTIVITIES, available != 0);
}

pub(crate) fn activity_available() -> bool {
    #[cfg(target_os = "android")]
    return ACTIVE_ACTIVITIES.load(Ordering::Acquire) > 0;
    #[cfg(not(target_os = "android"))]
    true
}

pub(crate) fn page_available(app: &AppHandle) -> bool {
    activity_available() && !app.webview_windows().is_empty()
}

pub(crate) fn emit_if_available<T: serde::Serialize + Clone>(
    app: &AppHandle,
    event: &str,
    payload: T,
) -> bool {
    if !page_available(app) {
        return false;
    }
    if let Err(err) = app.emit(event, payload) {
        log::warn!("[conn] 发送事件 {event} 失败：{err}");
        return false;
    }
    true
}

/// Serialize transport handovers, including changes to a different address.
pub(crate) fn selection_lock() -> Arc<tokio::sync::Mutex<()>> {
    static LOCK: OnceLock<Arc<tokio::sync::Mutex<()>>> = OnceLock::new();
    LOCK.get_or_init(|| Arc::new(tokio::sync::Mutex::new(()))).clone()
}

/// Native calls and their cleanup serialize only against the same address.
pub(crate) fn connection_lock(addr: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: DeviceLocks = OnceLock::new();
    lock_for_address(&LOCKS, addr)
}

pub(crate) fn native_cleanup_lock(addr: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: DeviceLocks = OnceLock::new();
    lock_for_address(&LOCKS, addr)
}

type DeviceLocks = OnceLock<Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>>;

fn lock_for_address(locks: &DeviceLocks, addr: &str) -> Arc<tokio::sync::Mutex<()>> {
    let mut locks = locks.get_or_init(|| Mutex::new(HashMap::new())).lock();
    locks.retain(|_, lock| lock.strong_count() > 0);
    let key = crate::plugin::normalize_device_addr(addr);
    if let Some(lock) = locks.get(&key).and_then(Weak::upgrade) {
        return lock;
    }
    let lock = Arc::new(tokio::sync::Mutex::new(()));
    locks.insert(key, Arc::downgrade(&lock));
    lock
}

/// 设备品牌：决定重连走哪条握手路径
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DevBrand {
    Xiaomi,
    Vivo,
}

/// 期望保持的连接（连接成功后登记；用户主动断开/切换设备时清掉）
#[derive(Clone)]
pub struct DesiredConn {
    pub addr: String,
    pub name: String,
    pub authkey: String,
    pub brand: DevBrand,
    pub model: Option<String>,
    pub(crate) transport: bridge::TransportPreference,
    session: ConnectionAttempt,
}

/// 连接总管对外暴露的状态快照（`device_link_state` 命令 / 前端重挂载用）
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkState {
    pub addr: Option<String>,
    pub name: Option<String>,
    pub connected: bool,
    pub retrying: bool,
    pub gave_up: bool,
    pub busy: bool,
    pub connection_generation: u64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkLostPayload {
    addr: String,
    reason: String,
    will_retry: bool,
    attempt: u32,
    /// true = 短命连接熔断导致的掉线（前端别弹普通的「已断开，正在重连」）
    flap: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkRetryPayload {
    addr: String,
    attempt: u32,
    delay_ms: u64,
    /// true = 这次重连会先解除系统配对（短命掉线后的第一次重连，用来顶掉占用方）
    unpair: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkRestoredPayload {
    addr: String,
    name: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LinkGiveUpPayload {
    addr: String,
    reason: String,
    /// true = 短命连接熔断（不是退避跑完）；前端给「去关闭小米运动健康」的提示
    flap: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceStatusPayload {
    addr: String,
    battery: u32,
}

pub struct Supervisor {
    app: AppHandle,
    core: Handle,
    desired: Mutex<Option<DesiredConn>>,
    manual: Mutex<ManualSelection>,
    /// 期望连接的代际：换设备、主动断开或手动接管重连时，让旧重连作废。
    generation: watch::Sender<u64>,
    physical_generation: std::sync::atomic::AtomicU64,
    link_invalidated: watch::Sender<()>,
    connected: AtomicBool,
    retrying: AtomicBool,
    gave_up: AtomicBool,
    /// 本次掉线是否已经报过（一个掉线周期只报一次，避免刷屏）
    lost_notified: AtomicBool,
    /// 长任务（安装 / 应用编辑）计数：>0 时不做心跳，也不启动重连
    busy: AtomicUsize,
    /// 本次连接成功的时刻（确认掉线后才取走，软探测成功继续沿用）
    connected_at: Mutex<Option<Instant>>,
    /// 连续「连接成功后在 120 秒内又断」的次数（空闲掉线才计；传输中/长连接清零）
    flap_count: AtomicU32,
    probe_failures: AtomicU32,
    /// 保活通知是否已显示（Android 13+ 通知权限：首次连接时才弹框，
    /// 弹框之前 startForeground 的通知会被系统静默吞掉 → 权限给到后要补发一次）
    notif_ok: AtomicBool,
    /// 补发通知的尝试次数（放弃上限见 NOTIF_REFRESH_LIMIT）
    notif_refresh: AtomicU32,
}

/// 通知权限补发的尝试上限（15s × 40 ≈ 10 分钟；此后不再打扰）
const NOTIF_REFRESH_LIMIT: u32 = 40;

/// 长任务期间的心跳豁免（RAII）：命令进入时取一个，返回时自动放掉。
pub struct BusyGuard(Arc<Supervisor>);

impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.busy.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Default)]
struct ManualSelection {
    target: Option<(String, Option<String>, DevBrand)>,
    // Frontend invokes run concurrently; preserve click order even if a
    // cancellation or a newer connect reaches Rust before an older invoke.
    latest: Option<(u64, u64, u64)>,
    cancelled: std::collections::VecDeque<String>,
    user_cancelled: Option<Arc<AtomicBool>>,
    retired_targets: Vec<String>,
    // 仅在本次跨品牌试连期间保留原目标。凭证不离开连接总管。
    previous: Option<DesiredConn>,
}

impl ManualSelection {
    fn remember_previous(&mut self, desired: Option<&DesiredConn>, brand: DevBrand, addr: Option<&str>) {
        let eligible = |d: &DesiredConn| d.brand != brand && addr.is_some_and(|a| d.addr.eq_ignore_ascii_case(a));
        self.previous = desired.filter(|d| eligible(d)).cloned()
            .or_else(|| self.previous.take().filter(eligible));
    }

    fn confirm(&mut self, addr: &str, request_id: &str) {
        if self.matches(addr, Some(request_id)) {
            self.previous = None;
        }
    }

    fn take_previous(&mut self, addr: Option<&str>) -> Option<DesiredConn> {
        self.previous.take().filter(|d| addr.is_some_and(|a| d.addr.eq_ignore_ascii_case(a)))
    }

    fn forget_previous(&mut self, matches: impl FnOnce(&DesiredConn) -> bool) {
        if self.previous.as_ref().is_some_and(matches) {
            self.previous = None;
        }
    }

    fn prepare_xiaomi_logout(&mut self, desired: Option<&DesiredConn>) -> Option<String> {
        // 原表可能只在回退记录里，此时只销毁凭据，不打断正在试连的 vivo。
        self.forget_previous(|d| d.brand == DevBrand::Xiaomi);
        desired.filter(|d| d.brand == DevBrand::Xiaomi)
            .map(|d| d.addr.clone())
            .or_else(|| self.target.as_ref()
                .filter(|(_, _, brand)| *brand == DevBrand::Xiaomi)
                .map(|(addr, _, _)| addr.clone()))
    }

    fn order(id: &str) -> Option<(u64, u64, u64)> {
        let mut fields = id.split(':');
        Some((fields.next()?.parse().ok()?, fields.next()?.parse().ok()?, fields.next()?.parse().ok()?))
    }

    fn begin(&mut self, addr: &str, request_id: Option<String>, brand: DevBrand) -> bool {
        if request_id.as_ref().is_some_and(|id| self.cancelled.contains(id)) {
            return false;
        }
        if let Some(order) = request_id.as_deref().and_then(Self::order) {
            if self.latest.is_some_and(|latest| order <= latest) {
                return false;
            }
            self.latest = Some(order);
        }
        self.target = Some((addr.to_owned(), request_id, brand));
        true
    }

    fn matches(&self, addr: &str, request_id: Option<&str>) -> bool {
        self.target.as_ref().is_some_and(|(target, id, _)|
            target.eq_ignore_ascii_case(addr) && request_id.is_none_or(|request| id.as_deref() == Some(request)))
    }

    fn can_arm(&self, addr: &str, attempt: &ConnectionAttempt) -> bool {
        self.matches(addr, None) && !attempt.is_cancelled()
    }

    fn record_cancel(&mut self, request_id: &str) {
        self.latest = self.latest.max(Self::order(request_id));
        if self.cancelled.len() == 64 {
            self.cancelled.pop_front();
        }
        self.cancelled.push_back(request_id.into());
    }
}

#[derive(Clone)]
pub(crate) struct ConnectionAttempt {
    generation: watch::Receiver<u64>,
    id: u64,
    user_cancelled: Arc<AtomicBool>,
    expired: Arc<watch::Sender<bool>>,
    link: Arc<Mutex<Option<String>>>,
    transport: Arc<Mutex<(Option<bluetooth::btinterface::ConnectType>, bool)>>,
}

impl ConnectionAttempt {
    pub(crate) fn current(generation: &watch::Sender<u64>) -> Self {
        Self {
            generation: generation.subscribe(),
            id: *generation.borrow(),
            user_cancelled: Arc::new(AtomicBool::new(false)),
            expired: Arc::new(watch::Sender::new(false)),
            link: Arc::new(Mutex::new(None)),
            transport: Arc::new(Mutex::new((None, false))),
        }
    }

    pub(crate) fn cancellation_code(&self) -> &'static str {
        if self.user_cancelled.load(Ordering::Acquire) {
            "CANCELLED_BY_USER"
        } else if *self.expired.borrow() {
            "BT_CONNECT_TIMEOUT"
        } else {
            "PREEMPTED"
        }
    }

    pub(crate) fn expire(&self) {
        self.expired.send_replace(true);
    }

    fn fresh_link(&self) -> Self {
        Self {
            generation: self.generation.clone(),
            id: self.id,
            user_cancelled: self.user_cancelled.clone(),
            expired: Arc::new(watch::Sender::new(false)),
            link: Arc::new(Mutex::new(None)),
            transport: Arc::new(Mutex::new((None, false))),
        }
    }

    fn same_link(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.link, &other.link)
    }

    fn accepts_probe(&self, probed: &Self) -> bool {
        self.same_link(probed) && !self.is_cancelled() && self.link_loss().is_none()
    }

    pub(crate) fn reset_link(&self) {
        *self.link.lock() = None;
    }

    pub(crate) fn record_link_loss(&self, reason: &str) {
        let mut link = self.link.lock();
        if link.is_none() {
            *link = Some(reason.into());
        }
    }

    pub(crate) fn record_transport(&self, transport: bluetooth::btinterface::ConnectType) {
        let mut state = self.transport.lock();
        state.0 = Some(transport);
        state.1 |= transport == bluetooth::btinterface::ConnectType::BLE;
    }

    pub(crate) fn with_transport_details(&self, mut error: String) -> String {
        use bluetooth::btinterface::ConnectType;
        let (transport, ble_attempted) = *self.transport.lock();
        match transport {
            Some(ConnectType::BLE) => error.push_str(" [transport=ble]"),
            Some(ConnectType::SPP) => error.push_str(" [transport=spp]"),
            None => {}
        }
        if ble_attempted {
            error.push_str(" [ble_attempted=true]");
        }
        error
    }

    pub(crate) fn link_loss(&self) -> Option<String> {
        self.link.lock().clone()
    }

    pub(crate) async fn run<T>(&self, work: impl std::future::Future<Output = Result<T, String>>) -> Result<T, String> {
        tokio::select! {
            biased;
            _ = self.cancelled() => Err(bridge::CONNECT_CANCELLED.into()),
            result = work => result,
        }
    }

    pub(crate) fn is_cancelled(&self) -> bool {
        *self.generation.borrow() != self.id || *self.expired.borrow()
    }

    pub(crate) async fn cancelled(&self) {
        let mut generation = self.generation.clone();
        let mut expired = self.expired.subscribe();
        tokio::select! {
            _ = generation.wait_for(|id| *id != self.id) => {}
            _ = expired.wait_for(|expired| *expired) => {}
        }
    }
}

impl Supervisor {
    fn emit<T: serde::Serialize + Clone>(&self, event: &str, payload: T) {
        emit_if_available(&self.app, event, payload);
    }

    /// 保活前台服务：拉起 / 刷新（失败只记日志，不影响连接本身）
    #[cfg(target_os = "android")]
    fn start_keepalive(&self, name: &str, addr: &str) {
        use connkeep::ConnKeepExt;
        if !activity_available() {
            self.notif_ok.store(false, Ordering::SeqCst);
            return;
        }
        match self.app.conn_keep().start(name, addr) {
            Ok(st) => {
                let was = self.notif_ok.swap(st.notification_allowed, Ordering::SeqCst);
                if !was && st.notification_allowed {
                    log::info!("[conn] 保活服务在跑，通知已显示（running={}）", st.running);
                } else if !st.notification_allowed {
                    log::debug!("[conn] 保活服务在跑，但通知权限未允许（通知暂不显示）");
                }
            }
            Err(e) => log::warn!("[conn] 前台服务启动失败（不影响连接）: {e}"),
        }
    }

    #[cfg(target_os = "android")]
    fn stop_keepalive(&self) {
        use connkeep::ConnKeepExt;
        if !activity_available() {
            return;
        }
        if let Err(e) = self.app.conn_keep().stop() {
            log::warn!("[conn] 前台服务停止失败: {e}");
        }
    }

    pub(crate) fn begin_manual(
        &self, addr: &str, request_id: Option<String>, brand: DevBrand, restore_addr: Option<&str>,
    ) -> Result<ConnectionAttempt, String> {
        let mut desired = self.desired.lock();
        let mut manual = self.manual.lock();
        let previous_target = manual.target.as_ref().map(|target| target.0.clone());
        let user_cancelled = request_id.as_ref().is_some_and(|id| manual.cancelled.contains(id));
        if !manual.begin(addr, request_id, brand) {
            return Err(if user_cancelled { "CANCELLED_BY_USER" } else { "PREEMPTED" }.into());
        }
        let live = self.connected.load(Ordering::SeqCst) || self.retrying.load(Ordering::SeqCst);
        manual.remember_previous(desired.as_ref().filter(|_| live), brand, restore_addr);
        let previous = desired.take().map(|device| device.addr).or(previous_target);
        if let Some(previous) = previous.as_ref() {
            if !manual.retired_targets.iter().any(|target| target.eq_ignore_ascii_case(previous)) {
                manual.retired_targets.push(previous.clone());
            }
        }
        self.link_invalidated.send_replace(());
        self.generation.send_modify(|id| *id = id.wrapping_add(1));
        self.connected.store(false, Ordering::SeqCst);
        self.retrying.store(false, Ordering::SeqCst);
        let attempt = ConnectionAttempt::current(&self.generation);
        manual.user_cancelled = Some(attempt.user_cancelled.clone());
        drop(manual);
        drop(desired);
        if let Some(previous) = previous {
            crate::plugin::link_changed(&self.app, &previous, self.physical_generation.load(Ordering::SeqCst), false);
            self.sync_keepalive();
        }
        Ok(attempt)
    }

    pub(crate) fn take_retired_targets(&self) -> Vec<String> {
        std::mem::take(&mut self.manual.lock().retired_targets)
    }

    pub(crate) fn arm_manual(
        &self, attempt: &ConnectionAttempt, addr: &str, name: &str, authkey: &str,
        brand: DevBrand, model: Option<String>, transport: bridge::TransportPreference,
    ) -> bool {
        let mut desired = self.desired.lock();
        if !self.manual.lock().can_arm(addr, attempt) || attempt.link_loss().is_some() {
            return false;
        }
        *desired = Some(DesiredConn {
            addr: addr.to_owned(),
            name: name.to_owned(),
            authkey: authkey.to_owned(),
            brand,
            model,
            transport,
            session: attempt.clone(),
        });
        self.connected.store(true, Ordering::SeqCst);
        self.link_invalidated.send_replace(());
        let physical = self.physical_generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.retrying.store(false, Ordering::SeqCst);
        *self.connected_at.lock() = Some(Instant::now());
        self.flap_count.store(0, Ordering::SeqCst);
        self.gave_up.store(false, Ordering::SeqCst);
        self.lost_notified.store(false, Ordering::SeqCst);
        self.probe_failures.store(0, Ordering::SeqCst);
        self.notif_refresh.store(0, Ordering::SeqCst);
        crate::plugin::link_changed(&self.app, addr, physical, true);
        drop(desired);
        self.sync_keepalive();
        true
    }

    pub(crate) fn confirm_manual(&self, addr: &str, request_id: &str) {
        self.manual.lock().confirm(addr, request_id);
    }

    pub(crate) fn cancel_manual(self: &Arc<Self>, addr: &str, request_id: &str, restore_addr: Option<&str>) -> bool {
        self.disarm_matching(addr, Some(request_id), restore_addr)
    }

    pub(crate) fn disarm(self: &Arc<Self>, addr: &str) {
        self.disarm_matching(addr, None, None);
    }

    fn disarm_matching(self: &Arc<Self>, addr: &str, request_id: Option<&str>, restore_addr: Option<&str>) -> bool {
        let mut desired = self.desired.lock();
        let mut manual = self.manual.lock();
        if let Some(request) = request_id {
            manual.record_cancel(request);
        } else {
            // 用户主动断开原表，即使试连结果还没回来也撤销恢复资格。
            manual.forget_previous(|d| d.addr.eq_ignore_ascii_case(addr));
        }
        let target_matches = manual.matches(addr, request_id);
        let desired_matches = desired.as_ref().is_some_and(|device| device.addr.eq_ignore_ascii_case(addr));
        if !(target_matches || request_id.is_none() && desired_matches) {
            return false;
        }
        if target_matches {
            if let Some(cancelled) = manual.user_cancelled.take() {
                cancelled.store(true, Ordering::Release);
            }
            manual.target = None;
        }
        self.link_invalidated.send_replace(());
        self.generation.send_modify(|id| *id = id.wrapping_add(1));
        if desired_matches {
            *desired = None;
            self.connected.store(false, Ordering::SeqCst);
            self.retrying.store(false, Ordering::SeqCst);
            *self.connected_at.lock() = None;
            self.flap_count.store(0, Ordering::SeqCst);
            self.gave_up.store(false, Ordering::SeqCst);
            self.lost_notified.store(false, Ordering::SeqCst);
            self.probe_failures.store(0, Ordering::SeqCst);
            log::info!("[conn] 已撤销期望连接 {addr}，保活服务停止");
        }
        let reconnect = manual.take_previous(restore_addr).map(|previous| {
            // 旧会话已经失效。只恢复目标，真实在线事件由 retry_loop 发出。
            *desired = Some(previous);
            self.connected.store(false, Ordering::SeqCst);
            self.retrying.store(false, Ordering::SeqCst);
            self.gave_up.store(false, Ordering::SeqCst);
            self.flap_count.store(0, Ordering::SeqCst);
            *self.connected_at.lock() = None;
            ConnectionAttempt::current(&self.generation)
        });
        drop(manual);
        drop(desired);
        if let Some(generation) = reconnect {
            self.start_retry(true, Some(&generation));
            self.sync_keepalive();
        }
        if desired_matches {
            crate::plugin::link_changed(&self.app, addr, self.physical_generation.load(Ordering::SeqCst), false);
            self.sync_keepalive();
        }
        true
    }

    // 蓝牙回调可能在主线程。后台串行处理通知，轮到执行时再读取最新状态，
    // 释放连接锁后才调用需要主线程响应的安卓插件。
    fn sync_keepalive(&self) {
        #[cfg(target_os = "android")]
        tauri::async_runtime::spawn_blocking(|| {
            static KEEPALIVE: Mutex<()> = Mutex::new(());
            let _keepalive = KEEPALIVE.lock();
            if let Some(sup) = get() {
                let (desired, connected, gave_up) = {
                    let desired = sup.desired.lock();
                    (desired.clone(), sup.connected.load(Ordering::SeqCst), sup.gave_up.load(Ordering::SeqCst))
                };
                match desired {
                    Some(device) if connected => {
                        sup.start_keepalive(&device.name, &device.addr);
                    }
                    Some(device) if activity_available() => {
                        use connkeep::ConnKeepExt;
                        let state = if gave_up { "已断开" } else { "已断开，正在重连…" };
                        let text = format!("{}（{}）", device.name, state);
                        if let Err(err) = sup.app.conn_keep().set_status(&text) {
                            log::warn!("[conn] 更新保活通知失败（不影响连接）: {err}");
                        }
                    }
                    None => sup.stop_keepalive(),
                    _ => {}
                }
            }
        });
    }

    pub(crate) fn is_manual_target(&self, addr: &str) -> bool {
        self.manual.lock().matches(addr, None)
    }

    pub(crate) fn desired_addr(&self, brand: DevBrand) -> Option<String> {
        self.desired.lock().as_ref()
            .filter(|device| device.brand == brand)
            .map(|device| device.addr.clone())
    }

    pub(crate) fn prepare_xiaomi_logout(&self) -> Option<String> {
        let desired = self.desired.lock();
        self.manual.lock().prepare_xiaomi_logout(desired.as_ref())
    }

    /// 掉线上报（三条检测线都汇到这里）
    ///
    /// `hard = true`：链路确实死了（通知通道报错 / 发送失败）→ 重连时不必先验证；
    /// `hard = false`：心跳探测失败（可能是抖动）→ 重连前先复核一次，别误杀好链路。
    pub fn note_lost(self: &Arc<Self>, addr: &str, reason: &str, hard: bool) {
        self.note_lost_matching(addr, reason, hard, None);
    }

    pub(crate) fn note_lost_from_attempt(self: &Arc<Self>, addr: &str, reason: &str, attempt: &ConnectionAttempt) {
        self.note_lost_matching(addr, reason, true, Some(attempt));
    }

    fn note_lost_matching(self: &Arc<Self>, addr: &str, reason: &str, hard: bool, attempt: Option<&ConnectionAttempt>) {
        let desired = self.desired.lock();
        let Some(device) = desired.as_ref().filter(|device| {
            device.addr.eq_ignore_ascii_case(addr)
                && attempt.is_none_or(|attempt| !attempt.is_cancelled() && device.session.same_link(attempt))
        }) else {
            return;
        };
        // 复核期间不重复启动重连，但必须记住硬断线，不能让迟到的成功探测覆盖它。
        if hard {
            device.session.record_link_loss(reason);
        }
        if self.gave_up.load(Ordering::SeqCst)
            || (!self.connected.load(Ordering::SeqCst) && self.retrying.load(Ordering::SeqCst))
        {
            return;
        }
        let generation = ConnectionAttempt::current(&self.generation);
        self.link_invalidated.send_replace(());
        let was_connected = self.connected.swap(false, Ordering::SeqCst);
        if was_connected {
            crate::plugin::link_changed(&self.app, addr, self.physical_generation.load(Ordering::SeqCst), false);
        }
        self.probe_failures.store(0, Ordering::SeqCst);

        if hard && self.confirm_disconnect(addr, reason) {
            drop(desired);
            self.sync_keepalive();
            return;
        }
        if !self.lost_notified.swap(true, Ordering::SeqCst) {
            log::warn!("[conn] 判定掉线（{}）{addr}，开始自动重连", if hard { "硬" } else { "软" });
            self.emit(
                "wf-link-lost",
                LinkLostPayload {
                    addr: addr.to_string(),
                    reason: reason.to_string(),
                    will_retry: true,
                    attempt: 0,
                    flap: false,
                },
            );
        }
        // 通知如实翻成「断开中」：用户锁屏/切走时只能看到通知栏，那里不能再骗人
        drop(desired);
        self.sync_keepalive();
        self.start_retry(hard, Some(&generation));
    }

    /// 持有 desired 锁时调用。一次物理连接只计一次掉线，复核成功不计。
    fn confirm_disconnect(&self, addr: &str, reason: &str) -> bool {
        let Some((alive, flaps)) = count_short_disconnect(
            &mut self.connected_at.lock(),
            self.busy.load(Ordering::SeqCst) > 0,
            &self.flap_count,
        ) else {
            return false;
        };
        let msg = format!(
            "{reason}（连接仅维持 {} 秒，连续 {flaps} 次；多为小米运动健康/另一台手机占用）",
            alive.as_secs()
        );
        self.retrying.store(false, Ordering::SeqCst);
        self.gave_up.store(true, Ordering::SeqCst);
        log::warn!("[conn] 短命连接熔断：{addr} {msg}");
        if !self.lost_notified.swap(true, Ordering::SeqCst) {
            self.emit(
                "wf-link-lost",
                LinkLostPayload {
                    addr: addr.to_string(),
                    reason: msg.clone(),
                    will_retry: false,
                    attempt: 0,
                    flap: true,
                },
            );
        }
        self.emit(
            "wf-link-give-up",
            LinkGiveUpPayload {
                addr: addr.to_string(),
                reason: msg,
                flap: true,
            },
        );
        true
    }

    /// 重新武装一轮重连（回前台 / 用户点重连时调）：已连着就是空操作。
    /// 注意这里**不发 wf-link-lost**：界面此刻已经是红的（掉线时发过一次），
    /// 这一轮的第一步是先复核探测 —— 复核成功直接发 restored，不会来回闪。
    ///
    /// `force = false`（前端的自动兜底：60 秒探测失败 / 回前台）在**已放弃**时是空操作 ——
    /// 否则放弃后每 60 秒又重头跑满 8 次退避，买家看到的就是「一直一直在重连」。
    /// `force = true` 只在有证据说明链路可能还活着时用（探测成功但仍显示未连接：
    /// 请总管复核一次），这时允许无视 give-up。
    pub fn relink(self: &Arc<Self>, force: bool) {
        if self.desired.lock().is_none() {
            return;
        }
        if self.connected.load(Ordering::SeqCst) {
            return;
        }
        if self.gave_up.load(Ordering::SeqCst) && !force {
            log::info!("[conn] 已放弃自动重连，等用户手动重连（忽略本次自动兜底）");
            return;
        }
        self.gave_up.store(false, Ordering::SeqCst);
        self.start_retry(false, None);
    }

    fn start_retry(self: &Arc<Self>, hard: bool, previous: Option<&ConnectionAttempt>) {
        let reconnect = {
            let desired = self.desired.lock();
            if desired.is_none() || previous.is_some_and(ConnectionAttempt::is_cancelled)
                || self.retrying.swap(true, Ordering::SeqCst) {
                return;
            }
            ConnectionAttempt::current(&self.generation)
        };
        let sup = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            sup.retry_loop(hard, reconnect).await;
        });
    }

    pub(crate) fn install_generation(&self, addr: &str) -> Option<u64> {
        let desired = self.desired.lock();
        desired
            .as_ref()
            .filter(|d| d.addr.eq_ignore_ascii_case(addr))
            .map(|_| *self.generation.borrow())
    }

    pub(crate) fn watch_link_loss(&self) -> watch::Receiver<()> {
        self.link_invalidated.subscribe()
    }

    // 只取已握手连接的身份，不导出绑定材料。切换与重连也在同一把锁内更新代次。
    pub(crate) fn tool_link(&self) -> Option<(DevBrand, pluginsystem::device_transfer::DeviceLink)> {
        let desired = self.desired.lock();
        let device = desired.as_ref()?;
        if !self.connected.load(Ordering::SeqCst) || self.retrying.load(Ordering::SeqCst)
            || device.session.is_cancelled() || device.session.link_loss().is_some()
        {
            return None;
        }
        Some((device.brand, pluginsystem::device_transfer::DeviceLink {
            addr: device.addr.clone(),
            connection_generation: self.physical_generation.load(Ordering::SeqCst),
        }))
    }

    pub(crate) fn plugin_link(&self, addr: &str) -> Result<pluginsystem::device_transfer::DeviceLink, String> {
        let desired = self.desired.lock();
        let Some(device) = desired.as_ref().filter(|device| {
            crate::plugin::normalize_device_addr(&device.addr) == crate::plugin::normalize_device_addr(addr)
        }) else {
            return Err("设备未连接".into());
        };
        crate::plugin::ensure_xiaomi(device.brand)?;
        if !self.connected.load(Ordering::SeqCst) || self.retrying.load(Ordering::SeqCst) {
            return Err("设备未连接".into());
        }
        Ok(pluginsystem::device_transfer::DeviceLink {
            addr: device.addr.clone(),
            connection_generation: self.physical_generation.load(Ordering::SeqCst),
        })
    }

    // Hold selection stable only while an already-validated request is queued.
    pub(crate) fn with_install_selection<T>(
        &self,
        addr: &str,
        generation: u64,
        submit: impl FnOnce() -> T,
    ) -> Option<T> {
        let desired = self.desired.lock();
        if *self.generation.borrow() != generation
            || !desired.as_ref().is_some_and(|device| device.addr.eq_ignore_ascii_case(addr))
        {
            return None;
        }
        Some(submit())
    }

    pub(crate) fn install_link_ready(&self, addr: &str, generation: u64) -> bool {
        self.install_generation(addr) == Some(generation)
            && self.connected.load(Ordering::SeqCst)
            && !self.retrying.load(Ordering::SeqCst)
    }

    pub(crate) fn install_link_started_at(&self) -> Option<Instant> {
        *self.connected_at.lock()
    }

    pub(crate) fn request_install_reconnect(
        self: &Arc<Self>,
        addr: &str,
        generation: u64,
        previous: Option<Instant>,
        reason: &str,
    ) {
        let session = {
            let desired = self.desired.lock();
            if *self.generation.borrow() != generation || *self.connected_at.lock() != previous {
                return;
            }
            desired.as_ref()
                .filter(|device| device.addr.eq_ignore_ascii_case(addr))
                .map(|device| device.session.clone())
        };
        if let Some(session) = session {
            self.note_lost_from_attempt(addr, reason, &session);
        }
    }

    pub(crate) async fn wait_for_install_reconnect(
        &self,
        addr: &str,
        generation: u64,
        previous: Option<Instant>,
    ) -> bool {
        // Bound the install's wait independently of the supervisor's full backoff.
        tokio::time::timeout(INSTALL_RECONNECT_LIMIT, async {
            loop {
                if self.install_generation(addr) != Some(generation)
                    || self.gave_up.load(Ordering::SeqCst)
                {
                    return false;
                }
                if self.install_link_ready(addr, generation)
                    && self.install_link_started_at().is_some_and(|started| Some(started) != previous)
                {
                    return true;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .unwrap_or(false)
    }

    async fn retry_loop(self: Arc<Self>, hard: bool, reconnect: ConnectionAttempt) {
        let mut last_err = String::new();
        let mut authkey_refresh_attempted = false;
        if reconnect.is_cancelled() {
            return;
        }

        // 软化掉线先复核一次：真的还活着就直接恢复，别把好链路拆了重连
        if !hard {
            let Some(d) = self.desired.lock().clone() else { return };
            let verified = !reconnect.is_cancelled()
                && !d.session.is_cancelled()
                && d.session.link_loss().is_none()
                && page_available(&self.app)
                && matches!(
                    tokio::time::timeout(VERIFY_TIMEOUT, bridge::probe_device_status(&d.addr)).await,
                    Ok(Ok(_))
                );
            let _connection = if verified {
                Some(connection_lock(&d.addr).lock_owned().await)
            } else {
                None
            };
            let desired = self.desired.lock();
            let Some(current) = desired.as_ref() else { return };
            if reconnect.is_cancelled() || !current.session.same_link(&d.session) {
                return;
            }
            if verified && current.session.accepts_probe(&d.session) {
                self.connected.store(true, Ordering::SeqCst);
                self.probe_failures.store(0, Ordering::SeqCst);
                self.lost_notified.store(false, Ordering::SeqCst);
                self.retrying.store(false, Ordering::SeqCst);
                log::info!("[conn] 复核探测成功，链路仍在 → 不重连");
                crate::plugin::link_changed(&self.app, &d.addr, self.physical_generation.load(Ordering::SeqCst), true);
                self.emit("wf-link-restored", LinkRestoredPayload { addr: d.addr, name: d.name });
                drop(desired);
                self.sync_keepalive();
                return;
            }
            if self.confirm_disconnect(&d.addr, "连接复核失败") {
                drop(desired);
                self.sync_keepalive();
                return;
            }
        }

        for (i, delay) in BACKOFF_SECS.iter().enumerate() {
            let attempt = (i + 1) as u32;
            if reconnect.is_cancelled() {
                log::info!("[conn] 期望连接已变化，自动重连作废");
                return;
            }
            let mut d = {
                let desired = self.desired.lock();
                if reconnect.is_cancelled() {
                    return;
                }
                let Some(device) = desired.clone() else { return };
                device
            };
            // 凭据问题无法靠退避修复，且此时还未预告或执行解配对。
            if d.brand == DevBrand::Xiaomi
                && let Err(err) = bridge::xiaomi_authkey_preflight(
                    &d.authkey,
                    d.model.as_deref(),
                    "reconnect_preflight",
                )
            {
                last_err = err;
                break;
            }
            // 短命掉线后，首轮重连仍先保留配对。只有本轮明确出现配对通道冲突才解配对。
            let may_unpair = attempt == 1 && self.flap_count.load(Ordering::SeqCst) > 0;
            self.emit(
                "wf-link-retry",
                LinkRetryPayload {
                    addr: d.addr.clone(),
                    attempt,
                    delay_ms: delay * 1000,
                    unpair: false,
                },
            );
            log::info!(
                "[conn] 第 {attempt} 次重连将在 {delay}s 后尝试（{}，may_unpair={may_unpair}）",
                d.addr
            );
            tokio::select! {
                _ = reconnect.cancelled() => return,
                _ = tokio::time::sleep(Duration::from_secs(*delay)) => {}
            }

            // 长任务收尾期间不动 socket（最多等 BUSY_WAIT_LIMIT）
            let wait_start = std::time::Instant::now();
            while self.busy.load(Ordering::SeqCst) > 0 {
                if reconnect.is_cancelled() || wait_start.elapsed() > BUSY_WAIT_LIMIT {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            let _selection = tokio::select! {
                _ = reconnect.cancelled() => return,
                selection = selection_lock().lock_owned() => selection,
            };
            // 试连可能在取得串行锁前已被取消，此时仍需拆掉原来的物理会话。
            for previous in self.take_retired_targets() {
                let _previous = connection_lock(&previous).lock_owned().await;
                bridge::teardown_device(&previous).await;
            }
            let _connection = tokio::select! {
                _ = reconnect.cancelled() => return,
                connection = connection_lock(&d.addr).lock_owned() => connection,
            };
            if reconnect.is_cancelled() {
                return;
            }
            if !page_available(&self.app) {
                last_err = "Android Activity unavailable".to_string();
                continue;
            }

            d.session.expire();
            let mut link = reconnect.fresh_link();
            let mut attempt_result = match d.brand {
                DevBrand::Vivo => {
                    // vivo 没有 authkey：openId 由 vivo.rs 按地址读本地记录（必要时只读探测）
                    let attempt_id = format!("vivo-reconnect-{}", bluetooth::btinterface::next_session_id());
                    bridge::connect_vivo(&self.app, &self.core, &d.name, &d.addr, &link, &attempt_id).await
                }
                DevBrand::Xiaomi => {
                    let bond = if may_unpair {
                        bridge::BondPolicy::UnpairOnFailure
                    } else {
                        bridge::BondPolicy::Keep
                    };
                    bridge::connect_inner(
                        self.core.clone(),
                        d.name.clone(),
                        d.addr.clone(),
                        d.authkey.clone(),
                        bond,
                        d.model.as_deref(),
                        "reconnect_preflight",
                        &link,
                        d.transport,
                    )
                    .await
                }
            };
            if d.brand == DevBrand::Xiaomi
                && let Err(err) = &attempt_result
                && bridge::is_xiaomi_authkey_mismatch(err)
            {
                last_err = err.clone();
                if reconnect.is_cancelled() {
                    return;
                }
                if authkey_refresh_attempted {
                    break;
                }
                authkey_refresh_attempted = true;
                let state = self.app.state::<bridge::AppState>();
                let devices = tokio::select! {
                    _ = reconnect.cancelled() => return,
                    devices = async {
                        let _account = cloud::XIAOMI_ACCOUNT.lock().await;
                        cloud::refresh_saved_device_list(&state, true).await
                    } => devices,
                };
                let replacement = devices.as_deref().map_err(|err| *err).and_then(|devices| {
                    cloud::replacement_authkey(devices, &d.addr, &d.authkey)
                });
                let device = match replacement {
                    Ok(device) => device,
                    Err(reason) => {
                        let class = reason.split_once(':').map_or(reason, |(code, _)| code);
                        diag::report(
                            "connect", "authkey_refresh_reconnect_stopped",
                            &format!("phase:reconnect class:{class}"),
                            d.model.as_deref(),
                        );
                        break;
                    }
                };
                {
                    let mut desired = self.desired.lock();
                    if reconnect.is_cancelled() {
                        return;
                    }
                    let Some(current) = desired.as_mut() else { return };
                    current.authkey.clone_from(&device.authkey);
                    if !device.model.trim().is_empty() {
                        current.model = Some(device.model.clone());
                    }
                    d = current.clone();
                }
                diag::info(
                    "connect", "authkey_refreshed_reconnect", "phase:reconnect class:changed_key",
                    d.model.as_deref(),
                );
                if reconnect.is_cancelled() {
                    return;
                }
                link.expire();
                link = reconnect.fresh_link();
                attempt_result = bridge::connect_inner(
                    self.core.clone(),
                    d.name.clone(),
                    d.addr.clone(),
                    d.authkey.clone(),
                    bridge::BondPolicy::Keep,
                    d.model.as_deref(),
                    "reconnect_after_key_refresh",
                    &link,
                    d.transport,
                ).await;
                if reconnect.is_cancelled() && attempt_result.is_err() {
                    return;
                }
                if let Err(err) = &attempt_result {
                    if bridge::is_xiaomi_authkey_mismatch(err) {
                        last_err = err.clone();
                        break;
                    }
                    diag::report(
                        "connect", "authkey_retry_reconnect_failed",
                        "phase:reconnect_after_key_refresh class:connect_failed",
                        d.model.as_deref(),
                    );
                    last_err = "更新设备密钥后未能连接手表".into();
                    continue;
                }
            }
            match attempt_result
            {
                Ok(_) => {
                    let restored = {
                        let mut desired = self.desired.lock();
                        if let Some(device) = desired.as_mut().filter(|_| !reconnect.is_cancelled() && link.link_loss().is_none()) {
                            device.session = link.clone();
                            self.link_invalidated.send_replace(());
                            self.physical_generation.fetch_add(1, Ordering::SeqCst);
                            self.connected.store(true, Ordering::SeqCst);
                            *self.connected_at.lock() = Some(Instant::now());
                            self.retrying.store(false, Ordering::SeqCst);
                            self.gave_up.store(false, Ordering::SeqCst);
                            self.lost_notified.store(false, Ordering::SeqCst);
                            self.probe_failures.store(0, Ordering::SeqCst);
                            crate::plugin::link_changed(&self.app, &d.addr, self.physical_generation.load(Ordering::SeqCst), true);
                            self.emit("wf-link-restored", LinkRestoredPayload {
                                addr: d.addr.clone(), name: d.name.clone(),
                            });
                            true
                        } else {
                            false
                        }
                    };
                    if !restored {
                        // 用户在这轮重连跑到一半时主动断开/切了设备：这条刚建立的连接不属于任何人，
                        // 拆掉它（否则会出现「界面显示未连接、其实 socket 还活着」的脏状态）
                        log::warn!("[conn] 重连未能接管链路，释放会话");
                        link.expire();
                        bridge::teardown_device(&d.addr).await;
                        if reconnect.is_cancelled() {
                            return;
                        }
                        last_err = "LINK_DROPPED: 链路在自动重连完成前断开".into();
                        continue;
                    }
                    log::info!("[conn] 自动重连成功（第 {attempt} 次）{}", d.addr);
                    self.sync_keepalive();
                    return;
                }
                Err(e) => {
                    if reconnect.is_cancelled() {
                        return;
                    }
                    log::warn!("[conn] 第 {attempt} 次重连失败: {e}");
                    last_err = e;
                }
            }
        }

        {
            let desired = self.desired.lock();
            if reconnect.is_cancelled() {
                return;
            }
            self.gave_up.store(true, Ordering::SeqCst);
            self.retrying.store(false, Ordering::SeqCst);
            log::warn!("[conn] 自动重连放弃：{last_err}");
            self.emit(
                "wf-link-give-up",
                LinkGiveUpPayload {
                    addr: desired.as_ref().map(|d| d.addr.clone()).unwrap_or_default(),
                    reason: last_err,
                    flap: false,
                },
            );
        }
        self.sync_keepalive();
    }

    /// 心跳一轮：正连着、不忙，就查一次设备状态
    async fn tick(self: &Arc<Self>) {
        if self.busy.load(Ordering::SeqCst) > 0 || !page_available(&self.app) {
            return;
        }
        let (d, generation) = {
            let desired = self.desired.lock();
            let Some(device) = desired.clone() else { return };
            (device, ConnectionAttempt::current(&self.generation))
        };
        if !self.connected.load(Ordering::SeqCst) {
            return; // 掉线中：重连流程在管
        }
        // 通知权限可能是服务起来之后才允许的（首次连接才弹框）→ 补发，让保活通知显示出来
        if !self.notif_ok.load(Ordering::SeqCst)
            && self.notif_refresh.fetch_add(1, Ordering::SeqCst) < NOTIF_REFRESH_LIMIT
        {
            self.sync_keepalive();
        }
        let result = tokio::select! {
            biased;
            _ = generation.cancelled() => return,
            result = tokio::time::timeout(PROBE_TIMEOUT, bridge::probe_device_status(&d.addr)) => result,
        };
        // 同一设备自动重连不会切换代际，旧链路的迟到心跳不能改变新链路的状态。
        let desired = self.desired.lock();
        if !self.connected.load(Ordering::SeqCst) || self.busy.load(Ordering::SeqCst) > 0
            || !desired.as_ref().is_some_and(|device| device.session.accepts_probe(&d.session))
        {
            return;
        }
        match result {
            Ok(Ok(battery)) => {
                self.probe_failures.store(0, Ordering::SeqCst);
                // 和掉线事件在同一个锁内发布，避免迟到的心跳将界面改回已连接。
                self.emit(
                    "wf-device-status",
                    DeviceStatusPayload {
                        addr: d.addr,
                        battery,
                    },
                );
            }
            Ok(Err(e)) => {
                let n = self.probe_failures.fetch_add(1, Ordering::SeqCst) + 1;
                drop(desired);
                log::warn!("[conn] 心跳 #{n} 失败: {e}");
                if n >= FAILS_BEFORE_LOST {
                    self.note_lost_matching(&d.addr, "心跳连续失败", false, Some(&d.session));
                }
            }
            Err(_) => {
                let n = self.probe_failures.fetch_add(1, Ordering::SeqCst) + 1;
                drop(desired);
                log::warn!("[conn] 心跳 #{n} 超时");
                if n >= FAILS_BEFORE_LOST {
                    self.note_lost_matching(&d.addr, "心跳连续超时", false, Some(&d.session));
                }
            }
        }
    }

    /// 最近是否处于「连上几秒就被掐」的短命掉线状态（flap_count 只在长连接掉线 /
    /// 主动断开 / 新一轮手动连接成功时清零）。手动连接据此决定要不要先解配对。
    pub fn in_flap_episode(&self) -> bool {
        self.flap_count.load(Ordering::SeqCst) > 0
    }

    pub fn state(&self) -> LinkState {
        let d = self.desired.lock().clone();
        LinkState {
            addr: d.as_ref().map(|x| x.addr.clone()),
            name: d.as_ref().map(|x| x.name.clone()),
            connected: self.connected.load(Ordering::SeqCst),
            retrying: self.retrying.load(Ordering::SeqCst),
            gave_up: self.gave_up.load(Ordering::SeqCst),
            busy: self.busy.load(Ordering::SeqCst) > 0,
            connection_generation: self.physical_generation.load(Ordering::SeqCst),
        }
    }
}

/// 取总管（未初始化返回 None；setup 里初始化一次）
pub fn get() -> Option<Arc<Supervisor>> {
    SUPERVISOR.get().cloned()
}

/// 长任务标记：安装 / 应用编辑开始时取，结束自动放
pub fn busy_guard() -> Option<BusyGuard> {
    get().map(|s| {
        s.busy.fetch_add(1, Ordering::SeqCst);
        BusyGuard(s)
    })
}

/// 初始化：登记全局总管并启动心跳循环（setup 里调一次）
pub fn init(app: AppHandle, core: Handle) {
    let sup = Arc::new(Supervisor {
        app,
        core,
        desired: Mutex::new(None),
        manual: Mutex::new(ManualSelection::default()),
        generation: watch::Sender::new(0),
        physical_generation: std::sync::atomic::AtomicU64::new(0),
        link_invalidated: watch::Sender::new(()),
        connected: AtomicBool::new(false),
        retrying: AtomicBool::new(false),
        gave_up: AtomicBool::new(false),
        lost_notified: AtomicBool::new(false),
        busy: AtomicUsize::new(0),
        connected_at: Mutex::new(None),
        flap_count: AtomicU32::new(0),
        probe_failures: AtomicU32::new(0),
        notif_ok: AtomicBool::new(false),
        notif_refresh: AtomicU32::new(0),
    });
    if SUPERVISOR.set(Arc::clone(&sup)).is_err() {
        return; // 已经初始化过
    }
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(HEARTBEAT).await;
            sup.tick().await;
        }
    });
    log::info!("[conn] 连接总管就绪（心跳 {}s / 退避重连 / 前台服务保活）", HEARTBEAT.as_secs());
}

#[cfg(test)]
mod manual_reconnect_tests {
    use super::*;

    #[test]
    fn install_wait_covers_first_backoff_and_full_connection_attempt() {
        let first_round = Duration::from_secs(BACKOFF_SECS[0]) + bridge::CONNECT_BUDGET;
        assert!(INSTALL_RECONNECT_LIMIT > first_round);
        assert!(INSTALL_RECONNECT_LIMIT < first_round + bridge::CONNECT_BUDGET);
    }

    #[test]
    fn late_probe_cannot_restore_a_lost_replaced_or_cancelled_session() {
        let generation = watch::Sender::new(7);
        let session = ConnectionAttempt::current(&generation);
        let probe = session.clone();
        assert!(session.accepts_probe(&probe));
        session.record_link_loss("closed");
        assert!(!session.accepts_probe(&probe));

        let new_link = session.fresh_link();
        assert!(!new_link.accepts_probe(&probe));
        assert!(new_link.accepts_probe(&new_link));
        new_link.expire();
        assert!(!new_link.accepts_probe(&new_link));
        let switched = session.fresh_link();
        generation.send_modify(|id| *id += 1);
        assert!(!switched.accepts_probe(&switched));
    }

    #[test]
    fn flap_limit_counts_each_confirmed_idle_link_only_once() {
        let count = AtomicU32::new(0);
        for n in 1..=FLAP_LIMIT {
            let mut started = Some(Instant::now());
            let limit = count_short_disconnect(&mut started, false, &count);
            assert_eq!(limit.is_some(), n == FLAP_LIMIT);
            assert!(count_short_disconnect(&mut started, false, &count).is_none());
            assert_eq!(count.load(Ordering::SeqCst), n);
        }
        assert!(count_short_disconnect(&mut Some(Instant::now()), true, &count).is_none());
        assert_eq!(count.load(Ordering::SeqCst), 0);
        count.store(FLAP_LIMIT - 1, Ordering::SeqCst);
        let mut stable = Some(Instant::now() - FLAP_WINDOW);
        assert!(count_short_disconnect(&mut stable, false, &count).is_none());
        assert_eq!(count.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn newer_device_can_run_while_previous_address_is_still_unwinding() {
        let generation = watch::Sender::new(7);
        let mut manual = ManualSelection::default();
        assert!(manual.begin("A", Some("100:1:1".into()), DevBrand::Xiaomi));
        let old = ConnectionAttempt::current(&generation);
        let old_native = connection_lock("A").lock_owned().await;

        let (started, running) = tokio::sync::oneshot::channel();
        let old_attempt = old.clone();
        let a = tokio::spawn(async move {
            old_attempt.run(async {
                let _ = started.send(());
                std::future::pending::<Result<(), String>>().await
            }).await
        });
        running.await.unwrap();

        assert!(manual.begin("B", Some("100:2:1".into()), DevBrand::Xiaomi));
        generation.send_modify(|id| *id += 1);
        let next = ConnectionAttempt::current(&generation);
        let b = async {
            let _new_native = connection_lock("B").lock_owned().await;
            assert!(manual.matches("B", Some("100:2:1")));
            assert!(manual.can_arm("B", &next));
            assert!(!manual.can_arm("A", &old));
            Ok(())
        };
        tokio::time::timeout(Duration::from_secs(1), next.run(b)).await.unwrap().unwrap();
        assert_eq!(tokio::time::timeout(Duration::from_secs(1), a).await.unwrap().unwrap(),
                   Err(bridge::CONNECT_CANCELLED.into()));
        assert!(old.is_cancelled());
        assert!(!next.is_cancelled());
        assert!(connection_lock("a").try_lock().is_err());
        drop(old_native);
    }

    #[test]
    fn cross_brand_restore_follows_only_the_latest_selection() {
        for (brand, other) in [(DevBrand::Xiaomi, DevBrand::Vivo), (DevBrand::Vivo, DevBrand::Xiaomi)] {
            let generation = watch::Sender::new(1);
            let original = DesiredConn {
                addr: "A".into(), name: "original".into(), authkey: String::new(), brand,
                model: None, transport: bridge::TransportPreference::Auto,
                session: ConnectionAttempt::current(&generation),
            };
            let mut manual = ManualSelection::default();
            assert!(manual.begin("B", Some("10:1:1".into()), other));
            manual.remember_previous(Some(&original), other, Some("a"));
            generation.send_modify(|g| *g += 1);
            assert!(manual.begin("C", Some("10:2:1".into()), other));
            manual.remember_previous(None, other, Some("A"));
            assert!(!manual.matches("B", Some("10:1:1")));
            manual.confirm("B", "10:1:1"); // 迟到的确认不能撤销下一次切换的恢复目标
            assert!(manual.matches("C", Some("10:2:1")));
            let restore = manual.take_previous(Some("A")).unwrap();
            assert_eq!(restore.brand, brand);
            assert!(restore.session.is_cancelled());
            assert!(manual.take_previous(Some("A")).is_none());

            manual.remember_previous(Some(&original), other, Some("A"));
            assert!(manual.take_previous(None).is_none()); // 主动断开
            assert!(manual.take_previous(Some("A")).is_none());
            manual.remember_previous(Some(&original), other, Some("A"));
            manual.confirm("C", "10:2:1");
            assert!(manual.take_previous(Some("A")).is_none());
            manual.remember_previous(Some(&original), brand, Some("A"));
            assert!(manual.take_previous(Some("A")).is_none()); // 同品牌
        }
    }

    #[test]
    fn logout_or_removing_original_revokes_restore_without_cancelling_vivo() {
        let generation = watch::Sender::new(1);
        let original = DesiredConn {
            addr: "Mi".into(), name: "original".into(), authkey: String::new(),
            brand: DevBrand::Xiaomi, model: None, transport: bridge::TransportPreference::Auto,
            session: ConnectionAttempt::current(&generation),
        };
        let mut manual = ManualSelection::default();
        assert!(manual.begin("V", Some("10:1:1".into()), DevBrand::Vivo));
        for logout in [true, false] {
            manual.remember_previous(Some(&original), DevBrand::Vivo, Some("Mi"));
            assert!(manual.previous.is_some());
            if logout {
                assert_eq!(manual.prepare_xiaomi_logout(None), None);
            } else {
                manual.forget_previous(|d| d.addr.eq_ignore_ascii_case("mi"));
            }
            assert!(manual.previous.is_none());
            assert!(manual.matches("V", Some("10:1:1")));
            assert!(manual.take_previous(Some("Mi")).is_none());
        }
        // 若恢复先于退出发生，仍要断开已经接管的原小米表。
        assert_eq!(manual.prepare_xiaomi_logout(Some(&original)).as_deref(), Some("Mi"));
        let vivo = DesiredConn { addr: "V".into(), brand: DevBrand::Vivo, ..original };
        assert!(manual.begin("Mi", Some("10:2:1".into()), DevBrand::Xiaomi));
        manual.remember_previous(Some(&vivo), DevBrand::Xiaomi, Some("V"));
        assert_eq!(manual.prepare_xiaomi_logout(None).as_deref(), Some("Mi"));
        assert!(manual.take_previous(Some("V")).is_some());
    }

    #[test]
    fn delayed_connect_and_cancel_preserve_the_latest_intent() {
        let mut manual = ManualSelection::default();
        manual.record_cancel("100:1:1");
        assert!(!manual.begin("A", Some("100:1:1".into()), DevBrand::Xiaomi));
        assert!(manual.begin("B", Some("100:2:1".into()), DevBrand::Xiaomi));
        manual.record_cancel("100:1:1");
        assert!(manual.matches("B", Some("100:2:1")));
        assert!(!manual.matches("B", Some("100:1:1")));
        assert!(manual.begin("B", Some("100:2:2".into()), DevBrand::Xiaomi));
    }

    #[test]
    fn cancellation_tombstones_opaque_request_ids() {
        let mut manual = ManualSelection::default();
        manual.record_cancel("opaque-previous");
        assert!(!manual.begin("A", Some("opaque-previous".into()), DevBrand::Xiaomi));
        assert!(manual.begin("A", Some("opaque-next".into()), DevBrand::Xiaomi));
    }

    #[test]
    fn new_link_in_same_reconnect_generation_has_independent_health() {
        let generation = watch::Sender::new(7);
        let reconnect = ConnectionAttempt::current(&generation);
        let previous = reconnect.fresh_link();
        previous.record_link_loss("old EOF");
        previous.expire();
        let next = reconnect.fresh_link();
        assert!(previous.is_cancelled());
        assert!(!next.is_cancelled());
        assert!(!previous.same_link(&next));
        assert!(next.link_loss().is_none());
    }

    #[test]
    fn activity_counter_saturates_at_zero_without_underflow() {
        let counter = AtomicUsize::new(0);
        update_activity_available(&counter, false);
        assert_eq!(counter.load(Ordering::Acquire), 0);
        update_activity_available(&counter, true);
        assert_eq!(counter.load(Ordering::Acquire), 1);
        update_activity_available(&counter, false);
        update_activity_available(&counter, false);
        assert_eq!(counter.load(Ordering::Acquire), 0);
    }
}
