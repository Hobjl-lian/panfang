use super::permissions::{self, PermissionDefinition};
use super::store::{KillSwitchRule, KillSwitchSnapshot};
use super::store::{PermissionGrant, PermissionScope, PluginStore};
use frontbridge::runtime::AppHandle;
use parking_lot::Mutex;
use pluginsystem::PermissionDecision;
use pluginsystem::manifest::PluginManifest;
use pluginsystem::plugin::PluginRuntime;
#[cfg(target_os = "android")]
use pluginwebview::PluginWebViewExt;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::{Emitter, Manager};
use tokio::sync::{Semaphore, watch};

const MAX_WEB_PAYLOAD: usize = 256 * 1024;
const MAX_WEB_CONCURRENT: usize = 8;
const WEB_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_PACKAGE_BYTES: u64 = super::download::LIMIT;
const FRONTEND_GENERATION_EVENT: &str = "astrobox://frontend/ready-generation";

static SUBSYSTEM: OnceLock<PluginSubsystem> = OnceLock::new();

type CloseNativeWebView = Box<dyn Fn(String) + Send + Sync>;

struct PluginSubsystem<R = PluginRuntime> {
    directory: PathBuf,
    store: Arc<Mutex<PluginStore>>,
    frontend: Mutex<FrontendState<R>>,
    mutations: tokio::sync::Mutex<()>,
    state_changes: tokio::sync::Mutex<()>,
    web_slots: Semaphore,
    close_native_webview: CloseNativeWebView,
}

struct FrontendState<R = PluginRuntime> {
    generation: Option<u64>,
    handshake_epoch: u64,
    initialized: bool,
    next_web_session: u64,
    web_sessions: HashMap<String, WebSession<R>>,
}

impl<R> Default for FrontendState<R> {
    fn default() -> Self {
        Self {
            generation: None,
            handshake_epoch: 0,
            initialized: false,
            next_web_session: 0,
            web_sessions: HashMap::new(),
        }
    }
}

impl<R> FrontendState<R> {
    fn start_after_handshake(
        &mut self,
        generation: u64,
        blocked: bool,
        start: impl FnOnce() -> Result<(), String>,
    ) -> Result<bool, String> {
        if self.generation.is_some_and(|current| generation < current) {
            return Ok(false);
        }
        if !blocked && !self.initialized {
            start()?;
            self.initialized = true;
        }
        let changed = self.generation != Some(generation);
        if changed {
            self.handshake_epoch += 1;
            self.generation = Some(generation);
        }
        Ok(changed)
    }
}

struct WebSession<R> {
    session_id: String,
    generation: u64,
    runtime_generation: u64,
    runtime: R,
    lifetime: watch::Sender<()>,
}

impl<R> PluginSubsystem<R> {
    fn close_web_sessions(&self, sessions: impl IntoIterator<Item = WebSession<R>>) {
        for WebSession {
            session_id,
            lifetime,
            ..
        } in sessions
        {
            drop(lifetime);
            (self.close_native_webview)(session_id);
        }
    }

    fn close_web_session(&self, plugin_id: &str) {
        let session = self.frontend.lock().web_sessions.remove(plugin_id);
        self.close_web_sessions(session);
    }

    fn acknowledge_web_close(&self, plugin_id: &str, generation: u64, session_id: &str) -> bool {
        let mut frontend = self.frontend.lock();
        let matches = frontend.web_sessions.get(plugin_id).is_some_and(|session| {
            session.generation == generation && session.session_id == session_id
        });
        matches && frontend.web_sessions.remove(plugin_id).is_some()
    }

    fn start_frontend(
        &self,
        generation: u64,
        blocked: bool,
        start: impl FnOnce() -> Result<(), String>,
    ) -> Result<(u64, bool, bool, bool), String> {
        let (generation, initialized, changed, had_generation, sessions) = {
            let mut frontend = self.frontend.lock();
            let had_generation = frontend.generation.is_some();
            let changed = frontend.start_after_handshake(generation, blocked, start)?;
            let sessions = if changed {
                std::mem::take(&mut frontend.web_sessions)
            } else {
                HashMap::new()
            };
            (
                frontend.generation.unwrap_or(generation),
                frontend.initialized,
                changed,
                had_generation,
                sessions,
            )
        };
        self.close_web_sessions(sessions.into_values());
        Ok((generation, initialized, changed, had_generation))
    }

    fn reset_frontend(&self) {
        let sessions = {
            let mut frontend = self.frontend.lock();
            frontend.generation = None;
            frontend.handshake_epoch += 1;
            std::mem::take(&mut frontend.web_sessions)
        };
        self.close_web_sessions(sessions.into_values());
    }

    async fn update_store<T>(
        &self,
        change: impl FnOnce(&mut PluginStore) -> Result<T, String>,
        revoke_all: impl Future<Output = ()>,
    ) -> Result<T, String> {
        let _state_change = self.state_changes.lock().await;
        let (result, entered_fail_closed) = {
            let mut store = self.store.lock();
            let was_writable = !store.fail_closed();
            let result = change(&mut store);
            (result, was_writable && store.fail_closed())
        };
        if entered_fail_closed {
            let sessions = std::mem::take(&mut self.frontend.lock().web_sessions);
            self.close_web_sessions(sessions.into_values());
            frontbridge::cancel_all_pending("plugin_state_write_failed");
            revoke_all.await;
        }
        result
    }

    async fn write_store<T>(
        &self,
        change: impl FnOnce(&mut PluginStore) -> Result<T, String>,
    ) -> Result<T, String> {
        self.update_store(change, pluginsystem::revoke_all_plugin_runtime_grants())
            .await
    }

    async fn disable_plugin(&self, plugin_id: &str) -> Result<(), String> {
        self.write_store(|store| store.set_enabled(plugin_id, false))
            .await?;
        self.close_web_session(plugin_id);
        Ok(())
    }

    async fn prepare_plugin_uninstall(&self, plugin_id: &str) -> Result<(), String> {
        self.write_store(|store| {
            store.set_enabled(plugin_id, false)?;
            store.revoke_all_permissions(plugin_id)
        })
        .await?;
        self.close_web_session(plugin_id);
        Ok(())
    }

