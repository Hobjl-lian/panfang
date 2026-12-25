use frontbridge::runtime::AppHandle;
use parking_lot::Mutex;
use pluginsystem::device_transfer::DeviceLink;
use std::collections::{HashMap, VecDeque};
use std::sync::{LazyLock, OnceLock};
use std::time::{Duration, Instant};
use tauri::Emitter;
use tauri::Manager;
use tokio::sync::{oneshot, watch};

pub(crate) use pluginsystem::device_transfer::{device_transfer_lock, normalize_device_addr};

static LINK_CHANGES: OnceLock<watch::Sender<u64>> = OnceLock::new();
pub(crate) const UNSUPPORTED_VENDOR: &str = "插件写入仅支持小米设备";

pub(super) fn wake_queue() {
    LINK_CHANGES
        .get_or_init(|| watch::channel(0).0)
        .send_modify(|id| *id += 1);
}

pub(super) fn subscribe() -> watch::Receiver<u64> {
    LINK_CHANGES.get_or_init(|| watch::channel(0).0).subscribe()
}

pub(crate) fn link_changed(app: &AppHandle, addr: &str, generation: u64, connected: bool) {
    wake_queue();
    let _ = app.emit(
        "astrobox://pluginsystem/device-link",
        serde_json::json!({
            "addr": normalize_device_addr(addr),
            "connectionGeneration": generation,
            "connected": connected,
        }),
    );
    pluginsystem::interconnect_link::notify_device_action_with_generation(
        connected,
        addr.to_owned(),
        None,
        Some(generation),
    );
}

pub(super) fn xiaomi_link(addr: &str) -> Result<DeviceLink, String> {
    crate::conn::get().ok_or("设备未连接")?.plugin_link(addr)
}

pub(super) async fn firmware(addr: &str) -> Result<serde_json::Value, String> {
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        crate::bridge::device_get_data(addr.to_owned(), "info".into()),
    )
    .await
    .map_err(|_| "读取设备固件版本超时")?
}

pub(super) fn exact_firmware(
    current: &str,
    expected: &str,
    allowed: &[String],
) -> Result<(), String> {
    if current.is_empty() || expected != current || !allowed.iter().any(|v| v == current) {
        return Err("当前固件与资源要求的精确版本不匹配".into());
    }
    Ok(())
}

const APPROVAL_TTL: Duration = Duration::from_secs(90);
const MAX_APPROVALS: usize = 32;

struct Approval {
    token: String,
    kind: String,
    link: DeviceLink,
    firmware: String,
    resource_name: String,
    resource_sha256: Option<String>,
    issued_at: Instant,
}

static APPROVALS: Mutex<VecDeque<Approval>> = Mutex::new(VecDeque::new());
static PENDING: LazyLock<Mutex<HashMap<String, oneshot::Sender<bool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn remember(approvals: &mut VecDeque<Approval>, approval: Approval) {
    approvals.retain(|item| item.issued_at.elapsed() < APPROVAL_TTL);
    if approvals.len() >= MAX_APPROVALS {
        approvals.pop_front();
    }
    approvals.push_back(approval);
}

#[tauri::command]
pub async fn issue_high_risk_write_approval(
    window: super::MainWindow,
    kind: String,
    addr: String,
    firmware: String,
    resource_name: String,
    resource_sha256: Option<String>,
) -> Result<serde_json::Value, String> {
    use rand::RngCore;
    super::require_main(&window)?;
    if !requires_high_risk_write_confirmation(&kind)
        || addr.trim().is_empty()
        || firmware.trim().is_empty()
        || resource_name.trim().is_empty()
        || resource_sha256
            .as_ref()
            .is_some_and(|hash| hash.len() != 64 || !hash.bytes().all(|c| c.is_ascii_hexdigit()))
    {
        return Err("请重新核对设备、固件和资源信息".into());
    }
    let link = xiaomi_link(&addr)?;
    let info = self::firmware(&link.addr).await?;
    if info["firmwareVersion"].as_str() != Some(firmware.as_str()) {
        return Err("设备固件版本已变化，请重新确认".into());
    }
    pluginsystem::device_transfer::verify_link(&link.addr, Some(&link))?;
    let mut random = [0u8; 32];
    rand::rngs::OsRng
        .try_fill_bytes(&mut random)
        .map_err(|_| "无法生成安装确认凭证")?;
    let token = hex::encode(random);
    remember(
        &mut APPROVALS.lock(),
        Approval {
            token: token.clone(),
            kind,
            link,
            firmware,
            resource_name,
            resource_sha256,
            issued_at: Instant::now(),
        },
    );
    Ok(serde_json::json!({ "approvalToken": token }))
}

