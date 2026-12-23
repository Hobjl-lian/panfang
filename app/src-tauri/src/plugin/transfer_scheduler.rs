use frontbridge::runtime::AppHandle;
use pluginsystem::device_transfer::DeviceLink;
use std::sync::OnceLock;
use tauri::Emitter;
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

pub(super) async fn confirm_firmware(
    app: &AppHandle,
    plugin: &str,
    addr: &str,
    firmware: &str,
) -> Result<(), String> {
    confirm_high_risk_write(app, plugin, "firmware", "", addr, firmware).await
}

pub(super) async fn confirm_high_risk_write(
    app: &AppHandle,
    plugin: &str,
    kind: &str,
    resource_name: &str,
    addr: &str,
    firmware: &str,
) -> Result<(), String> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    let device = crate::conn::get()
        .map(|sup| sup.state())
        .filter(|state| state.addr.as_deref().is_some_and(|a| a.eq_ignore_ascii_case(addr)))
        .and_then(|state| state.name)
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "当前设备".to_owned());
    let source = if plugin.trim().is_empty() {
        "盘坊集市".to_owned()
    } else {
        format!("「{plugin}」")
    };
    let (title, message) = if kind == "canopus" {
        let label = if resource_name.trim().is_empty() {
            "设备模块".to_owned()
        } else {
            format!("「{resource_name}」")
        };
        ("安装设备模块？", format!("{source}将把{label}安装到{device}。安装时请保持连接。"))
    } else {
        ("写入固件？", format!("{source}将更新{device}的固件（当前版本 {firmware}）。请保持连接，以免设备无法正常使用。"))
    };
    let (reply, answer) = oneshot::channel();
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |approved| {
            let _ = reply.send(approved);
        });
    require_high_risk_write_confirmation(
        kind,
        matches!(
            tokio::time::timeout(std::time::Duration::from_secs(120), answer).await,
            Ok(Ok(true))
        ),
    )
}

pub(super) fn requires_high_risk_write_confirmation(kind: &str) -> bool {
    matches!(kind, "firmware" | "canopus")
}

fn require_high_risk_write_confirmation(kind: &str, approved: bool) -> Result<(), String> {
    if approved {
        Ok(())
    } else if kind == "canopus" {
        Err("已取消安装设备模块".into())
    } else {
        Err("已取消写入固件".into())
    }
}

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