    async fn set_kill_switch(&self, plugin_id: &str, blocked: bool) -> Result<(), String> {
        self.write_store(|store| store.set_kill_switch(plugin_id, blocked))
            .await?;
        if blocked {
            self.close_web_session(plugin_id);
        }
        Ok(())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginReadyResult {
    pub ready: bool,
    pub generation: u64,
    pub initializing: bool,
    pub fail_closed: bool,
    pub fail_closed_reason: Option<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPluginInfo {
    pub plugin_id: String,
    pub name: String,
    pub version: String,
    pub api_level: u32,
    pub enabled: bool,
    pub loaded: bool,
    pub blocked: bool,
    pub status: &'static str,
    pub runtime_generation: Option<u64>,
    pub package_sha256: Option<String>,
    pub icon_url: Option<String>,
    pub manifest: PluginManifest,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginPermissionSnapshot {
    pub plugin_id: String,
    pub fail_closed: bool,
    pub definitions: Vec<&'static PermissionDefinition>,
    pub unknown_permissions: Vec<String>,
    pub unknown_permission_classification: &'static str,
    pub grants: Vec<PermissionGrant>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWebEntryPayload {
    pub plugin_id: String,
    pub plugin_name: String,
    pub session_id: String,
    pub generation: u64,
    pub runtime_generation: u64,
    pub html: String,
    pub title: String,
    pub entry_path: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PluginWebResponse {
    pub payload: String,
}

fn subsystem() -> Result<&'static PluginSubsystem, String> {
    SUBSYSTEM.get().ok_or_else(|| "插件状态尚未初始化".into())
}

fn key(manifest: &PluginManifest) -> &str {
    manifest.id.as_deref().unwrap_or(&manifest.name)
}

pub fn setup_plugin_subsystem(app_handle: &AppHandle) -> Result<(), String> {
    let data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    let directory = data_dir.join("plugins");
    fs::create_dir_all(&directory).map_err(|error| format!("无法初始化插件目录：{error}"))?;
    let store = Arc::new(Mutex::new(PluginStore::load(
        data_dir.join("plugin-state.json"),
    )));
    if let Some(error) = store.lock().error() {
        log::error!("[plugin] 插件状态已安全锁定：{error}");
    }

    let checked_store = Arc::clone(&store);
    pluginsystem::set_disabled_plugin_checker(Arc::new(move |plugin_id| {
        checked_store
            .lock()
            .is_plugin_blocked_or_disabled(plugin_id)
    }))
    .map_err(|error| error.to_string())?;
    pluginsystem::set_permission_policy(
        Arc::new(permissions::declared),
        Arc::new(permission_decision),
    )
    .map_err(|error| error.to_string())?;
    // Phase 0B 尚未接入 Phase 1 可信安装队列：在 Rust 侧直接关闭队列入口，
    // 防止上游在移动插件原文件进入暂存目录后再被前端拒绝，从根源上消除源文件丢失风险。
    pluginsystem::set_queue_host_ready(false);
    pluginsystem::set_unverified_update_grant_hooks(
        |identities| {
            if let Ok(subsystem) = subsystem() {
                subsystem.store.lock().suspend_grants(identities);
            }
        },
        |identities| {
            if let Ok(subsystem) = subsystem() {
                subsystem.store.lock().resume_grants(identities);
            }
        },
        |identities| {
            Box::pin(async move {
                subsystem()
                    .map_err(anyhow::Error::msg)?
                    .write_store(|store| store.revoke_grants_for_identities(&identities))
                    .await
                    .map_err(anyhow::Error::msg)
            })
        },
    )
    .map_err(|error| error.to_string())?;

    pluginsystem::set_plugin_update_hooks(
        |plugin_id| {
            if let Ok(subsystem) = subsystem() {
                subsystem.close_web_session(plugin_id);
            }
        },
        |previous, stable_id| {
            let (previous, stable_id) = (previous.to_owned(), stable_id.to_owned());
            Box::pin(async move {
                subsystem()
                    .map_err(anyhow::Error::msg)?
                    .write_store(|store| store.migrate_identity(&previous, &stable_id))
                    .await
                    .map_err(anyhow::Error::msg)
            })
        },
    )
    .map_err(|error| error.to_string())?;

    #[cfg(target_os = "android")]
    let close_native_webview: CloseNativeWebView = {
        let app = app_handle.clone();
        Box::new(move |session_id| {
            if let Err(error) = app
                .plugin_webview()
                .close(pluginwebview::ClosePluginWebViewRequest { session_id })
            {
                log::warn!("[plugin] 关闭原生插件网页失败：{error}");
            }
        })
    };
    #[cfg(not(target_os = "android"))]
    let close_native_webview: CloseNativeWebView = Box::new(drop);

    SUBSYSTEM
        .set(PluginSubsystem {
            directory,
            store,
            frontend: Mutex::new(FrontendState::default()),
            mutations: tokio::sync::Mutex::new(()),
            state_changes: tokio::sync::Mutex::new(()),
            web_slots: Semaphore::new(MAX_WEB_CONCURRENT),
            close_native_webview,
        })
        .map_err(|_| "插件状态已初始化".to_owned())?;
    pluginsystem::device_transfer::set_link_lookup(super::transfer_scheduler::xiaomi_link)
        .map_err(|e| e.to_string())?;
    let app = app_handle.clone();
    // The hook itself is a function pointer. The app handle is owned by the subsystem.
    FIRMWARE_APP.set(app).map_err(|_| "固件确认已初始化")?;
    pluginsystem::device_transfer::set_firmware_check(firmware_check).map_err(|e| e.to_string())?;
    pluginsystem::device_events::start();
    super::queue_registry::setup(app_handle)
}

static FIRMWARE_APP: OnceLock<AppHandle> = OnceLock::new();

fn firmware_check(
    plugin: String,
    link: pluginsystem::device_transfer::DeviceLink,
) -> pluginsystem::device_transfer::HostFuture<()> {
    Box::pin(async move {
        let app = FIRMWARE_APP.get().ok_or("固件确认尚未初始化")?;
        let addr = &link.addr;
        let info = super::transfer_scheduler::firmware(addr).await?;
        let version = info["firmwareVersion"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or("设备未返回固件版本")?
            .to_owned();
        super::transfer_scheduler::confirm_high_risk_write(
            app, &plugin, "firmware", "设备固件", &link, &version, None,
        ).await?;
        let after = super::transfer_scheduler::firmware(addr).await?;
        super::transfer_scheduler::exact_firmware(
            after["firmwareVersion"].as_str().unwrap_or_default(),
            &version,
            std::slice::from_ref(&version),
        )?;
        pluginsystem::device_transfer::verify_link(addr, Some(&link))
    })
}

fn permission_decision(name: &str, operation: &str, params: &Value) -> PermissionDecision {
    let Ok(subsystem) = subsystem() else {
        return PermissionDecision::Deny;
    };
    let Some(definition) = permissions::operation(operation, params) else {
        return PermissionDecision::Deny;
    };
    let Some(generation) = subsystem.frontend.lock().generation else {
        return PermissionDecision::Deny;
    };
    let stable_id = pluginsystem::running_plugin_stable_id(name);
    let plugin_id = stable_id.as_deref().unwrap_or(name);
    let store = subsystem.store.lock();
    if name.is_empty()
        || store.is_plugin_blocked_or_disabled(name)
        || store.is_plugin_blocked_or_disabled(plugin_id)
    {
        return PermissionDecision::Deny;
    }
    let device = params
        .get("addr")
        .or_else(|| params.get("deviceAddr"))
        .and_then(Value::as_str);
    if store.check_permission(plugin_id, &definition.raw_name, device) {
        return PermissionDecision::Grant;
    }
    PermissionDecision::Prompt {
        operation: definition.operation.clone(),
        revision: store.revision(plugin_id),
        frontend_generation: generation,
    }
}

fn ensure_ready(subsystem: &PluginSubsystem) -> Result<(), String> {
    subsystem.store.lock().ensure_writable()?;
    if subsystem.frontend.lock().generation.is_none() {
        return Err("插件前端尚未就绪".into());
    }
    Ok(())
}

fn read_installed(directory: &Path) -> Result<Vec<(PathBuf, PluginManifest)>, String> {
    let entries =
        fs::read_dir(directory).map_err(|error| format!("无法读取已安装插件：{error}"))?;
    let mut installed = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_dir()
        {
            continue;
        }
        let path = entry.path();
        match PluginManifest::load_from_dir(&path) {
            Ok(manifest) => installed.push((path, manifest)),
            Err(error) => log::warn!("[plugin] 无法读取已安装插件 {}：{error}", path.display()),
        }
    }
    installed.sort_by(|(_, left), (_, right)| left.name.cmp(&right.name));
    Ok(installed)
}

fn find_installed(
    subsystem: &PluginSubsystem,
    plugin_id: &str,
) -> Result<(PathBuf, PluginManifest), String> {
    let mut matches = read_installed(&subsystem.directory)?
        .into_iter()
        .filter(|(_, manifest)| key(manifest) == plugin_id || manifest.name == plugin_id);
    let found = matches
        .next()
        .ok_or_else(|| "未找到已安装插件".to_string())?;
    if matches.next().is_some() {
        return Err("插件标识重复".into());
    }
    Ok(found)
}

fn installed_info(
    store: &PluginStore,
    manifest: PluginManifest,
    package_sha256: Option<String>,
    running: Option<(bool, bool, u64)>,
) -> InstalledPluginInfo {
    let blocked = store.is_blocked(key(&manifest)) || store.is_blocked(&manifest.name);
    let enabled =
        !blocked && !store.is_disabled(key(&manifest)) && !store.is_disabled(&manifest.name);
    let (loaded, waiting_runtime, runtime_generation) = running.unwrap_or_default();
    let status = match (blocked, enabled, loaded, waiting_runtime) {
        (true, _, _, _) => "blocked",
        (_, false, _, _) => "disabled",
        (_, _, true, _) => "running",
        (_, _, _, true) => "waiting_runtime",
        _ => "installed",
    };
    InstalledPluginInfo {
        icon_url: None,
        plugin_id: key(&manifest).to_owned(),
        name: manifest.name.clone(),
        version: manifest.version.clone(),
        api_level: manifest.api_level,
        enabled,
        loaded: enabled && loaded,
        blocked,
        status,
        runtime_generation: (enabled && runtime_generation != 0).then_some(runtime_generation),
        package_sha256: package_sha256
            .or_else(|| store.legacy_package_sha256(key(&manifest)).map(str::to_owned)),
        manifest,
    }
}

#[tauri::command]
pub async fn plugin_frontend_ready(
    window: super::MainWindow,
    app: AppHandle,
    generation: u64,
) -> Result<PluginReadyResult, String> {
    super::require_main(&window)?;
    if generation == 0 {
        return Err("插件前端代次必须大于零".into());
    }
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    let store_error = subsystem.store.lock().error().map(str::to_owned);
    let (generation, initialized, changed, had_generation) =
        subsystem.start_frontend(generation, store_error.is_some(), || {
            pluginsystem::init_with_preload(subsystem.directory.clone(), app.clone(), move || {
                let installed = read_installed(&subsystem.directory).map_err(anyhow::Error::msg)?;
                let digests = installed_digests(&subsystem.directory, &installed)
                    .map_err(anyhow::Error::msg)?;
                refresh_kill_switch(&mut subsystem.store.lock(), None, &installed, &digests)
                    .map_err(anyhow::Error::msg)?;
                Ok(())
            })
            .map_err(|error| format!("无法启动插件系统：{error}"))
        })?;
    if changed {
        if had_generation {
            super::clear_high_risk_confirmations();
            frontbridge::cancel_all_pending("frontend_generation_changed");
        }
        app.emit(
            FRONTEND_GENERATION_EVENT,
            json!({ "generation": generation }),
        )
        .map_err(|error| error.to_string())?;
    }
    let init_status = pluginsystem::initialization_status();
    let initializing = initialized && init_status.is_none();
    let errors = store_error
        .clone()
        .map(|error| vec![error])
        .or_else(|| init_status.and_then(Result::err))
        .unwrap_or_default();
    let fail_closed = store_error.is_some();
    #[cfg(target_os = "android")]
    super::external_files::frontend_ready(true);
    super::external_files::deeplink::trigger_flush();
    Ok(PluginReadyResult {
        ready: initialized && !initializing && !fail_closed,
        generation,
        initializing,
        fail_closed,
        fail_closed_reason: store_error,
        errors,
    })
}

#[tauri::command]
pub async fn plugin_cancel_all_pending(window: super::MainWindow, reason: String) -> Result<usize, String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    // 仅在主 WebView 真正重载或应用退出时重置全局前端就绪代次；
    // 单会话取消（如关闭独立 WebView 或安全探针）只取消挂起请求，不令主窗口退回「插件前端尚未就绪」。
    if matches!(
        reason.as_str(),
        "webview_reloaded" | "page_unloaded" | "app_shutdown"
    ) {
        super::clear_high_risk_confirmations();
        subsystem.reset_frontend();
        #[cfg(target_os = "android")]
        super::external_files::frontend_ready(false);
    }
    Ok(frontbridge::cancel_all_pending(&reason))
}

// 仅返回插件目录内的小型静态图片，不把文件路径交给 WebView。
fn installed_icon(directory: &Path, name: &str) -> Option<String> {
    use base64::Engine;
    use std::io::{Cursor, Read};
    use std::path::Component;
    const LIMIT: u64 = 512 * 1024;
    let mut path = directory.to_owned();
    for part in Path::new(name).components() {
        match part {
            Component::Normal(segment) => path.push(segment),
            Component::CurDir => continue,
            _ => return None,
        }
        if path.symlink_metadata().ok()?.is_symlink() {
            return None;
        }
    }
    if !path.is_file() || !path.canonicalize().ok()?.starts_with(directory.canonicalize().ok()?) {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path).ok()?.take(LIMIT + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() > LIMIT as usize {
        return None;
    }
    let reader = image::ImageReader::new(Cursor::new(&bytes)).with_guessed_format().ok()?;
    let mime = match reader.format()? {
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::Jpeg => "image/jpeg",
        image::ImageFormat::WebP => "image/webp",
        _ => return None,
    };
    let (width, height) = reader.into_dimensions().ok()?;
    if !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{encoded}"))
}

#[tauri::command]
pub async fn plugin_list_installed(window: super::MainWindow) -> Result<Vec<InstalledPluginInfo>, String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    let running = if subsystem.frontend.lock().initialized
        && !subsystem.store.lock().fail_closed()
    {
        pluginsystem::with_plugin_manager_async(|manager| {
            Box::pin(async {
                manager
                    .plugins
                    .iter()
                    .map(|(name, plugin)| {
                        (
                            name.clone(),
                            (
                                plugin.state.loaded,
                                plugin.state.waiting_runtime,
                                plugin.runtime.generation(),
                            ),
                        )
                    })
                    .collect::<HashMap<_, _>>()
            })
        })
        .await
        .map_err(|error| error.to_string())?
    } else {
        HashMap::new()
    };
    let installed = read_installed(&subsystem.directory)?;
    let mut digests = installed_digests(&subsystem.directory, &installed)?;
    Ok(installed
        .into_iter()
        .map(|(directory, manifest)| {
            let status = running.get(&manifest.name).copied();
            let digest = digests.remove(key(&manifest));
            let icon_url = installed_icon(&directory, &manifest.icon);
            let mut info = installed_info(&subsystem.store.lock(), manifest, digest, status);
            info.icon_url = icon_url;
            info
        })
        .collect())
}

#[tauri::command]
pub async fn plugin_install_from_file(
    window: super::MainWindow,
    app: AppHandle,
    path: String,
) -> Result<InstalledPluginInfo, String> {
    super::require_main(&window)?;
    let _ = app;
    install_package(PathBuf::from(path), None).await
}

async fn install_package(
    path: PathBuf,
    market: Option<(String, [u8; 32])>,
) -> Result<InstalledPluginInfo, String> {
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if !metadata.is_file()
        || metadata.len() > MAX_PACKAGE_BYTES
        || !path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("abp"))
    {
        return Err("请选择不超过 128 MiB 的 .abp 插件文件".into());
    }
    let (package, digest) = super::download::read_abp(&path).await?;
    install_package_bytes(package, digest, market).await
}

async fn install_package_bytes(
    package: Vec<u8>,
    digest: [u8; 32],
    market: Option<(String, [u8; 32])>,
) -> Result<InstalledPluginInfo, String> {
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    ensure_ready(subsystem)?;
    if package.is_empty() || package.len() as u64 > MAX_PACKAGE_BYTES {
        return Err("插件安装包大小无效".into());
    }
    if market.as_ref().is_some_and(|(_, expected)| &digest != expected) {
        return Err("插件安装包 SHA-256 校验失败".into());
    }
    let install_sha = hex::encode(digest);
    let (manifest, digest, running) = pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            let name = manager
                .add_from_abp_bytes_checked(&package, |manifest| {
                    let store = subsystem.store.lock();
                    let advertised_id = market.as_ref().map(|(id, _)| id.as_str());
                    anyhow::ensure!(
                        !advertised_id.is_some_and(|id| store.is_locally_blocked(id))
                            && !store.is_locally_blocked(key(manifest))
                            && !store.is_locally_blocked(&manifest.name)
                            && !store.matches_remote_rule(
                                manifest.id.as_deref(),
                                Some(&manifest.name),
                                Some(&manifest.version),
                                Some(&install_sha)
                            ),
                        "插件已命中停用保护"
                    );
                    Ok(())
                })
                .await?;
            let manifest = manager
                .get(&name)
                .ok_or_else(|| anyhow::anyhow!("插件安装后未完成登记"))?
                .manifest.clone();
            let previously_blocked = {
                let store = subsystem.store.lock();
                store.is_blocked(key(&manifest)) || store.is_blocked(&name)
            };
            let installed = read_installed(&subsystem.directory).map_err(anyhow::Error::msg)?;
            let mut digests = installed_digests(&subsystem.directory, &installed)
                .map_err(anyhow::Error::msg)?;
            subsystem.write_store(|store| {
                store.record_market_install(key(&manifest), market.as_ref().map(|(id, _)| (id.as_str(),install_sha.as_str())))?;
                refresh_kill_switch(store, None, &installed, &digests)
            })
                .await.map_err(anyhow::Error::msg)?;
            let resume_after_unblock = {
                let store = subsystem.store.lock();
                previously_blocked
                    && !store.is_plugin_blocked_or_disabled(key(&manifest))
                    && !store.is_plugin_blocked_or_disabled(&name)
            };
            if resume_after_unblock {
                manager.enable(&name).await;
            }
            let plugin = manager
                .get(&name)
                .ok_or_else(|| anyhow::anyhow!("插件安装后未完成登记"))?;
            let digest = digests.remove(key(&manifest));
            Ok::<_, anyhow::Error>((
                manifest,
                digest,
                (
                    plugin.state.loaded,
                    plugin.state.waiting_runtime,
                    plugin.runtime.generation(),
                ),
            ))
        })
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    Ok(installed_info(
        &subsystem.store.lock(),
        manifest,
        digest,
        Some(running),
    ))
}

pub(super) fn validate_market_key_wrap(file_nonce: &str, key_wrap: &Value) -> Result<(), String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    for (encoded, size) in [
        (Some(file_nonce), 12),
        (key_wrap["epk"].as_str(), 32),
        (key_wrap["salt"].as_str(), 16),
        (key_wrap["wrap_nonce"].as_str(), 12),
        (key_wrap["cipher"].as_str(), 48),
    ] {
        if !encoded.is_some_and(|s| STANDARD.decode(s).is_ok_and(|v| v.len() == size)) {
            return Err("插件下载清单的加密信息无效".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_install_from_url(
    window: super::MainWindow,
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    plugin_id: String,
    version_id: String,
    download_url: String,
    fallback_url: Option<String>,
    sha256_plain: String,
    file_nonce: String,
    key_wrap: Value,
    sha256_cipher: String,
    cipher_size: Option<u64>,
    file_name: String,
) -> Result<InstalledPluginInfo, String> {
    use super::download::{decrypt_market_package, download_market_verified, parse_hash, parse_url};
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    ensure_ready(subsystem)?;
    if plugin_id.trim().is_empty()
        || version_id.trim().is_empty()
        || file_name.contains(['/', '\\', ':'])
        || !Path::new(&file_name)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("abp"))
    {
        return Err("插件市场安装参数无效".into());
    }
    let expected = parse_hash(&sha256_plain)?;
    let expected_cipher = parse_hash(&sha256_cipher)?;
    validate_market_key_wrap(&file_nonce, &key_wrap)?;
    {
        let store = subsystem.store.lock();
        if store.is_locally_blocked(&plugin_id)
            || store.matches_remote_rule(None, None, None, Some(&sha256_plain))
        {
            return Err("插件已命中停用保护".into());
        }
    }
    let mut urls = vec![parse_url(&download_url)?];
    if let Some(fallback) = fallback_url {
        let fallback = parse_url(&fallback)?;
        if urls[0] != fallback {
            urls.push(fallback);
        }
    }
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("market-plugin-downloads");
    let cipher = download_market_verified(&urls, &cache, expected_cipher, cipher_size).await?;
    let (secret, _, _) = crate::paid::device_identity(&state).map_err(|e| e.to_string())?;
    let plain = decrypt_market_package(&secret, &key_wrap, &file_nonce, cipher, expected)?;
    install_package_bytes(plain, expected, Some((plugin_id, expected))).await
}

#[tauri::command]
pub async fn plugin_install_from_market(
    window: super::MainWindow,
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    plugin_id: String,
    version_id: String,
    download_url: String,
    fallback_url: Option<String>,
    sha256_plain: String,
    file_nonce: String,
    key_wrap: Value,
    sha256_cipher: String,
    cipher_size: Option<u64>,
    file_name: String,
) -> Result<InstalledPluginInfo, String> {
    plugin_install_from_url(
        window,
        app,
        state,
        plugin_id,
        version_id,
        download_url,
        fallback_url,
        sha256_plain,
        file_nonce,
        key_wrap,
        sha256_cipher,
        cipher_size,
        file_name,
    )
    .await
}

#[tauri::command]
pub async fn plugin_apply_kill_switch(
    window: super::MainWindow,
    rule_version: u64,
    fetched_at: u64,
    rules: Vec<KillSwitchRule>,
    #[allow(unused_variables)] blocked_plugin_ids: Option<Vec<String>>,
) -> Result<Vec<KillSwitchHit>, String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    let initialized = subsystem.frontend.lock().initialized;
    if initialized && pluginsystem::initialization_status().is_none() {
        // Wait until startup restores any interrupted directory and owner swaps.
        pluginsystem::with_plugin_manager_async(|_| Box::pin(async {}))
            .await.map_err(|e| e.to_string())?;
    }
    let installed = read_installed(&subsystem.directory)?;
    let digests = installed_digests(&subsystem.directory, &installed)?;
    let snapshot = KillSwitchSnapshot {
        rule_version,
        fetched_at,
        rules,
        blocked_ids: Default::default(),
    };
    let matching = subsystem
        .write_store(|store| refresh_kill_switch(store, Some(snapshot), &installed, &digests))
        .await?;
    super::transfer_scheduler::wake_queue();
    for hit in &matching {
        subsystem.close_web_session(&hit.plugin_id);
        pluginsystem::plugin::interrupt_plugin_execution(&hit.plugin_name);
        pluginsystem::revoke_plugin_runtime_grants(&hit.plugin_name).await;
    }
    if initialized && !matching.is_empty() {
        let names: Vec<_> = matching.iter().map(|hit| hit.plugin_name.clone()).collect();
        pluginsystem::with_plugin_manager_async(move |manager| {
            Box::pin(async move {
                for name in names {
                    if let Some(plugin) = manager.get(&name) {
                        plugin.stop().await;
                    }
                }
            })
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    Ok(matching)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KillSwitchHit {
    plugin_id: String,
    plugin_name: String,
    rule: KillSwitchRule,
}

fn installed_digests(
    directory: &Path,
    installed: &[(PathBuf, PluginManifest)],
) -> Result<BTreeMap<String, String>, String> {
    let app_data = directory.parent().ok_or("无效的插件目录")?;
    pluginsystem::manager::installed_package_sha256s(app_data, installed)
        .map_err(|e| e.to_string())
}

fn refresh_kill_switch(
    store: &mut PluginStore,
    incoming: Option<KillSwitchSnapshot>,
    installed: &[(PathBuf, PluginManifest)],
    digests: &BTreeMap<String, String>,
) -> Result<Vec<KillSwitchHit>, String> {
    let current = store.remote_kill_switch();
    let mut snapshot = incoming.filter(|candidate| {
        (candidate.rule_version, candidate.fetched_at) > (current.rule_version, current.fetched_at)
    }).unwrap_or_else(|| current.clone());
    snapshot.blocked_ids.clear();
    let mut matching = Vec::new();
    for (_, manifest) in installed {
        let id = key(&manifest);
        let digest = digests.get(id).map(String::as_str)
            .or_else(|| store.legacy_package_sha256(id));
        if let Some(rule) = snapshot.match_installed(manifest, digest).cloned() {
            snapshot.blocked_ids.insert(id.to_owned());
            snapshot.blocked_ids.insert(manifest.name.clone());
            matching.push(KillSwitchHit {
                plugin_id: id.to_owned(),
                plugin_name: manifest.name.clone(),
                rule,
            });
        }
    }
    store.apply_remote_kill_switch(snapshot)?;
    store.clear_owned_package_sha256s(digests)?;
    Ok(matching)
}

async fn loaded_runtime(manifest: &PluginManifest) -> Result<Option<PluginRuntime>, String> {
    let name = manifest.name.clone();
    pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            manager
                .get(&name)
                .filter(|plugin| plugin.state.loaded)
                .map(|plugin| plugin.runtime.clone())
        })
    })
    .await
    .map_err(|e| e.to_string())
}

pub(super) fn check_plugin_allowed(id: &str) -> Result<(), String> {
    if subsystem()?.store.lock().is_plugin_blocked_or_disabled(id) {
        return Err("插件已停用或命中停用保护".into());
    }
    Ok(())
}

pub(super) fn is_plugin_runtime_ready() -> bool {
    let Ok(subsystem) = subsystem() else {
        return false;
    };
    subsystem.frontend.lock().initialized && !subsystem.store.lock().fail_closed()
}

pub(super) async fn restart_waiting_runtime_plugins() -> Result<usize, String> {
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    if !subsystem.frontend.lock().initialized || subsystem.store.lock().fail_closed() {
        return Ok(0);
    }
    let store = Arc::clone(&subsystem.store);
    let started = pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            let waiting_names: Vec<String> = {
                let guard = store.lock();
                manager
                    .plugins
                    .iter()
                    .filter(|(_, plugin)| {
                        plugin.state.waiting_runtime
                            && !plugin.state.disabled
                            && !guard.is_plugin_blocked_or_disabled(key(&plugin.manifest))
                    })
                    .map(|(name, _)| name.clone())
                    .collect()
            };
            let mut restarted = 0usize;
            for name in waiting_names {
                match manager.start_plugin(&name).await {
                    Ok(()) => {
                        if manager
                            .plugins
                            .get(&name)
                            .is_some_and(|p| p.state.loaded && !p.state.waiting_runtime)
                        {
                            restarted += 1;
                        }
                    }
                    Err(err) => {
                        log::warn!("CPython 就绪后重启插件「{name}」失败：{err}");
                    }
                }
            }
            restarted
        })
    })
    .await
    .map_err(|error| error.to_string())?;
    if started > 0 {
        super::external_files::deeplink::trigger_flush();
    }
    Ok(started)
}