// 一次性取出后再核对，失败后不能换包重用。计算摘要时不持锁。
fn take_approval(approvals: &mut VecDeque<Approval>, token: &str) -> Option<Approval> {
    approvals.retain(|item| item.issued_at.elapsed() < APPROVAL_TTL);
    let index = approvals.iter().position(|item| item.token == token)?;
    approvals.remove(index)
}

impl Approval {
    fn matches(
        &self,
        kind: &str,
        link: &DeviceLink,
        firmware: &str,
        name: &str,
        bytes: &[u8],
    ) -> bool {
        self.kind == kind
            && self.link == *link
            && self.firmware == firmware
            && self.resource_name == name
            && self
                .resource_sha256
                .as_ref()
                .is_none_or(|hash| hash.eq_ignore_ascii_case(&crate::paid::sha256_hex(bytes)))
            && self.issued_at.elapsed() < APPROVAL_TTL
    }
}

struct PendingRequest(String);

// 安卓插件是盖在主窗口上的独立 Dialog。只暂时隐藏，保留会话与正在等待的请求。
#[cfg(any(target_os = "android", test))]
struct HostConfirmation(Option<Box<dyn FnOnce() + Send>>);

#[cfg(any(target_os = "android", test))]
impl Drop for HostConfirmation {
    fn drop(&mut self) {
        if let Some(restore) = self.0.take() {
            tokio::task::spawn_blocking(restore);
        }
    }
}

// 只超时等待交接，不取消 Tauri 的原生回调。恢复责任随回执一起交接，
// 超时后才隐藏成功，或回执已发出但等待方退出时，也会恰好恢复一次。
#[cfg(any(target_os = "android", test))]
async fn hide_for_confirmation(
    limit: Duration,
    switch: impl Fn(bool) -> bool + Send + 'static,
) -> Option<HostConfirmation> {
    let (tx, rx) = oneshot::channel();
    tokio::task::spawn_blocking(move || {
        let hidden = switch(true);
        let guard = HostConfirmation(Some(Box::new(move || { switch(false); })));
        if hidden {
            let _ = tx.send(guard);
        }
    });
    tokio::time::timeout(limit, rx).await.ok()?.ok()
}

impl Drop for PendingRequest {
    fn drop(&mut self) {
        PENDING.lock().remove(&self.0);
    }
}

pub(crate) fn clear_high_risk_confirmations() {
    APPROVALS.lock().clear();
    PENDING.lock().clear();
}

#[tauri::command]
pub fn respond_high_risk_write_confirm(
    window: super::MainWindow,
    request_id: String,
    approved: bool,
) -> Result<(), String> {
    super::require_main(&window)?;
    PENDING
        .lock()
        .remove(&request_id)
        .ok_or("确认请求已失效")?
        .send(approved)
        .map_err(|_| "确认请求已失效".into())
}

