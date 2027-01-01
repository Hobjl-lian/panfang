//! 在 `lib.rs` 加入 `mod plugin;`，并在 Tauri setup 中调用
//! `plugin::setup_plugin_subsystem(app.handle())`。损坏的存储会保留锁定状态供前端查询。
//!
//! 将以下命令以 `plugin::命令名` 加进 `tauri::generate_handler!`：
//! `plugin_frontend_ready`、`plugin_cancel_all_pending`、`plugin_list_installed`、
//! `plugin_install_from_file`、`plugin_set_enabled`、`plugin_uninstall`、
//! `plugin_get_permissions`、`plugin_set_permission`、`plugin_revoke_all_permissions`、
//! `plugin_open_web_entry`、`plugin_web_request`。
//!
//! Web 入口返回的 HTML 只交给隔离容器。容器必须传回相同的 pluginId、generation 和 sessionId，
//! 销毁时调用 Rust 的 `close_plugin_web_entry`。

mod download;
mod external_files;
mod lifecycle;
mod permissions;
mod queue_registry;
mod resources;
mod runtime_assets;
mod store;
pub(crate) mod transfer_scheduler;

pub use download::*;
pub use external_files::*;
pub use lifecycle::*;
pub use queue_registry::*;
pub use resources::*;
pub(crate) use transfer_scheduler::clear_high_risk_confirmations;
pub use runtime_assets::*;
#[cfg(target_os = "android")]
pub(crate) use external_files::init as init_external_file_intents;
pub(crate) use transfer_scheduler::ensure_xiaomi;
pub(crate) use transfer_scheduler::link_changed;
pub(crate) use transfer_scheduler::{device_transfer_lock, normalize_device_addr};

type MainWindow = tauri::WebviewWindow;

pub(crate) fn require_main(window: &MainWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("该命令仅供主窗口调用".into())
    }
}