pub(super) async fn dispatch_deeplink_to_plugin(
    target: Option<&str>,
    payload: &str,
) -> Result<bool, String> {
    let subsystem = subsystem()?;
    if !subsystem.frontend.lock().initialized || subsystem.store.lock().fail_closed() {
        return Ok(false);
    }
    let target_owned = target.map(str::to_owned);
    let candidates: Vec<(String, Option<String>, PluginRuntime)> =
        pluginsystem::with_plugin_manager_async(move |manager| {
            Box::pin(async move {
                manager
                    .active_runtimes()
                    .into_iter()
                    .filter(|(name, _)| {
                        let stable_id = pluginsystem::running_plugin_stable_id(name);
                        match target_owned.as_deref() {
                            Some(want) => {
                                name.eq_ignore_ascii_case(want)
                                    || stable_id
                                        .as_deref()
                                        .is_some_and(|id| id.eq_ignore_ascii_case(want))
                            }
                            None => true,
                        }
                    })
                    .map(|(name, runtime)| {
                        let stable_id = pluginsystem::running_plugin_stable_id(&name);
                        (name, stable_id, runtime)
                    })
                    .collect::<Vec<_>>()
            })
        })
        .await
        .map_err(|error| error.to_string())?;

    let mut delivered = false;
    for (name, stable_id, runtime) in candidates {
        let store_key = stable_id.as_deref().unwrap_or(name.as_str());
        if subsystem.store.lock().is_plugin_blocked_or_disabled(store_key) {
            continue;
        }
        if !runtime.is_deeplink_registered().await {
            continue;
        }
        if let Err(err) = runtime
            .dispatch_event(
                pluginsystem::bindings::exports::astrobox::psys_plugin::event::EventType::DeeplinkAction,
                payload.to_owned(),
            )
            .await
        {
            log::warn!("向插件「{name}」派发 DeepLink 事件失败：{err}");
            continue;
        }
        delivered = true;
        if target.is_some() {
            break;
        }
    }
    Ok(delivered)
}