pub(super) async fn confirm_high_risk_write(
    app: &AppHandle,
    plugin: &str,
    kind: &str,
    resource_name: &str,
    link: &DeviceLink,
    firmware: &str,
    main_approval: Option<(&str, &[u8])>,
) -> Result<(), String> {
    if let Some((token, bytes)) = main_approval.filter(|_| plugin.is_empty()) {
        let approval = take_approval(&mut APPROVALS.lock(), token);
        if approval.is_some_and(|a| a.matches(kind, link, firmware, resource_name, bytes)) {
            return Ok(());
        }
    }
    let Some(main) = app.get_webview_window("main") else {
        return require_high_risk_write_confirmation(kind, false);
    };
    let addr = &link.addr;
    let device = crate::conn::get()
        .map(|sup| sup.state())
        .filter(|state| {
            state
                .addr
                .as_deref()
                .is_some_and(|a| a.eq_ignore_ascii_case(addr))
        })
        .and_then(|state| state.name)
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "当前设备".to_owned());
    let request = PendingRequest(uuid::Uuid::new_v4().to_string());
    let (reply, answer) = oneshot::channel();
    PENDING.lock().insert(request.0.clone(), reply);
    #[cfg(target_os = "android")]
    let _host_confirmation = {
        use pluginwebview::PluginWebViewExt;
        let (app, id) = (app.clone(), request.0.clone());
        let Some(guard) = hide_for_confirmation(Duration::from_secs(5), move |active| {
            app.plugin_webview().show_host_confirmation(&id, active).is_ok()
        }).await else {
            return require_high_risk_write_confirmation(kind, false);
        };
        guard
    };
    let resource_name = match (kind, resource_name.trim()) {
        ("firmware", "") => "设备固件",
        (_, "") => "设备模块",
        _ => resource_name,
    };
    let payload = serde_json::json!({
        "requestId": request.0, "kind": kind,
        "sourceName": super::lifecycle::confirmation_source(plugin),
        "isPlugin": !plugin.is_empty(), "resourceName": resource_name,
        "deviceName": device, "addr": addr, "firmware": firmware,
    });
    let approved = main
        .emit_to("main", "panfang://high-risk-confirm-request", payload)
        .is_ok()
        && matches!(
            tokio::time::timeout(Duration::from_secs(120), answer).await,
            Ok(Ok(true))
        );
    require_high_risk_write_confirmation(kind, approved)
}

pub(super) fn requires_high_risk_write_confirmation(kind: &str) -> bool {
    matches!(kind, "firmware" | "canopus")
}

const CANCELED_MODULE: &str = "已取消安装设备模块";
const CANCELED_FIRMWARE: &str = "已取消写入固件";

pub(super) fn confirmation_canceled(reason: &str) -> bool {
    matches!(reason, CANCELED_MODULE | CANCELED_FIRMWARE)
}

fn require_high_risk_write_confirmation(kind: &str, approved: bool) -> Result<(), String> {
    if approved {
        Ok(())
    } else if kind == "canopus" {
        Err(CANCELED_MODULE.into())
    } else {
        Err(CANCELED_FIRMWARE.into())
    }
}

#[cfg(test)]
fn require_firmware_confirmation(approved: bool) -> Result<(), String> {
    require_high_risk_write_confirmation("firmware", approved)
}