pub(super) fn confirmation_source(plugin: &str) -> String {
    if plugin.is_empty() {
        return "盘坊".into();
    }
    subsystem().and_then(|sub| find_installed(sub, plugin))
        .map(|(_, manifest)| manifest.name)
        .unwrap_or_else(|_| plugin.to_owned())
}

pub(super) async fn queue_plugin_generation(id: &str) -> Result<Option<u64>, String> {
    let (_, manifest) = find_installed(subsystem()?, id)?;
    Ok(loaded_runtime(&manifest)
        .await?
        .map(|runtime| runtime.generation()))
}

pub(super) async fn emit_queue_message(name: &str, generation: u64, payload: String) {
    if check_plugin_allowed(name).is_err() {
        return;
    }
    let id = name.to_owned();
    let runtime = pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            manager
                .active_runtimes()
                .into_iter()
                .find(|(name, _)| {
                    name == &id
                        || pluginsystem::running_plugin_stable_id(name).as_deref() == Some(&id)
                })
                .map(|(_, plugin)| plugin)
        })
    })
    .await;
    if let Ok(Some(runtime)) = runtime {
        if runtime.is_generation_current(generation) {
            let _ = runtime.dispatch_plugin_message(payload).await;
        }
    }
}

fn check_ui_access(store: &PluginStore, manifest: &PluginManifest) -> Result<(), String> {
    if !(2..=4).contains(&manifest.api_level)
        || store.is_plugin_blocked_or_disabled(key(manifest))
        || store.is_plugin_blocked_or_disabled(&manifest.name)
    {
        return Err("插件已停用或不支持当前界面".into());
    }
    Ok(())
}

fn check_web_access(store: &PluginStore, manifest: &PluginManifest) -> Result<(), String> {
    if manifest.api_level != 5
        || store.is_plugin_blocked_or_disabled(key(manifest))
        || store.is_plugin_blocked_or_disabled(&manifest.name)
    {
        return Err("插件未启用或未提供 API 5 网页入口".into());
    }
    Ok(())
}

async fn ui_runtime(plugin_id: &str, opening: bool) -> Result<(PluginManifest, PluginRuntime), String> {
    let subsystem = subsystem()?;
    ensure_ready(subsystem)?;
    let (_, manifest) = find_installed(subsystem, plugin_id)?;
    check_ui_access(&subsystem.store.lock(), &manifest)?;
    if let Some(runtime) = loaded_runtime(&manifest).await? {
        return Ok((manifest, runtime));
    }
    // 只有主动打开主界面或重试可以恢复已停止的实例。迟到的事件和卡片查询不能重启插件。
    if !opening {
        return Err("插件尚未加载".into());
    }
    let _mutation = subsystem.mutations.lock().await;
    ensure_ready(subsystem)?;
    let (_, manifest) = find_installed(subsystem, plugin_id)?;
    check_ui_access(&subsystem.store.lock(), &manifest)?;
    let runtime = runtime_for_open(&manifest).await?;
    ensure_ready(subsystem)?;
    check_ui_access(&subsystem.store.lock(), &manifest)?;
    Ok((manifest, runtime))
}

fn needs_start_for_open(
    expected_id: &str,
    expected_api: u32,
    registered: &PluginManifest,
    state: &pluginsystem::plugin::PluginState,
) -> Result<bool, String> {
    if key(registered) != expected_id || registered.api_level != expected_api || state.waiting_runtime {
        return Err("插件尚未准备好，请重新打开".into());
    }
    Ok(!state.loaded)
}