pub(crate) fn ensure_xiaomi(brand: crate::conn::DevBrand) -> Result<(), String> {
    (brand == crate::conn::DevBrand::Xiaomi)
        .then_some(())
        .ok_or_else(|| UNSUPPORTED_VENDOR.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approval() -> Approval {
        Approval {
            token: uuid::Uuid::new_v4().to_string(),
            kind: "canopus".into(),
            link: DeviceLink {
                addr: "device".into(),
                connection_generation: 7,
            },
            firmware: "3.0".into(),
            resource_name: "模块".into(),
            resource_sha256: Some(crate::paid::sha256_hex(b"pkg")),
            issued_at: Instant::now(),
        }
    }

    #[test]
    fn high_risk_approval_binds_content_device_and_exact_version() {
        let a = approval();
        let link = &a.link;
        assert!(a.matches("canopus", link, "3.0", "模块", b"pkg"));
        assert!(!a.matches("firmware", link, "3.0", "模块", b"pkg"));
        assert!(!a.matches("canopus", link, "3.00", "模块", b"pkg"));
        assert!(!a.matches("canopus", link, "3.0", "其他", b"pkg"));
        assert!(!a.matches("canopus", link, "3.0", "模块", b"diff"));
        let mut other = link.clone();
        other.connection_generation += 1;
        assert!(!a.matches("canopus", &other, "3.0", "模块", b"pkg"));
        other = link.clone();
        other.addr = "other".into();
        assert!(!a.matches("canopus", &other, "3.0", "模块", b"pkg"));
    }

    #[test]
    fn high_risk_approvals_expire_are_bounded_and_single_use() {
        let mut items = VecDeque::new();
        let mut old = approval();
        old.issued_at -= APPROVAL_TTL;
        let old_token = old.token.clone();
        remember(&mut items, old);
        assert!(take_approval(&mut items, &old_token).is_none());
        for _ in 0..=MAX_APPROVALS {
            remember(&mut items, approval());
        }
        assert_eq!(items.len(), MAX_APPROVALS);
        let token = items.back().unwrap().token.clone();
        assert!(take_approval(&mut items, &token).is_some());
        assert!(take_approval(&mut items, &token).is_none());
    }

    #[tokio::test]
    async fn high_risk_cancel_drops_pending_reply() {
        let request = PendingRequest(uuid::Uuid::new_v4().to_string());
        let id = request.0.clone();
        let (sender, receiver) = oneshot::channel();
        PENDING.lock().insert(id.clone(), sender);
        drop(request);
        assert!(!PENDING.lock().contains_key(&id));
        assert!(receiver.await.is_err());
    }

    #[tokio::test]
    async fn mass_and_queue_share_the_lock_across_address_formats() {
        let mass = device_transfer_lock("ab-cd-01-23-45-67").lock_owned().await;
        let queue = device_transfer_lock("AB:CD:01:23:45:67");
        assert!(queue.try_lock().is_err());
        assert!(device_transfer_lock("00:11:22:33:44:55").try_lock().is_ok());
        let waiter = tokio::spawn(async move { queue.lock_owned().await });
        tokio::task::yield_now().await;
        assert!(!waiter.is_finished());
        drop(mass);
        let _queue_lock = waiter.await.unwrap();
        assert!(device_transfer_lock("abcd01234567").try_lock().is_err());
    }

    #[tokio::test]
    async fn timed_out_hide_rejects_and_restores_only_after_late_reply() {
        let (release, hidden) = std::sync::mpsc::channel();
        let (events, mut restored) = tokio::sync::mpsc::unbounded_channel();
        let guard = hide_for_confirmation(Duration::from_millis(10), move |active| {
            if active {
                hidden.recv_timeout(Duration::from_secs(5)).is_ok()
            } else {
                events.send(()).is_ok()
            }
        }).await;
        assert!(guard.is_none());
        assert!(restored.try_recv().is_err());
        release.send(()).unwrap();
        assert_eq!(tokio::time::timeout(Duration::from_secs(2), restored.recv()).await.unwrap(), Some(()));
        assert_eq!(restored.recv().await, None);
    }

    #[tokio::test]
    async fn timely_hide_restores_when_confirmation_ends() {
        let (events, mut restored) = tokio::sync::mpsc::unbounded_channel();
        let guard = hide_for_confirmation(Duration::from_secs(2), move |active| {
            active || events.send(()).is_ok()
        }).await.unwrap();
        assert!(restored.try_recv().is_err());
        drop(guard);
        assert_eq!(tokio::time::timeout(Duration::from_secs(2), restored.recv()).await.unwrap(), Some(()));
        assert_eq!(restored.recv().await, None);
    }

    #[test]
    fn vendor_and_firmware_checks_fail_closed() {
        assert!(ensure_xiaomi(crate::conn::DevBrand::Vivo).is_err());
        assert!(ensure_xiaomi(crate::conn::DevBrand::Xiaomi).is_ok());
        assert!(requires_high_risk_write_confirmation("firmware"));
        assert!(requires_high_risk_write_confirmation("canopus"));
        assert!(!requires_high_risk_write_confirmation("watchface"));
        assert!(require_firmware_confirmation(false).is_err());
        assert!(require_firmware_confirmation(true).is_ok());
        assert!(require_high_risk_write_confirmation("canopus", false).is_err());
        assert!(require_high_risk_write_confirmation("canopus", true).is_ok());
        let allowed = vec!["2.3.4".into(), "3.0.0".into()];
        assert!(exact_firmware("2.3.4", "2.3.4", &allowed).is_ok());
        assert!(exact_firmware("3.0.0", "2.3.4", &allowed).is_err());
        assert!(exact_firmware("2.3.40", "2.3.40", &allowed).is_err());
        assert!(exact_firmware("2.3.4", "2.3.4", &[]).is_err());
    }
}