// 调用方已经持有 mutations，并检查了对应界面类型和启用状态。
// 停用保护解除后实例仍可能处于停止状态，仅在主动打开时恢复。
async fn runtime_for_open(manifest: &PluginManifest) -> Result<PluginRuntime, String> {
    let name = manifest.name.clone();
    let id = key(manifest).to_owned();
    let api_level = manifest.api_level;
    pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            let plugin = manager.get(&name).ok_or("未找到插件，请重新安装")?;
            let start = needs_start_for_open(&id, api_level, &plugin.manifest, &plugin.state)?;
            // stop() 会把内存中的 disabled 设为 true。以盘坊保存的开关为准，
            // 由管理器重新校验策略并启动，不写入用户的启用设置。
            if start && !manager.enable(&name).await {
                return Err("插件启动失败，请稍后重试".to_owned());
            }
            manager.get(&name)
                .filter(|p| p.state.loaded && !p.state.disabled)
                .map(|p| p.runtime.clone())
                .ok_or_else(|| "插件未能启动，请重新打开".to_owned())
        })
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_trigger_ui_render(
    window: super::MainWindow,
    plugin_id: String,
    view_id: String,
) -> Result<(), String> {
    super::require_main(&window)?;
    let (_, runtime) = ui_runtime(&plugin_id, view_id == "main").await?;
    if runtime
        .list_cards()
        .await
        .iter()
        .any(|card| card.id == view_id)
    {
        runtime.dispatch_card_render(view_id).await
    } else {
        runtime.dispatch_ui_render(view_id).await
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_dispatch_ui_event(
    window: super::MainWindow,
    plugin_id: String,
    event_id: String,
    event_type: String,
    payload: Value,
) -> Result<(), String> {
    super::require_main(&window)?;
    let payload = payload
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| payload.to_string());
    if event_id.len() > 1024 || payload.len() > MAX_WEB_PAYLOAD {
        return Err("插件界面事件过大".into());
    }
    let (_, runtime) = ui_runtime(&plugin_id, false).await?;
    runtime
        .dispatch_ui_event(event_id, event_type, payload)
        .await
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardInfo {
    id: String,
    name: String,
    card_type: &'static str,
    plugin_id: String,
}

#[tauri::command]
pub async fn plugin_list_cards(
    window: super::MainWindow,
    plugin_id: String,
) -> Result<Vec<CardInfo>, String> {
    use pluginsystem::bindings::astrobox::psys_host::register::CardType;
    super::require_main(&window)?;
    let (manifest, runtime) = ui_runtime(&plugin_id, false).await?;
    Ok(runtime
        .list_cards()
        .await
        .into_iter()
        .map(|card| CardInfo {
            id: card.id,
            name: card.name,
            card_type: match card.card_type {
                CardType::Element => "ELEMENT",
                CardType::Text => "TEXT",
            },
            plugin_id: key(&manifest).to_owned(),
        })
        .collect())
}

#[tauri::command]
pub async fn plugin_stop_execution(
    window: super::MainWindow,
    plugin_id: String,
) -> Result<(), String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    pluginsystem::plugin::interrupt_plugin_execution(&plugin_id);
    let _mutation = subsystem.mutations.lock().await;
    let (_, manifest) = find_installed(subsystem, &plugin_id)?;
    subsystem.close_web_session(key(&manifest));
    let name = manifest.name;
    pluginsystem::plugin::interrupt_plugin_execution(&name);
    pluginsystem::revoke_plugin_runtime_grants(&name).await;
    pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            if let Some(plugin) = manager.get(&name) {
                plugin.stop().await;
            }
        })
    })
    .await
    .map_err(|e| e.to_string())
}

// 市场编号和本地 manifest 编号不是同一个命名空间。只信任在线签发的映射与安装登记摘要。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PaidPlugin {
    market: String,
    name: String,
    version_id: String,
    manifest: Option<String>,
    version: String,
    sha: String,
    pub(super) generation: u64,
}

impl PaidPlugin {
    const CHANGED: &'static str = "配套插件已变化或停用，请重新安装";

    pub(super) fn from_reply(reply: &Value, generation: u64) -> Result<Self, String> {
        let field = |k: &str| {
            reply[k]
                .as_str()
                .filter(|v| !v.trim().is_empty())
                .map(str::to_owned)
                .ok_or(Self::CHANGED)
        };
        let sha = field("plugin_sha256_plain")?.to_ascii_lowercase();
        if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Self::CHANGED.into());
        }
        Ok(Self {
            market: field("plugin_id")?,
            name: field("plugin_name")?,
            version_id: field("plugin_version_id")?,
            manifest: match &reply["manifest_id"] {
                Value::Null => None,
                Value::String(id) if id.trim().is_empty() => None,
                Value::String(id) => Some(id.clone()),
                _ => return Err(Self::CHANGED.into()),
            },
            version: field("plugin_version")?,
            sha,
            generation,
        })
    }

    pub(crate) async fn capture_supplement(reply: &Value) -> Result<Self, String> {
        // 补传素材和受审安装器必须来自同一份在线登记，不能猜测本机版本。
        for (public, issued) in [
            ("pluginId", "plugin_id"),
            ("pluginVersionId", "plugin_version_id"),
            ("pluginSha256Plain", "plugin_sha256_plain"),
            ("reviewRevision", "review_revision"),
        ] {
            if reply["asset"][public] != reply[issued] || reply[issued].is_null() {
                return Err(Self::CHANGED.into());
            }
        }
        Self::capture(reply).await
    }

    fn local_key(&self) -> &str {
        self.manifest.as_deref().unwrap_or(&self.name)
    }

    pub(crate) async fn capture(reply: &Value) -> Result<Self, String> {
        let mut identity = Self::from_reply(reply, 0)?;
        let system = subsystem()?;
        let _mutation = system.mutations.lock().await;
        let (_, manifest) =
            find_installed(system, identity.local_key()).map_err(|_| Self::CHANGED)?;
        identity.generation = loaded_runtime(&manifest)
            .await?
            .ok_or(Self::CHANGED)?
            .generation();
        identity.verify(&manifest.name, identity.generation)?;
        Ok(identity)
    }

    pub(super) fn matches(
        &self,
        id: Option<&str>,
        version: &str,
        sha: Option<&str>,
        generation: u64,
    ) -> bool {
        self.manifest
            .as_deref()
            .is_none_or(|expected| id == Some(expected))
            && version == self.version
            && generation != 0
            && generation == self.generation
            && sha.is_some_and(|s| s.eq_ignore_ascii_case(&self.sha))
    }

    pub(crate) fn active(&self) -> Result<(), String> {
        let system = subsystem()?;
        let store = system.store.lock();
        if !pluginsystem::plugin::running_generation_matches(&self.name, self.generation)
            || [self.local_key(), &self.market, &self.name]
                .iter()
                .any(|id| store.is_plugin_blocked_or_disabled(id))
            || store.matches_remote_rule(
                self.manifest.as_deref(),
                Some(&self.name),
                Some(&self.version),
                Some(&self.sha),
            )
        {
            return Err(Self::CHANGED.into());
        }
        Ok(())
    }

    pub(super) fn verify(&self, name: &str, generation: u64) -> Result<(), String> {
        let system = subsystem()?;
        ensure_ready(system)?;
        let (directory, manifest) =
            find_installed(system, self.local_key()).map_err(|_| Self::CHANGED)?;
        // 无固定 ID 时以唯一安装登记为准。旧偏好文件里的摘要不能证明安装来源。
        let digests = if self.manifest.is_none() {
            let installed = read_installed(&system.directory)?;
            let digests = installed_digests(&system.directory, &installed)?;
            if digests
                .values()
                .filter(|sha| sha.eq_ignore_ascii_case(&self.sha))
                .count()
                != 1
                || !system.store.lock().matches_market_install(
                    key(&manifest),
                    &self.market,
                    &self.sha,
                )
            {
                return Err(Self::CHANGED.into());
            }
            digests
        } else {
            installed_digests(&system.directory, &[(directory, manifest.clone())])?
        };
        if name != manifest.name
            || name != self.name
            || !self.matches(
                manifest.id.as_deref(),
                &manifest.version,
                digests.get(key(&manifest)).map(String::as_str),
                generation,
            )
        {
            return Err(Self::CHANGED.into());
        }
        self.active()
    }
}

#[tauri::command]
pub async fn plugin_dispatch_resource_install(
    window: super::MainWindow,
    app: AppHandle,
    plugin_id: String,
    plugin_name: Option<String>,
    paid_delivery_id: Option<String>,
    module_delivery_id: Option<String>,
    module_source: Option<super::ModuleSource>,
    mut request: pluginsystem::resource_install::ResourceInstallRequest,
) -> Result<pluginsystem::resource_install::ResourceInstallOutcome, String> {
    use pluginsystem::resource_install::{
        ResourceInstallOutcome as Outcome, UnavailableReason as Reason,
    };
    super::require_main(&window)?;
    if paid_delivery_id.is_some() || module_delivery_id.is_some() {
        request.data = "null".into();
    }
    request.validate()?;
    let subsystem = subsystem()?;
    let (directory, manifest) = match find_installed(subsystem, &plugin_id) {
        Ok(found) => found,
        Err(_) => {
            return Ok(Outcome::Unavailable {
                reason: Reason::Missing,
            });
        }
    };
    if plugin_name
        .as_deref()
        .is_some_and(|name| !name.is_empty() && name != manifest.name && name != key(&manifest))
    {
        return Ok(Outcome::Unavailable {
            reason: Reason::Missing,
        });
    }
    {
        let store = subsystem.store.lock();
        if store.is_plugin_blocked_or_disabled(key(&manifest))
            || store.is_plugin_blocked_or_disabled(&manifest.name)
        {
            return Ok(Outcome::Unavailable {
                reason: Reason::Disabled,
            });
        }
    }
    if !(4..=5).contains(&manifest.api_level) {
        return Ok(Outcome::Unavailable {
            reason: Reason::Unsupported,
        });
    }
    let Some(runtime) = loaded_runtime(&manifest).await? else {
        return Ok(Outcome::Unavailable {
            reason: Reason::NotLoaded,
        });
    };
    if !runtime.has_resource_install_handler() {
        return Ok(Outcome::Unavailable {
            reason: Reason::Unsupported,
        });
    }
    let generation = runtime.generation();
    if paid_delivery_id.is_some()
        && module_delivery_id.is_some()
        && paid_delivery_id != module_delivery_id
    {
        return Err("安装授权不一致，请重试".into());
    }
    let grant_id = paid_delivery_id.or(module_delivery_id);
    let local = request.provider == "LocalFile";
    let delivery = if local {
        if grant_id.is_some() || module_source.is_some() || request.resource_type != "other" {
            return Err("外部文件安装信息不一致".into());
        }
        None
    } else {
        let link = match super::transfer_scheduler::xiaomi_link(&request.device_addr) {
            Ok(link) => link,
            Err(message) => return Ok(Outcome::Failed { message }),
        };
        request.device_addr.clone_from(&link.addr);
        let sha = installed_digests(&subsystem.directory, &[(directory, manifest.clone())])?
            .remove(key(&manifest))
            .or_else(|| {
                grant_id
                    .is_none()
                    .then(|| {
                        subsystem
                            .store
                            .lock()
                            .legacy_package_sha256(key(&manifest))
                            .map(str::to_owned)
                    })
                    .flatten()
            })
            .ok_or("无法核实接管插件版本，请重新安装")?;
        if grant_id.is_none() && request.resource_type != "canopus" {
            super::queue_registry::check_ordinary(&app, &request, module_source.as_ref(), &sha)
                .await?;
            pluginsystem::device_transfer::verify_link(&request.device_addr, Some(&link))?;
            None
        } else {
            let grant = super::queue_registry::VerifiedGrant::resolve(
                &app,
                &request,
                link.clone(),
                grant_id.as_deref(),
                module_source,
            )
            .await?;
            if grant_id.is_some() {
                grant.inject(&mut request, &manifest.name, generation)?;
            }
            Some(super::queue_registry::ModuleDelivery::begin(
                grant,
                &request,
                link,
                &manifest.name,
                manifest.id.as_deref(),
                &sha,
                generation,
            )?)
        }
    };
    let result = if local {
        let data: Value = serde_json::from_str(&request.data).map_err(|e| e.to_string())?;
        let file_name = data["fileName"].as_str().ok_or("缺少外部文件名")?;
        if request.resource_id != format!("local:{file_name}").trim() {
            return Err("外部文件与安装请求不一致".into());
        }
        let path = data["path"].as_str().ok_or("缺少外部暂存路径")?;
        let source = super::external_files::staged_source(&app, path, file_name)?;
        if !manifest.handles_install_file(Path::new(file_name)) {
            return Ok(Outcome::Unavailable {
                reason: Reason::Unsupported,
            });
        }
        let _scope = super::queue_registry::OrdinaryScope::begin(&manifest.name, generation, None)?;
        let result = runtime
            .install_staged_file(source.clone(), file_name, request)
            .await;
        if matches!(result, Ok(Outcome::Queued { .. })) {
            let _ = fs::remove_file(source);
        }
        result
    } else {
        let _scope = if delivery.is_none() {
            Some(super::queue_registry::OrdinaryScope::begin(
                &manifest.name,
                generation,
                Some(&request.device_addr),
            )?)
        } else {
            None
        };
        runtime.call_resource_install(request).await
    };
    if !runtime.is_generation_current(generation)
        || subsystem
            .store
            .lock()
            .is_plugin_blocked_or_disabled(key(&manifest))
    {
        return Ok(Outcome::Unavailable {
            reason: Reason::Disabled,
        });
    }
    if grant_id.is_some()
        && (delivery.as_ref().is_some_and(|d| d.ambiguous())
            || matches!(
                &result,
                Ok(Outcome::Redeem { .. } | Outcome::Pass | Outcome::Queued { task_id: None })
            ))
    {
        return Ok(Outcome::Queued { task_id: None });
    }
    if let (Some(delivery), Ok(Outcome::Queued { task_id })) = (delivery, &result) {
        delivery.commit(task_id.as_deref())?;
    }
    Ok(result.unwrap_or_else(|error| Outcome::Failed {
        message: error.to_string(),
    }))
}

#[tauri::command]
pub async fn plugin_set_enabled(
    window: super::MainWindow,
    app: AppHandle,
    plugin_id: String,
    enabled: bool,
) -> Result<(), String> {
    super::require_main(&window)?;
    let _ = app;
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    ensure_ready(subsystem)?;
    let (directory, manifest) = find_installed(subsystem, &plugin_id)?;
    if !enabled {
        subsystem.disable_plugin(key(&manifest)).await?;
        pluginsystem::revoke_plugin_runtime_grants(&manifest.name).await;
    }
    pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            if enabled {
                if manager.get(&manifest.name).is_none() {
                    manager
                        .add(&directory)
                        .await
                        .map_err(|error| error.to_string())?;
                }
                subsystem
                    .write_store(|store| store.set_enabled(key(&manifest), true))
                    .await?;
                if !manager.enable(&manifest.name).await {
                    subsystem
                        .write_store(|store| store.set_enabled(key(&manifest), false))
                        .await?;
                    return Err::<(), String>("插件启动失败，请检查插件日志".into());
                }
            } else {
                manager.disable(&manifest.name).await;
            }
            Ok(())
        })
    })
    .await
    .map_err(|error| error.to_string())??;
    if enabled {
        super::external_files::deeplink::trigger_flush();
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_uninstall(
    window: super::MainWindow,
    app: AppHandle,
    plugin_id: String,
) -> Result<(), String> {
    super::require_main(&window)?;
    let _ = app;
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    ensure_ready(subsystem)?;
    let (directory, manifest) = find_installed(subsystem, &plugin_id)?;
    let folder = directory
        .file_name()
        .and_then(|part| part.to_str())
        .ok_or_else(|| "无效的插件目录".to_string())?
        .to_owned();
    subsystem.prepare_plugin_uninstall(key(&manifest)).await?;
    pluginsystem::revoke_plugin_runtime_grants(&manifest.name).await;
    pluginsystem::with_plugin_manager_async(move |manager| {
        Box::pin(async move {
            let removed = manager
                .remove_folder(&folder, false)
                .await
                .map_err(|error| error.to_string())?;
            if !removed {
                return Err("未找到要卸载的插件文件".into());
            }
            // 解除卸载过程中的临时停用状态，保留 Kill Switch。
            subsystem
                .write_store(|store| store.clear_uninstalled(key(&manifest)))
                .await
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn plugin_get_permissions(
    window: super::MainWindow,
    plugin_id: String,
) -> Result<PluginPermissionSnapshot, String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    let (_, manifest) = find_installed(subsystem, &plugin_id)?;
    let store = subsystem.store.lock();
    Ok(PluginPermissionSnapshot {
        plugin_id: key(&manifest).into(),
        fail_closed: store.fail_closed(),
        definitions: permissions::supported_definitions(
            &manifest.permissions,
            manifest.api_level,
            !manifest.install_extensions.is_empty(),
        ),
        unknown_permissions: manifest
            .permissions
            .iter()
            .filter(|permission| permissions::resolve(permission).is_none())
            .cloned()
            .collect(),
        unknown_permission_classification: permissions::UNKNOWN_PERMISSION,
        grants: store.grants(key(&manifest)),
    })
}

#[tauri::command]
pub async fn plugin_set_permission(
    window: super::MainWindow,
    plugin_id: String,
    permission: String,
    scope: String,
    granted: bool,
) -> Result<(), String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    let definition = permissions::resolve(&permission).ok_or(permissions::UNKNOWN_PERMISSION)?;
    let scope = PermissionScope::parse(&scope)?;
    let name = subsystem
        .write_store(|store| {
            let (_, manifest) = find_installed(subsystem, &plugin_id)?;
            if !definition.api_levels.contains(&manifest.api_level)
                || !permissions::declared(&manifest.permissions, &definition.raw_name)
            {
                return Err("插件未声明该权限或当前 API Level 不支持它".into());
            }
            store.set_permission(key(&manifest), definition, scope, granted)?;
            Ok(manifest.name)
        })
        .await?;
    if !granted {
        pluginsystem::revoke_plugin_runtime_grants(&name).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_revoke_all_permissions(
    window: super::MainWindow,
    plugin_id: String,
) -> Result<(), String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    let name = subsystem
        .write_store(|store| {
            let (_, manifest) = find_installed(subsystem, &plugin_id)?;
            store.revoke_all_permissions(key(&manifest))?;
            Ok(manifest.name)
        })
        .await?;
    pluginsystem::revoke_plugin_runtime_grants(&name).await;
    Ok(())
}

pub async fn set_plugin_kill_switch(plugin_id: &str, blocked: bool) -> Result<(), String> {
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    // 黑名单可在插件尚未安装时下发。已安装的插件统一用固定标识。
    let installed = find_installed(subsystem, plugin_id).ok();
    let plugin_id = installed
        .as_ref()
        .map_or(plugin_id, |(_, manifest)| key(manifest));
    subsystem.set_kill_switch(plugin_id, blocked).await?;
    if !blocked {
        return Ok(());
    }
    pluginsystem::revoke_plugin_runtime_grants(plugin_id).await;
    if subsystem.frontend.lock().initialized {
        let plugin_id = plugin_id.to_owned();
        pluginsystem::with_plugin_manager_async(move |manager| {
            Box::pin(async move {
                let name = manager
                    .plugins
                    .values()
                    .find(|plugin| {
                        plugin.manifest.name == plugin_id || key(&plugin.manifest) == plugin_id
                    })
                    .map(|plugin| plugin.manifest.name.clone());
                if let Some(name) = name {
                    manager.disable(&name).await;
                }
            })
        })
        .await
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_open_web_entry(
    window: super::MainWindow,
    plugin_id: String,
) -> Result<PluginWebEntryPayload, String> {
    super::require_main(&window)?;
    let subsystem = subsystem()?;
    let _mutation = subsystem.mutations.lock().await;
    ensure_ready(subsystem)?;
    let (_, manifest) = find_installed(subsystem, &plugin_id)?;
    let plugin_id = key(&manifest).to_owned();
    let initial_epoch = subsystem.frontend.lock().handshake_epoch;
    check_web_access(&subsystem.store.lock(), &manifest)?;
    let runtime = runtime_for_open(&manifest).await?;
    let entry = runtime.web_frontend().map_err(|error| error.to_string())?;
    let mut frontend = subsystem.frontend.lock();
    check_web_access(&subsystem.store.lock(), &manifest)?;
    if frontend.generation.is_none()
        || frontend.handshake_epoch != initial_epoch
        || entry.generation == 0
    {
        return Err("插件网页会话已失效".into());
    }
    frontend.next_web_session += 1;
    let generation = frontend.next_web_session;
    let session_id = format!("pwv_{generation}");
    let (lifetime, _) = watch::channel(());
    let previous = frontend.web_sessions.insert(
        plugin_id.clone(),
        WebSession {
            session_id: session_id.clone(),
            generation,
            runtime_generation: entry.generation,
            runtime,
            lifetime,
        },
    );
    drop(frontend);
    subsystem.close_web_sessions(previous);
    Ok(PluginWebEntryPayload {
        title: manifest.name.clone(),
        plugin_id,
        plugin_name: manifest.name,
        session_id,
        generation,
        runtime_generation: entry.generation,
        html: entry.html,
        entry_path: manifest.web_entry,
    })
}

/// 原生关闭回执只注销其对应会话，迟到的回执不会关闭新会话。
pub fn close_plugin_web_entry(plugin_id: &str, generation: u64, session_id: &str) {
    if let Ok(subsystem) = subsystem() {
        subsystem.acknowledge_web_close(plugin_id, generation, session_id);
    }
}

#[cfg(target_os = "android")]
pub fn confirm_plugin_web_entry_opened(plugin_id: &str, generation: u64, session_id: &str) {
    if !session_id.starts_with("pwv_") {
        return;
    }
    let Ok(subsystem) = subsystem() else {
        return;
    };
    let active = subsystem
        .frontend
        .lock()
        .web_sessions
        .get(plugin_id)
        .is_some_and(|session| {
            session.generation == generation && session.session_id == session_id
        });
    if !active {
        // open 可能在 Rust 撤销会话后才到达 Kotlin。等 opened 回执再关闭该原生实例。
        let session_id = session_id.to_owned();
        tauri::async_runtime::spawn_blocking(move || (subsystem.close_native_webview)(session_id));
    }
}

fn validate_web_request(method: &str, payload: &str) -> Result<(), String> {
    if payload.len() > MAX_WEB_PAYLOAD {
        return Err("插件网页请求不能超过 256 KiB".into());
    }
    if method.is_empty() || method.len() > 256 || method.chars().any(char::is_control) {
        return Err("无效的插件网页 RPC 方法".into());
    }
    serde_json::from_str::<Value>(payload)
        .map_err(|_| "插件网页请求必须为 UTF-8 JSON 字符串".to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn plugin_web_request(
    window: super::MainWindow,
    plugin_id: String,
    generation: u64,
    method: String,
    payload: String,
) -> Result<PluginWebResponse, String> {
    super::require_main(&window)?;
    validate_web_request(&method, &payload)?;
    let subsystem = subsystem()?;
    ensure_ready(subsystem)?;
    let (runtime, runtime_generation, mut lifetime) = {
        let frontend = subsystem.frontend.lock();
        let session = frontend
            .web_sessions
            .get(&plugin_id)
            .filter(|session| session.generation == generation)
            .ok_or("插件网页会话已失效")?;
        (
            session.runtime.clone(),
            session.runtime_generation,
            session.lifetime.subscribe(),
        )
    };
    if subsystem
        .store
        .lock()
        .is_plugin_blocked_or_disabled(&plugin_id)
    {
        return Err("插件已停用或被封禁".into());
    }
    let _slot = subsystem
        .web_slots
        .try_acquire()
        .map_err(|_| "插件网页并发请求已达上限（8）")?;
    let payload = tokio::select! {
        biased;
        _ = lifetime.changed() => return Err("插件网页会话已关闭".into()),
        result = tokio::time::timeout(WEB_REQUEST_TIMEOUT, runtime.web_request(runtime_generation, method, payload)) => {
            result.map_err(|_| "插件网页请求超时（15 秒）")?
                .map_err(|error| error.to_string())?
        }
    };
    serde_json::from_str::<Value>(&payload).map_err(|_| "插件网页响应必须为 UTF-8 JSON 字符串")?;
    Ok(PluginWebResponse { payload })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugin::store::tests::TestDirectory;
    use std::cell::Cell;

    #[test]
    fn legacy_paid_identity_uses_unique_market_install_version_digest_and_runtime() {
        let dir = TestDirectory::new();
        let mut store = PluginStore::load(dir.state_file());
        let sha = "ab".repeat(32);
        let mut reply = json!({"plugin_id":"market","plugin_name":"clock","plugin_version_id":"v",
            "plugin_version":"1","plugin_sha256_plain":sha,"manifest_id":null});
        for id in [Value::Null, json!("")] {
            reply["manifest_id"] = id;
            let identity = PaidPlugin::from_reply(&reply, 12).unwrap();
            assert_eq!(identity.local_key(), "clock");
            assert!(identity.matches(None, "1", Some(&sha), 12));
            assert!(!identity.matches(None, "1", None, 12));
            assert!(!identity.matches(None, "2", Some(&sha), 12));
            assert!(!identity.matches(None, "1", Some(&sha), 13));
        }
        reply["manifest_id"] = json!("clock.id");
        assert!(
            !PaidPlugin::from_reply(&reply, 12)
                .unwrap()
                .matches(None, "1", Some(&sha), 12)
        );
        assert!(!store.matches_market_install("clock", "market", &sha));
        store
            .record_market_install("clock", Some(("market", &sha)))
            .unwrap();
        assert!(
            PluginStore::load(dir.state_file()).matches_market_install("clock", "market", &sha)
        );
        assert!(!store.matches_market_install("clock", "another", &sha));
        store
            .record_market_install("duplicate", Some(("market", &sha)))
            .unwrap();
        assert!(!store.matches_market_install("clock", "market", &sha));
        store.clear_uninstalled("duplicate").unwrap();
        store.record_market_install("clock", None).unwrap();
        assert!(!store.matches_market_install("clock", "market", &sha));
    }

    #[test]
    fn reopening_stopped_ui_respects_both_saved_disable_keys() {
        let dir = TestDirectory::new();
        let mut store = PluginStore::load(dir.state_file());
        let manifest: PluginManifest = serde_json::from_value(json!({
            "id": "org.example.clock", "name": "Clock", "version": "2.0.0",
            "icon": "", "description": "", "author": "", "website": "",
            "entry": "clock.wasm", "wasi_version": 2, "api_level": 4, "permissions": [],
        })).unwrap();
        assert!(check_ui_access(&store, &manifest).is_ok());
        for id in [key(&manifest), &manifest.name] {
            store.set_enabled(id, false).unwrap();
            assert!(check_ui_access(&store, &manifest).is_err());
            store.set_enabled(id, true).unwrap();
            assert!(check_ui_access(&store, &manifest).is_ok());
        }
    }

    #[test]
    fn web_entry_reopens_after_unblock_but_respects_user_disable_and_waiting_runtime() {
        let dir = TestDirectory::new();
        let mut store = PluginStore::load(dir.state_file());
        let manifest: PluginManifest = serde_json::from_value(json!({
            "id": "org.example.clock", "name": "Clock", "version": "2.0.0",
            "icon": "", "description": "", "author": "", "website": "",
            "entry": "clock.wasm", "web_entry": "index.html", "wasi_version": 2,
            "api_level": 5, "permissions": [],
        })).unwrap();
        let id = key(&manifest);
        let mut state = pluginsystem::plugin::PluginState { disabled: true, ..Default::default() };
        assert!(check_ui_access(&store, &manifest).is_err());
        for identity in [id, manifest.name.as_str()] {
            store.set_kill_switch(identity, true).unwrap();
            assert!(check_web_access(&store, &manifest).is_err());
            store.set_kill_switch(identity, false).unwrap();
            assert!(check_web_access(&store, &manifest).is_ok());
            assert!(needs_start_for_open(id, 5, &manifest, &state).unwrap());
            store.set_enabled(identity, false).unwrap();
            assert!(check_web_access(&store, &manifest).is_err());
            store.set_enabled(identity, true).unwrap();
        }
        assert!(needs_start_for_open(id, 4, &manifest, &state).is_err());
        assert!(needs_start_for_open("other", 5, &manifest, &state).is_err());
        state.waiting_runtime = true;
        assert!(needs_start_for_open(id, 5, &manifest, &state).is_err());
        state.waiting_runtime = false;
        state.disabled = false;
        state.loaded = true;
        assert!(!needs_start_for_open(id, 5, &manifest, &state).unwrap());
    }

    #[test]
    fn installed_icons_are_bounded_local_images() {
        let dir = TestDirectory::new();
        let plugin = dir.0.join("installed");
        fs::create_dir_all(&plugin).unwrap();
        image::RgbaImage::new(64, 64).save(plugin.join("icon.png")).unwrap();
        fs::copy(plugin.join("icon.png"), dir.0.join("other.png")).unwrap();
        assert!(installed_icon(&plugin, "./icon.png").unwrap().starts_with("data:image/png;base64,"));
        assert!(installed_icon(&plugin, "../other.png").is_none());
        fs::write(plugin.join("bad.png"), b"<svg/>").unwrap();
        assert!(installed_icon(&plugin, "bad.png").is_none());
        image::RgbaImage::new(1025, 1).save(plugin.join("big.png")).unwrap();
        assert!(installed_icon(&plugin, "big.png").is_none());
    }

    fn test_subsystem(dir: &TestDirectory) -> (PluginSubsystem<()>, Arc<Mutex<Vec<String>>>) {
        let closed = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&closed);
        let subsystem = PluginSubsystem {
            directory: dir.0.clone(),
            store: Arc::new(Mutex::new(PluginStore::load(dir.state_file()))),
            frontend: Mutex::new(FrontendState::default()),
            mutations: tokio::sync::Mutex::new(()),
            state_changes: tokio::sync::Mutex::new(()),
            web_slots: Semaphore::new(MAX_WEB_CONCURRENT),
            close_native_webview: Box::new(move |session_id| captured.lock().push(session_id)),
        };
        (subsystem, closed)
    }

    fn add_web_session(
        subsystem: &PluginSubsystem<()>,
        plugin_id: &str,
        generation: u64,
    ) -> Option<WebSession<()>> {
        subsystem.frontend.lock().web_sessions.insert(
            plugin_id.into(),
            WebSession {
                session_id: format!("pwv_{generation}"),
                generation,
                runtime_generation: 1,
                runtime: (),
                lifetime: watch::channel(()).0,
            },
        )
    }

    #[tokio::test]
    async fn kill_switch_uses_the_committed_digest_and_ignores_stale_blocked_ids() {
        let dir = TestDirectory::new();
        let (subsystem, closed) = test_subsystem(&dir);
        let manifest: PluginManifest = serde_json::from_value(json!({
            "id": "org.example.clock", "name": "Clock", "version": "2.0.0",
            "icon": "", "description": "", "author": "", "website": "",
            "entry": "clock.wasm", "wasi_version": 2, "api_level": 4, "permissions": [],
        })).unwrap();
        let old_sha = "ab".repeat(32);
        let sha = "cd".repeat(32);
        let id = key(&manifest);
        let registry = dir.0.join("plugin-data");
        fs::create_dir(&registry).unwrap();
        fs::write(registry.join("owners.json"), serde_json::to_vec(&json!({
            "Clock": {
                "key": "12".repeat(16), "name": "Clock", "id": id, "source": null,
                "retained": false, "commit_seq": 2, "package_sha256": sha,
            },
        })).unwrap()).unwrap();
        let directory = dir.0.join("plugins");
        let installed = [(directory.join("Clock"), manifest.clone())];
        let digests = installed_digests(&directory, &installed).unwrap();
        assert_eq!(digests.get(id), Some(&sha));
        add_web_session(&subsystem, id, 42);
        let snapshot = |rule_version, match_type, value: &str, version: &str| {
            KillSwitchSnapshot {
                rule_version,
                fetched_at: 1,
                rules: vec![serde_json::from_value(json!({
                    "matchType": match_type, "matchValue": value,
                    "affectedVersions": [version], "action": "disable", "enabled": true,
                })).unwrap()],
                blocked_ids: [id.to_owned(), manifest.name.clone()].into_iter().collect(),
            }
        };
        let apply = |snapshot| {
            let hits = refresh_kill_switch(&mut subsystem.store.lock(), Some(snapshot), &installed, &digests)
                .unwrap();
            for hit in &hits {
                subsystem.close_web_session(&hit.plugin_id);
            }
            hits
        };
        assert!(apply(snapshot(1, "sha256", &old_sha, "1.0.0")).is_empty());
        // An old hash with no version mismatch must also leave the upgraded package alone.
        assert!(apply(snapshot(2, "sha256", &old_sha, "2.0.0")).is_empty());
        assert!(closed.lock().is_empty());
        assert!(installed_info(&subsystem.store.lock(), manifest.clone(), Some(sha.clone()), Some((true, false, 1))).loaded);

        let assert_blocked = |revision, match_type, value: &str, session| {
            let hits = apply(snapshot(revision, match_type, value, "2.0.0"));
            assert_eq!(hits.len(), 1);
            assert_eq!(hits[0].plugin_id, id);
            assert_eq!(closed.lock().last(), Some(&format!("pwv_{session}")));
            let restarted = PluginStore::load(dir.state_file());
            assert!(restarted.is_blocked(id));
            assert!(restarted.is_blocked(&manifest.name));
            let running = installed_info(&restarted, manifest.clone(), Some(sha.clone()), Some((true, false, 1)));
            assert!(running.blocked && !running.loaded);
            assert_eq!(running.package_sha256.as_deref(), Some(sha.as_str()));
        };
        assert_blocked(3, "sha256", &sha.to_uppercase(), 42);
        assert!(apply(snapshot(2, "sha256", &old_sha, "2.0.0")).len() == 1);
        assert!(apply(snapshot(4, "sha256", &old_sha, "2.0.0")).is_empty());
        assert!(!subsystem.store.lock().is_blocked(id));
        add_web_session(&subsystem, id, 43);
        assert_blocked(5, "manifest_id", id, 43);
    }

    #[test]
    fn web_payload_limit_counts_utf8_bytes() {
        let boundary = format!("\"{}\"", " ".repeat(MAX_WEB_PAYLOAD - 2));
        assert!(validate_web_request("demo", &boundary).is_ok());
        let over = format!("\"{}界\"", " ".repeat(MAX_WEB_PAYLOAD - 2));
        assert!(
            validate_web_request("demo", &over)
                .unwrap_err()
                .contains("256 KiB")
        );
        assert!(validate_web_request("demo", "not-json").is_err());
    }

    #[test]
    fn handshake_is_the_only_start_path_and_does_not_restart_on_generation_changes() {
        let mut state = FrontendState::<()>::default();
        let starts = Cell::new(0);
        let start = || {
            starts.set(starts.get() + 1);
            Ok(())
        };
        assert!(!state.initialized);
        assert_eq!(starts.get(), 0);
        state.start_after_handshake(1, true, start).unwrap();
        assert_eq!(starts.get(), 0);
        state.start_after_handshake(1, false, start).unwrap();
        state.start_after_handshake(2, false, start).unwrap();
        state.start_after_handshake(1, false, start).unwrap();
        assert_eq!(starts.get(), 1);
        assert_eq!(state.generation, Some(2));
    }

    #[tokio::test]
    async fn update_disable_uninstall_and_kill_switch_close_only_the_target_native_session() {
        let dir = TestDirectory::new();
        let (subsystem, closed) = test_subsystem(&dir);
        add_web_session(&subsystem, "unrelated", 100);
        add_web_session(&subsystem, "updated", 1);
        let lifetime = subsystem.frontend.lock().web_sessions["updated"]
            .lifetime
            .subscribe();
        subsystem.close_web_session("updated");
        assert!(lifetime.has_changed().is_err());
        assert!(!subsystem.acknowledge_web_close("updated", 1, "pwv_1"));

        add_web_session(&subsystem, "disabled", 2);
        subsystem.disable_plugin("disabled").await.unwrap();
        add_web_session(&subsystem, "uninstalled", 3);
        subsystem
            .prepare_plugin_uninstall("uninstalled")
            .await
            .unwrap();
        add_web_session(&subsystem, "blocked", 4);
        subsystem.set_kill_switch("blocked", true).await.unwrap();
        assert_eq!(
            closed.lock().as_slice(),
            ["pwv_1", "pwv_2", "pwv_3", "pwv_4"]
        );
        assert!(
            subsystem
                .frontend
                .lock()
                .web_sessions
                .contains_key("unrelated")
        );
    }

    #[test]
    fn replacement_and_frontend_reload_close_each_exact_native_session() {
        let dir = TestDirectory::new();
        let (subsystem, closed) = test_subsystem(&dir);
        subsystem.start_frontend(1, false, || Ok(())).unwrap();
        add_web_session(&subsystem, "demo", 1);
        subsystem.close_web_sessions(add_web_session(&subsystem, "demo", 2));
        assert!(!subsystem.acknowledge_web_close("demo", 1, "pwv_1"));
        assert!(!subsystem.acknowledge_web_close("demo", 2, "wrong-session"));
        subsystem.start_frontend(1, false, || Ok(())).unwrap();
        assert_eq!(closed.lock().as_slice(), ["pwv_1"]);
        subsystem.start_frontend(2, false, || Ok(())).unwrap();
        add_web_session(&subsystem, "demo", 3);
        subsystem.reset_frontend();
        assert_eq!(closed.lock().as_slice(), ["pwv_1", "pwv_2", "pwv_3"]);
        assert!(subsystem.frontend.lock().web_sessions.is_empty());
    }

    #[tokio::test]
    async fn write_failure_revokes_all_runtime_grants_and_native_sessions_before_return() {
        let dir = TestDirectory::new();
        let (subsystem, closed) = test_subsystem(&dir);
        add_web_session(&subsystem, "demo", 1);
        add_web_session(&subsystem, "other", 2);
        fs::create_dir(dir.state_file()).unwrap();
        let revoked = Cell::new(false);

        let error = subsystem
            .update_store(|store| store.revoke_all_permissions("demo"), async {
                assert!(subsystem.store.lock().fail_closed());
                let mut closed = closed.lock().clone();
                closed.sort();
                assert_eq!(closed, ["pwv_1", "pwv_2"]);
                revoked.set(true);
            })
            .await
            .unwrap_err();
        assert!(error.contains("无法保存插件状态"));
        assert!(revoked.get());
        assert!(subsystem.frontend.lock().web_sessions.is_empty());
        assert!(
            subsystem
                .store
                .lock()
                .is_plugin_blocked_or_disabled("other")
        );
        assert!(
            subsystem
                .update_store(|store| store.set_enabled("demo", true), async {
                    panic!("安全回收只在进入 fail-closed 时执行");
                })
                .await
                .is_err()
        );
    }

    #[test]
    fn refresh_kill_switch_preserves_legacy_store_sha256_ban_until_owner_digest_exists() {
        use sha2::{Digest, Sha256};

        let dir = TestDirectory::new();
        let old_hash = hex::encode(Sha256::digest(b"legacy-v1-package-bytes"));
        let new_hash = hex::encode(Sha256::digest(b"reinstalled-v2-safe-bytes"));
        let legacy_json = serde_json::json!({
            "version": 1,
            "disabled_plugins": [],
            "permissions": {},
            "kill_switch": [],
            "remote_kill_switch": {
                "rule_version": 5,
                "fetched_at": 1000,
                "blocked_ids": ["org.demo.legacy"],
                "rules": [{
                    "id": "rule-1",
                    "matchType": "sha256",
                    "matchValue": old_hash,
                    "affectedVersions": null,
                    "action": "disable",
                    "enabled": true,
                    "reason": "旧包存在缺陷",
                    "ruleVersion": 5,
                    "expiresAt": null
                }]
            },
            "package_sha256": {
                "org.demo.legacy": old_hash
            }
        });
        fs::create_dir_all(dir.state_file().parent().unwrap()).unwrap();
        fs::write(dir.state_file(), serde_json::to_vec_pretty(&legacy_json).unwrap()).unwrap();

        let mut store = PluginStore::load(dir.state_file());
        let manifest: PluginManifest = serde_json::from_value(serde_json::json!({
            "name": "LegacyDemo",
            "id": "org.demo.legacy",
            "version": "1.0.0",
            "author": "Tester",
            "description": "",
            "icon": "",
            "website": "",
            "entry": "plugin.wasm",
            "wasi_version": 2,
            "api_level": 4,
            "permissions": []
        }))
        .unwrap();
        let installed = vec![(dir.state_file().parent().unwrap().join("plugins/LegacyDemo"), manifest)];

        // 升级后 owners.json 尚无摘要：启动重算必须回退读取旧 PluginStore 摘要，维持封禁不解封
        let empty_digests = BTreeMap::new();
        let hits = refresh_kill_switch(&mut store, None, &installed, &empty_digests).unwrap();
        assert_eq!(hits.len(), 1);
        assert!(store.is_plugin_blocked_or_disabled("org.demo.legacy"));
        assert_eq!(
            store.legacy_package_sha256("org.demo.legacy"),
            Some(old_hash.as_str())
        );

        // 重装为新包后 owners.json 提供权威新摘要：解除旧摘要封禁并清理遗留侧表条目
        let mut owned_digests = BTreeMap::new();
        owned_digests.insert("org.demo.legacy".to_owned(), new_hash);
        let hits_after = refresh_kill_switch(&mut store, None, &installed, &owned_digests).unwrap();
        assert!(hits_after.is_empty());
        assert!(!store.is_plugin_blocked_or_disabled("org.demo.legacy"));
        assert_eq!(store.legacy_package_sha256("org.demo.legacy"), None);
    }
}
